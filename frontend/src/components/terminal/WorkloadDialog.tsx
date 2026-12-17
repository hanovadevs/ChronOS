import { Dialog, Field, list } from '../ui'
import { api, type Execute } from '../../services/api'
import type { TerminalObservation, WorkloadDraft } from '../../services/terminal'

export function WorkloadDialog({draft,close,execute,imported,link}:{
  draft:WorkloadDraft; close:()=>void;execute:Execute;imported:()=>void;link?:(experiment:number)=>Promise<void>
}) {
  return <Dialog title="Create simulation workload" submitLabel="Open in Simulation Studio" onClose={close} onSubmit={async form=>{
    const name=String(form.get('name')).trim()
    if(!name)throw new Error('Give this workload a name')
    const processes=draft.processes.map((item,index)=>{
      const bursts=list(String(form.get(`bursts-${index}`)))
      if(!bursts.length||bursts.length%2===0||bursts.length>31||bursts.some(burst=>burst<1||burst>500))
        throw new Error(`Stage ${index+1} needs alternating CPU and I/O bursts, ending in CPU (1–500 ticks per burst).`)
      const processName=String(form.get(`name-${index}`)).trim()
      if(!processName)throw new Error(`Stage ${index+1} needs a process name.`)
      return {name:processName,arrival:Number(form.get(`arrival-${index}`)),priority:Number(form.get(`priority-${index}`)),
        memory:Number(form.get(`memory-${index}`)),bursts,parent:0}
    })
    const terminalObservation:TerminalObservation={command:draft.command,commandId:draft.commandId,session:draft.session,group:draft.group,
      processes:draft.processes.map(item=>item.evidence),dependencies:draft.dependencies}
    const memory=Math.min(1048576,Math.max(1024,processes.reduce((sum,process)=>sum+process.memory,0)))
    let savedId=0
    const save=form.get('save')==='on'
    const result=await execute(async()=>{
      const fresh=await api.init({name,save,configuration:{processes,memory:{total:memory},terminalObservation}})
      savedId=fresh.experiment
      return fresh
    },save?'Terminal workload imported and saved':'Terminal workload imported',save)
    if(result){
      if(savedId&&link)await link(savedId)
      imported()
    }
    return result
  }}>
    <p>This replaces the active simulation. Observed Linux data is retained as provenance. Every simulation parameter below is an editable estimate.</p>
    <Field label="Experiment name"><input name="name" maxLength={60} defaultValue={`Terminal · ${draft.processes[0]?.name??'workload'}`.slice(0,60)} required/></Field>
    <div className="terminal-draft-list">{draft.processes.map((process,index)=><fieldset key={index}>
      <legend>Stage {index+1} · {process.name}</legend>
      <p className="technical">Observed PID {process.evidence.pid??'unavailable'} · CPU {process.evidence.cpuMs===null?'unavailable':`${process.evidence.cpuMs.toFixed(3)} ms`} · RSS {process.evidence.maxRssKiB===null?'unavailable':`${process.evidence.maxRssKiB} KiB`}</p>
      <div className="form-grid">
        <Field label={`Process name ${index+1}`}><input name={`name-${index}`} defaultValue={process.name} required maxLength={60}/></Field>
        <Field label={`Arrival tick ${index+1}`}><input type="number" name={`arrival-${index}`} defaultValue={process.arrival} min={0} max={5000} required/></Field>
        <Field label={`CPU / I/O bursts ${index+1}`}><input name={`bursts-${index}`} defaultValue={process.bursts.join(', ')} required/></Field>
        <Field label={`Memory KiB ${index+1}`}><input type="number" name={`memory-${index}`} min={1} max={1048576} defaultValue={process.memory} required/></Field>
        <Field label={`Priority ${index+1}`}><input type="number" name={`priority-${index}`} min={0} max={99} defaultValue={process.priority} required/></Field>
      </div>
    </fieldset>)}</div>
    <label className="check-field"><input type="checkbox" name="save"/> Save this workload as a new experiment</label>
  </Dialog>
}
