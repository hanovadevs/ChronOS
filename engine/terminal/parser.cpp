#include "terminal/parser.hpp"
#include <algorithm>
#include <cctype>
#include <stdexcept>

namespace chronos::terminal {
namespace {
enum class Kind { word, pipe, input, output, append, error, errorAppend, background, end };
struct Token { Kind kind; Word word; };
bool beginsOperator(char c) { return c=='|' || c=='<' || c=='>' || c=='&' || c==';' || c=='\n'; }
bool nameStart(char c) { return std::isalpha(static_cast<unsigned char>(c)) || c=='_'; }
bool nameChar(char c) { return nameStart(c) || std::isdigit(static_cast<unsigned char>(c)); }

std::vector<Token> tokenize(std::string_view line,const Lookup& variables) {
    if (line.size()>8192) throw std::invalid_argument("Command exceeds 8192 bytes");
    std::vector<Token> tokens;
    for (std::size_t i=0;i<line.size();) {
        if (line[i]==' ' || line[i]=='\t' || line[i]=='\r') { ++i; continue; }
        if (line[i]=='#') { while (i<line.size() && line[i]!='\n') ++i; continue; }
        const char c=line[i];
        const bool error=c=='2' && i+1<line.size() && line[i+1]=='>';
        if (beginsOperator(c) || error) {
            if (error) ++i;
            const char op=line[i++];
            Kind kind=Kind::end;
            if (op=='|') kind=Kind::pipe;
            if (op=='&') kind=Kind::background;
            if (op=='<') kind=Kind::input;
            if (op=='>') {
                const bool append=i<line.size() && line[i]=='>';
                if (append) ++i;
                kind=error ? (append?Kind::errorAppend:Kind::error) : (append?Kind::append:Kind::output);
            }
            if (i<line.size() && ((op=='|'&&line[i]=='|') || (op=='&'&&line[i]=='&') || (op=='<'&&line[i]=='<')))
                throw std::invalid_argument("This operator is outside the ChronOS shell syntax");
            tokens.push_back({kind,{}});
            continue;
        }
        const auto begin=i;
        std::string word;
        char quote=0;
        while (i<line.size()) {
            char ch=line[i];
            if (!quote && (beginsOperator(ch) || ch==' ' || ch=='\t' || ch=='\r')) break;
            ++i;
            if (!quote && (ch=='\'' || ch=='"')) { quote=ch; continue; }
            if (ch==quote) { quote=0; continue; }
            if (ch=='\\' && quote!='\'') {
                if (i==line.size()) throw std::invalid_argument("Trailing escape");
                const char next=line[i];
                if (quote=='"' && next!='$' && next!='"' && next!='\\' && next!='\n') word+=ch;
                if (next!='\n') word+=next;
                ++i; continue;
            }
            if (ch=='`' && quote!='\'') throw std::invalid_argument("Command substitution is outside the ChronOS shell syntax");
            if (ch=='$' && quote!='\'' && i<line.size()) {
                const auto start=i;
                if (line[i]=='(') throw std::invalid_argument("Command substitution is outside the ChronOS shell syntax");
                if (line[i]=='{') {
                    const auto closing=line.find('}',i+1);
                    if (closing==std::string_view::npos) throw std::invalid_argument("Unclosed variable expansion");
                    const auto name=line.substr(i+1,closing-i-1);
                    if (name.empty() || !nameStart(name.front()) || !std::all_of(name.begin(),name.end(),nameChar))
                        throw std::invalid_argument("Expected a variable name in braces");
                    word+=variables(name); i=closing+1; continue;
                }
                if (line[i]=='?' || line[i]=='$') ++i;
                else if (nameStart(line[i])) do { ++i; } while (i<line.size()&&nameChar(line[i]));
                if (start!=i) { word+=variables(line.substr(start,i-start)); continue; }
            }
            if (!quote && ch=='~' && begin+1==i && (i==line.size() || line[i]=='/' || beginsOperator(line[i]) || line[i]==' ')) {
                word+=variables("HOME"); continue;
            }
            word+=ch;
        }
        if (quote) throw std::invalid_argument("Unclosed quote");
        if (word.find('\0')!=std::string::npos || word.size()>65536) throw std::invalid_argument("Expanded argument is too long or invalid");
        tokens.push_back({Kind::word,{std::move(word),std::string(line.substr(begin,i-begin))}});
    }
    return tokens;
}
bool sensitive(std::string value) {
    std::transform(value.begin(),value.end(),value.begin(),[](unsigned char ch){return static_cast<char>(std::tolower(ch));});
    for (std::string_view term: {"password","passwd","passphrase","token","secret","credential","api_key","apikey","api-key","authorization","bearer","private_key","private-key","access-key","access_key"})
        if (value.find(term)!=std::string::npos) return true;
    if (const auto protocol=value.find("://"); protocol!=std::string::npos) {
        const auto authority=value.substr(protocol+3,value.find('/',protocol+3)-protocol-3);
        if (authority.find('@')!=std::string::npos) return true;
    }
    return false;
}
}
std::vector<Command> parse(std::string_view line,const Lookup& variables) {
    const auto tokens=tokenize(line,variables);
    std::vector<Command> commands;
    Command command;
    Stage stage;
    const auto addStage=[&] {
        if (stage.words.empty()) throw std::invalid_argument("Expected a command in the pipeline");
        if (stage.words.size()>128 || command.stages.size()>=16) throw std::invalid_argument("Pipeline or argument limit exceeded");
        command.stages.push_back(std::move(stage)); stage={};
    };
    for (std::size_t i=0;i<tokens.size();++i) {
        const auto& token=tokens[i];
        switch (token.kind) {
        case Kind::word: stage.words.push_back(token.word); break;
        case Kind::pipe: addStage(); break;
        case Kind::end:
        case Kind::background:
            if (stage.words.empty() && stage.redirects.empty() && command.stages.empty() && token.kind==Kind::end) break;
            addStage();
            command.background=token.kind==Kind::background;
            commands.push_back(std::move(command)); command={};
            break;
        default: {
            if (i+1==tokens.size() || tokens[i+1].kind!=Kind::word)
                throw std::invalid_argument("Expected a filename after the redirection operator");
            const int fd=token.kind==Kind::input?0:(token.kind==Kind::error||token.kind==Kind::errorAppend?2:1);
            const auto access=token.kind==Kind::input?Access::read:(token.kind==Kind::append||token.kind==Kind::errorAppend?Access::append:Access::truncate);
            stage.redirects.push_back({fd,access,tokens[++i].word});
            break;
        }
        }
    }
    if (!stage.words.empty() || !stage.redirects.empty() || !command.stages.empty()) {
        addStage(); commands.push_back(std::move(command));
    }
    return commands;
}
std::vector<std::string> displayWords(const Stage& stage) {
    std::vector<std::string> words;
    const auto& name=stage.words.front().value;
    const bool opaque=name=="export" || name=="alias" || sensitive(name);
    bool hideNext=false;
    for (std::size_t i=0;i<stage.words.size();++i) {
        const auto& raw=stage.words[i].spelling;
        const auto& value=stage.words[i].value;
        const bool setting=value.starts_with('-') && value.find('=')==std::string::npos;
        const bool flagged=setting && (sensitive(value)||value=="-p"||value=="-u"||value=="-H");
        if (i>0 && (opaque || hideNext || (!flagged&&sensitive(raw)))) words.emplace_back("[redacted]");
        else words.push_back(raw);
        hideNext=flagged;
    }
    return words;
}
std::string display(const Command& command) {
    std::string result;
    for (const auto& stage:command.stages) {
        if (!result.empty()) result+=" |";
        for (const auto& arg:displayWords(stage)) { if (!result.empty()) result+=' '; result+=arg; }
        for (const auto& redirect:stage.redirects) {
            result+=' ';
            if (redirect.fd==2) result+='2';
            result+=redirect.access==Access::read?"<":redirect.access==Access::truncate?">":">>";
            result+=' ';
            result+=sensitive(redirect.path.spelling)?"[redacted]":redirect.path.spelling;
        }
    }
    if (command.background) result+=" &";
    return result;
}
}
