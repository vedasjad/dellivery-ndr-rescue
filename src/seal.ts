import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const PREFIX = 'sealed.'

export class Seal {
  private readonly key: Buffer | null

  constructor(secret: string | undefined) {
    this.key = secret ? Buffer.from(hkdfSync('sha256', secret, 'ndr-rescue', 'tms-keys', 32)) : null
  }

  get active() {
    return this.key !== null
  }

  close(text: string): string {
    if (!this.key) return text
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
  }

  open(stored: string): string | null {
    if (!stored.startsWith(PREFIX)) return stored
    if (!this.key) return null
    try {
      const bytes = Buffer.from(stored.slice(PREFIX.length), 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12)).setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
    } catch {
      return null
    }
  }

  isClosed(stored: string) {
    return stored.startsWith(PREFIX)
  }
}
