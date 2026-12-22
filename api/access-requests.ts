import { BlobNotFoundError, get, put } from '@vercel/blob';
import { metric } from '@vercel/functions';
import {
  churchDriveFetch,
  getChurchDriveFolderIds,
  isChurchDriveMasterConfigured,
} from './_lib/churchDriveAuth.js';
import { resolveCallerWorkspaceContext } from './_lib/workspaceAuthz.js';

const WORKSPACE_META_BLOB_PATH = 'queue/workspace-meta.json';
const REQUESTS_BLOB_PATH = 'queue/requests.json';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DEFAULT_ROOT_FOLDER_NAME = '등주교회 청년부 행사 허브';
const DEFAULT_FINANCE_ROOT_FOLDER_NAME = '등주교회 청년부 회계 (재정전용)';
const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_NOTE_LENGTH = 200;
const MAX_BATCH_EMAILS = 100;

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface WorkspaceMetaRecord {
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  financeRootFolderId?: string;
  financeRootFolderName?: string;
  financeRootFolderUrl?: string;
  ownerEmail: string;
  updatedAt: string;
}

export interface AccessRequestRecord {
  email: string;
  name: string;
  googleName?: string;
  customNameProvided?: boolean;
  picture?: string;
  status: AccessRequestStatus;
  requestedAt: string;
  lastSeenAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  note?: string;
}

interface RequestsStoreRecord {
  requests: AccessRequestRecord[];
  updatedAt: string;
}

interface VerifiedGoogleUser {
  email: string;
  name: string;
  picture?: string;
}

interface DriveFolderCapability {
  canRead: boolean;
  canEdit: boolean;
  canShare: boolean;
  name?: string;
  webViewLink?: string;
}

const STATUS_SORT_PRIORITY: Record<AccessRequestStatus, number> = {
  pending: 0,
  approved: 1,
  rejected: 2,
};

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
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

function recordOpMetrics(
  action: string,
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('access_requests.op', 1, { action, outcome });
    metric('access_requests.duration_ms', durationMs, { action, outcome });
  } catch {
    // 비-Vercel 환경 등에서 메트릭 기록 실패 시 본 요청에 영향을 주지 않음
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

/**
 * Zero-Trust: 클라이언트가 보낸 이메일을 신뢰하지 않고
 * 전달된 Google Access Token으로 직접 Google UserInfo API를 조회해 신원을 확정한다.
 */
async function verifyGoogleUser(
  accessToken: string
): Promise<VerifiedGoogleUser | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      email?: unknown;
      name?: unknown;
      picture?: unknown;
    };
    const email = normalizeEmail(data.email);
    if (!email || !EMAIL_PATTERN.test(email)) return null;

    const name =
      sanitizeText(data.name, MAX_DISPLAY_NAME_LENGTH) ||
      email.split('@')[0] ||
      '구글 사용자';
    const picture =
      typeof data.picture === 'string' && data.picture.startsWith('https://')
        ? data.picture
        : undefined;

    return { email, name, picture };
  } catch (err) {
    console.error('[access-requests] Google userinfo verification failed:', err);
    return null;
  }
}

/**
 * 호출자의 Google Access Token으로 공용 Drive 폴더의 실제 읽기·편집·공유 권한을 검증한다.
 */
async function checkDriveFolderCapability(
  accessToken: string,
  folderId: string
): Promise<DriveFolderCapability> {
  if (!DRIVE_FOLDER_ID_PATTERN.test(folderId)) {
    return { canRead: false, canEdit: false, canShare: false };
  }
  try {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}` +
      '?fields=id,name,mimeType,trashed,webViewLink,capabilities(canEdit,canShare)' +
      '&supportsAllDrives=true&includeItemsFromAllDrives=true';
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return { canRead: false, canEdit: false, canShare: false };
    }
    const data = (await res.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      trashed?: boolean;
      webViewLink?: string;
      capabilities?: { canEdit?: boolean; canShare?: boolean };
    };
    if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
      return { canRead: false, canEdit: false, canShare: false };
    }
    return {
      canRead: true,
      canEdit: Boolean(data.capabilities?.canEdit),
      canShare: Boolean(data.capabilities?.canShare),
      name: typeof data.name === 'string' ? data.name : undefined,
      webViewLink:
        typeof data.webViewLink === 'string' && data.webViewLink
          ? data.webViewLink
          : `https://drive.google.com/drive/folders/${data.id}`,
    };
  } catch (err) {
    console.error('[access-requests] Drive capability check failed:', err);
    return { canRead: false, canEdit: false, canShare: false };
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

async function readRequestsStore(options?: {
  bypassCache?: boolean;
}): Promise<RequestsStoreRecord> {
  const existing = await readPrivateJsonBlob<Partial<RequestsStoreRecord>>(
    REQUESTS_BLOB_PATH,
    options
  );
  const requests = Array.isArray(existing?.requests)
    ? existing.requests.filter(
        (item): item is AccessRequestRecord =>
          Boolean(item && typeof item.email === 'string' && item.email.trim())
      )
    : [];
  return {
    requests,
    updatedAt:
      typeof existing?.updatedAt === 'string'
        ? existing.updatedAt
        : new Date().toISOString(),
  };
}

function sortRequestsForAdmin(
  requests: AccessRequestRecord[]
): AccessRequestRecord[] {
  return [...requests].sort((a, b) => {
    const prioDiff =
      (STATUS_SORT_PRIORITY[a.status] ?? 9) -
      (STATUS_SORT_PRIORITY[b.status] ?? 9);
    if (prioDiff !== 0) return prioDiff;
    const timeA = Date.parse(a.lastSeenAt || a.requestedAt) || 0;
    const timeB = Date.parse(b.lastSeenAt || b.requestedAt) || 0;
    return timeB - timeA;
  });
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

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(request),
  });
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope') === 'admin' ? 'admin' : 'status';
  const action = scope === 'admin' ? 'get_admin' : 'get_status';

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const user = await verifyGoogleUser(token);
    if (!user) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }

    const meta = await readPrivateJsonBlob<WorkspaceMetaRecord>(
      WORKSPACE_META_BLOB_PATH
    );
    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );

    if (churchProxyReady) {
      const ctx = await resolveCallerWorkspaceContext(request);
      if (!ctx) {
        recordOpMetrics(action, 'unauthorized', startedAt);
        return jsonResponse(request, 401, {
          error: '유효하지 않거나 만료된 로그인 세션입니다.',
        });
      }
      const folderIds = await getChurchDriveFolderIds();
      const effectiveMeta: WorkspaceMetaRecord = {
        rootFolderId: meta?.rootFolderId || folderIds.workspaceRootFolderId,
        rootFolderName: meta?.rootFolderName || DEFAULT_ROOT_FOLDER_NAME,
        rootFolderUrl:
          meta?.rootFolderUrl ||
          `https://drive.google.com/drive/folders/${folderIds.workspaceRootFolderId}`,
        ...(folderIds.financeRootFolderId
          ? {
              financeRootFolderId:
                meta?.financeRootFolderId || folderIds.financeRootFolderId,
              financeRootFolderName:
                meta?.financeRootFolderName || DEFAULT_FINANCE_ROOT_FOLDER_NAME,
              financeRootFolderUrl:
                meta?.financeRootFolderUrl ||
                `https://drive.google.com/drive/folders/${folderIds.financeRootFolderId}`,
            }
          : {}),
        ownerEmail: meta?.ownerEmail || 'deungjugyohoe@gmail.com',
        updatedAt: meta?.updatedAt || new Date().toISOString(),
      };
      const isAdmin = Boolean(
        ctx.caps.canManageTerm ||
          ctx.caps.canManageAllEvents ||
          ctx.isChurchOwner
      );

      if (scope === 'admin') {
        if (!isAdmin) {
          recordOpMetrics(action, 'forbidden', startedAt);
          return jsonResponse(request, 403, {
            error: '워크스페이스 관리자 권한이 필요합니다.',
          });
        }
        const store = await readRequestsStore();
        recordOpMetrics(action, 'ok', startedAt);
        return jsonResponse(request, 200, {
          workspace: effectiveMeta,
          requests: sortRequestsForAdmin(store.requests),
        });
      }

      const store = await readRequestsStore();
      const myRequest =
        store.requests.find((r) => normalizeEmail(r.email) === user.email) ||
        null;
      const hasDriveAccess = ctx.isApprovedMember;
      const hasFinanceDriveAccess = Boolean(ctx.caps.canManageFinance);
      const pendingCount = isAdmin
        ? store.requests.filter((r) => r.status === 'pending').length
        : 0;

      recordOpMetrics(action, 'ok', startedAt);
      return jsonResponse(request, 200, {
        initialized: true,
        hasDriveAccess,
        hasFinanceDriveAccess,
        isAdmin,
        myRequest,
        pendingCount,
        ...(hasDriveAccess
          ? {
              rootFolderId: effectiveMeta.rootFolderId,
              rootFolderName: effectiveMeta.rootFolderName,
              rootFolderUrl: effectiveMeta.rootFolderUrl,
            }
          : {}),
        ...(hasFinanceDriveAccess && effectiveMeta.financeRootFolderId
          ? {
              financeRootFolderId: effectiveMeta.financeRootFolderId,
              financeRootFolderName: effectiveMeta.financeRootFolderName,
              financeRootFolderUrl: effectiveMeta.financeRootFolderUrl,
            }
          : {}),
      });
    }

    if (scope === 'admin') {
      if (!meta?.rootFolderId) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '등록된 워크스페이스 폴더가 없습니다.',
        });
      }

      const cap = await checkDriveFolderCapability(token, meta.rootFolderId);
      const isAdmin = cap.canShare || cap.canEdit;
      if (!isAdmin) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '워크스페이스 관리자 권한이 필요합니다.',
        });
      }

      const store = await readRequestsStore();
      const sorted = sortRequestsForAdmin(store.requests);
      recordOpMetrics(action, 'ok', startedAt);
      return jsonResponse(request, 200, {
        workspace: meta,
        requests: sorted,
      });
    }

    // scope === 'status'
    if (!meta?.rootFolderId) {
      recordOpMetrics(action, 'uninitialized', startedAt);
      return jsonResponse(request, 200, {
        initialized: false,
        hasDriveAccess: false,
        isAdmin: false,
        myRequest: null,
        pendingCount: 0,
      });
    }

    const [cap, store, financeCap] = await Promise.all([
      checkDriveFolderCapability(token, meta.rootFolderId),
      readRequestsStore(),
      meta.financeRootFolderId
        ? checkDriveFolderCapability(token, meta.financeRootFolderId)
        : Promise.resolve(null),
    ]);

    const myRequest =
      store.requests.find((r) => normalizeEmail(r.email) === user.email) || null;
    const hasDriveAccess = cap.canRead;
    const hasFinanceDriveAccess = Boolean(financeCap?.canRead);
    const isAdmin = cap.canShare || cap.canEdit;
    const canRevealFolder =
      hasDriveAccess || myRequest?.status === 'approved';
    const pendingCount = isAdmin
      ? store.requests.filter((r) => r.status === 'pending').length
      : 0;

    recordOpMetrics(action, 'ok', startedAt);
    return jsonResponse(request, 200, {
      initialized: true,
      hasDriveAccess,
      hasFinanceDriveAccess,
      isAdmin,
      myRequest,
      pendingCount,
      ...(canRevealFolder
        ? {
            rootFolderId: meta.rootFolderId,
            rootFolderName: meta.rootFolderName,
            rootFolderUrl: meta.rootFolderUrl,
          }
        : {}),
      ...(hasFinanceDriveAccess && meta.financeRootFolderId
        ? {
            financeRootFolderId: meta.financeRootFolderId,
            financeRootFolderName:
              meta.financeRootFolderName || DEFAULT_FINANCE_ROOT_FOLDER_NAME,
            financeRootFolderUrl:
              meta.financeRootFolderUrl ||
              `https://drive.google.com/drive/folders/${meta.financeRootFolderId}`,
          }
        : {}),
    });
  } catch (err) {
    console.error(`[access-requests] ${action} failed:`, err);
    recordOpMetrics(action, 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '접근 상태를 확인하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function PUT(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'put_workspace_meta';

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const user = await verifyGoogleUser(token);
    if (!user) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }

    const body = await parseJsonBody<{
      rootFolderId?: unknown;
      rootFolderName?: unknown;
      rootFolderUrl?: unknown;
      financeRootFolderId?: unknown;
      financeRootFolderName?: unknown;
      financeRootFolderUrl?: unknown;
    }>(request);

    if (!body) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '요청 본문 JSON 형식이 올바르지 않습니다.',
      });
    }

    const rootFolderId =
      typeof body.rootFolderId === 'string' ? body.rootFolderId.trim() : '';
    if (!DRIVE_FOLDER_ID_PATTERN.test(rootFolderId)) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '유효한 Google Drive 폴더 ID가 아닙니다.',
      });
    }

    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );
    const existingMeta = await readPrivateJsonBlob<WorkspaceMetaRecord>(
      WORKSPACE_META_BLOB_PATH,
      { bypassCache: true }
    );

    let newCap: DriveFolderCapability;
    if (churchProxyReady) {
      const ctx = await resolveCallerWorkspaceContext(request);
      if (!ctx || (!ctx.caps.canManageTerm && !ctx.isChurchOwner)) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '워크스페이스 관리자 권한이 필요합니다.',
        });
      }
      const res = await churchDriveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          rootFolderId
        )}?fields=id,name,mimeType,trashed,webViewLink&supportsAllDrives=true&includeItemsFromAllDrives=true`
      );
      const data = res.ok
        ? ((await res.json()) as {
            id?: string;
            name?: string;
            mimeType?: string;
            trashed?: boolean;
            webViewLink?: string;
          })
        : null;
      if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '등주교회 드라이브에서 해당 워크스페이스 폴더를 확인할 수 없습니다.',
        });
      }
      newCap = {
        canRead: true,
        canEdit: true,
        canShare: true,
        name: data.name,
        webViewLink: data.webViewLink,
      };
    } else {
      newCap = await checkDriveFolderCapability(token, rootFolderId);
      if (!newCap.canEdit && !newCap.canShare) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '선택한 Google Drive 폴더에 편집 또는 공유 권한이 없습니다.',
        });
      }

      // 기존 워크스페이스가 이미 등록되어 있고 다른 폴더로 변경하려는 경우, 기존 워크스페이스 관리자만 허용
      if (existingMeta?.rootFolderId && existingMeta.rootFolderId !== rootFolderId) {
        const isOwner = normalizeEmail(existingMeta.ownerEmail) === user.email;
        const existingCap = isOwner
          ? { canEdit: true, canShare: true }
          : await checkDriveFolderCapability(token, existingMeta.rootFolderId);

        if (!isOwner && !existingCap.canShare && !existingCap.canEdit) {
          recordOpMetrics(action, 'forbidden', startedAt);
          return jsonResponse(request, 403, {
            error:
              '이미 등록된 워크스페이스 폴더는 기존 관리자만 변경할 수 있습니다.',
          });
        }
      }
    }

    let resolvedFinanceId = existingMeta?.financeRootFolderId;
    let resolvedFinanceName = existingMeta?.financeRootFolderName;
    let resolvedFinanceUrl = existingMeta?.financeRootFolderUrl;

    if (typeof body.financeRootFolderId === 'string' && body.financeRootFolderId.trim()) {
      const candidateFinanceId = body.financeRootFolderId.trim();
      if (!DRIVE_FOLDER_ID_PATTERN.test(candidateFinanceId)) {
        recordOpMetrics(action, 'bad_request', startedAt);
        return jsonResponse(request, 400, {
          error: '유효한 재정 전용 Google Drive 폴더 ID가 아닙니다.',
        });
      }
      if (candidateFinanceId === rootFolderId) {
        recordOpMetrics(action, 'bad_request', startedAt);
        return jsonResponse(request, 400, {
          error:
            '재정 전용 폴더는 공용 협업 루트 폴더와 분리된 독립 폴더여야 합니다.',
        });
      }
      let finCap: DriveFolderCapability;
      if (churchProxyReady) {
        const res = await churchDriveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            candidateFinanceId
          )}?fields=id,name,mimeType,trashed,webViewLink&supportsAllDrives=true&includeItemsFromAllDrives=true`
        );
        const data = res.ok
          ? ((await res.json()) as {
              id?: string;
              name?: string;
              mimeType?: string;
              trashed?: boolean;
              webViewLink?: string;
            })
          : null;
        finCap =
          data?.id && !data.trashed && data.mimeType === DRIVE_FOLDER_MIME
            ? {
                canRead: true,
                canEdit: true,
                canShare: true,
                name: data.name,
                webViewLink: data.webViewLink,
              }
            : { canRead: false, canEdit: false, canShare: false };
      } else {
        finCap = await checkDriveFolderCapability(token, candidateFinanceId);
      }
      if (!finCap.canEdit && !finCap.canShare) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '선택한 재정 전용 Google Drive 폴더에 편집 또는 공유 권한이 없습니다.',
        });
      }
      const cleanFinanceName = sanitizeText(body.financeRootFolderName, 120);
      const cleanFinanceUrl =
        typeof body.financeRootFolderUrl === 'string' &&
        body.financeRootFolderUrl.trim().startsWith('https://')
          ? body.financeRootFolderUrl.trim()
          : '';
      resolvedFinanceId = candidateFinanceId;
      resolvedFinanceName =
        cleanFinanceName || finCap.name || DEFAULT_FINANCE_ROOT_FOLDER_NAME;
      resolvedFinanceUrl =
        cleanFinanceUrl ||
        finCap.webViewLink ||
        `https://drive.google.com/drive/folders/${candidateFinanceId}`;
    }

    const cleanName = sanitizeText(body.rootFolderName, 120);
    const cleanUrl =
      typeof body.rootFolderUrl === 'string' &&
      body.rootFolderUrl.trim().startsWith('https://')
        ? body.rootFolderUrl.trim()
        : '';

    const nextMeta: WorkspaceMetaRecord = {
      rootFolderId,
      rootFolderName: cleanName || newCap.name || DEFAULT_ROOT_FOLDER_NAME,
      rootFolderUrl:
        cleanUrl ||
        newCap.webViewLink ||
        `https://drive.google.com/drive/folders/${rootFolderId}`,
      ...(resolvedFinanceId
        ? {
            financeRootFolderId: resolvedFinanceId,
            financeRootFolderName:
              resolvedFinanceName || DEFAULT_FINANCE_ROOT_FOLDER_NAME,
            financeRootFolderUrl:
              resolvedFinanceUrl ||
              `https://drive.google.com/drive/folders/${resolvedFinanceId}`,
          }
        : {}),
      ownerEmail: existingMeta?.ownerEmail || user.email,
      updatedAt: new Date().toISOString(),
    };

    await writePrivateJsonBlob(WORKSPACE_META_BLOB_PATH, nextMeta);
    recordOpMetrics(action, 'ok', startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      workspace: nextMeta,
    });
  } catch (err) {
    console.error(`[access-requests] ${action} failed:`, err);
    recordOpMetrics(action, 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '워크스페이스 메타데이터 저장 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'post_request';

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const user = await verifyGoogleUser(token);
    if (!user) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }

    const body = await parseJsonBody<{
      displayName?: unknown;
      customName?: unknown;
      note?: unknown;
    }>(request);

    if (!body) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '요청 본문 JSON 형식이 올바르지 않습니다.',
      });
    }

    const meta = await readPrivateJsonBlob<WorkspaceMetaRecord>(
      WORKSPACE_META_BLOB_PATH
    );
    if (!meta?.rootFolderId) {
      recordOpMetrics(action, 'uninitialized', startedAt);
      return jsonResponse(request, 409, {
        error: '아직 청년부 워크스페이스가 개설되지 않았습니다.',
      });
    }

    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );
    if (churchProxyReady) {
      const ctx = await resolveCallerWorkspaceContext(request);
      if (ctx?.isApprovedMember) {
        const folderIds = await getChurchDriveFolderIds();
        recordOpMetrics(action, 'already_approved', startedAt);
        return jsonResponse(request, 200, {
          ok: true,
          alreadyApproved: true,
          rootFolderId: meta.rootFolderId || folderIds.workspaceRootFolderId,
          rootFolderName: meta.rootFolderName || DEFAULT_ROOT_FOLDER_NAME,
          rootFolderUrl:
            meta.rootFolderUrl ||
            `https://drive.google.com/drive/folders/${folderIds.workspaceRootFolderId}`,
        });
      }
    } else {
      const cap = await checkDriveFolderCapability(token, meta.rootFolderId);
      if (cap.canRead) {
        recordOpMetrics(action, 'already_approved', startedAt);
        return jsonResponse(request, 200, {
          ok: true,
          alreadyApproved: true,
          rootFolderId: meta.rootFolderId,
          rootFolderName: meta.rootFolderName,
          rootFolderUrl: meta.rootFolderUrl,
        });
      }
    }

    const store = await readRequestsStore({ bypassCache: true });
    const nowIso = new Date().toISOString();
    const displayName = sanitizeText(body.displayName, MAX_DISPLAY_NAME_LENGTH);
    const isCustomName = body.customName === true;
    const note = sanitizeText(body.note, MAX_NOTE_LENGTH);

    const existingIdx = store.requests.findIndex(
      (r) => normalizeEmail(r.email) === user.email
    );
    const existing = existingIdx >= 0 ? store.requests[existingIdx] : null;
    const resolvedGoogleName = user.name || existing?.googleName || undefined;
    const customNameProvided = Boolean(
      (isCustomName && displayName) || existing?.customNameProvided
    );
    const resolvedName =
      isCustomName && displayName
        ? displayName
        : existing?.customNameProvided && existing.name
        ? existing.name
        : displayName || user.name || existing?.name || user.email;
    const resolvedStatus: AccessRequestStatus =
      isCustomName && existing?.status === 'rejected' ? 'rejected' : 'pending';

    const upserted: AccessRequestRecord = {
      email: user.email,
      name: resolvedName,
      ...(resolvedGoogleName ? { googleName: resolvedGoogleName } : {}),
      ...(customNameProvided ? { customNameProvided: true } : {}),
      picture: user.picture || existing?.picture,
      status: resolvedStatus,
      requestedAt: existing?.requestedAt || nowIso,
      lastSeenAt: nowIso,
      ...(note ? { note } : existing?.note ? { note: existing.note } : {}),
    };

    const nextRequests = [...store.requests];
    if (existingIdx >= 0) {
      nextRequests[existingIdx] = upserted;
    } else {
      nextRequests.push(upserted);
    }

    await writePrivateJsonBlob(REQUESTS_BLOB_PATH, {
      requests: nextRequests,
      updatedAt: nowIso,
    } satisfies RequestsStoreRecord);

    recordOpMetrics(action, 'ok', startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      alreadyApproved: false,
      request: upserted,
    });
  } catch (err) {
    console.error(`[access-requests] ${action} failed:`, err);
    recordOpMetrics(action, 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '접근 승인 요청을 등록하는 중 서버 오류가 발생했습니다.',
    });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'patch_admin';

  try {
    const token = extractBearerToken(request);
    if (!token) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: 'Google 인증 토큰이 필요합니다.',
      });
    }

    const user = await verifyGoogleUser(token);
    if (!user) {
      recordOpMetrics(action, 'unauthorized', startedAt);
      return jsonResponse(request, 401, {
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      });
    }

    const body = await parseJsonBody<{
      action?: unknown;
      emails?: unknown;
    }>(request);

    if (!body) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '요청 본문 JSON 형식이 올바르지 않습니다.',
      });
    }

    const patchAction = body.action;
    if (
      patchAction !== 'approve' &&
      patchAction !== 'reject' &&
      patchAction !== 'remove'
    ) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '지원하지 않는 요청 처리 액션입니다.',
      });
    }

    const rawEmails = Array.isArray(body.emails) ? body.emails : [];
    const targetEmails = Array.from(
      new Set(
        rawEmails
          .map((e) => normalizeEmail(e))
          .filter((e) => e.length > 0 && EMAIL_PATTERN.test(e))
      )
    ).slice(0, MAX_BATCH_EMAILS);

    if (targetEmails.length === 0) {
      recordOpMetrics(action, 'bad_request', startedAt);
      return jsonResponse(request, 400, {
        error: '처리할 대상 이메일을 1개 이상 지정해 주세요.',
      });
    }

    const meta = await readPrivateJsonBlob<WorkspaceMetaRecord>(
      WORKSPACE_META_BLOB_PATH
    );
    const churchProxyReady = await isChurchDriveMasterConfigured().catch(
      () => false
    );
    if (churchProxyReady) {
      const ctx = await resolveCallerWorkspaceContext(request);
      const isAdmin = Boolean(
        ctx &&
          (ctx.caps.canManageTerm ||
            ctx.caps.canManageAllEvents ||
            ctx.isChurchOwner)
      );
      if (!isAdmin) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '워크스페이스 관리자 권한이 필요합니다.',
        });
      }
    } else {
      if (!meta?.rootFolderId) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '등록된 워크스페이스 폴더가 없습니다.',
        });
      }

      const cap = await checkDriveFolderCapability(token, meta.rootFolderId);
      if (!cap.canShare && !cap.canEdit) {
        recordOpMetrics(action, 'forbidden', startedAt);
        return jsonResponse(request, 403, {
          error: '워크스페이스 관리자 권한이 필요합니다.',
        });
      }
    }

    const store = await readRequestsStore({ bypassCache: true });
    const targetSet = new Set(targetEmails);
    const nowIso = new Date().toISOString();

    let nextRequests: AccessRequestRecord[];
    if (patchAction === 'remove') {
      nextRequests = store.requests.filter(
        (r) => !targetSet.has(normalizeEmail(r.email))
      );
    } else {
      const nextStatus: AccessRequestStatus =
        patchAction === 'approve' ? 'approved' : 'rejected';
      nextRequests = store.requests.map((r) =>
        targetSet.has(normalizeEmail(r.email))
          ? {
              ...r,
              status: nextStatus,
              reviewedAt: nowIso,
              reviewedBy: user.email,
            }
          : r
      );
    }

    await writePrivateJsonBlob(REQUESTS_BLOB_PATH, {
      requests: nextRequests,
      updatedAt: nowIso,
    } satisfies RequestsStoreRecord);

    recordOpMetrics(action, patchAction, startedAt);
    return jsonResponse(request, 200, {
      ok: true,
      requests: sortRequestsForAdmin(nextRequests),
    });
  } catch (err) {
    console.error(`[access-requests] ${action} failed:`, err);
    recordOpMetrics(action, 'error', startedAt);
    return jsonResponse(request, 500, {
      error: '승인 대기 요청 처리 중 서버 오류가 발생했습니다.',
    });
  }
}
