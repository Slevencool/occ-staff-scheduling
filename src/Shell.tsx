import type { ReactNode } from 'react'
import { Icon } from './icons.tsx'
import { navigate } from './nav.ts'
import { useSession } from './session.tsx'

const TABS: Record<string, { id: string; label: string; icon: string; href: string }[]> = {
  pro: [
    { id: 'week', label: 'My Week', icon: 'calendar', href: '/week' },
    { id: 'lessons', label: 'Lessons', icon: 'clock', href: '/availability' },
    { id: 'alerts', label: 'Alerts', icon: 'bell', href: '/alerts' },
  ],
  coach: [
    { id: 'week', label: 'My Week', icon: 'calendar', href: '/week' },
    { id: 'alerts', label: 'Alerts', icon: 'bell', href: '/alerts' },
  ],
  front_desk: [
    { id: 'week', label: 'My Week', icon: 'calendar', href: '/week' },
    { id: 'alerts', label: 'Alerts', icon: 'bell', href: '/alerts' },
  ],
  admin: [
    { id: 'week', label: 'My Week', icon: 'calendar', href: '/week' },
    { id: 'lessons', label: 'Lessons', icon: 'clock', href: '/availability' },
    { id: 'alerts', label: 'Alerts', icon: 'bell', href: '/alerts' },
    { id: 'admin', label: 'Admin', icon: 'shield', href: '/admin' },
  ],
}

export function Shell({
  view,
  children,
  cta,
  pad,
}: {
  view: string
  children: ReactNode
  cta?: ReactNode
  pad?: string
}) {
  const { user, online, cached, alerts, unread, toast } = useSession()
  if (!user) return null
  const urgent = alerts.filter((alert) => alert.kind === 'urgent' && !alert.acked)
  const tabs = TABS[user.role] || TABS.coach
  const sync = !online || cached ? 'Offline · saved' : 'Synced'
  return (
    <div className="app">
      <header className="top">
        <div className="brandrow">
          <button className="wordmark" type="button" onClick={() => navigate('/week')}>
            <span className="crest">OC</span>
            <span className="wm-text">
              <span>Oceanside Country Club</span>
              <span>Tennis · Staff</span>
            </span>
          </button>
          <div className="topright">
            <span className={`sync${!online || cached ? ' off' : ''}`}>
              <i className="dot" />
              {sync}
            </span>
            <button className="avatar-btn" type="button" aria-label="Settings" onClick={() => navigate('/settings')}>
              {user.initials}
            </button>
          </div>
        </div>
      </header>
      {urgent.length && view !== 'alerts' ? (
        <button className="banner" type="button" onClick={() => navigate('/alerts')}>
          <span className="bi">
            <Icon name="alert" className="s" />
          </span>
          <span className="bt">
            <strong>{urgent[0].title}</strong>
            <span>
              {urgent.length} urgent {urgent.length === 1 ? 'change' : 'changes'} · needs your OK
            </span>
          </span>
          <span className="bgo">
            View <Icon name="chevron" className="xs" />
          </span>
        </button>
      ) : null}
      <main className={`main${pad ? ` ${pad}` : ''}`}>{children}</main>
      {cta ? <div className="cta-fixed">{cta}</div> : null}
      <nav className="nav">
        {tabs.map((tab) => (
          <button key={tab.id} type="button" aria-current={view === tab.id ? 'page' : undefined} onClick={() => navigate(tab.href)}>
            <Icon name={tab.icon} />
            {tab.label}
            {tab.id === 'alerts' && unread > 0 ? <span className="badge">{unread}</span> : null}
          </button>
        ))}
      </nav>
      {toast ? (
        <div className="toast" role="status">
          <Icon name="check" className="s" />
          {toast}
        </div>
      ) : null}
    </div>
  )
}
