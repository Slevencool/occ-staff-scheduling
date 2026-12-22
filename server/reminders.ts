import type { DatabaseSync } from 'node:sqlite'
import { newId } from './auth.ts'
import type { BookingRow } from './booking.ts'
import { zonedToUtc } from '../shared/time.ts'

export function replaceReminders(db: DatabaseSync, booking: BookingRow): void {
  db.prepare(`UPDATE lesson_reminders SET status = 'canceled' WHERE booking_id = ? AND status IN ('pending', 'sending')`).run(booking.id)
  if (booking.status === 'canceled') return
  const start = zonedToUtc(booking.date, booking.start_min)
  if (start.getTime() <= Date.now()) return
  const specs = [
    { type: '24h', at: new Date(start.getTime() - 24 * 60 * 60 * 1000) },
    { type: '2h', at: new Date(start.getTime() - 2 * 60 * 60 * 1000) },
  ]
  const recipients: Array<'pro' | 'member'> = ['pro']
  if (booking.member_reminders) recipients.push('member')
  const upsert = db.prepare(`INSERT INTO lesson_reminders (id, booking_id, reminder_type, recipient, scheduled_for, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
    ON CONFLICT(booking_id, reminder_type, recipient)
    DO UPDATE SET scheduled_for = excluded.scheduled_for, status = 'pending', sent_at = NULL
    WHERE lesson_reminders.status != 'sent' OR lesson_reminders.scheduled_for != excluded.scheduled_for`)
  for (const recipient of recipients) {
    for (const spec of specs) {
      upsert.run(newId('rem'), booking.id, spec.type, recipient, spec.at.toISOString())
    }
  }
}

export async function runDueReminders(db: DatabaseSync, now = new Date()): Promise<{ sent: number; skipped: number }> {
  const { sendReminder } = await import('./notify.ts')
  const due = db
    .prepare(`SELECT * FROM lesson_reminders WHERE status = 'pending' AND scheduled_for <= ? ORDER BY scheduled_for`)
    .all(now.toISOString()) as {
    id: string
    booking_id: string
    reminder_type: string
    recipient: string
    scheduled_for: string
  }[]
  let sent = 0
  let skipped = 0
  for (const row of due) {
    const claim = db.prepare(`UPDATE lesson_reminders SET status = 'sending' WHERE id = ? AND status = 'pending'`).run(row.id)
    if (claim.changes !== 1) continue
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(row.booking_id) as BookingRow | undefined
    const start = booking ? zonedToUtc(booking.date, booking.start_min) : null
    if (!booking || booking.status === 'canceled' || !start || start.getTime() <= now.getTime()) {
      db.prepare(`UPDATE lesson_reminders SET status = 'canceled' WHERE id = ?`).run(row.id)
      skipped += 1
      continue
    }
    try {
      const result = await sendReminder(db, row.id)
      db.prepare(`UPDATE lesson_reminders SET status = 'sent', sent_at = ? WHERE id = ?`).run(new Date().toISOString(), row.id)
      if (result.delivered) sent += 1
      else skipped += 1
    } catch (error) {
      db.prepare(`UPDATE lesson_reminders SET status = 'pending' WHERE id = ?`).run(row.id)
      throw error
    }
  }
  return { sent, skipped }
}
