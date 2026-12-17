#include <catch2/catch_test_macros.hpp>
#include <catch2/catch_approx.hpp>
#include "core/simulation.hpp"
#include "deadlock/resources.hpp"
#include "memory/memory.hpp"
#include "persistence/store.hpp"
#include "replay/history.hpp"
#include "synchronization/sync.hpp"
using namespace chronos;
namespace {
void untilDone(Simulation& sim) { for (int i = 0; i < 400 && sim.tick(); ++i) {} }
}
TEST_CASE("Seven schedulers match reference completion times","[cpu]") {
    const std::map<std::string,std::vector<int>> results{
        {"FCFS",{8,12,21,26}},{"SJF",{8,12,26,17}},{"SRTF",{17,5,26,10}},
        {"RR",{22,12,26,23}},{"PRIORITY",{8,12,26,17}},{"PPRIORITY",{17,5,26,10}},{"MLFQ",{23,14,26,21}}
    };
    for (const auto& [name,expected] : results) {
        CAPTURE(name);
        auto configuration = Simulation::preset("textbook");
        configuration["policy"]["algorithm"] = name;
        configuration["policy"]["boost"] = 100;
        Simulation sim(configuration);
        untilDone(sim);
        std::vector<int> completions;
        for (const auto& p : sim.state["processes"]) completions.push_back(p["completion"]);
        CHECK(completions == expected);
        CHECK(sim.metrics()["utilization"] == 100);
    }
}
TEST_CASE("Idle, I/O, suspension and overhead account for disjoint intervals","[cpu]") {
    Simulation sim({{"policy",{{"algorithm","FCFS"},{"cores",1},{"overhead",2}}},{"processes",Json{
        {{"arrival",2},{"bursts",{2,3,1}}},{{"arrival",3},{"bursts",{2}}}}}});
    CHECK(sim.tick()); CHECK(sim.tick()); CHECK(sim.tick());
    CHECK(sim.state["segments"][0]["kind"] == "idle");
    CHECK(sim.state["segments"][0]["end"] == 2);
    CHECK(sim.tick());
    CHECK(sim.state["processes"][0]["state"] == "Blocked");
    sim.act({{"action","process.suspend"},{"pid",1}});
    CHECK_THROWS(sim.act({{"action","process.suspend"},{"pid",1}}));
    untilDone(sim);
    CHECK(sim.state["processes"][0]["waiting"] == 0);
    CHECK(sim.metrics()["cores"][0]["overhead"] == 2);
    sim.act({{"action","process.resume"},{"pid",1}});
    untilDone(sim);
    CHECK(sim.state["processes"][0]["waiting"] == 2);
    CHECK(sim.metrics()["switches"] == 2);
}
TEST_CASE("Dual-core preemption maintains unique running processes","[cpu]") {
    auto c = Simulation::preset("textbook");
    c["policy"]["cores"] = 2;
    Simulation sim(c);
    while (sim.tick()) {
        auto a = sim.state["cores"][0]["pid"], b = sim.state["cores"][1]["pid"];
        CHECK((a == 0 || b == 0 || a != b));
    }
    CHECK(sim.metrics()["completed"] == 4);
}
TEST_CASE("Variable memory coalesces and fixed memory calculates waste","[memory]") {
    auto variable = memory::setup({{"total",100}});
    CHECK(memory::allocate(variable,1,20)); CHECK(memory::allocate(variable,2,30)); CHECK(memory::allocate(variable,3,20));
    CHECK(memory::release(variable,2)); CHECK_FALSE(memory::allocate(variable,4,31));
    CHECK(memory::stats(variable)["external"] == 30);
    CHECK(memory::release(variable,3));
    CHECK(variable["blocks"].size() == 2);
    CHECK(memory::stats(variable)["largest"] == 80);
    CHECK(memory::release(variable,1));
    CHECK(variable["blocks"][0]["size"] == 100);
    auto fixed = memory::setup({{"total",100},{"mode","fixed"},{"partition",32}});
    CHECK(memory::allocate(fixed,1,21));
    CHECK(memory::stats(fixed)["internal"] == 11);
    int boundary = 0;
    for (const auto& block : fixed["blocks"]) { CHECK(block["start"] == boundary); boundary += block["size"].get<int>(); }
    CHECK(boundary == 100);
}
TEST_CASE("Page replacement matches textbook fault counts and maps offsets","[memory]") {
    for (const auto& [name,faults] : std::map<std::string,int>{{"fifo",10},{"lru",9},{"optimal",7}}) {
        auto state = memory::paging({{"strategy",name}});
        for (const auto& address : state["references"]) memory::reference(state,address);
        CAPTURE(name);
        CHECK(state["faults"] == faults);
        CHECK(state["hits"].get<int>() + faults == 13);
    }
    auto state = memory::paging({{"pageSize",64}});
    CHECK_FALSE(memory::reference(state,147));
    CHECK(state["last"]["physical"] == 19);
    CHECK(state["last"]["offset"] == 19);
    CHECK(memory::reference(state,150));
}
TEST_CASE("Unsafe claims and actual circular waits are distinct","[deadlock]") {
    auto state = resources::setup(Json::object());
    for (const int pid : {1,2}) resources::claim(state,pid,{1,1});
    resources::request(state,1,{1,0});
    CHECK(resources::inspect(state)["safe"] == true);
    state["banker"] = true;
    CHECK(resources::request(state,2,{0,1}).starts_with("Refused"));
    state["banker"] = false;
    resources::request(state,2,{0,1});
    CHECK(resources::inspect(state)["safe"] == false);
    CHECK(resources::inspect(state)["deadlocked"].empty());
    resources::request(state,1,{0,1}); resources::request(state,2,{1,0});
    CHECK(resources::inspect(state)["deadlocked"] == Json{1,2});
    CHECK(resources::inspect(state)["cycle"] == Json{1,2});
    resources::remove(state,1);
    CHECK(resources::resolve(state) == std::vector<int>{2});
    CHECK(resources::inspect(state)["available"] == Json{0,0});
}
TEST_CASE("Multiple-instance detection does not assume a graph cycle is sufficient","[deadlock]") {
    Json types = {{{"name","A"},{"capacity",2}},{{"name","B"},{"capacity",2}}};
    auto r = resources::setup({{"types",types}});
    resources::claim(r,1,{2,2}); resources::claim(r,2,{2,2});
    resources::request(r,1,{1,1}); resources::request(r,2,{1,1});
    resources::request(r,1,{1,0}); resources::request(r,2,{0,1});
    CHECK(resources::inspect(r)["deadlocked"] == Json{1,2});
    CHECK(resources::inspect(r)["singleInstance"] == false);
}
TEST_CASE("Synchronization models enforce bounds and expose deterministic failures","[sync]") {
    auto safe = sync::setup({{"model","critical"},{"threads",5}});
    auto unsafe = sync::setup({{"model","critical"},{"threads",5},{"policy","unsafe"}});
    for (int i = 0; i < 50; ++i) { sync::step(safe); sync::step(unsafe); }
    CHECK(safe["value"] == safe["writes"]); CHECK(unsafe["value"] < unsafe["writes"]);
    auto table = sync::setup({{"model","philosophers"},{"policy","unsafe"}});
    for (int i = 0; i < 5; ++i) sync::step(table);
    CHECK(table["deadlock"] == true);
    auto buffer = sync::setup({{"model","buffer"},{"capacity",1}});
    for (int i = 0; i < 60; ++i) {
        sync::step(buffer);
        CHECK((buffer["items"] >= 0 && buffer["items"] <= 1));
    }
    auto real = sync::demonstrate(4);
    CHECK(real["checksum"] == 1830); CHECK(real["consumed"] == 60); CHECK(real["peak"] <= 3);
}
TEST_CASE("Complete snapshots replay deterministically and branch histories persist","[history]") {
    History h(Simulation::preset("mixed"));
    for (int i = 0; i < 12; ++i) CHECK(h.step());
    const auto original = h.view()["state"];
    h.seekTime(3);
    const auto past = h.view();
    h.checkpoint({{"name","Before fork"}});
    h.fork({{"name","Priority test"},{"changes",{{"policy",{{"algorithm","PPRIORITY"}}}}}});
    CHECK(h.view()["state"]["time"] == past["state"]["time"]);
    CHECK(h.view()["state"]["policy"]["algorithm"] == "PPRIORITY");
    CHECK(h.step());
    h.select(0);
    CHECK(h.view()["state"] == original);
    h.seekTime(3);
    auto a = Simulation::restore(h.view()["state"]);
    auto b = Simulation::restore(past["state"]);
    untilDone(a); untilDone(b);
    CHECK(a.state == b.state);
    CHECK(a.metrics() == b.metrics());
    Store store(":memory:");
    const int id = store.save("Saved",h.save());
    auto loaded = History::load(store.load(id));
    CHECK(loaded.view()["state"] == past["state"]);
    CHECK(loaded.view()["name"] == "Saved");
    CHECK(loaded.view()["branches"].size() == 2);
    CHECK(loaded.view()["checkpoints"][0]["name"] == "Before fork");
    store.rename(id,"Renamed"); CHECK(store.list()[0]["name"] == "Renamed");
    store.erase(id); CHECK(store.list().empty());
}
TEST_CASE("Unrepresentable and invalid requests fail full validation","[api]") {
    CHECK_THROWS(Simulation(Json{{"policy",{{"cores",4294967297ULL}}}}));
    CHECK_THROWS(Simulation(Json{{"processes",Json{{{"bursts",{1,2}}}}}}));
    CHECK_THROWS(memory::paging({{"pageSize",0}}));
    History history;
    CHECK_THROWS(history.act({{"action","process.resume"},{"pid",123}}));
    CHECK(history.view()["head"] == 0);
}
TEST_CASE("Process page identities remain distinct and unmap on termination","[memory]") {
    Simulation sim({{"processes",Json{{{"name","First"},{"burst",2},{"references",{0,0}}},
                                      {{"name","Second"},{"burst",3},{"references",{0,0,0}}}}}});
    CHECK(sim.tick());
    CHECK(sim.state["runtimePaging"]["faults"] == 2);
    CHECK(sim.state["runtimePaging"]["owners"] == Json{1,2,0});
    CHECK(sim.tick());
    CHECK(sim.state["runtimePaging"]["hits"] == 2);
    CHECK(sim.state["runtimePaging"]["owners"] == Json{0,2,0});
    CHECK(sim.state["paging"]["cursor"] == 0);
}
TEST_CASE("Portable configurations preserve forward process parents","[process]") {
    Simulation sim({{"processes",Json{{{"name","Child"},{"parent",2}},{{"name","Parent"}}}}});
    CHECK(sim.state["processes"][0]["parent"] == 2);
    CHECK(Simulation(sim.configuration()).state == sim.state);
    CHECK_THROWS(sim.act({{"action","process.edit"},{"pid",2},{"values",{{"parent",1}}}}));
}
