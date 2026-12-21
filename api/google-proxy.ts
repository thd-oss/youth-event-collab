import { metric } from '@vercel/functions';
import { isValidSameOriginMutation } from './_lib/callerAuth.js';
import {
  churchDriveFetch,
  getChurchDriveFolderIds,
} from './_lib/churchDriveAuth.js';
import {
  classifyDriveResourceScope,
  clearDriveScopeCache,
  DriveResourceScope,
  SNAPSHOT_FILE_NAME,
} from './_lib/driveScopeGuard.js';
import {
  CallerWorkspaceContext,
  resolveCallerWorkspaceContext,
} from './_lib/workspaceAuthz.js';

export { classifyDriveResourceScope, clearDriveScopeCache };
export type { DriveResourceScope };

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

function jsonError(status: number, error: string, code?: string): Response {
  return new Response(
    JSON.stringify({ error, ...(code ? { code } : {}) }),
    {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, private',
      },
    }
  );
}

function recordProxyMetric(
  op: string,
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('google_proxy.op', 1, { op, outcome });
    metric('google_proxy.duration_ms', durationMs, { op, outcome });
  } catch {
    // ignore outside Vercel
  }
}

function isAllowedGoogleTarget(targetUrl: URL): boolean {
  if (targetUrl.protocol !== 'https:') return false;
  if (targetUrl.hostname === 'www.googleapis.com') {
    return (
      targetUrl.pathname.startsWith('/drive/v3/files') ||
      targetUrl.pathname === '/drive/v3/about' ||
      targetUrl.pathname.startsWith('/upload/drive/v3/files')
    );
  }
  if (targetUrl.hostname === 'sheets.googleapis.com') {
    return targetUrl.pathname.startsWith('/v4/spreadsheets');
  }
  return false;
}

function extractDriveFileIdFromPath(pathname: string): {
  fileId: string | null;
  isPermissionsPath: boolean;
} {
  // /drive/v3/files/{fileId}(/permissions...)? or /upload/drive/v3/files/{fileId}
  const match = pathname.match(
    /^\/(?:upload\/)?drive\/v3\/files\/([^/]+)(\/permissions(?:\/[^/]+)?)?$/
  );
  if (!match) {
    return { fileId: null, isPermissionsPath: false };
  }
  return {
    fileId: decodeURIComponent(match[1]),
    isPermissionsPath: Boolean(match[2]),
  };
}

function extractSpreadsheetIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/v4\/spreadsheets\/([^/:]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function extractParentIdFromDriveQuery(q: string): string | null {
  const match = q.match(/'([a-zA-Z0-9_-]{10,128})'\s+in\s+parents/i);
  return match ? match[1] : null;
}

function extractNameFilterFromDriveQuery(q: string): string | null {
  const match = q.match(/name\s*=\s*'([^']+)'/i);
  return match ? match[1].replace(/\\'/g, "'") : null;
}

function parseCreateMetadata(
  contentType: string,
  bodyBytes: Uint8Array
): { name?: string; parents?: string[]; mimeType?: string } | null {
  const decoder = new TextDecoder();
  const lowerCt = contentType.toLowerCase();

  if (lowerCt.includes('application/json')) {
    try {
      const parsed = JSON.parse(decoder.decode(bodyBytes));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  if (lowerCt.includes('multipart/')) {
    // multipart/related 또는 multipart/form-data의 첫 번째 JSON 메타데이터 파트 추출
    const text = decoder.decode(bodyBytes.slice(0, Math.min(bodyBytes.length, 32_768)));
    const jsonMatch = text.match(/\{[\s\S]*?"(?:name|parents)"[\s\S]*?\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch {
        return null;
      }
    }
  }

  return null;
}

function authorizeScopeAccess(params: {
  scope: DriveResourceScope;
  method: string;
  isPermissionsPath: boolean;
  ctx: CallerWorkspaceContext;
}): { allowed: boolean; status?: number; error?: string } {
  const { scope, method, isPermissionsPath, ctx } = params;
  const upperMethod = method.toUpperCase();
  const isMutation =
    upperMethod === 'POST' ||
    upperMethod === 'PUT' ||
    upperMethod === 'PATCH' ||
    upperMethod === 'DELETE';

  if (scope === 'snapshot_forbidden') {
    return {
      allowed: false,
      status: 403,
      error:
        '스냅샷 원본 파일은 전용 권한 API(/api/workspace/snapshot)로만 접근할 수 있습니다.',
    };
  }

  if (scope === 'outside') {
    return {
      allowed: false,
      status: 403,
      error: '허용된 청년부 워크스페이스 범위 밖의 Drive 리소스에는 접근할 수 없습니다.',
    };
  }

  if (scope === 'finance_scope') {
    if (!ctx.caps.canManageFinance) {
      return {
        allowed: false,
        status: 403,
        error: '회계·재정 자료에 접근할 권한이 없습니다.',
      };
    }
    if (isPermissionsPath && isMutation) {
      // 회계 폴더 직접 공유 동기화는 재정 관리 + 임원(회기 관리) 권한자만 허용
      if (!ctx.caps.canManageTerm && !ctx.isChurchOwner) {
        return {
          allowed: false,
          status: 403,
          error: '재정 폴더 공유 권한 변경은 관리자(임원)만 수행할 수 있습니다.',
        };
      }
    }
    return { allowed: true };
  }

  // 루트 폴더·회기/섹션 폴더·01_월례회_자료·02_공통_연간자료는 Drive 공유(permissions 변경) 절대 금지!
  if (isPermissionsPath && isMutation) {
    if (scope !== 'tf_event_folder') {
      return {
        allowed: false,
        status: 403,
        error:
          '보안 정책상 행사별 TF 폴더(03_행사별_TF 하위) 외의 폴더는 Google Drive로 공유할 수 없습니다.',
      };
    }
    return { allowed: true };
  }

  if (scope === 'workspace_root' && isMutation) {
    return {
      allowed: false,
      status: 403,
      error: '워크스페이스 루트 폴더는 직접 수정하거나 삭제할 수 없습니다.',
    };
  }

  if (scope === 'monthly_meeting_scope' && isMutation) {
    if (!ctx.caps.canEditMonthlyMeetings) {
      return {
        allowed: false,
        status: 403,
        error: '월례회 자료 편집·업로드 권한이 없습니다.',
      };
    }
  }

  return { allowed: true };
}

async function handleProxyRequest(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const method = request.method.toUpperCase();
  const isMutation =
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH' ||
    method === 'DELETE';

  try {
    if (isMutation && !isValidSameOriginMutation(request)) {
      recordProxyMetric(method, 'csrf_rejected', startedAt);
      return jsonError(403, '허용되지 않은 출처의 요청입니다.');
    }

    const reqUrl = new URL(request.url);
    const rawTarget = (
      request.headers.get('x-target-url') ||
      reqUrl.searchParams.get('target') ||
      ''
    ).trim();

    if (!rawTarget) {
      return jsonError(400, '대상 Google API URL(X-Target-Url)이 필요합니다.');
    }

    let targetUrl: URL;
    try {
      targetUrl = new URL(rawTarget);
    } catch {
      return jsonError(400, '유효하지 않은 대상 URL 형식입니다.');
    }

    if (!isAllowedGoogleTarget(targetUrl)) {
      recordProxyMetric(method, 'blocked_target', startedAt);
      return jsonError(403, '허용되지 않은 Google API 경로입니다.');
    }

    const ctx = await resolveCallerWorkspaceContext(request);
    if (!ctx) {
      recordProxyMetric(method, 'unauthorized', startedAt);
      return jsonError(401, '로그인이 필요합니다.');
    }
    if (!ctx.isApprovedMember) {
      recordProxyMetric(method, 'forbidden_member', startedAt);
      return jsonError(403, '승인된 리더십 계정만 접근할 수 있습니다.');
    }

    const snapshotFileId = ctx.authSnap.fileId;
    const { workspaceRootFolderId, financeRootFolderId } =
      await getChurchDriveFolderIds();

    let bodyBytes: Uint8Array | undefined;
    if (isMutation) {
      const buf = await request.arrayBuffer();
      if (buf.byteLength > 0) {
        bodyBytes = new Uint8Array(buf);
      }
    }

    // 1. /drive/v3/about -> 교회 드라이브 용량 정보 조회 (허용)
    if (
      targetUrl.hostname === 'www.googleapis.com' &&
      targetUrl.pathname === '/drive/v3/about'
    ) {
      if (method !== 'GET') {
        return jsonError(405, 'GET 메서드만 허용됩니다.');
      }
      const upstream = await churchDriveFetch(targetUrl.toString());
      return forwardUpstreamResponse(upstream, false, snapshotFileId);
    }

    // 2. Google Sheets API (/v4/spreadsheets/{id}...)
    if (targetUrl.hostname === 'sheets.googleapis.com') {
      const spreadsheetId = extractSpreadsheetIdFromPath(targetUrl.pathname);
      if (!spreadsheetId) {
        return jsonError(403, '스프레드시트 ID가 필요합니다.');
      }
      const scope = await classifyDriveResourceScope(
        spreadsheetId,
        snapshotFileId
      );
      const authz = authorizeScopeAccess({
        scope,
        method,
        isPermissionsPath: false,
        ctx,
      });
      if (!authz.allowed) {
        recordProxyMetric('sheets', 'forbidden', startedAt);
        return jsonError(authz.status || 403, authz.error || '접근 권한이 없습니다.');
      }

      const forwardHeaders = buildForwardHeaders(request);
      const upstream = await churchDriveFetch(targetUrl.toString(), {
        method,
        headers: forwardHeaders,
        body: bodyBytes ? new Uint8Array(bodyBytes) : undefined,
      });
      recordProxyMetric('sheets', upstream.ok ? 'ok' : 'upstream_err', startedAt);
      return forwardUpstreamResponse(upstream, false, snapshotFileId);
    }

    // 3. Google Drive API (/drive/v3/files... or /upload/drive/v3/files...)
    const { fileId, isPermissionsPath } = extractDriveFileIdFromPath(
      targetUrl.pathname
    );

    if (fileId) {
      const scope = await classifyDriveResourceScope(fileId, snapshotFileId);
      const authz = authorizeScopeAccess({
        scope,
        method,
        isPermissionsPath,
        ctx,
      });
      if (!authz.allowed) {
        recordProxyMetric('drive_item', 'forbidden', startedAt);
        return jsonError(authz.status || 403, authz.error || '접근 권한이 없습니다.');
      }

      const forwardHeaders = buildForwardHeaders(request, targetUrl);
      const upstream = await churchDriveFetch(targetUrl.toString(), {
        method,
        headers: forwardHeaders,
        body: bodyBytes ? new Uint8Array(bodyBytes) : undefined,
      });
      recordProxyMetric('drive_item', upstream.ok ? 'ok' : 'upstream_err', startedAt);
      return forwardUpstreamResponse(upstream, false, snapshotFileId);
    }

    // 4. Drive Collection GET (/drive/v3/files?q=...)
    if (method === 'GET') {
      const q = targetUrl.searchParams.get('q') || '';
      if (q.toLowerCase().includes('collab_snapshot')) {
        recordProxyMetric('drive_list', 'snapshot_blocked', startedAt);
        return jsonError(403, '스냅샷 파일은 직접 조회할 수 없습니다.');
      }

      const parentId = extractParentIdFromDriveQuery(q);
      if (parentId) {
        const parentScope = await classifyDriveResourceScope(
          parentId,
          snapshotFileId
        );
        const authz = authorizeScopeAccess({
          scope: parentScope,
          method: 'GET',
          isPermissionsPath: false,
          ctx,
        });
        if (!authz.allowed) {
          recordProxyMetric('drive_list', 'forbidden', startedAt);
          return jsonError(authz.status || 403, authz.error || '접근 권한이 없습니다.');
        }

        const upstream = await churchDriveFetch(targetUrl.toString());
        recordProxyMetric('drive_list', upstream.ok ? 'ok' : 'upstream_err', startedAt);
        return forwardUpstreamResponse(upstream, true, snapshotFileId);
      }

      // 부모 ID 없는 검색은 공식 루트/재정 루트 이름 조회만 안전하게 허용(타 파일 전역 탐색 차단)
      const requestedName = extractNameFilterFromDriveQuery(q);
      if (
        requestedName &&
        q.includes(DRIVE_FOLDER_MIME)
      ) {
        const targetKnownId =
          requestedName.includes('회계') || requestedName.includes('재정')
            ? ctx.caps.canManageFinance
              ? financeRootFolderId
              : ''
            : requestedName.includes('행사 허브')
              ? workspaceRootFolderId
              : '';
        if (targetKnownId) {
          const folderRes = await churchDriveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
              targetKnownId
            )}?fields=id,name,webViewLink,modifiedTime&supportsAllDrives=true&includeItemsFromAllDrives=true`
          );
          if (folderRes.ok) {
            const folderJson = await folderRes.json();
            return new Response(JSON.stringify({ files: [folderJson] }), {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store, private',
              },
            });
          }
        }
      }

      recordProxyMetric('drive_list', 'unscoped_blocked', startedAt);
      return jsonError(
        403,
        '상위 폴더가 지정되지 않은 전역 Drive 검색은 보안 정책상 차단됩니다.'
      );
    }

    // 5. Drive Collection POST (/drive/v3/files or /upload/drive/v3/files — 새 파일/폴더/업로드)
    if (method === 'POST') {
      const ct = request.headers.get('content-type') || '';
      const meta = bodyBytes ? parseCreateMetadata(ct, bodyBytes) : null;
      if (meta?.name && meta.name.trim() === SNAPSHOT_FILE_NAME) {
        return jsonError(403, '스냅샷 파일은 직접 생성할 수 없습니다.');
      }

      const parentId =
        Array.isArray(meta?.parents) && typeof meta.parents[0] === 'string'
          ? meta.parents[0].trim()
          : '';
      if (!parentId) {
        return jsonError(
          403,
          '보안 정책상 허용된 상위 폴더가 지정된 파일/폴더만 생성할 수 있습니다.'
        );
      }

      const parentScope = await classifyDriveResourceScope(
        parentId,
        snapshotFileId
      );
      const authz = authorizeScopeAccess({
        scope: parentScope,
        method: 'POST',
        isPermissionsPath: false,
        ctx,
      });
      if (!authz.allowed) {
        recordProxyMetric('drive_create', 'forbidden', startedAt);
        return jsonError(authz.status || 403, authz.error || '생성 권한이 없습니다.');
      }

      const forwardHeaders = buildForwardHeaders(request, targetUrl);
      const upstream = await churchDriveFetch(targetUrl.toString(), {
        method: 'POST',
        headers: forwardHeaders,
        body: bodyBytes ? new Uint8Array(bodyBytes) : undefined,
      });
      recordProxyMetric('drive_create', upstream.ok ? 'ok' : 'upstream_err', startedAt);
      return forwardUpstreamResponse(upstream, false, snapshotFileId);
    }

    return jsonError(405, '허용되지 않은 HTTP 메서드입니다.');
  } catch (err) {
    console.error('[google-proxy] request failed:', err);
    recordProxyMetric(method, 'error', startedAt);
    const msg = err instanceof Error ? err.message : 'unknown';
    if (msg === 'CHURCH_DRIVE_AUTH_REQUIRED' || msg === 'CHURCH_DRIVE_UNCONFIGURED') {
      return jsonError(
        503,
        '등주교회 드라이브 서버 연동이 필요합니다.',
        msg
      );
    }
    return jsonError(502, 'Google Drive/Sheets 서버 프록시 처리 중 오류가 발생했습니다.');
  }
}

function buildForwardHeaders(request: Request, targetUrl?: URL): Headers {
  const out = new Headers();
  const passthrough = [
    'content-type',
    'x-upload-content-type',
    'x-upload-content-length',
    'accept',
  ];
  for (const key of passthrough) {
    const val = request.headers.get(key);
    if (val) out.set(key, val);
  }
  if (targetUrl?.pathname.startsWith('/upload/drive/v3/files')) {
    const origin = request.headers.get('origin');
    if (origin) out.set('origin', origin);
  }
  return out;
}

async function forwardUpstreamResponse(
  upstream: Response,
  stripSnapshotFromList: boolean,
  snapshotFileId: string
): Promise<Response> {
  const headers = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'no-store, private');

  const location = upstream.headers.get('location');
  if (location) {
    headers.set('Location', location);
    headers.set('X-Proxy-Location', location);
    headers.set('Access-Control-Expose-Headers', 'Location, X-Proxy-Location');
  }

  if (
    stripSnapshotFromList &&
    upstream.ok &&
    (contentType || '').toLowerCase().includes('application/json')
  ) {
    const json = (await upstream.json().catch(() => null)) as {
      files?: Array<{ id?: string; name?: string }>;
      [k: string]: unknown;
    } | null;
    if (json && Array.isArray(json.files)) {
      const filtered = json.files.filter(
        (f) => f?.id !== snapshotFileId && f?.name !== SNAPSHOT_FILE_NAME
      );
      return new Response(JSON.stringify({ ...json, files: filtered }), {
        status: upstream.status,
        headers,
      });
    }
  }

  const bytes = await upstream.arrayBuffer();
  return new Response(bytes, {
    status: upstream.status,
    headers,
  });
}

export async function GET(request: Request): Promise<Response> {
  return handleProxyRequest(request);
}
export async function POST(request: Request): Promise<Response> {
  return handleProxyRequest(request);
}
export async function PUT(request: Request): Promise<Response> {
  return handleProxyRequest(request);
}
export async function PATCH(request: Request): Promise<Response> {
  return handleProxyRequest(request);
}
export async function DELETE(request: Request): Promise<Response> {
  return handleProxyRequest(request);
}
