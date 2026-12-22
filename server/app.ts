import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from './http.ts'
import { ensureVapid } from './push.ts'
import { registerRoutes } from './routes.ts'

export function createApp() {
  ensureVapid()
  const app = express()
  app.disable('x-powered-by')
  app.use(express.json({ limit: '1mb' }))
  registerRoutes(app)

  const clientDir = path.join(process.cwd(), 'dist', 'client')
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }))
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next()
      if (req.path.startsWith('/api/')) return next()
      const index = path.join(clientDir, 'index.html')
      if (!fs.existsSync(index)) return next()
      res.sendFile(index)
    })
  }

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.', code: 'not_found' })
  })

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, code: error.code, ...(error.details || {}) })
      return
    }
    console.error(error)
    res.status(500).json({ error: 'Something went wrong on the club server.', code: 'error' })
  })

  return app
}
