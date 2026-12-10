import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  CategoryBudgetPeriodMode,
  CategoryBudgetPeriodPlan,
} from '../types/finance';
import {
  buildDefaultHalfYearBudgets,
  buildDefaultMonthlyBudget,
  buildDefaultQuarterBudgets,
  CATEGORY_BUDGET_PERIOD_MODES,
  getHalfIndexForMonth,
  getQuarterIndexForMonth,
  parseYearMonthParts,
  sanitizeCategoryBudgetPeriodPlan,
  sanitizeCategoryBudgetPlansMap,
} from '../utils/categoryBudgetPeriod';
import {
  formatNumber,
  formatWon,
} from '../utils/koreanCurrency';
import { TdsDialog } from './TdsDialog';

export interface CategoryBudgetTargetSummary {
  category: string;
  annualBudget: number;
}

interface CategoryBudgetPeriodSheetProps {
  open: boolean;
  onClose: () => void;
  yearMonth: string;
  categories: CategoryBudgetTargetSummary[];
  plans: Record<string, CategoryBudgetPeriodPlan>;
  focusedCategory?: string | null;
  onSave: (nextPlans: Record<string, CategoryBudgetPeriodPlan>) => void;
  onFlushSync?: () => void;
}

const QUARTER_LABELS: ReadonlyArray<{ title: string; months: string }> = [
  { title: '1분기', months: '1~3월' },
  { title: '2분기', months: '4~6월' },
  { title: '3분기', months: '7~9월' },
  { title: '4분기', months: '10~12월' },
];

const HALF_LABELS: ReadonlyArray<{ title: string; months: string }> = [
  { title: '상반기', months: '1~6월' },
  { title: '하반기', months: '7~12월' },
];

function parseWonDigits(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function parseOptionalWonDigits(raw: string): number | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : null;
}

function formatDiffWon(diff: number): string {
  const sign = diff > 0 ? '+' : '-';
  return `${sign}${formatWon(Math.abs(diff))}`;
}

export const CategoryBudgetPeriodSheet: React.FC<
  CategoryBudgetPeriodSheetProps
> = ({
  open,
  onClose,
  yearMonth,
  categories,
  plans,
  focusedCategory,
  onSave,
  onFlushSync,
}) => {
  const { year, month } = useMemo(
    () => parseYearMonthParts(yearMonth),
    [yearMonth]
  );
  const currentQuarterIdx = getQuarterIndexForMonth(month);
  const currentHalfIdx = getHalfIndexForMonth(month);

  const [draftPlans, setDraftPlans] = useState<
    Record<string, CategoryBudgetPeriodPlan>
  >({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!open) return;
    const next: Record<string, CategoryBudgetPeriodPlan> = {};
    for (const { category } of categories) {
      next[category] = sanitizeCategoryBudgetPeriodPlan(plans[category]);
    }
    setDraftPlans(next);
  }, [open, categories, plans]);

  useEffect(() => {
    if (!open || !focusedCategory) return;
    const timer = window.setTimeout(() => {
      const el = cardRefs.current[focusedCategory];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, focusedCategory]);

  const hasAnyNonAnnual = useMemo(
    () =>
      Object.values(draftPlans).some(
        (plan) => plan && plan.mode !== 'annual'
      ),
    [draftPlans]
  );

  const updateCategoryPlan = (
    category: string,
    updater: (prev: CategoryBudgetPeriodPlan) => CategoryBudgetPeriodPlan
  ) => {
    setDraftPlans((prev) => {
      const current = prev[category] || { mode: 'annual' };
      return {
        ...prev,
        [category]: updater(current),
      };
    });
  };

  const handleModeChange = (
    category: string,
    annualBudget: number,
    nextMode: CategoryBudgetPeriodMode
  ) => {
    updateCategoryPlan(category, (prev) => {
      if (nextMode === 'annual') {
        return { mode: 'annual' };
      }
      if (nextMode === 'quarter') {
        return {
          mode: 'quarter',
          quarterBudgets:
            prev.quarterBudgets && prev.quarterBudgets.length === 4
              ? [...prev.quarterBudgets] as [number, number, number, number]
              : buildDefaultQuarterBudgets(annualBudget),
        };
      }
      if (nextMode === 'half_year') {
        return {
          mode: 'half_year',
          halfYearBudgets:
            prev.halfYearBudgets && prev.halfYearBudgets.length === 2
              ? [...prev.halfYearBudgets] as [number, number]
              : buildDefaultHalfYearBudgets(annualBudget),
        };
      }
      if (nextMode === 'monthly') {
        return {
          mode: 'monthly',
          monthlyBudgetOverride:
            typeof prev.monthlyBudgetOverride === 'number'
              ? prev.monthlyBudgetOverride
              : null,
        };
      }
      return {
        mode: 'custom',
        customStartDate: prev.customStartDate || `${year}-01-01`,
        customEndDate: prev.customEndDate || `${year}-12-31`,
        customTargetAmount:
          typeof prev.customTargetAmount === 'number'
            ? prev.customTargetAmount
            : null,
        customLabel: prev.customLabel || '',
      };
    });
  };

  const handleQuarterAmountChange = (
    category: string,
    annualBudget: number,
    qIdx: 0 | 1 | 2 | 3,
    raw: string
  ) => {
    const amount = parseWonDigits(raw);
    updateCategoryPlan(category, (prev) => {
      const base =
        prev.quarterBudgets && prev.quarterBudgets.length === 4
          ? ([...prev.quarterBudgets] as [number, number, number, number])
          : buildDefaultQuarterBudgets(annualBudget);
      base[qIdx] = amount;
      return { ...prev, mode: 'quarter', quarterBudgets: base };
    });
  };

  const handleHalfAmountChange = (
    category: string,
    annualBudget: number,
    hIdx: 0 | 1,
    raw: string
  ) => {
    const amount = parseWonDigits(raw);
    updateCategoryPlan(category, (prev) => {
      const base =
        prev.halfYearBudgets && prev.halfYearBudgets.length === 2
          ? ([...prev.halfYearBudgets] as [number, number])
          : buildDefaultHalfYearBudgets(annualBudget);
      base[hIdx] = amount;
      return { ...prev, mode: 'half_year', halfYearBudgets: base };
    });
  };

  const handleResetAllToAnnual = () => {
    const next: Record<string, CategoryBudgetPeriodPlan> = {};
    for (const { category } of categories) {
      next[category] = { mode: 'annual' };
    }
    setDraftPlans(next);
  };

  const handleComplete = () => {
    const cleaned = sanitizeCategoryBudgetPlansMap(draftPlans) || {};
    onSave(cleaned);
    onClose();
    onFlushSync?.();
  };

  return (
    <TdsDialog
      open={open}
      onClose={onClose}
      title="사역별 예산 기간 설정"
      meta={`${year}년 · 기준 ${month}월`}
      variant="bottom-sheet"
      bodyClassName="flex flex-col flex-1 min-h-0 overflow-hidden"
    >
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-4 space-y-3">
        {categories.map(({ category, annualBudget }) => {
          const plan = draftPlans[category] || { mode: 'annual' };
          const isFocused = focusedCategory === category;

          const quarterBudgets =
            plan.quarterBudgets ?? buildDefaultQuarterBudgets(annualBudget);
          const quarterSum =
            quarterBudgets[0] +
            quarterBudgets[1] +
            quarterBudgets[2] +
            quarterBudgets[3];
          const quarterDiff = quarterSum - annualBudget;

          const halfBudgets =
            plan.halfYearBudgets ?? buildDefaultHalfYearBudgets(annualBudget);
          const halfSum = halfBudgets[0] + halfBudgets[1];
          const halfDiff = halfSum - annualBudget;

          const defaultMonthly = buildDefaultMonthlyBudget(annualBudget);

          return (
            <div
              key={category}
              ref={(el) => {
                cardRefs.current[category] = el;
              }}
              className={`rounded-2xl p-3.5 space-y-3 transition-colors ${
                isFocused
                  ? 'bg-[#F8FBFF] ring-1.5 ring-[#3182F6]/45'
                  : 'bg-[#F9FAFB] ring-1 ring-[#EFF2F5]'
              }`}
            >
              {/* 사역명 + 연간 예산 */}
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[14.5px] font-bold text-[#191F28] break-words [word-break:keep-all] min-w-0">
                  {category}
                </span>
                <span className="text-[12.5px] font-semibold text-[#6B7684] tabular-nums shrink-0 whitespace-nowrap">
                  {annualBudget > 0
                    ? `연간 ${formatWon(annualBudget)}`
                    : '예산 미편성'}
                </span>
              </div>

              {/* 기간 모드 선택 칩 */}
              <div
                role="radiogroup"
                aria-label={`${category} 예산 집행 기간`}
                className="flex flex-wrap gap-1.5"
              >
                {CATEGORY_BUDGET_PERIOD_MODES.map((opt) => {
                  const active = plan.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() =>
                        handleModeChange(category, annualBudget, opt.id)
                      }
                      className={`h-8 px-2.5 rounded-xl text-[12.5px] font-bold transition whitespace-nowrap active:scale-[0.97] ${
                        active
                          ? 'bg-[#191F28] text-white'
                          : 'bg-white text-[#4E5968] ring-1 ring-[#E5E8EB] hover:bg-[#F2F4F6]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* 분기별 배정 예산 입력 */}
              {plan.mode === 'quarter' && (
                <div className="rounded-xl bg-white ring-1 ring-[#E5E8EB] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#4E5968]">
                      분기별 배정 예산
                    </span>
                    {annualBudget > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'quarter',
                            quarterBudgets:
                              buildDefaultQuarterBudgets(annualBudget),
                          }))
                        }
                        className="text-[12px] font-bold text-[#3182F6] hover:text-[#1B64DA] whitespace-nowrap active:scale-[0.97] transition"
                      >
                        균등 배분
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {QUARTER_LABELS.map((qInfo, idx) => {
                      const qIdx = idx as 0 | 1 | 2 | 3;
                      const isCurrent = qIdx === currentQuarterIdx;
                      return (
                        <label
                          key={qInfo.title}
                          className={`rounded-xl px-2.5 py-2 space-y-1 transition ${
                            isCurrent
                              ? 'bg-[#F5F9FF] ring-1 ring-[#3182F6]/40'
                              : 'bg-[#F9FAFB] ring-1 ring-[#EFF2F5]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[11.5px]">
                            <span className="font-bold text-[#333D4B]">
                              {qInfo.title}
                              <span className="ml-1 font-medium text-[#8B95A1]">
                                {qInfo.months}
                              </span>
                            </span>
                            {isCurrent && (
                              <span className="text-[10.5px] font-bold text-[#1B64DA]">
                                현재
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`${category} ${qInfo.title} 배정 예산`}
                              value={formatNumber(quarterBudgets[qIdx])}
                              onChange={(e) =>
                                handleQuarterAmountChange(
                                  category,
                                  annualBudget,
                                  qIdx,
                                  e.target.value
                                )
                              }
                              className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-[#191F28] tabular-nums focus:outline-none"
                            />
                            <span className="text-[12px] font-semibold text-[#6B7684] shrink-0">
                              원
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {annualBudget > 0 && quarterDiff !== 0 ? (
                    <div className="rounded-lg bg-[#FFF8EB] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#B45309] tabular-nums">
                      분기 합계 {formatWon(quarterSum)} · 연간 예산과{' '}
                      {formatDiffWon(quarterDiff)} 차이
                    </div>
                  ) : (
                    <div className="flex justify-end text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                      합계 {formatWon(quarterSum)}
                    </div>
                  )}
                </div>
              )}

              {/* 반기별 배정 예산 입력 */}
              {plan.mode === 'half_year' && (
                <div className="rounded-xl bg-white ring-1 ring-[#E5E8EB] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#4E5968]">
                      반기별 배정 예산
                    </span>
                    {annualBudget > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'half_year',
                            halfYearBudgets:
                              buildDefaultHalfYearBudgets(annualBudget),
                          }))
                        }
                        className="text-[12px] font-bold text-[#3182F6] hover:text-[#1B64DA] whitespace-nowrap active:scale-[0.97] transition"
                      >
                        균등 배분
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {HALF_LABELS.map((hInfo, idx) => {
                      const hIdx = idx as 0 | 1;
                      const isCurrent = hIdx === currentHalfIdx;
                      return (
                        <label
                          key={hInfo.title}
                          className={`rounded-xl px-2.5 py-2 space-y-1 transition ${
                            isCurrent
                              ? 'bg-[#F5F9FF] ring-1 ring-[#3182F6]/40'
                              : 'bg-[#F9FAFB] ring-1 ring-[#EFF2F5]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[11.5px]">
                            <span className="font-bold text-[#333D4B]">
                              {hInfo.title}
                              <span className="ml-1 font-medium text-[#8B95A1]">
                                {hInfo.months}
                              </span>
                            </span>
                            {isCurrent && (
                              <span className="text-[10.5px] font-bold text-[#1B64DA]">
                                현재
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`${category} ${hInfo.title} 배정 예산`}
                              value={formatNumber(halfBudgets[hIdx])}
                              onChange={(e) =>
                                handleHalfAmountChange(
                                  category,
                                  annualBudget,
                                  hIdx,
                                  e.target.value
                                )
                              }
                              className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-[#191F28] tabular-nums focus:outline-none"
                            />
                            <span className="text-[12px] font-semibold text-[#6B7684] shrink-0">
                              원
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {annualBudget > 0 && halfDiff !== 0 ? (
                    <div className="rounded-lg bg-[#FFF8EB] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#B45309] tabular-nums">
                      반기 합계 {formatWon(halfSum)} · 연간 예산과{' '}
                      {formatDiffWon(halfDiff)} 차이
                    </div>
                  ) : (
                    <div className="flex justify-end text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                      합계 {formatWon(halfSum)}
                    </div>
                  )}
                </div>
              )}

              {/* 월간 배정 예산 입력 */}
              {plan.mode === 'monthly' && (
                <div className="rounded-xl bg-white ring-1 ring-[#E5E8EB] p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-[#4E5968]">
                      월 배정 예산
                    </div>
                    {typeof plan.monthlyBudgetOverride === 'number' && (
                      <button
                        type="button"
                        onClick={() =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'monthly',
                            monthlyBudgetOverride: null,
                          }))
                        }
                        className="mt-0.5 text-[11.5px] font-semibold text-[#3182F6] hover:text-[#1B64DA]"
                      >
                        자동(연÷12) 복원
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 rounded-xl bg-[#F9FAFB] ring-1 ring-[#EFF2F5] px-2.5 h-9 w-40 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`${category} 월 배정 예산`}
                      value={
                        typeof plan.monthlyBudgetOverride === 'number'
                          ? formatNumber(plan.monthlyBudgetOverride)
                          : ''
                      }
                      placeholder={formatNumber(defaultMonthly)}
                      onChange={(e) => {
                        const parsed = parseOptionalWonDigits(e.target.value);
                        updateCategoryPlan(category, (prev) => ({
                          ...prev,
                          mode: 'monthly',
                          monthlyBudgetOverride: parsed,
                        }));
                      }}
                      className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-[#191F28] placeholder:text-[#8B95A1] tabular-nums focus:outline-none"
                    />
                    <span className="text-[12px] font-semibold text-[#6B7684] shrink-0">
                      원
                    </span>
                  </div>
                </div>
              )}

              {/* 사용자 지정 기간 입력 */}
              {plan.mode === 'custom' && (
                <div className="rounded-xl bg-white ring-1 ring-[#E5E8EB] p-3 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-bold text-[#4E5968]">
                        시작일
                      </span>
                      <input
                        type="date"
                        aria-label={`${category} 시작일`}
                        value={plan.customStartDate || `${year}-01-01`}
                        onChange={(e) =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'custom',
                            customStartDate: e.target.value,
                          }))
                        }
                        className="w-full h-9 px-2.5 rounded-xl bg-[#F9FAFB] ring-1 ring-[#EFF2F5] text-[12.5px] font-semibold text-[#191F28] tabular-nums focus:bg-white focus:ring-[#3182F6] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-bold text-[#4E5968]">
                        종료일
                      </span>
                      <input
                        type="date"
                        aria-label={`${category} 종료일`}
                        value={plan.customEndDate || `${year}-12-31`}
                        onChange={(e) =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'custom',
                            customEndDate: e.target.value,
                          }))
                        }
                        className="w-full h-9 px-2.5 rounded-xl bg-[#F9FAFB] ring-1 ring-[#EFF2F5] text-[12.5px] font-semibold text-[#191F28] tabular-nums focus:bg-white focus:ring-[#3182F6] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-bold text-[#4E5968]">
                        기간명 (선택)
                      </span>
                      <input
                        type="text"
                        aria-label={`${category} 기간명`}
                        value={plan.customLabel || ''}
                        placeholder="예: 여름수련회"
                        onChange={(e) =>
                          updateCategoryPlan(category, (prev) => ({
                            ...prev,
                            mode: 'custom',
                            customLabel: e.target.value,
                          }))
                        }
                        className="w-full h-9 px-2.5 rounded-xl bg-[#F9FAFB] ring-1 ring-[#EFF2F5] text-[12.5px] font-semibold text-[#191F28] placeholder:text-[#8B95A1] focus:bg-white focus:ring-[#3182F6] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11.5px] font-bold text-[#4E5968]">
                        대상 예산
                      </span>
                      <div className="flex items-center gap-1 h-9 px-2.5 rounded-xl bg-[#F9FAFB] ring-1 ring-[#EFF2F5] focus-within:bg-white focus-within:ring-[#3182F6]">
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`${category} 대상 예산`}
                          value={
                            typeof plan.customTargetAmount === 'number'
                              ? formatNumber(plan.customTargetAmount)
                              : ''
                          }
                          placeholder={formatNumber(annualBudget)}
                          onChange={(e) => {
                            const parsed = parseOptionalWonDigits(
                              e.target.value
                            );
                            updateCategoryPlan(category, (prev) => ({
                              ...prev,
                              mode: 'custom',
                              customTargetAmount: parsed,
                            }));
                          }}
                          className="w-full min-w-0 bg-transparent text-right text-[13px] font-bold text-[#191F28] placeholder:text-[#8B95A1] tabular-nums focus:outline-none"
                        />
                        <span className="text-[12px] font-semibold text-[#6B7684] shrink-0">
                          원
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 하단 고정 액션 바 */}
      <div className="shrink-0 border-t border-[#EFF2F5] bg-white px-4 sm:px-6 py-3 safe-area-bottom flex items-center justify-between gap-2.5">
        {hasAnyNonAnnual ? (
          <button
            type="button"
            onClick={handleResetAllToAnnual}
            className="h-11 px-3.5 rounded-xl bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#4E5968] text-[13px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span>전체 연간 초기화</span>
          </button>
        ) : (
          <div />
        )}

        <button
          type="button"
          onClick={handleComplete}
          className="h-11 px-6 rounded-xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[14.5px] font-bold whitespace-nowrap active:scale-[0.97] transition"
        >
          완료
        </button>
      </div>
    </TdsDialog>
  );
};
