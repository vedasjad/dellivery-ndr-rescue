import type { Clock } from '../clock'
import type { Db } from '../db'
import type { TmsShipment, WriteAction, WriteRequest } from '../types'
import { type TmsClient, TmsRejected, TmsUnavailable } from './client'

export type WriteOutcome =
  | { status: 'confirmed'; shipment: TmsShipment; replayed: boolean }
  | { status: 'rejected'; code: string; message: string }
  | { status: 'pending' }

export interface WriteTarget {
  conversationId: string
  accountId: string
  awb: string
}

export interface WriteRow {
  id: number
  idempotency_key: string
  account_id: string
  awb: string
  conversation_id: string
  action: WriteAction
  payload: string
  actor: string
  status: 'pending' | 'confirmed' | 'rejected'
  attempts: number
  error: string | null
  response: string | null
  created_at: string
  settled_at: string | null
}

export class WriteBack {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly clientFor: (accountId: string) => TmsClient,
  ) {}

  async execute(target: WriteTarget, request: WriteRequest, actor: string): Promise<WriteOutcome> {
    const latest = this.latest(target, request.action)
    const sameAction = latest?.action === request.action
    if (latest?.status === 'confirmed' && sameAction && samePayload(request.action, JSON.parse(latest.payload), request.payload)) {
      return { status: 'confirmed', shipment: JSON.parse(latest.response!), replayed: true }
    }
    if (latest?.status === 'pending') {
      const settled = await this.send(latest)
      if (sameAction && samePayload(request.action, JSON.parse(latest.payload), request.payload)) return settled
      if (settled.status === 'pending') return settled
    }
    return this.send(this.enqueue(target, request, actor))
  }

  pending(): WriteRow[] {
    return this.db.prepare(`SELECT * FROM writes WHERE status = 'pending' ORDER BY id`).all() as WriteRow[]
  }

  async send(row: WriteRow): Promise<WriteOutcome> {
    const payload = JSON.parse(row.payload)
    this.db.prepare('UPDATE writes SET attempts = attempts + 1 WHERE id = ?').run(row.id)
    try {
      const shipment = await this.clientFor(row.account_id).write(row.awb, row.action, payload, row.idempotency_key)
      if (!matches(row, payload, shipment)) {
        const message = 'TMS answered with a different shipment or value than we sent'
        this.settle(row.id, 'rejected', message, shipment)
        return { status: 'rejected', code: 'RESPONSE_MISMATCH', message }
      }
      this.settle(row.id, 'confirmed', null, shipment)
      return { status: 'confirmed', shipment, replayed: false }
    } catch (error) {
      if (error instanceof TmsRejected) {
        this.settle(row.id, 'rejected', `${error.code}: ${error.message}`, null)
        return { status: 'rejected', code: error.code, message: error.message }
      }
      if (error instanceof TmsUnavailable) {
        this.db.prepare('UPDATE writes SET error = ? WHERE id = ?').run(error.message, row.id)
        return { status: 'pending' }
      }
      throw error
    }
  }

  private latest(target: WriteTarget, action: WriteAction): WriteRow | undefined {
    const group = action === 'reattempt' || action === 'rto' ? ['reattempt', 'rto'] : [action, action]
    return this.db
      .prepare(`SELECT * FROM writes WHERE account_id = ? AND awb = ? AND action IN (?, ?) AND status != 'rejected' ORDER BY id DESC LIMIT 1`)
      .get(target.accountId, target.awb, ...group) as WriteRow | undefined
  }

  private enqueue(target: WriteTarget, request: WriteRequest, actor: string): WriteRow {
    const insert = this.db.transaction(() => {
      const { n } = this.db
        .prepare('SELECT COUNT(*) AS n FROM writes WHERE conversation_id = ? AND action = ?')
        .get(target.conversationId, request.action) as { n: number }
      const key = `${target.awb}:${request.action}:${target.conversationId}:${n + 1}`
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO writes (idempotency_key, account_id, awb, conversation_id, action, payload, actor, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(key, target.accountId, target.awb, target.conversationId, request.action, JSON.stringify(request.payload), actor, this.clock.now().toISOString())
      return this.db.prepare('SELECT * FROM writes WHERE id = ?').get(lastInsertRowid) as WriteRow
    })
    return insert()
  }

  private settle(id: number, status: 'confirmed' | 'rejected', error: string | null, response: TmsShipment | null) {
    this.db
      .prepare('UPDATE writes SET status = ?, error = ?, response = ?, settled_at = ? WHERE id = ?')
      .run(status, error, response ? JSON.stringify(response) : null, this.clock.now().toISOString(), id)
  }
}

const COMPARED: Record<WriteAction, string[]> = {
  reattempt: ['date', 'slot'],
  address: ['line1', 'landmark', 'city', 'pincode'],
  'payment-mode': [],
  rto: [],
  'opt-out': [],
}

const samePayload = (action: WriteAction, a: Record<string, unknown>, b: Record<string, unknown>) =>
  COMPARED[action].every((field) => (a[field] ?? '') === (b[field] ?? ''))

function matches(row: WriteRow, payload: Record<string, unknown>, shipment: TmsShipment): boolean {
  if (shipment.awb !== row.awb) return false
  switch (row.action) {
    case 'reattempt':
      return shipment.next_attempt?.date === payload.date && shipment.next_attempt?.slot === payload.slot
    case 'address':
      return shipment.address?.line1 === payload.line1 && shipment.address?.pincode === payload.pincode
    case 'payment-mode':
      return shipment.payment_mode.startsWith('PREPAID')
    case 'rto':
      return shipment.status === 'RTO_CONFIRMED'
    case 'opt-out':
      return shipment.opted_out === true
  }
}
