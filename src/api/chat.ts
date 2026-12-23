import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db'
import { type ConversationRow, NotAllowed, NotFound, type Service } from '../service'
import type { NdrEvent } from '../types'

const StartBody = z.object({
  reason: z.enum(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'COD_NOT_READY', 'CUSTOMER_REFUSED', 'FUTURE_DELIVERY_REQUESTED']),
  language: z.enum(['en', 'hi', 'ta']),
})
const MessageBody = z.object({ text: z.string().trim().min(1).max(1000) })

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

export function chatRoutes(app: FastifyInstance, service: Service, db: Db, liveAccountId: string | null) {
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
    const messages = db.prepare('SELECT id, author, text, at FROM messages WHERE conversation_id = ? ORDER BY id').all(row.id) as {
      id: number
      author: string
      text: string
      at: string
    }[]
    return {
      brand: row.brand,
      item: ndr.items[0]?.name ?? '',
      awb: row.awb,
      language: row.language,
      optedOut: row.status === 'opted_out',
      withPerson: row.handled_by !== 'agent',
      messages: messages.map((m) => ({ ...m, author: m.author === 'customer' ? 'customer' : m.author === 'agent' ? 'agent' : 'person' })),
    }
  })

  app.post<{ Params: { token: string } }>('/api/chat/:token/messages', async (request) => {
    const row = byToken(request.params.token)
    limitMessages(row.id)
    await service.receive(row.id, MessageBody.parse(request.body).text)
    return { ok: true }
  })
}
