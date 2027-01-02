import { ref } from 'vue'

const STORAGE_KEY = 'calen-photo-upload-size'

export const PHOTO_UPLOAD_SIZES = Object.freeze([
  Object.freeze({ value: 'original', label: '원본 그대로 올리기' }),
  Object.freeze({ value: 'small', label: '줄여서 빠르게 올리기' }),
])

// Anything unknown means the original: a photo is only made smaller after someone chose that here.
export function normalizePhotoUploadSize(value) {
  return value === 'small' ? 'small' : 'original'
}

function readSaved() {
  try {
    return normalizePhotoUploadSize(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'original'
  }
}

/** Shared by every screen that uploads travel photos, and remembered in this browser. */
export const photoUploadSize = ref(readSaved())

export function setPhotoUploadSize(value) {
  photoUploadSize.value = normalizePhotoUploadSize(value)
  try {
    window.localStorage.setItem(STORAGE_KEY, photoUploadSize.value)
  } catch {
    // The choice still applies until the page is closed.
  }
}

export const shrinksPhotos = () => photoUploadSize.value === 'small'
