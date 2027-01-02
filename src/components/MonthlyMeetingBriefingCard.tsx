import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FilePlus2,
  History,
  Users,
} from 'lucide-react';
import { AppSnapshot, COLOR_PALETTE, EventItem, FiscalTerm } from '../types/domain';
import { getEventColorToken } from '../utils/planTagEngine';
import { getEventProgress } from '../utils/scheduleEngine';
import {
  formatDDayLabel,
  formatKoreanDateRange,
  formatKoreanShortDate,
  getYearMonthOf,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { MeetingDraftPrefill } from './MeetingNotesPanel';
import {
  buildDefaultMonthlyEventOpinions,
  formatYearMonthKey,
  OPINION_KIND_META,
  partitionMonthlyMeetingEvents,
  resolveDefaultMonthlyMeetingYearMonth,
} from './MeetingEventOpinionsEditor';
import {
  getPreviousMonthlyEventOpinions,
  PreviousMonthlyEventOpinionRecord,
} from '../utils/meetingMergeUtils';
import { BriefingPriorOpinionsList } from './MonthlyMeetingContinuityBar';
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
  const defaultYm = useMemo(
    () => resolveDefaultMonthlyMeetingYearMonth(activeTerm, today),
    [activeTerm.startDate, activeTerm.endDate, today]
  );

  const [cursor, setCursor] = useState<{ year: number; month: number }>(
    defaultYm
  );
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [expandedPriorEventIds, setExpandedPriorEventIds] = useState<
    Record<string, boolean>
  >({});

  // 회기가 바뀌면 해당 회기 기간에 맞는 기본 연·월로 브리핑 커서를 자동 재동기화
  useEffect(() => {
    setCursor(defaultYm);
  }, [activeTerm.id, defaultYm.year, defaultYm.month]);

  useEffect(() => {
    setExpandedPriorEventIds({});
  }, [activeTerm.id, cursor.year, cursor.month]);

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

  const baseYm = formatYearMonthKey(cursor.year, cursor.month);

  const priorRecordsByEventId = useMemo(() => {
    const map = new Map<string, PreviousMonthlyEventOpinionRecord[]>();
    const displayedEvents = [...prevMonthEvents, ...upcomingTwoMonthsEvents];
    for (const evt of displayedEvents) {
      map.set(
        evt.id,
        getPreviousMonthlyEventOpinions({
          meetingNotes: snapshot.meetingNotes,
          termId: activeTerm.id,
          eventId: evt.id,
          eventTitle: evt.title,
          beforeMonthKey: baseYm,
        })
      );
    }
    return map;
  }, [
    prevMonthEvents,
    upcomingTwoMonthsEvents,
    snapshot.meetingNotes,
    activeTerm.id,
    baseYm,
  ]);

  const handleCreateDraft = () => {
    const eventOpinions = buildDefaultMonthlyEventOpinions(
      snapshot,
      activeTerm,
      baseYm
    );
    const draftMeetingDate =
      baseYm === today.slice(0, 7) ? today : `${baseYm}-01`;
    const feedbackAgendas = prevMonthEvents.map((e) => {
      const dateSpan = formatKoreanDateRange(e.startDate, e.endDate);
      return `[${prevYm.month}월 피드백] ${e.title}${dateSpan ? ` (${dateSpan})` : ''}`;
    });
    const briefingAgendas = upcomingTwoMonthsEvents.map((e) => {
      const dateSpan = formatKoreanDateRange(e.startDate, e.endDate);
      return `[${Number(e.startDate.slice(5, 7))}월 브리핑] ${e.title}${dateSpan ? ` (${dateSpan})` : ''}`;
    });

    onDraftMonthlyNote({
      title: `${cursor.year}년 ${cursor.month}월 정기 월례회 회의록`,
      monthKey: baseYm,
      meetingDate: draftMeetingDate,
      summary: `${prevYm.month}월 행사 ${prevMonthEvents.length}건 피드백 및 ${cursor.month}~${nextYm.month}월 행사 ${upcomingTwoMonthsEvents.length}건 브리핑`,
      agendaItems: [...feedbackAgendas, ...briefingAgendas],
      eventOpinions,
      etcAgendas: [],
      etcNotes: '',
      body: '',
    });
  };

  const renderEventRow = (evt: EventItem, kind: 'feedback' | 'briefing') => {
    const prog = getEventProgress(snapshot, evt.id);
    const tfCnt = tfCountByEventId.get(evt.id) || 0;
    const palette =
      COLOR_PALETTE[getEventColorToken(evt)] || COLOR_PALETTE.blue;
    const priorRecords = priorRecordsByEventId.get(evt.id) || [];
    const isPriorExpanded = Boolean(expandedPriorEventIds[evt.id]);

    return (
      <div
        key={evt.id}
        className="min-w-0 rounded-2xl bg-white shadow-tile transition hover:shadow-card"
      >
        <div className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => onSelectEvent(evt.id)}
            className="group min-w-0 flex-1 text-left"
          >
            <p className="truncate text-[13px] font-semibold text-ink-primary group-hover:text-brand-primary">
              {evt.title}
            </p>
            <div className="type-meta mt-0.5 flex flex-wrap items-center gap-x-t2 text-[11px]">
              <span>
                {formatKoreanDateRange(evt.startDate, evt.endDate) ||
                  formatKoreanShortDate(evt.startDate)}
              </span>
              {kind === 'briefing' && (
                <span className="inline-flex items-center gap-0.5">
                  <Users className="h-3 w-3 shrink-0" />
                  TF {tfCnt}명
                </span>
              )}
              <span className="font-semibold text-ink-secondary">
                {prog.percent}%
              </span>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-t2">
            {priorRecords.length > 0 && (
              <button
                type="button"
                aria-expanded={isPriorExpanded}
                onClick={() =>
                  setExpandedPriorEventIds((prev) => ({
                    ...prev,
                    [evt.id]: !prev[evt.id],
                  }))
                }
                className="inline-flex min-h-[24px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-bold text-ink-secondary ring-1 ring-line transition hover:bg-brand-soft hover:text-brand-primary"
              >
                <History className="h-3 w-3 shrink-0" />
                <span className="tabular-nums">이전 {priorRecords.length}</span>
                {isPriorExpanded ? (
                  <ChevronUp className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                )}
              </button>
            )}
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
            <button
              type="button"
              onClick={() => onSelectEvent(evt.id)}
              aria-label={`${evt.title} 열기`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-subtle transition hover:bg-surface-subtle hover:text-brand-primary"
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          </div>
        </div>

        {isPriorExpanded && (
          <BriefingPriorOpinionsList
            records={priorRecords}
            kindMeta={OPINION_KIND_META}
          />
        )}
      </div>
    );
  };

  return (
    <ContentZone variant="reference" padding="compact" className="space-y-t4">
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <div className="flex items-center gap-t1">
          <button
            type="button"
            onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, -1))}
            aria-label="이전 달 월례회"
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-ink-secondary ring-1 ring-line transition hover:bg-surface-canvas"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h3 className="type-zone-title-ref px-1.5 tabular-nums">
            {cursor.year !== todayYm.year
              ? `${cursor.year}년 ${cursor.month}월 브리핑`
              : `${cursor.month}월 브리핑`}
          </h3>
          <button
            type="button"
            onClick={() => setCursor((c) => shiftYearMonth(c.year, c.month, 1))}
            aria-label="다음 달 월례회"
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-ink-secondary ring-1 ring-line transition hover:bg-surface-canvas"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-t2">
          {canEditMonthly && (
            <button
              type="button"
              onClick={handleCreateDraft}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-[12px] font-bold text-brand-primary ring-1 ring-[#D6E4FF] transition hover:bg-brand-soft"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
              <span>초안 작성</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileExpanded((prev) => !prev)}
            aria-expanded={mobileExpanded}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary ring-1 ring-line md:hidden"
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

      {/* 세로선 제거: 2컬럼 여백 + 서브그룹 소프트 카운트 칩 + 깨끗한 순백 라운드 행 */}
      <div
        className={`grid grid-cols-1 gap-t4 @min-[600px]:grid-cols-2 ${
          mobileExpanded ? '' : 'hidden md:grid'
        }`}
      >
        <div className="space-y-t2">
          <SubGroupHeader
            label={`${prevYm.month}월 피드백`}
            count={prevMonthEvents.length}
            tone="emerald"
          />
          {prevMonthEvents.length === 0 ? (
            <p className="py-2.5 text-[12px] font-medium text-ink-subtle">없음</p>
          ) : (
            <div className="space-y-t2">
              {prevMonthEvents.map((e) => renderEventRow(e, 'feedback'))}
            </div>
          )}
        </div>

        <div className="space-y-t2">
          <SubGroupHeader
            label={`${cursor.month}~${nextYm.month}월 예정`}
            count={upcomingTwoMonthsEvents.length}
            tone="blue"
          />
          {upcomingTwoMonthsEvents.length === 0 ? (
            <p className="py-2.5 text-[12px] font-medium text-ink-muted">없음</p>
          ) : (
            <div className="space-y-t2">
              {upcomingTwoMonthsEvents.map((e) => renderEventRow(e, 'briefing'))}
            </div>
          )}
        </div>
      </div>
    </ContentZone>
  );
};
