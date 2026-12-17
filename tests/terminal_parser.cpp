#include <catch2/catch_test_macros.hpp>
#include "terminal/parser.hpp"

using namespace chronos::terminal;

TEST_CASE("Terminal parser keeps quoted operators and separates actual descriptors","[terminal]") {
    const auto command=parse("printf '%s' 'a | b' \"$SIZE\" | grep b >> out 2> errors &",
        [](std::string_view key){return key=="SIZE"?"two words":"";});
    REQUIRE(command.size()==1);
    CHECK(command.front().background);
    REQUIRE(command.front().stages.size()==2);
    const auto& source=command.front().stages[0];
    CHECK(source.words[2].value=="a | b");
    CHECK(source.words[3].value=="two words");
    CHECK(displayWords(source)[3]=="\"$SIZE\"");
    const auto& redirects=command.front().stages[1].redirects;
    REQUIRE(redirects.size()==2);
    CHECK(redirects[0].fd==1);
    CHECK(redirects[0].access==Access::append);
    CHECK(redirects[1].fd==2);
    CHECK(redirects[1].path.value=="errors");
}
TEST_CASE("Terminal parser rejects incomplete commands and redacts environment values","[terminal]") {
    const auto empty=[](std::string_view){return std::string{};};
    CHECK_THROWS(parse("ls |",empty));
    CHECK_THROWS(parse("cat <",empty));
    CHECK_THROWS(parse("printf 'unfinished",empty));
    CHECK_THROWS(parse("pwd && pwd",empty));
    CHECK_THROWS(parse("echo $(pwd)",empty));
    const auto commands=parse("export SECRET='test-credential'; pwd # comment",empty);
    REQUIRE(commands.size()==2);
    CHECK(display(commands[0])=="export [redacted]");
    CHECK(display(commands[1])=="pwd");
}
