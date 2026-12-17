import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { ArrowDownToLine, Clock3, Code2, FolderOpen, Layers3, Maximize2, Minimize2, PanelLeft, PanelRight,
  PanelsLeftBottom, Pencil, Plus, RefreshCw, Settings2, SlidersHorizontal, Terminal, X } from 'lucide-react'
import { Dialog, Empty, Field, IconButton, PageHeader, Panel, Table } from '../components/ui'
import { Menu } from '../components/Menu'
import { TerminalViewport } from '../components/terminal/TerminalViewport'
import { CommandInspector, CommandStatus } from '../components/terminal/CommandInspector'
import { WorkloadDialog } from '../components/terminal/WorkloadDialog'
import type { TerminalWorkbench } from '../hooks/terminal'
import type { CommandRecord, ShellSession, Snippet, WorkloadDraft } from '../services/terminal'
import type { Execute } from '../services/api'

type Split={direction:'columns'|'rows';first:string;second:string}
const recordKey=(item:CommandRecord)=>`${item.session}/${item.id}`
function downloadHistory(records:CommandRecord[]){
  const url=URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'}))
  const link=document.createElement('a');link.href=url;link.download='chronos-command-history.json';link.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function SystemsTerminal({terminal,execute,imported,openLive,mode='workspace',closeDock,openDock}:{
  terminal:TerminalWorkbench;execute:Execute;imported:()=>void;openLive:(pid:number)=>void
  mode?:'workspace'|'dock'|'history';closeDock?:()=>void;openDock?:()=>void
}) {
  const dock=mode==='dock',library=mode==='history'
  const [unlock,setUnlock]=useState('')
  const [showInspector,setShowInspector]=useState(true)
  const [split,setSplit]=useState<Split>()
  const [splitAt,setSplitAt]=useState(50)
  const [fullscreen,setFullscreen]=useState(false)
  const [logView,setLogView]=useState<'history'|'jobs'|'snippets'>('history')
  const [query,setQuery]=useState('')
  const [onlySession,setOnlySession]=useState('')
  const [selected,setSelected]=useState('')
  const [archive,setArchive]=useState<CommandRecord[]>([])
  const [retention,setRetention]=useState(250)
  const [snippets,setSnippets]=useState<Snippet[]>([])
  const [dialog,setDialog]=useState<'preferences'|'rename'|'close'|'snippet'>()
  const [editSession,setEditSession]=useState<ShellSession>()
  const [snippet,setSnippet]=useState('')
  const [draft,setDraft]=useState<WorkloadDraft>()
  const [draftRecord,setDraftRecord]=useState<CommandRecord>()
  const consoleRef=useRef<HTMLDivElement>(null)
  const panesRef=useRef<HTMLDivElement>(null)
  const {api,sessions,active,setActive,records}=terminal
  const current=sessions.find(item=>item.id===active)
  const currentSplit=split&&sessions.some(item=>item.id===split.first)&&sessions.some(item=>item.id===split.second)?split:undefined
  const layout=currentSplit?[currentSplit.first,currentSplit.second]:(current?[current.id]:[])
  const displayed=layout.map(id=>sessions.find(item=>item.id===id)).filter((item):item is ShellSession=>Boolean(item))
  const archived=new Map(archive.map(record=>[recordKey(record),record]))
  const combined=[...new Map([...archive,...records.map(record=>({...archived.get(recordKey(record)),...record}))]
    .map(record=>[recordKey(record),record])).values()].sort((a,b)=>b.startedAt-a.startedAt||b.id-a.id)
  const selectedRecord=combined.find(item=>recordKey(item)===selected)??combined.find(item=>!onlySession||item.session===onlySession)
  const filtered=(logView==='jobs'?records.filter(item=>item.background||item.status==='stopped'):combined)
    .filter(item=>(!onlySession||item.session===onlySession)&&`${item.command} ${item.sessionName}`.toLowerCase().includes(query.toLowerCase()))
  const sourceArchived=archive.some(item=>draftRecord&&recordKey(item)===recordKey(draftRecord))||
    Boolean(draftRecord&&sessions.some(session=>session.id===draftRecord.session&&session.archive))
  const listHistory=async()=>{
    try{const value=await api.history();setArchive(value.records);setRetention(value.retention)}
    catch(reason){terminal.catchError(reason)}
  }
  const listSnippets=async()=>{
    try{setSnippets(await api.snippets())}catch(reason){terminal.catchError(reason)}
  }
  useEffect(()=>{
    if(!terminal.key||dock)return
    let ignore=false
    void api.history().then(value=>{if(!ignore){setArchive(value.records);setRetention(value.retention)}})
      .catch(reason=>{if(!ignore)terminal.catchError(reason)})
    void api.snippets().then(value=>{if(!ignore)setSnippets(value)})
    return()=>{ignore=true}
  },[api,terminal.key,dock,terminal.catchError])
  useEffect(()=>{
    const changed=()=>setFullscreen(document.fullscreenElement===consoleRef.current)
    document.addEventListener('fullscreenchange',changed)
    return()=>document.removeEventListener('fullscreenchange',changed)
  },[])
  async function chooseSplit(direction:Split['direction']){
    const left=current??await terminal.create()
    if(!left)return
    const right=sessions.find(item=>item.id!==left.id&&!item.ended)??await terminal.create()
    if(right){
      setSplit({direction,first:left.id,second:right.id});setSplitAt(50);setActive(left.id)
    }
  }
  function selectSession(id:string){
    setActive(id)
    if(currentSplit&&id!==currentSplit.first&&id!==currentSplit.second)setSplit({...currentSplit,first:id})
  }
  function resizeSplit(x:number,y:number){
    const area=panesRef.current?.getBoundingClientRect()
    if(!area||!currentSplit)return
    const value=currentSplit.direction==='columns'?100*(x-area.left)/area.width:100*(y-area.top)/area.height
    setSplitAt(Math.round(Math.max(24,Math.min(76,value))))
  }
  function toggleFullscreen(){
    const operation=fullscreen?document.exitFullscreen():consoleRef.current?.requestFullscreen()
    void operation?.catch(reason=>terminal.catchError(reason))
  }
  async function createDraft(record:CommandRecord){
    try{setDraft(await api.draft(record));setDraftRecord(record)}
    catch(reason){terminal.catchError(reason)}
  }
  async function sendLine(id:string,line:string){
    try{await api.send(id,new TextEncoder().encode(line))}
    catch(reason){terminal.catchError(reason)}
  }
  async function unlockTerminal(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(await terminal.unlock(unlock))setUnlock('')
  }

  return <div className={`systems-terminal ${dock?'terminal-docked':''}`}>
    {!dock&&<PageHeader tag={library?'System / Records':'System / Terminal'} title={library?'Command history':'Systems Terminal'}
      description={library?'Search retained commands, background jobs, and reusable snippets.':'Run Linux commands and inspect their execution.'}
      actions={<>{!library&&<button className="button primary" disabled={!terminal.key||terminal.busy} onClick={()=>void terminal.create()}><Plus size={17}/> New session</button>}
        {!library&&<button className="button" disabled={!terminal.key} title="Split terminals side by side" aria-label="Split terminals side by side"
          onClick={()=>void chooseSplit('columns')}><PanelLeft size={16}/></button>}
        {!library&&<button className="button" aria-pressed={showInspector} onClick={()=>setShowInspector(!showInspector)}><SlidersHorizontal size={16}/> Inspector</button>}
        {openDock&&<IconButton icon={PanelsLeftBottom} label="Pin terminal below the simulation workspace" onClick={openDock}/>}
      </>}/>}
    {dock&&<div className="terminal-dock-header"><Terminal size={15}/><strong>Systems Terminal</strong>
      <button className="button small" disabled={!terminal.key||terminal.busy} onClick={()=>void terminal.create()}><Plus size={14}/> New session</button>
      {closeDock&&<IconButton icon={X} label="Close terminal dock" onClick={closeDock}/>}</div>}
    {!terminal.info?<Panel title="Local terminal"><Empty>Connecting to the terminal service…</Empty></Panel>:
      !terminal.info.supported?<Panel title="Local terminal" icon={Terminal}><Empty>{terminal.info.message}</Empty></Panel>:
      !terminal.key?<Panel title="Unlock the local terminal" icon={Terminal} className="terminal-unlock">
        <form onSubmit={event=>void unlockTerminal(event)} className="inspector-body">
          <p>Read the key in the Linux or WSL instance running ChronOS.</p>
          <code>cat {terminal.info.keyFile}</code>
          <Field label="Local terminal key"><input type="password" value={unlock} autoComplete="off" required onChange={event=>setUnlock(event.currentTarget.value)}/></Field>
          <button className="button primary" disabled={terminal.busy} type="submit">Unlock terminal</button>
        </form>
      </Panel>:<>
        <div className={`terminal-layout ${!showInspector||dock?'terminal-no-inspector':''}`}>
          <div className="column-stack">
          {!library&&<div className="terminal-console" ref={consoleRef}>
            <div className="terminal-tab-strip"><div role="tablist" aria-label="Terminal sessions" className="terminal-tab-list" onKeyDown={event=>{
              if(!sessions.length||!(event.target instanceof HTMLElement)||event.target.getAttribute('role')!=='tab'||
                !['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
              event.preventDefault()
              const currentIndex=sessions.findIndex(item=>item.id===active), length=sessions.length
              const next=event.key==='Home'?0:event.key==='End'?length-1:(Math.max(0,currentIndex)+(event.key==='ArrowRight'?1:-1)+length)%length
              selectSession(sessions[next].id)
              event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
            }}>
              {sessions.map(item=><div key={item.id} className={`terminal-tab ${active===item.id?'terminal-tab-active':''}`}>
                <button role="tab" type="button" aria-selected={active===item.id} tabIndex={active===item.id?0:-1} onClick={()=>selectSession(item.id)}>{item.name}{item.ended&&<small> exited</small>}</button>
                <IconButton icon={X} label={`Close ${item.name}`} onClick={()=>{setEditSession(item);setDialog('close')}}/></div>)}
              <IconButton icon={Plus} label="Add terminal tab" disabled={terminal.busy} onClick={()=>void terminal.create()}/>
            </div><div className="terminal-tab-tools">
                {currentSplit?<IconButton icon={PanelRight} label="Close terminal split" onClick={()=>setSplit(undefined)}/>:
                  <><IconButton icon={PanelLeft} label="Split terminal columns" onClick={()=>void chooseSplit('columns')}/>
                    <IconButton icon={Layers3} label="Split terminal rows" onClick={()=>void chooseSplit('rows')}/></>}
                <IconButton icon={fullscreen?Minimize2:Maximize2} label={fullscreen?'Exit terminal fullscreen':'Terminal fullscreen'} onClick={toggleFullscreen}/>
                <Menu label="Terminal options" className="terminal-menu" chevron={false} items={[
                  {id:'settings',label:'Terminal preferences',icon:Settings2,action:()=>setDialog('preferences')},
                  {id:'rename',label:'Rename active session',icon:Pencil,disabled:!current,action:()=>{setEditSession(current);setDialog('rename')}},
                  {id:'bash',label:'New native Bash session',icon:Terminal,action:()=>void terminal.create('bash')},
                ]}><Settings2 size={15}/></Menu>
              </div></div>
            {displayed.length?<div className={`terminal-panes ${currentSplit?`terminal-split-${currentSplit.direction}`:''}`} ref={panesRef}
              style={{'--terminal-split':`${splitAt}%`} as CSSProperties}>
              {displayed.map((item,index)=><div key={item.id} className={`terminal-pane-slot terminal-slot-${index+1}`}>
                <TerminalViewport session={item} engine={terminal} focused={item.id===active} onFocus={()=>setActive(item.id)}/>
              </div>)}
              {currentSplit&&<div className="terminal-split-handle" tabIndex={0} role="separator" aria-label="Resize terminal panes"
                aria-orientation={currentSplit.direction==='columns'?'vertical':'horizontal'} aria-valuemin={24} aria-valuemax={76} aria-valuenow={splitAt}
                onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);resizeSplit(event.clientX,event.clientY)}}
                onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))resizeSplit(event.clientX,event.clientY)}}
                onKeyDown={event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
                  event.preventDefault();setSplitAt(value=>Math.max(24,Math.min(76,value+(['ArrowLeft','ArrowUp'].includes(event.key)?-3:3))))
                }}}/>}
            </div>:<div className="terminal-empty-console"><Terminal size={26}/><strong>Start a local shell</strong>
              <p>Commands run with your Linux user permissions.</p><button className="button primary" disabled={terminal.busy} onClick={()=>void terminal.create()}>New session</button></div>}
          </div>}
          {!dock&&<Panel title={library?'Command records':'Terminal records'} icon={Clock3} className="terminal-records"
            action={<div className="panel-actions">{library&&<IconButton icon={RefreshCw} label="Refresh retained command history" onClick={()=>void listHistory()}/>}
              <IconButton icon={ArrowDownToLine} label="Export command records" disabled={!filtered.length} onClick={()=>downloadHistory(filtered)}/></div>}>
            <div className="terminal-record-toolbar">
              <div className="instrument-tabs tabs" aria-label="Terminal records">
                <button aria-pressed={logView==='history'} onClick={()=>setLogView('history')}><Clock3 size={15}/> Command history</button>
                <button aria-pressed={logView==='jobs'} onClick={()=>setLogView('jobs')}><Layers3 size={15}/> Jobs</button>
                <button aria-pressed={logView==='snippets'} onClick={()=>{setLogView('snippets');void listSnippets()}}><Code2 size={15}/> Snippets</button>
              </div>
              {logView!=='snippets'&&<div className="terminal-record-filters"><input type="search" aria-label="Filter commands" placeholder="Filter commands…"
                value={query} onChange={event=>setQuery(event.currentTarget.value)}/>
                <select aria-label="Filter terminal sessions" value={onlySession} onChange={event=>setOnlySession(event.currentTarget.value)}>
                  <option value="">All sessions</option>
                  {[...new Map([...sessions.map(item=>[item.id,item.name] as const),...archive.map(item=>[item.session,item.sessionName] as const)])].map(([id,name])=><option key={id} value={id}>{name}</option>)}
                </select></div>}
            </div>
            {logView==='snippets'?<div className="terminal-snippets">
              <div className="panel-actions"><button className="button small" onClick={()=>{setSnippet('');setDialog('snippet')}}><Plus size={14}/> Save snippet</button></div>
              <Table rows={snippets} id={item=>item.id} empty="No saved snippets." columns={[
                {key:'name',label:'Snippet',cell:item=>item.name},{key:'command',label:'Command',cell:item=><code>{item.command}</code>},
                {key:'action',label:'Actions',cell:item=><div className="panel-actions"><button className="button small" disabled={!current||current.ended}
                  onClick={()=>current&&void sendLine(current.id,item.command)}>Insert</button>
                  <IconButton icon={X} label={`Delete snippet ${item.name}`} onClick={async()=>{try{await api.removeSnippet(item.id);await listSnippets()}catch(reason){terminal.catchError(reason)}}}/></div>},
              ]}/>
            </div>:<Table rows={filtered} id={recordKey} selected={selectedRecord&&recordKey(selectedRecord)} select={item=>{setSelected(recordKey(item));setShowInspector(true)}}
              empty={logView==='jobs'?'No background jobs match this view.':'No observed commands match this view.'} columns={[
                {key:'id',label:'#',cell:item=>item.id},{key:'command',label:'Command',cell:item=><code className="terminal-command-cell">{item.command}</code>},
                {key:'status',label:'Status',cell:item=><CommandStatus status={item.status} exitCode={item.exitCode}/>},
                {key:'session',label:'Session',cell:item=>item.sessionName,sort:item=>item.sessionName},
                {key:'time',label:'Time',cell:item=><code>{item.finishedAt===null?'—':`${Math.max(0,item.finishedAt-item.startedAt)} ms`}</code>,numeric:true},
                ...(logView==='jobs'?[{key:'job',label:'Job control',cell:(item:CommandRecord)=>{
                  const idle=sessions.some(session=>session.id===item.session&&!session.ended)&&
                    !records.some(record=>record.session===item.session&&record.status==='running'&&!record.background)
                  return <div className="panel-actions"><button className="button small" disabled={!idle||item.status==='completed'}
                    onClick={event=>{event.stopPropagation();void sendLine(item.session,`\x01\x0bfg %${item.id}\n`);selectSession(item.session)}}>Foreground</button>
                    <button className="button small" disabled={!idle||item.status!=='stopped'}
                      onClick={event=>{event.stopPropagation();void sendLine(item.session,`\x01\x0bbg %${item.id}\n`)}}>Resume</button></div>
                }}]:[]),
              ]}/>}
          </Panel>}
          </div>
          {showInspector&&!dock&&<div className="column-stack"><CommandInspector record={selectedRecord} terminal={terminal} draft={record=>void createDraft(record)} openLive={openLive}/>
            {selectedRecord?.experiment&&<Panel title="Saved simulation" icon={FolderOpen}><div className="inspector-body"><p>Linked experiment #{selectedRecord.experiment} is available in the experiment library.</p></div></Panel>}
            {selectedRecord&&<button className="button small terminal-save-snippet" onClick={()=>{setSnippet(selectedRecord.command);setDialog('snippet')}}><Code2 size={15}/> Save selected command as snippet</button>}
          </div>}
        </div>
      </>}
    {terminal.error&&<div className="inline-notice terminal-error" role="alert">{terminal.error}<IconButton icon={X} label="Dismiss terminal error" onClick={()=>terminal.setError('')}/></div>}
    {dialog==='preferences'&&<Dialog title="Terminal preferences" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      terminal.setSize(String(form.get('size')));terminal.setScrollback(String(form.get('scrollback')))
      terminal.setArchive(form.get('archive')==='on'?'archive':'private')
      try{const saved=await api.retention(Number(form.get('retention')));setRetention(saved.retention);return true}catch(reason){terminal.catchError(reason);return false}
    }}>
      <div className="form-grid"><Field label="Font size"><input type="number" name="size" min={11} max={24} defaultValue={terminal.size} required/></Field>
        <Field label="Scrollback lines"><input type="number" name="scrollback" min={100} max={50000} defaultValue={terminal.scrollback} required/></Field>
        <Field label="Retained command limit"><input type="number" name="retention" min={10} max={1000} defaultValue={retention} required/></Field></div>
      <label className="check-field"><input type="checkbox" name="archive" defaultChecked={terminal.archive==='archive'}/> Retain command metadata for new ChronOS shells</label>
      <p>Private sessions keep observations in memory. The archive keeps program names, timings, and pipeline structure with arguments and paths removed. It does not store terminal transcripts.</p>
    </Dialog>}
    {dialog==='rename'&&editSession&&<Dialog title="Rename terminal session" onClose={()=>setDialog(undefined)} onSubmit={form=>terminal.change(editSession.id,'rename',{name:String(form.get('name')).trim()})}>
      <Field label="Session name"><input name="name" maxLength={60} defaultValue={editSession.name} required/></Field>
    </Dialog>}
    {dialog==='close'&&editSession&&<Dialog title={`Close ${editSession.name}?`} onClose={()=>setDialog(undefined)} submitLabel="Close session"
      onSubmit={()=>terminal.change(editSession.id,'close')}><p>Closing this session stops the shell and its attached jobs.</p></Dialog>}
    {dialog==='snippet'&&<Dialog title="Save command snippet" submitLabel="Save snippet" onClose={()=>setDialog(undefined)} onSubmit={async form=>{
      try{await api.saveSnippet(String(form.get('name')).trim(),String(form.get('command')));await listSnippets();setLogView('snippets');return true}
      catch(reason){terminal.catchError(reason);return false}
    }}><Field label="Snippet name"><input name="name" maxLength={60} required/></Field>
      <Field label="Command"><input name="command" maxLength={2000} defaultValue={snippet} required/></Field>
      <p>Save reusable commands with placeholders instead of credentials. Inserting a snippet leaves it at the prompt for review.</p>
    </Dialog>}
    {draft&&<WorkloadDialog draft={draft} close={()=>setDraft(undefined)} execute={execute} imported={imported}
      link={sourceArchived&&draftRecord?async id=>{try{await api.link(draftRecord,id);await listHistory()}catch(reason){terminal.catchError(reason)}}:undefined}/>}
  </div>
}
