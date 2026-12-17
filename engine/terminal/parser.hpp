#pragma once
#include <functional>
#include <string>
#include <string_view>
#include <vector>

namespace chronos::terminal {
struct Word { std::string value, spelling; };
enum class Access { read, truncate, append };
struct Redirect { int fd; Access access; Word path; };
struct Stage { std::vector<Word> words; std::vector<Redirect> redirects; };
struct Command { std::vector<Stage> stages; bool background = false; };
using Lookup = std::function<std::string(std::string_view)>;
std::vector<Command> parse(std::string_view line,const Lookup& variables);
std::vector<std::string> displayWords(const Stage& stage);
std::string display(const Command& command);
}
