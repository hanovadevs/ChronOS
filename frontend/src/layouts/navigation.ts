import { Activity, BarChart3, Boxes, CircuitBoard, Cpu, Database, GitBranch, GitFork, HardDrive,
  Clock3, LayoutGrid, Radio, Settings2, Terminal, Workflow, type LucideIcon } from 'lucide-react'

export interface Destination { id:string; label:string; icon:LucideIcon; keywords:string }
export const groups:{id:string;label:string;icon:LucideIcon;items:Destination[]}[] = [
  {id:'workspace',label:'Workspace',icon:LayoutGrid,items:[
    {id:'overview',label:'Overview',icon:LayoutGrid,keywords:'home laboratory start dashboard'},
    {id:'experiments',label:'Experiments',icon:Database,keywords:'projects library presets saved storage import export'},
  ]},
  {id:'simulation',label:'Simulation',icon:Boxes,items:[
    {id:'cpu',label:'CPU Scheduling',icon:Cpu,keywords:'scheduler gantt run ready quantum round robin core'},
    {id:'processes',label:'Processes',icon:CircuitBoard,keywords:'tasks pcb lifecycle workload'},
    {id:'memory',label:'Memory Management',icon:HardDrive,keywords:'paging virtual physical heap addresses allocation fragmentation'},
    {id:'deadlocks',label:'Deadlocks',icon:GitFork,keywords:'resources bankers safety graph circular wait'},
    {id:'synchronization',label:'Synchronization',icon:Workflow,keywords:'threads locks semaphore concurrency philosophers buffer'},
  ]},
  {id:'inspection',label:'Inspection',icon:Activity,items:[
    {id:'replay',label:'Execution Replay',icon:GitBranch,keywords:'history restore rewind checkpoints time travel branching'},
    {id:'analytics',label:'Analytics',icon:BarChart3,keywords:'compare charts performance benchmarks metrics'},
    {id:'live',label:'Live System',icon:Radio,keywords:'linux kernel monitor tree host wsl'},
  ]},
  {id:'system',label:'System',icon:Terminal,items:[
    {id:'terminal',label:'Systems Terminal',icon:Terminal,keywords:'linux unix shell cli prompt command pty dock console pipes'},
    {id:'command-history',label:'Command history',icon:Clock3,keywords:'terminal records jobs snippets archive'},
  ]},
]
export const settings={id:'settings',label:'Settings',icon:Settings2,keywords:'preferences theme accessibility shortcuts'}
export const destinations=[...groups.flatMap(group=>group.items),settings]
export const readPage=()=>destinations.find(route=>route.id===window.location.hash.slice(1))?.id??'cpu'
