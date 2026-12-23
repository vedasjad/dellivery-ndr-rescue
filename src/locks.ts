import { randomUUID } from 'node:crypto'
import { sleep } from './clock'
import type { Db } from './db'

const LEASE_MS = 15_000
const RENEW_MS = 5_000

export class Locks {
  private readonly owner = randomUUID()
  private readonly queues = new Map<string, Promise<void>>()
  private readonly heartbeat: NodeJS.Timeout

  constructor(private readonly db: Db) {
    this.heartbeat = setInterval(() => this.renew(), RENEW_MS)
    this.heartbeat.unref()
  }

  async run<T>(key: string, work: () => Promise<T> | T): Promise<T> {
    const before = this.queues.get(key) ?? Promise.resolve()
    const run = before.then(async () => {
      for (let wait = 10; !this.take(key); wait = Math.min(100, wait * 2)) await sleep(wait)
      try {
        return await work()
      } finally {
        this.release(key)
      }
    })
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(key, settled)
    try {
      return await run
    } finally {
      if (this.queues.get(key) === settled) this.queues.delete(key)
    }
  }

  take(key: string): boolean {
    const now = Date.now()
    const { changes } = this.db
      .prepare(
        `INSERT INTO locks (key, owner, expires_at) VALUES (@key, @owner, @until)
         ON CONFLICT(key) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at WHERE locks.owner = @owner OR locks.expires_at <= @now`,
      )
      .run({ key, owner: this.owner, until: now + LEASE_MS, now })
    return changes > 0
  }

  isBusy(key: string): boolean {
    return this.queues.has(key) || this.db.prepare('SELECT 1 FROM locks WHERE key = ? AND expires_at > ?').get(key, Date.now()) !== undefined
  }

  async idle() {
    while (this.queues.size > 0) await Promise.all(this.queues.values())
  }

  close() {
    clearInterval(this.heartbeat)
    if (this.db.open) this.db.prepare('DELETE FROM locks WHERE owner = ?').run(this.owner)
  }

  private release(key: string) {
    if (this.db.open) this.db.prepare('DELETE FROM locks WHERE key = ? AND owner = ?').run(key, this.owner)
  }

  private renew() {
    if (this.db.open) this.db.prepare('UPDATE locks SET expires_at = ? WHERE owner = ?').run(Date.now() + LEASE_MS, this.owner)
  }
}
