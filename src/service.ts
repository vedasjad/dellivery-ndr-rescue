import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { cityForPincode, defaultLanguage } from './agent/cities'
import { istDate, istHour } from './agent/dates'
import { costInr, LlmReader } from './agent/llm'
import { type AgentState, confirmation, type Decision, decide, formatAddress, initialState, openSlots, type Status } from './agent/policy'
import { formatDate, formatSlot, joinOr, render, type ReplyKey, type Say, type Vars } from './agent/replies'
import { type ChatOptions, optionsFor, readTap } from './agent/options'
import { isOptOut, promisesMoney } from './agent/rules'
import { understand } from './agent/understand'
import { normalize } from './agent/language'
import { DESK_REPLIES } from './brief'
import { allowedLanguage, brandConfig } from './brands'
import type { Clock } from './clock'
import type { Db } from './db'
import { Locks } from './locks'
import { log } from './log'
import { Seal } from './seal'
import { TmsClient, type TmsOptions, TmsUnavailable } from './tms/client'
import { RateLimiter } from './tms/limiter'
import { SharedWindow } from './tms/window'
import { WriteBack, type WriteRow } from './tms/writeback'
import type { Lang, NdrEvent, Slot, TmsShipment, WriteRequest } from './types'
import { spokenLines, voiceLang } from './voice/script'
import { spokenLanguage } from './voice/talk'

export type Source = 'live' | 'eval' | 'manual'
export type Channel = 'voice'

export interface ConversationRow {
  id: string
  token: string
  account_id: string
  awb: string
  source: Source
  simulated: number
  brand: string
  reason_code: string
  status: Status
  status_reason: string | null
  outcome: string | null
  language: Lang
  state: string
  handled_by: string
  attempted_at: string
  opened_at: string
  first_reply_at: string | null
  resolved_at: string | null
  rescued_at: string | null
  last_customer_at: string | null
  last_agent_at: string | null
  reminded_at: string | null
}

export interface ServiceOptions {
  db: Db
  clock: Clock
  reader: LlmReader
  tmsBaseUrl: string
  tms?: Partial<TmsOptions>
  reminderAfterMs: number
  handOffAfterMs: number
  inrPerUsd: number
  quietHours?: { from: number; until: number }
  secret?: string
}

interface CustomerMessage {
  id: number
  text: string
  at: string
  channel: Channel | null
  saw: number | null
  tries: number | null
  handled_at: string | null
}

export class NotFound extends Error {}
export class NotAllowed extends Error {}

const OPENING: Record<string, ReplyKey> = {
  CUSTOMER_NOT_REACHABLE: 'open_unreachable',
  ADDRESS_ISSUE: 'open_address',
  COD_NOT_READY: 'open_cod',
  FUTURE_DELIVERY_REQUESTED: 'open_future',
  CUSTOMER_REFUSED: 'open_refused',
}
export const WAITING_SINCE = `(SELECT MAX(e.at) FROM events e WHERE e.account_id = c.account_id AND e.awb = c.awb AND e.conversation_id = c.id
  AND e.type = 'status_changed' AND json_extract(e.detail, '$.to') = 'needs_human')`
const RULES_ONLY = new LlmReader([])
const STALE_AFTER_MS = 10 * 60_000
const UNANSWERED_AFTER_MS = 60_000
const TELL_DESK_AFTER_MS = 30 * 60_000
const LONGEST_READ = 2_000
const MAX_TRIES = 2
const SAVE_IS_LATE = 'The TMS has not answered for 30 minutes. The write is still being retried'
const PINCODE_CACHE_MS = 24 * 60 * 60_000
export const QUIET_HOURS = { from: 21, until: 8 }

export class Service {
  readonly writeBack: WriteBack
  readonly locks: Locks
  private readonly seal: Seal
  private readonly clients = new Map<string, TmsClient>()

  constructor(private readonly options: ServiceOptions) {
    this.locks = new Locks(options.db)
    this.seal = new Seal(options.secret)
    this.writeBack = new WriteBack(options.db, options.clock, (id) => this.client(id))
    this.closeOpenKeys()
  }

  private get db() {
    return this.options.db
  }

  private now() {
    return this.options.clock.now()
  }

  account(apiKey: string, kind: 'live' | 'eval'): string {
    const id = createHash('sha256').update(apiKey).digest('hex').slice(0, 16)
    this.db
      .prepare('INSERT INTO accounts (id, api_key, kind, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET api_key = excluded.api_key')
      .run(id, this.seal.close(apiKey), kind, this.now().toISOString())
    return id
  }

  canUse(accountId: string): boolean {
    const row = this.db.prepare('SELECT api_key FROM accounts WHERE id = ?').get(accountId) as { api_key: string } | undefined
    return row !== undefined && this.seal.open(row.api_key) !== null
  }

  private closeOpenKeys() {
    if (!this.seal.active) return
    const rows = this.db.prepare('SELECT id, api_key FROM accounts').all() as { id: string; api_key: string }[]
    const open = rows.filter((row) => !this.seal.isClosed(row.api_key))
    for (const row of open) this.db.prepare('UPDATE accounts SET api_key = ? WHERE id = ?').run(this.seal.close(row.api_key), row.id)
    if (open.length > 0) this.db.pragma('wal_checkpoint(TRUNCATE)')
  }

  client(accountId: string): TmsClient {
    let client = this.clients.get(accountId)
    if (!client) {
      const row = this.db.prepare('SELECT api_key FROM accounts WHERE id = ?').get(accountId) as { api_key: string } | undefined
      const apiKey = row && this.seal.open(row.api_key)
      if (!apiKey) throw new NotFound(row ? 'The saved TMS key cannot be read. Was COOKIE_SECRET changed?' : 'Unknown TMS account')
      client = new TmsClient({
        baseUrl: this.options.tmsBaseUrl,
        apiKey,
        limiter: new RateLimiter(undefined, undefined, undefined, new SharedWindow(this.db, accountId)),
        ...this.options.tms,
        onRetry: ({ path, attempt, reason }) => {
          const [, awb, action] = path.match(/^\/v1\/shipments\/([^/]+)\/([a-z-]+)$/) ?? []
          log('tms_retry', { path: path.split('?')[0], attempt, reason })
          if (awb && action) this.event(accountId, awb, null, 'tms_retry', 'system', { action, attempt, reason })
        },
      })
      this.clients.set(accountId, client)
    }
    return client
  }

  saveShipment(accountId: string, ndr: NdrEvent): boolean {
    const { changes } = this.db
      .prepare(
        `INSERT INTO shipments (account_id, awb, ndr, brand, reason_code, attempted_at, seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, awb) DO UPDATE SET ndr = excluded.ndr, reason_code = excluded.reason_code,
           attempted_at = excluded.attempted_at, seen_at = excluded.seen_at
         WHERE excluded.attempted_at > shipments.attempted_at`,
      )
      .run(accountId, ndr.awb, JSON.stringify(ndr), ndr.brand, ndr.reason_code, ndr.attempted_at, this.now().toISOString())
    if (changes > 0) {
      this.event(accountId, ndr.awb, null, 'delivery_failed', 'courier', { reason: ndr.reason_code, remark: ndr.courier_remark }, ndr.attempted_at)
      this.event(accountId, ndr.awb, null, 'ndr_received', 'system', {})
    }
    return changes > 0
  }

  start(accountId: string, awb: string, source: Source, known?: NdrEvent, simulated = false) {
    return this.locks.run(`start:${accountId}:${awb}`, async () => {
      const open = this.db
        .prepare(`SELECT * FROM conversations WHERE account_id = ? AND awb = ? AND first_reply_at IS NULL AND status = 'active' ORDER BY opened_at DESC`)
        .get(accountId, awb) as ConversationRow | undefined
      if (open) return { id: open.id, messages: this.agentMessages(open.id) }

      const client = this.client(accountId)
      const [ndr, shipment] = await Promise.all([
        known ?? client.getNdr(awb),
        client.getShipment(awb, source === 'live' ? 'low' : 'high'),
      ])
      if (!ndr) throw new NotFound('No failed delivery found for this shipment')
      this.saveShipment(accountId, ndr)

      const brand = brandConfig(ndr.brand)
      const language = allowedLanguage(brand, defaultLanguage(ndr.customer.preferred_language, ndr.address.city))
      const optedOut = shipment.opted_out || (source === 'live' && this.isOptedOut(ndr.customer.phone))
      const alreadyFixed = source === 'live' && shipment.status !== 'NDR'
      const silent = optedOut || alreadyFixed
      const id = randomUUID()
      const now = this.now().toISOString()
      this.db
        .prepare(
          `INSERT INTO conversations (id, token, account_id, awb, source, simulated, brand, reason_code, status, language, state, attempted_at, opened_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, randomBytes(16).toString('base64url'), accountId, awb, source, simulated ? 1 : 0, ndr.brand, ndr.reason_code, optedOut ? 'opted_out' : alreadyFixed ? 'closed' : 'active', language, JSON.stringify(initialState(ndr.reason_code)), ndr.attempted_at, now)
      if (silent) {
        this.event(accountId, awb, id, 'not_contacted', 'system', { reason: optedOut ? 'Customer opted out earlier' : `Already fixed in the TMS (${shipment.status})` })
        if (optedOut && !shipment.opted_out) this.writeBack.queue({ conversationId: id, accountId, awb }, { action: 'opt-out', payload: {} }, 'customer')
        return { id, messages: [] }
      }
      if (source === 'live') this.closeOlderChats(accountId, awb, id)
      const says: Say[] = [{ key: 'hello' }, { key: OPENING[ndr.reason_code] ?? 'open_unreachable' }, { key: 'stop_hint' }]
      this.event(accountId, awb, id, 'conversation_opened', 'agent', { language })
      this.speak(id, 'agent', says, language, ndr)
      return { id, messages: this.agentMessages(id) }
    })
  }

  async receive(conversationId: string, text: string, clientId: string | null = null, channel: Channel | null = null, saw: number | null = null): Promise<string[]> {
    const message = this.db.transaction(() => this.accept(conversationId, text, clientId, channel, saw)).immediate()
    if (!message.handled_at) await this.locks.run(conversationId, () => this.answerUpTo(conversationId, message.id))
    return this.replyTo(message.id)
  }

  private accept(conversationId: string, text: string, clientId: string | null, channel: Channel | null, saw: number | null): CustomerMessage {
    const row = this.conversation(conversationId)
    const known = (
      clientId
        ? this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND client_id = ?').get(row.id, clientId)
        : this.db
            .prepare(
              `SELECT * FROM messages WHERE conversation_id = ? AND author = 'customer' AND handled_at IS NULL AND client_id IS NULL AND text = ?
               AND id = (SELECT MAX(id) FROM messages WHERE conversation_id = ? AND author = 'customer')`,
            )
            .get(row.id, text, row.id)
    ) as CustomerMessage | undefined
    if (known && known.text !== text) throw new NotAllowed('This message id was already used for a different message')
    if (known) return known
    const now = this.now().toISOString()
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO messages (conversation_id, author, text, at, client_id, channel, saw) VALUES (?, 'customer', ?, ?, ?, ?, ?)`)
      .run(row.id, text, now, clientId, channel, saw)
    this.db
      .prepare('UPDATE conversations SET last_customer_at = ?, first_reply_at = COALESCE(first_reply_at, ?) WHERE id = ?')
      .run(now, now, row.id)
    this.event(row.account_id, row.awb, row.id, 'customer_message', 'customer', {})
    return this.db.prepare('SELECT * FROM messages WHERE id = ?').get(lastInsertRowid) as CustomerMessage
  }

  private unhandled(conversationId: string): CustomerMessage[] {
    return this.db
      .prepare(`SELECT * FROM messages WHERE conversation_id = ? AND author = 'customer' AND handled_at IS NULL ORDER BY id`)
      .all(conversationId) as CustomerMessage[]
  }

  private async answerUpTo(conversationId: string, messageId: number) {
    for (const message of this.unhandled(conversationId)) if (message.id <= messageId) await this.answer(conversationId, message)
  }

  private replyTo(messageId: number): string[] {
    const reply = this.db.prepare('SELECT r.text FROM messages m JOIN messages r ON r.id = m.reply_id WHERE m.id = ?').get(messageId) as { text: string } | undefined
    return reply ? [reply.text] : []
  }

  private handled(message: CustomerMessage, replyId: number | null = null) {
    this.db.prepare('UPDATE messages SET handled_at = ?, reply_id = ? WHERE id = ?').run(this.now().toISOString(), replyId, message.id)
  }

  private async answer(conversationId: string, message: CustomerMessage) {
    const row = this.conversation(conversationId)
    const text = message.text.slice(0, LONGEST_READ)
    const saysStop = isOptOut(normalize(text))
    const tries = message.tries ?? 0
    if (row.status === 'opted_out' || (row.handled_by !== 'agent' && !saysStop)) return this.handled(message)
    if (tries >= MAX_TRIES) {
      this.setStatus(row, 'needs_human', 'The agent could not answer a message')
      return this.handled(message)
    }
    this.db.prepare('UPDATE messages SET tries = ? WHERE id = ?').run(tries + 1, message.id)
    if (tries > 0) this.event(row.account_id, row.awb, row.id, 'message_picked_up', 'system', { message: message.id })
    try {
      await this.respond(row, text, message)
    } catch (error) {
      log('reply_failed', { conversation: row.id, error })
      const ndr = this.ndr(row)
      if (saysStop) {
        this.setStatus(this.conversation(row.id), 'opted_out', null)
        this.rememberOptOut(row, ndr)
        this.writeBack.queue({ conversationId: row.id, accountId: row.account_id, awb: row.awb }, { action: 'opt-out', payload: {} }, 'customer')
        return this.handled(message)
      }
      if (this.mustStaySilent(row.id, message.id)) return this.handled(message)
      this.setStatus(this.conversation(row.id), 'needs_human', 'The agent hit an error while answering')
      this.handled(message, this.speak(row.id, 'agent', [{ key: 'handoff' }], row.language, ndr, message.channel))
    }
  }

  private mustStaySilent(id: string, messageId: number) {
    const { status, handled_by } = this.conversation(id)
    if (status === 'opted_out' || handled_by !== 'agent') return true
    return this.unhandled(id).some((later) => later.id > messageId && isOptOut(normalize(later.text.slice(0, LONGEST_READ))))
  }

  private async respond(row: ConversationRow, text: string, message: CustomerMessage) {
    const ndr = this.ndr(row)
    const brand = brandConfig(row.brand)
    const state = JSON.parse(row.state) as AgentState
    const tapped = readTap(text, this.chatOptions(row), row.language)
    const heard = tapped ?? await understand(text, {
      state,
      ndr,
      language: row.language,
      now: this.now(),
      reader: row.simulated ? RULES_ONLY : this.options.reader,
      onCall: message.channel === 'voice',
      record: (call) =>
        this.db
          .prepare(
            `INSERT INTO llm_calls (conversation_id, at, model, prompt, output, input_tokens, output_tokens, cost_inr, latency_ms, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(row.id, this.now().toISOString(), call.model, call.prompt, call.output ? JSON.stringify(call.output) : null, call.inputTokens, call.outputTokens, costInr(call.model, call.inputTokens, call.outputTokens, this.options.inrPerUsd), call.latencyMs, call.error),
    })
    const optsOut = heard.intents.has('opt_out')
    if (row.handled_by === 'agent' && this.conversation(row.id).handled_by !== 'agent' && !optsOut) return this.handled(message)
    const before = this.db
      .prepare(`SELECT text FROM messages WHERE conversation_id = ? AND author = 'customer' AND id < ? ORDER BY id DESC LIMIT 1`)
      .get(row.id, message.id) as { text: string } | undefined
    const language = allowedLanguage(brand, message.channel === 'voice' ? spokenLanguage(text, row.language, heard.lang) : heard.lang)
    const decision = await decide(state, heard, {
      sawQuestion: message.saw === null ? !row.last_agent_at || message.at >= row.last_agent_at : message.saw >= this.lastAgentMessage(row.id),
      repeated: before !== undefined && normalize(before.text) === normalize(message.text),
      now: this.now(),
      ndr,
      brand,
      isServiceable: (pincode) => this.isServiceable(row.account_id, pincode),
    })
    this.event(row.account_id, row.awb, row.id, 'understood', 'agent', { intents: [...heard.intents], date: heard.date, slot: heard.slot, by: heard.source, message: message.id })
    if (message.channel === 'voice') for (const { payload } of decision.writes) if (payload.note) payload.note = 'Confirmed by customer on a call'
    await this.carryOut(row, ndr, decision, 'agent')
    if (row.status === 'needs_human' && decision.status === 'active') Object.assign(decision, { status: 'needs_human', reason: row.status_reason })
    this.db.transaction(() => {
      const silent = !optsOut && this.mustStaySilent(row.id, message.id)
      this.saveDecision(row, decision, language)
      this.handled(message, silent ? null : this.speak(row.id, 'agent', decision.say, language, ndr, message.channel))
    })()
  }

  private closeOlderChats(accountId: string, awb: string, newest: string) {
    const older = this.db
      .prepare(`SELECT * FROM conversations WHERE account_id = ? AND awb = ? AND id != ? AND source = 'live' AND status = 'active' AND handled_by = 'agent'`)
      .all(accountId, awb, newest) as ConversationRow[]
    for (const row of older) this.setStatus(row, 'closed', 'A newer failed attempt has its own chat')
  }

  private async answerMissed(now: Date) {
    const missed = this.db
      .prepare(
        `SELECT m.conversation_id AS id, MAX(m.id) AS last FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE m.author = 'customer' AND m.handled_at IS NULL AND m.at <= ? AND c.source != 'eval' GROUP BY m.conversation_id`,
      )
      .all(new Date(now.getTime() - UNANSWERED_AFTER_MS).toISOString()) as { id: string; last: number }[]
    for (const { id, last } of missed) await this.whenFree(id, () => this.answerUpTo(id, last))
  }

  private async recheckWrites() {
    for (const due of this.writeBack.dueChecks()) {
      await this.whenFree(due.conversation_id, async () => {
        const outcome = await this.locks.run(writeLock(due), () => this.writeBack.recheck(due))
        const request = { action: due.action, payload: JSON.parse(due.payload) } as WriteRequest
        if (outcome) this.event(due.account_id, due.awb, due.conversation_id, 'write_corrected', 'system', { action: due.action, ...timeOnly(request) })
      })
    }
  }

  private async whenFree(conversationId: string, work: () => Promise<void>) {
    if (this.locks.isBusy(conversationId)) return
    try {
      await this.locks.run(conversationId, work)
    } catch (error) {
      log('follow_up_failed', { conversation: conversationId, error })
    }
  }

  isQuiet(): boolean {
    const { from, until } = this.options.quietHours ?? QUIET_HOURS
    const hour = istHour(this.now())
    return from > until ? hour >= from || hour < until : hour >= from && hour < until
  }

  async tick() {
    const now = this.now()
    const quiet = this.isQuiet()
    await this.answerMissed(now)
    const waiting = this.db
      .prepare(
        `SELECT * FROM conversations WHERE status = 'active' AND handled_by = 'agent' AND source != 'eval'
         AND last_agent_at IS NOT NULL AND (last_customer_at IS NULL OR last_customer_at <= last_agent_at)
         AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.author = 'customer' AND m.handled_at IS NULL)`,
      )
      .all() as ConversationRow[]
    for (const row of waiting) {
      const silentMs = now.getTime() - Date.parse(row.last_agent_at!)
      if (!row.reminded_at && silentMs >= this.options.reminderAfterMs && !quiet) {
        await this.locks.run(row.id, async () => this.remind(row.id))
      } else if (row.reminded_at && silentMs >= this.options.handOffAfterMs) {
        await this.locks.run(row.id, async () => this.giveUp(row.id))
      }
    }
    await this.retryWrites()
    await this.recheckWrites()
  }

  private remind(id: string) {
    const row = this.conversation(id)
    if (row.status !== 'active' || row.reminded_at || row.handled_by !== 'agent') return
    const ndr = this.ndr(row)
    const state = JSON.parse(row.state) as AgentState
    const says: Say[] = [{ key: 'reminder' }]
    if (state.awaiting === 'confirm') says.push(...confirmation(state.draft, ndr))
    else if (row.first_reply_at && state.awaiting === 'slot') says.push({ key: 'ask_day_slot', vars: { days: this.dayList() } })
    else says.push({ key: OPENING[row.reason_code] ?? 'open_unreachable' })
    this.db.prepare('UPDATE conversations SET reminded_at = ? WHERE id = ?').run(this.now().toISOString(), id)
    this.event(row.account_id, row.awb, id, 'reminder_sent', 'agent', {})
    this.speak(id, 'agent', says, row.language, ndr)
  }

  private giveUp(id: string) {
    const row = this.conversation(id)
    if (row.status !== 'active' || (row.last_customer_at && row.last_agent_at && row.last_customer_at > row.last_agent_at)) return
    const reason = row.outcome ? 'Fix saved, but no delivery slot chosen' : 'No reply after one reminder'
    this.setStatus(row, 'needs_human', reason)
  }

  private async retryWrites() {
    for (const pending of this.writeBack.pending()) {
      await this.whenFree(pending.conversation_id, async () => {
        const outcome = await this.locks.run(writeLock(pending), () => this.writeBack.resume(pending.id))
        if (!outcome) return
        const row = this.conversation(pending.conversation_id)
        if (outcome.status === 'pending') {
          const waitedMs = this.now().getTime() - Date.parse(pending.created_at)
          if (waitedMs >= TELL_DESK_AFTER_MS && row.status === 'active' && row.handled_by === 'agent') this.setStatus(row, 'needs_human', SAVE_IS_LATE)
          return
        }
        this.recordOutcome(row, pending, outcome)
        if (row.status === 'opted_out' || pending.action === 'opt-out') return
        const ndr = this.ndr(row)
        const state = JSON.parse(row.state) as AgentState
        const decision: Decision = { state, say: [], writes: [], status: 'active' }
        if (outcome.status === 'confirmed') {
          this.applyDone(decision, { action: pending.action, payload: JSON.parse(pending.payload) }, outcome.shipment, ndr)
          this.finish(decision)
        } else {
          this.handleRejection(decision, { action: pending.action, payload: JSON.parse(pending.payload) } as WriteRequest, outcome.code, outcome.message, (status, reason, say) => {
            decision.status = status
            decision.reason = reason
            decision.say.push(...say)
          })
        }
        if (row.status === 'needs_human' && row.status_reason !== SAVE_IS_LATE) Object.assign(decision, { status: 'needs_human', reason: row.status_reason })
        this.saveDecision(row, decision, row.language)
        this.speak(row.id, 'agent', decision.say, row.language, ndr)
      })
    }
  }

  private async carryOut(row: ConversationRow, ndr: NdrEvent, decision: Decision, actor: string) {
    if (decision.writes.length === 0) return
    const stop = (status: Status, reason: string, say: Say[]) => {
      decision.status = status
      decision.reason = reason
      decision.say.push(...say)
    }
    if (decision.writes.some((w) => w.action === 'reattempt' || w.action === 'rto')) {
      const conflict = await this.changedElsewhere(row)
      if (conflict) return stop('needs_human', conflict, [{ key: 'handoff' }])
    }
    const optOutSay = decision.say.filter((s) => s.key === 'opted_out')
    if (optOutSay.length > 0) decision.say = decision.say.filter((s) => s.key !== 'opted_out')

    for (const write of decision.writes) {
      const outcome = await this.write(row, write, actor)
      if (outcome.status === 'confirmed') {
        this.applyDone(decision, write, outcome.shipment, ndr)
        continue
      }
      if (write.action === 'opt-out') continue
      if (outcome.status === 'pending') {
        if (write.action === 'reattempt' || write.action === 'rto') delete decision.state.done.reattempt
        stop('active', 'TMS is not answering. The write will be retried with the same key', [{ key: 'write_delayed' }])
        break
      }
      this.handleRejection(decision, write, outcome.code, outcome.message, stop)
      break
    }
    if (decision.status === 'opted_out') {
      this.rememberOptOut(row, ndr)
      decision.say = decision.say.filter((s) => s.key !== 'write_delayed')
      decision.say.push(...optOutSay)
      return
    }
    if (!decision.reason) this.finish(decision)
  }

  private handleRejection(
    decision: Decision,
    write: WriteRequest,
    code: string,
    message: string,
    stop: (status: Status, reason: string, say: Say[]) => void,
  ) {
    const { state } = decision
    if (code === 'OPTED_OUT') {
      decision.say = []
      return stop('opted_out', 'Customer had already opted out in the TMS', [])
    }
    if (code === 'NOT_SERVICEABLE' || code === 'BAD_PINCODE') {
      delete state.draft.address?.pincode
      state.awaiting = 'pincode'
      return stop('active', message, [{ key: 'not_serviceable', vars: { pincode: String(write.payload.pincode) } }])
    }
    if (code === 'BAD_DATE' || code === 'BAD_SLOT') {
      delete state.draft.date
      delete state.draft.slot
      state.awaiting = 'slot'
      return stop('active', message, [{ key: 'ask_day_slot', vars: { days: this.dayList() } }])
    }
    stop('needs_human', `TMS refused the update: ${message}`, [{ key: 'handoff' }])
  }

  private applyDone(decision: Decision, write: WriteRequest, shipment: TmsShipment, ndr: NdrEvent) {
    const { state, say } = decision
    if (write.action === 'reattempt') {
      const { date, slot } = write.payload as { date: string; slot: Slot }
      state.done.reattempt = { date, slot }
      say.push({ key: 'done_reattempt', vars: { date: `@date:${date}`, slot: `@slot:${slot}` } })
      delete state.draft.date
      delete state.draft.slot
    } else if (write.action === 'address') {
      state.done.address = shipment.address
      say.push({ key: 'done_address', vars: { address: formatAddress(shipment.address) } })
      delete state.draft.address
    } else if (write.action === 'payment-mode') {
      state.done.prepaid = true
      say.push({ key: 'done_prepaid', vars: { amount: ndr.cod_amount, link: shipment.payment_link ?? '' } })
      delete state.draft.prepaid
    } else if (write.action === 'rto') {
      state.done.rto = true
      say.push({ key: 'done_rto' })
      state.draft = {}
    }
  }

  private finish(decision: Decision) {
    const { state } = decision
    if (state.done.rto || state.done.reattempt) {
      state.awaiting = 'nothing'
      decision.status = 'resolved'
      return
    }
    state.awaiting = 'slot'
    decision.status = 'active'
    decision.say.push({ key: 'ask_day_slot', vars: { days: this.dayList() } })
  }

  private dayList() {
    const now = this.now()
    const today = Date.parse(`${istDate(now)}T00:00:00Z`)
    const dates = [0, 1, 2, 3].map((i) => new Date(today + i * 86_400_000).toISOString().slice(0, 10))
    return `@days:${dates.filter((date) => openSlots(date, now).length > 0).join(',')}`
  }

  private async write(row: ConversationRow, request: WriteRequest, actor: string) {
    const target = { conversationId: row.id, accountId: row.account_id, awb: row.awb }
    this.event(row.account_id, row.awb, row.id, 'write_requested', actor, { action: request.action, ...timeOnly(request) })
    const outcome = await this.locks.run(writeLock(row), () => this.writeBack.execute(target, request, actor))
    this.recordOutcome(row, { action: request.action, payload: JSON.stringify(request.payload), actor }, outcome)
    return outcome
  }

  private recordOutcome(
    row: ConversationRow,
    write: Pick<WriteRow, 'action' | 'payload' | 'actor'>,
    outcome: Awaited<ReturnType<WriteBack['execute']>>,
  ) {
    const detail: Record<string, unknown> = { action: write.action, ...timeOnly({ action: write.action, payload: JSON.parse(write.payload) }) }
    if (outcome.status === 'rejected') detail.reason = outcome.message
    if (outcome.status === 'confirmed' && outcome.replayed) detail.note = 'Already saved, not sent again'
    this.event(row.account_id, row.awb, row.id, `write_${outcome.status}`, write.actor, detail)
    if (outcome.status !== 'confirmed') return
    const now = this.now().toISOString()
    const outcomeName = { reattempt: 'reattempt', address: 'address_updated', 'payment-mode': 'prepaid', rto: 'rto', 'opt-out': null }[write.action]
    if (!outcomeName) return
    const keepBooking = write.action !== 'reattempt' && write.action !== 'rto'
    this.db
      .prepare(
        `UPDATE conversations SET outcome = CASE WHEN ? AND outcome = 'reattempt' THEN outcome ELSE ? END,
         resolved_at = COALESCE(resolved_at, ?),
         rescued_at = CASE WHEN ? = 'reattempt' THEN COALESCE(rescued_at, ?) WHEN ? = 'rto' THEN NULL ELSE rescued_at END WHERE id = ?`,
      )
      .run(keepBooking ? 1 : 0, outcomeName, now, write.action, now, write.action, row.id)
  }

  private async changedElsewhere(row: ConversationRow): Promise<string | null> {
    if (this.now().getTime() - Date.parse(row.opened_at) < STALE_AFTER_MS) return null
    const ours = this.db
      .prepare(`SELECT DISTINCT action FROM writes WHERE account_id = ? AND awb = ? AND attempts > 0 AND action IN ('reattempt', 'rto')`)
      .all(row.account_id, row.awb) as { action: 'reattempt' | 'rto' }[]
    const expected = ['NDR', ...ours.map(({ action }) => (action === 'rto' ? 'RTO_CONFIRMED' : 'REATTEMPT_SCHEDULED'))]
    try {
      const shipment = await this.client(row.account_id).getShipment(row.awb)
      return expected.includes(shipment.status) ? null : `Shipment was changed outside this chat (${shipment.status})`
    } catch (error) {
      if (error instanceof TmsUnavailable) return null
      throw error
    }
  }

  private async isServiceable(accountId: string, pincode: string): Promise<boolean> {
    if (!/^[1-9]\d{5}$/.test(pincode)) return false
    const cached = this.db.prepare('SELECT serviceable, checked_at FROM pincodes WHERE pincode = ?').get(pincode) as
      | { serviceable: number; checked_at: string }
      | undefined
    if (cached && this.now().getTime() - Date.parse(cached.checked_at) < PINCODE_CACHE_MS) return cached.serviceable === 1
    try {
      const { serviceable } = await this.client(accountId).getPincode(pincode)
      this.db
        .prepare('INSERT INTO pincodes VALUES (?, ?, ?) ON CONFLICT(pincode) DO UPDATE SET serviceable = excluded.serviceable, checked_at = excluded.checked_at')
        .run(pincode, serviceable ? 1 : 0, this.now().toISOString())
      return serviceable
    } catch (error) {
      if (error instanceof TmsUnavailable) return cityForPincode(pincode) !== null
      throw error
    }
  }

  takeOver(id: string, user: string, from = 'agent') {
    const row = this.conversation(id)
    if (row.handled_by === user) return
    if (row.handled_by !== 'agent' && row.handled_by !== from) throw new NotAllowed(`${row.handled_by} is already handling this chat.`)
    const { changes } = this.db.prepare('UPDATE conversations SET handled_by = ? WHERE id = ? AND handled_by = ?').run(user, id, row.handled_by)
    if (changes === 0) throw new NotAllowed('Someone else has just taken this chat.')
    this.event(row.account_id, row.awb, id, 'taken_over', user, {})
  }

  release(id: string, user: string, to: 'agent' | 'queue' = 'agent') {
    const row = this.conversation(id)
    if (row.handled_by !== user) throw new NotAllowed('You are not handling this chat.')
    this.db.prepare(`UPDATE conversations SET handled_by = 'agent' WHERE id = ?`).run(id)
    if (row.status === 'needs_human' && to === 'agent') this.setStatus(row, row.resolved_at ? 'resolved' : 'active', null)
    this.event(row.account_id, row.awb, id, 'released', user, { to: row.status === 'needs_human' ? to : 'agent' })
  }

  heldBy(user: string): string[] {
    const rows = this.db.prepare(`SELECT id FROM conversations WHERE handled_by = ? AND status NOT IN ('closed', 'opted_out')`).all(user) as { id: string }[]
    return rows.map((row) => row.id)
  }

  humanMessage(id: string, user: string, text: string) {
    const row = this.conversation(id)
    if (row.status === 'opted_out') throw new NotAllowed('This customer opted out. They must not be messaged.')
    if (row.handled_by !== user) throw new NotAllowed('Take over the conversation first.')
    if (promisesMoney(text)) throw new NotAllowed('Not sent. Brands do not allow offers of refunds, discounts or free delivery.')
    const ready = this.deskReplies(row).find((reply) => reply.text === text)
    this.addMessage(id, `human:${user}`, text, { gloss: ready?.gloss, spoken: ready?.spoken })
    this.event(row.account_id, row.awb, id, 'human_message', user, {})
  }

  deskReplies(row: ConversationRow) {
    const ndr = this.ndr(row)
    return DESK_REPLIES.map(({ key, label }) => {
      const says: Say[] = [{ key, vars: key === 'ask_day_slot' ? { days: this.dayList() } : undefined }]
      return { label, text: this.compose(says, row.language, ndr), gloss: this.compose(says, 'en', ndr), spoken: spoken(says, row.language, ndr) }
    })
  }

  takeNext(user: string): string | null {
    const next = this.db
      .prepare(
        `SELECT c.id FROM conversations c WHERE c.status = 'needs_human' AND c.handled_by = 'agent' AND c.source != 'eval'
         ORDER BY ${WAITING_SINCE} LIMIT 1`,
      )
      .get() as { id: string } | undefined
    if (!next) return null
    try {
      this.takeOver(next.id, user)
      return next.id
    } catch (error) {
      if (error instanceof NotAllowed) return this.takeNext(user)
      throw error
    }
  }

  finishCase(id: string, user: string, reason: string) {
    const row = this.conversation(id)
    if (row.status === 'opted_out') throw new NotAllowed('This customer opted out. The case is already finished.')
    if (row.handled_by !== user) throw new NotAllowed('Take over the conversation first.')
    this.setStatus(row, 'closed', reason, user)
    this.db.prepare(`UPDATE conversations SET handled_by = 'agent' WHERE id = ?`).run(id)
  }

  chatOptions(row: ConversationRow): ChatOptions | null {
    if (row.handled_by !== 'agent' || row.status === 'opted_out' || row.status === 'closed' || row.status === 'needs_human') return null
    return optionsFor(JSON.parse(row.state) as AgentState, this.ndr(row), brandConfig(row.brand), row.language, this.now())
  }

  async humanWrite(id: string, user: string, request: WriteRequest) {
    return this.locks.run(id, async () => {
      const row = this.conversation(id)
      if (row.status === 'opted_out') throw new NotAllowed('This customer opted out.')
      if (row.handled_by !== user) throw new NotAllowed('Take over the conversation first.')
      const ndr = this.ndr(row)
      const state = JSON.parse(row.state) as AgentState
      const outcome = await this.write(row, request, user)
      if (outcome.status === 'confirmed') {
        const decision: Decision = { state, say: [], writes: [], status: 'resolved' }
        this.applyDone(decision, request, outcome.shipment, ndr)
        const said = [...decision.say]
        this.finish(decision)
        this.saveDecision(row, decision, row.language)
        this.speak(id, `human:${user}`, said, row.language, ndr)
      } else if (outcome.status === 'pending' && state.done.reattempt && (request.action === 'reattempt' || request.action === 'rto')) {
        delete state.done.reattempt
        this.db.prepare('UPDATE conversations SET state = ? WHERE id = ?').run(JSON.stringify(state), id)
      }
      return outcome
    })
  }

  conversation(id: string): ConversationRow {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConversationRow | undefined
    if (!row) throw new NotFound('No such conversation')
    return row
  }

  ndr(row: Pick<ConversationRow, 'account_id' | 'awb'>): NdrEvent {
    const shipment = this.db.prepare('SELECT ndr FROM shipments WHERE account_id = ? AND awb = ?').get(row.account_id, row.awb) as { ndr: string }
    return JSON.parse(shipment.ndr)
  }

  private saveDecision(row: ConversationRow, decision: Decision, language: Lang) {
    this.db.prepare('UPDATE conversations SET state = ?, language = ? WHERE id = ?').run(JSON.stringify(decision.state), language, row.id)
    const current = this.conversation(row.id)
    if (current.status === 'opted_out' && decision.status !== 'opted_out') return
    this.setStatus(current, decision.status, decision.reason ?? null)
  }

  private setStatus(row: ConversationRow, status: Status, reason: string | null, actor = 'system') {
    this.db.prepare('UPDATE conversations SET status = ?, status_reason = ? WHERE id = ?').run(status, reason, row.id)
    if (status !== row.status) this.event(row.account_id, row.awb, row.id, 'status_changed', actor, { from: row.status, to: status, reason })
  }

  private rememberOptOut(row: ConversationRow, ndr: NdrEvent) {
    if (row.source === 'live') {
      this.db.prepare('INSERT INTO opt_outs VALUES (?, ?) ON CONFLICT DO NOTHING').run(hashPhone(ndr.customer.phone), this.now().toISOString())
    }
    this.event(row.account_id, row.awb, row.id, 'opted_out', 'customer', {})
    if (row.source !== 'live') return
    const others = this.db
      .prepare(
        `SELECT c.* FROM conversations c JOIN shipments s ON s.account_id = c.account_id AND s.awb = c.awb
         WHERE c.source = 'live' AND c.id != ? AND c.status != 'opted_out' AND json_extract(s.ndr, '$.customer.phone') = ?`,
      )
      .all(row.id, ndr.customer.phone) as ConversationRow[]
    for (const other of others) {
      this.setStatus(other, 'opted_out', 'Customer said STOP in the chat for another parcel')
      this.writeBack.queue({ conversationId: other.id, accountId: other.account_id, awb: other.awb }, { action: 'opt-out', payload: {} }, 'customer')
    }
  }

  private isOptedOut(phone: string) {
    return this.db.prepare('SELECT 1 FROM opt_outs WHERE phone_hash = ?').get(hashPhone(phone)) !== undefined
  }

  private agentMessages(id: string): string[] {
    return (this.db.prepare(`SELECT text FROM messages WHERE conversation_id = ? AND author = 'agent' ORDER BY id`).all(id) as { text: string }[]).map((m) => m.text)
  }

  private lastAgentMessage(id: string): number {
    return (this.db.prepare(`SELECT MAX(id) AS id FROM messages WHERE conversation_id = ? AND author != 'customer'`).get(id) as { id: number | null }).id ?? 0
  }

  private speak(id: string, author: string, says: Say[], lang: Lang, ndr: NdrEvent, channel: Channel | null = null): number | null {
    const text = this.compose(says, lang, ndr)
    if (!text) return null
    return this.addMessage(id, author, text, { gloss: lang === 'en' ? null : this.compose(says, 'en', ndr), spoken: spoken(says, lang, ndr), channel })
  }

  private addMessage(id: string, author: string, text: string, more: { gloss?: string | null; spoken?: string; channel?: Channel | null } = {}): number {
    const at = this.now().toISOString()
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO messages (conversation_id, author, text, at, gloss, spoken, channel) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, author, text, at, more.gloss ?? null, more.spoken ?? null, more.channel ?? null)
    if (author !== 'customer') this.db.prepare('UPDATE conversations SET last_agent_at = ? WHERE id = ?').run(at, id)
    return Number(lastInsertRowid)
  }

  event(accountId: string, awb: string, conversationId: string | null, type: string, actor: string, detail: object, at?: string) {
    this.db
      .prepare('INSERT INTO events (account_id, awb, conversation_id, at, type, actor, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(accountId, awb, conversationId, at ?? this.now().toISOString(), type, actor, JSON.stringify(detail))
    log(type, { awb, conversation: conversationId, actor, ...detail })
  }

  private compose(says: Say[], lang: Lang, ndr: NdrEvent): string {
    const brand = brandConfig(ndr.brand)
    const base: Vars = {
      name: ndr.customer.name.split(' ')[0] ?? '',
      brand: ndr.brand,
      item: ndr.items[0]?.name ?? 'order',
      amount: ndr.cod_amount,
      awb: ndr.awb.slice(-4),
      contact: brand.contact,
    }
    const expand = (value: string | number): string | number => {
      if (typeof value !== 'string' || !value.startsWith('@')) return value
      const [kind, list] = [value.slice(1, value.indexOf(':')), value.slice(value.indexOf(':') + 1).split(',').filter(Boolean)]
      if (kind === 'date') return formatDate(list[0]!, lang)
      if (kind === 'slot') return formatSlot(list[0] as Slot, lang)
      if (kind === 'slots') return joinOr(list.map((slot) => formatSlot(slot as Slot, lang)), lang)
      return joinOr(list.map((date) => formatDate(date, lang)), lang)
    }
    return says
      .map((say) => {
        const vars = Object.fromEntries(Object.entries(say.vars ?? {}).map(([key, value]) => [key, expand(value)]))
        const text = render({ key: say.key, vars }, lang, base)
        return brand.tone === 'friendly' && say.key === 'hello' ? `${text} 👋` : text
      })
      .join('\n')
  }
}

const spoken = (says: Say[], lang: Lang, ndr: NdrEvent) => JSON.stringify({ lang: voiceLang(lang), lines: spokenLines(says, ndr) })

const writeLock = (row: { account_id: string; awb: string }) => `write:${row.account_id}:${row.awb}`

const hashPhone = (phone: string) => createHash('sha256').update(phone).digest('hex')

function timeOnly(request: WriteRequest) {
  return request.action === 'reattempt' ? { date: request.payload.date, slot: request.payload.slot } : {}
}
