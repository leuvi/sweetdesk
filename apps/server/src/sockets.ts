import { randomBytes } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { DeviceCaps, DeviceInfo } from '@sweetdesk/protocol'
import { config } from './config.ts'
import { verifyRelayToken, verifyUserToken } from './auth.ts'
import { consumeEnrollmentTicket } from './enrollment.ts'
import {
  authenticateDevice,
  confirmDeviceCredential,
  getRecord,
  upsertRecordDurable,
  type DeviceRecord,
} from './registry.ts'
import {
  addUser,
  attachChannel,
  broadcastToTenant,
  detachChannel,
  getSession,
  listDevices,
  publicDevice,
  rejectReason,
  rejectSession,
  removeAgent,
  removeUser,
  upsertAgent,
} from './store.ts'

const OPEN = WebSocket.OPEN

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === OPEN) ws.send(JSON.stringify(payload))
}

function pipe(a: WebSocket, b: WebSocket): void {
  const forward = (from: WebSocket, to: WebSocket) => {
    from.on('message', (data, isBinary) => {
      if (to.readyState === OPEN) to.send(data, { binary: isBinary })
    })
    from.on('close', () => {
      if (to.readyState === OPEN) to.close(4002, 'peer-closed')
    })
    from.on('error', () => {
      if (to.readyState === OPEN) to.close(4003, 'peer-error')
    })
  }
  forward(a, b)
  forward(b, a)
}

function maybePipe(agent?: WebSocket, browser?: WebSocket, channel = 'desktop'): void {
  if (!agent || !browser) return
  if ((agent as WebSocket & { __piped?: boolean }).__piped) return
  if ((browser as WebSocket & { __piped?: boolean }).__piped) return
  ;(agent as WebSocket & { __piped?: boolean }).__piped = true
  ;(browser as WebSocket & { __piped?: boolean }).__piped = true
  sendJson(agent, { t: 'relay.ready', channel })
  sendJson(browser, { t: 'relay.ready', channel })
  pipe(agent, browser)
}

function urlOf(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', 'http://localhost')
}

type AgentIncoming = {
  t?: string
  kind?: string
  enroll_token?: string
  device_id?: string
  device_key?: string
  supports_device_key?: boolean
  tenant_id?: string
  name?: string
  os?: string
  caps?: unknown
  reason?: string
  session_id?: string
}

async function handleAgent(ws: WebSocket): Promise<void> {
  let registered: DeviceInfo | null = null
  let registering = false

  const fail = (message: string): void => {
    sendJson(ws, { v: 1, t: 'error', message })
    ws.close(4403, 'forbidden')
  }

  const connectRecord = (msg: AgentIncoming, rec: DeviceRecord, issuedKey?: string): void => {
    if (ws.readyState !== OPEN) return
    const caps: DeviceCaps[] = Array.isArray(msg.caps) ? (msg.caps as DeviceCaps[]) : ['desktop']
    const device: DeviceInfo = {
      id: rec.id,
      tenantId: rec.tenantId,
      name: msg.name || rec.name || 'unnamed',
      caps,
      online: true,
      lastSeen: Date.now(),
      requireConsent: rec.requireConsent,
      os: msg.os || rec.os || 'unknown',
    }
    registered = upsertAgent(ws, device)
    sendJson(ws, {
      v: 1,
      t: 'welcome',
      device_id: registered.id,
      tenant_id: registered.tenantId,
      ...(issuedKey ? { device_key: issuedKey } : {}),
    })
    broadcastToTenant(registered.tenantId, { v: 1, t: 'device.updated', device: publicDevice(registered) })
  }

  const enroll = async (msg: AgentIncoming, tenantId: string): Promise<void> => {
    const deviceId = msg.device_id ?? ''
    const existing = getRecord(deviceId)
    if (existing && (existing.credentialConfirmed || existing.tenantId !== tenantId)) {
      fail('device already enrolled')
      return
    }
    const caps: DeviceCaps[] = Array.isArray(msg.caps) ? (msg.caps as DeviceCaps[]) : ['desktop']
    const deviceKey = randomBytes(32).toString('hex')
    let rec: DeviceRecord
    try {
      rec = await upsertRecordDurable({
        id: deviceId,
        tenantId,
        name: msg.name || existing?.name || 'unnamed',
        os: msg.os || existing?.os || 'unknown',
        caps,
        deviceKey,
        credentialConfirmed: false,
        lastSeen: Date.now(),
      })
    } catch (err) {
      console.warn('[sweetdesk] failed to persist issued device credential:', err)
      sendJson(ws, { v: 1, t: 'error', message: 'credential persistence failed' })
      ws.close(1011, 'persistence-failed')
      return
    }
    connectRecord(msg, rec, deviceKey)
  }

  const onMessage = async (raw: WebSocket.RawData): Promise<void> => {
    let msg: AgentIncoming
    try {
      msg = JSON.parse(String(raw)) as AgentIncoming
    } catch {
      fail('invalid json')
      return
    }
    if (msg.t === 'heartbeat') {
      if (registered) sendJson(ws, { v: 1, t: 'heartbeat' })
      else fail('agent not authenticated')
      return
    }
    if (msg.t === 'credential.ack') {
      if (!registered || !msg.device_key || !confirmDeviceCredential(registered.id, msg.device_key)) {
        fail('bad device credentials')
      }
      return
    }
    if (msg.t === 'session.reject') {
      if (!registered) {
        fail('agent not authenticated')
        return
      }
      const sessionId = msg.session_id ?? ''
      const session = getSession(sessionId)
      if (!session || session.deviceId !== registered.id) {
        sendJson(ws, { v: 1, t: 'error', message: 'unknown session' })
        return
      }
      const reason = msg.reason === 'timeout' ? 'timeout' : 'declined'
      rejectSession(sessionId, reason)
      return
    }
    if (msg.t !== 'hello' || msg.kind !== 'agent') {
      if (!registered) fail('agent not authenticated')
      return
    }
    if (registered || registering) {
      fail('duplicate hello')
      return
    }
    registering = true
    const deviceId = msg.device_id ?? ''
    if (!deviceId) {
      fail('missing device_id')
      return
    }

    // Reconnect with per-device credential (normal path after enrollment).
    if (msg.device_key) {
      const rec = authenticateDevice(deviceId, msg.device_key)
      if (!rec) {
        fail('bad device credentials')
        return
      }
      connectRecord(msg, rec)
      return
    }

    const existing = getRecord(deviceId)
    const legacyToken = msg.enroll_token === config.enrollToken
    const legacyReconnect =
      config.allowLegacyEnroll &&
      legacyToken &&
      msg.supports_device_key !== true &&
      existing &&
      !existing.credentialConfirmed
    if (legacyReconnect) {
      connectRecord(msg, existing)
      return
    }

    if (msg.supports_device_key !== true) {
      fail('agent upgrade required')
      return
    }

    const ticket = consumeEnrollmentTicket(msg.enroll_token ?? '')
    if (ticket) {
      await enroll(msg, ticket.tenantId)
      return
    }

    // The reusable token is a development convenience only.
    if (!config.production && legacyToken) {
      await enroll(msg, config.tenantId)
      return
    }

    fail('bad enrollment ticket')
  }

  ws.on('message', (raw) => {
    void onMessage(raw).catch((err) => {
      console.warn('[sweetdesk] agent message failed:', err)
      if (ws.readyState === OPEN) ws.close(1011, 'internal-error')
    })
  })
  ws.on('close', () => {
    const gone = removeAgent(ws)
    if (gone) {
      broadcastToTenant(gone.tenantId, {
        v: 1,
        t: 'device.updated',
        device: gone,
      })
    }
  })
}

async function handleUser(ws: WebSocket, req: IncomingMessage): Promise<void> {
  const url = urlOf(req)
  const token = url.searchParams.get('token') ?? ''
  let user
  try {
    user = await verifyUserToken(token)
  } catch {
    ws.close(4401, 'unauthorized')
    return
  }
  addUser({ ws, userId: user.id, tenantId: user.tenantId })
  sendJson(ws, {
    v: 1,
    t: 'devices',
    devices: listDevices(user.tenantId),
  })
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as { t?: string }
      if (msg.t === 'heartbeat') sendJson(ws, { v: 1, t: 'heartbeat' })
    } catch {
      /* ignore */
    }
  })
  ws.on('close', () => removeUser(ws))
}

async function handleRelay(ws: WebSocket, req: IncomingMessage, sessionId: string): Promise<void> {
  const url = urlOf(req)
  const token = url.searchParams.get('token') ?? ''
  const role = url.searchParams.get('role') === 'agent' ? 'agent' : 'browser'
  const channel = url.searchParams.get('channel') ?? 'desktop'
  let claims
  try {
    claims = await verifyRelayToken(token)
  } catch {
    ws.close(4401, 'unauthorized')
    return
  }
  if (claims.sid !== sessionId || claims.channel !== channel) {
    ws.close(4403, 'forbidden')
    return
  }
  const pair = attachChannel(sessionId, channel, role, ws)
  if (!pair) {
    const reason = rejectReason(sessionId)
    ws.close(reason ? 4403 : 4404, reason ?? 'no-session')
    return
  }
  maybePipe(pair.agent, pair.browser, channel)
  ws.on('close', () => detachChannel(ws))
}

export function attachWebSockets(server: Server): void {
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const url = urlOf(req)
    const pathname = url.pathname
    const isAgent = pathname === '/agent'
    const isUser = pathname === '/user'
    const relayMatch = pathname.match(/^\/relay\/([^/]+)$/)
    if (!isAgent && !isUser && !relayMatch) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (isAgent) void handleAgent(ws)
      else if (isUser) void handleUser(ws, req)
      else if (relayMatch) void handleRelay(ws, req, relayMatch[1])
    })
  })
}
