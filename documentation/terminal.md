# Systems Terminal

ChronOS combines a deterministic Simulation Studio with a real Linux Systems Terminal. The terminal runs as the user who started ChronOS and begins in the server's working directory. Use Linux or Ubuntu under WSL, and install the Readline development package when building.

## Unlock and use the workspace

1. Start `./build/chronos-server` as your normal Linux user.
2. Read the local key with `cat ~/.local/state/chronos/terminal-8787.key`. The filename uses the server port.
3. Open **System → Systems Terminal**, enter the key, and start a session.
4. Run `printf 'two\none\n' | sort`, then select the command in **Command history**. Open **Processes** to see the recorded parent, PID, process group, exit code, and `wait4` counters.
5. Select **Create simulation workload** to configure CPU and I/O bursts, arrival times, priorities, and memory for each observed stage.

Use the console toolbar to split by columns or rows, search output, paste, copy, rename a tab, or enter fullscreen. **Ctrl+backtick** opens the terminal dock from a simulation page. Terminal settings control font size, scrollback, and optional history retention. Native Bash opens an independent PTY and uses the same tab controls. Its commands do not produce the custom shell's inspection events.

## ChronOS shell syntax

| Feature | Example |
| --- | --- |
| Quoting and escaping | `printf '%s\n' 'a value with spaces'` |
| Variable lookup | `export SAMPLE=42; printf '%s\n' "$SAMPLE"` |
| Last exit status | `echo $?` |
| Pipelines | `ls -1 \| sort` |
| Input and output | `sort < input.txt > sorted.txt` |
| Append and stderr | `printf '%s\n' next >> notes.txt; ls missing 2> errors.txt` |
| Background execution | `sleep 20 &` |
| Job control | `jobs`, `fg %1`, `bg %1`, Ctrl+Z, Ctrl+C |
| Alias with arguments | `alias listing='ls -1'` |
| Script from file | `source example.chronos` |
| Standalone command | `./build/chronos-shell -c 'printf ok'` |

Built-ins also include `cd`, `pwd`, `exit`, `history`, `unset`, and `help`. The initial command word completes built-ins, aliases, and executable names on PATH. Argument completion uses Readline's filename completion. Scripts support newline- and semicolon-separated commands, with statements stopping on explicit `exit`. Variable expansion preserves arguments without Bash-style field splitting. Native Bash is available for Bash features such as glob expansion, conditional syntax, substitution, functions, and here-documents. In the ChronOS shell, redirection works on standard input, output, and error; job control is provided for pipelines launched by the interactive parent shell.

## Observation and simulation

The shell creates each pipeline's processes, pipes, and redirections and sends bounded structured events over a private close-on-exec descriptor. Execution summaries include shell-observed creation and completion times, exit status, parent shell, group, and each stage's standard descriptors. External stages also include resource counters from `wait4` when they finish. A separate **Linux /proc sample** shows current descriptors, state, thread count, and RSS when they remain available to this user. A process that finishes before sampling cannot provide current descriptors.

The workload importer copies stage order, observed IDs, available timestamps, and surviving pipeline connections as provenance. Initial CPU and memory settings use measured values where available, rounded or bounded for the simulator, and editable defaults elsewhere. Process priorities and any additional I/O bursts are user-supplied experiment settings. The pipeline shown with the imported workload describes observed topology. Simulation timing and scheduler policy are independent experiment parameters.

## Local access, retention, and limits

- The server listens on IPv4 loopback and validates request origins. A random per-server bearer key lives in a user-only file on the Linux host. The browser holds it in session storage and sends it in request headers. Streams attach to an existing authenticated PTY session.
- Private is the default. Terminal output and searchable command observations are kept in bounded memory, with up to 6 sessions per server. The session's retained output buffer is 512 KiB; browser scrollback has its own limit.
- Optional archive storage uses SQLite. On-disk command records retain program names, argument counts, redirection class, timings, and resource measurements. Argument values and file paths are removed before persistence. Snippets contain the text you explicitly choose to save.
- **Save this workload as a new experiment** links archived command metadata to the saved experiment. Live observations from an unarchived session can be converted and saved without retaining that command in the terminal history.
- A tab close cleans up the shell and attached job groups. Programs that explicitly daemonize outside the PTY session are outside the attached job list. Native profile telemetry is limited to PTY output and session state.
- Real commands inherit the local user's permissions, including files accessible from WSL. Use the simulated environment to explore replay and branching.

## Verification

Start a dedicated test instance so integration tests do not replace the active simulation or terminal sessions.

```bash
./build/chronos-server --port 8791 --db build/terminal-verification.sqlite3
python3 tests/terminal_integration.py 8791
ctest --test-dir build --output-on-failure
```

The PTY integration test checks authorization, quoting, real file redirection, pipelines, independently changing directories, shell metadata, native Bash, interactive input, resizing, stop/resume/interrupt, cleanup, archive privacy, and workload conversion.

For the browser suite, set `CHRONOS_TEST_URL=http://127.0.0.1:8791` and `CHRONOS_TERMINAL_KEY` to the contents of the corresponding local key file before running `npm --prefix frontend test` or `npm.cmd --prefix frontend test` on Windows. Terminal browser coverage is enabled when the key variable is set.
