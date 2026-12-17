#pragma once
#include "core/common.hpp"
namespace chronos {
struct Simulation {
    Json state;
    Events events = array();
    explicit Simulation(const Json& configuration = Json::object());
    static Simulation restore(const Json& snapshot);
    static Json preset(const std::string& name);
    bool tick();
    bool finished() const;
    void act(const Json& request);
    void configure(const Json& input);
    Json metrics() const;
    Json configuration() const;
private:
    struct RestoreTag {};
    Simulation(const Json& snapshot, RestoreTag);
    void addProcess(const Json& process, bool verifyParent = true);
    void editProcess(Json& process,const Json& input);
    Json& process(int pid);
    void ready(Json& process,int tick,const std::string& reason);
    void transition(Json& process,const std::string& target,int tick,const std::string& reason);
    void finish(Json& process,int tick,const std::string& reason);
    void wakeResources(int tick);
    void resourceStatus(int tick);
    void detach(int pid);
};
}
