# 지도 통합 개편 — 설계 분석과 작업 지시서

- 작성일: 2026-12-24
- 기준 커밋: `cab915ae` (main). 본문의 줄 번호는 모두 이 커밋 기준이다. 줄 번호가 어긋나면 함께 적은 함수·클래스 이름으로 찾는다.
- 대상: 이 문서만 보고 구현하는 개발자. 문서에 정해진 이름·문구·파일 소유 범위를 그대로 쓴다.
- 승인 범위: 사용자가 4단계 전체를 승인했다. 단계는 1 → 2 → 3 → 4 순서로만 진행하고, 앞 단계의 완료 기준을 모두 통과한 뒤 다음 단계를 시작한다.

목차

0. 지켜야 할 규칙
1. 현재 상태 분석
2. 목표 화면과 공통 설계
3. HEAD 테스트 기준선
4. 1단계 — 버그와 겹침 (구조 변경 없음)
5. 2단계 — 통합 검색·추가, 짧은 저장 카드, 이름 정리
6. 3단계 — 목록과 지도 연결, 장소 카드 하나, 여러 개 담기
7. 4단계 — 여행 지도 합치기, 지도 우선 공유 화면
8. 저장된 데이터 호환
9. 위험과 확인할 수 없는 것
10. 테스트 실행 방법
11. 선택 작업 (사용하지 않는 코드)
12. 결정 기록

---

## 0. 지켜야 할 규칙

### 0.1 바꾸면 안 되는 것

1. **백엔드 변경과 DB 마이그레이션은 없다.** 네 단계 모두 기존 API로 구현된다. 필요하다고 느끼면 구현을 멈추고 조정자에게 묻는다.
2. **브라우저가 제3자 서버로 보내는 요청은 지도 타일(OSM, 위성 타일)뿐이다.** 검색어·좌표·이름은 우리 서버(`/api/...`)로만 보낸다. 새 코드에 `nominatim.openstreetmap.org`, `dapi.kakao.com` 문자열이 들어가면 안 된다.
3. **출처 표기(attribution)는 모든 지도에서 항상 보이고 가려지지 않아야 한다.** 검색 결과에는 제공자 문구(`검색: 카카오` / `검색: OpenStreetMap`)를 함께 표시한다.
4. **화면을 바꿔도 지도 캔버스를 다시 만들지 않는다.** 선택, 패널 열기, 개인 지도 변경, 새로고침은 Leaflet 인스턴스를 유지한다. `[data-personal-map-identity]` 검사(`personal-record-map-workspace.spec.js`)가 이를 확인한다.
5. **사용자가 옮긴 지도는 늦게 도착한 데이터 때문에 움직이지 않는다.** 지도를 움직이는 것은 사용자의 명시적 행동(전체 보기, 지도 선택, 목록·핀·검색 결과 선택)뿐이다. `unified-map-zoom-regression.spec.js`는 수정하지 않는다.
6. 작성 중 이탈 확인(`calen-route-leave-guard` 이벤트)과 휴대폰 뒤로 가기(`history.state.__calenModalHistory`, `mobileModalHistory.js`)를 유지한다.
7. 사용자 이름·장소 이름을 Leaflet HTML API(`bindPopup`, `L.divIcon({ html })`)에 문자열로 넣지 않는다. 기존처럼 `textContent`, `escapeHtml`, Teleport를 쓴다. `v-html` 금지.
8. 새 npm 의존성 금지.

### 0.2 CSS 함정

- `frontend/src/style.css`는 `!important`를 넓게 쓴다. `.app-shell *, [role="dialog"] * { border-radius: 0 !important }` 때문에 둥근 모양은 기본으로 안 된다. **둥근 모양을 전제로 디자인하지 않는다.**
- 글자색은 `color`가 아니라 `-webkit-text-fill-color`가 이긴다. 기본 테마의 전역 규칙이 이 속성을 `!important`로 지정하므로, 배경이 진한 요소는 `color`와 `-webkit-text-fill-color`를 **둘 다** 지정한다.
- `:root:not([data-theme="toss"]) [role="dialog"] span` 규칙이 있어서, **전체 화면 지도(root가 `role="dialog"`가 됨) 안에서만** 글자색이 달라진다. 색은 반드시 일반 화면과 전체 화면 둘 다에서 확인한다.
- `:root:not([data-theme=toss]) button[type="submit"]`는 글자를 흰색으로 만들지만 배경은 다른 규칙이 덮는다. submit 버튼은 배경·글자색을 함께 지정한다.
- 이기는 선택자 형태: `html body .app-shell .<컴포넌트 루트 클래스> .<요소>` + `!important`. scoped 스타일에서는 `:global(html body .app-shell …)`.
- 새 클래스에 `chip`, `badge`, `tag`, `modal*`, `dialog`, `button--primary`를 **접두사 없이** 쓰지 않는다. 새 접두사는 `map-` 대신 컴포넌트별로 `map-search-`, `map-sheet-`, `place-card-`, `record-list-`를 쓴다.
- 색은 `record-map/recordMapTokens.css`의 `--rm-*` 토큰을 먼저 쓴다. 두 테마(`default`, `toss`) 모두에서 글자 대비 4.5:1 이상, 아이콘·경계 3:1 이상.

### 0.3 크기·키보드·초점

- 폭 760px 이하에서 새로 만들거나 손댄 버튼·입력은 높이 44px 이상. Leaflet 마커는 예외(목록에서 같은 일을 할 수 있어야 한다).
- 모든 기능은 키보드로 할 수 있어야 한다. "지도를 눌러 핀 놓기"의 키보드 대안은 `지도 가운데에 놓기` 버튼이다.
- **시트와 카드는 `role="region"`이다.** `role="dialog" aria-modal="true"`를 쓰지 않는다. 그 속성은 배경 스크롤 잠금, 금액 컨트롤 이동, 뒤로 가기 기록을 함께 작동시킨다. 실제 모달(`RecordMapDialog`, 편집 도크)에만 쓴다.
- 열 때: 사용자가 버튼으로 열었으면 새 화면의 제목 또는 첫 입력으로 초점을 옮긴다. 지도 핀을 눌러 카드가 열릴 때는 초점을 옮기지 않는다. 닫을 때: 연 버튼으로 초점을 돌린다. 그 버튼이 사라졌으면 `전체 보기` 버튼으로.
- Esc는 가장 위 하나만 닫는다. `lib/integratedCalendarEscape.js`의 `pushEscape(close)`를 재사용한다. 순서: 검색 결과 → 메뉴 → 저장 카드(내용이 있으면 확인) → 장소 카드 → 목록 → 전체 화면.
- `prefers-reduced-motion`이면 시트 전환 효과를 끈다.

### 0.4 작업 방식

- main에서 작업한다. 스테이징은 자기 파일만 `git add <경로>`. `git add -A`/`.` 금지. 작업 폴더의 기존 미추적 파일은 건드리지 않는다. 커밋은 조정자 지시가 있을 때만 한다.
- **트랙은 자기 소유 파일만 고친다.** 남의 파일이 바뀌어야 하면 조정자에게 알리고 기다린다.
- 테스트를 고칠 때는 이 문서의 "테스트 다시 쓰기" 표대로 한다. 검사를 지우거나 `toBeVisible`을 `toHaveCount` 따위로 약하게 만들지 않는다. 표에 없는 테스트가 깨지면 먼저 구현을 의심한다.
- 기존 `docs/record_map_ux_workplan.md` 3.7절의 "이름 계약"은 이 문서가 바꾼다고 적은 항목만 바뀐다.

---

## 1. 현재 상태 분석

아래는 실행 화면(1440x900, 390x844, 모의 데이터)과 코드로 확인한 내용이다.

### 1.1 버그

| 번호 | 증상 | 원인 | 단계 |
|---|---|---|---|
| B1 | 개인 지도를 골라도 지도가 움직이지 않고, 패널을 닫으면 어떤 지도인지 표시가 없다 | `RecordMapHomeWorkspace.vue`의 `watch(personalMapId)`/`watch(selectedPersonalMap)`(약 311행)이 맞춤 요청을 하지 않는다. `fitKey`를 올려도 `TravelMyMapClusterPanel.vue:1797`이 `hasUserNavigated`면 거절한다 | 1 |
| B2 | "현재 보기 저장"이 다음 접속 때 표시 모드만 복원된다 | `initialize()`(약 291~297행)가 `displayMode`만 적용한다. **우연한 버그가 아니라 의도된 동작이다**: 커밋 `3c7ac506`과 테스트 `처음에는 저장한 좁은 여행 보기 대신 내 장소와 내 여행 전체를 표시한다`가 함께 만들었다. 12절 결정 D1로 바꾼다 | 1 |
| B3 | `TravelMapPanel.vue` `submitSearch()`(660~714행)가 브라우저에서 Nominatim을 직접 호출한다 | `locationSearch` prop이 없을 때의 대체 경로. 실제 도달 화면: `RecordMapRouteEditor`, `TravelRouteWorkspace`, `TravelHubWorkspace`(2곳), `TravelOverviewWorkspace`. `TravelImportDialog`는 CSS가 도구줄 검색을 숨겨 도달할 수 없고, `TravelCommunityWorkspace`는 `LEGACY_TRAVEL_SHARING_ENABLED=false`라 렌더링되지 않는다. 기본값을 고치면 모두 안전해진다 | 1 |
| B4 | 떠 있는 "금액 표시 중"과 펫이 버튼·출처를 덮는다. **가장 심한 곳: 휴대폰에서 `사진·GPX·장소 추가`와 `기록 수정` 대화상자의 `저장` 버튼을 금액 컨트롤이 덮어 누를 수 없다** (HEAD의 휴대폰 e2e 16건이 이 때문에 실패) | `AmountPrivacyControl.vue`는 모달 안에 `[data-amount-privacy-slot]`이 없으면 오른쪽 아래에 `position: fixed`로 뜬다. `RecordMapDialog`에는 슬롯이 없다. 펫(`PetCompanion.vue`)은 지도 화면의 하단 요소를 모른다 | 1 |
| B5 | 공유 대기 숫자 배지가 안 보인다 | `.record-share-badge`(style.css:38011)의 `color:white`를 전역 `-webkit-text-fill-color`가 이긴다. `#ba343b` 위 rgb(52,78,65), 1.58:1 | 1 |
| B6 | `#my-map` **전체 화면에서만** 사진 수 배지가 어둡다 | 전체 화면 root가 `role="dialog"`가 되어 `[role="dialog"] span` 규칙이 `.travel-map-photo-cluster__count`(style.css:38158)를 이긴다 | 1 |
| B7 | `#my-map` → `내 장소` 버튼을 누르면 이후 **내 지도 / 여행 · 일정 · 경로 / 공유받은 여행 버튼이 모두 반응하지 않는다** (새로 찾음, 화면에서 확인) | `RecordMapHubWorkspace.vue` `changeMode()`의 첫 분기 `props.route === 'travel'`이 홈 화면이 떠 있지 않아도 `panel`만 바꾼다. 이때 `mode`는 `'records'`라 패널이 렌더링되지 않는다 | 1 |
| B8 | 기본 테마에서 도크의 `검색` 버튼이 흰 글자 + 베이지 배경(약 1.2:1). 경로 편집기의 `검색`·`저장`·선택된 스타일 버튼은 3.11:1 | 0.2의 submit 규칙. `rgb(218,215,205)` 글자 + `rgb(88,129,87)` 배경 | 1 |
| B9 | 장소 저장 대화상자의 지도 검색 결과 제목이 비어 보인다 | 결과 행에 `name`만 있고 `TravelMapPanel`은 `title`/`placeName`을 읽는다 | 1 |
| B10 | `TravelMiniLocationMap.vue`에 OSM 출처가 없다 | `attributionControl: false`(64행), 타일 레이어에 attribution 없음(75행) | 1 |

### 1.2 흐름과 배치

- `추가`가 데이터 모델별 7개 선택지로 나뉘고, 버튼은 왼쪽 위인데 메뉴는 왼쪽 아래에 나온다.
- `지도에서 장소 선택` 뒤 17개 입력이 있는 "장소 저장" 대화상자가 열리고 그 안에 두 번째 지도가 있다. 휴대폰에서는 고른 위치가 안 보인다.
- `장소 관리` 도크에서 장소를 고르면 홈 지도가 움직이는 대신 모달이 열린다. 도크는 672px 폭인데 2~3행만 보인다.
- 홈 지도에 검색이 없다. 개인 지도에는 select 두 개로 한 건씩만 담는다.
- 휴대폰: `#my-map`의 지도가 y=1026에서 시작한다(화면 높이 844). 공개 `#travel-share`는 y=740. 홈 지도는 약 y=227에서 시작하고 조작 상자 두 개가 지도 1/4을 덮는다. 경로 편집기는 도구 308px → 지도 690px → 한참 아래에 제목과 저장.
- 이름: "내 지도"가 두 뜻(화면 이름, 개인 지도), 모음 = 카테고리, 사진 보기 = 클러스터 보기 = 사진 클러스터.
- 홈 지도에 빈 상태 안내가 없다.

---

## 2. 목표 화면과 공통 설계

### 2.1 데스크톱 1440x900 (3단계 완료 시)

```
┌ 앱 헤더 ───────────────────────────────────────────────────────────────┐
├────────────────────────────────────────────────────────────────────────┤
│┌[🔍 장소·주소 검색            ]┐ ┌전체 기록 ▾┐┌보기 ▾┐┌＋ 추가┐   − 7 ＋ 전체 보기 전체 화면 ◉│
│├───────────────────────────────┤                                              │
││ 목록            [관리 ⋯][접기]│                                              │
││ [장소 24] [여행 3] [경로 5]    │                지  도                         │
││ [이름으로 거르기            ]  │                                              │
││ ▣ 동네 빵집        마포구     │                     ●                         │
││ ▣ 강변 산책로      영등포구   │                                              │
││ …                             │      ┌─ 장소 카드 ───────────────┐            │
││                               │      │ ▣ 동네 빵집           [×] │            │
││                               │      │ 마포구 · 방문 2회          │            │
│└───────────────────────────────┘      │ [자세히][사진][지도에 담기]│            │
│                                       └───────────────────────────┘ ©OSM      │
└────────────────────────────────────────────────────────────────────────┘
   왼쪽 폭 360px                             ◉ = 금액 컨트롤 슬롯
```

### 2.2 휴대폰 390x844 (3단계 완료 시)

```
┌ 앱 헤더(압축) ───────┐   목록 열림                카드 열림
│ 테마 줄              │   ┌─────────────────────┐   ┌─────────────────────┐
├──────────────────────┤ ← y ≤ 128px                │                     │
│[🔍 장소·주소 검색   ]│   │      지도            │   │      지도            │
│[전체 기록▾][보기▾][＋추가]│                     │   │         ●            │
│                  [−] │   ├─────────────────────┤   │                     │
│                  [＋]│   │ ━━  목록      [접기]│   ├─────────────────────┤
│       지  도     [전체]│  │ [장소][여행][경로]  │   │ ▣ 동네 빵집     [×] │
│                  [화면]│  │ ▣ …                 │   │ 마포구 · 방문 2회    │
│                  [◉] │   │ ▣ …                 │   │ [자세히][사진][담기] │
│ [☰ 목록]      ©OSM  │   └─────────────────────┘   └─────────────────────┘
└──────────────────────┘    최대 55dvh                최대 45dvh
```

목록과 카드는 휴대폰에서 동시에 열리지 않는다. 카드가 열리면 목록은 접히고, 카드를 닫으면 목록을 이전 스크롤 위치로 다시 연다(목록에서 카드를 연 경우에만).

### 2.3 상태를 가진 곳

| 상태 | 소유 | 비고 |
|---|---|---|
| 레이어, 빠른 보기, 필터, 개인 지도, 선택, 초안 핀, 검색 결과, 목록 | `RecordMapHomeWorkspace.vue` | 지금처럼 홈이 단일 소유자. 전역 store를 만들지 않는다 |
| 도크·라우트·여행 관리 화면 | `RecordMapHubWorkspace.vue` | |
| 지도 조작·마커·전체 화면 | `TravelMyMapClusterPanel.vue` (홈에서는 `UnifiedRecordMapCanvas.vue`가 감쌈) | 홈은 이 파일을 직접 다루지 않는다 |

### 2.4 새로 만드는 것 (이것만)

| 파일 | 단계 | 이유 |
|---|---|---|
| `src/lib/overlayLayout.js` | 1 | 금액 컨트롤과 펫에 "화면 배치가 바뀌었다"를 알리는 이벤트 하나 |
| `src/components/AmountPrivacySlot.vue` | 1 | 같은 슬롯을 7곳에 두므로 |
| `src/lib/locationSearch.js` | 1·2 | 서버 검색 진입점 하나 |
| `src/components/record-map/MapSheet.vue` | 2 | 저장 카드·장소 카드·목록·개인 지도 패널이 같은 껍데기 |
| `src/components/record-map/MapSearchBox.vue` | 2 | 홈 검색 |
| `src/components/record-map/MapAddMenu.vue` | 2 | 3개 선택지와 저장할 곳 선택 |
| `src/components/record-map/PlaceQuickCard.vue` | 2 | 이름만으로 저장 |
| `src/lib/placeDraft.js` | 2 | 초안 → 요청 변환 순수 함수 |
| `src/components/record-map/RecordListPanel.vue`, `src/lib/recordMapList.js` | 3 | 목록 |
| `src/components/record-map/PlaceCard.vue` | 3 | 선택 카드 |
| `src/lib/useTravelJourneyPlayback.js` | 4 | 같은 재생 코드가 두 파일에 있음 (751줄 중 154줄만 다름) |
| `src/lib/recordMapTripView.js`, `src/components/record-map/TripToolbar.vue`, `src/components/record-map/TripShareDialog.vue` | 4 | `TravelMyMapWorkspace`를 나눠 옮김 |

### 2.5 이름 통일 (2단계부터 홈·도크·편집기, 4단계에 여행·공유 화면)

| 지금 | 앞으로 |
|---|---|
| 내 지도 (허브 버튼, 화면 이름) | **기록 지도** |
| 내 지도 (개인 지도) / 내 지도 관리 | **내 지도** (개인 지도만 뜻함) / 내 지도 관리 그대로 |
| 카테고리, 장소 모음, 카테고리·모음 관리 | **모음**, 모음 관리 |
| 사진 보기, 클러스터 보기, 사진 클러스터 | **사진 묶음** |
| 핀 보기, 핀만 | **핀** |
| 상세 보기 및 관리 | **자세히** |
| 고급 여행 지도·재생 열기 | **여정 재생** |
| 독립 경로 / 경로 추가 (독립 GPX) | **내 경로** |

---

## 3. HEAD 테스트 기준선

측정: `cab915ae`, Vite dev 서버, 두 프로젝트. 이 표에 있는 실패는 이번 작업이 만든 것이 아니다.

| 대상 | 결과 |
|---|---|
| `npm run test:unit` | 398 통과 / 0 실패 |
| `unified-*`(5개), `personal-record-map-workspace`, `amount-privacy-modal-control` | 전부 통과(3 건너뜀) |
| `record-map.spec.js` | **31건 실패**. 두 프로젝트 모두 196, 255, 291, 333, 367, 391, 416, 573, 593, 620, 653, 684, 735, 756, 808행. 휴대폰만 538행 |
| `travel-import`, `travel-photo-add`, `photo-orientation` (휴대폰) | **16건 실패** — `저장`이 금액 컨트롤에 가림: I1 I2 I4 I5 I6 I7 I11 L4, P1 P2 P2b P3 P3b P5 P9, O1 |
| `travel-import` R1 (두 프로젝트) | 2건 실패 — 첫 번째 숨은 파일 입력이 이제 사진 보기의 추가용 입력이라 테스트가 낡음 |
| `record-sharing.spec.js` | 90행(둘 다), 306행(데스크톱), 266·286행(휴대폰) 실패 — **가계부 화면이라 이번 범위 밖** |
| `mobile-usability.spec.js` | 169·302행(빠른 입력 헤더), 200행 390x440, 40행(휴대폰) 실패 — **범위 밖**. 200·169·302행은 여러 테스트를 함께 돌린 상태에서만 측정했다 |
| `travel-map-display-modes`, `travel-map-pin`, `photo-map-tooltip`, `mobile-travel-modal`(공개), `smoke`(환경 변수 필요, 건너뜀) | 통과. `display-modes` 249행은 부하가 큰 실행에서 한 번 실패, 단독 실행은 통과 |

`record-map.spec.js`가 깨진 이유: 테스트가 `장소 관리` 도크를 열고 나서 도크에 없는 지도(`.record-map-frame`)나 `여행 · 일정 · 경로` 버튼을 찾는다. 열기만 `#my-map` → `내 장소`(전체 폭 화면)로 바꾼 사본에서는 데스크톱 15건 중 9건(333, 367, 573, 593, 620, 653, 684, 735, 756)이 바로 통과했다. 휴대폰은 펫과 금액 컨트롤이 `목록 열기` 버튼을 덮어 실패했다.

---

## 4. 1단계 — 버그와 겹침 (구조 변경 없음)

### 4.0 트랙과 파일 소유

| 트랙 | 소유 파일 | 병렬 |
|---|---|---|
| **1A 홈 보기** | `components/RecordMapHubWorkspace.vue`, `components/RecordMapHomeWorkspace.vue`, `components/UnifiedRecordMapCanvas.vue`, `components/record-map/PersonalRecordMapsPanel.vue`, `lib/recordMapHomeLayers.js`, `tests/unit/recordMapHomeLayers.test.js`, `e2e/unified-map-marker-modes.spec.js`, `e2e/personal-record-map-workspace.spec.js`, 새 `e2e/map-home-view.spec.js` | 1C의 첫 커밋 뒤 병렬 |
| **1B 검색 요청** | `components/TravelMapPanel.vue`, 새 `lib/locationSearch.js`, `lib/useTravelImport.js`, 새 `tests/unit/locationSearch.test.js`, 새 `e2e/travel-map-search-privacy.spec.js` | 완전 병렬 |
| **1C 겹침·대비·출처** | 새 `lib/overlayLayout.js`, 새 `components/AmountPrivacySlot.vue`, `components/AmountPrivacyControl.vue`, `components/PetCompanion.vue`, `lib/petViewport.js`, `style.css`, `components/RecordMapDialog.vue`, `components/RecordMapSidebar.vue`, `components/RecordMapWorkspace.vue`, `components/TravelMyMapClusterPanel.vue`, `components/TravelMyMapWorkspace.vue`, `components/TravelPublicMapShareWorkspace.vue`, `components/TravelMiniLocationMap.vue`, `tests/unit/petViewport.test.js`, `e2e/amount-privacy-modal-control.spec.js`, 새 `e2e/map-overlap.spec.js` | 병렬. **1C-0(아래)을 가장 먼저 넣는다** |
| **1D 낡은 테스트 수리** | `e2e/record-map.spec.js`, `e2e/travel-import.spec.js`(R1만) | 1A·1C 뒤에 |

### 4.1 트랙 1C — 먼저 만들 공용 파일 (1C-0)

`src/lib/overlayLayout.js`

```js
export const OVERLAY_LAYOUT_EVENT = 'calen-overlay-layout-change'
export function notifyOverlayLayout() { window.dispatchEvent(new Event(OVERLAY_LAYOUT_EVENT)) }
```

`src/components/AmountPrivacySlot.vue`

- prop `page: Boolean` (기본 false).
- 템플릿: `<span class="amount-privacy-slot" data-amount-privacy-slot :data-amount-privacy-page-slot="page ? '' : null"></span>`
- `onMounted`와 `onBeforeUnmount`에서 `notifyOverlayLayout()`.
- 스타일: `display:inline-flex; flex:0 0 auto; min-width:2.75rem; min-height:2.75rem;`. **비어 있어도 크기를 유지해야 한다.** `syncTarget()`의 `visible()`은 크기가 0인 요소를 버린다.

### 4.2 트랙 1C — 나머지

1. **`AmountPrivacyControl.vue` `syncTarget()`**
   - 모달이 없을 때 `document.querySelectorAll('[data-amount-privacy-page-slot]')` 중 `visible()`인 첫 요소를 대상으로 한다. `next = slot || modal || pageSlot || 'body'`, `docked = Boolean(slot || (!modal && pageSlot))`.
   - `OVERLAY_LAYOUT_EVENT`를 듣고 `requestAnimationFrame(syncTarget)`을 예약한다(기존 `frame` 변수 재사용). `onBeforeUnmount`에서 해제한다.
   - 패널 자동 닫기/다시 열기 로직(`reopen`)에서 `next !== 'body'` 판정은 그대로 둔다.
   - 모달에 슬롯이 없을 때의 기존 동작(오른쪽 아래)은 유지한다. 지도 밖 화면을 바꾸지 않기 위해서다.
2. **슬롯을 두는 곳** (1C 소유 파일)

   | 파일 | 위치 | `page` |
   |---|---|---|
   | `RecordMapDialog.vue` | `<header>`의 h2 뒤, `닫기` 앞. 버튼 둘을 묶는 `<div class="record-map-dialog__header-actions">` 추가 | 아니오 |
   | `TravelMyMapClusterPanel.vue` | 비 workspace 도구줄 맨 끝. `v-if="!workspaceLayout && isFullscreen"` | 아니오 |
   | `TravelMyMapWorkspace.vue` | `.travel-my-map-header` 끝(`page`), 공유 대화상자 헤더의 닫기 앞(아님) | 각각 |
   | `TravelPublicMapShareWorkspace.vue` | `.public-map-share-hero` 오른쪽 위 | 예 |
   | `RecordMapWorkspace.vue` | 공개 화면 `header.record-map-header` 오른쪽 끝, `v-if="publicView && !calendarGrantId"` | 예 |

   `RecordMapDialog` 하나로 여행 가져오기, 기록 수정, 장소 저장·상세 대화상자가 모두 해결된다. 첫 초점(`querySelector('input…, button')`)이 금액 컨트롤로 가지 않게 `querySelector` 범위를 `.record-map-dialog__body`로 먼저 찾고, 없으면 닫기 버튼으로 한다.
3. **펫** — `petViewport.js` `petViewportBounds()`에 `viewport.bottomInset ?? 0`을 받는다. `footroom = Math.min(Math.max(기존 footroom, bottomInset), Math.max(0, viewport.height - 100))`. 값이 0이면 결과가 지금과 같아야 한다.
   `PetCompanion.vue` `readViewport()`에 `bottomInset`을 추가한다: `document.querySelectorAll('[data-pet-keepout], .leaflet-control-attribution')` 중 보이고, 화면 아래 160px 띠와 겹치는 것의 `viewportBottom - rect.top + 4` 최댓값, 상한 200. `OVERLAY_LAYOUT_EVENT`도 듣고 `scheduleViewportUpdate()`를 부른다.
   `RecordMapSidebar.vue`의 접힌 상태 루트에 `:data-pet-keepout="open ? null : ''"`를 붙이고, `RecordMapWorkspace.vue`에서 `sidebarOpen`이 바뀐 뒤 `nextTick(notifyOverlayLayout)`을 부른다.
   휴대폰에서 지도 시트가 열리면 숨긴다. `PetCompanion.vue` 670행 옆에:
   ```css
   @media (max-width: 760px) { body:has([data-map-sheet]) .pet-companion__dock { display: none; } }
   ```
4. **대비** (`style.css`)
   - `.record-share-badge`: `html body .app-shell .record-share-badge { color:#fff !important; -webkit-text-fill-color:#fff !important; }` — 38011행 규칙 바로 아래에 추가. 배지가 `.app-shell` 밖(Teleport)에 있는 경우도 확인하고 있으면 `html body .record-share-badge`로 특이도를 `:not()` 규칙보다 높인다.
   - `.travel-map-photo-cluster__count`, `.travel-map-pin-glyph__count`: 전체 화면에서도 흰색이 되도록 `html body .app-shell .travel-map .travel-map-photo-cluster__count { -webkit-text-fill-color:#fff !important; color:#fff !important; }`. 현재 규칙이 테마별로 다른 색을 쓰면 그 값을 유지한다.
   - `RecordMapSidebar.vue`의 `검색` submit: 배경 `var(--rm-accent)`, 글자 `#fff`를 함께 지정하고 대비를 잰다. 토큰 조합이 4.5:1 미만이면 배경을 더 어둡게 한다.
   - `.route-editor button`, `.travel-map__toolbar-button.is-active`, `.travel-map__search-button`의 기본 테마 글자색을 `#fff`로. 흰 글자도 `rgb(88,129,87)` 위에서는 약 4.47:1로 기준에 못 미치므로 배경도 `#4a6f49` 이하로 어둡게 한다.
5. **버튼 높이** — `RecordMapSidebar.vue`: 760px 이하에서 `＋ 장소 추가`, `접기`, `내 장소 검색`, `새 위치 찾기`, `검색`을 `min-height:44px`.
6. **`TravelMiniLocationMap.vue`** — `attributionControl: true`, 생성 직후 `map.attributionControl.setPrefix(false)`, 타일에 `attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'`. 글자 10px, 배경 불투명도 .85. 미니 지도가 버튼 안에 있으면 중첩 링크가 되므로 그때는 링크 없는 `© OpenStreetMap contributors` 글자만 쓴다.

테스트 (1C)

- `tests/unit/petViewport.test.js`: `bottomInset` 0/40/큰 값 3건 추가. 기존 검사는 수정하지 않는다.
- `amount-privacy-modal-control.spec.js`: 기존 유지. 추가: ① `RecordMapDialog`가 열리면 컨트롤이 헤더 슬롯 안에 있다. ② 닫으면 원래 자리로 온다.
- 새 `map-overlap.spec.js` (휴대폰 390x844, 데스크톱 1440x900, 두 테마): 아래 화면마다 `elementFromPoint`로 확인한다. 대상 요소 사각형을 5점(중심, 네 모서리에서 4px 안쪽) 찍어 자기 자신이나 자손이 나와야 한다.
  - `#record-map-share/<token>`: 검색, 목록 버튼
  - `#travel`: `.leaflet-control-attribution`, `추가`, `내 지도 관리`
  - 장소 저장 대화상자의 `장소 저장`
  - `#my-map` 여행 가져오기의 `저장`
  - 로그인 상태(펫 있음)에서 전체 폭 장소 화면의 `목록 열기`

### 4.3 트랙 1A — 홈 보기

1. **B1 지도 선택 시 맞춤** (`RecordMapHomeWorkspace.vue`)
   - `let personalFitPending = false`.
   - `watch(personalMapId)`: `id`가 실제로 바뀌면 `personalFitPending = true`.
   - `watch(selectedPersonalMap)` 끝, `hydrated.value = …` 뒤(그리고 `!map`이면 바로): `personalFitPending`이면 false로 만들고 `await fitPersonalMap(map)`.
   - `fitPersonalMap(map)`: `await nextTick()` 후 `data.value`에 표시할 것이 하나도 없으면 지도를 **움직이지 않고** `setError` 대신 새 `mapNotice.value = '이 지도에는 아직 기록이 없습니다. 내 지도 관리에서 담아 주세요.'`. 있으면 `fitCurrentView()`.
   - 레이어 추가·숨김·이름 변경은 id가 같으므로 지도를 움직이지 않는다. 처음 `initialize()` 때는 개인 지도가 항상 null이다.
   - `showOwnedOverview()`와 `restoreSavedView()`는 `personal.select(null)` 뒤 이미 맞춤을 부른다. 두 번 부르지 않도록 이 두 함수에서는 `personalFitPending = false`로 되돌린다.
   - `<aside class="record-map-home__personal">`에 `data-map-overlay data-map-sheet`를 붙인다. `getUsableMapRect()`가 패널에 가린 부분을 피해 맞춘다.
2. **활성 지도 표시** — `내 지도 관리` 버튼의 글자를 `내 지도 관리: {{ selectedPersonalMap?.name || '전체 기록' }}`로 한다. 이름은 CSS로 말줄임하고 `title`에 전체 이름을 둔다. `aria-label`은 따로 두지 않는다. 테스트는 `exact: true`로 `내 지도 관리`를 찾으므로 아래 표대로 고친다.
3. **B2 저장한 보기 완전 적용**
   - `restoreSavedView()`의 상태 적용 부분을 `applySavedView(view)`로 뺀다(`preferenceRevision`, 선택 해제, 맞춤은 호출자가 한다).
   - `initialize()`: `pref`는 `savedView`만 저장한다. `Promise.all` 뒤 `session === epoch && preferenceRevision === initialRevision && savedView.value`이면 `applySavedView(savedView.value)`를 부르고 `savedViewActive.value = true`. 그 뒤 `fitKey.value++`(기존 순서 유지). 데이터가 다 온 뒤 적용하므로 삭제된 모음·여행은 기존 검사로 자동 제외된다.
   - 로딩 중 사용자가 무엇이든 바꾸면 `preferenceRevision`이 올라가 적용하지 않는다. 사용자의 조작이 우선이다.
   - `sharedTrips: true`면 기존 watch가 `refreshShared()`를 부른다. 공유 여행 id는 목록을 받은 뒤 없으면 `''`로 되돌린다(새 동작).
   - 적용 결과가 비어 있으면(`data`가 0건) `showOwnedOverview()`로 되돌리고 `mapNotice.value = '저장한 보기에 표시할 기록이 없어 전체를 보여 줍니다.'`.
   - **표시와 되돌리기**: `savedViewActive`가 true면 지도 도구줄 아래에 `저장한 보기 적용 중` + 버튼 `내 기록 전체`. 사용자가 레이어·필터·빠른 보기를 바꾸면 false. 개인 지도를 골라도 false.
4. **빈 상태** — `!loading`, 오류 없음, `data` 0건, 개인 지도 null, 레이어가 하나 이상 켜짐일 때 지도 가운데 아래 `role="status"`: `아직 지도에 기록이 없습니다.` + 버튼 `장소 추가`(기존 `emit('add-place')`). `pointer-events`는 버튼에만 준다.
5. **B7 막힌 버튼** (`RecordMapHubWorkspace.vue`) — `changeMode()`의 첫 분기 조건을 `props.route === 'travel' && mode.value === 'home'`으로 바꾼다. 아래 기존 분기가 `home`(→ `mode.value='home'`), `travel`(→ `#my-map`), `shares`(→ `mode.value`)를 이미 처리한다. 같은 이유로 `recordFocusRequest`·`placeFocusRequest` watch의 `props.route === 'travel'` 분기는 `mode.value`가 `home`이 아니면 먼저 `mode.value = 'home'`으로 만든 뒤 `changeMode`를 부른다.
6. **슬롯** — `UnifiedRecordMapCanvas.vue` `nav.unified-map__navigation`의 **마지막**에 `<AmountPrivacySlot page />`. 첫 Tab은 계속 `지도 축소`여야 한다. `RecordMapHubWorkspace.vue` 도크 헤더의 `닫기` 앞에 `<AmountPrivacySlot />`, 도크 `<aside>`에 `data-map-sheet`. `RecordMapHomeWorkspace.vue` 경로 편집 모달 위쪽에 헤더 `<header><strong>경로 편집</strong><AmountPrivacySlot /></header>`. 도구줄에 `overflow:hidden`이 있으면 금액 패널이 잘리므로 `visible`로 둔다.
7. **추가 메뉴 위치** — `.record-map-home__add`에 `data-map-sheet`. 위치 이동은 2단계에서 한다.
8. `PersonalRecordMapsPanel.vue`: 지도 선택의 빈 값 문구 `전체 보기` → `전체 기록`(지도의 `전체 보기` 버튼과 이름이 겹친다).

테스트 다시 쓰기 (1A)

| 테스트 | 지금 | 바꿀 내용 |
|---|---|---|
| `unified-map-marker-modes.spec.js` 공통 `openMap()` | 모든 테스트가 `{myPlaces:false, myTrips:true, sharedTrips:true, selectedTrip:'9'}`가 저장된 상태로 시작하고, 적용되지 않는 것에 기댄다 | 모의 응답 기본값을 `payload: null`로 하고 `openMap(page, { savedView })` 인자를 추가한다. `openMap()`이 `공유받은 여행`을 직접 켜는 부분은 유지 |
| 같은 파일 211행 `처음에는 저장한 좁은 여행 보기 대신…` | 저장한 보기가 자동 적용되지 **않는지** 검사 | 이름을 `저장한 보기는 처음부터 전부 적용되고 한 번에 전체로 돌아갈 수 있다`로. `savedView`로 위 payload를 주고: ① `내 장소` 꺼짐, `내 여행`·`공유받은 여행` 켜짐, `내 여행 선택` 값 `9`(모의 데이터에 9번이 없으면 있는 id를 쓴다) ② `저장한 보기 적용 중`이 보임 ③ `내 기록 전체`를 누르면 원래 테스트의 기대값(내 장소·내 여행 전체, 마커 수) 그대로 ④ `저장한 보기 적용`을 누르면 ①로 복귀. 원래 검사를 ③에 모두 남긴다 |
| `personal-record-map-workspace.spec.js` 3행 | `내 지도 관리`를 `exact`로 찾음 | `getByRole('button', { name: /^내 지도 관리/ })`. 추가 검사: 지도를 먼저 확대·이동한 뒤 개인 지도를 고르면 담긴 장소 마커가 화면 안에 있고 `[data-personal-map-identity]`가 유지된다. 레이어를 하나 추가해도 배율이 그대로다 |

새 `map-home-view.spec.js`: 멀리 떨어진 두 개인 지도 전환 시 중심 이동, 빈 지도는 이동 없음 + 안내, 전체 기록 복귀, 저장한 보기가 로딩 중 조작을 덮지 않음, 빈 상태 문구, `#my-map` → `내 장소` → 세 버튼이 각각 동작(B7), 활성 지도 이름 표시.

### 4.4 트랙 1B — 검색 요청

1. 새 `src/lib/locationSearch.js`: `useTravelImport.js:19`의 `searchTravelLocations`를 그대로 옮긴다(`recordMapApi.searchLocations` + `normalizeLocationResults` + `title`·`placeName`). `useTravelImport.js`는 `export { searchTravelLocations } from './locationSearch.js'`로 다시 내보내 기존 import를 살린다.
2. `TravelMapPanel.vue`
   - 105행 prop 기본값: `locationSearch: { type: Function, default: searchTravelLocations }`. `type: Function`의 기본값은 함수 자체가 값이다.
   - `submitSearch()`에서 `fetch` 분기를 지우고 `const payload = await props.locationSearch(query, { signal })`만 남긴다. 결과 매핑: `{ ...item, id: 'location:' + index, title: item.title || item.name || query, placeName: item.placeName || item.name || '' }` (B9).
   - 쓰이지 않게 된 `buildSearchLocationResult`와 그것만 쓰는 도우미를 지운다. 지우기 전에 파일 안 참조를 확인한다.
   - 검색 결과 아래에 `검색: OpenStreetMap`(작은 글씨).
   - 서버 검색은 2~100자다. 1자면 서버를 부르지 않고 `두 글자 이상 입력해 주세요.`
   - 401이면 `로그인 후 검색할 수 있습니다.`, 그 외 오류 문구는 그대로.
3. 테스트
   - `tests/unit/locationSearch.test.js`: 이름만 있는 행 → `title`/`placeName` 채움, 잘못된 좌표 제외.
   - `e2e/travel-map-search-privacy.spec.js`: `page.route('https://nominatim.openstreetmap.org/**', …)`에 걸린 요청을 세고 0이어야 한다. 경로 편집기에서 검색 → `/api/record-map/locations/search?q=` 요청 1회, 결과 제목 보임, 선택 시 지도 이동. `TravelMapPanel`을 직접 마운트해 `locationSearch` 없이도 같은지 확인.
   - 검증: `grep -rn "nominatim.openstreetmap.org" frontend/src` 결과 0건.

### 4.5 트랙 1D — 낡은 테스트 수리

원칙: **시나리오는 하나도 빼지 않는다.** 도움 함수를 둔다.

```js
async function openPlaces(page)      // '/#travel' → '장소 관리' (도크, 지도 없음)
async function openPlaceWorkspace(page) // '/#my-map' → '내 장소' (전체 폭, 지도 있음)
```

| 행 | 방법 |
|---|---|
| 333, 367, 573, 593, 620, 653, 684, 735, 756 | `openPlaceWorkspace`로 연다. 데스크톱 통과는 확인했다. 휴대폰은 1C가 들어간 뒤 통과해야 한다. 안 되면 겹침 문제이므로 1C에 돌려준다 |
| 196, 255, 291 | 여행 화면 시나리오다. `/#my-map`에서 바로 시작한다 |
| 391, 808 | 허브 버튼 이동. B7 수정 뒤 `openPlaceWorkspace`에서 버튼을 누른다 |
| 416 | `openPlaceWorkspace` + 전체 화면. 실패하면 컨트롤 경계와 색 검사를 유지한 채 원인을 보고한다 |
| 538 (휴대폰) | 제품 문제(공개 화면의 `목록 열기`를 떠 있는 컨트롤이 덮음). 1C 뒤 테스트 수정 없이 통과해야 한다 |
| `travel-import` R1 | `page.locator('input[type="file"][hidden]')` 앞에 `추가` 버튼을 누르고 `.record-map-home__add input[type=file]`을 쓴다. 나머지 검사는 그대로 |

196·255·291·391·416행은 원인을 끝까지 확인하지 않았다. 위 방법으로 통과하지 않으면 실패한 줄과 이유를 보고한 뒤 고친다.

### 4.6 1단계 완료 기준 (화면에서 측정)

1. 지도를 임의로 옮긴 뒤 개인 지도를 고르면 1초 안에 담긴 모든 기록이 패널에 가리지 않는 영역 안에 있다.
2. 패널을 닫은 뒤에도 활성 지도 이름이 보인다.
3. 저장한 보기가 새로고침 직후 버튼 조작 없이 그대로 나온다. `내 기록 전체` 한 번으로 전체가 보인다.
4. 전 화면에서 `nominatim.openstreetmap.org` 요청 0건.
5. `map-overlap.spec.js`의 모든 지점이 가려지지 않는다(두 뷰포트, 두 테마).
6. 휴대폰 여행 가져오기·기록 수정의 `저장`을 누를 수 있다. 3절의 휴대폰 16건이 통과한다.
7. 배지·사진 수·검색·저장 버튼 대비 4.5:1 이상(일반/전체 화면, 두 테마).
8. `record-map.spec.js` 두 프로젝트 전체 통과.
9. B7: 세 버튼 모두 누르면 해당 화면이 나온다.

---

## 5. 2단계 — 통합 검색·추가, 짧은 저장 카드, 이름 정리

### 5.0 트랙과 파일 소유

| 트랙 | 소유 파일 | 병렬 |
|---|---|---|
| **2A 검색** | `lib/locationSearch.js`, `tests/unit/locationSearch.test.js`, 새 `components/record-map/MapSearchBox.vue`, 새 `e2e/map-search-box.spec.js` | 병렬 |
| **2B 카드·메뉴** | 새 `components/record-map/MapSheet.vue`, `MapAddMenu.vue`, `PlaceQuickCard.vue`, 새 `lib/placeDraft.js`, 새 `tests/unit/placeDraft.test.js`, 새 `e2e/place-quick-card.spec.js` | 병렬 |
| **2D 편집기·이름** | `components/RecordMapRouteEditor.vue`, `components/TravelMapPanel.vue`, `components/RecordMapSidebar.vue`, `components/RecordMapWorkspace.vue`, `e2e/record-map.spec.js`, 새 `e2e/route-editor-phone.spec.js` | 병렬 |
| **2C 통합** | `components/RecordMapHubWorkspace.vue`, `components/RecordMapHomeWorkspace.vue`, `components/UnifiedRecordMapCanvas.vue`, `components/record-map/PersonalRecordMapsPanel.vue`, `e2e/unified-record-map.spec.js`, `e2e/unified-map-fullscreen-controls.spec.js`, `e2e/unified-map-marker-modes.spec.js`, `e2e/personal-record-map-workspace.spec.js`, `e2e/map-home-view.spec.js`, `e2e/map-overlap.spec.js`, `e2e/travel-import.spec.js`(R1), 새 `e2e/map-quick-add.spec.js` | **2A·2B·2D 뒤. 나눌 수 없음** (홈·허브·캔버스가 한 상태를 공유) |

### 5.1 트랙 2A — 검색

`locationSearch.js`에 추가:

```js
// → { provider: 'KAKAO'|'NOMINATIM'|'', rows, submitRequired }
export async function searchPlaces(q, { near = null, submit = false, signal } = {})
// rows: { id, name, address, category, country, region, latitude, longitude, provider }
export function hitToRow(hit, provider)
export function regionFromAddress(address)
export async function searchTravelLocations(q, options) // 이제 searchPlaces(q, {submit:true})의 rows + title/placeName
```

`searchPlaces` 순서 (Kakao 우선, Nominatim은 명시적 실행에서만):

1. `searchDiaryPlaces(q, { near, submit: false }, { signal })` → `parseSearchResponse`.
2. `provider === 'KAKAO'`이고 결과가 있으면 끝.
3. `submit`이 false면 여기서 끝. 응답이 `submitRequired`거나 결과가 비면 `submitRequired: true`로 돌려준다.
4. `submit`이 true면 `recordMapApi.searchLocations(q, { signal })` → `normalizeLocationResults`. `provider: 'NOMINATIM'`. 이 경로는 국가·지역을 주고 해외도 찾는다. Kakao 키가 있어도 결과가 없으면 여기로 온다.
5. 1에서 429면 `submit`이어도 대체하지 않고 오류를 그대로 던진다. 그 밖의 오류는 `submit`이면 4로 간다. 두 호출이 모두 실패하면 두 번째 오류를 던진다.

`regionFromAddress('서울특별시 마포구 …')` → `'서울특별시 마포구'`. 규칙: 공백으로 나눈 첫 토큰 + 둘째 토큰이 `시|군|구`로 끝나면 둘째까지. 120자 제한. Kakao 행의 `country`는 `대한민국`.
`near`는 `searchNear(center, zoom)`(0.01도 반올림, 확대 10 미만이면 없음)만 쓴다.

`MapSearchBox.vue`

| | |
|---|---|
| props | `near: String\|null`, `disabled: Boolean`, `searchMine: Function`(기본 `searchMyRecordPlaces`), `searchPlaces: Function`(기본 위 함수) |
| emits | `select-mine(place{id,name,latitude,longitude})`, `select-location(row)`, `results(rows)`(지도 핀용), `focus-result(row)`, `clear` |
| expose | `focus()`, `clear()` |

동작
- `<input type="search" role="combobox" aria-label="장소·주소 검색" placeholder="장소·주소 검색">` + 결과 `role="listbox"`, 항목 `role="option"`. ↑↓ 이동, Enter 선택, Esc 닫기.
- 한글 조합 중에도 최신 값을 쓰도록 `v-model` 대신 `:value` + `@input`. 조합 중(`event.isComposing`) Enter는 무시한다.
- 2자 이상, 350ms 뒤 `searchMine(q)`와 `searchPlaces(q, {near})`를 함께 부른다. 순번으로 늦은 응답을 버린다. 한쪽이 실패해도 다른 쪽은 보여 준다.
- 묶음: `내 장소`(최대 5) → `새 위치`(최대 10). 같은 이름이고 150m 안인 새 위치는 뺀다(`mergeSearchGroups` 재사용, `day: []`).
- 항목이 선택되지 않은 채 Enter 또는 목록 끝 버튼 `해외·주소에서 더 찾기` → `searchPlaces(q, {submit:true})`. 결과가 `NOMINATIM`이면 `새 위치` 묶음을 교체한다.
- 아래에 제공자 문구(`SEARCH_COPY.credit`)와 `검색어와 대략적인 지도 위치만 검색에 사용합니다.`
- 문구: 빈 결과 `‘{q}’ 검색 결과가 없습니다.`, 2자 미만 `두 글자 이상 입력해 주세요.`, 오류는 `searchErrorMessage(error)`.
- `DiaryPlaceSearch.vue`는 고치지 않는다. 일기 전용 묶음과 핀 규칙이 얽혀 있어 공유하면 두 화면이 서로 깨진다. 순수 함수만 같이 쓴다.

테스트: 단위 — 위 1~5번 분기 각각, 주소 → 지역 6건. e2e — 마운트 후 `내 장소` 먼저, 한글 입력, 키보드 선택, 늦은 응답 무시, 429 문구, `해외·주소에서 더 찾기` 요청 순서.

### 5.2 트랙 2B — 시트·메뉴·저장 카드

`MapSheet.vue`: props `label`(aria-label), `side: 'left'|'bottom-right'`(데스크톱 위치), `size: 'card'|'list'`. 루트 `<section role="region" :aria-label="label" data-map-overlay data-map-sheet>`. 슬롯 `header`, 기본, `footer`. emit `close`. 휴대폰: 아래에 붙고 폭 100%, `card` 최대 45dvh, `list` 최대 55dvh, 안쪽만 스크롤, `padding-bottom: env(safe-area-inset-bottom)`. **출처를 덮지 않도록** 휴대폰에서 시트가 열리면 `.leaflet-bottom`을 시트 높이만큼 올린다: `ResizeObserver`로 높이를 재서 가장 가까운 `.unified-map`에 `--map-sheet-height`를 지정하고, `.unified-map .leaflet-bottom { bottom: var(--map-sheet-height, 0px) }`(760px 이하만). 마운트·높이 변경·해제 때 `notifyOverlayLayout()`.

`placeDraft.js` (순수)

```js
export function createDraft({ latitude, longitude, name = '', country = '', region = '', address = '', source }) // source: 'tap'|'search'|'center'
export function draftToPlacePayload(draft)  // { name, memo:'', country, region, latitude, longitude, visited:false, collectionIds:[] }
export function draftToMemoryPayload(draft, date) // createPlaceDraft + buildMemoryPayload (lib/travelImport.js) 재사용
export function defaultTripDate(plan, today) // 기간 안이면 오늘, 아니면 시작일, 기간이 없으면 오늘
export function draftMarkers(draft) // buildLocationMarkers([...]) 한 건. searchResultNumber 대신 category '새' → 핀 글자 '새'
```
이름은 앞뒤 공백 제거 후 1~160자, 좌표는 유한수·범위 검사, 소수 7자리.

`PlaceQuickCard.vue`

```
┌ 새 장소 ─────────────────── [×] ┐
│ 이름 [                         ] │  ← 검색에서 왔으면 채워짐
│ 서울특별시 마포구 …              │  ← 주소가 있을 때만
│ 저장할 곳 [내 장소           ▾] │  내 장소 / 여행 이름들 / ＋ 새 여행 만들기
│ 날짜 [2026-10-05]                │  ← 여행을 골랐을 때만
│ ☑ ‘주말 산책’ 지도에도 담기      │  ← 개인 지도가 켜져 있고 내 장소일 때만
│ [저장]  [자세히]                 │
└──────────────────────────────────┘
```

| | |
|---|---|
| props | `draft`, `plans: [{id,name,startDate,endDate}]`, `activeMap: {id,name}\|null`, `defaultPlanId`, `saving`, `error` |
| emits | `save({ name, planId\|null, date, linkToMap })`, `details({ name, planId })`, `create-trip`, `update:name`, `close` |

- 이름만 필수. Enter로 저장. 빈 이름이면 입력 아래 `이름을 입력해 주세요.`
- 데스크톱은 이름 입력에 초점. 휴대폰은 지도 탭으로 열었을 때 초점을 주지 않는다(키보드가 핀을 가린다). `추가 → 장소`·검색으로 열었을 때도 같다.
- 이름을 입력한 뒤 닫으면 `작성 중인 장소를 지울까요?`.
- 오류는 카드 안 `role="alert"`, 입력은 유지.

`MapAddMenu.vue`: 버튼 바로 아래에 열리는 메뉴. 항목 3개 `장소`, `사진`, `경로`(각각 한 줄 설명: `지도에서 고르거나 검색`, `사진 위치로 기록`, `선 그리기·GPX`). `사진`·`경로`를 누르면 같은 자리에서 `어디에 넣을까요?` + select(`내 장소`/`내 경로`, 여행 이름들, `＋ 새 여행 만들기`) + `계속`. 사진은 `계속`에서 파일 선택창을 연다(사용자 동작 안에서 `input.click()`). props `plans`, `defaultPlanId`; emits `place`, `photos({ planId|null, files })`, `route({ planId|null })`, `create-trip`, `close`. 파일 입력은 `data-map-photo-input`을 붙여 항상 렌더링한다.

### 5.3 트랙 2D — 편집기와 이름

1. **`RecordMapWorkspace.vue`**
   - 새 prop `initialPlace: Object`(`{ name, latitude, longitude, country, region }`). `beginPlace(point)`가 이 네 값을 폼에 채우도록 확장한다. 기존 `initialPoint`는 유지.
   - 새 emit `place-saved`는 만들지 않는다. 기존 `records-changed({kind, id})`를 그대로 쓴다.
   - `api.searchLocations`를 넘기던 `TravelMapPanel :location-search`와 `새 위치 찾기` 요청을 `searchPlaces(q, {submit:true})` 기반으로 바꾼다. 테스트는 `/integrated-calendar/diary/places/search`를 모의하지 않으므로 기존 모의 응답(`/record-map/locations/search`)으로 자연히 대체된다. 단, 모의 서버가 알 수 없는 주소를 오류로 기록하는 `state.errors`에 걸리면 `record-map.spec.js`의 `mock()`에 빈 응답 `{ provider:'NOMINATIM', results:[], submitRequired:true }`를 추가한다.
   - 폼 순서: 이름·위치·모음·사진을 먼저, `방문 기록`·`국가·지역 및 좌표 직접 입력`은 접힌 `<details>`. 입력을 없애지 않는다.
   - 휴대폰: 폼 안 지도 높이 `min(38dvh, 280px)`, 고른 위치 문구를 지도 바로 위에.
2. **이름** — `RecordMapSidebar.vue`, `RecordMapWorkspace.vue`: 2.5절 표. `카테고리·모음 관리` → `모음 관리`, `새 카테고리 이름` → `새 모음 이름`, `카테고리` 제목 → `모음`.
3. **`RecordMapRouteEditor.vue` 휴대폰 배치** (720px 이하)
   ```
   ┌ 제목 [            ] [저장][취소] ┐ ← sticky top
   │ 지도 (min(52dvh, 420px))        │
   │ 12 / 1000개 [마지막 점][선택 점][전체]│
   │ ▸ 날짜·메모·색상                 │
   │ ▸ GPX 가져오기                   │
   ```
   템플릿 순서를 제목 → 지도 → 나머지로 바꾸고 데스크톱은 grid 영역으로 지금 모습을 유지한다. `저장`은 `form` 밖이면 `form="route-editor-form"` 속성으로 연결한다. 라벨 `제목`, `GPX 가져오기`, 버튼 `저장`은 그대로.
4. **`TravelMapPanel.vue`** — 새 prop `compactToolbar: Boolean`(기본 false). true이고 720px 이하면 `고정/따라가기`, 핀 크기, 배경 버튼을 `<details><summary>지도 설정</summary>`로 접는다. 검색과 확대는 남긴다. 경로 편집기만 켠다.
5. 테스트 다시 쓰기 (`record-map.spec.js`)

   | 위치 | 변경 |
   |---|---|
   | `action()` 도움 함수 | `모음 관리` 매핑 삭제(이름이 같아짐) |
   | 140행 등 `새 카테고리 이름` | `새 모음 이름` |
   | 593·684·735·756 (위치 검색) | 요청 순서 변화만 반영. "명시적 실행 전에는 요청 없음", "늦은 응답이 핀을 되살리지 않음", "저장은 확인 후" 검사는 그대로 |
   | 825행 | 접힌 `<details>`를 먼저 연다. `장소 저장` 버튼이 화면 안에 있는지 검사는 그대로 |

   새 `route-editor-phone.spec.js`: 390x844에서 제목·저장이 스크롤 없이 보임, 지도 상단 y ≤ 200(모달 기준), 점 2개 찍고 저장 → 요청 확인.

### 5.4 트랙 2C — 통합

**캔버스 (`UnifiedRecordMapCanvas.vue`)**

- `unified-map__tools` 구성: `<slot name="search" />` → `<slot name="map-select" />` → `보기` 메뉴 → `추가`(버튼 + `<slot name="add-menu" />`) → `경로 선택`(3단계에서 제거).
- `레이어 및 설정` + 바깥의 빠른 보기 select + 표시 모드를 `<details><summary>보기</summary>` 하나로. 안쪽 순서: 빠른 보기(`<select aria-label="지도 빠른 보기">` 그대로, 값 5개 유지), `지도에 표시` 체크박스 3개, 필터 3개, 표시 모드(`사진 묶음`/`핀`), `현재 보기 저장`, `내 기록 전체`, `저장한 보기 적용`. **상태와 저장 payload는 바꾸지 않는다.** 화면만 합친다.
- 데스크톱 `.unified-map__overlays` 폭 360px. 휴대폰: 검색은 첫 줄 전체 폭, 둘째 줄에 지도 선택·보기·추가, 확대 묶음은 오른쪽 세로 한 줄(둘째 줄 아래).
- `closeOtherMenus`를 지도 선택·추가 메뉴에도 적용한다. 한 번에 하나만 열린다.

**지도 선택** — 버튼 `내 지도 관리`를 대신해 `<details>` + `<summary>내 지도: 전체 기록 ▾</summary>`. 내용: 라디오 목록(전체 기록, 개인 지도들), `새 지도 만들기`, `내 지도 관리`(기존 패널을 연다). 고르면 1단계의 `personalFitPending` 흐름을 그대로 탄다.

**탭 → 저장 카드 (`RecordMapHomeWorkspace.vue`)**

```js
const draft = ref(null)            // createDraft() 결과
const draftSaving = ref(false), draftError = ref('')
const searchRows = ref([])         // 지도에 보이는 검색 결과 핀
const pinnedPlaces = ref([])       // 방금 저장했거나 목록에서 고른, 현재 범위 밖일 수 있는 장소
```

- `:enable-pick-location`은 `!routeEditing && !dockOpen && !viewerPhoto`일 때 true. 이제 `pick-location`은 Hub가 아니라 Home의 `onMapTap(point)`가 받는다.
- 규칙: 누르기 시작할 때 선택·초안·열린 메뉴가 있었으면 그 탭은 **닫기만** 한다. `mapElement`에 `@pointerdown.capture`로 `tapDismisses = Boolean(selection || draft || 메뉴 열림)`을 기록하고 `onMapTap`에서 본다. 초안이 있고 이름이 비었으면 닫지 말고 핀을 새 위치로 옮긴다.
- 두 번 누르기 확대와 구분: 260ms 기다렸다가 핀을 놓고, 그사이 `dblclick`이나 두 번째 탭이 오면 취소한다.
- 경로 선(canvas) 클릭은 지도 click으로 전달되지 않는 것을 화면에서 확인했다. 회귀 테스트로 고정한다.
- 초안·검색 핀은 `data`의 `markers`에 더한다. `selectItem()`은 `recordMapLocation`이 true인 항목을 받으면 선택 대신 그 결과로 초안을 만든다. 빠른 보기가 `routes`여도 초안 핀은 보인다.
- 카드가 열리면 초안 핀이 가려지지 않게 `focusTarget`을 `{ keepZoom: true }`로 보낸다(핀이 이미 보이는 영역이면 보내지 않는다).

**`추가 → 장소`** — 안내 `지도를 누르거나 위에서 검색하세요.` + `지도 가운데에 놓기` + `취소`. 가운데는 `viewport`(south/north/west/east)의 중간값. 기존 `picking` prop과 Hub의 `beginPick/cancelPick/picked`는 없앤다.

**저장**

| 저장할 곳 | 호출 |
|---|---|
| 내 장소 | `recordMapApi.place(null, draftToPlacePayload(draft))` |
| 여행 | `createTravelMemory(planId, draftToMemoryPayload(draft, date))` |

성공하면: 초안을 지우고, 내 장소면 응답을 `pinnedPlaces`에 넣고 `linkToMap`이면 `linkCreated(captureMapTarget(), 'PLACE', id)`, 이어 `refresh()`, 새 핀을 선택, `mapNotice = '‘{이름}’을(를) 저장했습니다.'`. 개인 지도가 켜졌는데 담지 않았으면 `저장했습니다. 지금 보는 지도에는 담지 않아 표시되지 않습니다.` 지도 배율은 유지한다. 저장 중 사용자·세션이 바뀌면(`epoch`) 결과를 버린다. 실패하면 카드를 유지하고 `draftError`.
**같은 저장을 두 번 보내지 않는다**: `draftSaving`이면 버튼과 Enter를 막는다.

**`자세히`** — `emit('add-place', { name, latitude, longitude, country, region })` → Hub가 도크를 열고 `RecordMapWorkspace :initial-place`를 넘긴다. 여행을 골랐으면 기존 `openHomeTravel({ planId, kind: 'photo-editor' …})`가 아니라, 먼저 저장한 뒤 그 기록의 편집기를 연다(여행 기록 편집은 저장된 기록이 필요하다). 버튼 글자는 이때 `저장 후 자세히`.

**사진·경로 연결** (새 화면을 만들지 않는다)

| 선택 | 연결 |
|---|---|
| 사진 + 내 장소 | 기존 `add-photo(files, target)` |
| 사진 + 여행 | `emit('open-travel', { kind: 'photos', planId, files })`. `openHomeTravel()`의 허용 목록에 `photos`, `routes`, `import` 추가. `TravelWorkspace`는 embedded에서 `photos`를 이미 받아 `openImport({ planId, files, mode:'photos' })`로 가져오기 대화상자를 연다(확인함). `TravelWorkspace.vue`는 고치지 않는다 |
| 경로 + 내 경로 | 기존 `beginRouteCreate()` |
| 경로 + 여행 | 기존 `travel-action { action:'routes', planId }` |
| 새 여행 만들기 | 기존 `travel-action { action:'create-plan' }` |

테스트 다시 쓰기 (2C)

| 테스트 | 변경 |
|---|---|
| `unified-record-map.spec.js` 3행 | `레이어 및 설정` → `보기`. 추가: `추가` → `경로` → `내 경로` → `계속` → `지도 경로 편집`. 사진: `추가` 후 `[data-map-photo-input]`. 저장 payload(`sharedTrips`)·독립 경로 저장 요청 검사는 그대로 |
| `personal-record-map-workspace.spec.js` | `지도에서 장소 선택` → 지도 클릭 → 17칸 대화상자 → `confirm` 흐름을: 지도 클릭 → `새 장소` 카드 → 이름 입력 → `‘주말 산책’ 지도에도 담기`가 켜져 있음 → `저장`으로. 기대값(레이어 PUT에 새 id, 핀 보임, 캔버스 유지)은 그대로. 체크를 끄면 PUT이 없는 경우를 추가. 도크로 만든 장소의 `confirm`은 `자세히` 경로로 한 번 남겨 검사한다 |
| `unified-map-fullscreen-controls.spec.js` | 메뉴 이름 `보기`, 추가 항목 `장소`/`사진`/`경로`. 왼쪽 도구와 오른쪽 도구가 겹치지 않는지, 메뉴가 하나만 열리는지, 첫 Tab, 테마 전환 버튼 보임(320x640)은 그대로 |
| `unified-map-marker-modes.spec.js` | 빠른 보기 전에 `보기`를 연다. 값과 결과 검사는 그대로 |
| `travel-import` R1 | `[data-map-photo-input]` + `내 장소` |
| `map-overlap.spec.js` | 버튼 이름 갱신, 저장 카드의 `저장`과 출처를 추가 |

새 `map-quick-add.spec.js`: 빈 곳 탭 → 이름만 → 저장 요청 본문 확인 / 두 번 탭은 확대만 하고 카드 없음 / 경로 선 클릭은 카드 없음 / 선택 중 탭은 닫기만 / 검색 → 새 위치 → 저장 / 여행으로 저장 시 `memories` 요청과 날짜 / 500 응답 뒤 이름 유지, 재시도로 1건 / Esc 순서 / 키보드만으로 `추가 → 장소 → 지도 가운데에 놓기 → 저장`.

### 5.5 2단계 완료 기준

1. 빈 지도에서 새 장소 저장까지: 탭 1 + 이름 입력 + 저장 1. 대화상자 없음.
2. 390x844에서 카드가 열려도 초안 핀 전체와 출처가 보인다.
3. 홈의 지도 조작 상자는 휴대폰에서 메뉴가 닫혔을 때 지도 넓이의 15% 이하.
4. 추가 메뉴가 버튼과 8px 이내에 붙어 열린다. 최상위 선택지 3개.
5. 이름 표(2.5)의 옛 이름이 홈·도크·편집기에 남지 않는다: `grep -n "카테고리\|클러스터 보기\|사진 클러스터\|독립 GPX"`로 해당 파일 확인.
6. Kakao 키가 없는 환경에서 Enter 검색 결과가 나온다.
7. 휴대폰 경로 편집기에서 제목과 저장이 첫 화면에 있다.

---

## 6. 3단계 — 목록과 지도 연결, 장소 카드 하나, 여러 개 담기

### 6.0 트랙과 파일 소유

| 트랙 | 소유 파일 | 병렬 |
|---|---|---|
| **3A 목록·카드 부품** | 새 `lib/recordMapList.js`, 새 `tests/unit/recordMapList.test.js`, 새 `components/record-map/RecordListPanel.vue`, 새 `components/record-map/PlaceCard.vue`, 새 `e2e/record-list-panel.spec.js` | 병렬 |
| **3B 여러 개 담기** | `lib/personalRecordMaps.js`, `tests/unit/personalRecordMaps.test.js`, `components/record-map/PersonalRecordMapsPanel.vue`, 새 `e2e/personal-map-multi-add.spec.js` | 병렬 |
| **3C 통합** | `RecordMapHubWorkspace.vue`, `RecordMapHomeWorkspace.vue`, `UnifiedRecordMapCanvas.vue`, 2C가 소유한 e2e 파일 전부, `e2e/record-map.spec.js`, 새 `e2e/map-list-card.spec.js` | **3A·3B 뒤. 나눌 수 없음** |

### 6.1 트랙 3A

`recordMapList.js` (순수, 입력을 바꾸지 않음)

```js
placeRows(overview, { query })      // → [{ kind:'place', id, title, secondary, thumbnail, latitude, longitude, raw }]
tripRows(plans, trips, { query })   // → [{ kind:'trip', id, title, secondary:'10.03–10.05 · 기록 12 · 경로 2', bounds }]
routeRows(routes, { query })        // → [{ kind:'route', id, title, secondary, raw }]  내 경로 먼저, 여행별 묶음
tripBounds(trips, planId)
```
이름 거르기는 공백 정리 + 대소문자 무시.

`RecordListPanel.vue`: `MapSheet`(side left, size list) 안에
- 머리글 `목록`, `관리`(메뉴: `장소 전체 관리`, `여행 전체 관리`, `새 여행 만들기`), `접기`
- 탭 `role="tablist"`: `장소 N`, `여행 N`, `경로 N`
- 입력 `이름으로 거르기`
- 행 56px, 버튼 하나(`aria-pressed`로 선택 표시: 왼쪽 3px 띠 + 굵기), 보이는 행이 1440x900에서 8개 이상
- 장소 탭: `더 보기`(30개씩). 빈 상태 `아직 저장한 장소가 없습니다. 지도를 눌러 추가해 보세요.` / 거른 결과 없음 `‘{q}’와 맞는 기록이 없습니다.`
- props `tab`, `rows`, `counts`, `query`, `selectedKey`, `loading`, `hasMore`, `error`; emits `update:tab`, `update:query`, `select(row)`, `more`, `retry`, `manage('places'|'travel')`, `create-trip`, `close`.

`PlaceCard.vue`: props `item`, `kind`(marker/photo/cluster/route/place/trip), `activeMaps`, `busy`; emits `details`, `photos`, `add-to-map(mapId)`, `focus`, `play`, `delete-route`, `record-visit`, `close`. 루트 aria-label은 **`선택한 지도 항목` 그대로**, `data-map-selection-controls`도 유지(`unified-map-pin-anchor.spec`가 씀).

| 종류 | 버튼 |
|---|---|
| 내 장소 | `자세히`, `사진`(있을 때), `방문 기록`, `지도에 담기` |
| 내 여행 사진·기록 | `자세히`, `사진`, `여행 보기` |
| 여행 경로 | `지도에서 보기`, `여정 재생`, `자세히` |
| 내 경로 | `지도에서 보기`, `자세히`, `경로 삭제`, `지도에 담기` |
| 공유받은 여행 | `자세히`(공유함으로) |

`지도에 담기`는 개인 지도 목록을 펼친다. 지도가 없으면 `새 지도 만들기`.

### 6.2 트랙 3B

`personalRecordMaps.js`

```js
// 한 번의 GET→PUT으로 여러 개. 이미 있는 것은 건너뛴다.
const addLayers = async (id, items) => { added, skipped } | false
```
- `mutate` 한 번 안에서 처리하고 결과를 바깥 변수에 담는다. 소유 목록에 없는 항목이 하나라도 있으면 전체를 거부한다(기존 `addLayer`의 검사와 문구 재사용).
- 지도당 레이어 500개 제한을 넘으면 저장하지 않고 `한 지도에는 500개까지 담을 수 있습니다.`(서버 제한과 같다: `PersonalMapService.java:27-29`의 `@Size(max = 500)`.)
- 알림: `5개를 담았습니다.` / `5개를 담았습니다. 이미 있던 2개는 건너뛰었습니다.` 모두 중복이면 요청 없이 `모두 이미 담긴 기록입니다.`
- 409 처리는 `run()`이 이미 한다. 실패하면 사용자의 선택을 유지한다.

`PersonalRecordMapsPanel.vue`: `기록 추가`의 select 두 개를 검색 + 종류 탭 + 체크박스 목록 + `선택한 N개 담기`로 바꾼다. 이미 담긴 항목은 `담김` 표시와 비활성. 장소 검색은 이미 받은 `catalog.PLACE`만 거르지 말고 2자 이상이면 `searchMyRecordPlaces(q)` 결과를 합친다(목록 일부만 받은 사용자를 위해). 결과로 받은 장소는 emit `catalog-places(places)`로 홈에 알려 `hydrated.places`에 합친다(소유 검사 통과용). emit `add-layers(id, items)`. 순서 변경·숨김·삭제·이름 변경은 그대로.

### 6.3 트랙 3C

1. **홈의 위쪽 `기록 관리` nav를 없앤다.** `장소 관리`·`여행 관리`는 목록의 `관리`로, `공유받은 여행`은 `보기` 옆 버튼(배지 포함)으로 옮긴다. 이 버튼 이름과 배지 aria-label(`승인 대기 N건`)은 그대로.
2. 목록 상태: `listOpen`(데스크톱 기본 true, 휴대폰 기본 false. `sessionStorage`에 저장하지 않는다), `listTab`, `listQuery`, `listPage`. 장소는 `recordMapApi.overview({ q, page, size: 30, state: 'ALL' })`를 250ms 뒤 부르고 순번으로 늦은 응답을 버린다. 여행·경로는 이미 받은 데이터를 거른다. 활성 개인 지도가 있으면 목록도 그 지도 것만 보인다.
3. **목록 선택** `selectRow(row)`
   - 장소: `pinnedPlaces`에 넣어 마커가 반드시 생기게 하고(현재 범위 밖·보기 필터 밖이어도), 개인 지도·모음 필터에서 제외되지 않도록 `placeMap`에서 `pinnedPlaces`를 필터 뒤에 더한다. `nextTick` 후 `buildHomeMapLayers`가 만든 마커를 찾아 `selectItem('marker', marker)`, `focusTarget = { requestId: ++n, latitude, longitude }`.
   - 여행: `tripBounds`로 맞춘다. `UnifiedRecordMapCanvas`에 `fitBounds(bounds)`를 expose하고 `panel.fitToAll({ bounds })`를 부른다(기존 인자).
   - 경로: `mapCanvas.focusRoute(route)`.
   - 핀을 누르면 같은 카드가 열리고 목록에 그 행이 있으면 표시·스크롤한다. **지도와 목록이 서로를 부르는 무한 반복을 막기 위해** 이동은 목록·검색 선택에서만 하고 핀 선택에서는 하지 않는다.
4. 선택 영역(`.record-map-home__selection`)을 `PlaceCard`로 바꾼다. `openSelection()`은 `자세히`가 된다. 도크는 상세·편집에만 쓴다.
5. `경로 선택` 메뉴는 목록의 경로 탭으로 대신하고 지운다. `chooseRoute`의 초점 복귀 규칙은 목록 행 초점 유지로 대신한다.
6. 휴대폰 지도 시작 위치: nav가 없어지므로 y ≤ 128px. 안 되면 `body:has(.record-map-hub)`의 압축 헤더 여백을 줄인다. 테마 전환 버튼은 계속 보여야 한다.
7. 하단 `목록` 버튼(휴대폰, 왼쪽 아래)은 `data-pet-keepout`, 출처와 겹치지 않는다.

테스트 다시 쓰기 (3C)

| 지금 | 변경 |
|---|---|
| `장소 관리` 버튼(`record-map.spec.js`, `personal-…spec.js`, `fullscreen-controls`) | 도움 함수 `openPlaces(page)`를 `목록 열기(휴대폰만) → 관리 → 장소 전체 관리`로. 이후 검사는 그대로 |
| `nav[aria-label="기록 관리"]`의 위치·겹침 검사 | 대상이 사라지므로 같은 검사를 `공유받은 여행` 버튼과 목록에 적용 |
| `경로 선택` → 경로 버튼 → 초점 | 경로 탭 행 선택 → region에 요약 문구, 지도 중심 이동, 초점은 행에 유지 |
| `상세 보기 및 관리`, `고급 여행 지도·재생 열기` | `자세히`, `여정 재생` |
| `내 기록` combobox + `추가` | 종류 탭 + 체크 + `선택한 1개 담기`. PUT 본문 검사 그대로 |
| 선택해도 지도 크기·위치가 안 변한다는 검사(`marker-modes`) | 핀 선택에는 그대로 유지 |

새 테스트: 목록에서 화면 밖 장소 선택 → 마커가 보이는 영역 안, 카드 열림, 모달 0개 / 핀 선택 → 목록 행 표시, 지도 중심 불변 / 5개 한 번에 담기 → GET 1, PUT 1 / 휴대폰 목록 → 카드 → 닫기 → 스크롤 위치 복원 / 뒤로 가기는 도크만 닫음.

### 6.4 3단계 완료 기준

1. 1440x900에서 목록 폭 360px, 장소 행 8개 이상 보임.
2. 목록·핀·검색 어느 쪽으로 골라도 같은 카드(`선택한 지도 항목`)가 열리고 모달은 열리지 않는다.
3. 390x844에서 지도 상단 y ≤ 128, 지도 하단이 화면 끝 8px 이내. 목록·카드가 열려도 고른 핀이 보인다.
4. 개인 지도에 10개를 담는 데 PUT 1회.
5. 캔버스 재생성 없음(`data-personal-map-identity`).

---

## 7. 4단계 — 여행 지도 합치기, 지도 우선 공유 화면

### 7.0 트랙과 파일 소유

| 트랙 | 소유 파일 | 순서 |
|---|---|---|
| **4A 재생 추출·공개 여행** | 새 `lib/useTravelJourneyPlayback.js`, 새 `tests/unit/useTravelJourneyPlayback.test.js`, `components/TravelPublicMapShareWorkspace.vue`, `components/TravelMyMapWorkspace.vue`, `components/TravelMyMapClusterPanel.vue`, `components/TravelJourneyPlaybackControls.vue`, `e2e/travel-map-display-modes.spec.js`, `e2e/mobile-travel-modal.spec.js` | 먼저 |
| **4B 여행 보기 부품** | 새 `lib/recordMapTripView.js`, 새 `tests/unit/recordMapTripView.test.js`, 새 `components/record-map/TripToolbar.vue`, 새 `components/record-map/TripShareDialog.vue`, 새 `e2e/trip-share-dialog.spec.js` | 4A와 병렬 |
| **4D 공개 장소 모음** | `components/RecordMapWorkspace.vue`, `components/RecordMapSidebar.vue`, 새 `e2e/record-map-public.spec.js` | 4A와 병렬 |
| **4C 통합** | `RecordMapHubWorkspace.vue`, `RecordMapHomeWorkspace.vue`, `UnifiedRecordMapCanvas.vue`, `TravelWorkspace.vue`, `App.vue`, `lib/recordMapView.js`, `tests/unit/recordMapView.test.js`, `style.css`, `e2e/fixtures/travelMock.js`, `e2e/record-map.spec.js`, `e2e/travel-*.spec.js`·`photo-orientation`·`mobile-usability`(255행), 2C의 e2e 파일, 새 `e2e/trip-view.spec.js`, `TravelMyMapWorkspace.vue`(삭제). 4A 뒤에는 `TravelMyMapClusterPanel.vue`·`travel-map-display-modes.spec.js`도 소유 | **4A·4B 뒤. 나눌 수 없음** |

4단계는 한 번에 넣지 않는다. 4C는 C1(호스트 구조) → C2(여행 보기 기능) → C3(옛 화면 삭제)로 나눠 각각 테스트를 통과시킨다. C3 전까지 옛 화면을 되살릴 수 있어야 한다.

### 7.1 트랙 4A

1. `useTravelJourneyPlayback({ photos, routes, active, focusTarget, loadPhotoDetail, resolvePhotoLeg })`에 `TravelMyMapWorkspace.vue` 542~873, 1086~1131, 1514~1533행의 재생 코드를 옮긴다. **함수·ref 이름을 그대로** 둔다(`toggleJourneyPlayback`, `setJourneyPlaybackSpeed`, `handleJourneyDayChange`, `pauseJourneyRoutePlayback`, `scheduleNextJourneyPhoto`, …). 두 화면에서 다른 부분(사진 상세 요청, 공유 토큰)만 인자로 받는다. 타이머는 composable의 `onScopeDispose`에서 정리한다.
2. 순서: ① 추출해 비공개 화면에 적용, 기존 테스트 통과 ② 공개 화면에 적용 ③ 동작을 바꾸지 않았는지 `travel-map-display-modes.spec.js` 전부 통과.
3. **공개 `#travel-share/<token>`**
   ```
   ┌ 여행 이름 · 기간 · 공유한 사람   ◉ ┐  한 줄, 휴대폰 ≤ 56px
   │ [여정 재생] [묶음|핀]              │
   │              지  도                │  높이 calc(100dvh - 헤더 - 8px), 최소 420px
   ├────────────────────────────────────┤
   │ 통계 · 일자별 · 소개               │  아래로 스크롤
   ```
   설명·통계는 지우지 않고 지도 아래로 옮긴다. `여정 재생`은 전체 화면 전환 후 재생을 시작한다. `TravelMyMapClusterPanel`의 `defineExpose`에 `setFullscreen`을 추가한다. 만료·오류·빈 상태 화면은 그대로.
4. 테스트: `display-modes`의 `public` 변형 유지. 레이아웃 좌표 검사는 새 배치 값으로만 바꾸고 "미리보기가 지도 안에 있다", "조절 손잡이 키보드 동작" 같은 관계 검사는 유지한다. `mobile-travel-modal.spec.js`의 공개 테스트(전체 화면, 사진 모달 색)는 수정 없이 통과해야 한다. 추가: 390x844에서 지도 상단 y ≤ 120.

### 7.2 트랙 4B

`recordMapTripView.js` (순수)

```js
export const TRIP_ROUTES = ['my-map', 'public-trips']
export function tripViewFilter(rows, { planId, planIds, country, region, day }) // 기존 933–1170행 필터의 순수 버전
export function tripStats(rows)     // 요약 수치
export function tripDays(rows, plan)
```
`TripShareDialog.vue`: `TravelMyMapWorkspace` 87~97, 1172~1289행의 공유 대화상자를 그대로 옮긴다. 제목 `여행 지도 공유`, 모든 문구·요청·토큰 처리 동일. props `open`, `plans`, `planId`; emits `close`, `changed`. 헤더에 `AmountPrivacySlot`.
`TripToolbar.vue`:

```
내 여행 지도  [여행 선택 ▾]  [사진 추가]  [여정 재생]  [⋯]
```
- `<h2>내 여행 지도</h2>`(휴대폰은 시각적으로만 숨김), `.travel-map-trip-select select` + `aria-label="여행 선택"`, 첫 선택지 `전체 여행`.
- `⋯` 메뉴: `＋ 사진·GPX·장소 추가`, `기록 목록·편집`, `여행 정보 수정`, `새 여행 만들기`, `경로 관리`, `지도 공유`.
- `.travel-map-import-notice`(가져오기 결과 알림)와 `.travel-map-selected-record`(이 기록 수정 / 이 기록에 사진 추가) 유지.
- emits: `select-plan`, `add-photos`, `play`, `open-import`, `open-memories`, `open-setup`, `create-travel`, `open-routes`, `share`, `dismiss-notice`.

### 7.3 트랙 4D — 공개 `#record-map-share/<token>`

지도 시작 위치는 이미 휴대폰 약 y=95로 낮다. 바꿀 것: 머리글을 한 줄로(모음 이름 + `공유된 자료 · 읽기 전용` + 슬롯), 지도 높이는 화면 끝까지, 목록은 3단계 목록과 같은 모양(왼쪽 360px / 아래 시트), 선택 시 모달 대신 지도 이동 + 카드, `자세히`에서 기존 상세. **`SharedSourceOverlay.vue`가 쓰는 props(`public-view`, `calendar-grant-id`, `place-focus-request`)와 `place-focus-consumed` emit은 바꾸지 않는다.** 읽기 전용 화면에 편집 버튼이 나오지 않는지(`record-map.spec.js` 478, 538행의 검사)를 새 스펙에도 둔다. 새 스펙은 기존 두 테스트의 모의 데이터를 복사해 쓰고 `record-map.spec.js`는 4C가 소유한다.

### 7.4 트랙 4C

**C1. 호스트 구조 (`RecordMapHubWorkspace.vue`)**

```
<RecordMapHomeWorkspace v-show="homeVisible" :view="tripRoute ? 'trip' : 'all'" :trip="tripState" :active="homeVisible" … />
<TravelWorkspace v-if="tripRoute || offHomeTravelRoute" external-map @map-state="tripState = $event" ref="travelRef" … />
```

- `tripRoute = ['my-map','public-trips'].includes(route)`. `travel` ↔ `my-map` 이동에서 Home은 해제되지 않는다. `mode` 변수와 `record-map-mode-switch` nav는 없어진다.
- 다른 여행 라우트(`travel-log`, `photo-album`, `travel-money`)는 지금처럼 `TravelWorkspace`만 보인다. 이 화면들의 위쪽에는 `기록 지도로` 링크(`#travel`) 하나만 둔다.
- `TravelWorkspace.vue` 새 prop `externalMap: Boolean`. true면 `TravelMyMapWorkspace`를 렌더링하지 않고 상태를 emit한다: `map-state { active: primaryTab === 'map', planId, plans, reloadKey, notice }`. `defineExpose({ openImport, openRecordEditor, openMemories, openRoutes, openPhotos, openPhotoEditor, openTravelManager, openTravelSetup, selectPlan, dismissNotice })`. 대화상자(가져오기, 기록 편집)는 계속 이 파일이 가진다.
- `primaryTab`이 `map`이 아니면(설정·사진·지출) Home은 `v-show`로 숨기고 `active=false`를 캔버스에 넘긴다. 돌아오면 크기를 다시 재고(`resizeMap`) 위치는 그대로다.
- 지도 화면일 때 `TravelWorkspace`의 보이는 내용이 없어야 한다(대화상자 제외).
- 포커스 요청(`sourceType: map / photo-editor / memory / route / plan`)은 지금처럼 `TravelWorkspace`가 받는다. `map`은 `planId`를 바꾸고 Home은 `trip.planId` 변화로 맞춘다.
- `lib/recordMapView.js`의 `hubModeForRoute`/`hubHashForMode`는 새 구조에서 쓰이지 않으면 지우고 단위 테스트(102~107행)는 `isTripRoute()` 검사로 바꾼다. 해시 → 화면 관계 검사는 모두 남긴다.

**C2. 여행 보기 (`RecordMapHomeWorkspace.vue`)**

- `view === 'trip'`으로 들어갈 때 `allViewState = { preferences, viewPreset, displayMode, 필터, personalMapId }`를 저장하고, 나올 때 그대로 되돌린다. 여행 보기의 상태는 **저장한 보기에 저장하지 않는다**(이 화면에서는 `현재 보기 저장`을 숨긴다). `#my-map`으로 처음 들어온 경우 저장한 보기를 적용하지 않고, `#travel`로 갈 때 적용한다.
- 여행 보기: 내 여행 레이어만, 개인 지도 없음, `selectedTrip = trip.planId`. 여행이 바뀌면 그 여행에 맞춘다. 사용자가 전체 여행을 고르면 전체에 맞춘다.
- 위쪽 도구: 검색 상자 아래에 `TripToolbar`. 저장 카드의 저장할 곳 기본값은 현재 여행.
- 보기 메뉴에 `국가`, `지역`, `날짜` 필터를 이 화면에서만 추가한다. 기존 `지도 필터와 요약`의 여행별/국가별/지역별 다중 선택과 요약 수치를 여기로 옮긴다. 하나도 빼지 않는다.
- 목록은 `여행` 보기에서 탭이 `기록 | 경로`가 된다. `여행별 구분` + `경로 관리`는 경로 탭으로.
- 재생: `useTravelJourneyPlayback`을 Home에서 한 번 만든다. 조작판은 `workspace-overlays` 슬롯 안에 둔다(전체 화면 전용 슬롯 `fullscreen-controls`는 workspaceLayout에서 쓸 수 없다). 재생 중에는 목록·카드·초안을 닫고 지도 탭 저장을 끈다. `journeyPlaybackActive`를 캔버스 → ClusterPanel로 전달한다.
- 사진 보기: 기존 `openPhotoPreview`/`TravelPhotoLightbox`를 쓴다. 옛 화면에만 있던 대표 사진 지정(897행 근처 `representative`)과 묶음 상세 더 불러오기를 함께 옮긴다. id는 Home의 `sourceMediaId`, `sourceClusterId`, `sourceRecordId`를 쓴다. **마커의 합성 id(`myTrips:…`)를 API에 보내면 안 된다.**
- 파일 끌어다 놓기(428~484행)와 `사진 추가`는 `travelRef.openImport({ files, mode:'photos', planId })`. 끌어다 놓기는 여행 보기에서만.
- `reloadKey`가 바뀌면 `refresh()`를 부르고 위치는 유지한다(기존 테스트 `the map refreshes in place`).
- 장소 카드의 `여정 재생`·`여행 보기`는 `window.location.hash = 'my-map'` + 여행 선택. 이미 여행 보기면 해시를 바꾸지 않는다.
- 뒤로 가기: `#travel` → `#my-map`은 브라우저 기록 한 칸. 여행 선택 변경은 기록을 만들지 않는다.

**C3. 삭제** — `TravelMyMapWorkspace.vue`를 지운다. 조건: `grep -rn "TravelMyMapWorkspace" frontend/src frontend/e2e frontend/tests`가 0건, 아래 기능 점검표가 모두 통과.

기능 점검표 (옛 화면에서 하던 일이 새 화면에서 되는지)

| 기능 | 새 위치 |
|---|---|
| 여행 선택·전체 여행, 옛 링크로 여행 미리 선택 | TripToolbar, `trip.planId` |
| 여행 만들기/정보 수정/기록 목록/경로 관리 | ⋯ 메뉴 → TravelWorkspace |
| 사진 추가, 가져오기, 끌어다 놓기, 결과 알림 | TripToolbar, 드롭 영역 |
| 여행·국가·지역 필터, 요약 | 보기 메뉴 |
| 묶음/핀 | 보기 메뉴 표시 모드 |
| 묶음 상세, 큰 사진, 대표 사진, 사진 편집 | 카드 + Lightbox |
| 이 기록 수정 / 사진 추가 | `.travel-map-selected-record` (카드 안) |
| 일자별 재생, 속도, 경로 따라가기, 다음 날 전환 | 재생 조작판 |
| 지도 공유 링크 만들기·끄기 | TripShareDialog |
| 전체 화면, Esc 순서, 초점 복귀 | 캔버스 |

테스트 다시 쓰기 (4C)

| 테스트 | 변경 |
|---|---|
| `fixtures/travelMock.js` `openMap()`, `openImport()`, `openLegacyList()` | 도움 함수만 바꾼다. `openMap`은 `/#my-map` → 제목 `내 여행 지도`(휴대폰은 `toBeAttached`가 아니라 접근성 이름으로 확인) → select. `openImport`·`openLegacyList`는 `⋯`를 먼저 누른다. `travel-import`, `travel-photo-add`, `photo-orientation` 본문은 원칙적으로 그대로 |
| `travel-map-display-modes.spec.js` `private` 변형(138, 209, 345, 446, 492, 542, 583, 729행) | `private` 마운트가 사라진다. ClusterPanel 자체 동작(미리보기 크기 조절, 배치, 확대)은 `panel` 마운트로 옮기고, 화면 흐름(재생, 필터, 상세)은 `trip-view.spec.js`에서 `#my-map`으로 같은 검사를 한다. 옮긴 검사 목록을 PR/커밋 설명에 적는다. `public` 변형은 그대로 |
| `mobile-usability.spec.js` 255행 | `private` → `#my-map` 전체 화면 재생 조작판, `public` 그대로 |
| `record-map.spec.js` | 전체 폭 `내 장소` 화면이 없어진다. 지도가 필요 없는 검사는 `openPlaces`(도크). 지도가 필요한 검사: 333(투명 핀·테마), 573(목록 넘김이 지도를 다시 부르지 않음), 593/684/735/756(위치 검색 핀), 620(드래그에도 크기 유지), 653(겹침)은 **홈 지도**에서 같은 결과를 검사한다. 790행(깊은 링크·뒤로 가기)은 `#travel`, `#my-map`, `#travel-log` 사이로. 808행은 홈의 `공유받은 여행` 배지. 391행("기록 지도는 여행 재생을 보여 주지 않는다")은 `#travel`에 재생 조작판이 없고 `#my-map`에는 있다로 바꾼다 |
| `unified-map-marker-modes.spec.js` 227행 | `여정 재생` → 여행 보기, select 값 `1`, **캔버스가 같은 요소인지** 추가 |

새 `trip-view.spec.js`: `#my-map` 직접 진입, `#travel`에서 이동 후 뒤로 가기(보기 상태 복원), 여행 미리 선택(달력·가계부 링크에서 온 포커스 요청 포함), 재생 시작/일시정지/다음 날, 대표 사진 지정 요청의 id, 끌어다 놓기, 공유 대화상자, 설정 탭 다녀와도 위치 유지, 저장한 보기가 바뀌지 않음, 휴대폰 지도 상단.

### 7.5 4단계 완료 기준

1. 390x844: `#my-map` 지도 상단 y ≤ 128, `#travel-share` ≤ 120, `#record-map-share` ≤ 100. 지도 하단은 화면 끝 8px 이내(공개 여행은 첫 화면 안).
2. `#travel` ↔ `#my-map` 이동 때 `.leaflet-container` 요소가 같다.
3. 기능 점검표 모든 줄에 통과한 e2e가 하나 이상 있다.
4. `#my-map`, `#public-trips`, `#travel-log`, `#photo-album`, `#travel-money`, `#travel-share/…`, `#record-map-share/…`가 모두 열린다.
5. `TravelMyMapWorkspace.vue`가 없고 재생 코드가 한 곳에 있다.

---

## 8. 저장된 데이터 호환

| 데이터 | 규칙 |
|---|---|
| 저장한 보기 (`record-map-display`, version 1) | payload 모양·version을 바꾸지 않는다. 필드가 빠진 옛 payload(`displayMode`만 있는 것, 알 수 없는 `viewPreset`)는 `normalizeHomePreferences`와 기존 검사로 기본값이 된다. 단위 테스트에 빈 객체, 일부 필드, 없는 여행 id 3건을 둔다 |
| 옛 해시 (`#my-map`, `#public-trips` …) | `App.vue`의 `travelRouteKeys`(275행)와 `resolveRouteState`를 줄이지 않는다 |
| 개인 지도 | 레이어 종류·순서·`visible`·`revision`을 그대로 쓴다. `addLayers`는 기존 순서 뒤에 붙인다 |
| 공유 토큰 | 공개 API 경로와 해시 형식을 바꾸지 않는다. 만료·취소 처리 유지 |
| 달력·가계부에서 오는 포커스 요청 | `placeFocusRequest`, `recordFocusRequest`의 `token` 소비 규칙(한 번만, `*-consumed` emit) 유지 |

## 9. 위험과 확인할 수 없는 것

| 위험 | 대응 |
|---|---|
| 4C가 크고 한 사람이 해야 한다 | C1/C2/C3로 나누고 각각 전체 지도 스펙 통과. C3는 마지막 |
| 지도 탭이 저장 카드를 열어 실수로 핀이 생김 | 저장 전에는 서버에 아무것도 보내지 않는다. 닫기 규칙과 260ms 대기를 테스트로 고정 |
| 금액 컨트롤 이동이 다른 화면에 영향 | 페이지 슬롯이 없으면 지금과 같은 자리. `amount-privacy-modal-control`, `calendar-amount-privacy-t03`, `t02-…`, `t08-…`를 함께 돌린다 |
| `style.css` 순서·특이도로 다른 화면이 바뀜 | 새 규칙은 지도 클래스 안으로 한정. `app-theme-audit.spec.js` 실행 |
| 장소가 아주 많은 사용자 | 목록은 30개씩, `pinnedPlaces`는 최대 20개만 유지(오래된 것부터 제거) |
| 검색 요청 한도(분당 40, 하루 400, 일기와 공유) | 350ms 지연 + 2자 이상. 429 문구에 기다릴 시간 표시 |

**Kakao 키 없이는 확인할 수 없는 것** (로컬에는 키가 없다. 단위·e2e는 모의 응답으로만 확인한다)

- 실제 Kakao 결과의 품질·순서, `near`의 효과, 주소 형식이 `regionFromAddress` 규칙과 맞는지
- 키가 있을 때 해외 검색이 비고 Nominatim으로 넘어가는 실제 흐름
- 실제 한도와 오류 응답
- Kakao 이용 약관이 결과를 OSM 지도 위에 표시하고 좌표를 저장하는 것을 허용하는지. 일기에서 이미 쓰는 방식이지만 이 문서에서 약관을 확인하지 않았다

그 밖에 확인하지 않은 것: 실제 휴대폰 기기(에뮬레이션만), 화면 읽기 프로그램, 실제 계정의 대량 데이터.

## 10. 테스트 실행 방법

프런트엔드 (`frontend`)

```bash
npm run test:unit
npx vite --port 5310 --strictPort --host 127.0.0.1      # 트랙마다 다른 포트. 끝나면 자기가 띄운 프로세스만 종료
E2E_BASE_URL=http://127.0.0.1:5310 E2E_START_LOCAL_SERVER=0 \
  npx playwright test e2e/map-home-view.spec.js --project=chromium-desktop --project=chromium-mobile --reporter=line --output /다른/임시/폴더
npm run build
```

- 여러 트랙이 동시에 전체 스펙을 돌리면 부하로 실패가 생긴다. 실패한 테스트는 `--workers=1`로 혼자 다시 돌린 뒤 판단한다.
- 단계 끝 전체 확인: `record-map`, `record-map-public`(4단계), `unified-*`, `personal-*`, `map-*`, `place-quick-card`, `record-list-panel`, `trip-*`, `travel-*`, `photo-*`, `mobile-travel-modal`, `mobile-usability`, `amount-privacy-modal-control`, `calendar-pet-movement`, `diary-map-pins`, `integrated-calendar`(공유 장소 화면), `app-theme-audit`. 3절의 범위 밖 실패 외에는 새 실패가 없어야 한다.

백엔드 (이번 작업은 고치지 않는다. 고친 경우에만)

```bash
cd /c/project/calen/backend
JAVA_HOME=/c/jdk-17 ./gradlew test --tests 'com.playdata.calen.recordmap.*'
JAVA_HOME=/c/jdk-17 ./gradlew test --tests 'com.playdata.calen.calendar.*'
```
패키지별로 돌린다(한꺼번에 돌리면 메모리 부족). `BackendArchitectureTest.migratedCoresDependOnlyOnTheirPortsAndPureBusinessValues`는 HEAD에서 이미 실패한다. `recordmap`에서 `calendar`를 참조하면 패키지 순환이 생기므로 검색 재사용은 프런트엔드에서만 한다.

## 11. 선택 작업 (사용하지 않는 코드)

본 작업과 따로, 사용자가 원할 때만. 지우기 전에 `grep`으로 다시 확인한다.

| 대상 | 근거 |
|---|---|
| `components/TravelPublicTripsWorkspace.vue` | import하는 곳을 찾지 못함 |
| `components/TravelCommunityWorkspace.vue` | import는 있으나 `LEGACY_TRAVEL_SHARING_ENABLED=false`라 렌더링되지 않음. 되살릴 계획이 없을 때만 |
| `TravelMyMapInspectorPanels.vue`와 큰 사진(`TravelPhotoLightbox.vue`)의 `currentPhotoId` | 위의 `TravelPublicTripsWorkspace.vue`만 쓴다 |
| `record-map/TripToolbar.vue`의 `selectedRecord`와 그 안내 줄 | Home이 넘기지 않는다. 고른 기록은 카드가 보여 준다. `trip-share-dialog.spec.js`가 함께 확인하므로 같이 지운다 |
| `TravelWorkspace.vue`의 `externalMap` 조건 | 다른 화면 안에 든 경우가 아니면 늘 참이다 |
| `style.css`의 `travel-`, `public-` 클래스 약 130개 | `src`에서 쓰는 곳을 찾지 못함. 실행 중에 만드는 이름인지 하나씩 확인한다 |
| `RecordMapWorkspace.vue`의 전체 폭 개인 화면 분기 | 4단계 뒤 사용자가 갈 수 없음. 공개 화면과 코드를 같이 쓰므로 주의 |

## 12. 결정 기록

| 번호 | 결정 | 이유 | 버린 대안 |
|---|---|---|---|
| D1 | 저장한 보기를 처음부터 전부 적용하고, `저장한 보기 적용 중`과 `내 기록 전체`를 보여 준다 | "저장"을 눌렀는데 다음에 다른 화면이 나오면 저장 실패로 보인다. 원래 의도(좁은 보기 때문에 기록이 사라져 보이는 문제)는 표시와 한 번에 되돌리기, 빈 결과 자동 되돌리기로 막는다 | 지금처럼 버튼을 눌러야 적용 |
| D2 | 지도 탭이 바로 저장 카드를 연다 | 승인된 목표. 모드 전환 없이 한 번에 | `추가` 모드에서만 탭 허용 (실수는 줄지만 단계가 는다) |
| D3 | `#my-map`을 홈 하나로 합치되 `TravelWorkspace`는 대화상자·설정·지출의 주인으로 남긴다 | 663줄의 흐름과 포커스 요청 처리를 다시 쓰지 않는다 | 모두 Home으로 이동, 또는 두 지도를 유지 |
| D4 | 검색은 `일기용 Kakao 주소 → 기존 서버 Nominatim` 순서로 프런트엔드에서 합친다 | 백엔드 변경 없음, 해외 검색 유지, 기존 모의 응답 유지 | 백엔드 통합 엔드포인트 (패키지 순환) |
| D5 | 저장할 곳이 여행이면 여행 기록 하나만 만든다. 내 장소에 복사하지 않는다 | 중복 핀을 막는다. 내 장소로도 필요하면 기존 `여행 장소 가져오기` | 두 곳에 저장 |
| D6 | 시트·카드는 모달이 아니다 | 지도를 계속 움직일 수 있어야 하고, 모달 속성은 스크롤 잠금·뒤로 가기·금액 컨트롤을 함께 움직인다 | `aria-modal` 시트 |
| D7 | 빠른 보기·레이어·표시 모드는 화면만 합치고 상태와 저장 형식은 유지한다 | 옛 저장 데이터가 그대로 동작한다 | 상태 재설계 + version 2 |
