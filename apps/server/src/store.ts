import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { FULL_PERMS, type DeviceInfo, type Perms } from '@sweetdesk/protocol'
import { config } from './config.ts'
import { getRecord, listRecords, setRequireConsent as setRecordConsent, upsertRecord, type DeviceRecord } from './registry.ts'

export type AgentConn = {
  ws: WebSocket
  device: DeviceInfo
}

export type UserConn = {
  ws: WebSocket
  userId: string
  tenantId: string
}

export type ChannelSockets = {
  agent?: WebSocket
  browser?: WebSocket
}

export type Session = {
  id: string
  tenantId: string
  deviceId: string
  userId: string
  perms: Perms
  needConsent: boolean
  transport: 'ws'
  createdAt: number
  channels: Map<string, ChannelSockets>
}

const agents = new Map<string, AgentConn>()
const users = new Set<UserConn>()
const sessions = new Map<string, Session>()
// session id -> { reason, at } so a browser that connects the relay right after a
// rejection still gets a meaningful close reason instead of "no-session"
const rejected = new Map<string, { reason: string; at: number }>()

export function rejectSession(id: string, reason: string): void {
  rejected.set(id, { reason, at: Date.now() })
  if (rejected.size > 256) {
    const cutoff = Date.now() - 10 * 60 * 1000
    for (const [sid, entry] of rejected) {
      if (entry.at < cutoff) rejected.delete(sid)
    }
  }
  closeSession(id, reason)
}

export function rejectReason(id: string): string | null {
  const entry = rejected.get(id)
  if (!entry) return null
  if (Date.now() - entry.at > 10 * 60 * 1000) {
    rejected.delete(id)
    return null
  }
  return entry.reason
}

export function publicDevice(device: DeviceInfo): DeviceInfo {
  return { ...device }
}

// Registry record -> public device info, never leaking the device key.
function recordToDevice(rec: DeviceRecord): DeviceInfo {
  return {
    id: rec.id,
    tenantId: rec.tenantId,
    name: rec.name,
    caps: rec.caps as DeviceInfo['caps'],
    online: false,
    lastSeen: rec.lastSeen,
    requireConsent: rec.requireConsent,
    os: rec.os,
  }
}

export function listDevices(tenantId: string): DeviceInfo[] {
  const out = new Map<string, DeviceInfo>()
  // offline devices from the persisted registry, so they stay visible and configurable
  for (const rec of listRecords(tenantId)) {
    out.set(rec.id, recordToDevice(rec))
  }
  for (const { device } of agents.values()) {
    if (device.tenantId === tenantId) out.set(device.id, publicDevice(device))
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function getAgent(deviceId: string): AgentConn | undefined {
  return agents.get(deviceId)
}

export function setRequireConsent(deviceId: string, tenantId: string, value: boolean): DeviceInfo | null {
  const existing = getRecord(deviceId)
  if (!existing || existing.tenantId !== tenantId) return null
  const rec = setRecordConsent(deviceId, value)
  if (!rec) return null
  const conn = agents.get(deviceId)
  if (conn && conn.device.tenantId === tenantId) {
    conn.device = { ...conn.device, requireConsent: value }
    broadcastToTenant(tenantId, { v: 1, t: 'device.updated', device: publicDevice(conn.device) })
    return publicDevice(conn.device)
  }
  const offline: DeviceInfo = recordToDevice(rec)
  broadcastToTenant(tenantId, { v: 1, t: 'device.updated', device: offline })
  return offline
}

export function upsertAgent(ws: WebSocket, device: DeviceInfo): DeviceInfo {
  const existing = agents.get(device.id)
  if (existing && existing.ws !== ws) {
    try {
      existing.ws.close(4000, 'replaced')
    } catch {
      /* ignore */
    }
  }
  const persisted = getRecord(device.id)
  const next: DeviceInfo = {
    ...device,
    tenantId: device.tenantId || config.tenantId,
    requireConsent: persisted?.requireConsent ?? device.requireConsent,
    online: true,
    lastSeen: Date.now(),
  }
  upsertRecord({
    id: next.id,
    tenantId: next.tenantId,
    name: next.name,
    os: next.os,
    caps: next.caps,
    lastSeen: next.lastSeen,
  })
  agents.set(device.id, { ws, device: next })
  return next
}

export function removeAgent(ws: WebSocket): DeviceInfo | null {
  for (const [id, conn] of agents) {
    if (conn.ws === ws) {
      agents.delete(id)
      closeDeviceSessions(id, 'agent-offline')
      const gone: DeviceInfo = { ...conn.device, online: false, lastSeen: Date.now() }
      upsertRecord({
        id: gone.id,
        tenantId: gone.tenantId,
        name: gone.name,
        os: gone.os,
        caps: gone.caps,
        lastSeen: gone.lastSeen,
      })
      return gone
    }
  }
  return null
}

export function addUser(conn: UserConn): void {
  users.add(conn)
}

export function removeUser(ws: WebSocket): void {
  for (const conn of users) {
    if (conn.ws === ws) users.delete(conn)
  }
}

export function broadcastToTenant(tenantId: string, payload: unknown): void {
  const raw = JSON.stringify(payload)
  for (const conn of users) {
    if (conn.tenantId !== tenantId) continue
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(raw)
  }
}

export function createSession(opts: {
  deviceId: string
  userId: string
  tenantId: string
  perms?: Perms
  needConsent: boolean
}): Session {
  for (const session of sessions.values()) {
    if (session.deviceId === opts.deviceId) closeSession(session.id, 'replaced')
  }
  const session: Session = {
    id: randomUUID(),
    tenantId: opts.tenantId,
    deviceId: opts.deviceId,
    userId: opts.userId,
    perms: opts.perms ?? FULL_PERMS,
    needConsent: opts.needConsent,
    transport: 'ws',
    createdAt: Date.now(),
    channels: new Map(),
  }
  sessions.set(session.id, session)
  return session
}

export function getSession(id: string): Session | undefined {
  return sessions.get(id)
}

export function attachChannel(
  sessionId: string,
  channel: string,
  role: 'agent' | 'browser',
  ws: WebSocket,
): ChannelSockets | null {
  const session = sessions.get(sessionId)
  if (!session) return null
  let pair = session.channels.get(channel)
  if (!pair) {
    pair = {}
    session.channels.set(channel, pair)
  }
  const prev = pair[role]
  if (prev && prev !== ws) {
    try {
      prev.close(4000, 'replaced')
    } catch {
      /* ignore */
    }
  }
  pair[role] = ws
  return pair
}

export function detachChannel(ws: WebSocket): void {
  for (const session of sessions.values()) {
    for (const [channel, pair] of session.channels) {
      if (pair.agent === ws) pair.agent = undefined
      if (pair.browser === ws) pair.browser = undefined
      if (!pair.agent && !pair.browser) session.channels.delete(channel)
    }
  }
}

export function closeSession(id: string, reason: string): void {
  const session = sessions.get(id)
  if (!session) return
  sessions.delete(id)
  for (const pair of session.channels.values()) {
    for (const side of [pair.agent, pair.browser]) {
      if (!side || side.readyState !== WebSocket.OPEN) continue
      try {
        side.close(4001, reason)
      } catch {
        /* ignore */
      }
    }
  }
}

function closeDeviceSessions(deviceId: string, reason: string): void {
  for (const session of [...sessions.values()]) {
    if (session.deviceId === deviceId) closeSession(session.id, reason)
  }
}

const SESSION_WAIT_BROWSER_MS = 60 * 1000

// Close sessions that never got a browser on the relay (agent is streaming
// into the void) or have outlived their relay-token TTL.
export function cleanupSessions(): void {
  const now = Date.now()
  const maxAgeMs = config.sessionTtlSec * 1000
  for (const [id, session] of [...sessions]) {
    const browser = session.channels.get('desktop')?.browser
    if (!browser && now - session.createdAt > SESSION_WAIT_BROWSER_MS) {
      closeSession(id, 'timeout')
      continue
    }
    if (now - session.createdAt > maxAgeMs) {
      closeSession(id, 'expired')
    }
  }
}

export function sendAgent(deviceId: string, payload: unknown): boolean {
  const conn = agents.get(deviceId)
  if (!conn || conn.ws.readyState !== WebSocket.OPEN) return false
  conn.ws.send(JSON.stringify(payload))
  return true
}
