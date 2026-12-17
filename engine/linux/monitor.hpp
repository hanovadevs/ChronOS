#pragma once
#include "core/common.hpp"
#include <chrono>
#include <mutex>
namespace chronos {
class Monitor {
public:
    Json sample();
private:
    struct Cpu { std::uint64_t total, idle; };
    struct Process { std::uint64_t start, ticks; };
    std::mutex mutex;
    std::map<std::string,Cpu> cpu;
    std::map<int,Process> processes;
    std::chrono::steady_clock::time_point last;
    Json cached;
};
}
