import React, { useEffect, useState } from 'react';
import {
  CheckSquare,
  FolderPlus,
  Loader2,
  Minus,
  Plus,
  Square,
} from 'lucide-react';
import { AccountBalancesSummary } from '../types/finance';
import { formatNumber, formatWon } from '../utils/koreanCurrency';
import { TdsDialog } from './TdsDialog';

interface NewFiscalYearModalProps {
  open: boolean;
  onClose: () => void;
  sourceFiscalYear: number;
  existingYears: number[];
  closingBalances: AccountBalancesSummary;
  mokjangCount: number;
  annualBudgetItemCount: number;
  isGoogleConnected: boolean;
  isSubmitting: boolean;
  onCreateFiscalYear: (params: {
    targetYear: number;
    carryoverByAccount: { general: number; retreat: number; mission: number };
    copyMokjangs: boolean;
    copyAnnualBudget: boolean;
  }) => Promise<void>;
}

function parseAmountInput(raw: string): number {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : 0;
}

export const NewFiscalYearModal: React.FC<NewFiscalYearModalProps> = ({
  open,
  onClose,
  sourceFiscalYear,
  existingYears,
  closingBalances,
  mokjangCount,
  annualBudgetItemCount,
  isSubmitting,
  onCreateFiscalYear,
}) => {
  const suggestedYear = Math.max(sourceFiscalYear, ...existingYears) + 1;
  const [targetYear, setTargetYear] = useState<number>(suggestedYear);
  const [includeCarryover, setIncludeCarryover] = useState<boolean>(true);
  const [generalStr, setGeneralStr] = useState<string>('');
  const [retreatStr, setRetreatStr] = useState<string>('');
  const [missionStr, setMissionStr] = useState<string>('');
  const [copyMokjangs, setCopyMokjangs] = useState<boolean>(true);
  const [copyAnnualBudget, setCopyAnnualBudget] = useState<boolean>(true);

  useEffect(() => {
    if (!open) return;
    setTargetYear(Math.max(sourceFiscalYear, ...existingYears) + 1);
    setIncludeCarryover(true);
    setGeneralStr(
      closingBalances.general > 0
        ? formatNumber(Math.round(closingBalances.general))
        : '0'
    );
    setRetreatStr(
      closingBalances.retreat > 0
        ? formatNumber(Math.round(closingBalances.retreat))
        : '0'
    );
    setMissionStr(
      closingBalances.mission > 0
        ? formatNumber(Math.round(closingBalances.mission))
        : '0'
    );
    setCopyMokjangs(mokjangCount > 0);
    setCopyAnnualBudget(annualBudgetItemCount > 0);
  }, [
    open,
    sourceFiscalYear,
    existingYears,
    closingBalances.general,
    closingBalances.retreat,
    closingBalances.mission,
    mokjangCount,
    annualBudgetItemCount,
  ]);

  const alreadyExists = existingYears.includes(targetYear);
  const generalAmt = includeCarryover ? parseAmountInput(generalStr) : 0;
  const retreatAmt = includeCarryover ? parseAmountInput(retreatStr) : 0;
  const missionAmt = includeCarryover ? parseAmountInput(missionStr) : 0;
  const totalCarryover = generalAmt + retreatAmt + missionAmt;

  const handleSubmit = async () => {
    if (isSubmitting || alreadyExists) return;
    await onCreateFiscalYear({
      targetYear,
      carryoverByAccount: {
        general: generalAmt,
        retreat: retreatAmt,
        mission: missionAmt,
      },
      copyMokjangs,
      copyAnnualBudget,
    });
  };

  return (
    <TdsDialog
      open={open}
      onClose={onClose}
      title="새 회계연도 시작"
      variant="modal"
    >
      <div className="space-y-t4">
        {/* 1. 새 회계연도 선택 */}
        <div className="bg-surface-subtle rounded-2xl p-t3 flex items-center justify-between gap-t3">
          <div className="text-[13.5px] font-bold text-ink-primary min-w-0">
            생성할 회계연도
          </div>

          <div className="flex items-center gap-t2 shrink-0">
            <button
              type="button"
              onClick={() => setTargetYear((y) => Math.max(2020, y - 1))}
              aria-label="이전 연도"
              className="w-9 h-9 rounded-xl bg-[#FFFFFF] border border-line flex items-center justify-center text-ink-secondary active:scale-[0.95]"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="min-w-[68px] text-center text-[16px] font-bold text-ink-primary tabular-nums">
              {targetYear}년
            </span>
            <button
              type="button"
              onClick={() => setTargetYear((y) => Math.min(2099, y + 1))}
              aria-label="다음 연도"
              className="w-9 h-9 rounded-xl bg-[#FFFFFF] border border-line flex items-center justify-center text-ink-secondary active:scale-[0.95]"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {alreadyExists && (
          <div className="px-3.5 py-2.5 rounded-2xl bg-[#FFF8E6] text-[#B45309] text-[12.5px] font-semibold break-words [word-break:keep-all]">
            {targetYear}년 회기가 이미 있습니다. 다른 연도를 선택해 주세요.
          </div>
        )}

        {/* 2. 계정별 전기이월금 승계 */}
        <div className="bg-surface-subtle rounded-2xl p-t3 space-y-t3">
          <button
            type="button"
            onClick={() => setIncludeCarryover((v) => !v)}
            className="w-full flex items-center justify-between gap-t2 text-left"
          >
            <div className="flex items-center gap-t2 min-w-0">
              {includeCarryover ? (
                <CheckSquare className="w-4 h-4 text-brand-primary shrink-0" />
              ) : (
                <Square className="w-4 h-4 text-ink-subtle shrink-0" />
              )}
              <span className="text-[13.5px] font-bold text-ink-primary">
                {sourceFiscalYear}년 이월금
              </span>
            </div>
            <span className="text-[13px] font-bold text-brand-primary tabular-nums shrink-0">
              {formatWon(totalCarryover)}
            </span>
          </button>

          {includeCarryover && (
            <div className="space-y-t2 pt-1">
              {[
                {
                  label: '일반회계(운영비)',
                  val: generalStr,
                  setVal: setGeneralStr,
                },
                {
                  label: '수련회·행사비',
                  val: retreatStr,
                  setVal: setRetreatStr,
                },
                {
                  label: '목적헌금·선교',
                  val: missionStr,
                  setVal: setMissionStr,
                },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-t2"
                >
                  <span className="text-[12.5px] font-medium text-ink-secondary shrink-0">
                    {row.label}
                  </span>
                  <div className="relative w-36 sm:w-40">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={row.val}
                      onChange={(e) => {
                        const n = parseAmountInput(e.target.value);
                        row.setVal(n > 0 ? formatNumber(n) : '0');
                      }}
                      className="w-full h-9 pl-3 pr-7 rounded-xl bg-[#FFFFFF] border border-line text-right text-[13px] font-bold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-subtle pointer-events-none">
                      원
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. 기본 틀 승계 옵션 */}
        <div className="bg-surface-subtle rounded-2xl p-t3 space-y-t3">
          <div className="text-[12.5px] font-bold text-ink-secondary">
            기본 틀 승계 (선택)
          </div>

          <button
            type="button"
            onClick={() => setCopyMokjangs((v) => !v)}
            className="w-full flex items-center gap-t2 text-left py-1"
          >
            {copyMokjangs ? (
              <CheckSquare className="w-4 h-4 text-brand-primary shrink-0" />
            ) : (
              <Square className="w-4 h-4 text-ink-subtle shrink-0" />
            )}
            <span className="text-[13px] font-semibold text-ink-primary break-words [word-break:keep-all]">
              목장 편성·예산 복사 ({mokjangCount}개)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCopyAnnualBudget((v) => !v)}
            className="w-full flex items-center gap-t2 text-left py-1"
          >
            {copyAnnualBudget ? (
              <CheckSquare className="w-4 h-4 text-brand-primary shrink-0" />
            ) : (
              <Square className="w-4 h-4 text-ink-subtle shrink-0" />
            )}
            <span className="text-[13px] font-semibold text-ink-primary break-words [word-break:keep-all]">
              연간 예산안 복사 ({annualBudgetItemCount}건)
            </span>
          </button>
        </div>

        {/* 하단 버튼 */}
        <div className="flex items-center gap-t2 pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="flex-1 h-12 rounded-2xl bg-surface-canvas text-ink-secondary text-[14px] font-bold active:scale-[0.97] transition-all disabled:opacity-50"
          >
            취소
          </button>
          <button
            type="button"
            disabled={isSubmitting || alreadyExists}
            onClick={() => void handleSubmit()}
            className="flex-[1.6] h-12 rounded-2xl bg-brand-primary text-[#FFFFFF] text-[14px] font-bold inline-flex items-center justify-center gap-t1 active:scale-[0.97] transition-all disabled:opacity-50"
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <FolderPlus className="w-4 h-4 shrink-0" />
            )}
            <span>{targetYear}년 회기 시작</span>
          </button>
        </div>
      </div>
    </TdsDialog>
  );
};
