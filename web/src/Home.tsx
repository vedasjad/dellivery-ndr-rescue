import { useState } from 'react'
import { api } from './api'
import { ActionButton, Icon, type IconName } from './ui'

const LANGUAGES = { en: 'English', hi: 'हिन्दी', ta: 'தமிழ்' }
const SITUATIONS: { key: string; title: string; note: string; icon: IconName }[] = [
  { key: 'CUSTOMER_NOT_REACHABLE', title: 'Nobody answered', note: 'The courier called, but could not reach you', icon: 'phone' },
  { key: 'ADDRESS_ISSUE', title: 'Address not found', note: 'The courier could not find your house', icon: 'pin' },
  { key: 'COD_NOT_READY', title: 'Cash not ready', note: 'You did not have the money at the door', icon: 'cash' },
  { key: 'CUSTOMER_REFUSED', title: 'Parcel refused', note: 'Someone at home sent the courier away', icon: 'cross' },
  { key: 'FUTURE_DELIVERY_REQUESTED', title: 'Come another day', note: 'You asked for it later', icon: 'calendar' },
]
const TRY = ['Change your mind after saying yes', 'Ask for 10% off', 'Switch language in the middle', 'Say you already got it', 'Talk over the agent on a call', 'Write STOP']
const STEPS = [
  ['A delivery fails', 'The TMS reports it, and the agent picks it up.'],
  ['The agent writes or calls', 'In the customer’s language, about their own problem.'],
  ['The customer taps, types or talks', 'The agent repeats the choice and asks for a yes.'],
  ['The TMS is updated once', 'Hard cases go to a person, with a short brief.'],
]

export function Home() {
  const [reason, setReason] = useState('CUSTOMER_NOT_REACHABLE')
  const [language, setLanguage] = useState('en')
  const [busy, setBusy] = useState<'chat' | 'call' | null>(null)
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState('')

  const start = async (how: 'chat' | 'call') => {
    setBusy(how)
    setError('')
    const timer = setTimeout(() => setSlow(true), 2500)
    try {
      const { token } = await api<{ token: string }>('/api/try', { reason, language })
      location.href = how === 'call' ? `/c/${token}?call=1` : `/c/${token}`
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(null)
    } finally {
      clearTimeout(timer)
      setSlow(false)
    }
  }

  return (
    <main className="home">
      <header>
        <span className="mark" aria-hidden />
        <strong>Dellivery NDR Rescue</strong>
        <a className="button" href="/console">
          Open the ops console
        </a>
      </header>
      <div className="intro">
        <h1>A failed delivery, fixed in one chat.</h1>
        <p>The agent asks customers what went wrong, in their own language. It books a new slot or fixes the address, and saves it in the TMS.</p>
      </div>

      <section className="try" aria-labelledby="try-title">
        <h2 id="try-title">Be the customer. What went wrong?</h2>
        <div className="situations" role="radiogroup" aria-labelledby="try-title">
          {SITUATIONS.map(({ key, title, note, icon }) => (
            <label key={key} className={key === reason ? 'on' : ''}>
              <input type="radio" name="reason" checked={key === reason} onChange={() => setReason(key)} />
              <Icon name={icon} size={24} />
              <strong>{title}</strong>
              <small>{note}</small>
            </label>
          ))}
        </div>
        <div className="launch">
          <fieldset>
            <legend>First message in</legend>
            <div className="segments">
              {Object.entries(LANGUAGES).map(([key, name]) => (
                <label key={key} className={key === language ? 'on' : ''}>
                  <input type="radio" name="language" checked={key === language} onChange={() => setLanguage(key)} />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="ways">
            <ActionButton className="big" onClick={() => start('call')} busy={busy === 'call'} disabled={busy !== null}>
              {busy !== 'call' && <Icon name="call" size={18} />}
              {busy === 'call' ? 'Calling you' : 'Get a call'}
            </ActionButton>
            <ActionButton className="primary big" onClick={() => start('chat')} busy={busy === 'chat'} disabled={busy !== null}>
              {busy === 'chat' ? 'Opening the chat' : 'Open the chat'}
            </ActionButton>
          </div>
        </div>
        {slow && (
          <p className="hint" role="status">
            Getting an order from the TMS. This can take a few seconds.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="ideas">
        <h2>Try to trip it up</h2>
        <ul>
          {TRY.map((idea) => (
            <li key={idea}>{idea}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>What happens</h2>
        <ol className="how">
          {STEPS.map(([title, note]) => (
            <li key={title}>
              <strong>{title}</strong>
              <span>{note}</span>
            </li>
          ))}
        </ol>
      </section>
      <p className="hint">Customers, shipments and brands come from a test data set. No real messages are sent.</p>
    </main>
  )
}
