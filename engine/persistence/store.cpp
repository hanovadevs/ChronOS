#include "persistence/store.hpp"
#include <sqlite3.h>
namespace chronos {
namespace {
void check(sqlite3* db,int code) {
    if (code != SQLITE_OK && code != SQLITE_DONE && code != SQLITE_ROW) throw std::runtime_error(sqlite3_errmsg(db));
}
struct Statement {
    sqlite3* db;
    sqlite3_stmt* stmt = nullptr;
    Statement(sqlite3* connection,const char* sql) : db(connection) { check(db,sqlite3_prepare_v2(db,sql,-1,&stmt,nullptr)); }
    ~Statement() { sqlite3_finalize(stmt); }
    void bind(int at,int value) { check(db,sqlite3_bind_int(stmt,at,value)); }
    void bind(int at,const std::string& value) { check(db,sqlite3_bind_text(stmt,at,value.data(),static_cast<int>(value.size()),SQLITE_TRANSIENT)); }
    void bind(int at,const std::vector<std::uint8_t>& value) {
        check(db,sqlite3_bind_blob(stmt,at,value.data(),static_cast<int>(value.size()),SQLITE_TRANSIENT));
    }
    bool next() { int code = sqlite3_step(stmt); check(db,code); return code == SQLITE_ROW; }
    int number(int at) const { return sqlite3_column_int(stmt,at); }
    std::string text(int at) const { return reinterpret_cast<const char*>(sqlite3_column_text(stmt,at)); }
};
}
Store::Store(const std::string& path) {
    try {
        check(db,sqlite3_open_v2(path.c_str(),&db,SQLITE_OPEN_READWRITE|SQLITE_OPEN_CREATE|SQLITE_OPEN_FULLMUTEX,nullptr));
        sqlite3_busy_timeout(db,3000);
        const int version = [&] { Statement query(db,"PRAGMA user_version"); query.next(); return query.number(0); }();
        if (version == 0) check(db,sqlite3_exec(db,
            "BEGIN; CREATE TABLE IF NOT EXISTS experiments (id INTEGER PRIMARY KEY, name TEXT NOT NULL, history BLOB NOT NULL,"
            "updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); PRAGMA user_version=1; COMMIT;",nullptr,nullptr,nullptr));
        else require(version == 1,"Unsupported experiment database schema");
    } catch (...) { sqlite3_close(db); throw; }
}
Store::~Store() { sqlite3_close(db); }
Json Store::list() {
    Statement query(db,"SELECT id,name,updated,length(history) FROM experiments ORDER BY updated DESC,id DESC");
    Json result = array();
    while (query.next()) result.push_back({{"id",query.number(0)},{"name",query.text(1)},{"updated",query.text(2)},{"bytes",query.number(3)}});
    return result;
}
int Store::save(const std::string& name,const Json& history,int id) {
    require(!name.empty() && name.size() <= 60,"Experiment name must contain 1–60 bytes");
    auto encoded = Json::to_cbor(history);
    Statement query(db,id ? "UPDATE experiments SET name=?1,history=?2,updated=CURRENT_TIMESTAMP WHERE id=?3"
                          : "INSERT INTO experiments(name,history) VALUES(?1,?2)");
    query.bind(1,name); query.bind(2,encoded);
    if (id) query.bind(3,id);
    query.next();
    require(!id || sqlite3_changes(db) == 1,"Experiment does not exist");
    return id ? id : static_cast<int>(sqlite3_last_insert_rowid(db));
}
Json Store::load(int id) {
    Statement query(db,"SELECT history,name FROM experiments WHERE id=?1");
    query.bind(1,id);
    require(query.next(),"Experiment does not exist");
    const auto* start = static_cast<const std::uint8_t*>(sqlite3_column_blob(query.stmt,0));
    auto result = Json::from_cbor(start,start+sqlite3_column_bytes(query.stmt,0));
    result["title"] = query.text(1);
    return result;
}
void Store::rename(int id,const std::string& name) {
    require(!name.empty() && name.size() <= 60,"Experiment name must contain 1–60 bytes");
    Statement query(db,"UPDATE experiments SET name=?1,updated=CURRENT_TIMESTAMP WHERE id=?2");
    query.bind(1,name); query.bind(2,id); query.next();
    require(sqlite3_changes(db) == 1,"Experiment does not exist");
}
void Store::erase(int id) {
    Statement query(db,"DELETE FROM experiments WHERE id=?1");
    query.bind(1,id); query.next();
    require(sqlite3_changes(db) == 1,"Experiment does not exist");
}
}
