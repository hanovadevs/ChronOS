#include "terminal/session.hpp"
#include <array>
#include <cerrno>
#include <csignal>
#include <cstring>
#include <fcntl.h>
#include <fstream>
#include <poll.h>
#include <pty.h>
#include <sstream>
#include <sys/ioctl.h>
#include <sys/random.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
namespace chronos::terminal {
namespace {
const char* alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
void check(int result,const char* operation) {
    if(result<0) throw std::runtime_error(std::string(operation)+": "+std::strerror(errno));
}
void safeClose(int& fd) { if(fd>=0) { ::close(fd);fd=-1; } }
}
std::string randomHex(std::size_t size) {
    std::vector<unsigned char> bytes(size);
    std::size_t at=0;
    while (at<bytes.size()) {
        const auto count=getrandom(bytes.data()+at,bytes.size()-at,0);
        if (count<0&&errno==EINTR) continue;
        if (count<=0) throw std::runtime_error("Could not obtain secure random bytes");
        at+=static_cast<std::size_t>(count);
    }
    const std::string_view hex="0123456789abcdef";
    std::string result;
    for (const auto byte:bytes) { result+=hex[byte>>4];result+=hex[byte&15]; }
    return result;
}
std::string encode64(std::string_view input) {
    std::string output;
    for(std::size_t i=0;i<input.size();i+=3){
        const unsigned a=static_cast<unsigned char>(input[i]);
        const unsigned b=i+1<input.size()?static_cast<unsigned char>(input[i+1]):0;
        const unsigned c=i+2<input.size()?static_cast<unsigned char>(input[i+2]):0;
        output+=alphabet[a>>2];output+=alphabet[((a&3)<<4)|(b>>4)];
        output+=i+1<input.size()?alphabet[((b&15)<<2)|(c>>6)]:'=';
        output+=i+2<input.size()?alphabet[c&63]:'=';
    }
    return output;
}
std::string decode64(std::string_view input) {
    require(input.size()%4==0&&input.size()<=90000,"Invalid terminal input length");
    const auto decode=[](char ch) {
        const auto* location=std::strchr(alphabet,ch);
        require(ch!='\0'&&location,"Malformed terminal input");
        return static_cast<unsigned>(location-alphabet);
    };
    std::string decoded;
    for(std::size_t i=0;i<input.size();i+=4){
        const auto a=decode(input[i]),b=decode(input[i+1]);
        const bool third=input[i+2]!='=', fourth=input[i+3]!='=';
        require((third||!fourth)&&((third&&fourth)||i+4==input.size()),"Malformed terminal padding");
        decoded+=static_cast<char>((a<<2)|(b>>4));
        if(third){const auto c=decode(input[i+2]);decoded+=static_cast<char>((b<<4)|(c>>2));
            if(fourth) decoded+=static_cast<char>((c<<6)|decode(input[i+3]));}
    }
    return decoded;
}
Session::Session(std::string key,std::string title,std::string selectedProfile,bool record,int height,int width,
                 const std::filesystem::path& shell,Archive& store)
    :storage(store),id(std::move(key)),name(std::move(title)),profile(std::move(selectedProfile)),archive(record),rows(height),cols(width) {
    int master=-1,slave=-1,events[2]{-1,-1};
    winsize size{static_cast<unsigned short>(rows),static_cast<unsigned short>(cols),0,0};
    try {
        if (profile=="chronos") check(pipe2(events,O_CLOEXEC),"Telemetry pipe");
        check(openpty(&master,&slave,nullptr,nullptr,&size),"Open PTY");
        check(fcntl(master,F_SETFD,FD_CLOEXEC),"PTY close on exec");
        check(fcntl(master,F_SETFL,O_NONBLOCK),"PTY nonblocking");
        check(fcntl(slave,F_SETFD,FD_CLOEXEC),"PTY slave close on exec");
        if(events[0]>=0) check(fcntl(events[0],F_SETFL,O_NONBLOCK),"Telemetry nonblocking");
        const auto path=profile=="chronos"?shell.string():std::string("/bin/bash");
        const auto eventFd=std::to_string(events[1]);
        const std::array<const char*,4> arguments{path.c_str(),profile=="chronos"?"--events-fd":"--noprofile",
            profile=="chronos"?eventFd.c_str():"--norc",nullptr};
        std::vector<std::string> variables;
        for(auto ptr=environ;*ptr;++ptr){
            const std::string_view item=*ptr;
            if(!item.starts_with("TERM=")&&!item.starts_with("HISTFILE=")&&!item.starts_with("BASH_ENV=")) variables.emplace_back(item);
        }
        variables.emplace_back("TERM=xterm-256color");variables.emplace_back("HISTFILE=/dev/null");
        std::vector<char*> environment;
        for(auto& var:variables)environment.push_back(var.data());
        environment.push_back(nullptr);
        const auto* envp=environment.data();
        const auto* argv=const_cast<char* const*>(arguments.data());
        const char* program=path.c_str();
        child=fork();
        check(child,"Start terminal shell");
        if(child==0){
            ::close(master);
            if(events[0]>=0) ::close(events[0]);
            if(setsid()<0||ioctl(slave,TIOCSCTTY,0)<0) _exit(126);
            for(int fd=0;fd<3;++fd) if(dup2(slave,fd)<0) _exit(126);
            if(slave>2) ::close(slave);
            if(events[1]>=0&&fcntl(events[1],F_SETFD,0)<0) _exit(126);
            const auto keep=events[1];
            if(keep<0) syscall(SYS_close_range,3U,~0U,0);
            else {
                if(keep>3) syscall(SYS_close_range,3U,static_cast<unsigned>(keep-1),0);
                syscall(SYS_close_range,static_cast<unsigned>(keep+1),~0U,0);
            }
            execve(program,argv,envp);
            constexpr char message[]="Unable to start the selected shell.\n";
            const auto ignored=write(STDERR_FILENO,message,sizeof(message)-1);
            (void)ignored;
            _exit(127);
        }
        safeClose(slave);safeClose(events[1]);
        pty=master;master=-1;
        telemetry=events[0];events[0]=-1;
        worker=std::jthread([this](std::stop_token stop){run(stop);});
    } catch (...) {
        safeClose(master);safeClose(slave);safeClose(events[0]);safeClose(events[1]);safeClose(pty);safeClose(telemetry);
        if(child>0) { kill(child,SIGTERM);waitpid(child,nullptr,0); }
        throw;
    }
}
Session::~Session() { close(); }
void Session::append(std::string data) {
    std::scoped_lock lock(mutex);
    retained+=data.size();
    output.push_back({{"seq",++sequence},{"data",encode64(data)},{"size",data.size()}});
    while(retained>512*1024&&!output.empty()){
        retained-=output.front()["size"].get<std::size_t>();output.pop_front();
    }
    wake.notify_all();
}
void Session::ingest(std::string_view line) {
    auto event=Json::parse(line,nullptr,false);
    if(!event.is_object()||event.value("kind","")!="command"||!event.contains("id")||!event.at("id").is_number_integer())return;
    const int key=event["id"];
    std::string title;
    { std::scoped_lock lock(mutex); observations[key]=event; if(observations.size()>200)observations.erase(observations.begin());title=name; }
    if(archive&&event.value("status","")=="completed") {
        try { storage.record(id,title,event); }
        catch(const std::exception&) { std::scoped_lock lock(mutex);archiveError="Could not save command metadata"; }
    }
}
void Session::run(std::stop_token stop) {
    std::array<char,8192> buffer{};
    std::string lines;
    while(!stop.stop_requested()){
        bool outgoing;
        { std::scoped_lock lock(mutex);outgoing=!pending.empty(); }
        std::array<pollfd,2> descriptors{{{pty,static_cast<short>(POLLIN|(outgoing?POLLOUT:0)),0},{telemetry,POLLIN,0}}};
        const auto ready=poll(descriptors.data(),descriptors.size(),60);
        if(ready<0&&errno!=EINTR)break;
        if(descriptors[0].revents&POLLOUT){
            std::scoped_lock lock(mutex);
            const auto sent=write(pty,pending.data(),pending.size());
            if(sent>0)pending.erase(0,static_cast<std::size_t>(sent));
        }
        bool ttyClosed=false;
        if(descriptors[0].revents&(POLLIN|POLLHUP|POLLERR)){
            const auto count=read(pty,buffer.data(),buffer.size());
            if(count>0)append(std::string(buffer.data(),static_cast<std::size_t>(count)));
            else if(count==0||(errno!=EAGAIN&&errno!=EINTR))ttyClosed=true;
        }
        if(descriptors[1].revents&(POLLIN|POLLHUP)){
            for(;;){
                const auto count=read(telemetry,buffer.data(),buffer.size());
                if(count<=0){if(count==0)safeClose(telemetry);break;}
                lines.append(buffer.data(),static_cast<std::size_t>(count));
                std::size_t start=0;
                for(auto newline=lines.find('\n',start); newline!=std::string::npos; newline=lines.find('\n',start)) {
                    ingest(std::string_view(lines).substr(start,newline-start));start=newline+1;
                }
                lines.erase(0,start);
                if(lines.size()>1024*1024)lines.clear();
            }
        }
        if(ttyClosed)break;
    }
    finish();
}
void Session::finish() {
    safeClose(telemetry);
    int status=0;
    auto result=waitpid(child,&status,WNOHANG);
    if(result==0){
        kill(child,SIGHUP);
        for(int i=0;i<30&&result==0;++i){usleep(10000);result=waitpid(child,&status,WNOHANG);}
        if(result==0){kill(child,SIGTERM);for(int i=0;i<15&&result==0;++i){usleep(10000);result=waitpid(child,&status,WNOHANG);}}
        if(result==0){kill(child,SIGKILL);while(waitpid(child,&status,0)<0&&errno==EINTR){}}
    }
    std::scoped_lock lock(mutex);
    if(!ended){exitStatus=WIFEXITED(status)?WEXITSTATUS(status):WIFSIGNALED(status)?128+WTERMSIG(status):1;ended=true;}
    safeClose(pty);safeClose(telemetry);
    wake.notify_all();
}
void Session::close() {
    {std::scoped_lock lock(mutex);if(closed)return;closed=true;}
    worker.request_stop();wake.notify_all();
    if(worker.joinable())worker.join();
}
Json Session::info() {
    std::scoped_lock lock(mutex);
    return {{"id",id},{"name",name},{"profile",profile},{"archive",archive},{"pid",child},{"rows",rows},{"cols",cols},
            {"ended",ended},{"exitCode",ended?Json(exitStatus):Json(nullptr)},{"archiveError",archiveError}};
}
Json Session::records() {
    std::scoped_lock lock(mutex);
    auto result=array();
    for(auto it=observations.rbegin();it!=observations.rend();++it)result.push_back(it->second);
    return result;
}
Json Session::record(int command) {
    std::scoped_lock lock(mutex);
    const auto found=observations.find(command);
    require(found!=observations.end(),"Command record is unavailable");
    return found->second;
}
Json Session::inspect(pid_t pid) {
    {std::scoped_lock lock(mutex);if(ended||closed)return {{"available",false},{"reason","Terminal session has ended"}};}
    if(getsid(pid)!=child) return {{"available",false},{"reason","Process is no longer part of this terminal session"}};
    Json files=array(), status=Json::object();
    const auto directory=std::filesystem::path("/proc")/std::to_string(pid);
    std::ifstream source(directory/"status");
    std::string line;
    while(std::getline(source,line)) {
        const auto split=line.find(':');
        if(split==std::string::npos)continue;
        const auto key=line.substr(0,split);
        if(key=="State"||key=="Threads"||key=="VmRSS"||key=="PPid") {
            const auto start=line.find_first_not_of(" \t",split+1);
            if(start!=std::string::npos)status[key]=line.substr(start);
        }
    }
    std::error_code failure;
    auto fds=std::filesystem::directory_iterator(directory/"fd",failure);
    if(!failure)for(const auto& entry:fds) {
        if(files.size()>=96)break;
        auto target=std::filesystem::read_symlink(entry.path(),failure);
        if(!failure)files.push_back({{"fd",entry.path().filename().string()},{"target",target.string()}});
    }
    if(getsid(pid)!=child) return {{"available",false},{"reason","Process finished during sampling"}};
    return {{"available",true},{"pid",pid},{"status",status},{"files",files}};
}
void Session::rename(const std::string& value) {
    {std::scoped_lock lock(mutex);name=value;}
    if(archive)storage.label(id,value);
}
void Session::resize(int height,int width) {
    std::scoped_lock lock(mutex);require(!closed&&!ended,"Terminal session has ended");
    if(rows==height&&cols==width)return;
    winsize size{static_cast<unsigned short>(height),static_cast<unsigned short>(width),0,0};
    check(ioctl(pty,TIOCSWINSZ,&size),"Resize PTY");
    rows=height;cols=width;
}
void Session::input(std::string data) {
    std::scoped_lock lock(mutex);
    require(!closed&&!ended,"Terminal session has ended");
    require(pending.size()+data.size()<=128*1024,"Terminal has too much pending input");
    pending+=data;
}
bool Session::acquireStream() {
    std::scoped_lock lock(mutex);
    if(attached)return false;
    attached=true;return true;
}
void Session::releaseStream() { std::scoped_lock lock(mutex);attached=false; }
Json Session::frames(std::int64_t after) {
    std::unique_lock lock(mutex);
    wake.wait_for(lock,std::chrono::milliseconds(320),[&]{return sequence>after||ended||closed;});
    auto chunks=array();
    for(const auto& item:output)if(item["seq"].get<std::int64_t>()>after){
        chunks.push_back({{"seq",item["seq"]},{"data",item["data"]}});
        if(chunks.size()>=20) break;
    }
    return {{"chunks",chunks},{"tail",sequence},{"ended",ended||closed},{"exitCode",exitStatus}};
}
}
