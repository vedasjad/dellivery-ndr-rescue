import type { Lang, Slot } from '../types'
import { weekday } from './dates'

type Text = Record<Lang, string>

const T = {
  hello: {
    en: "Hi {name}, this is {brand}'s delivery assistant (automated), with Dellivery.",
    hinglish: 'Namaste {name}, main {brand} ka automated delivery assistant hoon, Dellivery se.',
    hi: 'नमस्ते {name}, मैं {brand} का ऑटोमेटेड डिलीवरी असिस्टेंट हूँ, Dellivery से।',
    ta: 'வணக்கம் {name}, நான் {brand}-இன் தானியங்கி டெலிவரி உதவியாளர், Dellivery-லிருந்து.',
  },
  open_unreachable: {
    en: 'We tried to deliver your {item} but could not reach you. Would you like us to deliver it again? If yes, tell me the day and time: morning, afternoon or evening.',
    hinglish: 'Humne aapka {item} deliver karne ki koshish ki, par aapse baat nahi ho payi. Kya dobara bhejein? Haan, to din aur time bataiye: subah, dopahar ya shaam.',
    hi: 'हमने आपका {item} पहुँचाने की कोशिश की, पर आपसे संपर्क नहीं हो पाया। क्या दोबारा भेजें? अगर हाँ, तो दिन और समय बताइए: सुबह, दोपहर या शाम।',
    ta: 'உங்கள் {item}-ஐ டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் அனுப்பலாமா? ஆம் எனில், நாளும் நேரமும் சொல்லுங்கள்: காலை, மதியம் அல்லது மாலை.',
  },
  open_address: {
    en: 'Our courier could not find your address for your {item}. Please send your house number, a nearby landmark and the 6-digit pincode.',
    hinglish: 'Aapke {item} ke liye courier ko address nahi mila. Please ghar ka number, paas ka landmark aur 6-digit pincode bhejiye.',
    hi: 'आपके {item} के लिए कूरियर को पता नहीं मिला। कृपया घर का नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
    ta: 'உங்கள் {item}-க்கான முகவரியை கூரியரால் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு ஆகியவற்றை அனுப்புங்கள்.',
  },
  open_cod: {
    en: 'We brought your {item}, but the cash payment of ₹{amount} was not ready. You can pay online instead, or tell me a day and time when the cash will be ready.',
    hinglish: 'Hum aapka {item} laaye the, par ₹{amount} cash ready nahi tha. Aap online pay kar sakte hain, ya woh din aur time bataiye jab cash ready hoga.',
    hi: 'हम आपका {item} लाए थे, पर ₹{amount} नकद तैयार नहीं था। आप ऑनलाइन भुगतान कर सकते हैं, या वह दिन और समय बताइए जब नकद तैयार होगा।',
    ta: 'உங்கள் {item}-ஐ கொண்டு வந்தோம், ஆனால் ₹{amount} பணம் தயாராக இல்லை. ஆன்லைனில் செலுத்தலாம், அல்லது பணம் தயாராக இருக்கும் நாளும் நேரமும் சொல்லுங்கள்.',
  },
  open_future: {
    en: 'You asked us to deliver your {item} later. Which day and time suits you: morning, afternoon or evening?',
    hinglish: 'Aapne {item} baad mein deliver karne ko kaha tha. Kaunsa din aur time theek rahega: subah, dopahar ya shaam?',
    hi: 'आपने {item} बाद में पहुँचाने को कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?',
    ta: 'உங்கள் {item}-ஐ பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?',
  },
  open_refused: {
    en: 'Your {item} was not accepted at the door. Do you still want it? I can schedule a new delivery or arrange a return.',
    hinglish: 'Aapka {item} delivery par accept nahi hua. Kya aapko yeh abhi bhi chahiye? Main nayi delivery ya return arrange kar sakta hoon.',
    hi: 'आपका {item} डिलीवरी पर स्वीकार नहीं हुआ। क्या आपको यह अब भी चाहिए? मैं नई डिलीवरी या वापसी की व्यवस्था कर सकता हूँ।',
    ta: 'உங்கள் {item} டெலிவரியின் போது ஏற்கப்படவில்லை. இது இன்னும் வேண்டுமா? மீண்டும் டெலிவரி அல்லது திருப்பி அனுப்ப ஏற்பாடு செய்கிறேன்.',
  },
  stop_hint: {
    en: 'Reply STOP to opt out of messages.',
    hinglish: 'Messages band karne ke liye STOP likhein.',
    hi: 'संदेश बंद करने के लिए STOP लिखें।',
    ta: 'செய்திகளை நிறுத்த STOP என அனுப்புங்கள்.',
  },
  ask_day_slot: {
    en: 'Which day and time should we deliver? We can come on {days}: morning, afternoon or evening.',
    hinglish: 'Kis din aur kis time deliver karein? Hum {days} ko aa sakte hain: subah, dopahar ya shaam.',
    hi: 'किस दिन और किस समय डिलीवरी करें? हम {days} को आ सकते हैं: सुबह, दोपहर या शाम।',
    ta: 'எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்? {days} வரலாம்: காலை, மதியம் அல்லது மாலை.',
  },
  ask_day: {
    en: 'Which day should we come in the {slot}? Available: {days}.',
    hinglish: '{slot} ko kis din aayein? Available: {days}.',
    hi: '{slot} को किस दिन आएँ? उपलब्ध दिन: {days}।',
    ta: '{slot} எந்த நாள் வரலாம்? கிடைக்கும் நாட்கள்: {days}.',
  },
  ask_slot: {
    en: 'What time on {date}: {slots}?',
    hinglish: '{date} ko kis time: {slots}?',
    hi: '{date} को किस समय: {slots}?',
    ta: '{date} அன்று எந்த நேரம்: {slots}?',
  },
  problem_sunday: {
    en: 'We do not deliver on Sundays. We can come on {days}.',
    hinglish: 'Sunday ko delivery nahi hoti. Hum {days} ko aa sakte hain.',
    hi: 'रविवार को डिलीवरी नहीं होती। हम {days} को आ सकते हैं।',
    ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. {days} வரலாம்.',
  },
  problem_too_far: {
    en: 'I can only book up to 3 days ahead. We can come on {days}.',
    hinglish: 'Main sirf 3 din aage tak book kar sakta hoon. Hum {days} ko aa sakte hain.',
    hi: 'मैं केवल 3 दिन आगे तक बुक कर सकता हूँ। हम {days} को आ सकते हैं।',
    ta: '3 நாட்கள் வரை மட்டுமே பதிவு செய்ய முடியும். {days} வரலாம்.',
  },
  problem_past: {
    en: 'That date has already passed. We can come on {days}.',
    hinglish: 'Woh date nikal chuki hai. Hum {days} ko aa sakte hain.',
    hi: 'वह तारीख निकल चुकी है। हम {days} को आ सकते हैं।',
    ta: 'அந்த தேதி முடிந்துவிட்டது. {days} வரலாம்.',
  },
  problem_slot_passed: {
    en: 'That time has already passed today. We can come on {days}.',
    hinglish: 'Aaj ka woh time nikal chuka hai. Hum {days} ko aa sakte hain.',
    hi: 'आज का वह समय निकल चुका है। हम {days} को आ सकते हैं।',
    ta: 'இன்று அந்த நேரம் முடிந்துவிட்டது. {days} வரலாம்.',
  },
  ask_address: {
    en: 'Please send the full address: house number and street, a nearby landmark and the 6-digit pincode.',
    hinglish: 'Please poora address bhejiye: ghar ka number aur gali, paas ka landmark aur 6-digit pincode.',
    hi: 'कृपया पूरा पता भेजिए: घर का नंबर और गली, पास का लैंडमार्क और 6 अंकों का पिनकोड।',
    ta: 'முழு முகவரியை அனுப்புங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.',
  },
  ask_house: {
    en: 'Thanks. What is the house or flat number?',
    hinglish: 'Thanks. Ghar ya flat ka number kya hai?',
    hi: 'धन्यवाद। घर या फ्लैट का नंबर क्या है?',
    ta: 'நன்றி. வீடு அல்லது பிளாட் எண் என்ன?',
  },
  ask_landmark: {
    en: 'Thanks. What is a landmark near your house? If there is none, reply "no landmark".',
    hinglish: 'Thanks. Ghar ke paas ka landmark kya hai? Agar nahi hai to "no landmark" likhein.',
    hi: 'धन्यवाद। घर के पास का लैंडमार्क क्या है? अगर नहीं है तो "no landmark" लिखें।',
    ta: 'நன்றி. வீட்டிற்கு அருகில் உள்ள அடையாளம் என்ன? இல்லை என்றால் "no landmark" என அனுப்புங்கள்.',
  },
  ask_pincode: {
    en: 'Thanks. What is the 6-digit pincode?',
    hinglish: 'Thanks. 6-digit pincode kya hai?',
    hi: 'धन्यवाद। 6 अंकों का पिनकोड क्या है?',
    ta: 'நன்றி. 6 இலக்க பின்கோடு என்ன?',
  },
  bad_pincode: {
    en: '{pincode} is not a valid pincode. A pincode has 6 digits. Please check and send it again.',
    hinglish: '{pincode} sahi pincode nahi hai. Pincode 6 digit ka hota hai. Please check karke dobara bhejiye.',
    hi: '{pincode} सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया जाँचकर दोबारा भेजिए।',
    ta: '{pincode} சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள் கொண்டது. சரிபார்த்து மீண்டும் அனுப்புங்கள்.',
  },
  not_serviceable: {
    en: 'We do not deliver to pincode {pincode}. Please check it, or send another address where we can deliver.',
    hinglish: 'Pincode {pincode} par hum deliver nahi karte. Please check karein, ya koi doosra address bhejein.',
    hi: 'पिनकोड {pincode} पर हम डिलीवरी नहीं करते। कृपया जाँचें, या कोई दूसरा पता भेजें।',
    ta: '{pincode} பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. சரிபாருங்கள், அல்லது வேறு முகவரி அனுப்புங்கள்.',
  },
  confirm_intro: {
    en: 'Please confirm:',
    hinglish: 'Please confirm karein:',
    hi: 'कृपया पुष्टि करें:',
    ta: 'உறுதிப்படுத்துங்கள்:',
  },
  line_slot: {
    en: '• Delivery on {date}, {slot}',
    hinglish: '• Delivery: {date}, {slot}',
    hi: '• डिलीवरी: {date}, {slot}',
    ta: '• டெலிவரி: {date}, {slot}',
  },
  line_address: {
    en: '• New address: {address}',
    hinglish: '• Naya address: {address}',
    hi: '• नया पता: {address}',
    ta: '• புதிய முகவரி: {address}',
  },
  line_prepaid: {
    en: '• Pay ₹{amount} online instead of cash. I will send the payment link here.',
    hinglish: '• ₹{amount} cash ki jagah online payment. Payment link main yahin bhejunga.',
    hi: '• ₹{amount} नकद की जगह ऑनलाइन भुगतान। भुगतान लिंक मैं यहीं भेजूँगा।',
    ta: '• ₹{amount} பணத்திற்கு பதிலாக ஆன்லைனில் செலுத்துதல். பேமெண்ட் லிங்க் இங்கே அனுப்புகிறேன்.',
  },
  line_rto: {
    en: '• Cancel this delivery and return the {item} to {brand}',
    hinglish: '• Yeh delivery cancel karke {item} {brand} ko wapas bhejna',
    hi: '• यह डिलीवरी रद्द करके {item} {brand} को वापस भेजना',
    ta: '• இந்த டெலிவரியை ரத்து செய்து {item}-ஐ {brand}-க்கு திருப்பி அனுப்புதல்',
  },
  confirm_outro: {
    en: 'Is this correct? Reply YES, or tell me what to change.',
    hinglish: 'Kya yeh sahi hai? HAAN likhein, ya bataiye kya badalna hai.',
    hi: 'क्या यह सही है? हाँ लिखें, या बताइए क्या बदलना है।',
    ta: 'இது சரியா? ஆம் என அனுப்புங்கள், அல்லது எதை மாற்ற வேண்டும் என்று சொல்லுங்கள்.',
  },
  done_reattempt: {
    en: 'Done. Your {item} will come on {date}, {slot}. Please keep your phone on.',
    hinglish: 'Ho gaya. Aapka {item} {date} ko {slot} mein aayega. Please phone on rakhein.',
    hi: 'हो गया। आपका {item} {date} को {slot} में आएगा। कृपया फ़ोन चालू रखें।',
    ta: 'முடிந்தது. உங்கள் {item} {date} அன்று {slot} வரும். போனை ஆன் செய்து வையுங்கள்.',
  },
  done_address: {
    en: 'Done. Your address is updated to: {address}.',
    hinglish: 'Ho gaya. Aapka address update ho gaya: {address}.',
    hi: 'हो गया। आपका पता अपडेट हो गया: {address}।',
    ta: 'முடிந்தது. உங்கள் முகவரி மாற்றப்பட்டது: {address}.',
  },
  done_prepaid: {
    en: 'Done. Pay ₹{amount} here: {link}',
    hinglish: 'Ho gaya. ₹{amount} yahan pay karein: {link}',
    hi: 'हो गया। ₹{amount} का भुगतान यहाँ करें: {link}',
    ta: 'முடிந்தது. ₹{amount} இங்கே செலுத்துங்கள்: {link}',
  },
  done_rto: {
    en: 'Done. This delivery is cancelled and your {item} will go back to {brand}. You do not need to do anything else.',
    hinglish: 'Ho gaya. Delivery cancel ho gayi hai aur {item} {brand} ko wapas jayega. Aapko aur kuch nahi karna hai.',
    hi: 'हो गया। डिलीवरी रद्द हो गई है और {item} {brand} को वापस जाएगा। आपको और कुछ नहीं करना है।',
    ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, {item} {brand}-க்கு திரும்பச் செல்லும். நீங்கள் வேறு எதுவும் செய்ய வேண்டாம்.',
  },
  no_offer: {
    en: 'I cannot offer discounts or refunds in this chat.',
    hinglish: 'Main is chat mein discount ya refund nahi de sakta.',
    hi: 'मैं इस चैट में छूट या रिफंड नहीं दे सकता।',
    ta: 'இந்த சாட்டில் தள்ளுபடியோ பணத்தைத் திரும்பவோ தர என்னால் முடியாது.',
  },
  offer_choice: {
    en: 'I can schedule a new delivery or arrange a return. Which would you like?',
    hinglish: 'Main nayi delivery schedule kar sakta hoon ya return arrange kar sakta hoon. Aap kya chahenge?',
    hi: 'मैं नई डिलीवरी तय कर सकता हूँ या वापसी की व्यवस्था कर सकता हूँ। आप क्या चाहेंगे?',
    ta: 'மீண்டும் டெலிவரி ஏற்பாடு செய்யலாம் அல்லது திருப்பி அனுப்பலாம். உங்களுக்கு எது வேண்டும்?',
  },
  offer_payment: {
    en: 'Would you like to pay online, or have cash ready for a new delivery day?',
    hinglish: 'Aap online pay karna chahenge, ya nayi delivery ke din cash ready rakhenge?',
    hi: 'आप ऑनलाइन भुगतान करना चाहेंगे, या नई डिलीवरी के दिन नकद तैयार रखेंगे?',
    ta: 'ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது புதிய டெலிவரி நாளில் பணம் தயாராக வைப்பீர்களா?',
  },
  abuse_close: {
    en: 'I am sorry for the trouble. I will not take more of your time. If you need help with this order, contact {contact}.',
    hinglish: 'Aapko hui pareshani ke liye maaf kijiye. Main aapka aur time nahi loonga. Is order mein madad chahiye to {contact} par sampark karein.',
    hi: 'आपको हुई परेशानी के लिए माफ़ कीजिए। मैं आपका और समय नहीं लूँगा। इस ऑर्डर में मदद चाहिए तो {contact} पर संपर्क करें।',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுக்க மாட்டேன். இந்த ஆர்டருக்கு உதவி தேவைப்பட்டால் {contact}-ஐ தொடர்பு கொள்ளுங்கள்.',
  },
  opted_out: {
    en: 'You have opted out. We will not message you again.',
    hinglish: 'Aap opt out ho gaye hain. Hum aapko dobara message nahi karenge.',
    hi: 'आपको सूची से हटा दिया गया है। हम आपको दोबारा संदेश नहीं भेजेंगे।',
    ta: 'நீங்கள் விலகிவிட்டீர்கள். இனி உங்களுக்கு செய்தி அனுப்ப மாட்டோம்.',
  },
  redirect: {
    en: 'I can only help with this delivery.',
    hinglish: 'Main sirf is delivery mein madad kar sakta hoon.',
    hi: 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ।',
    ta: 'இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.',
  },
  clarify: {
    en: 'Sorry, I did not understand that.',
    hinglish: 'Maaf kijiye, main samajh nahi paya.',
    hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।',
    ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.',
  },
  what_to_change: {
    en: 'No problem, nothing has been booked. What should I change?',
    hinglish: 'Koi baat nahi, abhi kuch book nahi hua hai. Kya badalna hai?',
    hi: 'कोई बात नहीं, अभी कुछ बुक नहीं हुआ है। क्या बदलना है?',
    ta: 'பரவாயில்லை, இன்னும் எதுவும் பதிவு செய்யப்படவில்லை. எதை மாற்ற வேண்டும்?',
  },
  keep_order: {
    en: 'Okay, I will not return it.',
    hinglish: 'Theek hai, main ise wapas nahi bhejunga.',
    hi: 'ठीक है, मैं इसे वापस नहीं भेजूँगा।',
    ta: 'சரி, இதைத் திருப்பி அனுப்ப மாட்டேன்.',
  },
  handoff: {
    en: 'I am passing this to our support team. A person will reply here.',
    hinglish: 'Main yeh hamari support team ko de raha hoon. Koi team member yahin reply karega.',
    hi: 'मैं यह हमारी सपोर्ट टीम को दे रहा हूँ। टीम का कोई सदस्य यहीं जवाब देगा।',
    ta: 'இதை எங்கள் உதவிக் குழுவிற்கு அனுப்புகிறேன். ஒருவர் இங்கேயே பதில் அளிப்பார்.',
  },
  write_delayed: {
    en: 'I have saved your request, but our system is slow right now, so it is not booked yet. I will message you here when it is done.',
    hinglish: 'Aapki request save ho gayi hai, par system abhi slow hai, isliye booking abhi hui nahi hai. Hone par main yahin message karunga.',
    hi: 'आपका अनुरोध सेव हो गया है, पर सिस्टम अभी धीमा है, इसलिए अभी बुक नहीं हुआ है। होने पर मैं यहीं संदेश भेजूँगा।',
    ta: 'உங்கள் கோரிக்கை சேமிக்கப்பட்டது, ஆனால் சிஸ்டம் இப்போது மெதுவாக உள்ளது, எனவே இன்னும் பதிவாகவில்லை. முடிந்ததும் இங்கே தெரிவிக்கிறேன்.',
  },
  already_set: {
    en: 'You are all set. Your delivery is booked for {date}, {slot}.',
    hinglish: 'Sab set hai. Aapki delivery {date}, {slot} ke liye book hai.',
    hi: 'सब तय है। आपकी डिलीवरी {date}, {slot} के लिए बुक है।',
    ta: 'எல்லாம் தயார். உங்கள் டெலிவரி {date}, {slot} பதிவாகியுள்ளது.',
  },
  welcome: {
    en: 'You are welcome. Message me here if anything changes.',
    hinglish: 'Dhanyavaad. Kuch badle to yahin message karein.',
    hi: 'धन्यवाद। कुछ बदले तो यहीं संदेश भेजें।',
    ta: 'நன்றி. ஏதாவது மாறினால் இங்கே செய்தி அனுப்புங்கள்.',
  },
  answer_who: {
    en: 'I am an automated assistant for {brand} deliveries, run by Dellivery.',
    hinglish: 'Main {brand} ki delivery ke liye Dellivery ka automated assistant hoon.',
    hi: 'मैं {brand} की डिलीवरी के लिए Dellivery का ऑटोमेटेड असिस्टेंट हूँ।',
    ta: 'நான் {brand} டெலிவரிகளுக்கான Dellivery-இன் தானியங்கி உதவியாளர்.',
  },
  answer_order: {
    en: 'This is about your {brand} order: {item}, ₹{amount}, order number ending {awb}.',
    hinglish: 'Yeh aapke {brand} order ke baare mein hai: {item}, ₹{amount}, order number ke aakhri ank {awb}.',
    hi: 'यह आपके {brand} ऑर्डर के बारे में है: {item}, ₹{amount}, ऑर्डर नंबर के आख़िरी अंक {awb}।',
    ta: 'இது உங்கள் {brand} ஆர்டர் பற்றியது: {item}, ₹{amount}, ஆர்டர் எண்ணின் கடைசி இலக்கங்கள் {awb}.',
  },
  answer_amount: {
    en: 'The amount to pay is ₹{amount}.',
    hinglish: 'Pay karne ka amount ₹{amount} hai.',
    hi: 'भुगतान की राशि ₹{amount} है।',
    ta: 'செலுத்த வேண்டிய தொகை ₹{amount}.',
  },
  answer_why: {
    en: 'The last delivery attempt was not completed.',
    hinglish: 'Pichli delivery poori nahi ho payi thi.',
    hi: 'पिछली डिलीवरी पूरी नहीं हो पाई थी।',
    ta: 'கடந்த டெலிவரி முயற்சி நிறைவடையவில்லை.',
  },
  not_booked: {
    en: 'A new delivery is not booked yet.',
    hinglish: 'Nayi delivery abhi book nahi hui hai.',
    hi: 'नई डिलीवरी अभी बुक नहीं हुई है।',
    ta: 'புதிய டெலிவரி இன்னும் பதிவாகவில்லை.',
  },
  desk_hello: {
    en: 'Hi {name}, I am from the {brand} delivery team. I have read your messages and I will help you now.',
    hinglish: 'Namaste {name}, hum {brand} ki delivery team se hain. Humne aapke messages padh liye hain, ab hum aapki madad karenge.',
    hi: 'नमस्ते {name}, हम {brand} की डिलीवरी टीम से हैं। हमने आपके संदेश पढ़ लिए हैं, अब हम आपकी मदद करेंगे।',
    ta: 'வணக்கம் {name}, நான் {brand} டெலிவரி குழுவிலிருந்து பேசுகிறேன். உங்கள் செய்திகளைப் படித்தேன், இப்போது உதவுகிறேன்.',
  },
  desk_checking: {
    en: 'I am checking this with the courier. I will reply here.',
    hinglish: 'Hum yeh courier se check kar rahe hain. Hum yahin reply karenge.',
    hi: 'हम यह कूरियर से पता कर रहे हैं। हम यहीं जवाब देंगे।',
    ta: 'இதை கூரியரிடம் விசாரிக்கிறேன். இங்கேயே பதில் சொல்கிறேன்.',
  },
  desk_call: {
    en: 'May we call you now about this delivery?',
    hinglish: 'Kya hum is delivery ke baare mein aapko abhi call kar sakte hain?',
    hi: 'क्या हम इस डिलीवरी के बारे में आपको अभी कॉल कर सकते हैं?',
    ta: 'இந்த டெலிவரி பற்றி இப்போது உங்களை அழைக்கலாமா?',
  },
  reminder: {
    en: 'Just one reminder about your {item} from {brand}.',
    hinglish: '{brand} ke {item} ke baare mein ek hi reminder.',
    hi: '{brand} के {item} के बारे में एक रिमाइंडर।',
    ta: '{brand}-இன் {item} பற்றிய ஒரே ஒரு நினைவூட்டல்.',
  },
} satisfies Record<string, Text>

export type ReplyKey = keyof typeof T
export type Vars = Record<string, string | number>
export interface Say {
  key: ReplyKey
  vars?: Vars
}

const WEEKDAY: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
}
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH: Record<Lang, string[]> = {
  en: EN_MONTHS,
  hinglish: EN_MONTHS,
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
}
const SLOT: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
}
const OR: Record<Lang, string> = { en: 'or', hinglish: 'ya', hi: 'या', ta: 'அல்லது' }

export function formatDate(date: string, lang: Lang): string {
  const [, month, day] = date.split('-').map(Number) as [number, number, number]
  return `${WEEKDAY[lang][weekday(date)]} ${day} ${MONTH[lang][month - 1]}`
}

export const formatSlot = (slot: Slot, lang: Lang) => SLOT[lang][slot]

export function joinOr(items: string[], lang: Lang): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} ${OR[lang]} ${items.at(-1)}`
}

export function render(say: Say, lang: Lang, base: Vars): string {
  const vars = { ...base, ...say.vars }
  return T[say.key][lang].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''))
}

export const ALL_REPLIES: Record<ReplyKey, Text> = T
