import { readFileSync } from 'node:fs'
import { weekday } from '../agent/dates'
import type { ReplyKey, Say } from '../agent/replies'
import type { NdrEvent, Slot } from '../types'

export const VOICE_LANGS = ['en', 'hi', 'ta'] as const
export type VoiceLang = (typeof VOICE_LANGS)[number]
type Line = Record<VoiceLang, string>

export const voiceLang = (language: string): VoiceLang => (language === 'hinglish' ? 'hi' : (language as VoiceLang))

interface Item extends Line {
  hiAbout: string
}
const ITEMS: Record<string, Item> = {
  Trimmer: { en: 'your trimmer', hi: 'आपका ट्रिमर', hiAbout: 'आपके ट्रिमर', ta: 'உங்க ட்ரிம்மர்' },
  'Cotton T-shirt': { en: 'your cotton T-shirt', hi: 'आपकी कॉटन टी-शर्ट', hiAbout: 'आपकी कॉटन टी-शर्ट', ta: 'உங்க காட்டன் டி-ஷர்ட்' },
  'Face wash': { en: 'your face wash', hi: 'आपका फ़ेस वॉश', hiAbout: 'आपके फ़ेस वॉश', ta: 'உங்க ஃபேஸ் வாஷ்' },
  'Wireless earbuds': { en: 'your wireless earbuds', hi: 'आपके वायरलेस ईयरबड्स', hiAbout: 'आपके वायरलेस ईयरबड्स', ta: 'உங்க வயர்லெஸ் இயர்பட்ஸ்' },
  Pillow: { en: 'your pillow', hi: 'आपका तकिया', hiAbout: 'आपके तकिये', ta: 'உங்க தலையணை' },
  Kurta: { en: 'your kurta', hi: 'आपका कुर्ता', hiAbout: 'आपके कुर्ते', ta: 'உங்க குர்தா' },
  Lipstick: { en: 'your lipstick', hi: 'आपकी लिपस्टिक', hiAbout: 'आपकी लिपस्टिक', ta: 'உங்க லிப்ஸ்டிக்' },
}
const ORDER: Item = { en: 'your order', hi: 'आपका ऑर्डर', hiAbout: 'आपके ऑर्डर', ta: 'உங்க ஆர்டர்' }

const BRANDS: Record<string, Line> = {
  Bewakoof: { en: 'Bewakoof', hi: 'बेवकूफ़', ta: 'பேவகூஃப்' },
  'Bombay Shaving Co': { en: 'Bombay Shaving Company', hi: 'बॉम्बे शेविंग कंपनी', ta: 'பாம்பே ஷேவிங் கம்பெனி' },
  'Lenskart Lite': { en: 'Lenskart Lite', hi: 'लेंसकार्ट लाइट', ta: 'லென்ஸ்கார்ட் லைட்' },
  Mamaearth: { en: 'Mamaearth', hi: 'मामाअर्थ', ta: 'மாமா எர்த்' },
  Plum: { en: 'Plum', hi: 'प्लम', ta: 'ப்ளம்' },
  Snitch: { en: 'Snitch', hi: 'स्निच', ta: 'ஸ்னிட்ச்' },
  'Sugar Cosmetics': { en: 'Sugar Cosmetics', hi: 'शुगर कॉस्मेटिक्स', ta: 'சுகர் காஸ்மெட்டிக்ஸ்' },
  'The Souled Store': { en: 'The Souled Store', hi: 'द सोल्ड स्टोर', ta: 'தி சோல்ட் ஸ்டோர்' },
  Wakefit: { en: 'Wakefit', hi: 'वेकफ़िट', ta: 'வேக்ஃபிட்' },
  boAt: { en: 'boat', hi: 'बोट', ta: 'போட்' },
}
const YOUR_BRAND: Line = { en: 'your brand', hi: 'ब्रांड', ta: 'பிராண்டோட' }

const DAY: Record<VoiceLang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிற்றுக்கிழமை', 'திங்கட்கிழமை', 'செவ்வாய்க்கிழமை', 'புதன்கிழமை', 'வியாழக்கிழமை', 'வெள்ளிக்கிழமை', 'சனிக்கிழமை'],
}
const DAY_KEY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const PART: Record<Slot, Line & { taAt: string; taAsk: string }> = {
  morning: { en: 'morning', hi: 'सुबह', ta: 'காலை', taAt: 'காலையில', taAsk: 'காலையா' },
  afternoon: { en: 'afternoon', hi: 'दोपहर', ta: 'மதியம்', taAt: 'மதியம்', taAsk: 'மதியமா' },
  evening: { en: 'evening', hi: 'शाम', ta: 'மாலை', taAt: 'மாலையில', taAsk: 'மாலையா' },
}
const SLOTS = Object.keys(PART) as Slot[]
const AMOUNTS = Array.from({ length: 36 }, (_, i) => 199 + i * 50)

const FIXED = {
  hello: { en: 'Hello!', hi: 'नमस्ते!', ta: 'வணக்கம்!' },
  shall_we_bring: {
    en: 'Shall we bring it again? Tell me which day, and morning, afternoon or evening.',
    hi: 'क्या हम इसे दोबारा भिजवा दें? बताइए, किस दिन, और सुबह, दोपहर या शाम?',
    ta: 'மறுபடியும் கொண்டு வரட்டுமா? எந்த நாள்னு சொல்லுங்க. காலையா, மதியமா, இல்ல மாலையா?',
  },
  type_address: {
    en: 'Please fill in the address on your screen. That way it is exact, and it stays private.',
    hi: 'कृपया अपना पता स्क्रीन पर भर दीजिए। इससे पता बिल्कुल सही और प्राइवेट रहेगा।',
    ta: 'உங்க முகவரியை ஸ்கிரீன்ல நிரப்புங்க. அப்போ முகவரி சரியா இருக்கும், பாதுகாப்பாவும் இருக்கும்.',
  },
  pay_or_day: {
    en: 'You can pay online instead. Or tell me a day and time when the cash will be ready.',
    hi: 'आप ऑनलाइन पेमेंट कर सकते हैं। या फिर वह दिन और समय बताइए, जब कैश तैयार रहेगा।',
    ta: 'நீங்க ஆன்லைன்ல பணம் செலுத்தலாம். இல்லன்னா, பணம் தயாரா இருக்கும் நாளும் நேரமும் சொல்லுங்க.',
  },
  which_time: {
    en: 'Which day suits you? And morning, afternoon or evening?',
    hi: 'कौन सा दिन ठीक रहेगा? और सुबह, दोपहर या शाम?',
    ta: 'எந்த நாள் உங்களுக்கு வசதி? காலையா, மதியமா, மாலையா?',
  },
  still_want: {
    en: 'Do you still want it? I can bring it again, or arrange a return.',
    hi: 'क्या आपको यह अब भी चाहिए? मैं इसे दोबारा भिजवा सकता हूँ, या वापस करवा सकता हूँ।',
    ta: 'அது இன்னும் வேணுமா? மறுபடியும் அனுப்பலாம், இல்லன்னா திருப்பி அனுப்பலாம்.',
  },
  say_stop: {
    en: "If you don't want to hear from us again, just say stop.",
    hi: 'अगर आप नहीं चाहते कि हम दोबारा संपर्क करें, तो बस स्टॉप कह दीजिए।',
    ta: 'நாங்க இனி உங்களைத் தொடர்பு கொள்ளக் கூடாதுன்னா, ஸ்டாப்னு சொல்லுங்க.',
  },
  no_sunday: { en: 'We do not deliver on Sundays.', hi: 'रविवार को डिलीवरी नहीं होती।', ta: 'ஞாயிற்றுக்கிழமை டெலிவரி கிடையாது.' },
  too_far: { en: 'I can only book up to three days ahead.', hi: 'मैं सिर्फ़ अगले तीन दिनों की बुकिंग कर सकता हूँ।', ta: 'மூணு நாள் வரைக்கும் மட்டும்தான் பதிவு செய்ய முடியும்.' },
  day_passed: { en: 'That day has already passed.', hi: 'वह दिन निकल चुका है।', ta: 'அந்த நாள் முடிஞ்சிடுச்சு.' },
  time_passed: { en: 'That time has already passed today.', hi: 'आज का वह समय निकल चुका है।', ta: 'இன்னைக்கு அந்த நேரம் முடிஞ்சிடுச்சு.' },
  bad_pincode: {
    en: 'That pincode does not look right. A pincode has six digits. Please check it on your screen.',
    hi: 'यह पिनकोड सही नहीं लग रहा। पिनकोड छह अंकों का होता है। कृपया स्क्रीन पर देख लीजिए।',
    ta: 'அந்த பின்கோடு சரியா இல்ல. பின்கோடுல ஆறு எண் இருக்கும். ஸ்கிரீன்ல சரி பாருங்க.',
  },
  not_serviceable: {
    en: 'Sorry, we do not deliver to that pincode. Please check it, or give another address on your screen.',
    hi: 'माफ़ कीजिए, उस पिनकोड पर हम डिलीवरी नहीं करते। कृपया जाँच लीजिए, या स्क्रीन पर कोई दूसरा पता दीजिए।',
    ta: 'மன்னிக்கணும், அந்த பின்கோடுக்கு நாங்க டெலிவரி செய்றதில்ல. சரி பாருங்க, இல்லன்னா ஸ்கிரீன்ல வேற முகவரி குடுங்க.',
  },
  let_me_repeat: { en: 'Let me repeat that.', hi: 'मैं एक बार दोहरा देता हूँ।', ta: 'ஒரு தடவை திரும்ப சொல்றேன்.' },
  check_address: {
    en: 'The new address is on your screen. Please check it.',
    hi: 'नया पता आपकी स्क्रीन पर है। कृपया एक बार देख लीजिए।',
    ta: 'புது முகவரி உங்க ஸ்கிரீன்ல இருக்கு. சரி பாருங்க.',
  },
  will_pay: {
    en: 'You will pay online instead of cash. I will send the link in the chat.',
    hi: 'आप कैश की जगह ऑनलाइन पेमेंट करेंगे। लिंक मैं चैट में भेज दूँगा।',
    ta: 'கேஷுக்குப் பதிலா ஆன்லைன்ல செலுத்துவீங்க. லிங்க் சாட்ல அனுப்புறேன்.',
  },
  will_return: {
    en: 'I will cancel this delivery and send the parcel back to the brand.',
    hi: 'मैं यह डिलीवरी कैंसिल करके पार्सल ब्रांड को वापस भेज दूँगा।',
    ta: 'இந்த டெலிவரியை ரத்து செஞ்சு, பார்சலை பிராண்டுக்குத் திருப்பி அனுப்புறேன்.',
  },
  is_that_right: { en: 'Is that right?', hi: 'क्या यह सही है?', ta: 'இது சரியா?' },
  booked: { en: 'Done, it is booked.', hi: 'हो गया, बुकिंग हो गई है।', ta: 'பதிவு பண்ணியாச்சு.' },
  phone_on: { en: 'Please keep your phone on.', hi: 'कृपया अपना फ़ोन चालू रखिए।', ta: 'உங்க போனை ஆன்ல வச்சிருங்க.' },
  address_saved: { en: 'Done, your address is updated.', hi: 'हो गया, आपका पता अपडेट हो गया है।', ta: 'உங்க முகவரியை மாத்தியாச்சு.' },
  link_sent: {
    en: 'Done. The payment link is in the chat.',
    hi: 'हो गया। पेमेंट लिंक चैट में है।',
    ta: 'முடிஞ்சது. பேமெண்ட் லிங்க் சாட்ல இருக்கு.',
  },
  returned: {
    en: 'Done. This delivery is cancelled, and the parcel will go back. You do not need to do anything else.',
    hi: 'हो गया। डिलीवरी कैंसिल हो गई है, और पार्सल वापस चला जाएगा। आपको और कुछ नहीं करना है।',
    ta: 'முடிஞ்சது. டெலிவரி ரத்து பண்ணியாச்சு, பார்சல் திரும்பப் போயிடும். நீங்க வேற எதுவும் செய்ய வேண்டாம்.',
  },
  no_offer: {
    en: 'I am sorry, I cannot offer discounts or refunds.',
    hi: 'माफ़ कीजिए, मैं डिस्काउंट या रिफ़ंड नहीं दे सकता।',
    ta: 'மன்னிக்கணும், தள்ளுபடியோ ரீஃபண்டோ என்னால தர முடியாது.',
  },
  offer_choice: {
    en: 'I can bring it again, or arrange a return. Which would you like?',
    hi: 'मैं इसे दोबारा भिजवा सकता हूँ, या वापस करवा सकता हूँ। आप क्या चाहेंगे?',
    ta: 'மறுபடியும் அனுப்பலாம், இல்லன்னா திருப்பி அனுப்பலாம். உங்களுக்கு எது வேணும்?',
  },
  offer_payment: {
    en: 'Would you like to pay online, or keep the cash ready on a new day?',
    hi: 'आप ऑनलाइन पेमेंट करना चाहेंगे, या नए दिन कैश तैयार रखेंगे?',
    ta: 'ஆன்லைன்ல செலுத்துறீங்களா, இல்ல வேற நாள்ல பணம் தயாரா வைப்பீங்களா?',
  },
  sorry_bye: {
    en: 'I am sorry for the trouble. I will not take more of your time.',
    hi: 'आपको हुई परेशानी के लिए माफ़ी चाहता हूँ। मैं आपका और समय नहीं लूँगा।',
    ta: 'சிரமத்துக்கு மன்னிக்கணும். உங்க நேரத்தை மேலும் எடுத்துக்க மாட்டேன்.',
  },
  opted_out: {
    en: 'Okay. We will not contact you again.',
    hi: 'ठीक है। हम आपसे दोबारा संपर्क नहीं करेंगे।',
    ta: 'சரி. இனி உங்களை நாங்க தொடர்பு கொள்ள மாட்டோம்.',
  },
  only_delivery: {
    en: 'I can only help with this delivery.',
    hi: 'मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।',
    ta: 'இந்த டெலிவரி பத்தி மட்டும்தான் என்னால உதவ முடியும்.',
  },
  not_understood: { en: 'Sorry, I did not understand that.', hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।', ta: 'மன்னிக்கணும், எனக்குப் புரியல.' },
  what_to_change: {
    en: 'No problem, nothing is booked yet. What should I change?',
    hi: 'कोई बात नहीं, अभी कुछ बुक नहीं हुआ है। क्या बदलना है?',
    ta: 'பரவாயில்ல, இன்னும் எதுவும் பதிவாகல. எதை மாத்தணும்?',
  },
  keep_order: { en: 'Okay, I will not return it.', hi: 'ठीक है, मैं इसे वापस नहीं भेजूँगा।', ta: 'சரி, அதைத் திருப்பி அனுப்ப மாட்டேன்.' },
  handoff: {
    en: 'I am passing this to our support team. A person will reply in the chat.',
    hi: 'मैं यह हमारी सपोर्ट टीम को दे रहा हूँ। टीम का कोई सदस्य चैट में जवाब देगा।',
    ta: 'இதை எங்க சப்போர்ட் டீமுக்கு அனுப்புறேன். ஒருத்தர் சாட்ல பதில் சொல்வாங்க.',
  },
  saving_slow: {
    en: 'I have saved your request, but our system is slow right now, so it is not booked yet. I will message you in the chat when it is done.',
    hi: 'आपकी रिक्वेस्ट सेव हो गई है, पर सिस्टम अभी धीमा है, इसलिए बुकिंग अभी नहीं हुई है। होते ही मैं चैट में बता दूँगा।',
    ta: 'உங்க கோரிக்கையை சேமிச்சிருக்கேன். ஆனா சிஸ்டம் இப்போ மெதுவா இருக்கு, அதனால இன்னும் பதிவாகல. ஆனதும் சாட்ல சொல்றேன்.',
  },
  all_set: { en: 'You are all set.', hi: 'सब कन्फ़र्म है।', ta: 'எல்லாம் தயார்.' },
  welcome: { en: 'You are welcome.', hi: 'जी, कोई बात नहीं।', ta: 'பரவாயில்லை.' },
  delivery_missed: { en: 'The last delivery attempt was not completed.', hi: 'पिछली बार डिलीवरी पूरी नहीं हो पाई थी।', ta: 'போன தடவை டெலிவரி முழுசா முடியல.' },
  not_booked: { en: 'A new delivery is not booked yet.', hi: 'नई डिलीवरी अभी बुक नहीं हुई है।', ta: 'புது டெலிவரி இன்னும் பதிவாகல.' },
  amount_on_screen: { en: 'The amount is on your screen.', hi: 'रकम आपकी स्क्रीन पर है।', ta: 'தொகை உங்க ஸ்கிரீன்ல இருக்கு.' },
  reminder: { en: 'This is just one reminder about your order.', hi: 'यह आपके ऑर्डर के बारे में बस एक रिमाइंडर है।', ta: 'இது உங்க ஆர்டர் பத்தின ஒரே ஒரு நினைவூட்டல்.' },
  desk_hello: {
    en: 'I am from the delivery team. I have read your messages, and I will help you now.',
    hi: 'हम डिलीवरी टीम से हैं। हमने आपके संदेश पढ़ लिए हैं, अब हम आपकी मदद करेंगे।',
    ta: 'நான் டெலிவரி டீம்ல இருந்து பேசுறேன். உங்க மெசேஜ் எல்லாம் படிச்சேன், இப்போ உதவுறேன்.',
  },
  desk_checking: { en: 'I am checking this with the courier.', hi: 'हम यह कूरियर से पता कर रहे हैं।', ta: 'இதை கூரியர் கிட்ட விசாரிக்கிறேன்.' },
  desk_call: { en: 'May we call you now about this delivery?', hi: 'क्या हम इस डिलीवरी के बारे में आपको अभी कॉल कर सकते हैं?', ta: 'இந்த டெலிவரி பத்தி இப்போ உங்களைக் கூப்பிடலாமா?' },
  one_moment: { en: 'One moment, please.', hi: 'एक सेकंड, मैं देख रहा हूँ।', ta: 'ஒரு நிமிஷம் இருங்க.' },
  not_heard: { en: 'Sorry, I could not hear that. Could you say it again?', hi: 'माफ़ कीजिए, आवाज़ साफ़ नहीं आई। एक बार फिर बोलिए?', ta: 'மன்னிக்கணும், சரியா கேட்கல. இன்னொரு தடவை சொல்லுங்க?' },
  are_you_there: { en: 'Hello, are you there?', hi: 'हैलो, आप सुन रहे हैं?', ta: 'ஹலோ, லைன்ல இருக்கீங்களா?' },
  bye: { en: 'Thank you. Have a good day!', hi: 'धन्यवाद। आपका दिन शुभ हो!', ta: 'நன்றி. வணக்கம்!' },
  bye_chat: {
    en: 'I cannot hear you, so I will end the call. You can reply in the chat any time.',
    hi: 'आपकी आवाज़ नहीं आ रही, इसलिए मैं फ़ोन रख रहा हूँ। आप चैट में कभी भी जवाब दे सकते हैं।',
    ta: 'உங்க குரல் கேட்கல, அதனால போனை வைக்கிறேன். நீங்க எப்போ வேணும்னாலும் சாட்ல பதில் சொல்லலாம்.',
  },
} satisfies Record<string, Line>

export type FixedLine = keyof typeof FIXED

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const some = (line: Line, use: Record<VoiceLang, (word: string) => string>): Line => ({ en: use.en(line.en), hi: use.hi(line.hi), ta: use.ta(line.ta) })
const orWord: Record<VoiceLang, string> = { en: 'or', hi: 'या', ta: 'இல்லன்னா' }
const either = (words: string[], lang: VoiceLang) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${orWord[lang]} ${words.at(-1)}`)

const MISSED: Record<string, Record<VoiceLang, (item: string) => string>> = {
  open_unreachable: {
    en: (item) => `We tried to deliver ${item}, but we could not reach you.`,
    hi: (item) => `हम ${item} डिलीवर करने आए थे, पर आपसे बात नहीं हो पाई।`,
    ta: (item) => `${item} டெலிவரி பண்ண வந்தோம், ஆனா உங்களைத் தொடர்பு கொள்ள முடியல.`,
  },
  open_address: {
    en: (item) => `Our courier could not find the address for ${item}.`,
    hi: (item) => `${item} लेकर कूरियर आया था, पर उसे आपका पता नहीं मिला।`,
    ta: (item) => `${item} கொண்டு வந்த கூரியருக்கு உங்க முகவரி கிடைக்கல.`,
  },
  open_cod: {
    en: (item) => `We brought ${item}, but the cash was not ready.`,
    hi: (item) => `हम ${item} लेकर आए थे, पर उस समय कैश तैयार नहीं था।`,
    ta: (item) => `${item} கொண்டு வந்தோம், ஆனா அப்போ பணம் தயாரா இல்ல.`,
  },
  open_future: {
    en: (item) => `You asked us to bring ${item} on another day.`,
    hi: (item) => `आपने कहा था कि हम ${item} किसी और दिन लेकर आएँ।`,
    ta: (item) => `${item} வேற ஒரு நாள் கொண்டு வரச் சொன்னீங்க.`,
  },
  open_refused: {
    en: (item) => `We came with ${item}, but the parcel was not accepted at the door.`,
    hi: (item) => `हम ${item} लेकर आए थे, पर पार्सल लिया नहीं गया।`,
    ta: (item) => `${item} கொண்டு வந்தோம், ஆனா பார்சலை யாரும் வாங்கிக்கல.`,
  },
}

const amountLine = (amount: number): Line => ({ en: `The amount is ${amount} rupees.`, hi: `ऑर्डर की रकम ${amount} रुपये है।`, ta: `ஆர்டர் தொகை ${amount} ரூபாய்.` })
const dayListLine = (days: number[]): Line => {
  const names = (lang: VoiceLang) => either(days.map((day) => DAY[lang][day]!), lang)
  return { en: `We can come on ${names('en')}.`, hi: `हम ${names('hi')} को आ सकते हैं।`, ta: `${names('ta')} எங்களால வர முடியும்.` }
}
const whenLine = (day: number, slot: Slot): Line => ({
  en: `The delivery is on ${DAY.en[day]}, in the ${PART[slot].en}.`,
  hi: `डिलीवरी ${DAY.hi[day]} को ${PART[slot].hi} के समय होगी।`,
  ta: `டெலிவரி ${DAY.ta[day]} ${PART[slot].taAt} வரும்.`,
})
const askSlotLine = (day: number, slots: Slot[]): Line => {
  if (slots.length === 1) {
    return {
      en: `On ${DAY.en[day]}, we can only come in the ${PART[slots[0]!].en}. Is that okay?`,
      hi: `${DAY.hi[day]} को हम सिर्फ़ ${PART[slots[0]!].hi} के समय आ सकते हैं। क्या यह ठीक है?`,
      ta: `${DAY.ta[day]} ${PART[slots[0]!].taAt} மட்டும்தான் வர முடியும். பரவாயில்லையா?`,
    }
  }
  const names = (lang: VoiceLang) => either(slots.map((slot) => PART[slot][lang]), lang)
  return { en: `What time on ${DAY.en[day]}? ${capital(names('en'))}?`, hi: `${DAY.hi[day]} को किस समय? ${names('hi')}?`, ta: `${DAY.ta[day]} எந்த நேரம்? ${slots.map((slot) => PART[slot].taAsk).join(', ')}?` }
}
const askDayLine = (slot: Slot): Line => ({ en: `Which day should we come in the ${PART[slot].en}?`, hi: `${PART[slot].hi} के समय, किस दिन आएँ?`, ta: `${PART[slot].taAt} எந்த நாள் வரட்டும்?` })

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const days = (list: number[]) => `days.${list.map((day) => DAY_KEY[day]).join('-')}`

function dayLists(): number[][] {
  const lists = new Map<string, number[]>()
  for (let today = 0; today < 7; today += 1) {
    for (const first of [0, 1]) {
      const list = [0, 1, 2, 3].slice(first).map((ahead) => (today + ahead) % 7).filter((day) => day !== 0)
      lists.set(days(list), list)
    }
  }
  return [...lists.values()]
}

export function script(): Map<string, Line> {
  const lines = new Map<string, Line>(Object.entries(FIXED))
  for (const [name, brand] of [...Object.entries(BRANDS), ['', YOUR_BRAND] as const]) {
    lines.set(`brand.${slug(name) || 'any'}`, some(brand, {
      en: (b) => `This is ${b === 'your brand' ? 'the brand' : b}'s automated delivery assistant.`,
      hi: (b) => `मैं ${b} का ऑटोमेटेड डिलीवरी असिस्टेंट हूँ।`,
      ta: (b) => `நான் ${b} டெலிவரி உதவியாளர். இது தானியங்கி குரல்.`,
    }))
  }
  for (const [name, item] of [...Object.entries(ITEMS), ['', ORDER] as const]) {
    const key = slug(name) || 'any'
    for (const [reason, use] of Object.entries(MISSED)) lines.set(`${reason}.${key}`, some(item, use))
    lines.set(`about.${key}`, { en: `This is about ${item.en}.`, hi: `यह ${item.hiAbout} के बारे में है।`, ta: `இது ${item === ORDER ? ORDER.ta : `${item.ta} ஆர்டர்`} பத்தினது.` })
  }
  for (const list of dayLists()) lines.set(days(list), dayListLine(list))
  for (let day = 1; day < 7; day += 1) {
    for (const slot of SLOTS) lines.set(`when.${DAY_KEY[day]}.${slot}`, whenLine(day, slot))
    for (const first of [0, 1, 2]) lines.set(`ask_slot.${DAY_KEY[day]}.${SLOTS.slice(first).join('-')}`, askSlotLine(day, SLOTS.slice(first)))
  }
  for (const slot of SLOTS) lines.set(`ask_day.${slot}`, askDayLine(slot))
  for (const amount of AMOUNTS) lines.set(`amount.${amount}`, amountLine(amount))
  return lines
}

type Spoken = string | ((say: Say, ndr: NdrEvent) => string)
const list = (say: Say, name: string) => String(say.vars?.[name] ?? '').replace(/^@\w+:/, '').split(',').filter(Boolean)
const brandOf = (_: Say, ndr: NdrEvent) => `brand.${ndr.brand in BRANDS ? slug(ndr.brand) : 'any'}`
const itemOf = (ndr: NdrEvent) => (ndr.items[0] && ndr.items[0].name in ITEMS ? slug(ndr.items[0].name) : 'any')
const missed = (say: Say, ndr: NdrEvent) => `${say.key}.${itemOf(ndr)}`
const about = (_: Say, ndr: NdrEvent) => `about.${itemOf(ndr)}`
const amount = (_: Say, ndr: NdrEvent) => (AMOUNTS.includes(ndr.cod_amount) ? `amount.${ndr.cod_amount}` : 'amount_on_screen')
const dayList = (say: Say) => days(list(say, 'days').map(weekday))
const when = (say: Say) => `when.${DAY_KEY[weekday(list(say, 'date')[0]!)]}.${list(say, 'slot')[0]}`

const SPOKEN: Record<ReplyKey, Spoken[]> = {
  hello: ['hello', brandOf],
  open_unreachable: [missed, 'shall_we_bring'],
  open_address: [missed, 'type_address'],
  open_cod: [missed, 'pay_or_day'],
  open_future: [missed, 'which_time'],
  open_refused: [missed, 'still_want'],
  stop_hint: ['say_stop'],
  ask_day_slot: ['which_time', dayList],
  ask_day: [(say) => `ask_day.${list(say, 'slot')[0]}`, dayList],
  ask_slot: [(say) => `ask_slot.${DAY_KEY[weekday(list(say, 'date')[0]!)]}.${list(say, 'slots').join('-')}`],
  problem_sunday: ['no_sunday', dayList],
  problem_too_far: ['too_far', dayList],
  problem_past: ['day_passed', dayList],
  problem_slot_passed: ['time_passed', dayList],
  ask_address: ['type_address'],
  ask_house: ['type_address'],
  ask_landmark: ['type_address'],
  ask_pincode: ['type_address'],
  bad_pincode: ['bad_pincode'],
  not_serviceable: ['not_serviceable'],
  confirm_intro: ['let_me_repeat'],
  line_slot: [when],
  line_address: ['check_address'],
  line_prepaid: ['will_pay'],
  line_rto: ['will_return'],
  confirm_outro: ['is_that_right'],
  done_reattempt: ['booked', when, 'phone_on'],
  done_address: ['address_saved'],
  done_prepaid: ['link_sent'],
  done_rto: ['returned'],
  no_offer: ['no_offer'],
  offer_choice: ['offer_choice'],
  offer_payment: ['offer_payment'],
  abuse_close: ['sorry_bye'],
  opted_out: ['opted_out'],
  redirect: ['only_delivery'],
  clarify: ['not_understood'],
  what_to_change: ['what_to_change'],
  keep_order: ['keep_order'],
  handoff: ['handoff'],
  write_delayed: ['saving_slow'],
  already_set: ['all_set', when],
  welcome: ['welcome'],
  answer_who: [brandOf],
  answer_order: [brandOf, about],
  answer_amount: [amount],
  answer_why: ['delivery_missed'],
  not_booked: ['not_booked'],
  desk_hello: ['desk_hello'],
  desk_checking: ['desk_checking'],
  desk_call: ['desk_call'],
  reminder: ['reminder'],
}

export const spokenLines = (says: Say[], ndr: NdrEvent): string[] =>
  says.flatMap((say) => SPOKEN[say.key].map((line) => (typeof line === 'string' ? line : line(say, ndr))))

const lines = script()
export const spokenText = (id: string, lang: VoiceLang): string | null => lines.get(id)?.[lang] ?? null

export const VOICE_DIR = new URL('../../web/public/voice/', import.meta.url)
export type Recordings = Record<string, Record<VoiceLang, string>>
let known: Recordings | null = null
export function recordings(): Recordings {
  if (known) return known
  try {
    known = JSON.parse(readFileSync(new URL('index.json', VOICE_DIR), 'utf8')) as Recordings
  } catch {
    known = {}
  }
  return known
}

export function clipsOf(ids: string[], lang: VoiceLang): string[] {
  return ids.flatMap((id) => {
    const version = recordings()[id]?.[lang]
    return version ? [`/voice/${lang}/${id}.mp3?v=${version}`] : []
  })
}
