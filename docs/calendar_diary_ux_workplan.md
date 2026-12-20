# 통합 달력 일기 대화상자 UI/UX 개편 작업 지시서

작성: 2026-12-20 · 기준 커밋 `7561fe08`(Add calendar diary and timed amount privacy) · 대상: Vue 3 프론트(`frontend/`)만. **백엔드·API 변경 없음.**

- 범위: 사용자가 합의한 3단계(1단계 레이아웃, 2단계 연결, 3단계 읽기 모드와 상세 패널 발췌)를 **모두** 구현한다.
- 구현 담당자는 이 문서만 보고 작업한다. 5장의 단계를 순서대로 진행하고, **각 단계가 끝날 때마다 빌드·단위·e2e를 통과시킨 뒤** 다음 단계로 넘어간다.
- 디자인 언어는 `docs/integrated_calendar_ux_workplan.md`(토큰 3.5절, 전역 CSS 규칙 3.10절, 오버레이 3.8절)를 그대로 따른다.

---

## 0. 꼭 지킬 규칙

1. **데이터 안전 동작은 한 글자도 바꾸지 않는다(2.3절 표).** 자동 저장 타이밍(700ms 디바운스, 최대 5초), IME 조합 가드, 로컬 초안 저장과 Web Locks, 409 충돌 흐름, `pagehide`/언마운트 시 keepalive flush, 닫을 때 flush 후 확인. 허용되는 변경은 **(a) `status.value = '…'` 대입을 상태 enum 대입으로 바꾸는 것, (b) `window.confirm(...)` 세 곳을 `await askConfirm(...)`으로 바꾸는 것, (c) `emit('changed')`에 페이로드를 붙이는 것, (d) `addLink()`가 옵션을 인자로 받도록 바꾸는 것**뿐이다. 함수 본문의 조건·순서·타이머 값은 그대로 둔다.
2. **백엔드·API 변경 금지.** `backend/`는 열람만 한다. `frontend/src/lib/api.js`도 수정하지 않는다(필요한 함수 4개가 이미 있다, 2.4절).
3. **수정 금지 파일:** `frontend/src/style.css`(사용자의 미커밋 변경이 생길 수 있는 파일. 작성 시점에는 깨끗하지만 절대 열어서 고치지 않는다), `frontend/src/App.vue`, `frontend/src/lib/api.js`, `frontend/src/lib/integratedCalendarEscape.js`, `frontend/src/lib/mobileModalHistory.js`, `package.json`, `package-lock.json`.
4. **수정 가능 파일:**
   - 수정: `frontend/src/components/integrated-calendar/DiaryDialog.vue`, `BaseDialog.vue`(변형 1개 추가만), `DayPanel.vue`, `frontend/src/components/IntegratedCalendarWorkspace.vue`, `frontend/src/lib/calendarDiary.js`, `frontend/tests/unit/calendarDiary.test.js`, `frontend/e2e/integrated-calendar.spec.js`
   - 생성: `frontend/src/components/integrated-calendar/DiaryEditorMirror.vue`, `DiaryLinkPicker.vue`, `DiaryLinkChips.vue`, `DiaryReadView.vue`
   - `ConfirmDialog.vue`, `InfoTip.vue`, `CalendarIcon.vue`는 **그대로 재사용**한다. 아이콘이 꼭 필요하면 `CalendarIcon.vue`의 `SHAPES`에 정적 도형(`link`, `trash`, `edit`) 추가만 허용한다.
5. **새 npm 의존성 금지.** 하이라이트, 메뉴, 포커스 관리는 직접 구현한다.
6. **기존 순수 함수 의미 유지:** `adjustDiaryLinks`, `diarySegments`, `diaryDraftPrefix`(`src/lib/calendarDiary.js` 3–36행)의 동작과 시그니처를 바꾸지 않는다. 새 함수는 같은 파일에 **추가**만 한다. 기존 단위 테스트 3개는 그대로 통과해야 한다.
7. **전역 CSS 대응은 2.5절 규칙대로 한다.** 특히 textarea·버튼·메뉴 항목·칩의 배경/글자색은 반드시 "ID 부스트" 선택자로 칠한다. 클래스 이름 `.chip`, `.badge`, `.tag`, `.modal*`, `.dialog`, `.button--primary`를 새로 쓰지 않는다(전역 다크 규칙이 덮는다). 일기 대화상자 안의 컨테이너에 `<section>` 태그를 쓰지 않는다(다크에서 배경·테두리 강제).
8. **하드코딩 색 금지.** `--ic-*` 토큰(`IntegratedCalendarWorkspace.vue` 295–346행)만 쓴다. `transparent`는 허용.
9. **e2e 셀렉터를 바꾸면 같은 단계에서 테스트도 고친다.** 6.3절 매핑표의 기존 시나리오는 하나도 빠지면 안 된다.
10. **실제 개인 데이터 금지.** 문서·테스트·스크린샷 예시는 지어낸 제목과 금액만 쓴다(예: "아침 커피 4,500원", "동네 공원 산책"). 스크린샷은 저장소 밖 임시 폴더에 둔다.
11. **커밋은 사용자가 요청할 때만.** 요청 시에도 `main`에서, 이 작업 파일만 `git add <경로>`로 올린다(`git add -A`/`.` 금지). 작업 트리의 다른 미추적 파일(`.codex*`, `artifacts/`, `output/` 등)은 건드리지 않는다.

---

## 1. 결론 요약

- 일기 대화상자는 지금 **32rem 중앙 모달 + 6줄 안내문 + 3단계 연결(텍스트 선택 → 아래 드롭다운 → 버튼) + 본문 전체를 다시 그리는 '연결 미리보기'** 구조다. 쓰기 공간이 좁고, 저장 상태가 모호하며, 연결된 범위가 편집기 안에서 보이지 않는다.
- 개편 후:
  1. **1단계(레이아웃):** 데스크톱 46rem 넓은 모달(새 `wide` 변형), 모바일은 전체 화면 + `visualViewport` 높이 맞춤. 머리에 "2월 15일 목요일 · 일기", 안내는 InfoTip, 저장 상태 칩, 닫기(✕). 편집기가 남는 높이를 모두 쓴다. 바닥 고정 푸터: 왼쪽 위험색 "일기 삭제"(저장된 일기가 있을 때만), 가운데 글자 수 `n / 16,000`, 오른쪽 "완료"(실패 시에만 "다시 시도" 추가). `window.confirm` 3곳 → `ConfirmDialog`.
  2. **2단계(연결):** 편집기 바로 아래 **연결 도구줄**(선택한 글자 표시 + "기록 연결" 버튼) → 이 날짜 기록 메뉴(종류 아이콘·제목·보조정보·금액, 금액 숨김 반영) → 고르면 즉시 연결. 기록이 없으면 도구줄 대신 한 줄 안내. '연결 미리보기'는 삭제하고 "연결된 기록" 칩 목록(호버/포커스 시 편집기 안 범위 강조, ✕로 해제)으로 대체. 편집기 뒤에 **거울(mirror) 하이라이트 레이어**를 깔아 연결 범위를 textarea 안에서 보여 준다.
  3. **3단계(읽기 모드·상세 패널):** 내용이 있는 저장된 일기는 읽기 모드로 열린다(연결 구간을 누르면 미리보기). "수정"으로 편집기 전환. 상세 패널에 2–3줄 발췌 카드, 버튼 이름이 "일기 쓰기"/"일기 보기"로 바뀐다.
- **발췌는 프론트만으로 해결한다.** 목록 API(`GET /api/integrated-calendar/diary?from&to`)는 날짜 배열만 돌려주므로(`CalendarDiaryController.java` `dates()`), 선택한 날짜가 일기 날짜 집합에 있을 때만 기존 `fetchCalendarDiary(date)`로 본문을 읽어 캐시한다. 대화상자가 저장할 때 `changed` 이벤트에 서버 응답을 실어 보내 캐시를 즉시 갱신한다. **백엔드 변경은 필요 없다.**

---

## 2. 현행 분석 (코드 근거)

### 2.1 파일과 역할

| 파일 | 역할 | 비고 |
|---|---|---|
| `src/components/integrated-calendar/DiaryDialog.vue` (208행) | 일기 대화상자 전체: 불러오기, 자동 저장, 초안, 충돌, 연결, 미리보기, 삭제 | 템플릿 174–192행, 스타일 195–208행 |
| `src/lib/calendarDiary.js` (36행) | `adjustDiaryLinks`(편집 시 링크 이동/해제), `diarySegments`(본문 → 구간), `diaryDraftPrefix` | 단위 테스트 `tests/unit/calendarDiary.test.js` |
| `src/components/IntegratedCalendarWorkspace.vue` | 45–58행 일기 날짜 집합 로드, 260·279행 `@open-diary="diaryDate = selectedDate"`, 286행 `<DiaryDialog>` 렌더, 268행 목록 오류 | `@changed="loadDiaryDates"` |
| `src/components/integrated-calendar/DayPanel.vue` | 58행 "일기" 버튼(`emit('open-diary')`), 46–62행 머리 | 95행 패널은 `grid-template-rows: auto minmax(0,1fr)` — 자식이 2개여야 한다 |
| `src/components/integrated-calendar/BaseDialog.vue` | `<dialog>` + `showModal`, Esc 스택(`pushEscape`), 포커스 복귀 | 60행 center `min(32rem, …)`, 63행 fullscreen(`overflow: hidden`) |
| `ConfirmDialog.vue` | `alertdialog`, 취소(ghost, 초기 포커스) + 확인(danger) | 제목 id가 고정(`integrated-calendar-confirm-title`) — 동시에 하나만 열린다 |
| `InfoTip.vue` | ⓘ 버튼 + 툴팁, 호버/포커스/클릭 고정, Esc 스택 사용 | 말풍선은 `left: 0` 기준으로 오른쪽으로 펼쳐진다 |
| `src/lib/api.js` 644–647행 | `fetchCalendarDiary`, `fetchCalendarDiaryDates`, `saveCalendarDiary`, `deleteCalendarDiary` | 변경 금지 |
| `e2e/integrated-calendar.spec.js` | 42–155행 `mockCalendar`(일기 모의 81–90행), 156–275행 일기 e2e 7개 | 6.3절 매핑 |

### 2.2 문제점 (사용자가 합의한 9개, 코드 위치)

| # | 문제 | 위치 |
|---|---|---|
| 1 | 평문 초안·확장 프로그램·금액 숨김 범위를 설명하는 6줄 안내가 항상 보여 편집기를 절반 아래로 민다 | `DiaryDialog.vue` 177행 |
| 2 | 상태 줄이 "불러옴"처럼 의미 없는 문구를 보여 준다. 자동 저장 상태 문구가 7가지 원문 그대로 노출된다 | 122행(`'불러옴'`), 64·92·100·103·107·108·130·145행, 표시 179행 |
| 3 | 기본 center 변형(32rem) — 쓰기에는 좁고 푸터 버튼이 접히는 선 아래로 밀린다. textarea는 `rows="9"`, `resize: vertical` | 174행(variant 미지정), `BaseDialog.vue` 60행, 185·200행 |
| 4 | 연결이 3단계(선택 → 아래 select → "선택 텍스트 연결")이고 설명이 산문이며, 연결할 기록이 없는 날에도 컨트롤이 보인다 | 186–187행, 옵션 계산 19–23행 |
| 5 | 연결이 있으면 '연결 미리보기'가 본문 전체를 한 번 더 그린다. textarea 안에서는 어느 글자가 연결됐는지 보이지 않는다 | 188행 |
| 6 | 제목이 ISO 날짜("2024-02-15 일기")라 상세 패널("2월 15일 목요일")과 다르다 | 176행, 패널은 `formatDayHeading`(`integratedCalendarView.js` 30–34행) |
| 7 | 자동 저장인데 "지금 저장"이 주 버튼처럼 보이고, "일기 삭제"가 같은 무게로 저장된 일기가 없어도 보인다. 삭제·초안 폐기·닫기 확인에 `window.confirm` | 189행, 143·150·161행 |
| 8 | 읽기 모드가 없다(저장된 일기도 항상 편집기로 열림). 상세 패널에는 일기 흔적이 없다(달력 셀의 점만 있음) | 182–190행, `DayPanel.vue` 58행, `MonthGrid.vue` 69행 |
| 9 | 모바일에서도 작은 중앙 대화상자이고, 키보드가 올라오면 쓸 공간이 거의 없다 | 174행, 207행 미디어쿼리는 패딩만 조정 |

### 2.3 반드시 유지할 데이터 안전 동작

| 동작 | 코드(DiaryDialog.vue) | 규칙 |
|---|---|---|
| 편집기 인스턴스별 초안 키 + 독점 Web Lock | 15–16, 167, 170행 | 키 형식 `calen:diary-draft:<user>:<date>:<uuid>` 유지 |
| 남은 초안 목록(자기 키 제외, 최신순) | 31–37행 `scanDrafts` | 그대로 |
| 변경 시 즉시 로컬 저장 | 38–45행 `persist`, 64행 `changed` | 그대로(상태 대입만 교체) |
| 잠기지 않고 바뀌지 않은 초안만 삭제 | 47–57행 `removeUnchangedDraft` | 그대로 |
| 700ms 디바운스, 최대 5초 강제 저장, 조합·충돌·중단 중 예약 금지 | 59–63행 `schedule` | 값과 조건 그대로 |
| 편집 위치 기반 링크 보정 | 65–70행 `onInput`, 185행 `@beforeinput` | 그대로 |
| 단일 in-flight, revision 비교, 새 입력이 있으면 재예약 | 86–113행 `flush` | 그대로(상태 대입만 교체) |
| 409 → 충돌 + 로컬 보관, 그 외 실패 → 로컬 보관 | 105–108행 | 오류 문구 그대로 |
| 불러오기 응답 검증 | 114–125행 `load` | 그대로 |
| 초안 복구 = 충돌 상태로 진입(서버 확인 후 저장) | 126–131행 | 그대로 |
| 충돌 해소 2가지 | 136–148행 | 143행 `window.confirm` → `askConfirm`만 |
| 삭제(버전 포함, 409 처리) | 149–157행 | 150행 confirm 분리(5.1절) |
| 닫기: 조합 중이면 거부 → flush → 로컬 저장 실패 시 확인 | 158–163행 | 161행 `window.confirm` → `askConfirm`만 |
| `pagehide` 시 로컬 저장 + keepalive 저장, `online` 시 재예약 | 164–165행 | 그대로 |
| 언마운트 시 로컬 저장 + keepalive 저장 + 잠금 해제 | 170행 | 그대로 |

### 2.4 API와 데이터

- `GET /api/integrated-calendar/diary/{date}` → `{ date, version, text, links, previews, updatedAt }`. 일기가 없으면 `version: null, text: ''`. `updatedAt`은 `LocalDateTime`이며 서버 JVM/Jackson 시간대가 `Asia/Seoul`(`backend/src/main/resources/application.yml` 51행, docker-compose `TZ`)이라 `"2026-12-18T21:04:05.123"` 같은 **KST 벽시계 문자열**이다. → 시각 표시는 `Date` 파싱 없이 문자열에서 잘라 쓴다(4.1절 `formatDiarySavedAt`).
- `PUT` 응답도 같은 `View`(새 `version`, `previews`, `updatedAt` 포함).
- `GET /api/integrated-calendar/diary?from&to` → `["2024-02-15", …]`(날짜만, `CalendarDiaryController.java` `dates()`). 빈 본문으로 저장된 일기도 포함된다(`CalendarDiaryRepository` `deleted = false` 조건만).
- **상세 패널 발췌:** 목록 API에 본문이 없으므로, 선택한 날짜가 일기 날짜 집합에 있을 때만 `fetchCalendarDiary(selectedDate)`를 한 번 호출해 캐시한다(5.3절). 일기 있는 날을 고를 때만 요청이 생기고, 저장 직후에는 대화상자가 보낸 페이로드로 갱신하므로 추가 요청이 없다. **백엔드 변경 불필요.** (선택 사항으로도 제안하지 않는다.)
- 연결 후보(`options`, 19–23행)는 워크스페이스의 `daySources`(레이어 표시와 무관하게 5개 원본 모두 로드, 장소·여행은 컬렉션/플랜 필터 적용)에서 만든다. 공유 원본은 제외(주석 18행). 원본이 아직 로딩 중이거나 실패하면 해당 키가 `null`이다.
  - ledger 항목: `id, title, entryType, amount, entryTime, paymentMethodName` (분할 결제는 같은 제목의 행이 여러 개 — 메뉴에서 시각·결제수단·금액으로 구분해야 한다)
  - travel-records: `id, title, planName, type`
  - places: `id, placeName, title, time, sourceKind`(`VISIT`만 후보)

### 2.5 전역 CSS 함정과 대응 규칙

일기 대화상자는 `IntegratedCalendarWorkspace.vue`의 `<section class="integrated-calendar">` 안에서 렌더된다(top layer에 떠도 DOM 위치는 그대로). 그래서 `--ic-*` 토큰은 상속되지만 아래 전역 규칙도 모두 적용된다(줄 번호는 작성 시점 `style.css` 기준 "부근").

| 전역 규칙 | 대상 | 특이도 | 영향 |
|---|---|---|---|
| `html body .app-shell.app-shell :is(button, .button, [role=button])` (33715행) | 모든 버튼 | 0,3,2 | 라이트에서 배경·테두리·글자색 강제 |
| `html body .app-shell.app-shell :is(input:not(…)×5, select, textarea)` (33751행) | textarea | **0,7,3** (`:is()`는 가장 높은 인자 특이도) | 두 테마 모두 textarea 배경·글자색 강제 → 거울 레이어를 가린다 |
| `html[data-theme='toss'] body .app-shell :is(button,…,textarea):not(…)×9` (35657행) | 다크의 모든 컨트롤 | **0,12,2** | `.integrated-calendar__control` 등은 제외 목록에 있음 |
| `html[data-theme='toss'] body .app-shell :is(…, [role='dialog']) :is(button, input, select, textarea)` (35894행) | 다크 대화상자 안 컨트롤 | 0,4,2 | `--dark-modal-soft`로 강제, 제외 없음 |
| `… [role='dialog'] :is(…, section, …)` (35871행) | 다크 대화상자 안 `section` | 0,4,2 | 배경 투명·테두리색 강제 → `<section>` 쓰지 말 것 |
| `… :is(.panel__badge, .chip, .tag, .badge, .status-badge)` (35938행 부근) | 다크 | — | `.chip` 이름 금지 |
| `[role='dialog'] p/span/small/label`, `[role='status']`, `[role='menu'] span` 색 (20606–20760행) | 두 테마 | 0,3,1 | 대화상자 안 글자색이 `!important`로 고정 |
| `.app-shell *, [role="dialog"] * { border-radius: 0 !important }` (33500행) | 전부 | 0,1,0 | 둥근 모서리는 `!important` + 높은 특이도 필요 |

**이번 작업의 규칙(기존 3.10절을 강화):**
1. 배경·테두리·글자색·`-webkit-text-fill-color`·`border-radius`를 직접 칠해야 하는 요소(textarea, 버튼, 메뉴 항목, 칩, 위험 글자, 글자 수 경고)는 아래 형식으로 쓴다. ID 부스트(`:not(#ic-diary-boost)`)는 특이도 (1,x,x)라 위 표의 모든 규칙을 이긴다. 저장소에 같은 기법 선례가 있다(`TravelMemoryPanel.vue` 1222–1223행 `:not(#rm-specificity-boost)`).
   ```css
   html body .app-shell .integrated-calendar .diary-editor__input:not(#ic-diary-boost) { background: transparent !important; … }
   ```
   (scoped 스타일에서 이 형식은 마지막 복합 선택자에 `[data-v]`가 붙으므로 정상 동작한다. `#ic-diary-boost`라는 id를 가진 요소는 만들지 않는다.)
2. 색을 바꿀 필요가 없는 일반 텍스트(`p`, `span`)는 전역 고정색을 그대로 받아들인다(라이트 `#3e5048`, 다크 `#cbdace` — `--ic-panel`/`--dark-modal` 위에서 대비 충분).
3. 거울 레이어 안에는 `span`을 쓰지 않는다. 일반 구간은 텍스트 노드, 강조 구간은 `<mark>`.
4. 상세 패널(대화상자 밖) 쪽 새 요소는 기존 DayPanel 관례(`integrated-calendar__control` 클래스 + `html body .app-shell.app-shell .integrated-calendar …` + `!important`)를 따른다. 모바일 시트(역할 dialog) 안에서도 이 조합은 0,4,2 규칙을 이긴다(DayPanel 109–114행과 같은 방식).

### 2.6 Esc·뒤로가기·포커스 흐름 (현행, 그대로 활용)

- `BaseDialog`는 열릴 때 `pushEscape`로 Esc 스택에 올라간다(`integratedCalendarEscape.js`). 이 핸들러는 `window` 캡처 단계에서 `stopImmediatePropagation`하므로 `App.vue` 1041–1063행의 `document` 캡처 `[data-modal-close]` 클릭 핸들러보다 **먼저** 실행된다. 즉 Esc = 스택 최상단 닫기.
- 일기 대화상자 Esc → `BaseDialog` `emit('close')` → `DiaryDialog.close()`(flush 포함). 이 흐름을 유지한다.
- 새로 여는 겹 요소(연결 메뉴, 읽기 모드 미리보기)는 **열릴 때 `pushEscape`, 닫힐 때 해제**해서 Esc가 그것만 닫게 한다(`RowMenu.vue`, `InfoTip.vue` 방식).
- 모바일 뒤로가기(`mobileModalHistory.js` 61–71행): 최상단 native `<dialog>`에 `cancel` 이벤트 → `BaseDialog.onCancel` → `close()`. `ConfirmDialog`가 열려 있으면 그것이 최상단이라 확인창만 닫힌다. 편집 → 읽기로 되돌리는 `data-modal-back`은 **두지 않는다**(뒤로가기 = 저장 후 닫기로 단순 유지).
- `[data-modal-close]`는 머리의 ✕ 버튼 **하나에만** 둔다. "완료"에는 붙이지 않는다.

---

## 3. 목표 화면

### 3.1 원칙

1. 쓰기 공간이 최우선: 편집기가 대화상자의 남는 높이를 모두 쓴다. 안내·경고는 필요할 때만 나타난다.
2. 자동 저장이 기본: 저장 버튼은 없다. 상태는 머리의 작은 칩으로 알리고, 실패할 때만 "다시 시도"가 나온다.
3. 연결은 "글자 선택 → 기록 연결 → 고르기" 두 동작. 연결 범위는 편집기 안에서 보인다.
4. 저장된 일기는 읽기가 기본, 수정은 한 번 누르면 된다.
5. 모바일은 전체 화면, 키보드가 올라와도 푸터와 도구줄이 보인다.

### 3.2 데스크톱 — 편집 모드 (1440×900, `wide` 46rem × min(88dvh, 52rem))

```
┌──────────────────────────────────────────────────────────────────┐
│ 2월 15일 목요일 · 일기  ⓘ                                   [✕] │ 머리
│ 저장됨 12:04                                                      │  └ 상태 칩(작은 글씨)
├──────────────────────────────────────────────────────────────────┤
│ ! 이 브라우저에 저장되지 않은 초안이 있습니다.                    │ 배너(있을 때만)
│   2/15 11:58 "아침에 동네 빵집에서…"          [복구] [초안 삭제] │
├──────────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────────┐ │
│ │ 아침에 ▒동네 빵집▒에서 커피를 마셨다. 오후에는 ▒공원▒을      │ │ 편집기
│ │ 한 바퀴 걸었다.                                              │ │ (남는 높이 전부,
│ │                                                              │ │  ▒ = 거울 레이어 강조)
│ │                                                              │ │
│ └──────────────────────────────────────────────────────────────┘ │
│ ‘공원’ 선택됨                                    [🔗 기록 연결] │ 연결 도구줄
│ 연결된 기록  [▭ 동네 빵집 → 아침 커피 ✕] [📍 공원 → 동네 공원 산책 ✕] │ 칩(있을 때만)
├──────────────────────────────────────────────────────────────────┤
│ [🗑 일기 삭제]               1,204 / 16,000                [완료] │ 푸터(고정)
└──────────────────────────────────────────────────────────────────┘
```
- 선택이 없을 때 도구줄 왼쪽 문구: "글자를 선택하면 이 날의 기록을 연결할 수 있어요." 버튼은 비활성.
- 저장 실패 시 푸터: `[🗑 일기 삭제]  1,204 / 16,000  [다시 시도] [완료]`.
- "일기 삭제"는 `version != null`일 때만.

### 3.3 데스크톱 — 연결 메뉴 열림

```
│ ‘공원’ 선택됨                                  [🔗 기록 연결 ▴] │
│ ┌ 2월 15일의 기록 ───────────────────────────────────────────┐ │
│ │ ▭  아침 커피              08:10 · 카드            4,500원  │ │ role=menuitem
│ │ ▭  점심 식사              12:30 · 현금            9,000원  │ │
│ │ 📍 동네 공원 · 산책       15:20                             │ │
│ │ ▣  주말 나들이 기록       봄 여행                  연결됨   │ │ aria-disabled
│ └────────────────────────────────────────────────────────────┘ │
```
- 메뉴는 도구줄 바로 아래에 **문서 흐름 안의 블록**으로 펼친다(절대 위치 팝오버가 아니다 → 잘림·위치 계산 없음). 편집 본문 영역이 스크롤된다.
- 금액 숨김이면 금액 자리에 "금액 숨김".

### 3.4 데스크톱 — 읽기 모드

```
┌──────────────────────────────────────────────────────────────────┐
│ 2월 15일 목요일 · 일기  ⓘ                                   [✕] │
│ 마지막 저장 12:04                                                 │
├──────────────────────────────────────────────────────────────────┤
│ 아침에 동네 빵집에서 커피를 마셨다. 오후에는 공원을 한 바퀴      │ 본문(pre-wrap)
│          ‾‾‾‾‾‾‾‾                    ‾‾‾‾                        │ 연결 구간 = 밑줄 버튼
│ 걸었다.  ┌ 아침 커피 · 식비 · 4,500원  [미리보기 닫기] ┐          │ 누르면 그 자리에 미리보기
│          └──────────────────────────────────────────────┘          │
│                                                                    │
├──────────────────────────────────────────────────────────────────┤
│ [🗑 일기 삭제]                                           [수정] │
└──────────────────────────────────────────────────────────────────┘
```
- 미리보기는 지금처럼 **인라인**(`.diary__preview`)이지만 호버로 열지 않는다(클릭·Enter·포커스로만, 글자 흐름이 마우스 아래에서 움직이는 깜빡임 방지). 읽기 모드에는 "연결 해제"가 없다.

### 3.5 모바일 — 편집 모드 (390×844, 키보드 닫힘 / 열림)

```
키보드 닫힘(100dvh)                  키보드 열림(visualViewport ≈ 480px)
┌──────────────────────────────┐    ┌──────────────────────────────┐
│ 2월 15일 목요일 · 일기 ⓘ [✕] │    │ 2월 15일 목요일 · 일기 ⓘ [✕] │
│ 저장 대기…                   │    │ 저장 중…                     │
├──────────────────────────────┤    ├──────────────────────────────┤
│┌────────────────────────────┐│    │┌────────────────────────────┐│
││ 아침에 ▒동네 빵집▒에서     ││    ││ …오후에는 ▒공원▒을 한 바퀴 ││ 편집기 최소 6rem
││ 커피를 마셨다. …           ││    │└────────────────────────────┘│
││                            ││    │ ‘공원’ 선택됨  [🔗 기록 연결]│
│└────────────────────────────┘│    │ [▭ 동네 빵집 ✕][📍 공원 ✕] → │ 칩 1줄 가로 스크롤
│ ‘공원’ 선택됨  [🔗 기록 연결]│    ├──────────────────────────────┤
│ [▭ 동네 빵집 ✕][📍 공원 ✕] → │    │ [🗑]   1,204 / 16,000  [완료]│
├──────────────────────────────┤    └──────────────────────────────┘
│ [🗑 일기 삭제] 1,204/16,000 [완료]│    ░░░░░░░ 키보드 ░░░░░░░░░░░░░
│ (safe-area 여백)             │
└──────────────────────────────┘
```
- 폭 ≤ 47.99rem 또는 높이 ≤ 30rem(가로 휴대폰)이면 `fullscreen` 변형.
- 키보드가 열리면 대화상자 높이를 `visualViewport.height`로 줄인다(5.1절). 칩 목록은 모바일에서 한 줄 가로 스크롤.
- 24rem 미만 폭에서는 "일기 삭제"를 아이콘 버튼(`aria-label="일기 삭제"`)으로 줄인다.

### 3.6 모바일 — 읽기 모드

```
┌──────────────────────────────┐
│ 2월 15일 목요일 · 일기 ⓘ [✕] │
│ 마지막 저장 12:04            │
├──────────────────────────────┤
│ 아침에 동네 빵집에서 커피를  │
│        ‾‾‾‾‾‾‾‾              │
│ 마셨다. 오후에는 공원을 …    │
│                (본문 스크롤) │
├──────────────────────────────┤
│ [🗑 일기 삭제]        [수정] │
└──────────────────────────────┘
```

### 3.7 상세 패널 발췌 카드

```
데스크톱 패널 / 모바일 시트 공통 (머리 안, 동작 버튼 줄 아래)
┌ 선택한 날짜 ─────────────────────┐
│ ‹   2월 15일 목요일   ›          │
│ 지출 13,500원                     │
│ [+ 일정 추가] [일기 보기]         │ ← 일기 없으면 [일기 쓰기]
│ ┌ 일기 · 마지막 저장 12:04 ─────┐ │ ← 일기 있을 때만
│ │ 아침에 동네 빵집에서 커피를   │ │   3줄 말줄임
│ │ 마셨다. 오후에는 공원을 한    │ │   (포인터로 누르면 일기 열기)
│ │ 바퀴 걸었다. …                │ │
│ └───────────────────────────────┘ │
├───────────────────────────────────┤
│ 시간순 …                          │
```
- 로딩 중: 회색 막대 2줄(`aria-hidden`), 실패: "일기 미리보기를 불러오지 못했습니다." 한 줄(버튼은 그대로 "일기 보기").
- 본문이 빈 저장 일기는 카드를 그리지 않는다(버튼은 "일기 보기").

### 3.8 상태표

`mode`는 `'read' | 'edit'`, `saveState`는 `'loading' | 'idle' | 'pending' | 'saving' | 'saved' | 'failed' | 'conflict' | 'recovered' | 'reloaded'`.

| 상태 | 진입(현행 코드 지점) | 상태 칩 문구 | 배너 | 본문 | 푸터 |
|---|---|---|---|---|---|
| loading | `load()` 시작(115행) | 불러오는 중… | — | 3줄 스켈레톤(`aria-hidden`) | [닫기] |
| load-failed | `load()` catch(123행), 초안 없음 | (빈 문구) | `role=alert` "일기를 불러오지 못했습니다. 다시 시도해 주세요." + [일기 다시 불러오기] | 없음 | [닫기] |
| load-failed + 초안 | 위 + `drafts.length` | (빈 문구) | 위 오류 + 초안 배너([복구]/[초안 삭제]) | 없음 → 복구 시 편집 | [닫기] |
| empty(새 날) | 로드 성공, `version == null`, `text === ''` | 자동 저장 | — | 편집기(placeholder "오늘 있었던 일을 적어 보세요.") | 글자 수, [완료] |
| saved(깨끗) | 로드 성공(122행) 또는 저장 성공(100행) | 로드 직후: `마지막 저장 {formatDiarySavedAt(updatedAt)}` / 저장 직후: `저장됨 HH:MM`(클라이언트 시계) | — | 편집기 | [일기 삭제]*, 글자 수, [완료] |
| dirty | `changed()`(64행), 새 입력 중 저장 완료(103행) | 저장 대기… | — | 편집기 | 위와 같음 |
| saving | `flush()` 시작(92행) | 저장 중… | — | 편집기 | [일기 삭제] 비활성 |
| failed | 409 외 실패(108행) | 온라인이면 "저장 실패 · 이 기기에 임시 보관", `navigator.onLine === false`면 "오프라인 · 이 기기에 임시 보관" | `role=alert` 기존 문구("서버에 저장하지 못했습니다. …") | 편집기 | [다시 시도](=`flush()`), [완료] |
| conflict | 409(107행) | 버전 충돌 · 확인 필요 | 충돌 배너: 기존 오류 문구 + [내 내용으로 최신 버전에 저장] [내 내용 버리고 서버 내용 불러오기] | 편집기(편집 가능, 자동 저장 멈춤) | [완료](=로컬 보관 후 닫기) |
| draft-recovered | `restoreDraft()`(126–131행) | 초안 복구됨 · 확인 필요 | 충돌 배너(문구는 130행 그대로) | 편집기 | [완료] |
| reloaded | `resolveConflict(false)` 성공(145행) | 서버 내용으로 되돌림 | — | 편집기 | 일반 |
| storage-error | `storageError`(36·44·46·56행) | (상태 유지) | `role=alert` 기존 문구(178행) | 그대로 | 그대로 |
| read | 로드 성공 & `version != null` & `text.trim() !== ''` & 초안 복구·충돌 아님 | 마지막 저장 {시각} | 초안 배너(있으면) | 읽기 본문 | [일기 삭제], [수정] |

\* `version != null`일 때만. 연결 도구줄은 편집 모드에서 `loaded || dirty`일 때만 보인다(현행 182행 조건 유지).

### 3.9 접근성 이름·셀렉터 계약 (e2e가 의존)

| 요소 | 이름/셀렉터 |
|---|---|
| 대화상자 | `role=dialog`, 이름 = `{formatDayHeading(date, todayIso)} · 일기` (예: "2월 15일 목요일 · 일기") |
| 닫기 | 버튼 `aria-label="닫기"`, `data-modal-close`, 클래스 `diary__close` |
| 상태 칩(시각) | `.diary-status`, `aria-hidden="true"` |
| 상태 알림(보조기기) | `role=status` `aria-live=polite` `aria-atomic=true`, 클래스 `sr-only diary-status-live` |
| 편집기 | `<textarea id="diary-text">` + `<label for="diary-text" class="sr-only">일기 내용</label>` (getByLabel('일기 내용') 유지) |
| 글자 수 | `#diary-count` "1,204 / 16,000", textarea `aria-describedby="diary-count diary-link-hint"` |
| 연결 버튼 | 버튼 "기록 연결", `aria-haspopup="menu"`, `aria-expanded`, `aria-controls="diary-link-menu"` |
| 연결 메뉴 | `role=menu` `id="diary-link-menu"` `aria-label="{M월 D일}의 기록"`, 항목 `role=menuitem`, 이름 예 "가계부 아침 커피 08:10 카드 4,500원" |
| 기록 없음 안내 | `#diary-link-hint` "이 날짜에 연결할 수 있는 내 기록이 없습니다." |
| 칩 목록 | `<ul aria-label="연결된 기록" class="diary-links">`, 칩 본체 버튼 이름 "‘공원’ → 동네 공원 산책", 해제 버튼 `aria-label="‘공원’ 연결 해제"` |
| 거울 | `.diary-editor__mirror`(`aria-hidden="true"`), 강조 `mark.diary-mirror__link[data-key]`, 대기 `mark.diary-mirror__pending` |
| 읽기 본문 | `.diary__text`, 연결 구간 버튼 `.diary__linked`, 미리보기 `.diary__preview` (현행 클래스 유지) |
| 수정/완료/다시 시도/일기 삭제 | 버튼 "수정", "완료", "다시 시도", "일기 삭제" |
| 삭제 확인 | `alertdialog` "일기를 삭제할까요?", 확인 버튼 "삭제" |
| 초안 | 버튼 "복구", "초안 삭제"(현행 유지) |
| 충돌 | 버튼 "내 내용으로 최신 버전에 저장", "내 내용 버리고 서버 내용 불러오기"(현행 유지) |
| 상세 패널 | 버튼 "일기 쓰기" / "일기 보기", 카드 `.integrated-calendar__diary-card`, 발췌 `#integrated-calendar-diary-excerpt` |

---

## 4. 공통 설계

### 4.1 새 순수 함수 (`src/lib/calendarDiary.js`에 추가, 전부 단위 테스트)

```js
export const DIARY_MAX_LENGTH = 16000
export const DIARY_MAX_LINKS = 100

// 제목: "2월 15일 목요일 · 일기" (올해가 아니면 formatDayHeading이 연도를 붙인다)
export function diaryTitle(date, todayIso)            // integratedCalendarView.js의 formatDayHeading 재사용

// "2026-12-18T21:04:05.123" → 같은 날 "21:04", 다른 날 "12월 18일 21:04", 다른 해 "2025년 12월 18일 21:04"
// Date 파싱 금지(문자열 정규식 /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/). 형식이 다르면 ''.
export function formatDiarySavedAt(updatedAt, todayIso)

// Date 객체 → "HH:MM" (클라이언트 저장 성공 시각용)
export function formatClockTime(date)

// 상태 칩 문구. state는 3.8절 enum. 예: ('saved', { savedAt: '12:04' }) → '저장됨 12:04'
// ('idle', { isNew: true }) → '자동 저장', ('idle', { savedAt: '21:04' }) → '마지막 저장 21:04'
// ('failed', { online: false }) → '오프라인 · 이 기기에 임시 보관'
export function diaryStatusLabel(state, { savedAt = '', isNew = false, online = true } = {})

// 스크린리더에 알릴지: failed/conflict/recovered/reloaded는 항상, saved는 직전 알림이 failed/conflict/recovered였을 때만
export function shouldAnnounceDiaryStatus(next, previousAnnounced)

// 처음 모드: 로드 성공 && version != null && text.trim() !== '' && !restored → 'read', 그 밖은 'edit'
export function diaryInitialMode({ loaded, version, text, restored = false })

// daySources → 연결 후보. 현행 19–23행과 같은 집합·순서(가계부 → 여행 → 위치 VISIT), id == null 제외.
// 반환: { kind, id, key: `${kind}:${id}`, kindLabel: '가계부'|'여행'|'위치', icon: 'ledger'|'travel'|'places',
//         title, meta: string(시각·결제수단 / 플랜 이름 / 시각), amountText: string }
// amountText: ledger만. hideAmounts면 '금액 숨김', 아니면 ko-KR 정수 + '원'. 제목 기본값은 현행 그대로('가계부 거래','여행 기록','위치 기록').
// sourcesReady: ledger·travel-records·places 세 키가 모두 배열이면 true
export function diaryLinkOptions(daySources, { hideAmounts = false } = {})  // → { options, sourcesReady }

// 연결 검증. 메시지는 현행 79–81행 문구 그대로. 통과하면 null.
// 순서: 범위 유효성(range 없음/끝>길이 → 'invalid', 메시지 없이 무시) → 서로게이트 → 중복·100개 → 겹침
export function validateDiaryLink(text, links, range, option)

// 거울용 구간. diarySegments 결과에 linkIndex/key를 붙이고,
// pending 범위(선택 중, 링크와 겹치지 않고 유효할 때만)를 { text, pending: true }로 분리,
// text가 ''이거나 '\n'으로 끝나면 마지막에 { text: '\u200b' } 추가.
export function diaryHighlightSegments(text, links, { pending = null } = {})

// 상세 패널 발췌: 공백·줄바꿈 연속을 공백 하나로, trim, 코드포인트 기준(Array.from) max자에서 자르고 '…'
export function diaryExcerpt(text, max = 140)
```

`DiaryDialog.vue`의 `amount()`(26–30행)와 `addLink()` 내부 검증(78–81행)은 위 함수 호출로 바꾸되 **결과 문구와 판정은 같아야 한다**(단위 테스트로 고정).

### 4.2 컴포넌트 분할

데이터 안전 로직(2.3절)은 전부 `DiaryDialog.vue`에 **그대로 남긴다.** textarea와 그 이벤트 바인딩(`@beforeinput`, `@input`, `@select`, `@compositionstart/end`)도 `DiaryDialog.vue`에 남긴다. 표시 전용 조각만 분리한다.

| 새 파일 | 책임 | props / emits |
|---|---|---|
| `DiaryEditorMirror.vue` | textarea 뒤 거울 레이어: 스타일 복사, 크기·스크롤 동기화, 강조 렌더 | props `target`(HTMLTextAreaElement), `text`, `links`, `activeKey`, `pending` |
| `DiaryLinkPicker.vue` | 연결 도구줄 + 메뉴(키보드 탐색, Esc 스택) | props `options`, `sourcesReady`, `selectionText`, `linkedKeys`, `disabled`, `dateLabel` / emits `pick(option)` |
| `DiaryLinkChips.vue` | "연결된 기록" 칩 목록 | props `links`, `text`, `titles`(key→제목) / emits `focus-link(key|null)`, `select-link(link)`, `remove(link)` |
| `DiaryReadView.vue` | 읽기 본문 + 인라인 미리보기 | props `text`, `links`, `previews`, `hideAmounts` / 내부 상태 `activePreview` |

### 4.3 CSS 규칙 요약

- 루트 컨테이너는 `<div class="diary">`(현행 `<section>` 교체). 그리드 `grid-template-rows: auto auto minmax(0, 1fr) auto; height: 100%;` (머리 / 배너 묶음 / 본문 스크롤 영역 / 푸터).
- 본문 스크롤 영역 `.diary__body`: `display: flex; flex-direction: column; gap: .5rem; min-height: 0; overflow: auto; overscroll-behavior: contain;`. 편집기 래퍼 `.diary-editor`는 `flex: 1 1 auto; min-height: 6rem; position: relative;`.
- 칠하는 규칙은 모두 2.5절 ID 부스트 형식 + `!important`.
- 색: 강조 `--ic-accent-soft` 배경 + `box-shadow: inset 0 -2px 0 var(--ic-accent)`, 활성 강조 `--ic-accent-soft` + `outline: 2px solid var(--ic-accent)`, 대기 강조 `outline: 1px dashed var(--ic-accent)`. 위험 글자 `--ic-expense`(라이트 약 5.9:1, 다크 약 6.8:1), 위험 hover 배경 `--ic-expense-soft`. 경고 배너 `--ic-warning-soft` 배경 + 왼쪽 3px `--ic-warning`(EventDialog 오류 상자와 같은 모양). "완료"/"수정" = `--ic-accent` 배경 + `--ic-accent-contrast` 글자.
- 터치 대상 최소 2.75rem.

---

## 5. 단계별 작업 지시

공통 검증 명령은 6.1절. 각 단계는 독립적으로 빌드·테스트가 통과해야 한다.

### 5.1 1단계 — 레이아웃·상태·확인창

**파일:** `BaseDialog.vue`, `DiaryDialog.vue`, `IntegratedCalendarWorkspace.vue`(prop 1개), `calendarDiary.js`, `tests/unit/calendarDiary.test.js`, `e2e/integrated-calendar.spec.js`

1. **`BaseDialog.vue` — `wide` 변형 추가(추가만):**
   ```css
   .integrated-calendar__dialog--wide { width: min(46rem, calc(100vw - 2rem)); height: min(88dvh, 52rem); max-height: 88dvh; overflow: hidden; }
   ```
   `prefers-reduced-motion: no-preference` 블록에 `--wide[open] { animation: ic-fade .15s ease-out; }`. 8행 주석에 `wide` 추가. 다른 변형은 건드리지 않는다.
2. **변형 선택(DiaryDialog):** `const compactDiary = useMediaQuery('(max-width: 47.99rem), (max-height: 30rem)')`, `variant = compactDiary ? 'fullscreen' : 'wide'`. `<BaseDialog :variant labelledby="diary-title" :close-on-backdrop="false" initial-focus=".diary__close" :style="viewportStyle" class="diary-dialog" @close="close">`.
   - `initial-focus`를 ✕로 지정해서 InfoTip이 열리자마자 포커스로 펼쳐지는 일을 막는다.
3. **모바일 키보드 대응(`viewportStyle`):** `fullscreen`일 때만 `window.visualViewport`의 `resize`·`scroll`을 듣고(rAF로 묶음) `{ height: vv.height + 'px', transform: 'translateY(' + vv.offsetTop + 'px)' }`를 BaseDialog 루트에 넘긴다(속성 fallthrough). `visualViewport`가 없거나 `wide`면 `{}`. 언마운트 시 리스너 해제. 근거: Android Chrome(기본 `resizes-visual`)과 iOS Safari는 키보드가 떠도 `100dvh`가 줄지 않아 바닥 푸터가 키보드 밑에 숨는다. `index.html`의 viewport meta는 앱 전체에 영향을 주므로 바꾸지 않는다.
4. **머리(`header.diary__head`):**
   - 1행: `<h2 id="diary-title">{{ diaryTitle(date, todayIso) }}</h2>` + `<InfoTip :text="NOTICE" />` + 오른쪽 끝 ✕ 버튼(`aria-label="닫기"`, `data-modal-close`, `class="diary__close integrated-calendar__control"`, `CalendarIcon close`).
   - 2행: 상태 칩 `.diary-status`(`aria-hidden="true"`, 작은 글씨 `--ic-text-soft`; failed/conflict/recovered는 `--ic-warning`).
   - 별도 `<p class="sr-only diary-status-live" role="status" aria-live="polite" aria-atomic="true">{{ announced }}</p>`. `announced`는 `shouldAnnounceDiaryStatus`가 true일 때만 갱신(입력할 때마다 "저장 대기/저장 중"을 읽어 주는 소음 방지).
   - `NOTICE`(InfoTip 문구): "저장 전 초안은 이 브라우저에 암호화 없이 임시 보관되고, 서버에 저장되면 지워집니다. 같은 브라우저를 쓰는 사람이나 확장 프로그램이 읽을 수 있습니다. 금액 숨김은 연결 기록의 금액에만 적용되며 본문에 쓴 숫자는 가리지 않습니다." (현행 177행의 핵심 사실 유지. 남은 초안은 초안 배너에서 지운다는 문장은 배너가 대신 보여 준다.)
   - InfoTip은 제목 바로 오른쪽에 둔다(말풍선이 `left: 0` 기준으로 오른쪽으로 펼쳐지므로 ✕ 옆에 두면 오른쪽이 잘린다).
5. **상태 enum으로 교체:** `status` ref를 `saveState` ref + `savedClock` ref로 바꾼다. 대입 지점 대응:
   | 현행 | 새 대입 |
   |---|---|
   | 122행 `'불러옴'` | `saveState='idle'`, `savedClock = version != null ? formatDiarySavedAt(result.updatedAt, todayIso) : ''` |
   | 64행 `'저장 대기 중'`, 103행 `'추가 입력 저장 대기 중'` | `'pending'` |
   | 92행 `'저장 중'` | `'saving'` |
   | 100행 `'저장됨'` | `'saved'`, `savedClock = formatClockTime(new Date())` |
   | 107행 `'버전 충돌'` | `'conflict'` |
   | 108행 `'저장 실패'` | `'failed'` |
   | 130행 `'로컬 초안 복구됨'` | `'recovered'` |
   | 145행 `'서버 내용을 불러옴'` | `'reloaded'` |
   | `load()` 시작 | `'loading'` |
   `error.value` 문구는 전부 그대로. 칩 문구 = `diaryStatusLabel(saveState, { savedAt: savedClock, isNew: version == null, online: navigator.onLine })`. `online`/`offline` 이벤트에서 칩을 다시 계산하도록 `onlineNow` ref를 둔다(기존 `online()` 핸들러 165행의 재예약은 그대로).
6. **배너 묶음(`.diary__banners`, 필요할 때만):** 순서 = storage-error(178행 문구, `role=alert`) → 오류(`error`, `role=alert`) + load-failed면 [일기 다시 불러오기](이름 변경: e2e `reload()` 도우미가 누르는 툴바 "다시 불러오기"와 겹치지 않게) → 충돌 배너(183행 내용 그대로) → 초안 배너(181행: 시각 `toLocaleString()` + 본문 앞 30자 `diaryExcerpt(draft.text, 30)` + [복구] [초안 삭제]). 모든 배너는 `div`.
7. **편집기:** `<div class="diary-editor"><textarea id="diary-text" …></div>`. `rows` 제거, `resize: none`, `height: 100%`, `scrollbar-gutter: stable`, `maxlength="16000"`, placeholder "오늘 있었던 일을 적어 보세요.". 이벤트 바인딩(185행)은 그대로. 1단계에서는 거울 없이 일반 배경(`--ic-surface`)으로 칠한다(2단계에서 투명으로 바뀜).
8. **푸터(`footer.diary__foot`, 그리드 `auto 1fr auto`, `flex-wrap` 허용):**
   - 왼쪽: `v-if="version != null"` "일기 삭제"(위험 글자색, 투명 배경, `--ic-expense` 1px 테두리, 휴지통 아이콘). `:disabled="busy"`. 누르면 `confirmDelete = true`.
   - 가운데: `#diary-count` `{{ text.length.toLocaleString('ko-KR') }} / 16,000`. 15,000 이상이면 `data-near-limit` → `--ic-warning` 글자(부스트 규칙). `text.length`(UTF-16 단위)는 서버 `String.length()`·`maxlength`와 같은 기준이다.
   - 오른쪽: `v-if="saveState === 'failed'"` "다시 시도"(`@click="flush()"`), "완료"(`@click="close"`, `:disabled="closing"`). `closing` ref는 `close()` 진입 시 true, 끝나면 false — 두 번 누름 방지. **"지금 저장" 버튼은 제거한다.**
   - 로딩·load-failed 상태에서는 오른쪽에 "닫기"만(텍스트 "닫기", `data-modal-close` 없음).
   - 푸터는 그리드 마지막 행이라 항상 보인다. `padding-bottom: calc(.75rem + env(safe-area-inset-bottom))`.
9. **`window.confirm` 3곳 → `ConfirmDialog`:**
   - `askConfirm({ title, message, confirmLabel })` → `Promise<boolean>`. `confirmState` ref에 resolve를 보관하고 `<ConfirmDialog v-if="confirmState" …>`를 **BaseDialog 형제(템플릿 루트 두 번째 노드)**로 렌더한다(중첩 dialog의 이벤트 버블을 피함. 형제여도 문서 순서상 뒤라 모바일 뒤로가기의 최상단 판정이 맞다). `@confirm` → resolve(true), `@close` → resolve(false), 그 뒤 `confirmState = null`.
   - 143행: `if (!await askConfirm({ title: '서버 내용을 불러올까요?', message: '현재 편집 내용을 버리고 서버에 저장된 내용으로 바꿉니다. 이 작업은 되돌릴 수 없습니다.', confirmLabel: '서버 내용 불러오기' })) return`
   - 161행: `if (dirty && !persist() && !await askConfirm({ title: '저장하지 않고 닫을까요?', message: '로컬 초안도 저장하지 못했습니다. 저장되지 않은 내용을 버리고 닫습니다.', confirmLabel: '버리고 닫기' })) return`
   - 150행 삭제: 버튼 → `confirmDelete = true` → `<ConfirmDialog title="일기를 삭제할까요?" message="이 날짜의 일기 본문과 연결이 삭제되며 되돌릴 수 없습니다. 연결된 원본 기록은 삭제되지 않습니다." confirm-label="삭제" :busy="busy" @confirm="removeDiary" @close="confirmDelete = false">`. `removeDiary()`는 150행의 `window.confirm` 조건만 빼고 본문 그대로(`if (busy.value) return` 유지). 409/실패 시 `confirmDelete = false`로 닫고 기존 오류 배너를 보여 준다. 성공 시 현행대로 `emit('close')`.
   - `ConfirmDialog`가 열린 동안 Esc는 확인창만 닫는다(Esc 스택).
10. **처음 포커스:** 로드가 끝나면 `nextTick` 후, `document.activeElement`가 아직 ✕이면 편집 모드에서는 `matchMedia('(pointer: fine)')`일 때만 textarea에 포커스하고 커서를 끝으로(`focus({ preventScroll: true })` + `setSelectionRange(len, len)`). 거친 포인터(모바일)는 키보드가 갑자기 뜨지 않도록 ✕에 그대로 둔다.
11. **`IntegratedCalendarWorkspace.vue`:** 286행에 `:today-iso="today"` 추가(DiaryDialog prop `todayIso: { type: String, required: true }`).
12. **스타일:** 현행 196–207행을 새 구조로 교체. `.diary button:focus-visible` 등 자체 포커스 링은 지우고 전역 링을 쓴다(통합 달력 관례).

**1단계 테스트**
- 단위: `diaryTitle`, `formatDiarySavedAt`(같은 날/다른 날/다른 해/잘못된 형식), `formatClockTime`, `diaryStatusLabel`(enum 전부), `shouldAnnounceDiaryStatus`.
- e2e 수정: 6.3절 매핑의 1단계 열.
- e2e 신규: 6.4절 N1(열기·입력·상태·완료), N6(ConfirmDialog 삭제), N8(모바일 레이아웃) 중 레이아웃 부분.

### 5.2 2단계 — 연결 도구줄·메뉴·칩·거울 하이라이트

**파일:** `DiaryDialog.vue`, 새 `DiaryLinkPicker.vue`, `DiaryLinkChips.vue`, `DiaryEditorMirror.vue`, `calendarDiary.js`, 단위·e2e

1. **선택 추적(DiaryDialog):** `selection` ref(`{ start, end }`)를 아래에서 갱신하는 `syncSelection()`:
   - textarea `@select`(현행, e2e가 `select` 이벤트를 직접 보냄), `@keyup`, `@mouseup`, `@touchend`
   - `document`의 `selectionchange`(마운트 시 등록, 언마운트 시 해제) — **`document.activeElement === editor`일 때만** 읽는다.
   - 규칙: 포커스된 textarea에서 `selectionStart < selectionEnd`면 저장, 같으면 `null`. textarea가 포커스를 잃을 때는 지우지 않는다(버튼을 누르는 순간 선택이 사라지면 안 됨). `onInput`의 `selection.value = null`(69행)은 그대로.
   - `selectionText = text.slice(start, end)`, 표시용은 공백 정리 후 20자 + '…'.
2. **`DiaryLinkPicker.vue`:**
   - `options.length === 0`이면 버튼 대신 `#diary-link-hint` 한 줄: `sourcesReady`면 "이 날짜에 연결할 수 있는 내 기록이 없습니다.", 아니면 "이 날짜의 기록을 아직 불러오지 못했습니다."
   - 있으면 도구줄: 왼쪽 문구(`selectionText ? '‘…’ 선택됨' : '글자를 선택하면 이 날의 기록을 연결할 수 있어요.'`, `id="diary-link-hint"`), 오른쪽 "기록 연결" 버튼(`:disabled="!selectionText || disabled"`). 도구줄은 DOM에서 **textarea 바로 다음 탭 위치**여야 한다(키보드: 선택 → Tab → Enter).
   - 버튼 → 메뉴 열기: 문서 흐름 블록 `role=menu`. 열리면 첫 활성 항목에 포커스, `pushEscape(closeMenu)`. 키: ↑/↓ 순환, Home/End, Enter/Space 선택, Tab → 닫기, Esc → 닫고 버튼으로 포커스(`RowMenu.vue` 34–43행 로직 재사용). 메뉴 밖 `pointerdown` → 닫기.
   - 항목: `[아이콘] 제목 / meta / amountText`. 이미 연결된 key는 `aria-disabled="true"` + 오른쪽 "연결됨", 선택해도 무시. 링크가 100개면 메뉴 위에 "최대 100개까지 연결할 수 있습니다." 한 줄.
   - 선택 → `emit('pick', option)` → 메뉴 닫기.
3. **`addLink(option)`(DiaryDialog):** 현행 75–84행에서 `options.value.find(...selectedSource)`만 인자로 바꾸고, 검증은 `validateDiaryLink(text.value, links.value, selection.value, option)` 결과 문구를 `linkError`에 넣는다(메시지 동일). `linkError`는 도구줄 아래 `role=alert`로 표시하고, 다음 선택 변경·성공 시 지운다. 성공하면 현행대로 정렬·`selection=null`·`changed()`. 그 다음 `nextTick`에서 textarea에 포커스하고 커서를 연결 범위 끝으로 둔다(모든 기기 공통 — 클릭 핸들러 안이므로 모바일에서도 키보드가 정상적으로 다시 뜬다).
   - `selectedSource` ref와 `<select id="diary-source">`, 186–187행 산문·컨트롤, 188행 '연결 미리보기'는 **삭제**한다.
4. **`DiaryLinkChips.vue`:** `links.length`일 때만. `<ul aria-label="연결된 기록">`, 칩마다 `<li class="diary-link">` 안에 버튼 2개:
   - 본체: `[아이콘] ‘{text.slice(start,end) 12자}’ → {제목}`. 제목 = 서버 미리보기(`previews`)의 `title`(사용 불가면 "사용할 수 없는 기록") → 없으면(저장 전) `options`의 제목 → 없으면 "기록". `@mouseenter`/`@focus` → `focus-link(key)`, `@mouseleave`/`@blur` → `focus-link(null)`, `@click` → `select-link(link)`(DiaryDialog가 textarea에 포커스 + `setSelectionRange(start, end)` → 브라우저가 그 범위로 스크롤).
   - ✕: `aria-label="‘…’ 연결 해제"` → `remove(link)` → DiaryDialog의 `removeLink`(85행 그대로). 해제 후 포커스는 다음 칩의 ✕, 없으면 이전 칩, 칩이 없어지면 "기록 연결" 버튼(비활성이면 textarea).
   - 데스크톱은 줄바꿈(`max-height: 6.5rem; overflow: auto`), 모바일(`compactDiary`)은 한 줄 가로 스크롤.
5. **`DiaryEditorMirror.vue` — 거울 하이라이트(핵심):**
   - 배치: `.diary-editor`(position relative, 배경 `--ic-surface`, 테두리는 textarea가 그림) 안에 **거울을 textarea보다 먼저** 두고 `z-index: 0`, textarea `position: relative; z-index: 1; background: transparent !important`(부스트 규칙 — 라이트 0,7,3과 다크 0,12,2 규칙을 이겨야 한다). textarea 글자색은 전역 강제값(`--text`/`--dark-text`)을 그대로 쓴다.
   - 거울 요소: `position: absolute; overflow: hidden; pointer-events: none; user-select: none; color: transparent !important; -webkit-text-fill-color: transparent !important; border-color: transparent !important; white-space: pre-wrap;` + `aria-hidden="true"`.
   - **스타일 복사(`syncBox`)**: `getComputedStyle(target)`에서 다음 속성을 거울 `style`에 복사한다: `boxSizing, fontFamily, fontSize, fontWeight, fontStyle, fontVariant, fontStretch, fontFeatureSettings, fontKerning, lineHeight, letterSpacing, wordSpacing, textIndent, textTransform, textRendering, tabSize, wordBreak, overflowWrap, whiteSpace, hyphens, direction, textAlign, paddingTop/Right/Bottom/Left, borderTop/Right/Bottom/LeftWidth, borderTop/Right/Bottom/LeftStyle`. (`word-break: keep-all`이 `.integrated-calendar` 루트에서 상속되므로 반드시 복사 대상이어야 한다.)
   - **크기·위치**: `top = target.offsetTop`, `left = target.offsetLeft`, `width = target.clientWidth + borderLeft + borderRight`(스크롤바 폭 제외), `height = target.clientHeight + borderTop + borderBottom`. textarea에 `scrollbar-gutter: stable`을 줘서 내용 길이에 따라 폭이 바뀌지 않게 한다.
   - **스크롤**: textarea `scroll` 이벤트에서 즉시 `mirror.scrollTop = target.scrollTop; mirror.scrollLeft = target.scrollLeft`.
   - **동기화 시점**: (a) 마운트 직후 + `nextTick`, (b) `ResizeObserver(target)` 콜백(창 크기·폰트 크기·모바일 회전·키보드로 인한 높이 변화 포함) → `syncBox` + 스크롤, (c) `text`/`links`/`activeKey`/`pending` 변경 → `nextTick` 후 스크롤 동기화, (d) `document.fonts.ready.then(syncBox)` + `document.fonts.addEventListener('loadingdone', syncBox)`, (e) `MutationObserver(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })` → `syncBox`(테마 전환 시 패딩·폰트가 바뀌는 경우). 언마운트 시 모두 해제.
   - **내용**: `diaryHighlightSegments(text, links, { pending })`를 **render 함수(`h`)로** 그린다: 일반 구간은 문자열 자식, 링크는 `h('mark', { class: 'diary-mirror__link', 'data-key': key, 'data-active': key === activeKey || undefined }, seg.text)`, 대기 구간은 `mark.diary-mirror__pending`. **SFC 템플릿으로 쓰지 말 것** — Vue 템플릿 공백 압축/태그 사이 줄바꿈이 `pre-wrap`에서 글자로 보여 정렬이 어긋난다(render 함수면 공백이 끼지 않는다). `mark`의 UA 기본 배경(노랑)·글자색은 부스트 규칙으로 덮는다.
   - `pending`은 연결 메뉴가 열려 있는 동안의 `selection`(textarea가 포커스를 잃어 네이티브 선택이 안 보여도 어느 글자를 연결 중인지 보이게).
   - 검증 기준: 거울 `textContent`가 `text`(+ 필요 시 `\u200b`)와 같고, 여러 줄·줄바꿈이 많은 본문에서 `|mirror.scrollHeight - textarea.scrollHeight| ≤ 1`, 끝까지 스크롤 후 `mirror.scrollTop === textarea.scrollTop`(6.4절 N3).
6. **편집 모드 머리·푸터는 1단계 그대로.** 연결 도구줄·칩은 `.diary__body` 안, 편집기 아래.

**2단계 테스트**
- 단위: `diaryLinkOptions`(VISIT만, `id == null` 제외, 순서, hideAmounts, sourcesReady), `validateDiaryLink`(서로게이트 시작/끝, 중복, 100개, 겹침, 범위 무효 → 기존 문구 정확히 일치), `diaryHighlightSegments`(빈 문자열, 끝 줄바꿈 → `\u200b`, 잘못된 링크 무시, pending 분리, pending이 링크와 겹치면 무시).
- e2e: 6.3절 2단계 열 + 6.4절 N2·N3·N4·N7·N9.

### 5.3 3단계 — 읽기 모드와 상세 패널 발췌

**파일:** `DiaryDialog.vue`, 새 `DiaryReadView.vue`, `DayPanel.vue`, `IntegratedCalendarWorkspace.vue`, `calendarDiary.js`, 단위·e2e

1. **모드 결정(DiaryDialog):** `mode` ref. `load()` 성공 직후 `mode = diaryInitialMode({ loaded: true, version, text, restored: false })`. `restoreDraft()` → `mode = 'edit'`(그리고 기존대로 conflict). load 실패 → `'edit'`(편집기는 기존 조건 `loaded || dirty`대로 복구 전까지 숨김). 편집 → 읽기로 되돌아가는 전환은 없다(완료 = 닫기).
2. **`DiaryReadView.vue`:** `<div class="diary__read" tabindex="-1" aria-label="일기 본문">` 안에 `<p class="diary__text">`(현행 188행 구조에서 "연결 해제" 버튼과 `@mouseenter`만 제거). 미리보기 열기 = `@click`, `@focus`, Enter. 열릴 때 `pushEscape`, 닫힐 때 해제. 연결 구간 버튼에 `aria-expanded`, `aria-controls="diary-preview-{index}"`. 금액은 `hideAmounts`면 "금액 숨김"(현행 `amount()`와 같은 결과). `v-html` 금지(현행처럼 텍스트 보간만). 템플릿은 현행처럼 한 줄로 유지(공백 압축 주의).
3. **읽기 모드 푸터:** 왼쪽 "일기 삭제", 오른쪽 "수정"(강조색). "수정" → `mode = 'edit'` → `nextTick` → textarea 포커스(`preventScroll`) + 커서 끝. 키보드 포커스가 사라지지 않게 반드시 옮긴다.
4. **읽기 모드 처음 포커스:** 로드 후 포커스가 아직 ✕이면 "수정" 버튼으로 옮긴다(모든 기기).
5. **초안 배너는 읽기 모드에서도 보인다.** [복구] → 편집 모드.
6. **`changed` 페이로드(DiaryDialog):** 104행 `emit('changed')` → `emit('changed', { date: props.date, deleted: false, version: result.version, text: result.text, updatedAt: result.updatedAt })`, 154행 → `emit('changed', { date: props.date, deleted: true })`. 다른 로직 변경 없음.
7. **`IntegratedCalendarWorkspace.vue`:**
   - `diaryExcerpts = ref(new Map())` — `date → { status: 'loading'|'ready'|'error', text, updatedAt }`.
   - `selectedDiary = computed(...)`: `diaryDates.has(selectedDate)`면 `{ exists: true, ...캐시 }`, 아니면 `{ exists: false }`.
   - `watch([selectedDate, diaryDates], loadSelectedDiaryExcerpt)`: 날짜가 집합에 있고 캐시가 없거나 `error`면 `fetchCalendarDiary(date)` 호출. 순번(`seq`) 가드로 늦게 온 응답 무시. 응답 검증은 `load()`(118행)와 같은 조건. 성공 → `ready`, 실패 → `error`.
   - `onDiaryChanged(payload)`: `deleted`면 집합에서 날짜 제거 + 캐시 삭제, 아니면 집합에 추가 + 캐시를 `{ status: 'ready', text, updatedAt }`로 갱신. 집합은 새 `Set`으로 교체(반응성). **저장할 때마다 목록 API를 다시 부르던 동작(`@changed="loadDiaryDates"`)은 이 로컬 갱신으로 대체한다**(자동 저장 5초마다 목록 GET이 나가던 낭비 제거). 페이로드가 없으면(방어) `loadDiaryDates()`.
   - 새로고침 정합성: 툴바 `@refresh`와 `refreshWhenVisible()`(230–237행)에서 기존 `refreshAll()`과 함께 `diaryExcerpts.value = new Map(); loadDiaryDates()`를 호출하는 `refreshEverything()`을 만든다(다른 기기에서 쓴 일기를 반영).
   - `loadDiaryDates()` 결과에 없는 날짜의 캐시는 버린다.
   - 두 `DayPanel`(260·279행)에 `:diary="selectedDiary"` 전달.
   - `<DiaryDialog … @changed="onDiaryChanged">`.
8. **`DayPanel.vue`:**
   - prop `diary: { type: Object, default: () => ({ exists: false }) }`.
   - 58행 버튼: 이름 `diary.exists ? '일기 보기' : '일기 쓰기'`, `aria-describedby`는 카드가 있을 때 `integrated-calendar-diary-excerpt`.
   - 카드는 **`<header>` 안, `.integrated-calendar__panel-actions` 다음**에 둔다(95행 패널 그리드가 자식 2개를 전제하므로 새 형제를 만들지 않는다). `diary.exists && (status !== 'ready' || excerpt)`일 때만:
     - `<div class="integrated-calendar__diary-card" @click="emit('open-diary')">` — 포인터 편의용 클릭 영역(키보드 경로는 "일기 보기" 버튼 하나로 충분해서 탭 정지를 중복 만들지 않는다).
     - 캡션 "일기 · 마지막 저장 {formatDiarySavedAt(updatedAt, todayIso)}", 본문 `<p id="integrated-calendar-diary-excerpt">{{ diaryExcerpt(text) }}</p>`(`display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;`).
     - loading: 막대 2줄(`aria-hidden`), error: "일기 미리보기를 불러오지 못했습니다."
     - 배경 `--ic-surface`, 왼쪽 3px `--ic-accent` 띠, `cursor: pointer`, hover 시 테두리 `--ic-accent`. 버튼이 아닌 `div`라 전역 버튼 규칙이 닿지 않지만 `border-radius`는 `!important` 필요.
9. **개인정보:** 발췌 카드는 금액 숨김과 무관하게 본문을 보여 준다(현행 안내문과 같은 정책). 7장 리스크에 기록.

**3단계 테스트**
- 단위: `diaryInitialMode`(새 날, 빈 본문 저장 일기 → edit, 공백만 → edit, 내용 있음 → read, restored → edit, 로드 실패 → edit), `diaryExcerpt`(줄바꿈 정리, 이모지 경계에서 자르기, max 이하 그대로).
- e2e: 6.3절 3단계 열 + 6.4절 N5·N10.

---

## 6. 테스트 계획

### 6.1 실행 명령

- 빌드: `cd frontend && npm run build`
- 단위: `cd frontend && npm run test:unit` (`node --test tests/unit/*.test.js`)
- e2e(별도 vite 포트, 보고서·결과물은 저장소 밖):
  ```bash
  # Git Bash
  cd frontend && npx vite --host 127.0.0.1 --port 5193 --strictPort   # 백그라운드로 실행
  cd frontend && E2E_BASE_URL=http://127.0.0.1:5193 E2E_START_LOCAL_SERVER=0 \
    npx playwright test e2e/integrated-calendar.spec.js --config playwright.config.js \
    --reporter=line --output "$TEMP/calen-diary-e2e"
  # 끝나면 vite 종료
  ```
  PowerShell: `$env:E2E_BASE_URL='http://127.0.0.1:5193'; $env:E2E_START_LOCAL_SERVER='0'; npx playwright test e2e/integrated-calendar.spec.js --config playwright.config.js --reporter=line --output "$env:TEMP\calen-diary-e2e"`
  - `--reporter=line`으로 HTML 보고서(`playwright-report/`)를 만들지 않는다.
  - 대안(포트 없이 빌드본): `npm run build` 후 `E2E_CALENDAR_STATIC_BUILD=1 E2E_BASE_URL=http://127.0.0.1:5193 E2E_START_LOCAL_SERVER=0 npx playwright test …`(`e2e/fixtures/calendarPersonalization.js` 28–39행이 `dist/`를 라우팅으로 서빙).
  - 일기만 빠르게: `-g "diary"`. 단계 완료 시에는 파일 전체를 두 프로젝트(`chromium-desktop`, `chromium-mobile`)로 돌린다.
- 회귀로 반드시 통과해야 하는 기존 스펙: `e2e/integrated-calendar.spec.js` 전체(일기 외 테스트 포함 — DayPanel·워크스페이스를 건드리므로), `e2e/modal-theme.spec.js`, `e2e/app-theme-audit.spec.js`, `e2e/mobile-usability.spec.js`, 단위 `tests/unit/calendarDiary.test.js`·`integratedCalendarView.test.js`·`integratedCalendarCore.test.js`.

### 6.2 단위 테스트 (`tests/unit/calendarDiary.test.js`에 추가)

기존 3개 테스트는 그대로 둔다. 4.1절 함수마다 `test(...)` 하나 이상. 예시 데이터는 지어낸 값만(예: `{ id: 7, title: '아침 커피', amount: 4500, entryTime: '08:10', paymentMethodName: '카드' }`).

### 6.3 기존 e2e 변경 매핑 (시나리오는 하나도 빠지지 않는다)

모의 서버 보강(1단계에서): `mockCalendar` 옵션에 `diary = null` 추가(goto 전에 `state.diary` 설정 → 처음부터 일기 날짜 집합에 포함), `state.emptyDay` 플래그(참이면 `day/ledger`, `day/places`, `day/travel-records`가 `[]`), `state.nativeDialogs` 카운터(`page.on('dialog', d => { state.nativeDialogs++; d.dismiss() })`).

| 기존 테스트(행) | 1단계 | 2단계 | 3단계 |
|---|---|---|---|
| 409 감지·로컬 유지(156) | 대화상자 이름 `/2월 15일 목요일 · 일기/` | — | 버튼 이름 "일기 쓰기" |
| 5초 강제 저장(176) | 이름 변경 | — | "일기 쓰기" |
| 읽기 실패 시 복구·저장소 거부 경고(189) | 이름 변경, 배너 문구 동일 | — | "일기 쓰기" |
| 잠기지 않은 초안만 삭제(204) | 이름 변경 | — | "일기 쓰기" |
| 잠긴 초안 유지(217) | 이름 변경 | — | "일기 쓰기" |
| 미리보기 금액 숨김·HTML 미렌더(234) | 이름 변경만('연결 미리보기'는 1단계에서 아직 유지) | '연결 미리보기'가 사라지므로 칩 기준으로 바꾼다: 칩 "‘거래’ → 가계 기록"과 "‘삭제’ → 사용할 수 없는 기록" 존재, 대화상자 텍스트에 "12,345" 없음, 대화상자 안 `img` 0개(거울 포함) | 읽기 모드에서 원래 단언 복원: "일기 보기" → `.diary__linked` "거래" 클릭 → "금액 숨김" 보임, `.diary__preview`에 "12,345" 없음, `.diary__text img` 0개, "삭제" 구간 포커스 → "기록을 사용할 수 없습니다." |
| 연결 enum·지연 저장 중 새 입력 유지(249) | "지금 저장" 클릭 → `page.clock.fastForward(701)`로 교체(두 번 모두). 연결 절차는 1단계에선 기존 select 유지 | 연결 절차 교체: 범위 선택(`setSelectionRange` + `select` 이벤트) → "기록 연결" → `getByRole('menuitem', { name: /분할 거래.*30,000/ })`, `/여행 원본/`, `/서울 장소 · 별도 방문/`. 마지막 단언 "가계 포커스 → 기록 미리보기"는 칩 `getByRole('listitem').filter({ hasText: '기록 미리보기' })` 존재로 교체 | "일기 쓰기" |
| visual review screenshots(636) | 변경 없음 | — | 선택: 일기 대화상자·발췌 카드 스크린샷 2장 추가(`info.outputPath`, 저장소 밖) |

> 3단계에서 상태가 이미 있는 테스트(234행)는 일기 날짜 집합에 넣기 위해 `mockCalendar(page, { diary })`로 바꾸거나, `state.diary` 설정 뒤 `reload(page)`(3단계에서 툴바 새로고침이 일기 날짜도 다시 읽음)를 호출한다. 어느 단계에서든 **금액 비노출, HTML 미렌더, 사용 불가 기록 표시** 세 가지는 검증되어야 한다.

### 6.4 신규 e2e (`integrated-calendar.spec.js`의 일기 테스트 근처에 추가, 두 프로젝트 공통이 기본)

| ID | 이름 | 절차와 단언 |
|---|---|---|
| N1 | diary autosave status and complete | "일기 쓰기" → 대화상자 → `.diary-status` "자동 저장" → `fill('오늘은 공원을 걸었다')` → "저장 대기…" → `clock.fastForward(701)` → `/저장됨 \d{2}:\d{2}/` → "완료" → 대화상자 사라짐, `state.diary.text` 일치, 포커스가 상세 패널 일기 버튼으로 복귀, "지금 저장" 버튼 0개 |
| N2 | diary links via the selection action | `importedPlace` 상태 → 본문 입력 → 범위 선택 → "기록 연결"(이전에는 비활성 확인) → 메뉴 항목 3종 표시·아이콘·금액 → 하나 선택 → 칩 1개, 거울 `mark.diary-mirror__link` 텍스트가 선택 범위와 같음 → 같은 기록은 메뉴에서 "연결됨"·`aria-disabled` → 키보드 경로: textarea에서 Shift+←로 선택 → Tab → Enter → ↓ → Enter → 칩 2개 → 저장 후 `state.diaryWrites.at(-1).links` 종류 확인 |
| N3 | diary mirror stays aligned | 40줄(긴 줄 포함) 본문 + 링크 2개 → `mirror.textContent`가 본문(+`\u200b`)과 같음, `|scrollHeight 차| ≤ 1` → textarea를 끝까지 스크롤 → `mirror.scrollTop === textarea.scrollTop` → 뷰포트 폭 변경(데스크톱 1440→1000) 후에도 scrollHeight 차 ≤ 1 |
| N4 | diary unlinks via a chip | 링크 있는 일기 편집 → 칩 호버 시 해당 `mark[data-active]` → ✕ → 칩·mark 사라짐 → 포커스가 남은 칩 또는 "기록 연결" → 자동 저장 페이로드 `links` 길이 감소 |
| N5 | diary opens in read mode then edits | `mockCalendar(page, { diary })` → "일기 보기" → textarea 없음, `.diary__text` 표시, "수정"에 포커스 → 연결 구간 클릭 → 미리보기 → Esc → 미리보기만 닫힘(대화상자 유지) → "수정" → textarea 포커스·값 일치. 별도 케이스: 일기가 없는 상태(`diary` 미지정)로 열면 "수정" 버튼 없이 바로 textarea, 빈 본문으로 저장된 일기(`text: ''`, `version: 0`)도 바로 textarea |
| N6 | diary delete uses the in-app confirm | 일기 있음 → "일기 삭제" → `alertdialog` "일기를 삭제할까요?" → "취소" → 대화상자 유지·DELETE 없음 → 다시 → "삭제" → 대화상자 닫힘, `state.diary === null`, 버튼 "일기 쓰기", `state.nativeDialogs === 0`. 일기 없는 날엔 "일기 삭제" 0개 |
| N7 | diary hides linking when the day has no records | `state.emptyDay = true` → `reload(page)` → 대화상자 → "기록 연결" 0개, "이 날짜에 연결할 수 있는 내 기록이 없습니다." 표시 |
| N8 | diary mobile layout fits the viewport (mobile 프로젝트만) | 390×844: 대화상자 박스 = 뷰포트, `document.documentElement.scrollWidth ≤ 390`, 대화상자 `scrollWidth ≤ clientWidth` → `setViewportSize(390×480)`(키보드 근사) → "완료" `boundingBox().y + height ≤ 480`, textarea 높이 ≥ 96px, 도구줄 버튼 보임 → 칩이 많아도(링크 4개) 가로 넘침 없음(칩 목록 자체만 스크롤) |
| N9 | diary themes keep contrast (default·toss 반복) | 링크 있는 일기 편집 모드: textarea `backgroundColor === 'rgba(0, 0, 0, 0)'`, 편집기 래퍼 배경 불투명, `mark` 배경 불투명 → `expectTextContrast`(e2e/fixtures/contrast.js): 제목, 상태 칩, "완료", "일기 삭제", 칩 본체, 메뉴 항목, 읽기 모드 `.diary__linked` ≥ 4.5 |
| N10 | day panel shows the diary excerpt | `mockCalendar(page, { diary: { …, text: '아침에 동네 빵집에서 커피를 마셨다.\n\n오후에는 공원을 걸었다.' } })` → `openDayPanel` → "일기 보기", 카드에 정리된 발췌(줄바꿈 → 공백), 마지막 저장 시각 → 다른 날(2/16) 선택 → 카드 없음·"일기 쓰기" → 2/15로 돌아오면 GET 재호출 없음(캐시) → 대화상자에서 수정·저장 → 닫은 뒤 카드가 새 본문(추가 GET 없이) → 삭제 후 카드 사라짐 |

모든 신규 테스트 끝에 `expect(state.errors).toEqual([])`.

### 6.5 시각 확인 (수동)

`chromium-desktop`에서 라이트/다크 × (편집·메뉴 열림·읽기) 3장, `chromium-mobile`에서 라이트/다크 × (편집 844·편집 480·읽기) 3장, 상세 패널 발췌 카드 1장. 저장 위치는 `--output` 폴더(저장소 밖). 확인 항목: 거울 강조가 글자와 정확히 겹치는가(줄 끝 줄바꿈, 한글 `keep-all` 줄바꿈, 이모지), 다크에서 textarea가 투명하고 래퍼 배경이 보이는가, 둥근 모서리, 위험 버튼 색, 푸터가 보이는가, InfoTip 말풍선이 잘리지 않는가.

---

## 7. 리스크와 비범위

### 7.1 리스크와 대응

| 리스크 | 대응 |
|---|---|
| 거울 레이어 정렬 어긋남(폰트 로딩, 스크롤바, `keep-all`, 템플릿 공백) | 계산 스타일 복사 목록 고정, `scrollbar-gutter: stable`, `clientWidth` 기반 폭, render 함수, 끝 `\u200b`, ResizeObserver·fonts·테마 감시, e2e N3. 어긋나도 데이터에는 영향이 없다(표시 전용) |
| 전역 CSS가 textarea·버튼을 덮음(라이트 0,7,3 / 다크 0,12,2·0,4,2) | ID 부스트 규칙(2.5절) + e2e N9의 계산 스타일 단언 |
| 모바일 키보드 높이(실기기 iOS/Android 차이) | `visualViewport` 기반 높이·오프셋. Playwright는 짧은 뷰포트로만 근사(N8) — **실기기 확인은 자동화 불가**, 사용자 수동 확인 항목으로 남긴다 |
| 선택 추적: 터치에서 버튼을 누르면 textarea가 포커스를 잃음 | 포커스를 잃을 때 선택 스냅숏을 지우지 않음, `selectionchange`는 textarea가 활성일 때만 반영, 메뉴가 열린 동안 거울에 대기 범위 표시 |
| 자동 저장·초안·충돌 회귀 | 2.3절 함수 본문 불변 규칙, 기존 e2e 7개 시나리오 유지(6.3절) |
| ConfirmDialog를 `await`하는 동안의 경쟁(닫기 중 pagehide 등) | `persist()`가 먼저 실행된 뒤에만 확인을 묻는 현행 순서 유지 → 확인창이 떠 있는 동안 페이지가 닫혀도 로컬 초안은 이미 저장됨 |
| `ConfirmDialog` 제목 id 고정 | 일기 대화상자가 열린 동안 워크스페이스의 일정 삭제 확인창은 열릴 수 없다(모달). 동시 표시 없음 |
| 발췌 카드가 일기 본문을 상시 노출 | 금액 숨김은 금액 전용이라는 현행 정책과 같다. 화면 공유 시 노출 가능성은 InfoTip 문구로 안내. 숨김 토글은 비범위 |
| `changed` 로컬 갱신으로 목록 재조회를 생략 | 툴바 새로고침·창 포커스에서 `loadDiaryDates()`를 다시 부르므로 다른 기기 변경도 반영된다 |
| 저장된 빈 본문 일기 | 서버는 일기로 취급(달력 점 표시). 읽기 모드 대신 편집기로 열고 카드는 그리지 않는다. 자동 삭제하지 않는다(동작 변경 금지) |
| IME 조합 중 Esc | 현행처럼 `close()`가 "입력 중인 문자를 완성한 뒤 닫아 주세요."로 거부. 공용 Esc 스택은 고치지 않는다 |

### 7.2 비범위 (이번에 하지 않음)

- 백엔드 목록 API에 발췌 필드 추가(프론트 캐시로 충분, API 형식 변경 금지).
- 읽기 모드에서 연결 원본 화면으로 이동하는 버튼(워크스페이스 `open-*-source` emit 연결이 필요 — 후속).
- 서식(굵게·목록), 이미지 첨부, 일기 검색.
- 편집 → 읽기 되돌리기 버튼, 모바일 뒤로가기의 단계별 동작.
- `integratedCalendarEscape.js`의 IME `isComposing` 처리.
