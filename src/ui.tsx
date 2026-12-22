import { useState, type ReactNode } from 'react'
import { addDays, fmtDowShort } from '../shared/time.ts'
import { Icon } from './icons.tsx'
import { enablePush, isIos, isStandalone } from './pushClient.ts'
import type { Channel } from './types.ts'

export function DayStrip({
  weekStart,
  selected,
  today,
  onSelect,
  mark,
}: {
  weekStart: string
  selected: string
  today?: string
  onSelect: (date: string) => void
  mark: (date: string) => string[]
}) {
  return (
    <div className="days" role="listbox" aria-label="Days">
      {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
        const date = addDays(weekStart, offset)
        const dots = mark(date)
        return (
          <button
            key={date}
            className={`day${date === today ? ' today' : ''}`}
            aria-selected={date === selected}
            onClick={() => onSelect(date)}
          >
            <span className="dn">{fmtDowShort(date)}</span>
            <span className="dd">{Number(date.slice(-2))}</span>
            <span className="dots">
              {dots.map((kind, index) => (
                <i key={index} className={kind} />
              ))}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function Sheet({ title, lead, onClose, children }: { title: string; lead?: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-back" role="presentation" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="grab" />
        <h2>{title}</h2>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </div>
    </div>
  )
}

export function ChannelPicker({
  value,
  onChange,
  emailOk = true,
  pushReady,
  bookingToken,
  onEnabled,
  compact = false,
}: {
  value: Channel
  onChange: (value: Channel) => void
  emailOk?: boolean
  pushReady: boolean
  bookingToken?: string
  onEnabled?: () => void
  compact?: boolean
}) {
  async function pick(next: Channel) {
    if ((next === 'email' || next === 'both') && !emailOk) return
    if ((next === 'push' || next === 'both') && !pushReady) {
      const result = await enablePush(bookingToken)
      if (result !== 'on') return
      onEnabled?.()
    }
    onChange(next)
  }
  const options: Channel[] = ['push', 'email', 'both']
  return (
    <div className={`seg seg3${compact ? ' compact' : ''}`} role="radiogroup" aria-label="Notification channel">
      {options.map((option) => {
        const locked = (option === 'push' || option === 'both') && !pushReady
        const disabled = (option === 'email' || option === 'both') && !emailOk
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={value === option}
            disabled={disabled}
            onClick={() => void pick(option)}
          >
            {locked ? <Icon name="bell" className="xs" /> : null}
            {option === 'push' ? 'Push' : option === 'email' ? 'Email' : 'Both'}
          </button>
        )
      })}
    </div>
  )
}

export function PrefCard({
  values,
  onChange,
  emailOk = true,
  pushReady,
  bookingToken,
  onEnabled,
}: {
  values: { booking: Channel; reminder24h: Channel; reminder2h: Channel; changes: Channel }
  onChange: (key: 'booking' | 'reminder24h' | 'reminder2h' | 'changes', value: Channel) => void
  emailOk?: boolean
  pushReady: boolean
  bookingToken?: string
  onEnabled?: () => void
}) {
  const rows = [
    ['booking', 'Booking confirmations'],
    ['reminder24h', '24-hour reminder'],
    ['reminder2h', '2-hour reminder'],
    ['changes', 'Reschedules & cancellations'],
  ] as const
  return (
    <div className="pref-card">
      <div className="lbl">Lesson notifications</div>
      {rows.map(([key, label]) => (
        <div className="pref-row" key={key}>
          <div className="lbl">{label}</div>
          <ChannelPicker
            value={values[key]}
            emailOk={emailOk}
            pushReady={pushReady}
            bookingToken={bookingToken}
            onEnabled={onEnabled}
            onChange={(value) => onChange(key, value)}
          />
        </div>
      ))}
      {!emailOk ? <p className="help">Add an email to receive email notifications.</p> : null}
    </div>
  )
}

export function PushCard({
  variant,
  bookingToken,
  onReady,
}: {
  variant: 'staff' | 'lesson' | 'settings'
  bookingToken?: string
  onReady?: () => void
}) {
  const on = localStorage.getItem(bookingToken ? 'occ_member_push' : 'occ_push') === '1'
  const [ios, setIos] = useState(false)
  const [enabled, setEnabled] = useState(on)
  if (enabled) {
    return (
      <div className="pushcard done">
        <span className="pill ack">
          <Icon name="check" className="xs" /> {variant === 'staff' ? 'Push notifications on' : 'Push reminders on'}
        </span>
      </div>
    )
  }
  return (
    <div className="pushcard">
      <div className="eyebrow">{variant === 'staff' ? 'Stay in the loop' : 'Lesson reminders'}</div>
      <h3>{variant === 'settings' ? 'Enable Push Reminders' : variant === 'lesson' ? 'Enable Push Reminders' : 'Get changes the moment they happen'}</h3>
      <p>
        {variant === 'lesson'
          ? 'Get your confirmation, reminders 24 hours and 2 hours before, and any changes — right on your phone.'
          : 'Know the moment a member books, moves, or cancels a lesson — and when club programming changes your week.'}
      </p>
      {ios || (isIos() && !isStandalone()) ? (
        <ol className="ios-steps">
          <li><b>1</b> Tap the Share button in Safari.</li>
          <li><b>2</b> Choose Add to Home Screen.</li>
          <li><b>3</b> Open Oceanside from your home screen, then turn alerts on.</li>
        </ol>
      ) : null}
      <div className="row">
        <button
          className="btn light"
          type="button"
          onClick={() => {
            if (isIos() && !isStandalone()) {
              setIos(true)
              return
            }
            void enablePush(bookingToken).then((result) => {
              if (result === 'ios') setIos(true)
              if (result === 'on') {
                setEnabled(true)
                onReady?.()
              }
            })
          }}
        >
          {variant === 'staff' ? 'Turn on alerts' : 'Enable Push Reminders'}
        </button>
        {variant === 'staff' ? (
          <button className="btn text" type="button" onClick={() => setIos(true)}>
            On iPhone?
          </button>
        ) : (
          <button className="btn text" type="button" onClick={() => setEnabled(false)}>
            Not now
          </button>
        )}
      </div>
      {ios ? (
        <button className="btn light" type="button" style={{ marginTop: 8, width: '100%' }} onClick={() => void enablePush(bookingToken).then((result) => result === 'on' && setEnabled(true))}>
          I've installed it
        </button>
      ) : null}
    </div>
  )
}
