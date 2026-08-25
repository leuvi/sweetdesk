import { existsSync } from 'node:fs'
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
        lastSeen: Number(rec.lastSeen) || 0,
      })
    }
  } catch (err) {
    console.warn(`[sweetdesk] ignoring unreadable registry ${file}:`, err)
  }
}

function persist(): void {
  writing = writing.then(async () => {
    try {
      await mkdir(path.dirname(file), { recursive: true })
      const list = [...records.values()].map((r) => ({ ...r }))
      await writeFile(file, JSON.stringify(list, null, 2), 'utf8')
    } catch (err) {
      console.warn('[sweetdesk] failed to persist device registry:', err)
    }
  })
}

export function getRecord(deviceId: string): DeviceRecord | undefined {
  return records.get(deviceId)
}

export function upsertRecord(input: {
  id: string
  tenantId: string
  name: string
  os: string
  caps: string[]
  deviceKey?: string
  lastSeen: number
}): DeviceRecord {
  const prev = records.get(input.id)
  const next: DeviceRecord = {
    id: input.id,
    tenantId: input.tenantId,
    name: input.name,
    os: input.os,
    caps: input.caps.length > 0 ? input.caps : (prev?.caps ?? ['desktop', 'clipboard']),
    requireConsent: prev?.requireConsent ?? false,
    deviceKey: input.deviceKey ?? prev?.deviceKey ?? '',
    lastSeen: input.lastSeen,
  }
  records.set(input.id, next)
  persist()
  return next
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
