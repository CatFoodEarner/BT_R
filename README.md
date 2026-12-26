# 아기시간 (Agisigan · BabyTime 스타일 개인화 육아 PWA)

로컬 우선(`0ms` 저장) · Google Drive 실시간 공동 동기화 · Google Tasks(1홉 초고속 조회) · Google Calendar(`3일 요약` + `[기록]` 일정 자동 수집) 연동을 지원하는 개인화 육아 기록 PWA입니다.

---

## 1. 앱 접속 및 설치 방법 (PWA)

### 1) 웹에서 바로 접속
* **공식 배포 주소:** https://catfoodearner.github.io/BT_R/
* 로그인 없이도 **로컬 단독 모드**로 즉시 기록·통계·성장곡선 기능을 사용할 수 있습니다.

### 2) 스마트폰 홈 화면에 앱으로 설치 (PWA)
* **Android (Chrome 권장)**
  1. Chrome으로 https://catfoodearner.github.io/BT_R/ 에 접속합니다.
  2. 브라우저 우측 상단 **`⋮` 메뉴 → `홈 화면에 추가` (또는 `앱 설치`)**를 누릅니다.
  3. 홈 화면 아이콘으로 실행하면 주소창 없는 풀스크린 앱처럼 동작합니다.
* **iPhone / iPad (Safari 필수)**
  1. **Safari**로 https://catfoodearner.github.io/BT_R/ 에 접속합니다.
  2. 하단 **공유 버튼(□↑) → `홈 화면에 추가`**를 선택합니다.
* **업데이트 반영 방법:** 새 기능이 배포된 뒤 반영이 안 보이면 PWA 앱을 완전히 종료 후 다시 실행하거나 브라우저를 강력 새로고침하세요.

### 3) 로컬 개발 / 빌드 실행
```powershell
cd app
npm install
npm run dev      # 로컬 개발 서버 (http://localhost:5173)
npm test         # Vitest 단위 테스트
npm run build    # TypeScript 검사 + 프로덕션 PWA 빌드
```

---

## 2. 주요 기능

* **즉시 저장 (`0ms` 지연 · 오프라인 동작):** 모든 기록·라이브 타이머·설정이 기기 내부 `IndexedDB`에 즉시 반영되며 오프라인에서도 동일하게 동작합니다.
* **17종 활동 기록 & 빠른 입력:**
  * 모유(좌·우·양쪽·순서별 라이브 타이머 및 추천 방향), 분유, 유축수유, 유축, 이유식(`ml`/`g` 및 재료 태그), **물**, 낮잠, 밤잠, 기저귀(배변색 스와치), 목욕, 터미타임, 놀이, 체온, 투약, 사용자 정의(안약 등), 성장, 기타
  * 수면 기록 팝업의 **`지금 일어났어요`** 원클릭 기상 버튼 및 모든 기록의 시작/종료 **`지금`** 버튼 지원
* **시각화 및 통계:**
  * 타임라인 날짜별 일일 누적 요약 배지 + 기록별 상세 카드
  * **24시간 전 항목 토글 패턴 차트** (원하는 항목만 선택·프리셋 저장)
  * **WHO / 질병관리청(KDCA) 0~24개월 표준 성장곡선** (체중·신장·머리둘레 백분위 자동 계산)
  * 새벽 수유용 다크모드 지원
* **베이비타임 기존 데이터 일괄 불러오기:** `Activity_*.zip`, `Diary_*.zip`, `growth.zip`, `.txt` 파일을 해시 기반 중복 제거로 한 번에 등록합니다.
* **음성(Gemini / OK Google) 양방향 연동:**
  * **조회:** Google Tasks `'아기시간'` 목록(1홉) 및 Google Calendar 요약으로 초고속 응답
  * **기록:** Google Calendar(또는 Tasks)에 `[기록]` 항목을 추가하면 아기시간 앱 동기화 시 자동으로 파싱해 Drive JSON에 합산

---

## 3. Google 연동 및 인증 방법 비교

목적과 사용 패턴에 따라 3가지 방식 중 선택해 사용할 수 있습니다.

| 구분 | 방법 A. Apps Script 브리지 *(추천)* | 방법 B. Google Cloud OAuth Client ID | 로컬 단독 모드 |
| --- | --- | --- | --- |
| **세션 만료** | **만료 없음 (영구 자동 갱신)** | 약 **1시간마다 만료** (상단 주황 구름 탭 필요) | 해당 없음 |
| **앱 실행 시 동작** | 켜자마자 무음 자동 동기화 | 1시간 이내만 자동, 만료 시 버튼 1회 탭 | 로컬 저장만 수행 |
| **배우자 기기 연동** | 가능 (각자 계정 배포 권장) | 가능 (테스트 사용자 등록 + 공유 코드) | 단일 기기 전용 |
| **초기 설정 난이도** | 2분 (코드 2개 복사·웹앱 배포) | 5분 (Cloud Console + OAuth 설정) | 0분 (설정 불필요) |

> **왜 표준 OAuth(방법 B)는 1시간마다 만료되나요?**  
> GitHub Pages 같은 정적 웹앱에는 `Client Secret`을 보관할 백엔드 서버가 없어, Google이 장기 Refresh Token 대신 1시간짜리 Access Token만 발급합니다. 브라우저 보안 정책상 사용자 클릭 없이 팝업을 띄울 수 없어, 1시간이 지나면 상단 구름 버튼이 **주황색(`세션 만료 · 구름 아이콘 눌러 동기화`)**으로 바뀝니다. 이를 완전히 없애려면 **방법 A(Apps Script 브리지)**를 사용하세요.

---

### 방법 A. Google Apps Script 브리지 설정 (세션 만료 없음 · 2분 완성)

본인 Google 계정에 개인용 Apps Script 웹앱 1개를 배포해, Google 서버가 `ScriptApp.getOAuthToken()`으로 새 토큰을 발급하고 개인 비밀키로 검증해 전달하는 구조입니다.

1. 아기시간 앱 **설정 탭 → `영구 자동 동기화 (Apps Script 브리지)`**에서 **`비밀키 생성`** 버튼을 눌러 랜덤 비밀키를 만듭니다.
2. **`2분 설치 가이드 & 코드 복사`**를 열어 복사 버튼이 보이게 둡니다.
3. 본인 Google 계정으로 [script.google.com](https://script.google.com/home/start)에 접속해 **새 프로젝트**를 생성합니다.
4. 좌측 세로 메뉴바 맨 아래 **⚙️ 프로젝트 설정** → **`편집기에서 "appsscript.json" 매니페스트 파일 표시`** 체크박스를 켭니다.
5. 좌측 **`</> 편집기`**로 돌아가 파일 2개를 아래처럼 덮어씁니다.
   * **`appsscript.json`**: 앱 설정 탭의 **`appsscript.json 복사`** 버튼을 눌러 전체 덮어쓰기 후 저장(`Ctrl+S`)
   * **`코드.gs` (`Code.gs`)**: 앱 설정 탭의 **`Code.gs 복사`** 버튼(방금 만든 비밀키 자동 포함)을 눌러 전체 덮어쓰기 후 저장(`Ctrl+S`)
6. 우측 상단 **`배포 → 새 배포 → 유형: 웹 앱`**을 선택합니다.
   * **다음 사용자로 실행:** `나 (본인 이메일)`
   * **액세스 권한이 있는 사용자:** **`모든 사용자`** *(필수 — 비밀키로 보호되며, `모든 사용자`여야 브라우저 CORS 차단 없이 동작합니다)*
   * **배포 → 액세스 승인** 클릭 → 경고 화면 시 `고급 → ...(안전하지 않음)(으)로 이동 → 허용`
7. 발급된 **웹 앱 URL**(`https://script.google.com/macros/s/.../exec`)을 복사해 아기시간 앱 설정 탭 **`Apps Script 웹앱 URL`** 칸에 넣고 **`브리지 연결 및 동기화`**를 누르면 완료됩니다.

<details>
<summary>참고용 템플릿: appsscript.json &amp; Code.gs (앱 설정 탭에서 원클릭 복사 가능)</summary>

`appsscript.json`
```json
{
  "timeZone": "Asia/Seoul",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "webapp": {
    "executeAs": "USER_DEPLOYING",
    "access": "ANYONE_ANONYMOUS"
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/drive",
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile"
  ]
}
```

`Code.gs`
```javascript
const BRIDGE_SECRET = "여기에_비밀키_입력";

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  var maxLen = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function doPost(e) {
  try {
    const cache = CacheService.getScriptCache();
    const failCount = parseInt(cache.get("bridge_fail_count") || "0", 10);
    if (failCount >= 5) {
      return jsonOut({ ok: false, error: "인증 시도가 너무 많아 15분간 차단되었습니다." });
    }
    const expectedSecret =
      PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET") || BRIDGE_SECRET;
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    if (!expectedSecret || !safeEqual(String(body.secret || ""), expectedSecret)) {
      cache.put("bridge_fail_count", String(failCount + 1), 900);
      return jsonOut({ ok: false, error: "비밀키가 일치하지 않습니다." });
    }
    cache.remove("bridge_fail_count");
    const token = ScriptApp.getOAuthToken();
    const email = Session.getActiveUser().getEmail() || "";
    return jsonOut({
      ok: true,
      access_token: token,
      expires_in: 3000,
      email: email
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return jsonOut({ ok: true, status: "ready" });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
```

> **주의:** `appsscript.json`이나 `Code.gs`를 나중에 수정했다면 반드시 **`배포 → 배포 관리 → 수정(연필) → 버전: 새 버전 → 배포`**를 눌러야 웹앱 URL에 변경이 반영됩니다.

</details>

---

### 방법 B. Google Cloud OAuth Client ID 설정 (표준 방식)

개인/가족 전용이므로 앱 심사 없이 **Testing 모드**로 무료 운영할 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트를 만들고 아래 3개 API를 사용 설정합니다:
   * **Google Drive API**
   * **Google Calendar API**
   * **Google Tasks API**
2. **OAuth 동의 화면(데이터 액세스)**:
   * 사용자 유형: **외부(External)**, 게시 상태: **테스트(Testing)** 유지
   * **테스트 사용자**에 엄마·아빠의 Gmail 주소를 모두 추가
   * **범위(Scopes)**에 아래 3개를 추가:
     * `https://www.googleapis.com/auth/drive`
     * `https://www.googleapis.com/auth/calendar`
     * `https://www.googleapis.com/auth/tasks`
3. **사용자 인증 정보 → OAuth 클라이언트 ID 만들기 → 웹 애플리케이션**:
   * **승인된 자바스크립트 원본**에 접속 주소를 추가합니다 (예: `https://catfoodearner.github.io`, 로컬 테스트 시 `http://localhost:5173`).
4. **아기시간 → 설정 탭**에 `Client ID`를 입력하고 **Google 로그인 및 폴더 연결**을 누릅니다. *(동의 화면의 권한 체크박스를 모두 선택해야 Drive/Calendar/Tasks가 정상 동작합니다.)*

---

### 배우자(공동 양육자) 기기 연결 방법

1. 첫 번째 기기에서 Google 연동을 완료하면 Google Drive에 `Agisigan`(또는 설정한 폴더명) 폴더가 생성됩니다.
2. Google Drive에서 해당 폴더를 배우자 Gmail 계정에 **편집자** 권한으로 공유합니다.
3. 첫 번째 기기 **설정 탭 → `내 설정 코드 복사`**를 눌러 배우자에게 보냅니다.
4. 배우자 기기 **설정 탭 → 공유 코드 붙여넣기 & 적용**을 누르고 `양육자 별명`(예: `아빠`)을 입력합니다.
5. **배우자 기기 인증 선택:**
   * **배우자도 OK Google / Gemini 연동을 쓰는 경우 *(추천)*:** 배우자 Google 계정으로도 **방법 A(Apps Script 브리지)**를 1개 따로 배포해 배우자 폰 설정 탭에 연결하세요. Drive 공유 폴더는 함께 쓰면서 캘린더·Tasks는 배우자 개인 계정에 세션 만료 없이 동기화됩니다.
   * **방법 B(OAuth Client ID)를 쓰는 경우:** 공유 코드에 Client ID와 폴더 ID가 자동 포함되므로, 배우자 기기에서 **Google 로그인 및 폴더 연결**만 누르면 됩니다.

### (선택) 앱 내장 AI 채팅용 Gemini API 키

* Google AI Studio에서 무료 `Gemini API Key`를 발급받아 **설정 탭**에 입력하면, **일정·AI 탭** 하단에서 외부 확장 없이 앱 내부 데이터로 직접 질문·분석을 받을 수 있습니다.

---

## 4. 동기화 동작 규칙 & Drive 폴더 구조

### 동기화 실행 타이밍
* **로컬 변경 시:** 저장 후 1.5초 뒤 자동 동기화 (디바운스)
* **앱 실행 및 복귀 시:** 앱 마운트 직후, 백그라운드에서 복귀 시(`visibilitychange`, `focus`, `online`) 즉시 동기화
* **주기적 백그라운드 동기화:** 화면이 열려 있는 동안 **20초마다** 실행
* **동시성 제어:** `inFlightSync` 잠금(Mutex)으로 여러 트리거가 겹쳐도 1회씩 순차 실행

### Drive 저장 구조 & 충돌 방지 규칙
```text
<Agisigan 공유 폴더>/
├── sync/
│   ├── delta_<caregiverId>_YYYYMM.json   # 당월 양육자별 분리 델타 파일 (동시 기록 무충돌)
│   ├── archive_YYYYMM.json               # 과거 월 통합 아카이브
│   ├── profile.json                      # 아기 프로필 (이름·생년월일·성별·커스텀 슬롯)
│   ├── schedules.json                    # 반복 루틴/일정
│   └── live_timer_<caregiverId>.json     # 양육자별 진행 중 라이브 타이머
├── photos/                               # 기록 첨부 사진
├── [이름] 아기시간 지금현황               # 초경량 1페이지 AI 스냅샷 (Google Docs)
├── [이름] 육아 상세기록 (최근14일)         # 14일 상세 타임라인 (Google Docs)
└── [이름] 일별 육아 통계 (AI용)           # 일별 누적 통계 표 (Google Sheets)
```

* **LWW (Last-Write-Wins):** 동일 `id` 충돌 시 `updatedAt`이 더 최신인 기록을 채택합니다.
* **소프트 삭제 (Tombstone):** 삭제 시 레코드를 지우지 않고 `deletedAt`을 기록해 동기화하므로 삭제한 기록이 되살아나지 않습니다.
* **인박스 수집 및 중복 차단 (`[기록]` / `[입력]`):**
  * Google Calendar(`아기시간` + `primary`, 최근 14일~+2일) 및 Google Tasks(`아기시간` + `@default`)에서 `[기록]`/`[입력]` 항목을 읽습니다.
  * 고정 ID(`gcal_<id>`, `gtask_<id>`), Tombstone 확인, 내용 시그니처(`recordContentKey`) 2중 검사로 중복을 차단합니다.
  * **수면 종료 자동 매칭:** `[기록] 낮잠 종료`·`밤잠 종료`·`기상` 항목이 들어오면 진행 중인 수면 기록(또는 실행 중인 수면 라이브 타이머)을 자동으로 찾아 종료 시각·소요 시간을 채우며, 같은 시작 시각(±10분)의 전체 구간 `[기록] 낮잠`/`밤잠`이 뒤늦게 들어와도 중복 생성 대신 기존 열린 기록을 갱신합니다.
  * 앱이 만든 요약 일정·일반 개인 일정/할 일은 건드리지 않으며, **로컬 DB + Drive JSON + 요약 갱신이 모두 성공한 뒤에만** 임시 `[기록]` 항목을 정리합니다.

---

## 5. Gemini 개인 인텔리전스 지침 & 음성 연동 가이드

### 추천 지침 (조회 = Tasks/Calendar · 추가 = Google Calendar)
아동 관련 키워드 조합으로 인한 안전 필터 오탐을 피하면서, Google Keep으로 새지 않고 캘린더에 정확히 등록되도록 작성된 지침입니다. (**일정·AI 탭**에서 원클릭 복사 가능)

```text
[일일 루틴 로그 조회 및 캘린더 일정 기록 규칙]
1. 조회: 일상 케어, 식사, 수면, 위생, 컨디션 현황이나 통계를 물어보면 Google Drive나 Google Keep을 검색하지 말고, Google Tasks의 '아기시간' 목록과 Google Calendar(오늘·어제 일정)만 조회해 1~2문장으로 답한다. 캘린더에 '[기록]' 일정이 아직 남아 있으면 요약에 합산해 답한다.
2. 추가: 사용자가 방금 한 활동의 등록·추가를 요청하면 Google Keep과 Google Drive는 절대 사용하지 말고, 반드시 Google Calendar에 새 일정(Event)으로 1건 생성한다. ('아기시간' 캘린더가 있으면 우선 사용하고, 지정이 안 되면 기본 캘린더에 생성한다.)
   - 일정 제목: [기록] 항목 내용 (예: [기록] 분유 140ml / [기록] 물 30ml / [기록] 이유식 소고기미음 80g / [기록] 낮잠 시작 / [기록] 낮잠 종료 / [기록] 밤잠 시작 / [기록] 밤잠 종료 / [기록] 체온 36.8도)
   - 수면 시작·종료: 시작 시에는 '[기록] 낮잠 시작' 또는 '[기록] 밤잠 시작', 종료/기상 시에는 해당 시각으로 '[기록] 낮잠 종료' 또는 '[기록] 밤잠 종료'로 생성한다. (시작~종료 구간이 한 번에 주어지면 시작~종료 시각으로 '[기록] 낮잠' 또는 '[기록] 밤잠'을 생성한다.)
   - 시간 설정: 단일 시점(분유·물·이유식·위생 등)은 해당 시각으로 생성한다. 시각 언급이 없으면 현재 시각을 사용한다.
   - 추가 후에는 등록한 시각과 내용만 한 문장으로 짧게 확인한다.
```

### Android / 갤럭시 OK Google · Gemini Live 트러블슈팅
타이핑으로는 동작하는데 **음성(OK Google / Gemini Live)에서만 안 되거나 다른 앱을 물을 때** 아래 순서대로 확인하세요.

1. **Google 앱 · Gemini 앱 계정 일치 확인:** Android `Google` 앱과 `Gemini` 앱 우상단 프로필 계정이 지침을 저장한 계정과 동일한지 확인합니다.
2. **기본 어시스턴트 확인:** `Google 앱 → 설정 → Google 어시스턴트 → Google의 디지털 어시스턴트`가 **`Gemini`**로 지정되어 있어야 합니다.
3. **활동 및 개인 결과 허용:**
   * `Gemini 앱 → 프로필 → Gemini 앱 활동` → **ON**
   * `휴대폰 설정 → Google → Google 앱 설정 → 검색, 어시스턴트 및 Voice → Google 어시스턴트 → 개인 결과` → **ON** (잠금 화면 허용 포함)
   * `Gmail 앱 → 설정 → 해당 계정 → Google Workspace 스마트 기능` → **ON**
4. **삼성 캘린더 / 삼성 노트 / Keep 충돌 해결:**
   * 최신 Gemini에서는 개별 확장 토글이 제거되어 음성 라우터가 *"삼성 캘린더 vs 구글 캘린더 중 무엇을 쓸까요?"*라고 되물을 수 있습니다.
   * **팁 A:** 개인 인텔리전스 최상단에 짧은 독립 문장 추가: `모든 일정 등록과 생활 기록 추가는 되묻지 말고 항상 구글 캘린더(Google Calendar)만 사용한다.`
   * **팁 B:** 말할 때 **`"구글 캘린더에 분유 140 기록해줘"`**처럼 목적지를 붙입니다.
   * **팁 C:** 갤럭시 `삼성 캘린더 앱 → 설정 → 새 일정 기본 저장 위치`를 **Google 계정**으로 바꿔 두면, 삼성 캘린더에 들어가더라도 Google Calendar로 동기화되어 아기시간 앱이 자동으로 수집합니다.

---

## 6. 개인정보 및 보안

* 모든 기록과 사진은 사용자의 기기(`IndexedDB`) 및 사용자 본인 Google 계정(Drive·Calendar·Tasks·개인 Apps Script)에만 저장되며, 개발자나 제3자 서버로 전송되지 않습니다.
* 저장소(`src/`)에는 어떠한 개인 이름, 생년월일, 가족 데이터, OAuth Client ID 또는 Apps Script 비밀키도 포함하지 않습니다.
