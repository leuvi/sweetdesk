import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from './config.ts'

const MAGIC = Buffer.from('SDCFG001')

export function templatePath(): string | null {
  if (config.agentExe && existsSync(config.agentExe)) return config.agentExe
  const here = path.dirname(fileURLToPath(import.meta.url))
  const root = path.resolve(here, '../../..')
  const release = path.join(root, 'target/release/sweetdesk-agent.exe')
  const debug = path.join(root, 'target/debug/sweetdesk-agent.exe')
  const available = [release, debug].filter(existsSync)
  if (config.production) return available.find((file) => file === release) ?? available[0] ?? null
  if (available.length > 0) {
    return available.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
  }
  return null
}

export function stripTrailer(buf: Buffer): Buffer {
  if (buf.length < 12) return buf
  const magic = buf.subarray(buf.length - 8)
  if (!magic.equals(MAGIC)) return buf
  const jsonLen = buf.readUInt32LE(buf.length - 12)
  if (jsonLen <= 0 || jsonLen > buf.length - 12) return buf
  return buf.subarray(0, buf.length - 12 - jsonLen)
}

export function patchAgent(template: Buffer, server: string, token: string): Buffer {
  const base = stripTrailer(template)
  const json = Buffer.from(JSON.stringify({ server, token }), 'utf8')
  const len = Buffer.alloc(4)
  len.writeUInt32LE(json.length)
  return Buffer.concat([base, json, len, MAGIC])
}

export async function buildWindowsAgent(enrollmentTicket: string): Promise<Buffer> {
  const file = templatePath()
  if (!file) {
    throw Object.assign(new Error('agent_binary_missing'), { code: 'agent_binary_missing' })
  }
  const template = await readFile(file)
  return patchAgent(template, config.agentUrl, enrollmentTicket)
}
