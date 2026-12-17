import { ArrowRight, Cpu, GitBranch, HardDrive, Workflow, Radio, Database, GitFork } from 'lucide-react'
import { Empty, Field, number, PageHeader, Panel } from '../components/ui'
import { algorithms, type Workspace } from '../services/types'
import { CoreMeters } from '../visualizations/Timeline'

const modules = [
  ['cpu','CPU Scheduling','Inspect work on each CPU lane and compare scheduler policies.',Cpu],
  ['memory','Memory Management','Explore physical partitions, address translation, and page replacement.',HardDrive],
  ['deadlocks','Deadlocks','Find cycles and test resource requests against Banker’s safety test.',GitFork],
  ['synchronization','Synchronization','Step thread interleavings and observe contention.',Workflow],
  ['replay','Execution Replay','Restore checkpoints and branch from any recorded revision.',GitBranch],
  ['live','Live System','Read CPU, memory, and process counters from the Linux kernel.',Radio],
] as const
export function Overview({workspace,navigate}: {workspace:Workspace;navigate:(page:string)=>void}) {
  return <>
    <PageHeader tag="Workspace / Operating systems lab" title="Overview" description="Explore operating system behavior through a deterministic, inspectable simulation."
      actions={<button className="button primary" onClick={()=>navigate('experiments')}><Database size={16}/> Open experiments</button>}/>
    <div className="overview-active"><div><div className="eyebrow">Active experiment</div><h2>{workspace.name}</h2>
      <div className="overview-context"><code>REV {workspace.index}</code><code>TICK {workspace.state.time}</code><span>{workspace.branches.length} execution {workspace.branches.length===1?'branch':'branches'}</span></div>
      <button className="button primary" onClick={()=>navigate('cpu')}>Open execution console <ArrowRight size={16}/></button></div>
      <div className="overview-core"><span className="eyebrow">{algorithms[workspace.state.policy.algorithm]}</span><strong>{number(workspace.metrics.utilization)}<small>%</small></strong>
        <CoreMeters workspace={workspace}/></div>
    </div>
    <div className="workspace-columns overview-workbench"><Panel title="Explore the laboratory"><div className="module-list">{modules.map(([key,title,description,Icon])=>
      <button key={key} onClick={()=>navigate(key)}><span className="module-icon"><Icon size={20}/></span>
        <span><strong>{title}</strong><small>{description}</small></span><ArrowRight size={17}/></button>)}</div></Panel>
      <div className="column-stack"><Panel title="Process states" icon={Cpu}><div className="inspector-body"><dl className="kv">
        {['New','Ready','Running','Blocked','Suspended','Terminated'].map(state=><div key={state}><dt>{state}</dt><dd>{workspace.state.processes.filter(process=>process.state===state).length}</dd></div>)}</dl></div></Panel>
        <Panel title="Recent transitions">{workspace.events.length?<div className="overview-events">{workspace.events.slice(-5).reverse().map((event,index)=>
          <div key={index}><code>t={event.tick}</code><span>{event.message}</span></div>)}</div>:<Empty>No simulation transitions have been recorded.</Empty>}</Panel></div>
    </div>
  </>
}

export function Settings({theme,setTheme,inspector,toggleInspector,collapsed,toggleSidebar}: {
  theme:string;setTheme:(theme:'light'|'dark')=>void;inspector:boolean;toggleInspector:()=>void;collapsed:boolean;toggleSidebar:()=>void
}) {
  return <>
    <PageHeader tag="Workspace / Preferences" title="Settings" description="Set your appearance and panel preferences for this browser."/>
    <div className="settings-layout"><Panel title="Appearance and panels" className="settings-panel"><div className="inspector-body">
      <Field label="Color theme"><select value={theme} onChange={e=>setTheme(e.currentTarget.value as 'light'|'dark')}><option value="light">Light</option><option value="dark">Dark</option></select></Field>
      <label className="check-field"><input type="checkbox" checked={inspector} onChange={toggleInspector}/> Show scheduler inspector</label>
      <label className="check-field"><input type="checkbox" checked={collapsed} onChange={toggleSidebar}/> Use compact desktop navigation</label>
    </div></Panel>
    <Panel title="Keyboard shortcuts" className="settings-panel"><dl className="kv shortcut-list">
      <div><dt>Search commands and destinations</dt><dd><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd></dd></div>
      <div><dt>Run or pause simulation on CPU / Replay</dt><dd><kbd>Space</kbd></dd></div>
      <div><dt>Previous revision on CPU / Replay</dt><dd><kbd>Alt</kbd> + <kbd>←</kbd></dd></div>
      <div><dt>Step forward on CPU / Replay</dt><dd><kbd>Alt</kbd> + <kbd>→</kbd></dd></div>
      <div><dt>Save experiment</dt><dd><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>S</kbd></dd></div>
      <div><dt>Dismiss dialog</dt><dd><kbd>Esc</kbd></dd></div>
    </dl></Panel></div>
  </>
}
