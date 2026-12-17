import { useEffect, useState } from 'react'
import { ArrowRight, FlaskConical, LockKeyhole, Pause, Play, Settings2, Workflow } from 'lucide-react'
import { colored, Dialog, Field, PageHeader, Panel, processColor, Status, Table } from '../components/ui'
import { api, type Execute } from '../services/api'
import type { Sync, SyncEvent, ThreadDemo, Workspace } from '../services/types'

const models = {buffer:'Producer–consumer',philosophers:'Dining philosophers',readers:'Readers–writers',critical:'Critical section'}
const policies: Record<string,string> = {safe:'Synchronized',unsafe:'Unsynchronized','reader-first':'Reader preference','writer-first':'Writer preference',semaphore:'Counting semaphore'}
const laneColor:Record<string,string>={blocked:'var(--thread-blocked)',active:'var(--thread-active)',ready:'var(--thread-ready)'}
function ThreadLanes({sync,selected,select,filter}:{sync:Sync;selected?:SyncEvent;select:(event:SyncEvent)=>void;filter:number|null}) {
  const log=sync.log.slice(-36)
  const lanes=sync.threads.length, width=680, lane=29, gutter=55
  const height=lanes*lane+44, cell=(width-gutter-17)/Math.max(log.length,14)
  return <div className="sync-canvas">
    <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Thread events plotted by turn">
      <text x="13" y="22" className="gantt-label">TURN</text>
      {sync.threads.map((thread,i)=><g key={thread.id}>
        <rect x={gutter} y={32+i*lane} width={width-gutter-17} height="23" rx="3" className="gantt-track"/>
        <circle cx="16" cy={44+i*lane} r="3.4" fill={processColor(thread.id+1)}/>
        <text x="24" y={48+i*lane} className="gantt-label">T{thread.id+1}</text>
      </g>)}
      {log.map((event,index)=>{
        const x=gutter+index*cell, y=33+event.thread*lane
        const active=selected?.tick===event.tick
        return <g key={event.tick} role="button" tabIndex={0} aria-pressed={active} aria-label={`Turn ${event.tick}, thread ${event.thread+1}: ${event.message}`}
          className="thread-event-node" opacity={filter===null||filter===event.thread?1:.24} onClick={()=>select(event)}
          onKeyDown={key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();select(event)}}}>
          <title>{event.message}</title>
          {index%4===0&&<text x={x+4} y="22" className="gantt-label">{event.tick}</text>}
          <rect x={x+1.5} y={y} width={Math.max(2,cell-3)} height="21" rx="2"
            fill={laneColor[event.state]??laneColor.ready} stroke={active?'var(--console-focus)':'transparent'}/>
        </g>
      })}
    </svg>
    <div className="sync-legend"><span><i className="thread-active"/>Active</span><span><i className="thread-ready"/>Operation finished</span><span><i className="thread-blocked"/>Blocked</span></div>
  </div>
}
export function Synchronization({workspace,execute,analytics}: {workspace:Workspace;execute:Execute;analytics:()=>void}) {
  const sync=workspace.state.sync
  const [configure,setConfigure]=useState(false)
  const [model,setModel]=useState(sync.model)
  const [playing,setPlaying]=useState(false)
  const [speed,setSpeed]=useState(4)
  const [selected,setSelected]=useState<SyncEvent>()
  const [thread,setThread]=useState<number|null>(null)
  const [demo,setDemo]=useState<ThreadDemo>()
  const [demoError,setDemoError]=useState('')
  const [demoBusy,setDemoBusy]=useState(false)
  const historical=workspace.index<workspace.head
  useEffect(()=>{
    if(!playing||historical||sync.tick>=256)return
    let pending=false
    const id=window.setInterval(async()=>{
      if(pending)return
      pending=true
      if(!await execute(()=>api.action('sync.step')))setPlaying(false)
      pending=false
    },1000/speed)
    return ()=>window.clearInterval(id)
  },[playing,historical,speed,execute,sync.tick>=256])
  return <>
    <PageHeader tag="Simulation / Concurrency" title="Synchronization" description="Step through controlled thread interleavings and observe lock and semaphore behavior."
      actions={<><button className="button" onClick={analytics}>Compare policies</button><button className="button primary" disabled={historical}
        onClick={()=>{setPlaying(false);setModel(sync.model);setConfigure(true)}}><Settings2 size={16}/> Configure model</button></>}/>
    <div className="sync-summary"><div><strong>{models[sync.model]}</strong><small>{policies[sync.policy]}</small></div>
      <div><code>{sync.tick}</code><small>Turns</small></div><div><code>{sync.violations}</code><small>Invariant violations</small></div>
      <div><code>{sync.starvation}</code><small>Longest wait streak</small></div>{sync.deadlock&&<strong className="sync-deadlock">Deadlock detected</strong>}</div>
    <div className="workspace-columns sync-workbench"><div className="column-stack">
      <Panel title="Thread execution lanes" icon={Workflow} action={<div className="panel-actions">
        <select aria-label="Synchronization speed" value={speed} onChange={e=>setSpeed(Number(e.currentTarget.value))}>{[1,2,4,8,12].map(n=><option value={n} key={n}>{n} t/s</option>)}</select>
        <button className="button small" disabled={historical||sync.tick>=256} onClick={()=>setPlaying(!playing)}>
          {playing&&sync.tick<256?<Pause size={14}/>:<Play size={14}/>} {playing&&sync.tick<256?'Pause':'Run'}</button>
        <button className="button primary small" disabled={historical||sync.tick>=256} onClick={()=>void execute(()=>api.action('sync.step'))}>Step <ArrowRight size={14}/></button>
      </div>}><ThreadLanes sync={sync} selected={selected} select={setSelected} filter={thread}/>
        {selected&&sync.log.some(event=>event.tick===selected.tick)&&<div className="thread-detail"><code>T{selected.thread+1} · Turn {selected.tick}</code><span>{selected.message}</span><Status state={selected.state}/></div>}
      </Panel>
      <Panel title="Interleaving log" subtitle={thread===null?'All threads':`Thread T${thread+1}`} action={<select aria-label="Filter interleaving by thread" value={thread??''}
        onChange={event=>setThread(event.currentTarget.value===''?null:Number(event.currentTarget.value))}>
        <option value="">All threads</option>{sync.threads.map(t=><option key={t.id} value={t.id}>T{t.id+1}</option>)}</select>}>
        <Table rows={[...sync.log].reverse().filter(e=>thread===null||e.thread===thread).slice(0,30)} id={e=>e.tick} select={setSelected}
          selected={selected?.tick} empty="No events to display. Step the model or change the thread filter." columns={[
          {key:'time',label:'Turn',cell:e=><code>{e.tick}</code>},{key:'thread',label:'Thread',cell:e=><code>T{e.thread+1}</code>},
          {key:'state',label:'State',cell:e=><Status state={e.state}/>},{key:'message',label:'Operation',cell:e=>e.message},
        ]}/>
      </Panel>
    </div><div className="column-stack"><Panel title="Shared state" icon={LockKeyhole}><div className="inspector-body">
      {sync.model==='buffer' && <><div className="buffer-slots">{Array.from({length:sync.capacity},(_,i)=><span key={i} title={i<sync.items?'Filled':'Empty'} className={i<sync.items?'filled':''}/>)}</div>
        <dl className="kv"><div><dt>Items / capacity</dt><dd>{sync.items} / {sync.capacity}</dd></div>
          <div><dt>Empty-slot semaphore</dt><dd>{sync.policy==='unsafe'?'—':sync.capacity-sync.items}</dd></div>
          <div><dt>Filled-slot semaphore</dt><dd>{sync.policy==='unsafe'?'—':sync.items}</dd></div>
          <div><dt>Produced / consumed</dt><dd>{sync.produced} / {sync.consumed}</dd></div></dl></>}
      {sync.model==='philosophers'&&<div className="fork-grid">{sync.forks.map((holder,i)=>
        <button type="button" key={i} disabled={holder<0} aria-pressed={holder>=0&&thread===holder}
          onClick={()=>setThread(thread===holder?null:holder)}><code>FORK {i+1}</code><strong>{holder<0?'Free':`T${holder+1}`}</strong></button>)}</div>}
      {sync.model==='critical'&&<dl className="kv"><div><dt>Threads inside</dt><dd>{sync.inside}</dd></div><div><dt>Permits remaining</dt>
        <dd>{sync.policy==='unsafe'?'—':(sync.policy==='semaphore'?sync.capacity:1)-sync.inside}</dd></div><div><dt>Committed value</dt><dd>{sync.value}</dd></div>
        <div><dt>Completed writes</dt><dd>{sync.writes}</dd></div></dl>}
      {sync.model==='readers'&&<dl className="kv"><div><dt>Active readers</dt><dd>{sync.readers}</dd></div>
        <div><dt>Active writer</dt><dd>{sync.owner<0?'None':`T${sync.owner+1}`}</dd></div><div><dt>Shared value</dt><dd>{sync.value}</dd></div></dl>}
      <Table rows={sync.threads} id={t=>t.id} select={t=>setThread(thread===t.id?null:t.id)} selected={thread??undefined} columns={[{key:'id',label:'Thread',cell:t=><span className="pid" style={colored(t.id+1)}><i/>T{t.id+1}</span>},
        {key:'state',label:'State',cell:t=><Status state={t.state}/>},{key:'ops',label:'Ops',cell:t=>t.operations,numeric:true}]}/>
    </div></Panel>
    <Panel title="Real C++ threads" icon={FlaskConical}><div className="inspector-body"><p>A producer and worker threads exchange 60 values through a mutex-protected queue and condition variable.</p>
      <button className="button" disabled={demoBusy} onClick={async()=>{setDemoBusy(true);setDemoError('');try{setDemo(await api.demo(sync.threads.length))}
        catch(error){setDemoError(String(error))}finally{setDemoBusy(false)}}}>{demoBusy?'Running…':'Run thread demo'}</button>
      {demoError&&<p role="alert">{demoError}</p>}
      {demo&&<dl className="kv"><div><dt>Workers</dt><dd>{demo.workers}</dd></div><div><dt>Items consumed</dt><dd>{demo.consumed}/{demo.produced}</dd></div>
        <div><dt>Checksum</dt><dd>{demo.checksum}</dd></div><div><dt>Peak queue depth</dt><dd>{demo.peak}/{demo.capacity}</dd></div></dl>}
    </div></Panel></div></div>
    {configure&&<Dialog title="Configure synchronization" onClose={()=>setConfigure(false)} onSubmit={async data=>{
      const result=await execute(()=>api.action('sync.configure',{model,policy:data.get('policy'),threads:Number(data.get('threads')),capacity:Number(data.get('capacity'))}))
      if(result){setPlaying(false);setThread(null);setSelected(undefined)}
      return result
    }}>
      <Field label="Model"><select value={model} onChange={e=>setModel(e.currentTarget.value as Sync['model'])}>
        {Object.entries(models).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="Synchronization policy"><select key={model} name="policy" defaultValue={model===sync.model?sync.policy:'safe'}>
        {['safe','unsafe',...(model==='readers'?['reader-first','writer-first']:model==='critical'?['semaphore']:[])].map(p=><option key={p} value={p}>{policies[p]}</option>)}</select></Field>
      <div className="form-grid"><Field label="Thread count"><input name="threads" type="number" min="2" max="12" defaultValue={sync.threads.length} required/></Field>
        <Field label="Buffer or semaphore capacity"><input name="capacity" type="number" min="1" max="32" defaultValue={sync.capacity} required/></Field></div>
    </Dialog>}
  </>
}
