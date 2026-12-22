import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { seedDatabase } from './seed.ts'

const pool = new Map<string, DatabaseSync>()

export function databasePath(): string {
  return process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'oceanside.db')
}

export function dataDir(): string {
  return process.env.DATA_DIR || path.dirname(databasePath())
}

export function openDatabase(file = databasePath()): DatabaseSync {
  const existing = pool.get(file)
  if (existing) return existing
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 4000')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db)
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }
  if (count.c === 0) seedDatabase(db)
  pool.set(file, db)
  return db
}

export function getDb(): DatabaseSync {
  return openDatabase()
}

export function resetDatabase(db = getDb()): void {
  const tables = [
    'lesson_reminders',
    'email_outbox',
    'push_log',
    'push_subscriptions',
    'alert_receipts',
    'alerts',
    'block_acks',
    'blocks',
    'publication_snapshots',
    'weeks',
    'availability_overrides',
    'availability_hours',
    'lesson_types',
    'bookings',
    'sessions',
    'users',
    'meta',
  ]
  db.exec('BEGIN')
  try {
    for (const table of tables) db.exec(`DELETE FROM ${table}`)
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* already closed */
    }
    throw error
  }
  seedDatabase(db)
}

function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      pin_hash TEXT NOT NULL,
      pin_salt TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL,
      initials TEXT NOT NULL,
      slug TEXT UNIQUE,
      phone TEXT,
      credentials TEXT,
      specialties TEXT NOT NULL DEFAULT '[]',
      mono_tone TEXT NOT NULL DEFAULT 'pine',
      court_preference TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      notify_booking TEXT NOT NULL DEFAULT 'both',
      notify_reminder_24h TEXT NOT NULL DEFAULT 'both',
      notify_reminder_2h TEXT NOT NULL DEFAULT 'push',
      notify_change TEXT NOT NULL DEFAULT 'both',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weeks (
      week_start TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      edit_count INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      published_by TEXT
    );

    CREATE TABLE IF NOT EXISTS blocks (
      id TEXT PRIMARY KEY,
      week_start TEXT NOT NULL,
      date TEXT NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      title TEXT NOT NULL,
      location TEXT NOT NULL,
      kind TEXT NOT NULL,
      role TEXT NOT NULL,
      visibility TEXT NOT NULL,
      assignee_ids TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      source TEXT NOT NULL DEFAULT 'club',
      booking_id TEXT,
      locks_lessons INTEGER NOT NULL DEFAULT 0,
      changed INTEGER NOT NULL DEFAULT 0,
      change_note TEXT,
      change_version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS block_acks (
      block_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      change_version INTEGER NOT NULL,
      acked_at TEXT NOT NULL,
      PRIMARY KEY (block_id, user_id, change_version)
    );

    CREATE TABLE IF NOT EXISTS publication_snapshots (
      week_start TEXT PRIMARY KEY,
      snapshot_json TEXT NOT NULL,
      published_at TEXT NOT NULL,
      published_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_roles TEXT,
      target_user_ids TEXT,
      week_start TEXT,
      booking_id TEXT,
      deep_link TEXT
    );

    CREATE TABLE IF NOT EXISTS alert_receipts (
      alert_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      delivered_push INTEGER NOT NULL DEFAULT 0,
      acked_at TEXT,
      PRIMARY KEY (alert_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      member_email TEXT,
      booking_id TEXT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_log (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      user_id TEXT,
      member_email TEXT,
      booking_id TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      url TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS availability_hours (
      pro_id TEXT NOT NULL,
      weekday INTEGER NOT NULL,
      start_min INTEGER NOT NULL,
      open INTEGER NOT NULL,
      PRIMARY KEY (pro_id, weekday, start_min)
    );

    CREATE TABLE IF NOT EXISTS availability_overrides (
      id TEXT PRIMARY KEY,
      pro_id TEXT NOT NULL,
      date TEXT NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      kind TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lesson_types (
      id TEXT PRIMARY KEY,
      pro_id TEXT NOT NULL,
      name TEXT NOT NULL,
      duration_min INTEGER NOT NULL,
      buffer_min INTEGER NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      public_id TEXT NOT NULL UNIQUE,
      pro_id TEXT NOT NULL,
      lesson_type_id TEXT NOT NULL,
      date TEXT NOT NULL,
      start_min INTEGER NOT NULL,
      end_min INTEGER NOT NULL,
      court TEXT NOT NULL,
      member_name TEXT NOT NULL,
      member_email TEXT,
      member_phone TEXT,
      notes TEXT,
      status TEXT NOT NULL,
      conflict_reason TEXT,
      conflict_block_id TEXT,
      member_token TEXT NOT NULL,
      pro_token TEXT NOT NULL,
      member_reminders INTEGER NOT NULL DEFAULT 1,
      member_notify_booking TEXT NOT NULL DEFAULT 'email',
      member_notify_24h TEXT NOT NULL DEFAULT 'email',
      member_notify_2h TEXT NOT NULL DEFAULT 'email',
      member_notify_change TEXT NOT NULL DEFAULT 'email',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      canceled_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot
      ON bookings (pro_id, date, start_min)
      WHERE status IN ('confirmed', 'conflict_flagged');

    CREATE TABLE IF NOT EXISTS lesson_reminders (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      reminder_type TEXT NOT NULL,
      recipient TEXT NOT NULL,
      scheduled_for TEXT NOT NULL,
      sent_at TEXT,
      status TEXT NOT NULL,
      UNIQUE (booking_id, reminder_type, recipient)
    );

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      kind TEXT NOT NULL,
      to_email TEXT NOT NULL,
      reply_to TEXT,
      subject TEXT NOT NULL,
      html TEXT NOT NULL,
      text TEXT NOT NULL,
      ics TEXT,
      booking_id TEXT,
      error TEXT
    );
  `)
}
