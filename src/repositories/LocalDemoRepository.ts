import { AppSnapshot, COLOR_TOKENS, Member, NotificationLog } from '../types/domain';
import { createDeungju2026TestSnapshot } from '../presets/deungju2026TestPreset';
import { getEventModeColorToken } from '../utils/planTagEngine';
import { createId } from '../utils/scheduleEngine';
import {
  AuthSession,
  DataRepository,
  DispatchReminderPayload,
} from './DataRepository';

const SNAPSHOT_STORAGE_KEY = 'youth_event_collab_snapshot_v4_2026';
const DEMO_SESSION_KEY = 'youth_event_collab_demo_session_v4_2026';

export class LocalDemoRepository implements DataRepository {
  readonly mode = 'local_demo' as const;

  private readSnapshotSync(): AppSnapshot {
    try {
      const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppSnapshot;
        if (parsed && parsed.workspace && Array.isArray(parsed.terms)) {
          let hydrated: AppSnapshot = {
            ...parsed,
            workspace: {
              ...parsed.workspace,
              driveRootFolderName:
                parsed.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
            },
            events: Array.isArray(parsed.events)
              ? parsed.events.map((evt) => ({
                  ...evt,
                  colorToken: getEventModeColorToken(evt),
                }))
              : [],
            driveFiles: Array.isArray(parsed.driveFiles) ? parsed.driveFiles : [],
            driveFolders: Array.isArray(parsed.driveFolders)
              ? parsed.driveFolders
              : [],
            driveFolderPermissions: Array.isArray(parsed.driveFolderPermissions)
              ? parsed.driveFolderPermissions
              : [],
            rotationSchedules: Array.isArray(parsed.rotationSchedules)
              ? parsed.rotationSchedules
              : [],
            meetingNotes: Array.isArray(parsed.meetingNotes)
              ? parsed.meetingNotes
              : [],
          };

          // 기존 데모 캐시에 연간계획 메타데이터(planMeta)와 임원 주관 샘플 행사가 없으면 비파괴 보강
          if (
            hydrated.workspace.id === 'ws_youth_demo' &&
            hydrated.events.every((e) => !e.planMeta)
          ) {
            const freshSeed = createDeungju2026TestSnapshot();
            const seedEventMap = new Map(freshSeed.events.map((e) => [e.id, e]));
            const primaryTerm = hydrated.terms[0];
            const seedTerm = freshSeed.terms[0];

            hydrated = {
              ...hydrated,
              terms: hydrated.terms.map((t, idx) =>
                idx === 0 && seedTerm
                  ? {
                      ...t,
                      themeTitle: t.themeTitle || seedTerm.themeTitle,
                      annualGoal: t.annualGoal || seedTerm.annualGoal,
                      planAuthorLabel: t.planAuthorLabel || seedTerm.planAuthorLabel,
                    }
                  : t
              ),
              events: hydrated.events.map((evt) => {
                const seedEvt = seedEventMap.get(evt.id);
                if (!seedEvt) return evt;
                return {
                  ...evt,
                  operationMode: evt.operationMode || seedEvt.operationMode,
                  planMeta: evt.planMeta || seedEvt.planMeta,
                };
              }),
            };

            const seedWorkshop = seedEventMap.get('evt_exec_workshop');
            if (
              seedWorkshop &&
              primaryTerm &&
              !hydrated.events.some((e) => e.id === seedWorkshop.id)
            ) {
              const termRoles = hydrated.standingRoles.filter(
                (r) => r.termId === primaryTerm.id
              );
              const matchedLeadIds = ['회장', '부회장', '서기']
                .map((name) => termRoles.find((r) => r.name === name)?.id)
                .filter((id): id is string => Boolean(id));
              const seedPhase = hydrated.phases.find(
                (p) => p.termId === primaryTerm.id
              );

              hydrated = {
                ...hydrated,
                events: [
                  ...hydrated.events,
                  {
                    ...seedWorkshop,
                    termId: primaryTerm.id,
                    planMeta: seedWorkshop.planMeta
                      ? {
                          ...seedWorkshop.planMeta,
                          leadStandingRoleIds:
                            matchedLeadIds.length > 0
                              ? matchedLeadIds
                              : termRoles.slice(0, 2).map((r) => r.id),
                        }
                      : undefined,
                  },
                ],
                tasks: [
                  ...hydrated.tasks,
                  ...freshSeed.tasks
                    .filter((t) => t.eventId === seedWorkshop.id)
                    .map((t, idx) => ({
                      ...t,
                      phaseId: seedPhase?.id || t.phaseId,
                      targetStandingRoleId:
                        matchedLeadIds[idx === 0 ? 0 : matchedLeadIds.length - 1] ||
                        termRoles[0]?.id,
                    })),
                ],
              };
            }

            this.writeSnapshotSync(hydrated);
          }

          return hydrated;
        }
      }
    } catch {
      // Fallback to fresh demo seed
    }
    const seed = createDeungju2026TestSnapshot();
    this.writeSnapshotSync(seed);
    return seed;
  }

  private writeSnapshotSync(snapshot: AppSnapshot): void {
    try {
      localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors in private mode
    }
  }

  async getCurrentSession(): Promise<AuthSession | null> {
    const snapshot = this.readSnapshotSync();
    const savedId = localStorage.getItem(DEMO_SESSION_KEY);
    if (!savedId) return null;
    const member = snapshot.members.find((m) => m.id === savedId);
    if (!member) return null;
    return {
      mode: 'local_demo',
      memberId: member.id,
      email: member.email,
      name: member.name,
    };
  }

  async signInWithGoogle(): Promise<void> {
    const snapshot = this.readSnapshotSync();
    const defaultMember = snapshot.members[0];
    if (defaultMember) {
      localStorage.setItem(DEMO_SESSION_KEY, defaultMember.id);
    }
  }

  async signOut(): Promise<void> {
    localStorage.removeItem(DEMO_SESSION_KEY);
  }

  async switchDemoMember(memberId: string): Promise<AuthSession> {
    const snapshot = this.readSnapshotSync();
    const member = snapshot.members.find((m) => m.id === memberId) || snapshot.members[0];
    localStorage.setItem(DEMO_SESSION_KEY, member.id);
    return {
      mode: 'local_demo',
      memberId: member.id,
      email: member.email,
      name: member.name,
    };
  }

  async joinWithInviteCode(params: {
    inviteCode: string;
    name: string;
    email: string;
  }): Promise<{ ok: boolean; member?: Member; error?: string }> {
    const snapshot = this.readSnapshotSync();
    const normalizedCode = params.inviteCode.trim().toUpperCase();
    const matchedInvite = snapshot.inviteCodes.find(
      (c) => c.isActive && c.code.trim().toUpperCase() === normalizedCode
    );
    if (!matchedInvite) {
      return {
        ok: false,
        error: '유효하지 않거나 비활성화된 초대 코드입니다. (테스트 코드: YOUTH2026)',
      };
    }

    const trimmedEmail = params.email.trim().toLowerCase();
    const existing = snapshot.members.find(
      (m) => m.email.toLowerCase() === trimmedEmail
    );
    if (existing) {
      localStorage.setItem(DEMO_SESSION_KEY, existing.id);
      return { ok: true, member: existing };
    }

    const newMember: Member = {
      id: createId('mem'),
      workspaceId: snapshot.workspace.id,
      name: params.name.trim() || '새 리더',
      email: trimmedEmail || `leader_${Date.now()}@youth.church`,
      avatarColor: COLOR_TOKENS[snapshot.members.length % COLOR_TOKENS.length],
      icalToken: `ical_${createId('tok')}`,
      pushEnabled: false,
      joinedAt: new Date().toISOString(),
    };

    const nextSnapshot: AppSnapshot = {
      ...snapshot,
      members: [...snapshot.members, newMember],
    };
    this.writeSnapshotSync(nextSnapshot);
    localStorage.setItem(DEMO_SESSION_KEY, newMember.id);
    return { ok: true, member: newMember };
  }

  async loadSnapshot(): Promise<AppSnapshot> {
    return this.readSnapshotSync();
  }

  async saveSnapshot(snapshot: AppSnapshot): Promise<void> {
    this.writeSnapshotSync(snapshot);
  }

  async resetDemoData(): Promise<AppSnapshot> {
    const seed = createDeungju2026TestSnapshot();
    this.writeSnapshotSync(seed);
    if (seed.members[0]) {
      localStorage.setItem(DEMO_SESSION_KEY, seed.members[0].id);
    }
    return seed;
  }

  async savePushSubscription(
    memberId: string,
    _subscription: PushSubscriptionJSON
  ): Promise<void> {
    const snapshot = this.readSnapshotSync();
    const nextSnapshot: AppSnapshot = {
      ...snapshot,
      members: snapshot.members.map((m) =>
        m.id === memberId ? { ...m, pushEnabled: true } : m
      ),
    };
    this.writeSnapshotSync(nextSnapshot);
  }

  async dispatchReminder(
    payload: DispatchReminderPayload
  ): Promise<{ sentCount: number }> {
    const snapshot = this.readSnapshotSync();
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

    this.writeSnapshotSync({
      ...snapshot,
      notificationLogs: [...newLogs, ...snapshot.notificationLogs].slice(0, 200),
    });

    // 브라우저 Notification 권한이 허용되어 있으면 데모에서도 즉시 네이티브 푸시 미리보기 표시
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
        // Ignore on platforms where Notification constructor requires SW registration
      }
    }

    return { sentCount: uniqueRecipients.length };
  }
}
