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
