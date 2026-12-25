<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  fetchTravelPublicMapShare,
  fetchTravelPublicMapSharePhotoCluster,
} from '../lib/api'
import { formatDate, formatTime, safeNumber } from '../lib/uiFormat'
import { matchesTravelJourneyDay, sortTravelJourneyPhotos } from '../lib/travelJourney'
import { useTravelJourneyPlayback } from '../lib/useTravelJourneyPlayback'
import TravelMyMapClusterPanel from './TravelMyMapClusterPanel.vue'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import TravelPublicMapPhotoDetailModal from './TravelPublicMapPhotoDetailModal.vue'
import TravelJourneyPlaybackControls from './TravelJourneyPlaybackControls.vue'

const CLUSTER_PHOTO_PAGE_SIZE = 36

const props = defineProps({
  token: {
    type: String,
    default: '',
  },
})

const isLoading = ref(false)
const isDetailLoading = ref(false)
const errorMessage = ref('')
const detailErrorMessage = ref('')
const share = ref(null)
const selectedClusterSummary = ref(null)
const selectedClusterDetail = ref(null)
const selectedPhotoId = ref(null)
const selectedMarkerId = ref(null)
const selectedClusterPage = ref(0)
const photoModalOpen = ref(false)
const displayMode = ref('cluster')
const mapFitRequestKey = ref(0)
const isMapFullscreen = ref(false)
const mapPanelRef = ref(null)
const playButton = ref(null)
let fullscreenForPlayback = false
let clusterDetailRequestSequence = 0
const overview = computed(() => share.value?.overview ?? null)
const markers = computed(() => overview.value?.markers ?? [])
const photoClusters = computed(() => overview.value?.photoClusters ?? [])
const photoPins = computed(() => overview.value?.photoPins ?? [])
const routes = computed(() => overview.value?.routes ?? [])
const summary = computed(() => ({
  planCount: overview.value?.includedPlanCount ?? 0,
  markerCount: markers.value.length,
  photoCount: photoPins.value.length,
  clusterCount: photoClusters.value.length,
  routeCount: routes.value.length,
  totalDistanceKm: routes.value.reduce((total, route) => total + safeNumber(route?.distanceKm), 0),
}))
const selectedPhotos = computed(() => selectedClusterDetail.value?.photos ?? [])
const selectedRepresentativePhoto = computed(() => selectedClusterDetail.value?.representativePhoto ?? selectedPhotos.value[0] ?? null)
const selectedPhoto = computed(() => (
  selectedPhotos.value.find((photo) => String(photo.id) === String(selectedPhotoId.value))
  ?? selectedRepresentativePhoto.value
))
const allDisplayedPhotoSequence = computed(() => {
  const seenMediaIds = new Set()
  return sortTravelJourneyPhotos(photoPins.value.filter((pin) => {
    const mediaId = String(pin?.mediaId ?? '').trim()
    const clusterId = String(pin?.clusterId ?? '').trim()
    if (!mediaId || !clusterId || !pin?.photoUrl || seenMediaIds.has(mediaId)) {
      return false
    }
    seenMediaIds.add(mediaId)
    return true
  }))
})
const {
  selectedJourneyDayKey,
  journeyPhotoIndex,
  journeySpeedSeconds,
  isJourneyPlaying,
  journeyRouteFollowEnabled,
  journeyTransitionCountdown,
  mapFocusTarget,
  journeyDays,
  selectedJourneyDay,
  journeyPhotoPins,
  journeyRouteCount,
  journeyTransitionDay,
  activeJourneyPhotoId,
  journeyRouteDistanceKm,
  journeyPlaybackState,
  toggleJourneyPlayback,
  pauseJourneyPlayback,
  pauseJourneyRoutePlayback,
  resetJourneyPlayback,
  setJourneyPlaybackSpeed,
  setJourneyRouteFollowEnabled,
  handleJourneyDayChange,
  selectJourneyPhoto,
  focusMapAtJourneyPhoto,
} = useTravelJourneyPlayback({
  photos: allDisplayedPhotoSequence,
  markers,
  routes,
  displayMode,
  isFullscreen: isMapFullscreen,
  isBusy: isDetailLoading,
  resolvePhotoLeg: (...args) => mapPanelRef.value?.prepareJourneyLeg(...args),
  cancelPhotoLeg: () => mapPanelRef.value?.cancelJourneyLeg(),
  resetSelection: () => clearSelection(),
  clearPlaybackDetails: clearJourneyPlaybackDetails,
  requestFit: () => { mapFitRequestKey.value += 1 },
})
const displayedPhotoSequence = computed(() => selectedJourneyDay.value ? journeyPhotoPins.value : allDisplayedPhotoSequence.value)
const mapPhotoClusters = computed(() => selectedJourneyDay.value ? [] : photoClusters.value)
const mapPhotoPins = computed(() => selectedJourneyDay.value ? journeyPhotoPins.value : photoPins.value)
const mapMarkers = computed(() => selectedJourneyDay.value
  ? markers.value.filter((marker) => matchesTravelJourneyDay(marker, selectedJourneyDay.value))
  : markers.value)
const mapRoutes = computed(() => selectedJourneyDay.value
  ? routes.value.filter((route) => matchesTravelJourneyDay(route, selectedJourneyDay.value))
  : routes.value)
const mapDisplayMode = computed(() => selectedJourneyDay.value ? 'pin' : displayMode.value)
const modalPhotos = computed(() => selectedJourneyDay.value
  ? selectedPhotos.value.filter((photo) => matchesTravelJourneyDay(photo, selectedJourneyDay.value))
  : selectedPhotos.value)
const canNavigatePhotos = computed(() => displayedPhotoSequence.value.length > 1)
const photoModalTitle = computed(() => selectedPhoto.value?.placeName || selectedPhoto.value?.title || selectedPhoto.value?.originalFileName || selectedClusterSummary.value?.title || '여행 사진')
const photoModalMeta = computed(() => {
  const photo = selectedPhoto.value
  const cluster = selectedClusterSummary.value
  const date = formatDate(photo?.expenseDate || photo?.memoryDate || cluster?.memoryDate)
  const time = formatTime(photo?.expenseTime || photo?.memoryTime || cluster?.memoryTime)
  return [
    photo?.planName || cluster?.planName,
    [date, time].filter(Boolean).join(' '),
    photo?.placeName || photo?.region || photo?.country,
  ].filter(Boolean).join(' · ')
})
const shareTitle = computed(() => share.value?.title || '공유 여행 지도')
const ownerName = computed(() => share.value?.ownerDisplayName || share.value?.ownerLoginId || '-')
const periodLabel = computed(() => {
  const dates = journeyDays.value.map((day) => day.date).sort()
  return dates.length ? formatDateRange(dates[0], dates.at(-1)) : ''
})
const firstPlayableDay = computed(() => journeyDays.value.find((day) => day.photoCount > 0) ?? null)

function setError(message = '') {
  errorMessage.value = message
}

function setDetailError(message = '') {
  detailErrorMessage.value = message
}

async function loadShare({ autoSelect = false } = {}) {
  resetJourneyPlayback()
  const token = String(props.token || '').trim()
  if (!token) {
    share.value = null
    setError('공유 링크가 올바르지 않습니다.')
    return
  }

  isLoading.value = true
  setError('')
  setDetailError('')

  try {
    const response = await fetchTravelPublicMapShare(token)
    share.value = response
    mapFitRequestKey.value += 1
    const clusters = response?.overview?.photoClusters ?? []
    if (autoSelect && clusters.length) {
      await handleSelectCluster(clusters[0])
    } else {
      clearSelection()
    }
  } catch (error) {
    share.value = null
    clearSelection()
    setError(error.message || '공유 지도를 불러오지 못했습니다.')
  } finally {
    isLoading.value = false
  }
}

async function loadClusterDetail(clusterId, preferredPhotoId = null, page = 0, preferredIndex = null) {
  const requestSequence = ++clusterDetailRequestSequence
  if (!clusterId) {
    selectedClusterDetail.value = null
    selectedPhotoId.value = null
    selectedClusterPage.value = 0
    return
  }

  isDetailLoading.value = true
  setDetailError('')
  try {
    const detail = await fetchTravelPublicMapSharePhotoCluster(props.token, clusterId, {
      page,
      size: CLUSTER_PHOTO_PAGE_SIZE,
      focusMediaId: page === 0 ? preferredPhotoId : null,
    })
    if (requestSequence !== clusterDetailRequestSequence) {
      return
    }
    const pagePhotos = detail?.photos ?? []
    selectedClusterDetail.value = detail
    selectedClusterPage.value = detail?.page ?? page
    selectedPhotoId.value = preferredIndex != null && pagePhotos[preferredIndex]
      ? pagePhotos[preferredIndex].id
      : preferredPhotoId ?? detail?.representativeMediaId ?? pagePhotos[0]?.id ?? null
  } catch (error) {
    if (requestSequence !== clusterDetailRequestSequence) {
      return
    }
    selectedClusterDetail.value = null
    selectedPhotoId.value = null
    selectedClusterPage.value = 0
    setDetailError(error.message || '사진 상세 정보를 불러오지 못했습니다.')
  } finally {
    if (requestSequence === clusterDetailRequestSequence) {
      isDetailLoading.value = false
    }
  }
}
async function handleSelectCluster(cluster, options = {}) {
  if (!cluster?.id) {
    clearSelection()
    return
  }
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  selectedClusterSummary.value = cluster
  selectedMarkerId.value = null
  photoModalOpen.value = Boolean(options.openPreview)
  await loadClusterDetail(cluster.id, cluster.representativeMediaId)
}

async function handleSelectPhotoPin(pin, options = {}) {
  if (!pin?.clusterId) {
    return null
  }
  if (!options.fromJourneyPlayback) {
    pauseJourneyPlayback()
    pauseJourneyRoutePlayback()
  }
  selectJourneyPhoto(pin.mediaId)
  focusMapAtJourneyPhoto(pin)
  const cluster = photoClusters.value.find((candidate) => String(candidate.id) === String(pin.clusterId))
  selectedClusterSummary.value = cluster ?? selectedClusterSummary.value
  selectedMarkerId.value = null
  photoModalOpen.value = Boolean(options.openPreview)
  await loadClusterDetail(pin.clusterId, pin.mediaId)
  return selectedPhoto.value
}

function handleSelectMarker(marker) {
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  selectedMarkerId.value = marker?.id ?? null
  selectedClusterSummary.value = null
  selectedClusterDetail.value = null
  selectedPhotoId.value = null
  selectedClusterPage.value = 0
  photoModalOpen.value = false
}

function clearSelection() {
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  clusterDetailRequestSequence += 1
  isDetailLoading.value = false
  selectedClusterSummary.value = null
  selectedClusterDetail.value = null
  selectedPhotoId.value = null
  selectedMarkerId.value = null
  selectedClusterPage.value = 0
  setDetailError('')
  photoModalOpen.value = false
}

function closePhotoModal() {
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  photoModalOpen.value = false
}

function handleMapFullscreenChange(nextValue) {
  isMapFullscreen.value = Boolean(nextValue)
  if (!isMapFullscreen.value) {
    pauseJourneyPlayback()
    pauseJourneyRoutePlayback()
    if (fullscreenForPlayback) {
      fullscreenForPlayback = false
      // 지도 패널이 자기 버튼으로 초점을 돌린 다음에, 실제로 누른 버튼으로 옮긴다.
      requestAnimationFrame(() => playButton.value?.focus({ preventScroll: true }))
    }
  }
}

async function startJourney() {
  const day = selectedJourneyDay.value?.photoCount ? selectedJourneyDay.value : firstPlayableDay.value
  if (!day || !mapPanelRef.value) return
  fullscreenForPlayback = true
  await mapPanelRef.value.setFullscreen(true)
  handleJourneyDayChange(day.key)
  await nextTick()
  if (isMapFullscreen.value && !isJourneyPlaying.value) await toggleJourneyPlayback()
}

function clearJourneyPlaybackDetails() {
  clusterDetailRequestSequence += 1
  isDetailLoading.value = false
  selectedClusterSummary.value = null
  selectedClusterDetail.value = null
  selectedPhotoId.value = null
  selectedMarkerId.value = null
  selectedClusterPage.value = 0
  photoModalOpen.value = false
}

function setMapDisplayMode(mode) {
  if (mode === 'cluster' && selectedJourneyDayKey.value) {
    handleJourneyDayChange('')
  }
  displayMode.value = mode === 'pin' ? 'pin' : 'cluster'
}

function handlePreviewClusterFromMap(item) {
  return item?.clusterId ? handleSelectPhotoPin(item, { openPreview: true }) : handleSelectCluster(item, { openPreview: true })
}

function handleSelectDetailPhoto(photo) {
  if (!photo?.id) {
    return
  }
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  selectedPhotoId.value = photo.id
  const pin = allDisplayedPhotoSequence.value.find((item) => String(item.mediaId) === String(photo.id))
  selectJourneyPhoto(photo.id)
  focusMapAtJourneyPhoto(pin ?? photo)
}

async function selectAdjacentPhoto(offset) {
  if (isDetailLoading.value) {
    return
  }

  const sequence = displayedPhotoSequence.value
  if (sequence.length <= 1) {
    return
  }

  const currentMediaId = String(selectedPhotoId.value ?? selectedClusterSummary.value?.representativeMediaId ?? '')
  const currentIndex = sequence.findIndex((pin) => String(pin.mediaId) === currentMediaId)
  const normalizedCurrentIndex = currentIndex >= 0 ? currentIndex : 0
  const targetIndex = (normalizedCurrentIndex + offset + sequence.length) % sequence.length
  const targetPin = sequence[targetIndex]
  if (!targetPin) {
    return
  }
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  selectJourneyPhoto(targetPin.mediaId)
  focusMapAtJourneyPhoto(targetPin)

  const targetPhoto = selectedPhotos.value.find((photo) => String(photo.id) === String(targetPin.mediaId))
  const currentClusterId = String(selectedClusterDetail.value?.id ?? selectedClusterSummary.value?.id ?? '')
  if (String(targetPin.clusterId) === currentClusterId && targetPhoto) {
    selectedPhotoId.value = targetPhoto.id
    return
  }

  const targetCluster = photoClusters.value.find((cluster) => String(cluster.id) === String(targetPin.clusterId))
  if (!targetCluster) {
    return
  }

  selectedClusterSummary.value = targetCluster
  selectedMarkerId.value = null
  photoModalOpen.value = true
  await loadClusterDetail(targetPin.clusterId, targetPin.mediaId)
}
function formatDateRange(start, end) {
  const startText = formatDate(start)
  const endText = formatDate(end)
  if (!startText && !endText) {
    return '-'
  }
  return startText === endText ? startText : `${startText} ~ ${endText}`
}

watch(() => props.token, () => {
  loadShare()
})

onMounted(() => {
  loadShare()
})

onBeforeUnmount(() => {
  pauseJourneyPlayback()
  pauseJourneyRoutePlayback()
  clusterDetailRequestSequence += 1
})
</script>

<template>
  <main class="public-map-share-page">
    <header class="panel public-map-share-hero">
      <div class="public-map-share-hero__text">
        <h1 :title="shareTitle">{{ shareTitle }}</h1>
        <p v-if="share"><span v-if="periodLabel">{{ periodLabel }} · </span>공유자 {{ ownerName }}</p>
        <p v-else>공유된 여행 지도를 불러옵니다.</p>
      </div>
      <AmountPrivacySlot page class="public-map-share-hero__privacy" />
    </header>

    <section class="public-map-share-map" :class="{ 'public-map-share-map--status': errorMessage || isLoading }" aria-label="공유 지도">
      <div v-if="!errorMessage && !isLoading" v-show="!isMapFullscreen" class="public-map-share-map__tools">
        <button
          ref="playButton"
          class="public-map-share-map__play"
          type="button"
          :disabled="!firstPlayableDay"
          :title="firstPlayableDay ? undefined : '재생할 사진이 없습니다.'"
          @click="startJourney"
        >
          여정 재생
        </button>
        <div class="public-map-share-map__modes" role="group" aria-label="표시 모드">
          <button
            class="travel-map__toolbar-button"
            :class="{ 'is-active': mapDisplayMode === 'cluster' }"
            type="button"
            :aria-pressed="mapDisplayMode === 'cluster'"
            @click="setMapDisplayMode('cluster')"
          >
            묶음
          </button>
          <button
            class="travel-map__toolbar-button"
            :class="{ 'is-active': mapDisplayMode === 'pin' }"
            type="button"
            :aria-pressed="mapDisplayMode === 'pin'"
            @click="setMapDisplayMode('pin')"
          >
            핀
          </button>
        </div>
      </div>

      <div v-if="errorMessage || isLoading" class="panel public-map-share-map__status">
        <h2>공유 지도</h2>
        <p>읽기 전용 공개 지도입니다.</p>
        <p v-if="errorMessage" class="panel__empty">{{ errorMessage }}</p>
        <p v-else class="panel__empty">공유 지도를 불러오는 중입니다...</p>
      </div>
      <TravelMyMapClusterPanel
        v-else
        ref="mapPanelRef"
        :photo-clusters="mapPhotoClusters"
        :photo-pins="mapPhotoPins"
        :markers="mapMarkers"
        :routes="mapRoutes"
        :active="true"
        :display-mode="mapDisplayMode"
        :tile-provider="'publicLight'"
        :selected-cluster-id="selectedClusterSummary?.id ?? null"
        :selected-photo-id="selectedPhotoId ?? null"
        :journey-photo-id="activeJourneyPhotoId"
        :journey-playback-active="isJourneyPlaying"
        :selected-marker-id="selectedMarkerId ?? null"
        :fit-request-key="mapFitRequestKey"
        :focus-target="mapFocusTarget"
        @select-cluster="handleSelectCluster"
        @select-marker="handleSelectMarker"
        @select-photo-pin="handleSelectPhotoPin"
        @preview-cluster="handlePreviewClusterFromMap"
        @fullscreen-change="handleMapFullscreenChange"
        @clear-selection="clearSelection"
      >
        <template #fullscreen-controls="{ isFullscreen, settingsOpen }">
          <TravelJourneyPlaybackControls
            :show-settings-toggle="false"
            :settings-expanded="settingsOpen"
            v-if="isFullscreen"
            :days="journeyDays"
            :selected-day-key="selectedJourneyDayKey"
            :is-playing="isJourneyPlaying"
            :photo-index="journeyPhotoIndex"
            :photo-count="journeyPhotoPins.length"
            :speed-seconds="journeySpeedSeconds"
            :is-busy="isDetailLoading"
            :has-completed="journeyPhotoIndex === journeyPhotoPins.length - 1 && journeyPhotoPins.length > 0"
            :route-count="journeyRouteCount"
            :route-distance-km="journeyRouteDistanceKm"
            :route-follow-enabled="journeyRouteFollowEnabled"
            :transition-countdown="journeyTransitionCountdown"
            :transition-day-label="journeyTransitionDay?.label ?? ''"
            @select-day="handleJourneyDayChange"
            @toggle="toggleJourneyPlayback"
            @speed-change="setJourneyPlaybackSpeed"
            @route-follow-change="setJourneyRouteFollowEnabled"
          />
        </template>
        <template #fullscreen-dialog="{ isFullscreen }">
          <TravelPublicMapPhotoDetailModal
            v-if="isFullscreen && photoModalOpen"
            :title="photoModalTitle"
            :meta="photoModalMeta"
            :photo="selectedPhoto"
            :photos="modalPhotos"
            :current-photo-id="selectedPhotoId"
            :is-loading="isDetailLoading"
            :error-message="detailErrorMessage"
            :can-navigate="canNavigatePhotos"
            :playback-state="journeyPlaybackState"
            @close="closePhotoModal"
            @previous-photo="selectAdjacentPhoto(-1)"
            @next-photo="selectAdjacentPhoto(1)"
            @select-photo="handleSelectDetailPhoto"
            @toggle-journey-playback="toggleJourneyPlayback"
            @journey-speed-change="setJourneyPlaybackSpeed"
          />
        </template>
      </TravelMyMapClusterPanel>
    </section>

    <section v-if="share && !errorMessage && !isLoading" class="panel public-map-share-summary" aria-label="여행 정보">
      <ul class="public-map-share-summary__stats">
        <li>{{ summary.planCount }}개 여행</li>
        <li>{{ summary.photoCount }}장 사진</li>
        <li>{{ summary.markerCount }}개 장소</li>
        <li>{{ summary.routeCount }}개 경로</li>
      </ul>
      <div v-if="journeyDays.length">
        <h2>일자별</h2>
        <ul class="public-map-share-summary__days">
          <li v-for="day in journeyDays" :key="day.key">
            <strong>{{ day.dayNumber }}일차 · {{ day.date }}</strong>
            <span>{{ day.planName }} · 사진 {{ day.photoCount }}장</span>
          </li>
        </ul>
      </div>
      <div>
        <h2>소개</h2>
        <p class="public-map-share-summary__title">{{ shareTitle }}</p>
        <p>공유자 {{ ownerName }} · {{ formatDate(share.createdAt) }}</p>
        <p>읽기 전용 공개 지도입니다.</p>
      </div>
    </section>

    <TravelPublicMapPhotoDetailModal
      v-if="photoModalOpen && !isMapFullscreen"
      :title="photoModalTitle"
      :meta="photoModalMeta"
      :photo="selectedPhoto"
      :photos="modalPhotos"
      :current-photo-id="selectedPhotoId"
      :is-loading="isDetailLoading"
      :error-message="detailErrorMessage"
      :can-navigate="canNavigatePhotos"
      :playback-state="journeyPlaybackState"
      @close="closePhotoModal"
      @previous-photo="selectAdjacentPhoto(-1)"
      @next-photo="selectAdjacentPhoto(1)"
      @select-photo="handleSelectDetailPhoto"
      @toggle-journey-playback="toggleJourneyPlayback"
      @journey-speed-change="setJourneyPlaybackSpeed"
    />
  </main>
</template>

<style scoped>
/* 머리글 한 줄, 그 아래는 첫 화면을 채우는 지도. 통계와 소개는 아래로 스크롤한다. */
.public-map-share-page { --public-share-top: 140px; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 8px 0; }
.public-map-share-page .public-map-share-hero { display: flex; flex-direction: row; align-items: center; gap: 8px; box-sizing: border-box; height: 56px; min-height: 0; margin: 0; padding: 4px 8px 4px 12px !important; }
.public-map-share-hero__text { flex: 1 1 auto; min-width: 0; }
.public-map-share-page .public-map-share-hero h1 { margin: 0; font-size: 1.05rem; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.public-map-share-hero p { margin: 0; font-size: 0.78rem; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.public-map-share-hero__privacy { flex: 0 0 auto; }

.public-map-share-page .public-map-share-map { position: relative; box-sizing: border-box; height: calc(100dvh - var(--public-share-top)); min-height: 420px; }
.public-map-share-page .public-map-share-map--status { height: auto; min-height: 0; }
.public-map-share-map__status h2 { margin: 0; font-size: 1.1rem; }

.public-map-share-map__tools { position: absolute; z-index: 1001; top: 8px; left: 8px; display: flex; gap: 8px; }
.public-map-share-map__modes { display: flex; }
.public-map-share-map__tools button { box-sizing: border-box; min-height: 44px; min-width: 44px; padding: 0 14px; white-space: nowrap; box-shadow: 0 4px 14px rgb(0 0 0 / 18%); }
:global(html body .app-shell .public-map-share-page .public-map-share-map__tools .public-map-share-map__play) { border: 1px solid var(--line); background: var(--panel-bg) !important; color: var(--text) !important; -webkit-text-fill-color: var(--text) !important; font: inherit; font-weight: 800; cursor: pointer; }
:global(html body .app-shell .public-map-share-page .public-map-share-map__tools .public-map-share-map__play:disabled) { opacity: 0.6; cursor: default; }

/* 전체 화면이 아닐 때만: 지도 패널의 도구 줄을 지도 위에 얹는다. 도구 줄이 차지하는 띠는 지도 맞춤에서 빠진다. */
.public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen)) { display: block; position: relative; height: 100%; }
.public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__stage) { height: 100%; padding: 0; }
.public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__canvas) { height: 100% !important; min-height: 0 !important; }
.public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) > .travel-map__toolbar) { position: absolute !important; z-index: 1000; top: 8px; right: 8px; left: 8px; display: flex; justify-content: flex-end; box-sizing: border-box; width: auto !important; margin: 0; padding: 0 0 0 232px !important; border: 0 !important; background: transparent !important; box-shadow: none !important; backdrop-filter: none; pointer-events: none; }
.public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__preview:not(.travel-map__preview--sized)) { max-height: calc(100% - 144px); }

.public-map-share-summary { display: grid; gap: 16px; }
.public-map-share-summary h2 { margin: 0 0 8px; font-size: 1rem; }
.public-map-share-summary p { margin: 0 0 4px; overflow-wrap: anywhere; }
.public-map-share-summary ul { margin: 0; padding: 0; list-style: none; }
.public-map-share-summary__stats { display: flex; flex-wrap: wrap; gap: 8px; }
.public-map-share-summary__stats li { padding: 8px 10px; border: 1px solid var(--line); background: var(--surface-soft); font-weight: 800; }
.public-map-share-summary__days { display: grid; gap: 6px; }
.public-map-share-summary__days li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--line); overflow-wrap: anywhere; }

@media (max-width: 760px) {
  :global(body:has(.public-map-share-page) .app-shell) { padding-top: 0 !important; }
  :global(body:has(.public-map-share-page) .theme-switcher) { position: static !important; box-sizing: border-box; min-height: 0 !important; margin: 0 !important; padding: 2px 8px !important; justify-content: flex-end; }
  :global(body:has(.public-map-share-page) .theme-switcher__actions) { flex-wrap: nowrap !important; }
  :global(body:has(.public-map-share-page) .layout-mode-toggle) { padding: 0 !important; border: 0 !important; }
  :global(html body:has(.public-map-share-page) .app-shell .theme-switcher button) { box-sizing: border-box; height: 44px; min-height: 44px !important; min-width: 44px; }
  .public-map-share-page { --public-share-top: 120px; gap: 4px; padding: 4px 0; }
  /* 긴 여행 이름은 56px 안에서 두 줄까지 보여 준다. */
  .public-map-share-page .public-map-share-hero { padding: 1px 6px 1px 10px !important; }
  .public-map-share-page .public-map-share-hero h1 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; font-size: 0.92rem; line-height: 1.2; }
  .public-map-share-hero p { font-size: 0.72rem; }
  /* 사진 창: 버튼 44px, 떠 있는 금액 컨트롤이 앉을 아래쪽을 비운다. */
  :global(html body .app-shell .public-map-share-page .public-map-share-photo-modal) { align-items: start !important; padding: 10px 10px 68px !important; }
  :global(html body .app-shell.app-shell.app-shell .public-map-share-page .public-map-share-photo-modal .public-map-share-photo-modal__panel) { height: calc(100svh - 78px) !important; max-height: calc(100svh - 78px) !important; }
  :global(html body .app-shell .public-map-share-page .public-map-share-photo-modal .public-map-share-photo-modal__nav) { min-width: 44px; min-height: 44px; }
  .public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) > .travel-map__toolbar) { justify-content: flex-start; padding: 52px 0 0 !important; }
  .public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__toolbar-group--navigation) { display: flex !important; flex-wrap: wrap; gap: 4px; padding: 4px !important; }
  .public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__toolbar-group--navigation .travel-map__toolbar-label) { display: none; }
  .public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__toolbar-group--navigation .travel-map__toolbar-button) { box-sizing: border-box; width: auto !important; min-width: 44px !important; height: auto !important; min-height: 44px !important; padding: 0 10px !important; white-space: nowrap; }
  .public-map-share-map :deep(.travel-map:not(.travel-map--fullscreen) .travel-map__toolbar-group--navigation .travel-cluster-map__zoom) { min-width: 28px; text-align: center; }
  .public-map-share-map :deep(.travel-map-pin-popup .leaflet-popup-close-button) { display: grid; place-items: center; width: 44px; height: 44px; }
}
@media (max-width: 760px) {
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen .travel-map__toolbar-group--navigation .travel-map__toolbar-button) { padding: 4px 2px !important; }
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen > .travel-map__toolbar .travel-map__toolbar-group) { padding: 0 !important; }
}
/* 전체 화면 도구 줄도 휴대폰에서는 44px. 낮은 화면은 지도 높이를 위해 작은 크기를 그대로 쓴다. */
@media (max-width: 760px) and (min-height: 501px) {
  /* 출처 표기(지도 아래 한 줄)를 사진 미리보기가 덮지 않는다. */
  :global(html body .app-shell .public-map-share-page .public-map-share-map .travel-map .travel-map__preview) { bottom: 28px; }
  .public-map-share-map :deep(.travel-map__preview .travel-map-preview__header button) { box-sizing: border-box; min-width: 44px !important; min-height: 44px !important; }
  .public-map-share-map :deep(.travel-map__preview .travel-map-preview__header) { padding-right: 46px; }
  .public-map-share-map :deep(.travel-map .travel-map__preview .travel-map__preview-resize) { width: 44px !important; min-width: 44px !important; height: 44px !important; min-height: 44px !important; }
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen .travel-map__toolbar-group--navigation) { grid-template-columns: 44px 28px 44px minmax(0, 1.3fr) minmax(0, 1fr) 44px 44px; }
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen .travel-map__toolbar-group--navigation .travel-map__toolbar-button) { min-height: 44px; }
}
@media (max-width: 374px) and (min-height: 501px) {
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen .travel-map__toolbar-group--navigation) { grid-template-columns: 44px 44px minmax(0, 1.3fr) minmax(0, 1fr) 44px 44px; }
  :global(html body .app-shell .public-map-share-page .travel-map.travel-map--fullscreen .travel-cluster-map__zoom) { display: none; }
}
</style>
