import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { Lang } from './types'

const LANGS = ['en', 'hinglish', 'hi', 'ta'] as const
const ACTIONS = ['reattempt', 'address', 'prepaid', 'rto'] as const

const BrandSchema = z.object({
  tone: z.enum(['formal', 'friendly']),
  languages: z.array(z.enum(LANGS)).min(1),
  allowedActions: z.array(z.enum(ACTIONS)).min(1),
  contact: z.string(),
  pilot: z.boolean(),
})
const FileSchema = z.object({ default: BrandSchema, brands: z.record(z.string(), BrandSchema.partial()) })

export type BrandAction = (typeof ACTIONS)[number]
export type BrandConfig = z.infer<typeof BrandSchema>

const file = FileSchema.parse(JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8')))

export const brandNames = () => Object.keys(file.brands)
export const brandConfig = (name: string): BrandConfig => ({ ...file.default, ...file.brands[name] })
export const allowedLanguage = (brand: BrandConfig, lang: Lang): Lang =>
  brand.languages.includes(lang) ? lang : brand.languages[0]!
