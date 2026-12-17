import { useRef, useState, type ReactNode } from 'react'
import { Hand, Maximize2, Minus, Plus } from 'lucide-react'
import { IconButton } from '../components/ui'

export function DiagramView({label,children,minWidth=530,className=''}:{
  label:string; children:ReactNode;minWidth?:number;className?:string
}) {
  const [zoom,setZoom]=useState(1)
  const [pan,setPan]=useState(false)
  const view=useRef<HTMLDivElement>(null)
  const drag=useRef<{x:number;y:number;left:number;top:number}|null>(null)
  return <div className={`diagram-view ${className}`}>
    <div className="diagram-tools" role="group" aria-label={`${label} viewport controls`}>
      <button type="button" className="icon-button" title="Drag to pan" aria-label={`Pan ${label}`} aria-pressed={pan}
        onClick={()=>{if(!pan&&zoom===1)setZoom(1.4);setPan(value=>!value)}}><Hand size={15}/></button>
      <IconButton icon={Minus} label={`Zoom out ${label}`} disabled={zoom<=1} onClick={()=>setZoom(Math.max(1,zoom-.25))}/>
      <span>{Math.round(zoom*100)}%</span>
      <IconButton icon={Plus} label={`Zoom in ${label}`} disabled={zoom>=2.5} onClick={()=>setZoom(Math.min(2.5,zoom+.25))}/>
      <IconButton icon={Maximize2} label={`Fit ${label}`} onClick={()=>{setZoom(1);setPan(false);view.current?.scrollTo(0,0)}}/>
    </div>
    <div className={`diagram-scroll ${pan?'diagram-pan':''}`} ref={view}
      onPointerDown={event=>{
        if(!pan||event.pointerType==='touch')return
        const viewport=event.currentTarget
        viewport.setPointerCapture(event.pointerId)
        drag.current={x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop}
      }}
      onPointerMove={event=>{
        if(!drag.current)return
        event.currentTarget.scrollLeft=drag.current.left+drag.current.x-event.clientX
        event.currentTarget.scrollTop=drag.current.top+drag.current.y-event.clientY
      }}
      onPointerUp={()=>{drag.current=null}} onLostPointerCapture={()=>{drag.current=null}}>
      <div className="diagram-content" style={{width:`${zoom*100}%`,minWidth:minWidth*zoom}}>{children}</div>
    </div>
  </div>
}
