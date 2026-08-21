import { useEffect, useRef } from 'react'
import {
  ClipboardFormat,
  FrameType,
  Mod,
  MouseAction,
  decodeClipboard,
  decodeDesktopInfo,
  decodeFrame,
  decodeTile,
  encodeClipboard,
  encodeKey,
  encodeMouse,
  type Perms,
} from '@sweetdesk/protocol'
import type { DesktopTransport } from './transport.ts'

type Props = {
  transport: DesktopTransport
  perms: Perms
  onStats?: (stats: { fps: number; size: string }) => void
}

function modsFrom(ev: KeyboardEvent | MouseEvent): number {
  let m = 0
  if (ev.shiftKey) m |= Mod.Shift
  if (ev.ctrlKey) m |= Mod.Ctrl
  if (ev.altKey) m |= Mod.Alt
  if (ev.metaKey) m |= Mod.Meta
  return m
}

function contain(cw: number, ch: number, iw: number, ih: number) {
  const s = Math.min(cw / iw, ch / ih)
  const w = iw * s
  const h = ih * s
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h, s }
}

export function Viewer({ transport, perms, onStats }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const deskRef = useRef({ w: 960, h: 540 })
  const seqRef = useRef(1)
  const framesRef = useRef(0)
  const statsCb = useRef(onStats)
  statsCb.current = onStats

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    const layout = () => {
      const { w, h } = deskRef.current
      canvas.width = w
      canvas.height = h
      const box = wrap.getBoundingClientRect()
      const fit = contain(box.width, box.height, w, h)
      canvas.style.left = `${fit.x}px`
      canvas.style.top = `${fit.y}px`
      canvas.style.width = `${fit.w}px`
      canvas.style.height = `${fit.h}px`
    }
    layout()
    const ro = new ResizeObserver(layout)
    ro.observe(wrap)

    const toDesk = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      const x = Math.max(0, Math.min(deskRef.current.w - 1, ((ev.clientX - rect.left) / rect.width) * deskRef.current.w))
      const y = Math.max(0, Math.min(deskRef.current.h - 1, ((ev.clientY - rect.top) / rect.height) * deskRef.current.h))
      return { x: Math.round(x), y: Math.round(y) }
    }

    const sendMouse = (ev: MouseEvent, action: number, wheel = 0) => {
      if (!perms.input) return
      const { x, y } = toDesk(ev)
      transport.send(
        encodeMouse({
          x,
          y,
          buttons: ev.buttons,
          action,
          wheel,
          seq: seqRef.current++,
        }),
      )
    }

    const onMove = (ev: MouseEvent) => sendMouse(ev, MouseAction.Move)
    const onDown = (ev: MouseEvent) => {
      canvas.focus()
      sendMouse(ev, MouseAction.Down)
    }
    const onUp = (ev: MouseEvent) => sendMouse(ev, MouseAction.Up)
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault()
      sendMouse(ev, MouseAction.Wheel, Math.sign(-ev.deltaY))
    }
    const onKey = (ev: KeyboardEvent) => {
      if (!perms.input) return
      ev.preventDefault()
      transport.send(
        encodeKey({
          down: ev.type === 'keydown',
          mods: modsFrom(ev),
          code: ev.code,
          seq: seqRef.current++,
        }),
      )
    }
    const onPaste = (ev: ClipboardEvent) => {
      if (!perms.clipboardIn) return
      const text = ev.clipboardData?.getData('text/plain')
      if (!text) return
      ev.preventDefault()
      transport.send(encodeClipboard(ClipboardFormat.Text, new TextEncoder().encode(text), seqRef.current++))
    }

    canvas.addEventListener('mousemove', onMove)
    canvas.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('keydown', onKey)
    canvas.addEventListener('keyup', onKey)
    canvas.addEventListener('paste', onPaste)

    const onMsg = (data: Uint8Array) => {
      const frame = decodeFrame(data)
      if (!frame) return
      if (frame.type === FrameType.DesktopInfo) {
        const info = decodeDesktopInfo(frame.payload)
        if (!info) return
        deskRef.current = { w: info.width, h: info.height }
        layout()
        statsCb.current?.({ fps: framesRef.current, size: `${info.width}×${info.height}` })
        return
      }
      if (frame.type === FrameType.Tile) {
        const tile = decodeTile(frame.payload)
        if (!tile) return
        const jpeg = tile.jpeg.slice()
        const blob = new Blob([jpeg], { type: 'image/jpeg' })
        void createImageBitmap(blob).then((bmp) => {
          ctx.drawImage(bmp, tile.x, tile.y)
          bmp.close()
          framesRef.current += 1
        })
        return
      }
      if (frame.type === FrameType.Clipboard && perms.clipboardOut) {
        const clip = decodeClipboard(frame.payload)
        if (!clip || clip.format !== ClipboardFormat.Text) return
        const text = new TextDecoder().decode(clip.data)
        void navigator.clipboard.writeText(text).catch(() => undefined)
      }
    }
    transport.onMessage(onMsg)

    const statsTimer = window.setInterval(() => {
      const { w, h } = deskRef.current
      statsCb.current?.({ fps: framesRef.current, size: `${w}×${h}` })
      framesRef.current = 0
    }, 1000)

    return () => {
      ro.disconnect()
      window.clearInterval(statsTimer)
      canvas.removeEventListener('mousemove', onMove)
      canvas.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('keydown', onKey)
      canvas.removeEventListener('keyup', onKey)
      canvas.removeEventListener('paste', onPaste)
    }
  }, [transport, perms])

  return (
    <div className="desktop-stage" ref={wrapRef}>
      <canvas ref={canvasRef} tabIndex={0} />
    </div>
  )
}
