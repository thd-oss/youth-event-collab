import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FilePlus2,
  Users,
} from 'lucide-react';
import { AppSnapshot, COLOR_PALETTE, EventItem, FiscalTerm } from '../types/domain';
import { getEventModeColorToken } from '../utils/planTagEngine';
import { getEventProgress } from '../utils/scheduleEngine';
import {
  formatDDayLabel,
  formatKoreanShortDate,
  getYearMonthOf,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { MeetingDraftPrefill } from './MeetingNotesPanel';
import {
  buildDefaultMonthlyEventOpinions,
  partitionMonthlyMeetingEvents,
} from './MeetingEventOpinionsEditor';

interface MonthlyMeetingBriefingCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canEditMonthly: boolean;
  onSelectEvent: (eventId: string) => void;
  onDraftMonthlyNote: (draft: Omit<MeetingDraftPrefill, 'nonce'>) => void;
}

function shiftYearMonth(year: number, month: number, delta: number): {
  year: number;
  month: number;
} {
  const total = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(total / 12),
    month: (((total % 12) + 12) % 12) + 1,
  };
}

/**
 * 매월 첫째 주 월례회 전용 자동 브리핑 보드.
 * - 직전 달 수행 행사(피드백 대상) + 다가오는 2달 치 행사(브리핑·의견 수렴 대상)를 자동 집계.
 * - 모바일에서는 기본 접힘 요약 바로 유지해 회의록 작성·목록이 첫 화면에 바로 보이도록 한다.
 */
export const MonthlyMeetingBriefingCard: React.FC<
  MonthlyMeetingBriefingCardProps
> = ({
  snapshot,
  activeTerm,
  canEditMonthly,
  onSelectEvent,
  onDraftMonthlyNote,
}) => {
  const today = todayPlainDateIso();
  const todayYm = getYearMonthOf(today);
  const termYear = Number(activeTerm.startDate?.slice(0, 4)) || todayYm.year;

  const [cursor, setCursor] = useState<{ year: number; month: number }>(() => ({
    year: todayYm.year === termYear ? todayYm.year : termYear,
    month: todayYm.year === termYear ? todayYm.month : 11,
  }));
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const {
    prevYm,
    nextYm,
    feedbackEvents: prevMonthEvents,
    briefingEvents: upcomingTwoMonthsEvents,
  } = useMemo(
    () =>
      partitionMonthlyMeetingEvents(
        snapshot.events,
        activeTerm.id,
        cursor.year,
        cursor.month
      ),
    [snapshot.events, activeTerm.id, cursor.year, cursor.month]
  );

  const tfCountByEventId = useMemo(() => {
    const map = new Map<string, number>();
    snapshot.tfAssignments.forEach((a) => {
      map.set(a.eventId, (map.get(a.eventId) || 0) + 1);
    });
    return map;
  }, [snapshot.tfAssignments]);

  const handleCreateDraft = () => {
    const baseYm = `${cursor.year}-${String(cursor.month).padStart(2, '0')}`;
    const eventOpinions = buildDefaultMonthlyEventOpinions(
      snapshot,
      activeTerm,
      baseYm
    );
    const feedbackAgendas = prevMonthEvents.map(
      (e) => `[${prevYm.month}월 피드백] ${e.title}`
    );
    const briefingAgendas = upcomingTwoMonthsEvents.map(
      (e) => `[${Number(e.startDate.slice(5, 7))}월 브리핑] ${e.title}`
    );

    onDraftMonthlyNote({
      title: `${cursor.year}년 ${cursor.month}월 정기 월례회 회의록`,
      meetingDate: today,
      summary: `${prevYm.month}월 행사 ${prevMonthEvents.length}건 피드백 및 ${cursor.month}~${nextYm.month}월 행사 ${upcomingTwoMonthsEvents.length}건 브리핑`,
      agendaItems: [...feedbackAgendas, ...briefingAgendas],
      eventOpinions,
      etcNotes: '',
      body: '',
    });
  };

  const renderEventRow = (evt: EventItem, kind: 'feedback' | 'briefing') => {
    const prog = getEventProgress(snapshot, evt.id);
    const tfCnt = tfCountByEventId.get(evt.id) || 0;
    const palette =
      COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;

    return (
      <button
        key={evt.id}
        type="button"
        onClick={() => onSelectEvent(evt.id)}
        className="group flex w-full min-w-0 items-center justify-between gap-2.5 rounded-xl border border-[#ECEFF2] bg-white px-3 py-2 text-left transition hover:border-[#3182F6] hover:bg-[#FAFBFD]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: palette.dot }}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-bold text-[#191F28] group-hover:text-[#1B64DA]">
              {evt.title}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#6B7684] tabular-nums">
              <span>{formatKoreanShortDate(evt.startDate)}</span>
              {kind === 'briefing' && (
                <span className="inline-flex items-center gap-0.5">
                  <Users className="h-3 w-3 shrink-0" />
                  TF {tfCnt}명
                </span>
              )}
              <span className="font-semibold text-[#333D4B]">
                진척 {prog.percent}%
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {kind === 'briefing' ? (
            <span
              className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: palette.softBg, color: palette.text }}
            >
              {formatDDayLabel(evt.startDate, today)}
            </span>
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00A870]" />
          )}
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] group-hover:text-[#3182F6]" />
        </div>
      </button>
    );
  };

  return (
    <section className="@container space-y-3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]"
          >
            <CalendarRange className="h-4 w-4" />
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, -1))}
              aria-label="이전 달 월례회"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h3 className="px-1 text-[14.5px] font-extrabold tracking-tight text-[#191F28] tabular-nums md:text-[15px]">
              {cursor.year}년 {cursor.month}월 월례회 브리핑
            </h3>
            <button
              type="button"
              onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, 1))}
              aria-label="다음 달 월례회"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canEditMonthly && (
            <button
              type="button"
              onClick={handleCreateDraft}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
              <span>이 월로 초안 작성</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileExpanded((prev) => !prev)}
            aria-expanded={mobileExpanded}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] md:hidden"
          >
            <span>
              피드백 {prevMonthEvents.length} · 예정 {upcomingTwoMonthsEvents.length}
            </span>
            {mobileExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      <div
        className={`grid grid-cols-1 gap-3 @min-[600px]:grid-cols-2 ${
          mobileExpanded ? '' : 'hidden md:grid'
        }`}
      >
        {/* 직전 달 완료 행사 (피드백 대상) */}
        <div className="space-y-2 rounded-2xl bg-[#FAFBFD] p-3 ring-1 ring-[#ECEFF2]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-bold text-[#191F28] tabular-nums">
              {prevYm.month}월 행사 피드백
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums ring-1 ring-[#E5E8EB]">
              {prevMonthEvents.length}건
            </span>
          </div>
          {prevMonthEvents.length === 0 ? (
            <p className="py-3 text-center text-[12px] font-medium text-[#8B95A1]">
              {prevYm.month}월 진행 행사가 없어요
            </p>
          ) : (
            <div className="space-y-1.5">
              {prevMonthEvents.map((e) => renderEventRow(e, 'feedback'))}
            </div>
          )}
        </div>

        {/* 향후 2달 치 예정 행사 (브리핑 · 의견 수렴 대상) */}
        <div className="space-y-2 rounded-2xl bg-[#F5F9FF] p-3 ring-1 ring-[#DBEAFE]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-bold text-[#1B64DA] tabular-nums">
              {cursor.month}~{nextYm.month}월 예정 브리핑
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums ring-1 ring-[#BFDBFE]">
              {upcomingTwoMonthsEvents.length}건
            </span>
          </div>
          {upcomingTwoMonthsEvents.length === 0 ? (
            <p className="py-3 text-center text-[12px] font-medium text-[#6B7684]">
              향후 2달 내 예정 행사가 없어요
            </p>
          ) : (
            <div className="space-y-1.5">
              {upcomingTwoMonthsEvents.map((e) => renderEventRow(e, 'briefing'))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
