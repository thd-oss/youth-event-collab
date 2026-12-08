import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  Inbox,
  Paperclip,
  Send,
  Shield,
} from 'lucide-react';
import {
  AdminOperationsSubTab,
  AppSnapshot,
  COLOR_PALETTE,
  DriveQuotaInfo,
  EventItem,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  CloudWorkspaceStatus,
  RepositoryMode,
} from '../repositories/DataRepository';
import {
  getMemberEffectiveCapabilities,
  getPrimaryTfContactStandingRole,
} from '../utils/permissions';
import { getEventModeColorToken } from '../utils/planTagEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  ManualReminderModal,
  ManualReminderPayload,
} from '../components/ManualReminderModal';
import {
  ContentZone,
  EmptyStateCard,
  EventGroupHeader,
  HandoffStatusBadge,
  PageHeaderChrome,
  ResponsiveTabStrip,
  RolePill,
  SectionHeader,
  SubGroupHeader,
} from '../components/UiPrimitives';
import { TermStudioView } from './TermStudioView';

interface AdminOperationsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  subTab: AdminOperationsSubTab;
  onChangeSubTab: (tab: AdminOperationsSubTab) => void;
  onSelectEvent?: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
  onQuickHandoffAction: (
    taskId: string,
    nextStatus: 'COMPLETED' | 'REVISION_NEEDED'
  ) => void;
  onDelegateHandoff?: (taskId: string, delegatedStandingRoleId?: string) => void;
  onSendCustomReminder: (payload: ManualReminderPayload) => Promise<void>;
  driveQuota: DriveQuotaInfo | null;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onCreateNewTerm: (params: {
    name: string;
    startDate: string;
    endDate: string;
    advisoryTfCount: number;
    cloneFromTermId?: string;
  }) => void;
  onSwitchTerm: (termId: string) => void;
  onSyncMasterSheet: (direction: 'push' | 'pull') => Promise<void>;
  onOpenOrgChart: () => void;
  onToast: (message: string) => void;
  repositoryMode?: RepositoryMode;
  cloudStatus?: CloudWorkspaceStatus | null;
  onSyncCloudNow?: () => Promise<void>;
  onReconnectGoogle?: () => Promise<void>;
  onShareWorkspaceDriveFolder?: () => Promise<void>;
  onEnsureFinanceVault?: (
    folderIdOrUrl?: string
  ) => Promise<{ folderId: string; folderUrl: string } | null>;
  onSyncFinanceFolderPermissions?: (revokeUnlisted?: boolean) => Promise<void>;
  onConnectWorkspaceFolder?: (folderIdOrUrl: string) => Promise<void>;
  onSignOutGoogle?: () => Promise<void>;
  accessRequests?: AccessRequestItem[];
  pendingAccessCount?: number;
  accessRequestsLoading?: boolean;
  onRefreshAccessRequests?: () => Promise<void>;
  onApproveAccessRequests?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onRejectAccessRequests?: (emails: string[]) => Promise<void>;
  onRemoveAccessRequests?: (emails: string[]) => Promise<void>;
}

type RequestStatusFilter = 'actionable' | 'scheduled' | 'completed';

/**
 * IA v2.1 임원 전용 5번째 1차 탭 '운영'.
 * - [지원 요청]: TF→임원 지원 요청의 영구 정본 (대기·예정·완료 전체 이력 조회 및 회장 배분/처리).
 * - [알림 발송]: 임원 수동 푸시 발송 정본 및 최근 발송 기록.
 * - [멤버 · 직책]: 가입 승인 대기 · 임원 직책 권한 · TF 역할.
 * - [회기 · 템플릿]: 새 회기 · 업무 단계 · 행사 템플릿 · Google/AI 연동.
 */
export const AdminOperationsView: React.FC<AdminOperationsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  subTab,
  onChangeSubTab,
  onSelectEvent,
  onOpenTask,
  onQuickHandoffAction,
  onDelegateHandoff,
  onSendCustomReminder,
  driveQuota,
  onUpdateSnapshot,
  onCreateNewTerm,
  onSwitchTerm,
  onSyncMasterSheet,
  onOpenOrgChart,
  onToast,
  repositoryMode,
  cloudStatus,
  onSyncCloudNow,
  onReconnectGoogle,
  onShareWorkspaceDriveFolder,
  onEnsureFinanceVault,
  onSyncFinanceFolderPermissions,
  onConnectWorkspaceFolder,
  onSignOutGoogle,
  accessRequests = [],
  pendingAccessCount = 0,
  accessRequestsLoading = false,
  onRefreshAccessRequests,
  onApproveAccessRequests,
  onRejectAccessRequests,
  onRemoveAccessRequests,
}) => {
  const today = todayPlainDateIso();
  const [reqFilter, setReqFilter] = useState<RequestStatusFilter>('actionable');
  const [composeOpen, setComposeOpen] = useState(false);

  const capabilities = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const termEvents = useMemo(
    () => snapshot.events.filter((e) => e.termId === activeTerm.id),
    [snapshot.events, activeTerm.id]
  );
  const eventMap = useMemo(
    () => new Map(termEvents.map((e) => [e.id, e])),
    [termEvents]
  );

  const termStandingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const myStandingRoleIds = useMemo(
    () => new Set(capabilities.standingRoles.map((r) => r.id)),
    [capabilities.standingRoles]
  );

  const primaryContactRole = useMemo(
    () => getPrimaryTfContactStandingRole(snapshot, activeTerm.id),
    [snapshot, activeTerm.id]
  );

  const getRoleHolderNames = (roleId: string) =>
    snapshot.memberStandingRoles
      .filter(
        (msr) => msr.termId === activeTerm.id && msr.standingRoleId === roleId
      )
      .map((msr) => snapshot.members.find((m) => m.id === msr.memberId)?.name)
      .filter(Boolean)
      .join('·');

  // 영구 정본: 대기 / 예정 / 완료 전체 이력 분류
  const { actionableList, scheduledList, completedList } = useMemo(() => {
    const actionable: TaskItem[] = [];
    const scheduled: TaskItem[] = [];
    const completed: TaskItem[] = [];

    const relevant = snapshot.tasks
      .filter((t) => eventMap.has(t.eventId) && t.ownerKind === 'STANDING_ROLE')
      .filter((t) => {
        if (capabilities.isPrimaryTfContact || capabilities.canManageAllEvents) {
          return Boolean(t.requiresHandoff || t.targetStandingRoleId);
        }
        if (t.requiresHandoff) {
          return Boolean(
            t.delegatedStandingRoleId &&
              myStandingRoleIds.has(t.delegatedStandingRoleId)
          );
        }
        return Boolean(
          t.targetStandingRoleId && myStandingRoleIds.has(t.targetStandingRoleId)
        );
      })
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));

    relevant.forEach((t) => {
      if (t.status === 'DONE' || t.handoffStatus === 'COMPLETED') {
        completed.push(t);
      } else if (
        t.handoffStatus === 'REQUESTED' ||
        t.handoffStatus === 'REVISION_NEEDED'
      ) {
        actionable.push(t);
      } else {
        scheduled.push(t);
      }
    });

    return {
      actionableList: actionable,
      scheduledList: scheduled,
      completedList: completed.reverse(),
    };
  }, [
    snapshot.tasks,
    eventMap,
    capabilities.isPrimaryTfContact,
    capabilities.canManageAllEvents,
    myStandingRoleIds,
  ]);

  const activeRequestItems =
    reqFilter === 'actionable'
      ? actionableList
      : reqFilter === 'scheduled'
      ? scheduledList
      : completedList;

  // 지원 요청 목록을 행사(상위) → 세부 지원 요청(하위)으로 계열화
  const groupedRequestEvents = useMemo(() => {
    const groupMap = new Map<
      string,
      { event: EventItem; tasks: TaskItem[] }
    >();
    activeRequestItems.forEach((task) => {
      const evt = eventMap.get(task.eventId);
      if (!evt) return;
      const existing = groupMap.get(evt.id);
      if (existing) {
        existing.tasks.push(task);
      } else {
        groupMap.set(evt.id, { event: evt, tasks: [task] });
      }
    });
    return Array.from(groupMap.values());
  }, [activeRequestItems, eventMap]);

  // 최근 수동 발송 기록 (중복 수신자 묶어서 최근 발송 건 표시)
  const recentBroadcasts = useMemo(() => {
    const manualLogs = snapshot.notificationLogs.filter(
      (l) => l.kind === 'MANUAL_REMINDER'
    );
    const grouped = new Map<
      string,
      { title: string; body: string; createdAt: string; recipientCount: number }
    >();
    manualLogs.forEach((log) => {
      const bucketKey = `${log.title}::${log.createdAt.slice(0, 16)}`;
      const existing = grouped.get(bucketKey);
      if (existing) {
        existing.recipientCount += 1;
      } else {
        grouped.set(bucketKey, {
          title: log.title,
          body: log.body,
          createdAt: log.createdAt,
          recipientCount: 1,
        });
      }
    });
    return Array.from(grouped.values()).slice(0, 12);
  }, [snapshot.notificationLogs]);

  const canSendNotify =
    capabilities.canSendReminders ||
    capabilities.canManageAllEvents ||
    capabilities.canManageTerm;

  const tabItems = useMemo(() => {
    const items: Array<{
      id: AdminOperationsSubTab;
      label: string;
      shortLabel?: string;
      icon: React.ReactNode;
      count?: number;
    }> = [
      {
        id: 'requests',
        label: '지원 요청',
        shortLabel: '요청',
        icon: <Inbox className="h-3.5 w-3.5" />,
        count: actionableList.length > 0 ? actionableList.length : undefined,
      },
    ];
    if (canSendNotify) {
      items.push({
        id: 'notify',
        label: '알림 발송',
        shortLabel: '알림',
        icon: <Send className="h-3.5 w-3.5" />,
      });
    }
    if (capabilities.canManageTerm) {
      items.push(
        {
          id: 'members',
          label: '멤버 · 직책',
          shortLabel: '멤버',
          icon: <Shield className="h-3.5 w-3.5" />,
          count: pendingAccessCount > 0 ? pendingAccessCount : undefined,
        },
        {
          id: 'term',
          label: '회기 · 템플릿',
          shortLabel: '회기',
          icon: <CalendarRange className="h-3.5 w-3.5" />,
        }
      );
    }
    return items;
  }, [
    actionableList.length,
    canSendNotify,
    capabilities.canManageTerm,
    pendingAccessCount,
  ]);

  const effectiveSubTab: AdminOperationsSubTab = tabItems.some(
    (t) => t.id === subTab
  )
    ? subTab
    : tabItems[0]?.id || 'requests';

  return (
    <div className="space-y-2.5 md:space-y-4">
      <PageHeaderChrome
        title="운영"
        tabs={
          <div className="w-full sm:w-auto sm:min-w-[440px]">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="임원 운영 메뉴"
              value={effectiveSubTab}
              onChange={onChangeSubTab}
              items={tabItems}
            />
          </div>
        }
      />

      {/* 1. 지원 요청 영구 정본 (대기=Action 순백 / 예정·완료=Reference 틴트) */}
      {effectiveSubTab === 'requests' && (
        <div className="space-y-2.5 md:space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 md:px-0.5">
            <div
              role="tablist"
              aria-label="지원 요청 상태"
              className="inline-flex items-center gap-1 rounded-xl bg-[#E6EAF0]/90 p-1 text-[12px] font-bold ring-1 ring-inset ring-[#DCE2EA]/70"
            >
              {(
                [
                  { id: 'actionable', label: '대기', count: actionableList.length },
                  { id: 'scheduled', label: '예정', count: scheduledList.length },
                  { id: 'completed', label: '완료', count: completedList.length },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={reqFilter === tab.id}
                  onClick={() => setReqFilter(tab.id)}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                    reqFilter === tab.id
                      ? 'bg-white text-[#191F28] shadow-2xs'
                      : 'text-[#6B7684] hover:text-[#191F28]'
                  }`}
                >
                  {tab.label} {tab.count}
                </button>
              ))}
            </div>

            {capabilities.standingRoles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {capabilities.standingRoles.map((r) => (
                  <RolePill
                    key={r.id}
                    label={r.name}
                    colorToken={r.colorToken}
                    size="xs"
                    prefixDot
                  />
                ))}
              </div>
            )}
          </div>

          <ContentZone variant={reqFilter === 'actionable' ? 'action' : 'reference'}>
            {groupedRequestEvents.length === 0 ? (
              <EmptyStateCard
                compact
                icon={<CheckCircle2 className="h-5 w-5 text-[#00A870]" />}
                title={
                  reqFilter === 'actionable'
                    ? '대기 중인 요청이 없어요'
                    : reqFilter === 'scheduled'
                    ? '예정된 요청이 없어요'
                    : '완료된 요청이 없어요'
                }
              />
            ) : (
              <div className="space-y-4">
                {groupedRequestEvents.map(({ event: evt, tasks }) => {
                  const palette =
                    COLOR_PALETTE[getEventModeColorToken(evt)] ||
                    COLOR_PALETTE.blue;

                  return (
                    <div key={evt.id} className="space-y-1">
                      {/* 상위 정보: 행사 헤더 */}
                      <EventGroupHeader
                        title={evt.title}
                        dotColor={palette.dot}
                        meta={
                          <span className="text-[11.5px] font-bold text-[#8B95A1] tabular-nums">
                            {tasks.length}
                          </span>
                        }
                        dDayLabel={formatDDayLabel(evt.startDate, today)}
                        onClick={
                          onSelectEvent ? () => onSelectEvent(evt.id) : undefined
                        }
                      />

                      {/* 하위 정보: 해당 행사의 지원 요청 항목 */}
                      <div className="divide-y divide-[#F0F2F5] pl-2.5">
                        {tasks.map((task) => {
                          const delegatedRole = task.delegatedStandingRoleId
                            ? termStandingRoles.find(
                                (r) => r.id === task.delegatedStandingRoleId
                              )
                            : undefined;

                          return (
                            <div
                              key={task.id}
                              className="@container space-y-2 py-3 first:pt-2 last:pb-1"
                            >
                              <div className="flex flex-col gap-2 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between">
                                <button
                                  type="button"
                                  onClick={() => onOpenTask(task.id)}
                                  className="group min-w-0 flex-1 text-left"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="type-item-title text-ko-wrap min-w-0 flex-1 group-hover:text-[#1B64DA]">
                                      {task.title}
                                    </p>
                                    <div className="flex shrink-0 items-center gap-1">
                                      {delegatedRole && (
                                        <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                                          배분 · {delegatedRole.name}
                                        </span>
                                      )}
                                      <HandoffStatusBadge
                                        status={task.handoffStatus}
                                        compact
                                      />
                                    </div>
                                  </div>

                                  <div className="type-meta mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="whitespace-nowrap font-medium tabular-nums">
                                      {formatKoreanShortDate(task.dueDate)} ·{' '}
                                      {formatDDayLabel(task.dueDate, today)}
                                    </span>
                                    {task.attachments.length > 0 && (
                                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                                        <Paperclip className="h-3 w-3 text-[#8B95A1]" />
                                        {task.attachments.length}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                {reqFilter === 'actionable' && (
                                  <div className="grid shrink-0 grid-cols-2 gap-2 @min-[480px]:flex @min-[480px]:items-center">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onQuickHandoffAction(
                                          task.id,
                                          'REVISION_NEEDED'
                                        )
                                      }
                                      className="min-h-[36px] whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#4E5968] transition hover:border-[#FECDD3] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                                    >
                                      보완 요청
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onQuickHandoffAction(
                                          task.id,
                                          'COMPLETED'
                                        )
                                      }
                                      className="min-h-[36px] whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-[#1B64DA]"
                                    >
                                      지원 완료
                                    </button>
                                  </div>
                                )}
                              </div>

                              {reqFilter !== 'completed' &&
                                capabilities.isPrimaryTfContact &&
                                onDelegateHandoff &&
                                termStandingRoles.length > 1 && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7F9FC] px-3 py-1.5">
                                    <span className="text-[11.5px] font-bold text-[#4E5968]">
                                      담당 배분
                                    </span>
                                    <select
                                      aria-label={`${task.title} 내부 임원 배분`}
                                      value={task.delegatedStandingRoleId || ''}
                                      onChange={(e) =>
                                        onDelegateHandoff(
                                          task.id,
                                          e.target.value || undefined
                                        )
                                      }
                                      className="rounded-lg border border-[#E2E7EE] bg-white px-2.5 py-1 text-[12px] font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                                    >
                                      <option value="">
                                        직접 처리 (
                                        {primaryContactRole?.name || '회장'})
                                      </option>
                                      {termStandingRoles
                                        .filter(
                                          (r) => r.id !== primaryContactRole?.id
                                        )
                                        .map((r) => {
                                          const holders = getRoleHolderNames(
                                            r.id
                                          );
                                          return (
                                            <option key={r.id} value={r.id}>
                                              {r.name}
                                              {holders ? ` (${holders})` : ''}에게
                                              배분
                                            </option>
                                          );
                                        })}
                                    </select>
                                  </div>
                                )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ContentZone>
        </div>
      )}

      {/* 2. 임원 수동 알림 발송 정본 (발송 액션 존 vs 이력 참고 존 분리) */}
      {effectiveSubTab === 'notify' && (
        <div className="space-y-3 md:space-y-5">
          <ContentZone variant="action">
            <SectionHeader
              title="알림 발송"
              action={
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" />
                  <span>알림 작성</span>
                </button>
              }
            />
          </ContentZone>

          <ContentZone variant="reference" className="space-y-3">
            <SubGroupHeader
              label="발송 이력"
              count={`${recentBroadcasts.length}건`}
              tone="default"
            />
            {recentBroadcasts.length === 0 ? (
              <EmptyStateCard
                compact
                icon={<Send className="h-5 w-5 text-[#8B95A1]" />}
                title="발송 이력이 없어요"
              />
            ) : (
              <div className="divide-y divide-[#E7ECF2]">
                {recentBroadcasts.map((item, idx) => (
                  <div
                    key={`${item.createdAt}-${idx}`}
                    className="py-3 first:pt-1 last:pb-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13.5px] font-semibold text-[#191F28]">
                        {item.title}
                      </p>
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] ring-1 ring-[#D6E4FF] tabular-nums">
                        {item.recipientCount}명 발송
                      </span>
                    </div>
                    {item.body && (
                      <p className="type-prose mt-1 line-clamp-2 text-[12.5px]">
                        {item.body}
                      </p>
                    )}
                    <p className="type-meta mt-1 text-[11px]">
                      {new Date(item.createdAt).toLocaleString('ko-KR', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </ContentZone>
        </div>
      )}

      {/* 3. 멤버 · 직책 · TF 역할 */}
      {effectiveSubTab === 'members' && (
        <TermStudioView
          key="studio-members"
          embeddedGroup="members"
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMemberId={currentMember.id}
          canManageTerm={capabilities.canManageTerm}
          canManageFinance={capabilities.canManageFinance}
          driveQuota={driveQuota}
          onUpdateSnapshot={onUpdateSnapshot}
          onCreateNewTerm={onCreateNewTerm}
          onSwitchTerm={onSwitchTerm}
          onSyncMasterSheet={onSyncMasterSheet}
          onOpenOrgChart={onOpenOrgChart}
          onToast={onToast}
          repositoryMode={repositoryMode}
          cloudStatus={cloudStatus}
          onSyncCloudNow={onSyncCloudNow}
          onReconnectGoogle={onReconnectGoogle}
          onShareWorkspaceDriveFolder={onShareWorkspaceDriveFolder}
          onEnsureFinanceVault={onEnsureFinanceVault}
          onSyncFinanceFolderPermissions={onSyncFinanceFolderPermissions}
          onConnectWorkspaceFolder={onConnectWorkspaceFolder}
          onSignOutGoogle={onSignOutGoogle}
          accessRequests={accessRequests}
          pendingAccessCount={pendingAccessCount}
          accessRequestsLoading={accessRequestsLoading}
          onRefreshAccessRequests={onRefreshAccessRequests}
          onApproveAccessRequests={onApproveAccessRequests}
          onRejectAccessRequests={onRejectAccessRequests}
          onRemoveAccessRequests={onRemoveAccessRequests}
        />
      )}

      {/* 4. 회기 · 업무 단계 · 행사 템플릿 · 연동 */}
      {effectiveSubTab === 'term' && (
        <TermStudioView
          key="studio-term"
          embeddedGroup="term"
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMemberId={currentMember.id}
          canManageTerm={capabilities.canManageTerm}
          canManageFinance={capabilities.canManageFinance}
          driveQuota={driveQuota}
          onUpdateSnapshot={onUpdateSnapshot}
          onCreateNewTerm={onCreateNewTerm}
          onSwitchTerm={onSwitchTerm}
          onSyncMasterSheet={onSyncMasterSheet}
          onOpenOrgChart={onOpenOrgChart}
          onToast={onToast}
          repositoryMode={repositoryMode}
          cloudStatus={cloudStatus}
          onSyncCloudNow={onSyncCloudNow}
          onReconnectGoogle={onReconnectGoogle}
          onShareWorkspaceDriveFolder={onShareWorkspaceDriveFolder}
          onEnsureFinanceVault={onEnsureFinanceVault}
          onSyncFinanceFolderPermissions={onSyncFinanceFolderPermissions}
          onConnectWorkspaceFolder={onConnectWorkspaceFolder}
          onSignOutGoogle={onSignOutGoogle}
          accessRequests={accessRequests}
          pendingAccessCount={pendingAccessCount}
          accessRequestsLoading={accessRequestsLoading}
          onRefreshAccessRequests={onRefreshAccessRequests}
          onApproveAccessRequests={onApproveAccessRequests}
          onRejectAccessRequests={onRejectAccessRequests}
          onRemoveAccessRequests={onRemoveAccessRequests}
        />
      )}

      <ManualReminderModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        initialTargetMode="MEMBERS"
        allowGroups
        onSend={onSendCustomReminder}
        onToast={onToast}
      />
    </div>
  );
};
