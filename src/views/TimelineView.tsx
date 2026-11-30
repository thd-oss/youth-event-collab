import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
  TaskItem,
} from '../types/domain';
import {
  DetailedEventSpan,
  EventActiveStageInfo,
  getEventActiveStage,
  getEventDetailedSpan,
  getEventProgress,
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
  isValidIsoDate,
  parsePlainDate,
  shiftYearMonth,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import { EventPrepPostFields } from '../components/EventPrepPostFields';
import { ROLE_TERMS } from '../constants/terminology';
import {
  getEventModeColorToken,
  getEventOperationMode,
  getQuarterInfo,
  OPERATION_MODE_META,
} from '../utils/planTagEngine';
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
  canEditEvents?: boolean;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (taskId: string) => void;
  onOpenAnnualPlan?: () => void;
  onUpdateEventSpan?: (
    eventId: string,
    prepLeadDays: number,
    postSettleDays: number
  ) => void;
}

type ScheduleViewMode = 'gantt' | 'calendar';
type DesktopZoomRange = 'year' | 'h1' | 'h2' | 'focus';

const QUARTER_DATE_BOUNDS: Record<
  number,
  { startSuffix: string; endSuffix: string; months: [number, number, number]; rangeText: string }
> = {
  1: { startSuffix: '01-01', endSuffix: '03-31', months: [1, 2, 3], rangeText: '1~3월' },
  2: { startSuffix: '04-01', endSuffix: '06-30', months: [4, 5, 6], rangeText: '4~6월' },
  3: { startSuffix: '07-01', endSuffix: '09-30', months: [7, 8, 9], rangeText: '7~9월' },
  4: { startSuffix: '10-01', endSuffix: '12-31', months: [10, 11, 12], rangeText: '10~12월' },
};

function formatCompactMd(iso: string): string {
  if (!isValidIsoDate(iso)) return iso;
  const d = parsePlainDate(iso);
  return `${d.month}/${d.day}`;
}

function formatCompactSpan(startIso: string, endIso: string): string {
  if (startIso === endIso) return formatCompactMd(startIso);
  return `${formatCompactMd(startIso)}→${formatCompactMd(endIso)}`;
}

function computeClampedBarGeometry(
  spanStart: string,
  spanEnd: string,
  windowStart: string,
  windowTotalDays: number
): { leftPct: number; widthPct: number; visible: boolean; clippedLeft: boolean; clippedRight: boolean } {
  const startOffset = diffCalendarDays(windowStart, spanStart);
  const endOffset = diffCalendarDays(windowStart, spanEnd) + 1;
  if (endOffset <= 0 || startOffset >= windowTotalDays) {
    return { leftPct: 0, widthPct: 0, visible: false, clippedLeft: false, clippedRight: false };
  }
  const clampedStart = Math.max(0, startOffset);
  const clampedEnd = Math.min(windowTotalDays, endOffset);
  const leftPct = (clampedStart / windowTotalDays) * 100;
  const rawWidthPct = ((clampedEnd - clampedStart) / windowTotalDays) * 100;
  return {
    leftPct,
    widthPct: Math.max(1.2, Math.min(100 - leftPct, rawWidthPct)),
    visible: true,
    clippedLeft: startOffset < 0,
    clippedRight: endOffset > windowTotalDays,
  };
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canEditEvents = false,
  onSelectEvent,
  onOpenTask,
  onOpenAnnualPlan,
  onUpdateEventSpan,
}) => {
  const today = todayPlainDateIso();
  const initialYm = getYearMonthOf(today);
  const todayQuarter = getQuarterInfo(today);
  const todayQuarterKey = `${todayQuarter.year}-${todayQuarter.quarter}`;

  const [mode, setMode] = useState<ScheduleViewMode>('gantt');
  const [zoomRange, setZoomRange] = useState<DesktopZoomRange>('year');
  const [mobileQuarter, setMobileQuarter] = useState<string>('all');
  const [inProgressOnly, setInProgressOnly] = useState(false);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(null);
  const [expandedMobileEventId, setExpandedMobileEventId] = useState<string | null>(null);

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

  const eventMap = useMemo(
    () => new Map(termEvents.map((e) => [e.id, e])),
    [termEvents]
  );

  // 각 행사별 4시점 공정 스팬(준비 시작 · 본 행사 시작 · 본 행사 종료 · 최종 정산)
  const detailedSpans = useMemo<DetailedEventSpan[]>(
    () => termEvents.map((evt) => getEventDetailedSpan(snapshot, evt)),
    [termEvents, snapshot]
  );

  const spanByEventId = useMemo(
    () => new Map(detailedSpans.map((s) => [s.eventId, s])),
    [detailedSpans]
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

  // PC 공정표 시간 범위 (전체 1년 / 상반기 / 하반기 / 현재 ±2개월)
  const ganttBounds = useMemo(() => {
    const baseYear = isValidIsoDate(activeTerm.startDate)
      ? getYearMonthOf(activeTerm.startDate).year
      : initialYm.year;

    if (zoomRange === 'h1') {
      const startIso = `${baseYear}-01-01`;
      const endIso = `${baseYear}-06-30`;
      return { startIso, endIso, totalDays: diffCalendarDays(startIso, endIso) + 1 };
    }
    if (zoomRange === 'h2') {
      const startIso = `${baseYear}-07-01`;
      const endIso = `${baseYear}-12-31`;
      return { startIso, endIso, totalDays: diffCalendarDays(startIso, endIso) + 1 };
    }
    if (zoomRange === 'focus') {
      const startIso = addDaysIso(today, -45);
      const endIso = addDaysIso(today, 75);
      return { startIso, endIso, totalDays: diffCalendarDays(startIso, endIso) + 1 };
    }

    // 기본 'year': 회기 전체(1/1 ~ 12/31) 기준으로 스팬 포함 보정
    let minIso = isValidIsoDate(activeTerm.startDate)
      ? activeTerm.startDate
      : `${baseYear}-01-01`;
    let maxIso = isValidIsoDate(activeTerm.endDate)
      ? activeTerm.endDate
      : `${baseYear}-12-31`;

    detailedSpans.forEach((s) => {
      if (compareIsoDates(s.prepStart, minIso) < 0) minIso = s.prepStart;
      if (compareIsoDates(s.postEnd, maxIso) > 0) maxIso = s.postEnd;
    });

    const totalDays = Math.max(30, diffCalendarDays(minIso, maxIso) + 1);
    return { startIso: minIso, endIso: maxIso, totalDays };
  }, [activeTerm.startDate, activeTerm.endDate, initialYm.year, zoomRange, today, detailedSpans]);

  // 오늘 날짜 기준 각 행사 진행 상태 (준비 중 · 진행 중 · 정산 중 · 예정 · 완료)
  const stageByEventId = useMemo(() => {
    const map = new Map<string, EventActiveStageInfo>();
    termEvents.forEach((evt) => {
      const span = spanByEventId.get(evt.id);
      if (span) {
        map.set(evt.id, getEventActiveStage(span, evt, today));
      }
    });
    return map;
  }, [termEvents, spanByEventId, today]);

  const inProgressEvents = useMemo(
    () => termEvents.filter((evt) => stageByEventId.get(evt.id)?.isInProgress),
    [termEvents, stageByEventId]
  );

  // 현재 줌 범위 및 '진행 중만 보기' 필터가 적용된 PC 공정표 표시 행사 목록
  const visibleDesktopEvents = useMemo(() => {
    return termEvents.filter((evt) => {
      const span = spanByEventId.get(evt.id);
      if (!span) return false;
      const inWindow =
        compareIsoDates(span.prepStart, ganttBounds.endIso) <= 0 &&
        compareIsoDates(span.postEnd, ganttBounds.startIso) >= 0;
      if (!inWindow) return false;
      if (inProgressOnly && !stageByEventId.get(evt.id)?.isInProgress) {
        return false;
      }
      return true;
    });
  }, [
    termEvents,
    spanByEventId,
    ganttBounds.startIso,
    ganttBounds.endIso,
    inProgressOnly,
    stageByEventId,
  ]);

  // 모바일 세로형 분기별 공정표 섹션 (가로 스크롤 0px, 각 분기 3개월 100% 폭)
  const mobileQuarterSections = useMemo(() => {
    const baseYear = isValidIsoDate(activeTerm.startDate)
      ? getYearMonthOf(activeTerm.startDate).year
      : initialYm.year;

    const quarterKeys = [
      `${baseYear}-1`,
      `${baseYear}-2`,
      `${baseYear}-3`,
      `${baseYear}-4`,
    ];

    return quarterKeys.map((key) => {
      const [year, quarter] = key.split('-').map(Number);
      const qb = QUARTER_DATE_BOUNDS[quarter];
      const qStartIso = `${year}-${qb.startSuffix}`;
      const qEndIso = `${year}-${qb.endSuffix}`;
      const qTotalDays = diffCalendarDays(qStartIso, qEndIso) + 1;

      const quarterEvents = termEvents.filter((evt) => {
        const q = getQuarterInfo(evt.startDate);
        if (q.year !== year || q.quarter !== quarter) return false;
        if (inProgressOnly && !stageByEventId.get(evt.id)?.isInProgress) {
          return false;
        }
        return true;
      });

      const inProgressCount = quarterEvents.filter(
        (evt) => stageByEventId.get(evt.id)?.isInProgress
      ).length;

      const todayOffset = diffCalendarDays(qStartIso, today);
      const qTodayPct =
        todayOffset >= 0 && todayOffset <= qTotalDays
          ? (todayOffset / qTotalDays) * 100
          : null;

      return {
        key,
        year,
        quarter,
        shortLabel: `${quarter}Q`,
        title: `${quarter}분기`,
        rangeText: qb.rangeText,
        months: qb.months,
        qStartIso,
        qEndIso,
        qTotalDays,
        qTodayPct,
        isCurrent: key === todayQuarterKey,
        events: quarterEvents,
        inProgressCount,
      };
    });
  }, [
    activeTerm.startDate,
    initialYm.year,
    termEvents,
    inProgressOnly,
    stageByEventId,
    today,
    todayQuarterKey,
  ]);

  const visibleMobileQuarters = useMemo(() => {
    if (mobileQuarter === 'all') return mobileQuarterSections;
    return mobileQuarterSections.filter((s) => s.key === mobileQuarter);
  }, [mobileQuarterSections, mobileQuarter]);

  const monthTicks = useMemo(() => {
    const raw: Array<{
      key: string;
      label: string;
      shortLabel: string;
      leftPercent: number;
    }> = [];
    let cursor = ganttBounds.startIso;
    let lastYmKey = '';
    for (let i = 0; i < ganttBounds.totalDays; i += 1) {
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

  const focusedEvent = focusedEventId ? eventMap.get(focusedEventId) || null : null;

  // 하단 마일스톤 패널: 선택한 행사 > 선택한 월 > 향후 35일
  const panelTasks = useMemo(() => {
    if (focusedEventId) {
      return filteredTasks.filter((t) => t.eventId === focusedEventId);
    }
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
  }, [filteredTasks, focusedEventId, selectedMonthKey, today]);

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
    <div className="space-y-2 @min-[700px]/main:space-y-3.5">
      {/* ============================================================ */}
      {/* 좁은 메인(<700px): 공정표 | 월간 캘린더 2탭 + 필터 바        */}
      {/* ============================================================ */}
      <section className="bg-white @min-[700px]/main:hidden">
        <div
          role="tablist"
          aria-label="공정표 보기 방식"
          className="grid grid-cols-2 border-b border-[#E5E8EB]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'gantt'}
            onClick={() => setMode('gantt')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] transition ${
              mode === 'gantt'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            <span>공정표</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'calendar'}
            onClick={() => setMode('calendar')}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[14px] transition ${
              mode === 'calendar'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            <span>월간 캘린더</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            {mode === 'gantt' && (
              <button
                type="button"
                onClick={() => setInProgressOnly((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums transition ${
                  inProgressOnly
                    ? 'bg-[#00A870] text-white'
                    : 'bg-[#E6F9F1] text-[#007A52]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    inProgressOnly ? 'bg-white' : 'bg-[#00A870]'
                  }`}
                />
                <span>진행 중 ({inProgressEvents.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition ${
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
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition ${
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
            className={`inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
              filterKind === 'standing' || filterKind === 'member'
                ? 'border-[#191F28] bg-[#191F28] text-white'
                : 'border-[#E5E8EB] bg-white text-[#333D4B]'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" />
            <span>역할</span>
          </button>
        </div>
      </section>

      {/* ============================================================ */}
      {/* 풀 헤더(>=700px): 행사 공정표 + 줌 + 진행 중/역할 필터 바    */}
      {/* ============================================================ */}
      <section className="hidden space-y-3 rounded-3xl border border-[#E5E8EB] bg-white p-4 shadow-xs @min-[700px]/main:block @min-[860px]/main:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-ko-wrap text-[20px] font-bold tracking-tight text-[#191F28]">
              행사 공정표
            </h2>
            {inProgressEvents.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#E6F9F1] px-2.5 py-0.5 text-[11.5px] font-bold text-[#007A52] tabular-nums">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#00A870]" />
                <span>진행 중 {inProgressEvents.length}건</span>
              </span>
            )}
          </div>

          <div className="inline-flex shrink-0 rounded-2xl bg-[#F2F4F6] p-1">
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
              <span>공정표</span>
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

        {/* 1행: 기간 줌 + 중첩 필터 + 2톤 막대 범례 */}
        {mode === 'gantt' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="공정표 기간 범위"
                className="inline-flex flex-wrap rounded-xl bg-[#F2F4F6] p-0.5"
              >
                {(
                  [
                    ['year', '전체 1년'],
                    ['h1', '상반기'],
                    ['h2', '하반기'],
                    ['focus', '현재 ±2개월'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setZoomRange(k);
                      setSelectedMonthKey(null);
                    }}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[12px] font-semibold transition ${
                      zoomRange === k
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#191F28]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setInProgressOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-bold tabular-nums transition ${
                  inProgressOnly
                    ? 'border-[#00A870] bg-[#00A870] text-white'
                    : 'border-[#A7F3D0] bg-[#E6F9F1] text-[#007A52] hover:bg-[#D1FAE5]'
                }`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    inProgressOnly ? 'bg-white' : 'bg-[#00A870]'
                  }`}
                />
                <span>진행 중만 ({inProgressEvents.length})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-semibold text-[#6B7684]">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2.5 w-5 shrink-0 rounded-sm border border-[#BFDBFE] bg-[#E8F3FF]" />
                <span>준비·정산</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2.5 w-3 shrink-0 rounded-sm bg-[#3182F6]" />
                <span>TF 주관</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2.5 w-3 shrink-0 rounded-sm bg-[#7C3AED]" />
                <span>임원 주관</span>
              </span>
            </div>
          </div>
        )}

        {/* 2행: 역할·리더 필터 바 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold tabular-nums transition ${
                filterKind === 'all'
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              전체 업무 {allTermTasks.length}
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterKind('mine');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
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
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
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
            className="max-w-full shrink-0 rounded-full border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1 text-[12px] font-semibold text-[#333D4B] outline-none focus:border-[#3182F6]"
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
        <div className="bg-white p-4 @min-[700px]/main:bg-transparent @min-[700px]/main:p-0">
          <EmptyStateCard
            icon={<CalendarIcon className="h-5 w-5 text-[#3182F6]" />}
            title="등록된 행사가 없어요"
            action={
              onOpenAnnualPlan ? (
                <button
                  type="button"
                  onClick={onOpenAnnualPlan}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <span>연간 계획에서 추가</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              ) : undefined
            }
          />
        </div>
      ) : mode === 'gantt' ? (
        <div className="space-y-2 @min-[700px]/main:space-y-4">
          {/* 현재 진행 중인 행사 간략 요약 바 */}
          {inProgressEvents.length > 0 && (
            <section className="bg-white px-4 py-2.5 @min-[700px]/main:rounded-2xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:px-4 @min-[700px]/main:py-3 @min-[700px]/main:shadow-2xs">
              <div className="flex flex-col gap-2 @min-[700px]/main:flex-row @min-[700px]/main:items-start @min-[700px]/main:gap-3">
                <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-bold text-[#007A52] @min-[700px]/main:pt-1">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#00A870]" />
                  <span>지금 진행 중</span>
                  <span className="text-[#8B95A1] tabular-nums">
                    {inProgressEvents.length}건
                  </span>
                </div>
                <div className="no-scrollbar -mx-4 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-4 @min-[700px]/main:mx-0 @min-[700px]/main:flex-wrap @min-[700px]/main:overflow-visible @min-[700px]/main:px-0">
                  {inProgressEvents.map((evt) => {
                    const st = stageByEventId.get(evt.id);
                    const pal = COLOR_PALETTE[getEventModeColorToken(evt)];
                    const isFocused = focusedEventId === evt.id;
                    return (
                      <button
                        key={evt.id}
                        type="button"
                        onClick={() => {
                          setFocusedEventId((prev) =>
                            prev === evt.id ? null : evt.id
                          );
                          setExpandedMobileEventId(evt.id);
                          const q = getQuarterInfo(evt.startDate);
                          if (mobileQuarter !== 'all' && mobileQuarter !== `${q.year}-${q.quarter}`) {
                            setMobileQuarter(`${q.year}-${q.quarter}`);
                          }
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold transition ${
                          isFocused
                            ? 'border-[#191F28] bg-[#191F28] text-white'
                            : 'border-[#E5E8EB] bg-[#FAFBFD] text-[#191F28] hover:border-[#B0B8C1]'
                        }`}
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: isFocused ? '#FFFFFF' : pal.bg }}
                        />
                        <span className="max-w-[10rem] truncate">{evt.title}</span>
                        {st && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                              isFocused
                                ? 'bg-white/20 text-white'
                                : st.stage === 'LIVE'
                                ? 'bg-[#E6F9F1] text-[#007A52]'
                                : st.stage === 'PREP'
                                ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                : 'bg-[#F2F4F6] text-[#4E5968]'
                            }`}
                          >
                            {st.shortLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* ========================================================== */}
          {/* 좁은 메인(<700px): 가로 스크롤 0px, 세로형 분기별 공정표   */}
          {/* ========================================================== */}
          <div className="space-y-2 @min-[700px]/main:hidden">
            {/* 상단 Sticky 분기 점프 바 */}
            <div className="sticky top-[var(--app-sticky-top)] z-20 border-y border-[#F2F4F6] bg-white/95 backdrop-blur-md">
              <div
                role="tablist"
                aria-label="공정표 분기 선택"
                className="grid grid-cols-5 px-2 py-1.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileQuarter === 'all'}
                  onClick={() => setMobileQuarter('all')}
                  className={`flex flex-col items-center justify-center rounded-xl py-1 transition ${
                    mobileQuarter === 'all'
                      ? 'bg-[#191F28] text-white'
                      : 'text-[#6B7684]'
                  }`}
                >
                  <span className="whitespace-nowrap text-[12px] font-bold">전체</span>
                  <span
                    className={`whitespace-nowrap text-[10px] tabular-nums ${
                      mobileQuarter === 'all' ? 'text-white/80' : 'text-[#8B95A1]'
                    }`}
                  >
                    {mobileQuarterSections.reduce((s, q) => s + q.events.length, 0)}건
                  </span>
                </button>
                {mobileQuarterSections.map((sec) => {
                  const active = mobileQuarter === sec.key;
                  return (
                    <button
                      key={sec.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() =>
                        setMobileQuarter((prev) => (prev === sec.key ? 'all' : sec.key))
                      }
                      className={`flex flex-col items-center justify-center rounded-xl py-1 transition ${
                        active ? 'bg-[#191F28] text-white' : 'text-[#4E5968]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] font-bold">
                        <span>{sec.shortLabel}</span>
                        {sec.inProgressCount > 0 && (
                          <span
                            aria-label="진행 중인 행사 있음"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#00A870]"
                          />
                        )}
                      </span>
                      <span
                        className={`whitespace-nowrap text-[10px] tabular-nums ${
                          active ? 'text-white/80' : 'text-[#8B95A1]'
                        }`}
                      >
                        {sec.events.length}건
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2톤 막대 간결 범례 */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-white px-4 py-2 text-[11px] font-semibold text-[#6B7684]">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-4 shrink-0 rounded-xs border border-[#BFDBFE] bg-[#E8F3FF]" />
                <span>준비·정산</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2.5 shrink-0 rounded-xs bg-[#3182F6]" />
                <span>TF 주관</span>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-2 w-2.5 shrink-0 rounded-xs bg-[#7C3AED]" />
                <span>임원 주관</span>
              </span>
            </div>

            {/* 분기별 세로 정렬 3개월 공정표 블록 (100% 화면 폭, 좌우 스크롤 0px) */}
            {visibleMobileQuarters.every((q) => q.events.length === 0) ? (
              <div className="bg-white p-4">
                <EmptyStateCard
                  compact
                  title="조건에 맞는 행사가 없어요"
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setInProgressOnly(false);
                        setMobileQuarter('all');
                      }}
                      className="whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white"
                    >
                      필터 초기화
                    </button>
                  }
                />
              </div>
            ) : (
              visibleMobileQuarters
                .filter((sec) => sec.events.length > 0)
                .map((sec) => (
                  <section key={sec.key} className="bg-white">
                    {/* 분기 타이틀 + 진행 중 배지 */}
                    <div className="flex items-center justify-between gap-2 border-b border-[#F2F4F6] bg-[#FAFBFD] px-4 py-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <h3 className="whitespace-nowrap text-[13px] font-extrabold text-[#191F28]">
                          {sec.title}
                        </h3>
                        <span className="whitespace-nowrap text-[11.5px] font-medium text-[#8B95A1]">
                          {sec.rangeText}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-bold tabular-nums">
                        {sec.inProgressCount > 0 && (
                          <span className="rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[#007A52]">
                            진행 중 {sec.inProgressCount}
                          </span>
                        )}
                        <span className="text-[#6B7684]">{sec.events.length}건</span>
                      </div>
                    </div>

                    {/* 3개월 수직 정렬 눈금 헤더 */}
                    <div className="grid grid-cols-3 border-b border-[#E5E8EB] bg-[#F9FAFB] px-4 text-[11px] font-bold text-[#6B7684] tabular-nums">
                      {sec.months.map((m, i) => (
                        <div
                          key={m}
                          className={`py-1.5 ${
                            i > 0 ? 'border-l border-[#E5E8EB] pl-1.5' : ''
                          }`}
                        >
                          {m}월
                        </div>
                      ))}
                    </div>

                    {/* 모바일 세로 대조 행사 리스트 (2단 헤더로 320px 제목 가독성 확보) */}
                    <div className="divide-y divide-[#F2F4F6]">
                      {sec.events.map((evt) => {
                        const span = spanByEventId.get(evt.id);
                        if (!span) return null;
                        const modeColor = getEventModeColorToken(evt);
                        const pal = COLOR_PALETTE[modeColor];
                        const progress = getEventProgress(snapshot, evt.id);
                        const stageInfo = stageByEventId.get(evt.id);
                        const expanded = expandedMobileEventId === evt.id;

                        const outerGeo = computeClampedBarGeometry(
                          span.prepStart,
                          span.postEnd,
                          sec.qStartIso,
                          sec.qTotalDays
                        );
                        const coreGeo = computeClampedBarGeometry(
                          span.eventStart,
                          span.eventEnd,
                          sec.qStartIso,
                          sec.qTotalDays
                        );

                        return (
                          <div key={evt.id} className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMobileEventId((prev) =>
                                  prev === evt.id ? null : evt.id
                                )
                              }
                              aria-expanded={expanded}
                              className="block w-full text-left"
                            >
                              {/* 1단: 2색 도트 + 행사명(최대 2줄) + 상태 배지 + 펼침 화살표 */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-start gap-1.5">
                                  <span
                                    aria-hidden="true"
                                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: pal.bg }}
                                  />
                                  <span className="text-ko-wrap line-clamp-2 min-w-0 text-[13.5px] font-bold leading-snug text-[#191F28]">
                                    {evt.title}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1 pt-0.5">
                                  {stageInfo?.isInProgress && (
                                    <span
                                      className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                        stageInfo.stage === 'LIVE'
                                          ? 'bg-[#E6F9F1] text-[#007A52]'
                                          : stageInfo.stage === 'PREP'
                                          ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                          : 'bg-[#F2F4F6] text-[#4E5968]'
                                      }`}
                                    >
                                      {stageInfo.shortLabel}
                                    </span>
                                  )}
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 shrink-0 text-[#B0B8C1] transition-transform ${
                                      expanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </div>
                              </div>

                              {/* 2단: 전체 기간 + 진척률 */}
                              <div className="mt-0.5 flex items-center justify-between gap-2 pl-3.5 text-[11px] font-semibold text-[#6B7684] tabular-nums">
                                <span className="whitespace-nowrap">
                                  {formatCompactSpan(span.prepStart, span.postEnd)}
                                </span>
                                <span className="whitespace-nowrap text-[#8B95A1]">
                                  {progress.percent}%
                                </span>
                              </div>

                              {/* 3단: 가로 100% 3개월 대조 트랙 */}
                              <div className="relative mt-1.5 h-4 w-full overflow-hidden rounded-md bg-[#F7F8FA]">
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 bottom-0 left-1/3 border-l border-[#E5E8EB]"
                                />
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0 bottom-0 left-2/3 border-l border-[#E5E8EB]"
                                />
                                {sec.qTodayPct !== null && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute top-0 bottom-0 z-20 border-l-[1.5px] border-[#F04452]"
                                    style={{ left: `${sec.qTodayPct}%` }}
                                  />
                                )}

                                {/* 연한 준비~정산 전체 막대 */}
                                {outerGeo.visible && (
                                  <div
                                    className="absolute top-0.5 bottom-0.5 rounded-sm border"
                                    style={{
                                      left: `${outerGeo.leftPct}%`,
                                      width: `${outerGeo.widthPct}%`,
                                      backgroundColor: pal.softBg,
                                      borderColor: pal.border,
                                    }}
                                  />
                                )}

                                {/* 진한 본 행사 핵심 막대 */}
                                {coreGeo.visible && (
                                  <div
                                    className="absolute top-0.5 bottom-0.5 z-10 rounded-sm"
                                    style={{
                                      left: `${coreGeo.leftPct}%`,
                                      width: `${Math.max(2.2, coreGeo.widthPct)}%`,
                                      backgroundColor: pal.bg,
                                    }}
                                  />
                                )}

                                {outerGeo.clippedLeft && (
                                  <span className="absolute top-1/2 left-1 z-20 -translate-y-1/2 text-[9px] font-bold text-[#4E5968]">
                                    ◀
                                  </span>
                                )}
                              </div>
                            </button>

                            {/* 탭 시 펼쳐지는 중첩 상세 & 작업실 바로가기 */}
                            {expanded && (
                              <div className="@container mt-2 space-y-2 rounded-2xl bg-[#FAFBFD] p-2.5 text-[12px]">
                                <div className="grid grid-cols-1 gap-2 text-[11.5px] tabular-nums @min-[300px]:grid-cols-2">
                                  <div className="min-w-0">
                                    <span className="text-[#8B95A1]">
                                      준비 시작 ({span.prepLeadDays}일)
                                    </span>
                                    <p className="font-bold text-[#191F28]">
                                      {formatKoreanShortDate(span.prepStart)}
                                    </p>
                                  </div>
                                  <div className="min-w-0">
                                    <span className="text-[#8B95A1]">
                                      본 행사 · 정산 ({span.postSettleDays}일)
                                    </span>
                                    <p className="font-bold text-[#191F28]">
                                      {formatCompactSpan(span.eventStart, span.postEnd)} (
                                      {span.totalSpanDays}일)
                                    </p>
                                  </div>
                                </div>

                                {canEditEvents && onUpdateEventSpan && (
                                  <div className="border-t border-[#E5E8EB] pt-2">
                                    <EventPrepPostFields
                                      compact
                                      startDate={evt.startDate}
                                      endDate={evt.endDate}
                                      prepLeadDays={span.prepLeadDays}
                                      postSettleDays={span.postSettleDays}
                                      onChangePrepDays={(d) =>
                                        onUpdateEventSpan(evt.id, d, span.postSettleDays)
                                      }
                                      onChangePostDays={(d) =>
                                        onUpdateEventSpan(evt.id, span.prepLeadDays, d)
                                      }
                                    />
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E8EB] pt-2">
                                  <RolePill
                                    label={
                                      OPERATION_MODE_META[getEventOperationMode(evt)]
                                        .shortLabel
                                    }
                                    colorToken={modeColor}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => onSelectEvent(evt.id)}
                                    className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12px] font-bold text-[#3182F6]"
                                  >
                                    <span>행사 작업실 열기</span>
                                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
            )}
          </div>

          {/* ========================================================== */}
          {/* 풀 공정표(>=700px): 고밀도 트랙 + 스크롤 외부 고정 인스펙터 */}
          {/* ========================================================== */}
          <section className="hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white shadow-xs @min-[700px]/main:block">
            {visibleDesktopEvents.length === 0 ? (
              <div className="p-6">
                <EmptyStateCard
                  compact
                  title="조건에 맞는 행사가 없어요"
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setZoomRange('year');
                        setInProgressOnly(false);
                      }}
                      className="whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white"
                    >
                      전체 1년 보기
                    </button>
                  }
                />
              </div>
            ) : (
              <>
                <div className="scrollable-panel overflow-x-auto">
                  <div className="min-w-[760px]">
                    {/* 1) 월 눈금 헤더 */}
                    <div className="grid grid-cols-[204px_1fr] border-b border-[#E5E8EB] bg-[#F9FAFB] @min-[860px]/main:grid-cols-[232px_1fr]">
                      <div className="sticky left-0 z-30 flex items-center justify-between gap-1 border-r border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[11.5px] font-bold text-[#4E5968] tabular-nums">
                        <span className="whitespace-nowrap">
                          행사 ({visibleDesktopEvents.length})
                        </span>
                        <span className="whitespace-nowrap text-[10.5px] font-semibold text-[#8B95A1]">
                          상태 · 진척
                        </span>
                      </div>
                      <div className="relative h-8">
                        {monthTicks.map((tick) => {
                          const isSel = selectedMonthKey === tick.key;
                          const displayLabel =
                            tick.widthPercent >= 12
                              ? tick.label
                              : tick.widthPercent >= 5
                              ? tick.shortLabel
                              : '';
                          return (
                            <button
                              key={tick.key}
                              type="button"
                              onClick={() => {
                                setFocusedEventId(null);
                                setSelectedMonthKey((prev) =>
                                  prev === tick.key ? null : tick.key
                                );
                              }}
                              title={`${tick.label} 마일스톤 아래에서 모아보기`}
                              className={`absolute top-0 bottom-0 flex items-center overflow-hidden border-l border-[#E5E8EB] px-1.5 text-left text-[11px] font-bold whitespace-nowrap tabular-nums transition ${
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

                    {/* 2) 고밀도 행사 공정 행 (38px/행) */}
                    <div className="divide-y divide-[#F2F4F6]">
                      {visibleDesktopEvents.map((evt) => {
                        const span = spanByEventId.get(evt.id);
                        if (!span) return null;
                        const modeColor = getEventModeColorToken(evt);
                        const palette = COLOR_PALETTE[modeColor] || COLOR_PALETTE.blue;
                        const progress = getEventProgress(snapshot, evt.id);
                        const stageInfo = stageByEventId.get(evt.id);

                        const isFocused = focusedEventId === evt.id;

                        const outerGeo = computeClampedBarGeometry(
                          span.prepStart,
                          span.postEnd,
                          ganttBounds.startIso,
                          ganttBounds.totalDays
                        );
                        const coreGeo = computeClampedBarGeometry(
                          span.eventStart,
                          span.eventEnd,
                          ganttBounds.startIso,
                          ganttBounds.totalDays
                        );

                        const evtAllTasks = allTermTasks.filter(
                          (t) => t.eventId === evt.id
                        );

                        // 3영역 기반 안전한 날짜 라벨 배치 (우측 클리핑 & 좌측 sticky 매몰 방지)
                        const spaceRight =
                          100 - (outerGeo.leftPct + outerGeo.widthPct);
                        const spaceLeft = outerGeo.leftPct;
                        const labelPlacement: 'right' | 'left' | 'inside' =
                          spaceRight >= 18
                            ? 'right'
                            : spaceLeft >= 18
                            ? 'left'
                            : 'inside';

                        return (
                          <div
                            key={evt.id}
                            className={`group grid h-[38px] grid-cols-[204px_1fr] items-stretch transition @min-[860px]/main:grid-cols-[232px_1fr] ${
                              isFocused
                                ? 'bg-[#EEF5FF]/80'
                                : 'hover:bg-[#FAFBFD]'
                            }`}
                          >
                            {/* 좌측 1줄 초압축 행사 라벨 */}
                            <div
                              className={`sticky left-0 z-20 flex min-w-0 items-center justify-between gap-1 border-r border-[#E5E8EB] px-2.5 ${
                                isFocused
                                  ? 'bg-[#EEF5FF]'
                                  : 'bg-white group-hover:bg-[#FAFBFD]'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setFocusedEventId((prev) =>
                                    prev === evt.id ? null : evt.id
                                  )
                                }
                                title={`${evt.title} (${formatCompactSpan(
                                  span.prepStart,
                                  span.postEnd
                                )})`}
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: palette.bg }}
                                />
                                <span className="min-w-0 truncate text-[12.5px] font-bold text-[#191F28]">
                                  {evt.title}
                                </span>
                              </button>

                              <div className="flex shrink-0 items-center gap-1 tabular-nums">
                                {stageInfo?.isInProgress && (
                                  <span
                                    className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                                      stageInfo.stage === 'LIVE'
                                        ? 'bg-[#E6F9F1] text-[#007A52]'
                                        : stageInfo.stage === 'PREP'
                                        ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                        : 'bg-[#F2F4F6] text-[#4E5968]'
                                    }`}
                                  >
                                    {stageInfo.shortLabel}
                                  </span>
                                )}
                                <span className="min-w-[2.25rem] whitespace-nowrap text-right text-[10.5px] font-semibold text-[#8B95A1]">
                                  {progress.percent}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onSelectEvent(evt.id)}
                                  title={`${evt.title} 작업실 열기`}
                                  aria-label={`${evt.title} 작업실 열기`}
                                  className="ui-target-btn flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8B95A1] opacity-100 transition hover:bg-[#E8F3FF] hover:text-[#1B64DA] focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                                >
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            {/* 우측 고밀도 2톤 공정 트랙 */}
                            <div className="relative flex items-center overflow-hidden">
                              {monthTicks.map((tick) => (
                                <div
                                  key={tick.key}
                                  className="pointer-events-none absolute top-0 bottom-0 border-l border-[#F2F4F6]"
                                  style={{ left: `${tick.leftPercent}%` }}
                                />
                              ))}
                              {todayLeftPercent !== null && (
                                <div
                                  className="pointer-events-none absolute top-0 bottom-0 z-10 border-l border-dashed border-[#F04452]/55"
                                  style={{ left: `${todayLeftPercent}%` }}
                                />
                              )}

                              {/* 1) 준비 시작 ~ 최종 정산 연한 바 */}
                              {outerGeo.visible && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFocusedEventId((prev) =>
                                      prev === evt.id ? null : evt.id
                                    )
                                  }
                                  title={`${evt.title} | 준비 ${span.prepStart} → 본 행사 ${span.eventStart}~${span.eventEnd} → 종료 ${span.postEnd} (${span.totalSpanDays}일)`}
                                  className="absolute h-[18px] rounded-md border transition hover:brightness-95"
                                  style={{
                                    left: `${outerGeo.leftPct}%`,
                                    width: `${outerGeo.widthPct}%`,
                                    backgroundColor: palette.softBg,
                                    borderColor: isFocused
                                      ? palette.bg
                                      : palette.border,
                                  }}
                                />
                              )}

                              {/* 2) 본 행사 시작 ~ 종료 진한 핵심 바 */}
                              {coreGeo.visible && (
                                <button
                                  type="button"
                                  onClick={() => onSelectEvent(evt.id)}
                                  title={`${evt.title} 본 행사 (${span.eventStart} ~ ${span.eventEnd}) · 클릭 시 작업실 열기`}
                                  className="absolute z-10 h-[18px] rounded-md shadow-2xs transition hover:brightness-110"
                                  style={{
                                    left: `${coreGeo.leftPct}%`,
                                    width: `${Math.max(0.8, coreGeo.widthPct)}%`,
                                    minWidth: '7px',
                                    backgroundColor: palette.bg,
                                  }}
                                />
                              )}

                              {/* 3) 3영역 안전 날짜 표기 (우측 / 좌측 / 내부 오버레이) */}
                              {outerGeo.visible && (
                                <span
                                  className={`pointer-events-none absolute z-10 truncate whitespace-nowrap text-[10px] font-semibold tabular-nums ${
                                    labelPlacement === 'inside'
                                      ? 'rounded bg-white/90 px-1 py-0.5 text-[#333D4B] shadow-2xs'
                                      : 'text-[#6B7684]'
                                  }`}
                                  style={
                                    labelPlacement === 'right'
                                      ? {
                                          left: `${outerGeo.leftPct + outerGeo.widthPct + 0.8}%`,
                                          maxWidth: `${Math.max(8, spaceRight - 1.2)}%`,
                                        }
                                      : labelPlacement === 'left'
                                      ? {
                                          right: `${100 - outerGeo.leftPct + 0.8}%`,
                                          maxWidth: `${Math.max(8, spaceLeft - 1.2)}%`,
                                        }
                                      : {
                                          left: `${Math.max(1, outerGeo.leftPct + 0.8)}%`,
                                          maxWidth: `${Math.max(12, outerGeo.widthPct - 1.6)}%`,
                                        }
                                  }
                                >
                                  {formatCompactSpan(span.prepStart, span.postEnd)}
                                </span>
                              )}

                              {/* 4) 단일 중앙선 마일스톤 마이크로 점 (역할 필터 시 강조) */}
                              {evtAllTasks.map((task) => {
                                const offset = diffCalendarDays(
                                  ganttBounds.startIso,
                                  task.dueDate
                                );
                                if (offset < 0 || offset > ganttBounds.totalDays) {
                                  return null;
                                }
                                const pct = (offset / ganttBounds.totalDays) * 100;
                                const matched = taskMatchesFilter(task);
                                if (filterKind !== 'all' && !matched) return null;
                                const owner = getTaskOwnerLabel(snapshot, task);
                                const ownerPal =
                                  COLOR_PALETTE[
                                    owner.colorToken as keyof typeof COLOR_PALETTE
                                  ] || COLOR_PALETTE.slate;

                                return (
                                  <button
                                    key={task.id}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenTask(task.id);
                                    }}
                                    title={`[${owner.label}] ${task.title} (${task.dueDate})`}
                                    aria-label={`${evt.title} - ${task.title}`}
                                    className={`absolute z-20 -translate-x-1/2 rounded-full border border-white transition hover:scale-150 ${
                                      filterKind !== 'all'
                                        ? 'h-3 w-3 shadow-xs'
                                        : 'h-2 w-2 opacity-80'
                                    } ${task.status === 'DONE' ? 'opacity-40' : ''}`}
                                    style={{
                                      left: `${pct}%`,
                                      backgroundColor:
                                        filterKind !== 'all'
                                          ? ownerPal.bg
                                          : '#191F28',
                                    }}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 선택된 행사 기간 상세 · 빠른 조절 인스펙터 바 (스크롤 컨테이너 외부에 고정 배치) */}
                {focusedEvent && (
                  <div className="space-y-2 border-t border-[#DBEAFE] bg-[#F5F9FF] px-4 py-3 text-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-ko-wrap font-extrabold text-[#191F28]">
                          {focusedEvent.title}
                        </span>
                        {(() => {
                          const st = stageByEventId.get(focusedEvent.id);
                          return st?.isInProgress ? (
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52]">
                              {st.shortLabel}
                            </span>
                          ) : null;
                        })()}
                        {(() => {
                          const sp = spanByEventId.get(focusedEvent.id);
                          return sp ? (
                            <span className="text-ko-wrap font-semibold text-[#4E5968] tabular-nums">
                              준비 {formatCompactMd(sp.prepStart)}({sp.prepLeadDays}일) → 본 행사{' '}
                              {formatCompactSpan(sp.eventStart, sp.eventEnd)} → 정산{' '}
                              {formatCompactMd(sp.postEnd)}({sp.postSettleDays}일)
                            </span>
                          ) : null;
                        })()}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectEvent(focusedEvent.id)}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[11.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                        >
                          <span>작업실 열기</span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setFocusedEventId(null)}
                          aria-label="선택 해제"
                          className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#6B7684] hover:bg-white hover:text-[#191F28]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {canEditEvents &&
                      onUpdateEventSpan &&
                      (() => {
                        const sp = spanByEventId.get(focusedEvent.id);
                        if (!sp) return null;
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DBEAFE]/70 pt-2">
                            <span className="whitespace-nowrap text-[11px] font-bold text-[#1B64DA]">
                              준비·정산 기간 조절
                            </span>
                            <EventPrepPostFields
                              compact
                              startDate={focusedEvent.startDate}
                              endDate={focusedEvent.endDate}
                              prepLeadDays={sp.prepLeadDays}
                              postSettleDays={sp.postSettleDays}
                              onChangePrepDays={(d) =>
                                onUpdateEventSpan(
                                  focusedEvent.id,
                                  d,
                                  sp.postSettleDays
                                )
                              }
                              onChangePostDays={(d) =>
                                onUpdateEventSpan(
                                  focusedEvent.id,
                                  sp.prepLeadDays,
                                  d
                                )
                              }
                            />
                          </div>
                        );
                      })()}
                  </div>
                )}
              </>
            )}
          </section>

          {/* 하단 마일스톤 패널 (@container/milestones 반응형 2열) */}
          <section className="@container/milestones space-y-3 bg-white px-4 py-4 @min-[700px]/main:space-y-3.5 @min-[700px]/main:rounded-3xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:p-5 @min-[700px]/main:shadow-xs">
            <SectionHeader
              title={
                focusedEvent
                  ? `${focusedEvent.title} 마일스톤`
                  : selectedMonthKey
                  ? `${selectedMonthKey} 공정 마일스톤`
                  : '향후 35일 주요 마일스톤'
              }
              badge={
                <span className="shrink-0 whitespace-nowrap text-[12.5px] font-semibold text-[#8B95A1] tabular-nums">
                  {panelTasks.length}건
                </span>
              }
              action={
                focusedEvent || selectedMonthKey ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedEventId(null);
                      setSelectedMonthKey(null);
                    }}
                    className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] hover:bg-[#E5E8EB]"
                  >
                    전체 구간 보기
                  </button>
                ) : null
              }
            />

            {panelTasks.length === 0 ? (
              <EmptyStateCard
                compact
                title="해당 구간의 마일스톤이 없어요"
                action={
                  focusedEvent || selectedMonthKey ? (
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedEventId(null);
                        setSelectedMonthKey(null);
                      }}
                      className="whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12px] font-semibold text-white"
                    >
                      전체 구간 보기
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="divide-y divide-[#F2F4F6] @min-[580px]/milestones:grid @min-[580px]/milestones:grid-cols-2 @min-[580px]/milestones:gap-2.5 @min-[580px]/milestones:divide-y-0">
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
                      className="flex w-full min-w-0 items-center justify-between gap-3 py-2.5 text-left transition first:pt-1 last:pb-0 @min-[580px]/milestones:rounded-2xl @min-[580px]/milestones:border @min-[580px]/milestones:border-[#E5E8EB] @min-[580px]/milestones:bg-white @min-[580px]/milestones:px-3.5 @min-[580px]/milestones:py-2.5 @min-[580px]/milestones:first:pt-2.5 @min-[580px]/milestones:last:pb-2.5 @min-[580px]/milestones:hover:border-[#B0B8C1] @min-[580px]/milestones:hover:bg-[#F9FAFB]/60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-ko-wrap line-clamp-2 text-[13.5px] font-semibold leading-snug text-[#191F28]">
                          {task.title}
                        </p>
                        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px]">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: evtPal.bg }}
                          />
                          <span className="min-w-0 truncate font-medium text-[#6B7684]">
                            {evt?.title}
                          </span>
                          <span className="shrink-0 text-[#D1D6DB]" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className="max-w-[9rem] shrink-0 truncate font-semibold"
                            style={{ color: ownerPal.text }}
                          >
                            {owner.label}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="whitespace-nowrap text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                          {formatCompactMd(task.dueDate)}
                        </span>
                        <HandoffStatusBadge status={task.handoffStatus} compact />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* 월간 캘린더 뷰 (@container/cal 기반 셀 표시 모드 자동 전환) */
        <div className="grid grid-cols-1 gap-2 @min-[700px]/main:gap-4 @min-[880px]/main:grid-cols-[minmax(0,1fr)_20rem]">
          <section className="@container/cal min-w-0 bg-white px-4 py-4 @min-[700px]/main:rounded-3xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:p-5 @min-[700px]/main:shadow-xs">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <h3 className="whitespace-nowrap text-[16px] font-bold text-[#191F28] tabular-nums @min-[580px]/cal:text-[17px]">
                {calYm.year}년 {calYm.month}월
              </h3>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalYm(shiftYearMonth(calYm.year, calYm.month, -1))}
                  aria-label="이전 달"
                  className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B] transition hover:bg-[#E5E8EB]"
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
                  className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B] transition hover:bg-[#E5E8EB]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold @min-[580px]/cal:gap-1.5">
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

            <div className="grid grid-cols-7 gap-1 @min-[580px]/cal:gap-1.5">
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
                    className={`flex min-h-[58px] min-w-0 flex-col items-center rounded-xl border p-1 text-left transition @min-[580px]/cal:min-h-[84px] @min-[580px]/cal:items-start @min-[580px]/cal:rounded-2xl @min-[580px]/cal:p-1.5 ${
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

                    {/* 캘린더 폭 <580px: 컬러 막대 + 도트 표시 (1글자 잘림 근절) */}
                    <div className="mt-1 flex w-full flex-col gap-0.5 px-0.5 @min-[580px]/cal:hidden">
                      {dayEvents.slice(0, 2).map((evt) => {
                        const p =
                          COLOR_PALETTE[getEventModeColorToken(evt)] ||
                          COLOR_PALETTE.blue;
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
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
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

                    {/* 캘린더 폭 >=580px (셀 폭 >=74px): 이벤트 텍스트 알약 */}
                    <div className="mt-1 hidden w-full min-w-0 flex-col gap-0.5 @min-[580px]/cal:flex">
                      {dayEvents.slice(0, 2).map((evt) => {
                        const p =
                          COLOR_PALETTE[getEventModeColorToken(evt)] ||
                          COLOR_PALETTE.blue;
                        return (
                          <span
                            key={evt.id}
                            title={evt.title}
                            className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold"
                            style={{
                              backgroundColor: p.softBg,
                              color: p.text,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: p.bg }}
                            />
                            <span className="min-w-0 truncate">{evt.title}</span>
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
                                className="h-2 w-2 shrink-0 rounded-full"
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

          <aside className="min-w-0 bg-white px-4 py-4 @min-[700px]/main:rounded-3xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:p-5 @min-[700px]/main:shadow-xs">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="min-w-0 truncate text-[15px] font-bold text-[#191F28] @min-[700px]/main:text-[16px]">
                {formatKoreanShortDate(selectedDateIso)} 일정
              </h3>
              <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-[#8B95A1] tabular-nums">
                행사 {selectedDayEvents.length} · 마감 {selectedDayTasks.length}
              </span>
            </div>

            <div className="mt-3 divide-y divide-[#F2F4F6] @min-[700px]/main:mt-3.5 @min-[700px]/main:space-y-2.5 @min-[700px]/main:divide-y-0">
              {selectedDayEvents.map((evt) => {
                const evtPal =
                  COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                return (
                  <button
                    key={evt.id}
                    type="button"
                    onClick={() => onSelectEvent(evt.id)}
                    className="block w-full py-3 text-left transition first:pt-1 last:pb-0 @min-[700px]/main:rounded-2xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:bg-[#F9FAFB]/70 @min-[700px]/main:p-3.5 @min-[700px]/main:first:pt-3.5 @min-[700px]/main:last:pb-3.5 @min-[700px]/main:hover:border-[#B0B8C1] @min-[700px]/main:hover:bg-white"
                  >
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: evtPal.bg }}
                      />
                      <span className="whitespace-nowrap">
                        행사 당일 · {formatDDayLabel(evt.startDate, today)}
                      </span>
                    </div>
                    <p className="text-ko-wrap mt-1 text-[14.5px] font-bold text-[#191F28]">
                      {evt.title}
                    </p>
                    {evt.location && (
                      <p className="text-ko-wrap mt-0.5 text-[12px] text-[#6B7684]">
                        {evt.location}
                      </p>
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
                    className="block w-full py-3 text-left transition first:pt-1 last:pb-0 @min-[700px]/main:rounded-2xl @min-[700px]/main:border @min-[700px]/main:border-[#E5E8EB] @min-[700px]/main:bg-white @min-[700px]/main:p-3.5 @min-[700px]/main:first:pt-3.5 @min-[700px]/main:last:pb-3.5 @min-[700px]/main:hover:border-[#B0B8C1] @min-[700px]/main:hover:bg-[#F9FAFB]/50"
                  >
                    <p className="text-ko-wrap text-[14.5px] font-semibold text-[#191F28]">
                      {task.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-medium text-[#6B7684]">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: evtPal.bg }}
                        />
                        <span className="min-w-0 truncate">{evt?.title}</span>
                        <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                          ·
                        </span>
                        <span className="max-w-[8rem] shrink-0 truncate whitespace-nowrap text-[#4E5968]">
                          {owner.label}
                        </span>
                      </div>
                      <HandoffStatusBadge status={task.handoffStatus} compact />
                    </div>
                  </button>
                );
              })}

              {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 && (
                <EmptyStateCard compact title="등록된 일정이 없어요" />
              )}
            </div>
          </aside>
        </div>
      )}

      {/* 모바일 전용 역할·리더 필터 바텀시트 */}
      <TdsModal
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="공정표 필터"
        contextMeta={
          activeRoleLabel ? (
            <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA]">
              {activeRoleLabel}
            </span>
          ) : undefined
        }
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => {
                  setFilterKind('all');
                  setSelectedStandingRoleId('');
                  setSelectedMemberId('');
                }}
                className="min-h-[44px] whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-[13.5px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
              >
                초기화
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setFilterSheetOpen(false)}
                className="min-h-[44px] whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-3 text-[14px] font-bold text-white tabular-nums transition hover:bg-[#333D4B]"
              >
                적용하기 ({filteredTasks.length}건)
              </button>
            }
          />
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
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#333D4B]'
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
                    className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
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
