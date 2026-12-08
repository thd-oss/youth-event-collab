import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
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
import { ContentZone, SubGroupHeader } from './UiPrimitives';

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
        className="group flex w-full min-w-0 items-center justify-between gap-2.5 rounded-xl bg-white/85 px-3 py-2 text-left ring-1 ring-[#E7ECF2] transition hover:bg-white hover:ring-[#3182F6]"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#191F28] group-hover:text-[#1B64DA]">
            {evt.title}
          </p>
          <div className="type-meta mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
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

        <div className="flex shrink-0 items-center gap-1.5">
          {kind === 'briefing' ? (
            <span
              className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: palette.softBg, color: palette.text }}
            >
              {formatDDayLabel(evt.startDate, today)}
            </span>
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00875A]" />
          )}
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] group-hover:text-[#3182F6]" />
        </div>
      </button>
    );
  };

  return (
    <ContentZone variant="reference" padding="compact" className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="type-zone-kicker mb-0.5">참고 · 월례 안건 브리핑</p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, -1))}
              aria-label="이전 달 월례회"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] transition hover:bg-[#F2F4F6]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h3 className="type-zone-title-ref px-1 tabular-nums">
              {cursor.year}년 {cursor.month}월 월례회 브리핑
            </h3>
            <button
              type="button"
              onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, 1))}
              aria-label="다음 달 월례회"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] transition hover:bg-[#F2F4F6]"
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
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] ring-1 ring-[#BFDBFE] transition hover:bg-[#EEF5FF]"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
              <span>이 월로 초안 작성</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileExpanded((prev) => !prev)}
            aria-expanded={mobileExpanded}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] ring-1 ring-[#E2E7EE] md:hidden"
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

      {/* 중첩 카드 제거: 좌측 3px 시맨틱 레일(에메랄드 피드백 / 블루 브리핑)로 2열 분리 */}
      <div
        className={`grid grid-cols-1 gap-4 @min-[600px]:grid-cols-2 ${
          mobileExpanded ? '' : 'hidden md:grid'
        }`}
      >
        <div className="zone-rail-emerald space-y-2 pl-3">
          <SubGroupHeader
            label={`${prevYm.month}월 행사 피드백`}
            count={`${prevMonthEvents.length}건`}
            tone="emerald"
          />
          {prevMonthEvents.length === 0 ? (
            <p className="py-2.5 text-[12px] font-medium text-[#8B95A1]">
              {prevYm.month}월 진행 행사가 없어요
            </p>
          ) : (
            <div className="space-y-1.5">
              {prevMonthEvents.map((e) => renderEventRow(e, 'feedback'))}
            </div>
          )}
        </div>

        <div className="zone-rail-blue space-y-2 pl-3">
          <SubGroupHeader
            label={`${cursor.month}~${nextYm.month}월 예정 브리핑`}
            count={`${upcomingTwoMonthsEvents.length}건`}
            tone="blue"
          />
          {upcomingTwoMonthsEvents.length === 0 ? (
            <p className="py-2.5 text-[12px] font-medium text-[#6B7684]">
              향후 2달 내 예정 행사가 없어요
            </p>
          ) : (
            <div className="space-y-1.5">
              {upcomingTwoMonthsEvents.map((e) => renderEventRow(e, 'briefing'))}
            </div>
          )}
        </div>
      </div>
    </ContentZone>
  );
};
