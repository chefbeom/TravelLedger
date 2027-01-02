<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import yunaSpriteUrl from '../assets/pets/yuna-spritesheet.webp'
import yunaWalkRightStripUrl from '../assets/pets/yuna-walk-right-strip.png'
import momoImageUrl from '../assets/pets/momo-cat.webp'
import bomiImageUrl from '../assets/pets/bomi-dog.webp'
import { clampPetPosition, nextPetWalk, petPopoverStyle, petViewportBounds, resolvePetPosition } from '../lib/petViewport'
import { OVERLAY_LAYOUT_EVENT } from '../lib/overlayLayout'

const PET_STORAGE_KEY = 'calen-pet-companion:v1'
const PET_SIZES = [100, 150, 200, 250, 300]
const YUNA_WALK_FRAME_RATE = 12
const PET_DIALOGUES = {
  yuna: {
    lines: ['오늘은 어떤 기록을 살펴볼까요?', '잠깐 창밖을 보고 있었어요.', '천천히 해도 괜찮아요.', '잘하고 있어요. 조금만 더 해볼까요?', '필요한 기록은 제가 함께 살펴볼게요.', '오늘의 가계부도 깔끔하게 정리해 봐요.', '휴식도 계획의 일부예요.', '다음 일정이 궁금하면 눌러 주세요.', '작은 기록이 모여 큰 도움이 돼요.', '집중하고 계시네요. 멋져요.', '제가 옆에서 조용히 지켜볼게요.', '한 번 더 확인하면 더 정확해져요.', '기록을 확인하면 흐름이 더 잘 보여요.', '무리하지 말고 천천히 이어가요.', '오늘도 좋은 하루가 될 거예요.'],
    pickup: '앗, 조심히 들어 주세요.',
    drop: '고마워요. 여기서 지켜볼게요.',
    interact: '무슨 일이에요? 제가 도와드릴게요.',
    error: '문제가 생겼어요. 내용을 같이 확인해 볼까요?',
    navigation: {
      menu: '메뉴로 이동했어요. 원하는 기능을 골라 볼까요?',
      household: '가계부를 열었어요. 오늘 기록을 차분히 살펴봐요.',
      travel: '여행 기록으로 갈게요. 추억을 함께 찾아봐요.',
      drive: '드라이브예요. 파일을 깔끔하게 정리해 봐요.',
      admin: '관리자 화면이에요. 중요한 설정은 한 번 더 확인해요.',
      pet: '펫 관리예요. 저와 친구들의 설정을 바꿀 수 있어요.',
    },
  },
  momo: {
    lines: ['야옹, 오늘은 무엇을 정리할까요?', '햇볕 좋은 자리를 찾았어요.', '기록이 늘어나는 건 좋은 일이에요.', '야옹, 오늘 기록을 함께 볼게요.', '잠깐 스트레칭할 시간이에요.', '궁금한 항목이 있으면 눌러 봐요.', '제가 옆에서 조용히 기다릴게요.', '오늘도 차분하게 해내고 있어요.', '작은 변화도 놓치지 않을게요.', '야옹, 잠깐 쉬어가도 괜찮아요.', '새로운 기록 냄새가 나요.', '기록을 확인하면 마음이 편해져요.', '제 꼬리가 살랑살랑 기분 좋아요.', '다음 할 일을 같이 살펴봐요.', '필요하면 저를 불러 주세요.'],
    pickup: '야옹! 살살 들어 주세요.',
    drop: '야옹, 포근하게 내려놔 줘서 고마워요.',
    interact: '야옹, 쓰다듬어 줘서 기분이 좋아요.',
    error: '야옹, 문제가 생겼어요. 확인이 필요해요.',
    navigation: {
      menu: '야옹, 메뉴 냄새가 나요. 무엇을 골라 볼까요?',
      household: '야옹, 가계부 기록을 함께 살펴봐요.',
      travel: '여행으로 가요. 새로운 풍경이 기다리고 있어요.',
      drive: '드라이브예요. 파일을 차분히 정리해요.',
      admin: '관리자 화면이에요. 중요한 건 꼼꼼히 봐야 해요.',
      pet: '야옹, 펫 관리에서 제 설정도 바꿀 수 있어요.',
    },
  },
  bomi: {
    lines: ['멍멍, 오늘도 함께해요!', '꼬리를 흔들며 기다리고 있었어요.', '기록을 잘 살펴보고 있어요.', '새 기록도 함께 살펴볼게요.', '멍멍, 잠깐 쉬어도 좋아요.', '오늘 일정도 순조롭게 진행 중이에요.', '제가 옆에서 응원할게요!', '작은 지출도 잘 확인해 봐요.', '다음 할 일을 알려 주세요.', '멍멍, 좋은 냄새가 나는 하루예요.', '천천히 해도 끝까지 같이 갈게요.', '기록이 깔끔하면 기분이 좋아요.', '필요하면 제 이름을 불러 주세요.', '오늘도 정말 잘하고 있어요.', '오늘 기록도 꼼꼼히 지켜볼게요.'],
    pickup: '멍멍! 살살 들어 주세요, 주인님.',
    drop: '멍멍, 살살 내려놔줘요! 주인님.',
    interact: '멍멍! 쓰다듬어 줘서 신나요.',
    error: '멍멍, 문제가 생겼어요. 같이 확인해요.',
    navigation: {
      menu: '멍멍, 메뉴로 왔어요! 무엇을 해볼까요?',
      household: '멍멍, 가계부로 왔어요. 기록을 같이 확인해요!',
      travel: '여행으로 출발해요! 추억을 찾아볼까요?',
      drive: '드라이브예요! 파일 정리도 제가 응원할게요.',
      admin: '관리자 화면이에요. 중요한 설정은 조심조심!',
      pet: '멍멍, 펫 관리예요! 제 설정도 확인해 주세요.',
    },
  },
}

const props = defineProps({
  errorMessage: {
    type: String,
    default: '',
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
})


const PETS = [
  {
    id: 'yuna',
    name: '유나',
    kind: 'sprite',
    asset: yunaSpriteUrl,
    walkAsset: yunaWalkRightStripUrl,
    description: '관리자만 누릴 수 있는 도우미 입니다.',
    greeting: '오늘 기록도 함께 살펴봐요.',
    petLine: '좋아요. 잠깐 쉬었다가 다시 이어가요.',
  },
  {
    id: 'momo',
    name: '모모',
    kind: 'image',
    asset: momoImageUrl,
    description: '기록을 함께 살펴보는 고양이 펫입니다.',
    greeting: '오늘도 차분히 함께해요.',
    petLine: '쓰다듬어 주셔서 기분이 좋아요.',
  },
  {
    id: 'bomi',
    name: '보미',
    kind: 'image',
    asset: bomiImageUrl,
    description: '기록을 함께 살펴보는 강아지 펫입니다.',
    greeting: '오늘 기록도 꼼꼼히 살펴볼게요.',
    petLine: '좋아요. 다음 기록도 함께 살펴볼게요.',
  },
]

function isPetAvailable(petId) {
  return String(petId || '') !== 'yuna' || Boolean(props.isAdmin)
}

function fallbackPetId() {
  return PETS.find((pet) => isPetAvailable(pet.id))?.id || 'momo'
}

// Room to leave at the bottom for map attribution and collapsed panels that reach the last 160px.
function readBottomInset(viewportBottom) {
  let inset = 0
  for (const element of document.querySelectorAll('[data-pet-keepout], .leaflet-control-attribution')) {
    if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') continue
    const rect = element.getBoundingClientRect()
    if (rect.top >= viewportBottom || rect.bottom <= viewportBottom - 160) continue
    inset = Math.max(inset, viewportBottom - rect.top + 4)
  }
  return Math.min(inset, 200)
}

function readViewport() {
  const visual = window.visualViewport
  const top = visual?.offsetTop ?? 0
  const nav = document.querySelector('.main-shell--standalone > .topbar')?.getBoundingClientRect()
  const height = visual?.height || window.innerHeight
  return {
    left: visual?.offsetLeft ?? 0,
    top,
    width: visual?.width || document.documentElement.clientWidth || window.innerWidth,
    height,
    topInset: nav ? Math.max(0, nav.bottom - top) : 0,
    bottomInset: readBottomInset(top + height),
  }
}

function createDefaultSettings() {
  return {
    enabled: true,
    selectedPetId: 'momo',
    size: 100,
    autoWalk: false,
    showSpeech: true,
    announceAloud: false,
    // On phones the ledger keeps the pet in the top bar until the user takes it out.
    ledgerExpanded: false,
    position: {
      x: null,
      y: null,
    },
  }
}

function loadSettings() {
  if (typeof window === 'undefined') {
    return createDefaultSettings()
  }

  try {
    const stored = JSON.parse(window.localStorage.getItem(PET_STORAGE_KEY) || '{}')
    const defaults = createDefaultSettings()
    return {
      ...defaults,
      ...stored,
      selectedPetId: PETS.some((pet) => pet.id === stored?.selectedPetId) && isPetAvailable(stored?.selectedPetId)
        ? stored.selectedPetId
        : defaults.selectedPetId,
      size: PET_SIZES.includes(Number(stored?.size)) ? Number(stored.size) : defaults.size,
      position: {
        ...defaults.position,
        ...(stored?.position && typeof stored.position === 'object' ? stored.position : {}),
      },
    }
  } catch {
    return createDefaultSettings()
  }
}

const settings = reactive(loadSettings())
const isQuickOpen = ref(false)
const isManagerOpen = ref(false)
const reaction = ref('idle')
const petFacing = ref('right')
const yunaWalkFrame = ref(0)
const speechText = ref('')
const speechVisible = ref(false)
const petElement = ref(null)
const viewport = ref(readViewport())
const dragState = reactive({
  pointerId: null,
  startX: 0,
  startY: 0,
  originX: 0,
  originY: 0,
  moved: false,
})

let reactionTimer = null
let speechTimer = null
let walkTimer = null
let idleTalkTimer = null
let yunaWalkFrameTimer = null
let viewportFrame = 0
let ignoreClickUntil = 0

const availablePets = computed(() => PETS.filter((pet) => isPetAvailable(pet.id)))
const currentPet = computed(() => (
  availablePets.value.find((pet) => pet.id === settings.selectedPetId)
  || availablePets.value[0]
  || PETS.find((pet) => pet.id === 'momo')
))
const currentPetDialogue = computed(() => PET_DIALOGUES[currentPet.value.id] || PET_DIALOGUES.momo)

function getPetDialogue(kind = 'line', fallback = '') {
  const dialogue = currentPetDialogue.value
  if (kind !== 'line' && dialogue?.[kind]) {
    return dialogue[kind]
  }
  const lines = Array.isArray(dialogue?.lines) ? dialogue.lines : []
  return lines[Math.floor(Math.random() * lines.length)] || fallback
}

function resolveYunaSpriteRow() {
  if (reaction.value === 'walk') {
    return petFacing.value === 'left' ? 2 : 1
  }
  if (reaction.value === 'happy' || reaction.value === 'pickup') {
    return 3
  }
  if (reaction.value === 'drop') {
    return 4
  }
  if (reaction.value === 'alert') {
    return 5
  }
  return 0
}

const isYunaWalking = computed(() => currentPet.value.kind === 'sprite' && reaction.value === 'walk')

const yunaSpriteStyle = computed(() => {
  const walking = isYunaWalking.value
  const frame = walking ? yunaWalkFrame.value % 8 : 0
  const horizontalPosition = walking ? `${(frame / 7) * 100}%` : '0%'

  return {
    backgroundImage: `url(${walking ? currentPet.value.walkAsset : currentPet.value.asset})`,
    backgroundPosition: walking ? `${horizontalPosition} 0%` : `0% ${resolveYunaSpriteRow() * 10}%`,
    backgroundSize: walking ? '800% 100%' : undefined,
    '--yuna-facing-scale': petFacing.value === 'left' ? '-1' : '1',
  }
})
const animalMotionStyle = computed(() => ({
  '--pet-facing-scale': petFacing.value === 'left' ? '-1' : '1',
}))

const petBounds = computed(() => petViewportBounds(viewport.value, settings.size))
const petPosition = computed(() => resolvePetPosition(settings.position, petBounds.value))
const petPositionStyle = computed(() => ({
  '--pet-size': `${petBounds.value.size}px`,
  '--pet-height': `${petBounds.value.height}px`,
  left: `${petPosition.value.x}px`,
  top: `${petPosition.value.y}px`,
}))
const speechStyle = computed(() => petPopoverStyle(petPosition.value, petBounds.value, 255))
const quickActionsStyle = computed(() => petPopoverStyle(petPosition.value, petBounds.value, 148))

function persistSettings() {
  try { window.localStorage.setItem(PET_STORAGE_KEY, JSON.stringify(settings)) }
  catch { /* Movement still works if device storage is unavailable. */ }
}

function clearTimers() {
  if (reactionTimer) {
    window.clearTimeout(reactionTimer)
    reactionTimer = null
  }
  if (speechTimer) {
    window.clearTimeout(speechTimer)
    speechTimer = null
  }
}

function speakAloud(message) {
  if (!settings.announceAloud || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return
  }

  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(message)
  utterance.lang = 'ko-KR'
  utterance.rate = 1.04
  utterance.pitch = 1.04
  window.speechSynthesis.speak(utterance)
}

function react(nextReaction = 'happy', message = '', duration = 3600) {
  if (reactionTimer) {
    window.clearTimeout(reactionTimer)
  }

  reaction.value = nextReaction
  if (settings.showSpeech && message) {
    speechText.value = message
    speechVisible.value = true
    if (speechTimer) {
      window.clearTimeout(speechTimer)
    }
    speechTimer = window.setTimeout(() => {
      speechVisible.value = false
      speechTimer = null
    }, duration)
  }

  reactionTimer = window.setTimeout(() => {
    reaction.value = 'idle'
    reactionTimer = null
  }, Math.max(900, duration))
}

function announceNavigation(destination) {
  if (!settings.enabled) {
    return
  }

  const navigation = currentPetDialogue.value?.navigation || {}
  react('happy', navigation[destination] || getPetDialogue('interact', currentPet.value.greeting), 2800)
}

function announceAnalysisComplete(payload = {}) {
  if (!settings.enabled) {
    return
  }

  const task = String(payload?.task || '').trim().toLowerCase()
  const entryCount = Math.max(0, Number(payload?.entryCount) || 0)
  const prefix = currentPet.value.id === 'momo'
    ? '야옹, '
    : currentPet.value.id === 'bomi'
      ? '멍멍, '
      : ''
  const message = task === 'image'
    ? `${prefix}AI 이미지 분석이 완료됐어요.${entryCount ? ` 검수 거래 ${entryCount}건을 확인해 주세요.` : ' 결과를 확인해 주세요.'}`
    : `${prefix}AI 가계부 분석이 완료됐어요. 결과를 확인해 주세요.`

  isQuickOpen.value = false
  react('alert', message, 5200)
  speakAloud(message)
}
function toggleAvatarMenu() {
  isQuickOpen.value = !isQuickOpen.value
  if (isQuickOpen.value) {
    react('happy', getPetDialogue('interact', currentPet.value.greeting), 3000)
  }
}

function handleAvatarClick(event) {
  if ((event.pointerType === 'touch' || event.detail !== 0) && (dragState.moved || performance.now() < ignoreClickUntil)) {
    dragState.moved = false
    return
  }
  toggleAvatarMenu()
}

function startPetInteraction() {
  react('happy', getPetDialogue('line', currentPet.value.petLine))
}

function openManager() {
  isQuickOpen.value = false
  announceNavigation('pet')
  isManagerOpen.value = true
}

function closeManager() {
  isManagerOpen.value = false
}

function selectPet(id) {
  if (!PETS.some((pet) => pet.id === id) || !isPetAvailable(id)) {
    return
  }
  settings.selectedPetId = id
  settings.enabled = true
  react('happy', `${currentPet.value.name}으로 변경했어요.`, 2600)
}

function togglePetVisibility() {
  settings.enabled = !settings.enabled
  isQuickOpen.value = false
}

function expandOnLedger() {
  settings.ledgerExpanded = true
  react('happy', getPetDialogue('interact', currentPet.value.greeting), 3000)
}

function foldOnLedger() {
  settings.ledgerExpanded = false
  isQuickOpen.value = false
}

function resetPosition() {
  settings.position.x = null
  settings.position.y = null
}

function startDrag(event) {
  if (dragState.pointerId !== null || event.isPrimary === false || event.button !== 0 || !petElement.value) return
  const rect = petElement.value.getBoundingClientRect()
  dragState.pointerId = event.pointerId
  dragState.startX = event.clientX
  dragState.startY = event.clientY
  dragState.originX = rect.left
  dragState.originY = rect.top
  dragState.moved = false
  // Touch already captures implicitly. Keep its target and handle the tap on release.
  if (event.pointerType === 'mouse') {
    ignoreClickUntil = 0
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
}

function moveDrag(event) {
  if (dragState.pointerId !== event.pointerId || typeof window === 'undefined') {
    return
  }

  const deltaX = event.clientX - dragState.startX
  const deltaY = event.clientY - dragState.startY
  if (!dragState.moved) {
    if (Math.hypot(deltaX, deltaY) <= 5) return
    dragState.moved = true
    isQuickOpen.value = false
    react('pickup', getPetDialogue('pickup'), 1800)
  }
  settings.position = clampPetPosition({ x: dragState.originX + deltaX, y: dragState.originY + deltaY }, petBounds.value)
}

function endDrag(event) {
  if (dragState.pointerId !== event.pointerId) {
    return
  }

  dragState.pointerId = null
  if (event.type === 'pointerup' && event.pointerType === 'touch') {
    // Some touch sequences do not synthesize a click. If one follows, don't toggle twice.
    ignoreClickUntil = performance.now() + 500
    if (!dragState.moved) toggleAvatarMenu()
  }
  if (dragState.moved) {
    react('drop', getPetDialogue('drop'), 2600)
  }
  if (event.type !== 'pointerup') dragState.moved = false
}

function movePetAutonomously() {
  if (!settings.enabled || !settings.autoWalk || isQuickOpen.value || isManagerOpen.value || dragState.pointerId !== null || document.hidden) {
    return
  }

  if (!petElement.value?.getClientRects().length) {
    return
  }

  const origin = petPosition.value
  const next = nextPetWalk(origin, petBounds.value)
  if (next.x === origin.x && next.y === origin.y) return
  petFacing.value = next.x < origin.x ? 'left' : 'right'
  settings.position = next

  const line = getPetDialogue('line')
  react('walk', Math.random() < 0.35 ? line : '', 2200)
  if (settings.announceAloud && Math.random() < 0.2) {
    speakAloud(line)
  }
}

function maybeTalkToUser() {
  if (!settings.enabled || !settings.showSpeech || isQuickOpen.value || isManagerOpen.value || dragState.pointerId !== null) {
    return
  }

  const line = getPetDialogue('line')
  react('idle', line, 3600)
  if (settings.announceAloud && Math.random() < 0.15) {
    speakAloud(line)
  }
}

function resolveErrorCode(value) {
  const text = String(value || '')
  const match = text.match(/(?:HTTP|status|code|오류\s*코드)?\s*\b([45]\d{2}|[A-Z][A-Z0-9_]{2,})\b/i)
  return match ? match[1].toUpperCase() : ''
}
function updateViewport() {
  // Shrinking the window or opening the keyboard must not overwrite the saved position.
  const next = readViewport()
  if (Object.keys(next).some(key => next[key] !== viewport.value[key])) viewport.value = next
}

function scheduleViewportUpdate() {
  if (viewportFrame) return
  viewportFrame = window.requestAnimationFrame(() => {
    viewportFrame = 0
    updateViewport()
  })
}

watch(
  [() => props.isAdmin, () => settings.selectedPetId],
  () => {
    if (isPetAvailable(settings.selectedPetId)) {
      return
    }
    settings.selectedPetId = fallbackPetId()
    isQuickOpen.value = false
    persistSettings()
  },
  { immediate: true },
)
watch(settings, persistSettings, { deep: true })
watch(reaction, (nextReaction) => {
  if (nextReaction !== 'walk') {
    yunaWalkFrame.value = 0
  }
})

watch(
  () => props.errorMessage,
  (value) => {
    const detail = String(value || '').trim()
    if (!detail || !settings.enabled) {
      return
    }

    const code = resolveErrorCode(detail)
    const message = code ? `${getPetDialogue('error')} 오류 코드 ${code}. ${detail}` : `${getPetDialogue('error')} ${detail}`
    isQuickOpen.value = false
    react('alert', message, 6000)
    speakAloud(message)
  },
)
onMounted(() => {
  updateViewport()
  window.addEventListener(OVERLAY_LAYOUT_EVENT, scheduleViewportUpdate)
  window.addEventListener('resize', scheduleViewportUpdate)
  window.addEventListener('scroll', scheduleViewportUpdate, { passive: true })
  window.visualViewport?.addEventListener('resize', scheduleViewportUpdate)
  window.visualViewport?.addEventListener('scroll', scheduleViewportUpdate)
  yunaWalkFrameTimer = window.setInterval(() => {
    if (settings.enabled && isYunaWalking.value) {
      yunaWalkFrame.value = (yunaWalkFrame.value + 1) % 8
    }
  }, Math.round(1000 / YUNA_WALK_FRAME_RATE))
  walkTimer = window.setInterval(movePetAutonomously, 9000)
  idleTalkTimer = window.setInterval(maybeTalkToUser, 30000)
})
onBeforeUnmount(() => {
  window.removeEventListener(OVERLAY_LAYOUT_EVENT, scheduleViewportUpdate)
  window.removeEventListener('resize', scheduleViewportUpdate)
  window.removeEventListener('scroll', scheduleViewportUpdate)
  window.visualViewport?.removeEventListener('resize', scheduleViewportUpdate)
  window.visualViewport?.removeEventListener('scroll', scheduleViewportUpdate)
  if (viewportFrame) window.cancelAnimationFrame(viewportFrame)
  clearTimers()
  if (walkTimer) {
    window.clearInterval(walkTimer)
    walkTimer = null
  }
  if (idleTalkTimer) {
    window.clearInterval(idleTalkTimer)
    idleTalkTimer = null
  }
  if (yunaWalkFrameTimer) {
    window.clearInterval(yunaWalkFrameTimer)
    yunaWalkFrameTimer = null
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel()
  }
})

defineExpose({ announceAnalysisComplete, announceNavigation, openManager })
</script>

<template>
  <div class="pet-companion">
    <!-- Only phones on the ledger show this: there the floating pet lay on menus and amount buttons. -->
    <Teleport v-if="settings.enabled && !settings.ledgerExpanded" to=".main-shell--standalone > .topbar > .topbar__actions" defer>
      <button class="pet-companion__tucked" type="button" :aria-label="`${currentPet.name} 펫 꺼내기`" @click="expandOnLedger">
        <span v-if="currentPet.kind === 'sprite'" class="pet-companion__tucked-sprite" :style="{ backgroundImage: `url(${currentPet.asset})` }" aria-hidden="true" />
        <img v-else :src="currentPet.asset" alt="" draggable="false" />
      </button>
    </Teleport>
    <div
      v-if="settings.enabled"
      ref="petElement"
      :class="['pet-companion__dock', `pet-companion__dock--${reaction}`, { 'is-dragging': dragState.pointerId !== null && dragState.moved, 'is-facing-left': petFacing === 'left', 'is-tucked': !settings.ledgerExpanded }]"
      :style="petPositionStyle"
    >
      <div v-if="settings.showSpeech && speechVisible && !isQuickOpen" class="pet-companion__speech" :style="speechStyle" role="status" aria-live="polite">
        {{ speechText }}
      </div>

      <button
        class="pet-companion__avatar"
        :aria-label="`${currentPet.name} 펫 메뉴 열기`"
        :aria-expanded="isQuickOpen"
        :aria-controls="isQuickOpen ? 'pet-companion-actions' : undefined"
        type="button"
        @pointerdown="startDrag"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
        @lostpointercapture="endDrag"
        @click="handleAvatarClick"
      >
        <span
          v-if="currentPet.kind === 'sprite'"
          class="pet-companion__sprite"
          :style="yunaSpriteStyle"
          aria-hidden="true"
        />
        <img v-else class="pet-companion__animal-sprite" :style="animalMotionStyle" :src="currentPet.asset" :alt="`${currentPet.name} 펫`" draggable="false" />
        <span class="pet-companion__name">{{ currentPet.name }}</span>
      </button>

      <div v-if="isQuickOpen" id="pet-companion-actions" class="pet-companion__quick-actions" :style="quickActionsStyle">
        <button type="button" @click="isQuickOpen = false; startPetInteraction()">쓰다듬기</button>
        <button type="button" @click="openManager">펫 관리</button>
        <button v-if="settings.ledgerExpanded" class="pet-companion__fold" type="button" @click="foldOnLedger">작게 접기</button>
        <button type="button" @click="togglePetVisibility">숨기기</button>
      </div>
    </div>

    <div v-if="isManagerOpen" class="travel-modal pet-manager-modal" @keydown.esc="closeManager">
      <section class="travel-modal__dialog pet-manager-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="pet-manager-title">
        <header class="travel-modal__header">
          <div>
            <span class="panel__eyebrow">PET COMPANION</span>
            <h2 id="pet-manager-title">펫 관리</h2>
          </div>
          <button class="button button--ghost" type="button" @click="closeManager">닫기</button>
        </header>

        <div class="pet-manager-modal__body">
          <section class="pet-manager-modal__pets" aria-label="펫 목록">
            <button
              v-for="pet in availablePets"
              :key="pet.id"
              :class="['pet-manager-card', { 'is-active': currentPet.id === pet.id }]"
              type="button"
              @click="selectPet(pet.id)"
            >
              <span
                v-if="pet.kind === 'sprite'"
                class="pet-manager-card__sprite"
                :style="{ backgroundImage: `url(${pet.asset})` }"
                aria-hidden="true"
              />
              <img v-else :src="pet.asset" :alt="pet.name" />
              <span class="pet-manager-card__copy">
                <strong>{{ pet.name }}</strong>
                <small>{{ pet.description }}</small>
              </span>
              <span class="pet-manager-card__state">{{ currentPet.id === pet.id ? '선택됨' : '선택' }}</span>
            </button>
          </section>

          <section class="pet-manager-modal__settings" aria-label="펫 설정">
            <label class="pet-manager-toggle">
              <input v-model="settings.enabled" type="checkbox" />
              <span>펫 표시</span>
            </label>
            <label class="pet-manager-size">
              <span>펫 크기</span>
              <select v-model.number="settings.size" :disabled="!settings.enabled">
                <option v-for="size in PET_SIZES" :key="size" :value="size">{{ size }}%</option>
              </select>
            </label>
            <label class="pet-manager-toggle">
              <input v-model="settings.autoWalk" type="checkbox" :disabled="!settings.enabled" />
              <span>가만히 있을 때 산책</span>
            </label>
            <label class="pet-manager-toggle">
              <input v-model="settings.showSpeech" type="checkbox" :disabled="!settings.enabled" />
              <span>말풍선 표시</span>
            </label>
            <label class="pet-manager-toggle">
              <input v-model="settings.announceAloud" type="checkbox" :disabled="!settings.enabled" />
              <span>브라우저 음성 안내</span>
            </label>
            <button class="button button--secondary" type="button" @click="resetPosition">화면 위치 초기화</button>
          </section>
        </div>
      </section>
    </div>
  </div>
</template>
<style scoped>
.pet-companion { display: contents; }
.pet-companion__dock { position: fixed; z-index: 850; width: var(--pet-size); background: transparent !important; border: 0 !important; box-shadow: none !important; user-select: none; }
/* Free every drag handle while editing; the saved pet position is kept for view mode. */
.app-shell:has(.calendar-dashboard--editing) .pet-companion__dock { display: none; }
/* On phones a map sheet takes the lower half of the screen. */
@media (max-width: 760px) { body:has([data-map-sheet]) .pet-companion__dock { display: none; } }
/* A short phone screen has no room beside the map's own buttons, where the pet lay on the full-screen button. */
@media (max-width: 760px) and (max-height: 600px), (max-width: 1100px) and (max-height: 500px) { body:has(.record-map-home[data-active='true']) .pet-companion__dock { display: none; } }
/* The open amount panel of a phone map hangs down to the pet's corner. */
@media (max-width: 760px), (max-width: 1100px) and (max-height: 500px) { body:has(.amount-privacy-control[open]) .pet-companion__dock { display: none; } }
/* The import table ends the page, so on compact screens its last column cannot be scrolled clear of the pet. */
@media (max-width: 960px) { body:has(.ledger-import-table-wrap) :is(.pet-companion__dock, .app-shell .pet-companion__tucked) { display: none !important; } }
.pet-companion__tucked, .pet-companion__fold { display: none; }
@media (max-width: 760px), (max-width: 1100px) and (max-height: 500px), (max-width: 1100px) and (pointer: coarse) {
  .app-shell:has(.household-workspace) .pet-companion__tucked { display: inline-grid; place-items: center; flex: 0 0 44px; box-sizing: border-box; width: 44px; height: 44px; padding: 2px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); background: transparent; cursor: pointer; }
  .pet-companion__tucked :is(img, .pet-companion__tucked-sprite) { display: block; width: 38px; height: 38px; object-fit: contain; background-repeat: no-repeat; background-size: 800% 1100%; image-rendering: pixelated; }
  /* A finished analysis or an error still brings the pet out with its message; taps go through it. */
  .app-shell:has(.household-workspace) .pet-companion__dock.is-tucked:not(.pet-companion__dock--alert) { display: none; }
  .app-shell:has(.household-workspace) .pet-companion__dock.is-tucked, .app-shell:has(.household-workspace) .pet-companion__dock.is-tucked .pet-companion__avatar { pointer-events: none; }
  .app-shell:has(.household-workspace) .pet-companion__fold { display: block; }
  .pet-companion__quick-actions button, .pet-manager-modal button, .pet-manager-modal .pet-manager-size select { min-height: 44px; }
}
.pet-companion__dock.is-dragging .pet-companion__avatar { cursor: grabbing; }
.pet-companion__avatar { position: relative; display: grid; width: var(--pet-size); height: var(--pet-height); padding: 0; appearance: none; -webkit-appearance: none; border: 0 !important; background: transparent !important; background-color: transparent !important; background-image: none !important; box-shadow: none !important; cursor: grab; touch-action: none; place-items: center; }
.pet-companion__avatar > * { pointer-events: none; }
.pet-companion__avatar:hover, .pet-companion__avatar:active { border: 0 !important; background: transparent !important; background-color: transparent !important; background-image: none !important; box-shadow: none !important; }
.pet-companion__dock::before, .pet-companion__dock::after, .pet-companion__avatar::before, .pet-companion__avatar::after { content: none !important; display: none !important; }
.pet-companion__avatar img, .pet-companion__sprite { display: block; width: var(--pet-size, 100px); height: var(--pet-size, 100px); border: 0 !important; background-color: transparent !important; box-shadow: none !important; object-fit: contain; filter: drop-shadow(0 5px 9px rgba(0,0,0,.3)); }
.pet-companion__sprite { background-repeat: no-repeat; background-size: 800% 1100%; image-rendering: pixelated; transform: scaleX(var(--yuna-facing-scale, 1)); transform-origin: 50% 78%; will-change: background-position, transform; }
.pet-companion__dock--idle .pet-companion__sprite { animation: pet-yuna-idle-look 2.8s ease-in-out infinite; }
.pet-companion__animal-sprite { background-color: transparent !important; border: 0 !important; box-shadow: none !important; transform-origin: 50% 75%; will-change: transform; }
.pet-companion__name { position: absolute; bottom: 0; padding: 3px 8px; border: 1px solid color-mix(in srgb, var(--accent, #21b891) 55%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--panel, #162131) 92%, transparent); color: var(--text, #f7fbff); font-size: 12px; font-weight: 800; white-space: nowrap; }
.pet-companion__dock--idle .pet-companion__animal-sprite { animation: pet-animal-idle-24 1s steps(24, end) infinite; }
.pet-companion__dock--happy .pet-companion__avatar { animation: pet-yuna-greet .55s ease-in-out 3; }
.pet-companion__dock--happy .pet-companion__animal-sprite { animation: pet-animal-trick-24 .9s steps(24, end) infinite; }
.pet-companion__dock--alert .pet-companion__avatar { animation: pet-alert .42s ease-in-out 5; }
.pet-companion__dock--alert .pet-companion__animal-sprite { animation: pet-animal-alert-24 .75s steps(24, end) infinite; }
.pet-companion__dock--pickup .pet-companion__avatar { animation: pet-picked .45s ease-out 2; }
.pet-companion__dock--drop .pet-companion__avatar { animation: pet-drop .5s ease-in-out 2; }
.pet-companion__dock--walk { transition: left .95s ease-in-out, top .95s ease-in-out; }
.pet-companion__dock--walk .pet-companion__animal-sprite { animation: pet-animal-walk-24 .8s steps(24, end) infinite; }
.pet-companion__speech { position: absolute; z-index: 1; box-sizing: border-box; margin: 0; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--accent, #21b891) 60%, transparent); border-radius: 12px; background: var(--panel, #162131); box-shadow: 0 11px 30px rgba(0,0,0,.25); color: var(--text, #f7fbff); font-size: 13px; line-height: 1.45; overflow: hidden; overflow-wrap: anywhere; pointer-events: none; }
.pet-companion__quick-actions { position: absolute; z-index: 2; display: grid; gap: 5px; box-sizing: border-box; overflow: auto; overscroll-behavior: contain; padding: 7px; border: 1px solid var(--panel-border, #34455f); border-radius: 10px; background: var(--panel, #162131); box-shadow: 0 12px 30px rgba(0,0,0,.24); }
.pet-companion__quick-actions button, .pet-manager-modal button { min-height: 34px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); border-radius: 7px; background: var(--field-bg, var(--panel, #162131)); color: var(--text, #f7fbff); font: inherit; font-weight: 750; cursor: pointer; }
.pet-companion__quick-actions button:hover, .pet-manager-modal button:hover { border-color: var(--accent, #21b891); }
.pet-manager-modal { z-index: 1360; }
.pet-manager-modal__dialog { width: min(900px, calc(100vw - 32px)); max-height: min(760px, calc(100dvh - 32px)); overflow: auto; }
.pet-manager-modal__body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 300px); gap: 16px; padding: 18px; }
.pet-manager-modal__pets { display: grid; gap: 9px; }
.pet-manager-card { display: grid; grid-template-columns: 64px minmax(0, 1fr) auto; align-items: center; gap: 11px; min-height: 78px; padding: 10px 12px; text-align: left; background: var(--field-bg, var(--panel, #162131)) !important; }
.pet-manager-card.is-active { border-color: var(--accent, #21b891); background: color-mix(in srgb, var(--field-bg, var(--panel, #162131)) 88%, var(--accent, #21b891) 12%) !important; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent, #21b891) 45%, transparent); }
.pet-manager-card img, .pet-manager-card__sprite { width: 58px; height: 58px; object-fit: contain; background-repeat: no-repeat; background-position: 0 0; background-size: 800% 1100%; image-rendering: pixelated; }
.pet-manager-card__copy { min-width: 0; }
.pet-manager-card__copy strong, .pet-manager-card__copy small { display: block; }
.pet-manager-card__copy small { margin-top: 3px; color: var(--text-soft, #a4b4c7); line-height: 1.35; }
.pet-manager-card__state { color: var(--accent, #21b891); font-size: 12px; white-space: nowrap; }
.pet-manager-modal__settings { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-content: start; gap: 8px; padding: 14px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); border-radius: 10px; background: color-mix(in srgb, var(--surface-soft, var(--panel, #162131)) 92%, var(--accent, #21b891) 8%); }
.pet-manager-toggle { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; align-items: center; min-height: 46px; padding: 8px 9px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); border-radius: 8px; background: var(--field-bg, var(--panel, #162131)); color: var(--text, #f7fbff); font-size: 13px; font-weight: 750; line-height: 1.3; }
.pet-manager-toggle input { inline-size: 18px; block-size: 18px; margin: 0; accent-color: var(--accent, #21b891); }
.pet-manager-size { display: grid; grid-column: 1 / -1; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; min-height: 46px; padding: 8px 9px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); border-radius: 8px; background: var(--field-bg, var(--panel, #162131)); color: var(--text, #f7fbff); font-size: 13px; font-weight: 750; }
.pet-manager-size select { min-height: 32px; border: 1px solid var(--field-border, var(--panel-border, #34455f)); border-radius: 6px; background: var(--field-bg, var(--panel, #162131)); color: var(--text, #f7fbff); font: inherit; padding: 0 8px; }
.pet-manager-modal__settings .button { grid-column: 1 / -1; justify-self: end; min-height: 34px; margin-top: 2px; padding-inline: 12px; }
@keyframes pet-yuna-idle-look { 0%,100% { transform: scaleX(var(--yuna-facing-scale, 1)) translateY(0) rotate(0) } 25% { transform: scaleX(var(--yuna-facing-scale, 1)) translateY(-1px) rotate(-1.4deg) } 50% { transform: scaleX(var(--yuna-facing-scale, 1)) translateY(0) rotate(1.1deg) } 75% { transform: scaleX(var(--yuna-facing-scale, 1)) translateY(-1px) rotate(-1.2deg) } }
@keyframes pet-yuna-greet { 0%,100% { transform: rotate(0) scale(1) } 40% { transform: rotate(-7deg) scale(1.07) } 70% { transform: rotate(7deg) scale(1.07) } }
@keyframes pet-alert { 0%,100% { transform: translateX(0) } 35% { transform: translateX(-5px) } 70% { transform: translateX(5px) } }
@keyframes pet-picked { 0%,100% { transform: translateY(0) scale(1) } 45% { transform: translateY(-8px) scale(1.08) } }
@keyframes pet-drop { 0%,100% { transform: translateY(0) scale(1) } 45% { transform: translateY(3px) scale(.96) } }
@keyframes pet-animal-idle-24 { 0%,100% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(0) rotate(0) } 25% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-3px) rotate(-2deg) } 50% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-5px) rotate(1deg) } 75% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-2px) rotate(2deg) } }
@keyframes pet-animal-walk-24 { 0%,100% { transform: scaleX(var(--pet-facing-scale, 1)) translate(0,0) rotate(0) } 25% { transform: scaleX(var(--pet-facing-scale, 1)) translate(4px,-6px) rotate(-5deg) } 50% { transform: scaleX(var(--pet-facing-scale, 1)) translate(0,-1px) rotate(0) } 75% { transform: scaleX(var(--pet-facing-scale, 1)) translate(-4px,-6px) rotate(5deg) } }
@keyframes pet-animal-trick-24 { 0%,100% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(0) rotate(0deg) } 25% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-22px) rotate(90deg) } 50% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-31px) rotate(180deg) } 75% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-22px) rotate(270deg) } }
@keyframes pet-animal-alert-24 { 0%,100% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(0) } 20% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-12px) } 40% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(0) } 60% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(-7px) } 80% { transform: scaleX(var(--pet-facing-scale, 1)) translateY(0) } }
@media (max-width: 640px) {
  .pet-manager-modal__dialog { width: calc(100vw - 16px); max-height: calc(100dvh - 16px); }
  .pet-manager-modal__body { grid-template-columns: 1fr; padding: 14px; }
  .pet-manager-modal__settings { grid-template-columns: 1fr; }
  .pet-manager-size { grid-column: auto; }
  .pet-manager-modal__settings .button { grid-column: auto; width: 100%; }
  .pet-manager-card { grid-template-columns: 52px minmax(0, 1fr) auto; min-height: 68px; }
  .pet-manager-card img, .pet-manager-card__sprite { width: 48px; height: 48px; }
}
@media (prefers-reduced-motion: reduce) {
  .pet-companion__dock, .pet-companion__dock * { animation: none !important; transition: none !important; }
}
</style>
