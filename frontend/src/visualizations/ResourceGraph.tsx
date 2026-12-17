import { useId } from 'react'
import { processColor } from '../components/ui'
import type { Process, ResourceReport, ResourceType } from '../services/types'
import { DiagramView } from './DiagramView'

export function ResourceGraph({processes,resources,report,pid,resource,selectProcess,selectResource}:{
  processes:Process[]; resources:ResourceType[]; report:ResourceReport; pid:number; resource:number
  selectProcess:(pid:number)=>void; selectResource:(index:number)=>void
}) {
  const id=useId()
  const rows=new Map(report.matrix.map(row=>[row.pid,row]))
  const center=(process:Process)=>{
    const row=rows.get(process.pid)
    const neighbors=row?.allocation.flatMap((amount,index)=>amount||row.pending[index]?[index]:[])??[]
    return neighbors.length?neighbors.reduce((a,b)=>a+b,0)/neighbors.length:Infinity
  }
  const ordered=[...processes].sort((a,b)=>center(a)-center(b)||a.pid-b.pid)
  const height=Math.max(232,Math.max(ordered.length,resources.length)*53+46)
  const lane=(index:number,count:number)=>43+(height-50)*(index+1)/(count+1)
  const focus=(process:number,type:number)=>(pid===0||pid===process)&&(resource<0||resource===type)
  return <><DiagramView label="resource graph" className="resource-diagram" minWidth={550}>
    <svg viewBox={`0 0 720 ${height}`} role="group" aria-label="Resource allocation graph">
      <defs>{['request','allocation','deadlock'].map(kind=><marker key={kind} id={`${id}-${kind}`} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
        <path d="M0 0l6 3-6 3z" fill={`var(--diagram-${kind==='allocation'?'assignment':kind})`}/></marker>)}</defs>
      <text x="24" y="23" className="graph-axis-label">PROCESSES</text>
      <text x="524" y="23" className="graph-axis-label">RESOURCE TYPES</text>
      <line x1="22" y1="34" x2="698" y2="34" className="graph-rule"/>
      {ordered.flatMap((process,i)=>{
        const row=rows.get(process.pid)
        if(!row)return []
        return resources.flatMap((type,j)=>{
          const a=lane(i,ordered.length), b=lane(j,resources.length), bad=report.deadlocked.includes(process.pid)
          const dim=focus(process.pid,j)?'':' edge-dim'
          const text=`P${process.pid} · ${type.name}`
          return [
            row.pending[j]>0&&<path key={`q-${process.pid}-${j}`} className={`graph-request ${bad?'graph-deadlock':''}${dim}`}
              d={`M196,${a-6} C340,${a-6} 380,${b-6} 524,${b-6}`} markerEnd={`url(#${id}-${bad?'deadlock':'request'})`}>
              <title>{text} · requesting {row.pending[j]}</title></path>,
            row.allocation[j]>0&&<path key={`a-${process.pid}-${j}`} className={`graph-allocation ${bad?'graph-deadlock':''}${dim}`}
              d={`M524,${b+6} C380,${b+6} 340,${a+6} 196,${a+6}`} markerEnd={`url(#${id}-${bad?'deadlock':'allocation'})`}>
              <title>{text} · holds {row.allocation[j]}</title></path>,
          ]
        })
      })}
      {ordered.map((process,i)=><g key={process.pid} className={`graph-node ${process.pid===pid?'graph-selected':''}`}
        tabIndex={0} role="button" aria-label={`Inspect P${process.pid}`} aria-pressed={process.pid===pid}
        transform={`translate(24,${lane(i,ordered.length)-19})`} onClick={()=>selectProcess(process.pid)}
        onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectProcess(process.pid)}}}>
        <rect width="171" height="38" rx="5"/><circle cx="12" cy="19" r="3.5" fill={processColor(process.pid)}/>
        <text x="22" y="15">P{process.pid} · {process.name.slice(0,16)}</text>
        <text x="22" y="28" className="graph-node-detail">{report.deadlocked.includes(process.pid)?'DEADLOCKED':process.state.toUpperCase()}</text>
      </g>)}
      {resources.map((type,i)=><g key={type.name} className={`graph-node ${i===resource?'graph-selected':''}`}
        tabIndex={0} role="button" aria-label={`Inspect ${type.name}`} aria-pressed={i===resource} transform={`translate(525,${lane(i,resources.length)-19})`}
        onClick={()=>selectResource(i)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();selectResource(i)}}}>
        <rect width="171" height="38" rx="5"/><text x="12" y="15">{type.name.slice(0,20)}</text>
        <text x="12" y="28" className="graph-node-detail">{report.available[i]} OF {type.capacity} FREE</text>
      </g>)}
    </svg>
  </DiagramView><div className="graph-legend"><span><i className="edge-request"/> Requested</span><span><i className="edge-held"/> Assigned</span>
    <span><i className="edge-deadlock"/> Deadlocked</span>{(pid>0||resource>=0)&&<button type="button" className="text-button" onClick={()=>selectProcess(0)}>Clear selection</button>}</div></>
}
