import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { ClaudeProvider, GeminiProvider, LlmReader, type LlmProvider } from './agent/llm'
import { buildApp } from './app'
import { systemClock } from './clock'
import { config, geminiModels } from './config'
import { type Db, openDb } from './db'
import { log } from './log'
import { Poller } from './poller'
import { Service } from './service'
import { SimulatedCustomers } from './simulator'
import { GeminiListener } from './voice/listener'

const providers: LlmProvider[] = config.LLM_PROVIDERS.split(',').flatMap((name): LlmProvider[] => {
  if (name.trim() === 'gemini' && config.GEMINI_API_KEY) return geminiModels.map((model) => new GeminiProvider(config.GEMINI_API_KEY!, model))
  if (name.trim() === 'claude' && config.ANTHROPIC_API_KEY) return [new ClaudeProvider(config.ANTHROPIC_API_KEY, config.CLAUDE_MODEL)]
  return []
})

mkdirSync(dirname(config.DB_PATH), { recursive: true })
const db = openDb(config.DB_PATH)
const service = new Service({
  db,
  clock: systemClock,
  reader: new LlmReader(providers),
  tmsBaseUrl: config.TMS_BASE_URL,
  reminderAfterMs: config.REMINDER_AFTER_MINUTES * 60_000,
  handOffAfterMs: config.HANDOFF_AFTER_MINUTES * 60_000,
  inrPerUsd: config.INR_PER_USD,
  quietHours: { from: config.QUIET_FROM_HOUR, until: config.QUIET_UNTIL_HOUR },
  secret: config.COOKIE_SECRET,
})
if (!config.COOKIE_SECRET) log('tms_keys_not_encrypted', { reason: 'COOKIE_SECRET is not set' })

const liveAccountId = config.POLL_TMS ? await service.locks.run('live_account', () => liveAccount(db)) : null
const poller = liveAccountId
  ? new Poller({ service, db, clock: systemClock, accountId: liveAccountId, simulated: config.SIMULATE_CUSTOMERS })
  : null
const customers = config.SIMULATE_CUSTOMERS ? new SimulatedCustomers(db, service) : null

const users = new Map(
  config.CONSOLE_USERS.split(',')
    .map((pair) => pair.trim().split(':') as [string, string])
    .filter(([user, password]) => user && password),
)
const app = buildApp({
  service,
  db,
  evalHooks: config.EVAL_HOOKS,
  liveAccountId,
  users,
  cookieSecret: config.COOKIE_SECRET,
  status: () => ({ polling: poller !== null, lastSyncAt: poller?.lastSyncAt ?? null, firstRead: poller?.firstRead ?? null, syncFailing: poller?.failing ?? false, quietUntil: service.isQuiet() ? config.QUIET_UNTIL_HOUR : null, simulated: config.SIMULATE_CUSTOMERS, models: providers.map((p) => p.model) }),
  listener: config.GEMINI_API_KEY && config.SPEECH_MODEL ? new GeminiListener(config.GEMINI_API_KEY, config.SPEECH_MODEL) : null,
  inrPerUsd: config.INR_PER_USD,
  onWebhook: () => void run('webhook_sync', async () => void (await poller?.sync())),
})

every(15_000, 'follow_up', () => service.tick())
if (customers) every(5_000, 'simulated_customers', () => customers.tick(systemClock.now()))
if (poller && liveAccountId) {
  void run('first_sync', async () => void (await poller.sync()))
  every(config.POLL_EVERY_SECONDS * 1000, 'poll', async () => void (await poller.sync()))
  every(60_000 / config.CONTACTS_PER_MINUTE, 'contact', async () => void (await poller.contactNext()))
  if (config.PUBLIC_URL) void run('register_webhook', async () => void (await service.client(liveAccountId).registerWebhook(`${config.PUBLIC_URL}/api/webhooks/tms`)))
}

await app.listen({ port: config.PORT, host: '0.0.0.0' })
log('listening', { port: config.PORT, models: providers.map((p) => p.model), evalHooks: config.EVAL_HOOKS, polling: poller !== null })

let closing = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, async () => {
    if (closing) return
    closing = true
    log('stopping', { signal })
    await app.close()
    await Promise.race([service.locks.idle(), new Promise((resolve) => setTimeout(resolve, 20_000))])
    service.locks.close()
    db.close()
    process.exit(0)
  })
}

async function liveAccount(db: Db): Promise<string> {
  if (config.TMS_API_KEY) return service.account(config.TMS_API_KEY, 'live')
  const saved = db.prepare(`SELECT id FROM accounts WHERE kind = 'live' ORDER BY created_at`).all() as { id: string }[]
  const usable = saved.find(({ id }) => service.canUse(id))
  if (usable) return usable.id
  if (saved.length > 0) log('tms_key_unreadable', { reason: 'COOKIE_SECRET changed. Starting with a new sandbox account' })
  const response = await fetch(`${config.TMS_BASE_URL}/v1/sandbox/tenants`, { method: 'POST' })
  if (!response.ok) throw new Error(`Could not create a TMS sandbox account: HTTP ${response.status}`)
  const { api_key } = (await response.json()) as { api_key: string }
  log('sandbox_account_created')
  return service.account(api_key, 'live')
}

async function run(name: string, work: () => Promise<void>) {
  try {
    await work()
  } catch (error) {
    log('job_failed', { job: name, error })
  }
}

function every(ms: number, name: string, work: () => Promise<void>) {
  let busy = false
  setInterval(async () => {
    if (busy || !service.locks.take('jobs')) return
    busy = true
    await run(name, work)
    busy = false
  }, ms)
}
