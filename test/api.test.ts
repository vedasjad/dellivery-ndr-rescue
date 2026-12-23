import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Poller } from '../src/poller'
import { TmsUnavailable } from '../src/tms/client'
import { AWB, makeNdr, makeWorld, type World } from './helpers'

let world: World
beforeEach(async () => {
  world = await makeWorld()
})
afterEach(() => world.close())

const post = (url: string, payload: object, headers = {}) => world.app.inject({ method: 'POST', url, payload, headers })

describe('evaluation hooks', () => {
  it('returns exactly the agreed shape', async () => {
    const start = await post('/api/eval/conversations', { awb: AWB, tms_api_key: world.key })
    expect(start.statusCode).toBe(200)
    expect(start.json()).toEqual({ conversation_id: expect.any(String), messages: [{ text: expect.any(String) }] })
    const id = start.json().conversation_id
    const reply = await post(`/api/eval/conversations/${id}/messages`, { text: 'tomorrow morning' })
    expect(reply.json()).toEqual({ messages: [{ text: expect.any(String) }] })
  })

  it('answers only after the TMS write is done', async () => {
    const { conversation_id: id } = (await post('/api/eval/conversations', { awb: AWB, tms_api_key: world.key })).json()
    await post(`/api/eval/conversations/${id}/messages`, { text: 'tomorrow morning' })
    await post(`/api/eval/conversations/${id}/messages`, { text: 'yes' })
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-24', slot: 'morning' })
  })

  it('starts a fresh chat for the same shipment once the last one was used', async () => {
    const first = (await post('/api/eval/conversations', { awb: AWB, tms_api_key: world.key })).json()
    await post(`/api/eval/conversations/${first.conversation_id}/messages`, { text: 'hello' })
    const second = (await post('/api/eval/conversations', { awb: AWB, tms_api_key: world.key })).json()
    expect(second.conversation_id).not.toBe(first.conversation_id)
    expect(second.messages).toHaveLength(1)
  })

  it('explains what is wrong with a bad request', async () => {
    expect((await post('/api/eval/conversations', { awb: AWB })).statusCode).toBe(400)
    expect((await post('/api/eval/conversations', { awb: AWB, tms_api_key: 'wrong' })).statusCode).toBe(401)
    expect((await post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: world.key })).statusCode).toBe(422)
    expect((await post('/api/eval/conversations/none/messages', { text: 'hi' })).statusCode).toBe(404)
  })
})

describe('ops console', () => {
  const signIn = async () => {
    const response = await post('/api/console/login', { username: 'ritu', password: 'secret' })
    return { cookie: String(response.headers['set-cookie']).split(';')[0]! }
  }

  it('is closed without a login', async () => {
    const { id } = await world.begin()
    for (const url of ['/api/console/me', '/api/console/conversations', `/api/console/conversations/${id}`, '/api/console/metrics'])
      expect((await world.app.inject({ url })).statusCode).toBe(401)
    expect((await post(`/api/console/conversations/${id}/take-over`, {})).statusCode).toBe(401)
    expect((await post('/api/console/login', { username: 'ritu', password: 'nope' })).statusCode).toBe(401)
    expect((await world.app.inject({ url: '/api/console/me', headers: { cookie: 'session=ritu|9999999999999' } })).statusCode).toBe(401)
  })

  it('lets a person take over, fix the shipment and hand back', async () => {
    const headers = await signIn()
    const { id } = await world.begin()
    const path = `/api/console/conversations/${id}`
    expect((await post(`${path}/messages`, { text: 'hi' }, headers)).statusCode).toBe(409)
    await post(`${path}/take-over`, {}, headers)
    expect(await world.say(id, 'tomorrow morning')).toEqual([])

    expect((await post(`${path}/writes`, { action: 'reattempt', date: '2026-12-27', slot: 'morning' }, headers)).statusCode).toBe(409)
    expect((await post(`${path}/writes`, { action: 'reattempt', date: '2026-12-24', slot: 'evening' }, headers)).json()).toEqual({ status: 'confirmed' })
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-24', slot: 'evening' })

    await post(`${path}/release`, {}, headers)
    const detail = (await world.app.inject({ url: path, headers })).json()
    expect(detail).toMatchObject({ status: 'resolved', handled_by: 'agent' })
    expect(detail.customer.phone).not.toContain('91670')
    expect(detail.token).toBeUndefined()
    const types = detail.events.map((e: { type: string }) => e.type)
    for (const type of ['delivery_failed', 'conversation_opened', 'taken_over', 'customer_message', 'write_requested', 'write_confirmed', 'released']) expect(types).toContain(type)
  })

  it('counts contacted, resolved and rescued', async () => {
    world.tms.addNdr(world.key, makeNdr({ awb: 'DLV2', customer: { name: 'A B', phone: '9000000001', preferred_language: 'en' } }))
    const headers = await signIn()
    const a = await world.begin('live')
    await world.begin('live', 'DLV2')
    world.clock.advance(5 * 60_000)
    await world.say(a.id, 'tomorrow morning', 'yes')
    const metrics = (await world.app.inject({ url: '/api/console/metrics', headers })).json()
    expect(metrics.total).toMatchObject({ contacted: 2, replied: 1, resolved: 1, rescued: 1 })
    expect(Math.round(metrics.medianMinutes)).toBe(5)
  })
})

describe('customer chat', () => {
  it('opens only with the secret token', async () => {
    const { id } = await world.begin()
    const { token } = world.service.conversation(id)
    expect((await world.app.inject({ url: `/api/chat/${id}` })).statusCode).toBe(404)
    const chat = await world.app.inject({ url: `/api/chat/${token}` })
    expect(chat.json().messages).toHaveLength(1)
    expect(chat.body).not.toContain('9167021521')
  })
})

describe('poller', () => {
  const many = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => makeNdr({ awb: `P${from + i}`, customer: { name: 'A B', phone: String(9000000000 + from + i), preferred_language: 'en' } }))
  const stored = () => (world.db.prepare('SELECT COUNT(*) AS n FROM shipments').get() as { n: number }).n
  const poller = () => new Poller({ service: world.service, db: world.db, clock: world.clock, accountId: world.accountId, simulated: false })

  it('reads every page even when records close while it is reading', async () => {
    for (const ndr of many(1, 210)) world.tms.addNdr(world.key, ndr)
    const client = world.service.client(world.accountId)
    const original = client.listOpenNdrs.bind(client)
    let closed = 0
    client.listOpenNdrs = async (...args) => {
      const page = await original(...args)
      if (closed < 5) {
        closed += 1
        await client.write(`P${closed}`, 'rto', { reason: 'closed by someone else' }, `other-${closed}`)
      }
      return page
    }
    await poller().sync()
    const missing = many(6, 205).filter((ndr) => !world.db.prepare('SELECT 1 FROM shipments WHERE awb = ?').get(ndr.awb))
    expect(missing).toEqual([])
  })

  it('finds new failures from the last page without reading the rest', async () => {
    for (const ndr of many(1, 210)) world.tms.addNdr(world.key, ndr)
    const p = poller()
    await p.sync()
    const before = stored()
    const client = world.service.client(world.accountId)
    let pages = 0
    const original = client.listOpenNdrs.bind(client)
    client.listOpenNdrs = (...args) => ((pages += 1), original(...args))
    for (const ndr of many(500, 3)) world.tms.addNdr(world.key, ndr)
    await p.sync()
    expect(stored()).toBe(before + 3)
    expect(pages).toBeLessThanOrEqual(2)
  })

  it('goes back for pages it missed when the first sync breaks off', async () => {
    for (const ndr of many(1, 210)) world.tms.addNdr(world.key, ndr)
    const p = poller()
    const client = world.service.client(world.accountId)
    const original = client.listOpenNdrs.bind(client)
    client.listOpenNdrs = async (page, ...rest) => {
      if (page === 3) throw new TmsUnavailable('down')
      return original(page, ...rest)
    }
    await expect(p.sync()).rejects.toThrow()
    client.listOpenNdrs = original
    await p.sync()
    expect(stored()).toBe(211)
  })

  it('contacts each failure once and stays quiet at night', async () => {
    const p = poller()
    await p.sync()
    world.clock.set(new Date('2026-12-23T17:00:00Z'))
    expect(await p.contactNext()).toBe(false)
    world.clock.set(new Date('2026-12-24T05:00:00Z'))
    expect(await p.contactNext()).toBe(true)
    expect(await p.contactNext()).toBe(false)
  })

  it('contacts the customer again when a new attempt fails', async () => {
    const p = poller()
    await p.sync()
    await p.contactNext()
    world.service.saveShipment(world.accountId, makeNdr({ attempt_no: 2, attempted_at: '2026-12-23T04:00:00Z' }))
    expect(await p.contactNext()).toBe(true)
  })
})
