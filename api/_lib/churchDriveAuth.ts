import { BlobNotFoundError, get, put } from '@vercel/blob';

export const CHURCH_MASTER_EMAIL = 'deungjugyohoe@gmail.com';
export const DEFAULT_WORKSPACE_ROOT_FOLDER_ID =
  '1R7uO-sZSG49_OJk3_aCvViMq18uywlfb';
export const DEFAULT_FINANCE_ROOT_FOLDER_ID =
  '1rltSuM7PsTIqM7AgzoDqctrP0jw0PLfH';
export const WORKSPACE_META_BLOB_PATH = 'queue/workspace-meta.json';

const CHURCH_MASTER_BLOB_PATH = 'system/church-drive-master.enc.json';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const COOKIE_KEY_DERIVATION_PREFIX = 'deungju-oauth-cookie-v1:';
const MASTER_BLOB_AAD = 'deungju-church-master-rt-v1';
const MASTER_BLOB_VERSION = 1;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const AES_GCM_TAG_BITS = AES_GCM_TAG_BYTES * 8;
const ACCESS_TOKEN_SAFETY_MARGIN_MS = 5 * 60 * 1000;
const MIN_ACCESS_TOKEN_TTL_MS = 60 * 1000;
const DEFAULT_TOKEN_EXPIRES_IN_SECONDS = 3500;
const MASTER_RT_CACHE_TTL_MS = 30 * 60 * 1000;
const MASTER_RT_NEGATIVE_CACHE_TTL_MS = 15 * 1000;
const FOLDER_IDS_CACHE_TTL_MS = 30 * 60 * 1000;
const BLOB_MUTABLE_MAX_AGE_SECONDS = 60;
const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,128}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface ChurchDriveFolderIds {
  workspaceRootFolderId: string;
  financeRootFolderId: string;
}

interface EncryptedMasterRecord {
  v: number;
  cid: string;
  email: string;
  scope: string;
  encryptedRt: string;
  updatedAt: string;
}

interface MasterRtPayload {
  v: number;
  cid: string;
  email: string;
  rt: string;
  scope: string;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAt: number;
}

interface CachedMasterRt {
  rt: string | null;
  fetchedAt: number;
}

interface CachedFolderIds {
  ids: ChurchDriveFolderIds;
  fetchedAt: number;
}

let cachedAccessToken: CachedAccessToken | null = null;
let inFlightAccessTokenPromise: Promise<string> | null = null;
let cachedMasterRt: CachedMasterRt | null = null;
let cachedFolderIds: CachedFolderIds | null = null;

function readEnv(): Record<string, string | undefined> {
  const proc = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return proc?.env ?? {};
}

export function getGoogleOAuthServerEnv(): {
  clientId: string;
  clientSecret: string;
  cookieSecretRaw: string;
  envChurchRefreshToken: string;
  configured: boolean;
} {
  const env = readEnv();
  const clientId = (
    env.GOOGLE_OAUTH_CLIENT_ID ||
    env.VITE_GOOGLE_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const cookieSecretRaw = (env.AUTH_COOKIE_SECRET || '').trim();
  const envChurchRefreshToken = (env.CHURCH_DRIVE_REFRESH_TOKEN || '').trim();
  return {
    clientId,
    clientSecret,
    cookieSecretRaw,
    envChurchRefreshToken,
    configured: Boolean(clientId && clientSecret),
  };
}

function getEncryptionSeeds(): string[] {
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

async function deriveAesKey(seed: string): Promise<CryptoKey> {
  const keyBytes = await crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(seed)
  );
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function encryptMasterPayload(payload: MasterRtPayload): Promise<string> {
  const [primarySeed] = getEncryptionSeeds();
  if (!primarySeed) {
    throw new Error('서버 암호화 키가 설정되지 않았습니다.');
  }
  const key = await deriveAesKey(primarySeed);
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: textEncoder.encode(MASTER_BLOB_AAD),
      tagLength: AES_GCM_TAG_BITS,
    },
    key,
    plaintext
  );
  return `v${MASTER_BLOB_VERSION}.${toBase64Url(iv)}.${toBase64Url(
    new Uint8Array(encryptedBuf)
  )}`;
}

async function decryptMasterPayload(
  encoded: string
): Promise<MasterRtPayload | null> {
  const parts = encoded.split('.');
  if (parts.length !== 3 || parts[0] !== `v${MASTER_BLOB_VERSION}`) {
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

  for (const seed of getEncryptionSeeds()) {
    try {
      const key = await deriveAesKey(seed);
      const plainBuf = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: new Uint8Array(iv),
          additionalData: textEncoder.encode(MASTER_BLOB_AAD),
          tagLength: AES_GCM_TAG_BITS,
        },
        key,
        new Uint8Array(ct)
      );
      const parsed = JSON.parse(
        textDecoder.decode(plainBuf)
      ) as Partial<MasterRtPayload>;
      if (
        parsed.v === MASTER_BLOB_VERSION &&
        typeof parsed.rt === 'string' &&
        parsed.rt.trim() &&
        typeof parsed.email === 'string' &&
        parsed.email.trim().toLowerCase() === CHURCH_MASTER_EMAIL
      ) {
        return {
          v: MASTER_BLOB_VERSION,
          cid: typeof parsed.cid === 'string' ? parsed.cid : '',
          email: CHURCH_MASTER_EMAIL,
          rt: parsed.rt.trim(),
          scope: typeof parsed.scope === 'string' ? parsed.scope : '',
        };
      }
    } catch {
      // 다음 키 폴백 시도
    }
  }
  return null;
}

async function readPrivateJsonBlob<T>(
  pathname: string,
  options?: { bypassCache?: boolean }
): Promise<T | null> {
  try {
    const result = await get(pathname, {
      access: 'private',
      useCache: options?.bypassCache !== true,
    });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    return (await new Response(result.stream).json()) as T;
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return null;
    }
    return null;
  }
}

async function resolveChurchMasterRefreshToken(options?: {
  bypassCache?: boolean;
}): Promise<string | null> {
  const { envChurchRefreshToken, clientId } = getGoogleOAuthServerEnv();
  if (envChurchRefreshToken) {
    return envChurchRefreshToken;
  }

  if (!options?.bypassCache && cachedMasterRt) {
    const ttlMs = cachedMasterRt.rt
      ? MASTER_RT_CACHE_TTL_MS
      : MASTER_RT_NEGATIVE_CACHE_TTL_MS;
    if (Date.now() - cachedMasterRt.fetchedAt < ttlMs) {
      return cachedMasterRt.rt;
    }
  }

  const record = await readPrivateJsonBlob<EncryptedMasterRecord>(
    CHURCH_MASTER_BLOB_PATH,
    { bypassCache: options?.bypassCache === true }
  );
  if (!record || typeof record.encryptedRt !== 'string') {
    cachedMasterRt = { rt: null, fetchedAt: Date.now() };
    return null;
  }

  const decrypted = await decryptMasterPayload(record.encryptedRt);
  if (!decrypted || (clientId && decrypted.cid && decrypted.cid !== clientId)) {
    cachedMasterRt = { rt: null, fetchedAt: Date.now() };
    return null;
  }

  cachedMasterRt = { rt: decrypted.rt, fetchedAt: Date.now() };
  return decrypted.rt;
}

export async function isChurchDriveMasterConfigured(): Promise<boolean> {
  const env = getGoogleOAuthServerEnv();
  if (!env.configured) return false;
  if (env.envChurchRefreshToken) return true;
  const rt = await resolveChurchMasterRefreshToken();
  return Boolean(rt);
}

/**
 * 등주교회 공용 계정(`deungjugyohoe@gmail.com`)의 Refresh Token을
 * AES-256-GCM 암호화하여 Vercel Private Blob에 안전하게 저장한다.
 */
export async function saveChurchDriveMasterRefreshToken(params: {
  refreshToken: string;
  email: string;
  scope?: string;
}): Promise<void> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (normalizedEmail !== CHURCH_MASTER_EMAIL) {
    throw new Error(
      `교회 드라이브 서버 연동은 공식 계정(${CHURCH_MASTER_EMAIL})으로만 설정할 수 있습니다.`
    );
  }
  const cleanRt = params.refreshToken.trim();
  if (!cleanRt) {
    throw new Error('유효한 Refresh Token이 발급되지 않았습니다.');
  }

  const { clientId } = getGoogleOAuthServerEnv();
  const encryptedRt = await encryptMasterPayload({
    v: MASTER_BLOB_VERSION,
    cid: clientId,
    email: CHURCH_MASTER_EMAIL,
    rt: cleanRt,
    scope: (params.scope || '').trim(),
  });

  const record: EncryptedMasterRecord = {
    v: MASTER_BLOB_VERSION,
    cid: clientId,
    email: CHURCH_MASTER_EMAIL,
    scope: (params.scope || '').trim(),
    encryptedRt,
    updatedAt: new Date().toISOString(),
  };

  await put(CHURCH_MASTER_BLOB_PATH, JSON.stringify(record), {
    access: 'private',
    allowOverwrite: true,
    cacheControlMaxAge: BLOB_MUTABLE_MAX_AGE_SECONDS,
    contentType: 'application/json',
  });

  cachedMasterRt = { rt: cleanRt, fetchedAt: Date.now() };
  cachedAccessToken = null;
}

export function resetChurchDriveAuthCache(): void {
  cachedAccessToken = null;
  inFlightAccessTokenPromise = null;
  cachedMasterRt = null;
  cachedFolderIds = null;
}

/**
 * 공식 워크스페이스 루트 폴더 ID와 재정 전용 볼트 루트 폴더 ID를 해석한다.
 */
export async function getChurchDriveFolderIds(): Promise<ChurchDriveFolderIds> {
  if (
    cachedFolderIds &&
    Date.now() - cachedFolderIds.fetchedAt < FOLDER_IDS_CACHE_TTL_MS
  ) {
    return cachedFolderIds.ids;
  }

  const env = readEnv();
  const envRoot = (env.CHURCH_DRIVE_ROOT_FOLDER_ID || '').trim();
  const envFinance = (env.CHURCH_FINANCE_ROOT_FOLDER_ID || '').trim();

  if (
    DRIVE_FOLDER_ID_PATTERN.test(envRoot) &&
    DRIVE_FOLDER_ID_PATTERN.test(envFinance)
  ) {
    const ids: ChurchDriveFolderIds = {
      workspaceRootFolderId: envRoot,
      financeRootFolderId: envFinance,
    };
    cachedFolderIds = { ids, fetchedAt: Date.now() };
    return ids;
  }

  const meta = await readPrivateJsonBlob<{
    rootFolderId?: string;
    financeRootFolderId?: string;
  }>(WORKSPACE_META_BLOB_PATH);

  const pickValidId = (...candidates: Array<string | undefined>): string => {
    for (const c of candidates) {
      const clean = (c || '').trim();
      if (DRIVE_FOLDER_ID_PATTERN.test(clean)) return clean;
    }
    return '';
  };

  const ids: ChurchDriveFolderIds = {
    workspaceRootFolderId: pickValidId(
      envRoot,
      meta?.rootFolderId,
      DEFAULT_WORKSPACE_ROOT_FOLDER_ID
    ),
    financeRootFolderId: pickValidId(
      envFinance,
      meta?.financeRootFolderId,
      DEFAULT_FINANCE_ROOT_FOLDER_ID
    ),
  };

  cachedFolderIds = { ids, fetchedAt: Date.now() };
  return ids;
}

/**
 * 등주교회 마스터 계정(`deungjugyohoe@gmail.com`)의 유효한 Google Drive/Sheets Access Token을 발급한다.
 * 서버 메모리에만 캐싱되며 클라이언트에 절대 노출되지 않는다.
 */
export async function getChurchDriveAccessToken(
  forceRefresh = false
): Promise<string> {
  if (
    !forceRefresh &&
    cachedAccessToken &&
    cachedAccessToken.expiresAt - Date.now() > ACCESS_TOKEN_SAFETY_MARGIN_MS
  ) {
    return cachedAccessToken.accessToken;
  }

  if (inFlightAccessTokenPromise) {
    return inFlightAccessTokenPromise;
  }

  inFlightAccessTokenPromise = (async () => {
    const env = getGoogleOAuthServerEnv();
    if (!env.configured) {
      throw new Error('CHURCH_DRIVE_UNCONFIGURED');
    }

    const rt = await resolveChurchMasterRefreshToken({
      bypassCache: forceRefresh,
    });
    if (!rt) {
      throw new Error('CHURCH_DRIVE_AUTH_REQUIRED');
    }

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.clientId,
      client_secret: env.clientSecret,
      refresh_token: rt,
    });

    const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      if (tokenJson.error === 'invalid_grant') {
        cachedAccessToken = null;
        cachedMasterRt = null;
        throw new Error('CHURCH_DRIVE_AUTH_REQUIRED');
      }
      throw new Error(
        `CHURCH_DRIVE_UPSTREAM_ERROR:${tokenJson.error || tokenRes.status}`
      );
    }

    const expiresInSec =
      typeof tokenJson.expires_in === 'number' &&
      Number.isFinite(tokenJson.expires_in)
        ? tokenJson.expires_in
        : DEFAULT_TOKEN_EXPIRES_IN_SECONDS;
    const ttlMs = Math.max(MIN_ACCESS_TOKEN_TTL_MS, expiresInSec * 1000);

    cachedAccessToken = {
      accessToken: tokenJson.access_token,
      expiresAt: Date.now() + ttlMs,
    };
    return tokenJson.access_token;
  })().finally(() => {
    inFlightAccessTokenPromise = null;
  });

  return inFlightAccessTokenPromise;
}

/**
 * 등주교회 마스터 계정 토큰으로 Google Drive / Sheets API를 호출한다.
 * HTTP 401 시 마스터 Access Token을 1회 강제 갱신 후 투명 재시도한다.
 */
export async function churchDriveFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getChurchDriveAccessToken(false);
  const send = (t: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${t}`);
    return fetch(url, { ...init, headers });
  };

  const res = await send(token);
  if (res.status === 401) {
    const freshToken = await getChurchDriveAccessToken(true);
    if (freshToken && freshToken !== token) {
      return send(freshToken);
    }
  }
  return res;
}
