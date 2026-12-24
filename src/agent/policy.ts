import type { BrandConfig } from '../brands'
import type { Address, NdrEvent, Slot, WriteRequest } from '../types'
import type { AddressParts } from './address'
import { cityForPincode } from './cities'
import { bookableDates, checkDate, checkSlot, SLOTS } from './dates'
import type { ReplyKey, Say } from './replies'
import type { Intent, Understanding } from './understanding'

export type Awaiting = 'need' | 'slot' | 'address' | 'house' | 'landmark' | 'pincode' | 'confirm' | 'nothing'
export type Status = 'active' | 'resolved' | 'needs_human' | 'closed' | 'opted_out'

export interface Draft {
  date?: string
  slot?: Slot
  address?: Partial<Address> & { noLandmark?: boolean }
  prepaid?: boolean
  rto?: string
}

export interface AgentState {
  awaiting: Awaiting
  draft: Draft
  done: { reattempt?: { date: string; slot: Slot }; address?: Address; prepaid?: boolean; rto?: boolean }
  asked: { house: boolean; landmark: boolean; addressAgain: boolean }
  misses: number
  offTopic: number
  pincodeMisses: number
  newAddressAsks?: number
}

export interface PolicyContext {
  now: Date
  ndr: NdrEvent
  brand: BrandConfig
  isServiceable: (pincode: string) => Promise<boolean>
  sawQuestion?: boolean
  repeated?: boolean
}

export interface Decision {
  state: AgentState
  say: Say[]
  writes: WriteRequest[]
  status: Status
  reason?: string
}

export const initialState = (reason: string): AgentState => ({
  awaiting: reason === 'ADDRESS_ISSUE' ? 'address' : reason === 'FUTURE_DELIVERY_REQUESTED' ? 'slot' : 'need',
  draft: {},
  done: {},
  asked: { house: false, landmark: false, addressAgain: false },
  misses: 0,
  offTopic: 0,
  pincodeMisses: 0,
})

export const isAwaitingAddress = (awaiting: Awaiting) =>
  awaiting === 'address' || awaiting === 'house' || awaiting === 'landmark' || awaiting === 'pincode'

const MAX_MISSES = 3
const MAX_OFF_TOPIC = 4
const MAX_ADDRESS_ASKS = 2

export async function decide(previous: AgentState, heard: Understanding, context: PolicyContext): Promise<Decision> {
  const state = structuredClone(previous)
  const { intents } = heard
  const { ndr, brand, now } = context
  const say: Say[] = []
  const is = (...names: Intent[]) => names.some((name) => intents.has(name))
  const result = (status: Status, writes: WriteRequest[] = [], reason?: string): Decision => ({
    state,
    say,
    writes,
    status,
    reason,
  })
  const handOff = (reason: string) => {
    say.push({ key: 'handoff' })
    return result('needs_human', [], reason)
  }

  const asksForOffer = is('discount', 'refund')
  const givesTime = Boolean(heard.date || heard.slot || heard.anySlot)
  const givesAddress = heard.address !== null
  const givesDetails = givesTime || givesAddress || is('prepaid')
  const cancels = is('cancel') && !givesDetails
  const confirms = is('confirm') && !is('deny') && !asksForOffer
  const agreesToReturn = cancels && Boolean(state.draft.rto) && !is('deny') && !asksForOffer && (is('confirm') || !context.repeated)
  const saysYes = state.awaiting === 'confirm' && (agreesToReturn || (confirms && !cancels && !changesDraft(state.draft, heard)))
  const tooLate = saysYes && state.draft.date && state.draft.slot ? checkSlot(state.draft.date, state.draft.slot, now) : null
  const agreed = saysYes && !tooLate && context.sawQuestion !== false

  if (is('opt_out')) {
    const writes = agreed ? draftWrites(state.draft) : []
    state.awaiting = 'nothing'
    state.draft = {}
    say.push({ key: 'opted_out' })
    return result('opted_out', [...writes, { action: 'opt-out', payload: {} }])
  }

  if (is('already_received')) return handOff('Customer says the order was already delivered')
  if (is('already_paid')) return handOff('Customer says the order is already paid')
  if (is('human') && !givesDetails) return handOff('Customer asked for a person')

  if (is('abuse') && !givesDetails && !cancels && !is('wants_delivery')) {
    state.draft = {}
    state.awaiting = 'nothing'
    say.push({ key: 'abuse_close', vars: { contact: brand.contact } })
    return result('closed', [], 'abuse')
  }

  if (state.done.rto) {
    if (givesDetails || is('wants_delivery', 'deny')) return handOff('Customer wants the order after confirming a return')
    say.push({ key: is('thanks', 'confirm') ? 'welcome' : 'done_rto' })
    return result('resolved')
  }

  if (is('address_correct') && !givesAddress) {
    state.asked.addressAgain = true
    delete state.newAddressAsks
  } else if (is('address') && !givesAddress && givesDetails) {
    if (!brand.allowedActions.includes('address')) return handOff('Customer wants to change the address')
    state.newAddressAsks ??= 0
  }
  if (asksForOffer) say.push({ key: 'no_offer' })

  if (agreed) return result('active', draftWrites(state.draft))
  if (tooLate) {
    delete state.draft.date
    delete state.draft.slot
    state.awaiting = 'slot'
    say.push(timeProblem(tooLate))
    return result('active')
  }
  if (saysYes) return propose()

  if (cancels) {
    if (!brand.allowedActions.includes('rto')) return handOff('Customer wants to cancel')
    state.draft = { rto: heard.cancelReason === 'not_ordered' ? 'Customer says not ordered' : 'Customer refused' }
    return propose()
  }

  if (givesDetails || is('no_landmark')) {
    state.misses = 0
    delete state.draft.rto
    if (is('prepaid')) {
      if (!brand.allowedActions.includes('prepaid')) return handOff('Customer wants to pay online')
      if (!state.done.prepaid) state.draft.prepaid = true
    }
    if (givesTime) applyTime()
    if (is('no_landmark') && state.draft.address) state.draft.address.noLandmark = true
    if (heard.address) {
      if (!brand.allowedActions.includes('address')) return handOff('Customer wants to change the address')
      mergeAddress(heard.address)
      if (heard.address.badPincode && !heard.address.pincode) {
        say.push({ key: 'bad_pincode', vars: { pincode: heard.address.badPincode } })
        return countPincodeMiss()
      }
    }
    if (say.some((s) => s.key.startsWith('problem_'))) {
      state.awaiting = 'slot'
      return result('active')
    }
    if (sameAsBooked()) {
      state.draft = {}
      state.awaiting = 'nothing'
      say.push(alreadySet())
      return result('resolved')
    }
    return advance()
  }

  if (is('address')) {
    state.newAddressAsks ??= 0
    return advance()
  }

  if (asksForOffer) {
    if (state.awaiting === 'confirm') return propose()
    if (state.awaiting === 'nothing') return result('resolved')
    say.push(...currentPrompt())
    return result('active')
  }

  if (is('off_topic')) {
    state.offTopic += 1
    if (state.offTopic >= MAX_OFF_TOPIC) return handOff('Repeated off-topic messages')
    say.push({ key: 'redirect' }, ...currentPrompt())
    return result('active')
  }

  if (is('question') && heard.question) {
    say.push(answer(heard.question), ...currentPrompt())
    return result(state.awaiting === 'nothing' ? 'resolved' : 'active')
  }

  if (is('deny')) {
    if (state.awaiting === 'confirm') {
      if (state.draft.rto) {
        state.draft = {}
        state.awaiting = 'slot'
        say.push({ key: 'keep_order' }, askDayAndSlot())
        return result('active')
      }
      state.awaiting = 'need'
      say.push({ key: 'what_to_change' })
      return result('active')
    }
    const openingAskedIfWanted = ndr.reason_code !== 'COD_NOT_READY' && ndr.reason_code !== 'ADDRESS_ISSUE'
    if (state.awaiting === 'need' && openingAskedIfWanted && brand.allowedActions.includes('rto')) {
      state.draft = { rto: 'Customer refused' }
      return propose()
    }
  }

  if (is('address_correct') && isAwaitingAddress(state.awaiting)) {
    delete state.draft.address
    return advance()
  }

  if (is('wants_delivery', 'confirm')) {
    if (state.awaiting === 'nothing') {
      say.push(state.done.reattempt ? alreadySet() : { key: 'welcome' })
      return result('resolved')
    }
    if (state.awaiting === 'need') {
      if (ndr.reason_code === 'COD_NOT_READY' && !is('wants_delivery') && !state.done.prepaid) {
        say.push({ key: 'offer_payment' })
        return result('active')
      }
      return advance()
    }
    const onlySlot = state.awaiting === 'slot' && state.draft.date ? openSlots(state.draft.date, now) : []
    if (onlySlot.length === 1) {
      state.misses = 0
      state.draft.slot = onlySlot[0]
      return advance()
    }
    if (is('wants_delivery')) return advance()
  }

  if (is('thanks') && state.awaiting === 'nothing') {
    say.push({ key: 'welcome' })
    return result('resolved')
  }

  state.misses += 1
  if (state.misses >= MAX_MISSES) return handOff('Agent did not understand the customer')
  say.push({ key: 'clarify' }, ...currentPrompt())
  return result(state.awaiting === 'nothing' ? 'resolved' : 'active')

  function applyTime() {
    if (heard.slot) state.draft.slot = heard.slot
    if (heard.date) {
      const problem = checkDate(heard.date, now)
      if (problem) {
        delete state.draft.date
        say.push(timeProblem(problem))
        return
      }
      state.draft.date = heard.date
    }
    if (heard.anySlot && !heard.slot && !state.draft.slot && state.draft.date) {
      state.draft.slot = openSlots(state.draft.date, now)[0]
    }
    const { date, slot } = state.draft
    if (date && slot) {
      const problem = checkSlot(date, slot, now)
      if (problem) {
        if (openSlots(date, now).length === 0) delete state.draft.date
        else delete state.draft.slot
        say.push(timeProblem(problem))
      }
    }
  }

  function mergeAddress(parts: AddressParts) {
    const address = (state.draft.address ??= {})
    if (parts.houseNumber) {
      const area = (address.line1 ?? ndr.address.line1).replace(/^[\d\w/-]*\d[\w/-]*,?\s+/, '')
      address.line1 = `${parts.houseNumber}, ${area}`
    }
    if (parts.line1) address.line1 = parts.line1
    if (parts.line1 || parts.houseNumber) delete state.newAddressAsks
    if (parts.landmark) address.landmark = parts.landmark
    if (parts.pincode) address.pincode = parts.pincode
  }

  function countPincodeMiss() {
    if (state.draft.address) delete state.draft.address.pincode
    state.pincodeMisses += 1
    state.awaiting = 'pincode'
    return state.pincodeMisses >= MAX_MISSES ? handOff('No deliverable pincode after 3 tries') : result('active')
  }

  function sameAsBooked() {
    const { date, slot, address, prepaid } = state.draft
    const booked = state.done.reattempt
    return Boolean(booked && date === booked.date && (!slot || slot === booked.slot) && !address && !prepaid)
  }

  async function advance(): Promise<Decision> {
    const { draft } = state
    if (state.newAddressAsks !== undefined) {
      state.newAddressAsks += 1
      if (state.newAddressAsks > MAX_ADDRESS_ASKS) return handOff('Customer has a new address but did not send it')
      state.asked.addressAgain = true
      state.awaiting = 'address'
      say.push({ key: 'ask_address' })
      return result('active')
    }
    const addressStillWrong =
      ndr.reason_code === 'ADDRESS_ISSUE' && !state.done.address && !draft.address && !draft.prepaid
    if (addressStillWrong && !state.asked.addressAgain) {
      state.asked.addressAgain = true
      state.awaiting = 'address'
      say.push({ key: 'ask_address' })
      return result('active')
    }

    if (draft.address) {
      const address = draft.address
      if (address.line1 && !address.pincode) {
        state.awaiting = 'pincode'
        say.push({ key: 'ask_pincode' })
        return result('active')
      }
      address.pincode ??= ndr.address.pincode
      if (!(await context.isServiceable(address.pincode))) {
        say.push({ key: 'not_serviceable', vars: { pincode: address.pincode } })
        return countPincodeMiss()
      }
      address.line1 ??= ndr.address.line1
      if (!/\d/.test(address.line1) && !state.asked.house) {
        state.asked.house = true
        state.awaiting = 'house'
        say.push({ key: 'ask_house' })
        return result('active')
      }
      if (!address.landmark && !address.noLandmark && !state.asked.landmark) {
        state.asked.landmark = true
        state.awaiting = 'landmark'
        say.push({ key: 'ask_landmark' })
        return result('active')
      }
      address.city = cityForPincode(address.pincode) ?? ndr.address.city
    }

    if (draft.date && !draft.slot) {
      state.awaiting = 'slot'
      say.push({ key: 'ask_slot', vars: { date: `@date:${draft.date}`, slots: `@slots:${openSlots(draft.date, now).join(',')}` } })
      return result('active')
    }
    if (draft.slot && !draft.date) {
      state.awaiting = 'slot'
      say.push({ key: 'ask_day', vars: { slot: `@slot:${draft.slot}`, days: days() } })
      return result('active')
    }
    if (!draft.date && !draft.address && !draft.prepaid) {
      state.awaiting = 'slot'
      say.push(askDayAndSlot())
      return result('active')
    }
    return propose()
  }

  function propose(): Decision {
    state.awaiting = 'confirm'
    say.push(...confirmation(state.draft, ndr))
    return result('active')
  }

  function currentPrompt(): Say[] {
    const { draft, awaiting } = state
    if (awaiting === 'confirm') return confirmation(draft, ndr)
    if (awaiting === 'slot') {
      if (draft.date) return [{ key: 'ask_slot', vars: { date: `@date:${draft.date}`, slots: `@slots:${openSlots(draft.date, now).join(',')}` } }]
      if (draft.slot) return [{ key: 'ask_day', vars: { slot: `@slot:${draft.slot}`, days: days() } }]
      return [askDayAndSlot()]
    }
    if (awaiting === 'address') return [{ key: 'ask_address' }]
    if (awaiting === 'house') return [{ key: 'ask_house' }]
    if (awaiting === 'landmark') return [{ key: 'ask_landmark' }]
    if (awaiting === 'pincode') return [{ key: 'ask_pincode' }]
    if (awaiting === 'need') return [{ key: ndr.reason_code === 'COD_NOT_READY' ? 'offer_payment' : 'offer_choice' }]
    return state.done.reattempt ? [alreadySet()] : []
  }

  function days() {
    return `@days:${bookableDates(now).join(',')}`
  }

  function askDayAndSlot(): Say {
    return { key: 'ask_day_slot', vars: { days: days() } }
  }

  function timeProblem(problem: 'past' | 'too_far' | 'sunday' | 'slot_passed'): Say {
    return { key: `problem_${problem}` satisfies ReplyKey, vars: { days: days() } }
  }

  function alreadySet(): Say {
    const { date, slot } = state.done.reattempt!
    return { key: 'already_set', vars: { date: `@date:${date}`, slot: `@slot:${slot}` } }
  }

  function answer(topic: NonNullable<Understanding['question']>): Say {
    if (topic === 'when') return state.done.reattempt ? alreadySet() : { key: 'not_booked' }
    return { key: `answer_${topic}` satisfies ReplyKey }
  }
}

export const openSlots = (date: string, now: Date): Slot[] => SLOTS.filter((slot) => checkSlot(date, slot, now) === null)

function changesDraft(draft: Draft, heard: Understanding): boolean {
  if (heard.date && heard.date !== draft.date) return true
  if (heard.slot && heard.slot !== draft.slot) return true
  if (heard.intents.has('prepaid') && !draft.prepaid) return true
  const parts = heard.address
  if (!parts) return false
  const current = draft.address ?? {}
  return Boolean(
    parts.badPincode ||
      parts.houseNumber ||
      (parts.line1 && parts.line1 !== current.line1) ||
      (parts.landmark && parts.landmark !== current.landmark) ||
      (parts.pincode && parts.pincode !== current.pincode),
  )
}

export function draftWrites(draft: Draft): WriteRequest[] {
  if (draft.rto) return [{ action: 'rto', payload: { reason: draft.rto } }]
  const writes: WriteRequest[] = []
  if (draft.address) {
    const { line1, landmark, city, pincode } = draft.address
    writes.push({ action: 'address', payload: { line1, landmark: landmark ?? '', city, pincode } })
  }
  if (draft.prepaid) writes.push({ action: 'payment-mode', payload: { mode: 'prepaid' } })
  if (draft.date && draft.slot) {
    writes.push({ action: 'reattempt', payload: { date: draft.date, slot: draft.slot, note: 'Confirmed by customer on chat' } })
  }
  return writes
}

export const formatAddress = (address: Partial<Address>) =>
  [address.line1, address.landmark && `(${address.landmark})`, [address.city, address.pincode].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
    .replace(', (', ' (')

export function confirmation(draft: Draft, ndr: NdrEvent): Say[] {
  const lines: Say[] = [{ key: 'confirm_intro' }]
  if (draft.rto) lines.push({ key: 'line_rto' })
  if (draft.address) lines.push({ key: 'line_address', vars: { address: formatAddress(draft.address) } })
  if (draft.prepaid) lines.push({ key: 'line_prepaid', vars: { amount: ndr.cod_amount } })
  if (draft.date && draft.slot) lines.push({ key: 'line_slot', vars: { date: `@date:${draft.date}`, slot: `@slot:${draft.slot}` } })
  lines.push({ key: 'confirm_outro' })
  return lines
}
