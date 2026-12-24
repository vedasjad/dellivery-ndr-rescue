import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { bookableDates, checkDate, checkSlot, SLOTS } from '../agent/dates'
import { brandConfig, brandNames } from '../brands'
import type { Clock } from '../clock'
import type { Db } from '../db'
import { briefFor, FINISH_REASONS } from '../brief'
import { type ConversationRow, NotAllowed, type Service, WAITING_SINCE } from '../service'
import { type AgentState, openSlots } from '../agent/policy'
import type { WriteRow } from '../tms/writeback'
import type { WriteRequest } from '../types'
import { perMinute } from './chat'

declare module 'fastify' {
  interface FastifyRequest {
    user: string
  }
}

export interface ConsoleOptions {
  service: Service
  db: Db
  clock: Clock
  users: Map<string, string>
  status: () => object
}

const LoginBody = z.object({ username: z.string(), password: z.string() })
const QUEUES = {
  waiting: `c.status = 'needs_human' AND c.handled_by = 'agent'`,
  mine: `c.handled_by = @user AND c.status NOT IN ('closed', 'opted_out')`,
  agent: `c.status = 'active' AND c.handled_by = 'agent'`,
  done: `(c.status IN ('closed', 'opted_out') OR (c.status = 'resolved' AND c.handled_by = 'agent'))`,
  all: '1 = 1',
} as const
const LAST_ACTIVITY = `MAX(COALESCE(c.last_customer_at, ''), COALESCE(c.last_agent_at, ''), c.opened_at)`
const UNANSWERED = `COALESCE(c.last_customer_at, '') > COALESCE(c.last_agent_at, '')`
const ORDER: Record<keyof typeof QUEUES, string> = {
  waiting: `${WAITING_SINCE}, c.opened_at`,
  mine: `${UNANSWERED} DESC, ${LAST_ACTIVITY}`,
  agent: 'c.opened_at DESC, c.id',
  done: `COALESCE(c.resolved_at, ${LAST_ACTIVITY}) DESC`,
  all: `c.status = 'needs_human' DESC, c.opened_at DESC, c.id`,
}
const ListQuery = z.object({
  queue: z.enum(Object.keys(QUEUES) as [keyof typeof QUEUES]).default('all'),
  status: z.string().optional(),
  reason: z.string().optional(),
  brand: z.string().optional(),
  language: z.string().optional(),
  source: z.string().optional(),
  q: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
})
const WriteBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reattempt'), date: z.iso.date(), slot: z.enum(SLOTS as ['morning', 'afternoon', 'evening']) }),
  z.object({
    action: z.literal('address'),
    line1: z.string().trim().min(3),
    landmark: z.string().trim().default(''),
    city: z.string().trim().min(2),
    pincode: z.string().regex(/^[1-9]\d{5}$/, 'Pincode must have 6 digits'),
  }),
  z.object({ action: z.literal('payment-mode') }),
  z.object({ action: z.literal('rto'), reason: z.string().trim().min(3) }),
])

const PAGE_SIZE = 50
const CONTACT_WITHIN_MINUTES = 30
const SESSION_HOURS = 12
const DATE_PROBLEMS = { past: 'That date has passed', too_far: 'Only up to 3 days ahead', sunday: 'No deliveries on Sunday', slot_passed: 'That slot is over today' }

export function consoleRoutes(app: FastifyInstance, { service, db, clock, users, status }: ConsoleOptions) {
  const limitLogins = perMinute(10)

  const signedIn = async (request: FastifyRequest, reply: { status: (code: number) => { send: (body: object) => unknown } }) => {
    const cookie = request.cookies.session ? request.unsignCookie(request.cookies.session) : null
    const [user, expires] = cookie?.valid ? cookie.value!.split('|') : []
    if (!user || !users.has(user) || Number(expires) < Date.now()) {
      return reply.status(401).send({ error: { code: 'SIGNED_OUT', message: 'Please sign in' } })
    }
    request.user = user
  }

  app.post('/api/console/login', async (request, reply) => {
    const { username, password } = LoginBody.parse(request.body)
    limitLogins(request.ip)
    const expected = users.get(username) ?? randomBytes(16).toString('hex')
    if (!sameText(password, expected)) return reply.status(401).send({ error: { code: 'WRONG_LOGIN', message: 'Wrong username or password' } })
    const value = `${username}|${Date.now() + SESSION_HOURS * 3_600_000}`
    reply.setCookie('session', value, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: request.protocol === 'https' || request.headers['x-forwarded-proto'] === 'https',
      signed: true,
      maxAge: SESSION_HOURS * 3600,
    })
    return { user: username }
  })

  app.post('/api/console/logout', (_request, reply) => {
    reply.clearCookie('session', { path: '/' }).send({ ok: true })
  })

  app.register(async (secure) => {
    secure.addHook('preHandler', signedIn)

    secure.get('/api/console/me', (request) => ({ user: request.user, brands: brandNames(), holding: service.heldBy(request.user).length, ...status() }))

    secure.get('/api/console/conversations', (request) => {
      const query = ListQuery.parse(request.query)
      const where: string[] = ['1 = 1']
      const values: Record<string, unknown> = { user: request.user }
      const filter = (name: string, value: unknown) => {
        if (value === undefined || value === '') return
        where.push(`c.${name} = @${name}`)
        values[name] = value
      }
      filter('reason_code', query.reason)
      filter('brand', query.brand)
      filter('language', query.language)
      if (query.source === 'eval' || query.source === 'manual') filter('source', query.source)
      else if (query.source !== 'all') where.push(`c.source != 'eval'`)
      if (query.q) {
        where.push(`(c.awb LIKE @search OR json_extract(s.ndr, '$.customer.name') LIKE @search)`)
        values.search = `%${query.q}%`
      }
      const from = 'FROM conversations c JOIN shipments s ON s.account_id = c.account_id AND s.awb = c.awb'
      const base = where.join(' AND ')
      const counts = db
        .prepare(`SELECT ${Object.entries(QUEUES).map(([name, rule]) => `COALESCE(SUM(${rule}), 0) AS "${name}"`).join(', ')} ${from} WHERE ${base} AND @user = @user`)
        .get(values) as Record<keyof typeof QUEUES, number>
      const oldest = db.prepare(`SELECT MIN(${WAITING_SINCE}) AS at ${from} WHERE ${base} AND ${QUEUES.waiting} AND @user = @user`).get(values) as { at: string | null }
      filter('status', query.status)
      const rows = db
        .prepare(
          `SELECT c.id, c.awb, c.brand, c.reason_code, c.status, c.status_reason, c.outcome, c.language, c.source, c.simulated, c.handled_by,
             c.opened_at, c.last_customer_at, c.last_agent_at, json_extract(s.ndr, '$.customer.name') AS customer,
             json_extract(s.ndr, '$.address.city') AS city, json_extract(s.ndr, '$.cod_amount') AS amount, json_extract(s.ndr, '$.attempt_no') AS attempt,
             CASE WHEN c.status = 'needs_human' THEN ${WAITING_SINCE} END AS waiting_since, ${UNANSWERED} AS unanswered,
             (SELECT COALESCE(gloss, text) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message,
             (SELECT author FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_author,
             (SELECT text FROM messages m WHERE m.conversation_id = c.id AND m.author = 'customer' ORDER BY m.id DESC LIMIT 1) AS customer_said
           ${from} WHERE ${where.join(' AND ')} AND ${QUEUES[query.queue]} AND @user = @user
           ORDER BY ${ORDER[query.queue]}
           LIMIT @limit OFFSET @offset`,
        )
        .all({ ...values, limit: PAGE_SIZE, offset: (query.page - 1) * PAGE_SIZE })
      return { queue: query.queue, rows, counts, oldestWaiting: oldest.at, pageSize: PAGE_SIZE }
    })

    secure.get<{ Params: { id: string } }>('/api/console/conversations/:id', (request) => {
      const row = service.conversation(request.params.id)
      const ndr = service.ndr(row)
      const events = db
        .prepare('SELECT id, conversation_id, at, type, actor, detail FROM events WHERE account_id = ? AND awb = ? ORDER BY at, id')
        .all(row.account_id, row.awb) as { detail: string }[]
      const state = JSON.parse(row.state) as AgentState
      const writes = db.prepare('SELECT * FROM writes WHERE account_id = ? AND awb = ? ORDER BY id').all(row.account_id, row.awb) as WriteRow[]
      return {
        ...publicRow(row),
        customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) },
        address: state.done.address ?? ndr.address,
        item: ndr.items[0]?.name ?? '',
        amount: ndr.cod_amount,
        attempt: ndr.attempt_no,
        remark: ndr.courier_remark,
        attempted_at: row.attempted_at,
        actions: brandConfig(row.brand).allowedActions,
        brief: briefFor(row.status_reason, state),
        booked: state.done.reattempt ?? null,
        wanted: { date: state.draft.date ?? null, slot: state.draft.slot ?? null, address: state.draft.address ?? null },
        bookable: bookableDates(clock.now()).map((date) => ({ date, slots: openSlots(date, clock.now()) })),
        replies: service.deskReplies(row),
        finishReasons: FINISH_REASONS,
        waiting_since: (db.prepare(`SELECT CASE WHEN c.status = 'needs_human' THEN ${WAITING_SINCE} END AS at FROM conversations c WHERE c.id = ?`).get(row.id) as { at: string | null }).at,
        messages: db.prepare('SELECT id, author, text, gloss, at, channel FROM messages WHERE conversation_id = ? ORDER BY id').all(row.id),
        events: events.map((event) => ({ ...event, detail: JSON.parse(event.detail) })),
        writes: writes.map(({ idempotency_key, action, status, attempts, error, actor, created_at, settled_at }) => ({
          idempotency_key, action, status, attempts, error, actor, created_at, settled_at,
        })),
        modelCalls: db
          .prepare('SELECT at, model, prompt, output, latency_ms, cost_inr, error FROM llm_calls WHERE conversation_id = ? ORDER BY id')
          .all(row.id),
      }
    })

    secure.post<{ Params: { id: string } }>('/api/console/conversations/:id/take-over', (request) => {
      const { from } = z.object({ from: z.string().optional() }).parse(request.body ?? {})
      service.takeOver(request.params.id, request.user, from)
      return { ok: true }
    })
    secure.post('/api/console/next', (request) => ({ id: service.takeNext(request.user) }))
    secure.post<{ Params: { id: string } }>('/api/console/conversations/:id/finish', (request) => {
      const { reason } = z.object({ reason: z.enum(FINISH_REASONS) }).parse(request.body)
      service.finishCase(request.params.id, request.user, reason)
      return { ok: true }
    })
    secure.post<{ Params: { id: string } }>('/api/console/conversations/:id/release', (request) => {
      const { to } = z.object({ to: z.enum(['agent', 'queue']).optional() }).parse(request.body ?? {})
      service.release(request.params.id, request.user, to)
      return { ok: true }
    })
    secure.post('/api/console/release-all', (request) => {
      const held = service.heldBy(request.user)
      for (const id of held) service.release(id, request.user, 'queue')
      return { released: held.length }
    })
    secure.post<{ Params: { id: string } }>('/api/console/conversations/:id/messages', (request) => {
      const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(request.body)
      service.humanMessage(request.params.id, request.user, text)
      return { ok: true }
    })
    secure.post<{ Params: { id: string } }>('/api/console/conversations/:id/writes', async (request) => {
      const outcome = await service.humanWrite(request.params.id, request.user, toWrite(WriteBody.parse(request.body), clock.now()))
      if (outcome.status === 'rejected') throw new NotAllowed(`The TMS refused this: ${outcome.message}`)
      return { status: outcome.status }
    })

    secure.get('/api/console/metrics', (request) => {
      const { source } = z.object({ source: z.enum(['ops', 'real', 'eval']).default('ops') }).parse(request.query)
      return metrics(db, { ops: `source != 'eval'`, real: `source != 'eval' AND simulated = 0`, eval: `source = 'eval'` }[source])
    })
  })
}

function toWrite(body: z.infer<typeof WriteBody>, now: Date): WriteRequest {
  if (body.action === 'reattempt') {
    const problem = checkDate(body.date, now) ?? checkSlot(body.date, body.slot, now)
    if (problem) throw new NotAllowed(DATE_PROBLEMS[problem])
    return { action: 'reattempt', payload: { date: body.date, slot: body.slot, note: 'Booked by ops' } }
  }
  if (body.action === 'payment-mode') return { action: 'payment-mode', payload: { mode: 'prepaid' } }
  const { action, ...payload } = body
  return { action, payload }
}

function publicRow({ state: _state, token, ...row }: ConversationRow) {
  return { ...row, chatPath: `/c/${token}` }
}

const maskPhone = (phone: string) => `••••••${phone.slice(-4)}`

function sameText(a: string, b: string) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

const minutesLate = (at: string) => `(julianday(${at}) - julianday(attempted_at)) * 1440`

function metrics(db: Db, scope: string) {
  const sums = `COUNT(*) AS contacted, SUM(first_reply_at IS NOT NULL) AS replied, SUM(resolved_at IS NOT NULL) AS resolved,
    SUM(rescued_at IS NOT NULL) AS rescued, SUM(outcome = 'rto') AS returned, SUM(status = 'opted_out') AS opted_out,
    SUM(status = 'needs_human') AS needs_human, SUM(simulated) AS simulated,
    SUM(status = 'needs_human' AND handled_by = 'agent') AS waiting,
    SUM(${minutesLate('opened_at')} <= ${CONTACT_WITHIN_MINUTES}) AS in_time,
    SUM(${minutesLate(`(SELECT MAX(e.at) FROM events e WHERE e.account_id = conversations.account_id AND e.awb = conversations.awb
      AND e.type = 'ndr_received' AND e.at <= conversations.opened_at)`)} > ${CONTACT_WITHIN_MINUTES}) AS late_from_tms`
  const contactedOnly = `FROM conversations WHERE ${scope} AND last_agent_at IS NOT NULL`
  const total = db.prepare(`SELECT ${sums} ${contactedOnly}`).get() as Record<string, number | null>
  const group = (column: string) => db.prepare(`SELECT ${column} AS name, ${sums} ${contactedOnly} GROUP BY ${column} ORDER BY contacted DESC`).all()
  const minutes = (
    db.prepare(`SELECT (julianday(resolved_at) - julianday(opened_at)) * 1440 AS m ${contactedOnly} AND resolved_at IS NOT NULL ORDER BY m`).all() as { m: number }[]
  ).map((row) => row.m)
  const model = db
    .prepare(
      `SELECT COUNT(*) AS calls, COALESCE(SUM(cost_inr), 0) AS cost FROM llm_calls WHERE error IS NULL
       AND conversation_id IN (SELECT id FROM conversations WHERE ${scope})`,
    )
    .get() as { calls: number; cost: number }
  const writes = db
    .prepare(
      `SELECT COALESCE(SUM(status = 'confirmed'), 0) AS confirmed, COALESCE(SUM(status = 'pending'), 0) AS pending, COALESCE(SUM(attempts > 1), 0) AS retried
       FROM writes WHERE conversation_id IN (SELECT id FROM conversations WHERE ${scope})`,
    )
    .get()
  const handoffs = db
    .prepare(
      `SELECT json_extract(e.detail, '$.reason') AS reason, COUNT(DISTINCT e.conversation_id) AS count FROM events e
       JOIN conversations c ON c.id = e.conversation_id
       WHERE e.type = 'status_changed' AND json_extract(e.detail, '$.to') = 'needs_human' AND c.${scope}
       GROUP BY reason ORDER BY count DESC LIMIT 6`,
    )
    .all()
  const alone = db
    .prepare(
      `SELECT COUNT(*) AS n ${contactedOnly} AND resolved_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM events e WHERE e.account_id = conversations.account_id AND e.awb = conversations.awb AND e.conversation_id = conversations.id AND e.type = 'taken_over')`,
    )
    .get() as { n: number }
  return {
    handoffs,
    withoutPerson: alone.n,
    total: Object.fromEntries(Object.entries(total).map(([key, value]) => [key, value ?? 0])),
    medianMinutes: minutes.length > 0 ? minutes[Math.floor(minutes.length / 2)] : null,
    byReason: group('reason_code'),
    byLanguage: group('language'),
    byBrand: group('brand'),
    model,
    writes,
  }
}
