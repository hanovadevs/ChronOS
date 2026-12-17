#include "memory/memory.hpp"
namespace chronos::memory {
Json setup(const Json& input) {
    require(input.is_object(),"Memory configuration must be an object");
    const auto total = integer(input,"total",1024,1,1048576);
    const auto partition = integer(input,"partition",128,1,1048576);
    const auto mode = option(input,"mode","variable",{"fixed","variable"});
    const auto strategy = option(input,"strategy","first",{"first","best","worst"});
    Json blocks = array();
    const int stride = mode == "fixed" ? partition : total;
    require((total + stride - 1) / stride <= 256,"At most 256 fixed partitions are supported");
    for (int start = 0; start < total; start += stride)
        blocks.push_back({{"start",start},{"size",std::min(stride,total-start)},{"pid",0},{"used",0}});
    return {{"total",total},{"partition",partition},{"mode",mode},{"strategy",strategy},{"blocks",blocks}};
}
bool allocate(Json& state, int pid, int size) {
    auto& blocks = state["blocks"];
    int choice = -1;
    const auto strategy = state["strategy"];
    for (int i = 0; i < static_cast<int>(blocks.size()); ++i) {
        const auto& block = blocks[i];
        if (block["pid"] != 0 || block["size"] < size) continue;
        if (choice < 0 || (strategy == "best" && block["size"] < blocks[choice]["size"])
            || (strategy == "worst" && block["size"] > blocks[choice]["size"])) choice = i;
        if (strategy == "first") break;
    }
    if (choice == -1) return false;
    auto& block = blocks[choice];
    const int start = block["start"], span = block["size"];
    block["pid"] = pid;
    block["used"] = size;
    if (state["mode"] == "variable" && span > size) {
        block["size"] = size;
        blocks.insert(blocks.begin() + choice + 1, Json{{"start",start+size},{"size",span-size},{"pid",0},{"used",0}});
    }
    return true;
}
bool release(Json& state, int pid) {
    auto& blocks = state["blocks"];
    bool found = false;
    for (auto& block : blocks) {
        if (block["pid"] != pid) continue;
        block["pid"] = 0;
        block["used"] = 0;
        found = true;
    }
    if (state["mode"] == "variable") {
        for (std::size_t i = 1; i < blocks.size();) {
            if (blocks[i-1]["pid"] == 0 && blocks[i]["pid"] == 0) {
                blocks[i-1]["size"] = blocks[i-1]["size"].get<int>() + blocks[i]["size"].get<int>();
                blocks.erase(i);
            } else ++i;
        }
    }
    return found;
}
Json stats(const Json& state) {
    int free = 0, largest = 0, internal = 0, allocated = 0;
    for (const auto& b : state["blocks"]) {
        int size = b["size"], used = b["used"];
        if (b["pid"] == 0) { free += size; largest = std::max(largest,size); }
        else { allocated += used; internal += size-used; }
    }
    return {{"free",free},{"largest",largest},{"external",state["mode"] == "variable" ? free-largest : 0},
            {"internal",internal},{"allocated",allocated}};
}
Json paging(const Json& input) {
    require(input.is_object(),"Paging configuration must be an object");
    const int count = integer(input,"count",3,1,32), pageSize = integer(input,"pageSize",256,1,65536);
    const auto references = integers(input.value("references",Json{1792,0,256,512,0,768,0,1024,512,768,0,768,512}),0,16777215,256);
    return {{"strategy",option(input,"strategy","lru",{"fifo","lru","optimal"})},
            {"pageSize",pageSize},{"count",count},{"frames",std::vector<int>(count,-1)},{"owners",std::vector<int>(count,0)},
            {"loaded",std::vector<int>(count,-1)},{"used",std::vector<int>(count,-1)},
            {"references",references},{"cursor",0},{"hits",0},{"faults",0},{"last",nullptr},{"trace",array()}};
}
bool reference(Json& state, int address, int owner) {
    const int size = state["pageSize"], cursor = state["cursor"];
    const int page = address / size;
    auto frames = state["frames"].get<std::vector<int>>();
    int frame = -1;
    for (int i = 0; i < static_cast<int>(frames.size()); ++i)
        if (frames[i] == page && state["owners"][i] == owner) { frame = i; break; }
    const bool hit = frame >= 0;
    int evicted = -1, evictedOwner = 0;
    if (!hit) {
        const auto empty = std::find(frames.begin(),frames.end(),-1);
        if (empty != frames.end()) frame = static_cast<int>(empty-frames.begin());
        else {
            frame = 0;
            if (state["strategy"] == "optimal") {
                const auto refs = state["references"].get<std::vector<int>>();
                auto nextUse = [&](int candidate) {
                    for (int i = cursor+1; i < static_cast<int>(refs.size()); ++i)
                        if (refs[i] / size == frames[candidate]) return i;
                    return static_cast<int>(refs.size());
                };
                for (int i = 1; i < static_cast<int>(frames.size()); ++i)
                    if (nextUse(i) > nextUse(frame)) frame = i;
            } else {
                const auto& order = state[state["strategy"] == "fifo" ? "loaded" : "used"];
                for (int i = 1; i < static_cast<int>(frames.size()); ++i)
                    if (order[i] < order[frame]) frame = i;
            }
            evicted = frames[frame]; evictedOwner = state["owners"][frame];
        }
        state["frames"][frame] = page;
        state["owners"][frame] = owner;
        state["loaded"][frame] = cursor;
    }
    state["used"][frame] = cursor;
    const char* counter = hit ? "hits" : "faults";
    state[counter] = state[counter].get<int>() + 1;
    state["cursor"] = cursor + 1;
    state["last"] = {{"address",address},{"page",page},{"offset",address%size},{"frame",frame},
                     {"physical",frame*size+address%size},{"hit",hit},{"evicted",evicted},{"owner",owner},{"evictedOwner",evictedOwner}};
    if (owner > 0 && state["trace"].size() >= 96) state["trace"].erase(0);
    state["trace"].push_back(state["last"]);
    return hit;
}
void unmap(Json& state,int owner) {
    for (std::size_t i = 0; i < state["frames"].size(); ++i) if (state["owners"][i] == owner) {
        state["frames"][i] = -1; state["owners"][i] = 0; state["loaded"][i] = -1; state["used"][i] = -1;
    }
}
}
