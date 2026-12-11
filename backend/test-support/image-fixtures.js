import sharp from 'sharp'

// Real compressed images with varied pixels, not signature-only placeholders.
const width = 32, height = 24
const pixels = Buffer.alloc(width * height * 4)
for (let i = 0; i < width * height; i++) {
  pixels[i * 4] = (i * 17) % 256
  pixels[i * 4 + 1] = (i * 31) % 256
  pixels[i * 4 + 2] = (i * 47) % 256
  pixels[i * 4 + 3] = 255
}
const image = () => sharp(pixels, { raw: { width, height, channels: 4 } })
export const photoPng = await image().png().toBuffer()
export const photoJpeg = await image().jpeg().toBuffer()
export const photoWebp = await image().webp({ lossless: true }).toBuffer()
const secondFrame = Buffer.from(pixels)
for (let i = 0; i < secondFrame.length; i += 4) secondFrame[i] ^= 0xff
export const animatedPhotoWebp = await sharp(Buffer.concat([pixels, secondFrame]), {
  raw: { width, height: height * 2, pageHeight: height, channels: 4 },
}).webp({ lossless: true, delay: [100, 100] }).toBuffer()

export function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export function pngWithDimensions(width, height) {
  const bytes = Buffer.from(photoPng)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29)
  return bytes
}

export function pngWithCorruptPixels() {
  const bytes = Buffer.from(photoPng)
  const type = bytes.indexOf(Buffer.from('IDAT'))
  const length = bytes.readUInt32BE(type - 4)
  bytes.fill(0, type + 4, type + 4 + length)
  bytes.writeUInt32BE(crc32(bytes.subarray(type, type + 4 + length)), type + 4 + length)
  return bytes
}

export function pngWithAnimation() {
  const chunk = (type, data) => {
    const bytes = Buffer.alloc(12 + data.length)
    bytes.writeUInt32BE(data.length, 0)
    bytes.write(type, 4, 'ascii')
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4)
    return bytes
  }
  const control = Buffer.alloc(8)
  control.writeUInt32BE(1, 0)
  const frame = Buffer.alloc(26)
  frame.writeUInt32BE(width, 4)
  frame.writeUInt32BE(height, 8)
  frame.writeUInt16BE(1, 20)
  frame.writeUInt16BE(10, 22)
  return Buffer.concat([photoPng.subarray(0, 33), chunk('acTL', control), chunk('fcTL', frame), photoPng.subarray(33)])
}
