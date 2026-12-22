import { useEffect, useMemo, useState } from 'react'
import { addDays, fmtClockRange, fmtDayHeading, weekday } from '../shared/time.ts'
import { ApiError, api } from './api.ts'
import { Icon } from './icons.tsx'
import { enqueue } from './offline.ts'
import { Shell } from './Shell.tsx'
import { useSession } from './session.tsx'
import type { Cell, User } from './types.ts'
import { DayStrip } from './ui.tsx'

type Grid = {
  pro: User
  date: string
  weekStart: string
  cells: Cell[]
  openStarts: number[]
  dots: Record<string, { open: number; locked: number; booked: number }>
  shareUrl: string | null
}

export function Availability() {
  const { user, showToast, schedule } = useSession()
  const [date, setDate] = useState<string | null>(null)
  const [grid, setGrid] = useState<Grid | null>(null)
  const [open, setOpen] = useState<number[] | null>(null)
  const [dirty, setDirty] = useState(false)
  const [pros, setPros] = useState<User[]>([])
  const [proId, setProId] = useState<string | null>(null)
  const selected = date || schedule?.today || grid?.date || ''

  useEffect(() => {
    if (user?.role === 'admin') {
      void api<{ staff: User[] }>('/api/staff').then((body) => setPros(body.staff.filter((person) => person.slug && person.active)))
    }
  }, [user])

  useEffect(() => {
    if (!user || !selected) return
    const id = proId || user.id
    void api<Grid>(`/api/availability?date=${selected}&proId=${id}`).then((body) => {
      setGrid(body)
      setOpen(body.openStarts)
      setDirty(false)
    })
  }, [user, selected, proId])

  const cells = useMemo(() => {
    if (!grid || !open) return []
    const set = new Set(open)
    return grid.cells.map((cell) => {
      if (cell.state === 'locked' || cell.state === 'booked' || cell.state === 'conflict') return cell
      return { ...cell, state: set.has(cell.startMin) ? ('open' as const) : ('closed' as const) }
    })
  }, [grid, open])

  if (!user) return null
  const counts = {
    open: cells.filter((cell) => cell.state === 'open').length,
    booked: cells.filter((cell) => cell.state === 'booked' || cell.state === 'conflict').length,
    locked: cells.filter((cell) => cell.state === 'locked' || cell.state === 'conflict').length,
  }
  const who = grid?.pro || user

  function toggle(cell: Cell) {
    if (cell.state === 'locked' || cell.state === 'booked' || cell.state === 'conflict' || !open) return
    const next = open.includes(cell.startMin) ? open.filter((start) => start !== cell.startMin) : [...open, cell.startMin]
    setOpen(next)
    setDirty(true)
  }

  async function save() {
    if (!grid || !open) return
    const body = {
      proId: grid.pro.id,
      weekday: weekday(grid.date),
      hours: open.map((startMin) => ({ weekday: weekday(grid.date), startMin, open: true })),
    }
    try {
      if (!navigator.onLine) throw new Error('offline')
      await api('/api/availability', { method: 'PUT', body: JSON.stringify(body) })
      setDirty(false)
      showToast('Availability saved')
    } catch (error) {
      if (!(error instanceof ApiError)) {
        await enqueue({ type: 'put', path: '/api/availability', body })
        showToast('Saved on this device · syncs when online')
        return
      }
      showToast(error.message)
    }
  }

  async function copyNext() {
    if (!grid) return
    await api('/api/availability/copy-week', {
      method: 'POST',
      body: JSON.stringify({ proId: grid.pro.id, from: grid.weekStart, to: addDays(grid.weekStart, 7) }),
    })
    showToast('Copied this week’s exceptions to next week')
  }

  return (
    <Shell
      view="lessons"
      pad="admin-pad"
      cta={
        <div className="availbar">
          <button className="btn ghost" type="button" onClick={() => void copyNext()}>
            <Icon name="copy" className="s" /> Copy week
          </button>
          <button className="btn primary" type="button" onClick={() => void save()}>
            Save availability
          </button>
        </div>
      }
    >
      <div className="view" data-screen="availability">
        <div className="head">
          <div>
            <h1>Lesson Availability</h1>
            <p className="sub">{who.name} · tap a slot to open or close it</p>
          </div>
        </div>
        {user.role === 'admin' && pros.length ? (
          <div className="filters">
            {pros.map((pro) => (
              <button key={pro.id} className="chip" type="button" aria-pressed={(proId || user.id) === pro.id} onClick={() => setProId(pro.id)}>
                {pro.initials}
              </button>
            ))}
          </div>
        ) : null}
        {grid ? (
          <DayStrip
            weekStart={grid.weekStart}
            selected={selected}
            today={schedule?.today}
            onSelect={setDate}
            mark={(day) => {
              const dot = grid.dots[day]
              if (!dot) return []
              const marks: string[] = []
              if (dot.open) marks.push('s')
              if (dot.locked || dot.booked) marks.push('o')
              return marks
            }}
          />
        ) : null}
        <div className="legend">
          <span><i className="open" /> Open for lessons</span>
          <span><i /> Closed</span>
          <span><i className="booked" /> Booked</span>
          <span><i className="locked" /> Locked · club programming</span>
        </div>
        <div className="secrow">
          <h2>{selected ? fmtDayHeading(selected) : ''}</h2>
          <span className="meta">
            {counts.open} open · {counts.booked} booked · {counts.locked} locked{dirty ? ' · unsaved' : ''}
          </span>
        </div>
        <div className="slots">
          {cells.map((cell) => {
            const locked = cell.state === 'locked' || cell.state === 'booked' || cell.state === 'conflict'
            const detail =
              cell.state === 'open'
                ? 'Open · visible to members'
                : cell.state === 'closed'
                  ? 'Closed · tap to open'
                  : cell.state === 'booked'
                    ? `Booked · ${cell.label}`
                    : cell.state === 'conflict'
                      ? `Conflict · ${cell.label}`
                      : `Locked · ${cell.lockLabel || cell.label}`
            return (
              <button
                key={cell.startMin}
                className={`slot ${cell.state}`}
                type="button"
                disabled={locked}
                aria-disabled={locked}
                onClick={() => toggle(cell)}
              >
                <span className="st">{fmtClockRange(cell.startMin, cell.endMin)}</span>
                <span className="ss">
                  {cell.state === 'booked' || cell.state === 'conflict' ? <Icon name="check" className="xs" /> : null}
                  {cell.state === 'locked' ? <Icon name="lock" className="xs" /> : null}
                  {detail}
                </span>
              </button>
            )
          })}
        </div>
        {grid?.shareUrl ? <p className="note">Share link {grid.shareUrl.replace(/^https?:\/\/[^/]+/, '')}</p> : null}
      </div>
    </Shell>
  )
}
