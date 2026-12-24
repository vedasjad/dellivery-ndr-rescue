export interface Heard {
  text: string
  inputTokens: number
  outputTokens: number
}
export interface Listener {
  readonly model: string
  hear(wav: Buffer, words: string[]): Promise<Heard>
}

export class ListenerBusy extends Error {}

const LANGUAGES = ['en-IN', 'hi-IN', 'ta-IN']
const USUAL_WORDS = ['Dellivery', 'UPI', 'COD', 'cash on delivery', 'reschedule', 'cancel', 'return']

export class GeminiListener implements Listener {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs = 8_000,
  ) {}

  async hear(wav: Buffer, words: string[]): Promise<Heard> {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'x-goog-api-key': this.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        store: false,
        input: [{ type: 'audio', data: wav.toString('base64'), mime_type: 'audio/wav' }],
        generation_config: { transcription_config: { language_codes: LANGUAGES, custom_vocabulary: [...USUAL_WORDS, ...words] } },
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (response.status === 429) throw new ListenerBusy('Speech quota reached')
    if (!response.ok) throw new Error(`Speech HTTP ${response.status}`)
    const body = (await response.json()) as {
      steps?: { type: string; content?: { text?: string }[] }[]
      usage?: { total_input_tokens?: number; total_output_tokens?: number }
    }
    const text = (body.steps ?? [])
      .filter((step) => step.type === 'model_output')
      .flatMap((step) => step.content ?? [])
      .map((part) => part.text ?? '')
      .join(' ')
      .trim()
    return { text, inputTokens: body.usage?.total_input_tokens ?? 0, outputTokens: body.usage?.total_output_tokens ?? 0 }
  }
}
