import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, useOffline, usePolled } from './api'
import { Detail } from './Detail'
import { ago, clockHour, LANGUAGE, minutesSince, ordinal, OUTCOME, QUEUE, type Queue, REASON, rupees, STATUS } from './labels'
import { Results } from './Results'
import { ActionButton, Ask, Bones, Icon, type IconName, Menu, type Question, Ring, Sheet, Spinner, Toasts, useKeys, useMedia, useToast } from './ui'

export interface Me {
  user: string
  brands: string[]
  polling: boolean
  lastSyncAt: string | null
  firstRead: { done: number; total: number } | null
  syncFailing: boolean
  quietUntil: number | null
  holding: number
  simulated: boolean
  models: string[]
}
export interface Row {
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
  queue: Queue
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
  ['[', 'Shrink or widen the sidebar'],
  ['?', 'Show these shortcuts'],
]
const AMBER_MINUTES = 10
const RED_MINUTES = 30

export function Console() {
  const [reading, setReading] = useState(false)
  const me = usePolled<Me>('/api/console/me', reading ? 3000 : 15_000)
  const firstSync = me.data !== null && me.data.polling && !me.data.lastSyncAt
  useEffect(() => setReading(firstSync), [firstSync])
  if (me.error?.status === 401) return <Login onDone={async () => void (await me.refresh())} />
  if (!me.data) return me.error && me.error.status !== 0 ? <main className="empty">{me.error.message}</main> : <ConsoleBones />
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
  const [help, setHelp] = useState(false)
  const [asking, setAsking] = useState<Question | null>(null)
  const offline = useOffline()
  const toast = useToast()
  useKeys({ '?': () => setHelp(true) })

  const leave = async (putBack: boolean) => {
    try {
      if (putBack) await api('/api/console/release-all', {})
      await api('/api/console/logout', {})
      location.reload()
    } catch (problem) {
      toast({ text: (problem as Error).message, tone: 'bad' })
    }
  }
  const signOut = async () => {
    const { holding } = await api<Me>('/api/console/me').catch(() => me)
    if (holding === 0) return leave(false)
    setAsking({
      title: holding === 1 ? 'You still have a chat open' : `You still have ${holding} chats open`,
      body: <p>The agent stays quiet in a chat that is with you, so these customers would get no answer.</p>,
      choices: [
        { label: 'Put back and sign out', note: 'Unsolved cases return to the queue with their waiting time. The agent takes the rest.', run: () => leave(true) },
        { label: 'Keep and sign out', note: 'They stay with you until you sign in again.', run: () => leave(false) },
      ],
    })
  }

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
        <SyncState me={me} />
        <Menu
          label={`Account: ${me.user}`}
          trigger={
            <>
              <span className="avatar">{me.user[0]}</span>
              <Icon name="down" size={14} />
            </>
          }
        >
          <p>
            <strong>{me.user}</strong>
            <small>{me.lastSyncAt ? `TMS last checked ${ago(me.lastSyncAt) === 'now' ? 'just now' : `${ago(me.lastSyncAt)} ago`}` : me.polling ? 'Reading the TMS for the first time' : 'TMS checks are off'}</small>
          </p>
          <button onClick={() => setHelp(true)}>
            <Icon name="keys" /> Keyboard shortcuts <kbd>?</kbd>
          </button>
          <button onClick={signOut}>
            <Icon name="exit" /> Sign out
          </button>
        </Menu>
      </header>
      {offline && (
        <p className="offline" role="status">
          <Spinner /> No connection to the server. Trying again. What you see may be out of date.
        </p>
      )}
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
      {asking && <Ask question={asking} onClose={() => setAsking(null)} />}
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
    </main>
  )
}

function SyncState({ me: { polling, lastSyncAt, firstRead, syncFailing } }: { me: Me }) {
  if (!polling) return <span className="sync off">TMS checks are off</span>
  if (syncFailing) return <span className="sync failing" title="We keep trying. Fixes are saved and sent as soon as it answers.">TMS is not answering</span>
  if (lastSyncAt) return <span className="sync ok" title={`Last checked ${ago(lastSyncAt) === 'now' ? 'just now' : `${ago(lastSyncAt)} ago`}`}>TMS up to date</span>
  return (
    <span className="sync" title="Reading all failed deliveries once. The TMS allows 30 calls a minute, so this takes two to three minutes, with short pauses.">
      {firstRead ? <Ring {...firstRead} /> : <Spinner />}
      <span>{firstRead ? `Reading the TMS, page ${firstRead.done} of ${firstRead.total}` : 'Connecting to the TMS'}</span>
    </span>
  )
}

const ListBones = () => (
  <div className="list-bones" aria-hidden>
    {[0, 1, 2, 3, 4].map((row) => (
      <Bones key={row} widths={['55%', '80%', '65%']} />
    ))}
  </div>
)

const ConsoleBones = () => (
  <main className="console" aria-busy aria-label="Loading the console">
    <header className="bar">
      <span className="brand">
        <span className="mark" aria-hidden /> <span>NDR Rescue</span>
      </span>
    </header>
    <div className="desk">
      <div className="rail">
        <Bones widths={['100%', '80%', '70%', '85%', '60%']} />
      </div>
      <div className="list">
        <ListBones />
      </div>
    </div>
  </main>
)

function Conversations({ me, inbox: { queue, filters }, setInbox }: { me: Me; inbox: Inbox; setInbox: (next: Inbox) => void }) {
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(location.hash.slice(1) || null)
  const [filtering, setFiltering] = useState(false)
  const [taking, setTaking] = useState(false)
  const [notes, setNotes] = useState(true)
  const [names, setNames] = useState(localStorage.getItem('queue-names'))
  const slim = useMedia('(max-width: 1339px)') ? names !== 'show' : names === 'hide'
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const toast = useToast()
  const query = new URLSearchParams({ ...filters, queue, page: String(page) }).toString()
  const { data, stale, error, refresh } = usePolled<List>(`/api/console/conversations?${query}`, 4000)
  const reading = me.polling && !me.lastSyncAt
  const loading = data === null || data.queue !== queue
  const rows = loading ? [] : data.rows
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
    if (taking) return
    setTaking(true)
    try {
      const { id } = await api<{ id: string | null }>('/api/console/next', {})
      if (!id) return toast({ text: 'Nobody is waiting for a person.' })
      pickQueue('mine')
      open(id)
    } catch (problem) {
      toast({ text: (problem as Error).message, tone: 'bad' })
    } finally {
      setTaking(false)
    }
  }
  const toggleNames = () => {
    const choice = slim ? 'show' : 'hide'
    localStorage.setItem('queue-names', choice)
    setNames(choice)
  }
  const step = (by: number) => {
    const next = rows[Math.min(rows.length - 1, Math.max(0, rows.findIndex((row) => row.id === openId) + by))]
    if (next) open(next.id)
  }
  useKeys({ j: () => step(1), k: () => step(-1), n: takeNext, '[': toggleNames, '/': () => search.current?.focus() })

  const picked = [
    filters.reason && { key: 'reason' as const, name: REASON[filters.reason] },
    filters.brand && { key: 'brand' as const, name: filters.brand },
    filters.language && { key: 'language' as const, name: LANGUAGE[filters.language] },
    filters.source !== 'ops' && { key: 'source' as const, name: SOURCES[filters.source] },
  ].filter((chip) => chip !== false && chip !== '')

  return (
    <div className={['desk', openId && 'open', slim && 'slim'].filter(Boolean).join(' ')}>
      <nav className="rail" aria-label="Queues">
        <ActionButton className="primary next" onClick={takeNext} busy={taking} disabled={waiting === 0}>
          {!taking && <Icon name="next" />}
          <span>Take next case</span>
          <kbd>n</kbd>
        </ActionButton>
        <ul>
          {(Object.keys(QUEUE) as Queue[]).map((key) => (
            <li key={key}>
              <button className={queue === key ? 'on' : ''} aria-current={queue === key} onClick={() => pickQueue(key)}>
                <Icon name={QUEUE_ICON[key]} />
                <span>{QUEUE[key].name}</span>
                <b className={!counts?.[key] ? 'zero' : key === 'waiting' ? 'hot' : ''}>{counts?.[key]}</b>
              </button>
            </li>
          ))}
        </ul>
        <button className="quiet toggle" aria-expanded={!slim} aria-label={slim ? 'Show the queue names' : 'Hide the queue names'} onClick={toggleNames}>
          <Icon name="sidebar" />
          <span>{slim ? 'Show names' : 'Hide names'}</span>
          <kbd>[</kbd>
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
            {queue === 'waiting' && data?.oldestWaiting && minutesSince(data.oldestWaiting) > 0 && `. The first has waited ${ago(data.oldestWaiting)}.`}
          </p>
        </header>
        {error && error.status !== 0 && <p className="error">{error.message}</p>}
        {loading && <ListBones />}
        <ul ref={list} className={stale ? 'stale' : ''} aria-busy={stale}>
          {rows.map((row) => (
            <li key={row.id}>
              <CaseRow row={row} on={row.id === openId} user={me.user} onOpen={() => open(row.id)} />
            </li>
          ))}
        </ul>
        {!loading && !stale && rows.length === 0 && (
          <div className="nothing">
            <Icon name={QUEUE_ICON[queue]} size={28} />
            <p>{picked.length > 0 || filters.q ? 'No chats match this search.' : QUEUE[queue].empty}</p>
            {me.firstRead && counts?.all === 0 && <p>The agent is still reading failed deliveries from the TMS.</p>}
            {me.quietUntil !== null && queue === 'agent' && <p>It is night. The agent writes to new customers from {clockHour(me.quietUntil)}.</p>}
            {picked.length > 0 || filters.q ? (
              <button onClick={() => setInbox({ queue, filters: NO_FILTERS })}>Clear filters</button>
            ) : (
              queue !== 'all' && (counts?.all ?? 0) > 0 && <button onClick={() => pickQueue(queue === 'agent' ? 'all' : 'agent')}>{queue === 'agent' ? 'See all chats' : 'Watch the agent work'}</button>
            )}
          </div>
        )}
        {!loading && (page > 1 || rows.length === data.pageSize) && (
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
        <Detail key={openId} id={openId} preview={rows.find((row) => row.id === openId)} user={me.user} notes={notes} setNotes={setNotes} onClose={() => open(null)} onChange={refresh} onNext={waiting > 0 ? takeNext : null} onTaken={() => queue !== 'all' && pickQueue('mine')} />
      ) : (
        <section className="detail none">
          {data && (
            <>
              <Icon name="inbox" size={36} />
              <h2>{waiting > 0 ? `${waiting} ${waiting === 1 ? 'customer needs' : 'customers need'} a person` : reading ? 'Getting ready' : 'Nobody is waiting'}</h2>
              <p>{waiting > 0 ? 'Start with the one who has waited longest. You will see why the agent stopped and what to do next.' : reading ? 'The agent is reading all failed deliveries from the TMS for the first time. The TMS allows 30 calls a minute, so this takes two to three minutes, with short pauses. New chats already appear on the left.' : 'The agent is handling every open chat. Open any of them to follow along or take over.'}</p>
              {waiting > 0 && (
                <ActionButton className="primary" onClick={takeNext} busy={taking}>
                  Take next case
                </ActionButton>
              )}
            </>
          )}
        </section>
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

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await api('/api/console/login', { username: form.get('username'), password: form.get('password') })
      await onDone()
    } catch (problem) {
      setError((problem as Error).message)
    } finally {
      setBusy(false)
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
        <ActionButton className="primary" busy={busy}>
          Sign in
        </ActionButton>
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
