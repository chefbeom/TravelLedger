# 가계부 '간단 입력' 화면과 입력 화면 구성 선택 — 작업 지시서

> 작성: 2026-12-28 · 기준 커밋: `91c6eb6f` (main) · 대상: `frontend/` (백엔드 코드는 바꾸지 않는다)
> 이 문서는 구현자가 **이 문서만 보고** 작업하도록 썼다. 문서에 없는 판단이 필요하면 멈추고 조정자에게 묻는다.

요청 요약

- 가계부에 달력이 없는 순수 입력 화면 **"간단 입력"** 을 추가한다.
- 화면 구성을 둘 중 하나로 고르게 한다.
  - **함께 보기** (2안, 지금 방식): 달력 가계부 화면 안에 달력과 입력 폼이 같이 있다.
  - **따로 보기** (1안): 달력 가계부에는 달력만 있고, 입력은 "간단 입력" 탭에서 한다.
- 기본값은 **함께 보기**. 선택은 계정별로 **서버에** 저장한다 (localStorage 아님).
- 따로 보기에서도 기존 기능을 하나도 잃지 않는다. 영수증·거래내역 인식, 등록 취소, 등록 후 공유, 정기결제로 등록, 외화, 분할 결제·할부, 제목 제안이 모두 간단 입력에서 된다.

이 문서가 정한 것 (한눈에)

| 항목 | 결정 |
|---|---|
| 입력 폼 재사용 | `CalendarWorkspace.vue`의 입력 패널을 **`LedgerEntryEditor.vue`로 추출**해 두 화면이 같이 쓴다 (§2.1) |
| 영수증 분석 창 | `CalendarWorkspace.vue`에 **그대로 둔다**. 간단 입력에서 누르면 달력 탭으로 잠깐 넘어가 창을 열고, 닫으면 돌아온다 (§2.2) |
| 구성 값 | `combined`(함께 보기) / `separate`(따로 보기). 기본값 상수 `DEFAULT_LEDGER_ENTRY_LAYOUT` 한 줄 (§2.3) |
| 저장 위치 | 기존 범용 API `layout-settings/{scope}` 의 새 scope **`household-entry-layout`**. 백엔드 변경 없음 (§4) |
| 새 탭 | 키 **`simple-entry`**, 이름 **"간단 입력"**, "달력 가계부" 바로 뒤. 따로 보기일 때만 보인다 (§2.4) |
| 전환 위치 | 가계부 상단 패널의 "메뉴 표시 설정" 옆 **"입력 화면 구성"** 버튼. 개인화 설정 창에는 안내 문단 (§3.2) |
| 방금 입력한 내역 | 이 화면을 연 뒤 저장한 내역을 메모리에 최대 10건 보관. 새 조회 API 없음 (§2.7) |
| 새 파일 | 컴포넌트 3개, lib 1개, CSS 1개, 단위 테스트 1개, e2e 스펙 1개 (§5.0) |
| 작업 분배 | 물결 1 에서 **패키지 4개가 동시에** 시작한다 (파일이 겹치지 않는다). 물결 2 는 연결 1개, 물결 3 은 검증 3개가 동시에 (§5.0). 패키지 사이의 약속은 §5.1 에 먼저 고정했다 |

---

## 0. 꼭 지킬 규칙

어기면 되돌린다. 구현 전에 끝까지 읽는다.

1. **함께 보기에서는 화면과 동작이 지금과 같아야 한다.** 허용된 차이는 아래 셋뿐이다.
   - (a) 가계부 상단 패널의 "메뉴 표시 설정" 버튼 옆에 "입력 화면 구성" 버튼 1개가 생긴다. 같은 줄에 놓는다 (좁은 화면에서만 줄바꿈).
   - (b) "개인화 설정 → 거래 입력" 구역 맨 아래에 안내 문단 1개가 생긴다.
   - (c) 입력 폼 DOM에 `data-entry-field` 속성이 붙고, Vue scoped 속성(`data-v-*`)이 달라진다. 화면에는 영향이 없다.
   - 이 셋 외에 함께 보기에서 보이는 것·눌리는 것·저장되는 것이 달라지면 버그다.
2. **입력 폼 코드는 한 벌만 둔다.** 폼 마크업, 시간 입력 보정, 금액 표시, 금액 숨김 차단 로직은 `LedgerEntryEditor.vue` 한 곳에만 있다. 간단 입력용으로 복사하지 않는다.
3. **저장·수정·삭제·되돌리기는 `HouseholdWorkspace.vue`의 기존 함수를 그대로 쓴다.** `submitEntry`, `removeEntry`, `undoLastEntryAction`, `fillEntryForm`, `resetEntryForm`, `buildEntryPayload` 의 계산·검증·API 호출을 바꾸지 않는다. 이 문서가 지정한 줄만 추가한다.
4. **백엔드를 바꾸지 않는다.** `backend/` 아래 파일을 수정하지 않는다. 필요해 보이면 멈추고 묻는다.
5. **저장된 달력 배치에서 `quick-entry` 항목을 지우지 않는다.** 서버 `HouseholdPersonalizationService.validateLayout` 이 `aggregate`, `calendar`, `quick-entry`, `sheet` 를 필수로 검사한다. 따로 보기는 **표시만** 숨긴다.
6. **`quickEntryPanelEnabled` 저장 값을 구성 전환 때문에 바꾸지 않는다.** `calendarViewPreferencePayload()` (`CalendarWorkspace.vue` 2170~2183줄)는 손대지 않는다.
7. **영수증 분석 창은 옮기지 않는다.** `CalendarWorkspace.vue` 템플릿 4304~5011줄과 관련 스크립트는 그대로 둔다. `scripts/verify-pwa-mobile-baseline.ps1` 이 이 파일 안의 `receiptFileInputRef`, `handleReceiptFileChange`, `receiptCameraInputRef`, `accept="image/*"`, `capture="environment"` 를 검사한다.
8. **건드리지 않는 곳.** 아래는 읽기만 한다.
   - `frontend/src/style.css` (38,094줄). 새 CSS는 새 파일에만 쓴다.
   - `frontend/src/styles/quickEntry.css`, `householdDesign.css`, `mobileUsability.css`.
   - `frontend/src/lib/calendarPersonalization.js`, `gridFootprint.js` (배치 계산).
   - `frontend/src/lib/api.js` (기존 `fetchLayoutSetting`, `saveLayoutSetting` 을 그대로 쓴다).
   - `frontend/src/components/PetCompanion.vue`, `AmountPrivacyControl.vue`, `AmountPrivacySlot.vue`, `LedgerPaymentOptions.vue`.
   - `CalendarWorkspace.vue` 의 배치·끌기·크기 조절 함수 (`handleWorkspaceKeydown`, `handlePaletteHeaderPointer`, `applyDesktopPaletteLayout`, `hydrateCalendarPanelLayout`, `updateQuickEntryRequiredRows` 등)와 영수증 관련 함수.
   - `frontend/e2e/fixtures/` 와 기존 e2e 스펙 파일 전부. 새 스펙은 새 파일 하나에만 쓴다.
   - `frontend/package.json`, lock 파일, `playwright.config.js`, `vite.config.js`.
   - `scripts/`, `.github/`, `docs/` 의 다른 문서.
9. **줄 끝과 BOM.** 이 저장소는 파일마다 작업 트리 줄 끝이 다르다 (`core.autocrlf=true`). 문서 작성 시 확인한 값:
   - `HouseholdWorkspace.vue`, `style.css` → `w/crlf`
   - `CalendarWorkspace.vue`, `HouseholdMenuSettings.vue`, `HouseholdPersonalizationDialog.vue`, `main.js`, `tests/unit/householdPrivacyRegression.test.js`, `e2e/fixtures/calendarPersonalization.js` → `w/lf`
   - 편집 전후에 `git ls-files --eol -- <경로>` 의 `w/` 값이 같아야 한다. `\r\r\n` 이 생기면 안 된다. `git diff --stat` 에서 파일 전체가 바뀐 것으로 나오면 줄 끝이 뒤집힌 것이다. 되돌리고 다시 한다.
   - 새 파일은 LF, BOM 없이 만든다.
10. **지정한 파일만 stage 한다.** `git add -A`, `git add .` 금지. 추적되지 않는 다른 파일은 남의 것이다. 지우거나 옮기지 않는다. `git stash`, `git checkout --`, `git restore` 로 남의 변경을 건드리지 않는다.
11. **공개 저장소다.** 코드, 테스트 데이터, 커밋 메시지에 실제 이름, 이메일, IP, 호스트 이름, 키를 넣지 않는다. 테스트 데이터는 "검증용 식사" 같은 가짜 값만 쓴다.
12. **전역 CSS 함정을 피한다** (§1.6). 새 클래스 이름에 `chip`, `badge`, `tag`, `modal`, `dialog` 를 쓰지 않는다. 색과 모서리는 전역 규칙이 `!important` 로 덮으므로 §3.13 의 접두 선택자를 쓴다.
13. **금액 숨김을 지킨다.** 금액 숨김 중에는 기존 거래의 제목·금액을 화면, `title`, `aria-label`, 확인 창 어디에도 내보내지 않는다 (§3.10).
14. **줄 번호는 기준 커밋 기준이다.** 다른 변경이 들어가면 번호가 밀린다. 항상 함수 이름이나 문자열로 다시 찾는다.
15. **한 파일은 한 번에 한 구현자만 고친다.** 파일의 주인은 §5.0 표에 있다. 자기 패키지의 파일만 만들고 고친다. 구현자들은 `main` 의 작업 폴더 하나를 같이 쓴다. `git stash`, `git checkout`, `git restore`, `git reset`, `git clean` 을 쓰지 않는다 (§5.2).
16. **패키지 사이의 약속(§5.1)을 혼자 바꾸지 않는다.** 이름, 속성, 이벤트, 선택자, 문구를 바꿔야 하면 멈추고 조정자에게 알린다. 다른 패키지가 같은 약속을 보고 동시에 만들고 있다.

---

## 1. 현행 분석 (코드 근거)

줄 번호는 `91c6eb6f` 에서 직접 읽어 확인했다.

### 1.1 화면 구조와 탭

| 위치 | 내용 | 이번 작업과의 관계 |
|---|---|---|
| `frontend/src/App.vue` 1424~1430 | `<HouseholdWorkspace :initial-tab :initial-calendar-focus>`. 라우터는 없다 | 바꾸지 않는다 |
| `App.vue` 641, 672 | `navigate('household', { householdTab: 'travel-ledger' })`, `{ householdTab: 'calendar', calendarFocus: true }` | 바꾸지 않는다. 672는 "달력에서 보기" 깊은 링크다 |
| `HouseholdWorkspace.vue` 102~103 | `CalendarWorkspace` 는 `defineAsyncComponent` 로 늦게 불러온다 | 간단 입력은 이 묶음을 불러오지 않아도 뜬다 |
| 같은 파일 252~263 | `householdDirectTabKeys` (탭 키 목록) | `'simple-entry'` 를 추가한다 |
| 같은 파일 264~265 | `hiddenHouseholdMenus`, `isHouseholdMenuVisible(key)` | 새 탭 버튼에도 같이 쓴다 |
| 같은 파일 489 | `householdTab = ref('dashboard')` | 새 값 `'simple-entry'` |
| 같은 파일 935~951 | `setHouseholdTab(tab)`. 모르는 키는 `'dashboard'` 로 보낸다. 떠나기 전 `isPreferenceNavigationAllowed()` 확인 | 함께 보기에서 `'simple-entry'` 요청은 `'calendar'` 로 돌린다 |
| 같은 파일 1548~1571 | `onMounted`: 분류·결제수단, 날짜 범위, 집계 설정, 달력 데이터, 여행 계획을 **어느 탭이든** 불러온 뒤 `calendarReady = true` | 간단 입력은 새 조회 없이 이 상태를 쓴다 |
| 같은 파일 5900~5903 | 화면 맨 위 알림 `div.feedback`. 5초 뒤 사라진다 (1600~1616 `setFeedback`) | 간단 입력 탭에서는 이 띠를 감추고 폼 안에 보여 준다 (§3.6) |
| 같은 파일 5926~5975 | 탭 버튼 묶음 `.household-primary-tabs` | "달력 가계부" 뒤에 "간단 입력" 버튼 |
| 같은 파일 5981 | `<HouseholdMenuSettings @change="hiddenHouseholdMenus = $event" />` | 옆에 "입력 화면 구성" 버튼을 둔다 |
| 같은 파일 6006~6100 | `<CalendarWorkspace v-else-if="householdTab === 'calendar'" …>`. 속성 약 40개, 이벤트 약 55개 | 속성 1개, 이벤트 1개를 더한다 |
| 같은 파일 6217 부근 | `<ManagementWorkspace v-else …>` 가 **모르는 탭의 기본 화면**이다 | 새 탭은 그 앞에 `v-else-if` 로 넣어야 한다 |
| `HouseholdMenuSettings.vue` 7~14 | 메뉴 목록 `groups`. scope `household-menu-visibility`, payload `{ hidden: [...] }` | 따로 보기일 때 "간단 입력" 항목을 더한다 |

### 1.2 입력 폼이 지금 있는 곳

`CalendarWorkspace.vue` 는 5,070줄이다. 스크립트 1~3453, 템플릿 3455~5013, scoped 스타일 5015~5070 (영수증 검수 항목 규칙뿐).

| 위치 | 내용 | 이번 작업과의 관계 |
|---|---|---|
| 템플릿 3597~3932 | `<template v-if="panel.id === 'quick-entry'">` 안의 입력 패널. 루트는 3598줄 `<section ref="quickEntryPanelRef" class="panel household-entry-panel">`, 닫는 태그는 3930줄 | **이 `<section>` 전체(3598~3930)를 새 컴포넌트로 옮긴다** |
| 3567~3596 | 패널을 감싸는 격자 칸 (`v-for="panel in calendarLayoutContentPanels"`). 끌기·크기 조절 손잡이 | 그대로 둔다. 끌기는 `.panel__header`, `data-no-drag` 를 보는 DOM 위임이라 자식 컴포넌트여도 동작한다 |
| 스크립트 90~95 | `timeValueOptions`, `timePresetListId` | 입력 폼 전용. 옮긴다 |
| 344~355 | `hidden`, `preexistingDraftHidden`, `watch(hidden…)`, `blockQuickEntry` | `preexistingDraftHidden`, 그 `watch`, `blockQuickEntry` 는 입력 폼 전용. 옮긴다. `hidden` 은 양쪽이 각자 `useAmountPrivacy()` 로 얻는다 |
| 356~369 | `requestRecurringLedgerRegistration` | 입력 폼 전용. 옮긴다 |
| 436, 1341~1350 | `entryTimeText` 와 `entryForm.entryTime` 을 따라가는 `watch` | 입력 폼 전용. 옮긴다 |
| 447~523 | 시간·환율 표시 함수 8개 (`clampTimePart` ~ `commitEntryTimeText`) | 입력 폼 전용. 옮긴다 |
| 543~545 | `openReceiptOcrModal()` — `emit('open-receipt-ocr')` 한 줄 | 옮긴 뒤에는 쓸 곳이 없다. 지운다 |
| 1106~1115 | `formattedAmountInput`, `isForeignCurrencyMode`, `foreignAmountInput`, `foreignKrwPreview` | 입력 폼 전용. 옮긴다 |
| 1195, 1197~1200 | `receiptPendingCount`, `receiptTotalSuggestionCount` | 입력 폼 전용. 옮긴다 |
| 1123~1125, 1196 | `receiptReviewItems`, `receiptBatchProgress` | 영수증 창도 쓴다. **남기고**, 새 컴포넌트에 같은 한 줄짜리 computed 를 둔다 |
| 370, 3242~3270 | `selectedDate`, `shiftEntryDate`, `setEntryDateToToday`. 달력 선택일과 폼 날짜를 같이 바꾸고 달이 바뀌면 `change-anchor-month` 를 낸다 | **남긴다.** 새 컴포넌트는 이벤트만 낸다 |
| 1309~1325 | `entryDateMin`, `entryDateMax`, `clampEntryDate` | 남긴다 (감시자와 시트 이동이 쓴다). 새 컴포넌트는 `entryDateLimit` 속성에서 min/max 를 따로 계산한다 |
| 1326~1400 | `selectedDate` ↔ `entryForm.entryDate` 양방향 동기화 감시자 | 남긴다. 달력 날짜를 누르면 (수정 중이 아닐 때) 폼 날짜가 따라간다 |
| 414, 424, 2558~2562 | `quickEntryPanelRef`, `quickEntryContentRef`, `setQuickEntryContentElement` | 남긴다. 휴대폰 배치에서 폼 높이를 재는 데 쓴다 (1488~1496, 2563~2575) |
| 2154~2169 | `resolveElementRef` — 컴포넌트 인스턴스면 `$el` 을 돌려준다 | 그래서 `ref="quickEntryPanelRef"` 를 컴포넌트에 달아도 `scrollToEntryEditor`, `focusEntryEditorControl` 이 그대로 동작한다 |
| 387, 1260~1267 | `isQuickEntryPanelEnabled`, `visibleCalendarPanels` 의 필터 | 따로 보기에서 같은 필터로 입력 패널을 숨긴다 |
| 378, 411 | `isShareAfterSaveEnabled`, `isReceiptOcrPanelEnabled` | 남긴다. 새 컴포넌트에는 속성으로 넘긴다 |
| 3299~3309, 3380~3384 | `focusEntryEditorControl`, `scrollToEntryEditor` | 남긴다 |
| 3409~3414 | `handleSheetEditEntry` — 시트 창을 닫고 `edit-entry` 를 낸 뒤 폼으로 스크롤 | 남긴다. 입력 패널이 없으면 스크롤은 아무 일도 하지 않는다 (3279~3283 에서 대상이 없으면 바로 돌아간다) |
| 3449~3453 | `defineExpose({ scrollToLedgerSheet, scrollToEntryEditor, setSelectedDate })` | 남긴다 |
| 3492~3495 | 휴대폰용 빠른 작업 `nav.household-mobile-calendar-actions` ("빠른 거래 입력", "거래 시트") | 따로 보기에서는 "빠른 거래 입력" 대신 "간단 입력" |
| 3499 | 대시보드 편집 중 "입력 팔레트 추가" 버튼 (`v-if="!isQuickEntryPanelEnabled"`) | 따로 보기에서는 숨긴다 |
| 4304~5011 | 영수증 분석 창. `<Teleport to=".app-shell">`, `v-if="receiptOcr?.isOpen && !hidden"` | 그대로 둔다 (규칙 7) |

입력 패널이 쓰는 속성은 22개다 (스크립트로 확인): `entryForm`, `entryDateLimit`, `isEditingEntry`, `isSubmitting`, `activeSubmit`, `canUndoLastEntryAction`, `undoEntryActionLabel`, `availableGroups`, `availableDetails`, `paymentMethods`, `entrySuggestions`, `amountInput`, `amountPreview`, `isTimeEnabled`, `quickAmountButtons`, `foreignCurrencyOptions`, `foreignExchangeState`, `receiptOcr`, `formatAmountShortcut`, `formatCurrency`, `formatShortDate`, `formatTime`.

입력 패널이 내는 이벤트는 10개다: `update:amountInput`, `update:timeEnabled`, `fill-amount`, `add-amount`, `open-receipt-ocr`, `submit-entry`, `submit-entry-share`, `register-recurring`, `undo-entry-action`, `apply-title-suggestion`. (`change-anchor-month` 는 `shiftEntryDate` 가 내며 달력 쪽에 남는다.)

현재 폼의 특징 (간단 입력 설계에 영향)

- `<form>` 요소가 없다. Enter 로 저장되지 않는다. 시간 칸만 Enter 로 값을 확정한다 (3802줄).
- **수정 중인 상태를 그만두는 버튼이 없다.** "수정 취소" 라는 글자는 방금 저장한 수정을 되돌리는 버튼 이름이다 (`HouseholdWorkspace.vue` 905~909).
- 금액 숨김 중에도 새 거래 입력은 된다. 기존 거래 불러오기는 막는다 (`fillEntryForm` 3276줄, `submitEntry` 첫 줄).

### 1.3 입력 폼으로 보내는 곳 전체 목록

`HouseholdWorkspace.vue` 에서 폼을 채우거나 폼으로 스크롤하는 곳은 아래가 전부다 (`householdTab.value =`, `scrollToEntryEditor`, `fillEntryForm` 으로 검색해 확인).

| 줄 | 함수 | 지금 하는 일 |
|---|---|---|
| 3303~3329 | `handleSheetEdit(entry)` — 달력의 거래 시트·선택일 목록 "수정" | 일반 거래: `fillEntryForm` 만 한다 (스크롤은 달력 쪽 3413줄). 분할 묶음: 묶음을 불러와 채우고 3326~3327 에서 폼으로 스크롤 |
| 3331~3335 | `fillEntryFormAndScroll(entry)` | 채우고 3333~3334 에서 폼으로 스크롤 |
| 3360~3392 | `startTravelLedgerEntry` — 여행 가계부 "지출/수입 추가" | **3368 `householdTab.value = 'calendar'`**, 폼 초기화·미리 채움, 3390~3391 폼으로 스크롤 |
| 3417~3423 | `viewTravelLedgerEntryDate` — 여행 가계부 "날짜 보기" | **3418 `'calendar'`**, 날짜 선택, 거래 시트 열기. 보기 전용 |
| 3427~3438 | `editTravelLedgerEntry` — 여행 가계부 "수정" | **3428 `'calendar'`**. 취소·환불 적용 중이면 시트 + 안내(`MANAGE_ONLY_NOTICE`), 아니면 `fillEntryFormAndScroll` |
| 4925~4994 | `applyReceiptOcrSuggestion` — 영수증 결과 "입력칸 적용" | 폼을 채우고 4989 `receiptOcr.isOpen = false`, 4991~4992 폼으로 스크롤 |
| 5328~5359 | `undoLastEntryAction` — "등록 취소 / 수정 취소" | 되돌린 뒤 5351~5352 폼으로 스크롤. 탭은 바꾸지 않는다 |
| 5361~5372 | `moveEntryFromSearch` — 검색 결과 "수정" | **5362 `'calendar'`**. 취소·환불 적용 중이면 시트 + 안내, 아니면 `fillEntryFormAndScroll` |
| 1514~1525 | 깊은 링크 `initialCalendarFocus` 감시자 | 기준일을 옮기고 날짜 선택 + 거래 시트 열기. 보기 전용 |
| 5096, 3410 | `'import'`, `'stats-search'` 로 이동 | 폼과 무관 |

템플릿에서 이 함수들을 부르는 곳: 6045 (`open-receipt-ocr`), 6072, 6088, 6089 (`edit-entry`), 6121, 6123, 6124, 6196.

이미 있는 빈틈: 함께 보기에서 `quickEntryPanelEnabled=false` 로 입력 패널을 숨기면 시트 "수정" 이 보이지 않는 폼을 채운다. 이번 작업은 이 동작을 바꾸지 않는다 (§8).

### 1.4 개인 설정을 저장하는 방식 두 가지

| 방식 | 위치 | 특징 |
|---|---|---|
| 범용 `layout-settings/{scope}` | `backend/.../account/web/AccountPreferenceController.java`, `UserLayoutSettingService.java`. 프론트 `lib/api.js` 1121~1130 `fetchLayoutSetting(scope)`, `saveLayoutSetting(scope, payload, version = 1)` | scope 이름 규칙 `^[a-z0-9][a-z0-9-]{0,79}$`, payload 는 아무 JSON (20만 자 이하). 없는 scope 를 읽으면 `payload: null`. **새 scope 는 백엔드 변경 없이 쓸 수 있다.** `household-menu-visibility` 가 이 방식이다 |
| 개인화 문서 `household-personalization` | `HouseholdPersonalizationService.java` | 초안 → 저장, revision 충돌(409) 검사, 배치 검증. `quickEntryPanelEnabled`, `receiptOcrPanelEnabled`, `shareAfterSaveEnabled` 가 여기 있다. 실제 보관은 scope `household-calendar-view` (설정)와 `household-calendar` (배치) |

- PUT 에서 개인화 서비스로 우회하는 scope 는 `household-calendar`, `household-calendar-view`, `main-dashboard` 셋뿐이다. 그 밖의 scope 는 `UserLayoutSettingService.saveLayoutSetting` 으로 바로 간다.
- 탈퇴 시 `AccountPreferenceWithdrawalCleanup` 이 사용자의 `UserLayoutSetting` 행을 모두 지운다. 새 scope 도 자동으로 포함된다.
- `HouseholdPersonalizationDialog.vue` (155줄)는 초안-저장 방식이고 자체 포커스 가두기가 있다. `quickEntryPanelEnabled` 스위치는 "화면 구성" 구역과 "거래 입력" 구역 두 곳에 있다.

### 1.5 테스트와 CI 가 소스에 건 고정점

| 위치 | 내용 | 이번 작업과의 관계 |
|---|---|---|
| `frontend/tests/unit/householdPrivacyRegression.test.js` 7, 16 | `CalendarWorkspace.vue` **소스 글자**에서 `class="button button--secondary entry-recurring-inline-button"` 버튼을 정규식으로 찾아 렌더한다. 상태 이름은 `hidden`, `blockQuickEntry`, `isSubmitting`, `requestRecurringLedgerRegistration` | 버튼이 새 파일로 옮겨지므로 **읽는 파일 경로를 바꾼다.** 버튼 마크업과 이 네 이름은 글자 그대로 유지한다 |
| `scripts/verify-pwa-mobile-baseline.ps1` 12, 145~ | `CalendarWorkspace.vue` 에 영수증 파일 입력 식별자가 있어야 한다 | 영수증 창을 옮기지 않으므로 그대로 통과 |
| `scripts/verify-household-budget-goals-contract.ps1` | `HouseholdWorkspace.vue` 에 `fetchHouseholdAggregatePreferences`, `applySavedPersonalization`, `aggregateWidgetConfigs`, `HouseholdTravelLedgerWorkspace`, `fetchTravelPlans`, `selectedHouseholdTravelPlanId` 가 있어야 한다 | 지우지 않는다 |
| `scripts/verify-accessibility-mobile-checklist.ps1` | `style.css` 의 조각을 검사 | `style.css` 를 건드리지 않는다 |
| `scripts/verify-no-utf8-bom.ps1` | 새 `.vue/.js/.css/.md` 에 BOM 이 없어야 한다 | **pwsh 전용이다.** Windows PowerShell 5.1 로 돌리면 `MethodNotFound` 로 실패한다 (문서 작성 시 확인). 로컬에서는 §5.2 의 대체 명령을 쓴다 |
| `.github/workflows/ci.yml` | 프론트는 `npm ci` + `npm run build`. e2e 는 `calendar-cross-device`, `calendar-layout-alignment`, `main-dashboard-responsive` 셋만 돈다. 단위 테스트는 CI 에 없다 | 나머지 스펙은 구현자가 로컬에서 돌려야 한다 |
| `frontend/e2e/fixtures/calendarPersonalization.js` | `mockPersonalization(page, { saved, …, menuStore, entryOverrides, entries, dashboardCalendar })`. `**/api/**` 를 모두 흉내 낸다. 모르는 경로는 `[]`. `POST /api/entries` 는 항상 id 7 을 돌려준다. 마지막에 `/#household` 로 가서 "달력 가계부" 를 누르고 `.household-aggregate-card` 를 기다린다 | **고치지 않는다.** 새 스펙은 이 fixture 를 부른 뒤 자기 `page.route` 를 덧붙여 구성 값과 저장 API 를 흉내 낸다 (§5.6) |
| `frontend/e2e/household-menu-settings.spec.js` 50~52 | 모든 체크박스를 끄면 `.household-primary-tabs` 안의 버튼이 **0개**여야 한다 | "입력 화면 구성" 버튼을 `.household-primary-tabs` 안에 넣으면 안 된다 |

### 1.6 CSS 함정 (직접 확인한 것)

| 위치 | 내용 | 대응 |
|---|---|---|
| `style.css` 33239~33243 | `.app-shell, .app-shell * { border-radius: 0 !important }` | 둥근 모서리는 `html body .app-shell.app-shell …` 접두 + `!important` 로만 살아난다 |
| `style.css` 33376~33520 구역, 20490 부근 | 전역 버튼·입력 색 규칙 (`html body .app-shell.app-shell :is(…)`, 명시도 높음)과 `[role='dialog']` 색 규칙 | 색은 `--ledger-*` 토큰으로, 같은 접두 + `!important` |
| `styles/quickEntry.css` 전체 | 입력 패널의 현재 모양 규칙이 **전부 `.calendar-dashboard` 아래로 묶여 있다** | 간단 입력에는 적용되지 않는다. 필요한 모양은 새 CSS 에 `.ledger-simple-entry` 로 다시 쓴다 |
| `style.css` 846~975 | `.entry-editor*` 기본 규칙. `__amount`, `__fields` 는 테두리 있는 카드, `__fields` 는 2열 격자, 분류 줄은 3열 | 간단 입력에 그대로 적용된다. 새 CSS 로 조정한다 |
| `style.css` 918, 947 | 날짜 앞뒤 버튼 `.entry-date-control__step` 너비 28px, "오늘" 버튼 `min-height: 0` | 휴대폰에서 누르기 작다. 간단 입력에서 44px 로 키운다 |
| `style.css` 10497~10531 (`@media (max-width: 720px)`) | `.household-entry-panel { overflow: hidden; }` | 이 상태에서는 패널 안의 `position: sticky` 가 화면에 붙지 않는다. 간단 입력에서 `overflow: visible` 로 되돌린다 |
| `style.css` 24017~24221 | `.household-entry-panel` 과 그 자손의 테마 색 규칙 (조상 무관) | 루트 클래스 `panel household-entry-panel` 을 유지하면 두 테마 색이 따라온다 |
| `styles/householdDesign.css` 3~32 | `.household-workspace` 에 `--ledger-surface/inner/border/control/accent/accent-text/muted/income/expense/status/text/warning/warning-text` 토큰 (기본 테마, `html[data-theme='toss']`) | 새 CSS 는 이 토큰만 쓴다 |
| `styles/mobileUsability.css` 30~36 | 휴대폰 배치는 미디어 쿼리가 아니라 **`html[data-layout-mode='mobile']`** 로 구분한다. `.household-primary-tabs` 는 3열 격자다 (nth-child 규칙 없음) | 휴대폰 규칙은 같은 속성 선택자로 쓴다. 탭이 하나 늘어도 격자가 받아 준다 |
| `styles/calendarPersonalization.css` 23 | `.calendar-draft-toolbar { position: sticky; top: … }` 가 `.household-workspace` 안에서 화면에 붙는다 | `.household-workspace` 까지의 조상은 sticky 를 막지 않는다는 근거 |
| `PetCompanion.vue` 685~691 | 펫 `.pet-companion__dock` 은 `position: fixed; z-index: 850`. `body:has(.ledger-import-table-wrap)` 일 때 960px 이하에서 숨기는 선례가 있다 | 같은 방식으로 간단 입력에서 숨긴다 (§3.11) |
| `AmountPrivacyControl.vue` 156, 76~80 | 금액 숨김 버튼은 화면 오른쪽 아래에 고정된다. 화면에 `<AmountPrivacySlot page />` 가 있으면 그 자리로 옮겨 앉는다 | 간단 입력 머리글에 자리를 둔다. 아래쪽 저장 막대와 겹치지 않게 된다 |

### 1.7 기준선

| 항목 | 결과 | 비고 |
|---|---|---|
| `npm run test:unit` (`frontend/`) | **471개 통과, 실패 0** | 문서 작성 시 실행 |
| `verify-pwa-mobile-baseline.ps1`, `verify-household-budget-goals-contract.ps1`, `verify-accessibility-mobile-checklist.ps1` | 통과 | Windows PowerShell 5.1 로 실행 |
| `npm run build` | 실행하지 않음 | 패키지 2 가 맨 먼저 확인한다 (§5.4 의 2-0) |
| e2e 스펙 | `household-menu-settings.spec.js` 만 실행: 두 프로젝트 모두 통과 (§5.2 의 포트 지정 명령을 시험하면서) | 나머지는 패키지 2 가 §6.3 목록의 기준선을 먼저 잰다 (§5.4 의 2-0) |

---

## 2. 설계 결정

### 2.1 입력 폼 재사용 — 추출안을 택한다

후보는 셋이었다.

| 안 | 내용 | 판단 |
|---|---|---|
| (가) 추출 | 입력 패널을 `LedgerEntryEditor.vue` 로 떼어 내고, 달력 가계부와 간단 입력이 같이 쓴다 | **채택** |
| (나) 입력 전용 모드 | `CalendarWorkspace` 에 "입력만 보이기" 모드를 둔다 | 버림 |
| (다) 복제 | 간단 입력용 폼을 새로 만든다 | 버림 (규칙 2) |

(나)를 버린 근거

- `CalendarWorkspace` 는 뜨는 순간 배치·표시 설정을 두 번 조회하고 (`fetchLayoutSetting` 2280, 2413줄), `MutationObserver` 와 `ResizeObserver` 여러 개, `beforeunload` 와 `calen:before-preference-navigation` 리스너, 팔레트 끌기 컨트롤러, `handleWorkspaceKeydown` (입력 칸 밖 Backspace 삼킴 포함)을 건다 (1502~1541, 1574~1620).
- 입력 패널은 저장된 사각형 크기에 묶인 격자 칸 안에 있고, 모양 규칙은 `.calendar-dashboard` 아래에만 있다.
- 이것들을 `display: none` 으로 가린 5,000줄 화면은 "깔끔하고 빠른 입력 화면" 이 아니다.

(가)가 안전한 근거

- 입력 패널 템플릿(3598~3930)이 쓰는 스크립트 식별자를 기계적으로 분류했다. 22개는 입력 패널만 쓰고 (§1.2 표의 "옮긴다"), 나머지는 속성·이벤트·한 줄짜리 computed 로 해결된다.
- 새 컴포넌트의 루트를 지금과 **같은 `<section class="panel household-entry-panel">`** 로 두면 달력 화면의 DOM 구조가 그대로다. 끌기 위임, 크기 측정, 스크롤·포커스 함수가 손대지 않아도 동작한다 (§1.2).
- 날짜 이동(전날·다음날·오늘)은 이벤트로만 내보낸다. 달력 쪽은 `shiftEntryDate`, `setEntryDateToToday` 를 그대로 써서 선택일 동기화와 달 이동이 지금과 같다. 간단 입력 쪽은 달력 기준일을 건드리지 않는 가벼운 처리를 한다.

### 2.2 영수증 분석 창 — 달력 탭을 거쳐 연다

영수증 분석 창은 템플릿 약 700줄, 스크립트 약 650줄, 식별자 92개가 `CalendarWorkspace.vue` 에 있다. 떼어 내면 약 1,400줄 이동, CI 계약 스크립트 1개와 문서 1개 수정, 837줄짜리 `receipt-analysis.spec.js` 전체 재검증이 필요하다. 모든 사용자가 쓰는 화면에 큰 위험을 지는 일이라 이번 범위에서 뺀다.

대신 이렇게 한다.

1. 간단 입력에서 "영수증·거래내역 인식" 을 누른다.
2. `HouseholdWorkspace` 가 돌아올 탭을 기억하고 `householdTab` 을 `'calendar'` 로 바꾼 뒤 `openReceiptOcrModal()` 을 부른다.
3. 창은 화면 전체를 덮는다 (`position: fixed; inset: 0`, 배경 흐림). 뒤에 달력이 깔린다.
4. 창이 닫히면 (`receiptOcr.isOpen` 이 `false`) 간단 입력 탭으로 돌아온다. "입력칸 적용" 이면 폼이 채워진 채로, 그냥 닫았으면 누른 버튼에 포커스가 돌아온다.
5. 분석은 `HouseholdWorkspace` 의 `receiptOcr` 상태가 진행하므로 탭이 바뀌어도 이어진다. 간단 입력의 폼에도 "요청 처리 n / m건…" 상태 줄이 나온다.

따로 보기의 달력 가계부 화면에는 입력 패널이 없으므로 "영수증·거래내역 인식" 버튼도 없다. 진입은 간단 입력에서 한다.

### 2.3 구성 값, 저장 위치, 기본값

- 값: `'combined'` (함께 보기), `'separate'` (따로 보기).
- 기본값: `frontend/src/lib/ledgerEntryLayout.js` 의 `DEFAULT_LEDGER_ENTRY_LAYOUT = 'combined'`. **기본값을 바꾸려면 이 한 줄만 고친다.** 다른 곳에 `'combined'` 를 기본으로 박아 넣지 않는다.
- 저장: scope `household-entry-layout`, payload `{ "mode": "separate" }`, version 1 (§4).
- 저장은 **즉시** 한다. 개인화 설정의 초안-저장 흐름과 섞지 않는다 (revision 충돌과 엮이지 않게).
- 읽기: 가계부 화면이 뜰 때 한 번. 실패하거나 값이 이상하면 기본값으로 본다 (함께 보기면 폼이 항상 있으므로 안전한 쪽이다).
- 깜빡임 줄이기: 마지막으로 읽은 값을 **메모리**에 사용자 id 별로 둔다 (모듈 변수 `Map`). 같은 세션에서 가계부 화면을 다시 열 때 조회가 끝나기 전에도 맞는 구성으로 그린다. localStorage 는 쓰지 않는다.
- 다른 기기에서 바꾼 값은 다음에 가계부 화면을 열 때 반영된다. 실시간 동기화는 하지 않는다.

### 2.4 탭 키와 이름

| 항목 | 값 |
|---|---|
| 탭 키 | `simple-entry` (상수 `SIMPLE_ENTRY_TAB`) |
| 탭 이름 | 간단 입력 |
| 위치 | "달력 가계부" 버튼 바로 뒤 |
| 보이는 조건 | 따로 보기 **이고** 메뉴 표시 설정에서 숨기지 않았을 때 |
| 함께 보기에서 `simple-entry` 요청 | `calendar` 로 돌린다 |
| 메뉴 표시 설정 | 따로 보기일 때만 "간단 입력" 체크박스가 목록에 나온다 ("달력 가계부" 뒤) |

메뉴 표시 설정에서 "간단 입력" 을 숨겨도 수정·영수증 적용 같은 흐름은 간단 입력 화면으로 간다 (다른 숨긴 탭과 같은 원칙). 달력 화면의 "간단 입력" 버튼으로도 들어갈 수 있다.

### 2.5 입력 폼으로 보내는 곳 — 구성별 동작

공통 도우미 `revealEntryForm()` 을 `HouseholdWorkspace.vue` 에 둔다.

- 함께 보기: 지금 코드 그대로 `await ensureCalendarWorkspaceMounted()` 뒤 `calendarWorkspaceRef.value?.scrollToEntryEditor?.()`.
- 따로 보기: `householdTab` 을 `simple-entry` 로 바꾸고, 화면이 뜬 뒤 폼으로 스크롤·포커스.

| 기준 줄 | 함수 | 함께 보기 | 따로 보기 |
|---|---|---|---|
| 3303~3329 | `handleSheetEdit` (시트·선택일 "수정") | 지금과 같다 | 폼을 채운 뒤 간단 입력으로 간다. 분할 묶음도 같다 |
| 3331~3335 | `fillEntryFormAndScroll` | 지금과 같다 | 채운 뒤 간단 입력으로 |
| 3360~3392 | `startTravelLedgerEntry` (여행 "추가") | 지금과 같다 (3368 `'calendar'`) | 3368 에서 `'simple-entry'`. 미리 채움은 같다. 기준일 변경(3375)도 같다 |
| 3417~3423 | `viewTravelLedgerEntryDate` (여행 "날짜 보기") | 지금과 같다 | **지금과 같다** (달력 + 거래 시트. 보기 전용) |
| 3427~3438 | `editTravelLedgerEntry` (여행 "수정") | 지금과 같다 | 전체 수정 가능(`editMode === 'FULL'`)이면 기준일만 옮기고 간단 입력으로. 취소·환불 적용 중이면 **지금과 같다** (달력 + 시트 + 안내) |
| 4925~4994 | `applyReceiptOcrSuggestion` ("입력칸 적용") | 지금과 같다 | 창을 닫고 간단 입력으로 |
| 5328~5359 | `undoLastEntryAction` | 지금과 같다 | 되돌린 뒤 간단 입력으로 (이미 거기 있으면 포커스만) |
| 5361~5372 | `moveEntryFromSearch` (검색 "수정") | 지금과 같다 | 전체 수정 가능이면 기준일만 옮기고 간단 입력으로. 아니면 **지금과 같다** |
| 1514~1525 | 깊은 링크 `initialCalendarFocus` | 지금과 같다 | **지금과 같다** (달력 + 거래 시트) |
| `App.vue` 672 | `householdTab: 'calendar'` 이동 | 지금과 같다 | 지금과 같다 |
| (새로) | 간단 입력 "방금 입력한 내역" 의 "수정" | — | 그 자리에서 폼을 채운다. 분할 묶음은 `handleSheetEdit` 경로, 취소·환불 적용 중이면 달력 + 시트 + 안내 |
| (새로) | 달력 화면 "간단 입력" 버튼 | — | 간단 입력으로. 달력에서 고른 날짜가 폼 날짜로 이어진다 (이미 `CalendarWorkspace.vue` 1360~1371 감시자가 맞춰 둔다) |
| (새로) | 간단 입력 "달력에서 보기" | — | 폼 날짜를 기준일·선택일로 해서 달력 가계부로 |

개인화 초안 보호: 따로 보기에서 달력 탭을 **떠나는** 경로(시트 "수정", "간단 입력" 버튼)는 상태를 바꾸기 전에 `isPreferenceNavigationAllowed()` 를 확인한다. 사용자가 취소하면 아무것도 하지 않는다. 탭 버튼(`setHouseholdTab`)은 이미 확인한다.

### 2.6 `quickEntryPanelEnabled`, 대시보드 편집과의 관계

`CalendarWorkspace.vue` 에 computed 하나를 둔다.

```js
const isEntryPanelShown = computed(() => isQuickEntryPanelEnabled.value && !props.separateEntryLayout)
```

| 구성 | `quickEntryPanelEnabled` | 달력 가계부의 입력 패널 | 간단 입력 탭 |
|---|---|---|---|
| 함께 보기 | `true` | 보인다 (지금과 같다) | 없다 |
| 함께 보기 | `false` | 숨는다 (지금과 같다) | 없다 |
| 따로 보기 | `true` 또는 `false` | 숨는다. **저장 값은 그대로** | 있다 |

- 따로 보기의 달력 화면은 "빠른 거래 입력을 끈 함께 보기" 와 **같은 경로**로 그려진다. 이 경로는 이미 `calendar-shared-controls.spec.js` 의 `hidden-input` 경우로 검증되어 있다. 배치 엔진을 새로 건드리지 않는다.
- 저장된 배치 배열에는 `quick-entry` 사각형이 계속 남는다 (규칙 5). 대시보드 편집으로 다른 팔레트를 옮기면 보이는 팔레트의 좌표만 저장된다 (`applyDesktopPaletteLayout` 1908~1918 은 받은 팔레트만 갱신한다).
- 함께 보기로 돌아오면 입력 패널이 저장된 사각형 자리에 다시 나타난다. 그 사이 사용자가 달력을 그 자리까지 넓혀 두었으면, 기존 겹침 복구 규칙(`projectDesktopCalendarPanels`)이 자리를 다시 잡는다. 이것은 지금 "입력 숨김 → 달력 넓힘 → 입력 다시 표시" 와 같은 동작이다.
- 따로 보기에서 대시보드 편집 중 "입력 팔레트 추가" 버튼은 숨긴다 (눌러도 보이는 변화가 없으므로).
- 기본 배치에서는 달력(6칸) 오른쪽의 입력 자리(3칸)가 빈다. **자동으로 넓히지 않는다.** 사용자가 대시보드 편집에서 달력을 넓힌다. 전환 창의 '따로 보기' 설명에 이 안내를 넣는다 (§3.2). 자동 채움은 열린 점이다 (§8).
- 휴대폰 배치는 팔레트가 세로로 쌓이므로 빈자리가 생기지 않는다.

### 2.7 "방금 입력한 내역" 의 데이터

- `dashboard.recentEntries` 는 **거래 날짜** 내림차순 상위 8건이다 (`LedgerEntryRepository.findTop8ByOwnerIdAndDeletedAtIsNullOrderByEntryDateDescIdDesc`). 지난 날짜로 입력한 거래는 여기 나오지 않는다. 검색 정렬에도 "등록순" 이 없다 (`DATE_DESC`, `DATE_ASC`, `AMOUNT_DESC`).
- 그래서 **서버 조회를 새로 만들지 않고**, 저장 API 가 돌려준 거래를 `HouseholdWorkspace` 가 메모리에 모은다.

| 사건 | 목록 변화 |
|---|---|
| 새 거래 저장 (`createEntry` 응답) | 맨 위에 추가 |
| 분할 결제 저장 (`createSplitLedgerPayment` 응답 = 거래 배열) | 묶음 1줄로 맨 위에 추가 (금액은 합계, "분할 N건" 표시) |
| 수정 저장 (`updateEntry`, `updateSplitLedgerPayment` 응답) | 맨 위로 올려 갱신 |
| 영수증 결과 "승인 후 기입" (`approveReceiptOcrSuggestion`) | 맨 위에 추가 |
| "등록 취소" 성공 | 그 줄 삭제 |
| "수정 취소" 성공 (`updateEntry` 응답) | 그 줄을 제자리에서 갱신 |
| 삭제 성공 (`removeEntry`) | 그 줄 삭제 |
| 달력 데이터 새로고침 (`loadCalendarData`) | 불러온 범위 안의 줄은 새 값으로 갱신하고, 범위 안인데 응답에 없으면 삭제 (다른 곳에서 지운 것). 범위 밖의 줄은 그대로 둔다 |

- 최대 10건. 같은 id 는 한 줄.
- 가계부 화면을 떠나거나 새로고침하면 비워진다. 화면에 그 사실을 적는다 (§3.9). 서버에서 "최근 등록순" 을 받는 안은 열린 점이다 (§8).
- 목록은 구성과 무관하게 항상 모은다 (함께 보기에서 저장한 뒤 따로 보기로 바꿔도 보이게). 함께 보기에서는 화면에 나오지 않는다.

### 2.8 간단 입력 화면이 불러오는 것

| 불러오는 것 | 언제 | 비고 |
|---|---|---|
| 구성 값 (`household-entry-layout`) | 가계부 화면이 뜰 때 1회 | 전환 버튼 컴포넌트가 읽는다 |
| 표시 설정 (`household-calendar-view`) | 간단 입력 화면이 뜰 때 1회 | `receiptOcrPanelEnabled !== false`, `shareAfterSaveEnabled === true` 만 읽는다. 실패하면 기본값 (인식 버튼 보임, 공유 버튼 숨김) |
| 그 밖 | 없음 | 분류, 결제수단, 제목 제안, 환율, 여행 날짜 제한은 `HouseholdWorkspace` 가 이미 가진 상태를 쓴다 |

- 집계 위젯, 달력 격자, 배치 설정은 불러오지 않는다. `CalendarWorkspace` 묶음도 필요할 때(영수증 창, 달력으로 이동)만 쓴다.
- 저장 뒤의 `refreshLedgerViews()` (대시보드 + 이번 달 거래 다시 읽기)는 기존 그대로다. 다른 탭의 데이터를 맞추는 데 필요하다. 순서를 바꾸지 않는다 (§8).
- 간단 입력의 날짜는 달력 기준일과 독립이다. 전날·다음날·오늘을 눌러도 `change-anchor-month` 를 내지 않으므로 달 데이터를 다시 읽지 않는다.

---

## 3. UX 명세

### 3.1 원칙

1. 간단 입력은 **폼 하나와 방금 입력한 목록 하나**만 있다. 달력 격자, 집계 위젯, 팔레트 끌기·크기 조절, 개인화 버튼이 없다.
2. 반복 입력이 빨라야 한다. PC 에서는 금액 → Enter → 제목 → Enter 로 한 건이 끝나고 포커스가 금액으로 돌아온다.
3. 휴대폰에서는 한 열, 누르는 곳은 44px 이상, 저장 버튼은 화면 아래에 붙어 항상 닿는다.
4. 폼의 항목, 순서, 문구는 달력 가계부의 입력 패널과 같다 (같은 컴포넌트).
5. 휴대폰 배치에서는 코드가 키보드를 저절로 띄우지 않는다. 자동 포커스는 PC 배치에서만 한다.

### 3.2 입력 화면 구성 전환

위치

- 가계부 상단 패널 ("가계부 전체 기능") 의 "메뉴 표시 설정" 버튼 오른쪽에 **"입력 화면 구성"** 버튼. 가계부의 모든 탭에서 보인다. 달력 가계부와 간단 입력 어느 쪽에서도 닿는다.
- `.household-primary-tabs` 와 `nav.household-inline-tools` **밖**에 둔다 (§1.5).
- 개인화 설정 창 "거래 입력" 구역 맨 아래에 안내 문단 (스위치는 두지 않는다. 그 창은 초안-저장 방식이고 이 설정은 즉시 저장이라 섞으면 헷갈린다).

창 (native `<dialog>`, `HouseholdMenuSettings.vue` 와 같은 만듦새)

```
┌──────────────────────────────────────────────┐
│ 입력 화면 구성                                 │
│ 달력과 거래 입력을 한 화면에서 볼지, 따로 볼지  │
│ 고릅니다. 이 계정으로 쓰는 모든 기기에 적용됩니다.│
│                                              │
│ 보기 방식                                     │
│ ┌──────────────────────────────────────────┐ │
│ │ (•) 함께 보기                             │ │
│ │     달력 가계부 화면에 달력과 거래 입력을   │ │
│ │     함께 표시합니다.                      │ │
│ └──────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────┐ │
│ │ ( ) 따로 보기                             │ │
│ │     달력 가계부에는 달력만 표시하고, 거래   │ │
│ │     입력은 '간단 입력' 메뉴에서 합니다.     │ │
│ │     달력 옆 빈자리는 '대시보드 편집'에서    │ │
│ │     달력을 넓혀 채울 수 있습니다.          │ │
│ └──────────────────────────────────────────┘ │
│ ──────────────────────────────────────────── │
│                          [ 취소 ] [ 저장 ]    │
└──────────────────────────────────────────────┘
```

동작

| 상황 | 동작 |
|---|---|
| 버튼 누름 | 창이 열린다. 현재 값이 선택되어 있다 |
| 값을 바꾸지 않고 "저장" | 요청 없이 닫는다 |
| 값을 바꾸고 "저장" | PUT. 성공하면 닫고 화면 구성을 즉시 바꾼다. 버튼 글자는 저장 중 "저장 중..." |
| 저장 실패 | 창을 닫지 않는다. 오류 문구를 `role="alert"` 로 보인다. 구성은 그대로 |
| 읽기 실패 | 창 안에 오류 문구와 "설정 다시 불러오기" 버튼. "저장" 비활성 |
| "취소", Esc, 휴대폰 뒤로가기 | 닫는다. 포커스는 "입력 화면 구성" 버튼으로 돌아간다 |
| 함께 → 따로, 달력 가계부에 있고 **수정 중** | 저장 후 간단 입력 탭으로 옮긴다 (수정 중인 폼이 보이게) |
| 함께 → 따로, 그 밖 | 탭은 그대로. 알림으로 안내한다 |
| 따로 → 함께, 간단 입력에 있음 | 달력 가계부 탭으로 옮기고 입력 패널로 스크롤한다 |
| 따로 → 함께, 그 밖 | 탭은 그대로 |

입력 중이던 내용(폼 상태)은 전환해도 사라지지 않는다. 폼 상태는 `HouseholdWorkspace` 에 있다.

### 3.3 따로 보기의 달력 가계부

| 요소 | 함께 보기 | 따로 보기 |
|---|---|---|
| 입력 패널 (`[data-calendar-panel-id="quick-entry"]`) | 있다 | 없다 |
| 상단 `calendar-overview-toolbar__settings` | "개인화 설정", "대시보드 편집" | 맨 앞에 **"간단 입력"** (보조 버튼) 추가 |
| 휴대폰 빠른 작업 `nav.household-mobile-calendar-actions` | "빠른 거래 입력", "거래 시트" | **"간단 입력"** (주 버튼), "거래 시트" |
| 대시보드 편집의 "입력 팔레트 추가" | 입력을 껐을 때 보인다 | 숨긴다 |
| 거래 시트·선택일 목록의 "수정" | 같은 화면의 폼으로 | 간단 입력으로 |
| 영수증 분석 창 | 입력 패널의 버튼으로 연다 | 이 화면에는 여는 버튼이 없다 (간단 입력에서 연다) |
| 달력, 집계, 거래 시트, 개인화, 대시보드 편집 | — | 지금과 같다 |

"간단 입력" 버튼을 누르면 달력에서 고른 날짜가 폼 날짜가 된 채로 간단 입력이 열린다 (수정 중이면 날짜는 바뀌지 않는다. 기존 규칙).

### 3.4 간단 입력 화면 — PC 배치

폭 1024px 이상(컨테이너 기준)에서 2열. 그보다 좁으면 1열(폼 위, 목록 아래).

```
┌ 가계부 전체 기능 ──────────────────────────────────────────── 준비됨 ┐
│ [대시보드][달력 가계부][간단 입력*][정기결제][기록 공유] …           │
│ [위로][아래로][변경 이력]                                           │
│ [메뉴 표시 설정] [입력 화면 구성]                                    │
└────────────────────────────────────────────────────────────────────┘

 간단 입력                                   [금액 표시 중] [달력에서 보기]
 달력 없이 거래만 빠르게 입력합니다.
 Enter: 금액 → 제목 → 저장 · Ctrl+Enter: 어디서든 저장 · Esc: 수정 그만두기

┌ 거래 입력 ─────────── 2026-12-28 ┐   ┌ 방금 입력한 내역 ───────────── 2건 ┐
│ [영수증·거래내역 인식][정기결제로 등록]│   │ 12.28 지출  점심                    │
│ [   지출   ][   수입   ]          │   │       식비·외식 · 검증용 카드        │
│ 금액                [원화][외화]   │   │                  9,000원            │
│ ₩ [________________________]      │   │       [수정][삭제][등록 취소]        │
│ 현재 입력 금액 0원                 │   │ ─────────────────────────────────── │
│ [1만][3만][5만][10만][+5천][+1만]  │   │ 12.27 지출  택시                    │
│ 날짜            오늘   시간   □사용 │   │       교통 · 검증용 카드             │
│ [<][2026-12-28][>]    [15:34]     │   │                 12,400원            │
│ 제목                              │   │       [수정][삭제]                  │
│ [__________________________]      │   │                                     │
│ 결제수단 [▼]  대분류 [▼]  분류 [▼] │   │ 이 화면을 연 뒤 저장한 내역이 최근   │
│ ▸ 결제 옵션                        │   │ 순으로 최대 10건 보입니다. 전체      │
│ 메모                              │   │ 내역은 달력 가계부나 검색에서        │
│ [__________________________]      │   │ 확인하세요.                         │
│ 가계부 내역을 등록했습니다.         │   └─────────────────────────────────────┘
│ [거래 등록][등록 후 공유][등록 취소] │
└───────────────────────────────────┘
```

- 폼 열 너비 `minmax(360px, 520px)`, 목록 열 `minmax(0, 1fr)`, 간격 16px. 목록 열은 위쪽 정렬.
- 폼 패널 안의 구조와 문구는 추출한 컴포넌트 그대로다. 위 그림의 폼 내용은 참고용이다.
- "등록 후 공유" 는 표시 설정이 켜져 있을 때만, "등록 취소 / 수정 취소" 는 되돌릴 것이 있을 때만 나온다 (기존 규칙).

### 3.5 간단 입력 화면 — 휴대폰 배치

`html[data-layout-mode='mobile']` 일 때. 기준 화면 390×844.

```
┌──────────────────────────────┐
│ 간단 입력          [금액 👁]  │
│ 달력 없이 거래만 빠르게       │
│ 입력합니다.                   │
│ [달력에서 보기]               │
├──────────────────────────────┤
│ 거래 입력         2026-12-28  │
│ [영수증·거래내역 인식]        │
│ [정기결제로 등록]             │
│ [   지출   ][   수입   ]      │
│ 금액            [원화][외화]  │
│ ₩ [____________________]     │
│ [1만][3만][5만]               │
│ [10만][+5천][+1만]            │
│ 날짜                    오늘  │
│ [ < ][  2026-12-28  ][ > ]   │
│ 시간                  □ 사용  │
│ [ 15:34 ]                    │
│ 제목                          │
│ [______________________]     │
│ 결제수단 [________________▼]  │
│ 대분류   [________________▼]  │
│ 분류     [________________▼]  │
│ ▸ 결제 옵션                   │
│ 메모 [__________________]    │
╞══════════════════════════════╡ ← 화면 아래에 붙는 저장 막대
│ 가계부 내역을 등록했습니다.    │
│ [        거래 등록         ]  │
│ [등록 후 공유] [등록 취소]     │
└──────────────────────────────┘
  방금 입력한 내역        2건
  ┌──────────────────────────┐
  │ 12.28 지출 점심   9,000원 │
  │ 식비·외식 · 검증용 카드    │
  │ [수정] [삭제] [등록 취소]  │
  └──────────────────────────┘
```

- 모든 입력 줄은 한 열. 날짜와 시간, 결제수단·대분류·분류도 각각 한 줄씩 쌓는다.
- 입력 칸, 선택 칸, 버튼의 높이는 44px 이상. 날짜 앞뒤 버튼은 44×44px 이상. "오늘" 도 누르는 영역 44px 이상.
- 금액 칸 글자는 16px 이상 (iOS 확대 방지).
- **저장 막대**: 폼의 버튼 줄(`.entry-editor__actions`)을 `position: sticky; bottom: 0` 으로 붙인다. 주 버튼은 한 줄 전체, 나머지 버튼은 그 아래 줄에 나눠 놓는다. 아래 안전 영역(`env(safe-area-inset-bottom)`)만큼 안쪽 여백을 준다.
- 폼이 화면을 벗어나 목록까지 내려가면 막대는 폼과 함께 올라간다 (목록을 가리지 않는다).
- 화면 높이가 520px 이하(가로로 눕힌 휴대폰, 키보드로 화면이 줄어든 경우)면 막대를 붙이지 않는다 (`position: static`). 좁은 화면을 막대가 차지하지 않게.
- 화면 키보드가 떠서 막대가 가려져도 제목 칸에서 키보드의 Enter(완료)로 저장할 수 있다.
- 가로 넘침이 없어야 한다 (`document.documentElement.scrollWidth <= clientWidth`).

### 3.6 구성 요소와 동작

머리글

| 요소 | 내용 |
|---|---|
| 제목 | `<h2>간단 입력</h2>` |
| 설명 | "달력 없이 거래만 빠르게 입력합니다." |
| 키 안내 (PC 배치에서만) | "Enter: 금액 → 제목 → 저장 · Ctrl+Enter: 어디서든 저장 · Esc: 수정 그만두기" |
| 금액 숨김 자리 | `<AmountPrivacySlot page />`. 금액 숨김 버튼이 화면 구석에서 이 자리로 옮겨 앉는다 |
| "달력에서 보기" | 폼의 날짜를 기준일·선택일로 해서 달력 가계부 탭으로 간다 |

폼 (`LedgerEntryEditor`)

- 달력 가계부의 입력 패널과 같은 것. 항목, 검증, 금액 단축 버튼, 제목 제안, 결제 옵션(할부·분할), 외화, 영수증 상태 줄이 모두 같다.
- 간단 입력에서만 더해지는 것
  - 버튼 줄 맨 앞의 **상태 줄** (슬롯 `actions-status`). 화면 맨 위 알림 띠 대신 여기에 성공·오류 문구가 나온다. 자리를 항상 잡아 둔다 (문구가 생겨도 폼이 밀리지 않게, 최소 높이 한 줄).
  - 버튼 줄 맨 뒤의 **"수정 그만두기"** (슬롯 `actions-extra`, 수정 중일 때만). 누르면 폼을 새 거래 상태로 되돌린다. 날짜는 유지한다.
  - Enter·Ctrl+Enter·Esc 처리 (§3.7).
- 간단 입력 탭에 있는 동안 화면 맨 위 알림 띠(`div.feedback`)는 그리지 않는다. 띠가 나타났다 사라지면 화면 전체가 위아래로 움직여 반복 입력을 방해한다.

저장한 뒤

| 배치 | 동작 |
|---|---|
| PC | 폼이 비워지고 날짜는 유지된다 (기존 동작). 금액 칸에 포커스. 목록 맨 위에 새 줄이 강조 표시로 나타난다. 상태 줄에 "가계부 내역을 등록했습니다." |
| 휴대폰 | 같다. 단 **자동 포커스는 하지 않는다** (키보드를 다시 띄우지 않는다). 상태 줄은 저장 막대 안에 보인다 |

방금 입력한 내역 (목록)

| 요소 | 내용 |
|---|---|
| 제목 | `<h2>방금 입력한 내역</h2>` + 건수 `N건` |
| 한 줄 | 날짜 (`formatShortDate`), 구분 (지출/수입), 제목, 분류 (`대분류·소분류`), 결제수단 (지출만), 금액 (`formatCurrency`) |
| 분할 묶음 | 금액은 합계. "분할 N건" 표시 |
| 강조 | 가장 최근에 저장한 줄은 테두리 강조 (`data-just-saved="true"`) |
| "수정" | 폼을 그 거래로 채우고 폼 위치로 스크롤. PC 는 금액 칸 포커스 |
| "삭제" | 기존 확인 창 → 휴지통으로 이동 (`removeEntry`). 분할 묶음에는 없다 |
| "등록 취소 / 수정 취소" | 되돌릴 수 있는 그 줄에만 나온다. 폼의 같은 버튼과 같은 일 (`undoLastEntryAction`) |
| "달력에서 보기" | 분할 묶음, 그리고 취소·환불이 적용 중이라 전체 수정이 안 되는 줄에 "수정·삭제" 대신 나온다. 그 날짜의 달력 + 거래 시트로 간다 |
| 안내 | "이 화면을 연 뒤 저장한 내역이 최근 순으로 최대 10건 보입니다. 전체 내역은 달력 가계부나 검색에서 확인하세요." |

### 3.7 키보드와 포커스

탭 순서는 DOM 순서 그대로다 (머리글 → 폼 → 목록). `tabindex` 양수를 쓰지 않는다.

| 키 | 위치 | 동작 |
|---|---|---|
| Enter | 금액 칸, 외화 금액 칸 | 제목 칸으로 포커스 |
| Enter | 제목 칸, 메모 칸 | 저장 |
| Enter | 시간 칸 | 시간 확정 (기존 동작). 저장하지 않는다 |
| Enter | 날짜 칸, 선택 칸, 버튼 | 브라우저 기본 동작 |
| Ctrl+Enter, Cmd+Enter | 폼 안 어디서든 | 저장 |
| Esc | 폼 안, 수정 중 | 수정 그만두기 |
| Esc | 폼 안, 수정 중 아님 | 아무 일도 하지 않는다 |
| Tab / Shift+Tab | — | 기본 |

- **한글 조합 중 Enter 는 무시한다.** `event.isComposing` 이 참이거나 `event.keyCode === 229` 이면 아무것도 하지 않는다. 이것을 빼면 제목에 한글을 치다가 저장이 두 번 되거나 글자가 잘린다.
- 저장 중(`isSubmitting`)에는 Enter 저장을 무시한다.
- 이 키 처리는 간단 입력에서만 건다. 달력 가계부의 입력 패널에는 걸지 않는다 (규칙 1).

포커스 이동

| 사건 | PC 배치 | 휴대폰 배치 |
|---|---|---|
| 간단 입력 탭을 직접 누름 | 금액 칸 | 이동 없음 |
| 저장 성공 | 금액 칸 | 이동 없음 |
| 목록 "수정", 다른 화면에서 수정으로 들어옴, 영수증 "입력칸 적용", 등록/수정 취소 | 폼으로 스크롤 + 금액 칸 | 폼으로 스크롤만 |
| "수정 그만두기" | 금액 칸 | 이동 없음 |
| 영수증 창을 적용 없이 닫음 | "영수증·거래내역 인식" 버튼 | 같다 |
| 구성 전환 창 닫힘 | "입력 화면 구성" 버튼 | 같다 |

### 3.8 상태 표

| 상태 | 조건 | 화면 |
|---|---|---|
| 준비 중 | `calendarReady` 가 거짓이고 `isLoading` 이 참 | 폼 자리에 "입력 화면을 준비하고 있습니다." (`role="status"`). 목록 자리는 빈 틀 |
| 준비 실패 | `calendarReady` 가 거짓이고 `isLoading` 이 거짓 | "가계부 기본 정보를 불러오지 못했습니다. 화면을 새로 고쳐 주세요." (`role="alert"`) |
| 입력 가능 | `calendarReady` 가 참 | 폼 + 목록 |
| 저장 중 | `isSubmitting && activeSubmit === 'entry'` | 주 버튼 "저장 중...", 버튼 비활성 (기존 동작) |
| 저장 성공 | — | 상태 줄에 성공 문구, 목록 갱신, §3.6 |
| 저장 실패 | — | 상태 줄에 오류 문구 (강조 색). 입력 내용은 그대로 남는다 (기존 동작) |
| 수정 중 | `isEditingEntry` | "거래 수정 중" 표시, 주 버튼 "거래 수정", "수정 그만두기" 버튼 |
| 목록 비어 있음 | 줄 0개 | "아직 이 화면에서 입력한 내역이 없습니다. 저장하면 여기에 바로 나타납니다." |
| 금액 숨김 | `hidden` | §3.10 |
| 금액 숨김 + 숨기기 전부터 있던 입력 | `blockQuickEntry` | 폼 자리에 "기존 입력 내용은 금액 숨김을 해제한 뒤 확인할 수 있습니다." (기존 동작) |
| 영수증 분석 진행 중 | `receiptOcr.isAnalyzing` | 폼 위 상태 줄 "요청 처리 n / m건 …" (기존 문구) |

### 3.9 문구 표

새로 생기는 문구만 적는다. 폼 안의 기존 문구는 바꾸지 않는다.

| 위치 | 문구 |
|---|---|
| 탭, 달력 화면 버튼, 메뉴 표시 설정 체크박스 | 간단 입력 |
| 상단 패널 버튼, 창 제목 | 입력 화면 구성 |
| 창 설명 | 달력과 거래 입력을 한 화면에서 볼지, 따로 볼지 고릅니다. 이 계정으로 쓰는 모든 기기에 적용됩니다. |
| 창 묶음 이름 | 보기 방식 |
| 선택 1 | **함께 보기** — 달력 가계부 화면에 달력과 거래 입력을 함께 표시합니다. |
| 선택 2 | **따로 보기** — 달력 가계부에는 달력만 표시하고, 거래 입력은 '간단 입력' 메뉴에서 합니다. 달력 옆 빈자리는 '대시보드 편집'에서 달력을 넓혀 채울 수 있습니다. |
| 창 버튼 | 취소 / 저장 / 저장 중... / 설정 다시 불러오기 |
| 창 읽는 중 | 설정을 불러오는 중입니다. |
| 창 읽기 실패 | 입력 화면 구성을 불러오지 못했습니다. 다시 시도해 주세요. |
| 창 저장 실패 | 입력 화면 구성을 저장하지 못했습니다. 다시 시도해 주세요. |
| 전환 후 알림 (따로) | 입력 화면을 '따로 보기'로 바꿨습니다. 거래 입력은 '간단 입력' 메뉴에서 합니다. |
| 전환 후 알림 (함께) | 입력 화면을 '함께 보기'로 바꿨습니다. |
| 개인화 설정 안내 (함께 보기일 때) | 달력과 입력을 따로 보려면 화면 위쪽 '입력 화면 구성'에서 '따로 보기'를 고르세요. |
| 개인화 설정 안내 (따로 보기일 때) | 지금은 '따로 보기'입니다. 달력 가계부에는 입력 폼이 나오지 않고, 거래 입력은 '간단 입력' 메뉴에서 합니다. '빠른 거래 입력 표시'는 '함께 보기'로 돌아가면 적용됩니다. |
| 간단 입력 설명 | 달력 없이 거래만 빠르게 입력합니다. |
| 키 안내 | Enter: 금액 → 제목 → 저장 · Ctrl+Enter: 어디서든 저장 · Esc: 수정 그만두기 |
| 머리글 버튼 | 달력에서 보기 |
| 폼 버튼 | 수정 그만두기 |
| 수정 그만둔 뒤 알림 | 수정을 그만두었습니다. 새 거래를 입력할 수 있습니다. |
| 목록 제목 | 방금 입력한 내역 |
| 목록 건수 | N건 |
| 목록 줄 버튼 | 수정 / 삭제 / 달력에서 보기 (+ 기존 "등록 취소" / "수정 취소") |
| 분할 표시 | 분할 N건 |
| 목록 안내 | 이 화면을 연 뒤 저장한 내역이 최근 순으로 최대 10건 보입니다. 전체 내역은 달력 가계부나 검색에서 확인하세요. |
| 목록 비어 있음 | 아직 이 화면에서 입력한 내역이 없습니다. 저장하면 여기에 바로 나타납니다. |
| 목록, 금액 숨김 중 | 금액 숨김 중에는 내역을 수정하거나 삭제할 수 없습니다. |
| 준비 중 | 입력 화면을 준비하고 있습니다. |
| 준비 실패 | 가계부 기본 정보를 불러오지 못했습니다. 화면을 새로 고쳐 주세요. |

기존 문구 중 그대로 쓰는 것: "가계부 내역을 등록했습니다.", "가계부 내역을 수정했습니다.", "가계부 내역을 삭제했습니다.", "방금 등록한 내역을 취소하고 입력값을 빠른 거래 입력에 복구했습니다.", "영수증 분석 결과를 빠른 거래 입력칸에 적용했습니다. 일자와 시간, 분류를 확인해 주세요.", `MANAGE_ONLY_NOTICE`. 기존 e2e 가 이 문자열을 본다. 고치지 않는다.

### 3.10 금액 숨김

| 대상 | 금액 숨김 중 동작 |
|---|---|
| 폼 | 기존과 같다. 새 거래 입력·저장 가능. "영수증·거래내역 인식", "정기결제로 등록" 비활성. "등록 취소" 버튼 숨김. 제목 제안 숨김 |
| 목록의 제목 | "거래" 로 바꿔 보인다 |
| 목록의 금액 | "•••" |
| 목록의 분류·결제수단·날짜·구분 | 그대로 보인다 (`HouseholdWorkspace.vue` 6277~6291 의 기존 가림 방식과 같다) |
| 목록의 "수정", "삭제", "등록 취소 / 수정 취소" | 그리지 않는다. 대신 안내 한 줄 (§3.9). 삭제 확인 창이 제목을 내보내므로 삭제도 막는다 |
| 목록의 "달력에서 보기" | 그대로 둔다 (제목·금액을 내보내지 않는다) |
| 버튼의 `aria-label` | 제목을 넣지 않는다. 숨김 중이 아닐 때만 `'점심' 수정` 처럼 제목을 넣는다 |

금액 숨김이 켜지고 꺼질 때 목록은 즉시 바뀌어야 한다 (`useAmountPrivacy()` 의 `hidden` 을 템플릿에서 직접 쓴다).

### 3.11 펫과 금액 숨김 버튼

- **금액 숨김 버튼**: 머리글의 `<AmountPrivacySlot page />` 로 옮겨 앉는다. 화면 오른쪽 아래가 비므로 휴대폰 저장 막대와 겹치지 않는다. 다른 탭으로 가면 원래 자리로 돌아간다 (컴포넌트가 스스로 한다).
- **펫**: 폭 960px 이하에서는 간단 입력 화면이 떠 있는 동안 숨긴다. 한 열 폼은 줄마다 입력 칸이라 펫이 가리지 않을 자리가 없다. 가져오기 화면에 같은 선례가 있다 (§1.6). PC 에서는 그대로 둔다 (기본 위치가 오른쪽 아래 구석이고 폼은 왼쪽 열이다).

```css
@media (max-width: 960px) {
  body:has(.ledger-simple-entry) .pet-companion__dock { display: none; }
}
```

이 규칙은 새 CSS 파일에 둔다. `PetCompanion.vue` 는 고치지 않는다.

### 3.12 접근성

- 구성 전환 창: native `<dialog>` + `showModal()`, `aria-labelledby`, 선택은 `<fieldset>` + `<legend>` + `input[type=radio]`. 닫히면 여는 버튼으로 포커스 복귀.
- 상태 줄: `aria-live="polite"`. 오류일 때 강조 색 + 글자 (색만으로 구분하지 않는다).
- 준비 중 `role="status"`, 준비 실패 `role="alert"`.
- 목록은 `<ul>` / `<li>`. 줄 버튼의 접근 이름은 `'제목' 수정` 형식 (금액 숨김 중에는 "거래 수정").
- 강조 줄은 테두리 굵기와 색을 같이 바꾼다. 움직이는 효과를 쓰지 않는다.
- 포커스 표시는 기존 전역 규칙 (`householdDesign.css` 105~108)을 그대로 받는다. 지우지 않는다.
- 두 테마(기본, `toss`)에서 글자와 배경 대비 4.5:1 이상.

### 3.13 CSS 지침

- 새 파일 **`frontend/src/styles/ledgerSimpleEntry.css`**. `frontend/src/main.js` 의 스타일 import 목록 **맨 끝**에 한 줄 추가한다 (`recordSharingDesign.css` 다음).
- 이 파일에 넣는 것: 간단 입력 화면 배치, 간단 입력 안의 폼 조정, 목록, 저장 막대, 펫 숨김, 상단 패널의 `.household-top-settings` 줄.
- 구성 전환 창의 스타일은 `LedgerEntryLayoutSwitch.vue` 의 `<style scoped>` 에 둔다. `HouseholdMenuSettings.vue` 92~109줄의 방식을 따른다 (`--ledger-*` 토큰, `html body .…__panel .button` 접두, `border-radius … !important`).
- 선택자 접두: `html body .app-shell.app-shell .ledger-simple-entry …`. 색·모서리·테두리에는 `!important`. `quickEntry.css` 가 같은 방식이다.
- 휴대폰 규칙: `html[data-layout-mode='mobile'] body .app-shell.app-shell .ledger-simple-entry …`.
- 색은 `--ledger-*` 토큰만. 16진수 색을 새로 쓰지 않는다.
- 재사용하는 기존 클래스: `workspace-stack`, `panel`, `panel__header`, `panel__badge`, `household-entry-panel*`, `entry-editor*`, `field`, `field__label`, `field__hint`, `button button--primary|secondary|ghost`.
- 새 클래스는 모두 `ledger-simple-entry` 또는 `ledger-entry-layout-switch` 로 시작한다.
- 간단 입력 안의 폼 모양은 `quickEntry.css` 의 규칙을 참고해 같은 느낌으로 맞춘다 (구분 토글, 금액 칸, 금액 단축 버튼 격자, 주 버튼 색·높이 50px). **`quickEntry.css` 자체는 고치지 않는다.**
- 꼭 넣어야 하는 조정

| 대상 | 규칙 | 이유 |
|---|---|---|
| `.ledger-simple-entry .household-entry-panel` | `overflow: visible !important` | 720px 이하의 `overflow: hidden` 이 저장 막대의 sticky 를 막는다 (§1.6) |
| 휴대폰의 `.entry-editor__fields`, `.entry-editor__field-row--date-time`, `--classification`, `.entry-editor__category-grid` | `grid-template-columns: minmax(0, 1fr) !important` | 한 열 |
| 휴대폰의 `.entry-date-control` | `grid-template-columns: 44px minmax(0, 1fr) 44px` | 누르는 크기 |
| 휴대폰의 `.entry-date-control__step`, `.entry-date-field__today` | `min-width: 44px; min-height: 44px` | 누르는 크기 |
| 휴대폰의 `.entry-editor__actions` | `position: sticky; bottom: 0; z-index: 5;` 배경 `var(--ledger-surface)`, 위 테두리, 아래 안전 영역 여백 | 저장 막대 |
| `@media (max-height: 520px)` 의 `.entry-editor__actions` | `position: static` | §3.5 |
| `.ledger-simple-entry__status` | `flex: 0 0 100%; min-height: 1.5em; margin: 0` | 자리 고정 |
| `.ledger-simple-entry .household-entry-panel` | `scroll-margin-top` (상단 고정 바 높이만큼) | 스크롤 뒤 머리글이 가려지지 않게 |
| `.household-top-settings` | `display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px` | "메뉴 표시 설정" 과 같은 줄 |

- 실제 모양은 브라우저에서 확인하면서 맞춘다. 간단 입력 안의 폼이 `.calendar-dashboard` 밖에서 어떻게 보이는지는 이 문서 작성 시 렌더해 보지 않았다 (§8). 확인은 Playwright 스크린샷으로 한다. 스크린샷은 커밋하지 않는다.

---

## 4. 저장 계약 (API)

백엔드 코드는 그대로다. 기존 범용 엔드포인트를 새 scope 로 쓴다.

```
GET /api/account/preferences/layout-settings/household-entry-layout
→ 200 { "scope": "household-entry-layout", "version": 1, "payload": { "mode": "separate" }, "updatedAt": "…" }
→ 저장한 적이 없으면 payload 가 null

PUT /api/account/preferences/layout-settings/household-entry-layout
   { "version": 1, "payload": { "mode": "separate" } }
→ 200 (같은 모양)
```

- 프론트는 `fetchLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE)`, `saveLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE, { mode })` 로 부른다.
- 읽은 값 해석: `payload.mode` 가 `'separate'` 면 따로 보기, `'combined'` 면 함께 보기. 그 밖(없음, `null`, 배열, 빈 객체, 다른 글자)은 모두 **기본값**. 기존 e2e 의 흉내 서버가 모르는 경로에 `[]` 나 `{}` 를 돌려주므로 이 해석이 꼭 필요하다.
- 읽기 실패(네트워크, 401, 500)는 조용히 기본값으로 처리한다. 화면 맨 위에 오류를 띄우지 않는다. 콘솔에 오류를 찍지 않는다 (기존 e2e 가 페이지 오류를 0건으로 검사한다).
- scope 이름은 서버 규칙 `^[a-z0-9][a-z0-9-]{0,79}$` 에 맞는다.
- 표시 설정 읽기: `fetchLayoutSetting('household-calendar-view')` 의 `payload.receiptOcrPanelEnabled`, `payload.shareAfterSaveEnabled`. **읽기만 한다.** 이 scope 에 쓰지 않는다.

---

## 5. 작업 분배와 구현 지시

### 5.0 물결, 패키지, 파일 주인

구현은 **Sonnet 구현자 여러 명이 동시에** 한다. 모두 `main` 의 작업 폴더 하나를 같이 쓴다. 그래서 일을 "물결" 로 나누고, 한 물결 안의 패키지는 **서로 다른 파일만** 만진다.

| 물결 | 패키지 | 하는 일 | 새로 만드는 파일 | 고치는 기존 파일 |
|---|---|---|---|---|
| 1 | **1 로직·전환 창** | 순수 로직, 단위 테스트, 구성 전환 버튼·창 | `frontend/src/lib/ledgerEntryLayout.js`, `frontend/tests/unit/ledgerEntryLayout.test.js`, `frontend/src/components/LedgerEntryLayoutSwitch.vue` | 없음 |
| 1 | **2 폼 추출·달력** | 기준선 재기, 입력 폼 추출, 달력 화면의 따로 보기, 개인화 창 안내 | `frontend/src/components/LedgerEntryEditor.vue` | `frontend/src/components/CalendarWorkspace.vue`, `frontend/src/components/HouseholdPersonalizationDialog.vue`, `frontend/tests/unit/householdPrivacyRegression.test.js` |
| 1 | **3 간단 입력 화면** | 화면 컴포넌트, CSS | `frontend/src/components/LedgerSimpleEntryWorkspace.vue`, `frontend/src/styles/ledgerSimpleEntry.css` | 없음 |
| 1 | **4 e2e 작성** | 새 Playwright 스펙 작성 (실행은 물결 3) | `frontend/e2e/ledger-simple-entry.spec.js` | 없음 |
| 2 | **5 연결** | 가계부 화면에 연결 | 없음 | `frontend/src/components/HouseholdWorkspace.vue`, `frontend/src/components/HouseholdMenuSettings.vue`, `frontend/src/main.js` |
| 3 | **6 새 화면 검증** | 새 스펙 통과, 간단 입력 모양 보정 | 없음 | (주인) 패키지 1·3·4 가 만든 파일 6개 |
| 3 | **7 달력 회귀** | 달력 쪽 기존 스펙 다시 돌리기, 고치기 | 없음 | (주인) 패키지 2 의 파일 4개 |
| 3 | **8 가계부 회귀** | 가계부 쪽 기존 스펙, 계약 스크립트 | 없음 | (주인) 패키지 5 의 파일 3개 |
| 4 | **마감** | 전체 단위 테스트, 빌드, BOM·줄 끝, 손 확인 | 없음 | 없음 |

- **물결 1 의 네 패키지는 동시에 시작한다.** 어느 파일도 두 패키지에 나오지 않는다. 서로의 코드를 보지 않고 §5.1 의 약속만 보고 만든다.
- **물결 1 에서 "지금 돌아가는 앱이 불러오는 파일" 을 고치는 것은 패키지 2뿐이다.** 패키지 1·3·4 가 만드는 파일은 물결 2 전까지 어디에서도 import 하지 않는다. 그래서 패키지 2 의 빌드와 Playwright 는 다른 패키지의 반쯤 된 파일에 영향받지 않는다. 달력 화면의 회귀 검증을 지키려고 이렇게 나눴다.
- 기존 e2e fixture (`frontend/e2e/fixtures/calendarPersonalization.js`)는 **아무도 고치지 않는다.** 패키지 2 의 회귀 스펙이 이 파일을 불러오기 때문이다. 새 스펙은 자기 파일 안에서 route 를 덧붙인다 (§5.6).
- **물결 2 는 한 명이 한다. 나누지 않는다.** 연결은 6,452줄짜리 `HouseholdWorkspace.vue` 한 파일에 몰려 있다. 이 파일을 두 명이 동시에 고치지 않는다. 나머지 두 파일은 합쳐 10줄 남짓이라 나눌 실익이 없다. 물결 2 를 짧게 하려고 새 동작은 되도록 물결 1 의 새 파일에 넣었다.
- **물결 3 은 세 명이 동시에 한다.** 파일 주인이 겹치지 않고, 포트가 다르다 (§5.2).
- 물결 사이에는 조정자가 "물결 마감 점검" 을 한다 (§5.7, §5.9).

파일별 주인 (한 파일에 한 줄. 같은 물결에서 두 패키지가 한 파일을 만지는 일은 없다)

| 파일 | 물결 1 | 물결 2 | 물결 3 |
|---|---|---|---|
| `src/lib/ledgerEntryLayout.js`, `tests/unit/ledgerEntryLayout.test.js`, `src/components/LedgerEntryLayoutSwitch.vue` | 패키지 1 | — | 패키지 6 |
| `src/components/LedgerEntryEditor.vue`, `src/components/CalendarWorkspace.vue`, `src/components/HouseholdPersonalizationDialog.vue`, `tests/unit/householdPrivacyRegression.test.js` | 패키지 2 | — | 패키지 7 |
| `src/components/LedgerSimpleEntryWorkspace.vue`, `src/styles/ledgerSimpleEntry.css` | 패키지 3 | — | 패키지 6 |
| `e2e/ledger-simple-entry.spec.js` | 패키지 4 | — | 패키지 6 |
| `src/components/HouseholdWorkspace.vue`, `src/components/HouseholdMenuSettings.vue`, `src/main.js` | — | 패키지 5 | 패키지 8 |

("—" 인 물결에서는 아무도 그 파일을 고치지 않는다. 경로는 모두 `frontend/` 아래다.)

### 5.1 패키지 사이의 약속 (코드가 생기기 전에 고정한다)

여기 적힌 이름, 형, 선택자, 문구는 **그대로** 쓴다. 혼자 바꾸지 않는다 (규칙 16). 문구는 §3.9 의 글자 그대로다. 저장 키와 값은 §4 다.

#### 5.1.1 `frontend/src/lib/ledgerEntryLayout.js` (패키지 1 이 만든다. 패키지 3·5 가 쓴다)

Vue, DOM, `window` 를 쓰지 않는다. 모든 함수는 입력을 바꾸지 않고 새 값을 돌려준다. 모두 named export 다.

```js
export const LEDGER_ENTRY_LAYOUT_SCOPE = 'household-entry-layout'
export const LEDGER_ENTRY_LAYOUT_COMBINED = 'combined'
export const LEDGER_ENTRY_LAYOUT_SEPARATE = 'separate'
// 기본 구성. 바꾸려면 이 한 줄만 고친다.
export const DEFAULT_LEDGER_ENTRY_LAYOUT = LEDGER_ENTRY_LAYOUT_COMBINED
export const SIMPLE_ENTRY_TAB = 'simple-entry'
export const RECENT_SESSION_ENTRY_LIMIT = 10
```

"줄" (row) 의 모양: `{ id: number|string, entry: object, splitCount: number, splitGroupId: string, amount: number }`. `entry` 는 서버가 돌려준 거래 객체 그대로다.

| 함수 | 돌려주는 것 | 동작 |
|---|---|---|
| `normalizeLedgerEntryLayout(value)` | `'combined'` 또는 `'separate'` | `value` 가 글자면 그 글자를, 객체면 `value.mode` 를 본다. 두 값 중 하나면 그대로, 그 밖(`null`, `undefined`, 배열, 빈 객체, 다른 글자, 숫자)은 `DEFAULT_LEDGER_ENTRY_LAYOUT` |
| `ledgerEntryLayoutPayload(mode)` | `{ mode }` | `mode` 는 정규화한 값 |
| `isSeparateLedgerEntryLayout(mode)` | `boolean` | 정규화한 값이 `'separate'` 인가 |
| `resolveHouseholdTabForLayout(tab, mode)` | 탭 키 글자 | `tab === 'simple-entry'` 이고 따로 보기가 아니면 `'calendar'`. 아니면 `tab` 그대로 |
| `readCachedLedgerEntryLayout(userId)` | 값 또는 `null` | 모듈 안의 `Map` 에서 읽는다. 없거나 `userId` 가 `null`/`undefined` 면 `null` |
| `cacheLedgerEntryLayout(userId, mode)` | 없음 | `userId` 가 있으면 `String(userId)` 를 키로 정규화한 값을 넣는다 |
| `createSessionEntryRow(saved)` | 줄 또는 `null` | 거래 객체 → `{ id: entry.id, entry, splitCount: 0, splitGroupId: '', amount: Number(entry.amount) \|\| 0 }`. 거래 배열 2건 이상(분할 묶음) → `{ id: 첫째.id, entry: 첫째, splitCount: 건수, splitGroupId: String(첫째.splitPaymentGroupId \|\| ''), amount: 합계 }`. 합계는 `Math.round(x * 100)` 로 더한 뒤 100 으로 나눈다. 배열이 1건이면 단일 거래로 다룬다. `id` 가 없거나 입력이 비면 `null` |
| `upsertSessionEntry(rows, row, limit = RECENT_SESSION_ENTRY_LIMIT)` | 새 배열 | `row` 가 `null` 이면 `rows` 그대로. 같은 `id` 줄을 빼고 `row` 를 **맨 앞**에 넣은 뒤 `limit` 건으로 자른다 |
| `replaceSessionEntry(rows, row)` | 새 배열 | 같은 `id` 줄이 있으면 **그 자리에서** 바꾼다. 없으면 `rows` 그대로 |
| `removeSessionEntry(rows, entryId)` | 새 배열 | 그 `id` 줄을 뺀다 |
| `reconcileSessionEntries(rows, { entries, from, to })` | 새 배열 | `entries` 가 배열이 아니면 `rows` 그대로. 각 줄: `entries` 에 같은 `id` 가 있으면 일반 줄은 `entry` 와 `amount` 를, 분할 줄(`splitCount > 1`)은 `entry` 만 새 것으로 바꾼다. 없으면 `from`, `to` 가 있고 `row.entry.entryDate` 가 그 범위 안(양 끝 포함, 글자 비교)일 때만 뺀다. 범위 밖이거나 범위를 모르면 둔다 |
| `clampIsoDate(isoDate, { min, max } = {})` | `YYYY-MM-DD` 글자 | 형식이 아니면 그대로. `min` 보다 작으면 `min`, `max` 보다 크면 `max`. 빈 `min`/`max` 는 무시 |
| `shiftIsoDate(isoDate, offsetDays, { min, max, fallback } = {})` | `YYYY-MM-DD` 글자 | `isoDate` 가 형식이 아니면 `fallback` 에서 시작. 현지 날짜로 옮긴다 (`new Date(y, m - 1, d + offsetDays)`). 달·해 넘김 처리. 마지막에 `clampIsoDate` |
| `resolveEntryKeyAction(input)` | `'focus-title'`, `'submit'`, `'cancel-edit'`, `null` | 아래 표 |

- `id` 비교는 모두 `String(a) === String(b)` 로 한다.
- `resolveEntryKeyAction` 의 입력: `{ key, ctrlKey, metaKey, isComposing, keyCode, field, control, editing, submitting }`. `field` 는 `'amount' | 'foreign-amount' | 'date' | 'time' | 'title' | 'memo' | undefined`, `control` 은 `'select' | 'date' | undefined`.

| 조건 (위에서부터 먼저 맞는 것) | 결과 |
|---|---|
| `isComposing` 이 참이거나 `keyCode === 229` | `null` |
| `key === 'Enter'` 이고 `submitting` | `null` |
| `key === 'Enter'` 이고 `ctrlKey` 또는 `metaKey` | `'submit'` |
| `key === 'Enter'` 이고 `field` 가 `'amount'` 또는 `'foreign-amount'` | `'focus-title'` |
| `key === 'Enter'` 이고 `field` 가 `'title'` 또는 `'memo'` | `'submit'` |
| `key === 'Escape'` 이고 `editing` 이고 `control` 이 `'select'`, `'date'` 가 아님 | `'cancel-edit'` |
| 그 밖 | `null` |

#### 5.1.2 `frontend/src/components/LedgerEntryEditor.vue` (패키지 2 가 만든다. 패키지 3 이 쓴다)

속성

| 속성 | 형 | 기본값 |
|---|---|---|
| `entryForm` | `Object` | 필수 |
| `entryDateLimit` | `Object` | `() => ({ min: '', max: '' })` |
| `isEditingEntry`, `isSubmitting`, `canUndoLastEntryAction`, `isTimeEnabled` | `Boolean` | `false` |
| `undoEntryActionLabel` | `String` | `'등록 취소'` |
| `activeSubmit`, `amountInput` | `String` | `''` |
| `amountPreview` | `Number` | `0` |
| `availableGroups`, `availableDetails`, `paymentMethods`, `entrySuggestions`, `quickAmountButtons`, `foreignCurrencyOptions` | `Array` | `() => []` |
| `foreignExchangeState`, `receiptOcr` | `Object` | `() => ({})` |
| `formatAmountShortcut`, `formatCurrency`, `formatShortDate`, `formatTime` | `Function` | 필수 |
| `receiptOcrEnabled` (새로) | `Boolean` | `true` |
| `shareAfterSaveEnabled` (새로) | `Boolean` | `false` |
| `contentRef` (새로) | `Function` | `undefined` |

위 22개는 `CalendarWorkspace.vue` 145~288줄의 같은 이름 정의와 같다.

이벤트

| 이벤트 | 인자 |
|---|---|
| `update:amountInput` | 글자 (입력한 값) |
| `update:timeEnabled` | `boolean` |
| `fill-amount`, `add-amount` | 숫자 |
| `open-receipt-ocr`, `submit-entry`, `submit-entry-share`, `undo-entry-action` | 없음 |
| `register-recurring` | 지금과 같은 객체 (`requestRecurringLedgerRegistration` 이 만든다) |
| `apply-title-suggestion` | 지금과 같은 제안 객체 |
| `shift-entry-date` (새로) | `-1` 또는 `1` |
| `entry-date-today` (새로) | 없음 |

슬롯과 DOM

| 항목 | 약속 |
|---|---|
| 템플릿 최상위 | `<section class="panel household-entry-panel">` **하나만**. 주석이나 형제 요소를 최상위에 두지 않는다 |
| 슬롯 `actions-status` | `.entry-editor__actions` 의 **첫 자식** 자리. 내용이 없으면 아무것도 그리지 않는다 |
| 슬롯 `actions-extra` | `.entry-editor__actions` 의 **마지막 자식** 자리 |
| 입력 칸 표시 | `data-entry-field="amount"` (원화 금액), `"foreign-amount"`, `"date"`, `"time"`, `"title"`, `"memo"` |
| 기존 id·클래스 | `#quick-entry-won-amount`, `#quick-entry-foreign-amount`, `.household-entry-panel__receipt-button`, `.entry-editor`, `.entry-editor__actions` 등 지금 것 그대로 |
| 날짜 | 컴포넌트는 `entryForm.entryDate` 를 날짜 칸의 `v-model` 로만 바꾼다. 전날·다음날·오늘 버튼은 이벤트만 낸다. 받는 쪽이 날짜를 바꾼다 |

#### 5.1.3 `frontend/src/components/LedgerEntryLayoutSwitch.vue` (패키지 1 이 만든다. 패키지 5 가 쓴다)

| 항목 | 약속 |
|---|---|
| 속성 | `userId`: `[Number, String]`, 기본 `null` |
| 이벤트 `change` | 인자 `{ mode: 'combined' \| 'separate', saved: boolean }`. 서버에서 읽는 데 성공하면 `saved: false` 로 한 번, 저장에 성공할 때마다 `saved: true` 로 낸다. 읽기 실패 때는 내지 않는다 |
| 바깥 요소 | `<div class="ledger-entry-layout-switch">` |
| 여는 버튼 | `<button type="button" class="button button--secondary" aria-haspopup="dialog" data-entry-layout-trigger>입력 화면 구성</button>` |
| 창 | native `<dialog class="ledger-entry-layout-switch__panel">`, `aria-labelledby` 로 제목 `<h2>입력 화면 구성</h2>` 를 가리킨다. `showModal()` 로 연다 |
| 선택 | `<fieldset>` + `<legend>보기 방식</legend>` + `input[type=radio]` 2개. `value="combined"`, `value="separate"`. 각 radio 의 접근 이름이 "함께 보기" / "따로 보기" 로 **시작**한다 (label 안에 `<strong>` 제목 + `<small>` 설명) |
| 버튼 | "취소" (`button--secondary`), "저장" (`button--primary`, 저장 중 글자 "저장 중...") |
| 오류 | `<p role="alert">` 에 §3.9 의 문구 |
| 읽기 실패 | "설정 다시 불러오기" 버튼이 보이고 "저장" 은 비활성 |

#### 5.1.4 `frontend/src/components/LedgerSimpleEntryWorkspace.vue` (패키지 3 이 만든다. 패키지 5 가 쓴다)

`defineOptions({ inheritAttrs: false })`. 아래에 **선언한** 속성·이벤트 말고는 전부 `$attrs` 로 안쪽 `<LedgerEntryEditor>` 에 넘긴다.

선언하는 속성

| 속성 | 형 | 기본값 | 쓰임 |
|---|---|---|---|
| `ready` | `Boolean` | `false` | 기본 정보를 다 읽었는가 (§3.8) |
| `isLoading` | `Boolean` | `false` | §3.8 |
| `feedback`, `errorMessage` | `String` | `''` | 상태 줄 |
| `recentRows` | `Array` (§5.1.1 의 줄) | `() => []` | 목록 |
| `lastSavedEntryId` | `[Number, String]` | `null` | 강조할 줄 |
| `undoableEntryId` | `[Number, String]` | `null` | 되돌리기 버튼을 보일 줄 |
| `entryForm` | `Object` | 필수 | 날짜 이동, 폼에 다시 넘김 |
| `entryDateLimit` | `Object` | `() => ({ min: '', max: '' })` | 날짜 이동, 폼에 다시 넘김 |
| `isEditingEntry`, `isSubmitting` | `Boolean` | `false` | 키 처리, 폼에 다시 넘김 |
| `undoEntryActionLabel` | `String` | `'등록 취소'` | 목록 버튼 이름, 폼에 다시 넘김 |
| `formatCurrency`, `formatShortDate` | `Function` | 필수 | 목록 표시, 폼에 다시 넘김 |

`$attrs` 로 폼에 그대로 넘어가는 것 (패키지 5 가 이 이름으로 묶는다): 속성 `activeSubmit`, `canUndoLastEntryAction`, `availableGroups`, `availableDetails`, `paymentMethods`, `entrySuggestions`, `amountInput`, `amountPreview`, `isTimeEnabled`, `quickAmountButtons`, `foreignCurrencyOptions`, `foreignExchangeState`, `receiptOcr`, `formatAmountShortcut`, `formatTime`. 이벤트 `update:amountInput`, `update:timeEnabled`, `fill-amount`, `add-amount`, `open-receipt-ocr`, `submit-entry-share`, `register-recurring`, `apply-title-suggestion`.

선언하는 이벤트

| 이벤트 | 인자 | 언제 |
|---|---|---|
| `submit-entry` | 없음 | Enter·Ctrl+Enter 저장, 그리고 폼의 주 버튼 |
| `undo-entry-action` | 없음 | 목록의 되돌리기 버튼, 그리고 폼의 되돌리기 버튼 |
| `edit-recent-entry` | 줄 | 목록 "수정" |
| `delete-recent-entry` | `row.entry` | 목록 "삭제" |
| `view-recent-entry` | `row.entry` | 목록 "달력에서 보기" |
| `cancel-edit` | 없음 | "수정 그만두기", Esc |
| `open-calendar` | 없음 | 머리글 "달력에서 보기" |

`defineExpose`

| 함수 | 동작 |
|---|---|
| `focusEntryForm()` | 폼 패널을 `scrollIntoView({ block: 'nearest', behavior: 'smooth' })`. PC 배치면 금액 칸(없으면 외화 금액 칸, 그다음 제목 칸)에 `focus({ preventScroll: true })` 뒤 `select()`. 휴대폰 배치면 포커스하지 않는다 |
| `afterSave()` | PC 배치면 금액 칸 포커스. 휴대폰 배치면 아무것도 하지 않는다 |
| `focusReceiptTrigger()` | `.household-entry-panel__receipt-button` 에 포커스. 없으면 아무것도 하지 않는다 |

휴대폰 배치 판정: `document.documentElement.getAttribute('data-layout-mode') === 'mobile'` (부를 때마다 읽는다).

#### 5.1.5 기존 컴포넌트에 더하는 것

| 컴포넌트 | 더하는 것 | 만드는 패키지 | 쓰는 패키지 |
|---|---|---|---|
| `CalendarWorkspace.vue` | 속성 `separateEntryLayout`: `Boolean`, 기본 `false`. 이벤트 `open-simple-entry` (인자 없음) | 2 | 5 |
| `HouseholdPersonalizationDialog.vue` | 속성 `separateEntryLayout`: `Boolean` (기본 `false`) | 2 | 2 (`CalendarWorkspace` 가 넘긴다) |
| `HouseholdMenuSettings.vue` | 속성 `separateEntryLayout`: `Boolean`, 기본 `false` | 5 | 5 |

#### 5.1.6 CSS 클래스 이름

| 클래스 | 어디 | 누가 스타일을 쓰나 |
|---|---|---|
| `ledger-simple-entry` | 간단 입력 화면 루트 (`workspace-stack` 과 같이) | 패키지 3 (`ledgerSimpleEntry.css`) |
| `ledger-simple-entry__header`, `__intro`, `__keys`, `__header-tools` | 머리글 | 패키지 3 |
| `ledger-simple-entry__placeholder` | 준비 중 / 준비 실패 문단 | 패키지 3 |
| `ledger-simple-entry__layout`, `__form` | 2열 격자, 폼 열 | 패키지 3 |
| `ledger-simple-entry__status`, `__status--error` | 상태 줄 | 패키지 3 |
| `ledger-simple-entry__recent`, `__list`, `__row`, `__row-main`, `__row-meta`, `__row-amount`, `__row-actions`, `__split`, `__empty`, `__hint` | 목록 | 패키지 3 |
| `ledger-entry-layout-switch`, `__panel`, `__option`, `__actions` | 전환 버튼·창 | 패키지 1 (컴포넌트의 `<style scoped>`) |
| `household-top-settings` | 상단 패널에서 "메뉴 표시 설정" 과 "입력 화면 구성" 을 한 줄에 놓는 묶음 | 마크업은 패키지 5, 스타일은 패키지 3 (`ledgerSimpleEntry.css`) |

#### 5.1.7 선택자 / 테스트 약속

e2e 와 단위 테스트가 기대는 이름이다.

| 선택자 | 무엇 | 만드는 패키지 |
|---|---|---|
| 버튼 이름 "입력 화면 구성", `[data-entry-layout-trigger]` | 전환 창 여는 버튼 | 1 |
| `getByRole('dialog', { name: '입력 화면 구성' })` | 전환 창 | 1 |
| `getByRole('radio', { name: /^함께 보기/ })`, `{ name: /^따로 보기/ }` | 선택 | 1 |
| 창 안의 버튼 이름 "저장", "취소", "설정 다시 불러오기" | 창 버튼 | 1 |
| `.household-primary-tabs` 안의 버튼 이름 "간단 입력" (`exact: true`) | 새 탭 | 5 |
| `[data-open-simple-entry]` | 달력 화면의 "간단 입력" 버튼. 화면에 보이는 것은 한 번에 하나 (PC 는 상단 설정 묶음, 휴대폰은 빠른 작업) | 2 |
| `[data-entry-layout-note]` | 개인화 설정 창의 안내 문단 | 2 |
| `[data-calendar-panel-id="quick-entry"]` | 달력 화면의 입력 패널 칸 (기존) | — |
| `.ledger-simple-entry`, `[data-simple-entry]` | 간단 입력 화면 루트 | 3 |
| `.household-entry-panel` | 입력 폼 루트 (두 화면 공통, 기존) | 2 |
| `[data-entry-field="amount\|foreign-amount\|date\|time\|title\|memo"]` | 폼의 입력 칸 | 2 |
| `#quick-entry-won-amount`, `#quick-entry-foreign-amount` | 기존 id. 유지 | 2 |
| 폼 버튼 이름 "거래 등록", "거래 수정", "영수증·거래내역 인식", "정기결제로 등록" (기존) | 폼 버튼 | 2 |
| `[data-simple-entry-status]` | 상태 줄 | 3 |
| `[data-simple-entry-cancel-edit]` | "수정 그만두기" | 3 |
| `[data-simple-entry-open-calendar]` | 머리글 "달력에서 보기" | 3 |
| `[data-simple-entry-recent]` | 목록 `<ul>` (줄이 0개면 없다) | 3 |
| `[data-recent-entry-id="<id>"]`, `[data-just-saved="true"]` | 목록의 줄, 방금 저장한 줄 | 3 |
| `[data-recent-action="edit\|delete\|undo\|view"]` | 줄의 버튼 | 3 |
| `[data-amount-privacy-page-slot]`, `.amount-privacy-control--docked` | 금액 숨김 버튼이 앉는 자리 (기존, `AmountPrivacySlot`) | — |
| `.pet-companion__dock` | 펫 (기존) | — |
| `.household-top-settings` | 상단 설정 버튼 묶음 | 5 |

### 5.2 작업 폴더를 같이 쓰는 규칙과 명령

같이 쓰는 규칙

1. `git stash`, `git checkout`, `git restore`, `git reset`, `git clean`, `git switch`, `git rebase`, `git merge`, `git pull` 을 쓰지 않는다. 남의 반쯤 된 작업이 사라진다.
2. 자기 패키지의 파일만 만들고 고친다 (§5.0). 남의 파일에서 문제를 찾으면 **고치지 말고** 조정자에게 파일, 줄, 증상을 알린다.
3. 커밋은 조정자의 지시에 따른다. 직접 커밋할 때는 자기 파일만 이름으로 준다: `git add -- <자기 파일…>` 뒤 `git commit -m "<메시지>" -- <자기 파일…>`. `git add -A`, `git add .`, `git commit -a` 는 쓰지 않는다. `index.lock` 오류가 나면 몇 초 뒤 다시 한다. 메시지는 저장소 관례(영어, `feat:`/`refactor:`/`test:` 접두)를 따른다.
4. **판정은 자기 패키지의 "혼자 확인" 명령으로만 한다.** 다른 패키지의 파일이 아직 없거나 반쯤 되어 생긴 실패를 자기 실패나 남의 실패로 보고하지 않는다.
5. Playwright 와 개발 서버는 아래 표에서 허락된 패키지만, 자기 포트로만 쓴다. **스펙 이름 없이 전체를 돌리지 않는다.**
6. `npm run build` 는 아래 표에서 허락된 패키지만 한다 (`dist/` 를 같이 쓴다).
7. `npm install`, `npm ci`, 의존성 추가, `vite --force` 를 하지 않는다. `package.json` 과 lock 파일을 건드리지 않는다.
8. 임시 파일은 `frontend/test-results/p<패키지 번호>*/` 아래나 저장소 밖(OS 임시 폴더)에 둔다. `test-results/` 는 개발 서버가 지켜보지 않는 폴더다. 저장소 안에 꼭 둬야 하는 임시 스펙은 끝나면 지운다. 스크린샷을 커밋하지 않는다.
9. 자기가 띄운 프로그램만 끈다. 포트가 이미 쓰이고 있으면 (`--strictPort` 라서 서버가 바로 실패한다) 남의 서버를 끄지 말고 조정자에게 다른 포트를 받는다.

누가 무엇을 돌려도 되는가

| 물결 | 패키지 | 개발 서버 포트 | Playwright | `npm run build` | 단위 테스트 |
|---|---|---|---|---|---|
| 1 | 1 | 띄우지 않는다 | 쓰지 않는다 | 하지 않는다 | `node --test tests/unit/ledgerEntryLayout.test.js` (자기 파일만) |
| 1 | 2 | **5181** | 이름을 준 스펙만 | 한다 | `npm run test:unit` 전체. 단 `ledgerEntryLayout.test.js` 에서 난 실패는 패키지 1 이 작업 중인 것이니 무시한다 |
| 1 | 3 | 띄우지 않는다 | 쓰지 않는다 | 하지 않는다 | 돌리지 않는다 |
| 1 | 4 | 띄우지 않는다 | `--list` 만 (브라우저와 서버를 띄우지 않는다) | 하지 않는다 | 돌리지 않는다 |
| 2 | 5 | **5181** | 이름을 준 스펙만 | 한다 | `npm run test:unit` 전체 |
| 3 | 6 | **5181** | 새 스펙만 | 하지 않는다 | `npm run test:unit` 전체 |
| 3 | 7 | **5182** | §6.3 의 "달력" 목록만 | 하지 않는다 | `npm run test:unit` 전체 |
| 3 | 8 | **5183** | §6.3 의 "가계부" 목록만 | 하지 않는다 | `npm run test:unit` 전체 |
| 4 | 마감 | **5181** | 필요한 스펙만 | 한다 | `npm run test:unit` 전체 |

- 문서 작성 시 이 컴퓨터에서 5174 번은 다른 프로그램이 쓰고 있었다. 그래서 5181~5183 을 쓴다.
- Playwright 설정의 기본 동작(5173 에 서버를 스스로 띄우거나 이미 떠 있는 서버를 재사용)은 **쓰지 않는다.** 다른 작업 폴더의 서버를 잘못 물거나, 한 구현자의 실행이 끝나면서 남이 쓰던 서버를 끌 수 있다. 항상 자기 포트의 서버를 직접 띄우고 `E2E_START_LOCAL_SERVER=0` 을 준다.

명령 (모두 `frontend/` 에서. Git Bash 기준)

```bash
# (가) 개발 서버: 자기 포트로, 백그라운드 작업으로 띄운다. "ready in" 이 찍힌 뒤 테스트를 시작한다
npm run dev -- --host 127.0.0.1 --port <포트> --strictPort

# (나) Playwright: 자기 포트, 이름을 준 스펙만. 결과 폴더도 자기 것
E2E_BASE_URL=http://127.0.0.1:<포트> E2E_START_LOCAL_SERVER=0 \
  npm run test:e2e:smoke -- e2e/<스펙>.spec.js --reporter=list --workers=2 --output=test-results/p<패키지 번호>
#   한 프로젝트만: 끝에 --project=chromium-desktop (1440x900) 또는 --project=chromium-mobile (390x844, 터치)

# (다) 끝나면 자기 서버만 끈다. 백그라운드 작업 id 로 끄거나, 자기 포트의 PID 로 끈다
pid=$(netstat -ano | grep LISTENING | grep "127.0.0.1:<포트> " | awk '{print $NF}' | head -1)
[ -n "$pid" ] && taskkill //PID $pid //F //T

# (라) SFC 한 개만 문법 확인. 다른 패키지의 파일이 없어도 된다. 기대 출력: "SFC OK <경로>"
node --input-type=module -e "
import { readFileSync } from 'node:fs'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
for (const file of process.argv.slice(1)) {
  const { descriptor, errors } = parse(readFileSync(file, 'utf8'), { filename: file })
  if (errors.length) { console.error(file, errors); process.exit(1) }
  const script = compileScript(descriptor, { id: 'check' })
  const template = compileTemplate({ source: descriptor.template.content, filename: file, id: 'check', compilerOptions: { bindingMetadata: script.bindings } })
  if (template.errors.length) { console.error(file, template.errors); process.exit(1) }
  console.log('SFC OK', file)
}
" src/components/<파일>.vue

# (마) CSS 한 개만 문법 확인. 기대 출력: "CSS OK <경로>"
node -e "require('postcss').parse(require('fs').readFileSync(process.argv[1],'utf8'),{from:process.argv[1]});console.log('CSS OK',process.argv[1])" src/styles/ledgerSimpleEntry.css

# (바) 스펙을 돌리지 않고 읽히는지만 확인 (서버·브라우저를 띄우지 않는다)
npm run test:e2e:smoke -- e2e/ledger-simple-entry.spec.js --list --reporter=list
```

```bash
# 저장소 루트에서 (Windows PowerShell 5.1 로 돌아간다. 읽기만 한다. 누구나 돌려도 된다)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-pwa-mobile-baseline.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-household-budget-goals-contract.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-accessibility-mobile-checklist.ps1
```

- (가)~(바)는 문서 작성 시 이 저장소에서 실제로 돌려 보았다. (가)(나)(다)는 5181 번과 `household-menu-settings.spec.js` 로, (라)는 기존 SFC 2개로, (마)는 `quickEntry.css` 로, (바)는 기존 스펙으로 확인했다.
- (나)에서 `--reporter=list` 를 빼면 `frontend/playwright-report/index.html` 을 덮어쓴다 (`--list` 만 해도 덮어쓴다). `--output` 을 빼면 `frontend/test-results/` 를 비운다. 동시에 도는 다른 구현자의 결과가 지워진다. **둘 다 항상 준다.**
- e2e 는 API 를 전부 흉내 낸다. 백엔드를 켤 필요가 없다.
- 계약 스크립트의 기대 출력: `PWA/mobile baseline check passed.`, `Household budget/goals contract verification passed.`, `Accessibility/mobile checklist verification passed.`
- BOM 확인 (새 파일마다): `head -c 3 <경로> | xxd -p` 의 출력이 `efbbbf` 가 **아니어야** 한다.
- 줄 끝 확인 (고친 파일마다): `git ls-files --eol -- <경로>` 의 `w/` 값이 편집 전과 같아야 한다. `grep -c -U -P '\r\r' <경로>` 는 0 이어야 한다 (`-U` 를 빼면 Git Bash 의 grep 이 CR 을 지우고 비교해서 항상 0 이 나온다).
- 변경 범위 확인: `git status --short -- <자기 파일…>` 로 자기 파일만 본다. 전체 `git status` 에는 다른 패키지의 파일과 원래 있던 `??` 항목이 같이 나온다. 그것은 남의 것이다.
- 물결 3 에서는 개발 서버 3개가 같은 작업 폴더를 본다. 한 사람이 파일을 고치면 세 서버가 모두 화면을 새로 읽는다. 그 순간 돌던 남의 테스트가 실패할 수 있다. **실패가 나오면 먼저 그 스펙만 한 번 다시 돌린다.** 두 번 이어서 같은 곳에서 실패해야 진짜 실패로 본다.

### 5.3 패키지 1 — 로직과 전환 창 (물결 1)

파일: `frontend/src/lib/ledgerEntryLayout.js`, `frontend/tests/unit/ledgerEntryLayout.test.js`, `frontend/src/components/LedgerEntryLayoutSwitch.vue` (모두 새 파일).

1-1. `ledgerEntryLayout.js`

- §5.1.1 의 상수와 함수를 그대로 만든다. 이름, 인자 순서, 돌려주는 모양을 바꾸지 않는다.
- import 가 없다 (Vue 도 안 쓴다). 캐시용 모듈 변수 `const cache = new Map()` 하나만 상태다.

1-2. `ledgerEntryLayout.test.js`

- 기존 단위 테스트와 같은 방식 (`node:test`, `node:assert/strict`, 상대 경로 import)으로 쓴다. 경우는 §6.1.

1-3. `LedgerEntryLayoutSwitch.vue`

`frontend/src/components/HouseholdMenuSettings.vue` (109줄)를 본으로 삼는다. 구조가 같다: 뜰 때 읽기, native `<dialog>`, 초안, 저장, 오류, 포커스 복귀, scoped 스타일.

| 항목 | 내용 |
|---|---|
| import | `onMounted`, `ref`, `useId` (vue), `fetchLayoutSetting`, `saveLayoutSetting` (`../lib/api`), §5.1.1 의 상수·함수 (`../lib/ledgerEntryLayout.js`) |
| 상태 | `mode` (처음 값 `readCachedLedgerEntryLayout(props.userId) ?? DEFAULT_LEDGER_ENTRY_LAYOUT`), `draft`, `loading` (처음 `true`), `busy`, `error`, `loadFailed` |
| 읽기 `load()` (`onMounted`) | `fetchLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE)` → `normalizeLedgerEntryLayout(result?.payload)` → `mode` 갱신 → `cacheLedgerEntryLayout(props.userId, mode)` → `emit('change', { mode, saved: false })`. 실패하면 `loadFailed = true`, `error` 에 읽기 실패 문구. **`emit` 하지 않고, 콘솔에 찍지 않고, 다시 던지지 않는다** |
| 열기 `open()` | `draft = mode`, 읽기 실패가 아니면 `error` 를 비운다, `dialog.showModal()` |
| 저장 `save()` | `busy`, `loading`, `loadFailed` 면 무시. `draft === mode` 면 요청 없이 닫는다. 아니면 `saveLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE, ledgerEntryLayoutPayload(draft))`. 성공: `mode = draft`, 캐시, `emit('change', { mode, saved: true })`, 닫기. 실패: 저장 실패 문구, 창 유지 |
| 닫기 `close()` | `busy` 가 아니면 `dialog.close()` |

템플릿 (문구는 §3.9 의 글자 그대로. `…` 자리에 넣는다)

```html
<div class="ledger-entry-layout-switch">
  <button ref="trigger" type="button" class="button button--secondary" aria-haspopup="dialog" data-entry-layout-trigger @click="open">입력 화면 구성</button>
  <dialog ref="dialog" class="ledger-entry-layout-switch__panel" :aria-labelledby="titleId" @cancel.prevent.stop="close" @close="trigger?.focus({ preventScroll: true })">
    <h2 :id="titleId">입력 화면 구성</h2>
    <p>…창 설명…</p>
    <p v-if="loading" role="status">설정을 불러오는 중입니다.</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="loadFailed" type="button" class="button button--secondary" :disabled="busy" @click="load">설정 다시 불러오기</button>
    <fieldset v-if="!loading && !loadFailed" :disabled="busy">
      <legend>보기 방식</legend>
      <label class="ledger-entry-layout-switch__option">
        <input v-model="draft" type="radio" :name="groupName" value="combined" />
        <span><strong>함께 보기</strong> <small>…선택 1 의 설명…</small></span>
      </label>
      <label class="ledger-entry-layout-switch__option">
        <input v-model="draft" type="radio" :name="groupName" value="separate" />
        <span><strong>따로 보기</strong> <small>…선택 2 의 설명…</small></span>
      </label>
    </fieldset>
    <footer class="ledger-entry-layout-switch__actions">
      <button type="button" class="button button--secondary" :disabled="busy" @click="close">취소</button>
      <button type="button" class="button button--primary" :disabled="busy || loading || loadFailed" @click="save">{{ busy ? '저장 중...' : '저장' }}</button>
    </footer>
  </dialog>
</div>
```

- `titleId`, `groupName` 은 `useId()` 로 만든다.
- 스타일은 `<style scoped>`. `HouseholdMenuSettings.vue` 92~109줄을 본으로 클래스 이름만 바꿔 쓴다. 바깥 `div` 에 `margin-top: 10px` (옆의 "메뉴 표시 설정" 과 같다).
- 선택 줄(`__option`)은 테두리 있는 카드, 높이 44px 이상, `display: flex; gap: 10px`. 선택된 줄은 `:has(:checked)` 로 `--ledger-accent` 테두리와 `--ledger-status` 배경. `<small>` 은 `display: block`.
- 창 폭 `min(34rem, calc(100% - 24px))`, 높이 `max-height: calc(100dvh - 24px)`, 넘치면 창 안에서 스크롤 (`overflow: auto`).

혼자 확인 (다른 패키지가 끝나지 않아도 된다)

```bash
cd frontend
node --test tests/unit/ledgerEntryLayout.test.js        # fail 0
# §5.2 (라) 를 src/components/LedgerEntryLayoutSwitch.vue 로         → "SFC OK …"
head -c 3 src/lib/ledgerEntryLayout.js | xxd -p          # efbbbf 가 아니어야 한다 (새 파일 3개 모두)
```

완료 기준: 위 세 가지가 통과한다. `git status --short -- frontend/src/lib/ledgerEntryLayout.js frontend/tests/unit/ledgerEntryLayout.test.js frontend/src/components/LedgerEntryLayoutSwitch.vue` 에 세 파일이 나온다. 화면 확인은 물결 3 에서 패키지 6 이 한다. 빌드와 Playwright 는 돌리지 않는다.

### 5.4 패키지 2 — 입력 폼 추출과 달력 화면 (물결 1)

파일: `frontend/src/components/LedgerEntryEditor.vue` (새 파일), `frontend/src/components/CalendarWorkspace.vue`, `frontend/src/components/HouseholdPersonalizationDialog.vue`, `frontend/tests/unit/householdPrivacyRegression.test.js`.

이 패키지가 기존 달력 화면의 안전을 맡는다. 물결 1 에서 Playwright 와 빌드를 쓰는 유일한 패키지다. 포트 5181. 순서를 지킨다: **2-0 → 2-1 → … → 2-7**.

2-0. 기준선 재기 (아무것도 고치기 전에)

1. `cd frontend && npm run test:unit` → `pass 471`, `fail 0` (패키지 1 의 새 테스트가 이미 있으면 그만큼 더 나온다. 그 파일의 실패는 무시한다). 다르면 멈추고 알린다.
2. `npm run build` → 종료 코드 0.
3. §5.2 (가)로 5181 서버를 띄우고, §6.3 의 스펙 전부를 (나)의 형식으로 한 번에 돌려 결과를 적어 둔다 (스펙 이름, 프로젝트, 통과/실패, 실패 문구). 이미 실패하는 것이 있으면 그대로 기록한다. 이후에는 "새로 깨진 것" 만 고친다.
4. 저장소 루트에서 계약 스크립트 3개 통과 확인.
5. 기준선 표를 조정자에게 넘긴다. 물결 2·3 의 패키지가 이 표와 비교한다.

2-1. 옮기기 전 모습 저장

임시 스펙으로 입력 패널의 HTML 을 떠 둔다. 이 스펙은 **커밋하지 않고** 2-5 에서 지운다.

```js
// frontend/e2e/tmp-entry-panel-dump.spec.js  (임시. 커밋 금지)
import { test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

test('dump entry panel', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  await mockPersonalization(page)
  const html = await page.locator('.household-entry-panel').evaluate(element => element.outerHTML
    .replace(/ data-v-[0-9a-f]+(="")?/g, '')
    .replace(/ data-entry-field="[^"]*"/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><'))
  mkdirSync('test-results/p2-dump', { recursive: true })
  writeFileSync(`test-results/p2-dump/${process.env.DUMP_TAG}-${testInfo.project.name}.html`, html)
})
```

```bash
cd frontend
DUMP_TAG=before E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 \
  npm run test:e2e:smoke -- e2e/tmp-entry-panel-dump.spec.js --reporter=list --workers=2 --output=test-results/p2
ls test-results/p2-dump     # before-chromium-desktop.html, before-chromium-mobile.html
```

2-2. 새 파일 `LedgerEntryEditor.vue`

이 단계는 **옮기기만** 한다. 문구, 클래스, 순서, 조건을 바꾸지 않는다. 글자를 새로 치지 말고 기존 줄을 잘라 붙인다. 속성, 이벤트, 슬롯, DOM 약속은 §5.1.2.

스크립트 (`<script setup>`)

- import: `computed`, `ref`, `watch` (vue), `useAmountPrivacy` (`../lib/amountPrivacy.js`), `formatCompactNumber` (`../lib/format`), `LedgerPaymentOptions` (`./LedgerPaymentOptions.vue`).
- `const { hidden } = useAmountPrivacy()`.
- 기존 속성 22개의 정의는 `CalendarWorkspace.vue` 145~288줄에서 같은 이름 것을 그대로 복사한다. 새 속성 3개는 §5.1.2 표대로.
- `CalendarWorkspace.vue` 에서 **잘라 옮기는** 스크립트 (기준 줄):

| 줄 | 내용 |
|---|---|
| 90~95 | `timeValueOptions`, `timePresetListId` |
| 345~355 | 주석 2줄, `preexistingDraftHidden`, `watch(hidden, …)`, `blockQuickEntry` (344줄 `const { hidden } = useAmountPrivacy()` 는 **남긴다**. 달력 쪽 다른 곳에서도 쓴다) |
| 356~369 | `requestRecurringLedgerRegistration` |
| 436 | `const entryTimeText = ref('00:00')` |
| 447~523 | `clampTimePart`, `parseEntryTimeParts`, `formatEntryTimeValue`, `normalizeCompleteEntryTimeInput`, `formatForeignExchangeBasisDateTime`, `normalizeLooseEntryTimeInput`, `handleEntryTimeTextInput`, `commitEntryTimeText` |
| 1106~1115 | `formattedAmountInput`, `isForeignCurrencyMode`, `foreignAmountInput`, `foreignKrwPreview` |
| 1195 | `receiptPendingCount` |
| 1197~1200 | `receiptTotalSuggestionCount` |
| 1341~1350 | `watch(() => props.entryForm.entryTime, …, { immediate: true })` |
| 3372~3378 | `handleForeignAmountInput` |

- 새 컴포넌트에 **같은 내용으로 한 벌 더 두는** 짧은 코드 (원본은 달력 쪽에 남는다. 영수증 창과 달력이 쓴다):

```js
const entryDateMin = computed(() => props.entryDateLimit?.min || '')      // 원본 1309
const entryDateMax = computed(() => props.entryDateLimit?.max || '')      // 원본 1310
const receiptReviewItems = computed(() => (                               // 원본 1123~1125
  Array.isArray(props.receiptOcr?.items) ? props.receiptOcr.items : []
))
const receiptBatchProgress = computed(() => props.receiptOcr?.batchProgress)   // 원본 1196
function formatIsoDate(value) { /* 원본 3435~3447 을 그대로 */ }
```

  옮기기 전에 원본 줄을 직접 읽고 그 내용대로 쓴다. 위 코드는 위치를 알려 주는 것이다.

템플릿

- `CalendarWorkspace.vue` 3598~3930줄 (`<section … class="panel household-entry-panel">` 부터 짝이 맞는 `</section>` 까지)을 그대로 잘라 새 파일의 `<template>` 안에 넣는다.
- **템플릿 최상위에는 이 `<section>` 하나만 둔다.** 최상위가 둘 이상이면 컴포넌트의 `$el` 이 요소가 아니게 되어 달력 쪽의 스크롤·포커스(`resolveElementRef`, 2154~2169)가 깨진다.
- 바꾸는 곳은 아래 7가지뿐이다.

| # | 기준 줄 | 전 | 후 |
|---|---|---|---|
| 1 | 3598 | `<section ref="quickEntryPanelRef" class="panel household-entry-panel">` | `<section class="panel household-entry-panel">` |
| 2 | 3599 | `:ref="setQuickEntryContentElement"` | `:ref="contentRef"` |
| 3 | 3605, 3609, 3613 | `isReceiptOcrPanelEnabled` | `receiptOcrEnabled` |
| 4 | 3605 | `@click="openReceiptOcrModal"` | `@click="emit('open-receipt-ocr')"` |
| 5 | 3748, 3758, 3767 | `@click="setEntryDateToToday"`, `@click="shiftEntryDate(-1)"`, `@click="shiftEntryDate(1)"` | `@click="emit('entry-date-today')"`, `@click="emit('shift-entry-date', -1)"`, `@click="emit('shift-entry-date', 1)"` |
| 6 | 3916 | `isShareAfterSaveEnabled` | `shareAfterSaveEnabled` |
| 7 | 아래 | — | `data-entry-field` 속성 6개와 슬롯 2개 추가 |

7번 상세

- 입력 요소에 속성만 붙인다: 원화 금액 (`id="quick-entry-won-amount"`, 3671 부근) `data-entry-field="amount"`, 외화 금액 (`id="quick-entry-foreign-amount"`, 3714 부근) `"foreign-amount"`, 날짜 (3762) `"date"`, 시간 (`aria-label="시간"`, 3792 부근) `"time"`, 제목 (`aria-label="거래 제목"`, 3816 부근) `"title"`, 메모 (3901) `"memo"`.
- 3906줄 `<div class="entry-editor__actions">` 의 **첫 자식**으로 `<slot name="actions-status" />`, **마지막 자식**으로 (되돌리기 버튼 뒤, 닫는 `</div>` 앞) `<slot name="actions-extra" />` 를 넣는다.
- 3606줄 "정기결제로 등록" 버튼은 **글자 하나 바꾸지 않는다** (단위 테스트가 이 마크업을 정규식으로 찾는다).
- `<style>` 블록은 만들지 않는다. `CalendarWorkspace.vue` 의 `<style scoped>` (5015~5070)는 영수증 창 클래스(`.receipt-ocr-review-entry*`)만 다룬다. 입력 패널의 모양은 전부 전역 CSS 에서 온다. 그래서 옮겨도 모양 규칙이 빠지지 않는다 (문서 작성 시 읽어서 확인).

2-3. `CalendarWorkspace.vue` — 입력 패널 자리에 새 컴포넌트를 놓는다

- `import LedgerEntryEditor from './LedgerEntryEditor.vue'` 추가.
- 3597줄 `<template v-if="panel.id === 'quick-entry'">` 와 3932줄 `</template>` 는 남기고, 그 사이를 아래로 바꾼다.

```html
<LedgerEntryEditor
  ref="quickEntryPanelRef"
  :content-ref="setQuickEntryContentElement"
  :entry-form="entryForm"
  :entry-date-limit="entryDateLimit"
  :is-editing-entry="isEditingEntry"
  :is-submitting="isSubmitting"
  :active-submit="activeSubmit"
  :can-undo-last-entry-action="canUndoLastEntryAction"
  :undo-entry-action-label="undoEntryActionLabel"
  :available-groups="availableGroups"
  :available-details="availableDetails"
  :payment-methods="paymentMethods"
  :entry-suggestions="entrySuggestions"
  :amount-input="amountInput"
  :amount-preview="amountPreview"
  :is-time-enabled="isTimeEnabled"
  :quick-amount-buttons="quickAmountButtons"
  :foreign-currency-options="foreignCurrencyOptions"
  :foreign-exchange-state="foreignExchangeState"
  :receipt-ocr="receiptOcr"
  :receipt-ocr-enabled="isReceiptOcrPanelEnabled"
  :share-after-save-enabled="isShareAfterSaveEnabled"
  :format-amount-shortcut="formatAmountShortcut"
  :format-currency="formatCurrency"
  :format-short-date="formatShortDate"
  :format-time="formatTime"
  @update:amount-input="emit('update:amountInput', $event)"
  @update:time-enabled="emit('update:timeEnabled', $event)"
  @fill-amount="emit('fill-amount', $event)"
  @add-amount="emit('add-amount', $event)"
  @open-receipt-ocr="emit('open-receipt-ocr')"
  @submit-entry="emit('submit-entry')"
  @submit-entry-share="emit('submit-entry-share')"
  @register-recurring="emit('register-recurring', $event)"
  @undo-entry-action="emit('undo-entry-action')"
  @apply-title-suggestion="emit('apply-title-suggestion', $event)"
  @shift-entry-date="shiftEntryDate"
  @entry-date-today="setEntryDateToToday"
/>
```

- 옮긴 뒤 `CalendarWorkspace.vue` 에서 지우는 것: 543~545 `openReceiptOcrModal` (쓸 곳이 없어진다), 33줄 `LedgerPaymentOptions` import (다른 사용처가 없는지 검색해 확인한 뒤).
- **남기는 것** (지우지 않는다): `hidden` (344), `selectedDate`, `isShareAfterSaveEnabled`, `isReceiptOcrPanelEnabled`, `quickEntryPanelRef`, `quickEntryContentRef`, `setQuickEntryContentElement`, `updateQuickEntryRequiredRows`, `receiptReviewItems`, `receiptBatchProgress`, `entryDateMin`, `entryDateMax`, `clampEntryDate`, `shiftEntryDate`, `setEntryDateToToday`, `focusEntryEditorControl`, `scrollToEntryEditor`, `getLocalIsoDate`, `parseIsoDate`, `formatIsoDate`, `resolveElementRef`, 그리고 `defineProps` 의 모든 속성과 `defineEmits` 의 모든 이벤트.
- 옮긴 식별자가 `CalendarWorkspace.vue` 에 남아 있지 않은지 확인한다. 아래 명령의 결과가 **0줄**이어야 한다.

```bash
cd frontend
grep -n "blockQuickEntry\|preexistingDraftHidden\|requestRecurringLedgerRegistration\|entryTimeText\|formatEntryTimeValue\|commitEntryTimeText\|handleEntryTimeTextInput\|timePresetListId\|timeValueOptions\|formattedAmountInput\|isForeignCurrencyMode\|foreignKrwPreview\|handleForeignAmountInput\|receiptPendingCount\|receiptTotalSuggestionCount\|openReceiptOcrModal\|LedgerPaymentOptions" src/components/CalendarWorkspace.vue
```

2-4. `frontend/tests/unit/householdPrivacyRegression.test.js`

- 7줄 아래에 한 줄 추가: `const entryEditorSource = await readFile(new URL('../../src/components/LedgerEntryEditor.vue', import.meta.url), 'utf8')`
- 16줄의 `calendarSource.match(` 를 `entryEditorSource.match(` 로 바꾼다.
- 이 파일에서 `calendarSource` 를 더 쓰는 곳이 없으면 7줄 선언을 지운다. 있으면 둔다.
- 정규식과 검증 내용은 바꾸지 않는다.

2-5. 추출 확인 (여기까지는 화면과 동작이 전과 같아야 한다)

```bash
cd frontend
npm run test:unit            # ledgerEntryLayout.test.js 밖에서 fail 0
npm run build                # 종료 코드 0
DUMP_TAG=after E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 \
  npm run test:e2e:smoke -- e2e/tmp-entry-panel-dump.spec.js --reporter=list --workers=2 --output=test-results/p2
diff test-results/p2-dump/before-chromium-desktop.html test-results/p2-dump/after-chromium-desktop.html
diff test-results/p2-dump/before-chromium-mobile.html test-results/p2-dump/after-chromium-mobile.html
rm e2e/tmp-entry-panel-dump.spec.js && rm -r test-results/p2-dump
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/calendar-quick-entry-layout.spec.js e2e/quick-entry-responsive.spec.js e2e/calendar-amount-privacy-t03.spec.js \
  e2e/mobile-usability.spec.js e2e/receipt-analysis.spec.js e2e/calendar-layout-alignment.spec.js \
  e2e/calendar-cross-device.spec.js e2e/ledger-split-payments.spec.js e2e/calendar-first-account-defaults.spec.js \
  e2e/record-sharing.spec.js e2e/calendar-palette-footprint.spec.js e2e/calendar-wysiwyg.spec.js \
  --reporter=list --workers=2 --output=test-results/p2
cd .. && powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-pwa-mobile-baseline.ps1
```

- 두 `diff` 가 아무것도 출력하지 않아야 한다 (입력 패널 DOM 이 같다). 다르면 무엇이 달라졌는지 보고 옮긴 곳을 고친다.
- 스펙 결과가 2-0 의 기준선과 같아야 한다.

2-6. 달력 화면의 따로 보기 (`separateEntryLayout`)

`CalendarWorkspace.vue`

| # | 위치 (기준 줄. 함수·문자열로 다시 찾는다) | 변경 |
|---|---|---|
| 1 | `defineProps` (145~288) | `separateEntryLayout: { type: Boolean, default: false }` 추가 |
| 2 | `defineEmits` (289~343) | `'open-simple-entry'` 추가 |
| 3 | `isQuickEntryPanelEnabled` 선언(387) 아래 | `const isEntryPanelShown = computed(() => isQuickEntryPanelEnabled.value && !props.separateEntryLayout)` |
| 4 | `visibleCalendarPanels` 필터 (1265) | `isQuickEntryPanelEnabled.value` → `isEntryPanelShown.value` |
| 5 | 휴대폰 빠른 작업 (3493) | `v-if="isQuickEntryPanelEnabled"` → `v-if="isEntryPanelShown"`. 바로 뒤에 `<button v-else-if="separateEntryLayout" type="button" class="button button--primary" data-open-simple-entry @click="emit('open-simple-entry')">간단 입력</button>` |
| 6 | 상단 설정 버튼 묶음 (3483~3491, "개인화 설정" 버튼 앞) | `<button v-if="separateEntryLayout && !isMobileLayoutMode" type="button" class="button button--secondary" data-open-simple-entry @click="emit('open-simple-entry')">간단 입력</button>` |
| 7 | "입력 팔레트 추가" 버튼 (3499) | `v-if="!isQuickEntryPanelEnabled"` → `v-if="!isQuickEntryPanelEnabled && !separateEntryLayout"` |
| 8 | `<HouseholdPersonalizationDialog …>` (3457~3469) | `:separate-entry-layout="separateEntryLayout"` 추가 |

- **고치지 않는 곳**: 2178줄 `quickEntryPanelEnabled: isQuickEntryPanelEnabled.value` 와 2235줄 `isQuickEntryPanelEnabled.value = …` (규칙 6). 배치 배열을 만들거나 저장하는 코드 전부 (규칙 5).
- `isMobileLayoutMode` 는 이미 있는 ref 다 (413줄). 휴대폰에서는 5번 버튼만, PC 에서는 6번 버튼만 보인다.

`HouseholdPersonalizationDialog.vue`

- `defineProps` 에 `separateEntryLayout: Boolean` 추가.
- `section === 'input'` 구역의 마지막 `<p class="personalization-description">…</p>` **뒤**에 문단 하나를 더한다.

```html
<p class="personalization-description" data-entry-layout-note>{{ separateEntryLayout
  ? "지금은 '따로 보기'입니다. 달력 가계부에는 입력 폼이 나오지 않고, 거래 입력은 '간단 입력' 메뉴에서 합니다. '빠른 거래 입력 표시'는 '함께 보기'로 돌아가면 적용됩니다."
  : "달력과 입력을 따로 보려면 화면 위쪽 '입력 화면 구성'에서 '따로 보기'를 고르세요." }}</p>
```

- 스위치, 버튼, 다른 구역은 건드리지 않는다.

2-7. 마지막 확인 (물결 1 에서는 `separateEntryLayout` 이 항상 `false` 다. 함께 보기가 그대로인지만 본다)

```bash
cd frontend
npm run test:unit && npm run build
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/calendar-shared-controls.spec.js e2e/calendar-personalization.spec.js e2e/calendar-toolbar-layout.spec.js \
  e2e/calendar-ledger-presentation.spec.js e2e/mobile-usability.spec.js e2e/calendar-layout-alignment.spec.js \
  e2e/calendar-cross-device.spec.js e2e/calendar-quick-entry-layout.spec.js \
  --reporter=list --workers=2 --output=test-results/p2
git ls-files --eol -- src/components/CalendarWorkspace.vue src/components/HouseholdPersonalizationDialog.vue tests/unit/householdPrivacyRegression.test.js
```

완료 기준

- 단위 테스트가 `ledgerEntryLayout.test.js` 밖에서 `fail 0`, 빌드 성공.
- 2-5 의 두 `diff` 가 비었다. 2-5, 2-7 의 스펙 결과가 기준선과 같다 (새로 깨진 것 없음).
- 임시 스펙과 `test-results/p2-dump` 가 지워졌다. 자기가 띄운 5181 서버를 껐다.
- 고친 세 파일의 줄 끝이 `w/lf` 그대로다. 새 파일에 BOM 이 없다.
- 기준선 표와 결과 표를 조정자에게 넘겼다.

### 5.5 패키지 3 — 간단 입력 화면과 CSS (물결 1)

파일: `frontend/src/components/LedgerSimpleEntryWorkspace.vue`, `frontend/src/styles/ledgerSimpleEntry.css` (모두 새 파일). `main.js` 는 고치지 않는다 (CSS import 는 패키지 5 가 넣는다).

이 패키지는 `LedgerEntryEditor.vue` 와 `ledgerEntryLayout.js` 가 **아직 없어도** 만든다. §5.1.1, §5.1.2 의 약속만 보고 쓴다.

3-1. `LedgerSimpleEntryWorkspace.vue`

스크립트

- `defineOptions({ inheritAttrs: false })`.
- import: `computed`, `nextTick`, `onMounted`, `ref`, `useId`, `watch` (vue), `fetchLayoutSetting` (`../lib/api`), `useAmountPrivacy` (`../lib/amountPrivacy.js`), `ledgerEntryCapabilities` (`../lib/ledgerEntryCapabilities`), `clampIsoDate`, `resolveEntryKeyAction`, `shiftIsoDate` (`../lib/ledgerEntryLayout.js`), `AmountPrivacySlot` (`./AmountPrivacySlot.vue`), `LedgerEntryEditor` (`./LedgerEntryEditor.vue`).
- 속성, 이벤트, `defineExpose` 는 §5.1.4 그대로.
- **주의:** `defineProps`/`defineEmits` 에 선언한 이름은 `$attrs` 에서 빠진다. 그래서 선언한 것 중 폼도 필요한 것은 아래 템플릿처럼 다시 넘긴다.
- 표시 설정 읽기 (`onMounted`): `fetchLayoutSetting('household-calendar-view')` → `payload` 가 배열이 아닌 객체면 `receiptOcrEnabled = payload.receiptOcrPanelEnabled !== false`, `shareAfterSaveEnabled = payload.shareAfterSaveEnabled === true`. 실패하면 처음 값(`true`, `false`) 그대로. `try/catch` 로 조용히 넘어간다. 콘솔에 찍지 않는다.
- 오늘 날짜: 현지 날짜를 `YYYY-MM-DD` 로 만드는 작은 함수를 이 파일에 둔다 (`new Date()` 의 `getFullYear()`, `getMonth() + 1`, `getDate()` 를 두 자리로 채운다).
- 날짜 이동: `props.entryForm.entryDate = shiftIsoDate(props.entryForm.entryDate, offset, { min, max, fallback: 오늘 })`. "오늘" 은 `clampIsoDate(오늘, { min, max })`. `min`/`max` 는 `props.entryDateLimit` 에서. `entryForm` 은 부모의 `reactive` 객체라 직접 바꾼다 (폼 컴포넌트도 `v-model` 로 그렇게 한다). **달력 기준일을 바꾸는 이벤트를 내지 않는다.**
- 키 처리 (`handleKeydown`, 루트 요소의 `@keydown`):
  - `event.target.closest('.household-entry-panel')` 이 없으면 아무것도 하지 않는다.
  - `field` = `event.target.closest('[data-entry-field]')?.dataset.entryField`. `control` = 대상이 `SELECT` 면 `'select'`, `type === 'date'` 면 `'date'`.
  - `resolveEntryKeyAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, isComposing: event.isComposing, keyCode: event.keyCode, field, control, editing: props.isEditingEntry, submitting: props.isSubmitting })`.
  - 결과가 `'focus-title'` → `[data-entry-field="title"]` 에 포커스 + `select()`. `'submit'` → `emit('submit-entry')`. `'cancel-edit'` → `emit('cancel-edit')`. 결과가 있으면 `event.preventDefault()`.
- 처음 뜰 때: `ready` 가 참이 되는 시점에 PC 배치면 금액 칸에 포커스한다 (`onMounted` 와 `watch(() => props.ready, …)` 에서 `nextTick` 뒤).
- 목록 줄의 버튼:

| 줄의 조건 | 금액 숨김 아님 | 금액 숨김 중 |
|---|---|---|
| 일반 거래, `ledgerEntryCapabilities(row.entry).editMode === 'FULL'` | "수정", "삭제", (되돌릴 줄이면) 되돌리기 | 버튼 없음 |
| 분할 묶음 (`row.splitCount > 1`) | "수정", "달력에서 보기" | "달력에서 보기" |
| 전체 수정이 안 되는 거래 (`editMode !== 'FULL'`) | "달력에서 보기" | "달력에서 보기" |

  - 되돌릴 줄: `String(row.id) === String(undoableEntryId)`. 버튼 글자는 `undoEntryActionLabel`.
  - "삭제" 는 `ledgerEntryCapabilities(row.entry).canDelete` 가 참일 때만.
- 금액 숨김: `const { hidden } = useAmountPrivacy()` 를 템플릿에서 직접 쓴다 (§3.10).

템플릿

```html
<div ref="rootRef" class="workspace-stack ledger-simple-entry" data-simple-entry @keydown="handleKeydown">
  <header class="ledger-simple-entry__header">
    <div class="ledger-simple-entry__intro">
      <h2>간단 입력</h2>
      <p>달력 없이 거래만 빠르게 입력합니다.</p>
      <p class="ledger-simple-entry__keys">Enter: 금액 → 제목 → 저장 · Ctrl+Enter: 어디서든 저장 · Esc: 수정 그만두기</p>
    </div>
    <div class="ledger-simple-entry__header-tools">
      <AmountPrivacySlot page />
      <button type="button" class="button button--secondary" data-simple-entry-open-calendar @click="emit('open-calendar')">달력에서 보기</button>
    </div>
  </header>

  <p v-if="!ready && isLoading" class="ledger-simple-entry__placeholder" role="status">입력 화면을 준비하고 있습니다.</p>
  <p v-else-if="!ready" class="ledger-simple-entry__placeholder" role="alert">가계부 기본 정보를 불러오지 못했습니다. 화면을 새로 고쳐 주세요.</p>

  <div v-else class="ledger-simple-entry__layout">
    <div class="ledger-simple-entry__form">
      <LedgerEntryEditor
        v-bind="$attrs"
        :entry-form="entryForm"
        :entry-date-limit="entryDateLimit"
        :is-editing-entry="isEditingEntry"
        :is-submitting="isSubmitting"
        :undo-entry-action-label="undoEntryActionLabel"
        :format-currency="formatCurrency"
        :format-short-date="formatShortDate"
        :receipt-ocr-enabled="receiptOcrEnabled"
        :share-after-save-enabled="shareAfterSaveEnabled"
        @submit-entry="emit('submit-entry')"
        @undo-entry-action="emit('undo-entry-action')"
        @shift-entry-date="shiftEntryDate"
        @entry-date-today="setEntryDateToToday"
      >
        <template #actions-status>
          <p class="ledger-simple-entry__status" :class="{ 'ledger-simple-entry__status--error': Boolean(errorMessage) }" aria-live="polite" data-simple-entry-status>{{ errorMessage || feedback }}</p>
        </template>
        <template #actions-extra>
          <button v-if="isEditingEntry" type="button" class="button button--ghost" :disabled="isSubmitting" data-simple-entry-cancel-edit @click="emit('cancel-edit')">수정 그만두기</button>
        </template>
      </LedgerEntryEditor>
    </div>

    <section class="panel ledger-simple-entry__recent" :aria-labelledby="recentTitleId">
      <div class="panel__header">
        <h2 :id="recentTitleId">방금 입력한 내역</h2>
        <span class="panel__badge">{{ recentRows.length }}건</span>
      </div>
      <p v-if="!recentRows.length" class="ledger-simple-entry__empty">아직 이 화면에서 입력한 내역이 없습니다. 저장하면 여기에 바로 나타납니다.</p>
      <ul v-else class="ledger-simple-entry__list" data-simple-entry-recent>
        <li v-for="row in recentRows" :key="row.id" class="ledger-simple-entry__row"
            :data-recent-entry-id="row.id" :data-just-saved="String(row.id) === String(lastSavedEntryId) ? 'true' : null">
          <div class="ledger-simple-entry__row-main">
            <span>{{ formatShortDate(row.entry.entryDate) }}</span>
            <span>{{ row.entry.entryType === 'INCOME' ? '수입' : '지출' }}</span>
            <strong>{{ hidden ? '거래' : row.entry.title }}</strong>
            <span v-if="row.splitCount > 1" class="ledger-simple-entry__split">분할 {{ row.splitCount }}건</span>
          </div>
          <div class="ledger-simple-entry__row-meta">…분류(대분류·소분류) · 결제수단(지출만)…</div>
          <strong class="ledger-simple-entry__row-amount">{{ hidden ? '•••' : formatCurrency(row.amount) }}</strong>
          <div class="ledger-simple-entry__row-actions">
            <!-- 위 표의 조건대로. 각 버튼에 data-recent-action="edit|delete|undo|view" -->
          </div>
        </li>
      </ul>
      <p v-if="hidden && recentRows.length" class="ledger-simple-entry__hint">금액 숨김 중에는 내역을 수정하거나 삭제할 수 없습니다.</p>
      <p class="ledger-simple-entry__hint">이 화면을 연 뒤 저장한 내역이 최근 순으로 최대 10건 보입니다. 전체 내역은 달력 가계부나 검색에서 확인하세요.</p>
    </section>
  </div>
</div>
```

- 분류와 결제수단은 `row.entry.categoryGroupName`, `row.entry.categoryDetailName`, `row.entry.paymentMethodName` 에서 읽는다. 없는 값은 건너뛴다 (`·` 만 남기지 않는다).
- 목록 버튼의 글자는 "수정", "삭제", "달력에서 보기", `undoEntryActionLabel`. 모두 `type="button"`, 클래스 `button button--ghost` (되돌리기는 `button--secondary`).
- 버튼의 `aria-label`: 금액 숨김이 아닐 때 `'<제목>' 수정`, `'<제목>' 삭제` 형식. 금액 숨김 중에는 `aria-label` 을 붙이지 않는다 (제목이 새지 않게).
- 금액 색: 지출은 `--ledger-expense`, 수입은 `--ledger-income` (줄에 `data-entry-type` 을 붙여 CSS 로). 색만으로 구분하지 않도록 "지출"/"수입" 글자를 같이 둔다.
- 템플릿 최상위는 이 `<div>` 하나다.

3-2. `ledgerSimpleEntry.css`

- §3.4 (PC 배치), §3.5 (휴대폰 배치), §3.11 (펫 숨김), §3.13 (접두 선택자, 꼭 넣어야 하는 조정 표)을 따른다. 클래스 이름은 §5.1.6.
- `.household-top-settings` 규칙도 이 파일에 넣는다 (§3.13 표의 마지막 줄).
- 이 물결에서는 화면을 볼 수 없다 (연결이 물결 2 다). 규칙을 다 쓰되, 실제 모양 맞추기는 물결 3 에서 패키지 6 이 한다.
- `style.css`, `quickEntry.css` 등 기존 CSS 는 고치지 않는다.

혼자 확인

```bash
cd frontend
# §5.2 (라) 를 src/components/LedgerSimpleEntryWorkspace.vue 로   → "SFC OK …"
# §5.2 (마)                                                       → "CSS OK …"
grep -c "data-simple-entry-status\|data-simple-entry-cancel-edit\|data-simple-entry-open-calendar\|data-simple-entry-recent\|data-recent-entry-id\|data-just-saved\|data-recent-action" src/components/LedgerSimpleEntryWorkspace.vue   # 7 이상
grep -n "#[0-9a-fA-F]\{3,8\}\b" src/styles/ledgerSimpleEntry.css    # 0줄 (16진수 색 금지)
head -c 3 src/components/LedgerSimpleEntryWorkspace.vue | xxd -p    # efbbbf 가 아니어야 한다 (새 파일 2개 모두)
```

완료 기준: 위가 통과한다. 빌드, 단위 테스트, Playwright 는 돌리지 않는다 (이 파일들은 아직 어디서도 불러오지 않아 빌드에 들어가지 않는다).

### 5.6 패키지 4 — e2e 스펙 작성 (물결 1)

파일: `frontend/e2e/ledger-simple-entry.spec.js` (새 파일). **기존 fixture 와 다른 스펙은 고치지 않는다.**

- 이 물결에서는 스펙을 **쓰기만** 한다. 화면이 아직 없어서 돌릴 수 없다. 통과시키는 일은 물결 3 의 패키지 6 이 한다.
- 선택자는 §5.1.7, 문구는 §3.9, 경우는 §6.2 를 그대로 쓴다. 약속에 없는 선택자가 필요하면 만들지 말고 조정자에게 알린다.
- `import { expect, test } from '@playwright/test'` 와 `import { mockPersonalization } from './fixtures/calendarPersonalization.js'` 만 import 한다. 다른 스펙 파일을 import 하지 않는다.
- 구성 값과 저장 API 는 스펙 안에서 흉내 낸다. `mockPersonalization` 을 부른 **뒤에** `page.route` 를 등록한다. Playwright 는 나중에 등록한 route 를 먼저 처리하므로 fixture 의 `**/api/**` 보다 우선한다.

```js
async function openLedger(page, { mode = null, failLayoutSave = false, menuStore = null } = {}) {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  const entries = []
  const layout = { payload: mode ? { mode } : null, writes: [], failSave: failLayoutSave }
  const state = await mockPersonalization(page, { entries, menuStore })
  await page.route('**/api/account/preferences/layout-settings/household-entry-layout', async route => {
    const request = route.request()
    if (request.method() === 'PUT') {
      if (layout.failSave) return route.fulfill({ status: 500, json: { message: '저장 실패' } })
      layout.payload = request.postDataJSON().payload
      layout.writes.push(layout.payload)
    }
    await route.fulfill({ json: { scope: 'household-entry-layout', version: 1, payload: layout.payload } })
  })
  let nextId = 9000
  const decorate = entry => ({ categoryGroupName: '식비', categoryDetailName: '외식', paymentMethodName: '검증용 카드', ...entry })
  await page.route('**/api/entries', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const created = decorate({ id: ++nextId, ...route.request().postDataJSON() })
    entries.push(created)
    await route.fulfill({ json: created })
  })
  await page.route(/\/api\/entries\/\d+(\?.*)?$/, async route => {
    const id = Number(new URL(route.request().url()).pathname.split('/').pop())
    const index = entries.findIndex(entry => entry.id === id)
    if (route.request().method() === 'PUT' && index >= 0) {
      entries[index] = decorate({ ...entries[index], ...route.request().postDataJSON(), id })
      return route.fulfill({ json: entries[index] })
    }
    if (route.request().method() === 'DELETE' && index >= 0) {
      entries.splice(index, 1)
      return route.fulfill({ json: {} })
    }
    return route.fallback()
  })
  if (mode) {
    // fixture 가 처음 연 화면은 구성 값을 못 읽은 상태다. 다시 읽게 한다.
    await page.reload()
    await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
    await page.locator('.household-aggregate-card').first().waitFor()
  }
  return { state, entries, layout }
}
```

- `entries` 배열을 fixture 와 **같은 참조**로 쓴다. 그래야 저장 뒤 다시 읽는 `GET /api/entries` 에 새 거래가 들어 있다 (§2.7 의 "범위 안인데 응답에 없으면 삭제" 규칙이 줄을 지우지 않는다).
- `layout.failSave` 는 테스트 중간에 바꿔도 된다 (실패 → 성공 순서 확인).
- "삭제" 는 `window.confirm` 을 띄운다. 누르기 전에 `page.once('dialog', dialog => dialog.accept())` 를 건다.
- 프로젝트를 가리는 경우는 `test.skip(testInfo.project.name !== 'chromium-desktop', '…')` 형식으로 건너뛴다.
- 각 테스트 끝에서 `expect(state.errors).toEqual([])` (페이지 오류 0건).
- 데이터는 "점심", "커피", 12000, 4500 같은 가짜 값만 쓴다. 실제 이름, 주소, 계좌를 넣지 않는다.
- 스크린샷 비교(`toHaveScreenshot`)는 쓰지 않는다. 위치와 크기는 `boundingBox()` 로 잰다.

혼자 확인

```bash
cd frontend
npm run test:e2e:smoke -- e2e/ledger-simple-entry.spec.js --list --reporter=list    # 테스트 목록이 두 프로젝트로 나온다. 오류 없음
head -c 3 e2e/ledger-simple-entry.spec.js | xxd -p                                  # efbbbf 가 아니어야 한다
```

완료 기준: `--list` 가 오류 없이 §6.2 의 경우를 모두 보여 준다. 스펙을 실제로 돌리지 않는다.

### 5.7 물결 1 마감 점검 (조정자, 또는 조정자가 지정한 한 명)

네 패키지가 모두 "완료" 를 알린 뒤, 물결 2 를 시작하기 전에 한다. 파일을 고치지 않는다. 어긋난 곳은 그 파일의 물결 1 주인에게 돌려보낸다.

```bash
cd frontend
npm run test:unit                      # fail 0 (471 + 새 테스트)
npm run build                          # 종료 코드 0 (새 파일 대부분은 아직 빌드에 안 들어간다)
# §5.2 (라) 를 새 SFC 3개로: LedgerEntryEditor.vue LedgerEntryLayoutSwitch.vue LedgerSimpleEntryWorkspace.vue
# 약속 대조 (모두 1 이상이어야 한다)
grep -c "export function resolveEntryKeyAction\|export function reconcileSessionEntries\|export function createSessionEntryRow\|export const SIMPLE_ENTRY_TAB" src/lib/ledgerEntryLayout.js
grep -c 'name="actions-status"\|name="actions-extra"\|data-entry-field=' src/components/LedgerEntryEditor.vue
grep -c "shift-entry-date\|entry-date-today\|receiptOcrEnabled\|shareAfterSaveEnabled\|contentRef" src/components/LedgerEntryEditor.vue
grep -c "data-entry-layout-trigger" src/components/LedgerEntryLayoutSwitch.vue
grep -c "separateEntryLayout\|open-simple-entry\|data-open-simple-entry" src/components/CalendarWorkspace.vue
grep -c "data-entry-layout-note" src/components/HouseholdPersonalizationDialog.vue
grep -c "focusEntryForm\|afterSave\|focusReceiptTrigger" src/components/LedgerSimpleEntryWorkspace.vue
git status --short -- . | grep -v '^??'      # M 은 패키지 2 의 세 파일뿐이어야 한다
```

- 패키지 2 의 기준선 표와 결과 표를 받아 둔다.
- 여기서 어긋남이 나오면 물결 2 를 시작하지 않는다.

### 5.8 패키지 5 — 연결 (물결 2, 한 명)

파일: `frontend/src/components/HouseholdWorkspace.vue`, `frontend/src/components/HouseholdMenuSettings.vue`, `frontend/src/main.js`. 물결 1 의 결과가 모두 있어야 시작한다 (§5.7 통과 뒤). 이 물결에서는 다른 구현자가 코드를 고치지 않는다. 포트 5181.

물결 1 의 파일에서 약속과 다른 곳이나 버그를 찾으면 먼저 조정자에게 알린다 (파일, 줄, 증상). 이 물결에는 다른 구현자가 없으므로, 조정자가 허락하면 패키지 5 가 그 파일을 고친다. 허락 없이 고치지 않는다.

5-1. `frontend/src/main.js`

- 스타일 import 목록의 `import './styles/recordSharingDesign.css'` **다음 줄**에 `import './styles/ledgerSimpleEntry.css'` 를 넣는다. 다른 줄은 건드리지 않는다. `git diff -- frontend/src/main.js` 가 한 줄 추가뿐이어야 한다.

5-2. `frontend/src/components/HouseholdMenuSettings.vue`

- 속성 추가: `const props = defineProps({ separateEntryLayout: { type: Boolean, default: false } })`. vue import 에 `computed` 를 더한다.
- 7~14줄의 `groups` 를 `computed` 로 바꾼다. `separateEntryLayout` 이 참일 때만 `['calendar', '달력 가계부']` 뒤에 `['simple-entry', '간단 입력']` 이 들어간다. 거짓이면 목록이 **지금과 같다.**
- 15줄 `known` 도 `computed` 로 바꾸고, `showAll()` 은 `known.value.has(key)` 를 쓴다. 템플릿의 `v-for="group in groups"` 는 그대로 동작한다.
- 저장 payload 모양(`{ hidden: [...] }`)과 "모르는 키를 보존한다" 는 `normalize` 의 동작을 바꾸지 않는다. 그래서 함께 보기에서 저장해도 `simple-entry` 숨김 여부가 지워지지 않는다.

5-3. `frontend/src/components/HouseholdWorkspace.vue` — 스크립트

(1) import (기존 import 묶음 끝, 111줄 부근)

```js
import LedgerSimpleEntryWorkspace from './LedgerSimpleEntryWorkspace.vue'
import LedgerEntryLayoutSwitch from './LedgerEntryLayoutSwitch.vue'
import {
  DEFAULT_LEDGER_ENTRY_LAYOUT, SIMPLE_ENTRY_TAB, createSessionEntryRow, isSeparateLedgerEntryLayout,
  normalizeLedgerEntryLayout, readCachedLedgerEntryLayout, reconcileSessionEntries, removeSessionEntry,
  replaceSessionEntry, resolveHouseholdTabForLayout, upsertSessionEntry,
} from '../lib/ledgerEntryLayout.js'
```

두 컴포넌트는 작다. `defineAsyncComponent` 로 감싸지 않는다 (탭을 누르자마자 폼이 떠야 한다).

(2) 상태 — `calendarWorkspaceRef` 선언(606줄) 아래

```js
const entryLayout = ref(readCachedLedgerEntryLayout(props.currentUser?.id) ?? DEFAULT_LEDGER_ENTRY_LAYOUT)
const isSeparateEntryLayout = computed(() => isSeparateLedgerEntryLayout(entryLayout.value))
const simpleEntryWorkspaceRef = ref(null)
const recentSessionEntries = ref([])
const lastSavedSessionEntryId = ref(null)
let receiptReturnTab = ''
```

(3) `householdDirectTabKeys` (252~263): `'calendar'` 다음에 `SIMPLE_ENTRY_TAB` 추가.

(4) `setHouseholdTab` 마지막 줄 (950)

```js
householdTab.value = resolveHouseholdTabForLayout(householdDirectTabKeys.includes(nextTab) ? nextTab : 'dashboard', entryLayout.value)
```

(5) 공통 도우미 — `ensureCalendarWorkspaceMounted` (608~612) 아래

```js
async function revealEntryForm() {
  if (isSeparateEntryLayout.value) {
    householdTab.value = SIMPLE_ENTRY_TAB
    await nextTick()
    simpleEntryWorkspaceRef.value?.focusEntryForm?.()
    return
  }
  await ensureCalendarWorkspaceMounted()
  calendarWorkspaceRef.value?.scrollToEntryEditor?.()
}

// 따로 보기에서 달력 탭을 떠나기 전에 저장하지 않은 개인화 초안을 확인한다. 그 밖에는 항상 참.
function canLeaveCalendarForEntryForm() {
  if (!isSeparateEntryLayout.value || householdTab.value !== 'calendar') return true
  return isPreferenceNavigationAllowed()
}

function rememberSessionEntry(saved) {
  const row = createSessionEntryRow(saved)
  if (!row) return
  recentSessionEntries.value = upsertSessionEntry(recentSessionEntries.value, row)
  lastSavedSessionEntryId.value = row.id
}
```

함께 보기에서 `revealEntryForm()` 은 지금 코드 두 줄과 똑같은 일을 한다. 그래서 아래 치환은 함께 보기의 동작을 바꾸지 않는다.

(6) 폼으로 보내는 곳 (§2.5)

| 함수 (기준 줄) | 변경 |
|---|---|
| `handleSheetEdit` (3303~3329) | 첫 줄 `if (hidden.value) return` 다음에 `if (!canLeaveCalendarForEntryForm()) return` 추가. 3305줄을 `if (!entry?.splitGroupId) { fillEntryForm(entry); if (isSeparateEntryLayout.value) await revealEntryForm(); return }` 로. 3326~3327 두 줄을 `await revealEntryForm()` 한 줄로 |
| `fillEntryFormAndScroll` (3331~3335) | 3333~3334 두 줄을 `await revealEntryForm()` 한 줄로 |
| `startTravelLedgerEntry` (3360~3392) | 3368 을 `householdTab.value = isSeparateEntryLayout.value ? SIMPLE_ENTRY_TAB : 'calendar'` 로. 3390~3391 두 줄을 `await revealEntryForm()` 한 줄로 |
| `viewTravelLedgerEntryDate` (3417~3423) | **변경 없음** |
| `editTravelLedgerEntry` (3427~3438) | 함수 맨 위에 아래 블록 추가. 나머지는 그대로 |
| `moveEntryFromSearch` (5361~5372) | 함수 맨 위에 같은 블록 추가. 나머지는 그대로 |
| `applyReceiptOcrSuggestion` (4925~4994) | 4991~4992 두 줄을 `await revealEntryForm()` 한 줄로 |
| `undoLastEntryAction` (5328~5359) | 5351~5352 두 줄을 `await revealEntryForm()` 한 줄로 |

```js
// editTravelLedgerEntry, moveEntryFromSearch 맨 위에 추가
if (isSeparateEntryLayout.value && !hidden.value && ledgerEntryCapabilities(entry).editMode === 'FULL') {
  calendarAnchorDate.value = entry.entryDate
  await fillEntryFormAndScroll(entry)
  return
}
```

- 치환하는 "두 줄" 은 모두 `await ensureCalendarWorkspaceMounted()` 와 `calendarWorkspaceRef.value?.scrollToEntryEditor?.()` 다. 줄 번호가 밀렸으면 이 두 줄을 문자열로 찾는다. 파일 안에 이 쌍은 5곳이다.
- `handleSheetEdit` 의 함께 보기 일반 거래 경로에는 `revealEntryForm()` 을 부르지 않는다 (지금도 부르지 않는다. 스크롤은 달력 쪽이 한다).

(7) 방금 입력한 내역 (§2.7)

| 함수 | 변경 |
|---|---|
| `submitEntry` (5234~5326) | `let savedSplit = false` 다음 줄에 `let sessionSavedParts = null`. 분할 수정·분할 등록 두 갈래의 `savedEntry = savedParts[0]` 다음 줄에 각각 `sessionSavedParts = savedParts`. `saveLastUsedEntryDefaultsFromEntry(entryForm)` **앞 줄**에 `rememberSessionEntry(sessionSavedParts ?? savedEntry)`. `resetEntryForm({ entryDate: submittedSnapshot.entryDate })` **다음 줄**에 `if (householdTab.value === SIMPLE_ENTRY_TAB) nextTick(() => simpleEntryWorkspaceRef.value?.afterSave?.())` |
| `submitEntry` 의 수정 갈래 | `rollbackEntry` 를 찾는 `??` 사슬 끝에 `?? recentSessionEntries.value.find((row) => String(row.id) === String(editingEntryId.value))?.entry` 를 하나 더한다. 목록에서 수정한 거래가 이번 달 밖이어도 "수정 취소" 가 되게 한다 |
| `undoLastEntryAction` | 수정 되돌리기 갈래: `const restored = await updateEntry(action.entryId, action.rollbackPayload)` 로 받고, 다음 줄에 `const restoredRow = createSessionEntryRow(restored); if (restoredRow) recentSessionEntries.value = replaceSessionEntry(recentSessionEntries.value, restoredRow)`. 등록 되돌리기 갈래: `deleteEntry(…)` 다음 줄에 `recentSessionEntries.value = removeSessionEntry(recentSessionEntries.value, action.entryId)` |
| `removeEntry` (5474~) | `await deleteEntry(entry.id)` 다음 줄에 `recentSessionEntries.value = removeSessionEntry(recentSessionEntries.value, entry.id)` |
| `approveReceiptOcrSuggestion` (4890~4924) | `const createdEntry = await createEntry(payload)` 다음 줄에 `rememberSessionEntry(createdEntry)` |
| `loadCalendarData` (2469~2487) | `monthEntries.value = entryItems` 다음 줄에 `recentSessionEntries.value = reconcileSessionEntries(recentSessionEntries.value, { entries: entryItems, from: range.from, to: range.to })` |

이 함수들의 그 밖의 줄 (검증, payload 만들기, API 호출 순서, 알림 문구, `refreshLedgerViews()` 위치)은 바꾸지 않는다.

(8) 새 처리 함수 — `undoLastEntryAction` 아래 등 한곳에 모아 둔다

```js
function applyEntryLayout({ mode, saved = false } = {}) {
  const wasSeparate = isSeparateEntryLayout.value
  entryLayout.value = normalizeLedgerEntryLayout(mode)
  if (!isSeparateEntryLayout.value && householdTab.value === SIMPLE_ENTRY_TAB) {
    householdTab.value = 'calendar'
    if (saved) revealEntryForm()
  } else if (saved && isSeparateEntryLayout.value && !wasSeparate && householdTab.value === 'calendar' && isEditingEntry.value) {
    revealEntryForm()
  }
  if (saved) {
    setFeedback(isSeparateEntryLayout.value
      ? "입력 화면을 '따로 보기'로 바꿨습니다. 거래 입력은 '간단 입력' 메뉴에서 합니다."
      : "입력 화면을 '함께 보기'로 바꿨습니다.")
  }
}

async function openSimpleEntryFromCalendar() {
  if (!isSeparateEntryLayout.value || !canLeaveCalendarForEntryForm()) return
  await revealEntryForm()
}

async function openCalendarFromSimpleEntry() {
  const date = entryForm.entryDate || calendarAnchorDate.value
  if (date) calendarAnchorDate.value = date
  householdTab.value = 'calendar'
  await ensureCalendarWorkspaceMounted()
  if (date) calendarWorkspaceRef.value?.setSelectedDate?.(date)
}

async function editEntryFromSimpleList(row) {
  const entry = row?.entry
  if (!entry?.id || hidden.value) return
  if (ledgerEntryCapabilities(entry).editMode !== 'FULL') {
    await viewTravelLedgerEntryDate(entry)
    setFeedback(MANAGE_ONLY_NOTICE)
    return
  }
  if (row.splitCount > 1) {
    await handleSheetEdit({ ...entry, splitGroupId: row.splitGroupId })
    return
  }
  await fillEntryFormAndScroll(entry)
}

function cancelEntryEdit() {
  if (!editingEntryId.value) return
  resetEntryForm({ entryDate: entryForm.entryDate })
  setFeedback('수정을 그만두었습니다. 새 거래를 입력할 수 있습니다.')
  nextTick(() => simpleEntryWorkspaceRef.value?.afterSave?.())
}

function openReceiptOcrFromSimpleEntry() {
  receiptReturnTab = SIMPLE_ENTRY_TAB
  householdTab.value = 'calendar'
  openReceiptOcrModal()
}

watch(() => receiptOcr.isOpen, async (open) => {
  if (open || !receiptReturnTab) return
  const tab = receiptReturnTab
  receiptReturnTab = ''
  if (!isSeparateEntryLayout.value || householdTab.value !== 'calendar') return
  householdTab.value = tab
  await nextTick()
  simpleEntryWorkspaceRef.value?.focusReceiptTrigger?.()
})

watch(householdTab, (tab) => { if (tab !== 'calendar') receiptReturnTab = '' })
```

- `MANAGE_ONLY_NOTICE` (3425줄), `viewTravelLedgerEntryDate`, `isEditingEntry` (1060줄), `isPreferenceNavigationAllowed` (5줄에서 import), `nextTick` (2줄에서 import)는 이미 있는 것이다. 이름을 바꾸거나 다시 만들지 않는다.
- "입력칸 적용" 때는 `applyReceiptOcrSuggestion` 이 먼저 간단 입력 탭으로 옮긴다. 그래서 위 감시자는 탭이 이미 바뀐 것을 보고 아무것도 하지 않는다 (포커스는 금액 칸에 남는다).
- 새 `watch` 두 개는 `receiptOcr` (620줄)와 `householdTab` (489줄) 선언보다 **뒤**에 둔다.

5-4. `HouseholdWorkspace.vue` — 템플릿

| # | 위치 (기준 줄) | 변경 |
|---|---|---|
| 1 | 5900, 5903 알림 띠 | 조건에 `&& householdTab !== 'simple-entry'` 를 더한다 (`v-if="feedback && householdTab !== 'simple-entry'"`, `v-if="errorMessage && householdTab !== 'simple-entry'"`) |
| 2 | 5928 "달력 가계부" 버튼 다음 줄 | `<button v-if="isSeparateEntryLayout && isHouseholdMenuVisible('simple-entry')" class="button" :class="{ 'button--primary': householdTab === 'simple-entry' }" @click="setHouseholdTab('simple-entry')">간단 입력</button>` — 속성 모양은 바로 위 "달력 가계부" 버튼의 것을 따라 쓴다 |
| 3 | 5981 `<HouseholdMenuSettings … />` | 아래처럼 감싼다 |
| 4 | 6006~6100 `<CalendarWorkspace …>` | `:separate-entry-layout="isSeparateEntryLayout"`, `@open-simple-entry="openSimpleEntryFromCalendar"` 추가 |
| 5 | `<CalendarWorkspace … />` 가 닫힌 바로 다음, `<HouseholdTravelLedgerWorkspace` (6102) 앞 | 아래 `<LedgerSimpleEntryWorkspace>` 블록 |

```html
<!-- 3 -->
<div class="household-top-settings">
  <HouseholdMenuSettings :separate-entry-layout="isSeparateEntryLayout" @change="hiddenHouseholdMenus = $event" />
  <LedgerEntryLayoutSwitch :user-id="props.currentUser?.id ?? null" @change="applyEntryLayout" />
</div>
```

```html
<!-- 5 -->
<LedgerSimpleEntryWorkspace
  ref="simpleEntryWorkspaceRef"
  v-else-if="householdTab === 'simple-entry'"
  :ready="calendarReady"
  :is-loading="isLoading"
  :feedback="feedback"
  :error-message="errorMessage"
  :recent-rows="recentSessionEntries"
  :last-saved-entry-id="lastSavedSessionEntryId"
  :undoable-entry-id="undoableEntryAction?.entryId ?? null"
  :entry-form="entryForm"
  :entry-date-limit="entryTravelPlanDateLimit"
  :is-editing-entry="isEditingEntry"
  :is-submitting="isSubmitting"
  :active-submit="activeSubmit"
  :available-groups="availableGroups"
  :available-details="availableDetails"
  :payment-methods="paymentMethods"
  :entry-suggestions="entrySuggestions"
  :amount-input="amountInput"
  :amount-preview="amountPreview"
  :is-time-enabled="isEntryTimeEnabled"
  :quick-amount-buttons="quickAmountButtons"
  :foreign-currency-options="foreignCurrencyOptions"
  :foreign-exchange-state="foreignExchangeState"
  :receipt-ocr="receiptOcr"
  :format-amount-shortcut="formatAmountShortcut"
  :format-currency="formatCurrency"
  :format-short-date="formatShortDate"
  :format-time="formatTime"
  :can-undo-last-entry-action="canUndoLastEntryAction"
  :undo-entry-action-label="undoEntryActionLabel"
  @update:amount-input="handleAmountInput"
  @update:time-enabled="updateTimeEnabled"
  @fill-amount="fillAmount"
  @add-amount="addAmount"
  @open-receipt-ocr="openReceiptOcrFromSimpleEntry"
  @submit-entry="submitEntry()"
  @submit-entry-share="submitEntry(true)"
  @register-recurring="openRecurringLedgerFromEntry"
  @undo-entry-action="undoLastEntryAction"
  @apply-title-suggestion="applyEntryTitleSuggestion"
  @edit-recent-entry="editEntryFromSimpleList"
  @delete-recent-entry="removeEntry"
  @view-recent-entry="viewTravelLedgerEntryDate"
  @cancel-edit="cancelEntryEdit"
  @open-calendar="openCalendarFromSimpleEntry"
/>
```

- 속성과 이벤트에 묶는 값은 `<CalendarWorkspace>` 에 이미 묶여 있는 것과 같다 (6006~6100 사이의 같은 이름). 값을 새로 만들지 않는다. `<CalendarWorkspace>` 의 묶음과 한 줄씩 대조한다.
- 이 블록은 `v-if … v-else-if` 사슬 안에 있어야 한다. 사슬 끝의 `<ManagementWorkspace v-else>` (6217) 보다 앞이다.
- `@submit-entry="submitEntry()"` 는 괄호를 붙인다 (이벤트 인자가 `shareAfterSave` 로 들어가지 않게).

5-5. 확인

```bash
cd frontend
npm run test:unit            # fail 0
npm run build                # 종료 코드 0
# §5.2 (가) 로 5181 서버를 띄운 뒤
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/household-menu-settings.spec.js e2e/household-reference-design.spec.js e2e/household-design.spec.js \
  e2e/calendar-quick-entry-layout.spec.js e2e/receipt-analysis.spec.js e2e/mobile-usability.spec.js \
  e2e/ledger-split-payments.spec.js e2e/calendar-layout-alignment.spec.js e2e/calendar-cross-device.spec.js \
  --reporter=list --workers=2 --output=test-results/p5
# 새 스펙은 한 번 돌려 결과만 적는다 (통과시키는 일은 패키지 6)
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/ledger-simple-entry.spec.js --reporter=list --workers=2 --output=test-results/p5
git ls-files --eol -- src/components/HouseholdWorkspace.vue src/components/HouseholdMenuSettings.vue src/main.js
grep -c -U -P '\r\r' src/components/HouseholdWorkspace.vue     # 0
```

완료 기준

- 단위 테스트 `fail 0`, 빌드 성공. 기존 스펙 9개의 결과가 패키지 2 의 기준선과 같다.
- `HouseholdWorkspace.vue` 의 줄 끝이 `w/crlf`, 나머지 두 파일이 `w/lf` 그대로다.
- 손으로 한 번 확인: 함께 보기에서 달력 가계부가 전과 같다. "입력 화면 구성" 으로 따로 보기로 바꾸면 입력 패널이 사라지고 "간단 입력" 탭이 생긴다. 간단 입력에서 저장이 되고 목록에 줄이 생긴다.
- 새 스펙의 실패 목록을 조정자에게 넘겼다 (패키지 6 이 받는다). 자기가 띄운 서버를 껐다.
- 이 패키지가 끝나기 전에는 물결 3 을 시작하지 않는다.

### 5.9 물결 2 마감 점검 (조정자)

- 패키지 5 의 결과 표를 기준선과 비교한다. 기존 스펙이 새로 깨졌으면 패키지 5 에게 돌려보낸다.
- 물결 3 의 세 패키지에게 줄 것: 기준선 표, 패키지 5 가 적은 새 스펙의 실패 목록, 각자의 포트 (5181, 5182, 5183).
- 물결 3 을 시작할 때 개발 서버는 한 명씩 차례로 띄우게 한다 (앞 사람의 서버가 "ready in" 을 찍은 뒤). 세 서버가 의존성 캐시(`node_modules/.vite`)를 같이 쓴다.

### 5.10 물결 3 — 패키지 6·7·8 (세 명이 동시에)

세 패키지 모두: 자기 포트의 서버를 직접 띄우고 (§5.2 (가)), 자기 목록의 스펙만 돌리고 (§5.2 (나)), 실패의 원인이 **자기 파일**에 있으면 고치고, **남의 파일**에 있으면 고치지 않고 조정자에게 알린다. 실패는 한 번 다시 돌려 본 뒤 판단한다 (§5.2 마지막 줄).

패키지 6 — 새 화면 검증 (포트 5181)

- 주인인 파일: `e2e/ledger-simple-entry.spec.js`, `src/styles/ledgerSimpleEntry.css`, `src/components/LedgerSimpleEntryWorkspace.vue`, `src/components/LedgerEntryLayoutSwitch.vue`, `src/lib/ledgerEntryLayout.js`, `tests/unit/ledgerEntryLayout.test.js`.
- 할 일
  1. 새 스펙을 두 프로젝트에서 통과시킨다. 스펙이 틀렸으면 스펙을, 화면이 틀렸으면 화면을 고친다. 판단 기준은 §3 과 §5.1 이다. 스펙을 화면에 맞춰 느슨하게 만들지 않는다.
  2. 간단 입력의 모양을 §3.4, §3.5 에 맞춘다. 고치는 곳은 `ledgerSimpleEntry.css` 다. PC(1440×900), 휴대폰(390×844), 두 테마에서 스크린샷을 찍어 눈으로 본다 (`page.screenshot({ path: 'test-results/p6/…png' })`. 커밋하지 않는다).
  3. 폼 안쪽(`LedgerEntryEditor.vue`)이나 연결(`HouseholdWorkspace.vue`)을 고쳐야 풀리는 문제는 패키지 7·8 의 것이다. 조정자에게 알린다.

```bash
cd frontend
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/ledger-simple-entry.spec.js --reporter=list --workers=2 --output=test-results/p6
node --test tests/unit/ledgerEntryLayout.test.js
```

- 완료 기준: 새 스펙이 두 프로젝트에서 통과한다 (프로젝트를 가린 경우는 건너뜀으로 나온다). §6.4 의 손 확인 중 "간단 입력" 항목을 확인했다. 단위 테스트 `fail 0`.

패키지 7 — 달력 회귀 (포트 5182)

- 주인인 파일: `src/components/CalendarWorkspace.vue`, `src/components/LedgerEntryEditor.vue`, `src/components/HouseholdPersonalizationDialog.vue`, `tests/unit/householdPrivacyRegression.test.js`.
- 할 일: §6.3 표에서 묶음이 "달력" 인 스펙을 두 프로젝트로 돌려 기준선과 비교한다. 새로 깨진 것만 고친다.

```bash
cd frontend
E2E_BASE_URL=http://127.0.0.1:5182 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/calendar-quick-entry-layout.spec.js e2e/quick-entry-responsive.spec.js e2e/calendar-amount-privacy-t03.spec.js \
  e2e/receipt-analysis.spec.js e2e/calendar-layout-alignment.spec.js e2e/calendar-cross-device.spec.js \
  e2e/calendar-shared-controls.spec.js e2e/calendar-personalization.spec.js e2e/calendar-wysiwyg.spec.js \
  e2e/calendar-toolbar-layout.spec.js e2e/calendar-ledger-presentation.spec.js e2e/calendar-first-account-defaults.spec.js \
  e2e/calendar-palette-footprint.spec.js e2e/transaction-sheet-date-navigation.spec.js e2e/calendar-pet-movement.spec.js \
  --reporter=list --workers=2 --output=test-results/p7
cd .. && powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-pwa-mobile-baseline.ps1
```

- 완료 기준: 위 스펙의 결과가 기준선과 같다. 계약 스크립트 통과.

패키지 8 — 가계부 회귀 (포트 5183)

- 주인인 파일: `src/components/HouseholdWorkspace.vue`, `src/components/HouseholdMenuSettings.vue`, `src/main.js`.
- 할 일: §6.3 표에서 묶음이 "가계부" 인 스펙을 두 프로젝트로 돌려 기준선과 비교한다. 새로 깨진 것만 고친다.

```bash
cd frontend
E2E_BASE_URL=http://127.0.0.1:5183 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/household-menu-settings.spec.js e2e/household-reference-design.spec.js e2e/household-design.spec.js \
  e2e/household-theme-audit.spec.js e2e/mobile-usability.spec.js e2e/ledger-split-payments.spec.js \
  e2e/ledger-transaction-manage-flow.spec.js e2e/ledger-manage-sheet.spec.js e2e/record-sharing.spec.js \
  e2e/amount-privacy-modal-control.spec.js \
  --reporter=list --workers=2 --output=test-results/p8
npm run test:unit
cd .. && powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-household-budget-goals-contract.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-accessibility-mobile-checklist.ps1
```

- 완료 기준: 위 스펙의 결과가 기준선과 같다. 단위 테스트 `fail 0`. 계약 스크립트 2개 통과.

세 패키지 모두 끝나면 자기 서버를 끄고, `test-results/p6`, `p7`, `p8` 폴더는 자기 것만 지운다.

### 5.11 물결 4 — 마감 (한 명)

물결 3 의 세 패키지가 모두 끝난 뒤. 다른 구현자가 파일을 고치지 않는 상태에서 한다. 포트 5181.

1. `frontend/` 에서 `npm run test:unit` (`fail 0`), `npm run build` (종료 코드 0).
2. 새 스펙과, 물결 3 에서 누군가 고친 파일에 걸리는 스펙을 한 번 더 돌린다 (물결 3 에서는 서로의 수정이 테스트 도중에 끼어들 수 있었다).
3. 계약 스크립트 3개.
4. 새 파일 7개의 BOM 확인, 고친 파일 6개의 줄 끝 확인 (§5.2).
5. §6.4 의 손 확인 목록.
6. 공개 저장소 확인: 새 파일과 `git diff` 에 실제 이름, 이메일, 주소, 키가 없는지 본다.
7. `git status --short` 에서 이번 작업의 파일이 13개인지 본다 (새 파일 7개, 고친 파일 6개. §5.0 표). 임시 스펙, 스크린샷, `test-results/p*` 가 남아 있지 않은지 본다.

완료 기준: 새로 깨진 것이 없다. 손 확인 목록에 모두 표시했다.

---

## 6. 테스트

### 6.1 단위 테스트

새 파일 `frontend/tests/unit/ledgerEntryLayout.test.js` (패키지 1). `node:test` + `node:assert/strict`.

| 대상 | 경우 |
|---|---|
| 상수 | `LEDGER_ENTRY_LAYOUT_SCOPE` 가 `/^[a-z0-9][a-z0-9-]{0,79}$/` 에 맞는다 (서버 규칙). `DEFAULT_LEDGER_ENTRY_LAYOUT` 가 `'combined'` 다 (기본값을 바꾸면 이 한 줄도 같이 바꾼다고 주석을 단다). `SIMPLE_ENTRY_TAB === 'simple-entry'` |
| `normalizeLedgerEntryLayout` | `'separate'`, `'combined'`, `{ mode: 'separate' }` 는 그 값. `undefined`, `null`, `[]`, `{}`, `{ mode: 'x' }`, `'SEPARATE'`, `42` 는 `DEFAULT_LEDGER_ENTRY_LAYOUT` |
| `ledgerEntryLayoutPayload` | `('separate')` → `{ mode: 'separate' }`. 이상한 값 → 기본값이 담긴 객체 |
| `resolveHouseholdTabForLayout` | `('simple-entry', 'combined')` → `'calendar'`. `('simple-entry', 'separate')` → `'simple-entry'`. `('dashboard', 'combined')` → `'dashboard'` |
| 캐시 | 넣지 않은 id → `null`. 넣은 뒤 읽으면 그 값. `2` 로 넣고 `'2'` 로 읽어도 같다. `userId` 가 `null` 이면 넣지도 읽지도 않고 오류도 없다 |
| `createSessionEntryRow` | 단일 거래 → `splitCount 0`, `amount` 숫자. 2건 배열 (1000.5, 2000.25) → `amount 3000.75`, `splitCount 2`, `id` 는 첫째, `splitGroupId` 는 첫째의 `splitPaymentGroupId`. 1건 배열 → 단일 거래와 같다. `null`, `{}`, `[]` → `null` |
| `upsertSessionEntry` | 새 줄이 맨 앞. 같은 id 는 한 줄만 남고 맨 앞으로 온다. 11번째를 넣으면 10건. `row` 가 `null` 이면 내용이 같다. 입력 배열을 바꾸지 않는다 |
| `replaceSessionEntry` | 같은 id 줄의 **자리가 그대로**다. 없는 id 면 내용이 같다 |
| `removeSessionEntry` | 숫자 id 와 글자 id 모두 지운다. 없는 id 면 내용이 같다 |
| `reconcileSessionEntries` | 응답에 있는 줄은 `entry` 와 `amount` 가 새 값. 분할 줄은 `amount`, `splitCount` 가 그대로. 응답에 없고 날짜가 범위 안 → 지운다. 응답에 없고 날짜가 범위 밖 → 남긴다. `from`/`to` 가 없으면 남긴다. `entries` 가 배열이 아니면 내용이 같다 |
| `clampIsoDate` | 범위 안은 그대로, 아래로 벗어나면 `min`, 위로 벗어나면 `max`. 빈 `min`/`max` 는 무시. 형식이 아닌 글자는 그대로 |
| `shiftIsoDate` | `2026-01-31` +1 → `2026-02-01`. `2026-01-01` -1 → `2025-12-31`. `2028-02-28` +1 → `2028-02-29`. `max` 를 넘으면 `max`. 빈 입력 + `fallback` → `fallback` 기준 |
| `resolveEntryKeyAction` | §5.1.1 표의 줄마다 하나씩. 추가로: `isComposing: true` 인 Enter → `null`. `keyCode: 229` → `null`. `field: 'date'`, `'time'` 의 Enter → `null`. `field` 없는 Ctrl+Enter → `'submit'`. Cmd(`metaKey`)+Enter → `'submit'`. 저장 중 Ctrl+Enter → `null`. 수정 중이 아닌 Esc → `null`. 수정 중 `control: 'select'` 의 Esc → `null`. 수정 중 제목 칸의 Esc → `'cancel-edit'` |

고치는 파일 `frontend/tests/unit/householdPrivacyRegression.test.js` (패키지 2): 읽는 소스만 `LedgerEntryEditor.vue` 로 바꾼다. 기존 경우가 모두 통과해야 한다.

실행: `cd frontend && npm run test:unit`. 기대: `fail 0`, 통과 수 = 471 + 새 테스트 수.

백엔드 테스트는 없다 (백엔드를 바꾸지 않는다).

### 6.2 e2e — 새 스펙 `frontend/e2e/ledger-simple-entry.spec.js`

패키지 4 가 쓰고, 패키지 6 이 통과시킨다. 도우미와 규칙은 §5.6, 선택자는 §5.1.7.

| # | 테스트 | 프로젝트 | 확인하는 것 |
|---|---|---|---|
| 1 | 기본은 함께 보기 | 둘 다 | `openLedger(page)`. `[data-calendar-panel-id="quick-entry"] .household-entry-panel` 이 보인다. `.household-primary-tabs` 에 "간단 입력" 버튼이 0개. `[data-open-simple-entry]` 0개. "입력 화면 구성" 버튼이 보인다. `layout.writes` 가 비어 있다. "메뉴 표시 설정" 창에 "간단 입력" 체크박스가 0개 |
| 2 | 따로 보기로 바꾸고 되돌리기 | 둘 다 | 창을 열면 "함께 보기" 가 선택되어 있다. "따로 보기" 선택 → "저장" → 창이 닫힌다. `layout.writes` 가 `[{ mode: 'separate' }]`. 달력 가계부에 `[data-calendar-panel-id="quick-entry"]` 0개. "간단 입력" 탭이 보인다. 보이는 `[data-open-simple-entry]` 가 정확히 1개. 전환 알림 문구가 보인다. 포커스가 "입력 화면 구성" 버튼에 있다. 다시 "함께 보기" 로 저장 → 입력 패널이 돌아오고 탭이 사라진다. `layout.writes` 의 둘째가 `{ mode: 'combined' }` |
| 3 | 저장 실패와 닫기 | 둘 다 | `layout.failSave = true` 로 "따로 보기" 저장 → `role=alert` 에 저장 실패 문구, 창이 열린 채, 입력 패널이 그대로 보인다. Esc → 창이 닫히고 포커스가 여는 버튼에. `layout.failSave = false` 뒤 다시 저장하면 된다. 값을 바꾸지 않고 "저장" 하면 `layout.writes` 가 늘지 않는다 |
| 4 | 키보드만으로 연달아 입력 | PC 만 | `openLedger(page, { mode: 'separate' })`. "간단 입력" 탭을 누른다 (**마우스는 여기까지**). `[data-entry-field="amount"]` 에 포커스가 있다. `12000` → Enter → `[data-entry-field="title"]` 에 포커스 → `점심` → Enter. `[data-simple-entry-status]` 에 "가계부 내역을 등록했습니다.". `entries` 가 1건 (`title: '점심'`, `amount: 12000`). 금액 칸이 비고 다시 포커스. `4500` → Enter → `커피` → Enter → 2건. 목록 줄이 2개이고 **첫 줄이 "커피"**, `data-just-saved="true"` 는 첫 줄에만. 셋째는 제목 뒤 `Control+Enter` 로 저장 → 3건. 이 탭에 `.household-calendar-workspace` 와 `.household-aggregate-card` 가 0개 |
| 5 | 한글 조합 중 Enter 는 저장하지 않는다 | PC 만 | 금액과 제목을 채운 뒤 제목 칸에 `dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })`. `entries` 수가 그대로다. 이어서 진짜 Enter → 1건 늘어난다 |
| 6 | 목록에서 수정, 수정 그만두기, 수정 취소 | 둘 다 | 한 건 저장 (칸을 채우고 "거래 등록" 을 누른다). 그 줄의 `[data-recent-action="edit"]` → "거래 수정 중" 이 보이고 제목 칸에 값이 있고 주 버튼이 "거래 수정". `[data-simple-entry-cancel-edit]` → 제목 칸이 비고 주 버튼이 "거래 등록", 상태 줄에 그만둔 문구. (PC 만: 다시 "수정" 뒤 제목 칸에서 Esc 로도 같은 결과.) 다시 "수정" → 제목을 바꿔 "거래 수정" → 줄의 제목이 바뀌고 상태 줄에 "가계부 내역을 수정했습니다.". 그 줄의 `[data-recent-action="undo"]` 글자가 "수정 취소" → 누르면 줄의 제목이 원래대로. 줄의 순서와 개수는 그대로 |
| 7 | 목록에서 등록 취소와 삭제 | 둘 다 | 한 건 저장 → 그 줄의 `[data-recent-action="undo"]` 글자가 "등록 취소" → 누르면 줄이 사라지고 폼에 입력값이 돌아온다 (제목 칸에 값). 다시 저장 → `page.once('dialog', d => d.accept())` 뒤 `[data-recent-action="delete"]` → 줄이 사라지고 `entries` 가 줄어든다. 목록이 비면 빈 문구가 보인다 |
| 8 | 새로고침해도 구성이 남는다 | 둘 다 | 화면에서 "따로 보기" 로 저장 → `page.reload()` → "달력 가계부" 탭 → 입력 패널 0개, "간단 입력" 탭이 보인다. 간단 입력을 열면 목록이 비어 있다 (목록은 새로고침하면 비워진다) |
| 9 | 휴대폰 화면 | 휴대폰만 | 아래 "휴대폰 확인 항목" |
| 10 | 메뉴 표시 설정 | 둘 다 | `menuStore = { payload: null }` 과 `mode: 'separate'`. "메뉴 표시 설정" 창에 "간단 입력" 체크박스가 있고 켜져 있다. 끄고 저장 → "간단 입력" 탭 0개, `menuStore.payload.hidden` 에 `'simple-entry'`. 달력 화면의 `[data-open-simple-entry]` 는 여전히 보이고, 누르면 `.ledger-simple-entry` 가 보인다. "함께 보기" 로 바꾼 뒤 "메뉴 표시 설정" 을 그냥 저장해도 `menuStore.payload.hidden` 에 `'simple-entry'` 가 남아 있다 |
| 11 | 달력에서 수정하면 간단 입력으로 온다 | 둘 다 | `entries` 에 2026-10-22 거래를 하나 넣어 두고 `mode: 'separate'`. `e2e/ledger-transaction-manage-flow.spec.js` 135~142, 209~212줄과 같은 순서: "달력 조회" 영역의 "거래 시트 열기" → "거래 시트" 창의 그 줄 "관리" → "거래 관리" 창의 "거래 내용 수정". 기대: 거래 시트가 닫히고 `.ledger-simple-entry` 가 보이고 "거래 수정 중" 과 제목 칸의 값이 보인다. 거래 관리 창이 필요로 하는 조회의 흉내는 그 스펙의 `setup` (43~127줄)을 읽고 같은 모양으로 **이 스펙 안에** 쓴다 (import 하지 않는다) |
| 12 | 영수증 창 다녀오기 | 둘 다 | `mode: 'separate'`. 간단 입력에서 "영수증·거래내역 인식" → `getByRole('dialog', { name: '이미지 분석 및 검수', exact: true })` 가 보인다 → 그 안의 "닫기" → `.ledger-simple-entry` 가 다시 보이고 포커스가 "영수증·거래내역 인식" 버튼에 있다. 달력 가계부 탭에는 "영수증·거래내역 인식" 버튼이 0개 |
| 13 | 금액 숨김 | 둘 다 | `mode: 'separate'`, 한 건 저장. 금액 숨김을 켠다 (`e2e/calendar-amount-privacy-t03.spec.js` 22~31줄의 `setPrivacy` 와 같은 조작을 이 스펙 안에 쓴다). 줄의 제목 자리가 "거래", 금액 자리가 "•••". 줄에 `edit`/`delete`/`undo` 버튼 0개. 숨김 안내 문구가 보인다. 줄의 `outerHTML` 에 원래 제목 글자가 없다. 새 거래는 저장된다. 숨김을 끄면 제목과 금액, 버튼이 돌아온다 |
| 14 | 따로 보기의 달력 화면은 그대로 쓸 수 있다 | PC 만 | `mode: 'separate'`. 달력, 집계 위젯, 거래 시트 열기 버튼이 보인다. "대시보드 편집" 을 켜면 "입력 팔레트 추가" 버튼이 0개. "개인화 설정 → 거래 입력" 에 `[data-entry-layout-note]` 가 "지금은 '따로 보기'입니다" 로 시작한다. `state.writes` 가 비어 있다 (구성 전환이 개인화 저장을 일으키지 않는다) |

휴대폰 확인 항목 (9번. `chromium-mobile`, 390×844)

- 준비: `page.addInitScript` 로 펫 설정을 고정한다 (`e2e/calendar-pet-movement.spec.js` 4, 14~21줄과 같은 키와 값). `mode: 'separate'`.
- 달력 가계부: `nav.household-mobile-calendar-actions` 안에 `[data-open-simple-entry]` 가 보이고 "빠른 거래 입력" 버튼은 0개. `.pet-companion__dock` 이 보인다.
- `[data-open-simple-entry]` 를 누르면 `.ledger-simple-entry` 가 보인다. **자동 포커스가 없다** (`document.activeElement` 가 입력 칸이 아니다).
- 가로 넘침 없음: `document.documentElement.scrollWidth <= document.documentElement.clientWidth`.
- 한 열: 시간 칸의 `y` 가 날짜 칸의 `y` 보다 크다. "대분류" 선택 칸의 `y` 가 "결제수단" 선택 칸의 `y` 보다 크다. 목록 패널의 `y` 가 폼 패널의 아래 끝보다 크다.
- 누르는 크기: 금액 칸, 제목 칸, 선택 칸 3개, "전날"/"다음날" 버튼, "거래 등록" 버튼의 높이가 44 이상 (오차 0.5). "전날"/"다음날" 은 너비도 44 이상.
- 저장 막대: 폼의 위쪽이 보이게 스크롤한 상태에서 "거래 등록" 이 `toBeInViewport()`. 버튼 가운데 점의 `document.elementFromPoint` 가 그 버튼이거나 그 안이다 (다른 것이 덮지 않는다). 버튼의 아래 끝이 화면 높이 이하.
- 펫: `.pet-companion__dock` 이 `toBeHidden()`. 달력 가계부로 돌아가면 다시 보인다.
- 금액 숨김 버튼: `.amount-privacy-control--docked` 가 1개이고, 그 상자가 "거래 등록" 버튼의 상자와 겹치지 않는다.
- 저장: 금액과 제목을 채우고 "거래 등록" → 상태 줄 문구가 `toBeInViewport()`, 금액 칸에 포커스가 **없다**, 목록에 줄 1개.
- 다른 크기: `page.setViewportSize({ width: 320, height: 640 })` 에서 가로 넘침 없음, "거래 등록" 이 `scrollIntoViewIfNeeded()` 뒤 `toBeInViewport()`. `{ width: 844, height: 390 }` 에서도 같은 두 가지 (이 높이에서는 막대가 붙지 않아도 된다).

모든 테스트의 끝: `expect(state.errors).toEqual([])`.

실행 (패키지 6, 물결 3)

```bash
cd frontend
E2E_BASE_URL=http://127.0.0.1:5181 E2E_START_LOCAL_SERVER=0 npm run test:e2e:smoke -- \
  e2e/ledger-simple-entry.spec.js --reporter=list --workers=2 --output=test-results/p6
```

기대: 두 프로젝트에서 실패 0. 프로젝트를 가린 경우(4, 5, 9, 14)는 다른 쪽에서 건너뜀으로 나온다.

### 6.3 깨지기 쉬운 기존 스펙

패키지 2 가 고치기 전에 이 표 전체의 기준선을 잰다 (§5.4 의 2-0). 물결 3 에서 "묶음" 대로 패키지 7·8 이 다시 돌린다. 이 스펙들은 **고치지 않는 것이 원칙**이다. 함께 보기에서 깨졌다면 구현이 틀린 것이다. 스펙을 고쳐야 한다고 판단되면 멈추고 조정자에게 알린다.

| 스펙 (`frontend/e2e/`) | 묶음 | 왜 깨질 수 있나 |
|---|---|---|
| `calendar-quick-entry-layout.spec.js` | 달력 | 입력 패널의 배치, 전날·다음날, 시간 입력, 저장을 직접 다룬다. 추출의 1차 검증 |
| `quick-entry-responsive.spec.js` | 달력 | 입력 패널의 크기별 모양 |
| `calendar-amount-privacy-t03.spec.js` | 달력 | `#quick-entry-won-amount`, 금액 숨김 중 입력 유지·차단 (`blockQuickEntry` 가 새 컴포넌트로 간다) |
| `receipt-analysis.spec.js` (27개) | 달력 | "영수증·거래내역 인식" 버튼, 입력 패널 옆 진행 상태 줄, "입력칸 적용" 뒤 스크롤 |
| `calendar-layout-alignment.spec.js` | 달력 | **CI 에서 돈다.** 팔레트 정렬과 크기 |
| `calendar-cross-device.spec.js` | 달력 | **CI 에서 돈다.** 기기별 배치 저장 |
| `calendar-shared-controls.spec.js` | 달력 | 57줄의 `hidden-input` 경우가 따로 보기와 같은 경로다. `isEntryPanelShown` 치환이 틀리면 여기서 깨진다 |
| `calendar-personalization.spec.js` | 달력 | 개인화 설정 창 "거래 입력" 구역 (안내 문단이 늘어난다), 빠른 거래 입력 표시 스위치 |
| `calendar-wysiwyg.spec.js`, `calendar-palette-footprint.spec.js` | 달력 | 입력 패널의 "거래 등록" 이 화면 안에 있는지, 팔레트 크기 측정 (`contentRef` 전달이 틀리면 깨진다) |
| `calendar-toolbar-layout.spec.js` | 달력 | 상단 설정 버튼 묶음 (따로 보기에서만 버튼이 늘지만 `v-if` 실수를 잡는다) |
| `calendar-ledger-presentation.spec.js`, `calendar-first-account-defaults.spec.js` | 달력 | 입력 폼의 기본값, "거래 등록" 버튼 |
| `transaction-sheet-date-navigation.spec.js` | 달력 | 선택일과 폼 날짜의 동기화 (날짜 버튼이 이벤트로 바뀐다) |
| `calendar-pet-movement.spec.js` | 달력 | 펫 위치. 새 CSS 의 `:has()` 규칙이 달력 화면에 새면 깨진다 |
| `household-menu-settings.spec.js` | 가계부 | 50~52줄: 모두 끄면 탭 영역의 버튼이 0개. 전환 버튼 위치와 `groups` 를 `computed` 로 바꾼 것을 검증 (문서 작성 시 두 프로젝트 통과 확인) |
| `household-reference-design.spec.js`, `household-design.spec.js`, `household-theme-audit.spec.js` | 가계부 | 상단 패널의 모양과 색. 버튼이 하나 늘고 묶음 `div` 가 생긴다 |
| `mobile-usability.spec.js` | 가계부 | 320~412px 폭에서 가로 넘침과 누르는 크기. 상단 패널의 버튼 줄바꿈. 자체 흉내 서버가 모르는 경로에 `{}` 를 돌려준다 (구성 값 해석이 기본값으로 떨어져야 한다) |
| `ledger-split-payments.spec.js` | 가계부 | 분할 결제 입력·수정 (`LedgerPaymentOptions` 가 새 컴포넌트 안으로 간다. `submitEntry` 에 줄이 늘어난다) |
| `ledger-transaction-manage-flow.spec.js`, `ledger-manage-sheet.spec.js` | 가계부 | 시트 "관리" → "거래 내용 수정" → 폼 채움 (`handleSheetEdit` 를 고친다) |
| `record-sharing.spec.js` | 가계부 | "등록 후 공유" (`shareAfterSaveEnabled` 전달) |
| `amount-privacy-modal-control.spec.js` | 가계부 | 금액 숨김 버튼이 앉는 자리 |

그 밖의 고정점

- 단위 테스트 `householdPrivacyRegression.test.js`: 읽는 소스를 바꾸지 않으면 실패한다 (§5.4 의 2-4).
- `scripts/verify-pwa-mobile-baseline.ps1`: 영수증 식별자가 `CalendarWorkspace.vue` 에 남아 있어야 한다. 영수증 창을 건드리면 실패한다.
- `scripts/verify-household-budget-goals-contract.ps1`: `HouseholdWorkspace.vue` 의 식별자 6개 (§1.5). 지우지 않는다.

### 6.4 손으로 확인하는 것

자동 테스트로 잡기 어려운 것이다. 물결 3 의 패키지 6 과 물결 4 의 마감에서 본다.

함께 보기 (지금과 같아야 한다)

- [ ] 달력 가계부의 입력 패널이 전과 같은 자리, 같은 크기, 같은 모양이다 (PC, 휴대폰).
- [ ] 입력, 저장, 수정, 등록 취소, 영수증 인식, 정기결제로 등록, 외화, 분할 결제가 전과 같다.
- [ ] 상단 패널에 "입력 화면 구성" 버튼이 "메뉴 표시 설정" 옆에 있다. 320px 폭에서 줄이 바뀌어도 넘치지 않는다.

따로 보기

- [ ] 달력 가계부에 입력 패널이 없고 "간단 입력" 버튼이 있다. 대시보드 편집으로 달력을 넓혀 저장할 수 있다. 함께 보기로 돌아가면 입력 패널이 다시 나오고 겹치지 않는다.
- [ ] 간단 입력: 실제 한글 입력기로 제목을 치다가 Enter 를 눌러도 글자가 잘리거나 두 번 저장되지 않는다.
- [ ] 간단 입력: 외화, 할부, 분할 결제, 시간 입력, 제목 제안, 수입 분류가 된다.
- [ ] 간단 입력: 영수증 창에서 "입력칸 적용" 을 누르면 간단 입력으로 돌아와 폼이 채워져 있다. 분석 중에 창을 닫으면 폼 위에 진행 상태가 보인다.
- [ ] 여행 가계부의 "추가"·"수정", 검색의 "수정" 이 간단 입력으로 온다. 취소·환불이 적용 중인 거래는 달력의 거래 시트로 가고 안내가 뜬다.
- [ ] 실제 휴대폰(또는 기기 흉내)에서 화면 키보드가 떠도 입력 칸이 가려지지 않고, 키보드를 내리면 저장 막대가 보인다.
- [ ] 두 테마(기본, `toss`)에서 간단 입력과 전환 창의 글자가 잘 읽힌다.
- [ ] 금액 숨김을 켜면 목록의 제목과 금액이 가려지고, 금액 숨김 버튼이 머리글에 앉는다.
- [ ] 다른 브라우저(또는 시크릿 창)로 같은 계정에 들어가면 따로 보기가 적용되어 있다.

---

## 7. 리스크와 바꾸지 말 것

| # | 리스크 | 왜 | 막는 방법 |
|---|---|---|---|
| 1 | 추출하다가 함께 보기의 입력 패널이 달라진다 | 템플릿 330줄, 스크립트 약 150줄을 옮긴다. 모든 사용자가 쓰는 화면이다 | 옮기기만 한다 (§5.4). 옮기기 전후 DOM 을 `diff` 로 비교한다. 입력 패널 스펙을 기준선과 비교한다. 물결 1 에서 이 파일을 만지는 사람은 한 명이다 |
| 2 | 새 컴포넌트의 최상위가 둘 이상이 된다 | 달력 쪽이 `quickEntryPanelRef` 의 `$el` 로 스크롤·포커스·크기 측정을 한다 | 최상위에 `<section>` 하나만. 주석도 두지 않는다 (§5.1.2) |
| 3 | `$attrs` 로 넘기는 속성이 빠진다 | 간단 입력 화면이 선언한 이름은 `$attrs` 에서 빠진다 | 선언한 것 중 폼도 쓰는 것은 다시 넘긴다 (§5.5 템플릿). 스펙 4·6·7 이 저장·수정·되돌리기를 다 지난다 |
| 4 | 패키지끼리 이름이 어긋난다 | 네 패키지가 서로의 코드를 보지 않고 동시에 만든다 | §5.1 의 약속을 글자 그대로 쓴다. 물결 1 마감 점검의 `grep` 대조 (§5.7) |
| 5 | 동시에 도는 테스트가 서로를 깨뜨린다 | 작업 폴더가 하나다. 개발 서버는 파일이 바뀌면 화면을 새로 읽는다 | 물결 1·2 에서는 Playwright 를 한 패키지만 쓴다. 물결 3 은 포트를 나누고, 실패는 한 번 다시 돌려 본다 (§5.2) |
| 6 | 한글 조합 중 Enter 로 두 번 저장된다 | 조합 확정의 Enter 가 `keydown` 으로도 온다 | `isComposing`, `keyCode 229` 를 먼저 거른다. 단위 테스트와 스펙 5. 실제 입력기로 손 확인 |
| 7 | 금액 숨김 중 제목·금액이 샌다 | 목록, `aria-label`, 삭제 확인 창이 제목을 담는다 | §3.10. 스펙 13 이 `outerHTML` 까지 본다 |
| 8 | 따로 보기에서 저장된 배치가 망가진다 | 서버가 `quick-entry` 를 필수로 본다 | 표시만 숨긴다. 배치 배열과 `quickEntryPanelEnabled` 를 건드리지 않는다 (규칙 5, 6). 이미 있는 "입력 숨김" 경로와 같은 경로다 |
| 9 | 줄 끝이 뒤집힌다 | `HouseholdWorkspace.vue` 는 CRLF, 나머지는 LF | 편집 전후 `git ls-files --eol` 비교 (§5.2) |
| 10 | 간단 입력의 모양이 달력 화면과 다르다 | 입력 패널의 세부 모양 규칙이 `.calendar-dashboard` 아래에만 있다. 이 문서는 밖에서 렌더해 보지 않았다 | 새 CSS 에 같은 느낌의 규칙을 쓴다. 패키지 6 이 스크린샷으로 맞춘다 |
| 11 | 저장 막대가 안 붙거나 입력을 가린다 | `overflow: hidden` 조상, 화면 키보드, 낮은 화면 | §3.13 의 조정 표. 스펙 9. 실제 기기 손 확인 |
| 12 | 구성 값을 읽기 전에 입력 패널이 잠깐 보인다 | 따로 보기 사용자가 가계부를 처음 열 때 기본값으로 먼저 그린다 | 같은 세션에서는 메모리 캐시로 막는다. 첫 진입의 짧은 깜빡임은 받아들인다 (§8) |

바꾸지 말 것 (다시 적는다)

- `submitEntry` 의 검증, payload, API 호출 순서, 알림 문구.
- `calendarViewPreferencePayload()` 와 배치 저장 코드.
- 영수증 분석 창과 그 스크립트.
- `style.css`, `quickEntry.css`, 기존 e2e fixture 와 스펙, `playwright.config.js`.
- 기존 문구 (§3.9 아래 목록). e2e 가 글자로 찾는다.
- 백엔드.

---

## 8. 열린 점

결정이 필요하거나, 이 문서가 확인하지 못한 것만 적는다.

제품 판단이 필요한 것

1. **따로 보기에서 달력 옆 빈자리.** 기본 배치에서는 달력(6칸) 오른쪽 3칸이 빈다. 이 문서는 자동으로 넓히지 않게 했다. 자동으로 넓히려면 배치 계산(`projectDesktopCalendarPanels`)과 저장 규칙을 건드려야 하고, 함께 보기로 돌아올 때 되돌리는 규칙도 필요하다. 지금은 사용자가 "대시보드 편집" 에서 달력을 넓힌다 (전환 창에 안내가 있다). 자동 채움을 원하면 별도 작업으로 한다.
2. **영수증 창은 달력 탭을 거쳐 열린다.** 창이 화면을 덮어 사용자는 거의 알아채지 못하지만, 창 뒤의 배경이 달력이다. 창을 따로 떼면 깔끔하지만 약 1,400줄 이동과 CI 계약 스크립트 수정이 따른다 (§2.2). 이번에는 하지 않았다.
3. **"방금 입력한 내역" 은 새로고침하면 비워진다.** 서버에 "등록한 순서" 조회가 없다 (거래에 등록 시각 필드가 없어 보인다. 엔티티를 읽어 확인했다). 남기려면 백엔드에 필드와 조회를 더해야 한다.
4. **휴대폰(폭 960px 이하)의 간단 입력에서는 펫을 숨긴다.** 한 열 폼에는 펫이 가리지 않을 자리가 없다. 가져오기 화면에 같은 선례가 있다. 펫을 남기고 싶으면 위치 규칙을 따로 정해야 한다.
5. **따로 보기의 달력 화면에서는 영수증 인식을 시작할 수 없다.** 진입은 간단 입력에 있다. 달력 화면에도 버튼을 두려면 위치를 정해야 한다.
6. **저장 속도.** 저장할 때마다 대시보드와 이번 달 거래를 다시 읽은 뒤에야 폼이 비워진다 (기존 동작). 연달아 입력할 때 한 박자 기다린다. 폼을 먼저 비우고 뒤에서 읽게 바꾸면 빨라지지만 `submitEntry` 의 순서와 실패 처리를 바꿔야 한다. 이번 범위 밖이다.
7. **구성 값을 읽기 전의 짧은 깜빡임.** 따로 보기 사용자가 가계부를 처음 열고 바로 달력 가계부에 가면, 구성 값이 오기 전에 입력 패널이 잠깐 보일 수 있다. 막으려면 값이 올 때까지 달력 화면을 늦추거나 (모든 사용자가 느려진다) localStorage 에 값을 같이 둬야 한다 (서버 저장 원칙과 어긋난다). 지금은 받아들였다.

이미 있던 빈틈 (이번에 바꾸지 않는다)

8. 함께 보기에서 "빠른 거래 입력 표시" 를 끄면, 거래 시트의 "수정" 이 보이지 않는 폼을 채운다. 사용자는 아무 일도 없는 것처럼 본다. 따로 보기는 이 문제가 없다 (간단 입력으로 간다). 함께 보기 쪽을 고칠지는 따로 정한다.

작업 분배에서 깔끔하지 않은 경계

9. **패키지 3 과 4 는 물결 1 에서 결과를 눈으로 볼 수 없다.** 화면 연결이 물결 2 다. 패키지 3 의 CSS 와 패키지 4 의 스펙은 약속만 보고 쓰고, 실제 맞추기는 물결 3 의 패키지 6 이 한다. 물결 1 의 "완료" 는 "문법이 맞고 약속대로 썼다" 는 뜻이다.
10. **물결 2 는 한 명이다.** `HouseholdWorkspace.vue` 한 파일에 연결이 몰려 있어 나누지 않았다. 세 명이 동시에 일하는 것은 물결 1 (네 명)과 물결 3 (세 명)이다.
11. **물결 3 에서는 서로의 수정이 테스트 도중에 끼어들 수 있다.** 작업 폴더가 하나라서 막을 수 없다. "한 번 다시 돌린다" 규칙과 물결 4 의 마지막 재확인으로 받는다. 구현자마다 작업 폴더(worktree)를 따로 주면 없어지는 문제지만, 이 문서는 폴더 하나를 전제로 썼다.
12. **패키지 2 의 `npm run test:unit` 에 패키지 1 의 테스트 파일이 같이 돈다.** 명령이 `tests/unit/*.test.js` 전체를 잡는다. 물결 1 동안은 그 파일의 실패를 무시하게 했다 (§5.2).

이 문서가 확인하지 못한 것 (구현자가 확인한다)

13. `LedgerEntryEditor` 를 `.calendar-dashboard` 밖에 놓았을 때의 실제 모양. CSS 규칙을 읽어서 설계했고 렌더해 보지 않았다.
14. `position: sticky` 저장 막대가 실제 휴대폰의 화면 키보드와 함께 어떻게 움직이는지.
15. `body:has(.ledger-simple-entry) .pet-companion__dock` 규칙과 금액 숨김 버튼의 자리 옮김이 이 화면에서 기대대로 되는지 (같은 방식의 선례는 코드에 있다).
16. `npm run build` 와 §6.3 의 e2e 기준선. 문서 작성 시에는 단위 테스트 전체, 계약 스크립트 3개, `household-menu-settings.spec.js` 만 돌렸다.
17. 개발 서버가 떠 있는 동안 **불러오지 않는 새 파일**이 생겨도 화면을 새로 읽지 않는다는 것 (물결 1 의 전제). Vite 의 동작으로 알고 쓴 것이고 이 저장소에서 시험하지 않았다. 패키지 2 는 실패가 나오면 한 번 다시 돌려 본다.
