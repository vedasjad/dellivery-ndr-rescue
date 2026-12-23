import { readFileSync, writeFileSync } from 'node:fs'
import { ClaudeProvider, GeminiProvider, LlmReader } from '../src/agent/llm'
import { config } from '../src/config'
import { CachedProvider } from './cache'
import { type Result, runScenario, type Scenario, seeded } from './harness'

process.env.LOG_LEVEL = 'silent'
const args = process.argv.slice(2)
const file = args.find((a) => a.endsWith('.jsonl')) ?? 'eval/sample_conversations.jsonl'
const model = args.find((a) => a.startsWith('--model='))?.slice(8) ?? 'rules'
const show = args.includes('--show')
const faultRate = args.includes('--no-faults') ? 0 : 0.15

const cached = model.startsWith('gemini')
  ? new CachedProvider(new GeminiProvider(config.GEMINI_API_KEY!, model, 20_000), 4_200)
  : model.startsWith('claude')
    ? new CachedProvider(new ClaudeProvider(config.ANTHROPIC_API_KEY!, model), 100)
    : null
const reader = new LlmReader(cached ? [cached] : [], { askNextAfterMs: 600_000, totalMs: 600_000 })
const scenarios = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Scenario)
const results: Result[] = []
const queue = scenarios.map((scenario, index) => ({ scenario, index }))
const started = Date.now()
await Promise.all(
  Array.from({ length: 12 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const faults = { serverError: faultRate, lostResponse: faultRate, droppedConnection: faultRate / 3 }
      results.push(await runScenario(job.scenario, reader, faults, seeded(job.index + 1)))
    }
  }),
)

const tally = (key: 'action' | 'language') => {
  const names = [...new Set(results.map((r) => r[key]))].sort()
  return Object.fromEntries(
    names.map((name) => {
      const rows = results.filter((r) => r[key] === name)
      return [name, `${rows.filter((r) => r.passed).length}/${rows.length}`]
    }),
  )
}
const passed = results.filter((r) => r.passed).length
for (const failure of results.filter((r) => !r.passed).sort((a, b) => a.id.localeCompare(b.id))) {
  console.log(`\nFAIL ${failure.id} (${failure.action}, ${failure.language}): ${failure.problems.join('; ')}`)
  if (show) console.log(failure.transcript.map((line) => `   ${line.replaceAll('\n', '\n      ')}`).join('\n'))
}
console.log(`\n${file} with ${model}: ${passed}/${results.length} passed in ${((Date.now() - started) / 1000).toFixed(1)}s, TMS fault rate ${faultRate}`)
const cost = results.reduce((sum, r) => sum + r.costInr, 0)
const fixed = results.filter((r) => r.fixed).length
if (cached) console.log(`AI cost ₹${cost.toFixed(3)} in total, ₹${(cost / Math.max(1, fixed)).toFixed(4)} for each of the ${fixed} shipments fixed`)
if (cached) console.log(`${results.reduce((n, r) => n + r.llmCalls, 0)} model reads, ${cached.calls} of them new API calls`)
console.log('by outcome ', tally('action'))
console.log('by language', tally('language'))
writeFileSync(`eval/report-${model}.json`, JSON.stringify({ file, model, passed, total: results.length, results }, null, 1))
process.exit(passed === results.length || cached ? 0 : 1)
