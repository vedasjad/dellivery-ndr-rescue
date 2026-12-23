import type { AgentState } from './agent/policy'
import { formatDate, formatSlot, type ReplyKey } from './agent/replies'
import type { WriteAction } from './types'

export interface Brief {
  advice: string
  action: WriteAction | null
  facts: { name: string; value: string }[]
}

const ADVICE: [RegExp, string, WriteAction | null][] = [
  [/already delivered/, 'Check the proof of delivery with the courier. If it was delivered, finish the case.', null],
  [/already paid/, 'Check the payment with the brand. Once it is confirmed, book the delivery.', 'reattempt'],
  [/asked for a person/, 'Say hello first, then ask what they need. Everything they have told us is below.', null],
  [/wants to cancel/, 'This brand does not let the agent confirm returns. Check with the brand before you return it.', 'rto'],
  [/pay online/, 'This brand does not let the agent send payment links. Offer a new day instead.', 'reattempt'],
  [/change the address/, 'This brand does not let the agent change addresses. Confirm it, then save it here.', 'address'],
  [/No reply after/, 'Call the customer. If they do not pick up, finish the case as "Could not reach".', 'reattempt'],
  [/no delivery slot/, 'Their fix is saved. Only the day and time are missing, so ask for those or book one.', 'reattempt'],
  [/did not understand/, 'Read their last messages. A short reply in their language usually settles it.', null],
  [/deliverable pincode/, 'Confirm the pincode with them. If we do not deliver there, offer to return the order.', 'address'],
  [/off-topic/, 'Bring them back to the delivery, or finish the case if they do not need anything.', null],
  [/after confirming a return/, 'Check in the TMS if the return can still be stopped before you promise anything.', 'reattempt'],
  [/changed outside/, 'Someone changed this in the TMS. Check what they did before you book anything.', null],
  [/not answered for 30/, 'Do not book it again. The save keeps retrying and the customer is told when it works. Check the TMS if it is urgent.', null],
  [/hit an error|could not answer/, 'The agent stopped on this message. Read it and answer the customer yourself.', null],
  [/TMS refused/, 'Correct the detail the TMS refused, then save it again.', 'reattempt'],
]

const ASKING: Partial<Record<AgentState['awaiting'], string>> = {
  need: 'if they still want the order',
  slot: 'for a day and time',
  address: 'for the full address',
  house: 'for the house number',
  landmark: 'for a landmark',
  pincode: 'for the pincode',
  confirm: 'them to confirm',
}

export function briefFor(reason: string | null, state: AgentState): Brief {
  const [, advice, action] = ADVICE.find(([pattern]) => pattern.test(reason ?? '')) ?? [null, 'Read the chat, then reply or save the fix.', null]
  const { draft, done } = state
  const facts: Brief['facts'] = []
  const time = (date?: string, slot?: AgentState['draft']['slot']) => [date && formatDate(date, 'en'), slot && formatSlot(slot, 'en')].filter(Boolean).join(', ')
  const place = (address: typeof draft.address) => [address?.line1, address?.landmark, address?.city, address?.pincode].filter(Boolean).join(', ')

  const saved = [
    done.reattempt && `Delivery ${time(done.reattempt.date, done.reattempt.slot)}`,
    done.address && `Address ${place(done.address)}`,
    done.prepaid && 'Payment link sent',
    done.rto && 'Return to brand',
  ].filter(Boolean)
  const wanted = [time(draft.date, draft.slot), draft.address && place(draft.address), draft.prepaid && 'Pay online', draft.rto && 'Return the order'].filter(Boolean)
  if (wanted.length > 0) facts.push({ name: 'They want', value: wanted.join('; ') })
  facts.push({ name: 'Saved so far', value: saved.length > 0 ? saved.join('; ') : 'Nothing yet' })
  const asking = ASKING[state.awaiting]
  if (asking) facts.push({ name: 'We last asked', value: asking })
  return { advice, action, facts }
}

export const DESK_REPLIES: { key: ReplyKey; label: string }[] = [
  { key: 'desk_hello', label: 'Introduce yourself' },
  { key: 'ask_day_slot', label: 'Ask for a day and time' },
  { key: 'ask_address', label: 'Ask for the address' },
  { key: 'desk_checking', label: 'Say you are checking' },
  { key: 'desk_call', label: 'Ask if you can call' },
  { key: 'no_offer', label: 'No discounts or refunds' },
]

export const FINISH_REASONS = ['Already delivered', 'Could not reach the customer', 'Passed to the courier', 'Passed to the brand', 'Nothing more to do'] as const
