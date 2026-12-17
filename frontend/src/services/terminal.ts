export interface ShellSession {
  id:string; name:string; profile:'chronos'|'bash'; archive:boolean; pid:number; rows:number; cols:number
  ended:boolean; exitCode:number|null; archiveError:string
}
export interface Descriptor {kind:'terminal'|'pipe'|'file'; stage?:number; name?:string; access?:string}
export interface Usage {userUs:number;systemUs:number;maxRssKiB:number;inputBlocks:number;outputBlocks:number}
export interface ShellStage {
  position:number; program:string; argv:string[]; files:Record<'0'|'1'|'2',Descriptor>; pid:number|null; parent:number
  startedAt:number|null;finishedAt:number|null;exitCode:number|null;status:string;usage:Usage|null
}
export interface CommandRecord {
  session:string;sessionName:string;id:number;command:string;cwd?:string;group:number|null;background:boolean
  startedAt:number;finishedAt:number|null;exitCode:number|null;status:string;stages:ShellStage[];experiment?:number|null
}
export interface WorkloadDraft {
  session:string;commandId:number;command:string;group:number|null
  processes:{name:string;arrival:number;bursts:number[];priority:number;memory:number;evidence:{
    position:number;pid:number|null;parent:number;startedAt:number|null;finishedAt:number|null;cpuMs:number|null;maxRssKiB:number|null
  }}[]
  dependencies:{from:number;to:number;kind:'pipe'}[]
}
export interface TerminalObservation {
  command:string;session:string;commandId:number;group:number|null
  processes:WorkloadDraft['processes'][number]['evidence'][]
  dependencies:WorkloadDraft['dependencies']
}
export interface LinuxProcessSample {
  available:boolean;reason?:string;pid?:number;status?:Record<string,string>;files?:{fd:string;target:string}[]
}
interface StreamFrame { chunks:{seq:number;data:string}[];tail:number;ended:boolean;exitCode:number }
export interface Snippet {id:number;name:string;command:string}
export interface TerminalInfo {supported:boolean;keyFile:string;message:string}

export class TerminalError extends Error {
  constructor(message:string,readonly status:number){super(message)}
}
async function response(path:string,key:string,data?:object,signal?:AbortSignal) {
  const headers:Record<string,string>={}
  if(key)headers.Authorization='Bearer '+key
  if(data!==undefined)headers['Content-Type']='application/json'
  const result=await fetch('/api/terminal'+path,{headers,method:data===undefined?'GET':'POST',
    body:data===undefined?undefined:JSON.stringify(data),signal,cache:'no-store'})
  if(!result.ok){
    const detail=await result.json().catch(()=>undefined)
    throw new TerminalError(detail?.error?.message??`Terminal request failed (HTTP ${result.status})`,result.status)
  }
  return result
}
async function json<T>(path:string,key:string,data?:object):Promise<T> {
  return (await response(path,key,data)).json() as Promise<T>
}
export function terminalApi(key:string) {
  const session=(id:string,path:string)=>`/sessions/${id}/${path}`
  return {
    info:()=>json<TerminalInfo>('/info',''),
    list:()=>json<ShellSession[]>('/sessions',key),
    create:(data:{profile:ShellSession['profile'];archive:boolean})=>json<ShellSession>('/sessions',key,data),
    action:(id:string,path:string,data:object)=>json<{ok:boolean}>(session(id,path),key,data),
    commands:(id:string)=>json<Omit<CommandRecord,'session'|'sessionName'>[]>(session(id,'commands'),key),
    inspect:(id:string,pid:number)=>json<LinuxProcessSample>(session(id,'inspect'),key,{pid}),
    draft:(record:CommandRecord)=>json<WorkloadDraft>('/history/workload',key,{session:record.session,command:record.id}),
    link:(record:CommandRecord,experiment:number)=>json<{ok:boolean}>('/history/link',key,{session:record.session,command:record.id,experiment}),
    history:()=>json<{records:CommandRecord[];retention:number}>('/history',key),
    retention:(limit:number)=>json<{retention:number}>('/history/retention',key,{limit}),
    snippets:()=>json<Snippet[]>('/snippets',key),
    saveSnippet:(name:string,command:string)=>json<{id:number}>('/snippets',key,{name,command}),
    removeSnippet:(id:number)=>json<{ok:boolean}>('/snippets/remove',key,{id}),
    send:async(id:string,data:Uint8Array)=>{
      for(let offset=0;offset<data.length;offset+=8192){
        const raw=String.fromCharCode(...data.subarray(offset,offset+8192))
        await json(session(id,'input'),key,{bytes:btoa(raw)})
      }
    },
    stream:async(id:string,after:number,signal:AbortSignal,read:(frame:StreamFrame)=>Promise<void>)=>{
      const incoming=await response(session(id,`stream?after=${after}`),key,undefined,signal)
      if(!incoming.body)throw new Error('Terminal stream is unavailable')
      const reader=incoming.body.getReader(),decoder=new TextDecoder()
      let pending=''
      try{
        while(!signal.aborted){
          const next=await reader.read()
          if(next.done)break
          pending+=decoder.decode(next.value,{stream:true})
          let lineEnd=pending.indexOf('\n')
          while(lineEnd>=0){
            const line=pending.slice(0,lineEnd)
            pending=pending.slice(lineEnd+1)
            await read(JSON.parse(line) as StreamFrame)
            lineEnd=pending.indexOf('\n')
          }
        }
      }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
    },
  }
}
