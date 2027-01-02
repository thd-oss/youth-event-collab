import React, { useState } from 'react';
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  ChevronUp,
  History,
} from 'lucide-react';
import { MeetingEtcAgendaItem, MeetingEventOpinionKind } from '../types/domain';
import {
  formatCarriedOverEtcSnippet,
  formatCarriedOverOpinionSnippet,
  isSnippetAlreadyIncluded,
  PreviousMonthlyEtcAgendaRecord,
  PreviousMonthlyEventOpinionRecord,
} from '../utils/meetingMergeUtils';

type KindMetaMap = Record<
  MeetingEventOpinionKind,
  { label: string; bg: string; text: string }
>;

interface EventOpinionHistoryStripProps {
  records: PreviousMonthlyEventOpinionRecord[];
  currentOpinion: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onImportRecords: (records: PreviousMonthlyEventOpinionRecord[]) => void;
  kindMeta: KindMetaMap;
}

/**
 * 월례회 행사별 의견 카드 내 이전 월례회 기록 조회·1탭 불러오기 스트립.
 */
export const EventOpinionHistoryStrip: React.FC<
  EventOpinionHistoryStripProps
> = ({
  records,
  currentOpinion,
  expanded,
  onToggleExpand,
  onImportRecords,
  kindMeta,
}) => {
  if (records.length === 0) return null;

  const latest = records[records.length - 1];
  const latestMeta = kindMeta[latest.kind] || kindMeta.GENERAL;
  const latestSnippet = formatCarriedOverOpinionSnippet(latest);
  const latestImported = isSnippetAlreadyIncluded(currentOpinion, latestSnippet);
  const allImported = records.every((rec) =>
    isSnippetAlreadyIncluded(currentOpinion, formatCarriedOverOpinionSnippet(rec))
  );

  return (
    <div className="space-y-t2 rounded-lg bg-surface-subtle/90 px-2.5 py-2 ring-1 ring-line">
      <div className="flex items-center gap-t2">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-t1 text-left"
        >
          <History className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
          <span className="shrink-0 whitespace-nowrap text-[11.5px] font-bold text-ink-secondary tabular-nums">
            이전 {records.length}건
          </span>
          <span
            className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-bold leading-none"
            style={{ backgroundColor: latestMeta.bg, color: latestMeta.text }}
          >
            {latest.monthLabel} {latestMeta.label}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-muted">
            {latest.opinion.replace(/\s+/g, ' ')}
          </span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
          )}
        </button>

        {!expanded && (
          <button
            type="button"
            disabled={latestImported}
            onClick={() => onImportRecords([latest])}
            className={`inline-flex min-h-[26px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
              latestImported
                ? 'bg-[#E6F9F1] text-[#007A52] opacity-85'
                : 'bg-white text-brand-primary ring-1 ring-line hover:bg-brand-soft'
            }`}
          >
            {latestImported ? (
              <>
                <Check className="h-3 w-3 shrink-0" />
                <span>불러옴</span>
              </>
            ) : (
              <>
                <ArrowDownToLine className="h-3 w-3 shrink-0" />
                <span>불러오기</span>
              </>
            )}
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-t2 border-t border-line/80 pt-2">
          {records.map((rec) => {
            const meta = kindMeta[rec.kind] || kindMeta.GENERAL;
            const imported = isSnippetAlreadyIncluded(
              currentOpinion,
              formatCarriedOverOpinionSnippet(rec)
            );
            return (
              <div
                key={`${rec.noteId}-${rec.kind}-${rec.opinion.slice(0, 16)}`}
                className="flex items-start justify-between gap-t2 rounded-lg bg-white px-2.5 py-2 ring-1 ring-line/80"
              >
                <div className="min-w-0 flex-1 space-y-t1">
                  <div className="flex flex-wrap items-center gap-t1">
                    <span
                      className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-bold leading-none"
                      style={{ backgroundColor: meta.bg, color: meta.text }}
                    >
                      {rec.monthLabel} {meta.label}
                    </span>
                    <span className="text-[11px] text-ink-subtle tabular-nums">
                      {rec.meetingDate}
                    </span>
                  </div>
                  <p className="text-ko-wrap whitespace-pre-wrap text-[12px] leading-relaxed text-ink-secondary">
                    {rec.opinion}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={imported}
                  onClick={() => onImportRecords([rec])}
                  className={`inline-flex min-h-[26px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                    imported
                      ? 'bg-[#E6F9F1] text-[#007A52] opacity-85'
                      : 'bg-surface-subtle text-brand-primary ring-1 ring-line hover:bg-brand-soft'
                  }`}
                >
                  {imported ? (
                    <>
                      <Check className="h-3 w-3 shrink-0" />
                      <span>불러옴</span>
                    </>
                  ) : (
                    <>
                      <ArrowDownToLine className="h-3 w-3 shrink-0" />
                      <span>불러오기</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}

          {records.length >= 2 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={allImported}
                onClick={() => onImportRecords(records)}
                className={`inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition ${
                  allImported
                    ? 'bg-[#E6F9F1] text-[#007A52] opacity-85'
                    : 'bg-white text-brand-primary ring-1 ring-line hover:bg-brand-soft'
                }`}
              >
                {allImported ? (
                  <>
                    <Check className="h-3 w-3 shrink-0" />
                    <span>전체 불러옴</span>
                  </>
                ) : (
                  <>
                    <ArrowDownToLine className="h-3 w-3 shrink-0" />
                    <span>전체 불러오기</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface PriorEtcAgendasTrayProps {
  records: PreviousMonthlyEtcAgendaRecord[];
  existingAgendas: MeetingEtcAgendaItem[];
  onImportAgenda: (record: PreviousMonthlyEtcAgendaRecord) => void;
}

/**
 * 이전 월례회의 기타 안건들을 접이식으로 보여주고 1탭으로 현재 회의록에 가져오는 트레이.
 */
export const PriorEtcAgendasTray: React.FC<PriorEtcAgendasTrayProps> = ({
  records,
  existingAgendas,
  onImportAgenda,
}) => {
  const [open, setOpen] = useState(false);

  if (records.length === 0) return null;

  const isRecordImported = (rec: PreviousMonthlyEtcAgendaRecord): boolean => {
    const recTitle = rec.title.trim().toLowerCase();
    const snippet = formatCarriedOverEtcSnippet(rec);
    return existingAgendas.some((item) => {
      if (item.title.trim().toLowerCase() !== recTitle) return false;
      if (!snippet) return true;
      return isSnippetAlreadyIncluded(item.content, snippet);
    });
  };

  return (
    <div className="space-y-t2 rounded-xl bg-white px-3 py-2 ring-1 ring-line">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-t2 text-left"
      >
        <span className="inline-flex min-w-0 items-center gap-t1 text-[12px] font-bold text-ink-secondary">
          <History className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
          <span className="truncate tabular-nums">
            이전 월례회 안건 ({records.length})
          </span>
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
        )}
      </button>

      {open && (
        <div className="space-y-t2 border-t border-line pt-2">
          {records.map((rec) => {
            const imported = isRecordImported(rec);
            return (
              <div
                key={`${rec.noteId}-${rec.agendaId}`}
                className="flex items-start justify-between gap-t2 rounded-lg bg-surface-subtle px-2.5 py-2"
              >
                <div className="min-w-0 flex-1 space-y-t1">
                  <div className="flex flex-wrap items-center gap-t1">
                    <span className="shrink-0 whitespace-nowrap rounded bg-white px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-ink-secondary ring-1 ring-line">
                      {rec.monthLabel}
                    </span>
                    <span className="truncate text-[12.5px] font-bold text-ink-primary">
                      {rec.title || '기타 논의'}
                    </span>
                  </div>
                  {rec.content && (
                    <p className="line-clamp-2 text-[11.5px] leading-relaxed text-ink-muted">
                      {rec.content}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={imported}
                  onClick={() => onImportAgenda(rec)}
                  className={`inline-flex min-h-[26px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                    imported
                      ? 'bg-[#E6F9F1] text-[#007A52] opacity-85'
                      : 'bg-white text-brand-primary ring-1 ring-line hover:bg-brand-soft'
                  }`}
                >
                  {imported ? (
                    <>
                      <Check className="h-3 w-3 shrink-0" />
                      <span>불러옴</span>
                    </>
                  ) : (
                    <>
                      <ArrowDownToLine className="h-3 w-3 shrink-0" />
                      <span>불러오기</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface BriefingPriorOpinionsListProps {
  records: PreviousMonthlyEventOpinionRecord[];
  kindMeta: KindMetaMap;
}

/**
 * 월례회 브리핑 보드 행사 행 하단에 펼쳐지는 읽기 전용 이전 논의 요약 리스트.
 */
export const BriefingPriorOpinionsList: React.FC<
  BriefingPriorOpinionsListProps
> = ({ records, kindMeta }) => {
  if (records.length === 0) return null;

  return (
    <div className="space-y-t2 border-t border-line/80 px-3.5 py-2.5">
      {records.map((rec) => {
        const meta = kindMeta[rec.kind] || kindMeta.GENERAL;
        return (
          <div
            key={`${rec.noteId}-${rec.kind}-${rec.opinion.slice(0, 16)}`}
            className="space-y-t1 rounded-lg bg-surface-subtle px-2.5 py-2"
          >
            <div className="flex flex-wrap items-center gap-t1">
              <span
                className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-bold leading-none"
                style={{ backgroundColor: meta.bg, color: meta.text }}
              >
                {rec.monthLabel} {meta.label}
              </span>
              <span className="text-[11px] text-ink-subtle tabular-nums">
                {rec.meetingDate}
              </span>
            </div>
            <p className="text-ko-wrap whitespace-pre-wrap text-[12px] leading-relaxed text-ink-secondary">
              {rec.opinion}
            </p>
          </div>
        );
      })}
    </div>
  );
};
