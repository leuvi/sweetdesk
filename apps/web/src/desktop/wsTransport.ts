import type { DesktopTransport } from './transport.ts'

export function createWsTransport(url: string): DesktopTransport {
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  const messageCbs: Array<(data: Uint8Array) => void> = []
  const readyCbs: Array<() => void> = []
  const closeCbs: Array<(reason: string) => void> = []
  let ready = false

  ws.addEventListener('message', (ev) => {
    if (typeof ev.data === 'string') {
      try {
        const msg = JSON.parse(ev.data) as { t?: string }
        if (msg.t === 'relay.ready' && !ready) {
          ready = true
          for (const cb of readyCbs) cb()
        }
      } catch {
        /* ignore */
      }
      return
    }
    if (ev.data instanceof ArrayBuffer) {
      const buf = new Uint8Array(ev.data)
      for (const cb of messageCbs) cb(buf)
    }
  })

  ws.addEventListener('close', (ev) => {
    for (const cb of closeCbs) cb(ev.reason || 'closed')
  })

  return {
    send(data) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data)
    },
    onMessage(cb) {
      messageCbs.push(cb)
    },
    onReady(cb) {
      if (ready) cb()
      else readyCbs.push(cb)
    },
    onClose(cb) {
      closeCbs.push(cb)
    },
    close() {
      ws.close()
    },
  }
}
