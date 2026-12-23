import { type FormEvent, useState } from 'react'
import { api, usePolled } from './api'
import { Detail } from './Detail'
import { ago, LANGUAGE, OUTCOME, REASON, STATUS } from './labels'
import { Metrics } from './Metrics'

export interface Me {
  user: string
  brands: string[]
  polling: boolean
  lastSyncAt: string | null
  simulated: boolean
  models: string[]
}

interface Row {
  id: string
  awb: string
  brand: string
  reason_code: string
  status: string
  status_reason: string | null
  outcome: string | null
  language: string
  source: string
  simulated: number
  handled_by: string
  opened_at: string
  last_customer_at: string | null
  last_agent_at: string | null
  customer: string
  city: string
  last_message: string | null
  last_author: string | null
}

const SOURCES = { ops: 'Customers', manual: 'Demo chats', eval: 'Test hooks', all: 'Everything' }

export function Console() {
  const me = usePolled<Me>('/api/console/me', 15_000)
  const [view, setView] = useState<'conversations' | 'metrics'>('conversations')
  if (me.error?.status === 401) return <Login onDone={me.refresh} />
  if (!me.data) return <main className="console empty">{me.error?.message ?? 'Loading…'}</main>

  const signOut = async () => {
    await api('/api/console/logout', {})
    location.reload()
  }

  return (
    <main className="console">
      <header className="bar">
        <a href="/" className="brand">
          <span className="mark" aria-hidden /> NDR Rescue
        </a>
        <nav>
          <button className={view === 'conversations' ? 'on' : ''} onClick={() => setView('conversations')}>
            Conversations
          </button>
          <button className={view === 'metrics' ? 'on' : ''} onClick={() => setView('metrics')}>
            Metrics
          </button>
        </nav>
        <span className="sync">{me.data.polling ? (me.data.lastSyncAt ? `TMS checked ${ago(me.data.lastSyncAt)} ago`.replace('now ago', 'just now') : 'First TMS sync running…') : 'TMS polling is off'}</span>
        <span className="user">{me.data.user}</span>
        <button className="quiet" onClick={signOut}>
          Sign out
        </button>
      </header>
      {view === 'metrics' ? <Metrics /> : <Conversations me={me.data} />}
    </main>
  )
}

function Conversations({ me }: { me: Me }) {
  const [filters, setFilters] = useState({ status: '', reason: '', brand: '', language: '', source: 'ops', q: '' })
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(location.hash.slice(1) || null)
  const query = new URLSearchParams({ ...filters, page: String(page) }).toString()
  const { data, error, refresh } = usePolled<{ rows: Row[]; counts: Record<string, number>; pageSize: number }>(`/api/console/conversations?${query}`, 4000)
  const set = (name: string, value: string) => {
    setFilters((current) => ({ ...current, [name]: value }))
    setPage(1)
  }
  const open = (id: string | null) => {
    setOpenId(id)
    history.replaceState(null, '', id ? `#${id}` : location.pathname)
  }
  const all = Object.values(data?.counts ?? {}).reduce((sum, n) => sum + n, 0)

  return (
    <div className={openId ? 'split open' : 'split'}>
      <section className="list" aria-label="Conversations">
        <div className="tabs" role="group" aria-label="Status">
          {['', ...Object.keys(STATUS)].map((status) => (
            <button key={status} className={filters.status === status ? 'on' : ''} onClick={() => set('status', status)}>
              {status ? STATUS[status] : 'All'} <span>{status ? (data?.counts[status] ?? 0) : all}</span>
            </button>
          ))}
        </div>
        <div className="filters">
          <input type="search" placeholder="Name or AWB" aria-label="Search by name or AWB" value={filters.q} onChange={(e) => set('q', e.target.value)} />
          <Pick label="Reason" value={filters.reason} options={REASON} onChange={(v) => set('reason', v)} />
          <Pick label="Brand" value={filters.brand} options={Object.fromEntries(me.brands.map((b) => [b, b]))} onChange={(v) => set('brand', v)} />
          <Pick label="Language" value={filters.language} options={LANGUAGE} onChange={(v) => set('language', v)} />
          <select aria-label="Source" value={filters.source} onChange={(e) => set('source', e.target.value)}>
            {Object.entries(SOURCES).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {error && <p className="error">{error.message}</p>}
        <ul>
          {data?.rows.map((row) => (
            <li key={row.id}>
              <button className={row.id === openId ? 'item on' : 'item'} onClick={() => open(row.id)}>
                <span className="who">
                  <strong>{row.customer}</strong>
                  <time>{ago([row.last_customer_at, row.last_agent_at, row.opened_at].filter(Boolean).sort().at(-1)!)}</time>
                </span>
                <span className="what">
                  {row.brand} · {REASON[row.reason_code] ?? row.reason_code} · {row.city} · {LANGUAGE[row.language]}
                </span>
                <span className="last">
                  {row.last_author === 'customer' ? '' : row.last_author === 'agent' ? 'Agent: ' : 'Team: '}
                  {row.last_message}
                </span>
                <span className="tags">
                  <Status value={row.status} />
                  {row.outcome && <span className="tag">{OUTCOME[row.outcome]}</span>}
                  {row.handled_by !== 'agent' && <span className="tag">With {row.handled_by}</span>}
                  {row.simulated === 1 && <span className="tag faint">Simulated customer</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {data && data.rows.length === 0 && <p className="nothing">No conversations match these filters.</p>}
        {data && (page > 1 || data.rows.length === data.pageSize) && (
          <div className="pager">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Newer
            </button>
            <button disabled={data.rows.length < data.pageSize} onClick={() => setPage(page + 1)}>
              Older
            </button>
          </div>
        )}
      </section>
      {openId ? (
        <Detail key={openId} id={openId} user={me.user} onClose={() => open(null)} onChange={refresh} />
      ) : (
        <section className="detail placeholder">Pick a conversation to read it, see its timeline or take over.</section>
      )}
    </div>
  )
}

export function Status({ value }: { value: string }) {
  return <span className={`status ${value}`}>{STATUS[value]}</span>
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: Record<string, string>; onChange: (value: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{label}: all</option>
      {Object.entries(options).map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </select>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState('')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      await api('/api/console/login', { username: form.get('username'), password: form.get('password') })
      onDone()
    } catch (problem) {
      setError((problem as Error).message)
    }
  }
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>Ops console</h1>
        <label>
          Username
          <input name="username" autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button className="primary">Sign in</button>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">The test login is in the README.</p>
      </form>
    </main>
  )
}
