<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { photoMapCoordinates, photoMapLocationLabel, photoMapPoint } from '../lib/photoMapLocation'
import { notifyOverlayLayout } from '../lib/overlayLayout'

const props = defineProps({
  latitude: {
    type: [Number, String],
    default: null,
  },
  longitude: {
    type: [Number, String],
    default: null,
  },
  title: {
    type: String,
    default: '사진 위치',
  },
  interactive: {
    type: Boolean,
    default: false,
  },
})

const mapElement = ref(null)
let mapInstance = null
let locationLayer = null

const point = computed(() => photoMapPoint(props.latitude, props.longitude))

function createLocationTooltip() {
  const container = document.createElement('div')
  const heading = document.createElement('div')
  heading.className = 'travel-mini-location-map__tooltip-heading'
  heading.textContent = '사진 위치'
  const location = document.createElement('div')
  location.className = 'travel-mini-location-map__tooltip-location'
  location.textContent = photoMapLocationLabel(props.title) || '위치명 정보 없음'
  const coordinates = document.createElement('div')
  coordinates.className = 'travel-mini-location-map__tooltip-coordinates'
  coordinates.textContent = photoMapCoordinates(point.value)
  container.append(heading, location, coordinates)
  return container
}

function destroyMap() {
  if (mapInstance) {
    mapInstance.remove()
    mapInstance = null
    locationLayer = null
    notifyOverlayLayout()
  }
}

async function renderMap() {
  await nextTick()
  if (!point.value || !mapElement.value) {
    destroyMap()
    return
  }

  if (!mapInstance) {
    mapInstance = L.map(mapElement.value, {
      attributionControl: true,
      zoomControl: props.interactive,
      dragging: props.interactive,
      scrollWheelZoom: false,
      doubleClickZoom: props.interactive,
      boxZoom: props.interactive,
      keyboard: props.interactive,
      tap: props.interactive,
      touchZoom: props.interactive,
    }).setView(point.value, 15)
    mapInstance.attributionControl.setPrefix(false)
    // A link inside a button or link would nest two interactive elements.
    const credit = mapElement.value.closest('button, a')
      ? 'OpenStreetMap'
      : '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      detectRetina: true,
      updateWhenIdle: true,
      keepBuffer: 2,
      attribution: `&copy; ${credit} contributors`,
    }).addTo(mapInstance)
    notifyOverlayLayout()
  } else {
    mapInstance.setView(point.value, 15, { animate: true, duration: 0.25 })
  }

  if (locationLayer) {
    locationLayer.remove()
  }

  locationLayer = L.circleMarker(point.value, {
    radius: 8,
    color: '#ffffff',
    weight: 3,
    fillColor: '#3182F6',
    fillOpacity: 0.95,
  }).addTo(mapInstance)

  locationLayer.bindTooltip(createLocationTooltip(), {
    permanent: false,
    direction: 'top',
    opacity: 1,
    className: 'travel-mini-location-map__tooltip',
  })

  const markerElement = locationLayer.getElement()
  if (markerElement) {
    markerElement.setAttribute('tabindex', '0')
    markerElement.setAttribute('role', 'img')
    markerElement.setAttribute('aria-label', `사진 위치: ${photoMapLocationLabel(props.title) || '위치명 정보 없음'}, ${photoMapCoordinates(point.value)}`)
    const marker = locationLayer
    L.DomEvent.on(markerElement, 'focus', () => marker.openTooltip())
    L.DomEvent.on(markerElement, 'blur', () => marker.closeTooltip())
  }

  requestAnimationFrame(() => mapInstance?.invalidateSize(false))
}

onMounted(renderMap)
onBeforeUnmount(destroyMap)

watch(
  () => [props.latitude, props.longitude],
  renderMap,
)

watch(() => props.title, () => {
  if (locationLayer && point.value) {
    locationLayer.setTooltipContent(createLocationTooltip())
    locationLayer.getElement()?.setAttribute('aria-label', `사진 위치: ${photoMapLocationLabel(props.title) || '위치명 정보 없음'}, ${photoMapCoordinates(point.value)}`)
  }
})

watch(
  () => props.interactive,
  () => {
    destroyMap()
    renderMap()
  },
)
</script>

<template>
  <div v-if="point" ref="mapElement" class="travel-mini-location-map" />
  <div v-else class="travel-mini-location-map travel-mini-location-map--empty">
    위치 정보 없음
  </div>
</template>
