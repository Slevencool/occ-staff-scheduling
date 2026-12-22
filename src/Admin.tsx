import { useEffect, useState } from 'react'
import { addDays, fmtDayHeading, fmtTimeAmPm, fmtTimeShort } from '../shared/time.ts'
import { ApiError, api } from './api.ts'
import { Icon } from './icons.tsx'
import { Shell } from './Shell.tsx'
import { useSession } from './session.tsx'
import type { ConflictHit, StaffRow, User } from './types.ts'
import { DayStrip, Sheet } from './ui.tsx'

type Week = {
  weekStart: string
  weekLabel: string
  date: string
  today: string
  status: string
  editCount: number
  staff: StaffRow[]
  conflicts: ConflictHit[]
  dots: Record<string, { shift: boolean; changed: boolean }>
}

const TIMES = Array.from({ length: 27 }, (_, index) => 7 * 60 + index * 30)

export function Admin() {
  const { user, showToast, refresh } = useSession()
  const [tab, setTab] = useState<'schedule' | 'alert'>('schedule')
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [date, setDate] = useState<string | null>(null)
  const [week, setWeek] = useState<Week | null>(null)
  const [adding, setAdding] = useState<StaffRow | null>(null)
  const [form, setForm] = useState({ title: '', location: 'Court 5', startMin: 11 * 60, endMin: 12 * 60, kind: 'program' })
  const [conflicts, setConflicts] = useState<ConflictHit[] | null>(null)
  const [preview, setPreview] = useState<{ notifications: { name: string; lines: string[] }[]; conflicts: ConflictHit[]; staffAffected: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [published, setPublished] = useState(false)

  const [audience, setAudience] = useState<'all' | 'pros' | 'desk' | 'users'>('all')
  const [people, setPeople] = useState<User[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [urgency, setUrgency] = useState<'urgent' | 'info'>('urgent')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')

  async function load(nextWeek = weekStart, nextDate = date) {
    const query = new URLSearchParams()
    if (nextWeek) query.set('week', nextWeek)
    if (nextDate) query.set('date', nextDate)
    const body = await api<Week>(`/api/admin/week?${query}`)
    setWeek(body)
    setWeekStart(body.weekStart)
    if (!nextDate) setDate(body.date)
    setPublished(body.status === 'published' && body.editCount === 0)
  }

  useEffect(() => {
    void load()
    // initial
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (audience === 'users' && !people.length) {
      void api<{ staff: User[] }>('/api/staff').then((body) => setPeople(body.staff.filter((person) => person.active)))
    }
  }, [audience, people.length])

  async function saveBlock(acknowledge: boolean) {
    if (!adding || !date) return
    try {
      await api('/api/schedule/blocks', {
        method: 'POST',
        body: JSON.stringify({
          date,
          startMin: form.startMin,
          endMin: form.endMin,
          title: form.title,
          location: form.location,
          kind: form.kind,
          assigneeIds: [adding.id],
          locksLessons: form.kind === 'program' || form.kind === 'event',
          acknowledgeConflicts: acknowledge,
        }),
      })
      setAdding(null)
      setConflicts(null)
      showToast(acknowledge ? 'Saved · lesson flagged and the pro was notified' : 'Shift added')
      await load()
      await refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'lesson_conflict') {
        setConflicts((error.body.conflicts as ConflictHit[]) || [])
        return
      }
      showToast(error instanceof Error ? error.message : 'Could not save')
    }
  }

  async function openPreview() {
    const body = await api<{ notifications: { name: string; lines: string[] }[]; conflicts: ConflictHit[]; staffAffected: number }>(
      '/api/schedule/publish/preview',
      { method: 'POST', body: JSON.stringify({ week: week?.weekStart }) },
    )
    setPreview(body)
  }

  async function publish(acknowledge: boolean) {
    try {
      const body = await api<{ notified: number }>('/api/schedule/publish', {
        method: 'POST',
        body: JSON.stringify({ week: week?.weekStart, acknowledgeConflicts: acknowledge }),
      })
      setPreview(null)
      setPublished(true)
      showToast(`Week of ${week?.weekLabel} published · ${body.notified} staff notified`)
      await load()
      await refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'lesson_conflict') {
        setPreview((current) => current && { ...current, conflicts: (error.body.conflicts as ConflictHit[]) || current.conflicts })
        return
      }
      showToast(error instanceof Error ? error.message : 'Could not publish')
    }
  }

  async function sendAlert() {
    const body = await api<{ recipients: number }>('/api/alerts', {
      method: 'POST',
      body: JSON.stringify({
        title,
        body: note,
        urgency,
        category: urgency === 'info' ? 'schedule' : 'program',
        audience,
        userIds: picked,
      }),
    })
    setTitle('')
    setNote('')
    showToast(`Alert pushed · ${body.recipients} staff`)
    await refresh()
  }

  async function copyNotice(bookingId: string) {
    const body = await api<{ text: string }>(`/api/admin/bookings/${bookingId}/notice`)
    setNotice(body.text)
    try {
      await navigator.clipboard.writeText(body.text)
      showToast('Message copied — ready to text or email')
    } catch {
      showToast('Message ready to copy')
    }
  }

  if (!week) {
    return (
      <Shell view="admin">
        <div className="head">
          <h1>Admin Hub</h1>
        </div>
      </Shell>
    )
  }
  const selected = date || week.date
  return (
    <Shell
      view="admin"
      pad="admin-pad"
      cta={
        tab === 'schedule' ? (
          <button className="btn primary block" type="button" disabled={published && week.editCount === 0} onClick={() => void openPreview()}>
            <Icon name="send" className="s" /> {published && week.editCount === 0 ? 'Week published · staff notified' : 'Publish Week & Notify'}
          </button>
        ) : (
          <button className="btn primary block" type="button" disabled={!title.trim()} onClick={() => void sendAlert()}>
            <Icon name="send" className="s" /> Push Alert
          </button>
        )
      }
    >
      <div className="view" data-screen={tab === 'schedule' ? 'admin-publish' : 'admin-alert'}>
        <div className="head">
          <div>
            <h1>Admin Hub</h1>
            <p className="sub">{user?.name} · {user?.title}</p>
          </div>
          <span className="pill gold">
            <Icon name="shield" className="xs" /> Admin
          </span>
        </div>
        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'schedule'} onClick={() => setTab('schedule')}>
            <Icon name="calendar" className="s" /> Schedule
          </button>
          <button type="button" role="tab" aria-selected={tab === 'alert'} onClick={() => setTab('alert')}>
            <Icon name="send" className="s" /> Send Alert
          </button>
        </div>
        {tab === 'schedule' ? (
          <>
            <div className="weekbar">
              <div className="wk">
                <button className="iconbtn" type="button" aria-label="Previous week" style={{ transform: 'scaleX(-1)' }} onClick={() => { const next = addDays(week.weekStart, -7); setWeekStart(next); setDate(next); void load(next, next) }}>
                  <Icon name="chevron" className="s" />
                </button>
                <b>Week of {week.weekLabel}</b>
                <button className="iconbtn" type="button" aria-label="Next week" onClick={() => { const next = addDays(week.weekStart, 7); setWeekStart(next); setDate(next); void load(next, next) }}>
                  <Icon name="chevron" className="s" />
                </button>
              </div>
              <span className={`pill ${week.status === 'published' && week.editCount === 0 ? 'gold' : 'draft'}`}>
                {week.status === 'published' && week.editCount === 0 ? 'Published' : `Draft · ${week.editCount} edits`}
              </span>
            </div>
            <DayStrip
              weekStart={week.weekStart}
              selected={selected}
              today={week.today}
              onSelect={(day) => { setDate(day); void load(week.weekStart, day) }}
              mark={(day) => {
                const dot = week.dots?.[day]
                if (!dot?.shift) return []
                return dot.changed ? ['s', 'c'] : ['s']
              }}
            />
            <div className="secrow">
              <h2>{fmtDayHeading(selected)}</h2>
              <span className="meta">{week.staff.length} staff</span>
            </div>
            {week.conflicts.length ? (
              <div className="conflict-card">
                <b>Confirmed lesson overlaps club programming</b>
                {week.conflicts.map((hit) => (
                  <div key={hit.bookingId} style={{ marginTop: 8 }}>
                    <span>
                      {hit.memberName} · {fmtTimeAmPm(hit.startMin)} · {hit.court} with {hit.proName}
                    </span>
                    <div className="two" style={{ marginTop: 8 }}>
                      <button className="btn ghost sm" type="button" onClick={() => void copyNotice(hit.bookingId)}>Notify member</button>
                      <button
                        className="btn ghost sm"
                        type="button"
                        onClick={() => void api(`/api/admin/bookings/${hit.bookingId}/release`, { method: 'POST' }).then(() => { showToast('Lesson released and the member was notified'); return load() })}
                      >
                        Release slot
                      </button>
                    </div>
                  </div>
                ))}
                {notice ? <p className="note">{notice}</p> : null}
              </div>
            ) : null}
            <div className="team">
              {week.staff.map((person) => (
                <div className="trow" key={person.id}>
                  <span className={`mono ${person.monoTone === 'gold' ? 'gold' : person.monoTone === 'navy' ? 'navy' : ''}`}>{person.initials}</span>
                  <span>
                    <span className="n">
                      {person.name} <span className="roletag">{tag(person)}</span>
                      {person.conflict ? <span className="pill updated">Conflict</span> : null}
                    </span>
                    <span className="d">{person.summary}</span>
                  </span>
                  <button className="add" type="button" aria-label={`Add a shift for ${person.name}`} onClick={() => { setAdding(person); setConflicts(null); setForm({ title: '', location: 'Court 5', startMin: 11 * 60, endMin: 12 * 60, kind: 'program' }) }}>
                    <Icon name="plus" />
                  </button>
                </div>
              ))}
            </div>
            <p className="lockednote">
              <Icon name="lock" className="s" />
              Programming blocks assigned here automatically lock those hours in each pro’s lesson availability and on the member booking page.
            </p>
            <button
              className="linkish"
              type="button"
              onClick={() => void api('/api/schedule/copy-week', { method: 'POST', body: JSON.stringify({ to: addDays(week.weekStart, 7), replace: false }) }).then(() => showToast('Club template copied to next week')).catch((error: Error) => showToast(error.message))}
            >
              Copy last week’s club template
            </button>
          </>
        ) : (
          <div className="composer" data-screen="admin-alert">
            <div className="field">
              <div className="lbl">Audience</div>
              <div className="chips">
                {(
                  [
                    ['all', 'All Staff'],
                    ['pros', 'Pros & Coaches'],
                    ['desk', 'Front Desk'],
                    ['users', 'Individual'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} className="chip" type="button" aria-pressed={audience === id} onClick={() => setAudience(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {audience === 'users' ? (
                <div className="chips" style={{ marginTop: 8 }}>
                  {people.map((person) => (
                    <button
                      key={person.id}
                      className="chip"
                      type="button"
                      aria-pressed={picked.includes(person.id)}
                      onClick={() => setPicked((current) => (current.includes(person.id) ? current.filter((id) => id !== person.id) : [...current, person.id]))}
                    >
                      {person.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="field">
              <div className="lbl">Urgency</div>
              <div className="urg">
                <button type="button" data-u="info" aria-pressed={urgency === 'info'} onClick={() => setUrgency('info')}>Schedule Update</button>
                <button type="button" data-u="urgent" aria-pressed={urgency === 'urgent'} onClick={() => setUrgency('urgent')}>Urgent Change</button>
              </div>
            </div>
            <div className="field">
              <label htmlFor="alert-title">Title · {title.length}/60</label>
              <input id="alert-title" type="text" maxLength={60} value={title} placeholder="Junior Match Play moved" onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="alert-note">Short note · {note.length}/160</label>
              <textarea id="alert-note" maxLength={160} value={note} placeholder="What changed, and what they should do." onChange={(event) => setNote(event.target.value)} />
            </div>
            <div className="preview-wrap">
              <div className="lbl">Live push preview</div>
              <div className={`notif ${urgency}`}>
                <div className="app-ic">OC</div>
                <div>
                  <div className="nt">{urgency === 'urgent' && title ? `Urgent · ${title}` : title || 'Programming change'}</div>
                  <div className="nb">{note || 'Short note for the lock screen.'}</div>
                </div>
                <div className="nw">now</div>
              </div>
            </div>
          </div>
        )}
      </div>
      {adding ? (
        <Sheet title={`Add for ${adding.name.split(' ')[0]}`} lead={`${fmtDayHeading(selected)} · club programming locks lesson hours.`} onClose={() => { setAdding(null); setConflicts(null) }}>
          <div className="field">
            <label htmlFor="shift-title">Title</label>
            <input id="shift-title" type="text" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </div>
          <div className="two">
            <div className="field">
              <label htmlFor="shift-start">Start</label>
              <select id="shift-start" value={form.startMin} onChange={(event) => setForm({ ...form, startMin: Number(event.target.value) })}>
                {TIMES.map((time) => <option key={time} value={time}>{fmtTimeShort(time)}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="shift-end">End</label>
              <select id="shift-end" value={form.endMin} onChange={(event) => setForm({ ...form, endMin: Number(event.target.value) })}>
                {TIMES.map((time) => <option key={time} value={time}>{fmtTimeShort(time)}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="shift-where">Court or place</label>
            <input id="shift-where" type="text" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />
          </div>
          <div className="field">
            <div className="lbl">Kind</div>
            <div className="chips">
              {(['program', 'event', 'desk', 'lesson'] as const).map((kind) => (
                <button key={kind} className="chip" type="button" aria-pressed={form.kind === kind} onClick={() => setForm({ ...form, kind })}>
                  {kind === 'lesson' ? 'Lesson hold' : kind[0].toUpperCase() + kind.slice(1)}
                </button>
              ))}
            </div>
          </div>
          {conflicts?.length ? (
            <div>
              {conflicts.map((hit) => (
                <div className="conflict-card" key={hit.bookingId}>
                  <b>{hit.memberName} is already booked</b>
                  <span>
                    {fmtTimeAmPm(hit.startMin)} · {hit.court} · {hit.publicId}. Saving flags the lesson and alerts {hit.proName}. The booking stays on the books.
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="actions">
            <button className="btn primary block" type="button" disabled={!form.title.trim()} onClick={() => void saveBlock(Boolean(conflicts?.length))}>
              {conflicts?.length ? 'Flag conflict & notify pro' : 'Add shift'}
            </button>
          </div>
        </Sheet>
      ) : null}
      {preview ? (
        <Sheet title="Publish this week?" lead={`${preview.staffAffected} staff will get a push for their own changes.`} onClose={() => setPreview(null)}>
          {preview.notifications.map((item) => (
            <p className="note" key={item.name}>
              <b>{item.name}.</b> {item.lines.join(' ')}
            </p>
          ))}
          {!preview.notifications.length ? <p className="lead">No personal schedules changed since the last publish.</p> : null}
          {preview.conflicts.map((hit) => (
            <div className="conflict-card" key={hit.bookingId}>
              <b>{hit.memberName} overlaps {hit.program || 'programming'}</b>
              <span>{hit.proName} · {fmtTimeAmPm(hit.startMin)} · {hit.court}</span>
            </div>
          ))}
          <div className="actions">
            <button className="btn primary block" type="button" onClick={() => void publish(preview.conflicts.length > 0)}>
              {preview.conflicts.length ? 'Publish & flag conflicts' : 'Publish Week & Notify'}
            </button>
          </div>
        </Sheet>
      ) : null}
    </Shell>
  )
}

function tag(person: { role: string; title: string }) {
  if (person.role === 'admin' && /director/i.test(person.title)) return 'Director'
  if (person.role === 'admin') return 'Admin'
  if (person.role === 'pro') return 'Pro'
  if (person.role === 'coach') return 'Coach'
  return 'Desk'
}
