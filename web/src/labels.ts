export const STATUS: Record<string, string> = {
  active: 'In progress',
  needs_human: 'Needs a person',
  resolved: 'Resolved',
  closed: 'Closed',
  opted_out: 'Opted out',
}
export const REASON: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable',
  ADDRESS_ISSUE: 'Address problem',
  COD_NOT_READY: 'Cash not ready',
  CUSTOMER_REFUSED: 'Refused',
  FUTURE_DELIVERY_REQUESTED: 'Asked for later',
}
export const LANGUAGE: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' }
export const OUTCOME: Record<string, string> = {
  reattempt: 'New delivery booked',
  address_updated: 'Address updated',
  prepaid: 'Payment link sent',
  rto: 'Return confirmed',
}
export const ACTION: Record<string, string> = {
  reattempt: 'new delivery',
  address: 'address change',
  'payment-mode': 'payment link',
  rto: 'return to brand',
  'opt-out': 'opt-out',
}

export const QUEUE = {
  waiting: { name: 'Needs a person', hint: 'Longest wait first', empty: 'Nobody is waiting for a person.' },
  mine: { name: 'With me', hint: 'Unanswered customers first', empty: 'You have no open cases.' },
  agent: { name: 'Agent is handling', hint: 'Newest first', empty: 'The agent has no open chats right now.' },
  done: { name: 'Finished', hint: 'Latest first', empty: 'Nothing is finished yet.' },
  all: { name: 'All chats', hint: 'Newest first', empty: 'No chats yet.' },
} as const
export type Queue = keyof typeof QUEUE

const HEARD: Record<string, string> = {
  confirm: 'says yes',
  deny: 'says no',
  wants_delivery: 'wants the order',
  reschedule: 'gives a time',
  address: 'gives an address',
  address_correct: 'says the address is right',
  no_landmark: 'has no landmark',
  prepaid: 'wants to pay online',
  cancel: 'does not want the order',
  opt_out: 'wants no more messages',
  abuse: 'is angry',
  discount: 'asks for a discount',
  refund: 'asks for a refund',
  question: 'asks a question',
  human: 'wants to talk to a person',
  already_received: 'says it was already delivered',
  already_paid: 'says it is already paid',
  off_topic: 'talks about something else',
  thanks: 'says thanks',
}
export interface Reading {
  intents: string[]
  date: string | null
  slot: string | null
  by: 'rules' | 'llm' | 'tap'
}
export function heard({ intents, date, slot }: Reading) {
  const what = intents.map((intent) => HEARD[intent] ?? intent).join(', ')
  const when = [date && day(date), slot].filter(Boolean).join(', ')
  return [what || 'not clear', when].filter(Boolean).join(': ')
}
export const READ_BY = { rules: 'read by rules', llm: 'read by the AI model', tap: 'tapped a button' }
export const ordinal = (n: number) => ({ 1: '1st', 2: '2nd', 3: '3rd' })[n] ?? `${n}th`
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`

const IST = 'Asia/Kolkata'
export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST })
export const dayAndTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: IST })
export const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
export const calendarDay = (iso: string, locale = 'en-IN') => new Date(iso).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: IST })
export const clockHour = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`
export const minutesSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
export function ago(iso: string) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h`
  return `${Math.floor(minutes / 1440)} d`
}

const CALL_ENDED: Record<string, string> = { customer: 'The customer hung up', left: 'The customer closed the page', silent: 'Nobody was speaking', finished: 'Everything was said' }
export const duration = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`)

interface TimelineEvent {
  type: string
  actor: string
  detail: Record<string, any>
}

export function describe({ type, actor, detail }: TimelineEvent): { title: string; note?: string; tone?: 'good' | 'bad' | 'wait' } {
  const what = ACTION[detail.action] ?? detail.action
  const slot = detail.date ? `${day(detail.date)}, ${detail.slot}` : undefined
  switch (type) {
    case 'delivery_failed':
      return { title: `Delivery failed: ${REASON[detail.reason] ?? detail.reason}`, note: detail.remark, tone: 'bad' }
    case 'ndr_received':
      return { title: 'Failure received from the TMS' }
    case 'conversation_opened':
      return { title: `Agent wrote to the customer in ${LANGUAGE[detail.language]}` }
    case 'not_contacted':
      return { title: 'Not contacted', note: detail.reason, tone: 'wait' }
    case 'customer_message':
      return { title: 'Customer replied' }
    case 'message_picked_up':
      return { title: 'Picked up a message that was left without an answer', tone: 'wait' }
    case 'understood':
      return {
        title: `Customer ${heard(detail as Reading)}`,
        note: READ_BY[detail.by as Reading['by']],
      }
    case 'write_requested':
      return { title: `Sending ${what} to the TMS`, note: slot }
    case 'tms_retry':
      return { title: `TMS did not answer (${detail.reason}), trying again`, note: `${what}, same idempotency key`, tone: 'wait' }
    case 'write_corrected':
      return { title: `An older ${what} had replaced the newest one. Saved the newest again`, note: slot, tone: 'wait' }
    case 'write_confirmed':
      return { title: `TMS confirmed the ${what}`, note: [slot, detail.note].filter(Boolean).join(' · '), tone: 'good' }
    case 'write_pending':
      return { title: `TMS is down. The ${what} will be retried`, tone: 'wait' }
    case 'write_rejected':
      return { title: `TMS refused the ${what}`, note: detail.reason, tone: 'bad' }
    case 'call_started':
      return { title: actor === 'agent' ? 'Customer answered a call from the agent' : 'Customer called the agent' }
    case 'call_ended':
      return { title: `Call ended after ${duration(detail.seconds)}`, note: CALL_ENDED[detail.why] }
    case 'reminder_sent':
      return { title: 'Reminder sent' }
    case 'status_changed':
      if (detail.to === 'closed' && actor !== 'system') return { title: `${actor} finished the case`, note: detail.reason, tone: 'good' }
      return { title: `${STATUS[detail.from]} → ${STATUS[detail.to]}`, note: detail.reason ?? undefined, tone: detail.to === 'needs_human' ? 'wait' : undefined }
    case 'taken_over':
      return { title: `${actor} took over` }
    case 'released':
      return { title: detail.to === 'queue' ? `${actor} put it back in the queue` : `${actor} gave it back to the agent` }
    case 'human_message':
      return { title: `${actor} wrote to the customer` }
    case 'opted_out':
      return { title: 'Customer opted out. No more messages', tone: 'bad' }
    default:
      return { title: type.replaceAll('_', ' ') }
  }
}
