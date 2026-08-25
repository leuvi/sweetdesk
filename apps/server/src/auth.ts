import { SignJWT, jwtVerify } from 'jose'
import { ADMIN_USER_ID, config } from './config.ts'

const userSecret = new TextEncoder().encode(config.jwtSecret)
const relaySecret = new TextEncoder().encode(config.relaySecret)

export type AuthUser = {
  id: string
  name: string
  tenantId: string
  roles: string[]
}

export async function signUserToken(user: AuthUser): Promise<string> {
  return new SignJWT({
    name: user.name,
    tenant_id: user.tenantId,
    roles: user.roles,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setAudience('user')
    .setIssuedAt()
    .setExpirationTime(`${config.tokenTtlSec}s`)
    .sign(userSecret)
}

export async function verifyUserToken(token: string): Promise<AuthUser> {
  const { payload } = await jwtVerify(token, userSecret, { audience: 'user' })
  return {
    id: String(payload.sub ?? ''),
    name: String(payload.name ?? ''),
    tenantId: String(payload.tenant_id ?? config.tenantId),
    roles: Array.isArray(payload.roles) ? payload.roles.map(String) : [],
  }
}

export function tryLogin(username: string, password: string): AuthUser | null {
  if (username !== config.adminUser || password !== config.adminPassword) return null
  return {
    id: ADMIN_USER_ID,
    name: username,
    tenantId: config.tenantId,
    roles: ['admin'],
  }
}

export type RelayClaims = {
  sid: string
  deviceId: string
  userId: string
  tenantId: string
  channel: string
  perms: {
    view: boolean
    input: boolean
    clipboardIn: boolean
    clipboardOut: boolean
  }
}

export async function signRelayToken(claims: RelayClaims): Promise<string> {
  return new SignJWT({
    device_id: claims.deviceId,
    user_id: claims.userId,
    tenant_id: claims.tenantId,
    channel: claims.channel,
    perms: claims.perms,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sid)
    .setAudience('relay')
    .setIssuedAt()
    .setExpirationTime(`${config.sessionTtlSec}s`)
    .sign(relaySecret)
}

export async function verifyRelayToken(token: string): Promise<RelayClaims> {
  const { payload } = await jwtVerify(token, relaySecret, { audience: 'relay' })
  const perms = (payload.perms ?? {}) as RelayClaims['perms']
  return {
    sid: String(payload.sub ?? ''),
    deviceId: String(payload.device_id ?? ''),
    userId: String(payload.user_id ?? ''),
    tenantId: String(payload.tenant_id ?? ''),
    channel: String(payload.channel ?? 'desktop'),
    perms: {
      view: Boolean(perms.view),
      input: Boolean(perms.input),
      clipboardIn: Boolean(perms.clipboardIn),
      clipboardOut: Boolean(perms.clipboardOut),
    },
  }
}

export function bearerFromHeader(header: string | undefined): string | null {
  if (!header) return null
  const [kind, token] = header.split(' ')
  if (kind?.toLowerCase() !== 'bearer' || !token) return null
  return token
}
