import { churchDriveFetch } from '../_lib/churchDriveAuth.js';
import { classifyDriveResourceScope } from '../_lib/driveScopeGuard.js';
import { resolveCallerWorkspaceContext } from '../_lib/workspaceAuthz.js';

const GOOGLE_WORKSPACE_EXPORT_MIME: Record<
  string,
  { exportMime: string; ext: string }
> = {
  'application/vnd.google-apps.document': {
    exportMime: 'application/pdf',
    ext: 'pdf',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMime:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  },
  'application/vnd.google-apps.presentation': {
    exportMime: 'application/pdf',
    ext: 'pdf',
  },
};

function errorResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
    },
  });
}

/**
 * 비공유 폴더(01_월례회_자료, 02_공통_연간자료 등) 파일을
 * 앱 내 로그인 세션(HttpOnly 쿠키 또는 Bearer)으로 안전하게 미리보기·다운로드한다.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const fileId = (url.searchParams.get('fileId') || '').trim();
    const forceDownload = url.searchParams.get('download') === '1';

    if (!fileId) {
      return errorResponse(400, 'fileId 파라미터가 필요합니다.');
    }

    const ctx = await resolveCallerWorkspaceContext(request);
    if (!ctx) {
      return errorResponse(401, '로그인이 필요합니다.');
    }
    if (!ctx.isApprovedMember) {
      return errorResponse(403, '승인된 리더십 계정만 파일을 열람할 수 있습니다.');
    }

    const scope = await classifyDriveResourceScope(fileId, ctx.authSnap.fileId);
    if (scope === 'snapshot_forbidden' || scope === 'outside') {
      return errorResponse(403, '허용되지 않은 파일입니다.');
    }
    if (scope === 'finance_scope' && !ctx.caps.canManageFinance) {
      return errorResponse(403, '재정 자료 열람 권한이 없습니다.');
    }

    const metaRes = await churchDriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?fields=id,name,mimeType,trashed&supportsAllDrives=true&includeItemsFromAllDrives=true`
    );
    if (!metaRes.ok) {
      return errorResponse(metaRes.status, '파일 정보를 불러오지 못했습니다.');
    }
    const meta = (await metaRes.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      trashed?: boolean;
    };
    if (!meta?.id || meta.trashed) {
      return errorResponse(404, '삭제되었거나 찾을 수 없는 파일입니다.');
    }

    const rawMime = meta.mimeType || 'application/octet-stream';
    const exportCfg = GOOGLE_WORKSPACE_EXPORT_MIME[rawMime];

    const mediaUrl = exportCfg
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}/export?mimeType=${encodeURIComponent(exportCfg.exportMime)}`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&supportsAllDrives=true`;

    const mediaRes = await churchDriveFetch(mediaUrl);
    if (!mediaRes.ok) {
      return errorResponse(
        mediaRes.status,
        '파일 본문을 불러오지 못했습니다.'
      );
    }

    const baseName = (meta.name || 'file').replace(/[\r\n"]/g, '_');
    const finalName =
      exportCfg && !baseName.toLowerCase().endsWith(`.${exportCfg.ext}`)
        ? `${baseName}.${exportCfg.ext}`
        : baseName;
    const responseMime = exportCfg
      ? exportCfg.exportMime
      : mediaRes.headers.get('content-type') || rawMime;

    const headers = new Headers({
      'Content-Type': responseMime,
      'Cache-Control': 'private, max-age=60',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${
        forceDownload ? 'attachment' : 'inline'
      }; filename*=UTF-8''${encodeURIComponent(finalName)}`,
    });

    return new Response(mediaRes.body, {
      status: 200,
      headers,
    });
  } catch (err) {
    console.error('[workspace/file] failed:', err);
    return errorResponse(500, '파일을 불러오는 중 서버 오류가 발생했습니다.');
  }
}
