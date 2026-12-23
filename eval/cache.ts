import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { sleep } from '../src/clock'
import { type Completion, type LlmProvider, LlmQuotaError } from '../src/agent/llm'

export class CachedProvider implements LlmProvider {
  private nextAt = 0
  calls = 0
  quotaErrors = 0
  constructor(
    private readonly inner: LlmProvider,
    private readonly gapMs: number,
    private readonly dir = 'eval/.cache',
  ) {
    mkdirSync(dir, { recursive: true })
  }

  get model() {
    return this.inner.model
  }

  async complete(system: string, user: string): Promise<Completion> {
    const file = `${this.dir}/${createHash('sha256').update(JSON.stringify([this.model, system, user])).digest('hex').slice(0, 24)}.json`
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
    for (let attempt = 1; ; attempt++) {
      const at = Math.max(Date.now(), this.nextAt)
      this.nextAt = at + this.gapMs
      await sleep(at - Date.now())
      try {
        this.calls += 1
        const done = await this.inner.complete(system, user)
        writeFileSync(file, JSON.stringify(done))
        return done
      } catch (error) {
        if (attempt >= 6) throw error
        if (error instanceof LlmQuotaError) {
          this.quotaErrors += 1
          this.nextAt = Date.now() + 20_000
        }
      }
    }
  }
}
