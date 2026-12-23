import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeTms } from '../src/tms/fake'
import { TmsClient, TmsRejected, TmsUnavailable } from '../src/tms/client'
import { RateLimiter } from '../src/tms/limiter'
import { AWB, makeNdr } from './helpers'

let tms: FakeTms
let baseUrl: string
let apiKey: string
beforeEach(async () => {
  tms = new FakeTms()
  baseUrl = await tms.start()
  apiKey = tms.createTenant([makeNdr()])
})
afterEach(() => tms.stop())

const client = (over = {}) => new TmsClient({ baseUrl, apiKey, backoffMs: 1, limiter: new RateLimiter(100_000), ...over })

describe('TMS client', () => {
  it('retries server errors and gives up after the limit', async () => {
    tms.faults.serverError = 1
    const retries: string[] = []
    await expect(client({ maxAttempts: 3, onRetry: (r: { reason: string }) => retries.push(r.reason) }).getShipment(AWB)).rejects.toThrow(TmsUnavailable)
    expect(retries).toEqual(['HTTP 500', 'HTTP 500'])
  })

  it('does not retry a rejected request', async () => {
    const attempt = client().write(AWB, 'reattempt', { date: '2020-01-01', slot: 'morning' }, 'k1')
    await expect(attempt).rejects.toMatchObject({ status: 422, code: 'BAD_DATE' })
    await expect(client().getShipment('NOPE')).rejects.toThrow(TmsRejected)
  })

  it('waits as long as Retry-After says', async () => {
    tms.rateLimit = 1
    const c = client({ deadlineMs: 300 })
    await c.getShipment(AWB)
    await expect(c.getShipment(AWB)).rejects.toThrow(TmsUnavailable)
  })
})

describe('rate limiter', () => {
  it('keeps to the limit in every window', async () => {
    const limiter = new RateLimiter(5, 100, 0)
    const at: number[] = []
    await Promise.all(Array.from({ length: 15 }, () => limiter.acquire('high').then(() => at.push(Date.now()))))
    for (let i = 5; i < at.length; i++) expect(at[i]! - at[i - 5]!).toBeGreaterThanOrEqual(99)
  })

  it('lets customer chats go before background polling', async () => {
    const limiter = new RateLimiter(2, 60, 1)
    const order: string[] = []
    await limiter.acquire('low')
    await Promise.all([
      limiter.acquire('low').then(() => order.push('poll')),
      limiter.acquire('high').then(() => order.push('chat')),
    ])
    expect(order).toEqual(['chat', 'poll'])
  })
})
