import { randomBytes } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { DeviceCaps, DeviceInfo } from '@sweetdesk/protocol'
import { config } from './config.ts'
import { verifyRelayToken, verifyUserToken } from './auth.ts'
import { getRecord, upsertRecord } from './registry.ts'
import {
  addUser,
  attachChannel,
  broadcastToTenant,
  detachChannel,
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
  tenant_id?: string
  name?: string
  os?: string
  caps?: unknown
  reason?: string
  session_id?: string
}

async function handleAgent(ws: WebSocket): Promise<void> {
  let registered: DeviceInfo | null = null
  ws.on('message', (raw) => {
    let msg: AgentIncoming
    try {
      msg = JSON.parse(String(raw)) as AgentIncoming
    } catch {
      sendJson(ws, { v: 1, t: 'error', message: 'invalid json' })
      return
    }
    if (msg.t === 'heartbeat') {
      sendJson(ws, { v: 1, t: 'heartbeat' })
      return
    }
    if (msg.t === 'session.reject') {
      const reason = msg.reason === 'timeout' ? 'timeout' : 'declined'
      rejectSession(msg.session_id ?? '', reason)
      return
    }
    if (msg.t !== 'hello' || msg.kind !== 'agent') return
    const deviceId = msg.device_id ?? ''
    if (!deviceId) {
      sendJson(ws, { v: 1, t: 'error', message: 'missing device_id' })
      ws.close(4403, 'forbidden')
      return
    }
    const caps: DeviceCaps[] = Array.isArray(msg.caps) ? (msg.caps as DeviceCaps[]) : ['desktop']

    // Reconnect with per-device credential (normal path after enrollment).
    if (msg.device_key) {
      const rec = getRecord(deviceId)
      if (!rec || !rec.deviceKey || rec.deviceKey !== msg.device_key) {
        sendJson(ws, { v: 1, t: 'error', message: 'bad device credentials' })
        ws.close(4403, 'forbidden')
        return
      }
      const device: DeviceInfo = {
        id: deviceId,
        tenantId: rec.tenantId,
        name: msg.name || rec.name || 'unnamed',
        caps,
        online: true,
        lastSeen: Date.now(),
        requireConsent: rec.requireConsent,
        os: msg.os || rec.os || 'unknown',
      }
      registered = upsertAgent(ws, device)
      sendJson(ws, { v: 1, t: 'welcome', device_id: registered.id, tenant_id: registered.tenantId })
      broadcastToTenant(registered.tenantId, { v: 1, t: 'device.updated', device: publicDevice(registered) })
      return
    }

    // First enrollment with the enroll token.
    if (msg.enroll_token === config.enrollToken) {
      const existing = getRecord(deviceId)
      if (existing && existing.deviceKey) {
        sendJson(ws, { v: 1, t: 'error', message: 'device already enrolled' })
        ws.close(4403, 'forbidden')
        return
      }
      const deviceKey = randomBytes(32).toString('hex')
      upsertRecord({
        id: deviceId,
        tenantId: config.tenantId,
        name: msg.name || 'unnamed',
        os: msg.os || 'unknown',
        caps,
        deviceKey,
        lastSeen: Date.now(),
      })
      const device: DeviceInfo = {
        id: deviceId,
        tenantId: config.tenantId,
        name: msg.name || 'unnamed',
        caps,
        online: true,
        lastSeen: Date.now(),
        requireConsent: false,
        os: msg.os || 'unknown',
      }
      registered = upsertAgent(ws, device)
      sendJson(ws, {
        v: 1,
        t: 'welcome',
        device_id: registered.id,
        tenant_id: registered.tenantId,
        device_key: deviceKey,
      })
      broadcastToTenant(registered.tenantId, { v: 1, t: 'device.updated', device: publicDevice(registered) })
      return
    }

    sendJson(ws, { v: 1, t: 'error', message: 'bad enroll token' })
    ws.close(4403, 'forbidden')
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
