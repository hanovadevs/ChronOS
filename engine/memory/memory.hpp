#pragma once
#include "core/common.hpp"
namespace chronos::memory {
Json setup(const Json& input);
bool allocate(Json& state, int pid, int size);
bool release(Json& state, int pid);
Json stats(const Json& state);
Json paging(const Json& input);
bool reference(Json& state, int address, int owner = 0);
void unmap(Json& state, int owner);
}
