import { IS_PRODUCTION_EDITION } from './appEdition';
import { getEffectiveUnifiedGoogleClientId } from './unifiedApiConfig';

export const SHARED_GOOGLE_SESSION_KEY = 'deungju_hub_shared_google_session_v1';
export const LEGACY_FINANCE_GOOGLE_SESSION_KEY = 'tds_youth_finance_google_session_v1';
export const GOOGLE_LOGIN_HINT_STORAGE_KEY = 'deungju_hub_google_login_hint_v1';
export const GOOGLE_AUTH_SESSION_CHANGED_EVENT = 'deungju-google-auth-session-changed';

const DEFAULT_SILENT_RECONNECT_TIMEOUT_MS = 3500;
const TOKEN_EXPIRY_SAFETY_BUFFER_SECONDS = 90;
const MIN_TOKEN_TTL_SECONDS = 60;
const GSI_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GSI_LOAD_POLL_INTERVAL_MS = 100;
const GSI_LOAD_MAX_POLL_ATTEMPTS = 50;

/** 실사용(Option B): 공용 공유 Drive 폴더 읽기/쓰기 + Sheets 동기화 + 개인 프로필 식별 */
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
}

export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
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

function notifyGoogleSessionChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GOOGLE_AUTH_SESSION_CHANGED_EVENT));
  }
}

export function getGoogleOAuthScopes(): string {
  return IS_PRODUCTION_EDITION ? PRODUCTION_GOOGLE_SCOPES : DEMO_GOOGLE_SCOPES;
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
    };
  } catch {
    return null;
  }
}

/**
 * 협업 허브와 회계 모듈이 공유하는 유효한 Google OAuth 세션을 반환한다.
 */
export function loadStoredGoogleSession(): GoogleAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const sharedRaw = sessionStorage.getItem(SHARED_GOOGLE_SESSION_KEY);
    const shared = parseValidSession(sharedRaw);
    if (shared) return shared;
    if (sharedRaw) {
      sessionStorage.removeItem(SHARED_GOOGLE_SESSION_KEY);
    }

    // 기존 회계 단독 세션 키가 유효하면 통합 세션으로 자동 승계
    const legacyRaw = sessionStorage.getItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY);
    const legacy = parseValidSession(legacyRaw);
    if (legacy) {
      sessionStorage.setItem(SHARED_GOOGLE_SESSION_KEY, JSON.stringify(legacy));
      return legacy;
    }
    if (legacyRaw) {
      sessionStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY);
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredGoogleSession(session: GoogleAuthSession): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(session);
    sessionStorage.setItem(SHARED_GOOGLE_SESSION_KEY, serialized);
    sessionStorage.setItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY, serialized);
    if (session.email) {
      setStoredGoogleLoginHint(session.email);
    }
    notifyGoogleSessionChanged();
  } catch {
    // sessionStorage 저장 실패 시 무시
  }
}

export function clearSharedGoogleSession(
  options: ClearGoogleSessionOptions = {}
): void {
  const { revokeToken = true, clearLoginHint = false } = options;
  if (typeof window === 'undefined') return;
  try {
    const current = loadStoredGoogleSession();
    if (revokeToken && current?.accessToken && window.google?.accounts?.oauth2) {
      window.google.accounts.oauth2.revoke(current.accessToken);
    }
    sessionStorage.removeItem(SHARED_GOOGLE_SESSION_KEY);
    sessionStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_KEY);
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

  return new Promise((resolve, reject) => {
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
  });
}

/**
 * 협업 허브 · 회계 · Drive 자료실 · Google Sheets 통합 로그인을 수행한다.
 */
export async function signInWithSharedGoogle(
  options: SignInWithSharedGoogleOptions = {}
): Promise<GoogleAuthSession> {
  const cleanId =
    (options.clientId || '').trim() || getEffectiveUnifiedGoogleClientId();
  if (!cleanId) {
    throw new Error(
      'Google OAuth 클라이언트 ID가 설정되지 않았습니다. 환경변수(VITE_GOOGLE_CLIENT_ID) 또는 통합 API 설정을 확인해 주세요.'
    );
  }

  const prompt = options.prompt ?? 'select_account';
  const cleanHint = (options.loginHint || '').trim() || undefined;
  const scopes = (options.scopes || '').trim() || getGoogleOAuthScopes();

  const oauth2 = await ensureGsiLoaded();

  const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: cleanId,
      scope: scopes,
      ...(cleanHint ? { hint: cleanHint } : {}),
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
        reject(
          new Error(
            err.message ||
              '구글 로그인 팝업이 차단되었거나 취소되었습니다. 팝업 차단을 해제해 주세요.'
          )
        );
      },
    });

    client.requestAccessToken({
      prompt,
      ...(cleanHint ? { hint: cleanHint } : {}),
    });
  });

  const accessToken = tokenResp.access_token!;
  const expiresInSec = Number(tokenResp.expires_in) || 3500;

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
    email: String(profile.email || cleanHint || ''),
    name: String(profile.name || profile.email || '구글 사용자'),
    picture: profile.picture ? String(profile.picture) : undefined,
    scope: typeof tokenResp.scope === 'string' ? tokenResp.scope : scopes,
  };

  saveStoredGoogleSession(session);
  return session;
}

/**
 * 저장된 로그인 힌트로 무팝업(prompt: '') 세션 복구를 시도한다.
 * 타임아웃·팝업 차단·미승인 시 예외를 던지지 않고 null을 반환한다.
 */
export async function trySilentGoogleReconnect(
  options: SilentReconnectOptions = {}
): Promise<GoogleAuthSession | null> {
  const cleanId =
    (options.clientId || '').trim() || getEffectiveUnifiedGoogleClientId();
  const cleanHint = (options.loginHint || getStoredGoogleLoginHint()).trim();
  const timeoutMs = options.timeoutMs ?? DEFAULT_SILENT_RECONNECT_TIMEOUT_MS;

  if (!cleanId || !cleanHint) return null;

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => resolve(null), timeoutMs);
    });
    const session = await Promise.race([
      signInWithSharedGoogle({
        clientId: cleanId,
        prompt: '',
        loginHint: cleanHint,
        scopes: options.scopes,
      }).catch(() => null),
      timeoutPromise,
    ]);
    return session;
  } catch {
    return null;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Google API 공통 인증 fetch 래퍼.
 * HTTP 401 응답 시 만료된 공용 세션을 즉시 정리하고 재로그인 안내 오류를 발생시킨다.
 */
export async function googleAuthorizedFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers || {}),
    },
  });

  if (res.status === 401) {
    clearSharedGoogleSession({ revokeToken: false, clearLoginHint: false });
    throw new Error(
      '구글 로그인 세션이 만료되었습니다. [구글 다시 로그인] 버튼을 눌러 재연결해 주세요.'
    );
  }

  return res;
}
