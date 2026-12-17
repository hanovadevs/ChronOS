# Engine and workspace architecture

## Data flow

The React application communicates through `frontend/src/services/api.ts`. It renders server-owned PCB state, measured counters, execution intervals, and statistics. The HTTP server serializes access to the active workspace, and a C++ worker schedules playback ticks. Playback delay controls how often the worker calls the engine. A simulation call itself advances virtual time without depending on wall time.

| Component | Responsibility |
| --- | --- |
| `engine/core` | Workload admission, PCB lifecycle, ready and blocked transitions, discrete clock, CPU dispatch, and metrics |
| `engine/scheduling` | Policy parameters, ready ordering, preemption comparisons, and slices |
| `engine/memory` | Physical partitions, allocation fit, page frames, and address translation |
| `engine/deadlock` | Resource vectors, graph dependencies, safety and detection passes, and queued requests |
| `engine/synchronization` | Controlled interleavings plus a real bounded-queue demo |
| `engine/replay` | Full snapshot storage, revision navigation, ancestry, checkpoints, and benchmark runs |
| `engine/linux` | Read-only procfs collection independently of replay |
| `engine/persistence` | Parameterized SQLite statements and versioned history |
| `engine/api` | Local HTTP transport, playback coordination, validation, and export |

## Scheduling and the virtual clock

A tick at time `t` executes an interval `[t,t+1)`. The engine first admits eligible processes if a partition fits, resolves due I/O, and applies MLFQ boosts and exhausted quanta. It then evaluates preemption, dispatches cores, charges ready-queue waiting for the interval, and performs one CPU unit per executing core. Completions, I/O blocking, and resource releases occur at the ending boundary. An I/O completion recorded as due at `t` is eligible before the dispatch that starts at `t`.

- **FCFS** runs ready processes in enqueue order.
- **SJF** chooses the shortest current CPU burst. **SRTF** compares the remaining burst and preempts only for strictly shorter work.
- **Round Robin** appends arrivals and I/O returns before processes whose slice expired at the same boundary. Expired slices are appended in core order. A process that is immediately selected again starts a fresh slice without a context switch.
- **Priority** uses smaller values for higher priority. The preemptive policy switches only for strictly higher priority.
- **MLFQ** has three levels with slices of one, two, and four times the base quantum. New processes enter level zero. Full slices demote, higher-level ready work can preempt while preserving the unused slice, and periodic boosts reset all levels and slices.
- Scored policy ties use arrival time followed by PID. FIFO policies use the recorded queue order. A dispatch between distinct processes on the same core counts as a switch. Initial dispatch is free. An idle interval does not erase the previous assignment.

A PCB records arrival, first dispatch, ready-queue ticks, CPU work, burst position, memory, parent, blocking reason and due time, level, and state transition history. The engine only charges waiting while a process is Ready. Response is first dispatch minus arrival. Normal turnaround is completion minus arrival. Throughput divides normal completions by elapsed virtual ticks. CPU utilization divides the number of work intervals by available core intervals. Idle and switch overhead are visible in the Gantt view.

## Memory

Fixed partitions allocate an entire partition and report the unused portion as internal fragmentation. Variable partitions split at the consumed boundary and coalesce adjacent free blocks on release. Fit strategies scan address-ordered blocks and break equal-size ties at the lower address. External fragmentation reports total free space minus the largest free block in variable mode.

The paging model divides a byte address by page size to obtain its page and uses the remainder as the offset. The resulting physical address is frame index times page size plus offset. FIFO uses insertion order, LRU uses most recent access, and Optimal replaces the page with the farthest next reference in a known standalone sequence. Process-integrated paging shares frames across independent process address spaces and releases their frames on termination. In this mode, FIFO and LRU work with the observed reference order. If the standalone policy is Optimal, the integrated pool uses LRU. Page faults update mappings and counters without adding simulated page-in latency.

## Deadlocks and synchronization

For each resource type, total capacity equals available instances plus allocations. Maximum claims bound requests. Need is maximum minus allocation. Banker's safety check tentatively grants a request and repeatedly finds a process whose remaining maximum claim can be supplied. An unsuccessful search means its proposed state is unsafe. Actual deadlock detection instead reduces outstanding requests, starting with processes holding resources. Single-instance cycle detection identifies participants in cycles in the wait-for graph. Pending requests are retried after releases and simulated recovery.

The synchronization workspace advances one deterministic thread turn at a time. A bounded buffer tracks empty and filled capacity. Dining philosophers contrast a global fork order with circular waits. Readers–writers models apply shared or exclusive access with reader and writer preference. The critical-section model splits read and write across turns to demonstrate lost updates, and can use a mutex or counting semaphore. A waiting streak reports consecutive blocked turns for an individual thread. The real C++ demo uses a bounded producer/consumer queue guarded by a mutex and condition variable. Its result derives from joined worker threads.

## Replay and SQLite

Each successful tick or state-changing action appends a full CBOR snapshot of the workspace and its structured events. A revision is a position in one branch’s history. Several revisions may share a tick. Tick navigation opens the last revision at the requested time, while revision navigation opens the exact recorded state. Playing from a past revision consumes recorded snapshots before advancing the engine at the head.

A new branch borrows its parent’s prefix through the selected revision. Its first independent snapshot applies the alternative configuration. Changing scheduling policy clears policy-local queues and slices while keeping the already recorded CPU work and metrics. Checkpoints store a branch ID and a revision. Selections and branch changes never query or modify the live Linux host.

SQLite schema version 1 uses an `experiments` table with an integer ID, display name, complete CBOR history, and UTC update timestamp. A saved history includes root configuration, branch ancestry, all frames, checkpoints, and active selection. The results JSON carries a portable configuration for a fresh run. SQLite retains exact replay state.

## Linux monitoring

The monitor samples `/proc/stat` and calculates CPU use from deltas between total and idle counters. It accounts for I/O wait as idle and avoids counting guest columns again. System memory comes from `/proc/meminfo` and uptime from `/proc/uptime`. The process reader gets CPU ticks, parent PID, state, and thread count from `/proc/[pid]/stat`, plus RSS when present in `/proc/[pid]/status`. PID plus process start time distinguishes recycled PIDs. Process CPU usage is expressed relative to one logical core and can exceed 100% for multithreaded processes. Missing and first-sample counters are represented as unavailable.
