import { useState } from 'react'
import { AlertTriangle, ArrowRightLeft, CircleDot, GitFork, Plus, ShieldCheck } from 'lucide-react'
import { Dialog, Empty, Field, list, PageHeader, Panel, Pid, Table } from '../components/ui'
import { api, type Execute } from '../services/api'
import type { Workspace } from '../services/types'
import { ResourceGraph } from '../visualizations/ResourceGraph'

export function Deadlocks({workspace,execute}: {workspace:Workspace;execute:Execute}) {
  const [dialog,setDialog] = useState<'add'|'claim'|'request'|'release'|'recover'|'demo'>()
  const [pid,setPid] = useState(0)
  const [resource,setResource] = useState(-1)
  const report = workspace.resourceReport, resources = workspace.state.resources
  const processes = workspace.state.processes.filter(p=>p.state!=='Terminated')
  const graphProcesses = [...new Map(workspace.state.processes.filter(p=>p.state!=='Terminated' || report.matrix.some(row=>row.pid===p.pid)).map(p=>[p.pid,p])).values()]
  const selected = report.matrix.find(row=>row.pid===pid)
  const historical = workspace.index < workspace.head
  const vector = (v:number[]) => <code>[{v.join(', ')}]</code>
  function activate(action:typeof dialog) {
    if (!processes.some(p=>p.pid===pid)) setPid(processes[0]?.pid ?? 0)
    setDialog(action)
  }
  return <>
    <PageHeader tag="Simulation / Resource allocation" title="Deadlocks" description="Trace resource dependencies, test safe sequences, and recover blocked workloads."
      actions={<><button className="button" onClick={()=>setDialog('demo')}><GitFork size={16}/> Load circular wait</button>
        <button className="button primary" disabled={historical} onClick={()=>setDialog('add')}><Plus size={16}/> Add resource</button></>} />
    <div className="workspace-columns resource-workbench"><div className="column-stack">
      <Panel title="Resource allocation graph" icon={GitFork} subtitle="From process to resource indicates a request.">
        {!graphProcesses.length ? <Empty>Create processes or load the circular-wait experiment.</Empty> :
          <ResourceGraph processes={graphProcesses} resources={resources.types} report={report} pid={pid} resource={resource}
            selectProcess={id=>{setPid(id);setResource(-1)}} selectResource={index=>{setPid(0);setResource(index)}}/>}
        {resources.last && <div className="decision-note"><ArrowRightLeft size={16}/><span>{resources.last}</span></div>}
      </Panel>
      <Panel title="Allocation matrices" subtitle={`Available vector [${report.available.join(', ')}]`}>
        <Table rows={report.matrix} id={row=>row.pid} select={row=>{setPid(row.pid);setResource(-1)}} selected={pid} empty="Set a maximum resource claim for a process."
          columns={[{key:'pid',label:'Process',cell:r=><Pid pid={r.pid}/>},{key:'allocation',label:'Allocation',cell:r=>vector(r.allocation)},
            {key:'max',label:'Maximum',cell:r=>vector(r.max)},{key:'need',label:'Need',cell:r=>vector(r.need)},{key:'pending',label:'Pending',cell:r=>vector(r.pending)}]}/>
      </Panel>
    </div><div className="column-stack"><Panel title="Safety analysis" icon={ShieldCheck}>
      <div className="inspector-body">
        <div className={`safety-result ${report.safe?'safe-result':'unsafe-result'}`}>{report.safe?<ShieldCheck size={19}/>:<AlertTriangle size={19}/>}
          <div><strong>{report.safe?'Safe state':'Unsafe state'}</strong><small>{report.singleInstance?'Single-instance cycle detection':'Multiple-instance reduction'}</small></div></div>
        <dl className="kv"><div><dt>Deadlocked processes</dt><dd>{report.deadlocked.length}</dd></div><div><dt>Allocated / capacity</dt><dd>{report.used} / {report.total}</dd></div>
          <div><dt>Detection events</dt><dd>{workspace.metrics.deadlocks}</dd></div><div><dt>Safe sequence</dt><dd>{report.safe?report.sequence.map(id=>`P${id}`).join(' → ')||'No claims':'—'}</dd></div></dl>
      </div>
    </Panel><Panel title="Resource inspector" icon={CircleDot}><div className="inspector-body">
      <label className="check-field"><input type="checkbox" checked={resources.banker} disabled={historical}
        onChange={event=>{const enabled=event.currentTarget.checked;void execute(()=>api.action('resource.banker',{enabled}))}}/>
        <ShieldCheck size={16}/> Banker's avoidance</label>
      <dl className="kv">{resources.types.map((r,i)=><div key={r.name}><dt>{r.name}</dt><dd>{report.available[i]} / {r.capacity} free</dd></div>)}</dl>
      {resource>=0 && resources.types[resource] && <p>Inspecting {resources.types[resource].name}. {report.available[resource]} instances are available.</p>}
      {selected && <p>P{selected.pid} holds {vector(selected.allocation)} and needs {vector(selected.need)}.</p>}
      {report.cycle.length>0 && <div className="warning-note"><AlertTriangle size={16}/> Cycle involves {report.cycle.map(p=>`P${p}`).join(', ')}.</div>}
      <div className="process-actions"><button className="button small" disabled={historical || !processes.length} onClick={()=>activate('claim')}>Set claim</button>
        <button className="button small" disabled={historical || !report.matrix.length} onClick={()=>activate('request')}>Request</button>
        <button className="button small" disabled={historical || !report.matrix.length} onClick={()=>activate('release')}>Release</button>
        <button className="button small danger" disabled={historical || !report.deadlocked.length} onClick={()=>{setPid(report.deadlocked[0]);setDialog('recover')}}>Recover</button></div>
    </div></Panel></div></div>
    {dialog==='demo' && <Dialog title="Load circular-wait experiment?" submitLabel="Load experiment" onClose={()=>setDialog(undefined)}
      onSubmit={()=>execute(()=>api.init({preset:'circular',name:'Circular wait'}),'Circular wait loaded')}>
      <p>This replaces the active workspace. Save your experiment first if you want to reopen its history.</p>
    </Dialog>}
    {dialog==='add' && <Dialog title="Add resource type" submitLabel="Add resource" onClose={()=>setDialog(undefined)}
      onSubmit={data=>execute(()=>api.action('resource.add',{name:String(data.get('name')).trim(),capacity:Number(data.get('capacity'))}))}>
      <Field label="Resource name"><input name="name" placeholder="e.g. Disk channel" maxLength={60} required/></Field>
      <Field label="Instance capacity"><input name="capacity" type="number" min="1" max="9999" defaultValue="1" required/></Field>
    </Dialog>}
    {(dialog==='claim'||dialog==='request'||dialog==='release'||dialog==='recover') && <Dialog
      title={dialog==='recover'?'Recover by terminating a process':`Resource ${dialog}`} onClose={()=>setDialog(undefined)}
      submitLabel={dialog==='recover'?'Terminate and recover':'Submit'} onSubmit={data=>execute(()=>dialog==='recover'
        ? api.action('process.terminate',{},Number(data.get('process')))
        : api.action(`resource.${dialog}`,list(String(data.get('vector'))),Number(data.get('process'))))}>
      <Field label="Process"><select name="process" required defaultValue={pid || undefined}>
        {processes.filter(p=>dialog==='recover'?report.deadlocked.includes(p.pid):dialog==='claim'||report.matrix.some(r=>r.pid===p.pid))
          .map(p=><option key={p.pid} value={p.pid}>P{p.pid} · {p.name}</option>)}</select></Field>
      {dialog==='recover' ? <p>Termination releases the victim’s allocation so queued requests can be retried.</p> :
        <Field label="Resource vector" help={resources.types.map(r=>r.name).join(', ')}><input name="vector" required
          placeholder={resources.types.map(()=>0).join(', ')}/></Field>}
    </Dialog>}
  </>
}
