const PREFIX_CITY: Record<string, string> = {
  '110': 'Delhi',
  '302': 'Jaipur',
  '226': 'Lucknow',
  '400': 'Mumbai',
  '411': 'Pune',
  '500': 'Hyderabad',
  '560': 'Bengaluru',
  '600': 'Chennai',
  '641': 'Coimbatore',
  '800': 'Patna',
}

export const CITY_WORDS =
  'delhi|new delhi|jaipur|lucknow|mumbai|bombay|pune|hyderabad|bengaluru|bangalore|chennai|madras|coimbatore|kovai|patna|दिल्ली|जयपुर|लखनऊ|मुंबई|पुणे|पटना|हैदराबाद|सेन्नई|சென்னை|கோயம்புத்தூர்|கோவை'

const TAMIL_CITIES = new Set(['Chennai', 'Coimbatore'])
const HINDI_BELT = new Set(['Delhi', 'Jaipur', 'Lucknow', 'Patna', 'Mumbai'])

export const cityForPincode = (pincode: string): string | null => PREFIX_CITY[pincode.slice(0, 3)] ?? null

export function defaultLanguage(preferred: string | null, city: string) {
  if (preferred === 'hi' || preferred === 'ta' || preferred === 'en' || preferred === 'hinglish') return preferred
  if (TAMIL_CITIES.has(city)) return 'ta'
  if (HINDI_BELT.has(city)) return 'hinglish'
  return 'en'
}
