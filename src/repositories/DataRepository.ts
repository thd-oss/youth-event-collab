import { AppSnapshot, Member, NotificationKind } from '../types/domain';

export type RepositoryMode = 'supabase' | 'google_direct' | 'local_demo';

export type CloudSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'needs_auth'
  | 'conflict'
  | 'error';

export interface CloudWorkspaceStatus {
  mode: RepositoryMode;
  connectedEmail?: string;
  connectedName?: string;
  rootFolderId?: string;
  rootFolderUrl?: string;
  snapshotFileId?: string;
  lastSyncedAt?: string;
  remoteModifiedTime?: string;
  syncState: CloudSyncState;
  lastError?: string;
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

export interface ConnectWorkspaceFolderResult {
  snapshot: AppSnapshot;
  session: AuthSession | null;
  rootFolderId: string;
  rootFolderUrl: string;
}

export interface AuthSession {
  mode: RepositoryMode;
  memberId: string;
  email: string;
  name: string;
}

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

export interface DataRepository {
  readonly mode: RepositoryMode;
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
  dispatchReminder(payload: DispatchReminderPayload): Promise<{ sentCount: number }>;
  getCloudStatus?(): CloudWorkspaceStatus;
  getPendingGoogleProfile?(): PendingGoogleProfile | null;
  reconnectGoogle?(): Promise<AuthSession | null>;
  pullLatestFromCloud?(): Promise<PullLatestResult>;
  checkRemoteUpdate?(): Promise<RemoteUpdateCheckResult>;
  syncWorkspaceFolderPermissions?(
    memberEmails: string[]
  ): Promise<SyncWorkspacePermissionsResult>;
  connectWorkspaceFolder?(
    folderIdOrUrl: string
  ): Promise<ConnectWorkspaceFolderResult>;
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
