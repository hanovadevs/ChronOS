#pragma once
#include <memory>
#include <string>
namespace httplib { class Server; }
namespace chronos::terminal {
class Api {
public:
    Api(httplib::Server& server,const std::string& database,int port);
    ~Api();
    void closeSessions();
private:
    struct State;
    std::unique_ptr<State> state;
};
}
