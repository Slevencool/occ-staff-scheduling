import type { Express, Request, Response } from 'express'
import type { DatabaseSync } from 'node:sqlite'
import {
  bookingToken,
  createSession,
  clearSessionCookie,
  hashPin,
  newId,
  publicUser,
  readBookingToken,
  requireAdmin,
  requireUser,
  setSessionCookie,
  verifyPin,
  type StaffUser,
} from './auth.ts'
import {
  availabilityGrid,
  bookLesson,
  cancelBooking,
  conflictsForAssignment,
  flagConflicts,
  getBooking,
  openSlotsFor,
  releaseClearedConflicts,
  rescheduleBooking,
  type BookingRow,
} from './booking.ts'
import { getDb, resetDatabase } from './db.ts'
import { HttpError } from './http.ts'
import { buildIcs } from './ics.ts'
import { adminDaySummary, canViewBlock, diffLines, type BlockView, type Viewer } from './logic.ts'
import {
  notifyBookingChanged,
  notifyBookingCreated,
  notifyConflict,
  notifyMemberSubscribed,
  notifyScheduleDiff,
  pushAlertToUsers,
} from './notify.ts'
import { ensureVapid, appUrl } from './push.ts'
import { newId as nid } from './auth.ts'
import { replaceReminders, runDueReminders } from './reminders.ts'
import {
  addDays,
  fmtClockRange,
  fmtTimeAmPm,
  fmtDayHeading,
  fmtLongDate,
  formatWeekLabel,
  hoursLabel,
  lessonTimeLabel,
  mondayOf,
  relativeLabel,
  todayISO,
  weekday,
} from '../shared/time.ts'

type BlockRow = {
  id: string
  week_start: string
  date: string
  start_min: number
  end_min: number
  title: string
  location: string
  kind: string
  role: string
  visibility: string
  assignee_ids: string
  status: string
  source: string
  booking_id: string | null
  locks_lessons: number
  changed: number
  change_note: string | null
  change_version: number
}

function routeId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || ''
}

function h(fn: (req: Request, res: Response) => Promise<unknown> | unknown) {
  return (req: Request, res: Response, next: (error: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next)
  }
}

function viewOf(row: BlockRow): BlockView {
  return {
    id: row.id,
    date: row.date,
    startMin: row.start_min,
    endMin: row.end_min,
    title: row.title,
    location: row.location,
    kind: row.kind,
    role: row.role,
    visibility: row.visibility,
    status: row.status,
    assigneeIds: JSON.parse(row.assignee_ids) as string[],
    source: row.source,
    locksLessons: Boolean(row.locks_lessons),
  }
}

function viewer(user: StaffUser): Viewer {
  return { id: user.id, role: user.role }
}

function weekBlocks(db: DatabaseSync, weekStart: string): BlockRow[] {
  return db.prepare('SELECT * FROM blocks WHERE week_start = ? ORDER BY date, start_min').all(weekStart) as BlockRow[]
}

function loadSnapshot(db: DatabaseSync, weekStart: string): BlockView[] {
  const row = db.prepare('SELECT snapshot_json FROM publication_snapshots WHERE week_start = ?').get(weekStart) as
    | { snapshot_json: string }
    | undefined
  if (!row) return []
  return JSON.parse(row.snapshot_json) as BlockView[]
}

function presentBlock(db: DatabaseSync, row: BlockRow, userId: string) {
  const ids = JSON.parse(row.assignee_ids) as string[]
  const assignees = ids.map((id) => {
    const person = db.prepare('SELECT id, name, initials, role FROM users WHERE id = ?').get(id) as
      | { id: string; name: string; initials: string; role: string }
      | undefined
    return person || { id, name: 'Staff', initials: '—', role: 'pro' }
  })
  const booking = row.booking_id ? getBooking(db, row.booking_id) : undefined
  const ack = db
    .prepare('SELECT 1 AS ok FROM block_acks WHERE block_id = ? AND user_id = ? AND change_version = ?')
    .get(row.id, userId, row.change_version) as { ok: number } | undefined
  return {
    id: row.id,
    date: row.date,
    startMin: row.start_min,
    endMin: row.end_min,
    title: row.title,
    location: row.location,
    kind: row.kind,
    role: row.role,
    status: row.status,
    assignees,
    changed: Boolean(row.changed),
    changeNote: row.change_note,
    changeVersion: row.change_version,
    acked: Boolean(ack),
    source: row.source,
    bookingId: row.booking_id,
    conflict: booking?.status === 'conflict_flagged',
    conflictReason: booking?.conflict_reason || null,
    locksLessons: Boolean(row.locks_lessons),
    publicId: booking?.public_id || null,
    memberName: booking?.member_name || null,
  }
}

function ensureWeek(db: DatabaseSync, weekStart: string): void {
  db.prepare(`INSERT INTO weeks (week_start, status, edit_count) VALUES (?, 'draft', 0) ON CONFLICT(week_start) DO NOTHING`).run(weekStart)
}

function touchDraft(db: DatabaseSync, weekStart: string): void {
  ensureWeek(db, weekStart)
  db.prepare(`UPDATE weeks SET status = 'draft', edit_count = edit_count + 1 WHERE week_start = ?`).run(weekStart)
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')
}

function alertVisible(user: StaffUser, alert: { target_type: string; target_roles: string | null; target_user_ids: string | null }, receipt: boolean): boolean {
  if (user.role === 'admin') return true
  if (receipt) return true
  if (alert.target_type === 'all') return true
  if (alert.target_type === 'roles') return (JSON.parse(alert.target_roles || '[]') as string[]).includes(user.role)
  if (alert.target_type === 'users') return (JSON.parse(alert.target_user_ids || '[]') as string[]).includes(user.id)
  return false
}

function targetIds(db: DatabaseSync, alert: { target_type: string; target_roles: string | null; target_user_ids: string | null }): string[] {
  const staff = db.prepare('SELECT id, role FROM users WHERE active = 1').all() as { id: string; role: string }[]
  if (alert.target_type === 'all') return staff.map((user) => user.id)
  if (alert.target_type === 'roles') {
    const roles = JSON.parse(alert.target_roles || '[]') as string[]
    return staff.filter((user) => roles.includes(user.role)).map((user) => user.id)
  }
  return JSON.parse(alert.target_user_ids || '[]') as string[]
}

function presentAlert(db: DatabaseSync, alert: Record<string, unknown>, user: StaffUser) {
  const targets = targetIds(db, alert as { target_type: string; target_roles: string | null; target_user_ids: string | null })
  const receipts = db.prepare('SELECT user_id, acked_at, delivered_push FROM alert_receipts WHERE alert_id = ?').all(String(alert.id)) as {
    user_id: string
    acked_at: string | null
    delivered_push: number
  }[]
  const mine = receipts.find((row) => row.user_id === user.id)
  const ackedTargets = receipts.filter((row) => row.acked_at && targets.includes(row.user_id)).length
  return {
    id: alert.id,
    kind: alert.kind,
    category: alert.category,
    title: alert.title,
    body: alert.body,
    sender: alert.sender_name,
    createdAt: alert.created_at,
    when: relativeLabel(String(alert.created_at)),
    acked: Boolean(mine?.acked_at),
    deepLink: alert.deep_link,
    bookingId: alert.booking_id,
    targetCount: targets.length,
    ackCount: ackedTargets,
    pushCount: receipts.filter((row) => row.delivered_push).length,
  }
}

export function registerRoutes(app: Express): void {
  const db = () => getDb()

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'oceanside-staff', time: new Date().toISOString() })
  })

  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json(ensureVapid())
  })

  app.post('/api/auth/login', h((req, res) => {
    const username = String(req.body?.username || '').trim().toLowerCase()
    const pin = String(req.body?.pin || '')
    const user = db().prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?').get(username, username) as (StaffUser & { pin_hash: string; pin_salt: string }) | undefined
    if (!user || !user.active || !verifyPin(pin, user.pin_hash, user.pin_salt)) {
      throw new HttpError(401, 'That username or PIN doesn’t match.', 'unauthorized')
    }
    const token = createSession(db(), user.id)
    setSessionCookie(res, token)
    res.json({ token, user: publicUser(user) })
  }))

  app.post('/api/auth/logout', h((req, res) => {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    if (token) db().prepare('DELETE FROM sessions WHERE token = ?').run(token)
    clearSessionCookie(res)
    res.json({ ok: true })
  }))

  app.get('/api/auth/me', h((req, res) => {
    res.json({ user: publicUser(requireUser(db(), req)) })
  }))

  app.patch('/api/me/notifications', h(async (req, res) => {
    const user = requireUser(db(), req)
    const map: Record<string, string> = {
      booking: 'notify_booking',
      reminder24h: 'notify_reminder_24h',
      reminder2h: 'notify_reminder_2h',
      changes: 'notify_change',
    }
    const allowed = new Set(['push', 'email', 'both', 'off'])
    for (const [key, column] of Object.entries(map)) {
      const value = req.body?.[key]
      if (value == null) continue
      if (!allowed.has(value)) throw new HttpError(400, 'Choose push, email, or both.', 'invalid')
      db().prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, user.id)
    }
    const fresh = db().prepare('SELECT * FROM users WHERE id = ?').get(user.id) as StaffUser
    res.json({ user: publicUser(fresh) })
  }))

  app.get('/api/schedule', h((req, res) => {
    const user = requireUser(db(), req)
    const weekStart = mondayOf(String(req.query.week || todayISO()))
    const scope = req.query.scope === 'court' ? 'court' : 'mine'
    if (scope === 'court' && user.role !== 'front_desk' && user.role !== 'admin') {
      throw new HttpError(403, 'The court sheet is for the front desk.', 'forbidden')
    }
    const rows = weekBlocks(db(), weekStart).filter((row) => canViewBlock(viewer(user), viewOf(row), scope) && row.status !== 'cancelled')
    const blocks = rows.map((row) => presentBlock(db(), row, user.id))
    const minutes = blocks.reduce((sum, block) => sum + (block.endMin - block.startMin), 0)
    const daysOn = new Set(blocks.map((block) => block.date)).size
    const week = db().prepare('SELECT * FROM weeks WHERE week_start = ?').get(weekStart) as
      | { status: string; edit_count: number; published_at: string | null }
      | undefined
    res.json({
      weekStart,
      weekLabel: formatWeekLabel(weekStart),
      today: todayISO(),
      status: week?.status || 'draft',
      editCount: week?.edit_count || 0,
      publishedAt: week?.published_at || null,
      blocks,
      daysOn,
      hours: hoursLabel(minutes),
      updated: blocks.filter((block) => block.changed).length,
      scope,
    })
  }))

  app.post('/api/schedule/ack', h((req, res) => {
    const user = requireUser(db(), req)
    const block = db().prepare('SELECT * FROM blocks WHERE id = ?').get(String(req.body?.blockId || '')) as BlockRow | undefined
    if (!block || !canViewBlock(viewer(user), viewOf(block), 'mine')) throw new HttpError(404, 'Shift not found.', 'not_found')
    db().prepare(`INSERT INTO block_acks (block_id, user_id, change_version, acked_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(block_id, user_id, change_version) DO UPDATE SET acked_at = excluded.acked_at`).run(
      block.id,
      user.id,
      block.change_version,
      new Date().toISOString(),
    )
    res.json({ ok: true, block: presentBlock(db(), block, user.id) })
  }))

  app.get('/api/alerts', h((req, res) => {
    const user = requireUser(db(), req)
    const rows = db().prepare('SELECT * FROM alerts ORDER BY created_at DESC').all() as Record<string, unknown>[]
    const alerts = rows
      .filter((alert) => {
        const receipt = db().prepare('SELECT 1 AS ok FROM alert_receipts WHERE alert_id = ? AND user_id = ?').get(String(alert.id), user.id) as { ok: number } | undefined
        return alertVisible(user, alert as { target_type: string; target_roles: string | null; target_user_ids: string | null }, Boolean(receipt))
      })
      .map((alert) => presentAlert(db(), alert, user))
    res.json({ alerts, unread: alerts.filter((alert) => !alert.acked).length })
  }))

  app.post('/api/alerts/:id/ack', h((req, res) => {
    const user = requireUser(db(), req)
    const alert = db().prepare('SELECT * FROM alerts WHERE id = ?').get(routeId(req.params.id)) as Record<string, unknown> | undefined
    if (!alert) throw new HttpError(404, 'Alert not found.', 'not_found')
    const receipt = db().prepare('SELECT 1 AS ok FROM alert_receipts WHERE alert_id = ? AND user_id = ?').get(String(alert.id), user.id)
    if (!alertVisible(user, alert as { target_type: string; target_roles: string | null; target_user_ids: string | null }, Boolean(receipt))) {
      throw new HttpError(404, 'Alert not found.', 'not_found')
    }
    db().prepare(`INSERT INTO alert_receipts (alert_id, user_id, delivered_push, acked_at) VALUES (?, ?, 0, ?)
      ON CONFLICT(alert_id, user_id) DO UPDATE SET acked_at = excluded.acked_at`).run(String(alert.id), user.id, new Date().toISOString())
    res.json({ alert: presentAlert(db(), alert, user) })
  }))

  app.post('/api/alerts/ack-all', h((req, res) => {
    const user = requireUser(db(), req)
    const rows = db().prepare('SELECT * FROM alerts').all() as Record<string, unknown>[]
    const now = new Date().toISOString()
    for (const alert of rows) {
      const receipt = db().prepare('SELECT acked_at FROM alert_receipts WHERE alert_id = ? AND user_id = ?').get(String(alert.id), user.id) as { acked_at: string | null } | undefined
      const visible = alertVisible(user, alert as { target_type: string; target_roles: string | null; target_user_ids: string | null }, Boolean(receipt))
      if (!visible || receipt?.acked_at) continue
      db().prepare(`INSERT INTO alert_receipts (alert_id, user_id, delivered_push, acked_at) VALUES (?, ?, 0, ?)
        ON CONFLICT(alert_id, user_id) DO UPDATE SET acked_at = excluded.acked_at`).run(String(alert.id), user.id, now)
    }
    res.json({ ok: true })
  }))

  app.post('/api/alerts', h(async (req, res) => {
    const admin = requireAdmin(db(), req)
    const title = String(req.body?.title || '').trim()
    const body = String(req.body?.body || req.body?.note || '').trim()
    if (!title) throw new HttpError(400, 'Add a title before sending.', 'invalid')
    if (title.length > 60) throw new HttpError(400, 'Keep the title under 60 characters.', 'invalid')
    if (body.length > 160) throw new HttpError(400, 'Keep the note under 160 characters.', 'invalid')
    const urgency = req.body?.urgency === 'info' ? 'info' : 'urgent'
    const category = req.body?.category === 'schedule' ? 'schedule' : 'program'
    const audience = String(req.body?.audience || 'all')
    let targetType = 'all'
    let roles: string[] | null = null
    let userIds: string[] | null = null
    if (audience === 'pros') {
      targetType = 'roles'
      roles = ['pro', 'coach']
    } else if (audience === 'desk') {
      targetType = 'roles'
      roles = ['front_desk']
    } else if (audience === 'users' || audience === 'one') {
      targetType = 'users'
      userIds = (req.body?.userIds || []) as string[]
      if (!userIds.length) throw new HttpError(400, 'Choose at least one staff member.', 'invalid')
    } else if (audience === 'roles') {
      targetType = 'roles'
      roles = (req.body?.roles || []) as string[]
    }
    const id = newId('al')
    const now = new Date().toISOString()
    db().prepare(`INSERT INTO alerts (
      id, kind, category, title, body, sender_name, created_at, target_type, target_roles, target_user_ids, deep_link
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/alerts')`).run(
      id,
      urgency,
      category,
      title,
      body || 'Programming change from the tennis desk.',
      `${admin.name} · ${admin.title.includes('Controller') ? 'Controller' : 'Director'}`,
      now,
      targetType,
      roles ? JSON.stringify(roles) : null,
      userIds ? JSON.stringify(userIds) : null,
    )
    const alert = db().prepare('SELECT * FROM alerts WHERE id = ?').get(id) as { target_type: string; target_roles: string | null; target_user_ids: string | null }
    const ids = targetIds(db(), alert)
    const insert = db().prepare('INSERT INTO alert_receipts (alert_id, user_id, delivered_push, acked_at) VALUES (?, ?, 0, NULL)')
    for (const userId of ids) insert.run(id, userId)
    const devices = await pushAlertToUsers(db(), id)
    res.json({ alert: presentAlert(db(), db().prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Record<string, unknown>, admin), devices, recipients: ids.length })
  }))

  app.get('/api/admin/week', h((req, res) => {
    requireAdmin(db(), req)
    const weekStart = mondayOf(String(req.query.week || todayISO()))
    const date = String(req.query.date || (todayISO().startsWith(weekStart.slice(0, 4)) ? todayISO() : weekStart))
    const role = String(req.query.role || 'all')
    const staffId = String(req.query.staffId || '')
    const rows = weekBlocks(db(), weekStart).filter((row) => row.status !== 'cancelled' && row.date === (date < weekStart || date > addDays(weekStart, 6) ? weekStart : date))
    const chosenDate = date >= weekStart && date <= addDays(weekStart, 6) ? date : weekStart
    const dayRows = weekBlocks(db(), weekStart).filter((row) => row.status !== 'cancelled' && row.date === chosenDate)
    let staff = db().prepare('SELECT * FROM users WHERE active = 1 ORDER BY sort_order').all() as StaffUser[]
    if (role === 'pro') staff = staff.filter((user) => user.role === 'pro')
    else if (role === 'coach') staff = staff.filter((user) => user.role === 'coach')
    else if (role === 'desk' || role === 'front_desk') staff = staff.filter((user) => user.role === 'front_desk')
    else if (role === 'admin') staff = staff.filter((user) => user.role === 'admin')
    if (staffId) staff = staff.filter((user) => user.id === staffId)
    const listed = staff
      .map((user) => {
        const mine = dayRows.filter((row) => (JSON.parse(row.assignee_ids) as string[]).includes(user.id))
        return {
          ...publicUser(user),
          blocks: mine.map((row) => presentBlock(db(), row, user.id)),
          summary: adminDaySummary(mine.map((row) => ({ startMin: row.start_min, endMin: row.end_min, kind: row.kind, title: row.title }))),
          conflict: mine.some((row) => row.booking_id && getBooking(db(), row.booking_id)?.status === 'conflict_flagged'),
        }
      })
      .filter((user) => (role === 'all' && !staffId ? user.blocks.length > 0 : true))
    const allWeek = weekBlocks(db(), weekStart).filter((row) => row.status !== 'cancelled')
    const dots: Record<string, { shift: boolean; changed: boolean }> = {}
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(weekStart, i)
      const rows = allWeek.filter((row) => row.date === day)
      dots[day] = { shift: rows.length > 0, changed: rows.some((row) => Boolean(row.changed)) }
    }
    const week = db().prepare('SELECT * FROM weeks WHERE week_start = ?').get(weekStart) as { status: string; edit_count: number } | undefined
    const conflicts = dayRows.flatMap((row) => {
      if (!row.locks_lessons) return []
      return conflictsForAssignment(db(), JSON.parse(row.assignee_ids) as string[], row.date, row.start_min, row.end_min)
    })
    res.json({
      weekStart,
      weekLabel: formatWeekLabel(weekStart),
      date: chosenDate,
      today: todayISO(),
      status: week?.status || 'draft',
      editCount: week?.edit_count || 0,
      staff: listed,
      conflicts,
      dots,
    })
  }))

  app.post('/api/schedule/blocks', h(async (req, res) => {
    const admin = requireAdmin(db(), req)
    const saved = await saveBlock(db(), admin, null, req.body || {})
    res.status(201).json(saved)
  }))

  app.patch('/api/schedule/blocks/:id', h(async (req, res) => {
    const admin = requireAdmin(db(), req)
    res.json(await saveBlock(db(), admin, routeId(req.params.id), req.body || {}))
  }))

  app.post('/api/schedule/blocks/:id/cancel', h((req, res) => {
    requireAdmin(db(), req)
    const row = db().prepare('SELECT * FROM blocks WHERE id = ?').get(routeId(req.params.id)) as BlockRow | undefined
    if (!row) throw new HttpError(404, 'Shift not found.', 'not_found')
    const now = new Date().toISOString()
    db().prepare(`UPDATE blocks SET status = 'cancelled', changed = 1, change_note = 'Cancelled', change_version = change_version + 1, updated_at = ? WHERE id = ?`).run(now, row.id)
    touchDraft(db(), row.week_start)
    const fresh = db().prepare('SELECT * FROM blocks WHERE id = ?').get(row.id) as BlockRow
    res.json({ block: presentBlock(db(), fresh, routeId(req.params.id)) })
  }))

  app.post('/api/schedule/copy-week', h((req, res) => {
    requireAdmin(db(), req)
    const to = mondayOf(String(req.body?.to || req.body?.week || todayISO()))
    const from = mondayOf(String(req.body?.from || addDays(to, -7)))
    const source = weekBlocks(db(), from).filter((row) => row.source === 'club' && row.status !== 'cancelled')
    const existing = weekBlocks(db(), to).filter((row) => row.source === 'club' && row.status !== 'cancelled')
    if (existing.length && !req.body?.replace) {
      throw new HttpError(409, 'That week already has club programming.', 'week_not_empty', { count: existing.length })
    }
    const delta = Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
    const now = new Date().toISOString()
    db().exec('BEGIN')
    try {
      if (req.body?.replace) db().prepare(`DELETE FROM blocks WHERE week_start = ? AND source = 'club'`).run(to)
      ensureWeek(db(), to)
      const insert = db().prepare(`INSERT INTO blocks (
        id, week_start, date, start_min, end_min, title, location, kind, role, visibility, assignee_ids,
        status, source, booking_id, locks_lessons, changed, change_note, change_version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'club', NULL, ?, 1, 'Copied from the previous week', 1, ?, ?)`)
      for (const row of source) {
        insert.run(newId('blk'), to, addDays(row.date, delta), row.start_min, row.end_min, row.title, row.location, row.kind, row.role, row.visibility, row.assignee_ids, row.locks_lessons, now, now)
      }
      db().prepare(`UPDATE weeks SET status = 'draft', edit_count = edit_count + 1 WHERE week_start = ?`).run(to)
      db().exec('COMMIT')
    } catch (error) {
      try { db().exec('ROLLBACK') } catch { /* ignore */ }
      throw error
    }
    res.json({ ok: true, copied: source.length, weekStart: to })
  }))

  app.post('/api/schedule/publish/preview', h((req, res) => {
    requireAdmin(db(), req)
    res.json(previewPublish(db(), mondayOf(String(req.body?.week || req.body?.weekStart || todayISO()))))
  }))

  app.post('/api/schedule/publish', h(async (req, res) => {
    const admin = requireAdmin(db(), req)
    const weekStart = mondayOf(String(req.body?.week || req.body?.weekStart || todayISO()))
    const preview = previewPublish(db(), weekStart)
    if (preview.conflicts.length && !req.body?.acknowledgeConflicts) {
      throw new HttpError(409, 'Club programming overlaps a confirmed lesson.', 'lesson_conflict', { conflicts: preview.conflicts })
    }
    for (const hit of preview.conflicts) {
      flagConflicts(db(), [hit], hit.blockId || 'publish', `Overlaps ${hit.program || 'club programming'}`)
      await notifyConflict(db(), hit.bookingId, hit.program || 'club programming')
    }
    const now = new Date().toISOString()
    const current = weekBlocks(db(), weekStart).filter((row) => row.status !== 'cancelled').map(viewOf)
    db().prepare(`INSERT INTO publication_snapshots (week_start, snapshot_json, published_at, published_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(week_start) DO UPDATE SET snapshot_json = excluded.snapshot_json, published_at = excluded.published_at, published_by = excluded.published_by`).run(
      weekStart,
      JSON.stringify(current),
      now,
      admin.id,
    )
    db().prepare(`INSERT INTO weeks (week_start, status, edit_count, published_at, published_by) VALUES (?, 'published', 0, ?, ?)
      ON CONFLICT(week_start) DO UPDATE SET status = 'published', edit_count = 0, published_at = excluded.published_at, published_by = excluded.published_by`).run(weekStart, now, admin.id)
    db().prepare(`UPDATE blocks SET changed = 0, change_note = NULL WHERE week_start = ?`).run(weekStart)
    for (const item of preview.notifications) {
      await notifyScheduleDiff(db(), item.userId, item.lines, weekStart)
    }
    res.json({ ok: true, notified: preview.notifications.length, notifications: preview.notifications })
  }))

  app.get('/api/staff', h((req, res) => {
    requireAdmin(db(), req)
    const staff = db().prepare('SELECT * FROM users ORDER BY sort_order').all() as StaffUser[]
    res.json({ staff: staff.map(publicUser) })
  }))

  app.post('/api/staff', h((req, res) => {
    requireAdmin(db(), req)
    const name = String(req.body?.name || '').trim()
    const username = String(req.body?.username || '').trim().toLowerCase()
    const email = String(req.body?.email || '').trim().toLowerCase()
    const role = String(req.body?.role || 'pro')
    const pin = String(req.body?.pin || '')
    const title = String(req.body?.title || 'Tennis staff').trim()
    if (!name || !username || !email) throw new HttpError(400, 'Name, username, and email are required.', 'invalid')
    if (!['admin', 'pro', 'coach', 'front_desk'].includes(role)) throw new HttpError(400, 'Choose a staff role.', 'invalid')
    if (pin.length < 4) throw new HttpError(400, 'Use a PIN of at least 4 characters.', 'invalid')
    const hashed = hashPin(pin)
    const initials = name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
    let slug: string | null = null
    if (role === 'pro' || role === 'admin') {
      slug = slugify(String(req.body?.slug || name))
      const taken = db().prepare('SELECT 1 FROM users WHERE slug = ?').get(slug)
      if (taken) slug = `${slug}-${Math.floor(Math.random() * 90 + 10)}`
    }
    const id = newId('usr')
    db().prepare(`INSERT INTO users (
      id, name, email, username, pin_hash, pin_salt, role, title, initials, slug, phone, credentials, specialties,
      mono_tone, court_preference, active, sort_order, notify_booking, notify_reminder_24h, notify_reminder_2h, notify_change, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, 1, 50, 'both', 'both', 'push', 'both', ?)`).run(
      id, name, email, username, hashed.hash, hashed.salt, role, title, initials, slug,
      req.body?.phone || null, req.body?.credentials || null, role === 'admin' ? 'gold' : role === 'pro' ? 'pine' : 'navy',
      req.body?.courtPreference || null, new Date().toISOString(),
    )
    if (role === 'pro' || role === 'admin') {
      const lessons = [
        ['60-Min Private', 60, 'One-on-one with your pro', 1],
        ['Semi-Private', 60, 'Two players, shared court', 2],
        ['Playing Lesson', 60, 'Live points & match strategy', 3],
        ['30-Min Tune-Up', 30, 'Quick fix on one part of your game', 4],
      ] as const
      const insert = db().prepare('INSERT INTO lesson_types (id, pro_id, name, duration_min, buffer_min, description, active, sort_order) VALUES (?, ?, ?, ?, 0, ?, 1, ?)')
      for (const lesson of lessons) insert.run(newId('lt'), id, lesson[0], lesson[1], lesson[2], lesson[3])
    }
    const user = db().prepare('SELECT * FROM users WHERE id = ?').get(id) as StaffUser
    res.status(201).json({ user: publicUser(user) })
  }))

  app.patch('/api/staff/:id', h((req, res) => {
    requireAdmin(db(), req)
    const user = db().prepare('SELECT * FROM users WHERE id = ?').get(routeId(req.params.id)) as StaffUser | undefined
    if (!user) throw new HttpError(404, 'Staff member not found.', 'not_found')
    const role = req.body?.role ?? user.role
    if (!['admin', 'pro', 'coach', 'front_desk'].includes(role)) throw new HttpError(400, 'Choose a staff role.', 'invalid')
    const active = req.body?.active == null ? user.active : req.body.active ? 1 : 0
    db().prepare(`UPDATE users SET name = ?, email = ?, title = ?, role = ?, phone = ?, active = ?, court_preference = COALESCE(?, court_preference) WHERE id = ?`).run(
      String(req.body?.name || user.name).trim(),
      String(req.body?.email || user.email).trim().toLowerCase(),
      String(req.body?.title || user.title).trim(),
      role,
      req.body?.phone ?? user.phone,
      active,
      req.body?.courtPreference ?? null,
      user.id,
    )
    if (!active) db().prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
    const fresh = db().prepare('SELECT * FROM users WHERE id = ?').get(user.id) as StaffUser
    res.json({ user: publicUser(fresh) })
  }))

  app.post('/api/staff/:id/reset-pin', h((req, res) => {
    requireAdmin(db(), req)
    const pin = String(req.body?.pin || '')
    if (pin.length < 4) throw new HttpError(400, 'Use a PIN of at least 4 characters.', 'invalid')
    const hashed = hashPin(pin)
    const result = db().prepare('UPDATE users SET pin_hash = ?, pin_salt = ? WHERE id = ?').run(hashed.hash, hashed.salt, routeId(req.params.id))
    if (!result.changes) throw new HttpError(404, 'Staff member not found.', 'not_found')
    db().prepare('DELETE FROM sessions WHERE user_id = ?').run(routeId(req.params.id))
    res.json({ ok: true })
  }))

  app.post('/api/admin/reset-sample', h((req, res) => {
    const admin = requireAdmin(db(), req)
    const username = admin.username
    resetDatabase(db())
    const fresh = db().prepare('SELECT * FROM users WHERE username = ?').get(username) as StaffUser
    const token = createSession(db(), fresh.id)
    setSessionCookie(res, token)
    res.json({ ok: true, token, user: publicUser(fresh) })
  }))

  app.post('/api/push/subscribe', h(async (req, res) => {
    const sub = req.body?.subscription || req.body
    const endpoint = sub?.endpoint as string
    const keys = sub?.keys || {}
    if (!endpoint || !keys.p256dh || !keys.auth) throw new HttpError(400, 'Missing push subscription.', 'invalid')
    const token = req.body?.bookingToken ? readBookingToken(String(req.body.bookingToken)) : null
    const user = token ? null : requireUser(db(), req)
    const booking = token ? getBooking(db(), token.bid) : undefined
    if (token && !booking) throw new HttpError(401, 'That booking link is not valid.', 'unauthorized')
    const id = newId('sub')
    db().prepare(`INSERT INTO push_subscriptions (id, user_id, member_email, booking_id, endpoint, p256dh, auth, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, member_email = excluded.member_email, booking_id = excluded.booking_id, p256dh = excluded.p256dh, auth = excluded.auth`).run(
      id,
      user?.id ?? null,
      booking?.member_email ?? null,
      booking?.id ?? null,
      endpoint,
      keys.p256dh,
      keys.auth,
      new Date().toISOString(),
    )
    if (booking) await notifyMemberSubscribed(db(), booking.id)
    res.json({ ok: true })
  }))

  app.post('/api/push/unsubscribe', h((req, res) => {
    const endpoint = String(req.body?.endpoint || '')
    if (endpoint) db().prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint)
    res.json({ ok: true })
  }))

  app.get('/api/availability', h((req, res) => {
    const user = requireUser(db(), req)
    const proId = String(req.query.proId || user.id)
    if (proId !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own availability.', 'forbidden')
    const pro = db().prepare('SELECT * FROM users WHERE id = ?').get(proId) as StaffUser | undefined
    if (!pro) throw new HttpError(404, 'Pro not found.', 'not_found')
    const weekStart = mondayOf(String(req.query.week || todayISO()))
    const date = String(req.query.date || todayISO())
    const grid = availabilityGrid(db(), proId, date)
    const dots: Record<string, { open: number; locked: number; booked: number }> = {}
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(weekStart, i)
      const cells = availabilityGrid(db(), proId, day).cells
      dots[day] = {
        open: cells.filter((cell) => cell.state === 'open').length,
        locked: cells.filter((cell) => cell.state === 'locked' || cell.state === 'conflict').length,
        booked: cells.filter((cell) => cell.state === 'booked' || cell.state === 'conflict').length,
      }
    }
    const types = db().prepare('SELECT * FROM lesson_types WHERE pro_id = ? ORDER BY sort_order').all(proId)
    res.json({
      pro: publicUser(pro),
      date,
      weekStart,
      weekLabel: formatWeekLabel(weekStart),
      cells: grid.cells,
      openStarts: grid.openStarts,
      dots,
      lessonTypes: types,
      shareUrl: pro.slug ? appUrl(`/book/${pro.slug}`) : null,
      overrides: db().prepare('SELECT * FROM availability_overrides WHERE pro_id = ? AND date >= ? AND date <= ?').all(proId, weekStart, addDays(weekStart, 6)),
    })
  }))

  app.put('/api/availability', h((req, res) => {
    const user = requireUser(db(), req)
    const proId = String(req.body?.proId || user.id)
    if (proId !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own availability.', 'forbidden')
    const hours = (req.body?.hours || []) as { weekday: number; startMin: number; open: boolean }[]
    const scoped = req.body?.weekday
    if (scoped == null) db().prepare('DELETE FROM availability_hours WHERE pro_id = ?').run(proId)
    else db().prepare('DELETE FROM availability_hours WHERE pro_id = ? AND weekday = ?').run(proId, Number(scoped))
    const insert = db().prepare('INSERT INTO availability_hours (pro_id, weekday, start_min, open) VALUES (?, ?, ?, ?)')
    for (const hour of hours) {
      if (!hour.open) continue
      insert.run(proId, hour.weekday, hour.startMin, 1)
    }
    res.json({ ok: true })
  }))

  app.post('/api/availability/copy-week', h((req, res) => {
    const user = requireUser(db(), req)
    const proId = String(req.body?.proId || user.id)
    if (proId !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own availability.', 'forbidden')
    const from = mondayOf(String(req.body?.from || todayISO()))
    const to = mondayOf(String(req.body?.to || addDays(from, 7)))
    const rows = db().prepare('SELECT * FROM availability_overrides WHERE pro_id = ? AND date >= ? AND date <= ?').all(proId, from, addDays(from, 6)) as {
      date: string
      start_min: number
      end_min: number
      kind: string
    }[]
    const delta = Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
    const insert = db().prepare('INSERT INTO availability_overrides (id, pro_id, date, start_min, end_min, kind) VALUES (?, ?, ?, ?, ?, ?)')
    for (const row of rows) insert.run(nid('ov'), proId, addDays(row.date, delta), row.start_min, row.end_min, row.kind)
    res.json({ ok: true, copied: rows.length, weekStart: to })
  }))

  app.post('/api/availability/overrides', h((req, res) => {
    const user = requireUser(db(), req)
    const proId = String(req.body?.proId || user.id)
    if (proId !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own availability.', 'forbidden')
    const id = nid('ov')
    db().prepare('INSERT INTO availability_overrides (id, pro_id, date, start_min, end_min, kind) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      proId,
      String(req.body?.date),
      Number(req.body?.startMin ?? 8 * 60),
      Number(req.body?.endMin ?? 18 * 60),
      req.body?.kind === 'open' ? 'open' : 'blackout',
    )
    res.status(201).json({ id })
  }))

  app.delete('/api/availability/overrides/:id', h((req, res) => {
    const user = requireUser(db(), req)
    const row = db().prepare('SELECT * FROM availability_overrides WHERE id = ?').get(routeId(req.params.id)) as { pro_id: string } | undefined
    if (!row) throw new HttpError(404, 'Override not found.', 'not_found')
    if (row.pro_id !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own availability.', 'forbidden')
    db().prepare('DELETE FROM availability_overrides WHERE id = ?').run(routeId(req.params.id))
    res.json({ ok: true })
  }))

  app.put('/api/lesson-types', h((req, res) => {
    const user = requireUser(db(), req)
    const proId = String(req.body?.proId || user.id)
    if (proId !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own lesson types.', 'forbidden')
    const types = (req.body?.types || []) as { id?: string; name: string; durationMin: number; bufferMin?: number; description?: string; active?: boolean }[]
    db().prepare('DELETE FROM lesson_types WHERE pro_id = ?').run(proId)
    const insert = db().prepare('INSERT INTO lesson_types (id, pro_id, name, duration_min, buffer_min, description, active, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    types.forEach((type, index) => {
      insert.run(type.id || nid('lt'), proId, type.name, type.durationMin, type.bufferMin || 0, type.description || '', type.active === false ? 0 : 1, index + 1)
    })
    res.json({ lessonTypes: db().prepare('SELECT * FROM lesson_types WHERE pro_id = ? ORDER BY sort_order').all(proId) })
  }))

  app.patch('/api/pros/:id/booking-profile', h((req, res) => {
    const user = requireUser(db(), req)
    if (routeId(req.params.id) !== user.id && user.role !== 'admin') throw new HttpError(403, 'You can edit only your own booking profile.', 'forbidden')
    if (req.body?.courtPreference != null) {
      db().prepare('UPDATE users SET court_preference = ? WHERE id = ?').run(String(req.body.courtPreference), routeId(req.params.id))
    }
    if (req.body?.bufferMin != null) {
      db().prepare('UPDATE lesson_types SET buffer_min = ? WHERE pro_id = ?').run(Number(req.body.bufferMin), routeId(req.params.id))
    }
    const fresh = db().prepare('SELECT * FROM users WHERE id = ?').get(routeId(req.params.id)) as StaffUser
    res.json({ user: publicUser(fresh) })
  }))

  app.get('/api/book/pros', h((_req, res) => {
    const pros = db().prepare(`SELECT * FROM users WHERE active = 1 AND slug IS NOT NULL AND role IN ('pro', 'admin') ORDER BY sort_order`).all() as StaffUser[]
    res.json({
      pros: pros.map((pro) => ({
        ...publicPro(pro),
        next: nextSlot(db(), pro.id),
      })),
    })
  }))

  app.get('/api/book/:slug', h((req, res) => {
    const pro = proBySlug(db(), routeId(req.params.slug))
    const types = db().prepare('SELECT id, name, duration_min, buffer_min, description FROM lesson_types WHERE pro_id = ? AND active = 1 ORDER BY sort_order').all(pro.id)
    res.json({ pro: { ...publicPro(pro), next: nextSlot(db(), pro.id) }, lessonTypes: types })
  }))

  app.get('/api/book/:slug/slots', h((req, res) => {
    const pro = proBySlug(db(), routeId(req.params.slug))
    const date = String(req.query.date || todayISO())
    const typeId = String(req.query.lessonTypeId || '')
    const lesson = (typeId
      ? db().prepare('SELECT * FROM lesson_types WHERE id = ? AND pro_id = ?').get(typeId, pro.id)
      : db().prepare('SELECT * FROM lesson_types WHERE pro_id = ? AND active = 1 ORDER BY sort_order LIMIT 1').get(pro.id)) as
      | { id: string; duration_min: number; buffer_min: number }
      | undefined
    if (!lesson) throw new HttpError(404, 'No lesson types are offered.', 'not_found')
    const grid = availabilityGrid(db(), pro.id, date)
    const duration = Number(req.query.duration || lesson.duration_min)
    const slots = openSlotsFor(db(), pro.id, date, duration, lesson.buffer_min)
    const locked = grid.cells.filter((cell) => cell.state === 'locked' || cell.state === 'conflict')
    const names = [...new Set(locked.map((cell) => cell.lockLabel || cell.label))]
    res.json({
      date,
      duration,
      slots: slots.map((startMin) => ({ startMin, label: fmtClockRange(startMin, startMin + 60).split(' – ')[0] })),
      lockedHours: locked.length,
      lockedNames: names,
      lessonTypeId: lesson.id,
    })
  }))

  app.post('/api/book/:slug', h(async (req, res) => {
    const pro = proBySlug(db(), routeId(req.params.slug))
    const lessonTypeId = String(req.body?.lessonTypeId || '')
    const lesson = lessonTypeId
      ? db().prepare('SELECT id FROM lesson_types WHERE id = ? AND pro_id = ?').get(lessonTypeId, pro.id)
      : db().prepare('SELECT id FROM lesson_types WHERE pro_id = ? AND active = 1 ORDER BY sort_order LIMIT 1').get(pro.id)
    if (!lesson) throw new HttpError(400, 'Choose a lesson type.', 'invalid')
    const booking = bookLesson(db(), {
      proId: pro.id,
      lessonTypeId: (lesson as { id: string }).id,
      date: String(req.body?.date),
      startMin: Number(req.body?.startMin),
      memberName: String(req.body?.memberName || ''),
      memberEmail: req.body?.memberEmail,
      memberPhone: req.body?.memberPhone,
      notes: req.body?.notes,
      memberReminders: req.body?.memberReminders !== false,
      notifyBooking: req.body?.notifyBooking,
      notify24h: req.body?.notify24h,
      notify2h: req.body?.notify2h,
      notifyChange: req.body?.notifyChange,
    })
    await notifyBookingCreated(db(), booking.id)
    res.status(201).json(publicBooking(booking, pro.name))
  }))

  app.get('/api/manage/:token', h((req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const pro = db().prepare('SELECT * FROM users WHERE id = ?').get(booking.pro_id) as StaffUser
    const lesson = db().prepare('SELECT name, duration_min FROM lesson_types WHERE id = ?').get(booking.lesson_type_id) as { name: string; duration_min: number }
    const actor = readBookingToken(routeId(req.params.token))?.act
    res.json({ booking: { ...publicBooking(booking, pro.name), lessonName: lesson.name, durationMin: lesson.duration_min, actor }, pro: publicPro(pro) })
  }))

  app.get('/api/manage/:token/slots', h((req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const date = String(req.query.date || booking.date)
    const lesson = db().prepare('SELECT * FROM lesson_types WHERE id = ?').get(booking.lesson_type_id) as { duration_min: number; buffer_min: number }
    const slots = openSlotsFor(db(), booking.pro_id, date, lesson.duration_min, lesson.buffer_min, booking.id)
    res.json({ date, slots: slots.map((startMin) => ({ startMin, label: fmtClockRange(startMin, startMin + lesson.duration_min).split(' – ')[0] })) })
  }))

  app.post('/api/manage/:token/cancel', h(async (req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const actor = readBookingToken(routeId(req.params.token))!.act
    if (booking.status === 'canceled') {
      const pro = db().prepare('SELECT name FROM users WHERE id = ?').get(booking.pro_id) as { name: string }
      res.json(publicBooking(booking, pro.name))
      return
    }
    const canceled = cancelBooking(db(), booking.id)
    await notifyBookingChanged(db(), canceled.id, 'cancel', actor)
    const pro = db().prepare('SELECT name FROM users WHERE id = ?').get(canceled.pro_id) as { name: string }
    res.json(publicBooking(canceled, pro.name))
  }))

  app.post('/api/manage/:token/reschedule', h(async (req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const actor = readBookingToken(routeId(req.params.token))!.act
    const previous = { date: booking.date, startMin: booking.start_min }
    const moved = rescheduleBooking(db(), booking.id, String(req.body?.date), Number(req.body?.startMin))
    await notifyBookingChanged(db(), moved.id, 'reschedule', actor, previous)
    const pro = db().prepare('SELECT name FROM users WHERE id = ?').get(moved.pro_id) as { name: string }
    res.json(publicBooking(moved, pro.name))
  }))

  app.patch('/api/manage/:token/notifications', h((req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const allowed = new Set(['push', 'email', 'both', 'off'])
    const map: Record<string, string> = {
      booking: 'member_notify_booking',
      reminder24h: 'member_notify_24h',
      reminder2h: 'member_notify_2h',
      changes: 'member_notify_change',
    }
    for (const [key, column] of Object.entries(map)) {
      const value = req.body?.[key]
      if (value == null) continue
      if (!allowed.has(value)) throw new HttpError(400, 'Choose push, email, or both.', 'invalid')
      if ((value === 'email' || value === 'both') && !booking.member_email) {
        throw new HttpError(400, 'Add an email to receive email notifications.', 'invalid')
      }
      db().prepare(`UPDATE bookings SET ${column} = ? WHERE id = ?`).run(value, booking.id)
    }
    if (req.body?.reminders != null) {
      db().prepare('UPDATE bookings SET member_reminders = ? WHERE id = ?').run(req.body.reminders ? 1 : 0, booking.id)
    }
    const fresh = getBooking(db(), booking.id) as BookingRow
    replaceReminders(db(), fresh)
    const pro = db().prepare('SELECT name FROM users WHERE id = ?').get(fresh.pro_id) as { name: string }
    res.json(publicBooking(fresh, pro.name))
  }))

  app.get('/api/ics/:token', h((req, res) => {
    const booking = bookingFromToken(db(), routeId(req.params.token))
    const pro = db().prepare('SELECT name FROM users WHERE id = ?').get(booking.pro_id) as { name: string }
    const lesson = db().prepare('SELECT name FROM lesson_types WHERE id = ?').get(booking.lesson_type_id) as { name: string }
    const ics = buildIcs({
      id: booking.id,
      date: booking.date,
      startMin: booking.start_min,
      endMin: booking.end_min,
      summary: `Tennis Lesson with ${pro.name}`,
      location: booking.court,
      description: `${lesson.name} · ${booking.member_name} · Ref ${booking.public_id}`,
    })
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="oceanside-lesson.ics"')
    res.send(ics)
  }))

  app.post('/api/reminders/run', h(async (req, res) => {
    requireAdmin(db(), req)
    const result = await runDueReminders(db(), req.body?.now ? new Date(String(req.body.now)) : new Date())
    res.json(result)
  }))

  app.get('/api/admin/outbox', h((req, res) => {
    requireAdmin(db(), req)
    const rows = db().prepare('SELECT id, created_at, provider, status, kind, to_email, reply_to, subject, booking_id, error FROM email_outbox ORDER BY created_at DESC LIMIT 200').all()
    res.json({ messages: rows })
  }))

  app.get('/api/admin/outbox/:id', h((req, res) => {
    requireAdmin(db(), req)
    const row = db().prepare('SELECT * FROM email_outbox WHERE id = ?').get(routeId(req.params.id))
    if (!row) throw new HttpError(404, 'Email not found.', 'not_found')
    res.json({ message: row })
  }))

  app.get('/api/admin/bookings/:id/notice', h((req, res) => {
    requireAdmin(db(), req)
    const booking = getBooking(db(), routeId(req.params.id))
    if (!booking) throw new HttpError(404, 'Booking not found.', 'not_found')
    const pro = db().prepare('SELECT name, slug FROM users WHERE id = ?').get(booking.pro_id) as { name: string; slug: string }
    const text = `Hi ${booking.member_name}, this is Oceanside Country Club Tennis. Your ${fmtLongDate(booking.date)} lesson with ${pro.name} at ${lessonTimeLabel(booking.date, booking.start_min)} on ${booking.court} needs a new time because of club programming${booking.conflict_reason ? ` (${booking.conflict_reason})` : ''}. Reschedule or cancel here: ${appUrl(`/manage-booking/${booking.member_token}`)}`
    res.json({ text, email: booking.member_email, phone: booking.member_phone, manageUrl: appUrl(`/manage-booking/${booking.member_token}`) })
  }))

  app.post('/api/admin/bookings/:id/release', h(async (req, res) => {
    requireAdmin(db(), req)
    const booking = getBooking(db(), routeId(req.params.id))
    if (!booking) throw new HttpError(404, 'Booking not found.', 'not_found')
    const canceled = cancelBooking(db(), booking.id)
    await notifyBookingChanged(db(), canceled.id, 'cancel', 'pro')
    res.json({ ok: true, status: canceled.status })
  }))

  void bookingToken
  void weekday
  void fmtDayHeading
}

function proBySlug(db: DatabaseSync, slug: string): StaffUser {
  const pro = db.prepare(`SELECT * FROM users WHERE slug = ? AND active = 1`).get(slug) as StaffUser | undefined
  if (!pro) throw new HttpError(404, 'That pro is not on the booking page.', 'not_found')
  return pro
}

function publicPro(pro: StaffUser) {
  const cred = pro.credentials ? `${pro.title} · ${pro.credentials}` : pro.title
  return {
    id: pro.id,
    name: pro.name,
    slug: pro.slug,
    title: cred,
    initials: pro.initials,
    specialties: JSON.parse(pro.specialties || '[]') as string[],
    monoTone: pro.mono_tone,
    courtPreference: pro.court_preference,
  }
}

function publicBooking(booking: BookingRow, proName: string) {
  return {
    id: booking.id,
    reference: booking.public_id,
    proId: booking.pro_id,
    proName,
    date: booking.date,
    dateLabel: fmtLongDate(booking.date),
    dayLabel: fmtDayHeading(booking.date),
    startMin: booking.start_min,
    endMin: booking.end_min,
    timeLabel: fmtClockRange(booking.start_min, booking.end_min),
    clock: lessonTimeLabel(booking.date, booking.start_min),
    court: booking.court,
    memberName: booking.member_name,
    memberEmail: booking.member_email,
    memberPhone: booking.member_phone,
    notes: booking.notes,
    status: booking.status,
    conflictReason: booking.conflict_reason,
    managePath: `/manage-booking/${booking.member_token}`,
    icsPath: `/api/ics/${booking.member_token}`,
    notifications: {
      booking: booking.member_notify_booking,
      reminder24h: booking.member_notify_24h,
      reminder2h: booking.member_notify_2h,
      changes: booking.member_notify_change,
      reminders: Boolean(booking.member_reminders),
    },
  }
}

function bookingFromToken(db: DatabaseSync, token: string): BookingRow {
  const parsed = readBookingToken(token)
  if (!parsed) throw new HttpError(401, 'That booking link is not valid.', 'unauthorized')
  const booking = getBooking(db, parsed.bid)
  if (!booking) throw new HttpError(404, 'Booking not found.', 'not_found')
  const expected = parsed.act === 'member' ? booking.member_token : booking.pro_token
  if (expected !== token) throw new HttpError(401, 'That booking link is not valid.', 'unauthorized')
  return booking
}

function nextSlot(db: DatabaseSync, proId: string): { date: string; startMin: number; label: string } | null {
  const lesson = db.prepare('SELECT duration_min, buffer_min FROM lesson_types WHERE pro_id = ? AND active = 1 ORDER BY sort_order LIMIT 1').get(proId) as
    | { duration_min: number; buffer_min: number }
    | undefined
  if (!lesson) return null
  const start = todayISO()
  for (let i = 0; i < 21; i += 1) {
    const date = addDays(start, i)
    const slots = openSlotsFor(db, proId, date, lesson.duration_min, lesson.buffer_min)
    if (slots.length) {
      const when = i === 0 ? 'Today' : fmtDayHeading(date).split(',')[0]
      return { date, startMin: slots[0], label: `${when} · ${fmtTimeAmPm(slots[0])}` }
    }
  }
  return null
}

type ConflictPreview = {
  bookingId: string
  memberName: string
  proId: string
  proName: string
  date: string
  startMin: number
  endMin: number
  court: string
  publicId: string
  blockId: string
  program: string
}

function previewPublish(db: DatabaseSync, weekStart: string) {
  const rows = weekBlocks(db, weekStart).filter((row) => row.status !== 'cancelled')
  const current = rows.map(viewOf)
  const previous = loadSnapshot(db, weekStart)
  const staff = db.prepare(`SELECT id, role, name FROM users WHERE active = 1`).all() as { id: string; role: Viewer['role']; name: string }[]
  const notifications = staff
    .map((user) => ({ userId: user.id, name: user.name, role: user.role, lines: diffLines(previous, current, user) }))
    .filter((item) => item.lines.length > 0)
  const conflicts: ConflictPreview[] = []
  for (const row of rows) {
    if (!row.locks_lessons) continue
    const hits = conflictsForAssignment(db, JSON.parse(row.assignee_ids) as string[], row.date, row.start_min, row.end_min)
    for (const hit of hits) {
      const booking = getBooking(db, hit.bookingId)
      if (booking?.status === 'conflict_flagged') continue
      conflicts.push({ ...hit, blockId: row.id, program: row.title })
    }
  }
  return { weekStart, weekLabel: formatWeekLabel(weekStart), notifications, staffAffected: notifications.length, conflicts }
}

async function saveBlock(db: DatabaseSync, _admin: StaffUser, id: string | null, body: Record<string, unknown>) {
  const date = String(body.date || '')
  const startMin = Number(body.startMin)
  const endMin = Number(body.endMin)
  const title = String(body.title || '').trim()
  const location = String(body.location || '').trim()
  const kind = String(body.kind || 'program')
  const assigneeIds = (body.assigneeIds as string[]) || []
  if (!date || !title || !location || !assigneeIds.length) throw new HttpError(400, 'Title, time, court, and staff are required.', 'invalid')
  if (!(endMin > startMin)) throw new HttpError(400, 'End time must be after the start.', 'invalid')
  const locks = body.locksLessons == null ? kind === 'program' || kind === 'event' : Boolean(body.locksLessons)
  const conflicts = locks ? conflictsForAssignment(db, assigneeIds, date, startMin, endMin) : []
  const freshConflicts = conflicts.filter((hit) => getBooking(db, hit.bookingId)?.status !== 'conflict_flagged')
  if (freshConflicts.length && !body.acknowledgeConflicts) {
    throw new HttpError(409, 'Club programming overlaps a confirmed lesson.', 'lesson_conflict', { conflicts: freshConflicts })
  }
  const weekStart = mondayOf(date)
  const now = new Date().toISOString()
  const primary = db.prepare('SELECT role FROM users WHERE id = ?').get(assigneeIds[0]) as { role: string } | undefined
  const existing = id ? (db.prepare('SELECT * FROM blocks WHERE id = ?').get(id) as BlockRow | undefined) : undefined
  if (id && !existing) throw new HttpError(404, 'Shift not found.', 'not_found')
  const published = db.prepare('SELECT 1 AS ok FROM publication_snapshots WHERE week_start = ?').get(weekStart)
  let note: string | null = null
  if (published && existing) {
    if (existing.start_min !== startMin) note = `Start moved from ${fmtClockRange(existing.start_min, existing.start_min).split(' – ')[0]} to ${lessonTimeLabel(date, startMin).replace(/ [A-Z]+$/, '')}.`
    else if (existing.location !== location) note = `Moved from ${existing.location} to ${location}.`
    else if (existing.title !== title) note = `Updated to ${title}.`
    else note = existing.change_note
  } else if (published && !existing) note = 'New shift added after publication.'
  const blockId = existing?.id || newId('blk')
  const changed = published ? 1 : existing?.changed || 0
  const version = (existing?.change_version || 0) + (published ? 1 : 0)
  if (existing) {
    db.prepare(`UPDATE blocks SET date=?, week_start=?, start_min=?, end_min=?, title=?, location=?, kind=?, role=?, visibility=?, assignee_ids=?, locks_lessons=?, changed=?, change_note=?, change_version=?, updated_at=? WHERE id=?`).run(
      date, weekStart, startMin, endMin, title, location, kind, primary?.role || 'pro', locks ? 'facility' : 'assigned', JSON.stringify(assigneeIds), locks ? 1 : 0, changed, note, version, now, blockId,
    )
  } else {
    ensureWeek(db, weekStart)
    db.prepare(`INSERT INTO blocks (
      id, week_start, date, start_min, end_min, title, location, kind, role, visibility, assignee_ids,
      status, source, booking_id, locks_lessons, changed, change_note, change_version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'club', NULL, ?, ?, ?, ?, ?, ?)`).run(
      blockId, weekStart, date, startMin, endMin, title, location, kind, primary?.role || 'pro', locks ? 'facility' : 'assigned', JSON.stringify(assigneeIds), locks ? 1 : 0, changed, note, version, now, now,
    )
  }
  touchDraft(db, weekStart)
  if (body.acknowledgeConflicts && freshConflicts.length) {
    flagConflicts(db, freshConflicts, blockId, `Overlaps ${title}`)
    for (const hit of freshConflicts) await notifyConflict(db, hit.bookingId, title)
  }
  releaseClearedConflicts(db, blockId, date, startMin, endMin)
  const row = db.prepare('SELECT * FROM blocks WHERE id = ?').get(blockId) as BlockRow
  return { block: presentBlock(db, row, assigneeIds[0]), conflicts: freshConflicts }
}
