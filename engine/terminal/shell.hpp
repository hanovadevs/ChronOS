#pragma once
#include "terminal/parser.hpp"
#include <nlohmann/json.hpp>
#include <map>
#include <termios.h>
#include <sys/resource.h>
#include <sys/types.h>

namespace chronos::terminal {
class Shell {
public:
    explicit Shell(int telemetry);
    int run();
    int execute(std::string_view source);
    void shutdown();
private:
    using Json = nlohmann::json;
    struct Process { pid_t pid; bool stopped=false, done=false; int status=0; };
    struct Job { int id; pid_t group; bool background; termios modes{}; std::vector<Process> processes; Json event; };
    int telemetry, lastStatus=0, nextId=1, sourceDepth=0;
    bool interactive=false, exiting=false, jobControl=false, reading=false;
    pid_t ownGroup;
    termios shellModes{};
    std::map<int,Job> jobs;
    std::map<std::string,std::vector<Word>> aliases;
    std::vector<std::string> history;
    void send(const Json& event) const;
    std::string prompt() const;
    std::string variable(std::string_view name) const;
    bool builtin(std::string_view name) const;
    int builtins(const Stage& stage);
    int launch(Command command);
    int foreground(Job& job,bool resume);
    void report(Job& job) const;
    void update(Job& job,pid_t pid,int status,const rusage& usage);
    void reap();
    void redirect(const Stage& stage);
    static int exitCode(int status);
    static bool finished(const Job& job);
    static bool stopped(const Job& job);
    static void childSignals();
    static int onReadlineTick();
    static void onLine(char* line);
    static char** complete(const char* text,int start,int end);
    static char* completionEntry(const char* text,int state);
    static Shell* current;
};
}
