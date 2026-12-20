import { BlobNotFoundError, del, get, put } from '@vercel/blob';
import { isChurchDriveMasterConfigured } from './_lib/churchDriveAuth.js';
import { resolveCallerWorkspaceContext } from './_lib/workspaceAuthz.js';

const LIVE_SESSION_PREFIX = 'meeting-live/';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{3,80}$/;
const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,}$/;
const EDITOR_TTL_MS = 90_000;
const MAX_PAYLOAD_BYTES = 512_000;

interface ActiveEditorEntry {
  memberId: string;
  name: string;
  lastSeenAt: number;
}

interface RoleChecklistLike {
  id: string;
  text: string;
  done: boolean;
  updatedAt: string;
  updatedByMemberId?: string;
  convertedTaskId?: string;
}

interface RoleNoteLike {
  id: string;
  roleKey: string;
  roleLabel: string;
  assigneeMemberIds: string[];
  memo: string;
  memoUpdatedAt: string;
  memoAuthorMemberId?: string;
  checklist: RoleChecklistLike[];
  updatedAt: string;
}

interface StoredLiveSession {
  workspaceId: string;
  noteId: string;
  note: Record<string, unknown>;
  updatedAt: string;
  activeEditors: ActiveEditorEntry[];
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonRes(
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

function extractBearerToken(request: Request): string | null {
  const raw = request.headers.get('authorization') || '';
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function verifyGoogleToken(
  accessToken: string
): Promise<{ email: string; name: string } | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: unknown; name?: unknown };
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!email || !email.includes('@')) return null;
    const name =
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim().slice(0, 60)
        : email.split('@')[0];
    return { email, name };
  } catch {
    return null;
  }
}

/**
 * Zero-Trust: 호출자의 접근 권한을 검증한다.
 * - Church Drive BFF 활성 시: 스냅샷 승인 멤버 목록으로 검증 (루트 폴더 비공유 호환)
 * - 비활성 시: 호출자의 Google Access Token으로 Drive 폴더 접근 권한 직접 검증
 */
async function verifyWorkspaceFolderAccess(
  request: Request,
  accessToken: string,
  folderId: string,
  requireEdit: boolean
): Promise<boolean> {
  const churchProxyReady = await isChurchDriveMasterConfigured().catch(
    () => false
  );
  if (churchProxyReady) {
    const ctx = await resolveCallerWorkspaceContext(request);
    return Boolean(ctx?.isApprovedMember);
  }

  if (!DRIVE_FOLDER_ID_PATTERN.test(folderId)) return false;
  try {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}` +
      '?fields=id,mimeType,trashed,capabilities(canEdit)' +
      '&supportsAllDrives=true&includeItemsFromAllDrives=true';
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {
      id?: string;
      mimeType?: string;
      trashed?: boolean;
      capabilities?: { canEdit?: boolean };
    };
    if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
      return false;
    }
    if (requireEdit && !data.capabilities?.canEdit) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseMs(iso?: unknown): number {
  return typeof iso === 'string' ? Date.parse(iso) : NaN;
}

function isNewer(a?: unknown, b?: unknown): boolean {
  const ta = parseMs(a);
  const tb = parseMs(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) return tb > ta;
  return Number.isFinite(tb) && !Number.isFinite(ta);
}

function mergeRoleNotesServer(
  prevRaw: unknown,
  nextRaw: unknown
): RoleNoteLike[] | undefined {
  const prev = Array.isArray(prevRaw) ? (prevRaw as RoleNoteLike[]) : [];
  const next = Array.isArray(nextRaw) ? (nextRaw as RoleNoteLike[]) : [];
  if (prev.length === 0 && next.length === 0) return undefined;

  const prevMap = new Map(prev.map((r) => [r.roleKey, r]));
  const nextMap = new Map(next.map((r) => [r.roleKey, r]));
  const orderedKeys = Array.from(
    new Set([...next.map((r) => r.roleKey), ...prev.map((r) => r.roleKey)])
  );

  return orderedKeys
    .map((key) => {
      const p = prevMap.get(key);
      const n = nextMap.get(key);
      if (!p) return n!;
      if (!n) return p;

      const checklistMap = new Map<string, RoleChecklistLike>();
      for (const item of p.checklist || []) {
        checklistMap.set(item.id, item);
      }
      for (const item of n.checklist || []) {
        const existing = checklistMap.get(item.id);
        if (!existing || isNewer(existing.updatedAt, item.updatedAt)) {
          checklistMap.set(item.id, {
            ...item,
            convertedTaskId: item.convertedTaskId || existing?.convertedTaskId,
          });
        }
      }

      const pickNextMemo = !isNewer(n.memoUpdatedAt, p.memoUpdatedAt);
      return {
        ...n,
        memo: pickNextMemo ? n.memo : p.memo,
        memoUpdatedAt: pickNextMemo ? n.memoUpdatedAt : p.memoUpdatedAt,
        memoAuthorMemberId: pickNextMemo
          ? n.memoAuthorMemberId
          : p.memoAuthorMemberId,
        assigneeMemberIds: Array.from(
          new Set([...(p.assigneeMemberIds || []), ...(n.assigneeMemberIds || [])])
        ),
        checklist: Array.from(checklistMap.values()),
        updatedAt: isNewer(p.updatedAt, n.updatedAt) ? n.updatedAt : p.updatedAt,
      };
    })
    .filter(Boolean);
}

function mergeServerLiveNote(
  existing: Record<string, unknown> | null,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  if (!existing) return incoming;
  const mergedRoleNotes = mergeRoleNotesServer(
    existing.roleNotes,
    incoming.roleNotes
  );
  const existingAttendees = Array.isArray(existing.attendeeMemberIds)
    ? (existing.attendeeMemberIds as string[])
    : [];
  const incomingAttendees = Array.isArray(incoming.attendeeMemberIds)
    ? (incoming.attendeeMemberIds as string[])
    : [];
  return {
    ...existing,
    ...incoming,
    attendeeMemberIds: Array.from(
      new Set([...existingAttendees, ...incomingAttendees])
    ),
    ...(mergedRoleNotes ? { roleNotes: mergedRoleNotes } : {}),
    updatedAt: new Date().toISOString(),
  };
}

function pruneEditors(
  editors: ActiveEditorEntry[],
  now: number
): ActiveEditorEntry[] {
  return editors.filter((e) => now - e.lastSeenAt <= EDITOR_TTL_MS);
}

const LIVE_SESSION_CACHE_TTL_MS = 10_000;
const MAX_LIVE_CACHE_ENTRIES = 200;
const BLOB_MUTABLE_MAX_AGE_SECONDS = 60;
const liveSessionCache = new Map<
  string,
  { session: StoredLiveSession | null; fetchedAt: number }
>();

function setLiveSessionCache(
  pathname: string,
  session: StoredLiveSession | null
): void {
  if (
    !liveSessionCache.has(pathname) &&
    liveSessionCache.size >= MAX_LIVE_CACHE_ENTRIES
  ) {
    liveSessionCache.clear();
  }
  liveSessionCache.set(pathname, { session, fetchedAt: Date.now() });
}

async function readSessionBlob(
  pathname: string,
  options?: { bypassCache?: boolean }
): Promise<StoredLiveSession | null> {
  const bypassCache = options?.bypassCache === true;
  if (!bypassCache) {
    const cached = liveSessionCache.get(pathname);
    if (cached && Date.now() - cached.fetchedAt < LIVE_SESSION_CACHE_TTL_MS) {
      return cached.session;
    }
  }
  try {
    const res = await get(pathname, {
      access: 'private',
      useCache: !bypassCache,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      setLiveSessionCache(pathname, null);
      return null;
    }
    const session = (await new Response(res.stream).json()) as StoredLiveSession;
    setLiveSessionCache(pathname, session);
    return session;
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      setLiveSessionCache(pathname, null);
      return null;
    }
    throw err;
  }
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    return jsonRes(request, 401, { ok: false, message: '인증이 필요합니다.' });
  }
  const user = await verifyGoogleToken(token);
  if (!user) {
    return jsonRes(request, 401, {
      ok: false,
      message: 'Google 인증 토큰이 유효하지 않습니다.',
    });
  }

  const url = new URL(request.url);
  const workspaceId = (url.searchParams.get('workspaceId') || '').trim();
  const noteId = (url.searchParams.get('noteId') || '').trim();
  const folderId = (url.searchParams.get('folderId') || '').trim();
  const since = (url.searchParams.get('since') || '').trim();

  if (!SAFE_ID_PATTERN.test(workspaceId) || !SAFE_ID_PATTERN.test(noteId)) {
    return jsonRes(request, 400, {
      ok: false,
      message: '유효하지 않은 회의록 식별자입니다.',
    });
  }
  const hasFolderAccess = await verifyWorkspaceFolderAccess(
    request,
    token,
    folderId,
    false
  );
  if (!hasFolderAccess) {
    return jsonRes(request, 403, {
      ok: false,
      message: '워크스페이스 공용 폴더 접근 권한이 없습니다.',
    });
  }

  const pathname = `${LIVE_SESSION_PREFIX}${workspaceId}/${noteId}.json`;
  try {
    const session = await readSessionBlob(pathname);
    if (!session) {
      return jsonRes(request, 200, {
        ok: true,
        changed: false,
        activeEditors: [],
      });
    }
    const activeEditors = pruneEditors(session.activeEditors || [], Date.now());
    if (since && session.updatedAt === since) {
      return jsonRes(request, 200, {
        ok: true,
        changed: false,
        updatedAt: session.updatedAt,
        activeEditors,
      });
    }
    return jsonRes(request, 200, {
      ok: true,
      changed: true,
      note: session.note,
      updatedAt: session.updatedAt,
      activeEditors,
    });
  } catch (err) {
    console.error('[meeting-live] GET failed:', err);
    return jsonRes(request, 500, {
      ok: false,
      message: '실시간 회의 상태를 불러오지 못했습니다.',
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    return jsonRes(request, 401, { ok: false, message: '인증이 필요합니다.' });
  }
  const user = await verifyGoogleToken(token);
  if (!user) {
    return jsonRes(request, 401, {
      ok: false,
      message: 'Google 인증 토큰이 유효하지 않습니다.',
    });
  }

  const rawText = await request.text();
  if (rawText.length > MAX_PAYLOAD_BYTES) {
    return jsonRes(request, 413, {
      ok: false,
      message: '회의록 패치 크기가 허용 한도를 초과했습니다.',
    });
  }

  let body: {
    workspaceId?: unknown;
    noteId?: unknown;
    folderId?: unknown;
    note?: unknown;
    editorMemberId?: unknown;
    editorName?: unknown;
  };
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonRes(request, 400, { ok: false, message: '잘못된 JSON 형식입니다.' });
  }

  const workspaceId =
    typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
  const noteId = typeof body.noteId === 'string' ? body.noteId.trim() : '';
  const folderId =
    typeof body.folderId === 'string' ? body.folderId.trim() : '';
  if (
    !SAFE_ID_PATTERN.test(workspaceId) ||
    !SAFE_ID_PATTERN.test(noteId) ||
    !body.note ||
    typeof body.note !== 'object'
  ) {
    return jsonRes(request, 400, {
      ok: false,
      message: '필수 회의록 데이터가 누락되었습니다.',
    });
  }
  const hasEditAccess = await verifyWorkspaceFolderAccess(
    request,
    token,
    folderId,
    true
  );
  if (!hasEditAccess) {
    return jsonRes(request, 403, {
      ok: false,
      message: '워크스페이스 공용 폴더 편집 권한이 없습니다.',
    });
  }

  const editorMemberId =
    typeof body.editorMemberId === 'string' && body.editorMemberId.trim()
      ? body.editorMemberId.trim().slice(0, 64)
      : user.email;
  const editorName =
    typeof body.editorName === 'string' && body.editorName.trim()
      ? body.editorName.trim().slice(0, 40)
      : user.name;

  const pathname = `${LIVE_SESSION_PREFIX}${workspaceId}/${noteId}.json`;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  try {
    const existing = await readSessionBlob(pathname, { bypassCache: true });
    const mergedNote = mergeServerLiveNote(
      existing?.note || null,
      body.note as Record<string, unknown>
    );
    const nextEditors = pruneEditors(existing?.activeEditors || [], now).filter(
      (e) => e.memberId !== editorMemberId
    );
    nextEditors.push({
      memberId: editorMemberId,
      name: editorName,
      lastSeenAt: now,
    });

    const nextSession: StoredLiveSession = {
      workspaceId,
      noteId,
      note: mergedNote,
      updatedAt: nowIso,
      activeEditors: nextEditors,
    };

    await put(pathname, JSON.stringify(nextSession), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: BLOB_MUTABLE_MAX_AGE_SECONDS,
      contentType: 'application/json; charset=utf-8',
    });
    setLiveSessionCache(pathname, nextSession);

    return jsonRes(request, 200, {
      ok: true,
      note: mergedNote,
      updatedAt: nowIso,
      activeEditors: nextEditors,
    });
  } catch (err) {
    console.error('[meeting-live] POST failed:', err);
    return jsonRes(request, 500, {
      ok: false,
      message: '실시간 회의 상태 저장에 실패했습니다.',
    });
  }
}

/**
 * 회의록 정본 저장(Commit) 완료 시 임시 라이브 세션 Blob을 즉시 정리해 스토리지 잔여물을 0B로 유지한다.
 */
export async function DELETE(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!token) {
    return jsonRes(request, 401, { ok: false, message: '인증이 필요합니다.' });
  }
  const user = await verifyGoogleToken(token);
  if (!user) {
    return jsonRes(request, 401, {
      ok: false,
      message: 'Google 인증 토큰이 유효하지 않습니다.',
    });
  }

  const url = new URL(request.url);
  const workspaceId = (url.searchParams.get('workspaceId') || '').trim();
  const noteId = (url.searchParams.get('noteId') || '').trim();
  const folderId = (url.searchParams.get('folderId') || '').trim();

  if (!SAFE_ID_PATTERN.test(workspaceId) || !SAFE_ID_PATTERN.test(noteId)) {
    return jsonRes(request, 400, {
      ok: false,
      message: '유효하지 않은 회의록 식별자입니다.',
    });
  }
  const hasEditAccess = await verifyWorkspaceFolderAccess(
    request,
    token,
    folderId,
    true
  );
  if (!hasEditAccess) {
    return jsonRes(request, 403, {
      ok: false,
      message: '워크스페이스 공용 폴더 편집 권한이 없습니다.',
    });
  }

  const pathname = `${LIVE_SESSION_PREFIX}${workspaceId}/${noteId}.json`;
  try {
    await del(pathname);
  } catch {
    // 이미 삭제되었거나 존재하지 않는 경우 정상 무시
  } finally {
    liveSessionCache.delete(pathname);
  }
  return jsonRes(request, 200, { ok: true, deleted: true });
}
