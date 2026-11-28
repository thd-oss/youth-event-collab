import { AppSnapshot, Member } from '../types/domain';

export type RepositoryMode = 'supabase' | 'local_demo';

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
  kind: 'AUTO_SCHEDULE' | 'HANDOFF' | 'MANUAL_REMINDER';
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
