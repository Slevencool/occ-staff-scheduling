import type { DatabaseSync } from 'node:sqlite'
import { bookingToken, hashPin } from './auth.ts'
import type { BlockView } from './logic.ts'
import { addDays } from '../shared/time.ts'

const WEEK = '2026-12-14'
const NOW = '2026-12-17T13:00:00.000Z'

type Person = {
  id: string
  name: string
  email: string
  username: string
  pin: string
  role: 'admin' | 'pro' | 'coach' | 'front_desk'
  title: string
  initials: string
  slug: string | null
  credentials: string | null
  specialties: string[]
  tone: string
  court: string | null
  sort: number
  phone: string
}

const PEOPLE: Person[] = [
  { id: 'usr_dorian', name: 'Dorian Porada', email: 'dorian.porada@oceansidecc.test', username: 'dorian', pin: '2468', role: 'admin', title: 'Director of Tennis', initials: 'DP', slug: 'dorian-porada', credentials: 'USPTA Elite', specialties: ['High performance', 'Playing lessons'], tone: 'gold', court: 'Court 2', sort: 1, phone: '(386) 555-0101' },
  { id: 'usr_camille', name: 'Camille Ortiz', email: 'camille.ortiz@oceansidecc.test', username: 'camille', pin: '1357', role: 'admin', title: 'Tennis Controller', initials: 'CO', slug: null, credentials: null, specialties: [], tone: 'gold', court: null, sort: 2, phone: '(386) 555-0102' },
  { id: 'usr_sofia', name: 'Sofia Laurent', email: 'sofia.laurent@oceansidecc.test', username: 'sofia', pin: '1111', role: 'pro', title: 'Teaching Pro', initials: 'SL', slug: 'sofia-laurent', credentials: 'USPTA', specialties: ['Adult technique', 'Juniors'], tone: 'pine', court: 'Court 5', sort: 3, phone: '(386) 555-0144' },
  { id: 'usr_james', name: 'James Carter', email: 'james.carter@oceansidecc.test', username: 'james', pin: '2222', role: 'pro', title: 'Head Teaching Pro', initials: 'JC', slug: 'james-carter', credentials: 'PTR', specialties: ['Strategy', 'Doubles'], tone: 'navy', court: 'Court 4', sort: 4, phone: '(386) 555-0160' },
  { id: 'usr_marcus', name: 'Marcus Lee', email: 'marcus.lee@oceansidecc.test', username: 'marcus', pin: '3333', role: 'coach', title: 'Junior Coach', initials: 'ML', slug: null, credentials: null, specialties: [], tone: 'navy', court: null, sort: 5, phone: '(386) 555-0172' },
  { id: 'usr_priya', name: 'Priya Shah', email: 'priya.shah@oceansidecc.test', username: 'priya', pin: '4444', role: 'front_desk', title: 'Tennis Front Desk', initials: 'PS', slug: null, credentials: null, specialties: [], tone: 'navy', court: null, sort: 6, phone: '(386) 555-0188' },
  { id: 'usr_ana', name: 'Ana Rivera', email: 'ana.rivera@oceansidecc.test', username: 'ana', pin: '5555', role: 'front_desk', title: 'Tennis Front Desk', initials: 'AR', slug: null, credentials: null, specialties: [], tone: 'navy', court: null, sort: 7, phone: '(386) 555-0190' },
]

const day = (offset: number) => addDays(WEEK, offset)

type BlockSeed = {
  id: string
  date: string
  start: number
  end: number
  title: string
  location: string
  kind: 'program' | 'lesson' | 'desk' | 'event'
  role: string
  assignees: string[]
  locks?: boolean
  visibility?: string
  changed?: boolean
  note?: string
  bookingId?: string
  source?: string
}

function blockRow(b: BlockSeed, when = NOW) {
  const locks = b.locks ?? (b.kind === 'program' || b.kind === 'event')
  const visibility = b.visibility ?? (locks ? 'facility' : 'assigned')
  return {
    id: b.id,
    week_start: WEEK,
    date: b.date,
    start_min: b.start,
    end_min: b.end,
    title: b.title,
    location: b.location,
    kind: b.kind,
    role: b.role,
    visibility,
    assignee_ids: JSON.stringify(b.assignees),
    status: 'scheduled',
    source: b.source ?? 'club',
    booking_id: b.bookingId ?? null,
    locks_lessons: locks ? 1 : 0,
    changed: b.changed ? 1 : 0,
    change_note: b.note ?? null,
    change_version: b.changed ? 1 : 0,
    created_at: when,
    updated_at: when,
  }
}

function toView(row: ReturnType<typeof blockRow>, overrides: Partial<BlockSeed> = {}): BlockView {
  return {
    id: row.id,
    date: row.date,
    startMin: overrides.start ?? row.start_min,
    endMin: overrides.end ?? row.end_min,
    title: overrides.title ?? row.title,
    location: overrides.location ?? row.location,
    kind: row.kind,
    role: row.role,
    visibility: row.visibility,
    status: row.status,
    assigneeIds: JSON.parse(row.assignee_ids) as string[],
    source: row.source,
    locksLessons: Boolean(row.locks_lessons),
  }
}

const LESSON_DEFS = [
  { key: 'private', name: '60-Min Private', duration: 60, buffer: 0, description: 'One-on-one with your pro', sort: 1 },
  { key: 'semi', name: 'Semi-Private', duration: 60, buffer: 0, description: 'Two players, shared court', sort: 2 },
  { key: 'play', name: 'Playing Lesson', duration: 60, buffer: 0, description: 'Live points & match strategy', sort: 3 },
  { key: 'tune', name: '30-Min Tune-Up', duration: 30, buffer: 0, description: 'Quick fix on one part of your game', sort: 4 },
]

export function seedDatabase(db: DatabaseSync): void {
  const insertUser = db.prepare(`INSERT INTO users (
    id, name, email, username, pin_hash, pin_salt, role, title, initials, slug, phone, credentials,
    specialties, mono_tone, court_preference, active, sort_order,
    notify_booking, notify_reminder_24h, notify_reminder_2h, notify_change, created_at
  ) VALUES (
    @id, @name, @email, @username, @pin_hash, @pin_salt, @role, @title, @initials, @slug, @phone, @credentials,
    @specialties, @mono_tone, @court_preference, 1, @sort_order,
    'both', 'both', 'push', 'both', @created_at
  )`)

  for (const person of PEOPLE) {
    const pin = hashPin(person.pin)
    insertUser.run({
      id: person.id,
      name: person.name,
      email: person.email,
      username: person.username,
      pin_hash: pin.hash,
      pin_salt: pin.salt,
      role: person.role,
      title: person.title,
      initials: person.initials,
      slug: person.slug,
      phone: person.phone,
      credentials: person.credentials,
      specialties: JSON.stringify(person.specialties),
      mono_tone: person.tone,
      court_preference: person.court,
      sort_order: person.sort,
      created_at: NOW,
    })
  }

  const insertType = db.prepare(`INSERT INTO lesson_types
    (id, pro_id, name, duration_min, buffer_min, description, active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)`)
  for (const proId of ['usr_sofia', 'usr_james', 'usr_dorian']) {
    for (const lesson of LESSON_DEFS) {
      insertType.run(`${proId}_${lesson.key}`, proId, lesson.name, lesson.duration, lesson.buffer, lesson.description, lesson.sort)
    }
  }

  const mon = day(0)
  const tue = day(1)
  const wed = day(2)
  const thu = day(3)
  const fri = day(4)
  const sat = day(5)

  const seeds: BlockSeed[] = [
    { id: 'blk_drill_mon', date: mon, start: 8 * 60, end: 10 * 60, title: 'Adult Drill', location: 'Courts 1–2', kind: 'program', role: 'pro', assignees: ['usr_sofia'] },
    { id: 'blk_ro_mon', date: mon, start: 15 * 60, end: 17 * 60, title: 'Red/Orange Clinic', location: 'Courts 7–8', kind: 'program', role: 'coach', assignees: ['usr_sofia', 'usr_marcus'], changed: true, note: 'Moved from Courts 3–4 to Courts 7–8.' },
    { id: 'blk_ladies_tue', date: tue, start: 9 * 60, end: 11 * 60, title: 'Ladies 9-Hole League', location: 'Courts 1–4', kind: 'program', role: 'pro', assignees: ['usr_sofia'] },
    { id: 'blk_orange_tue', date: tue, start: 15 * 60 + 30, end: 17 * 60, title: 'Orange Ball Clinic', location: 'Courts 7–8', kind: 'program', role: 'coach', assignees: ['usr_marcus'] },
    { id: 'blk_cardio_wed', date: wed, start: 8 * 60, end: 9 * 60, title: 'Cardio Tennis', location: 'Court 3', kind: 'program', role: 'pro', assignees: ['usr_sofia'] },
    { id: 'blk_green_wed', date: wed, start: 15 * 60, end: 17 * 60, title: 'Green Ball Clinic', location: 'Courts 7–8', kind: 'program', role: 'coach', assignees: ['usr_sofia', 'usr_marcus'] },
    { id: 'blk_drill_thu', date: thu, start: 8 * 60, end: 10 * 60, title: 'Adult Drill', location: 'Courts 1–2', kind: 'program', role: 'pro', assignees: ['usr_sofia'] },
    { id: 'blk_match_thu', date: thu, start: 16 * 60, end: 18 * 60, title: 'Junior Match Play', location: 'Courts 5–8', kind: 'program', role: 'coach', assignees: ['usr_sofia', 'usr_marcus'], changed: true, note: 'Start moved from 3:30 to 4:00 PM.' },
    { id: 'blk_social_fri', date: fri, start: 9 * 60, end: 11 * 60, title: 'Mixed Doubles Social', location: 'Courts 1–4', kind: 'event', role: 'pro', assignees: ['usr_sofia'] },
    { id: 'blk_academy_sat', date: sat, start: 8 * 60, end: 11 * 60, title: 'Junior Academy', location: 'Courts 5–8', kind: 'program', role: 'coach', assignees: ['usr_sofia', 'usr_marcus'] },
    { id: 'blk_aces_fri', date: fri, start: 15 * 60 + 30, end: 17 * 60, title: 'Little Aces (ages 4–6)', location: 'Court 8', kind: 'program', role: 'coach', assignees: ['usr_marcus'] },
    { id: 'blk_james_thu', date: thu, start: 10 * 60, end: 14 * 60, title: 'Lessons, League', location: 'Courts 3–4', kind: 'desk', role: 'pro', assignees: ['usr_james'], locks: false },
    { id: 'blk_james_league', date: thu, start: 16 * 60, end: 17 * 60, title: "Men's League", location: 'Courts 1–2', kind: 'program', role: 'pro', assignees: ['usr_james'] },
    { id: 'blk_james_fri', date: fri, start: 13 * 60, end: 14 * 60, title: 'Clinic', location: 'Court 6', kind: 'program', role: 'pro', assignees: ['usr_james'] },
    { id: 'blk_dorian_mon_office', date: mon, start: 8 * 60, end: 12 * 60, title: 'Director · Office & Courts', location: 'Tennis Office', kind: 'desk', role: 'admin', assignees: ['usr_dorian'], locks: false },
    { id: 'blk_dorian_mon_lead', date: mon, start: 15 * 60, end: 17 * 60, title: 'Red/Orange Clinic (Lead)', location: 'Courts 7–8', kind: 'program', role: 'admin', assignees: ['usr_dorian'] },
    { id: 'blk_dorian_tue', date: tue, start: 9 * 60, end: 11 * 60, title: 'Ladies 9-Hole League', location: 'Courts 1–4', kind: 'program', role: 'admin', assignees: ['usr_dorian'] },
    { id: 'blk_dorian_wed', date: wed, start: 8 * 60, end: 12 * 60, title: 'Director · Office & Courts', location: 'Tennis Office', kind: 'desk', role: 'admin', assignees: ['usr_dorian'], locks: false },
    { id: 'blk_dorian_thu_office', date: thu, start: 8 * 60, end: 12 * 60, title: 'Director · Office & Courts', location: 'Tennis Office', kind: 'desk', role: 'admin', assignees: ['usr_dorian'], locks: false },
    { id: 'blk_dorian_thu_meet', date: thu, start: 13 * 60, end: 14 * 60, title: 'Staff meeting', location: 'Tennis Office', kind: 'program', role: 'admin', assignees: ['usr_dorian'] },
    { id: 'blk_dorian_thu_lead', date: thu, start: 16 * 60, end: 18 * 60, title: 'Junior Match Play (Lead)', location: 'Courts 5–8', kind: 'program', role: 'admin', assignees: ['usr_dorian'] },
    { id: 'blk_dorian_fri', date: fri, start: 9 * 60, end: 11 * 60, title: 'Mixed Doubles Social', location: 'Courts 1–4', kind: 'event', role: 'admin', assignees: ['usr_dorian'] },
  ]

  for (const person of [
    { id: 'usr_ana', days: [mon, tue, thu, fri] },
    { id: 'usr_priya', days: [mon, tue, wed, thu, fri] },
  ]) {
    for (const date of person.days) {
      seeds.push({
        id: `blk_${person.id.slice(4)}_${date}`,
        date,
        start: 7 * 60 + 30,
        end: 15 * 60 + 30,
        title: 'Front Desk · Morning',
        location: 'Tennis Shop',
        kind: 'desk',
        role: 'front_desk',
        assignees: [person.id],
        locks: false,
      })
    }
  }
  seeds.push({
    id: 'blk_ana_wed',
    date: wed,
    start: 11 * 60,
    end: 19 * 60,
    title: 'Front Desk · Closing',
    location: 'Tennis Shop',
    kind: 'desk',
    role: 'front_desk',
    assignees: ['usr_ana'],
    locks: false,
    changed: true,
    note: 'Swapped with Priya — now closing shift.',
  })
  seeds.push({
    id: 'blk_ana_sat',
    date: sat,
    start: 8 * 60,
    end: 14 * 60,
    title: 'Front Desk · Weekend',
    location: 'Tennis Shop',
    kind: 'desk',
    role: 'front_desk',
    assignees: ['usr_ana'],
    locks: false,
  })

  const bookings = [
    { id: 'bk_whitfield', publicId: 'OCC-MON-1000-214', pro: 'usr_sofia', type: 'usr_sofia_private', date: mon, start: 10 * 60, end: 11 * 60, court: 'Court 5', name: 'J. Whitfield', email: 'j.whitfield@members.oceansidecc.test', phone: '(386) 555-0110', notes: 'Forehand depth', block: 'blk_bk_whitfield' },
    { id: 'bk_chen', publicId: 'OCC-TUE-400-318', pro: 'usr_sofia', type: 'usr_sofia_semi', date: tue, start: 16 * 60, end: 17 * 60, court: 'Court 6', name: 'Chen family', email: 'chen.family@members.oceansidecc.test', phone: '(386) 555-0118', notes: 'None', block: 'blk_bk_chen', title: 'Semi-Private · Chen family' },
    { id: 'bk_alvarez', publicId: 'OCC-THU-1100-441', pro: 'usr_sofia', type: 'usr_sofia_private', date: thu, start: 11 * 60, end: 12 * 60, court: 'Court 5', name: 'R. Alvarez', email: 'r.alvarez@members.oceansidecc.test', phone: '(386) 555-0194', notes: 'Serve & return focus', block: 'blk_bk_alvarez' },
    { id: 'bk_greene', publicId: 'OCC-THU-1200-552', pro: 'usr_sofia', type: 'usr_sofia_private', date: thu, start: 12 * 60, end: 13 * 60, court: 'Court 6', name: 'M. Greene', email: 'm.greene@members.oceansidecc.test', phone: '(386) 555-0133', notes: 'None', block: '', schedule: false },
    { id: 'bk_park', publicId: 'OCC-THU-300-663', pro: 'usr_james', type: 'usr_james_private', date: thu, start: 15 * 60, end: 16 * 60, court: 'Court 4', name: 'K. Park', email: 'k.park@members.oceansidecc.test', phone: '(386) 555-0148', notes: 'Doubles patterns', block: 'blk_bk_park' },
  ]

  const insertBooking = db.prepare(`INSERT INTO bookings (
    id, public_id, pro_id, lesson_type_id, date, start_min, end_min, court, member_name, member_email,
    member_phone, notes, status, member_token, pro_token, member_reminders,
    member_notify_booking, member_notify_24h, member_notify_2h, member_notify_change, created_at, updated_at
  ) VALUES (
    @id, @public_id, @pro_id, @lesson_type_id, @date, @start_min, @end_min, @court, @member_name, @member_email,
    @member_phone, @notes, 'confirmed', @member_token, @pro_token, 1,
    'email', 'email', 'email', 'email', @created_at, @updated_at
  )`)

  for (const booking of bookings) {
    insertBooking.run({
      id: booking.id,
      public_id: booking.publicId,
      pro_id: booking.pro,
      lesson_type_id: booking.type,
      date: booking.date,
      start_min: booking.start,
      end_min: booking.end,
      court: booking.court,
      member_name: booking.name,
      member_email: booking.email,
      member_phone: booking.phone,
      notes: booking.notes,
      member_token: bookingToken(booking.id, 'member'),
      pro_token: bookingToken(booking.id, 'pro'),
      created_at: NOW,
      updated_at: NOW,
    })
    if (booking.schedule !== false) {
      seeds.push({
        id: booking.block,
        date: booking.date,
        start: booking.start,
        end: booking.end,
        title: booking.title ?? `Private · ${booking.name}`,
        location: booking.court,
        kind: 'lesson',
        role: 'pro',
        assignees: [booking.pro],
        locks: false,
        source: 'booking',
        bookingId: booking.id,
      })
    }
  }

  const rows = seeds.map((seed) => blockRow(seed))
  const insertBlock = db.prepare(`INSERT INTO blocks (
    id, week_start, date, start_min, end_min, title, location, kind, role, visibility, assignee_ids,
    status, source, booking_id, locks_lessons, changed, change_note, change_version, created_at, updated_at
  ) VALUES (
    @id, @week_start, @date, @start_min, @end_min, @title, @location, @kind, @role, @visibility, @assignee_ids,
    @status, @source, @booking_id, @locks_lessons, @changed, @change_note, @change_version, @created_at, @updated_at
  )`)
  for (const row of rows) insertBlock.run(row)

  const snapshot = rows.map((row) => {
    if (row.id === 'blk_ro_mon') return toView(row, { location: 'Courts 3–4' })
    if (row.id === 'blk_match_thu') return toView(row, { start: 15 * 60 + 30 })
    if (row.id === 'blk_ana_wed') return toView(row, { start: 7 * 60 + 30, end: 15 * 60 + 30, title: 'Front Desk · Morning' })
    return toView(row)
  })

  db.prepare(`INSERT INTO weeks (week_start, status, edit_count, published_at, published_by)
    VALUES (?, 'draft', 3, ?, 'usr_dorian')`).run(WEEK, '2026-12-13T22:00:00.000Z')
  db.prepare(`INSERT INTO publication_snapshots (week_start, snapshot_json, published_at, published_by)
    VALUES (?, ?, ?, 'usr_dorian')`).run(WEEK, JSON.stringify(snapshot), '2026-12-13T22:00:00.000Z')

  const openHours: Record<string, Record<number, number[]>> = {
    usr_sofia: {
      1: [8, 9, 10, 12, 13, 15, 16],
      2: [9, 10, 12, 13, 14, 16],
      3: [8, 10, 11, 13, 15, 16],
      4: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
      5: [9, 10, 12, 13, 14],
      6: [8, 9, 10, 12, 13],
    },
    usr_james: {
      2: [15],
      3: [11],
      4: [10, 11, 14, 15, 16],
      5: [9, 10, 13],
      6: [9],
    },
    usr_dorian: {
      2: [14],
      3: [10],
      4: [13, 14],
      5: [12, 13, 14],
      6: [11],
    },
  }
  const insertHour = db.prepare('INSERT INTO availability_hours (pro_id, weekday, start_min, open) VALUES (?, ?, ?, 1)')
  for (const [proId, days] of Object.entries(openHours)) {
    for (const [dow, hours] of Object.entries(days)) {
      for (const hour of hours) insertHour.run(proId, Number(dow), hour * 60)
    }
  }

  type AlertSeed = {
    id: string
    kind: 'urgent' | 'info'
    category: 'schedule' | 'program'
    title: string
    body: string
    sender: string
    created: string
    target: 'roles' | 'users' | 'all'
    roles?: string[]
    users?: string[]
    acked?: boolean
  }
  const alerts: AlertSeed[] = [
    { id: 'al_match', kind: 'urgent', category: 'schedule', title: 'Junior Match Play moved to 4:00 PM', body: 'Today, Thu Dec 17 — Junior Match Play now starts at 4:00 PM on Courts 5–8 (was 3:30).', sender: 'Dorian Porada · Director', created: '2026-12-17T07:42:00-05:00', target: 'roles', roles: ['pro', 'coach', 'admin'] },
    { id: 'al_red', kind: 'urgent', category: 'program', title: 'Red/Orange Clinic relocated', body: 'Mon Dec 14 clinic moved from Courts 3–4 to Courts 7–8 due to resurfacing.', sender: 'Tennis Controller', created: '2026-12-14T08:10:00-05:00', target: 'roles', roles: ['pro', 'coach', 'admin'] },
    { id: 'al_next', kind: 'info', category: 'schedule', title: 'Week of Dec 21 published', body: 'Your schedule for next week is live. Tap My Week to review.', sender: 'Tennis Controller', created: '2026-12-16T16:05:00-05:00', target: 'all', acked: true },
    { id: 'al_mixer', kind: 'info', category: 'program', title: 'Holiday mixer on Sat Dec 19', body: 'Member Holiday Mixer 5–8 PM. Front desk coverage extended to 8:30 PM.', sender: 'Dorian Porada · Director', created: '2026-12-15T09:20:00-05:00', target: 'all', acked: true },
    { id: 'al_swap', kind: 'urgent', category: 'schedule', title: 'Shift swap · Wed closing', body: 'You are now on the Wednesday closing shift, 11:00 AM–7:00 PM.', sender: 'Tennis Controller', created: '2026-12-15T11:15:00-05:00', target: 'users', users: ['usr_ana'] },
  ]

  const insertAlert = db.prepare(`INSERT INTO alerts (
    id, kind, category, title, body, sender_name, created_at, target_type, target_roles, target_user_ids, week_start, deep_link
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertReceipt = db.prepare('INSERT INTO alert_receipts (alert_id, user_id, delivered_push, acked_at) VALUES (?, ?, 0, ?)')
  const staff = db.prepare('SELECT id, role FROM users WHERE active = 1').all() as { id: string; role: string }[]

  for (const alert of alerts) {
    const created = new Date(alert.created).toISOString()
    insertAlert.run(
      alert.id,
      alert.kind,
      alert.category,
      alert.title,
      alert.body,
      alert.sender,
      created,
      alert.target,
      alert.roles ? JSON.stringify(alert.roles) : null,
      alert.users ? JSON.stringify(alert.users) : null,
      WEEK,
      '/alerts',
    )
    const recipients = staff.filter((user) => {
      if (alert.target === 'all') return true
      if (alert.target === 'roles') return alert.roles?.includes(user.role)
      return alert.users?.includes(user.id)
    })
    for (const user of recipients) {
      insertReceipt.run(alert.id, user.id, alert.acked ? created : null)
    }
  }

  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('sample', '1')
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('seeded_week', WEEK)
}
