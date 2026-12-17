#include "core/simulation.hpp"
#include "deadlock/resources.hpp"
#include "memory/memory.hpp"
#include "scheduling/scheduler.hpp"
#include "synchronization/sync.hpp"
#include <numeric>

namespace chronos {
namespace {
Json core() { return {{"pid",0},{"previous",0},{"slice",0},{"switch",0},{"paid",false},{"busy",0},{"overhead",0},{"switches",0}}; }
Json definition(const Json& input, int defaultArrival) {
    require(input.is_object(),"Process definition must be an object");
    auto bursts = integers(input.value("bursts",Json{integer(input,"burst",6,1,500)}),1,500,31);
    require(!bursts.empty() && bursts.size()%2 == 1,"Bursts must alternate CPU and I/O, starting and ending with CPU");
    return {{"name",label(input,"name","Process")},{"arrival",integer(input,"arrival",defaultArrival,0,5000)},
            {"priority",integer(input,"priority",5,0,99)},{"memory",integer(input,"memory",64,1,1048576)},
            {"parent",integer(input,"parent",0,0,1000000)},{"bursts",bursts},
            {"references",integers(input.value("references",array()),0,16777215,128)}};
}
int cpuTotal(const Json& bursts) {
    int total = 0;
    for (std::size_t i = 0; i < bursts.size(); i += 2) total += bursts[i].get<int>();
    return total;
}
Json runtimePaging(const Json& paging) {
    return memory::paging({{"pageSize",paging["pageSize"]},{"count",paging["count"]},
        {"strategy",paging["strategy"] == "optimal" ? Json("lru") : paging["strategy"]},{"references",array()}});
}
bool living(const Json& p) { return p["state"] != "Terminated"; }
}
Simulation::Simulation(const Json& configuration) {
    require(configuration.is_object(),"Simulation configuration must be an object");
    const auto settings = Policy::parse(configuration.value("policy",Json::object()),Policy{});
    state = {{"time",0},{"policy",settings.data()},{"processes",array()},{"cores",array()},{"nextPid",1},{"serial",0},
             {"segments",array()},{"memory",memory::setup(configuration.value("memory",Json::object()))},
             {"paging",memory::paging(configuration.value("paging",Json::object()))},
             {"resources",resources::setup(configuration.value("resources",Json::object()))},
             {"sync",sync::setup(configuration.value("sync",Json::object()))},{"deadlocks",0},{"deadlocked",array()}};
    state["runtimePaging"] = runtimePaging(state["paging"]);
    if (configuration.contains("terminalObservation")) {
        const auto& observation=configuration.at("terminalObservation");
        require(observation.is_object()&&observation.dump().size()<=16000,"Invalid terminal workload provenance");
        require(observation.contains("command")&&observation.at("command").is_string()&&
                observation.contains("processes")&&observation.at("processes").is_array()&&observation.at("processes").size()<=16&&
                observation.contains("dependencies")&&observation.at("dependencies").is_array()&&observation.at("dependencies").size()<=16,
                "Terminal workload provenance requires a command, process evidence, and pipe dependencies");
        for(const auto& edge:observation.at("dependencies")){
            require(edge.is_object()&&edge.contains("from")&&edge.contains("to")&&edge.value("kind","")=="pipe","Invalid terminal pipe dependency");
            const auto last=static_cast<int>(observation.at("processes").size())-1;
            integer(edge,"from",0,0,last);integer(edge,"to",0,0,last);
        }
        for(const auto& process:observation.at("processes")){
            require(process.is_object()&&process.contains("position")&&process.contains("pid"),"Invalid terminal process evidence");
            integer(process,"position",0,0,15);
            if(!process.at("pid").is_null())integer(process,"pid",0,1,2147483647);
        }
        state["terminalObservation"]=observation;
    }
    for (int i = 0; i < settings.cores; ++i) state["cores"].push_back(core());
    const auto workload = configuration.value("processes",array());
    require(workload.is_array() && workload.size() <= 40,"A workload may contain at most 40 processes");
    std::vector<int> parents(1,0);
    for (const auto& input : workload) {
        require(input.is_object(),"Process definition must be an object");
        parents.push_back(integer(input,"parent",0,0,static_cast<int>(workload.size())));
    }
    for (std::size_t pid = 1; pid < parents.size(); ++pid) {
        int ancestor = parents[pid];
        std::size_t depth = 0;
        while (ancestor != 0 && depth < workload.size()) { ancestor = parents[ancestor]; ++depth; }
        require(ancestor == 0,"Process parents cannot form a cycle");
    }
    for (const auto& input : workload) addProcess(input,false);
}
Simulation::Simulation(const Json& snapshot, RestoreTag) : state(snapshot) {
    auto& paging = state.at("paging");
    if (!paging.contains("owners")) paging["owners"] = std::vector<int>(paging.at("frames").size(),0);
    if (!state.contains("runtimePaging")) state["runtimePaging"] = runtimePaging(paging);
}
Simulation Simulation::restore(const Json& snapshot) { return Simulation(snapshot,RestoreTag{}); }
Json Simulation::preset(const std::string& name) {
    auto job = [](const char* title,int arrival,int priority,int memory,Json bursts) {
        return Json{{"name",title},{"arrival",arrival},{"priority",priority},{"memory",memory},{"bursts",std::move(bursts)}};
    };
    if (name == "empty") return Json::object();
    if (name == "contention" || name == "circular") return {{"policy",{{"cores",1},{"algorithm","FCFS"}}},
        {"processes",Json{job("Worker A",0,1,96,{18}),job("Worker B",0,1,96,{18})}}};
    if (name == "memory") return {{"memory",{{"total",512},{"strategy","best"}}},
        {"processes",Json{job("Compiler",0,2,192,{7}),job("Index",0,1,128,{3}),job("Render",0,4,160,{9}),job("Loader",2,4,144,{8})}}};
    if (name == "paging") return {{"paging",{{"strategy","fifo"},{"count",3}}}};
    if (name == "synchronization") return {{"sync",{{"model","philosophers"},{"policy","unsafe"},{"threads",5}}}};
    require(name == "mixed" || name == "textbook","Unknown workload preset");
    if (name == "textbook") return {{"policy",{{"cores",1},{"algorithm","SRTF"},{"quantum",2}}},
        {"processes",Json{job("P1",0,3,64,{8}),job("P2",1,1,64,{4}),job("P3",2,4,64,{9}),job("P4",3,2,64,{5})}}};
    return {{"policy",{{"algorithm","RR"},{"cores",2},{"quantum",3}}},{"processes",Json{
        job("Kernel Worker",0,4,128,{7,4,7}),job("File Indexer",0,6,192,{15}),job("Web Server",2,2,160,{5,3,11}),
        job("I/O Handler",4,1,96,{3,4,4}),job("Log Daemon",6,7,64,{13})}}};
}
void Simulation::transition(Json& p,const std::string& target,int tick,const std::string& reason) {
    const std::string from = p["state"];
    p["state"] = target;
    p["history"].push_back({{"tick",tick},{"from",from},{"to",target},{"reason",reason}});
    std::string type = "process.ready";
    if (target == "Ready" && from == "New") type = "process.admitted";
    if (target == "Ready" && (from == "Blocked" || from == "Suspended")) type = "process.resumed";
    if (target == "Ready" && from == "Running") type = "process.preempted";
    if (target == "Running") type = "process.dispatched";
    if (target == "Blocked") type = "process.blocked";
    if (target == "Suspended") type = "process.suspended";
    if (target == "Terminated") type = reason == "CPU work completed" ? "process.completed" : "process.terminated";
    emit(events,tick,type,p["name"].get<std::string>()+" · "+reason,{{"pid",p["pid"]},{"from",from},{"to",target}});
}
void Simulation::ready(Json& p,int tick,const std::string& reason) {
    p["queueOrder"] = state["serial"];
    state["serial"] = state["serial"].get<int>() + 1;
    p["blocked"] = "";
    transition(p,"Ready",tick,reason);
}
Json& Simulation::process(int pid) {
    for (auto& p : state["processes"]) if (p["pid"] == pid) return p;
    throw std::invalid_argument("Process P"+std::to_string(pid)+" does not exist");
}
void Simulation::addProcess(const Json& input, bool verifyParent) {
    require(state["processes"].size() < 40,"At most 40 processes are supported per workload");
    const int now = state["time"], pid = state["nextPid"];
    auto def = definition(input,now);
    require(def["arrival"] >= now,"Arrival cannot precede the current tick");
    if (verifyParent && def["parent"] != 0) process(def["parent"]);
    Json p = {{"pid",pid},{"state","New"},{"burstIndex",0},{"burstLeft",def["bursts"][0]},
              {"remaining",cpuTotal(def["bursts"])},{"first",-1},{"completion",-1},{"waiting",0},
              {"executed",0},{"wake",-1},{"level",0},{"sliceLeft",0},{"queueOrder",-1},{"prev","New"},
              {"blocked",""},{"pageCursor",0},{"history",array()},{"definition",def}};
    p.update(def);
    state["nextPid"] = pid + 1;
    state["processes"].push_back(std::move(p));
    emit(events,now,"process.created","Created "+def["name"].get<std::string>(),{{"pid",pid},{"definition",def}});
}
void Simulation::editProcess(Json& p,const Json& input) {
    require(living(p),"A terminated process cannot be edited");
    Json candidate = p["definition"];
    candidate.update(input);
    candidate = definition(candidate,state["time"]);
    const int now = state["time"];
    if (p["state"] == "New" || (p["state"] == "Suspended" && p["prev"] == "New")) {
        if (candidate["arrival"] != p["arrival"]) require(candidate["arrival"] >= now,"Arrival cannot precede the current tick");
        if (candidate["parent"] != 0) {
            auto parent = candidate["parent"].get<int>();
            while (parent != 0) {
                require(parent != p["pid"],"Process parents cannot form a cycle");
                parent = process(parent)["parent"];
            }
        }
        p.update(candidate);
        p["burstLeft"] = candidate["bursts"][0];
        p["remaining"] = cpuTotal(candidate["bursts"]);
    } else {
        for (const auto* k : {"arrival","memory","bursts","parent","references"})
            require(candidate[k] == p[k],"Only name and priority can change after admission");
        p["name"] = candidate["name"]; p["priority"] = candidate["priority"];
    }
    p["definition"] = candidate;
    emit(events,now,"process.edited","Updated P"+p["pid"].dump(),{{"pid",p["pid"]},{"definition",candidate}});
}
void Simulation::detach(int pid) {
    for (auto& lane : state["cores"]) if (lane["pid"] == pid) { lane["pid"] = 0; lane["slice"] = 0; }
}
void Simulation::finish(Json& p,int time,const std::string& reason) {
    const int pid = p["pid"];
    detach(pid);
    p["sliceLeft"] = 0;
    p["blocked"] = "";
    transition(p,"Terminated",time,reason);
    p["completion"] = time;
    if (memory::release(state["memory"],pid)) emit(events,time,"memory.released","Released memory for P"+std::to_string(pid),{{"pid",pid}});
    memory::unmap(state["runtimePaging"],pid);
    resources::remove(state["resources"],pid);
}
void Simulation::wakeResources(int tick) {
    for (const int pid : resources::resolve(state["resources"])) {
        auto& p = process(pid);
        if (p["state"] == "Blocked" && p["blocked"] == "resource") ready(p,tick,"Pending resource request granted");
        if (p["state"] == "Suspended" && p["prev"] == "Blocked" && p["blocked"] == "resource") {
            p["prev"] = "Ready"; p["blocked"] = "";
        }
        emit(events,tick,"resource.allocated","Granted queued resources to P"+std::to_string(pid),{{"pid",pid}});
    }
}
void Simulation::resourceStatus(int tick) {
    auto report = resources::inspect(state["resources"]);
    if (!report["deadlocked"].empty() && report["deadlocked"] != state["deadlocked"]) {
        state["deadlocks"] = state["deadlocks"].get<int>()+1;
        emit(events,tick,"deadlock.detected","Deadlocked processes "+report["deadlocked"].dump(),report);
    }
    state["deadlocked"] = report["deadlocked"];
}
bool Simulation::finished() const {
    for (const auto& p : state["processes"]) {
        if (p["state"] == "Ready" || p["state"] == "Running" || (p["state"] == "Blocked" && p["blocked"] == "io")) return false;
        if (p["state"] == "New" && p["arrival"] > state["time"]) return false;
        if (p["state"] == "New") {
            if (p["blocked"] != "memory") return false;
            const auto size = p["memory"];
            for (const auto& block : state["memory"]["blocks"]) if (block["pid"] == 0 && block["size"] >= size) return false;
        }
    }
    return true;
}
bool Simulation::tick() {
    const int now = state["time"];
    if (finished() || now >= 6000) return false;
    const auto policy = Policy::parse(state["policy"],Policy{});
    auto& table = state["processes"];
    auto& lanes = state["cores"];
    std::vector<int> incoming;
    for (const auto& p : table) if (p["state"] == "New" && p["arrival"] <= now) incoming.push_back(p["pid"]);
    std::sort(incoming.begin(),incoming.end(),[&](int a,int b){
        return std::tie(process(a).at("arrival"),process(a).at("pid")) < std::tie(process(b).at("arrival"),process(b).at("pid"));
    });
    for (int pid : incoming) {
        auto& p = process(pid);
        if (memory::allocate(state["memory"],pid,p["memory"])) {
            emit(events,now,"memory.allocated","Allocated "+p["memory"].dump()+" KiB to P"+std::to_string(pid),{{"pid",pid},{"size",p["memory"]}});
            ready(p,now,"Admitted to the ready queue");
        } else if (p["blocked"] != "memory") {
            p["blocked"] = "memory";
            emit(events,now,"memory.unavailable","P"+std::to_string(pid)+" is waiting for a large enough free partition",{{"pid",pid},{"size",p["memory"]}});
        }
    }
    for (auto& p : table) if (p["state"] == "Blocked" && p["blocked"] == "io" && p["wake"] <= now) ready(p,now,"I/O completed");
    if (policy.algorithm == "MLFQ" && now > 0 && now % policy.boost == 0) {
        for (auto& p : table) { p["level"] = 0; p["sliceLeft"] = 0; }
        for (auto& lane : lanes) if (lane["pid"] != 0) lane["slice"] = policy.slice(0);
        emit(events,now,"scheduler.boost","MLFQ boosted all processes to queue 0");
    }
    for (auto& lane : lanes) {
        if (lane["pid"] == 0 || policy.slice(0) == 0 || lane["slice"] != 0) continue;
        auto& p = process(lane["pid"]);
        if (policy.algorithm == "MLFQ") p["level"] = std::min(2,p["level"].get<int>()+1);
        lane["pid"] = 0;
        ready(p,now,"Time slice expired");
    }
    auto best = [&](const std::vector<int>& reserved = {}) -> Json* {
        Json* choice = nullptr;
        for (auto& p : table) if (p["state"] == "Ready"
            && std::find(reserved.begin(),reserved.end(),p["pid"].get<int>()) == reserved.end()
            && (!choice || policy.before(p,*choice))) choice = &p;
        return choice;
    };
    if (policy.preemptive()) {
        std::vector<int> reserved;
        for (const auto& lane : lanes) if (lane["pid"] == 0 && lane["switch"] == 0) {
            if (const auto* candidate = best(reserved)) reserved.push_back((*candidate)["pid"]);
        }
        while (const auto* candidate = best(reserved)) {
            Json* victim = nullptr;
            for (auto& lane : lanes) if (lane["pid"] != 0) {
                auto& current = process(lane["pid"]);
                if (policy.outranks(*candidate,current) && (!victim || policy.outranks(process((*victim)["pid"]),current))) victim = &lane;
            }
            if (!victim) break;
            auto& displaced = process((*victim)["pid"]);
            displaced["sliceLeft"] = (*victim)["slice"];
            (*victim)["pid"] = 0;
            reserved.push_back((*candidate)["pid"]);
            ready(displaced,now,"Preempted by "+(*candidate)["name"].get<std::string>());
        }
    }
    auto span = [&](int lane,const std::string& kind,int pid) {
        auto& spans = state["segments"];
        for (auto it = spans.rbegin(); it != spans.rend(); ++it) if ((*it)["core"] == lane) {
            if ((*it)["kind"] == kind && (*it)["pid"] == pid && (*it)["end"] == now) { (*it)["end"] = now+1; return; }
            break;
        }
        spans.push_back({{"core",lane},{"kind",kind},{"pid",pid},{"start",now},{"end",now+1}});
    };
    std::vector<int> switchReservations;
    for (int laneId = 0; laneId < static_cast<int>(lanes.size()); ++laneId) {
        auto& lane = lanes[laneId];
        if (lane["pid"] == 0 && lane["switch"] == 0) {
            if (auto* candidate = best(switchReservations)) {
                const int next = (*candidate)["pid"], previous = lane["previous"];
                if (!lane["paid"].get<bool>() && previous != next && previous != 0 && policy.overhead > 0) {
                    lane["switch"] = policy.overhead;
                    lane["paid"] = true;
                    switchReservations.push_back(next);
                } else {
                    if (previous != next && previous != 0) {
                        lane["switches"] = lane["switches"].get<int>()+1;
                        emit(events,now,"cpu.switch","CPU "+std::to_string(laneId)+" switched from P"+std::to_string(previous)+" to P"+std::to_string(next),
                            {{"core",laneId},{"from",previous},{"pid",next}});
                    }
                    lane["pid"] = next; lane["previous"] = next; lane["paid"] = false;
                    lane["slice"] = (*candidate)["sliceLeft"] > 0 ? (*candidate)["sliceLeft"].get<int>() : policy.slice((*candidate)["level"]);
                    (*candidate)["sliceLeft"] = 0;
                    if ((*candidate)["first"] == -1) (*candidate)["first"] = now;
                    transition(*candidate,"Running",now,"Dispatched on CPU "+std::to_string(laneId));
                }
            }
        }
        if (lane["switch"] > 0) {
            lane["switch"] = lane["switch"].get<int>()-1;
            lane["overhead"] = lane["overhead"].get<int>()+1;
            span(laneId,"switch",0);
        } else if (lane["pid"] == 0) span(laneId,"idle",0);
    }
    for (auto& p : table) if (p["state"] == "Ready") p["waiting"] = p["waiting"].get<int>()+1;
    for (int laneId = 0; laneId < static_cast<int>(lanes.size()); ++laneId) {
        auto& lane = lanes[laneId];
        const int pid = lane["pid"];
        if (pid == 0) continue;
        auto& p = process(pid);
        span(laneId,"process",pid);
        lane["busy"] = lane["busy"].get<int>()+1;
        if (lane["slice"] > 0) lane["slice"] = lane["slice"].get<int>()-1;
        p["remaining"] = p["remaining"].get<int>()-1; p["burstLeft"] = p["burstLeft"].get<int>()-1;
        p["executed"] = p["executed"].get<int>()+1;
        const std::size_t page = p["pageCursor"];
        if (page < p["references"].size()) {
            auto& paging = state["runtimePaging"];
            const bool hit = memory::reference(paging,p["references"][page],pid);
            emit(events,now,hit ? "page.hit" : "page.fault","P"+std::to_string(pid)+" referenced virtual address "+p["references"][page].dump(),paging["last"]);
            p["pageCursor"] = page+1;
        }
        if (p["remaining"] == 0) finish(p,now+1,"CPU work completed");
        else if (p["burstLeft"] == 0) {
            const int index = p["burstIndex"];
            p["burstIndex"] = index+2;
            p["burstLeft"] = p["bursts"][index+2];
            p["wake"] = now+1+p["bursts"][index+1].get<int>();
            p["blocked"] = "io";
            transition(p,"Blocked",now+1,"Waiting for I/O until t="+p["wake"].dump());
            detach(pid);
        }
    }
    state["time"] = now+1;
    if (!state["resources"]["rows"].empty() || !state["deadlocked"].empty()) {
        wakeResources(now+1);
        resourceStatus(now+1);
    }
    return true;
}
void Simulation::configure(const Json& input) {
    require(input.is_object(),"Branch changes must be an object");
    const int tick = state["time"];
    if (input.contains("policy")) {
        const auto previous = Policy::parse(state["policy"],Policy{});
        const auto next = Policy::parse(input["policy"],previous);
        require(tick == 0 || next.cores == previous.cores,"Core count can change only at tick zero");
        if (next.data() != previous.data()) {
            for (auto& p : state["processes"]) { p["level"] = 0; p["sliceLeft"] = 0; }
            for (auto& lane : state["cores"]) {
                if (lane["pid"] != 0) ready(process(lane["pid"]),tick,"Scheduler configuration changed");
                lane["pid"] = 0; lane["slice"] = 0; lane["switch"] = 0; lane["paid"] = false;
            }
            while (state["cores"].size() < static_cast<std::size_t>(next.cores)) state["cores"].push_back(core());
            while (state["cores"].size() > static_cast<std::size_t>(next.cores)) state["cores"].erase(state["cores"].size()-1);
            state["policy"] = next.data();
            emit(events,tick,"scheduler.configured","Scheduler configured as "+next.algorithm,next.data());
        }
    }
    if (input.contains("memoryStrategy")) {
        auto strategy = option(input,"memoryStrategy","first",{"first","best","worst"});
        state["memory"]["strategy"] = strategy;
        emit(events,tick,"memory.configured","Allocation strategy set to "+strategy);
    }
    if (input.contains("banker")) {
        state["resources"]["banker"] = input.at("banker").get<bool>();
        wakeResources(tick);
        resourceStatus(tick);
        emit(events,tick,"resource.configured",state["resources"]["banker"] == true ? "Banker's avoidance enabled" : "Banker's avoidance disabled");
    }
    if (input.contains("syncPolicy")) {
        auto selected = input.at("syncPolicy").get<std::string>();
        sync::policy(state["sync"],selected);
        emit(events,tick,"sync.configured","Synchronization policy set to "+selected);
    }
    if (input.contains("process")) {
        const auto& changes = input["process"];
        editProcess(process(integer(changes,"pid",0,1,1000000)),changes.at("values"));
    }
    if (input.contains("resourceDecision")) act(input["resourceDecision"]);
}
void Simulation::act(const Json& request) {
    require(request.is_object(),"Action must be an object");
    const std::string action = label(request,"action","unknown");
    const int now = state["time"], pid = integer(request,"pid",0,1,1000000);
    const auto values = request.value("values",Json::object());
    auto& res = state["resources"];
    auto& paging = state["paging"];
    if (action == "process.add") addProcess(values);
    else if (action == "process.edit") editProcess(process(pid),values);
    else if (action == "process.suspend") {
        auto& p = process(pid);
        require(living(p) && p["state"] != "Suspended","This process cannot be suspended");
        p["prev"] = p["state"]; detach(pid); transition(p,"Suspended",now,"Suspended by operator");
    } else if (action == "process.resume") {
        auto& p = process(pid);
        require(p["state"] == "Suspended","Only suspended processes can resume");
        if (p["prev"] == "New") transition(p,"New",now,"Resumed before admission");
        else if (p["prev"] == "Blocked" && (p["blocked"] == "resource" || p["wake"] > now))
            transition(p,"Blocked",now,"Resumed with outstanding wait");
        else ready(p,now,"Resumed by operator");
    } else if (action == "process.terminate" || action == "process.delete") {
        auto& p = process(pid);
        if (action == "process.terminate") { require(living(p),"Process has already terminated"); finish(p,now,"Terminated by operator"); }
        else {
            require(p["state"] == "New","Only an unadmitted process can be deleted");
            for (auto& child : state["processes"]) if (child["parent"] == pid) { child["parent"] = 0; child["definition"]["parent"] = 0; }
            resources::remove(res,pid);
            auto& table = state["processes"];
            table.erase(std::find_if(table.begin(),table.end(),[&](const Json& item){return item["pid"] == pid;}));
            emit(events,now,"process.deleted","Deleted P"+std::to_string(pid),{{"pid",pid}});
        }
        wakeResources(now); resourceStatus(now);
    } else if (action == "policy") configure({{"policy",values}});
    else if (action == "memory.configure") {
        const auto& blocks = state["memory"]["blocks"];
        require(std::none_of(blocks.begin(),blocks.end(),[](const Json& b){return b["pid"] != 0;}),"Release all allocations before reconfiguring physical memory");
        state["memory"] = memory::setup(values);
        emit(events,now,"memory.configured","Reinitialized physical memory",values);
    } else if (action == "memory.strategy") configure({{"memoryStrategy",values.at("strategy")}});
    else if (action == "memory.allocate") {
        const int tag = integer(values,"owner",1,1,99999);
        const int size = integer(values,"size",64,1,1048576);
        const bool success = memory::allocate(state["memory"],-tag,size);
        emit(events,now,success ? "memory.allocated" : "memory.unavailable",
             success ? "Allocated standalone block A"+std::to_string(tag) : "No free partition can fit "+std::to_string(size)+" KiB",
             {{"owner",-tag},{"size",size}});
    } else if (action == "memory.release") {
        const int owner = integer(values,"owner",1,1,99999);
        require(memory::release(state["memory"],-owner),"Allocation does not exist");
        emit(events,now,"memory.released","Released standalone allocations for A"+std::to_string(owner),{{"owner",-owner}});
    } else if (action == "paging.configure") {
        paging = memory::paging(values); state["runtimePaging"] = runtimePaging(paging);
        emit(events,now,"page.configured","Reinitialized page frames");
    } else if (action == "paging.reference") {
        const std::size_t cursor = paging["cursor"];
        require(cursor < paging["references"].size(),"The reference sequence is complete");
        const bool hit = memory::reference(paging,paging["references"][cursor]);
        emit(events,now,hit ? "page.hit" : "page.fault","Referenced address "+paging["last"]["address"].dump(),paging["last"]);
    } else if (action == "resource.add") {
        resources::add(res,values);
        const auto& type = res["types"].back();
        emit(events,now,"resource.created","Added "+type["name"].get<std::string>(),type);
    } else if (action == "resource.banker") configure({{"banker",values.at("enabled")}});
    else if (action == "resource.claim" || action == "resource.request" || action == "resource.release") {
        auto& p = process(pid);
        require(living(p),"Terminated processes cannot hold resources");
        if (action == "resource.claim") {
            resources::claim(res,pid,values);
            emit(events,now,"resource.claim","Set maximum claim for P"+std::to_string(pid),{{"pid",pid},{"vector",values}});
        } else if (action == "resource.release") {
            resources::release(res,pid,values);
            emit(events,now,"resource.released","Released resources held by P"+std::to_string(pid),{{"pid",pid},{"vector",values}});
            wakeResources(now);
        } else {
            require(p["state"] != "Suspended" && !(p["state"] == "Blocked" && p["blocked"] == "io"),"Process must be available to request resources");
            if (p["state"] == "New") {
                require(p["arrival"] <= now,"Process has not arrived");
                require(memory::allocate(state["memory"],pid,p["memory"]),"Process is waiting for enough contiguous memory");
                emit(events,now,"memory.allocated","Admitted P"+std::to_string(pid)+" into memory",{{"pid",pid},{"size",p["memory"]}});
                ready(p,now,"Admitted before resource request");
            }
            const auto message = resources::request(res,pid,values);
            res["last"] = message;
            const auto& pending = res["rows"][std::to_string(pid)]["pending"];
            const bool waiting = std::any_of(pending.begin(),pending.end(),[](const Json& item){return item != 0;});
            if (waiting && p["state"] != "Blocked") { detach(pid); p["blocked"] = "resource"; transition(p,"Blocked",now,"Waiting for resources"); }
            if (!waiting && p["state"] == "Blocked" && p["blocked"] == "resource") ready(p,now,"Resource request resolved");
            emit(events,now,message.starts_with("Granted") ? "resource.allocated" : "resource.requested",message,{{"pid",pid},{"vector",values}});
        }
        resourceStatus(now);
    } else if (action == "sync.configure") {
        state["sync"] = sync::setup(values); emit(events,now,"sync.configured","Reinitialized synchronization model",values);
    } else if (action == "sync.step") {
        require(sync::step(state["sync"]),"Synchronization trace is at its 256-step limit");
        const auto& last = state["sync"]["log"].back();
        emit(events,now,"sync.step","T"+std::to_string(last["thread"].get<int>()+1)+" · "+last["message"].get<std::string>(),last);
    } else throw std::invalid_argument("Unknown action: "+action);
}
Json Simulation::metrics() const {
    const int time = state["time"];
    int finishedCount = 0, wait = 0, turnaround = 0, response = 0, busy = 0, switches = 0;
    Json cores = array(), rows = array();
    for (const auto& p : state["processes"]) {
        int elapsed = -1, latency = p["first"] == -1 ? -1 : p["first"].get<int>()-p["arrival"].get<int>();
        if (p["completion"] != -1 && p["remaining"] == 0) {
            elapsed = p["completion"].get<int>()-p["arrival"].get<int>();
            ++finishedCount; wait += p["waiting"].get<int>(); turnaround += elapsed; response += latency;
        }
        rows.push_back({{"pid",p["pid"]},{"name",p["name"]},{"waiting",p["waiting"]},{"turnaround",elapsed},
                        {"response",latency},{"completion",p["completion"]}});
    }
    for (const auto& lane : state["cores"]) {
        const int active = lane["busy"];
        busy += active; switches += lane["switches"].get<int>();
        cores.push_back({{"busy",active},{"overhead",lane["overhead"]},{"switches",lane["switches"]},{"utilization",time ? 100.0*active/time : 0.0}});
    }
    const auto& paging = state["paging"];
    const int refs = paging["cursor"];
    const auto& res = state["resources"];
    auto report = resources::inspect(res);
    return {{"time",time},{"completed",finishedCount},{"waiting",finishedCount ? 1.0*wait/finishedCount : 0.0},
            {"turnaround",finishedCount ? 1.0*turnaround/finishedCount : 0.0},{"response",finishedCount ? 1.0*response/finishedCount : 0.0},
            {"throughput",time ? 1.0*finishedCount/time : 0.0},{"utilization",time ? 100.0*busy/(time*cores.size()) : 0.0},
            {"switches",switches},{"cores",cores},{"processes",rows},{"memory",memory::stats(state["memory"])},
            {"faults",paging["faults"]},{"hitRate",refs ? 100.0*paging["hits"].get<int>()/refs : 0.0},
            {"faultRate",refs ? 100.0*paging["faults"].get<int>()/refs : 0.0},
            {"resourceUtilization",report["total"] == 0 ? 0.0 : 100.0*report["used"].get<int>()/report["total"].get<int>()},
            {"deadlocks",state["deadlocks"]}};
}
Json Simulation::configuration() const {
    Json processes = array();
    std::map<int,int> ids;
    int next = 1;
    for (const auto& p : state["processes"]) ids[p["pid"]] = next++;
    for (const auto& p : state["processes"]) {
        Json def = p["definition"];
        const int parent = def["parent"];
        def["parent"] = ids.contains(parent) ? ids[parent] : 0;
        processes.push_back(std::move(def));
    }
    Json init = {{"policy",state["policy"]},{"processes",processes},{"memory",state["memory"]},{"paging",state["paging"]},
                 {"resources",state["resources"]},{"sync",state["sync"]}};
    for (const auto* key : {"blocks"}) init["memory"].erase(key);
    for (const auto* key : {"frames","owners","loaded","used","cursor","hits","faults","last","trace"}) init["paging"].erase(key);
    for (const auto* key : {"rows","last"}) init["resources"].erase(key);
    init["sync"] = {{"model",state["sync"]["model"]},{"policy",state["sync"]["policy"]},
                    {"capacity",state["sync"]["capacity"]},{"threads",state["sync"]["threads"].size()}};
    if(state.contains("terminalObservation"))init["terminalObservation"]=state.at("terminalObservation");
    return init;
}
}
