const BLOCK_SECONDS = 0.02
const LEAD_IN = 0.3
const START_AFTER = 0.1
const START_OVER_AGENT_AFTER = 0.3
const END_AFTER = 0.85
const SHORTEST = 0.18
const LONGEST = 15
const QUIETEST_SPEECH = 0.008
const QUIETEST_SPEECH_OVER_AGENT = 0.03
const SEND_RATE = 16_000
const NOISE_WINDOW = 3
const NOISE_KNOWN_AFTER = 0.3
const LOUDEST_NOISE = 0.08

const blocks = (seconds: number) => Math.round(seconds / BLOCK_SECONDS)

export function loudness(samples: Float32Array) {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.sqrt(sum / samples.length)
}

export interface EndpointerEvents {
  onStart: () => void
  onEnd: (samples: Float32Array) => void
}

export class Endpointer {
  private heard: Float32Array[] = []
  private readonly levels: number[] = []
  private loud = 0
  private quiet = 0
  private spoken = 0
  private talking = false

  constructor(
    readonly sampleRate: number,
    private readonly events: EndpointerEvents,
  ) {}

  reset() {
    this.heard = []
    this.loud = 0
    this.quiet = 0
    this.spoken = 0
    this.talking = false
  }

  private noise(level: number) {
    this.levels.push(level)
    if (this.levels.length > blocks(NOISE_WINDOW)) this.levels.shift()
    const sorted = [...this.levels].sort((a, b) => a - b)
    return Math.min(LOUDEST_NOISE, sorted[Math.floor(sorted.length / 10)]!)
  }

  push(block: Float32Array, agentIsSpeaking: boolean): number {
    const level = loudness(block)
    const floor = this.noise(level)
    const threshold = Math.max(agentIsSpeaking ? QUIETEST_SPEECH_OVER_AGENT : QUIETEST_SPEECH, floor * (agentIsSpeaking ? 5 : 3))
    const isLoud = level > (this.talking ? threshold * 0.6 : threshold)
    this.heard.push(block)
    if (!this.talking) {
      const known = this.levels.length >= blocks(NOISE_KNOWN_AFTER)
      this.loud = isLoud && known ? this.loud + 1 : Math.max(0, this.loud - 1)
      const needed = blocks(agentIsSpeaking ? START_OVER_AGENT_AFTER : START_AFTER)
      const keep = blocks(LEAD_IN) + needed
      if (this.heard.length > keep) this.heard.splice(0, this.heard.length - keep)
      if (this.loud >= needed) {
        this.talking = true
        this.spoken = this.loud
        this.quiet = 0
        this.events.onStart()
      }
      return level
    }
    if (isLoud) this.spoken += 1
    this.quiet = isLoud ? 0 : this.quiet + 1
    if (this.quiet >= blocks(END_AFTER) || this.heard.length >= blocks(LONGEST)) {
      const said = this.heard
      const enough = this.spoken >= blocks(SHORTEST)
      this.reset()
      if (enough) this.events.onEnd(join(said))
      else this.events.onEnd(new Float32Array(0))
    }
    return level
  }
}

function join(parts: Float32Array[]) {
  const all = new Float32Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const step = from / to
  const out = new Float32Array(Math.floor(samples.length / step))
  for (let i = 0; i < out.length; i += 1) {
    const begin = Math.floor(i * step)
    const end = Math.max(begin + 1, Math.min(samples.length, Math.floor((i + 1) * step)))
    let sum = 0
    for (let j = begin; j < end; j += 1) sum += samples[j]!
    out[i] = sum / (end - begin)
  }
  return out
}

export function toWav(samples: Float32Array, rate: number): Blob {
  const speech = resample(samples, rate, SEND_RATE)
  const view = new DataView(new ArrayBuffer(44 + speech.length * 2))
  const text = (at: number, value: string) => [...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + speech.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SEND_RATE, true)
  view.setUint32(28, SEND_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, speech.length * 2, true)
  speech.forEach((sample, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return new Blob([view], { type: 'audio/wav' })
}
