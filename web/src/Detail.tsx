import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import { api, usePolled } from './api'
import { type Row, Status, Waiting } from './Console'
import { ACTION, calendarDay, day, dayAndTime, heard, LANGUAGE, ordinal, READ_BY, type Reading, REASON, rupees, time } from './labels'
import { ActionButton, Ask, Bones, Icon, type IconName, Menu, type Question, Sheet, Spinner, Timeline, type TimelineItem, useKeys, useToast } from './ui'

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
  channel: 'voice' | null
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
  booked: { date: string; slot: string } | null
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

const drafts = new Map<string, string>()

const TOOLS: { action: Action; needs: string; name: string; icon: IconName }[] = [
  { action: 'reattempt', needs: 'reattempt', name: 'Book a delivery', icon: 'calendar' },
  { action: 'address', needs: 'address', name: 'Change address', icon: 'pin' },
  { action: 'payment-mode', needs: 'prepaid', name: 'Send payment link', icon: 'cash' },
  { action: 'rto', needs: 'rto', name: 'Return to brand', icon: 'box' },
]
const SLOTS = ['morning', 'afternoon', 'evening']
const WRITE_STATUS: Record<string, string> = { confirmed: 'saved', pending: 'waiting for the TMS', rejected: 'refused', replaced: 'replaced by a newer choice' }
const WIDE = '(min-width: 1340px)'

interface Props {
  id: string
  preview: Row | undefined
  user: string
  notes: boolean
  setNotes: (on: boolean) => void
  onClose: () => void
  onChange: () => void
  onNext: (() => void) | null
  onTaken: () => void
}

export function Detail({ id, preview, user, notes, setNotes, onClose, onChange, onNext, onTaken }: Props) {
  const { data, error, refresh } = usePolled<ConversationDetail>(`/api/console/conversations/${id}`, 3000)
  const [panel, setPanel] = useState(() => matchMedia(WIDE).matches)
  const [finishing, setFinishing] = useState(false)
  const [asking, setAsking] = useState<Question | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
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
  }, [count, sending])
  useEffect(() => {
    const element = log.current
    if (!element) return
    const observer = new ResizeObserver(() => atEnd.current && element.scrollTo({ top: element.scrollHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [data === null])

  const act: Act = async (path, body, done) => {
    setBusy(path)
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
      setBusy(null)
    }
  }
  const send = async (text: string) => {
    setSending(text)
    const sent = await act('messages', { text }, '')
    setSending(null)
    return sent
  }
  const take = async (from: string) => {
    if (!(await act('take-over', { from }, ''))) return
    onTaken()
    setTimeout(() => reply.current?.focus())
  }
  const takeOver = () => {
    if (!data || busy) return
    const holder = data.handled_by
    if (holder === 'agent' && data.status !== 'active') return void take(holder)
    const other = holder !== 'agent'
    setAsking({
      title: other ? `Take this chat from ${holder}?` : 'Take over from the agent?',
      body: <p>{other ? `${holder} is handling it now and will not be able to reply any more.` : 'The agent is still talking to this customer. It stays quiet until you give the chat back.'}</p>,
      action: { label: 'Take over', run: () => take(holder) },
    })
  }
  const finish = async (reason: string) => {
    const done = await act('finish', { reason }, '')
    setFinishing(false)
    if (!done) return
    drafts.delete(id)
    toast({ text: `Finished: ${reason.toLowerCase()}`, action: next })
  }
  const release = async (to: 'agent' | 'queue') => {
    if (!(await act('release', { to }, ''))) return
    drafts.delete(id)
    toast({ text: to === 'queue' ? 'The case is back in the queue.' : 'The agent has this chat again.', action: next })
  }
  const giveBack = () => {
    const unsent = drafts.get(id)?.trim() ? 'Your unsent reply will be deleted.' : ''
    if (data?.status === 'needs_human')
      return setAsking({
        title: 'This case is not solved yet',
        body: <p>Who should continue? {unsent}</p>,
        choices: [
          { label: 'Put it back in the queue', note: 'Someone else picks it up. The customer keeps their place.', run: () => release('queue') },
          { label: 'Let the agent continue', note: 'Choose this if the customer only needs to pick a day or fix the address.', run: () => release('agent') },
        ],
      })
    if (unsent) return setAsking({ title: 'Give back without sending?', body: <p>{unsent}</p>, action: { label: 'Give back', run: () => release('agent') } })
    void release('agent')
  }
  useKeys({
    t: () => data && data.status !== 'opted_out' && !mine && takeOver(),
    f: () => open && mine && setFinishing(true),
  })

  if (!data) return error && error.status !== 0 ? <section className="detail none">{error.message}</section> : <DetailBones preview={preview} onClose={onClose} />
  const last = data.messages.at(-1)
  const sent = sending !== null && last?.author === `human:${user}` && last.text === sending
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
              {data.language !== 'en' && (
                <button className="link" onClick={() => setNotes(!notes)}>
                  {notes ? 'Hide English' : 'Show English'}
                </button>
              )}
            </small>
          </div>
          {data.waiting_since ? <Waiting since={data.waiting_since} /> : <Status value={data.status} />}
          <button className={panel ? 'on' : ''} aria-expanded={panel} onClick={() => setPanel(!panel)}>
            Details
          </button>
          {mine && (
            <>
              <ActionButton className={fixed ? 'primary' : ''} busy={busy === 'release'} disabled={busy !== null} onClick={giveBack}>
                {fixed ? 'Done, give back' : 'Give back'}
              </ActionButton>
              {open && (
                <button disabled={busy !== null} onClick={() => setFinishing(true)}>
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
                    {message.channel === 'voice' && (
                      <span className="spoken">
                        <Icon name="call" size={12} /> on a call
                      </span>
                    )}
                    <time>{time(message.at)}</time>
                  </span>
                </li>
                {(notes || data.language === 'en') && reading && (
                  <li className="reading" title={READ_BY[reading.by]}>
                    Customer {heard(reading)}
                  </li>
                )}
              </Fragment>
            )
          })}
          {sending !== null && !sent && (
            <li className="bubble mine pending">
              {sending}
              <span className="foot">
                <Spinner /> Sending
              </span>
            </li>
          )}
        </ol>

        {data.status === 'opted_out' ? (
          <p className="closed">This customer opted out. Nobody can message them from here.</p>
        ) : mine ? (
          <Composer data={data} act={act} send={send} ask={setAsking} busy={busy} reply={reply} />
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
            <ActionButton className={data.status === 'needs_human' && !heldByOther ? 'primary' : ''} busy={busy === 'take-over'} onClick={takeOver}>
              Take over <kbd>t</kbd>
            </ActionButton>
          </div>
        )}
      </div>

      {panel && <Panel data={data} onClose={() => setPanel(false)} />}

      {asking && <Ask question={asking} onClose={() => setAsking(null)} />}
      {finishing && <Finish reasons={data.finishReasons} unsent={Boolean(drafts.get(id)?.trim())} busy={busy === 'finish'} onFinish={finish} onClose={() => setFinishing(false)} />}
    </section>
  )
}

function DetailBones({ preview, onClose }: { preview: Row | undefined; onClose: () => void }) {
  return (
    <section className="detail" aria-busy aria-label="Opening the chat">
      <div className="thread">
        <header>
          <button className="quiet round back" onClick={onClose} aria-label="Back to the list">
            <Icon name="back" size={22} />
          </button>
          {preview ? (
            <div>
              <strong>{preview.customer}</strong>
              <small>
                {preview.brand} · {LANGUAGE[preview.language]}
              </small>
            </div>
          ) : (
            <Bones widths={['140px', '90px']} />
          )}
        </header>
        <ol className="log">
          <li className="bubble mine">
            <Bones widths={['280px', '320px', '200px']} />
          </li>
          <li className="bubble">
            <Bones widths={['160px']} />
          </li>
          <li className="bubble mine">
            <Bones widths={['240px', '180px']} />
          </li>
        </ol>
      </div>
    </section>
  )
}

function Finish({ reasons, unsent, busy, onFinish, onClose }: { reasons: string[]; unsent: boolean; busy: boolean; onFinish: (reason: string) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <Sheet title="How did this case end?" onClose={onClose}>
      <form
        className="question reasons"
        onSubmit={(event) => {
          event.preventDefault()
          if (picked) onFinish(picked)
        }}
      >
        {reasons.map((reason) => (
          <label key={reason} className={picked === reason ? 'on' : ''}>
            <input type="radio" name="reason" checked={picked === reason} onChange={() => setPicked(reason)} /> {reason}
          </label>
        ))}
        <p>The case closes and leaves your list. The customer gets no message.{unsent && ' Your unsent reply will be deleted.'}</p>
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <ActionButton className="primary" busy={busy} disabled={!picked}>
            Finish case
          </ActionButton>
        </footer>
      </form>
    </Sheet>
  )
}

function Change({ from, to }: { from: string; to: string }) {
  return (
    <dl className="change">
      <div>
        <dt>From</dt>
        <dd>{from}</dd>
      </div>
      <div>
        <dt>To</dt>
        <dd>{to}</dd>
      </div>
    </dl>
  )
}

const place = ({ line1, landmark, city, pincode }: Address) => [line1, landmark, `${city} ${pincode}`].filter(Boolean).join(', ')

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

function Composer({ data, act, send: post, ask, busy: working, reply }: { data: ConversationDetail; act: Act; send: (text: string) => Promise<boolean>; ask: (question: Question) => void; busy: string | null; reply: React.RefObject<HTMLTextAreaElement | null> }) {
  const [draft, setText] = useState(drafts.get(data.id) ?? '')
  const [tool, setTool] = useState<Action | null>(null)
  const busy = working !== null
  const setDraft = (text: string) => {
    drafts.set(data.id, text)
    setText(text)
  }
  const first = data.customer.name.split(' ')[0]!
  const suggested = data.replies.find((option) => option.text === draft)
  const send = async (event?: FormEvent) => {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    if (!(await post(text))) setDraft(text)
  }
  const write = () => {
    setTool(null)
    setTimeout(() => reply.current?.focus())
  }
  useKeys({ r: write })
  const save = async (action: Action, body: object, done: string) => {
    if (await act('writes', { action, ...body }, done)) setTool(null)
  }

  return (
    <div className="composer">
      <div className="modes" role="group" aria-label="Reply or fix the delivery">
        <button className={tool ? '' : 'on'} aria-pressed={!tool} onClick={write}>
          <Icon name="send" size={16} /> Reply
        </button>
        {TOOLS.filter(({ needs }) => data.actions.includes(needs)).map(({ action, name, icon }) => (
          <button key={action} className={tool === action ? 'on' : ''} aria-pressed={tool === action} onClick={() => setTool(action)}>
            <Icon name={icon} size={16} /> {name}
            {data.brief.action === action && data.status === 'needs_human' && <em>Suggested</em>}
          </button>
        ))}
      </div>
      {tool === 'reattempt' && <Booking data={data} first={first} ask={ask} busy={busy} onSave={(body, when) => save('reattempt', body, `Booked for ${when}. ${first} has been told.`)} />}
      {tool === 'address' && <AddressEdit data={data} first={first} ask={ask} busy={busy} onSave={(body) => save('address', body, `New address saved. ${first} has been told.`)} />}
      {tool === 'payment-mode' && (
        <div className="tool">
          <p>
            {first} gets a link to pay {rupees(data.amount)} online.
          </p>
          <ActionButton className="primary" busy={busy} onClick={() => save('payment-mode', {}, `Payment link sent to ${first}.`)}>
            Send the link
          </ActionButton>
        </div>
      )}
      {tool === 'rto' && <Return data={data} first={first} ask={ask} busy={busy} onSave={(reason) => save('rto', { reason }, `The order is going back to ${data.brand}. ${first} has been told.`)} />}

      {!tool && (
        <form className="reply" onSubmit={send}>
          <textarea
            ref={reply}
            value={draft}
            rows={draft.length > 90 || draft.includes('\n') ? 4 : 2}
            maxLength={1000}
            placeholder={`Write to ${first} in ${LANGUAGE[data.language]}`}
            aria-label="Reply"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') event.currentTarget.blur()
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              void send()
            }}
          />
          {suggested && data.language !== 'en' && <p>In English: {suggested.gloss}</p>}
          <footer>
            <Menu label="Quick replies" up trigger={<>Quick replies <Icon name="up" size={14} /></>}>
              {data.replies.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  onClick={() => {
                    setDraft(option.text)
                    reply.current?.focus()
                  }}
                >
                  <strong>{option.label}</strong>
                  <small>{option.gloss || option.text}</small>
                </button>
              ))}
            </Menu>
            <small>Enter to send</small>
            <button className="primary" disabled={!draft.trim() || busy}>
              Send
            </button>
          </footer>
        </form>
      )}
    </div>
  )
}

interface ToolProps {
  data: ConversationDetail
  first: string
  busy: boolean
  ask: (question: Question) => void
}

function Booking({ data, first, busy, ask, onSave }: ToolProps & { onSave: (body: object, when: string) => Promise<void> }) {
  const { wanted, bookable, booked } = data
  const possible = (date: string | null, slot: string | null) => bookable.some((option) => option.date === date && option.slots.includes(slot ?? ''))
  const [pick, setPick] = useState(possible(wanted.date, wanted.slot) ? { date: wanted.date!, slot: wanted.slot! } : null)
  const when = pick && `${day(pick.date)}, ${pick.slot}`
  const isBooked = (date: string, slot: string) => booked?.date === date && booked.slot === slot
  const same = pick !== null && isBooked(pick.date, pick.slot)
  const save = () => {
    if (!pick || !when) return
    if (!booked) return void onSave(pick, when)
    ask({
      title: 'Change the delivery?',
      body: (
        <>
          <Change from={`${day(booked.date)}, ${booked.slot}`} to={when} />
          <p>The TMS is updated and {first} is told right away.</p>
        </>
      ),
      action: { label: 'Change delivery', run: () => onSave(pick, when) },
    })
  }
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
                const taken = isBooked(date, slot)
                return (
                  <td key={slot}>
                    <button className={[on && 'on', taken && 'taken'].filter(Boolean).join(' ')} aria-pressed={on} aria-label={`${day(date)}, ${slot}${taken ? ', booked now' : ''}`} disabled={!slots.includes(slot)} onClick={() => setPick({ date, slot })}>
                      {!slots.includes(slot) ? 'Over' : taken ? 'Booked now' : wanted.date === date && wanted.slot === slot ? 'They asked' : on ? 'Picked' : 'Free'}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ActionButton className="primary" busy={busy} disabled={!pick || same} onClick={save}>
        {busy ? 'Saving' : same ? 'Already booked' : when ? `Book ${when}` : 'Pick a day and time'}
      </ActionButton>
    </div>
  )
}

function AddressEdit({ data, first, busy, ask, onSave }: ToolProps & { onSave: (body: object) => Promise<void> }) {
  const toast = useToast()
  const address = { ...data.address, ...Object.fromEntries(Object.entries(data.wanted.address ?? {}).filter(([, value]) => value)) }
  return (
    <form
      className="tool fields"
      onSubmit={(event) => {
        event.preventDefault()
        const next = Object.fromEntries(new FormData(event.currentTarget)) as unknown as Address
        if (place(next) === place(data.address)) return toast({ text: 'This is already the address in the TMS.' })
        ask({
          title: 'Change the address?',
          body: (
            <>
              <Change from={place(data.address)} to={place(next)} />
              <p>The TMS is updated and {first} is told right away.</p>
            </>
          ),
          action: { label: 'Change address', run: () => onSave(next) },
        })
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
      <ActionButton className="primary" busy={busy}>
        {busy ? 'Saving' : 'Save address'}
      </ActionButton>
    </form>
  )
}

function Return({ data, first, busy, ask, onSave }: ToolProps & { onSave: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState('')
  return (
    <form
      className="tool fields"
      onSubmit={(event) => {
        event.preventDefault()
        ask({
          title: `Return this order to ${data.brand}?`,
          body: (
            <p>
              The delivery stops and {first} is told right away. You cannot undo a return here.
            </p>
          ),
          action: { label: 'Return the order', danger: true, run: () => onSave(reason.trim()) },
        })
      }}
    >
      <label className="full">
        Why is it going back?
        <input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={120} />
      </label>
      <ActionButton className="danger full" busy={busy} disabled={reason.trim().length < 3}>
        {busy ? 'Saving' : `Return the order to ${data.brand}`}
      </ActionButton>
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
        <Fact name="Address in the TMS">{place(address)}</Fact>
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
