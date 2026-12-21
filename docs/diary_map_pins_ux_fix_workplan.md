# Diary map pins — UX fix + place search work order

Written 2026-12-21 · base commit `b7008aee` (feat: add diary map pins…) · scope: `backend/` + `frontend/`
Audience: the implementer. Follow this document; where it is silent, the original spec `docs/diary_map_pins_workplan.md` still applies.

User complaint (verbatim): "일단 지도 핀 찍기가 너무 나쁘다. 그리고 수정도 나쁘고 작성하는 게 조금 불편하다. … 지도의 검색이 잘 작동하지 않는다. 예를들어 메가박스 홍대점 이렇게 쳐도 후보도 안나오고 지도에서도 안잡힌다. 그냥 직접찍으라고 한다."
User decision: place search uses the **Kakao Local keyword search API**, with the existing Nominatim search as the fallback when no key is configured.

---

## 0. Rules (read first)

### 0.1 Invariants carried over unchanged from `docs/diary_map_pins_workplan.md` §0

1. Pins are saved atomically with the diary `PUT` and use the same path as typed text: `applyPinChange` → `changed()` → 700 ms debounce / 5 s max → `flush()`. **Do not edit** `persist`, `schedule`, `changed`, `onInput`, `flush`, `load`, `restoreDraft`, `resolveConflict`, `removeDiary`, `close`, `pageHide`, `applyPinChange`, or the mount/unmount hooks in `DiaryDialog.vue`. That keeps the IME guard (`composing`), the localStorage drafts with Web Locks, the 409 handling and the keepalive flush as they are.
2. Pin names never reach a Leaflet HTML API (`bindTooltip`, `bindPopup`, `L.divIcon({ html })`). DivIcon `html` holds only digits, `A`–`O`, `+` or `AI`. Names go into `aria-label` via `setAttribute`. No `v-html`.
3. Place records (`RecordPlace` / `PlaceVisit`) are never deleted or modified by pin delete, uncheck, rename, move or undo.
4. Amount privacy: `privacyBlocked` → no map, no map button. `privateNewSession` → map is usable, but day records, links and ledger-to-AI are hidden (table in spec §2.7). Search **is allowed** in `privateNewSession` because it sends no ledger data.
5. 30 pins per diary, 60 code points per name, links count toward the existing 100.
6. **The AI never supplies coordinates.** The model output schema stays name-only. The new search lookups use the **place name only** and produce *candidates the user must confirm* (alternatives), never a confirmed `location`.
7. No secrets, queries, names or coordinates in logs. Log only error codes, HTTP status numbers, provider names and elapsed times.
8. No DB connection may be held during an external call (`@Transactional(propagation = NOT_SUPPORTED)`, or no transaction at all).

### 0.2 Superseded rules (this work order changes them on purpose)

| Old rule (spec §) | New rule |
| --- | --- |
| §0.9 "외부 지오코딩·검색을 쓰지 않는다", §6.3 non-scope, §8 Q8 | The diary map now has an external **place search** (Kakao Local keyword search, falling back to the existing Nominatim search). Only the typed query and, optionally, a coarse map center go out (§4.2). The AI path sends only the place name. |
| §0.4 "application.yml: 새 환경변수 자리표시자를 추가하지 않는다" | Add exactly two placeholders, `KAKAO_LOCAL_REST_API_KEY` and `KAKAO_LOCAL_BASE_URL`, and wire them through every env surface (§4.6). |
| §2.4 inline delete confirmation | Delete is immediate, with an undo bar (§3.5). |
| §8 Q3 map open by default on desktop | The map opens by default only when the diary already has pins, or when the user last left it open (§3.8). |

### 0.3 Repository gotchas

- `frontend/src/style.css:33500-33505` applies `.app-shell *, [role="dialog"] * { border-radius: 0 !important }`. This is why markers render as **squares** (screenshot 4). Every rounded shape inside the diary needs the boost selector `html body .app-shell .integrated-calendar .X:not(#ic-diary-boost) { border-radius: … !important }`. Do not edit `style.css`.
- Use the boost-selector pattern for all colours, as in `DiaryMapPane.vue:325-363`. Use `--ic-*` tokens only. Do not use the class names `.chip`, `.badge`, `.tag`, `.modal*`, `.dialog` or `.button--primary`, and do not use `<section>`. New class prefixes: `diary-map__`, `diary-pin`, `diary-search__`, `diary-suggest`.
- Touch targets are ≥ 2.75rem. The only exceptions are map markers (2.25rem hit area), because the list offers the same actions.
- Run backend tests **per package**; running the whole suite runs out of memory (§6.1).
- On Windows PowerShell 5.1, some `scripts/verify-*.ps1` call `[System.IO.Path]::GetRelativePath`, which does not exist there, and crash. Run them with `pwsh` (7+) if it is installed. Otherwise record "not runnable on PS 5.1". Do not fix the scripts.
- Commit only when the user asks. Work on `main` and stage only the task files with `git add <path>` (never `-A` or `.`). Leave untracked noise alone (`.codex*`, `artifacts/`, `backend/build-*`, …).
- Never use real personal data in tests or docs. Use invented values ("동네 빵집", "메가박스 홍대점", 37.5665/126.9780).

---

## 1. Problem analysis (code-referenced)

### 1.1 Placing pins ("핀 찍기가 너무 나쁘다")

| # | Problem | Evidence |
| --- | --- | --- |
| P1 | The main add action is "지도 가운데에 핀 추가". The user has to pan the map until its center sits on the spot, press the button, and then type a name in a form that appears **below the tools, away from the map**. | `DiaryMapPane.vue:94` `addAtCenter`, `:266` button, `:272-281` form below the tools |
| P2 | Clicking the map *does* open the same form (`onMapClick` → `openNewPin`, `:160-163`), but nothing on screen says so. The only hint is the empty-list copy and an sr-only center hint. The draft marker is a dashed **square** (global radius override), so it looks like a rendering glitch (the dashed box in screenshot 4). | `DiaryMapPane.vue:105` draft ghost; `DiaryMapCanvas.vue:192-194`; `style.css:33505` |
| P3 | **Search failure root cause.** No external place search is wired into the diary at all. The only search is "내 장소에서 찾기", which calls `GET /api/record-map/overview?q=` (`api.js:659`, `DiaryMapPane.vue:120-134`). That is a `LIKE` over the user's own `RecordPlace` rows, so a store the user has never recorded (메가박스 홍대점) can never be found. This was a deliberate earlier decision (spec §0.9, Q8). The repo's one external search, `RecordMapLocationSearchService` (Nominatim), was excluded, and it is weak for Korean POIs anyway: one request per 1.2 s globally (`:53-55`), and Nominatim's policy forbids autocomplete. | `api.js:659`, `RecordMapLocationSearchService.java:24-71` |
| P4 | The `v-model` on the search input does not update during IME composition (Vue skips `input` events while composing). Search-as-you-type is therefore one Hangul syllable behind: "메가박스 홍대점" searches "메가박스 홍대" until the user presses space. | `DiaryMapPane.vue:285`, `:111` |
| P5 | **AI suggestions end in "직접 찍기".** `DiaryPlaceResolver.resolveOne` only uses the linked travel record, the day's records, or a same-named own place. Otherwise it returns `new Resolution(null, List.of())` (`DiaryPlaceResolver.java:80`). The card then says "위치를 모릅니다. 지도에서 정해 주세요." and offers only "지도에서 위치 찍기 / 지도 가운데로 정하기". | `DiaryPlaceResolver.java:57-81`, `DiaryPlaceSuggestions.vue:274-277` |
| P6 | The map is small (≈ 350 × 240 px): the frame is `clamp(12rem, 38dvh, 20rem)` inside a `minmax(17rem, 22rem)` column. | `DiaryMapCanvas.vue:166`, `DiaryDialog.vue:515` |
| P7 | Marker styling. Markers are squares (radius override). Selected markers are off-palette purple `#7a1fa2`. Ghost kinds are hard to tell apart. Marker 1 is half hidden under the attribution in screenshot 4. A permanent center crosshair is drawn in edit mode, even though it only matters for the center buttons. | `DiaryMapCanvas.vue:156,171-174,186-195` |
| P8 | Double-click zoom is on, so the first click of a double click also opens a new-pin form. | `DiaryMapCanvas.vue:115` `doubleClickZoom: true` |

### 1.2 Editing pins ("수정도 나쁘고")

| # | Problem | Evidence |
| --- | --- | --- |
| E1 | **The map scrolls away from the list.** The head, map, tools, forms, panels, AI region and list all share one scroll container (`.diary-map { overflow: auto }`). Once the list is scrolled into view, the map is gone (screenshot 3), yet "위치 옮기기" and "가운데로 옮기기" need the map. | `DiaryMapPane.vue:320`; screenshot 3 |
| E2 | Each pin card is a wall of buttons. It has up to 4 lines (name/source, link line, checkbox, status sentence) plus "지도에서 보기" and a full-width `<details>` "편집" that expands to 5 more buttons. Rename and delete confirmation open further panels inside the card. Each card is about 200–330 px tall in a 22rem column. | `DiaryPinList.vue:76-138` |
| E3 | Rename takes 4 steps (편집 → 이름 수정 → type → 저장). Move takes 편집 → 위치 옮기기 → scroll up to a map that is out of view → click. "가운데로 옮기기" also needs a pan first. | `DiaryPinList.vue:106-116`, `DiaryMapPane.vue:203-204` |
| E4 | Delete takes 편집 → 삭제 → inline confirm → 삭제. Several menus can be open at once: `closeMenu` closes only the clicked `<details>`. Screenshot 3 shows pin 2's menu open while pin 1's confirmation is showing. | `DiaryPinList.vue:42,59-66`; screenshot 3 |
| E5 | Clicking a marker calls `scrollIntoView` on the row. Because the row and the map share a scroll container, this scrolls the map out of view. | `DiaryMapPane.vue:174-180` |
| E6 | "본문에 연결" needs a text selection made in the editor first. Otherwise it is disabled and the only explanation is a `title`. On phones (step layout) the editor is hidden, so linking from the map is impossible and the copy sends the user back to the editor's link menu. | `DiaryPinList.vue:72,82-88` |
| E7 | Long status sentences ("장소 기록에 추가됨 · 지우려면 장소 기록 화면에서 삭제하세요.") add a line to every saved pin. | `DiaryPinList.vue:97-100`, `diaryPins.js:58-61` |

### 1.3 Writing comfort ("작성하는 게 조금 불편하다")

| # | Problem | Evidence |
| --- | --- | --- |
| W1 | On desktop the map column **always** opens, and the dialog widens from `wide` (46rem) to `split` (76rem), even for a brand-new diary without pins. Leaflet, tiles and the candidates request load before the user has typed anything. | `DiaryDialog.vue:79` `mapOpen = ref(wideAssist && !compact)` |
| W2 | **The map toggles while typing.** The resize watch re-opens the map whenever media queries change. On tablets and landscape phones the virtual keyboard pushes the height below 30rem, so `compactDiary` flips and the layout goes column → step → column with the map **forced open**. The editor width jumps mid-sentence. | `DiaryDialog.vue:374-379`, `compactDiary` query `:75` |
| W3 | Opening the AI panel silently sets `mapOpen = false`. When the user closes the AI panel, the map does not come back, so they have to re-open it by hand. | `DiaryDialog.vue:332` |
| W4 | Opening the new-pin form, an error or a panel inserts blocks **above** the list and below the map, so the content the user was looking at moves. | `DiaryMapPane.vue:270-313` |
| W5 | On phones, linking a pin to text means: 일기로 → select text → ‘기록 연결’ → pick the pin. There is no way to link from the map view. | `diaryPins.js:56` `linkStepHint` |

What is **not** a problem, and must stay as it is: pin changes are refused during IME composition (`applyPinChange` → `refuseComposing`), autosave timing, and the draft/conflict path.

---

## 2. Target design (decisions, not options)

### 2.1 Map pane anatomy (edit mode)

```
┌ 일기 지도 (i)               핀 2 / 30   [✕] ┐  head (step layout: [← 일기로] first)
│ [🔍 가게·장소 이름 (예: 메가박스 홍대점)    ] │  combobox "장소 검색"            ┐
│ ┌─────────────────────────────────────────┐ │                                    │ pinned block
│ │ ┌ results overlay (when open) ────────┐ │ │  overlays the top of the map      │ (does not scroll)
│ │ │ 이날 기록 · 내 장소 · 지도 검색 groups │ │ │                                    │
│ │ └─────────────────────────────────────┘ │ │                                    │
│ │  map: ① ② pins, Ⓐ Ⓑ results, (+) draft  │ │  draft / placing bar overlays     │
│ └─────────────────────────────────────────┘ │  the top of the map               │
│ 지도를 누르면 그 자리에 핀을 놓을 수 있습니다.  │  hint line                         ┘
├─────────────────────────────────────────────┤
│ ‘메가박스 홍대점’ 핀을 삭제했습니다. [되돌리기] │  undo bar (sticky top of scroll area)
│ [이날 기록에서 추가 3] [✦ AI로 장소 찾기] (i)   │  tools row
│ (day-records panel / AI cards when open)     │
│ ① 메가박스 홍대점   지도 검색  🔗  [⋯]        │  compact rows
│    ☐ 장소 기록에도 추가                        │
│ ② 동네 빵집        직접 추가  [연결] [⋯]      │
└─────────────────────────────────────────────┘  scroll area
```

- The **pinned block** (head, search, map frame, hint) never scrolls. Everything else is in a child scroll container `.diary-map__scroll` (`overflow: auto; overscroll-behavior: contain; min-height: 0; flex: 1 1 auto`). The pane root becomes `display: flex; flex-direction: column; overflow: hidden`.
- Short screens (`@media (max-height: 44rem)`): the root goes back to `overflow: auto` and the block is no longer pinned (`.diary-map__scroll { overflow: visible }`). The map frame shrinks to `12rem`.
- Map frame height: column layout `clamp(13rem, 36dvh, 21rem)`; step layout `clamp(14rem, 44dvh, 24rem)`.
- Column widths (`DiaryDialog.vue` grid, presentation only): `map-editor` → `minmax(19rem, 25rem) minmax(0, 1fr)`; `map-editor-assist` → `minmax(18rem, 22rem) minmax(24rem, 1fr) minmax(20rem, 24rem)`. At 1280 px: 18 + 24 + 20 = 62rem < 78rem, so the editor keeps ≥ 24rem.
- Read mode: no search, no hint, no tools, no draft. Rows show number, name, source and link icon only.

### 2.2 One search box (fixes P3, P4)

- Component `DiaryPlaceSearch.vue`, implementing the **ARIA 1.2 combobox with a listbox popup**.
  - Input `id="diary-place-search"`, `role="combobox"`, accessible name **"장소 검색"** (`<label class="sr-only" for>`), placeholder **"가게·장소 이름 (예: 메가박스 홍대점)"**, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls="diary-place-search-list"`, `aria-activedescendant`. Font size `1rem` (iOS zoom guard). `autocomplete="off"`, `enterkeyhint="search"`.
  - Read the raw value from `@input` (`event.target.value`), **not** `v-model`, so the composing syllable is included (P4). The Enter key is ignored while `event.isComposing || keyCode === 229`.
- Three result groups in one listbox (`role="listbox"`, name "장소 검색 결과"). Each group is `role="group"` with a visible label:
  1. **"이날 기록"**: the already loaded day candidates (`parseCandidates`) filtered client-side by `similarName(query, name)` or `name.includes(query)`. Maximum 5, no request. Hidden when `hideAmounts`.
  2. **"내 장소"**: the existing `searchMyRecordPlaces(q)`. Maximum 5.
  3. **"지도 검색"**: the new `searchDiaryPlaces(q, { near, submit })` (§4.2). Maximum 10. Under the group, a credit line `.diary-search__credit` reads **"검색: 카카오"** or **"검색: OpenStreetMap"** from `response.provider`.
- Timing: query < 2 code points → close the list and show hint **"두 글자 이상 입력해 주세요."** (only after the user has typed). Otherwise debounce **300 ms**, abort the previous `AbortController`s, and run groups 2 and 3 in parallel with `Promise.allSettled`. Each group has its own state (loading / ready / empty / error), so one failing group does not hide the others. An in-component LRU of 20 `query+near → results` avoids refetching on backspace.
- Nominatim mode: when the server answers `submitRequired: true`, the 지도 검색 group shows hint **"Enter를 누르면 지도에서 찾습니다."** and a button **"지도에서 찾기"**. Enter (when no option is active) or the button repeats the request with `submit=true`.
- Dedupe: drop a 지도 검색 result when a shown 이날 기록 / 내 장소 result has `sameName(a, b) && distanceMeters ≤ 150`.
- Each option is `role="option"`, `id="diary-search-opt-{n}"`, `data-result-key`, `data-group="day|mine|search"`, class `.diary-search__option`. Its content is a letter badge (`A`–`O`, the same letter as the map marker), the name (bold), and a muted line `{category} · {address}` (지도 검색), `{region}` (내 장소) or `[여행] 10:30` (이날 기록). Accessible name: `"{name}, {secondary}, {groupLabel}"`.
- Keyboard: ↓/↑ moves the active option (wrapping, skipping group labels), Home/End, Enter selects the active option, Esc closes the list (registered with `pushEscape` while the list is open), and a second Esc clears the input. Tab leaves and closes.
- Map link: while results are shown, the canvas draws them as result markers. The active option's marker gets `data-active="true"` and is panned into view (`map.panInside(latlng, { padding: [24, 24] })`). When a new 지도 검색 result set arrives and **none** of its points is inside the current view, the map fits to the results (`fitBounds`, padding 24, `maxZoom: 15`, `animate: !reducedMotion`). Clicking a result marker is the same as selecting that option.
- **Selecting a result** depends on the current mode:
  - Normal: **add the pin immediately** with the result name and coordinates, `source` = `SEARCH` (지도 검색) / `MY_PLACE` (+ `RECORD_PLACE`, id) / `DAY_RECORD` (+ kind, id). Then clear the input, close the list, `canvas.focusPin(newId)`, announce, and show the undo bar "‘{name}’ 핀을 추가했습니다. [되돌리기]". Focus stays in the search input so the next search can follow.
  - Move mode (§2.4): move the pin to the result's coordinates. Undo is available.
  - Suggestion placing mode: accept that AI card at the result's coordinates (`suggest.acceptAt(key, point)`).
- Status line (sr-only `role="status"`): **"검색 결과 {n}곳"**, or the group errors.
- Privacy disclosure: an sr-only description linked with `aria-describedby`, plus the visible footer of the open list: **"검색어와 대략적인 지도 위치만 장소 검색 서비스로 보냅니다. 일기 내용은 보내지 않습니다."**

### 2.3 Click or tap to drop (fixes P1, P2, P8)

- In edit mode, with nothing else active, a map click creates a **draft** (UI state only; not in `pins`, so nothing is saved). A dashed `+` marker appears at the click point, and the **draft bar** overlays the top of the map frame (`position: absolute; top: .5rem; left/right: .5rem; z-index: 650`):
  `[새 핀 이름: ____________] [핀 추가] [✕]` — a `role="group"` named **"새 핀"**, input label **"새 핀 이름"** (`sr-only` label, placeholder **"장소 이름"**), primary button **"핀 추가"**, icon button `aria-label` **"취소"**.
- Name prefill, first match wins (then `input.select()` so typing replaces it):
  1. the name of a visible result, day candidate or AI ghost within **60 m** of the click;
  2. the current search query, if non-empty;
  3. the editor selection text (`text.slice(selection.start, selection.end)`), when it is single-line and 1–60 code points;
  4. empty.
- Enter (not composing) means 핀 추가; Esc (registered with `pushEscape`) means cancel. Another map click moves the draft and keeps the typed name. An empty name shows **"장소 이름을 입력해 주세요."** with `aria-invalid`.
- If the draft point is under the bar (within the top 72 px of the frame), `map.panBy([0, -80])` so the marker stays visible.
- Desktop (`pointer: fine`): focus the name input. Touch: also focus it, because the bar sits at the *top* of the map and so stays above the keyboard.
- `doubleClickZoom: false` in edit mode (`true` in read mode). Zoom stays available through the +/− control, the scroll wheel and pinch.
- **Keyboard alternative:** the map container (`tabindex="0"`) handles `keydown` Enter/Space **only when `event.target === container`** (not a marker): it opens a draft at `map.getCenter()`. The center crosshair shows only when `placing` is set or the container has `:focus-visible`. New canvas label: **"일기 지도. 화살표 키로 이동하고 +, - 키로 확대·축소합니다. Enter를 누르면 지도 가운데에 핀을 놓습니다."**
- The hint line under the map (edit mode only): **"지도를 누르면 그 자리에 핀을 놓을 수 있습니다."**
- Remove the "지도 가운데에 핀 추가" button and the "내 장소에서 찾기" button and panel (both are replaced by the search box). Remove `centerHint`.

### 2.4 Moving pins (fixes E1, E3)

- **Drag:** in edit mode markers are `draggable: true` with `autoPan: true`. `dragend` → `move-pin`, which commits through `apply` and shows undo "‘{name}’ 핀 위치를 옮겼습니다. [되돌리기]". If the pin is LINKED, append " 장소 기록의 위치는 바뀌지 않습니다." to that message (replaces the old `infoNote`).
- **Non-drag alternative (required):** row menu "위치 옮기기" starts move mode. The placing bar overlays the top of the map, `role="status"`: **"‘{name}’의 새 위치를 지도에서 누르거나 위에서 검색해 고르세요."** with button **"취소"**. A map click, map Enter (center, keyboard), or selecting a search result completes the move. Esc or 취소 ends move mode. Because the map is pinned, it is always visible when move mode starts.
- Remove "가운데로 옮기기" (it is covered by map Enter in move mode).

### 2.5 Compact pin rows and overflow menu (fixes E2–E7)

Row markup: `li.diary-pin[data-pin-id]` (keep `aria-current="true"` for the selected row). Two lines in edit mode, one line in read mode.

- **Line 1:** the number circle (`aria-hidden`); the name button `.diary-pin__name`, whose click selects the pin and flies the map to it (the old "지도에서 보기" becomes this click); the source text `.diary-pin__source` (직접 추가 / AI 추천 / 이날 기록 / 내 장소 / **지도 검색**); one **link slot** `.diary-pin__link`; and the overflow button `.diary-pin__more`.
  - Link slot, hidden when `hideAmounts`:
    - Linked: icon button (link icon), `aria-label` **"{name} 본문 위치 보기"** → `show-text`.
    - Not linked but linkable: small text button **"연결"**, `aria-label` **"{name} 본문에 연결"** → `link`. "Linkable" means one of two things. Either the editor has a selection and the layout is column, in which case the current selection is used. Or `nameLinkRange(text, links, pin.name)` (§5.1) finds the pin name verbatim in the text, unlinked and not overlapping another link. The second case also works in step layout (fixes W5/E6).
    - Otherwise nothing.
  - Overflow button: icon `more`, `aria-label` **"{name} 더 보기"**, `aria-haspopup="menu"`, `aria-expanded`.
- **Line 2 (edit only):** checkbox **"장소 기록에도 추가"** (`aria-label` "{name} 장소 기록에도 추가"), followed by one short muted state text:
  - pending → **"저장하면 장소 기록에 방문으로 추가됩니다."** (exact, unchanged)
  - linked → checkbox checked and disabled, text **"장소 기록에 추가됨"**, plus an sr-only description **"지우려면 장소 기록 화면에서 삭제하세요."** linked with `aria-describedby`
  - missing → checkbox hidden, text **"장소 기록에서 삭제된 방문입니다."**
  - inSource → checkbox hidden, text **"이미 장소 기록에 있는 방문입니다."**
- **Overflow menu** (`role="menu"`, `aria-label` **"{name} 핀 메뉴"**, `.diary-pin__menu`). It is an absolutely positioned popover inside the row (`.diary-pin { position: relative }`, menu `top: 100%; right: .5rem; z-index: 5`). It opens **upward** (`bottom: 100%`) when less than 14rem of the scroll container is left below the trigger. Only one menu is open at a time (`menuId` state). Arrow keys, Home and End move between items. Esc (via `pushEscape`) and Tab close it. When it closes, focus returns to the trigger. Items (`role="menuitem"` buttons):
  1. **"이름 바꾸기"**
  2. **"위치 옮기기"**
  3. Link item, hidden when `hideAmounts`: **"본문 위치 보기"** + **"본문 연결 해제"** when linked. Otherwise **"고른 글자 ‘{q}’에 연결"** when the editor has a selection (column layout), else **"본문 ‘{q}’에 연결"** when `nameLinkRange` finds the name. `{q}` is truncated to 12 chars + "…".
  4. **"삭제"** (danger colour)
- **Rename inline:** the name button is replaced in place by an input (label sr-only **"{name} 새 이름"**, value = name, `select()` on open) and two icon buttons **"이름 저장"** (check icon) and **"이름 바꾸기 취소"** (close icon). Enter (not composing) saves, Esc cancels. Validation error text goes directly below. If the pin is LINKED, an sr-only note reads "이름을 바꿔도 장소 기록의 이름은 바뀌지 않습니다.". Focus returns to the name button after save or cancel.
- **Delete:** immediate, then the undo bar (§3.5). Focus moves to the undo bar's **"되돌리기"** button.
- Marker click or Enter selects the row and scrolls **only the scroll area** (`row.scrollIntoView({ block: 'nearest' })`). The map is outside that container now, so it does not move. Focus goes to the row's name button.

### 2.6 Markers (fixes P7)

All markers are `L.divIcon({ className: 'diary-map__marker', html: '<span>{fixed text}</span>' })`. Colours come from tokens, which work because markers are descendants of `.integrated-calendar`. All rules use the boost selector with `border-radius: 50% !important`.

| Kind | `data-*` | Size (hit / visual) | Look | Text | aria-label |
| --- | --- | --- | --- | --- | --- |
| Pin | `data-pin-id` | 36 / 28 px | `--ic-accent` fill, 2px `--ic-surface` border, shadow | number | "핀 {n}: {name}" |
| Pin, selected | `+ data-selected="true"` | 40 / 34 px | ring `0 0 0 3px var(--ic-surface), 0 0 0 5px var(--ic-text)`, `zIndexOffset 1000` | number | same |
| Search result | `data-ghost="result" data-ghost-key` | 36 / 26 px | `--ic-surface` fill, 2px solid `--ic-text` border | `A`…`O` | "검색 결과 {letter}: {name}" |
| Result, active | `+ data-active="true"` | 36 / 32 px | `--ic-text` fill, `--ic-surface` letter | letter | same |
| AI suggestion | `data-ghost="suggestion"` | 36 / 26 px | `--ic-surface` fill, 2px **dashed** `--ic-accent` | `AI` (10px) | "AI 추천: {name}" |
| Day candidate | `data-ghost="candidate"` | 28 / 16 px | hollow, 2px `--ic-text-soft` | — | candidate label |
| Draft | `data-ghost="draft"` | 36 / 30 px | `--ic-accent-soft` fill, 2px dashed `--ic-accent` | `+` | `aria-hidden` |

- `iconSize` is the hit size and the inner `span` is centred at the visual size. `iconAnchor` is the centre.
- Attribution: `.leaflet-control-attribution` font `.625rem` and `bottom: 0; right: 0`. `fitBounds` padding `[32, 32]` keeps markers clear of it.

### 2.7 AI suggestions (fixes P5)

- The server now looks up unresolved suggestions by name (§4.4) and returns up to 3 **alternatives** with `origin: "SEARCH"`. The card shows **"지도 검색에서 찾은 위치입니다. 맞는 곳을 골라 주세요."** and the existing radio list `"{label} · {region}"`. The first option is preselected, its marker is the AI ghost, and **"핀으로 추가"** adds it (`source: 'AI'`, `sourceKind: null`, `sourceId: null`). The user confirms; nothing is added automatically.
- Cards that are still unknown keep **"위치를 모릅니다. 지도에서 정해 주세요."** with two buttons:
  - **"지도에서 위치 찍기"** — unchanged; placing mode.
  - **"지도에서 검색"** (`aria-label` "{name} 지도에서 검색") — new. It puts the suggestion name into the search box, runs the search immediately (no debounce) and sets placing mode `suggestion` for that card, so selecting a result accepts the card.
  - **Remove "지도 가운데로 정하기".**
- Move the long `SUGGEST_COPY.notice` paragraph into an `InfoTip` next to the AI button. Keep `#diary-suggest-notice` as sr-only text so `aria-describedby` still works.
- The "AI로 장소 찾기" button sits in the tools row (§2.1). Its region (`role="region"` "AI 장소 추천") shows only status, errors and cards.

---

## 3. Frontend behaviour details

### 3.1 State machine of the pane (`DiaryMapPane.vue`)

`interaction` is one of:

- `idle`
- `{ kind: 'draft', lat, lng, name, error }`
- `{ kind: 'move', id, name }`
- `{ kind: 'suggestion', key, name }`

Only one is active at a time. Starting one ends the others. Every non-idle state registers `pushEscape` (reuse `useEscapeWhile`) and is cleared when `editable` becomes false.

| Event | idle | draft | move | suggestion |
| --- | --- | --- | --- | --- |
| map click (point) | → draft(point, prefill) | move the draft point | commit move → idle | `suggest.acceptAt(key, point)` → idle |
| map Enter (center) | → draft(center) | move the draft point | commit move at center | accept at center |
| search select (result) | add pin | → idle, add pin | move to result → idle | accept at result → idle |
| Esc / 취소 | — | → idle | → idle | → idle |

### 3.2 Adding pins: one helper

`addPin(input, { origin })` builds the pin with `createPin` and `addPins`, then `commit` (via `apply`), then `selectedId = id`, `nextTick(() => canvas.focusPin(id))`, `live(C.liveAdded(name))` and `setUndo({ kind: 'add', pinId })`. At 30 pins: the error **"핀은 30개까지 남길 수 있습니다."** appears in the scroll-area message slot, and search options and the draft "핀 추가" button are disabled.

### 3.3 Linking

- `onLink(id)`:
  - Column layout with an editor selection → `linkPin({ range: selection })` (existing).
  - Otherwise → `range = nameLinkRange(text, links, pin.name)`, then `linkPin({ range })`.
  - Success announces "‘{name}’ 핀을 본문에 연결했습니다.". In column layout, `emit('show-text', id)` follows so the editor shows the underline. This calls `focusEditor(start, end)` through the dialog, which is intended: the user returns to writing.
- `hideAmounts` hides all link UI (unchanged rule).

### 3.4 Selection text for the draft prefill

Pass `selection` (already a prop) and `text`. In the pane, `selectionText = computed(...)` keeps the value only when it is single-line, trimmed, and 1–60 code points. It is used **only** to prefill the draft name and is never sent anywhere.

### 3.5 Undo bar

- `undo = { kind: 'remove' | 'move' | 'add', message, apply: () => ({ pins, links }) }`. Rendered as `.diary-map__undo` (`role="status"`, sticky `top: 0` in the scroll area) containing the message text and a button **"되돌리기"** (accessible name exactly "되돌리기").
- Lifetime: **no timer** (WCAG 2.2.1). It is cleared by the next successful `commit` that is not the undo itself, by mode change, by unmount, or by its ✕ button **"알림 닫기"**.
- `remove`: `restorePin({ pins, links, text }, removed)` (§5.1) puts the pin back at its original index with the same id and fields. Its link is restored only if `validateDiaryLink` passes **and** `text.slice(start, end)` equals the saved quote. Otherwise the message becomes **"본문이 바뀌어 연결은 되돌리지 못했습니다."**. Refused at 30 pins with the limit message.
- `move`: restore the previous lat/lng. `add`: `removePin` the added pin, which also removes a link if one was made.
- After a successful undo: live text **"되돌렸습니다."** and the bar clears.
- **Server consequence:** restoring a deleted pin that had `saveToPlace: true` after the delete was already saved re-sends it as a new pin. `DiaryPinRecords` then **reuses** the same-name place within 150 m and the same-day same-name visit, so no duplicate visit is created. A backend test asserts this (§6.1).

### 3.6 Scroll area order

1. Undo bar.
2. Message slot (`errorMessage` `role="alert"`, otherwise nothing).
3. Tools row.
4. Day panel (when open).
5. AI region.
6. Pin list.

Messages appear here and never push the map (fixes W4).

### 3.7 Phone (step layout, 390 × 844)

- Same anatomy. The head shows **"일기로"** (`data-modal-back`, unchanged).
- The results overlay is `max-height: min(18rem, 60%)` of the map frame.
- The overflow menu always opens upward when it would leave the visual viewport.
- The draft bar and placing bar overlay the top of the map, so the keyboard does not cover them.
- Linking works from the map view through name matching (§2.5). Remove `linkStepHint` from the list. Keep the copy only for the case where nothing is linkable (`'일기 화면에서 글자를 고른 뒤 ‘기록 연결’에서 핀을 고르세요.'`), shown once above the list when pins exist and none is linkable.

### 3.8 Dialog layout and map visibility (fixes W1–W3; `DiaryDialog.vue` presentation code only)

Replace `mapOpen` with two refs and a computed value:

```js
const mapWanted = ref(false)   // column layouts: the user's choice (persisted)
const mapStep = ref(false)     // step layouts: the separate map view is showing
const columnLayout = computed(() => wideAssist.value && !compactDiary.value)
const mapOpen = computed(() => columnLayout.value ? mapWanted.value : mapStep.value)
```

- `layoutState` stays `diaryWorkspaceLayout({ …, mapOpen: mapOpen.value, … })`. The pure function is unchanged.
- Preference key: `mapOpenKey(userId)` = `calen:diary-map:<encodeURIComponent(userId)>:open`, value `'1' | '0'`, wrapped in try/catch. It is written **only** by the head toggle and the pane's ✕ / "지도 닫기".
- Initial decision: add a separate watch, `watch(loading, (now, before) => { if (before && !now && !decided) { decided = true; mapWanted.value = pref === '1' || (pref !== '0' && pins.value.length > 0); if (mapWanted.value) mapMounted.value = true } })`. Do **not** touch `load()`.
- `toggleMap`:
  - Visible → hide. Column: `mapWanted = false`, write `'0'`. Step: `mapStep = false`. Then focus the toggle.
  - Hidden → `openMap({ persist: true })`. Then `mapPane.focusStart()`.
- `openMap({ persist })`:
  - If `layoutState.exclusive && assistOpen` → `assistOpen = false`.
  - Column: `mapWanted = true` (write `'1'` when `persist`). Step: `mapStep = true`.
  - `mapMounted = true`.
- `closeMap` (pane ✕ / 일기로) behaves like toggle-hide, with persistence in column layout.
- `showPin` and `findPlacesAfterDraft` call `openMap({ persist: false })`.
- `toggleAssist`: replace the line `if (layoutState.value.exclusive) mapOpen.value = false` with `if (!columnLayout.value) mapStep.value = false`. In column layouts the layout table already hides the map while the assist panel is open (exclusive), and closing the assist panel brings the map back (fixes W3).
- Resize watch: replace the whole body with `if (!columnLayout.value) mapStep.value = false`. **Never open the map automatically** (fixes W2). Going from step back to column restores the map automatically through `mapWanted`.
- `watch(privacyBlocked, b => { if (b) mapStep.value = false })`. `mapWanted` is untouched; the pane is `v-if`'d out anyway.
- The head toggle's `aria-expanded` stays `layoutState.showMap`.

---

## 4. Backend

### 4.1 New package `com.playdata.calen.calendar.pins.search`

| File | Role |
| --- | --- |
| `PlaceSearchProperties.java` | `@Component @ConfigurationProperties(prefix = "app.place-search") @Getter @Setter`. Fields (defaults): `kakaoRestApiKey = ""`, `kakaoBaseUrl = "https://dapi.kakao.com"`, `connectTimeout = 2s`, `readTimeout = 3s`, `cacheTtl = 10m`, `cacheEntries = 512`, `maxResults = 10` (clamp 1..15), `perUserPerMinute = 40`, `perUserPerDay = 400`, `maxConcurrent = 8`, `aiLookupsPerRequest = 4`, `aiLookupResults = 3`, `aiLookupBudget = 5s`, `providerCooldown = 5m`. `boolean kakaoConfigured()` → `!kakaoRestApiKey.isBlank()`. |
| `PlaceHit.java` | `public record PlaceHit(String key, String name, String address, String category, double lat, double lng) {}`. No URL, phone or provider id outside `key`. |
| `PlaceSearchResponse.java` | `public record PlaceSearchResponse(String provider, List<PlaceHit> results, boolean submitRequired) {}`. `provider` is `"KAKAO"` or `"NOMINATIM"`. |
| `PlaceSearchException.java` | `RuntimeException` with `code`, `HttpStatus status`, `Integer retryAfterSeconds`. Factories: `invalid()`, `rateLimited(seconds)`, `unavailable()`, `busy()`. |
| `KakaoLocalClient.java` | HTTP to Kakao (§4.3). `@Component`. A `protected RestClient createClient()` hook for tests, the same pattern as `DiaryAssistAiClient.createClient` (`DiaryAssistAiClient.java:99`). |
| `PlaceSearchRateLimiter.java` | Per-user counters with **no in-flight lock** (type-ahead aborts must not cause BUSY). `RedisStateService.increment(key, ttl)` when available, local `ConcurrentHashMap` windows otherwise (copy the pattern in `DiaryAssistRateLimiter.java:70-110`, without the `inFlight` set). Keys: `calen:place-search:rl:1m:<user>:<epochMinute>` (TTL 2 min) and `calen:place-search:rl:day:<user>:<yyyyMMdd KST>` (TTL 25 h). `void check(Long userId)` throws `rateLimited(remainingSeconds)`. Package-private constructor with `Clock` for tests. |
| `DiaryPlaceSearchService.java` | `@Service`, **no `@Transactional`**. `PlaceSearchResponse search(Long owner, String q, String near, boolean submit)` and `List<List<PlaceHit>> lookupNames(List<String> names)` (AI path, §4.4). |
| `DiaryPlaceSearchController.java` | Endpoint (§4.2). |

Dependencies of `DiaryPlaceSearchService`: `PlaceSearchProperties`, `KakaoLocalClient`, `RecordMapLocationSearchService` (the existing Nominatim search, reused unchanged), `PlaceSearchRateLimiter`, `MeterRegistry` (optional, `ObjectProvider`) and `Clock` (package constructor). It must **not** depend on any diary, ledger or record-map write type.

### 4.2 Endpoint `GET /api/integrated-calendar/diary/places/search`

- Controller: `@RestController @RequestMapping("/api/integrated-calendar/diary")`, `@GetMapping("/places/search")`. The literal path wins over `/{date}/…` patterns; add a test that proves it.
- Parameters:
  - `q` (required, string)
  - `near` (optional, `"lat,lng"`)
  - `submit` (optional boolean, default `false`)
- Auth: `@AuthenticationPrincipal AppUserPrincipal user` → `user.userId()`. GET, so no CSRF. Every response, errors included, is `Cache-Control: no-store`.
- Validation:
  - `q`: strip; 2–60 code points; no ISO control, bidi or zero-width characters (reuse `DiaryPinPolicy`'s forbidden-character check, or copy the regex). Otherwise 400.
  - `near`: two finite doubles. **Round to 2 decimals (HALF_UP)** on the server whatever the client sent. Drop it silently when outside the Korea box (lat 32.5–39.5, lng 123.5–132.5). A malformed `near` → 400.
- 200 body: `PlaceSearchResponse`.
- Error body: `{ "status": 400|429|503, "code": "PLACE_SEARCH_INVALID|PLACE_SEARCH_RATE_LIMITED|PLACE_SEARCH_UNAVAILABLE|PLACE_SEARCH_BUSY", "message": "…", "retryAfterSeconds": n? }`. 429 also sets the `Retry-After` header. Use a controller-local `@ExceptionHandler(PlaceSearchException.class)` plus `MissingServletRequestParameterException` and `MethodArgumentTypeMismatchException` → 400.
- Messages (exact):
  - invalid: **"검색어를 2~60자로 입력해 주세요."**
  - rate limited: **"장소 검색이 너무 잦습니다. 잠시 후 다시 시도해 주세요."**
  - unavailable: **"장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."**
  - busy: **"장소 검색이 몰려 있습니다. 잠시 후 다시 시도해 주세요."**

**Why the coarse map-center bias is sent (justification).** Diary place names are often chains ("스타벅스", "CU", "메가박스"). Without a reference point Kakao returns nationwide matches in arbitrary accuracy order, and the user's branch is usually not on the first page. With `x`, `y` and `sort=distance`, the branch nearest the area the user is looking at comes first, while specific queries ("메가박스 홍대점") still match only that place. What is sent is the center of the user's *own map view* (their pins, or the default 서울시청 view), not device GPS. It is rounded to 0.01° (about 1.1 km), sent only with an explicit search, and never logged or stored. The frontend sends `near` only when the map is ready **and** `zoom ≥ 10`, because at country-level zoom the center is meaningless. The AI lookups (§4.4) **never** send `near`.

### 4.3 Kakao call (`KakaoLocalClient`)

- `GET {kakaoBaseUrl}/v2/local/search/keyword.json` with query parameters:
  - `query={q}`
  - `size={n}` (1..15)
  - `page=1`
  - and, only when `near` is present, `x={lng}`, `y={lat}`, `sort=distance`; otherwise `sort=accuracy`.
  - Build the URI with `UriComponentsBuilder…encode()` so Hangul is percent-encoded.
- Headers: `Authorization: KakaoAK {key}`, `Accept: application/json`. The key is read from properties at call time and never logged; exception messages never include it.
- Base URL validation, once in the constructor: scheme `https`, or `http` only for host `localhost` / `127.0.0.1`; host present; no userinfo, query or fragment. Otherwise `IllegalStateException` at startup **only if a key is configured** (with a blank key, the client is inert).
- `RestClient` with `SimpleClientHttpRequestFactory` (connect 2 s, read 3 s).
- Read the body with `exchange((req, res) -> …)` like `RecordMapLocationSearchService.java:62-67`. Cap at **128 KiB** (`readNBytes(131073)`; > 131072 → unavailable).
- Status mapping:

  | Kakao status | Result |
  | --- | --- |
  | 2xx | parse |
  | 401 / 403 | `KakaoRejected` (wrong key, or 카카오맵 not enabled → typically `"…disabled OPEN_MAP_AND_LOCAL service."`) |
  | 400 | empty list (Kakao rejects some odd queries) |
  | 429 / other | unavailable |

- Parsing `documents[]` (skip any invalid item):
  - `place_name` → strip; empty → skip; truncate to 60 code points.
  - `road_address_name` if non-blank, else `address_name` → strip, ≤ 120.
  - `category_name` → last segment after `" > "`, ≤ 40.
  - `x` → lng, `y` → lat. Kakao sends **strings**: parse with `Double.parseDouble`, require finite values in range.
  - `id` → `key = "KAKAO:" + id` when `id` matches `[0-9]{1,20}`, otherwise `"KAKAO:" + sha256(name|lat|lng)` truncated to 16 hex chars.
  - Ignore `place_url`, `phone`, `distance`, `meta`.
  - At most `size` results.

### 4.4 Service logic (`DiaryPlaceSearchService.search`)

1. Validate (§4.2) → `query`, `near` (rounded or null).
2. Provider: `KAKAO` if `kakaoConfigured()` and not in cooldown, otherwise `NOMINATIM`.
3. `NOMINATIM && !submit` → return `new PlaceSearchResponse("NOMINATIM", List.of(), true)`. No call and no rate-limit count. (Nominatim's usage policy forbids autocomplete.)
4. Cache key `provider + ":" + sha256(NFKC-lowercase(query) + "|" + near)`. `BoundedExpiringCache<String, List<PlaceHit>>(cacheEntries)`, TTL `cacheTtl` (10 min; short on purpose so provider data is not kept). A hit returns at once and is **not** counted.
5. `rateLimiter.check(owner)` → 429.
6. Global guard: `Semaphore(maxConcurrent)`, `tryAcquire(1, SECONDS)` → otherwise `busy()`. Release in `finally`.
7. Call:
   - KAKAO → `kakao.search(query, near, maxResults)`. On `KakaoRejected`: set `cooldownUntil = now + providerCooldown`, log WARN `place-search provider=KAKAO rejected status={}`, then continue as step 3 with `NOMINATIM` (when `!submit`, return `submitRequired: true` so the user can still press Enter).
   - NOMINATIM (submit) → `RecordMapLocationSearchService.search(query)`. Map `LocationView` to `PlaceHit("OSM:" + sha16(name|lat|lng), name ≤ 60, displayName ≤ 120, "", latitude, longitude)` and keep at most 10. Its `BadRequestException` → `invalid()`; its `ServiceUnavailableException` → `unavailable()`, keeping our message.
   - Anything else (timeouts, 5xx, parse errors) → `unavailable()`.
8. Cache the result (empty lists too), return `new PlaceSearchResponse(provider, hits, false)`.
9. Metrics: counter `calen.place.search.requests` tagged `provider`, `outcome` (`ok|empty|cached|rate_limited|busy|rejected|error`, never the query) and timer `calen.place.search.request` tagged `provider`. Log only `place-search failure provider={} status={} elapsedMs={}`.

`lookupNames(List<String> names)` (AI path):

- Returns `List.of()` per name unless the provider is KAKAO and not in cooldown. **No Nominatim** here (1 request/s global).
- At most `aiLookupsPerRequest` (4) names. Total budget `aiLookupBudget` (5 s): stop starting new lookups once it is spent. `size = aiLookupResults` (3), **no `near`**.
- Uses the same cache and the same semaphore. **Not** counted against the per-user search limiter: the suggest endpoint's own limiter (10 / 5 min) bounds it to ≤ 40 lookups per 5 min.
- Every failure → empty list for that name (swallowed, metric outcome `error`).

### 4.5 AI suggestions (`calendar/assist`)

- `DiaryPlaceSuggestResponse.Alternative`: **append** a field `String origin` (`"MY_PLACE"` | `"SEARCH"`). `DiaryPlaceResolver` passes `"MY_PLACE"` (`DiaryPlaceResolver.java:77-78`). Update every constructor call and test.
- `DiaryPlaceSuggestService`: add the constructor dependency `DiaryPlaceSearchService search`. After `resolver.resolve(...)` (the read transaction has ended; the method is `NOT_SUPPORTED`):
  1. Collect the indices `i` where `resolved.get(i).location() == null && resolved.get(i).alternatives().isEmpty()`, in order.
  2. `List<List<PlaceHit>> hits = search.lookupNames(those names)`. Pass `merged.get(i).name()` and **nothing else**: no text, no quote, no ledger data, no date, no near.
  3. For each non-empty hit list, replace the resolution with `new Resolution(null, hits.stream().map(h -> new Alternative(h.lat(), h.lng(), h.name(), h.address(), null, null, "SEARCH")).toList())`.
  4. Everything else is unchanged.
- The suggest endpoint keeps its error codes. A lookup failure never fails the request.
- **Safety contract.** In `docs/ai_provider_safety_contract.md`, extend the **AI-PROV-14** row text with: "…coordinates are attached server-side from the owner's own records, or offered as unconfirmed alternatives from a server-side place search that receives only the suggested place name (no diary text, quotes, ledger data, date or location); at most 4 lookups per request within a 5-second budget." Add the evidence tests `DiaryPlaceSuggestServiceTest.lookupsSendOnlyPlaceNames`, `lookupsAreBoundedAndBudgeted`, `lookupsRunOutsideTransaction` and `lookupAlternativesAreNeverConfirmedLocations`. Update the "Diary place suggestions" scope row the same way. In `scripts/verify-ai-provider-safety-contract.ps1`, add `Assert-ContainsAll 'Diary place lookups' (Read-RepoFile 'backend/src/main/java/com/playdata/calen/calendar/assist/DiaryPlaceSuggestService.java') @('lookupNames(', '"SEARCH"')`. Keep every existing assertion.

### 4.6 Configuration and env wiring (follow `docs/env_configuration_contract.md` "Change checklist")

1. `backend/src/main/resources/application.yml`, under `app:`:
   ```yaml
     place-search:
       kakao-rest-api-key: ${KAKAO_LOCAL_REST_API_KEY:}
       kakao-base-url: ${KAKAO_LOCAL_BASE_URL:https://dapi.kakao.com}
   ```
2. `.env.example` and `.env.oci.app.example`, after the Kakao OAuth block:
   ```
   # Kakao Local place search for the diary map (server-only REST API key; blank = OpenStreetMap fallback on Enter).
   KAKAO_LOCAL_REST_API_KEY=
   KAKAO_LOCAL_BASE_URL=https://dapi.kakao.com
   ```
   The name ends in `API_KEY`, so the verifier requires a blank example value; leave it blank.
3. In `docker-compose.yml`, `docker-compose.oci.yml` and `docker-compose.oci.app.yml`, in the backend service `environment:` map, next to `KAKAO_ADMIN_KEY`:
   ```
   KAKAO_LOCAL_REST_API_KEY: ${KAKAO_LOCAL_REST_API_KEY:-}
   KAKAO_LOCAL_BASE_URL: ${KAKAO_LOCAL_BASE_URL:-https://dapi.kakao.com}
   ```
4. `docs/env_configuration_contract.md`: add the row `| Place search | \`KAKAO_LOCAL_REST_API_KEY\` (server-only secret; Kakao app must have 카카오맵 enabled), \`KAKAO_LOCAL_BASE_URL\` |`.
5. `scripts/verify-env-sync.ps1`: add the group `'place-search' = @('KAKAO_LOCAL_REST_API_KEY', 'KAKAO_LOCAL_BASE_URL')` to `$requiredGroups`.
6. Run `pwsh scripts/verify-env-sync.ps1`.

The key is never sent to the browser and never appears in any response, log or status endpoint.

### 4.7 Pin source `SEARCH`

- `DiaryPinPolicy.SOURCES` gains `"SEARCH"`. `DiaryPinPolicyTest` gets an accepted-source case.
- Deploy the **backend before the frontend**. An old server rejects `SEARCH` with 400. An old frontend reading `SEARCH` maps it to `MANUAL` in `parsePins` and writes `MANUAL` back, which is harmless.

---

## 5. Frontend files — step by step

### 5.1 `src/lib/diaryPins.js` (pure; unit-tested)

- `PIN_SOURCES` += `'SEARCH'`; `PIN_COPY.sources.SEARCH = '지도 검색'`.
- Remove these `PIN_COPY` keys and their uses: `addCenter`, `findMine`, `myLabel`, `myPlaceholder`, `mySearching`, `myShort`, `myEmpty`, `myError`, `centerHint`, `moveToCenter`, `confirmRemove*`, `edit`. Update the keys listed below (exact strings):

| Key | Value |
| --- | --- |
| `notice` | `'핀과 위치는 나만 볼 수 있습니다. 저장 전에는 일기 초안과 함께 이 브라우저에 임시 보관됩니다. 장소를 검색하면 검색어와 대략적인 지도 위치(약 1km 단위)가 서버를 거쳐 장소 검색 서비스(카카오, 설정되지 않은 서버는 OpenStreetMap)로 전송되며 일기 내용은 보내지 않습니다. 지도 그림은 OpenStreetMap에서 불러옵니다.'` |
| `canvasLabel` | `'일기 지도. 화살표 키로 이동하고 +, - 키로 확대·축소합니다. Enter를 누르면 지도 가운데에 핀을 놓습니다.'` |
| `mapHint` | `'지도를 누르면 그 자리에 핀을 놓을 수 있습니다.'` |
| `draftGroup` | `'새 핀'` |
| `placingMove` | `name => \`‘${name}’의 새 위치를 지도에서 누르거나 위에서 검색해 고르세요.\`` |
| `placingNew` | `name => \`‘${name}’의 위치를 지도에서 누르거나 위에서 검색해 고르세요.\`` |
| `more` | `name => \`${name} 더 보기\`` |
| `menuLabel` | `name => \`${name} 핀 메뉴\`` |
| `menuRename` / `menuMove` / `menuShowText` / `menuUnlink` / `menuRemove` | `'이름 바꾸기'` / `'위치 옮기기'` / `'본문 위치 보기'` / `'본문 연결 해제'` / `'삭제'` |
| `menuLinkName` / `menuLinkSelection` | `q => \`본문 ‘${q}’에 연결\`` / `q => \`고른 글자 ‘${q}’에 연결\`` |
| `linkShort` | `'연결'` |
| `linkAria` / `showTextAria` | `name => \`${name} 본문에 연결\`` / `name => \`${name} 본문 위치 보기\`` |
| `renameInput` / `renameSave` / `renameCancel` | `name => \`${name} 새 이름\`` / `'이름 저장'` / `'이름 바꾸기 취소'` |
| `stateLinked` | `'장소 기록에 추가됨'` |
| `stateLinkedHelp` | `'지우려면 장소 기록 화면에서 삭제하세요.'` |
| `undo` / `undoDismiss` / `undone` | `'되돌리기'` / `'알림 닫기'` / `'되돌렸습니다.'` |
| `undoAdded` / `undoRemoved` / `undoMoved` | `name => \`‘${name}’ 핀을 추가했습니다.\`` / `name => \`‘${name}’ 핀을 삭제했습니다.\`` / `name => \`‘${name}’ 핀 위치를 옮겼습니다.\`` |
| `undoRemovedPlace` / `undoMovedPlace` | `' 장소 기록의 방문은 남아 있습니다.'` / `' 장소 기록의 위치는 바뀌지 않습니다.'` |
| `undoLinkLost` | `'본문이 바뀌어 연결은 되돌리지 못했습니다.'` |
| `addFromDay` | `'이날 기록에서 추가'` (unchanged) |

- New helpers:
  - `nameLinkRange(text, links, name)` → `{ start, end }` | `null`. It returns the first verbatim occurrence of `name.trim()` (length ≥ 2) that does not overlap any link, or `null`.
  - `restorePin({ pins, links, text }, removed)`, where `removed = { pin, index, link, quote }` → `{ ok: true, pins, links, linkLost }` | `{ ok: false, message }`.
  - `pinPrefillName({ nearby, query, selectionText })` → string, ≤ 60 code points.
  - `selectionLabel(text, range)` → the trimmed single-line slice, or `''`.
  - `mapOpenKey(userId)` → `calen:diary-map:<encodeURIComponent(userId)>:open`.
  - `markerLetter(index)` → `'A'`…`'O'`.
- `diaryWorkspaceLayout` stays as it is.

### 5.2 `src/lib/diaryPlaceSearch.js` (new, pure; unit-tested)

- `SEARCH_COPY`:

  | Key | Value |
  | --- | --- |
  | `label` | `'장소 검색'` |
  | `placeholder` | `'가게·장소 이름 (예: 메가박스 홍대점)'` |
  | `listLabel` | `'장소 검색 결과'` |
  | `short` | `'두 글자 이상 입력해 주세요.'` |
  | `loading` | `'찾는 중…'` |
  | `empty` | `q => \`‘${q}’와 맞는 장소가 없습니다. 지도를 눌러 직접 놓을 수도 있습니다.\`` |
  | `error` | `'장소를 검색하지 못했습니다. 잠시 후 다시 시도해 주세요.'` |
  | `mineError` | `'내 장소를 찾지 못했습니다.'` |
  | `rateLimited` | `s => \`검색이 너무 잦습니다. ${s}초 뒤에 다시 시도해 주세요.\`` |
  | `submitHint` | `'Enter를 누르면 지도에서 찾습니다.'` |
  | `submitButton` | `'지도에서 찾기'` |
  | `groups` | `{ day: '이날 기록', mine: '내 장소', search: '지도 검색' }` |
  | `credit` | `{ KAKAO: '검색: 카카오', NOMINATIM: '검색: OpenStreetMap' }` |
  | `privacy` | `'검색어와 대략적인 지도 위치만 장소 검색 서비스로 보냅니다. 일기 내용은 보내지 않습니다.'` |
  | `resultsLive` | `n => \`검색 결과 ${n}곳\`` |
  | `markerLabel` | `(letter, name) => \`검색 결과 ${letter}: ${name}\`` |

- `normalizeQuery(raw)` → trimmed string; `queryTooShort(q)` (< 2 code points).
- `searchNear(center, zoom)` → `'37.57,126.98'` | `null` (null if no center or `zoom < 10`; `toFixed(2)`).
- `parseSearchResponse(raw)` → `{ provider, results, submitRequired }` | `null`. Validation: provider ∈ {KAKAO, NOMINATIM}; results array; each item needs a string key and name and finite, in-range lat/lng; at most 15.
- `mineResults(response)`: the same filter as the current `searchMine` mapping (`DiaryMapPane.vue:126-130`) → `{ key: 'mine:'+id, group: 'mine', id, name, secondary: region, lat, lng }`. At most 5.
- `dayResults(candidates, q)` → filter, at most 5, `group: 'day'`, `secondary: candidateLabel prefix+time`.
- `mergeSearchGroups({ day, mine, search })` → `{ groups: [{ id, label, options }], flat }`. Applies the dedupe rule (§2.2) and assigns letters in flat order.
- `resultToPinInput(option)` → `createPin` input with the right `source/sourceKind/sourceId` (§2.2).
- `searchErrorMessage(error)` → `SEARCH_COPY.rateLimited(details.retryAfterSeconds)` for 429; the server `message` for `PLACE_SEARCH_*` codes; otherwise `SEARCH_COPY.error`.

### 5.3 `src/lib/api.js`

```js
export function searchDiaryPlaces(q, { near = null, submit = false } = {}, options = {}) {
  const params = new URLSearchParams({ q })
  if (near) params.set('near', near)
  if (submit) params.set('submit', 'true')
  return request(`/integrated-calendar/diary/places/search?${params}`, { cache: 'no-store', ...options })
}
```

Keep `searchMyRecordPlaces`.

### 5.4 `src/lib/diaryPlaceSuggest.js`

- `parseLocation` keeps `origin` (`'MY_PLACE'` by default; `'SEARCH'` accepted).
- `SUGGEST_COPY`:
  - add `locationSearch: '지도 검색에서 찾은 위치입니다. 맞는 곳을 골라 주세요.'` and `searchByName: '지도에서 검색'`;
  - remove `placeAtCenter`;
  - change `none` to `'방문한 장소를 찾지 못했습니다. 위에서 검색하거나 지도를 눌러 직접 추가해 보세요.'`;
  - append to `notice`: `' 위치를 모르는 장소는 장소 이름만 장소 검색 서비스로 찾아봅니다.'`.
- `locationLabel`: when there is no `location` and `alternatives[0]?.origin === 'SEARCH'` → `locationSearch`.
- `suggestionToPin`: an alternative with `origin === 'SEARCH'` → `sourceKind: null, sourceId: null`.

### 5.5 `src/components/integrated-calendar/CalendarIcon.vue`

Add the static shape `search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'`. Reuse the existing `more`, `check`, `close`, `link` and `trash` icons.

### 5.6 `DiaryMapCanvas.vue`

- Props: add `resultActiveKey` (String) and `mode` (`'read'|'edit'`; derive `editable` from it or keep both). The `ghosts` items gain kind `'result'` with `letter`.
- Map options: `doubleClickZoom: !props.editable`. When `editable` changes, `map.doubleClickZoom.enable()/disable()`.
- Container `keydown` handler (Enter/Space, `event.target === el.value`, editable) → `emit('map-enter', point(map.getCenter()))`, `preventDefault`.
- Icons per §2.6. Ghost text: result → `ghost.letter`; suggestion → `'AI'`; draft → `'+'`; candidate → `''`. `data-active` follows `resultActiveKey`. Results get `keyboard: true, interactive: true`, and their click emits `select-ghost` with the key (the pane decides).
- Expose: `getCenter()`, `getZoom()`, `focusPin(id)`, `panTo(lat, lng)` (`panInside`), `fitPoints(points)` (fitBounds as in §2.2), `panBy(dx, dy)`, `isInView(points)`, `pointToContainerY(lat, lng)` (for the draft-bar avoidance), `reload()`.
- Crosshair: render `.diary-map__cross` only when `placing` is true; also show it via CSS `.diary-map__canvas:focus-visible ~ .diary-map__cross { display: block }` (always render, hidden by default).
- Styles: frame heights (§2.1), marker CSS (§2.6) with boost selectors and `border-radius: 50% !important`, and `--ic-*` tokens instead of the hard-coded `#2c634c` / `#7a1fa2` / `#3182f6` / `#8a2be2`.
- Keep the diffed marker sync, `fitKey`, `resyncKey`, `ResizeObserver` and dynamic import as they are.

### 5.7 `DiaryPlaceSearch.vue` (new)

- Props: `date`, `pins`, `candidates` (parsed), `hideAmounts`, `disabled` (limit reached), `getNear` (Function → string | null), `placingLabel` (String | '').
- Emits:
  - `results` (flat options with coords, for markers)
  - `active` (key | null)
  - `select` (option)
  - `fit` (points, when a new 지도 검색 set is all out of view; the pane calls canvas)
- Expose: `focus()`, `runFor(name)` (set the value and search immediately, no debounce), `clear()`.
- Owns the debounce, the abort controllers, the LRU, the group states and the keyboard model (§2.2). It registers `pushEscape` while the list is open. On unmount it aborts and clears timers.
- When `placingLabel` is set (move or suggestion placing), show it as the input's `aria-describedby` hint so screen-reader users know that selecting a result moves or accepts.

### 5.8 `DiaryPinList.vue` (rewrite of the template; keep the file)

- Props:
  - `pins`, `links`, `text`, `mode`, `layout`, `selectedId`, `hideAmounts`
  - `selectionText` (String; empty → no selection link)
  - `canLinkSelection` (Boolean: column layout && edit && selection)
- Emits: `select`, `show-text`, `link`, `unlink`, `rename`, `toggle-save`, `start-move`, `remove`. Remove `show-on-map` (now `select`) and `move-to-center`.
- Implements §2.5: the link slot, the overflow menu (one open, keyboard, `pushEscape`, focus return, up/down placement), inline rename, and the line-2 state texts.
- Expose `focusName(id)` and `focusMenuButton(id)`.

### 5.9 `DiaryMapPane.vue` (restructure)

- Template order:
  1. Head.
  2. `DiaryPlaceSearch` (edit only).
  3. `.diary-map__frame-wrap`, which contains the canvas, the draft bar (`.diary-map__draft`) and the placing bar (`.diary-map__placing`).
  4. Hint.
  5. `.diary-map__scroll`, which contains the undo bar (`.diary-map__undo`), the message slot, the tools row (`.diary-map__tools`: "이날 기록에서 추가" with a count badge — visible text `이날 기록 {n}`, `aria-label` exactly "이날 기록에서 추가", `aria-expanded` — plus the AI button rendered by `DiaryPlaceSuggestions`), the day panel, `DiaryPlaceSuggestions`, and `DiaryPinList`.
- State: `interaction` (§3.1), `undo` (§3.5), `results`, `activeKey`, `selectedId`, `candidates` (load on mount as today).
- `ghosts` = day candidates (when the panel is open) + results (when present) + AI ghosts + draft.
- Event wiring follows the §3.1 table. `onSelectGhost(key)`:
  - a result key → `onSearchSelect(option)`;
  - a candidate → `addCandidate`;
  - otherwise → `suggest.focusCard(key)`.
- `commit()` clears `undo` unless called with `{ fromUndo: true }`.
- Keep the `focusStart` and `focusPin` exposes.

### 5.10 `DiaryPlaceSuggestions.vue`

- Show the AI button in the tools row. Use the existing component root, laid out so its button row is first; or expose a `#button` slot. Simplest: the pane renders only `<DiaryPlaceSuggestions>` inside the tools row container, and the component renders its button, an `InfoTip` (notice) and the "보낼 내용" details on one wrapped row, with status and cards below.
- Cards:
  - SEARCH alternatives use the `locationSearch` copy.
  - Unknown cards get **"지도에서 검색"** (`emit('search-name', { key, name })`; the pane calls `search.runFor(name)` and sets `interaction = { kind: 'suggestion', key, name }`).
  - Remove "지도 가운데로 정하기" and `acceptCenter`.

### 5.11 `DiaryDialog.vue` (presentation only; §3.8)

- Imports: add `mapOpenKey`.
- Layout refs and watches: as in §3.8.
- Grid columns: as in §2.1.
- `DiaryMapPane` props: add `:selection-text="selectionText"` (the existing computed, 20-char ellipsis; the pane computes its own full label from `text` + `selection` for the prefill).
- Do not touch the functions listed in §0.1.

### 5.12 Selector / test contract

The e2e tests depend on these. If you change one, change the tests with it.

| Target | Selector |
| --- | --- |
| Map toggle | `dialog.getByRole('button', { name: '지도', exact: true })` + `aria-expanded` |
| Map region | `dialog.getByRole('region', { name: '일기 지도' })`, `#diary-map` |
| Search | `region.getByRole('combobox', { name: '장소 검색' })`, `#diary-place-search` |
| Results | `region.getByRole('listbox', { name: '장소 검색 결과' })`, options `getByRole('option', { name: /^메가박스 홍대/ })`, `.diary-search__option[data-group="search"]`, credit `.diary-search__credit` |
| Nominatim submit | `region.getByRole('button', { name: '지도에서 찾기' })` |
| Canvas | `.diary-map__canvas` (`role="group"`, name = `canvasLabel`) |
| Markers | pins `.diary-map__marker[data-pin-id="{id}"]`; results `.diary-map__marker[data-ghost="result"]`, active `[data-active="true"]`; draft `[data-ghost="draft"]` |
| Draft bar | `region.getByRole('group', { name: '새 핀' })`, input `getByLabel('새 핀 이름')`, buttons `'핀 추가'`, `'취소'` |
| Placing bar | `.diary-map__placing` (`role="status"`), button `'취소'` |
| Hint | text `지도를 누르면 그 자리에 핀을 놓을 수 있습니다.` |
| Undo | `.diary-map__undo`, button `getByRole('button', { name: '되돌리기', exact: true })` scoped to the region |
| Rows | `li.diary-pin[data-pin-id]`, selected `aria-current="true"`, name `.diary-pin__name`, source `.diary-pin__source` |
| Row controls | `'{name} 더 보기'` (button), `getByRole('menu', { name: '{name} 핀 메뉴' })`, menuitems `'이름 바꾸기' | '위치 옮기기' | '본문 위치 보기' | '본문 연결 해제' | '삭제' | /본문 ‘.*’에 연결/ | /고른 글자 ‘.*’에 연결/`; link slot `'{name} 본문에 연결'` / `'{name} 본문 위치 보기'`; checkbox `'{name} 장소 기록에도 추가'`; rename input `'{name} 새 이름'`, buttons `'이름 저장'`, `'이름 바꾸기 취소'` |
| Tools | `'이날 기록에서 추가'`, `'AI로 장소 찾기'` |
| AI cards | unchanged, plus `'{name} 지도에서 검색'`; `'{name} 지도 가운데로 정하기'` is gone |
| Workspace | `.diary__workspace[data-layout=…]`, dialog classes `integrated-calendar__dialog--split|--split-wide|--wide|--fullscreen` |

---

## 6. Tests

### 6.1 Backend

New tests (JUnit 5, Mockito / MockRestServiceServer, H2 MockMvc as in `DiaryPlaceControllerTest`):

1. `calendar/pins/search/KakaoLocalClientTest` (`createClient` override binding `MockRestServiceServer`):
   - `sendsKakaoAkHeaderAndEncodedQuery` — Hangul query, `size`, `page=1`, `sort=accuracy`, no x/y.
   - `nearAddsXYAndDistanceSort` — `x` = lng, `y` = lat, `sort=distance`.
   - `parsesDocuments` — string x/y, road address preferred, category last segment, name truncated to 60.
   - `dropsInvalidCoordinatesAndBlankNames`.
   - `neverExposesUrlOrPhone` — `PlaceHit` record components contain no url or phone; the JSON of the hits contains no `place_url`.
   - `rejected401And403` → `KakaoRejected`; `status429And500AreUnavailable`; `oversizedBodyIsUnavailable` (> 128 KiB).
   - `invalidBaseUrlFailsOnlyWhenKeySet` — http non-localhost / userinfo.
2. `calendar/pins/search/DiaryPlaceSearchServiceTest`:
   - `blankKeyUsesNominatimOnlyOnSubmit` — `submit=false` → `submitRequired`; no client call; limiter untouched.
   - `submitUsesRecordMapSearch` (mock `RecordMapLocationSearchService`).
   - `validationRejectsShortLongAndControl`.
   - `nearIsRoundedAndDroppedOutsideKorea`.
   - `cacheHitSkipsClientAndLimiter`.
   - `rateLimitedHasRetryAfter`.
   - `rejectedKakaoFallsBackAndCoolsDown` — fixed `Clock`; second call within 5 min does not call Kakao; after 5 min it does.
   - `concurrencyGuardReturnsBusy`.
   - `logsNeverContainQueryOrKey` — `OutputCaptureExtension`.
   - `lookupNamesUsesKakaoOnlyWithoutNear` — capture: no near, `size == 3`.
   - `lookupNamesStopsAtFourAndBudget`.
   - `lookupNamesSwallowsFailures`.
   - `noTransactionAnnotation` — reflection: neither the class nor its methods have `@Transactional`.
3. `calendar/pins/search/PlaceSearchRateLimiterTest` — minute window, day window (KST), users independent, no BUSY on concurrent calls, Redis value used when present.
4. `calendar/pins/search/DiaryPlaceSearchControllerTest` (SpringBootTest + MockMvc):
   - `requiresAuthentication` (401);
   - `returnsResultsNoStore`;
   - `literalPathDoesNotHitDateRoutes`;
   - `missingQIs400WithCode`;
   - `malformedNearIs400`;
   - `rateLimited429WithRetryAfterHeader`;
   - `errorsExposeNoProviderDetails` (body contains no `dapi`, `KakaoAK`, key or upstream message).
5. `calendar/assist/DiaryPlaceSuggestServiceTest` additions:
   - `unresolvedSuggestionsGetSearchAlternatives`
   - `lookupsSendOnlyPlaceNames` — captured names equal the merged names; none contains the diary text or ledger titles that are not names
   - `lookupsAreBoundedAndBudgeted`
   - `lookupsRunOutsideTransaction` — `TransactionSynchronizationManager.isActualTransactionActive()` false inside a stubbed `lookupNames`
   - `lookupAlternativesAreNeverConfirmedLocations` — `location == null`, `origin == "SEARCH"`
   - `lookupFailureKeepsUnknownLocation`
   - Update `neverWritesDiaryOrPlaces` for the new constructor parameter (`DiaryPlaceSearchService` is allowed).
6. `DiaryPlaceResolverTest` and `DiaryPlaceControllerTest`: update `Alternative` constructions and assertions to include `origin: "MY_PLACE"`.
7. `calendar/pins/DiaryPinPolicyTest`: add `searchSourceIsAccepted`.
8. `calendar/pins/DiaryPinRecordsIntegrationTest`: add `restoringADeletedPinReusesItsVisit` — PUT pin with `saveToPlace` → PUT without it → PUT the same pin again → place and visit counts unchanged, `placeRecord = LINKED`.

Run per package, from `backend/` (PowerShell: `$env:JAVA_HOME='C:\jdk-17'; .\gradlew.bat test --tests '…'`):

```
./gradlew test --tests 'com.playdata.calen.calendar.pins.search.*'
./gradlew test --tests 'com.playdata.calen.calendar.pins.*'
./gradlew test --tests 'com.playdata.calen.calendar.assist.*'
./gradlew test --tests 'com.playdata.calen.calendar.CalendarDiary*'
./gradlew test --tests 'com.playdata.calen.recordmap.*'
./gradlew test --tests 'com.playdata.calen.architecture.*'
./gradlew test --tests 'com.playdata.calen.*StartupSchemaGovernanceTest'
```

Then `pwsh scripts/verify-env-sync.ps1` and `pwsh scripts/verify-ai-provider-safety-contract.ps1` (see the PS 5.1 note in §0.3).

### 6.2 Frontend unit (`cd frontend && npm run test:unit`)

- `tests/unit/diaryPlaceSearch.test.js` (new):
  - `normalizeQuery` / `queryTooShort` (code points, Hangul)
  - `searchNear` (null when zoom < 10, rounding, negative values)
  - `parseSearchResponse` (bad provider → null, drops bad items, cap 15)
  - `mineResults` / `dayResults` caps
  - `mergeSearchGroups` dedupe (`sameName` ≤ 150 m dropped, 200 m kept) and letter order
  - `resultToPinInput` per group
  - `searchErrorMessage` (429 with retry, `PLACE_SEARCH_*` message, fallback)
- `tests/unit/diaryPins.test.js` additions:
  - `parsePins` keeps `SEARCH`
  - `nameLinkRange`: found, overlapping → next occurrence, none, name shorter than 2
  - `restorePin`: index restored, link restored, link lost when text changed, refused at 30
  - `pinPrefillName` priority
  - `selectionLabel`: multiline → `''`, 61 chars → `''`
  - `mapOpenKey` encoding
  - `markerLetter`
- `tests/unit/diaryPlaceSuggest.test.js` additions: alternative `origin` parsing, `locationLabel` for SEARCH, `suggestionToPin` for a SEARCH alternative → `sourceKind` null.
- Existing `calendarDiary.test.js`, `diaryAssist.test.js` and `diaryPins.test.js` (layout table, names table) still pass.

### 6.3 Playwright (`e2e/diary-map-pins.spec.js` + `e2e/fixtures/diaryMapMock.js`)

**Mock additions** (`diaryMapMock.js`):

- `state.searchRequests = []` records `{ q, near, submit }`.
- `state.searchProvider = 'KAKAO'`.
- `state.searchResults = { '메가박스 홍대점': [{ key: 'KAKAO:1001', name: '메가박스 홍대', address: '서울 마포구 양화로 147', category: '영화관', lat: 37.556812, lng: 126.922401 }] }`. Matching: exact key, or any key containing the query.
- `state.searchFail = false`.
- Route `/api/integrated-calendar/diary/places/search` (add **before** the catch-all):
  - `searchFail` → 503 `{ code: 'PLACE_SEARCH_UNAVAILABLE', message: '장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }`
  - provider `NOMINATIM` and not `submit` → `{ provider: 'NOMINATIM', results: [], submitRequired: true }`
  - otherwise `{ provider, results, submitRequired: false }`.
- Add a helper `clickMap(dialog, dx = 0, dy = 0)` → `dialog.locator('.diary-map__canvas').click({ position: { x: w / 2 + dx, y: h / 2 + dy } })`. Use this instead of `tap()`: Leaflet reacts to the click from mouse emulation in both projects. Also add `searchBox(region)`.

**Replace `addPinAtCenter`** with `dropPin(dialog, region, name, dx, dy)` = `clickMap` → fill "새 핀 이름" → "핀 추가".

Update existing tests:

- **M1 layout:** a new diary opens with the map **closed** (`--wide`, `data-layout="editor"`, `aria-expanded="false"`). Click "지도" → `--split`, `map-editor`, map left of the editor. Then the existing AI / 1100 / 900 assertions. Add: close the AI panel at 1440 → the map is visible again (W3). Reopen the dialog → the map starts open (pref `'1'`). Add: `sampleDiary` (pins) with no pref → opens with the map.
- **M2 → "a pin dropped on the map is saved with the diary":** `pauseClock`, `clickMap`, the draft marker is visible, fill a name, "핀 추가" → `fastForward(701)` → 1 PUT with `pins[0]` `{ name: '동네 빵집', source: 'MANUAL', saveToPlace: false }`, finite lat/lng, no `placeId`. Empty name → "장소 이름을 입력해 주세요." + `aria-invalid`. Esc on the draft → the bar is gone and the dialog is still open.
- **M3 link and delete:** link through the selection link slot (`'{name} 본문에 연결'`) and through name matching (text contains the pin name, no selection → menuitem `본문 ‘동네 빵집’에 연결`). Delete through the menu → the PUT has no pin and no `DIARY_PIN` link → "되돌리기" → the next PUT has the pin back **with** its link.
- **M4 place records:** the copy changes to the short `장소 기록에 추가됨`. Rename through the menu → inline input → Enter → PUT name changed.
- **M5 AI:** the "망원 한강공원" card uses "지도에서 위치 찍기" + `clickMap`. Add a third suggestion with `alternatives: [{ lat, lng, label: '망원한강공원', region: '서울 마포구', sourceKind: null, sourceId: null, origin: 'SEARCH' }]` → copy "지도 검색에서 찾은 위치입니다…" → "핀으로 추가" → `pins[n]` `{ source: 'AI', sourceKind: null }`.
- **M10 phone** and **M14 keyboard**: update to the new controls. M14: Tab to the canvas → Enter → draft bar input focused → type → Enter → row added. Menu: Enter on "{name} 더 보기" → ArrowDown → Enter on "삭제" → focus is on "되돌리기" → Enter → row back.
- Keep M6–M9, M11–M13 and "map script cannot load" (adapt the selectors).

New tests:

| Name | Projects | Steps |
| --- | --- | --- |
| `searching a store name finds it and adds a pin` | desktop **and** mobile | Type "메가박스 홍대점" into the combobox → option "메가박스 홍대…" in group "지도 검색", credit "검색: 카카오", result marker A visible → ArrowDown + Enter (desktop) / click option (mobile) → row "메가박스 홍대" with source "지도 검색", PUT `pins[0]` `{ source: 'SEARCH', lat: 37.556812, lng: 126.922401, sourceKind: null }`, undo bar "‘메가박스 홍대’ 핀을 추가했습니다." Assert `searchRequests[0].q === '메가박스 홍대점'` and that the request URL has **no** `text`/`date` params. |
| `typing Hangul searches the composing syllable` | desktop | Use `page.keyboard.insertText('메가박스 홍대점')`, or dispatch `compositionstart`, input, then **no** `compositionend` → after 300 ms, `searchRequests.at(-1).q === '메가박스 홍대점'`. |
| `my places and day records appear in the same results` | desktop | `state.myPlaces = [{ id: 40, name: '메가박스 홍대점', region: '마포구', latitude: 37.5568, longitude: 126.9224 }]` → group "내 장소" shows it, the 지도 검색 duplicate within 150 m is hidden → select → `source: 'MY_PLACE'`, `sourceKind: 'RECORD_PLACE'`, `sourceId: 40`. |
| `without a Kakao key the map search runs on Enter only` | desktop | `searchProvider = 'NOMINATIM'` → typing gives hint "Enter를 누르면 지도에서 찾습니다." and the requests are all `submit` false → Enter → a request with `submit=true`, credit "검색: OpenStreetMap". |
| `search failures keep my places usable` | desktop | `searchFail` → the 지도 검색 group shows the error, the 내 장소 group still lists results. |
| `phone: drop, move, rename, delete and undo` | **mobile only** | Open the map → `clickMap` → name → "핀 추가" → PUT. Menu "위치 옮기기" → placing bar → `clickMap(dx: 40)` → PUT lat/lng changed. Menu "이름 바꾸기" → input → "이름 저장" → PUT name. Menu "삭제" → PUT `pins: []` → "되돌리기" → PUT pin back. Dialog is 390 × 844 with no horizontal overflow (`scrollWidth <= clientWidth`); the map frame stays visible (`boundingBox().y` within the viewport) while the 3rd row is scrolled into view. |
| `phone: link a pin by its name from the map view` | **mobile only** | Text "아침에 동네 빵집에 갔다." → map → drop "동네 빵집" → slot "동네 빵집 본문에 연결" → PUT link range = indexOf. |
| `dragging a marker moves the pin and can be undone` | desktop | `page.mouse` down on the marker centre, move (+60, +40, steps 8), up → PUT lat/lng changed, undo bar "‘…’ 핀 위치를 옮겼습니다." → "되돌리기" → PUT the original lat/lng. |
| `the map stays in view while editing the list` | desktop | 8 pins in the diary → scroll `.diary-map__scroll` to the bottom → `.diary-map__canvas` still intersects the viewport, and its `boundingBox().y` is unchanged (±1 px). |
| `markers are round and carry no names in HTML` | desktop | `getComputedStyle(span).borderRadius` is not `0px`; every `.diary-map__marker span` text matches `/^(\d+|[A-O]|AI|\+)?$/`. |
| `resizing never opens the map by itself` | desktop | New diary, map closed → `setViewportSize(900 × 900)` → `(1440 × 900)` → map still closed. With map open → 900 (step) → 1440 → map open again. |

Every test ends with `expect(state.errors).toEqual([])`.

**Regression runs** (vite on its own port; kill **that** PID afterwards):

```
cd frontend && npx vite --host 127.0.0.1 --port 5193 --strictPort      # background, note the PID
E2E_BASE_URL=http://127.0.0.1:5193 E2E_START_LOCAL_SERVER=0 npx playwright test e2e/diary-map-pins.spec.js e2e/integrated-calendar.spec.js e2e/modal-theme.spec.js e2e/mobile-usability.spec.js e2e/record-map.spec.js --config playwright.config.js --reporter=line --output "$TEMP/calen-map-e2e"
```

These must still pass:

- all of `integrated-calendar.spec.js`, in particular "diary assist keeps editor usable on wide screens", "diary mobile layout fits the viewport", "diary themes keep contrast", the save-count tests, and "diary hides saved content with global privacy…" (its `img:not(.diary-map img)` assertion and the conditional popover close stay valid);
- every amount privacy spec: today that is `e2e/calendar-amount-privacy-t03.spec.js` plus the privacy tests inside `integrated-calendar.spec.js` and `diary-map-pins.spec.js` (re-check with `grep -l "amount privacy\|금액 숨김" e2e/*.spec.js`);
- `modal-theme.spec.js`, `mobile-usability.spec.js`, `record-map.spec.js`.

Do **not** edit `integrated-calendar.spec.js` unless a test there truly depends on the map being open by default. If one does, change only that assertion and explain why in the commit message.

Also run `npm run build` (no warnings about unknown components).

### 6.4 Manual check (screenshots outside the repo)

- 1440×900, 1280×800, 1100×800, 900×900, 390×844, and a height of 480.
- With real tiles: drop, drag, move mode, search "메가박스 홍대점" with a real key, dark/`toss` theme contrast of markers and undo bar, VoiceOver/NVDA pass over the combobox and the menu.

---

## 7. Implementation order

1. Backend search package + env wiring + controller tests (§4.1–4.4, 4.6, 6.1 items 1–4). Commit point A.
2. AI lookups + `Alternative.origin` + contract doc and script + `SEARCH` source + pin records test (§4.5, 4.7, 6.1 items 5–8). Commit point B.
3. Frontend pure libs + unit tests (§5.1–5.4, 6.2).
4. Canvas, search, list, pane, suggestions, dialog (§5.5–5.11), then the e2e tests (§6.3). Commit point C.
5. Full verification (§6.1 commands, unit tests, build, e2e, verify scripts). Report anything you could not run.

---

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| Kakao key missing or 카카오맵 not enabled (403 "…OPEN_MAP_AND_LOCAL…") | Rejected → 5-min cooldown + fallback to Nominatim on Enter; WARN log with status only; user instructions in §9. |
| Kakao terms on displaying or storing results (shown on OSM tiles; names and coordinates kept in diary pins) | **Unverified — the user must check** the Kakao Developers 운영정책 / 로컬 API terms. The design keeps only what the user explicitly picks, caches results 10 min, keeps no Kakao URLs, phone numbers or ids beyond the in-memory key, and credits "검색: 카카오". |
| Query privacy (a diary-ish word goes to Kakao) | Only the typed query + an optional 0.01° center; the AI path sends only the suggested name; disclosure in InfoTip + list footer; nothing logged. |
| Nominatim policy (no autocomplete, 1 request/s) | Nominatim runs only on explicit Enter, through the existing rate-leased service. |
| Type-ahead load | 300 ms debounce, abort, client LRU, server cache, 40/min and 400/day per user, global concurrency 8. |
| Undo after autosave re-creates a place visit | Server reuse rules (same name ≤ 150 m + same-day same-name visit); test `restoringADeletedPinReusesItsVisit`. |
| Old tabs / deploy order with the new `SEARCH` source | Backend first; old frontend maps unknown sources to `MANUAL`. |
| Global `border-radius: 0 !important` and other `style.css` overrides | Boost selectors + `!important` on every marker/menu rule; e2e asserts round markers. |
| Leaflet drag vs. scroll on touch | Markers are outside the scroll container; move mode and undo cover mis-drags; drag is never the only way. |
| Click-to-drop on touch creates stray drafts | Drafts are not saved until "핀 추가"; ✕/Esc; a new tap moves the draft. |
| Behaviour change: map closed by default for new diaries | Remembered preference; a diary with pins opens with the map; e2e updated. |
| Larger diff in `DiaryDialog.vue` | Limited to layout refs, watches and toggles (§3.8); the safety functions are untouched (§0.1). Review the diff against that list. |
| PS 5.1 verify-script crash | Use `pwsh`; otherwise report "not runnable" (do not patch). |

---

## 9. What the user must do (relay in Korean)

> **카카오 장소 검색을 켜려면 아래를 해 주세요.**
> 1. [Kakao Developers](https://developers.kakao.com) → 내 애플리케이션에서 앱을 고르거나 새로 만듭니다(카카오 로그인에 쓰는 앱을 그대로 써도 됩니다).
> 2. **[앱] → [제품 설정] → [카카오맵]** 에서 **사용 설정을 ON**으로 켭니다. 이걸 켜지 않으면 키가 맞아도 403 오류("OPEN_MAP_AND_LOCAL service disabled")가 나고, 앱은 자동으로 OpenStreetMap 검색(Enter를 눌러야 검색)으로 대신합니다.
> 3. **[앱 키]** 의 **REST API 키**를 복사해서 서버 환경변수 `KAKAO_LOCAL_REST_API_KEY` 에 넣습니다(로컬은 `.env`, 운영은 OCI 앱 서버의 `.env`). 이 키는 서버에만 두고 깃에 올리지 마세요. `KAKAO_LOCAL_BASE_URL` 은 기본값(`https://dapi.kakao.com`) 그대로 두면 됩니다.
> 4. 백엔드를 다시 시작하고, 일기 지도에서 "메가박스 홍대점"을 검색해 결과 아래에 "검색: 카카오"가 보이는지 확인합니다.
> 5. 카카오 로컬 API의 하루 호출 한도(쿼터)와 이용 정책을 [앱] → [쿼터]·운영정책에서 확인해 주세요. 특히 **검색 결과를 카카오 지도가 아닌 지도(OpenStreetMap) 위에 표시하고, 고른 장소의 이름·좌표를 일기 핀으로 저장하는 것**이 정책상 괜찮은지 한 번 확인이 필요합니다.
>
> 참고: 검색할 때는 **검색어와 지금 보고 있는 지도의 대략적인 위치(약 1km 단위)** 만 서버를 거쳐 카카오로 갑니다. 일기 본문, 가계부, 기록은 보내지 않습니다. AI 장소 추천에서 위치를 모르는 장소는 **장소 이름만** 카카오로 찾아 보고, 후보를 사용자가 골라야 핀이 됩니다.
