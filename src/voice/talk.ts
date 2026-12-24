import { detectLanguage } from '../agent/language'
import type { Lang } from '../types'

const ENGLISH_WORDS_TO_SWITCH = 5
const OTHER_SCRIPT = /[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Tamil}\p{Script=Common}\p{Script=Inherited}]/u
const AGAIN = [
  /^(sorry|pardon|what|come again|hello|hello hello)$/,
  /\b(say (that|it) again|repeat (that|it|please)|please repeat|(didn't|did not|couldn't|could not|can't|cannot) (hear|catch|get) (you|that|it)|one more time)\b/,
  /^(हेलो|हैलो|हलो|क्या|जी|हेलो हेलो|हैलो हैलो)$/,
  /(फिर से|फिर|दोबारा|वापस) (बोल|बता|कह)|सुनाई नहीं|सुनायी नहीं|क्या (बोला|कहा|बोले)/,
  /^(ஹலோ|என்ன|ஹலோ ஹலோ)$/,
  /(மறுபடியும்|திரும்ப|திருப்பி|இன்னொரு தடவை|இன்னொரு முறை) (சொல்|பேசு)|கேட்கல|கேக்கல|கேட்கவில்லை/,
]

const wordsOf = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean)

export const isReadable = (text: string) => wordsOf(text).length > 0 && !OTHER_SCRIPT.test(text)

export function asksToRepeat(text: string): boolean {
  const said = wordsOf(text).join(' ')
  return AGAIN.some((pattern) => pattern.test(said))
}

export function isEcho(heard: string, ours: string): boolean {
  const mine = new Set(wordsOf(ours))
  const words = wordsOf(heard)
  return words.length >= 3 && words.filter((word) => mine.has(word)).length / words.length >= 0.8
}

export function spokenLanguage(text: string, current: Lang, read: Lang): Lang {
  if (read === 'hi' || read === 'hinglish') return current === 'hi' ? 'hi' : 'hinglish'
  if (read === 'en' && current !== 'en') {
    const long = wordsOf(text).length >= ENGLISH_WORDS_TO_SWITCH
    return long && detectLanguage(text, current) === 'en' ? 'en' : current
  }
  return read
}
