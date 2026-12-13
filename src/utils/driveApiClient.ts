import { googleAuthorizedFetch } from './googleAuthSession';

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
export const DRIVE_SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export const DRIVE_ALL_DRIVES_LIST_PARAMS =
  'supportsAllDrives=true&includeItemsFromAllDrives=true';
export const DRIVE_SUPPORTS_ALL_DRIVES_PARAM = 'supportsAllDrives=true';

const DEFAULT_FOLDER_SEARCH_PAGE_SIZE = 10;
const DEFAULT_PERMISSIONS_PAGE_SIZE = 100;
const DEFAULT_SHEET_FROZEN_HEADER_ROWS = 1;
const HEADER_BG_RED = 0.95;
const HEADER_BG_GREEN = 0.96;
const HEADER_BG_BLUE = 0.97;

export interface DriveItemRef {
  id: string;
  name: string;
  url: string;
  modifiedTime?: string;
}

export interface VerifiedDriveFolderRef extends DriveItemRef {
  canEdit: boolean;
  canShare: boolean;
  canAddChildren: boolean;
  ownedByMe?: boolean;
  ownerEmail?: string;
  ownerName?: string;
  parents?: string[];
  driveId?: string;
}

export interface CreateSpreadsheetInFolderParams {
  title: string;
  parentFolderId: string;
  sheetTitles: readonly string[];
  locale?: string;
  timeZone?: string;
  applyHeaderStyle?: boolean;
}

export interface SyncFolderAclPermissionsParams {
  folderId: string;
  allowedEmails: readonly string[];
  /** 권한 회수 대상에서 항상 보호할 이메일(소유자·호출자 본인 등) */
  preserveEmails?: readonly string[];
  /** true이면 allowedEmails/preserveEmails에 없는 기존 비소유자 권한을 실제 삭제 */
  revokeUnlisted?: boolean;
}

export interface SyncFolderAclPermissionsResult {
  grantedEmails: string[];
  alreadyAllowedEmails: string[];
  revokedEmails: string[];
  failedRevokeEmails: string[];
  skippedEmails: string[];
}

interface DrivePermissionItem {
  id?: string;
  type?: string;
  role?: string;
  emailAddress?: string;
}

const inFlightFolderCreations = new Map<string, Promise<DriveItemRef>>();

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function buildDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId.trim())}`;
}

export function buildSpreadsheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId.trim())}/edit`;
}

export function isValidDriveEmail(value: string): boolean {
  const clean = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * 지정된 Drive 폴더 ID의 유효성·휴지통 여부·권한(canEdit/canShare/canAddChildren)을 검증한다.
 */
export async function verifyDriveFolder(
  accessToken: string,
  folderId: string
): Promise<VerifiedDriveFolderRef | null> {
  const cleanId = folderId.trim();
  if (!cleanId) return null;

  const res = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      cleanId
    )}?fields=id,name,mimeType,trashed,webViewLink,modifiedTime,parents,driveId,ownedByMe,owners(emailAddress,displayName),capabilities(canEdit,canShare,canAddChildren)&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
    accessToken
  );
  if (!res.ok) return null;

  const data = (await res.json()) as {
    id?: string;
    name?: string;
    mimeType?: string;
    trashed?: boolean;
    webViewLink?: string;
    modifiedTime?: string;
    parents?: string[];
    driveId?: string;
    ownedByMe?: boolean;
    owners?: Array<{
      emailAddress?: string;
      displayName?: string;
    }>;
    capabilities?: {
      canEdit?: boolean;
      canShare?: boolean;
      canAddChildren?: boolean;
    };
  };

  if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
    return null;
  }

  const primaryOwner =
    Array.isArray(data.owners) && data.owners.length > 0
      ? data.owners[0]
      : undefined;
  const ownerEmail =
    typeof primaryOwner?.emailAddress === 'string' &&
    primaryOwner.emailAddress.trim()
      ? primaryOwner.emailAddress.trim().toLowerCase()
      : undefined;
  const ownerName =
    typeof primaryOwner?.displayName === 'string' &&
    primaryOwner.displayName.trim()
      ? primaryOwner.displayName.trim()
      : undefined;

  const id = String(data.id);
  return {
    id,
    name: String(data.name || ''),
    url: String(data.webViewLink || '') || buildDriveFolderUrl(id),
    modifiedTime:
      typeof data.modifiedTime === 'string' && data.modifiedTime
        ? data.modifiedTime
        : undefined,
    canEdit: Boolean(data.capabilities?.canEdit),
    canShare: Boolean(data.capabilities?.canShare),
    canAddChildren: Boolean(data.capabilities?.canAddChildren),
    ownedByMe: typeof data.ownedByMe === 'boolean' ? data.ownedByMe : undefined,
    ownerEmail,
    ownerName,
    parents: Array.isArray(data.parents) ? data.parents : undefined,
    driveId: typeof data.driveId === 'string' ? data.driveId : undefined,
  };
}

/**
 * 지정된 상위 폴더(선택) 아래에서 이름이 일치하는 Drive 폴더를 조회한다.
 * `supportsAllDrives=true&includeItemsFromAllDrives=true`를 항상 포함한다.
 */
export async function findDriveFolderOnly(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<DriveItemRef | null> {
  const cleanName = folderName.trim();
  if (!cleanName) return null;

  const parentClause = parentId?.trim()
    ? ` and '${escapeDriveQueryLiteral(parentId.trim())}' in parents`
    : '';
  const q = `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapeDriveQueryLiteral(
    cleanName
  )}' and trashed=false${parentClause}`;

  const listRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=${DEFAULT_FOLDER_SEARCH_PAGE_SIZE}`,
    accessToken
  );

  if (!listRes.ok) return null;
  const listData = (await listRes.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      webViewLink?: string;
      modifiedTime?: string;
    }>;
  };
  const first = Array.isArray(listData.files) ? listData.files[0] : null;
  if (!first?.id) return null;

  const id = String(first.id);
  return {
    id,
    name: String(first.name || cleanName),
    url: String(first.webViewLink || '') || buildDriveFolderUrl(id),
    modifiedTime:
      typeof first.modifiedTime === 'string' && first.modifiedTime
        ? first.modifiedTime
        : undefined,
  };
}

/**
 * 지정된 상위 폴더(선택) 아래에서 이름이 일치하는 Drive 폴더를 멱등 조회·생성한다.
 * 동일 `(parentId, folderName)` 동시 요청은 in-flight Map으로 단일 실행해 중복 폴더 생성을 방지한다.
 */
export async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<DriveItemRef> {
  const cleanName = folderName.trim();
  if (!cleanName) {
    throw new Error('생성할 Google Drive 폴더 이름이 비어 있습니다.');
  }

  const cleanParentId = parentId?.trim() || undefined;
  const dedupeKey = `${cleanParentId || '__MY_DRIVE_ROOT__'}::${cleanName}`;
  const inFlight = inFlightFolderCreations.get(dedupeKey);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<DriveItemRef> => {
    const existing = await findDriveFolderOnly(
      accessToken,
      cleanName,
      cleanParentId
    );
    if (existing) {
      return existing;
    }

    const createRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink,modifiedTime&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          mimeType: DRIVE_FOLDER_MIME,
          ...(cleanParentId ? { parents: [cleanParentId] } : {}),
        }),
      }
    );

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(
        `Google Drive 폴더 생성 실패 (HTTP ${createRes.status}): ${errText.slice(0, 140)}`
      );
    }

    const created = (await createRes.json()) as {
      id?: string;
      name?: string;
      webViewLink?: string;
      modifiedTime?: string;
    };
    const createdId = String(created.id || '');
    if (!createdId) {
      throw new Error('생성된 Google Drive 폴더 ID를 확인하지 못했습니다.');
    }

    return {
      id: createdId,
      name: String(created.name || cleanName),
      url: String(created.webViewLink || '') || buildDriveFolderUrl(createdId),
      modifiedTime:
        typeof created.modifiedTime === 'string' && created.modifiedTime
          ? created.modifiedTime
          : undefined,
    };
  })();

  inFlightFolderCreations.set(dedupeKey, task);
  try {
    return await task;
  } finally {
    inFlightFolderCreations.delete(dedupeKey);
  }
}

/**
 * 대상 폴더(`parentFolderId`) 내부에 Google Spreadsheets 파일을 원자적으로 직접 생성한다.
 * 개인 My Drive에 생성 후 이동(`PATCH removeParents=root`)하는 취약한 경로를 제거하여,
 * 공유 폴더/공유 드라이브에서도 생성 즉시 상위 폴더의 ACL을 상속받도록 보장한다.
 */
export async function createSpreadsheetInFolder(
  accessToken: string,
  params: CreateSpreadsheetInFolderParams
): Promise<DriveItemRef> {
  const cleanTitle = params.title.trim();
  const cleanParentId = params.parentFolderId.trim();
  const sheetTitles = params.sheetTitles.map((t) => t.trim()).filter(Boolean);

  if (!cleanTitle) {
    throw new Error('생성할 스프레드시트 제목이 비어 있습니다.');
  }
  if (!cleanParentId) {
    throw new Error('스프레드시트를 생성할 대상 Google Drive 폴더 ID가 없습니다.');
  }

  // 1) Drive API v3로 대상 폴더 내부에 직접 Spreadsheet 생성 (Create-in-Parent)
  const createRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink,modifiedTime&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanTitle,
        mimeType: GOOGLE_SPREADSHEET_MIME,
        parents: [cleanParentId],
      }),
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(
      `공용 폴더 내 구글 스프레드시트 생성 실패 (HTTP ${createRes.status}): ${errText.slice(0, 140)}`
    );
  }

  const created = (await createRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
    modifiedTime?: string;
  };
  const spreadsheetId = String(created.id || '');
  if (!spreadsheetId) {
    throw new Error('생성된 구글 스프레드시트 ID를 확인하지 못했습니다.');
  }

  // 2) 생성된 시트의 기본 탭을 조회해 지정된 탭 구조·로케일·고정행·머리글 서식을 구성
  if (sheetTitles.length > 0) {
    const metaRes = await googleAuthorizedFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}?fields=sheets.properties(sheetId,title)`,
      accessToken
    );

    if (!metaRes.ok) {
      const errText = await metaRes.text().catch(() => '');
      throw new Error(
        `스프레드시트 초기 탭 구성 조회 실패 (HTTP ${metaRes.status}): ${errText.slice(0, 120)}`
      );
    }

    const meta = (await metaRes.json()) as {
      sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    };
    const existingSheets = Array.isArray(meta.sheets) ? meta.sheets : [];
    const defaultSheetId = existingSheets[0]?.properties?.sheetId;

    const requests: Array<Record<string, unknown>> = [
      {
        updateSpreadsheetProperties: {
          properties: {
            title: cleanTitle,
            locale: params.locale || 'ko_KR',
            ...(params.timeZone ? { timeZone: params.timeZone } : {}),
          },
          fields: params.timeZone ? 'title,locale,timeZone' : 'title,locale',
        },
      },
    ];

    const firstTitle = sheetTitles[0];
    if (typeof defaultSheetId === 'number') {
      requests.push({
        updateSheetProperties: {
          properties: {
            sheetId: defaultSheetId,
            title: firstTitle,
            index: 0,
            gridProperties: { frozenRowCount: DEFAULT_SHEET_FROZEN_HEADER_ROWS },
          },
          fields: 'title,index,gridProperties.frozenRowCount',
        },
      });
    } else {
      requests.push({
        addSheet: {
          properties: {
            title: firstTitle,
            index: 0,
            gridProperties: { frozenRowCount: DEFAULT_SHEET_FROZEN_HEADER_ROWS },
          },
        },
      });
    }

    for (let i = 1; i < sheetTitles.length; i += 1) {
      requests.push({
        addSheet: {
          properties: {
            title: sheetTitles[i],
            index: i,
            gridProperties: { frozenRowCount: DEFAULT_SHEET_FROZEN_HEADER_ROWS },
          },
        },
      });
    }

    const batchRes = await googleAuthorizedFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      }
    );

    if (!batchRes.ok) {
      const errText = await batchRes.text().catch(() => '');
      throw new Error(
        `스프레드시트 탭 구성 실패 (HTTP ${batchRes.status}): ${errText.slice(0, 120)}`
      );
    }

    if (params.applyHeaderStyle) {
      try {
        const styledMetaRes = await googleAuthorizedFetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}?fields=sheets.properties.sheetId`,
          accessToken
        );
        if (styledMetaRes.ok) {
          const styledMeta = (await styledMetaRes.json()) as {
            sheets?: Array<{ properties?: { sheetId?: number } }>;
          };
          const sheetIds = (styledMeta.sheets || [])
            .map((s) => s.properties?.sheetId)
            .filter((id): id is number => typeof id === 'number');

          if (sheetIds.length > 0) {
            await googleAuthorizedFetch(
              `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
                spreadsheetId
              )}:batchUpdate`,
              accessToken,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  requests: sheetIds.map((sheetId) => ({
                    repeatCell: {
                      range: {
                        sheetId,
                        startRowIndex: 0,
                        endRowIndex: DEFAULT_SHEET_FROZEN_HEADER_ROWS,
                      },
                      cell: {
                        userEnteredFormat: {
                          backgroundColor: {
                            red: HEADER_BG_RED,
                            green: HEADER_BG_GREEN,
                            blue: HEADER_BG_BLUE,
                          },
                          textFormat: { bold: true },
                        },
                      },
                      fields: 'userEnteredFormat(backgroundColor,textFormat)',
                    },
                  })),
                }),
              }
            );
          }
        }
      } catch {
        // 머리글 서식 적용 실패는 치명적이지 않으므로 무시
      }
    }
  }

  return {
    id: spreadsheetId,
    name: String(created.name || cleanTitle),
    url: String(created.webViewLink || '') || buildSpreadsheetUrl(spreadsheetId),
    modifiedTime:
      typeof created.modifiedTime === 'string' && created.modifiedTime
        ? created.modifiedTime
        : undefined,
  };
}

/**
 * 지정된 상위 폴더 내에 `targetId`를 가리키는 Google Drive Shortcut을 멱등 생성한다.
 * Google Drive Shortcut은 대상 폴더의 ACL을 절대 확장하지 않으므로,
 * 공용 폴더 위계 안에 재정 전용 폴더로의 바로가기를 안전하게 배치할 수 있다.
 */
export async function findOrCreateDriveShortcut(
  accessToken: string,
  params: {
    name: string;
    parentFolderId: string;
    targetId: string;
  }
): Promise<DriveItemRef | null> {
  const cleanName = params.name.trim();
  const cleanParentId = params.parentFolderId.trim();
  const cleanTargetId = params.targetId.trim();
  if (!cleanName || !cleanParentId || !cleanTargetId) return null;

  const q = `mimeType='${DRIVE_SHORTCUT_MIME}' and name='${escapeDriveQueryLiteral(
    cleanName
  )}' and '${escapeDriveQueryLiteral(cleanParentId)}' in parents and trashed=false`;

  const listRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,webViewLink,shortcutDetails(targetId))&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=${DEFAULT_FOLDER_SEARCH_PAGE_SIZE}`,
    accessToken
  );

  if (listRes.ok) {
    const listData = (await listRes.json()) as {
      files?: Array<{
        id?: string;
        name?: string;
        webViewLink?: string;
        shortcutDetails?: { targetId?: string };
      }>;
    };
    const existingList = Array.isArray(listData.files) ? listData.files : [];
    const exactMatch = existingList.find(
      (item) => item.id && item.shortcutDetails?.targetId === cleanTargetId
    );
    if (exactMatch?.id) {
      return {
        id: String(exactMatch.id),
        name: String(exactMatch.name || cleanName),
        url:
          String(exactMatch.webViewLink || '') ||
          buildDriveFolderUrl(cleanTargetId),
      };
    }

    // 이전 대상을 가리키는 동명 바로가기가 남아 있으면 휴지통 처리해 중복 방지
    for (const stale of existingList) {
      if (!stale.id) continue;
      await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          stale.id
        )}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
        }
      ).catch(() => null);
    }
  }

  const createRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        mimeType: DRIVE_SHORTCUT_MIME,
        parents: [cleanParentId],
        shortcutDetails: {
          targetId: cleanTargetId,
        },
      }),
    }
  );

  if (!createRes.ok) {
    return null;
  }

  const created = (await createRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  if (!created?.id) return null;

  return {
    id: String(created.id),
    name: String(created.name || cleanName),
    url: String(created.webViewLink || '') || buildDriveFolderUrl(cleanTargetId),
  };
}

/**
 * Google Drive 폴더의 사용자 편집 권한(`writer`)을 선언적으로 동기화한다.
 * - `allowedEmails` 중 누락된 계정에 `writer` 권한을 부여한다.
 * - `revokeUnlisted: true`일 때 `role !== 'owner'`이고 `allowedEmails`/`preserveEmails`에
 *   포함되지 않은 기존 사용자 권한은 실제 `DELETE`로 회수한다.
 */
export async function syncFolderAclPermissions(
  accessToken: string,
  params: SyncFolderAclPermissionsParams
): Promise<SyncFolderAclPermissionsResult> {
  const cleanFolderId = params.folderId.trim();
  if (!cleanFolderId) {
    throw new Error('권한을 동기화할 Google Drive 폴더 ID가 없습니다.');
  }

  const existingByEmail = new Map<string, DrivePermissionItem[]>();
  const listRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      cleanFolderId
    )}/permissions?fields=permissions(id,type,role,emailAddress)&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}&pageSize=${DEFAULT_PERMISSIONS_PAGE_SIZE}`,
    accessToken
  );

  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    throw new Error(
      `폴더 권한 목록 조회 실패 (HTTP ${listRes.status}): ${errText.slice(0, 120)}`
    );
  }

  const listData = (await listRes.json()) as {
    permissions?: DrivePermissionItem[];
  };
  const permissions = Array.isArray(listData.permissions)
    ? listData.permissions
    : [];

  for (const perm of permissions) {
    if (perm.type !== 'user' || typeof perm.emailAddress !== 'string') continue;
    const email = perm.emailAddress.trim().toLowerCase();
    if (!email) continue;
    const bucket = existingByEmail.get(email) || [];
    bucket.push(perm);
    existingByEmail.set(email, bucket);
  }

  const preserveSet = new Set<string>(
    (params.preserveEmails || [])
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
  const normalizedAllowed: string[] = [];
  const allowedSet = new Set<string>();
  const skippedEmails: string[] = [];

  for (const rawEmail of params.allowedEmails) {
    const email = rawEmail.trim().toLowerCase();
    if (!email) continue;
    if (!isValidDriveEmail(email)) {
      skippedEmails.push(email);
      continue;
    }
    if (!allowedSet.has(email)) {
      allowedSet.add(email);
      normalizedAllowed.push(email);
    }
  }

  const grantedEmails: string[] = [];
  const alreadyAllowedEmails: string[] = [];

  for (const email of normalizedAllowed) {
    const existingList = existingByEmail.get(email) || [];
    const hasWriteOrOwner = existingList.some(
      (p) =>
        p.role === 'owner' ||
        p.role === 'organizer' ||
        p.role === 'fileOrganizer' ||
        p.role === 'writer'
    );

    if (hasWriteOrOwner) {
      alreadyAllowedEmails.push(email);
      continue;
    }

    // 기존에 reader/commenter로 등록돼 있으면 writer로 승격
    const existingNonWrite = existingList.find((p) => Boolean(p.id));
    if (existingNonWrite?.id) {
      const patchRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          cleanFolderId
        )}/permissions/${encodeURIComponent(
          existingNonWrite.id
        )}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'writer' }),
        }
      );
      if (patchRes.ok) {
        grantedEmails.push(email);
        continue;
      }
    }

    const createRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        cleanFolderId
      )}/permissions?sendNotificationEmail=false&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'user',
          role: 'writer',
          emailAddress: email,
        }),
      }
    );

    if (createRes.ok) {
      grantedEmails.push(email);
    } else {
      skippedEmails.push(email);
    }
  }

  const revokedEmails: string[] = [];
  const failedRevokeEmails: string[] = [];
  if (params.revokeUnlisted) {
    for (const [email, permList] of existingByEmail.entries()) {
      if (allowedSet.has(email) || preserveSet.has(email)) continue;

      let revokedThisEmail = false;
      let failedThisEmail = false;
      for (const perm of permList) {
        if (!perm.id || perm.role === 'owner') continue;
        const delRes = await googleAuthorizedFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            cleanFolderId
          )}/permissions/${encodeURIComponent(
            perm.id
          )}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
          accessToken,
          { method: 'DELETE' }
        );
        if (delRes.ok || delRes.status === 404) {
          revokedThisEmail = true;
        } else {
          failedThisEmail = true;
        }
      }
      if (revokedThisEmail && !failedThisEmail) {
        revokedEmails.push(email);
      } else if (failedThisEmail) {
        failedRevokeEmails.push(email);
      }
    }
  }

  return {
    grantedEmails,
    alreadyAllowedEmails,
    revokedEmails,
    failedRevokeEmails,
    skippedEmails,
  };
}
