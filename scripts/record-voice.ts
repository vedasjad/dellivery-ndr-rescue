import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from '../src/config'
import { type Recordings, script, VOICE_DIR, VOICE_LANGS, type VoiceLang } from '../src/voice/script'
import { mark, version, VOICES } from '../src/voice/voices'

const arg = (name: string, fallback: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const LANGS = arg('langs', VOICE_LANGS.join(',')).split(',') as VoiceLang[]
const MODEL = arg('model', 'gemini-3.8-flash-tts')
const PER_REQUEST = Number(arg('lines', '32'))
const MAX_REQUESTS = Number(arg('requests', '9'))
const AGAIN = process.argv.includes('--again')
const WORST_MATCH = 0.34
const LOOK_AT = 0.12
const FACTS: Record<VoiceLang, RegExp> = {
  en: /\d+|(?:sun|mon|tues|wednes|thurs|fri|satur)day|morning|afternoon|evening/g,
  hi: /\d+|(?:रवि|सोम|मंगल|बुध|गुरु|शुक्र|शनि)वार|सुबह|दोपहर|शाम/g,
  ta: /\d+|ஞாயிற்று|திங்க|செவ்வா|புதன்|வியாழ|வெள்ளி|சனிக்|காலை|மத்?திய|மாலை/g,
}
const LONGEST_PAUSE = 0.4
const HEADER = 44
const GAP = 0.9
const BREATH = 15
const NEW_BREATH = 0.2
const LATE_START = 0.22
const API = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const OUT = fileURLToPath(VOICE_DIR)
const TAKES = fileURLToPath(new URL('../data/voice-takes/', import.meta.url))
const BYTES_PER_SECOND = 48_000

interface Clip {
  id: string
  lang: VoiceLang
  text: string
}
type Json = Record<string, any>
interface Heard {
  wrong: number
  words: string
}

const readJson = <T>(path: string, otherwise: T): T => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : otherwise)
const index = readJson<Recordings>(join(OUT, 'index.json'), {})
if (AGAIN) for (const line of Object.values(index)) for (const lang of LANGS) delete (line as Partial<typeof line>)[lang]
const missing = (lang: VoiceLang) =>
  [...script()]
    .map(([id, line]): Clip => ({ id, lang, text: line[lang] }))
    .filter(({ id, text }) => index[id]?.[lang]?.split('-')[0] !== mark(text, lang) || !existsSync(join(OUT, lang, `${id}.mp3`)))
    .sort((a, b) => (mark(a.id, lang) < mark(b.id, lang) ? -1 : 1))

mkdirSync(TAKES, { recursive: true })
let requests = MAX_REQUESTS
await Promise.all(LANGS.map(async (lang) => {
  console.log(`${lang}: ${missing(lang).length} lines to record`)
  const saved = readdirSync(TAKES).filter((name) => name.startsWith(`${lang}-`) && name.endsWith('.lines.json')).map((name) => join(TAKES, name.replace('.lines.json', '')))
  await keepBest(lang, saved)
  const rest = missing(lang)
  const takes: string[] = []
  for (let i = 0; i < rest.length && requests > 0; i += PER_REQUEST) {
    requests -= 1
    await take(rest.slice(i, i + PER_REQUEST), lang).then((path) => takes.push(path), (error: Error) => console.log(`${lang}: not recorded: ${error.message.slice(0, 200)}`))
  }
  await keepBest(lang, takes)
  const left = missing(lang)
  console.log(left.length ? `${lang}: ${left.length} still missing: ${left.map((clip) => clip.id).join(', ')}` : `${lang}: every line is recorded`)
}))

interface Candidate extends Heard {
  clip: Clip
  speed: number
  bad: boolean
  sound: Buffer
  gain: string
}

async function keepBest(lang: VoiceLang, takes: string[]) {
  const wanted = new Map(missing(lang).map((clip) => [clip.id, clip]))
  const best = new Map<string, Candidate>()
  for (const found of (await Promise.all(takes.map(candidates))).flat()) {
    const now = best.get(found.clip.id)
    if (wanted.get(found.clip.id)?.text === found.clip.text && (!now || Number(found.bad) - Number(now.bad) < 0 || (found.bad === now.bad && found.wrong < now.wrong))) best.set(found.clip.id, found)
  }
  mkdirSync(join(OUT, lang), { recursive: true })
  for (const { clip, wrong, words, speed, bad, sound, gain } of best.values()) {
    if (bad || wrong > LOOK_AT) console.log(`  ${bad ? 'DROPPED' : 'look at'} ${lang} ${clip.id}: ${Math.round(wrong * 100)}% differs, ${speed.toFixed(1)}x the usual length\n    said  ${plain(clip.text)}\n    heard ${words}`)
    if (bad) continue
    const length = seconds(sound)
    const file = join(OUT, lang, `${clip.id}.mp3`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', '-', '-af', `volume=${gain}dB,afade=t=in:d=0.02,afade=t=out:st=${(length - 0.05).toFixed(3)}:d=0.05`, '-c:a', 'libmp3lame', '-b:a', '40k', file], { input: sound })
    ;(index[clip.id] ??= {} as Record<VoiceLang, string>)[lang] = version(clip.text, lang, readFileSync(file))
  }
  const sorted = Object.entries(index).sort().map(([id, line]) => [id, Object.fromEntries(VOICE_LANGS.flatMap((name) => (line[name] ? [[name, line[name]]] : [])))])
  writeFileSync(join(OUT, 'index.json'), `${JSON.stringify(Object.fromEntries(sorted), null, 1)}\n`)
}

async function candidates(path: string): Promise<Candidate[]> {
  const clips = readJson<Clip[]>(`${path}.lines.json`, [])
  const { lang } = clips[0]!
  const file = readFileSync(`${path}.wav`)
  const sound = file.subarray(HEADER, HEADER + file.readUInt32LE(HEADER - 4))
  const pieces = cut(clips.map((clip) => plain(clip.text)), await hear(sound, lang, [`${lang}-IN`, 'en-IN']), speech(`${path}.wav`, sound))
  const joined = pieces.map((chunks) => assemble(sound, chunks))
  const verdicts = clips.map((clip, i) => join(TAKES, `checked-${createHash('sha256').update(clip.text).update(joined[i]!).digest('hex').slice(0, 16)}.json`))
  const heard = verdicts.map((path, i) => readJson<Heard>(path, { wrong: joined[i]!.length ? 9 : 1, words: '(never said)' }))
  for (const perCheck of [39, 5]) {
    const unsure = clips.map((_, i) => (i * 17) % clips.length).filter((i) => joined[i]!.length > 0 && !existsSync(verdicts[i]!) && heard[i]!.wrong > LOOK_AT)
    const results = await listen(clips, joined, unsure, perCheck)
    for (const i of unsure) if (results[i]!.wrong < heard[i]!.wrong) heard[i] = results[i]!
  }
  verdicts.forEach((path, i) => joined[i]!.length > 0 && writeFileSync(path, JSON.stringify(heard[i])))
  const pace = median(clips.map((clip, i) => spoken(pieces[i]!) / beats(clip.text)).filter(Boolean))
  const gain = level(`${path}.wav`)
  return clips.map((clip, i) => {
    const usual = beats(clip.text) * pace
    const speed = spoken(pieces[i]!) / usual
    const { wrong } = heard[i]!
    const bad = wrong > WORST_MATCH || (wrong > 0.2 && speed > 1.25) || ((speed > 2 || speed < 0.5) && Math.abs(speed - 1) * usual > 0.7)
    return { ...heard[i]!, clip, speed, bad, sound: joined[i]!, gain }
  })
}

function assemble(sound: Buffer, chunks: Span[]): Buffer {
  const slice = (from: number, to: number) => sound.subarray(Math.max(0, Math.round(from * 24_000)) * 2, Math.round(to * 24_000) * 2)
  return Buffer.concat(chunks.map((chunk, i) => {
    const [before, after] = [chunks[i - 1], chunks[i + 1]]
    const lead = before ? Math.min(chunk.from - before.to, LONGEST_PAUSE) / 2 : 0.05
    const tail = after ? Math.min(after.from - chunk.to, LONGEST_PAUSE) / 2 : 0.09
    return slice(chunk.from - lead, chunk.to + tail)
  }))
}

async function take(clips: Clip[], lang: VoiceLang): Promise<string> {
  const text = clips.map((clip) => clip.text).join('\n\n<long pause>\n\n')
  const path = join(TAKES, `${lang}-${createHash('sha256').update(`${MODEL}|${VOICES[lang]}|${text}`).digest('hex').slice(0, 12)}`)
  const body = await ask({
    model: MODEL,
    store: false,
    input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice: VOICES[lang] }] },
  })
  writeFileSync(`${path}.wav`, Buffer.from(parts(body).find((part) => part.data)!.data, 'base64'))
  writeFileSync(`${path}.lines.json`, JSON.stringify(clips))
  return path
}

async function listen(clips: Clip[], sounds: Buffer[], order: number[], perCheck: number): Promise<Heard[]> {
  const heard: Heard[] = []
  await Promise.all(Array.from({ length: Math.ceil(order.length / perCheck) }, async (_, group) => {
    const some = order.slice(group * perCheck, (group + 1) * perCheck)
    const words = await hear(Buffer.concat(some.flatMap((i) => [sounds[i]!, Buffer.alloc(BYTES_PER_SECOND * GAP)])), clips[0]!.lang, perCheck === 39 ? [`${clips[0]!.lang}-IN`, 'en-IN'] : [`${clips[0]!.lang}-IN`])
    let at = 0
    for (const i of some) {
      const [from, to] = [at - GAP / 2, at + seconds(sounds[i]!) + GAP / 2]
      const { text, lang } = clips[i]!
      const said = plain(words.filter((word) => (word.from + word.to) / 2 > from && (word.from + word.to) / 2 <= to).map((word) => word.text).join(' '))
      const same = facts(text, lang) === facts(/\d/.test(text) ? said : said.replace(/\d/g, ''), lang)
      heard[i] = { wrong: Math.max(same ? 0 : 1, align([plain(text)], said).filter((step) => !step.same).length / plain(text).length), words: said }
      at += seconds(sounds[i]!) + GAP
    }
  }))
  return heard
}

async function hear(sound: Buffer, lang: VoiceLang, languages: string[]): Promise<Word[]> {
  const path = join(TAKES, `${lang}-${createHash('sha256').update(sound).update(languages.slice(1).join()).digest('hex').slice(0, 12)}`)
  if (existsSync(`${path}.json`)) return JSON.parse(readFileSync(`${path}.json`, 'utf8')) as Word[]
  const wav = execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', '-', '-f', 'wav', '-'], { input: sound, maxBuffer: 1e9 })
  const body = await ask({
    model: 'gemini-transcribe-1',
    store: false,
    input: [{ type: 'audio', data: wav.toString('base64'), mime_type: 'audio/wav' }],
    generation_config: { transcription_config: { language_codes: languages, mode: { type: 'verbatim', timestamp_granularities: ['word'] } } },
  })
  const words = parts(body)
    .flatMap((part): Json[] => part.annotations ?? [])
    .filter((note) => note.type === 'word_info')
    .map((note): Word => ({ text: note.text, from: parseFloat(note.start_offset ?? '0'), to: parseFloat(note.end_offset) }))
  writeFileSync(`${path}.json`, JSON.stringify(words))
  return words
}

interface Span {
  from: number
  to: number
}
interface Word extends Span {
  text: string
}

function speech(wav: string, sound: Buffer): Span[] {
  const length = seconds(sound)
  const { stderr } = spawnSync('ffmpeg', ['-hide_banner', '-i', wav, '-af', 'silencedetect=noise=-40dB:d=0.1', '-f', 'null', '-'], { encoding: 'utf8' })
  const starts = [...stderr.matchAll(/silence_start: ([\d.-]+)/g)].map((m) => Math.max(0, Number(m[1])))
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]))
  const edges = [0, ...starts.flatMap((from, i) => [from, ends[i] ?? length]), length]
  const chunks = Array.from({ length: edges.length / 2 }, (_, i): Span => ({ from: edges[i * 2]!, to: edges[i * 2 + 1]! })).filter((chunk) => speaking(chunk) > 0.02)
  const loud = chunks.map((chunk) => loudness(sound, chunk))
  const usual = median(loud)
  return chunks.filter((_, i) => loud[i]! > usual - BREATH)
}

function cut(lines: string[], words: Word[], chunks: Span[]): Span[][] {
  const letters = words.flatMap((word, i) => Array.from({ length: plain(word.text).length }, () => i))
  const votes = words.map(() => new Map<number, number>())
  for (const { line, heard, same } of align(lines, words.map((word) => plain(word.text)).join(''))) {
    if (same) votes[letters[heard!]!]!.set(line, (votes[letters[heard!]!]!.get(line) ?? 0) + 1)
  }
  const lineOf = words.map((word, i) => [...votes[i]!].find(([, count]) => count * 2 > plain(word.text).length)?.[0] ?? null)
  const islands = chunks.reduce<Span[][]>((all, chunk) => {
    const near = all.at(-1)
    if (near && chunk.from - near.at(-1)!.to < NEW_BREATH) near.push(chunk)
    else all.push([chunk])
    return all
  }, [])
  const starts = words.map((word) => {
    const next = islands.findIndex((island) => island.at(-1)!.to > word.from + 0.03)
    return next < 0 ? islands.length - 1 : next
  })
  return lines.map((_, line) => {
    const mine = islands.filter((_, i) => lineOf.some((owner, word) => owner === line && starts[word] === i))
    const first = words[lineOf.indexOf(line)]
    const next = words[lineOf.lastIndexOf(line) + 1]
    if (!first) return []
    const [start, ...rest] = mine.flat().filter((chunk) => chunk.to > first.from && (!next || (chunk.from + chunk.to) / 2 < next.from))
    if (!start) return []
    return [first.from - start.from > LATE_START ? { from: first.from, to: start.to } : start, ...rest]
  })
}

function spoken(chunks: Span[]) {
  return chunks.reduce((sum, chunk) => sum + speaking(chunk), 0)
}

function beats(text: string) {
  return (text.match(/\p{L}/gu) ?? []).length + (text.match(/\d+/g) ?? []).reduce((sum, digits) => sum + digits.length * 3, 0)
}

interface Step {
  line: number
  heard: number | null
  same: boolean
}

function align(lines: string[], heard: string): Step[] {
  const said = lines.join('')
  const rows = said.length + 1
  const width = heard.length + 1
  const cost = new Uint16Array(rows * width)
  for (let i = 0; i < rows; i += 1) cost[i * width] = i
  for (let j = 0; j < width; j += 1) cost[j] = j
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < width; j += 1) {
      const same = said[i - 1] === heard[j - 1] ? 0 : 1
      cost[i * width + j] = Math.min(cost[(i - 1) * width + j - 1]! + same, cost[(i - 1) * width + j]! + 1, cost[i * width + j - 1]! + 1)
    }
  }
  const lineOf = lines.flatMap((line, i) => Array.from({ length: line.length }, () => i))
  const steps: Step[] = []
  let [i, j] = [said.length, heard.length]
  while (i > 0 || j > 0) {
    const here = cost[i * width + j]!
    const equal = i > 0 && j > 0 && said[i - 1] === heard[j - 1]
    const paired = i > 0 && j > 0 && here === cost[(i - 1) * width + j - 1]! + (equal ? 0 : 1)
    const missing = !paired && i > 0 && here === cost[(i - 1) * width + j]! + 1
    steps.unshift({ line: lineOf[Math.max(0, i - 1)]!, heard: missing ? null : j - 1, same: equal && paired })
    if (paired || missing) i -= 1
    if (!missing) j -= 1
  }
  return steps
}

function loudness(sound: Buffer, { from, to }: Span) {
  let sum = 0
  const [first, last] = [Math.round(from * 24_000), Math.min(Math.round(to * 24_000), sound.length / 2)]
  for (let i = first; i < last; i += 1) sum += (sound.readInt16LE(i * 2) / 32_768) ** 2
  return 10 * Math.log10(sum / (last - first) + 1e-12)
}

function seconds(sound: Buffer) {
  return sound.length / BYTES_PER_SECOND
}

function speaking(span: Span) {
  return span.to - span.from
}

function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
}

function level(wav: string) {
  const { stderr } = spawnSync('ffmpeg', ['-hide_banner', '-i', wav, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' })
  const loud = Number(stderr.match(/"input_i" : "([-\d.]+)"/)?.[1] ?? -18)
  const peak = Number(stderr.match(/"input_tp" : "([-\d.]+)"/)?.[1] ?? -2)
  return Math.min(-17 - loud, -1 - peak).toFixed(2)
}

async function ask(body: object, tries = 6): Promise<Json> {
  const response = await fetch(API, { method: 'POST', headers: { 'x-goog-api-key': config.GEMINI_API_KEY!, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (response.ok) return (await response.json()) as Json
  const problem = await response.text()
  if (tries === 0 || /per day/.test(problem) || (response.status !== 429 && response.status < 500)) throw new Error(`HTTP ${response.status} ${problem}`)
  await new Promise((resolve) => setTimeout(resolve, (Number(problem.match(/retry in (\d+)s/)?.[1] ?? 12) + 2) * 1000))
  return ask(body, tries - 1)
}

function parts(body: Json): Json[] {
  return (body.steps ?? []).filter((step: Json) => step.type === 'model_output').flatMap((step: Json) => step.content ?? [])
}

function facts(text: string, lang: VoiceLang) {
  return (plain(text).match(FACTS[lang]) ?? []).map((fact) => fact.replace('த்தி', 'தி')).sort().join()
}

function plain(text: string) {
  return text.normalize('NFC').toLowerCase().replace(/₹\s*([\d,]+)/g, '$1').replace(/ரூபாய்|रुपये|रुपए|rupees/g, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '')
}
