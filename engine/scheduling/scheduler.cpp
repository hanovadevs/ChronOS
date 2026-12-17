#include "scheduling/scheduler.hpp"
namespace chronos {
Json Policy::data() const {
    return {{"algorithm",algorithm},{"quantum",quantum},{"overhead",overhead},{"cores",cores},{"boost",boost}};
}
Policy Policy::parse(const Json& input, const Policy& previous) {
    require(input.is_object(),"Scheduling configuration must be an object");
    Policy result = previous;
    result.algorithm = input.value("algorithm",previous.algorithm);
    require(std::find(Algorithms.begin(), Algorithms.end(), result.algorithm) != Algorithms.end(),"Unknown scheduling algorithm");
    result.quantum = integer(input,"quantum",previous.quantum,1,100);
    result.overhead = integer(input,"overhead",previous.overhead,0,25);
    result.cores = integer(input,"cores",previous.cores,1,8);
    result.boost = integer(input,"boost",previous.boost,1,1000);
    return result;
}
int Policy::slice(int level) const {
    if (algorithm == "RR") return quantum;
    if (algorithm == "MLFQ") return quantum * (1 << level);
    return 0;
}
bool Policy::preemptive() const { return algorithm == "SRTF" || algorithm == "PPRIORITY" || algorithm == "MLFQ"; }
bool Policy::outranks(const Json& candidate, const Json& running) const {
    if (algorithm == "SRTF") return candidate.at("burstLeft") < running.at("burstLeft");
    if (algorithm == "PPRIORITY") return candidate.at("priority") < running.at("priority");
    if (algorithm == "MLFQ") return candidate.at("level") < running.at("level");
    return false;
}
bool Policy::before(const Json& a, const Json& b) const {
    if (algorithm == "SJF" || algorithm == "SRTF") {
        if (a.at("burstLeft") != b.at("burstLeft")) return a.at("burstLeft") < b.at("burstLeft");
    }
    if (algorithm == "PRIORITY" || algorithm == "PPRIORITY") {
        if (a.at("priority") != b.at("priority")) return a.at("priority") < b.at("priority");
    }
    if (algorithm == "SJF" || algorithm == "SRTF" || algorithm == "PRIORITY" || algorithm == "PPRIORITY")
        return std::tie(a.at("arrival"),a.at("pid")) < std::tie(b.at("arrival"),b.at("pid"));
    if (algorithm == "MLFQ" && a.at("level") != b.at("level")) return a.at("level") < b.at("level");
    return std::tie(a.at("queueOrder"),a.at("arrival"),a.at("pid")) < std::tie(b.at("queueOrder"),b.at("arrival"),b.at("pid"));
}
}
