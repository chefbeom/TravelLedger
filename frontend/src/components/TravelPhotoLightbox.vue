<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatDateTime } from '../lib/uiFormat'
import TravelJourneyPlaybackControls from './TravelJourneyPlaybackControls.vue'
import TravelMiniLocationMap from './TravelMiniLocationMap.vue'
import { parsePhotoCoordinate } from '../lib/photoMapLocation'

const props = defineProps({
  photo: {
    type: Object,
    default: null,
  },
  photos: {
    type: Array,
    default: () => [],
  },
  currentPhotoId: {
    type: [String, Number],
    default: null,
  },
  showRepresentativeAction: {
    type: Boolean,
    default: false,
  },
  representativeMediaId: {
    type: [String, Number],
    default: null,
  },
  isRepresentativeSaving: {
    type: Boolean,
    default: false,
  },
  representativeUpdatingId: {
    type: [String, Number],
    default: null,
  },
  showEditAction: {
    type: Boolean,
    default: false,
  },
  showAddPhotoAction: {
    type: Boolean,
    default: false,
  },
  playbackState: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['close', 'select-photo', 'set-representative', 'edit-photo', 'add-photos', 'toggle-journey-playback', 'journey-speed-change'])

const DEFAULT_TITLE = '\uC0AC\uC9C4 \uBCF4\uAE30'
const CLOSE_LABEL = '\uB2EB\uAE30'
const DEFAULT_PHOTO_LABEL = '\uC0AC\uC9C4'
const LOCATION_EMPTY_LABEL = '\uC704\uCE58 \uC815\uBCF4 \uC5C6\uC74C'

const PHOTO_INFO_EMPTY_LABEL = '\uC815\uBCF4 \uC5C6\uC74C'
const TRAVEL_EMPTY_LABEL = '\uC5EC\uD589 \uBBF8\uC9C0\uC815'
const SOURCE_EMPTY_LABEL = '\uC5EC\uD589 \uAE30\uB85D'
const RECORDED_AT_EMPTY_LABEL = '\uAE30\uB85D \uC2DC\uAC04 \uC5C6\uC74C'
const UPLOADED_AT_EMPTY_LABEL = '\uC5C5\uB85C\uB4DC \uC2DC\uAC04 \uC5C6\uC74C'
const PREVIOUS_PHOTO_LABEL = '\uC774\uC804 \uC0AC\uC9C4'
const NEXT_PHOTO_LABEL = '\uB2E4\uC74C \uC0AC\uC9C4'
const CURRENT_REPRESENTATIVE_LABEL = '\uD604\uC7AC \uB300\uD45C \uC0AC\uC9C4'
const SET_REPRESENTATIVE_LABEL = '\uB300\uD45C \uC9C0\uC815'
const UPDATING_REPRESENTATIVE_LABEL = '\uBCC0\uACBD \uC911...'
const EDIT_LABEL = '\uC218\uC815'

function getTimelineTimestamp(photo) {
  const date = String(photo?.expenseDate ?? '').trim()
  const time = String(photo?.expenseTime ?? '').trim()

  if (date) {
    const timestamp = Date.parse(`${date}T${time || '00:00:00'}`)
    if (!Number.isNaN(timestamp)) {
      return timestamp
    }
  }

  const uploadedTimestamp = Date.parse(String(photo?.uploadedAt ?? ''))
  return Number.isNaN(uploadedTimestamp) ? null : uploadedTimestamp
}

function comparePhotosByTimeline(left, right) {
  const leftTimestamp = getTimelineTimestamp(left)
  const rightTimestamp = getTimelineTimestamp(right)

  if (leftTimestamp != null && rightTimestamp != null && leftTimestamp !== rightTimestamp) {
    return leftTimestamp - rightTimestamp
  }
  if (leftTimestamp != null) {
    return -1
  }
  if (rightTimestamp != null) {
    return 1
  }

  return String(left?.id ?? '').localeCompare(String(right?.id ?? ''), undefined, { numeric: true })
}

const timelinePhotos = computed(() => [...props.photos].sort(comparePhotosByTimeline))

const activePhoto = computed(() => {
  if (!props.photo) {
    return null
  }

  if (props.currentPhotoId == null) {
    return props.photo
  }

  return timelinePhotos.value.find((item) => String(item?.id) === String(props.currentPhotoId)) ?? props.photo
})

const activePhotoUrl = computed(() => String(activePhoto.value?.contentUrl ?? '').trim())
const displayedImageUrl = ref('')
const isImagePreparing = ref(false)
const imageError = ref(false)
let imageRequestId = 0

async function prepareImage(url) {
  const requestId = ++imageRequestId
  imageError.value = false

  if (!url) {
    displayedImageUrl.value = ''
    isImagePreparing.value = false
    return
  }

  if (url === displayedImageUrl.value) {
    isImagePreparing.value = false
    return
  }

  isImagePreparing.value = true
  const image = new Image()
  image.decoding = 'async'
  image.fetchPriority = 'high'

  image.onload = async () => {
    try {
      await image.decode?.()
    } catch {
      // Some browsers reject decode for already-renderable cached images.
    }

    if (requestId !== imageRequestId) {
      return
    }

    // Keep the existing photo visible until the replacement has fully decoded.
    displayedImageUrl.value = url
    isImagePreparing.value = false
  }

  image.onerror = () => {
    if (requestId === imageRequestId) {
      isImagePreparing.value = false
      displayedImageUrl.value = ''
      imageError.value = true
    }
  }

  image.src = url
}

watch(activePhotoUrl, prepareImage, { immediate: true })

const locationLabel = computed(() =>
  [activePhoto.value?.country, activePhoto.value?.region, activePhoto.value?.placeName].filter(Boolean).join(' / ') || LOCATION_EMPTY_LABEL,
)

function formatUploadedAt(value) {
  const normalized = String(value ?? '').trim()
  if (!normalized) {
    return UPLOADED_AT_EMPTY_LABEL
  }

  const [datePart, rawTimePart = ''] = normalized.split('T')
  const timePart = rawTimePart.replace(/Z$/, '').slice(0, 8)
  return formatDateTime(datePart, timePart) || normalized.replace('T', ' ').replace(/Z$/, '')
}

function resolveCoordinate(primary, fallback) {
  return parsePhotoCoordinate(primary) ?? parsePhotoCoordinate(fallback)
}

const photoFileName = computed(() =>
  String(activePhoto.value?.originalFileName || activePhoto.value?.title || DEFAULT_PHOTO_LABEL),
)

const travelName = computed(() =>
  String(activePhoto.value?.planName || TRAVEL_EMPTY_LABEL),
)

const sourceLabel = computed(() =>
  String(activePhoto.value?.planName || SOURCE_EMPTY_LABEL),
)

const recordedAtLabel = computed(() =>
  formatDateTime(activePhoto.value?.expenseDate, activePhoto.value?.expenseTime) || RECORDED_AT_EMPTY_LABEL,
)

const uploadedAtLabel = computed(() => formatUploadedAt(activePhoto.value?.uploadedAt))

const mapLatitude = computed(() =>
  resolveCoordinate(activePhoto.value?.latitude, activePhoto.value?.gpsLatitude),
)

const mapLongitude = computed(() =>
  resolveCoordinate(activePhoto.value?.longitude, activePhoto.value?.gpsLongitude),
)

const photoCaption = computed(() => String(activePhoto.value?.caption ?? '').trim())

const currentIndex = computed(() => {
  if (!activePhoto.value?.id) {
    return -1
  }

  return timelinePhotos.value.findIndex((item) => String(item?.id) === String(activePhoto.value.id))
})

const previousPhoto = computed(() => {
  if (currentIndex.value <= 0) {
    return null
  }

  return timelinePhotos.value[currentIndex.value - 1] ?? null
})

const nextPhoto = computed(() => {
  if (currentIndex.value < 0 || currentIndex.value >= timelinePhotos.value.length - 1) {
    return null
  }

  return timelinePhotos.value[currentIndex.value + 1] ?? null
})

const isCurrentRepresentative = computed(() =>
  String(activePhoto.value?.id ?? '') === String(props.representativeMediaId ?? ''),
)

function selectPreviousPhoto() {
  if (!previousPhoto.value) {
    return
  }

  emit('select-photo', previousPhoto.value)
}

function selectNextPhoto() {
  if (!nextPhoto.value) {
    return
  }

  emit('select-photo', nextPhoto.value)
}

function handleSetRepresentative() {
  if (!activePhoto.value || isCurrentRepresentative.value || props.isRepresentativeSaving) {
    return
  }

  emit('set-representative', activePhoto.value)
}
function handleEditPhoto() {
  if (!activePhoto.value?.recordId || !props.showEditAction) {
    return
  }

  emit('edit-photo', activePhoto.value)
}


function handleKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation?.()
    event.returnValue = false
    emit('close')
    return
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    event.stopPropagation()
    selectPreviousPhoto()
    return
  }

  if (event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    selectNextPhoto()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, { capture: true })
})

onBeforeUnmount(() => {
  imageRequestId += 1
  window.removeEventListener('keydown', handleKeydown, { capture: true })
})
</script>

<template>
  <div v-if="activePhoto" class="travel-modal travel-modal--lightbox" data-map-photo-detail="true" @pointerdown.stop @pointerup.stop @touchstart.stop @touchend.stop @click.stop @keydown.esc="emit('close')">
    <div class="travel-modal__dialog travel-lightbox">
      <div class="travel-modal__header">
        <div>
          <h2>{{ activePhoto.title || activePhoto.originalFileName || DEFAULT_TITLE }}</h2>
          <p>{{ recordedAtLabel }}</p>
        </div>
        <div class="travel-modal__header-actions">
          <button
            v-if="showAddPhotoAction && activePhoto.recordId && String(activePhoto.recordType || '').toUpperCase() === 'MEMORY'"
            class="button button--secondary"
            type="button"
            @click="emit('add-photos', activePhoto)"
          >
            이 기록에 사진 추가
          </button>
          <button
            v-if="showEditAction && activePhoto.recordId"
            class="button button--secondary"
            type="button"
            @click="handleEditPhoto"
          >
            {{ EDIT_LABEL }}
          </button>
          <button class="button button--ghost" type="button" data-modal-close @click="emit('close')">{{ CLOSE_LABEL }}</button>
        </div>
      </div>

      <TravelJourneyPlaybackControls
        v-if="playbackState"
        class="travel-lightbox__journey-controls"
        variant="inline"
        :show-day-selector="false"
        :is-playing="playbackState.isPlaying"
        :photo-index="playbackState.photoIndex"
        :photo-count="playbackState.photoCount"
        :speed-seconds="playbackState.speedSeconds"
        :is-busy="playbackState.isBusy"
        :has-completed="playbackState.hasCompleted"
        @toggle="emit('toggle-journey-playback')"
        @speed-change="emit('journey-speed-change', $event)"
      />

      <div class="travel-lightbox__body">
        <div class="travel-lightbox__media">
          <button
            v-if="previousPhoto"
            class="travel-lightbox__nav travel-lightbox__nav--prev"
            type="button"
            :aria-label="PREVIOUS_PHOTO_LABEL"
            @click="selectPreviousPhoto"
          >
            <span aria-hidden="true">&lsaquo;</span>
          </button>
          <div v-if="isImagePreparing && !displayedImageUrl" class="travel-lightbox__image-state" role="status">
            사진을 준비하고 있습니다.
          </div>
          <div v-if="imageError || (!activePhotoUrl && !isImagePreparing)" class="travel-lightbox__image-state" role="alert">
            사진을 불러오지 못했습니다. 연결 상태나 사진 열람 권한을 확인해 주세요.
            <button v-if="activePhotoUrl" type="button" @click="prepareImage(activePhotoUrl)">다시 시도</button>
          </div>
          <img
            v-if="displayedImageUrl"
            class="travel-lightbox__image"
            :src="displayedImageUrl"
            :alt="activePhoto.title || activePhoto.originalFileName || 'travel photo'"
            decoding="async"
            fetchpriority="high"
          />
          <button
            v-if="nextPhoto"
            class="travel-lightbox__nav travel-lightbox__nav--next"
            type="button"
            :aria-label="NEXT_PHOTO_LABEL"
            @click="selectNextPhoto"
          >
            <span aria-hidden="true">&rsaquo;</span>
          </button>
        </div>

        <aside class="travel-lightbox__info" aria-label="사진 정보">
          <dl class="travel-lightbox__details">
            <div>
              <dt>사진</dt>
              <dd>{{ photoFileName || PHOTO_INFO_EMPTY_LABEL }}</dd>
            </div>
            <div>
              <dt>출처</dt>
              <dd>{{ sourceLabel }}</dd>
            </div>
            <div>
              <dt>여행</dt>
              <dd>{{ travelName }}</dd>
            </div>
            <div>
              <dt>기록 시간</dt>
              <dd>{{ recordedAtLabel }}</dd>
            </div>
            <div>
              <dt>업로드 시간</dt>
              <dd>{{ uploadedAtLabel }}</dd>
            </div>
            <div>
              <dt>위치</dt>
              <dd>{{ locationLabel }}</dd>
            </div>
            <div v-if="activePhoto.uploadedBy">
              <dt>업로드 사용자</dt>
              <dd>{{ activePhoto.uploadedBy }}</dd>
            </div>
            <div v-if="photoCaption && photoCaption !== photoFileName">
              <dt>설명</dt>
              <dd>{{ photoCaption }}</dd>
            </div>
          </dl>

          <TravelMiniLocationMap
            :latitude="mapLatitude"
            :longitude="mapLongitude"
            :title="locationLabel"
          />

          <div v-if="showRepresentativeAction" class="travel-lightbox__info-actions">
            <div class="travel-lightbox__actions">
              <button
                class="button button--primary"
                type="button"
                :disabled="isRepresentativeSaving || isCurrentRepresentative"
                @click="handleSetRepresentative"
              >
                {{
                  representativeUpdatingId === activePhoto.id
                    ? UPDATING_REPRESENTATIVE_LABEL
                    : isCurrentRepresentative
                      ? CURRENT_REPRESENTATIVE_LABEL
                      : SET_REPRESENTATIVE_LABEL
                }}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The shared playback controls are drawn for a dark map. Here they lie on the dialog, so they take its colours. */
html body .app-shell .travel-lightbox__journey-controls:not(#_) { border-color: var(--line); background: transparent; color: var(--text); }
html body .app-shell .travel-lightbox__journey-controls:not(#_) :deep(:is(span, strong, output)) { color: var(--text) !important; -webkit-text-fill-color: var(--text) !important; }
</style>
