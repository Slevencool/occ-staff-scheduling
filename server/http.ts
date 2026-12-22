export class HttpError extends Error {
  status: number
  code: string
  details: Record<string, unknown> | undefined

  constructor(status: number, message: string, code = 'error', details?: Record<string, unknown>) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function wantsChannel(pref: string | null | undefined): { push: boolean; email: boolean } {
  if (pref === 'push') return { push: true, email: false }
  if (pref === 'email') return { push: false, email: true }
  if (pref === 'off') return { push: false, email: false }
  return { push: true, email: true }
}
