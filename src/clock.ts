export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }

export class FixedClock implements Clock {
  constructor(private at: Date) {}
  now() {
    return new Date(this.at)
  }
  set(at: Date) {
    this.at = at
  }
  advance(ms: number) {
    this.at = new Date(this.at.getTime() + ms)
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
