import type { FastifyInstance } from 'fastify'
import { LlmReader, type LlmProvider } from '../src/agent/llm'
import { buildApp } from '../src/app'
import { FixedClock } from '../src/clock'
import { type Db, openDb } from '../src/db'
import { Service, type Source } from '../src/service'
import { FakeTms } from '../src/tms/fake'
import { RateLimiter } from '../src/tms/limiter'
import type { NdrEvent } from '../src/types'

process.env.LOG_LEVEL = 'silent'

export const WEDNESDAY_1030 = new Date('2026-12-23T05:00:00Z')
export const AWB = 'DLV0000001'

export const makeNdr = (over: Partial<NdrEvent> = {}): NdrEvent => ({
  ndr_id: `NDR-${over.awb ?? AWB}`,
  awb: AWB,
  brand: 'Wakefit',
  reason_code: 'CUSTOMER_NOT_REACHABLE',
  courier_remark: 'Phone switched off',
  attempt_no: 1,
  attempted_at: '2026-12-22T10:00:00Z',
  payment_mode: 'COD',
  cod_amount: 1249,
  customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' },
  address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' },
  items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
  ...over,
})

export interface World {
  clock: FixedClock
  tms: FakeTms
  key: string
  accountId: string
  db: Db
  service: Service
  app: FastifyInstance
  close: () => Promise<void>
  say: (id: string, ...texts: string[]) => Promise<string[]>
  begin: (source?: Source, awb?: string) => Promise<{ id: string; messages: string[] }>
}

export async function makeWorld(options: { ndrs?: NdrEvent[]; provider?: LlmProvider; maxAttempts?: number; random?: () => number } = {}): Promise<World> {
  const clock = new FixedClock(WEDNESDAY_1030)
  const tms = new FakeTms(clock, options.random)
  const tmsBaseUrl = await tms.start()
  const key = tms.createTenant(options.ndrs ?? [makeNdr()])
  const db = openDb(':memory:')
  const service = new Service({
    db,
    clock,
    reader: new LlmReader(options.provider ? [options.provider] : []),
    tmsBaseUrl,
    tms: { backoffMs: 1, maxAttempts: options.maxAttempts ?? 4, limiter: new RateLimiter(100_000) },
    reminderAfterMs: 60 * 60_000,
    handOffAfterMs: 60 * 60_000,
    inrPerUsd: 90,
  })
  const accountId = service.account(key, 'live')
  const app = buildApp({ service, db, clock, evalHooks: true, liveAccountId: accountId, users: new Map([['ritu', 'secret']]) })
  return {
    clock,
    tms,
    key,
    accountId,
    db,
    service,
    app,
    async close() {
      await app.close()
      await tms.stop()
      db.close()
    },
    async say(id, ...texts) {
      let replies: string[] = []
      for (const text of texts) replies = await service.receive(id, text)
      return replies
    },
    begin: (source = 'manual', awb = AWB) => service.start(accountId, awb, source),
  }
}

export const minutes = (n: number) => n * 60_000
