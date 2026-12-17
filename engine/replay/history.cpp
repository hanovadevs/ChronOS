#include "replay/history.hpp"
#include "deadlock/resources.hpp"
#include "memory/memory.hpp"
#include "scheduling/scheduler.hpp"
#include "synchronization/sync.hpp"
namespace chronos {
History::History(const Json& config,std::string name) : initial(config),title(std::move(name)) {
    branches.push_back({0,-1,0,"Main",{}});
    append(Simulation(config));
}
int History::head(const Branch& branch) const { return branch.origin + static_cast<int>(branch.frames.size()) - 1; }
const History::Frame& History::frame(const Branch& branch,int index) const {
    if (index < branch.origin) return frame(branches.at(branch.parent),index);
    return branch.frames.at(index-branch.origin);
}
Simulation History::snapshot(const Branch& branch,int index) const { return Simulation::restore(Json::from_cbor(frame(branch,index).state)); }
bool History::atHead() const { return cursor == head(branches.at(active)); }
void History::checkSize(std::size_t size) const {
    require(bytes + size <= 96U*1024U*1024U,"This experiment reached the 96 MiB snapshot budget. Save it and start a fresh experiment.");
}
void History::append(const Simulation& sim) {
    auto encoded = Json::to_cbor(sim.state);
    const auto size = encoded.size() + sim.events.dump().size();
    checkSize(size);
    auto& branch = branches.at(active);
    branch.frames.push_back({std::move(encoded),sim.events,sim.state["time"]});
    bytes += size;
    cursor = head(branch);
}
bool History::step() {
    auto& branch = branches.at(active);
    if (!atHead()) { ++cursor; return true; }
    auto sim = snapshot(branch,cursor);
    if (!sim.tick()) return false;
    append(sim);
    return true;
}
void History::act(const Json& request) {
    require(atHead(),"Fork this historical state before changing it");
    auto sim = snapshot(branches.at(active),cursor);
    sim.act(request);
    append(sim);
}
void History::select(int id) {
    require(id >= 0 && id < static_cast<int>(branches.size()),"Unknown branch");
    active = id;
    cursor = head(branches.at(active));
}
void History::seek(int index) {
    require(index >= 0 && index <= head(branches.at(active)),"Revision is outside this history");
    cursor = index;
}
void History::seekTime(int time) {
    const auto& branch = branches.at(active);
    require(time >= 0 && time <= frame(branch,head(branch)).time,"Tick is outside this history");
    int start = 0, end = head(branch);
    while (start < end) {
        const int middle = (start+end+1)/2;
        if (frame(branch,middle).time <= time) start = middle;
        else end = middle-1;
    }
    seek(start);
}
void History::navigate(int branch,const Json& input) {
    const int previous = active, position = cursor;
    try {
        if (branch != active || input.contains("branch")) select(branch);
        if (input.contains("index")) seek(integer(input,"index",0,0,200000));
        else if (input.contains("time")) seekTime(integer(input,"time",0,0,6000));
    } catch (...) { active = previous; cursor = position; throw; }
}
Json History::inspect(int branchId,int index) const {
    require(branchId >= 0 && branchId < static_cast<int>(branches.size()),"Unknown branch");
    const auto& branch = branches.at(branchId);
    require(index >= 0 && index <= head(branch),"Revision is outside this history");
    const auto sim = snapshot(branch,index);
    return {{"branch",branchId},{"index",index},{"state",sim.state},{"metrics",sim.metrics()},{"events",frame(branch,index).events}};
}
void History::fork(const Json& input) {
    require(branches.size() < 32,"At most 32 branches can be saved in one experiment");
    const int id = static_cast<int>(branches.size());
    const auto name = label(input,"name","Branch "+std::to_string(id));
    auto sim = snapshot(branches.at(active),cursor);
    const int time = sim.state["time"], parent = active, origin = cursor+1;
    sim.configure(input.value("changes",Json::object()));
    emit(sim.events,time,"branch.created","Forked "+name,{{"branch",id},{"parent",parent},{"from",cursor}});
    branches.push_back({id,parent,origin,name,{}});
    active = id;
    try { append(sim); } catch (...) { active = parent; branches.pop_back(); throw; }
}
void History::reset() {
    auto fresh = History(initial,title);
    *this = std::move(fresh);
}
void History::checkpoint(const Json& input) {
    require(checkpoints.size() < 64,"At most 64 checkpoints can be saved");
    const auto name = label(input,"name","Checkpoint "+std::to_string(checkpoints.size()+1));
    checkpoints.push_back({{"name",name},{"branch",active},{"index",cursor},{"time",frame(branches.at(active),cursor).time}});
}
Json History::view() const {
    const auto& branch = branches.at(active);
    const auto at = snapshot(branch,cursor);
    const auto tip = atHead() ? at : snapshot(branch,head(branch));
    Json events = array(), revisions = array(), listing = array(), ready = array(), blocked = array();
    for (int i = std::max(0,cursor-100); i <= cursor; ++i) {
        for (auto event : frame(branch,i).events) {
            event["index"] = i; events.push_back(std::move(event));
        }
    }
    for (int i = 0; i <= head(branch); ++i) revisions.push_back(frame(branch,i).time);
    for (const auto& b : branches)
        listing.push_back({{"id",b.id},{"parent",b.parent},{"name",b.name},{"origin",b.origin},
                           {"forkTime",frame(b,b.origin).time},{"head",head(b)},{"time",frame(b,head(b)).time}});
    std::vector<std::reference_wrapper<const Json>> ordered;
    const auto policy = Policy::parse(at.state["policy"],Policy{});
    for (const auto& p : at.state["processes"]) {
        if (p["state"] == "Ready") ordered.emplace_back(p);
        if (p["state"] == "Blocked" || p["state"] == "Suspended" || (p["state"] == "New" && p["blocked"] == "memory"))
            blocked.push_back({{"pid",p["pid"]},{"reason",p["state"] == "Suspended" ? Json("suspended") : p["blocked"]},{"until",p["wake"]}});
    }
    std::sort(ordered.begin(),ordered.end(),[&](const Json& a,const Json& b){return policy.before(a,b);});
    for (const Json& p : ordered) ready.push_back(p["pid"]);
    return {{"name",title},{"state",at.state},{"metrics",at.metrics()},{"resourceReport",resources::inspect(at.state["resources"])},
            {"ready",ready},{"blocked",blocked},{"events",events},{"branches",listing},{"checkpoints",checkpoints},
            {"active",active},{"index",cursor},{"head",head(branch)},{"revisions",revisions},
            {"endTime",tip.state["time"]},{"timeline",tip.state["segments"]},{"finished",(at.finished() || at.state["time"] >= 6000) && atHead()}};
}
Json History::compare(const Json& input) const {
    const auto kind = option(input,"kind","scheduling",{"scheduling","paging","memory","synchronization","branches"});
    const auto current = snapshot(branches.at(active),cursor);
    Json rows = array();
    if (kind == "branches") {
        for (const auto& b : branches) {
            const auto sim = snapshot(b,head(b));
            rows.push_back({{"name",b.name},{"algorithm",sim.state["policy"]["algorithm"]},{"forkTime",frame(b,b.origin).time},
                            {"processCount",sim.state["processes"].size()},{"finished",sim.finished()},{"metrics",sim.metrics()}});
        }
    } else if (kind == "scheduling" || kind == "memory") {
        auto config = current.configuration();
        auto choices = kind == "scheduling" ? Algorithms : std::vector<std::string>{"first","best","worst"};
        for (const auto& name : choices) {
            if (kind == "scheduling") config["policy"]["algorithm"] = name;
            else config["memory"]["strategy"] = name;
            Simulation sim(config);
            int peakFragmentation = 0, peakInternal = 0, attempts = 0;
            for (int t = 0; t < 6000; ++t) {
                sim.events = array();
                if (!sim.tick()) break;
                const auto value = memory::stats(sim.state["memory"]);
                peakFragmentation = std::max(peakFragmentation,value["external"].get<int>());
                peakInternal = std::max(peakInternal,value["internal"].get<int>());
                for (const auto& e : sim.events) if (e["type"] == "memory.unavailable") ++attempts;
            }
            auto metrics = sim.metrics();
            metrics["peakExternal"] = peakFragmentation; metrics["peakInternal"] = peakInternal; metrics["allocationWaits"] = attempts;
            rows.push_back({{"name",name},{"finished",metrics["completed"] == config["processes"].size()},
                            {"processCount",config["processes"].size()},{"metrics",metrics}});
        }
    } else if (kind == "paging") {
        auto configuration = current.state["paging"];
        for (const std::string name : {"fifo","lru","optimal"}) {
            configuration["strategy"] = name;
            auto paging = memory::paging(configuration);
            for (const auto& address : configuration["references"]) memory::reference(paging,address);
            const int count = paging["cursor"];
            rows.push_back({{"name",name},{"metrics",{{"faults",paging["faults"]},{"hits",paging["hits"]},
                {"faultRate",count ? (100.0*paging["faults"].get<int>())/count : 0.0},{"references",count}}}});
        }
    } else {
        const int steps = integer(input,"steps",48,1,256);
        for (const std::string name : {"safe","unsafe"}) {
            auto configuration = current.configuration()["sync"];
            configuration["policy"] = name;
            auto syncState = sync::setup(configuration);
            for (int i = 0; i < steps; ++i) sync::step(syncState);
            int operations = 0;
            for (const auto& t : syncState["threads"]) operations += t["operations"].get<int>();
            rows.push_back({{"name",name},{"metrics",{{"operations",operations},{"violations",syncState["violations"]},
                {"deadlock",syncState["deadlock"] == true ? 1 : 0},{"waitStreak",syncState["starvation"]},
                {"lostUpdates",syncState["model"] == "critical" ? syncState["writes"].get<int>()-syncState["value"].get<int>() : 0}}}});
        }
    }
    return {{"kind",kind},{"rows",rows}};
}
Json History::results() const {
    const auto sim = snapshot(branches.at(active),cursor);
    Json logs = array();
    for (const auto& branch : branches) {
        Json events = array();
        int revision = branch.origin;
        for (const auto& entry : branch.frames) {
            for (auto event : entry.events) { event["index"] = revision; events.push_back(std::move(event)); }
            ++revision;
        }
        logs.push_back({{"branch",branch.id},{"events",std::move(events)}});
    }
    return {{"schema",1},{"name",title},{"configuration",sim.configuration()},{"observed",view()},
            {"comparison",compare({{"kind","branches"}})},{"eventHistory",std::move(logs)}};
}
Json History::save() const {
    Json listing = array();
    for (const auto& b : branches) {
        Json frames = array();
        for (const auto& f : b.frames) frames.push_back({{"state",Json::binary(f.state)},{"events",f.events},{"time",f.time}});
        listing.push_back({{"id",b.id},{"parent",b.parent},{"origin",b.origin},{"name",b.name},{"frames",std::move(frames)}});
    }
    return {{"schema",1},{"title",title},{"initial",initial},{"active",active},{"cursor",cursor},
            {"checkpoints",checkpoints},{"branches",std::move(listing)}};
}
History History::load(const Json& stored) {
    require(stored.at("schema") == 1,"Unsupported history schema");
    History result(stored.at("initial"),stored.at("title"));
    result.branches.clear();
    result.bytes = 0;
    for (const auto& b : stored.at("branches")) {
        Branch branch{b.at("id"),b.at("parent"),b.at("origin"),b.at("name"),{}};
        for (const auto& f : b.at("frames")) {
            const auto& encoded = f.at("state").get_binary();
            auto size = encoded.size()+f.at("events").dump().size();
            result.checkSize(size);
            result.bytes += size;
            branch.frames.push_back({{encoded.begin(),encoded.end()},f.at("events"),f.at("time")});
        }
        result.branches.push_back(std::move(branch));
    }
    result.checkpoints = stored.at("checkpoints");
    result.select(stored.at("active"));
    result.seek(stored.at("cursor"));
    return result;
}
}
