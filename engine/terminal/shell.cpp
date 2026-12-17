#include "terminal/shell.hpp"
#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <poll.h>
#include <set>
#include <readline/history.h>
#include <readline/readline.h>
#include <sys/wait.h>
#include <unistd.h>

namespace chronos::terminal {
namespace {
volatile sig_atomic_t stopping=0;
volatile sig_atomic_t changed=0;
volatile sig_atomic_t interrupted=0;
volatile sig_atomic_t resized=0;
void stopSignal(int) { stopping=1; }
void childSignal(int) { changed=1; }
void interruptSignal(int) { interrupted=1; }
void resizeSignal(int) { resized=1; }
void signalTo(int signal,void (*handler)(int)) {
    struct sigaction action{};
    action.sa_handler=handler;
    sigemptyset(&action.sa_mask);
    sigaction(signal,&action,nullptr);
}
std::int64_t now() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}
std::string cwd() {
    char* value=getcwd(nullptr,0);
    if (!value) return "?";
    const std::string result=value;
    free(value);
    return result;
}
bool variableName(std::string_view name) {
    return !name.empty() && !std::isdigit(static_cast<unsigned char>(name.front())) &&
        std::all_of(name.begin(),name.end(),[](unsigned char ch){return std::isalnum(ch)||ch=='_';});
}
int writeAll(int fd,std::string_view bytes) {
    while (!bytes.empty()) {
        const auto count=write(fd,bytes.data(),bytes.size());
        if (count < 0 && errno==EINTR) continue;
        if (count<=0) return -1;
        bytes.remove_prefix(static_cast<std::size_t>(count));
    }
    return 0;
}
struct Pipe {
    int read=-1, write=-1;
    Pipe() { int pair[2]; if (pipe2(pair,O_CLOEXEC)<0) throw std::runtime_error(std::strerror(errno)); read=pair[0]; write=pair[1]; }
    ~Pipe() { closeRead(); closeWrite(); }
    Pipe(const Pipe&)=delete;
    Pipe& operator=(const Pipe&)=delete;
    void closeRead() { if (read>=0) { close(read); read=-1; } }
    void closeWrite() { if (write>=0) { close(write); write=-1; } }
    void closeBoth() { closeRead();closeWrite(); }
};
std::string redirectionLabel(Access access) {
    if (access==Access::read) return "read";
    return access==Access::append?"append":"truncate";
}
}
Shell* Shell::current=nullptr;

Shell::Shell(int fd):telemetry(fd),interactive(isatty(STDIN_FILENO)),ownGroup(getpgrp()) {
    if (telemetry>=0) fcntl(telemetry,F_SETFD,FD_CLOEXEC);
    signalTo(SIGCHLD,childSignal);
    signalTo(SIGHUP,stopSignal); signalTo(SIGTERM,stopSignal); signalTo(SIGINT,interruptSignal);
    signalTo(SIGWINCH,resizeSignal);
    signalTo(SIGQUIT,SIG_IGN); signalTo(SIGPIPE,SIG_IGN);
    if (interactive && tcgetpgrp(STDIN_FILENO)==ownGroup) {
        signalTo(SIGTTOU,SIG_IGN); signalTo(SIGTTIN,SIG_IGN); signalTo(SIGTSTP,SIG_IGN);
        jobControl=tcgetattr(STDIN_FILENO,&shellModes)==0;
    }
}
void Shell::send(const Json& event) const {
    if (telemetry<0) return;
    auto bytes=event.dump(-1,' ',false,Json::error_handler_t::replace);
    bytes+='\n';
    writeAll(telemetry,bytes);
}
std::string Shell::variable(std::string_view name) const {
    if (name=="?") return std::to_string(lastStatus);
    if (name=="$") return std::to_string(getpid());
    const auto* value=getenv(std::string(name).c_str());
    return value?value:"";
}
std::string Shell::prompt() const {
    auto path=cwd();
    path.erase(std::remove_if(path.begin(),path.end(),[](unsigned char ch){return ch<32||ch==127;}),path.end());
    const auto home=variable("HOME");
    if (!home.empty() && (path==home||path.starts_with(home+"/"))) path.replace(0,home.size(),"~");
    else if (const auto slash=path.find_last_of('/');slash!=std::string::npos&&slash>0) path="…/"+path.substr(slash+1);
    return "\001\033[32m\002chronos:"+path+"\001\033[0m\002$ ";
}
int Shell::onReadlineTick() {
    if (stopping) rl_done=1;
    return 0;
}
void Shell::onLine(char* line) {
    // Callback readline prints the next prompt before returning. Defer the
    // command until the callback has removed readline's terminal state.
    rl_callback_handler_remove();
    current->reading=false;
    if (!line) { current->exiting=true; return; }
    const std::string text=line;
    free(line);
    if (!stopping) current->execute(text);
}
char** Shell::complete(const char* text,int start,int) {
    if(start!=0||std::string_view(text).find('/')!=std::string_view::npos)return nullptr;
    rl_attempted_completion_over=1;
    return rl_completion_matches(text,completionEntry);
}
char* Shell::completionEntry(const char* text,int state) {
    static std::set<std::string> choices;
    static std::set<std::string>::const_iterator next;
    if(state==0){
        choices={"alias","bg","cd","exit","export","fg","help","history","jobs","pwd","source","unset"};
        for(const auto& [name,words]:current->aliases)choices.insert(name);
        std::istringstream path(current->variable("PATH"));
        std::string folder;
        while(std::getline(path,folder,':')){
            std::error_code error;
            for(auto it=std::filesystem::directory_iterator(folder.empty()?".":folder,error);
                !error&&it!=std::filesystem::directory_iterator();it.increment(error)){
                const auto file=it->path();
                std::error_code typeError;
                if(!it->is_directory(typeError)&&access(file.c_str(),X_OK)==0)choices.insert(file.filename().string());
            }
        }
        next=choices.lower_bound(text);
    }
    if(next==choices.end()||!next->starts_with(text))return nullptr;
    return strdup((next++)->c_str());
}
int Shell::run() {
    if (!interactive) {
        std::string line;
        while (!exiting&&!stopping&&std::getline(std::cin,line)) execute(line);
        return lastStatus;
    }
    current=this;
    rl_readline_name="chronos";
    rl_catch_signals=0;
    rl_catch_sigwinch=0;
    rl_event_hook=onReadlineTick;
    rl_attempted_completion_function=complete;
    rl_completion_append_character=' ';
    while (!exiting&&!stopping) {
        reap();
        auto text=prompt();
        rl_pending_input=0;
        reading=true;
        rl_callback_handler_install(text.c_str(),onLine);
        while (reading&&!stopping) {
            pollfd descriptor{STDIN_FILENO,POLLIN,0};
            const auto result=poll(&descriptor,1,140);
            if (resized) { resized=0;rl_resize_terminal(); }
            if (interrupted) {
                interrupted=0; lastStatus=130;
                rl_replace_line("",0); rl_crlf(); rl_on_new_line(); rl_redisplay();
            }
            if (changed) reap();
            if (result>0 && (descriptor.revents&POLLIN)) rl_callback_read_char();
            if (result>0 && (descriptor.revents&(POLLHUP|POLLERR|POLLNVAL))) { exiting=true; break; }
        }
        if (reading) { rl_callback_handler_remove();reading=false; }
    }
    current=nullptr;
    return lastStatus;
}
bool Shell::builtin(std::string_view name) const {
    return name=="cd"||name=="pwd"||name=="exit"||name=="history"||name=="jobs"||name=="fg"||name=="bg"
        ||name=="export"||name=="unset"||name=="alias"||name=="help"||name=="source"||name==".";
}
int Shell::builtins(const Stage& stage) {
    const auto& args=stage.words;
    const auto& name=args[0].value;
    if (name=="pwd") { std::cout<<cwd()<<'\n'; return 0; }
    if (name=="help") {
        std::cout<<"ChronOS shell\nBuilt-ins: cd pwd exit history jobs fg bg export unset alias source help\n"
                   "Operators: | < > >> 2> 2>> ; &\nUse single or double quotes, $NAME, ${NAME}, $?, and filename completion.\n";
        return 0;
    }
    if (name=="cd") {
        if (args.size()>2) throw std::invalid_argument("Usage: cd [PATH]");
        const bool previous=args.size()==2&&args[1].value=="-";
        const auto path=previous?variable("OLDPWD"):args.size()==2?args[1].value:variable("HOME");
        const auto old=cwd();
        if (path.empty()||chdir(path.c_str())<0) throw std::invalid_argument("cd: "+path+": "+std::strerror(errno));
        const auto next=cwd();
        setenv("OLDPWD",old.c_str(),1);setenv("PWD",next.c_str(),1);
        if (previous) std::cout<<next<<'\n';
        return 0;
    }
    if (name=="exit") {
        if (args.size()>2) throw std::invalid_argument("Usage: exit [STATUS]");
        const int result=args.size()==2?std::stoi(args[1].value):lastStatus;
        exiting=true; return result&255;
    }
    if (name=="history") {
        for (std::size_t i=0;i<history.size();++i) std::cout<<i+1<<"  "<<history[i]<<'\n';
        return 0;
    }
    if (name=="jobs") {
        for (const auto& [id,job]:jobs) {
            std::cout<<'['<<id<<"] "<<(finished(job)?"Done":stopped(job)?"Stopped":"Running")<<"  "<<job.event.at("command").get<std::string>()<<'\n';
        }
        return 0;
    }
    if (name=="fg"||name=="bg") {
        if (args.size()>2) throw std::invalid_argument("Usage: "+name+" [%JOB]");
        auto job=jobs.end();
        if (args.size()==2) {
            const auto& token=args[1].value;
            job=jobs.find(std::stoi(token.starts_with('%')?token.substr(1):token));
        } else {
            for (auto it=jobs.rbegin();it!=jobs.rend();++it) if (!finished(it->second)) { job=std::prev(it.base()); break; }
        }
        if (job==jobs.end()||finished(job->second)) throw std::invalid_argument(name+": no active job");
        if (name=="fg") return foreground(job->second,stopped(job->second));
        auto& selected=job->second;
        if (kill(-selected.group,SIGCONT)<0) throw std::invalid_argument("bg: "+std::string(std::strerror(errno)));
        for (auto& process:selected.processes) process.stopped=false;
        selected.background=true; report(selected); return 0;
    }
    if (name=="export"||name=="unset") {
        if (args.size()<2) throw std::invalid_argument("Usage: export NAME=VALUE or unset NAME");
        for (std::size_t i=1;i<args.size();++i) {
            const auto& assignment=args[i].value;
            const auto equal=assignment.find('=');
            const auto key=assignment.substr(0,equal);
            if (!variableName(key)||(name=="unset"&&equal!=std::string::npos)) throw std::invalid_argument("Invalid environment variable name");
            if (name=="export" && equal==std::string::npos) throw std::invalid_argument("Usage: export NAME=VALUE");
            const int result=name=="unset"?unsetenv(key.c_str()):setenv(key.c_str(),assignment.substr(equal+1).c_str(),1);
            if (result<0) throw std::runtime_error(std::strerror(errno));
        }
        return 0;
    }
    if (name=="alias") {
        if (args.size()==1) {
            for (const auto& [key,words]:aliases) { std::cout<<"alias "<<key<<"\n"; }
            return 0;
        }
        if (args.size()!=2) throw std::invalid_argument("Usage: alias NAME='COMMAND arguments'");
        const auto& definition=args[1].value;
        const auto equal=definition.find('=');
        const auto key=definition.substr(0,equal);
        if (equal==std::string::npos||!variableName(key)) throw std::invalid_argument("Usage: alias NAME='COMMAND arguments'");
        const auto parsed=parse(definition.substr(equal+1),[this](auto value){return variable(value);});
        if (parsed.size()!=1||parsed[0].stages.size()!=1||parsed[0].background||!parsed[0].stages[0].redirects.empty())
            throw std::invalid_argument("Alias must expand to a command and arguments");
        aliases[key]=parsed[0].stages[0].words;
        return 0;
    }
    if (args.size()!=2) throw std::invalid_argument("Usage: source FILE");
    if (sourceDepth>=8) throw std::invalid_argument("Nested script limit reached");
    std::ifstream file(args[1].value);
    if (!file) throw std::invalid_argument("Could not open script");
    ++sourceDepth;
    std::string line;
    while (!exiting&&!stopping&&std::getline(file,line)) execute(line);
    --sourceDepth;
    return lastStatus;
}
int Shell::exitCode(int status) {
    if (WIFEXITED(status)) return WEXITSTATUS(status);
    if (WIFSIGNALED(status)) return 128+WTERMSIG(status);
    return WIFSTOPPED(status)?128+WSTOPSIG(status):0;
}
bool Shell::finished(const Job& job) {
    return !job.processes.empty()&&std::all_of(job.processes.begin(),job.processes.end(),[](const Process& p){return p.done;});
}
bool Shell::stopped(const Job& job) {
    return !finished(job)&&std::all_of(job.processes.begin(),job.processes.end(),[](const Process& p){return p.done||p.stopped;});
}
void Shell::report(Job& job) const {
    job.event["background"]=job.background;
    job.event["status"]=finished(job)?"completed":stopped(job)?"stopped":"running";
    if (finished(job)) {
        if (job.event["finishedAt"].is_null()) job.event["finishedAt"]=now();
        job.event["exitCode"]=exitCode(job.processes.back().status);
    }
    send(job.event);
}
void Shell::update(Job& job,pid_t pid,int status,const rusage& usage) {
    for (std::size_t i=0;i<job.processes.size();++i) {
        auto& process=job.processes[i];
        if (process.pid!=pid) continue;
        process.status=status; process.stopped=WIFSTOPPED(status);
        process.done=WIFEXITED(status)||WIFSIGNALED(status);
        auto& event=job.event["stages"][i];
        event["status"]=process.done?"completed":process.stopped?"stopped":"running";
        if (process.done) {
            const auto micros=[](const timeval& time){return static_cast<std::int64_t>(time.tv_sec)*1000000+time.tv_usec;};
            event["exitCode"]=exitCode(status); event["finishedAt"]=now();
            event["usage"]={{"userUs",micros(usage.ru_utime)},{"systemUs",micros(usage.ru_stime)},{"maxRssKiB",usage.ru_maxrss},
                            {"inputBlocks",usage.ru_inblock},{"outputBlocks",usage.ru_oublock}};
        }
        break;
    }
    report(job);
}
void Shell::reap() {
    changed=0;
    for (;;) {
        int status=0;
        rusage usage{};
        const auto pid=wait4(-1,&status,WNOHANG|WUNTRACED|WCONTINUED,&usage);
        if (pid<=0) break;
        for (auto& [id,job]:jobs) if (std::any_of(job.processes.begin(),job.processes.end(),[pid](const Process& p){return p.pid==pid;})) {
            update(job,pid,status,usage); break;
        }
    }
    if (jobs.size()>120) std::erase_if(jobs,[](const auto& pair){return finished(pair.second);});
}
int Shell::foreground(Job& job,bool resume) {
    job.background=false;
    if (jobControl) {
        tcsetpgrp(STDIN_FILENO,job.group);
        if (resume) tcsetattr(STDIN_FILENO,TCSADRAIN,&job.modes);
    }
    if (resume) {
        for (auto& process:job.processes) process.stopped=false;
        kill(-job.group,SIGCONT);
    }
    report(job);
    while (!finished(job)&&!stopped(job)&&!stopping) {
        int status=0;
        rusage usage{};
        const auto pid=wait4(-job.group,&status,WUNTRACED|WCONTINUED,&usage);
        if (pid<0&&errno==EINTR) continue;
        if (pid<0) break;
        update(job,pid,status,usage);
    }
    if (jobControl) {
        if (stopped(job)) tcgetattr(STDIN_FILENO,&job.modes);
        tcsetpgrp(STDIN_FILENO,ownGroup);
        tcsetattr(STDIN_FILENO,TCSADRAIN,&shellModes);
    }
    if (stopped(job)) std::cout<<"["<<job.id<<"] Stopped\n";
    return stopped(job)?128+SIGTSTP:exitCode(job.processes.back().status);
}
void Shell::redirect(const Stage& stage) {
    for (const auto& item:stage.redirects) {
        const auto flags=item.access==Access::read?O_RDONLY:O_WRONLY|O_CREAT|(item.access==Access::append?O_APPEND:O_TRUNC);
        const int fd=open(item.path.value.c_str(),flags|O_CLOEXEC,0666);
        if (fd<0) throw std::invalid_argument(item.path.spelling+": "+std::strerror(errno));
        const int result=dup2(fd,item.fd);
        if (fd!=item.fd) close(fd); else fcntl(fd,F_SETFD,0);
        if (result<0) throw std::invalid_argument("Could not redirect file descriptor");
    }
}
void Shell::childSignals() {
    for (const auto signal:{SIGINT,SIGQUIT,SIGTSTP,SIGTTIN,SIGTTOU,SIGCHLD,SIGTERM,SIGHUP,SIGPIPE,SIGWINCH}) signalTo(signal,SIG_DFL);
}
int Shell::launch(Command command) {
    const auto recorded=display(command);
    for (auto& stage:command.stages) {
        const auto alias=aliases.find(stage.words.front().value);
        if (alias!=aliases.end()) {
            const auto length=alias->second.size();
            stage.words.erase(stage.words.begin());
            stage.words.insert(stage.words.begin(),alias->second.begin(),alias->second.end());
            for (std::size_t i=1;i<length;++i) stage.words[i].spelling="[alias argument]";
        }
    }
    const int id=nextId++;
    Json event{{"kind","command"},{"id",id},{"command",recorded},{"cwd",cwd()},{"startedAt",now()},{"finishedAt",nullptr},
               {"group",nullptr},{"background",command.background},{"exitCode",nullptr},{"status","running"},{"stages",Json::array()}};
    for (std::size_t i=0;i<command.stages.size();++i) {
        const auto& stage=command.stages[i];
        auto words=displayWords(stage);
        Json files={{"0",i?Json{{"kind","pipe"},{"stage",i-1}}:Json{{"kind","terminal"}}},
                    {"1",i+1<command.stages.size()?Json{{"kind","pipe"},{"stage",i+1}}:Json{{"kind","terminal"}}},
                    {"2",{{"kind","terminal"}}}};
        for (const auto& item:stage.redirects)
            files[std::to_string(item.fd)]={{"kind","file"},{"access",redirectionLabel(item.access)},{"name",item.path.spelling}};
        event["stages"].push_back({{"position",i},{"program",words[0]},{"argv",words},{"files",files},{"pid",nullptr},{"parent",getpid()},
            {"startedAt",nullptr},{"finishedAt",nullptr},{"exitCode",nullptr},{"status","pending"},{"usage",nullptr}});
    }
    if (command.stages.size()==1&&!command.background&&builtin(command.stages[0].words.front().value)) {
        auto& stage=event["stages"][0];
        stage["pid"]=getpid(); stage["parent"]=getppid(); stage["startedAt"]=now(); stage["status"]="running";
        event["group"]=ownGroup;
        send(event);
        int status=0;
        std::array<int,3> saved{-1,-1,-1};
        try {
            const auto& userStage=command.stages[0];
            for (const auto& item:userStage.redirects) if (saved[item.fd]<0) {
                saved[item.fd]=fcntl(item.fd,F_DUPFD_CLOEXEC,10);
                if (saved[item.fd]<0) throw std::runtime_error("Could not save file descriptor");
            }
            redirect(userStage);
            status=builtins(userStage);
        } catch (const std::exception& error) { std::cerr<<"ChronOS: "<<error.what()<<'\n'; status=1; }
        std::cout.flush();std::cerr.flush();
        for (int fd=0;fd<3;++fd) if (saved[fd]>=0){dup2(saved[fd],fd);close(saved[fd]);}
        event["status"]="completed"; event["exitCode"]=status; event["finishedAt"]=now();
        stage["status"]="completed";stage["exitCode"]=status;stage["finishedAt"]=event["finishedAt"];
        send(event);return status;
    }
    std::vector<std::unique_ptr<Pipe>> pipes;
    for (std::size_t i=1;i<command.stages.size();++i) pipes.push_back(std::make_unique<Pipe>());
    Pipe gate;
    Job job{id,0,command.background,{}, {},std::move(event)};
    bool failed=false;
    std::cout.flush();std::cerr.flush();
    for (std::size_t i=0;i<command.stages.size();++i) {
        auto& stage=command.stages[i];
        std::vector<char*> args;
        for (auto& word:stage.words) args.push_back(word.value.data());
        args.push_back(nullptr);
        const bool isBuiltin=builtin(stage.words[0].value);
        const auto pid=fork();
        if (pid<0) { std::cerr<<"fork: "<<std::strerror(errno)<<'\n'; failed=true;break; }
        if (pid==0) {
            gate.closeWrite();
            setpgid(0,job.group);
            childSignals();
            if (telemetry>=0) close(telemetry);
            char unused=0;
            while (read(gate.read,&unused,1)<0 && errno==EINTR) {}
            gate.closeRead();
            if ((i&&dup2(pipes[i-1]->read,STDIN_FILENO)<0)
                ||(i<pipes.size()&&dup2(pipes[i]->write,STDOUT_FILENO)<0)) _exit(126);
            for (auto& pipe:pipes) pipe->closeBoth();
            try { redirect(stage); }
            catch (const std::exception& error) { std::cerr<<"ChronOS: "<<error.what()<<'\n'; std::cerr.flush();_exit(126); }
            if (isBuiltin) {
                int status=0;
                try { if(stage.words[0].value=="fg"||stage.words[0].value=="bg") throw std::invalid_argument("Job control requires the parent shell"); status=builtins(stage); }
                catch (const std::exception& error) { std::cerr<<"ChronOS: "<<error.what()<<'\n';status=1; }
                std::cout.flush();std::cerr.flush();_exit(status);
            }
            execvp(args[0],args.data());
            const int err=errno;
            dprintf(STDERR_FILENO,"%s: %s\n",args[0],strerror(err));
            _exit(err==ENOENT?127:126);
        }
        if (!job.group) job.group=pid;
        setpgid(pid,job.group);
        job.processes.push_back({pid});
        auto& entry=job.event["stages"][i];
        entry["pid"]=pid;entry["status"]="running";entry["startedAt"]=now();
    }
    gate.closeRead();
    for (auto& pipe:pipes) pipe->closeBoth();
    if (job.group==0) { job.event["status"]="failed";job.event["exitCode"]=126;job.event["finishedAt"]=now();send(job.event);return 126; }
    job.event["group"]=job.group;
    auto& tracked=jobs.emplace(id,std::move(job)).first->second;
    if (failed) kill(-tracked.group,SIGTERM);
    if (!command.background&&jobControl) tcsetpgrp(STDIN_FILENO,tracked.group);
    report(tracked);
    gate.closeWrite();
    if (command.background&&!failed) { std::cout<<"["<<id<<"] "<<tracked.group<<'\n';return 0; }
    return foreground(tracked,false);
}
int Shell::execute(std::string_view source) {
    try {
        const auto commands=parse(source,[this](auto key){return variable(key);});
        for (const auto& command:commands) {
            if (exiting||stopping) break;
            reap();
            const auto recorded=display(command);
            if (!recorded.empty()) {
                history.push_back(recorded);
                if (history.size()>500) history.erase(history.begin());
                if (interactive) { add_history(recorded.c_str());stifle_history(500); }
            }
            lastStatus=launch(command);
        }
    } catch (const std::exception& error) {
        std::cerr<<"ChronOS: "<<error.what()<<'\n';lastStatus=2;
    }
    return lastStatus;
}
void Shell::shutdown() {
    for (const auto& [id,job]:jobs) if (!finished(job)) { kill(-job.group,SIGHUP);kill(-job.group,SIGCONT); }
    for (const auto& [id,job]:jobs) if (!finished(job)) kill(-job.group,SIGTERM);
    for (int i=0;i<12;++i) {
        reap();
        if (std::all_of(jobs.begin(),jobs.end(),[](const auto& pair){return finished(pair.second);})) return;
        usleep(10000);
    }
    for (const auto& [id,job]:jobs) if (!finished(job)) kill(-job.group,SIGKILL);
    reap();
}
}
