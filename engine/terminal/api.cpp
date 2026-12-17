#include "terminal/api.hpp"
#include "terminal/adapter.hpp"
#include "terminal/archive.hpp"
#include "terminal/session.hpp"
#include <charconv>
#include <cstdlib>
#include <fcntl.h>
#include <filesystem>
#include <httplib.h>
#include <sys/stat.h>
#include <unistd.h>

namespace chronos::terminal {
namespace {
using Request=httplib::Request;
using Response=httplib::Response;
void send(Response& response,const Json& data,int status=200) {
    response.status=status;
    response.set_content(data.dump(-1,' ',false,Json::error_handler_t::replace),"application/json");
}
void reject(Response& response,int status,const std::string& code,const std::string& message) {
    send(response,{{"error",{{"code",code},{"message",message}}}},status);
}
Json body(const Request& request) {
    require(request.get_header_value("Content-Type").starts_with("application/json"),"Expected JSON");
    auto value=Json::parse(request.body);
    require(value.is_object(),"Expected a JSON object");
    return value;
}
std::string writeKey(int port,const std::string& secret) {
    const char* home=getenv("HOME");
    if(!home||!*home)throw std::runtime_error("Terminal requires a local user home");
    auto directory=std::filesystem::path(home)/".local/state/chronos";
    std::filesystem::create_directories(directory);
    const int dir=open(directory.c_str(),O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW);
    require(dir>=0,"Could not open local terminal key directory");
    struct stat info{};
    if(fstat(dir,&info)<0||info.st_uid!=getuid()||fchmod(dir,S_IRWXU)<0){close(dir);throw std::runtime_error("Terminal key directory must belong to the local user");}
    const auto name="terminal-"+std::to_string(port)+".key";
    const auto temporary=name+"."+randomHex(8);
    const int fd=openat(dir,temporary.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,S_IRUSR|S_IWUSR);
    bool ready=false;
    if(fd>=0){
        const auto data=secret+"\n";
        std::size_t offset=0;
        while(offset<data.size()){
            const auto count=write(fd,data.data()+offset,data.size()-offset);
            if(count<0&&errno==EINTR)continue;
            if(count<=0)break;
            offset+=static_cast<std::size_t>(count);
        }
        ready=offset==data.size()&&renameat(dir,temporary.c_str(),dir,name.c_str())==0;
        close(fd);
        if(!ready)unlinkat(dir,temporary.c_str(),0);
    }
    close(dir);
    if(!ready)throw std::runtime_error("Could not write the local terminal key");
    return "~/.local/state/chronos/"+name;
}
bool match(std::string_view left,std::string_view right) {
    if(left.size()!=right.size())return false;
    unsigned difference=0;
    for(std::size_t i=0;i<left.size();++i)difference|=static_cast<unsigned char>(left[i]^right[i]);
    return difference==0;
}
}
struct Api::State {
    Archive archive;
    std::string secret,keyFile;
    std::filesystem::path shell;
    std::mutex mutex;
    std::map<std::string,std::shared_ptr<Session>> sessions;
    int serial=0;
    State(const std::string& path,int port):archive(path) {
        if(geteuid()==0)return;
        shell=std::filesystem::read_symlink("/proc/self/exe").parent_path()/"chronos-shell";
        if(!std::filesystem::is_regular_file(shell))return;
        try {
            secret=randomHex(32);
            keyFile=writeKey(port,secret);
        } catch (const std::exception&) { secret.clear(); }
    }
    std::shared_ptr<Session> find(const std::string& id) {
        std::scoped_lock lock(mutex);
        const auto found=sessions.find(id);
        require(found!=sessions.end(),"Terminal session does not exist");
        return found->second;
    }
    Json list() {
        std::scoped_lock lock(mutex);
        auto result=array();
        for(const auto& [id,session]:sessions)result.push_back(session->info());
        return result;
    }
    bool authorized(const Request& request,Response& response) const {
        if(secret.empty()){reject(response,503,"terminal_unavailable","Start the ChronOS Linux build as a normal user");return false;}
        const auto site=request.get_header_value("Sec-Fetch-Site");
        if(!site.empty()&&site!="same-origin"&&site!="none"){
            reject(response,403,"origin_forbidden","Terminal access requires the ChronOS origin");return false;
        }
        const auto token=request.get_header_value("Authorization");
        if(!token.starts_with("Bearer ")||!match(std::string_view(token).substr(7),secret)){
            reject(response,401,"terminal_locked","Unlock the terminal with the local key");return false;
        }
        return true;
    }
};
Api::Api(httplib::Server& server,const std::string& database,int port):state(std::make_unique<State>(database,port)) {
    auto& app=*state;
    server.Get("/api/terminal/info",[&app](const Request&,Response& response) {
        send(response,{{"supported",!app.secret.empty()},{"keyFile",app.keyFile},
              {"message",app.secret.empty()?"Start the ChronOS Linux build as a normal user.":""}});
    });
    server.Get("/api/terminal/sessions",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,app.list());
    });
    server.Post("/api/terminal/sessions",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        const auto value=body(request);
        const auto profile=option(value,"profile","chronos",{"chronos","bash"});
        const bool archive=profile=="chronos"&&value.value("archive",false);
        const int rows=integer(value,"rows",24,6,120),cols=integer(value,"cols",80,20,320);
        std::scoped_lock lock(app.mutex);
        require(app.sessions.size()<6,"Close a terminal tab before starting another session");
        const auto key=randomHex(16);
        const auto title=label(value,"name","Shell "+std::to_string(++app.serial));
        auto session=std::make_shared<Session>(key,title,profile,archive,rows,cols,app.shell,app.archive);
        app.sessions.emplace(key,session);send(response,session->info(),201);
    });
    server.Get(R"(/api/terminal/sessions/([a-f0-9]{32})/stream)",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        const auto session=app.find(request.matches[1].str());
        std::int64_t after=0;
        if(request.has_param("after")){
            const auto value=request.get_param_value("after");
            const auto [end,error]=std::from_chars(value.data(),value.data()+value.size(),after);
            require(error==std::errc{}&&end==value.data()+value.size()&&after>=0,"Invalid stream cursor");
        }
        if(!session->acquireStream()){reject(response,409,"terminal_attached","Terminal already has an attached stream");return;}
        response.set_header("X-Accel-Buffering","no");
        auto cursor=std::make_shared<std::int64_t>(after);
        const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(30);
        response.set_chunked_content_provider("application/x-ndjson",[session,cursor,deadline](std::size_t,httplib::DataSink& sink){
            if(!sink.is_writable())return false;
            const auto frames=session->frames(*cursor);
            if(!frames["chunks"].empty())*cursor=frames["chunks"].back()["seq"];
            const auto output=frames.dump()+"\n";
            if(!sink.write(output.data(),output.size()))return false;
            if((frames["ended"]==true&&*cursor>=frames["tail"].get<std::int64_t>())||std::chrono::steady_clock::now()>=deadline)sink.done();
            return true;
        },[session](bool){session->releaseStream();});
    });
    server.Get(R"(/api/terminal/sessions/([a-f0-9]{32})/commands)",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,app.find(request.matches[1].str())->records());
    });
    server.Post(R"(/api/terminal/sessions/([a-f0-9]{32})/(input|resize|rename|close|inspect|draft|link))",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        const auto key=request.matches[1].str(),operation=request.matches[2].str();
        const auto value=body(request);
        const auto session=app.find(key);
        if(operation=="input") session->input(decode64(value.at("bytes").get<std::string>()));
        else if(operation=="resize") session->resize(integer(value,"rows",24,6,120),integer(value,"cols",80,20,320));
        else if(operation=="rename")session->rename(label(value,"name","Shell"));
        else if(operation=="inspect"){
            const int pid=integer(value,"pid",0,1,2147483647);
            require(pid>0,"Process ID is required");
            send(response,session->inspect(pid));return;
        }else if(operation=="draft"){
            send(response,draft(session->record(integer(value,"command",0,1,1000000)),key));return;
        }else if(operation=="link")app.archive.link(key,integer(value,"command",0,1,1000000),integer(value,"experiment",0,1,2147483647));
        else { {std::scoped_lock lock(app.mutex);app.sessions.erase(key);} session->close(); }
        send(response,{{"ok",true}});
    });
    server.Get("/api/terminal/history",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,{{"records",app.archive.history()},{"retention",app.archive.retention()}});
    });
    server.Post("/api/terminal/history/workload",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        const auto value=body(request);
        const auto session=label(value,"session","",32);
        const int command=integer(value,"command",0,1,1000000);
        std::shared_ptr<Session> live;
        { std::scoped_lock lock(app.mutex);if(const auto found=app.sessions.find(session);found!=app.sessions.end())live=found->second; }
        Json event=nullptr;
        if(live)try{event=live->record(command);}catch(const std::invalid_argument&){}
        if(event.is_null())event=app.archive.command(session,command);
        send(response,draft(event,session));
    });
    server.Post("/api/terminal/history/link",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        const auto value=body(request);
        app.archive.link(label(value,"session","",32),integer(value,"command",0,1,1000000),integer(value,"experiment",0,1,2147483647));
        send(response,{{"ok",true}});
    });
    server.Post("/api/terminal/history/retention",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,{{"retention",app.archive.retention(integer(body(request),"limit",250,10,1000))}});
    });
    server.Get("/api/terminal/snippets",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,app.archive.snippets());
    });
    server.Post("/api/terminal/snippets",[&app](const Request& request,Response& response){
        if(app.authorized(request,response))send(response,{{"id",app.archive.saveSnippet(body(request))}},201);
    });
    server.Post("/api/terminal/snippets/remove",[&app](const Request& request,Response& response){
        if(!app.authorized(request,response))return;
        app.archive.removeSnippet(integer(body(request),"id",0,1,2147483647));send(response,{{"ok",true}});
    });
}
Api::~Api()=default;
void Api::closeSessions() {
    std::map<std::string,std::shared_ptr<Session>> remaining;
    {std::scoped_lock lock(state->mutex);remaining.swap(state->sessions);}
    for(auto& [id,session]:remaining)session->close();
}
}
