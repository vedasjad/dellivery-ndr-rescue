import type { Lang, Slot } from '../types'
import type { AddressParts } from './address'

export const INTENTS = [
  'confirm',
  'deny',
  'wants_delivery',
  'reschedule',
  'address',
  'address_correct',
  'no_landmark',
  'prepaid',
  'cancel',
  'opt_out',
  'abuse',
  'discount',
  'refund',
  'question',
  'human',
  'already_received',
  'already_paid',
  'off_topic',
  'thanks',
] as const

export type Intent = (typeof INTENTS)[number]
export type QuestionTopic = 'who' | 'order' | 'amount' | 'why' | 'when'

export interface Understanding {
  intents: Set<Intent>
  lang: Lang
  date: string | null
  slot: Slot | null
  anySlot: boolean
  address: AddressParts | null
  cancelReason: 'not_ordered' | 'not_wanted' | null
  question: QuestionTopic | null
  source: 'rules' | 'llm' | 'tap'
}
