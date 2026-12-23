import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, usePolled } from './api'
import { Status } from './Console'
import { ACTION, dayAndTime, day, describe, LANGUAGE, REASON, time } from './labels'

interface Address {
  line1: string
  landmark?: string
  city: string
  pincode: string
}
interface ConversationDetail {
  id: string
  awb: string
  brand: string
  reason_code: string
  status: string
  status_reason: string | null
  language: string
  source: string
  simulated: number
  handled_by: string
  chatPath: string
  customer: { name: string; phone: string }
  address: Address
  item: string
  amount: number
  attempt: number
  remark: string
  actions: string[]
  messages: { id: number; author: string; text: string; at: string }[]
  events: { id: number; at: string; type: string; actor: string; detail: Record<string, any> }[]
  writes: { idempotency_key: string; action: string; status: string; attempts: number; error: string | null; actor: string; created_at: string }[]
  modelCalls: { at: string; model: string; prompt: string; output: string | null; latency_ms: number; cost_inr: number; error: string | null }[]
}

const WRITE_STATUS: Record<string, string> = { confirmed: 'Confirmed', pending: 'Retrying', rejected: 'Refused' }

export function Detail({ id, user, onClose, onChange }: { id: string; user: string; onClose: () => void; onChange: () => void }) {
  const { data, error, refresh } = usePolled<ConversationDetail>(`/api/console/conversations/${id}`, 3000)
  const [tab, setTab] = useState<'timeline' | 'writes' | 'model'>('timeline')
  const [problem, setProblem] = useState('')
  const [draft, setDraft] = useState('')
  const log = useRef<HTMLOListElement>(null)
  const count = data?.messages.length ?? 0
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [count])

  const act = async (path: string, body: object = {}) => {
    setProblem('')
    try {
      await api(`/api/console/conversations/${id}/${path}`, body)
      return true
    } catch (failure) {
      setProblem((failure as Error).message)
      return false
    } finally {
      await refresh()
      onChange()
    }
  }

  if (!data) return <section className="detail placeholder">{error?.message ?? 'Loading…'}</section>
  const mine = data.handled_by === user
  const optedOut = data.status === 'opted_out'

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (draft.trim() && (await act('messages', { text: draft.trim() }))) setDraft('')
  }

  return (
    <section className="detail" aria-label={`Conversation with ${data.customer.name}`}>
      <div className="thread">
        <header>
          <button className="quiet back" onClick={onClose} aria-label="Close conversation">
            ‹
          </button>
          <div>
            <strong>{data.customer.name}</strong>
            <small>
              {data.brand} · {data.awb}
            </small>
          </div>
          <Status value={data.status} />
          {!optedOut &&
            (mine ? (
              <button onClick={() => act('release')}>Give back to agent</button>
            ) : (
              <button className="primary" onClick={() => act('take-over')}>
                Take over
              </button>
            ))}
        </header>
        {data.status_reason && <p className={data.status === 'needs_human' ? 'reason wait' : 'reason'}>{data.status_reason}</p>}
        {data.handled_by !== 'agent' && !mine && <p className="reason">{data.handled_by} is handling this chat.</p>}
        <ol className="log" ref={log}>
          {data.messages.map((message) => (
            <li key={message.id} className={message.author === 'customer' ? 'bubble' : 'bubble mine'}>
              {message.author.startsWith('human:') && <b>{message.author.slice(6)}</b>}
              {message.text}
              <time>{time(message.at)}</time>
            </li>
          ))}
        </ol>
        {problem && <p className="error" role="alert">{problem}</p>}
        {optedOut ? (
          <p className="reason">This customer opted out. Nobody can message them from here.</p>
        ) : mine ? (
          <>
            <Actions data={data} act={act} />
            <form className="reply" onSubmit={send}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Reply to ${data.customer.name.split(' ')[0]}`} aria-label="Reply" maxLength={1000} />
              <button className="primary" disabled={!draft.trim()}>
                Send
              </button>
            </form>
          </>
        ) : null}
      </div>
      <aside>
        <dl className="facts">
          <Fact name="Failure" value={`${REASON[data.reason_code] ?? data.reason_code}, attempt ${data.attempt}`} />
          <Fact name="Courier's note" value={data.remark} />
          <Fact name="Order" value={`${data.item}, ₹${data.amount.toLocaleString('en-IN')}`} />
          <Fact name="Address" value={`${data.address.line1}, ${data.address.landmark ? `${data.address.landmark}, ` : ''}${data.address.city} ${data.address.pincode}`} />
          <Fact name="Phone" value={data.customer.phone} />
          <Fact name="Language" value={LANGUAGE[data.language] ?? data.language} />
        </dl>
        <a className="chatlink" href={data.chatPath} target="_blank" rel="noreferrer">
          Open the customer's chat
        </a>
        <div className="tabs" role="group" aria-label="Details">
          <button className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>
            Timeline
          </button>
          <button className={tab === 'writes' ? 'on' : ''} onClick={() => setTab('writes')}>
            TMS updates <span>{data.writes.length}</span>
          </button>
          <button className={tab === 'model' ? 'on' : ''} onClick={() => setTab('model')}>
            What the AI saw <span>{data.modelCalls.length}</span>
          </button>
        </div>
        {tab === 'timeline' && (
          <ol className="timeline">
            {data.events.map((event) => {
              const { title, note, tone } = describe(event)
              return (
                <li key={event.id} className={tone}>
                  <time>{dayAndTime(event.at)}</time>
                  <span>{title}</span>
                  {note && <small>{note}</small>}
                </li>
              )
            })}
          </ol>
        )}
        {tab === 'writes' && (
          <ul className="cards">
            {data.writes.map((write) => (
              <li key={write.idempotency_key}>
                <strong>
                  {ACTION[write.action]}: {WRITE_STATUS[write.status]}
                </strong>
                <small>
                  {dayAndTime(write.created_at)}, by {write.actor}, {write.attempts} {write.attempts === 1 ? 'send' : 'sends'}
                </small>
                {write.error && <small>{write.error}</small>}
                <code>{write.idempotency_key}</code>
              </li>
            ))}
            {data.writes.length === 0 && <li className="nothing">Nothing has been saved to the TMS yet.</li>}
          </ul>
        )}
        {tab === 'model' && (
          <ul className="cards">
            {data.modelCalls.map((call, index) => (
              <li key={index}>
                <strong>{call.model}</strong>
                <small>
                  {time(call.at)}, {(call.latency_ms / 1000).toFixed(1)} s, ₹{call.cost_inr.toFixed(4)}
                </small>
                <pre>{JSON.parse(call.prompt).customer_message}</pre>
                <pre>{call.error ?? summary(call.output)}</pre>
              </li>
            ))}
            {data.modelCalls.length === 0 && <li className="nothing">No message here needed the AI model. The rules understood every word.</li>}
          </ul>
        )}
      </aside>
    </section>
  )
}

function summary(output: string | null) {
  if (!output) return ''
  return Object.entries(JSON.parse(output))
    .filter(([, value]) => value !== null && value !== false && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
    .join('\n')
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function bookable(): string[] {
  const today = new Date(Date.now() + 5.5 * 3_600_000)
  const lastSlotOver = today.getUTCHours() >= 20
  return (lastSlotOver ? [1, 2, 3] : [0, 1, 2, 3])
    .map((i) => new Date(today.getTime() + i * 86_400_000))
    .filter((date) => date.getUTCDay() !== 0)
    .map((date) => date.toISOString().slice(0, 10))
}

function Actions({ data, act }: { data: ConversationDetail; act: (path: string, body: object) => Promise<boolean> }) {
  const [action, setAction] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    if (await act('writes', { action, ...form })) setAction('')
    setBusy(false)
  }
  const choices = [
    ['reattempt', 'Book a delivery', 'reattempt'],
    ['address', 'Change address', 'address'],
    ['payment-mode', 'Send payment link', 'prepaid'],
    ['rto', 'Return to brand', 'rto'],
  ].filter(([, , needed]) => data.actions.includes(needed!))

  return (
    <div className="actions">
      <div className="buttons">
        {choices.map(([key, name]) => (
          <button key={key} className={action === key ? 'on' : ''} onClick={() => setAction(action === key ? '' : key!)}>
            {name}
          </button>
        ))}
      </div>
      {action && (
        <form onSubmit={submit}>
          {action === 'reattempt' && (
            <>
              <select name="date" aria-label="Day">
                {bookable().map((date) => (
                  <option key={date} value={date}>
                    {day(date)}
                  </option>
                ))}
              </select>
              <select name="slot" aria-label="Slot">
                <option value="morning">Morning</option>
                <option value="afternoon">Afternoon</option>
                <option value="evening">Evening</option>
              </select>
            </>
          )}
          {action === 'address' && (
            <>
              <input name="line1" aria-label="House and street" defaultValue={data.address.line1} required minLength={3} />
              <input name="landmark" aria-label="Landmark" placeholder="Landmark" defaultValue={data.address.landmark ?? ''} />
              <input name="city" aria-label="City" defaultValue={data.address.city} required />
              <input name="pincode" aria-label="Pincode" defaultValue={data.address.pincode} required pattern="[1-9][0-9]{5}" title="6 digits" />
            </>
          )}
          {action === 'payment-mode' && <span>The customer gets a link to pay ₹{data.amount.toLocaleString('en-IN')} online.</span>}
          {action === 'rto' && <input name="reason" aria-label="Reason" placeholder="Why is it being returned?" required minLength={3} />}
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save to TMS and tell the customer'}
          </button>
        </form>
      )}
    </div>
  )
}
