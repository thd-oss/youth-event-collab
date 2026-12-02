import type {
  DriveFolderLinkRef,
  DriveHierarchyFolderKey,
  DriveHierarchyLinks,
} from '../repositories/DataRepository';
import { DEFAULT_WORKSPACE_ROOT_FOLDER_NAME } from './appEdition';
import {
  DRIVE_FOLDER_MIME,
  escapeDriveQueryLiteral,
  findOrCreateDriveFolder as findOrCreateDriveFolderRaw,
  findOrCreateDriveShortcut,
  verifyDriveFolder,
} from './driveApiClient';
import { DRIVE_HIERARCHY_SECTIONS } from './sheetsSyncEngine';

export { DRIVE_FOLDER_MIME, escapeDriveQueryLiteral };

export const EVENT_TF_SECTION_FOLDER_CODE: DriveHierarchyFolderKey =
  DRIVE_HIERARCHY_SECTIONS[2].code;
export const FINANCE_SECTION_FOLDER_CODE: DriveHierarchyFolderKey =
  DRIVE_HIERARCHY_SECTIONS[3].code;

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
  const ref = await findOrCreateDriveFolderRaw(accessToken, cleanName, parentId);
  return {
    id: ref.id,
    name: ref.name,
    url: ref.url,
  };
}

export interface EnsureFinanceSectionFolderParams {
  financeRootFolderId: string;
  termName: string;
  /** 공용 협업 회기 폴더 ID가 주어지면 `04_회계_결산` Shortcut을 멱등 동기화한다. */
  collabTermFolderId?: string;
}

export interface EnsureFinanceSectionFolderResult {
  termFolder: DriveFolderLinkRef;
  sectionFolder: DriveFolderLinkRef;
  shortcutId?: string;
}

/**
 * 재정 권한자 전용 보안 볼트(`financeRootFolderId`) 아래
 * `{termName}/04_회계_결산/` 실폴더를 멱등 생성하고,
 * 공용 회기 폴더(`collabTermFolderId`)에는 권한을 확장하지 않는 Drive Shortcut을 연결한다.
 */
export async function ensureFinanceSectionFolder(
  accessToken: string,
  params: EnsureFinanceSectionFolderParams
): Promise<EnsureFinanceSectionFolderResult> {
  const cleanFinanceRootId = params.financeRootFolderId.trim();
  const cleanTermName = params.termName.trim() || '회기 자료';
  if (!cleanFinanceRootId) {
    throw new Error('재정 전용 Google Drive 루트 폴더 ID가 설정되지 않았습니다.');
  }

  const termFolder = await findOrCreateDriveFolder(
    accessToken,
    cleanTermName,
    cleanFinanceRootId
  );
  const sectionFolder = await findOrCreateDriveFolder(
    accessToken,
    FINANCE_SECTION_FOLDER_CODE,
    termFolder.id
  );

  let shortcutId: string | undefined;
  const cleanCollabTermId = params.collabTermFolderId?.trim();
  if (cleanCollabTermId) {
    const shortcut = await findOrCreateDriveShortcut(accessToken, {
      name: FINANCE_SECTION_FOLDER_CODE,
      parentFolderId: cleanCollabTermId,
      targetId: sectionFolder.id,
    }).catch(() => null);
    shortcutId = shortcut?.id;
  }

  return {
    termFolder,
    sectionFolder,
    shortcutId,
  };
}

/**
 * 공용 루트 폴더(`rootFolderId`) 아래 `{termName}` 회기 폴더와
 * 4단 표준 하위 폴더(`01_월례회_자료`, `02_공통_연간자료`, `03_행사별_TF`,
 * 그리고 재정 권한자에게는 독립 보안 볼트의 `04_회계_결산` + Shortcut)를
 * 멱등 확인/생성하고 바로가기 링크 맵을 반환한다.
 */
export async function ensureStandardDriveHierarchy(
  accessToken: string,
  params: {
    rootFolderId: string;
    termName: string;
    financeRootFolderId?: string;
    canManageFinance?: boolean;
  }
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

  const collabSections = DRIVE_HIERARCHY_SECTIONS.filter(
    (section) => !section.requiresFinanceAccess
  );

  const sectionEntries = await Promise.all(
    collabSections.map(async (section) => {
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

  const cleanFinanceRootId = params.financeRootFolderId?.trim();
  if (params.canManageFinance && cleanFinanceRootId) {
    try {
      const verifiedFinanceRoot = await verifyDriveFolder(
        accessToken,
        cleanFinanceRootId
      );
      if (verifiedFinanceRoot && verifiedFinanceRoot.canAddChildren) {
        const ensuredFinance = await ensureFinanceSectionFolder(accessToken, {
          financeRootFolderId: verifiedFinanceRoot.id,
          termName: cleanTermName,
          collabTermFolderId: termFolder.id,
        });
        links[FINANCE_SECTION_FOLDER_CODE] = ensuredFinance.sectionFolder;
      }
    } catch (err) {
      console.warn(
        '[driveHierarchyProvisioner] 04_회계_결산 보안 폴더 프로비저닝 경고:',
        err
      );
    }
  }

  return links;
}
