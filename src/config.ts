import { existsSync } from 'node:fs'
import { z } from 'zod'

if (existsSync('.env')) process.loadEnvFile('.env')

const flag = z
  .enum(['on', 'off'])
  .default('off')
  .transform((value) => value === 'on')

const EnvSchema = z.object({
  PORT: z.coerce.number().default(8080),
  DB_PATH: z.string().default('data/app.db'),
  TMS_BASE_URL: z.url().default('https://d2fx6o52qv8n2b.cloudfront.net'),
  TMS_API_KEY: z.string().optional(),
  EVAL_HOOKS: flag,
  POLL_TMS: flag,
  POLL_EVERY_SECONDS: z.coerce.number().default(30),
  CONTACTS_PER_MINUTE: z.coerce.number().default(2),
  SIMULATE_CUSTOMERS: flag,
  PUBLIC_URL: z.url().optional(),
  CONSOLE_USERS: z.string().default(''),
  COOKIE_SECRET: z.string().optional(),
  LLM_PROVIDERS: z.string().default('gemini,claude'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODELS: z.string().default('gemini-3.5-flash-lite,gemini-3.1-flash-lite'),
  SPEECH_MODEL: z.string().default('gemini-transcribe-1'),
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default('claude-haiku-5-5'),
  REMINDER_AFTER_MINUTES: z.coerce.number().default(120),
  HANDOFF_AFTER_MINUTES: z.coerce.number().default(120),
  QUIET_FROM_HOUR: z.coerce.number().default(21),
  QUIET_UNTIL_HOUR: z.coerce.number().default(8),
  INR_PER_USD: z.coerce.number().default(90),
})

export const config = EnvSchema.parse(
  Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== '')),
)
export const geminiModels = config.GEMINI_MODELS.split(',').map((model) => model.trim())
