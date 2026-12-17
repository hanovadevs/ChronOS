#include "synchronization/sync.hpp"
#include <condition_variable>
#include <deque>
#include <mutex>
#include <numeric>
#include <thread>
namespace chronos::sync {
Json setup(const Json& input) {
    require(input.is_object(),"Synchronization configuration must be an object");
    const auto model = option(input,"model","buffer",{"buffer","philosophers","readers","critical"});
    const auto strategy = option(input,"policy","safe",{"safe","unsafe","reader-first","writer-first","semaphore"});
    require((strategy != "reader-first" && strategy != "writer-first") || model == "readers","Reader/writer preference requires the readers–writers model");
    require(strategy != "semaphore" || model == "critical","Counting semaphore requires the critical section model");
    const int count = integer(input,"threads",5,2,12), capacity = integer(input,"capacity",3,1,32);
    Json threads = array();
    for (int i = 0; i < count; ++i)
        threads.push_back({{"id",i},{"phase",0},{"state","ready"},{"local",0},{"wait",0},{"operations",0}});
    return {{"model",model},{"policy",strategy},{"capacity",capacity},{"threads",threads},{"tick",0},{"cursor",0},
            {"forks",std::vector<int>(count,-1)},{"items",0},{"produced",0},{"consumed",0},{"violations",0},
            {"owner",-1},{"readers",0},{"inside",0},{"value",0},{"writes",0},{"deadlock",false},
            {"starvation",0},{"log",array()}};
}
void policy(Json& state, const std::string& name) {
    const auto validated = setup({{"model",state["model"]},{"policy",name},{"threads",state["threads"].size()},{"capacity",state["capacity"]}});
    require(state["inside"] == 0 && state["owner"] == -1 && state["readers"] == 0
        && std::none_of(state["forks"].begin(),state["forks"].end(),[](const Json& fork){return fork != -1;}),
        "Change synchronization policy at a checkpoint with no critical section or forks held");
    for (const auto& thread : state["threads"]) require(thread["phase"] == 0,"Let in-flight synchronization operations finish before changing policy");
    state["policy"] = validated["policy"];
}
bool step(Json& state) {
    const int t = state["tick"], id = state["cursor"], count = static_cast<int>(state["threads"].size());
    if (t >= 256) return false;
    auto& thread = state["threads"][id];
    const std::string model = state["model"], policy = state["policy"];
    const bool safe = policy != "unsafe";
    int phase = thread["phase"];
    bool blocked = false;
    std::string message;
    auto increment = [](Json& object,const char* key,int by = 1) { object[key] = object[key].get<int>() + by; };
    if (model == "buffer") {
        const bool producer = id % 2 == 0;
        const int items = state["items"], capacity = state["capacity"];
        if (safe && ((producer && items >= capacity) || (!producer && items == 0))) {
            blocked = true; message = producer ? "Waiting on empty-slot semaphore" : "Waiting on filled-slot semaphore";
        } else {
            increment(state,"items",producer ? 1 : -1);
            increment(state,producer ? "produced" : "consumed");
            increment(thread,"operations");
            if (state["items"] < 0 || state["items"] > capacity) increment(state,"violations");
            message = producer ? "Produced one item" : "Consumed one item";
        }
    } else if (model == "philosophers") {
        auto& forks = state["forks"];
        const int neighbor = (id+1)%count;
        const int first = safe ? std::min(id,neighbor) : id, second = first == id ? neighbor : id;
        if (phase == 2) { forks[first] = -1; forks[second] = -1; phase = 0; message = "Released both forks"; }
        else if (const int desired = phase == 0 ? first : second; forks[desired] != -1) {
            blocked = true; message = "Waiting for fork "+std::to_string(desired+1);
        } else {
            forks[desired] = id; ++phase;
            message = "Acquired fork "+std::to_string(desired+1);
            if (phase == 2) { increment(thread,"operations"); message += " and began eating"; }
        }
    } else if (model == "critical") {
        if (phase == 0) {
            const int limit = policy == "semaphore" ? state["capacity"].get<int>() : 1;
            if (safe && state["inside"] >= limit) { blocked = true; message = "Waiting for a permit"; }
            else {
                increment(state,"inside");
                if (state["inside"] > 1) increment(state,"violations");
                thread["local"] = state["value"]; phase = 1;
                message = "Entered critical section and read "+state["value"].dump();
            }
        } else {
            state["value"] = thread["local"].get<int>() + 1;
            increment(state,"inside",-1); increment(state,"writes"); increment(thread,"operations"); phase = 0;
            message = "Wrote "+state["value"].dump()+" and left critical section";
        }
    } else {
        const bool writer = id % 3 == 0;
        bool writerWaiting = false;
        for (const auto& other : state["threads"])
            if (other["id"].get<int>() % 3 == 0 && other["state"] == "blocked") writerWaiting = true;
        if (phase == 0 && safe && (state["owner"] != -1 || (writer && state["readers"] != 0)
            || (!writer && policy != "reader-first" && writerWaiting))) {
            blocked = true; message = writer ? "Waiting for exclusive access" : "Waiting for reader access";
        } else if (phase == 0) {
            if (state["owner"] != -1 || (writer && state["readers"] != 0)) increment(state,"violations");
            if (writer) { state["owner"] = id; increment(state,"inside"); }
            else increment(state,"readers");
            phase = 1;
            message = writer ? "Started writing" : "Started reading "+state["value"].dump();
        } else {
            if (writer) {
                increment(state,"inside",-1);
                state["owner"] = -1;
                for (const auto& other : state["threads"])
                    if (other["id"] != id && other["id"].get<int>() % 3 == 0 && other["phase"] == 1) state["owner"] = other["id"];
                increment(state,"value"); increment(state,"writes");
            } else increment(state,"readers",-1);
            increment(thread,"operations"); phase = 0;
            message = writer ? "Finished writing" : "Finished reading";
        }
    }
    thread["phase"] = phase;
    thread["state"] = blocked ? "blocked" : (phase == 0 ? "ready" : "active");
    thread["wait"] = blocked ? thread["wait"].get<int>() + 1 : 0;
    int longest = 0;
    for (const auto& entry : state["threads"]) longest = std::max(longest,entry["wait"].get<int>());
    state["starvation"] = std::max(longest,state["starvation"].get<int>());
    if (model == "philosophers") {
        bool frozen = true;
        for (const auto& entry : state["threads"]) {
            const int i = entry["id"], followed = (i+1)%count;
            const int first = safe ? std::min(i,followed) : i, second = first == i ? followed : i;
            const int p = entry["phase"];
            if (p == 2 || state["forks"][p == 0 ? first : second] == -1) { frozen = false; break; }
        }
        state["deadlock"] = frozen;
    }
    state["tick"] = t+1; state["cursor"] = (id+1)%count;
    state["log"].push_back({{"tick",t},{"thread",id},{"state",thread["state"]},{"message",message}});
    return true;
}
Json demonstrate(int count) {
    constexpr int capacity = 3, total = 60;
    require(count >= 2 && count <= 12,"Worker count must be between 2 and 12");
    std::mutex mutex;
    std::condition_variable signal;
    std::deque<int> queue;
    long long sum = 0;
    int consumed = 0, peak = 0;
    bool finished = false;
    std::vector<std::jthread> workers;
    workers.reserve(count);
    try {
        for (int i = 0; i < count-1; ++i) workers.emplace_back([&] {
            std::unique_lock lock(mutex);
            for (;;) {
                signal.wait(lock,[&] { return finished || !queue.empty(); });
                if (queue.empty()) return;
                sum += queue.front(); queue.pop_front(); ++consumed;
                signal.notify_all();
            }
        });
        workers.emplace_back([&] {
            for (int value = 1; value <= total; ++value) {
                std::unique_lock lock(mutex);
                signal.wait(lock,[&] { return queue.size() < capacity; });
                queue.push_back(value); peak = std::max(peak,static_cast<int>(queue.size()));
                signal.notify_all();
            }
            { std::scoped_lock lock(mutex); finished = true; }
            signal.notify_all();
        });
    } catch (...) {
        { std::scoped_lock lock(mutex); finished = true; }
        signal.notify_all();
        throw;
    }
    workers.clear();
    return {{"workers",count},{"produced",total},{"consumed",consumed},{"checksum",sum},{"peak",peak},{"capacity",capacity}};
}
}
