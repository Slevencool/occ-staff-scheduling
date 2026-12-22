import { useEffect, useState } from 'react'
import { addDays, fmtDayHeading, fmtLongDate, mondayOf, todayISO } from '../shared/time.ts'
import { ApiError, api } from './api.ts'
import { Icon } from './icons.tsx'
import { navigate } from './nav.ts'
import type { Channel } from './types.ts'
import { ChannelPicker, DayStrip, PrefCard, PushCard } from './ui.tsx'

type Pro = {
  id: string
  name: string
  slug: string
  title: string
  initials: string
  specialties: string[]
  monoTone: string
  next: { date: string; startMin: number; label: string } | null
}
type Lesson = { id: string; name: string; duration_min: number; description: string }
type Booking = {
  reference: string
  proName: string
  date: string
  dateLabel: string
  dayLabel: string
  timeLabel: string
  clock: string
  court: string
  memberName: string
  memberEmail: string | null
  notes: string | null
  managePath: string
  icsPath: string
  notifications: { booking: Channel; reminder24h: Channel; reminder2h: Channel; changes: Channel }
}

export function Book({ slug }: { slug?: string }) {
  if (!slug) return <ProList />
  return <ProBook slug={slug} />
}

function ProList() {
  const [pros, setPros] = useState<Pro[] | null>(null)
  useEffect(() => {
    void api<{ pros: Pro[] }>('/api/book/pros').then((body) => setPros(body.pros))
  }, [])
  return (
    <MemberShell>
      <div className="hero">
        <div className="eyebrow">Oceanside Tennis · Members</div>
        <h1>Book a private lesson</h1>
        <p>Choose your pro and an open time. Confirmed instantly — no phone call needed.</p>
      </div>
      <div className="pros">
        {(pros || []).map((pro) => (
          <button key={pro.id} className={`pro ${pro.monoTone === 'navy' ? 'navy' : pro.monoTone === 'sage' ? 'sage' : ''}`} type="button" onClick={() => navigate(`/book/${pro.slug}`)}>
            <span className="pm">{pro.initials}</span>
            <span>
              <span className="pn">{pro.name}</span>
              <span className="pt">{pro.title}</span>
              <span className="ps">{pro.specialties.map((item) => <span className="pill" key={item}>{item}</span>)}</span>
              <span className="nx">Next available · <b>{pro.next?.label || 'Ask the desk'}</b></span>
            </span>
            <Icon name="chevron" />
          </button>
        ))}
      </div>
      <button className="linkish" type="button" onClick={() => navigate('/login')}>Staff sign in</button>
    </MemberShell>
  )
}

function ProBook({ slug }: { slug: string }) {
  const [pro, setPro] = useState<Pro | null>(null)
  const [types, setTypes] = useState<Lesson[]>([])
  const [date, setDate] = useState(todayISO())
  const [week, setWeek] = useState(mondayOf(todayISO()))
  const [slots, setSlots] = useState<{ startMin: number; label: string }[]>([])
  const [lockedHours, setLockedHours] = useState(0)
  const [lockedNames, setLockedNames] = useState<string[]>([])
  const [dots, setDots] = useState<Record<string, boolean>>({})
  const [start, setStart] = useState<number | null>(null)
  const [step, setStep] = useState<'time' | 'details' | 'done'>('time')
  const [typeId, setTypeId] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [prefs, setPrefs] = useState({ booking: 'email' as Channel, reminder24h: 'email' as Channel, reminder2h: 'email' as Channel, changes: 'email' as Channel })
  const [booking, setBooking] = useState<Booking | null>(null)
  const [error, setError] = useState('')
  const [pushReady, setPushReady] = useState(false)
  const [showPrefs, setShowPrefs] = useState(false)

  useEffect(() => {
    void api<{ pro: Pro; lessonTypes: Lesson[] }>(`/api/book/${slug}`).then((body) => {
      setPro(body.pro)
      setTypes(body.lessonTypes)
      setTypeId(body.lessonTypes[0]?.id || '')
    })
  }, [slug])

  useEffect(() => {
    const type = types.find((item) => item.id === typeId) || types[0]
    const query = new URLSearchParams({ date })
    if (type) query.set('lessonTypeId', type.id)
    void api<{ slots: { startMin: number; label: string }[]; lockedHours: number; lockedNames: string[]; lessonTypeId: string }>(
      `/api/book/${slug}/slots?${query}`,
    ).then((body) => {
      setSlots(body.slots)
      setLockedHours(body.lockedHours)
      setLockedNames(body.lockedNames)
      setStart((current) => (current != null && body.slots.some((slot) => slot.startMin === current) ? current : null))
    })
  }, [slug, date, typeId, types])

  useEffect(() => {
    let cancel = false
    void (async () => {
      const marks: Record<string, boolean> = {}
      await Promise.all(
        [0, 1, 2, 3, 4, 5, 6].map(async (offset) => {
          const day = addDays(week, offset)
          const body = await api<{ slots: { startMin: number }[] }>(`/api/book/${slug}/slots?date=${day}`)
          marks[day] = body.slots.length > 0
        }),
      )
      if (!cancel) setDots(marks)
    })()
    return () => {
      cancel = true
    }
  }, [slug, week])

  const chosen = slots.find((slot) => slot.startMin === start)
  const lesson = types.find((item) => item.id === typeId)

  async function confirm() {
    setError('')
    if (!navigator.onLine) {
      setError("You're offline — reconnect to confirm")
      return
    }
    try {
      const body = await api<Booking>(`/api/book/${slug}`, {
        method: 'POST',
        body: JSON.stringify({
          date,
          startMin: start,
          lessonTypeId: typeId,
          memberName: name,
          memberEmail: email || undefined,
          memberPhone: phone || undefined,
          notes,
          notifyBooking: prefs.booking,
          notify24h: prefs.reminder24h,
          notify2h: prefs.reminder2h,
          notifyChange: prefs.changes,
        }),
      })
      setBooking(body)
      setStep('done')
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'slot_taken' || err.code === 'locked')) {
        const fresh = (err.body.slots as number[] | undefined) || []
        setSlots(fresh.map((startMin) => ({ startMin, label: labelOf(startMin) })))
        setStart(null)
        setStep('time')
      }
      setError(err instanceof Error ? err.message : 'Could not book')
    }
  }

  return (
    <MemberShell
      cta={
        step === 'time' ? (
          <button className="btn primary block" type="button" disabled={start == null} onClick={() => setStep('details')}>
            Continue{chosen ? ` · ${chosen.label}` : ''}
          </button>
        ) : step === 'details' ? (
          <button className="btn primary block" type="button" disabled={name.trim().length < 2 || (!email && !phone)} onClick={() => void confirm()}>
            Confirm Booking
          </button>
        ) : null
      }
    >
      <div data-screen={step === 'done' ? 'book-confirm' : 'book-lesson'}>
        <button className="back" type="button" onClick={() => (step === 'details' ? setStep('time') : navigate('/book'))}>
          <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}><Icon name="chevron" className="s" /></span>
          {step === 'details' ? 'Times' : 'All pros'}
        </button>
        <div className="head" style={{ paddingTop: 4 }}>
          <div>
            <h1>{pro?.name || 'Lesson'}</h1>
            <p className="sub">{pro?.title}</p>
          </div>
        </div>
        {step !== 'done' ? (
          <div className="steps" aria-hidden="true">
            <i className="on" />
            <i className="on" />
            <i className={step === 'details' ? 'on' : ''} />
          </div>
        ) : null}
        {step === 'time' ? (
          <>
            <DayStrip
              weekStart={week}
              selected={date}
              today={todayISO()}
              onSelect={(day) => {
                setDate(day)
                setWeek(mondayOf(day))
              }}
              mark={(day) => (dots[day] ? ['s'] : [])}
            />
            <div className="secrow">
              <h2>{fmtDayHeading(date)}</h2>
              <span className="meta">{slots.length} open · {lesson?.duration_min || 60} min</span>
            </div>
            <div className="slotgrid">
              {slots.map((slot) => (
                <button key={slot.startMin} className="mslot" type="button" aria-pressed={start === slot.startMin} onClick={() => setStart(slot.startMin)}>
                  {slot.label}
                </button>
              ))}
            </div>
            {!slots.length ? <div className="empty"><b>No open times</b>Club programming or bookings fill this day.</div> : null}
            {lockedHours ? (
              <div className="lockednote">
                <Icon name="lock" className="s" />
                <span>{lockedHours} {lockedHours === 1 ? 'hour' : 'hours'} reserved for club programming{lockedNames.length ? ` (${lockedNames.join(', ')})` : ''} and not offered for private lessons.</span>
              </div>
            ) : null}
          </>
        ) : null}
        {step === 'details' && chosen ? (
          <>
            <div className="selbar">
              <Icon name="calendar" className="s" /> {pro?.name} · {fmtDayHeading(date)} · {chosen.label}
            </div>
            <div className="types">
              {types.map((item) => (
                <button key={item.id} className="type" type="button" aria-pressed={typeId === item.id} onClick={() => setTypeId(item.id)}>
                  <span>
                    <b>{item.name}</b>
                    <span>{item.duration_min} min · {item.description}</span>
                  </span>
                  <span className="rd" />
                </button>
              ))}
            </div>
            <div className="field" style={{ marginTop: 16 }}>
              <label htmlFor="member">Member name</label>
              <input id="member" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="phone">Phone</label>
              <input id="phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="notes">Notes</label>
              <textarea id="notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>
            <PrefCard
              values={prefs}
              emailOk={Boolean(email)}
              pushReady={pushReady}
              onChange={(key, value) => setPrefs({ ...prefs, [key]: value })}
            />
            {error ? <p className="note">{error}</p> : null}
          </>
        ) : null}
        {step === 'done' && booking ? (
          <>
            <div className="confirm">
              <div className="ch">
                <div className="check"><Icon name="check" /></div>
                <h2>You're booked</h2>
                <p>Confirmation sent to {booking.memberEmail || 'your phone'}</p>
              </div>
              <dl>
                <div><dt>Pro</dt><dd>{booking.proName}</dd></div>
                <div><dt>Date</dt><dd>{booking.dateLabel || fmtLongDate(booking.date)}</dd></div>
                <div><dt>Time</dt><dd>{booking.clock}</dd></div>
                <div><dt>Lesson</dt><dd>{lesson?.name}</dd></div>
                <div><dt>Member</dt><dd>{booking.memberName}</dd></div>
                <div><dt>Reference</dt><dd>{booking.reference}</dd></div>
              </dl>
              <div className="cf">
                <a className="btn ghost block" href={booking.icsPath}>Add to Calendar</a>
                <button className="btn primary block" type="button" onClick={() => navigate('/book')}>Book another lesson</button>
                <div className="confirm-prefs">
                  <button className="confirm-prefs-toggle" type="button" aria-expanded={showPrefs} onClick={() => setShowPrefs((value) => !value)}>
                    <span>Notification preferences</span>
                    <Icon name="chevron" className="s" />
                  </button>
                  <ChannelPicker
                    compact
                    value={booking.notifications.booking}
                    emailOk={Boolean(booking.memberEmail)}
                    pushReady={pushReady}
                    bookingToken={booking.managePath.split('/').pop()}
                    onEnabled={() => setPushReady(true)}
                    onChange={(value) => {
                      const next = { booking: value, reminder24h: value, reminder2h: value, changes: value }
                      setBooking({ ...booking, notifications: next })
                      const token = booking.managePath.split('/').pop()
                      void api(`/api/manage/${token}/notifications`, { method: 'PATCH', body: JSON.stringify(next) })
                    }}
                  />
                </div>
              </div>
            </div>
            <PushCard
              variant="lesson"
              bookingToken={booking.managePath.split('/').pop()}
              onReady={() => {
                setPushReady(true)
                setShowPrefs(true)
              }}
            />
            {showPrefs ? (
              <PrefCard
                values={booking.notifications}
                emailOk={Boolean(booking.memberEmail)}
                pushReady={pushReady}
                bookingToken={booking.managePath.split('/').pop()}
                onEnabled={() => setPushReady(true)}
                onChange={(key, value) => {
                  const next = { ...booking.notifications, [key]: value }
                  setBooking({ ...booking, notifications: next })
                  const token = booking.managePath.split('/').pop()
                  void api(`/api/manage/${token}/notifications`, { method: 'PATCH', body: JSON.stringify({ [key]: value }) })
                }}
              />
            ) : null}
          </>
        ) : null}
      </div>
    </MemberShell>
  )
}

function MemberShell({ children, cta }: { children: React.ReactNode; cta?: React.ReactNode }) {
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
          <div className="topright">
            <span className="sync"><i className="dot" />Live</span>
          </div>
        </div>
      </header>
      <main className="main member">{children}</main>
      {cta ? <div className="cta-fixed">{cta}</div> : null}
    </div>
  )
}

function labelOf(startMin: number) {
  const h = Math.floor(startMin / 60)
  const m = startMin % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${m.toString().padStart(2, '0')}`
}
