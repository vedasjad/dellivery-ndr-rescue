import { useState } from 'react'
import { usePolled } from './api'
import type { Filters } from './Console'
import { LANGUAGE, type Queue, REASON, rupees } from './labels'
import { Bones, Icon } from './ui'

interface Group {
  name: string
  contacted: number
  replied: number
  resolved: number
  rescued: number
  returned: number
  opted_out: number
  needs_human: number
  simulated: number
  in_time: number
  late_from_tms: number
  waiting: number
}
interface ResultsData {
  total: Omit<Group, 'name'>
  medianMinutes: number | null
  withoutPerson: number
  handoffs: { reason: string; count: number }[]
  byReason: Group[]
  byLanguage: Group[]
  byBrand: Group[]
  model: { calls: number; cost: number }
  writes: { confirmed: number; pending: number; retried: number }
}

type Source = 'ops' | 'real' | 'eval'
const RETURN_COST = { low: 150, high: 200 }
const TARGET = { inTime: 0.95, medianMinutes: 120, costPerRescue: 10 }
const BREAKDOWN = {
  byReason: { name: 'Failure reason', filter: 'reason' },
  byLanguage: { name: 'Language', filter: 'language' },
  byBrand: { name: 'Brand', filter: 'brand' },
} as const

const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–')
const count = (n: number) => n.toLocaleString('en-IN')

export function Results({ onOpen }: { onOpen: (queue: Queue, filters: Partial<Filters>) => void }) {
  const [source, setSource] = useState<Source>('ops')
  const [by, setBy] = useState<keyof typeof BREAKDOWN>('byReason')
  const { data, stale, error } = usePolled<ResultsData>(`/api/console/metrics?source=${source}`, 10_000)
  if (!data) return error ? <section className="results">{error.message}</section> : <ResultsBones />
  const { total, medianMinutes, model, writes, withoutPerson, handoffs } = data
  const names: Record<string, string> = by === 'byReason' ? REASON : by === 'byLanguage' ? LANGUAGE : {}
  const costPerRescue = total.rescued > 0 ? model.cost / total.rescued : null
  const fresh = total.contacted - total.late_from_tms
  const inSource = source === 'eval' ? { source: 'eval' } : {}
  const mostHandoffs = Math.max(...handoffs.map((h) => h.count), 1)
  const funnel = [
    { name: 'Contacted', value: total.contacted, note: 'got a first message' },
    { name: 'Replied', value: total.replied, note: 'wrote or tapped something' },
    { name: 'Resolved', value: total.resolved, note: 'any fix or answer saved in the TMS' },
    { name: 'Rescued', value: total.rescued, note: 'a new delivery is booked' },
  ]

  return (
    <section className={stale ? 'results stale' : 'results'} aria-busy={stale}>
      <header>
        <h1>Results</h1>
        <select aria-label="Which chats" value={source} onChange={(event) => setSource(event.target.value as Source)}>
          <option value="ops">All customers</option>
          <option value="real">Without simulated customers</option>
          <option value="eval">Test hook chats</option>
        </select>
      </header>
      {total.simulated > 0 && (
        <p className="caveat">
          {count(total.simulated)} of these {count(total.contacted)} customers are simulated from the sample data. The numbers show that the system works, not how real customers behave.
        </p>
      )}

      <div className="tiles">
        <Tile name="Rescued" value={share(total.rescued, total.contacted)} note={`${count(total.rescued)} of ${count(total.contacted)} failed deliveries`} />
        <Tile
          name="Contacted within 30 min"
          value={share(total.in_time, fresh)}
          target="Target 95%"
          met={fresh > 0 ? total.in_time / fresh >= TARGET.inTime : null}
          note={total.late_from_tms > 0 ? `${count(total.late_from_tms)} left out: already late when the TMS showed them` : undefined}
        />
        <Tile name="Median time to resolve" value={medianMinutes === null ? '–' : duration(medianMinutes)} target="Target under 2 h" met={medianMinutes === null ? null : medianMinutes < TARGET.medianMinutes} />
        <Tile name="AI cost per rescue" value={costPerRescue === null ? '–' : costPerRescue > 0 && costPerRescue < 0.01 ? 'Under ₹0.01' : `₹${costPerRescue.toFixed(2)}`} target="Target under ₹10" met={costPerRescue === null ? null : costPerRescue < TARGET.costPerRescue} />
        <Tile name="Solved without a person" value={share(withoutPerson, total.resolved)} note={`${count(withoutPerson)} of ${count(total.resolved)} resolved`} />
      </div>

      <div className="pair">
        <section>
          <h2>From first message to new delivery</h2>
          <ul className="bars">
            {funnel.map(({ name, value, note }) => (
              <li key={name} title={`${count(value)} of ${count(total.contacted)} ${note}`}>
                <span>
                  {name}
                  <small>{note}</small>
                </span>
                <i>
                  <b style={{ width: `${total.contacted > 0 ? (value / total.contacted) * 100 : 0}%` }} />
                </i>
                <strong>{count(value)}</strong>
                <em>{share(value, total.contacted)}</em>
              </li>
            ))}
          </ul>
          {total.rescued > 0 && (
            <p className="estimate">
              Estimate: if every rescued order is delivered, brands avoid {rupees(total.rescued * RETURN_COST.low)} to {rupees(total.rescued * RETURN_COST.high)} in return costs (₹150 to ₹200 each).
            </p>
          )}
        </section>
        <section>
          <h2>Why the agent asked for a person</h2>
          {handoffs.length === 0 ? (
            <p className="hint">No handoffs yet.</p>
          ) : (
            <ul className="bars">
              {handoffs.map(({ reason, count: n }) => (
                <li key={reason} title={`${count(n)} chats`}>
                  <span>{reason}</span>
                  <i>
                    <b style={{ width: `${(n / mostHandoffs) * 100}%` }} />
                  </i>
                  <strong>{count(n)}</strong>
                </li>
              ))}
            </ul>
          )}
          {total.waiting > 0 && (
            <button onClick={() => onOpen('waiting', inSource)}>
              Open the {count(total.waiting)} still waiting
            </button>
          )}
        </section>
      </div>

      <section>
        <div className="heading">
          <h2>Break down by</h2>
          <div className="segments" role="group" aria-label="Break down by">
            {(Object.keys(BREAKDOWN) as (keyof typeof BREAKDOWN)[]).map((key) => (
              <button key={key} className={by === key ? 'on' : ''} aria-pressed={by === key} onClick={() => setBy(key)}>
                {BREAKDOWN[key].name}
              </button>
            ))}
          </div>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>{BREAKDOWN[by].name}</th>
                <th className="wide">Rescued</th>
                <th>Contacted</th>
                <th>Replied</th>
                <th>Resolved</th>
                <th>Returned</th>
                <th>Needs a person</th>
                <th>Opted out</th>
              </tr>
            </thead>
            <tbody>
              {data[by].map((group) => (
                <tr key={group.name}>
                  <th scope="row">
                    <button className="link" onClick={() => onOpen('all', { ...inSource, [BREAKDOWN[by].filter]: group.name })}>
                      {names[group.name] ?? group.name}
                    </button>
                  </th>
                  <td className="wide">
                    <span className="meter" title={`${group.rescued} of ${group.contacted} rescued`}>
                      <i style={{ width: `${(group.rescued / group.contacted) * 100}%` }} />
                    </span>
                    {share(group.rescued, group.contacted)}
                  </td>
                  <td>{count(group.contacted)}</td>
                  <td>{count(group.replied)}</td>
                  <td>{count(group.resolved)}</td>
                  <td>{count(group.returned ?? 0)}</td>
                  <td>{count(group.needs_human)}</td>
                  <td>{count(group.opted_out)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="hint">
        TMS updates: {count(writes.confirmed)} saved, {count(writes.retried)} needed a retry, {count(writes.pending)} waiting. AI model: {count(model.calls)} {model.calls === 1 ? 'call' : 'calls'} at list price.
      </p>
    </section>
  )
}

const ResultsBones = () => (
  <section className="results" aria-busy aria-label="Loading results">
    <header>
      <h1>Results</h1>
    </header>
    <div className="tiles">
      {[0, 1, 2, 3, 4].map((tile) => (
        <div key={tile}>
          <Bones widths={['70%', '45%', '85%']} />
        </div>
      ))}
    </div>
    <div className="pair">
      {[0, 1].map((side) => (
        <section key={side}>
          <Bones widths={['55%', '100%', '80%', '60%', '40%']} />
        </section>
      ))}
    </div>
  </section>
)

function duration(minutes: number) {
  if (minutes < 1) return `${Math.round(minutes * 60)} s`
  if (minutes < 90) return `${Math.round(minutes)} min`
  return `${(minutes / 60).toFixed(1)} h`
}

function Tile({ name, value, note, target, met }: { name: string; value: string; note?: string; target?: string; met?: boolean | null }) {
  return (
    <div>
      <h2>{name}</h2>
      <strong>{value}</strong>
      {target && (
        <small className={met === null ? '' : met ? 'met' : 'missed'}>
          {met !== null && <Icon name={met ? 'check' : 'cross'} size={13} />} {target}
          {met !== null && (met ? ', met' : ', not met')}
        </small>
      )}
      {note && <small>{note}</small>}
    </div>
  )
}
