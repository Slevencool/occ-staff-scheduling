import { parentPort, workerData } from 'node:worker_threads'

process.env.DATABASE_PATH = workerData.databasePath
process.env.DATA_DIR = workerData.dataDir
process.env.SESSION_SECRET = workerData.secret
process.env.EMAIL_PROVIDER = 'dev'
process.env.PUSH_MODE = 'log'
process.env.APP_URL = 'http://127.0.0.1:8787'
process.env.VAPID_SUBJECT = 'mailto:tennis@oceansidecountryclub.com'

const { bookLesson } = await import('../server/booking.ts')
const { getDb } = await import('../server/db.ts')
const { HttpError } = await import('../server/http.ts')

try {
  const booking = bookLesson(getDb(), workerData.input)
  parentPort?.postMessage({ ok: true, id: booking.public_id })
} catch (error) {
  if (error instanceof HttpError) parentPort?.postMessage({ ok: false, status: error.status, code: error.code })
  else parentPort?.postMessage({ ok: false, status: 500, code: 'error', message: String(error) })
}
