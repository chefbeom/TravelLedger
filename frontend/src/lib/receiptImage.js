// Gets a chosen receipt photo ready for upload: upright, a type the server accepts and small enough for a
// phone connection, while small print stays readable.

export const RECEIPT_IMAGE_MAX_BYTES = 9.5 * 1024 * 1024
// Smaller files are not worth changing; screenshots stay exactly as they are.
const KEEP_ORIGINAL_BYTES = 1.5 * 1024 * 1024
// The short side decides whether print can be read. A limit on the long side would blur long receipts.
const MAX_SHORT_SIDE = 2400
// iPhones cannot draw a canvas with more than 16,777,216 pixels.
const MAX_PIXELS = 16_000_000
const QUALITY_STEPS = [0.86, 0.78, 0.7]
const MAX_SHRINK_ATTEMPTS = 4

export const HEIC_IMAGE_MESSAGE = '이 브라우저에서는 HEIC 사진을 열 수 없습니다. ‘카메라로 촬영’으로 다시 찍거나, JPG로 바꾼 사진을 골라 주세요.'
export const UNREADABLE_IMAGE_MESSAGE = '사진을 열 수 없습니다. JPG나 PNG 사진을 골라 주세요.'
export const OVERSIZED_IMAGE_MESSAGE = '사진이 너무 커서 줄이지 못했습니다. 조금 작은 사진을 골라 주세요.'

const ACCEPTED_TYPES = Object.freeze({
  jpeg: { type: 'image/jpeg', extensions: ['.jpg', '.jpeg'] },
  png: { type: 'image/png', extensions: ['.png'] },
  webp: { type: 'image/webp', extensions: ['.webp'] },
  bmp: { type: 'image/bmp', extensions: ['.bmp'] },
})
const HEIC_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']

// The name and type that a phone reports are often wrong, so look at the first bytes instead.
export function detectImageFormat(bytes) {
  const text = (start, end) => String.fromCharCode(...bytes.slice(start, end))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'png'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
  if (text(0, 2) === 'BM') return 'bmp'
  if (text(4, 8) === 'ftyp' && HEIC_BRANDS.includes(text(8, 12).toLowerCase())) return 'heic'
  return ''
}

export function receiptImageSize(width, height) {
  const scale = Math.min(1, MAX_SHORT_SIDE / Math.min(width, height), Math.sqrt(MAX_PIXELS / (width * height)))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// The server checks the extension, the type and the content together.
export function receiptFileName(name, format) {
  const { extensions } = ACCEPTED_TYPES[format]
  const original = String(name || '').trim() || 'receipt'
  if (extensions.some(extension => original.toLowerCase().endsWith(extension))) return original
  return original.replace(/\.(heic|heif|jpe?g|png|webp|bmp|gif|avif|tiff?)$/i, '') + extensions[0]
}

function asReceiptFile(blob, name, format) {
  const { type } = ACCEPTED_TYPES[format]
  const fileName = receiptFileName(name, format)
  if (blob instanceof File && blob.name === fileName && blob.type === type) return blob
  return new File([blob], fileName, { type, lastModified: blob.lastModified || Date.now() })
}

async function renderWithinLimit(image, maxBytes) {
  let { width, height } = receiptImageSize(image.width, image.height)
  for (let attempt = 0; attempt < MAX_SHRINK_ATTEMPTS; attempt += 1) {
    for (const quality of QUALITY_STEPS) {
      const blob = await image.render({ width, height, type: 'image/jpeg', quality, background: '#ffffff' })
      if (blob.size <= maxBytes) return blob
    }
    width = Math.round(width * 0.8)
    height = Math.round(height * 0.8)
  }
  throw new Error(OVERSIZED_IMAGE_MESSAGE)
}

async function openWithBrowser(file) {
  const { openUprightImage } = await import('./mediaPreview.js')
  return openUprightImage(file)
}

/** Returns a file the server accepts. Throws an error with a Korean message when the photo cannot be used. */
export async function prepareReceiptImage(file, { open = openWithBrowser, maxBytes = RECEIPT_IMAGE_MAX_BYTES } = {}) {
  const format = detectImageFormat(new Uint8Array(await file.slice(0, 16).arrayBuffer()))
  const accepted = Boolean(ACCEPTED_TYPES[format])
  let image
  try {
    image = await open(file)
  } catch {
    // A photo that is fine for the server may still be too much for an old phone to open.
    if (accepted && file.size <= maxBytes) return asReceiptFile(file, file.name, format)
    if (accepted) throw new Error(OVERSIZED_IMAGE_MESSAGE)
    throw new Error(format === 'heic' || /\.hei[cf]$/i.test(file.name || '') ? HEIC_IMAGE_MESSAGE : UNREADABLE_IMAGE_MESSAGE)
  }
  try {
    // The AI server ignores the rotation mark, so a turned photo is always stored upright.
    if (accepted && !image.rotated && file.size <= Math.min(KEEP_ORIGINAL_BYTES, maxBytes)) return asReceiptFile(file, file.name, format)
    const blob = await renderWithinLimit(image, maxBytes)
    if (accepted && !image.rotated && blob.size >= file.size && file.size <= maxBytes) return asReceiptFile(file, file.name, format)
    return asReceiptFile(blob, file.name, 'jpeg')
  } catch (error) {
    if (accepted && file.size <= maxBytes) return asReceiptFile(file, file.name, format)
    throw error.message === OVERSIZED_IMAGE_MESSAGE ? error : new Error(UNREADABLE_IMAGE_MESSAGE)
  } finally {
    image.close?.()
  }
}
