import { useEffect, useState } from 'react'
import { addDays, fmtDayHeading, mondayOf } from '../shared/time.ts'
import { api } from './api.ts'
import { navigate } from './nav.ts'
import type { Channel } from './types.ts'
import { DayStrip, PrefCard } from './ui.tsx'

type View = {
  booking: {
    id: string
    reference: string
    proName: string
    date: string
    dayLabel: string
    dateLabel: string
    clock: string
    timeLabel: string
    court: string
    memberName: string
    status: string
    conflictReason: string | null
    lessonName: string
    durationMin: number
    actor: 'member' | 'pro'
    managePath: string
    icsPath: string
    memberEmail: string | null
    notifications: { booking: Channel; reminder24h: Channel; reminder2h: Channel; changes: Channel; reminders: boolean }
  }
  pro: { name: string; slug: string }
}

export function Manage({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null)
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view')
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState<{ startMin: number; label: string }[]>([])
  const [start, setStart] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [pushReady, setPushReady] = useState(false)

  async function load() {
    const body = await api<View>(`/api/manage/${token}`)
    setView(body)
    setDate(body.booking.date)
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  useEffect(() => {
    if (mode !== 'move' || !date) return
    void api<{ slots: { startMin: number; label: string }[] }>(`/api/manage/${token}/slots?date=${date}`).then((body) => setSlots(body.slots))
  }, [mode, date, token])

  if (!view) {
    return (
      <div className="app solo">
        <main className="main flush"><p className="sub">Loading your lesson…</p></main>
      </div>
    )
  }
  const booking = view.booking
  return (
    <div className="app solo">
      <header className="top">
        <div className="brandrow">
          <button className="wordmark" type="button" onClick={() => navigate('/book')}>
            <span className="crest">OC</span>
            <span className="wm-text">
              <span>Oceanside Country Club</span>
              <span>Tennis · Private Lessons</span>
            </span>
          </button>
        </div>
      </header>
      <main className="main member">
        <div className="head">
          <div>
            <h1>{booking.status === 'canceled' ? 'Lesson cancelled' : 'Your lesson'}</h1>
            <p className="sub">{booking.reference}</p>
          </div>
        </div>
        {booking.conflictReason ? <div className="conflict-card"><b>This time needs a change</b><span>{booking.conflictReason}</span></div> : null}
        <div className="confirm">
          <dl>
            <div><dt>Pro</dt><dd>{booking.proName}</dd></div>
            <div><dt>When</dt><dd>{booking.dayLabel} · {booking.clock}</dd></div>
            <div><dt>Court</dt><dd>{booking.court}</dd></div>
            <div><dt>Lesson</dt><dd>{booking.lessonName}</dd></div>
            <div><dt>Member</dt><dd>{booking.memberName}</dd></div>
            <div><dt>Status</dt><dd>{booking.status === 'conflict_flagged' ? 'Needs a new time' : booking.status}</dd></div>
          </dl>
          {booking.status !== 'canceled' ? (
            <div className="cf">
              <a className="btn ghost block" href={`/api/ics/${token}`}>Add to Calendar</a>
              <button className="btn primary block" type="button" onClick={() => setMode('move')}>Reschedule</button>
              <button className="btn ghost block" type="button" onClick={() => setMode('cancel')}>Cancel lesson</button>
            </div>
          ) : (
            <div className="cf">
              <button className="btn primary block" type="button" onClick={() => navigate(`/book/${view.pro.slug}`)}>Book a new time</button>
            </div>
          )}
        </div>
        {mode === 'cancel' ? (
          <div className="pref-card">
            <b>Cancel this lesson?</b>
            <p className="note">The time opens again, and {booking.actor === 'member' ? booking.proName : booking.memberName} gets an email and a push.</p>
            <button
              className="btn primary block"
              type="button"
              onClick={() =>
                void api(`/api/manage/${token}/cancel`, { method: 'POST' }).then(() => load())
              }
            >
              Confirm cancellation
            </button>
          </div>
        ) : null}
        {mode === 'move' ? (
          <div>
            <DayStrip
              weekStart={mondayOf(date)}
              selected={date}
              onSelect={setDate}
              mark={(day) => (day === date && slots.length ? ['s'] : [])}
            />
            <div className="slotgrid">
              {slots.map((slot) => (
                <button key={slot.startMin} className="mslot" type="button" aria-pressed={start === slot.startMin} onClick={() => setStart(slot.startMin)}>
                  {slot.label}
                </button>
              ))}
            </div>
            {!slots.length ? <div className="empty"><b>No open times</b>Try another day.</div> : null}
            <button
              className="btn primary block"
              style={{ marginTop: 12 }}
              type="button"
              disabled={start == null}
              onClick={() =>
                void api(`/api/manage/${token}/reschedule`, { method: 'POST', body: JSON.stringify({ date, startMin: start }) })
                  .then(() => {
                    setMode('view')
                    return load()
                  })
                  .catch((err: Error) => setError(err.message))
              }
            >
              Confirm new time{start != null ? ` · ${fmtDayHeading(date)}` : ''}
            </button>
            {error ? <p className="note">{error}</p> : null}
            <button className="linkish" type="button" onClick={() => setDate(addDays(mondayOf(date), 7))}>Next week</button>
          </div>
        ) : null}
        <PrefCard
          values={booking.notifications}
          emailOk={Boolean(booking.memberEmail)}
          pushReady={pushReady}
          bookingToken={token}
          onEnabled={() => setPushReady(true)}
          onChange={(key, value) => {
            setView({ ...view, booking: { ...booking, notifications: { ...booking.notifications, [key]: value } } })
            void api(`/api/manage/${token}/notifications`, { method: 'PATCH', body: JSON.stringify({ [key]: value }) })
          }}
        />
      </main>
    </div>
  )
}
