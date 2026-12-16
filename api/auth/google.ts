import { metric } from '@vercel/functions';
import {
  buildAppSessionSetCookieHeader,
  buildClearAppSessionCookieHeader,
} from '../_lib/callerAuth.js';
import {
  CHURCH_MASTER_EMAIL,
  isChurchDriveMasterConfigured,
  saveChurchDriveMasterRefreshToken,
} from '../_lib/churchDriveAuth.js';

const COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60; // 180일 슬라이딩
const TOKEN_EXPIRY_SAFETY_BUFFER_SECONDS = 90;
const MIN_TOKEN_TTL_SECONDS = 60;
const DEFAULT_TOKEN_EXPIRES_IN_SECONDS = 3500;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const AES_GCM_TAG_BITS = AES_GCM_TAG_BYTES * 8;
const COOKIE_PAYLOAD_VERSION = 1;
const COOKIE_AAD = 'deungju-google-rt-v1';
const COOKIE_KEY_DERIVATION_PREFIX = 'deungju-oauth-cookie-v1:';
const SECURE_COOKIE_NAME = '__Host-deungju_google_rt';
const LOCAL_COOKIE_NAME = 'deungju_google_rt';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const POSTMESSAGE_REDIRECT_URI = 'postmessage';
const MAX_CODE_LENGTH = 2048;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type AuthSessionFailureReason =
  | 'unconfigured'
  | 'no_cookie'
  | 'invalid_cookie'
  | 'revoked'
  | 'upstream_error'
  | 'server_error';

export type RefreshTokenSource = 'google' | 'cookie' | 'none';

interface ServerEnvConfig {
  clientId: string;
  clientSecret: string;
  cookieSecretRaw: string;
  configured: boolean;
}

interface EncryptedCookiePayload {
  v: number;
  cid: string;
  rt: string;
  email: string;
  name: string;
  picture?: string;
  scope?: string;
}

interface SerializedGoogleSession {
  accessToken: string;
  expiresAt: number;
  email: string;
  name: string;
  picture?: string;
  scope?: string;
  persistent?: boolean;
}

interface GoogleTokenApiResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfoResponse {
  email?: string;
  name?: string;
  picture?: string;
}

function readProcessEnv(): Record<string, string | undefined> {
  const proc = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return proc?.env ?? {};
}

function getServerEnvConfig(): ServerEnvConfig {
  const env = readProcessEnv();
  const clientId = (
    env.GOOGLE_OAUTH_CLIENT_ID ||
    env.VITE_GOOGLE_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const cookieSecretRaw = (env.AUTH_COOKIE_SECRET || '').trim();
  return {
    clientId,
    clientSecret,
    cookieSecretRaw,
    configured: Boolean(clientId && clientSecret),
  };
}

function recordAuthMetrics(
  action: string,
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('auth_google.op', 1, { action, outcome });
    metric('auth_google.duration_ms', durationMs, { action, outcome });
  } catch {
    // 비-Vercel 환경 등에서 메트릭 기록 실패 시 무시
  }
}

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

function getCookieName(request: Request): string {
  return isHttpsRequest(request) ? SECURE_COOKIE_NAME : LOCAL_COOKIE_NAME;
}

function buildSetCookieHeader(
  request: Request,
  value: string,
  maxAgeSeconds: number
): string {
  const isHttps = isHttpsRequest(request);
  const name = getCookieName(request);
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function buildClearCookieHeader(request: Request): string {
  return buildSetCookieHeader(request, '', 0);
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  setCookies?: string | Array<string | undefined>
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private',
  });
  const cookieList = Array.isArray(setCookies)
    ? setCookies
    : setCookies
      ? [setCookies]
      : [];
  for (const cookie of cookieList) {
    if (cookie) {
      headers.append('Set-Cookie', cookie);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function parseCookieValue(request: Request, targetName: string): string | null {
  const rawHeader = request.headers.get('cookie');
  if (!rawHeader) return null;
  const pairs = rawHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === targetName) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

function isValidSameOriginMutation(request: Request): boolean {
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

async function deriveAes256GcmKeyFromSeed(seed: string): Promise<CryptoKey> {
  const keyBytes = await crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(seed)
  );
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

function getCookieKeySeeds(env: ServerEnvConfig): string[] {
  const legacySeed = env.clientSecret
    ? `${COOKIE_KEY_DERIVATION_PREFIX}${env.clientSecret}`
    : '';
  if (env.cookieSecretRaw) {
    return legacySeed && legacySeed !== env.cookieSecretRaw
      ? [env.cookieSecretRaw, legacySeed]
      : [env.cookieSecretRaw];
  }
  return legacySeed ? [legacySeed] : [];
}

async function encryptCookiePayload(
  env: ServerEnvConfig,
  payload: EncryptedCookiePayload
): Promise<string> {
  const [primarySeed] = getCookieKeySeeds(env);
  if (!primarySeed) {
    throw new Error('Cookie encryption seed is not configured.');
  }
  const key = await deriveAes256GcmKeyFromSeed(primarySeed);
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const aad = textEncoder.encode(COOKIE_AAD);

  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad,
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    plaintext
  );

  return `v${COOKIE_PAYLOAD_VERSION}.${toBase64Url(iv)}.${toBase64Url(
    new Uint8Array(encryptedBuf)
  )}`;
}

async function decryptCookiePayloadWithSeed(
  seed: string,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<EncryptedCookiePayload | null> {
  try {
    const key = await deriveAes256GcmKeyFromSeed(seed);
    const aad = textEncoder.encode(COOKIE_AAD);
    const ivCopy = new Uint8Array(iv);
    const ctCopy = new Uint8Array(ciphertext);
    const plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivCopy,
        additionalData: aad,
        tagLength: AES_GCM_TAG_BITS,
      },
      key,
      ctCopy
    );
    const parsed = JSON.parse(
      textDecoder.decode(plainBuf)
    ) as Partial<EncryptedCookiePayload>;

    if (
      parsed.v !== COOKIE_PAYLOAD_VERSION ||
      typeof parsed.cid !== 'string' ||
      !parsed.cid ||
      typeof parsed.rt !== 'string' ||
      !parsed.rt
    ) {
      return null;
    }

    return {
      v: COOKIE_PAYLOAD_VERSION,
      cid: parsed.cid,
      rt: parsed.rt,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      name: typeof parsed.name === 'string' ? parsed.name : '',
      picture: typeof parsed.picture === 'string' ? parsed.picture : undefined,
      scope: typeof parsed.scope === 'string' ? parsed.scope : undefined,
    };
  } catch {
    return null;
  }
}

async function decryptCookiePayload(
  env: ServerEnvConfig,
  rawCookieValue: string
): Promise<EncryptedCookiePayload | null> {
  const parts = rawCookieValue.split('.');
  if (parts.length !== 3 || parts[0] !== `v${COOKIE_PAYLOAD_VERSION}`) {
    return null;
  }

  const iv = fromBase64Url(parts[1]);
  const ciphertext = fromBase64Url(parts[2]);
  if (
    !iv ||
    !ciphertext ||
    iv.byteLength !== AES_GCM_IV_BYTES ||
    ciphertext.byteLength <= AES_GCM_TAG_BYTES
  ) {
    return null;
  }

  const seeds = getCookieKeySeeds(env);
  for (const seed of seeds) {
    const decrypted = await decryptCookiePayloadWithSeed(seed, iv, ciphertext);
    if (decrypted) {
      return decrypted;
    }
  }
  return null;
}

async function fetchGoogleUserInfo(
  accessToken: string
): Promise<GoogleUserInfoResponse | null> {
  try {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GoogleUserInfoResponse;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function computeExpiresAt(expiresInRaw?: number): number {
  const expiresInSec =
    typeof expiresInRaw === 'number' && Number.isFinite(expiresInRaw)
      ? expiresInRaw
      : DEFAULT_TOKEN_EXPIRES_IN_SECONDS;
  return (
    Date.now() +
    Math.max(
      MIN_TOKEN_TTL_SECONDS,
      expiresInSec - TOKEN_EXPIRY_SAFETY_BUFFER_SECONDS
    ) *
      1000
  );
}

async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    const text = await request.text();
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const actionParam = url.searchParams.get('action') || 'session';
  const env = getServerEnvConfig();

  if (actionParam === 'config') {
    const churchProxyReady = env.configured
      ? await isChurchDriveMasterConfigured().catch(() => false)
      : false;
    recordAuthMetrics('config', env.configured ? 'configured' : 'fallback', startedAt);
    return jsonResponse(200, {
      configured: env.configured,
      mode: env.configured ? 'bff_refresh' : 'implicit_fallback',
      hasDedicatedCookieSecret: Boolean(env.cookieSecretRaw),
      churchProxyReady,
    });
  }

  const action = 'session';
  try {
    if (!env.configured) {
      recordAuthMetrics(action, 'unconfigured', startedAt);
      return jsonResponse(200, {
        authenticated: false,
        configured: false,
        reason: 'unconfigured' satisfies AuthSessionFailureReason,
      });
    }

    const rawCookie = parseCookieValue(request, getCookieName(request));
    if (!rawCookie) {
      const churchProxyReady = await isChurchDriveMasterConfigured().catch(
        () => false
      );
      recordAuthMetrics(action, 'no_cookie', startedAt);
      return jsonResponse(200, {
        authenticated: false,
        configured: true,
        churchProxyReady,
        reason: 'no_cookie' satisfies AuthSessionFailureReason,
      });
    }

    const payload = await decryptCookiePayload(env, rawCookie);
    if (!payload || payload.cid !== env.clientId) {
      const churchProxyReady = await isChurchDriveMasterConfigured().catch(
        () => false
      );
      recordAuthMetrics(action, 'invalid_cookie', startedAt);
      return jsonResponse(
        200,
        {
          authenticated: false,
          configured: true,
          churchProxyReady,
          reason: 'invalid_cookie' satisfies AuthSessionFailureReason,
        },
        [buildClearCookieHeader(request), buildClearAppSessionCookieHeader(request)]
      );
    }

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.clientId,
      client_secret: env.clientSecret,
      refresh_token: payload.rt,
    });

    const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const tokenJson = (await tokenRes
      .json()
      .catch(() => ({}))) as GoogleTokenApiResponse;

    if (!tokenRes.ok || !tokenJson.access_token) {
      if (tokenJson.error === 'invalid_grant') {
        const churchProxyReady = await isChurchDriveMasterConfigured().catch(
          () => false
        );
        recordAuthMetrics(action, 'revoked', startedAt);
        return jsonResponse(
          200,
          {
            authenticated: false,
            revoked: true,
            configured: true,
            churchProxyReady,
            reason: 'revoked' satisfies AuthSessionFailureReason,
          },
          [buildClearCookieHeader(request), buildClearAppSessionCookieHeader(request)]
        );
      }

      console.error(
        `[auth/google] refresh_token grant failed (HTTP ${tokenRes.status}, code=${tokenJson.error || 'unknown'})`
      );
      recordAuthMetrics(action, 'upstream_error', startedAt);
      return jsonResponse(502, {
        authenticated: false,
        configured: true,
        retryable: true,
        reason: 'upstream_error' satisfies AuthSessionFailureReason,
        error: 'Google 인증 토큰을 갱신하는 중 일시적인 오류가 발생했습니다.',
      });
    }

    const hasCachedProfile = Boolean(
      payload.email.trim() && payload.name.trim()
    );
    const userInfo = hasCachedProfile
      ? null
      : await fetchGoogleUserInfo(tokenJson.access_token);
    const resolvedEmail = (
      userInfo?.email ||
      payload.email ||
      ''
    )
      .trim()
      .toLowerCase();
    const resolvedName = (
      userInfo?.name ||
      payload.name ||
      resolvedEmail ||
      '구글 사용자'
    ).trim();
    const resolvedPicture =
      typeof userInfo?.picture === 'string' &&
      userInfo.picture.startsWith('https://')
        ? userInfo.picture
        : payload.picture;
    const resolvedScope =
      typeof tokenJson.scope === 'string' && tokenJson.scope.trim()
        ? tokenJson.scope.trim()
        : payload.scope;

    const effectiveRt =
      typeof tokenJson.refresh_token === 'string' &&
      tokenJson.refresh_token.trim()
        ? tokenJson.refresh_token.trim()
        : payload.rt;

    const nextCookieValue = await encryptCookiePayload(env, {
      v: COOKIE_PAYLOAD_VERSION,
      cid: env.clientId,
      rt: effectiveRt,
      email: resolvedEmail,
      name: resolvedName,
      picture: resolvedPicture,
      scope: resolvedScope,
    });

    const session: SerializedGoogleSession = {
      accessToken: tokenJson.access_token,
      expiresAt: computeExpiresAt(tokenJson.expires_in),
      email: resolvedEmail,
      name: resolvedName,
      picture: resolvedPicture,
      scope: resolvedScope,
      persistent: true,
    };

    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );
    const appSessionCookie = await buildAppSessionSetCookieHeader(request, {
      email: resolvedEmail,
      name: resolvedName,
      picture: resolvedPicture,
    });

    recordAuthMetrics(action, 'ok', startedAt);
    return jsonResponse(
      200,
      {
        authenticated: true,
        configured: true,
        persistent: true,
        churchProxyReady,
        session,
      },
      [
        buildSetCookieHeader(request, nextCookieValue, COOKIE_MAX_AGE_SECONDS),
        appSessionCookie,
      ]
    );
  } catch (err) {
    console.error('[auth/google] session restore failed:', err instanceof Error ? err.message : 'unknown');
    recordAuthMetrics(action, 'error', startedAt);
    return jsonResponse(500, {
      authenticated: false,
      configured: env.configured,
      retryable: true,
      reason: 'server_error' satisfies AuthSessionFailureReason,
      error: '로그인 세션을 확인하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'exchange';
  const env = getServerEnvConfig();

  try {
    if (!isValidSameOriginMutation(request)) {
      recordAuthMetrics(action, 'csrf_rejected', startedAt);
      return jsonResponse(403, {
        error: '허용되지 않은 출처의 인증 요청입니다.',
      });
    }

    if (!env.configured) {
      recordAuthMetrics(action, 'unconfigured', startedAt);
      return jsonResponse(503, {
        error:
          '서버 OAuth 환경변수(GOOGLE_CLIENT_SECRET)가 아직 설정되지 않았습니다.',
      });
    }

    const body = await parseJsonBody<{ code?: unknown }>(request);
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!code || code.length > MAX_CODE_LENGTH) {
      recordAuthMetrics(action, 'bad_request', startedAt);
      return jsonResponse(400, {
        error: '유효한 Google 인증 코드가 필요합니다.',
      });
    }

    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: env.clientId,
      client_secret: env.clientSecret,
      redirect_uri: POSTMESSAGE_REDIRECT_URI,
    });

    const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const tokenJson = (await tokenRes
      .json()
      .catch(() => ({}))) as GoogleTokenApiResponse;

    if (!tokenRes.ok || !tokenJson.access_token) {
      console.error(
        `[auth/google] authorization_code exchange failed (HTTP ${tokenRes.status}, code=${tokenJson.error || 'unknown'})`
      );
      recordAuthMetrics(action, 'exchange_failed', startedAt);
      return jsonResponse(400, {
        error:
          tokenJson.error_description ||
          'Google 인증 코드 교환에 실패했습니다. 다시 로그인해 주세요.',
      });
    }

    const userInfo = await fetchGoogleUserInfo(tokenJson.access_token);
    const resolvedEmail = (userInfo?.email || '').trim().toLowerCase();
    const resolvedName = (
      userInfo?.name ||
      resolvedEmail ||
      '구글 사용자'
    ).trim();
    const resolvedPicture =
      typeof userInfo?.picture === 'string' &&
      userInfo.picture.startsWith('https://')
        ? userInfo.picture
        : undefined;
    const resolvedScope =
      typeof tokenJson.scope === 'string' && tokenJson.scope.trim()
        ? tokenJson.scope.trim()
        : undefined;

    let effectiveRt =
      typeof tokenJson.refresh_token === 'string' &&
      tokenJson.refresh_token.trim()
        ? tokenJson.refresh_token.trim()
        : '';
    let rtSource: RefreshTokenSource = effectiveRt ? 'google' : 'none';

    // Google이 재승인 시 refresh_token을 생략한 경우 동일 계정·클라이언트의 기존 유효 쿠키 rt를 유지
    if (!effectiveRt && resolvedEmail) {
      const existingRawCookie = parseCookieValue(
        request,
        getCookieName(request)
      );
      if (existingRawCookie) {
        const existingPayload = await decryptCookiePayload(
          env,
          existingRawCookie
        );
        if (
          existingPayload &&
          existingPayload.cid === env.clientId &&
          existingPayload.email.trim().toLowerCase() === resolvedEmail &&
          existingPayload.rt
        ) {
          effectiveRt = existingPayload.rt;
          rtSource = 'cookie';
        }
      }
    }

    const url = new URL(request.url);
    const modeParam = url.searchParams.get('mode') || '';

    // 등주교회 공용 계정(deungjugyohoe@gmail.com) 마스터 드라이브 서버 연동 모드
    if (modeParam === 'church_master') {
      if (resolvedEmail !== CHURCH_MASTER_EMAIL) {
        recordAuthMetrics('church_master', 'wrong_account', startedAt);
        return jsonResponse(403, {
          error: `교회 드라이브 서버 연동은 등주교회 공식 계정(${CHURCH_MASTER_EMAIL})으로 로그인해야 합니다. (현재 계정: ${resolvedEmail || '알 수 없음'})`,
        });
      }
      if (!effectiveRt) {
        recordAuthMetrics('church_master', 'missing_rt', startedAt);
        return jsonResponse(400, {
          error:
            '등주교회 계정의 영속 Refresh Token이 발급되지 않았습니다. 권한 동의 화면에서 모든 드라이브 권한을 허용해 다시 시도해 주세요.',
        });
      }
      await saveChurchDriveMasterRefreshToken({
        refreshToken: effectiveRt,
        email: resolvedEmail,
        scope: resolvedScope,
      });
      recordAuthMetrics('church_master', 'ok', startedAt);
      return jsonResponse(200, {
        ok: true,
        churchProxyReady: true,
        masterEmail: resolvedEmail,
      });
    }

    const persistent = Boolean(effectiveRt);
    let setCookieHeader: string | undefined;

    if (effectiveRt) {
      const encrypted = await encryptCookiePayload(env, {
        v: COOKIE_PAYLOAD_VERSION,
        cid: env.clientId,
        rt: effectiveRt,
        email: resolvedEmail,
        name: resolvedName,
        picture: resolvedPicture,
        scope: resolvedScope,
      });
      setCookieHeader = buildSetCookieHeader(
        request,
        encrypted,
        COOKIE_MAX_AGE_SECONDS
      );
    }

    const appSessionCookie = await buildAppSessionSetCookieHeader(request, {
      email: resolvedEmail,
      name: resolvedName,
      picture: resolvedPicture,
    });
    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );

    const session: SerializedGoogleSession = {
      accessToken: tokenJson.access_token,
      expiresAt: computeExpiresAt(tokenJson.expires_in),
      email: resolvedEmail,
      name: resolvedName,
      picture: resolvedPicture,
      scope: resolvedScope,
      persistent,
    };

    recordAuthMetrics(action, persistent ? 'ok_persistent' : 'ok_ephemeral', startedAt);
    return jsonResponse(
      200,
      {
        authenticated: true,
        persistent,
        rtSource,
        churchProxyReady,
        session,
      },
      [setCookieHeader, appSessionCookie]
    );
  } catch (err) {
    console.error('[auth/google] code exchange failed:', err instanceof Error ? err.message : 'unknown');
    recordAuthMetrics(action, 'error', startedAt);
    return jsonResponse(500, {
      error: 'Google 로그인을 처리하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'logout';
  const env = getServerEnvConfig();

  try {
    if (!isValidSameOriginMutation(request)) {
      recordAuthMetrics(action, 'csrf_rejected', startedAt);
      return jsonResponse(403, {
        error: '허용되지 않은 출처의 로그아웃 요청입니다.',
      });
    }

    if (env.configured) {
      const rawCookie = parseCookieValue(request, getCookieName(request));
      if (rawCookie) {
        const payload = await decryptCookiePayload(env, rawCookie);
        if (payload?.rt) {
          await fetch(GOOGLE_REVOKE_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: payload.rt }).toString(),
          }).catch(() => null);
        }
      }
    }

    recordAuthMetrics(action, 'ok', startedAt);
    return jsonResponse(200, { ok: true }, [
      buildClearCookieHeader(request),
      buildClearAppSessionCookieHeader(request),
    ]);
  } catch (err) {
    console.error('[auth/google] logout failed:', err instanceof Error ? err.message : 'unknown');
    recordAuthMetrics(action, 'error', startedAt);
    return jsonResponse(200, { ok: true }, [
      buildClearCookieHeader(request),
      buildClearAppSessionCookieHeader(request),
    ]);
  }
}
