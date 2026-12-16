import {
  churchDriveFetch,
  getChurchDriveFolderIds,
} from './churchDriveAuth.js';

export const SNAPSHOT_FILE_NAME = 'collab_snapshot.json';
export const MONTHLY_MEETING_SECTION = '01_월례회_자료';
export const COMMON_ANNUAL_SECTION = '02_공통_연간자료';
export const TF_EVENT_SECTION = '03_행사별_TF';

const MAX_ANCESTRY_HOPS = 8;
const ANCESTRY_CACHE_TTL_MS = 60_000;
const ANCESTRY_CACHE_MAX = 500;
const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;

export type DriveResourceScope =
  | 'snapshot_forbidden'
  | 'workspace_root'
  | 'finance_scope'
  | 'tf_event_folder'
  | 'monthly_meeting_scope'
  | 'common_annual_scope'
  | 'workspace_structural'
  | 'outside';

interface CachedScopeEntry {
  scope: DriveResourceScope;
  expiresAt: number;
}

const scopeCache = new Map<string, CachedScopeEntry>();

export function clearDriveScopeCache(): void {
  scopeCache.clear();
}

/**
 * Drive 파일/폴더/스프레드시트 ID의 상위 부모 체인을 추적해 허용 범위(Scope)를 분류한다.
 * - snapshotFileId / collab_snapshot.json -> 'snapshot_forbidden'
 * - 등주교회 회계 루트 하위 -> 'finance_scope'
 * - 등주교회 행사 허브 루트 하위 -> 위치에 따라 세분화
 * - 그 외 교회 드라이브 개인/타 사역 파일 -> 'outside' (무조건 403 차단)
 */
export async function classifyDriveResourceScope(
  resourceId: string,
  snapshotFileId: string
): Promise<DriveResourceScope> {
  const cleanId = resourceId.trim();
  if (!cleanId || !DRIVE_ID_PATTERN.test(cleanId)) return 'outside';
  if (snapshotFileId && cleanId === snapshotFileId) {
    return 'snapshot_forbidden';
  }

  const { workspaceRootFolderId, financeRootFolderId } =
    await getChurchDriveFolderIds();

  if (cleanId === workspaceRootFolderId) return 'workspace_root';
  if (financeRootFolderId && cleanId === financeRootFolderId) {
    return 'finance_scope';
  }

  const cached = scopeCache.get(cleanId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.scope;
  }

  const visited = new Set<string>();
  const chainNames: string[] = [];
  let currentId: string | undefined = cleanId;
  let resolvedScope: DriveResourceScope = 'outside';

  for (let hop = 0; hop < MAX_ANCESTRY_HOPS && currentId; hop += 1) {
    if (visited.has(currentId)) break;
    visited.add(currentId);

    if (snapshotFileId && currentId === snapshotFileId) {
      resolvedScope = 'snapshot_forbidden';
      break;
    }
    if (financeRootFolderId && currentId === financeRootFolderId) {
      resolvedScope = 'finance_scope';
      break;
    }
    if (currentId === workspaceRootFolderId) {
      const reversed = [...chainNames].reverse();
      const sectionName = reversed[1] || '';
      if (sectionName === MONTHLY_MEETING_SECTION) {
        resolvedScope = 'monthly_meeting_scope';
      } else if (sectionName === COMMON_ANNUAL_SECTION) {
        resolvedScope = 'common_annual_scope';
      } else if (sectionName === TF_EVENT_SECTION) {
        resolvedScope =
          reversed.length >= 3 ? 'tf_event_folder' : 'workspace_structural';
      } else {
        resolvedScope = 'workspace_structural';
      }
      break;
    }

    const metaRes = await churchDriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        currentId
      )}?fields=id,name,mimeType,parents,trashed&supportsAllDrives=true&includeItemsFromAllDrives=true`
    );
    if (!metaRes.ok) {
      resolvedScope = 'outside';
      break;
    }
    const meta = (await metaRes.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      parents?: string[];
      trashed?: boolean;
    };

    if (hop === 0 && meta.name === SNAPSHOT_FILE_NAME) {
      resolvedScope = 'snapshot_forbidden';
      break;
    }

    chainNames.push((meta.name || '').trim());
    const nextParent =
      Array.isArray(meta.parents) && meta.parents.length > 0
        ? meta.parents[0]
        : undefined;
    if (!nextParent) {
      resolvedScope = 'outside';
      break;
    }
    currentId = nextParent;
  }

  if (scopeCache.size >= ANCESTRY_CACHE_MAX) {
    scopeCache.clear();
  }
  scopeCache.set(cleanId, {
    scope: resolvedScope,
    expiresAt: Date.now() + ANCESTRY_CACHE_TTL_MS,
  });
  return resolvedScope;
}
