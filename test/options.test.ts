import { afterEach, describe, expect, it } from 'vitest'
import type { Completion, LlmProvider } from '../src/agent/llm'
import { MAX_BUTTONS, MAX_LABEL, CHAT_UI, type ChatOptions } from '../src/agent/options'
import type { NdrEvent } from '../src/types'
import { composeAddress } from '../web/src/compose'
import { AWB, makeNdr, makeWorld, type World } from './helpers'

let world: World
afterEach(() => world?.close())

class NeverAsked implements LlmProvider {
  readonly model = 'never'
  asked: string[] = []
  async complete(_system: string, user: string): Promise<Completion> {
    this.asked.push(user)
    throw new Error('not expected')
  }
}

const LANGUAGES = ['en', 'hinglish', 'hi', 'ta'] as const

async function open(reason_code: NdrEvent['reason_code'], language: (typeof LANGUAGES)[number]) {
  const provider = new NeverAsked()
  world = await makeWorld({ provider, ndrs: [makeNdr({ reason_code })] })
  const { id } = await world.begin()
  world.db.prepare('UPDATE conversations SET language = ? WHERE id = ?').run(language, id)
  const options = (): ChatOptions => {
    const found = world.service.chatOptions(world.service.conversation(id))!
    expect(found.buttons.length).toBeLessThanOrEqual(MAX_BUTTONS)
    for (const { label } of found.buttons) expect([...label].length, label).toBeLessThanOrEqual(MAX_LABEL)
    return found
  }
  const tap = async (text: string) => {
    await world.say(id, text)
    expect(provider.asked, `model asked about "${text}"`).toEqual([])
    expect(world.service.conversation(id).language).toBe(language)
  }
  return { id, options, tap, shipment: () => world.tms.shipment(world.key, AWB) }
}

describe.each(LANGUAGES)('tapping through the chat in %s', (language) => {
  it('books any day and time that is offered', async () => {
    const chat = await open('CUSTOMER_NOT_REACHABLE', language)
    const { days } = chat.options()
    expect(days.map((day) => day.slots.length)).toEqual([3, 3, 3, 3])
    for (const text of days.flatMap((day) => day.slots.map((slot) => slot.text))) {
      await chat.tap(text)
      expect(chat.options().buttons).toHaveLength(2)
    }
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().next_attempt).toEqual({ date: '2026-12-26', slot: 'evening' })
  })

  it('changes a choice before it is saved', async () => {
    const chat = await open('CUSTOMER_NOT_REACHABLE', language)
    await chat.tap(chat.options().days[1]!.slots[0]!.text)
    await chat.tap(chat.options().buttons[1]!.text)
    expect(chat.shipment().next_attempt).toBeNull()
    await chat.tap(chat.options().days[2]!.slots[1]!.text)
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().next_attempt).toEqual({ date: '2026-12-25', slot: 'afternoon' })
  })

  it('saves the address from the form, then the time', async () => {
    const chat = await open('ADDRESS_ISSUE', language)
    expect(chat.options().addressForm).toBe(true)
    await chat.tap(composeAddress({ house: 'Flat 302, Shanti Residency', street: 'Hill Road', landmark: 'Hanuman Mandir', pincode: '400050' }))
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().address).toMatchObject({ landmark: 'Hanuman Mandir', pincode: '400050' })
    expect(chat.shipment().address.line1).toContain('302')
    await chat.tap(chat.options().days[1]!.slots[2]!.text)
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().next_attempt).toEqual({ date: '2026-12-24', slot: 'evening' })
  })

  it('keeps an address that is already correct', async () => {
    const chat = await open('ADDRESS_ISSUE', language)
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.options().days.length).toBeGreaterThan(0)
  })

  it('switches to online payment', async () => {
    const chat = await open('COD_NOT_READY', language)
    await chat.tap(chat.options().buttons[0]!.text)
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().payment_link).toBeTruthy()
  })

  it('returns the order only after a second tap', async () => {
    const chat = await open('CUSTOMER_REFUSED', language)
    await chat.tap(chat.options().buttons.at(-1)!.text)
    expect(chat.shipment().status).toBe('NDR')
    await chat.tap(chat.options().buttons[0]!.text)
    expect(chat.shipment().status).toMatch(/RTO/)
  })

  it('reaches a person and then hides the buttons', async () => {
    const chat = await open('CUSTOMER_NOT_REACHABLE', language)
    await chat.tap(CHAT_UI[language].personText!)
    expect(world.service.conversation(chat.id).status).toBe('needs_human')
    expect(world.service.chatOptions(world.service.conversation(chat.id))).toBeNull()
  })
})
