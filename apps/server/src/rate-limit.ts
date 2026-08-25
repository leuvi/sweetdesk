export type ForwardedHeaders = {
  forwardedFor?: string
  realIp?: string
}

export function resolveClientIp(
  remoteAddress: string | undefined,
  headers: ForwardedHeaders,
  trustProxy: boolean,
): string {
  const remote = remoteAddress?.trim() || 'unknown'
  if (!trustProxy) return remote

  const realIp = headers.realIp?.trim()
  if (realIp) return realIp

  const forwarded = headers.forwardedFor
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  return forwarded?.at(-1) ?? remote
}

export class FixedWindowRateLimiter {
  readonly #entries = new Map<string, { count: number; resetAt: number }>()

  constructor(
    readonly maxAttempts: number,
    readonly windowMs: number,
    readonly maxEntries = 10_000,
  ) {}

  isLimited(key: string, now = Date.now()): boolean {
    const entry = this.#entries.get(key)
    if (!entry) return false
    if (now >= entry.resetAt) {
      this.#entries.delete(key)
      return false
    }
    return entry.count >= this.maxAttempts
  }

  recordFailure(key: string, now = Date.now()): void {
    const entry = this.#entries.get(key)
    if (!entry || now >= entry.resetAt) {
      this.#prune(now)
      while (this.#entries.size >= this.maxEntries) {
        const oldest = this.#entries.keys().next().value as string | undefined
        if (!oldest) break
        this.#entries.delete(oldest)
      }
      this.#entries.set(key, { count: 1, resetAt: now + this.windowMs })
      return
    }
    entry.count++
  }

  reset(key: string): void {
    this.#entries.delete(key)
  }

  #prune(now: number): void {
    for (const [key, entry] of this.#entries) {
      if (now >= entry.resetAt) this.#entries.delete(key)
    }
  }
}
