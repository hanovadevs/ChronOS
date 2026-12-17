import type { Comparison, MonitorReading, SavedExperiment, ThreadDemo, Workspace } from './types'

async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api' + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error?.message || `ChronOS server returned HTTP ${response.status}`)
  return data as T
}
export const api = {
  state: () => call<Workspace>('/state'),
  action: (action: string, values?: unknown, pid?: number) => call<Workspace>('/action', { action, values, pid }),
  init: (data: object) => call<Workspace>('/simulation/init', data),
  step: (count = 1) => call<Workspace>('/simulation/step', { count }),
  play: (playing: boolean, speed?: number) => call<Workspace>('/simulation/playback', { playing, speed }),
  reset: () => call<Workspace>('/simulation/reset', {}),
  seek: (data: { index?: number; time?: number; branch?: number }) => call<Workspace>('/replay/seek', data),
  snapshot: (branch: number, index: number) => call<Pick<Workspace,'state'|'metrics'>>('/replay/snapshot', { branch, index }),
  fork: (data: object) => call<Workspace>('/replay/fork', data),
  checkpoint: (name: string) => call<Workspace>('/replay/checkpoint', { name }),
  analysis: (kind: string, ids?: number[]) => call<Comparison>('/analytics', { kind, ids }),
  live: () => call<MonitorReading>('/live'),
  demo: (workers: number) => call<ThreadDemo>('/sync/thread-demo', { workers }),
  experiments: () => call<SavedExperiment[]>('/experiments'),
  save: (name: string, copy = false) => call<Workspace>('/experiments/save', { name, copy }),
  open: (id: number) => call<Workspace>('/experiments/open', { id }),
  rename: (id: number, name: string) => call<Workspace>('/experiments/rename', { id, name }),
  duplicate: (id: number, name: string) => call<{ id: number }>('/experiments/duplicate', { id, name }),
  remove: (id: number) => call<Workspace>('/experiments/delete', { id, confirmed: true }),
}
export type Execute = (operation: () => Promise<Workspace>, success?: string, persisted?: boolean) => Promise<boolean>
