const KEY = 'sweetdesk.auth.v1'

export type AuthState = {
  token: string
  user: { id: string; name: string; tenantId: string; roles: string[] }
}

export function loadAuth(): AuthState | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    return JSON.parse(raw) as AuthState
  } catch {
    return null
  }
}

export function saveAuth(state: AuthState): void {
  localStorage.setItem(KEY, JSON.stringify(state))
}

export function clearAuth(): void {
  localStorage.removeItem(KEY)
}
