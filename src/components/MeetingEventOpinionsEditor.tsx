import React, { useId, useMemo, useState } from 'react';
import { CalendarDays, MessageSquareText, Plus, X } from 'lucide-react';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  MeetingEtcAgendaItem,
  MeetingEventOpinion,
  MeetingEventOpinionKind,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import {
  compareIsoDates,
  formatKoreanDateRange,
  getYearMonthOf,
  isValidIsoDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  appendCarriedOverText,
  formatCarriedOverEtcSnippet,
  formatCarriedOverOpinionSnippet,
  getPreviousMonthlyEtcAgendas,
  getPreviousMonthlyEventOpinions,
  PreviousMonthlyEtcAgendaRecord,
  PreviousMonthlyEventOpinionRecord,
  resolveMeetingEventOpinionDateLabel,
} from '../utils/meetingMergeUtils';
import {
  EventOpinionHistoryStrip,
  PriorEtcAgendasTray,
} from './MonthlyMeetingContinuityBar';

export const OPINION_KIND_META: Record<
  MeetingEventOpinionKind,
  { label: string; bg: string; text: string }
> = {
  FEEDBACK: { label: '피드백', bg: '#E6F9F1', text: '#007A52' },
  BRIEFING: { label: '브리핑', bg: '#F7EAEB', text: '#661926' },
  GENERAL: { label: '안건', bg: '#F2F4F6', text: '#4E5968' },
};

function shiftYm(year: number, month: number, delta: number): {
  year: number;
  month: number;
} {
  const total = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(total / 12),
    month: (((total % 12) + 12) % 12) + 1,
  };
}

function overlapsYm(evt: EventItem, year: number, month: number): boolean {
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const startYm = evt.startDate.slice(0, 7);
  const endYm = (evt.endDate || evt.startDate).slice(0, 7);
  return startYm <= ym && endYm >= ym;
}

/**
 * 기준 월(YYYY-MM) 월례회의 직전 달 피드백 대상(완료 행사)과 향후 2달 브리핑 대상(진행·예정 행사)을 중복 없이 분리한다.
 */
export function partitionMonthlyMeetingEvents(
  events: EventItem[],
  termId: string,
  year: number,
  month: number
): {
  prevYm: { year: number; month: number };
  nextYm: { year: number; month: number };
  feedbackEvents: EventItem[];
  briefingEvents: EventItem[];
} {
  const prevYm = shiftYm(year, month, -1);
  const nextYm = shiftYm(year, month, 1);

  const termEvents = events
    .filter((e) => e.termId === termId)
    .sort((a, b) => compareIsoDates(a.startDate, b.startDate));

  const briefingEvents: EventItem[] = [];
  const briefingIds = new Set<string>();
  termEvents.forEach((evt) => {
    if (
      overlapsYm(evt, year, month) ||
      overlapsYm(evt, nextYm.year, nextYm.month)
    ) {
      briefingIds.add(evt.id);
      briefingEvents.push(evt);
    }
  });

  // 월 경계에 걸쳐 현재 달까지 진행 중인 행사는 브리핑으로 1회만 배치
  const feedbackEvents = termEvents.filter(
    (evt) => overlapsYm(evt, prevYm.year, prevYm.month) && !briefingIds.has(evt.id)
  );

  return { prevYm, nextYm, feedbackEvents, briefingEvents };
}

export function formatYearMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function toMonthIndex(ym: { year: number; month: number }): number {
  return ym.year * 12 + (ym.month - 1);
}

/**
 * 회기 기간(startDate ~ endDate) 기준으로 월례회 브리핑·초안의 기본 연·월을 결정한다.
 * - 오늘이 회기 기간 안이면 오늘 연·월
 * - 아직 시작 전인 차기 회기면 회기 시작 월
 * - 이미 종료된 지난 회기면 회기 종료 월
 */
export function resolveDefaultMonthlyMeetingYearMonth(
  activeTerm: Pick<FiscalTerm, 'startDate' | 'endDate'>,
  referenceDateIso: string = todayPlainDateIso()
): { year: number; month: number } {
  const todayYm = getYearMonthOf(referenceDateIso);
  const startYm =
    activeTerm.startDate && isValidIsoDate(activeTerm.startDate)
      ? getYearMonthOf(activeTerm.startDate)
      : null;
  const endYm =
    activeTerm.endDate && isValidIsoDate(activeTerm.endDate)
      ? getYearMonthOf(activeTerm.endDate)
      : null;

  const todayIdx = toMonthIndex(todayYm);

  if (startYm && endYm && toMonthIndex(startYm) <= toMonthIndex(endYm)) {
    if (todayIdx < toMonthIndex(startYm)) return startYm;
    if (todayIdx > toMonthIndex(endYm)) return endYm;
    return todayYm;
  }
  if (startYm && todayIdx < toMonthIndex(startYm)) {
    return startYm;
  }
  if (endYm && todayIdx > toMonthIndex(endYm)) {
    return endYm;
  }
  return todayYm;
}

/**
 * 기준 월(YYYY-MM) 월례회에 맞춰 직전 달(피드백) + 향후 2달(브리핑) 행사별 의견 슬롯을 자동 생성한다.
 */
export function buildDefaultMonthlyEventOpinions(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  baseYearMonth?: string
): MeetingEventOpinion[] {
  const fallbackYm = resolveDefaultMonthlyMeetingYearMonth(activeTerm);
  const parsedYear = baseYearMonth
    ? Number(baseYearMonth.slice(0, 4)) || fallbackYm.year
    : fallbackYm.year;
  const parsedMonth = baseYearMonth
    ? Number(baseYearMonth.slice(5, 7)) || fallbackYm.month
    : fallbackYm.month;

  const { feedbackEvents, briefingEvents } = partitionMonthlyMeetingEvents(
    snapshot.events,
    activeTerm.id,
    parsedYear,
    parsedMonth
  );

  return [
    ...feedbackEvents.map((evt) => ({
      id: createId('eop'),
      eventId: evt.id,
      eventTitle: evt.title,
      eventStartDate: evt.startDate,
      eventEndDate: evt.endDate,
      kind: 'FEEDBACK' as const,
      opinion: '',
    })),
    ...briefingEvents.map((evt) => ({
      id: createId('eop'),
      eventId: evt.id,
      eventTitle: evt.title,
      eventStartDate: evt.startDate,
      eventEndDate: evt.endDate,
      kind: 'BRIEFING' as const,
      opinion: '',
    })),
  ];
}

interface MeetingEventOpinionsEditorProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  opinions: MeetingEventOpinion[];
  etcAgendas: MeetingEtcAgendaItem[];
  currentNoteId?: string;
  currentMonthKey?: string;
  currentMeetingDate?: string;
  onChangeOpinions: (next: MeetingEventOpinion[]) => void;
  onChangeEtcAgendas: (next: MeetingEtcAgendaItem[]) => void;
}

/**
 * 월례회 회의록 작성 모달 내 '행사별 의견 + 기타 안건별 논의사항' 구조화 입력 컴포넌트.
 */
export const MeetingEventOpinionsEditor: React.FC<
  MeetingEventOpinionsEditorProps
> = ({
  snapshot,
  activeTerm,
  opinions,
  etcAgendas,
  currentNoteId,
  currentMonthKey,
  currentMeetingDate,
  onChangeOpinions,
  onChangeEtcAgendas,
}) => {
  const uid = useId().replace(/:/g, '');
  const [addEventId, setAddEventId] = useState('');
  const [addKind, setAddKind] = useState<MeetingEventOpinionKind>('BRIEFING');
  const [newEtcTitle, setNewEtcTitle] = useState('');
  const [expandedOpinionHistoryIds, setExpandedOpinionHistoryIds] = useState<
    Record<string, boolean>
  >({});

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const eventById = useMemo(
    () => new Map(snapshot.events.map((e) => [e.id, e])),
    [snapshot.events]
  );

  const priorOpinionsByItemId = useMemo(() => {
    const map = new Map<string, PreviousMonthlyEventOpinionRecord[]>();
    for (const item of opinions) {
      map.set(
        item.id,
        getPreviousMonthlyEventOpinions({
          meetingNotes: snapshot.meetingNotes,
          termId: activeTerm.id,
          eventId: item.eventId,
          eventTitle: item.eventTitle,
          currentNoteId,
          beforeMonthKey: currentMonthKey,
          beforeMeetingDate: currentMeetingDate,
        })
      );
    }
    return map;
  }, [
    opinions,
    snapshot.meetingNotes,
    activeTerm.id,
    currentNoteId,
    currentMonthKey,
    currentMeetingDate,
  ]);

  const itemsWithPriorIds = useMemo(
    () =>
      opinions
        .filter((item) => (priorOpinionsByItemId.get(item.id)?.length || 0) > 0)
        .map((item) => item.id),
    [opinions, priorOpinionsByItemId]
  );

  const allPriorExpanded =
    itemsWithPriorIds.length > 0 &&
    itemsWithPriorIds.every((id) => Boolean(expandedOpinionHistoryIds[id]));

  const priorEtcAgendas = useMemo(
    () =>
      getPreviousMonthlyEtcAgendas({
        meetingNotes: snapshot.meetingNotes,
        termId: activeTerm.id,
        currentNoteId,
        beforeMonthKey: currentMonthKey,
        beforeMeetingDate: currentMeetingDate,
      }),
    [
      snapshot.meetingNotes,
      activeTerm.id,
      currentNoteId,
      currentMonthKey,
      currentMeetingDate,
    ]
  );

  const handleToggleAllPriorHistory = () => {
    if (allPriorExpanded) {
      setExpandedOpinionHistoryIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    itemsWithPriorIds.forEach((id) => {
      next[id] = true;
    });
    setExpandedOpinionHistoryIds(next);
  };

  const handleImportEventOpinions = (
    opinionId: string,
    records: PreviousMonthlyEventOpinionRecord[]
  ) => {
    const target = opinions.find((o) => o.id === opinionId);
    if (!target || records.length === 0) return;
    let nextText = target.opinion;
    let changed = false;
    for (const rec of records) {
      const snippet = formatCarriedOverOpinionSnippet(rec);
      const res = appendCarriedOverText(nextText, snippet);
      nextText = res.text;
      if (res.added) changed = true;
    }
    if (changed) {
      handleUpdateOpinion(opinionId, nextText);
    }
  };

  const handleImportEtcAgenda = (record: PreviousMonthlyEtcAgendaRecord) => {
    const snippet = formatCarriedOverEtcSnippet(record);
    const normTitle = record.title.trim().toLowerCase();
    const existingIdx = etcAgendas.findIndex(
      (item) => item.title.trim().toLowerCase() === normTitle
    );
    if (existingIdx >= 0) {
      const existing = etcAgendas[existingIdx];
      const res = appendCarriedOverText(existing.content, snippet);
      if (!res.added) return;
      onChangeEtcAgendas(
        etcAgendas.map((item, idx) =>
          idx === existingIdx ? { ...item, content: res.text } : item
        )
      );
      return;
    }
    onChangeEtcAgendas([
      ...etcAgendas,
      {
        id: createId('etca'),
        title: record.title,
        content: snippet,
      },
    ]);
  };

  const handleUpdateOpinion = (id: string, text: string) => {
    onChangeOpinions(
      opinions.map((item) =>
        item.id === id ? { ...item, opinion: text } : item
      )
    );
  };

  const handleChangeKind = (id: string, kind: MeetingEventOpinionKind) => {
    onChangeOpinions(
      opinions.map((item) => (item.id === id ? { ...item, kind } : item))
    );
  };

  const handleRemoveOpinion = (id: string) => {
    onChangeOpinions(opinions.filter((item) => item.id !== id));
  };

  const handleAddEventOpinion = () => {
    if (!addEventId) return;
    const evt = termEvents.find((e) => e.id === addEventId);
    if (!evt) return;
    onChangeOpinions([
      ...opinions,
      {
        id: createId('eop'),
        eventId: evt.id,
        eventTitle: evt.title,
        eventStartDate: evt.startDate,
        eventEndDate: evt.endDate,
        kind: addKind,
        opinion: '',
      },
    ]);
    setAddEventId('');
  };

  const handleAddEtcAgenda = (titleOverride?: string) => {
    const title = (titleOverride ?? newEtcTitle).trim();
    onChangeEtcAgendas([
      ...etcAgendas,
      {
        id: createId('etca'),
        title,
        content: '',
      },
    ]);
    if (titleOverride === undefined) {
      setNewEtcTitle('');
    }
  };

  const handleUpdateEtcAgenda = (
    id: string,
    patch: Partial<Pick<MeetingEtcAgendaItem, 'title' | 'content'>>
  ) => {
    onChangeEtcAgendas(
      etcAgendas.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleRemoveEtcAgenda = (id: string) => {
    onChangeEtcAgendas(etcAgendas.filter((item) => item.id !== id));
  };

  return (
    <div className="space-y-t4">
      {/* 1. 행사별 의견 입력 영역 */}
      <section className="space-y-t3 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
        <div className="flex flex-wrap items-center justify-between gap-t2">
          <div className="flex items-center gap-t2">
            <CalendarDays className="h-4 w-4 shrink-0 text-brand-primary" />
            <span className="text-[13px] font-bold text-ink-primary tabular-nums">
              행사별 의견 ({opinions.length})
            </span>
          </div>
          {itemsWithPriorIds.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllPriorHistory}
              className="inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-ink-secondary ring-1 ring-line transition hover:bg-brand-soft hover:text-brand-primary"
            >
              {allPriorExpanded ? '이전 기록 접기' : '이전 기록 펼치기'}
            </button>
          )}
        </div>

        {opinions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line-strong bg-white px-3 py-3 text-center text-[12px] text-ink-subtle">
            행사 없음
          </p>
        ) : (
          <div className="space-y-t3">
            {opinions.map((item) => {
              const meta = OPINION_KIND_META[item.kind];
              const inputId = `${uid}-op-${item.id}`;
              const dateLabel = resolveMeetingEventOpinionDateLabel(
                item,
                eventById
              );
              return (
                <div
                  key={item.id}
                  className="space-y-t2 rounded-xl bg-white p-t3 shadow-tile"
                >
                  <div className="flex items-center justify-between gap-t2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-t2 gap-y-t1">
                      <select
                        aria-label={`${item.eventTitle} 의견 구분`}
                        value={item.kind}
                        onChange={(e) =>
                          handleChangeKind(
                            item.id,
                            e.target.value as MeetingEventOpinionKind
                          )
                        }
                        style={{
                          backgroundColor: meta.bg,
                          color: meta.text,
                        }}
                        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold outline-none"
                      >
                        <option value="FEEDBACK">피드백</option>
                        <option value="BRIEFING">브리핑</option>
                        <option value="GENERAL">안건</option>
                      </select>
                      <label
                        htmlFor={inputId}
                        className="min-w-0 text-[13.5px] font-bold text-ink-primary"
                      >
                        {item.eventTitle}
                      </label>
                      {dateLabel && (
                        <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-ink-muted tabular-nums">
                          {dateLabel}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveOpinion(item.id)}
                      aria-label={`${item.eventTitle} 항목 삭제`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <EventOpinionHistoryStrip
                    records={priorOpinionsByItemId.get(item.id) || []}
                    currentOpinion={item.opinion}
                    expanded={Boolean(expandedOpinionHistoryIds[item.id])}
                    onToggleExpand={() =>
                      setExpandedOpinionHistoryIds((prev) => ({
                        ...prev,
                        [item.id]: !prev[item.id],
                      }))
                    }
                    onImportRecords={(recs) =>
                      handleImportEventOpinions(item.id, recs)
                    }
                    kindMeta={OPINION_KIND_META}
                  />

                  <textarea
                    id={inputId}
                    rows={2}
                    value={item.opinion}
                    onChange={(e) => handleUpdateOpinion(item.id, e.target.value)}
                    placeholder={
                      item.kind === 'FEEDBACK'
                        ? '잘된 점 · 보완점'
                        : '현황 · 의견 · 요청'
                    }
                    className="w-full rounded-xl border border-surface-recessed bg-surface-subtle px-3 py-2 text-[13px] leading-relaxed text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* 다른 행사 추가 바 */}
        {termEvents.length > 0 && (
          <div className="flex flex-col gap-t2 pt-1 sm:flex-row sm:items-center">
            <select
              aria-label="의견을 추가할 행사 선택"
              value={addEventId}
              onChange={(e) => setAddEventId(e.target.value)}
              className="min-h-[38px] flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
            >
              <option value="">+ 행사 추가</option>
              {termEvents.map((evt) => (
                <option key={evt.id} value={evt.id}>
                  {formatKoreanDateRange(evt.startDate, evt.endDate) ||
                    `${evt.startDate.slice(5, 7)}월`}{' '}
                  · {evt.title}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-t2">
              <select
                aria-label="추가할 행사 구분"
                value={addKind}
                onChange={(e) =>
                  setAddKind(e.target.value as MeetingEventOpinionKind)
                }
                className="min-h-[38px] rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary outline-none focus:border-brand-primary"
              >
                <option value="FEEDBACK">피드백</option>
                <option value="BRIEFING">브리핑</option>
                <option value="GENERAL">안건</option>
              </select>
              <button
                type="button"
                disabled={!addEventId}
                onClick={handleAddEventOpinion}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>추가</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. 기타 안건별 논의사항 구조화 입력 영역 */}
      <section className="space-y-t3 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
        <div className="flex items-center justify-between gap-t2">
          <div className="flex items-center gap-t2">
            <MessageSquareText className="h-4 w-4 shrink-0 text-ink-muted" />
            <span className="text-[13px] font-bold text-ink-primary tabular-nums">
              기타 안건 ({etcAgendas.length})
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleAddEtcAgenda('')}
            className="inline-flex min-h-[30px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-ink-secondary ring-1 ring-line transition hover:bg-brand-soft hover:text-brand-primary"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>안건 추가</span>
          </button>
        </div>

        <PriorEtcAgendasTray
          records={priorEtcAgendas}
          existingAgendas={etcAgendas}
          onImportAgenda={handleImportEtcAgenda}
        />

        {etcAgendas.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line-strong bg-white px-3 py-3 text-center text-[12px] text-ink-subtle">
            등록된 기타 안건 없음
          </p>
        ) : (
          <div className="space-y-t3">
            {etcAgendas.map((agenda, idx) => {
              const titleInputId = `${uid}-etc-title-${agenda.id}`;
              const contentInputId = `${uid}-etc-body-${agenda.id}`;
              return (
                <div
                  key={agenda.id}
                  className="space-y-t2 rounded-xl bg-white p-t3 shadow-tile"
                >
                  <div className="flex items-center gap-t2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-surface-recessed text-[11px] font-bold text-ink-secondary tabular-nums">
                      {idx + 1}
                    </span>
                    <input
                      id={titleInputId}
                      type="text"
                      value={agenda.title}
                      onChange={(e) =>
                        handleUpdateEtcAgenda(agenda.id, {
                          title: e.target.value,
                        })
                      }
                      placeholder="안건 제목"
                      aria-label={`기타 안건 ${idx + 1} 제목`}
                      className="min-w-0 flex-1 rounded-lg border border-transparent bg-surface-subtle px-2.5 py-1.5 text-[13.5px] font-bold text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveEtcAgenda(agenda.id)}
                      aria-label={`기타 안건 ${idx + 1} 삭제`}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <textarea
                    id={contentInputId}
                    rows={2}
                    value={agenda.content}
                    onChange={(e) =>
                      handleUpdateEtcAgenda(agenda.id, {
                        content: e.target.value,
                      })
                    }
                    placeholder="논의 내용 · 결정 사항"
                    aria-label={`기타 안건 ${idx + 1} 논의 내용`}
                    className="w-full rounded-xl border border-surface-recessed bg-surface-subtle px-3 py-2 text-[13px] leading-relaxed text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* 빠른 안건 제목 추가 바 */}
        <div className="flex items-center gap-t2 pt-1">
          <input
            type="text"
            value={newEtcTitle}
            onChange={(e) => setNewEtcTitle(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                newEtcTitle.trim()
              ) {
                e.preventDefault();
                handleAddEtcAgenda();
              }
            }}
            placeholder="새 기타 안건 제목 입력"
            aria-label="새 기타 안건 제목"
            className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
          />
          <button
            type="button"
            disabled={!newEtcTitle.trim()}
            onClick={() => handleAddEtcAgenda()}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>추가</span>
          </button>
        </div>
      </section>
    </div>
  );
};
