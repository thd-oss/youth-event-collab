const ACCESS_REQUESTS_API_PATH = '/api/access-requests';

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface WorkspaceMetaInfo {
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
  picture?: string;
  status: AccessRequestStatus;
  requestedAt: string;
  lastSeenAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  note?: string;
}

export interface MyAccessStatusResponse {
  available: boolean;
  initialized: boolean;
  hasDriveAccess: boolean;
  hasFinanceDriveAccess: boolean;
  isAdmin: boolean;
  myRequest: AccessRequestRecord | null;
  pendingCount: number;
  rootFolderId?: string;
  rootFolderName?: string;
  rootFolderUrl?: string;
  financeRootFolderId?: string;
  financeRootFolderName?: string;
  financeRootFolderUrl?: string;
  error?: string;
}

export interface SubmitAccessRequestResponse {
  available: boolean;
  ok: boolean;
  alreadyApproved?: boolean;
  rootFolderId?: string;
  rootFolderName?: string;
  rootFolderUrl?: string;
  request?: AccessRequestRecord;
  error?: string;
}

export interface RegisterWorkspaceMetaResponse {
  available: boolean;
  ok: boolean;
  workspace?: WorkspaceMetaInfo;
  error?: string;
}

export interface AdminAccessRequestsResponse {
  available: boolean;
  workspace: WorkspaceMetaInfo | null;
  requests: AccessRequestRecord[];
  error?: string;
}

export interface UpdateAdminAccessRequestsResponse {
  available: boolean;
  ok: boolean;
  requests: AccessRequestRecord[];
  error?: string;
}

export type AdminAccessRequestAction = 'approve' | 'reject' | 'remove';

interface ParsedApiResult<T> {
  available: boolean;
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

/**
 * 비-Vercel 환경(로컬 Vite dev/preview, GitHub Pages 등)에서 404 또는 HTML 응답이
 * 반환될 때 예외를 던지지 않고 `{ available: false }`로 우아하게 폴백하는 공통 fetch 헬퍼.
 */
async function callAccessRequestsApi<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<ParsedApiResult<T>> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    return {
      available: false,
      ok: false,
      status: 0,
      data: null,
      error: 'Google 인증 토큰이 없습니다.',
    };
  }

  try {
    const res = await fetch(path, {
      ...init,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Vite dev/preview SPA fallback 또는 GitHub Pages 404 HTML 응답 감지
    if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
      return {
        available: false,
        ok: false,
        status: res.status,
        data: null,
      };
    }

    const parsed = (await res.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!parsed || typeof parsed !== 'object') {
      return {
        available: false,
        ok: false,
        status: res.status,
        data: null,
      };
    }

    return {
      available: true,
      ok: res.ok,
      status: res.status,
      data: parsed,
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
    };
  } catch {
    return {
      available: false,
      ok: false,
      status: 0,
      data: null,
    };
  }
}

export async function fetchMyAccessStatus(
  accessToken: string
): Promise<MyAccessStatusResponse> {
  const res = await callAccessRequestsApi<{
    initialized?: boolean;
    hasDriveAccess?: boolean;
    hasFinanceDriveAccess?: boolean;
    isAdmin?: boolean;
    myRequest?: AccessRequestRecord | null;
    pendingCount?: number;
    rootFolderId?: string;
    rootFolderName?: string;
    rootFolderUrl?: string;
    financeRootFolderId?: string;
    financeRootFolderName?: string;
    financeRootFolderUrl?: string;
  }>(`${ACCESS_REQUESTS_API_PATH}?scope=status`, accessToken, {
    method: 'GET',
  });

  if (!res.available || !res.ok || !res.data) {
    return {
      available: res.available,
      initialized: false,
      hasDriveAccess: false,
      hasFinanceDriveAccess: false,
      isAdmin: false,
      myRequest: null,
      pendingCount: 0,
      error: res.error,
    };
  }

  return {
    available: true,
    initialized: Boolean(res.data.initialized),
    hasDriveAccess: Boolean(res.data.hasDriveAccess),
    hasFinanceDriveAccess: Boolean(res.data.hasFinanceDriveAccess),
    isAdmin: Boolean(res.data.isAdmin),
    myRequest: res.data.myRequest ?? null,
    pendingCount: Number(res.data.pendingCount || 0),
    rootFolderId: res.data.rootFolderId,
    rootFolderName: res.data.rootFolderName,
    rootFolderUrl: res.data.rootFolderUrl,
    financeRootFolderId: res.data.financeRootFolderId,
    financeRootFolderName: res.data.financeRootFolderName,
    financeRootFolderUrl: res.data.financeRootFolderUrl,
  };
}

export async function submitMyAccessRequest(
  accessToken: string,
  payload?: { displayName?: string; note?: string }
): Promise<SubmitAccessRequestResponse> {
  const res = await callAccessRequestsApi<{
    ok?: boolean;
    alreadyApproved?: boolean;
    rootFolderId?: string;
    rootFolderName?: string;
    rootFolderUrl?: string;
    request?: AccessRequestRecord;
  }>(ACCESS_REQUESTS_API_PATH, accessToken, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });

  if (!res.available) {
    return { available: false, ok: false };
  }

  if (!res.ok || !res.data?.ok) {
    return {
      available: true,
      ok: false,
      error: res.error || '접근 승인 요청 등록에 실패했습니다.',
    };
  }

  return {
    available: true,
    ok: true,
    alreadyApproved: Boolean(res.data.alreadyApproved),
    rootFolderId: res.data.rootFolderId,
    rootFolderName: res.data.rootFolderName,
    rootFolderUrl: res.data.rootFolderUrl,
    request: res.data.request,
  };
}

export async function registerWorkspaceMeta(
  accessToken: string,
  payload: {
    rootFolderId: string;
    rootFolderName?: string;
    rootFolderUrl?: string;
    financeRootFolderId?: string;
    financeRootFolderName?: string;
    financeRootFolderUrl?: string;
  }
): Promise<RegisterWorkspaceMetaResponse> {
  const res = await callAccessRequestsApi<{
    ok?: boolean;
    workspace?: WorkspaceMetaInfo;
  }>(ACCESS_REQUESTS_API_PATH, accessToken, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });

  if (!res.available) {
    return { available: false, ok: false };
  }

  if (!res.ok || !res.data?.ok) {
    return {
      available: true,
      ok: false,
      error: res.error || '워크스페이스 메타데이터 등록에 실패했습니다.',
    };
  }

  return {
    available: true,
    ok: true,
    workspace: res.data.workspace,
  };
}

export async function fetchAdminAccessRequests(
  accessToken: string
): Promise<AdminAccessRequestsResponse> {
  const res = await callAccessRequestsApi<{
    workspace?: WorkspaceMetaInfo | null;
    requests?: AccessRequestRecord[];
  }>(`${ACCESS_REQUESTS_API_PATH}?scope=admin`, accessToken, {
    method: 'GET',
  });

  if (!res.available) {
    return { available: false, workspace: null, requests: [] };
  }

  if (!res.ok || !res.data) {
    return {
      available: true,
      workspace: null,
      requests: [],
      error: res.error || '승인 대기 목록을 불러오지 못했습니다.',
    };
  }

  return {
    available: true,
    workspace: res.data.workspace ?? null,
    requests: Array.isArray(res.data.requests) ? res.data.requests : [],
  };
}

export async function updateAdminAccessRequests(
  accessToken: string,
  payload: {
    action: AdminAccessRequestAction;
    emails: string[];
  }
): Promise<UpdateAdminAccessRequestsResponse> {
  const res = await callAccessRequestsApi<{
    ok?: boolean;
    requests?: AccessRequestRecord[];
  }>(ACCESS_REQUESTS_API_PATH, accessToken, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });

  if (!res.available) {
    return { available: false, ok: false, requests: [] };
  }

  if (!res.ok || !res.data?.ok) {
    return {
      available: true,
      ok: false,
      requests: [],
      error: res.error || '승인 대기 요청 처리에 실패했습니다.',
    };
  }

  return {
    available: true,
    ok: true,
    requests: Array.isArray(res.data.requests) ? res.data.requests : [],
  };
}
