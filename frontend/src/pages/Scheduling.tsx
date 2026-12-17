import { useRef, useState, type CSSProperties } from 'react'
import { Activity, ArrowRight, ChevronRight, CircuitBoard, Clock3, Cpu, Gauge, GitBranch, ListTree, Plus, Settings2, SlidersHorizontal, Timer, X } from 'lucide-react'
import { Empty, IconButton, PageHeader, Panel, Pid, StatStrip, Status, Table, number } from '../components/ui'
import { ForkDialog, PolicyDialog, ProcessDialog } from '../components/Dialogs'
import { api, type Execute } from '../services/api'
import { algorithms, type Process, type Workspace } from '../services/types'
import { usePreference } from '../hooks/workspace'
import { CoreMeters, Playback, Timeline } from '../visualizations/Timeline'
import { Menu } from '../components/Menu'

const policyDescriptions: Record<string,string> = {
  FCFS: 'Ready processes run in queue order until they block or complete.',
  SJF: 'The shortest available CPU burst runs next and keeps the core until it blocks or completes.',
  SRTF: 'A ready process preempts a running process when its remaining CPU burst is shorter.',
  RR: 'Each ready process gets one time slice. Arrivals and I/O returns join the queue before expired slices are requeued.',
  PRIORITY: 'The highest-priority ready process runs next. A smaller number means higher priority.',
  PPRIORITY: 'A higher-priority arrival can preempt a running process. A smaller number means higher priority.',
  MLFQ: 'Three queues use increasing time slices. A full slice demotes a process and periodic boosts reset its level.',
}
export function EventConsole({workspace, execute, limit = 6}: {workspace: Workspace; execute: Execute; limit?: number}) {
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState(false)
  const matches = [...workspace.events].reverse().filter(e => !filter || e.type.startsWith(filter))
  return <Panel title="Event log" icon={ListTree} subtitle="Recorded transitions at the selected revision"
    action={<div className="panel-actions"><select aria-label="Event category" value={filter} onChange={e => setFilter(e.currentTarget.value)}>
      <option value="">All events</option>{['process','cpu','memory','page','resource','deadlock','sync','branch','scheduler'].map(s => <option key={s}>{s}</option>)}
    </select><button className="button small" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show recent' : 'Show more'}</button></div>}>
    <Table id={e => `${e.index}:${e.type}:${e.message}`} rows={matches.slice(0, expanded ? 100 : limit)}
      select={e => void execute(() => api.seek({index:e.index}))} empty="No events match this revision and filter."
      columns={[
        {key:'tick',label:'Tick',cell:e => <code>{String(e.tick).padStart(2,'0')}</code>},
        {key:'type',label:'Event',cell:e => <span className={`event-type event-${e.type.split('.')[0]}`}>{e.type}</span>},
        {key:'message',label:'Activity',cell:e => e.message},
      ]} />
  </Panel>
}
export function QueuePanel({workspace, select}: {workspace:Workspace; select:(pid:number)=>void}) {
  const items = workspace.state.processes
  return <Panel title="Process queues" icon={ListTree} action={<span className="technical muted">t = {workspace.state.time}</span>}>
    <div className="queues">
      <div><h3>Ready <small>{workspace.ready.length}</small></h3><div className="queue-flow">
        {workspace.ready.length ? workspace.ready.map((pid,index) => <div key={pid}>{index > 0 && <ChevronRight size={13} />}
          <button className="queue-item" onClick={() => select(pid)}><Pid pid={pid} />{items.find(p=>p.pid===pid)?.name}</button></div>) : <span className="muted">Queue is empty</span>}
      </div></div>
      <div><h3>Waiting <small>{workspace.blocked.length}</small></h3><div className="queue-flow">
        {workspace.blocked.length ? workspace.blocked.map(p => <button key={p.pid} className="queue-item" onClick={() => select(p.pid)}><Pid pid={p.pid} />
          {p.reason === 'io' ? `I/O until t=${p.until}` : p.reason}</button>) : <span className="muted">No blocked or suspended processes</span>}
      </div></div>
    </div>
  </Panel>
}
export function ProcessInspector({process:p, workspace, close, actions}: {
  process: Process; workspace: Workspace; close?: ()=>void; actions?: React.ReactNode
}) {
  const core = workspace.state.cores.findIndex(c => c.pid === p.pid)
  return <Panel title="Process control block" icon={CircuitBoard} action={close && <IconButton icon={X} label="Close process inspector" onClick={close} />}>
    <div className="inspector-body"><div className="inspector-name"><Pid pid={p.pid} /><Status state={p.state} /><h3>{p.name}</h3></div>
      <dl className="kv">
        <div><dt>Arrival</dt><dd>t = {p.arrival}</dd></div><div><dt>Priority</dt><dd>{p.priority}</dd></div>
        <div><dt>CPU remaining</dt><dd>{p.remaining} ticks</dd></div><div><dt>Memory request</dt><dd>{p.memory} KiB</dd></div>
        <div><dt>Ready waiting</dt><dd>{p.waiting} ticks</dd></div><div><dt>Parent</dt><dd>{p.parent ? `P${p.parent}` : '—'}</dd></div>
        <div><dt>CPU / I/O bursts</dt><dd>{p.bursts.join(' / ')}</dd></div><div><dt>Assigned core</dt><dd>{core >= 0 ? `CPU ${core}` : '—'}</dd></div>
        <div><dt>First dispatch</dt><dd>{p.first >= 0 ? `t = ${p.first}` : '—'}</dd></div><div><dt>Termination</dt><dd>{p.completion >= 0 ? `t = ${p.completion}` : '—'}</dd></div>
      </dl>{actions}
      <h4 className="eyebrow">Lifecycle</h4>
      <div className="lifecycle">{p.history.length ? [...p.history].reverse().map((event,index) => <div key={index}>
        <code>{String(event.tick).padStart(2,'0')}</code><div><strong>{event.to}</strong><small>{event.reason}</small></div>
      </div>) : <span className="muted">Waiting for admission at t = {p.arrival}.</span>}</div>
    </div>
  </Panel>
}
export function Scheduling({workspace, execute, onReset, analytics, showInspector, toggleInspector}: {
  workspace:Workspace; execute:Execute; onReset:()=>void; analytics:()=>void; showInspector:boolean; toggleInspector:()=>void
}) {
  const [dialog,setDialog] = useState<'policy'|'process'|'fork'>()
  const [pid,setPid] = useState(0)
  const [inspectorTab,setInspectorTab] = useState<'scheduler'|'process'>('scheduler')
  const [inspectorWidth,setInspectorWidth] = usePreference<string>('inspector-width','29')
  const columns = useRef<HTMLDivElement>(null)
  const resize = (value: number) => setInspectorWidth(String(Math.round(Math.max(22,Math.min(45,value)))))
  const resizeAt = (clientX: number) => {
    const frame = columns.current?.getBoundingClientRect()
    if (frame?.width) resize(100*(frame.right-clientX-7)/frame.width)
  }
  const policy = workspace.state.policy, m = workspace.metrics
  const historical = workspace.index < workspace.head
  const p = workspace.state.processes.find(process => process.pid === pid)
  const inspect=(id:number)=>{setPid(id);setInspectorTab('process');if(!showInspector)toggleInspector()}
  return <>
    <PageHeader tag="Simulation / CPU" title="CPU Scheduling" description="Inspect how processes share CPU time across scheduling policies."
      actions={<><IconButton icon={SlidersHorizontal} label={showInspector?'Hide inspector':'Show inspector'} className="inspector-toggle" onClick={toggleInspector}/>
        <button className="button" onClick={() => setDialog('fork')}><GitBranch size={16} /> Fork branch</button>
        <button className="button primary" disabled={historical} onClick={() => setDialog('process')}><Plus size={17} /> New process</button></>} />
    {historical && <div className="inline-notice"><strong>Historical revision</strong> You’re viewing tick {workspace.state.time}. Fork this point to change the simulation.
      <button className="text-button" onClick={() => void execute(() => api.seek({index:workspace.head}))}>Return to latest <ArrowRight size={14} /></button></div>}
    <div ref={columns} className={`workspace-columns scheduler-columns cpu-workbench ${showInspector ? '' : 'full-workspace'}`}
      style={{'--inspector-width':`${inspectorWidth}%`} as CSSProperties}>
      {showInspector && <div className="inspector-resize" tabIndex={0} role="separator" aria-orientation="vertical" aria-label="Resize scheduler inspector"
        aria-valuemin={22} aria-valuemax={45} aria-valuenow={Number(inspectorWidth)}
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);resizeAt(e.clientX)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))resizeAt(e.clientX)}}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();resize(Number(inspectorWidth)+(e.key==='ArrowLeft'?2:-2))}}}/>}
      <div className="execution-stack"><Timeline workspace={workspace} execute={execute} selectProcess={inspect}
        controls={<Playback workspace={workspace} execute={execute} onReset={onReset}/>}/>
        <StatStrip className="execution-metrics" items={[
          {label:'CPU utilization',value:<>{number(m.utilization)}<small>%</small></>,detail:`${policy.cores} CPU ${policy.cores === 1 ? 'core' : 'cores'}`,icon:Gauge,
            graphic:<div className="meter" aria-hidden="true"><i style={{width:`${m.utilization}%`}}/></div>},
          {label:'Avg. waiting time',value:m.completed ? <>{number(m.waiting)} <small>ticks</small></> : '—',detail:'Ready-queue time',icon:Clock3},
          {label:'Avg. turnaround',value:m.completed ? <>{number(m.turnaround)} <small>ticks</small></> : '—',detail:`${m.completed} completed ${m.completed===1?'process':'processes'}`,icon:Timer},
          {label:'Context switches',value:number(m.switches,0),detail:'Across all cores',icon:Activity},
        ]}/>
      </div>
      {showInspector && <aside className="cpu-dock" aria-label="Execution inspector">
        <div className="dock-heading"><SlidersHorizontal size={15}/><h2>Inspector</h2></div>
        <div className="dock-tabs" aria-label="Inspector view"><button type="button" aria-pressed={inspectorTab==='scheduler'} onClick={()=>setInspectorTab('scheduler')}>Scheduler</button>
          <button type="button" aria-pressed={inspectorTab==='process'} onClick={()=>setInspectorTab('process')}>Processes <small>{workspace.state.processes.length}</small></button></div>
        {inspectorTab==='scheduler'?<div className="inspector-body scheduler-inspector">
          <div className="scheduler-policy"><span><Cpu size={19}/></span><div><div className="algorithm-code">{policy.algorithm}</div>
            <h3>{algorithms[policy.algorithm]}</h3></div></div>
              <p>{policyDescriptions[policy.algorithm]}</p>
              <dl className="kv"><div><dt>Time quantum</dt><dd>{policy.quantum} ticks</dd></div><div><dt>Context overhead</dt><dd>{policy.overhead} ticks</dd></div>
                <div><dt>CPU cores</dt><dd>{policy.cores}</dd></div></dl>
              <div className="eyebrow utilization-title">Per-core utilization</div><CoreMeters workspace={workspace} />
              <div className="dock-actions"><button className="button small" disabled={historical} onClick={()=>setDialog('policy')}><Settings2 size={14}/> Configure</button>
                <button className="text-button" onClick={analytics}>Compare <ArrowRight size={14}/></button></div>
          </div>:p?<ProcessInspector process={p} workspace={workspace} close={()=>setPid(0)} />:
          <div className="dock-processes">{workspace.state.processes.length?workspace.state.processes.map(process=><button key={process.pid} onClick={()=>inspect(process.pid)}>
            <Pid pid={process.pid}/><strong>{process.name}</strong><ChevronRight size={14}/></button>):<Empty>Create a process to inspect its state.</Empty>}</div>}
      </aside>}
    </div>
    <div className="workspace-columns cpu-secondary"><EventConsole workspace={workspace} execute={execute}/><QueuePanel workspace={workspace} select={inspect}/></div>
    {workspace.state.terminalObservation&&<Panel title="Observed terminal workload" icon={GitBranch} subtitle={workspace.state.terminalObservation.command}>
      <div className="imported-pipeline">
        {workspace.state.terminalObservation.processes.map(evidence=><span key={evidence.position}><Pid pid={evidence.position+1}/>
          <code>Linux PID {evidence.pid??'unavailable'}</code>
          {workspace.state.terminalObservation?.dependencies.some(edge=>edge.from===evidence.position)&&<ArrowRight size={14} aria-label="Observed pipe"/>}</span>)}
        <small className="historical-note">Pipeline topology came from the shell. CPU bursts, memory, and simulated timing are experiment settings.</small>
      </div></Panel>}
    {dialog === 'policy' && <PolicyDialog workspace={workspace} execute={execute} close={() => setDialog(undefined)} />}
    {dialog === 'process' && <ProcessDialog workspace={workspace} execute={execute} close={() => setDialog(undefined)} />}
    {dialog === 'fork' && <ForkDialog workspace={workspace} execute={execute} close={() => setDialog(undefined)} />}
  </>
}

export function Processes({workspace, execute}: {workspace:Workspace; execute:Execute}) {
  const [search,setSearch] = useState('')
  const [state,setState] = useState('')
  const [pid,setPid] = useState(0)
  const [dialog,setDialog] = useState<'create'|'edit'>()
  const [confirm,setConfirm] = useState<'terminate'|'delete'>()
  const selected = workspace.state.processes.find(p => p.pid===pid)
  const historical = workspace.index < workspace.head
  const rows = workspace.state.processes.filter(p => (!state || p.state===state) && `${p.pid} P${p.pid} ${p.name}`.toLowerCase().includes(search.toLowerCase()))
  return <>
    <PageHeader tag="Simulation / Process management" title="Processes" description="Create workloads, inspect control blocks, and follow process state changes."
      actions={<button className="button primary" disabled={historical} onClick={()=>setDialog('create')}><Plus size={16} /> New process</button>} />
    <div className="workspace-columns"><div className="column-stack">
      <Panel title="Process table" icon={ListTree} action={<span className="technical muted">{rows.length} shown</span>}>
        <div className="filter-bar"><input type="search" placeholder="Search by name or PID" aria-label="Search processes" value={search} onChange={e=>setSearch(e.currentTarget.value)}/>
          <select value={state} aria-label="Filter process state" onChange={e=>setState(e.currentTarget.value)}><option value="">All states</option>
            {['New','Ready','Running','Blocked','Suspended','Terminated'].map(state=><option key={state}>{state}</option>)}</select></div>
        <Table<Process> rows={rows} id={p=>p.pid} selected={pid} select={p=>setPid(p.pid)}
          details={p=><div className="inline-row-detail"><span>{p.bursts.length} CPU / I/O phases</span><span>{p.memory} KiB requested</span><span>{p.executed} CPU ticks executed</span></div>} columns={[
          {key:'pid',label:'PID',cell:p=><Pid pid={p.pid}/>,sort:p=>p.pid},{key:'name',label:'Process',cell:p=><strong>{p.name}</strong>,sort:p=>p.name},
          {key:'state',label:'State',cell:p=><Status state={p.state}/>,sort:p=>p.state},
          {key:'arrival',label:'Arrival',cell:p=>p.arrival,sort:p=>p.arrival,numeric:true},
          {key:'priority',label:'Priority',cell:p=>p.priority,sort:p=>p.priority,numeric:true},
          {key:'remaining',label:'CPU left',cell:p=>p.remaining,sort:p=>p.remaining,numeric:true},
          {key:'actions',label:'',cell:p=><Menu label={`Actions for ${p.name}`} className="row-menu" chevron={false} items={[
            {id:'inspect',label:'Inspect process',icon:CircuitBoard,action:()=>setPid(p.pid)},
            {id:'edit',label:'Edit process',disabled:historical||p.state==='Terminated',action:()=>{setPid(p.pid);setDialog('edit')}},
            {id:'terminate',label:'Terminate',danger:true,disabled:historical||p.state==='Terminated',action:()=>{setPid(p.pid);setConfirm('terminate')}},
          ]}>···</Menu>},
        ]} />
      </Panel><EventConsole workspace={workspace} execute={execute}/>
    </div><div className="column-stack">
      {selected ? <ProcessInspector process={selected} workspace={workspace} close={()=>setPid(0)} actions={
        selected.state !== 'Terminated' && <div className="process-actions"><button className="button small" disabled={historical} onClick={()=>setDialog('edit')}>Edit</button>
          <button className="button small" disabled={historical} onClick={()=>void execute(()=>api.action(selected.state === 'Suspended' ? 'process.resume' : 'process.suspend',{},selected.pid))}>
            {selected.state === 'Suspended' ? 'Resume' : 'Suspend'}</button>
          <button className="button small danger" disabled={historical} onClick={()=>setConfirm('terminate')}>Terminate</button>
          {selected.state === 'New' && <button className="button small danger" disabled={historical} onClick={()=>setConfirm('delete')}>Delete</button>}
        </div>} /> : <Panel title="Process control block" icon={CircuitBoard}><Empty>Select a process to inspect its state and lifecycle.</Empty></Panel>}
      <QueuePanel workspace={workspace} select={setPid}/>
    </div></div>
    {dialog && <ProcessDialog workspace={workspace} execute={execute} process={dialog==='edit' ? selected : undefined} close={()=>setDialog(undefined)} />}
    {confirm && selected && <ConfirmProcess type={confirm} process={selected} close={()=>setConfirm(undefined)} execute={execute}/>}
  </>
}
import { Dialog } from '../components/ui'
function ConfirmProcess({type,process,close,execute}: {type:'terminate'|'delete';process:Process;close:()=>void;execute:Execute}) {
  return <Dialog title={`${type === 'delete' ? 'Delete' : 'Terminate'} ${process.name}?`} submitLabel={type === 'delete' ? 'Delete process' : 'Terminate process'}
    onClose={close} onSubmit={()=>execute(()=>api.action(`process.${type}`,{},process.pid))}>
    <p>{type === 'delete' ? 'This removes the unadmitted process from the current timeline.' : 'This stops future execution and releases the process’s memory and resources.'}</p>
  </Dialog>
}
