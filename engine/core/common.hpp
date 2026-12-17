#pragma once
#include <algorithm>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>
#include <nlohmann/json.hpp>

namespace chronos {
using Json = nlohmann::json;
using Events = Json;
inline Json array() { return Json::array(); }
inline void require(bool valid, const std::string& message) {
    if (!valid) throw std::invalid_argument(message);
}
inline int integer(const Json& obj, const std::string& key, int fallback, int low, int high) {
    if (!obj.contains(key)) return fallback;
    const auto& value = obj.at(key);
    require(value.is_number_integer(), key + " must be an integer");
    if (value.is_number_unsigned()) {
        const auto result = value.get<std::uint64_t>();
        require(high >= 0 && result <= static_cast<std::uint64_t>(high)
            && (low <= 0 || result >= static_cast<std::uint64_t>(low)), key + " is out of range");
        return static_cast<int>(result);
    }
    const auto result = value.get<std::int64_t>();
    require(result >= low && result <= high, key + " is out of range");
    return static_cast<int>(result);
}
inline std::string label(const Json& obj, const std::string& key, const std::string& fallback, std::size_t size = 60) {
    const auto value = obj.value(key, fallback);
    require(!value.empty() && value.size() <= size, key + " length is invalid");
    return value;
}
inline std::string option(const Json& obj, const std::string& key, const std::string& fallback,
                          std::initializer_list<std::string> allowed) {
    const auto value = obj.value(key, fallback);
    require(std::find(allowed.begin(), allowed.end(), value) != allowed.end(), "Unknown " + key + ": " + value);
    return value;
}
inline std::vector<int> integers(const Json& input, int low, int high, std::size_t limit) {
    require(input.is_array() && input.size() <= limit, "Invalid list length");
    std::vector<int> result;
    for (const auto& item : input) result.push_back(integer(Json{{"value",item}}, "value",0,low,high));
    return result;
}
inline void emit(Events& events, int tick, const std::string& type, const std::string& message, Json details = Json::object()) {
    events.push_back({{"tick",tick},{"type",type},{"message",message},{"details",std::move(details)}});
}
}
