import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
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
  isEqualSplitMatch,
  parseYearMonthParts,
  resolveCategoryPeriodWindow,
  sanitizeCategoryBudgetPeriodPlan,
  sanitizeCategoryBudgetPlansMap,
  scalePeriodBudgetsProportionally,
} from '../utils/categoryBudgetPeriod';
import { formatNumber, formatWon } from '../utils/koreanCurrency';
import { TdsDialog } from './TdsDialog';

export interface BudgetPeriodSheetDetailNode {
  planKey: string;
  label: string;
  annualBudget: number;
}

export interface BudgetPeriodSheetSubNode {
  planKey: string;
  label: string;
  annualBudget: number;
  details: BudgetPeriodSheetDetailNode[];
}

export interface BudgetPeriodSheetCategoryNode {
  planKey: string;
  category: string;
  annualBudget: number;
  subItems: BudgetPeriodSheetSubNode[];
}

interface CategoryBudgetPeriodSheetProps {
  open: boolean;
  onClose: () => void;
  yearMonth: string;
  categories: BudgetPeriodSheetCategoryNode[];
  plans: Record<string, CategoryBudgetPeriodPlan>;
  focusedPlanKey?: string | null;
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
  focusedPlanKey,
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
  const [expandedEditorKey, setExpandedEditorKey] = useState<string | null>(
    null
  );
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!open) return;
    const next: Record<string, CategoryBudgetPeriodPlan> = {};
    for (const [key, val] of Object.entries(plans)) {
      const clean = sanitizeCategoryBudgetPeriodPlan(val);
      if (clean.mode !== 'annual') {
        next[key] = clean;
      }
    }
    setDraftPlans(next);
    setExpandedEditorKey(focusedPlanKey || null);
  }, [open, plans, focusedPlanKey]);

  useEffect(() => {
    if (!open || !focusedPlanKey) return;
    const timer = window.setTimeout(() => {
      const el = rowRefs.current[focusedPlanKey];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 90);
    return () => window.clearTimeout(timer);
  }, [open, focusedPlanKey]);

  const hasAnyNonAnnual = useMemo(
    () =>
      Object.values(draftPlans).some((plan) => plan && plan.mode !== 'annual'),
    [draftPlans]
  );

  const updateNodePlan = (
    planKey: string,
    updater: (prev: CategoryBudgetPeriodPlan) => CategoryBudgetPeriodPlan
  ) => {
    setDraftPlans((prev) => {
      const current = prev[planKey] || { mode: 'annual' };
      const nextPlan = updater(current);
      if (nextPlan.mode === 'annual') {
        const copy = { ...prev };
        delete copy[planKey];
        return copy;
      }
      return {
        ...prev,
        [planKey]: nextPlan,
      };
    });
  };

  const handleModeChange = (
    planKey: string,
    annualBudget: number,
    nextMode: CategoryBudgetPeriodMode
  ) => {
    updateNodePlan(planKey, (prev) => {
      if (nextMode === 'annual') {
        return { mode: 'annual' };
      }
      if (nextMode === 'quarter') {
        if (prev.quarterBudgets && prev.quarterBudgets.length === 4) {
          const matchesDefault = isEqualSplitMatch(
            prev.quarterBudgets,
            buildDefaultQuarterBudgets(annualBudget)
          );
          return matchesDefault
            ? { mode: 'quarter' }
            : {
                mode: 'quarter',
                quarterBudgets: [...prev.quarterBudgets] as [
                  number,
                  number,
                  number,
                  number,
                ],
              };
        }
        return { mode: 'quarter' };
      }
      if (nextMode === 'half_year') {
        if (prev.halfYearBudgets && prev.halfYearBudgets.length === 2) {
          const matchesDefault = isEqualSplitMatch(
            prev.halfYearBudgets,
            buildDefaultHalfYearBudgets(annualBudget)
          );
          return matchesDefault
            ? { mode: 'half_year' }
            : {
                mode: 'half_year',
                halfYearBudgets: [...prev.halfYearBudgets] as [number, number],
              };
        }
        return { mode: 'half_year' };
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
    planKey: string,
    annualBudget: number,
    qIdx: 0 | 1 | 2 | 3,
    raw: string
  ) => {
    const amount = parseWonDigits(raw);
    updateNodePlan(planKey, (prev) => {
      const base =
        prev.quarterBudgets && prev.quarterBudgets.length === 4
          ? ([...prev.quarterBudgets] as [number, number, number, number])
          : buildDefaultQuarterBudgets(annualBudget);
      base[qIdx] = amount;
      const isDefault = isEqualSplitMatch(
        base,
        buildDefaultQuarterBudgets(annualBudget)
      );
      return isDefault
        ? { mode: 'quarter' }
        : { ...prev, mode: 'quarter', quarterBudgets: base };
    });
  };

  const handleHalfAmountChange = (
    planKey: string,
    annualBudget: number,
    hIdx: 0 | 1,
    raw: string
  ) => {
    const amount = parseWonDigits(raw);
    updateNodePlan(planKey, (prev) => {
      const base =
        prev.halfYearBudgets && prev.halfYearBudgets.length === 2
          ? ([...prev.halfYearBudgets] as [number, number])
          : buildDefaultHalfYearBudgets(annualBudget);
      base[hIdx] = amount;
      const isDefault = isEqualSplitMatch(
        base,
        buildDefaultHalfYearBudgets(annualBudget)
      );
      return isDefault
        ? { mode: 'half_year' }
        : { ...prev, mode: 'half_year', halfYearBudgets: base };
    });
  };

  const handleResetAllToAnnual = () => {
    setDraftPlans({});
  };

  const handleComplete = () => {
    const cleaned = sanitizeCategoryBudgetPlansMap(draftPlans) || {};
    onSave(cleaned);
    onClose();
    onFlushSync?.();
  };

  const renderInlineEditor = (
    planKey: string,
    label: string,
    annualBudget: number
  ) => {
    const plan = draftPlans[planKey] || { mode: 'annual' };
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
      <div className="mt-t2 rounded-xl bg-white ring-1 ring-brand-border p-t3 space-y-t3">
        {/* 기간 모드 선택 칩 */}
        <div
          role="radiogroup"
          aria-label={`${label} 예산 집행 기간`}
          className="flex flex-wrap gap-t2"
        >
          {CATEGORY_BUDGET_PERIOD_MODES.map((opt) => {
            const active = plan.mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleModeChange(planKey, annualBudget, opt.id)}
                className={`h-8 px-2.5 rounded-xl text-[12px] font-bold transition whitespace-nowrap active:scale-[0.97] ${
                  active
                    ? 'bg-ink-primary text-white'
                    : 'bg-surface-subtle text-ink-secondary ring-1 ring-line hover:bg-surface-canvas'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* 분기별 배정 예산 입력 */}
        {plan.mode === 'quarter' && (
          <div className="space-y-t2 pt-1">
            <div className="flex items-center justify-between gap-t2">
              <div className="flex items-center gap-t1 min-w-0">
                <span className="text-[12px] font-bold text-ink-secondary">
                  분기별 배정 예산
                </span>
                {!plan.quarterBudgets && (
                  <span className="px-1.5 py-0.5 rounded-md bg-brand-soft text-brand-primary text-[10.5px] font-bold whitespace-nowrap">
                    연간 연동
                  </span>
                )}
              </div>
              {annualBudget > 0 && plan.quarterBudgets && (
                <button
                  type="button"
                  onClick={() =>
                    updateNodePlan(planKey, () => ({
                      mode: 'quarter',
                    }))
                  }
                  className="text-[12px] font-bold text-brand-primary hover:text-brand-primary whitespace-nowrap active:scale-[0.97] transition"
                >
                  균등 배분
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-t2">
              {QUARTER_LABELS.map((qInfo, idx) => {
                const qIdx = idx as 0 | 1 | 2 | 3;
                const isCurrent = qIdx === currentQuarterIdx;
                return (
                  <label
                    key={qInfo.title}
                    className={`rounded-xl px-2.5 py-2 space-y-t1 transition ${
                      isCurrent
                        ? 'bg-brand-soft ring-1 ring-brand-primary/40'
                        : 'bg-surface-subtle ring-1 ring-surface-recessed'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-t1 text-[11.5px]">
                      <span className="font-bold text-ink-secondary">
                        {qInfo.title}
                        <span className="ml-1 font-medium text-ink-subtle">
                          {qInfo.months}
                        </span>
                      </span>
                      {isCurrent && (
                        <span className="text-[10.5px] font-bold text-brand-primary">
                          현재
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-t1">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${label} ${qInfo.title} 배정 예산`}
                        value={formatNumber(quarterBudgets[qIdx])}
                        onChange={(e) =>
                          handleQuarterAmountChange(
                            planKey,
                            annualBudget,
                            qIdx,
                            e.target.value
                          )
                        }
                        className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-ink-primary tabular-nums focus:outline-none"
                      />
                      <span className="text-[12px] font-semibold text-ink-muted shrink-0">
                        원
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            {annualBudget > 0 && quarterDiff !== 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-lg bg-[#FFF8EB] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#B45309] tabular-nums">
                <span>
                  분기 합계 {formatWon(quarterSum)} · 연간 예산과{' '}
                  {formatDiffWon(quarterDiff)} 차이
                </span>
                <div className="flex items-center gap-t2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      updateNodePlan(planKey, () => {
                        const scaled = scalePeriodBudgetsProportionally(
                          quarterBudgets,
                          annualBudget
                        ) as [number, number, number, number];
                        return isEqualSplitMatch(
                          scaled,
                          buildDefaultQuarterBudgets(annualBudget)
                        )
                          ? { mode: 'quarter' }
                          : { mode: 'quarter', quarterBudgets: scaled };
                      })
                    }
                    className="font-bold text-[#92400E] underline whitespace-nowrap"
                  >
                    비례 조정
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateNodePlan(planKey, () => ({ mode: 'quarter' }))
                    }
                    className="font-bold text-brand-primary underline whitespace-nowrap"
                  >
                    균등 배분
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end text-[11.5px] font-semibold text-ink-muted tabular-nums">
                합계 {formatWon(quarterSum)}
              </div>
            )}
          </div>
        )}

        {/* 반기별 배정 예산 입력 */}
        {plan.mode === 'half_year' && (
          <div className="space-y-t2 pt-1">
            <div className="flex items-center justify-between gap-t2">
              <div className="flex items-center gap-t1 min-w-0">
                <span className="text-[12px] font-bold text-ink-secondary">
                  반기별 배정 예산
                </span>
                {!plan.halfYearBudgets && (
                  <span className="px-1.5 py-0.5 rounded-md bg-brand-soft text-brand-primary text-[10.5px] font-bold whitespace-nowrap">
                    연간 연동
                  </span>
                )}
              </div>
              {annualBudget > 0 && plan.halfYearBudgets && (
                <button
                  type="button"
                  onClick={() =>
                    updateNodePlan(planKey, () => ({
                      mode: 'half_year',
                    }))
                  }
                  className="text-[12px] font-bold text-brand-primary hover:text-brand-primary whitespace-nowrap active:scale-[0.97] transition"
                >
                  균등 배분
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-t2">
              {HALF_LABELS.map((hInfo, idx) => {
                const hIdx = idx as 0 | 1;
                const isCurrent = hIdx === currentHalfIdx;
                return (
                  <label
                    key={hInfo.title}
                    className={`rounded-xl px-2.5 py-2 space-y-t1 transition ${
                      isCurrent
                        ? 'bg-brand-soft ring-1 ring-brand-primary/40'
                        : 'bg-surface-subtle ring-1 ring-surface-recessed'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-t1 text-[11.5px]">
                      <span className="font-bold text-ink-secondary">
                        {hInfo.title}
                        <span className="ml-1 font-medium text-ink-subtle">
                          {hInfo.months}
                        </span>
                      </span>
                      {isCurrent && (
                        <span className="text-[10.5px] font-bold text-brand-primary">
                          현재
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-t1">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${label} ${hInfo.title} 배정 예산`}
                        value={formatNumber(halfBudgets[hIdx])}
                        onChange={(e) =>
                          handleHalfAmountChange(
                            planKey,
                            annualBudget,
                            hIdx,
                            e.target.value
                          )
                        }
                        className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-ink-primary tabular-nums focus:outline-none"
                      />
                      <span className="text-[12px] font-semibold text-ink-muted shrink-0">
                        원
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            {annualBudget > 0 && halfDiff !== 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-lg bg-[#FFF8EB] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#B45309] tabular-nums">
                <span>
                  반기 합계 {formatWon(halfSum)} · 연간 예산과{' '}
                  {formatDiffWon(halfDiff)} 차이
                </span>
                <div className="flex items-center gap-t2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      updateNodePlan(planKey, () => {
                        const scaled = scalePeriodBudgetsProportionally(
                          halfBudgets,
                          annualBudget
                        ) as [number, number];
                        return isEqualSplitMatch(
                          scaled,
                          buildDefaultHalfYearBudgets(annualBudget)
                        )
                          ? { mode: 'half_year' }
                          : { mode: 'half_year', halfYearBudgets: scaled };
                      })
                    }
                    className="font-bold text-[#92400E] underline whitespace-nowrap"
                  >
                    비례 조정
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateNodePlan(planKey, () => ({ mode: 'half_year' }))
                    }
                    className="font-bold text-brand-primary underline whitespace-nowrap"
                  >
                    균등 배분
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end text-[11.5px] font-semibold text-ink-muted tabular-nums">
                합계 {formatWon(halfSum)}
              </div>
            )}
          </div>
        )}

        {/* 월간 배정 예산 입력 */}
        {plan.mode === 'monthly' && (
          <div className="flex items-center justify-between gap-t3 pt-1">
            <div className="min-w-0">
              <div className="text-[12px] font-bold text-ink-secondary">
                월 배정 예산
              </div>
              {typeof plan.monthlyBudgetOverride === 'number' && (
                <button
                  type="button"
                  onClick={() =>
                    updateNodePlan(planKey, (prev) => ({
                      ...prev,
                      mode: 'monthly',
                      monthlyBudgetOverride: null,
                    }))
                  }
                  className="mt-0.5 text-[11.5px] font-semibold text-brand-primary hover:text-brand-primary"
                >
                  자동(연÷12) 복원
                </button>
              )}
            </div>
            <div className="flex items-center gap-t2 rounded-xl bg-surface-subtle ring-1 ring-surface-recessed px-2.5 h-9 w-40 shrink-0">
              <input
                type="text"
                inputMode="numeric"
                aria-label={`${label} 월 배정 예산`}
                value={
                  typeof plan.monthlyBudgetOverride === 'number'
                    ? formatNumber(plan.monthlyBudgetOverride)
                    : ''
                }
                placeholder={formatNumber(defaultMonthly)}
                onChange={(e) => {
                  const parsed = parseOptionalWonDigits(e.target.value);
                  updateNodePlan(planKey, (prev) => ({
                    ...prev,
                    mode: 'monthly',
                    monthlyBudgetOverride: parsed,
                  }));
                }}
                className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-bold text-ink-primary placeholder:text-ink-subtle tabular-nums focus:outline-none"
              />
              <span className="text-[12px] font-semibold text-ink-muted shrink-0">
                원
              </span>
            </div>
          </div>
        )}

        {/* 사용자 지정 기간 입력 */}
        {plan.mode === 'custom' && (
          <div className="space-y-t3 pt-1">
            <div className="grid grid-cols-2 gap-t2">
              <label className="space-y-t1">
                <span className="block text-[11.5px] font-bold text-ink-secondary">
                  시작일
                </span>
                <input
                  type="date"
                  aria-label={`${label} 시작일`}
                  value={plan.customStartDate || `${year}-01-01`}
                  onChange={(e) =>
                    updateNodePlan(planKey, (prev) => ({
                      ...prev,
                      mode: 'custom',
                      customStartDate: e.target.value,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-surface-subtle ring-1 ring-surface-recessed text-[12.5px] font-semibold text-ink-primary tabular-nums focus:bg-white focus:ring-brand-primary focus:outline-none"
                />
              </label>
              <label className="space-y-t1">
                <span className="block text-[11.5px] font-bold text-ink-secondary">
                  종료일
                </span>
                <input
                  type="date"
                  aria-label={`${label} 종료일`}
                  value={plan.customEndDate || `${year}-12-31`}
                  onChange={(e) =>
                    updateNodePlan(planKey, (prev) => ({
                      ...prev,
                      mode: 'custom',
                      customEndDate: e.target.value,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-surface-subtle ring-1 ring-surface-recessed text-[12.5px] font-semibold text-ink-primary tabular-nums focus:bg-white focus:ring-brand-primary focus:outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-t2">
              <label className="space-y-t1">
                <span className="block text-[11.5px] font-bold text-ink-secondary">
                  기간명 (선택)
                </span>
                <input
                  type="text"
                  aria-label={`${label} 기간명`}
                  value={plan.customLabel || ''}
                  placeholder="예: 여름수련회"
                  onChange={(e) =>
                    updateNodePlan(planKey, (prev) => ({
                      ...prev,
                      mode: 'custom',
                      customLabel: e.target.value,
                    }))
                  }
                  className="w-full h-9 px-2.5 rounded-xl bg-surface-subtle ring-1 ring-surface-recessed text-[12.5px] font-semibold text-ink-primary placeholder:text-ink-subtle focus:bg-white focus:ring-brand-primary focus:outline-none"
                />
              </label>
              <label className="space-y-t1">
                <span className="block text-[11.5px] font-bold text-ink-secondary">
                  대상 예산
                </span>
                <div className="flex items-center gap-t1 h-9 px-2.5 rounded-xl bg-surface-subtle ring-1 ring-surface-recessed focus-within:bg-white focus-within:ring-brand-primary">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`${label} 대상 예산`}
                    value={
                      typeof plan.customTargetAmount === 'number'
                        ? formatNumber(plan.customTargetAmount)
                        : ''
                    }
                    placeholder={formatNumber(annualBudget)}
                    onChange={(e) => {
                      const parsed = parseOptionalWonDigits(e.target.value);
                      updateNodePlan(planKey, (prev) => ({
                        ...prev,
                        mode: 'custom',
                        customTargetAmount: parsed,
                      }));
                    }}
                    className="w-full min-w-0 bg-transparent text-right text-[13px] font-bold text-ink-primary placeholder:text-ink-subtle tabular-nums focus:outline-none"
                  />
                  <span className="text-[12px] font-semibold text-ink-muted shrink-0">
                    원
                  </span>
                </div>
              </label>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderNodeRow = (params: {
    planKey: string;
    label: string;
    annualBudget: number;
    level: 1 | 2 | 3;
  }) => {
    const { planKey, label, annualBudget, level } = params;
    const plan = draftPlans[planKey];
    const resolved = resolveCategoryPeriodWindow(yearMonth, annualBudget, plan);
    const isExpanded = expandedEditorKey === planKey;
    const isFocused = focusedPlanKey === planKey;

    const titleClass =
      level === 1
        ? 'text-[14px] font-bold text-ink-primary'
        : level === 2
          ? 'text-[13px] font-semibold text-ink-secondary'
          : 'text-[12.5px] font-medium text-ink-secondary';

    return (
      <div
        key={planKey}
        ref={(el) => {
          rowRefs.current[planKey] = el;
        }}
        className={`rounded-xl transition ${
          isExpanded || isFocused ? 'bg-brand-soft/70 px-2 py-1.5 -mx-2' : ''
        }`}
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() =>
            setExpandedEditorKey((prev) => (prev === planKey ? null : planKey))
          }
          className="w-full flex items-center justify-between gap-t2 py-1 text-left active:opacity-80 transition"
        >
          <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-t2 gap-y-0.5">
            <span
              className={`${titleClass} break-words [word-break:keep-all]`}
            >
              {label}
            </span>
            <span className="text-[11.5px] font-medium text-ink-subtle tabular-nums whitespace-nowrap">
              {annualBudget > 0 ? formatWon(annualBudget) : '미편성'}
            </span>
          </div>

          <div className="flex items-center gap-t2 shrink-0">
            <span
              className={`rounded-lg px-2 py-1 text-[11.5px] font-bold leading-none whitespace-nowrap ${
                resolved.isCustomConfigured
                  ? 'bg-brand-soft text-brand-primary'
                  : 'bg-surface-recessed text-ink-secondary'
              }`}
            >
              {resolved.badgeLabel}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-ink-subtle transition-transform duration-150 ${
                isExpanded ? 'rotate-180 text-brand-primary' : ''
              }`}
            />
          </div>
        </button>

        {isExpanded && renderInlineEditor(planKey, label, annualBudget)}
      </div>
    );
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
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-4 space-y-t3">
        {categories.map((catNode) => (
          <div
            key={catNode.planKey}
            className="rounded-2xl bg-surface-subtle ring-1 ring-surface-recessed p-t3 space-y-t2"
          >
            {/* 1차 사역 행 */}
            {renderNodeRow({
              planKey: catNode.planKey,
              label: catNode.category,
              annualBudget: catNode.annualBudget,
              level: 1,
            })}

            {/* 2차 및 3차 하위 사역 행 */}
            {catNode.subItems.length > 0 && (
              <div className="border-t border-surface-recessed pt-2 space-y-t2">
                {catNode.subItems.map((subNode) => (
                  <div key={subNode.planKey} className="space-y-t1">
                    {renderNodeRow({
                      planKey: subNode.planKey,
                      label: subNode.label,
                      annualBudget: subNode.annualBudget,
                      level: 2,
                    })}

                    {subNode.details.length > 0 && (
                      <div className="ml-2.5 pl-2.5 border-l-2 border-line space-y-t1">
                        {subNode.details.map((detailNode) =>
                          renderNodeRow({
                            planKey: detailNode.planKey,
                            label: detailNode.label,
                            annualBudget: detailNode.annualBudget,
                            level: 3,
                          })
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* 하단 고정 액션 바 */}
      <div className="shrink-0 border-t border-surface-recessed bg-white px-4 sm:px-6 py-3 safe-area-bottom flex items-center justify-between gap-t2">
        {hasAnyNonAnnual ? (
          <button
            type="button"
            onClick={handleResetAllToAnnual}
            className="h-11 px-3.5 rounded-xl bg-surface-canvas hover:bg-line text-ink-secondary text-[13px] font-bold inline-flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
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
          className="h-11 px-6 rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[14.5px] font-bold whitespace-nowrap active:scale-[0.97] transition"
        >
          완료
        </button>
      </div>
    </TdsDialog>
  );
};
