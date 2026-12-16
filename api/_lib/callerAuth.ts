import { getGoogleOAuthServerEnv } from './churchDriveAuth.js';

const SECURE_APP_SESSION_COOKIE = '__Host-deungju_app_sess';
const LOCAL_APP_SESSION_COOKIE = 'deungju_app_sess';
const APP_SESSION_TTL_SECONDS = 60 * 60; // 1시간 (리프레시 쿠키와 함께 자동 갱신)
const APP_SESSION_VERSION = 1;
const APP_SESSION_AAD = 'deungju-app-sess-v1';
const COOKIE_KEY_DERIVATION_PREFIX = 'deungju-oauth-cookie-v1:';
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const AES_GCM_TAG_BITS = AES_GCM_TAG_BYTES * 8;
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const BEARER_CACHE_TTL_MS = 5 * 60 * 1000;
const BEARER_CACHE_MAX_ENTRIES = 200;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface AuthenticatedCaller {
  email: string;
  name: string;
  picture?: string;
}

interface AppSessionCookiePayload {
  v: number;
  email: string;
  name: string;
  picture?: string;
  exp: number;
}

interface BearerCacheEntry {
  caller: AuthenticatedCaller;
  expiresAt: number;
}

const bearerIdentityCache = new Map<string, BearerCacheEntry>();

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  if (forwardedProto === 'http') return false;
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

function getAppSessionCookieName(request: Request): string {
  return isHttpsRequest(request)
    ? SECURE_APP_SESSION_COOKIE
    : LOCAL_APP_SESSION_COOKIE;
}

function parseCookieValue(request: Request, targetName: string): string | null {
  const rawHeader = request.headers.get('cookie');
  if (!rawHeader) return null;
  for (const pair of rawHeader.split(';')) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === targetName) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array | null {
  try {
    const padded = encoded
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(encoded.length / 4) * 4, '=');
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function getSessionKeySeeds(): string[] {
  const { cookieSecretRaw, clientSecret } = getGoogleOAuthServerEnv();
  const legacySeed = clientSecret
    ? `${COOKIE_KEY_DERIVATION_PREFIX}${clientSecret}`
    : '';
  if (cookieSecretRaw) {
    return legacySeed && legacySeed !== cookieSecretRaw
      ? [cookieSecretRaw, legacySeed]
      : [cookieSecretRaw];
  }
  return legacySeed ? [legacySeed] : [];
}

async function deriveKey(seed: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(seed));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function buildAppSessionSetCookieHeader(
  request: Request,
  caller: AuthenticatedCaller
): Promise<string | undefined> {
  const [primarySeed] = getSessionKeySeeds();
  if (!primarySeed || !caller.email) return undefined;

  const payload: AppSessionCookiePayload = {
    v: APP_SESSION_VERSION,
    email: caller.email.trim().toLowerCase(),
    name: caller.name.trim() || caller.email.split('@')[0] || '멤버',
    picture:
      caller.picture && caller.picture.startsWith('https://')
        ? caller.picture
        : undefined,
    exp: Date.now() + APP_SESSION_TTL_SECONDS * 1000,
  };

  const key = await deriveKey(primarySeed);
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: textEncoder.encode(APP_SESSION_AAD),
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    textEncoder.encode(JSON.stringify(payload))
  );

  const value = `v${APP_SESSION_VERSION}.${toBase64Url(iv)}.${toBase64Url(
    new Uint8Array(encryptedBuf)
  )}`;
  const isHttps = isHttpsRequest(request);
  const parts = [
    `${getAppSessionCookieName(request)}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${APP_SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearAppSessionCookieHeader(request: Request): string {
  const isHttps = isHttpsRequest(request);
  const parts = [
    `${getAppSessionCookieName(request)}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

async function readAppSessionFromCookie(
  request: Request
): Promise<AuthenticatedCaller | null> {
  const raw = parseCookieValue(request, getAppSessionCookieName(request));
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== `v${APP_SESSION_VERSION}`) {
    return null;
  }
  const iv = fromBase64Url(parts[1]);
  const ct = fromBase64Url(parts[2]);
  if (
    !iv ||
    !ct ||
    iv.byteLength !== AES_GCM_IV_BYTES ||
    ct.byteLength <= AES_GCM_TAG_BYTES
  ) {
    return null;
  }

  for (const seed of getSessionKeySeeds()) {
    try {
      const key = await deriveKey(seed);
      const plainBuf = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(iv),
          additionalData: textEncoder.encode(APP_SESSION_AAD),
          tagLength: AES_GCM_TAG_BITS,
        },
        key,
        new Uint8Array(ct)
      );
      const parsed = JSON.parse(
        textDecoder.decode(plainBuf)
      ) as Partial<AppSessionCookiePayload>;
      if (
        parsed.v === APP_SESSION_VERSION &&
        typeof parsed.email === 'string' &&
        EMAIL_PATTERN.test(parsed.email) &&
        typeof parsed.exp === 'number' &&
        parsed.exp > Date.now()
      ) {
        return {
          email: parsed.email.trim().toLowerCase(),
          name:
            typeof parsed.name === 'string' && parsed.name.trim()
              ? parsed.name.trim()
              : parsed.email.split('@')[0],
          picture:
            typeof parsed.picture === 'string' &&
            parsed.picture.startsWith('https://')
              ? parsed.picture
              : undefined,
        };
      }
    } catch {
      // 다음 키 폴백
    }
  }
  return null;
}

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || '';
  return token.length > 0 ? token : null;
}

async function verifyBearerWithGoogleUserInfo(
  accessToken: string
): Promise<AuthenticatedCaller | null> {
  const cached = bearerIdentityCache.get(accessToken);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.caller;
  }

  try {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      email?: unknown;
      name?: unknown;
      picture?: unknown;
    };
    const email =
      typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!email || !EMAIL_PATTERN.test(email)) return null;
    const name =
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim().slice(0, 80)
        : email.split('@')[0] || '멤버';
    const picture =
      typeof data.picture === 'string' && data.picture.startsWith('https://')
        ? data.picture
        : undefined;
    const caller: AuthenticatedCaller = { email, name, picture };

    if (bearerIdentityCache.size >= BEARER_CACHE_MAX_ENTRIES) {
      bearerIdentityCache.clear();
    }
    bearerIdentityCache.set(accessToken, {
      caller,
      expiresAt: Date.now() + BEARER_CACHE_TTL_MS,
    });
    return caller;
  } catch {
    return null;
  }
}

/**
 * 요청자의 신원을 Zero-Trust로 검증한다.
 * 1) 명시적 Authorization Bearer 토큰이 있으면 Google userinfo(5분 캐시)로 검증
 *    (계정 전환 직후 구 쿠키와 불일치 방지)
 * 2) Bearer가 없으면 서버 서명 HttpOnly 세션 쿠키(`__Host-deungju_app_sess`)로 0ms 로컬 검증
 */
export async function authenticateCaller(
  request: Request
): Promise<AuthenticatedCaller | null> {
  const bearer = extractBearerToken(request);
  const fromCookie = await readAppSessionFromCookie(request);

  if (bearer) {
    const fromBearer = await verifyBearerWithGoogleUserInfo(bearer);
    if (fromBearer) return fromBearer;
    // Bearer가 만료/무효여도 유효한 HttpOnly 세션 쿠키가 있으면 쿠키 신원을 사용하지 않고 401 반환
    // (클라이언트가 정상적으로 토큰 갱신을 수행하도록 유도)
    return null;
  }

  return fromCookie;
}

export function isValidSameOriginMutation(request: Request): boolean {
  const xRequestedWith = (request.headers.get('x-requested-with') || '')
    .trim()
    .toLowerCase();
  if (xRequestedWith !== 'fetch') {
    return false;
  }

  let urlOrigin = '';
  try {
    urlOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim() || '';
  const proto = isHttpsRequest(request) ? 'https' : 'http';
  const expectedOrigin = host ? `${proto}://${host}` : urlOrigin;

  const origin = request.headers.get('origin')?.trim();
  if (origin) {
    return origin === expectedOrigin || origin === urlOrigin;
  }

  const secFetchSite = (request.headers.get('sec-fetch-site') || '')
    .trim()
    .toLowerCase();
  return secFetchSite === 'same-origin';
}
