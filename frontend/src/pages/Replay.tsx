import { useEffect, useState } from 'react'
import { BookmarkPlus, Columns2, GitBranch, History, MoveRight, Workflow } from 'lucide-react'
import { Dialog, Empty, Field, PageHeader, Panel, number } from '../components/ui'
import { ForkDialog } from '../components/Dialogs'
import { api, type Execute } from '../services/api'
import type { Workspace } from '../services/types'
import { Playback, Timeline } from '../visualizations/Timeline'
import { EventConsole } from './Scheduling'
import { DiagramView } from '../visualizations/DiagramView'

function BranchComparison({workspace}:{workspace:Workspace}) {
  const [left,setLeft]=useState(0)
  const [right,setRight]=useState<number>()
  const a=workspace.branches.find(branch=>branch.id===left)??workspace.branches[0]
  const b=workspace.branches.find(branch=>branch.id===right)??workspace.branches.find(branch=>branch.id!==a.id)??a
  const [request,setRequest]=useState<{values?:Awaited<ReturnType<typeof api.snapshot>>[];error?:string}>({})
  useEffect(()=>{
    if(!a||!b||a.id===b.id)return
    let ignore=false
    setRequest({})
    void Promise.all([api.snapshot(a.id,a.head),api.snapshot(b.id,b.head)])
      .then(values=>{if(!ignore)setRequest({values})}).catch(error=>{if(!ignore)setRequest({error:String(error)})})
    return()=>{ignore=true}
  },[a?.id,a?.head,b?.id,b?.head])
  const matches=[['CPU utilization','utilization','%'],['Avg. wait','waiting',' t'],['Completed','completed',''],['Context switches','switches','']] as const
  return <Panel title="Branch comparison" icon={Columns2}>
    {workspace.branches.length<2?<Empty>Fork a second branch to compare revision heads.</Empty>:<div className="inspector-body">
      <div className="form-grid branch-selects"><Field label="Left branch"><select value={a.id} onChange={event=>setLeft(Number(event.currentTarget.value))}>
        {workspace.branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></Field>
        <Field label="Right branch"><select value={b.id} onChange={event=>setRight(Number(event.currentTarget.value))}>
          {workspace.branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></Field></div>
      {a.id===b.id?<Empty>Select two different branches.</Empty>:request.error?<p role="alert">{request.error}</p>:!request.values?<Empty>Reading branch heads…</Empty>:
        <table className="branch-compare-table"><thead><tr><th>Head</th>{request.values.map((value,index)=><th key={index}>{value.state.policy.algorithm} · t{value.state.time}</th>)}</tr></thead>
          <tbody>{matches.map(([label,key,unit])=><tr key={key}><td>{label}</td>{request.values?.map((value,index)=><td key={index}>
            {key==='waiting'&&!value.metrics.completed?'—':number(value.metrics[key])+unit}</td>)}</tr>)}</tbody></table>}
    </div>}
  </Panel>
}

export function Replay({workspace,execute,reset,compare}: {workspace:Workspace;execute:Execute;reset:()=>void;compare:()=>void}) {
  const [dialog,setDialog]=useState<'branch'|'checkpoint'>()
  const range=Math.max(1,...workspace.branches.map(branch=>branch.head))
  const x=(n:number)=>175+505*n/range
  const y=(id:number)=>65+workspace.branches.findIndex(branch=>branch.id===id)*45
  const marks=[...new Set([0,.25,.5,.75,1].map(f=>Math.round(range*f)))].filter(n=>workspace.branches.some(branch=>n<=branch.head))
  const activeBranch=workspace.branches.find(branch=>branch.id===workspace.active)
  return <>
    <PageHeader tag="Simulation / History" title="Execution Replay" description="Restore a recorded state and test a different decision on its own execution branch."
      actions={<><button className="button" onClick={()=>setDialog('checkpoint')}><BookmarkPlus size={17}/> Add checkpoint</button>
        <button className="button primary" onClick={()=>setDialog('branch')}><GitBranch size={17}/> Fork branch</button></>}/>
    <div className="replay-selection"><span><GitBranch size={16}/> <strong>{activeBranch?.name??'Main'}</strong></span>
      <code>Revision {workspace.index} / {workspace.head}</code><code>Tick {workspace.state.time} / {workspace.endTime}</code>
      <small>{workspace.index<workspace.head?'Recorded revision':'Working head'}</small></div>
    <div className="workspace-columns replay-workbench"><div className="column-stack">
      <Panel title="Execution branches" icon={Workflow} subtitle="Branches, fork points, and recorded revisions"
        action={<button className="button small" onClick={compare}>Compare branches <MoveRight size={15}/></button>}>
        <DiagramView label="branch history" className="replay-diagram"><svg className="branch-graph" viewBox={`0 0 725 ${87+45*(workspace.branches.length-1)}`}
          role="group" aria-label="Execution branch tree">
          <text x="24" y="24" className="graph-axis-label">BRANCH</text>
          {marks.map(mark=><g key={mark}><line x1={x(mark)} x2={x(mark)} y1="32" y2={y(workspace.branches.at(-1)?.id??0)+12} className="graph-rule"/>
            <text x={x(mark)} y="24" textAnchor="middle" className="graph-axis-label">{mark}</text></g>)}
          {workspace.branches.map(b=><g key={b.id} className={b.id===workspace.active?'branch-line branch-active':'branch-line'}>
            {b.parent>=0&&<path d={`M${x(b.origin-1)} ${y(b.parent)} V${y(b.id)-12} Q${x(b.origin-1)} ${y(b.id)} ${x(b.origin)+10} ${y(b.id)}`}/>}
            <line x1={x(b.origin)} x2={x(b.head)} y1={y(b.id)} y2={y(b.id)}/></g>)}
          {workspace.branches.map(b=><g key={b.id} className={b.id===workspace.active?'branch-node current-branch':'branch-node'}
            tabIndex={0} role="button" aria-label={`Open branch ${b.name}`} onClick={()=>void execute(()=>api.seek({branch:b.id}))}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();void execute(()=>api.seek({branch:b.id}))}}}>
            <rect x={14} y={y(b.id)-17} width={142} height={35} rx={4}/>
            <text x={25} y={y(b.id)-1}>{b.name.slice(0,18)}</text>
            <text x={25} y={y(b.id)+12} className="technical">t {b.forkTime} → {b.time}</text>
          </g>)}
          {workspace.branches.map(b=><circle key={b.id} className={b.id===workspace.active?'branch-tip active-tip':'branch-tip'}
            cx={x(b.head)} cy={y(b.id)} r={5}/>)}
          {workspace.checkpoints.map((checkpoint,index)=><path key={index} className="branch-checkpoint" aria-hidden="true"
            d={`M${x(checkpoint.index)} ${y(checkpoint.branch)-7}l4 4-4 4-4-4z`}><title>{checkpoint.name}</title></path>)}
          <circle cx={x(workspace.index)} cy={y(workspace.active)} r={7} className="branch-cursor"/>
        </svg></DiagramView>
      </Panel>
      <Timeline workspace={workspace} execute={execute} controls={<Playback workspace={workspace} execute={execute} onReset={reset}/>}/>
      <EventConsole workspace={workspace} execute={execute}/>
    </div><div className="column-stack">
      <Panel title="Checkpoint library" icon={BookmarkPlus}>
        {workspace.checkpoints.length ? <div className="checkpoint-list">{workspace.checkpoints.map((checkpoint,i)=><button key={i}
          onClick={()=>void execute(()=>api.seek({branch:checkpoint.branch,index:checkpoint.index}))}>
          <BookmarkPlus size={16}/><span><strong>{checkpoint.name}</strong><small>{workspace.branches[checkpoint.branch]?.name} · tick {checkpoint.time}</small></span><MoveRight size={15}/>
        </button>)}</div> : <Empty>Mark any revision to return to it in one click.</Empty>}
      </Panel>
      <BranchComparison workspace={workspace}/>
      <Panel title="Snapshot at tick" icon={History}><div className="inspector-body"><dl className="kv">
        <div><dt>CPU utilization</dt><dd>{number(workspace.metrics.utilization)}%</dd></div>
        <div><dt>Ready processes</dt><dd>{workspace.ready.length}</dd></div>
        <div><dt>Waiting processes</dt><dd>{workspace.blocked.length}</dd></div>
        <div><dt>Resident allocations</dt><dd>{workspace.state.memory.blocks.filter(b=>b.pid!==0).length}</dd></div>
        <div><dt>Pending resource requests</dt><dd>{workspace.resourceReport.matrix.filter(r=>r.pending.some(Boolean)).length}</dd></div>
        <div><dt>Thread turns</dt><dd>{workspace.state.sync.tick}</dd></div>
      </dl><Field label="Jump to virtual tick"><input key={workspace.state.time} type="number" min={0} max={workspace.endTime} defaultValue={workspace.state.time}
        onKeyDown={e=>{if(e.key==='Enter'&&e.currentTarget.checkValidity()){const time=Number(e.currentTarget.value);void execute(()=>api.seek({time}))}}}/></Field>
      <small>Press Enter to open the last revision at that tick.</small></div></Panel>
    </div></div>
    {dialog==='branch'&&<ForkDialog workspace={workspace} execute={execute} close={()=>setDialog(undefined)}/>}
    {dialog==='checkpoint'&&<Dialog title="Add checkpoint" submitLabel="Save checkpoint" onClose={()=>setDialog(undefined)}
      onSubmit={data=>execute(()=>api.checkpoint(String(data.get('name')).trim()),'Checkpoint saved')}>
      <Field label="Checkpoint name"><input name="name" defaultValue={`Tick ${workspace.state.time}`} required maxLength={60}/></Field>
    </Dialog>}
  </>
}
