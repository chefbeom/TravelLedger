<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import MapSheet from './MapSheet.vue'
import { buildThumbnailUrl, THUMBNAIL_VARIANTS } from '../../lib/mediaPreview.js'
import { formatDateTime } from '../../lib/uiFormat.js'
import './recordMapTokens.css'

// 여행 보기의 `묶음 사진` 시트. 요청과 상태는 부모가 갖고 여기서는 보여 주고 알리기만 한다.
const props = defineProps({
  // 지도의 사진 묶음 원본.
  summary: { type: Object, default: null },
  photos: { type: Array, default: () => [] },
  totalCount: { type: Number, default: 0 },
  loading: { type: Boolean, default: false },
  loadingMore: { type: Boolean, default: false },
  canLoadMore: { type: Boolean, default: false },
  error: { type: String, default: '' },
  selectedPhotoId: { type: [String, Number], default: null },
  savingId: { type: [String, Number], default: null },
})
const emit = defineEmits(['select-photo', 'more', 'set-representative', 'retry', 'close'])

const title = ref(null), grid = ref(null)

const photoKey = photo => String(photo?.mediaId ?? photo?.id ?? '')
const matches = (photo, id) => id != null && id !== '' && [photo?.mediaId, photo?.id, photo?.sourceMediaId].some(value => value != null && String(value) === String(id))
const saving = computed(() => props.savingId != null && props.savingId !== '')

const name = computed(() => props.summary?.title || props.summary?.placeName || '사진 묶음')
const place = computed(() => [props.summary?.country, props.summary?.region, props.summary?.placeName].filter(Boolean).join(' / ') || '위치 정보 없음')
const takenAt = computed(() => formatDateTime(props.summary?.memoryDate, props.summary?.memoryTime))
// 고른 사진의 GPS를 먼저, 없으면 묶음의 좌표를 쓴다.
const gps = computed(() => {
  const photo = props.photos.find(item => matches(item, props.selectedPhotoId))
  const pair = [[photo?.gpsLatitude, photo?.gpsLongitude], [props.summary?.latitude, props.summary?.longitude]]
    .find(values => values.every(value => value != null && value !== '' && Number.isFinite(Number(value))))
  return pair ? pair.map(value => Number(value).toFixed(6)).join(', ') : ''
})

const representativeId = computed(() => props.summary?.sourceRepresentativeMediaId ?? props.summary?.representativeMediaId ?? null)
const isRepresentative = photo => representativeId.value != null && String(photo?.sourceMediaId ?? photo?.id ?? '') === String(representativeId.value)
// 새로고침한 묶음 정보가 사진 목록보다 새것일 수 있어 묶음의 대표 id를 먼저 본다.
const isPinned = photo => representativeId.value == null
  ? Boolean(photo?.representativeOverride)
  : Boolean(props.summary?.representativeOverride) && isRepresentative(photo)

// 누른 단추가 잠기거나 사라지면 초점이 body로 빠진다. 끝난 뒤 시트 안으로 되돌린다.
let savedKey = ''
let loadedBefore = 0
const focusLost = () => !document.activeElement || document.activeElement === document.body
const thumb = key => [...(grid.value?.querySelectorAll('[data-photo-key]') || [])].find(element => element.dataset.photoKey === key)

function setRepresentative(photo) {
  savedKey = photoKey(photo)
  emit('set-representative', photo)
}
function more() {
  loadedBefore = props.photos.length
  emit('more')
}
watch(saving, value => {
  if (value || !savedKey) return
  const key = savedKey
  savedKey = ''
  nextTick(() => { if (focusLost()) (thumb(key) || title.value)?.focus({ preventScroll: true }) })
})
watch(() => props.loadingMore, value => {
  if (value || !loadedBefore) return
  const index = loadedBefore
  loadedBefore = 0
  nextTick(() => {
    if (!focusLost()) return
    const next = props.photos[index]
    const target = next && thumb(photoKey(next))
    if (target) target.focus()
    else title.value?.focus({ preventScroll: true })
  })
})

defineExpose({ focus: () => title.value?.focus({ preventScroll: true }) })
</script>

<template>
  <MapSheet class="trip-photos" label="묶음 사진" @close="emit('close')">
    <template #header>
      <h2 ref="title" class="trip-photos__title" tabindex="-1">{{ name }}</h2>
    </template>

    <div v-if="summary" class="trip-photos__summary">
      <ul class="trip-photos__tags">
        <li>{{ summary.category || '사진' }}</li>
        <li>사진 {{ summary.photoCount ?? totalCount }}장</li>
        <li>기록 {{ summary.memoryCount ?? 0 }}건</li>
      </ul>
      <p class="trip-photos__meta">{{ place }}</p>
      <p v-if="takenAt" class="trip-photos__meta">{{ takenAt }}</p>
      <p class="trip-photos__meta">최대 거리 {{ Number(summary.maxDistanceMeters || 0).toFixed(1) }}m</p>
      <p v-if="gps" class="trip-photos__meta">GPS {{ gps }}</p>
      <p v-if="summary.representativeOverride" class="trip-photos__meta">사용자 지정 대표 사진이 적용되어 있습니다.</p>
    </div>

    <div v-if="error" class="trip-photos__error" role="alert">
      <p class="trip-photos__error-text">{{ error }}</p>
      <button type="button" class="trip-photos__button" @click="emit('retry')">다시 시도</button>
    </div>

    <p v-if="loading && !photos.length" class="trip-photos__state" role="status">사진을 불러오는 중입니다…</p>
    <template v-else-if="photos.length">
      <p class="trip-photos__count">
        <span class="trip-photos__count-label">같은 곳에서 찍은 사진</span>
        <span class="trip-photos__meta" role="status">{{ photos.length }}/{{ totalCount || photos.length }}장 로드됨</span>
      </p>
      <ul ref="grid" class="trip-photos__grid">
        <li v-for="photo in photos" :key="photoKey(photo)">
          <button type="button" class="trip-photos__photo" :data-photo-key="photoKey(photo)" :aria-pressed="matches(photo, selectedPhotoId)"
            :aria-label="photo.originalFileName || '여행 사진'" :title="photo.originalFileName || '여행 사진'" @click="emit('select-photo', photo)">
            <img :src="buildThumbnailUrl(photo.contentUrl || photo.photoUrl, THUMBNAIL_VARIANTS.mini)" alt="" loading="lazy" decoding="async">
          </button>
          <p v-if="isPinned(photo)" class="trip-photos__mark">사용자 지정 대표 사진</p>
          <button v-else type="button" class="trip-photos__button trip-photos__representative" :disabled="saving || isRepresentative(photo)"
            :title="isRepresentative(photo) ? '현재 대표 사진' : undefined" @click="setRepresentative(photo)">{{ isRepresentative(photo) ? '현재 대표 사진' : '대표 사진으로 지정' }}</button>
        </li>
      </ul>
      <button v-if="canLoadMore" type="button" class="trip-photos__button trip-photos__more" :disabled="loadingMore" @click="more">{{ loadingMore ? '사진 더 불러오는 중...' : '사진 더 불러오기' }}</button>
    </template>
    <p v-else-if="!error" class="trip-photos__state" role="status">이곳에는 볼 수 있는 사진이 없습니다.</p>
  </MapSheet>
</template>

<style scoped>
/* 전역 버튼·글자색 규칙을 이기려고 .app-shell부터 적고 :not(#_)를 붙인다(RecordListPanel과 같은 방식). */
/* 지도를 절반 넘게 가리지 않는다. 넘치는 내용은 시트 안에서만 스크롤한다. */
.trip-photos.map-sheet { max-height: 50%; }
@media (max-width: 760px) { .trip-photos.map-sheet { max-height: min(45dvh, 50%); } }
html body .app-shell .trip-photos h2.trip-photos__title:not(#_) { margin: 0; font-size: 1rem; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; word-break: keep-all;
  display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-photos h2.trip-photos__title:focus:not(:focus-visible) { outline: none !important; box-shadow: none !important; }

.trip-photos__summary { display: grid; gap: 3px; margin-bottom: 8px; }
html body .app-shell .trip-photos ul { margin: 0; padding: 0; list-style: none; }
html body .app-shell .trip-photos li { margin: 0; padding: 0; }
html body .app-shell .trip-photos ul.trip-photos__tags { display: flex; flex-wrap: wrap; gap: 4px; }
html body .app-shell .trip-photos .trip-photos__tags li:not(#_) { padding: 2px 8px; font-size: .8125rem; line-height: 1.4; border: 1px solid var(--rm-line, var(--line)); overflow-wrap: anywhere;
  color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-photos :is(p, span).trip-photos__meta:not(#_) { margin: 0; font-size: .8125rem; line-height: 1.45; overflow-wrap: anywhere; word-break: keep-all;
  color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
html body .app-shell .trip-photos p.trip-photos__count:not(#_) { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 8px; margin: 0 0 6px; }
html body .app-shell .trip-photos span.trip-photos__count-label:not(#_) { font-size: .875rem; font-weight: 700; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }

html body .app-shell .trip-photos ul.trip-photos__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 8px; }
html body .app-shell .trip-photos .trip-photos__grid li { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
html body .app-shell .trip-photos button.trip-photos__photo:not(#_) { box-sizing: border-box; display: block; width: 100%; height: auto; min-width: 0; min-height: 44px; aspect-ratio: 1; margin: 0; padding: 0; overflow: hidden; cursor: pointer; transform: none; box-shadow: none !important;
  background: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-line, var(--line)) !important; }
html body .app-shell .trip-photos button.trip-photos__photo[aria-pressed='true']:not(#_) { border: 3px solid var(--rm-accent, #3a5a40) !important; }
.trip-photos__photo img { display: block; width: 100%; height: 100%; object-fit: cover; }
html body .app-shell .trip-photos button.trip-photos__button:not(#_) { box-sizing: border-box; height: auto; min-width: 0; min-height: 44px; margin: 0; padding: 6px 8px; font: inherit; font-size: .8125rem; line-height: 1.3; word-break: keep-all; cursor: pointer; transform: none; box-shadow: none !important; text-shadow: none !important;
  background: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-photos button.trip-photos__button:disabled { opacity: .55; cursor: default; }
html body .app-shell .trip-photos p.trip-photos__mark:not(#_) { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 44px; margin: 0; padding: 4px 6px; font-size: .8125rem; font-weight: 800; line-height: 1.3; text-align: center; word-break: keep-all;
  background: var(--rm-accent-soft, #0001); border: 1px solid var(--rm-accent, #3a5a40); color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-photos button.trip-photos__more:not(#_) { display: block; width: 100%; margin-top: 8px; }

.trip-photos__error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
html body .app-shell .trip-photos p.trip-photos__error-text:not(#_) { flex: 1 1 10rem; margin: 0; font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; color: var(--rm-danger-text, #a3402c) !important; -webkit-text-fill-color: var(--rm-danger-text, #a3402c) !important; }
:global(:root[data-theme='toss'] body .app-shell .trip-photos p.trip-photos__error-text:not(#_)) { color: #f09a8b !important; -webkit-text-fill-color: #f09a8b !important; }
html body .app-shell .trip-photos p.trip-photos__state:not(#_) { margin: 0; padding: 14px 4px; font-size: .875rem; line-height: 1.6; text-align: center; word-break: keep-all;
  color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
</style>
