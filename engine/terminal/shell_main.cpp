#include "terminal/shell.hpp"
#include <cstdlib>
#include <iostream>
#include <string>

int main(int argc,char** argv) try {
    int eventFd=-1;
    std::string source;
    bool command=false;
    for (int i=1;i<argc;++i) {
        std::string arg=argv[i];
        if (arg=="--events-fd" && i+1<argc) eventFd=std::stoi(argv[++i]);
        else if (arg=="-c" && i+1<argc) { source=argv[++i]; command=true; }
        else { std::cerr<<"Usage: chronos-shell [-c COMMAND]\n"; return 2; }
    }
    chronos::terminal::Shell shell(eventFd);
    const int result=command?shell.execute(source):shell.run();
    shell.shutdown();
    return result;
} catch (const std::exception& error) { std::cerr<<"ChronOS: "<<error.what()<<'\n'; return 2; }
