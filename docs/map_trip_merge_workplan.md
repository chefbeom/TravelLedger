# 여행 지도 합치기 작업 지시서 (4C)

상태: C1a부터 C3b까지 끝났다(2026-12-26). 아래의 "지금"은 작업을 시작할 때의 코드를 말한다. 작업 중에 바뀐 것:

- 직접 `#my-map`에 들어갈 때의 GET은 앱 공통 3번과 지도 6번이고, 같은 주소를 두 번 읽지 않는다.
- 재생하는 동안 폭 760px·높이 700px 이하에서는 도구 줄을 숨긴다. 말풍선과 조작판을 함께 둘 자리가 없다.
- `기록 지도`로 돌아온 뒤 자료를 다시 읽는 동안 따로 `갱신 중` 표시는 없다. 첫 읽기에만 나온다.

작성 기준: 커밋 `c208de1d`. 이 문서는 [지도 통합 계획](map_unification_workplan.md) 7.4절을 자세히 푼 것이다.
합치기로 한 결정(D3)은 다시 논의하지 않는다. 백엔드·DB·새 패키지는 건드리지 않는다.
계획의 0절(규칙), 8절(데이터 호환), 10절(테스트 실행)은 그대로 적용한다. 이 문서와 7.4절이 다르면 **이 문서를 따른다**.

여러 번 나오는 말:

| 말 | 뜻 |
|---|---|
| 옛 화면 | `TravelMyMapWorkspace.vue`. 지금 `#my-map`에 나오는 여행 지도 |
| Home | `RecordMapHomeWorkspace.vue`. 지금 `#travel`에 나오는 기록 지도 |
| Hub | `RecordMapHubWorkspace.vue`. 해시에 따라 화면을 고르는 부모 |
| TW | `TravelWorkspace.vue`. 여행 설정·사진·지출과 가져오기·기록 편집 대화상자 |
| 캔버스 | `UnifiedRecordMapCanvas.vue` |
| 패널 | `TravelMyMapClusterPanel.vue`. Leaflet 지도 본체 |
| 전체 보기 / 여행 보기 | Home의 두 상태. `view="all"` / `view="trip"` |
| 도크 | `#travel`에서 지도 옆에 열리는 관리 패널 |

**줄 번호를 믿지 않는다.** 이 문서를 쓰는 동안 3B·3C·4D가 같은 파일을 고치고 있었다. 함수·prop 이름으로 찾는다. 이름이 다르면 커밋된 코드가 맞다. 시작 전에 확인할 3C 이름: `selectPin`, `selectRow`, `showPlace`, `fitTrip`, `focusSelection`, `closeCard`, `listOpen`, `listTab`, `listRows`, `listCounts`, `listShown`, `cardShown`, `resetList`, `popViewer`, 캔버스의 `shares`·`sheet` 슬롯과 `fitBounds`.

---

## 0. 먼저 읽기 — 옛 계획에서 고친 점

| # | 옛 계획 | 문제 | 이 문서 |
|---|---|---|---|
| 1 | C1에서 옛 화면을 떼고 C2에서 기능을 채운다 | C1만 커밋되면 여행 지도 기능이 없다 | 새 여행 보기는 테스트에서만 켜지는 스위치 뒤에서 만든다. C3a에서 한 번에 바꾼다. 그 전까지 사용자는 옛 화면을 쓴다 |
| 2 | 해시(`tripRoute`)로 Home을 보일지 정한다 | 가계부·달력 요청은 `#travel-money`로 들어온 뒤 지도를 열 수 있다. 사진·지출 화면의 `기록 지도` 카드도 해시를 바꾸지 않고 `openMap()`을 부른다 | TW가 알려 주는 `map-state.active`로 정한다 |
| 3 | Home을 `v-show`로 숨기면 된다 | 숨은 Home이 계속 일한다. 크기 0인 범위로 `/record-map/viewport`를 1번 부르는 것을 브라우저에서 확인했다. 펫 숨김, Escape, 스크롤 잠금도 새어 나온다 | 2.4절 "숨었을 때 규칙" |
| 4 | `records-changed`를 그대로 쓴다 | TW는 `embedded`일 때만 이 이벤트를 보낸다 | `externalMap`일 때도 보낸다 |
| 5 | `trip.planId = currentPlanId` | `createTravel()`이 `currentPlanId`를 비운다. 옛 지도는 빈 값을 무시했다 | 지도용 `mapPlanId`를 따로 둔다 |
| 6 | 여행 보기에 들어갈 때 `preferences` 등을 저장했다가 되돌린다 | 덮어썼다가 되돌리는 방식은 중간에 저장 보기가 늦게 오면 깨진다 | 여행 보기 상태를 **따로** 둔다. 전체 보기 값은 아예 건드리지 않는다. 저장할 것은 목록 탭·검색어뿐이다 |
| 7 | 소유 파일에 목록 부품이 없다 | 목록 탭이 `장소/여행/경로`로 고정돼 있다 | `RecordListPanel.vue`, `recordMapList.js`와 그 테스트, `TripToolbar.vue`, `PlaceCard.vue`를 소유 목록에 넣는다 |
| 8 | 대표 사진·묶음 더 보기를 Lightbox로 옮긴다 | 이 기능은 전체 화면의 상세 패널에서만 쓸 수 있었다. Lightbox만으로는 목록과 `더 불러오기`가 갈 곳이 없다 | 새 `TripPhotosSheet.vue` |
| 9 | 필터를 그대로 옮긴다 | 옛 필터는 `여행별/국가별/지역별` 중 하나만 적용됐다. `tripViewFilter()`는 셋을 함께 적용한다 | 함께 적용한다. 1.4절에 바뀌는 점으로 적었다 |

## 1. 지금 기능 목록과 옮길 곳

### 1.1 화면에 보이는 기능

"단계" 칸은 새 자리에 만들어지는 단계다.

| 옛 화면 기능 | 새 위치 | 단계 |
|---|---|---|
| 제목 `내 여행 지도` | `TripToolbar`의 h2. 휴대폰에서는 화면 읽기용으로만 남는다 | C2a |
| `여행 선택`(전체 여행, 이름 뒤 ` · 기간 없음`) | `TripToolbar` select | C2a |
| `새 여행 만들기`, `여행 정보 수정` | `⋯`(여행 메뉴) → TW `createTravel`, `openTravelManager` | C2a |
| `사진 추가` | `TripToolbar` 버튼 → TW `openImport({ planId, mode:'photos', files })` | C2a |
| `＋ 사진·GPX·장소 추가` | `⋯` → TW `openImport({ planId })` | C2a |
| `기록 목록·편집` | `⋯` → TW `openMemories({ planId })` | C2a |
| 파일 끌어다 놓기, 안내 `사진을 놓으면 ‘…’에 추가합니다.` | Home 지도 영역. 여행 보기에서만 | C2a |
| 가져오기 결과 알림, `알림 닫기` | `TripToolbar`의 `notice` | C2a |
| 금액 표시 컨트롤 | 캔버스 조작 줄에 이미 있다. 새로 넣지 않는다 | — |
| `지도 공유`, 제외할 기록·사진·경로 고르기, 링크 끄기 | `⋯` → `TripShareDialog` | C2a |
| 사진 없는 핀을 골랐을 때 `이 기록 수정`, `이 기록에 사진 추가` | `TripToolbar`의 `selectedRecord` 줄 | C2a |
| `클러스터 보기` / `핀 보기` | 보기 메뉴 `표시 모드` | C2a |
| 여행별 여러 개 선택(개수 표시) | 보기 메뉴 `여행` 체크 목록 | C2b |
| 국가별, 지역별 선택(개수 표시) | 보기 메뉴 `국가`, `지역` select | C2b |
| 요약(사진 핀·묶음·장소 기록·경로 거리)과 `여행 N개 · 사진 N장 …` | 보기 메뉴 위쪽 | C2b |
| `초기화` | 상태 줄의 `필터 초기화`와 보기 메뉴의 같은 버튼 | C2b |
| `여행별 구분`(여행별 경로 묶음, 거리, 걸음, 날짜/제목/요약) | 목록의 `경로` 탭. 여행마다 머리 줄 하나 | C2b |
| `경로 관리` | `⋯`와 `경로` 탭의 관리 메뉴 | C2a/C2b |
| 묶음 상세: 분류, 사진·기록 수, 최대 거리, 위치, GPS, 사진 격자, `N/M장 로드됨`, `사진 더 불러오기` | `TripPhotosSheet` | C2c |
| 대표 사진 지정, `사용자 지정 대표 사진` 표시 | `TripPhotosSheet`와 묶음에서 연 큰 사진 | C2c |
| 큰 사진: 이전/다음, 위치 이동 | `TravelPhotoLightbox` | C2c |
| 큰 사진의 `수정`: 여행 기록은 편집 대화상자, 가계부 사진은 가계부 편집 화면 | TW `openRecordEditor` / `openPhotoEditor` | C2c |
| 큰 사진의 `사진 추가` | TW `openRecordEditor({ planId, recordId, files })` | C2c |
| 여정 재생, 일자 선택, 속도, 경로 따라가기, 다음 날 전환 | `TripPlaybackBar` | C2d |
| 큰 사진 안의 재생/일시정지·속도 | 같은 composable에 연결 | C2d |
| 전체 화면, 확대·축소, 전체 보기 | 캔버스 | 있음 |
| `지도 갱신 중…`, 오류 문구 | 캔버스 `loading`, `error`. 여행 보기에서는 여행과 관계없는 오류(내 장소, 공유)를 숨긴다 | C2a |

### 1.2 요청

| 요청 | 옛 화면에서 | 새 화면에서 |
|---|---|---|
| `GET /api/travel/my-map` | 처음, 다시 보일 때마다, `reloadKey`가 바뀔 때 | Home이 부른다. 숨었다가 다시 보일 때와 `reloadKey`가 바뀔 때 `refreshTrips()` 1번. `#travel`→`#my-map` 이동에서는 다시 부르지 않는다 |
| `GET /api/travel/my-map/photo-clusters/{id}?page&size=12&focusMediaId` | 묶음·사진 핀을 고를 때마다. 더 보기는 `page+1`, `focusMediaId` 없음. 실패하면 한 번 다시 | 묶음에서 사진을 열 때만. 규칙은 같다. `{id}`는 **숫자 원본** `sourceClusterId` |
| `PUT /api/travel/my-map/photo-clusters/{id}/representative` | 대표 사진 지정 → my-map 다시 부름 | 같다. 본문의 사진 id는 `sourceMediaId` |
| 지도 공유 링크 만들기 | 공유 대화상자 | `TripShareDialog` 안에 이미 있다 |
| `GET /api/travel/portfolio` | TW가 부른다 | TW와 Home이 각각 부른다. 여행 목록은 `trip.plans`(TW 것)를 쓴다 |

지키는 것: 늦게 온 응답은 순번으로 버린다. 이름·검색어·좌표는 우리 `/api/...`에만 보낸다.

옛 화면은 localStorage나 저장 설정을 쓰지 않는다. 새 여행 보기도 쓰지 않는다. 화면 설정 저장(`record-map-display`)에 여행 보기 값을 넣지 않는다.

### 1.3 prop과 emit

| 옛 것 | 새 것 |
|---|---|
| `active` | `map-state.active` → Home `active` |
| `plans`, `preferredPlanId`, `reloadKey`, `notice` | Home `trip` 객체 |
| `open-travel-manager`, `create-travel`, `open-memories`, `open-routes`, `open-import`, `open-record-editor`, `open-photo-editor`, `select-plan`, `dismiss-notice` | Home emit `trip-action { type, payload }` 하나. Hub가 TW의 공개 함수로 넘긴다 |
| `open-photos` | 선언만 있고 한 번도 보내지 않는다. 버린다 |

`select-plan` 규칙: 여행이 정확히 하나면 그 id, 0개나 2개 이상이면 `''`. `preferredPlanId`가 빈 값이면 필터를 바꾸지 않는다. 이 규칙은 `mapPlanId`로 옮긴다(2.2절).

### 1.4 키보드와 초점

| 옛 규칙 | 새 규칙 |
|---|---|
| Escape는 한 번에 한 겹만 닫는다 | 같다. 순서: 확인 창·대화상자 → 큰 사진 → 메뉴 → 검색 결과 → 저장 카드 → 사진 시트·재생 조작판 → 장소 카드 → 목록 → 전체 화면. 나중에 연 것이 먼저 닫힌다 |
| 미리보기가 열려 있으면 Escape가 미리보기를 먼저 닫는다 | 패널이 이미 처리한다. 확인만 한다 |
| 공유 대화상자는 초점을 안에 가두고 닫으면 연 버튼으로 돌린다 | `TripShareDialog`가 한다. 여는 곳이 메뉴 안이라 돌아갈 곳은 `여행 메뉴` 버튼이다 |
| 가져오기를 닫으면 연 버튼으로 초점이 간다 | 메뉴에서 열면 `여행 메뉴` 버튼, `사진 추가`에서 열면 그 버튼 |
| 큰 사진의 좌우 화살표로 넘긴다 | 그대로 |
| 전체 화면을 끄면 전체 화면 버튼으로 초점이 간다 | 캔버스가 한다 |
| 설정·사진 화면을 다녀오면 초점 규칙이 없었다 | 돌아오면 `여행 메뉴` 버튼에 초점을 둔다. 사용자가 다른 곳을 눌렀으면 옮기지 않는다 |

### 1.5 없애거나 바꾸는 것 — 사용자에게 알릴 목록

말없이 빼지 않는다. 최종 보고에 이 표를 그대로 넣는다.

| 없애거나 바꾸는 것 | 이유 |
|---|---|
| 전체 화면의 큰 떠 있는 미리보기와 그 크기 조절 손잡이 (`#my-map`에서만. 공개 여행 화면은 그대로) | 핀 말풍선과 큰 사진으로 같은 사진을 볼 수 있다. 목록·카드와 자리가 겹친다 |
| 작은 영문 제목 `TRAVEL ATLAS`, 설명 문장, `사진 지도` 소제목 | 지도를 화면 위쪽에 두려면 자리가 없다 |
| 필터를 바꾸는 방식: 여행별·국가별·지역별 중 하나 → 셋을 함께 적용 | 한 메뉴에 모두 보이므로 함께 적용하는 것이 자연스럽다. 값 하나만 고르면 결과는 전과 같다 |
| 여행별 경로 묶음의 `자세히 보기`/`접기` | 목록에 늘 펼쳐 둔다 |
| 자료를 다시 불러온 뒤 지도를 전체에 맞추던 것 | 사용자가 보던 위치를 지킨다. 여행을 바꾸면 전처럼 맞춘다 |
| 여정 재생이 전체 화면에서만 되던 것 → 보통 화면에서도 된다 | 기능 추가 |
| 전체 화면을 끄면 재생이 멈추던 것 → 계속 재생 | 이제 보통 화면에도 조작판이 있다 |
| 빈 곳을 누르면 선택만 풀리던 것 → 저장 카드가 열린다 | 기록 지도와 같은 동작. 저장을 누르기 전에는 아무것도 보내지 않는다. 6.2절 질문 1 |
| 전체 폭 `내 장소` 화면과 위쪽 화면 전환 버튼 줄 | 이미 결정된 일. 지도 옆 목록과 도크가 대신한다 |

## 2. 상태 모델

### 2.1 누가 무엇을 갖나

| 주인 | 갖는 것 |
|---|---|
| App | 해시, 떠나기 확인, `recordFocusRequest`·`placeFocusRequest` |
| Hub | `homeMounted`, `tripState`, 도크 `panel`, `playRequest` |
| TW (전체 폭) | 현재 탭, `currentPlanId`, `mapPlanId`, 여행 목록, `mapReloadKey`, 알림, 가져오기·기록 편집 대화상자, 여행 설정·사진·지출 화면 |
| Home | 지도, 모든 지도 자료, 선택, 카드, 초안, 검색, 목록, 큰 사진. 여행 보기의 `tripFilter`, `tripDisplayMode`, 재생, 사진 시트, 공유 대화상자 열림 |
| 캔버스·패널 | 카메라, 전체 화면, 말풍선 |

전체 폭 TW는 해시가 `#travel`이 **아닐 때만** 있다. 도크 안의 TW(`embedded`)는 `#travel`의 도크에만 있다. 그래서 여행 포커스 요청을 받는 곳은 늘 하나다.

### 2.2 `map-state`와 공개 함수 (TW)

```js
// TravelWorkspace.vue
// 새 prop
externalMap: { type: Boolean, default: false }
// 새 emit: 'map-state'
const mapPlanId = ref('')            // 지도에 보일 여행. ''는 전체
watch(currentPlanId, id => { if (id) mapPlanId.value = String(id) }, { flush: 'sync' })
const mapState = computed(() => ({
  active: primaryTab.value === 'map',
  planId: mapPlanId.value,
  plans: travelPortfolio.value?.plans || [],
  plansLoaded: travelSummaryLoaded.value,
  reloadKey: mapReloadKey.value,
  notice: importNotice.value,
}))
watch(mapState, value => { if (props.externalMap) emit('map-state', value) }, { immediate: true })

function selectPlan(id) { currentPlanId.value = String(id || ''); mapPlanId.value = String(id || '') }
function dismissNotice() { importNotice.value = '' }
function recordsChanged(payload) {
  if (!props.embedded && !props.externalMap) return
  payload ? emit('records-changed', payload) : emit('records-changed')
}
defineExpose({ openImport, openRecordEditor, openMemories, openRoutes, openPhotos, openPhotoEditor,
  openTravelManager, openTravelSetup, createTravel, selectPlan, dismissNotice })
```

`externalMap`이면 옛 화면을 그리지 않는다. 지도 탭일 때 TW가 차지하는 높이는 0이어야 한다. 바깥 `div`의 간격(gap)도 확인한다. 도크에서 쓰는 `여행 기록 도구` 줄(`embedded && primaryTab === 'map'`)은 그대로 둔다.

### 2.3 Hub와 Home

```js
// RecordMapHubWorkspace.vue
const tripEnabled = tripViewEnabled()                 // 3.0절. C3a에서 지운다
const tripState = ref(null)
const onHome = computed(() => props.route === 'travel')
const tripShown = computed(() => tripEnabled && !onHome.value
  && (tripState.value ? tripState.value.active : isTripRoute(props.route)))
const homeVisible = computed(() => onHome.value || tripShown.value)
const homeMounted = ref(homeVisible.value)
watch(homeVisible, value => { if (value) homeMounted.value = true }, { flush: 'sync' })
watch(onHome, value => { if (value) tripState.value = null })

const TRIP_ACTIONS = ['openImport', 'openRecordEditor', 'openMemories', 'openRoutes', 'openPhotoEditor',
  'openTravelManager', 'createTravel', 'selectPlan', 'dismissNotice']
function onTripAction({ type, payload }) {
  if (TRIP_ACTIONS.includes(type)) travelRef.value?.[type]?.(payload)
}
```

```html
<RecordMapHomeWorkspace v-if="homeMounted" v-show="homeVisible" ref="homeRef"
  :active="homeVisible" :view="onHome ? 'all' : 'trip'" :trip="tripState" :play-request="playRequest"
  @trip-action="onTripAction" @play-request-consumed="playRequest = null" … />
<TravelWorkspace v-if="!onHome" :key="currentUser?.id" ref="travelRef" :route="route"
  :external-map="tripEnabled" @map-state="tripState = $event" @records-changed="recordsChanged" … />
```

`#travel-log`로 바로 들어오면 Home을 만들지 않는다. 필요 없는 지도 요청을 막기 위해서다. 처음 지도가 필요할 때 만든다.

```js
// RecordMapHomeWorkspace.vue 새 prop
active: { type: Boolean, default: true }
view: { type: String, default: 'all', validator: v => ['all', 'trip'].includes(v) }
trip: { type: Object, default: null }          // 2.2절 mapState
playRequest: { type: Object, default: null }   // { token, planId }

// 여행 보기 전용 상태. preferences, viewPreset, displayMode, selectedTrip은 쓰지도 바꾸지도 않는다.
const mapView = ref(props.view)                // active일 때만 props.view를 따라간다
const tripView = computed(() => mapView.value === 'trip')
const tripFilter = ref({ planIds: [], country: '', region: '' })
const tripDisplayMode = ref('cluster')
const tripRowsAll = computed(() => tripViewFilter(trips.value || {}, tripFilter.value))   // 날짜 없음. 요약·재생용
const tripRowsShown = computed(() => selectedJourneyDay.value
  ? tripViewFilter(trips.value || {}, { ...tripFilter.value, day: selectedJourneyDay.value }) : tripRowsAll.value)
const tripTagged = computed(() => buildHomeMapLayers(null, tripRowsAll.value, { myTrips: true }))
const tripShownTagged = computed(() => buildHomeMapLayers(null, tripRowsShown.value, { myTrips: true }))
```

- `recordData`의 맨 앞에 `if (tripView.value) return tripShownTagged.value`를 넣는다. 초안 핀과 검색 핀은 지금처럼 `data`에서 더해진다.
- 캔버스에 주는 표시 모드는 `tripView ? tripDisplayMode : effectiveDisplayMode`.
- id는 모두 `myTrips:…`로 붙은 것을 쓴다. 사진·마커·경로·재생이 같은 모양이어야 한다. **API로 보낼 때만** `sourceMediaId`, `sourceClusterId`, `sourceRecordId`를 쓴다. `planId`는 원래 값 그대로다.
- `trip.planId`가 바뀌면: 값이 있고 목록에 있으면 `tripFilter.planIds = [id]`, 비어 있으면 `[]`. 단, 여행을 2개 이상 체크한 상태에서 온 `''`는 무시한다(내가 보낸 `selectPlan('')`이 돌아온 것이다). 그다음 지도를 맞춘다.

### 2.4 숨었을 때 규칙 (`active === false`)

숨기기 직전(`flush: 'sync'` 감시)에 한다. 목록이 하나라도 빠지면 다른 화면에서 문제가 보인다.

1. 메뉴, 추가 메뉴, 검색 결과, 내 지도 관리, 사진 시트, 큰 사진, 도크를 닫는다. 그래야 Escape 기록과 `[data-map-sheet]`가 남지 않는다. 남으면 다른 화면에서 Escape를 삼키고 휴대폰의 펫이 사라진다.
2. 재생은 일시정지한다. 조작판, 목록, 장소 카드, 저장 카드는 `v-if`로 화면에서 빼되 상태(일자, 사진 번호, 선택, 초안 내용)는 남긴다. 저장 카드에 적던 이름·날짜가 카드 안에만 있으면 Home이 받아 둔 뒤 되돌린다.
3. 캔버스 `:active="active"`. 전체 화면이면 패널이 끈다.
4. `scheduleViewport`, `loadPlaces`, `revalidateShared`, `resizeMap`, `keepDraftVisible`, `onEscapeEarly`는 `active`가 아니면 바로 끝낸다.
5. 패널의 `handleViewportEnd`와 `queueMapResize`는 지도 요소의 너비나 높이가 0이면 아무것도 하지 않는다. **두 곳 모두** 막는다. 4번만으로는 다시 보일 때 0 크기 범위가 `viewport`에 남는다.
6. `:has(.record-map-home)` 전체 폭 CSS를 `:has(.record-map-home[data-active="true"])`로 바꾼다. Home 뿌리 요소에 `data-active`를 단다. `v-show`는 요소를 남기므로 지금 규칙은 숨은 Home에도 걸린다(확인함).
7. 다시 보이면: 다음 tick에 `resizeMap()` → 패널이 크기를 다시 잰다 → 전체 보기면 `refresh()`, 여행 보기면 `refreshTrips()`. 카메라 중심과 확대 값은 그대로다. 전체 보기에서 `refresh()`를 빼면 안 된다. 지금은 돌아올 때마다 Home을 새로 만들어 자료가 늘 새것이다. 다른 화면에서 고친 여행이 옛 모습으로 남으면 나빠진 것이다.
8. `active`와 `view`가 함께 바뀔 수 있다. `watch(() => [props.active, props.view], …)` 하나에서 처리하고, `active`가 거짓이면 `mapView`를 바꾸지 않는다. 그래서 `#travel` → `#travel-money` → `#travel`에서는 전체 보기 상태가 그대로다.

```js
let homeStale = false
async function refreshTrips() {      // refresh()의 my-map 부분과 같은 순번 규칙을 쓴다
  // GET /travel/my-map 한 번. 성공하면 trips 교체, homeStale = true. 카메라는 움직이지 않는다.
}
```

`#my-map`에서 `#travel`로 바로 돌아갈 때는 `active`가 바뀌지 않는다. 이때는 `homeStale`일 때만 `refresh()`를 1번 부르고 `false`로 되돌린다. Hub의 `recordsChanged`도 여행 보기나 숨은 상태에서는 `markStale()`(값을 `true`로)만 부른다.

### 2.5 이동 표

"묻는다"는 App의 떠나기 확인 창이다. 확인하면 진행하고, 취소하면 해시와 화면이 그대로다.

| 이동 | 여행 선택·필터 | 카메라 | 카드·메뉴·재생 | 초안(저장 전 장소) | 열린 편집기·대화상자 | 해시·요청 |
|---|---|---|---|---|---|---|
| `#travel` → `#my-map` (버튼·주소·뒤로) | 전체 여행. 여행 표시 요청이 있으면 그 여행 | 고른 범위에 맞춘다 | 선택·카드·검색 결과·메뉴를 닫는다. 목록은 열림 상태를 지키고 탭은 `기록` | 묻는다. 확인하면 지운다. Home이 다시 묻지 않는다 | 도크·경로 편집에 쓰던 내용이 있으면 묻는다. 확인하면 닫는다 | 기록 1칸. my-map 요청 0번, portfolio 1번 |
| `#my-map` → `#travel` | 버린다. 다음에 들어오면 전체 여행부터(지금과 같다) | 그대로 둔다 | 재생을 끝내고 조작판을 닫는다. 전체 보기의 필터·표시 모드·개인 지도·목록 탭은 떠날 때 값 | 묻는다. 확인하면 지운다 | TW 대화상자는 자기 확인을 거쳐 닫힌다 | 기록 1칸. `homeStale`이면 전체 새로고침 1번 |
| `#my-map` 바로 열기 | 전체 여행 | 여행 자료 전체에 처음 한 번 맞춘다 | 저장한 보기는 받아 두기만 한다 | — | — | 약 7번(옛 화면은 2번). 뒤에 `#travel`로 가면 저장한 보기를 그때 한 번 적용하고 맞춘다 |
| `#public-trips` 열기 | `#my-map`과 같다 | 같다 | 같다 | 같다 | 같다 | 주소는 `#public-trips` 그대로 |
| 지도 → 설정(`⋯`의 여행 정보·기록 목록·경로·새 여행) | 지킨다 | 지킨다 | 메뉴·사진 시트 닫음, 재생 일시정지, 선택은 지킨다 | Home이 `closeDraft()`로 먼저 묻는다. 취소하면 이동하지 않는다. 초안에서 새 여행을 만들 때는 지우지 않는다 | — | 해시 그대로 |
| 설정·사진·지출 → 지도(완료, 닫기, `기록 지도` 카드) | TW가 고른 여행. 고르지 않았으면 전의 여행 | 여행이 바뀌었으면 맞추고, 아니면 그대로 | 조작판은 멈춘 채 다시 보인다 | 새 여행을 만들고 왔으면 초안이 새 여행을 고른 채 있다 | 설정의 쓰던 내용은 TW가 전처럼 묻는다 | 해시가 `#travel-money`여도 지도가 보인다. my-map 요청 1번 |
| `#my-map` ↔ `#travel-log`·`#photo-album`·`#travel-money` | 지킨다(TW가 같은 것이다) | 지킨다 | 위 두 줄과 같다 | 묻는다 | 묻는다 | 기록 1칸 |
| 달력·가계부의 `지도에서 보기`(`sourceType: 'map'`) | 요청한 여행 | 그 여행에 맞춘다 | 카드·재생 닫음 | 이동 전에 묻는다 | — | 해시는 App이 정한 `#travel-money`. 요청 token은 1번만 쓴다 |
| `photo-editor` 요청 | 요청한 여행 | 그 여행에 맞춘다 | 〃 | 〃 | 지도 위에 기록 편집 대화상자가 열린다 | 〃 |
| `memory`·`route`·`plan` 요청 | 요청한 여행을 기억한다 | — | Home은 숨는다 | 〃 | 설정 화면이 열린다 | 〃 |
| 저장한 장소 요청(`placeFocusRequest`) | — | — | `#travel` 도크에 내 장소 | 묻는다 | — | 지금과 같다 |
| 고른 여행을 지움 | my-map과 여행 목록을 다시 받은 **뒤** 둘 다에 없으면 전체 여행. `selectPlan('')` | 전체에 맞춘다 | 그 여행의 카드·재생·사진 시트를 닫는다 | 초안의 저장할 곳이 그 여행이면 `내 장소만` | — | 자료가 오기 전에는 판단하지 않는다 |
| 사용자 바뀜·로그아웃 | 비운다 | 처음 상태 | 모두 닫는다 | 묻지 않고 지운다(남의 자료를 남기지 않는다) | TW는 `:key`로 새로 만들어진다 | 앞 사용자의 늦은 응답을 버린다 |
| 가져오기·편집 저장(`reloadKey`) | TW가 저장한 여행을 고른다 | 여행이 바뀌었으면 맞춘다. 같으면 그대로 | 고른 기록이 없어졌으면 카드를 닫는다 | 지킨다 | 대화상자는 TW가 닫는다 | my-map 요청 1번 |

떠나기 확인(`calen-route-leave-guard`)은 앱 전체에 값이 하나다. 마지막에 보낸 쪽이 이긴다. 그래서 규칙은 이렇다. 초안이 있으면 TW 화면으로 가기 전에 Home이 먼저 묻고 `active: false`를 보낸다. 새 여행 만들기만 예외다. 이때는 TW에서 돌아온 뒤 초안이 남아 있으면 Home이 `active: true`를 다시 보낸다.

## 3. 여정 재생

### 3.1 자리

| 화면 | 조작판 자리 | 크기 |
|---|---|---|
| 데스크톱 | 오른쪽 아래. `MapSheet`(`side="bottom-right"`, `size="card"`)를 캔버스 `sheet` 슬롯에 | 너비 360px 이하, 높이 240px 이하 |
| 휴대폰 | 화면 아래 시트 | 높이 200px 이하. 남는 지도 높이는 캔버스의 45% 이상 |
| 전체 화면 | 같은 자리. 캔버스 안에 있으므로 그대로 보인다 | 같다 |

패널의 `fullscreen-controls` 슬롯은 이 배치에서 쓸 수 없다. 조작판을 두 번 만들지 않는다. `MapSheet`가 `[data-map-sheet]`, 높이 변수, 펫·금액 컨트롤 알림을 처리한다. 출처 표시는 가리지 않는다.

```
TripPlaybackBar.vue  (MapSheet + TravelJourneyPlaybackControls)
  props: TravelJourneyPlaybackControls의 props와 같은 이름을 그대로 넘긴다
  emits: select-day, toggle, speed-change, route-follow-change, close
  expose: focus()
  시트 이름: "여정 재생"   컨트롤 이름: 기존 "여행 여정 재생" 유지
```

### 3.2 시작할 때

1. `여정 재생`은 `tripTagged`에 사진이 있는 날이 없으면 비활성(`playDisabled`)이다.
2. 초안이 있으면 `closeDraft()`로 묻는다. 취소하면 시작하지 않는다.
3. 닫는 것: 목록, 장소 카드, 사진 시트, 검색 결과, 모든 메뉴, 내 지도 관리, 도크, 위치 고르기. 목록이 열려 있었는지는 기억한다.
4. 고른 날이 있으면 그날, 없으면 사진이 있는 첫날을 고르고 재생한다. 표시 모드는 `핀`이 된다. 전의 표시 모드를 기억한다.
5. 초점은 조작판의 재생/일시정지 버튼으로 간다.

장소 카드의 `여정 재생`(`#travel`에서)은 Hub가 처리한다. `playRequest = { token, planId }`를 만들고 해시를 `my-map`으로 바꾼다. 여행 선택은 지금의 `openAdvancedPlayback` 방식(`sourceType: 'map'` 요청)을 쓴다. Home은 여행이 맞고 자료가 온 뒤 1번만 시작하고 `play-request-consumed`를 보낸다. 해시 이동을 취소하면 1초 뒤 요청을 버린다. `여행 보기`는 선택만 하고 재생하지 않는다.

### 3.3 재생하는 동안

| 일 | 결과 |
|---|---|
| 빈 지도 누름 | 일시정지하고 말풍선을 닫는다. 저장 카드는 열지 않는다. 조작판이 열려 있는 동안 `enablePickLocation`은 `false` |
| 핀 누름 | 일시정지하고 그 사진으로 재생 위치를 옮긴다(`selectJourneyPhoto`). 카드는 열지 않는다. 이어서 누르면 그 사진부터 재생 |
| 말풍선 사진 누름 | 일시정지하고 큰 사진을 연다. 닫으면 멈춘 상태 |
| 말풍선 X | 말풍선만 숨긴다. 재생은 계속. 다음 사진에서 다시 나온다 |
| 지도 끌기·확대 | 재생은 계속. 다음 사진에서 카메라가 다시 움직인다 |
| Escape | 큰 사진 → 메뉴 → 조작판(일시정지하고 닫음) → 전체 화면. 한 번에 하나 |
| 조작판 닫기(X) | 일시정지, 재생 전 날짜와 표시 모드로 돌아감, 카메라 그대로, 열려 있던 목록은 다시 연다(데스크톱만), 초점은 `여정 재생` 버튼 |
| 목록·추가·보기 메뉴 누름 | 메뉴는 열린다. 재생은 계속. 목록이나 추가를 고르면 조작판을 먼저 닫는다 |
| 여행·국가·지역 바꿈 | 일시정지. 고른 날이 새 범위에 없으면 날짜를 풀고 맞춘다 |
| 다른 탭·화면으로 감 | 일시정지. 돌아오면 조작판이 멈춘 채 있다. 스스로 다시 재생하지 않는다 |
| 자료 새로고침 | 고른 날과 사진이 남아 있으면 계속. 날이 없어지면 멈추고 날짜를 푼다 |
| 전체 화면 켬·끔 | 계속 재생 |
| 마지막 사진 | 다음 날이 있으면 기존 규칙대로 자동 전환, 없으면 완료 |
| `prefers-reduced-motion` | 조작판을 여닫는 움직임만 없앤다. 카메라는 사용자가 재생을 눌러 움직이는 것이라 옛 화면과 같다 |

### 3.4 연결

```js
// RecordMapHomeWorkspace.vue — 한 번만 만든다
const playback = useTravelJourneyPlayback({
  photos: () => tripTagged.value.photoPins,
  markers: () => tripTagged.value.markers,
  routes: () => tripTagged.value.routes,
  active: () => props.active && tripView.value,
  focusTarget,                         // Home이 이미 쓰는 ref. 새로 만들지 않는다
  displayMode: tripDisplayMode,
  resolvePhotoLeg: (...args) => mapCanvas.value?.prepareJourneyLeg(...args),
  cancelPhotoLeg: () => mapCanvas.value?.cancelJourneyLeg(),
  resetSelection: clearSelection,
  clearPlaybackDetails: () => { closeViewer(); closeCard() },
  requestFit: () => nextTick(fitMap),  // fitRequestKey는 사용자가 지도를 움직였으면 무시된다
})
// isFullscreen은 넘기지 않는다(기본값 사용)

// UnifiedRecordMapCanvas.vue
journeyPhotoId: { type: [String, Number], default: null }
journeyPlaybackActive: { type: Boolean, default: false }
// 두 prop을 패널로 넘기고 defineExpose에 추가
prepareJourneyLeg: (...args) => panel.value?.prepareJourneyLeg(...args),
cancelJourneyLeg: () => panel.value?.cancelJourneyLeg(),
```

- 캔버스에 주는 `journeyPhotoId`는 `activeJourneyPhotoId`(예: `myTrips:9001`)다. 패널이 받는 `photoPins[].mediaId`와 같은 모양이어야 말풍선이 나온다.
- `focusTarget`을 재생용과 화면용 둘로 나눠 바꿔 끼우지 않는다. 바꾸는 순간 옛 위치로 지도가 날아간다.
- `clearSelection`과 `clear-selection` 이벤트는 다르다. 지도에서 온 이벤트는 새 `onClearSelection()`이 받아 조작판이 열려 있으면 `pauseJourneyPlayback()`을 먼저 부른다.
- `handleJourneyDayChange`는 늘 선택을 지우고 지도를 맞춘다. 조작판을 닫을 때는 카메라를 지켜야 하므로 이때만 `requestFit`을 건너뛴다(`let skipFit = true` 같은 표시 하나).

## 4. 단계

### 4.0 모든 단계의 규칙

**스위치.** C1a에서 `lib/recordMapTripView.js`에 넣고 C3a에서 지운다.

```js
// 여행 보기 합치기가 끝날 때까지 테스트에서만 켠다.
export const tripViewEnabled = () => typeof window !== 'undefined' && window.__calenTripView === true
export const isTripRoute = route => TRIP_ROUTES.includes(route)
```

테스트는 `page.addInitScript(() => { window.__calenTripView = true })`로 켠다. 주소·저장소·설정으로 켜는 길은 만들지 않는다. 스위치가 꺼져 있으면 `#my-map`은 옛 화면이고, 어느 단계를 커밋해도 사용자가 잃는 기능이 없다.

**크기.** S는 파일 1~3개의 작은 수정, M은 제품 코드 약 150~300줄, L은 300줄 이상. 줄 수는 어림이다.

| 단계 | 크기 | 사용자에게 보이는 변화 | 앞 단계 |
|---|---|---|---|
| C1a Home 살려 두기 | M | 다른 화면을 다녀와도 지도 위치·필터·목록이 남는다. 전에는 저장한 보기로 돌아갔다 | 3C, 4D 완료 |
| C1b 전체 폭 `내 장소` 정리 | M (대부분 테스트) | 위쪽 버튼 줄이 없어짐 | C1a |
| C2a 여행 보기 기본 | L | 없음(스위치) | C1a |
| C2b 필터·요약·목록 | M | 없음 | C2a |
| C2c 사진 | M | 없음 | C2a |
| C2d 재생 | M~L | 없음 | C2a, C2c |
| C3a 바꾸기 | M (대부분 테스트) | `#my-map`이 새 화면 | 모두 |
| C3b 지우기 | S~M | 없음 | C3a |

옛 계획의 C1은 2개, C2는 4개, C3은 2개로 나눴다. C2를 한 번에 하면 너무 크다. C2b와 C2c는 순서를 바꿔도 되지만 같은 파일(Home)을 고치므로 **동시에 하지 않는다**. 가장 위험한 곳은 C2a와 C2d다.

**소유 파일.** `RecordMapHubWorkspace.vue`, `RecordMapHomeWorkspace.vue`, `UnifiedRecordMapCanvas.vue`, `TravelMyMapClusterPanel.vue`, `TravelWorkspace.vue`, `App.vue`, `TravelMyMapWorkspace.vue`, `TravelMyMapInspectorPanels.vue`, `record-map/TripToolbar.vue`, `record-map/RecordListPanel.vue`, `record-map/PlaceCard.vue`, `lib/recordMapView.js`, `lib/recordMapTripView.js`, `lib/recordMapList.js`, `style.css`, 5절에 나오는 테스트. 새 파일은 `record-map/TripPhotosSheet.vue`, `record-map/TripPlaybackBar.vue`, `e2e/trip-view.spec.js`뿐이다.
`unified-map-zoom-regression.spec.js`는 고치지 않는다.

**단계마다 확인.** 단위 테스트 전부, 빌드, 4.x절의 스펙, 그리고 `unified-map-*`, `unified-record-map`, `map-*`, `trip-view`. 계획 3절에 적힌 원래 실패 말고 새 실패가 없어야 한다. 화면은 1440x900과 390x844, 두 테마, 보통·전체 화면으로 본다.

### 4.1 C1a — Home을 살려 두기

파일: Hub, Home, 패널, TW, `recordMapTripView.js`, 새 `trip-view.spec.js`.

1. Hub: 2.3절의 `homeMounted`, `homeVisible`, `tripState`, `travelRef`. 이 단계에서는 `mode`가 남아 있다. 그래서 `onHome = route === 'travel' && mode === 'home'`, `tripShown`에는 `mode === 'travel'` 조건을 더하고, 전체 폭 TW도 지금처럼 `mode === 'travel'`일 때만 만든다. C1b에서 이 조건들이 없어진다. Home을 `v-if="mode === 'home'"`에서 빼고 전체 폭 화면들과 나란히 둔다. `refreshHome()`은 Home이 숨어 있으면 `markStale()`을 부른다(defineExpose에 추가).
2. Home: `active` prop, `data-active`, 2.4절 전부. `view`·`trip` prop은 받기만 한다.
3. 패널: `handleViewportEnd`, `queueMapResize`에 크기 0 검사.
4. TW: 2.2절 전부. 이 단계에서 `externalMap`은 스위치 값이므로 사용자에게는 `false`다.
5. `isTripRoute`, `tripViewEnabled`.

새 테스트(`trip-view.spec.js`, 스위치 없이 1~6, 켜고 7):

1. `#travel`에서 지도를 옮기고 `#travel-money`에 갔다가 돌아오면 `.leaflet-container`가 같은 요소이고 중심이 화면에서 2px 안, 확대 값이 같다.
2. `#travel-money`에 있는 동안 창 크기를 바꾸고 창 초점을 옮겨도 `/record-map/viewport`, `/record-map/home/shared-trips`, `/record-map/overview` 요청이 0번이다.
3. 보기 메뉴를 연 채 이동해도 휴대폰에서 펫이 보인다. 설정 화면의 Escape가 자기 할 일을 한다. `document.body.style.position`이 `fixed`가 아니다.
4. 숨어 있을 때 `.main-shell--standalone`의 `max-width`가 `none`이 아니다.
5. `#travel-log`로 바로 들어오면 `/travel/my-map`과 `/record-map/map` 요청이 0번이다.
6. `#travel-money`에 있는 동안 모의 여행 이름을 바꾸고 돌아오면 새 이름이 보인다.
7. 스위치를 켜면 `#my-map`에서 Home이 보이고, `#travel` ↔ `#my-map`에서 `.leaflet-container`가 같은 요소다. 설정 화면으로 가면 Home이 숨는다. `#travel-money`에서 `기록 지도` 카드를 누르면 해시는 그대로이고 Home이 보인다.

통과 기준: 위 7개. 스위치가 꺼진 기존 스펙은 고치지 않고 통과한다.

### 4.2 C1b — 전체 폭 `내 장소`와 위쪽 버튼 줄 정리

파일: Hub, `recordMapView.js`, `recordMapView.test.js`, `record-map.spec.js`, `map-home-view.spec.js`, `map-overlap.spec.js`, `amount-privacy-modal-control.spec.js`.

1. Hub에서 `mode`, `requestedMode`, `record-map-mode-switch`를 지운다. 전체 폭 `RecordMapWorkspace`·`RecordSharingWorkspace` 가지도 지운다. 두 화면은 `#travel` 도크에만 있다.
2. `changeMode(value)`는 `openDock(value)`와 `closeDock()`으로 나눈다. 쓰던 내용 확인은 그대로 둔다. `focusMode`는 `#travel`이 아닐 때 온 장소 요청이면 해시를 `travel`로 바꾸고 도크를 연다. App은 이미 장소 요청에 `#travel`을 쓴다. 요청 token은 1번만 쓴다.
3. `#travel`이 아닌 화면의 맨 위에 `<a class="button record-map-home-link" href="#travel">기록 지도로</a>` 하나. 떠나기 확인은 App이 한다. 옛 여행 지도 위에도 이 단계 동안 보인다.
4. `hubModeForRoute`, `hubHashForMode`를 지운다. 단위 테스트는 `isTripRoute`로 바꾼다: `my-map`·`public-trips`는 참, `travel`·`travel-log`·`photo-album`·`travel-money`는 거짓.
5. `RecordMapWorkspace.vue`의 전체 폭 가지는 이제 쓰이지 않는다. 지우지 말고 보고한다(계획 11절 선택 작업).

테스트는 5.2절. 새 테스트: 여행 화면 4곳(`#my-map`, `#travel-log`, `#photo-album`, `#travel-money`)에서 `기록 지도로`를 누르면 `#travel`이 열린다. 휴대폰에서 이 링크의 높이는 44px 이상이다.

통과 기준: `record-map-mode-switch` 검색 0건. `#travel`에서 내 장소·여행 관리·공유받은 여행이 모두 도크로 열린다. 공유 배지 숫자가 보인다.

### 4.3 C2a — 여행 보기 기본

파일: Home, Hub, 캔버스, 패널(제목 한 줄), `TripToolbar.vue`(필요할 때만), `TravelMapPhotoPreview.vue`, `trip-view.spec.js`, `map-quick-add.spec.js`, `map-overlap.spec.js`. **이 단계부터 새 화면은 스위치를 켠 테스트에서만 보인다.**

1. **보기 바꾸기.** `enterTrip()`과 `leaveTrip()`을 만든다. `active`이고 `props.view`가 바뀔 때만 부른다. 2.5절의 처음 두 줄을 그대로 한다. 전체 보기 상태는 건드리지 않는다. 목록 탭·검색어만 `allList = { tab, query }`에 넣었다가 되돌린다.
2. **자료.** 2.3절의 `tripFilter`, `tripTagged`, `tripShownTagged`, `recordData`. 개인 지도 필터는 적용하지 않는다. 여행 보기에서는 `scheduleViewport`와 `loadPlaces`를 부르지 않고, `leaveTrip()` 뒤에 부른다. `errorText`는 여행 보기에서 `trips`, `link`, `save`만 보여 준다. `emptyState`는 `아직 여행 기록이 없습니다. 사진을 추가해 보세요.`와 `사진 추가` 버튼.
3. **저장한 보기.** `initialize()`가 여행 보기에서 시작했으면 저장한 보기를 `savedView`에만 넣고 `savedViewPending = true`. `leaveTrip()`이 적용한다. 여행 보기에서 `현재 보기 저장`, `저장한 보기`, 레이어 체크, 빠른 보기 버튼, `내 지도` 메뉴를 숨긴다(`:map-name="tripView ? null : …"`). 캔버스의 레이어 묶음을 숨기려면 prop `showLayers: { type: Boolean, default: true }`를 더한다.
4. **도구 줄.** 캔버스 `status` 슬롯의 맨 앞(검색 상자 바로 아래)에 `TripToolbar`. `plans = trip.plans`, `planId = 여행 하나면 그 id, 아니면 ''`, `notice = trip.notice`, `selectedRecord = 사진 없는 마커를 골랐을 때만 그 item`.

| TripToolbar 이벤트 | Home이 보내는 것 |
|---|---|
| `select-plan(id)` | `tripFilter.planIds` 변경 → `trip-action selectPlan` → 맞춤 |
| `add-photos({planId,mode,files})` | `openImport`에 받은 값. `planId`가 비면 지금 고른 여행 |
| `open-import`, `open-memories`, `open-record-editor`, `open-routes` | 같은 이름의 TW 함수. 초안이 있으면 먼저 `closeDraft()` |
| `open-setup` | `openTravelManager` |
| `create-travel` | `createTravel` |
| `dismiss-notice` | `dismissNotice` |
| `share` | Home이 `TripShareDialog`를 연다 |
| `play` | C2d. 그 전에는 `playDisabled`를 `true`로 둔다 |

5. **공유 대화상자.** `TripShareDialog`를 `<Teleport defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">` 안에 둔다. 위쪽 도구 상자(`[data-map-overlay]` 묶음) 안에 넣지 않는다. `.app-shell` 밖으로 내보내지도 않는다. `planId`는 체크한 여행 배열 또는 하나.
6. **끌어다 놓기.** 옛 화면의 drag 함수 묶음을 Home의 지도 영역(`.record-map-home__map`)에 옮긴다. 파일이 있을 때만 반응한다. `.gpx`가 하나라도 있으면 `mode: 'all'`, 아니면 `'photos'`. 안내는 `.travel-map-drop-hint` 클래스와 옛 문구를 그대로 쓴다. 재생 중이면 먼저 일시정지한다.
7. **빈 곳 누르기.** 전체 보기와 같은 저장 카드. `PlaceQuickCard`와 `MapAddMenu`의 `defaultPlanId`에 고른 여행 하나를 넣는다. 추가 메뉴의 사진·경로·새 여행은 도크가 아니라 TW로 보낸다. 저장 카드에서 새 여행을 만들면 `awaitingTrip`을 켠 채 `createTravel`로 가고, Hub의 `recordsChanged({kind:'trip'})`가 `tripCreated(id)`를 부른다. 저장 뒤 장소는 여행 보기에 안 보일 수 있으므로 `‘…’에 저장했습니다.` 알림을 띄우고 `refreshTrips()`를 부른다.
8. **자세히 보기.** `openSelection()`이 여행 보기에서는 `open-travel` 대신 `trip-action`을 쓴다: 마커·사진 → `openRecordEditor({ planId, recordId: sourceRecordId })`, 경로 → `openRoutes({ planId, routeId: sourceId, routeDate })`. 가계부 사진은 C2c.
9. **돌아가기.** 여행 보기에서 `shares` 슬롯의 버튼을 `기록 지도`(`#travel`로 가는 링크)로 바꾼다. 전체 보기에서는 지금의 `공유받은 여행`이다.
10. **여행 바꾸면 맞추기.** 하나면 `fitTrip(planId)`, 전체·여러 개면 `mapCanvas.fitAll()`. `fitKey`를 올리는 방법은 쓰지 않는다. 사용자가 지도를 움직인 뒤에는 듣지 않는다. 좌표가 없는 여행이면 카메라를 두고 `이 여행에는 아직 위치가 있는 기록이 없습니다.`를 보여 준다.
11. **다시 불러오기.** `trip.reloadKey`가 바뀌면 `refreshTrips()`. 새로 저장한 여행이 목록에 오기 전에는 "없는 여행" 판단을 미룬다(`plansLoaded`와 my-map 응답이 모두 온 뒤).
12. **핀 이름.** 저장 전 핀의 도움말 `검색 후보 새 · …`를 `새 장소 · …`로 바꾼다. 고칠 곳: 패널 `renderClusters`의 `title`(`searchResultNumber === '새'`이면), `TravelMapPhotoPreview.vue`의 같은 문구, Home의 `keepDraftVisible`·`onMapDoubleClick`에 있는 `[title^="검색 후보 새"]`와 `startsWith`, 두 스펙. 다섯 곳을 **같은 커밋**에서 바꾼다. 하나만 바꾸면 핀이 카드 뒤에 숨는다. 숫자 후보(`검색 후보 1`)는 그대로다.

새 테스트(스위치 켬): 직접 진입, `#travel`에서 갔다가 뒤로 가기(전체 보기의 필터·표시 모드·목록 탭이 같음), 여행 고르기와 맞춤, 알 수 없는 여행 id, 도구 줄의 동작마다 열린 화면과 넘어간 여행, 사진·GPX 놓기, 알림 닫기, 공유 대화상자와 초점, 초안이 있을 때 이동 확인 1번, 초안 → 새 여행 → 돌아옴, 저장한 보기 유지, 달력·가계부 요청.

통과 기준(측정):
- 390x844에서 지도 위쪽 y ≤ 128, 아래쪽은 화면 끝에서 8px 안. 검색 상자부터 도구 줄 아래까지(알림 제외) 캔버스 높이의 25% 이하. 도구 줄의 버튼과 select는 모두 화면 안, 높이 44px 이상.
- 위 두 화면 크기에서 도구 줄·목록 버튼·출처 표시·금액 컨트롤·펫의 사각형이 서로 겹치지 않는다.
- `#my-map`에서 필터·표시 모드를 바꾸고 `#travel`로 돌아올 때까지 `PUT …/layout-settings/…` 0번.
- `reloadKey`가 바뀐 뒤 지도 중심 이동 2px 이하, my-map 요청 1번.
- 모든 요청 주소와 본문에 `myTrips:`와 `myTrips%3A`가 0건.

### 4.4 C2b — 필터, 요약, 목록

파일: Home, 캔버스(슬롯만), `RecordListPanel.vue`, `recordMapList.js`, `recordMapList` 단위 테스트, `record-list-panel.spec.js`, `trip-view.spec.js`.

1. **보기 메뉴.** 캔버스 `filters` 슬롯에 여행 보기 전용 묶음: 요약, `여행` 체크 목록(`tripFilterOptions(trips, trip.plans).plans`, 이름과 개수), `국가`, `지역`. 선택지는 **거르지 않은** `trips`로 만든다. 요약은 `tripStats(tripRowsAll)`. 날짜는 넣지 않는다. 거리는 소수 둘째 자리.
2. **규칙.** 여행 체크가 0개면 전체, 1개면 `selectPlan(planId)`, 2개 이상이면 `selectPlan('')`. `planId`가 없는 이름뿐인 여행(`name:…` 키)도 체크할 수 있다. 이때 `planIds`에는 key를 넣고 `selectPlan('')`을 보낸다. 국가를 바꾸면 그 국가에 없는 지역 선택은 푼다. 국가·지역은 그곳에 기록이 하나라도 있는 여행 **전체**를 남긴다(`tripViewFilter`가 한다). 자료가 바뀌어 없어진 선택은 뺀다. 거를 때마다 지도를 맞추고, 고른 것이 안 보이면 카드를 닫는다.
3. **상태 줄.** 필터가 있으면 `여행 2개 · 대한민국 · 부산만 표시 중`과 `필터 초기화`. 여행 하나만 골랐을 때는 도구 줄에 이미 보이므로 띄우지 않는다. 휴대폰에서는 한 줄로 자르고 전체 문장은 `title`에 둔다.
4. **목록.** 여행 보기의 탭은 `기록 | 경로`.

```js
// recordMapList.js
export const TRIP_LIST_TABS = Object.freeze(['records', 'routes'])
export function tripRecordRows(rows, { query } = {})   // rows = tripShownTagged. 마커 + 마커가 없는 사진 묶음
// → [{ kind:'marker'|'cluster', id, title, secondary:'여행 이름 · 2026.10.02', thumbnail, raw }]
export function tripRouteRows(rows, plans, { query } = {})
// → 여행마다 { kind:'heading', id:'plan:90', title, secondary:'10.02–10.04 · 경로 3개 · 12.34km · 18,200걸음' }
//   뒤에 { kind:'route', id, title, secondary:'10.03 · 4.20km · 1시간 5분 · 6,000걸음', raw }
export function selectionKey(selection, { tripView = false } = {})   // 여행 보기에서는 기록·경로 행을 가리킨다
```

   여행 묶음은 마지막 날짜가 늦은 순, 같으면 이름순. 경로는 날짜가 늦은 순. 날짜가 없으면 `날짜 정보 없음`. 검색으로 경로가 다 빠진 여행의 머리 줄은 숨긴다.
5. **`RecordListPanel` prop.** `tabs: { type: Array, default: () => LIST_TABS }`, `manageItems: { type: Array, default: 기존 세 항목 }`(`{ label, event, value }`). `heading` 행은 `<h3>`이고 누를 수 없다. 화살표 이동에서 건너뛴다. 개수는 `counts`를 쓰므로 머리 줄이 개수에 들어가지 않는다. 여행 보기의 관리 항목: `기록 목록·편집`, `경로 관리`, `새 여행 만들기`. 빈 문구는 `현재 보기 기준에 맞는 기록이 없습니다.` / `… 경로가 없습니다.`
6. 행을 누르면 지도에서 고르고 그 위치로 간다(`selectRow` 확장). 전체 보기의 목록 요청(`loadPlaces`)은 여행 보기에서 부르지 않는다.

통과 기준: 단위 테스트로 정렬·개수·거리 합·검색·머리 줄 숨김. e2e로 여행 2개 체크 → 핀 수가 두 여행의 합, `여행 선택`은 `전체 여행`, `필터 초기화` 뒤 원래 핀 수. 국가 → 지역 순서로 골랐을 때 핀 수가 `tripViewFilter` 결과와 같다. 보기 메뉴는 390x844에서 화면 안에서 스크롤되고 출처 표시를 가리지 않는다. `record-list-panel.spec.js`의 기존 테스트는 고치지 않고 통과한다.

### 4.5 C2c — 사진

파일: 새 `TripPhotosSheet.vue`, Home, `PlaceCard.vue`(필요할 때만), `trip-view.spec.js`.

```
TripPhotosSheet.vue — MapSheet, label="묶음 사진"
  props: summary(묶음 원본), photos, totalCount, loading, loadingMore, canLoadMore, error,
         selectedPhotoId, savingId
  emits: select-photo(photo), more, set-representative(photo), retry, close
  expose: focus()
```

1. 여행 보기에서 묶음 카드의 `사진`과 묶음 말풍선을 누르면 `openTripCluster(item, mediaId)`. 사진 핀을 누르면 지금처럼 말풍선과 카드가 나오고, 말풍선을 누르면 큰 사진이 열린다.
2. `openTripCluster`는 `fetchTravelMyMapPhotoCluster(sourceClusterId, { page: 0, size: 12, focusMediaId: sourceMediaId })`를 부른다. 더 보기는 `page + 1`, `focusMediaId` 없음, 이미 있는 사진은 뺀다. 한 번 실패하면 한 번만 다시 부르고 그래도 실패하면 문구와 `다시 시도`.
3. 응답의 사진 id는 숫자다. 지도 id와 맞추려면 `myTrips:`를 붙인 `mediaId`와 원본 `sourceMediaId`를 함께 만든다. 이 변환은 함수 하나(`tagClusterPhoto(photo, cluster)`)에만 둔다.
4. `대표 사진으로 지정` → `updateTravelMyMapPhotoClusterRepresentative(sourceClusterId, sourceMediaId)` → `refreshTrips()`. 저장 중에는 모든 지정 버튼을 막는다. 실패하면 시트 안에 문구. 새로고침 뒤 묶음 id가 없어졌으면 같은 대표 사진이 든 묶음을 찾고, 없으면 시트를 닫는다.
5. 큰 사진의 두 범위. **전체**: 말풍선에서 열면 지금 보이는 모든 사진을 촬영 시각 순으로(`sortTravelJourneyPhotos`, 고른 날이 있으면 그날만). 대표 지정 버튼 없음. **묶음**: 시트에서 열면 그 묶음의 사진만. `showRepresentativeAction`을 켠다. 끝에 다다르면 더 불러온다.
6. 큰 사진의 `수정`: `recordType`이 `MEMORY`이고 `planId`가 있으면 `openRecordEditor`, 아니면 `openPhotoEditor(photo)`. 넘기는 `recordId`, `planId`는 원본 값이다. `사진 추가`는 `MEMORY`에만.
7. 이전/다음을 누르면 재생을 멈추고 지도에서 그 사진을 고른다.
8. 휴대폰에서는 카드와 시트를 함께 띄우지 않는다. 시트를 닫으면 카드로 돌아가고 초점은 카드의 `사진` 버튼.

통과 기준: 요청 주소가 정확히 `/api/travel/my-map/photo-clusters/<숫자>`와 `…/representative`다. 13장짜리 묶음에서 `12/13장` → 더 불러오기 → `13/13장`, 단추가 사라진다. 대표 지정 뒤 my-map 요청 1번, 지도 위치 그대로. 가계부 사진의 `수정`은 가계부 편집 화면을 연다. Escape: 큰 사진 → 시트 → 카드.

### 4.6 C2d — 재생

파일: 캔버스, Home, Hub, 새 `TripPlaybackBar.vue`, `trip-view.spec.js`.

1. 3.4절의 캔버스 prop·공개 함수, composable 연결.
2. `TripPlaybackBar`, 3.2절 시작 규칙, 3.3절 표 전부.
3. Hub `openAdvancedPlayback(target)`이 `playRequest`도 만든다. Home이 이미 여행 보기면 해시를 바꾸지 않고 바로 시작한다.
4. 큰 사진의 재생 버튼과 속도(`toggle-journey-playback`, `journey-speed-change`)를 `journeyPlaybackState`에 연결한다. 재생을 켜면 큰 사진을 닫는다.
5. `TripToolbar`의 `playDisabled`를 실제 값으로.
6. 공개 여행 화면(`TravelPublicMapShareWorkspace.vue`)은 건드리지 않는다.

테스트: 시간은 `page.clock`이나 가장 짧은 속도로 다룬다. 시작·일시정지·이어서·속도·다음 날 전환·3.3절의 각 줄. 특히 (a) 재생 중 빈 곳 누름 → 저장 카드 없음, 말풍선 없음, 일시정지 (b) 재생 중 설정으로 갔다가 돌아옴 → 멈춘 채 같은 사진 번호 (c) 재생 중 `reloadKey` 변경 → 계속 (d) 조작판을 닫은 뒤 표시 모드가 전 값, 중심 이동 2px 이하 (e) 화면을 떠난 뒤 10초 동안 지도 이동 없음, 콘솔 오류 없음 (f) `#travel` 카드의 `여정 재생` → `#my-map`에서 1번만 시작 (g) 마지막 사진 뒤 완료.

통과 기준: 3.1절 크기. 조작판이 출처 표시·확대 버튼·금액 컨트롤과 겹치지 않는다(보통·전체 화면, 두 크기). 재생 코드는 `useTravelJourneyPlayback.js` 한 곳에만 있다.

### 4.7 C3a — 새 화면으로 바꾸기

파일: `recordMapTripView.js`(스위치 삭제), Hub, TW, `App.vue`, `fixtures/travelMock.js`, 5.1절의 스펙.

1. `tripViewEnabled`를 지우고 Hub·TW에서 늘 켠 것으로 쓴다. TW의 `externalMap` prop은 `embedded`와 구별하려고 남긴다. TW가 옛 화면을 부르는 줄은 C3b에서 지운다.
2. `App.vue`의 `featureItems`와 `routeMeta`에서 `my-map`의 `내 지도`를 `기록 지도`로. `travelRouteKeys`와 `resolveRouteState`는 줄이지 않는다.
3. `기록 지도로` 링크는 여행 지도가 보일 때 숨긴다. 지도 안에 `기록 지도` 버튼이 있다.
4. `travelMock.js` 도움 함수를 바꾼다. 스펙 본문보다 먼저 한다.

```js
openMap        : /#my-map → getByRole('heading', { name: '내 여행 지도' })가 toHaveCount(1) → '여행 선택' select 값 확인
openTripMenu   : button '여행 메뉴' 누르기(이미 열렸으면 그대로)
openImport     : openTripMenu → '＋ 사진·GPX·장소 추가' → dialog '여행에 추가'
openLegacyList : openTripMenu → '기록 목록·편집' → heading '장소·사진 목록'
```

5. `trip-view.spec.js`에서 스위치를 켜는 줄을 지운다.

통과 기준: 5.1절 전부 통과. 계획 7.5절 1~4번. 직접 `#my-map` 진입의 GET은 8번 이하. 스위치 이름 검색 0건. 문제가 생기면 이 커밋 하나를 되돌리면 옛 화면으로 돌아간다. 그래서 **C3a와 C3b를 한 커밋에 넣지 않는다**.

### 4.8 C3b — 옛 화면 지우기

1. 1.1절 표의 각 줄에 통과한 테스트 이름을 적는다. 빈 줄이 있으면 지우지 않는다.
2. `TravelMyMapWorkspace.vue`와 TW의 import를 지운다. `travel-map-display-modes`와 `mobile-usability`의 `private` 마운트를 먼저 옮긴다(5.1절).
3. `TravelMyMapInspectorPanels.vue`는 `TravelPublicTripsWorkspace.vue`도 쓴다. 그 파일은 지금 어디에서도 열리지 않지만 이번 범위가 아니다. 그래서 **둘 다 남기고** 계획 11절에 넣을 것을 보고한다.
4. `style.css`에서 옛 화면만 쓰던 규칙을 지운다. 후보: `.travel-my-map-header*`, `.travel-overview-map-panel`, `.travel-route-plan-*`, `.travel-map-advanced`, `.travel-map-workbench`, `.travel-map-filter-*`, `.travel-map-mode-switch`. 클래스마다 `src`와 `e2e`에서 0건인지 먼저 찾는다. 남길 것: `.travel-unified-shell`, `.travel-map-share-exclusion-*`, `.travel-map__toolbar-group--journey`, `.travel-journey-controls`, `.travel-map-trip-select`, `.travel-map-import-notice`, `.travel-map-selected-record`, `.travel-map-drop-hint`.
5. `recordMapTripView.test.js`에 있는 옛 필터 사본은 비교용이다. 결과를 값으로 적은 테스트로 바꾸고 사본을 지운다.

통과 기준: `TravelMyMapWorkspace` 검색 0건. 빌드 통과. CSS를 지우기 전후로 공개 여행, 여행 설정, 가계부 화면의 스크린샷을 두 크기·두 테마로 비교해 차이가 없다.

## 5. 테스트 옮기기

### 5.1 C3a·C3b에서 바꾸는 것

"도움 함수만"은 본문을 고치지 않고 `travelMock.js`만 바꿔 통과해야 한다는 뜻이다.

| 파일 | 테스트 | 할 일 |
|---|---|---|
| `travel-import.spec.js` | I1 `… the map refreshes in place`, I2~I5, I6, I7, I9, `mobile browser back respects unsaved import confirmation`, I11, L1~L4, E1, E2 | 도움 함수만. I1에 지도 중심이 2px 안에서 같다는 검사를 더한다. I7은 저장 뒤 `여행 선택` 값이 새 여행 |
| 〃 | I8 `mobile layout keeps the save action reachable …` | 도움 함수만. 대화상자 크기는 바뀌지 않는다 |
| 〃 | I10 `Escape closes an empty dialog and returns focus to the add button` | 초점은 `여행 메뉴` 버튼 |
| 〃 | E3 `a photo-less pin opens the same editor from the selection bar` | `.travel-map-selected-record`가 도구 줄에 있다. 본문은 그대로일 것 |
| 〃 | E1·E2의 `openRecordEditorFromMap` | 마커 → 말풍선 사진 버튼 → 큰 사진 `수정`. 버튼 이름이 `핀 사진 크게 보기`면 도움 함수에서 맞춘다 |
| 〃 | R1 | 해당 없음(`#travel`) |
| `travel-photo-add.spec.js` | P1~P5, P7~P9, P13, P14 두 테마, P15 | 도움 함수만. 여행 설정에서 시작하는 테스트는 그대로 |
| 〃 | P6 `… from the photo viewer …` | 큰 사진을 여는 순서만 |
| 〃 | P10 `dropping a photo on the map …` | 놓는 곳 `.travel-overview-map-panel` → `.record-map-home__map` |
| 〃 | P11 `Escape closes the photo dialog …` | 초점은 도구 줄의 `사진 추가`. 그대로일 것 |
| 〃 | P12 `the phone layout keeps the button, the list and the save action on screen` | `사진 추가`가 첫 화면 안에 있는지 다시 잰다 |
| `photo-orientation.spec.js` | O1, O2, O4 | 도움 함수만. O4의 썸네일은 말풍선이나 시트에서 찾는다 |
| `travel-share-exclusion.spec.js` | `공유에서 제외한 항목은 …` 두 테마 | `여행 메뉴` → `지도 공유` |
| `amount-privacy-modal-control.spec.js` | `a record map dialog docks the control …`, `the control survives its page slot disappearing …`, `the open panel stays readable …` 두 테마 | `#my-map`의 금액 자리가 머리글에서 캔버스 조작 줄로 바뀐다. 찾는 곳만 바꾸고 검사는 유지 |
| `map-overlap.spec.js` | `the amount panel stays usable in record map dialogs`(`#my-map header`), `… on fullscreen maps`(`#my-map fullscreen`), `pin text and counts are readable …` 두 테마, `the travel import save button is free` 두 테마 | 앞의 둘은 캔버스 조작 줄. 핀 테스트는 `보기` → `표시 모드`에서 `핀`. 마지막은 도움 함수 |
| `unified-map-marker-modes.spec.js` | `내 지도는 여행 사진 원본 정보와 … 재생 진입을 제공한다` | `여정 재생` → `#my-map`, `여행 선택` 값 `1`, `.leaflet-container`가 같은 요소, 조작판이 보임 |
| `travel-map-display-modes.spec.js` | `travel photo map uses the full workbench without a place list` | 지운다. 지도 크기는 `trip-view`에서 잰다 |
| 〃 | `private travel map restores thumbnails and switches to grouped count pins` | `trip-view`: 표시 모드 전환 뒤 핀 수와 묶음 개수 |
| 〃 | `private fullscreen journey keeps its card for the configured interval and uses contextual zoom` | 시간·확대는 `panel` 마운트, 화면 흐름은 `trip-view` |
| 〃 | `private pin and cluster open floating preview and anchored card over a full-width map` | 떠 있는 큰 미리보기는 없앤다(1.5절). 말풍선 자리는 `trip-view` |
| 〃 | `private preview resizes by dragging or keyboard and keeps its size after reopening` | `panel` 마운트로. 공개 화면이 이 기능을 쓴다 |
| 〃 | `private Escape closes one layer at a time without leaving the expanded map` | `trip-view`: 1.4절 순서 |
| 〃 | `private floating preview closes on outside click or Escape and pin card opens photo detail` | 닫기는 `panel`, 큰 사진은 `trip-view` |
| 〃 | `private journey speed slider selects each second and retimes active playback` | 속도 칸은 `public`에 남고, 재생 중 바뀜은 `trip-view` |
| 〃 | `public`, `panel`, `editor` 변형 | 그대로 |
| `mobile-usability.spec.js` | `private map pin and popup stay clear of essential controls`(휴대폰 크기마다) | `mountMap('private')` 대신 `#my-map`. `지도 설정`과 `여정과 경로 동시 재생` 영역은 없어진다. 핀·말풍선이 조작판·확대·출처와 겹치지 않는지 잰다 |
| 〃 | `public`과 나머지 | 그대로 |
| `mobile-travel-modal.spec.js` | `mobile travel map and modal interactions`의 3개 | 별도 fixture가 있어야 돌고, `#travel`에서 옛 제목을 찾아 이미 맞지 않는다. 가로 넘침·모달 스크롤 잠금·뒤로 가기 검사만 `trip-view`에 모의 응답으로 새로 쓰고 이 셋은 지운다. 공개 여행 테스트는 그대로 |
| `unit/recordMapTripView.test.js` | 옛 필터 사본과 비교 | C3b에서 값 비교로 |

### 5.2 C1b에서 바꾸는 것 — 전체 폭 `내 장소`에 기대던 테스트

`record-map.spec.js`의 `openPlaceWorkspace`는 `#my-map` → `내 장소`로 들어간다. 이 도움 함수를 지운다. 쓰는 테스트는 14개다.

| 테스트 | 새 자리 |
|---|---|
| `a date-free bookmark is saved without a trip and rendered as a transparent map pin` | 저장은 도크(`openPlaces`), 투명 핀·두 테마·말풍선은 뒤의 기록 지도 |
| `a dated visit and photo can be added to an existing bookmark` | 도크 |
| `record maps never expose travel playback and share the actual travel map theme` | `#travel`에는 재생 조작판과 `TripToolbar`가 없다. `#my-map`에 있다는 검사는 C3a에서 더한다 |
| `fullscreen detail closes one layer and the mobile form stays inside the viewport` | 전체 화면 Escape는 기록 지도, 폼이 화면 안에 있는지는 도크 |
| `saved search covers other pages and list paging does not reload the map` | 기록 지도의 목록. `/record-map/map` 요청 수가 그대로 |
| `location lookup is explicit and saving requires confirmation` | 기록 지도 검색 상자. 저장 전 POST 0번 |
| `repeated map drags and page scrolling do not grow or displace the workspace` | 기록 지도. 같은 수치 |
| `map overlays fit the viewport in FHD and compact mobile and remain inside fullscreen` | 기록 지도. 목록·검색·조작 줄이 캔버스 안 |
| `numbered search pins and real related exits remain visible …` | 번호 핀은 기록 지도, 연관 검색어는 도크의 장소 찾기 |
| `related keyword refinement is explicit and an empty search clears old pins and popup` | 연관 검색어는 도크, 핀 비우기는 기록 지도 |
| `a superseded location search cannot restore stale pins or popup` | 기록 지도. `map-search-box`에 같은 검사가 있으면 그 이름을 적고 지운다 |
| `a Kakao search numbers its pins, credits the provider and fills the new place form` | 기록 지도 검색 |
| `choosing a search result far from the first moves the map there` | 〃 |
| `a rate limited search tells how long to wait and does not fall back` | 〃 |

`openPlaces`(도크)를 쓰는 나머지 테스트는 그대로 둔다.

| 파일 | 테스트 | 할 일 |
|---|---|---|
| `record-map.spec.js` | `shared travel entry is reachable from the record map hub with a pending badge` | `#travel`의 `공유받은 여행` 버튼과 배지 |
| 〃 | `record map modes are deep-linkable and history restores them` | `#travel`, `#my-map`, `#travel-log` 사이의 이동과 뒤로 가기. 버튼 줄 검사는 뺀다. C3a에서 같은 캔버스 검사를 더한다 |
| 〃 | `travel creation starts from the map and returns with the new trip selected`, `periodless travel is saved …`, `converting a dated trip requires confirmation …` | 버튼 줄을 쓰면 여기서 고친다. `새 여행 만들기` 위치가 `⋯`로 바뀌는 것은 C3a |
| `map-home-view.spec.js` | `전체 폭 내 장소 화면에서 … 버튼이 동작한다` 3개 | 버튼 줄이 없다. 4.2절 새 테스트로 대신한다 |
| `map-overlap.spec.js` | `the full width places screen keeps the list button …` 2개 | 화면이 없다. 기록 지도의 목록 버튼 검사가 이미 있는지 확인하고 지운다 |
| 〃 | `the amount panel stays usable … on fullscreen maps` | `내 장소` 부분만 뺀다 |
| `unit/recordMapView.test.js` | `hubModeForRoute`/`hubHashForMode` | `isTripRoute` |

### 5.3 C2a에서 바꾸는 것

`map-quick-add.spec.js`(도움 함수 `draftPin`과 마커를 직접 찾는 한 곳), `map-overlap.spec.js`(새 핀을 찾는 한 곳): `검색 후보 새` → `새 장소`.

### 5.4 확인했고 바꿀 것이 없는 것

`#my-map` 화면을 열지 않는다. 다만 응답을 모의하거나 같은 부품을 쓰므로 **돌리기는 한다**.

`travel-map-pin`, `photo-map-tooltip`, `travel-map-search-privacy`, `smoke`, `trip-share-dialog`(도구 줄을 직접 띄움), `unified-record-map`, `unified-map-fullscreen-controls`, `unified-map-zoom-regression`, `unified-map-pin-anchor`, `map-search-box`, `record-list-panel`, `place-quick-card`, `personal-*`, `route-editor-phone`, `record-map-public`, `t02-*`, `t08-*`, `calendar-*`(어느 것도 `#my-map`을 열지 않는다), `app-theme-audit`, `record-sharing`.

달력에서 오는 요청을 `#my-map`까지 따라가는 테스트는 지금 없다. C2a에서 `trip-view.spec.js`에 새로 만든다.

## 6. 위험과 질문

### 6.1 위험

| 위험 | 드러내는 검사 |
|---|---|
| 숨은 Home이 요청을 보낸다 | `#travel-money`에서 창 크기 변경·창 초점 이동 뒤 기록 지도 요청 0번 (C1a) |
| 숨은 메뉴·시트가 Escape를 삼키거나 펫·스크롤을 막는다 | 메뉴를 연 채 이동 → 설정 화면 Escape, 펫 보임, `body` 고정 아님 (C1a) |
| 숨은 Home의 전체 폭 CSS가 다른 화면에 걸린다 | 설정 화면의 바깥 너비가 전과 같다 (C1a) |
| 다시 보일 때 지도 중심이 밀린다. **브라우저에서 크기가 돌아오는 것만 확인했고 중심은 재지 않았다** | 이동 전후 같은 좌표의 화면 위치 차이 2px 이하 (C1a) |
| 붙인 id가 API로 간다 | 모든 요청 주소·본문에서 `myTrips` 0건. `trip-view.spec.js`의 `afterEach`에 둔다 |
| 여행 보기 값이 저장한 보기를 덮는다 | 여행 보기에서 여러 번 바꾼 뒤 설정 PUT 0번, `#travel` 상태 같음 |
| 포커스 요청을 두 곳이 받거나 두 번 쓴다 | 요청 1번에 대화상자 1개, `*-consumed` 1번. 뒤로 갔다 와도 다시 열리지 않음 |
| 떠나기 확인을 서로 덮어쓴다 | 초안 → 이동 취소 → 초안 있음. 초안 → 새 여행 → 돌아옴 → 이동 → 확인 1번 |
| 재생·맞춤·위치 이동이 카메라를 두고 다툰다 | 재생 중 새로고침·여행 변경·조작판 닫기 뒤 1초 동안 중심 변화가 한 방향이고 콘솔 오류 없음 |
| 떠난 뒤 타이머가 남는다 | 재생 중 `#travel`로 가서 10초 동안 지도 이동 없음 |
| 휴대폰에서 도구가 지도를 가린다 | 390x844와 360x640에서 도구 상자 높이, 카드·조작판을 뺀 지도 높이 45% 이상 |
| 새로 저장한 여행이 "없는 여행"으로 판단돼 선택이 풀린다 | my-map 응답을 portfolio보다 늦추고, 반대로도 늦춰 선택 값 확인 (I7과 같은 흐름) |
| 자료가 많은 계정에서 `#my-map` 첫 화면이 느려진다(요청 2번 → 약 7번) | 요청 수를 잰다. 여행 자료가 오면 다른 응답을 기다리지 않고 그리는지, `/record-map/map`을 3초 늦춰 확인 |
| CSS를 지우다 공개 여행 화면이 바뀐다 | C3b 전후 스크린샷 비교 |
| 3C·4D 결과가 이 문서와 다르다 | 시작 전에 머리말의 이름을 찾는다. 없으면 먼저 이 문서를 고친다 |

확인하지 않은 것: 실제 휴대폰, 화면 읽기 프로그램, 실제 계정의 많은 자료, 실제 검색 서비스. 이 문서를 쓰며 기존 테스트 전체를 돌리지 않았다.

### 6.2 사용자만 답할 수 있는 질문

C1a부터 C2d까지는 답을 기다리지 않고 기본값으로 만든다. 스위치 뒤에 있어서 사용자 화면은 바뀌지 않는다.
2026-12-26에 사용자가 2번에 따로 답하지 않고 남은 작업을 모두 이어서 하라고 했다. 그래서 C3a도 기본값(없앤다)으로 진행하고, 최종 보고에 다시 적는다. 사용자가 "남긴다"고 하면 공개 여행 화면이 쓰는 같은 기능을 새 화면에 연결하는 단계를 하나 더 둔다. 그래서 `TravelMyMapClusterPanel.vue`의 큰 미리보기 코드는 지우지 않는다.

1. **여행 지도에서도 빈 곳을 누르면 장소 저장 카드를 열까?** 지금 여행 지도는 선택만 풀린다. 기본값: **연다**. 기록 지도와 같아지고, 고른 여행이 저장할 곳에 미리 들어간다. 재생 중에는 열지 않는다.
2. **`#my-map` 전체 화면의 큰 미리보기와 크기 조절을 없애도 될까?** 핀 말풍선, 묶음 사진 시트, 큰 사진이 대신한다. 기본값: **없앤다**. 공개 여행 화면에는 남는다.
