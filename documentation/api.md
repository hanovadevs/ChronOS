# HTTP API

The server listens on loopback by default and returns JSON, except the CSV export and frontend assets. Mutating calls accept `application/json`. Invalid payload shapes return HTTP 400 or 422 and an `error` object with `code` and `message`. Unknown paths return HTTP 404. Simulation mutations are serialized with the background playback worker.

| Method and path | Input or response |
| --- | --- |
| GET `/api/state` | Selected snapshot, metrics, resource report, queues, events, playback state, and history index |
| POST `/api/simulation/init` | `preset` or `configuration`, plus optional `name` |
| POST `/api/simulation/step` | Optional `count` from 1 to 500. Pauses, then advances recorded or new revisions |
| POST `/api/simulation/playback` | `playing` and optional `speed` from 1 to 20 ticks per second |
| POST `/api/simulation/reset` | Empty object. Rebuilds the active root configuration |
| POST `/api/action` | `action`, optional `pid`, and action-specific `values` |
| POST `/api/replay/seek` | Optional `branch` and either `index` or `time` |
| POST `/api/replay/snapshot` | Required `index` and optional `branch`. Inspects the revision without moving the replay cursor |
| POST `/api/replay/fork` | `name` and optional `changes` |
| POST `/api/replay/checkpoint` | `name` at the selected revision |
| POST `/api/analytics` | `kind` of `scheduling`, `memory`, `paging`, `synchronization`, `branches`, or `saved`. For `saved`, also send `ids` |
| GET `/api/live` | Linux environment, sample-derived CPU ratios, per-core values, memory, uptime, and visible processes |
| POST `/api/sync/thread-demo` | Optional `workers` from 2 to 12. Returns measured queue results |
| GET `/api/experiments` | Saved experiment names, IDs, sizes, and update times |
| POST `/api/experiments/save` | `name`, optionally `copy: true` to save a separate entry |
| POST `/api/experiments/open` | `id` |
| POST `/api/experiments/rename` | `id` and `name` |
| POST `/api/experiments/duplicate` | `id` and `name` |
| POST `/api/experiments/delete` | `id` and `confirmed: true` |
| GET `/api/export/json` | Portable configuration, selected revision results, branch comparisons, and complete event history |
| GET `/api/export/csv` | Per-process timings for the selected revision. A value of `-1` is unavailable |

Simulated actions carry a snapshot in their success response. Use the following action names with `POST /api/action`.

| Actions | Values |
| --- | --- |
| `process.add`, `process.edit` | Process definition fields. Edits require `pid`. After admission, only name and priority can change |
| `process.suspend`, `process.resume`, `process.terminate`, `process.delete` | Top-level `pid`. Delete applies to unadmitted processes |
| `policy` | `algorithm`, `quantum`, `overhead`, `cores`, `boost`. Partial updates are accepted |
| `memory.configure` | `total`, `mode`, `partition`, `strategy` |
| `memory.strategy` | `strategy` of `first`, `best`, or `worst` |
| `memory.allocate`, `memory.release` | Standalone `owner` ID and, for allocation, `size` in KiB |
| `paging.configure`, `paging.reference` | Configure using `strategy`, `count`, `pageSize`, and `references`. Reference advances the existing string |
| `resource.add`, `resource.banker` | `name` and `capacity` for a type, or `enabled` for avoidance |
| `resource.claim`, `resource.request`, `resource.release` | Top-level `pid` and a `values` vector in resource-type order |
| `sync.configure`, `sync.step` | Configure `model`, `policy`, `threads`, and `capacity`. Step advances one turn |

Configuration example:

```json
{
  "schema": 1,
  "name": "I/O and preemption",
  "configuration": {
    "policy": { "algorithm": "SRTF", "quantum": 3, "overhead": 1, "cores": 1 },
    "processes": [
      { "name": "Compiler", "arrival": 0, "bursts": [5, 3, 2], "priority": 4, "memory": 160 },
      { "name": "Input service", "arrival": 2, "bursts": [2], "priority": 0, "memory": 32, "references": [0, 320] }
    ]
  }
}
```

Pass the object under `configuration` to the initialization endpoint. The frontend import accepts the whole example or its inner object. Fork changes can include `policy`, `memoryStrategy`, `banker`, `syncPolicy`, `process: {pid, values}`, and a `resourceDecision` action.
