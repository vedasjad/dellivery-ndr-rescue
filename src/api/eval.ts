import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Service } from '../service'

const StartBody = z.object({ awb: z.string().min(1), tms_api_key: z.string().min(1) })
const MessageBody = z.object({ text: z.string() })

const toMessages = (texts: string[]) => texts.map((text) => ({ text }))

export function evalRoutes(app: FastifyInstance, service: Service) {
  app.post('/api/eval/conversations', async (request) => {
    const { awb, tms_api_key } = StartBody.parse(request.body)
    const { id, messages } = await service.start(service.account(tms_api_key, 'eval'), awb, 'eval')
    return { conversation_id: id, messages: toMessages(messages) }
  })

  app.post<{ Params: { id: string } }>('/api/eval/conversations/:id/messages', async (request) => {
    const { text } = MessageBody.parse(request.body)
    return { messages: toMessages(await service.receive(request.params.id, text)) }
  })
}
