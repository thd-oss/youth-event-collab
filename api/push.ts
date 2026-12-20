import { BlobNotFoundError, get, put } from '@vercel/blob';
import { metric } from '@vercel/functions';
import { isChurchDriveMasterConfigured } from './_lib/churchDriveAuth.js';
import { resolveCallerWorkspaceContext } from './_lib/workspaceAuthz.js';

const WORKSPACE_META_BLOB_PATH = 'queue/workspace-meta.json';
const PUSH_SUBSCRIPTIONS_BLOB_PATH = 'push/subscriptions.json';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_VAPID_SUBJECT = 'mailto:admin@deungju-youth.church';
const VAPID_JWT_TTL_SECONDS = 12 * 60 * 60; // 12시간 (APNs/FCM 권장 한도 이내)
const PUSH_TTL_SECONDS = 86_400; // 24시간
const AES128GCM_RECORD_SIZE = 4096;
const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 300;
const MAX_URL_LENGTH = 300;
const MAX_TAG_LENGTH = 80;
const MAX_USER_AGENT_LENGTH = 200;
const MAX_RECIPIENTS_PER_REQUEST = 150;
const MAX_STORED_SUBSCRIPTIONS = 500;

const textEncoder = new TextEncoder();

interface WorkspaceMetaRecord {
  rootFolderId?: string;
}

interface VerifiedGoogleUser {
  email: string;
  name: string;
}

interface PushSubscriptionRecord {
  memberId: string;
  email: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  updatedAt: string;
}

interface PushSubscriptionsStore {
  subscriptions: PushSubscriptionRecord[];
  updatedAt: string;
}

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
  configured: boolean;
}

interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  eventId?: string;
  taskId?: string;
}

function readProcessEnv(): Record<string, string | undefined> {
  const proc = (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process;
  return proc?.env ?? {};
}

function getVapidConfig(): VapidConfig {
  const env = readProcessEnv();
  const publicKey = (
    env.VAPID_PUBLIC_KEY ||
    env.VITE_VAPID_PUBLIC_KEY ||
    ''
  ).trim();
  const privateKey = (env.VAPID_PRIVATE_KEY || '').trim();
  const rawSubject = (env.VAPID_SUBJECT || '').trim();
  const subject =
    rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://')
      ? rawSubject
      : DEFAULT_VAPID_SUBJECT;
  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey),
  };
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(
  request: Request,
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
    },
  });
}

function recordPushMetrics(
  action: string,
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('web_push.op', 1, { action, outcome });
    metric('web_push.duration_ms', durationMs, { action, outcome });
  } catch {
    // 비-Vercel 환경 등에서 메트릭 기록 실패 무시
  }
}

function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || '';
  return token.length > 0 ? token : null;
}

function sanitizeText(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLength);
}

function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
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
    const clean = encoded.trim();
    if (!clean) return null;
    const padded = clean
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(clean.length / 4) * 4, '=');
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

async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    const text = await request.text();
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function verifyGoogleUser(
  accessToken: string
): Promise<VerifiedGoogleUser | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: unknown; name?: unknown };
    const email = normalizeEmail(data.email);
    if (!email || !EMAIL_PATTERN.test(email)) return null;
    const name = sanitizeText(data.name, 80) || email.split('@')[0] || '멤버';
    return { email, name };
  } catch {
    return null;
  }
}

async function checkDriveFolderReadable(
  accessToken: string,
  folderId: string
): Promise<boolean> {
  if (!DRIVE_FOLDER_ID_PATTERN.test(folderId)) return false;
  try {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}` +
      '?fields=id,mimeType,trashed&supportsAllDrives=true&includeItemsFromAllDrives=true';
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {
      id?: string;
      mimeType?: string;
      trashed?: boolean;
    };
    return Boolean(
      data?.id && !data.trashed && data.mimeType === DRIVE_FOLDER_MIME
    );
  } catch {
    return false;
  }
}

const WRITE_THROUGH_CACHE_TTL_MS = 65 * 1000;
const BLOB_MUTABLE_MAX_AGE_SECONDS = 60;
const recentBlobWriteCache = new Map<
  string,
  { payload: unknown; writtenAt: number }
>();

async function readPrivateJsonBlob<T>(
  pathname: string,
  options?: { bypassCache?: boolean }
): Promise<T | null> {
  const bypassCache = options?.bypassCache === true;
  if (!bypassCache) {
    const recent = recentBlobWriteCache.get(pathname);
    if (recent && Date.now() - recent.writtenAt < WRITE_THROUGH_CACHE_TTL_MS) {
      return structuredClone(recent.payload) as T;
    }
  }
  try {
    const result = await get(pathname, {
      access: 'private',
      useCache: !bypassCache,
    });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    return (await new Response(result.stream).json()) as T;
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return null;
    }
    throw err;
  }
}

async function writePrivateJsonBlob(
  pathname: string,
  payload: unknown
): Promise<void> {
  await put(pathname, JSON.stringify(payload), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
    cacheControlMaxAge: BLOB_MUTABLE_MAX_AGE_SECONDS,
  });
  recentBlobWriteCache.set(pathname, {
    payload: structuredClone(payload),
    writtenAt: Date.now(),
  });
}

async function verifyWorkspaceMember(
  accessToken: string
): Promise<{ user: VerifiedGoogleUser; authorized: boolean } | null> {
  const churchProxyReady = await isChurchDriveMasterConfigured().catch(
    () => false
  );
  if (churchProxyReady) {
    const syntheticReq = new Request('https://internal/api/push', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const ctx = await resolveCallerWorkspaceContext(syntheticReq);
    if (!ctx) return null;
    return {
      user: { email: ctx.caller.email, name: ctx.caller.name },
      authorized: ctx.isApprovedMember,
    };
  }

  const user = await verifyGoogleUser(accessToken);
  if (!user) return null;

  const meta = await readPrivateJsonBlob<WorkspaceMetaRecord>(
    WORKSPACE_META_BLOB_PATH
  );
  if (!meta?.rootFolderId) {
    // 최초 워크스페이스 등록 전에도 인증된 Google 사용자는 허용
    return { user, authorized: true };
  }
  const canRead = await checkDriveFolderReadable(
    accessToken,
    meta.rootFolderId
  );
  return { user, authorized: canRead };
}

async function readSubscriptionsStore(options?: {
  bypassCache?: boolean;
}): Promise<PushSubscriptionsStore> {
  const existing = await readPrivateJsonBlob<Partial<PushSubscriptionsStore>>(
    PUSH_SUBSCRIPTIONS_BLOB_PATH,
    options
  );
  const subscriptions = Array.isArray(existing?.subscriptions)
    ? existing.subscriptions.filter(
        (item): item is PushSubscriptionRecord =>
          Boolean(
            item &&
              typeof item.endpoint === 'string' &&
              item.endpoint.startsWith('https://') &&
              typeof item.p256dh === 'string' &&
              item.p256dh &&
              typeof item.auth === 'string' &&
              item.auth &&
              typeof item.memberId === 'string' &&
              item.memberId
          )
      )
    : [];
  return {
    subscriptions,
    updatedAt:
      typeof existing?.updatedAt === 'string'
        ? existing.updatedAt
        : new Date().toISOString(),
  };
}

/**
 * RFC 8292: VAPID Authorization 헤더 생성 (`vapid t=<ES256 JWT>, k=<pubKey>`)
 */
async function createVapidAuthorizationHeader(
  endpoint: string,
  vapid: VapidConfig
): Promise<string> {
  const pubBytes = fromBase64Url(vapid.publicKey);
  const privBytes = fromBase64Url(vapid.privateKey);
  if (
    !pubBytes ||
    pubBytes.byteLength !== 65 ||
    pubBytes[0] !== 0x04 ||
    !privBytes ||
    privBytes.byteLength !== 32
  ) {
    throw new Error('유효하지 않은 VAPID 키 형식입니다.');
  }

  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + VAPID_JWT_TTL_SECONDS;
  const headerB64 = toBase64Url(
    textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))
  );
  const payloadB64 = toBase64Url(
    textEncoder.encode(JSON.stringify({ aud, exp, sub: vapid.subject }))
  );
  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);

  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(pubBytes.slice(1, 33)),
    y: toBase64Url(pubBytes.slice(33, 65)),
    d: toBase64Url(privBytes),
    ext: true,
  };

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  // Web Crypto API는 ES256 서명을 IEEE P1363 raw 64바이트(r||s)로 직접 반환
  const signatureBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    toArrayBuffer(signingInput)
  );
  const signatureB64 = toBase64Url(new Uint8Array(signatureBuf));
  const jwt = `${headerB64}.${payloadB64}.${signatureB64}`;

  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/**
 * RFC 8291 + RFC 8188: Web Push 페이로드 `aes128gcm` 암호화
 */
async function encryptWebPushPayload(
  plaintextBytes: Uint8Array,
  p256dhBase64Url: string,
  authBase64Url: string
): Promise<Uint8Array> {
  const uaPublicBytes = fromBase64Url(p256dhBase64Url);
  const authSecretBytes = fromBase64Url(authBase64Url);
  if (
    !uaPublicBytes ||
    uaPublicBytes.byteLength !== 65 ||
    uaPublicBytes[0] !== 0x04 ||
    !authSecretBytes ||
    authSecretBytes.byteLength !== 16
  ) {
    throw new Error('유효하지 않은 클라이언트 푸시 암호화 키입니다.');
  }

  // 1) 일회성 Application Server P-256 ECDH 키 쌍 생성
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );

  // 2) ECDH 공유 비밀 도출
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  // 3) RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, 32)
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes
  );
  const ecdhHkdfKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(ecdhSecret),
    'HKDF',
    false,
    ['deriveBits']
  );
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(authSecretBytes),
        info: toArrayBuffer(keyInfo),
      },
      ecdhHkdfKey,
      256
    )
  );

  // 4) RFC 8291 Section 3.4: Salt(16), CEK(16), Nonce(12)
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikmHkdfKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(ikm),
    'HKDF',
    false,
    ['deriveBits']
  );
  const cek = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(salt),
        info: toArrayBuffer(textEncoder.encode('Content-Encoding: aes128gcm\0')),
      },
      ikmHkdfKey,
      128
    )
  );
  const nonce = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(salt),
        info: toArrayBuffer(textEncoder.encode('Content-Encoding: nonce\0')),
      },
      ikmHkdfKey,
      96
    )
  );

  // 5) RFC 8188 Section 2: 마지막 레코드 구분자(0x02) 패딩 후 AES-128-GCM 암호화
  const paddedPlaintext = concatBytes(plaintextBytes, new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(nonce),
        tagLength: 128,
      },
      aesKey,
      toArrayBuffer(paddedPlaintext)
    )
  );

  // 6) RFC 8188 Header: salt(16) || rs(4, BE) || idlen(1) || keyid(65)
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.byteLength);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, AES128GCM_RECORD_SIZE, false);
  header[20] = asPublicBytes.byteLength;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

async function sendSingleWebPush(
  record: PushSubscriptionRecord,
  payload: PushNotificationPayload,
  vapid: VapidConfig
): Promise<{
  ok: boolean;
  expired: boolean;
  status: number;
  error?: string;
}> {
  try {
    const plaintext = textEncoder.encode(JSON.stringify(payload));
    const encryptedBody = await encryptWebPushPayload(
      plaintext,
      record.p256dh,
      record.auth
    );
    const authorization = await createVapidAuthorizationHeader(
      record.endpoint,
      vapid
    );

    const res = await fetch(record.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(PUSH_TTL_SECONDS),
        Urgency: 'high',
      },
      body: toArrayBuffer(encryptedBody),
    });

    if (res.ok || res.status === 201 || res.status === 202) {
      return { ok: true, expired: false, status: res.status };
    }

    const expired = res.status === 404 || res.status === 410;
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      expired,
      status: res.status,
      error: errText.slice(0, 160),
    };
  } catch (err) {
    return {
      ok: false,
      expired: false,
      status: 0,
      error: err instanceof Error ? err.message : 'unknown push error',
    };
  }
}

function isValidHttpsEndpoint(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(request),
  });
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const action = url.searchParams.get('action') === 'status' ? 'status' : 'config';
  const vapid = getVapidConfig();

  if (action === 'config') {
    recordPushMetrics('config', vapid.configured ? 'configured' : 'missing_vapid', startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      configured: vapid.configured,
      vapidPublicKey: vapid.configured ? vapid.publicKey : '',
    });
  }

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordPushMetrics('status', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const auth = await verifyWorkspaceMember(token);
    if (!auth) {
      recordPushMetrics('status', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }
    if (!auth.authorized) {
      recordPushMetrics('status', 'forbidden', startedAt);
      return jsonResponse(request, 403, {
        error: '워크스페이스 접근 권한이 필요합니다.',
      });
    }

    const memberIdParam = sanitizeText(url.searchParams.get('memberId'), 80);
    const endpointParam = sanitizeText(url.searchParams.get('endpoint'), 1024);
    const store = await readSubscriptionsStore();

    const mySubs = store.subscriptions.filter(
      (s) =>
        s.email === auth.user.email ||
        (memberIdParam && s.memberId === memberIdParam)
    );
    const endpointRegistered = endpointParam
      ? store.subscriptions.some(
          (s) =>
            s.endpoint === endpointParam &&
            (s.email === auth.user.email ||
              (memberIdParam && s.memberId === memberIdParam))
        )
      : mySubs.length > 0;

    recordPushMetrics('status', 'ok', startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      configured: vapid.configured,
      vapidPublicKey: vapid.configured ? vapid.publicKey : '',
      deviceCount: mySubs.length,
      endpointRegistered,
    });
  } catch (err) {
    console.error('[push] GET status failed:', err);
    recordPushMetrics('status', 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '푸시 등록 상태를 확인하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const vapid = getVapidConfig();

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordPushMetrics('subscribe', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const auth = await verifyWorkspaceMember(token);
    if (!auth) {
      recordPushMetrics('subscribe', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }
    if (!auth.authorized) {
      recordPushMetrics('subscribe', 'forbidden', startedAt);
      return jsonResponse(request, 403, {
        error: '워크스페이스 접근 권한이 필요합니다.',
      });
    }

    const body = await parseJsonBody<{
      memberId?: unknown;
      subscription?: {
        endpoint?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      };
      userAgent?: unknown;
    }>(request);

    if (!body) {
      recordPushMetrics('subscribe', 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '요청 본문 JSON 형식이 올바르지 않습니다.',
      });
    }

    const memberId = sanitizeText(body.memberId, 80);
    const endpoint = body.subscription?.endpoint;
    const p256dh = sanitizeText(body.subscription?.keys?.p256dh, 256);
    const authKey = sanitizeText(body.subscription?.keys?.auth, 128);

    const p256dhBytes = fromBase64Url(p256dh);
    const authBytes = fromBase64Url(authKey);

    if (
      !memberId ||
      !isValidHttpsEndpoint(endpoint) ||
      !p256dhBytes ||
      p256dhBytes.byteLength !== 65 ||
      p256dhBytes[0] !== 0x04 ||
      !authBytes ||
      authBytes.byteLength !== 16
    ) {
      recordPushMetrics('subscribe', 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '유효한 웹 푸시 구독 정보가 아닙니다.',
      });
    }

    const nowIso = new Date().toISOString();
    const store = await readSubscriptionsStore({ bypassCache: true });
    const userAgent = sanitizeText(
      body.userAgent || request.headers.get('user-agent') || '',
      MAX_USER_AGENT_LENGTH
    );

    const nextRecord: PushSubscriptionRecord = {
      memberId,
      email: auth.user.email,
      endpoint: endpoint.trim(),
      p256dh,
      auth: authKey,
      ...(userAgent ? { userAgent } : {}),
      updatedAt: nowIso,
    };

    const retained = store.subscriptions.filter(
      (s) => s.endpoint !== nextRecord.endpoint
    );
    const nextList = [nextRecord, ...retained].slice(0, MAX_STORED_SUBSCRIPTIONS);

    await writePrivateJsonBlob(PUSH_SUBSCRIPTIONS_BLOB_PATH, {
      subscriptions: nextList,
      updatedAt: nowIso,
    } satisfies PushSubscriptionsStore);

    const myDeviceCount = nextList.filter(
      (s) => s.memberId === memberId || s.email === auth.user.email
    ).length;

    recordPushMetrics('subscribe', 'ok', startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      configured: vapid.configured,
      deviceCount: myDeviceCount,
    });
  } catch (err) {
    console.error('[push] POST subscribe failed:', err);
    recordPushMetrics('subscribe', 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '푸시 기기 등록을 저장하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const startedAt = performance.now();

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordPushMetrics('unsubscribe', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const auth = await verifyWorkspaceMember(token);
    if (!auth) {
      recordPushMetrics('unsubscribe', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }

    const body = await parseJsonBody<{ endpoint?: unknown }>(request);
    const endpoint =
      typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      recordPushMetrics('unsubscribe', 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '해제할 endpoint가 필요합니다.',
      });
    }

    const store = await readSubscriptionsStore({ bypassCache: true });
    const nextList = store.subscriptions.filter(
      (s) => !(s.endpoint === endpoint && s.email === auth.user.email)
    );

    if (nextList.length !== store.subscriptions.length) {
      await writePrivateJsonBlob(PUSH_SUBSCRIPTIONS_BLOB_PATH, {
        subscriptions: nextList,
        updatedAt: new Date().toISOString(),
      } satisfies PushSubscriptionsStore);
    }

    recordPushMetrics('unsubscribe', 'ok', startedAt);
    return jsonResponse(request, 200, { ok: true });
  } catch (err) {
    console.error('[push] DELETE unsubscribe failed:', err);
    recordPushMetrics('unsubscribe', 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '푸시 기기 등록 해제 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function PUT(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const vapid = getVapidConfig();

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordPushMetrics('send', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const auth = await verifyWorkspaceMember(token);
    if (!auth) {
      recordPushMetrics('send', 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }
    if (!auth.authorized) {
      recordPushMetrics('send', 'forbidden', startedAt);
      return jsonResponse(request, 403, {
        error: '워크스페이스 접근 권한이 필요합니다.',
      });
    }

    if (!vapid.configured) {
      recordPushMetrics('send', 'missing_vapid', startedAt);
      return jsonResponse(request, 200, {
        ok: true,
        configured: false,
        attemptedDevices: 0,
        deliveredDevices: 0,
        deliveredMemberIds: [],
        expiredCleaned: 0,
      });
    }

    const body = await parseJsonBody<{
      recipientMemberIds?: unknown;
      recipientEmails?: unknown;
      title?: unknown;
      body?: unknown;
      url?: unknown;
      tag?: unknown;
      eventId?: unknown;
      taskId?: unknown;
    }>(request);

    if (!body) {
      recordPushMetrics('send', 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '요청 본문 JSON 형식이 올바르지 않습니다.',
      });
    }

    const recipientIds = new Set(
      (Array.isArray(body.recipientMemberIds) ? body.recipientMemberIds : [])
        .map((id) => sanitizeText(id, 80))
        .filter(Boolean)
        .slice(0, MAX_RECIPIENTS_PER_REQUEST)
    );
    const recipientEmails = new Set(
      (Array.isArray(body.recipientEmails) ? body.recipientEmails : [])
        .map((e) => normalizeEmail(e))
        .filter((e) => e && EMAIL_PATTERN.test(e))
        .slice(0, MAX_RECIPIENTS_PER_REQUEST)
    );

    const title = sanitizeText(body.title, MAX_TITLE_LENGTH);
    const messageBody = sanitizeText(body.body, MAX_BODY_LENGTH);
    if (
      (recipientIds.size === 0 && recipientEmails.size === 0) ||
      !title ||
      !messageBody
    ) {
      recordPushMetrics('send', 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '수신 대상과 알림 제목·내용이 필요합니다.',
      });
    }

    const eventId = sanitizeText(body.eventId, 80) || undefined;
    const taskId = sanitizeText(body.taskId, 80) || undefined;
    const rawUrl = sanitizeText(body.url, MAX_URL_LENGTH);
    const safeUrl =
      rawUrl && (rawUrl.startsWith('./') || rawUrl.startsWith('/'))
        ? rawUrl
        : taskId && eventId
        ? `./?eventId=${encodeURIComponent(eventId)}&taskId=${encodeURIComponent(taskId)}`
        : eventId
        ? `./?eventId=${encodeURIComponent(eventId)}`
        : './?tab=notifications';
    const tag =
      sanitizeText(body.tag, MAX_TAG_LENGTH) ||
      (taskId
        ? `task-${taskId}`
        : eventId
        ? `event-${eventId}`
        : `notice-${Date.now()}`);

    const store = await readSubscriptionsStore();
    const targetSubs = store.subscriptions.filter(
      (s) => recipientIds.has(s.memberId) || recipientEmails.has(s.email)
    );

    if (targetSubs.length === 0) {
      recordPushMetrics('send', 'no_subscribers', startedAt);
      return jsonResponse(request, 200, {
        ok: true,
        configured: true,
        attemptedDevices: 0,
        deliveredDevices: 0,
        deliveredMemberIds: [],
        expiredCleaned: 0,
      });
    }

    const pushPayload: PushNotificationPayload = {
      title,
      body: messageBody,
      url: safeUrl,
      tag,
      ...(eventId ? { eventId } : {}),
      ...(taskId ? { taskId } : {}),
    };

    const results = await Promise.all(
      targetSubs.map(async (sub) => ({
        sub,
        result: await sendSingleWebPush(sub, pushPayload, vapid),
      }))
    );

    const expiredEndpoints = new Set<string>();
    const deliveredMemberIds = new Set<string>();
    let deliveredDevices = 0;

    for (const { sub, result } of results) {
      if (result.ok) {
        deliveredDevices += 1;
        deliveredMemberIds.add(sub.memberId);
      } else if (result.expired) {
        expiredEndpoints.add(sub.endpoint);
      } else {
        console.warn(
          `[push] delivery failed (status=${result.status}, member=${sub.memberId}): ${result.error || ''}`
        );
      }
    }

    if (expiredEndpoints.size > 0) {
      const cleaned = store.subscriptions.filter(
        (s) => !expiredEndpoints.has(s.endpoint)
      );
      await writePrivateJsonBlob(PUSH_SUBSCRIPTIONS_BLOB_PATH, {
        subscriptions: cleaned,
        updatedAt: new Date().toISOString(),
      } satisfies PushSubscriptionsStore);
    }

    recordPushMetrics(
      'send',
      deliveredDevices > 0 ? 'delivered' : 'failed_all',
      startedAt
    );
    return jsonResponse(request, 200, {
      ok: true,
      configured: true,
      attemptedDevices: targetSubs.length,
      deliveredDevices,
      deliveredMemberIds: Array.from(deliveredMemberIds),
      expiredCleaned: expiredEndpoints.size,
    });
  } catch (err) {
    console.error('[push] PUT send failed:', err);
    recordPushMetrics('send', 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '웹 푸시 발송 중 서버 오류가 발생했습니다.',
    });
  }
}
