#pragma once
#include "core/common.hpp"

namespace chronos::terminal {
inline Json draft(const Json& command,const std::string& session) {
    Json processes=array(), dependencies=array();
    const auto& stages=command.at("stages");
    for (std::size_t i=0;i<stages.size();++i) {
        const auto& stage=stages[i];
        const auto usage=stage.value("usage",Json(nullptr));
        const auto began=stage.value("startedAt",Json(nullptr));
        const auto completed=stage.value("finishedAt",Json(nullptr));
        const auto& terminalStart=command.at("startedAt");
        const double cpu=usage.is_object()?(usage.at("userUs").get<double>()+usage.at("systemUs").get<double>())/1000:-1;
        const int arrival=began.is_number()?static_cast<int>(std::min<std::int64_t>(5000,
            std::max<std::int64_t>(0,began.get<std::int64_t>()-terminalStart.get<std::int64_t>()))):0;
        const int originalMemory=usage.is_object()?usage.at("maxRssKiB").get<int>():0;
        auto program=stage.value("program",std::string("Command"));
        if(program.size()>56)program.resize(56);
        processes.push_back({{"name",program.empty()?"Command":program},{"arrival",arrival},
            {"bursts",{cpu<0?1:std::clamp(static_cast<int>(cpu+0.999),1,500)}},
            {"priority",5},{"memory",originalMemory>0?std::clamp(originalMemory,1,1048576):64},
            {"evidence",{{"position",i},{"pid",stage["pid"]},{"parent",stage["parent"]},
                         {"startedAt",began},{"finishedAt",completed},{"cpuMs",cpu<0?Json(nullptr):Json(cpu)},
                         {"maxRssKiB",originalMemory>0?Json(originalMemory):Json(nullptr)}}}});
        const auto& output=stage.at("files").at("1");
        if(output["kind"]=="pipe"&&i+1<stages.size()){
            const auto& input=stages[i+1].at("files").at("0");
            if(input["kind"]=="pipe")dependencies.push_back({{"from",i},{"to",i+1},{"kind","pipe"}});
        }
    }
    return {{"session",session},{"commandId",command["id"]},{"command",command["command"]},{"group",command["group"]},
            {"processes",processes},{"dependencies",dependencies}};
}
}
