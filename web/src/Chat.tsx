import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, usePolled } from './api'
import { time } from './labels'

interface ChatData {
  brand: string
  item: string
  awb: string
  optedOut: boolean
  withPerson: boolean
  messages: { id: number; author: 'agent' | 'customer' | 'person'; text: string; at: string }[]
}

const LINK = /(https:\/\/\S+)/

export function Chat({ token }: { token: string }) {
  const { data, error, refresh } = usePolled<ChatData>(`/api/chat/${token}`, 3000)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const end = useRef<HTMLLIElement>(null)
  const count = data?.messages.length ?? 0

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [count, sending])

  const send = async (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text || sending) return
    setDraft('')
    setSending(text)
    setProblem('')
    try {
      await api(`/api/chat/${token}/messages`, { text })
      await refresh()
    } catch (failure) {
      setProblem((failure as Error).message)
      setDraft(text)
    }
    setSending(null)
  }

  if (!data) return <main className="chat empty">{error ? error.message : 'Opening the chat…'}</main>
  const saved = sending && data.messages.some((m) => m.author === 'customer' && m.text === sending && Date.now() - Date.parse(m.at) < 60_000)

  return (
    <main className="chat">
      <header>
        <a href="/" aria-label="Back">
          ‹
        </a>
        <span className="avatar">{data.brand[0]}</span>
        <div>
          <strong>{data.brand}</strong>
          <small>{sending ? 'typing…' : data.withPerson ? 'You are chatting with a person' : `Automated assistant · order ${data.awb.slice(-4)}`}</small>
        </div>
      </header>
      <ol aria-live="polite">
        {data.messages.map((message) => (
          <Bubble key={message.id} mine={message.author === 'customer'} text={message.text} at={message.at} person={message.author === 'person'} />
        ))}
        {sending && !saved && <Bubble mine text={sending} />}
        {sending && !data.withPerson && !data.optedOut && (
          <li className="bubble typing" aria-label="The assistant is typing">
            <i />
            <i />
            <i />
          </li>
        )}
        {data.optedOut && <li className="notice">You have opted out. We will not message you again.</li>}
        <li ref={end} aria-hidden />
      </ol>
      <form onSubmit={send}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Message"
          aria-label="Message"
          maxLength={1000}
          autoComplete="off"
          autoFocus
        />
        <button className="send" aria-label="Send" disabled={!draft.trim() || sending !== null}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
            <path d="M3 20.5 21 12 3 3.5 3 10l12 2-12 2z" fill="currentColor" />
          </svg>
        </button>
        {problem && <p className="error" role="alert">{problem}</p>}
      </form>
    </main>
  )
}

function Bubble({ mine, text, at, person }: { mine: boolean; text: string; at?: string; person?: boolean }) {
  return (
    <li className={mine ? 'bubble mine' : 'bubble'}>
      {person && <b>Support team</b>}
      {text.split(LINK).map((part, index) =>
        LINK.test(part) ? (
          <a key={index} href={part} target="_blank" rel="noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
      <time>{at ? time(at) : '…'}</time>
    </li>
  )
}
