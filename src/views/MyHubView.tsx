import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  EventItem,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import { getEventColorToken } from '../utils/planTagEngine';
import {
  getEventProgress,
  getMemberTermTfEvents,
  resolveTaskAndChecklistOwnerMembers,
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
  EventGroupBlock,
  PageHeaderChrome,
  SectionHeader,
} from '../components/UiPrimitives';
import { HomeDayRunSheetCard } from '../components/HomeDayRunSheetCard';
import { HomeMokjangBudgetCard } from '../components/HomeMokjangBudgetCard';
import { HomeTaskChecklistRow } from '../components/HomeTaskChecklistRow';
import { HomeWeeklyRotationCard } from '../components/HomeWeeklyRotationCard';
import type { ManualReminderPayload } from '../components/ManualReminderModal';

interface MyHubViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleTaskChecklistItem: (taskId: string, itemId: string) => void;
  onOpenRotations: () => void;
  onOpenBudgetStatusTab: () => void;
  onOpenTfApply: () => void;
  onOpenFinanceMode?: () => void;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendManualReminder?: (payload: ManualReminderPayload) => Promise<void>;
  onToast: (message: string) => void;
}

/**
 * IA v2.1 통합 '홈' 대시보드.
 * - 매주/상시 확인하는 ① 이번 주 정기 순번표 ② 목장 사역비(심방비·회식비 집행률 실시간 게이지) ③ 내 담당 업무 ④ 참여 중인 행사 TF를 0~1탭으로 제공.
 */
export const MyHubView: React.FC<MyHubViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSelectEvent,
  onOpenTask,
  onToggleTaskDone,
  onToggleTaskChecklistItem,
  onOpenRotations,
  onOpenBudgetStatusTab,
  onOpenTfApply,
  onOpenFinanceMode,
  onUpdateSnapshot,
  onSendManualReminder,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const [bucketFilter, setBucketFilter] = useState<'all' | 'week'>('all');
  // 기본값은 모두 펼침 상태(true). 사용자가 명시적으로 접은 taskId만 true로 기록한다.
  const [collapsedChecklistByTaskId, setCollapsedChecklistByTaskId] = useState<
    Record<string, boolean>
  >({});

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const toggleChecklistExpanded = (taskId: string) => {
    setCollapsedChecklistByTaskId((prev) => ({
      ...prev,
      [taskId]: !prev[taskId],
    }));
  };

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

  // 내 미완료 업무 ∪ 내 참여 TF 행사를 '행사(상위) → 세부 체크리스트(하위)'로 단일 계열화
  const { totalOpenCount, urgentOpenCount, eventTodoGroups } = useMemo(() => {
    const myOpen = snapshot.tasks
      .filter((t) => eventMap.has(t.eventId) && t.status !== 'DONE')
      .filter((t) =>
        resolveTaskAndChecklistOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
      )
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));

    const urgentOnly = myOpen.filter(
      (t) => diffCalendarDays(today, t.dueDate) <= 7
    );
    const visible = bucketFilter === 'week' ? urgentOnly : myOpen;

    const tfRoleByEventId = new Map<string, { roleLabel: string; isTfLead: boolean }>();
    myTfEvents.forEach(({ event, roleLabel, isTfLead }) => {
      tfRoleByEventId.set(event.id, { roleLabel, isTfLead });
    });

    const groupMap = new Map<
      string,
      {
        event: EventItem;
        tasks: TaskItem[];
        roleLabel?: string;
        isTfLead: boolean;
        progressPercent?: number;
        earliestDueDate?: string;
      }
    >();

    // 1) 미완료 업무가 있는 행사 추가
    visible.forEach((task) => {
      const evt = eventMap.get(task.eventId);
      if (!evt) return;
      const existing = groupMap.get(evt.id);
      if (existing) {
        existing.tasks.push(task);
      } else {
        const tfMeta = tfRoleByEventId.get(evt.id);
        const prog = tfMeta ? getEventProgress(snapshot, evt.id) : undefined;
        groupMap.set(evt.id, {
          event: evt,
          tasks: [task],
          roleLabel: tfMeta?.roleLabel,
          isTfLead: Boolean(tfMeta?.isTfLead),
          progressPercent: prog?.percent,
          earliestDueDate: task.dueDate,
        });
      }
    });

    // 2) '전체' 보기에서는 담당 미완료 업무가 없는 참여 TF 행사도 함께 통합
    if (bucketFilter === 'all') {
      myTfEvents.forEach(({ event, roleLabel, isTfLead }) => {
        if (groupMap.has(event.id)) return;
        const prog = getEventProgress(snapshot, event.id);
        groupMap.set(event.id, {
          event,
          tasks: [],
          roleLabel,
          isTfLead,
          progressPercent: prog.percent,
        });
      });
    }

    const groups = Array.from(groupMap.values()).sort((a, b) => {
      const aHasTasks = a.tasks.length > 0 ? 0 : 1;
      const bHasTasks = b.tasks.length > 0 ? 0 : 1;
      if (aHasTasks !== bHasTasks) return aHasTasks - bHasTasks;

      if (a.earliestDueDate && b.earliestDueDate) {
        return compareIsoDates(a.earliestDueDate, b.earliestDueDate);
      }

      const aDone = (a.progressPercent ?? 0) >= 100 ? 1 : 0;
      const bDone = (b.progressPercent ?? 0) >= 100 ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;

      return compareIsoDates(a.event.startDate, b.event.startDate);
    });

    return {
      totalOpenCount: myOpen.length,
      urgentOpenCount: urgentOnly.length,
      eventTodoGroups: groups,
    };
  }, [
    snapshot,
    activeTerm.id,
    currentMember.id,
    eventMap,
    myTfEvents,
    today,
    bucketFilter,
  ]);

  const renderSubTaskRow = (task: TaskItem) => (
    <HomeTaskChecklistRow
      key={task.id}
      task={task}
      today={today}
      memberById={memberById}
      currentMemberId={currentMember.id}
      isChecklistExpanded={!collapsedChecklistByTaskId[task.id]}
      onToggleChecklistExpanded={toggleChecklistExpanded}
      onOpenTask={onOpenTask}
      onToggleTaskDone={onToggleTaskDone}
      onToggleChecklistItem={onToggleTaskChecklistItem}
    />
  );

  return (
    <div className="space-y-t5">
      {/* Zone 1 (Chrome): 5개 메인 탭 공통 상단 헤더 규격으로 Y좌표 정렬 */}
      <PageHeaderChrome title="홈" />

      {/* 당일 런시트 (임원/교역자 전체 관리 · 일반 리더는 위임 항목이 있을 때만 노출) */}
      <HomeDayRunSheetCard
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        onUpdateSnapshot={onUpdateSnapshot}
        onOpenTask={onOpenTask}
        onSendManualReminder={onSendManualReminder}
        onToast={onToast}
      />

      {/* 2컬럼 그리드: 좌측 Action(순백) vs 우측 Reference(미세 틴트) + Metric(재정 KPI) */}
      <div className="grid grid-cols-1 gap-t3 md:gap-t5 @3xl/main:grid-cols-[minmax(0,1.45fr)_minmax(19.5rem,1fr)] @3xl/main:items-start">
        {/* 참고·실시간 지표 레일 (모바일 최상단 order-1 / 데스크톱 우측 order-2) */}
        <aside className="order-1 min-w-0 space-y-t5 @3xl/main:order-2">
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
        <div className="order-2 min-w-0 @3xl/main:order-1">
          {/* Zone 2 (Action): 단일 통합 '할 일' — 행사(상위) → 세부 체크리스트(하위) */}
          <ContentZone variant="action" className="space-y-t4">
            <SectionHeader
              title="할 일"
              action={
                <div className="flex flex-wrap items-center justify-end gap-t2">
                  {totalOpenCount > 0 && (
                    <div className="inline-flex rounded-xl bg-surface-recessed p-0.5 text-[12px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setBucketFilter('all')}
                        className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                          bucketFilter === 'all'
                            ? 'bg-white text-ink-primary shadow-2xs'
                            : 'text-ink-muted hover:text-ink-secondary'
                        }`}
                      >
                        전체 {totalOpenCount}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBucketFilter('week')}
                        className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                          bucketFilter === 'week'
                            ? 'bg-white text-ink-primary shadow-2xs'
                            : 'text-ink-muted hover:text-ink-secondary'
                        }`}
                      >
                        7일 이내 {urgentOpenCount}
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={onOpenTfApply}
                    className="inline-flex min-h-[32px] items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-brand-primary touch-manipulation select-none hover:underline"
                  >
                    <span>TF 신청</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  </button>
                </div>
              }
            />

            {eventTodoGroups.length === 0 ? (
              bucketFilter === 'week' && totalOpenCount > 0 ? (
                <EmptyStateCard
                  compact
                  title="7일 이내 할 일 없음"
                  action={
                    <button
                      type="button"
                      onClick={() => setBucketFilter('all')}
                      className="whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-ink-secondary"
                    >
                      전체 보기
                    </button>
                  }
                />
              ) : (
                <EmptyStateCard
                  compact
                  icon={<CheckCircle2 className="h-5 w-5 text-[#00A870]" />}
                  title="남은 할 일 없음"
                  action={
                    <button
                      type="button"
                      onClick={onOpenTfApply}
                      className="min-h-[38px] whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[12.5px] font-semibold text-white touch-manipulation select-none transition-colors duration-150 hover:bg-brand-primary-hover"
                    >
                      TF 신청
                    </button>
                  }
                />
              )
            ) : (
              <div className="divide-y divide-surface-recessed">
                {eventTodoGroups.map(
                  ({ event, tasks, roleLabel, isTfLead, progressPercent }) => {
                    const palette =
                      COLOR_PALETTE[getEventColorToken(event)] ||
                      COLOR_PALETTE.blue;
                    const displayRole = roleLabel
                      ? isTfLead && !roleLabel.includes('TF장')
                        ? `TF장 · ${roleLabel}`
                        : roleLabel
                      : undefined;

                    return (
                      <EventGroupBlock
                        key={event.id}
                        title={event.title}
                        dotColor={palette.dot}
                        meta={
                          <>
                            {displayRole && (
                              <span className="max-w-[8rem] truncate rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-semibold text-ink-secondary">
                                {displayRole}
                              </span>
                            )}
                            {tasks.length > 0 && (
                              <span className="text-[12px] font-bold text-ink-subtle tabular-nums">
                                {tasks.length}
                              </span>
                            )}
                          </>
                        }
                        progressPercent={progressPercent}
                        showProgressBar={Boolean(displayRole)}
                        dDayLabel={formatDDayLabel(event.startDate, today)}
                        onClick={() => onSelectEvent(event.id)}
                      >
                        {tasks.length > 0 ? tasks.map(renderSubTaskRow) : undefined}
                      </EventGroupBlock>
                    );
                  }
                )}
              </div>
            )}
          </ContentZone>
        </div>
      </div>
    </div>
  );
};
