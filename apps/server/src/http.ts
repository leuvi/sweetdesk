import { Hono } from 'hono'
import type { Context } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { DEFAULT_CHANNEL, FULL_PERMS } from '@sweetdesk/protocol'
import { buildWindowsAgent, templatePath } from './agentbin.ts'
import { bearerFromHeader, signRelayToken, signUserToken, tryLogin, verifyUserToken } from './auth.ts'
import { config } from './config.ts'
import { issueEnrollmentTicket } from './enrollment.ts'
import { FixedWindowRateLimiter, resolveClientIp } from './rate-limit.ts'
import { createSession, getAgent, listDevices, sendAgent, setRequireConsent } from './store.ts'

const loginLimiter = new FixedWindowRateLimiter(10, 15 * 60 * 1000)

function clientIp(c: Context): string {
  let remoteAddress: string | undefined
  try {
    remoteAddress = getConnInfo(c).remote.address
  } catch {
    // app.request() and some test adapters do not expose a Node socket.
  }
  return resolveClientIp(
    remoteAddress,
    {
      forwardedFor: c.req.header('x-forwarded-for'),
      realIp: c.req.header('x-real-ip'),
    },
    config.trustProxy,
  )
}

export const app = new Hono()

app.use('*', logger())
app.use(
  '*',
  cors({
    origin: config.corsOrigins,
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
)

app.get('/api/health', (c) => c.json({ ok: true, name: 'sweetdesk' }))

app.post('/api/auth/login', async (c) => {
  const ip = clientIp(c)
  const now = Date.now()
  if (loginLimiter.isLimited(ip, now)) {
    return c.json({ error: 'rate_limited' }, 429)
  }
  let body: { username?: string; password?: string }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid_json' }, 400)
  }
  const user = tryLogin(body.username ?? '', body.password ?? '')
  if (!user) {
    loginLimiter.recordFailure(ip, now)
    return c.json({ error: 'invalid_credentials' }, 401)
  }
  loginLimiter.reset(ip)
  const token = await signUserToken(user)
  return c.json({ token, user })
})

app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/auth/login' || c.req.path === '/api/health') return next()
  const token = bearerFromHeader(c.req.header('authorization'))
  if (!token) return c.json({ error: 'unauthorized' }, 401)
  try {
    c.set('user', await verifyUserToken(token))
  } catch {
    return c.json({ error: 'unauthorized' }, 401)
  }
  if (!c.get('user').roles.includes('admin')) {
    return c.json({ error: 'forbidden' }, 403)
  }
  return next()
})

app.get('/api/auth/me', (c) => {
  return c.json({ user: c.get('user') })
})

app.get('/api/devices', (c) => {
  const user = c.get('user')
  return c.json({ devices: listDevices(user.tenantId) })
})

app.patch('/api/devices/:id', async (c) => {
  const user = c.get('user')
  let body: { requireConsent?: boolean }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'invalid_json' }, 400)
  }
  if (typeof body.requireConsent !== 'boolean') {
    return c.json({ error: 'invalid_json' }, 400)
  }
  const device = setRequireConsent(c.req.param('id'), user.tenantId, body.requireConsent)
  if (!device) return c.json({ error: 'device_not_found' }, 404)
  return c.json({ device })
})

app.get('/api/agent/info', (c) => {
  return c.json({
    available: Boolean(templatePath()),
    platform: 'windows-x64',
    agent_url: config.agentUrl,
  })
})

app.get('/api/agent/windows', async (c) => {
  try {
    const ticket = issueEnrollmentTicket(c.get('user').tenantId)
    const buf = await buildWindowsAgent(ticket)
    return new Response(buf as unknown as BodyInit, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="sweetdesk-agent.exe"',
        'content-length': String(buf.byteLength),
        'cache-control': 'no-store',
      },
    })
  } catch {
    return c.json({ error: 'agent_binary_missing' }, 503)
  }
})

app.post('/api/sessions', async (c) => {
  const user = c.get('user')
  const body = await c.req.json<{ device_id?: string }>()
  const deviceId = body.device_id ?? ''
  const agent = getAgent(deviceId)
  if (!agent || agent.device.tenantId !== user.tenantId) {
    return c.json({ error: 'device_offline' }, 404)
  }

  const perms = FULL_PERMS
  const needConsent = agent.device.requireConsent
  const session = createSession({
    deviceId,
    userId: user.id,
    tenantId: user.tenantId,
    perms,
    needConsent,
  })
  const token = await signRelayToken({
    sid: session.id,
    deviceId,
    userId: user.id,
    tenantId: user.tenantId,
    channel: DEFAULT_CHANNEL,
    perms,
  })
  const relayPath = `/relay/${session.id}?channel=${DEFAULT_CHANNEL}`

  const opened = sendAgent(deviceId, {
    v: 1,
    t: 'session.open',
    session_id: session.id,
    device_id: deviceId,
    relay_path: relayPath,
    token,
    perms,
    need_consent: needConsent,
    transport: 'ws',
    channel: DEFAULT_CHANNEL,
    user: user.name,
  })
  if (!opened) {
    return c.json({ error: 'device_offline' }, 409)
  }

  return c.json({
    session_id: session.id,
    device_id: deviceId,
    relay_path: relayPath,
    token,
    perms,
    need_consent: needConsent,
    transport: 'ws',
    channel: DEFAULT_CHANNEL,
    user: user.name,
  })
})

declare module 'hono' {
  interface ContextVariableMap {
    user: {
      id: string
      name: string
      tenantId: string
      roles: string[]
    }
  }
}
