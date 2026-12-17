import { expect, test } from '@playwright/test'
import type { Workspace } from '../src/services/types'

const key=process.env.CHRONOS_TERMINAL_KEY
test.use({trace:'off'})
test.skip(!key,'Set CHRONOS_TERMINAL_KEY for the dedicated terminal verification server')

test('unlocks a real terminal, inspects a pipeline, imports it, and docks the shell',async({page,request})=>{
  const sessionsBefore=await request.get('/api/terminal/sessions',{headers:{Authorization:`Bearer ${key}`}})
  const previous=new Set((await sessionsBefore.json() as {id:string}[]).map(session=>session.id))
  try {
    await page.goto('/#terminal')
    const unlock=page.getByRole('heading',{name:'Unlock the local terminal'})
    await expect(unlock).toBeVisible()
    await page.getByLabel('Local terminal key').fill(key??'')
    await page.getByRole('button',{name:'Unlock terminal',exact:true}).click()
    await expect(unlock).toBeHidden()
    await page.getByRole('button',{name:'New session',exact:true}).first().click()
    await expect(page.getByRole('tab').first()).toBeVisible()
    const input=page.locator('.xterm-helper-textarea').first()
    await input.focus()
    await page.keyboard.insertText("printf '%s\\n' sample-owl sample-lark | grep owl | sort")
    await page.keyboard.press('Enter')
    const record=page.getByRole('row').filter({hasText:'sample-owl sample-lark'}).filter({hasText:'Completed'})
    await expect(record).toBeVisible({timeout:9000})
    await record.getByRole('button').first().click()
    await expect(page.getByRole('button',{name:/^grep Completed/})).toBeVisible()
    await expect(page.getByText('Process / FD table',{exact:true})).toBeVisible()
    await page.getByRole('button',{name:'Create simulation workload'}).click()
    const dialog=page.getByRole('dialog',{name:'Create simulation workload'})
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Experiment name').fill('Observed pipeline QA')
    await dialog.getByLabel('CPU / I/O bursts 1').fill('3, 2, 4')
    await dialog.getByRole('button',{name:'Open in Simulation Studio'}).click()
    await expect(page.getByRole('heading',{name:'CPU Scheduling',exact:true})).toBeVisible()
    await expect(page.getByRole('heading',{name:'Observed terminal workload'})).toBeVisible()
    const imported=await (await request.get('/api/state')).json() as Workspace
    expect(imported.state.processes).toHaveLength(3)
    expect(imported.state.processes[0].bursts).toEqual([3,2,4])
    expect(imported.state.terminalObservation?.dependencies).toHaveLength(2)
    expect(imported.state.terminalObservation?.processes.every(item=>item.pid!==null)).toBe(true)
    await page.keyboard.press('Control+Backquote')
    await expect(page.getByRole('region',{name:'Docked Systems Terminal'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Close terminal dock'})).toBeVisible()
    await page.getByRole('button',{name:'Close terminal dock'}).click()
    await expect(page.getByRole('region',{name:'Docked Systems Terminal'})).toBeHidden()
  } finally {
    const headers={Authorization:`Bearer ${key}`}
    const list=await (await request.get('/api/terminal/sessions',{headers})).json() as {id:string}[]
    for(const session of list)if(!previous.has(session.id))await request.post(`/api/terminal/sessions/${session.id}/close`,{headers,data:{}})
  }
})
