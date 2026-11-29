import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  Paperclip,
} from 'lucide-react';
import {
  ActiveTab,
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import { getMemberEffectiveCapabilities } from '../utils/permissions';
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
  onNavigateTab,
  onOpenBudgetStatusTab,
  onOpenFinanceMode,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const [bucketFilter, setBucketFilter] = useState<'all' | 'week'>('all');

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

  // 상시 직책 인박스를 '지금 처리할 요청' vs '예정 지원(아직 TF 미제출)'으로 계열 분리
  const { actionableInbox, scheduledInbox } = useMemo(() => {
    if (!capabilities.canReceiveHandoff || myStandingRoleIds.size === 0) {
      return { actionableInbox: [] as TaskItem[], scheduledInbox: [] as TaskItem[] };
    }
    const allStanding = snapshot.tasks
      .filter(
        (t) =>
          eventMap.has(t.eventId) &&
          t.ownerKind === 'STANDING_ROLE' &&
          t.targetStandingRoleId &&
          myStandingRoleIds.has(t.targetStandingRoleId) &&
          t.status !== 'DONE' &&
          t.handoffStatus !== 'COMPLETED'
      )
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
  }, [snapshot.tasks, eventMap, capabilities.canReceiveHandoff, myStandingRoleIds]);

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
        className="flex items-center justify-between gap-2.5 py-3 transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white md:px-3.5 md:py-3 md:first:pt-3 md:last:pb-3 md:hover:border-[#C9CFD6]"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className="mt-0.5 shrink-0 text-[#B0B8C1] transition hover:text-[#3182F6]"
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
            className="min-w-0 flex-1 text-left"
          >
            <p className="truncate text-[14.5px] font-semibold leading-snug text-[#191F28] hover:text-[#1B64DA]">
              {task.title}
            </p>
            <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[12px] font-medium text-[#6B7684]">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: evtPalette.dot }}
              />
              <span className="truncate">{evt?.title}</span>
              <span className="shrink-0 text-[#D1D6DB]">·</span>
              <span className="shrink-0 text-[#4E5968]">{owner.label}</span>
              <span className="shrink-0 text-[#D1D6DB]">·</span>
              <span
                className={`shrink-0 font-semibold tabular-nums whitespace-nowrap ${
                  isOverdue ? 'text-[#D92D20]' : 'text-[#4E5968]'
                }`}
              >
                {formatDDayLabel(task.dueDate, today)}
              </span>
              {task.attachments.length > 0 && (
                <span className="hidden shrink-0 items-center gap-0.5 text-[#6B7684] sm:inline-flex">
                  <Paperclip className="h-3 w-3" />
                  {task.attachments.length}
                </span>
              )}
            </div>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <HandoffStatusBadge status={task.handoffStatus} />
          <a
            href={gcalUrl}
            target="_blank"
            rel="noreferrer"
            title="구글 캘린더에 추가"
            aria-label={`${task.title} 구글 캘린더에 추가`}
            className="hidden h-7 w-7 items-center justify-center rounded-lg bg-[#F2F4F6] text-[#6B7684] transition hover:bg-[#E8F3FF] hover:text-[#1B64DA] sm:flex"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2 md:space-y-5">
      {/* 모바일: 컴팩트 단일 요약 스트립 (스크롤 전 바로 업무 노출) */}
      <section className="bg-white px-4 pt-3.5 pb-4 md:hidden">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <h2 className="truncate text-[17px] font-bold tracking-tight text-[#191F28]">
              {currentMember.name}님
            </h2>
            <span className="truncate text-[12.5px] font-medium text-[#6B7684]">
              {capabilities.standingRoles.length > 0
                ? capabilities.standingRoles.map((r) => r.name).join(' · ')
                : '청년부 리더십'}
            </span>
          </div>
          <span className="shrink-0 text-[11.5px] font-medium text-[#8B95A1]">
            {activeTerm.name}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 divide-x divide-[#E5E8EB]/80 rounded-2xl bg-[#F7F8FA] py-2.5">
          <button
            type="button"
            onClick={() => setBucketFilter('all')}
            className="flex flex-col items-center justify-center px-2 text-center"
          >
            <span className="text-[11px] font-medium text-[#6B7684]">직책 요청</span>
            <span
              className={`mt-0.5 text-[16px] font-bold tabular-nums ${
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
            className="flex flex-col items-center justify-center px-2 text-center"
          >
            <span
              className={`text-[11px] font-medium ${
                bucketFilter === 'week' ? 'text-[#1B64DA]' : 'text-[#6B7684]'
              }`}
            >
              7일 마감{bucketFilter === 'week' ? ' · 필터' : ''}
            </span>
            <span
              className={`mt-0.5 text-[16px] font-bold tabular-nums ${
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
            className="flex flex-col items-center justify-center px-2 text-center"
          >
            <span className="text-[11px] font-medium text-[#6B7684]">참여 TF</span>
            <span
              className={`mt-0.5 text-[16px] font-bold tabular-nums ${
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

      {/* 데스크톱: L1 페이지 타이틀 + 요약 KPI 스트립 */}
      <section className="hidden space-y-3.5 md:block">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-[22px] font-bold tracking-tight text-[#191F28] break-keep">
              {currentMember.name}님의 업무 허브
            </h2>
            <p className="mt-0.5 text-[13px] text-[#6B7684] break-keep">
              {activeTerm.name} · 직책 요청과 마감 일정을 한눈에 확인하세요.
            </p>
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

        <div className="grid grid-cols-4 gap-2.5">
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
            sublabel={`전체 미완료 ${taskBuckets.total}건`}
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
            value={`${unreadCount}건`}
            sublabel="알림·달력 보기"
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

      {/* L2: 모바일 풀블리드 섹션 / PC 2컬럼 대시보드 */}
      <div className="grid grid-cols-1 gap-2 md:gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,1fr)] lg:items-start">
        {/* 좌측 주 실행 레일 */}
        <div className="min-w-0 space-y-2 md:space-y-5">
          {/* 상시 직책 인박스 */}
          {capabilities.canReceiveHandoff && capabilities.standingRoles.length > 0 && (
            <section className="space-y-3 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <SectionHeader
                title="지금 처리할 직책 요청"
                subtitle={`${capabilities.standingRoles.map((r) => r.name).join(' · ')} 직책으로 도착한 요청입니다.`}
                badge={
                  <span className="rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
                    {actionableInbox.length}건
                  </span>
                }
              />

              {actionableInbox.length === 0 ? (
                <div className="rounded-xl bg-[#F7F8FA] px-4 py-3.5 text-[13px] text-[#6B7684] break-keep">
                  지금 바로 승인하거나 지원해야 할 요청은 없습니다.
                </div>
              ) : (
                <div className="divide-y divide-[#F2F4F6] md:space-y-2.5 md:divide-y-0">
                  {actionableInbox.map((task) => {
                    const evt = eventMap.get(task.eventId);
                    const palette = evt
                      ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
                      : COLOR_PALETTE.blue;
                    return (
                      <div
                        key={task.id}
                        className="flex flex-col gap-2.5 py-3.5 transition first:pt-1 last:pb-0 md:flex-row md:items-center md:justify-between md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white md:p-4 md:first:pt-4 md:last:pb-4 md:hover:border-[#C9CFD6]"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenTask(task.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[14.5px] font-bold leading-snug text-[#191F28] break-keep hover:text-[#1B64DA]">
                              {task.title}
                            </p>
                            <HandoffStatusBadge status={task.handoffStatus} />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684]">
                            {evt && (
                              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[#4E5968]">
                                <span
                                  aria-hidden="true"
                                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: palette.dot }}
                                />
                                <span className="truncate max-w-[160px] sm:max-w-[220px]">
                                  {evt.title}
                                </span>
                              </span>
                            )}
                            <span className="text-[#D1D6DB]">·</span>
                            <span className="font-medium tabular-nums whitespace-nowrap">
                              {formatKoreanShortDate(task.dueDate)} ·{' '}
                              {formatDDayLabel(task.dueDate, today)}
                            </span>
                            {task.attachments.length > 0 && (
                              <>
                                <span className="text-[#D1D6DB]">·</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <Paperclip className="h-3 w-3 text-[#8B95A1]" />
                                  {task.attachments.length}
                                </span>
                              </>
                            )}
                          </div>
                        </button>

                        <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:items-center">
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
                    );
                  })}
                </div>
              )}

              {/* 미래 예정 직책 업무는 네이티브 <details>로 접어 시선 노이즈 제거 */}
              {scheduledInbox.length > 0 && (
                <details className="tds-details">
                  <summary>
                    <span className="break-keep">
                      예정된 직책 지원 일정 {scheduledInbox.length}건 (TF 준비중)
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
                          className="flex w-full flex-col gap-0.5 py-2.5 text-left transition hover:text-[#1B64DA] sm:flex-row sm:items-center sm:justify-between sm:gap-2"
                        >
                          <div className="min-w-0 flex-1 text-[13px]">
                            <span className="font-semibold text-[#191F28] break-keep">
                              {task.title}
                            </span>
                            <span className="mx-1.5 text-[#D1D6DB]">·</span>
                            <span className="font-medium text-[#6B7684]">
                              {evt?.title}
                            </span>
                          </div>
                          <span className="shrink-0 text-[11.5px] font-medium text-[#6B7684] tabular-nums whitespace-nowrap">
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
          <section className="space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <SectionHeader
              title="내 담당 업무"
              action={
                <div className="inline-flex rounded-xl bg-[#F2F4F6] p-0.5 text-[12px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setBucketFilter('all')}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 transition ${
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
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 transition ${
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
              <div className="rounded-xl bg-[#F7F8FA] px-4 py-6 text-center text-[13px] text-[#6B7684]">
                남은 담당 업무가 없습니다.
              </div>
            ) : (
              <div className="space-y-4">
                {taskBuckets.overdueOrToday.length > 0 && (
                  <div className="space-y-1.5 md:space-y-2">
                    <p className="text-[12px] font-semibold text-[#C81E2B]">
                      지연 · 오늘 마감 ({taskBuckets.overdueOrToday.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
                      {taskBuckets.overdueOrToday.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {taskBuckets.thisWeek.length > 0 && (
                  <div className="space-y-1.5 md:space-y-2">
                    <p className="text-[12px] font-semibold text-[#B45309]">
                      이번 주 마감 · 7일 이내 ({taskBuckets.thisWeek.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
                      {taskBuckets.thisWeek.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {bucketFilter === 'all' && taskBuckets.later.length > 0 && (
                  <div className="space-y-1.5 md:space-y-2">
                    <p className="text-[12px] font-semibold text-[#6B7684]">
                      예정된 업무 ({taskBuckets.later.length})
                    </p>
                    <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
                      {taskBuckets.later.slice(0, 8).map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {bucketFilter === 'week' && taskBuckets.urgentCount === 0 && (
                  <p className="rounded-xl bg-[#F7F8FA] px-4 py-5 text-center text-[13px] text-[#6B7684]">
                    7일 이내 마감되는 급한 업무가 없습니다.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* 우측 현황 요약 레일 */}
        <aside className="min-w-0 space-y-2 md:space-y-5">
          {/* 참여 중인 행사 TF */}
          <section className="space-y-3 bg-white px-4 py-4 md:space-y-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <SectionHeader
              title="참여 중인 행사 TF"
              badge={
                <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {myTfEvents.length}개
                </span>
              }
              action={
                <button
                  type="button"
                  onClick={() => onNavigateTab('roster')}
                  className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[#3182F6] hover:underline"
                >
                  <span>자원·추가</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              }
            />

            {myTfEvents.length === 0 ? (
              <EmptyStateCard
                title="소속된 행사 TF가 없어요"
                description="TF 자원 보드에서 원하는 행사에 자유롭게 참여해 보세요."
                action={
                  <button
                    type="button"
                    onClick={() => onNavigateTab('roster')}
                    className="rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#1B64DA]"
                  >
                    TF 자원하러 가기
                  </button>
                }
              />
            ) : (
              <div className="divide-y divide-[#F2F4F6] md:space-y-2.5 md:divide-y-0">
                {myTfEvents.map(({ event, tfRoleId }) => {
                  const tfRole = snapshot.tfRoles.find((r) => r.id === tfRoleId);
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
                      className="group block w-full py-3 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white md:p-4 md:first:pt-4 md:last:pb-4 md:hover:border-[#3182F6] md:hover:bg-[#FAFBFD]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: palette.dot }}
                          />
                          <span className="truncate text-[14.5px] font-bold text-[#191F28] group-hover:text-[#1B64DA]">
                            {event.title}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap"
                            style={{ backgroundColor: palette.softBg, color: palette.text }}
                          >
                            {formatDDayLabel(event.startDate, today)}
                          </span>
                          <ChevronRight className="h-4 w-4 text-[#B0B8C1] md:hidden" />
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-[#6B7684]">
                        <span className="truncate">
                          {tfRole ? tfRole.name : 'TF 참여'}
                        </span>
                        <span className="shrink-0 font-semibold text-[#333D4B] tabular-nums whitespace-nowrap">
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
                        <p className="mt-2.5 hidden truncate text-[12px] text-[#6B7684] md:block">
                          다음:{' '}
                          <span className="font-semibold text-[#333D4B]">
                            {nextTask.title}
                          </span>{' '}
                          ({formatDDayLabel(nextTask.dueDate, today)})
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 개인 캘린더 빠른 구독 위젯 */}
          <section className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-bold text-[#191F28] break-keep">
                  개인 캘린더 자동 동기화
                </p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-[#6B7684] break-keep">
                  내 담당 업무를 구글·애플 캘린더로 구독하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(myTasksFeed.url);
                  onToast?.('내 담당 업무 .ics 구독 URL을 복사했습니다.');
                }}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
              >
                <Copy className="h-3.5 w-3.5 shrink-0" />
                <span>.ics 복사</span>
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
