#pragma once
#include "core/common.hpp"
struct sqlite3;
namespace chronos {
class Store {
public:
    explicit Store(const std::string& path);
    ~Store();
    Store(const Store&) = delete;
    Store& operator=(const Store&) = delete;
    Json list();
    int save(const std::string& name,const Json& history,int id = 0);
    Json load(int id);
    void rename(int id,const std::string& name);
    void erase(int id);
private:
    sqlite3* db = nullptr;
};
}
