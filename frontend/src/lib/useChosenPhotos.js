import { computed, onBeforeUnmount, ref } from 'vue'
import { PHOTO_DECODE_REJECT, chosenPhotoRejectReason } from './travelImport.js'

const PREVIEW_SIDE = 160

// A small upright copy for the list. Rejects when this browser cannot open the file.
async function createPreview(file) {
  const { openUprightImage } = await import('./mediaPreview.js')
  const image = await openUprightImage(file)
  try {
    const scale = Math.min(1, PREVIEW_SIDE / Math.min(image.width, image.height))
    const blob = await image.render({ width: image.width * scale, height: image.height * scale, background: '#ffffff' })
    return URL.createObjectURL(blob)
  } finally {
    image.close()
  }
}

/**
 * Photos waiting to be uploaded. Each file is checked when it is chosen, so one that cannot be saved is refused
 * with a reason at once while the usable ones chosen with it stay.
 */
export function useChosenPhotos({ max = Infinity, maxReason = '', openPreview = createPreview } = {}) {
  const items = ref([]) // { file, url }
  const refused = ref([]) // { id, name, reason }
  const running = ref(0)
  const files = computed(() => items.value.map(item => item.file))
  const checking = computed(() => running.value > 0)
  let session = 0
  let refusedCount = 0
  let queue = Promise.resolve()

  function refuse(file, reason) {
    refused.value = [...refused.value, { id: ++refusedCount, name: file.name, reason }]
  }

  async function openOneByOne(chosen, current, onFirst) {
    let first = onFirst
    for (const file of chosen) {
      if (current !== session) return
      if (items.value.length >= max) {
        refuse(file, maxReason)
        continue
      }
      let url = ''
      try {
        url = await openPreview(file)
      } catch {
        if (current === session) refuse(file, PHOTO_DECODE_REJECT)
        continue
      }
      if (current !== session) {
        URL.revokeObjectURL(url)
        return
      }
      items.value = [...items.value, { file, url }]
      first?.(file)
      first = null
    }
  }

  /**
   * Adds the usable files in the chosen order. onFirst receives the first one as soon as it is added.
   * Resolves to false when reset() was called meanwhile.
   */
  async function add(chosen, { onFirst = null } = {}) {
    const current = session
    refused.value = []
    const usable = [...chosen].filter((file) => {
      const reason = chosenPhotoRejectReason(file)
      if (reason) refuse(file, reason)
      return !reason
    })
    running.value += 1
    queue = queue.then(() => openOneByOne(usable, current, onFirst))
    try {
      await queue
    } finally {
      running.value -= 1
    }
    return current === session
  }

  function remove(file) {
    const item = items.value.find(row => row.file === file)
    if (!item) return
    URL.revokeObjectURL(item.url)
    items.value = items.value.filter(row => row !== item)
  }

  function reset() {
    session += 1
    items.value.forEach(item => URL.revokeObjectURL(item.url))
    items.value = []
    refused.value = []
  }

  // A save that is still running when the screen closes keeps its files.
  onBeforeUnmount(() => {
    session += 1
    items.value.forEach(item => URL.revokeObjectURL(item.url))
  })
  return { items, files, refused, checking, add, remove, reset }
}
