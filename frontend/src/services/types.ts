import type { TerminalObservation } from './terminal'

export type Algorithm = 'FCFS' | 'SJF' | 'SRTF' | 'RR' | 'PRIORITY' | 'PPRIORITY' | 'MLFQ'
export const algorithms: Record<Algorithm, string> = {
  FCFS: 'First Come, First Served',
  SJF: 'Shortest Job First',
  SRTF: 'Shortest Remaining Time First',
  RR: 'Round Robin',
  PRIORITY: 'Priority (non-preemptive)',
  PPRIORITY: 'Priority (preemptive)',
  MLFQ: 'Multilevel Feedback Queue',
}
export interface Policy { algorithm: Algorithm; quantum: number; overhead: number; cores: number; boost: number }
export type ProcessState = 'New' | 'Ready' | 'Running' | 'Blocked' | 'Suspended' | 'Terminated'
export interface ProcessDefinition {
  name: string; arrival: number; priority: number; memory: number; parent: number; bursts: number[]; references: number[]
}
export interface Transition { tick: number; from: ProcessState; to: ProcessState; reason: string }
export interface Process extends ProcessDefinition {
  pid: number; state: ProcessState; first: number; waiting: number; remaining: number; completion: number
  executed: number; level: number; wake: number; blocked: string; burstIndex: number; burstLeft: number
  queueOrder: number; history: Transition[]
}
export interface Lane { pid: number; slice: number; switch: number; busy: number; overhead: number; switches: number }
export interface Segment { core: number; kind: 'process' | 'idle' | 'switch'; pid: number; start: number; end: number }
export interface Event { tick: number; type: string; message: string; details: Record<string, unknown>; index: number }
export interface MemoryBlock { start: number; size: number; used: number; pid: number }
export interface Memory { total: number; mode: 'fixed' | 'variable'; strategy: string; partition: number; blocks: MemoryBlock[] }
export interface MemoryMetrics { free: number; largest: number; external: number; internal: number; allocated: number }
export interface Address { address: number; page: number; offset: number; frame: number; physical: number; hit: boolean; evicted: number; owner?: number; evictedOwner?: number }
export interface Paging {
  strategy: 'fifo' | 'lru' | 'optimal'; pageSize: number; count: number; frames: number[]; owners: number[]; references: number[]
  cursor: number; hits: number; faults: number; last: Address | null; trace: Address[]
}
export interface ResourceType { name: string; capacity: number }
export interface Resources { types: ResourceType[]; banker: boolean; last: string }
export interface ResourceRow { pid: number; max: number[]; allocation: number[]; need: number[]; pending: number[] }
export interface ResourceReport {
  available: number[]; safe: boolean; sequence: number[]; deadlocked: number[]; cycle: number[]; matrix: ResourceRow[]
  singleInstance: boolean; used: number; total: number
}
export interface Thread { id: number; phase: number; wait: number; state: string; operations: number }
export interface SyncEvent { tick: number; thread: number; state: string; message: string }
export interface Sync {
  model: 'buffer' | 'philosophers' | 'readers' | 'critical'; policy: string; capacity: number
  threads: Thread[]; tick: number; items: number; forks: number[]; violations: number; deadlock: boolean
  produced: number; consumed: number; inside: number; readers: number; owner: number; value: number; writes: number; starvation: number; log: SyncEvent[]
}
export interface Metrics {
  time: number; completed: number; waiting: number; turnaround: number; response: number; utilization: number; throughput: number
  switches: number; cores: { utilization: number; busy: number; overhead: number; switches: number }[]
  memory: MemoryMetrics; faults: number; hitRate: number; faultRate: number; resourceUtilization: number; deadlocks: number
  processes: {pid: number; name: string; waiting: number; turnaround: number; response: number; completion: number}[]
}
export interface Branch { id: number; parent: number; name: string; origin: number; forkTime: number; head: number; time: number }
export interface Checkpoint { name: string; branch: number; index: number; time: number }
export interface Snapshot {
  time: number; policy: Policy; processes: Process[]; cores: Lane[]; segments: Segment[]
  memory: Memory; paging: Paging; runtimePaging: Paging; resources: Resources; sync: Sync
  terminalObservation?:TerminalObservation
}
export interface Workspace {
  name: string; state: Snapshot; metrics: Metrics; resourceReport: ResourceReport; ready: number[]
  blocked: { pid: number; reason: string; until: number }[]; events: Event[]; branches: Branch[]; checkpoints: Checkpoint[]
  active: number; index: number; head: number; revisions: number[]; endTime: number; timeline: Segment[]
  finished: boolean; playing: boolean; speed: number; experiment: number; playbackError: string
}
export interface SavedExperiment { id: number; name: string; updated: string; bytes: number }
export interface ComparisonRow { name: string; algorithm?: Algorithm; forkTime?: number; finished?: boolean; processCount?: number; metrics: Partial<Metrics> & Record<string, unknown> }
export interface Comparison { kind: string; rows: ComparisonRow[] }
export interface LiveProcess { pid: number; parent: number; name: string; state: string; threads: number; rss: number | null; cpu: number | null }
export type MonitorReading =
  | { supported: false; environment: string; reason: string }
  | { supported: true; environment: string; kernel: string; uptime: number | null; cpu: number | null
      cores: { name: string; usage: number | null }[]; memory: { total: number | null; available: number | null; swapTotal: number | null; swapFree: number | null }
      processes: LiveProcess[] }
export interface ThreadDemo { workers: number; produced: number; consumed: number; checksum: number; peak: number; capacity: number }
