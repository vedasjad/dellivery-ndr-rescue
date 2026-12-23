import { useState } from 'react'
import { usePolled } from './api'
import { LANGUAGE, REASON } from './labels'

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
}
interface MetricsData {
  total: Omit<Group, 'name'>
  medianMinutes: number | null
  byReason: Group[]
  byLanguage: Group[]
  byBrand: Group[]
  model: { calls: number; cost: number }
  writes: { confirmed: number; pending: number; retried: number }
}

const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–')
const count = (n: number) => n.toLocaleString('en-IN')

export function Metrics() {
  const [source, setSource] = useState<'ops' | 'eval'>('ops')
  const [by, setBy] = useState<'byReason' | 'byLanguage' | 'byBrand'>('byReason')
  const { data, error } = usePolled<MetricsData>(`/api/console/metrics?source=${source}`, 10_000)
  if (!data) return <section className="metrics">{error?.message ?? 'Loading…'}</section>
  const { total, medianMinutes, model, writes } = data
  const names = by === 'byReason' ? REASON : by === 'byLanguage' ? LANGUAGE : {}

  return (
    <section className="metrics">
      <div className="filters">
        <select aria-label="Conversations" value={source} onChange={(event) => setSource(event.target.value as 'ops' | 'eval')}>
          <option value="ops">Customers and demo chats</option>
          <option value="eval">Test hook chats</option>
        </select>
        {total.simulated > 0 && (
          <p>
            {count(total.simulated)} of {count(total.contacted)} customers here are simulated from the sample data. These numbers show that the system works, not how real
            customers behave.
          </p>
        )}
      </div>
      <div className="hero">
        <div>
          <strong>{share(total.rescued, total.contacted)}</strong>
          <span>rescued</span>
          <small>
            {count(total.rescued)} of {count(total.contacted)} failed deliveries now have a new delivery booked
          </small>
        </div>
        <dl>
          <Tile name="Contacted" value={count(total.contacted)} note={`${share(total.in_time, total.contacted)} within 30 min of the failure, ${share(total.replied, total.contacted)} replied`} />
          <Tile name="Resolved" value={share(total.resolved, total.contacted)} note="any outcome saved in the TMS" />
          <Tile name="Median time to resolve" value={medianMinutes === null ? '–' : duration(medianMinutes)} note="from first message" />
          <Tile name="Needs a person" value={count(total.needs_human)} note={`${count(total.opted_out)} opted out`} />
          <Tile
            name="AI cost per rescue"
            value={total.rescued > 0 ? `₹${(model.cost / total.rescued).toFixed(3)}` : '–'}
            note={`${count(model.calls)} model ${model.calls === 1 ? 'call' : 'calls'} at list price`}
          />
          <Tile name="TMS updates" value={count(writes.confirmed)} note={`${count(writes.retried)} needed a retry, ${count(writes.pending)} waiting`} />
        </dl>
      </div>
      <div className="tabs" role="group" aria-label="Break down by">
        {(['byReason', 'byLanguage', 'byBrand'] as const).map((key) => (
          <button key={key} className={by === key ? 'on' : ''} onClick={() => setBy(key)}>
            {{ byReason: 'By failure reason', byLanguage: 'By language', byBrand: 'By brand' }[key]}
          </button>
        ))}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{{ byReason: 'Reason', byLanguage: 'Language', byBrand: 'Brand' }[by]}</th>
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
                <th scope="row">{names[group.name] ?? group.name}</th>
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
  )
}

function duration(minutes: number) {
  if (minutes < 1) return `${Math.round(minutes * 60)} s`
  if (minutes < 90) return `${Math.round(minutes)} min`
  return `${(minutes / 60).toFixed(1)} h`
}

function Tile({ name, value, note }: { name: string; value: string; note: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
      <small>{note}</small>
    </div>
  )
}
