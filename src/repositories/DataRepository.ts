import { AppSnapshot, Member, NotificationKind } from '../types/domain';

export type RepositoryMode = 'supabase' | 'google_direct' | 'local_demo';

export type CloudSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'needs_auth'
  | 'conflict'
  | 'error';

export type DriveHierarchyFolderKey =
  | 'term'
  | '01_월례회_자료'
  | '02_공통_연간자료'
  | '03_행사별_TF'
  | '04_회계_결산';

export interface DriveFolderLinkRef {
  id: string;
  name: string;
  url: string;
}

export type DriveHierarchyLinks = Partial<
  Record<DriveHierarchyFolderKey, DriveFolderLinkRef>
>;

export interface CloudWorkspaceStatus {
  mode: RepositoryMode;
  connectedEmail?: string;
  connectedName?: string;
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
  syncState: CloudSyncState;
  lastError?: string;
  hierarchyLinks?: DriveHierarchyLinks;
}

export interface PendingGoogleProfile {
  email: string;
  name: string;
  picture?: string;
}

export interface PullLatestResult {
  snapshot: AppSnapshot;
  updated: boolean;
  remoteModifiedTime?: string;
}

export interface RemoteUpdateCheckResult {
  hasRemoteUpdate: boolean;
  remoteModifiedTime?: string | null;
  trashed?: boolean;
}

export interface SyncWorkspacePermissionsResult {
  sharedCount: number;
  alreadySharedCount: number;
  skippedEmails: string[];
  rootFolderUrl?: string;
}

export interface SyncFinancePermissionsResult {
  grantedEmails: string[];
  alreadyAllowedEmails: string[];
  revokedEmails: string[];
  failedRevokeEmails?: string[];
  skippedEmails: string[];
  financeRootFolderId: string;
  financeRootFolderUrl: string;
  financeRootFolderOwnerEmail?: string;
}

export interface EnsureFinanceVaultResult {
  folderId: string;
  folderName: string;
  folderUrl: string;
  snapshot: AppSnapshot;
  permissionResult?: SyncFinancePermissionsResult;
}

export interface ConnectWorkspaceFolderResult {
  snapshot: AppSnapshot;
  session: AuthSession | null;
  rootFolderId: string;
  rootFolderUrl: string;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequestItem {
  email: string;
  name: string;
  googleName?: string;
  customNameProvided?: boolean;
  picture?: string;
  status: AccessRequestStatus;
  requestedAt: string;
  lastSeenAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  note?: string;
}

export interface PendingAccessState {
  email: string;
  name: string;
  googleName?: string;
  customNameProvided?: boolean;
  picture?: string;
  status: AccessRequestStatus;
  requestedAt: string;
  lastSeenAt?: string;
  note?: string;
}

export interface ApproveAccessRequestInput {
  email: string;
  name?: string;
  /** 기존 조직도 미가입(@youth.church) 멤버 ID에 연결할 때 전달 */
  linkMemberId?: string;
  standingRoleIds?: string[];
  termId?: string;
}

export interface ApproveAccessRequestsResult {
  approvedEmails: string[];
  skippedEmails: string[];
  requests: AccessRequestItem[];
  snapshot: AppSnapshot;
}

export interface RefreshAccessStatusResult {
  session: AuthSession | null;
  pendingAccess: PendingAccessState | null;
  pendingCount: number;
}

export interface AuthSession {
  mode: RepositoryMode;
  memberId: string;
  email: string;
  name: string;
}

export interface CachedBootstrapData {
  session: AuthSession;
  snapshot: AppSnapshot;
}

export interface RememberedAccountInfo {
  name: string;
  email: string;
}

export type CloudBootOutcome =
  | {
      status: 'ready';
      session: AuthSession;
      snapshot: AppSnapshot;
    }
  | {
      status: 'needs_auth';
      snapshot: AppSnapshot;
      rememberedAccount?: RememberedAccountInfo;
    }
  | {
      status: 'pending_access';
      snapshot: AppSnapshot;
    }
  | {
      status: 'pending_invite';
      snapshot: AppSnapshot;
    }
  | {
      status: 'network_error';
      error: string;
      cachedBootstrap: CachedBootstrapData | null;
      fallbackSnapshot: AppSnapshot;
    };

export interface DispatchReminderPayload {
  workspaceId: string;
  termId: string;
  eventId?: string;
  taskId?: string;
  recipientMemberIds: string[];
  senderMemberId: string;
  kind: NotificationKind;
  title: string;
  body: string;
}

export interface DispatchReminderResult {
  sentCount: number;
  pushDeliveredDevices?: number;
  pushAttemptedDevices?: number;
  pushConfigured?: boolean;
}

export interface DataRepository {
  readonly mode: RepositoryMode;
  getCachedBootstrap?(): CachedBootstrapData | null;
  bootstrapSessionAndSync?(options?: {
    forceRefresh?: boolean;
  }): Promise<CloudBootOutcome>;
  getCurrentSession(): Promise<AuthSession | null>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  joinWithInviteCode(params: {
    inviteCode: string;
    name: string;
    email: string;
  }): Promise<{ ok: boolean; member?: Member; error?: string }>;
  loadSnapshot(): Promise<AppSnapshot>;
  saveSnapshot(snapshot: AppSnapshot): Promise<void>;
  resetDemoData?(): Promise<AppSnapshot>;
  switchDemoMember?(memberId: string): Promise<AuthSession>;
  savePushSubscription(
    memberId: string,
    subscription: PushSubscriptionJSON
  ): Promise<void>;
  dispatchReminder(
    payload: DispatchReminderPayload
  ): Promise<DispatchReminderResult>;
  getCloudStatus?(): CloudWorkspaceStatus;
  getPendingGoogleProfile?(): PendingGoogleProfile | null;
  reconnectGoogle?(): Promise<AuthSession | null>;
  pullLatestFromCloud?(): Promise<PullLatestResult>;
  checkRemoteUpdate?(): Promise<RemoteUpdateCheckResult>;
  syncWorkspaceFolderPermissions?(
    memberEmails: string[]
  ): Promise<SyncWorkspacePermissionsResult>;
  ensureFinanceVault?(params?: {
    folderIdOrUrl?: string;
    financeMemberEmails?: string[];
    termName?: string;
    revokeUnlisted?: boolean;
  }): Promise<EnsureFinanceVaultResult>;
  syncFinanceFolderPermissions?(
    financeMemberEmails: string[],
    options?: { revokeUnlisted?: boolean }
  ): Promise<SyncFinancePermissionsResult>;
  connectWorkspaceFolder?(
    folderIdOrUrl: string
  ): Promise<ConnectWorkspaceFolderResult>;
  ensureDriveHierarchy?(
    termName: string,
    options?: { canManageFinance?: boolean }
  ): Promise<DriveHierarchyLinks | null>;
  getPendingAccessState?(): PendingAccessState | null;
  getPendingAccessCount?(): number;
  refreshAccessStatus?(): Promise<RefreshAccessStatusResult>;
  updatePendingAccessName?(displayName: string): Promise<PendingAccessState | null>;
  listAccessRequests?(): Promise<AccessRequestItem[]>;
  approveAccessRequests?(
    items: ApproveAccessRequestInput[]
  ): Promise<ApproveAccessRequestsResult>;
  rejectAccessRequests?(emails: string[]): Promise<AccessRequestItem[]>;
  removeAccessRequests?(emails: string[]): Promise<AccessRequestItem[]>;
}

export function getSupabaseEnvConfig(): {
  url: string;
  anonKey: string;
  isConfigured: boolean;
} {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
  const anonKey =
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  return {
    url,
    anonKey,
    isConfigured: Boolean(url && anonKey),
  };
}
