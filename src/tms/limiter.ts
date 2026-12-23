export type Priority = 'high' | 'low'

interface Waiter {
  priority: Priority
  deadline: number
  resolve: () => void
  reject: (error: Error) => void
}

export class LimiterTimeout extends Error {}

export class RateLimiter {
  private hits: number[] = []
  private blockedUntil = 0
  private queue: Waiter[] = []
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly limit = 28,
    private readonly windowMs = 60_000,
    private readonly reservedForHigh = 10,
  ) {}

  acquire(priority: Priority, deadline = Number.POSITIVE_INFINITY): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiter = { priority, deadline, resolve, reject }
      if (priority === 'high') {
        const firstLow = this.queue.findIndex((w) => w.priority === 'low')
        if (firstLow === -1) this.queue.push(waiter)
        else this.queue.splice(firstLow, 0, waiter)
      } else {
        this.queue.push(waiter)
      }
      this.drain()
    })
  }

  pause(ms: number) {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms)
    this.drain()
  }

  private waitFor(priority: Priority, now: number): number {
    if (now < this.blockedUntil) return this.blockedUntil - now
    this.hits = this.hits.filter((at) => now - at < this.windowMs)
    const cap = priority === 'high' ? this.limit : Math.max(1, this.limit - this.reservedForHigh)
    if (this.hits.length < cap) return 0
    const freesUp = this.hits[this.hits.length - cap]!
    return freesUp + this.windowMs - now
  }

  private drain() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const now = Date.now()
    this.queue = this.queue.filter((w) => {
      if (w.deadline > now) return true
      w.reject(new LimiterTimeout('rate limit wait exceeded the deadline'))
      return false
    })
    while (this.queue.length > 0) {
      const wait = this.waitFor(this.queue[0]!.priority, now)
      if (wait > 0) {
        const soonestDeadline = Math.min(...this.queue.map((w) => w.deadline)) - now
        this.timer = setTimeout(() => this.drain(), Math.max(5, Math.min(wait, soonestDeadline) + 1))
        this.timer.unref?.()
        return
      }
      this.hits.push(now)
      this.queue.shift()!.resolve()
    }
  }
}
