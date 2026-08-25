import { existsSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.ts'

export type DeviceRecord = {
  id: string
  tenantId: string
  name: string
  os: string
  caps: string[]
  requireConsent: boolean
  /** per-device credential issued at enrollment; empty until enrolled */
  deviceKey: string
  /** true after the agent proves it persisted the issued credential */
  credentialConfirmed: boolean
  lastSeen: number
}

const file = path.resolve(config.dataDir, 'devices.json')

let records = new Map<string, DeviceRecord>()
let loaded = false
let writing: Promise<void> = Promise.resolve()

export async function loadRegistry(): Promise<void> {
  if (loaded) return
  loaded = true
  if (!existsSync(file)) return
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as DeviceRecord[]
    for (const rec of raw) {
      if (!rec?.id) continue
      records.set(rec.id, {
        id: rec.id,
        tenantId: rec.tenantId || config.tenantId,
        name: rec.name || 'unnamed',
        os: rec.os || 'unknown',
        caps: Array.isArray(rec.caps) && rec.caps.length > 0 ? rec.caps : ['desktop', 'clipboard'],
        requireConsent: Boolean(rec.requireConsent),
        deviceKey: typeof rec.deviceKey === 'string' ? rec.deviceKey : '',
        credentialConfirmed: Boolean(rec.credentialConfirmed),
        lastSeen: Number(rec.lastSeen) || 0,
      })
    }
  } catch (err) {
    console.warn(`[sweetdesk] ignoring unreadable registry ${file}:`, err)
  }
}

function enqueuePersist(): Promise<void> {
  const data = JSON.stringify([...records.values()].map((record) => ({ ...record })), null, 2)
  const pending = writing.then(async () => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, data, 'utf8')
  })
  writing = pending.catch(() => undefined)
  return pending
}

function persist(): void {
  void enqueuePersist().catch((err) => {
    console.warn('[sweetdesk] failed to persist device registry:', err)
  })
}

export function getRecord(deviceId: string): DeviceRecord | undefined {
  return records.get(deviceId)
}

type RecordInput = {
  id: string
  tenantId: string
  name: string
  os: string
  caps: string[]
  deviceKey?: string
  credentialConfirmed?: boolean
  lastSeen: number
}

function putRecord(input: RecordInput): DeviceRecord {
  const prev = records.get(input.id)
  const next: DeviceRecord = {
    id: input.id,
    tenantId: input.tenantId,
    name: input.name,
    os: input.os,
    caps: input.caps.length > 0 ? input.caps : (prev?.caps ?? ['desktop', 'clipboard']),
    requireConsent: prev?.requireConsent ?? false,
    deviceKey: input.deviceKey ?? prev?.deviceKey ?? '',
    credentialConfirmed: input.credentialConfirmed ?? prev?.credentialConfirmed ?? false,
    lastSeen: input.lastSeen,
  }
  records.set(input.id, next)
  return next
}

export function upsertRecord(input: RecordInput): DeviceRecord {
  const next = putRecord(input)
  persist()
  return next
}

export async function upsertRecordDurable(input: RecordInput): Promise<DeviceRecord> {
  const next = putRecord(input)
  await enqueuePersist()
  return next
}

function equalDeviceKey(expected: string, presented: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(presented)
  return a.byteLength === b.byteLength && a.byteLength > 0 && timingSafeEqual(a, b)
}

export function authenticateDevice(deviceId: string, deviceKey: string): DeviceRecord | undefined {
  const rec = records.get(deviceId)
  if (!rec || !equalDeviceKey(rec.deviceKey, deviceKey)) return undefined
  if (!rec.credentialConfirmed) {
    const confirmed = { ...rec, credentialConfirmed: true }
    records.set(deviceId, confirmed)
    persist()
    return confirmed
  }
  return rec
}

export function confirmDeviceCredential(deviceId: string, deviceKey: string): boolean {
  return Boolean(authenticateDevice(deviceId, deviceKey))
}

export function setRequireConsent(deviceId: string, value: boolean): DeviceRecord | undefined {
  const rec = records.get(deviceId)
  if (!rec) return undefined
  rec.requireConsent = value
  records.set(deviceId, { ...rec })
  persist()
  return rec
}

export function listRecords(tenantId: string): DeviceRecord[] {
  return [...records.values()].filter((r) => r.tenantId === tenantId)
}
