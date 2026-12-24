import { existsSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { ALL_REPLIES, type ReplyKey, type Say } from '../src/agent/replies'
import { openingLines } from '../src/api/call'
import type { NdrEvent } from '../src/types'
import { recordings, script, spokenLines, spokenText, VOICE_DIR, VOICE_LANGS } from '../src/voice/script'
import { asksToRepeat, isEcho, isReadable, spokenLanguage } from '../src/voice/talk'
import { version } from '../src/voice/voices'
import { Endpointer, resample, toWav } from '../web/src/speech'
import { isOptOut } from '../src/agent/rules'
import { AWB, FakeListener, makeNdr, makeWorld, RecordingProvider, type World } from './helpers'

let world: World
afterEach(() => world?.close())

const RATE = 48_000
const BLOCK = 960
const tone = (seconds: number, loud = 0.2, rate = RATE) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.sin(i / 20) * loud)
const wav = async (seconds = 1) => Buffer.from(await toWav(tone(seconds), RATE).arrayBuffer())

describe('the spoken script', () => {
  const vars: Partial<Record<ReplyKey, Say['vars']>> = {
    line_slot: { date: '@date:2026-12-25', slot: '@slot:evening' },
    done_reattempt: { date: '@date:2026-12-24', slot: '@slot:morning' },
    already_set: { date: '@date:2026-12-26', slot: '@slot:afternoon' },
    ask_slot: { date: '@date:2026-12-23', slots: '@slots:afternoon,evening' },
    ask_day: { slot: '@slot:evening', days: '@days:2026-12-23,2026-12-24,2026-12-25,2026-12-26' },
  }
  const usual = { days: '@days:2026-12-24,2026-12-25,2026-12-26' }

  it.each(VOICE_LANGS)('has words for every reply in %s', (lang) => {
    for (const ndr of [makeNdr(), makeNdr({ brand: 'New Brand', cod_amount: 777, items: [{ sku: 'X', name: 'Umbrella', qty: 1 }] })]) {
      for (const key of Object.keys(ALL_REPLIES) as ReplyKey[]) {
        const lines = spokenLines([{ key, vars: vars[key] ?? usual }], ndr)
        expect(lines.length, key).toBeGreaterThan(0)
        for (const line of lines) expect(spokenText(line, lang), `${key}: ${line}`).toBeTruthy()
      }
    }
  })

  it('writes Hindi and Tamil in their own script, so the voice does not read them as English', () => {
    for (const [id, line] of script()) {
      expect(line.hi, id).toMatch(/^[\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]+$/u)
      expect(line.ta, id).toMatch(/^[\p{Script=Tamil}\p{Script=Common}\p{Script=Inherited}]+$/u)
    }
  })

  it('never says a name, a phone number or an address', () => {
    const ndr = makeNdr({ reason_code: 'ADDRESS_ISSUE' })
    const says = (Object.keys(ALL_REPLIES) as ReplyKey[]).map((key): Say => ({ key, vars: { ...usual, ...vars[key], address: '108, Civil Lines', pincode: '400013', name: 'Kavya' } }))
    const words = spokenLines(says, ndr).map((id) => spokenText(id, 'en')).join(' ')
    for (const secret of ['Kavya', 'Sharma', '9167021521', 'Civil', '108', '400013', 'Mumbai']) expect(words).not.toContain(secret)
  })

  it('has a recording for every line, made from the words and the voice in use now', () => {
    const missing = [...script()].flatMap(([id, line]) =>
      VOICE_LANGS.filter((lang) => {
        const file = new URL(`${lang}/${id}.mp3`, VOICE_DIR)
        return !existsSync(file) || recordings()[id]?.[lang] !== version(line[lang], lang, readFileSync(file))
      }).map((lang) => `${lang} ${id}`),
    )
    expect(missing).toEqual([])
  })
})

describe('listening to a customer', () => {
  it.each([
    ['Sorry, can you repeat that?', true],
    ['Hello?', true],
    ['फिर से बोलिए', true],
    ['क्या बोला आपने?', true],
    ['இன்னொரு தடவை சொல்லுங்க', true],
    ['Tomorrow morning', false],
    ['फिर कल शाम को ले आना', false],
    ['क्या कल आ सकते हैं?', false],
    ['நாளைக்கு காலையில', false],
  ])('knows when to say it again: %s', (text, expected) => expect(asksToRepeat(text)).toBe(expected))

  it.each([
    ['Stop calling me.', true],
    ['Please stop calling, I am busy', true],
    ["Don't call me.", true],
    ["No, don't call me again!", true],
    ["Don't call or message me", true],
    ['call mat karo', true],
    ['मुझे कॉल मत करो।', true],
    ['फ़ोन करना बंद करो', true],
    ['எனக்கு கால் பண்ணாதீங்க', true],
    ['ஸ்டாப்.', true],
    ['स्टॉप कर दो', true],
    ['stop calling the watchman, call me instead', false],
    ["Don't call me, message me", false],
    ["Don't call tomorrow morning, just come", false],
    ['कल सुबह फ़ोन मत करना, सीधे आ जाना', false],
    ['The rider did not call me', false],
    ['My phone was switched off', false],
    ['मेरा फ़ोन बंद था', false],
    ['கால் வரல', false],
  ])('hears a wish to be left alone: %s', (text, expected) => expect(isOptOut(text)).toBe(expected))

  it('drops noise and words in a language it does not speak', () => {
    expect(isReadable('')).toBe(false)
    expect(isReadable('...')).toBe(false)
    expect(isReadable('అవును సరే')).toBe(false)
    expect(isReadable('हाँ')).toBe(true)
    expect(isReadable('ஆமா, tomorrow')).toBe(true)
  })

  it('does not answer its own voice', () => {
    const ours = 'Which day suits you? And morning, afternoon or evening?'
    expect(isEcho('which day suits you and morning', ours)).toBe(true)
    expect(isEcho('morning', ours)).toBe(false)
    expect(isEcho('tomorrow morning is fine for me', ours)).toBe(false)
  })

  it('changes language only when the customer really does', () => {
    expect(spokenLanguage('okay', 'ta', 'en')).toBe('ta')
    expect(spokenLanguage('please bring it tomorrow in the morning', 'ta', 'en')).toBe('en')
    expect(spokenLanguage('कल सुबह', 'en', 'hi')).toBe('hinglish')
    expect(spokenLanguage('कल सुबह', 'hi', 'hi')).toBe('hi')
    expect(spokenLanguage('Kal sham ko le aaiye.', 'hi', 'hinglish')).toBe('hi')
    expect(spokenLanguage('நாளை', 'en', 'ta')).toBe('ta')
  })
})

describe('hearing where a sentence starts and ends', () => {
  const listen = () => {
    const events: string[] = []
    const said: Float32Array[] = []
    const ears = new Endpointer(RATE, { onStart: () => events.push('start'), onEnd: (samples) => (events.push('end'), said.push(samples)) })
    const play = (samples: Float32Array, agentIsSpeaking = false) => {
      for (let i = 0; i + BLOCK <= samples.length; i += BLOCK) ears.push(samples.slice(i, i + BLOCK), agentIsSpeaking)
    }
    return { events, said, play, silence: (seconds: number) => play(tone(seconds, 0.001)) }
  }

  it('waits through a short pause and then sends one piece', () => {
    const line = listen()
    line.silence(1)
    line.play(tone(0.8))
    line.silence(0.5)
    line.play(tone(0.6))
    expect(line.events).toEqual(['start'])
    line.silence(1)
    expect(line.events).toEqual(['start', 'end'])
    expect(line.said[0]!.length / RATE).toBeGreaterThan(1.9)
    expect(line.said[0]!.length / RATE).toBeLessThan(3.2)
  })

  it('ignores steady noise and a short click', () => {
    const line = listen()
    line.play(tone(3, 0.006))
    line.play(tone(0.04, 0.4))
    line.silence(2)
    expect(line.events).toEqual([])
  })

  it('needs a clear voice to interrupt the agent', () => {
    const line = listen()
    line.silence(1)
    line.play(tone(0.5, 0.02), true)
    line.play(tone(0.2, 0.2), true)
    expect(line.events).toEqual([])
    line.play(tone(0.5, 0.2), true)
    expect(line.events).toEqual(['start'])
  })

  const syllables = (seconds: number, loud = 0.2) => tone(seconds, loud).map((sample, i) => sample * (0.1 + 0.9 * Math.abs(Math.sin((i / RATE) * Math.PI * 4))))
  const over = (samples: Float32Array, noise: number) => samples.map((sample, i) => sample + Math.sin(i * 1.7) * noise)

  it('stops a very long speech', () => {
    const line = listen()
    line.silence(1)
    line.play(syllables(16))
    expect(line.events.slice(0, 2)).toEqual(['start', 'end'])
  })

  it.each([0.02, 0.05])('finds the sentence in steady street noise of %s', (noise) => {
    const line = listen()
    line.play(over(tone(2, 0), noise))
    expect(line.events).toEqual([])
    line.play(over(syllables(1.5), noise))
    expect(line.events).toEqual(['start'])
    line.play(over(tone(1.2, 0), noise))
    expect(line.events).toEqual(['start', 'end'])
  })

  it('gets used to noise that starts in the middle of the call', () => {
    const line = listen()
    line.silence(3)
    line.play(over(tone(6, 0), 0.05))
    const before = line.events.length
    line.play(over(tone(3, 0), 0.05))
    expect(line.events).toHaveLength(before)
    line.play(over(syllables(1.5, 0.3), 0.05))
    line.play(over(tone(1.2, 0), 0.05))
    expect(line.events.slice(before)).toEqual(['start', 'end'])
  })

  it('makes 16 kHz audio', async () => {
    expect(resample(tone(1), RATE, 16_000)).toHaveLength(16_000)
    const file = await wav(2)
    expect(file.readUInt32LE(24)).toBe(16_000)
    expect(file.length).toBe(44 + 2 * 32_000)
  })
})

describe('a call', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  async function open(words: (string | Error)[], over: Partial<NdrEvent> = {}, provider?: RecordingProvider) {
    const listener = new FakeListener(words)
    world = await makeWorld({ listener, provider, ndrs: [makeNdr(over)] })
    const { id: conversation } = await world.begin()
    const path = `/api/chat/${world.service.conversation(conversation).token}`
    const chat = async () => (await world.app.inject({ url: path })).json()
    let count = 0
    const newest = () => (world.db.prepare(`SELECT MAX(id) AS id FROM messages WHERE conversation_id = ? AND author = 'agent'`).get(conversation) as { id: number }).id
    const speak = async (options: { id?: string; over?: boolean; heard?: number; audio?: Buffer; type?: string } = {}) => {
      count += 1
      const response = await world.app.inject({
        method: 'POST',
        url: `${path}/call/speech?id=${options.id ?? id(count)}&over=${options.over ? 1 : 0}&heard=${options.heard ?? newest()}`,
        headers: { 'content-type': options.type ?? 'audio/wav' },
        payload: options.audio ?? (await wav()),
      })
      return { status: response.statusCode, ...response.json() }
    }
    const post = (to: string, body: object) => world.app.inject({ method: 'POST', url: `${path}/call${to}`, payload: body })
    const lines = () => (world.db.prepare(`SELECT spoken FROM messages WHERE conversation_id = ? AND author = 'agent' ORDER BY id DESC LIMIT 1`).get(conversation) as { spoken: string }).spoken
    return { conversation, listener, chat, speak, newest, post, said: () => JSON.parse(lines()) as { lang: string; lines: string[] } }
  }

  it.each([
    ['en', 'Tomorrow evening.', 'Yes, that is right.', 'en'],
    ['hi', 'कल शाम को।', 'हाँ जी, सही है।', 'hi'],
    ['ta', 'நாளைக்கு மாலை.', 'ஆமா, சரி.', 'ta'],
  ] as const)('books a delivery by voice in %s, once', async (preferred_language, day, yes, lang) => {
    const call = await open([day, yes], { customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language } })
    const started = await call.post('', { from: 'agent' })
    expect(started.statusCode).toBe(200)
    expect(await call.speak()).toEqual({ status: 200, result: 'answered' })
    expect(call.said()).toEqual({ lang, lines: ['let_me_repeat', 'when.thu.evening', 'is_that_right'] })
    expect(world.tms.shipment(world.key, AWB).next_attempt).toBeNull()
    expect(await call.speak()).toEqual({ status: 200, result: 'answered' })
    expect(call.said()).toEqual({ lang, lines: ['booked', 'when.thu.evening', 'phone_on'] })
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-24', slot: 'evening' })
    const written = world.db.prepare(`SELECT payload FROM writes WHERE action = 'reattempt'`).all() as { payload: string }[]
    expect(written).toHaveLength(1)
    expect(written[0]!.payload).toContain('Confirmed by customer on a call')
    const { messages, call: info } = await call.chat()
    expect(messages.map((m: { channel: string | null }) => m.channel)).toEqual([null, 'voice', 'voice', 'voice', 'voice'])
    expect(info.done).toBe(true)
  })

  it('does not book on a yes that was said before the question was heard', async () => {
    const call = await open(['Tomorrow evening.', 'Yes.', 'Yes.'])
    const opening = call.newest()
    await call.speak({ heard: opening })
    await call.speak({ heard: opening, over: true })
    expect(world.tms.shipment(world.key, AWB).next_attempt).toBeNull()
    expect(call.said().lines).toEqual(['let_me_repeat', 'when.thu.evening', 'is_that_right'])
    await call.speak()
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-24', slot: 'evening' })
  })

  it('does not hear or answer the same piece twice', async () => {
    const call = await open(['Tomorrow evening.', 'Friday morning.'])
    await call.speak({ id: id(1) })
    const before = (await call.chat()).messages.length
    expect(await call.speak({ id: id(1) })).toEqual({ status: 200, result: 'answered' })
    expect(call.listener.heard).toBe(1)
    expect((await call.chat()).messages).toHaveLength(before)
  })

  it('sends no sound anywhere while an address is asked for', async () => {
    const call = await open(['Flat 12, Rose Apartments'], { reason_code: 'ADDRESS_ISSUE' })
    expect((await call.chat()).call.micOff).toBe(true)
    expect(await call.speak()).toEqual({ status: 200, result: 'type_it' })
    expect(call.listener.heard).toBe(0)
  })

  it('repeats, ignores noise and does not answer its own echo', async () => {
    const call = await open(['Sorry, say that again?', '...', 'We tried to deliver your kurta'])
    const before = (await call.chat()).messages.length
    expect((await call.speak()).result).toBe('repeat')
    expect((await call.speak()).result).toBe('nothing')
    expect((await call.speak({ over: true })).result).toBe('nothing')
    expect((await call.chat()).messages).toHaveLength(before)
  })

  it('tells the customer to type when speech recognition is down or out of quota', async () => {
    const call = await open([new Error('HTTP 503')])
    expect((await call.speak()).result).toBe('busy')
    expect((await call.speak()).result).toBe('busy')
    const calls = world.db.prepare('SELECT prompt, output, error FROM llm_calls').all() as { prompt: string; output: string | null; error: string | null }[]
    expect(calls.map((c) => c.error)).toEqual(['HTTP 503', 'quota'])
    expect(JSON.parse(calls[0]!.prompt)).toEqual({ customer_message: '[1.0 seconds of speech, not stored]' })
  })

  it('stops for good when the customer says stop', async () => {
    const call = await open(['Stop calling me.'])
    await call.speak()
    expect(world.tms.shipment(world.key, AWB).status).toBeDefined()
    expect(call.said().lines).toEqual(['opted_out'])
    const { call: info, optedOut } = await call.chat()
    expect([info, optedOut]).toEqual([null, true])
    expect((await call.speak()).status).toBe(409)
    expect((await call.post('', { from: 'customer' })).statusCode).toBe(409)
    expect(call.listener.heard).toBe(1)
  })

  it('refuses anything that is not short speech audio', async () => {
    const call = await open(['Tomorrow'])
    expect((await call.speak({ audio: Buffer.from('not audio') })).status).toBe(409)
    expect((await call.speak({ audio: await wav(25) })).status).toBe(413)
    expect((await call.speak({ id: 'x' })).status).toBe(400)
    expect(call.listener.heard).toBe(0)
  })

  it('answers typed messages aloud too, and writes both ends of the call down', async () => {
    const call = await open([])
    await call.post('', { from: 'customer' })
    await world.app.inject({ method: 'POST', url: `/api/chat/${world.service.conversation(call.conversation).token}/messages`, payload: { text: 'tomorrow evening' } })
    expect(call.said().lines).toContain('when.thu.evening')
    expect((await call.post('/end', { seconds: 42.4, why: 'finished' })).json()).toEqual({ ok: true })
    const events = world.db.prepare(`SELECT type, actor, detail FROM events WHERE type LIKE 'call_%' ORDER BY id`).all()
    expect(events).toEqual([
      { type: 'call_started', actor: 'customer', detail: '{}' },
      { type: 'call_ended', actor: 'agent', detail: '{"seconds":42,"why":"finished"}' },
    ])
  })

  it('takes a plain yes when only one time is left that day', async () => {
    const call = await open(['Today.', 'Yes.', 'Yes.'])
    world.clock.set(new Date('2026-12-23T10:30:00Z'))
    await call.speak()
    expect(call.said().lines).toEqual(['ask_slot.wed.evening'])
    await call.speak()
    expect(call.said().lines).toEqual(['let_me_repeat', 'when.wed.evening', 'is_that_right'])
    await call.speak()
    expect(world.tms.shipment(world.key, AWB).next_attempt).toEqual({ date: '2026-12-23', slot: 'evening' })
  })

  it('opens with the greeting, the reason, how to stop, and then the question', () => {
    const words = openingLines({ lang: 'en', lines: ['hello', 'brand.wakefit', 'open_cod.kurta', 'pay_or_day', 'say_stop'] }, 'en')
    expect(words.map((url) => url.match(/en\/(.+)\.mp3/)![1])).toEqual(['hello', 'brand.wakefit', 'open_cod.kurta', 'say_stop', 'pay_or_day'])
  })

  it('has no call button when the speech service is not set up', async () => {
    world = await makeWorld()
    const { id: conversation } = await world.begin()
    const path = `/api/chat/${world.service.conversation(conversation).token}`
    expect((await world.app.inject({ url: path })).json().call).toBeNull()
    expect((await world.app.inject({ method: 'POST', url: `${path}/call`, payload: { from: 'customer' } })).statusCode).toBe(404)
  })
})
