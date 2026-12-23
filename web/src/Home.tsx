import { useState } from 'react'
import { api } from './api'
import { REASON } from './labels'

const LANGUAGES = { en: 'English', hi: 'हिन्दी', ta: 'தமிழ்' }
const SITUATION: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'The courier could not reach me',
  ADDRESS_ISSUE: 'The courier could not find my address',
  COD_NOT_READY: 'I did not have the cash ready',
  CUSTOMER_REFUSED: 'The parcel was refused at the door',
  FUTURE_DELIVERY_REQUESTED: 'I asked for delivery on another day',
}

export function Home() {
  const [reason, setReason] = useState('CUSTOMER_NOT_REACHABLE')
  const [language, setLanguage] = useState('en')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const start = async () => {
    setBusy(true)
    setError('')
    try {
      const { token } = await api<{ token: string }>('/api/try', { reason, language })
      location.href = `/c/${token}`
    } catch (problem) {
      setError((problem as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="home">
      <header>
        <span className="mark" aria-hidden />
        <strong>Dellivery NDR Rescue</strong>
        <a href="/console">Ops console</a>
      </header>
      <h1>A failed delivery, fixed in one chat.</h1>
      <p className="lead">
        When a cash-on-delivery parcel is not delivered, the agent writes to the customer in their language, books a new slot or fixes the address, and saves it in the
        TMS.
      </p>
      <section className="try" aria-label="Try it as a customer">
        <h2>Try it as a customer</h2>
        <fieldset>
          <legend>What went wrong?</legend>
          {Object.keys(REASON).map((key) => (
            <label key={key} className={key === reason ? 'choice on' : 'choice'}>
              <input type="radio" name="reason" checked={key === reason} onChange={() => setReason(key)} />
              {SITUATION[key]}
            </label>
          ))}
        </fieldset>
        <fieldset className="row">
          <legend>First message in</legend>
          {Object.entries(LANGUAGES).map(([key, name]) => (
            <label key={key} className={key === language ? 'choice on' : 'choice'}>
              <input type="radio" name="language" checked={key === language} onChange={() => setLanguage(key)} />
              {name}
            </label>
          ))}
        </fieldset>
        <p className="hint">Answer in any of these, or in Hinglish. The agent follows your language.</p>
        <button className="primary" onClick={start} disabled={busy}>
          {busy ? 'Opening the chat…' : 'Open the chat'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <p className="hint">All customers, shipments and brands here come from a test data set. No real messages are sent.</p>
    </main>
  )
}
