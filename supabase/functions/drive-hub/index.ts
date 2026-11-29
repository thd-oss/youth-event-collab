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

const DRIVE_SECTION_FOLDERS = {
  monthlyMeetings: '01_월례회_자료',
  sharedAnnualDocs: '02_공통_연간자료',
  eventTfs: '03_행사별_TF',
} as const;

async function ensureEventFolderHierarchy(
  accessToken: string,
  rootFolderName: string,
  termName: string,
  eventTitle: string,
  section: 'event_tf' | 'monthly_meeting' | 'shared_docs' = 'event_tf'
): Promise<{
  rootFolder: { id: string; webViewLink: string };
  termFolder: { id: string; webViewLink: string };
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

  if (section === 'monthly_meeting') {
    const monthlyRoot = await findOrCreateFolder(
      accessToken,
      DRIVE_SECTION_FOLDERS.monthlyMeetings,
      termFolder.id
    );
    const eventFolder = await findOrCreateFolder(
      accessToken,
      eventTitle || '월례회',
      monthlyRoot.id
    );
    return { rootFolder, termFolder, eventFolder };
  }

  if (section === 'shared_docs') {
    const eventFolder = await findOrCreateFolder(
      accessToken,
      DRIVE_SECTION_FOLDERS.sharedAnnualDocs,
      termFolder.id
    );
    return { rootFolder, termFolder, eventFolder };
  }

  const tfRoot = await findOrCreateFolder(
    accessToken,
    DRIVE_SECTION_FOLDERS.eventTfs,
    termFolder.id
  );
  const eventFolder = await findOrCreateFolder(
    accessToken,
    eventTitle || '공통 자료',
    tfRoot.id
  );

  return { rootFolder, termFolder, eventFolder };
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

/**
 * 워크스페이스 스냅샷을 기반으로 호출자가 해당 행사 폴더 권한 관리 자격을 갖는지 검증한다.
 * (회기 구조 관리자, 전 행사 관리자, 또는 해당 행사 TF 업무 관리 권한 보유자)
 */
async function canMemberManageEventDrive(
  adminClient: ReturnType<typeof createClient>,
  workspaceId: string,
  memberId: string,
  eventId?: string
): Promise<boolean> {
  const { data } = await adminClient
    .from('workspace_snapshots')
    .select('snapshot')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  const snap = data?.snapshot;
  if (!snap || typeof snap !== 'object') return false;

  const events = Array.isArray(snap.events) ? snap.events : [];
  const targetEvent = eventId
    ? events.find((e: any) => e?.id === eventId)
    : undefined;
  const activeTerm =
    (targetEvent && Array.isArray(snap.terms)
      ? snap.terms.find((t: any) => t?.id === targetEvent.termId)
      : undefined) ||
    (Array.isArray(snap.terms)
      ? snap.terms.find((t: any) => t?.isActive) || snap.terms[0]
      : undefined);

  const termId = activeTerm?.id;
  const memberRoleIds = new Set(
    (Array.isArray(snap.memberStandingRoles) ? snap.memberStandingRoles : [])
      .filter(
        (msr: any) =>
          msr?.memberId === memberId && (!termId || msr?.termId === termId)
      )
      .map((msr: any) => msr.standingRoleId)
  );

  const hasStandingManager = (
    Array.isArray(snap.standingRoles) ? snap.standingRoles : []
  ).some(
    (r: any) =>
      memberRoleIds.has(r?.id) &&
      (Boolean(r?.capabilities?.canManageTerm) ||
        Boolean(r?.capabilities?.canManageAllEvents))
  );
  if (hasStandingManager) return true;

  if (eventId) {
    const tfAssignments = Array.isArray(snap.tfAssignments)
      ? snap.tfAssignments
      : [];
    const tfRoles = Array.isArray(snap.tfRoles) ? snap.tfRoles : [];
    const assignment = tfAssignments.find(
      (a: any) => a?.eventId === eventId && a?.memberId === memberId
    );
    if (assignment) {
      const role = tfRoles.find((r: any) => r?.id === assignment.tfRoleId);
      if (role?.capabilities?.canManageEventTasks) return true;
    }
  }

  return false;
}

/**
 * Google Drive API v3 Permissions를 이용해 특정 행사 폴더의 이메일별 접근 권한을 동기화한다.
 * - role === 'none': 기존 이메일 권한 회수 (DELETE)
 * - role === 'reader' | 'writer': 기존 권한 갱신 (PATCH) 또는 신규 부여 (POST)
 */
async function syncUserEmailFolderPermission(
  accessToken: string,
  folderId: string,
  memberEmail: string,
  role: 'none' | 'reader' | 'writer',
  existingPermissionId?: string
): Promise<string | null> {
  const normalizedEmail = memberEmail.trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('권한을 설정할 멤버의 Google 이메일 주소가 필요합니다.');
  }

  const listResp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(
      folderId
    )}/permissions?fields=permissions(id,type,role,emailAddress)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const listJson = await listResp.json().catch(() => ({}));
  const permissions = Array.isArray(listJson.permissions) ? listJson.permissions : [];

  const matched = permissions.find(
    (p: any) =>
      (existingPermissionId && p?.id === existingPermissionId) ||
      (p?.type === 'user' &&
        typeof p?.emailAddress === 'string' &&
        p.emailAddress.toLowerCase() === normalizedEmail)
  );

  if (role === 'none') {
    if (matched?.id) {
      const delResp = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(
          folderId
        )}/permissions/${encodeURIComponent(matched.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!delResp.ok && delResp.status !== 404) {
        const err = await delResp.json().catch(() => ({}));
        throw new Error(`폴더 권한 회수 실패: ${err.error?.message || delResp.status}`);
      }
    }
    return null;
  }

  if (matched?.id) {
    if (matched.role === role) {
      return matched.id as string;
    }
    const patchResp = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(
        folderId
      )}/permissions/${encodeURIComponent(matched.id)}?fields=id,role`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role }),
      }
    );
    const patched = await patchResp.json().catch(() => ({}));
    if (!patchResp.ok) {
      throw new Error(`폴더 권한 변경 실패: ${patched.error?.message || patchResp.status}`);
    }
    return (patched.id || matched.id) as string;
  }

  const createResp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(
      folderId
    )}/permissions?sendNotificationEmail=false&fields=id,role`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'user',
        role,
        emailAddress: normalizedEmail,
      }),
    }
  );
  const created = await createResp.json().catch(() => ({}));
  if (!createResp.ok || !created.id) {
    throw new Error(`폴더 권한 부여 실패: ${created.error?.message || createResp.status}`);
  }
  return created.id as string;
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
      const folderSection =
        body.folderSection === 'monthly_meeting' ||
        body.folderSection === 'shared_docs'
          ? body.folderSection
          : 'event_tf';
      const { rootFolder, eventFolder } = await ensureEventFolderHierarchy(
        accessToken,
        body.rootFolderName,
        body.termName,
        body.eventTitle,
        folderSection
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

      const targetParentId =
        typeof body.parentDriveFolderId === 'string' && body.parentDriveFolderId.trim()
          ? body.parentDriveFolderId.trim()
          : eventFolder.id;

      const initResp = await fetch(
        `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`,
        {
          method: 'POST',
          headers: initHeaders,
          body: JSON.stringify({
            name: body.fileName || 'unnamed',
            parents: [targetParentId],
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
        eventFolderId: eventFolder.id,
        rootFolderUrl: rootFolder.webViewLink,
        eventFolderUrl: eventFolder.webViewLink,
      });
    }

    // Action 1B: Create subfolder inside event folder (or nested subfolder)
    if (body.action === 'create_subfolder') {
      const { rootFolder, eventFolder } = await ensureEventFolderHierarchy(
        accessToken,
        body.rootFolderName,
        body.termName,
        body.eventTitle
      );
      const parentId =
        typeof body.parentDriveFolderId === 'string' && body.parentDriveFolderId.trim()
          ? body.parentDriveFolderId.trim()
          : eventFolder.id;
      const created = await findOrCreateFolder(
        accessToken,
        String(body.folderName || '').trim(),
        parentId
      );
      return jsonResponse({
        ok: true,
        driveFolderId: created.id,
        name: String(body.folderName || '').trim(),
        webViewLink: created.webViewLink,
        eventFolderId: eventFolder.id,
        eventFolderUrl: eventFolder.webViewLink,
        rootFolderUrl: rootFolder.webViewLink,
      });
    }

    // Action 1C: List subfolders and files inside the event folder (or selected subfolder)
    if (body.action === 'list_folder_files') {
      const { rootFolder, eventFolder } = await ensureEventFolderHierarchy(
        accessToken,
        body.rootFolderName,
        body.termName,
        body.eventTitle
      );
      const targetFolderId =
        typeof body.parentDriveFolderId === 'string' && body.parentDriveFolderId.trim()
          ? body.parentDriveFolderId.trim()
          : eventFolder.id;

      const q = `'${escapeDriveQuery(targetFolderId)}' in parents and trashed=false`;
      const listResp = await fetch(
        `${DRIVE_API_BASE}/files?q=${encodeURIComponent(
          q
        )}&fields=files(id,name,mimeType,size,webViewLink,webContentLink,createdTime,modifiedTime)&pageSize=200&orderBy=folder,name_natural`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const listJson = await listResp.json().catch(() => ({}));
      if (!listResp.ok) {
        return jsonResponse(
          {
            ok: false,
            error: `폴더 내용 조회 실패: ${listJson.error?.message || listResp.status}`,
          },
          500
        );
      }

      const rawItems = Array.isArray(listJson.files) ? listJson.files : [];
      const folders = rawItems.filter((item: any) => item.mimeType === FOLDER_MIME);
      const files = rawItems.filter((item: any) => item.mimeType !== FOLDER_MIME);

      return jsonResponse({
        ok: true,
        folders,
        files,
        eventFolderId: eventFolder.id,
        eventFolderUrl: eventFolder.webViewLink,
        rootFolderUrl: rootFolder.webViewLink,
      });
    }

    // Action 1D: Manage per-leader email access permission on the event TF folder
    if (body.action === 'sync_folder_permission') {
      const allowed = await canMemberManageEventDrive(
        adminClient,
        member.workspace_id,
        member.id,
        body.eventId
      );
      if (!allowed) {
        return jsonResponse(
          { ok: false, error: '이 행사 폴더의 접근 권한을 관리할 권한이 없습니다.' },
          403
        );
      }

      const targetRole =
        body.role === 'writer' || body.role === 'reader' || body.role === 'none'
          ? body.role
          : null;
      if (!targetRole) {
        return jsonResponse({ ok: false, error: '올바른 권한 값이 아닙니다.' }, 400);
      }

      const { rootFolder, eventFolder } = await ensureEventFolderHierarchy(
        accessToken,
        body.rootFolderName,
        body.termName,
        body.eventTitle
      );
      const targetFolderId =
        typeof body.eventDriveFolderId === 'string' && body.eventDriveFolderId.trim()
          ? body.eventDriveFolderId.trim()
          : eventFolder.id;

      const drivePermissionId = await syncUserEmailFolderPermission(
        accessToken,
        targetFolderId,
        String(body.memberEmail || ''),
        targetRole,
        typeof body.existingDrivePermissionId === 'string'
          ? body.existingDrivePermissionId
          : undefined
      );

      return jsonResponse({
        ok: true,
        role: targetRole,
        drivePermissionId,
        eventFolderId: targetFolderId,
        eventFolderUrl: `https://drive.google.com/drive/folders/${targetFolderId}`,
        rootFolderUrl: rootFolder.webViewLink,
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
