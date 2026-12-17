import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import type { Workspace } from '../src/services/types'

async function start(request: APIRequestContext, preset: string, name = 'Browser test') {
  const response = await request.post('/api/simulation/init',{data:{preset,name}})
  expect(response.ok()).toBeTruthy()
}
async function state(request:APIRequestContext):Promise<Workspace> {
  return (await request.get('/api/state')).json()
}
async function open(page:Page, route:string, title:string) {
  await page.goto('/#'+route)
  await expect(page.getByRole('heading',{name:title,exact:true,level:1})).toBeVisible()
}
test('creates a multiburst workload, schedules it, and inspects lifecycle and validation',async({page,request})=>{
  await start(request,'empty')
  await open(page,'cpu','CPU Scheduling')
  await page.getByRole('button',{name:'New process'}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('Process name').fill('Browser Worker')
  await dialog.getByLabel('CPU / I/O bursts').fill('2, 2, 3')
  await dialog.getByLabel('Virtual addresses').fill('0, 512, 32')
  await dialog.getByRole('button',{name:'Create process'}).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button',{name:'Configure',exact:true}).click()
  await dialog.getByLabel('Scheduling algorithm').selectOption('SRTF')
  await dialog.getByLabel('CPU cores').fill('1')
  await dialog.getByRole('button',{name:'Apply settings'}).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button',{name:'Run up to 250 ticks'}).click()
  await expect(page.getByText('1 completed process',{exact:true})).toBeVisible()
  const result=await state(request)
  expect(result.state.time).toBe(7)
  expect(result.metrics.waiting).toBe(0)
  expect(result.state.runtimePaging.faults).toBe(2)
  await page.getByRole('link',{name:'Processes',exact:true}).click()
  await page.getByRole('searchbox',{name:'Search processes'}).fill('browser worker')
  await page.getByRole('button',{name:'P01',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Browser Worker'})).toBeVisible()
  await expect(page.getByText('Waiting for I/O until t=4',{exact:true})).toBeVisible()
  const invalid=await request.post('/api/action',{data:{action:'policy',values:{quantum:0}}})
  expect(invalid.status()).toBe(422)
  expect(await invalid.json()).toMatchObject({error:{code:'invalid_request'}})
  const malformed=await request.post('/api/action',{data:Buffer.from('{'),headers:{'Content-Type':'application/json'}})
  expect(malformed.status()).toBe(400)
})
test('restores, forks, compares, saves, opens, and exports actual execution history',async({page,request})=>{
  await start(request,'textbook')
  await request.post('/api/simulation/step',{data:{count:14}})
  const original=await state(request)
  await request.post('/api/replay/seek',{data:{time:4}})
  await open(page,'replay','Execution Replay')
  await page.getByRole('button',{name:'Add checkpoint',exact:true}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('Checkpoint name').fill('Before scheduling fork')
  await dialog.getByRole('button',{name:'Save checkpoint'}).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button',{name:'Fork branch',exact:true}).click()
  await dialog.getByLabel('Branch name').fill('FIFO alternative')
  await dialog.getByLabel('Scheduling algorithm').selectOption('FCFS')
  await dialog.getByRole('button',{name:'Create branch'}).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button',{name:'Open branch FIFO alternative'})).toBeVisible()
  await page.getByRole('button',{name:'Run up to 250 ticks'}).click()
  await expect.poll(async()=> (await state(request)).finished).toBe(true)
  await page.getByRole('button',{name:'Open branch Main',exact:true}).click()
  await expect.poll(async()=> (await state(request)).state).toEqual(original.state)
  await expect(page.getByRole('heading',{name:'Branch comparison',exact:true})).toBeVisible()
  await expect(page.getByRole('columnheader',{name:/FCFS · t/})).toBeVisible()
  await page.getByRole('button',{name:'Compare branches'}).click()
  await expect(page.getByRole('heading',{name:'Analytics',exact:true})).toBeVisible()
  await expect(page.getByRole('table').first().getByText('FIFO alternative')).toBeVisible()
  const name=`Browser replay ${Date.now()}`
  await page.getByRole('button',{name:'Save',exact:true}).click()
  await dialog.getByLabel('Experiment name').fill(name)
  await dialog.getByRole('button',{name:'Save experiment'}).click()
  await expect(dialog).toBeHidden()
  const saved=await state(request)
  await start(request,'empty')
  await open(page,'experiments','Experiments')
  await page.getByRole('button',{name,exact:true}).click()
  await dialog.getByRole('button',{name:'Open',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Execution Replay',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:/Before scheduling fork/})).toBeVisible()
  const exported=await (await request.get('/api/export/json')).json()
  expect(exported.observed.branches).toHaveLength(2)
  expect(exported.eventHistory[1].events.some((event:{type:string})=>event.type==='branch.created')).toBe(true)
  expect((await (await request.get('/api/export/csv')).text())).toContain('completion')
  await request.post('/api/experiments/delete',{data:{id:saved.experiment,confirmed:true}})
})
test('plays and pauses on the server and scrubs the recorded timeline',async({page,request})=>{
  await start(request,'mixed')
  await open(page,'cpu','CPU Scheduling')
  await page.getByRole('button',{name:'Run',exact:true}).click()
  await expect(page.getByRole('button',{name:'Pause',exact:true})).toBeVisible()
  await expect.poll(async()=> (await state(request)).state.time).toBeGreaterThanOrEqual(2)
  await page.getByRole('button',{name:'Pause',exact:true}).click()
  await expect.poll(async()=> (await state(request)).playing).toBe(false)
  const paused=await state(request)
  const historical=await request.post('/api/replay/snapshot',{data:{index:0}})
  expect((await historical.json()).state.time).toBe(0)
  expect((await state(request)).index).toBe(paused.index)
  await page.getByRole('slider',{name:'Scrub execution history'}).fill('0')
  await expect(page.getByRole('main').getByText('Historical revision',{exact:true})).toBeVisible()
  await expect.poll(async()=> (await state(request)).state.time).toBe(0)
  await page.getByRole('button',{name:'Return to latest'}).click()
  await expect.poll(async()=> (await state(request)).index).toBe(paused.head)
})
test('allocates physical memory, translates a reference, and recovers a deadlock',async({page,request})=>{
  await start(request,'empty')
  await open(page,'memory','Memory Management')
  await page.getByRole('button',{name:'Allocate',exact:true}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByLabel('Requested size (KiB)').fill('192')
  await dialog.getByRole('button',{name:'Allocate memory'}).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button',{name:/Allocation A1 from/}).click()
  await expect(page.getByRole('heading',{name:'Allocation A1'})).toBeVisible()
  await page.getByRole('button',{name:'Release A1'}).click()
  await expect.poll(async()=> (await state(request)).metrics.memory.free).toBe(1024)
  await page.getByRole('button',{name:'Virtual memory'}).click()
  await page.getByRole('button',{name:'Next reference'}).click()
  await expect.poll(async()=> (await state(request)).state.paging.faults).toBe(1)
  await page.getByRole('link',{name:'Deadlocks'}).click()
  await page.getByRole('button',{name:'Load circular wait'}).click()
  await dialog.getByRole('button',{name:'Load experiment'}).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Cycle involves P1, P2.')).toBeVisible()
  await page.getByRole('button',{name:'Recover',exact:true}).click()
  await dialog.getByRole('button',{name:'Terminate and recover'}).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async()=> (await state(request)).resourceReport.deadlocked).toEqual([])
})
test('runs synchronization and reads separately sampled Linux data',async({page,request})=>{
  await start(request,'synchronization')
  await open(page,'synchronization','Synchronization')
  for(let i=1;i<=5;i++){
    await page.getByRole('button',{name:'Step',exact:true}).click()
    await expect.poll(async()=> (await state(request)).state.sync.tick).toBe(i)
  }
  await expect(page.getByText('Deadlock detected',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Run thread demo'}).click()
  await expect(page.getByText('1830',{exact:true})).toBeVisible()
  await page.getByRole('link',{name:'Live System'}).click()
  await expect(page.getByRole('heading',{name:'Kernel process table'})).toBeVisible()
  await page.getByRole('button',{name:'Show tree'}).click()
  await expect(page.getByRole('heading',{name:'Process tree',exact:true})).toBeVisible()
  await expect.poll(async()=> (await (await request.get('/api/live')).json()).cpu).not.toBeNull()
  expect((await state(request)).state.sync.tick).toBe(5)
})
test('all modules render at desktop, tablet, and phone widths without page overflow',async({page,request})=>{
  await start(request,'mixed')
  await request.post('/api/simulation/step',{data:{count:21}})
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  const screens=[
    ['overview','Overview'],['cpu','CPU Scheduling'],['processes','Processes'],['memory','Memory Management'],['deadlocks','Deadlocks'],
    ['synchronization','Synchronization'],['replay','Execution Replay'],['live','Live System'],['analytics','Analytics'],['experiments','Experiments'],['settings','Settings'],
  ]
  for(const width of [1440,820,390,320]){
    await page.setViewportSize({width,height:950})
    for(const [route,title] of screens){
      await open(page,route,title)
      await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1)
    }
  }
  await page.getByRole('button',{name:'Open navigation'}).click()
  await page.getByRole('link',{name:'CPU Scheduling'}).click()
  await expect(page.getByRole('heading',{name:'CPU Scheduling',level:1})).toBeVisible()
  await page.getByRole('button',{name:'Switch to dark appearance'}).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  expect(errors).toEqual([])
})

test('searches navigation by intent and persists the contextual sidebar',async({page,request})=>{
  await start(request,'mixed')
  await open(page,'cpu','CPU Scheduling')
  await page.keyboard.press('Control+k')
  const command=page.getByRole('dialog',{name:'Command palette'})
  const search=command.getByRole('combobox')
  await expect(search).toBeFocused()
  await search.fill('paging fragmentation')
  await expect(command.getByRole('option',{name:/Memory Management/})).toBeVisible()
  await search.press('Enter')
  await expect(page.getByRole('heading',{name:'Memory Management',exact:true})).toBeVisible()
  const simulation=page.getByRole('navigation').getByRole('button',{name:'Simulation',exact:true})
  await simulation.click()
  await expect(page.getByRole('link',{name:'Processes',exact:true})).toBeHidden()
  await page.reload()
  await expect(simulation).toHaveAttribute('aria-expanded','false')
  await page.getByRole('button',{name:'Collapse navigation',exact:true}).click()
  await page.reload()
  await expect(page.getByRole('button',{name:'Expand navigation',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Simulation section'}).click()
  await expect(page.getByRole('heading',{name:'CPU Scheduling',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Expand navigation',exact:true}).click()
  await expect(page.getByRole('link',{name:'Processes',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Switch operating mode'}).click()
  await page.getByRole('menuitem',{name:'Live monitor'}).click()
  await expect(page.getByRole('heading',{name:'Live System',exact:true})).toBeVisible()
})

test('searches and groups the library, duplicates through the context menu, and guards unsaved switches',async({page,request})=>{
  await start(request,'mixed')
  const label=`Workbench QA ${Date.now()}`
  const first=(await (await request.post('/api/experiments/save',{data:{name:label}})).json() as Workspace).experiment
  await open(page,'experiments','Experiments')
  const search=page.getByRole('searchbox',{name:'Search experiment library'})
  await search.fill(label)
  await page.getByLabel('Group by date').check()
  await expect(page.getByText(/\d{4}-\d{2}-\d{2} UTC/).first()).toBeVisible()
  await page.getByRole('button',{name:`Actions for ${label}`,exact:true}).click()
  await page.getByRole('menuitem',{name:'Duplicate',exact:true}).click()
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('button',{name:'Duplicate',exact:true}).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button',{name:`${label} copy`,exact:true})).toBeVisible()
  await page.getByRole('link',{name:'CPU Scheduling'}).click()
  await page.getByRole('button',{name:'Step forward',exact:true}).click()
  await expect(page.getByRole('contentinfo').getByText('Unsaved changes')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('contentinfo').getByText('Unsaved changes')).toBeVisible()
  await page.getByRole('button',{name:'Switch experiment'}).click()
  await page.getByRole('menuitem',{name:`${label} copy`,exact:true}).click()
  await expect(dialog.getByText(/discards unsaved changes/)).toBeVisible()
  await dialog.getByRole('button',{name:'Open experiment',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Execution Replay',exact:true})).toBeVisible()
  const copy=(await state(request)).experiment
  expect(copy).not.toBe(first)
  for(const id of [first,copy])await request.post('/api/experiments/delete',{data:{id,confirmed:true}})
})

test('uses Botanical & Graphite on every workspace in both themes',async({page,request})=>{
  await start(request,'mixed','Palette verification')
  await request.post('/api/simulation/step',{data:{count:27}})
  const screens=[['overview','Overview'],['cpu','CPU Scheduling'],['processes','Processes'],['memory','Memory Management'],
    ['deadlocks','Deadlocks'],['synchronization','Synchronization'],['replay','Execution Replay'],['live','Live System'],
    ['analytics','Analytics'],['experiments','Experiments'],['settings','Settings']]
  const rgb=(hex:string)=>[0,2,4].map(offset=>parseInt(hex.slice(offset+1,offset+3),16))
  const luminance=(hex:string)=>rgb(hex).map(value=>value/255)
    .map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
    .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0)
  const contrast=(a:string,b:string)=>{
    const left=luminance(a),right=luminance(b)
    return (Math.max(left,right)+.05)/(Math.min(left,right)+.05)
  }
  const palette=['--process-olive','--process-clay','--process-wheat','--process-rosewood','--process-pebble']
  await open(page,'cpu','CPU Scheduling')
  for(const theme of ['light','dark']){
    if(theme==='dark')await page.getByRole('button',{name:'Switch to dark appearance'}).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
    const tokens=['--ink','--app','--muted','--sidebar','--accent','--tint','--focus','--field','--line-strong',
      '--primary-ink','--primary-bg','--primary-hover','--primary-pressed','--green','--green-tint',
      '--amber','--amber-tint','--red','--red-tint','--console-text','--console-muted','--console','--context-switch','--process-ink',...palette]
    const colors=await page.evaluate(names=>{
      const styles=getComputedStyle(document.documentElement)
      return Object.fromEntries(names.map(name=>[name,styles.getPropertyValue(name).trim().toUpperCase()]))
    },tokens)
    const textPairs=[['--ink','--app'],['--muted','--sidebar'],['--accent','--tint'],['--console-text','--console'],['--console-muted','--console'],['--console-text','--context-switch'],
      ['--primary-ink','--primary-bg'],['--primary-ink','--primary-hover'],['--primary-ink','--primary-pressed'],
      ['--green','--green-tint'],['--amber','--amber-tint'],['--red','--red-tint'],...palette.map(token=>['--process-ink',token])]
    for(const [foreground,background] of textPairs)expect(contrast(colors[foreground],colors[background]),`${theme} ${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5)
    for(const token of ['--focus','--line-strong'])expect(contrast(colors[token],colors['--field']),`${theme} ${token}`).toBeGreaterThanOrEqual(3)
    expect(palette.map(token=>colors[token])).toEqual(['#A5B77A','#CF8B71','#DFCA84','#B68D9D','#BBB5AB'])

    for(const [route,title] of screens){
      await open(page,route,title)
      if(route==='live')await expect(page.locator('.host-chart')).toBeVisible()
      if(route==='analytics')await expect(page.locator('.comparison-chart')).toBeVisible()
      const coolColors=await page.evaluate(()=>{
        const properties=['color','backgroundColor','borderTopColor','outlineColor','fill','stroke','accentColor','boxShadow'] as const
        const hits=new Set<string>()
        for(const element of document.querySelectorAll('body *')){
          const style=getComputedStyle(element)
          if(style.display==='none'||style.visibility==='hidden')continue
          for(const property of properties)for(const match of style[property].matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)){
            const [r,g,b]=match.slice(1).map(Number), maximum=Math.max(r,g,b), chroma=maximum-Math.min(r,g,b)
            if(chroma<6)continue
            const sector=maximum===r?(g-b)/chroma:maximum===g?2+(b-r)/chroma:4+(r-g)/chroma
            const hue=(60*sector+360)%360
            if(hue>=160&&hue<=265)hits.add(`${element.tagName}.${element.getAttribute('class')??''} ${property} ${r},${g},${b}`)
          }
        }
        return [...hits]
      })
      expect(coolColors,`${theme} ${title}`).toEqual([])
      if(route==='cpu'||route==='replay')await expect(page.locator('.gantt-segment rect').first()).toHaveCSS('fill','rgb(165, 183, 122)')
      if(route==='memory')await expect(page.locator('.address-boundary').first()).toHaveCSS('fill','rgb(165, 183, 122)')
      if(route==='synchronization')await expect(page.locator('.sync-canvas svg circle').first()).toHaveCSS('fill','rgb(165, 183, 122)')
    }
    await page.getByRole('button',{name:'Save',exact:true}).click()
    await expect(page.getByRole('dialog')).toHaveCSS('background-color',theme==='light'?'rgb(252, 251, 247)':'rgb(48, 53, 46)')
    await page.keyboard.press('Escape')
  }
})
