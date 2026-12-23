import type { Lang } from '../types'

const DEVANAGARI_ZERO = 0x0966
const TAMIL_ZERO = 0x0be6

export function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u0966-\u096f]/g, (c) => String(c.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[\u0be6-\u0bef]/g, (c) => String(c.charCodeAt(0) - TAMIL_ZERO))
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

const HINGLISH =
  /\b(hai|hain|nahi|nahin|nhi|kal|parso|parson|aaj|subah|dopahar|shaam|sham|raat|bhej|bhejo|bhejna|kar|karo|kardo|karna|kya|kyun|kaise|mujhe|mera|meri|mere|main|mai|haan|haa|ji|theek|thik|sahi|galat|chahiye|chaiye|paas|wapas|bhai|bhaiya|yaar|aap|tum|log|ghar|pata|paisa|paise|aana|aao|aa|jao|lunga|loonga|ko|ke|ka|ki|mein|pe|tha|thi|abhi|baad|baje|bilkul|matlab|dena|do|lo|kaun|kab|kahan|isko|usko|wala|accha|acha)\b/gi
const TANGLISH =
  /\b(naalai|nalai|naalaiku|nalaiku|naalaikku|maalai|kaalai|madhiyam|mathiyam|vendum|venum|vendam|venam|illa|illai|aama|aamaam|seri|sari|anuppunga|vaanga|varanga|varunga|inga|enna|epo|eppo|innaiku|innikku|panna|pannunga|mudiyuma|pakkathula|pakkam|kudunga|thirupi|marunaal|marunal|naan|enaku|enakku)\b/gi
const ENGLISH =
  /\b(the|is|are|was|were|i|it|this|that|my|me|you|your|please|will|can|could|would|not|never|want|deliver|delivery|send|come|tomorrow|today|morning|afternoon|evening|after|day|address|order|ordered|cancel|return|pay|online|have|had|did|do|does|what|when|why|who|how|and|or|but|to|for|in|on|at|instead|wrong|house|works|give|need|because|stop|again)\b/gi

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length

export function detectLanguage(raw: string, current: Lang): Lang {
  const text = normalize(raw)
  const tamil = count(text, /[\u0b80-\u0bff]/g)
  const hindi = count(text, /[\u0900-\u097f]/g)
  if (tamil > 0 && tamil >= hindi) return 'ta'
  if (hindi > 0) return 'hi'
  const tanglish = count(text, TANGLISH)
  const hinglish = count(text, HINGLISH)
  const english = count(text, ENGLISH)
  if (tanglish > 0 && tanglish >= hinglish) return 'ta'
  if (hinglish >= 2 || (hinglish === 1 && english <= 2)) {
    if (hinglish === 1 && current === 'en' && english === 2) return 'en'
    return 'hinglish'
  }
  if (english >= 2) return 'en'
  return current
}
