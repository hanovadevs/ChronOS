import { useCallback, useEffect, useMemo, useState } from 'react'
import { terminalApi, TerminalError, type CommandRecord, type ShellSession, type TerminalInfo } from '../services/terminal'
import { usePreference } from './workspace'

const keyName='chronos-terminal-key'
export function useTerminal(engaged:boolean) {
  const [key,setKey]=useState(()=>sessionStorage.getItem(keyName)??'')
  const [info,setInfo]=useState<TerminalInfo>()
  const [sessions,setSessions]=useState<ShellSession[]>([])
  const [active,setActive]=useState('')
  const [records,setRecords]=useState<CommandRecord[]>([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [archive,setArchive]=usePreference<'private'|'archive'>('terminal-history','private')
  const [size,setSize]=usePreference<string>('terminal-font','14')
  const [scrollback,setScrollback]=usePreference<string>('terminal-scrollback','3000')
  const api=useMemo(()=>terminalApi(key),[key])
  const catchError=useCallback((reason:unknown)=>{
    if(reason instanceof TerminalError&&reason.status===401){
      sessionStorage.removeItem(keyName);setKey('');setSessions([]);setRecords([])
    }
    setError(reason instanceof Error?reason.message:String(reason))
  },[])
  const refresh=useCallback(async()=>{
    if(!key)return
    try{
      const list=await api.list()
      setSessions(list)
      setActive(current=>list.some(session=>session.id===current)?current:list[0]?.id??'')
      const logs=await Promise.all(list.filter(item=>item.profile==='chronos').map(async item=>{
        try{return (await api.commands(item.id)).map(command=>({...command,session:item.id,sessionName:item.name}))}
        catch(reason){if(reason instanceof TerminalError&&reason.status===422)return [];throw reason}
      }))
      setRecords(logs.flat().sort((a,b)=>b.startedAt-a.startedAt||b.id-a.id))
    }catch(reason){catchError(reason)}
  },[key,api,catchError])
  useEffect(()=>{
    if(!engaged)return
    let stale=false
    void api.info().then(value=>{if(!stale)setInfo(value)}).catch(reason=>{if(!stale)catchError(reason)})
    return()=>{stale=true}
  },[api,engaged,catchError])
  useEffect(()=>{
    if(!engaged||!key)return
    let running=false
    const poll=async()=>{
      if(running)return
      running=true
      try{await refresh()}finally{running=false}
    }
    void poll()
    const timer=window.setInterval(()=>void poll(),850)
    return()=>window.clearInterval(timer)
  },[key,engaged,refresh])
  async function unlock(value:string){
    setError('');setBusy(true)
    try{
      await terminalApi(value.trim()).list()
      sessionStorage.setItem(keyName,value.trim());setKey(value.trim())
      return true
    }catch(reason){catchError(reason);return false}finally{setBusy(false)}
  }
  async function create(profile:ShellSession['profile']='chronos'){
    setError('');setBusy(true)
    try{
      const session=await api.create({profile,archive:archive==='archive'})
      setSessions(list=>[...list.filter(item=>item.id!==session.id),session])
      setActive(session.id)
      return session
    }catch(reason){catchError(reason);return undefined}finally{setBusy(false)}
  }
  async function change(id:string,path:'close'|'rename',data:object={}){
    try{await api.action(id,path,data);await refresh();return true}
    catch(reason){catchError(reason);return false}
  }
  return {api,key,info,sessions,active,setActive,records,error,setError,busy,unlock,create,change,refresh,catchError,
    archive,setArchive,size,setSize,scrollback,setScrollback}
}
export type TerminalWorkbench=ReturnType<typeof useTerminal>
