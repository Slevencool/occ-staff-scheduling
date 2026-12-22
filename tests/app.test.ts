import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Express } from 'express'
import { zonedToUtc } from '../shared/time.ts'

const dir = mkdtempSync(path.join(tmpdir(), 'occ-app-'))
const secret = 'oceanside-test-session-secret'
process.env.DATABASE_PATH = path.join(dir, 'test.db')
process.env.DATA_DIR = dir
process.env.EMAIL_PROVIDER = 'dev'
process.env.PUSH_MODE = 'log'
process.env.SESSION_SECRET = secret
process.env.APP_URL = 'http://127.0.0.1:8787'
process.env.VAPID_SUBJECT = 'mailto:tennis@oceansidecountryclub.com'

type Json = Record<string, any>
let base = ''
let closeServer: () => Promise<void>

async function call(pathname: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(base + pathname, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as Json
  return { status: res.status, data }
}

async function login(username: string, pin: string) {
  const res = await call('/api/auth/login', { method: 'POST', body: { username, pin } })
  expect(res.status).toBe(200)
  return res.data.token as string
}

beforeAll(async () => {
  const { createApp } = await import('../server/app.ts')
  const app = createApp() as Express
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  base = `http://127.0.0.1:${address.port}`
  closeServer = () => new Promise((resolve) => server.close(() => resolve()))
})

afterAll(async () => {
  await closeServer()
})

describe('roles, publish, and acknowledgements', () => {
  it('shows each person only the schedule they are allowed to see', async () => {
    const sofia = await login('sofia', '1111')
    const week = await call('/api/schedule?week=2026-12-14', { token: sofia })
    expect(week.status).toBe(200)
    const titles = week.data.blocks.map((block: Json) => block.title)
    expect(titles).toContain('Adult Drill')
    expect(titles).toContain('Private · R. Alvarez')
    expect(titles).not.toContain('Private · K. Park')
    expect(titles).not.toContain('Front Desk · Morning')
    const thu = week.data.blocks.filter((block: Json) => block.date === '2026-12-17')
    expect(thu.map((block: Json) => block.title)).toEqual(['Adult Drill', 'Private · R. Alvarez', 'Junior Match Play'])
    expect(week.data.hours).toBe('21h')
    expect(week.data.updated).toBe(2)
    expect(week.data.daysOn).toBe(6)

    const priya = await login('priya', '4444')
    const mine = await call('/api/schedule?week=2026-12-14', { token: priya })
    expect(mine.data.blocks.every((block: Json) => block.kind === 'desk')).toBe(true)
    const court = await call('/api/schedule?week=2026-12-14&scope=court', { token: priya })
    const courtTitles = court.data.blocks.map((block: Json) => block.title)
    expect(courtTitles).toContain('Adult Drill')
    expect(courtTitles).not.toContain('Private · R. Alvarez')
    expect((await call('/api/schedule?week=2026-12-14&scope=court', { token: sofia })).status).toBe(403)

    const marcus = await login('marcus', '3333')
    const coach = await call('/api/schedule?week=2026-12-14', { token: marcus })
    const coachThu = coach.data.blocks.filter((block: Json) => block.date === '2026-12-17').map((block: Json) => block.title)
    expect(coachThu).toContain('Junior Match Play')
    expect(coachThu).not.toContain('Adult Drill')
    expect(coachThu).not.toContain('Private · R. Alvarez')
  })

  it('lets only an admin publish or send an alert, and counts acknowledgements', async () => {
    const sofia = await login('sofia', '1111')
    expect((await call('/api/schedule/publish', { method: 'POST', token: sofia, body: { week: '2026-12-14' } })).status).toBe(403)
    expect((await call('/api/alerts', { method: 'POST', token: sofia, body: { title: 'Nope', body: 'No' } })).status).toBe(403)

    const before = await call('/api/alerts', { token: sofia })
    const match = before.data.alerts.find((alert: Json) => alert.id === 'al_match')
    expect(match.acked).toBe(false)
    expect(before.data.unread).toBe(2)
    const acked = await call('/api/alerts/al_match/ack', { method: 'POST', token: sofia })
    expect(acked.data.alert.acked).toBe(true)

    const dorian = await login('dorian', '2468')
    const adminAlerts = await call('/api/alerts', { token: dorian })
    const adminMatch = adminAlerts.data.alerts.find((alert: Json) => alert.id === 'al_match')
    expect(adminMatch.ackCount).toBe(1)
    expect(adminMatch.targetCount).toBe(5)
    expect(adminAlerts.data.alerts.find((alert: Json) => alert.id === 'al_swap').ackCount).toBe(0)

    const preview = await call('/api/schedule/publish/preview', { method: 'POST', token: dorian, body: { week: '2026-12-14' } })
    const names = preview.data.notifications.map((item: Json) => item.name).sort()
    expect(names).toEqual(['Ana Rivera', 'Marcus Lee', 'Sofia Laurent'])
    const sofiaLines = preview.data.notifications.find((item: Json) => item.name === 'Sofia Laurent').lines.join(' ')
    expect(sofiaLines).toContain('Thu 3:30 PM Junior Match Play moved to 4:00 PM')
    expect(sofiaLines).toContain('moved to Courts 7–8')
  })

  it('offers only open hours and flags a lesson under new programming', async () => {
    const slots = await call('/api/book/sofia-laurent/slots?date=2026-12-17')
    expect(slots.data.slots.map((slot: Json) => slot.label)).toEqual(['10:00', '1:00', '2:00', '3:00'])
    expect(slots.data.lockedHours).toBe(4)
    expect(slots.data.lockedNames).toEqual(expect.arrayContaining(['Adult Drill', 'Junior Match Play']))

    const dorian = await login('dorian', '2468')
    const admin = await call('/api/admin/week?week=2026-12-14&date=2026-12-17', { token: dorian })
    const sofia = admin.data.staff.find((person: Json) => person.username === 'sofia')
    expect(sofia.summary).toContain('Adult Drill')
    const blocked = await call('/api/schedule/blocks', {
      method: 'POST',
      token: dorian,
      body: {
        date: '2026-12-17',
        startMin: 11 * 60,
        endMin: 12 * 60,
        title: 'Court hold',
        location: 'Court 5',
        kind: 'program',
        assigneeIds: [sofia.id],
      },
    })
    expect(blocked.status).toBe(409)
    expect(blocked.data.code).toBe('lesson_conflict')
    expect(blocked.data.conflicts[0].memberName).toBe('R. Alvarez')
    const saved = await call('/api/schedule/blocks', {
      method: 'POST',
      token: dorian,
      body: {
        date: '2026-12-17',
        startMin: 11 * 60,
        endMin: 12 * 60,
        title: 'Court hold',
        location: 'Court 5',
        kind: 'program',
        assigneeIds: [sofia.id],
        acknowledgeConflicts: true,
      },
    })
    expect(saved.status).toBe(201)
    const published = await call('/api/schedule/publish', {
      method: 'POST',
      token: dorian,
      body: { week: '2026-12-14', acknowledgeConflicts: true },
    })
    expect(published.status).toBe(200)
    expect(published.data.notified).toBeGreaterThanOrEqual(3)
    const again = await call('/api/book/sofia-laurent/slots?date=2026-12-17')
    expect(again.data.slots.map((slot: Json) => slot.label)).not.toContain('11:00')
  })
})

describe('booking, mail, reminders, and push preferences', () => {
  it('rejects a second booking of the same slot', async () => {
    const slots = await call('/api/book/sofia-laurent/slots?date=2026-12-21')
    const input = {
      proId: 'usr_sofia',
      lessonTypeId: slots.data.lessonTypeId,
      date: '2026-12-21',
      startMin: 9 * 60,
      memberName: 'Race Member',
      memberEmail: 'race@example.com',
    }
    const run = () =>
      new Promise<Json>((resolve, reject) => {
        const worker = new Worker(fileURLToPath(new URL('./book-worker.ts', import.meta.url)), {
          workerData: { databasePath: process.env.DATABASE_PATH, dataDir: dir, secret, input },
          execArgv: ['--experimental-strip-types'],
        })
        worker.once('message', resolve)
        worker.once('error', reject)
      })
    const results = await Promise.all([run(), run()])
    const codes = results.map((result) => (result.ok ? 'ok' : result.code)).sort()
    expect(codes).toEqual(['ok', 'slot_taken'])
  })

  it('emails both parties, escapes HTML, and fires reminders once', async () => {
    const sofia = await login('sofia', '1111')
    await call('/api/push/subscribe', {
      method: 'POST',
      token: sofia,
      body: { subscription: { endpoint: 'https://push.test/sofia', keys: { p256dh: 'key', auth: 'auth' } } },
    })
    const slots = await call('/api/book/sofia-laurent/slots?date=2026-12-21')
    const booked = await call('/api/book/sofia-laurent', {
      method: 'POST',
      body: {
        date: '2026-12-21',
        startMin: 12 * 60,
        lessonTypeId: slots.data.lessonTypeId,
        memberName: `Ann <b>O'Hara</b> & Co`,
        memberEmail: 'ann@example.com',
        notes: 'Focus <serve>',
        notifyBooking: 'both',
        notify24h: 'both',
        notify2h: 'both',
        notifyChange: 'both',
      },
    })
    expect(booked.status).toBe(201)
    expect(booked.data.reference).toMatch(/^OCC-MON-1200-/)
    const looked = await call(`/api/manage/${booked.data.managePath.split('/').pop()}`)
    expect(looked.status).toBe(200)
    expect(looked.data.booking.status).toBe('confirmed')
    const lookedAgain = await call(`/api/manage/${booked.data.managePath.split('/').pop()}`)
    expect(lookedAgain.data.booking.status).toBe('confirmed')

    const dorian = await login('dorian', '2468')
    const outbox = await call('/api/admin/outbox', { token: dorian })
    const mine = outbox.data.messages.filter((message: Json) => message.booking_id === booked.data.id)
    const kinds = mine.map((message: Json) => message.kind).sort()
    expect(kinds).toEqual(['booking-confirmation-member', 'booking-confirmation-pro'])
    const memberMail = await call(`/api/admin/outbox/${mine.find((message: Json) => message.kind === 'booking-confirmation-member').id}`, { token: dorian })
    expect(memberMail.data.message.html).toContain('Ann &lt;b&gt;O&#39;Hara&lt;/b&gt; &amp; Co')
    expect(memberMail.data.message.html).not.toContain('<b>O')
    expect(memberMail.data.message.html).toContain('/manage-booking/')
    expect(memberMail.data.message.ics).toContain('BEGIN:VCALENDAR')
    expect(memberMail.data.message.subject).toContain('Sofia Laurent')
    const proMail = await call(`/api/admin/outbox/${mine.find((message: Json) => message.kind === 'booking-confirmation-pro').id}`, { token: dorian })
    expect(proMail.data.message.subject).toContain(`Ann <b>O'Hara</b> & Co`)
    expect(proMail.data.message.html).toContain('/week?date=2026-12-21')
    expect(proMail.data.message.reply_to).toBe('sofia.laurent@oceansidecc.test')

    const pushes = await pushesFor(booked.data.id)
    expect(pushes.some((row) => String(row.url).includes('/week?date=2026-12-21'))).toBe(true)

    const at24 = new Date(zonedToUtc('2026-12-21', 12 * 60).getTime() - 24 * 60 * 60 * 1000 + 60 * 1000)
    const first = await call('/api/reminders/run', { method: 'POST', token: dorian, body: { now: at24.toISOString() } })
    expect(first.data.sent).toBeGreaterThanOrEqual(2)
    const second = await call('/api/reminders/run', { method: 'POST', token: dorian, body: { now: at24.toISOString() } })
    expect(second.data.sent).toBe(0)
    const at2 = new Date(zonedToUtc('2026-12-21', 12 * 60).getTime() - 2 * 60 * 60 * 1000 + 60 * 1000)
    const third = await call('/api/reminders/run', { method: 'POST', token: dorian, body: { now: at2.toISOString() } })
    expect(third.data.sent).toBeGreaterThanOrEqual(2)
    const reminderMail = (await call('/api/admin/outbox', { token: dorian })).data.messages.filter(
      (message: Json) => message.booking_id === booked.data.id && String(message.kind).includes('reminder'),
    )
    expect(reminderMail.length).toBe(3)
    const reminderPush = (await pushesFor(booked.data.id)).filter((row) => String(row.title).startsWith('Reminder'))
    expect(reminderPush.length).toBeGreaterThan(0)
    expect(String(reminderPush[0].url)).toMatch(/\/(week\?date=|manage-booking\/)/)
  })

  it('follows push, email, or both for booking, reschedule, and cancel', async () => {
    const sofia = await login('sofia', '1111')
    const slots = await call('/api/book/sofia-laurent/slots?date=2026-12-22')
    const typeId = slots.data.lessonTypeId as string

    await call('/api/me/notifications', { method: 'PATCH', token: sofia, body: { booking: 'email', changes: 'email' } })
    const emailed = await book('2026-12-22', 9 * 60, typeId, 'Email Only', 'email-only@example.com', 'email')
    expect(emailed.status).toBe(201)
    expect((await pushesFor(emailed.data.id)).some((row) => String(row.title).includes('New lesson'))).toBe(false)
    expect(await proMailCount(emailed.data.id)).toBe(1)

    await call('/api/me/notifications', { method: 'PATCH', token: sofia, body: { booking: 'push', changes: 'push' } })
    const pushed = await book('2026-12-22', 12 * 60, typeId, 'Push Only', 'push-only@example.com', 'email')
    expect((await pushesFor(pushed.data.id)).some((row) => String(row.url).includes('/week?date=2026-12-22'))).toBe(true)
    expect(await proMailCount(pushed.data.id)).toBe(0)

    await call('/api/me/notifications', { method: 'PATCH', token: sofia, body: { booking: 'both', changes: 'both' } })
    const both = await book('2026-12-22', 13 * 60, typeId, 'Both Ways', 'both@example.com', 'both')
    expect(await proMailCount(both.data.id)).toBe(1)
    const token = both.data.managePath.split('/').pop()
    const sub = await call('/api/push/subscribe', {
      method: 'POST',
      body: {
        bookingToken: token,
        subscription: { endpoint: 'https://push.test/member-both', keys: { p256dh: 'key', auth: 'auth' } },
      },
    })
    expect(sub.status).toBe(200)
    const memberPush = (await pushesFor(both.data.id)).find((row) => row.title === 'Lesson confirmed')
    expect(String(memberPush?.url)).toContain(`/manage-booking/${token}`)

    const cancelTarget = await book('2026-12-22', 14 * 60, typeId, 'Cancel Me', 'cancel@example.com', 'both')
    const cancelToken = cancelTarget.data.managePath.split('/').pop()
    const canceled = await call(`/api/manage/${cancelToken}/cancel`, { method: 'POST' })
    expect(canceled.data.status).toBe('canceled')
    const reopened = await call('/api/book/sofia-laurent/slots?date=2026-12-22')
    expect(reopened.data.slots.map((slot: Json) => slot.startMin)).toContain(14 * 60)
    const dorian = await login('dorian', '2468')
    const beforeReminders = (await call('/api/admin/outbox', { token: dorian })).data.messages.filter(
      (message: Json) => message.booking_id === cancelTarget.data.id && String(message.kind).includes('reminder'),
    )
    const late = new Date(zonedToUtc('2026-12-22', 14 * 60).getTime() - 30 * 60 * 1000)
    await call('/api/reminders/run', { method: 'POST', token: dorian, body: { now: late.toISOString() } })
    const afterReminders = (await call('/api/admin/outbox', { token: dorian })).data.messages.filter(
      (message: Json) => message.booking_id === cancelTarget.data.id && String(message.kind).includes('reminder'),
    )
    expect(afterReminders.length).toBe(beforeReminders.length)
    expect((await pushesFor(cancelTarget.data.id)).some((row) => String(row.title).includes('cancelled'))).toBe(true)

    const move = await book('2026-12-23', 10 * 60, typeId, 'Move Me', 'move@example.com', 'both')
    const moveToken = move.data.managePath.split('/').pop()
    await call('/api/push/subscribe', {
      method: 'POST',
      body: {
        bookingToken: moveToken,
        subscription: { endpoint: 'https://push.test/member-move', keys: { p256dh: 'key', auth: 'auth' } },
      },
    })
    const moved = await call(`/api/manage/${moveToken}/reschedule`, {
      method: 'POST',
      body: { date: '2026-12-23', startMin: 11 * 60 },
    })
    expect(moved.status).toBe(200)
    expect(moved.data.startMin).toBe(11 * 60)
    const clash = await call(`/api/manage/${moveToken}/reschedule`, {
      method: 'POST',
      body: { date: '2026-12-22', startMin: 13 * 60 },
    })
    expect(clash.status).toBe(409)
    const open = await call('/api/book/sofia-laurent/slots?date=2026-12-23')
    expect(open.data.slots.map((slot: Json) => slot.startMin)).toContain(10 * 60)
    expect(open.data.slots.map((slot: Json) => slot.startMin)).not.toContain(11 * 60)
    expect((await pushesFor(move.data.id)).some((row) => String(row.url).includes('/manage-booking/'))).toBe(true)
    expect((await pushesFor(move.data.id)).some((row) => String(row.url).includes('/week?date=2026-12-23'))).toBe(true)
  })
})

async function book(date: string, startMin: number, lessonTypeId: string, name: string, email: string, notify: string) {
  return call('/api/book/sofia-laurent', {
    method: 'POST',
    body: {
      date,
      startMin,
      lessonTypeId,
      memberName: name,
      memberEmail: email,
      notifyBooking: notify,
      notify24h: notify,
      notify2h: notify,
      notifyChange: notify,
    },
  })
}

async function proMailCount(bookingId: string) {
  const dorian = await login('dorian', '2468')
  const outbox = await call('/api/admin/outbox', { token: dorian })
  return outbox.data.messages.filter((message: Json) => message.booking_id === bookingId && message.kind === 'booking-confirmation-pro').length
}

async function pushesFor(bookingId: string): Promise<Json[]> {
  const { getDb } = await import('../server/db.ts')
  return getDb().prepare('SELECT title, url, status FROM push_log WHERE booking_id = ?').all(bookingId) as Json[]
}
