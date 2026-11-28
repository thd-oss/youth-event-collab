# 청년부 행사 TF × 맞춤형 임원단 협업 허브 (`event-collab`)

기존 회계 앱과 완전히 독립된 청년부 행사 TF 협업 웹 애플리케이션(PWA)입니다.

## 핵심 특징

1. **Zero-Hardcoding 맞춤형 구조 스튜디오 (`맞춤 설정`)**
   - 임원(상시 직책) 구성, 직책별 4대 권한(Capability), TF 세부 역할, 업무 단계(Phase), 행사 플레이북 템플릿을 회기별로 자유롭게 추가·수정·삭제할 수 있습니다.
   - 새 해 회기 생성 시 전년도 구조를 통째로 복제해 바뀐 부분만 편집할 수 있습니다.
2. **비차단 하이브리드 TF 자원 & 매칭 (`TF 자원`)**
   - 리더십이 직접 앱에서 행사 TF에 자원하거나, 관리자가 매트릭스 테이블에서 회의 결과를 바로 배정·조정할 수 있습니다.
   - 권장 TF 참여 수(기본 2개, 회기별 변경 가능)는 소프트 안내 배지로만 표시되며 1개 참여나 3개 이상 참여를 시스템으로 차단하지 않습니다.
3. **통합 일정 + 경량 핸드오프 (`행사 TF` · `내 허브`)**
   - 단일 업무 레코드를 공유하면서 상시 직책 지원이 필요한 업무만 경량 핸드오프(`요청 준비중 → 임원 요청됨 → 보완 필요 → 지원 완료`)를 켜 임원 전용 인박스에서 모아 처리합니다.
   - 행사 D-Day 변경 시 핀 고정되지 않은 하위 상대 일정(D-N)이 자동 재계산됩니다.
4. **병렬 행사 통합 타임라인 (`타임라인`)**
   - 멀티 트랙 간트 차트와 월간 캘린더로 여러 TF의 선·후행 일정 겹침을 한눈에 비교하고, 상시 직책별·리더별·내 업무만 필터링할 수 있습니다.
5. **역할별 준비 알림 & 개인 캘린더 연동 (`알림·달력`)**
   - 인앱 알림함 + PWA 웹 푸시(모바일/PC) + 개인 토큰 기반 `.ics` 실시간 캘린더 구독(내 담당 업무 / 내 소속 TF 전체 / 청년부 전체 행사) 및 단건 구글 캘린더 추가를 지원합니다.

## 로컬 실행 (즉시 데모 체험)

환경변수(`.env`)를 설정하지 않아도 내장 `LocalDemoRepository`로 즉시 실행되며, 상단의 **`시점 전환`** 드롭다운으로 회장·회계·총무·일반 리더 시점을 오가며 테스트할 수 있습니다.

```bash
cd event-collab
npm install
npm run dev
```

- 기본 개발 서버 주소: `http://127.0.0.1:4830/`
- 데모 합류 초대 코드: `YOUTH2027`

## Supabase 실서비스 연결 방법 (월 0원 무료 티어)

1. [Supabase](https://supabase.com/)에서 새 프로젝트를 생성합니다.
2. **SQL Editor**에서 [`supabase/migrations/0001_initial_schema.sql`](./supabase/migrations/0001_initial_schema.sql)을 실행합니다.
3. **Authentication → Providers → Google**을 활성화합니다.
4. Edge Functions 3종을 배포합니다:
   ```bash
   supabase functions deploy dispatch-reminders
   supabase functions deploy ical-feed --no-verify-jwt
   supabase functions deploy drive-hub
   ```
5. (선택) Web Push 자동 발송을 위해 VAPID 키를 생성하고 Supabase Secrets(`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`)와 프론트 `.env`를 설정합니다:
   ```bash
   cp .env.example .env
   # VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_VAPID_PUBLIC_KEY 입력
   ```
6. `pg_cron`으로 매시 정각 `dispatch-reminders`를 호출하도록 활성화하면 역할별 D-Day 자동 웹 푸시가 동작합니다.

## 등주교회 청년부 공용 Google Drive 허브 연결 방법 (일반 `@gmail.com` 계정)

리더십 개개인에게 Drive 권한을 묻지 않고, 청년부 공용 구글 계정 1개에 **회기/행사별 자동 폴더 + 대용량 Direct-to-Drive 업로드 + 외부 링크 공유(`anyone: reader`)**를 연결하는 절차입니다.

1. **Google Cloud Console 설정 (공용 계정으로 로그인)**
   - 새 프로젝트 생성 후 **Google Drive API** 활성화
   - **OAuth 동의 화면**: 외부(External) 생성 → 스코프에 **`https://www.googleapis.com/auth/drive.file`** (비민감 스코프)만 추가 → **앱 게시(Publish App)** 클릭 *(프로덕션 게시 상태여야 Refresh Token이 7일 만에 만료되지 않고 영구 유지됩니다. `drive.file`은 Google 유료 심사가 불필요합니다.)*
   - **사용자 인증 정보 → OAuth 클라이언트 ID (웹 애플리케이션)** 생성, 승인된 리디렉션 URI에 `https://developers.google.com/oauthplayground` 추가 후 `Client ID`와 `Client Secret` 복사
2. **최초 1회 Refresh Token 발급**
   - [OAuth 2.0 Playground](https://developers.google.com/oauthplayground) 접속 → 우측 톱니바퀴에서 `Use your own OAuth credentials` 체크 후 위 `Client ID`/`Secret` 입력
   - 스코프에 `https://www.googleapis.com/auth/drive.file` 입력 → **등주교회 청년부 공용 `@gmail.com` 계정**으로 승인 → `Exchange authorization code for tokens` 클릭해 **`Refresh token`** 복사
3. **Supabase Secrets 등록**
   ```bash
   supabase secrets set \
     GOOGLE_OAUTH_CLIENT_ID="발급받은_클라이언트_ID" \
     GOOGLE_OAUTH_CLIENT_SECRET="발급받은_클라이언트_시크릿" \
     GOOGLE_DRIVE_REFRESH_TOKEN="발급받은_리프레시_토큰"
   ```
   *(루트 폴더를 직접 지정하고 싶다면 선택적으로 `GOOGLE_DRIVE_ROOT_FOLDER_ID`도 등록 가능하며, 생략 시 앱에서 설정한 폴더명 `등주교회 청년부 행사 허브`로 자동 생성됩니다.)*

