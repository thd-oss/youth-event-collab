import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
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
  EventItem,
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
  getTaskProgress,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  ContentZone,
  EmptyStateCard,
  HandoffStatusBadge,
  SectionHeader,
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

  // 나에게 연결된 미완료 업무를 행사(상위) → 세부 업무(하위)로 계열화
  const { totalOpenCount, urgentOpenCount, eventTaskGroups } = useMemo(() => {
    const myOpen = snapshot.tasks
      .filter((t) => eventMap.has(t.eventId) && t.status !== 'DONE')
      .filter((t) =>
        resolveTaskOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
      )
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));

    const urgentOnly = myOpen.filter(
      (t) => diffCalendarDays(today, t.dueDate) <= 7
    );
    const visible = bucketFilter === 'week' ? urgentOnly : myOpen;

    const groupMap = new Map<
      string,
      { event: EventItem; tasks: TaskItem[]; earliestDueDate: string }
    >();
    visible.forEach((task) => {
      const evt = eventMap.get(task.eventId);
      if (!evt) return;
      const existing = groupMap.get(evt.id);
      if (existing) {
        existing.tasks.push(task);
      } else {
        groupMap.set(evt.id, {
          event: evt,
          tasks: [task],
          earliestDueDate: task.dueDate,
        });
      }
    });

    const groups = Array.from(groupMap.values()).sort((a, b) =>
      compareIsoDates(a.earliestDueDate, b.earliestDueDate)
    );

    return {
      totalOpenCount: myOpen.length,
      urgentOpenCount: urgentOnly.length,
      eventTaskGroups: groups,
    };
  }, [snapshot, activeTerm.id, currentMember.id, eventMap, today, bucketFilter]);

  const renderSubTaskRow = (task: TaskItem) => {
    const progress = getTaskProgress(task);
    const hasChecklist = progress.checklistTotal > 0;
    const checklistPercent = hasChecklist
      ? Math.round((progress.checklistDone / progress.checklistTotal) * 100)
      : 0;
    const diff = diffCalendarDays(today, task.dueDate);
    const isOverdue = diff < 0;
    const isSoon = diff >= 0 && diff <= 7;

    return (
      <div
        key={task.id}
        className="@container flex items-center justify-between gap-2 py-2.5 transition-colors duration-150 first:pt-2 last:pb-1 hover:bg-[#F8FAFC] @min-[520px]:rounded-xl @min-[520px]:px-2"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className={`ui-target-btn mt-0.5 flex shrink-0 items-center justify-center touch-manipulation select-none transition-colors duration-150 ${
              isOverdue
                ? 'text-[#F04452] hover:text-[#D92D20]'
                : 'text-[#B0B8C1] hover:text-[#3182F6]'
            }`}
          >
            {task.status === 'DONE' ? (
              <CheckCircle2 className="h-[18px] w-[18px] text-[#00A870]" />
            ) : (
              <Circle className="h-[18px] w-[18px]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenTask(task.id)}
            className="group min-w-0 flex-1 text-left touch-manipulation"
          >
            <p className="text-ko-wrap line-clamp-2 text-[13.5px] font-medium leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
              {task.title}
            </p>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasChecklist && (
            <span
              className={`hidden shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums @min-[380px]:inline-flex ${
                checklistPercent === 100
                  ? 'bg-[#ECFDF5] text-[#007A52]'
                  : 'bg-[#F2F4F6] text-[#6B7684]'
              }`}
            >
              <CheckSquare className="h-3 w-3 shrink-0" />
              <span>
                {progress.checklistDone}/{progress.checklistTotal}
              </span>
            </span>
          )}
          {task.attachments.length > 0 && (
            <span className="hidden shrink-0 items-center gap-0.5 text-[11px] text-[#8B95A1] tabular-nums @min-[460px]:inline-flex">
              <Paperclip className="h-3 w-3 shrink-0" />
              {task.attachments.length}
            </span>
          )}
          <HandoffStatusBadge status={task.handoffStatus} compact />
          <span
            className={`shrink-0 whitespace-nowrap text-[11.5px] tabular-nums ${
              isOverdue
                ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 font-bold text-[#D92D20]'
                : isSoon
                ? 'font-bold text-[#B45309]'
                : 'font-medium text-[#8B95A1]'
            }`}
          >
            {formatDDayLabel(task.dueDate, today)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-2.5 md:space-y-5">
      {/* Zone 1 (Chrome): 상단 회기·역할 중복 제거한 초간결 홈 헤더 */}
      <header className="flex items-center justify-between gap-2 px-4 pt-3 pb-1 md:px-0.5 md:pt-0.5 md:pb-0">
        <h2 className="type-page-title text-ko-wrap">홈</h2>
      </header>

      {/* 임원 대기 지원 요청 1줄 포털 배너 (미처리 > 0건 시에만 노출) */}
      {actionableHandoffCount > 0 && onOpenAdminRequests && (
        <div>
          <button
            type="button"
            onClick={onOpenAdminRequests}
            className="flex w-full items-center justify-between gap-2 bg-[#EDF4FF] px-4 py-3 text-left transition hover:bg-[#E2EEFF] md:rounded-2xl"
          >
            <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-[#1B64DA]">
              <Inbox className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {capabilities.isPrimaryTfContact
                  ? `${primaryContactRole?.name || '회장'} 지원 요청 ${actionableHandoffCount}건`
                  : `지원 요청 ${actionableHandoffCount}건`}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#1B64DA]" aria-hidden="true" />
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
          {/* Zone 2 (Action): 내 담당 업무 — 행사(상위) → 세부 업무(하위) 계열화 */}
          <ContentZone variant="action" className="space-y-4">
            <SectionHeader
              title="내 업무"
              action={
                totalOpenCount > 0 ? (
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
                      전체 {totalOpenCount}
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
                      7일 이내 {urgentOpenCount}
                    </button>
                  </div>
                ) : undefined
              }
            />

            {totalOpenCount === 0 ? (
              <EmptyStateCard
                compact
                icon={<CheckCircle2 className="h-5 w-5 text-[#00A870]" />}
                title="남은 업무 없음"
              />
            ) : eventTaskGroups.length === 0 ? (
              <EmptyStateCard
                compact
                title="7일 이내 업무 없음"
                action={
                  <button
                    type="button"
                    onClick={() => setBucketFilter('all')}
                    className="whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B]"
                  >
                    전체 보기
                  </button>
                }
              />
            ) : (
              <div className="space-y-4">
                {eventTaskGroups.map(({ event, tasks }) => {
                  const palette =
                    COLOR_PALETTE[getEventModeColorToken(event)] || COLOR_PALETTE.blue;
                  return (
                    <div key={event.id} className="space-y-1">
                      {/* 상위 정보: 행사 헤더 (클릭 시 작업실 직행) */}
                      <button
                        type="button"
                        onClick={() => onSelectEvent(event.id)}
                        className="group flex w-full items-center justify-between gap-2 rounded-xl bg-[#F6F8FB] px-3 py-2 text-left transition hover:bg-[#ECF1F8]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: palette.dot }}
                          />
                          <span className="truncate text-[14px] font-bold tracking-tight text-[#191F28] group-hover:text-[#1B64DA]">
                            {event.title}
                          </span>
                          <span className="shrink-0 text-[11.5px] font-bold text-[#8B95A1] tabular-nums">
                            {tasks.length}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                            {formatDDayLabel(event.startDate, today)}
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] group-hover:text-[#3182F6]" />
                        </div>
                      </button>

                      {/* 하위 정보: 해당 행사의 진행 중인 세부 업무 */}
                      <div className="divide-y divide-[#F2F4F6] pl-2.5">
                        {tasks.map(renderSubTaskRow)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ContentZone>

          {/* Zone 2 (Action): 참여 중인 행사 TF */}
          <ContentZone variant="action" className="space-y-3.5">
            <SectionHeader
              title="내 TF"
              badge={
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {myTfEvents.length}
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
                title="참여 TF 없음"
                action={
                  <button
                    type="button"
                    onClick={onOpenTfApply}
                    className="min-h-[38px] whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-semibold text-white touch-manipulation select-none transition-colors duration-150 hover:bg-[#1B64DA]"
                  >
                    TF 신청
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
                          <p className="min-w-0 flex-1 truncate font-medium text-[#333D4B]">
                            {nextTask.title}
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
