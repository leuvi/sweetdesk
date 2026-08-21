export type DesktopTransport = {
  send(data: Uint8Array): void
  onMessage(cb: (data: Uint8Array) => void): void
  onReady(cb: () => void): void
  onClose(cb: (reason: string) => void): void
  close(): void
}

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}${path}`
}
