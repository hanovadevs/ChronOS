import { useCallback, useEffect, useState } from 'react'
import { ArrowDownToLine, BarChart3, Printer, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { Empty, Field, number, PageHeader, Panel, Table } from '../components/ui'
import { api } from '../services/api'
import { algorithms, type Comparison, type ComparisonRow, type SavedExperiment, type Workspace } from '../services/types'

const categories = {
  scheduling:'CPU scheduling',paging:'Page replacement',memory:'Memory allocation',
  synchronization:'Synchronization',branches:'Branches',saved:'Saved experiments',
}
type Category = keyof typeof categories
const fields = {
  scheduling: [['waiting','Avg. waiting','ticks'],['turnaround','Avg. turnaround','ticks'],['response','Avg. response','ticks'],
    ['utilization','CPU utilization','%'],['throughput','Throughput','processes/tick'],['switches','Context switches','']],
  paging: [['faults','Page faults',''],['hits','Page hits',''],['faultRate','Fault rate','%'],['references','References','']],
  memory: [['peakExternal','Peak external fragmentation','KiB'],['peakInternal','Peak internal fragmentation','KiB'],
    ['allocationWaits','Allocation waits',''],['completed','Completed processes','']],
  synchronization: [['operations','Completed operations',''],['violations','Invariant violations',''],['lostUpdates','Lost writes',''],
    ['waitStreak','Longest wait streak','turns'],['deadlock','Deadlock detected','']],
  branches: [['waiting','Avg. waiting','ticks'],['turnaround','Avg. turnaround','ticks'],['response','Avg. response','ticks'],['utilization','CPU utilization','%'],
    ['throughput','Throughput','processes/tick'],['switches','Context switches',''],['faultRate','Page fault rate','%'],
    ['resourceUtilization','Resource utilization','%'],['deadlocks','Deadlock events','']],
  saved: [['waiting','Avg. waiting','ticks'],['turnaround','Avg. turnaround','ticks'],['response','Avg. response','ticks'],['utilization','CPU utilization','%'],
    ['throughput','Throughput','processes/tick'],['switches','Context switches',''],['faultRate','Page fault rate','%'],
    ['resourceUtilization','Resource utilization','%'],['deadlocks','Deadlock events','']],
}
const nameOf = (row:ComparisonRow) => row.algorithm ? row.name : algorithms[row.name as keyof typeof algorithms] ?? ({first:'First Fit',best:'Best Fit',worst:'Worst Fit',
  fifo:'FIFO',lru:'LRU',optimal:'Optimal',safe:'Synchronized',unsafe:'Unsynchronized'}[row.name]) ?? row.name
export function Analytics({workspace,initial}: {workspace:Workspace;initial:string}) {
  const [kind,setKind]=useState<Category>(initial in categories?initial as Category:'scheduling')
  const [metric,setMetric]=useState('')
  const [baselineIndex,setBaselineIndex]=useState(0)
  const [result,setResult]=useState<Comparison>()
  const [saved,setSaved]=useState<SavedExperiment[]>([])
  const [choices,setChoices]=useState<number[]>([])
  const [waiting,setWaiting]=useState(true)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(kind!=='saved')return
    let stale=false
    void api.experiments().then(items=>{if(!stale){setSaved(items);setChoices(old=>old.length?old:items.slice(0,2).map(item=>item.id))}})
      .catch(reason=>{if(!stale)setError(String(reason))})
    return ()=>{stale=true}
  },[kind])
  const run=useCallback(async (signal:{stale:boolean})=>{
    setWaiting(true);setError('')
    try{
      const next=await api.analysis(kind,kind==='saved'?choices:undefined)
      if(!signal.stale)setResult(next)
    }catch(reason){if(!signal.stale){setResult(undefined);setError(String(reason))}}
    finally{if(!signal.stale)setWaiting(false)}
  },[kind,choices])
  useEffect(()=>{
    const signal={stale:false}
    void run(signal)
    return ()=>{signal.stale=true}
  },[run,workspace.index,workspace.active,workspace.experiment,workspace.state.time,workspace.name])
  const options=fields[kind]
  const [key,label,unit]=options.find(option=>option[0]===metric)??options[0]
  const rows=result?.kind===kind ? result.rows : []
  const metricValue=(r:ComparisonRow,k:string)=>{
    if(['waiting','turnaround','response'].includes(k)&&r.metrics.completed===0)return undefined
    const result=r.metrics[k]
    return typeof result==='number'?result:undefined
  }
  const maximum=Math.max(1,...rows.map(r=>metricValue(r,key)??0))
  const eligible=rows.filter(r=>metricValue(r,key)!==undefined)
  const lowerIsBetter=['waiting','turnaround','response','faults','faultRate','violations','lostUpdates','waitStreak','deadlock','deadlocks','peakExternal','peakInternal','allocationWaits'].includes(key)
  const higherIsBetter=['completed','hits','operations','utilization','throughput'].includes(key)
  const best=eligible.length>1&&(lowerIsBetter||higherIsBetter)?eligible.reduce((a,b)=>{
    const first=metricValue(a,key)??0, second=metricValue(b,key)??0
    return lowerIsBetter?first<=second?a:b:first>=second?a:b
  }):undefined
  const baseline=eligible[baselineIndex]??eligible[0]
  const delta=best&&baseline?(metricValue(best,key)??0)-(metricValue(baseline,key)??0):0
  function exportComparison() {
    const csv=(value:unknown)=>`"${String(value??'').replace(/^[=+@\-]/,match=>"'"+match).replaceAll('"','""')}"`
    const content=[['Configuration',...options.map(o=>o[1])].map(csv).join(','),
      ...rows.map(row=>[nameOf(row),...options.map(o=>metricValue(row,o[0]))].map(csv).join(','))].join('\r\n')
    const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}))
    const link=document.createElement('a')
    link.href=url;link.download=`chronos-${kind}.csv`;link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <>
    <PageHeader tag="Analysis / Benchmarks" title="Analytics" description="Compare measured performance using common workloads or recorded branch heads."
      actions={<><button className="button" disabled={!rows.length||waiting} onClick={exportComparison}><ArrowDownToLine size={16}/> CSV</button>
        <button className="button" onClick={()=>window.print()}><Printer size={16}/> Print summary</button></>}/>
    <div className="tabs instrument-tabs" aria-label="Benchmark category">{Object.entries(categories).map(([id,title])=><button key={id} aria-pressed={id===kind}
      onClick={()=>{setMetric('');setBaselineIndex(0);setKind(id as Category)}}>{title}</button>)}</div>
    {kind==='saved'&&<div className="filter-bar">{saved.length?saved.map(item=><label className="check-field" key={item.id}><input type="checkbox" checked={choices.includes(item.id)}
      onChange={e=>{const checked=e.currentTarget.checked;setChoices(old=>checked?[...old,item.id]:old.filter(id=>id!==item.id))}}/>{item.name}</label>):<span>Save experiments to compare their recorded revisions.</span>}</div>}
    <div className="workspace-columns analytics-workbench"><Panel title={label} icon={BarChart3} subtitle={categories[kind]} className="analytics-panel"
      action={<span className="technical muted">{rows.length} configurations</span>}>
      {error?<Empty>{error}</Empty>:waiting?<Empty>Calculating results…</Empty>:!rows.length?<Empty>No configurations selected.</Empty>:<>
        <div className="comparison-chart" role="group" aria-label={`${label} comparison chart`}><div className="comparison-bar comparison-axis" aria-hidden="true">
          <span>Configuration</span><div><code>0</code><code>{number(maximum/2,2)}</code><code>{number(maximum,2)}</code></div><code>{unit||'Value'}</code></div>{rows.map((row,i)=>{
          const value=metricValue(row,key)
          return <div className={`comparison-bar ${row===baseline?'baseline-result':''}`} key={i}><span>{nameOf(row)}</span><div className="bar-track" title={value===undefined?'Unavailable':`${value} ${unit}`}>
            <svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0V20 M25 0V20 M50 0V20 M75 0V20 M100 0V20"/></svg>
            <i style={{width:`${100*(value??0)/maximum}%`}} className={row===best?'best-bar':''}/></div>
            <code>{value===undefined?'—':`${number(value,3)}${unit?' '+unit:''}`}</code></div>
        })}</div>
        {best&&baseline&&delta!==0&&<div className="comparison-note">{nameOf(best)} recorded {number(Math.abs(delta),3)} {unit} {delta<0?'less':'more'} than {nameOf(baseline)} on this metric.
          {kind==='branches'&&best.algorithm&&baseline.algorithm&&` Their branch heads use ${algorithms[best.algorithm]} and ${algorithms[baseline.algorithm]}.`}</div>}
      </>}
    </Panel>
    <Panel title="Analysis controls" icon={SlidersHorizontal}><div className="inspector-body analysis-controls">
      <Field label="Comparison metric"><select value={key} onChange={event=>{setMetric(event.currentTarget.value);setBaselineIndex(0)}}>
        {options.map(([key,title])=><option value={key} key={key}>{title}</option>)}</select></Field>
      <Field label="Baseline configuration"><select disabled={!eligible.length} value={eligible[baselineIndex]?baselineIndex:0}
        onChange={event=>setBaselineIndex(Number(event.currentTarget.value))}>{eligible.length?eligible.map((row,index)=><option key={index} value={index}>{nameOf(row)}</option>):<option value={0}>Awaiting results</option>}</select></Field>
      <dl className="kv"><div><dt>Revision</dt><dd>{workspace.index}</dd></div><div><dt>Virtual tick</dt><dd>{workspace.state.time}</dd></div></dl>
      {best&&<div className="analysis-result"><div className="eyebrow">{lowerIsBetter?'Lowest measured':'Highest measured'}</div><strong>{nameOf(best)}</strong>
        <span>{number(metricValue(best,key)??0,3)} {unit}</span></div>}
      <button className="button small" disabled={waiting||workspace.playing} onClick={()=>void run({stale:false})}><RefreshCw size={14}/> Recalculate</button>
    </div></Panel></div>
    {!waiting&&rows.length>0&&<Panel title="Benchmark results" subtitle={categories[kind]} className="benchmark-results">
      <Table id={row=>rows.indexOf(row)} rows={rows} columns={[
        {key:'name',label:'Configuration',cell:row=><><strong>{nameOf(row)}</strong>{row.processCount!==undefined&&<small className="block muted">
          {row.metrics.completed}/{row.processCount} completed{row.algorithm?` · ${row.algorithm}`:''}</small>}</>},
        ...options.map(([id,title,unit])=>({key:id,label:unit?`${title} (${unit})`:title,numeric:true,
          cell:(row:ComparisonRow)=>{const value=metricValue(row,id);return value===undefined?'—':number(value,3)},sort:(row:ComparisonRow)=>metricValue(row,id)??-1})),
      ]}/>
    </Panel>}
    <Panel title="Selected revision" subtitle={`${workspace.name} · t = ${workspace.state.time}`}
      action={<a className="button small" href="/api/export/json" download="chronos-results.json"><ArrowDownToLine size={15}/> JSON results</a>}>
      <Table id={row=>row.pid} rows={workspace.metrics.processes} columns={[
        {key:'process',label:'Process',cell:row=>`P${row.pid} · ${row.name}`},
        ...(['waiting','response','turnaround','completion'] as const).map(key=>({key,label:key.charAt(0).toUpperCase()+key.slice(1),numeric:true,
          cell:(row:Workspace['metrics']['processes'][number])=>row[key]<0?'—':row[key],sort:(row:Workspace['metrics']['processes'][number])=>row[key]})),
      ]}/>
    </Panel>
  </>
}
