import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type FormEvent, type CSSProperties } from 'react'
import { ArrowDown, ArrowUp, X, type LucideIcon } from 'lucide-react'

export const OperationErrorContext=createContext('')

const processColors = ['olive','clay','wheat','rosewood','pebble']
export const processColor = (id: number) => `var(--process-${processColors[(Math.abs(id) - 1 + processColors.length) % processColors.length]})`
export const colored = (id: number) => ({'--process-color': processColor(id)} as CSSProperties)
export const number = (value: number, precision = 1) => value.toLocaleString(undefined, {maximumFractionDigits: precision})
export const hex = (value: number) => '0x' + value.toString(16).toUpperCase().padStart(4,'0')
export const list = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed) return []
  const values = trimmed.split(/[\s,]+/)
  if (values.some(item => !/^\d+$/.test(item))) throw new Error('Enter whole numbers separated by commas or spaces.')
  return values.map(Number)
}
export function IconButton({ icon: Icon, label, onClick, disabled, className = '' }: {
  icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; className?: string
}) {
  return <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}><Icon size={16} /></button>
}
export function PageHeader({ tag, title, description, actions }: { tag: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><div className="eyebrow page-tag">{tag}</div><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="heading-actions">{actions}</div>}</header>
}
export function Panel({ title, subtitle, icon: Icon, action, children, className = '' }: {
  title: string; subtitle?: string; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string
}) {
  return <section className={`panel ${className}`}><div className="panel-heading"><div>
    <h2>{Icon && <Icon size={16} />}{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>
}
export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div> }
export function StatStrip({ items, className = '' }: { items: { label: string; value: ReactNode; detail?: ReactNode; icon?: LucideIcon; graphic?: ReactNode }[]; className?: string }) {
  return <div className={`stat-strip ${className}`}>{items.map(({ label, value, detail, graphic, icon: Icon }) => <div className="stat" key={label}>
    <div className="stat-label">{Icon && <Icon size={15} />} {label}</div><div className="stat-value">{value}</div>
    {detail && <div className="stat-detail">{detail}</div>}
    {graphic}
  </div>)}</div>
}
export function Pid({ pid }: { pid: number }) { return <span className="pid" style={colored(pid)}><i />P{String(pid).padStart(2,'0')}</span> }
export function Status({ state }: { state: string }) { return <span className={`state-pill state-${state.toLowerCase()}`}>{state}</span> }
export function Field({ label, children, help }: { label: string; children: ReactNode; help?: string }) {
  return <label className="field"><span>{label}</span>{children}{help && <small>{help}</small>}</label>
}
export function Dialog({ title, children, onClose, submitLabel, onSubmit, busy }: {
  title: string; children: ReactNode; onClose: () => void; submitLabel?: string
  onSubmit: (form: FormData) => Promise<boolean | void>; busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [error, setError] = useState('')
  const serverError=useContext(OperationErrorContext)
  const [rejected,setRejected]=useState(false)
  const [sending, setSending] = useState(false)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSending(true); setError('');setRejected(false)
    try {
      const result = await onSubmit(new FormData(event.currentTarget))
      if (result === false) setRejected(true)
      else onClose()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The operation failed') }
    finally { setSending(false) }
  }
  return <dialog ref={ref} className="dialog" aria-labelledby={titleId} onCancel={onClose}>
    <form onSubmit={event => void submit(event)}>
      <div className="dialog-header"><h2 id={titleId}>{title}</h2><IconButton icon={X} label="Close dialog" onClick={onClose} /></div>
      <div className="dialog-body">{children}{(error||rejected)&&<div role="alert" className="form-error">{error||serverError||'The operation could not be completed.'}</div>}</div>
      <div className="dialog-footer"><button type="button" className="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy || sending}>{sending ? 'Working…' : submitLabel ?? 'Apply'}</button></div>
    </form>
  </dialog>
}

export interface Column<T> { key: string; label: string; cell: (row: T) => ReactNode; sort?: (row: T) => string | number; numeric?: boolean }
export function Table<T>({ columns, rows, id, select, selected, page, details, empty = 'No matching records.' }: {
  columns: Column<T>[]; rows: T[]; id: (row: T) => string | number; select?: (row: T) => void; selected?: string | number; empty?: string
  page?: {index: number; size: number}
  details?: (row:T)=>ReactNode
}) {
  const [sort, setSort] = useState<{key: string; desc: boolean}>()
  const accessor = columns.find(column => column.key === sort?.key)?.sort
  const ordered = accessor ? [...rows].sort((a,b) => {
    const l = accessor(a), r = accessor(b)
    return (typeof l === 'string' ? l.localeCompare(String(r)) : Number(l) - Number(r)) * (sort?.desc ? -1 : 1)
  }) : rows
  const displayed = page ? ordered.slice(page.index*page.size,(page.index+1)*page.size) : ordered
  return <div className="table-scroll"><table><thead><tr>{columns.map(column => <th key={column.key} className={column.numeric ? 'numeric' : ''}
    aria-sort={sort?.key === column.key ? sort.desc ? 'descending' : 'ascending' : undefined}>
    {column.sort ? <button className="head-sort" onClick={() => setSort({key: column.key, desc: sort?.key === column.key && !sort.desc})}>{column.label}
      {sort?.key === column.key && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</button> : column.label}
  </th>)}</tr></thead><tbody>
    {displayed.flatMap(row => [<tr key={id(row)} className={selected === id(row) ? 'selected-row' : ''} onClick={select ? () => select(row) : undefined}>
      {columns.map((column,index) => <td key={column.key} className={column.numeric ? 'numeric' : ''}>
        {index === 0 && select ? <button className="row-link" onClick={event => {event.stopPropagation(); select(row)}}>{column.cell(row)}</button> : column.cell(row)}
      </td>)}
    </tr>,selected===id(row)&&details?<tr className="table-detail" key={`${id(row)}-detail`}><td colSpan={columns.length}>{details(row)}</td></tr>:null])}
    {ordered.length === 0 && <tr><td colSpan={columns.length}><Empty>{empty}</Empty></td></tr>}
  </tbody></table></div>
}
