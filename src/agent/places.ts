import { escapeRegExp } from './address'
import { CITY_WORDS } from './cities'
import { isEverydayWord } from './rules'

const EVERYDAY = new Set([
  ...CITY_WORDS.split('|'),
  ...`about above after again admin airport all already always amazon android another any anyone anything apartment april area around ask august away back bank battery because been before behind being below bengali between big block booking both box boy break brother building bus busy but buy call called calling came cannot card careful case cash cell change check children christmas city class clear click clinic close closed cod colleague college colony come coming confirm contact correct could country courier cousin customer dad dasara daughter days december delay delivered delhi department details didn did different diwali doctor doesn don door doorbell down driver during dussehra early eid else emergency english entrance evening every everyone exam exams family father february festival few find first flat flight floor flipkart for friend friends front full function funeral gate getting god going gold google gone got gpay ground guard guest guys had half hand hands has haven having he help her hers hindi his holi holiday hospital hostel hotel hour hours house how husband if immediately india indian inside instead into january job join july june just keep kerala key kids know landlord lane last late later leave leaving left let lift line little lobby local long lot love lunch made maid main make malayalam man manager many march market marriage marathi may maybe meanwhile meeting meetings message middle might minute minutes mobile moment month months more most mother mother's mom moved moving much must myntra name native navratri near nearby need neighbor neighbors neighbour neighbours never new next nice no nobody non noon not note nothing november number october off office often old once one onam online onwards open opposite option or other others our out outside over own owner packed paid parents park part party past pay paying payment paytm person phone phonepe pick place pongal possible prepaid previous problem public pune put quick quickly railway raksha ramadan ramzan reach reached reason receive reception received refund relative rent replacement response rest return ring road room roommate rupees said same santa saw say school second security see seen september service shall she shift shifted shop should sister six society some someone something somewhere son soon sorry south staff stairs station stay staying still store street such sure swiggy take taking talk tamil tell telugu temple than thank thanks their them these they thing think this those three through till times timing together told took tower town train travel traveling travelling trip try trying two under understand until up upi upstairs urgent urgently us use usually vacation very village visit visiting wait waiting walk warden was watchman way wedding week weekday weekdays weekend weekends weeks well went were what whatsapp when where which while who whole why wife window without wife work working world wrong year years yes yesterday yet your yourself zomato
abhi aas paas andar aage aaj aapka aapke accha acha apna apne apni bachche bahar bahut bas beech bhaiyya bijli chabi chahiye chalo der dete didi din dino dopahar dost dukaan dusre dusri gaya gaye gayi gaon ghante guard haan hospital idhar iske jaldi jab kaam kabhi kaun kahan khud kisi kitna koi kuch kya kyun kyunki log mandir market maa mummy naya naye nayi neeche number padosi papa parivaar pehle pas purana purane raat raha rahe rahi rakh saath sab sabhi samay school shaadi shaam subah udhar upar uske waha wahan waqt yaha yahan zyada
घर ऑफिस दफ्तर दफ़्तर काम बाहर अंदर गांव गाँव अस्पताल मीटिंग शहर नए नये नई पुराने यहाँ यहां वहाँ वहां पास स्कूल कॉलेज दुकान बाज़ार बाजार मंदिर शादी ट्रेन बस किसी अभी अब कल आज परसों सुबह शाम दोपहर रात समय वक्त छुट्टी कहीं और दूसरे दूसरी
வீட்டில் வீட்டுல ஆபீஸில் ஆபிஸில் அலுவலகத்தில் வேலையில் வெளியில் வெளியே ஊரில் ஊருக்கு ஊர்ல மருத்துவமனையில் பள்ளியில் கல்லூரியில் இங்கே அங்கே இப்போது இப்ப நேரத்தில் வெளியூரில் வெளியூர் கடையில் கோவிலில் புதிய பழைய வேறு`.split(/\s+/),
])

const NOT_IN_WORD = '(?<![\\p{L}\\p{M}\\d\\[_])'
const WORD = '[\\p{L}\\p{M}][\\p{L}\\p{M}\\d\'’-]*'
const WORDS = `${WORD}(?:\\s+${WORD}){0,3}`
const AFTER = (lead: string) => new RegExp(`${NOT_IN_WORD}(${lead}\\s+)(${WORDS})`, 'giu')
const BEFORE = (tail: string) => new RegExp(`${NOT_IN_WORD}(${WORDS})(\\s+(?:${tail})(?![\\p{L}\\p{M}]))`, 'giu')

const MOVED = [
  AFTER("(?:shift(?:ed|ing)?|mov(?:ed|ing|e)|relocated?|relocating)\\s+(?:house\\s+)?(?:to|in|into)"),
  AFTER('(?:liv(?:e|ing)|stay(?:ing)?|resid(?:e|ing)|located)\\s+(?:now\\s+)?(?:in|at|near)'),
  AFTER('(?:address|pata|location|area|locality)\\s+(?:is|hai)'),
  AFTER('(?:deliver|send|bring|ship|drop|courier|come)\\s+(?:it\\s+|this\\s+|the\\s+parcel\\s+|the\\s+order\\s+)?(?:to|in|at|near)'),
]
const MOVED_BACKWARDS = [
  BEFORE('(?:mein|me|main|mai|m|pe|par)\\s+(?:reh\\p{L}*|rah(?:ta|ti|te)\\p{L}*|shift\\p{L}*)|shift\\s+(?:ho|kar|kiya|hua|hue)\\p{L}*|(?:में|पर)\\s+(?:रहत[\\p{L}\\p{M}]*|शिफ्ट|शिफ़्ट)|शिफ्ट|शिफ़्ट'),
  BEFORE('(?:la|ku|kku)\\s+(?:iruk\\p{L}*|irukk\\p{L}*|shift\\p{L}*|maari\\p{L}*)|(?:வசிக்\\p{L}[\\p{L}\\p{M}]*|குடியே[\\p{L}\\p{M}]*|மாறி[\\p{L}\\p{M}]*|ஷிப்ட்)'),
]
const PRESENT = [AFTER('(?:in|at|near|from|via)')]
const PRESENT_BACKWARDS = [
  BEFORE('(?:mein|me|main|pe|par)\\s+(?:nahi\\s+|nahin\\s+)?(?:hu|hoon|hun|hain|hai|tha|thi)|(?:में|पर)\\s+(?:नहीं\\s+)?(?:हूँ|हूं|हैं|है|था|थी)'),
  BEFORE('(?:இருக்கிறேன்|இருக்கேன்|இருக்கோம்|இருந்தேன்)'),
]
const CAPITALISED = /(?<=[\p{L}\p{M}\d,)\]]\s+)[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})*/gu

const isPlain = (word: string) => EVERYDAY.has(word.toLowerCase().replace(/['’].*$/, '')) || word.length < 3 || isEverydayWord(word)

const hideAfter = (text: string, patterns: RegExp[], token: string) =>
  patterns.reduce(
    (current, pattern) =>
      current.replace(pattern, (all, lead: string, words: string) => {
        const parts = words.split(/(\s+)/)
        let end = 0
        while (end < parts.length && !isPlain(parts[end]!)) end += 2
        return end === 0 ? all : `${lead}${token}${parts.slice(end - 1).join('')}`
      }),
    text,
  )

const hideBefore = (text: string, patterns: RegExp[], token: string) =>
  patterns.reduce(
    (current, pattern) =>
      current.replace(pattern, (all, words: string, tail: string) => {
        const parts = words.split(/(\s+)/)
        let start = parts.length
        while (start > 0 && !isPlain(parts[start - 1]!)) start -= 2
        return start >= parts.length ? all : `${parts.slice(0, Math.max(0, start)).join('')}${start > 0 ? ' ' : ''}${token}${tail}`
      }),
    text,
  )

function hideSaved(text: string, saved: (string | undefined)[]): string {
  let out = text
  for (const word of saved.flatMap((value) => value?.split(/[\s,./-]+/) ?? [])) {
    if (word.length >= 4 && !/^\d+$/.test(word) && !isPlain(word)) {
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}])${escapeRegExp(word)}(?![\\p{L}\\p{M}])`, 'giu'), '[ADDRESS]')
    }
  }
  return out
}

export function hidePlaces(masked: string, saved: (string | undefined)[]): string {
  let out = hideSaved(masked, saved)
  out = hideAfter(out, MOVED, '[ADDRESS]')
  out = hideBefore(out, MOVED_BACKWARDS, '[ADDRESS]')
  out = hideAfter(out, PRESENT, '[NAME]')
  out = hideBefore(out, PRESENT_BACKWARDS, '[NAME]')
  out = out.replace(CAPITALISED, (words) => (words.split(/\s+/).every(isPlain) ? words : '[NAME]'))
  return out.replace(/(\[ADDRESS\]|\[NAME\])(?:[\s,]+\1)+/g, '$1').replace(/\s+/g, ' ').trim()
}
