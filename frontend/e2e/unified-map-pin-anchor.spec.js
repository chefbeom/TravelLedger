import { test, expect } from '@playwright/test'

const photos = [1, 2].map(id => ({
  id, mediaId: id, clusterId: id * 10, recordId: id, planId: 1,
  latitude: 37.55, longitude: 126.97 + (id - 1) * 0.002,
  title: `사진 ${id}`, placeName: `장소 ${id}`, memoryDate: `2026-01-0${id}`,
  photoUrl: `/photo-${id}.png`, mediaType: 'PHOTO', recordType: 'MEMORY',
}))
const clusters = photos.map(photo => ({ ...photo, id: photo.clusterId, representativeMediaId: photo.id, representativePhotoUrl: photo.photoUrl, photoCount: 1 }))

async function mount(page, mode) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: {} }))
  await page.goto('/')
  await page.evaluate(async ({ photos, clusters, mode }) => {
    const { createApp, h, reactive } = await import('/node_modules/.vite/deps/vue.js')
    const url = '/src/components/TravelMyMapClusterPanel.vue'
    const source = await (await fetch(url)).text()
    const { default: L } = await import(source.match(/"(\/node_modules\/\.vite\/deps\/leaflet\.js[^"\s]*)"/)[1])
    L.Map.addInitHook(function () { window.anchorMap = this })
    const { default: Panel } = await import(url)
    document.querySelector('#app').style.display = 'none'
    const host = document.createElement('div')
    host.className = 'app-shell'
    document.body.appendChild(host)
    const state = reactive({ active: true, workspaceLayout: true, includeRecordMarkers: true, preserveUserView: true, photoPins: photos, photoClusters: clusters, displayMode: mode, selectedClusterId: null, selectedPhotoId: null })
    window.anchorState = state
    window.anchorEvents = []
    createApp({ render: () => h(Panel, { ...state,
      onSelectCluster: item => { window.anchorEvents.push(item.id); state.selectedClusterId = item.id },
      onSelectPhotoPin: item => { window.anchorEvents.push(item.mediaId); state.selectedPhotoId = item.mediaId },
      onClearSelection: () => { state.selectedClusterId = null; state.selectedPhotoId = null },
    }) }).mount(host)
    window.anchorMap.setView([37.55, 126.971], 13, { animate: false })
  }, { photos, clusters, mode })
}

test('빠른 A→B 선택과 닫기 이후 이전 예약이 미리보기를 되살리지 않는다', async ({ page }) => {
  await mount(page, 'cluster')
  await page.evaluate(() => window.anchorMap.setView([37.55, 126.971], 17, { animate: false }))
  const markers = page.locator('.leaflet-marker-pane .leaflet-marker-icon')
  await expect(markers).toHaveCount(2)
  await page.evaluate(() => {
    const pins = [...document.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon')]
    pins[0].click()
    pins[1].click()
  })
  const popup = page.locator('.travel-map-pin-popup')
  await expect(popup.locator('strong')).toHaveText('사진 2')
  await expect.poll(() => page.evaluate(() => window.anchorEvents)).toEqual([10, 20])
  await expect(page.locator('.leaflet-marker-icon .is-active')).toHaveCount(1)
  await page.locator('.travel-map-pin-popup .leaflet-popup-close-button').click()
  await page.waitForTimeout(500)
  await expect(popup).toHaveCount(0)
})

test('같은 Home의 선택 컨트롤은 미리보기를 닫지 않고 다른 Home은 닫는다', async ({ page }) => {
  await mount(page, 'cluster')
  await page.evaluate(() => {
    const host = document.querySelector('.app-shell:has(.travel-map)')
    const home = document.createElement('section')
    home.className = 'record-map-home'
    host.before(home)
    home.append(host)
    home.insertAdjacentHTML('afterbegin', '<div data-map-selection-controls><button id="own-control">상세</button></div>')
    document.body.insertAdjacentHTML('beforeend', '<section class="record-map-home"><div data-map-selection-controls><button id="other-control">다른 지도</button></div></section>')
  })
  await page.locator('.leaflet-marker-pane .leaflet-marker-icon').click()
  const popup = page.locator('.travel-map-pin-popup')
  await expect(popup).toBeVisible()
  await page.locator('#own-control').click()
  await expect(popup).toBeVisible()
  await page.locator('#other-control').click()
  await expect(popup).toHaveCount(0)
})

for (const mode of ['cluster', 'pin']) {
  test(`${mode}: 클릭 마커 좌표와 아이콘 오프셋에 팝업이 붙고 재구성 시 임의 이동하지 않는다`, async ({ page }) => {
    await mount(page, mode)
    const marker = page.locator('.leaflet-marker-pane .leaflet-marker-icon')
    await expect(marker).toHaveCount(1)
    // Capture Leaflet's actual anchor, not the representative photo's position.
    const before = await page.evaluate(() => {
      let marker
      window.anchorMap.eachLayer(layer => layer.eachLayer?.(child => { if (child.getLatLng && child.options.icon) marker = child }))
      return { lat: marker.getLatLng().lat, lng: marker.getLatLng().lng, offset: marker.options.icon.options.popupAnchor[1] }
    })
    expect(before.offset).toBe(mode === 'cluster' ? -28 : -46)
    expect(before.lng).not.toBeCloseTo(photos[0].longitude, 5)
    await marker.click()
    const popup = page.locator('.travel-map-pin-popup')
    await expect(popup).toBeVisible()
    await expect(popup.locator('strong')).toHaveText('사진 1')
    await expect.poll(() => page.evaluate(() => window.anchorEvents[0])).toBe(10)
    await expect.poll(() => page.evaluate(({ lat, lng, offset }) => {
      const map = window.anchorMap, popup = map._popup, point = map.latLngToContainerPoint([lat, lng])
      const mapBox = map.getContainer().getBoundingClientRect(), box = popup.getElement().getBoundingClientRect()
      const markerBox = document.querySelector('.leaflet-marker-pane .leaflet-marker-icon').getBoundingClientRect()
      const iconAnchor = offset === -28 ? [30, 30] : [22, 50]
      const margin = parseFloat(getComputedStyle(popup.getElement()).marginBottom) || 0
      return Math.max(Math.abs(popup.getLatLng().lat - lat) * 1e6, Math.abs(popup.getLatLng().lng - lng) * 1e6,
        Math.abs(markerBox.left + iconAnchor[0] - mapBox.left - point.x),
        Math.abs(markerBox.top + iconAnchor[1] - mapBox.top - point.y),
        Math.abs(box.left + box.width / 2 - mapBox.left - point.x),
        Math.abs(box.bottom + margin - mapBox.top - point.y - offset))
    }, before)).toBeLessThan(2)
    // The same cell can contain a different set of records after a response.
    await page.evaluate(() => { window.anchorState.photoPins = window.anchorState.photoPins.slice(0, 1); window.anchorState.photoClusters = window.anchorState.photoClusters.slice(0, 1) })
    await expect(popup).toHaveCount(0)
    await page.evaluate(() => window.anchorMap.panBy([60, 0], { animate: false }))
    await page.waitForTimeout(300)
    await expect(popup).toHaveCount(0)
  })
}
