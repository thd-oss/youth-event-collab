import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, History, RotateCcw } from 'lucide-react';
import {
  DepartmentBylaws,
  DepartmentBylawsRevision,
} from '../types/domain';
import {
  computeBylawsLineDiff,
  detectChangedBylawsArticles,
} from '../utils/bylawsParser';
import { ModalActionBar, TdsModal } from './TdsModal';

function formatRevisionDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${day} ${hh}:${mm}`;
}

export interface BylawsSavePayload {
  title: string;
  content: string;
  summary: string;
}

interface BylawsEditModalProps {
  open: boolean;
  bylaws: DepartmentBylaws;
  prefillContent?: string;
  prefillSummary?: string;
  onSave: (payload: BylawsSavePayload) => void;
  onClose: () => void;
}

export const BylawsEditModal: React.FC<BylawsEditModalProps> = ({
  open,
  bylaws,
  prefillContent,
  prefillSummary,
  onSave,
  onClose,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-bylaws-edit-form`;

  const [title, setTitle] = useState(bylaws.title);
  const [content, setContent] = useState(bylaws.content);
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(bylaws.title);
    setContent(prefillContent ?? bylaws.content);
    setSummary(prefillSummary ?? '');
    setError(null);
  }, [open, bylaws.title, bylaws.content, prefillContent, prefillSummary]);

  const changedArticles = useMemo(() => {
    if (!open) return [];
    return detectChangedBylawsArticles(bylaws.content, content);
  }, [open, bylaws.content, content]);

  const hasTextDiff =
    title.trim() !== bylaws.title.trim() ||
    content.trim() !== bylaws.content.trim();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    const cleanSummary = summary.trim();

    if (!cleanTitle || !cleanContent) {
      setError('회칙 제목과 본문을 모두 입력해 주세요.');
      return;
    }
    if (!hasTextDiff) {
      setError('변경된 내용이 없습니다.');
      return;
    }
    if (!cleanSummary) {
      setError('변경 이력에 남길 개정 사유를 입력해 주세요.');
      return;
    }

    onSave({
      title: cleanTitle,
      content: cleanContent,
      summary: cleanSummary,
    });
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="청년부 회칙 편집"
      contextMeta={
        <span className="whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
          개정 후 v{bylaws.version + 1} 기록
        </span>
      }
      wide
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-11 items-center justify-center rounded-xl bg-surface-canvas px-4 text-[14px] font-bold text-ink-secondary transition hover:bg-line"
            >
              취소
            </button>
          }
          primary={
            <button
              type="submit"
              form={formId}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-brand-primary px-5 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
            >
              개정 저장
            </button>
          }
        />
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-t3">
        {error && (
          <p
            role="alert"
            className="rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12.5px] font-semibold text-[#E11D48] ring-1 ring-[#FFE0E3]"
          >
            {error}
          </p>
        )}

        <div>
          <label
            htmlFor={`${idPrefix}-summary`}
            className="mb-t2 block text-[12px] font-bold text-ink-secondary"
          >
            개정 사유 (필수 · 변경 이력 기록)
          </label>
          <input
            id={`${idPrefix}-summary`}
            type="text"
            value={summary}
            onChange={(e) => {
              setSummary(e.target.value);
              if (error) setError(null);
            }}
            placeholder="예: 2026 정기총회 의결 — 제19조 정기회비 개정"
            className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[13.5px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-title`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            회칙 제목
          </label>
          <input
            id={`${idPrefix}-title`}
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13.5px] font-bold text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>

        <div>
          <div className="mb-t1 flex flex-wrap items-center justify-between gap-t2">
            <label
              htmlFor={`${idPrefix}-content`}
              className="text-[12px] font-semibold text-ink-muted"
            >
              회칙 전문
            </label>
            {changedArticles.length > 0 && (
              <span className="rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52]">
                변경 감지: {changedArticles.slice(0, 3).join(', ')}
                {changedArticles.length > 3
                  ? ` 외 ${changedArticles.length - 3}건`
                  : ''}
              </span>
            )}
          </div>
          <textarea
            id={`${idPrefix}-content`}
            rows={16}
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              if (error) setError(null);
            }}
            className="scrollable-panel w-full rounded-2xl border border-line bg-surface-subtle p-3 text-[13px] leading-relaxed text-ink-primary outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>
      </form>
    </TdsModal>
  );
};

interface BylawsHistoryModalProps {
  open: boolean;
  revisions: DepartmentBylawsRevision[];
  canEdit: boolean;
  onRestoreRevision: (revision: DepartmentBylawsRevision) => void;
  onClose: () => void;
}

export const BylawsHistoryModal: React.FC<BylawsHistoryModalProps> = ({
  open,
  revisions,
  canEdit,
  onRestoreRevision,
  onClose,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setExpandedId(revisions[0]?.id ?? null);
    }
  }, [open, revisions]);

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="회칙 변경 이력"
      contextMeta={
        <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
          총 {revisions.length}건
        </span>
      }
      wide
    >
      {revisions.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <History className="h-6 w-6 text-ink-subtle" aria-hidden="true" />
          <p className="mt-t2 text-[13.5px] font-semibold text-ink-muted">
            기록된 변경 이력이 없습니다.
          </p>
        </div>
      ) : (
        <div className="space-y-t3">
          {revisions.map((rev, index) => {
            const expanded = expandedId === rev.id;
            const isLatest = index === 0;
            const isInitial = !rev.previousContent.trim();
            const diffLines = expanded
              ? computeBylawsLineDiff(rev.previousContent, rev.nextContent)
              : [];
            const changedOnly = diffLines.filter((d) => d.type !== 'equal');

            return (
              <div
                key={rev.id}
                className="overflow-hidden rounded-2xl border border-line bg-white"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : rev.id)}
                  className="flex w-full items-start justify-between gap-t2 px-3.5 py-3 text-left transition hover:bg-surface-subtle"
                >
                  <div className="min-w-0 flex-1 space-y-t1">
                    <div className="flex flex-wrap items-center gap-t2">
                      <span
                        className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                          isLatest
                            ? 'bg-brand-primary text-white'
                            : 'bg-surface-canvas text-ink-secondary'
                        }`}
                      >
                        v{rev.version}
                      </span>
                      <span className="text-[12px] font-bold text-ink-primary">
                        {rev.revisedByName}
                      </span>
                      <span className="text-[11.5px] font-medium text-ink-subtle tabular-nums">
                        {formatRevisionDateTime(rev.revisedAt)}
                      </span>
                    </div>
                    <p className="text-ko-wrap text-[13px] font-semibold text-ink-secondary">
                      {rev.summary}
                    </p>
                    {rev.changedArticles && rev.changedArticles.length > 0 && (
                      <div className="flex flex-wrap gap-t1 pt-0.5">
                        {rev.changedArticles.map((art) => (
                          <span
                            key={art}
                            className="inline-flex rounded-md bg-[#F4F7FC] px-1.5 py-0.5 text-[10.5px] font-semibold text-brand-primary"
                          >
                            {art}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="mt-0.5 shrink-0 text-ink-subtle">
                    {expanded ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </span>
                </button>

                {expanded && (
                  <div className="space-y-t3 border-t border-surface-recessed bg-surface-subtle px-3.5 py-3">
                    {isInitial ? (
                      <p className="text-[12px] font-medium text-ink-muted">
                        최초 등록본입니다. (총 {diffLines.length}줄)
                      </p>
                    ) : changedOnly.length === 0 ? (
                      <p className="text-[12px] font-medium text-ink-muted">
                        제목 또는 서식 변경이 기록되었습니다.
                      </p>
                    ) : (
                      <div className="scrollable-panel max-h-64 space-y-t1 overflow-y-auto rounded-xl border border-line bg-white p-t3 text-[12px] leading-relaxed">
                        {changedOnly.map((line, lineIdx) => (
                          <div
                            key={`${rev.id}-diff-${lineIdx}`}
                            className={`rounded-lg px-2 py-1 ${
                              line.type === 'removed'
                                ? 'bg-[#FFF0F1] text-[#B91C1C] line-through'
                                : 'bg-[#ECFDF5] font-semibold text-[#047857]'
                            }`}
                          >
                            <span className="mr-1.5 inline-block font-extrabold">
                              {line.type === 'removed' ? '−' : '+'}
                            </span>
                            <span>{line.text}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {canEdit && !isLatest && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => onRestoreRevision(rev)}
                          className="inline-flex items-center gap-t1 rounded-xl border border-[#D4E6FF] bg-white px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-soft"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          <span>v{rev.version} 내용으로 복원 편집</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </TdsModal>
  );
};
