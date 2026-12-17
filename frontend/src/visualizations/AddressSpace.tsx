import { useId } from 'react'
import { hex, number, processColor } from '../components/ui'
import type { Memory, MemoryBlock } from '../services/types'
import { DiagramView } from './DiagramView'

export function AddressSpace({memory,selected,owner,select}:{
  memory:Memory; selected:MemoryBlock;owner:(block:MemoryBlock)=>string;select:(value:number)=>void
}) {
  const id=useId()
  const scale=(amount:number)=>25+650*amount/memory.total
  const size=(amount:number)=>650*amount/memory.total
  const levels=[...new Set([0,.25,.5,.75,1].map(fraction=>Math.round(memory.total*fraction)))]
  return <>
    <DiagramView label="address map" className="address-diagram">
      <svg viewBox="0 0 700 118" role="group" aria-label="Physical memory map with proportional partition sizes">
        <defs><pattern id={`${id}-free`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-34)">
          <rect width="7" height="7" className="address-free-fill"/><path d="M0 0V7" className="address-free-line"/>
        </pattern><pattern id={`${id}-waste`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" className="address-waste-fill"/><path d="M0 0V5" className="address-waste-line"/>
        </pattern></defs>
        <text x="25" y="17" className="address-label">PHYSICAL ADDRESS (KiB)</text>
        {levels.map(level=><g key={level}><line x1={scale(level)} x2={scale(level)} y1="44" y2="106" className="address-axis"/>
          <text x={scale(level)} y="37" className="address-tick" textAnchor={level===0?'start':level===memory.total?'end':'middle'}>{hex(level)}</text></g>)}
        {memory.blocks.map(block=>{
          const label = owner(block)
          const width=size(block.size)
          const selectedBlock=block.start===selected.start
          const activate=()=>select(block.start)
          return <g key={block.start} className={`address-block ${selectedBlock?'active-address':''}`} tabIndex={0} role="button"
            aria-pressed={selectedBlock} aria-label={`${label} from ${hex(block.start)} for ${block.size} KiB`}
            onClick={activate} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activate()}}}>
            <title>{label} · {hex(block.start)}–{hex(block.start+block.size)} · {number(block.used)} of {number(block.size)} KiB used</title>
            <rect x={scale(block.start)} y="52" width={width} height="43" fill={block.pid?processColor(block.pid):`url(#${id}-free)`} className="address-boundary"/>
            {block.pid!==0&&block.used<block.size&&<rect x={scale(block.start+block.used)} y="53" width={size(block.size-block.used)} height="41" fill={`url(#${id}-waste)`}/>}
            {width>39&&<text x={scale(block.start)+width/2} y="78" textAnchor="middle" className={block.pid?'address-block-text':'address-free-text'}>
              {block.pid>0?`P${block.pid}`:block.pid<0?`A${-block.pid}`:'FREE'}
            </text>}
          </g>
        })}
      </svg>
    </DiagramView>
    <div className="address-legend"><span><i className="legend-allocated"/> Process or allocation</span><span><i className="legend-free"/> Free partition</span>
      {memory.mode==='fixed'&&<span><i className="legend-waste"/> Internal waste</span>}<code>{hex(selected.start)}–{hex(selected.start+selected.size)} · {number(selected.size)} KiB selected</code></div>
  </>
}
