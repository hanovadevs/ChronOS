import { useId, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'

export type MenuItem = { id: string; label: string; detail?: string; icon?: LucideIcon; selected?: boolean; disabled?: boolean; danger?: boolean; action: () => void }
export function Menu({label, children, items, align = 'end', className = '', chevron = true, empty}: {
  label: string; children: ReactNode; items: MenuItem[]; align?: 'start'|'end'; className?: string; chevron?: boolean; empty?: ReactNode
}) {
  const [open,setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover=useRef<HTMLDivElement>(null)
  const id=useId()
  useLayoutEffect(()=>{
    if(!open)return
    function position(){
      const element=popover.current, anchor=trigger.current?.getBoundingClientRect()
      if(!element||!anchor)return
      const {width,height}=element.getBoundingClientRect()
      const ideal=align==='start'?anchor.left:anchor.right-width
      const up=anchor.bottom+7+height>window.innerHeight&&anchor.top>height+7
      element.style.left=`${Math.max(7,Math.min(ideal,window.innerWidth-width-7))}px`
      element.style.top=`${Math.max(7,Math.min(up?anchor.top-height-5:anchor.bottom+5,window.innerHeight-height-7))}px`
    }
    position()
    const dismiss=(event:PointerEvent)=>{if(event.target instanceof Node&&!root.current?.contains(event.target)&&!popover.current?.contains(event.target))setOpen(false)}
    document.addEventListener('pointerdown',dismiss)
    window.addEventListener('resize',position)
    window.addEventListener('scroll',position,true)
    return()=>{document.removeEventListener('pointerdown',dismiss);window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true)}
  },[open,align,items.length])
  const focusFirst=()=>requestAnimationFrame(()=>popover.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')?.focus())
  function key(event:KeyboardEvent) {
    if(event.key==='Escape' && open){event.stopPropagation();setOpen(false);trigger.current?.focus();return}
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return
    event.preventDefault()
    if(!open){setOpen(true);focusFirst();return}
    const options=[...(popover.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled')??[])]
    if(!options.length)return
    const index=options.indexOf(document.activeElement as HTMLButtonElement)
    options[(index<0 ? 0 : (index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length)]?.focus()
  }
  function choose(event:MouseEvent,item:MenuItem){
    event.stopPropagation();setOpen(false);trigger.current?.focus();item.action()
  }
  return <div ref={root} className={`menu ${className}`} onKeyDown={key} onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget)&&!popover.current?.contains(event.relatedTarget))setOpen(false)
  }} onClick={event=>event.stopPropagation()}>
    <button type="button" className="menu-trigger" ref={trigger} title={label} aria-label={label} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open?id:undefined} onClick={event=>{setOpen(!open);if(!open&&event.detail===0)focusFirst()}}>
      {children}{chevron&&<ChevronDown size={13} className="menu-chevron"/>}</button>
    {open&&createPortal(<div className="menu-popover" id={id} ref={popover} role="menu" aria-label={label}>
      {items.length?items.map(({icon:Icon,...item})=><button type="button" role="menuitem" key={item.id} disabled={item.disabled}
        className={item.danger?'danger':''} onClick={event=>choose(event,item)}>
        {Icon&&<Icon size={15}/>}<span><strong>{item.label}</strong>{item.detail&&<small>{item.detail}</small>}</span>{item.selected&&<Check size={15}/>}
      </button>):<div className="menu-empty">{empty??'No items available'}</div>}
    </div>,document.fullscreenElement??document.body)}
  </div>
}
