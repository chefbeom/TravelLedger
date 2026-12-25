import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { useTravelJourneyPlayback } from '../../src/lib/useTravelJourneyPlayback.js'

// 홈 지도처럼 합성 id 를 쓴다. 원래 id 는 옆에 따로 있다.
function photo(id, date, time, latitude = 37.5 + id * 0.001) {
  return {
    mediaId: `myTrips:${id}`,
    sourceMediaId: id,
    planId: 'myTrips:7',
    planName: '제주',
    memoryDate: date,
    memoryTime: time,
    latitude,
    longitude: 127,
    photoUrl: `/photo-${id}.png`,
  }
}

const twoDays = () => [
  photo(2, '2026-05-01', '11:00'),
  photo(1, '2026-05-01', '10:00'),
  photo(3, '2026-05-02', '09:00'),
]

const route = {
  id: 'myTrips:route-1',
  planId: 'myTrips:7',
  planName: '제주',
  routeDate: '2026-05-01',
  points: [{ latitude: 37.501, longitude: 127 }, { latitude: 37.502, longitude: 127 }],
}

// setTimeout 과 performance.now 를 같은 가짜 시계로 움직인다.
function fakeClock(t) {
  let now = 1000
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(performance, 'now', () => now)
  return async (milliseconds) => {
    for (let passed = 0; passed < milliseconds; passed += 20) {
      now += 20
      t.mock.timers.tick(20)
      for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
    }
  }
}

function create(t, options = {}) {
  const calls = { legs: [], cancels: 0, resets: 0, clears: 0, fits: 0 }
  const scope = effectScope()
  const displayMode = ref('cluster')
  const playback = scope.run(() => useTravelJourneyPlayback({
    photos: ref(twoDays()),
    displayMode,
    resolvePhotoLeg: async (current, next, legOptions) => {
      calls.legs.push({ current: current?.mediaId, next: next?.mediaId, ...legOptions })
    },
    cancelPhotoLeg: () => { calls.cancels += 1 },
    resetSelection: () => { calls.resets += 1 },
    clearPlaybackDetails: () => { calls.clears += 1 },
    requestFit: () => { calls.fits += 1 },
    ...options,
  }))
  t.after(() => scope.stop())
  return { playback, calls, scope, displayMode }
}

test('builds days per trip and orders the chosen day by time, keeping composite ids', (t) => {
  const { playback, calls, displayMode } = create(t)
  assert.deepEqual(playback.journeyDays.value.map((day) => day.date), ['2026-05-01', '2026-05-02'])
  assert.equal(playback.journeyPlaybackState.value, null)
  assert.deepEqual(playback.journeyPhotoPins.value, [])

  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)

  assert.deepEqual(playback.journeyPhotoPins.value.map((pin) => pin.mediaId), ['myTrips:1', 'myTrips:2'])
  assert.equal(displayMode.value, 'pin')
  assert.equal(calls.resets, 1)
  assert.equal(calls.fits, 1)
  assert.equal(playback.journeyTransitionDay.value.date, '2026-05-02')

  // 같은 날짜를 다시 고르면 아무것도 하지 않는다.
  playback.handleJourneyDayChange(playback.selectedJourneyDayKey.value)
  assert.equal(calls.fits, 1)
})

test('accepts getters and plain arrays for the host lists', (t) => {
  const { playback } = create(t, { photos: () => twoDays(), routes: [route] })
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  assert.equal(playback.journeyRouteCount.value, 1)
  assert.ok(playback.journeyRouteDistanceKm.value > 0)
})

test('plays through a day, counts down and continues with the next day', async (t) => {
  const advance = fakeClock(t)
  const { playback, calls } = create(t)
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  playback.setJourneyPlaybackSpeed(1)

  await playback.toggleJourneyPlayback()
  assert.equal(playback.isJourneyPlaying.value, true)
  assert.equal(playback.activeJourneyPhotoId.value, 'myTrips:1')
  assert.equal(calls.clears, 1)
  assert.deepEqual(calls.legs[0], { current: 'myTrips:1', next: 'myTrips:2', focusCurrent: true })

  await advance(1000)
  assert.equal(playback.activeJourneyPhotoId.value, 'myTrips:2')

  await advance(1000)
  assert.equal(playback.journeyTransitionCountdown.value, 3)
  await advance(2000)
  assert.equal(playback.journeyTransitionCountdown.value, 1)
  await advance(1000)
  assert.equal(playback.journeyTransitionCountdown.value, 0)
  assert.equal(playback.selectedJourneyDay.value.date, '2026-05-02')
  assert.equal(playback.activeJourneyPhotoId.value, 'myTrips:3')

  await advance(1000)
  assert.equal(playback.isJourneyPlaying.value, false)
  assert.equal(playback.journeyPlaybackState.value.hasCompleted, true)
})

test('pause keeps the elapsed time and resume only waits for the rest', async (t) => {
  const advance = fakeClock(t)
  const { playback, calls } = create(t)
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  await playback.toggleJourneyPlayback()

  await advance(3000)
  await playback.toggleJourneyPlayback()
  assert.equal(playback.isJourneyPlaying.value, false)
  assert.equal(playback.journeyPlaybackElapsedMs.value, 3000)

  await advance(10000)
  assert.equal(playback.journeyPhotoIndex.value, 0)

  await playback.toggleJourneyPlayback()
  assert.equal(calls.legs.at(-1).focusCurrent, false)
  await advance(980)
  assert.equal(playback.journeyPhotoIndex.value, 0)
  await advance(20)
  assert.equal(playback.journeyPhotoIndex.value, 1)
})

test('a speed change keeps the progress of the current photo', async (t) => {
  const advance = fakeClock(t)
  const { playback } = create(t)
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  await playback.toggleJourneyPlayback()
  await advance(2000)

  playback.setJourneyPlaybackSpeed(2)
  playback.setJourneyPlaybackSpeed(9)
  assert.equal(playback.journeySpeedSeconds.value, 2)
  await advance(980)
  assert.equal(playback.journeyPhotoIndex.value, 0)
  await advance(20)
  assert.equal(playback.journeyPhotoIndex.value, 1)
})

test('follows the route with the camera only while route following is on', async (t) => {
  const advance = fakeClock(t)
  const focusTarget = ref(null)
  const { playback } = create(t, { routes: [route], focusTarget })
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  await playback.toggleJourneyPlayback()
  assert.equal(playback.mapFocusTarget, focusTarget)
  const first = focusTarget.value.requestId
  await advance(280)
  assert.ok(focusTarget.value.requestId > first)

  playback.setJourneyRouteFollowEnabled(false)
  const stopped = focusTarget.value.requestId
  await advance(280)
  assert.equal(focusTarget.value.requestId, stopped)
})

test('choosing a photo moves the playback position', (t) => {
  const { playback } = create(t)
  playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
  playback.selectJourneyPhoto('myTrips:2')
  assert.equal(playback.journeyPhotoIndex.value, 1)
  assert.equal(playback.journeyPlaybackElapsedMs.value, 4000)
  playback.selectJourneyPhoto('myTrips:404')
  assert.equal(playback.journeyPhotoIndex.value, 1)
})

test('reset, inactive host and scope disposal stop the timers', async (t) => {
  const advance = fakeClock(t)
  const active = ref(true)
  const { playback, calls, scope } = create(t, { active })
  const start = async () => {
    playback.handleJourneyDayChange(playback.journeyDays.value[0].key)
    await playback.toggleJourneyPlayback()
    assert.equal(playback.isJourneyPlaying.value, true)
  }

  await start()
  playback.resetJourneyPlayback()
  assert.equal(playback.isJourneyPlaying.value, false)
  assert.equal(playback.selectedJourneyDayKey.value, '')
  assert.equal(playback.journeyPhotoIndex.value, -1)

  await start()
  active.value = false
  await nextTick()
  assert.equal(playback.isJourneyPlaying.value, false)

  active.value = true
  await nextTick()
  await playback.toggleJourneyPlayback()
  const cancels = calls.cancels
  scope.stop()
  assert.equal(playback.isJourneyPlaying.value, false)
  assert.equal(calls.cancels, cancels + 1)
  await advance(8000)
  assert.equal(playback.journeyPhotoIndex.value, 0)
})

test('clears a chosen day that the host filtered away', async (t) => {
  const photos = ref(twoDays())
  const { playback, calls } = create(t, { photos })
  playback.handleJourneyDayChange(playback.journeyDays.value[1].key)
  photos.value = photos.value.filter((pin) => pin.memoryDate === '2026-05-01')
  await nextTick()
  assert.equal(playback.selectedJourneyDayKey.value, '')
  assert.equal(calls.resets, 2)
})
