import type { BrandConfig } from '../brands'
import type { Lang, NdrEvent, Slot } from '../types'
import { bookableDates } from './dates'
import { type AgentState, openSlots } from './policy'
import { formatDate, formatSlot } from './replies'
import type { Intent, Understanding } from './understanding'

type Text = Record<Lang, string>

interface Meaning {
  intents: Intent[]
  date?: string
  slot?: Slot
}
export interface Option {
  label: string
  text: string
  means: Meaning
}
export interface ChatOptions {
  buttons: Option[]
  days: { label: string; slots: Option[] }[]
  addressForm: boolean
}

export const MAX_BUTTONS = 3
export const MAX_LABEL = 20

const BUTTON = {
  yes: { en: 'Yes, correct', hinglish: 'Haan, sahi hai', hi: 'हाँ, सही है', ta: 'ஆம், சரி' },
  change: { en: 'No, change it', hinglish: 'Nahi, badalna hai', hi: 'नहीं, बदलना है', ta: 'இல்லை, மாற்றுங்கள்' },
  cancel: { en: "I don't want it", hinglish: 'Mujhe nahi chahiye', hi: 'मुझे नहीं चाहिए', ta: 'எனக்கு வேண்டாம்' },
  pay: { en: 'Pay online', hinglish: 'Online pay karna hai', hi: 'ऑनलाइन भुगतान', ta: 'ஆன்லைனில் பணம்' },
  noLandmark: { en: 'No landmark', hinglish: 'Landmark nahi hai', hi: 'लैंडमार्क नहीं है', ta: 'லேண்ட்மார்க் இல்லை' },
  sameAddress: { en: 'Address is correct', hinglish: 'Address sahi hai', hi: 'पता सही है', ta: 'முகவரி சரி' },
} satisfies Record<string, Text>

const MEANS: Record<keyof typeof BUTTON, Intent> = {
  yes: 'confirm',
  change: 'deny',
  cancel: 'cancel',
  pay: 'prepaid',
  noLandmark: 'no_landmark',
  sameAddress: 'address_correct',
}

export const CHAT_UI: Record<Lang, Record<string, string>> = {
  en: {
    call: 'Call', calling: 'is calling you', callNote: 'Automated call about your delivery', accept: 'Answer', decline: 'Not now', connecting: 'Connecting…', allowMic: 'Please allow the microphone', speaking: 'Speaking…', listening: 'Listening. Go ahead', thinking: 'One moment…', muted: 'Your microphone is off', typeIt: 'Please fill in the address. The microphone is off', noMic: 'No microphone. Tap or type, and I will keep talking', tryTyping: 'I could not hear that. Please tap or type', mute: 'Turn microphone off', unmute: 'Turn microphone on', hangUp: 'End call', notStored: 'Your voice becomes text. The sound is not kept.', byVoice: 'Said on the call',
    placeholder: 'Type a message', pick: 'Choose day and time', fill: 'Fill in address', more: 'or type your answer', typing: 'typing…', automated: 'Automated assistant',
    person: 'You are chatting with a person', personAsk: 'Talk to a person', personText: 'I want to talk to a person', optedOut: 'You have opted out. We will not message you again.',
    house: 'House or flat number, building', street: 'Street or area', landmark: 'Landmark nearby (if any)', pincode: 'Pincode', pincodeWrong: 'A pincode has 6 digits', personNote: 'A team member will reply here. It may take some time.', offline: 'No connection. Trying again…', send: 'Send', close: 'Close', listen: 'Listen',
    failed: 'Not delivered yet', booked: 'Coming', returning: 'Going back to the brand', paid: 'Payment link sent',
  },
  hinglish: {
    call: 'Call karein', calling: 'ka call aa raha hai', callNote: 'Aapki delivery ke baare mein automated call', accept: 'Uthayein', decline: 'Abhi nahi', connecting: 'Call lag raha hai…', allowMic: 'Please mic allow karein', speaking: 'Bol rahe hain…', listening: 'Sun rahe hain. Boliye', thinking: 'Ek second…', muted: 'Aapka mic band hai', typeIt: 'Address bhar dijiye. Mic band hai', noMic: 'Mic nahi mila. Tap karein ya likhein, main bolta rahunga', tryTyping: 'Awaaz nahi aayi. Please tap karein ya likhein', mute: 'Mic band karein', unmute: 'Mic chalu karein', hangUp: 'Call kaatein', notStored: 'Aapki awaaz text ban jaati hai. Recording nahi rakhi jaati.', byVoice: 'Call par kaha',
    placeholder: 'Message likhein', pick: 'Din aur time chunein', fill: 'Address bharein', more: 'ya khud likhein', typing: 'typing…', automated: 'Automated assistant',
    person: 'Aap team member se baat kar rahe hain', personAsk: 'Kisi se baat karein', personText: 'Mujhe kisi insaan se baat karni hai', optedOut: 'Aap opt out ho gaye hain. Hum aapko dobara message nahi karenge.',
    house: 'Ghar ya flat number, building', street: 'Gali ya area', landmark: 'Paas ka landmark (agar ho)', pincode: 'Pincode', pincodeWrong: 'Pincode mein 6 number hote hain', personNote: 'Hamari team ka koi member yahin reply karega. Ismein thoda samay lag sakta hai.', offline: 'Connection nahi hai. Phir se koshish ho rahi hai…', send: 'Bhejein', close: 'Band karein', listen: 'Sunein',
    failed: 'Abhi deliver nahi hua', booked: 'Aa raha hai', returning: 'Brand ko wapas ja raha hai', paid: 'Payment link bheja gaya',
  },
  hi: {
    call: 'कॉल करें', calling: 'का कॉल आ रहा है', callNote: 'आपकी डिलीवरी के बारे में ऑटोमेटेड कॉल', accept: 'उठाएँ', decline: 'अभी नहीं', connecting: 'कॉल लग रहा है…', allowMic: 'कृपया माइक की अनुमति दें', speaking: 'बोल रहे हैं…', listening: 'सुन रहे हैं। बोलिए', thinking: 'एक सेकंड…', muted: 'आपका माइक बंद है', typeIt: 'कृपया पता भरें। माइक बंद है', noMic: 'माइक नहीं मिला। टैप करें या लिखें, मैं बोलता रहूँगा', tryTyping: 'आवाज़ नहीं आई। कृपया टैप करें या लिखें', mute: 'माइक बंद करें', unmute: 'माइक चालू करें', hangUp: 'कॉल काटें', notStored: 'आपकी आवाज़ टेक्स्ट बन जाती है। रिकॉर्डिंग नहीं रखी जाती।', byVoice: 'कॉल पर कहा',
    placeholder: 'संदेश लिखें', pick: 'दिन और समय चुनें', fill: 'पता भरें', more: 'या खुद लिखें', typing: 'लिख रहे हैं…', automated: 'ऑटोमेटेड असिस्टेंट',
    person: 'आप हमारी टीम से बात कर रहे हैं', personAsk: 'किसी से बात करें', personText: 'मुझे किसी इंसान से बात करनी है', optedOut: 'आपको सूची से हटा दिया गया है। हम आपको दोबारा संदेश नहीं भेजेंगे।',
    house: 'घर या फ्लैट नंबर, बिल्डिंग', street: 'गली या इलाका', landmark: 'पास का लैंडमार्क (अगर हो)', pincode: 'पिनकोड', pincodeWrong: 'पिनकोड में 6 अंक होते हैं', personNote: 'हमारी टीम का कोई सदस्य यहीं जवाब देगा। इसमें थोड़ा समय लग सकता है।', offline: 'कनेक्शन नहीं है। फिर से कोशिश हो रही है…', send: 'भेजें', close: 'बंद करें', listen: 'सुनें',
    failed: 'अभी डिलीवर नहीं हुआ', booked: 'आ रहा है', returning: 'ब्रांड को वापस जा रहा है', paid: 'भुगतान लिंक भेजा गया',
  },
  ta: {
    call: 'அழைக்கவும்', calling: 'அழைக்கிறது', callNote: 'உங்கள் டெலிவரி பற்றிய தானியங்கி அழைப்பு', accept: 'எடுக்கவும்', decline: 'இப்போது வேண்டாம்', connecting: 'இணைக்கிறது…', allowMic: 'மைக்கை அனுமதிக்கவும்', speaking: 'பேசுகிறார்…', listening: 'கேட்கிறேன். சொல்லுங்கள்', thinking: 'ஒரு நிமிடம்…', muted: 'உங்கள் மைக் அணைந்துள்ளது', typeIt: 'முகவரியை நிரப்பவும். மைக் அணைந்துள்ளது', noMic: 'மைக் இல்லை. தட்டவும் அல்லது எழுதவும், நான் தொடர்ந்து பேசுவேன்', tryTyping: 'சரியாகக் கேட்கவில்லை. தட்டவும் அல்லது எழுதவும்', mute: 'மைக்கை அணை', unmute: 'மைக்கை இயக்கு', hangUp: 'அழைப்பை முடி', notStored: 'உங்கள் குரல் எழுத்தாக மாறும். பதிவு சேமிக்கப்படாது.', byVoice: 'அழைப்பில் சொன்னது',
    placeholder: 'செய்தியை எழுதுங்கள்', pick: 'நாள், நேரம் தேர்வு', fill: 'முகவரி நிரப்பவும்', more: 'அல்லது நீங்களே எழுதுங்கள்', typing: 'எழுதுகிறார்…', automated: 'தானியங்கி உதவியாளர்',
    person: 'எங்கள் குழுவுடன் பேசுகிறீர்கள்', personAsk: 'ஒருவரிடம் பேசவும்', personText: 'ஒரு மனிதரிடம் பேச வேண்டும்', optedOut: 'நீங்கள் விலகிவிட்டீர்கள். இனி செய்தி அனுப்ப மாட்டோம்.',
    house: 'வீட்டு எண், கட்டிடம்', street: 'தெரு அல்லது பகுதி', landmark: 'அருகிலுள்ள அடையாளம் (இருந்தால்)', pincode: 'பின்கோடு', pincodeWrong: 'பின்கோடு 6 இலக்கங்கள்', personNote: 'எங்கள் குழுவில் ஒருவர் இங்கேயே பதிலளிப்பார். இதற்குச் சிறிது நேரம் ஆகலாம்.', offline: 'இணைப்பு இல்லை. மீண்டும் முயல்கிறது…', send: 'அனுப்பு', close: 'மூடு', listen: 'கேளுங்கள்',
    failed: 'இன்னும் டெலிவரி ஆகவில்லை', booked: 'வருகிறது', returning: 'பிராண்டுக்குத் திரும்புகிறது', paid: 'கட்டண இணைப்பு அனுப்பப்பட்டது',
  },
}

export function optionsFor(state: AgentState, ndr: NdrEvent, brand: BrandConfig, lang: Lang, now: Date): ChatOptions {
  const button = (key: keyof typeof BUTTON): Option => ({ label: BUTTON[key][lang], text: BUTTON[key][lang], means: { intents: [MEANS[key]] } })
  const allows = (action: BrandConfig['allowedActions'][number]) => brand.allowedActions.includes(action)
  const time = (date: string, slot: Slot): Option => ({ label: capital(formatSlot(slot, lang)), text: `${formatDate(date, lang)}, ${formatSlot(slot, lang)}`, means: { intents: ['reschedule'], date, slot } })
  const days = () =>
    bookableDates(now)
      .map((date) => ({ label: formatDate(date, lang), slots: openSlots(date, now).map((slot) => time(date, slot)) }))
      .filter((day) => day.slots.length > 0)
  const offer = (buttons: Option[], more: Partial<ChatOptions> = {}): ChatOptions => ({ buttons: buttons.slice(0, MAX_BUTTONS), days: [], addressForm: false, ...more })
  const cancel = allows('rto') ? [button('cancel')] : []

  switch (state.awaiting) {
    case 'confirm':
      return offer([button('yes'), button('change')])
    case 'need': {
      const pay = ndr.reason_code === 'COD_NOT_READY' && allows('prepaid') && !state.done.prepaid ? [button('pay')] : []
      return offer([...pay, ...cancel], { days: days(), addressForm: ndr.reason_code === 'ADDRESS_ISSUE' && allows('address') })
    }
    case 'slot': {
      const { date, slot } = state.draft
      if (date && !slot) return offer(openSlots(date, now).map((open) => time(date, open)))
      return offer([], { days: slot ? days().map((day) => ({ ...day, slots: day.slots.filter((option) => option.means.slot === slot) })).filter((day) => day.slots.length > 0) : days() })
    }
    case 'address':
      return offer([button('sameAddress')], { addressForm: allows('address') })
    case 'landmark':
      return offer([button('noLandmark')])
    case 'nothing':
      return state.done.rto ? offer([]) : offer([], { days: days() })
    default:
      return offer([])
  }
}

export function readTap(text: string, options: ChatOptions | null, lang: Lang): Understanding | null {
  const person: Option = { label: '', text: CHAT_UI[lang].personText!, means: { intents: ['human'] } }
  const tapped = [person, ...(options?.buttons ?? []), ...(options?.days ?? []).flatMap((day) => day.slots)].find((option) => option.text === text.trim())
  if (!tapped) return null
  const { intents, date = null, slot = null } = tapped.means
  return { intents: new Set(intents), lang, date, slot, anySlot: false, address: null, cancelReason: null, question: null, source: 'tap' }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
