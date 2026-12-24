import type { Lang, NdrEvent } from '../types'
import { correctLine1, namesAUnit, parseMessage } from './address'
import { istDate } from './dates'
import { detectLanguage, normalize } from './language'
import { type LlmCallRecord, type LlmReader, ON_A_CALL } from './llm'
import { hidePlaces } from './places'
import { type AgentState, isAwaitingAddress } from './policy'
import { asksToStopMessages, explainsEveryWord, onlyStopsTheRider, readWithRules } from './rules'
import type { Understanding } from './understanding'

const ASKED: Record<AgentState['awaiting'], string> = {
  need: 'whether the customer still wants the order, and how to proceed',
  slot: 'which day and time suits the customer for delivery',
  address: 'the full address with landmark and pincode',
  house: 'the house or flat number',
  landmark: 'a landmark near the house',
  pincode: 'the pincode',
  confirm: 'to confirm the details shown, yes or no',
  nothing: 'nothing, the request is already complete',
}

export interface UnderstandContext {
  state: AgentState
  ndr: NdrEvent
  language: Lang
  now: Date
  reader: LlmReader
  onCall?: boolean
  record: (call: LlmCallRecord) => void
}

export async function understand(raw: string, context: UnderstandContext): Promise<Understanding> {
  const { state, ndr, now } = context
  const awaitingAddress = isAwaitingAddress(state.awaiting)
  const parsed = parseMessage(raw, {
    expectingAddress: awaitingAddress,
    customerName: ndr.customer.name,
    brand: ndr.brand,
  })
  const rules = readWithRules(parsed.rest, now)
  const namesATime = rules.date !== null || rules.slot !== null
  const corrected = namesATime && !namesAUnit(raw) ? null : correctLine1(raw, state.draft.address?.line1, parsed.address?.line1)
  const address = corrected ? { ...parsed.address, line1: corrected } : fitToQuestion(raw, parsed.address, rules.intents.size, state.awaiting)
  const lang = detectLanguage(raw, context.language)
  const withAddress = (reading: typeof rules, source: 'rules' | 'llm'): Understanding => {
    if (address) reading.intents.add('address')
    return { ...reading, lang, address, source }
  }

  const words = parsed.rest.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length
  const understood = explainsEveryWord(parsed.rest, rules)
  const onlyAddress = address !== null && words <= 2
  const mightHideAddress = awaitingAddress && !address && rules.intents.size === 0
  if (rules.intents.has('opt_out') || understood || onlyAddress || mightHideAddress || !context.reader.enabled) {
    return withAddress(rules, 'rules')
  }

  const masked = hidePlaces(parsed.masked, [ndr.address.line1, ndr.address.landmark, state.draft.address?.line1, state.draft.address?.landmark])
  const reading = await context.reader.read(masked, ASKED[state.awaiting], now, context.record, context.onCall ? ON_A_CALL : undefined)
  if (!reading) return withAddress(rules, 'rules')
  const namedOnlyASlot = rules.slot !== null && rules.date === null
  if (namedOnlyASlot && reading.date === istDate(now)) reading.date = null
  for (const intent of ['discount', 'refund'] as const) {
    if (!rules.intents.has(intent)) continue
    reading.intents.add(intent)
    reading.intents.delete('confirm')
  }
  const onlyAngry = rules.intents.has('abuse') && !asksToStopMessages(parsed.rest)
  if (reading.intents.has('opt_out') && (onlyAngry || onlyStopsTheRider(parsed.rest))) {
    reading.intents.delete('opt_out')
    if (onlyAngry) reading.intents.add('abuse')
  }
  return withAddress(reading, 'llm')
}

function fitToQuestion(
  raw: string,
  address: Understanding['address'],
  otherIntents: number,
  awaiting: AgentState['awaiting'],
): Understanding['address'] {
  const text = normalize(raw).replace(/^[\s,.]+|[\s,.]+$/g, '')
  if (awaiting === 'landmark') {
    if (address?.line1 && !address.landmark && !/\d/.test(address.line1)) return { landmark: address.line1 }
    if (!address && otherIntents === 0 && text.length >= 3 && text.length <= 60) return { landmark: text }
  }
  if (awaiting === 'house' && !address?.pincode && !address?.landmark) {
    const number = text.match(/(?=[\w/-]*\d)[\w/-]{1,8}/)?.[0]
    if (number && text.split(' ').length <= 5) return { houseNumber: number }
  }
  return address
}
