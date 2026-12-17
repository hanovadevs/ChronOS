import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Execute } from '../services/api'
import type { Workspace } from '../services/types'

const historySignature = (workspace:Workspace) => JSON.stringify([workspace.branches.map(branch=>[branch.id,branch.head]),workspace.checkpoints])
const savedKey = (experiment:number) => `chronos.saved-history.${experiment}`

export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [baseline,setBaseline] = useState<{experiment:number;signature:string}>()
  const request = useRef(0)
  const operations = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const refresh = useCallback(async () => {
    if (operations.current > 0) return
    const token = ++request.current
    try {
      const result = await api.state()
      if (token === request.current) {
        setWorkspace(result); setError(result.playbackError)
        if(result.experiment){
          const key=savedKey(result.experiment)
          const signature=sessionStorage.getItem(key)??historySignature(result)
          sessionStorage.setItem(key,signature)
          setBaseline(previous=>previous?.experiment===result.experiment?previous:{experiment:result.experiment,signature})
        }
      }
    } catch (reason) {
      if (token === request.current) setError(reason instanceof Error ? reason.message : 'Cannot contact ChronOS')
    }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (!workspace?.playing) return
    const id = window.setInterval(() => { void refresh() }, 175)
    return () => window.clearInterval(id)
  }, [refresh, workspace?.playing])
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(id)
  }, [notice])
  const execute: Execute = useCallback(async (operation, success, persisted) => {
    const token = ++request.current
    operations.current++
    setBusy(true)
    const pending = queue.current.then(operation)
    queue.current = pending.catch(() => undefined)
    try {
      const result = await pending
      if(persisted){
        const signature=historySignature(result)
        sessionStorage.setItem(savedKey(result.experiment),signature)
        setBaseline({experiment:result.experiment,signature})
      }
      if (token === request.current) { setWorkspace(result); setError(result.playbackError); if (success) setNotice(success) }
      return true
    } catch (reason) {
      if (token === request.current) setError(reason instanceof Error ? reason.message : 'The operation failed')
      return false
    } finally {
      operations.current--
      if (operations.current === 0) setBusy(false)
    }
  }, [])
  const dirty = Boolean(workspace && (workspace.experiment ? baseline?.experiment!==workspace.experiment || baseline.signature!==historySignature(workspace) : workspace.head>0 || workspace.branches.length>1 || workspace.checkpoints.length>0))
  return {workspace, dirty, error, notice, busy, execute, refresh, dismiss: () => setError('')}
}
export function usePreference<T extends string>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => (localStorage.getItem('chronos.' + key) as T) || fallback)
  useEffect(() => { localStorage.setItem('chronos.' + key, value) }, [key, value])
  return [value, setValue] as const
}
