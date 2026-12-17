#pragma once
#include "core/simulation.hpp"
namespace chronos {
class History {
public:
    explicit History(const Json& config = Json::object(), std::string name = "Mixed workload");
    Json view() const;
    Json compare(const Json& input) const;
    Json results() const;
    Json inspect(int branch, int index) const;
    Json save() const;
    static History load(const Json& document);
    bool step();
    void act(const Json& input);
    void seek(int index);
    void seekTime(int time);
    void navigate(int branch, const Json& input);
    void select(int id);
    void fork(const Json& input);
    void checkpoint(const Json& input);
    void reset();
    bool atHead() const;
    const std::string& name() const { return title; }
    void rename(std::string name) { title = std::move(name); }
    int branchId() const { return active; }
private:
    struct Frame { std::vector<std::uint8_t> state; Events events; int time; };
    struct Branch { int id, parent, origin; std::string name; std::vector<Frame> frames; };
    std::vector<Branch> branches;
    Json checkpoints = array();
    Json initial;
    std::string title;
    int active = 0, cursor = 0;
    std::size_t bytes = 0;
    int head(const Branch& branch) const;
    const Frame& frame(const Branch& branch,int index) const;
    Simulation snapshot(const Branch& branch,int index) const;
    void append(const Simulation& simulation);
    void checkSize(std::size_t size) const;
};
}
