import { useMemo, useState } from 'react'
import { addDays, fmtDayHeading, fmtTimeShort } from '../shared/time.ts'
import { navigate } from './nav.ts'
import { Shell } from './Shell.tsx'
import { useSession } from './session.tsx'
import { DayStrip } from './ui.tsx'
import { Icon } from './icons.tsx'
import { api } from './api.ts'
import type { Schedule } from './types.ts'

export function Week() {
  const { user, schedule, refresh, ackShift } = useSession()
  const [picked, setPicked] = useState<string | null>(null)
  const [overview, setOverview] = useState(false)
  const [scope, setScope] = useState<'mine' | 'court'>('mine')
  const [court, setCourt] = useState<Schedule | null>(null)
  const data = scope === 'court' ? court : schedule
  const selected = picked || data?.today || data?.weekStart || ''

  async function loadCourt(next: 'mine' | 'court') {
    setScope(next)
    if (next === 'court' && !court) setCourt(await api<Schedule>('/api/schedule?scope=court'))
  }

  const dayBlocks = useMemo(() => (data?.blocks || []).filter((block) => block.date === selected), [data, selected])
  if (!user) return null
  if (!data) {
    return (
      <Shell view="week">
        <div className="head">
          <div>
            <h1>My Week</h1>
            <p className="sub">Loading your schedule…</p>
          </div>
        </div>
      </Shell>
    )
  }
  const roleLine = user.role === 'pro' ? 'Teaching Pro' : user.role === 'coach' ? 'Junior Coach' : user.role === 'front_desk' ? 'Front Desk' : user.title
  return (
    <Shell view="week">
      <div className="view" data-screen="my-week">
        <div className="head">
          <div>
            <h1>My Week</h1>
            <p className="sub">
              {user.name} · {roleLine} ·{' '}
              <button type="button" onClick={() => setOverview((value) => !value)}>
                {data.weekLabel}
              </button>
            </p>
          </div>
          <button className="today-btn" type="button" disabled={selected === data.today} onClick={() => setPicked(data.today)}>
            <Icon name="calendar" className="s" /> Today
          </button>
        </div>
        {user.role === 'front_desk' ? (
          <div className="filters">
            <button className="chip" type="button" aria-pressed={scope === 'mine'} onClick={() => void loadCourt('mine')}>
              My shifts
            </button>
            <button className="chip" type="button" aria-pressed={scope === 'court'} onClick={() => void loadCourt('court')}>
              Court sheet
            </button>
          </div>
        ) : null}
        <DayStrip
          weekStart={data.weekStart}
          selected={selected}
          today={data.today}
          onSelect={(date) => {
            setPicked(date)
            setOverview(false)
          }}
          mark={(date) => {
            const blocks = data.blocks.filter((block) => block.date === date)
            const dots: string[] = []
            if (blocks.length) dots.push('s')
            if (blocks.some((block) => block.changed)) dots.push('c')
            return dots
          }}
        />
        {overview ? (
          <div className="overview">
            {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
              const day = addDays(data.weekStart, offset)
              const blocks = data.blocks.filter((block) => block.date === day)
              return (
                <button key={day} type="button" onClick={() => { setPicked(day); setOverview(false) }}>
                  <b>{fmtDayHeading(day)}</b>
                  <span>{blocks.length ? blocks.map((block) => block.title).join(' · ') : 'Day off'}</span>
                </button>
              )
            })}
          </div>
        ) : null}
        <div className="secrow">
          <h2>
            {fmtDayHeading(selected)}
            {selected === data.today ? <span className="pill">Today</span> : null}
          </h2>
          <span className="meta">{dayBlocks.length} {dayBlocks.length === 1 ? 'block' : 'blocks'}</span>
        </div>
        {dayBlocks.length ? (
          <div className="shifts">
            {dayBlocks.map((block) => (
              <button
                key={block.id}
                className={`shift${block.changed ? ' updated' : ''}${block.conflict ? ' conflict' : ''}`}
                type="button"
                onClick={() => {
                  if (block.changed && !block.acked) void ackShift(block.id).then(() => refresh())
                  if (block.conflict) navigate('/admin')
                }}
              >
                <span className="time">
                  <b>{fmtTimeShort(block.startMin)}</b>
                  <span>{fmtTimeShort(block.endMin)}</span>
                </span>
                <span className="body">
                  <span className="t">
                    <strong>{block.title}</strong>
                  </span>
                  <span className="pills">
                    {block.location ? (
                      <span className="pill loc">
                        <Icon name="pin" className="xs" /> {block.location}
                      </span>
                    ) : null}
                    {block.kind === 'lesson' || block.source === 'booking' ? <span className="pill lesson">Private lesson</span> : null}
                    {block.changed ? <span className="pill updated">Updated</span> : null}
                    {block.conflict ? <span className="pill updated">Needs a new time</span> : null}
                  </span>
                  {block.changeNote ? <span className="note">{block.changeNote}</span> : null}
                  {block.conflictReason ? <span className="note">{block.conflictReason}</span> : null}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty">
            <b>Day off</b>
            No shifts scheduled.
          </div>
        )}
        <div className="summary">
          <div className="kpi">
            <b>{data.daysOn}</b>
            <span>Days on</span>
          </div>
          <div className="kpi">
            <b>{data.hours}</b>
            <span>This week</span>
          </div>
          <div className="kpi">
            <b>{data.updated}</b>
            <span>Updated</span>
          </div>
        </div>
      </div>
    </Shell>
  )
}
