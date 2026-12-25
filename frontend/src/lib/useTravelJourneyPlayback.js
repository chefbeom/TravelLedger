import { computed, nextTick, onScopeDispose, ref, toValue, watch } from 'vue'
import {
  buildTravelJourneyDays,
  buildTravelJourneyRoutePhotoDistances,
  buildTravelRoutePlaybackPath,
  findNextTravelJourneyDay,
  getTravelJourneyRouteDistanceAtElapsed,
  getTravelRoutePosition,
  matchesTravelJourneyDay,
  sortTravelJourneyPhotos,
} from './travelJourney.js'

/**
 * 일자별 여정 재생. 지도 화면마다 한 번 만든다.
 *
 * photos / markers / routes 는 화면이 이미 거른 목록(ref, computed, getter 또는 배열)이다.
 * id 는 문자열로만 비교하므로 `myTrips:12` 같은 합성 id 도 그대로 쓸 수 있다.
 * 사진 상세·선택 상태는 화면마다 달라서 콜백으로 받는다.
 */
export function useTravelJourneyPlayback({
  photos,
  markers = [],
  routes = [],
  active = true,
  // 카메라 요청을 적는 ref. 화면이 같은 ref 를 다른 용도로 쓰면 넘긴다.
  focusTarget: mapFocusTarget = ref(null),
  // 화면의 표시 모드 ref. 날짜를 고르면 'pin' 으로 바꾼다.
  displayMode = ref('pin'),
  isFullscreen = true,
  isBusy = false,
  // 지도 패널의 prepareJourneyLeg / cancelJourneyLeg.
  resolvePhotoLeg = async () => undefined,
  cancelPhotoLeg = () => {},
  // 날짜를 바꿀 때 화면의 선택을 지운다.
  resetSelection = () => {},
  // 재생을 시작하거나 다음 날로 넘어갈 때 열린 상세를 닫는다.
  clearPlaybackDetails = () => {},
  requestFit = () => {},
} = {}) {
  const selectedJourneyDayKey = ref('')
  const journeyPhotoIndex = ref(-1)
  const journeySpeedSeconds = ref(4)
  const isJourneyPlaying = ref(false)
  const journeyRouteFollowEnabled = ref(true)
  const journeyTransitionCountdown = ref(0)
  const journeyRouteDistanceMeters = ref(0)
  const journeyPlaybackElapsedMs = ref(0)
  const journeyRouteAutoZoomPending = ref(false)
  const journeyLegPreparing = ref(false)
  let journeyPlaybackTimer = null
  let journeyPlaybackSequence = 0
  let journeyRouteFollowTimer = null
  let journeyRouteFollowSequence = 0
  let journeyPlaybackStartedAt = 0
  let mapFocusSequence = 0

  const journeyDays = computed(() => buildTravelJourneyDays(
    toValue(photos),
    [...toValue(markers), ...toValue(routes)],
  ))
  const selectedJourneyDay = computed(() => journeyDays.value.find((day) => day.key === selectedJourneyDayKey.value) ?? null)
  const journeyPhotoPins = computed(() => selectedJourneyDay.value
    ? sortTravelJourneyPhotos(toValue(photos).filter((pin) => matchesTravelJourneyDay(pin, selectedJourneyDay.value)))
    : [])
  const journeyRoutes = computed(() => selectedJourneyDay.value
    ? toValue(routes).filter((route) => matchesTravelJourneyDay(route, selectedJourneyDay.value))
    : [])
  const journeyRoutePath = computed(() => buildTravelRoutePlaybackPath(
    journeyRoutes.value,
    journeyPhotoPins.value[0] ?? null,
  ))
  const journeyRoutePhotoDistances = computed(() => buildTravelJourneyRoutePhotoDistances(
    journeyRoutePath.value,
    journeyPhotoPins.value,
  ))
  const journeyRouteCount = computed(() => journeyRoutes.value
    .filter((route) => buildTravelRoutePlaybackPath(route).isPlayable).length)
  const journeyTransitionDay = computed(() => findNextTravelJourneyDay(journeyDays.value, selectedJourneyDayKey.value))
  const activeJourneyPhotoId = computed(() => journeyPhotoPins.value[journeyPhotoIndex.value]?.mediaId ?? null)
  const journeyRouteDistanceKm = computed(() => journeyRoutePath.value.totalDistanceKm ?? 0)
  const journeyPlaybackState = computed(() => (
    selectedJourneyDay.value && toValue(isFullscreen)
      ? {
          isPlaying: isJourneyPlaying.value,
          photoIndex: journeyPhotoIndex.value,
          photoCount: journeyPhotoPins.value.length,
          speedSeconds: journeySpeedSeconds.value,
          isBusy: toValue(isBusy),
          hasCompleted: !isJourneyPlaying.value && journeyPhotoIndex.value === journeyPhotoPins.value.length - 1,
        }
      : null
  ))

  function pauseJourneyPlayback() {
    if (journeyPlaybackTimer !== null) {
      clearTimeout(journeyPlaybackTimer)
      journeyPlaybackTimer = null
    }
    if (isJourneyPlaying.value && journeyPlaybackStartedAt) {
      journeyPlaybackElapsedMs.value += Math.max(0, performance.now() - journeyPlaybackStartedAt)
    }
    journeyPlaybackStartedAt = 0
    journeyLegPreparing.value = false
    cancelPhotoLeg()
    journeyPlaybackSequence += 1
    isJourneyPlaying.value = false
    journeyTransitionCountdown.value = 0
    pauseJourneyRoutePlayback()
  }

  function focusMapAtCoordinate(latitudeValue, longitudeValue, {
    keepZoom = false,
    autoZoom = false,
    zoom,
    duration = 0.8,
  } = {}) {
    const latitude = Number(latitudeValue)
    const longitude = Number(longitudeValue)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return
    }

    mapFocusSequence += 1
    const focusTarget = { requestId: mapFocusSequence, latitude, longitude, keepZoom, autoZoom, duration }
    if (zoom != null) {
      focusTarget.zoom = zoom
    }
    mapFocusTarget.value = focusTarget
  }

  function focusMapAtJourneyPhoto(photo, options = {}) {
    const rawLatitude = photo?.latitude ?? photo?.gpsLatitude
    const rawLongitude = photo?.longitude ?? photo?.gpsLongitude
    if (rawLatitude == null || rawLongitude == null) {
      return
    }

    focusMapAtCoordinate(rawLatitude, rawLongitude, { autoZoom: true, ...options })
  }

  // 사용자가 사진을 직접 고르면 재생 위치를 그 사진으로 옮긴다.
  function selectJourneyPhoto(mediaId) {
    const journeyIndex = journeyPhotoPins.value.findIndex((item) => String(item.mediaId) === String(mediaId))
    if (journeyIndex < 0) return
    journeyPhotoIndex.value = journeyIndex
    if (!isJourneyPlaying.value) {
      journeyPlaybackElapsedMs.value = journeyIndex * journeySpeedSeconds.value * 1000
    }
  }

  async function prepareJourneyPhotoLeg(sequence, { focusCurrent = true } = {}) {
    if (!isJourneyPlaying.value || sequence !== journeyPlaybackSequence) return

    pauseJourneyRoutePlayback()
    journeyLegPreparing.value = true
    journeyPlaybackStartedAt = 0
    const currentPin = journeyPhotoPins.value[journeyPhotoIndex.value]
    const nextPin = journeyPhotoPins.value[journeyPhotoIndex.value + 1]
    let currentPoint = currentPin
    if (!focusCurrent && journeyRouteFollowEnabled.value && journeyRoutePath.value.isPlayable) {
      const distance = getTravelJourneyRouteDistanceAtElapsed(
        journeyRoutePath.value,
        journeyRoutePhotoDistances.value,
        journeyPlaybackElapsedMs.value,
        journeySpeedSeconds.value * 1000,
      )
      currentPoint = getTravelRoutePosition(journeyRoutePath.value, distance) ?? currentPin
    }

    let result
    try {
      result = await resolvePhotoLeg(currentPoint, nextPin, { focusCurrent })
    } catch {
      if (sequence === journeyPlaybackSequence) focusMapAtJourneyPhoto(currentPin)
    }
    if (!isJourneyPlaying.value || sequence !== journeyPlaybackSequence || result?.cancelled) return

    journeyLegPreparing.value = false
    journeyRouteAutoZoomPending.value = false
    journeyPlaybackStartedAt = performance.now()
    scheduleJourneyRouteFollow(sequence)
    scheduleNextJourneyPhoto(sequence)
  }

  function scheduleNextJourneyPhoto(sequence) {
    if (!isJourneyPlaying.value || journeyLegPreparing.value || !journeyPlaybackStartedAt
      || sequence !== journeyPlaybackSequence) {
      return
    }

    if (journeyPlaybackTimer !== null) {
      clearTimeout(journeyPlaybackTimer)
    }
    const targetElapsedMs = (journeyPhotoIndex.value + 1) * journeySpeedSeconds.value * 1000
    const elapsedMs = journeyPlaybackElapsedMs.value + Math.max(0, performance.now() - journeyPlaybackStartedAt)
    const delayMs = Math.max(0, targetElapsedMs - elapsedMs)
    journeyPlaybackTimer = setTimeout(async () => {
      journeyPlaybackTimer = null
      if (!isJourneyPlaying.value || sequence !== journeyPlaybackSequence) {
        return
      }

      journeyPlaybackElapsedMs.value = Math.max(
        targetElapsedMs,
        journeyPlaybackElapsedMs.value + Math.max(0, performance.now() - journeyPlaybackStartedAt),
      )
      journeyPlaybackStartedAt = 0

      const nextIndex = journeyPhotoIndex.value + 1
      if (nextIndex >= journeyPhotoPins.value.length) {
        if (journeyTransitionDay.value) {
          scheduleJourneyDayTransition(sequence)
        } else {
          isJourneyPlaying.value = false
          journeyPlaybackStartedAt = 0
          journeyPlaybackSequence += 1
          pauseJourneyRoutePlayback()
        }
        return
      }

      journeyPhotoIndex.value = nextIndex
      await prepareJourneyPhotoLeg(sequence)
    }, delayMs)
  }

  function scheduleJourneyDayTransition(sequence) {
    const nextDay = journeyTransitionDay.value
    if (!nextDay) {
      isJourneyPlaying.value = false
      journeyPlaybackStartedAt = 0
      journeyPlaybackSequence += 1
      pauseJourneyRoutePlayback()
      return
    }

    journeyTransitionCountdown.value = 3
    const tick = async () => {
      journeyPlaybackTimer = null
      if (!isJourneyPlaying.value || sequence !== journeyPlaybackSequence) {
        return
      }
      if (journeyTransitionCountdown.value > 1) {
        journeyTransitionCountdown.value -= 1
        journeyPlaybackTimer = setTimeout(tick, 1000)
        return
      }

      journeyTransitionCountdown.value = 0
      selectedJourneyDayKey.value = nextDay.key
      journeyPhotoIndex.value = -1
      journeyPlaybackElapsedMs.value = 0
      journeyRouteDistanceMeters.value = 0
      journeyRouteAutoZoomPending.value = false
      displayMode.value = 'pin'
      clearPlaybackDetails()
      journeyPlaybackStartedAt = 0
      await nextTick()
      if (!isJourneyPlaying.value || sequence !== journeyPlaybackSequence) {
        return
      }

      if (!journeyPhotoPins.value[0]) {
        scheduleJourneyDayTransition(sequence)
        return
      }
      journeyPhotoIndex.value = 0
      await prepareJourneyPhotoLeg(sequence)
    }
    journeyPlaybackTimer = setTimeout(tick, 1000)
  }

  async function toggleJourneyPlayback() {
    if (isJourneyPlaying.value) {
      pauseJourneyPlayback()
      return
    }

    if (!selectedJourneyDay.value || !journeyPhotoPins.value.length) {
      return
    }

    const canResume = journeyPhotoIndex.value >= 0
      && journeyPhotoIndex.value < journeyPhotoPins.value.length - 1
    pauseJourneyRoutePlayback()
    clearPlaybackDetails()
    if (!canResume) {
      journeyPhotoIndex.value = 0
      journeyPlaybackElapsedMs.value = 0
    }

    isJourneyPlaying.value = true
    journeyPlaybackStartedAt = 0
    journeyPlaybackSequence += 1
    const sequence = journeyPlaybackSequence
    await prepareJourneyPhotoLeg(sequence, { focusCurrent: !canResume })
  }

  function setJourneyPlaybackSpeed(value) {
    const nextSpeed = Number(value)
    if (![1, 2, 3, 4, 5].includes(nextSpeed)) {
      return
    }
    const oldInterval = Math.max(1, journeySpeedSeconds.value * 1000)
    const nextInterval = nextSpeed * 1000
    const elapsed = journeyPlaybackElapsedMs.value + (isJourneyPlaying.value && journeyPlaybackStartedAt
      ? Math.max(0, performance.now() - journeyPlaybackStartedAt)
      : 0)
    if (journeyPhotoPins.value.length) {
      const completedIntervals = Math.floor(elapsed / oldInterval)
      const intervalProgress = (elapsed - (completedIntervals * oldInterval)) / oldInterval
      journeyPlaybackElapsedMs.value = (completedIntervals + intervalProgress) * nextInterval
    }
    if (isJourneyPlaying.value && journeyPlaybackStartedAt) {
      journeyPlaybackStartedAt = performance.now()
    }
    journeySpeedSeconds.value = nextSpeed
    if (isJourneyPlaying.value && !journeyTransitionCountdown.value && !journeyLegPreparing.value) {
      if (journeyPlaybackTimer !== null) clearTimeout(journeyPlaybackTimer)
      scheduleNextJourneyPhoto(journeyPlaybackSequence)
      pauseJourneyRoutePlayback()
      scheduleJourneyRouteFollow(journeyPlaybackSequence)
    }
  }

  function handleJourneyDayChange(dayKey) {
    const nextKey = String(dayKey ?? '')
    if (nextKey === selectedJourneyDayKey.value) {
      return
    }
    pauseJourneyPlayback()
    selectedJourneyDayKey.value = nextKey
    journeyPhotoIndex.value = -1
    journeyPlaybackElapsedMs.value = 0
    journeyRouteDistanceMeters.value = 0
    journeyRouteAutoZoomPending.value = false
    resetSelection()
    if (nextKey) {
      displayMode.value = 'pin'
    }
    requestFit()
  }

  // 데이터를 새로 읽을 때: 멈추고 날짜 선택까지 비운다.
  function resetJourneyPlayback() {
    pauseJourneyPlayback()
    selectedJourneyDayKey.value = ''
    journeyRouteDistanceMeters.value = 0
    journeyPlaybackElapsedMs.value = 0
    journeyPhotoIndex.value = -1
  }

  function pauseJourneyRoutePlayback() {
    if (journeyRouteFollowTimer !== null) {
      clearTimeout(journeyRouteFollowTimer)
      journeyRouteFollowTimer = null
    }
    journeyRouteFollowSequence += 1
  }

  function scheduleJourneyRouteFollow(sequence, routeSequence = journeyRouteFollowSequence) {
    const path = journeyRoutePath.value
    if (!isJourneyPlaying.value || journeyLegPreparing.value || !journeyPlaybackStartedAt
      || !journeyRouteFollowEnabled.value
      || sequence !== journeyPlaybackSequence || routeSequence !== journeyRouteFollowSequence || !path.isPlayable) {
      return
    }

    const intervalMs = journeySpeedSeconds.value * 1000
    const elapsedMs = journeyPlaybackElapsedMs.value + Math.max(0, performance.now() - journeyPlaybackStartedAt)
    const totalDurationMs = Math.max(intervalMs, journeyPhotoPins.value.length * intervalMs)
    const nextDistance = getTravelJourneyRouteDistanceAtElapsed(
      path,
      journeyRoutePhotoDistances.value,
      elapsedMs,
      intervalMs,
    )
    journeyRouteDistanceMeters.value = nextDistance
    const position = getTravelRoutePosition(path, nextDistance)
    if (position) {
      const shouldResolveZoom = journeyRouteAutoZoomPending.value
      focusMapAtCoordinate(position.latitude, position.longitude, {
        keepZoom: !shouldResolveZoom,
        autoZoom: shouldResolveZoom,
        duration: shouldResolveZoom ? 0.45 : 0.14,
      })
      journeyRouteAutoZoomPending.value = false
    }

    if (elapsedMs >= totalDurationMs || !isJourneyPlaying.value) {
      journeyRouteFollowTimer = null
      return
    }

    journeyRouteFollowTimer = setTimeout(() => {
      journeyRouteFollowTimer = null
      scheduleJourneyRouteFollow(sequence, routeSequence)
    }, 140)
  }

  function setJourneyRouteFollowEnabled(value) {
    const shouldFollow = Boolean(value)
    if (shouldFollow === journeyRouteFollowEnabled.value) {
      return
    }
    pauseJourneyRoutePlayback()
    journeyRouteFollowEnabled.value = shouldFollow
    if (journeyLegPreparing.value) return
    if (isJourneyPlaying.value && shouldFollow) {
      const elapsed = journeyPlaybackElapsedMs.value + (journeyPlaybackStartedAt
        ? Math.max(0, performance.now() - journeyPlaybackStartedAt) : 0)
      const distance = getTravelJourneyRouteDistanceAtElapsed(
        journeyRoutePath.value,
        journeyRoutePhotoDistances.value,
        elapsed,
        journeySpeedSeconds.value * 1000,
      )
      const position = getTravelRoutePosition(journeyRoutePath.value, distance)
      if (position) {
        focusMapAtCoordinate(position.latitude, position.longitude, { keepZoom: true, duration: 0.5 })
      }
      scheduleJourneyRouteFollow(journeyPlaybackSequence)
    } else if (!shouldFollow) {
      journeyRouteAutoZoomPending.value = false
      const activePin = journeyPhotoPins.value[journeyPhotoIndex.value]
      if (activePin) {
        focusMapAtJourneyPhoto(activePin, { autoZoom: true, duration: 0.5 })
      }
    }
  }

  watch(journeyDays, (days) => {
    if (selectedJourneyDayKey.value && !days.some((day) => day.key === selectedJourneyDayKey.value)) {
      handleJourneyDayChange('')
    }
  })

  watch(journeyRoutePath, (path) => {
    if (!path.isPlayable) {
      pauseJourneyRoutePlayback()
      journeyRouteDistanceMeters.value = 0
    }
  }, { immediate: true })

  // 화면이 가려지면 보이지 않는 지도를 계속 움직이지 않는다.
  watch(() => toValue(active), (value) => {
    if (!value && isJourneyPlaying.value) pauseJourneyPlayback()
  })

  onScopeDispose(pauseJourneyPlayback)

  return {
    selectedJourneyDayKey,
    journeyPhotoIndex,
    journeySpeedSeconds,
    isJourneyPlaying,
    journeyRouteFollowEnabled,
    journeyTransitionCountdown,
    journeyRouteDistanceMeters,
    journeyPlaybackElapsedMs,
    journeyRouteAutoZoomPending,
    journeyLegPreparing,
    mapFocusTarget,
    journeyDays,
    selectedJourneyDay,
    journeyPhotoPins,
    journeyRoutes,
    journeyRoutePath,
    journeyRoutePhotoDistances,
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
    focusMapAtCoordinate,
    focusMapAtJourneyPhoto,
  }
}
