import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CHAT_UI, type ChatOptions, type Option } from '../agent/options'
import type { AgentState } from '../agent/policy'
import { formatDate, formatSlot } from '../agent/replies'
import type { Db } from '../db'
import { type ConversationRow, NotAllowed, NotFound, type Service } from '../service'
import type { NdrEvent } from '../types'
import type { Listener } from '../voice/listener'
import { clipsOf } from '../voice/script'
import { callInfo, callRoutes } from './call'

const StartBody = z.object({
  reason: z.enum(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'COD_NOT_READY', 'CUSTOMER_REFUSED', 'FUTURE_DELIVERY_REQUESTED']),
  language: z.enum(['en', 'hi', 'ta']),
})
const MessageBody = z.object({ text: z.string().trim().min(1).max(1000), id: z.uuid().optional() })

const TRIALS_PER_MINUTE = 12
const MESSAGES_PER_MINUTE = 20

export function perMinute(limit: number) {
  const hits = new Map<string, number[]>()
  return (key: string) => {
    const now = Date.now()
    const recent = (hits.get(key) ?? []).filter((at) => now - at < 60_000)
    if (recent.length >= limit) throw new NotAllowed('Too many requests. Please wait a minute.')
    hits.set(key, [...recent, now])
    if (hits.size > 5_000) hits.clear()
  }
}

export interface ChatApiOptions {
  service: Service
  db: Db
  liveAccountId: string | null
  listener: Listener | null
  inrPerUsd: number
}

export function chatRoutes(app: FastifyInstance, { service, db, liveAccountId, listener, inrPerUsd }: ChatApiOptions) {
  const limitTrials = perMinute(TRIALS_PER_MINUTE)
  const limitMessages = perMinute(MESSAGES_PER_MINUTE)

  const byToken = (token: string) => {
    const row = db.prepare('SELECT * FROM conversations WHERE token = ?').get(token) as ConversationRow | undefined
    if (!row) throw new NotFound('This chat link is not valid')
    return row
  }

  app.post('/api/try', async (request) => {
    const { reason, language } = StartBody.parse(request.body)
    limitTrials('all')
    if (!liveAccountId) throw new NotAllowed('No TMS account is connected')
    const unused = db
      .prepare(
        `SELECT s.ndr FROM shipments s WHERE s.account_id = ? AND s.reason_code = ? AND json_extract(s.ndr, '$.customer.preferred_language') = ?
         AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.account_id = s.account_id AND c.awb = s.awb)
         ORDER BY RANDOM() LIMIT 1`,
      )
      .get(liveAccountId, reason, language) as { ndr: string } | undefined
    const ndr: NdrEvent = unused
      ? JSON.parse(unused.ndr)
      : await service.client(liveAccountId).createSandboxNdr({ reason_code: reason, language })
    const { id } = await service.start(liveAccountId, ndr.awb, 'manual', ndr)
    return { token: service.conversation(id).token }
  })

  app.get<{ Params: { token: string } }>('/api/chat/:token', (request) => {
    const row = byToken(request.params.token)
    const ndr = service.ndr(row)
    const messages = db.prepare('SELECT id, author, text, at, spoken, channel FROM messages WHERE conversation_id = ? ORDER BY id').all(row.id) as {
      id: number
      spoken: string | null
      channel: string | null
      author: string
      text: string
      at: string
    }[]
    const options = withoutMeaning(service.chatOptions(row))
    return {
      brand: row.brand,
      item: ndr.items[0]?.name ?? '',
      awb: row.awb,
      language: row.language,
      amount: ndr.cod_amount,
      ui: CHAT_UI[row.language],
      delivery: deliveryState(row),
      options,
      call: options && callInfo(row, listener),
      steps: row.source === 'manual' ? stepsOf(db, row) : null,
      optedOut: row.status === 'opted_out',
      withPerson: row.handled_by !== 'agent',
      messages: messages.map(({ spoken, ...m }) => ({ ...m, say: spoken ? sayOf(spoken) : [], author: m.author === 'customer' ? 'customer' : m.author === 'agent' ? 'agent' : 'person' })),
    }
  })

  callRoutes(app, { service, db, listener, byToken, inrPerUsd })

  app.post<{ Params: { token: string } }>('/api/chat/:token/messages', async (request) => {
    const row = byToken(request.params.token)
    limitMessages(row.id)
    const { text, id } = MessageBody.parse(request.body)
    await service.receive(row.id, text, id)
    return { ok: true }
  })
}

function sayOf(spoken: string): string[] {
  const { lang, lines } = JSON.parse(spoken)
  return clipsOf(lines, lang)
}

function withoutMeaning(options: ChatOptions | null) {
  const plain = ({ label, text }: Option) => ({ label, text })
  return options && { ...options, buttons: options.buttons.map(plain), days: options.days.map((day) => ({ label: day.label, slots: day.slots.map(plain) })) }
}

function deliveryState(row: ConversationRow) {
  const { done } = JSON.parse(row.state) as AgentState
  if (done.rto) return { state: 'returning' as const, when: null }
  if (done.reattempt) return { state: 'booked' as const, when: `${formatDate(done.reattempt.date, row.language)}, ${formatSlot(done.reattempt.slot, row.language)}` }
  return { state: done.prepaid ? ('paid' as const) : ('failed' as const), when: null }
}

function stepsOf(db: Db, row: ConversationRow) {
  const events = db
    .prepare('SELECT id, at, type, actor, detail FROM events WHERE account_id = ? AND awb = ? AND (conversation_id = ? OR conversation_id IS NULL) ORDER BY at, id')
    .all(row.account_id, row.awb, row.id) as { detail: string }[]
  return events.map((event) => ({ ...event, detail: JSON.parse(event.detail) }))
}
