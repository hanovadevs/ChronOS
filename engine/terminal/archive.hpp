#pragma once
#include "core/common.hpp"
#include <mutex>
struct sqlite3;

namespace chronos::terminal {
class Archive {
public:
    explicit Archive(const std::string& database);
    ~Archive();
    Archive(const Archive&)=delete;
    Archive& operator=(const Archive&)=delete;
    void label(const std::string& id,const std::string& name);
    void record(const std::string& id,const std::string& name,const Json& event);
    Json history();
    Json command(const std::string& session,int id);
    int retention(int limit=0);
    Json snippets();
    int saveSnippet(const Json& input);
    void removeSnippet(int id);
    void link(const std::string& session,int command,int experiment);
private:
    sqlite3* db=nullptr;
    std::mutex mutex;
    void trim();
};
}
