/// <reference types="vite/client" />
import {
  AccountType,
  AppSettings,
  BudgetDocument,
  BudgetLineItem,
  DuesEntry,
  DuesLedgerState,
  MokjangExpenseSubType,
  MokjangGroup,
  PaymentMethod,
  ProcessedTransaction,
  ReceiptBookLayoutsMap,
  ReceiptEditConfig,
  ReceiptMetadata,
  Transaction,
  TransactionType,
} from '../types/finance';
import { DEFAULT_SETTINGS } from './sampleData';
import {
  BudgetsMap,
  createBlankAnnualBudgetDocument,
  createBlankClaimDocument,
  DEFAULT_FISCAL_YEAR,
  isValidFiscalYear,
  normalizeBudgetsMap,
  sanitizeReceiptEditConfig,
  sanitizeReceiptLayoutEntry,
  sanitizeReceiptLayoutsMap,
  sanitizeReceiptMetadata,
} from './syncManager';
import { primeDriveImageCache } from './driveImageCache';
import { sanitizeCategoryBudgetPlansMap } from './categoryBudgetPeriod';
import {
  BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
  loadUnifiedApiConfig,
  normalizeGoogleClientIdOverride,
} from '../../utils/unifiedApiConfig';
import {
  getStoredFinanceVaultFolderId,
  getStoredWorkspaceFolderId,
  IS_PRODUCTION_EDITION,
} from '../../utils/appEdition';
import {
  buildSpreadsheetUrl,
  createSpreadsheetInFolder,
  DRIVE_ALL_DRIVES_LIST_PARAMS,
  DRIVE_FOLDER_MIME,
  DRIVE_SUPPORTS_ALL_DRIVES_PARAM,
  escapeDriveQueryLiteral,
  findDriveFolderOnly,
  findOrCreateDriveFolder,
  GOOGLE_SPREADSHEET_MIME,
  verifyDriveFolder,
} from '../../utils/driveApiClient';
import { ensureFinanceSectionFolder } from '../../utils/driveHierarchyProvisioner';
import {
  clearSharedGoogleSession,
  ensureFreshGoogleSession,
  GOOGLE_AUTH_SESSION_CHANGED_EVENT,
  GoogleAuthSession,
  googleAuthorizedFetch,
  loadStoredGoogleSession,
  signInWithSharedGoogle,
  warmGoogleAuthClient,
} from '../../utils/googleAuthSession';

export {
  ensureFreshGoogleSession,
  GOOGLE_AUTH_SESSION_CHANGED_EVENT,
  warmGoogleAuthClient,
};

// 빌드 시 환경변수(VITE_GOOGLE_CLIENT_ID)로 기본 클라이언트 ID를 내장할 수 있습니다.
export const BUILTIN_GOOGLE_CLIENT_ID: string = BUILTIN_UNIFIED_GOOGLE_CLIENT_ID;

const LEGACY_ROOT_FOLDER_NAME = '청년부_회계_통합관리';
const RECEIPT_FOLDER_NAME = '영수증_증빙';
const DEFAULT_SPREADSHEET_TITLE = '청년부 회계장부 (통합백업)';
const DRIVE_THUMBNAIL_WIDTH_PX = 2000;
const RECEIPT_LAYOUT_SETTING_PREFIX = 'receiptLayout:';
const CLAIM_DOC_KEY_PREFIX = 'retreat_claim:';
const FISCAL_TERM_FOLDER_REGEX = /^(\d{4})\s*(?:회기|년)$/;
const DRIVE_LIST_PAGE_SIZE = 100;

export type FinanceVaultErrorCode =
  | 'VAULT_NOT_CONFIGURED'
  | 'VAULT_ACCESS_DENIED';

export class FinanceVaultAccessError extends Error {
  readonly code: FinanceVaultErrorCode;

  constructor(code: FinanceVaultErrorCode, message: string) {
    super(message);
    this.name = 'FinanceVaultAccessError';
    this.code = code;
  }
}

export interface FinanceDriveTargetContext {
  /** 재정 권한자(canManageFinance) 전용 Google Drive 보안 루트 폴더 ID */
  financeRootFolderId?: string;
  /** 공용 협업 루트 폴더 ID (회기 폴더 내 04_회계_결산 Shortcut 연결 및 레거시 이관용) */
  collabRootFolderId?: string;
  /** 활성 협업 회기명 (예: "2026 회기") */
  termName?: string;
  /** true이면 개인 드라이브 무음 폴백을 금지하고 재정 전용 볼트 바인딩을 강제한다. */
  requireSharedVault?: boolean;
}

const SHEET_NAMES = {
  LEDGER: '장부내역',
  MOKJANG: '목장현황',
  BUDGET_ITEMS: '예산안_항목',
  BUDGET_META: '예산안_문서정보',
  SETTINGS: '설정',
  DUES: '회비관리',
} as const;

const DUES_CARRYOVER_ROW_ID = '__DUES_CARRYOVER__';

/** 구글 시트 셀의 콤마 포함 문자열("2,000,000")도 안전하게 숫자로 변환한다. */
function parseSheetNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw ?? '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type GoogleSession = GoogleAuthSession;

export interface GoogleWorkspaceInfo {
  fiscalYear: number;
  rootFolderId: string;
  yearFolderId: string;
  yearFolderUrl: string;
  receiptFolderId: string;
  receiptFolderUrl: string;
  spreadsheetId: string;
  spreadsheetUrl: string;
  createdNewSpreadsheet: boolean;
  hasExistingData: boolean;
  migratedFromLegacyRoot?: boolean;
  remoteModifiedTime?: string;
}

export function getEffectiveGoogleClientId(settings?: AppSettings): string {
  const unified = loadUnifiedApiConfig();
  const settingsOverride = normalizeGoogleClientIdOverride(
    settings?.googleClientId
  );
  return settingsOverride || unified.googleClientId || BUILTIN_GOOGLE_CLIENT_ID;
}

export function loadGoogleSession(): GoogleSession | null {
  return loadStoredGoogleSession();
}

export function clearGoogleSession(): void {
  clearSharedGoogleSession({ revokeToken: true, clearLoginHint: false });
}

/**
 * Google OAuth 2.0 팝업 로그인을 실행하고 사용자 프로필과 액세스 토큰을 반환합니다.
 * 협업 허브와 공용 Google OAuth 세션(googleAuthSession)을 공유합니다.
 */
export async function signInWithGoogle(
  clientId: string,
  prompt: '' | 'select_account' | 'consent' = 'select_account',
  loginHint?: string
): Promise<GoogleSession> {
  return signInWithSharedGoogle({
    clientId,
    prompt,
    loginHint,
  });
}

/**
 * 구글 드라이브 스프레드시트의 최종 수정 시각(modifiedTime)과 휴지통 여부를 초경량 조회합니다.
 * (다른 기기 변경 감지 및 충돌 판단용)
 */
export async function getSpreadsheetModifiedTime(
  accessToken: string,
  spreadsheetId: string
): Promise<{ modifiedTime: string | null; trashed: boolean }> {
  const cleanId = spreadsheetId.trim();
  if (!cleanId) return { modifiedTime: null, trashed: false };

  const res = await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      cleanId
    )}?fields=modifiedTime,trashed&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
    accessToken
  );

  if (!res.ok) {
    return { modifiedTime: null, trashed: false };
  }

  const info = await res.json();
  return {
    modifiedTime:
      typeof info.modifiedTime === 'string' && info.modifiedTime
        ? info.modifiedTime
        : null,
    trashed: Boolean(info.trashed),
  };
}

async function googleApiFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  return googleAuthorizedFetch(url, accessToken, init);
}

function resolveFiscalTermFolderName(
  fiscalYear: number,
  preferredTermName?: string
): string {
  const trimmed = preferredTermName?.trim() || '';
  if (trimmed && trimmed.includes(String(fiscalYear))) {
    return trimmed;
  }
  return `${fiscalYear} 회기`;
}

async function resolveFinanceRootFolder(
  accessToken: string,
  targetContext?: FinanceDriveTargetContext
): Promise<{ id: string; url: string; isSharedVault: boolean }> {
  const requireSharedVault =
    targetContext?.requireSharedVault ?? IS_PRODUCTION_EDITION;
  const candidateVaultId =
    targetContext?.financeRootFolderId?.trim() ||
    getStoredFinanceVaultFolderId() ||
    '';

  if (requireSharedVault) {
    if (!candidateVaultId) {
      throw new FinanceVaultAccessError(
        'VAULT_NOT_CONFIGURED',
        '재정 전용 청년부 Google Drive 폴더가 아직 설정되지 않았습니다. 관리자(회장)가 [맞춤 설정 → 재정 전용 Drive]에서 폴더를 생성·연결해야 합니다.'
      );
    }

    const verified = await verifyDriveFolder(accessToken, candidateVaultId);
    if (!verified || (!verified.canEdit && !verified.canAddChildren)) {
      throw new FinanceVaultAccessError(
        'VAULT_ACCESS_DENIED',
        '재정 전용 청년부 Google Drive 폴더의 편집 권한이 없습니다. 관리자(회장)에게 [재정 Drive 권한 동기화]를 요청해 주세요.'
      );
    }

    return {
      id: verified.id,
      url: verified.url,
      isSharedVault: true,
    };
  }

  // 데모 에디션: 재정 볼트가 연결돼 있으면 우선 사용, 없으면 개인 테스트 폴더 허용
  if (candidateVaultId) {
    const verified = await verifyDriveFolder(accessToken, candidateVaultId);
    if (verified && (verified.canEdit || verified.canAddChildren)) {
      return {
        id: verified.id,
        url: verified.url,
        isSharedVault: true,
      };
    }
  }

  const demoRoot = await findOrCreateDriveFolder(
    accessToken,
    LEGACY_ROOT_FOLDER_NAME
  );
  return {
    id: demoRoot.id,
    url: demoRoot.url,
    isSharedVault: false,
  };
}

async function moveDriveFileToFolder(
  accessToken: string,
  fileId: string,
  targetParentId: string,
  removeParentId?: string
): Promise<boolean> {
  const removeClause = removeParentId
    ? `&removeParents=${encodeURIComponent(removeParentId)}`
    : '';
  try {
    const res = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?addParents=${encodeURIComponent(
        targetParentId
      )}${removeClause}&fields=id,parents&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      { method: 'PATCH' }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function findSpreadsheetInFolder(
  accessToken: string,
  parentFolderId: string
): Promise<{
  id: string;
  url: string;
  modifiedTime?: string;
} | null> {
  const q = `mimeType='${GOOGLE_SPREADSHEET_MIME}' and '${escapeDriveQueryLiteral(
    parentFolderId
  )}' in parents and trashed=false`;
  const listRes = await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=10`,
    accessToken
  );
  if (!listRes.ok) return null;
  const listData = await listRes.json();
  const first = Array.isArray(listData.files) ? listData.files[0] : null;
  if (!first?.id) return null;

  const id = String(first.id);
  return {
    id,
    url: String(first.webViewLink || '') || buildSpreadsheetUrl(id),
    modifiedTime:
      typeof first.modifiedTime === 'string' && first.modifiedTime
        ? first.modifiedTime
        : undefined,
  };
}

/**
 * 재정 전용 보안 볼트(또는 데모 폴더)에서 생성되어 있는 회계연도 목록을 조회합니다.
 * `{YYYY} 회기` 및 구버전 `{YYYY}년` 폴더를 모두 인식합니다.
 */
export async function listDriveFiscalYears(
  accessToken: string,
  targetContext?: FinanceDriveTargetContext
): Promise<number[]> {
  try {
    const rootFolder = await resolveFinanceRootFolder(accessToken, targetContext);
    const q = `'${escapeDriveQueryLiteral(rootFolder.id)}' in parents and trashed=false`;
    const res = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,mimeType)&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=${DRIVE_LIST_PAGE_SIZE}`,
      accessToken
    );
    if (!res.ok) return [];
    const data = await res.json();
    const years = new Set<number>();
    let hasLegacyRootSheet = false;

    for (const f of data.files || []) {
      if (f.mimeType === DRIVE_FOLDER_MIME && f.name) {
        const match = String(f.name).trim().match(FISCAL_TERM_FOLDER_REGEX);
        if (match?.[1]) {
          const y = Number(match[1]);
          if (isValidFiscalYear(y)) years.add(y);
        }
      } else if (f.mimeType === GOOGLE_SPREADSHEET_MIME) {
        hasLegacyRootSheet = true;
      }
    }

    if (hasLegacyRootSheet && years.size === 0) {
      years.add(DEFAULT_FISCAL_YEAR);
    }

    return Array.from(years).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

async function ensureAllSheetTabs(
  accessToken: string,
  spreadsheetId: string
): Promise<Map<string, number>> {
  const metaRes = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`,
    accessToken
  );
  if (!metaRes.ok) {
    throw new Error(`스프레드시트 탭 정보 조회 실패 (${metaRes.status})`);
  }

  const meta = await metaRes.json();
  const rowCountByTitle = new Map<string, number>();
  const existingTitles = new Set<string>();
  for (const s of (meta.sheets || []) as Array<{
    properties?: { title?: string; gridProperties?: { rowCount?: number } };
  }>) {
    const title = s.properties?.title || '';
    if (!title) continue;
    existingTitles.add(title);
    rowCountByTitle.set(title, s.properties?.gridProperties?.rowCount ?? 1000);
  }

  const requiredTitles = Object.values(SHEET_NAMES);
  const missingTitles = requiredTitles.filter((title) => !existingTitles.has(title));
  const requests = missingTitles.map((title) => ({
    addSheet: {
      properties: {
        title,
        gridProperties: { frozenRowCount: 1 },
      },
    },
  }));

  if (requests.length > 0) {
    await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      }
    );
    for (const title of missingTitles) {
      rowCountByTitle.set(title, 1000);
    }
  }

  return rowCountByTitle;
}

/**
 * 재정 전용 보안 볼트(`등주교회 청년부 회계 (재정전용)/{YYYY 회기}/04_회계_결산/`)에
 * 연도 전용 5개 시트 스프레드시트와 비공개 영수증 폴더(`영수증_증빙/`)를 원자적으로 준비합니다.
 * - 프로덕션 모드에서는 공용 재정 볼트가 없거나 권한이 없으면 개인 드라이브로 폴백하지 않고 명시 오류를 던집니다.
 * - 스프레드시트는 Drive API v3로 `04_회계_결산/` 내부에 직접 생성(Create-in-Parent)합니다.
 * - 구버전 경로(`청년부_회계_통합관리/{YYYY}년/`)에 남아 있는 시트·영수증 폴더가 있으면 무손실 이관합니다.
 */
export async function ensureGoogleWorkspace(
  accessToken: string,
  departmentName: string,
  fiscalYear = DEFAULT_FISCAL_YEAR,
  existingSpreadsheetId?: string,
  targetContext?: FinanceDriveTargetContext
): Promise<GoogleWorkspaceInfo> {
  const safeYear = isValidFiscalYear(fiscalYear)
    ? fiscalYear
    : DEFAULT_FISCAL_YEAR;
  const termFolderName = resolveFiscalTermFolderName(
    safeYear,
    targetContext?.termName
  );
  const rootFolder = await resolveFinanceRootFolder(accessToken, targetContext);

  // 공용 협업 회기 폴더에 `04_회계_결산` Shortcut을 멱등 동기화할 상위 폴더 조회
  const collabRootId =
    targetContext?.collabRootFolderId?.trim() ||
    getStoredWorkspaceFolderId() ||
    undefined;
  let collabTermFolderId: string | undefined;
  if (collabRootId && collabRootId !== rootFolder.id) {
    try {
      const verifiedCollabRoot = await verifyDriveFolder(
        accessToken,
        collabRootId
      );
      if (verifiedCollabRoot && verifiedCollabRoot.canAddChildren) {
        const collabTerm = await findOrCreateDriveFolder(
          accessToken,
          termFolderName,
          verifiedCollabRoot.id
        );
        collabTermFolderId = collabTerm.id;
      }
    } catch {
      // 공용 Shortcut 연결은 보조 기능이므로 실패해도 재정 볼트 프로비저닝은 계속 진행
    }
  }

  const ensuredSection = await ensureFinanceSectionFolder(accessToken, {
    financeRootFolderId: rootFolder.id,
    termName: termFolderName,
    collabTermFolderId,
  });
  const sectionFolder = ensuredSection.sectionFolder;

  // 레거시 이관 후보 폴더 목록 (구 통합 경로 `청년부_회계_통합관리/YYYY년` 및 루트 직하위 `YYYY년`)
  const legacyCandidateFolders: Array<{ id: string }> = [];
  const legacyYearInVault = await findDriveFolderOnly(
    accessToken,
    `${safeYear}년`,
    rootFolder.id
  );
  if (legacyYearInVault && legacyYearInVault.id !== sectionFolder.id) {
    legacyCandidateFolders.push({ id: legacyYearInVault.id });
  }
  if (collabRootId) {
    const legacyRootInCollab = await findDriveFolderOnly(
      accessToken,
      LEGACY_ROOT_FOLDER_NAME,
      collabRootId
    );
    if (legacyRootInCollab) {
      const legacyYearInCollab = await findDriveFolderOnly(
        accessToken,
        `${safeYear}년`,
        legacyRootInCollab.id
      );
      if (legacyYearInCollab) {
        legacyCandidateFolders.push({ id: legacyYearInCollab.id });
      }
      if (safeYear === DEFAULT_FISCAL_YEAR) {
        legacyCandidateFolders.push({ id: legacyRootInCollab.id });
      }
    }
  }

  let spreadsheetId = '';
  let spreadsheetUrl = '';
  let remoteModifiedTime: string | undefined;
  let createdNewSpreadsheet = false;
  let migratedFromLegacyRoot = false;

  // 1) 전달받은 기존 spreadsheetId가 유효하며 현재 `04_회계_결산/` 폴더 내부에 있는지 엄격 검증
  //    (과거 개인 드라이브 시트 ID가 캐시돼 있었더라도 재정 볼트로 자동 전환되도록 부모 일치 강제)
  if (existingSpreadsheetId?.trim()) {
    const checkRes = await googleApiFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        existingSpreadsheetId.trim()
      )}?fields=id,trashed,webViewLink,modifiedTime,parents&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    if (checkRes.ok) {
      const info = await checkRes.json();
      const parents: string[] = Array.isArray(info.parents) ? info.parents : [];
      if (info.id && !info.trashed && parents.includes(sectionFolder.id)) {
        spreadsheetId = String(info.id);
        spreadsheetUrl =
          String(info.webViewLink || '') || buildSpreadsheetUrl(spreadsheetId);
        if (typeof info.modifiedTime === 'string' && info.modifiedTime) {
          remoteModifiedTime = info.modifiedTime;
        }
      }
    }
  }

  // 2) 현재 `04_회계_결산/` 폴더 안에서 기존 스프레드시트 검색
  if (!spreadsheetId) {
    const foundInSection = await findSpreadsheetInFolder(
      accessToken,
      sectionFolder.id
    );
    if (foundInSection) {
      spreadsheetId = foundInSection.id;
      spreadsheetUrl = foundInSection.url;
      remoteModifiedTime = foundInSection.modifiedTime;
    }
  }

  // 3) 새 폴더가 비어 있으면 레거시 폴더(`청년부_회계_통합관리/YYYY년` 등)에서 무손실 이관 시도
  if (!spreadsheetId && legacyCandidateFolders.length > 0) {
    for (const candidate of legacyCandidateFolders) {
      const legacySheet = await findSpreadsheetInFolder(
        accessToken,
        candidate.id
      );
      if (!legacySheet) continue;
      const moved = await moveDriveFileToFolder(
        accessToken,
        legacySheet.id,
        sectionFolder.id,
        candidate.id
      );
      if (moved) {
        migratedFromLegacyRoot = true;
        spreadsheetId = legacySheet.id;
        spreadsheetUrl = legacySheet.url;
        remoteModifiedTime = legacySheet.modifiedTime;
        break;
      }
    }
  }

  // 4) `04_회계_결산/영수증_증빙/` 폴더 준비 (레거시 영수증 폴더가 있으면 무손실 이동)
  let receiptFolder = await findDriveFolderOnly(
    accessToken,
    RECEIPT_FOLDER_NAME,
    sectionFolder.id
  );
  if (!receiptFolder && legacyCandidateFolders.length > 0) {
    for (const candidate of legacyCandidateFolders) {
      const legacyReceipt = await findDriveFolderOnly(
        accessToken,
        RECEIPT_FOLDER_NAME,
        candidate.id
      );
      if (!legacyReceipt) continue;
      const moved = await moveDriveFileToFolder(
        accessToken,
        legacyReceipt.id,
        sectionFolder.id,
        candidate.id
      );
      if (moved) {
        migratedFromLegacyRoot = true;
        receiptFolder = legacyReceipt;
        break;
      }
    }
  }
  if (!receiptFolder) {
    receiptFolder = await findOrCreateDriveFolder(
      accessToken,
      RECEIPT_FOLDER_NAME,
      sectionFolder.id
    );
  }

  // 5) 시트가 없으면 `04_회계_결산/` 내부에 5개 시트 구성으로 원자적 직접 생성 (Create-in-Parent)
  if (!spreadsheetId) {
    const title = departmentName?.trim()
      ? `${safeYear}년 ${departmentName.trim()} 회계장부`
      : `${safeYear}년 ${DEFAULT_SPREADSHEET_TITLE}`;

    const created = await createSpreadsheetInFolder(accessToken, {
      title,
      parentFolderId: sectionFolder.id,
      sheetTitles: Object.values(SHEET_NAMES),
      locale: 'ko_KR',
      timeZone: 'Asia/Seoul',
      applyHeaderStyle: true,
    });
    spreadsheetId = created.id;
    spreadsheetUrl = created.url;
    remoteModifiedTime = created.modifiedTime;
    createdNewSpreadsheet = true;
  } else {
    const sheetRowCounts = await ensureAllSheetTabs(accessToken, spreadsheetId);
  }

  // 6) 기존 시트에 이미 저장된 행이 있는지 Fail-Closed로 엄격 확인
  //    (조회 실패 시 절대 false로 폴백하지 않아 기존 시트를 빈 시트로 오판·덮어쓰는 사고를 원천 차단)
  let hasExistingData = false;
  if (!createdNewSpreadsheet) {
    const ranges = [
      `${SHEET_NAMES.LEDGER}!A2:A3`,
      `${SHEET_NAMES.BUDGET_ITEMS}!A2:A3`,
      `${SHEET_NAMES.BUDGET_META}!A2:A3`,
      `${SHEET_NAMES.MOKJANG}!A2:A3`,
      `${SHEET_NAMES.DUES}!A2:A3`,
    ];
    const checkValRes = await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges
        .map((r) => `ranges=${encodeURIComponent(r)}`)
        .join('&')}`,
      accessToken
    );
    if (!checkValRes.ok) {
      throw new Error(
        `기존 회계 시트 상태 확인 실패 (HTTP ${checkValRes.status}). 데이터 보호를 위해 동기화를 중단했습니다.`
      );
    }
    const valData = await checkValRes.json();
    hasExistingData = (valData.valueRanges || []).some(
      (vr: { values?: unknown[][] }) =>
        Array.isArray(vr.values) && vr.values.length > 0
    );
  }

  if (!remoteModifiedTime && spreadsheetId) {
    try {
      const meta = await getSpreadsheetModifiedTime(accessToken, spreadsheetId);
      if (meta.modifiedTime) {
        remoteModifiedTime = meta.modifiedTime;
      }
    } catch {
      // 수정 시각 조회 실패 시 무시
    }
  }

  return {
    fiscalYear: safeYear,
    rootFolderId: rootFolder.id,
    yearFolderId: sectionFolder.id,
    yearFolderUrl: sectionFolder.url,
    receiptFolderId: receiptFolder.id,
    receiptFolderUrl: receiptFolder.url,
    spreadsheetId,
    spreadsheetUrl,
    createdNewSpreadsheet,
    hasExistingData,
    ...(migratedFromLegacyRoot ? { migratedFromLegacyRoot: true } : {}),
    remoteModifiedTime,
  };
}

/**
 * Google Drive 썸네일·뷰어 URL에서 파일 ID를 추출합니다.
 * Data URL이거나 드라이브 URL이 아니면 null을 반환합니다.
 */
export function extractDriveFileId(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;

  const isDriveHost =
    trimmed.includes('drive.google.com') ||
    trimmed.includes('googleusercontent.com');
  if (!isDriveHost) return null;

  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) return queryMatch[1];

  const filePathMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (filePathMatch?.[1]) return filePathMatch[1];

  const shortPathMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (shortPathMatch?.[1]) return shortPathMatch[1];

  return null;
}

/**
 * OAuth 액세스 토큰으로 Google Drive 원본 이미지 Blob을 직접 내려받습니다.
 * (썸네일 해상도 저하 및 Canvas CORS Tainted 오류를 원천 방지)
 */
export async function fetchDriveFileBlob(
  fileId: string,
  accessToken: string
): Promise<Blob> {
  const cleanId = fileId.trim();
  if (!cleanId) {
    throw new Error('유효한 Google Drive 파일 ID가 아닙니다.');
  }
  const res = await googleApiFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      cleanId
    )}?alt=media&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
    accessToken
  );
  if (!res.ok) {
    throw new Error(
      `Google Drive 원본 이미지 불러오기 실패 (${res.status})`
    );
  }
  return await res.blob();
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string } {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/data:(.*?);/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const isBase64 = parts[0].includes(';base64');
  const raw = isBase64 ? atob(parts[1]) : decodeURIComponent(parts[1]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  const ext = mimeType.includes('svg')
    ? 'svg'
    : mimeType.includes('png')
      ? 'png'
      : 'jpg';
  return { blob: new Blob([bytes], { type: mimeType }), ext };
}

async function uploadReceiptImageToDrive(
  accessToken: string,
  receiptFolderId: string,
  tx: Transaction | ProcessedTransaction,
  monthFolderCache: Map<string, string>
): Promise<{ thumbnailUrl: string; driveUrl: string }> {
  if (!tx.receiptImage || !tx.receiptImage.startsWith('data:image/')) {
    return {
      thumbnailUrl: tx.receiptImage || '',
      driveUrl: tx.receiptDriveUrl || '',
    };
  }

  const ym = (tx.date || new Date().toISOString().slice(0, 7)).slice(0, 7);
  let monthFolderId = monthFolderCache.get(ym);
  if (!monthFolderId) {
    const folder = await findOrCreateDriveFolder(
      accessToken,
      ym,
      receiptFolderId
    );
    monthFolderId = folder.id;
    monthFolderCache.set(ym, monthFolderId);
  }

  const { blob, ext } = dataUrlToBlob(tx.receiptImage);
  const cleanCat = (tx.category || '지출').replace(/[\\/:*?"<>|\s]/g, '');
  const ev = 'evidenceNo' in tx && tx.evidenceNo ? tx.evidenceNo : '#00';
  const fileName = `${tx.date}_${ev}_${cleanCat}_${tx.amount}원.${ext}`;

  const metadata = {
    name: fileName,
    parents: [monthFolderId],
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, fileName);

  const uploadRes = await googleApiFetch(
    `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
    accessToken,
    {
      method: 'POST',
      body: form,
    }
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(
      `영수증 Drive 업로드 실패 (${fileName}, HTTP ${uploadRes.status}): ${errText.slice(0, 120)}`
    );
  }

  const uploaded = await uploadRes.json();
  const fileId = typeof uploaded?.id === 'string' ? uploaded.id : '';
  if (!fileId) {
    throw new Error(`영수증 Drive 업로드 결과에서 파일 ID를 확인하지 못했습니다 (${fileName}).`);
  }

  // 업로드 직후 방금 만든 원본 Blob을 동일 출처 캐시에 즉시 워밍업 (iOS PWA 동기화 직후 엑박·깜빡임 방지)
  if (blob.size > 0) {
    primeDriveImageCache(fileId, blob);
  }

  // 재정 전용 보안 볼트의 ACL만 상속하도록 외부 전체 공개(type: 'anyone') 권한을 부여하지 않습니다.
  // 앱 내 영수증 표시·편집·인쇄는 OAuth Bearer 토큰 기반 fetchDriveFileBlob(alt=media)로 안전하게 로드됩니다.
  return {
    thumbnailUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w${DRIVE_THUMBNAIL_WIDTH_PX}`,
    driveUrl:
      uploaded.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
  };
}

/**
 * 모든 탭(장부·영수증·목장·연간예산안·수련회청구서·설정·영수증철 배치)의 데이터를
 * 구글 시트 5개 탭과 구글 드라이브 영수증 폴더에 일괄 백업합니다.
 */
export async function pushAllToGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  receiptFolderId: string,
  payload: {
    fiscalYear?: number;
    transactions: ProcessedTransaction[];
    budgets: BudgetsMap;
    mokjangs: MokjangGroup[];
    duesLedger?: DuesLedgerState;
    settings: AppSettings;
    receiptLayouts?: ReceiptBookLayoutsMap;
  }
): Promise<{
  updatedTransactions: Transaction[];
  syncedAt: string;
  remoteModifiedTime?: string;
}> {
  const sheetRowCounts = await ensureAllSheetTabs(accessToken, spreadsheetId);

  // 1) Base64 영수증 이미지를 구글 드라이브 월별 폴더에 업로드
  const monthFolderCache = new Map<string, string>();
  const uploadedTransactions: Transaction[] = [];
  const now = new Date().toISOString();

  for (const tx of payload.transactions) {
    const { evidenceNo, runningBalance: _rb, ...rawTx } = tx;
    if (tx.receiptImage && tx.receiptImage.startsWith('data:image/')) {
      const driveInfo = await uploadReceiptImageToDrive(
        accessToken,
        receiptFolderId,
        tx,
        monthFolderCache
      );
      uploadedTransactions.push({
        ...rawTx,
        receiptImage: driveInfo.thumbnailUrl,
        receiptDriveUrl: driveInfo.driveUrl,
      });
    } else {
      uploadedTransactions.push(rawTx);
    }
    void evidenceNo;
  }

  // 2) 5개 시트 표 데이터 생성
  const ledgerRows: (string | number)[][] = [
    [
      'ID',
      '일자',
      '구분',
      '회계계정',
      '1차구분(사역/수입원)',
      '2차세목',
      '목장ID',
      '목장지출구분',
      '사용처/내역명',
      '산출근거/메모',
      '금액',
      '결제수단',
      '증빙번호',
      '영수증이미지URL',
      '영수증드라이브링크',
      '생성일시',
      '수정일시',
      '영수증분할정보',
      '영수증메타',
      '3차분류',
    ],
    ...payload.transactions.map((tx, idx) => {
      const saved = uploadedTransactions[idx];
      return [
        saved.id,
        saved.date,
        saved.type,
        saved.account,
        saved.category,
        saved.subCategory || '',
        saved.mokjangId || '',
        saved.mokjangSubType || '',
        saved.title,
        saved.memo || '',
        Number(saved.amount) || 0,
        saved.paymentMethod || '체크카드',
        tx.evidenceNo || '',
        saved.receiptImage || '',
        saved.receiptDriveUrl || '',
        saved.createdAt || now,
        saved.updatedAt || saved.createdAt || now,
        saved.receiptEdit ? JSON.stringify(saved.receiptEdit) : '',
        saved.receiptMeta ? JSON.stringify(saved.receiptMeta) : '',
        saved.detailCategory || '',
      ];
    }),
  ];

  const mokjangRows: (string | number)[][] = [
    [
      '목장ID',
      '목장명',
      '담당목자',
      '인원수',
      '심방비예산',
      '회식비예산',
      '비고',
      '수정일시',
    ],
    ...payload.mokjangs.map((m) => [
      m.id,
      m.name,
      m.leaderName,
      Number(m.memberCount) || 1,
      Number(m.visitationBudget) || 0,
      Number(m.fellowshipBudget) || 0,
      m.note || '',
      m.updatedAt || '',
    ]),
  ];

  const activeFiscalYear = isValidFiscalYear(payload.fiscalYear)
    ? payload.fiscalYear
    : payload.budgets.annual_budget?.fiscalYear || DEFAULT_FISCAL_YEAR;
  const normalizedBudgets = normalizeBudgetsMap(
    payload.budgets,
    activeFiscalYear
  );

  const budgetItemRows: (string | number)[][] = [
    [
      '문서구분',
      '항목ID',
      '수입/지출',
      '1차구분',
      '2차세목',
      '설명',
      '산출식',
      '금액',
      '비고',
      '3차분류',
      '추후책정',
      '수정일시',
      '산출스펙',
    ],
  ];

  const budgetMetaRows: (string | number)[][] = [
    [
      '문서구분',
      '회계연도',
      '제목',
      '부제',
      '부서명',
      '사역/행사명',
      '일시/기간',
      '장소',
      '참석인원',
      '청구인',
      '직책',
      '청구일자',
      '자체부담금',
      '자체부담내역',
      '은행명',
      '계좌번호',
      '예금주',
      '하단문구',
      '교회지원계획',
    ],
  ];

  const docEntries: Array<{ key: string; doc: BudgetDocument }> = [
    { key: 'annual_budget', doc: normalizedBudgets.annual_budget },
    ...normalizedBudgets.claims.map((claimDoc, idx) => {
      const claimId = claimDoc.id?.trim() || `claim-${idx + 1}`;
      // 첫 기본 청구서(claim-1)는 구버전 시트 호환을 위해 'retreat_claim', 추가 청구서는 'retreat_claim:<id>' 사용
      const docKey =
        claimId === 'claim-1'
          ? 'retreat_claim'
          : `${CLAIM_DOC_KEY_PREFIX}${claimId}`;
      return { key: docKey, doc: claimDoc };
    }),
  ];

  docEntries.forEach(({ key, doc }) => {
    const metaPayload: Record<string, unknown> = {
      ...(doc.churchSupportPlan || {}),
    };
    if (doc.approvalLock?.locked) {
      metaPayload.__approvalLock = doc.approvalLock;
    }
    const cleanCategoryPlans = sanitizeCategoryBudgetPlansMap(
      doc.categoryBudgetPlans
    );
    if (cleanCategoryPlans) {
      metaPayload.__categoryBudgetPlans = cleanCategoryPlans;
    }
    if (doc.updatedAt) {
      metaPayload.__updatedAt = doc.updatedAt;
    }
    const serializedMetaExt =
      Object.keys(metaPayload).length > 0 ? JSON.stringify(metaPayload) : '';

    budgetMetaRows.push([
      key,
      Number(doc.fiscalYear) || activeFiscalYear,
      doc.title || '',
      doc.subtitle || '',
      doc.department || '',
      doc.eventName || '',
      doc.eventPeriod || '',
      doc.eventLocation || '',
      doc.participants || '',
      doc.proposerName || '',
      doc.proposerRole || '',
      doc.requestDate || '',
      Number(doc.selfBurdenAmount) || 0,
      doc.selfBurdenNote || '',
      doc.bankName || '',
      doc.accountNumber || '',
      doc.accountHolder || '',
      doc.purposeNote || '',
      serializedMetaExt,
    ]);

    doc.items.forEach((item) => {
      const serializedCalcSpec =
        item.calcSpec &&
        typeof item.calcSpec.unitPrice === 'number' &&
        Number.isFinite(item.calcSpec.unitPrice) &&
        item.calcSpec.unitPrice > 0
          ? JSON.stringify(item.calcSpec)
          : '';
      budgetItemRows.push([
        key,
        item.id,
        item.entryType || 'expense',
        item.category || '',
        item.subCategory || '',
        item.itemName || '',
        item.formula || '',
        item.isTbd ? 0 : Number(item.amount) || 0,
        item.note || (item.isTbd ? '추후책정' : ''),
        item.detailCategory || '',
        item.isTbd ? 'true' : '',
        item.updatedAt || '',
        serializedCalcSpec,
      ]);
    });
  });

  const safeSettings: Partial<AppSettings> = {
    departmentName: payload.settings.departmentName,
    authorName: payload.settings.authorName,
    authorRole: payload.settings.authorRole,
    approvalRoles: payload.settings.approvalRoles,
    showApprovalBox: payload.settings.showApprovalBox,
    syncCategoriesWithAnnualBudget:
      payload.settings.syncCategoriesWithAnnualBudget,
    customIncomeCategories: payload.settings.customIncomeCategories,
    customExpenseCategories: payload.settings.customExpenseCategories,
    isProductionMode: payload.settings.isProductionMode,
  };

  const settingRows: (string | number)[][] = [
    ['항목', '값', '수정일시'],
    ['fiscalYear', String(activeFiscalYear), now],
    ['departmentName', safeSettings.departmentName || '', now],
    ['authorName', safeSettings.authorName || '', now],
    ['authorRole', safeSettings.authorRole || '', now],
    ['approvalRoles', JSON.stringify(safeSettings.approvalRoles || []), now],
    ['showApprovalBox', String(Boolean(safeSettings.showApprovalBox)), now],
    [
      'syncCategoriesWithAnnualBudget',
      String(Boolean(safeSettings.syncCategoriesWithAnnualBudget)),
      now,
    ],
    [
      'customIncomeCategories',
      JSON.stringify(safeSettings.customIncomeCategories || []),
      now,
    ],
    [
      'customExpenseCategories',
      JSON.stringify(safeSettings.customExpenseCategories || []),
      now,
    ],
    ['isProductionMode', String(Boolean(safeSettings.isProductionMode)), now],
  ];

  // 월·계정 스코프별 영수증철 배치 행 추가 (셀 50,000자 제한 회피를 위해 행 분리 저장)
  const sanitizedLayouts = sanitizeReceiptLayoutsMap(payload.receiptLayouts);
  for (const [scopeKey, entry] of Object.entries(sanitizedLayouts)) {
    settingRows.push([
      `${RECEIPT_LAYOUT_SETTING_PREFIX}${scopeKey}`,
      JSON.stringify(entry),
      entry.updatedAt || now,
    ]);
  }

  // 회비관리 전용 시트 행 생성 (교회 장부와 완전 격리)
  const duesCarryover = Number(payload.duesLedger?.carryoverBalance) || 0;
  const duesEntries = payload.duesLedger?.entries || [];
  const duesUpdatedAt = payload.duesLedger?.updatedAt || now;
  const duesRows: (string | number)[][] = [
    [
      'ID',
      '일자',
      '구분',
      '내용(적요)',
      '입금자/사용처',
      '결제수단',
      '금액',
      '메모',
      '생성일시',
      '수정일시',
    ],
    [
      DUES_CARRYOVER_ROW_ID,
      `${activeFiscalYear}-01-01`,
      'carryover',
      '전기 이월 회비 잔액',
      '',
      '',
      duesCarryover,
      '',
      duesUpdatedAt,
      duesUpdatedAt,
    ],
    ...duesEntries.map((entry) => [
      entry.id,
      entry.date,
      entry.type,
      entry.title,
      entry.counterparty || '',
      entry.paymentMethod || '계좌이체',
      Number(entry.amount) || 0,
      entry.memo || '',
      entry.createdAt || now,
      entry.updatedAt || entry.createdAt || now,
    ]),
  ];

  // 3) 무손실 덮어쓰기: 먼저 6개 시트를 일괄 batchUpdate로 기록(빈 시트 틈 0ms)한 뒤,
  //    기존 행수보다 줄어든 꼬리 잔여 행(rows.length + 1 이하)만 후속 정리한다.
  const sheetWriteSpecs: Array<{ name: string; rows: (string | number)[][] }> = [
    { name: SHEET_NAMES.LEDGER, rows: ledgerRows },
    { name: SHEET_NAMES.MOKJANG, rows: mokjangRows },
    { name: SHEET_NAMES.BUDGET_ITEMS, rows: budgetItemRows },
    { name: SHEET_NAMES.BUDGET_META, rows: budgetMetaRows },
    { name: SHEET_NAMES.SETTINGS, rows: settingRows },
    { name: SHEET_NAMES.DUES, rows: duesRows },
  ];

  const updateRes = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: sheetWriteSpecs.map((spec) => ({
          range: `${spec.name}!A1`,
          values: spec.rows,
        })),
      }),
    }
  );

  if (!updateRes.ok) {
    const errText = await updateRes.text();
    throw new Error(
      `구글 시트 데이터 저장 실패 (${updateRes.status}): ${errText.slice(0, 120)}`
    );
  }

  // 삭제되어 줄어든 꼬리 잔여 행만 정밀 클리어 (실패하더라도 최신 데이터 1..N행은 이미 안전 기록됨)
  const tailClearRanges = sheetWriteSpecs
    .filter((spec) => {
      const maxRow = sheetRowCounts.get(spec.name) ?? 1000;
      return spec.rows.length < maxRow;
    })
    .map((spec) => `${spec.name}!A${spec.rows.length + 1}:Z`);

  if (tailClearRanges.length > 0) {
    try {
      await googleApiFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
        accessToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ranges: tailClearRanges }),
        }
      );
    } catch {
      // 꼬리 정리 일시 실패는 치명적이지 않으며 다음 동기화에서 자동 정리됨
    }
  }

  let remoteModifiedTime: string | undefined;
  try {
    const meta = await getSpreadsheetModifiedTime(accessToken, spreadsheetId);
    if (meta.modifiedTime) {
      remoteModifiedTime = meta.modifiedTime;
    }
  } catch {
    // 수정 시각 조회 실패 시 syncedAt으로 폴백 가능하도록 undefined 유지
  }

  return {
    updatedTransactions: uploadedTransactions,
    syncedAt: now,
    remoteModifiedTime,
  };
}

/**
 * 구글 시트 5개 탭에서 전체 데이터(장부·목장·연간예산안·수련회청구서·설정)를 읽어와 복원합니다.
 */
export async function pullAllFromGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  currentSettings: AppSettings,
  fiscalYear = DEFAULT_FISCAL_YEAR
): Promise<{
  transactions: Transaction[];
  mokjangs: MokjangGroup[];
  duesLedger: DuesLedgerState;
  budgets: BudgetsMap;
  settings: AppSettings;
  receiptLayouts: ReceiptBookLayoutsMap;
  remoteModifiedTime?: string;
}> {
  const sheetRowCounts = await ensureAllSheetTabs(accessToken, spreadsheetId);

  const ranges = [
    `${SHEET_NAMES.LEDGER}!A1:T`,
    `${SHEET_NAMES.MOKJANG}!A1:H`,
    `${SHEET_NAMES.BUDGET_ITEMS}!A1:M`,
    `${SHEET_NAMES.BUDGET_META}!A1:S`,
    `${SHEET_NAMES.SETTINGS}!A1:C`,
    `${SHEET_NAMES.DUES}!A1:J`,
  ];

  const [res, remoteMeta] = await Promise.all([
    googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges
        .map((r) => `ranges=${encodeURIComponent(r)}`)
        .join('&')}`,
      accessToken
    ),
    getSpreadsheetModifiedTime(accessToken, spreadsheetId).catch(() => ({
      modifiedTime: null,
      trashed: false,
    })),
  ]);

  if (!res.ok) {
    throw new Error(`구글 시트 데이터 불러오기 실패 (${res.status})`);
  }

  const remoteModifiedTime = remoteMeta.modifiedTime || undefined;

  const data = await res.json();
  const valueRanges = data.valueRanges || [];

  // 1) 장부내역 파싱
  const ledgerValues: string[][] = valueRanges[0]?.values || [];
  const transactions: Transaction[] = [];
  for (let i = 1; i < ledgerValues.length; i++) {
    const r = ledgerValues[i];
    if (!r || !r[0]) continue;
    const rawType = String(r[2] || 'expense');
    const type: TransactionType = rawType === 'income' ? 'income' : 'expense';
    const rawAcc = String(r[3] || 'general');
    const account: Exclude<AccountType, 'all'> =
      rawAcc === 'retreat' || rawAcc === 'mission' ? rawAcc : 'general';
    const rawSubType = String(r[7] || '');
    const mokjangSubType: MokjangExpenseSubType | undefined =
      rawSubType === 'visitation' || rawSubType === 'fellowship'
        ? rawSubType
        : undefined;

    let receiptEdit: ReceiptEditConfig | undefined;
    if (r[17]) {
      try {
        receiptEdit = sanitizeReceiptEditConfig(JSON.parse(String(r[17])));
      } catch {
        receiptEdit = undefined;
      }
    }

    let receiptMeta: ReceiptMetadata | undefined;
    if (r[18]) {
      try {
        receiptMeta = sanitizeReceiptMetadata(JSON.parse(String(r[18])));
      } catch {
        receiptMeta = undefined;
      }
    }

    transactions.push({
      id: String(r[0]),
      date: String(r[1] || new Date().toISOString().slice(0, 10)),
      type,
      account,
      category: String(r[4] || '기타운영비'),
      subCategory: r[5] ? String(r[5]) : undefined,
      detailCategory: r[19] ? String(r[19]) : undefined,
      mokjangId: r[6] ? String(r[6]) : undefined,
      mokjangSubType,
      title: String(r[8] || ''),
      memo: String(r[9] || ''),
      amount: parseSheetNumber(r[10]),
      paymentMethod: (String(r[11] || '체크카드') as PaymentMethod) || '체크카드',
      receiptImage: r[13] ? String(r[13]) : undefined,
      receiptDriveUrl: r[14] ? String(r[14]) : undefined,
      ...(receiptMeta ? { receiptMeta } : {}),
      ...(receiptEdit ? { receiptEdit } : {}),
      createdAt: String(r[15] || new Date().toISOString()),
      ...(r[16] ? { updatedAt: String(r[16]) } : {}),
    });
  }

  // 2) 목장현황 파싱
  const mokjangValues: string[][] = valueRanges[1]?.values || [];
  const mokjangs: MokjangGroup[] = [];
  for (let i = 1; i < mokjangValues.length; i++) {
    const r = mokjangValues[i];
    if (!r || !r[0]) continue;
    mokjangs.push({
      id: String(r[0]),
      name: String(r[1] || ''),
      leaderName: String(r[2] || ''),
      memberCount: parseSheetNumber(r[3]) || 1,
      visitationBudget: parseSheetNumber(r[4]),
      fellowshipBudget: parseSheetNumber(r[5]),
      note: String(r[6] || ''),
      ...(r[7] ? { updatedAt: String(r[7]).trim() } : {}),
    });
  }

  // 3) 예산안 문서정보 + 복수 특별예산 청구서 항목 파싱
  const itemValues: string[][] = valueRanges[2]?.values || [];
  const metaValues: string[][] = valueRanges[3]?.values || [];
  const safeYear = isValidFiscalYear(fiscalYear)
    ? fiscalYear
    : DEFAULT_FISCAL_YEAR;

  const annualDoc: BudgetDocument = createBlankAnnualBudgetDocument(
    safeYear,
    currentSettings.departmentName,
    currentSettings.authorName,
    currentSettings.authorRole
  );
  const claimMap = new Map<string, BudgetDocument>();

  const getOrCreateClaimDoc = (rawKey: string): BudgetDocument | null => {
    if (rawKey === 'retreat_claim') {
      let existing = claimMap.get('claim-1');
      if (!existing) {
        existing = createBlankClaimDocument(
          safeYear,
          currentSettings.departmentName,
          currentSettings.authorName,
          currentSettings.authorRole,
          { id: 'claim-1' }
        );
        claimMap.set('claim-1', existing);
      }
      return existing;
    }
    if (rawKey.startsWith(CLAIM_DOC_KEY_PREFIX)) {
      const claimId = rawKey.slice(CLAIM_DOC_KEY_PREFIX.length).trim();
      if (!claimId) return null;
      let existing = claimMap.get(claimId);
      if (!existing) {
        existing = createBlankClaimDocument(
          safeYear,
          currentSettings.departmentName,
          currentSettings.authorName,
          currentSettings.authorRole,
          { id: claimId }
        );
        claimMap.set(claimId, existing);
      }
      return existing;
    }
    return null;
  };

  for (let i = 1; i < metaValues.length; i++) {
    const r = metaValues[i];
    if (!r || !r[0]) continue;
    const rawKey = String(r[0]).trim();
    const target =
      rawKey === 'annual_budget' ? annualDoc : getOrCreateClaimDoc(rawKey);
    if (!target) continue;

    target.fiscalYear = Number(r[1]) || safeYear;
    target.title = String(r[2] || target.title);
    target.subtitle = String(r[3] || '');
    target.department = String(r[4] || '');
    target.eventName = String(r[5] || '');
    target.eventPeriod = String(r[6] || '');
    target.eventLocation = String(r[7] || '');
    target.participants = String(r[8] || '');
    target.proposerName = String(r[9] || '');
    target.proposerRole = String(r[10] || '');
    target.requestDate = String(r[11] || '');
    target.selfBurdenAmount = parseSheetNumber(r[12]);
    target.selfBurdenNote = String(r[13] || '');
    target.bankName = String(r[14] || '');
    target.accountNumber = String(r[15] || '');
    target.accountHolder = String(r[16] || '');
    target.purposeNote = String(r[17] || '');
    if (r[18]) {
      try {
        const parsedExt = JSON.parse(String(r[18]));
        if (parsedExt && typeof parsedExt === 'object') {
          const {
            __approvalLock,
            __updatedAt,
            __categoryBudgetPlans,
            ...restPlan
          } = parsedExt as Record<string, unknown>;
          if (typeof __updatedAt === 'string' && __updatedAt.trim()) {
            target.updatedAt = __updatedAt.trim();
          }
          const parsedCategoryPlans = sanitizeCategoryBudgetPlansMap(
            __categoryBudgetPlans
          );
          if (parsedCategoryPlans) {
            target.categoryBudgetPlans = parsedCategoryPlans;
          }
          if (
            __approvalLock &&
            typeof __approvalLock === 'object' &&
            Boolean((__approvalLock as { locked?: unknown }).locked)
          ) {
            const rawLock = __approvalLock as {
              locked?: unknown;
              lockedAt?: unknown;
              lockedBy?: unknown;
              lockedByRole?: unknown;
            };
            target.approvalLock = {
              locked: true,
              lockedAt:
                typeof rawLock.lockedAt === 'string' && rawLock.lockedAt
                  ? rawLock.lockedAt
                  : new Date().toISOString(),
              lockedBy:
                typeof rawLock.lockedBy === 'string' && rawLock.lockedBy.trim()
                  ? rawLock.lockedBy.trim()
                  : '회계',
              ...(typeof rawLock.lockedByRole === 'string' &&
              rawLock.lockedByRole.trim()
                ? { lockedByRole: rawLock.lockedByRole.trim() }
                : {}),
            };
          }
          if (Object.keys(restPlan).length > 0) {
            target.churchSupportPlan = restPlan;
          }
        }
      } catch {
        // 잘못된 JSON 무시
      }
    }
  }

  for (let i = 1; i < itemValues.length; i++) {
    const r = itemValues[i];
    if (!r || !r[0]) continue;
    const rawKey = String(r[0]).trim();
    const rawNote = String(r[8] || '');
    const rawAmount = parseSheetNumber(r[7]);
    const isTbd =
      String(r[10] || '').toLowerCase() === 'true' ||
      (rawAmount === 0 && rawNote.trim() === '추후책정');
    const itemUpdatedAt = r[11] ? String(r[11]).trim() : '';
    let parsedCalcSpec: BudgetLineItem['calcSpec'];
    if (r[12]) {
      try {
        const rawSpec = JSON.parse(String(r[12])) as Partial<{
          unitPrice: number;
          qty: number;
          qtyUnit: string;
          freq: number;
          freqUnit: string;
        }>;
        if (
          rawSpec &&
          typeof rawSpec === 'object' &&
          typeof rawSpec.unitPrice === 'number' &&
          Number.isFinite(rawSpec.unitPrice) &&
          rawSpec.unitPrice > 0
        ) {
          parsedCalcSpec = {
            unitPrice: Math.round(rawSpec.unitPrice),
            ...(typeof rawSpec.qty === 'number' &&
            Number.isFinite(rawSpec.qty) &&
            rawSpec.qty > 0
              ? { qty: rawSpec.qty }
              : {}),
            ...(typeof rawSpec.qtyUnit === 'string' && rawSpec.qtyUnit.trim()
              ? { qtyUnit: rawSpec.qtyUnit.trim() }
              : {}),
            ...(typeof rawSpec.freq === 'number' &&
            Number.isFinite(rawSpec.freq) &&
            rawSpec.freq > 0
              ? { freq: rawSpec.freq }
              : {}),
            ...(typeof rawSpec.freqUnit === 'string' &&
            rawSpec.freqUnit.trim()
              ? { freqUnit: rawSpec.freqUnit.trim() }
              : {}),
          };
        }
      } catch {
        parsedCalcSpec = undefined;
      }
    }
    const item: BudgetLineItem = {
      id: String(r[1] || `bg-${Date.now()}-${i}`),
      entryType: String(r[2]) === 'income' ? 'income' : 'expense',
      category: String(r[3] || ''),
      subCategory: r[4] ? String(r[4]) : undefined,
      detailCategory: r[9] ? String(r[9]) : undefined,
      itemName: String(r[5] || ''),
      formula: String(r[6] || ''),
      ...(parsedCalcSpec ? { calcSpec: parsedCalcSpec } : {}),
      amount: isTbd ? 0 : rawAmount,
      ...(isTbd ? { isTbd: true } : {}),
      note: rawNote,
      ...(itemUpdatedAt ? { updatedAt: itemUpdatedAt } : {}),
    };
    if (rawKey === 'annual_budget') {
      annualDoc.items.push(item);
    } else {
      const claimTarget = getOrCreateClaimDoc(rawKey);
      if (claimTarget) {
        claimTarget.items.push(item);
      }
    }
  }

  const parsedClaims = Array.from(claimMap.values());
  const defaultFallbackClaim = createBlankClaimDocument(
    safeYear,
    currentSettings.departmentName,
    currentSettings.authorName,
    currentSettings.authorRole,
    { id: 'claim-1' }
  );
  const resolvedBudgets = normalizeBudgetsMap(
    {
      annual_budget: annualDoc,
      claims: parsedClaims.length > 0 ? parsedClaims : [defaultFallbackClaim],
    },
    safeYear,
    annualDoc,
    defaultFallbackClaim
  );

  // 4) 설정 파싱 (로컬 전용 API 키·클라이언트 ID·시트 ID는 유지)
  const settingValues: string[][] = valueRanges[4]?.values || [];
  const nextSettings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...currentSettings,
  };
  const receiptLayouts: ReceiptBookLayoutsMap = {};

  for (let i = 1; i < settingValues.length; i++) {
    const r = settingValues[i];
    if (!r || !r[0]) continue;
    const k = String(r[0]);
    const v = String(r[1] ?? '');
    try {
      if (k.startsWith(RECEIPT_LAYOUT_SETTING_PREFIX) && v) {
        const scopeKey = k.slice(RECEIPT_LAYOUT_SETTING_PREFIX.length).trim();
        if (scopeKey) {
          const parsedEntry = sanitizeReceiptLayoutEntry(JSON.parse(v));
          if (parsedEntry) {
            receiptLayouts[scopeKey] = parsedEntry;
          }
        }
        continue;
      }
      if (k === 'departmentName' && v) nextSettings.departmentName = v;
      if (k === 'authorName' && v) nextSettings.authorName = v;
      if (k === 'authorRole' && v) nextSettings.authorRole = v;
      if (k === 'approvalRoles' && v) {
        const arr = JSON.parse(v);
        if (Array.isArray(arr) && arr.length === 4) {
          nextSettings.approvalRoles = arr as [string, string, string, string];
        }
      }
      if (k === 'showApprovalBox') nextSettings.showApprovalBox = v === 'true';
      if (k === 'syncCategoriesWithAnnualBudget') {
        nextSettings.syncCategoriesWithAnnualBudget = v === 'true';
      }
      if (k === 'customIncomeCategories' && v) {
        nextSettings.customIncomeCategories = JSON.parse(v);
      }
      if (k === 'customExpenseCategories' && v) {
        nextSettings.customExpenseCategories = JSON.parse(v);
      }
      if (k === 'isProductionMode') {
        nextSettings.isProductionMode = v === 'true';
      }
    } catch {
      // 잘못된 개별 설정 행은 무시
    }
  }

  // 5) 회비관리 전용 시트 파싱
  const duesValues: string[][] = valueRanges[5]?.values || [];
  let duesCarryoverBalance = 0;
  let duesCarryoverUpdatedAt = '';
  const duesEntries: DuesEntry[] = [];
  for (let i = 1; i < duesValues.length; i++) {
    const r = duesValues[i];
    if (!r || !r[0]) continue;
    const rowId = String(r[0]).trim();
    if (rowId === DUES_CARRYOVER_ROW_ID || String(r[2]) === 'carryover') {
      const parsedCarry = parseSheetNumber(r[6]);
      duesCarryoverBalance = Math.round(parsedCarry);
      if (r[9] || r[8]) {
        duesCarryoverUpdatedAt = String(r[9] || r[8]);
      }
      continue;
    }
    const pmRaw = String(r[5] || '계좌이체');
    const paymentMethod: PaymentMethod =
      pmRaw === '체크카드' ||
      pmRaw === '계좌이체' ||
      pmRaw === '현금' ||
      pmRaw === '개인선결제(청구)'
        ? pmRaw
        : '계좌이체';
    duesEntries.push({
      id: rowId,
      date: String(r[1] || `${safeYear}-01-01`),
      type: String(r[2]) === 'income' ? 'income' : 'expense',
      title: String(r[3] || ''),
      counterparty: r[4] ? String(r[4]) : undefined,
      paymentMethod,
      amount: parseSheetNumber(r[6]),
      memo: r[7] ? String(r[7]) : undefined,
      createdAt: String(r[8] || new Date().toISOString()),
      ...(r[9] ? { updatedAt: String(r[9]) } : {}),
    });
  }

  const duesLedger: DuesLedgerState = {
    fiscalYear: safeYear,
    carryoverBalance: duesCarryoverBalance,
    entries: duesEntries,
    updatedAt:
      duesCarryoverUpdatedAt ||
      remoteModifiedTime ||
      new Date().toISOString(),
  };

  return {
    transactions,
    mokjangs,
    duesLedger,
    budgets: resolvedBudgets,
    settings: {
      ...nextSettings,
      lastSyncedAt: new Date().toISOString(),
      ...(remoteModifiedTime
        ? { lastCloudModifiedTime: remoteModifiedTime }
        : {}),
    },
    receiptLayouts,
    remoteModifiedTime,
  };
}
