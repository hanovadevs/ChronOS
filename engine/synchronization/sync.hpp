#pragma once
#include "core/common.hpp"
namespace chronos::sync {
Json setup(const Json& input);
bool step(Json& state);
void policy(Json& state, const std::string& name);
Json demonstrate(int count);
}
