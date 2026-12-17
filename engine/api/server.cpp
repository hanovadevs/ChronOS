#include "core/simulation.hpp"
#include "linux/monitor.hpp"
#include "persistence/store.hpp"
#include "replay/history.hpp"
#include "synchronization/sync.hpp"
#include <condition_variable>
#include <csignal>
#include <filesystem>
#include <iostream>
#include <mutex>
#include <thread>
#include <httplib.h>
#ifdef CHRONOS_TERMINAL
#include "terminal/api.hpp"
#endif
namespace {
using namespace chronos;
using Request = httplib::Request;
using Response = httplib::Response;
volatile std::sig_atomic_t signalStop = 0;
void stopServer(int) { signalStop=1; }
void send(Response& response,const Json& data) {
    response.set_content(data.dump(-1,' ',false,Json::error_handler_t::replace),"application/json");
}
Json body(const Request& request) {
    if (request.body.empty()) return Json::object();
    require(request.get_header_value("Content-Type").starts_with("application/json"),"Expected an application/json request");
    auto data = Json::parse(request.body);
    require(data.is_object(),"Expected a JSON object");
    return data;
}
int id(const Json& input) { return integer(input,"id",0,1,2147483647); }
std::string csvCell(std::string value) {
    if (!value.empty() && std::string("=+-@\t\r").find(value.front()) != std::string::npos) value.insert(value.begin(),'\'');
    std::string result = "\"";
    for (char c : value) { result += c; if (c == '"') result += c; }
    return result + "\"";
}
class Workspace {
public:
    std::mutex mutex;
    std::condition_variable_any wake;
    History history{Simulation::preset("mixed")};
    int speed = 4, experiment = 0;
    bool playing = false;
    std::string playbackError;
    Store store;
    explicit Workspace(const std::string& path) : store(path) {
        for (int i = 0; i < 27; ++i) history.step();
    }
    Json view() const {
        auto view = history.view();
        view["playing"] = playing;
        view["speed"] = speed;
        view["experiment"] = experiment;
        view["playbackError"] = playbackError;
        return view;
    }
    void pause() { playing = false; playbackError.clear(); wake.notify_all(); }
    void run(std::stop_token stop) {
        std::unique_lock lock(mutex);
        while (!stop.stop_requested()) {
            wake.wait(lock,stop,[&]{return playing;});
            if (stop.stop_requested()) break;
            const auto delay = std::chrono::milliseconds(1000/speed);
            if (wake.wait_for(lock,stop,delay,[&]{return !playing;}) || stop.stop_requested()) continue;
            try {
                if (!history.step()) pause();
            } catch (const std::exception& e) {
                pause(); playbackError = e.what();
            }
        }
    }
};
}
int main(int argc,char** argv) try {
    using namespace chronos;
    int port = 8787;
    std::string database = "data/chronos.sqlite3", assets = "frontend/dist";
    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--help") { std::cout << "chronos-server [--port 8787] [--db data/chronos.sqlite3] [--assets frontend/dist]\n"; return 0; }
        require(i+1 < argc,"Missing argument for "+arg);
        const std::string value = argv[++i];
        if (arg == "--port") {
            std::size_t pos = 0;
            port = std::stoi(value,&pos);
            require(pos == value.size() && port > 0 && port <= 65535,"Invalid port");
        } else if (arg == "--db") database = value;
        else if (arg == "--assets") assets = value;
        else throw std::invalid_argument("Unknown argument "+arg);
    }
    const auto parent = std::filesystem::path(database).parent_path();
    if (!parent.empty()) std::filesystem::create_directories(parent);
    Workspace workspace(database);
    Monitor monitor;
    httplib::Server server;
    server.new_task_queue = []{return new httplib::ThreadPool(16);};
    server.set_payload_max_length(1024U*1024U);
    server.set_default_headers({{"Cache-Control","no-store"},{"X-Content-Type-Options","nosniff"}});
    server.set_pre_routing_handler([port](const Request& req,Response& res) {
        const auto origin = req.get_header_value("Origin");
        const auto host = req.get_header_value("Host");
        const std::string suffix = ":"+std::to_string(port);
        if ((!host.empty() && host != "localhost"+suffix && host != "127.0.0.1"+suffix
                && host != "localhost:5173" && host != "127.0.0.1:5173")
            || (!origin.empty() && origin != "http://localhost"+suffix && origin != "http://127.0.0.1"+suffix
                && origin != "http://localhost:5173" && origin != "http://127.0.0.1:5173")) {
            res.status = 403;
            send(res,{{"error",{{"code","origin_forbidden"},{"message","ChronOS accepts requests from its local workspace only"}}}});
            return httplib::Server::HandlerResponse::Handled;
        }
        return httplib::Server::HandlerResponse::Unhandled;
    });
    server.set_exception_handler([](const Request&,Response& res,std::exception_ptr ptr) {
        try { std::rethrow_exception(ptr); }
        catch (const Json::exception& e) {
            res.status = 400; send(res,{{"error",{{"code","invalid_json"},{"message",e.what()}}}});
        } catch (const std::invalid_argument& e) {
            res.status = 422; send(res,{{"error",{{"code","invalid_request"},{"message",e.what()}}}});
        } catch (const std::exception& e) {
            std::cerr << e.what() << '\n';
            res.status = 500; send(res,{{"error",{{"code","internal_error"},{"message","The local server could not complete the operation"}}}});
        }
    });
    server.set_error_handler([](const Request& request,Response& response) {
        if (request.path.starts_with("/api/") && response.body.empty())
            send(response,{{"error",{{"code","http_error"},{"message","Request returned HTTP "+std::to_string(response.status)}}}});
    });
    if (!server.bind_to_port("127.0.0.1",port)) { std::cerr << "Cannot bind ChronOS port " << port << '\n'; return 1; }
#ifdef CHRONOS_TERMINAL
    chronos::terminal::Api terminal(server,database,port);
#else
    server.Get("/api/terminal/info",[](const Request&,Response& response){
        send(response,{{"supported",false},{"keyFile",""},{"message","Systems Terminal requires the Linux or WSL build."}});
    });
#endif
    auto get = [&](const char* path,auto operation) {
        server.Get(path,[&,operation](const Request& request,Response& response) {
            std::scoped_lock lock(workspace.mutex);
            send(response,operation(request));
        });
    };
    auto post = [&](const char* path,auto operation) {
        server.Post(path,[&,operation](const Request& request,Response& response) {
            const auto input = body(request);
            std::scoped_lock lock(workspace.mutex);
            send(response,operation(input));
        });
    };
    get("/api/state",[&](const Request&){return workspace.view();});
    get("/api/experiments",[&](const Request&){return workspace.store.list();});
    server.Get("/api/live",[&](const Request&,Response& response){send(response,monitor.sample());});
    server.Post("/api/sync/thread-demo",[](const Request& request,Response& response) {
        send(response,sync::demonstrate(integer(body(request),"workers",4,2,12)));
    });
    post("/api/simulation/init",[&](const Json& in) {
        const auto configuration = in.contains("configuration") ? in.at("configuration") : Simulation::preset(in.value("preset",std::string("empty")));
        auto fresh = History(configuration,label(in,"name","Untitled experiment"));
        if (!in.contains("configuration") && in.value("preset",std::string{}) == "circular") {
            for (int pid : {1,2}) fresh.act({{"action","resource.claim"},{"pid",pid},{"values",{1,1}}});
            fresh.act({{"action","resource.request"},{"pid",1},{"values",{1,0}}});
            fresh.act({{"action","resource.request"},{"pid",2},{"values",{0,1}}});
            fresh.act({{"action","resource.request"},{"pid",1},{"values",{0,1}}});
            fresh.act({{"action","resource.request"},{"pid",2},{"values",{1,0}}});
        }
        const int saved = in.value("save",false) ? workspace.store.save(fresh.name(),fresh.save()) : 0;
        workspace.pause(); workspace.history = std::move(fresh); workspace.experiment = saved;
        return workspace.view();
    });
    post("/api/simulation/step",[&](const Json& in) {
        const auto count = integer(in,"count",1,1,500);
        workspace.pause();
        for (int i = 0; i < count && workspace.history.step(); ++i) {}
        return workspace.view();
    });
    post("/api/simulation/playback",[&](const Json& in) {
        const bool playing = in.at("playing").get<bool>();
        const int speed = integer(in,"speed",workspace.speed,1,20);
        workspace.pause();
        workspace.speed = speed;
        workspace.playing = playing;
        workspace.wake.notify_all();
        return workspace.view();
    });
    post("/api/simulation/reset",[&](const Json&) { workspace.pause(); workspace.history.reset(); return workspace.view(); });
    post("/api/action",[&](const Json& in) { workspace.pause(); workspace.history.act(in); return workspace.view(); });
    post("/api/replay/seek",[&](const Json& in) {
        workspace.history.navigate(integer(in,"branch",workspace.history.branchId(),0,31),in);
        workspace.pause();
        return workspace.view();
    });
    post("/api/replay/snapshot",[&](const Json& in) {
        require(in.contains("index"),"Snapshot index is required");
        return workspace.history.inspect(integer(in,"branch",workspace.history.branchId(),0,31),integer(in,"index",0,0,200000));
    });
    post("/api/replay/fork",[&](const Json& in) { workspace.pause(); workspace.history.fork(in); return workspace.view(); });
    post("/api/replay/checkpoint",[&](const Json& in) { workspace.pause(); workspace.history.checkpoint(in); return workspace.view(); });
    post("/api/analytics",[&](const Json& in) {
        if (in.value("kind",std::string{}) != "saved") return workspace.history.compare(in);
        const auto ids = integers(in.value("ids",array()),1,2147483647,16);
        Json rows = array();
        for (const int item : ids) {
            const auto view = History::load(workspace.store.load(item)).view();
            rows.push_back({{"name",view["name"]},{"metrics",view["metrics"]},
                            {"algorithm",view["state"]["policy"]["algorithm"]},{"processCount",view["state"]["processes"].size()}});
        }
        return Json{{"kind","saved"},{"rows",rows}};
    });
    post("/api/experiments/save",[&](const Json& in) {
        const auto name = label(in,"name",workspace.history.name());
        const int current = in.value("copy",false) ? 0 : workspace.experiment;
        const int saved = workspace.store.save(name,workspace.history.save(),current);
        workspace.history.rename(name);
        workspace.experiment = saved;
        return workspace.view();
    });
    post("/api/experiments/open",[&](const Json& in) {
        auto next = History::load(workspace.store.load(id(in)));
        workspace.pause(); workspace.history = std::move(next); workspace.experiment = id(in);
        return workspace.view();
    });
    post("/api/experiments/rename",[&](const Json& in) {
        const int target = id(in);
        const auto name = label(in,"name","Untitled experiment");
        workspace.store.rename(target,name);
        if (workspace.experiment == target) workspace.history.rename(name);
        return workspace.view();
    });
    post("/api/experiments/duplicate",[&](const Json& in) {
        auto saved = workspace.store.load(id(in));
        const auto name = label(in,"name","Experiment copy");
        return Json{{"id",workspace.store.save(name,saved)}};
    });
    post("/api/experiments/delete",[&](const Json& in) {
        require(in.value("confirmed",false),"Confirm experiment deletion");
        const int target = id(in);
        workspace.store.erase(target);
        if (workspace.experiment == target) workspace.experiment = 0;
        return workspace.view();
    });
    get("/api/export/json",[&](const Request&){return workspace.history.results();});
    server.Get("/api/export/csv",[&](const Request&,Response& response) {
        std::scoped_lock lock(workspace.mutex);
        const auto view = workspace.history.view();
        std::string csv = "pid,name,waiting,turnaround,response,completion\r\n";
        for (const auto& p : view["metrics"]["processes"])
            csv += p["pid"].dump()+","+csvCell(p["name"])+","+p["waiting"].dump()+","+p["turnaround"].dump()+","+p["response"].dump()+","+p["completion"].dump()+"\r\n";
        response.set_content(csv,"text/csv");
    });
    if (std::filesystem::is_directory(assets)) server.set_mount_point("/",assets);
    server.Get("/",[](const Request&,Response& response) {
        response.status = 503;
        response.set_content("ChronOS frontend is not built. Run npm ci and npm run build in frontend/.","text/plain");
    });
    std::jthread worker([&](std::stop_token stop){workspace.run(stop);});
    std::signal(SIGINT,stopServer);
    std::signal(SIGTERM,stopServer);
    std::jthread shutdown([&](std::stop_token stop){
        while(!stop.stop_requested()&&!signalStop)std::this_thread::sleep_for(std::chrono::milliseconds(80));
        if(!signalStop||stop.stop_requested())return;
#ifdef CHRONOS_TERMINAL
        terminal.closeSessions();
#endif
        server.stop();
    });
    std::cout << "ChronOS listening on http://127.0.0.1:" << port << std::endl;
    if (!server.listen_after_bind()) { std::cerr << "ChronOS listener stopped unexpectedly\n"; return 1; }
    return 0;
} catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
