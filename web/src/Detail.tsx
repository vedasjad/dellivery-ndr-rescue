import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import { api, usePolled } from './api'
import { Status, Waiting } from './Console'
import { ACTION, calendarDay, day, dayAndTime, heard, LANGUAGE, ordinal, READ_BY, type Reading, REASON, rupees, time } from './labels'
import { Icon, type IconName, Sheet, Timeline, type TimelineItem, useKeys, useToast } from './ui'

interface Address {
  line1: string
  landmark?: string
  city: string
  pincode: string
}
interface Message {
  id: number
  author: string
  text: string
  gloss: string | null
  at: string
}
interface ConversationDetail {
  id: string
  awb: string
  brand: string
  reason_code: string
  status: string
  status_reason: string | null
  language: string
  handled_by: string
  chatPath: string
  customer: { name: string; phone: string }
  address: Address
  item: string
  amount: number
  attempt: number
  attempted_at: string
  remark: string
  waiting_since: string | null
  actions: string[]
  brief: { advice: string; action: Action | null; facts: { name: string; value: string }[] }
  wanted: { date: string | null; slot: string | null; address: Partial<Address> | null }
  bookable: { date: string; slots: string[] }[]
  replies: { label: string; text: string; gloss: string }[]
  finishReasons: string[]
  messages: Message[]
  events: TimelineItem[]
  writes: { idempotency_key: string; action: string; status: string; attempts: number; error: string | null; actor: string; created_at: string }[]
  modelCalls: { at: string; model: string; prompt: string; output: string | null; latency_ms: number; cost_inr: number; error: string | null }[]
}
type Action = 'reattempt' | 'address' | 'payment-mode' | 'rto'
type Act = (path: string, body: object, done: string) => Promise<boolean>

const TOOLS: { action: Action; needs: string; name: string; icon: IconName }[] = [
  { action: 'reattempt', needs: 'reattempt', name: 'Book a delivery', icon: 'calendar' },
  { action: 'address', needs: 'address', name: 'Change address', icon: 'pin' },
  { action: 'payment-mode', needs: 'prepaid', name: 'Send payment link', icon: 'cash' },
  { action: 'rto', needs: 'rto', name: 'Return to brand', icon: 'box' },
]
const SLOTS = ['morning', 'afternoon', 'evening']
const WRITE_STATUS: Record<string, string> = { confirmed: 'saved', pending: 'waiting for the TMS', rejected: 'refused' }
const WIDE = '(min-width: 1340px)'

interface Props {
  id: string
  user: string
  notes: boolean
  setNotes: (on: boolean) => void
  onClose: () => void
  onChange: () => void
  onNext: (() => void) | null
  onTaken: () => void
}

export function Detail({ id, user, notes, setNotes, onClose, onChange, onNext, onTaken }: Props) {
  const { data, error, refresh } = usePolled<ConversationDetail>(`/api/console/conversations/${id}`, 3000)
  const [panel, setPanel] = useState(() => matchMedia(WIDE).matches)
  const [finishing, setFinishing] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const log = useRef<HTMLOListElement>(null)
  const atEnd = useRef(true)
  const reply = useRef<HTMLTextAreaElement>(null)
  const count = data?.messages.length ?? 0
  const mine = data?.handled_by === user
  const open = data?.status === 'active' || data?.status === 'needs_human'
  const fixed = data?.status === 'resolved'
  const next = onNext ? { label: 'Take next case', run: onNext } : undefined

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [count])
  useEffect(() => {
    const element = log.current
    if (!element) return
    const observer = new ResizeObserver(() => atEnd.current && element.scrollTo({ top: element.scrollHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [data === null])

  const act: Act = async (path, body, done) => {
    setBusy(true)
    try {
      const result = await api<{ status?: string }>(`/api/console/conversations/${id}/${path}`, body)
      const pending = result.status === 'pending'
      if (done || pending) toast(pending ? { text: 'The TMS is not answering. We keep trying, and nothing is lost.', tone: 'bad' } : { text: done })
      return true
    } catch (failure) {
      toast({ text: (failure as Error).message, tone: 'bad' })
      return false
    } finally {
      await refresh()
      onChange()
      setBusy(false)
    }
  }
  const takeOver = async () => {
    if (!(await act('take-over', {}, ''))) return
    onTaken()
    setTimeout(() => reply.current?.focus())
  }
  const finish = async (reason: string) => {
    setFinishing(false)
    if (!(await act('finish', { reason }, ''))) return
    toast({ text: `Finished: ${reason.toLowerCase()}`, action: next })
  }
  const giveBack = async () => {
    if (await act('release', {}, '')) toast({ text: 'The agent has this chat again.', action: next })
  }
  useKeys({
    t: () => data && data.status !== 'opted_out' && !mine && void takeOver(),
    r: () => reply.current?.focus(),
    f: () => open && mine && setFinishing(true),
  })

  if (!data) return <section className="detail none">{error?.message ?? 'Loading…'}</section>
  const readings = new Map(data.events.filter((event) => event.type === 'understood').map((event) => [event.detail.message as number, event.detail as unknown as Reading]))
  const heldByOther = data.handled_by !== 'agent' && !mine

  return (
    <section className={panel ? 'detail with-panel' : 'detail'} aria-label={`Chat with ${data.customer.name}`}>
      <div className="thread">
        <header>
          <button className="quiet round back" onClick={onClose} aria-label="Back to the list">
            <Icon name="back" size={22} />
          </button>
          <div>
            <strong>{data.customer.name}</strong>
            <small>
              {data.brand} · {LANGUAGE[data.language]}
            </small>
          </div>
          {data.waiting_since ? <Waiting since={data.waiting_since} /> : <Status value={data.status} />}
          <button className={panel ? 'on' : ''} aria-expanded={panel} onClick={() => setPanel(!panel)}>
            Details
          </button>
          {mine && (
            <>
              <button className={fixed ? 'primary' : ''} disabled={busy} onClick={giveBack} title="The agent answers from here on">
                {fixed ? 'Done, give back' : 'Give back'}
              </button>
              {open && (
                <button disabled={busy} onClick={() => setFinishing(true)}>
                  Finish case
                </button>
              )}
            </>
          )}
        </header>

        <Brief data={data} mine={mine} />

        <ol
          className="log"
          ref={log}
          onScroll={({ currentTarget: box }) => {
            atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60
          }}
        >
          {data.messages.map((message, index) => {
            const reading = readings.get(message.id)
            const newDay = index === 0 || calendarDay(data.messages[index - 1]!.at) !== calendarDay(message.at)
            return (
              <Fragment key={message.id}>
                {newDay && <li className="day">{calendarDay(message.at)}</li>}
                <li className={message.author === 'customer' ? 'bubble' : 'bubble mine'}>
                  {message.author.startsWith('human:') && <b>{message.author.slice(6)}</b>}
                  {message.text}
                  {notes && message.gloss && <q>{message.gloss}</q>}
                  <span className="foot">
                    <time>{time(message.at)}</time>
                  </span>
                </li>
                {notes && reading && (
                  <li className="reading" title={READ_BY[reading.by]}>
                    Customer {heard(reading)}
                  </li>
                )}
              </Fragment>
            )
          })}
        </ol>

        {data.status === 'opted_out' ? (
          <p className="closed">This customer opted out. Nobody can message them from here.</p>
        ) : mine ? (
          <Composer data={data} act={act} busy={busy} reply={reply} notes={notes} setNotes={setNotes} />
        ) : (
          <div className="closed">
            <p>
              {heldByOther
                ? `${data.handled_by} is handling this chat.`
                : data.status === 'needs_human'
                  ? 'The agent has stopped here and is waiting for you.'
                  : data.status === 'active'
                    ? 'The agent is answering this chat.'
                    : 'This case is finished. The agent answers if the customer writes again.'}
            </p>
            <button className={data.status === 'needs_human' && !heldByOther ? 'primary' : ''} disabled={busy} onClick={takeOver}>
              Take over <kbd>t</kbd>
            </button>
          </div>
        )}
      </div>

      {panel && <Panel data={data} onClose={() => setPanel(false)} />}

      {finishing && (
        <Sheet title="How did this case end?" onClose={() => setFinishing(false)}>
          <div className="reasons">
            {data.finishReasons.map((reason) => (
              <button key={reason} onClick={() => finish(reason)}>
                {reason}
              </button>
            ))}
            <p>The case closes and leaves your list. The customer gets no message.</p>
          </div>
        </Sheet>
      )}
    </section>
  )
}

function Brief({ data, mine }: { data: ConversationDetail; mine: boolean }) {
  if (data.status !== 'needs_human' && !mine) return null
  const reason = data.status === 'needs_human' ? data.status_reason : null
  return (
    <div className={reason ? 'brief wait' : 'brief'}>
      <strong>{reason ?? (data.status === 'resolved' ? 'Fixed and saved in the TMS' : 'You took over from the agent')}</strong>
      <p>{reason ? data.brief.advice : data.status === 'resolved' ? 'Give the chat back, and the agent answers if the customer writes again.' : 'The agent stays quiet until you give the chat back.'}</p>
      <dl>
        {data.brief.facts.map(({ name, value }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Composer({ data, act, busy, reply, notes, setNotes }: { data: ConversationDetail; act: Act; busy: boolean; reply: React.RefObject<HTMLTextAreaElement | null>; notes: boolean; setNotes: (on: boolean) => void }) {
  const [draft, setDraft] = useState('')
  const [tool, setTool] = useState<Action | null>(null)
  const first = data.customer.name.split(' ')[0]
  const suggested = data.replies.find((option) => option.text === draft)
  const send = async (event?: FormEvent) => {
    event?.preventDefault()
    if (draft.trim() && !busy && (await act('messages', { text: draft.trim() }, ''))) setDraft('')
  }
  const save = async (action: Action, body: object, done: string) => {
    if (await act('writes', { action, ...body }, done)) setTool(null)
  }

  return (
    <div className="composer">
      <div className="tools" role="group" aria-label="Fix the delivery">
        {TOOLS.filter(({ needs }) => data.actions.includes(needs)).map(({ action, name, icon }) => (
          <button key={action} className={tool === action ? 'on' : data.brief.action === action && data.status === 'needs_human' ? 'hinted' : ''} aria-expanded={tool === action} onClick={() => setTool(tool === action ? null : action)}>
            <Icon name={icon} size={16} /> {name}
          </button>
        ))}
      </div>
      {tool === 'reattempt' && <Booking data={data} busy={busy} onSave={(body, when) => save('reattempt', body, `Booked for ${when}. The customer has been told.`)} />}
      {tool === 'address' && <AddressEdit data={data} busy={busy} onSave={(body) => save('address', body, 'New address saved. The customer has been told.')} />}
      {tool === 'payment-mode' && (
        <div className="tool">
          <p>
            {first} gets a link to pay {rupees(data.amount)} online.
          </p>
          <button className="primary" disabled={busy} onClick={() => save('payment-mode', {}, 'Payment link sent.')}>
            Send the link
          </button>
        </div>
      )}
      {tool === 'rto' && <Return data={data} busy={busy} onSave={(reason) => save('rto', { reason }, 'The order is going back to the brand. The customer has been told.')} />}

      {!tool && (
        <>
          <div className="suggested" role="group" aria-label="Suggested replies">
            {data.replies.map((option) => (
              <button
                key={option.label}
                className={suggested === option ? 'on' : ''}
                title={option.gloss}
                onClick={() => {
                  setDraft(option.text)
                  reply.current?.focus()
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <form className="reply" onSubmit={send}>
            <textarea
              ref={reply}
              value={draft}
              rows={draft.length > 70 || draft.includes('\n') ? 3 : 1}
              maxLength={1000}
              placeholder={`Reply to ${first} in ${LANGUAGE[data.language]}`}
              aria-label="Reply"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') event.currentTarget.blur()
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                event.preventDefault()
                void send()
              }}
            />
            <button className="primary" disabled={!draft.trim() || busy}>
              Send
            </button>
          </form>
          <div className="under">
            <span>{suggested && data.language !== 'en' ? `In English: ${suggested.gloss}` : 'Enter sends, Shift + Enter adds a line'}</span>
            <label>
              <input type="checkbox" checked={notes} onChange={(event) => setNotes(event.target.checked)} /> English notes
            </label>
          </div>
        </>
      )}
    </div>
  )
}

function Booking({ data, busy, onSave }: { data: ConversationDetail; busy: boolean; onSave: (body: object, when: string) => void }) {
  const { wanted, bookable } = data
  const possible = (date: string | null, slot: string | null) => bookable.some((option) => option.date === date && option.slots.includes(slot ?? ''))
  const [pick, setPick] = useState(possible(wanted.date, wanted.slot) ? { date: wanted.date!, slot: wanted.slot! } : null)
  const when = pick && `${day(pick.date)}, ${pick.slot}`
  return (
    <div className="tool">
      <table className="grid">
        <thead>
          <tr>
            <td />
            {SLOTS.map((slot) => (
              <th key={slot} scope="col">
                {slot}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bookable.map(({ date, slots }) => (
            <tr key={date}>
              <th scope="row">{day(date)}</th>
              {SLOTS.map((slot) => {
                const on = pick?.date === date && pick.slot === slot
                return (
                  <td key={slot}>
                    <button className={on ? 'on' : ''} aria-pressed={on} aria-label={`${day(date)}, ${slot}`} disabled={!slots.includes(slot)} onClick={() => setPick({ date, slot })}>
                      {!slots.includes(slot) ? 'Over' : wanted.date === date && wanted.slot === slot ? 'They asked' : on ? 'Picked' : 'Free'}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <button className="primary" disabled={!pick || busy} onClick={() => pick && onSave(pick, when!)}>
        {busy ? 'Saving…' : when ? `Book ${when}` : 'Pick a day and time'}
      </button>
    </div>
  )
}

function AddressEdit({ data, busy, onSave }: { data: ConversationDetail; busy: boolean; onSave: (body: object) => void }) {
  const address = { ...data.address, ...Object.fromEntries(Object.entries(data.wanted.address ?? {}).filter(([, value]) => value)) }
  return (
    <form
      className="tool fields"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(Object.fromEntries(new FormData(event.currentTarget)))
      }}
    >
      <label className="full">
        House and street
        <input name="line1" defaultValue={address.line1} required minLength={3} />
      </label>
      <label>
        Landmark
        <input name="landmark" defaultValue={address.landmark ?? ''} />
      </label>
      <label>
        City
        <input name="city" defaultValue={address.city} required />
      </label>
      <label>
        Pincode
        <input name="pincode" defaultValue={address.pincode} required inputMode="numeric" pattern="[1-9][0-9]{5}" title="6 digits" />
      </label>
      <button className="primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save address'}
      </button>
    </form>
  )
}

function Return({ data, busy, onSave }: { data: ConversationDetail; busy: boolean; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const [sure, setSure] = useState(false)
  return (
    <form
      className="tool fields"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(reason.trim())
      }}
    >
      <label className="full">
        Why is it going back?
        <input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={120} />
      </label>
      <label className="check full">
        <input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} /> The customer does not want this order. You cannot undo a return here.
      </label>
      <button className="danger" disabled={busy || !sure || reason.trim().length < 3}>
        {busy ? 'Saving…' : `Return the order to ${data.brand}`}
      </button>
    </form>
  )
}

function Panel({ data, onClose }: { data: ConversationDetail; onClose: () => void }) {
  const { address } = data
  return (
    <aside aria-label="Details">
      <button className="quiet round shut" onClick={onClose} aria-label="Hide details">
        <Icon name="cross" />
      </button>
      <h2>Order</h2>
      <dl className="facts">
        <Fact name="Item">
          {data.item}, {rupees(data.amount)} cash on delivery
        </Fact>
        <Fact name="What went wrong">
          {REASON[data.reason_code] ?? data.reason_code}, {ordinal(data.attempt)} attempt, {dayAndTime(data.attempted_at)}
        </Fact>
        <Fact name="Courier’s note">{data.remark}</Fact>
        <Fact name="Address in the TMS">{[address.line1, address.landmark, `${address.city} ${address.pincode}`].filter(Boolean).join(', ')}</Fact>
        <Fact name="Phone">{data.customer.phone}</Fact>
        <Fact name="AWB">{data.awb}</Fact>
      </dl>
      <a href={data.chatPath} target="_blank" rel="noreferrer">
        Open the customer’s view
      </a>
      <h2>Timeline</h2>
      <Timeline events={data.events} />
      <details>
        <summary>TMS updates ({data.writes.length})</summary>
        <ul className="cards">
          {data.writes.map((write) => (
            <li key={write.idempotency_key}>
              <strong>
                {ACTION[write.action]}: {WRITE_STATUS[write.status]}
              </strong>
              <small>
                {dayAndTime(write.created_at)}, by {write.actor}, sent {write.attempts === 1 ? 'once' : `${write.attempts} times`}
              </small>
              {write.error && <small>{write.error}</small>}
              <code>{write.idempotency_key}</code>
            </li>
          ))}
          {data.writes.length === 0 && <li>Nothing has been saved to the TMS yet.</li>}
        </ul>
      </details>
      <details>
        <summary>What the AI model saw ({data.modelCalls.length})</summary>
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
          {data.modelCalls.length === 0 && <li>No message here needed the AI model. Buttons and rules covered every one.</li>}
        </ul>
      </details>
    </aside>
  )
}

function summary(output: string | null) {
  if (!output) return ''
  return Object.entries(JSON.parse(output))
    .filter(([, value]) => value !== null && value !== false && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
    .join('\n')
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
