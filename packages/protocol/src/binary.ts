export const HEADER_SIZE = 16
export const MAGIC0 = 0x53
export const MAGIC1 = 0x44
export const BINARY_VERSION = 1

export const FrameType = {
  Tile: 0x01,
  Cursor: 0x02,
  DesktopInfo: 0x03,
  Mouse: 0x10,
  Key: 0x11,
  Clipboard: 0x20,
} as const

export type FrameTypeId = (typeof FrameType)[keyof typeof FrameType]

export const Flag = {
  Keyframe: 0x01,
} as const

export const ClipboardFormat = {
  Text: 1,
  Png: 2,
} as const

export const MouseAction = {
  Move: 1,
  Down: 2,
  Up: 3,
  Wheel: 4,
} as const

export const Mod = {
  Shift: 1 << 0,
  Ctrl: 1 << 1,
  Alt: 1 << 2,
  Meta: 1 << 3,
} as const

export type FrameHeader = {
  type: number
  flags: number
  codec: number
  display: number
  seq: number
  payload: Uint8Array
}

export function encodeFrame(opts: {
  type: number
  payload: Uint8Array
  flags?: number
  codec?: number
  display?: number
  seq?: number
}): Uint8Array {
  const payload = opts.payload
  const buf = new Uint8Array(HEADER_SIZE + payload.byteLength)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  buf[0] = MAGIC0
  buf[1] = MAGIC1
  buf[2] = BINARY_VERSION
  buf[3] = opts.type
  buf[4] = opts.flags ?? 0
  buf[5] = opts.codec ?? 0
  buf[6] = opts.display ?? 0
  buf[7] = 0
  view.setUint32(8, opts.seq ?? 0, true)
  view.setUint32(12, payload.byteLength, true)
  buf.set(payload, HEADER_SIZE)
  return buf
}

export function decodeFrame(data: Uint8Array): FrameHeader | null {
  if (data.byteLength < HEADER_SIZE) return null
  if (data[0] !== MAGIC0 || data[1] !== MAGIC1) return null
  if (data[2] !== BINARY_VERSION) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const payloadLen = view.getUint32(12, true)
  if (data.byteLength < HEADER_SIZE + payloadLen) return null
  return {
    type: data[3],
    flags: data[4],
    codec: data[5],
    display: data[6],
    seq: view.getUint32(8, true),
    payload: data.subarray(HEADER_SIZE, HEADER_SIZE + payloadLen),
  }
}

export function encodeDesktopInfo(width: number, height: number): Uint8Array {
  const payload = new Uint8Array(4)
  const view = new DataView(payload.buffer)
  view.setUint16(0, width, true)
  view.setUint16(2, height, true)
  return encodeFrame({ type: FrameType.DesktopInfo, payload })
}

export function decodeDesktopInfo(payload: Uint8Array): { width: number; height: number } | null {
  if (payload.byteLength < 4) return null
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  return { width: view.getUint16(0, true), height: view.getUint16(2, true) }
}

export function encodeTile(
  x: number,
  y: number,
  w: number,
  h: number,
  jpeg: Uint8Array,
  seq: number,
  flags = Flag.Keyframe,
): Uint8Array {
  const payload = new Uint8Array(8 + jpeg.byteLength)
  const view = new DataView(payload.buffer)
  view.setUint16(0, x, true)
  view.setUint16(2, y, true)
  view.setUint16(4, w, true)
  view.setUint16(6, h, true)
  payload.set(jpeg, 8)
  return encodeFrame({
    type: FrameType.Tile,
    payload,
    flags,
    codec: 1,
    seq,
  })
}

export function decodeTile(payload: Uint8Array): {
  x: number
  y: number
  w: number
  h: number
  jpeg: Uint8Array
} | null {
  if (payload.byteLength < 8) return null
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  return {
    x: view.getUint16(0, true),
    y: view.getUint16(2, true),
    w: view.getUint16(4, true),
    h: view.getUint16(6, true),
    jpeg: payload.subarray(8),
  }
}

export function encodeMouse(opts: {
  x: number
  y: number
  buttons: number
  action: number
  wheel: number
  seq?: number
}): Uint8Array {
  const payload = new Uint8Array(8)
  const view = new DataView(payload.buffer)
  view.setUint16(0, opts.x, true)
  view.setUint16(2, opts.y, true)
  payload[4] = opts.buttons
  payload[5] = opts.action
  view.setInt16(6, opts.wheel, true)
  return encodeFrame({ type: FrameType.Mouse, payload, seq: opts.seq ?? 0 })
}

export function decodeMouse(payload: Uint8Array): {
  x: number
  y: number
  buttons: number
  action: number
  wheel: number
} | null {
  if (payload.byteLength < 8) return null
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  return {
    x: view.getUint16(0, true),
    y: view.getUint16(2, true),
    buttons: payload[4],
    action: payload[5],
    wheel: view.getInt16(6, true),
  }
}

export function encodeKey(opts: {
  down: boolean
  mods: number
  code: string
  seq?: number
}): Uint8Array {
  const codeBytes = new TextEncoder().encode(opts.code)
  const payload = new Uint8Array(3 + codeBytes.byteLength)
  payload[0] = opts.down ? 1 : 0
  payload[1] = opts.mods
  payload[2] = Math.min(codeBytes.byteLength, 255)
  payload.set(codeBytes.subarray(0, payload[2]), 3)
  return encodeFrame({ type: FrameType.Key, payload, seq: opts.seq ?? 0 })
}

export function decodeKey(payload: Uint8Array): { down: boolean; mods: number; code: string } | null {
  if (payload.byteLength < 3) return null
  const len = payload[2]
  if (payload.byteLength < 3 + len) return null
  return {
    down: payload[0] === 1,
    mods: payload[1],
    code: new TextDecoder().decode(payload.subarray(3, 3 + len)),
  }
}

export function encodeClipboard(format: number, data: Uint8Array, seq = 0): Uint8Array {
  const payload = new Uint8Array(1 + data.byteLength)
  payload[0] = format
  payload.set(data, 1)
  return encodeFrame({ type: FrameType.Clipboard, payload, seq })
}

export function decodeClipboard(payload: Uint8Array): { format: number; data: Uint8Array } | null {
  if (payload.byteLength < 1) return null
  return { format: payload[0], data: payload.subarray(1) }
}

export function toUint8Array(data: ArrayBuffer | Uint8Array | Blob | string): Uint8Array | null {
  if (typeof data === 'string') return null
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  return null
}
