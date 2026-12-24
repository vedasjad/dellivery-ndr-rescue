import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import fastifyCookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import Fastify from 'fastify'
import { ZodError } from 'zod'
import { chatRoutes } from './api/chat'
import { consoleRoutes } from './api/console'
import { evalRoutes } from './api/eval'
import { type Clock, systemClock } from './clock'
import type { Db } from './db'
import { log } from './log'
import { NotAllowed, NotFound, type Service } from './service'
import type { Listener } from './voice/listener'
import { TmsRejected, TmsUnavailable } from './tms/client'

export interface AppOptions {
  service: Service
  db: Db
  clock?: Clock
  evalHooks: boolean
  liveAccountId?: string | null
  users?: Map<string, string>
  cookieSecret?: string
  status?: () => object
  onWebhook?: () => void
  listener?: Listener | null
  inrPerUsd?: number
}

const WEB_DIST = fileURLToPath(new URL('../web/dist', import.meta.url))

export function buildApp(options: AppOptions) {
  const { service, db, evalHooks, clock = systemClock, liveAccountId = null, users = new Map(), status = () => ({}), listener = null, inrPerUsd = 90 } = options
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: true })
  app.register(fastifyCookie, { secret: options.cookieSecret ?? randomBytes(32).toString('hex') })

  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer').header('x-frame-options', 'DENY')
  })

  app.setErrorHandler((error, _request, reply) => {
    const [code, name] = describe(error)
    if (code >= 500) log('request_failed', { code: name, error })
    const message =
      error instanceof ZodError ? (error.issues[0]?.message ?? 'Invalid request') : code === 500 ? 'Something went wrong' : (error as Error).message
    reply.status(code).send({ error: { code: name, message } })
  })

  app.get('/healthz', () => {
    db.prepare('SELECT 1').get()
    return { ok: true }
  })
  app.post('/api/webhooks/tms', () => {
    options.onWebhook?.()
    return { ok: true }
  })
  if (evalHooks) evalRoutes(app, service)
  chatRoutes(app, { service, db, liveAccountId, listener, inrPerUsd })
  consoleRoutes(app, { service, db, clock, users, status })

  if (existsSync(WEB_DIST)) {
    app.register(fastifyStatic, {
      root: WEB_DIST,
      setHeaders: (reply, path) => {
        if (/[\\/](voice[\\/]\w+|assets)[\\/]/.test(path)) reply.header('cache-control', 'public, max-age=31536000, immutable')
      },
    })
    app.setNotFoundHandler((request, reply) => {
      if (request.method !== 'GET' || request.url.startsWith('/api/')) {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'No such route' } })
      }
      return reply.sendFile('index.html')
    })
  }
  return app
}

function describe(error: unknown): [number, string] {
  if (error instanceof ZodError) return [400, 'BAD_REQUEST']
  if (error instanceof NotFound) return [404, 'NOT_FOUND']
  if (error instanceof NotAllowed) return [409, 'NOT_ALLOWED']
  if (error instanceof TmsRejected) return [error.status === 401 ? 401 : 422, error.code]
  if (error instanceof TmsUnavailable) return [503, 'TMS_UNAVAILABLE']
  return [(error as { statusCode?: number }).statusCode ?? 500, 'INTERNAL']
}
