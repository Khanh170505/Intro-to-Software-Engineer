import { Inbox } from 'lucide-react'
import { useNow } from '../lib/hooks.js'

export function PageTitle({ eyebrow, title, description, children }) {
  return (
    <div className="page-title">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  )
}

export function Empty({ icon: Icon = Inbox, children }) {
  return <div className="panel empty"><Icon aria-hidden="true" /><p>{children}</p></div>
}

export function Loading({ label = 'Đang tải…' }) {
  return <div className="skeleton" role="status" aria-label={label} />
}

export function Stat({ icon: Icon, label, value, tone, onClick, hint }) {
  const content = <>
    {Icon && <span className="stat-icon"><Icon aria-hidden="true" /></span>}
    <span className="stat-label">{label}</span>
    <span className="stat-value">{value ?? '–'}</span>
    {hint && <small>{hint}</small>}
  </>
  return onClick ?
    <button type="button" className="stat" data-tone={tone} onClick={onClick}>{content}</button> :
    <div className="panel stat" data-tone={tone}>{content}</div>
}

export function Pill({ state, children }) {
  return <span className="pill" data-state={state}>{children}</span>
}

export function Countdown({ until }) {
  const now = useNow(15_000)
  const left = +new Date(until) - now
  if (left <= 0) return <span className="countdown">đã hết hạn</span>
  const minutes = Math.floor(left / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const text = days ? `${days} ngày ${hours % 24} giờ` : hours ? `${hours} giờ ${minutes % 60} phút` : `${minutes} phút`
  return <span className="countdown">còn {text}</span>
}
