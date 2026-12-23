import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { addDays, daysBetween, istDate, weekday } from '../agent/dates'
import { type Clock, systemClock } from '../clock'
import type { NdrEvent, TmsShipment } from '../types'

export interface Faults {
  serverError: number
  lostResponse: number
  droppedConnection: number
}

interface Tenant {
  key: string
  ndrs: NdrEvent[]
  shipments: Map<string, TmsShipment & { timeline: { at: string; event: string; detail: string }[] }>
  replies: Map<string, { status: number; body: unknown }>
  hits: number[]
  writes: { awb: string; action: string; key: string | undefined }[]
}

export class FakeTms {
  private tenants = new Map<string, Tenant>()
  private server: Server
  faults: Faults = { serverError: 0, lostResponse: 0, droppedConnection: 0 }
  rateLimit = Number.POSITIVE_INFINITY
  webhookUrl: string | null = null

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly random: () => number = Math.random,
  ) {
    this.server = createServer((req, res) => void this.handle(req, res))
  }

  async start(port = 0): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop() {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  createTenant(ndrs: NdrEvent[] = []): string {
    const key = `fake_${randomBytes(6).toString('hex')}`
    const tenant: Tenant = { key, ndrs: [], shipments: new Map(), replies: new Map(), hits: [], writes: [] }
    this.tenants.set(key, tenant)
    for (const ndr of ndrs) this.addNdr(key, ndr)
    return key
  }

  addNdr(key: string, ndr: NdrEvent) {
    const tenant = this.tenants.get(key)!
    tenant.ndrs.push({ ...ndr, status: 'open' })
    tenant.shipments.set(ndr.awb, {
      awb: ndr.awb,
      brand: ndr.brand,
      status: 'NDR',
      payment_mode: ndr.payment_mode,
      address: { ...ndr.address },
      next_attempt: null,
      opted_out: false,
      timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: ndr.reason_code }],
    })
  }

  shipment(key: string, awb: string) {
    return this.tenants.get(key)!.shipments.get(awb)!
  }

  writes(key: string) {
    return this.tenants.get(key)!.writes
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }
    const fail = (status: number, code: string, message: string) => send(status, { error: { code, message } })
    const url = new URL(req.url ?? '/', 'http://tms')
    const body = raw ? JSON.parse(raw) : {}

    if (req.method === 'POST' && url.pathname === '/v1/sandbox/tenants') {
      return send(201, { tenant_id: 'fake', api_key: this.createTenant(), ndr_events: 0 })
    }
    const tenant = this.tenants.get((req.headers.authorization ?? '').replace('Bearer ', ''))
    if (!tenant) return fail(401, 'UNAUTHORIZED', 'Bad key')

    const now = Date.now()
    tenant.hits = tenant.hits.filter((at) => now - at < 60_000)
    if (tenant.hits.length >= this.rateLimit) {
      const retry = Math.ceil((tenant.hits[0]! + 60_000 - now) / 1000)
      res.setHeader('retry-after', String(retry))
      return fail(429, 'RATE_LIMITED', 'Too many requests')
    }
    tenant.hits.push(now)
    if (this.random() < this.faults.serverError) return fail(500, 'INTERNAL', 'Something went wrong')

    if (req.method === 'GET') return this.read(tenant, url, send, fail)

    const idempotencyKey = req.headers['idempotency-key'] as string | undefined
    const replay = idempotencyKey ? tenant.replies.get(idempotencyKey) : undefined
    const reply = replay ?? this.applyWrite(tenant, url.pathname, body, idempotencyKey)
    if (idempotencyKey && !replay && reply.status < 400) tenant.replies.set(idempotencyKey, structuredClone(reply))

    if (reply.status < 400) {
      if (this.random() < this.faults.lostResponse) return fail(500, 'INTERNAL', 'Something went wrong')
      if (this.random() < this.faults.droppedConnection) return void req.socket.destroy()
    }
    send(reply.status, reply.body, replay ? { 'idempotent-replay': 'true' } : {})
  }

  private read(
    tenant: Tenant,
    url: URL,
    send: (status: number, body: unknown) => void,
    fail: (status: number, code: string, message: string) => void,
  ) {
    const pincode = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/)?.[1]
    if (pincode) {
      const valid = pincode.length === 6
      return send(200, { pincode, valid, serviceable: valid && serviceable(pincode) })
    }
    const awb = url.pathname.match(/^\/v1\/shipments\/([^/]+)$/)?.[1]
    if (awb) {
      const shipment = tenant.shipments.get(awb)
      return shipment ? send(200, shipment) : fail(404, 'NOT_FOUND', 'No such shipment')
    }
    if (url.pathname === '/v1/ndr') {
      const wanted = url.searchParams.get('awb')
      if (wanted) {
        const data = tenant.ndrs.filter((n) => n.awb === wanted)
        return send(200, { data, page: 1, per_page: 1, total: data.length, next_page: null })
      }
      const status = url.searchParams.get('status') ?? 'open'
      const page = Number(url.searchParams.get('page') ?? 1)
      const perPage = Math.min(50, Number(url.searchParams.get('per_page') ?? 50))
      const all = tenant.ndrs.filter((n) => n.status === status)
      const data = all.slice((page - 1) * perPage, page * perPage)
      return send(200, {
        data,
        page,
        per_page: perPage,
        total: all.length,
        next_page: page * perPage < all.length ? page + 1 : null,
      })
    }
    fail(404, 'NOT_FOUND', 'No such route')
  }

  private applyWrite(tenant: Tenant, path: string, body: any, key: string | undefined) {
    const reject = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } })
    if (path === '/v1/webhooks') {
      this.webhookUrl = body.url
      return { status: 200, body: { url: body.url } }
    }
    const [, awb, action] = path.match(/^\/v1\/shipments\/([^/]+)\/([a-z-]+)$/) ?? []
    const shipment = awb ? tenant.shipments.get(awb) : undefined
    if (!awb || !action || !shipment) return reject(404, 'NOT_FOUND', 'No such shipment')
    if (shipment.opted_out && action !== 'opt-out') return reject(409, 'OPTED_OUT', 'Customer opted out of messages')

    const today = istDate(this.clock.now())
    let event: string
    let detail = ''
    if (action === 'reattempt') {
      const offset = body.date ? daysBetween(today, body.date) : -1
      if (offset < 0 || offset > 3)
        return reject(422, 'BAD_DATE', `date must be between ${today} and ${addDays(today, 3)}`)
      if (weekday(body.date) === 0) return reject(422, 'BAD_DATE', 'No deliveries on Sunday')
      if (!['morning', 'afternoon', 'evening'].includes(body.slot))
        return reject(422, 'BAD_SLOT', 'slot must be morning, afternoon or evening')
      shipment.next_attempt = { date: body.date, slot: body.slot }
      shipment.status = 'REATTEMPT_SCHEDULED'
      event = 'REATTEMPT_SCHEDULED'
      detail = `${body.date} ${body.slot}`
    } else if (action === 'address') {
      if (!body.line1 || body.line1.length < 3) return reject(422, 'BAD_ADDRESS', 'line1 is required')
      if (!/^\d{6}$/.test(body.pincode ?? '')) return reject(422, 'BAD_PINCODE', 'pincode must be 6 digits')
      if (!serviceable(body.pincode)) return reject(422, 'NOT_SERVICEABLE', 'We do not deliver to this pincode')
      shipment.address = { line1: body.line1, landmark: body.landmark, city: body.city, pincode: body.pincode }
      event = 'ADDRESS_UPDATED'
      detail = `${body.line1}, ${body.pincode}`
    } else if (action === 'payment-mode') {
      if (body.mode !== 'prepaid') return reject(422, 'BAD_MODE', 'Only prepaid is supported')
      shipment.payment_mode = 'PREPAID_PENDING'
      shipment.payment_link = `https://pay.dellivery.example/${awb}`
      event = 'PAYMENT_LINK_SENT'
      detail = shipment.payment_link
    } else if (action === 'rto') {
      shipment.status = 'RTO_CONFIRMED'
      event = 'RTO_CONFIRMED'
      detail = body.reason ?? ''
    } else if (action === 'opt-out') {
      shipment.opted_out = true
      event = 'CUSTOMER_OPTED_OUT'
    } else {
      return reject(404, 'NOT_FOUND', 'No such route')
    }
    shipment.timeline.push({ at: this.clock.now().toISOString(), event, detail })
    tenant.writes.push({ awb, action, key })
    if (action === 'reattempt' || action === 'rto') {
      const ndr = tenant.ndrs.find((n) => n.awb === awb)
      if (ndr) ndr.status = 'closed'
    }
    const { status, next_attempt, address, payment_mode, payment_link, opted_out } = shipment
    return {
      status: 200,
      body: structuredClone({ awb, status, next_attempt, address, payment_mode, payment_link: payment_link ?? null, opted_out }),
    }
  }
}

const SERVED_PREFIXES = new Set(['110', '302', '226', '400', '411', '500', '560', '600', '641', '800'])

function serviceable(pincode: string) {
  const suffix = Number(pincode.slice(3))
  return SERVED_PREFIXES.has(pincode.slice(0, 3)) && suffix >= 10 && suffix <= 99
}
