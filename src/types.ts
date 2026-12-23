export type Lang = 'en' | 'hi' | 'hinglish' | 'ta'
export type Slot = 'morning' | 'afternoon' | 'evening'
export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'COD_NOT_READY'
  | 'CUSTOMER_REFUSED'
  | 'FUTURE_DELIVERY_REQUESTED'

export interface Address {
  line1: string
  landmark?: string
  city: string
  pincode: string
}

export interface NdrEvent {
  ndr_id: string
  awb: string
  brand: string
  reason_code: string
  courier_remark: string
  attempt_no: number
  attempted_at: string
  payment_mode: string
  cod_amount: number
  customer: { name: string; phone: string; preferred_language: string | null }
  address: Address
  items: { sku: string; name: string; qty: number }[]
  status?: 'open' | 'closed'
}

export interface TmsShipment {
  awb: string
  brand?: string
  status: string
  payment_mode: string
  payment_link?: string | null
  address: Address
  next_attempt: { date: string; slot: Slot } | null
  opted_out: boolean
  timeline?: { at: string; event: string; detail: string }[]
}

export type WriteAction = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out'

export interface WriteRequest {
  action: WriteAction
  payload: Record<string, unknown>
}
