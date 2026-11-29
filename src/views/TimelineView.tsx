import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GanttChart,
  Layers,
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
  computeTimelineOverlaps,
  DetailedEventSpan,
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
import { TdsModal } from '../components/TdsModal';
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
  onUpdateEventSpan,
}) => {
  const today = todayPlainDateIso();
  const initialYm = getYearMonthOf(today);
  const todayQuarter = getQuarterInfo(today);
  const todayQuarterKey = `${todayQuarter.year}-${todayQuarter.quarter}`;

  const [mode, setMode] = useState<ScheduleViewMode>('gantt');
  const [zoomRange, setZoomRange] = useState<DesktopZoomRange>('year');
  const [mobileQuarter, setMobileQuarter] = useState<string>('all');
  const [overlapOnly, setOverlapOnly] = useState(false);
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

  // 중첩(동시 진행) 분석 + 밀도 히트맵
  const overlapAnalysis = useMemo(
    () =>
      computeTimelineOverlaps(detailedSpans, ganttBounds.startIso, ganttBounds.endIso),
    [detailedSpans, ganttBounds.startIso, ganttBounds.endIso]
  );

  // 현재 줌 범위 및 '겹침만 보기' 필터가 적용된 PC 공정표 표시 행사 목록
  const visibleDesktopEvents = useMemo(() => {
    return termEvents.filter((evt) => {
      const span = spanByEventId.get(evt.id);
      if (!span) return false;
      const inWindow =
        compareIsoDates(span.prepStart, ganttBounds.endIso) <= 0 &&
        compareIsoDates(span.postEnd, ganttBounds.startIso) >= 0;
      if (!inWindow) return false;
      if (overlapOnly) {
        const overlaps = overlapAnalysis.overlapsByEventId.get(evt.id) || [];
        if (overlaps.length === 0) return false;
      }
      return true;
    });
  }, [
    termEvents,
    spanByEventId,
    ganttBounds.startIso,
    ganttBounds.endIso,
    overlapOnly,
    overlapAnalysis.overlapsByEventId,
  ]);

  // 모바일 세로형 분기별 공정표 섹션 (가로 스크롤 0px, 각 분기 3개월 100% 폭 대조)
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
        if (overlapOnly) {
          const overlaps = overlapAnalysis.overlapsByEventId.get(evt.id) || [];
          if (overlaps.length === 0) return false;
        }
        return true;
      });

      const qSpans = quarterEvents
        .map((evt) => spanByEventId.get(evt.id))
        .filter((s): s is DetailedEventSpan => Boolean(s));
      const qAnalysis = computeTimelineOverlaps(qSpans, qStartIso, qEndIso);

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
        peakConcurrency: qAnalysis.peakConcurrency,
      };
    });
  }, [
    activeTerm.startDate,
    initialYm.year,
    termEvents,
    overlapOnly,
    overlapAnalysis.overlapsByEventId,
    spanByEventId,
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
  const focusedOverlapIds = useMemo(() => {
    if (!focusedEventId) return new Set<string>();
    return new Set(overlapAnalysis.overlapsByEventId.get(focusedEventId) || []);
  }, [focusedEventId, overlapAnalysis.overlapsByEventId]);

  // 하단 마일스톤 대조 패널: 선택한 행사(및 중첩 행사) > 선택한 월 > 향후 35일
  const panelTasks = useMemo(() => {
    if (focusedEventId) {
      const groupIds = new Set<string>([focusedEventId, ...focusedOverlapIds]);
      return filteredTasks.filter((t) => groupIds.has(t.eventId));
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
  }, [filteredTasks, focusedEventId, focusedOverlapIds, selectedMonthKey, today]);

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
    <div className="space-y-2 md:space-y-3.5">
      {/* ============================================================ */}
      {/* 모바일 상단: 공정표 | 월간 캘린더 2탭 + 필터 바              */}
      {/* ============================================================ */}
      <section className="bg-white md:hidden">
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
            className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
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
            className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
              mode === 'calendar'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            <span>월간 캘린더</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
            {mode === 'gantt' && (
              <button
                type="button"
                onClick={() => setOverlapOnly((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-bold transition ${
                  overlapOnly
                    ? 'bg-[#F59E0B] text-white'
                    : 'bg-[#FEF3C7] text-[#B45309]'
                }`}
              >
                <Layers className="h-3 w-3 shrink-0" />
                <span>겹침만 ({overlapAnalysis.overlappingEventCount})</span>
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
      {/* 데스크톱 상단: 행사 공정표 헤더 + 줌 + 중첩/역할 필터 바     */}
      {/* ============================================================ */}
      <section className="hidden space-y-3 rounded-3xl border border-[#E5E8EB] bg-white p-4 shadow-xs md:block md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[20px] font-bold tracking-tight text-[#191F28] break-keep">
                행사 공정표
              </h2>
              {overlapAnalysis.overlappingEventCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11.5px] font-bold text-[#B45309] tabular-nums">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    중첩 행사 {overlapAnalysis.overlappingEventCount}건 · 최대 동시{' '}
                    {overlapAnalysis.peakConcurrency}건
                  </span>
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
              행사별 준비 시작~종료 기간을 고밀도로 대조해 겹치는 일정을 사전에 조율하세요. (행 클릭 시 중첩 행사 강조)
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
                className="inline-flex rounded-xl bg-[#F2F4F6] p-0.5"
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
                onClick={() => setOverlapOnly((v) => !v)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-bold transition ${
                  overlapOnly
                    ? 'border-[#F59E0B] bg-[#F59E0B] text-white'
                    : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span>겹치는 행사만 ({overlapAnalysis.overlappingEventCount})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-semibold text-[#6B7684]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-5 rounded-sm border border-[#BFDBFE] bg-[#E8F3FF]" />
                <span>준비·정산</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-3 rounded-sm bg-[#3182F6]" />
                <span>TF 주관 행사</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-3 rounded-sm bg-[#7C3AED]" />
                <span>임원 주관 행사</span>
              </span>
            </div>
          </div>
        )}

        {/* 2행: 역할·리더 필터 바 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFilterKind('all');
                setSelectedStandingRoleId('');
                setSelectedMemberId('');
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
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
            className="shrink-0 rounded-full border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1 text-[12px] font-semibold text-[#333D4B] outline-none focus:border-[#3182F6]"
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
            description="연간 계획 또는 행사 작업실 탭에서 새 행사를 만들면 공정표에 자동으로 표시됩니다."
          />
        </div>
      ) : mode === 'gantt' ? (
        <div className="space-y-2 md:space-y-4">
          {/* ========================================================== */}
          {/* 모바일 전용: 가로 스크롤 0px, 세로형 분기별 중첩 공정표     */}
          {/* ========================================================== */}
          <div className="space-y-2 md:hidden">
            {/* 상단 Sticky 분기 점프 바 */}
            <div className="sticky top-[52px] z-20 border-y border-[#F2F4F6] bg-white/95 backdrop-blur-md">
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
                  <span className="text-[12px] font-bold">전체</span>
                  <span
                    className={`text-[10px] tabular-nums ${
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
                      <span className="inline-flex items-center gap-1 text-[12px] font-bold">
                        <span>{sec.shortLabel}</span>
                        {sec.peakConcurrency >= 2 && (
                          <span
                            aria-label="일정 겹침 있음"
                            className={`h-1.5 w-1.5 rounded-full ${
                              sec.peakConcurrency >= 3
                                ? 'bg-[#F04452]'
                                : 'bg-[#F59E0B]'
                            }`}
                          />
                        )}
                      </span>
                      <span
                        className={`text-[10px] tabular-nums ${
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

            {/* 모바일 2톤 막대 안내 1줄 */}
            <div className="flex items-center justify-between bg-white px-4 py-2 text-[11px] font-semibold text-[#6B7684]">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-4 rounded-xs border border-[#BFDBFE] bg-[#E8F3FF]" />
                  <span>준비</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2.5 rounded-xs bg-[#3182F6]" />
                  <span>TF</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2.5 rounded-xs bg-[#7C3AED]" />
                  <span>임원</span>
                </span>
              </div>
              <span className="text-[#8B95A1]">행을 눌러 중첩 상세 보기</span>
            </div>

            {/* 분기별 세로 정렬 3개월 공정표 블록 (100% 화면 폭, 좌우 스크롤 0px) */}
            {visibleMobileQuarters.every((q) => q.events.length === 0) ? (
              <div className="bg-white p-4">
                <EmptyStateCard
                  title="해당 조건에 맞는 공정 일정이 없습니다"
                  description="겹침 필터를 해제하거나 전체 분기를 선택해 보세요."
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setOverlapOnly(false);
                        setMobileQuarter('all');
                      }}
                      className="rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white"
                    >
                      전체 공정표 보기
                    </button>
                  }
                />
              </div>
            ) : (
              visibleMobileQuarters
                .filter((sec) => sec.events.length > 0)
                .map((sec) => (
                  <section key={sec.key} className="bg-white">
                    {/* 분기 타이틀 + 동시 진행 배지 */}
                    <div className="flex items-center justify-between border-b border-[#F2F4F6] bg-[#FAFBFD] px-4 py-2">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-[13px] font-extrabold text-[#191F28]">
                          {sec.title}
                        </h3>
                        <span className="text-[11.5px] font-medium text-[#8B95A1]">
                          {sec.rangeText}
                        </span>
                        {sec.isCurrent && (
                          <span className="rounded-full bg-[#E6F9F1] px-1.5 py-0.5 text-[10px] font-bold text-[#007A52]">
                            진행중
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-bold tabular-nums">
                        {sec.peakConcurrency >= 2 && (
                          <span
                            className={`rounded-full px-2 py-0.5 ${
                              sec.peakConcurrency >= 3
                                ? 'bg-[#FFE4E6] text-[#C81E2B]'
                                : 'bg-[#FEF3C7] text-[#B45309]'
                            }`}
                          >
                            최대 동시 {sec.peakConcurrency}건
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

                    {/* 초압축 세로 대조 행사 리스트 (각 행 2줄, ~52px) */}
                    <div className="divide-y divide-[#F2F4F6]">
                      {sec.events.map((evt) => {
                        const span = spanByEventId.get(evt.id);
                        if (!span) return null;
                        const modeColor = getEventModeColorToken(evt);
                        const pal = COLOR_PALETTE[modeColor];
                        const overlapIds =
                          overlapAnalysis.overlapsByEventId.get(evt.id) || [];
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
                          <div key={evt.id} className="px-4 py-2">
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
                              {/* 1행: 2색 도트 + 행사명 + 준비~종료 날짜 + 겹침 배지 */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                  <span
                                    aria-hidden="true"
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: pal.bg }}
                                  />
                                  <span className="truncate text-[13px] font-bold text-[#191F28]">
                                    {evt.title}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
                                  <span className="font-semibold text-[#6B7684]">
                                    {formatCompactSpan(span.prepStart, span.postEnd)}
                                  </span>
                                  {overlapIds.length > 0 && (
                                    <span className="rounded-md bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]">
                                      겹침 {overlapIds.length}
                                    </span>
                                  )}
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 text-[#B0B8C1] transition-transform ${
                                      expanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </div>
                              </div>

                              {/* 2행: 가로 100% 3개월 대조 트랙 (월 구분선 + 오늘 선 + 2톤 막대) */}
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
                              <div className="mt-2 space-y-2 rounded-2xl bg-[#FAFBFD] p-2.5 text-[12px]">
                                <div className="grid grid-cols-2 gap-2 text-[11.5px] tabular-nums">
                                  <div>
                                    <span className="text-[#8B95A1]">준비 시작 ({span.prepLeadDays}일)</span>
                                    <p className="font-bold text-[#191F28]">
                                      {formatKoreanShortDate(span.prepStart)}
                                    </p>
                                  </div>
                                  <div>
                                    <span className="text-[#8B95A1]">본 행사 · 정산 ({span.postSettleDays}일)</span>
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

                                {overlapIds.length > 0 && (
                                  <div className="space-y-1 border-t border-[#E5E8EB] pt-2">
                                    <p className="text-[11px] font-bold text-[#B45309]">
                                      준비 기간이 겹치는 행사 ({overlapIds.length}건)
                                    </p>
                                    <div className="flex flex-wrap gap-1">
                                      {overlapIds.map((oid) => {
                                        const other = eventMap.get(oid);
                                        if (!other) return null;
                                        return (
                                          <span
                                            key={oid}
                                            className="rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]"
                                          >
                                            {other.title}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                <div className="flex items-center justify-between border-t border-[#E5E8EB] pt-2">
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
                                    className="inline-flex items-center gap-0.5 text-[12px] font-bold text-[#3182F6]"
                                  >
                                    <span>행사 작업실 열기</span>
                                    <ArrowUpRight className="h-3.5 w-3.5" />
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
          {/* 데스크톱 전용: 고밀도 공정표 (38px/행 + 동시진행 히트맵)     */}
          {/* ========================================================== */}
          <section className="hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white shadow-xs md:block">
            {visibleDesktopEvents.length === 0 ? (
              <div className="p-6">
                <EmptyStateCard
                  title="선택한 기간·조건에 해당하는 행사가 없습니다"
                  description="기간 범위를 '전체 1년'으로 바꾸거나 겹침 필터를 해제해 보세요."
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setZoomRange('year');
                        setOverlapOnly(false);
                      }}
                      className="rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white"
                    >
                      전체 1년 공정표 보기
                    </button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <div className="min-w-[820px]">
                  {/* 1) 월 눈금 헤더 */}
                  <div className="grid grid-cols-[224px_1fr] border-b border-[#E5E8EB] bg-[#F9FAFB]">
                    <div className="sticky left-0 z-30 flex items-center justify-between border-r border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[11.5px] font-bold text-[#4E5968]">
                      <span>행사명 ({visibleDesktopEvents.length})</span>
                      <span className="text-[10.5px] font-semibold text-[#8B95A1]">
                        겹침 · 진척
                      </span>
                    </div>
                    <div className="relative h-8">
                      {monthTicks.map((tick) => {
                        const isSel = selectedMonthKey === tick.key;
                        const displayLabel =
                          tick.widthPercent >= 11
                            ? tick.label
                            : tick.widthPercent >= 4.5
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

                  {/* 2) 동시 진행 밀도 히트맵 스트립 (2건 이상 중첩 구간 시각화) */}
                  <div className="grid grid-cols-[224px_1fr] border-b border-[#E5E8EB] bg-[#FAFBFD]">
                    <div className="sticky left-0 z-30 flex items-center gap-1.5 border-r border-[#E5E8EB] bg-[#FAFBFD] px-3.5 py-1 text-[10.5px] font-bold text-[#6B7684]">
                      <Layers className="h-3 w-3 text-[#F59E0B]" />
                      <span>동시 진행 밀도</span>
                    </div>
                    <div className="relative h-6">
                      {monthTicks.map((tick) => (
                        <div
                          key={tick.key}
                          className="pointer-events-none absolute top-0 bottom-0 border-l border-[#F2F4F6]"
                          style={{ left: `${tick.leftPercent}%` }}
                        />
                      ))}
                      {overlapAnalysis.buckets.map((bucket) => {
                        if (bucket.count < 2) return null;
                        const isHigh = bucket.count >= 3;
                        const firstId = bucket.eventIds[0];
                        return (
                          <button
                            key={bucket.startIso}
                            type="button"
                            onClick={() => {
                              if (firstId) {
                                setFocusedEventId((prev) =>
                                  prev === firstId ? null : firstId
                                );
                              }
                            }}
                            title={`${formatCompactSpan(
                              bucket.startIso,
                              bucket.endIso
                            )} 동시 진행 ${bucket.count}건: ${bucket.eventIds
                              .map((id) => eventMap.get(id)?.title || '')
                              .filter(Boolean)
                              .join(', ')}`}
                            className={`absolute top-1 bottom-1 flex items-center justify-center overflow-hidden rounded-xs text-[9.5px] font-extrabold tabular-nums transition hover:brightness-95 ${
                              isHigh
                                ? 'bg-[#FECDD3] text-[#BE123C]'
                                : 'bg-[#FDE68A] text-[#92400E]'
                            }`}
                            style={{
                              left: `${bucket.leftPercent}%`,
                              width: `${Math.max(0.9, bucket.widthPercent)}%`,
                            }}
                          >
                            {bucket.widthPercent >= 1.6 ? bucket.count : ''}
                          </button>
                        );
                      })}
                      {todayLeftPercent !== null && (
                        <div
                          className="pointer-events-none absolute top-0 bottom-0 z-10 border-l border-dashed border-[#F04452]/60"
                          style={{ left: `${todayLeftPercent}%` }}
                        />
                      )}
                    </div>
                  </div>

                  {/* 3) 고밀도 행사 공정 행 (38px/행 — 한 화면에 15~18개 대조 가능) */}
                  <div className="divide-y divide-[#F2F4F6]">
                    {visibleDesktopEvents.map((evt) => {
                      const span = spanByEventId.get(evt.id);
                      if (!span) return null;
                      const modeColor = getEventModeColorToken(evt);
                      const palette = COLOR_PALETTE[modeColor] || COLOR_PALETTE.blue;
                      const progress = getEventProgress(snapshot, evt.id);
                      const overlapIds =
                        overlapAnalysis.overlapsByEventId.get(evt.id) || [];

                      const isFocused = focusedEventId === evt.id;
                      const isOverlappingFocused =
                        Boolean(focusedEventId) && focusedOverlapIds.has(evt.id);
                      const isDimmed =
                        Boolean(focusedEventId) && !isFocused && !isOverlappingFocused;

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
                      const labelOnLeft = outerGeo.leftPct + outerGeo.widthPct > 84;

                      return (
                        <div
                          key={evt.id}
                          className={`group grid h-[38px] grid-cols-[224px_1fr] items-stretch transition ${
                            isFocused
                              ? 'bg-[#EEF5FF]/80'
                              : isOverlappingFocused
                              ? 'bg-[#FFFBEB]/90'
                              : 'hover:bg-[#FAFBFD]'
                          } ${isDimmed ? 'opacity-35' : 'opacity-100'}`}
                        >
                          {/* 좌측 1줄 초압축 행사 라벨 */}
                          <div
                            className={`sticky left-0 z-20 flex min-w-0 items-center justify-between gap-1.5 border-r border-[#E5E8EB] px-3 ${
                              isFocused
                                ? 'bg-[#EEF5FF]'
                                : isOverlappingFocused
                                ? 'bg-[#FFFBEB]'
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
                              )}) · 클릭해 중첩 행사 강조`}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            >
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: palette.bg }}
                              />
                              <span className="truncate text-[12.5px] font-bold text-[#191F28]">
                                {evt.title}
                              </span>
                            </button>

                            <div className="flex shrink-0 items-center gap-1 tabular-nums">
                              {overlapIds.length > 0 && (
                                <span
                                  title={`준비~종료 기간이 ${overlapIds.length}개 행사와 겹칩니다`}
                                  className={`rounded px-1 py-0.5 text-[10px] font-extrabold leading-none ${
                                    overlapIds.length >= 2
                                      ? 'bg-[#FFE4E6] text-[#BE123C]'
                                      : 'bg-[#FEF3C7] text-[#B45309]'
                                  }`}
                                >
                                  겹{overlapIds.length}
                                </span>
                              )}
                              <span className="w-[28px] text-right text-[10.5px] font-semibold text-[#8B95A1]">
                                {progress.percent}%
                              </span>
                              <button
                                type="button"
                                onClick={() => onSelectEvent(evt.id)}
                                title={`${evt.title} 작업실 열기`}
                                aria-label={`${evt.title} 작업실 열기`}
                                className="rounded p-0.5 text-[#B0B8C1] opacity-0 transition group-hover:opacity-100 hover:bg-[#E8F3FF] hover:text-[#1B64DA]"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* 우측 고밀도 2톤 공정 트랙 */}
                          <div className="relative flex items-center">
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

                            {/* 3) 바 옆 시작→종료 간결 날짜 표기 */}
                            {outerGeo.visible && (
                              <span
                                className="pointer-events-none absolute z-10 whitespace-nowrap text-[10px] font-semibold text-[#6B7684] tabular-nums"
                                style={
                                  labelOnLeft
                                    ? {
                                        right: `${Math.max(
                                          0.5,
                                          100 - outerGeo.leftPct + 0.6
                                        )}%`,
                                      }
                                    : {
                                        left: `${Math.min(
                                          98,
                                          outerGeo.leftPct + outerGeo.widthPct + 0.6
                                        )}%`,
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

                  {/* 선택된 행사 중첩 대조 인스펙터 바 (준비·정산 기간 즉시 조절 포함) */}
                  {focusedEvent && (
                    <div className="space-y-2 border-t border-[#DBEAFE] bg-[#F5F9FF] px-4 py-2.5 text-[12px]">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="font-extrabold text-[#191F28]">
                            {focusedEvent.title}
                          </span>
                          {(() => {
                            const sp = spanByEventId.get(focusedEvent.id);
                            return sp ? (
                              <span className="font-semibold text-[#4E5968] tabular-nums">
                                준비 {formatCompactMd(sp.prepStart)}({sp.prepLeadDays}일) → 본 행사{' '}
                                {formatCompactSpan(sp.eventStart, sp.eventEnd)} → 정산{' '}
                                {formatCompactMd(sp.postEnd)}({sp.postSettleDays}일)
                              </span>
                            ) : null;
                          })()}
                          {focusedOverlapIds.size > 0 ? (
                            <span className="inline-flex flex-wrap items-center gap-1 text-[#B45309]">
                              <span className="font-bold">
                                · 겹치는 행사({focusedOverlapIds.size}):
                              </span>
                              {Array.from(focusedOverlapIds).map((oid) => {
                                const other = eventMap.get(oid);
                                if (!other) return null;
                                return (
                                  <button
                                    key={oid}
                                    type="button"
                                    onClick={() => setFocusedEventId(oid)}
                                    className="rounded-md bg-[#FEF3C7] px-1.5 py-0.5 text-[11px] font-bold text-[#92400E] hover:bg-[#FDE68A]"
                                  >
                                    {other.title}
                                  </button>
                                );
                              })}
                            </span>
                          ) : (
                            <span className="font-semibold text-[#007A52]">
                              · 다른 행사와 겹치는 기간 없음
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectEvent(focusedEvent.id)}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#3182F6] px-3 py-1.5 text-[11.5px] font-bold text-white hover:bg-[#1B64DA]"
                          >
                            <span>작업실 열기</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setFocusedEventId(null)}
                            aria-label="선택 해제"
                            className="rounded-lg p-1 text-[#6B7684] hover:bg-white hover:text-[#191F28]"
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
                              <span className="text-[11px] font-bold text-[#1B64DA]">
                                준비·정산 기간 빠른 조절 (공정표에 즉시 반영)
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
                </div>
              </div>
            )}
          </section>

          {/* 하단 병렬 마일스톤 대조 패널 */}
          <section className="space-y-3 bg-white px-4 py-4 md:space-y-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
            <SectionHeader
              title={
                focusedEvent
                  ? `${focusedEvent.title} · 중첩 행사 마일스톤`
                  : selectedMonthKey
                  ? `${selectedMonthKey} 공정 마일스톤`
                  : '향후 35일 주요 마일스톤'
              }
              badge={
                <span className="text-[12.5px] font-semibold text-[#8B95A1] tabular-nums">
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
              <p className="rounded-xl bg-[#F7F8FA] px-4 py-5 text-center text-[13px] text-[#8B95A1]">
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
                      className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition first:pt-1 last:pb-0 sm:rounded-2xl sm:border sm:border-[#E5E8EB] sm:bg-white sm:px-3.5 sm:py-2.5 sm:first:pt-2.5 sm:last:pb-2.5 sm:hover:border-[#B0B8C1] sm:hover:bg-[#F9FAFB]/60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-semibold text-[#191F28] sm:text-[13px]">
                          {task.title}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px]">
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
                        <span className="whitespace-nowrap text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                          {formatCompactMd(task.dueDate)}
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

                    <div className="mt-1 flex w-full flex-col gap-0.5 px-0.5 sm:hidden">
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

                    <div className="mt-1 hidden w-full flex-col gap-0.5 sm:flex">
                      {dayEvents.slice(0, 2).map((evt) => {
                        const p =
                          COLOR_PALETTE[getEventModeColorToken(evt)] ||
                          COLOR_PALETTE.blue;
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
                      <span>행사 당일 · {formatDDayLabel(evt.startDate, today)}</span>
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
        title="공정표 필터"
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
