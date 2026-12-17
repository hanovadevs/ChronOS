import { useState } from 'react'
import { ArrowRight, Binary, Database, HardDrive, Layers3, Plus, Settings2 } from 'lucide-react'
import { Dialog, Field, hex, list, number, PageHeader, Panel, StatStrip, Table } from '../components/ui'
import { api, type Execute } from '../services/api'
import type { MemoryBlock, Workspace } from '../services/types'
import { AddressSpace } from '../visualizations/AddressSpace'

const strategies = {first:'First Fit',best:'Best Fit',worst:'Worst Fit'}
export function MemoryPage({workspace,execute,analytics}: {workspace:Workspace;execute:Execute;analytics:(kind:string)=>void}) {
  const [tab,setTab] = useState<'physical'|'paging'>(()=>workspace.name==='Page replacement'?'paging':'physical')
  const [dialog,setDialog] = useState<'memory'|'allocate'|'paging'>()
  const [address,setAddress] = useState(0)
  const [frame,setFrame] = useState(0)
  const [runtime,setRuntime] = useState(false)
  const {memory}=workspace.state
  const paging = runtime ? workspace.state.runtimePaging : workspace.state.paging
  const stats = workspace.metrics.memory
  const lastAllocation = workspace.events.findLast(event=>event.type==='memory.unavailable'||
    ((event.type==='memory.allocated'||event.type==='memory.released')&&typeof event.details.owner==='number'))
  const historical = workspace.index < workspace.head
  const block = memory.blocks.find(b=>address>=b.start && address<b.start+b.size) ?? memory.blocks[0]
  const owner = (b:MemoryBlock) => b.pid > 0 ? workspace.state.processes.find(p=>p.pid===b.pid)?.name ?? `P${b.pid}` : b.pid < 0 ? `Allocation A${-b.pid}` : 'Free space'
  return <>
    <PageHeader tag="Simulation / Address space" title="Memory Management" description="Inspect physical partitions and translate virtual addresses frame by frame."
      actions={<button className="button" onClick={()=>analytics(tab==='physical'?'memory':'paging')}>Compare strategies <ArrowRight size={16} /></button>} />
    <div className="tabs instrument-tabs" aria-label="Memory workspace"><button aria-pressed={tab==='physical'} onClick={()=>setTab('physical')}><HardDrive size={16}/> Physical memory</button>
      <button aria-pressed={tab==='paging'} onClick={()=>setTab('paging')}><Layers3 size={16}/> Virtual memory</button></div>
    {tab==='physical' ? <>
      <div className="workspace-columns memory-workbench"><div className="column-stack">
        <Panel title="Physical address space" subtitle={`${memory.mode === 'fixed' ? 'Fixed' : 'Variable'} partitioning · ${strategies[memory.strategy as keyof typeof strategies]}`} icon={HardDrive}
          action={<div className="panel-actions"><button className="button small" disabled={historical} onClick={()=>setDialog('memory')}><Settings2 size={15}/> Configure</button>
            <button className="button small primary" disabled={historical} onClick={()=>setDialog('allocate')}><Plus size={14}/> Allocate</button></div>}>
          <AddressSpace memory={memory} selected={block} owner={owner} select={setAddress}/>
          {lastAllocation && <div className="decision-note" role="status"><HardDrive size={16}/> {lastAllocation.message}</div>}
        </Panel>
        <Panel title="Partitions" subtitle="End addresses are exclusive" icon={Layers3}>
          <Table id={b=>b.start} rows={memory.blocks} select={b=>setAddress(b.start)} selected={block.start} columns={[
            {key:'start',label:'Start',cell:b=><code>{hex(b.start)}</code>,sort:b=>b.start},{key:'end',label:'End',cell:b=><code>{hex(b.start+b.size)}</code>},
            {key:'owner',label:'Owner',cell:b=>owner(b),sort:b=>owner(b)},{key:'size',label:'Size (KiB)',cell:b=>b.size,sort:b=>b.size,numeric:true},
            {key:'used',label:'Used (KiB)',cell:b=>b.used,numeric:true},
          ]}/>
        </Panel>
      </div><div className="column-stack"><Panel title="Memory balance" icon={HardDrive}><div className="inspector-body">
        <div className="memory-total"><strong>{number(stats.allocated)}</strong><span>/ {number(memory.total)} KiB used</span></div>
        <div className="memory-balance" aria-label={`${stats.allocated} used, ${stats.internal} internal waste, ${stats.free} free KiB`}>
          <i style={{width:`${100*stats.allocated/memory.total}%`}}/><i style={{width:`${100*stats.internal/memory.total}%`}}/>
        </div>
        <dl className="kv"><div><dt>Free space</dt><dd>{number(stats.free)} KiB</dd></div><div><dt>Largest free block</dt><dd>{number(stats.largest)} KiB</dd></div>
          <div><dt>Internal fragmentation</dt><dd>{number(stats.internal)} KiB</dd></div><div><dt>External fragmentation</dt><dd>{number(stats.external)} KiB</dd></div></dl>
      </div></Panel><Panel title="Partition inspector" icon={Database}><div className="inspector-body">
        <h3>{owner(block)}</h3><dl className="kv"><div><dt>Start address</dt><dd>{hex(block.start)}</dd></div>
          <div><dt>End address</dt><dd>{hex(block.start+block.size)}</dd></div><div><dt>Capacity</dt><dd>{block.size} KiB</dd></div>
          <div><dt>Internal waste</dt><dd>{block.pid ? block.size-block.used : 0} KiB</dd></div></dl>
        {block.pid < 0 && <button className="button danger" disabled={historical} onClick={()=>void execute(()=>api.action('memory.release',{owner:-block.pid}),'Allocation released')}>Release A{-block.pid}</button>}
        <div className="memory-strategy"><Field label="Allocation strategy"><select aria-label="Allocation strategy" disabled={historical} value={memory.strategy}
          onChange={e=>{const strategy=e.currentTarget.value;void execute(()=>api.action('memory.strategy',{strategy}))}}>
          {Object.entries(strategies).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></Field></div>
      </div></Panel></div></div>
    </> : <>
      <StatStrip items={[{label:'References',value:runtime ? paging.cursor : `${paging.cursor} / ${paging.references.length}`},{label:'Page faults',value:paging.faults},
        {label:'Page hits',value:paging.hits},{label:'Fault rate',value:`${number(paging.cursor ? 100*paging.faults/paging.cursor : 0)}%`}]}/>
      <div className="workspace-columns"><div className="column-stack"><Panel title="Physical frames" icon={Layers3}
        subtitle={`${paging.pageSize} bytes per page · ${paging.strategy.toUpperCase()}`}
        action={<div className="panel-actions"><select aria-label="Paging scope" value={runtime ? 'runtime':'standalone'} onChange={e=>{setRuntime(e.currentTarget.value==='runtime');setFrame(0)}}>
          <option value="standalone">Reference string</option><option value="runtime">Workload processes</option></select>
          <button className="button small" disabled={historical} onClick={()=>setDialog('paging')}><Settings2 size={15}/> Configure</button>
          {!runtime && <button className="button small primary" disabled={historical || paging.cursor>=paging.references.length}
            onClick={()=>void execute(()=>api.action('paging.reference'))}>Next reference <ArrowRight size={15}/></button>}</div>}>
        <div className="frame-grid">{paging.frames.map((page,i)=><button key={i} aria-pressed={frame===i} data-resident={page>=0} className={frame===i?'frame active-frame':'frame'} onClick={()=>setFrame(i)}>
          <code>FRAME {String(i).padStart(2,'0')}</code><strong>{page < 0 ? 'Empty' : `${paging.owners[i] ? `P${paging.owners[i]} · ` : ''}Page ${page}`}</strong><small>{hex(i*paging.pageSize)}</small></button>)}</div>
        {runtime ? <div className="references">Workload addresses are referenced as their processes run. Integrated paging uses FIFO or LRU.</div> :
          <div className="references"><div className="eyebrow">Logical addresses</div><div>{paging.references.map((value,i)=><code key={i}
          className={i===paging.cursor?'next-ref':i<paging.cursor?'used-ref':''} title={`Reference ${i+1}`}>{value}</code>)}</div></div>}
        <Table id={r=>r.index} rows={paging.trace.map((a,index)=>({...a,index:index+paging.cursor-paging.trace.length})).reverse()}
          empty={runtime?'Run a process with configured virtual addresses.':'Step a reference to see its address translation.'}
          columns={[{key:'ref',label:'#',cell:r=>r.index+1},{key:'owner',label:'Process',cell:r=>r.owner ? `P${r.owner}` : '—'},{key:'address',label:'Logical',cell:r=><code>{hex(r.address)}</code>},
            {key:'page',label:'Page',cell:r=>r.page},{key:'frame',label:'Frame',cell:r=>r.frame},{key:'physical',label:'Physical',cell:r=><code>{hex(r.physical)}</code>},
            {key:'result',label:'Result',cell:r=><span className={r.hit?'ok-text':'warning-text'}>{r.hit?'Hit':r.evicted>=0?`Fault · evicted ${r.evicted}`:'Fault'}</span>}]}/>
      </Panel></div><Panel title="Page table" icon={Binary}><div className="inspector-body">
        <dl className="kv"><div><dt>Selected frame</dt><dd>{Math.min(frame,paging.frames.length-1)}</dd></div>
          <div><dt>Resident page</dt><dd>{(paging.frames[frame] ?? -1) < 0 ? '—' : paging.frames[frame]}</dd></div>
          {paging.last && <><div><dt>Last logical address</dt><dd>{hex(paging.last.address)}</dd></div>
            <div><dt>Page offset</dt><dd>{paging.last.offset} B</dd></div><div><dt>Physical address</dt><dd>{hex(paging.last.physical)}</dd></div></>}</dl>
        <Table id={entry=>entry.frame} rows={paging.frames.map((page,frame)=>({page,frame,owner:paging.owners[frame]})).filter(entry=>entry.page>=0)}
          empty="No resident pages." columns={[{key:'owner',label:'Process',cell:r=>r.owner ? `P${r.owner}`:'—'},
            {key:'page',label:'Page',cell:r=>r.page,sort:r=>r.page},{key:'frame',label:'Frame',cell:r=>r.frame}]}/>
      </div></Panel></div>
    </>}
    {dialog==='memory' && <Dialog title="Configure physical memory" onClose={()=>setDialog(undefined)}
      onSubmit={data=>execute(()=>api.action('memory.configure',{total:Number(data.get('total')),mode:data.get('mode'),partition:Number(data.get('partition')),strategy:data.get('strategy')}))}>
      <div className="form-grid"><Field label="Physical size (KiB)"><input type="number" name="total" min="1" max="1048576" defaultValue={memory.total} required/></Field>
        <Field label="Partitioning"><select name="mode" defaultValue={memory.mode}><option value="variable">Variable partitions</option><option value="fixed">Fixed partitions</option></select></Field>
        <Field label="Fixed partition size (KiB)"><input type="number" name="partition" min="1" max="1048576" defaultValue={memory.partition} required/></Field>
        <Field label="Fit strategy"><select name="strategy" defaultValue={memory.strategy}>{Object.entries(strategies).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></Field>
      </div><small>Release standalone blocks or finish active processes before changing partition layout.</small>
    </Dialog>}
    {dialog==='allocate' && <Dialog title="Allocate a standalone block" submitLabel="Allocate memory" onClose={()=>setDialog(undefined)}
      onSubmit={data=>execute(()=>api.action('memory.allocate',{owner:Number(data.get('owner')),size:Number(data.get('size'))}))}>
      <div className="form-grid"><Field label="Allocation number"><input type="number" name="owner" min="1" max="99999"
        defaultValue={1+Math.max(0,...memory.blocks.map(b=>-b.pid))} required/></Field>
        <Field label="Requested size (KiB)"><input type="number" name="size" min="1" max="1048576" defaultValue="64" required/></Field></div>
    </Dialog>}
    {dialog==='paging' && <Dialog title="Configure paging experiment" onClose={()=>setDialog(undefined)} onSubmit={data=>execute(()=>api.action('paging.configure',{
      strategy:data.get('strategy'),pageSize:Number(data.get('pageSize')),count:Number(data.get('count')),references:list(String(data.get('references'))),
    }))}>
      <Field label="Replacement policy"><select name="strategy" defaultValue={workspace.state.paging.strategy}><option value="fifo">FIFO</option><option value="lru">LRU</option><option value="optimal">Optimal</option></select></Field>
      <div className="form-grid"><Field label="Page size (bytes)"><input type="number" name="pageSize" min="1" max="65536" defaultValue={paging.pageSize} required/></Field>
        <Field label="Frame count"><input type="number" name="count" min="1" max="32" defaultValue={paging.count} required/></Field></div>
      <Field label="Logical address sequence" help="Provide byte addresses in order. Optimal inspects the remaining sequence.">
        <textarea name="references" rows={3} defaultValue={workspace.state.paging.references.join(', ')}/></Field>
    </Dialog>}
  </>
}
