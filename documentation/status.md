# Development status

- [x] Local CMake build, bundled React frontend, and loopback HTTP server
- [x] Deterministic ticks, PCB state, workload creation and editing, and preset loading
- [x] Seven CPU scheduling policies, multicore Gantt lanes, queues, and scheduler metrics
- [x] Contiguous allocation, fragmentation, page frames, and virtual-address translation
- [x] Resource matrices, cycle and multiple-instance detection, Banker's avoidance, and recovery
- [x] Controlled synchronization models and a real C++ bounded-queue demonstration
- [x] Full-snapshot replay, checkpoints, branch ancestry, and branch comparisons
- [x] Read-only genuine Linux/WSL monitoring and the process tree
- [x] Authenticated Linux PTY sessions, custom shell, terminal inspection, and simulation workload import
- [x] SQLite experiment management, configuration import, results export, and printing
- [x] C++ tests and browser workflow tests under `tests/` and `frontend/tests/`

## Implementation boundaries

- The initial release is a local web app. Desktop packaging through Tauri remains optional follow-up work.
- The workspace is shared by tabs connected to one server. Each experiment allows 40 processes, 8 cores, 32 branches, 64 checkpoints, and a 96 MiB full-snapshot budget. The simulation clock caps at 6,000 ticks. Full snapshots favor restoration simplicity over storage efficiency.
- CPU work occurs over virtual intervals. Memory and synchronization operations create revisions at the selected virtual tick. Synchronization has its own turn counter.
- The live monitor is read-only. A non-Linux server reports monitoring unavailable. Native Linux builds use the same procfs reader as WSL, while the end-to-end live test is exercised on WSL here.
- Saved experiments carry exact snapshots. JSON import starts a fresh run from compatible configuration; use SQLite experiment reopening to restore exact history.
