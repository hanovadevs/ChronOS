import { useCallback, useEffect, useRef, useState } from 'react'
import { Archive, ArrowDownToLine, ArrowRight, Copy, Cpu, Database, FileUp, FolderOpen, GitBranch, HardDrive, MoreHorizontal, Pencil, Save, Search, Trash2, Workflow } from 'lucide-react'
import { Dialog, Empty, Field, PageHeader, Panel, Table, number } from '../components/ui'
import { Menu } from '../components/Menu'
import { api, type Execute } from '../services/api'
import type { SavedExperiment, Workspace } from '../services/types'

export const presets = [
  {key:'mixed',group:'Scheduling',name:'Mixed interactive workload',detail:'Five workloads with overlapping arrivals, CPU bursts, and I/O.',icon:Cpu},
  {key:'textbook',group:'Scheduling',name:'Textbook scheduling',detail:'Four staggered arrivals for tracing preemption and response time.',icon:Cpu},
  {key:'memory',group:'Memory',name:'Contiguous allocation',detail:'Competing memory requests in a constrained 512 KiB address space.',icon:HardDrive},
  {key:'paging',group:'Memory',name:'Page replacement',detail:'A 13-reference sequence for comparing FIFO, LRU, and Optimal.',icon:HardDrive},
  {key:'circular',group:'Concurrency',name:'Circular wait',detail:'Two workers wait on each other’s single-instance locks.',icon:Workflow},
  {key:'synchronization',group:'Concurrency',name:'Dining philosophers',detail:'Five threads acquire forks without an ordering rule.',icon:Workflow},
  {key:'empty',group:'Custom',name:'Blank workload',detail:'Configure your own processes, resources, and memory.',icon:FolderOpen},
]
export function SaveDialog({workspace,execute,close}: {workspace:Workspace;execute:Execute;close:()=>void}) {
  return <Dialog title="Save experiment" submitLabel="Save experiment" onClose={close}
    onSubmit={data=>execute(()=>api.save(String(data.get('name')).trim(),data.get('copy')==='on'),'Experiment saved',true)}>
    <Field label="Experiment name"><input name="name" maxLength={60} defaultValue={workspace.name} required/></Field>
    {workspace.experiment>0&&<label className="check-field"><input name="copy" type="checkbox"/> Save as a separate experiment</label>}
    <p>Includes snapshots, branches, checkpoints, and the selected revision.</p>
  </Dialog>
}
export function Experiments({workspace,execute,save,navigate}: {workspace:Workspace;execute:Execute;save:()=>void;navigate:(page:string)=>void}) {
  const [saved,setSaved]=useState<SavedExperiment[]>([])
  const [selected,setSelected]=useState<SavedExperiment>()
  const [mode,setMode]=useState<'rename'|'duplicate'|'delete'|'open'>()
  const [preset,setPreset]=useState<(typeof presets)[number]>()
  const [imported,setImported]=useState<{name:string;configuration:object}>()
  const [error,setError]=useState('')
  const [query,setQuery]=useState('')
  const [view,setView]=useState<'saved'|'presets'>('saved')
  const [savedFilter,setSavedFilter]=useState('all')
  const [presetGroup,setPresetGroup]=useState('all')
  const [groupDates,setGroupDates]=useState(false)
  const file=useRef<HTMLInputElement>(null)
  const refresh=useCallback(async()=>{
    try{setSaved(await api.experiments());setError('')}catch(reason){setError(String(reason))}
  },[])
  useEffect(()=>{void refresh()},[refresh,workspace.experiment,workspace.name])
  const select=(item:SavedExperiment,mode:'rename'|'duplicate'|'delete'|'open')=>{setSelected(item);setMode(mode)}
  const groups=[...new Set(presets.map(preset=>preset.group))]
  const matches=(value:string)=>query.toLowerCase().trim().split(/\s+/).every(term=>value.toLowerCase().includes(term))
  const filteredSaved=saved.filter(item=>matches(item.name)&&(savedFilter==='all'||item.id===workspace.experiment))
  const filteredPresets=presets.filter(item=>matches(`${item.name} ${item.group} ${item.detail}`)&&(presetGroup==='all'||item.group===presetGroup))
  function renderSaved(rows:SavedExperiment[]) {
    return <Table rows={rows} id={r=>r.id} selected={workspace.experiment} empty="No saved experiments match this view." columns={[
      {key:'name',label:'Experiment',cell:r=><button className="library-entry" onClick={()=>select(r,'open')} aria-label={r.name}><Database size={15}/>
        <strong>{r.name}</strong>{workspace.experiment===r.id&&<small>Active</small>}</button>,sort:r=>r.name},
      {key:'updated',label:'Updated (UTC)',cell:r=><code>{r.updated}</code>,sort:r=>r.updated},
      {key:'size',label:'Size',cell:r=>`${number(r.bytes/1024)} KiB`,sort:r=>r.bytes,numeric:true},
      {key:'actions',label:'',cell:r=><Menu label={`Actions for ${r.name}`} className="row-menu" chevron={false} items={[
        {id:'open',label:'Open',icon:FolderOpen,action:()=>select(r,'open')},
        {id:'rename',label:'Rename',icon:Pencil,action:()=>select(r,'rename')},
        {id:'duplicate',label:'Duplicate',icon:Copy,action:()=>select(r,'duplicate')},
        {id:'delete',label:'Delete',icon:Trash2,danger:true,action:()=>select(r,'delete')},
      ]}><MoreHorizontal size={17}/></Menu>},
    ]}/>
  }
  return <>
    <PageHeader tag="Workspace / Local storage" title="Experiments" description="Open a preset, build a custom workload, or restore a saved execution history."
      actions={<><button className="button" onClick={()=>file.current?.click()}><FileUp size={16}/> Import JSON</button>
        <button className="button primary" onClick={save}><Save size={16}/> Save experiment</button></>}/>
    <input ref={file} type="file" hidden accept=".json,application/json" onChange={async event=>{
      const input=event.currentTarget, selected=input.files?.[0]
      input.value=''
      if(!selected)return
      try{
        if(selected.size>5_000_000)throw new Error('Choose an experiment JSON file smaller than 5 MB.')
        const data=JSON.parse(await selected.text())
        if(!data||typeof data!=='object'||Array.isArray(data)|| (data.schema!==undefined&&data.schema!==1))throw new Error('Unsupported experiment configuration.')
        const configuration=data.configuration??data
        if(!configuration||typeof configuration!=='object'||Array.isArray(configuration)
          || !['policy','processes','memory','paging','resources','sync'].some(key=>key in configuration))throw new Error('The file contains no recognized ChronOS configuration.')
        setImported({name:typeof data.name==='string'?data.name.slice(0,60):'Imported experiment',configuration})
        setError('')
      }catch(reason){setError(String(reason))}
    }}/>
    {error&&<div className="inline-notice" role="alert">{error}</div>}
    <div className="workspace-columns library-workbench"><div className="column-stack">
      <Panel title="Experiment library" icon={Archive} subtitle="Saved histories and workload templates">
        <div className="tabs instrument-tabs library-tabs" aria-label="Experiment collection">
          <button aria-pressed={view==='saved'} onClick={()=>setView('saved')}><Database size={15}/> Saved <small>{saved.length}</small></button>
          <button aria-pressed={view==='presets'} onClick={()=>setView('presets')}><FolderOpen size={15}/> Presets <small>{presets.length}</small></button>
        </div>
        <div className="filter-bar"><label className="search-field"><Search size={15}/><input type="search" aria-label="Search experiment library"
          placeholder={view==='saved'?'Search saved experiments':'Search workload presets'} value={query} onChange={event=>setQuery(event.currentTarget.value)}/></label>
          {view==='saved'?<><select aria-label="Filter saved experiments" value={savedFilter} onChange={event=>setSavedFilter(event.currentTarget.value)}>
            <option value="all">All saved</option><option value="active">Active experiment</option></select>
            <label className="check-field"><input type="checkbox" checked={groupDates} onChange={event=>setGroupDates(event.currentTarget.checked)}/> Group by date</label></>:
            <select aria-label="Filter workload presets" value={presetGroup} onChange={event=>setPresetGroup(event.currentTarget.value)}><option value="all">All topics</option>
              {groups.map(group=><option key={group}>{group}</option>)}</select>}
        </div>
        {view==='saved' ? groupDates&&filteredSaved.length ? [...new Set(filteredSaved.map(item=>item.updated.slice(0,10)))].map(day=><div key={day}>
          <div className="library-group">{day} UTC</div>{renderSaved(filteredSaved.filter(item=>item.updated.startsWith(day)))}</div>) : saved.length?renderSaved(filteredSaved):
            <><Empty>Save the current workspace to add its history to this library.</Empty><div className="library-group">Start with a preset</div>
              <div className="preset-list">{[presets[0],presets[2],presets[4]].map(item=><button key={item.key} onClick={()=>setPreset(item)}>
                <item.icon size={17}/><span><strong>{item.name}</strong><small>{item.detail}</small></span><ArrowRight size={16}/></button>)}</div></>:
          filteredPresets.length?groups.filter(group=>filteredPresets.some(item=>item.group===group)).map(group=><div key={group} className="preset-group">
            <div className="library-group">{group}</div><div className="preset-list">{filteredPresets.filter(item=>item.group===group).map(item=><button key={item.key} onClick={()=>setPreset(item)}>
              <item.icon size={17}/><span><strong>{item.name}</strong><small>{item.detail}</small></span><ArrowRight size={16}/></button>)}</div>
          </div>):<Empty>No presets match this search.</Empty>}
      </Panel>
    </div><div className="column-stack"><Panel title="Current workspace" icon={GitBranch}><div className="inspector-body">
        <h3>{workspace.name}</h3><dl className="kv"><div><dt>Processes</dt><dd>{workspace.state.processes.length}</dd></div>
          <div><dt>Execution branches</dt><dd>{workspace.branches.length}</dd></div><div><dt>Checkpoints</dt><dd>{workspace.checkpoints.length}</dd></div></dl>
        <div className="library-links"><a download="chronos-results.json" href="/api/export/json"><ArrowDownToLine size={15}/> Export JSON</a>
          <a download="chronos-processes.csv" href="/api/export/csv"><ArrowDownToLine size={15}/> Export process CSV</a></div>
      </div></Panel><Panel title="Start an experiment" icon={FolderOpen}><div className="inspector-body library-links">
        <button onClick={()=>{setQuery('');setView('presets')}}><Archive size={15}/> Browse workload presets</button>
        <button onClick={()=>setPreset(presets.at(-1))}><Cpu size={15}/> Open a blank workload</button>
      </div></Panel></div></div>
    {preset&&<Dialog title={`Load ${preset.name}?`} submitLabel="Load workload" onClose={()=>setPreset(undefined)} onSubmit={async()=>{
      const result=await execute(()=>api.init({preset:preset.key,name:preset.name}),'Workload loaded')
      if(result)navigate(({memory:'memory',paging:'memory',circular:'deadlocks',synchronization:'synchronization'} as Record<string,string>)[preset.key]??'cpu')
      return result
    }}><p>This replaces the active workspace. Saved experiments remain available in SQLite.</p></Dialog>}
    {imported&&<Dialog title="Import configuration" submitLabel="Import experiment" onClose={()=>setImported(undefined)}
      onSubmit={async()=>{const result=await execute(()=>api.init(imported),'Configuration imported');if(result)navigate('cpu');return result}}>
      <p>Import the configuration for <strong>{imported.name}</strong> as a new simulation. Save the current workspace first to keep its history.</p>
    </Dialog>}
    {selected&&mode&&<Dialog title={`${mode.charAt(0).toUpperCase()+mode.slice(1)} ${selected.name}`} submitLabel={mode.charAt(0).toUpperCase()+mode.slice(1)}
      onClose={()=>setMode(undefined)} onSubmit={async data=>{
        const name=String(data.get('name')).trim()
        let result=true
        if(mode==='duplicate')await api.duplicate(selected.id,name)
        else if(mode==='rename')result=await execute(()=>api.rename(selected.id,name))
        else if(mode==='delete')result=await execute(()=>api.remove(selected.id),'Experiment deleted')
        else if(mode==='open'){result=await execute(()=>api.open(selected.id),'Experiment opened',true);if(result)navigate('replay')}
        await refresh()
        return result
      }}>
      {(mode==='rename'||mode==='duplicate')?<Field label="Experiment name"><input name="name" required maxLength={60}
        defaultValue={mode==='duplicate'?(selected.name+' copy').slice(0,60):selected.name}/></Field>:
        mode==='delete'?<p>This permanently deletes the stored history and all of its branches from SQLite.</p>:<Empty>This replaces the current workspace with the saved revision.</Empty>}
    </Dialog>}
  </>
}
