import { createHash, randomBytes } from 'node:crypto'
import { config } from './config.ts'

type EnrollmentTicket = {
  tenantId: string
  expiresAt: number
}

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export class EnrollmentTickets {
  readonly #tickets = new Map<string, EnrollmentTicket>()

  constructor(
    readonly ttlMs: number,
    readonly maxTickets = 4096,
  ) {}

  issue(tenantId: string, now = Date.now()): string {
    this.#prune(now)
    while (this.#tickets.size >= this.maxTickets) {
      const oldest = this.#tickets.keys().next().value as string | undefined
      if (!oldest) break
      this.#tickets.delete(oldest)
    }
    const token = `sdet_${randomBytes(32).toString('base64url')}`
    this.#tickets.set(digest(token), { tenantId, expiresAt: now + this.ttlMs })
    return token
  }

  consume(token: string, now = Date.now()): { tenantId: string } | null {
    if (!token) return null
    const key = digest(token)
    const ticket = this.#tickets.get(key)
    if (!ticket) return null
    this.#tickets.delete(key)
    if (now >= ticket.expiresAt) return null
    return { tenantId: ticket.tenantId }
  }

  #prune(now: number): void {
    for (const [key, ticket] of this.#tickets) {
      if (now >= ticket.expiresAt) this.#tickets.delete(key)
    }
  }
}

const enrollmentTickets = new EnrollmentTickets(config.enrollmentTicketTtlSec * 1000)

export function issueEnrollmentTicket(tenantId: string): string {
  return enrollmentTickets.issue(tenantId)
}

export function consumeEnrollmentTicket(token: string): { tenantId: string } | null {
  return enrollmentTickets.consume(token)
}
