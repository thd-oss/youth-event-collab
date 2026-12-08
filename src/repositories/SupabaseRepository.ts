import type { SupabaseClient } from '@supabase/supabase-js';
import { AppSnapshot, Member } from '../types/domain';
import { createDemoSnapshot } from '../presets/defaultTermPreset';
import { getEventModeColorToken } from '../utils/planTagEngine';
import {
  AuthSession,
  DataRepository,
  DispatchReminderPayload,
  getSupabaseEnvConfig,
} from './DataRepository';

/**
 * Supabase PostgreSQL + Google OAuth + Edge Functions 실서비스 어댑터.
 * - workspace_snapshots (JSONB SSOT 동기화) + 정규화 테이블 병행 구조를 지원해
 *   프론트엔드의 일관된 스냅샷 쓰기와 서버 Cron/iCal Edge Function의 고속 SQL 조회를 모두 충족합니다.
 */
export class SupabaseRepository implements DataRepository {
  readonly mode = 'supabase' as const;
  private clientPromise: Promise<SupabaseClient> | null = null;

  private getClient(): Promise<SupabaseClient> {
    if (!this.clientPromise) {
      const cfg = getSupabaseEnvConfig();
      this.clientPromise = import('@supabase/supabase-js').then(
        ({ createClient }) =>
          createClient(cfg.url, cfg.anonKey, {
            auth: {
              persistSession: true,
              autoRefreshToken: true,
              detectSessionInUrl: true,
            },
          })
      );
    }
    return this.clientPromise;
  }

  async getCurrentSession(): Promise<AuthSession | null> {
    const client = await this.getClient();
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;

    const { data: memberRow } = await client
      .from('members')
      .select('id, name, email')
      .eq('auth_user_id', data.user.id)
      .maybeSingle();

    if (!memberRow) return null;
    return {
      mode: 'supabase',
      memberId: memberRow.id,
      email: memberRow.email,
      name: memberRow.name,
    };
  }

  async signInWithGoogle(): Promise<void> {
    const client = await this.getClient();
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin + window.location.pathname,
      },
    });
    if (error) throw error;
  }

  async signOut(): Promise<void> {
    const client = await this.getClient();
    await client.auth.signOut();
  }

  async joinWithInviteCode(params: {
    inviteCode: string;
    name: string;
    email: string;
  }): Promise<{ ok: boolean; member?: Member; error?: string }> {
    const client = await this.getClient();
    const { data, error } = await client.rpc('join_workspace_by_invite_code', {
      p_invite_code: params.inviteCode.trim().toUpperCase(),
      p_display_name: params.name.trim(),
      p_email: params.email.trim(),
    });

    if (error) {
      return { ok: false, error: error.message || '초대 코드 확인 중 오류가 발생했습니다.' };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return { ok: false, error: '유효하지 않은 초대 코드입니다.' };
    }

    return {
      ok: true,
      member: {
        id: row.id,
        workspaceId: row.workspace_id,
        name: row.name,
        email: row.email,
        avatarColor: row.avatar_color || 'blue',
        icalToken: row.ical_token,
        pushEnabled: Boolean(row.push_enabled),
        joinedAt: row.joined_at,
      },
    };
  }

  async loadSnapshot(): Promise<AppSnapshot> {
    const client = await this.getClient();
    const { data, error } = await client.rpc('get_workspace_snapshot');
    if (error || !data) {
      return createDemoSnapshot();
    }
    const raw = data as AppSnapshot;
    return {
      ...raw,
      workspace: {
        ...raw.workspace,
        driveRootFolderName:
          raw.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
      },
      events: Array.isArray(raw.events)
        ? raw.events.map((evt) => ({
            ...evt,
            colorToken: getEventModeColorToken(evt),
          }))
        : [],
      driveFiles: Array.isArray(raw.driveFiles) ? raw.driveFiles : [],
      driveFolders: Array.isArray(raw.driveFolders) ? raw.driveFolders : [],
      driveFolderPermissions: Array.isArray(raw.driveFolderPermissions)
        ? raw.driveFolderPermissions
        : [],
      rotationSchedules: Array.isArray(raw.rotationSchedules)
        ? raw.rotationSchedules
        : [],
      meetingNotes: Array.isArray(raw.meetingNotes) ? raw.meetingNotes : [],
    };
  }

  async saveSnapshot(snapshot: AppSnapshot): Promise<void> {
    const client = await this.getClient();
    const { error } = await client.rpc('sync_workspace_snapshot', {
      p_snapshot: snapshot,
    });
    if (error) {
      console.error('[SupabaseRepository] sync_workspace_snapshot failed:', error);
      throw error;
    }
  }

  async savePushSubscription(
    memberId: string,
    subscription: PushSubscriptionJSON
  ): Promise<void> {
    const client = await this.getClient();
    const { error } = await client.from('push_subscriptions').upsert(
      {
        member_id: memberId,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys?.p256dh || '',
        auth: subscription.keys?.auth || '',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'member_id,endpoint' }
    );
    if (error) throw error;
  }

  async dispatchReminder(
    payload: DispatchReminderPayload
  ): Promise<{ sentCount: number }> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('dispatch-reminders', {
      body: {
        mode: 'manual',
        ...payload,
      },
    });
    if (error) throw error;
    return { sentCount: Number(data?.sentCount ?? payload.recipientMemberIds.length) };
  }
}
