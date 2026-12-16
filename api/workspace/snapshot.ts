import { metric } from '@vercel/functions';
import { isValidSameOriginMutation } from '../_lib/callerAuth.js';
import {
  applyWriteGuardsToSnapshot,
  findAuthoritativeSnapshotFileRef,
  mergeSnapshotsThreeWayServer,
  redactSnapshotForContext,
  resolveCallerWorkspaceContext,
  saveAuthoritativeSnapshot,
  ServerAppSnapshot,
} from '../_lib/workspaceAuthz.js';

const MAX_SNAPSHOT_BODY_BYTES = 3_500_000;

function jsonResponse(
  status: number,
  body: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
    },
  });
}

function recordSnapshotMetric(
  action: string,
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('workspace_snapshot.op', 1, { action, outcome });
    metric('workspace_snapshot.duration_ms', durationMs, { action, outcome });
  } catch {
    // ignore outside Vercel
  }
}

function mapServerAuthError(err: unknown): { status: number; message: string; code?: string } {
  const msg = err instanceof Error ? err.message : 'unknown';
  if (msg === 'CHURCH_DRIVE_AUTH_REQUIRED' || msg === 'CHURCH_DRIVE_UNCONFIGURED') {
    return {
      status: 503,
      code: msg,
      message:
        '등주교회 드라이브 서버 연동이 필요합니다. 관리자(등주교회 계정)로 서버 연동을 완료해 주세요.',
    };
  }
  if (msg.startsWith('CHURCH_DRIVE_UPSTREAM_ERROR')) {
    return {
      status: 502,
      code: 'UPSTREAM_ERROR',
      message: 'Google Drive 서버 응답이 일시적으로 지연되고 있습니다.',
    };
  }
  return {
    status: 500,
    message: '워크스페이스 데이터를 처리하는 중 서버 오류가 발생했습니다.',
  };
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const url = new URL(request.url);
  const metaOnly = url.searchParams.get('metaOnly') === '1';
  const fresh = url.searchParams.get('fresh') === '1';
  const action = metaOnly ? 'get_meta' : 'get_snapshot';

  try {
    const ctx = await resolveCallerWorkspaceContext(request, {
      bypassSnapshotCache: fresh && !metaOnly,
    });
    if (!ctx) {
      recordSnapshotMetric(action, 'unauthorized', startedAt);
      return jsonResponse(401, { error: '로그인이 필요합니다.' });
    }
    if (!ctx.isApprovedMember) {
      recordSnapshotMetric(action, 'forbidden', startedAt);
      return jsonResponse(403, {
        error: '워크스페이스 접근 권한이 승인되지 않았습니다.',
        pendingAccess: true,
      });
    }

    if (metaOnly) {
      const ref = await findAuthoritativeSnapshotFileRef();
      recordSnapshotMetric(action, 'ok', startedAt);
      return jsonResponse(200, {
        fileId: ref?.fileId || ctx.authSnap.fileId,
        modifiedTime: ref?.modifiedTime || ctx.authSnap.modifiedTime || null,
        rootFolderId: ref?.rootFolderId || ctx.authSnap.rootFolderId,
      });
    }

    const redacted = redactSnapshotForContext(ctx.authSnap.snapshot, ctx);
    recordSnapshotMetric(action, 'ok', startedAt);
    return jsonResponse(200, {
      snapshot: redacted,
      fileId: ctx.authSnap.fileId,
      modifiedTime: ctx.authSnap.modifiedTime || null,
      rootFolderId: ctx.authSnap.rootFolderId,
      rootFolderUrl: `https://drive.google.com/drive/folders/${encodeURIComponent(
        ctx.authSnap.rootFolderId
      )}`,
    });
  } catch (err) {
    console.error(`[workspace/snapshot] ${action} failed:`, err);
    recordSnapshotMetric(action, 'error', startedAt);
    const mapped = mapServerAuthError(err);
    return jsonResponse(mapped.status, {
      error: mapped.message,
      ...(mapped.code ? { code: mapped.code } : {}),
    });
  }
}

export async function PUT(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const action = 'put_snapshot';

  try {
    if (!isValidSameOriginMutation(request)) {
      recordSnapshotMetric(action, 'csrf_rejected', startedAt);
      return jsonResponse(403, { error: '허용되지 않은 출처의 요청입니다.' });
    }

    const ctx = await resolveCallerWorkspaceContext(request, {
      bypassSnapshotCache: true,
    });
    if (!ctx) {
      recordSnapshotMetric(action, 'unauthorized', startedAt);
      return jsonResponse(401, { error: '로그인이 필요합니다.' });
    }
    if (!ctx.isApprovedMember) {
      recordSnapshotMetric(action, 'forbidden', startedAt);
      return jsonResponse(403, {
        error: '워크스페이스 수정 권한이 없습니다.',
      });
    }

    const rawText = await request.text();
    if (!rawText || rawText.length > MAX_SNAPSHOT_BODY_BYTES) {
      recordSnapshotMetric(action, 'bad_request', startedAt);
      return jsonResponse(400, {
        error: '유효한 워크스페이스 저장 데이터가 필요합니다.',
      });
    }

    let body: {
      snapshot?: ServerAppSnapshot;
      baseSnapshot?: ServerAppSnapshot | null;
    };
    try {
      body = JSON.parse(rawText);
    } catch {
      return jsonResponse(400, { error: '잘못된 JSON 형식입니다.' });
    }

    const incoming = body?.snapshot;
    if (
      !incoming ||
      typeof incoming !== 'object' ||
      !incoming.workspace ||
      !Array.isArray(incoming.terms) ||
      incoming.terms.length === 0 ||
      !Array.isArray(incoming.members)
    ) {
      recordSnapshotMetric(action, 'zero_wipe_blocked', startedAt);
      return jsonResponse(400, {
        error:
          '핵심 회기·멤버 정보가 비어 있어 데이터 유실 방지를 위해 저장이 차단되었습니다.',
      });
    }

    const remoteSnapshot = ctx.authSnap.snapshot;
    // 1. 서버 쓰기 권한 가드 적용 (권한 외 필드 및 redact된 원본 데이터 100% 보호)
    const guardedLocal = applyWriteGuardsToSnapshot(
      incoming,
      remoteSnapshot,
      ctx
    );

    // baseSnapshot에도 동일한 가드를 적용해 redact 차이가 가짜 로컬 변경으로 오판되지 않도록 정규화
    const guardedBase = body.baseSnapshot
      ? applyWriteGuardsToSnapshot(body.baseSnapshot, remoteSnapshot, ctx)
      : remoteSnapshot;

    // 2. 서버 측 3-Way 병합 (동시 편집 유실 방지)
    const { merged, mergedRemoteChanges, conflictedEntities } =
      mergeSnapshotsThreeWayServer(guardedBase, guardedLocal, remoteSnapshot);

    // 3. Zero-Wipe 최종 안전 확인 (기존 회기·멤버 전량 삭제 차단)
    if (
      (remoteSnapshot.terms?.length || 0) > 0 &&
      (merged.terms?.length || 0) === 0
    ) {
      recordSnapshotMetric(action, 'zero_wipe_blocked', startedAt);
      return jsonResponse(409, {
        error: '회기 데이터 유실이 감지되어 저장을 중단했습니다.',
      });
    }

    const saved = await saveAuthoritativeSnapshot(merged, ctx.authSnap.fileId);
    const redactedResponse = redactSnapshotForContext(merged, ctx);

    recordSnapshotMetric(action, 'ok', startedAt);
    return jsonResponse(200, {
      snapshot: redactedResponse,
      fileId: saved.fileId,
      modifiedTime: saved.modifiedTime || null,
      mergedRemoteChanges,
      conflictedEntities,
    });
  } catch (err) {
    console.error(`[workspace/snapshot] ${action} failed:`, err);
    recordSnapshotMetric(action, 'error', startedAt);
    const mapped = mapServerAuthError(err);
    return jsonResponse(mapped.status, {
      error: mapped.message,
      ...(mapped.code ? { code: mapped.code } : {}),
    });
  }
}
