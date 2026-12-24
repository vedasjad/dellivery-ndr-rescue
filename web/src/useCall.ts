import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { PhoneLine, type Speech } from './line'

export interface CallInfo {
  lines: Record<'one_moment' | 'not_heard' | 'are_you_there' | 'bye' | 'bye_chat', string | null>
  micOff: boolean
  done: boolean
}
interface Callable {
  call: CallInfo | null
  messages: { id: number; author: string; say: string[] }[]
}
export type CallState = 'ringing' | 'connecting' | 'speaking' | 'listening' | 'thinking'
type Ended = 'customer' | 'finished' | 'silent' | 'left'
type SpeechResult = 'answered' | 'repeat' | 'nothing' | 'type_it' | 'busy'

const STILL_THERE_MS = 9_000
const NOTHING_ELSE_MS = 5_000
const FILLER_MS = 2_200
const EMPTY_WAV = 44
const WAIT_FOR_MIC_MS = 7_000

type HeardSpeech = Speech & { heard: number }

interface Call {
  line: PhoneLine
  from: 'customer' | 'agent'
  startedAt: number | null
  saidUpTo: number
  speaking: number
  heard: number
  lastSay: string[]
  waiting: HeardSpeech[]
  busy: boolean
  talking: boolean
  prompts: number
  unsaid: boolean
  resumed: boolean
  unheard: number
  timer?: ReturnType<typeof setTimeout>
  stopRinging?: () => void
}

export function useCall<T extends Callable>(token: string, data: T | null, refresh: () => Promise<T | null>) {
  const [state, setState] = useState<CallState | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [muted, setMuted] = useState(false)
  const [hasMic, setHasMic] = useState(true)
  const [trouble, setTrouble] = useState(false)
  const call = useRef<Call | null>(null)
  const latest = useRef(data)
  latest.current = data
  const mutedNow = useRef(false)
  mutedNow.current = muted

  const path = `/api/chat/${token}/call`

  const end = useCallback(
    (why: Ended) => {
      const current = call.current
      if (!current) return
      call.current = null
      clearTimeout(current.timer)
      current.stopRinging?.()
      current.line.close()
      setState(null)
      setMuted(false)
      if (current.startedAt === null) return
      const body = JSON.stringify({ seconds: Math.round((Date.now() - current.startedAt) / 1000), why })
      navigator.sendBeacon(`${path}/end`, new Blob([body], { type: 'application/json' }))
      if (why !== 'left') setTimeout(() => void refresh(), 600)
    },
    [path, refresh],
  )

  const line = (name: keyof CallInfo['lines']) => {
    const url = lines.current?.[name]
    return url ? [url] : []
  }
  const lines = useRef<CallInfo['lines'] | null>(null)
  if (data?.call) lines.current = data.call.lines

  const setMic = (current: Call) => {
    current.line.micOpen = !mutedNow.current && !latest.current?.call?.micOff
  }

  const listen = (current: Call) => {
    clearTimeout(current.timer)
    setMic(current)
    if (call.current !== current) return
    setState('listening')
    const info = latest.current?.call
    if (!info) return void goodbye(current)
    if (current.talking || !current.line.canHear) return
    current.timer = setTimeout(() => void onSilence(current), info.done ? NOTHING_ELSE_MS : STILL_THERE_MS)
  }

  const say = async (current: Call, urls: string[]) => {
    clearTimeout(current.timer)
    setState('speaking')
    await current.line.say(urls)
    if (call.current === current && !current.busy) listen(current)
  }

  const sayLast = (current: Call) => {
    current.speaking = current.saidUpTo
    return say(current, current.lastSay)
  }

  const goodbye = async (current: Call) => {
    await current.line.say(line('bye'))
    if (call.current === current) end('finished')
  }

  const onSilence = async (current: Call) => {
    if (call.current !== current || current.talking || current.busy) return
    if (latest.current?.call?.done) return goodbye(current)
    current.prompts += 1
    if (current.prompts === 1) return say(current, [...line('are_you_there'), ...current.lastSay.slice(-1)])
    setState('speaking')
    await current.line.say(line('bye_chat'))
    if (call.current === current) end('silent')
  }

  const sayNew = (current: Call, next: T | null): boolean => {
    const fresh = (next?.messages ?? []).filter((message) => message.id > current.saidUpTo && message.author !== 'customer')
    if (fresh.length === 0) return false
    current.saidUpTo = fresh.at(-1)!.id
    current.prompts = 0
    current.unheard = 0
    current.lastSay = fresh.flatMap((message) => message.say)
    current.resumed = false
    current.unsaid = current.talking || current.waiting.length > 0
    if (current.unsaid) return false
    void sayLast(current)
    return true
  }

  const carryOn = (current: Call, cutOff: boolean) => {
    if (!current.unsaid && (!cutOff || current.resumed)) return false
    current.unsaid = false
    current.resumed = true
    void sayLast(current)
    return true
  }

  const work = async (current: Call) => {
    if (current.busy) return
    current.busy = true
    for (let speech = current.waiting.shift(); speech && call.current === current; speech = current.waiting.shift()) {
      clearTimeout(current.timer)
      setState('thinking')
      let filling = Promise.resolve()
      const filler = setTimeout(() => !current.talking && (filling = current.line.say(line('one_moment'))), FILLER_MS)
      const result = await send(path, speech)
      const next = result === 'answered' ? await refresh() : null
      clearTimeout(filler)
      await filling
      if (call.current !== current) return
      setTrouble(result === 'busy')
      if (result === 'answered' && next) {
        latest.current = next
        current.busy = false
        if (sayNew(current, next)) return
        current.busy = true
      } else if (result === 'repeat') {
        current.busy = false
        return sayLast(current)
      } else if (result === 'nothing') {
        if (current.waiting.length === 0 && !current.talking) {
          current.busy = false
          if (carryOn(current, speech.over)) return
          current.busy = true
        }
        current.unheard += 1
        if (current.unheard >= 2 && !current.talking) {
          current.unheard = 0
          current.busy = false
          return say(current, line('not_heard'))
        }
      }
    }
    current.busy = false
    listen(current)
  }

  const open = (from: Call['from']): Call => {
    const current: Call = {
      from,
      startedAt: null,
      saidUpTo: 0,
      speaking: 0,
      heard: 0,
      lastSay: [],
      waiting: [],
      busy: false,
      talking: false,
      prompts: 0,
      unsaid: false,
      resumed: false,
      unheard: 0,
      line: new PhoneLine(
        (speech) => {
          current.talking = false
          if (speech.wav.size <= EMPTY_WAV) return void (current.busy || carryOn(current, speech.over) || listen(current))
          current.waiting.push({ ...speech, heard: current.heard })
          void work(current)
        },
        (heardQuestion) => {
          current.talking = true
          if (heardQuestion) current.heard = current.speaking
          clearTimeout(current.timer)
        },
      ),
    }
    call.current = current
    return current
  }

  const ring = () => {
    if (call.current) return
    const current = open('agent')
    current.stopRinging = current.line.ring()
    navigator.vibrate?.([400, 200, 400])
    setState('ringing')
  }

  const start = async (): Promise<boolean> => {
    const current = call.current ?? open('customer')
    current.stopRinging?.()
    current.stopRinging = undefined
    setState('connecting')
    setSeconds(0)
    setTrouble(false)
    await current.line.wake()
    setHasMic(false)
    const allowed = current.line.openMic().then((ok) => call.current === current && setHasMic(ok))
    await Promise.race([allowed, new Promise((resolve) => setTimeout(resolve, WAIT_FOR_MIC_MS))])
    if (call.current !== current) return true
    try {
      const { say: opening, after } = await api<{ say: string[]; after: number }>(path, { from: current.from })
      if (call.current !== current) return true
      current.startedAt = Date.now()
      current.saidUpTo = after
      current.lastSay = opening
      current.line.load(Object.values(lines.current ?? {}).filter((url) => url !== null))
      setMic(current)
      void sayLast(current)
      return true
    } catch {
      end('left')
      return false
    }
  }

  const newest = data?.messages.at(-1)?.id
  const info = data?.call
  const listeningFor = `${info ? 'on' : 'off'} ${info?.micOff} ${info?.done}`
  useEffect(() => {
    const current = call.current
    if (!current?.startedAt) return
    setMic(current)
    if (current.busy) return
    if (!sayNew(current, data) && !current.line.speaking && state === 'listening') listen(current)
  }, [newest, listeningFor, muted, hasMic])

  useEffect(() => {
    if (!state || state === 'ringing' || state === 'connecting') return
    const timer = setInterval(() => call.current?.startedAt && setSeconds(Math.floor((Date.now() - call.current.startedAt) / 1000)), 500)
    return () => clearInterval(timer)
  }, [state])

  useEffect(() => {
    const leave = () => end('left')
    addEventListener('pagehide', leave)
    return () => {
      removeEventListener('pagehide', leave)
      leave()
    }
  }, [end])

  return {
    state,
    seconds,
    muted,
    hasMic,
    trouble,
    ring,
    start,
    end: () => end('customer'),
    toggleMute: () => setMuted((now) => !now),
    level: () => call.current?.line.level() ?? 0,
  }
}

async function send(path: string, { wav, over, heard }: HeardSpeech): Promise<SpeechResult> {
  const id = crypto.randomUUID()
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${path}/speech?id=${id}&over=${over ? 1 : 0}&heard=${heard}`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav })
      if (response.ok) return ((await response.json()) as { result: SpeechResult }).result
      if (response.status < 500) return response.status === 409 ? 'busy' : 'nothing'
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  return 'busy'
}
