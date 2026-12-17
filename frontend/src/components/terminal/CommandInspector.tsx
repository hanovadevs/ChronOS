import { useMemo, useState } from 'react'
import { ArrowRight, Boxes, Braces, Check, Circle, Cpu, GitBranch, Monitor, Network, SlidersHorizontal, Terminal } from 'lucide-react'
import { Empty, number, Panel, Table, colored } from '../ui'
import type { CommandRecord, Descriptor, LinuxProcessSample, ShellStage } from '../../services/terminal'
import type { TerminalWorkbench } from '../../hooks/terminal'

const clock=(time:number|null)=>time===null?'—':new Date(time).toLocaleTimeString()
export function CommandStatus({status,exitCode}: {status:string;exitCode:number|null}) {
  const label=status==='completed'?(exitCode===0?'Completed':`Exit ${exitCode ?? '—'}`):status==='stopped'?'Stopped':status==='failed'?'Failed':status==='pending'?'Pending':'Running'
  const state=status==='completed'?(exitCode===0?'running':'terminated'):status==='running'?'ready':status==='stopped'?'blocked':'new'
  return <span className={`state-pill state-${state}`}>{status==='completed'&&exitCode===0?<Check size={12}/>:<Circle size={8}/>} {label}</span>
}
function connection(desc:Descriptor,stage:ShellStage[],input:boolean){
  if(desc.kind==='pipe'){
    const target=desc.stage===undefined?'?':stage[desc.stage]?.program??'?'
    return `Pipe (${input?'←':'→'} ${target})`
  }
  if(desc.kind==='file')return desc.name||`File · ${desc.access}`
  return 'Terminal'
}
export function CommandInspector({record,terminal,draft,openLive}:{
  record?:CommandRecord;terminal:TerminalWorkbench;draft:(record:CommandRecord)=>void;openLive:(pid:number)=>void
}) {
  const [view,setView]=useState<'pipeline'|'process'>('pipeline')
  const [position,setPosition]=useState(0)
  const [observed,setObserved]=useState<{pid:number;data:LinuxProcessSample}>()
  const [sampling,setSampling]=useState(false)
  const [learning,setLearning]=useState(false)
  const stage=record?.stages.find(item=>item.position===position)??record?.stages[0]
  const connected=useMemo(()=>record?.stages.filter((item,i)=>item.files['1'].kind==='pipe'&&record.stages[i+1]?.files['0'].kind==='pipe').length??0,[record])
  const resource=stage?.pid===observed?.pid?observed?.data:undefined
  const active=record&&terminal.sessions.some(session=>session.id===record.session&&!session.ended)
  return <Panel title="Inspector" icon={SlidersHorizontal} className="terminal-inspector">
    <div className="dock-tabs" aria-label="Terminal inspection view">
      <button type="button" aria-pressed={view==='pipeline'} onClick={()=>setView('pipeline')}>Pipeline</button>
      <button type="button" aria-pressed={view==='process'} onClick={()=>setView('process')}>Processes</button>
    </div>
    {!record?<Empty>Run a command in a ChronOS shell or select a retained command to inspect it.</Empty>:<>
      <div className="terminal-selected"><span className="workspace-mark"><Terminal size={17}/></span>
        <div><small>Selected command</small><code>{record.command}</code></div>
      </div>
      {view==='pipeline'?<>
        <div className="terminal-pipeline" aria-label="Observed command pipeline">
          {record.stages.map((item,i)=><div key={item.position} className="terminal-pipeline-unit">
            {i>0&&<div className="terminal-edge" aria-label={item.files['0'].kind==='pipe'?'Pipe connection':'No incoming pipe'}>
              <small>{item.files['0'].kind==='pipe'&&record.stages[i-1].files['1'].kind==='pipe'?'pipe':'separate I/O'}</small><ArrowRight size={15}/></div>}
            <button type="button" className="terminal-node" style={colored(i+1)} aria-pressed={stage?.position===item.position}
              onClick={()=>{setPosition(item.position);setObserved(undefined)}}><strong>{item.program}</strong>
              <CommandStatus status={item.status} exitCode={item.exitCode}/></button>
          </div>)}
        </div>
        <div className="terminal-record-metrics"><span><Boxes size={15}/> {record.stages.filter(item=>item.pid!==null).length} {record.stages.length===1?'process':'processes'}</span>
          <span><GitBranch size={15}/> {connected} {connected===1?'pipe':'pipes'}</span><CommandStatus status={record.status} exitCode={record.exitCode}/></div>
        <div className="terminal-fd-title">Process / FD table</div>
        <Table rows={record.stages} id={item=>item.position} selected={stage?.position} select={item=>{setPosition(item.position);setObserved(undefined)}} columns={[
          {key:'index',label:'#',cell:item=>item.position+1},{key:'program',label:'Command',cell:item=><code>{item.program}</code>},
          {key:'read',label:'Stdin (FD 0)',cell:item=>connection(item.files['0'],record.stages,true)},
          {key:'write',label:'Stdout (FD 1)',cell:item=>connection(item.files['1'],record.stages,false)},
          {key:'error',label:'Stderr (FD 2)',cell:item=>connection(item.files['2'],record.stages,false)},
        ]}/>
        {stage&&<div className="terminal-stage-summary"><code>PID {stage.pid??'—'} · PGID {record.group??'—'}</code>
          <button type="button" className="text-button" onClick={()=>setView('process')}>Inspect {stage.program} <ArrowRight size={13}/></button></div>}
      </>:<>
        <div className="inspector-body">
          <div className="eyebrow">Shell observations · process tree</div>
          <div className="terminal-tree">
            <div><Terminal size={14}/> Shell <code>{record.stages[0]?.parent??'—'}</code></div>
            {record.stages.map(item=><button type="button" key={item.position} aria-pressed={stage?.position===item.position}
              onClick={()=>{setPosition(item.position);setObserved(undefined)}}><GitBranch size={13}/><code>{item.pid??'—'}</code>{item.program}</button>)}
          </div>
          {stage&&<><dl className="kv">
            <div><dt>PID / parent</dt><dd>{stage.pid??'—'} / {stage.parent}</dd></div><div><dt>Process group</dt><dd>{record.group??'—'}</dd></div>
            <div><dt>Process start / end</dt><dd>{clock(stage.startedAt)} / {clock(stage.finishedAt)}</dd></div>
            <div><dt>Exit code</dt><dd>{stage.exitCode??'—'}</dd></div><div><dt>Job type</dt><dd>{record.background?'Background':'Foreground'}</dd></div>
            <div><dt>CPU time (wait4)</dt><dd>{stage.usage?`${number((stage.usage.userUs+stage.usage.systemUs)/1000,3)} ms`:'Unavailable'}</dd></div>
            <div><dt>Peak RSS (wait4)</dt><dd>{stage.usage?`${stage.usage.maxRssKiB} KiB`:'Unavailable'}</dd></div>
          </dl><p className="terminal-argv"><code>{stage.argv.join(' ')}</code></p>
            <div className="terminal-inspect-actions"><button className="button small" disabled={!active||!stage.pid||stage.status==='completed'||sampling}
              onClick={async()=>{if(!stage.pid)return;setSampling(true);try{setObserved({pid:stage.pid,data:await terminal.api.inspect(record.session,stage.pid)})}
                catch(reason){terminal.catchError(reason)}finally{setSampling(false)}}}><Cpu size={14}/>{sampling?'Sampling…':'Sample Linux process'}</button>
              <button className="button small" disabled={!stage.pid||stage.status==='completed'} onClick={()=>stage.pid&&openLive(stage.pid)}><Monitor size={14}/> Live System</button></div>
          </>}
          <div className="terminal-stage-time" role="group" aria-label="Observed process execution intervals">
            <div className="eyebrow">Execution timing</div>
            {record.stages.map(item=>{
              const end=Math.max(record.startedAt+1,...record.stages.map(each=>each.finishedAt??each.startedAt??record.startedAt))
              const from=item.startedAt===null?0:100*(item.startedAt-record.startedAt)/(end-record.startedAt)
              const duration=item.finishedAt===null||item.startedAt===null?0:item.finishedAt-item.startedAt
              const width=100*duration/(end-record.startedAt)
              return <button type="button" key={item.position} style={colored(item.position+1)} aria-pressed={stage?.position===item.position}
                onClick={()=>setPosition(item.position)} aria-label={`${item.program} execution ${item.finishedAt===null?'in progress':`${duration} milliseconds`}`}>
                <code>{item.program}</code><span className="terminal-time-track">{item.startedAt!==null&&<i style={{left:`${from}%`,width:`${width}%`}}/>}</span>
                <small>{item.finishedAt===null?'—':`${duration} ms`}</small></button>
            })}
          </div>
          {resource&&<div className="terminal-proc-sample"><div className="eyebrow">Linux /proc sample</div>
            {resource.available?<><dl className="kv">{Object.entries(resource.status??{}).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
              {resource.files?.length?<Table rows={resource.files} id={file=>file.fd} columns={[
                {key:'fd',label:'FD',cell:file=>file.fd},{key:'target',label:'Open target',cell:file=><code>{file.target}</code>},
              ]}/>:<small>Open descriptors are unavailable.</small>}</>:<p>{resource.reason}</p>}
          </div>}
        </div>
      </>}
      <div className="terminal-inspector-end">
        <button className="button primary" onClick={()=>draft(record)}><Network size={16}/> Create simulation workload</button>
        <p>Use the observed command as an editable scheduling experiment. Supply or adjust estimated CPU bursts, arrival times, and memory.</p>
        <label className="check-field"><input type="checkbox" checked={learning} onChange={event=>setLearning(event.currentTarget.checked)}/> Learning Mode</label>
        {learning&&<div className="terminal-learning"><Braces size={15}/><div>
          <p>{record.stages.length>1?'The shell created a process for each pipeline stage and connected selected file descriptors using pipes.':
            stage?.usage?'The shell forked an external program and recorded its exit and resource usage when it was reaped.':'Shell built-ins can update the working directory or environment within the shell process.'}</p>
          {record.background&&<p>Background jobs run in a separate process group while the shell continues reading input.</p>}
          {record.stages.some(item=>Object.values(item.files).some(fd=>fd.kind==='file'))&&<p>A file redirection replaces a standard file descriptor before the program starts.</p>}
        </div></div>}
      </div>
    </>}
  </Panel>
}
