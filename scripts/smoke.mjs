const base = 'http://127.0.0.1:8787'

const loginRes = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: 'sweetdesk' }),
})
if (!loginRes.ok) throw new Error(`login ${loginRes.status} ${await loginRes.text()}`)
const { token } = await loginRes.json()
console.log('login ok')

const devicesRes = await fetch(`${base}/api/devices`, {
  headers: { authorization: `Bearer ${token}` },
})
const { devices } = await devicesRes.json()
console.log(
  'devices',
  devices.map((d) => ({ name: d.name, online: d.online, id: d.id })),
)
if (!devices.length) throw new Error('no devices online')

const sessionRes = await fetch(`${base}/api/sessions`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ device_id: devices[0].id }),
})
if (!sessionRes.ok) throw new Error(`session ${sessionRes.status} ${await sessionRes.text()}`)
const session = await sessionRes.json()
console.log('session', session.session_id, session.relay_path)

const ws = new WebSocket(`ws://127.0.0.1:8787${session.relay_path}&role=browser&token=${encodeURIComponent(session.token)}`)
ws.binaryType = 'arraybuffer'

let tiles = 0
let info = null
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`timeout waiting for frames, got ${tiles}`)), 15000)
  ws.addEventListener('error', (err) => {
    clearTimeout(timer)
    reject(err)
  })
  ws.addEventListener('message', (ev) => {
    if (typeof ev.data === 'string') {
      console.log('relay text', ev.data)
      return
    }
    const buf = new Uint8Array(ev.data)
    if (buf[0] !== 0x53 || buf[1] !== 0x44) {
      console.log('bad magic', buf[0], buf[1])
      return
    }
    const type = buf[3]
    const payloadLen = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(12, true)
    const payload = buf.subarray(16, 16 + payloadLen)
    if (type === 0x03) {
      const w = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0, true)
      const h = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(2, true)
      info = { w, h }
      console.log('desktop info', info)
    }
    if (type === 0x01) {
      const jpeg = payload.subarray(8)
      const soi = jpeg[0] === 0xff && jpeg[1] === 0xd8
      tiles += 1
      if (tiles === 1) console.log('first jpeg', jpeg.byteLength, 'bytes', 'soi', soi)
      if (tiles >= 8) {
        clearTimeout(timer)
        // send a mouse move
        const mouse = new Uint8Array(16 + 8)
        mouse[0] = 0x53
        mouse[1] = 0x44
        mouse[2] = 1
        mouse[3] = 0x10
        new DataView(mouse.buffer).setUint32(12, 8, true)
        new DataView(mouse.buffer).setUint16(16, 400, true)
        new DataView(mouse.buffer).setUint16(18, 300, true)
        mouse[20] = 0
        mouse[21] = 1
        ws.send(mouse)
        resolve()
      }
    }
  })
})
ws.close()
console.log('smoke ok', { tiles, info })
