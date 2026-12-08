// Generic HTTP results cross HostApi unchanged in shape, but never carry long-lived credentials.
import { isRecord } from './auth-session'
import type { Secret } from './secret'

export function publicResponse(body: unknown, secrets: readonly Secret[]): unknown {
  const redact = (text: string) => secrets.reduce((result, secret) => {
    const value = secret.reveal()
    return value === '' ? result : result.split(value).join('***')
  }, text)
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') return redact(value)
    if (Array.isArray(value)) return value.map(visit)
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      redact(key), /^(access_?token|refresh_?token)$/i.test(key) ? '***' : visit(entry)
    ]))
  }
  return visit(body)
}
