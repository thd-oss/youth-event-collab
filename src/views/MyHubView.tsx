import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  Paperclip,
  Users,
} from 'lucide-react';
import {
  ActiveTab,
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import {
  getMemberEffectiveCapabilities,
  getPrimaryTfContactStandingRole,
} from '../utils/permissions';
import { getEventModeColorToken } from '../utils/planTagEngine';
import {
  getEventProgress,
  getMemberTermTfEvents,
  getTaskOwnerLabel,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  buildGoogleCalendarUrl,
  buildSubscriptionFeedUrl,
} from '../utils/icalGenerator';
import {
  EmptyStateCard,
  HandoffStatusBadge,
  KpiTile,
  RolePill,
  SectionHeader,
} from '../components/UiPrimitives';
import { HomeMokjangBudgetCard } from '../components/HomeMokjangBudgetCard';

interface MyHubViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onQuickHandoffAction: (
    taskId: string,
    nextStatus: 'COMPLETED' | 'REVISION_NEEDED'
  ) => void;
  onDelegateHandoff?: (taskId: string, delegatedStandingRoleId?: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenBudgetStatusTab: () => void;
  onOpenFinanceMode?: () => void;
  onToast?: (message: string) => void;
}

export const MyHubView: React.FC<MyHubViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSelectEvent,
  onOpenTask,
  onToggleTaskDone,
  onQuickHandoffAction,
  onDelegateHandoff,
  onNavigateTab,
  onOpenBudgetStatusTab,
  onOpenFinanceMode,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const [bucketFilter, setBucketFilter] = useState<'all' | 'week'>('all');
  const [copiedIcs, setCopiedIcs] = useState(false);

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

  const myTfEvents = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const myStandingRoleIds = useMemo(
    () => new Set(capabilities.standingRoles.map((r) => r.id)),
    [capabilities.standingRoles]
  );

  const termStandingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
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

  // 상시 직책 인박스 (#5 회장 단일 접수 + 내부 임원 배분 2단계 흐름)
  const { actionableInbox, scheduledInbox } = useMemo(() => {
    if (!capabilities.canReceiveHandoff || myStandingRoleIds.size === 0) {
      return { actionableInbox: [] as TaskItem[], scheduledInbox: [] as TaskItem[] };
    }
    const allStanding = snapshot.tasks
      .filter((t) => {
        if (
          !eventMap.has(t.eventId) ||
          t.ownerKind !== 'STANDING_ROLE' ||
          t.status === 'DONE' ||
          t.handoffStatus === 'COMPLETED'
        ) {
          return false;
        }
        // 1) 대표 소통 창구(회장): 모든 TF→임원 지원 요청(requiresHandoff) 단일 접수 + 본인 직책 업무
        if (capabilities.isPrimaryTfContact) {
          if (t.requiresHandoff) return true;
          if (t.delegatedStandingRoleId && myStandingRoleIds.has(t.delegatedStandingRoleId)) {
            return true;
          }
          return Boolean(
            t.targetStandingRoleId && myStandingRoleIds.has(t.targetStandingRoleId)
          );
        }
        // 2) 일반 임원(회계·총무·서기·부회장): 회장이 배분한 핸드오프 요청 OR 직접 배정된 비핸드오프 임원 업무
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

    const actionable: TaskItem[] = [];
    const scheduled: TaskItem[] = [];
    allStanding.forEach((t) => {
      if (t.handoffStatus === 'REQUESTED' || t.handoffStatus === 'REVISION_NEEDED') {
        actionable.push(t);
      } else {
        scheduled.push(t);
      }
    });
    return { actionableInbox: actionable, scheduledInbox: scheduled };
  }, [
    snapshot.tasks,
    eventMap,
    capabilities.canReceiveHandoff,
    capabilities.isPrimaryTfContact,
    myStandingRoleIds,
  ]);

  // 나에게 연결된 미완료 업무를 시간 버킷(지연·오늘 / 이번 주 7일 / 예정)으로 계열화
  const taskBuckets = useMemo(() => {
    const myOpen = snapshot.tasks
      .filter((t) => eventMap.has(t.eventId) && t.status !== 'DONE')
      .filter((t) =>
        resolveTaskOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
      )
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));

    const overdueOrToday: TaskItem[] = [];
    const thisWeek: TaskItem[] = [];
    const later: TaskItem[] = [];

    myOpen.forEach((t) => {
      const diff = diffCalendarDays(today, t.dueDate);
      if (diff <= 0) overdueOrToday.push(t);
      else if (diff <= 7) thisWeek.push(t);
      else later.push(t);
    });

    return {
      total: myOpen.length,
      urgentCount: overdueOrToday.length + thisWeek.length,
      overdueOrToday,
      thisWeek,
      later,
    };
  }, [snapshot, activeTerm.id, currentMember.id, eventMap, today]);

  const unreadCount = useMemo(
    () =>
      snapshot.notificationLogs.filter(
        (n) => n.recipientMemberId === currentMember.id && !n.isRead
      ).length,
    [snapshot.notificationLogs, currentMember.id]
  );

  const myTasksFeed = buildSubscriptionFeedUrl(currentMember.icalToken, 'my_tasks');

  const renderTaskRow = (task: TaskItem) => {
    const evt = eventMap.get(task.eventId);
    const evtPalette = evt
      ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
      : COLOR_PALETTE.slate;
    const owner = getTaskOwnerLabel(snapshot, task);
    const diff = diffCalendarDays(today, task.dueDate);
    const isOverdue = diff < 0;
    const gcalUrl = buildGoogleCalendarUrl({
      title: `[${evt?.title || '청년부'}] ${task.title}`,
      startDate: task.dueDate,
      details: `담당: ${owner.label}\n${task.description}`,
    });

    return (
      <div
        key={task.id}
        className="@container flex items-center justify-between gap-2.5 py-3 transition first:pt-1 last:pb-0 @min-[620px]/main:rounded-2xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:bg-white @min-[620px]/main:px-3.5 @min-[620px]/main:py-3 @min-[620px]/main:first:pt-3 @min-[620px]/main:last:pb-3 @min-[620px]/main:hover:border-[#C9CFD6]"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className="ui-target-btn mt-0.5 flex shrink-0 items-center justify-center text-[#B0B8C1] transition hover:text-[#3182F6]"
          >
            {task.status === 'DONE' ? (
              <CheckCircle2 className="h-[19px] w-[19px] text-[#00A870]" />
            ) : (
              <Circle className="h-[19px] w-[19px]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenTask(task.id)}
            className="group min-w-0 flex-1 text-left"
          >
            <p className="text-ko-wrap line-clamp-2 text-[14.5px] font-semibold leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
              {task.title}
            </p>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] font-medium text-[#6B7684]">
              <span className="inline-flex min-w-0 max-w-[11rem] items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: evtPalette.dot }}
                />
                <span className="min-w-0 truncate">{evt?.title}</span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                ·
              </span>
              <span className="max-w-[10rem] truncate text-[#4E5968]">
                {owner.label}
              </span>
              <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                ·
              </span>
              <span
                className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${
                  isOverdue ? 'text-[#D92D20]' : 'text-[#4E5968]'
                }`}
              >
                {formatDDayLabel(task.dueDate, today)}
              </span>
              {task.attachments.length > 0 && (
                <span className="hidden shrink-0 items-center gap-0.5 text-[#6B7684] tabular-nums @min-[360px]:inline-flex">
                  <Paperclip className="h-3 w-3 shrink-0" />
                  {task.attachments.length}
                </span>
              )}
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="@min-[400px]:hidden">
            <HandoffStatusBadge status={task.handoffStatus} compact />
          </span>
          <span className="hidden @min-[400px]:inline-flex">
            <HandoffStatusBadge status={task.handoffStatus} />
          </span>
          <a
            href={gcalUrl}
            target="_blank"
            rel="noreferrer"
            title="구글 캘린더에 추가"
            aria-label={`${task.title} 구글 캘린더에 추가`}
            className="ui-target-btn hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F2F4F6] text-[#6B7684] transition hover:bg-[#E8F3FF] hover:text-[#1B64DA] @min-[420px]:flex"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2 @min-[620px]/main:space-y-5">
      {/* 컴팩트 단일 요약 스트립 (<620px 메인 컨테이너) */}
      <section className="bg-white px-4 pt-3.5 pb-4 @min-[620px]/main:hidden">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <h2 className="shrink-0 whitespace-nowrap text-[17px] font-bold tracking-tight text-[#191F28]">
              {currentMember.name}님
            </h2>
            <span className="min-w-0 truncate text-[12.5px] font-medium text-[#6B7684]">
              {capabilities.standingRoles.length > 0
                ? capabilities.standingRoles.map((r) => r.name).join(' · ')
                : '청년부 리더십'}
            </span>
          </div>
          <span className="shrink-0 whitespace-nowrap text-[11.5px] font-medium text-[#8B95A1]">
            {activeTerm.name}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-[#F7F8FA] p-1">
          <button
            type="button"
            onClick={() => setBucketFilter('all')}
            aria-pressed={bucketFilter === 'all'}
            className={`flex flex-col items-center justify-center rounded-xl px-1.5 py-2 text-center transition ${
              bucketFilter === 'all'
                ? 'bg-white shadow-2xs ring-1 ring-[#E5E8EB]'
                : 'hover:bg-white/60'
            }`}
          >
            <span className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
              직책 요청
            </span>
            <span
              className={`mt-0.5 whitespace-nowrap text-[16px] font-bold tabular-nums ${
                actionableInbox.length > 0 ? 'text-[#1B64DA]' : 'text-[#191F28]'
              }`}
            >
              {actionableInbox.length}건
            </span>
          </button>
          <button
            type="button"
            onClick={() =>
              setBucketFilter((prev) => (prev === 'week' ? 'all' : 'week'))
            }
            aria-pressed={bucketFilter === 'week'}
            className={`flex flex-col items-center justify-center rounded-xl px-1.5 py-2 text-center transition ${
              bucketFilter === 'week'
                ? 'bg-[#EEF5FF] ring-1 ring-[#3182F6]/45'
                : 'hover:bg-white/60'
            }`}
          >
            <span
              className={`whitespace-nowrap text-[11px] font-semibold ${
                bucketFilter === 'week' ? 'text-[#1B64DA]' : 'text-[#6B7684]'
              }`}
            >
              7일 마감
            </span>
            <span
              className={`mt-0.5 whitespace-nowrap text-[16px] font-bold tabular-nums ${
                taskBuckets.overdueOrToday.length > 0
                  ? 'text-[#C81E2B]'
                  : 'text-[#B45309]'
              }`}
            >
              {taskBuckets.urgentCount}건
            </span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('roster')}
            className="flex flex-col items-center justify-center rounded-xl px-1.5 py-2 text-center transition hover:bg-white/60"
          >
            <span className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
              참여 TF
            </span>
            <span
              className={`mt-0.5 whitespace-nowrap text-[16px] font-bold tabular-nums ${
                myTfEvents.length >= activeTerm.advisoryTfCount
                  ? 'text-[#007A52]'
                  : 'text-[#191F28]'
              }`}
            >
              {myTfEvents.length}/{activeTerm.advisoryTfCount}
            </span>
          </button>
        </div>
      </section>

      {/* 풀 요약 헤더 (>=620px 메인 컨테이너) */}
      <section className="hidden space-y-3.5 @min-[620px]/main:block">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-ko-wrap text-[21px] font-bold tracking-tight text-[#191F28]">
              {currentMember.name}님의 업무 허브
            </h2>
            <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684] ring-1 ring-[#E5E8EB]">
              {activeTerm.name}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {capabilities.standingRoles.length > 0 ? (
              capabilities.standingRoles.map((role) => (
                <RolePill
                  key={role.id}
                  label={role.name}
                  colorToken={role.colorToken}
                  size="sm"
                  prefixDot
                />
              ))
            ) : (
              <RolePill label="청년부 리더십" colorToken="slate" size="sm" />
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 @2xl/main:grid-cols-4">
          <KpiTile
            label="처리할 직책 요청"
            value={`${actionableInbox.length}건`}
            sublabel={
              scheduledInbox.length > 0 ? `예정 ${scheduledInbox.length}건` : '대기 없음'
            }
            tone={actionableInbox.length > 0 ? 'blue' : 'default'}
            onClick={() => setBucketFilter('all')}
          />
          <KpiTile
            label="7일 이내 마감"
            value={`${taskBuckets.urgentCount}건`}
            sublabel={`미완료 ${taskBuckets.total}건`}
            tone={taskBuckets.overdueOrToday.length > 0 ? 'rose' : 'amber'}
            active={bucketFilter === 'week'}
            onClick={() =>
              setBucketFilter((prev) => (prev === 'week' ? 'all' : 'week'))
            }
          />
          <KpiTile
            label="참여 중인 TF"
            value={`${myTfEvents.length}개`}
            sublabel={`권장 ${activeTerm.advisoryTfCount}개`}
            tone={
              myTfEvents.length >= activeTerm.advisoryTfCount ? 'emerald' : 'default'
            }
            onClick={() => onNavigateTab('roster')}
          />
          <KpiTile
            label="안 읽은 알림"
            value={
              <span className="inline-flex items-center gap-1">
                <span>{unreadCount}건</span>
                <ChevronRight
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#B0B8C1]"
                />
              </span>
            }
            sublabel={unreadCount > 0 ? '확인 필요' : '모두 확인'}
            tone={unreadCount > 0 ? 'rose' : 'default'}
            onClick={() => onNavigateTab('notifications')}
          />
        </div>
      </section>

      {/* 권한별 목장 사역비(심방비·회식비) 현황 대시보드 카드 */}
      <HomeMokjangBudgetCard
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        onOpenBudgetStatusTab={onOpenBudgetStatusTab}
        onOpenFinanceMode={onOpenFinanceMode}
      />

      {/* L2: 좁은 컨테이너 1컬럼 / 넓은 컨테이너(@3xl/main >= 768px) 2컬럼 대시보드 */}
      <div className="grid grid-cols-1 gap-2 @min-[620px]/main:gap-5 @3xl/main:grid-cols-[minmax(0,1.45fr)_minmax(18.75rem,1fr)] @3xl/main:items-start">
        {/* 좌측 주 실행 레일 */}
        <div className="min-w-0 space-y-2 @min-[620px]/main:space-y-5">
          {/* 상시 직책 인박스 */}
          {capabilities.canReceiveHandoff && capabilities.standingRoles.length > 0 && (
            <section className="space-y-3 bg-white px-4 py-4 @min-[620px]/main:space-y-4 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-5">
              <SectionHeader
                title={
                  capabilities.isPrimaryTfContact
                    ? `${primaryContactRole?.name || '회장'} 대표 접수함 (TF → 임원)`
                    : '지금 처리할 직책 요청'
                }
                badge={
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
                    {actionableInbox.length}건
                  </span>
                }
                meta={
                  <span className="inline-flex flex-wrap items-center gap-1">
                    {capabilities.standingRoles.map((role) => (
                      <RolePill
                        key={role.id}
                        label={role.name}
                        colorToken={role.colorToken}
                        size="xs"
                      />
                    ))}
                  </span>
                }
              />

              {actionableInbox.length === 0 ? (
                <div className="flex items-center gap-2 rounded-xl bg-[#F7F8FA] px-3.5 py-3 text-[13px] font-medium text-[#6B7684]">
                  <CheckCircle2
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-[#00A870]"
                  />
                  <span>
                    {capabilities.isPrimaryTfContact
                      ? '접수 대기 중인 TF 지원 요청 없음'
                      : '배분·대기 중인 요청 없음'}
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-[#F2F4F6] @min-[620px]/main:space-y-2.5 @min-[620px]/main:divide-y-0">
                  {actionableInbox.map((task) => {
                    const evt = eventMap.get(task.eventId);
                    const palette = evt
                      ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
                      : COLOR_PALETTE.blue;
                    const delegatedRole = task.delegatedStandingRoleId
                      ? termStandingRoles.find(
                          (r) => r.id === task.delegatedStandingRoleId
                        )
                      : undefined;
                    return (
                      <div
                        key={task.id}
                        className="@container space-y-2.5 py-3.5 transition first:pt-1 last:pb-0 @min-[620px]/main:rounded-2xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:bg-white @min-[620px]/main:p-4 @min-[620px]/main:first:pt-4 @min-[620px]/main:last:pb-4 @min-[620px]/main:hover:border-[#C9CFD6]"
                      >
                        <div className="flex flex-col gap-2.5 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between">
                          <button
                            type="button"
                            onClick={() => onOpenTask(task.id)}
                            className="group min-w-0 flex-1 text-left"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <p className="text-ko-wrap min-w-0 flex-1 text-[14.5px] font-bold leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
                                {task.title}
                              </p>
                              <div className="flex shrink-0 items-center gap-1">
                                {delegatedRole && (
                                  <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                                    {capabilities.isPrimaryTfContact
                                      ? `배분 · ${delegatedRole.name}`
                                      : `${primaryContactRole?.name || '회장'} 배분 요청`}
                                  </span>
                                )}
                                <HandoffStatusBadge
                                  status={task.handoffStatus}
                                  className="shrink-0"
                                />
                              </div>
                            </div>
                            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684]">
                              {evt && (
                                <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-[#4E5968]">
                                  <span
                                    aria-hidden="true"
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: palette.dot }}
                                  />
                                  <span className="min-w-0 truncate">{evt.title}</span>
                                </span>
                              )}
                              <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                                ·
                              </span>
                              <span className="shrink-0 whitespace-nowrap font-medium tabular-nums">
                                {formatKoreanShortDate(task.dueDate)} ·{' '}
                                {formatDDayLabel(task.dueDate, today)}
                              </span>
                              {task.attachments.length > 0 && (
                                <>
                                  <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                                    ·
                                  </span>
                                  <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
                                    <Paperclip className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                                    {task.attachments.length}
                                  </span>
                                </>
                              )}
                            </div>
                          </button>

                          <div className="grid shrink-0 grid-cols-2 gap-2 @min-[480px]:flex @min-[480px]:items-center">
                            <button
                              type="button"
                              onClick={() =>
                                onQuickHandoffAction(task.id, 'REVISION_NEEDED')
                              }
                              className="min-h-[38px] whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#4E5968] transition hover:border-[#FECDD3] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                            >
                              보완 요청
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onQuickHandoffAction(task.id, 'COMPLETED')
                              }
                              className="min-h-[38px] whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#1B64DA]"
                            >
                              지원 완료
                            </button>
                          </div>
                        </div>

                        {/* 회장 전용 인라인 내부 임원 배분 선택기 */}
                        {capabilities.isPrimaryTfContact &&
                          onDelegateHandoff &&
                          termStandingRoles.length > 1 && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAFBFD] px-3 py-2 ring-1 ring-[#ECEFF2]">
                              <span className="text-[11.5px] font-bold text-[#4E5968]">
                                임원 내부 배분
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
                                className="rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[12px] font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                              >
                                <option value="">
                                  직접 처리 ({primaryContactRole?.name || '회장'})
                                </option>
                                {termStandingRoles
                                  .filter((r) => r.id !== primaryContactRole?.id)
                                  .map((r) => {
                                    const holders = getRoleHolderNames(r.id);
                                    return (
                                      <option key={r.id} value={r.id}>
                                        {r.name}
                                        {holders ? ` (${holders})` : ''}에게 배분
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
              )}

              {/* 미래 예정 직책 업무는 네이티브 <details>로 접어 시선 노이즈 제거 */}
              {scheduledInbox.length > 0 && (
                <details className="@container tds-details">
                  <summary>
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="whitespace-nowrap">예정된 지원</span>
                      <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-bold text-[#333D4B] tabular-nums ring-1 ring-[#E5E8EB]">
                        {scheduledInbox.length}건
                      </span>
                      <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-medium text-[#6B7684]">
                        TF 준비중
                      </span>
                    </span>
                  </summary>
                  <div className="divide-y divide-[#F2F4F6] border-t border-[#E5E8EB] px-3 py-1">
                    {scheduledInbox.map((task) => {
                      const evt = eventMap.get(task.eventId);
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => onOpenTask(task.id)}
                          className="flex w-full flex-col gap-0.5 py-2.5 text-left transition hover:text-[#1B64DA] @min-[440px]:flex-row @min-[440px]:items-center @min-[440px]:justify-between @min-[440px]:gap-2"
                        >
                          <div className="text-ko-wrap min-w-0 flex-1 text-[13px]">
                            <span className="font-semibold text-[#191F28]">
                              {task.title}
                            </span>
                            {evt && (
                              <>
                                <span aria-hidden="true" className="mx-1.5 text-[#D1D6DB]">
                                  ·
                                </span>
                                <span className="font-medium text-[#6B7684]">
                                  {evt.title}
                                </span>
                              </>
                            )}
                          </div>
                          <span className="shrink-0 whitespace-nowrap text-[11.5px] font-medium text-[#6B7684] tabular-nums">
                            {formatKoreanShortDate(task.dueDate)} ·{' '}
                            {formatDDayLabel(task.dueDate, today)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </details>
              )}
            </section>
          )}

          {/* 시간순 내 담당 업무 */}
          <section className="space-y-3.5 bg-white px-4 py-4 @min-[620px]/main:space-y-4 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-5">
            <SectionHeader
              title="내 담당 업무"
              action={
                <div className="inline-flex flex-wrap rounded-xl bg-[#F2F4F6] p-0.5 text-[12px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setBucketFilter('all')}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                      bucketFilter === 'all'
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#333D4B]'
                    }`}
                  >
                    전체 ({taskBuckets.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBucketFilter('week')}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                      bucketFilter === 'week'
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#333D4B]'
                    }`}
                  >
                    7일 이내 ({taskBuckets.urgentCount})
                  </button>
                </div>
              }
            />

            {taskBuckets.total === 0 ? (
              <EmptyStateCard
                compact
                icon={<CheckCircle2 className="h-5 w-5 text-[#00A870]" />}
                title="남은 담당 업무가 없어요"
              />
            ) : (
              <div className="space-y-4">
                {taskBuckets.overdueOrToday.length > 0 && (
                  <div className="space-y-1.5 @min-[620px]/main:space-y-2">
                    <p className="text-[12px] font-semibold text-[#C81E2B] tabular-nums">
                      지연 · 오늘 마감 ({taskBuckets.overdueOrToday.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] @min-[620px]/main:space-y-2 @min-[620px]/main:divide-y-0">
                      {taskBuckets.overdueOrToday.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {taskBuckets.thisWeek.length > 0 && (
                  <div className="space-y-1.5 @min-[620px]/main:space-y-2">
                    <p className="text-[12px] font-semibold text-[#B45309] tabular-nums">
                      이번 주 마감 · 7일 이내 ({taskBuckets.thisWeek.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] @min-[620px]/main:space-y-2 @min-[620px]/main:divide-y-0">
                      {taskBuckets.thisWeek.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {bucketFilter === 'all' && taskBuckets.later.length > 0 && (
                  <div className="space-y-1.5 @min-[620px]/main:space-y-2">
                    <p className="text-[12px] font-semibold text-[#6B7684] tabular-nums">
                      예정된 업무 ({taskBuckets.later.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] @min-[620px]/main:space-y-2 @min-[620px]/main:divide-y-0">
                      {taskBuckets.later.slice(0, 8).map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {bucketFilter === 'week' && taskBuckets.urgentCount === 0 && (
                  <EmptyStateCard
                    compact
                    title="7일 이내 마감 업무가 없어요"
                    action={
                      <button
                        type="button"
                        onClick={() => setBucketFilter('all')}
                        className="whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B]"
                      >
                        전체 업무 보기
                      </button>
                    }
                  />
                )}
              </div>
            )}
          </section>
        </div>

        {/* 우측 현황 요약 레일 */}
        <aside className="min-w-0 space-y-2 @min-[620px]/main:space-y-5">
          {/* 참여 중인 행사 TF */}
          <section className="space-y-3 bg-white px-4 py-4 @min-[620px]/main:space-y-3.5 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-5">
            <SectionHeader
              title="참여 중인 행사 TF"
              badge={
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {myTfEvents.length}개
                </span>
              }
              action={
                <button
                  type="button"
                  onClick={() => onNavigateTab('roster')}
                  className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[#3182F6] hover:underline"
                >
                  <span>TF 보드</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              }
            />

            {myTfEvents.length === 0 ? (
              <EmptyStateCard
                compact
                icon={<Users className="h-5 w-5 text-[#3182F6]" />}
                title="참여 중인 행사 TF가 없어요"
                action={
                  <button
                    type="button"
                    onClick={() => onNavigateTab('roster')}
                    className="whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#1B64DA]"
                  >
                    TF 자원하기
                  </button>
                }
              />
            ) : (
              <div className="divide-y divide-[#F2F4F6] @min-[620px]/main:space-y-2.5 @min-[620px]/main:divide-y-0">
                {myTfEvents.map(({ event, roleLabel, isTfLead }) => {
                  const prog = getEventProgress(snapshot, event.id);
                  const palette =
                    COLOR_PALETTE[getEventModeColorToken(event)] || COLOR_PALETTE.blue;
                  const nextTask = snapshot.tasks
                    .filter((t) => t.eventId === event.id && t.status !== 'DONE')
                    .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate))[0];

                  return (
                    <button
                      key={event.id}
                      type="button"
                      onClick={() => onSelectEvent(event.id)}
                      className="@container group block w-full py-3 text-left transition first:pt-1 last:pb-0 @min-[620px]/main:rounded-2xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:bg-white @min-[620px]/main:p-4 @min-[620px]/main:first:pt-4 @min-[620px]/main:last:pb-4 @min-[620px]/main:hover:border-[#3182F6] @min-[620px]/main:hover:bg-[#FAFBFD]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex min-w-0 flex-1 items-start gap-2">
                          <span
                            aria-hidden="true"
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: palette.dot }}
                          />
                          <span className="text-ko-wrap line-clamp-2 min-w-0 text-[14.5px] font-bold leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
                            {event.title}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1 pt-0.5">
                          <span
                            className="whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                            style={{ backgroundColor: palette.softBg, color: palette.text }}
                          >
                            {formatDDayLabel(event.startDate, today)}
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-[#B0B8C1] @min-[620px]/main:hidden" />
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-[#6B7684]">
                        <span className="min-w-0 truncate">
                          {isTfLead && !roleLabel.includes('TF장')
                            ? `👑 ${roleLabel}`
                            : roleLabel}
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-semibold text-[#333D4B] tabular-nums">
                          {prog.done}/{prog.total} ({prog.percent}%)
                        </span>
                      </div>

                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#F2F4F6]">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${prog.percent}%`,
                            backgroundColor: palette.bg,
                          }}
                        />
                      </div>

                      {nextTask && (
                        <div className="mt-2.5 hidden items-start justify-between gap-2 text-[12px] text-[#6B7684] @min-[260px]:flex">
                          <p className="text-ko-wrap line-clamp-2 min-w-0 flex-1 leading-snug">
                            <span className="text-[#8B95A1]">다음</span>{' '}
                            <span className="font-semibold text-[#333D4B]">
                              {nextTask.title}
                            </span>
                          </p>
                          <span className="shrink-0 whitespace-nowrap font-semibold text-[#4E5968] tabular-nums">
                            {formatDDayLabel(nextTask.dueDate, today)}
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 개인 캘린더 빠른 구독 위젯 */}
          <section className="@container bg-white px-4 py-4 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-4">
            <div className="flex flex-col gap-2.5 @min-[300px]:flex-row @min-[300px]:items-center @min-[300px]:justify-between">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968]"
                >
                  <CalendarPlus className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-ko-wrap text-[14px] font-bold leading-snug text-[#191F28]">
                    개인 캘린더 구독
                  </p>
                  <p className="mt-0.5 truncate text-[12px] text-[#6B7684]">
                    구글 · 애플 캘린더 (.ics)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(myTasksFeed.url);
                  setCopiedIcs(true);
                  window.setTimeout(() => setCopiedIcs(false), 2000);
                  onToast?.('내 담당 업무 .ics 구독 URL을 복사했습니다.');
                }}
                className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${
                  copiedIcs
                    ? 'border-[#A7F3D0] bg-[#E6F9F1] text-[#007A52]'
                    : 'border-[#E5E8EB] bg-[#F9FAFB] text-[#333D4B] hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA]'
                }`}
              >
                {copiedIcs ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>복사됨</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>.ics 복사</span>
                  </>
                )}
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
