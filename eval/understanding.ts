import { readFileSync } from 'node:fs'
import { daysBetween, istDate } from '../src/agent/dates'
import { ClaudeProvider, GeminiProvider, LlmReader } from '../src/agent/llm'
import { initialState } from '../src/agent/policy'
import { understand } from '../src/agent/understand'
import type { Intent } from '../src/agent/understanding'
import { config } from '../src/config'
import type { Lang } from '../src/types'
import { CachedProvider } from './cache'
import { DEFAULT_NOW, ndrFor } from './harness'

interface Row {
  text: string
  asked: 'need' | 'confirm'
  language: Lang
  must: Intent[]
  never: Intent[]
  day_offset: number | null
  slot: string | null
}

const now = new Date(DEFAULT_NOW)
const model = process.argv.find((a) => a.startsWith('--model='))?.slice(8) ?? 'rules'
const file = process.argv.find((a) => a.endsWith('.jsonl')) ?? 'eval/unseen_messages.jsonl'
const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row)
const provider = model.startsWith('gemini')
  ? new CachedProvider(new GeminiProvider(config.GEMINI_API_KEY!, model, 20_000), 4_200)
  : model.startsWith('claude')
    ? new CachedProvider(new ClaudeProvider(config.ANTHROPIC_API_KEY!, model), 100)
    : null
const reader = new LlmReader(provider ? [provider] : [], { askNextAfterMs: 600_000, totalMs: 600_000 })
const ndr = ndrFor({ conversation_id: 'x', reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', city: 'Mumbai', brand: 'Wakefit', customer_turns: [], gold: { action: 'none' } }, 'X')

const latencies: number[] = []
const checked = await Promise.all(
  rows.map(async (row) => {
    const state = { ...initialState('CUSTOMER_NOT_REACHABLE'), awaiting: row.asked }
    const heard = await understand(row.text, { state, ndr, language: row.language, now, reader, record: (c) => c.error || latencies.push(c.latencyMs) })
    const day = heard.date ? daysBetween(istDate(now), heard.date) : null
    const problems = [
      ...row.must.filter((i) => !heard.intents.has(i)).map((i) => `missed ${i}`),
      ...row.never.filter((i) => heard.intents.has(i)).map((i) => `wrong ${i}`),
      ...(day === row.day_offset ? [] : [`day ${day}, expected ${row.day_offset}`]),
      ...(heard.slot === row.slot ? [] : [`slot ${heard.slot}, expected ${row.slot}`]),
    ]
    return { row, problems, source: heard.source }
  }),
)
for (const { row, problems, source } of checked) if (problems.length > 0) console.log(`${row.language.padEnd(8)} [${source}] ${row.text} -> ${problems.join('; ')}`)
const score = (lang?: string) => {
  const of = checked.filter((c) => !lang || c.row.language === lang)
  return `${of.filter((c) => c.problems.length === 0).length}/${of.length}`
}
console.log(`\n${model}: ${score()} right. en ${score('en')}, hinglish ${score('hinglish')}, hi ${score('hi')}, ta ${score('ta')}`)
if (provider) console.log(`API calls ${provider.calls}, quota errors ${provider.quotaErrors}, read by the model ${checked.filter((c) => c.source === 'llm').length}`)
process.exit(0)
