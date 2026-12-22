import fs from 'node:fs'
import path from 'node:path'
import { createApp } from './app.ts'
import { getDb } from './db.ts'
import { runDueReminders } from './reminders.ts'

function loadEnvFile() {
  const file = path.join(process.cwd(), '.env')
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) process.env[key] = value
  }
}

loadEnvFile()

const port = Number(process.env.PORT || 8787)
const app = createApp()
const db = getDb()

const timer = setInterval(() => {
  runDueReminders(db).catch((error) => console.error('Reminder run failed', error))
}, 30_000)
timer.unref?.()

const server = app.listen(port, () => {
  console.log(`Oceanside staff PWA listening on ${port}`)
})

function shutdown() {
  clearInterval(timer)
  server.close(() => process.exit(0))
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
