import type { DeviceInfo, Perms } from '@sweetdesk/protocol'
import { clearAuth, loadAuth } from './auth.ts'

function token(): string {
  return loadAuth()?.token ?? ''
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (!headers.has('content-type') && init?.body) headers.set('content-type', 'application/json')
  const t = token()
  if (t) headers.set('authorization', `Bearer ${t}`)
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    const code = body.error || res.statusText
    if (res.status === 401 && path !== '/api/auth/login') {
      clearAuth()
      if (location.pathname !== '/login') location.assign('/login')
    }
    throw new Error(code)
  }
  return res.json() as Promise<T>
}

export function login(username: string, password: string) {
  return request<{ token: string; user: { id: string; name: string; tenantId: string; roles: string[] } }>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ username, password }) },
  )
}

export function fetchDevices() {
  return request<{ devices: DeviceInfo[] }>('/api/devices')
}

export function updateDevice(deviceId: string, patch: { requireConsent: boolean }) {
  return request<{ device: DeviceInfo }>(`/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export async function downloadWindowsAgent(): Promise<void> {
  const headers = new Headers()
  const t = loadAuth()?.token
  if (t) headers.set('authorization', `Bearer ${t}`)
  const res = await fetch('/api/agent/windows', { headers })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    if (res.status === 401) {
      clearAuth()
      location.assign('/login')
    }
    throw new Error(body.error || res.statusText)
  }
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'sweetdesk-agent.exe'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function openSession(deviceId: string) {
  return request<{
    session_id: string
    device_id: string
    relay_path: string
    token: string
    perms: Perms
    need_consent: boolean
    transport: 'ws'
    channel: string
    user?: string
  }>('/api/sessions', { method: 'POST', body: JSON.stringify({ device_id: deviceId }) })
}
