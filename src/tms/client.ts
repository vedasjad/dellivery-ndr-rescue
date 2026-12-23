import { sleep } from '../clock'
import type { NdrEvent, TmsShipment, WriteAction } from '../types'
import { LimiterTimeout, type Priority, RateLimiter } from './limiter'

export class TmsRejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export class TmsUnavailable extends Error {}

export interface TmsOptions {
  baseUrl: string
  apiKey: string
  limiter?: RateLimiter
  timeoutMs?: number
  maxAttempts?: number
  backoffMs?: number
  deadlineMs?: number
  backgroundDeadlineMs?: number
  onRetry?: (info: { path: string; attempt: number; reason: string }) => void
}

interface RequestOptions {
  body?: unknown
  idempotencyKey?: string
  priority?: Priority
}

export interface NdrPage {
  data: NdrEvent[]
  page: number
  total: number
  next_page: number | null
}

export const PAGE_SIZE = 50

export class TmsClient {
  private readonly limiter: RateLimiter
  private readonly options: Required<Omit<TmsOptions, 'limiter' | 'onRetry'>> & Pick<TmsOptions, 'onRetry'>

  constructor(options: TmsOptions) {
    this.limiter = options.limiter ?? new RateLimiter()
    this.options = {
      timeoutMs: 6_000,
      maxAttempts: 8,
      backoffMs: 250,
      deadlineMs: 45_000,
      backgroundDeadlineMs: 10 * 60_000,
      ...options,
    }
  }

  listOpenNdrs(page: number, priority: Priority = 'low') {
    return this.request<NdrPage>('GET', `/v1/ndr?status=open&page=${page}&per_page=${PAGE_SIZE}`, { priority })
  }

  async getNdr(awb: string): Promise<NdrEvent | null> {
    const page = await this.request<NdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`, { priority: 'high' })
    return page.data.find((event) => event.awb === awb) ?? null
  }

  getShipment(awb: string, priority: Priority = 'high') {
    return this.request<TmsShipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`, { priority })
  }

  getPincode(pincode: string) {
    return this.request<{ pincode: string; valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${pincode}`, {
      priority: 'high',
    })
  }

  createSandboxNdr(body: { reason_code: string; language?: string; customer_name?: string }) {
    return this.request<NdrEvent>('POST', '/v1/sandbox/ndr', { body, priority: 'high' })
  }

  registerWebhook(url: string) {
    return this.request<{ url: string }>('POST', '/v1/webhooks', { body: { url }, priority: 'low' })
  }

  write(awb: string, action: WriteAction, payload: Record<string, unknown>, idempotencyKey: string) {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, {
      body: payload,
      idempotencyKey,
      priority: 'high',
    })
  }

  private async request<T>(method: 'GET' | 'POST', path: string, options: RequestOptions): Promise<T> {
    const { baseUrl, apiKey, timeoutMs, maxAttempts, backoffMs, deadlineMs, backgroundDeadlineMs, onRetry } = this.options
    const deadline = Date.now() + (options.priority === 'low' ? backgroundDeadlineMs : deadlineMs)
    const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` }
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey

    let failures = 0
    let reason = ''
    while (true) {
      try {
        await this.limiter.acquire(options.priority ?? 'high', deadline)
      } catch (error) {
        if (error instanceof LimiterTimeout) throw new TmsUnavailable(`${method} ${path}: ${error.message}`)
        throw error
      }

      try {
        const response = await fetch(baseUrl + path, {
          method,
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (response.status === 429) {
          const seconds = Number(response.headers.get('retry-after'))
          this.limiter.pause((Number.isFinite(seconds) && seconds > 0 ? seconds : 5) * 1000)
          onRetry?.({ path, attempt: failures, reason: 'rate limited' })
          await response.body?.cancel()
          continue
        }
        const text = await response.text()
        if (response.status < 500) {
          const body = JSON.parse(text)
          if (response.ok) return body as T
          throw new TmsRejected(response.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? 'rejected')
        }
        reason = `HTTP ${response.status}`
      } catch (error) {
        if (error instanceof TmsRejected) throw error
        reason = error instanceof Error ? error.name : 'network error'
      }

      failures += 1
      const wait = Math.random() * Math.min(4_000, backoffMs * 2 ** failures)
      if (failures >= maxAttempts || Date.now() + wait > deadline) {
        throw new TmsUnavailable(`${method} ${path} failed after ${failures} attempts (${reason})`)
      }
      onRetry?.({ path, attempt: failures, reason })
      await sleep(wait)
    }
  }
}
