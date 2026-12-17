#include "terminal/archive.hpp"
#include <sqlite3.h>

namespace chronos::terminal {
namespace {
void verify(sqlite3* db,int status) {
    if (status!=SQLITE_OK&&status!=SQLITE_ROW&&status!=SQLITE_DONE)
        throw std::runtime_error(db?sqlite3_errmsg(db):"Cannot open terminal archive");
}
struct Query {
    sqlite3* db;
    sqlite3_stmt* statement=nullptr;
    Query(sqlite3* database,const char* sql):db(database) { verify(db,sqlite3_prepare_v2(db,sql,-1,&statement,nullptr)); }
    ~Query() { sqlite3_finalize(statement); }
    void bind(int index,const std::string& value) { verify(db,sqlite3_bind_text(statement,index,value.c_str(),-1,SQLITE_TRANSIENT)); }
    void bind(int index,int value) { verify(db,sqlite3_bind_int(statement,index,value)); }
    bool step() { const int result=sqlite3_step(statement);verify(db,result);return result==SQLITE_ROW; }
    int getInt(int index) const { return sqlite3_column_int(statement,index); }
    std::string getText(int index) const { const auto* value=sqlite3_column_text(statement,index);return value?reinterpret_cast<const char*>(value):""; }
};
}
Archive::Archive(const std::string& filename) {
    try {
        verify(db,sqlite3_open_v2(filename.c_str(),&db,SQLITE_OPEN_READWRITE|SQLITE_OPEN_CREATE|SQLITE_OPEN_FULLMUTEX,nullptr));
        sqlite3_busy_timeout(db,3000);
        verify(db,sqlite3_exec(db,R"SQL(
            CREATE TABLE IF NOT EXISTS terminal_sessions(id TEXT PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS terminal_commands(rowid INTEGER PRIMARY KEY, session TEXT NOT NULL, command INTEGER NOT NULL,
              event TEXT NOT NULL, experiment INTEGER, UNIQUE(session,command));
            CREATE TABLE IF NOT EXISTS terminal_snippets(id INTEGER PRIMARY KEY, name TEXT NOT NULL, command TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS terminal_settings(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
            INSERT OR IGNORE INTO terminal_settings(key,value) VALUES('retention',250);
        )SQL",nullptr,nullptr,nullptr));
    } catch (...) { sqlite3_close(db); throw; }
}
Archive::~Archive() { sqlite3_close(db); }
void Archive::label(const std::string& id,const std::string& name) {
    std::scoped_lock lock(mutex);
    Query query(db,"INSERT INTO terminal_sessions(id,name) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET name=excluded.name");
    query.bind(1,id);query.bind(2,name);query.step();
}
void Archive::trim() {
    Query prune(db,"DELETE FROM terminal_commands WHERE rowid NOT IN (SELECT rowid FROM terminal_commands ORDER BY rowid DESC LIMIT (SELECT value FROM terminal_settings WHERE key='retention'))");
    prune.step();
    Query sessions(db,"DELETE FROM terminal_sessions WHERE id NOT IN (SELECT DISTINCT session FROM terminal_commands)");
    sessions.step();
}
void Archive::record(const std::string& id,const std::string& name,const Json& event) {
    std::scoped_lock lock(mutex);
    Query session(db,"INSERT INTO terminal_sessions(id,name) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET name=excluded.name");
    session.bind(1,id);session.bind(2,name);session.step();
    Query query(db,R"SQL(INSERT INTO terminal_commands(session,command,event) VALUES(?1,?2,?3)
        ON CONFLICT(session,command) DO UPDATE SET event=excluded.event)SQL");
    auto selected=event;
    selected.erase("cwd");
    std::string shape;
    for (auto& stage:selected["stages"]) {
        if(!shape.empty())shape+=" | ";
        auto program=stage.at("program").get<std::string>();
        if(const auto slash=program.find_last_of('/');slash!=std::string::npos)program.erase(0,slash+1);
        shape+=program;
        auto& words=stage["argv"];
        words[0]=program;
        for(std::size_t i=1;i<words.size();++i){words[i]="[arg]";shape+=" [arg]";}
        stage["program"]=program;
        for(auto& [descriptor,file]:stage["files"].items())if(file["kind"]=="file"){
            file.erase("name");
            if(descriptor=="2")shape+=" 2";else shape+=' ';
            shape+=file["access"]=="read"?"<":file["access"]=="append"?">>":">";
            shape+=" [file]";
        }
    }
    if(selected.value("background",false))shape+=" &";
    selected["command"]=shape;
    query.bind(1,id);query.bind(2,event.at("id").get<int>());
    query.bind(3,selected.dump(-1,' ',false,Json::error_handler_t::replace));query.step();
    trim();
}
Json Archive::history() {
    std::scoped_lock lock(mutex);
    Query query(db,R"SQL(SELECT c.session, COALESCE(s.name,'Shell'), c.event, c.experiment
        FROM terminal_commands c LEFT JOIN terminal_sessions s ON c.session=s.id ORDER BY c.rowid DESC)SQL");
    auto rows=array();
    while (query.step()) {
        auto event=Json::parse(query.getText(2));
        event["session"]=query.getText(0);event["sessionName"]=query.getText(1);
        const int experiment=query.getInt(3);
        event["experiment"]=experiment?Json(experiment):Json(nullptr);
        rows.push_back(std::move(event));
    }
    return rows;
}
Json Archive::command(const std::string& session,int id) {
    std::scoped_lock lock(mutex);
    Query query(db,"SELECT event FROM terminal_commands WHERE session=?1 AND command=?2");
    query.bind(1,session);query.bind(2,id);
    require(query.step(),"Command record is unavailable");
    return Json::parse(query.getText(0));
}
int Archive::retention(int limit) {
    std::scoped_lock lock(mutex);
    if (limit) {
        Query update(db,"UPDATE terminal_settings SET value=?1 WHERE key='retention'");
        update.bind(1,limit);update.step();trim();
    }
    Query query(db,"SELECT value FROM terminal_settings WHERE key='retention'");
    query.step();
    return query.getInt(0);
}
Json Archive::snippets() {
    std::scoped_lock lock(mutex);
    Query query(db,"SELECT id,name,command FROM terminal_snippets ORDER BY name,id");
    auto rows=array();
    while(query.step()) rows.push_back({{"id",query.getInt(0)},{"name",query.getText(1)},{"command",query.getText(2)}});
    return rows;
}
int Archive::saveSnippet(const Json& input) {
    const auto name=chronos::label(input,"name","Snippet");
    const auto command=chronos::label(input,"command","",2000);
    require(command.find_first_of("\r\n")==std::string::npos&&command.find('\0')==std::string::npos,"A snippet must be a single terminal input line");
    std::scoped_lock lock(mutex);
    Query count(db,"SELECT count(*) FROM terminal_snippets");count.step();
    require(count.getInt(0)<250,"At most 250 snippets can be saved");
    Query query(db,"INSERT INTO terminal_snippets(name,command) VALUES(?1,?2)");
    query.bind(1,name);query.bind(2,command);query.step();
    return static_cast<int>(sqlite3_last_insert_rowid(db));
}
void Archive::removeSnippet(int id) {
    std::scoped_lock lock(mutex);
    Query query(db,"DELETE FROM terminal_snippets WHERE id=?1");query.bind(1,id);query.step();
}
void Archive::link(const std::string& session,int command,int experiment) {
    std::scoped_lock lock(mutex);
    Query check(db,"SELECT id FROM experiments WHERE id=?1");
    check.bind(1,experiment);
    require(check.step(),"No such saved experiment");
    Query query(db,"UPDATE terminal_commands SET experiment=?3 WHERE session=?1 AND command=?2");
    query.bind(1,session);query.bind(2,command);query.bind(3,experiment);query.step();
    require(sqlite3_changes(db)>0,"This command was not retained in the archive");
}
}
