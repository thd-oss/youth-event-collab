import React, { useEffect, useMemo, useState } from 'react';
import { DayRunSheetItem, Member, RunSheetTimeSlot } from '../../types/domain';
import type { AiRunSheetProposal } from '../../utils/collabAiAssistant';
import {
  matchMemberByNameHint,
  normalizeRunSheetTitle,
  RUN_SHEET_SLOT_META,
  RUN_SHEET_SLOT_ORDER,
} from '../../utils/runSheetUtils';
import { ModalActionBar, TdsModal } from '../TdsModal';

export interface RunSheetAiImportDraftItem {
  key: string;
  selected: boolean;
  slot: RunSheetTimeSlot;
  timeLabel?: string;
  title: string;
  assigneeMemberId: string;
  assigneeText: string;
  note?: string;
}

export interface RunSheetAiImportPayloadItem {
  slot: RunSheetTimeSlot;
  timeLabel?: string;
  title: string;
  assigneeMemberId?: string;
  assigneeText?: string;
  note?: string;
}

interface RunSheetAiImportModalProps {
  open: boolean;
  proposal: AiRunSheetProposal | null;
  members: Member[];
  existingItems: DayRunSheetItem[];
  termId: string;
  onConfirm: (dateIso: string, items: RunSheetAiImportPayloadItem[]) => void;
  onClose: () => void;
}

export const RunSheetAiImportModal: React.FC<RunSheetAiImportModalProps> = ({
  open,
  proposal,
  members,
  existingItems,
  termId,
  onConfirm,
  onClose,
}) => {
  const [dateIso, setDateIso] = useState('');
  const [rows, setRows] = useState<RunSheetAiImportDraftItem[]>([]);

  const sortedMembers = useMemo(
    () =>
      [...members].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [members]
  );

  const existingTitleSetForDate = useMemo(
    () =>
      new Set(
        existingItems
          .filter((item) => item.termId === termId && item.dateIso === dateIso)
          .map((item) => normalizeRunSheetTitle(item.title))
      ),
    [existingItems, termId, dateIso]
  );

  useEffect(() => {
    if (!open || !proposal) return;
    const targetDate = proposal.dateIso;
    const dupTitles = new Set(
      existingItems
        .filter((item) => item.termId === termId && item.dateIso === targetDate)
        .map((item) => normalizeRunSheetTitle(item.title))
    );
    setDateIso(targetDate);
    setRows(
      proposal.items.map((item, idx) => {
        const matched = matchMemberByNameHint(members, item.assigneeName);
        const isDup = dupTitles.has(normalizeRunSheetTitle(item.title));
        return {
          key: `${idx}-${item.title}`,
          selected: !isDup,
          slot: item.slot,
          timeLabel: item.timeLabel,
          title: item.title,
          assigneeMemberId: matched?.id || '',
          assigneeText: matched ? '' : item.assigneeName || '',
          note: item.note,
        };
      })
    );
  }, [open, proposal, members, existingItems, termId]);

  const selectedCount = rows.filter((r) => r.selected && r.title.trim()).length;

  const updateRow = (
    key: string,
    patch: Partial<RunSheetAiImportDraftItem>
  ) => {
    setRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );
  };

  const handleSubmit = () => {
    const items: RunSheetAiImportPayloadItem[] = rows
      .filter((r) => r.selected && r.title.trim())
      .map((r) => ({
        slot: r.slot,
        ...(r.timeLabel?.trim() ? { timeLabel: r.timeLabel.trim() } : {}),
        title: r.title.trim(),
        ...(r.assigneeMemberId
          ? { assigneeMemberId: r.assigneeMemberId }
          : r.assigneeText.trim()
            ? { assigneeText: r.assigneeText.trim() }
            : {}),
        ...(r.note?.trim() ? { note: r.note.trim() } : {}),
      }));
    if (items.length === 0 || !dateIso) return;
    onConfirm(dateIso, items);
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="런시트 등록 미리보기"
      wide
      footer={
        <ModalActionBar
          primary={
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-surface-recessed px-4 py-2 text-[13px] font-semibold text-ink-secondary transition hover:bg-line"
              >
                취소
              </button>
              <button
                type="button"
                disabled={selectedCount === 0 || !dateIso}
                onClick={handleSubmit}
                className="min-h-[40px] rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-40"
              >
                런시트에 {selectedCount}건 등록
              </button>
            </>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="flex flex-wrap items-center gap-t2">
          <label className="text-[12.5px] font-bold text-ink-secondary">
            대상 날짜
          </label>
          <input
            type="date"
            value={dateIso}
            onChange={(e) => setDateIso(e.target.value)}
            className="rounded-xl border border-line bg-white px-3 py-1.5 text-[13px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
          />
        </div>

        <div className="space-y-t2">
          {rows.map((row) => {
            const isDup = existingTitleSetForDate.has(
              normalizeRunSheetTitle(row.title)
            );
            return (
              <div
                key={row.key}
                className={`space-y-t2 rounded-2xl border p-t3 transition ${
                  row.selected
                    ? 'border-line bg-white'
                    : 'border-surface-recessed bg-surface-subtle/60 opacity-70'
                }`}
              >
                <div className="flex items-center gap-t2">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    onChange={(e) =>
                      updateRow(row.key, { selected: e.target.checked })
                    }
                    className="h-4 w-4 shrink-0 rounded border-line-strong text-brand-primary focus:ring-brand-primary"
                  />
                  <input
                    type="text"
                    value={row.title}
                    onChange={(e) =>
                      updateRow(row.key, { title: e.target.value })
                    }
                    className="min-w-0 flex-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
                  />
                  {isDup && (
                    <span className="shrink-0 rounded-md bg-gold-soft px-2 py-0.5 text-[10.5px] font-bold text-gold-ink">
                      중복
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-t2 pl-6 sm:grid-cols-2">
                  <select
                    value={row.slot}
                    onChange={(e) =>
                      updateRow(row.key, {
                        slot: e.target.value as RunSheetTimeSlot,
                      })
                    }
                    className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink-primary outline-none"
                  >
                    {RUN_SHEET_SLOT_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {RUN_SHEET_SLOT_META[s].label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={row.assigneeMemberId}
                    onChange={(e) =>
                      updateRow(row.key, {
                        assigneeMemberId: e.target.value,
                        ...(e.target.value ? { assigneeText: '' } : {}),
                      })
                    }
                    className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-medium text-ink-primary outline-none"
                  >
                    <option value="">
                      {row.assigneeText
                        ? `텍스트: ${row.assigneeText}`
                        : '담당자 미정'}
                    </option>
                    {sortedMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </TdsModal>
  );
};
