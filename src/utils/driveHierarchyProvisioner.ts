import type {
  DriveFolderLinkRef,
  DriveHierarchyFolderKey,
  DriveHierarchyLinks,
} from '../repositories/DataRepository';
import { DEFAULT_WORKSPACE_ROOT_FOLDER_NAME } from './appEdition';
import { googleAuthorizedFetch } from './googleAuthSession';
import { DRIVE_HIERARCHY_SECTIONS } from './sheetsSyncEngine';

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const EVENT_TF_SECTION_FOLDER_CODE: DriveHierarchyFolderKey =
  DRIVE_HIERARCHY_SECTIONS[2].code;

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * 지정된 상위 폴더(선택) 아래에서 이름이 일치하는 Google Drive 폴더를 멱등 조회하고,
 * 없으면 새로 생성하여 `{ id, name, url }`을 반환한다.
 * 공유 드라이브/공유 폴더 호환을 위해 `supportsAllDrives=true&includeItemsFromAllDrives=true`를 포함한다.
 */
export async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<DriveFolderLinkRef> {
  const cleanName = folderName.trim() || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME;
  const parentClause = parentId
    ? ` and '${escapeDriveQueryLiteral(parentId)}' in parents`
    : '';
  const q = `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapeDriveQueryLiteral(
    cleanName
  )}' and trashed=false${parentClause}`;

  const listRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=10`,
    accessToken
  );

  if (listRes.ok) {
    const listData = await listRes.json();
    const first = Array.isArray(listData.files) ? listData.files[0] : null;
    if (first?.id) {
      const id = String(first.id);
      return {
        id,
        name: String(first.name || cleanName),
        url:
          String(first.webViewLink || '') ||
          `https://drive.google.com/drive/folders/${id}`,
      };
    }
  }

  const createRes = await googleAuthorizedFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        mimeType: DRIVE_FOLDER_MIME,
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(
      `Google Drive 폴더 생성 실패 (HTTP ${createRes.status}): ${errText.slice(0, 120)}`
    );
  }

  const created = await createRes.json();
  const createdId = String(created.id);
  return {
    id: createdId,
    name: String(created.name || cleanName),
    url:
      String(created.webViewLink || '') ||
      `https://drive.google.com/drive/folders/${createdId}`,
  };
}

/**
 * 공용 루트 폴더(`rootFolderId`) 아래 `{termName}` 회기 폴더와
 * `DRIVE_HIERARCHY_SECTIONS` 3단 표준 하위 폴더(`01_월례회_자료`, `02_공통_연간자료`, `03_행사별_TF`)를
 * 멱등 확인/병렬 생성하고 바로가기 링크 맵을 반환한다.
 */
export async function ensureStandardDriveHierarchy(
  accessToken: string,
  params: { rootFolderId: string; termName: string }
): Promise<DriveHierarchyLinks> {
  const cleanRootId = params.rootFolderId.trim();
  const cleanTermName = params.termName.trim() || '회기 자료';
  if (!cleanRootId) {
    return {};
  }

  const termFolder = await findOrCreateDriveFolder(
    accessToken,
    cleanTermName,
    cleanRootId
  );

  const sectionEntries = await Promise.all(
    DRIVE_HIERARCHY_SECTIONS.map(async (section) => {
      const folderRef = await findOrCreateDriveFolder(
        accessToken,
        section.code,
        termFolder.id
      );
      return [section.code as DriveHierarchyFolderKey, folderRef] as const;
    })
  );

  const links: DriveHierarchyLinks = {
    term: termFolder,
  };
  for (const [key, ref] of sectionEntries) {
    links[key] = ref;
  }
  return links;
}
