// Makes a smaller copy of a camera photo for people who chose speed over the original file.
// Every doubt ends in uploading the original: it is always a correct result, only slower.

import { insertExifSegment } from './imageOrientation.js'

export const SHRINK_MAX_SIDE = 2560
const SHRINK_QUALITY = 0.86
// These already upload quickly; saving them again would only cost quality.
const KEEP_ORIGINAL_BYTES = 1024 * 1024
// The EXIF block comes near the start of a photo and is at most 64 KB.
const EXIF_SEARCH_BYTES = 256 * 1024

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00] // "Exif\0\0"
const ORIENTATION_TAG = 0x0112
const SHORT_TYPE = 3

export function isShrinkablePhoto(file) {
  // Only JPEG. Other formats may be animated or transparent, and their capture details could not be carried over.
  return String(file?.type || '').toLowerCase() === 'image/jpeg' && Number(file?.size || 0) > KEEP_ORIGINAL_BYTES
}

export function shrunkPhotoSize(width, height) {
  const scale = Math.min(1, SHRINK_MAX_SIDE / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// Start and end of the EXIF block in a JPEG, or null.
function findExifRange(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let position = 2
  while (position + 4 <= bytes.length && bytes[position] === 0xff) {
    const marker = bytes[position + 1]
    if (marker === 0xff) {
      position += 1
      continue
    }
    if (marker === 0xda || marker === 0xd9) return null
    const end = position + 2 + ((bytes[position + 2] << 8) | bytes[position + 3])
    if (marker === 0xe1 && end <= bytes.length && EXIF_HEADER.every((value, index) => bytes[position + 4 + index] === value)) {
      return { start: position, end }
    }
    position = end
  }
  return null
}

/** A copy of the photo's EXIF block that says "already upright", or null when there is none. Throws when it is damaged. */
export function readUprightExif(jpegBytes) {
  const range = findExifRange(jpegBytes)
  if (!range) return null
  const segment = jpegBytes.slice(range.start, range.end)
  const tiff = new DataView(segment.buffer, 10)
  const littleEndian = tiff.getUint16(0) === 0x4949
  const directory = tiff.getUint32(4, littleEndian)
  const count = tiff.getUint16(directory, littleEndian)
  for (let index = 0; index < count; index += 1) {
    const entry = directory + 2 + index * 12
    if (tiff.getUint16(entry, littleEndian) !== ORIENTATION_TAG) continue
    tiff.setUint16(entry + 2, SHORT_TYPE, littleEndian)
    tiff.setUint32(entry + 4, 1, littleEndian)
    tiff.setUint32(entry + 8, 0, littleEndian)
    tiff.setUint16(entry + 8, 1, littleEndian)
  }
  // The next directory holds the camera's own small preview, which is still turned the old way.
  tiff.setUint32(directory + 2 + count * 12, 0, littleEndian)
  return segment
}

/** Puts the block into a JPEG in place of any EXIF block the browser wrote itself. */
export function replaceExif(jpegBytes, segment) {
  const range = findExifRange(jpegBytes)
  if (!range) return insertExifSegment(jpegBytes, segment)
  const stripped = new Uint8Array(jpegBytes.length - (range.end - range.start))
  stripped.set(jpegBytes.subarray(0, range.start), 0)
  stripped.set(jpegBytes.subarray(range.end), range.start)
  return insertExifSegment(stripped, segment)
}

async function openWithBrowser(file) {
  const { openUprightImage } = await import('./mediaPreview.js')
  return openUprightImage(file)
}

async function readDetailsWithBrowser(file) {
  const { extractPhotoMetadata } = await import('./photoMetadata.js')
  return extractPhotoMetadata(file, { reverseGeocode: false })
}

function sameDetails(left, right) {
  return ['date', 'time', 'latitude', 'longitude'].every(key => (left?.[key] ?? null) === (right?.[key] ?? null))
}

/** Returns a smaller photo with the same name, capture date and position, or the file itself. Never throws. */
export async function shrinkPhotoForUpload(file, { open = openWithBrowser, readDetails = readDetailsWithBrowser } = {}) {
  if (!isShrinkablePhoto(file)) return file
  let image = null
  try {
    const head = new Uint8Array(await file.slice(0, EXIF_SEARCH_BYTES).arrayBuffer())
    if (head[0] !== 0xff || head[1] !== 0xd8) return file
    const exif = readUprightExif(head)
    image = await open(file)
    const size = shrunkPhotoSize(image.width, image.height)
    const rendered = await image.render({ ...size, type: 'image/jpeg', quality: SHRINK_QUALITY })
    const jpeg = new Uint8Array(await rendered.arrayBuffer())
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return file
    const content = exif ? replaceExif(jpeg, exif) : jpeg
    const shrunk = new File([content], file.name, { type: file.type, lastModified: file.lastModified })
    if (shrunk.size >= file.size) return file
    return sameDetails(await readDetails(file), await readDetails(shrunk)) ? shrunk : file
  } catch {
    return file
  } finally {
    image?.close?.()
  }
}
