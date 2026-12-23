import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, usePolled } from './api'
import { Detail } from './Detail'
import { ago, LANGUAGE, minutesSince, ordinal, OUTCOME, QUEUE, type Queue, REASON, rupees, STATUS } from './labels'
import { Results } from './Results'
import { Icon, type IconName, Sheet, Toasts, useKeys, useToast } from './ui'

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
  simulated: number
  handled_by: string
  opened_at: string
  last_customer_at: string | null
  last_agent_at: string | null
  customer: string
  amount: number
  attempt: number
  waiting_since: string | null
  unanswered: number
  last_message: string | null
  last_author: string | null
  customer_said: string | null
}
interface List {
  rows: Row[]
  counts: Record<Queue, number>
  oldestWaiting: string | null
  pageSize: number
}

const NO_FILTERS = { reason: '', brand: '', language: '', source: 'ops', q: '' }
export type Filters = typeof NO_FILTERS
export interface Inbox {
  queue: Queue
  filters: Filters
}
const SOURCES: Record<string, string> = { ops: 'Customers', manual: 'Demo chats', eval: 'Test hook chats', all: 'Everything' }
const QUEUE_ICON: Record<Queue, IconName> = { waiting: 'person', mine: 'inbox', agent: 'agent', done: 'check', all: 'list' }
const KEYS = [
  ['n', 'Take the next case'],
  ['j / k', 'Next or previous chat in the list'],
  ['t', 'Take over the open chat'],
  ['r', 'Write a reply'],
  ['f', 'Finish the case'],
  ['/', 'Search'],
  ['?', 'Show these shortcuts'],
]
const AMBER_MINUTES = 10
const RED_MINUTES = 30

export function Console() {
  const me = usePolled<Me>('/api/console/me', 15_000)
  if (me.error?.status === 401) return <Login onDone={me.refresh} />
  if (!me.data) return <main className="empty">{me.error?.message ?? 'Loading…'}</main>
  return (
    <Toasts>
      <Desk me={me.data} />
    </Toasts>
  )
}

function Desk({ me }: { me: Me }) {
  const [view, setView] = useState<'inbox' | 'results'>(location.hash === '#results' ? 'results' : 'inbox')
  const [inbox, setInbox] = useState<Inbox>({ queue: 'waiting', filters: NO_FILTERS })
  const show = (next: 'inbox' | 'results') => {
    setView(next)
    history.replaceState(null, '', next === 'results' ? '#results' : location.pathname)
  }
  const signOut = async () => {
    await api('/api/console/logout', {})
    location.reload()
  }
  const synced = me.lastSyncAt && ago(me.lastSyncAt)

  return (
    <main className="console">
      <header className="bar">
        <a href="/" className="brand">
          <span className="mark" aria-hidden /> <span>NDR Rescue</span>
        </a>
        <nav>
          <button className={view === 'inbox' ? 'on' : ''} aria-current={view === 'inbox'} onClick={() => show('inbox')}>
            Inbox
          </button>
          <button className={view === 'results' ? 'on' : ''} aria-current={view === 'results'} onClick={() => show('results')}>
            Results
          </button>
        </nav>
        <span className={me.polling && synced ? 'sync on' : 'sync'}>
          {!me.polling ? 'TMS checks are off' : !synced ? 'First TMS sync running…' : synced === 'now' ? 'TMS checked just now' : `TMS checked ${synced} ago`}
        </span>
        <span className="user">{me.user}</span>
        <button className="quiet" onClick={signOut}>
          Sign out
        </button>
      </header>
      {view === 'results' ? (
        <Results
          onOpen={(queue, filters) => {
            setInbox({ queue, filters: { ...NO_FILTERS, ...filters } })
            show('inbox')
          }}
        />
      ) : (
        <Conversations me={me} inbox={inbox} setInbox={setInbox} />
      )}
    </main>
  )
}

function Conversations({ me, inbox: { queue, filters }, setInbox }: { me: Me; inbox: Inbox; setInbox: (next: Inbox) => void }) {
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(location.hash.slice(1) || null)
  const [filtering, setFiltering] = useState(false)
  const [help, setHelp] = useState(false)
  const [notes, setNotes] = useState(true)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const toast = useToast()
  const query = new URLSearchParams({ ...filters, queue, page: String(page) }).toString()
  const { data, error, refresh } = usePolled<List>(`/api/console/conversations?${query}`, 4000)
  const rows = data?.rows ?? []
  const counts = data?.counts
  const waiting = counts?.waiting ?? 0

  useEffect(() => {
    document.title = waiting > 0 ? `(${waiting}) NDR Rescue` : 'NDR Rescue'
  }, [waiting])
  useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }, [openId])

  const pickQueue = (next: Queue) => {
    setInbox({ queue: next, filters })
    setPage(1)
  }
  const set = (name: keyof Filters, value: string) => {
    setInbox({ queue, filters: { ...filters, [name]: value } })
    setPage(1)
  }
  const open = (id: string | null) => {
    setOpenId(id)
    history.replaceState(null, '', id ? `#${id}` : location.pathname)
  }
  const takeNext = async () => {
    try {
      const { id } = await api<{ id: string | null }>('/api/console/next', {})
      if (!id) return toast({ text: 'Nobody is waiting for a person.' })
      pickQueue('mine')
      open(id)
    } catch (problem) {
      toast({ text: (problem as Error).message, tone: 'bad' })
    }
  }
  const step = (by: number) => {
    const next = rows[Math.min(rows.length - 1, Math.max(0, rows.findIndex((row) => row.id === openId) + by))]
    if (next) open(next.id)
  }
  useKeys({ j: () => step(1), k: () => step(-1), n: takeNext, '/': () => search.current?.focus(), '?': () => setHelp(true) })

  const picked = [
    filters.reason && { key: 'reason' as const, name: REASON[filters.reason] },
    filters.brand && { key: 'brand' as const, name: filters.brand },
    filters.language && { key: 'language' as const, name: LANGUAGE[filters.language] },
    filters.source !== 'ops' && { key: 'source' as const, name: SOURCES[filters.source] },
  ].filter((chip) => chip !== false && chip !== '')

  return (
    <div className={openId ? 'desk open' : 'desk'}>
      <nav className="rail" aria-label="Queues">
        <button className="primary next" onClick={takeNext} disabled={waiting === 0}>
          Take next case <kbd>n</kbd>
        </button>
        <ul>
          {(Object.keys(QUEUE) as Queue[]).map((key) => (
            <li key={key}>
              <button className={queue === key ? 'on' : ''} aria-current={queue === key} onClick={() => pickQueue(key)}>
                <Icon name={QUEUE_ICON[key]} />
                <span>{QUEUE[key].name}</span>
                <b className={key === 'waiting' && waiting > 0 ? 'hot' : ''}>{counts?.[key] ?? 0}</b>
              </button>
            </li>
          ))}
        </ul>
        <button className="quiet keys" onClick={() => setHelp(true)}>
          Keyboard shortcuts <kbd>?</kbd>
        </button>
      </nav>

      <section className="list" aria-label={QUEUE[queue].name}>
        <header>
          <div className="find">
            <Icon name="search" />
            <input ref={search} type="search" placeholder="Name or AWB" aria-label="Search by name or AWB" value={filters.q} onChange={(e) => set('q', e.target.value)} />
            <button className={filtering ? 'on' : ''} aria-expanded={filtering} aria-label="Filters" title="Filters" onClick={() => setFiltering(!filtering)}>
              <Icon name="filter" />
            </button>
          </div>
          {filtering && (
            <div className="filters">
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
          )}
          {picked.length > 0 && (
            <div className="chips">
              {picked.map((chip) => (
                <button key={chip.key} onClick={() => set(chip.key, NO_FILTERS[chip.key])} aria-label={`Remove filter ${chip.name}`}>
                  {chip.name} <Icon name="cross" size={13} />
                </button>
              ))}
            </div>
          )}
          <p>
            {QUEUE[queue].hint}
            {queue === 'waiting' && data?.oldestWaiting && `. The first has waited ${ago(data.oldestWaiting).replace('now', 'under a minute')}.`}
          </p>
        </header>
        {error && <p className="error">{error.message}</p>}
        <ul ref={list}>
          {rows.map((row) => (
            <li key={row.id}>
              <CaseRow row={row} on={row.id === openId} user={me.user} onOpen={() => open(row.id)} />
            </li>
          ))}
        </ul>
        {data && rows.length === 0 && (
          <div className="nothing">
            <Icon name={QUEUE_ICON[queue]} size={28} />
            <p>{picked.length > 0 || filters.q ? 'No chats match this search.' : QUEUE[queue].empty}</p>
            {picked.length > 0 || filters.q ? (
              <button onClick={() => setInbox({ queue, filters: NO_FILTERS })}>Clear filters</button>
            ) : (
              queue !== 'all' && (counts?.all ?? 0) > 0 && <button onClick={() => pickQueue(queue === 'agent' ? 'all' : 'agent')}>{queue === 'agent' ? 'See all chats' : 'Watch the agent work'}</button>
            )}
          </div>
        )}
        {data && (page > 1 || rows.length === data.pageSize) && (
          <div className="pager">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>
              Back
            </button>
            <span>Page {page}</span>
            <button disabled={rows.length < data.pageSize} onClick={() => setPage(page + 1)}>
              More
            </button>
          </div>
        )}
      </section>

      {openId ? (
        <Detail key={openId} id={openId} user={me.user} notes={notes} setNotes={setNotes} onClose={() => open(null)} onChange={refresh} onNext={waiting > 0 ? takeNext : null} onTaken={() => queue === 'waiting' && pickQueue('mine')} />
      ) : (
        <section className="detail none">
          {data && <><Icon name="inbox" size={36} />
          <h2>{waiting > 0 ? `${waiting} ${waiting === 1 ? 'customer needs' : 'customers need'} a person` : 'Nobody is waiting'}</h2>
          <p>{waiting > 0 ? 'Start with the one who has waited longest. You will see why the agent stopped and what to do next.' : 'The agent is handling every open chat. Open any of them to follow along or take over.'}</p>
          {waiting > 0 && (
            <button className="primary" onClick={takeNext}>
              Take next case
            </button>
          )}</>}
        </section>
      )}

      {help && (
        <Sheet title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <dl className="shortcuts">
            {KEYS.map(([key, what]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Sheet>
      )}
    </div>
  )
}

function CaseRow({ row, on, user, onOpen }: { row: Row; on: boolean; user: string; onOpen: () => void }) {
  const lastAt = [row.last_customer_at, row.last_agent_at, row.opened_at].filter(Boolean).sort().at(-1)!
  const held = row.handled_by !== 'agent'
  const stopped = row.status === 'needs_human' && row.last_author === 'agent' && row.customer_said
  const speaker = row.last_author === 'customer' ? '' : row.last_author === 'agent' ? 'Agent: ' : 'Team: '
  return (
    <button className={on ? 'case on' : 'case'} aria-current={on} onClick={onOpen}>
      <span className="who">
        <strong>{row.customer}</strong>
        {held && row.unanswered === 1 && <em>New reply</em>}
        {row.waiting_since ? <Waiting since={row.waiting_since} /> : <time>{ago(lastAt)}</time>}
      </span>
      {row.status === 'needs_human' && row.status_reason && <span className="why">{row.status_reason}</span>}
      {row.status !== 'needs_human' && (row.outcome || row.status !== 'active') && (
        <span className={`why ${row.status}`}>{row.status === 'closed' || row.status === 'opted_out' ? [STATUS[row.status], row.status_reason].filter(Boolean).join(': ') : OUTCOME[row.outcome ?? '']}</span>
      )}
      <span className="last">
        {stopped ? `“${row.customer_said}”` : `${speaker}${row.last_message}`}
      </span>
      <span className="meta">
        {[row.brand, REASON[row.reason_code] ?? row.reason_code, rupees(row.amount), row.attempt > 1 && `${ordinal(row.attempt)} attempt`, held && row.handled_by !== user && `with ${row.handled_by}`, row.simulated === 1 && 'simulated']
          .filter(Boolean)
          .join(' · ')}
      </span>
    </button>
  )
}

export function Waiting({ since }: { since: string }) {
  const minutes = minutesSince(since)
  return <span className={`waiting ${minutes >= RED_MINUTES ? 'red' : minutes >= AMBER_MINUTES ? 'amber' : ''}`}>{minutes < 1 ? 'Just now' : `Waiting ${ago(since)}`}</span>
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
        <span className="mark" aria-hidden />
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
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p className="hint">The test login is in the README.</p>
      </form>
    </main>
  )
}
