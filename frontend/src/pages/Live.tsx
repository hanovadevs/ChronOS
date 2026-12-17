import { useEffect, useMemo, useState } from 'react'
import { Activity, ChevronDown, ChevronRight, CircuitBoard, Cpu, GitFork, HardDrive, Radio, Search } from 'lucide-react'
import { Empty, Field, number, PageHeader, Panel, Table } from '../components/ui'
import { usePreference } from '../hooks/workspace'
import { api } from '../services/api'
import type { LiveProcess, MonitorReading } from '../services/types'

type Point={time:number;cpu:number|null;memory:number|null}
type ProcessRow=LiveProcess&{depth:number;hasChildren:boolean}
const storage=(kb:number|null)=>kb===null?'—':kb>=1048576?`${number(kb/1048576,2)} GiB`:`${number(kb/1024,1)} MiB`
const percent=(value:number|null)=>value===null?'—':`${number(value)}%`
const used=(total:number|null,available:number|null)=>total===null||available===null?null:Math.max(0,total-available)
const states:Record<string,string>={R:'Running',S:'Sleeping',D:'Disk sleep',I:'Idle',T:'Stopped',t:'Tracing',Z:'Zombie',X:'Dead',P:'Parked'}
function asTree(processes:LiveProcess[],matches:LiveProcess[],collapsed:number[],filtering:boolean):ProcessRow[] {
  const known=new Map(processes.map(process=>[process.pid,process]))
  const visible=new Set(matches.map(process=>process.pid))
  if(filtering)for(const match of matches){
    let parent=known.get(match.parent)
    while(parent&&!visible.has(parent.pid)){visible.add(parent.pid);parent=known.get(parent.parent)}
  }
  const children=new Map<number,LiveProcess[]>()
  for(const process of processes){
    if(!visible.has(process.pid))continue
    const parent=visible.has(process.parent)&&process.parent!==process.pid?process.parent:0
    const list=children.get(parent)??[]
    list.push(process);children.set(parent,list)
  }
  const visited=new Set<number>(),result:ProcessRow[]=[]
  function visit(process:LiveProcess,depth:number,isVisible:boolean){
    if(visited.has(process.pid))return
    visited.add(process.pid)
    const descendants=children.get(process.pid)??[]
    if(isVisible)result.push({...process,depth,hasChildren:descendants.length>0})
    const showChildren=isVisible&&(filtering||!collapsed.includes(process.pid))
    for(const child of descendants)visit(child,depth+1,showChildren)
  }
  for(const top of children.get(0)??[])visit(top,0,true)
  for(const process of processes)if(visible.has(process.pid))visit(process,0,true)
  return result
}
function UtilizationChart({points}:{points:Point[]}) {
  const [selected,setSelected]=useState<number>()
  const first=points[0]?.time??0, last=points.at(-1)?.time??first
  const x=(point:Point)=>42+646*(point.time-first)/Math.max(last-first,1)
  const y=(value:number)=>126-98*Math.min(100,Math.max(0,value))/100
  const focus=points[Math.min(selected??(points.length-1),points.length-1)]
  function path(key:'cpu'|'memory'){
    let drawing=false, result=''
    for(const point of points){
      const value=point[key]
      if(value===null){drawing=false;continue}
      result+=`${drawing?'L':'M'}${x(point)} ${y(value)}`;drawing=true
    }
    return result
  }
  return <div className="host-chart">
    <svg viewBox="0 0 710 151" role="img" aria-label="Measured kernel CPU and physical memory usage over time"
      onPointerMove={event=>{
        if(!points.length)return
        const bounds=event.currentTarget.getBoundingClientRect()
        const target=710*(event.clientX-bounds.left)/bounds.width
        const nearest=points.reduce((a,point,i)=>Math.abs(x(point)-target)<Math.abs(x(points[a])-target)?i:a,0)
        setSelected(nearest)
      }} onPointerLeave={()=>setSelected(undefined)}>
      {[0,25,50,75,100].map(value=><g key={value}><line x1="42" x2="688" y1={y(value)} y2={y(value)}/><text x="7" y={y(value)+3}>{value}%</text></g>)}
      <path d={path('cpu')} className="host-cpu"/><path d={path('memory')} className="host-memory"/>
      {focus&&<><line className="host-cursor" x1={x(focus)} x2={x(focus)} y1="24" y2="128"/>
        {focus.cpu!==null&&<circle className="host-cpu-dot" cx={x(focus)} cy={y(focus.cpu)} r="3"/>}
        {focus.memory!==null&&<circle className="host-memory-dot" cx={x(focus)} cy={y(focus.memory)} r="3"/>}
        <text x="42" y="144">{new Date(first).toLocaleTimeString()}</text>
        <text x="688" y="144" textAnchor="end">{new Date(last).toLocaleTimeString()}</text></>}
    </svg>
    <div className="host-chart-key"><span><i/>CPU <strong>{percent(focus?.cpu??null)}</strong></span><span><i/>Physical memory <strong>{percent(focus?.memory??null)}</strong></span>
      <input type="range" aria-label="Inspect kernel chart sample" min={0} max={Math.max(1,points.length-1)}
        disabled={points.length<2} value={Math.max(0,Math.min(selected??points.length-1,points.length-1))} onChange={event=>setSelected(Number(event.currentTarget.value))}/>
    </div>
  </div>
}
export function Live({initialPid}:{initialPid?:number}={}) {
  const [reading,setReading]=useState<MonitorReading>()
  const [error,setError]=useState('')
  const [interval,setIntervalPreference]=usePreference<string>('refresh','1500')
  const [series,setSeries]=useState<Point[]>([])
  const [search,setSearch]=useState(initialPid?String(initialPid):'')
  const [filter,setFilter]=useState('')
  const [activeOnly,setActiveOnly]=useState(false)
  const [tree,setTree]=useState(false)
  const [collapsed,setCollapsed]=useState<number[]>([])
  const [pid,setPid]=useState(initialPid??0)
  const [page,setPage]=useState(0)
  useEffect(()=>{if(initialPid){setPid(initialPid);setSearch(String(initialPid));setPage(0)}},[initialPid])
  useEffect(()=>{
    let cancelled=false,busy=false
    const refresh=async()=>{
      if(busy)return
      busy=true
      try{
        const result=await api.live()
        if(cancelled)return
        setReading(result);setError('')
        if(result.supported){
          const {total,available}=result.memory
          const memory=total&&available!==null?100*(total-available)/total:null
          setSeries(old=>[...old.slice(-59),{time:Date.now(),cpu:result.cpu,memory}])
        }
      }catch(reason){if(!cancelled){setError(String(reason));setReading(undefined)}}
      finally{busy=false}
    }
    void refresh()
    const timer=window.setInterval(()=>void refresh(),Number(interval))
    return()=>{cancelled=true;window.clearInterval(timer)}
  },[interval])
  const processes=reading?.supported?reading.processes:undefined
  const filtering=Boolean(search.trim()||filter||activeOnly)
  const rows=useMemo(()=>{
    if(!processes)return []
    const tokens=search.toLowerCase().trim().split(/\s+/).filter(Boolean)
    const matching=processes.filter(process=>(!filter||filter===process.state)&&(!activeOnly||(process.cpu??0)>0)
      &&tokens.every(token=>`${process.pid} ${process.parent} ${process.name}`.toLowerCase().includes(token)))
    return tree?asTree(processes,matching,collapsed,filtering):matching.map(process=>({...process,depth:0,hasChildren:false}))
  },[processes,search,filter,activeOnly,tree,collapsed,filtering])
  const index=Math.min(page,Math.max(0,Math.ceil(rows.length/30)-1))
  const process=processes?.find(item=>item.pid===pid)
  return <>
    <PageHeader tag="Observation / Linux" title="Live System" description="Inspect kernel utilization, process hierarchies, and resident memory."
      actions={<Field label="Refresh interval"><select value={interval} onChange={e=>setIntervalPreference(e.currentTarget.value)}>
        <option value="500">500 ms</option><option value="1500">1.5 seconds</option><option value="3000">3 seconds</option><option value="5000">5 seconds</option></select></Field>}/>
    {!reading?.supported?<Panel title="Linux monitoring" icon={Radio}><Empty>{error||(reading?`${reading.environment}. ${reading.reason}`:'Reading kernel counters…')}</Empty></Panel>:<>
      <div className="host-overview">
        <Panel title="Kernel samples" icon={Activity} subtitle={`${reading.environment} · ${reading.kernel}`} className="host-console">
          <UtilizationChart points={series}/>
        </Panel>
        <Panel title="Host capacity" icon={Cpu}><div className="inspector-body">
          <dl className="kv"><div><dt>Physical memory</dt><dd>{storage(used(reading.memory.total,reading.memory.available))} / {storage(reading.memory.total)}</dd></div>
            <div><dt>Swap used</dt><dd>{storage(used(reading.memory.swapTotal,reading.memory.swapFree))}</dd></div>
            <div><dt>Uptime</dt><dd>{reading.uptime===null?'—':`${Math.floor(reading.uptime/3600)}h ${Math.floor(reading.uptime/60)%60}m`}</dd></div></dl>
          <div className="eyebrow utilization-title">Per-core activity</div>
          <div className="core-meters live-core-grid">{reading.cores.map(core=><div key={core.name}>
            <span>{core.name.toUpperCase()}</span><div className="meter"><i style={{width:`${core.usage??0}%`}}/></div><strong>{percent(core.usage)}</strong></div>)}</div>
        </div></Panel>
      </div>
      <div className="workspace-columns host-processes">
        <Panel title={tree?'Process tree':'Kernel process table'} subtitle={`${rows.length} visible · ${reading.processes.length} sampled`} icon={tree?GitFork:CircuitBoard}
          action={<button className="button small" onClick={()=>{setTree(!tree);setPage(0)}}>{tree?'Show list':'Show tree'}</button>}>
          <div className="filter-bar explorer-filters"><label className="search-field"><Search size={15}/><input type="search" aria-label="Search Linux processes" placeholder="Name, PID, or parent PID" value={search}
            onChange={e=>{setSearch(e.currentTarget.value);setPage(0)}}/></label>
            <select aria-label="Filter Linux process state" value={filter} onChange={e=>{setFilter(e.currentTarget.value);setPage(0)}}>
              <option value="">All states</option>{Object.entries(states).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
            <label className="check-field"><input type="checkbox" checked={activeOnly} onChange={e=>{setActiveOnly(e.currentTarget.checked);setPage(0)}}/>Active CPU</label>
          </div>
          <Table rows={rows} page={{index,size:30}} id={p=>p.pid} selected={pid} select={p=>setPid(p.pid)} columns={[
            {key:'pid',label:'PID',cell:p=><code>{p.pid}</code>,sort:tree?undefined:p=>p.pid},
            {key:'name',label:'Process',cell:p=><div className="process-tree-label" style={{paddingLeft:Math.min(10,p.depth)*11}}>
              {tree&&p.hasChildren&&!filtering?<button type="button" className="tree-toggle" title={`${collapsed.includes(p.pid)?'Expand':'Collapse'} PID ${p.pid}`}
                aria-label={`${collapsed.includes(p.pid)?'Expand':'Collapse'} PID ${p.pid}`} aria-expanded={!collapsed.includes(p.pid)}
                onClick={e=>{e.stopPropagation();setCollapsed(list=>list.includes(p.pid)?list.filter(id=>id!==p.pid):[...list,p.pid]);setPage(0)}}>
                {collapsed.includes(p.pid)?<ChevronRight size={13}/>:<ChevronDown size={13}/>}</button>:tree?<span/>:null}<strong>{p.name}</strong></div>,sort:tree?undefined:p=>p.name},
            {key:'parent',label:'PPID',cell:p=>p.parent,sort:tree?undefined:p=>p.parent,numeric:true},
            {key:'state',label:'State',cell:p=><code title={states[p.state]??p.state}>{p.state}</code>},
            {key:'threads',label:'Threads',cell:p=>p.threads,sort:tree?undefined:p=>p.threads,numeric:true},
            {key:'cpu',label:'CPU',cell:p=>percent(p.cpu),sort:tree?undefined:p=>p.cpu??-1,numeric:true},
            {key:'rss',label:'RSS',cell:p=>storage(p.rss),sort:tree?undefined:p=>p.rss??-1,numeric:true},
          ]}/>
          <div className="pagination"><button className="button small" disabled={index===0} onClick={()=>setPage(index-1)}>Previous</button>
            <small>Page {index+1} / {Math.max(1,Math.ceil(rows.length/30))}</small>
            <button className="button small" disabled={(index+1)*30>=rows.length} onClick={()=>setPage(index+1)}>Next</button></div>
        </Panel>
        <Panel title="Linux process inspector" icon={CircuitBoard}>{process?<div className="inspector-body"><h3>{process.name}</h3><dl className="kv">
            <div><dt>PID / PPID</dt><dd>{process.pid} / {process.parent}</dd></div><div><dt>Kernel state</dt><dd>{states[process.state]??process.state}</dd></div>
            <div><dt>Threads</dt><dd>{process.threads}</dd></div><div><dt>CPU utilization</dt><dd>{percent(process.cpu)}</dd></div>
            <div><dt>Resident memory</dt><dd>{storage(process.rss)}</dd></div></dl></div>:
            <Empty>{pid?'This process exited or is no longer visible.':'Select a PID to inspect its current counters.'}</Empty>}</Panel>
      </div>
    </>}
  </>
}
