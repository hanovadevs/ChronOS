import { useEffect, useRef, useState } from 'react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Clipboard, Copy, Search, X } from 'lucide-react'
import { IconButton } from '../ui'
import { TerminalError, type ShellSession } from '../../services/terminal'
import type { TerminalWorkbench } from '../../hooks/terminal'
import '@xterm/xterm/css/xterm.css'

const bytes = (encoded:string) => Uint8Array.from(atob(encoded),char=>char.charCodeAt(0))
function appearance():ITheme {
  const css=getComputedStyle(document.documentElement)
  const color=(token:string)=>css.getPropertyValue(token).trim()
  return {
    background:color('--console-deep'),foreground:color('--console-text'),cursor:color('--console-focus'),
    cursorAccent:color('--console-deep'),selectionBackground:color('--console-active'),
    black:color('--console-track'),red:color('--process-clay'),green:color('--process-olive'),yellow:color('--process-wheat'),
    blue:color('--console-accent'),magenta:color('--process-rosewood'),cyan:color('--process-pebble'),white:color('--console-text'),
    brightBlack:color('--console-muted'),brightRed:color('--process-clay'),brightGreen:color('--rail-indicator'),brightYellow:color('--process-wheat'),
    brightBlue:color('--console-accent'),brightMagenta:color('--process-rosewood'),brightCyan:color('--sage'),brightWhite:color('--porcelain'),
  }
}
export function TerminalViewport({session,engine,focused,onFocus}:{
  session:ShellSession;engine:TerminalWorkbench;focused:boolean;onFocus:()=>void
}) {
  const container=useRef<HTMLDivElement>(null)
  const terminalRef=useRef<Terminal|null>(null)
  const fitRef=useRef<FitAddon|null>(null)
  const searchRef=useRef<SearchAddon|null>(null)
  const sendRef=useRef<(text:string)=>void>(()=>{})
  const [connection,setConnection]=useState('Connecting')
  const [search,setSearch]=useState(false)
  const [query,setQuery]=useState('')
  const [message,setMessage]=useState('')
  const {api,size,scrollback}=engine
  const clean=useRef({size,scrollback})
  clean.current={size,scrollback}
  useEffect(()=>{
    const element=container.current
    if(!element)return
    const terminal=new Terminal({cursorBlink:true,allowTransparency:false,theme:appearance(),
      fontFamily:'IBM Plex Mono, ui-monospace, monospace',fontSize:Number(clean.current.size),scrollback:Number(clean.current.scrollback),
      macOptionIsMeta:true, convertEol:false,allowProposedApi:true})
    const fit=new FitAddon(),match=new SearchAddon()
    terminal.loadAddon(fit);terminal.loadAddon(match);terminal.open(element)
    terminalRef.current=terminal;fitRef.current=fit;searchRef.current=match
    let alive=true,ended=false,cursor=0,queue=Promise.resolve<unknown>(undefined),resizeTimer=0
    const controller=new AbortController()
    const send=(data:Uint8Array)=>{
      if(ended||!alive)return
      queue=queue.then(()=>api.send(session.id,data)).catch(reason=>{if(alive)setMessage(String(reason instanceof Error?reason.message:reason))})
    }
    sendRef.current=value=>send(new TextEncoder().encode(value))
    const input=terminal.onData(value=>sendRef.current(value))
    const binary=terminal.onBinary(value=>send(Uint8Array.from(value,char=>char.charCodeAt(0))))
    const dimensions=()=>{
      if(!element.clientWidth||!element.clientHeight)return
      fit.fit()
      window.clearTimeout(resizeTimer)
      resizeTimer=window.setTimeout(()=>{
        if(!ended&&alive)void api.action(session.id,'resize',{rows:terminal.rows,cols:terminal.cols}).catch(()=>undefined)
      },75)
    }
    const observer=new ResizeObserver(dimensions)
    observer.observe(element)
    dimensions()
    terminal.attachCustomKeyEventHandler(event=>{
      const modified=event.ctrlKey||event.metaKey
      if(event.type==='keydown'&&modified&&event.key.toLowerCase()==='f'){
        event.preventDefault();setSearch(value=>!value);return false
      }
      if(event.type==='keydown'&&modified&&event.key.toLowerCase()==='c'&&terminal.hasSelection()){
        event.preventDefault()
        void navigator.clipboard.writeText(terminal.getSelection()).catch(()=>setMessage('Clipboard access is unavailable'))
        return false
      }
      return !(modified&&event.key.toLowerCase()==='v')
    })
    const styleObserver=new MutationObserver(()=>{terminal.options.theme=appearance()})
    styleObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    async function connect(){
      while(alive&&!ended){
        try{
          await api.stream(session.id,cursor,controller.signal,async frame=>{
            if(!alive)return
            setConnection('Connected')
            for(const chunk of frame.chunks){
              if(chunk.seq<=cursor)continue
              cursor=chunk.seq
              await new Promise<void>(resolve=>terminal.write(bytes(chunk.data),resolve))
            }
            if(frame.ended&&cursor>=frame.tail){
              ended=true
              setConnection(`Exited · ${frame.exitCode}`)
              terminal.options.disableStdin=true
            }
          })
        }catch(reason){
          if(!alive)return
          if(reason instanceof TerminalError&&[401,422].includes(reason.status)){
            setConnection('Disconnected');setMessage(reason.message);return
          }
          setConnection('Reconnecting')
        }
        if(alive&&!ended)await new Promise(resolve=>window.setTimeout(resolve,300))
      }
    }
    void connect()
    return()=>{
      alive=false;controller.abort();window.clearTimeout(resizeTimer);observer.disconnect();styleObserver.disconnect()
      input.dispose();binary.dispose();terminal.dispose()
      terminalRef.current=null;fitRef.current=null;searchRef.current=null
    }
  },[api,session.id])
  useEffect(()=>{
    if(!terminalRef.current)return
    terminalRef.current.options.fontSize=Number(size)
    terminalRef.current.options.scrollback=Number(scrollback)
    if(container.current?.clientWidth)fitRef.current?.fit()
    const terminal=terminalRef.current
    if(!session.ended)void api.action(session.id,'resize',{rows:terminal.rows,cols:terminal.cols}).catch(()=>undefined)
  },[size,scrollback,api,session.id,session.ended])
  useEffect(()=>{if(focused&&!search)terminalRef.current?.focus()},[focused,search])
  return <div className={`terminal-pane ${focused?'terminal-pane-selected':''}`} onPointerDown={onFocus}>
    <header className="terminal-pane-bar"><span><i/>{session.profile==='chronos'?'Local shell':'Native Bash'} <b>·</b> {session.name}</span>
      <span className="terminal-connection">{connection}</span><div>
        <IconButton icon={Search} label="Search terminal output" onClick={()=>setSearch(!search)}/>
        <IconButton icon={Copy} label="Copy terminal selection" onClick={()=>void navigator.clipboard.writeText(terminalRef.current?.getSelection()??'')
          .catch(()=>setMessage('Clipboard access is unavailable'))}/>
        <IconButton icon={Clipboard} label="Paste into terminal" onClick={()=>void navigator.clipboard.readText()
          .then(text=>{terminalRef.current?.paste(text);terminalRef.current?.focus()}).catch(()=>setMessage('Clipboard access is unavailable'))}/>
      </div></header>
    {search&&<form className="terminal-search" onSubmit={event=>{event.preventDefault();searchRef.current?.findNext(query)}}>
      <input aria-label="Find in terminal output" autoFocus value={query} onChange={event=>{setQuery(event.currentTarget.value);searchRef.current?.findNext(event.currentTarget.value)}}
        onKeyDown={event=>{if(event.key==='Escape')setSearch(false)}}/>
      <button className="button small" type="button" onClick={()=>searchRef.current?.findPrevious(query)}>Previous</button>
      <button className="button small" type="submit">Next</button><IconButton icon={X} label="Close terminal search" onClick={()=>setSearch(false)}/>
    </form>}
    <div ref={container} className="terminal-screen" data-testid={`terminal-${session.id}`}/>
    {message&&<div className="terminal-notice" role="status"><span>{message}</span><IconButton icon={X} label="Dismiss terminal message" onClick={()=>setMessage('')}/></div>}
  </div>
}
