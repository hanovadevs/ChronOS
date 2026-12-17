# ChronOS

ChronOS is a local operating systems laboratory. Its C++20 engine runs deterministic experiments and records complete snapshots. The React workspace visualizes the results and lets you rewind, branch, compare, and save them. A separate read-only monitor shows counters from the Linux instance running the server.

## Launch on this Windows workspace

From PowerShell in the project root, run:

```powershell
wsl.exe -d Ubuntu --cd "$PWD" -- ./build/chronos-server
```

Open [ChronOS](http://127.0.0.1:8787). The server starts with a paused mixed workload and a recorded timeline. Use **Experiments** to load another preset or a blank workload. Keep the terminal open while you use the application.

Press **Ctrl+K** or **⌘K** to search pages, simulation actions, branches, and saved experiments. The upper toolbar switches experiments, branches, and operating modes. The left rail opens workspace sections, and the adjacent navigation can collapse to leave more room for diagrams.

### Rebuild on Windows and WSL

Use Ubuntu under WSL 2 for the C++ build and Node.js 22.12+ on Windows for the frontend. Install C++ prerequisites inside Ubuntu once:

```bash
sudo apt update
sudo apt install build-essential cmake ninja-build libsqlite3-dev libreadline-dev
```

From PowerShell at the repository root:

```powershell
wsl.exe -d Ubuntu --cd "$PWD" -- cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
wsl.exe -d Ubuntu --cd "$PWD" -- cmake --build build --parallel 4
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
wsl.exe -d Ubuntu --cd "$PWD" -- ./build/chronos-server
```

### Build and launch on Linux

Install the same build tools, SQLite development package, and Node.js 22.12+. From the project root:

```bash
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel 4
npm --prefix frontend ci
npm --prefix frontend run build
./build/chronos-server
```

Dependency installation needs internet access on the first build. The built app and bundled fonts run offline. The server binds to `127.0.0.1` and serves `frontend/dist`. Override the port, database path, or bundle path with `--port`, `--db`, or `--assets`.

## Systems Terminal

Open [Systems Terminal](http://127.0.0.1:8787/#terminal). In the Ubuntu or Linux terminal that runs ChronOS, read the local key with `cat ~/.local/state/chronos/terminal-8787.key`. Paste it into **Unlock terminal**, then select **New session**. A custom port uses the corresponding number in the key filename. For a compact dock inside Simulation Studio, press **Ctrl+`** or search **Open terminal dock** in the command palette.

Try `printf 'two\none\n' | sort`, then select the recorded command. The inspector shows the actual processes, descriptor wiring, statuses, and resource counters collected by the shell. **Create simulation workload** copies the observed provenance into an editable scheduling experiment. See the [Systems Terminal guide](documentation/terminal.md) for shell syntax, history settings, and verification.

## Try these experiments

| Experiment | Workflow |
| --- | --- |
| Scheduling and replay | Load **Textbook scheduling**. Run several ticks, rewind to tick 3, and create a branch with a different scheduler. Run both histories and compare their branch heads in **Analytics**. |
| Custom workload | Load **Blank workload**. Create a process with bursts `5, 3, 2` for five CPU ticks, three I/O ticks, and two more CPU ticks. Configure one or more cores and inspect its PCB and timeline. |
| Physical memory | Load **Contiguous allocation**. Step the scheduler and inspect free and allocated regions. From a blank workload, allocate and free standalone blocks to see split and coalescing behavior without CPU activity. |
| Paging | Load **Page replacement**, then step the 13-address sequence. Compare FIFO, LRU, and Optimal. Switch to **Workload processes** to inspect a custom workload with configured virtual addresses. |
| Circular wait | Load the **Circular wait** preset. Inspect the requested and assigned edges, then use **Recover** to terminate one simulated participant. The released lock lets the other participant run. Fork before the second allocation and enable Banker's avoidance to see the difference. |
| Synchronization | Load **Dining philosophers** and step five turns. Compare ordered and unordered fork acquisition. For a lost-update example, configure the critical-section model with the unsynchronized policy. |
| Live monitoring | Open **Live System**. Wait for two samples to measure CPU use, then switch between the process table and tree. On WSL, this view shows Linux-side processes and memory. |
| Persistence | Save an experiment after adding a checkpoint and a branch. Reopen it from **Experiments**, then export its JSON or process CSV. |

## Development and testing

```bash
ctest --test-dir build --output-on-failure
./build/chronos-server --port 8788 --db build/browser-tests.sqlite3
```

In a second terminal, run `npm --prefix frontend test`. On Windows use `npm.cmd`. Browser tests drive the workspace and replace the running simulation, so give them a dedicated server and database. Set `CHRONOS_TEST_URL` to use a different test port. Tests use the installed Chrome channel by default. For Playwright-managed Chromium, install it with `npx playwright install chromium` from `frontend` and set `CHRONOS_BROWSER=chromium`.

For frontend development, run `npm --prefix frontend run dev` with the backend running. Vite proxies `/api` to port 8787. Set `CHRONOS_API` for a custom backend port. The development frontend is on [port 5173](http://127.0.0.1:5173).

- [Architecture and algorithm notes](documentation/architecture.md)
- [Local HTTP API](documentation/api.md)
- [Development checklist and limitations](documentation/status.md)

## Troubleshooting

- **The server reports port 8787 is in use.** Stop the earlier instance, or start another instance with `--port 8788`.
- **The server returns “frontend is not built.”** Build the Vite bundle, then restart the server from the repository root or set `--assets` explicitly.
- **WSL is running but the Windows browser cannot connect.** Check the server output and confirm that Ubuntu is using WSL 2 and local port forwarding. Test `curl http://127.0.0.1:8787/api/state` inside Ubuntu.
- **CPU percentages are unavailable on the first live sample.** Wait one refresh interval. CPU use is calculated from counter differences. Process readers can also lack permission or lose access when a PID exits.
- **The simulation is paused on an earlier revision.** Step forward to replay recorded work, return to the branch head, or create a branch to apply changes at the selected revision.
