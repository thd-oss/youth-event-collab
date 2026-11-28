// Supabase Edge Function: drive-hub
// Central Google Drive Hub Proxy for a single shared @gmail.com ministry account.
// Uses OAuth2 Refresh Token with non-sensitive `drive.file` scope (no Google paid verification required)
// and Google Drive Direct-to-Drive Resumable Upload so large videos never consume Edge Function RAM.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function getGoogleAccessToken(): Promise<string> {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET');
  const refreshToken = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN');

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Google Drive 허브 시크릿(GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET / GOOGLE_DRIVE_REFRESH_TOKEN)이 설정되지 않았습니다.'
    );
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(
      `공용 Google 계정 토큰 갱신 실패: ${data.error_description || data.error || resp.status}`
    );
  }
  return data.access_token as string;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<{ id: string; webViewLink: string }> {
  const safeName = folderName.trim() || '기타';
  const parentClause = parentId
    ? ` and '${escapeDriveQuery(parentId)}' in parents`
    : ` and 'root' in parents`;
  const q = `mimeType='${FOLDER_MIME}' and name='${escapeDriveQuery(safeName)}' and trashed=false${parentClause}`;

  const searchUrl = `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)&pageSize=1`;
  const searchResp = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const searchJson = await searchResp.json();
  if (searchResp.ok && Array.isArray(searchJson.files) && searchJson.files.length > 0) {
    const existing = searchJson.files[0];
    return {
      id: existing.id,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createResp = await fetch(`${DRIVE_API_BASE}/files?fields=id,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const created = await createResp.json();
  if (!createResp.ok || !created.id) {
    throw new Error(`Drive 폴더 생성 실패(${safeName}): ${created.error?.message || createResp.status}`);
  }
  return {
    id: created.id,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

async function ensureEventFolderHierarchy(
  accessToken: string,
  rootFolderName: string,
  termName: string,
  eventTitle: string
): Promise<{
  rootFolder: { id: string; webViewLink: string };
  eventFolder: { id: string; webViewLink: string };
}> {
  const configuredRootId = Deno.env.get('GOOGLE_DRIVE_ROOT_FOLDER_ID')?.trim();
  const rootFolder = configuredRootId
    ? {
        id: configuredRootId,
        webViewLink: `https://drive.google.com/drive/folders/${configuredRootId}`,
      }
    : await findOrCreateFolder(
        accessToken,
        rootFolderName || '등주교회 청년부 행사 허브'
      );

  const termFolder = await findOrCreateFolder(
    accessToken,
    termName || '공통 회기',
    rootFolder.id
  );
  const eventFolder = await findOrCreateFolder(
    accessToken,
    eventTitle || '공통 자료',
    termFolder.id
  );

  return { rootFolder, eventFolder };
}

async function applyAnyonePermission(
  accessToken: string,
  driveFileId: string,
  sharePublic: boolean
): Promise<boolean> {
  if (sharePublic) {
    const resp = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}/permissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
        }),
      }
    );
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(`외부 링크 공유 설정 실패: ${err.error?.message || resp.status}`);
    }
    return true;
  }

  // Disable public sharing by removing any 'anyone' permission
  const listResp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}/permissions?fields=permissions(id,type)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const listJson = await listResp.json();
  const anyonePerms = (listJson.permissions || []).filter((p: any) => p.type === 'anyone');
  for (const perm of anyonePerms) {
    await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}/permissions/${encodeURIComponent(perm.id)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
  }
  return false;
}

async function fetchFileLinks(accessToken: string, driveFileId: string) {
  const resp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,size,webViewLink,webContentLink`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(`Drive 파일 메타 조회 실패: ${data.error?.message || resp.status}`);
  }
  return {
    id: data.id,
    name: data.name,
    mimeType: data.mimeType,
    size: data.size,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${driveFileId}/view`,
    downloadLink:
      data.webContentLink || `https://drive.google.com/uc?export=download&id=${driveFileId}`,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    // 1. Verify authenticated workspace member
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ ok: false, error: '인증 토큰이 필요합니다.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authErr } = await userClient.auth.getUser();
    if (authErr || !authData.user) {
      return jsonResponse({ ok: false, error: '유효한 로그인 세션이 아닙니다.' }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRole);
    const { data: member } = await adminClient
      .from('members')
      .select('id, workspace_id')
      .eq('auth_user_id', authData.user.id)
      .maybeSingle();

    if (!member) {
      return jsonResponse({ ok: false, error: '청년부 워크스페이스 멤버만 접근할 수 있습니다.' }, 403);
    }

    const body = await req.json();
    const accessToken = await getGoogleAccessToken();

    // Action 1: Initialize Direct-to-Drive Resumable Upload Session (CORS-safe)
    if (body.action === 'init_upload') {
      const { rootFolder, eventFolder } = await ensureEventFolderHierarchy(
        accessToken,
        body.rootFolderName,
        body.termName,
        body.eventTitle
      );

      const clientOrigin = req.headers.get('origin') || '';
      const initHeaders: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': body.mimeType || 'application/octet-stream',
      };
      if (Number.isFinite(body.sizeBytes)) {
        initHeaders['X-Upload-Content-Length'] = String(body.sizeBytes);
      }
      // Critical for direct browser PUT: Google mirrors CORS allow-origin from this Origin header
      if (clientOrigin) {
        initHeaders['Origin'] = clientOrigin;
      }

      const initResp = await fetch(
        `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`,
        {
          method: 'POST',
          headers: initHeaders,
          body: JSON.stringify({
            name: body.fileName || 'unnamed',
            parents: [eventFolder.id],
          }),
        }
      );

      const uploadUrl = initResp.headers.get('location');
      if (!initResp.ok || !uploadUrl) {
        const errText = await initResp.text();
        return jsonResponse(
          { ok: false, error: `Resumable 세션 발급 실패: ${errText || initResp.status}` },
          500
        );
      }

      return jsonResponse({
        ok: true,
        uploadUrl,
        rootFolderUrl: rootFolder.webViewLink,
        eventFolderUrl: eventFolder.webViewLink,
      });
    }

    // Action 2: Finalize upload & configure public link sharing
    if (body.action === 'finalize_upload') {
      const isPublicShared = await applyAnyonePermission(
        accessToken,
        body.driveFileId,
        Boolean(body.sharePublic)
      );
      const links = await fetchFileLinks(accessToken, body.driveFileId);
      return jsonResponse({
        ok: true,
        ...links,
        isPublicShared,
      });
    }

    // Action 3: Toggle anyoneWithLink sharing
    if (body.action === 'set_sharing') {
      const isPublicShared = await applyAnyonePermission(
        accessToken,
        body.driveFileId,
        Boolean(body.sharePublic)
      );
      const links = await fetchFileLinks(accessToken, body.driveFileId);
      return jsonResponse({
        ok: true,
        ...links,
        isPublicShared,
      });
    }

    // Action 4: Move file to trash in Google Drive
    if (body.action === 'delete_file') {
      const resp = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(body.driveFileId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ trashed: true }),
        }
      );
      if (!resp.ok && resp.status !== 404) {
        const err = await resp.json().catch(() => ({}));
        return jsonResponse(
          { ok: false, error: err.error?.message || `삭제 실패 (${resp.status})` },
          500
        );
      }
      return jsonResponse({ ok: true });
    }

    // Action 5: Query 15GB account storage quota + root folder link
    if (body.action === 'get_quota') {
      const aboutResp = await fetch(
        `${DRIVE_API_BASE}/about?fields=storageQuota,user(emailAddress)`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const about = await aboutResp.json();
      const configuredRootId = Deno.env.get('GOOGLE_DRIVE_ROOT_FOLDER_ID')?.trim();
      const rootFolder = configuredRootId
        ? {
            id: configuredRootId,
            webViewLink: `https://drive.google.com/drive/folders/${configuredRootId}`,
          }
        : await findOrCreateFolder(
            accessToken,
            body.rootFolderName || '등주교회 청년부 행사 허브'
          );

      return jsonResponse({
        ok: true,
        usedBytes: Number(about?.storageQuota?.usage || 0),
        limitBytes: Number(about?.storageQuota?.limit || 15 * 1024 * 1024 * 1024),
        connectedEmail: about?.user?.emailAddress || '',
        rootFolderUrl: rootFolder.webViewLink,
      });
    }

    // Action 6: Authenticated proxy download for private (non-public) files
    if (body.action === 'proxy_download') {
      const dlResp = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(body.driveFileId)}?alt=media`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!dlResp.ok) {
        return jsonResponse({ ok: false, error: `파일 스트림 실패 (${dlResp.status})` }, 500);
      }
      return new Response(dlResp.body, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': dlResp.headers.get('content-type') || 'application/octet-stream',
        },
      });
    }

    return jsonResponse({ ok: false, error: '지원하지 않는 action입니다.' }, 400);
  } catch (err: any) {
    return jsonResponse({ ok: false, error: err?.message || 'Internal error' }, 500);
  }
});
