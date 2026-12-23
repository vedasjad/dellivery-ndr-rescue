import type { Db } from '../db'

export interface CallWindow {
  recent(since: number): number[]
  add(at: number): void
  blockedUntil(): number
  block(until: number): void
  atomically<T>(work: () => T): T
}

export class MemoryWindow implements CallWindow {
  private calls: number[] = []
  private blocked = 0

  recent(since: number) {
    this.calls = this.calls.filter((at) => at > since)
    return this.calls
  }

  add(at: number) {
    this.calls.push(at)
  }

  blockedUntil() {
    return this.blocked
  }

  block(until: number) {
    this.blocked = Math.max(this.blocked, until)
  }

  atomically<T>(work: () => T) {
    return work()
  }
}

export class SharedWindow implements CallWindow {
  constructor(
    private readonly db: Db,
    private readonly accountId: string,
  ) {}

  recent(since: number) {
    const rows = this.db.prepare('SELECT at FROM tms_calls WHERE account_id = ? AND at > ? ORDER BY at').all(this.accountId, since) as { at: number }[]
    return rows.map((row) => row.at)
  }

  add(at: number) {
    this.db.prepare('DELETE FROM tms_calls WHERE account_id = ? AND at < ?').run(this.accountId, at - 5 * 60_000)
    this.db.prepare('INSERT INTO tms_calls (account_id, at) VALUES (?, ?)').run(this.accountId, at)
  }

  blockedUntil() {
    const row = this.db.prepare('SELECT blocked_until FROM accounts WHERE id = ?').get(this.accountId) as { blocked_until: number | null } | undefined
    return row?.blocked_until ?? 0
  }

  block(until: number) {
    this.db.prepare('UPDATE accounts SET blocked_until = MAX(COALESCE(blocked_until, 0), ?) WHERE id = ?').run(until, this.accountId)
  }

  atomically<T>(work: () => T): T {
    return this.db.inTransaction ? work() : this.db.transaction(work).immediate()
  }
}
