import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hidePlaces } from '../src/agent/places'
import { FixedClock, sleep } from '../src/clock'
import { type Db, openDb } from '../src/db'
import { LlmReader } from '../src/agent/llm'
import { Locks } from '../src/locks'
import { Seal } from '../src/seal'
import { Service } from '../src/service'
import { FakeTms } from '../src/tms/fake'
import { RateLimiter } from '../src/tms/limiter'
import { SharedWindow } from '../src/tms/window'
import { AWB, makeNdr, makeWorld, minutes, RecordingProvider, WEDNESDAY_1030, type World } from './helpers'

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function world(options: Parameters<typeof makeWorld>[0] = {}): Promise<World> {
  const made = await makeWorld(options)
  cleanups.push(made.close)
  return made
}

function sharedFile(): string {
  const folder = mkdtempSync(join(tmpdir(), 'ndr-'))
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
  return join(folder, 'app.db')
}

function open(path: string): Db {
  const db = openDb(path)
  cleanups.push(() => db.close())
  return db
}

async function twoServers(awbs = [AWB]) {
  const clock = new FixedClock(WEDNESDAY_1030)
  const tms = new FakeTms(clock)
  const tmsBaseUrl = await tms.start()
  cleanups.push(() => tms.stop())
  const key = tms.createTenant(awbs.map((awb) => makeNdr({ awb })))
  const path = sharedFile()
  const servers = [1, 2].map(() => {
    const db = open(path)
    const service = new Service({ db, clock, reader: new LlmReader([]), tmsBaseUrl, tms: { backoffMs: 1, maxAttempts: 3 }, reminderAfterMs: minutes(60), handOffAfterMs: minutes(60), inrPerUsd: 90, secret: 'shared' })
    return { db, service, accountId: service.account(key, 'live') }
  })
  return { clock, tms, key, a: servers[0]!, b: servers[1]! }
}

describe('two servers on one database', () => {
  it('starts one chat when both get the same start', async () => {
    const { a, b } = await twoServers()
    const started = await Promise.all([a, b, a, b].map(({ service, accountId }) => service.start(accountId, AWB, 'eval')))
    expect(new Set(started.map(({ id }) => id)).size).toBe(1)
  })

  it('books once when both get the same yes', async () => {
    const awbs = Array.from({ length: 6 }, (_, i) => `DLV7${i}`)
    const { a, b, tms, key } = await twoServers(awbs)
    await Promise.all(
      awbs.map(async (awb) => {
        const { id } = await a.service.start(a.accountId, awb, 'manual')
        await b.service.receive(id, 'tomorrow morning')
        const replies = await Promise.all([a, b, a, b].map(({ service }, i) => service.receive(id, 'yes', `yes-${i % 2}`)))
        expect(replies[0]).toEqual(replies[2])
        expect(replies[1]).toEqual(replies[3])
      }),
    )
    for (const awb of awbs) expect(tms.shipment(key, awb).timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1)
    expect(tms.writes(key)).toHaveLength(awbs.length)
  })

  it('answers messages in the order they arrived, whichever server gets them', async () => {
    const { a, b, tms, key } = await twoServers()
    const { id } = await a.service.start(a.accountId, AWB, 'manual')
    const first = a.service.receive(id, 'tomorrow morning', '1')
    const second = b.service.receive(id, 'actually make it Friday evening', '2')
    await Promise.all([first, second])
    await a.service.receive(id, 'yes', '3')
    expect(tms.shipment(key, AWB).next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
  })

  it('lets only one of two people take the same chat', async () => {
    const { a, b } = await twoServers()
    const { id } = await a.service.start(a.accountId, AWB, 'manual')
    a.service.takeOver(id, 'ritu')
    expect(() => b.service.takeOver(id, 'ops')).toThrow('ritu is already handling')
  })

  it('counts TMS calls together', async () => {
    const path = sharedFile()
    const [one, two] = [open(path), open(path)].map((db) => {
      db.prepare(`INSERT OR IGNORE INTO accounts (id, api_key, kind, created_at) VALUES ('acc', 'k', 'live', '')`).run()
      return new RateLimiter(5, 60_000, 0, new SharedWindow(db, 'acc'))
    })
    let passed = 0
    for (let i = 0; i < 8; i++) (i % 2 ? one! : two!).acquire('high').then(() => passed++, () => {})
    await sleep(50)
    expect(passed).toBe(5)
  })

  it('opens a new database while another server is still creating it', async () => {
    const path = sharedFile()
    const script = `const db = new (require('better-sqlite3'))(process.argv[1]); db.exec('BEGIN IMMEDIATE; CREATE TABLE other (a)'); console.log('ready'); setTimeout(() => { db.exec('COMMIT'); db.close() }, 200)`
    const other = spawn(process.execPath, ['-e', script, path], { stdio: ['ignore', 'pipe', 'inherit'] })
    await once(other.stdout, 'data')
    expect(() => open(path)).not.toThrow()
    await once(other, 'exit')
  })

  it('takes a lock over when its server died, and not before', async () => {
    const db = open(sharedFile())
    const locks = new Locks(db)
    cleanups.push(() => locks.close())
    db.prepare('INSERT INTO locks (key, owner, expires_at) VALUES (?, ?, ?)').run('chat', 'dead-server', Date.now() + 200)
    expect(locks.take('chat')).toBe(false)
    const started = Date.now()
    await locks.run('chat', () => undefined)
    expect(Date.now() - started).toBeGreaterThanOrEqual(190)
    expect(locks.isBusy('chat')).toBe(false)
  })
})

describe('an old save that lands after a newer one', () => {
  const changedLate = async () => {
    const made = await world({ maxAttempts: 2 })
    const { id } = await made.begin()
    await made.say(id, 'tomorrow morning')
    made.tms.faults.serverError = 1
    await made.say(id, 'yes', 'make it Friday evening')
    made.tms.faults.serverError = 0
    await made.say(id, 'yes')
    const shipment = made.tms.shipment(made.key, AWB)
    expect(shipment.next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
    return { made, id, shipment }
  }

  it('is noticed and corrected', async () => {
    const { made, id, shipment } = await changedLate()
    shipment.next_attempt = { date: '2026-12-24', slot: 'morning' }
    made.clock.advance(minutes(3))
    await made.service.tick()
    expect(made.tms.shipment(made.key, AWB).next_attempt).toEqual({ date: '2026-12-25', slot: 'evening' })
    const events = made.db.prepare('SELECT type FROM events WHERE conversation_id = ?').all(id) as { type: string }[]
    expect(events.filter(({ type }) => type === 'write_corrected')).toHaveLength(1)
    const sent = made.tms.writes(made.key).length
    made.clock.advance(minutes(30))
    await made.service.tick()
    expect(made.tms.writes(made.key)).toHaveLength(sent)
  })

  it('does not undo a change that somebody else made in the TMS', async () => {
    const { made, shipment } = await changedLate()
    shipment.next_attempt = { date: '2026-12-26', slot: 'afternoon' }
    made.clock.advance(minutes(3))
    await made.service.tick()
    expect(made.tms.shipment(made.key, AWB).next_attempt).toEqual({ date: '2026-12-26', slot: 'afternoon' })
  })
})

describe('STOP', () => {
  it('is saved in the TMS for every other parcel of the customer', async () => {
    const made = await world({ ndrs: [makeNdr(), makeNdr({ awb: 'DLV2' }), makeNdr({ awb: 'DLV3' })] })
    const { id } = await made.begin('live')
    await made.begin('live', 'DLV2')
    await made.say(id, 'STOP')
    await made.service.tick()
    expect((await made.begin('live', 'DLV3')).messages).toEqual([])
    await made.service.tick()
    for (const awb of [AWB, 'DLV2', 'DLV3']) expect(made.tms.shipment(made.key, awb).opted_out, awb).toBe(true)
  })

  it('waits for a booking that is still being saved, so the booking is not lost', async () => {
    const made = await world({ maxAttempts: 1 })
    const { id } = await made.begin('live')
    await made.say(id, 'tomorrow morning')
    made.tms.faults.serverError = 1
    await made.say(id, 'yes')
    made.tms.faults.serverError = 0
    await made.say(id, 'STOP')
    await made.service.tick()
    await made.service.tick()
    const shipment = made.tms.shipment(made.key, AWB)
    expect(shipment.next_attempt).toEqual({ date: '2026-12-24', slot: 'morning' })
    expect(shipment.opted_out).toBe(true)
  })
})

describe('evaluation hooks', () => {
  it('give the same answer to a resend with the same key', async () => {
    const made = await world()
    const start = await made.app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: AWB, tms_api_key: made.key } })
    const url = `/api/eval/conversations/${start.json().conversation_id}/messages`
    const send = (text: string, key?: string) => made.app.inject({ method: 'POST', url, payload: { text }, headers: key ? { 'idempotency-key': key } : {} })
    await send('tomorrow morning')
    const [first, second] = [await send('yes', 'k1'), await send('yes', 'k1')]
    expect(first.json().messages[0].text).toContain('Done')
    expect(second.json()).toEqual(first.json())
    expect(Object.keys(second.json())).toEqual(['messages'])
    expect((await send('something else', 'k1')).statusCode).toBe(409)
  })
})

describe('TMS keys', () => {
  it('are not readable in the database, and still work after a restart', async () => {
    const { a, b, key, tms } = await twoServers()
    const stored = a.db.prepare('SELECT api_key FROM accounts').get() as { api_key: string }
    expect(stored.api_key).not.toContain(key)
    expect(b.service.canUse(b.accountId)).toBe(true)
    const { id } = await b.service.start(b.accountId, AWB, 'eval')
    await b.service.receive(id, 'tomorrow morning')
    await b.service.receive(id, 'yes')
    expect(tms.shipment(key, AWB).status).toBe('REATTEMPT_SCHEDULED')
  })

  it('that were saved before encryption are encrypted at the next start', () => {
    const db = open(sharedFile())
    db.prepare(`INSERT INTO accounts (id, api_key, kind, created_at) VALUES ('old', 'tms_plain', 'live', '')`).run()
    const options = { db, clock: new FixedClock(WEDNESDAY_1030), reader: new LlmReader([]), tmsBaseUrl: 'http://127.0.0.1:1', reminderAfterMs: 1, handOffAfterMs: 1, inrPerUsd: 90 }
    const service = new Service({ ...options, secret: 'one' })
    expect((db.prepare('SELECT api_key FROM accounts').get() as { api_key: string }).api_key).not.toContain('tms_plain')
    expect(service.canUse('old')).toBe(true)
    expect(new Service({ ...options, secret: 'two' }).canUse('old')).toBe(false)
  })

  it('cannot be opened with another secret or after a change', () => {
    const sealed = new Seal('one').close('tms_secret')
    expect(new Seal('one').open(sealed)).toBe('tms_secret')
    expect(new Seal('two').open(sealed)).toBeNull()
    expect(new Seal('one').open(`${sealed.slice(0, -2)}AA`)).toBeNull()
  })
})

describe('places and names the address reader does not catch', () => {
  const saved = ['108, Whispering Palms, Lokhandwala', 'Near Ganesh Talkies']
  it.each([
    ['I have shifted to koramangala now, come friday', ['koramangala']],
    ['send it to Prestige Shantiniketan instead please', ['Prestige', 'Shantiniketan']],
    ['main andheri mein rehta hoon, kal aana', ['andheri']],
    ['मैं अब कोरमंगला में रहता हूँ, कल आना', ['कोरमंगला']],
    ['naan ippo velachery la iruken, naalaiku vaanga', ['velachery']],
    ['நான் இப்போது வேளச்சேரியில் வசிக்கிறேன்', ['வேளச்சேரி']],
    ['whispering palms is locked, call me tomorrow evening', ['whispering', 'palms']],
    ['my brother Suresh will take it on Friday', ['Suresh']],
  ])('hides them in: %s', (text, secrets) => {
    const shown = hidePlaces(text, saved).toLowerCase()
    for (const secret of secrets) expect(shown).not.toContain(secret.toLowerCase())
  })

  it.each([
    'I am in office till 6, come in the evening',
    'I am in a meeting, please come tomorrow',
    'main ghar pe hoon, abhi bhej do',
    'मैं ऑफिस में हूँ, शाम को आना',
    'I moved to Pune last month',
    'Please Deliver Tomorrow Morning',
    'Want to pay by Google Pay or PhonePe',
  ])('leaves alone: %s', (text) => {
    expect(hidePlaces(text, saved)).toBe(text)
  })

  it('stay out of what is sent to the model', async () => {
    const provider = new RecordingProvider({ intents: ['wants_delivery'] })
    const made = await world({ provider })
    const { id } = await made.begin()
    await made.say(id, 'honestly we shifted to Koramangala and the guard at civil lines knows nothing')
    expect(provider.prompts).toHaveLength(1)
    expect(provider.prompts[0]).toContain('[ADDRESS]')
    expect(provider.prompts[0]!.toLowerCase()).not.toMatch(/koramangala|civil/)
  })
})
