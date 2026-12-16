import { IS_PRODUCTION_EDITION } from './appEdition';
import {
  BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
  getEffectiveUnifiedGoogleClientId,
} from './unifiedApiConfig';

export const SHARED_GOOGLE_SESSION_KEY = 'deungju_hub_shared_google_session_v1';
export const LEGACY_FINANCE_GOOGLE_SESSION_KEY =
  'tds_youth_finance_google_session_v1';
export const GOOGLE_LOGIN_HINT_STORAGE_KEY = 'deungju_hub_google_login_hint_v1';
export const GOOGLE_AUTH_SESSION_CHANGED_EVENT =
  'deungju-google-auth-session-changed';

const AUTH_BFF_ENDPOINT = '/api/auth/google';
const GOOGLE_PROXY_ENDPOINT = '/api/google-proxy';
const WORKSPACE_FILE_ENDPOINT = '/api/workspace/file';
const CHURCH_MASTER_EMAIL = 'deungjugyohoe@gmail.com';
const PROACTIVE_REFRESH_MARGIN_MS = 5 * 60 * 1000; // 만료 5분 전 선제 갱신
const UNAUTHENTICATED_COOLDOWN_MS = 15 * 1000; // 미로그인 시 15초 재조회 쿨다운
const SERVER_SESSION_RETRY_DELAY_MS = 700; // 배포 직후 콜드스타트·일시 5xx 흡수용 재시도 간격
const SERVER_SESSION_MAX_TRANSIENT_RETRIES = 1;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_METHOD_NOT_ALLOWED = 405;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
const HTTP_STATUS_SERVER_ERROR_MIN = 500;
const TOKEN_EXPIRY_SAFETY_BUFFER_SECONDS = 90;
const MIN_TOKEN_TTL_SECONDS = 60;
const DEFAULT_TOKEN_EXPIRES_IN_SECONDS = 3500;
const GSI_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GSI_LOAD_POLL_INTERVAL_MS = 100;
const GSI_LOAD_MAX_POLL_ATTEMPTS = 50;

/** Zero-Share Drive BFF 활성 시 일반 리더십 로그인용 비민감 기본 스코프 (Google 미검증 경고·100명 한도 완전 해소) */
export const IDENTITY_ONLY_GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
].join(' ');

/** 등주교회 마스터 서버 연동 및 BFF 미활성 전환기용 전체 Drive/Sheets 스코프 */
export const PRODUCTION_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

/** 데모 에디션: 비민감 앱 생성 파일 범위 + 프로필 */
export const DEMO_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

export interface GoogleAuthSession {
  accessToken: string;
  expiresAt: number;
  email: string;
  name: string;
  picture?: string;
  scope?: string;
  persistent?: boolean;
}

export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleCodeResponse {
  code?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    prompt?: string;
    hint?: string;
    callback: (resp: GoogleTokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: {
      prompt?: string;
      hint?: string;
    }) => void;
  };
  initCodeClient?: (config: {
    client_id: string;
    scope: string;
    ux_mode?: 'popup' | 'redirect';
    select_account?: boolean;
    login_hint?: string;
    callback: (resp: GoogleCodeResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => {
    requestCode: () => void;
  };
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

export interface SignInWithSharedGoogleOptions {
  clientId?: string;
  prompt?: '' | 'select_account' | 'consent';
  loginHint?: string;
  scopes?: string;
}

export interface SilentReconnectOptions {
  clientId?: string;
  loginHint?: string;
  timeoutMs?: number;
  scopes?: string;
}

export interface ClearGoogleSessionOptions {
  revokeToken?: boolean;
  clearLoginHint?: boolean;
}

export type ServerSessionRestoreOutcome =
  | 'idle'
  | 'ok'
  | 'unauthenticated'
  | 'revoked'
  | 'transient_error'
  | 'unconfigured';

export type BffSessionFailureReason =
  | 'unconfigured'
  | 'no_cookie'
  | 'invalid_cookie'
  | 'revoked'
  | 'upstream_error'
  | 'server_error';

interface BffSessionResponse {
  authenticated?: boolean;
  configured?: boolean;
  churchProxyReady?: boolean;
  persistent?: boolean;
  revoked?: boolean;
  retryable?: boolean;
  reason?: BffSessionFailureReason;
  rtSource?: 'google' | 'cookie' | 'none';
  session?: Partial<GoogleAuthSession>;
  error?: string;
}

let cachedServerAuthConfigured: boolean | null = null;
let cachedChurchProxyReady: boolean | null = null;
let inFlightConfigProbePromise: Promise<boolean> | null = null;
let inFlightServerRefreshPromise: Promise<GoogleAuthSession | null> | null = null;
let inFlightGsiLoadPromise: Promise<GoogleAccountsOAuth2> | null = null;
let lastUnauthenticatedAt = 0;
let lastServerSessionOutcome: ServerSessionRestoreOutcome = 'idle';

export function isServerAuthConfiguredCached(): boolean | null {
  return cachedServerAuthConfigured;
}

export function isChurchDriveProxyReady(): boolean {
  return IS_PRODUCTION_EDITION && cachedChurchProxyReady === true;
}

export function getChurchDriveProxyReadyCached(): boolean | null {
  return IS_PRODUCTION_EDITION ? cachedChurchProxyReady : false;
}

/**
 * 프로덕션 환경에서 최초 1회 서버 BFF의 `churchProxyReady` 상태를 확정한다.
 * 이미 `probeServerAuthConfigured()` 또는 `restoreServerGoogleSession()`으로 확인됐으면 0ms로 즉시 반환한다.
 */
export async function ensureChurchProxyStateKnown(): Promise<boolean> {
  if (!IS_PRODUCTION_EDITION || typeof window === 'undefined') {
    cachedChurchProxyReady = false;
    return false;
  }
  if (cachedChurchProxyReady !== null) {
    return cachedChurchProxyReady;
  }
  await probeServerAuthConfigured();
  return cachedChurchProxyReady === true;
}

/**
 * 비공유 폴더(01_월례회_자료, 02_공통_연간자료) 파일은 서버 프록시 URL(`/api/workspace/file`)로,
 * 선택 공유 TF 폴더(03_행사별_TF) 파일은 Google Drive 공동편집 링크로 해석한다.
 */
export function resolveWorkspaceFileHref(
  driveFileId?: string,
  webViewLink?: string,
  isSharedTfFolder = false
): string | undefined {
  const cleanId = (driveFileId || '').trim();
  if (isChurchDriveProxyReady() && cleanId && !isSharedTfFolder) {
    return `${WORKSPACE_FILE_ENDPOINT}?fileId=${encodeURIComponent(cleanId)}`;
  }
  const cleanLink = (webViewLink || '').trim();
  return cleanLink || undefined;
}

export function getLastServerSessionOutcome(): ServerSessionRestoreOutcome {
  return lastServerSessionOutcome;
}

export function wasLastServerAuthTransientError(): boolean {
  return lastServerSessionOutcome === 'transient_error';
}

export function wasLastServerAuthNetworkError(): boolean {
  return wasLastServerAuthTransientError();
}

function isRetryableHttpStatus(status: number): boolean {
  return (
    status >= HTTP_STATUS_SERVER_ERROR_MIN ||
    status === HTTP_STATUS_TOO_MANY_REQUESTS
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 로그인 화면/재연결 대기 상태에서 GIS 스크립트와 BFF 설정 상태를 백그라운드로 예열한다.
 * 팝업을 열지 않으며 예외를 던지지 않는 멱등 함수로, 이후 버튼 클릭 시 동기 호출로
 * Safari/iOS WebKit의 사용자 제스처 컨텍스트를 보존한다.
 */
export function warmGoogleAuthClient(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.google?.accounts?.oauth2) {
      void ensureGsiLoaded().catch(() => null);
    }
    if (IS_PRODUCTION_EDITION) {
      if (
        cachedServerAuthConfigured === null ||
        cachedChurchProxyReady === null
      ) {
        void probeServerAuthConfigured().catch(() => false);
      }
    } else {
      cachedServerAuthConfigured = false;
      cachedChurchProxyReady = false;
    }
  } catch {
    // 백그라운드 예열 실패 무시
  }
}

function notifyGoogleSessionChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GOOGLE_AUTH_SESSION_CHANGED_EVENT));
  }
}

export function getGoogleOAuthScopes(): string {
  if (!IS_PRODUCTION_EDITION) return DEMO_GOOGLE_SCOPES;
  return cachedChurchProxyReady === true
    ? IDENTITY_ONLY_GOOGLE_SCOPES
    : PRODUCTION_GOOGLE_SCOPES;
}

export function getStoredGoogleLoginHint(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (localStorage.getItem(GOOGLE_LOGIN_HINT_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredGoogleLoginHint(email: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = (email || '').trim().toLowerCase();
    if (clean) {
      localStorage.setItem(GOOGLE_LOGIN_HINT_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(GOOGLE_LOGIN_HINT_STORAGE_KEY);
    }
  } catch {
    // 스토리지 예외 무시
  }
}

function parseValidSession(raw: string | null): GoogleAuthSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleAuthSession>;
    if (
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() >= parsed.expiresAt
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      email: String(parsed.email || ''),
      name: String(parsed.name || parsed.email || '구글 사용자'),
      picture: typeof parsed.picture === 'string' ? parsed.picture : undefined,
      scope: typeof parsed.scope === 'string' ? parsed.scope : undefined,
      persistent:
        typeof parsed.persistent === 'boolean' ? parsed.persistent : undefined,
    };
  } catch {
    return null;
  }
}

function readValidSessionFromStorage(
  storage: Storage,
  key: string
): GoogleAuthSession | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = parseValidSession(raw);
    if (parsed) return parsed;
    storage.removeItem(key);
    return null;
  } catch {
    return null;
  }
}

function writeSessionToBothStorages(serialized: string): void {
  try {
    sessionStorage.setItem(SHARED_GOOGLE_SESSION_KEY, serialized);
    sessionStorage.setItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY, serialized);
  } catch {
    // sessionStorage 쓰기 실패 무시
  }
  try {
    localStorage.setItem(SHARED_GOOGLE_SESSION_KEY, serialized);
    localStorage.setItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY, serialized);
  } catch {
    // localStorage 쓰기 실패 무시
  }
}

function removeSessionFromBothStorages(): void {
  try {
    sessionStorage.removeItem(SHARED_GOOGLE_SESSION_KEY);
    sessionStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY);
  } catch {
    // sessionStorage 삭제 실패 무시
  }
  try {
    localStorage.removeItem(SHARED_GOOGLE_SESSION_KEY);
    localStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY);
  } catch {
    // localStorage 삭제 실패 무시
  }
}

/**
 * 협업 허브와 회계 모듈이 공유하는 유효한 Google OAuth 세션을 반환한다.
 * sessionStorage와 localStorage 양쪽을 확인해 1시간 이내 탭 재오픈 시
 * 서버 왕복 없이 즉시 복원한다.
 */
export function loadStoredGoogleSession(): GoogleAuthSession | null {
  if (typeof window === 'undefined') return null;

  const fromSessionShared = readValidSessionFromStorage(
    sessionStorage,
    SHARED_GOOGLE_SESSION_KEY
  );
  if (fromSessionShared) return fromSessionShared;

  const fromSessionLegacy = readValidSessionFromStorage(
    sessionStorage,
    LEGACY_FINANCE_GOOGLE_SESSION_KEY
  );
  if (fromSessionLegacy) {
    writeSessionToBothStorages(JSON.stringify(fromSessionLegacy));
    return fromSessionLegacy;
  }

  const fromLocalShared = readValidSessionFromStorage(
    localStorage,
    SHARED_GOOGLE_SESSION_KEY
  );
  if (fromLocalShared) {
    writeSessionToBothStorages(JSON.stringify(fromLocalShared));
    return fromLocalShared;
  }

  const fromLocalLegacy = readValidSessionFromStorage(
    localStorage,
    LEGACY_FINANCE_GOOGLE_SESSION_KEY
  );
  if (fromLocalLegacy) {
    writeSessionToBothStorages(JSON.stringify(fromLocalLegacy));
    return fromLocalLegacy;
  }

  return null;
}

export function saveStoredGoogleSession(session: GoogleAuthSession): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(session);
    writeSessionToBothStorages(serialized);
    lastUnauthenticatedAt = 0;
    if (session.email) {
      setStoredGoogleLoginHint(session.email);
    }
    notifyGoogleSessionChanged();
  } catch {
    // 스토리지 저장 실패 시 무시
  }
}

/**
 * Vercel Serverless OAuth BFF(`/api/auth/google`)가 활성화되어 있는지 1회 프로브한다.
 * GitHub Pages(`demo`) 또는 비-Vercel 환경(404/HTML 응답)에서는 조용히 `false`를 반환한다.
 */
export async function probeServerAuthConfigured(): Promise<boolean> {
  if (typeof window === 'undefined' || !IS_PRODUCTION_EDITION) {
    cachedServerAuthConfigured = false;
    return false;
  }

  if (cachedServerAuthConfigured !== null && cachedChurchProxyReady !== null) {
    return cachedServerAuthConfigured;
  }

  if (inFlightServerRefreshPromise) {
    await inFlightServerRefreshPromise.catch(() => null);
    if (cachedServerAuthConfigured !== null && cachedChurchProxyReady !== null) {
      return cachedServerAuthConfigured;
    }
  }

  if (inFlightConfigProbePromise) {
    return inFlightConfigProbePromise;
  }

  inFlightConfigProbePromise = (async () => {
    try {
      for (
        let attempt = 0;
        attempt <= SERVER_SESSION_MAX_TRANSIENT_RETRIES;
        attempt += 1
      ) {
        try {
          const res = await fetch(`${AUTH_BFF_ENDPOINT}?action=config`, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          });
          const contentType = (res.headers.get('content-type') || '').toLowerCase();

          // 비-Vercel 환경(GitHub Pages/로컬 Vite)의 404/405 또는 200 HTML SPA 폴백만 확정 미구성으로 캐싱
          if (
            res.status === HTTP_STATUS_NOT_FOUND ||
            res.status === HTTP_STATUS_METHOD_NOT_ALLOWED ||
            (res.ok && !contentType.includes('application/json'))
          ) {
            cachedServerAuthConfigured = false;
            return false;
          }

          if (res.ok && contentType.includes('application/json')) {
            const data = (await res.json().catch(() => null)) as {
              configured?: boolean;
              churchProxyReady?: boolean;
            } | null;
            if (data && typeof data.configured === 'boolean') {
              cachedServerAuthConfigured = data.configured;
              if (typeof data.churchProxyReady === 'boolean') {
                cachedChurchProxyReady = data.churchProxyReady;
              }
              return data.configured;
            }
          }

          // 배포 직후 콜드스타트·5xx·429 일시 오류는 false로 영구 고정하지 않고 재시도
          if (
            isRetryableHttpStatus(res.status) &&
            attempt < SERVER_SESSION_MAX_TRANSIENT_RETRIES
          ) {
            await waitMs(SERVER_SESSION_RETRY_DELAY_MS * (attempt + 1));
            continue;
          }
          return false;
        } catch {
          if (attempt < SERVER_SESSION_MAX_TRANSIENT_RETRIES) {
            await waitMs(SERVER_SESSION_RETRY_DELAY_MS * (attempt + 1));
            continue;
          }
          // 일시 네트워크 장애 시 false 영구 고정 금지
          return false;
        }
      }
      return false;
    } finally {
      inFlightConfigProbePromise = null;
    }
  })();

  return inFlightConfigProbePromise;
}

async function attemptServerSessionRestoreOnce(): Promise<{
  outcome: ServerSessionRestoreOutcome;
  session: GoogleAuthSession | null;
}> {
  try {
    const res = await fetch(`${AUTH_BFF_ENDPOINT}?action=session`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!contentType.includes('application/json')) {
      if (isRetryableHttpStatus(res.status)) {
        return { outcome: 'transient_error', session: null };
      }
      cachedServerAuthConfigured = false;
      return { outcome: 'unconfigured', session: null };
    }

    const data = (await res
      .json()
      .catch(() => null)) as BffSessionResponse | null;

    if (typeof data?.configured === 'boolean') {
      cachedServerAuthConfigured = data.configured;
    } else if (
      res.status === HTTP_STATUS_NOT_FOUND ||
      res.status === HTTP_STATUS_METHOD_NOT_ALLOWED
    ) {
      cachedServerAuthConfigured = false;
      return { outcome: 'unconfigured', session: null };
    }
    if (typeof data?.churchProxyReady === 'boolean') {
      cachedChurchProxyReady = data.churchProxyReady;
    }

    if (
      res.ok &&
      data?.authenticated &&
      data.session &&
      typeof data.session.accessToken === 'string' &&
      data.session.accessToken &&
      typeof data.session.expiresAt === 'number'
    ) {
      cachedServerAuthConfigured = true;
      const restored: GoogleAuthSession = {
        accessToken: data.session.accessToken,
        expiresAt: data.session.expiresAt,
        email: String(data.session.email || ''),
        name: String(
          data.session.name || data.session.email || '구글 사용자'
        ),
        picture:
          typeof data.session.picture === 'string'
            ? data.session.picture
            : undefined,
        scope:
          typeof data.session.scope === 'string'
            ? data.session.scope
            : undefined,
        persistent: true,
      };
      saveStoredGoogleSession(restored);
      return { outcome: 'ok', session: restored };
    }

    // 배포 직후 콜드스타트·5xx·429·업스트림 일시 오류는 절대 미인증(needs_auth)으로 취급하지 않음
    if (
      isRetryableHttpStatus(res.status) ||
      data?.retryable === true ||
      data?.reason === 'upstream_error' ||
      data?.reason === 'server_error'
    ) {
      return { outcome: 'transient_error', session: null };
    }

    if (data?.configured === false || data?.reason === 'unconfigured') {
      cachedServerAuthConfigured = false;
      return { outcome: 'unconfigured', session: null };
    }

    if (data?.authenticated === false) {
      lastUnauthenticatedAt = Date.now();
      if (data.revoked || data.reason === 'revoked') {
        clearSharedGoogleSession({
          revokeToken: false,
          clearLoginHint: false,
        });
        return { outcome: 'revoked', session: null };
      }
      return { outcome: 'unauthenticated', session: null };
    }

    return { outcome: 'transient_error', session: null };
  } catch {
    return { outcome: 'transient_error', session: null };
  }
}

/**
 * HttpOnly 암호화 Refresh Token 쿠키를 통해 서버에서 새 Access Token을 발급받는다.
 * 단일 `GET /api/auth/google?action=session` 요청으로 BFF 설정 여부(`configured`)와
 * 세션 복구를 동시에 처리해 2-RTT 직렬 병목을 1-RTT로 단축한다.
 * 배포 직후 콜드스타트·5xx 일시 오류는 자동 재시도 후 `transient_error`로 분리해
 * 정상 쿠키 보유자를 재로그인 화면(`needs_auth`)으로 강등하지 않는다.
 */
export async function restoreServerGoogleSession(options?: {
  force?: boolean;
}): Promise<GoogleAuthSession | null> {
  if (typeof window === 'undefined' || !IS_PRODUCTION_EDITION) {
    cachedServerAuthConfigured = false;
    lastServerSessionOutcome = 'unconfigured';
    return null;
  }

  if (cachedServerAuthConfigured === false) {
    lastServerSessionOutcome = 'unconfigured';
    return null;
  }

  if (
    !options?.force &&
    lastUnauthenticatedAt > 0 &&
    Date.now() - lastUnauthenticatedAt < UNAUTHENTICATED_COOLDOWN_MS
  ) {
    return null;
  }

  if (inFlightServerRefreshPromise) {
    return inFlightServerRefreshPromise;
  }

  inFlightServerRefreshPromise = (async () => {
    try {
      let attempt = 0;
      while (true) {
        const result = await attemptServerSessionRestoreOnce();
        if (
          result.outcome === 'transient_error' &&
          attempt < SERVER_SESSION_MAX_TRANSIENT_RETRIES
        ) {
          attempt += 1;
          await waitMs(SERVER_SESSION_RETRY_DELAY_MS * attempt);
          continue;
        }
        lastServerSessionOutcome = result.outcome;
        return result.session;
      }
    } finally {
      inFlightServerRefreshPromise = null;
    }
  })();

  return inFlightServerRefreshPromise;
}

/**
 * 현재 세션의 유효성을 보장한다.
 * 만료 여유(`PROACTIVE_REFRESH_MARGIN_MS = 5분`)가 충분하면 로컬 세션을 즉시 반환하고,
 * 만료 임박이거나 만료됐으면 BFF 서버 자동 갱신을 선제 시도한다.
 */
export async function ensureFreshGoogleSession(options?: {
  force?: boolean;
}): Promise<GoogleAuthSession | null> {
  lastServerSessionOutcome = 'idle';
  const current = loadStoredGoogleSession();
  if (
    !options?.force &&
    current &&
    current.expiresAt - Date.now() > PROACTIVE_REFRESH_MARGIN_MS
  ) {
    lastServerSessionOutcome = 'ok';
    return current;
  }

  const refreshed = await restoreServerGoogleSession({
    force: options?.force,
  });
  if (refreshed) {
    return refreshed;
  }

  if (getLastServerSessionOutcome() === 'revoked') {
    return null;
  }

  return current;
}

export function clearSharedGoogleSession(
  options: ClearGoogleSessionOptions = {}
): void {
  const { revokeToken = true, clearLoginHint = false } = options;
  if (typeof window === 'undefined') return;
  try {
    const current = loadStoredGoogleSession();
    removeSessionFromBothStorages();

    if (revokeToken) {
      lastUnauthenticatedAt = Date.now();
      if (IS_PRODUCTION_EDITION && cachedServerAuthConfigured !== false) {
        void fetch(AUTH_BFF_ENDPOINT, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'fetch' },
          keepalive: true,
        }).catch(() => null);
      }
      if (
        !current?.persistent &&
        current?.accessToken &&
        window.google?.accounts?.oauth2
      ) {
        window.google.accounts.oauth2.revoke(current.accessToken);
      }
    }

    if (clearLoginHint) {
      setStoredGoogleLoginHint(null);
    }
    notifyGoogleSessionChanged();
  } catch {
    // 정리 예외 무시
  }
}

export function isGoogleSessionValid(): boolean {
  return loadStoredGoogleSession() !== null;
}

export function getActiveGoogleAccessToken(): string | null {
  return loadStoredGoogleSession()?.accessToken || null;
}

export async function ensureGsiLoaded(): Promise<GoogleAccountsOAuth2> {
  if (window.google?.accounts?.oauth2) {
    return window.google.accounts.oauth2;
  }

  if (inFlightGsiLoadPromise) {
    return inFlightGsiLoadPromise;
  }

  inFlightGsiLoadPromise = new Promise<GoogleAccountsOAuth2>((resolve, reject) => {
    const existing = document.querySelector(
      `script[src="${GSI_SCRIPT_URL}"]`
    ) as HTMLScriptElement | null;

    const waitUntilReady = () => {
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        if (window.google?.accounts?.oauth2) {
          clearInterval(timer);
          resolve(window.google.accounts.oauth2);
        } else if (tries > GSI_LOAD_MAX_POLL_ATTEMPTS) {
          clearInterval(timer);
          reject(
            new Error(
              'Google 로그인 모듈을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.'
            )
          );
        }
      }, GSI_LOAD_POLL_INTERVAL_MS);
    };

    if (existing) {
      waitUntilReady();
      return;
    }

    const script = document.createElement('script');
    script.src = GSI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => waitUntilReady();
    script.onerror = () =>
      reject(new Error('Google 로그인 스크립트를 로드할 수 없습니다.'));
    document.head.appendChild(script);
  }).finally(() => {
    inFlightGsiLoadPromise = null;
  });

  return inFlightGsiLoadPromise;
}

function formatGsiPopupError(err: { type?: string; message?: string }): string {
  if (err.type === 'popup_failed_to_open') {
    return '브라우저에서 구글 로그인 팝업이 차단되었습니다. 팝업 차단을 해제한 뒤 다시 로그인 버튼을 눌러 주세요.';
  }
  if (err.type === 'popup_closed') {
    return '구글 로그인 창이 닫혔습니다. 계속하려면 다시 로그인 버튼을 눌러 주세요.';
  }
  return (
    err.message ||
    '구글 로그인 팝업이 차단되었거나 취소되었습니다. 팝업 차단을 해제해 주세요.'
  );
}

async function signInWithImplicitTokenClient(params: {
  oauth2: GoogleAccountsOAuth2;
  clientId: string;
  scopes: string;
  prompt: '' | 'select_account' | 'consent';
  loginHint?: string;
}): Promise<GoogleAuthSession> {
  const { oauth2, clientId, scopes, prompt, loginHint } = params;

  const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: scopes,
      ...(loginHint ? { hint: loginHint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                '구글 로그인 승인이 취소되었습니다.'
            )
          );
        } else {
          resolve(resp);
        }
      },
      error_callback: (err) => {
        reject(new Error(formatGsiPopupError(err)));
      },
    });

    client.requestAccessToken({
      prompt,
      ...(loginHint ? { hint: loginHint } : {}),
    });
  });

  const accessToken = tokenResp.access_token!;
  const expiresInSec =
    Number(tokenResp.expires_in) || DEFAULT_TOKEN_EXPIRES_IN_SECONDS;

  const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const profile = profileRes.ok ? await profileRes.json() : {};

  const session: GoogleAuthSession = {
    accessToken,
    expiresAt:
      Date.now() +
      Math.max(
        MIN_TOKEN_TTL_SECONDS,
        expiresInSec - TOKEN_EXPIRY_SAFETY_BUFFER_SECONDS
      ) *
        1000,
    email: String(profile.email || loginHint || ''),
    name: String(profile.name || profile.email || '구글 사용자'),
    picture: profile.picture ? String(profile.picture) : undefined,
    scope: typeof tokenResp.scope === 'string' ? tokenResp.scope : scopes,
    persistent: false,
  };

  saveStoredGoogleSession(session);
  return session;
}

async function signInWithBffCodeFlow(params: {
  oauth2: GoogleAccountsOAuth2;
  clientId: string;
  scopes: string;
  selectAccount: boolean;
  loginHint?: string;
}): Promise<GoogleAuthSession> {
  const { oauth2, clientId, scopes, selectAccount, loginHint } = params;
  if (typeof oauth2.initCodeClient !== 'function') {
    return signInWithImplicitTokenClient({
      oauth2,
      clientId,
      scopes,
      prompt: selectAccount ? 'select_account' : '',
      loginHint,
    });
  }

  const codeResp = await new Promise<GoogleCodeResponse>((resolve, reject) => {
    const client = oauth2.initCodeClient!({
      client_id: clientId,
      scope: scopes,
      ux_mode: 'popup',
      select_account: selectAccount,
      ...(loginHint ? { login_hint: loginHint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.code) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                '구글 로그인 승인이 취소되었습니다.'
            )
          );
        } else {
          resolve(resp);
        }
      },
      error_callback: (err) => {
        reject(new Error(formatGsiPopupError(err)));
      },
    });

    client.requestCode();
  });

  const exchangeRes = await fetch(AUTH_BFF_ENDPOINT, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
    body: JSON.stringify({ code: codeResp.code }),
  });

  const data = (await exchangeRes
    .json()
    .catch(() => null)) as BffSessionResponse | null;

  if (
    !exchangeRes.ok ||
    !data?.authenticated ||
    !data.session?.accessToken ||
    typeof data.session.expiresAt !== 'number'
  ) {
    throw new Error(
      data?.error ||
        '서버에서 Google 로그인 세션을 발급하지 못했습니다. 잠시 후 다시 시도해 주세요.'
    );
  }

  if (typeof data.churchProxyReady === 'boolean') {
    cachedChurchProxyReady = data.churchProxyReady;
  }

  const session: GoogleAuthSession = {
    accessToken: data.session.accessToken,
    expiresAt: data.session.expiresAt,
    email: String(data.session.email || loginHint || ''),
    name: String(data.session.name || data.session.email || '구글 사용자'),
    picture:
      typeof data.session.picture === 'string'
        ? data.session.picture
        : undefined,
    scope:
      typeof data.session.scope === 'string' ? data.session.scope : scopes,
    persistent: Boolean(data.persistent),
  };

  saveStoredGoogleSession(session);
  return session;
}

/**
 * 협업 허브 · 회계 · Drive 자료실 · Google Sheets 통합 로그인을 수행한다.
 * Vercel BFF가 활성화된 내장 OAuth 환경에서는 Authorization Code Flow로
 * 영속 Refresh Token 쿠키를 발급하며, 그 외 환경에서는 GIS Implicit Flow로 자동 폴백한다.
 */
export async function signInWithSharedGoogle(
  options: SignInWithSharedGoogleOptions = {}
): Promise<GoogleAuthSession> {
  const explicitClientId = (options.clientId || '').trim();
  const cleanId = explicitClientId || getEffectiveUnifiedGoogleClientId();
  if (!cleanId) {
    throw new Error(
      'Google OAuth 클라이언트 ID가 설정되지 않았습니다. 환경변수(VITE_GOOGLE_CLIENT_ID) 또는 통합 API 설정을 확인해 주세요.'
    );
  }

  const prompt = options.prompt ?? 'select_account';
  const cleanHint = (options.loginHint || '').trim() || undefined;
  const explicitScopes = (options.scopes || '').trim();

  const isUsingBuiltinClient =
    Boolean(BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) &&
    (!explicitClientId || explicitClientId === BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) &&
    cleanId === BUILTIN_UNIFIED_GOOGLE_CLIENT_ID;

  const readyOauth2 =
    typeof window !== 'undefined' ? window.google?.accounts?.oauth2 : undefined;
  const effectiveServerConfigured = IS_PRODUCTION_EDITION
    ? cachedServerAuthConfigured
    : false;
  const proxyStateKnown =
    !IS_PRODUCTION_EDITION || cachedChurchProxyReady !== null;

  // 예열 완료 패스트패스: 어떠한 await도 거치지 않고 클릭 제스처 콜스택 안에서
  // 동기적으로 initCodeClient/initTokenClient를 호출해 Safari/iOS WebKit 팝업 차단을 방지한다.
  if (readyOauth2 && proxyStateKnown) {
    const scopes = explicitScopes || getGoogleOAuthScopes();
    if (prompt === '' || !isUsingBuiltinClient) {
      return signInWithImplicitTokenClient({
        oauth2: readyOauth2,
        clientId: cleanId,
        scopes,
        prompt,
        loginHint: cleanHint,
      });
    }
    if (effectiveServerConfigured !== null) {
      if (effectiveServerConfigured) {
        return signInWithBffCodeFlow({
          oauth2: readyOauth2,
          clientId: cleanId,
          scopes,
          selectAccount: true,
          loginHint: cleanHint,
        });
      }
      return signInWithImplicitTokenClient({
        oauth2: readyOauth2,
        clientId: cleanId,
        scopes,
        prompt,
        loginHint: cleanHint,
      });
    }
  }

  // 콜드 경로: GIS 로드와 BFF 설정(및 churchProxyReady) 프로브를 병렬 실행
  const [oauth2, serverConfigured] = await Promise.all([
    readyOauth2 ? Promise.resolve(readyOauth2) : ensureGsiLoaded(),
    prompt !== '' && isUsingBuiltinClient
      ? effectiveServerConfigured !== null && proxyStateKnown
        ? Promise.resolve(effectiveServerConfigured)
        : probeServerAuthConfigured()
      : Promise.resolve(false),
  ]);
  const scopes = explicitScopes || getGoogleOAuthScopes();

  if (prompt !== '' && isUsingBuiltinClient && serverConfigured) {
    return signInWithBffCodeFlow({
      oauth2,
      clientId: cleanId,
      scopes,
      selectAccount: true,
      loginHint: cleanHint,
    });
  }

  return signInWithImplicitTokenClient({
    oauth2,
    clientId: cleanId,
    scopes,
    prompt,
    loginHint: cleanHint,
  });
}

/**
 * 무팝업 세션 복구를 시도한다.
 * 브라우저 팝업 차단을 원천 방지하기 위해 GIS `requestAccessToken` / `window.open()`을
 * 절대 호출하지 않으며, Vercel BFF HttpOnly Refresh Token 쿠키 기반 서버 복구만 수행한다.
 */
export async function trySilentGoogleReconnect(
  _options: SilentReconnectOptions = {}
): Promise<GoogleAuthSession | null> {
  return restoreServerGoogleSession();
}

/**
 * 등주교회 공용 계정(`deungjugyohoe@gmail.com`)을 서버 마스터 드라이브 프록시로 1회 연동한다.
 * 서버가 이메일 일치 여부를 Zero-Trust 검증한 뒤 Refresh Token을 AES-256-GCM 암호화 저장한다.
 */
export async function linkChurchMasterDriveAccount(): Promise<{
  masterEmail: string;
  churchProxyReady: boolean;
}> {
  const cleanId = getEffectiveUnifiedGoogleClientId();
  if (!cleanId) {
    throw new Error('Google OAuth 클라이언트 ID가 설정되지 않았습니다.');
  }
  const oauth2 = await ensureGsiLoaded();
  if (typeof oauth2.initCodeClient !== 'function') {
    throw new Error('이 브라우저에서는 Google 서버 연동(Code Flow)을 지원하지 않습니다.');
  }

  const codeResp = await new Promise<GoogleCodeResponse>((resolve, reject) => {
    const client = oauth2.initCodeClient!({
      client_id: cleanId,
      scope: PRODUCTION_GOOGLE_SCOPES,
      ux_mode: 'popup',
      select_account: true,
      login_hint: CHURCH_MASTER_EMAIL,
      callback: (resp) => {
        if (resp.error || !resp.code) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                '등주교회 계정 연동이 취소되었습니다.'
            )
          );
        } else {
          resolve(resp);
        }
      },
      error_callback: (err) => {
        reject(new Error(formatGsiPopupError(err)));
      },
    });
    client.requestCode();
  });

  const res = await fetch(`${AUTH_BFF_ENDPOINT}?mode=church_master`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
    },
    body: JSON.stringify({ code: codeResp.code }),
  });

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    churchProxyReady?: boolean;
    masterEmail?: string;
    error?: string;
  } | null;

  if (!res.ok || !data?.ok) {
    throw new Error(
      data?.error || '등주교회 드라이브 서버 연동에 실패했습니다.'
    );
  }

  cachedChurchProxyReady = Boolean(data.churchProxyReady);
  notifyGoogleSessionChanged();
  return {
    masterEmail: data.masterEmail || CHURCH_MASTER_EMAIL,
    churchProxyReady: Boolean(data.churchProxyReady),
  };
}

function shouldRouteViaChurchGoogleProxy(url: string): boolean {
  if (!isChurchDriveProxyReady()) return false;
  return (
    url.startsWith('https://www.googleapis.com/drive/v3/') ||
    url.startsWith('https://www.googleapis.com/upload/drive/v3/') ||
    url.startsWith('https://sheets.googleapis.com/v4/')
  );
}

/**
 * Google API 공통 인증 fetch 래퍼.
 * - Zero-Share Drive BFF 활성 시 Drive/Sheets 호출을 자동으로 `/api/google-proxy`로 라우팅한다.
 * - HTTP 401 응답 시 즉시 로그아웃하지 않고 BFF 서버 토큰 갱신을 1회 시도해
 *   원래 요청을 투명하게 재시도한다.
 */
export async function googleAuthorizedFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const useChurchProxy = shouldRouteViaChurchGoogleProxy(url);
  const sendWithToken = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (useChurchProxy) {
      headers.set('X-Target-Url', url);
      headers.set('X-Requested-With', 'fetch');
      return fetch(GOOGLE_PROXY_ENDPOINT, {
        ...init,
        credentials: 'same-origin',
        headers,
      });
    }
    return fetch(url, {
      ...init,
      headers,
    });
  };

  const res = await sendWithToken(accessToken);

  if (res.status === HTTP_STATUS_UNAUTHORIZED) {
    const refreshed = await restoreServerGoogleSession({ force: true });
    if (refreshed?.accessToken && refreshed.accessToken !== accessToken) {
      const retryRes = await sendWithToken(refreshed.accessToken);
      if (retryRes.status !== HTTP_STATUS_UNAUTHORIZED) {
        return retryRes;
      }
    }

    if (wasLastServerAuthTransientError()) {
      throw new Error(
        'Google 인증 서버와 일시적으로 통신할 수 없습니다. 잠시 후 다시 시도해 주세요.'
      );
    }

    clearSharedGoogleSession({ revokeToken: false, clearLoginHint: false });
    throw new Error(
      '구글 로그인 세션이 만료되었습니다. [구글 다시 로그인] 버튼을 눌러 재연결해 주세요.'
    );
  }

  return res;
}
