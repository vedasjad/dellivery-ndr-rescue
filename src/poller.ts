import { brandConfig } from './brands'
import type { Clock } from './clock'
import type { Db } from './db'
import { log } from './log'
import type { Service } from './service'
import { PAGE_SIZE, TmsUnavailable } from './tms/client'
import type { NdrEvent } from './types'

export interface PollerOptions {
  service: Service
  db: Db
  clock: Clock
  accountId: string
  simulated: boolean
}

export class Poller {
  private lastPage = 1
  private busy = false
  private caughtUp: boolean
  lastSyncAt: string | null
  firstRead: { done: number; total: number } | null = null
  failing = false

  constructor(private readonly options: PollerOptions) {
    const saved = options.db.prepare('SELECT last_sync_at FROM accounts WHERE id = ?').get(options.accountId) as { last_sync_at: string | null } | undefined
    this.lastSyncAt = saved?.last_sync_at ?? null
    this.caughtUp = this.lastSyncAt !== null
  }

  async sync(): Promise<number> {
    if (this.busy) return 0
    this.busy = true
    try {
      const client = this.options.service.client(this.options.accountId)
      let result = await client.listOpenNdrs(this.lastPage)
      const last = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
      if (last !== this.lastPage) result = await client.listOpenNdrs(last)
      let added = 0
      const { caughtUp } = this
      for (let page = last; page >= 1; page--) {
        if (page !== last) result = await client.listOpenNdrs(page)
        const fresh = result.data.filter((ndr) => this.options.service.saveShipment(this.options.accountId, ndr)).length
        added += fresh
        if (caughtUp && fresh === 0) break
        if (this.caughtUp && page > 1) this.remember(null)
        if (!caughtUp) this.firstRead = { done: last - page + 1, total: last }
      }
      this.lastPage = last
      this.lastSyncAt = this.options.clock.now().toISOString()
      this.remember(this.lastSyncAt)
      this.firstRead = null
      this.failing = false
      if (added > 0) log('ndrs_received', { added })
      return added
    } catch (error) {
      this.failing = true
      throw error
    } finally {
      this.busy = false
    }
  }

  private remember(syncedAt: string | null) {
    this.caughtUp = syncedAt !== null
    this.options.db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(syncedAt, this.options.accountId)
  }

  async contactNext(): Promise<boolean> {
    const { db, service, accountId, simulated } = this.options
    if (service.isQuiet()) return false
    const waiting = db
      .prepare(
        `SELECT s.ndr FROM shipments s WHERE s.account_id = ? AND NOT EXISTS (
           SELECT 1 FROM conversations c WHERE c.account_id = s.account_id AND c.awb = s.awb AND c.attempted_at >= s.attempted_at)
         ORDER BY s.attempted_at DESC LIMIT 50`,
      )
      .all(accountId) as { ndr: string }[]
    const next = waiting.map((row) => JSON.parse(row.ndr) as NdrEvent).find((ndr) => brandConfig(ndr.brand).pilot)
    if (!next) return false
    try {
      await service.start(accountId, next.awb, 'live', next, simulated)
      return true
    } catch (error) {
      if (error instanceof TmsUnavailable) return false
      throw error
    }
  }
}
