import type { DatabaseSync } from 'node:sqlite'
import { newId } from './auth.ts'
import type { BookingRow } from './booking.ts'
import { sendEmail, type EmailKind } from './email/service.ts'
import { wantsChannel } from './http.ts'
import { buildIcs } from './ics.ts'
import { appUrl, sendPush, subscriptionsForMember, subscriptionsForUser, type PushPayload } from './push.ts'
import { dateTimePhrase, fmtClockRange, fmtDayHeading, fmtLongDate, lessonTimeLabel } from '../shared/time.ts'

type Joined = BookingRow & {
  pro_name: string
  pro_email: string
  pro_slug: string
  lesson_name: string
  duration_min: number
  notify_booking: string
  notify_reminder_24h: string
  notify_reminder_2h: string
  notify_change: string
}

function joined(db: DatabaseSync, id: string): Joined | undefined {
  return db
    .prepare(
      `SELECT b.*, u.name AS pro_name, u.email AS pro_email, u.slug AS pro_slug, u.notify_booking, u.notify_reminder_24h,
              u.notify_reminder_2h, u.notify_change, lt.name AS lesson_name, lt.duration_min
       FROM bookings b
       JOIN users u ON u.id = b.pro_id
       JOIN lesson_types lt ON lt.id = b.lesson_type_id
       WHERE b.id = ?`,
    )
    .get(id) as Joined | undefined
}

function notesOf(value: string | null): string {
  const trimmed = value?.trim()
  return trimmed ? trimmed : 'None'
}

function contactOf(booking: Joined): string {
  return booking.member_phone || booking.member_email || 'On file'
}

function icsFor(booking: Joined): string {
  return buildIcs({
    id: booking.id,
    date: booking.date,
    startMin: booking.start_min,
    endMin: booking.end_min,
    summary: `Tennis Lesson with ${booking.pro_name}`,
    location: booking.court,
    description: `${booking.lesson_name} · ${booking.member_name} · Ref ${booking.public_id}`,
  })
}

function baseVars(booking: Joined, actor: 'member' | 'pro'): Record<string, string> {
  const token = actor === 'member' ? booking.member_token : booking.pro_token
  return {
    member_name: booking.member_name,
    member_contact: contactOf(booking),
    pro_name: booking.pro_name,
    recipient_name: actor === 'member' ? booking.member_name : booking.pro_name,
    lesson_type: booking.lesson_name,
    lesson_date: fmtLongDate(booking.date),
    lesson_time: lessonTimeLabel(booking.date, booking.start_min),
    duration: `${booking.duration_min} min`,
    court: booking.court,
    notes: notesOf(booking.notes),
    booking_id: booking.public_id,
    reschedule_url: appUrl(`/manage-booking/${token}`),
    cancel_url: appUrl(`/manage-booking/${token}?intent=cancel`),
    add_to_calendar_url: appUrl(`/api/ics/${token}`),
    schedule_url: appUrl(`/week?date=${booking.date}`),
    book_lesson_url: appUrl(`/book/${booking.pro_slug}`),
    old_date_time: '',
    new_date_time: '',
    reminder_window: '',
    changed_by: '',
  }
}

async function deliver(opts: {
  db: DatabaseSync
  pref: string
  email?: string | null
  kind?: EmailKind
  vars?: Record<string, string>
  replyTo?: string | null
  ics?: string | null
  bookingId?: string
  pushSubs: { id: string; endpoint: string; p256dh: string; auth: string; user_id: string | null; member_email: string | null; booking_id: string | null }[]
  push?: PushPayload
}): Promise<{ emailed: boolean; pushed: number }> {
  const channels = wantsChannel(opts.pref)
  let emailed = false
  if (channels.email && opts.email && opts.kind && opts.vars) {
    await sendEmail(opts.db, {
      kind: opts.kind,
      to: opts.email,
      replyTo: opts.replyTo,
      vars: opts.vars,
      ics: opts.ics,
      bookingId: opts.bookingId,
    })
    emailed = true
  }
  let pushed = 0
  if (channels.push && opts.push) {
    for (const sub of opts.pushSubs) {
      await sendPush(opts.db, sub, opts.push, opts.bookingId)
      pushed += 1
    }
  }
  return { emailed, pushed }
}

function createAlert(
  db: DatabaseSync,
  input: {
    kind: 'urgent' | 'info'
    category: string
    title: string
    body: string
    sender: string
    userIds: string[]
    bookingId?: string
    deepLink: string
    weekStart?: string | null
  },
): string {
  const id = newId('al')
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO alerts (
    id, kind, category, title, body, sender_name, created_at, target_type, target_roles, target_user_ids, week_start, booking_id, deep_link
  ) VALUES (?, ?, ?, ?, ?, ?, ?, 'users', NULL, ?, ?, ?, ?)`).run(
    id,
    input.kind,
    input.category,
    input.title,
    input.body,
    input.sender,
    now,
    JSON.stringify(input.userIds),
    input.weekStart ?? null,
    input.bookingId ?? null,
    input.deepLink,
  )
  const insert = db.prepare('INSERT INTO alert_receipts (alert_id, user_id, delivered_push, acked_at) VALUES (?, ?, 0, NULL)')
  for (const userId of input.userIds) insert.run(id, userId)
  return id
}

export async function notifyBookingCreated(db: DatabaseSync, bookingId: string): Promise<void> {
  const booking = joined(db, bookingId)
  if (!booking) return
  const when = `${fmtDayHeading(booking.date)} · ${fmtClockRange(booking.start_min, booking.end_min)}`
  createAlert(db, {
    kind: 'info',
    category: 'schedule',
    title: `Lesson booked · ${booking.member_name}`,
    body: `${when} · ${booking.court}. ${booking.lesson_name}.`,
    sender: 'Lesson desk',
    userIds: [booking.pro_id],
    bookingId: booking.id,
    deepLink: `/week?date=${booking.date}`,
  })
  const memberVars = baseVars(booking, 'member')
  const proVars = baseVars(booking, 'pro')
  await deliver({
    db,
    pref: booking.notify_booking,
    email: booking.pro_email,
    kind: 'booking-confirmation-pro',
    vars: proVars,
    replyTo: booking.pro_email,
    ics: icsFor(booking),
    bookingId: booking.id,
    pushSubs: subscriptionsForUser(db, booking.pro_id),
    push: {
      title: `New lesson · ${booking.member_name}`,
      body: `${when} · ${booking.court}`,
      url: appUrl(`/week?date=${booking.date}`),
      tag: `booking-${booking.id}`,
    },
  })
  await deliver({
    db,
    pref: booking.member_notify_booking,
    email: booking.member_email,
    kind: 'booking-confirmation-member',
    vars: memberVars,
    replyTo: booking.pro_email,
    ics: icsFor(booking),
    bookingId: booking.id,
    pushSubs: subscriptionsForMember(db, booking.member_email, booking.id),
    push: {
      title: 'Lesson confirmed',
      body: `${when} with ${booking.pro_name}`,
      url: appUrl(`/manage-booking/${booking.member_token}`),
      tag: `booking-${booking.id}`,
    },
  })
}

export async function notifyMemberSubscribed(db: DatabaseSync, bookingId: string): Promise<void> {
  const booking = joined(db, bookingId)
  if (!booking || !wantsChannel(booking.member_notify_booking).push) return
  const already = db
    .prepare(`SELECT 1 AS ok FROM push_log WHERE booking_id = ? AND title = 'Lesson confirmed'`)
    .get(booking.id) as { ok: number } | undefined
  if (already) return
  const when = `${fmtDayHeading(booking.date)} · ${fmtClockRange(booking.start_min, booking.end_min)}`
  const subs = subscriptionsForMember(db, booking.member_email, booking.id)
  for (const sub of subs) {
    await sendPush(
      db,
      sub,
      {
        title: 'Lesson confirmed',
        body: `${when} with ${booking.pro_name}`,
        url: appUrl(`/manage-booking/${booking.member_token}`),
        tag: `booking-${booking.id}`,
      },
      booking.id,
    )
  }
}

export async function notifyBookingChanged(
  db: DatabaseSync,
  bookingId: string,
  kind: 'reschedule' | 'cancel',
  actor: 'member' | 'pro',
  previous?: { date: string; startMin: number },
): Promise<void> {
  const booking = joined(db, bookingId)
  if (!booking) return
  const actorName = actor === 'member' ? booking.member_name : booking.pro_name
  const memberVars = baseVars(booking, 'member')
  const proVars = baseVars(booking, 'pro')
  for (const vars of [memberVars, proVars]) vars.changed_by = actorName
  if (kind === 'reschedule' && previous) {
    const oldPhrase = dateTimePhrase(previous.date, previous.startMin)
    const nextPhrase = dateTimePhrase(booking.date, booking.start_min)
    memberVars.old_date_time = oldPhrase
    memberVars.new_date_time = nextPhrase
    proVars.old_date_time = oldPhrase
    proVars.new_date_time = nextPhrase
  }
  const title = kind === 'cancel' ? 'Lesson cancelled' : 'Lesson rescheduled'
  const body =
    kind === 'cancel'
      ? `${fmtDayHeading(booking.date)} · ${lessonTimeLabel(booking.date, booking.start_min)}`
      : `Now ${dateTimePhrase(booking.date, booking.start_min)}`
  createAlert(db, {
    kind: kind === 'cancel' ? 'urgent' : 'info',
    category: 'schedule',
    title: `${title} · ${booking.member_name}`,
    body: `${body}. Changed by ${actorName}.`,
    sender: actorName,
    userIds: [booking.pro_id],
    bookingId: booking.id,
    deepLink: kind === 'cancel' ? '/alerts' : `/week?date=${booking.date}`,
  })
  const emailKind: EmailKind = kind === 'cancel' ? 'cancellation-confirmation' : 'reschedule-confirmation'
  await deliver({
    db,
    pref: booking.notify_change,
    email: booking.pro_email,
    kind: emailKind,
    vars: proVars,
    replyTo: booking.member_email,
    ics: kind === 'reschedule' ? icsFor(booking) : null,
    bookingId: booking.id,
    pushSubs: subscriptionsForUser(db, booking.pro_id),
    push: {
      title,
      body,
      url: appUrl(`/week?date=${booking.date}`),
      tag: `${kind}-${booking.id}`,
    },
  })
  await deliver({
    db,
    pref: booking.member_notify_change,
    email: booking.member_email,
    kind: emailKind,
    vars: memberVars,
    replyTo: booking.pro_email,
    ics: kind === 'reschedule' ? icsFor(booking) : null,
    bookingId: booking.id,
    pushSubs: subscriptionsForMember(db, booking.member_email, booking.id),
    push: {
      title,
      body,
      url: appUrl(`/manage-booking/${booking.member_token}`),
      tag: `${kind}-${booking.id}-member`,
    },
  })
}

export async function notifyConflict(db: DatabaseSync, bookingId: string, program: string): Promise<void> {
  const booking = joined(db, bookingId)
  if (!booking) return
  const body = `${fmtDayHeading(booking.date)} ${lessonTimeLabel(booking.date, booking.start_min)} with ${booking.member_name} overlaps ${program}. The lesson is still booked until you reschedule or release it.`
  const alertId = createAlert(db, {
    kind: 'urgent',
    category: 'program',
    title: `Programming overlap · ${booking.member_name}`,
    body,
    sender: 'Tennis Controller',
    userIds: [booking.pro_id],
    bookingId: booking.id,
    deepLink: `/week?date=${booking.date}`,
  })
  const subs = subscriptionsForUser(db, booking.pro_id)
  for (const sub of subs) {
    await sendPush(
      db,
      sub,
      {
        title: 'Urgent · Programming overlap',
        body,
        url: appUrl(`/week?date=${booking.date}`),
        tag: `conflict-${booking.id}`,
      },
      booking.id,
    )
  }
  if (subs.length) db.prepare('UPDATE alert_receipts SET delivered_push = 1 WHERE alert_id = ?').run(alertId)
}

export async function notifyScheduleDiff(
  db: DatabaseSync,
  userId: string,
  lines: string[],
  weekStart: string,
): Promise<void> {
  const body = lines.slice(0, 4).join(' ')
  const id = createAlert(db, {
    kind: 'info',
    category: 'schedule',
    title: 'Your week was updated',
    body,
    sender: 'Tennis Controller',
    userIds: [userId],
    deepLink: `/week?date=${weekStart}`,
    weekStart,
  })
  const subs = subscriptionsForUser(db, userId)
  for (const sub of subs) {
    await sendPush(db, sub, {
      title: 'Schedule update',
      body,
      url: appUrl(`/alerts?id=${id}`),
      tag: `week-${weekStart}-${userId}`,
    })
  }
  if (subs.length) db.prepare('UPDATE alert_receipts SET delivered_push = 1 WHERE alert_id = ? AND user_id = ?').run(id, userId)
}

export async function pushAlertToUsers(db: DatabaseSync, alertId: string): Promise<number> {
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(alertId) as
    | { id: string; title: string; body: string; kind: string; deep_link: string }
    | undefined
  if (!alert) return 0
  const receipts = db.prepare('SELECT user_id FROM alert_receipts WHERE alert_id = ?').all(alertId) as { user_id: string }[]
  let devices = 0
  for (const receipt of receipts) {
    const subs = subscriptionsForUser(db, receipt.user_id)
    const title = alert.kind === 'urgent' ? `Urgent · ${alert.title}` : alert.title
    for (const sub of subs) {
      await sendPush(db, sub, { title, body: alert.body, url: appUrl(alert.deep_link || '/alerts'), tag: alert.id })
      devices += 1
    }
    if (subs.length) db.prepare('UPDATE alert_receipts SET delivered_push = 1 WHERE alert_id = ? AND user_id = ?').run(alertId, receipt.user_id)
  }
  return devices
}

export async function sendReminder(db: DatabaseSync, reminderId: string): Promise<{ delivered: boolean }> {
  const reminder = db.prepare('SELECT * FROM lesson_reminders WHERE id = ?').get(reminderId) as
    | { id: string; booking_id: string; reminder_type: string; recipient: string }
    | undefined
  if (!reminder) return { delivered: false }
  const booking = joined(db, reminder.booking_id)
  if (!booking) return { delivered: false }
  const window = reminder.reminder_type === '24h' ? 'Tomorrow' : 'In 2 Hours'
  const actor = reminder.recipient === 'member' ? 'member' : 'pro'
  const vars = baseVars(booking, actor)
  vars.reminder_window = window
  const pref =
    reminder.recipient === 'member'
      ? reminder.reminder_type === '24h'
        ? booking.member_notify_24h
        : booking.member_notify_2h
      : reminder.reminder_type === '24h'
        ? booking.notify_reminder_24h
        : booking.notify_reminder_2h
  const kind: EmailKind = reminder.recipient === 'member' ? 'lesson-reminder-member' : 'lesson-reminder-pro'
  const push: PushPayload = {
    title: `Reminder · ${window}`,
    body:
      reminder.reminder_type === '24h'
        ? `Lesson tomorrow at ${lessonTimeLabel(booking.date, booking.start_min)} · ${booking.court}`
        : `Lesson in 2 hours · ${lessonTimeLabel(booking.date, booking.start_min)}`,
    url:
      reminder.recipient === 'member'
        ? appUrl(`/manage-booking/${booking.member_token}`)
        : appUrl(`/week?date=${booking.date}`),
    tag: `rem-${reminder.id}`,
  }
  const result = await deliver({
    db,
    pref,
    email: reminder.recipient === 'member' ? booking.member_email : booking.pro_email,
    kind,
    vars,
    replyTo: booking.pro_email,
    ics: icsFor(booking),
    bookingId: booking.id,
    pushSubs:
      reminder.recipient === 'member'
        ? subscriptionsForMember(db, booking.member_email, booking.id)
        : subscriptionsForUser(db, booking.pro_id),
    push,
  })
  return { delivered: result.emailed || result.pushed > 0 }
}
