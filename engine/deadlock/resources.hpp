#pragma once
#include "core/common.hpp"
namespace chronos::resources {
Json setup(const Json& input);
void add(Json& state, const Json& input);
void claim(Json& state, int pid, const Json& input);
std::string request(Json& state, int pid, const Json& input);
void release(Json& state, int pid, const Json& input);
void remove(Json& state, int pid);
std::vector<int> resolve(Json& state);
Json inspect(const Json& state);
}
