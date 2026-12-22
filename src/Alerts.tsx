import { useMemo, useState } from 'react'
import { Icon } from './icons.tsx'
import { Shell } from './Shell.tsx'
import { useSession } from './session.tsx'
import { PushCard } from './ui.tsx'

export function Alerts() {
  const { alerts, unread, ackAlert, ackAll, user } = useSession()
  const [filter, setFilter] = useState<'all' | 'schedule' | 'program'>('all')
  const counts = useMemo(
    () => ({
      all: alerts.length,
      schedule: alerts.filter((alert) => alert.category === 'schedule').length,
      program: alerts.filter((alert) => alert.category === 'program').length,
    }),
    [alerts],
  )
  const shown = alerts.filter((alert) => filter === 'all' || alert.category === filter)
  if (!user) return null
  return (
    <Shell view="alerts">
      <div className="view" data-screen="alerts">
        <div className="head">
          <div>
            <h1>Alerts</h1>
            <p className="sub">{unread ? `${unread} awaiting your acknowledgement` : "You're all caught up"}</p>
          </div>
          {unread ? (
            <button className="today-btn" type="button" onClick={() => void ackAll()}>
              Got it, all
            </button>
          ) : null}
        </div>
        <div className="filters">
          {(
            [
              ['all', 'All'],
              ['schedule', 'My Schedule'],
              ['program', 'Program Changes'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className="chip" type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label} <span className="c">{counts[id]}</span>
            </button>
          ))}
        </div>
        <div className="alerts">
          {shown.map((alert) => (
            <article key={alert.id} className={`alert${alert.acked ? '' : ' unread'}`} id={`alert-${alert.id}`}>
              <div className="ah">
                {!alert.acked ? <i className="udot" /> : null}
                <span className={`pill ${alert.kind === 'urgent' ? 'updated' : ''}`}>
                  {alert.kind === 'urgent' ? <Icon name="alert" className="xs" /> : null}
                  {alert.kind === 'urgent' ? 'Urgent Change' : 'Schedule Update'}
                </span>
                <span className="pill">{alert.category === 'program' ? 'Program' : 'Schedule'}</span>
                <span className="when">{alert.when}</span>
              </div>
              <h3>{alert.title}</h3>
              <p>{alert.body}</p>
              <div className="af">
                <span className="from">{alert.sender}</span>
                {alert.acked ? (
                  <span className="acked">
                    <Icon name="check" className="xs" /> Acknowledged
                  </span>
                ) : (
                  <button className="btn primary sm" type="button" onClick={() => void ackAlert(alert.id)}>
                    <Icon name="check" className="s" /> Got it
                  </button>
                )}
              </div>
              {user.role === 'admin' ? (
                <p className="note">
                  {alert.ackCount} of {alert.targetCount} acknowledged
                </p>
              ) : null}
            </article>
          ))}
          {!shown.length ? (
            <div className="empty">
              <b>Nothing here</b>
              No alerts in this filter.
            </div>
          ) : null}
        </div>
        <PushCard variant="staff" />
      </div>
    </Shell>
  )
}
