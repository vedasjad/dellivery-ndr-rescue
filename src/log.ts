const PHONE = /(?<![\dA-Z])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g
const PINCODE = /(?<![\dA-Z])[1-8]\d{5}(?!\d)/g
const KEY = /\b(?:tms_|fake_|AIza|AQ\.|sk-ant-)[\w.-]+/g
const PRIVATE_FIELDS = new Set(['text', 'name', 'phone', 'line1', 'landmark', 'address', 'customer', 'message', 'payload', 'ndr'])

export function redact(value: unknown, field = ''): unknown {
  if (PRIVATE_FIELDS.has(field)) return '[redacted]'
  if (typeof value === 'string') return value.replace(KEY, '[key]').replace(PHONE, '[phone]').replace(PINCODE, '[pincode]')
  if (Array.isArray(value)) return value.map((item) => redact(item))
  if (value instanceof Error) return redact(value.message)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, redact(inner, key)]))
  }
  return value
}

export function log(event: string, fields: Record<string, unknown> = {}) {
  if (process.env.LOG_LEVEL === 'silent') return
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...(redact(fields) as object) }))
}
