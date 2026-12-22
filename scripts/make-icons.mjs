import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c
}
function crc32(buf) {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const t = Buffer.from(type)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])))
  return Buffer.concat([len, t, data, crc])
}
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  const cx = (size - 1) / 2
  const r = size * 0.42
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx
      const dy = y - cx
      const dist = Math.sqrt(dx * dx + dy * dy)
      const inside = dist <= r
      const ring = dist > r - size * 0.035 && dist <= r
      const i = row + 1 + x * 4
      if (!inside) {
        raw[i] = 250
        raw[i + 1] = 248
        raw[i + 2] = 244
        raw[i + 3] = 0
      } else if (ring) {
        raw[i] = 184
        raw[i + 1] = 146
        raw[i + 2] = 74
        raw[i + 3] = 255
      } else {
        raw[i] = 15
        raw[i + 1] = 61
        raw[i + 2] = 46
        raw[i + 3] = 255
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const dir = path.join(process.cwd(), 'public', 'icons')
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'icon-192.png'), png(192))
fs.writeFileSync(path.join(dir, 'icon-512.png'), png(512))
console.log('icons written')
