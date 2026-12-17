#pragma once
#include "terminal/archive.hpp"
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <thread>
#include <sys/types.h>

namespace chronos::terminal {
std::string randomHex(std::size_t bytes);
std::string encode64(std::string_view input);
std::string decode64(std::string_view input);
class Session {
public:
    Session(std::string id,std::string name,std::string profile,bool archive,int rows,int cols,
            const std::filesystem::path& shell,Archive& storage);
    ~Session();
    Session(const Session&)=delete;
    Session& operator=(const Session&)=delete;
    Json info();
    Json records();
    Json inspect(pid_t pid);
    Json record(int command);
    void rename(const std::string& value);
    void resize(int rows,int cols);
    void input(std::string data);
    void close();
    bool acquireStream();
    void releaseStream();
    Json frames(std::int64_t after);
private:
    Archive& storage;
    std::mutex mutex;
    std::condition_variable wake;
    std::string id,name,profile,archiveError;
    bool archive,closed=false,ended=false,attached=false;
    int pty=-1,telemetry=-1,rows,cols,exitStatus=0;
    pid_t child=-1;
    std::jthread worker;
    std::deque<Json> output;
    std::map<int,Json> observations;
    std::string pending;
    std::size_t retained=0;
    std::int64_t sequence=0;
    void run(std::stop_token stop);
    void ingest(std::string_view line);
    void append(std::string data);
    void finish();
};
}
