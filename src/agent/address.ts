import { CITY_WORDS } from './cities'
import { normalize } from './language'

export interface AddressParts {
  line1?: string
  houseNumber?: string
  landmark?: string
  pincode?: string
  badPincode?: string
}

export interface ParsedMessage {
  address: AddressParts | null
  masked: string
  rest: string
}

const PHONE = /(?:\+?\s?91[\s-]?|\b0)?\b[6-9]\d{4}[\s-]?\d{5}\b/g
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\b/g
const PIN_LABEL = 'pin\\s?-?code|pin(?:\\s?no)?|zip(?:\\s?code)?|postal code|पिन\\s?कोड|पिन|பின்\\s?கோடு|பின்|அஞ்சல் குறியீடு'
const LABELLED_PIN = new RegExp(
  `(?:${PIN_LABEL})\\s*(?:is|number|no\\.?|hai|है)?\\s*[:\\-]?\\s*(\\d{3}\\s\\d{3}(?!\\d)|\\d{3,9})`,
  'giu',
)
const LOOSE_PIN = /(?<![\d₹/-])(\d{3}\s\d{3}|\d{5,7})(?![\d/])/g
const NOT_A_PIN_BEFORE = /(?:flat|house|plot|door|shop|room|no\.?|number|rs\.?|inr|₹|#|order|makan|मकान|फ्लैट|नंबर|எண்)\s*$/iu
const NEGATED_AFTER = /^\s*(?:nahi|nahin|nhi|galat|wrong|not|is wrong|नहीं|गलत|இல்லை|தவறு)/iu
const NEGATED_BEFORE = /(?:\bnot|instead of)\s*$/iu

const LANDMARK_STRIP = [
  /(?:^|[,.;:\s])(?:nearest\s+)?(?:landmark|लैंडमार्क|லேண்ட்மார்க்)(?:\s+(?:is|hai|है))?\s*[:-]?\s*(?:near\s+)?([^,.;।\n]+)/iu,
  /([^,.;।\n]+?)\s+(?:ke|k)\s+(?:paas|pass|pas|nazdeek|najdik|bagal(?:\s+(?:me|mein))?)(?!\p{L})/iu,
  /([^,.;।\n]+?)\s+के\s+(?:पास|नज़दीक|नजदीक|बगल(?:\s+में)?)/u,
  /([^,.;।\n]+?)\s+(?:அருகில்|அருகே|பக்கத்தில்)/u,
  /([^,.;।\n]+?)\s+(?:pakkathula|pakkathil|arugil)\b/iu,
  /(?:^|[,.;:\s])(?:near\s?by|near to|near|next to|beside|close to)\s+([^,.;।\n]+)/iu,
]
const LANDMARK_KEEP = [
  /(?:^|[,.;:\s])((?:opposite(?:\s+to)?|opp\.?(?:\s+to)?|behind|in front of|across from|above|below)\s+[^,.;।\n]+)/iu,
  /([^,.;।\n]+?\s+ke\s+(?:samne|saamne|peeche|piche|pichhe|upar|neeche))(?!\p{L})/iu,
  /([^,.;।\n]+?\s+के\s+(?:सामने|पीछे|ऊपर|नीचे))/u,
  /([^,.;।\n]+?\s+(?:எதிரில்|பின்னால்|பின்புறம்))/u,
]

const KEYWORD =
  /(?:^|[\s,.-])(?:flat|house|h\.?\s?no|hno|plot|door|d\.?\s?no|block|building|bldg|apartments?|apts?|tower|floor|society|colony|sector|phase|lane|street|st\.|road|rd|marg|gali|galli|cross|main|nagar|vihar|enclave|extension|layout|chowk|mohalla|village|makan|ghar no|villa|residency|heights|park|मकान|घर|फ्लैट|गली|सड़क|रोड|नगर|कॉलोनी|सेक्टर|मोहल्ला|अपार्टमेंट|प्लॉट|मंज़िल|வீடு|எண்|தெரு|நகர்|சாலை|பிளாட்|கதவு|அபார்ட்மெண்ட்)(?=$|[\s,.:-]|\d)/iu

const LEAD_IN = new RegExp(
  `^(?:${[
    'yes',
    'ok(?:ay)?',
    'sorry',
    'please',
    '(?:no|nope|nahi|nahin|नहीं|இல்லை?)(?=\\s*,|\\s+it)',
    "i(?:'ve| have| am|'m)?(?: now)? (?:moved|shifted|staying|living)(?: to| at| in)?",
    '(?:my |the |our )?(?:new |current |correct )(?:place|home|house|flat|apartment)(?: number| no\\.?)? (?:is|at)',
    'hi|hello',
    'haan(?: ji)?|ji',
    'हाँ|हां|जी',
    'ஆம்',
    "it is|it's|its",
    '(?:the |my )?(?:full |correct |new |right |actual |complete |delivery |updated )*address(?: is wrong| was wrong)?(?: is| should be| ye hai| yeh hai| hai)?',
    '(?:mera |sahi |naya |poora |pura )*(?:pata|address)(?: (?:galat|wrong) (?:hai|tha))?(?: ye hai| yeh hai| hai)?',
    '(?:मेरा |सही |नया |पूरा )*पता(?: गलत है)?(?: यह है| है)?',
    '(?:என் |என்னுடைய |சரியான |புதிய |முழு )*(?:முகவரி|விலாசம்)(?: தவறு)?',
    '(?:deliver|send|bring)(?: it| this)?(?: to| at)',
    '(?:it )?should be',
    'change (?:it |the address )?to',
    'write|note',
    'ye hai|yeh hai',
    'यह है',
    'is|hai|है',
    'near',
  ].join('|')})(?=$|[\\s,.:;-])\\s*[:,.;-]*\\s*`,
  'iu',
)
const TAIL = /[\s,.;:-]*(?:\b(?:near|landmark|hai|hain|please|pls|only|par|pe|bhej do|bhejo|bhej dena|bhejna|deliver karo|deliver kar do|and|aur|thanks|thank you)|है|पर|भेज दो|भेज दीजिए|भेजिए|और|அனுப்புங்கள்|மற்றும்)$/iu
const TIME_SEGMENT =
  /\b(?:kal|parso|aaj|subah|shaam|dopahar|tomorrow|today|morning|afternoon|evening|deliver|bhej\w*|come|send)\b|कल|परसों|आज|सुबह|शाम|दोपहर|भेज|நாளை|காலை|மாலை|மதியம்|அனுப்பு|வாருங்கள்/iu
const TIME_CLAUSE =
  /\s+(?:and|aur|और|மற்றும்)\s+(?:please\s+)?(?:deliver|send|bring|come|bhej|kal|parso|aaj|tomorrow|today|कल|परसों|आज|भेज|நாளை|இன்று).*$/iu
export const SAME_ADDRESS =
  /\b(?:same|existing|current|old|purana|wahi)\s+(?:address|pata)\b|\b(?:address|pata)\s+(?:is |was |to |bilkul |already )*(?:correct|right|fine|same|ok|okay|sahi|theek|thik)\b|(?:पता|एड्रेस)\s*(?:बिल्कुल\s*)?(?:सही|ठीक|वही)|वही\s*(?:पता|एड्रेस)|(?:அதே\s*முகவரி|முகவரி\s*சரி)/iu
const HOUSE_NUMBER =
  /^(?:the |my |mera |mere )?(?:house|flat|door|plot|ghar|makan|घर|मकान|फ्लैट|வீட்டு|வீடு|கதவு)(?: ka| का)?(?: no\.?| number| num| नंबर| नं| எண்)?(?: is| hai| है|:)?\s*[:#-]?\s*((?=[\w/-]*\d)[\w/-]{1,8})(?: hai| है)?$/iu
const INTRODUCTION =
  /(?:\b(?:my (?:phone |mobile |contact )?number is|(?:phone|mobile|contact)(?: no\.?| number)?(?: is)?|mera (?:phone |mobile )?number(?: hai)?|my name is|i am|i'm|this is|mera naam)\b\s*(?:\[\w+\]\s*)*|मेरा (?:नाम|नंबर)\s*(?:\[\w+\]\s*)*)/giu
const COMPLAINT =
  /\b(?:wrong|missing|galat|incorrect|incomplete|changed?|not correct|adhura)\b|गलत|अधूरा|தவறு/iu

const NUMBERED = '((?=[\\p{L}\\d/-]*\\d)[\\p{L}\\d/-]{1,8})'
const NOT = '(?:nahi|nahin|nhi|नहीं|இல்லை?)'
const SWAPS: [RegExp, 'new first' | 'old first'][] = [
  [new RegExp(`${NUMBERED}\\s*,?\\s*(?:and\\s+)?(?:not|instead of)\\s+(?:\\p{L}+\\s+)?${NUMBERED}`, 'iu'), 'new first'],
  [new RegExp(`\\bnot\\s+(?:\\p{L}+\\s+)?${NUMBERED}\\s*,?\\s*(?:(?:but|it'?s|it is)\\s+)*(?:\\p{L}+\\s+)?${NUMBERED}`, 'iu'), 'old first'],
  [new RegExp(`${NUMBERED}\\s+(?:hai|है)\\s*,?\\s*(?:\\p{L}+\\s+)?${NUMBERED}\\s+${NOT}`, 'iu'), 'new first'],
  [new RegExp(`${NUMBERED}\\s+${NOT}\\s*,?\\s*(?:\\p{L}+\\s+)?${NUMBERED}`, 'iu'), 'old first'],
]
const UNIT = /^(?:flat|house|plot|door|shop|room|block|tower|wing|floor|makan|मकान|फ्लैट|प्लॉट)\b/iu

export const namesAUnit = (text: string) => new RegExp(UNIT.source.replace('^', '(?<![\\p{L}\\d])'), 'iu').test(text)

export function correctLine1(message: string, saved: string | undefined, heard: string | undefined): string | null {
  if (!saved) return null
  const whole = (value: string) => new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(value)}(?![\\p{L}\\d])`, 'iu')
  for (const [pattern, order] of SWAPS) {
    const match = normalize(message).match(pattern)
    if (!match) continue
    const [next, old] = order === 'new first' ? [match[1]!, match[2]!] : [match[2]!, match[1]!]
    if (whole(old).test(saved)) return saved.replace(whole(old), next)
  }
  const unit = heard && !heard.includes(',') && heard.split(' ').length <= 3 ? heard.match(UNIT)?.[0] : undefined
  const segments = saved.split(', ')
  const index = unit ? segments.findIndex((segment) => segment.match(UNIT)?.[0].toLowerCase() === unit.toLowerCase()) : -1
  if (index < 0 || segments.length === 1) return null
  segments[index] = heard!
  return segments.join(', ')
}

const clean = (text: string) =>
  text
    .replace(/^[\s,.;:।-]+|[\s,.;:।-]+$/g, '')
    .replace(/\s*,(?:\s*,)*\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()

function findPincode(text: string): { value: string; start: number; end: number; bad: boolean; labelled: boolean } | null {
  const found: { value: string; start: number; end: number; bad: boolean; labelled: boolean }[] = []
  const consider = (match: RegExpMatchArray, labelled: boolean) => {
    const start = match.index!
    const end = start + match[0].length
    if (NEGATED_AFTER.test(text.slice(end)) || NEGATED_BEFORE.test(text.slice(0, start))) return
    if (!labelled && NOT_A_PIN_BEFORE.test(text.slice(0, start))) return
    if (found.some((f) => start < f.end && end > f.start)) return
    const value = match[1]!.replace(/\s/g, '')
    found.push({ value, start, end, bad: !/^[1-9]\d{5}$/.test(value), labelled })
  }
  for (const match of text.matchAll(LABELLED_PIN)) consider(match, true)
  for (const match of text.matchAll(LOOSE_PIN)) consider(match, false)
  found.sort((a, b) => a.start - b.start)
  return found.findLast((f) => !f.bad) ?? found.at(-1) ?? null
}

function stripLeadIn(text: string): string {
  let current = clean(text)
  for (let i = 0; i < 8; i++) {
    const next = clean(current.replace(LEAD_IN, ''))
    if (next === current) break
    current = next
  }
  for (let i = 0; i < 4; i++) {
    const next = clean(current.replace(TAIL, ''))
    if (next === current) break
    current = next
  }
  return current
}

const CITY_TAIL = new RegExp(`[\\s,]+(?:${CITY_WORDS})$`, 'iu')

function pickLine1(text: string, expecting: boolean): string | undefined {
  const sentences = text.split(/।\s*|(?<=[\p{L}\p{M}]{3})[.!?]\s*|[\n;]|:\s/u).map(clean).filter(Boolean)
  const kept: string[] = []
  for (const sentence of sentences) {
    const segments = sentence.split(',').map(clean).filter(Boolean)
    const useful = segments.filter((segment, index) => {
      if (!/[\p{L}\d]/u.test(segment)) return false
      const strong = /\d/.test(segment) || KEYWORD.test(segment)
      if (TIME_SEGMENT.test(segment) && !strong) return false
      if (COMPLAINT.test(segment) && !/\d/.test(segment)) return false
      return strong || segments.length > 1 || (expecting && index === 0)
    })
    const joined = stripLeadIn(useful.join(', '))
    if (!joined) continue
    const signal = /\d/.test(joined) || (KEYWORD.test(joined) && (useful.length > 1 || expecting))
    if (signal || (expecting && joined.split(' ').length >= 2)) kept.push(joined)
  }
  let line1 = clean(kept.join(', '))
  const withoutCity = clean(line1.replace(CITY_TAIL, ''))
  if (withoutCity) line1 = withoutCity
  return line1.length >= 3 ? line1 : undefined
}

export interface ParseContext {
  expectingAddress: boolean
  customerName?: string
  brand?: string
}

export function parseMessage(raw: string, context: ParseContext): ParsedMessage {
  let text = normalize(raw).replace(EMAIL, ' [EMAIL] ').replace(PHONE, ' [PHONE] ')
  if (context.brand) text = text.replace(new RegExp(escapeRegExp(context.brand), 'giu'), '[BRAND]')

  const pin = findPincode(text)
  const parts: AddressParts = {}
  let working = text
  if (pin && (pin.labelled || !pin.bad || context.expectingAddress || KEYWORD.test(text) || text.includes(','))) {
    if (pin.bad) parts.badPincode = pin.value
    else parts.pincode = pin.value
    working = `${text.slice(0, pin.start)} ¦ ${text.slice(pin.end)}`
    working = working.replace(LABELLED_PIN, ' ¦ ')
    if (/^\d{6}$/.test(pin.value)) working = working.replace(LOOSE_PIN, (all, _pin, at: number) => (NOT_A_PIN_BEFORE.test(working.slice(0, at)) ? all : ' ¦ '))
  }
  working = maskName(working, context.customerName).replace(INTRODUCTION, ' ')

  working = working
    .split('¦')
    .map((piece) => piece.replace(TIME_CLAUSE, ' '))
    .join('¦')

  const keepsAddress = SAME_ADDRESS.test(text) && !pin && !/\d/.test(working)
  const addressLike =
    (context.expectingAddress && !keepsAddress) || pin !== null || (KEYWORD.test(working) && /\d/.test(working)) || /landmark|लैंडमार्क/iu.test(working)
  if (addressLike) {
    const landmark = findLandmark(working)
    if (landmark) {
      parts.landmark = landmark.value
      working = `${working.slice(0, landmark.start)} ¦ ${working.slice(landmark.end)}`
    }
    const pieces = working.split('¦').map((piece) => piece.replace(/\[(?:PHONE|EMAIL|BRAND|NAME)\]/g, ' '))
    const hasNumber = pieces.some((piece) => /\d/.test(piece))
    const candidate = pieces
      .map((piece) => pickLine1(piece, context.expectingAddress && !parts.landmark && !pin))
      .find((line) => line && (!hasNumber || /\d/.test(line)))
    const houseNumber = candidate?.match(HOUSE_NUMBER)?.[1]
    if (houseNumber) parts.houseNumber = houseNumber
    else if (candidate && !isOnlyTime(candidate)) parts.line1 = candidate
  }

  const address = Object.keys(parts).length > 0 ? parts : null
  return { address, masked: mask(text, parts, context), rest: removeParts(text, parts) }
}

function isOnlyTime(text: string) {
  return TIME_SEGMENT.test(text) && !KEYWORD.test(text)
}

function findLandmark(text: string): { value: string; start: number; end: number } | null {
  for (const pattern of [...LANDMARK_STRIP, ...LANDMARK_KEEP]) {
    const match = text.match(pattern)
    if (!match?.[1]) continue
    const captured = match[1].split('¦').map(clean).filter(Boolean).at(-1) ?? ''
    const value = stripLeadIn(captured)
    if (value.length < 2) continue
    const at = text.indexOf(value, match.index)
    const start = match[0].includes('¦') ? at : match.index!
    return { value, start, end: match.index! + match[0].length }
  }
  return null
}

function removeParts(text: string, parts: AddressParts): string {
  let out = text
  for (const value of [parts.line1, ...(parts.line1?.split(', ') ?? []), parts.landmark, parts.pincode, parts.badPincode]) {
    if (value && value.length >= 3) out = out.replace(new RegExp(escapeRegExp(value), 'giu'), ' ')
  }
  return out.replace(/\s+/g, ' ').trim()
}

function mask(text: string, parts: AddressParts, context: ParseContext): string {
  let out = text
  const swap = (value: string | undefined, token: string) => {
    if (value && value.length >= 2) out = out.replace(new RegExp(escapeRegExp(value), 'giu'), token)
  }
  swap(parts.line1, '[ADDRESS]')
  for (const segment of parts.line1?.split(', ') ?? []) if (segment.length >= 3) swap(segment, '[ADDRESS]')
  swap(parts.houseNumber, '[HOUSE_NUMBER]')
  swap(parts.landmark, '[LANDMARK]')
  swap(parts.pincode, '[PINCODE]')
  swap(parts.pincode?.replace(/^(\d{3})/, '$1 '), '[PINCODE]')
  swap(parts.badPincode, '[INVALID_PINCODE]')
  out = maskName(out, context.customerName)
  out = out.replace(
    /\b(my name is|i am|i'm|this is|mera naam|main)\s+((?:[A-Z][a-z]+\s?){1,3})/g,
    (_, intro: string) => `${intro} [NAME] `,
  )
  return out
    .replace(/(?:\[ADDRESS\][\s,]*){2,}/g, '[ADDRESS] ')
    .replace(/\d{4,}/g, '[NUMBER]')
    .replace(/\s+/g, ' ')
    .trim()
}

function maskName(text: string, name: string | undefined): string {
  let out = text
  for (const word of name?.split(/\s+/) ?? []) {
    if (word.length >= 3) out = out.replace(new RegExp(`(?<!\\p{L})${escapeRegExp(word)}(?!\\p{L})`, 'giu'), '[NAME]')
  }
  return out
}

export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
