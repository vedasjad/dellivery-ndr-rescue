import { checkSlot } from '../agent/dates'
import type { Clock } from '../clock'
import type { Db } from '../db'
import type { Slot, TmsShipment, WriteAction, WriteRequest } from '../types'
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
  status: 'pending' | 'confirmed' | 'rejected' | 'replaced'
  attempts: number
  error: string | null
  response: string | null
  created_at: string
  settled_at: string | null
  check_at: string | null
}

const CHECK_AFTER_MS = 2 * 60_000
const REPLACED_IS_RISKY_MS = 10 * 60_000

export class WriteBack {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly clientFor: (accountId: string) => TmsClient,
  ) {}

  queue(target: WriteTarget, request: WriteRequest, actor: string) {
    const known = this.db
      .prepare(`SELECT 1 FROM writes WHERE account_id = ? AND awb = ? AND action = ? AND status IN ('pending', 'confirmed')`)
      .get(target.accountId, target.awb, request.action)
    if (!known) this.enqueue(target, request, actor)
  }

  async execute(target: WriteTarget, request: WriteRequest, actor: string): Promise<WriteOutcome> {
    if (request.action === 'opt-out' && this.isWaiting(target.accountId, target.awb)) {
      this.queue(target, request, actor)
      return { status: 'pending' }
    }
    const latest = this.latest(target, request.action)
    const sameAction = latest?.action === request.action
    if (latest?.status === 'confirmed' && sameAction && samePayload(request.action, JSON.parse(latest.payload), request.payload)) {
      return { status: 'confirmed', shipment: JSON.parse(latest.response!), replayed: true }
    }
    if (latest?.status === 'pending' && sameAction && samePayload(request.action, JSON.parse(latest.payload), request.payload)) {
      return this.send(latest)
    }
    return this.send(this.enqueue(target, request, actor, latest?.status === 'pending' ? latest : undefined))
  }

  async resume(id: number): Promise<WriteOutcome | null> {
    const row = this.db.prepare(`SELECT * FROM writes WHERE id = ? AND status = 'pending'`).get(id) as WriteRow | undefined
    return row && !this.isWaiting(row.account_id, row.awb, row.id) ? this.send(row) : null
  }

  private isWaiting(accountId: string, awb: string, before = Number.MAX_SAFE_INTEGER) {
    return this.db.prepare(`SELECT 1 FROM writes WHERE account_id = ? AND awb = ? AND status = 'pending' AND id < ?`).get(accountId, awb, before) !== undefined
  }

  dueChecks(): WriteRow[] {
    return this.db.prepare('SELECT * FROM writes WHERE check_at <= ? ORDER BY id').all(this.clock.now().toISOString()) as WriteRow[]
  }

  async recheck(row: WriteRow): Promise<WriteOutcome | null> {
    const done = () => this.db.prepare('UPDATE writes SET check_at = NULL WHERE id = ?').run(row.id)
    const target = { conversationId: row.conversation_id, accountId: row.account_id, awb: row.awb }
    if (this.latest(target, row.action)?.id !== row.id) {
      done()
      return null
    }
    let shipment: TmsShipment
    try {
      shipment = await this.clientFor(row.account_id).getShipment(row.awb, 'low')
    } catch (error) {
      if (error instanceof TmsUnavailable) return null
      done()
      throw error
    }
    done()
    if (holds(row, shipment) || !this.replaced(row).some((old) => holds(old, shipment))) return null
    return this.send(this.enqueue(target, { action: row.action, payload: JSON.parse(row.payload) } as WriteRequest, 'system'))
  }

  private replaced(row: WriteRow): WriteRow[] {
    const since = new Date(this.clock.now().getTime() - REPLACED_IS_RISKY_MS).toISOString()
    return this.db
      .prepare(`SELECT * FROM writes WHERE account_id = ? AND awb = ? AND status = 'replaced' AND attempts > 0 AND settled_at >= ? AND action IN (?, ?)`)
      .all(row.account_id, row.awb, since, ...groupOf(row.action)) as WriteRow[]
  }

  pending(): WriteRow[] {
    return this.db.prepare(`SELECT * FROM writes WHERE status = 'pending' ORDER BY id`).all() as WriteRow[]
  }

  private async send(row: WriteRow): Promise<WriteOutcome> {
    const payload = JSON.parse(row.payload)
    if (row.action === 'reattempt' && checkSlot(payload.date, payload.slot as Slot, this.clock.now())) return this.settleLate(row, payload)
    this.db.prepare('UPDATE writes SET attempts = attempts + 1 WHERE id = ?').run(row.id)
    try {
      const shipment = await this.clientFor(row.account_id).write(row.awb, row.action, payload, row.idempotency_key)
      if (!matches(row, payload, shipment)) {
        const message = 'TMS answered with a different shipment or value than we sent'
        this.settle(row.id, 'rejected', message, shipment)
        return { status: 'rejected', code: 'RESPONSE_MISMATCH', message }
      }
      this.settle(row.id, 'confirmed', null, shipment)
      if (this.replaced(row).length > 0) {
        this.db.prepare('UPDATE writes SET check_at = ? WHERE id = ?').run(new Date(this.clock.now().getTime() + CHECK_AFTER_MS).toISOString(), row.id)
      }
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

  private async settleLate(row: WriteRow, payload: Record<string, unknown>): Promise<WriteOutcome> {
    try {
      const shipment = await this.clientFor(row.account_id).getShipment(row.awb)
      if (matches(row, payload, shipment)) {
        this.settle(row.id, 'confirmed', null, shipment)
        return { status: 'confirmed', shipment, replayed: false }
      }
    } catch (error) {
      if (error instanceof TmsUnavailable) return { status: 'pending' }
      if (!(error instanceof TmsRejected)) throw error
    }
    const message = 'The slot was over before the TMS answered'
    this.settle(row.id, 'rejected', message, null)
    return { status: 'rejected', code: 'BAD_SLOT', message }
  }

  private latest(target: WriteTarget, action: WriteAction): WriteRow | undefined {
    return this.db
      .prepare(`SELECT * FROM writes WHERE account_id = ? AND awb = ? AND action IN (?, ?) AND status IN ('pending', 'confirmed') ORDER BY id DESC LIMIT 1`)
      .get(target.accountId, target.awb, ...groupOf(action)) as WriteRow | undefined
  }

  private enqueue(target: WriteTarget, request: WriteRequest, actor: string, replaces?: WriteRow): WriteRow {
    const insert = this.db.transaction(() => {
      if (replaces) this.settle(replaces.id, 'replaced', 'The customer chose something newer first', null)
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

  private settle(id: number, status: 'confirmed' | 'rejected' | 'replaced', error: string | null, response: TmsShipment | null) {
    this.db
      .prepare('UPDATE writes SET status = ?, error = ?, response = ?, settled_at = ? WHERE id = ?')
      .run(status, error, response ? JSON.stringify(response) : null, this.clock.now().toISOString(), id)
  }
}

const groupOf = (action: WriteAction): [WriteAction, WriteAction] => (action === 'reattempt' || action === 'rto' ? ['reattempt', 'rto'] : [action, action])

const COMPARED: Record<WriteAction, string[]> = {
  reattempt: ['date', 'slot'],
  address: ['line1', 'landmark', 'city', 'pincode'],
  'payment-mode': [],
  rto: [],
  'opt-out': [],
}

const samePayload = (action: WriteAction, a: Record<string, unknown>, b: Record<string, unknown>) =>
  COMPARED[action].every((field) => (a[field] ?? '') === (b[field] ?? ''))

function holds(row: WriteRow, shipment: TmsShipment): boolean {
  const payload = JSON.parse(row.payload)
  if (row.action === 'reattempt' && shipment.status !== 'REATTEMPT_SCHEDULED') return false
  if (row.action === 'address' && (shipment.address?.landmark ?? '') !== (payload.landmark ?? '')) return false
  return matches(row, payload, shipment)
}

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
