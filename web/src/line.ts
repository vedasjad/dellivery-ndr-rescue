import { Endpointer, loudness, toWav } from './speech'

const GAP_SECONDS = 0.16

export interface Speech {
  wav: Blob
  over: boolean
}
type OnTalking = (heardQuestion: boolean) => void

export class PhoneLine {
  private readonly context = new AudioContext()
  private readonly voice = this.context.createGain()
  private readonly meter = this.context.createAnalyser()
  private readonly clips = new Map<string, Promise<AudioBuffer | null>>()
  private readonly ears: Endpointer
  private stream: MediaStream | null = null
  private playing: { sources: AudioBufferSourceNode[]; questionAt: number; done: () => void } | null = null
  private micLevel = 0
  private loading = false
  private closed = false
  micOpen = false

  constructor(onSpeech: (speech: Speech) => void, onTalking: OnTalking) {
    this.voice.connect(this.context.destination)
    this.voice.connect(this.meter)
    this.meter.fftSize = 512
    let over = false
    this.ears = new Endpointer(this.context.sampleRate, {
      onStart: () => {
        over = this.speaking
        const heardQuestion = this.playing ? this.context.currentTime >= this.playing.questionAt : !this.loading
        this.hush()
        onTalking(heardQuestion)
      },
      onEnd: (samples) => onSpeech({ wav: toWav(samples, this.context.sampleRate), over }),
    })
  }

  get speaking() {
    return this.playing !== null
  }

  get canHear() {
    return this.stream !== null && this.micOpen
  }

  async wake() {
    if (this.context.state !== 'running') await this.context.resume()
    const screen = await navigator.wakeLock?.request('screen').catch(() => null)
    if (this.closed) void screen?.release()
    else this.screen = screen ?? null
  }
  private screen: WakeLockSentinel | null = null

  async openMic(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      if (this.closed) {
        stream.getTracks().forEach((track) => track.stop())
        return false
      }
      this.stream = stream
      await this.context.audioWorklet.addModule('/capture.js')
      const capture = new AudioWorkletNode(this.context, 'capture', { numberOfOutputs: 0 })
      capture.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (!this.micOpen) {
          this.micLevel = 0
          return this.ears.reset()
        }
        this.micLevel = this.ears.push(data, this.speaking)
      }
      this.context.createMediaStreamSource(stream).connect(capture)
      return true
    } catch {
      return false
    }
  }

  load(urls: string[]) {
    return urls.map((url) => {
      let clip = this.clips.get(url)
      if (!clip) {
        clip = fetch(url)
          .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`${response.status}`))))
          .then((data) => this.context.decodeAudioData(data))
          .catch(() => {
            this.clips.delete(url)
            return null
          })
        this.clips.set(url, clip)
      }
      return clip
    })
  }

  async say(urls: string[]): Promise<void> {
    this.hush()
    const turn = {}
    this.turn = turn
    this.loading = true
    const clips = (await Promise.all(this.load(urls))).filter((clip) => clip !== null)
    if (this.turn !== turn) return
    this.loading = false
    if (this.closed || clips.length === 0) return
    await new Promise<void>((resolve) => {
      let at = this.context.currentTime + 0.05
      let questionAt = at
      const sources = clips.map((clip) => {
        const source = this.context.createBufferSource()
        source.buffer = clip
        source.connect(this.voice)
        source.start(at)
        questionAt = at
        at += clip.duration + GAP_SECONDS
        return source
      })
      const done = () => {
        if (this.playing?.done === done) this.playing = null
        resolve()
      }
      this.playing = { sources, questionAt, done }
      sources.at(-1)!.onended = done
    })
  }
  private turn: object | null = null

  hush() {
    this.turn = null
    this.loading = false
    const playing = this.playing
    if (!playing) return
    this.playing = null
    for (const source of playing.sources) {
      source.onended = null
      source.stop()
    }
    playing.done()
  }

  ring(): () => void {
    const tone = this.context.createGain()
    tone.gain.value = 0
    tone.connect(this.context.destination)
    const notes = [400, 450].map((frequency) => {
      const note = this.context.createOscillator()
      note.frequency.value = frequency
      note.connect(tone)
      note.start()
      return note
    })
    const start = this.context.currentTime + 0.1
    for (let i = 0; i < 12; i += 1) {
      for (const beat of [0, 0.6]) {
        tone.gain.setTargetAtTime(0.05, start + i * 3 + beat, 0.02)
        tone.gain.setTargetAtTime(0, start + i * 3 + beat + 0.4, 0.02)
      }
    }
    return () => {
      notes.forEach((note) => note.stop())
      tone.disconnect()
    }
  }

  level(): number {
    if (!this.speaking) return this.micLevel
    const samples = new Float32Array(this.meter.fftSize)
    this.meter.getFloatTimeDomainData(samples)
    return loudness(samples)
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.hush()
    this.stream?.getTracks().forEach((track) => track.stop())
    void this.screen?.release()
    void this.context.close()
  }
}
