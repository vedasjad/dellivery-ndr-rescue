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

  it('sorts chats into queues and hands out the longest wait first', async () => {
    for (const awb of ['DLV2', 'DLV3', 'DLV4']) world.tms.addNdr(world.key, makeNdr({ awb, customer: { name: awb, phone: `90000000${awb.slice(3)}1`, preferred_language: 'en' } }))
    const headers = await signIn()
    const list = async (queue: string) => (await world.app.inject({ url: `/api/console/conversations?queue=${queue}`, headers })).json()
    const [first, second, , fixed] = [await world.begin(), await world.begin('live', 'DLV2'), await world.begin('live', 'DLV3'), await world.begin('live', 'DLV4')]
    await world.say(second.id, 'I want to talk to a person')
    world.clock.advance(5 * 60_000)
    await world.say(first.id, 'I already received this order')
    await world.say(fixed.id, 'tomorrow morning', 'yes')

    const waiting = await list('waiting')
    expect(waiting.counts).toEqual({ waiting: 2, mine: 0, agent: 1, done: 1, all: 4 })
    expect(waiting.rows.map((row: { id: string }) => row.id)).toEqual([second.id, first.id])
    expect(waiting.oldestWaiting).toBe(waiting.rows[0].waiting_since)

    expect((await post('/api/console/next', {}, headers)).json()).toEqual({ id: second.id })
    expect((await post('/api/console/next', {}, headers)).json()).toEqual({ id: first.id })
    expect((await post('/api/console/next', {}, headers)).json()).toEqual({ id: null })
    expect((await list('mine')).counts).toEqual({ waiting: 0, mine: 2, agent: 1, done: 1, all: 4 })
  })

  it('briefs the person and closes the case with a reason', async () => {
    const headers = await signIn()
    const { id } = await world.begin('live')
    await world.say(id, 'tomorrow morning', 'actually connect me to a person')
    const path = `/api/console/conversations/${id}`
    const detail = async () => (await world.app.inject({ url: path, headers })).json()
    const open = await detail()
    expect(open).toMatchObject({ status: 'needs_human', waiting_since: expect.any(String), wanted: { date: '2026-12-24', slot: 'morning' } })
    expect(open.brief.advice).toContain('ask what they need')
    expect(open.brief.facts).toContainEqual({ name: 'Saved so far', value: 'Nothing yet' })
    expect(open.bookable.map((day: { date: string }) => day.date)).toEqual(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'])

    expect((await post(`${path}/finish`, { reason: 'Passed to the brand' }, headers)).statusCode).toBe(409)
    await post(`${path}/take-over`, {}, headers)
    expect((await post(`${path}/finish`, { reason: 'because' }, headers)).statusCode).toBe(400)
    const before = (await detail()).messages.length
    expect((await post(`${path}/finish`, { reason: 'Passed to the brand' }, headers)).statusCode).toBe(200)
    const closed = await detail()
    expect(closed).toMatchObject({ status: 'closed', status_reason: 'Passed to the brand', handled_by: 'agent' })
    expect(closed.messages).toHaveLength(before)
    expect(world.tms.shipment(world.key, AWB).next_attempt).toBeFalsy()
  })

  it('keeps a chat with the person who fixed it until they give it back', async () => {
    const headers = await signIn()
    const { id } = await world.begin('live')
    await post(`/api/console/conversations/${id}/take-over`, {}, headers)
    await post(`/api/console/conversations/${id}/writes`, { action: 'reattempt', date: '2026-12-24', slot: 'evening' }, headers)
    const counts = async () => (await world.app.inject({ url: '/api/console/conversations', headers })).json().counts
    expect(await counts()).toMatchObject({ mine: 1, done: 0 })
    await post(`/api/console/conversations/${id}/release`, {}, headers)
    expect(await counts()).toMatchObject({ mine: 0, done: 1 })
  })

  it('asks before one person takes a chat from another', async () => {
    const headers = await signIn()
    const { id } = await world.begin()
    world.service.takeOver(id, 'ops')
    const refused = await post(`/api/console/conversations/${id}/take-over`, {}, headers)
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.message).toContain('ops')
    expect((await post(`/api/console/conversations/${id}/release`, {}, headers)).statusCode).toBe(409)
    expect((await post(`/api/console/conversations/${id}/take-over`, { from: 'ops' }, headers)).statusCode).toBe(200)
    expect(world.service.conversation(id).handled_by).toBe('ritu')
  })

  it('puts unsolved cases back in the queue with their old waiting time', async () => {
    const headers = await signIn()
    const { id } = await world.begin('live')
    await world.say(id, 'I want to talk to a person')
    const waiting = async () => (await world.app.inject({ url: '/api/console/conversations?queue=waiting', headers })).json()
    const since = (await waiting()).rows[0].waiting_since
    world.clock.advance(10 * 60_000)
    await post('/api/console/next', {}, headers)
    expect((await world.app.inject({ url: '/api/console/me', headers })).json().holding).toBe(1)
    expect((await post('/api/console/release-all', {}, headers)).json()).toEqual({ released: 1 })
    expect((await waiting()).rows).toMatchObject([{ id, status: 'needs_human', handled_by: 'agent', waiting_since: since }])
  })

  it('keeps a customer in the queue while they wait, until the agent solves it', async () => {
    const { id } = await world.begin('live')
    await world.say(id, 'I want to talk to a person', 'hello?')
    expect(world.service.conversation(id)).toMatchObject({ status: 'needs_human', status_reason: 'Customer asked for a person' })
    await world.say(id, 'ok just come tomorrow morning', 'yes')
    expect(world.service.conversation(id).status).toBe('resolved')
  })

  it('shows the desk an English version of what the customer reads', async () => {
    await world.close()
    world = await makeWorld({ ndrs: [makeNdr({ customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'ta' } })] })
    const headers = await signIn()
    const { id } = await world.begin()
    const { messages, replies } = (await world.app.inject({ url: `/api/console/conversations/${id}`, headers })).json()
    expect(messages[0].text).toMatch(/[\u0b80-\u0bff]/)
    expect(messages[0].gloss).toMatch(/^[^\u0b80-\u0bff]+$/)
    await post(`/api/console/conversations/${id}/take-over`, {}, headers)
    await post(`/api/console/conversations/${id}/messages`, { text: replies[0].text }, headers)
    const after = (await world.app.inject({ url: `/api/console/conversations/${id}`, headers })).json()
    expect(after.messages.at(-1)).toMatchObject({ author: 'human:ritu', text: replies[0].text, gloss: replies[0].gloss })
  })

  it('counts contacted, resolved and rescued', async () => {
    world.tms.addNdr(world.key, makeNdr({ awb: 'DLV2', customer: { name: 'A B', phone: '9000000001', preferred_language: 'en' } }))
    const headers = await signIn()
    const a = await world.begin('live')
    await world.begin('live', 'DLV2')
    world.clock.advance(5 * 60_000)
    await world.say(a.id, 'tomorrow morning', 'yes')
    const metrics = (await world.app.inject({ url: '/api/console/metrics', headers })).json()
    expect(metrics.total).toMatchObject({ contacted: 2, replied: 1, resolved: 1, rescued: 1, in_time: 0, late_from_tms: 2, waiting: 0 })
    expect(Math.round(metrics.medianMinutes)).toBe(5)
    world.db.prepare(`UPDATE conversations SET simulated = 1 WHERE awb = 'DLV2'`).run()
    expect((await world.app.inject({ url: '/api/console/metrics?source=real', headers })).json().total).toMatchObject({ contacted: 1, rescued: 1 })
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

  it('shows what the agent does only in demo chats', async () => {
    world.tms.addNdr(world.key, makeNdr({ awb: 'DLV2', customer: { name: 'A B', phone: '9000000001', preferred_language: 'en' } }))
    const chat = async (id: string) => (await world.app.inject({ url: `/api/chat/${world.service.conversation(id).token}` })).json()
    expect((await chat((await world.begin('manual')).id)).steps.length).toBeGreaterThan(0)
    expect((await chat((await world.begin('live', 'DLV2')).id)).steps).toBeNull()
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

  it('does not read everything again after a restart', async () => {
    for (const ndr of many(1, 210)) world.tms.addNdr(world.key, ndr)
    const first = poller()
    const seen: unknown[] = []
    const client = world.service.client(world.accountId)
    const original = client.listOpenNdrs.bind(client)
    client.listOpenNdrs = (...args) => (seen.push(first.firstRead), original(...args))
    await first.sync()
    expect(seen.at(-1)).toEqual({ done: 4, total: 5 })
    expect(first.firstRead).toBeNull()
    seen.length = 0
    const second = poller()
    expect(second.lastSyncAt).toBe(first.lastSyncAt)
    await second.sync()
    expect(seen.length).toBeLessThanOrEqual(2)
  })

  it('goes back for pages it missed when a later sync breaks off', async () => {
    for (const ndr of many(1, 60)) world.tms.addNdr(world.key, ndr)
    await poller().sync()
    for (const ndr of many(300, 120)) world.tms.addNdr(world.key, ndr)
    const client = world.service.client(world.accountId)
    const original = client.listOpenNdrs.bind(client)
    let calls = 0
    client.listOpenNdrs = async (...args) => {
      if (++calls === 3) throw new TmsUnavailable('down')
      return original(...args)
    }
    const p = poller()
    await expect(p.sync()).rejects.toThrow()
    expect(p.failing).toBe(true)
    client.listOpenNdrs = original
    await poller().sync()
    expect(stored()).toBe(181)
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
