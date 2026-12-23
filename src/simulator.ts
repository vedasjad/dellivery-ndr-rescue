import { readFileSync } from 'node:fs'
import type { AgentState } from './agent/policy'
import type { Db } from './db'
import type { ConversationRow, Service } from './service'
import type { NdrEvent } from './types'

interface Script {
  reason_code: string
  language: string
  city: string
  customer_turns: string[]
}

const FOLLOW_UP: Record<string, { slot: string; yes: string }> = {
  en: { slot: 'Tomorrow evening please', yes: 'Yes' },
  hinglish: { slot: 'kal shaam ko', yes: 'haan' },
  hi: { slot: 'कल शाम को', yes: 'हाँ' },
  ta: { slot: 'நாளை மாலை', yes: 'ஆம்' },
}
const NEEDS_A_PERSON: Record<string, string[]> = {
  en: ['I already got this parcel yesterday', 'Can someone call me please? I want to talk to a person', 'I have already paid for this online'],
  hinglish: ['Parcel to mil gaya mujhe kal hi', 'Mujhe kisi insaan se baat karni hai', 'Payment ho gaya hai already'],
  hi: ['पार्सल तो मिल चुका है', 'मुझे किसी से बात करनी है', 'पैसे दे दिए हैं'],
  ta: ['பார்சல் வந்துவிட்டது', 'ஒரு மனிதரிடம் பேச வேண்டும்', 'பணம் செலுத்தி விட்டேன்'],
}
const THANKS: Record<string, string> = { en: 'Okay, thank you', hinglish: 'Theek hai, thank you', hi: 'ठीक है, धन्यवाद', ta: 'சரி, நன்றி' }
const ONE_IN_NEEDS_A_PERSON = 11
const REPLY_AFTER_MS = [20_000, 240_000] as const

const numberFrom = (text: string) => [...text].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7)

export class SimulatedCustomers {
  private readonly scripts: Script[]

  constructor(
    private readonly db: Db,
    private readonly service: Service,
    file = new URL('../eval/sample_conversations.jsonl', import.meta.url),
  ) {
    this.scripts = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Script)
  }

  async tick(now: Date) {
    const rows = this.db
      .prepare(
        `SELECT * FROM conversations WHERE simulated = 1 AND status = 'active' AND handled_by = 'agent'
         AND (last_customer_at IS NULL OR last_customer_at <= last_agent_at)`,
      )
      .all() as ConversationRow[]
    for (const row of rows) {
      const said = this.db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND author = 'customer'`).get(row.id) as { n: number }
      const seed = numberFrom(`${row.id}:${said.n}`)
      const wait = REPLY_AFTER_MS[0] + (seed % (REPLY_AFTER_MS[1] - REPLY_AFTER_MS[0]))
      if (now.getTime() - Date.parse(row.last_agent_at!) < wait) continue
      const text = this.nextLine(row, said.n)
      if (text) await this.service.receive(row.id, text)
    }
    await this.answerTheDesk(now)
  }

  private async answerTheDesk(now: Date) {
    const rows = this.db
      .prepare(
        `SELECT * FROM conversations WHERE simulated = 1 AND handled_by != 'agent' AND status IN ('active', 'needs_human', 'resolved')
         AND last_agent_at > COALESCE(last_customer_at, '')
         AND (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = conversations.id AND m.author LIKE 'human:%') BETWEEN 1 AND 3`,
      )
      .all() as ConversationRow[]
    for (const row of rows) {
      if (now.getTime() - Date.parse(row.last_agent_at!) < 12_000) continue
      const last = this.db.prepare('SELECT author FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(row.id) as { author: string }
      if (last.author.startsWith('human:')) await this.service.receive(row.id, THANKS[row.language] ?? THANKS.en!)
    }
  }

  private nextLine(row: ConversationRow, said: number): string | null {
    const script = this.scriptFor(row)
    if (said === 0 && numberFrom(`person:${row.awb}`) % ONE_IN_NEEDS_A_PERSON === 0) {
      const lines = NEEDS_A_PERSON[row.language] ?? NEEDS_A_PERSON.en!
      return lines[numberFrom(row.awb) % lines.length]!
    }
    if (!script || script.customer_turns.length === 0) return null
    if (said < script.customer_turns.length) return script.customer_turns[said]!
    if (said >= script.customer_turns.length + 3 || numberFrom(row.awb) % 5 === 0) return null
    const followUp = FOLLOW_UP[script.language] ?? FOLLOW_UP.en!
    const { awaiting } = JSON.parse(row.state) as AgentState
    return awaiting === 'confirm' ? followUp.yes : awaiting === 'slot' ? followUp.slot : null
  }

  private scriptFor(row: ConversationRow): Script | undefined {
    const ndr: NdrEvent = this.service.ndr(row)
    const preferred = ndr.customer.preferred_language
    const fits = this.scripts.filter(
      (script) =>
        script.reason_code === row.reason_code &&
        (preferred === null || script.language === preferred || (preferred === 'hi' && script.language === 'hinglish')),
    )
    const sameCity = fits.filter((script) => script.city === ndr.address.city)
    const pool = sameCity.length > 0 ? sameCity : fits
    return pool[numberFrom(row.awb) % pool.length]
  }
}
