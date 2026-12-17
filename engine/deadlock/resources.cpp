#include "deadlock/resources.hpp"
#include <numeric>
#include <set>
namespace chronos::resources {
using Vector = std::vector<int>;
using Matrix = std::map<int,Vector>;
namespace {
bool fits(const Vector& demand, const Vector& work) {
    for (std::size_t i = 0; i < work.size(); ++i) if (demand[i] > work[i]) return false;
    return true;
}
void subtract(Vector& a, const Vector& b) {
    for (std::size_t i = 0; i < a.size(); ++i) a[i] -= b[i];
}
void give(Json& state, int pid, const Vector& demand) {
    auto& held = state["rows"][std::to_string(pid)]["allocation"];
    for (std::size_t i = 0; i < demand.size(); ++i) held[i] = held[i].get<int>() + demand[i];
}
std::pair<Vector,Vector> finish(Vector work, const Matrix& held, const Matrix& demand, bool detection) {
    std::set<int> unfinished;
    for (const auto& [pid,values] : held) {
        if (!detection || std::any_of(values.begin(),values.end(),[](int value){return value > 0;})) unfinished.insert(pid);
    }
    Vector sequence;
    bool progress = true;
    while (progress) {
        progress = false;
        for (auto it = unfinished.begin(); it != unfinished.end();) {
            const int pid = *it;
            if (!fits(demand.at(pid),work)) { ++it; continue; }
            for (std::size_t i = 0; i < work.size(); ++i) work[i] += held.at(pid)[i];
            sequence.push_back(pid);
            it = unfinished.erase(it);
            progress = true;
        }
    }
    return {sequence,Vector(unfinished.begin(),unfinished.end())};
}
Vector vectorFor(const Json& state,const Json& input) {
    auto values = integers(input,0,9999,12);
    require(values.size() == state["types"].size(),"Supply one value for every resource type");
    return values;
}
}
Json setup(const Json& input) {
    require(input.is_object(),"Resource configuration must be an object");
    Json result{{"types",array()},{"rows",Json::object()},{"banker",input.value("banker",false)},{"last",""}};
    auto types = input.value("types",Json{{{"name","Lock A"},{"capacity",1}},{{"name","Lock B"},{"capacity",1}}});
    require(types.is_array(),"Resource types must be a list");
    for (const auto& type : types) add(result,type);
    return result;
}
void add(Json& state,const Json& input) {
    auto& types = state["types"];
    require(types.size() < 12,"At most 12 resource types are supported");
    const auto name = label(input,"name","Resource "+std::to_string(types.size()+1));
    require(std::none_of(types.begin(),types.end(),[&](const Json& type){return type["name"] == name;}),"Resource names must be unique");
    types.push_back({{"name",name},{"capacity",integer(input,"capacity",1,1,9999)}});
    for (auto& row : state["rows"]) for (const char* key : {"max","allocation","pending"}) row[key].push_back(0);
}
void claim(Json& state,int pid,const Json& input) {
    auto maximum = vectorFor(state,input);
    auto& row = state["rows"][std::to_string(pid)];
    if (row.is_null()) row = {{"allocation",Vector(maximum.size(),0)},{"pending",Vector(maximum.size(),0)}};
    for (std::size_t i = 0; i < maximum.size(); ++i) {
        require(maximum[i] <= state["types"][i]["capacity"],"Maximum claim exceeds total resource capacity");
        require(maximum[i] >= row["allocation"][i].get<int>() + row["pending"][i].get<int>(),"Maximum claim is below allocated plus pending resources");
    }
    row["max"] = maximum;
}
Json inspect(const Json& state) {
    Vector available;
    for (const auto& type : state["types"]) available.push_back(type["capacity"]);
    Matrix held, need, pending;
    for (auto [key,row] : state["rows"].items()) {
        const int pid = std::stoi(key);
        held[pid] = row["allocation"].get<Vector>();
        need[pid] = row["max"].get<Vector>();
        pending[pid] = row["pending"].get<Vector>();
        subtract(need[pid],held[pid]); subtract(available,held[pid]);
    }
    auto [sequence,unsafe] = finish(available,held,need,false);
    auto [resolved,deadlocked] = finish(available,held,pending,true);
    Json matrix = array();
    std::map<int,Vector> graph;
    bool single = true;
    int total = 0, used = 0;
    for (std::size_t i = 0; i < available.size(); ++i) {
        const int capacity = state["types"][i]["capacity"];
        single &= capacity == 1;
        total += capacity;
        used += capacity-available[i];
    }
    for (const auto& [pid,allocation] : held) {
        matrix.push_back({{"pid",pid},{"allocation",allocation},{"max",state["rows"][std::to_string(pid)]["max"]},
                          {"need",need[pid]},{"pending",pending[pid]}});
        for (std::size_t i = 0; i < available.size(); ++i)
            for (const auto& [holder,units] : held)
                if (pending[pid][i] > 0 && units[i] > 0) graph[pid].push_back(holder);
    }
    std::set<int> cycles;
    if (single) for (const auto& [start,edges] : graph) {
        std::set<int> visited;
        std::function<bool(int)> returns = [&](int node) {
            if (node == start) return true;
            if (!visited.insert(node).second) return false;
            const auto edgesAtNode = graph.find(node);
            return edgesAtNode != graph.end() && std::any_of(edgesAtNode->second.begin(),edgesAtNode->second.end(),returns);
        };
        if (std::any_of(edges.begin(),edges.end(),returns)) cycles.insert(start);
    }
    return {{"available",available},{"safe",unsafe.empty()},{"sequence",sequence},{"deadlocked",deadlocked},
            {"singleInstance",single},{"cycle",cycles},{"matrix",matrix},{"used",used},{"total",total}};
}
std::string request(Json& state,int pid,const Json& input) {
    const auto demand = vectorFor(state,input);
    const auto key = std::to_string(pid);
    require(state["rows"].contains(key),"Set a maximum claim for this process first");
    require(std::any_of(demand.begin(),demand.end(),[](int v){return v > 0;}),"Request at least one instance");
    auto& row = state["rows"][key];
    Vector need = row["max"]; subtract(need,row["allocation"]);
    require(fits(demand,need),"Request exceeds the remaining maximum claim");
    const auto report = inspect(state);
    if (!fits(demand,report["available"])) {
        row["pending"] = demand;
        return "Queued request for P"+key+". Available "+report["available"].dump()+" cannot satisfy "+input.dump()+".";
    }
    auto proposed = state;
    give(proposed,pid,demand);
    proposed["rows"][key]["pending"] = Vector(demand.size(),0);
    const auto assessment = inspect(proposed);
    if (state["banker"] == true && assessment["safe"] == false) {
        row["pending"] = Vector(demand.size(),0);
        return "Refused request for P"+key+". The tentative allocation has no Banker's safe sequence.";
    }
    state = std::move(proposed);
    return "Granted "+input.dump()+" to P"+key+". "+(assessment["safe"] == true
        ? "Safe completion sequence "+assessment["sequence"].dump()+"." : "No guaranteed safe completion sequence.");
}
void release(Json& state,int pid,const Json& input) {
    const auto demand = vectorFor(state,input);
    const auto key = std::to_string(pid);
    require(state["rows"].contains(key),"This process has no resource claim");
    require(fits(demand,state["rows"][key]["allocation"]),"Cannot release more instances than the process holds");
    Vector negative = demand;
    for (int& value : negative) value = -value;
    give(state,pid,negative);
}
void remove(Json& state,int pid) { state["rows"].erase(std::to_string(pid)); }
std::vector<int> resolve(Json& state) {
    std::vector<int> granted;
    const auto report = inspect(state);
    for (const auto& row : report["matrix"]) {
        const int pid = row["pid"];
        const Vector need = row["pending"];
        if (std::none_of(need.begin(),need.end(),[](int v){return v > 0;}) || !fits(need,inspect(state)["available"])) continue;
        auto proposed = state;
        give(proposed,pid,need);
        proposed["rows"][std::to_string(pid)]["pending"] = Vector(need.size(),0);
        if (state["banker"] == true && inspect(proposed)["safe"] == false) continue;
        state = std::move(proposed);
        granted.push_back(pid);
    }
    return granted;
}
}
