import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AWB, makeWorld, minutes, type World } from './helpers'

let world: World
beforeEach(async () => {
  world = await makeWorld()
})
afterEach(() => world.close())

const events = () => world.tms.shipment(world.key, AWB).timeline.map((e) => e.event)
const bookings = () => events().filter((e) => e === 'REATTEMPT_SCHEDULED').length

describe('write-back', () => {
  it('books once when the TMS saves the write but loses the response', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    let calls = 0
    world.tms.faults = { serverError: 0, lostResponse: 1, droppedConnection: 0 }
    const original = world.service.client(world.accountId).write.bind(world.service.client(world.accountId))
    world.service.client(world.accountId).write = async (...args) => {
      calls += 1
      setTimeout(() => (world.tms.faults.lostResponse = 0), 0)
      return original(...args)
    }
    const [reply] = await world.say(id, 'yes')
    expect(calls).toBe(1)
    expect(reply).toContain('Thursday 24 Dec')
    expect(bookings()).toBe(1)
    expect(world.tms.writes(world.key)).toHaveLength(1)
  })

  it('books once when the connection drops after the write is saved', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    world.tms.faults.droppedConnection = 1
    setTimeout(() => (world.tms.faults.droppedConnection = 0), 1)
    await world.say(id, 'yes')
    if (world.service.writeBack.pending().length > 0) {
      world.tms.faults.droppedConnection = 0
      await world.service.tick()
    }
    expect(bookings()).toBe(1)
    expect(world.service.conversation(id).status).toBe('resolved')
  })

  it('keeps the write when the TMS stays down, then finishes it with the same key', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    world.tms.faults.lostResponse = 1
    const [reply] = await world.say(id, 'yes')
    expect(reply).not.toContain('Done')
    expect(world.service.writeBack.pending()).toHaveLength(1)
    expect(world.service.conversation(id).status).toBe('active')

    world.tms.faults.lostResponse = 0
    world.clock.advance(minutes(1))
    await world.service.tick()
    expect(world.service.writeBack.pending()).toHaveLength(0)
    expect(bookings()).toBe(1)
    expect(world.service.conversation(id).status).toBe('resolved')
    const last = world.db.prepare('SELECT text FROM messages WHERE conversation_id = ? ORDER BY id DESC').get(id) as { text: string }
    expect(last.text).toContain('Done')
  })

  it('does not book again when the customer repeats yes', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning', 'yes', 'yes', 'ok', 'tomorrow morning', 'yes')
    expect(bookings()).toBe(1)
  })

  it('handles two messages sent at the same moment one after the other', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    await Promise.all([world.service.receive(id, 'yes'), world.service.receive(id, 'yes')])
    expect(bookings()).toBe(1)
  })

  it('uses a new key when the customer changes the booking', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning', 'yes', 'make it Friday evening', 'yes')
    const keys = world.tms.writes(world.key).map((w) => w.key)
    expect(new Set(keys).size).toBe(2)
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
  })

  it('saves the new booking when the customer goes back to an earlier choice', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning', 'yes', 'make it Friday evening', 'yes', 'no, tomorrow morning', 'yes')
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-24', slot: 'morning' })
  })

  it('never reuses a key across shipments', async () => {
    const other = 'DLV0000002'
    const { makeNdr } = await import('./helpers')
    world.tms.addNdr(world.key, makeNdr({ awb: other }))
    const a = await world.begin()
    const b = await world.begin('manual', other)
    await world.say(a.id, 'tomorrow morning', 'yes')
    await world.say(b.id, 'tomorrow evening', 'yes')
    expect(world.tms.shipment(world.key, AWB).next_attempt?.slot).toBe('morning')
    expect(world.tms.shipment(world.key, other).next_attempt?.slot).toBe('evening')
  })

  it('hands over when the shipment was changed outside the chat', async () => {
    const { id } = await world.begin()
    world.clock.advance(minutes(30))
    world.tms.shipment(world.key, AWB).status = 'RTO_CONFIRMED'
    await world.say(id, 'tomorrow morning', 'yes')
    expect(world.service.conversation(id).status).toBe('needs_human')
    expect(bookings()).toBe(0)
  })

  it('does not tell the customer it is done when the TMS answers for another shipment', async () => {
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    const client = world.service.client(world.accountId)
    const original = client.write.bind(client)
    client.write = async (...args) => ({ ...(await original(...args)), awb: 'DLV9999999' })
    const [reply] = await world.say(id, 'yes')
    expect(reply).not.toContain('Done')
    expect(world.service.conversation(id).status).toBe('needs_human')
  })
})
