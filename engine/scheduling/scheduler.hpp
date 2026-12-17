#pragma once
#include "core/common.hpp"
namespace chronos {
inline const std::vector<std::string> Algorithms{"FCFS","SJF","SRTF","RR","PRIORITY","PPRIORITY","MLFQ"};
struct Policy {
    std::string algorithm = "RR";
    int quantum = 3, overhead = 0, cores = 2, boost = 20;
    Json data() const;
    static Policy parse(const Json& input, const Policy& previous);
    int slice(int level) const;
    bool preemptive() const;
    bool outranks(const Json& candidate, const Json& running) const;
    bool before(const Json& a, const Json& b) const;
};
}
