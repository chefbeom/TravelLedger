# 일기 AI 도움: 메모 중심 개편 + ‘진하게’ 전용 AI 연결 — 작업 지시서

> 작성: 2027-01-02 · 기준 커밋 `96c1c1fc` (main) · 대상: `backend/` + `frontend/`
> 구현자는 **이 문서만 보고** 작업한다. 문서에 없는 판단이 필요하면 멈추고 조정자에게 묻는다.

요청 요약

1. 일기 대화상자의 "AI로 쓰기" 패널에서 **전체 메모가 핵심 입력**이 된다. 맨 위에 크게 놓는다. 키워드는 선택 사항이 되고 접어 둔다.
2. 분위기가 **‘진하게’일 때만** 따로 쓰는 AI 연결을 관리자 화면에 하나 더 둔다.

이 문서가 정한 것 (★ 는 요청에 없어서 설계자가 고른 것)

| 항목 | 결정 |
|---|---|
| 입력 조건 | 메모 **또는** 키워드 하나. 둘 다 비면 메모 칸에 오류를 띄우고 메모로 포커스 |
| 메모 한도 ★ | 1,000자 → **4,000자** (§2.1) |
| 메모 크기 ★ | 처음 높이 약 14rem, 쓰는 만큼 늘어나 패널 높이의 52%까지. 그다음은 칸 안에서 스크롤 |
| 화면 구조 ★ | 머리 / 가운데(스크롤) / 바닥 세 구역. **‘초안 만들기’ 버튼은 바닥에 항상 보인다** |
| 분위기 ★ | 접힌 구역에서 꺼내 메모 바로 아래에 버튼 4개(라디오)로 항상 보인다. 방식·분량은 접어 둔다 |
| 키워드 ★ | 처음에는 줄이 없다. 구역을 열면 첫 줄이 생긴다. ‘아래로’ 버튼은 없앤다 |
| 새 연결 | `LedgerAiFeature.DIARY_ASSIST_INTENSE`, 키 `diary-intense`, 이름 **"일기 도움 · 진하게 전용"**, 기본 꺼짐 |
| 전용 연결이 꺼져 있으면 | ‘진하게’도 지금처럼 ‘일기 도움’ 연결을 쓴다 |
| 전용 연결이 켜져 있는데 실패하면 | 오류를 그대로 알린다. **다른 연결로 넘기지 않는다** |
| ‘일기 도움’이 꺼져 있으면 ★ | 전용 연결이 켜져 있어도 일기 도움 전체가 꺼진다 (§2.4) |
| DB 변경 | 없음. 기존 키-값 설정 테이블을 쓴다. Flyway 파일을 만들지 않는다 |
| 작업 분배 | 물결 1 에서 패키지 A(백엔드)·B(일기 패널)·C(관리자 화면)가 **동시에**, 물결 2 는 마감 한 명 |

`docs/diary_ai_assist_workplan.md`(이하 "옛 문서")의 결정 중 **이 문서가 바꾸는 것**: §7-6(키워드 1개 필수, 줄 2개 유지), 메모 1,000자, §4.5 의 "키워드 / 메모 / 옵션" 선택자, "방식·분위기·분량" 묶음. 나머지(일기 데이터 안전, AI 안전 계약 §3.13, CSS 규칙)는 그대로 유효하다.

---

## 0. 꼭 지킬 규칙

1. **자기 패키지의 파일만 고친다** (§4). 남의 파일에서 문제를 보면 고치지 말고 조정자에게 파일, 줄, 증상을 알린다.
2. **git 상태를 바꾸는 명령을 쓰지 않는다**: `stash`, `checkout`, `restore`, `reset`, `clean`, `switch`, `pull`, `add`, `commit`, `push`. 커밋은 조정자가 한다.
3. **추적되지 않는 기존 파일을 건드리지 않는다**: `인증서/`, `artifacts/`, `output/`, `.codex*`, `backend/build-*`, `frontend/test-results/`의 기존 폴더(`p2` 포함), `frontend/shots/` 등.
4. **공개 저장소다.** 코드, 테스트, 메시지에 실제 서버 주소, 실제 모델 이름, 키, 사람 이름, 이메일을 넣지 않는다. 예시는 `http://127.0.0.1:1234`, `https://intense.example.test`, `intense-model`, `동네 빵집` 같은 가짜 값만 쓴다.
5. **시스템 프롬프트의 규칙 1, 3, 4, 5, 6, 7, 8, 9 는 한 글자도 바꾸지 않는다.** 규칙 2 만 §3.3 의 문장으로 바꾼다. 분위기나 연결에 따라 규칙을 다르게 만들지 않는다. 시스템 프롬프트는 상수 하나뿐이다.
6. **일반 사용자에게 제공자, 주소, 모델, 키를 알리지 않는다** (AI-PROV-01). 상태 응답과 오류에는 §3.2 의 필드만 나간다. 로그에 분위기, 메모, 프롬프트, 출력을 남기지 않는다.
7. **일기 저장 코드는 바꾸지 않는다.** `DiaryDialog.vue`는 CSS 두 줄만 고친다 (§6.4).
8. **수정 금지**: `application.yml`, `package.json`, lock 파일, `build.gradle`, `frontend/src/style.css`, `App.vue`, `frontend/e2e/fixtures/`, `DiaryPlace*` Java 파일, `LedgerAiAnalysisPropertiesTest.java`(줄 끝이 섞여 있다), Flyway 폴더.
9. **옛 관리자 엔드포인트의 3개 기능 목록**(`AdminOpsControlService` 201, 743, 1101행 근처의 `List.of(LEDGER_ANALYSIS, IMAGE_ANALYSIS, EXCEL_IMPORT)`)은 그대로 둔다.
10. **줄 끝을 유지한다.** 파일마다 다르다(§4 표). 고치기 전후에 `git ls-files --eol -- <경로>`의 `w/` 값이 같아야 한다. Git Bash 의 `sed -i` 는 CRLF 를 깨뜨릴 수 있으니 편집 도구를 쓰거나 결과를 바로 확인한다. `grep -c -U -P '\r\r' <경로>`는 0. 새 파일은 LF, BOM 없음.
11. **CSS 함정.** 전역 스타일이 색과 모서리를 `!important`로 덮는다. 일기 쪽 색·테두리·배경은 반드시 `html body .app-shell .integrated-calendar .X:not(#ic-diary-boost) { … !important }` 선택자로 칠하고 `--ic-*` 토큰만 쓴다. 클래스 이름에 `chip`, `badge`, `tag`, `modal`, `dialog`를 쓰지 않는다. `<section>` 태그를 쓰지 않는다.
12. 줄 번호는 기준 커밋 기준이다. 항상 함수 이름이나 문자열로 다시 찾는다.
13. 줄 수 제한 스크립트(`verify-service-decomposition-plan.ps1`)는 `LedgerAiAnalysisService.java`, `TravelService.java`만 본다. **이번에 고치는 Java 파일에는 줄 수 제한이 없다.**

---

## 1. 현행 요약과 기준선

- 패널: `frontend/src/components/integrated-calendar/DiaryAssistPanel.vue` (482줄), 순수 로직과 문구: `frontend/src/lib/diaryAssist.js` (318줄).
  - 지금 순서: 제목 → 안내 → 키워드 2줄(줄마다 입력 2칸 + 버튼 3개) → 메모 2줄 → 접힌 "방식·분위기·분량" → 기록 → 안내문 → 만들기 버튼. 루트 전체가 스크롤되어 버튼이 화면 밖에 있다.
- 서버: `backend/src/main/java/com/playdata/calen/calendar/assist/`. `DiaryAssistService` → `DiaryAssistPromptBuilder` → `DiaryAssistAiClient.generate` → `DiaryAssistOutputPolicy`.
- 연결 설정: `LedgerAiFeature`(4개) → `LedgerAiAnalysisProperties`의 기능별 설정 → `AdminOpsControlService`가 `admin_ops_control_settings` 테이블에 저장. 저장·시험·모델 덮어쓰기·켜기는 이미 `CONNECTABLE_FEATURES` 목록을 돈다.
- 관리자 화면: `adminAiConfig.js`의 `AI_FEATURES` 배열 하나가 표, 카드, 검증, 저장 payload 를 모두 만든다. 항목을 하나 더하면 줄이 하나 더 생긴다.
- 장소 찾기(`DiaryPlaceSuggestService`)도 같은 일기 연결을 `DiaryAssistAiClient.complete(...)`로 쓴다. **장소 찾기는 계속 ‘일기 도움’ 연결만 쓴다.**

기준선 (2027-01-02, 이 컴퓨터, 기준 커밋에서 직접 실행)

| 무엇 | 결과 |
|---|---|
| `npm run test:unit` | 483개 통과, 실패 0 |
| Playwright 3개 스펙 (workers 3, 4.6분) | 192 통과, 42 건너뜀, 실패 0. `integrated-calendar` 126 통과/8 건너뜀, `diary-map-pins` 37/31, `admin-ai-routing` 29/3 |
| Gradle (§5 의 명령, 2분 47초) | 228개 통과, 실패 0 |
| `verify-ai-provider-safety-contract.ps1`, `verify-service-decomposition-plan.ps1` | 통과 |
| `verify-no-utf8-bom.ps1` | Windows PowerShell 5.1 에서는 메서드가 없어 실행되지 않는다. CI(pwsh)에서만 돈다. 여기서는 `head -c 3 <파일> \| xxd -p`로 확인한다 |

---

## 2. 설계 결정과 이유

### 2.1 메모 한도 4,000자
- 같은 연결의 장소 찾기가 이미 본문 6,000자를 보낸다(`DiaryAssistProperties.placeMaxTextLength`). 4,000자는 그보다 작으므로 시간 제한(읽기 75초)과 큐 설정을 바꿀 필요가 없다.
- 한국어 4,000자는 대략 2,400~3,200 토큰, 시스템 프롬프트 약 1,000, 출력 최대 1,200 이다. 8k 문맥 창에 들어간다. 더 늘리면 작은 로컬 모델이 앞부분을 잃는다.
- 숫자는 서버 `DiaryAssistLimits.DEFAULT`, 프론트 `DIARY_ASSIST_LIMITS.notesMax` 두 곳에만 둔다. 프롬프트 빌더의 `1000` 상수는 없애고 `DiaryAssistLimits.DEFAULT.notesMaxLength()`를 쓴다.

### 2.2 분위기를 밖으로 꺼낸다
‘진하게’가 이제 어느 AI 로 보낼지를 정한다. 접힌 구역 안에 있으면 무엇이 골라졌는지 모른 채 보내게 된다. 네 글자짜리 네 개라 390px 폰에서도 한 줄에 들어간다(정적 시안으로 확인). 방식과 분량은 자주 바꾸지 않으므로 접어 둔다.

### 2.3 연결을 고르는 곳은 하나
새 클래스 `DiaryAssistConnection.forTone(tone, properties)` 한 곳이다. 기준은 전용 연결의 **켜짐 여부 하나뿐**이다. "연결 안 함"은 저장될 때 꺼짐이 되므로 따로 볼 필요가 없다.

### 2.4 분위기와 연결의 조합 (서버 동작의 전부)

| ‘일기 도움’ | ‘진하게 전용’ | ‘진하게’ 초안 | 다른 분위기 초안, 장소 찾기 |
|---|---|---|---|
| 정상 | 연결 안 함 / 꺼짐 | ‘일기 도움’ 연결 (지금과 같음) | ‘일기 도움’ 연결 |
| 정상 | 켜짐, 설정 정상 | **전용 연결**. 실패·시간 초과·거절이면 평소 오류 | ‘일기 도움’ 연결 |
| 정상 | 켜짐, 설정 오류 (허용 호스트에 없음, 키 없음 등) | 503 `DIARY_ASSIST_NOT_CONNECTED`, `field: "tone"`. AI 를 부르지 않는다 | ‘일기 도움’ 연결 |
| 꺼짐 / 연결 안 함 / 설정 오류 | 무엇이든 | 일기 도움 전체를 못 쓴다 (지금과 같은 안내) | 못 쓴다 |

마지막 줄의 이유: 일기 도움을 끈 관리자는 일기 글이 밖으로 나가지 않기를 기대한다. 전용 연결만 남아 계속 전송되면 안 된다. 또 `available`은 장소 찾기도 함께 쓰는 값이라 뜻을 바꾸지 않는다.

### 2.5 단축키는 넣지 않는다 ★
메모에서 Enter 는 줄바꿈이다. Ctrl+Enter 로 만들기를 넣는 안은 뺐다. 한글 입력기는 마지막 글자가 늘 조합 중이라 첫 번째 입력이 무시되는 일이 잦다.

### 2.6 지표 이름을 나눈다 ★
전용 연결의 호출은 `workflow="diary-assist-intense"`로 기록한다. 같은 이름으로 합치면 전용 서버만 죽었을 때 보이지 않는다. 기존 알림 규칙은 `workflow`별로 묶거나 전체를 더하므로 규칙 파일은 고치지 않는다.

---

## 3. 패키지 사이의 약속 (그대로 베껴 쓴다. 혼자 바꾸지 않는다)

### 3.1 이름

| 무엇 | 값 |
|---|---|
| enum / 설정 키 | `LedgerAiFeature.DIARY_ASSIST_INTENSE` / `diary-intense` |
| `LedgerAiFeature.from` 이 받는 값 | `diary-intense`, `diary-assist-intense` |
| 속성 | `LedgerAiAnalysisProperties.diaryIntense` (`getDiaryIntense` / `setDiaryIntense`), 기본 `LedgerAiFeatureSettings.disabledByDefault()` |
| DB 설정 키 | `ai.routing.connection.diary-intense`, `ai.routing.model.diary-intense`, `ai.routing.enabled.diary-intense`, `ai.feature.diary-intense.*` (모두 기존 코드가 `settingKey()`로 만든다) |
| 관리자 저장 `PUT /api/admin/ops-control/ai/config` | `features["diary-intense"] = { source, serverKey, model, enabled }` |
| 관리자 스냅샷 `GET /api/admin/ops-control` | `ai.diaryAssistIntense` (다른 기능과 같은 형태), 맨 바깥 `diaryIntenseAiServer`, 그리고 `ai.featureConnections` / `featureModels` / `featureEnabled` 의 `"diary-intense"` |
| 서버 쪽 상태 라벨 | `Diary assist (intense)` |
| 화면 이름 | `일기 도움 · 진하게 전용` (가운뎃점 앞뒤로 빈칸) |

### 3.2 일기 도움 API

`GET /api/integrated-calendar/diary/assist/status`
```json
{ "available": true, "reason": "READY", "canConfigure": false,
  "limits": { "minKeywordRows": 0, "maxKeywords": 12, "keywordMaxLength": 40, "detailMaxLength": 300, "notesMaxLength": 4000, "maxItems": 30, "existingTextMaxLength": 16000 },
  "unavailableTones": [] }
```
- `unavailableTones`: 지금 쓸 수 없는 분위기 값. ‘일기 도움’이 정상이고 전용 연결이 켜져 있는데 설정 오류일 때만 `["INTENSE"]`. `available: false`면 항상 `[]`. 이유는 싣지 않는다. 필드가 없으면 프론트는 `[]`로 본다.

`POST /api/integrated-calendar/diary/{date}/assist` 요청 형태는 그대로다. 검증만 바뀐다.

| 상황 | 상태 / code / field | message |
|---|---|---|
| `keywords`가 null 이거나 `[]`, 메모 있음 | 정상 | |
| 키워드도 메모도 없음 (빈칸만 있는 메모 포함) | 400 `DIARY_ASSIST_INVALID` `notes` | `전체 메모나 키워드 중 하나는 입력해 주세요.` |
| 메모 4,000자 초과 (코드포인트) | 400 `DIARY_ASSIST_INVALID` `notes` | `전체 메모는 4,000자까지 입력할 수 있습니다.` |
| 글자 없는 키워드 줄, 13개, 길이 초과 | 지금과 같음 | |
| 전용 연결 설정 오류인데 `tone: "INTENSE"` | 503 `DIARY_ASSIST_NOT_CONNECTED` `tone` | `고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.` |

### 3.3 프롬프트

규칙 2 의 새 문장 (한 줄로 쓴다):
```text
2. 전체 메모가 일기의 중심 재료다. 메모에 적힌 순서와 흐름을 따라 쓴다. 메모가 요청한 분량보다 길면 문장을 줄여 골고루 담고, 적힌 일을 통째로 빼지 않는다. 키워드가 함께 있으면 메모를 보충하는 재료로 쓰고, 메모와 겹치는 일은 한 번만 쓴다. 메모 없이 키워드만 있으면 그날 일어난 순서대로 주어진 것이니 순서를 바꾸지 말고 시간 흐름대로 쓴다. 키워드의 세부 내용은 해당 장면을 풍부하게 하는 데 쓴다.
```
사용자 메시지의 순서: 날짜 → 작성 방식 → 분위기 → 분량 → **`전체 메모:\n…\n`** (있을 때) → **`키워드 (일어난 순서):\n1. …`** (키워드가 있을 때만) → 오늘의 기록 → 지금까지 쓴 일기. 머리글 글자는 지금 그대로다.

### 3.4 화면 선택자 (테스트가 기댄다)

| 대상 | 선택 방법 |
|---|---|
| 메모 | `panel.getByRole('textbox', { name: '전체 메모', exact: true })`, `#diary-assist-notes` |
| 분위기 | `panel.getByRole('radio', { name: '진하게' })`. 묶음은 `getByRole('radiogroup', { name: '분위기' })` |
| 키워드 구역 | `panel.locator('details.diary-assist__keywords')`, 여는 곳은 그 안의 `summary` |
| 키워드 n / 세부 | `getByRole('textbox', { name: '키워드 1', exact: true })` / `'키워드 1 세부 내용'` (지금과 같음) |
| 위로 / 삭제 / 추가 | `키워드 2 위로 이동` / `키워드 2 삭제` / `키워드 추가`. **‘아래로 이동’은 없다** |
| 방식·분량 | `details.diary-assist__options`, 요약 값 `.diary-assist__options .diary-assist__summary-value` = `새로 쓰기 · 보통` |
| 만들기 / 취소 / 초안 / 오류 | 지금과 같음 (`초안 만들기`, `다시 만들기`, `취소`, region `AI 초안`, `getByRole('alert')`) |
| 관리자 줄 | `tr[data-feature="diary-intense"]` / `li[data-feature="diary-intense"]`, `getByLabel('일기 도움 · 진하게 전용 AI 서버')`, `… 모델`, switch `… 사용`, button `… 연결 테스트` |

---

## 4. 물결, 패키지, 파일 주인

| 물결 | 패키지 | 새 파일 | 고치는 파일 |
|---|---|---|---|
| 1 | **A 백엔드** | `…/calendar/assist/DiaryAssistConnection.java`, 테스트 `DiaryAssistConnectionTest.java`, `…/ledger/ai/LedgerAiDiaryIntenseSettingsTest.java` | 아래 A 목록 |
| 1 | **B 일기 패널** | 없음 | `frontend/src/lib/diaryAssist.js`(CRLF), `frontend/src/components/integrated-calendar/DiaryAssistPanel.vue`(LF), `…/DiaryDialog.vue`(CRLF, CSS 2줄), `frontend/tests/unit/diaryAssist.test.js`(CRLF), `frontend/e2e/integrated-calendar.spec.js`(CRLF), `frontend/e2e/diary-map-pins.spec.js`(LF) |
| 1 | **C 관리자 화면** | 없음 | `frontend/src/lib/adminAiConfig.js`(LF), `frontend/src/components/AdminAiConfigPanel.vue`(CRLF), `frontend/src/components/AdminWorkspace.vue`(CRLF), `frontend/tests/unit/adminAiConfig.test.js`(LF), `frontend/e2e/admin-ai-routing.spec.js`(CRLF) |
| 2 | **D 마감** | 없음 | 물결 1 이 끝난 뒤 위 파일 전부의 주인. 보정만 한다 |

A 목록 (`backend/src/main/java/com/playdata/calen/` 아래)
- LF: `calendar/assist/DiaryAssistLimits.java`, `DiaryAssistService.java`, `DiaryAssistStatusResponse.java`, `DiaryAssistException.java`
- CRLF: `calendar/assist/DiaryAssistInput.java`, `DiaryAssistPromptBuilder.java`, `DiaryAssistAiClient.java`, `ledger/ai/LedgerAiFeature.java`, `ledger/ai/LedgerAiAnalysisProperties.java`, `account/service/AdminOpsControlService.java`, `account/dto/AdminAiControlResponse.java`, `account/dto/AdminOpsControlResponse.java`
- 테스트 (모두 CRLF): `DiaryAssistInputTest`, `DiaryAssistPromptBuilderTest`, `DiaryAssistAiClientTest`, `DiaryAssistServiceTest`, `DiaryAssistControllerTest`, `AdminAiConfigUpdateTest`
- 문서·스크립트 (CRLF): `docs/ai_provider_safety_contract.md`, `scripts/verify-ai-provider-safety-contract.ps1`

세 패키지는 서로의 코드를 기다리지 않는다. e2e 는 API 를 모두 흉내 내므로 B 와 C 는 백엔드 없이 끝까지 확인할 수 있다.

---

## 5. 같이 쓰는 작업 폴더의 명령

| 패키지 | 개발 서버 | Playwright | Gradle | 단위 테스트 | `npm run build` |
|---|---|---|---|---|---|
| A | 없음 | 없음 | **A 만** | 없음 | 안 함 |
| B | 5182 | 지정 스펙 2개, workers 3 | 금지 | 자기 파일, 끝에 전체 | 안 함 |
| C | 5183 | `admin-ai-routing`, workers 2 | 금지 | 자기 파일, 끝에 전체 | 안 함 |
| D | 5181 | 스펙 3개, workers 4 | 한다 | 전체 | 한다 |

5174 번은 다른 프로그램이 쓴다. 전체 Playwright worker 는 합쳐 6개를 넘기지 않는다.

```bash
# --- 백엔드 (backend/ 에서, A 와 D 만) ---
export JAVA_HOME=/c/jdk-17
./gradlew test --tests 'com.playdata.calen.calendar.assist.*' --tests '*AdminAiConfigUpdateTest' \
  --tests 'com.playdata.calen.ledger.ai.LedgerAi*Settings*' --tests '*LedgerAiAnalysisPropertiesTest' \
  --tests '*AdminOpsControl*' --tests '*BackendArchitectureTest'

# --- 프론트 (frontend/ 에서) ---
node --test tests/unit/diaryAssist.test.js          # B.  C 는 adminAiConfig.test.js
npm run test:unit                                    # 끝날 때. 남의 파일에서 난 실패는 보고만 한다
npm run dev -- --host 127.0.0.1 --port <포트> --strictPort     # 백그라운드로. "ready in" 뒤에 테스트 시작
E2E_BASE_URL=http://127.0.0.1:<포트> E2E_START_LOCAL_SERVER=0 \
  npm run test:e2e:smoke -- e2e/<스펙>.spec.js --reporter=list --workers=<n> --output=test-results/diary-memo-<패키지>
# 일부만: -g "diary assist"   한 프로젝트만: --project=chromium-desktop | chromium-mobile

# 끝나면 자기 서버만 끈다 (자기 포트의 PID)
pid=$(netstat -ano | grep LISTENING | grep "127.0.0.1:<포트> " | awk '{print $NF}' | head -1); [ -n "$pid" ] && taskkill //PID $pid //F //T

# --- 계약 스크립트 (저장소 루트, 읽기만) ---
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-ai-provider-safety-contract.ps1
```
- `--reporter=list`와 `--output`을 **항상** 준다. 빼면 `playwright-report/`나 남의 결과 폴더를 덮어쓴다. 스펙 이름 없이 전체를 돌리지 않는다.
- B 와 C 의 개발 서버는 같은 폴더를 본다. 남이 파일을 저장하면 화면이 새로 그려져 테스트가 깨질 수 있다. 실패하면 그 테스트만 한 번 더 돌리고, **두 번 이어서** 실패해야 진짜 실패로 본다.
- `npm install`, 의존성 추가, `vite --force`를 하지 않는다. 남의 프로세스를 끄지 않는다.

---

## 6. 화면 설계 (패키지 B)

### 6.1 배치와 크기

패널은 세 구역이다. 바깥 대화상자(일기 머리, 일기 바닥의 "일기 삭제 · 글자 수 · 완료")는 그대로다.

```text
[넓은 화면, 처음 열었을 때]  폭 22~30rem            [메모를 채우고 키워드를 열었을 때: 가운데만]
┌──────────────────────────────────────┐          │ 전체 메모              1,284 / 4,000  │
│ AI 일기 도움                       ✕ │ 머리     │ ┌────────────────────────────────┐ │
├──────────────────────────────────────┤ 고정     │ │ (패널 높이의 52%까지 늘어남)     ▲│ │
│ 전체 메모                  0 / 4,000 │          │ │ 그 뒤로는 칸 안에서 스크롤       ▼│ │
│ 적은 순서를 따라 일기로 정리합니다.  │          │ └────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │          │ 분위기                              │
│ │ 예: 아침에 동네 빵집에 들렀다. … │ │ 가운데   │ [담백하게][따뜻하게][돌아보며][진하게]│
│ │          (약 14rem)              │ │ 여기만   │ ▣ 키워드 (선택)            1개    ˄ │
│ │                                  │ │ 스크롤   │ 1 [ 동네 빵집              ] [↑][✕] │
│ └──────────────────────────────────┘ │          │   [ 세부 내용 (선택)              ] │
│ 분위기                               │          │ [+ 키워드 추가]              1 / 12 │
│ [담백하게][따뜻하게][돌아보며][진하게]│          │ ▣ 방식·분량      새로 쓰기 · 보통 ˅ │
│ ▣ 키워드 (선택)  꼭 들어갈 낱말이… ˅ │          │ ☐ 오늘 기록 함께 보내기 (4개)       │
│ ▣ 방식·분량       새로 쓰기 · 보통 ˅ │
│ ☐ 오늘 기록 함께 보내기 (4개)        │          [휴대폰·좁은 창: step]
│ ☐ 지금까지 쓴 일기도 참고하기        │          머리가 [‹ 일기로] AI 일기 도움 으로 바뀌고
│ 초안은 확인한 뒤에만 …               │          나머지 순서와 구조는 같다. 폭 21rem 이하에서
├──────────────────────────────────────┤ 바닥     분위기 버튼은 2×2. 화면 키보드가 올라와
│ ‘초안 만들기’를 누르면 … 전송됩니다. │ 고정     패널 높이가 24rem 이하가 되면 세 구역을
│ [           초안 만들기            ] │          풀고 패널 전체가 함께 스크롤된다.
└──────────────────────────────────────┘
```

상태별로 달라지는 곳

| 상태 | 가운데 | 바닥 |
|---|---|---|
| 만드는 중 | 맨 아래에 "AI 초안" 칸이 생기고 `초안을 만드는 중입니다.` (이전 초안이 있으면 흐리게) | `[만드는 중…](비활성) [취소]` |
| 결과 | "AI 초안" 묶음의 윗줄이 가운데 구역 맨 위로 오게 스크롤. 초안 칸은 패널 높이의 55%까지, 그 뒤 칸 안 스크롤. 아래에 `[일기에 넣기]` 또는 `[끝에 추가][전체 바꾸기]`, `[초안 버리기]` | `[다시 만들기]` |
| 오류 | 바뀌지 않음. 입력과 이전 초안을 그대로 둔다 | 버튼 위에 오류 띠(`role="alert"`) |
| 입력 없음 | 메모 테두리 빨강 + 메모 아래 오류 문장, 포커스는 메모 | 그대로 |
| 꺼짐 / 연결 없음 / 상태 확인 실패 / 오프라인 | 맨 위에 지금과 같은 안내 띠. 입력은 계속 할 수 있다 | 만들기 비활성 |
| ‘진하게’만 못 씀 | ‘진하게’를 골랐을 때만 분위기 아래에 안내 띠. 고르는 것 자체는 막지 않는다 | ‘진하게’인 동안만 만들기 비활성 |

크기: 메모 `min-height: clamp(11rem, 34cqh, 16rem)`, `max-height: max(11rem, 52cqh)`, 글자 1rem(16px 미만이면 iOS 가 화면을 확대한다), 줄 간격 1.65. 누르는 것은 모두 높이 2.75rem 이상.
정적 시안 측정값: 패널 480×648px 에서 메모 448×220px, 바닥 114px. 390×700px(휴대폰)에서 메모 358×238px, 키워드 칸 폭 238px. 320px 폭에서도 글자가 넘치지 않았다.

### 6.2 문구 표 (`ASSIST_COPY`)

| 키 | 값 | 비고 |
|---|---|---|
| `intro` | 삭제 | |
| `notesLabel` | `전체 메모` | "(선택)" 삭제 |
| `notesHint` | `적은 순서를 따라 일기로 정리합니다.` | 새로 |
| `notesPlaceholder` | `예: 아침에 동네 빵집에 들렀다. 오후에는 비가 와서 집에서 책을 읽었다. 조금 피곤했지만 마음은 편했다.` | |
| `keywordsSummary` | `키워드 (선택)` | 새로 |
| `keywordsEmpty` | `꼭 들어갈 낱말이 있을 때` | 새로. 채운 키워드가 0개일 때 요약 값 |
| `keywordsCount` | `count => \`${count}개\`` | 새로 |
| `optionsSummary` | `방식·분량` | |
| `rowMinimum`, `errKeywordNeeded` | 삭제 | |
| `errInputNeeded` | `전체 메모나 키워드 중 하나는 입력해 주세요.` | 새로. 서버 문구와 같다 |
| `toneUnavailable` | `label => \`‘${label}’는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.\`` | 새로 |
| `toneAdminHint` | `관리자 페이지 › AI 및 서버 제어판 › AI 연결에서 ‘일기 도움 · 진하게 전용’의 서버 설정을 확인하거나 꺼 주세요.` | 새로. `canConfigure`일 때만 |
| `keepNotice` | `초안은 확인한 뒤에만 일기에 들어갑니다. 입력한 내용은 이 브라우저에만 임시 보관됩니다.` | 새로. 가운데 구역 끝 |
| `ASSIST_NOTICE` (상수) | `‘초안 만들기’를 누르면 메모, 키워드, 고른 기록이 관리자가 연결한 AI 서버로 전송됩니다.` | 바닥. 보내기 전에 늘 보여야 한다 |

나머지 문구는 그대로다.

### 6.3 `diaryAssist.js` 변경

1. `DIARY_ASSIST_LIMITS`: `minRows` 삭제, `notesMax: 4000`. 문구는 §6.2.
2. `createAssistForm()`: `keywords: []`. `removeKeywordRow`: 최소 줄 검사를 빼고 범위 검사만 남긴다. `moveKeywordRow`는 그대로 둔다.
3. `validateAssistForm`: 세부만 있는 줄의 오류(`errKeywordFirst`)는 그대로. 그 오류가 없고, 글자 있는 키워드가 0개이고, `notes.trim()`도 비면 `errors.notes = ASSIST_COPY.errInputNeeded`.
4. `parseAssistState`: `v`는 1 그대로다(옛 저장본이 그대로 읽혀야 한다). 글자도 세부도 빈 줄은 버린다. 2줄로 채우던 `while` 줄은 삭제한다. 세부만 있는 줄은 남긴다.
5. `assistErrorMessage`: `code`가 `DIARY_ASSIST_NOT_CONNECTED`이고 `field === 'tone'`이면 `message`를 `고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.`로 돌려준다(`ASSIST_COPY.toneRefused`로 추가). 다른 값은 그대로.
6. `assistFieldToErrorKey('keywords')` → `null` (줄이 없을 수 있다. 오류 띠로만 알린다).
7. 내보내는 이름은 지우지 않는다. `DiaryPlaceSuggestions.vue`, `diaryPlaceSuggest.js`, `IntegratedCalendarWorkspace.vue`, `DiaryDialog.vue`가 함께 쓴다.

### 6.4 `DiaryDialog.vue` 변경 (CSS 2줄뿐)

```css
.diary__workspace[data-layout='editor-assist'] { grid-template-columns: minmax(0, 1fr) minmax(22rem, 30rem); … }
.diary__workspace[data-layout='map-editor-assist'] { grid-template-columns: minmax(18rem, 22rem) minmax(24rem, 1fr) minmax(20rem, 28rem); … }
```
`grid-template-areas`는 그대로 둔다. 일기 편집기는 1,024px 창에서 32rem, 지도까지 연 1,280px 창에서 28rem 이 남는다.

### 6.5 `DiaryAssistPanel.vue` 템플릿

"(기존)"이라고 쓴 곳은 지금 마크업을 그대로 옮긴다. `#diary-assist`, `role="region"`, `data-layout`, 두 개의 `sr-only` 알림 문단은 유지한다.

```html
<div id="diary-assist" ref="rootEl" class="diary-assist" :data-layout="layout" role="region" aria-labelledby="diary-assist-title">
  <div ref="frameEl" class="diary-assist__frame">
    <div class="diary-assist__head"> … (기존) … </div>
    <p class="sr-only" role="status" …>{{ liveMessage }}</p>  <p class="sr-only" role="status" …>{{ moveMessage }}</p>

    <div ref="scrollEl" class="diary-assist__scroll">
      <!-- 상태 안내 4종 (기존: checking / unavailable / error / offline) -->

      <div class="diary-assist__field">
        <div class="diary-assist__label-row">
          <label class="diary-assist__label" for="diary-assist-notes">{{ C.notesLabel }}</label>
          <span id="diary-assist-notes-count" class="diary-assist__count">{{ form.notes.length.toLocaleString('ko-KR') }} / {{ LIMITS.notesMax.toLocaleString('ko-KR') }}</span>
        </div>
        <p id="diary-assist-notes-hint" class="diary-assist__hint">{{ C.notesHint }}</p>
        <textarea id="diary-assist-notes" v-model="form.notes" data-autosize rows="6" class="diary-assist__input diary-assist__memo"
          :maxlength="LIMITS.notesMax" :placeholder="C.notesPlaceholder" :aria-invalid="errors.notes ? 'true' : undefined"
          :aria-describedby="[errors.notes && errorId('notes'), 'diary-assist-notes-hint', 'diary-assist-notes-count'].filter(Boolean).join(' ')"
          @input="autosize($event.target)" />
        <p v-if="errors.notes" :id="errorId('notes')" class="diary-assist__error">{{ errors.notes }}</p>
      </div>

      <div class="diary-assist__field">
        <span id="diary-assist-tone-label" class="diary-assist__label">{{ C.toneLabel }}</span>
        <div role="radiogroup" aria-labelledby="diary-assist-tone-label" :aria-describedby="toneBlocked ? 'diary-assist-tone-note' : undefined" class="diary-assist__tones">
          <label v-for="item in ASSIST_TONES" :key="item.value" class="diary-assist__tone">
            <input v-model="form.tone" type="radio" name="diary-assist-tone" :value="item.value" class="diary-assist__tone-input"><span class="diary-assist__tone-text">{{ item.label }}</span>
          </label>
        </div>
        <div v-if="toneBlocked" id="diary-assist-tone-note" class="diary-assist__warn">
          <CalendarIcon name="warning" :size="16" />
          <div class="diary-assist__warn-text"><div>{{ toneBlockedText }}</div><div v-if="canConfigure" class="diary-assist__warn-sub">{{ C.toneAdminHint }}</div></div>
        </div>
      </div>

      <details class="diary-assist__fold diary-assist__keywords" :open="keywordsOpen" @toggle="onKeywordsToggle">
        <summary class="diary-assist__summary"><span>{{ C.keywordsSummary }}</span><span class="diary-assist__summary-value">{{ keywordsSummaryValue }}</span><CalendarIcon name="chevron-down" :size="16" class="diary-assist__summary-icon" /></summary>
        <div class="diary-assist__fold-body">
          <ol class="diary-assist__rows" :aria-label="C.keywordListLabel">
            <!-- 줄: 번호 | 키워드 입력 | [위로][삭제], 다음 줄에 세부 내용(전체 폭). 입력·오류·id·data-* 속성은 (기존) -->
          </ol>
          <!-- 추가 버튼(data-add-row 속성을 더한다)과 개수, 12개 안내 (기존) -->
        </div>
      </details>

      <details class="diary-assist__fold diary-assist__options" …(기존 open/toggle)>
        <summary class="diary-assist__summary"> … 위와 같은 세 칸, 값은 optionsSummary … </summary>
        <!-- 방식 라디오(기존), 분량 select(기존). 분위기 select 는 삭제 -->
      </details>

      <!-- 오늘 기록, 금액, 지금까지 쓴 일기 (기존) -->
      <p class="diary-assist__hint">{{ C.keepNotice }}</p>
      <p v-if="storageFailed" class="diary-assist__hint">{{ C.storageFailed }}</p>
      <div v-if="draft || generating" ref="draftWrapEl" class="diary-assist__draft-wrap"> … (기존) … </div>
    </div>

    <div class="diary-assist__foot">
      <p v-if="errorText" class="diary-assist__alert" role="alert">{{ errorText }}</p>
      <p v-if="cancelledNote && !generating" class="diary-assist__hint">{{ C.cancelled }}</p>
      <p id="diary-assist-notice" class="diary-assist__hint">{{ ASSIST_NOTICE }}</p>
      <div class="diary-assist__actions"> … 만들기 / 취소 / 대기 시간 (기존) … </div>
    </div>
  </div>
</div>
```
키워드 줄의 DOM 순서는 번호 → 키워드 입력(과 오류) → 도구 버튼 → 세부 내용(과 오류)이다. 첫 줄의 ‘위로’는 숨기지 말고 `disabled`로 둔다.

### 6.6 `DiaryAssistPanel.vue` 스크립트

```js
const frameEl = ref(null), scrollEl = ref(null), draftWrapEl = ref(null)
const unavailableTones = ref([])
const keywordsOpen = ref((restored?.form.keywords.length || 0) > 0)   // 저장된 키워드가 있으면 처음부터 연다

// applyStatus() 에 한 줄 추가
unavailableTones.value = Array.isArray(result.unavailableTones) ? result.unavailableTones.filter(tone => typeof tone === 'string') : []

const toneLabel = computed(() => ASSIST_TONES.find(item => item.value === form.value.tone)?.label || '')
const toneBlocked = computed(() => statusState.value === 'ready' && unavailableTones.value.includes(form.value.tone))
const toneBlockedText = computed(() => C.toneUnavailable(toneLabel.value))
watch(toneBlocked, blocked => { if (blocked) liveMessage.value = toneBlockedText.value })
watch(() => form.value.tone, () => { errorText.value = '' })
const filledKeywords = computed(() => rows.value.filter(row => row.text.trim()).length)
const keywordsSummaryValue = computed(() => filledKeywords.value ? C.keywordsCount(filledKeywords.value) : C.keywordsEmpty)
```
- `canGenerate`에 `&& !toneBlocked.value`를 더한다. `atMinRows`는 삭제한다. `optionsSummary`는 방식과 분량만 잇는다.
- **자동 높이**: `autosize(el)`은 높이를 `auto`로 되돌리기 전에 `frameEl`과 `scrollEl`의 `scrollTop`을 기억했다가 끝에 되돌린다(글을 칠 때 화면이 튀지 않게). `resizeAll()`은 `[data-autosize]` 전부를 대상으로 한다. 세부 내용 칸에도 `data-autosize`를 붙인다.
- **다시 재야 하는 때**: 패널은 `v-show`로 숨겨지므로 `ResizeObserver`로 `rootEl`을 지켜본다. 폭이 0 이 아니고 지난번과 달라졌을 때만 `resizeAll()`. 폭 0(숨김)도 지난번 값으로 기록해야 다시 보일 때 재진다. 언마운트에서 `disconnect()`. 키워드 구역을 열 때와 `focusStart()`에서도 부른다.
```js
async function onKeywordsToggle(event) {
  keywordsOpen.value = event.target.open
  if (!event.target.open) return
  if (!rows.value.length) await addRow()      // 비어 있는 구역을 열면 첫 줄을 만들고 포커스한다
  else { await nextTick(); resizeAll() }
}
```
- `removeRow`: 남은 줄이 없으면 `[data-add-row]` 버튼으로 포커스한다.
- `moveRow(index, delta)` → `moveRowUp(index)` 하나로 줄인다. 옮긴 뒤 아직 첫 줄이 아니면 그 줄의 ‘위로’ 버튼에, 첫 줄이 되었으면 그 줄의 키워드 입력에 포커스한다.
- `focusError(key)`: `'notes'`면 `#diary-assist-notes`에 포커스. 키워드 오류면 `keywordsOpen.value = true` 뒤 `nextTick` 하고 포커스. 줄이 없으면 아무것도 하지 않는다.
- `focusStart()`: 메모가 비어 있으면 메모에, 아니면 제목에 포커스한다.
- `generate()` 성공 뒤 `draftWrapEl.value?.scrollIntoView?.({ block: 'start' })`.
- `generate()` 오류 처리: `NOT_CONNECTED`이고 `info.field === 'tone'`이면 `statusCache = null`로 두고 `unavailableTones`에 `payload.tone`을 더한다. **패널 전체를 `unavailable`로 바꾸지 않는다.** 그 밖의 `DISABLED` / `NOT_CONNECTED`는 지금처럼 처리한다.
- 키워드에서 Enter → 세부, 세부에서 Enter → 다음 줄 또는 새 줄, Shift+Enter → 줄바꿈, `composingKey` 검사(한글 조합 중 무시)는 그대로 둔다. 메모에는 `keydown` 처리를 붙이지 않는다.

### 6.7 CSS

바뀌거나 새로 생기는 것만 적는다. 색·테두리·배경은 §0-11 의 부스트 선택자로 옮겨 쓴다.

```css
.diary-assist { container: diary-assist / size; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0; color: var(--ic-text); }  /* 루트는 더 이상 스크롤하지 않는다 */
.diary-assist__frame { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.diary-assist__head { flex: none; padding: .5rem 1rem .25rem; }
.diary-assist__scroll { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: .75rem; padding: .25rem 1rem 1rem; }
.diary-assist__foot { flex: none; display: grid; gap: .5rem; padding: .625rem 1rem .75rem; border-top: 1px solid var(--ic-grid-line); }
.diary-assist__foot .diary-assist__btn--primary { flex: 1 1 10rem; }
.diary-assist__label-row { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
html body .app-shell .integrated-calendar textarea.diary-assist__memo:not(#ic-diary-boost) { min-height: clamp(11rem, 34cqh, 16rem); max-height: max(11rem, 52cqh); padding: .75rem; overflow-y: auto; font-size: 1rem; line-height: 1.65; }
.diary-assist__tones { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .375rem; }
.diary-assist__tone { position: relative; display: grid; cursor: pointer; }
/* 입력은 보이지 않게 라벨 전체를 덮는다. 전역 input 스타일을 이기려면 부스트 선택자와 !important 가 필요하다 */
…tone-input { position: absolute; inset: 0; width: 100% !important; height: 100% !important; min-height: 0; margin: 0; opacity: 0; cursor: pointer; }
…tone-text { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 2.75rem; padding: .25rem; border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important; font-size: .875rem; font-weight: 600; white-space: nowrap; }
…tone-input:checked + …tone-text { border: 2px solid var(--ic-accent) !important; background: var(--ic-accent-soft) !important; font-weight: 800; }  /* 색 말고도 굵기와 테두리로 구별된다 */
…tone-input:focus-visible + …tone-text { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-assist__fold { display: grid; }
.diary-assist__fold-body { display: grid; gap: .625rem; padding-top: .625rem; }
.diary-assist__summary-value { margin-left: auto; text-align: right; }
.diary-assist__summary-icon { flex: none; }
.diary-assist__fold[open] > .diary-assist__summary .diary-assist__summary-icon { transform: rotate(180deg); }
.diary-assist__row { display: grid; grid-template-columns: 1.25rem minmax(0, 1fr) auto; gap: .375rem; align-items: start; }   /* 세부 내용 칸은 grid-column: 2 / -1 */
.diary-assist__draft { max-height: max(12rem, 55cqh); }
@container diary-assist (max-width: 21rem) { .diary-assist__tones { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container diary-assist (max-height: 24rem) {   /* 화면 키보드, 가로로 눕힌 휴대폰 */
  .diary-assist__frame { display: block; overflow: auto; overscroll-behavior: contain; }
  .diary-assist__scroll { overflow: visible; }
  html body .app-shell .integrated-calendar textarea.diary-assist__memo:not(#ic-diary-boost) { min-height: 7rem; max-height: max(7rem, 70cqh); }
  .diary-assist__draft { max-height: none; }
}
```
기존 `@container diary-assist (max-width: 23.9rem)` 두 블록은 삭제한다. `.diary-assist__options { display: grid }`와 `__option-body`는 `__fold` / `__fold-body`로 바꾼다. 요약 줄에는 지금 접힘 표시가 없으니 아이콘을 꼭 넣는다.

---

## 7. 패키지별 지시

### 7.1 패키지 A — 백엔드

읽을 것: §0, §2.1, §2.3, §2.4, §2.6, §3.1~3.3, §4, §5. 코드는 `calendar/assist/` 의 `DiaryAssist*.java` 전체, `LedgerAiAnalysisProperties.java` 28~48·240~345행, `AdminOpsControlService.java` 60~110·1099~1132·1198~1312·1407~1507행.

**A-1 한도와 검증**
- `DiaryAssistLimits.DEFAULT = new DiaryAssistLimits(0, 12, 40, 300, 4000, 30, 16000)`.
- `DiaryAssistInput.keywords()`: null 이나 빈 목록이면 `List.of()`. 나머지 검사는 그대로.
- `DiaryAssistInput.from()`: 메모 길이 검사 바로 뒤에 `if (keywords.isEmpty() && notes.isEmpty()) throw DiaryAssistException.invalid("notes", "전체 메모나 키워드 중 하나는 입력해 주세요.");`. 메모 초과 문구의 숫자를 `4,000`으로.

**A-2 프롬프트** — 규칙 2 를 §3.3 으로 바꾼다. `build()`에서 메모 블록을 키워드 블록 앞으로 옮기고, 키워드 머리글은 키워드가 있을 때만 쓴다. `clean(input.notes(), DiaryAssistLimits.DEFAULT.notesMaxLength(), true)`.

**A-3 연결 고르기** — 새 파일 `DiaryAssistConnection.java`:
```java
/** The only place that maps a diary tone to an AI connection. */
final class DiaryAssistConnection {
    private DiaryAssistConnection() {}

    static LedgerAiFeature forTone(DiaryAssistInput.Tone tone, LedgerAiAnalysisProperties properties) {
        boolean dedicated = tone == DiaryAssistInput.Tone.INTENSE
                && properties.featureSettings(LedgerAiFeature.DIARY_ASSIST_INTENSE).isEnabled();
        return dedicated ? LedgerAiFeature.DIARY_ASSIST_INTENSE : LedgerAiFeature.DIARY_ASSIST;
    }
}
```

**A-4 클라이언트** (`DiaryAssistAiClient`)
```java
static final String INTENSE_WORKFLOW = "diary-assist-intense";

/** Returns validated plain diary text from the given connection. A failure is never retried on another connection. */
public String generate(LedgerAiFeature connection, Prompt prompt) {
    return execute(properties.featureConfig(connection), prompt, diarySpec(connection), DiaryAssistOutputPolicy::requireUsable);
}
public <T> T complete(Prompt prompt, ChatSpec spec, Function<String, T> parse) {
    return execute(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST), prompt, spec, parse);   // 이 글자 그대로 (계약 스크립트가 찾는다)
}
private <T> T execute(LedgerAiFeatureConfig config, Prompt prompt, ChatSpec spec, Function<String, T> parse) {
    return requestQueue.execute(config, () -> call(config, prompt, spec, parse));
}
```
`diarySpec(connection)`은 workflow 만 `connection == DIARY_ASSIST_INTENSE ? INTENSE_WORKFLOW : WORKFLOW`로 바꾼다. 인자 하나짜리 `generate(Prompt)`는 **남기지 않는다**(연결 고르기를 건너뛸 수 있다). 시간 제한, 온도, 토큰, 큐, 인증 헤더는 두 연결이 같은 코드를 탄다.

**A-5 서비스** (`DiaryAssistService`)
- `reason()`은 `reason(LedgerAiFeature.DIARY_ASSIST)`를 부르게 하고, 본문은 `private String reason(LedgerAiFeature feature)`로 옮긴다. `DiaryPlaceSuggestService`가 쓰는 `reason()`의 뜻은 그대로다.
- `status()`: `READY`일 때만 `Arrays.stream(Tone.values()).filter(tone -> !READY.equals(reason(DiaryAssistConnection.forTone(tone, aiProperties)))).map(Enum::name).toList()`, 아니면 `List.of()`.
- `generate()`: 기존 두 검사 뒤, `rateLimiter.acquire` **앞에** `LedgerAiFeature connection = DiaryAssistConnection.forTone(input.tone(), aiProperties); if (!READY.equals(reason(connection))) throw DiaryAssistException.toneUnavailable();`. 호출은 `aiClient.generate(connection, prompt)`.
- `DiaryAssistStatusResponse`의 끝에 `List<String> unavailableTones`. `DiaryAssistException.toneUnavailable()`은 §3.2 표대로(503, `DIARY_ASSIST_NOT_CONNECTED`, field `tone`).

**A-6 설정**
- `LedgerAiFeature`: 값 `DIARY_ASSIST_INTENSE("diary-intense")`를 끝에, `from()`에 `case "diary-intense", "diary-assist-intense"`.
- `LedgerAiAnalysisProperties`: 필드·getter·setter(§3.1, null 이면 `disabledByDefault()`), `featureSettings`와 `featureStatusMessage`의 switch 에 한 줄씩.
- `AdminOpsControlService`: `CONNECTABLE_FEATURES`에 추가 / `getSnapshot` 마지막 인자로 `probeAiServer(LedgerAiFeature.DIARY_ASSIST_INTENSE, probed)`(‘일기 도움’ 점검 **뒤**여야 한다. 라벨 바꿔치기가 앞부분이 같은 글자를 쓴다) / `updateFeatureAi`의 switch 를 `aiProperties.featureSettings(feature)`로 / `allRoutingConnections`에서 두 일기 기능을 모두 넣기(주석의 "four"도 고친다) / `aiControl()` 마지막 인자로 `featureAiControl(LedgerAiFeature.DIARY_ASSIST_INTENSE)` / `featureLabel` / `applyPersistedSettings`와 `persistRuntimeSettings`에 한 줄씩.
- DTO: `AdminAiControlResponse` 끝에 `AdminAiFeatureConfigResponse diaryAssistIntense`, `AdminOpsControlResponse` 끝에 `AdminAiServerStatusResponse diaryIntenseAiServer`.
- 옛 설정은 그대로 읽힌다. 새 키가 없으면 꺼짐이다.

**A-7 문서와 스크립트**
- `docs/ai_provider_safety_contract.md`: Scope 표의 "Diary assist" 행에 선택적 키 `diary-intense`를 적고, AI-PROV-14 아래에 행을 더한다.
  `| AI-PROV-15 | The INTENSE diary tone may use its own administrator-chosen connection (feature key diary-intense, off by default). Only a draft request with that tone uses it, and only while the base diary-assist connection is ready; a failure or refusal there is returned as an error and is never retried on another connection. The same system prompt, sanitizing, host allowlist, queue, timeouts, rate limits, output policy and metrics apply, and no system-prompt rule depends on the tone or the connection. Users only learn which tone is unavailable. | (아래 새 테스트 이름들) |`
- 스크립트: `$diaryAiClient` 검사에 `'"diary-assist-intense"'`, 프롬프트 빌더 검사에 `'미성년자가 관련된 성적인 내용'`, 계약 문서 검사에 `'AI-PROV-15'`를 더하고, `DiaryAssistConnection.java`가 `Tone.INTENSE`와 `LedgerAiFeature.DIARY_ASSIST_INTENSE`를 담는지 한 줄을 더한다.

**A-8 테스트** (기존 테스트의 `generate(any())` → `generate(any(), any())`, `.generate(PROMPT)` → `.generate(LedgerAiFeature.DIARY_ASSIST, PROMPT)`, `setDiary(disabledByDefault())`로 되돌리는 곳에 `setDiaryIntense(disabledByDefault())`도 추가)

| 파일 | 바꾸거나 더할 것 |
|---|---|
| `DiaryAssistInputTest` | `rejectsNoKeywords` → `requiresNotesOrKeyword`(null, `[]`, 빈칸 메모 → field `notes`). `acceptsNotesWithoutKeywords`(null 과 `[]`). `rejectsNotesOver4000`(4,000 통과, 4,001 거절, 이모지 4,000개 통과). 나머지 유지 |
| `DiaryAssistPromptBuilderTest` | `notesComeBeforeKeywords`, `omitsKeywordSectionWhenOnlyNotes`(`키워드 (일어난 순서)`와 `1. `이 없음), `keepsFullNotesUpTo4000`. `pinsEveryRuleExceptTheMaterialRule`: **고치기 전 파일의 규칙 1, 3~9 줄(27행, 29~38행)을 글자 그대로 문자열 상수로 옮겨** 각 줄이 들어 있는지 본다. `systemPromptIsTheSameForEveryTone` |
| `DiaryAssistConnectionTest` (새, LF) | 네 분위기 × 전용 꺼짐/켜짐 8가지. INTENSE+켜짐만 전용 |
| `DiaryAssistAiClientTest` | 전용 연결을 `https://intense.example.test`(모델 `intense-model`, 키 `test-key`)로 두는 도우미를 더하고: `intenseConnectionGetsTheFullSystemPrompt`(주소·모델·`Bearer test-key`, `$.messages[0].content` == `SYSTEM_PROMPT`), `intenseRefusalIsBadOutputAndNeverFallsBack`(`{"ok":false,"diary":""}`와 `{"ok":false,"diary":"<20자 이상 글>"}` 모두 `DIARY_ASSIST_BAD_OUTPUT`, HTTP 호출은 전용 주소로 한 번뿐), `intenseFailuresDoNotCallTheBaseConnection`(500, 시간 초과), `recordsIntenseWorkflowTag`, `completeStaysOnTheBaseConnection`(전용을 켜 두고 장소 찾기 spec 호출 → 기본 주소) |
| `DiaryAssistServiceTest` | `intenseToneUsesDedicatedConnectionWhenEnabled`(프롬프트에 미성년자 규칙과 "적힌 것보다 수위를 높이거나" 문장 포함), `intenseToneUsesBaseConnectionWhenDedicatedIsOff`, `otherTonesNeverUseDedicatedConnection`, `misconfiguredDedicatedConnectionRefusesOnlyIntense`(허용되지 않은 호스트 → code/field, client 호출 0번, 횟수 제한도 쓰지 않음, 같은 상태에서 PLAIN 은 성공, `status().unavailableTones()`), `dedicatedConnectionIsIgnoredWhenDiaryAssistIsOff`, `refusalIsReturnedWithoutSecondCall`. `rejectsOversizedInputs`는 4,001자로 |
| `DiaryAssistControllerTest` | 상태 필드 이름에 `unavailableTones` 추가. 전용 연결을 켠 상태에서도 주소·모델·키가 본문에 없음. `{"keywords":[]}`의 field 는 `notes`. `{"notes":"…"}`만으로 200 |
| `AdminAiConfigUpdateTest` | `savesAndReloadsIntenseConnection`(두 일기 기능을 다른 서버에. 설정 키, 모델 덮어쓰기, 재시작 뒤 유지), `oldSettingsLoadWithIntenseOff`(새 키가 없는 DB), `legacyFeatureEndpointAcceptsIntense`. `snapshotDedupesIdenticalEndpoints`에 전용을 더해 점검 1번, 라벨 `Diary assist (intense)` |
| `LedgerAiDiaryIntenseSettingsTest` (새, LF) | 기본 꺼짐, `setDiaryIntense(null)`, `from()` 별칭, 상태 문구 |

완료 조건: §5 의 Gradle 명령 전부 통과(기준 228개보다 늘어야 한다), 계약 스크립트 통과, 줄 끝 유지, `git diff`에서 규칙 2 외의 시스템 프롬프트 줄이 바뀌지 않음.

### 7.2 패키지 B — 일기 패널

읽을 것: §0, §2, §3.2, §3.4, §5, §6 전부. 코드는 §4 의 B 파일.

순서: `diaryAssist.js` → 단위 테스트 → 패널 스크립트·템플릿 → CSS → e2e.

단위 테스트 `diaryAssist.test.js`

| 기존 테스트 | 바꿀 내용 |
|---|---|
| `rows start at two…` | 0줄에서 시작, 12줄까지, 0줄까지 줄어듦 |
| `validation: …` | 빈 폼 → `notes` 오류(`errInputNeeded`). 메모만 → ok. 키워드만 → ok. 세부만 있는 줄 → 메모가 있어도 `keywords.N.text`. 이어 쓰기 검사는 그대로 |
| `storage: round trip…` | 줄을 채우지 않음. **옛 저장본**(`v:1`, 줄 2개 중 1개 빈칸, 메모, `tone: 'INTENSE'`) → 줄 1개, 메모와 분위기 유지. 메모 5,000자 → 4,000자 |
| `errors map…` / `field mapping` | `NOT_CONNECTED` + `field:'tone'` 문구, `'keywords'` → `null` |
| payload 테스트 | 메모만 있을 때 `keywords: []` |

e2e. 도우미를 더한다: `memo(panel)`, `openKeywords(panel)`(summary 클릭 뒤 키워드 1 이 보이고 포커스). `integrated-calendar.spec.js` 73행 mock 을 §3.2 의 새 한도와 `unavailableTones: []`로 바꾼다.

| 기존 테스트 | 바꿀 내용 |
|---|---|
| `…drafts from ordered keywords…` | 처음 포커스는 메모, 키워드 칸 0개. 구역을 열고 줄을 추가해 지금 시나리오를 이어 간다. ‘아래로’ 없음 |
| `…appends…`, `…replace-all…`, `…day items…`, `…cancelled`, `…amount privacy…`, `…provider errors…`, `…disabled states…` | `kw(panel, 1).fill(…)` → `memo(panel).fill(…)`. 확인 내용은 그대로 |
| `…keeps inputs across reopen…` | 메모와 키워드를 모두 확인. 다시 열면 키워드 구역이 열려 있다 |
| `…intense tone…` | `getByRole('radio', { name: '진하게' }).check()`. 네 개의 순서, 요약 값 `새로 쓰기 · 보통`, 다시 열어도 체크 유지 |
| `…field error…on the matching row` | 구역을 열고 줄을 2개로 만든 뒤 지금 시나리오 |
| `…validates…` | 빈 채로 누르면 메모에 `aria-invalid`와 포커스. 메모를 채우고 세부만 쓴 줄 → 구역이 닫혀 있어도 열리고 그 키워드에 포커스 |
| `…wide screens` | 그대로 + 만들기 버튼 `toBeInViewport()` |
| `…keyboard flow` | 구역을 여는 것부터. 모든 줄을 지우면 `키워드 추가`에 포커스 |
| `diary-map-pins.spec.js` 544행 | `'키워드 1'` → `'전체 메모'`. 다른 줄은 고치지 않는다 |

새 e2e
1. `diary assist writes from the memo alone`: 메모만 채워 만들기. 요청이 `{ keywords: [], notes: '…' }`, 오류 없음.
2. `diary assist memo grows and the generate button stays in view`: 60줄을 넣어 메모 높이가 처음보다 커지고 패널 높이의 60%를 넘지 않음. 그때도, 가운데 구역을 끝까지 내려도 `초안 만들기`가 `toBeInViewport({ ratio: 1 })`. 두 프로젝트 모두.
3. `diary assist loads a draft saved by the previous version`: `calen:diary-assist:2:2024-02-15`에 옛 형태를 넣고 연다.
4. `diary assist blocks only the unavailable tone`: 상태 `unavailableTones: ['INTENSE']`. ‘진하게’ → 안내 띠, 버튼 비활성, `canConfigure: false`면 "관리자 페이지"가 없음. ‘따뜻하게’ → 활성. 이어서 상태는 정상인데 POST 가 503(`field: 'tone'`)인 경우: 패널 전체가 막히지 않고 다른 분위기로 만들 수 있음.
5. `diary assist stacks into one scroll area when the panel is short`: 창 높이를 줄여(예: 900×420) 만들기 버튼까지 스크롤해서 누를 수 있음.

완료 조건: `diaryAssist.test.js` 전부, `integrated-calendar`와 `diary-map-pins` 두 스펙 전부 통과. 1440×900 과 390×844 에서 처음 화면, 키워드 열림, 결과, 오류를 `default`와 `toss`(localStorage `calen-theme-mode`) 두 테마로 `test-results/diary-memo-B/`에 찍어 **직접 본다**: 글자 대비, 잘린 글자, 가로 스크롤, 두 겹 스크롤막대가 없는지.

### 7.3 패키지 C — 관리자 화면

읽을 것: §0, §2.4, §3.1, §3.4, §5.

**C-1 `adminAiConfig.js`**
- `diary` 항목: `startsOff: true`를 더하고 안내를 `켜면 사용자가 ‘초안 만들기’를 누를 때 메모, 키워드와 고른 기록이 이 서버로 전송됩니다.`로.
- 바로 아래에 새 항목:
```js
{
  key: 'diary-intense', label: '일기 도움 · 진하게 전용', configKey: 'diaryAssistIntense', statusKey: 'diaryIntenseAiServer', startsOff: true,
  hint: '분위기가 ‘진하게’인 초안만 이 서버로 보냅니다. 연결하지 않거나 끄면 ‘진하게’도 ‘일기 도움’ 서버를 씁니다. 켠 뒤 이 서버에서 오류가 나면 다른 서버로 넘기지 않고 오류를 알립니다.',
},
```
- 새 순수 함수:
```js
/** A connection that is switched on but not used right now. '' when there is nothing to say. */
export function featureNotice(featureKey, draft) {
  if (featureKey !== 'diary-intense') return ''
  const own = draft?.features?.['diary-intense'], base = draft?.features?.diary
  if (!own || own.source === 'NONE' || !own.enabled) return ''
  return base && base.source !== 'NONE' && base.enabled ? '' : '‘일기 도움’이 꺼져 있어 이 연결은 쓰이지 않습니다. ‘일기 도움’을 먼저 켜 주세요.'
}
```

**C-2 `AdminAiConfigPanel.vue`**
- 217행: `if (was !== 'SERVER') feature.enabled = !AI_FEATURES.find((item) => item.key === featureKey)?.startsOff`. 서버를 골라도 스위치는 관리자가 직접 켠다.
- 표(632행)와 카드(697행)의 안내 문단 바로 위에 `<p v-if="featureNotice(feature.key, draft)" class="admin-ai-probe" data-tone="warn">{{ featureNotice(feature.key, draft) }}</p>`.
- 상태 글자(`연결 안 함`, `꺼짐`, `연결됨`, `설정 확인 필요`, `저장 후 적용`)와 테스트 버튼은 기존 코드가 그대로 처리한다. 이름이 두 줄로 접히는 것은 괜찮다. 휴대폰 카드도 반복문이 만든다.

**C-3 `AdminWorkspace.vue`**
- `aiFeatureLabel`에 `if (feature === 'diary-intense') return '일기 도움 · 진하게 전용'`.
- 기본이 꺼짐인 연결이 고장처럼 보이지 않게 한다 ★: `function isAiFeatureOff(feature) { return aiFeatureConfigFor(feature)?.enabled === false }`를 더하고
  - `aiFeatureServerStateLabel`: 상태가 있고 꺼져 있으면 `꺼짐`.
  - 1510행: `{{ reachableAiFeatureCount() }} / {{ AI_FEATURE_KEYS.filter((feature) => !isAiFeatureOff(feature)).length }} 정상`. `reachableAiFeatureCount`도 꺼진 것은 세지 않는다.
  - 1525~1550행의 카드와 표: 꺼진 기능은 제공자·모델·주소·측정값 대신 `-`, 메시지 대신 `사용하지 않는 연결입니다.` (꺼진 기능은 서버가 전역 기본 주소를 돌려주므로 그대로 보이면 오해한다).
- 1506행 문구를 `가계부, 이미지/OCR, 엑셀 추출, 일기 도움(진하게 전용 포함) 기능별 서버를 별도 점검합니다.`로, 1511행 끝에 `<br>진하게 전용: {{ aiFeatureServerStateLabel('diary-intense') }}`.

**C-4 테스트**
- 단위: 키 목록과 개수(181, 193, 207행 근처)를 5개로. `createAiConfigDraft`는 새 필드가 **없는 옛 스냅샷**에서 `diary-intense`를 `{ source: 'NONE', serverKey: null, model: '', enabled: false }`로 만든다. `featureNotice`의 네 경우. 두 일기 항목 모두 `startsOff`.
- e2e: `FEATURES`, `connections`, `featureEnabled`에 새 키. 첫 테스트 제목의 four → five. 새 테스트 `maps a dedicated server for the intense diary tone`: 전용 줄에 서버와 모델을 고르면 스위치는 꺼진 채, 켜면 "먼저 켜 주세요" 안내가 보이고, ‘일기 도움’을 연결하고 켜면 사라진다. 저장 payload 의 `features['diary-intense']`, 전용 줄의 연결 테스트가 고른 서버로 가는지, 두 프로젝트(표와 카드) 모두. `서버 상태` 탭에서 꺼진 전용 연결이 `꺼짐`이고 분모에서 빠지는지.

완료 조건: `adminAiConfig.test.js` 전부, `admin-ai-routing.spec.js` 전부 통과. 1440px 과 390px 에서 두 테마로 눈으로 확인.

### 7.4 패키지 D — 마감 (물결 1 이 모두 끝난 뒤 한 명)

1. 약속 대조: `diary-intense`, `diaryAssistIntense`, `diaryIntenseAiServer`, `unavailableTones`, `전체 메모나 키워드 중 하나는 입력해 주세요.`, `4000`이 백엔드와 프론트에 §3 과 같은 글자로 있는지 `grep`.
2. `npm run test:unit` 전체, 스펙 3개 전부(workers 4), `npm run build`.
3. §5 의 Gradle 명령에 `--tests 'com.playdata.calen.account.*'`, `--tests 'com.playdata.calen.ledger.ai.*'`를 더해 실행.
4. 계약 스크립트 `verify-ai-provider-safety-contract.ps1`, `verify-service-decomposition-plan.ps1`, `verify-admin-audit-contract.ps1`, `verify-env-sync.ps1`.
5. `git diff --stat`에 §4 의 파일만 있고 줄 끝이 뒤집힌 파일(전체가 바뀐 것)이 없는지. 새 파일 BOM 확인. 실제 주소·이름·키가 없는지 diff 를 눈으로 읽는다.
6. 시스템 프롬프트 diff 가 규칙 2 한 줄뿐인지 확인한다.
7. 지도 + 편집기 + AI 패널 세 칸(1,440px, 1,280px), 1,024px 두 칸, 900px 단계 보기, 390px, 844×390(가로)을 두 테마로 찍어 확인한다.
8. 자기 서버를 끄고, 무엇을 돌렸고 결과가 어땠는지 기준선과 나란히 보고한다.

---

## 8. 리스크와 알아 둘 것

- **‘진하게’ 전용 모델에는 자체 거름 장치가 없을 수 있다.** 그러면 시스템 프롬프트의 규칙(미성년자 관련 성적 내용 거절, 적힌 수위보다 높이지 않기)이 유일한 장치인데, 모델이 지시를 어기면 막지 못한다. 이번 작업은 규칙을 그대로 전달하고 `{"ok": false}`를 오류로 처리하는 것까지 보장한다. 서버에서 결과를 한 번 더 검사하는 단계는 이번 범위가 아니다(§9-2).
- 로컬 서버 하나에 두 모델을 올리면 모델을 바꿔 싣느라 첫 ‘진하게’ 요청이 75초를 넘을 수 있다. 그때는 시간 초과 오류가 뜨고 다시 만들면 된다. 시간 제한은 바꾸지 않는다.
- 로컬 모델의 문맥 창이 4k 면 긴 메모에서 오류가 나거나 앞부분이 잘린다. 8k 이상으로 싣기를 권한다.
- 전용 서버에 키를 넣지 않으면 기존 규칙대로 같은 제공자의 전역 키가 쓰인다. 다른 기능과 같은 동작이며 이번에 바꾸지 않는다.
- `container-type: size`는 높이가 정해진 칸에서만 쓸 수 있다. 패널은 높이가 정해진 대화상자의 격자 칸이라 괜찮다. 다른 곳에 패널을 옮기면 높이가 0 이 된다.

## 9. 열린 점 (기본값으로 진행한다)

1. ‘일기 도움’을 꺼 둔 채 ‘진하게 전용’만 쓰는 것을 허용할지 → 기본: 허용하지 않음.
2. 전용 모델의 결과를 서버에서 한 번 더 검사하는 안전장치를 따로 만들지 → 기본: 이번에는 만들지 않음. 만든다면 별도 작업으로.
3. 메모 4,000자가 충분한지 → 기본: 4,000자. 늘리려면 §2.1 의 두 숫자와 오류 문구, 모델의 문맥 창을 함께 본다.
