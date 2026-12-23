import { afterEach, describe, expect, it } from 'vitest'
import { AWB, makeNdr, makeWorld, RecordingProvider, type World } from './helpers'

let world: World
afterEach(() => world?.close())

const shipment = () => world.tms.shipment(world.key, AWB)

describe('returning an order', () => {
  for (const [ask, agree] of [
    ['cancel it', 'yes return it'],
    ['cancel kar do', 'haan wapas le jao'],
    ['எனக்கு வேண்டாம், கேன்சல் பண்ணுங்க', 'ஆமா, திருப்பி எடுத்துக்கோங்க'],
  ] as const)
    it(`takes "${agree}" as the yes`, async () => {
      world = await makeWorld()
      const { id } = await world.begin()
      await world.say(id, ask)
      expect(shipment().status).toBe('NDR')
      await world.say(id, agree)
      expect(shipment().status).toBe('RTO_CONFIRMED')
    })

  it('does not return it on a no', async () => {
    world = await makeWorld()
    const { id } = await world.begin()
    await world.say(id, 'cancel it', "no, don't return it")
    expect(shipment().status).toBe('NDR')
  })
})

describe('stopping the rider or the messages', () => {
  for (const [text, optedOut] of [
    ['Stop sending the rider without calling first', false],
    ['stop sending order updates', true],
    ['stop sending me messages about my parcel', true],
    ['मेरा नंबर हटा दीजिए', true],
  ] as const)
    it(`${optedOut ? 'opts out on' : 'keeps chatting after'} "${text}"`, async () => {
      world = await makeWorld({ provider: new RecordingProvider({ intents: ['opt_out'] }) })
      const { id } = await world.begin()
      await world.say(id, text)
      expect(world.service.conversation(id).status === 'opted_out').toBe(optedOut)
    })
})

describe('correcting an address before it is saved', () => {
  for (const [correction, line1] of [
    ['no, plot 19 not 9', 'Plot 19, Sector 12, MG Road'],
    ['9 nahi 19', 'Plot 19, Sector 12, MG Road'],
    ['come at 10 not 9', 'Plot 9, Sector 12, MG Road'],
  ] as const)
    it(`understands "${correction}"`, async () => {
      world = await makeWorld({ ndrs: [makeNdr({ reason_code: 'ADDRESS_ISSUE' })] })
      const { id } = await world.begin()
      await world.say(id, 'Plot 9, Sector 12, MG Road, near City Mall, 400013', 'tomorrow morning', correction)
      const { state } = world.db.prepare('SELECT state FROM conversations WHERE id = ?').get(id) as { state: string }
      expect(JSON.parse(state).draft.address?.line1 ?? shipment().address.line1).toBe(line1)
    })
})

describe('a customer who has moved', () => {
  const begin = async (provider?: RecordingProvider) => {
    world = await makeWorld({ provider })
    return (await world.begin()).id
  }
  const asksForAddress = /full address|poora address|पूरा पता|முழு முகவரி/

  for (const text of [
    'I have shifted to Koramangala, come friday evening',
    'we moved last week, deliver tomorrow morning',
    'main ab Bandra mein rehta hoon, parso subah aana',
    'hum log shift ho gaye hain, kal shaam ko bhejo',
    'मैं अब कोरमंगला में रहता हूँ, कल शाम को आना',
    'நாங்கள் வேளச்சேரிக்கு ஷிப்ட் ஆகிட்டோம், நாளை மாலை வாங்க',
  ])
    it(`is asked for the new address: "${text}"`, async () => {
      const id = await begin()
      const [reply] = await world.say(id, text)
      expect(reply).toMatch(asksForAddress)
    })

  it('gets both the new address and the day they named', async () => {
    const id = await begin()
    await world.say(id, 'I have shifted to Koramangala, come friday evening')
    const [question] = await world.say(id, 'Flat 302, Shanti Residency, near Hanuman Mandir, 400050')
    expect(question).toContain('Flat 302')
    expect(question).toContain('Friday 25 Dec')
    await world.say(id, 'yes')
    expect(shipment().address.line1).toBe('Flat 302, Shanti Residency')
    expect(shipment().next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
  })

  it('is asked when only the model understood it', async () => {
    const id = await begin(new RecordingProvider({ intents: ['address', 'reschedule'], day_offset: 2, slot: 'evening' }))
    expect((await world.say(id, 'honestly my place is no longer the one you have, friday evening works'))[0]).toMatch(asksForAddress)
  })

  it('goes to a person instead of the old address when no new address comes', async () => {
    const id = await begin()
    await world.say(id, 'I have shifted, come friday evening', 'friday evening', 'friday evening please')
    expect(world.service.conversation(id).status).toBe('needs_human')
    expect(shipment().status).toBe('NDR')
  })

  it('can still choose the saved address', async () => {
    const id = await begin()
    await world.say(id, 'I have shifted, come friday evening')
    expect((await world.say(id, 'use the same address'))[0]).toContain('Friday 25 Dec')
  })

  it('is not assumed when somebody is only at home', async () => {
    const id = await begin()
    expect((await world.say(id, 'main subah ghar mein rehta hoon, kal subah aana'))[0]).not.toMatch(asksForAddress)
  })
})
