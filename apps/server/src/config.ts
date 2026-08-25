const DEV_DEFAULTS = {
  jwtSecret: 'sweetdesk-dev-secret',
  relaySecret: 'sweetdesk-dev-relay-secret',
  adminPassword: 'sweetdesk',
  enrollToken: 'dev-enroll',
} as const

function isProduction(): boolean {
  const env = (process.env.SWEETDESK_ENV ?? process.env.NODE_ENV ?? '').toLowerCase()
  return env === 'production' || env === 'prod'
}

function failProduction(msg: string): never {
  console.error(`[sweetdesk] refusing to start: ${msg}`)
  console.error('[sweetdesk] set SWEETDESK_ENV=development to acknowledge dev defaults.')
  process.exit(1)
}

const production = isProduction()

if (production) {
  if (!process.env.SWEETDESK_JWT_SECRET || process.env.SWEETDESK_JWT_SECRET === DEV_DEFAULTS.jwtSecret) {
    failProduction('SWEETDESK_JWT_SECRET is not set (or is the dev default).')
  }
  if (!process.env.SWEETDESK_RELAY_SECRET || process.env.SWEETDESK_RELAY_SECRET === DEV_DEFAULTS.relaySecret) {
    failProduction('SWEETDESK_RELAY_SECRET is not set (or is the dev default).')
  }
  if (!process.env.SWEETDESK_ADMIN_PASSWORD || process.env.SWEETDESK_ADMIN_PASSWORD === DEV_DEFAULTS.adminPassword) {
    failProduction('SWEETDESK_ADMIN_PASSWORD is not set (or is the dev default).')
  }
  if (!process.env.SWEETDESK_ENROLL_TOKEN || process.env.SWEETDESK_ENROLL_TOKEN === DEV_DEFAULTS.enrollToken) {
    failProduction('SWEETDESK_ENROLL_TOKEN is not set (or is the dev default).')
  }
}

function defaultAgentUrl(): string {
  if (process.env.SWEETDESK_AGENT_URL) return process.env.SWEETDESK_AGENT_URL
  const pub = process.env.SWEETDESK_PUBLIC_URL
  if (pub?.startsWith('https://')) return pub.replace(/^https:/, 'wss:')
  if (pub?.startsWith('http://') && !pub.includes('5173')) return pub.replace(/^http:/, 'ws:')
  return 'ws://127.0.0.1:8787'
}

function corsOrigins(): string[] {
  const raw = process.env.SWEETDESK_WEB_ORIGIN
  if (raw) return raw.split(',').map((s) => s.trim()).filter(Boolean)
  return ['http://localhost:5173', 'http://127.0.0.1:5173']
}

function tlsConfig(): { cert: string; key: string } | null {
  const cert = process.env.SWEETDESK_TLS_CERT
  const key = process.env.SWEETDESK_TLS_KEY
  if (cert && key) return { cert, key }
  if (cert || key) {
    console.error('[sweetdesk] SWEETDESK_TLS_CERT and SWEETDESK_TLS_KEY must be set together; TLS disabled.')
  }
  return null
}

export const config = {
  port: Number(process.env.SWEETDESK_PORT ?? 8787),
  production,
  jwtSecret: process.env.SWEETDESK_JWT_SECRET ?? DEV_DEFAULTS.jwtSecret,
  relaySecret: process.env.SWEETDESK_RELAY_SECRET ?? DEV_DEFAULTS.relaySecret,
  adminUser: process.env.SWEETDESK_ADMIN_USER ?? 'admin',
  adminPassword: process.env.SWEETDESK_ADMIN_PASSWORD ?? DEV_DEFAULTS.adminPassword,
  enrollToken: process.env.SWEETDESK_ENROLL_TOKEN ?? DEV_DEFAULTS.enrollToken,
  tenantId: process.env.SWEETDESK_TENANT ?? 'default',
  tokenTtlSec: 60 * 60 * 12,
  sessionTtlSec: 60 * 30,
  consentTimeoutSec: Number(process.env.SWEETDESK_CONSENT_TIMEOUT ?? 30),
  agentUrl: defaultAgentUrl(),
  agentExe: process.env.SWEETDESK_AGENT_EXE ?? '',
  dataDir: process.env.SWEETDESK_DATA_DIR ?? 'data',
  webDist: process.env.SWEETDESK_WEB_DIST ?? 'apps/web/dist',
  corsOrigins: corsOrigins(),
  tls: tlsConfig(),
}

export const ADMIN_USER_ID = 'user-admin'
