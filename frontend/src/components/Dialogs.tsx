import { useState } from 'react'
import { Dialog, Field, list } from './ui'
import { api, type Execute } from '../services/api'
import { algorithms, type Policy, type Process, type Workspace } from '../services/types'

export function PolicyFields({ policy, lockCores = false }: {policy: Policy; lockCores?: boolean}) {
  const [algorithm,setAlgorithm]=useState(policy.algorithm)
  return <><Field label="Scheduling algorithm"><select name="algorithm" value={algorithm} onChange={event=>setAlgorithm(event.currentTarget.value as Policy['algorithm'])}>
    {Object.entries(algorithms).map(([key,value]) => <option key={key} value={key}>{value}</option>)}
  </select></Field><div className="form-grid">
    <Field label="Time quantum (ticks)"><input name="quantum" type="number" min="1" max="100" defaultValue={policy.quantum} required /></Field>
    <Field label="CPU cores" help={lockCores ? 'Core count is set at tick zero.' : undefined}><input name="cores" type="number" min="1" max="8" defaultValue={policy.cores} readOnly={lockCores} required /></Field>
  </div><details className="form-details" open={algorithm==='MLFQ'||policy.overhead>0}
    onInvalid={event=>{event.currentTarget.open=true}}>
    <summary>Advanced timing</summary><div className="form-grid">
      <Field label="Context switch cost"><input name="overhead" type="number" min="0" max="25" defaultValue={policy.overhead} required /></Field>
      <Field label="MLFQ boost interval"><input name="boost" type="number" min="1" max="1000" defaultValue={policy.boost} required /></Field>
    </div></details></>
}
const parsePolicy = (data: FormData) => ({
  algorithm: data.get('algorithm'), quantum: Number(data.get('quantum')), cores: Number(data.get('cores')),
  overhead: Number(data.get('overhead')), boost: Number(data.get('boost')),
})
export function PolicyDialog({ workspace, execute, close }: {workspace: Workspace; execute: Execute; close: () => void}) {
  return <Dialog title="Scheduler configuration" submitLabel="Apply settings" onClose={close}
    onSubmit={data => execute(() => api.action('policy',parsePolicy(data)),'Scheduler configured')}>
    <PolicyFields policy={workspace.state.policy} lockCores={workspace.state.time !== 0} />
  </Dialog>
}
export function ProcessDialog({ workspace, process, execute, close }: {workspace: Workspace; process?: Process; execute: Execute; close: () => void}) {
  const locked = Boolean(process && (process.first >= 0 || process.history.some(entry => entry.to === 'Ready')))
  return <Dialog title={process ? `Edit P${process.pid}` : 'Create process'} submitLabel={process ? 'Save process' : 'Create process'}
    onClose={close} onSubmit={data => {
      const values = {
        name: String(data.get('name')).trim(), priority: Number(data.get('priority')),
        ...(locked ? {} : {arrival: Number(data.get('arrival')), memory: Number(data.get('memory')), parent: Number(data.get('parent')),
          bursts: list(String(data.get('bursts'))), references: list(String(data.get('references')))}),
      }
      if (!values.name) throw new Error('A process name is required.')
      if (values.bursts && (!values.bursts.length || values.bursts.length>31 || values.bursts.length%2===0 ||
        values.bursts.some(duration=>duration<1||duration>500))) throw new Error('Enter an odd number of 1–31 bursts, each between 1 and 500 ticks.')
      if (values.references && (values.references.length>128 || values.references.some(address=>address>16777215)))
        throw new Error('Enter up to 128 virtual addresses in the range 0–16,777,215.')
      return execute(() => api.action(process ? 'process.edit' : 'process.add',values,process?.pid), process ? 'Process updated' : 'Process created')
    }}>
    <Field label="Process name"><input name="name" defaultValue={process?.name} placeholder="e.g. Image decoder" maxLength={60} required /></Field>
    <div className="form-grid">
      <Field label="Priority" help="Smaller numbers run first."><input name="priority" type="number" min="0" max="99" defaultValue={process?.priority ?? 5} required /></Field>
      <Field label="Arrival tick"><input name="arrival" type="number" min={process?.arrival ?? workspace.state.time} max="5000" defaultValue={process?.arrival ?? workspace.state.time} disabled={locked} required /></Field>
      <Field label="Memory (KiB)"><input name="memory" type="number" min="1" max="1048576" defaultValue={process?.memory ?? 64} disabled={locked} required /></Field>
      <Field label="Parent process"><select name="parent" defaultValue={process?.parent ?? 0} disabled={locked}><option value="0">None</option>
        {workspace.state.processes.filter(p => p.pid !== process?.pid).map(p => <option key={p.pid} value={p.pid}>P{p.pid} · {p.name}</option>)}</select></Field>
    </div>
    <div className="form-section-label">Execution workload</div>
    <Field label="CPU / I/O bursts" help="Alternate CPU and I/O durations. End with a CPU burst."><input name="bursts" inputMode="numeric"
      defaultValue={process?.bursts.join(', ') ?? '6'} disabled={locked} required /></Field>
    <Field label="Virtual addresses" help="Optional addresses, one reference per CPU tick."><input name="references" inputMode="numeric"
      defaultValue={process?.references.join(', ')} disabled={locked} /></Field>
  </Dialog>
}
export function ForkDialog({ workspace, execute, close }: {workspace: Workspace; execute: Execute; close: () => void}) {
  const [pid, setPid] = useState(0)
  const [decision, setDecision] = useState('')
  const selected = workspace.state.processes.find(p => p.pid === pid)
  return <Dialog title={`Fork at tick ${workspace.state.time}`} submitLabel="Create branch" onClose={close} onSubmit={data => {
    const changes: Record<string, unknown> = {policy: parsePolicy(data)}
    if (selected) changes.process = {pid, values: { priority: Number(data.get('priority')), ...(selected.state === 'New' ? {arrival: Number(data.get('arrival'))} : {}) }}
    if (decision) changes.resourceDecision = {action: decision, pid: Number(data.get('resourcePid')), values: list(String(data.get('resourceVector')))}
    if (data.get('memoryStrategy')) changes.memoryStrategy = data.get('memoryStrategy')
    if (data.get('banker')) changes.banker = data.get('banker') === 'on'
    if (data.get('syncPolicy')) changes.syncPolicy = data.get('syncPolicy')
    return execute(() => api.fork({name: String(data.get('name')).trim(), changes}),'Execution branch created')
  }}>
    <Field label="Branch name"><input name="name" defaultValue={`Branch ${workspace.branches.length}`} required maxLength={60} /></Field>
    <PolicyFields policy={workspace.state.policy} lockCores={workspace.state.time !== 0} />
    <details className="form-details"><summary>Additional experiment changes</summary>
      <div className="form-grid">
        <Field label="Memory strategy"><select name="memoryStrategy"><option value="">Keep current</option><option value="first">First Fit</option><option value="best">Best Fit</option><option value="worst">Worst Fit</option></select></Field>
        <Field label="Banker’s avoidance"><select name="banker"><option value="">Keep current</option><option value="on">Enable</option><option value="off">Disable</option></select></Field>
        <Field label="Synchronization policy"><select name="syncPolicy"><option value="">Keep current</option><option value="safe">Synchronized</option><option value="unsafe">Unsynchronized</option>
          {workspace.state.sync.model === 'readers' && <><option value="reader-first">Reader preference</option><option value="writer-first">Writer preference</option></>}
          {workspace.state.sync.model === 'critical' && <option value="semaphore">Counting semaphore</option>}</select></Field>
        <Field label="Modify a process"><select value={pid} onChange={e => setPid(Number(e.currentTarget.value))}><option value="0">Keep current</option>
          {workspace.state.processes.filter(p => p.state !== 'Terminated').map(p => <option key={p.pid} value={p.pid}>P{p.pid} · {p.name}</option>)}</select></Field>
        {selected && <Field label="New priority"><input key={pid} name="priority" type="number" min="0" max="99" defaultValue={selected.priority} required /></Field>}
        {selected?.state === 'New' && <Field label="Arrival tick"><input key={pid} name="arrival" type="number" min={Math.min(selected.arrival,workspace.state.time)} max="5000" defaultValue={selected.arrival} required /></Field>}
        <Field label="Resource decision"><select value={decision} onChange={e => setDecision(e.currentTarget.value)}><option value="">Keep current</option><option value="resource.request">Request instances</option><option value="resource.release">Release instances</option></select></Field>
        {decision && <><Field label="Resource process"><select name="resourcePid" required>
          {workspace.state.processes.filter(p => p.state !== 'Terminated').map(p => <option key={p.pid} value={p.pid}>P{p.pid} · {p.name}</option>)}</select></Field>
          <Field label="Resource vector"><input name="resourceVector" placeholder="1, 0" required /></Field></>}
      </div>
    </details>
  </Dialog>
}
