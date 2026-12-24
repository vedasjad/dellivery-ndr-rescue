import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isAwaitingAddress, type AgentState } from '../agent/policy'
import type { Db } from '../db'
import { log } from '../log'
import { type ConversationRow, NotAllowed, type Service } from '../service'
import { costInr } from '../agent/llm'
import { clipsOf, recordings, spokenText, type FixedLine, type VoiceLang, voiceLang } from '../voice/script'
import { type Listener, ListenerBusy } from '../voice/listener'
import { asksToRepeat, isEcho, isReadable } from '../voice/talk'
import { perMinute } from './chat'

const SPEECH_PER_MINUTE = 20
const ALL_SPEECH_PER_MINUTE = 28
const LONGEST_SPEECH_SECONDS = 20
const RATE = 16_000
const WAV_HEADER = 44
const LARGEST_SPEECH = WAV_HEADER + LONGEST_SPEECH_SECONDS * RATE * 2

const StartBody = z.object({ from: z.enum(['customer', 'agent']) })
const EndBody = z.object({ seconds: z.number().min(0).max(24 * 3600), why: z.enum(['customer', 'finished', 'silent', 'left']) })
const SpeechQuery = z.object({ id: z.uuid(), over: z.enum(['0', '1']).default('0'), heard: z.coerce.number().int().min(0) })

const CALL_LINES = ['one_moment', 'not_heard', 'are_you_there', 'bye', 'bye_chat'] satisfies FixedLine[]

export interface CallOptions {
  service: Service
  db: Db
  listener: Listener | null
  byToken: (token: string) => ConversationRow
  inrPerUsd: number
}

interface SpokenMessage {
  spoken: string | null
}

export function callInfo(row: ConversationRow, listener: Listener | null) {
  if (!listener || Object.keys(recordings()).length === 0) return null
  const lang = voiceLang(row.language)
  const { awaiting } = JSON.parse(row.state) as AgentState
  return {
    lines: Object.fromEntries(CALL_LINES.map((line) => [line, clipsOf([line], lang)[0] ?? null])),
    micOff: isAwaitingAddress(awaiting),
    done: awaiting === 'nothing',
  }
}

export function callRoutes(app: FastifyInstance, { service, db, listener, byToken, inrPerUsd }: CallOptions) {
  if (!listener) return
  const limitCaller = perMinute(SPEECH_PER_MINUTE)
  const limitAll = perMinute(ALL_SPEECH_PER_MINUTE)

  const answered = (token: string) => {
    const row = byToken(token)
    if (!service.chatOptions(row)) throw new NotAllowed('The agent is not handling this chat')
    return row
  }

  app.post<{ Params: { token: string } }>('/api/chat/:token/call', (request) => {
    const row = answered(request.params.token)
    const { from } = StartBody.parse(request.body)
    service.event(row.account_id, row.awb, row.id, 'call_started', from === 'agent' ? 'agent' : 'customer', {})
    return { say: openingLines(lastSpoken(db, row.id), voiceLang(row.language)), after: lastMessageId(db, row.id) }
  })

  app.post<{ Params: { token: string } }>('/api/chat/:token/call/end', (request) => {
    const row = byToken(request.params.token)
    const { seconds, why } = EndBody.parse(request.body)
    service.event(row.account_id, row.awb, row.id, 'call_ended', why === 'customer' || why === 'left' ? 'customer' : 'agent', { seconds: Math.round(seconds), why })
    return { ok: true }
  })

  app.register(async (audio) => {
    audio.addContentTypeParser('audio/wav', { parseAs: 'buffer', bodyLimit: LARGEST_SPEECH }, (_request, body, done) => done(null, body))

    audio.post<{ Params: { token: string } }>('/api/chat/:token/call/speech', async (request) => {
      const row = answered(request.params.token)
      const { id, over, heard } = SpeechQuery.parse(request.query)
      const wav = request.body
      if (!Buffer.isBuffer(wav) || !isSpeechFile(wav)) throw new NotAllowed('Send 16 kHz mono WAV audio')

      const known = db.prepare('SELECT text FROM messages WHERE conversation_id = ? AND client_id = ?').get(row.id, id) as { text: string } | undefined
      if (known) {
        await service.receive(row.id, known.text, id, 'voice')
        return { result: 'answered' }
      }
      const { awaiting } = JSON.parse(row.state) as AgentState
      if (isAwaitingAddress(awaiting)) return { result: 'type_it' }
      limitCaller(row.id)
      limitAll('all')

      const text = await transcribe(row, wav)
      if (text === null) return { result: 'busy' }
      if (!isReadable(text)) return { result: 'nothing' }
      if (over === '1' && isEcho(text, wordsOf(lastSpoken(db, row.id)))) return { result: 'nothing' }
      if (asksToRepeat(text)) return { result: 'repeat' }
      await service.receive(row.id, text, id, 'voice', heard)
      return { result: 'answered' }
    })
  })

  async function transcribe(row: ConversationRow, wav: Buffer): Promise<string | null> {
    const started = Date.now()
    const item = service.ndr(row).items[0]?.name
    const save = db.prepare(
      `INSERT INTO llm_calls (conversation_id, at, model, prompt, output, input_tokens, output_tokens, cost_inr, latency_ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const prompt = JSON.stringify({ customer_message: `[${((wav.length - WAV_HEADER) / RATE / 2).toFixed(1)} seconds of speech, not stored]` })
    const record = (input: number, output: number, error: string | null) =>
      save.run(row.id, new Date().toISOString(), listener!.model, prompt, error ? null : JSON.stringify({ result: 'turned into text' }), input, output, costInr(listener!.model, input, output, inrPerUsd), Date.now() - started, error)
    try {
      const heard = await listener!.hear(wav, [row.brand, ...(item ? [item] : [])])
      record(heard.inputTokens, heard.outputTokens, null)
      return heard.text
    } catch (error) {
      record(0, 0, error instanceof Error ? error.message.slice(0, 200) : 'unknown')
      log('speech_failed', { conversation: row.id, error: error instanceof ListenerBusy ? 'quota' : error })
      return null
    }
  }
}

function lastSpoken(db: Db, conversationId: string): { lang: VoiceLang; lines: string[] } | null {
  const last = db
    .prepare(`SELECT spoken FROM messages WHERE conversation_id = ? AND author != 'customer' AND spoken IS NOT NULL ORDER BY id DESC LIMIT 1`)
    .get(conversationId) as SpokenMessage | undefined
  return last?.spoken ? JSON.parse(last.spoken) : null
}

const lastMessageId = (db: Db, conversationId: string) =>
  (db.prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?').get(conversationId) as { id: number | null }).id ?? 0

const wordsOf = (spoken: ReturnType<typeof lastSpoken>) => (spoken ? spoken.lines.map((line) => spokenText(line, spoken.lang) ?? '').join(' ') : '')

export function openingLines(spoken: ReturnType<typeof lastSpoken>, lang: VoiceLang): string[] {
  if (!spoken) return clipsOf(['hello', 'which_time'], lang)
  const lines = spoken.lines.filter((line) => line !== 'say_stop' && line !== 'hello')
  if (lines.length < spoken.lines.length) lines.splice(-1, 0, 'say_stop')
  return clipsOf(['hello', ...lines], spoken.lang)
}

function isSpeechFile(wav: Buffer) {
  return (
    wav.length > WAV_HEADER &&
    wav.toString('latin1', 0, 4) === 'RIFF' &&
    wav.toString('latin1', 8, 16) === 'WAVEfmt ' &&
    wav.readUInt16LE(20) === 1 &&
    wav.readUInt16LE(22) === 1 &&
    wav.readUInt32LE(24) === RATE &&
    wav.readUInt16LE(34) === 16
  )
}
