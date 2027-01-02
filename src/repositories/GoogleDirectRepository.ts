import {
  AppSnapshot,
  COLOR_TOKENS,
  Member,
  MemberStandingRole,
  NotificationLog,
} from '../types/domain';
import { buildDefaultTermPreset } from '../presets/defaultTermPreset';
import {
  captureWorkspaceFolderIdFromLocation,
  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
  DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
  extractWorkspaceFolderIdFromUrl,
  getStoredFinanceVaultFolderId,
  getStoredWorkspaceFolderId,
  setStoredFinanceVaultFolderId,
  setStoredWorkspaceFolderId,
} from '../utils/appEdition';
import {
  buildDriveFolderUrl,
  DRIVE_ALL_DRIVES_LIST_PARAMS,
  DRIVE_SUPPORTS_ALL_DRIVES_PARAM,
  findOrCreateDriveFolder,
  syncFolderAclPermissions,
  verifyDriveFolder as verifyDriveFolderDetailed,
} from '../utils/driveApiClient';
import {
  clearSharedGoogleSession,
  ensureChurchProxyStateKnown,
  ensureFreshGoogleSession,
  getStoredGoogleLoginHint,
  GoogleAuthSession,
  googleAuthorizedFetch,
  isChurchDriveProxyReady,
  loadStoredGoogleSession,
  signInWithSharedGoogle,
  wasLastServerAuthTransientError,
} from '../utils/googleAuthSession';
import {
  fetchAdminAccessRequests,
  fetchMyAccessStatus,
  registerWorkspaceMeta,
  submitMyAccessRequest,
  updateAdminAccessRequests,
} from '../utils/accessRequestClient';
import {
  DRIVE_FOLDER_MIME,
  ensureStandardDriveHierarchy,
  escapeDriveQueryLiteral,
} from '../utils/driveHierarchyProvisioner';
import { isSystemChurchMember } from '../utils/orgChartDisplay';
import {
  getMemberEffectiveCapabilities,
  isPlaceholderMemberEmail,
  normalizePersonNameForMatch,
} from '../utils/permissions';
import { normalizeLegacyExecEvents } from '../utils/planTagEngine';
import { createId } from '../utils/scheduleEngine';
import { mergeSnapshotsThreeWay } from '../utils/snapshotMergeEngine';
import {
  getCurrentPushEndpoint,
  registerPushSubscriptionOnServer,
  sendWebPushViaServer,
  unregisterPushSubscriptionOnServer,
} from '../utils/webPushClient';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  ApproveAccessRequestsResult,
  AuthSession,
  CachedBootstrapData,
  CloudBootOutcome,
  CloudSyncState,
  CloudWorkspaceStatus,
  ConnectWorkspaceFolderResult,
  DataRepository,
  DispatchReminderPayload,
  DispatchReminderResult,
  DriveHierarchyFolderKey,
  DriveHierarchyLinks,
  EnsureFinanceVaultResult,
  PendingAccessState,
  PendingGoogleProfile,
  PullLatestResult,
  RefreshAccessStatusResult,
  RememberedAccountInfo,
  RemoteUpdateCheckResult,
  SyncFinancePermissionsResult,
  SyncWorkspacePermissionsResult,
} from './DataRepository';

const SNAPSHOT_CACHE_KEY = 'youth_event_collab_google_direct_v1';
const SYNCED_BASE_STORAGE_KEY = 'youth_event_collab_google_direct_base_v1';
const CLOUD_META_STORAGE_KEY = 'youth_event_collab_google_direct_meta_v1';
const SNAPSHOT_FILE_NAME = 'collab_snapshot.json';
const SNAPSHOT_MIME = 'application/json';
const WORKSPACE_SNAPSHOT_API_ENDPOINT = '/api/workspace/snapshot';
const CHURCH_MASTER_OWNER_EMAIL = 'deungjugyohoe@gmail.com';
const MAX_CANDIDATE_FOLDERS_TO_INSPECT = 5;
const MAX_NOTIFICATION_LOGS = 200;
const REQUIRED_COLLAB_HIERARCHY_KEYS: readonly DriveHierarchyFolderKey[] = [
  'term',
  '01_월례회_자료',
  '02_공통_연간자료',
  '03_행사별_TF',
];

export const GOOGLE_DIRECT_STATUS_CHANGED_EVENT =
  'deungju-google-direct-status-changed';
export const GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT =
  'deungju-google-direct-snapshot-merged';

export interface GoogleDirectMergedEventDetail {
  snapshot: AppSnapshot;
  conflictedEntities: number;
}

interface CloudWorkspaceMeta {
  rootFolderId?: string;
  rootFolderUrl?: string;
  rootFolderOwnerEmail?: string;
  rootFolderOwnedByMe?: boolean;
  financeRootFolderId?: string;
  financeRootFolderUrl?: string;
  financeRootFolderOwnerEmail?: string;
  financeRootFolderOwnedByMe?: boolean;
  hasFinanceDriveAccess?: boolean;
  snapshotFileId?: string;
  lastSyncedAt?: string;
  remoteModifiedTime?: string;
  hierarchyTermName?: string;
  hierarchyRootFolderId?: string;
  hierarchyFinanceRootFolderId?: string;
  hierarchyLinks?: DriveHierarchyLinks;
}

interface DriveFolderRef {
  id: string;
  name: string;
  webViewLink: string;
}

interface DriveSnapshotFileRef {
  id: string;
  modifiedTime?: string;
}

function isValidEmailAddress(value: string): boolean {
  const clean = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/**
 * 실사용(production) 클린 스타트용 초기 AppSnapshot을 생성한다.
 * 데모 시드(2026 테스트 프리셋)를 일절 포함하지 않으며,
 * foundingGoogleUser가 주어지면 최초 개설자를 '회장'(전체 관리+회계 권한)으로 자동 등록한다.
 */
export function createCleanProductionSnapshot(foundingGoogleUser?: {
  email: string;
  name: string;
}): AppSnapshot {
  const now = new Date();
  const year = now.getFullYear();
  const nowIso = now.toISOString();
  const workspaceId = createId('ws');
  const termId = createId('term');
  const preset = buildDefaultTermPreset(termId);

  const members: Member[] = [];
  const memberStandingRoles: MemberStandingRole[] = [];

  if (foundingGoogleUser?.email?.trim()) {
    const cleanEmail = foundingGoogleUser.email.trim().toLowerCase();
    const cleanName = foundingGoogleUser.name?.trim() || cleanEmail.split('@')[0] || '관리자';
    const founderMember: Member = {
      id: createId('mem'),
      workspaceId,
      name: cleanName,
      email: cleanEmail,
      avatarColor: COLOR_TOKENS[0],
      icalToken: `ical_${createId('tok')}`,
      pushEnabled: false,
      joinedAt: nowIso,
    };
    members.push(founderMember);

    const adminRole =
      preset.standingRoles.find(
        (role) => role.capabilities.canManageTerm && role.capabilities.canManageFinance
      ) || preset.standingRoles[0];

    if (adminRole) {
      memberStandingRoles.push({
        id: createId('msr'),
        termId,
        memberId: founderMember.id,
        standingRoleId: adminRole.id,
      });
    }
  }

  return {
    workspace: {
      id: workspaceId,
      name: '등주교회 청년부',
      subtitle: '행사 협업 · 회계 통합 허브',
      driveRootFolderName: DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      createdAt: nowIso,
    },
    members,
    inviteCodes: [
      {
        id: createId('inv'),
        workspaceId,
        code: `YOUTH${year}`,
        label: `${year} 회기 청년부 리더십 초대 코드`,
        isActive: true,
        createdAt: nowIso,
      },
    ],
    terms: [
      {
        id: termId,
        workspaceId,
        name: `${year} 회기`,
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
        advisoryTfCount: 2,
        isActive: true,
      },
    ],
    standingRoles: preset.standingRoles,
    tfRoles: preset.tfRoles,
    phases: preset.phases,
    memberStandingRoles,
    events: [],
    tfAssignments: [],
    tasks: [],
    taskComments: [],
    notificationRules: [],
    notificationLogs: [],
    eventTemplates: preset.eventTemplates,
    driveFiles: [],
    driveFolders: [],
    driveFolderPermissions: [],
    rotationSchedules: [],
    meetingNotes: [],
  };
}

function hydrateSnapshot(
  raw: Partial<AppSnapshot> | null | undefined,
  rootFolderUrl?: string
): AppSnapshot {
  if (!raw || !raw.workspace || !Array.isArray(raw.terms) || raw.terms.length === 0) {
    const clean = createCleanProductionSnapshot();
    return rootFolderUrl
      ? {
          ...clean,
          workspace: {
            ...clean.workspace,
            driveRootFolderUrl: rootFolderUrl,
          },
        }
      : clean;
  }

  return normalizeLegacyExecEvents({
    workspace: {
      ...raw.workspace,
      driveRootFolderName:
        raw.workspace.driveRootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      driveRootFolderUrl: rootFolderUrl || raw.workspace.driveRootFolderUrl,
    },
    members: Array.isArray(raw.members) ? raw.members : [],
    inviteCodes: Array.isArray(raw.inviteCodes) ? raw.inviteCodes : [],
    terms: raw.terms,
    standingRoles: Array.isArray(raw.standingRoles) ? raw.standingRoles : [],
    tfRoles: Array.isArray(raw.tfRoles) ? raw.tfRoles : [],
    phases: Array.isArray(raw.phases) ? raw.phases : [],
    memberStandingRoles: Array.isArray(raw.memberStandingRoles)
      ? raw.memberStandingRoles
      : [],
    events: Array.isArray(raw.events) ? raw.events : [],
    tfAssignments: Array.isArray(raw.tfAssignments) ? raw.tfAssignments : [],
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    taskComments: Array.isArray(raw.taskComments) ? raw.taskComments : [],
    notificationRules: Array.isArray(raw.notificationRules)
      ? raw.notificationRules
      : [],
    notificationLogs: Array.isArray(raw.notificationLogs) ? raw.notificationLogs : [],
    eventTemplates: Array.isArray(raw.eventTemplates) ? raw.eventTemplates : [],
    driveFiles: Array.isArray(raw.driveFiles) ? raw.driveFiles : [],
    driveFolders: Array.isArray(raw.driveFolders) ? raw.driveFolders : [],
    driveFolderPermissions: Array.isArray(raw.driveFolderPermissions)
      ? raw.driveFolderPermissions
      : [],
    rotationSchedules: Array.isArray(raw.rotationSchedules)
      ? raw.rotationSchedules
      : [],
    meetingNotes: Array.isArray(raw.meetingNotes) ? raw.meetingNotes : [],
    ministryBudgetPolicy: raw.ministryBudgetPolicy,
    orgChart: raw.orgChart,
    ...(raw.bylaws ? { bylaws: raw.bylaws } : {}),
    ...(raw.mokjangFinanceByYear
      ? { mokjangFinanceByYear: raw.mokjangFinanceByYear }
      : {}),
    ...(Array.isArray(raw.dayRunSheetItems)
      ? { dayRunSheetItems: raw.dayRunSheetItems }
      : {}),
    ...(Array.isArray(raw.runSheetRoutinePresets)
      ? { runSheetRoutinePresets: raw.runSheetRoutinePresets }
      : {}),
  });
}

/**
 * Option B 서버리스 실서비스용 Google Drive 기반 DataRepository.
 * - 공용 Google Drive 폴더(`등주교회 청년부 행사 허브` 또는 ?folder=<id>)에
 *   `collab_snapshot.json`을 단일 진실 원천(SSOT)으로 저장한다.
 * - 각 임원·목자·리더는 본인 개인 Google 계정으로 로그인하며,
 *   공용 폴더 편집 권한을 공유받아 동일한 데이터를 공동 관리한다.
 */
export class GoogleDirectRepository implements DataRepository {
  readonly mode = 'google_direct' as const;

  private syncState: CloudSyncState = 'idle';
  private lastError?: string;
  private pendingGoogleProfile: PendingGoogleProfile | null = null;
  private pendingAccessState: PendingAccessState | null = null;
  private pendingAccessCount = 0;
  private evaluatedAccessToken: string | null = null;
  private hasHydratedFromDriveThisRun = false;
  /** 부팅 직후 loadSnapshot() 재파싱을 생략하기 위한 인메모리 최신 스냅샷 */
  private inMemorySnapshot: AppSnapshot | null = null;
  /** 마지막으로 Drive와 동기화된 기준 스냅샷 (3-Way 자동 병합용 Base, 충돌 시 지연 파싱) */
  private lastSyncedBaseSnapshot: AppSnapshot | null = null;
  private lastSyncedBaseRaw: string | null = null;
  private pendingSaveSnapshot: AppSnapshot | null = null;
  private activeSavePromise: Promise<void> | null = null;
  private inFlightHierarchyByKey = new Map<
    string,
    Promise<DriveHierarchyLinks | null>
  >();

  constructor() {
    // 앱 최초 기동 시 ?folder=<id> 공유 링크 파라미터가 있으면 자동 저장
    captureWorkspaceFolderIdFromLocation();
  }

  private notifyStatusChanged(): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(GOOGLE_DIRECT_STATUS_CHANGED_EVENT));
    }
  }

  private notifySnapshotMerged(detail: GoogleDirectMergedEventDetail): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<GoogleDirectMergedEventDetail>(
          GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT,
          { detail }
        )
      );
    }
  }

  private updateSyncedBase(
    snapshot: AppSnapshot,
    preSerialized?: string | null
  ): void {
    let serialized: string | null = null;
    if (typeof preSerialized === 'string' && preSerialized.length > 0) {
      serialized = preSerialized;
      this.lastSyncedBaseRaw = preSerialized;
      this.lastSyncedBaseSnapshot = null;
    } else {
      try {
        serialized = JSON.stringify(snapshot);
        this.lastSyncedBaseRaw = serialized;
        this.lastSyncedBaseSnapshot = null;
      } catch {
        this.lastSyncedBaseRaw = null;
        this.lastSyncedBaseSnapshot = snapshot;
      }
    }
    if (serialized && typeof window !== 'undefined') {
      try {
        localStorage.setItem(SYNCED_BASE_STORAGE_KEY, serialized);
      } catch {
        // 스토리지 용량 초과 시 인메모리 base만 유지
      }
    }
  }

  private getSyncedBaseSnapshot(): AppSnapshot | null {
    if (this.lastSyncedBaseSnapshot) {
      return this.lastSyncedBaseSnapshot;
    }
    if (!this.lastSyncedBaseRaw && typeof window !== 'undefined') {
      try {
        const persisted = localStorage.getItem(SYNCED_BASE_STORAGE_KEY);
        if (persisted) {
          this.lastSyncedBaseRaw = persisted;
        }
      } catch {
        // 스토리지 예외 무시
      }
    }
    if (this.lastSyncedBaseRaw) {
      try {
        const parsed = JSON.parse(this.lastSyncedBaseRaw) as AppSnapshot;
        this.lastSyncedBaseSnapshot = parsed;
        return parsed;
      } catch {
        this.lastSyncedBaseRaw = null;
      }
    }
    return null;
  }

  private async fetchSnapshotFileMetaById(
    accessToken: string,
    fileId: string
  ): Promise<DriveSnapshotFileRef | null> {
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?fields=id,name,modifiedTime,trashed&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken
    );
    if (!res.ok) return null;
    const info = await res.json().catch(() => null);
    if (!info?.id || info.trashed) return null;
    return {
      id: String(info.id),
      modifiedTime:
        typeof info.modifiedTime === 'string' && info.modifiedTime
          ? info.modifiedTime
          : undefined,
    };
  }

  private async fetchSnapshotModifiedTime(
    accessToken: string,
    snapshotFileId: string
  ): Promise<{ modifiedTime: string | null; trashed: boolean } | null> {
    try {
      const res = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          snapshotFileId
        )}?fields=modifiedTime,trashed&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
        accessToken
      );
      if (!res.ok) return null;
      const info = await res.json();
      return {
        modifiedTime:
          typeof info.modifiedTime === 'string' && info.modifiedTime
            ? info.modifiedTime
            : null,
        trashed: Boolean(info.trashed),
      };
    } catch {
      return null;
    }
  }

  private setSyncStatus(state: CloudSyncState, error?: string): void {
    this.syncState = state;
    this.lastError = error;
    this.notifyStatusChanged();
  }

  private readMeta(): CloudWorkspaceMeta {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(CLOUD_META_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as CloudWorkspaceMeta;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeMeta(patch: Partial<CloudWorkspaceMeta>): CloudWorkspaceMeta {
    const next: CloudWorkspaceMeta = {
      ...this.readMeta(),
      ...patch,
    };
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(CLOUD_META_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 스토리지 예외 무시
      }
    }
    this.notifyStatusChanged();
    return next;
  }

  private readRawCachedSnapshotString(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      return localStorage.getItem(SNAPSHOT_CACHE_KEY);
    } catch {
      return null;
    }
  }

  private readCachedSnapshot(): AppSnapshot | null {
    const raw = this.readRawCachedSnapshotString();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<AppSnapshot>;
      const meta = this.readMeta();
      return hydrateSnapshot(parsed, meta.rootFolderUrl);
    } catch {
      return null;
    }
  }

  private writeCachedSnapshot(snapshot: AppSnapshot): string | null {
    this.inMemorySnapshot = snapshot;
    if (typeof window === 'undefined') return null;
    try {
      const serialized = JSON.stringify(snapshot);
      localStorage.setItem(SNAPSHOT_CACHE_KEY, serialized);
      return serialized;
    } catch {
      // private mode 등 스토리지 예외 무시
      return null;
    }
  }

  private clearCachedSnapshot(): void {
    this.inMemorySnapshot = null;
    this.lastSyncedBaseSnapshot = null;
    this.lastSyncedBaseRaw = null;
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(SNAPSHOT_CACHE_KEY);
      localStorage.removeItem(SYNCED_BASE_STORAGE_KEY);
    } catch {
      // 스토리지 예외 무시
    }
  }

  /**
   * SWR 즉시 부팅용 동기 부트스트랩 캐시 조회.
   * 기존 승인 기기 증거(`rootFolderId` + `lastSyncedAt`), 멤버 목록이 있는 로컬 스냅샷,
   * 저장된 로그인 힌트 이메일의 멤버 일치를 모두 검증한 경우에만 즉시 반환한다.
   */
  getCachedBootstrap(): CachedBootstrapData | null {
    if (typeof window === 'undefined' || this.pendingAccessState) {
      return null;
    }

    const meta = this.readMeta();
    if (!meta.rootFolderId?.trim() || !meta.lastSyncedAt?.trim()) {
      return null;
    }

    const loginHint = getStoredGoogleLoginHint().trim().toLowerCase();
    if (!loginHint) {
      return null;
    }

    const raw = this.readRawCachedSnapshotString();
    if (!raw) {
      return null;
    }

    let cached: AppSnapshot;
    try {
      const parsed = JSON.parse(raw) as Partial<AppSnapshot>;
      cached = hydrateSnapshot(parsed, meta.rootFolderUrl);
    } catch {
      return null;
    }

    if (!cached.members || cached.members.length === 0) {
      return null;
    }

    const matchedMember = cached.members.find(
      (m) => m.email.trim().toLowerCase() === loginHint
    );
    if (!matchedMember) {
      return null;
    }

    this.inMemorySnapshot = cached;
    if (!this.lastSyncedBaseRaw && !this.lastSyncedBaseSnapshot) {
      this.lastSyncedBaseRaw = raw;
    }

    return {
      session: {
        mode: this.mode,
        memberId: matchedMember.id,
        email: matchedMember.email,
        name: matchedMember.name,
      },
      snapshot: cached,
    };
  }

  private async verifyDriveFolder(
    accessToken: string,
    folderId: string
  ): Promise<DriveFolderRef | null> {
    const verified = await verifyDriveFolderDetailed(accessToken, folderId);
    if (!verified) return null;
    return {
      id: verified.id,
      name: verified.name || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      webViewLink: verified.url,
    };
  }

  private async findSnapshotFileInFolder(
    accessToken: string,
    folderId: string
  ): Promise<DriveSnapshotFileRef | null> {
    const q = `'${escapeDriveQueryLiteral(
      folderId
    )}' in parents and name='${escapeDriveQueryLiteral(
      SNAPSHOT_FILE_NAME
    )}' and trashed=false`;
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=5`,
      accessToken
    );
    if (!res.ok) return null;
    const data = await res.json();
    const first = Array.isArray(data.files) ? data.files[0] : null;
    if (!first?.id) return null;
    return {
      id: String(first.id),
      modifiedTime:
        typeof first.modifiedTime === 'string' ? first.modifiedTime : undefined,
    };
  }

  private async resolveOrCreateRootFolder(
    accessToken: string,
    preferredName = DEFAULT_WORKSPACE_ROOT_FOLDER_NAME
  ): Promise<DriveFolderRef> {
    const meta = this.readMeta();
    const pinnedFolderId =
      captureWorkspaceFolderIdFromLocation() ||
      getStoredWorkspaceFolderId() ||
      meta.rootFolderId;

    if (pinnedFolderId) {
      const verified = await this.verifyDriveFolder(accessToken, pinnedFolderId);
      if (verified) {
        setStoredWorkspaceFolderId(verified.id);
        this.writeMeta({
          rootFolderId: verified.id,
          rootFolderUrl: verified.webViewLink,
        });
        return verified;
      }
    }

    // 내 드라이브 + 공유 문서함 + 공유 드라이브 전체에서 워크스페이스 폴더 검색
    const escapedName = escapeDriveQueryLiteral(preferredName);
    const q = `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapedName}' and trashed=false`;
    const listRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,webViewLink,ownedByMe,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=20`,
      accessToken
    );

    if (listRes.ok) {
      const listData = await listRes.json();
      const candidates: DriveFolderRef[] = (Array.isArray(listData.files)
        ? listData.files
        : []
      ).map((f: { id: string; name?: string; webViewLink?: string }) => ({
        id: String(f.id),
        name: String(f.name || preferredName),
        webViewLink:
          String(f.webViewLink || '') ||
          `https://drive.google.com/drive/folders/${f.id}`,
      }));

      if (candidates.length > 0) {
        // 여러 폴더 중 실제 collab_snapshot.json을 보유한 폴더를 최우선 선택
        for (const candidate of candidates.slice(0, MAX_CANDIDATE_FOLDERS_TO_INSPECT)) {
          const existingSnap = await this.findSnapshotFileInFolder(
            accessToken,
            candidate.id
          );
          if (existingSnap) {
            setStoredWorkspaceFolderId(candidate.id);
            this.writeMeta({
              rootFolderId: candidate.id,
              rootFolderUrl: candidate.webViewLink,
              snapshotFileId: existingSnap.id,
            });
            return candidate;
          }
        }

        const chosen = candidates[0];
        setStoredWorkspaceFolderId(chosen.id);
        this.writeMeta({
          rootFolderId: chosen.id,
          rootFolderUrl: chosen.webViewLink,
        });
        return chosen;
      }
    }

    // 기존 폴더가 전혀 없으면 새 공용 워크스페이스 폴더 생성
    const createRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: preferredName,
          mimeType: DRIVE_FOLDER_MIME,
        }),
      }
    );

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(
        `Google Drive 워크스페이스 폴더 생성 실패 (${createRes.status}): ${errText.slice(0, 140)}`
      );
    }

    const created = await createRes.json();
    const folder: DriveFolderRef = {
      id: String(created.id),
      name: String(created.name || preferredName),
      webViewLink:
        String(created.webViewLink || '') ||
        `https://drive.google.com/drive/folders/${created.id}`,
    };

    setStoredWorkspaceFolderId(folder.id);
    this.writeMeta({
      rootFolderId: folder.id,
      rootFolderUrl: folder.webViewLink,
      snapshotFileId: undefined,
    });
    return folder;
  }

  private async downloadSnapshotFromDrive(
    accessToken: string,
    fileId: string,
    rootFolderUrl?: string
  ): Promise<AppSnapshot> {
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?alt=media&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken
    );
    if (!res.ok) {
      throw new Error(`워크스페이스 데이터 읽기 실패 (HTTP ${res.status})`);
    }
    const parsed = (await res.json()) as Partial<AppSnapshot>;
    return hydrateSnapshot(parsed, rootFolderUrl);
  }

  private async uploadSnapshotToDrive(
    accessToken: string,
    folderId: string,
    snapshot: AppSnapshot,
    existingFileId?: string
  ): Promise<DriveSnapshotFileRef> {
    const serialized = JSON.stringify(snapshot);

    if (existingFileId) {
      const updateRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
          existingFileId
        )}?uploadType=media&fields=id,modifiedTime&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': `${SNAPSHOT_MIME}; charset=UTF-8` },
          body: serialized,
        }
      );

      if (updateRes.ok) {
        const updated = await updateRes.json();
        return {
          id: String(updated.id || existingFileId),
          modifiedTime:
            typeof updated.modifiedTime === 'string'
              ? updated.modifiedTime
              : undefined,
        };
      }

      if (updateRes.status !== 404) {
        const errText = await updateRes.text().catch(() => '');
        throw new Error(
          `Google Drive 저장 실패 (HTTP ${updateRes.status}): ${errText.slice(0, 140)}`
        );
      }
    }

    // 신규 생성 (multipart upload)
    const boundary = `deungju_snap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const metadataPart = JSON.stringify({
      name: SNAPSHOT_FILE_NAME,
      mimeType: SNAPSHOT_MIME,
      parents: [folderId],
    });
    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadataPart,
      `--${boundary}`,
      `Content-Type: ${SNAPSHOT_MIME}; charset=UTF-8`,
      '',
      serialized,
      `--${boundary}--`,
      '',
    ].join('\r\n');

    const createRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      }
    );

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(
        `Google Drive 초기 데이터 생성 실패 (HTTP ${createRes.status}): ${errText.slice(0, 140)}`
      );
    }

    const created = await createRes.json();
    return {
      id: String(created.id),
      modifiedTime:
        typeof created.modifiedTime === 'string' ? created.modifiedTime : undefined,
    };
  }

  private async syncWorkspaceFromDrive(
    googleSession: GoogleAuthSession,
    options?: {
      allowFoundingAutoRegister?: boolean;
      forceFolder?: DriveFolderRef;
      serverFinanceRootFolderId?: string;
      serverFinanceRootFolderUrl?: string;
      serverHasFinanceDriveAccess?: boolean;
    }
  ): Promise<AppSnapshot> {
    const allowAutoRegister = options?.allowFoundingAutoRegister ?? true;
    this.setSyncStatus('syncing');

    try {
      await ensureChurchProxyStateKnown();
      if (isChurchDriveProxyReady()) {
        return await this.syncWorkspaceViaServerSnapshot(
          googleSession,
          options
        );
      }

      const prevMeta = this.readMeta();
      const folder =
        options?.forceFolder ||
        (await this.resolveOrCreateRootFolder(googleSession.accessToken));
      const isSameRootFolder = prevMeta.rootFolderId === folder.id;

      let snapRef: DriveSnapshotFileRef | null = null;
      if (isSameRootFolder && prevMeta.snapshotFileId) {
        snapRef = await this.fetchSnapshotFileMetaById(
          googleSession.accessToken,
          prevMeta.snapshotFileId
        );
      }
      if (!snapRef) {
        snapRef = await this.findSnapshotFileInFolder(
          googleSession.accessToken,
          folder.id
        );
      }

      let snapshot: AppSnapshot;
      let fileRef: DriveSnapshotFileRef;
      let usedLocalCache = false;

      if (snapRef) {
        const cachedLocal =
          isSameRootFolder &&
          Boolean(snapRef.modifiedTime) &&
          snapRef.modifiedTime === prevMeta.remoteModifiedTime
            ? this.inMemorySnapshot || this.readCachedSnapshot()
            : null;

        if (
          cachedLocal &&
          (cachedLocal.members.length > 0 || !allowAutoRegister)
        ) {
          snapshot =
            folder.webViewLink &&
            cachedLocal.workspace.driveRootFolderUrl !== folder.webViewLink
              ? {
                  ...cachedLocal,
                  workspace: {
                    ...cachedLocal.workspace,
                    driveRootFolderUrl: folder.webViewLink,
                  },
                }
              : cachedLocal;
          fileRef = snapRef;
          usedLocalCache = true;
        } else {
          snapshot = await this.downloadSnapshotFromDrive(
            googleSession.accessToken,
            snapRef.id,
            folder.webViewLink
          );
          fileRef = snapRef;

          // 빈 워크스페이스에 처음 로그인한 경우 개설자를 자동 회장으로 등록
          if (
            allowAutoRegister &&
            snapshot.members.length === 0 &&
            googleSession.email
          ) {
            snapshot = createCleanProductionSnapshot({
              email: googleSession.email,
              name: googleSession.name,
            });
            snapshot = hydrateSnapshot(snapshot, folder.webViewLink);
            fileRef = await this.uploadSnapshotToDrive(
              googleSession.accessToken,
              folder.id,
              snapshot,
              snapRef.id
            );
          }
        }
      } else {
        // 신규 워크스페이스 클린 스타트 생성 및 Drive 업로드
        snapshot = createCleanProductionSnapshot(
          allowAutoRegister && googleSession.email
            ? { email: googleSession.email, name: googleSession.name }
            : undefined
        );
        snapshot = hydrateSnapshot(snapshot, folder.webViewLink);
        fileRef = await this.uploadSnapshotToDrive(
          googleSession.accessToken,
          folder.id,
          snapshot
        );
      }

      const activeTerm =
        snapshot.terms.find((t) => t.isActive) || snapshot.terms[0];
      const cleanEmail = googleSession.email.trim().toLowerCase();
      const matchedMember = snapshot.members.find(
        (m) => m.email.trim().toLowerCase() === cleanEmail
      );
      const canManageFinance = Boolean(
        matchedMember &&
          activeTerm &&
          getMemberEffectiveCapabilities(snapshot, activeTerm.id, matchedMember.id)
            .canManageFinance
      );

      const resolvedFinanceRootId =
        snapshot.workspace.financeDriveRootFolderId?.trim() ||
        options?.serverFinanceRootFolderId?.trim() ||
        undefined;
      let resolvedFinanceRootUrl =
        snapshot.workspace.financeDriveRootFolderUrl?.trim() ||
        options?.serverFinanceRootFolderUrl?.trim() ||
        (resolvedFinanceRootId ? buildDriveFolderUrl(resolvedFinanceRootId) : undefined);

      let hasFinanceDriveAccess = false;
      let financeRootFolderOwnerEmail =
        prevMeta.financeRootFolderId === resolvedFinanceRootId
          ? prevMeta.financeRootFolderOwnerEmail
          : undefined;
      let financeRootFolderOwnedByMe =
        prevMeta.financeRootFolderId === resolvedFinanceRootId
          ? prevMeta.financeRootFolderOwnedByMe
          : undefined;

      let rootFolderOwnerEmail = isSameRootFolder
        ? prevMeta.rootFolderOwnerEmail
        : undefined;
      let rootFolderOwnedByMe = isSameRootFolder
        ? prevMeta.rootFolderOwnedByMe
        : undefined;
      if (!rootFolderOwnerEmail || typeof rootFolderOwnedByMe !== 'boolean') {
        const verifiedRoot = await verifyDriveFolderDetailed(
          googleSession.accessToken,
          folder.id
        ).catch(() => null);
        if (verifiedRoot) {
          rootFolderOwnerEmail = verifiedRoot.ownerEmail || rootFolderOwnerEmail;
          rootFolderOwnedByMe = verifiedRoot.ownedByMe;
        }
      }

      if (resolvedFinanceRootId) {
        setStoredFinanceVaultFolderId(resolvedFinanceRootId);
        if (canManageFinance) {
          const needFinanceOwnerProbe =
            !financeRootFolderOwnerEmail ||
            typeof financeRootFolderOwnedByMe !== 'boolean';
          if (
            options?.serverHasFinanceDriveAccess === true &&
            options?.serverFinanceRootFolderId?.trim() ===
              resolvedFinanceRootId &&
            !needFinanceOwnerProbe
          ) {
            hasFinanceDriveAccess = true;
          } else {
            const verifiedVault = await verifyDriveFolderDetailed(
              googleSession.accessToken,
              resolvedFinanceRootId
            ).catch(() => null);
            if (verifiedVault) {
              hasFinanceDriveAccess = Boolean(
                verifiedVault.canEdit || verifiedVault.canAddChildren
              );
              resolvedFinanceRootUrl = verifiedVault.url;
              financeRootFolderOwnerEmail =
                verifiedVault.ownerEmail || financeRootFolderOwnerEmail;
              financeRootFolderOwnedByMe = verifiedVault.ownedByMe;
            }
          }
        }
      } else {
        setStoredFinanceVaultFolderId(null);
      }

      const nowIso = new Date().toISOString();
      if (usedLocalCache) {
        this.inMemorySnapshot = snapshot;
        if (!this.lastSyncedBaseRaw && !this.lastSyncedBaseSnapshot) {
          const rawCached = this.readRawCachedSnapshotString();
          if (rawCached) {
            this.lastSyncedBaseRaw = rawCached;
          } else {
            this.lastSyncedBaseSnapshot = snapshot;
          }
        }
      } else {
        const serialized = this.writeCachedSnapshot(snapshot);
        this.updateSyncedBase(snapshot, serialized);
      }
      this.writeMeta({
        rootFolderId: folder.id,
        rootFolderUrl: folder.webViewLink,
        rootFolderOwnerEmail,
        rootFolderOwnedByMe,
        financeRootFolderId: resolvedFinanceRootId,
        financeRootFolderUrl: resolvedFinanceRootUrl,
        financeRootFolderOwnerEmail,
        financeRootFolderOwnedByMe,
        hasFinanceDriveAccess,
        snapshotFileId: fileRef.id,
        remoteModifiedTime: fileRef.modifiedTime,
        lastSyncedAt: nowIso,
      });

      // 활성 회기 기준 4단 표준 Drive 폴더 구조 백그라운드 프로비저닝 (부팅 크리티컬 패스 비차단)
      if (activeTerm?.name) {
        void this.provisionHierarchySafe(
          googleSession.accessToken,
          folder.id,
          activeTerm.name,
          {
            financeRootFolderId: resolvedFinanceRootId,
            canManageFinance: canManageFinance && hasFinanceDriveAccess,
            force: false,
          }
        );
      }

      this.hasHydratedFromDriveThisRun = true;
      this.setSyncStatus('synced');
      return snapshot;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google Drive 동기화 중 오류가 발생했습니다.';
      this.setSyncStatus(loadStoredGoogleSession() ? 'error' : 'needs_auth', message);
      throw err;
    }
  }

  /**
   * Zero-Share Drive BFF 전용 스냅샷 동기화 경로.
   * 클라이언트가 collab_snapshot.json을 Drive에서 직접 읽지 않고
   * 서버(`/api/workspace/snapshot`)에서 권한별 필터링된 스냅샷을 수신한다.
   */
  private async syncWorkspaceViaServerSnapshot(
    googleSession: GoogleAuthSession,
    options?: {
      allowFoundingAutoRegister?: boolean;
      forceFolder?: DriveFolderRef;
      serverFinanceRootFolderId?: string;
      serverFinanceRootFolderUrl?: string;
      serverHasFinanceDriveAccess?: boolean;
    }
  ): Promise<AppSnapshot> {
    const res = await googleAuthorizedFetch(
      `${WORKSPACE_SNAPSHOT_API_ENDPOINT}?fresh=1`,
      googleSession.accessToken,
      { method: 'GET', credentials: 'same-origin', cache: 'no-store' }
    );
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(
        errBody?.error || `워크스페이스 데이터 불러오기 실패 (HTTP ${res.status})`
      );
    }

    const payload = (await res.json()) as {
      snapshot: Partial<AppSnapshot>;
      fileId: string;
      modifiedTime?: string | null;
      rootFolderId: string;
      rootFolderUrl?: string;
    };

    const rootFolderId = payload.rootFolderId;
    const rootFolderUrl =
      payload.rootFolderUrl || buildDriveFolderUrl(rootFolderId);
    const snapshot = hydrateSnapshot(payload.snapshot, rootFolderUrl);
    const activeTerm =
      snapshot.terms.find((t) => t.isActive) || snapshot.terms[0];
    const cleanEmail = googleSession.email.trim().toLowerCase();
    const matchedMember = snapshot.members.find(
      (m) => m.email.trim().toLowerCase() === cleanEmail
    );
    const canManageFinance = Boolean(
      matchedMember &&
        activeTerm &&
        getMemberEffectiveCapabilities(snapshot, activeTerm.id, matchedMember.id)
          .canManageFinance
    );

    const resolvedFinanceRootId = canManageFinance
      ? snapshot.workspace.financeDriveRootFolderId?.trim() ||
        options?.serverFinanceRootFolderId?.trim() ||
        undefined
      : undefined;
    const resolvedFinanceRootUrl = resolvedFinanceRootId
      ? snapshot.workspace.financeDriveRootFolderUrl?.trim() ||
        options?.serverFinanceRootFolderUrl?.trim() ||
        buildDriveFolderUrl(resolvedFinanceRootId)
      : undefined;

    setStoredWorkspaceFolderId(rootFolderId);
    setStoredFinanceVaultFolderId(resolvedFinanceRootId || null);

    const serialized = this.writeCachedSnapshot(snapshot);
    this.updateSyncedBase(snapshot, serialized);
    this.writeMeta({
      rootFolderId,
      rootFolderUrl,
      rootFolderOwnerEmail: CHURCH_MASTER_OWNER_EMAIL,
      rootFolderOwnedByMe: cleanEmail === CHURCH_MASTER_OWNER_EMAIL,
      financeRootFolderId: resolvedFinanceRootId,
      financeRootFolderUrl: resolvedFinanceRootUrl,
      financeRootFolderOwnerEmail: resolvedFinanceRootId
        ? CHURCH_MASTER_OWNER_EMAIL
        : undefined,
      financeRootFolderOwnedByMe: resolvedFinanceRootId
        ? cleanEmail === CHURCH_MASTER_OWNER_EMAIL
        : undefined,
      hasFinanceDriveAccess: Boolean(canManageFinance && resolvedFinanceRootId),
      snapshotFileId: payload.fileId,
      remoteModifiedTime: payload.modifiedTime || undefined,
      lastSyncedAt: new Date().toISOString(),
    });

    if (activeTerm?.name) {
      void this.provisionHierarchySafe(
        googleSession.accessToken,
        rootFolderId,
        activeTerm.name,
        {
          financeRootFolderId: resolvedFinanceRootId,
          canManageFinance: Boolean(canManageFinance && resolvedFinanceRootId),
        }
      );
    }

    this.hasHydratedFromDriveThisRun = true;
    this.setSyncStatus('synced');
    return snapshot;
  }

  private hasCompleteCachedHierarchy(
    meta: CloudWorkspaceMeta,
    rootFolderId: string,
    termName: string,
    canManageFinance: boolean,
    financeRootFolderId: string
  ): boolean {
    if (!meta.hierarchyLinks || meta.hierarchyTermName !== termName) {
      return false;
    }
    if (
      meta.hierarchyRootFolderId
        ? meta.hierarchyRootFolderId !== rootFolderId
        : meta.rootFolderId !== rootFolderId
    ) {
      return false;
    }

    const links = meta.hierarchyLinks;
    if (links.term?.name !== termName) {
      return false;
    }

    for (const key of REQUIRED_COLLAB_HIERARCHY_KEYS) {
      if (!links[key]?.id) {
        return false;
      }
    }

    if (canManageFinance) {
      if (!links['04_회계_결산']?.id) {
        return false;
      }
      if (
        meta.hierarchyFinanceRootFolderId
          ? meta.hierarchyFinanceRootFolderId !== financeRootFolderId
          : meta.financeRootFolderId !== financeRootFolderId
      ) {
        return false;
      }
    }

    return true;
  }

  private async provisionHierarchySafe(
    accessToken: string,
    rootFolderId: string,
    termName: string,
    options?: {
      financeRootFolderId?: string;
      canManageFinance?: boolean;
      force?: boolean;
    }
  ): Promise<DriveHierarchyLinks | null> {
    const cleanRootId = rootFolderId.trim();
    const cleanTermName = termName.trim();
    if (!cleanRootId || !cleanTermName) return null;

    const cleanFinanceRootId = options?.financeRootFolderId?.trim() || '';
    const canManageFinance = Boolean(options?.canManageFinance && cleanFinanceRootId);

    if (!options?.force) {
      const meta = this.readMeta();
      if (
        this.hasCompleteCachedHierarchy(
          meta,
          cleanRootId,
          cleanTermName,
          canManageFinance,
          cleanFinanceRootId
        )
      ) {
        return meta.hierarchyLinks || null;
      }
    }

    const dedupeKey = `${cleanRootId}:${cleanTermName}:${canManageFinance ? cleanFinanceRootId : 'collab'}`;
    const existingPromise = this.inFlightHierarchyByKey.get(dedupeKey);
    if (existingPromise) {
      return existingPromise;
    }

    const run = (async (): Promise<DriveHierarchyLinks | null> => {
      try {
        const links = await ensureStandardDriveHierarchy(accessToken, {
          rootFolderId: cleanRootId,
          termName: cleanTermName,
          financeRootFolderId: cleanFinanceRootId || undefined,
          canManageFinance,
        });
        this.writeMeta({
          hierarchyTermName: cleanTermName,
          hierarchyRootFolderId: cleanRootId,
          hierarchyFinanceRootFolderId: canManageFinance
            ? cleanFinanceRootId
            : undefined,
          hierarchyLinks: links,
        });
        return links;
      } catch (err) {
        console.warn(
          '[GoogleDirectRepository] 4단 표준 Drive 폴더 자동 프로비저닝 경고:',
          err
        );
        return null;
      } finally {
        this.inFlightHierarchyByKey.delete(dedupeKey);
      }
    })();

    this.inFlightHierarchyByKey.set(dedupeKey, run);
    return run;
  }

  private async ensureActiveGoogleSession(options?: {
    force?: boolean;
  }): Promise<GoogleAuthSession | null> {
    // 여유가 충분한 로컬 세션 또는 BFF HttpOnly 쿠키 기반 무팝업 자동 갱신만 수행
    return ensureFreshGoogleSession(options);
  }

  private flushSaveQueue(): Promise<void> {
    if (this.activeSavePromise) {
      return this.activeSavePromise;
    }

    this.activeSavePromise = (async () => {
      while (this.pendingSaveSnapshot) {
        const target = this.pendingSaveSnapshot;
        this.pendingSaveSnapshot = null;

        const googleSession = await this.ensureActiveGoogleSession();
        if (!googleSession) {
          this.setSyncStatus(
            'needs_auth',
            'Google 로그인 세션이 만료되어 로컬에만 임시 저장되었습니다. 재로그인 후 동기화해 주세요.'
          );
          return;
        }

        // 미승인 대기 상태에서는 절대 개인 Drive에 새 폴더/스냅샷을 생성하지 않음
        if (this.pendingAccessState) {
          return;
        }

        this.setSyncStatus('syncing');
        try {
          await ensureChurchProxyStateKnown();
          if (isChurchDriveProxyReady()) {
            const meta = this.readMeta();
            const hydratedTarget = hydrateSnapshot(target, meta.rootFolderUrl);
            const saveRes = await googleAuthorizedFetch(
              WORKSPACE_SNAPSHOT_API_ENDPOINT,
              googleSession.accessToken,
              {
                method: 'PUT',
                credentials: 'same-origin',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'fetch',
                },
                body: JSON.stringify({
                  snapshot: hydratedTarget,
                  baseSnapshot: this.getSyncedBaseSnapshot(),
                }),
              }
            );
            if (!saveRes.ok) {
              const errBody = (await saveRes.json().catch(() => null)) as {
                error?: string;
              } | null;
              throw new Error(
                errBody?.error ||
                  `워크스페이스 저장 실패 (HTTP ${saveRes.status})`
              );
            }
            const savedPayload = (await saveRes.json()) as {
              snapshot: Partial<AppSnapshot>;
              fileId: string;
              modifiedTime?: string | null;
              mergedRemoteChanges?: boolean;
              conflictedEntities?: number;
            };
            const mergedAuthoritative = hydrateSnapshot(
              savedPayload.snapshot,
              meta.rootFolderUrl
            );
            const serialized = this.writeCachedSnapshot(mergedAuthoritative);
            this.updateSyncedBase(mergedAuthoritative, serialized);
            this.writeMeta({
              snapshotFileId: savedPayload.fileId,
              remoteModifiedTime: savedPayload.modifiedTime || undefined,
              lastSyncedAt: new Date().toISOString(),
            });
            this.setSyncStatus('synced');

            if (
              savedPayload.mergedRemoteChanges ||
              (savedPayload.conflictedEntities || 0) > 0
            ) {
              this.notifySnapshotMerged({
                snapshot: mergedAuthoritative,
                conflictedEntities: savedPayload.conflictedEntities || 0,
              });
            }
            continue;
          }

          const meta = this.readMeta();
          let rootFolderId = meta.rootFolderId;
          let rootFolderUrl = meta.rootFolderUrl;
          let snapshotFileId = meta.snapshotFileId;

          if (!rootFolderId) {
            const folder = await this.resolveOrCreateRootFolder(
              googleSession.accessToken,
              target.workspace.driveRootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME
            );
            rootFolderId = folder.id;
            rootFolderUrl = folder.webViewLink;
          }

          if (!snapshotFileId) {
            const found = await this.findSnapshotFileInFolder(
              googleSession.accessToken,
              rootFolderId
            );
            snapshotFileId = found?.id;
          }

          const hydratedTarget = hydrateSnapshot(target, rootFolderUrl);
          let snapshotToUpload = hydratedTarget;
          let mergedRemoteChanges = false;
          let conflictedEntities = 0;

          // 저장 직전 낙관적 동시성 검증(CAS, Fail-Closed):
          // 원격 버전 조회·다운로드 실패 시 무음 덮어쓰기하지 않고 중단해 타인 편집 유실을 원천 차단한다.
          if (snapshotFileId && meta.remoteModifiedTime) {
            const remoteInfo = await this.fetchSnapshotModifiedTime(
              googleSession.accessToken,
              snapshotFileId
            );
            if (!remoteInfo) {
              throw new Error(
                '원격 워크스페이스 버전을 확인할 수 없어 덮어쓰기를 중단했습니다. 네트워크 연결 후 다시 시도해 주세요.'
              );
            }
            if (remoteInfo.trashed) {
              throw new Error(
                '공유 워크스페이스 스냅샷 파일이 휴지통에 있어 저장을 중단했습니다.'
              );
            }
            if (
              remoteInfo.modifiedTime &&
              remoteInfo.modifiedTime !== meta.remoteModifiedTime
            ) {
              const remoteSnapshot = await this.downloadSnapshotFromDrive(
                googleSession.accessToken,
                snapshotFileId,
                rootFolderUrl
              );
              const mergeRes = mergeSnapshotsThreeWay(
                this.getSyncedBaseSnapshot(),
                hydratedTarget,
                remoteSnapshot
              );
              snapshotToUpload = hydrateSnapshot(mergeRes.merged, rootFolderUrl);
              mergedRemoteChanges = mergeRes.mergedRemoteChanges;
              conflictedEntities = mergeRes.conflictedEntities;
            }
          }

          const uploaded = await this.uploadSnapshotToDrive(
            googleSession.accessToken,
            rootFolderId,
            snapshotToUpload,
            snapshotFileId
          );

          const serialized = this.writeCachedSnapshot(snapshotToUpload);
          this.updateSyncedBase(snapshotToUpload, serialized);
          this.writeMeta({
            rootFolderId,
            rootFolderUrl,
            snapshotFileId: uploaded.id,
            remoteModifiedTime: uploaded.modifiedTime,
            lastSyncedAt: new Date().toISOString(),
          });
          this.setSyncStatus('synced');

          if (mergedRemoteChanges || conflictedEntities > 0) {
            this.notifySnapshotMerged({
              snapshot: snapshotToUpload,
              conflictedEntities,
            });
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Google Drive 저장 중 오류가 발생했습니다.';
          this.setSyncStatus(loadStoredGoogleSession() ? 'error' : 'needs_auth', message);
          throw err;
        }
      }
    })().finally(() => {
      this.activeSavePromise = null;
    });

    return this.activeSavePromise;
  }

  getCloudStatus(): CloudWorkspaceStatus {
    const googleSession = loadStoredGoogleSession();
    const meta = this.readMeta();
    const effectiveState: CloudSyncState =
      !googleSession && this.syncState === 'idle' ? 'needs_auth' : this.syncState;
    const financeRootFolderId =
      meta.financeRootFolderId || getStoredFinanceVaultFolderId() || undefined;

    return {
      mode: this.mode,
      connectedEmail: googleSession?.email || undefined,
      connectedName: googleSession?.name || undefined,
      rootFolderId: meta.rootFolderId || getStoredWorkspaceFolderId() || undefined,
      rootFolderUrl: meta.rootFolderUrl,
      rootFolderOwnerEmail: meta.rootFolderOwnerEmail,
      rootFolderOwnedByMe: meta.rootFolderOwnedByMe,
      financeRootFolderId,
      financeRootFolderUrl:
        meta.financeRootFolderUrl ||
        (financeRootFolderId ? buildDriveFolderUrl(financeRootFolderId) : undefined),
      financeRootFolderOwnerEmail: meta.financeRootFolderOwnerEmail,
      financeRootFolderOwnedByMe: meta.financeRootFolderOwnedByMe,
      hasFinanceDriveAccess: meta.hasFinanceDriveAccess,
      snapshotFileId: meta.snapshotFileId,
      lastSyncedAt: meta.lastSyncedAt,
      remoteModifiedTime: meta.remoteModifiedTime,
      syncState: effectiveState,
      lastError: this.lastError,
      hierarchyLinks: meta.hierarchyLinks,
    };
  }

  async ensureDriveHierarchy(
    termName: string,
    options?: { canManageFinance?: boolean }
  ): Promise<DriveHierarchyLinks | null> {
    if (this.pendingAccessState) {
      return null;
    }
    const cleanTermName = termName.trim();
    if (!cleanTermName) {
      return null;
    }

    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      return null;
    }

    const meta = this.readMeta();
    const rootFolderId = meta.rootFolderId || getStoredWorkspaceFolderId();
    if (!rootFolderId) {
      return null;
    }

    const cached = this.readCachedSnapshot();
    const financeRootFolderId =
      cached?.workspace.financeDriveRootFolderId?.trim() ||
      meta.financeRootFolderId ||
      getStoredFinanceVaultFolderId() ||
      undefined;

    return this.provisionHierarchySafe(
      googleSession.accessToken,
      rootFolderId,
      cleanTermName,
      {
        financeRootFolderId,
        canManageFinance: Boolean(options?.canManageFinance),
      }
    );
  }

  getPendingGoogleProfile(): PendingGoogleProfile | null {
    if (!loadStoredGoogleSession()) {
      this.pendingGoogleProfile = null;
      return null;
    }
    return this.pendingGoogleProfile;
  }

  getPendingAccessState(): PendingAccessState | null {
    if (!loadStoredGoogleSession()) {
      this.pendingAccessState = null;
      return null;
    }
    return this.pendingAccessState;
  }

  getPendingAccessCount(): number {
    if (!loadStoredGoogleSession()) {
      this.pendingAccessCount = 0;
      return 0;
    }
    return this.pendingAccessCount;
  }

  private async ensureApprovedMemberAndSession(
    googleSession: GoogleAuthSession,
    snapshot: AppSnapshot,
    options: { autoEnrollIfMissing: boolean }
  ): Promise<{ session: AuthSession | null; snapshot: AppSnapshot }> {
    const cleanEmail = googleSession.email.trim().toLowerCase();
    const matched = snapshot.members.find(
      (m) => m.email.trim().toLowerCase() === cleanEmail
    );

    if (matched) {
      this.pendingGoogleProfile = null;
      return {
        session: {
          mode: this.mode,
          memberId: matched.id,
          email: matched.email,
          name: matched.name,
        },
        snapshot,
      };
    }

    if (options.autoEnrollIfMissing && isValidEmailAddress(cleanEmail)) {
      const enrolledMember: Member = {
        id: createId('mem'),
        workspaceId: snapshot.workspace.id,
        name:
          googleSession.name.trim() ||
          cleanEmail.split('@')[0] ||
          '새 리더',
        email: cleanEmail,
        avatarColor: COLOR_TOKENS[snapshot.members.length % COLOR_TOKENS.length],
        icalToken: `ical_${createId('tok')}`,
        pushEnabled: false,
        joinedAt: new Date().toISOString(),
      };

      const nextSnapshot: AppSnapshot = {
        ...snapshot,
        members: [...snapshot.members, enrolledMember],
      };

      await this.saveSnapshot(nextSnapshot);
      this.pendingGoogleProfile = null;
      return {
        session: {
          mode: this.mode,
          memberId: enrolledMember.id,
          email: enrolledMember.email,
          name: enrolledMember.name,
        },
        snapshot: nextSnapshot,
      };
    }

    // 비-Vercel 로컬 폴백 등 Drive 직접 초대코드 플로우
    this.pendingGoogleProfile = {
      email: googleSession.email,
      name: googleSession.name,
      picture: googleSession.picture,
    };
    return { session: null, snapshot };
  }

  /**
   * 서버 승인 대기열(/api/access-requests)을 Zero-Trust로 우선 평가한 뒤
   * Case A(미승인 대기) / Case B(승인 완료) / Case C(최초 관리자 개설) / Case D(비-Vercel 폴백)로 분기한다.
   */
  private async evaluateAccessAndSync(
    googleSession: GoogleAuthSession,
    options?: { forceServerCheck?: boolean; strictSync?: boolean }
  ): Promise<{ session: AuthSession | null; snapshot: AppSnapshot | null }> {
    const forceServerCheck = options?.forceServerCheck ?? false;
    const strictSync = options?.strictSync ?? false;

    if (
      !forceServerCheck &&
      this.evaluatedAccessToken === googleSession.accessToken
    ) {
      if (this.pendingAccessState) {
        return { session: null, snapshot: null };
      }
      if (this.hasHydratedFromDriveThisRun) {
        const cached = this.inMemorySnapshot || this.readCachedSnapshot();
        if (cached) {
          const resolved = await this.ensureApprovedMemberAndSession(
            googleSession,
            cached,
            { autoEnrollIfMissing: false }
          );
          return resolved;
        }
      }
    }

    const accessStatus = await fetchMyAccessStatus(googleSession.accessToken);
    // fetchMyAccessStatus 내부에서 401 자동 갱신이 일어났으면 최신 토큰으로 교체해 후속 Drive 호출에 반영
    const activeGoogleSession = loadStoredGoogleSession() || googleSession;

    if (accessStatus.available && accessStatus.transientError) {
      throw new Error(
        accessStatus.error ||
          '서버와 일시적으로 통신할 수 없습니다. 잠시 후 다시 시도해 주세요.'
      );
    }

    if (accessStatus.available && accessStatus.authExpired) {
      throw new Error(
        accessStatus.error ||
          '구글 로그인 세션이 만료되었습니다. [구글 다시 로그인] 버튼을 눌러 재연결해 주세요.'
      );
    }

    this.evaluatedAccessToken = activeGoogleSession.accessToken;

    // Case A: 공식 워크스페이스가 존재하나 본인에게 Drive 접근 권한이 없음 -> 절대 개인 폴더 생성 금지 + Zero-Trust 캐시 즉시 삭제!
    if (
      accessStatus.available &&
      accessStatus.initialized &&
      !accessStatus.hasDriveAccess
    ) {
      this.clearCachedSnapshot();
      const submitRes = await submitMyAccessRequest(
        activeGoogleSession.accessToken,
        {
          displayName: activeGoogleSession.name,
        }
      );

      // 요청 제출 직전 관리자가 승인 완료한 레이스 컨디션 처리
      if (submitRes.alreadyApproved && submitRes.rootFolderId) {
        setStoredWorkspaceFolderId(submitRes.rootFolderId);
        this.pendingAccessState = null;
        this.pendingAccessCount = 0;

        const forceFolder: DriveFolderRef = {
          id: submitRes.rootFolderId,
          name: submitRes.rootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
          webViewLink:
            submitRes.rootFolderUrl ||
            buildDriveFolderUrl(submitRes.rootFolderId),
        };

        const snapshot = await this.syncWorkspaceFromDrive(
          activeGoogleSession,
          {
            allowFoundingAutoRegister: true,
            forceFolder,
          }
        );
        return this.ensureApprovedMemberAndSession(
          activeGoogleSession,
          snapshot,
          {
            autoEnrollIfMissing: true,
          }
        );
      }

      setStoredFinanceVaultFolderId(null);
      this.writeMeta({
        rootFolderId: undefined,
        rootFolderUrl: undefined,
        rootFolderOwnerEmail: undefined,
        rootFolderOwnedByMe: undefined,
        financeRootFolderId: undefined,
        financeRootFolderUrl: undefined,
        financeRootFolderOwnerEmail: undefined,
        financeRootFolderOwnedByMe: undefined,
        hasFinanceDriveAccess: undefined,
        snapshotFileId: undefined,
        remoteModifiedTime: undefined,
        lastSyncedAt: undefined,
        hierarchyTermName: undefined,
        hierarchyRootFolderId: undefined,
        hierarchyFinanceRootFolderId: undefined,
        hierarchyLinks: undefined,
      });

      const nowIso = new Date().toISOString();
      this.pendingAccessState = {
        email: activeGoogleSession.email,
        name: submitRes.request?.name || activeGoogleSession.name,
        googleName:
          submitRes.request?.googleName ||
          accessStatus.myRequest?.googleName ||
          activeGoogleSession.name,
        customNameProvided: Boolean(
          submitRes.request?.customNameProvided ??
            accessStatus.myRequest?.customNameProvided
        ),
        picture: submitRes.request?.picture || activeGoogleSession.picture,
        status:
          submitRes.request?.status ||
          accessStatus.myRequest?.status ||
          'pending',
        requestedAt:
          submitRes.request?.requestedAt ||
          accessStatus.myRequest?.requestedAt ||
          nowIso,
        lastSeenAt:
          submitRes.request?.lastSeenAt ||
          accessStatus.myRequest?.lastSeenAt ||
          nowIso,
        note: submitRes.request?.note || accessStatus.myRequest?.note,
      };
      this.pendingGoogleProfile = null;
      this.pendingAccessCount = 0;
      this.hasHydratedFromDriveThisRun = false;
      this.setSyncStatus('idle');
      return { session: null, snapshot: null };
    }

    // Case B: 공식 워크스페이스 존재 + 본인 Drive 권한 승인됨
    if (
      accessStatus.available &&
      accessStatus.initialized &&
      accessStatus.hasDriveAccess
    ) {
      this.pendingAccessState = null;
      this.pendingAccessCount = accessStatus.isAdmin
        ? accessStatus.pendingCount
        : 0;

      let forceFolder: DriveFolderRef | undefined;
      if (accessStatus.rootFolderId) {
        setStoredWorkspaceFolderId(accessStatus.rootFolderId);
        // 서버(fetchMyAccessStatus)가 이미 현재 토큰으로 Drive 접근 권한을 검증했으므로 중복 verifyDriveFolder 호출 생략
        forceFolder = {
          id: accessStatus.rootFolderId,
          name: accessStatus.rootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
          webViewLink:
            accessStatus.rootFolderUrl ||
            buildDriveFolderUrl(accessStatus.rootFolderId),
        };
      }

      const snapshot = await this.syncWorkspaceFromDrive(activeGoogleSession, {
        allowFoundingAutoRegister: true,
        forceFolder,
        serverFinanceRootFolderId: accessStatus.financeRootFolderId,
        serverFinanceRootFolderUrl: accessStatus.financeRootFolderUrl,
        serverHasFinanceDriveAccess: accessStatus.hasFinanceDriveAccess,
      });
      this.notifyStatusChanged();
      return this.ensureApprovedMemberAndSession(activeGoogleSession, snapshot, {
        autoEnrollIfMissing: true,
      });
    }

    // Case C: Vercel API 가동 중이나 워크스페이스 최초 미등록 -> 최초 관리자 개설 및 서버 메타 자동 등록
    if (accessStatus.available && !accessStatus.initialized) {
      this.pendingAccessState = null;
      this.pendingAccessCount = 0;

      const snapshot = await this.syncWorkspaceFromDrive(activeGoogleSession, {
        allowFoundingAutoRegister: true,
      });
      const meta = this.readMeta();
      if (meta.rootFolderId) {
        await registerWorkspaceMeta(activeGoogleSession.accessToken, {
          rootFolderId: meta.rootFolderId,
          rootFolderName:
            snapshot.workspace.driveRootFolderName ||
            DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
          rootFolderUrl: meta.rootFolderUrl,
          ...(meta.financeRootFolderId
            ? {
                financeRootFolderId: meta.financeRootFolderId,
                financeRootFolderName:
                  snapshot.workspace.financeDriveRootFolderName ||
                  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
                financeRootFolderUrl: meta.financeRootFolderUrl,
              }
            : {}),
        }).catch(() => null);
      }
      this.notifyStatusChanged();
      return this.ensureApprovedMemberAndSession(activeGoogleSession, snapshot, {
        autoEnrollIfMissing: false,
      });
    }

    // Case D: 비-Vercel 환경(로컬 Vite dev/preview 등) -> 기존 Drive 직접 탐색 폴백
    this.pendingAccessState = null;
    this.pendingAccessCount = 0;

    let snapshot = this.readCachedSnapshot();
    if (!snapshot || !this.hasHydratedFromDriveThisRun || forceServerCheck) {
      try {
        snapshot = await this.syncWorkspaceFromDrive(activeGoogleSession, {
          allowFoundingAutoRegister: true,
        });
      } catch (err) {
        if (strictSync) {
          throw err;
        }
        snapshot = snapshot || createCleanProductionSnapshot();
      }
    }

    return this.ensureApprovedMemberAndSession(activeGoogleSession, snapshot, {
      autoEnrollIfMissing: false,
    });
  }

  private getRememberedAccountInfo(
    cachedBootstrap: CachedBootstrapData | null
  ): RememberedAccountInfo | undefined {
    if (cachedBootstrap?.session?.email) {
      return {
        name: cachedBootstrap.session.name,
        email: cachedBootstrap.session.email,
      };
    }
    const hint = getStoredGoogleLoginHint().trim();
    if (hint) {
      return {
        name: hint.split('@')[0] || hint,
        email: hint,
      };
    }
    return undefined;
  }

  /**
   * 앱 초기 진입 시 재연결(토큰 자동 갱신) 및 Drive 최신 스냅샷 동기화를 완료한 뒤
   * 홈 진입 가능 여부를 반환한다. 구 캐시로 홈화면을 먼저 띄우지 않는다.
   */
  async bootstrapSessionAndSync(options?: {
    forceRefresh?: boolean;
  }): Promise<CloudBootOutcome> {
    const cachedBootstrap = this.getCachedBootstrap();
    const rememberedAccount = this.getRememberedAccountInfo(cachedBootstrap);
    const buildPreHomeSnapshot = (): AppSnapshot => {
      const clean = createCleanProductionSnapshot();
      const cachedWsName = cachedBootstrap?.snapshot.workspace.name?.trim();
      if (cachedWsName) {
        clean.workspace.name = cachedWsName;
      }
      return clean;
    };

    const googleSession = await this.ensureActiveGoogleSession({
      force: options?.forceRefresh,
    });

    if (!googleSession) {
      const isOfflineOrTransientFail =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        wasLastServerAuthTransientError();

      if (isOfflineOrTransientFail) {
        const message =
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? '네트워크에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
            : '인증 서버 응답이 일시적으로 지연되고 있습니다. 잠시 후 다시 시도해 주세요.';
        this.setSyncStatus('error', message);
        return {
          status: 'network_error',
          error: message,
          cachedBootstrap,
          fallbackSnapshot: buildPreHomeSnapshot(),
        };
      }

      this.pendingGoogleProfile = null;
      this.pendingAccessState = null;
      this.pendingAccessCount = 0;
      this.evaluatedAccessToken = null;
      this.hasHydratedFromDriveThisRun = false;
      this.inMemorySnapshot = null;
      this.setSyncStatus('needs_auth');
      return {
        status: 'needs_auth',
        snapshot: buildPreHomeSnapshot(),
        rememberedAccount,
      };
    }

    try {
      const { session, snapshot } = await this.evaluateAccessAndSync(
        googleSession,
        {
          forceServerCheck: true,
          strictSync: true,
        }
      );

      if (this.pendingAccessState) {
        this.inMemorySnapshot = null;
        return {
          status: 'pending_access',
          snapshot: buildPreHomeSnapshot(),
        };
      }

      if (this.pendingGoogleProfile) {
        return {
          status: 'pending_invite',
          snapshot: snapshot || buildPreHomeSnapshot(),
        };
      }

      if (session && snapshot) {
        return {
          status: 'ready',
          session,
          snapshot,
        };
      }

      this.setSyncStatus('needs_auth');
      return {
        status: 'needs_auth',
        snapshot: buildPreHomeSnapshot(),
        rememberedAccount,
      };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : '최신 데이터를 불러오는 중 오류가 발생했습니다.';
      const hasStoredSession = Boolean(loadStoredGoogleSession());
      const isTransientAuthFailure = wasLastServerAuthTransientError();
      const looksLikeAuthError =
        !isTransientAuthFailure &&
        (!hasStoredSession ||
          message.includes('만료') ||
          message.includes('401') ||
          message.includes('로그인'));

      if (looksLikeAuthError) {
        this.pendingGoogleProfile = null;
        this.pendingAccessState = null;
        this.pendingAccessCount = 0;
        this.evaluatedAccessToken = null;
        this.hasHydratedFromDriveThisRun = false;
        this.inMemorySnapshot = null;
        this.setSyncStatus('needs_auth', message);
        return {
          status: 'needs_auth',
          snapshot: buildPreHomeSnapshot(),
          rememberedAccount,
        };
      }

      this.setSyncStatus('error', message);
      return {
        status: 'network_error',
        error: message,
        cachedBootstrap,
        fallbackSnapshot: buildPreHomeSnapshot(),
      };
    }
  }

  async getCurrentSession(): Promise<AuthSession | null> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      this.pendingGoogleProfile = null;
      this.pendingAccessState = null;
      this.pendingAccessCount = 0;
      this.evaluatedAccessToken = null;
      this.setSyncStatus('needs_auth');
      return null;
    }

    try {
      const { session } = await this.evaluateAccessAndSync(googleSession, {
        forceServerCheck: false,
      });
      return session;
    } catch {
      const cached = this.inMemorySnapshot || this.readCachedSnapshot();
      if (!cached || this.pendingAccessState) return null;
      const { session } = await this.ensureApprovedMemberAndSession(
        googleSession,
        cached,
        { autoEnrollIfMissing: false }
      );
      return session;
    }
  }

  async signInWithGoogle(): Promise<void> {
    const loginHint = getStoredGoogleLoginHint().trim() || undefined;
    const googleSession = await signInWithSharedGoogle({
      prompt: 'select_account',
      loginHint,
    });
    this.evaluatedAccessToken = null;
    this.hasHydratedFromDriveThisRun = false;
    await this.evaluateAccessAndSync(googleSession, {
      forceServerCheck: true,
      strictSync: true,
    });
  }

  async reconnectGoogle(): Promise<AuthSession | null> {
    await this.signInWithGoogle();
    return this.getCurrentSession();
  }

  async signOut(): Promise<void> {
    const existingSession = loadStoredGoogleSession();
    if (existingSession?.accessToken) {
      const endpoint = await getCurrentPushEndpoint().catch(() => null);
      if (endpoint) {
        await unregisterPushSubscriptionOnServer(
          existingSession.accessToken,
          endpoint
        );
      }
    }
    clearSharedGoogleSession({ revokeToken: true, clearLoginHint: true });
    this.clearCachedSnapshot();
    setStoredFinanceVaultFolderId(null);
    this.writeMeta({
      rootFolderOwnerEmail: undefined,
      rootFolderOwnedByMe: undefined,
      financeRootFolderId: undefined,
      financeRootFolderUrl: undefined,
      financeRootFolderOwnerEmail: undefined,
      financeRootFolderOwnedByMe: undefined,
      hasFinanceDriveAccess: undefined,
    });
    this.pendingGoogleProfile = null;
    this.pendingAccessState = null;
    this.pendingAccessCount = 0;
    this.evaluatedAccessToken = null;
    this.hasHydratedFromDriveThisRun = false;
    this.setSyncStatus('needs_auth');
  }

  async refreshAccessStatus(): Promise<RefreshAccessStatusResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      this.pendingGoogleProfile = null;
      this.pendingAccessState = null;
      this.pendingAccessCount = 0;
      this.evaluatedAccessToken = null;
      this.setSyncStatus('needs_auth');
      return { session: null, pendingAccess: null, pendingCount: 0 };
    }

    const { session } = await this.evaluateAccessAndSync(googleSession, {
      forceServerCheck: true,
    });
    return {
      session,
      pendingAccess: this.pendingAccessState,
      pendingCount: this.pendingAccessCount,
    };
  }

  async listAccessRequests(): Promise<AccessRequestItem[]> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('Google 계정에 로그인한 뒤 승인 대기 목록을 확인할 수 있습니다.');
    }

    const res = await fetchAdminAccessRequests(googleSession.accessToken);
    if (!res.available) {
      return [];
    }
    if (res.error) {
      throw new Error(res.error);
    }

    this.pendingAccessCount = res.requests.filter(
      (r) => r.status === 'pending'
    ).length;
    this.notifyStatusChanged();
    return res.requests;
  }

  async updatePendingAccessName(
    displayName: string
  ): Promise<PendingAccessState | null> {
    const cleanName = displayName.trim().slice(0, 40);
    if (!cleanName) {
      throw new Error('청년부 실명을 입력해 주세요.');
    }
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('구글 로그인 후 실명을 저장할 수 있습니다.');
    }
    const submitRes = await submitMyAccessRequest(googleSession.accessToken, {
      displayName: cleanName,
      customName: true,
    });
    if (!submitRes.available || !submitRes.ok || !submitRes.request) {
      throw new Error(submitRes.error || '청년부 실명을 저장하지 못했습니다.');
    }
    const nextPending: PendingAccessState = {
      email: submitRes.request.email || googleSession.email,
      name: submitRes.request.name || cleanName,
      googleName:
        submitRes.request.googleName ||
        this.pendingAccessState?.googleName ||
        googleSession.name,
      customNameProvided: true,
      picture: submitRes.request.picture || this.pendingAccessState?.picture,
      status: submitRes.request.status || this.pendingAccessState?.status || 'pending',
      requestedAt:
        submitRes.request.requestedAt ||
        this.pendingAccessState?.requestedAt ||
        new Date().toISOString(),
      lastSeenAt: submitRes.request.lastSeenAt || new Date().toISOString(),
      note: submitRes.request.note || this.pendingAccessState?.note,
    };
    this.pendingAccessState = nextPending;
    this.notifyStatusChanged();
    return nextPending;
  }

  async approveAccessRequests(
    items: ApproveAccessRequestInput[]
  ): Promise<ApproveAccessRequestsResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('Google 계정에 로그인한 뒤 접근 요청을 승인할 수 있습니다.');
    }

    const normalizedMap = new Map<
      string,
      {
        email: string;
        name?: string;
        linkMemberId?: string;
        standingRoleIds: string[];
        termId?: string;
      }
    >();
    for (const item of items) {
      const cleanEmail = (item.email || '').trim().toLowerCase();
      if (!cleanEmail || !isValidEmailAddress(cleanEmail)) continue;
      normalizedMap.set(cleanEmail, {
        email: cleanEmail,
        name: item.name?.trim() || undefined,
        linkMemberId: item.linkMemberId?.trim() || undefined,
        standingRoleIds: Array.isArray(item.standingRoleIds)
          ? Array.from(new Set(item.standingRoleIds.filter(Boolean)))
          : [],
        termId: item.termId?.trim() || undefined,
      });
    }

    const normalizedItems = Array.from(normalizedMap.values());
    if (normalizedItems.length === 0) {
      throw new Error('승인할 유효한 Google 이메일을 1개 이상 선택해 주세요.');
    }

    // Step 1: Zero-Share BFF 활성 시 루트 Drive 폴더는 절대 공유하지 않음 (비공유 잠금 유지)
    await ensureChurchProxyStateKnown();
    let approvedItems = normalizedItems;
    let skippedEmails: string[] = [];
    if (!isChurchDriveProxyReady()) {
      const permResult = await this.syncWorkspaceFolderPermissions(
        normalizedItems.map((i) => i.email)
      );
      const skippedSet = new Set(
        permResult.skippedEmails.map((e) => e.trim().toLowerCase())
      );
      skippedEmails = permResult.skippedEmails;
      approvedItems = normalizedItems.filter(
        (item) => !skippedSet.has(item.email)
      );
    }
    const approvedEmails = approvedItems.map((i) => i.email);

    // Step 2: 스냅샷 최신화 후 미등록 멤버 추가 + 요청 직책(standingRoleIds) 배정
    let snapshot: AppSnapshot;
    try {
      const pulled = await this.pullLatestFromCloud();
      snapshot = pulled.snapshot;
    } catch {
      snapshot = this.readCachedSnapshot() || createCleanProductionSnapshot();
    }

    const defaultActiveTerm =
      snapshot.terms.find((t) => t.isActive) || snapshot.terms[0];
    const nowIso = new Date().toISOString();
    const nextMembers = [...snapshot.members];
    const nextStandingRoles = [...snapshot.memberStandingRoles];
    const usedLinkMemberIds = new Set<string>();
    let nextOrgChart = snapshot.orgChart;
    let snapshotChanged = false;

    for (const item of approvedItems) {
      let member = nextMembers.find(
        (m) => m.email.trim().toLowerCase() === item.email
      );

      // 조직도 미가입(@youth.church) 기존 멤버와 연동 승인: memberId · 정본 이름 유지 + 이메일 교체
      if (
        !member &&
        item.linkMemberId &&
        !usedLinkMemberIds.has(item.linkMemberId)
      ) {
        const linkIdx = nextMembers.findIndex(
          (m) => m.id === item.linkMemberId
        );
        if (linkIdx >= 0) {
          const target = nextMembers[linkIdx];
          if (
            !isSystemChurchMember(target) &&
            isPlaceholderMemberEmail(target.email)
          ) {
            member = {
              ...target,
              email: item.email,
              name: item.name?.trim() || target.name,
            };
            nextMembers[linkIdx] = member;
            usedLinkMemberIds.add(target.id);
            snapshotChanged = true;
          }
        }
      }

      if (!member) {
        member = {
          id: createId('mem'),
          workspaceId: snapshot.workspace.id,
          name: item.name?.trim() || item.email.split('@')[0] || '새 리더',
          email: item.email,
          avatarColor: COLOR_TOKENS[nextMembers.length % COLOR_TOKENS.length],
          icalToken: `ical_${createId('tok')}`,
          pushEnabled: false,
          joinedAt: nowIso,
        };
        nextMembers.push(member);
        snapshotChanged = true;
      }

      // 조직도 Tier 0(담당 교역자 · 부장집사)에 이름이 일치하고 미연결 상태면 자동 연결
      if (nextOrgChart && member) {
        const memberNameNorm = normalizePersonNameForMatch(member.name);
        if (memberNameNorm) {
          if (
            !nextOrgChart.pastor.memberId &&
            normalizePersonNameForMatch(nextOrgChart.pastor.name) ===
              memberNameNorm
          ) {
            nextOrgChart = {
              ...nextOrgChart,
              pastor: { ...nextOrgChart.pastor, memberId: member.id },
              updatedAt: nowIso,
            };
            snapshotChanged = true;
          }
          if (
            !nextOrgChart.directorDeacon.memberId &&
            normalizePersonNameForMatch(nextOrgChart.directorDeacon.name) ===
              memberNameNorm
          ) {
            nextOrgChart = {
              ...nextOrgChart,
              directorDeacon: {
                ...nextOrgChart.directorDeacon,
                memberId: member.id,
              },
              updatedAt: nowIso,
            };
            snapshotChanged = true;
          }
        }
      }

      const targetTerm =
        (item.termId && snapshot.terms.find((t) => t.id === item.termId)) ||
        defaultActiveTerm;

      if (targetTerm && item.standingRoleIds.length > 0) {
        const validRoleIdSet = new Set(
          snapshot.standingRoles
            .filter((r) => r.termId === targetTerm.id)
            .map((r) => r.id)
        );
        for (const roleId of item.standingRoleIds) {
          if (!validRoleIdSet.has(roleId)) continue;
          const alreadyAssigned = nextStandingRoles.some(
            (msr) =>
              msr.termId === targetTerm.id &&
              msr.memberId === member!.id &&
              msr.standingRoleId === roleId
          );
          if (!alreadyAssigned) {
            nextStandingRoles.push({
              id: createId('msr'),
              termId: targetTerm.id,
              memberId: member.id,
              standingRoleId: roleId,
            });
            snapshotChanged = true;
          }
        }
      }
    }

    let finalSnapshot = snapshot;
    if (snapshotChanged) {
      finalSnapshot = {
        ...snapshot,
        members: nextMembers,
        memberStandingRoles: nextStandingRoles,
        ...(nextOrgChart !== snapshot.orgChart ? { orgChart: nextOrgChart } : {}),
      };
      await this.saveSnapshot(finalSnapshot);
    }

    // Step 2.5: 승인된 멤버 중 재정 권한(canManageFinance)이 배정된 경우 재정 전용 보안 볼트 권한 자동 부여
    const financeApprovedEmails: string[] = [];
    for (const item of approvedItems) {
      const targetTerm =
        (item.termId && finalSnapshot.terms.find((t) => t.id === item.termId)) ||
        defaultActiveTerm;
      const approvedMember = finalSnapshot.members.find(
        (m) => m.email.trim().toLowerCase() === item.email
      );
      if (
        targetTerm &&
        approvedMember &&
        getMemberEffectiveCapabilities(
          finalSnapshot,
          targetTerm.id,
          approvedMember.id
        ).canManageFinance
      ) {
        financeApprovedEmails.push(item.email);
      }
    }

    if (financeApprovedEmails.length > 0) {
      try {
        const allFinanceEmails = Array.from(
          new Set([
            ...financeApprovedEmails,
            ...finalSnapshot.members
              .filter(
                (m) =>
                  defaultActiveTerm &&
                  getMemberEffectiveCapabilities(
                    finalSnapshot,
                    defaultActiveTerm.id,
                    m.id
                  ).canManageFinance
              )
              .map((m) => m.email.trim().toLowerCase())
              .filter(Boolean),
          ])
        );
        const ensured = await this.ensureFinanceVault({
          financeMemberEmails: allFinanceEmails,
          termName: defaultActiveTerm?.name,
          revokeUnlisted: false,
        });
        finalSnapshot = ensured.snapshot;
      } catch (err) {
        console.warn(
          '[GoogleDirectRepository] 승인 시 재정 전용 Drive 권한 자동 부여 경고:',
          err
        );
      }
    }

    // Step 3: 서버 승인 대기열 상태 'approved' 갱신
    let updatedRequests: AccessRequestItem[] = [];
    if (approvedEmails.length > 0) {
      const patchRes = await updateAdminAccessRequests(googleSession.accessToken, {
        action: 'approve',
        emails: approvedEmails,
      });
      if (patchRes.available && !patchRes.ok) {
        throw new Error(
          patchRes.error || '승인 대기열 상태 업데이트에 실패했습니다.'
        );
      }
      updatedRequests = patchRes.requests;
      this.pendingAccessCount = updatedRequests.filter(
        (r) => r.status === 'pending'
      ).length;
      this.notifyStatusChanged();
    }

    return {
      approvedEmails,
      skippedEmails,
      requests: updatedRequests,
      snapshot: finalSnapshot,
    };
  }

  async rejectAccessRequests(emails: string[]): Promise<AccessRequestItem[]> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('Google 계정에 로그인한 뒤 요청을 거절할 수 있습니다.');
    }

    const res = await updateAdminAccessRequests(googleSession.accessToken, {
      action: 'reject',
      emails,
    });
    if (!res.available) return [];
    if (!res.ok) {
      throw new Error(res.error || '접근 요청 거절 처리에 실패했습니다.');
    }

    this.pendingAccessCount = res.requests.filter(
      (r) => r.status === 'pending'
    ).length;
    this.notifyStatusChanged();
    return res.requests;
  }

  async removeAccessRequests(emails: string[]): Promise<AccessRequestItem[]> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('Google 계정에 로그인한 뒤 요청 기록을 삭제할 수 있습니다.');
    }

    const res = await updateAdminAccessRequests(googleSession.accessToken, {
      action: 'remove',
      emails,
    });
    if (!res.available) return [];
    if (!res.ok) {
      throw new Error(res.error || '접근 요청 삭제 처리에 실패했습니다.');
    }

    this.pendingAccessCount = res.requests.filter(
      (r) => r.status === 'pending'
    ).length;
    this.notifyStatusChanged();
    return res.requests;
  }

  async joinWithInviteCode(params: {
    inviteCode: string;
    name: string;
    email: string;
  }): Promise<{ ok: boolean; member?: Member; error?: string }> {
    const googleSession = await this.ensureActiveGoogleSession();
    let snapshot: AppSnapshot;

    if (googleSession) {
      try {
        const pulled = await this.pullLatestFromCloud();
        snapshot = pulled.snapshot;
      } catch {
        snapshot = this.readCachedSnapshot() || createCleanProductionSnapshot();
      }
    } else {
      snapshot = this.readCachedSnapshot() || createCleanProductionSnapshot();
    }

    const normalizedCode = params.inviteCode.trim().toUpperCase();
    const matchedInvite = snapshot.inviteCodes.find(
      (c) => c.isActive && c.code.trim().toUpperCase() === normalizedCode
    );

    if (!matchedInvite) {
      return {
        ok: false,
        error:
          '유효하지 않거나 비활성화된 초대 코드입니다. 청년부 임원에게 최신 초대 코드를 확인해 주세요.',
      };
    }

    const resolvedEmail = (googleSession?.email || params.email || '')
      .trim()
      .toLowerCase();
    if (!isValidEmailAddress(resolvedEmail)) {
      return {
        ok: false,
        error: '유효한 Google 이메일 주소를 확인해 주세요.',
      };
    }

    const existing = snapshot.members.find(
      (m) => m.email.trim().toLowerCase() === resolvedEmail
    );
    if (existing) {
      this.pendingGoogleProfile = null;
      return { ok: true, member: existing };
    }

    const resolvedName =
      params.name.trim() ||
      googleSession?.name?.trim() ||
      resolvedEmail.split('@')[0] ||
      '새 리더';

    const newMember: Member = {
      id: createId('mem'),
      workspaceId: snapshot.workspace.id,
      name: resolvedName,
      email: resolvedEmail,
      avatarColor: COLOR_TOKENS[snapshot.members.length % COLOR_TOKENS.length],
      icalToken: `ical_${createId('tok')}`,
      pushEnabled: false,
      joinedAt: new Date().toISOString(),
    };

    const nextSnapshot: AppSnapshot = {
      ...snapshot,
      members: [...snapshot.members, newMember],
    };

    await this.saveSnapshot(nextSnapshot);
    this.pendingGoogleProfile = null;
    return { ok: true, member: newMember };
  }

  async loadSnapshot(): Promise<AppSnapshot> {
    if (this.pendingAccessState) {
      return createCleanProductionSnapshot();
    }

    if (this.hasHydratedFromDriveThisRun && this.inMemorySnapshot) {
      return this.inMemorySnapshot;
    }

    const googleSession = await this.ensureActiveGoogleSession();
    if (googleSession && !this.hasHydratedFromDriveThisRun) {
      try {
        const { snapshot } = await this.evaluateAccessAndSync(googleSession, {
          forceServerCheck: false,
        });
        if (snapshot) return snapshot;
        if (this.pendingAccessState) {
          return createCleanProductionSnapshot();
        }
      } catch {
        const cached = this.inMemorySnapshot || this.readCachedSnapshot();
        if (cached) return cached;
      }
    }

    if (this.inMemorySnapshot) {
      return this.inMemorySnapshot;
    }

    const cached = this.readCachedSnapshot();
    if (cached) return cached;

    return createCleanProductionSnapshot();
  }

  async saveSnapshot(snapshot: AppSnapshot): Promise<void> {
    const meta = this.readMeta();
    const hydrated = hydrateSnapshot(snapshot, meta.rootFolderUrl);
    this.writeCachedSnapshot(hydrated);
    this.pendingSaveSnapshot = hydrated;
    await this.flushSaveQueue();
  }

  async pullLatestFromCloud(): Promise<PullLatestResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      this.setSyncStatus('needs_auth', 'Google 계정에 로그인해 주세요.');
      throw new Error('Google 계정에 로그인한 뒤 최신 데이터를 불러올 수 있습니다.');
    }

    const prevModifiedTime = this.readMeta().remoteModifiedTime;
    const snapshot = await this.syncWorkspaceFromDrive(googleSession, {
      allowFoundingAutoRegister: false,
    });
    const nextModifiedTime = this.readMeta().remoteModifiedTime;

    return {
      snapshot,
      updated: Boolean(nextModifiedTime && nextModifiedTime !== prevModifiedTime),
      remoteModifiedTime: nextModifiedTime,
    };
  }

  async checkRemoteUpdate(): Promise<RemoteUpdateCheckResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    const meta = this.readMeta();
    if (!googleSession || !meta.snapshotFileId) {
      return { hasRemoteUpdate: false, remoteModifiedTime: null, trashed: false };
    }

    try {
      await ensureChurchProxyStateKnown();
      if (isChurchDriveProxyReady()) {
        const res = await googleAuthorizedFetch(
          `${WORKSPACE_SNAPSHOT_API_ENDPOINT}?metaOnly=1`,
          googleSession.accessToken,
          { method: 'GET', credentials: 'same-origin', cache: 'no-store' }
        );
        if (!res.ok) {
          return { hasRemoteUpdate: false, remoteModifiedTime: null, trashed: false };
        }
        const info = (await res.json()) as { modifiedTime?: string | null };
        const remoteModifiedTime =
          typeof info.modifiedTime === 'string' && info.modifiedTime
            ? info.modifiedTime
            : null;
        const hasRemoteUpdate = Boolean(
          remoteModifiedTime &&
            meta.remoteModifiedTime &&
            remoteModifiedTime !== meta.remoteModifiedTime
        );
        return { hasRemoteUpdate, remoteModifiedTime, trashed: false };
      }

      const res = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          meta.snapshotFileId
        )}?fields=modifiedTime,trashed&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
        googleSession.accessToken
      );
      if (!res.ok) {
        return { hasRemoteUpdate: false, remoteModifiedTime: null, trashed: false };
      }
      const info = await res.json();
      const remoteModifiedTime =
        typeof info.modifiedTime === 'string' && info.modifiedTime
          ? info.modifiedTime
          : null;
      const trashed = Boolean(info.trashed);
      const hasRemoteUpdate = Boolean(
        remoteModifiedTime &&
          meta.remoteModifiedTime &&
          remoteModifiedTime !== meta.remoteModifiedTime
      );
      return { hasRemoteUpdate, remoteModifiedTime, trashed };
    } catch {
      return { hasRemoteUpdate: false, remoteModifiedTime: null, trashed: false };
    }
  }

  async syncWorkspaceFolderPermissions(
    memberEmails: string[]
  ): Promise<SyncWorkspacePermissionsResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error('Google 계정에 로그인한 뒤 폴더 권한을 공유할 수 있습니다.');
    }

    await ensureChurchProxyStateKnown();
    if (isChurchDriveProxyReady()) {
      const meta = this.readMeta();
      return {
        sharedCount: 0,
        alreadySharedCount: memberEmails.length,
        skippedEmails: [],
        rootFolderUrl: meta.rootFolderUrl || '',
      };
    }

    const folder = await this.resolveOrCreateRootFolder(googleSession.accessToken);
    const aclRes = await syncFolderAclPermissions(googleSession.accessToken, {
      folderId: folder.id,
      allowedEmails: memberEmails,
      preserveEmails: [googleSession.email],
      revokeUnlisted: false,
    });

    return {
      sharedCount: aclRes.grantedEmails.length,
      alreadySharedCount: aclRes.alreadyAllowedEmails.length,
      skippedEmails: aclRes.skippedEmails,
      rootFolderUrl: folder.webViewLink,
    };
  }

  /**
   * 재정 권한자(canManageFinance) 전용 독립 보안 폴더(`financeDriveRootFolderId`)를
   * 공용 협업 루트와 분리된 위치에 개설·연결하고, 스냅샷·서버 메타·4단 위계·ACL을 동기화한다.
   */
  async ensureFinanceVault(params?: {
    folderIdOrUrl?: string;
    financeMemberEmails?: string[];
    termName?: string;
    revokeUnlisted?: boolean;
  }): Promise<EnsureFinanceVaultResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error(
        'Google 계정에 로그인한 뒤 재정 전용 드라이브 폴더를 설정할 수 있습니다.'
      );
    }

    const meta = this.readMeta();
    const collabRootFolder = await this.resolveOrCreateRootFolder(
      googleSession.accessToken
    );
    const verifiedCollabRoot = await verifyDriveFolderDetailed(
      googleSession.accessToken,
      collabRootFolder.id
    ).catch(() => null);
    const collabOwnerEmail =
      verifiedCollabRoot?.ownerEmail || meta.rootFolderOwnerEmail;
    const collabOwnedByMe =
      typeof verifiedCollabRoot?.ownedByMe === 'boolean'
        ? verifiedCollabRoot.ownedByMe
        : meta.rootFolderOwnedByMe;

    let snapshot = this.readCachedSnapshot();
    if (!snapshot) {
      try {
        const pulled = await this.pullLatestFromCloud();
        snapshot = pulled.snapshot;
      } catch {
        snapshot = createCleanProductionSnapshot({
          email: googleSession.email,
          name: googleSession.name,
        });
      }
    }

    const activeTerm =
      snapshot.terms.find((t) => t.isActive) || snapshot.terms[0];
    const targetTermName =
      params?.termName?.trim() || activeTerm?.name?.trim() || `${new Date().getFullYear()} 회기`;

    let vaultId = '';
    let vaultName = DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME;
    let vaultUrl = '';
    let vaultOwnerEmail: string | undefined;
    let vaultOwnedByMe: boolean | undefined;

    // 1) 사용자가 명시적으로 재정 폴더 URL/ID를 지정한 경우 검증 후 연결
    if (params?.folderIdOrUrl?.trim()) {
      const extractedId = extractWorkspaceFolderIdFromUrl(params.folderIdOrUrl);
      if (!extractedId) {
        throw new Error(
          '유효한 재정 전용 Google Drive 폴더 URL 또는 폴더 ID를 입력해 주세요.'
        );
      }
      if (extractedId === collabRootFolder.id) {
        throw new Error(
          '재정 전용 폴더는 전체 리더가 공유하는 공용 협업 폴더와 분리된 별도 폴더여야 합니다.'
        );
      }
      const verified = await verifyDriveFolderDetailed(
        googleSession.accessToken,
        extractedId
      );
      if (!verified || (!verified.canEdit && !verified.canShare)) {
        throw new Error(
          '선택한 재정 전용 폴더에 편집 또는 공유 권한이 없습니다. 폴더 권한을 확인해 주세요.'
        );
      }
      if (verified.parents?.includes(collabRootFolder.id)) {
        throw new Error(
          '공용 협업 폴더 내부의 하위 폴더는 일반 리더에게 권한이 자동 상속됩니다. 공용 폴더 밖의 독립 폴더를 지정해 주세요.'
        );
      }
      vaultId = verified.id;
      vaultName = verified.name || DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME;
      vaultUrl = verified.url;
      vaultOwnerEmail = verified.ownerEmail;
      vaultOwnedByMe = verified.ownedByMe;
    }

    // 2) 스냅샷·로컬 메타에 이미 등록된 재정 전용 폴더가 유효하면 재사용
    if (!vaultId) {
      const existingVaultId =
        snapshot.workspace.financeDriveRootFolderId?.trim() ||
        meta.financeRootFolderId?.trim() ||
        getStoredFinanceVaultFolderId() ||
        '';
      if (existingVaultId && existingVaultId !== collabRootFolder.id) {
        const verified = await verifyDriveFolderDetailed(
          googleSession.accessToken,
          existingVaultId
        );
        if (
          verified &&
          (verified.canEdit || verified.canAddChildren) &&
          !verified.parents?.includes(collabRootFolder.id)
        ) {
          vaultId = verified.id;
          vaultName = verified.name || DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME;
          vaultUrl = verified.url;
          vaultOwnerEmail = verified.ownerEmail;
          vaultOwnedByMe = verified.ownedByMe;
        }
      }
    }

    // 3) 기존 재정 볼트가 없으면 공용 협업 폴더 소유자(등주교회 계정)일 때만 최상위에 독립 보안 폴더 생성
    //    (공유받은 임원·교역자 계정에서 개인 드라이브로 몰래 생성되는 사고를 원천 차단)
    if (!vaultId) {
      const isNonOwnerOfCollabRoot =
        collabOwnedByMe === false ||
        (Boolean(collabOwnerEmail) &&
          collabOwnerEmail !== googleSession.email.trim().toLowerCase());
      if (isNonOwnerOfCollabRoot) {
        const ownerHint = collabOwnerEmail || '등주교회 공용 계정';
        throw new Error(
          `재정 폴더는 공용 폴더 소유자(${ownerHint}) 드라이브에 생성해야 합니다. 소유자 계정으로 1회 생성하거나 소유자 드라이브 폴더 URL을 연결해 주세요.`
        );
      }

      const preferredFinanceName =
        snapshot.workspace.financeDriveRootFolderName?.trim() ||
        DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME;
      const created = await findOrCreateDriveFolder(
        googleSession.accessToken,
        preferredFinanceName
      );
      const verified = await verifyDriveFolderDetailed(
        googleSession.accessToken,
        created.id
      );

      // 혹시 동명 폴더가 공용 루트 하위에 존재해 조회된 경우, 권한 분리를 위해 독립 최상위 폴더를 명시 생성
      if (verified?.parents?.includes(collabRootFolder.id)) {
        const createIsolatedRes = await googleAuthorizedFetch(
          `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
          googleSession.accessToken,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: preferredFinanceName,
              mimeType: DRIVE_FOLDER_MIME,
            }),
          }
        );
        if (!createIsolatedRes.ok) {
          throw new Error(
            `독립 재정 전용 Drive 폴더 생성 실패 (HTTP ${createIsolatedRes.status})`
          );
        }
        const isolated = (await createIsolatedRes.json()) as {
          id: string;
          name?: string;
          webViewLink?: string;
        };
        vaultId = String(isolated.id);
        vaultName = String(isolated.name || preferredFinanceName);
        vaultUrl =
          String(isolated.webViewLink || '') || buildDriveFolderUrl(vaultId);
        vaultOwnerEmail = googleSession.email.trim().toLowerCase();
        vaultOwnedByMe = true;
      } else {
        vaultId = created.id;
        vaultName = created.name || preferredFinanceName;
        vaultUrl = created.url;
        vaultOwnerEmail =
          verified?.ownerEmail || googleSession.email.trim().toLowerCase();
        vaultOwnedByMe = verified?.ownedByMe ?? true;
      }
    }

    // 4) 스냅샷·로컬 캐시·서버 메타 동기화
    setStoredFinanceVaultFolderId(vaultId);
    this.writeMeta({
      rootFolderOwnerEmail: collabOwnerEmail,
      rootFolderOwnedByMe: collabOwnedByMe,
      financeRootFolderId: vaultId,
      financeRootFolderUrl: vaultUrl,
      financeRootFolderOwnerEmail: vaultOwnerEmail,
      financeRootFolderOwnedByMe: vaultOwnedByMe,
      hasFinanceDriveAccess: true,
    });

    const nextSnapshot: AppSnapshot = {
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        financeDriveRootFolderId: vaultId,
        financeDriveRootFolderName: vaultName,
        financeDriveRootFolderUrl: vaultUrl,
      },
    };
    await this.saveSnapshot(nextSnapshot);

    await registerWorkspaceMeta(googleSession.accessToken, {
      rootFolderId: collabRootFolder.id,
      rootFolderName:
        collabRootFolder.name ||
        nextSnapshot.workspace.driveRootFolderName ||
        DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      rootFolderUrl: collabRootFolder.webViewLink,
      financeRootFolderId: vaultId,
      financeRootFolderName: vaultName,
      financeRootFolderUrl: vaultUrl,
    }).catch(() => null);

    // 5) 재정 권한자 전용 ACL 동기화
    let permissionResult: SyncFinancePermissionsResult | undefined;
    const targetFinanceEmails =
      params?.financeMemberEmails && params.financeMemberEmails.length > 0
        ? params.financeMemberEmails
        : activeTerm
          ? nextSnapshot.members
              .filter(
                (m) =>
                  getMemberEffectiveCapabilities(nextSnapshot, activeTerm.id, m.id)
                    .canManageFinance
              )
              .map((m) => m.email)
              .filter(Boolean)
          : [];

    if (targetFinanceEmails.length > 0 || params?.revokeUnlisted) {
      permissionResult = await this.syncFinanceFolderPermissions(
        targetFinanceEmails,
        { revokeUnlisted: params?.revokeUnlisted ?? false }
      );
    }

    // 6) 4단 표준 위계({financeVault}/{termName}/04_회계_결산 + 공용 Shortcut) 즉시 프로비저닝
    await this.provisionHierarchySafe(
      googleSession.accessToken,
      collabRootFolder.id,
      targetTermName,
      {
        financeRootFolderId: vaultId,
        canManageFinance: true,
        force: true,
      }
    );

    return {
      folderId: vaultId,
      folderName: vaultName,
      folderUrl: vaultUrl,
      snapshot: nextSnapshot,
      permissionResult,
    };
  }

  /**
   * 재정 전용 보안 폴더의 Drive ACL을 `canManageFinance` 멤버 이메일 집합과 일치시킨다.
   * `revokeUnlisted: true`이면 재정 권한이 제거된 비소유자 계정의 Drive 접근 권한을 실제 회수한다.
   */
  async syncFinanceFolderPermissions(
    financeMemberEmails: string[],
    options?: { revokeUnlisted?: boolean }
  ): Promise<SyncFinancePermissionsResult> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      throw new Error(
        'Google 계정에 로그인한 뒤 재정 전용 폴더 권한을 동기화할 수 있습니다.'
      );
    }

    const meta = this.readMeta();
    const cached = this.readCachedSnapshot();
    const financeRootFolderId =
      cached?.workspace.financeDriveRootFolderId?.trim() ||
      meta.financeRootFolderId?.trim() ||
      getStoredFinanceVaultFolderId() ||
      '';

    if (!financeRootFolderId) {
      const ensured = await this.ensureFinanceVault({
        financeMemberEmails,
        revokeUnlisted: options?.revokeUnlisted ?? true,
      });
      return (
        ensured.permissionResult || {
          grantedEmails: [],
          alreadyAllowedEmails: [],
          revokedEmails: [],
          skippedEmails: [],
          financeRootFolderId: ensured.folderId,
          financeRootFolderUrl: ensured.folderUrl,
        }
      );
    }

    const verified = await verifyDriveFolderDetailed(
      googleSession.accessToken,
      financeRootFolderId
    );
    if (!verified || (!verified.canEdit && !verified.canShare)) {
      throw new Error(
        '재정 전용 Drive 폴더의 권한을 관리할 수 없습니다. 폴더 소유자/관리자 계정으로 로그인해 주세요.'
      );
    }

    this.writeMeta({
      financeRootFolderOwnerEmail: verified.ownerEmail,
      financeRootFolderOwnedByMe: verified.ownedByMe,
    });

    const preserveList = [googleSession.email];
    if (verified.ownerEmail) {
      preserveList.push(verified.ownerEmail);
    }

    const aclRes = await syncFolderAclPermissions(googleSession.accessToken, {
      folderId: verified.id,
      allowedEmails: financeMemberEmails,
      preserveEmails: preserveList,
      revokeUnlisted: options?.revokeUnlisted ?? true,
    });

    return {
      ...aclRes,
      financeRootFolderId: verified.id,
      financeRootFolderUrl: verified.url,
      financeRootFolderOwnerEmail: verified.ownerEmail,
    };
  }

  async connectWorkspaceFolder(
    folderIdOrUrl: string
  ): Promise<ConnectWorkspaceFolderResult> {
    const extractedId = extractWorkspaceFolderIdFromUrl(folderIdOrUrl);
    if (!extractedId) {
      throw new Error(
        '유효한 Google Drive 폴더 URL 또는 폴더 ID를 입력해 주세요.'
      );
    }

    let googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      googleSession = await signInWithSharedGoogle({ prompt: 'select_account' });
    }

    const verified = await this.verifyDriveFolder(
      googleSession.accessToken,
      extractedId
    );
    if (!verified) {
      throw new Error(
        '해당 공용 폴더에 접근할 수 없습니다. 회장/임원에게 본인 Google 계정으로 편집 권한 공유를 요청해 주세요.'
      );
    }

    setStoredWorkspaceFolderId(verified.id);
    const verifiedDetailed = await verifyDriveFolderDetailed(
      googleSession.accessToken,
      verified.id
    ).catch(() => null);
    this.writeMeta({
      rootFolderId: verified.id,
      rootFolderUrl: verified.webViewLink,
      rootFolderOwnerEmail: verifiedDetailed?.ownerEmail,
      rootFolderOwnedByMe: verifiedDetailed?.ownedByMe,
      snapshotFileId: undefined,
      remoteModifiedTime: undefined,
      hierarchyTermName: undefined,
      hierarchyRootFolderId: undefined,
      hierarchyFinanceRootFolderId: undefined,
      hierarchyLinks: undefined,
    });

    this.pendingAccessState = null;
    this.evaluatedAccessToken = googleSession.accessToken;

    const snapshot = await this.syncWorkspaceFromDrive(googleSession, {
      allowFoundingAutoRegister: true,
      forceFolder: verified,
    });

    // 관리자가 새 공유 폴더를 바인딩한 경우 서버 워크스페이스 메타도 함께 동기화 (권한 부족/비-Vercel 시 안전 무시)
    await registerWorkspaceMeta(googleSession.accessToken, {
      rootFolderId: verified.id,
      rootFolderName:
        verified.name ||
        snapshot.workspace.driveRootFolderName ||
        DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      rootFolderUrl: verified.webViewLink,
    }).catch(() => null);

    const { session, snapshot: finalSnapshot } =
      await this.ensureApprovedMemberAndSession(googleSession, snapshot, {
        autoEnrollIfMissing: true,
      });

    return {
      snapshot: finalSnapshot,
      session,
      rootFolderId: verified.id,
      rootFolderUrl: verified.webViewLink,
    };
  }

  async savePushSubscription(
    memberId: string,
    subscription: PushSubscriptionJSON
  ): Promise<void> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (googleSession && subscription?.endpoint) {
      const serverRes = await registerPushSubscriptionOnServer(
        googleSession.accessToken,
        { memberId, subscription }
      );
      if (serverRes.available && !serverRes.ok) {
        throw new Error(
          serverRes.error || '서버에 푸시 수신 기기를 등록하지 못했습니다.'
        );
      }
    }

    const snapshot = this.readCachedSnapshot() || (await this.loadSnapshot());
    const alreadyEnabled = snapshot.members.some(
      (m) => m.id === memberId && m.pushEnabled
    );
    if (!alreadyEnabled) {
      const nextSnapshot: AppSnapshot = {
        ...snapshot,
        members: snapshot.members.map((m) =>
          m.id === memberId ? { ...m, pushEnabled: true } : m
        ),
      };
      await this.saveSnapshot(nextSnapshot);
    }
  }

  async dispatchReminder(
    payload: DispatchReminderPayload
  ): Promise<DispatchReminderResult> {
    const snapshot = this.readCachedSnapshot() || (await this.loadSnapshot());
    const nowIso = new Date().toISOString();
    const uniqueRecipients = Array.from(new Set(payload.recipientMemberIds));

    const recipientEmailSet = new Set<string>();
    for (const member of snapshot.members) {
      if (uniqueRecipients.includes(member.id) && member.email?.trim()) {
        recipientEmailSet.add(member.email.trim().toLowerCase());
      }
    }

    const deepLinkUrl =
      payload.taskId && payload.eventId
        ? `./?eventId=${encodeURIComponent(payload.eventId)}&taskId=${encodeURIComponent(
            payload.taskId
          )}`
        : payload.eventId
        ? `./?eventId=${encodeURIComponent(payload.eventId)}`
        : './?tab=notifications';

    const pushTag = payload.taskId
      ? `task-${payload.taskId}`
      : payload.eventId
      ? `event-${payload.eventId}`
      : `notice-${Date.now()}`;

    let pushDeliveredDevices = 0;
    let pushAttemptedDevices = 0;
    let pushConfigured: boolean | undefined;
    const deliveredMemberIdSet = new Set<string>();

    const googleSession = await this.ensureActiveGoogleSession();
    if (googleSession && uniqueRecipients.length > 0) {
      const pushRes = await sendWebPushViaServer(googleSession.accessToken, {
        recipientMemberIds: uniqueRecipients,
        recipientEmails: Array.from(recipientEmailSet),
        title: payload.title,
        body: payload.body,
        url: deepLinkUrl,
        tag: pushTag,
        eventId: payload.eventId,
        taskId: payload.taskId,
      });
      if (pushRes.available) {
        pushConfigured = pushRes.configured;
        pushAttemptedDevices = pushRes.attemptedDevices;
        pushDeliveredDevices = pushRes.deliveredDevices;
        pushRes.deliveredMemberIds.forEach((id) => deliveredMemberIdSet.add(id));
      }
    }

    const newLogs: NotificationLog[] = uniqueRecipients.map((recipientMemberId) => ({
      id: createId('nlog'),
      workspaceId: payload.workspaceId,
      termId: payload.termId,
      eventId: payload.eventId,
      taskId: payload.taskId,
      recipientMemberId,
      senderMemberId: payload.senderMemberId,
      channel: deliveredMemberIdSet.has(recipientMemberId) ? 'WEB_PUSH' : 'IN_APP',
      kind: payload.kind,
      title: payload.title,
      body: payload.body,
      isRead: false,
      createdAt: nowIso,
    }));

    await this.saveSnapshot({
      ...snapshot,
      notificationLogs: [...newLogs, ...snapshot.notificationLogs].slice(
        0,
        MAX_NOTIFICATION_LOGS
      ),
    });

    return {
      sentCount: uniqueRecipients.length,
      pushDeliveredDevices,
      pushAttemptedDevices,
      pushConfigured,
    };
  }
}
