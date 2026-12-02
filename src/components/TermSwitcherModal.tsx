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
      contextMeta={
        <span className="truncate font-semibold text-[#4E5968]">
          회기를 바꾸면 회계연도도 자동으로 연동됩니다
        </span>
      }
      footer={
        createExpanded ? (
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => setCreateExpanded(false)}
                className="rounded-xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13px] font-semibold text-[#4E5968] hover:bg-[#F9FAFB]"
              >
                돌아가기
              </button>
            }
            primary={
              <button
                type="submit"
                form={formId}
                className="rounded-xl bg-[#3182F6] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                새 회기 생성 및 전환
              </button>
            }
          />
        ) : (
          <ModalActionBar
            primary={
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#191F28] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
              >
                닫기
              </button>
            }
          />
        )
      }
    >
      <div className="space-y-4">
        {/* 등록된 회기 목록 */}
        <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#E5E8EB] bg-white">
          {snapshot.terms.map((term) => {
            const isSelected = term.id === activeTerm.id;
            const eventCount = snapshot.events.filter(
              (e) => e.termId === term.id
            ).length;
            const fy = extractYear(term);

            return (
              <button
                key={term.id}
                type="button"
                onClick={() => {
                  onSwitchTerm(term.id);
                  onClose();
                }}
                className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition ${
                  isSelected
                    ? 'bg-[#F5F9FF]'
                    : 'bg-white hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-[14.5px] font-extrabold ${
                        isSelected ? 'text-[#1B64DA]' : 'text-[#191F28]'
                      }`}
                    >
                      {term.name}
                    </span>
                    <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-semibold text-[#4E5968] tabular-nums">
                      행사 {eventCount}건
                    </span>
                    <span className="rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA] tabular-nums">
                      회계 {fy}년 연동
                    </span>
                  </div>
                  <p className="mt-1 flex items-center gap-1 text-[12px] text-[#6B7684] tabular-nums">
                    <Calendar className="h-3 w-3 shrink-0 text-[#8B95A1]" aria-hidden="true" />
                    <span>
                      {term.startDate} ~ {term.endDate}
                    </span>
                  </p>
                </div>

                {isSelected && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#3182F6] px-2.5 py-1 text-[11px] font-bold text-white">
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
          <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
            {!createExpanded ? (
              <button
                type="button"
                onClick={openCreateForm}
                className="flex w-full items-center justify-between gap-2 text-left text-[13.5px] font-bold text-[#1B64DA]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>새 회기 만들기 ({nextSuggestedYear} 회기)</span>
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[#8B95A1]" aria-hidden="true" />
              </button>
            ) : (
              <form
                id={formId}
                onSubmit={handleSubmitNewTerm}
                className="space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-extrabold text-[#191F28]">
                    새 회기 정보 입력
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreateExpanded(false)}
                    aria-label="새 회기 입력 접기"
                    className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#E5E8EB]"
                  >
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div>
                  <label
                    htmlFor={`${uid}-name`}
                    className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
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
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13.5px] font-bold focus:border-[#3182F6] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`${uid}-start`}
                      className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                    >
                      시작일
                    </label>
                    <input
                      id={`${uid}-start`}
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold tabular-nums focus:border-[#3182F6] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${uid}-end`}
                      className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                    >
                      종료일
                    </label>
                    <input
                      id={`${uid}-end`}
                      type="date"
                      required
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold tabular-nums focus:border-[#3182F6] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-[#333D4B]">
                    <input
                      type="checkbox"
                      checked={cloneFromCurrent}
                      onChange={(e) => setCloneFromCurrent(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#3182F6]"
                    />
                    <span>현재 회기 직책·템플릿 구조 복제</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-[12px] font-semibold text-[#6B7684]">
                    <span>권장 TF</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={advisoryTfCount}
                      onChange={(e) => setAdvisoryTfCount(Number(e.target.value))}
                      className="w-14 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-center text-[12.5px] font-bold tabular-nums"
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
