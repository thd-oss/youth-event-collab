import React, { useId, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
} from 'lucide-react';
import { AppSnapshot, FiscalTerm } from '../types/domain';
import { ModalActionBar, TdsModal } from './TdsModal';

interface TermSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canManageTerm: boolean;
  onSwitchTerm: (termId: string) => void;
  onCreateNewTerm?: (params: {
    name: string;
    startDate: string;
    endDate: string;
    advisoryTfCount: number;
    cloneFromTermId?: string;
  }) => void;
}

function extractYear(term: Pick<FiscalTerm, 'name' | 'startDate'>): number {
  const m = term.name.match(/(20\d{2})/);
  const fromStart = term.startDate?.slice(0, 4);
  const n = Number(m?.[1] || fromStart);
  return Number.isInteger(n) && n >= 2000 && n <= 2099
    ? n
    : new Date().getFullYear();
}

export const TermSwitcherModal: React.FC<TermSwitcherModalProps> = ({
  open,
  onClose,
  snapshot,
  activeTerm,
  canManageTerm,
  onSwitchTerm,
  onCreateNewTerm,
}) => {
  const uid = useId().replace(/:/g, '');
  const formId = `${uid}-new-term-form`;

  const nextSuggestedYear = useMemo(() => {
    const years = snapshot.terms.map((t) => extractYear(t));
    const maxYear = Math.max(...years, new Date().getFullYear());
    return maxYear + 1;
  }, [snapshot.terms]);

  const [createExpanded, setCreateExpanded] = useState(false);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [advisoryTfCount, setAdvisoryTfCount] = useState(2);
  const [cloneFromCurrent, setCloneFromCurrent] = useState(true);

  const openCreateForm = () => {
    setName(`${nextSuggestedYear} 회기`);
    setStartDate(`${nextSuggestedYear}-01-01`);
    setEndDate(`${nextSuggestedYear}-12-31`);
    setAdvisoryTfCount(activeTerm.advisoryTfCount || 2);
    setCloneFromCurrent(true);
    setCreateExpanded(true);
  };

  const handleSubmitNewTerm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !startDate || !endDate || !onCreateNewTerm) return;
    onCreateNewTerm({
      name: name.trim(),
      startDate,
      endDate,
      advisoryTfCount: Math.max(1, Number(advisoryTfCount) || 2),
      cloneFromTermId: cloneFromCurrent ? activeTerm.id : undefined,
    });
    setCreateExpanded(false);
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={() => {
        setCreateExpanded(false);
        onClose();
      }}
      title="회기 변경"
      footer={
        createExpanded ? (
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => setCreateExpanded(false)}
                className="rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-secondary hover:bg-surface-subtle"
              >
                돌아가기
              </button>
            }
            primary={
              <button
                type="submit"
                form={formId}
                className="rounded-xl bg-brand-primary px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                회기 생성
              </button>
            }
          />
        ) : (
          <ModalActionBar
            primary={
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-ink-primary px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-ink-secondary"
              >
                닫기
              </button>
            }
          />
        )
      }
    >
      <div className="space-y-t4">
        {/* 등록된 회기 목록 */}
        <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl border border-line bg-white">
          {snapshot.terms.map((term) => {
            const isSelected = term.id === activeTerm.id;
            const eventCount = snapshot.events.filter(
              (e) => e.termId === term.id
            ).length;

            return (
              <button
                key={term.id}
                type="button"
                onClick={() => {
                  onSwitchTerm(term.id);
                  onClose();
                }}
                className={`flex w-full items-center justify-between gap-t3 px-4 py-3.5 text-left transition ${
                  isSelected
                    ? 'bg-brand-soft'
                    : 'bg-white hover:bg-surface-subtle'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-t2">
                    <span
                      className={`text-[14.5px] font-extrabold ${
                        isSelected ? 'text-brand-primary' : 'text-ink-primary'
                      }`}
                    >
                      {term.name}
                    </span>
                    <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
                      행사 {eventCount}건
                    </span>
                  </div>
                  <p className="mt-t1 flex items-center gap-t1 text-[12px] text-ink-muted tabular-nums">
                    <Calendar className="h-3 w-3 shrink-0 text-ink-subtle" aria-hidden="true" />
                    <span>
                      {term.startDate} ~ {term.endDate}
                    </span>
                  </p>
                </div>

                {isSelected && (
                  <span className="inline-flex shrink-0 items-center gap-t1 rounded-full bg-brand-primary px-2.5 py-1 text-[11px] font-bold text-white">
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>현재 회기</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 관리자 전용 새 회기 만들기 */}
        {canManageTerm && onCreateNewTerm && (
          <div className="rounded-2xl border border-line bg-surface-subtle p-t3">
            {!createExpanded ? (
              <button
                type="button"
                onClick={openCreateForm}
                className="flex w-full items-center justify-between gap-t2 text-left text-[13.5px] font-bold text-brand-primary"
              >
                <span className="inline-flex items-center gap-t2">
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>새 회기 만들기 ({nextSuggestedYear} 회기)</span>
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
              </button>
            ) : (
              <form
                id={formId}
                onSubmit={handleSubmitNewTerm}
                className="space-y-t3"
              >
                <div className="flex items-center justify-between gap-t2">
                  <span className="text-[13.5px] font-extrabold text-ink-primary">
                    새 회기 정보 입력
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreateExpanded(false)}
                    aria-label="새 회기 입력 접기"
                    className="rounded-lg p-1 text-ink-subtle hover:bg-line"
                  >
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div>
                  <label
                    htmlFor={`${uid}-name`}
                    className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                  >
                    회기 이름
                  </label>
                  <input
                    id={`${uid}-name`}
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="예: 2027 회기"
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] font-bold focus:border-brand-primary focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`${uid}-start`}
                      className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                    >
                      시작일
                    </label>
                    <input
                      id={`${uid}-start`}
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold tabular-nums focus:border-brand-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${uid}-end`}
                      className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                    >
                      종료일
                    </label>
                    <input
                      id={`${uid}-end`}
                      type="date"
                      required
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold tabular-nums focus:border-brand-primary focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <label className="flex cursor-pointer items-center gap-t2 text-[12.5px] font-semibold text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={cloneFromCurrent}
                      onChange={(e) => setCloneFromCurrent(e.target.checked)}
                      className="h-4 w-4 rounded accent-brand-primary"
                    />
                    <span>현재 회기 직책·템플릿 구조 복제</span>
                  </label>
                  <label className="flex items-center gap-t1 text-[12px] font-semibold text-ink-muted">
                    <span>권장 TF</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={advisoryTfCount}
                      onChange={(e) => setAdvisoryTfCount(Number(e.target.value))}
                      className="w-14 rounded-lg border border-line bg-white px-2 py-1 text-center text-[12.5px] font-bold tabular-nums"
                    />
                    <span>개</span>
                  </label>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </TdsModal>
  );
};
