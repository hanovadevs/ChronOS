import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import { Activity, AlertCircle, ArrowLeftRight, ArrowRight, Boxes, Check, ChevronDown, ChevronRight, Cpu,
  Database, FolderOpen, GitBranch, Menu as MenuIcon, Moon, PanelLeftClose, PanelLeftOpen, Pause, Play, Radio,
  RotateCcw, Save, Search, Settings2, StepForward, Sun, Terminal, X } from 'lucide-react'
import { Dialog, Empty, IconButton, OperationErrorContext } from '../components/ui'
import { Menu } from '../components/Menu'
import { BrandLogo } from '../components/BrandLogo'
import { usePreference, useWorkspace } from '../hooks/workspace'
import { useTerminal } from '../hooks/terminal'
import { api } from '../services/api'
import type { SavedExperiment } from '../services/types'
import { Scheduling, Processes } from '../pages/Scheduling'
import { MemoryPage } from '../pages/Memory'
import { Deadlocks } from '../pages/Deadlocks'
import { Synchronization } from '../pages/Synchronization'
import { Replay } from '../pages/Replay'
import { Live } from '../pages/Live'
import { Analytics } from '../pages/Analytics'
import { Experiments, SaveDialog } from '../pages/Experiments'
import { Overview, Settings } from '../pages/Overview'
import { CommandPalette, type Command } from './CommandPalette'
import { destinations, groups, readPage, settings } from './navigation'

const SystemsTerminal=lazy(async()=>({default:(await import('../pages/SystemsTerminal')).SystemsTerminal}))

export function App() {
  const [page,setPage]=useState(readPage)
  const [analyticsMode,setAnalyticsMode]=useState('scheduling')
  const [theme,setTheme]=usePreference<'light'|'dark'>('theme','light')
  const [terminalDock,setTerminalDock]=usePreference<'open'|'closed'>('terminal-dock','closed')
  const [dockHeight,setDockHeight]=usePreference<string>('terminal-dock-height','390')
  const [livePid,setLivePid]=useState<number>()
  const [inspector,setInspector]=usePreference<'open'|'closed'>('inspector','open')
  const [sidebar,setSidebar]=usePreference<'open'|'compact'>('sidebar','open')
  const [folds,setFolds]=usePreference<string>('navigation-folds','')
  const [mobile,setMobile]=useState(false)
  const [palette,setPalette]=useState(false)
  const [dialog,setDialog]=useState<'save'|'reset'>()
  const [pendingOpen,setPendingOpen]=useState<SavedExperiment>()
  const [saved,setSaved]=useState<SavedExperiment[]>([])
  const [libraryError,setLibraryError]=useState('')
  const {workspace,dirty,error,notice,execute,refresh,dismiss,busy}=useWorkspace()
  const panelOpen=inspector==='open', compact=sidebar==='compact'
  const route=destinations.find(item=>item.id===page)??settings
  const section=groups.find(group=>group.items.some(item=>item.id===page))
  const live=page==='live', replay=page==='replay', system=page==='terminal'||page==='command-history'
  const docked=!system&&terminalDock==='open'
  const terminal=useTerminal(system||docked)
  const branch=workspace?.branches.find(item=>item.id===workspace.active)
  const historic=Boolean(workspace&&workspace.index<workspace.head)
  const mode=system?'System':live?'Live monitor':historic?'Historical revision':replay?'Execution replay':'Simulation'
  const folded=new Set(folds.split(',').filter(Boolean))

  function navigate(id:string) { window.location.hash=id;setPage(id);setMobile(false) }
  function compare(kind:string) {setAnalyticsMode(kind);navigate('analytics')}
  function openLinuxProcess(pid:number){setLivePid(pid);navigate('live')}
  function resizeDock(cursorY:number){setDockHeight(String(Math.round(Math.min(window.innerHeight-110,Math.max(245,window.innerHeight-cursorY)))))}
  function toggleInspector(){setInspector(panelOpen?'closed':'open')}
  function toggleSidebar(){setSidebar(compact?'open':'compact')}
  function changeScope(group:typeof groups[number]){
    if(folded.has(group.id)){folded.delete(group.id);setFolds([...folded].join(','))}
    navigate(group.items[0].id)
  }
  function openExperiment(experiment:SavedExperiment){
    if(experiment.id===workspace?.experiment&&!dirty)return
    if(dirty)setPendingOpen(experiment)
    else void loadExperiment(experiment)
  }
  async function loadExperiment(experiment:SavedExperiment){
    const opened=await execute(()=>api.open(experiment.id),'Experiment opened',true)
    if(opened)navigate('replay')
    return opened
  }

  useEffect(()=>{
    const changed=()=>{setPage(readPage());setMobile(false)}
    window.addEventListener('hashchange',changed)
    return()=>window.removeEventListener('hashchange',changed)
  },[])
  useEffect(()=>{
    const root=document.documentElement
    root.dataset.theme=theme
    const background=getComputedStyle(root).getPropertyValue('--app').trim()
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',background)
  },[theme])
  useEffect(()=>{
    if(!workspace)return
    let cancelled=false
    void api.experiments().then(items=>{if(!cancelled){setSaved(items);setLibraryError('')}})
      .catch(()=>{if(!cancelled)setLibraryError('Saved experiments could not be loaded.')})
    return()=>{cancelled=true}
  },[workspace?.experiment,workspace?.name,page,palette])
  useEffect(()=>{
    if(!mobile)return
    document.getElementById('navigation-search')?.focus()
    const desktop=window.matchMedia('(min-width: 876px)')
    const closeAtDesktop=(event:MediaQueryListEvent)=>{if(event.matches)setMobile(false)}
    desktop.addEventListener('change',closeAtDesktop)
    return()=>desktop.removeEventListener('change',closeAtDesktop)
  },[mobile])
  useEffect(()=>{
    const shortcut=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&mobile){setMobile(false);return}
      if (document.querySelector('dialog[open]')) return
      const modifier=event.ctrlKey||event.metaKey
      if(modifier&&event.key.toLowerCase()==='k'){event.preventDefault();setMobile(false);setPalette(true);return}
      if(event.ctrlKey&&event.code==='Backquote'&&!system){event.preventDefault();setTerminalDock(docked?'closed':'open');return}
      if(!workspace)return
      if(modifier&&event.key.toLowerCase()==='s'){event.preventDefault();setDialog('save');return}
      const target=event.target instanceof Element?event.target:null
      if(!['cpu','replay'].includes(page) || target?.closest('input,textarea,select,button,[contenteditable],[role="button"]'))return
      if(event.code==='Space'&&(!workspace.finished||workspace.playing)){event.preventDefault();void execute(()=>api.play(!workspace.playing))}
      if(event.altKey&&event.key==='ArrowLeft'&&workspace.index>0){event.preventDefault();void execute(()=>api.seek({index:workspace.index-1}))}
      if(event.altKey&&event.key==='ArrowRight'&&!workspace.finished){event.preventDefault();void execute(()=>api.step())}
    }
    window.addEventListener('keydown',shortcut)
    return()=>window.removeEventListener('keydown',shortcut)
  },[workspace,page,execute,mobile,system,docked,setTerminalDock])

  const commands:Command[]=[
    ...destinations.map(item=>({...item,category:'Go to',run:()=>navigate(item.id)})),
    {id:'terminal-dock',label:docked?'Close terminal dock':'Open terminal dock',category:'Action',icon:Terminal,keywords:'lower bottom panel shell',
      run:()=>{setTerminalDock(docked?'closed':'open');if(system)navigate('cpu')}},
    ...(workspace?[
      {id:'save-active', label:'Save experiment', category:'Action',icon:Save,keywords:'store changes',run:()=>setDialog('save')},
      ...(!live&&!workspace.finished?[{id:'step-active',label:'Step forward',category:'Simulation',icon:StepForward,run:()=>void execute(()=>api.step())}]:[]),
      ...(!live&&(!workspace.finished||workspace.playing)?[{id:'play-active',label:workspace.playing?'Pause simulation':'Run simulation',category:'Simulation',
        icon:workspace.playing?Pause:Play,run:()=>void execute(()=>api.play(!workspace.playing))}]:[]),
      ...workspace.branches.map(item=>({id:`branch-${item.id}`,label:`Switch to ${item.name}`,category:'Branch',icon:GitBranch,
        keywords:'history revision',run:()=>void execute(()=>api.seek({branch:item.id}))})),
    ]:[]),
    ...saved.map(item=>({id:`experiment-${item.id}`,label:item.name,category:'Saved experiment',keywords:'open workload',icon:Database,run:()=>openExperiment(item)})),
    {id:'appearance',label:theme==='dark'?'Light appearance':'Dark appearance',category:'Preference',icon:theme==='dark'?Sun:Moon,
      keywords:'theme colors',run:()=>setTheme(theme==='dark'?'light':'dark')},
  ]
  return <OperationErrorContext.Provider value={error}><div className={`app-shell ${compact?'compact-shell':''} ${docked?'terminal-dock-open':''}`} data-module={page}>
    <a className="skip-link" href="#workbench-content" onClick={event=>{event.preventDefault();document.getElementById('workbench-content')?.focus()}}>Skip to workspace</a>
    {mobile&&<button className="mobile-shade" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <aside className={`shell-navigation ${mobile?'mobile-open':''}`} aria-label="Application navigation">
      <div className="primary-rail">
        <button type="button" className="rail-brand" title="Open overview" aria-label="Open overview" onClick={()=>navigate('overview')}>
          <BrandLogo compact/></button>
        <div className="rail-groups" role="group" aria-label="Workspace sections">
          {groups.map(group=><button key={group.id} type="button" title={group.label} aria-label={`${group.label} section`}
            aria-pressed={section?.id===group.id} onClick={()=>changeScope(group)}><group.icon size={19}/></button>)}
        </div>
        <div className="rail-bottom">
          {compact&&<IconButton icon={PanelLeftOpen} label="Expand navigation" onClick={toggleSidebar}/>}
          <IconButton icon={Settings2} label="Workspace settings" onClick={()=>navigate('settings')}/>
          <IconButton icon={theme==='dark'?Sun:Moon} label={theme==='dark'?'Use light theme':'Use dark theme'} onClick={()=>setTheme(theme==='dark'?'light':'dark')}/>
        </div>
      </div>
      <div className="sidebar">
        <div className="side-brand"><button type="button" onClick={()=>navigate('overview')} className="wordmark" aria-label="ChronOS overview"><BrandLogo/></button>
          <IconButton icon={PanelLeftClose} label="Collapse navigation" className="collapse-navigation" onClick={toggleSidebar}/>
          <IconButton icon={X} label="Close navigation panel" className="mobile-close" onClick={()=>setMobile(false)}/>
        </div>
        <Menu label="Switch workspace" align="start" className="workspace-switch" items={groups.map(group=>({
          id:group.id,label:group.label,icon:group.icon,selected:section?.id===group.id,action:()=>changeScope(group),
        }))}>
          <span className="workspace-mark"><Boxes size={17}/></span><span className="workspace-text"><strong>Local lab</strong><small>Operating systems</small></span>
        </Menu>
        <button type="button" id="navigation-search" className="sidebar-search" onClick={()=>{setMobile(false);setPalette(true)}}>
          <Search size={15}/><span>Search workspace</span><kbd>Ctrl K</kbd>
        </button>
        <nav className="section-nav">
          {groups.map(group=><div className="section-group" key={group.id}>
            <button type="button" className="section-toggle" aria-expanded={!folded.has(group.id)} aria-controls={`section-${group.id}`}
              onClick={()=>{folded.has(group.id)?folded.delete(group.id):folded.add(group.id);setFolds([...folded].join(','))}}>
              {group.label}<ChevronDown size={13}/>
            </button>
            <div id={`section-${group.id}`} className="section-links" hidden={folded.has(group.id)}>
              {group.items.map(item=><a key={item.id} href={`#${item.id}`} aria-current={page===item.id?'page':undefined}
                title={item.label} onClick={()=>setMobile(false)}><item.icon size={16}/><span>{item.label}</span></a>)}
            </div>
          </div>)}
        </nav>
        <div className="side-foot">
          <a href="#settings" className="side-settings" aria-current={page==='settings'?'page':undefined} onClick={()=>setMobile(false)}><Settings2 size={16}/> Settings</a>
          <div className="engine-state"><span className={workspace?'online':''}/><div><strong>{workspace?'Engine connected':'Connecting to engine'}</strong><small>Local workspace</small></div><Activity size={15}/></div>
        </div>
      </div>
    </aside>
    <div className="app-body" inert={mobile}>
      <header className="topbar">
        <div className="breadcrumbs">
          <IconButton icon={MenuIcon} label="Open navigation" className="mobile-menu" onClick={()=>setMobile(true)}/>
          {compact&&<IconButton icon={PanelLeftOpen} label="Show contextual navigation" className="mobile-compact-toggle" onClick={toggleSidebar}/>}
          <span>{section&&section.items[0].id!==page?<button type="button" onClick={()=>changeScope(section)}>{section.label}</button>:section?.label??'Workspace'}</span>
          <ChevronRight size={13}/><strong>{route.label}</strong>
        </div>
        <div className="top-actions">
          <IconButton icon={Search} label="Open command palette" className="toolbar-search" onClick={()=>setPalette(true)}/>
          {workspace&&!live&&<>
            <Menu label="Switch experiment" className="experiment-menu" items={[
              {id:'library',label:'Experiment library',icon:FolderOpen,action:()=>navigate('experiments')},
              ...saved.map(item=>({id:String(item.id),label:item.name,icon:Database,selected:workspace.experiment===item.id,action:()=>openExperiment(item)})),
              ...(libraryError?[{id:'error',label:libraryError,disabled:true,action:()=>{}}]:[]),
            ]}><Database size={15}/><span>{workspace.name}</span></Menu>
            {!system&&<Menu label="Select execution branch" className="branch-menu" items={workspace.branches.map(item=>({
              id:String(item.id),label:item.name,detail:`Tick ${item.time} · revision ${item.head}`,selected:item.id===workspace.active,
              icon:GitBranch,action:()=>void execute(()=>api.seek({branch:item.id})),
            }))}><GitBranch size={15}/><span>{branch?.name}</span></Menu>}
          </>}
          {system&&<Menu label="Select terminal session" className="branch-menu" items={terminal.sessions.map(item=>({id:item.id,label:item.name,
            selected:terminal.active===item.id,icon:Terminal,action:()=>{terminal.setActive(item.id);navigate('terminal')}}))}>
            <Terminal size={15}/><span>{terminal.sessions.find(item=>item.id===terminal.active)?.name??'Local shell'}</span></Menu>}
          <Menu label="Switch operating mode" className="mode-menu" items={[
            {id:'simulate',label:'Simulation Studio',icon:Cpu,selected:!system&&!live&&!historic&&!replay,action:()=>{navigate('cpu');if(workspace&&historic)void execute(()=>api.seek({index:workspace.head}))}},
            {id:'history',label:'Execution replay',icon:GitBranch,selected:!live&&(historic||replay),action:()=>navigate('replay')},
            {id:'live',label:'Live monitor',icon:Radio,selected:live,action:()=>navigate('live')},
            {id:'system',label:'Systems Terminal',icon:Terminal,selected:system,action:()=>navigate('terminal')},
          ]}>{system?<Terminal size={15}/>:live?<Radio size={15}/>:historic||replay?<GitBranch size={15}/>:<Cpu size={15}/>}<span>{mode}</span></Menu>
          <IconButton icon={theme==='dark'?Sun:Moon} label={theme==='dark'?'Switch to light appearance':'Switch to dark appearance'}
            className="top-theme" onClick={()=>setTheme(theme==='dark'?'light':'dark')}/>
          <button className="button small top-save" aria-label="Save" disabled={!workspace||busy} onClick={()=>setDialog('save')} title={dirty?'Save unsaved changes':'Save experiment'}>
            <Save size={15}/><span>Save</span>{dirty&&<i aria-hidden="true"/>}</button>
        </div>
      </header>
      <main className="workspace-main" id="workbench-content" aria-busy={busy} tabIndex={-1}>
        {(error||notice)&&<div className={`toast ${error?'toast-error':''}`} role={error?'alert':'status'}>{error?<AlertCircle size={17}/>:<Check size={17}/>}<span>{error||notice}</span>
          {error&&<IconButton icon={X} label="Dismiss message" onClick={dismiss}/>}</div>}
        {!workspace&&!live&&!system&&page!=='settings'&&<section className="panel connection"><Activity size={26}/><h1>ChronOS workspace</h1>
          <Empty>{error?'The local simulation server is unavailable.':'Connecting to the simulation server…'}</Empty>
          {error&&<button className="button" onClick={()=>void refresh()}><RotateCcw size={16}/> Retry connection</button>}</section>}
        {live&&<Live initialPid={livePid}/>}
        {system&&<Suspense fallback={<Empty>Opening Systems Terminal…</Empty>}><SystemsTerminal key={page} mode={page==='terminal'?'workspace':'history'} terminal={terminal} execute={execute}
          imported={()=>navigate('cpu')} openLive={openLinuxProcess} openDock={()=>{setTerminalDock('open');navigate('cpu')}}/></Suspense>}
        {workspace&&<>
          {page==='overview'&&<Overview workspace={workspace} navigate={navigate}/>}
          {page==='cpu'&&<Scheduling workspace={workspace} execute={execute} onReset={()=>setDialog('reset')} analytics={()=>compare('scheduling')}
            showInspector={panelOpen} toggleInspector={toggleInspector}/>}
          {page==='processes'&&<Processes workspace={workspace} execute={execute}/>}
          {page==='memory'&&<MemoryPage workspace={workspace} execute={execute} analytics={compare}/>}
          {page==='deadlocks'&&<Deadlocks workspace={workspace} execute={execute}/>}
          {page==='synchronization'&&<Synchronization workspace={workspace} execute={execute} analytics={()=>compare('synchronization')}/>}
          {page==='replay'&&<Replay workspace={workspace} execute={execute} reset={()=>setDialog('reset')} compare={()=>compare('branches')}/>}
          {page==='analytics'&&<Analytics key={analyticsMode} workspace={workspace} initial={analyticsMode}/>}
          {page==='experiments'&&<Experiments workspace={workspace} execute={execute} save={()=>setDialog('save')} navigate={navigate}/>}
        </>}
        {page==='settings'&&<Settings theme={theme} setTheme={setTheme} inspector={panelOpen} toggleInspector={toggleInspector} collapsed={compact} toggleSidebar={toggleSidebar}/>}
      </main>
      {docked&&<section className="terminal-dock" style={{height:`${dockHeight}px`,'--terminal-dock-height':`${dockHeight}px`} as CSSProperties} aria-label="Docked Systems Terminal">
        <div role="separator" aria-label="Resize terminal dock" aria-orientation="horizontal" tabIndex={0} className="terminal-dock-handle"
          aria-valuemin={245} aria-valuemax={Math.max(245,window.innerHeight-110)} aria-valuenow={Number(dockHeight)}
          onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);resizeDock(event.clientY)}}
          onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))resizeDock(event.clientY)}}
          onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();resizeDock(window.innerHeight-Number(dockHeight)+(event.key==='ArrowUp'?-20:20))}}}/>
        <Suspense fallback={<Empty>Opening terminal dock…</Empty>}><SystemsTerminal key="terminal-dock" mode="dock" terminal={terminal} execute={execute} imported={()=>navigate('cpu')} openLive={openLinuxProcess}
          closeDock={()=>setTerminalDock('closed')}/></Suspense>
      </section>}
      <footer className="status-bar">
        <span><i className={live||system?'status-live':''}/>{system?`Local shell · ${terminal.sessions.length} ${terminal.sessions.length===1?'session':'sessions'}`:live?'Host counters · Read-only':!workspace?(error?'Disconnected':'Connecting'):workspace.playing?'Running':historic?'Historical revision':'Paused'}</span>
        {workspace&&!live&&!system&&<><span className="status-experiment">{workspace.name}</span><span className="status-tick">Tick {workspace.state.time} <span>·</span> Rev {workspace.index}</span>
          <span className={dirty?'save-dirty':''}>{dirty?'Unsaved changes':workspace.experiment?'Saved to workspace':'Unsaved experiment'}</span></>}
      </footer>
    </div>
    {palette&&<CommandPalette commands={commands} close={()=>setPalette(false)}/>}
    {dialog==='save'&&workspace&&<SaveDialog workspace={workspace} execute={execute} close={()=>setDialog(undefined)}/>}
    {dialog==='reset'&&<Dialog title="Reset simulation?" submitLabel="Reset simulation" onClose={()=>setDialog(undefined)}
      onSubmit={()=>execute(()=>api.reset(),'Simulation reset')}>
      <p>Reset returns to the loaded configuration and replaces the active execution history. Saved experiments remain in SQLite.</p>
    </Dialog>}
    {pendingOpen&&<Dialog title={`Open ${pendingOpen.name}?`} submitLabel="Open experiment" onClose={()=>setPendingOpen(undefined)}
      onSubmit={()=>loadExperiment(pendingOpen)}>
      <p>Opening this experiment discards unsaved changes in the current workspace.</p>
      <button type="button" className="text-button" onClick={()=>{setPendingOpen(undefined);setDialog('save')}}><ArrowLeftRight size={15}/> Save current experiment first <ArrowRight size={14}/></button>
    </Dialog>}
  </div></OperationErrorContext.Provider>
}
