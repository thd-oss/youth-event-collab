import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import {
  getEventProgress,
  getEventTimelineSpan,
  getTaskOwnerLabel,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  addDaysIso,
  buildMonthCalendarGrid,
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
  getYearMonthOf,
  shiftYearMonth,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { TdsModal } from '../components/TdsModal';
import { ROLE_TERMS } from '../constants/terminology';
import { getEventModeColorToken } from '../utils/planTagEngine';
import {
  EmptyStateCard,
  HandoffStatusBadge,
  RolePill,
  SectionHeader,
} from '../components/UiPrimitives';

interface TimelineViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
}

type TimelineMode = 'gantt' | 'calendar';

export const TimelineView: React.FC<TimelineViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSelectEvent,
  onOpenTask,
}) => {
  const today = todayPlainDateIso();
  const initialYm = getYearMonthOf(today);

  const [mode, setMode] = useState<TimelineMode>('gantt');
  const [filterKind, setFilterKind] = useState<'all' | 'mine' | 'standing' | 'member'>('all');
  const [selectedStandingRoleId, setSelectedStandingRoleId] = useState<string>('');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [calYm, setCalYm] = useState(initialYm);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(today);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const taskMatchesFilter = (task: TaskItem): boolean => {
    if (filterKind === 'all') return true;
    if (filterKind === 'mine') {
      return resolveTaskOwnerMembers(snapshot, activeTerm.id, task).some(
        (m) => m.id === currentMember.id
      );
    }
    if (filterKind === 'standing' && selectedStandingRoleId) {
      return (
        task.ownerKind === 'STANDING_ROLE' &&
        task.targetStandingRoleId === selectedStandingRoleId
      );
    }
    if (filterKind === 'member' && selectedMemberId) {
      return resolveTaskOwnerMembers(snapshot, activeTerm.id, task).some(
        (m) => m.id === selectedMemberId
      );
    }
    return true;
  };

  const ganttBounds = useMemo(() => {
    if (termEvents.length === 0) {
      return { startIso: addDaysIso(today, -14), endIso: addDaysIso(today, 90), totalDays: 104 };
    }
    let minIso = addDaysIso(today, -7);
    let maxIso = addDaysIso(today, 60);

    termEvents.forEach((evt) => {
      const { spanStart, spanEnd } = getEventTimelineSpan(snapshot, evt);
      if (compareIsoDates(spanStart, minIso) < 0) minIso = spanStart;
      if (compareIsoDates(spanEnd, maxIso) > 0) maxIso = spanEnd;
    });

    const paddedStart = addDaysIso(minIso, -7);
    const paddedEnd = addDaysIso(maxIso, 10);
    const totalDays = Math.max(30, diffCalendarDays(paddedStart, paddedEnd));
    return { startIso: paddedStart, endIso: paddedEnd, totalDays };
  }, [termEvents, snapshot, today]);

  const monthTicks = useMemo(() => {
    const raw: Array<{
      key: string;
      label: string;
      shortLabel: string;
      leftPercent: number;
    }> = [];
    let cursor = ganttBounds.startIso;
    let lastYmKey = '';
    for (let i = 0; i <= ganttBounds.totalDays; i += 1) {
      const ym = getYearMonthOf(cursor);
      const key = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
      if (key !== lastYmKey) {
        raw.push({
          key,
          label: `${ym.year}.${String(ym.month).padStart(2, '0')}`,
          shortLabel: `${ym.month}월`,
          leftPercent: (i / ganttBounds.totalDays) * 100,
        });
        lastYmKey = key;
      }
      cursor = addDaysIso(cursor, 1);
    }
    return raw.map((tick, idx) => {
      const nextLeft = idx + 1 < raw.length ? raw[idx + 1].leftPercent : 100;
      return {
        ...tick,
        widthPercent: Math.max(0, nextLeft - tick.leftPercent),
      };
    });
  }, [ganttBounds]);

  const todayLeftPercent = useMemo(() => {
    const offset = diffCalendarDays(ganttBounds.startIso, today);
    if (offset < 0 || offset > ganttBounds.totalDays) return null;
    return (offset / ganttBounds.totalDays) * 100;
  }, [ganttBounds, today]);

  const calendarCells = useMemo(
    () => buildMonthCalendarGrid(calYm.year, calYm.month),
    [calYm.year, calYm.month]
  );

  const eventMap = useMemo(
    () => new Map(termEvents.map((e) => [e.id, e])),
    [termEvents]
  );

  const allTermTasks = useMemo(
    () =>
      snapshot.tasks
        .filter((t) => eventMap.has(t.eventId))
        .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate)),
    [snapshot.tasks, eventMap]
  );

  const filteredTasks = useMemo(
    () => allTermTasks.filter(taskMatchesFilter),
    [allTermTasks, filterKind, selectedStandingRoleId, selectedMemberId]
  );

  // 하단 대조 패널: 선택한 월(또는 향후 35일)에 걸친 마일스톤 리스트
  const panelTasks = useMemo(() => {
    if (selectedMonthKey) {
      return filteredTasks.filter((t) => t.dueDate.startsWith(selectedMonthKey));
    }
    const horizon = addDaysIso(today, 35);
    return filteredTasks.filter(
      (t) =>
        t.status !== 'DONE' &&
        compareIsoDates(t.dueDate, addDaysIso(today, -7)) >= 0 &&
        compareIsoDates(t.dueDate, horizon) <= 0
    );
  }, [filteredTasks, selectedMonthKey, today]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    filteredTasks.forEach((t) => {
      const list = map.get(t.dueDate) || [];
      list.push(t);
      map.set(t.dueDate, list);
    });
    return map;
  }, [filteredTasks]);

  const selectedDayEvents = useMemo(
    () =>
      termEvents.filter(
        (e) =>
          compareIsoDates(e.startDate, selectedDateIso) <= 0 &&
          compareIsoDates(e.endDate, selectedDateIso) >= 0
      ),
    [termEvents, selectedDateIso]
  );
  const selectedDayTasks = tasksByDate.get(selectedDateIso) || [];

  const activeRoleLabel =
    filterKind === 'standing'
      ? standingRoles.find((r) => r.id === selectedStandingRoleId)?.name || ''
      : filterKind === 'member'
      ? snapshot.members.find((m) => m.id === selectedMemberId)?.name || ''
      : '';

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 모바일: 밑줄 2탭 + 1행 컴팩트 필터 바 */}
      <section className="bg-white md:hidden">
        <div
          role="tablist"
          aria-label="타임라인 보기 방식"
          className="grid grid-cols-2 border-b border-[#E5E8EB]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'gantt'}
            onClick={() => setMode('gantt')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
              mode === 'gantt'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            <span>간트 차트</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'calendar'}
            onClick={() => setMode('calendar')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
              mode === 'calendar'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            <span>월간 캘린더</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                filterKind === 'all'
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              전체
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterKind('mine');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                filterKind === 'mine'
                  ? 'bg-[#3182F6] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              내 담당
            </button>
            {activeRoleLabel && (
              <span className="shrink-0 whitespace-nowrap rounded-full bg-[#EEF5FF] px-2.5 py-1.5 text-[12px] font-semibold text-[#1B64DA]">
                {activeRoleLabel}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFilterSheetOpen(true)}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-semibold transition ${
              filterKind === 'standing' || filterKind === 'member'
                ? 'border-[#191F28] bg-[#191F28] text-white'
                : 'border-[#E5E8EB] bg-white text-[#333D4B]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>역할·리더</span>
          </button>
        </div>
      </section>

      {/* 데스크톱: 헤더 + 뷰 전환 + 역할 필터 바 */}
      <section className="hidden space-y-3.5 rounded-3xl border border-[#E5E8EB] bg-white p-5 shadow-xs md:block">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[20px] font-bold tracking-tight text-[#191F28] break-keep">
              병렬 행사 타임라인
            </h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
              역할을 선택해 해당 일정만 강조하고, 월 헤더를 눌러 겹치는 마일스톤을 한눈에 비교해요.
            </p>
          </div>

          <div className="inline-flex rounded-2xl bg-[#F2F4F6] p-1">
            <button
              type="button"
              onClick={() => setMode('gantt')}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                mode === 'gantt'
                  ? 'bg-white text-[#191F28] shadow-xs'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <GanttChart className="h-4 w-4 shrink-0" />
              <span>간트 차트</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('calendar')}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                mode === 'calendar'
                  ? 'bg-white text-[#191F28] shadow-xs'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <CalendarIcon className="h-4 w-4 shrink-0" />
              <span>월간 캘린더</span>
            </button>
          </div>
        </div>

        {/* 인터랙티브 역할 필터 바 */}
        <div className="flex items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                filterKind === 'all'
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              전체 {allTermTasks.length}
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterKind('mine');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                filterKind === 'mine'
                  ? 'bg-[#3182F6] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              내 담당만
            </button>

            {standingRoles.length > 0 && (
              <span
                className="mx-0.5 inline-block h-4 w-px shrink-0 bg-[#E5E8EB]"
                aria-hidden="true"
              />
            )}

            {standingRoles.map((role) => {
              const p = COLOR_PALETTE[role.colorToken] || COLOR_PALETTE.slate;
              const active =
                filterKind === 'standing' && selectedStandingRoleId === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => {
                    if (active) {
                      setFilterKind('all');
                      setSelectedStandingRoleId('');
                    } else {
                      setFilterKind('standing');
                      setSelectedStandingRoleId(role.id);
                      setSelectedMemberId('');
                    }
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[12px] font-semibold transition ${
                    active
                      ? 'border-[#191F28] bg-[#191F28] text-white'
                      : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#B0B8C1]'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: active ? '#FFFFFF' : p.bg }}
                  />
                  <span>{role.name}</span>
                </button>
              );
            })}
          </div>

          <select
            aria-label="리더별 보기"
            value={filterKind === 'member' ? selectedMemberId : ''}
            onChange={(e) => {
              if (!e.target.value) {
                setFilterKind('all');
                setSelectedMemberId('');
              } else {
                setFilterKind('member');
                setSelectedMemberId(e.target.value);
                setSelectedStandingRoleId('');
              }
            }}
            className="shrink-0 rounded-full border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] outline-none focus:border-[#3182F6]"
          >
            <option value="">리더별 보기</option>
            {snapshot.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}님 업무
              </option>
            ))}
          </select>
        </div>
      </section>

      {termEvents.length === 0 ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            title="아직 등록된 행사가 없습니다"
            description="연간 계획 또는 행사 작업실 탭에서 새 행사를 만들면 병렬 타임라인에 자동으로 표시됩니다."
          />
        </div>
      ) : mode === 'gantt' ? (
        <div className="space-y-2 md:space-y-4">
          {/* 멀티 트랙 간트 */}
          <section className="overflow-hidden bg-white md:rounded-3xl md:border md:border-[#E5E8EB] md:shadow-xs">
            <div className="overflow-x-auto">
              <div className="min-w-[660px] sm:min-w-[820px]">
                {/* 클릭 가능한 월 눈금 헤더 */}
                <div className="grid grid-cols-[144px_1fr] border-b border-[#E5E8EB] bg-[#F9FAFB] sm:grid-cols-[216px_1fr]">
                  <div className="sticky left-0 z-30 flex items-center border-r border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[11.5px] font-semibold text-[#6B7684] shadow-[2px_0_6px_-4px_rgba(25,31,40,0.08)] sm:px-4 sm:shadow-none">
                    <span className="truncate">행사 · 진척</span>
                  </div>
                  <div className="relative h-12">
                    {monthTicks.map((tick) => {
                      const isSel = selectedMonthKey === tick.key;
                      const displayLabel =
                        tick.widthPercent >= 11
                          ? tick.label
                          : tick.widthPercent >= 5.5
                          ? tick.shortLabel
                          : '';
                      return (
                        <button
                          key={tick.key}
                          type="button"
                          onClick={() =>
                            setSelectedMonthKey((prev) =>
                              prev === tick.key ? null : tick.key
                            )
                          }
                          title={`${tick.label} 마일스톤 아래에서 모아보기`}
                          className={`absolute top-0 bottom-0 flex items-end overflow-hidden border-l border-[#E5E8EB] px-2 pb-1.5 text-left text-[11px] font-bold whitespace-nowrap tabular-nums transition ${
                            isSel
                              ? 'bg-[#E8F3FF] text-[#1B64DA]'
                              : 'text-[#6B7684] hover:bg-[#F2F4F6] hover:text-[#191F28]'
                          }`}
                          style={{
                            left: `${tick.leftPercent}%`,
                            width: `${tick.widthPercent}%`,
                          }}
                        >
                          {displayLabel}
                        </button>
                      );
                    })}
                    {todayLeftPercent !== null && (
                      <div
                        className="pointer-events-none absolute top-0 bottom-0 z-20 border-l-2 border-[#F04452]"
                        style={{ left: `${todayLeftPercent}%` }}
                      >
                        <span
                          className={`mt-1 inline-block whitespace-nowrap rounded-full bg-[#F04452] px-1.5 py-[1px] text-[9.5px] font-bold leading-tight text-white ${
                            todayLeftPercent > 88 ? '-translate-x-full -ml-1' : 'ml-1'
                          }`}
                        >
                          오늘
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* 행사별 스윔레인 트랙 */}
                <div className="divide-y divide-[#F2F4F6]">
                  {termEvents.map((evt) => {
                    const palette =
                      COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                    const progress = getEventProgress(snapshot, evt.id);
                    const { spanStart, spanEnd } = getEventTimelineSpan(snapshot, evt);

                    const barLeft =
                      (diffCalendarDays(ganttBounds.startIso, spanStart) /
                        ganttBounds.totalDays) *
                      100;
                    const barWidth = Math.max(
                      3,
                      ((diffCalendarDays(spanStart, spanEnd) + 1) /
                        ganttBounds.totalDays) *
                        100
                    );
                    const ddayLeft =
                      (diffCalendarDays(ganttBounds.startIso, evt.startDate) /
                        ganttBounds.totalDays) *
                      100;

                    const evtAllTasks = allTermTasks.filter((t) => t.eventId === evt.id);
                    const activeHandoffs = evtAllTasks.filter(
                      (t) =>
                        t.handoffStatus === 'REQUESTED' ||
                        t.handoffStatus === 'REVISION_NEEDED'
                    ).length;

                    const compactDate = formatKoreanShortDate(evt.startDate).replace(
                      /\s*\(.+\)/,
                      ''
                    );

                    return (
                      <div
                        key={evt.id}
                        className="group grid grid-cols-[144px_1fr] items-stretch hover:bg-[#F9FAFB]/60 sm:grid-cols-[216px_1fr]"
                      >
                        {/* 좌측 Sticky 행사 라벨 */}
                        <button
                          type="button"
                          onClick={() => onSelectEvent(evt.id)}
                          className="sticky left-0 z-20 min-w-0 border-r border-[#E5E8EB] bg-white px-3 py-3 text-left shadow-[2px_0_6px_-4px_rgba(25,31,40,0.08)] transition group-hover:bg-[#F9FAFB] hover:bg-[#F2F4F6]/60 sm:px-4 sm:py-3.5 sm:shadow-none"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: palette.bg }}
                            />
                            <span className="truncate text-[13px] font-bold text-[#191F28] sm:text-[13.5px]">
                              {evt.title}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-1 text-[11px] text-[#6B7684] tabular-nums">
                            <span className="truncate">
                              <span className="sm:hidden">{compactDate}</span>
                              <span className="hidden sm:inline">
                                {formatKoreanShortDate(evt.startDate)}
                              </span>
                            </span>
                            <span className="shrink-0 font-semibold text-[#333D4B]">
                              {progress.percent}%
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#F2F4F6]">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${progress.percent}%`,
                                  backgroundColor: palette.bg,
                                }}
                              />
                            </div>
                            {activeHandoffs > 0 && (
                              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#1B64DA] tabular-nums">
                                요청 {activeHandoffs}
                              </span>
                            )}
                          </div>
                        </button>

                        {/* 우측 타임라인 바 & 역할 마일스톤 점 */}
                        <div className="relative flex min-h-[86px] items-center">
                          {monthTicks.map((tick) => (
                            <div
                              key={tick.key}
                              className="pointer-events-none absolute top-0 bottom-0 border-l border-[#F2F4F6]"
                              style={{ left: `${tick.leftPercent}%` }}
                            />
                          ))}
                          {todayLeftPercent !== null && (
                            <div
                              className="pointer-events-none absolute top-0 bottom-0 z-10 border-l-2 border-dashed border-[#F04452]/45"
                              style={{ left: `${todayLeftPercent}%` }}
                            />
                          )}

                          <div
                            className="absolute h-6 rounded-full border transition-all"
                            style={{
                              left: `${Math.max(0, barLeft)}%`,
                              width: `${Math.min(100 - Math.max(0, barLeft), barWidth)}%`,
                              backgroundColor: palette.softBg,
                              borderColor: palette.border,
                            }}
                          />

                          <button
                            type="button"
                            onClick={() => onSelectEvent(evt.id)}
                            title={`${evt.title} 행사일 (${evt.startDate})`}
                            className="absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold text-white shadow-xs"
                            style={{
                              left: `${Math.min(96, Math.max(4, ddayLeft))}%`,
                              top: '8px',
                              backgroundColor: palette.bg,
                            }}
                          >
                            {formatDDayLabel(evt.startDate, today)}
                          </button>

                          {(() => {
                            const laneLastLeft: number[] = [-100, -100, -100];
                            const MIN_DOT_GAP_PCT = 2.8;
                            return evtAllTasks.map((task) => {
                              const rawPct =
                                (diffCalendarDays(ganttBounds.startIso, task.dueDate) /
                                  ganttBounds.totalDays) *
                                100;
                              const clampedPct = Math.min(98, Math.max(2, rawPct));
                              let chosenLane = laneLastLeft.findIndex(
                                (prev) => clampedPct - prev >= MIN_DOT_GAP_PCT
                              );
                              if (chosenLane === -1) {
                                chosenLane = laneLastLeft.indexOf(
                                  Math.min(...laneLastLeft)
                                );
                              }
                              laneLastLeft[chosenLane] = clampedPct;

                              const matched = taskMatchesFilter(task);
                              const owner = getTaskOwnerLabel(snapshot, task);
                              const ownerPalette =
                                COLOR_PALETTE[
                                  owner.colorToken as keyof typeof COLOR_PALETTE
                                ] || COLOR_PALETTE.slate;

                              return (
                                <button
                                  key={task.id}
                                  type="button"
                                  onClick={() => onOpenTask(task.id)}
                                  title={`[${owner.label}] ${task.title} (${task.dueDate})`}
                                  className={`absolute z-10 flex h-4.5 w-4.5 -translate-x-1/2 items-center justify-center rounded-full border-[1.5px] border-white shadow-xs transition hover:scale-125 ${
                                    !matched
                                      ? 'scale-90 opacity-15'
                                      : task.status === 'DONE'
                                      ? 'opacity-45'
                                      : 'ring-2 ring-transparent hover:ring-[#191F28]/20'
                                  }`}
                                  style={{
                                    left: `${clampedPct}%`,
                                    bottom: `${8 + chosenLane * 14}px`,
                                    backgroundColor: ownerPalette.bg,
                                  }}
                                  aria-label={`${evt.title} - ${task.title}`}
                                >
                                  {task.requiresHandoff && (
                                    <span className="h-1.5 w-1.5 rounded-full bg-white" />
                                  )}
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[#F2F4F6] bg-[#F9FAFB] px-4 py-2.5 text-[11.5px] text-[#6B7684] break-keep">
              <span>흰 가운데 점은 임원 지원 요청이며, 월 헤더를 누르면 아래에서 해당 월 일정을 모아볼 수 있어요.</span>
              <span className="shrink-0 font-medium text-[#8B95A1] sm:hidden">좌우로 밀어 전체 보기</span>
            </div>
          </section>

          {/* 선택 구간 마일스톤 대조 패널 */}
          <section className="space-y-3 bg-white px-4 py-4 md:space-y-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
            <SectionHeader
              title={
                selectedMonthKey
                  ? `${selectedMonthKey} 병렬 마일스톤`
                  : '향후 35일 병렬 마일스톤'
              }
              badge={
                <span className="text-[12.5px] font-semibold text-[#8B95A1] tabular-nums">
                  {panelTasks.length}건
                </span>
              }
              action={
                selectedMonthKey ? (
                  <button
                    type="button"
                    onClick={() => setSelectedMonthKey(null)}
                    className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] hover:bg-[#E5E8EB]"
                  >
                    전체 구간 보기
                  </button>
                ) : null
              }
            />

            {panelTasks.length === 0 ? (
              <p className="rounded-xl bg-[#F7F8FA] px-4 py-6 text-center text-[13px] text-[#8B95A1]">
                선택한 조건과 구간에 해당하는 마일스톤이 없습니다.
              </p>
            ) : (
              <div className="divide-y divide-[#F2F4F6] sm:grid sm:grid-cols-2 sm:gap-2.5 sm:divide-y-0">
                {panelTasks.map((task) => {
                  const evt = eventMap.get(task.eventId);
                  const evtPal = evt
                    ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
                    : COLOR_PALETTE.slate;
                  const owner = getTaskOwnerLabel(snapshot, task);
                  const ownerPal =
                    COLOR_PALETTE[
                      owner.colorToken as keyof typeof COLOR_PALETTE
                    ] || COLOR_PALETTE.slate;

                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onOpenTask(task.id)}
                      className="flex w-full items-center justify-between gap-3 py-3 text-left transition first:pt-1 last:pb-0 sm:rounded-2xl sm:border sm:border-[#E5E8EB] sm:bg-white sm:px-3.5 sm:py-3 sm:first:pt-3 sm:last:pb-3 sm:hover:border-[#B0B8C1] sm:hover:bg-[#F9FAFB]/60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14.5px] font-semibold text-[#191F28] sm:text-[13.5px]">
                          {task.title}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] sm:text-[11.5px]">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: evtPal.bg }}
                          />
                          <span className="truncate font-medium text-[#6B7684]">
                            {evt?.title}
                          </span>
                          <span className="shrink-0 text-[#D1D6DB]" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className="shrink-0 whitespace-nowrap font-semibold"
                            style={{ color: ownerPal.text }}
                          >
                            {owner.label}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="whitespace-nowrap text-[12px] font-semibold text-[#4E5968] tabular-nums">
                          {formatKoreanShortDate(task.dueDate).replace(/\s*\(.+\)/, '')}
                        </span>
                        <HandoffStatusBadge status={task.handoffStatus} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* 월간 캘린더 뷰 */
        <div className="grid gap-2 md:gap-4 lg:grid-cols-[1fr_340px]">
          <section className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <h3 className="text-[16px] font-bold text-[#191F28] tabular-nums sm:text-[17px]">
                {calYm.year}년 {calYm.month}월
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalYm(shiftYearMonth(calYm.year, calYm.month, -1))}
                  aria-label="이전 달"
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B] transition hover:bg-[#E5E8EB]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCalYm(getYearMonthOf(today));
                    setSelectedDateIso(today);
                  }}
                  className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                >
                  오늘
                </button>
                <button
                  type="button"
                  onClick={() => setCalYm(shiftYearMonth(calYm.year, calYm.month, 1))}
                  aria-label="다음 달"
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B] transition hover:bg-[#E5E8EB]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold sm:gap-1.5">
              {['일', '월', '화', '수', '목', '금', '토'].map((d, idx) => (
                <div
                  key={d}
                  className={`py-1.5 ${
                    idx === 0
                      ? 'text-[#F04452]'
                      : idx === 6
                      ? 'text-[#3182F6]'
                      : 'text-[#8B95A1]'
                  }`}
                >
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {calendarCells.map((cell) => {
                const dayEvents = termEvents.filter(
                  (e) =>
                    compareIsoDates(e.startDate, cell.isoDate) <= 0 &&
                    compareIsoDates(e.endDate, cell.isoDate) >= 0
                );
                const dayTasks = tasksByDate.get(cell.isoDate) || [];
                const isSelected = cell.isoDate === selectedDateIso;

                return (
                  <button
                    key={cell.isoDate}
                    type="button"
                    onClick={() => setSelectedDateIso(cell.isoDate)}
                    className={`flex min-h-[58px] flex-col items-center rounded-xl border p-1 text-left transition sm:min-h-[84px] sm:items-start sm:rounded-2xl sm:p-1.5 ${
                      isSelected
                        ? 'border-[#3182F6] bg-[#E8F3FF]/40 ring-1 ring-[#3182F6]/20'
                        : 'border-[#F2F4F6] bg-white hover:border-[#D1D6DB] hover:bg-[#F9FAFB]/60'
                    } ${!cell.inCurrentMonth ? 'opacity-35' : ''}`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums ${
                        cell.isToday
                          ? 'bg-[#3182F6] text-white'
                          : 'text-[#333D4B]'
                      }`}
                    >
                      {cell.day}
                    </span>

                    {/* 모바일: 깔끔한 컬러 바 + 점 인디케이터 (좁은 셀 텍스트 깨짐 방지) */}
                    <div className="mt-1 flex w-full flex-col gap-0.5 px-0.5 sm:hidden">
                      {dayEvents.slice(0, 2).map((evt) => {
                        const p =
                          COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                        return (
                          <span
                            key={evt.id}
                            title={evt.title}
                            className="h-1.5 w-full rounded-full"
                            style={{ backgroundColor: p.bg }}
                          />
                        );
                      })}
                      {dayTasks.length > 0 && (
                        <div className="mt-0.5 flex items-center justify-center gap-0.5">
                          {dayTasks.slice(0, 3).map((t) => {
                            const owner = getTaskOwnerLabel(snapshot, t);
                            const op =
                              COLOR_PALETTE[
                                owner.colorToken as keyof typeof COLOR_PALETTE
                              ] || COLOR_PALETTE.slate;
                            return (
                              <span
                                key={t.id}
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: op.bg }}
                              />
                            );
                          })}
                          {dayTasks.length > 3 && (
                            <span className="text-[9px] font-semibold leading-none text-[#8B95A1]">
                              +
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 데스크톱/태블릿: 행사명 라벨 + 업무 점 */}
                    <div className="mt-1 hidden w-full flex-col gap-0.5 sm:flex">
                      {dayEvents.slice(0, 2).map((evt) => {
                        const p =
                          COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                        return (
                          <span
                            key={evt.id}
                            className="flex items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: p.softBg,
                              color: p.text,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: p.bg }}
                            />
                            <span className="truncate">{evt.title}</span>
                          </span>
                        );
                      })}
                      {dayTasks.length > 0 && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 px-0.5">
                          {dayTasks.slice(0, 4).map((t) => {
                            const owner = getTaskOwnerLabel(snapshot, t);
                            const op =
                              COLOR_PALETTE[
                                owner.colorToken as keyof typeof COLOR_PALETTE
                              ] || COLOR_PALETTE.slate;
                            return (
                              <span
                                key={t.id}
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: op.bg }}
                              />
                            );
                          })}
                          {dayTasks.length > 4 && (
                            <span className="text-[9.5px] font-semibold text-[#8B95A1] tabular-nums">
                              +{dayTasks.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <aside className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#191F28] sm:text-[16px]">
                {formatKoreanShortDate(selectedDateIso)} 일정
              </h3>
              <span className="shrink-0 text-[12px] font-medium text-[#8B95A1] tabular-nums">
                행사 {selectedDayEvents.length} · 마감 {selectedDayTasks.length}
              </span>
            </div>

            <div className="mt-3 divide-y divide-[#F2F4F6] md:mt-3.5 md:space-y-2.5 md:divide-y-0">
              {selectedDayEvents.map((evt) => {
                const evtPal =
                  COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                return (
                  <button
                    key={evt.id}
                    type="button"
                    onClick={() => onSelectEvent(evt.id)}
                    className="block w-full py-3 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-[#F9FAFB]/70 md:p-3.5 md:first:pt-3.5 md:last:pb-3.5 md:hover:border-[#B0B8C1] md:hover:bg-white"
                  >
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#6B7684]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: evtPal.bg }}
                      />
                      <span>행사 당일</span>
                    </div>
                    <p className="mt-1 text-[14.5px] font-bold text-[#191F28] break-keep">
                      {evt.title}
                    </p>
                    {evt.location && (
                      <p className="mt-0.5 text-[12px] text-[#6B7684]">{evt.location}</p>
                    )}
                  </button>
                );
              })}

              {selectedDayTasks.map((task) => {
                const evt = eventMap.get(task.eventId);
                const evtPal = evt
                  ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
                  : COLOR_PALETTE.slate;
                const owner = getTaskOwnerLabel(snapshot, task);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onOpenTask(task.id)}
                    className="block w-full py-3 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white md:p-3.5 md:first:pt-3.5 md:last:pb-3.5 md:hover:border-[#B0B8C1] md:hover:bg-[#F9FAFB]/50"
                  >
                    <p className="text-[14.5px] font-semibold text-[#191F28] break-keep">
                      {task.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-[#6B7684]">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: evtPal.bg }}
                        />
                        <span className="truncate">{evt?.title}</span>
                        <span className="text-[#D1D6DB]">·</span>
                        <span className="shrink-0 text-[#4E5968]">{owner.label}</span>
                      </div>
                      <HandoffStatusBadge status={task.handoffStatus} />
                    </div>
                  </button>
                );
              })}

              {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 && (
                <p className="rounded-xl bg-[#F7F8FA] px-4 py-8 text-center text-[13px] text-[#8B95A1]">
                  선택한 날짜에 등록된 행사나 마감 업무가 없습니다.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* 모바일 전용 역할·리더 필터 바텀시트 */}
      <TdsModal
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="일정 필터"
        subtitle={`특정 ${ROLE_TERMS.standingPosition}이나 리더 담당 업무만 강조합니다.`}
        footer={
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className="rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-[13.5px] font-semibold text-[#4E5968]"
            >
              초기화
            </button>
            <button
              type="button"
              onClick={() => setFilterSheetOpen(false)}
              className="rounded-2xl bg-[#191F28] py-3 text-[14px] font-bold text-white"
            >
              적용하기 ({filteredTasks.length}건)
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">
              {ROLE_TERMS.standing}별 보기
            </p>
            <div className="flex flex-wrap gap-1.5">
              {standingRoles.map((role) => {
                const active =
                  filterKind === 'standing' && selectedStandingRoleId === role.id;
                const p = COLOR_PALETTE[role.colorToken] || COLOR_PALETTE.slate;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => {
                      if (active) {
                        setFilterKind('all');
                        setSelectedStandingRoleId('');
                      } else {
                        setFilterKind('standing');
                        setSelectedStandingRoleId(role.id);
                        setSelectedMemberId('');
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#333D4B]'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: active ? '#FFFFFF' : p.bg }}
                    />
                    <span>{role.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">리더별 보기</p>
            <div className="flex flex-wrap gap-1.5">
              {snapshot.members.map((m) => {
                const active =
                  filterKind === 'member' && selectedMemberId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      if (active) {
                        setFilterKind('all');
                        setSelectedMemberId('');
                      } else {
                        setFilterKind('member');
                        setSelectedMemberId(m.id);
                        setSelectedStandingRoleId('');
                      }
                    }}
                    className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968]'
                    }`}
                  >
                    {m.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </TdsModal>
    </div>
  );
};
