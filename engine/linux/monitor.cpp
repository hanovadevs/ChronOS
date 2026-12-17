#include "linux/monitor.hpp"
#include <filesystem>
#include <fstream>
#include <sstream>
#ifdef __linux__
#include <sys/utsname.h>
#include <unistd.h>
#endif
namespace chronos {
Json Monitor::sample() {
    std::scoped_lock lock(mutex);
#ifndef __linux__
    return {{"supported",false},{"environment","Unsupported"},{"reason","Start the backend on Linux or WSL to read Linux kernel counters."}};
#else
    const auto now = std::chrono::steady_clock::now();
    const double seconds = std::chrono::duration<double>(now-last).count();
    if (!cached.is_null() && seconds < 0.2) return cached;
    std::ifstream cpuFile("/proc/stat"), memFile("/proc/meminfo"), uptimeFile("/proc/uptime");
    if (!cpuFile || !memFile || !uptimeFile)
        return {{"supported",false},{"environment","Linux without procfs"},{"reason","Required /proc kernel files cannot be read."}};
    struct utsname info{};
    const std::string kernel = uname(&info) == 0 ? info.release : "";
    auto normalized = kernel;
    std::transform(normalized.begin(),normalized.end(),normalized.begin(),[](unsigned char c){return std::tolower(c);});
    const std::string environment = normalized.find("microsoft") == std::string::npos ? "Native Linux" : "WSL";
    Json cores = array(), overall = nullptr;
    std::map<std::string,Cpu> currentCpu;
    std::string line;
    while (std::getline(cpuFile,line) && line.starts_with("cpu")) {
        std::istringstream values(line);
        std::string name;
        std::uint64_t counters[8]{};
        values >> name;
        for (auto& counter : counters) values >> counter;
        Cpu current{0,counters[3]+counters[4]};
        for (auto counter : counters) current.total += counter;
        currentCpu[name] = current;
        Json utilization = nullptr;
        if (const auto previous = cpu.find(name); previous != cpu.end() && current.total > previous->second.total
            && current.idle >= previous->second.idle) {
            const auto total = current.total-previous->second.total;
            const auto idle = current.idle-previous->second.idle;
            utilization = 100.0*(total-std::min(total,idle))/total;
        }
        if (name == "cpu") overall = utilization;
        else cores.push_back({{"name",name},{"usage",utilization}});
    }
    std::map<std::string,std::uint64_t> memory;
    while (std::getline(memFile,line)) {
        std::istringstream values(line);
        std::string name;
        std::uint64_t kb{};
        if (values >> name >> kb) memory[name] = kb;
    }
    double uptime = 0;
    Json uptimeValue = nullptr;
    if (uptimeFile >> uptime) uptimeValue = uptime;
    Json table = array();
    std::map<int,Process> currentProcesses;
    const auto ticksPerSecond = sysconf(_SC_CLK_TCK);
    std::error_code error;
    for (auto it = std::filesystem::directory_iterator("/proc",error); !error && it != std::filesystem::directory_iterator(); it.increment(error)) {
        const auto directory = it->path();
        const auto id = directory.filename().string();
        if (id.empty() || id.size() > 9 || id.find_first_not_of("0123456789") != std::string::npos) continue;
        std::ifstream stat(directory/"stat"), status(directory/"status");
        if (!std::getline(stat,line)) continue;
        const auto first = line.find('('), end = line.rfind(')');
        if (first == std::string::npos || end == std::string::npos || end <= first || line.size() <= end+2) continue;
        const auto name = line.substr(first+1,end-first-1);
        std::istringstream fields(line.substr(end+2));
        char state{};
        int pid = std::stoi(id), parent{}, threads{};
        std::string ignored;
        std::uint64_t user{}, system{}, start{};
        fields >> state >> parent;
        for (int i = 5; i <= 13; ++i) fields >> ignored;
        fields >> user >> system;
        for (int i = 16; i <= 19; ++i) fields >> ignored;
        fields >> threads >> ignored >> start;
        if (!fields) continue;
        Json rss = nullptr, usage = nullptr;
        while (std::getline(status,line)) if (line.starts_with("VmRSS:")) {
            std::istringstream kb(line.substr(6));
            std::uint64_t value{};
            if (kb >> value) rss = value;
            break;
        }
        const auto counters = user+system;
        currentProcesses[pid] = {start,counters};
        if (const auto previous = processes.find(pid); previous != processes.end() && previous->second.start == start
            && counters >= previous->second.ticks && ticksPerSecond > 0 && seconds > 0)
            usage = 100.0*(counters-previous->second.ticks)/(ticksPerSecond*seconds);
        table.push_back({{"pid",pid},{"parent",parent},{"name",name},{"state",std::string(1,state)},
                         {"threads",threads},{"rss",rss},{"cpu",usage}});
    }
    cpu = std::move(currentCpu);
    processes = std::move(currentProcesses);
    last = now;
    const auto value = [&](const char* key) -> Json { return memory.contains(key) ? Json(memory.at(key)) : Json(nullptr); };
    cached = {{"supported",true},{"environment",environment},{"kernel",kernel},{"uptime",uptimeValue},{"cpu",overall},
              {"cores",cores},{"memory",{{"total",value("MemTotal:")},{"available",value("MemAvailable:")},
              {"swapTotal",value("SwapTotal:")},{"swapFree",value("SwapFree:")}}},{"processes",table}};
    return cached;
#endif
}
}
