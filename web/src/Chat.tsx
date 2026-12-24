import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, useOffline, usePolled } from './api'
import { CallPanel, Incoming } from './CallPanel'
import { type AddressForm, composeAddress } from './compose'
import { calendarDay, rupees, time } from './labels'
import { Bones, Icon, Sheet, Timeline, type TimelineItem } from './ui'
import { type CallInfo, useCall } from './useCall'

interface Option {
  label: string
  text: string
}
interface ChatData {
  brand: string
  item: string
  amount: number
  awb: string
  language: 'en' | 'hinglish' | 'hi' | 'ta'
  ui: Record<string, string>
  delivery: { state: 'failed' | 'booked' | 'returning' | 'paid'; when: string | null }
  options: { buttons: Option[]; days: { label: string; slots: Option[] }[]; addressForm: boolean } | null
  steps: TimelineItem[] | null
  call: CallInfo | null
  optedOut: boolean
  withPerson: boolean
  messages: { id: number; author: 'agent' | 'customer' | 'person'; text: string; at: string; say: string[]; channel: 'voice' | null }[]
}

const LINK = /(https:\/\/\S+)/
const LOCALE = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' }
const VOICE = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' }

export function Chat({ token }: { token: string }) {
  const { data, error, refresh } = usePolled<ChatData>(`/api/chat/${token}`, 3000)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const [sheet, setSheet] = useState<'days' | 'address' | 'steps' | 'person' | null>(null)
  const log = useRef<HTMLOListElement>(null)
  const unsent = useRef<{ text: string; id?: string } | null>(null)
  const count = data?.messages.length ?? 0
  const offline = useOffline()
  const speaks = useVoice(data ? VOICE[data.language] : null)
  const call = useCall(token, data, refresh)
  const canCall = Boolean(data?.call)

  useEffect(() => {
    if (!canCall || !new URLSearchParams(location.search).has('call')) return
    history.replaceState(null, '', location.pathname)
    call.ring()
  }, [canCall])

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [count, sending, speaks, call.state, data?.options?.buttons.length, data?.options?.days.length])

  const startCall = async () => {
    setProblem('')
    if (!(await call.start())) setProblem(data?.ui.offline ?? '')
  }
  const send = async (text: string) => {
    if (!text || sending) return
    setSheet(null)
    setSending(text)
    setProblem('')
    const message = unsent.current?.text === text ? unsent.current : { text, id: crypto.randomUUID?.() }
    unsent.current = message
    try {
      await api(`/api/chat/${token}/messages`, message)
      unsent.current = null
      await refresh()
    } catch (failure) {
      setProblem((failure as Error).message)
      setDraft(text)
    }
    setSending(null)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    setDraft('')
    void send(text)
  }

  if (!data) return error && error.status !== 0 ? <NoChat message={error.message} /> : <ChatBones />
  const { ui, options, delivery, messages } = data
  const saved = sending && messages.some((m) => m.author === 'customer' && m.text === sending && Date.now() - Date.parse(m.at) < 60_000)
  const offers = sending ? null : options

  return (
    <main className={data.steps ? 'stage with-steps' : 'stage'}>
      <section className="chat" aria-label={`${data.brand} chat`}>
        <header>
          <a href="/" aria-label="Back">
            <Icon name="back" size={22} />
          </a>
          <span className="avatar">{data.brand[0]}</span>
          <div>
            <strong>{data.brand}</strong>
            <small>{sending ? ui.typing : data.withPerson ? ui.person : ui.automated}</small>
          </div>
          <span className="tools">
            {data.steps && (
              <button className="peek" onClick={() => setSheet('steps')} aria-label="Behind the scenes">
                <Icon name="list" size={17} /> <span>Behind the scenes</span>
              </button>
            )}
            {canCall && !call.state && (
              <button className="dial" onClick={startCall}>
                <Icon name="call" size={17} /> {ui.call}
              </button>
            )}
          </span>
        </header>
        <div className={`order ${delivery.state}`}>
          <Icon name="box" size={22} />
          <div>
            <strong>{data.item}</strong>
            <span>
              {ui[delivery.state]}
              {delivery.when && `: ${delivery.when}`}
            </span>
          </div>
          <b>{rupees(data.amount)}</b>
        </div>
        {offline && (
          <p className="offline" role="status">
            {ui.offline}
          </p>
        )}
        <ol ref={log} aria-live="polite">
          {messages.map((message, index) => (
            <Bubble
              key={message.id}
              mine={message.author === 'customer'}
              text={message.text}
              at={message.at}
              heading={index === 0 || calendarDay(messages[index - 1]!.at) !== calendarDay(message.at) ? calendarDay(message.at, LOCALE[data.language]) : undefined}
              onListen={message.author === 'customer' || call.state ? undefined : message.say.length > 0 ? () => playClips(message.say) : speaks ? () => speak(message.text, VOICE[data.language]) : undefined}
              listenLabel={ui.listen}
              spokenLabel={message.channel === 'voice' && message.author === 'customer' ? ui.byVoice : undefined}
            />
          ))}
          {sending && !saved && <Bubble mine text={sending} />}
          {sending && !data.withPerson && !data.optedOut && (
            <li className="bubble typing" aria-label={ui.typing}>
              <i />
              <i />
              <i />
            </li>
          )}
          {data.optedOut && <li className="notice">{ui.optedOut}</li>}
          {offers && (offers.buttons.length > 0 || offers.days.length > 0 || offers.addressForm) && (
            <li className="offers">
              {offers.addressForm && (
                <button onClick={() => setSheet('address')}>
                  <Icon name="pin" /> {ui.fill}
                </button>
              )}
              {offers.days.length > 0 && (
                <button onClick={() => setSheet('days')}>
                  <Icon name="calendar" /> {ui.pick}
                </button>
              )}
              {offers.buttons.map((option) => (
                <button key={option.text} onClick={() => send(option.text)}>
                  {option.label}
                </button>
              ))}
            </li>
          )}
        </ol>
        {call.state && call.state !== 'ringing' && (
          <CallPanel ui={ui} state={call.state} info={data.call} seconds={call.seconds} muted={call.muted} hasMic={call.hasMic} trouble={call.trouble} level={call.level} onMute={call.toggleMute} onEnd={call.end} />
        )}
        {call.state === 'ringing' && <Incoming ui={ui} brand={data.brand} onAccept={startCall} onDecline={call.end} />}
        <form onSubmit={submit}>
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={ui.placeholder} aria-label={ui.placeholder} maxLength={1000} autoComplete="off" />
          <button className="send" aria-label={ui.send} disabled={!draft.trim() || sending !== null}>
            <Icon name="send" size={20} />
          </button>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          {options && (
            <button type="button" className="ask-person" disabled={sending !== null} onClick={() => setSheet('person')}>
              {ui.personAsk}
            </button>
          )}
        </form>
      </section>

      {data.steps && (
        <aside className="behind">
          <h2>Behind the scenes</h2>
          <p>What the agent does while you chat. Customers never see this.</p>
          <Timeline events={data.steps} />
        </aside>
      )}

      {sheet === 'steps' && data.steps && (
        <Sheet title="Behind the scenes" onClose={() => setSheet(null)}>
          <Timeline events={data.steps} />
        </Sheet>
      )}
      {sheet === 'days' && options && (
        <Sheet title={ui.pick!} closeLabel={ui.close} onClose={() => setSheet(null)}>
          <div className="days">
            {options.days.map((day) => (
              <fieldset key={day.label}>
                <legend>{day.label}</legend>
                {day.slots.map((slot) => (
                  <button key={slot.text} onClick={() => send(slot.text)}>
                    {slot.label}
                  </button>
                ))}
              </fieldset>
            ))}
          </div>
        </Sheet>
      )}
      {sheet === 'person' && (
        <Sheet title={ui.personAsk!} closeLabel={ui.close} onClose={() => setSheet(null)}>
          <div className="question">
            <p>{ui.personNote}</p>
            <footer>
              <button onClick={() => setSheet(null)}>{ui.close}</button>
              <button className="primary" data-focus onClick={() => send(ui.personText!)}>
                {ui.personAsk}
              </button>
            </footer>
          </div>
        </Sheet>
      )}
      {sheet === 'address' && <AddressSheet ui={ui} onClose={() => setSheet(null)} onSend={(form) => send(composeAddress(form))} />}
    </main>
  )
}

const ChatBones = () => (
  <main className="stage">
    <section className="chat" aria-busy aria-label="Opening the chat">
      <header>
        <span className="avatar" />
        <Bones widths={['120px', '80px']} />
      </header>
      <ol>
        <li className="bubble">
          <Bones widths={['240px', '260px', '180px']} />
        </li>
      </ol>
    </section>
  </main>
)

const NoChat = ({ message }: { message: string }) => (
  <main className="empty">
    <div>
      <Icon name="inbox" size={36} />
      <h1>{message}</h1>
      <p>Open a new demo chat from the start page.</p>
      <a className="button" href="/">
        Go to the start page
      </a>
    </div>
  </main>
)

function AddressSheet({ ui, onClose, onSend }: { ui: Record<string, string>; onClose: () => void; onSend: (form: AddressForm) => void }) {
  const [wrongPincode, setWrongPincode] = useState(false)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget)) as unknown as AddressForm
    if (!/^[1-9]\d{5}$/.test(form.pincode.replace(/\s/g, ''))) return setWrongPincode(true)
    onSend({ ...form, pincode: form.pincode.replace(/\s/g, '') })
  }
  return (
    <Sheet title={ui.fill!} closeLabel={ui.close} onClose={onClose}>
      <form className="address" onSubmit={submit}>
        <label>
          {ui.house}
          <input name="house" required minLength={2} maxLength={80} autoComplete="off" />
        </label>
        <label>
          {ui.street}
          <input name="street" required minLength={2} maxLength={80} autoComplete="off" />
        </label>
        <label>
          {ui.landmark}
          <input name="landmark" maxLength={60} autoComplete="off" />
        </label>
        <label>
          {ui.pincode}
          <input name="pincode" required inputMode="numeric" maxLength={7} autoComplete="off" aria-invalid={wrongPincode} onChange={() => setWrongPincode(false)} />
          {wrongPincode && (
            <span className="error" role="alert">
              {ui.pincodeWrong}
            </span>
          )}
        </label>
        <button className="primary">{ui.send}</button>
      </form>
    </Sheet>
  )
}

interface BubbleProps {
  mine: boolean
  text: string
  at?: string
  heading?: string
  onListen?: () => void
  listenLabel?: string
  spokenLabel?: string
}

function Bubble({ mine, text, at, heading, onListen, listenLabel, spokenLabel }: BubbleProps) {
  return (
    <>
      {heading && <li className="day">{heading}</li>}
      <li className={mine ? 'bubble mine' : 'bubble'}>
        {text.split(LINK).map((part, index) =>
          LINK.test(part) ? (
            <a key={index} href={part} target="_blank" rel="noreferrer">
              {part}
            </a>
          ) : (
            part
          ),
        )}
        <span className="foot">
          {onListen && (
            <button type="button" className="listen" onClick={onListen} aria-label={listenLabel} title={listenLabel}>
              <Icon name="sound" size={16} />
            </button>
          )}
          {spokenLabel && (
            <span title={spokenLabel} aria-label={spokenLabel} role="img">
              <Icon name="mic" size={13} />
            </span>
          )}
          <time>{at ? time(at) : '…'}</time>
        </span>
      </li>
    </>
  )
}

function useVoice(language: string | null) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!language || !('speechSynthesis' in window)) return
    const check = () => setAvailable(speechSynthesis.getVoices().some((voice) => voice.localService && voice.lang.replace('_', '-').startsWith(language.slice(0, 2))))
    check()
    speechSynthesis.addEventListener('voiceschanged', check)
    return () => speechSynthesis.removeEventListener('voiceschanged', check)
  }, [language])
  return available
}

const player = new Audio()
function playClips(urls: string[]) {
  const [first, ...rest] = urls
  player.onended = rest.length > 0 ? () => playClips(rest) : null
  player.src = first!
  void player.play().catch(() => {})
}

function speak(text: string, language: string) {
  speechSynthesis.cancel()
  const speech = new SpeechSynthesisUtterance(text.replace(LINK, '').replace(/[•👋]/gu, ''))
  speech.lang = language
  const voice = speechSynthesis.getVoices().find((v) => v.localService && v.lang.replace('_', '-').startsWith(language.slice(0, 2)))
  if (voice) speech.voice = voice
  speechSynthesis.speak(speech)
}
