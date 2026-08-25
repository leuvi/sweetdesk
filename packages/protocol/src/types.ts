import type { Perms } from './perms.ts'

export const PROTOCOL_VERSION = 1 as const
export const DEFAULT_TENANT = 'default'
export const DEFAULT_CHANNEL = 'desktop'

export type Transport = 'ws' | 'webrtc'
export type Channel = 'desktop' | 'files' | 'terminal'
export type Codec = 1 | 2

export const CODEC_JPEG = 1 as const
export const CODEC_H264 = 2 as const

export type DeviceCaps = 'desktop' | 'clipboard' | 'files' | 'terminal'

export type DeviceInfo = {
  id: string
  tenantId: string
  name: string
  caps: DeviceCaps[]
  online: boolean
  lastSeen: number
  requireConsent: boolean
  os: string
}

export type HelloAgent = {
  v: 1
  t: 'hello'
  kind: 'agent'
  tenant_id?: string
  device_id: string
  /** presented on reconnects after enrollment */
  device_key?: string
  /** advertises support for persisting per-device credentials */
  supports_device_key?: boolean
  name: string
  os: string
  caps: DeviceCaps[]
  /** presented on first enrollment only */
  enroll_token?: string
}

export type WelcomeAgent = {
  v: 1
  t: 'welcome'
  device_id: string
  tenant_id: string
  /** returned on enrollment; the agent must persist it for future auth */
  device_key?: string
}

export type Heartbeat = {
  v: 1
  t: 'heartbeat'
}

export type SessionOpen = {
  v: 1
  t: 'session.open'
  session_id: string
  device_id: string
  relay_path: string
  token: string
  perms: Perms
  need_consent: boolean
  transport: Transport
  channel: Channel
  /** display name of the connecting user, shown in the consent prompt */
  user?: string
}

export type SessionClose = {
  v: 1
  t: 'session.close'
  session_id: string
  reason?: string
}

export type SessionReject = {
  v: 1
  t: 'session.reject'
  session_id: string
  reason: string
}

export type HelloUser = {
  v: 1
  t: 'hello'
  kind: 'user'
}

export type DevicesSnapshot = {
  v: 1
  t: 'devices'
  devices: DeviceInfo[]
}

export type DeviceUpdated = {
  v: 1
  t: 'device.updated'
  device: DeviceInfo
}

export type ErrorMsg = {
  v: 1
  t: 'error'
  message: string
}

export type RelayReady = {
  t: 'relay.ready'
  channel: Channel
}

export type AgentControlIn = HelloAgent | Heartbeat | SessionReject | SessionClose
export type AgentControlOut = WelcomeAgent | Heartbeat | SessionOpen | SessionClose | ErrorMsg
export type UserControlIn = HelloUser | Heartbeat
export type UserControlOut = DevicesSnapshot | DeviceUpdated | Heartbeat | ErrorMsg
