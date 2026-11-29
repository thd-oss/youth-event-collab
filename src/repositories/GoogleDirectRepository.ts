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
  DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
  extractWorkspaceFolderIdFromUrl,
  getStoredWorkspaceFolderId,
  setStoredWorkspaceFolderId,
} from '../utils/appEdition';
import {
  clearSharedGoogleSession,
  getStoredGoogleLoginHint,
  GoogleAuthSession,
  googleAuthorizedFetch,
  loadStoredGoogleSession,
  signInWithSharedGoogle,
  trySilentGoogleReconnect,
} from '../utils/googleAuthSession';
import { getEventModeColorToken } from '../utils/planTagEngine';
import { createId } from '../utils/scheduleEngine';
import {
  AuthSession,
  CloudSyncState,
  CloudWorkspaceStatus,
  ConnectWorkspaceFolderResult,
  DataRepository,
  DispatchReminderPayload,
  PendingGoogleProfile,
  PullLatestResult,
  RemoteUpdateCheckResult,
  SyncWorkspacePermissionsResult,
} from './DataRepository';

const SNAPSHOT_CACHE_KEY = 'youth_event_collab_google_direct_v1';
const CLOUD_META_STORAGE_KEY = 'youth_event_collab_google_direct_meta_v1';
const SNAPSHOT_FILE_NAME = 'collab_snapshot.json';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const SNAPSHOT_MIME = 'application/json';
const MAX_CANDIDATE_FOLDERS_TO_INSPECT = 5;
const MAX_NOTIFICATION_LOGS = 200;

export const GOOGLE_DIRECT_STATUS_CHANGED_EVENT =
  'deungju-google-direct-status-changed';

interface CloudWorkspaceMeta {
  rootFolderId?: string;
  rootFolderUrl?: string;
  snapshotFileId?: string;
  lastSyncedAt?: string;
  remoteModifiedTime?: string;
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

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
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

  return {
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
    events: Array.isArray(raw.events)
      ? raw.events.map((evt) => ({
          ...evt,
          colorToken: getEventModeColorToken(evt),
        }))
      : [],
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
  };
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
  private hasAttemptedSilentReconnect = false;
  private hasHydratedFromDriveThisRun = false;
  private pendingSaveSnapshot: AppSnapshot | null = null;
  private activeSavePromise: Promise<void> | null = null;

  constructor() {
    // 앱 최초 기동 시 ?folder=<id> 공유 링크 파라미터가 있으면 자동 저장
    captureWorkspaceFolderIdFromLocation();
  }

  private notifyStatusChanged(): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(GOOGLE_DIRECT_STATUS_CHANGED_EVENT));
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

  private readCachedSnapshot(): AppSnapshot | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(SNAPSHOT_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AppSnapshot>;
      const meta = this.readMeta();
      return hydrateSnapshot(parsed, meta.rootFolderUrl);
    } catch {
      return null;
    }
  }

  private writeCachedSnapshot(snapshot: AppSnapshot): void {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
    } catch {
      // private mode 등 스토리지 예외 무시
    }
  }

  private async verifyDriveFolder(
    accessToken: string,
    folderId: string
  ): Promise<DriveFolderRef | null> {
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,name,mimeType,trashed,webViewLink`,
      accessToken
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
      return null;
    }
    return {
      id: String(data.id),
      name: String(data.name || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME),
      webViewLink:
        String(data.webViewLink || '') ||
        `https://drive.google.com/drive/folders/${data.id}`,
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
      )}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&pageSize=5`,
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

    // 내 드라이브 + 공유 문서함 전체에서 워크스페이스 폴더 검색 ('me' in owners 제한 없음)
    const escapedName = escapeDriveQueryLiteral(preferredName);
    const q = `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapedName}' and trashed=false`;
    const listRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,webViewLink,ownedByMe,modifiedTime)&orderBy=modifiedTime%20desc&spaces=drive&pageSize=20`,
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
      'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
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
      )}?alt=media`,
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
        )}?uploadType=media&fields=id,modifiedTime`,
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
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime',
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
    options?: { allowFoundingAutoRegister?: boolean; forceFolder?: DriveFolderRef }
  ): Promise<AppSnapshot> {
    const allowAutoRegister = options?.allowFoundingAutoRegister ?? true;
    this.setSyncStatus('syncing');

    try {
      const folder =
        options?.forceFolder ||
        (await this.resolveOrCreateRootFolder(googleSession.accessToken));
      const snapRef = await this.findSnapshotFileInFolder(
        googleSession.accessToken,
        folder.id
      );

      let snapshot: AppSnapshot;
      let fileRef: DriveSnapshotFileRef;

      if (snapRef) {
        snapshot = await this.downloadSnapshotFromDrive(
          googleSession.accessToken,
          snapRef.id,
          folder.webViewLink
        );
        fileRef = snapRef;

        // 빈 워크스페이스에 처음 로그인한 경우 개설자를 자동 회장으로 등록
        if (allowAutoRegister && snapshot.members.length === 0 && googleSession.email) {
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

      const nowIso = new Date().toISOString();
      this.writeCachedSnapshot(snapshot);
      this.writeMeta({
        rootFolderId: folder.id,
        rootFolderUrl: folder.webViewLink,
        snapshotFileId: fileRef.id,
        remoteModifiedTime: fileRef.modifiedTime,
        lastSyncedAt: nowIso,
      });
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

  private async ensureActiveGoogleSession(): Promise<GoogleAuthSession | null> {
    const existing = loadStoredGoogleSession();
    if (existing) return existing;

    if (!this.hasAttemptedSilentReconnect) {
      this.hasAttemptedSilentReconnect = true;
      const hint = getStoredGoogleLoginHint();
      if (hint) {
        const reconnected = await trySilentGoogleReconnect({ loginHint: hint });
        if (reconnected) {
          return reconnected;
        }
      }
    }
    return null;
  }

  private flushSaveQueue(): Promise<void> {
    if (this.activeSavePromise) {
      return this.activeSavePromise;
    }

    this.activeSavePromise = (async () => {
      while (this.pendingSaveSnapshot) {
        const target = this.pendingSaveSnapshot;
        this.pendingSaveSnapshot = null;

        const googleSession = loadStoredGoogleSession();
        if (!googleSession) {
          this.setSyncStatus(
            'needs_auth',
            'Google 로그인 세션이 만료되어 로컬에만 임시 저장되었습니다. 재로그인 후 동기화해 주세요.'
          );
          return;
        }

        this.setSyncStatus('syncing');
        try {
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
          const uploaded = await this.uploadSnapshotToDrive(
            googleSession.accessToken,
            rootFolderId,
            hydratedTarget,
            snapshotFileId
          );

          this.writeCachedSnapshot(hydratedTarget);
          this.writeMeta({
            rootFolderId,
            rootFolderUrl,
            snapshotFileId: uploaded.id,
            remoteModifiedTime: uploaded.modifiedTime,
            lastSyncedAt: new Date().toISOString(),
          });
          this.setSyncStatus('synced');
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

    return {
      mode: this.mode,
      connectedEmail: googleSession?.email || undefined,
      connectedName: googleSession?.name || undefined,
      rootFolderId: meta.rootFolderId || getStoredWorkspaceFolderId() || undefined,
      rootFolderUrl: meta.rootFolderUrl,
      snapshotFileId: meta.snapshotFileId,
      lastSyncedAt: meta.lastSyncedAt,
      remoteModifiedTime: meta.remoteModifiedTime,
      syncState: effectiveState,
      lastError: this.lastError,
    };
  }

  getPendingGoogleProfile(): PendingGoogleProfile | null {
    if (!loadStoredGoogleSession()) {
      this.pendingGoogleProfile = null;
      return null;
    }
    return this.pendingGoogleProfile;
  }

  async getCurrentSession(): Promise<AuthSession | null> {
    const googleSession = await this.ensureActiveGoogleSession();
    if (!googleSession) {
      this.pendingGoogleProfile = null;
      this.setSyncStatus('needs_auth');
      return null;
    }

    let snapshot = this.readCachedSnapshot();
    if (!snapshot || !this.hasHydratedFromDriveThisRun) {
      try {
        snapshot = await this.syncWorkspaceFromDrive(googleSession, {
          allowFoundingAutoRegister: true,
        });
      } catch {
        // 오프라인/일시 오류 시 기존 로컬 캐시로 폴백
        snapshot = snapshot || createCleanProductionSnapshot();
      }
    }

    const cleanEmail = googleSession.email.trim().toLowerCase();
    const matched = snapshot.members.find(
      (m) => m.email.trim().toLowerCase() === cleanEmail
    );

    if (matched) {
      this.pendingGoogleProfile = null;
      return {
        mode: this.mode,
        memberId: matched.id,
        email: matched.email,
        name: matched.name,
      };
    }

    // Google 로그인은 성공했지만 아직 멤버 명단에 없음 -> 초대 코드 입력 대기 상태
    this.pendingGoogleProfile = {
      email: googleSession.email,
      name: googleSession.name,
      picture: googleSession.picture,
    };
    return null;
  }

  async signInWithGoogle(): Promise<void> {
    const googleSession = await signInWithSharedGoogle({
      prompt: 'select_account',
    });
    this.hasAttemptedSilentReconnect = true;
    await this.syncWorkspaceFromDrive(googleSession, {
      allowFoundingAutoRegister: true,
    });
  }

  async reconnectGoogle(): Promise<AuthSession | null> {
    await this.signInWithGoogle();
    return this.getCurrentSession();
  }

  async signOut(): Promise<void> {
    clearSharedGoogleSession({ revokeToken: true, clearLoginHint: true });
    this.pendingGoogleProfile = null;
    this.hasHydratedFromDriveThisRun = false;
    this.setSyncStatus('needs_auth');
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
    const googleSession = await this.ensureActiveGoogleSession();
    if (googleSession && !this.hasHydratedFromDriveThisRun) {
      try {
        return await this.syncWorkspaceFromDrive(googleSession, {
          allowFoundingAutoRegister: true,
        });
      } catch {
        const cached = this.readCachedSnapshot();
        if (cached) return cached;
      }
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
    const googleSession = loadStoredGoogleSession();
    const meta = this.readMeta();
    if (!googleSession || !meta.snapshotFileId) {
      return { hasRemoteUpdate: false, remoteModifiedTime: null, trashed: false };
    }

    try {
      const res = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          meta.snapshotFileId
        )}?fields=modifiedTime,trashed`,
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

    const folder = await this.resolveOrCreateRootFolder(googleSession.accessToken);

    // 현재 공유 폴더의 권한 목록 조회
    const existingEmails = new Set<string>();
    const listRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folder.id
      )}/permissions?fields=permissions(id,emailAddress,role,type)&pageSize=100`,
      googleSession.accessToken
    );

    if (listRes.ok) {
      const data = await listRes.json();
      for (const perm of data.permissions || []) {
        if (typeof perm.emailAddress === 'string' && perm.emailAddress.trim()) {
          existingEmails.add(perm.emailAddress.trim().toLowerCase());
        }
      }
    }

    const uniqueEmails = Array.from(
      new Set(memberEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))
    );

    let sharedCount = 0;
    let alreadySharedCount = 0;
    const skippedEmails: string[] = [];

    for (const email of uniqueEmails) {
      if (!isValidEmailAddress(email)) {
        skippedEmails.push(email);
        continue;
      }

      if (existingEmails.has(email)) {
        alreadySharedCount += 1;
        continue;
      }

      const shareRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          folder.id
        )}/permissions?sendNotificationEmail=false`,
        googleSession.accessToken,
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

      if (shareRes.ok) {
        sharedCount += 1;
        existingEmails.add(email);
      } else {
        skippedEmails.push(email);
      }
    }

    return {
      sharedCount,
      alreadySharedCount,
      skippedEmails,
      rootFolderUrl: folder.webViewLink,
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
    this.writeMeta({
      rootFolderId: verified.id,
      rootFolderUrl: verified.webViewLink,
      snapshotFileId: undefined,
      remoteModifiedTime: undefined,
    });

    const snapshot = await this.syncWorkspaceFromDrive(googleSession, {
      allowFoundingAutoRegister: true,
      forceFolder: verified,
    });
    const session = await this.getCurrentSession();

    return {
      snapshot,
      session,
      rootFolderId: verified.id,
      rootFolderUrl: verified.webViewLink,
    };
  }

  async savePushSubscription(
    memberId: string,
    _subscription: PushSubscriptionJSON
  ): Promise<void> {
    const snapshot = this.readCachedSnapshot() || (await this.loadSnapshot());
    const nextSnapshot: AppSnapshot = {
      ...snapshot,
      members: snapshot.members.map((m) =>
        m.id === memberId ? { ...m, pushEnabled: true } : m
      ),
    };
    await this.saveSnapshot(nextSnapshot);
  }

  async dispatchReminder(
    payload: DispatchReminderPayload
  ): Promise<{ sentCount: number }> {
    const snapshot = this.readCachedSnapshot() || (await this.loadSnapshot());
    const nowIso = new Date().toISOString();
    const uniqueRecipients = Array.from(new Set(payload.recipientMemberIds));

    const newLogs: NotificationLog[] = uniqueRecipients.map((recipientMemberId) => ({
      id: createId('nlog'),
      workspaceId: payload.workspaceId,
      termId: payload.termId,
      eventId: payload.eventId,
      taskId: payload.taskId,
      recipientMemberId,
      senderMemberId: payload.senderMemberId,
      channel: 'IN_APP',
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

    // 브라우저 Notification 권한이 허용되어 있으면 즉시 네이티브 알림 표시
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      try {
        new window.Notification(payload.title, {
          body: payload.body,
          icon: './icon.svg',
        });
      } catch {
        // 모바일 등 SW 전용 플랫폼 예외 무시
      }
    }

    return { sentCount: uniqueRecipients.length };
  }
}
