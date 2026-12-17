import { useEffect, useId, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, Search, type LucideIcon } from 'lucide-react'

export interface Command {id:string; label:string; category:string; keywords?:string; icon:LucideIcon; run:()=>void}
function rank(command:Command, query:string) {
  const title=command.label.toLowerCase()
  const searchable=`${title} ${command.category} ${command.keywords??''}`.toLowerCase()
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if(!terms.every(term=>searchable.includes(term)))return -1
  return terms.reduce((score,term)=>score+(title.startsWith(term)?4:title.includes(term)?2:1),0)
}
export function CommandPalette({commands,close,initialQuery=''}:{commands:Command[];close:()=>void;initialQuery?:string}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const [query,setQuery]=useState(initialQuery)
  const [cursor,setCursor]=useState(0)
  const id=useId()
  const results=commands.map(command=>({command,score:rank(command,query)})).filter(item=>item.score>=0)
    .sort((a,b)=>b.score-a.score).slice(0,24).map(item=>item.command)
  const index=Math.min(cursor,Math.max(0,results.length-1))
  useEffect(()=>{
    const element=dialog.current
    element?.showModal();input.current?.focus()
    return()=>element?.close()
  },[])
  useEffect(()=>{list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'})},[index])
  function select(command:Command){close();command.run()}
  return <dialog ref={dialog} className="command-dialog" aria-label="Command palette" onCancel={close}
    onClick={event=>{if(event.target===dialog.current)close()}}>
    <div className="command-search"><Search size={20}/><input ref={input} role="combobox" aria-label="Search commands"
      aria-controls={id} aria-expanded="true" aria-autocomplete="list" aria-activedescendant={results[index]?`${id}-${index}`:undefined}
      placeholder="Search pages, actions, or experiments…" value={query} onChange={event=>{setQuery(event.currentTarget.value);setCursor(0)}}
      onKeyDown={event=>{
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault()
          setCursor(Math.max(0,Math.min(results.length-1,index+(event.key==='ArrowDown'?1:-1))))
        }else if(event.key==='Enter'&&results[index]){
          event.preventDefault();select(results[index])
        }
      }}/><button type="button" className="key-button" onClick={close} aria-label="Close command palette"><kbd>Esc</kbd></button></div>
    <div ref={list} className="command-results" role="listbox" id={id} aria-label="Matching commands">
      {results.length?results.map((command,i)=><button key={command.id} id={`${id}-${i}`} role="option" aria-selected={index===i}
        tabIndex={-1} onPointerMove={()=>setCursor(i)} onMouseDown={event=>event.preventDefault()} onClick={()=>select(command)}>
        <command.icon size={17}/><strong>{command.label}</strong><small>{command.category}</small>{index===i&&<CornerDownLeft size={14}/>}
      </button>):<div className="command-empty">No matches for “{query}”.</div>}
    </div>
    <footer className="command-footer"><span><kbd><ArrowUp size={11}/></kbd> <kbd><ArrowDown size={11}/></kbd> Navigate</span>
      <span><kbd>Enter</kbd> Open</span><span><kbd>Esc</kbd> Close</span></footer>
  </dialog>
}
