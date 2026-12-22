import type { DatabaseSync } from 'node:sqlite'
import { bookingToken, newId } from './auth.ts'
import { HttpError } from './http.ts'
import {
  applyOverrides,
  computeOpenSlots,
  gridCells,
  overlaps,
  windowsFromHours,
  type Interval,
} from './logic.ts'
import { GRID_STARTS, fmtDowShort, weekday } from '../shared/time.ts'
import { replaceReminders } from './reminders.ts'

export type BookingRow = {
  id: string
  public_id: string
  pro_id: string
  lesson_type_id: string
  date: string
  start_min: number
  end_min: number
  court: string
  member_name: string
  member_email: string | null
  member_phone: string | null
  notes: string | null
  status: string
  conflict_reason: string | null
  conflict_block_id: string | null
  member_token: string
  pro_token: string
  member_reminders: number
  member_notify_booking: string
  member_notify_24h: string
  member_notify_2h: string
  member_notify_change: string
  created_at: string
  updated_at: string
  canceled_at: string | null
}

type LessonType = { id: string; name: string; duration_min: number; buffer_min: number; description: string; active: number }
type ProRow = { id: string; name: string; court_preference: string | null; email: string; slug: string | null; active: number; role: string }

export function withImmediate<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* transaction already closed */
    }
    throw error
  }
}

export function getBooking(db: DatabaseSync, id: string): BookingRow | undefined {
  return db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined
}

function proLocks(db: DatabaseSync, proId: string, date: string): { startMin: number; endMin: number; label: string }[] {
  const rows = db
    .prepare(
      `SELECT start_min, end_min, title, assignee_ids FROM blocks
       WHERE date = ? AND status = 'scheduled' AND locks_lessons = 1 AND source = 'club'`,
    )
    .all(date) as { start_min: number; end_min: number; title: string; assignee_ids: string }[]
  return rows
    .filter((row) => (JSON.parse(row.assignee_ids) as string[]).includes(proId))
    .map((row) => ({ startMin: row.start_min, endMin: row.end_min, label: row.title }))
}

function proBookings(db: DatabaseSync, proId: string, date: string, ignoreId?: string): BookingRow[] {
  return (db
    .prepare(
      `SELECT * FROM bookings
       WHERE pro_id = ? AND date = ? AND status IN ('confirmed', 'conflict_flagged')`,
    )
    .all(proId, date) as BookingRow[]).filter((row) => row.id !== ignoreId)
}

export function openSlotsFor(db: DatabaseSync, proId: string, date: string, durationMin: number, bufferMin: number, ignoreId?: string): number[] {
  const hours = db
    .prepare('SELECT start_min FROM availability_hours WHERE pro_id = ? AND weekday = ? AND open = 1')
    .all(proId, weekday(date)) as { start_min: number }[]
  const overrides = db
    .prepare('SELECT kind, start_min AS startMin, end_min AS endMin FROM availability_overrides WHERE pro_id = ? AND date = ?')
    .all(proId, date) as { kind: string; startMin: number; endMin: number }[]
  const windows = applyOverrides(
    windowsFromHours(hours.map((row) => row.start_min)),
    overrides,
  )
  const locks: Interval[] = proLocks(db, proId, date)
  const bookings: Interval[] = proBookings(db, proId, date, ignoreId).map((row) => ({
    startMin: row.start_min,
    endMin: row.end_min,
  }))
  return computeOpenSlots({
    durationMin,
    bufferMin,
    openWindows: windows,
    locks,
    bookings,
    stepMin: durationMin >= 60 ? 60 : 30,
  })
}

export function availabilityGrid(db: DatabaseSync, proId: string, date: string) {
  const hours = db
    .prepare('SELECT start_min FROM availability_hours WHERE pro_id = ? AND weekday = ? AND open = 1')
    .all(proId, weekday(date)) as { start_min: number }[]
  const overrides = db
    .prepare('SELECT kind, start_min, end_min FROM availability_overrides WHERE pro_id = ? AND date = ?')
    .all(proId, date) as { kind: string; start_min: number; end_min: number }[]
  let openStarts = hours.map((row) => row.start_min)
  for (const override of overrides) {
    if (override.kind === 'blackout') {
      openStarts = openStarts.filter((start) => !overlaps(start, start + 60, override.start_min, override.end_min))
    } else {
      for (let t = override.start_min; t < override.end_min; t += 60) {
        if (!openStarts.includes(t)) openStarts.push(t)
      }
    }
  }
  const locks = proLocks(db, proId, date)
  const bookings = proBookings(db, proId, date).map((row) => ({
    startMin: row.start_min,
    endMin: row.end_min,
    label: row.member_name,
    status: row.status,
  }))
  const cells = gridCells({ starts: GRID_STARTS, openStarts, locks, bookings }).map((cell) => {
    const conflict = bookings.find((b) => b.status === 'conflict_flagged' && overlaps(cell.startMin, cell.endMin, b.startMin, b.endMin))
    if (conflict && cell.state === 'booked') return { ...cell, state: 'conflict' as const }
    return cell
  })
  return { cells, locks, openStarts }
}

export type BookInput = {
  proId: string
  lessonTypeId: string
  date: string
  startMin: number
  memberName: string
  memberEmail?: string | null
  memberPhone?: string | null
  notes?: string | null
  memberReminders?: boolean
  notifyBooking?: string
  notify24h?: string
  notify2h?: string
  notifyChange?: string
}

function lessonTitle(typeName: string, member: string): string {
  if (/semi/i.test(typeName)) return `Semi-Private · ${member}`
  if (/playing/i.test(typeName)) return `Playing Lesson · ${member}`
  if (/tune/i.test(typeName)) return `Tune-Up · ${member}`
  return `Private · ${member}`
}

function publicRef(date: string, startMin: number): string {
  const dow = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][weekday(date)]
  const h = Math.floor(startMin / 60)
  const m = startMin % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  const n = 100 + Math.floor(Math.random() * 900)
  return `OCC-${dow}-${h12}${m.toString().padStart(2, '0')}-${n}`
}

export function bookLesson(db: DatabaseSync, input: BookInput): BookingRow {
  const pro = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(input.proId) as ProRow | undefined
  if (!pro || !pro.slug) throw new HttpError(404, 'That pro is not available for booking.', 'not_found')
  const lesson = db.prepare('SELECT * FROM lesson_types WHERE id = ? AND pro_id = ? AND active = 1').get(input.lessonTypeId, pro.id) as LessonType | undefined
  if (!lesson) throw new HttpError(400, 'Choose a lesson type.', 'invalid')
  const name = input.memberName.trim()
  if (name.length < 2) throw new HttpError(400, 'Enter the member name.', 'invalid')
  const email = input.memberEmail?.trim() || null
  const phone = input.memberPhone?.trim() || null
  if (!email && !phone) throw new HttpError(400, 'Enter an email or phone number.', 'invalid')
  const endMin = input.startMin + lesson.duration_min
  const slots = openSlotsFor(db, pro.id, input.date, lesson.duration_min, lesson.buffer_min)
  if (!slots.includes(input.startMin)) {
    const locks = proLocks(db, pro.id, input.date)
    const locked = locks.some((lock) => overlaps(input.startMin, endMin, lock.startMin, lock.endMin))
    throw new HttpError(
      409,
      locked ? 'This hour is reserved for club programming.' : 'That time was just taken.',
      locked ? 'locked' : 'slot_taken',
      { slots },
    )
  }

  const id = newId('bk')
  const now = new Date().toISOString()
  const notes = input.notes?.trim() || null
  const memberToken = bookingToken(id, 'member')
  const proToken = bookingToken(id, 'pro')
  const blockId = newId('blk')

  withImmediate(db, () => {
    const clash = db
      .prepare(
        `SELECT id FROM bookings
         WHERE pro_id = ? AND date = ? AND status IN ('confirmed', 'conflict_flagged')
           AND start_min < ? AND end_min > ?`,
      )
      .get(pro.id, input.date, endMin, input.startMin) as { id: string } | undefined
    if (clash) {
      throw new HttpError(409, 'That time was just taken.', 'slot_taken', {
        slots: openSlotsFor(db, pro.id, input.date, lesson.duration_min, lesson.buffer_min),
      })
    }
    const lockHit = proLocks(db, pro.id, input.date).some((lock) => overlaps(input.startMin, endMin, lock.startMin, lock.endMin))
    if (lockHit) throw new HttpError(409, 'This hour is reserved for club programming.', 'locked')
    try {
    db.prepare(`INSERT INTO bookings (
      id, public_id, pro_id, lesson_type_id, date, start_min, end_min, court, member_name, member_email,
      member_phone, notes, status, member_token, pro_token, member_reminders,
      member_notify_booking, member_notify_24h, member_notify_2h, member_notify_change, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id,
      publicRef(input.date, input.startMin),
      pro.id,
      lesson.id,
      input.date,
      input.startMin,
      endMin,
      pro.court_preference || 'Court 5',
      name,
      email,
      phone,
      notes,
      memberToken,
      proToken,
      input.memberReminders === false ? 0 : 1,
      input.notifyBooking || 'email',
      input.notify24h || 'email',
      input.notify2h || 'email',
      input.notifyChange || 'email',
      now,
      now,
    )
    } catch (error) {
      if (String(error).includes('UNIQUE')) {
        throw new HttpError(409, 'That time was just taken.', 'slot_taken', {
          slots: openSlotsFor(db, pro.id, input.date, lesson.duration_min, lesson.buffer_min),
        })
      }
      throw error
    }
    const weekStart = mondayOfDate(input.date)
    db.prepare(`INSERT INTO weeks (week_start, status, edit_count) VALUES (?, 'published', 0)
      ON CONFLICT(week_start) DO NOTHING`).run(weekStart)
    db.prepare(`INSERT INTO blocks (
      id, week_start, date, start_min, end_min, title, location, kind, role, visibility, assignee_ids,
      status, source, booking_id, locks_lessons, changed, change_note, change_version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'lesson', 'pro', 'assigned', ?, 'scheduled', 'booking', ?, 0, 0, NULL, 0, ?, ?)`).run(
      blockId,
      weekStart,
      input.date,
      input.startMin,
      endMin,
      lessonTitle(lesson.name, name),
      pro.court_preference || 'Court 5',
      JSON.stringify([pro.id]),
      id,
      now,
      now,
    )
    const booking = getBooking(db, id)
    if (!booking) throw new HttpError(500, 'Booking failed to save.', 'error')
    replaceReminders(db, booking)
  })

  const saved = getBooking(db, id)
  if (!saved) throw new HttpError(500, 'Booking failed to save.', 'error')
  return saved
}

function mondayOfDate(iso: string): string {
  const dow = weekday(iso)
  const delta = dow === 0 ? -6 : 1 - dow
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10)
}

export function cancelBooking(db: DatabaseSync, id: string): BookingRow {
  const existing = getBooking(db, id)
  if (!existing) throw new HttpError(404, 'Booking not found.', 'not_found')
  if (existing.status === 'canceled') return existing
  const now = new Date().toISOString()
  withImmediate(db, () => {
    db.prepare(`UPDATE bookings SET status = 'canceled', canceled_at = ?, updated_at = ?, conflict_reason = NULL, conflict_block_id = NULL WHERE id = ?`).run(now, now, id)
    db.prepare(`UPDATE blocks SET status = 'cancelled', updated_at = ? WHERE booking_id = ?`).run(now, id)
    db.prepare(`UPDATE lesson_reminders SET status = 'canceled' WHERE booking_id = ? AND status IN ('pending', 'sending')`).run(id)
  })
  return getBooking(db, id) as BookingRow
}

export function rescheduleBooking(db: DatabaseSync, id: string, date: string, startMin: number): BookingRow {
  const existing = getBooking(db, id)
  if (!existing || existing.status === 'canceled') throw new HttpError(409, 'This lesson is already cancelled.', 'canceled')
  const lesson = db.prepare('SELECT * FROM lesson_types WHERE id = ?').get(existing.lesson_type_id) as LessonType
  const endMin = startMin + lesson.duration_min
  const slots = openSlotsFor(db, existing.pro_id, date, lesson.duration_min, lesson.buffer_min, existing.id)
  if (!slots.includes(startMin)) {
    throw new HttpError(409, 'That time was just taken.', 'slot_taken', { slots })
  }
  const now = new Date().toISOString()
  withImmediate(db, () => {
    const clash = db
      .prepare(
        `SELECT id FROM bookings
         WHERE pro_id = ? AND date = ? AND status IN ('confirmed', 'conflict_flagged') AND id != ?
           AND start_min < ? AND end_min > ?`,
      )
      .get(existing.pro_id, date, existing.id, endMin, startMin) as { id: string } | undefined
    if (clash) throw new HttpError(409, 'That time was just taken.', 'slot_taken', { slots })
    const lockHit = proLocks(db, existing.pro_id, date).some((lock) => overlaps(startMin, endMin, lock.startMin, lock.endMin))
    if (lockHit) throw new HttpError(409, 'This hour is reserved for club programming.', 'locked', { slots })
    db.prepare(`UPDATE bookings
      SET date = ?, start_min = ?, end_min = ?, status = 'confirmed', conflict_reason = NULL, conflict_block_id = NULL, updated_at = ?
      WHERE id = ?`).run(date, startMin, endMin, now, id)
    const weekStart = mondayOfDate(date)
    db.prepare(`INSERT INTO weeks (week_start, status, edit_count) VALUES (?, 'published', 0) ON CONFLICT(week_start) DO NOTHING`).run(weekStart)
    db.prepare(`UPDATE blocks
      SET date = ?, week_start = ?, start_min = ?, end_min = ?, status = 'scheduled', updated_at = ?
      WHERE booking_id = ?`).run(date, weekStart, startMin, endMin, now, id)
    const booking = getBooking(db, id)
    if (!booking) throw new HttpError(500, 'Reschedule failed.', 'error')
    replaceReminders(db, booking)
  })
  return getBooking(db, id) as BookingRow
}

export type ConflictHit = {
  bookingId: string
  memberName: string
  proId: string
  proName: string
  date: string
  startMin: number
  endMin: number
  court: string
  publicId: string
}

export function conflictsForAssignment(
  db: DatabaseSync,
  assigneeIds: string[],
  date: string,
  startMin: number,
  endMin: number,
): ConflictHit[] {
  if (!assigneeIds.length) return []
  const hits: ConflictHit[] = []
  for (const proId of assigneeIds) {
    const pro = db.prepare('SELECT name, role FROM users WHERE id = ?').get(proId) as { name: string; role: string } | undefined
    if (!pro || (pro.role !== 'pro' && pro.role !== 'admin')) continue
    const rows = proBookings(db, proId, date)
    for (const row of rows) {
      if (overlaps(startMin, endMin, row.start_min, row.end_min)) {
        hits.push({
          bookingId: row.id,
          memberName: row.member_name,
          proId,
          proName: pro.name,
          date: row.date,
          startMin: row.start_min,
          endMin: row.end_min,
          court: row.court,
          publicId: row.public_id,
        })
      }
    }
  }
  return hits
}

export function flagConflicts(db: DatabaseSync, hits: ConflictHit[], blockId: string, reason: string): void {
  const now = new Date().toISOString()
  const update = db.prepare(`UPDATE bookings
    SET status = 'conflict_flagged', conflict_reason = ?, conflict_block_id = ?, updated_at = ?
    WHERE id = ? AND status != 'canceled'`)
  for (const hit of hits) update.run(reason, blockId, now, hit.bookingId)
}

export function releaseClearedConflicts(db: DatabaseSync, blockId: string, date: string, startMin: number, endMin: number): void {
  const rows = db.prepare(`SELECT * FROM bookings WHERE conflict_block_id = ? AND status = 'conflict_flagged'`).all(blockId) as BookingRow[]
  const now = new Date().toISOString()
  for (const row of rows) {
    const still = row.date === date && overlaps(startMin, endMin, row.start_min, row.end_min)
    if (!still) {
      db.prepare(`UPDATE bookings SET status = 'confirmed', conflict_reason = NULL, conflict_block_id = NULL, updated_at = ? WHERE id = ?`).run(now, row.id)
    }
  }
}

export function dayKey(date: string): string {
  return fmtDowShort(date)
}
