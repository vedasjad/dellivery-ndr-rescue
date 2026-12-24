import type { Slot } from '../types'
import { SAME_ADDRESS } from './address'
import { type DayRef, resolveDay } from './dates'
import type { Intent, QuestionTopic, Understanding } from './understanding'

const word = (body: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${body})(?![\\p{L}\\p{M}])`, 'giu')
const has = (text: string, pattern: RegExp) => {
  pattern.lastIndex = 0
  return pattern.test(text)
}

const DAY_WORDS: [RegExp, number][] = [
  [word('(?:the )?day after(?: tomorrow| tmrw)?|parso|parson|parsoo|naalai ?(?:ku|kku)? ?marunaal|nalai ?marunal|nalanaiku|naalanikku|परसों|परसो|நாளை மறுநாள்|நாளை மறு நாள்|நாளைக்கு மறுநாள்|நாளன்னைக்கு|மறுநாள்'), 2],
  [word('tomorrow|tmrw|tmr|tommorow|tomorow|kal|naalai(?:ku|kku)?|nalai(?:ku|kku)?|कल|நாளை|நாளைக்கு'), 1],
  [word('today|tonight|this (?:morning|afternoon|evening)|same day|aaj|innaiku|innikku|inniku|indru|आज|இன்று|இன்னைக்கு|இன்றே'), 0],
  [word('next week|agle hafte|agle week|adutha vaaram|अगले हफ्ते|अगले सप्ताह|அடுத்த வாரம்'), 7],
  [word('next month|agle mahine|अगले महीने|அடுத்த மாதம்'), 30],
]
const RELATIVE_DAYS = [
  /(?:in|after)\s+(\d{1,2}|one|two|three|four|five|a|ten)\s+days?/giu,
  /(\d{1,2}|ek|do|teen|char|paanch|एक|दो|तीन|चार|पाँच)\s+(?:din|दिन)\s+(?:baad|ke baad|mein|बाद|के बाद|में)/giu,
  /(\d{1,2}|ஒரு|இரண்டு|மூன்று|நான்கு)\s+(?:நாள்|நாட்கள்|நாளில்|நாட்களில்)/giu,
]
const NUMBER_WORDS: Record<string, number> = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, ek: 1, do: 2, teen: 3, char: 4, paanch: 5,
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, ஒரு: 1, இரண்டு: 2, மூன்று: 3, நான்கு: 4,
}
const WEEKDAYS: RegExp[] = [
  word('sunday|sun|itwar|itvaar|ravivaar|ravivar|रविवार|इतवार|ஞாயிறு|ஞாயிற்றுக்கிழமை|ஞாயிற்றுக்கிழமையில்|nyayiru'),
  word('monday|mon|somvar|somwar|somvaar|सोमवार|திங்கள்|திங்கட்கிழமை|திங்கட்கிழமையில்|thingal'),
  word('tuesday|tues|tue|mangalvar|mangalwar|mangal|मंगलवार|மங்கள்|செவ்வாய்|செவ்வாய்க்கிழமை|sevvai'),
  word('wednesday|wed|budhvar|budhwar|बुधवार|புதன்|புதன்கிழமை|budhan'),
  word('thursday|thurs|thu|guruvar|guruwar|veervar|गुरुवार|வியாழன்|வியாழக்கிழமை|viyazhan'),
  word('friday|fri|shukravar|shukrawar|shukrvar|शुक्रवार|வெள்ளி|வெள்ளிக்கிழமை|velli'),
  word('saturday|sat|shanivar|shaniwar|shanivaar|शनिवार|சனி|சனிக்கிழமை|sani'),
]
const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|दिसंबर|जनवरी|டிசம்பர்|ஜனவரி'
const MONTH_INDEX = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DATE_PATTERNS = [
  new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTHS})(?!\\p{L})`, 'giu'),
  /(?<!\d)(\d{1,2})(?:st|nd|rd|th)(?!\p{L})(?!\s*(?:floor|cross|main|stage|phase|block|street|lane|road))/giu,
  /(?<!\d)(\d{1,2})\s*(?:tarikh|tareekh|तारीख|தேதி|ஆம் தேதி|-?ம் தேதி)/giu,
  /(?<!\d)(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?!\d)/gu,
]

const SLOT_WORDS: [RegExp, Slot][] = [
  [word('morning|mrng|subah|subha|savere|kaalai|kaalaila|kalai|सुबह|सवेरे|காலை|காலையில்|காலையில|காலைல|before (?:lunch|noon)|lunch se pehle|first half'), 'morning'],
  [word('afternoon|(?<!before )noon|mid ?-?day|second half|(?<!before )lunch(?: ?time)?(?: ke baad)?|dopahar|dopeher|dophar|madhiyam|mathiyam|madhyanam|दोपहर|மதியம்|மத்தியானம்|பிற்பகல்'), 'afternoon'],
  [word('evening|evng|eve|night|shaam|sham|shyam|raat|maalai|malai|saayangalam|iravu|शाम|रात|மாலை|மாலையில்|மாலையில|மாலைல|சாயங்காலம்|சாயந்திரம்|சாயந்தரம்|இரவு'), 'evening'],
]
const CLOCK = /(?<![\d/-])(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|a\.m\.|p\.m\.|baje|bajey|o'?clock|बजे|மணி)/giu
const BARE_HOUR = /\b(?:around|at|by|after|before|till|until|about|between)\s+(\d{1,2})()(?![\d:/%-]|\s*(?:days?|rs|rupees|am|pm|a\.m|p\.m|o'?clock|baje|floor|th|st|nd|rd))/giu
const ANY_SLOT = word(
  "any ?time|whenever|all day|whole day|kabhi bhi|(?:kisi|koi) bhi (?:time|samay|waqt)|poora din|pura din|eppo venum(?:na|naalum)|कभी भी|(?:किसी|कोई) भी (?:समय|टाइम|वक्त)|पूरे दिन|எப்போது வேண்டுமானாலும்|எப்ப வேணாலும்",
)
const GREETING = /\b(?:good|gud|shubh)\s+(?:morning|afternoon|evening|night)\b|காலை வணக்கம்|மாலை வணக்கம்|शुभ (?:प्रभात|संध्या)/giu

const TIME_ATOM =
  'day after tomorrow|tomorrow|today|tonight|kal|parso|aaj|morning|afternoon|evening|subah|dopahar|shaam|sham|कल|परसों|आज|सुबह|दोपहर|शाम|நாளை மறுநாள்|நாளை|இன்று|காலை(?:ல|யில்?)?|மதியம்|மாலை(?:ல|யில்?)?|sunday|monday|tuesday|wednesday|thursday|friday|saturday'
const NEGATED_TIME = [
  new RegExp(`(?:\\bnot|\\bno|\\bexcept|\\binstead of|\\bcan't do|\\bcannot do|\\brather than)\\s+(?:on |in the |the )?(?:${TIME_ATOM})(?:\\s+(?:${TIME_ATOM}))?`, 'giu'),
  new RegExp(`(?<![\\p{L}\\p{M}])(?:${TIME_ATOM})(?:\\s+(?:${TIME_ATOM}))?\\s+(?:ko\\s+|को\\s+)?(?:nahi|nahin|nhi|mat|is not possible|not possible|won't work|wont work|doesn't work|नहीं|मत|வேண்டாம்|முடியாது|இல்லை?)(?![\\p{L}\\p{M}])`, 'giu'),
  /\bkal\s+(?:main\s+|mai\s+)?(?:ghar\s+(?:pe|par)\s+)?(?:nahi|nahin)\s+(?:tha|thi|the)\b/giu,
]

const OPT_OUT_EXACT = /^(?:please\s+|pls\s+|bas\s+)?(?:stop|unsubscribe|opt\s?-?out|stopp+|स्टॉप|ஸ்டாப்)(?:\s+(?:stop|please|pls|now|it|all|karo|करो|kar do|कर दो|कर दीजिए|कीजिए|பண்ணுங்க))*$/iu
const STOP_THE_RIDER =
  /\bstop\s+(?:sending|bhejna)\s+(?:\S+\s+){0,2}(?:riders?|couriers?|boys?|guys?|man|men|person|people|someone|agents?|him|them|parcels?|orders?|packages?|products?|items?)\b(?!\s+(?:\S+\s+)?(?:updates?|messages?|msgs?|texts?|sms|whatsapps?|notifications?|alerts?|reminders?|details|info|status|links?))/iu

const OPT_OUT_PHRASES = [
  /\bstop\s+(?:messaging|texting|contacting|msg|messages?|sms|whatsapp)/iu,
  new RegExp(`(?!${STOP_THE_RIDER.source})\\bstop\\s+(?:sending|bhejna)\\b`, 'iu'),
  /\b(?:number|contact)\s+(?:\S+\s+){0,3}(?:hata|nikal|delete kar|remove kar)\s*(?:o|do|dijiye|dijie|dena|iye)\b/iu,
  /(?:नंबर|नम्बर)\s*(?:\S+\s+){0,3}(?:हटा|निकाल|डिलीट कर)\s*(?:ओ|दो|दीजिए|दीजिये|देना|इए)/u,
  /(?:நம்பர|எண்ண?)\S*\s+(?:\S+\s+){0,3}(?:எடுத்து|நீக்கு|அழித்து)/u,
  /\b(?:do not|don't|dont|never)\s+(?:message|msg|text|contact|whatsapp|send\s+(?:me\s+)?(?:any\s+)?(?:more\s+)?(?:messages?|msgs?|texts?))/iu,
  /\b(?:remove|delete|take)\s+(?:me|my number)\s+(?:from|off)/iu,
  /\bno (?:more|further) (?:messages?|msgs?|texts?|sms|whatsapps?)\b|\blose my number\b/iu,
  /(?:message|msg|sms|whatsapp)\w*\s+(?:kar ?ke|bhej ?ke|kar kar ke)\s+(?:pareshan|tang|disturb)\s+(?:mat|na)\b/iu,
  /(?:मैसेज|मेसेज|संदेश)\s*(?:कर|भेज)\s?(?:के|कर)?\s*(?:परेशान|तंग)\s*(?:मत|न)/u,
  /(?:மெசேஜ்?|மெசேஜ்|செய்தி)\s*(?:பண்ணாதீங்க|பண்ணாதீர்கள்|பண்ண வேண்டாம்|போடாதீங்க)/u,
  /\bunsubscribe\b|\bopt(?:ing|ed)?[\s-]+(?:me\s+)?out\b/iu,
  /\b(?:message|messages|msg|msgs|sms|whatsapp)\s+(?:karna\s+|bhejna\s+|bhejne\s+)?(?:mat|band|bandh|na)\s*(?:karo|kar do|kardo|bhejo|bhejna|karna|karein)?/iu,
  /\b(?:mat|band)\s+(?:karo|bhejo)\s+(?:message|msg|ye sab message)/iu,
  /(?:मैसेज|मेसेज|संदेश)\s*(?:भेजना\s*|करना\s*)?(?:मत|बंद|न)/u,
  /(?:மெசேஜ்?|மெசேஜ்|செய்தி|செய்திகள்|தகவல்)\s*(?:அனுப்ப வேண்டாம்|அனுப்பாதீர்கள்|அனுப்பாதீங்க|அனுப்புவதை நிறுத்து\S*|வேண்டாம்)/u,
  /\b(?:message|msg)\s+(?:anuppa|panna)\s*(?:vendam|venam|theenga|dheenga)/iu,
]

const NO_CALLS = [
  /\b(?:stop|quit)\s+(?:calling|phoning|ringing)(?:\s+(?:me|us|here|up|on|this|my|number|again|now|please|pls|any ?more))*\s*(?:[^\p{L}\s]|$)/iu,
  /\b(?:do not|don'?t|never)\s+(?:ever\s+)?(?:call|phone|ring)\s+(?:(?:me|us|here|on|this|my|number)\s+)*(?:again|any ?more|ever)\b/iu,
  /^(?:(?:no|please|pls|ok|okay|just|nahi|bhai|sir)\W+)*(?:do not|don'?t|never)\s+(?:call|phone|ring)(?:\s+(?:me|us|here|on|this|my|number|please|pls))*\W*$/iu,
  /\b(?:do not|don'?t|never)\s+(?:call|phone)\s+(?:me\s+|us\s+)?(?:or|and)\s+(?:message|msg|text|whatsapp)/iu,
  /\b(?:call|phone)\s+(?:mat|na)\s+(?:karo|kariye|karna|kijiye|karein|kare|kiya karo)\b|\b(?:call|phone)\s+karna\s+(?:band|bandh)\s+(?:karo|kar do|kijiye|kariye)\b/iu,
  /(?:कॉल|काल|फोन)\s*(?:मत|न)\s*(?:करो|करिए|करना|कीजिए|कीजिये|करें|किया करो)|(?:कॉल|काल|फोन)\s*करना\s*बंद\s*(?:करो|कर दो|कर दीजिए|करिए|कीजिए)/u,
  /(?:கால்|போன்|ஃபோன்)\s*(?:பண்ணாதீங்க|பண்ணாதீர்கள்|பண்ணாதே|பண்ண\s*(?:வேண்டாம்|வேணாம்)|செய்யாதீர்கள்|செய்யாதீங்க|செய்ய\s*(?:வேண்டாம்|வேணாம்))|(?:கூப்பிடாதீங்க|கூப்பிடாதீர்கள்|கூப்பிட\s*(?:வேண்டாம்|வேணாம்)|அழைக்காதீர்கள்|அழைக்க\s*வேண்டாம்)/u,
  /\b(?:call|phone)\s+(?:pannadh?ee?nga|pannathee?nga|panna\s+(?:vendam|venam|venaam))\b/iu,
]
const ANOTHER_WAY = /messag|\bmsg|whats ?app|\btext\b|\bchat|\binstead\b|मैसेज|मेसेज|संदेश|चैट|மெசேஜ்|சாட்/iu
const EVERY_WAY = /\b(?:or|and|ya|aur)\s+(?:message|msg|text|whatsapp)|(?:या|और)\s*(?:मैसेज|मेसेज)/iu

const asksForNoCalls = (text: string) =>
  NO_CALLS.some((pattern) => pattern.test(text)) && (!ANOTHER_WAY.test(text) || EVERY_WAY.test(text)) && !lastDay(text) && !lastSlot(text)

const PATTERNS: Partial<Record<Intent, RegExp>> = {
  address:
    /\b(?:address|pata|location|pincode|pin code)\b.*\b(?:wrong|change|changed|update|new|different|galat|badal\w*|naya|incorrect|incomplete|shifted|moved)\b|\b(?:wrong|change|update|new|different|galat|naya|incorrect)\b.*\b(?:address|pata|location|pincode)\b|\b(?:i|we|hum|main|mai|family)(?:'ve| have| had| has| just| recently| log| ab| already)*\s+(?:shifted|moved)\b|\bshift\s+(?:ho|kar)\s*(?:gay|chuk|liy|li)\p{L}*|(?<!\b(?:ghar|office)\s)\b(?:mein|me|main)\s+(?:reht|raht)[aei]\b|(?<!घर\s)में\s+रहत[ािीे]|शिफ्ट\s+(?:हो|कर)|ஷிப்ட்|குடியேறி|வீடு\s*மாறி|(?:पता|एड्रेस).*(?:गलत|बदल|नया)|(?:गलत|नया)\s*पता|(?:முகவரி|விலாசம்|அட்ரஸ்).*(?:தவறு|மாற்ற|மாறி|புதிய)/iu,
  cancel: new RegExp(
    [
      "\\b(?:never|didn'?t|did not|not|haven'?t|have not|havent)\\s+(?:order|ordered|place|placed|buy|bought)\\w*",
      '\\b(?:not|isn\'t)\\s+my\\s+order',
      '\\border\\s+(?:hi\\s+)?(?:nahi|nahin|nhi)\\s+(?:kiya|kiye|diya|ki)',
      '\\b(?:cancel|refuse|reject)(?:l?ed)?\\b(?!\\s+(?:mat|nahi|na\\b))',
      "\\b(?:don'?t|do not|dont|no longer|not)\\s+(?:want|need)\\b(?!\\s+(?:to (?:cancel|return)|online|cash))",
      '\\bnot interested\\b|\\bnot (?:required|needed)\\b|\\bno need\\b(?! (?:to|for))|\\b(?:ordered|order)\\b.*\\b(?:by mistake|accidentally|galti se)\\b|\\bgalti se\\b.*\\border\\b',
      '\\b(?:zarurat|jarurat|zaroorat|jaroorat)\\s+(?:nahi|nahin|nhi)\\b|ज़?रूरत\\s*(?:नहीं|नही)|தேவை\\s?(?:யில்லை|இல்லை|யில்ல)',
      '\\b(?:mangwaya|mangaya|manga|order kiya)\\s+(?:hi\\s+)?(?:nahi|nahin|nhi)\\b|(?:मंगवाया|मँगवाया|मंगाया|मँगाया)\\s*(?:ही\\s*)?(?:नहीं|नही)',
      '\\breturn\\s+(?:it|this|the|my|karo|kar do|kardo|order|parcel|to)\\b|\\b(?:take|send)\\s+(?:it|this)\\s+back\\b',
      '\\b(?:nahi|nahin|nhi)\\s+(?:chahiye|chaiye|chahie|lena|lunga|lungi|mangwaya|mangaya)',
      '\\b(?:wapas|vapas|waapas)\\s+(?:le|kar|bhej|karo)',
      '\\b(?:vendam|venam|vendaam)\\b|\\border\\s+(?:pannala|pannalai|seiyala)',
      'ऑर्डर\\s*(?:ही\\s*)?(?:नहीं|नही)|(?:नहीं|नही)\\s*(?:चाहिए|लेना|मंगाया|मँगाया)|रद्द|कैंसिल|वापस\\s*(?:ले|कर|भेज)',
      'ஆர்டர்\\s*(?:செய்யவில்லை|செய்யலை|பண்ணலை|பண்ணல|செய்யல|பண்ணவில்லை)|வேண்டாம்|வேணாம்|ரத்து|திருப்பி\\s*(?:அனுப்பு|எடுத்து)|\\bthirup+i\\s+(?:eduth|anupp)|கேன்சல்',
    ].join('|'),
    'iu',
  ),
  prepaid: new RegExp(
    [
      '\\bpay\\w*\\s+(?:it\\s+|now\\s+)?(?:online|now|by card|by upi|through upi|via upi|digitally)',
      '\\bonline\\s+(?:pay|payment|kar|paise|transfer|panna)',
      '\\b(?:upi|gpay|google pay|phonepe|phone pe|paytm|payment link|pay link|qr|net ?banking|prepaid|debit card|credit card|card se|link bhej\\w*|send (?:me )?(?:the |a )?link)\\b',
      '\\b(?:other|another|different) way (?:to|of) pay|फोन\\s?पे|गूगल\\s?पे|जीपे|जी पे|पेटीएम|ஜி\\s?பே|கூகுள்\\s?பே|போன்\\s?பே|பேடிஎம்',
      'ऑनलाइन|यूपीआई|पेमेंट लिंक|लिंक भेज',
      'ஆன்லைனில்|ஆன்லைன்|யுபிஐ|லிங்க்',
    ].join('|'),
    'iu',
  ),
  discount: /\b(?:(?:can|could|will|would) (?:you|u) match|(?<!(?:not|n't|dont|doesnt) )match (?:it|(?:the|that|this) price)|price match|discounts?|disc|cash ?back|coupon|offer|less price|kam (?:karo|kar do)|free delivery|sasta|(?:take|knock)\s+(?:\S+\s+){0,2}off|(?:price|rate|daam) (?:kam|less|down)|kam karke|(?:\d+|kuch|some)\s*%\s*(?:off)?|\d+\s*(?:rs|rupees|rupaye)?\s*(?:off|less|kam))\b|%|छूट|डिस्काउंट|कम करो|தள்ளுபடி|டிஸ்கவுண்ட்|குறைத்து|குறைச்ச|விலை குறை/iu,
  refund: /\brefund(?:s|ed)?\b|\bmoney back\b|\b(?:paise|paisa|payment)\s+(?:wapas|vapas|return)|\bcompensation\b|रिफंड|रिफ़ंड|(?:पैसे|पैसा)\s*वापस|ரீஃபண்ட்|ரிஃபண்ட்|பணத்தை(?:த்)?\s*திரு/iu,
  human: /\b(?:(?<!\bno )complain(?:t|ts|ing)?|shikayat|someone senior|senior person|human|real person|agent|customer care|customer support|representative|manager|supervisor|executive|call me|call back|call karo|call kar(?:o|na)?|phone karo|baat (?:karni|karna|karao|karwao|karaiye)|insaan|(?:speak|talk|chat) (?:to|with)|(?:connect|transfer) (?:me|karo|kar do|kar dijiye|pannunga)|(?:need|want) (?:a |some )?(?:person|human)|(?:live|actual) person|pesanum|pesa venum|(?:somebody|someone|anyone) call)\b|मैनेजर|कस्टमर केयर|शिकायत|புகார்|மேனேஜர்|किसी से बात|बात कर(?:नी|ना|वा)|कॉल कर|इंसान|மனுஷ|மனிதர்|யாரிடமாவது பேச|பேச வேண்டும்|அழையுங்கள்|கால் பண்ணு/iu,
  already_received: /\b(?:signed for|collected|(?<!(?:rider|boy|guy|man|courier|agent|he|they) )took) (?:it|the parcel|the order|my parcel|my order)\b(?!\s+(?:back|away|with))|\bne (?:le|rakh) (?:liya|li|lia)\b|(?:பார்சல்|ஆர்டர்|பொருள்|டெலிவரி)\s*(?:வந்துடுச்சு|வந்தாச்சு|கிடைச்சாச்சு)|\bgot (?:it|the parcel|the order|my order|my parcel) (?:already|yesterday|from|last)\b|\b(?:pehle|kal|parso)\s+(?:hi\s+)?(?:aa|mil)\s+(?:gaya|gayi|chuka|chuki)\b|(?:मिल|आ)\s*(?:चुका|चुकी)|(?:கிடைச்சிரு|வந்திரு|கிடைச்சு|வந்துரு|கிடைத்துவிட்ட|வந்துவிட்ட)|\b(?:already|have|i've|has)\s+(?:been\s+)?(?:received|got|delivered)\b|\breceived (?:it|the order|my order|the parcel)\b|\bmil (?:gaya|gayi|chuka)(?: hai)? (?:mujhe|already|tha|pehle)\b|\b(?:mujhe|already|pehle hi) mil (?:gaya|gayi|chuka)\b|\b(?:order|parcel|package|samaan|delivery)\s+(?:to\s+)?(?:mil (?:gaya|gayi|chuka)|aa gaya|ho gay[ai])\b|(?:ऑर्डर|पार्सल|सामान)\s*(?:तो\s*)?(?:मिल|आ)\s*(?:गया|चुका)|(?:பார்சல்|ஆர்டர்)\s*(?:கிடைத்து|வந்து)\s*விட்டது/iu,
  already_paid: /\bi(?:'ve| have)? (?:already )?paid\b|\b(?:amount|money|payment|paise|paisa)\b[^.!?]{0,20}\b(?:debited|deducted|kat (?:gaye|gaya|chuke))\b|(?:पैसे|पेमेंट)[^।.!?]{0,30}(?:कट गए|दे दिए|दे चुक|कर दिया|कर चुक)|\b(?:already|have|i've)\s+(?:already\s+)?paid\b|\bpayment (?:is )?(?:done|kar diya|ho gaya|already done)\b|\b(?:paise|paisa)\s+(?:de diye|de diya|bhej diye)\b|(?:पैसे|भुगतान)\s*(?:दे|कर)\s*(?:दिए|दिया)|பணம்\s*(?:கட்டி|செலுத்தி)\s*விட்டேன்/iu,
  off_topic: /\b(?:cricket|match|score|ipl|football|weather|mausam|movie|film|song|joke|recommend|suggest a|news|president|prime minister|capital of|horoscope|stock market|bitcoin|recipe|homework|poem|(?:good|accha|acha|best|badiya)\s+(?:phone|mobile|laptop|tv))\b|मैच|क्रिकेट|मौसम|फ़िल्म|फिल्म|चुटकुला|மேட்ச்|கிரிக்கெட்|வானிலை|சினிமா|படம்|ஜோக்/iu,
  thanks: /\b(?:thanks|thank you|thankyou|thx|dhanyavaad|dhanyawad|shukriya|nandri)\b|धन्यवाद|शुक्रिया|நன்றி/iu,
  wants_delivery: /\b(?:need|want|deliver|delivery|send|bring|bhejo)\b[^.!?]{0,30}\b(?:at the earliest|asap|as soon as possible)\b|\barrange (?:the |a |my )?(?:re-?)?delivery\b|\b(?:i|yes)\s+(?:do\s+|still\s+)*(?:want|need)\s+(?:it|this|the|my)\b|\bwant (?:it|the order|my order|delivery)\b|\b(?:deliver|send|bring|bhej|bhejo|bhej do|redeliver|try)\s*(?:it|again|karo|kar do|do|phir se|dobara)\b|(?<!nahi |nahin |nhi )\bchahiye\b|\btry (?:it )?(?:once more|one more time|again)\b|\b(?:venum|vendum)\b|(?<!नहीं |नही )चाहिए|भेज (?:दो|दीजिए|दीजिये)|வேண்டும்|வேணும்|அனுப்புங்கள்/iu,
  no_landmark: /\b(?:no|not any|koi)\s+(?:landmark|nearby)|\blandmark\s+(?:nahi|nahin|nhi|illai|illa|no)\b|\bno landmark\b|लैंडमार्क\s*(?:नहीं|कुछ नहीं)|லேண்ட்மார்க்\s*இல்லை/iu,
}

const NOT_PREPAID = /\b(?:no|not|don'?t|dont|nahi|nahin|without)\s+(?:want\s+to\s+)?(?:pay\s+)?(?:online|upi|prepaid)|\b(?:online|upi)\s+(?:payment\s+)?(?:nahi|nahin|nhi|mat)\b|ऑनलाइन\s*(?:नहीं|नही)|ஆன்லைன்\S*\s*(?:வேண்டாம்|முடியாது)|\bcash (?:hi|only|ready|dunga|dungi|se)\b/iu
const DO_NOT_CANCEL = /\b(?:don'?t|do not|dont)\s+(?:\S+\s+){0,2}(?:send|take)\s+(?:it|this|my \S+)\s+back\b|\b(?:don'?t|do not|dont|not)\s+(?:want to\s+)?(?:cancel|return)|\bcancel\s+(?:mat|nahi|na)\b|कैंसिल\s*(?:मत|नहीं)|रद्द\s*(?:मत|नहीं)|ரத்து\s*செய்யாதீ/iu
const NOT_ORDERED = /order\w*.*(?:nahi|nahin|nhi|pannala)|(?:never|didn'?t|did not|not|haven'?t)\s+(?:order|place|buy|bought)|not my order|ऑर्डर\s*(?:ही\s*)?नहीं|ஆர்டர்\s*(?:செய்யவில்லை|செய்யலை|பண்ணலை|பண்ணவில்லை)/iu

const ABUSE =
  /\b(?:idiots?|stupid|useless|morons?|fools?|bloody|bastards?|bullshit|shit|f+u+c+k\w*|a+sshole|dumb|pathetic|nonsense|rascals?|scoundrel|go to hell|to hell|worst (?:company|service)|shut up|get lost|clowns?|jokers?|cheaters?|bekaa?r|pagal|paagal|bewakoof|bevkoof|chutiy\w*|madarch\w*|bhench\w*|behench\w*|bhosd\w*|bsdk|mc|bc|haraam\w*|harami|kutt[ae]|kamin[ae]|saal[ae]|gadh[ae]|ullu|nikamm[ae]|faltu|dima+g (?:mat|kharab|khar)|pareshan (?:mat|kar)|waste of time|wasting my time|leave me alone|loosu|muttal|naaye)\b|बेकार|पागल|बेवकूफ|बेवक़ूफ़|परेशान (?:मत|कर)|हरामी|कुत्ते|कमीने|साले|गधे|निकम्मे|दिमाग\s*(?:मत|खराब)|பயனற்ற\S*|தொல்லை|முட்டாள்\S*|லூசு|நாயே|பைத்திய\S*|கேவலமான/iu

const YES = /^(?:yes+|yeah|yep|yup|ya|y|ok|okay|okk|k|sure|correct|right|confirm(?:ed)?|done|perfect|great|fine|good|exactly|absolutely|haa+n?|han|ha|ji|theek|thik|thk|sahi|bilkul|pakka|aama+|aam|seri|sari|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ஆம்|ஆமா|ஆமாம்|ஆமாங்க|சரி|சரிங்க|👍|👌|✅)(?![\p{L}\p{M}])/iu
const YES_ANYWHERE = /\b(?:that(?:'?s| is) (?:right|correct|fine)|works for me|looks good|go (?:ahead|for it)|sahi hai|theek hai|thik hai|kar do|confirm)\b|सही है|ठीक है|சரி(?:தான்|யானது)?/iu
const NO = /^(?:no|nope|nah|not|na|naa|nahi|nahin|nhi|illa|illai|wrong|galat|नहीं|नही|ना|गलत|இல்லை|இல்லைங்க|இல்ல|தவறு|வேண்டாம்|வேணாம்)(?![\p{L}\p{M}])/iu
const NO_ANYWHERE = /\b(?:not (?:correct|right|okay|ok)|incorrect|is wrong|galat hai|sahi nahi|theek nahi|not like that|not that one|change it)\b|गलत है|सही नहीं|தவறு|தப்பா|சரியில்லை/iu

const QUESTIONS: [RegExp, QuestionTopic][] = [
  [/\bwho (?:are|is) (?:you|this)|\bkaun (?:ho|hai|bol)|\byaar(?:u|unga)? (?:neenga|pesur)|आप कौन|कौन (?:हो|हैं|बोल)|யார் நீங்கள்|நீங்கள் யார்|\b(?:are you a|is this a) (?:bot|robot|human)|\b(?:scam|fraud|fake|genuine|legit)\b|फ्रॉड|धोखा|மோசடி/iu, 'who'],
  [/\b(?:which|what) (?:order|item|product|parcel)|\bwhat (?:is|was) (?:this|it|the order)|\bwhat did i order|\bwhat(?:'s| is) (?:in|inside)\b|\b(?:kaun ?sa|konsa|kya)\s+(?:order|saman|samaan|parcel|item)|कौन सा (?:ऑर्डर|सामान|पार्सल)|எந்த (?:ஆர்டர்|பொருள்|பார்சல்)|\bentha order/iu, 'order'],
  [/\bhow much\b|\b(?:extra|delivery|additional|any) (?:charges?|fees?|cost)\b|\bwhat (?:is the )?(?:amount|price|total)|\b(?:kitna|kitne)\b|कितना|कितने|எவ்வளவு|\bevlo\b|\bevvalavu\b/iu, 'amount'],
  [/\bwhy\b.*\b(?:not|fail|deliver|didn)|\bwhat happened|\bkyun?\b.*\b(?:nahi|deliver|aaya)|क्यों|ஏன்/iu, 'why'],
  [/\bwhen (?:will|can|would|is)\b|\bkab (?:tak|aayega|aaega|milega|deliver)|कब (?:तक|आएगा|मिलेगा)|எப்போது வரும்|எப்ப வரும்/iu, 'when'],
]

function lastDay(text: string): DayRef | null {
  const found: { at: number; end: number; ref: DayRef }[] = []
  const add = (match: RegExpMatchArray, ref: DayRef) => {
    const at = match.index!
    const end = at + match[0].length
    if (!found.some((f) => at < f.end && end > f.at)) found.push({ at, end, ref })
  }
  for (const [pattern, days] of DAY_WORDS.slice(0, 1)) for (const m of text.matchAll(pattern)) add(m, { kind: 'offset', days })
  for (const pattern of RELATIVE_DAYS)
    for (const m of text.matchAll(pattern)) {
      const days = NUMBER_WORDS[m[1]!.toLowerCase()] ?? Number(m[1])
      if (Number.isFinite(days)) add(m, { kind: 'offset', days })
    }
  for (const [pattern, days] of DAY_WORDS.slice(1)) for (const m of text.matchAll(pattern)) add(m, { kind: 'offset', days })
  WEEKDAYS.forEach((pattern, weekday) => {
    for (const m of text.matchAll(pattern)) add(m, { kind: 'weekday', weekday })
  })
  DATE_PATTERNS.forEach((pattern, index) => {
    for (const m of text.matchAll(pattern)) {
      const month =
        index === 0 ? monthNumber(m[2]!) : index === 3 ? Number(m[2]) : null
      if (month !== null && (month < 1 || month > 12)) continue
      add(m, { kind: 'date', day: Number(m[1]), month })
    }
  })
  found.sort((a, b) => a.at - b.at)
  return found.at(-1)?.ref ?? null
}

function monthNumber(name: string): number {
  if (name === 'दिसंबर' || name === 'டிசம்பர்') return 12
  if (name === 'जनवरी' || name === 'ஜனவரி') return 1
  return MONTH_INDEX.indexOf(name.slice(0, 3).toLowerCase()) + 1
}

function lastSlot(text: string): Slot | null {
  const found: { at: number; slot: Slot }[] = []
  for (const [pattern, slot] of SLOT_WORDS) for (const m of text.matchAll(pattern)) found.push({ at: m.index!, slot })
  if (found.length > 0) return found.sort((a, b) => a.at - b.at).at(-1)!.slot
  const clock = [...text.matchAll(CLOCK)].at(-1) ?? [...text.matchAll(BARE_HOUR)].at(-1)
  if (!clock) return null
  const hour = Number(clock[1])
  if (hour > 23) return null
  const suffix = clock[2]!.toLowerCase()
  const isBefore = /(?:before|by|se pehle|तक|से पहले|முன்)\s*$/iu.test(text.slice(0, clock.index)) || /^\s*(?:se pehle|से पहले|tak|तक|க்கு முன்)/iu.test(text.slice(clock.index! + clock[0].length))
  let h = hour
  if (suffix.startsWith('p') && hour < 12) h += 12
  else if (!suffix.startsWith('a') && hour >= 1 && hour <= 7) h += 12
  if (isBefore) h -= 1
  if (h < 12) return 'morning'
  if (h < 16) return 'afternoon'
  return 'evening'
}

const withoutNukta = (text: string) => text.normalize('NFD').replace(/\u093c/g, '').normalize('NFC')

export function isOptOut(message: string): boolean {
  const text = withoutNukta(message)
  const bare = text.replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim()
  return OPT_OUT_EXACT.test(bare) || OPT_OUT_PHRASES.some((pattern) => pattern.test(text)) || asksForNoCalls(text)
}

export type RuleReading = Omit<Understanding, 'lang' | 'address' | 'source'>

export function readWithRules(text: string, now: Date): RuleReading {
  text = withoutNukta(text)
  const intents = new Set<Intent>()
  let timeText = text.replace(GREETING, ' ')
  for (const pattern of NEGATED_TIME) timeText = timeText.replace(pattern, ' ')

  const arrived = PATTERNS.already_received!.test(text)
  const day = arrived ? null : lastDay(timeText)
  const slot = arrived ? null : lastSlot(timeText)
  const anySlot = !arrived && has(timeText, ANY_SLOT)
  if (day || slot || anySlot) intents.add('reschedule')
  if (isOptOut(text)) intents.add('opt_out')
  if (ABUSE.test(text)) intents.add('abuse')

  for (const [intent, pattern] of Object.entries(PATTERNS) as [Intent, RegExp][]) {
    if (pattern.test(intent === 'cancel' ? timeText : text)) intents.add(intent)
  }
  if (SAME_ADDRESS.test(text)) {
    intents.add('address_correct')
    intents.delete('address')
  }
  if (DO_NOT_CANCEL.test(text)) {
    intents.delete('cancel')
    intents.add('wants_delivery')
  }
  if (intents.has('prepaid') && (NOT_PREPAID.test(text) || intents.has('already_paid'))) intents.delete('prepaid')
  if (intents.has('opt_out')) intents.delete('cancel')
  if (intents.has('cancel')) intents.delete('wants_delivery')
  if (intents.has('refund') && /(?:paise|paisa|पैसे|पैसा|பணத்தை)/iu.test(text) && !/order|cancel|chahiye|चाहिए|वापस ले/iu.test(text)) intents.delete('cancel')

  let question: QuestionTopic | null = null
  if (!intents.has('off_topic')) {
    question = QUESTIONS.find(([pattern]) => pattern.test(text))?.[1] ?? null
    if (question && !(question === 'when' && day)) intents.add('question')
    else question = null
  }

  if (intents.has('already_paid') || intents.has('already_received')) intents.delete('prepaid')

  const start = text.replace(/^(?:[^\p{L}\p{M}\p{N}👍👌✅]+|(?:hm+|um+|oh|arre|are|अरे|haan to)\b)+/iu, '')
  if (NO.test(start) || NO_ANYWHERE.test(text)) intents.add('deny')
  else if (YES.test(start) || YES_ANYWHERE.test(text)) intents.add('confirm')

  if (intents.has('discount') || intents.has('refund')) intents.delete('confirm')

  return {
    intents,
    date: day ? resolveDay(day, now) : null,
    slot,
    anySlot,
    cancelReason: intents.has('cancel') ? (NOT_ORDERED.test(text) ? 'not_ordered' : 'not_wanted') : null,
    question,
  }
}

const ABOUT_MESSAGES = /messag|\bcall(?:s|ing)?\b|कॉल|கால் பண்ண|\bmsgs?\b|\btext(?:s|ing)?\b|\bsms\b|whats ?app|\bping|\bcontact|\bnumber\b|\blist\b|unsubscribe|\bspam|notif|मैसेज|संदेश|मेसेज|नंबर|संपर्क|மெசேஜ்|செய்தி|நம்பர்|எண்ணை|அனுப்ப|தொடர்பு/iu
const STOP_WORD = /\b(?:stop|quit|no more|don'?t|do not|never|delete|remove|lose|end|unsubscribe|band|mat|bandh|hata\w*|vendam|venda)\b|बंद|मत|हटा|வேண்டாம்|நிறுத்து|அனுப்பாதீ|பண்ணாதீ|செய்யாதீ|நீக்கு/iu
const LEAVE_ALONE = /\bleave me alone\b/iu

export const onlyStopsTheRider = (text: string) => STOP_THE_RIDER.test(text) && !isOptOut(text)

export const asksToStopMessages = (text: string) =>
  LEAVE_ALONE.test(text) || (ABOUT_MESSAGES.test(text) && STOP_WORD.test(text))

const REFUSAL = /\b(?:no|not|cannot|can'?t|don'?t|unable|nahi|nahin|nhi)\b|नहीं|नही|முடியாது|இல்லை/iu
const MONEY_OFFER =
  /\b(?:percent|per cent|pct)\s*(?:off|less|discount)\b|\bwaive|\bcompensat|\breimburs|\bspecial (?:price|rate|deal)\b|\bkam (?:kar|kr)\b|\b(?:paise|paisa)\s+(?:lauta|vaapas|waapas)|\bchho+t\b|मुआवज़ा|मुआवजा|कैशबैक|कूपन|मुफ़्त डिलीवरी|मुफ्त डिलीवरी|பணம்\s*திரும்ப|இலவச டெலிவரி|கேஷ்பேக்|கூப்பன்/iu
const NO_CHARGE = /\b(?:no|zero|without(?: any)?|won'?t|not)\s+(?:be\s+)?(?:(?:extra|delivery|shipping|cod)\s+)?(?:charg\w*|fees?)\b/iu
const CLAUSE = /[.!?;,\n।]+|\b(?:but|however|instead|lekin|magar|par|and|aur)\b|लेकिन|मगर|और|ஆனால்/iu

export const promisesMoney = (text: string) =>
  text
    .split(CLAUSE)
    .some(
      (clause) =>
        NO_CHARGE.test(clause) ||
        ((PATTERNS.discount!.test(clause) || PATTERNS.refund!.test(clause) || MONEY_OFFER.test(clause)) && !REFUSAL.test(clause)),
    )

const FILLER = word(
  [
    "i|i'm|im|i'll|i'd|me|my|mine|we|us|you|u|ur|your|it|its|it's|the|a|an|this|that|is|am|are|be|will|would|can|could|to|for|at|in|on|by|of|and|so|then|just|only|please|plz|pls|kindly|hi|hello|hey|sir|madam|bro|dear",
    'deliver|delivery|send|bring|come|order|parcel|package|product|item|day|time|slot|date|works?|fine|good|great|best|home|house|available|free|again|now|also|too|with|from|here|there|have|do|get|give|like|want|need|make|day|confirm|actually|well|um|uh|possible|suits|convenient|sometime|around',
    'main|mai|mujhe|mera|meri|mere|hum|hame|aap|ap|ko|ka|ki|ke|se|me|mein|par|pe|hai|hain|ho|hoon|hu|hoga|ye|yeh|woh|wo|to|toh|hi|bhi|aur|kar|karo|kardo|karna|do|dena|dijiye|dijie|de|bhej|bhejo|bhejna|bhejiye|bhejdo|aana|aao|aaiye|aa jana|deliver|rahega|chalega|theek|bhai|bhaiya|ji|na|wala|baad|tak|ghar|phir|(?:le|lekar|le kar) (?:aana|aao|aaiye|aaiyega|aa jana|aa jaiye|aa jaiyega)|la (?:do|dena|dijiye)|aaiyega|aa (?:jao|jaiye|jaiyega)|kijiye|kariye|kar dijiye|dijiyega|sakte|achha|accha|samay',
    'मैं|मुझे|मेरा|मेरी|मेरे|हम|हमें|आप|को|का|की|के|से|में|पर|है|हैं|हो|हूँ|यह|ये|वह|तो|ही|भी|और|कर|करो|करना|दो|देना|दें|दीजिए|दीजिये|भेज|भेजो|भेजना|भेजिए|भेजें|आना|आइए|डिलीवर|डिलीवरी|ऑर्डर|पार्सल|सामान|घर|बाद|तक|ठीक|रहेगा|रहेगी|कृपया|जी|फिर|दोबारा|(?:ले|लेकर|ले कर) (?:आना|आओ|आइए|आइये|आइएगा|आ जाना|आ जाइए|आ जाइएगा)|ला (?:दो|देना|दीजिए)|आओ|आइये|आइएगा|आ (?:जाना|जाओ|जाइए|जाइएगा)|कीजिए|दीजिएगा|सकते|अच्छा|समय|टाइम|दिन|वाला|मेन',
    'நான்|எனக்கு|என்|நீங்கள்|அது|இது|தான்|ஓகே|ஆர்டர்|பார்சல்|டெலிவரி|டெலிவர்|அனுப்பு|அனுப்புங்க|அனுப்புங்கள்|அனுப்பவும்|கொண்டு|வாங்க|வாருங்கள்|செய்யுங்கள்|பண்ணுங்க|செய்யவும்|வரலாம்|தயவுசெய்து|மீண்டும்|வீட்டில்|இருப்பேன்|கொண்டாங்க|எடுத்துட்டு|எடுத்துக்கிட்டு|வந்து|வந்தா|குடுங்க|கொடுங்க|குடுத்துடுங்க|அனுப்பிடுங்க|வரட்டும்|இருக்கேன்|நேரம்|டைம்|நாள்|நாங்க|எங்க|வீட்டுல|வீட்ல|கொஞ்சம்|போதும்|நல்லது|enakku|anuppunga|vaanga|pannunga|ungal|naan|la|ku',
  ].join('|'),
)
const KNOWN = [
  ...DAY_WORDS.map(([pattern]) => pattern),
  ...RELATIVE_DAYS,
  ...WEEKDAYS,
  ...DATE_PATTERNS,
  ...SLOT_WORDS.map(([pattern]) => pattern),
  CLOCK,
  ANY_SLOT,
  ...Object.values(PATTERNS),
  ...QUESTIONS.map(([pattern]) => pattern),
  YES_ANYWHERE,
  NO_ANYWHERE,
].map((pattern) => new RegExp(pattern.source, 'giu'))

export function isEverydayWord(text: string): boolean {
  let left = withoutNukta(text)
  for (const pattern of [...KNOWN, FILLER]) left = left.replace(pattern, ' ')
  return !/[\p{L}\p{N}]/u.test(left)
}

const COMMITS = new Set<Intent>(['confirm', 'deny', 'reschedule', 'wants_delivery', 'prepaid', 'cancel', 'thanks', 'no_landmark'])

export function explainsEveryWord(message: string, reading: RuleReading): boolean {
  const { intents } = reading
  if (intents.size === 0 || [...intents].some((intent) => !COMMITS.has(intent))) return false
  if (intents.has('deny') && (intents.has('reschedule') || intents.has('confirm'))) return false
  if (intents.has('cancel') && [...intents].some((intent) => intent !== 'cancel' && intent !== 'deny')) return false
  let left = withoutNukta(message).trim().replace(YES, ' ').replace(NO, ' ')
  for (let i = 0; i < 3 && intents.has('confirm'); i += 1) left = left.replace(/^[^\p{L}\p{M}\p{N}]+/u, '').replace(YES, ' ')
  for (const pattern of KNOWN) left = left.replace(pattern, ' ')
  left = left.replace(FILLER, ' ').replace(/\[[A-Z_]+\]/g, ' ')
  return !/[\p{L}\p{N}]/u.test(left)
}
