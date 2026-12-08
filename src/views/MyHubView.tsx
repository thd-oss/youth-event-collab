import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  CheckSquare,
  ChevronRight,
  Circle,
  Inbox,
  Paperclip,
  Users,
} from 'lucide-react';
import {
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
  getTaskProgress,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { buildGoogleCalendarUrl } from '../utils/icalGenerator';
import {
  ContentZone,
  EmptyStateCard,
  HandoffStatusBadge,
  RolePill,
  SectionHeader,
  SubGroupHeader,
} from '../components/UiPrimitives';
import { HomeMokjangBudgetCard } from '../components/HomeMokjangBudgetCard';
import { HomeWeeklyRotationCard } from '../components/HomeWeeklyRotationCard';

interface MyHubViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onOpenRotations: () => void;
  onOpenBudgetStatusTab: () => void;
  onOpenTfApply: () => void;
  onOpenAdminRequests?: () => void;
  onOpenFinanceMode?: () => void;
}

/**
 * IA v2.1 통합 '홈' 대시보드.
 * - 매주/상시 확인하는 ① 이번 주 정기 순번표 ② 목장 사역비(심방비·회식비 집행률 실시간 게이지) ③ 내 담당 업무 ④ 참여 중인 행사 TF를 0~1탭으로 제공.
 * - 임원에게 대기 중인 TF 지원 요청이 있으면 1줄 포털 배너로 '운영 > 지원 요청' 정본에 직결한다.
 */
export const MyHubView: React.FC<MyHubViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSelectEvent,
  onOpenTask,
  onToggleTaskDone,
  onOpenRotations,
  onOpenBudgetStatusTab,
  onOpenTfApply,
  onOpenAdminRequests,
  onOpenFinanceMode,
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

  const primaryContactRole = useMemo(
    () => getPrimaryTfContactStandingRole(snapshot, activeTerm.id),
    [snapshot, activeTerm.id]
  );

  // 임원 대기 지원 요청 카운트 (운영 > 지원 요청 정본으로 연결)
  const actionableHandoffCount = useMemo(() => {
    if (!capabilities.canReceiveHandoff || myStandingRoleIds.size === 0) return 0;
    return snapshot.tasks.filter((t) => {
      if (
        !eventMap.has(t.eventId) ||
        t.ownerKind !== 'STANDING_ROLE' ||
        t.status === 'DONE' ||
        t.handoffStatus === 'COMPLETED'
      ) {
        return false;
      }
      const isActionable =
        t.handoffStatus === 'REQUESTED' || t.handoffStatus === 'REVISION_NEEDED';
      if (!isActionable) return false;
      if (capabilities.isPrimaryTfContact) return Boolean(t.requiresHandoff);
      return Boolean(
        t.delegatedStandingRoleId &&
          myStandingRoleIds.has(t.delegatedStandingRoleId)
      );
    }).length;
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

  const renderTaskRow = (task: TaskItem) => {
    const evt = eventMap.get(task.eventId);
    const evtPalette = evt
      ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
      : COLOR_PALETTE.slate;
    const owner = getTaskOwnerLabel(snapshot, task);
    const progress = getTaskProgress(task);
    const hasChecklist = progress.checklistTotal > 0;
    const checklistPercent = hasChecklist
      ? Math.round((progress.checklistDone / progress.checklistTotal) * 100)
      : 0;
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
        className={`@container flex items-center justify-between gap-2.5 py-2.5 transition-colors duration-150 first:pt-1 last:pb-0.5 @min-[620px]/main:rounded-xl @min-[620px]/main:px-2.5 @min-[620px]/main:py-2.5 @min-[620px]/main:hover:bg-[#F8FAFC] ${
          isOverdue
            ? 'zone-rail-rose bg-[#FFF8F8]/60 pl-2.5 @min-[620px]/main:bg-[#FFF8F8]/50 @min-[620px]/main:pl-3'
            : ''
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className="ui-target-btn mt-0.5 flex shrink-0 items-center justify-center text-[#B0B8C1] touch-manipulation select-none transition-colors duration-150 hover:text-[#3182F6]"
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
            className="group min-w-0 flex-1 text-left touch-manipulation"
          >
            <p className="type-item-title text-ko-wrap line-clamp-2 group-hover:text-[#1B64DA]">
              {task.title}
            </p>
            <div className="type-meta mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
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
              <span
                className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${
                  isOverdue ? 'text-[#C81E2B]' : 'text-[#4E5968]'
                }`}
              >
                {formatDDayLabel(task.dueDate, today)}
              </span>
              {hasChecklist && (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                    checklistPercent === 100
                      ? 'bg-[#ECFDF5] text-[#007A52]'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  <CheckSquare className="h-3 w-3 shrink-0" />
                  <span>
                    {progress.checklistDone}/{progress.checklistTotal}
                  </span>
                </span>
              )}
              {task.attachments.length > 0 && (
                <span className="hidden shrink-0 items-center gap-0.5 text-[#8B95A1] tabular-nums @min-[360px]:inline-flex">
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
            className="ui-target-btn hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8B95A1] transition-colors duration-150 hover:bg-[#E8F3FF] hover:text-[#1B64DA] @min-[420px]:flex"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2.5 md:space-y-5">
      {/* Zone 1 (Chrome): 캔버스 일체형 컴팩트 인사 헤더 */}
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-1 md:px-0.5 md:pt-0.5 md:pb-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="type-page-title text-ko-wrap">
            {currentMember.name}님의 홈
          </h2>
          <span className="shrink-0 whitespace-nowrap rounded-md bg-white/90 px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684] ring-1 ring-[#E2E7EE]">
            {activeTerm.name}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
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
            <RolePill label="청년부 리더" colorToken="slate" size="sm" />
          )}
        </div>
      </header>

      {/* 임원 대기 지원 요청 1줄 포털 배너 (미처리 > 0건 시에만 노출, 정본은 운영 > 지원 요청) */}
      {actionableHandoffCount > 0 && onOpenAdminRequests && (
        <div>
          <button
            type="button"
            onClick={onOpenAdminRequests}
            className="zone-rail-blue flex w-full items-center justify-between gap-2 bg-[#F3F7FF] px-4 py-3 text-left transition hover:bg-[#E8F1FF] md:rounded-2xl md:border md:border-[#D0E2FF] md:border-l-[3px] md:border-l-[#3182F6]"
          >
            <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-[#1B64DA]">
              <Inbox className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {capabilities.isPrimaryTfContact
                  ? `${primaryContactRole?.name || '회장'} 지원 요청 ${actionableHandoffCount}건 대기`
                  : `배분된 지원 요청 ${actionableHandoffCount}건 대기`}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[12.5px] font-bold text-[#1B64DA]">
              <span>처리하기</span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}

      {/* 2컬럼 그리드: 좌측 Action(순백) vs 우측 Reference(미세 틴트) + Metric(재정 KPI) */}
      <div className="grid grid-cols-1 gap-2.5 md:gap-6 @3xl/main:grid-cols-[minmax(0,1.45fr)_minmax(19.5rem,1fr)] @3xl/main:items-start">
        {/* 참고·실시간 지표 레일 (모바일 최상단 order-1 / 데스크톱 우측 order-2) */}
        <aside className="order-1 min-w-0 space-y-2.5 md:space-y-5 @3xl/main:order-2">
          <HomeWeeklyRotationCard
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            onOpenRotations={onOpenRotations}
          />

          <HomeMokjangBudgetCard
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            onOpenBudgetStatusTab={onOpenBudgetStatusTab}
            onOpenFinanceMode={onOpenFinanceMode}
          />
        </aside>

        {/* 주 실행 레일 (모바일 order-2 / 데스크톱 좌측 order-1) */}
        <div className="order-2 min-w-0 space-y-2.5 md:space-y-6 @3xl/main:order-1">
          {/* Zone 2 (Action): 내 담당 업무 */}
          <ContentZone variant="action" className="space-y-4">
            <SectionHeader
              kicker="해야 할 일"
              kickerTone="blue"
              title="내 담당 업무"
              action={
                <div className="inline-flex flex-wrap rounded-xl bg-[#EAEEF2] p-0.5 text-[12px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setBucketFilter('all')}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                      bucketFilter === 'all'
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#333D4B]'
                    }`}
                  >
                    전체 {taskBuckets.total}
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
                    7일 이내 {taskBuckets.urgentCount}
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
              <div className="space-y-5">
                {taskBuckets.overdueOrToday.length > 0 && (
                  <div className="space-y-1.5">
                    <SubGroupHeader
                      label="지연 · 오늘 마감"
                      count={taskBuckets.overdueOrToday.length}
                      tone="rose"
                    />
                    <div className="divide-y divide-[#F0F2F5]">
                      {taskBuckets.overdueOrToday.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {taskBuckets.thisWeek.length > 0 && (
                  <div className="space-y-1.5">
                    <SubGroupHeader
                      label="이번 주 마감 · 7일 이내"
                      count={taskBuckets.thisWeek.length}
                      tone="amber"
                    />
                    <div className="divide-y divide-[#F0F2F5]">
                      {taskBuckets.thisWeek.map(renderTaskRow)}
                    </div>
                  </div>
                )}

                {bucketFilter === 'all' && taskBuckets.later.length > 0 && (
                  <div className="space-y-1.5">
                    <SubGroupHeader
                      label="예정된 업무"
                      count={taskBuckets.later.length}
                      tone="default"
                    />
                    <div className="divide-y divide-[#F0F2F5]">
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
          </ContentZone>

          {/* Zone 2 (Action): 참여 중인 행사 TF */}
          <ContentZone variant="action" className="space-y-3.5">
            <SectionHeader
              kicker="참여 프로젝트"
              title="내 참여 행사 TF"
              badge={
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {myTfEvents.length}개
                </span>
              }
              action={
                <button
                  type="button"
                  onClick={onOpenTfApply}
                  className="inline-flex min-h-[32px] items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[#3182F6] touch-manipulation select-none hover:underline"
                >
                  <span>TF 신청</span>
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
                    onClick={onOpenTfApply}
                    className="min-h-[38px] whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-semibold text-white touch-manipulation select-none transition-colors duration-150 hover:bg-[#1B64DA]"
                  >
                    연간 행사 보고 TF 신청하기
                  </button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 @min-[540px]:grid-cols-2">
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
                      className="@container group block w-full rounded-2xl bg-[#F8FAFC] p-3.5 text-left transition-colors duration-150 hover:bg-[#F1F5FB]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-ko-wrap line-clamp-2 min-w-0 flex-1 text-[14.5px] font-bold leading-snug tracking-tight text-[#191F28] group-hover:text-[#1B64DA]">
                          {event.title}
                        </span>
                        <span
                          className="shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums"
                          style={{ backgroundColor: palette.softBg, color: palette.text }}
                        >
                          {formatDDayLabel(event.startDate, today)}
                        </span>
                      </div>

                      <div className="type-meta mt-1.5 flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">
                          {isTfLead && !roleLabel.includes('TF장')
                            ? `TF장 · ${roleLabel}`
                            : roleLabel}
                        </span>
                        <span className="shrink-0 whitespace-nowrap font-bold text-[#333D4B] tabular-nums">
                          {prog.percent}%
                        </span>
                      </div>

                      <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#E5E9F0]">
                        <div
                          className="h-full w-full origin-left rounded-full transition-transform duration-200"
                          style={{
                            transform: `scaleX(${prog.percent / 100})`,
                            backgroundColor: palette.bg,
                          }}
                        />
                      </div>

                      {nextTask && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#E8EDF3] pt-2 text-[11.5px] text-[#6B7684]">
                          <p className="min-w-0 flex-1 truncate">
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
          </ContentZone>
        </div>
      </div>
    </div>
  );
};
