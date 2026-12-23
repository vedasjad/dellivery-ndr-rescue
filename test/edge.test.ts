import { afterEach, describe, expect, it } from 'vitest'
import type { Completion, LlmProvider } from '../src/agent/llm'
import { AWB, makeNdr, makeWorld, minutes, RecordingProvider, type World } from './helpers'

let world: World
afterEach(() => world?.close())

const shipment = (awb = AWB) => world.tms.shipment(world.key, awb)
const bookings = () => shipment().timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').map((e) => e.detail)
const texts = (id: string, author = 'agent') =>
  (world.db.prepare('SELECT text FROM messages WHERE conversation_id = ? AND author = ? ORDER BY id').all(id, author) as { text: string }[]).map((m) => m.text)

class SlowProvider extends RecordingProvider implements LlmProvider {
  release = () => {}
  private readonly gate = new Promise<void>((resolve) => (this.release = resolve))
  async complete(system: string, user: string): Promise<Completion> {
    await this.gate
    return super.complete(system, user)
  }
}
const UNCLEAR = 'well honestly tomorrow morning suits my schedule'
const soon = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('messages that arrive at a bad moment', () => {
  it('does not take a yes that was sent before the question was shown', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    const first = world.service.receive(id, 'cancel it')
    world.clock.advance(0)
    const second = world.service.receive(id, 'cancel kar do')
    world.clock.advance(1000)
    await Promise.all([first, second])
    expect(shipment().status).toBe('NDR')
  })

  it('does not return the order when the same message is delivered twice', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'cancel it')
    world.clock.advance(1000)
    await world.say(id, 'cancel it')
    expect(shipment().status).toBe('NDR')
    world.clock.advance(1000)
    await world.say(id, 'yes')
    expect(shipment().status).toBe('RTO_CONFIRMED')
  })

  it('handles a message with the same id only once', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    const first = await world.service.receive(id, 'tomorrow morning', 'm1')
    expect(first).toHaveLength(1)
    expect(await world.service.receive(id, 'tomorrow morning', 'm1')).toEqual(first)
    expect(texts(id, 'customer')).toHaveLength(1)
  })

  it('sends nothing after STOP, even when an earlier message is still being read', async () => {
    const provider = new SlowProvider({ day_offset: 1, slot: 'morning' })
    world = await makeWorld({ provider })
    const { id } = await world.begin()
    const slow = world.service.receive(id, UNCLEAR)
    await soon()
    const stop = world.service.receive(id, 'STOP')
    provider.release()
    expect(await slow).toEqual([])
    expect((await stop)[0]).toContain('opted out')
  })

  it('leaves the chat to a person who takes over while a message is being read', async () => {
    const provider = new SlowProvider({ day_offset: 1, slot: 'morning' })
    world = await makeWorld({ provider })
    const { id } = await world.begin()
    const slow = world.service.receive(id, UNCLEAR)
    await soon()
    world.service.takeOver(id, 'ritu')
    provider.release()
    expect(await slow).toEqual([])
  })

  it('hands over instead of failing when something unexpected breaks', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    world.service.client(world.accountId).getPincode = async () => {
      throw new Error('unexpected')
    }
    const [reply] = await world.say(id, 'Flat 302, Shanti Residency, near Hanuman Mandir, 400050')
    expect(reply).toBeTruthy()
    expect(world.service.conversation(id).status).toBe('needs_human')
  })

  it('answers a message that a restart interrupted', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    world.clock.advance(1000)
    const at = world.clock.now().toISOString()
    world.db.prepare(`INSERT INTO messages (conversation_id, author, text, at) VALUES (?, 'customer', 'tomorrow morning', ?)`).run(id, at)
    world.db.prepare('UPDATE conversations SET last_customer_at = ?, first_reply_at = ? WHERE id = ?').run(at, at, id)
    world.clock.advance(minutes(2))
    await world.service.tick()
    expect(texts(id).at(-1)).toContain('Thursday 24 Dec')
    const { length } = texts(id)
    world.clock.advance(minutes(2))
    await world.service.tick()
    expect(texts(id)).toHaveLength(length)
  })
})

describe('time that passes', () => {
  it('does not book a slot that is over by the time the customer says yes', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'today morning')
    world.clock.advance(minutes(180))
    const [reply] = await world.say(id, 'yes')
    expect(bookings()).toEqual([])
    expect(reply).not.toContain('Done')
    await world.say(id, 'tomorrow morning', 'yes')
    expect(bookings()).toEqual(['2026-12-24 morning'])
  })

  it('does not book a waiting write whose slot is over', async () => {
    world = await makeWorld({ maxAttempts: 2 })
    const { id } = await world.begin()
    await world.say(id, 'today morning')
    world.tms.faults.serverError = 1
    await world.say(id, 'yes')
    world.clock.advance(minutes(180))
    world.tms.faults.serverError = 0
    await world.service.tick()
    expect(bookings()).toEqual([])
    expect(world.service.writeBack.pending()).toHaveLength(0)
    expect(world.service.conversation(id).status).toBe('active')
    expect(texts(id).at(-1)).toContain('Thursday 24 Dec')
  })

  it('confirms a waiting write that was saved before its slot was over', async () => {
    world = await makeWorld({ maxAttempts: 2 })
    const { id } = await world.begin()
    await world.say(id, 'today morning')
    world.tms.faults.lostResponse = 1
    await world.say(id, 'yes')
    world.clock.advance(minutes(180))
    world.tms.faults.lostResponse = 0
    await world.service.tick()
    expect(bookings()).toEqual(['2026-12-23 morning'])
    expect(world.service.conversation(id).status).toBe('resolved')
  })
})

describe('the TMS is down', () => {
  it('keeps the newest choice, not the first one', async () => {
    world = await makeWorld({ maxAttempts: 2 })
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    world.tms.faults.serverError = 1
    await world.say(id, 'yes', 'make it Friday evening', 'yes')
    world.tms.faults.serverError = 0
    await world.service.tick()
    await world.service.tick()
    expect(shipment().next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
    expect(bookings()).toEqual(['2026-12-25 evening'])
  })

  it('goes back to an earlier saved booking when the newer one may have been saved', async () => {
    world = await makeWorld({ maxAttempts: 2 })
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning', 'yes', 'make it Friday evening')
    world.tms.faults.lostResponse = 1
    await world.say(id, 'yes', 'no, tomorrow morning')
    world.tms.faults.lostResponse = 0
    await world.say(id, 'yes')
    expect(shipment().next_attempt).toEqual({ date: '2026-12-24', slot: 'morning' })
  })

  it('saves the desk booking last when the desk and the customer choose at the same time', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    const client = world.service.client(world.accountId)
    const original = client.write.bind(client)
    client.write = async (...args) => (await soon(), original(...args))
    const yes = world.service.receive(id, 'yes')
    world.service.takeOver(id, 'ritu')
    const desk = world.service.humanWrite(id, 'ritu', { action: 'reattempt', payload: { date: '2026-12-25', slot: 'evening' } })
    await Promise.all([yes, desk])
    expect(shipment().next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
    expect(world.service.conversation(id).status).toBe('resolved')
  })

  it('keeps the customer in the queue when a late save succeeds after they asked for a person', async () => {
    world = await makeWorld({ maxAttempts: 2 })
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    world.tms.faults.serverError = 1
    await world.say(id, 'yes', 'I want to talk to a person')
    world.tms.faults.serverError = 0
    await world.service.tick()
    expect(bookings()).toHaveLength(1)
    expect(world.service.conversation(id).status).toBe('needs_human')
  })

  it('tells the desk when a save has waited for half an hour', async () => {
    world = await makeWorld({ maxAttempts: 1 })
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    world.tms.faults.serverError = 1
    await world.say(id, 'yes')
    world.clock.advance(minutes(31))
    await world.service.tick()
    expect(world.service.conversation(id).status).toBe('needs_human')
    expect(world.service.writeBack.pending()).toHaveLength(1)
  })
})

describe('more than one chat', () => {
  it('stops every open chat of a phone number that said STOP', async () => {
    world = await makeWorld({ ndrs: [makeNdr(), makeNdr({ awb: 'DLV2' })] })
    const a = await world.begin('live')
    const b = await world.begin('live', 'DLV2')
    await world.say(a.id, 'STOP')
    world.clock.advance(minutes(61))
    await world.service.tick()
    expect(texts(b.id)).toHaveLength(1)
    expect(world.service.conversation(b.id).status).toBe('opted_out')
  })

  it('never sends two writes for one shipment at the same time', async () => {
    world = await makeWorld()
    const a = await world.begin()
    await world.say(a.id, 'tomorrow morning')
    const b = await world.begin()
    await world.say(b.id, 'tomorrow morning')
    const client = world.service.client(world.accountId)
    const original = client.write.bind(client)
    let running = 0
    let most = 0
    client.write = async (...args) => {
      most = Math.max(most, ++running)
      await soon()
      return original(...args).finally(() => running--)
    }
    await Promise.all([world.say(a.id, 'yes'), world.say(b.id, 'yes')])
    expect(most).toBe(1)
    expect(bookings()).toHaveLength(1)
  })

  it('closes the old chat when a new attempt fails, so nobody is reminded twice', async () => {
    world = await makeWorld()
    const a = await world.begin('live')
    await world.say(a.id, 'hmm')
    world.service.saveShipment(world.accountId, makeNdr({ attempt_no: 2, attempted_at: '2026-12-23T04:00:00Z' }))
    const b = await world.begin('live')
    expect(b.id).not.toBe(a.id)
    world.clock.advance(minutes(61))
    await world.service.tick()
    expect(world.service.conversation(a.id).status).toBe('closed')
  })

  it('does not contact a customer whose parcel was already fixed in the TMS', async () => {
    world = await makeWorld()
    shipment().status = 'REATTEMPT_SCHEDULED'
    expect((await world.begin('live')).messages).toEqual([])
  })

  it('hands over when the desk returned a parcel that the agent had booked', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning', 'yes')
    shipment().status = 'RTO_CONFIRMED'
    world.clock.advance(minutes(30))
    await world.say(id, 'make it Friday evening', 'yes')
    expect(bookings()).toHaveLength(1)
    expect(world.service.conversation(id).status).toBe('needs_human')
  })
})

describe('a storm of messages', () => {
  it('ends with one state the TMS agrees with, for 40 chats at once on a failing TMS', async () => {
    const ndrs = Array.from({ length: 40 }, (_, i) => makeNdr({ awb: `DLV9${String(i).padStart(4, '0')}` }))
    let seed = 7
    world = await makeWorld({ ndrs, maxAttempts: 3, random: () => (seed = (seed * 16807) % 2147483647) / 2147483647 })
    const chats = await Promise.all(ndrs.map((ndr) => world.begin('manual', ndr.awb)))
    world.tms.faults = { serverError: 0.3, lostResponse: 0.3, droppedConnection: 0.1 }
    await Promise.all(chats.map(({ id }) => Promise.all(['tomorrow morning', 'yes', 'yes'].map((text, i) => world.service.receive(id, text, `m${i}`)))))
    await Promise.all(chats.map(({ id }) => world.service.receive(id, 'yes', 'm1')))
    await Promise.all([...chats.map(({ id }) => world.service.receive(id, 'yes', 'm3')), world.service.tick()])
    world.tms.faults = { serverError: 0, lostResponse: 0, droppedConnection: 0 }
    await world.service.tick()
    expect(world.service.writeBack.pending()).toHaveLength(0)
    for (const [i, { awb }] of ndrs.entries()) {
      const booked = shipment(awb).timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')
      expect(booked, awb).toHaveLength(1)
      expect(world.service.conversation(chats[i]!.id).status).toBe('resolved')
      expect(texts(chats[i]!.id, 'customer')).toHaveLength(4)
    }
  })
})

describe('odd input', () => {
  it('reads a very long message quickly', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    const started = Date.now()
    for (const unit of ['stop sending a b ', 'no 9 not ', '1', 'மெ ', 'aaaa,'] ) await world.say(id, unit.repeat(Math.floor(60_000 / unit.length)))
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('answers empty and emoji messages', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'tomorrow morning')
    expect((await world.say(id, '👍'))[0]).toContain('Done')
    expect((await world.say(id, ''))[0]).toBeTruthy()
  })
})
