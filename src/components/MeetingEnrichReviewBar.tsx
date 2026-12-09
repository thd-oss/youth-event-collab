import React, { useMemo, useState } from 'react';
import { Check, CheckSquare, Sparkles, Square, X } from 'lucide-react';
import { MeetingEventOpinionKind } from '../types/domain';
import {
  MeetingAiDraftActionItem,
  MeetingAiEnrichProposal,
} from '../repositories/MeetingAiAdapter';
import { OPINION_KIND_META } from './MeetingEventOpinionsEditor';

export type EnrichSelectableItem =
  | { id: string; kind: 'summary'; badge: string; text: string }
  | {
      id: string;
      kind: 'event_opinion';
      badge: string;
      eventId: string;
      eventTitle: string;
      opinionKind: MeetingEventOpinionKind;
      text: string;
    }
  | { id: string; kind: 'etc'; badge: string; text: string }
  | {
      id: string;
      kind: 'role_memo';
      badge: string;
      roleKey: string;
      roleLabel: string;
      text: string;
    }
  | {
      id: string;
      kind: 'role_checklist';
      badge: string;
      roleKey: string;
      roleLabel: string;
      text: string;
    }
  | { id: string; kind: 'body'; badge: string; text: string }
  | { id: string; kind: 'agenda'; badge: string; text: string }
  | { id: string; kind: 'decision'; badge: string; text: string }
  | {
      id: string;
      kind: 'action_item';
      badge: string;
      text: string;
      actionItem: MeetingAiDraftActionItem;
    };

export function flattenEnrichProposal(
  proposal: MeetingAiEnrichProposal
): EnrichSelectableItem[] {
  const items: EnrichSelectableItem[] = [];

  if (proposal.summaryAddition?.trim()) {
    items.push({
      id: 'enrich-summary',
      kind: 'summary',
      badge: '핵심 요약',
      text: proposal.summaryAddition.trim(),
    });
  }

  proposal.eventOpinionSupplements.forEach((sup, idx) => {
    if (!sup.addition.trim()) return;
    const meta = OPINION_KIND_META[sup.kind] || OPINION_KIND_META.GENERAL;
    items.push({
      id: `enrich-ev-${idx}`,
      kind: 'event_opinion',
      badge: `${sup.eventTitle} · ${meta.label}`,
      eventId: sup.eventId,
      eventTitle: sup.eventTitle,
      opinionKind: sup.kind,
      text: sup.addition.trim(),
    });
  });

  if (proposal.etcAddition?.trim()) {
    items.push({
      id: 'enrich-etc',
      kind: 'etc',
      badge: '기타 논의',
      text: proposal.etcAddition.trim(),
    });
  }

  proposal.roleNoteSupplements.forEach((rn, rIdx) => {
    if (rn.memoAddition?.trim()) {
      items.push({
        id: `enrich-rmemo-${rIdx}`,
        kind: 'role_memo',
        badge: `${rn.roleLabel} · 메모`,
        roleKey: rn.roleKey,
        roleLabel: rn.roleLabel,
        text: rn.memoAddition.trim(),
      });
    }
    rn.checklistAdditions.forEach((chk, cIdx) => {
      if (!chk.trim()) return;
      items.push({
        id: `enrich-rchk-${rIdx}-${cIdx}`,
        kind: 'role_checklist',
        badge: `${rn.roleLabel} · 체크`,
        roleKey: rn.roleKey,
        roleLabel: rn.roleLabel,
        text: chk.trim(),
      });
    });
  });

  if (proposal.bodyAddition?.trim()) {
    items.push({
      id: 'enrich-body',
      kind: 'body',
      badge: '상세 내용',
      text: proposal.bodyAddition.trim(),
    });
  }

  proposal.agendaAdditions.forEach((ag, idx) => {
    if (!ag.trim()) return;
    items.push({
      id: `enrich-agenda-${idx}`,
      kind: 'agenda',
      badge: '안건',
      text: ag.trim(),
    });
  });

  proposal.decisionAdditions.forEach((dec, idx) => {
    if (!dec.trim()) return;
    items.push({
      id: `enrich-dec-${idx}`,
      kind: 'decision',
      badge: '결정사항',
      text: dec.trim(),
    });
  });

  proposal.actionItemAdditions.forEach((act, idx) => {
    if (!act.text?.trim()) return;
    const suffix = [act.ownerNameHint, act.dueDate].filter(Boolean).join(' · ');
    items.push({
      id: `enrich-act-${idx}`,
      kind: 'action_item',
      badge: '후속 할 일',
      text: suffix ? `${act.text.trim()} (${suffix})` : act.text.trim(),
      actionItem: act,
    });
  });

  return items;
}

interface MeetingEnrichReviewBarProps {
  proposal: MeetingAiEnrichProposal;
  onApplySelected: (selected: EnrichSelectableItem[]) => void;
  onDismiss: () => void;
}

/**
 * AI 녹음 대조 결과(누락 보충 제안)를 사용자가 확인하고 선택 병합하는 검토 바.
 */
export const MeetingEnrichReviewBar: React.FC<MeetingEnrichReviewBarProps> = ({
  proposal,
  onApplySelected,
  onDismiss,
}) => {
  const allItems = useMemo(() => flattenEnrichProposal(proposal), [proposal]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    allItems.map((i) => i.id)
  );
  const [expanded, setExpanded] = useState(true);

  if (allItems.length === 0) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#D1FAE5] bg-[#ECFDF5] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#065F46]">
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-4 w-4 shrink-0" />
          <span>추가 보충 내용 없음</span>
        </span>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg p-1 text-[#065F46]/70 hover:bg-[#D1FAE5]"
          aria-label="닫기"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const selectedSet = new Set(selectedIds);
  const selectedItems = allItems.filter((i) => selectedSet.has(i.id));

  const toggleItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <section
      aria-label="녹음 누락 내용 보충 확인"
      className="space-y-2.5 rounded-2xl border border-[#BFDBFE] bg-[#F4F8FF] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="h-4 w-4 shrink-0 text-[#1B64DA]" />
          <span className="text-[13px] font-extrabold text-[#191F28] tabular-nums">
            녹음 대조 · 누락 보충 {allItems.length}건
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded-xl border border-[#D1D6DB] bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-[#4E5968] transition hover:bg-[#F2F4F6]"
          >
            {expanded ? '접기' : '항목 선택'}
          </button>
          <button
            type="button"
            disabled={selectedItems.length === 0}
            onClick={() => onApplySelected(selectedItems)}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
            <span>
              {selectedItems.length === allItems.length
                ? '모두 반영'
                : `선택 ${selectedItems.length}건 반영`}
            </span>
          </button>
          <button
            type="button"
            aria-label="보충 제안 닫기"
            onClick={onDismiss}
            className="ui-target-btn flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7684] transition hover:bg-white hover:text-[#191F28]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
          {allItems.map((item) => {
            const checked = selectedSet.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggleItem(item.id)}
                className={`flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                  checked
                    ? 'border-[#93C5FD] bg-white'
                    : 'border-transparent bg-white/55 opacity-60'
                }`}
              >
                <span className="mt-0.5 shrink-0 text-[#3182F6]">
                  {checked ? (
                    <CheckSquare className="h-4 w-4" />
                  ) : (
                    <Square className="h-4 w-4 text-[#B0B8C1]" />
                  )}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="inline-block rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                    {item.badge}
                  </span>
                  <p className="text-ko-wrap text-[12.5px] font-medium leading-snug text-[#191F28]">
                    {item.text}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
