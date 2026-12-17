import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Clock3, GitBranch, Hand, Minus, Pause, Play, Plus, RotateCcw, SkipForward } from 'lucide-react'
import { colored, Empty, IconButton, processColor } from '../components/ui'
import { api, type Execute } from '../services/api'
import type { Segment, Workspace } from '../services/types'

export function Playback({ workspace, execute, onReset }: { workspace: Workspace; execute: Execute; onReset: () => void }) {
  return <div className="playback-control">
    <IconButton icon={RotateCcw} label="Reset simulation" onClick={onReset} />
    <IconButton icon={ChevronLeft} label="Previous revision" disabled={workspace.index === 0}
      onClick={() => void execute(() => api.seek({index: workspace.index - 1}))} />
    <button className="button primary play-button" onClick={() => void execute(() => api.play(!workspace.playing))}
      disabled={workspace.finished && !workspace.playing} title="Space"><span>{workspace.playing ? <Pause size={15} fill="currentColor" /> : <Play size={14} fill="currentColor" />}</span>
      {workspace.playing ? 'Pause' : 'Run'}</button>
    <IconButton icon={ChevronRight} label="Step forward" disabled={workspace.finished} onClick={() => void execute(() => api.step())} />
    <IconButton icon={SkipForward} label="Run up to 250 ticks" disabled={workspace.finished} onClick={() => void execute(() => api.step(250))} />
    <span className="toolbar-line" />
    <select aria-label="Playback speed" className="speed-select" value={workspace.speed}
      onChange={event => {const speed=Number(event.currentTarget.value);void execute(() => api.play(workspace.playing,speed))}}>
      {[1,2,4,8,12,20].map(rate => <option key={rate} value={rate}>{rate} t/s</option>)}
    </select>
  </div>
}

export function Timeline({ workspace, execute, selectProcess, showBranch = true, controls }: {
  workspace: Workspace; execute: Execute; selectProcess?: (pid: number) => void; showBranch?: boolean; controls?: ReactNode
}) {
  const [zoom, setZoom] = useState(1)
  const [segment, setSegment] = useState<Segment>()
  const [hover, setHover] = useState<Segment>()
  const [pan,setPan] = useState(false)
  const viewport=useRef<HTMLDivElement>(null)
  const drag=useRef<{at:number;scroll:number}|null>(null)
  const hatch=useId()
  const [scrub,setScrub] = useState<number|null>(null)
  const scrubRequest = useRef(0)
  const {state, timeline, endTime, branches, active, revisions, index, head} = workspace
  const width = 760*zoom, gutter = 63, margin = 21, lane = 56, offset = 42, extent = width-gutter-margin
  const lanes = state.cores.length
  const maxTick = Math.max(18, Math.ceil((endTime+1) / 2) * 2)
  const step = Math.max(1, Math.ceil(maxTick / 12))
  const ticks = useMemo(() => Array.from({length: Math.floor(maxTick/step)+1},(_,i) => i*step),[maxTick,step])
  const x = (tick: number) => gutter + extent * tick/maxTick
  const seek = (time: number) => void execute(() => api.seek({time: Math.min(time,endTime)}))
  const named=(pid:number)=>state.processes.find(process=>process.pid===pid)?.name??`P${pid}`
  const inspect=hover??segment
  return <section className="timeline-panel">
    <header className="timeline-heading"><div><span className="timeline-icon"><Clock3 size={17} /></span><div><h2>Execution timeline</h2>
      <p>{lanes} {lanes===1?'core':'cores'} · {endTime} recorded ticks</p></div></div><div className="timeline-tools">
      <button type="button" className="icon-button timeline-hand" title="Drag to pan" aria-label="Pan timeline" aria-pressed={pan}
        onClick={()=>{if(!pan&&zoom===1&&viewport.current&&viewport.current.scrollWidth<=viewport.current.clientWidth)setZoom(1.5);setPan(!pan)}}><Hand size={15}/></button>
      <IconButton label="Zoom out" icon={Minus} disabled={zoom <= 1} onClick={() => setZoom(value => Math.max(1,value-.25))} />
      <button type="button" className="zoom-level" title="Zoom to fit" aria-label="Zoom to fit" onClick={()=>{setZoom(1);if(viewport.current)viewport.current.scrollLeft=0}}>{Math.round(zoom*100)}%</button>
      <IconButton label="Zoom in" icon={Plus} disabled={zoom >= 3} onClick={() => setZoom(value => Math.min(3,value+.25))} />
    </div></header>
    {controls&&<div className="timeline-controls">{controls}<span className="console-cursor"><i/> TICK <strong>{String(state.time).padStart(3,'0')}</strong></span></div>}
    <div className={`timeline-scroll ${pan?'panning':''}`} ref={viewport}
      onPointerDown={event=>{if(pan&&event.pointerType!=='touch'){event.currentTarget.setPointerCapture(event.pointerId);drag.current={at:event.clientX,scroll:event.currentTarget.scrollLeft}}}}
      onPointerMove={event=>{if(drag.current)event.currentTarget.scrollLeft=drag.current.scroll+drag.current.at-event.clientX}}
      onPointerUp={()=>{drag.current=null}} onLostPointerCapture={()=>{drag.current=null}}><svg viewBox={`0 0 ${width} ${offset + lanes*lane + 8}`}
      style={{width: `${zoom*100}%`, minWidth: 640*zoom}}
      className="gantt" role="group" aria-label="CPU execution Gantt chart">
      <defs><pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
        <rect width="6" height="6" fill="var(--idle-fill)" /><line x1="0" y1="0" x2="0" y2="6" stroke="var(--idle-line)" strokeWidth="2" />
      </pattern></defs>
      <text x="17" y="25" className="gantt-label gutter-text">TICK</text>
      {ticks.map(tick => <g key={tick} onClick={() => {if(!pan)seek(tick)}} className="gantt-axis">
        <rect x={x(tick)-12} y="10" width="24" height="25" fill="transparent" />
        <text x={x(tick)} y="25" textAnchor="middle" className="gantt-label">{String(tick).padStart(2,'0')}</text>
        <line x1={x(tick)} x2={x(tick)} y1="33" y2={offset+lanes*lane-8} className="gantt-grid" />
      </g>)}
      {state.cores.map((_,i) => <g key={i}>
        <text x="17" y={offset+i*lane+23} className="gantt-label gutter-text">CPU {i}</text>
        <rect x={gutter} y={offset+i*lane} width={extent} height="38" rx="3" className="gantt-track" />
      </g>)}
      {timeline.map(s => {
        const name = named(s.pid)
        const label = s.kind === 'process' ? name : s.kind === 'idle' ? 'Idle' : 'Context switch'
        const segmentWidth = x(s.end) - x(s.start)
        const fill = s.kind === 'process' ? processColor(s.pid) : s.kind === 'idle' ? `url(#${hatch})` : 'var(--context-switch)'
        const activate = () => {setSegment(s); seek(s.start); if (s.pid) selectProcess?.(s.pid)}
        return <g key={`${s.core}:${s.start}`} className="gantt-segment" tabIndex={0} role="button" aria-label={`${label}, CPU ${s.core}, ticks ${s.start} to ${s.end}`}
          onPointerEnter={()=>{if(!pan)setHover(s)}} onPointerLeave={()=>setHover(undefined)} onFocus={()=>setHover(s)} onBlur={()=>setHover(undefined)}
          onClick={()=>{if(!pan)activate()}} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') {event.preventDefault(); activate()} }}>
          <title>{label} · CPU {s.core} · {s.start}–{s.end}</title>
          <rect x={x(s.start)+1} y={offset+s.core*lane+1} width={Math.max(1,segmentWidth-2)} height="36" rx="3" fill={fill}
            stroke={segment?.start === s.start && segment.core === s.core ? 'var(--console-focus)' : s.start >= state.time ? 'var(--console-deep)' : 'transparent'}
            strokeDasharray={s.start >= state.time ? '3 2' : undefined}/>
          {segmentWidth > 24 && <text x={x(s.start)+segmentWidth/2} y={offset+s.core*lane+23} textAnchor="middle"
            className={s.kind === 'process' ? 'segment-text' : `segment-${s.kind}`}>{s.pid ? `P${s.pid}` : s.kind === 'idle' ? 'IDLE' : 'CS'}</text>}
        </g>
      })}
      <line x1={x(state.time)} x2={x(state.time)} y1="33" y2={offset+lanes*lane-8} stroke="var(--console-focus)" strokeWidth="1.35" strokeDasharray="3 3" pointerEvents="none" />
      <path d={`M${x(state.time)-4} 33h8l-4 5z`} fill="var(--console-focus)" pointerEvents="none" />
    </svg></div>
    <div className="timeline-legend">{state.processes.length ? state.processes.map(p =>
      <span key={p.pid} style={colored(p.pid)}><i />{p.name}</span>) : <span>No processes in this workload</span>}
      <span><i className="idle-swatch" />Idle</span><span><i className="switch-swatch" />Context switch</span></div>
    {inspect&&<div className="segment-inspector">{inspect.pid?named(inspect.pid):inspect.kind==='idle'?'Idle':'Context switch'} · CPU {inspect.core} · ticks {inspect.start}–{inspect.end} · {inspect.end-inspect.start} ticks</div>}
    <div className="timeline-scrub">
      {showBranch && <span className="timeline-branch"><GitBranch size={14} />{branches.find(branch => branch.id === active)?.name}</span>}
      <input type="range" aria-label="Scrub execution history" min={0} max={Math.max(1,head)} value={scrub ?? index} disabled={head === 0}
        onChange={async event => {
          const target=Number(event.currentTarget.value), token=++scrubRequest.current
          setScrub(target)
          await execute(() => api.seek({index:target}))
          if(token===scrubRequest.current)setScrub(null)
        }} />
      <span className="timeline-readout">t = {String(revisions[index] ?? 0).padStart(2,'0')} <span>/ {endTime}</span></span>
    </div>
  </section>
}

export function CoreMeters({workspace}: {workspace: Workspace}) {
  if (!workspace.metrics.cores.length) return <Empty>No CPU lanes configured.</Empty>
  return <div className="core-meters">{workspace.metrics.cores.map((c,i) => <div key={i}><span>CPU {i}</span>
    <div className="meter"><i style={{width: `${c.utilization}%`}} /></div><strong>{Math.round(c.utilization)}%</strong></div>)}</div>
}
