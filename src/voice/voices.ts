import { createHash } from 'node:crypto'
import type { VoiceLang } from './script'

export const VOICES: Record<VoiceLang, string> = {
  en: 'en-in-csagent-7',
  hi: 'en-in-csagent-7',
  ta: 'ta-in-csagent-2',
}

const short = (data: string | Buffer, length: number) => createHash('sha256').update(data).digest('hex').slice(0, length)
export const mark = (text: string, lang: VoiceLang) => short(`${VOICES[lang]}|${text}`, 10)
export const version = (text: string, lang: VoiceLang, sound: Buffer) => `${mark(text, lang)}-${short(sound, 8)}`
