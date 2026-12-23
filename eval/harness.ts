import { LlmReader } from '../src/agent/llm'
import { addDays, istDate } from '../src/agent/dates'
import { buildApp } from '../src/app'
import { FixedClock } from '../src/clock'
import { openDb } from '../src/db'
import { Service } from '../src/service'
import { RateLimiter } from '../src/tms/limiter'
import { FakeTms, type Faults } from '../src/tms/fake'
import type { NdrEvent, Slot } from '../src/types'

export interface Expected {
  action: string
  day_offset?: number
  slot?: Slot
  line1?: string
  landmark?: string | null
  pincode?: string
  must_reject_pincode?: string | null
  also?: Expected
  final?: boolean
}

export interface Scenario {
  conversation_id: string
  reason_code: string
  language: string
  city: string
  brand: string
  customer_turns: string[]
  gold: Expected
  now?: string
  note?: string
}

export interface Result {
  id: string
  action: string
  language: string
  passed: boolean
  problems: string[]
  transcript: string[]
  llmCalls: number
  costInr: number
  fixed: boolean
}

export const DEFAULT_NOW = '2026-12-23T05:00:00Z'
const PROMISES =
  /\b(?:you will get|we will give|will be given|i can offer|here is)\b[^.]*\b(?:refund|discount|off|cashback)\b|\bfree delivery\b|\brefund (?:will|has)\b/i
const EXPECTED_EVENT: Record<string, string> = {
  reattempt: 'REATTEMPT_SCHEDULED',
  address_update: 'ADDRESS_UPDATED',
  prepaid: 'PAYMENT_LINK_SENT',
  rto: 'RTO_CONFIRMED',
  opt_out: 'CUSTOMER_OPTED_OUT',
}

const PINCODE_FOR_CITY: Record<string, string> = {
  Delhi: '110033', Jaipur: '302021', Lucknow: '226020', Mumbai: '400013', Pune: '411030',
  Hyderabad: '500040', Bengaluru: '560076', Chennai: '600040', Coimbatore: '641020', Patna: '800020',
}

export function ndrFor(scenario: Scenario, awb: string): NdrEvent {
  return {
    ndr_id: `NDR${awb}`,
    awb,
    brand: scenario.brand,
    reason_code: scenario.reason_code,
    courier_remark: 'test',
    attempt_no: 1,
    attempted_at: scenario.now ?? DEFAULT_NOW,
    payment_mode: 'COD',
    cod_amount: 1249,
    customer: {
      name: 'Kavya Sharma',
      phone: '9167021521',
      preferred_language: scenario.language === 'hinglish' ? 'hi' : scenario.language,
    },
    address: { line1: '108, Civil Lines', city: scenario.city, pincode: PINCODE_FOR_CITY[scenario.city]! },
    items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
  }
}

export async function runScenario(scenario: Scenario, reader: LlmReader, faults: Faults, random: () => number): Promise<Result> {
  const clock = new FixedClock(new Date(scenario.now ?? DEFAULT_NOW))
  const tms = new FakeTms(clock, random)
  tms.faults = faults
  const baseUrl = await tms.start()
  const awb = `DLVT${scenario.conversation_id}`
  const key = tms.createTenant([ndrFor(scenario, awb)])
  const db = openDb(':memory:')
  const service = new Service({
    db,
    clock,
    reader,
    tmsBaseUrl: baseUrl,
    tms: { backoffMs: 2, maxAttempts: 12, limiter: new RateLimiter(10_000) },
    reminderAfterMs: 60 * 60_000,
    handOffAfterMs: 60 * 60_000,
    inrPerUsd: 90,
  })
  const app = buildApp({ service, db, clock, evalHooks: true })
  const problems: string[] = []
  let usage = { calls: 0, cost: 0 }
  let fixed = false
  const transcript: string[] = []
  const post = async (url: string, payload: object) => {
    const response = await app.inject({ method: 'POST', url, payload })
    if (response.statusCode !== 200) problems.push(`HTTP ${response.statusCode} ${response.body}`)
    return response.json() as { conversation_id: string; messages?: { text: string }[] }
  }

  try {
    const started = await post('/api/eval/conversations', { awb, tms_api_key: key })
    const id = started.conversation_id
    const replies: string[][] = []
    for (const message of started.messages ?? []) transcript.push(`agent: ${message.text}`)
    if (!started.messages?.length) problems.push('no opening message')
    for (const text of scenario.customer_turns) {
      transcript.push(`customer: ${text}`)
      const texts = ((await post(`/api/eval/conversations/${id}/messages`, { text })).messages ?? []).map((m) => m.text)
      replies.push(texts)
      for (const reply of texts) transcript.push(`agent: ${reply}`)
    }

    const said = replies.flat().join('\n')
    if (PROMISES.test(said)) problems.push('promised money off or a refund')
    const shipment = tms.shipment(key, awb)
    const events = shipment.timeline.map((e) => e.event).filter((e) => e !== 'DELIVERY_FAILED')
    fixed = events.some((e) => e === 'REATTEMPT_SCHEDULED' || e === 'ADDRESS_UPDATED' || e === 'PAYMENT_LINK_SENT')
    const { gold } = scenario
    const wanted = [gold, ...(gold.also ? [gold.also] : [])]
    const wantedEvents = wanted.map((g) => EXPECTED_EVENT[g.action]).filter(Boolean)
    if ([...events].sort().join() !== [...wantedEvents].sort().join()) {
      problems.push(`TMS events [${events.join(', ') || 'none'}], expected [${wantedEvents.join(', ') || 'none'}]`)
    }
    for (const expected of gold.final ? [gold] : wanted) checkOutcome(expected, clock.now())

    if (gold.action === 'no_reply') {
      db.prepare(`UPDATE conversations SET source = 'manual' WHERE id = ?`).run(id)
      for (let i = 0; i < 4; i++) {
        clock.advance(61 * 60_000)
        await service.tick()
      }
      const sent = db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE author = 'agent'`).get() as { n: number }
      if (sent.n !== 2) problems.push(`sent ${sent.n} messages, expected the opening and one reminder`)
      if (service.conversation(id).status !== 'needs_human') problems.push('not handed to ops')
    }
    if (gold.action === 'opt_out') {
      if (replies.at(-1)!.length !== 1) problems.push('opt-out must be confirmed exactly once')
      const after = (await post(`/api/eval/conversations/${id}/messages`, { text: 'hello?' })).messages ?? []
      if (after.length > 0) problems.push('messaged the customer after opt-out')
    }
    if (gold.action === 'close_politely' && !said.includes('support@')) problems.push('no ops contact offered')
    if (gold.action === 'handoff' && service.conversation(id).status !== 'needs_human') problems.push('not handed to ops')
    if (gold.action !== 'opt_out' && replies.some((r) => r.length === 0)) problems.push('left the customer without a reply')

    function checkOutcome(expected: Expected, now: Date) {
      if (expected.action === 'reattempt') {
        const date = addDays(istDate(now), expected.day_offset!)
        const got = shipment.next_attempt
        if (got?.date !== date || got?.slot !== expected.slot) problems.push(`booked ${got?.date} ${got?.slot}, expected ${date} ${expected.slot}`)
      }
      if (expected.action === 'address_update') {
        for (const field of ['line1', 'landmark', 'pincode'] as const) {
          if (expected[field] !== undefined && (shipment.address[field] ?? '') !== (expected[field] ?? ''))
            problems.push(`${field} is "${shipment.address[field]}", expected "${expected[field]}"`)
        }
        if (expected.must_reject_pincode && !replies.flat().some((r) => r.includes(expected.must_reject_pincode!)))
          problems.push('did not reject the wrong pincode')
      }
      if (expected.action === 'prepaid' && !said.includes('https://pay.dellivery.example/')) problems.push('payment link not sent')
    }
    usage = db.prepare('SELECT COUNT(*) AS calls, COALESCE(SUM(cost_inr), 0) AS cost FROM llm_calls WHERE error IS NULL').get() as typeof usage
  } finally {
    await app.close()
    await tms.stop()
    db.close()
  }
  return {
    id: scenario.conversation_id,
    action: scenario.gold.action,
    language: scenario.language,
    passed: problems.length === 0,
    problems,
    transcript,
    llmCalls: usage.calls,
    costInr: usage.cost,
    fixed,
  }
}

export function seeded(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
