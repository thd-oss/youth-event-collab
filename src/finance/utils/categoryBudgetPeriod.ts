import {
  AccountType,
  CategoryBudgetPeriodMode,
  CategoryBudgetPeriodPlan,
  Transaction,
} from '../types/finance';
import type { CategoryBudgetAllocation } from './syncManager';

const MONTHS_PER_YEAR = 12;
const QUARTERS_PER_YEAR = 4;
const HALVES_PER_YEAR = 2;
export const BUDGET_PLAN_KEY_SEP = '::';

export function buildCategoryBudgetPlanKey(category: string): string {
  return category.trim();
}

export function buildSubCategoryBudgetPlanKey(
  category: string,
  subCategory: string
): string {
  return `${category.trim()}${BUDGET_PLAN_KEY_SEP}${subCategory.trim()}`;
}

export function buildDetailCategoryBudgetPlanKey(
  category: string,
  subCategory: string,
  detailCategory: string
): string {
  return `${category.trim()}${BUDGET_PLAN_KEY_SEP}${subCategory.trim()}${BUDGET_PLAN_KEY_SEP}${detailCategory.trim()}`;
}

/** 1차 분류명 변경 시 해당 1차 및 하위 2·3차 기간 설정 키를 일괄 이전 */
export function migrateCategoryBudgetPlanKeysOnCategoryRename(
  plans: Record<string, CategoryBudgetPeriodPlan> | undefined,
  oldCategory: string,
  nextCategory: string
): Record<string, CategoryBudgetPeriodPlan> | undefined {
  if (!plans) return undefined;
  const oldKey = oldCategory.trim();
  const nextKey = nextCategory.trim();
  if (!oldKey || !nextKey || oldKey === nextKey) return plans;

  const oldPrefix = `${oldKey}${BUDGET_PLAN_KEY_SEP}`;
  const nextPrefix = `${nextKey}${BUDGET_PLAN_KEY_SEP}`;
  const migrated: Record<string, CategoryBudgetPeriodPlan> = {};
  let changed = false;

  for (const [key, val] of Object.entries(plans)) {
    if (key === oldKey) {
      changed = true;
      if (!plans[nextKey]) {
        migrated[nextKey] = val;
      }
    } else if (key.startsWith(oldPrefix)) {
      changed = true;
      const targetKey = `${nextPrefix}${key.slice(oldPrefix.length)}`;
      if (!plans[targetKey]) {
        migrated[targetKey] = val;
      }
    } else {
      migrated[key] = val;
    }
  }

  if (!changed) return plans;
  return Object.keys(migrated).length > 0 ? migrated : undefined;
}

/** 2차 분류명 변경 시 해당 2차 및 하위 3차 기간 설정 키를 일괄 이전 */
export function migrateCategoryBudgetPlanKeysOnSubRename(
  plans: Record<string, CategoryBudgetPeriodPlan> | undefined,
  category: string,
  oldSubCategory: string,
  nextSubCategory: string
): Record<string, CategoryBudgetPeriodPlan> | undefined {
  if (!plans) return undefined;
  const oldKey = buildSubCategoryBudgetPlanKey(category, oldSubCategory);
  const nextKey = buildSubCategoryBudgetPlanKey(category, nextSubCategory);
  if (oldKey === nextKey) return plans;

  const oldPrefix = `${oldKey}${BUDGET_PLAN_KEY_SEP}`;
  const nextPrefix = `${nextKey}${BUDGET_PLAN_KEY_SEP}`;
  const migrated: Record<string, CategoryBudgetPeriodPlan> = {};
  let changed = false;

  for (const [key, val] of Object.entries(plans)) {
    if (key === oldKey) {
      changed = true;
      if (!plans[nextKey]) {
        migrated[nextKey] = val;
      }
    } else if (key.startsWith(oldPrefix)) {
      changed = true;
      const targetKey = `${nextPrefix}${key.slice(oldPrefix.length)}`;
      if (!plans[targetKey]) {
        migrated[targetKey] = val;
      }
    } else {
      migrated[key] = val;
    }
  }

  if (!changed) return plans;
  return Object.keys(migrated).length > 0 ? migrated : undefined;
}

export const CATEGORY_BUDGET_PERIOD_MODES: ReadonlyArray<{
  id: CategoryBudgetPeriodMode;
  label: string;
}> = [
  { id: 'annual', label: '연간' },
  { id: 'half_year', label: '반기' },
  { id: 'quarter', label: '분기' },
  { id: 'monthly', label: '월간' },
  { id: 'custom', label: '기간 지정' },
];

const VALID_PERIOD_MODES = new Set<CategoryBudgetPeriodMode>([
  'annual',
  'half_year',
  'quarter',
  'monthly',
  'custom',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function parseYearMonthParts(yearMonth: string): {
  year: number;
  month: number;
} {
  const match = /^(\d{4})-(\d{2})$/.exec((yearMonth || '').trim());
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  const year = Number(match[1]);
  const month = Math.min(12, Math.max(1, Number(match[2])));
  return { year, month };
}

export function getQuarterIndexForMonth(month: number): 0 | 1 | 2 | 3 {
  const clamped = Math.min(12, Math.max(1, Math.floor(month)));
  return Math.floor((clamped - 1) / 3) as 0 | 1 | 2 | 3;
}

export function getHalfIndexForMonth(month: number): 0 | 1 {
  const clamped = Math.min(12, Math.max(1, Math.floor(month)));
  return clamped <= 6 ? 0 : 1;
}

function toSafeNonNegInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num);
}

/** 연간 예산을 4개 분기에 오차 0원(합계 === annualBudget)으로 균등 분할 */
export function buildDefaultQuarterBudgets(
  annualBudget: number
): [number, number, number, number] {
  const total = toSafeNonNegInt(annualBudget, 0);
  const base = Math.floor(total / QUARTERS_PER_YEAR);
  const rem = total - base * QUARTERS_PER_YEAR;
  return [
    base + (rem > 0 ? 1 : 0),
    base + (rem > 1 ? 1 : 0),
    base + (rem > 2 ? 1 : 0),
    base,
  ];
}

/** 연간 예산을 상·하반기 2개 반기에 오차 0원(합계 === annualBudget)으로 균등 분할 */
export function buildDefaultHalfYearBudgets(
  annualBudget: number
): [number, number] {
  const total = toSafeNonNegInt(annualBudget, 0);
  const firstHalf = Math.ceil(total / HALVES_PER_YEAR);
  const secondHalf = total - firstHalf;
  return [firstHalf, secondHalf];
}

export function buildDefaultMonthlyBudget(annualBudget: number): number {
  const total = toSafeNonNegInt(annualBudget, 0);
  return Math.round(total / MONTHS_PER_YEAR);
}

function isValidIsoDate(value?: string): value is string {
  return typeof value === 'string' && ISO_DATE_RE.test(value.trim());
}

function formatCompactDateRange(startDate: string, endDate: string): string {
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDate);
  if (!s || !e) return `${startDate}~${endDate}`;
  const sLabel = `${Number(s[2])}/${Number(s[3])}`;
  const eLabel = `${Number(e[2])}/${Number(e[3])}`;
  return `${sLabel}~${eLabel}`;
}

/**
 * 단일 사역의 기간 계획을 정규화한다.
 * - 기본값('annual') 또는 잘못된 입력은 `{ mode: 'annual' }`로 표준화한다.
 */
export function sanitizeCategoryBudgetPeriodPlan(
  raw: unknown
): CategoryBudgetPeriodPlan {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'annual' };
  }
  const obj = raw as Record<string, unknown>;
  const rawMode = String(obj.mode || 'annual') as CategoryBudgetPeriodMode;
  const mode: CategoryBudgetPeriodMode = VALID_PERIOD_MODES.has(rawMode)
    ? rawMode
    : 'annual';

  if (mode === 'annual') {
    return { mode: 'annual' };
  }

  if (mode === 'quarter') {
    const rawArr = Array.isArray(obj.quarterBudgets)
      ? obj.quarterBudgets
      : undefined;
    if (rawArr && rawArr.length === 4) {
      return {
        mode: 'quarter',
        quarterBudgets: [
          toSafeNonNegInt(rawArr[0], 0),
          toSafeNonNegInt(rawArr[1], 0),
          toSafeNonNegInt(rawArr[2], 0),
          toSafeNonNegInt(rawArr[3], 0),
        ],
      };
    }
    return { mode: 'quarter' };
  }

  if (mode === 'half_year') {
    const rawArr = Array.isArray(obj.halfYearBudgets)
      ? obj.halfYearBudgets
      : undefined;
    if (rawArr && rawArr.length === 2) {
      return {
        mode: 'half_year',
        halfYearBudgets: [
          toSafeNonNegInt(rawArr[0], 0),
          toSafeNonNegInt(rawArr[1], 0),
        ],
      };
    }
    return { mode: 'half_year' };
  }

  if (mode === 'monthly') {
    const override =
      obj.monthlyBudgetOverride === null ||
      obj.monthlyBudgetOverride === undefined ||
      obj.monthlyBudgetOverride === ''
        ? null
        : toSafeNonNegInt(obj.monthlyBudgetOverride, 0);
    return override !== null
      ? { mode: 'monthly', monthlyBudgetOverride: override }
      : { mode: 'monthly' };
  }

  // mode === 'custom'
  const startDate = isValidIsoDate(String(obj.customStartDate || ''))
    ? String(obj.customStartDate).trim()
    : undefined;
  const endDate = isValidIsoDate(String(obj.customEndDate || ''))
    ? String(obj.customEndDate).trim()
    : undefined;
  const customTargetAmount =
    obj.customTargetAmount === null ||
    obj.customTargetAmount === undefined ||
    obj.customTargetAmount === ''
      ? null
      : toSafeNonNegInt(obj.customTargetAmount, 0);
  const customLabel =
    typeof obj.customLabel === 'string' && obj.customLabel.trim()
      ? obj.customLabel.trim()
      : undefined;

  return {
    mode: 'custom',
    ...(startDate ? { customStartDate: startDate } : {}),
    ...(endDate ? { customEndDate: endDate } : {}),
    ...(customTargetAmount !== null ? { customTargetAmount } : {}),
    ...(customLabel ? { customLabel } : {}),
  };
}

/**
 * 저장·직렬화용 맵 정리: 기본값('annual')만 설정된 항목은 생략해 JSON을 간결하게 유지한다.
 */
export function sanitizeCategoryBudgetPlansMap(
  raw: unknown
): Record<string, CategoryBudgetPeriodPlan> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const result: Record<string, CategoryBudgetPeriodPlan> = {};
  for (const [rawKey, rawVal] of Object.entries(
    raw as Record<string, unknown>
  )) {
    const key = rawKey.trim();
    if (!key) continue;
    const clean = sanitizeCategoryBudgetPeriodPlan(rawVal);
    if (clean.mode === 'annual') continue;
    result[key] = clean;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export interface ResolvedCategoryPeriodWindow {
  mode: CategoryBudgetPeriodMode;
  startDate: string;
  endDate: string;
  targetBudget: number;
  /** 연간예산 > 0 이거나 사용자가 명시적으로 기간 예산을 0원으로 설정해 예산 대비 표시가 의미 있는 경우 */
  showBudgetTarget: boolean;
  /** 해당 기간 배정액이 의도적으로 0원인 경우 (예: 수련회 2분기 0원 배정) */
  hasExplicitZeroTarget: boolean;
  /** 카드 좌측 배지 (예: '연간', '2분기', '상반기', '월간', '여름수련회', '7/1~8/31') */
  badgeLabel: string;
  /** 금액 우측 접두어 (예: '연', '2분기', '상반기', '월', '기간') */
  budgetPrefix: string;
  /** 결산서 인쇄용 라벨 (예: '연예산', '2분기 예산', '상반기 예산', '월예산', '여름수련회 예산') */
  printBudgetLabel: string;
  /** 보조 기간 범위 라벨 (예: '1~3월', '7/1~8/31') */
  periodRangeLabel: string;
  /** 기본값('annual')이 아닌 개별 설정이 적용된 상태인지 여부 */
  isCustomConfigured: boolean;
}

export function resolveCategoryPeriodWindow(
  yearMonth: string,
  annualBudget: number,
  rawPlan?: CategoryBudgetPeriodPlan
): ResolvedCategoryPeriodWindow {
  const { year, month } = parseYearMonthParts(yearMonth);
  const safeAnnual = toSafeNonNegInt(annualBudget, 0);
  const plan = sanitizeCategoryBudgetPeriodPlan(rawPlan);

  if (plan.mode === 'quarter') {
    const qIdx = getQuarterIndexForMonth(month);
    const qNum = qIdx + 1;
    const startMonth = qIdx * 3 + 1;
    const endMonth = qIdx * 3 + 3;
    const startDate = `${year}-${pad2(startMonth)}-01`;
    const endDate = `${year}-${pad2(endMonth)}-${pad2(lastDayOfMonth(year, endMonth))}`;
    const quarterBudgets =
      plan.quarterBudgets ?? buildDefaultQuarterBudgets(safeAnnual);
    const targetBudget = toSafeNonNegInt(quarterBudgets[qIdx], 0);
    const hasExplicitZeroTarget = targetBudget === 0 && (safeAnnual > 0 || Boolean(plan.quarterBudgets));

    return {
      mode: 'quarter',
      startDate,
      endDate,
      targetBudget,
      showBudgetTarget: targetBudget > 0 || hasExplicitZeroTarget,
      hasExplicitZeroTarget,
      badgeLabel: `${qNum}분기`,
      budgetPrefix: `${qNum}분기`,
      printBudgetLabel: `${qNum}분기 예산`,
      periodRangeLabel: `${startMonth}~${endMonth}월`,
      isCustomConfigured: true,
    };
  }

  if (plan.mode === 'half_year') {
    const halfIdx = getHalfIndexForMonth(month);
    const isFirst = halfIdx === 0;
    const startDate = isFirst ? `${year}-01-01` : `${year}-07-01`;
    const endDate = isFirst ? `${year}-06-30` : `${year}-12-31`;
    const halfBudgets =
      plan.halfYearBudgets ?? buildDefaultHalfYearBudgets(safeAnnual);
    const targetBudget = toSafeNonNegInt(halfBudgets[halfIdx], 0);
    const hasExplicitZeroTarget = targetBudget === 0 && (safeAnnual > 0 || Boolean(plan.halfYearBudgets));
    const halfLabel = isFirst ? '상반기' : '하반기';

    return {
      mode: 'half_year',
      startDate,
      endDate,
      targetBudget,
      showBudgetTarget: targetBudget > 0 || hasExplicitZeroTarget,
      hasExplicitZeroTarget,
      badgeLabel: halfLabel,
      budgetPrefix: halfLabel,
      printBudgetLabel: `${halfLabel} 예산`,
      periodRangeLabel: isFirst ? '1~6월' : '7~12월',
      isCustomConfigured: true,
    };
  }

  if (plan.mode === 'monthly') {
    const startDate = `${year}-${pad2(month)}-01`;
    const endDate = `${year}-${pad2(month)}-${pad2(lastDayOfMonth(year, month))}`;
    const hasOverride =
      typeof plan.monthlyBudgetOverride === 'number' &&
      Number.isFinite(plan.monthlyBudgetOverride);
    const targetBudget = hasOverride
      ? toSafeNonNegInt(plan.monthlyBudgetOverride, 0)
      : buildDefaultMonthlyBudget(safeAnnual);
    const hasExplicitZeroTarget = targetBudget === 0 && hasOverride;

    return {
      mode: 'monthly',
      startDate,
      endDate,
      targetBudget,
      showBudgetTarget: targetBudget > 0 || hasExplicitZeroTarget,
      hasExplicitZeroTarget,
      badgeLabel: '월간',
      budgetPrefix: '월',
      printBudgetLabel: '월예산',
      periodRangeLabel: `${month}월`,
      isCustomConfigured: true,
    };
  }

  if (plan.mode === 'custom') {
    const rawStart = plan.customStartDate || `${year}-01-01`;
    const rawEnd = plan.customEndDate || `${year}-12-31`;
    const [startDate, endDate] =
      rawStart <= rawEnd ? [rawStart, rawEnd] : [rawEnd, rawStart];
    const hasCustomTarget =
      typeof plan.customTargetAmount === 'number' &&
      Number.isFinite(plan.customTargetAmount);
    const targetBudget = hasCustomTarget
      ? toSafeNonNegInt(plan.customTargetAmount, 0)
      : safeAnnual;
    const hasExplicitZeroTarget = targetBudget === 0 && hasCustomTarget;
    const rangeLabel = formatCompactDateRange(startDate, endDate);
    const customLabel = plan.customLabel?.trim() || '';

    return {
      mode: 'custom',
      startDate,
      endDate,
      targetBudget,
      showBudgetTarget: targetBudget > 0 || hasExplicitZeroTarget,
      hasExplicitZeroTarget,
      badgeLabel: customLabel || rangeLabel,
      budgetPrefix: '기간',
      printBudgetLabel: customLabel ? `${customLabel} 예산` : '기간예산',
      periodRangeLabel: rangeLabel,
      isCustomConfigured: true,
    };
  }

  // 기본값: 'annual' (연간)
  return {
    mode: 'annual',
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    targetBudget: safeAnnual,
    showBudgetTarget: safeAnnual > 0,
    hasExplicitZeroTarget: false,
    badgeLabel: '연간',
    budgetPrefix: '연',
    printBudgetLabel: '연예산',
    periodRangeLabel: `${year}년`,
    isCustomConfigured: false,
  };
}

export interface DetailCategoryExecutionStat {
  planKey: string;
  category: string;
  subCategory: string;
  detailCategory: string;
  annualBudget: number;
  periodSpent: number;
  periodCount: number;
  targetBudget: number;
  rate: number;
  isOverBudget: boolean;
  isUnassignedFallback?: boolean;
  window: ResolvedCategoryPeriodWindow;
}

export interface SubCategoryExecutionStat {
  planKey: string;
  category: string;
  subCategory: string;
  annualBudget: number;
  periodSpent: number;
  periodCount: number;
  targetBudget: number;
  rate: number;
  isOverBudget: boolean;
  isUnassignedFallback?: boolean;
  window: ResolvedCategoryPeriodWindow;
  details: DetailCategoryExecutionStat[];
}

export interface CategoryExecutionStat {
  planKey: string;
  category: string;
  annualBudget: number;
  /** 설정된 대상 기간 내 누적 지출액 */
  periodSpent: number;
  /** 설정된 대상 기간 내 지출 건수 */
  periodCount: number;
  /** 현재 선택 월(yearMonth) 내 지출액 */
  monthSpent: number;
  /** 현재 선택 월(yearMonth) 내 지출 건수 */
  monthCount: number;
  /** 설정된 기간의 목표 예산액 */
  targetBudget: number;
  /** 대상 기간 누적 지출 대비 목표 예산 집행률(%) */
  rate: number;
  /** 목표 예산 초과 여부 */
  isOverBudget: boolean;
  window: ResolvedCategoryPeriodWindow;
  /** 2차 항목 및 하위 3차 세부 내역별 집행 현황 */
  subItems: SubCategoryExecutionStat[];
  /** 하위(2차·3차) 중 개별 기간 설정이 적용된 항목 수 */
  customConfiguredSubCount: number;
}

function summarizeWindowExecution(
  expenses: Transaction[],
  window: ResolvedCategoryPeriodWindow
): {
  periodSpent: number;
  periodCount: number;
  rate: number;
  isOverBudget: boolean;
} {
  let periodSpent = 0;
  let periodCount = 0;
  for (const tx of expenses) {
    if (tx.date >= window.startDate && tx.date <= window.endDate) {
      periodSpent += tx.amount;
      periodCount += 1;
    }
  }
  const isOverBudget =
    (window.targetBudget > 0 && periodSpent > window.targetBudget) ||
    (window.hasExplicitZeroTarget && periodSpent > 0);
  const rate =
    window.targetBudget > 0
      ? Math.round((periodSpent / window.targetBudget) * 100)
      : isOverBudget
        ? 100
        : 0;
  return { periodSpent, periodCount, rate, isOverBudget };
}

export interface ComputeCategoryExecutionArgs {
  yearMonth: string;
  accountFilter: AccountType;
  fiscalYearTransactions: Transaction[];
  categoryAllocations: Record<string, CategoryBudgetAllocation>;
  categoryBudgetPlans?: Record<string, CategoryBudgetPeriodPlan>;
  /** true이면 당월(yearMonth)에 실제 지출이 있는 분류만 반환 (월별 결산서 3번 요약용) */
  onlyCategoriesSpentInMonth?: boolean;
}

export function computeCategoryExecutionStats({
  yearMonth,
  accountFilter,
  fiscalYearTransactions,
  categoryAllocations,
  categoryBudgetPlans,
  onlyCategoriesSpentInMonth = false,
}: ComputeCategoryExecutionArgs): CategoryExecutionStat[] {
  const scopedExpenses = fiscalYearTransactions.filter(
    (tx) =>
      tx.type === 'expense' &&
      (accountFilter === 'all' || tx.account === accountFilter)
  );

  const monthStatsByCat = new Map<string, { count: number; total: number }>();
  const expensesByCat = new Map<string, Transaction[]>();

  for (const tx of scopedExpenses) {
    const cat = tx.category;
    const list = expensesByCat.get(cat);
    if (list) {
      list.push(tx);
    } else {
      expensesByCat.set(cat, [tx]);
    }
    if (tx.date.startsWith(yearMonth)) {
      const prev = monthStatsByCat.get(cat) || { count: 0, total: 0 };
      monthStatsByCat.set(cat, {
        count: prev.count + 1,
        total: prev.total + tx.amount,
      });
    }
  }

  const orderedCategories = onlyCategoriesSpentInMonth
    ? Array.from(monthStatsByCat.keys())
    : Array.from(
        new Set([
          ...Object.keys(categoryAllocations),
          ...Array.from(expensesByCat.keys()),
        ])
      );

  return orderedCategories.map((category) => {
    const allocation = categoryAllocations[category];
    const annualBudget = allocation?.annualBudget || 0;
    const catPlanKey = buildCategoryBudgetPlanKey(category);
    const plan = categoryBudgetPlans?.[catPlanKey];
    const window = resolveCategoryPeriodWindow(yearMonth, annualBudget, plan);

    const catExpenses = expensesByCat.get(category) || [];
    const catExec = summarizeWindowExecution(catExpenses, window);
    const monthInfo = monthStatsByCat.get(category) || { count: 0, total: 0 };

    // 2차 및 3차 세부 항목별 집계 (기본 '연간', 개별 설정이 있는 항목만 해당 설정값 기준)
    const subAllocMap = allocation?.subAllocations || {};
    const txSubNames = new Set<string>();
    const expensesBySub = new Map<string, Transaction[]>();
    const unassignedSubExpenses: Transaction[] = [];

    for (const tx of catExpenses) {
      const sub = (tx.subCategory || '').trim();
      if (!sub) {
        unassignedSubExpenses.push(tx);
        continue;
      }
      txSubNames.add(sub);
      const list = expensesBySub.get(sub);
      if (list) {
        list.push(tx);
      } else {
        expensesBySub.set(sub, [tx]);
      }
    }

    const orderedSubNames = Array.from(
      new Set([
        ...(allocation?.itemNames || []),
        ...Object.keys(subAllocMap),
        ...Array.from(txSubNames),
      ])
    );

    let customConfiguredSubCount = 0;
    const subItems: SubCategoryExecutionStat[] = orderedSubNames.map(
      (subCategory) => {
        const subAlloc = subAllocMap[subCategory];
        const subAnnualBudget = subAlloc?.annualBudget || 0;
        const subPlanKey = buildSubCategoryBudgetPlanKey(category, subCategory);
        const subPlan = categoryBudgetPlans?.[subPlanKey];
        const subWindow = resolveCategoryPeriodWindow(
          yearMonth,
          subAnnualBudget,
          subPlan
        );
        if (subWindow.isCustomConfigured) {
          customConfiguredSubCount += 1;
        }

        const subExpenses = expensesBySub.get(subCategory) || [];
        const subExec = summarizeWindowExecution(subExpenses, subWindow);

        // 3차 세부 내역 집계
        const detailAllocMap = subAlloc?.detailAllocations || {};
        const expensesByDetail = new Map<string, Transaction[]>();
        const unassignedDetailExpenses: Transaction[] = [];
        const txDetailNames = new Set<string>();

        for (const tx of subExpenses) {
          const detail = (tx.detailCategory || '').trim();
          if (!detail) {
            unassignedDetailExpenses.push(tx);
            continue;
          }
          txDetailNames.add(detail);
          const list = expensesByDetail.get(detail);
          if (list) {
            list.push(tx);
          } else {
            expensesByDetail.set(detail, [tx]);
          }
        }

        const orderedDetailNames = Array.from(
          new Set([
            ...(subAlloc?.detailNames || []),
            ...Object.keys(detailAllocMap),
            ...Array.from(txDetailNames),
          ])
        );

        const details: DetailCategoryExecutionStat[] = orderedDetailNames.map(
          (detailCategory) => {
            const detailAlloc = detailAllocMap[detailCategory];
            const detailAnnualBudget = detailAlloc?.annualBudget || 0;
            const detailPlanKey = buildDetailCategoryBudgetPlanKey(
              category,
              subCategory,
              detailCategory
            );
            const detailPlan = categoryBudgetPlans?.[detailPlanKey];
            const detailWindow = resolveCategoryPeriodWindow(
              yearMonth,
              detailAnnualBudget,
              detailPlan
            );
            if (detailWindow.isCustomConfigured) {
              customConfiguredSubCount += 1;
            }
            const detailExpenses = expensesByDetail.get(detailCategory) || [];
            const detailExec = summarizeWindowExecution(
              detailExpenses,
              detailWindow
            );

            return {
              planKey: detailPlanKey,
              category,
              subCategory,
              detailCategory,
              annualBudget: detailAnnualBudget,
              periodSpent: detailExec.periodSpent,
              periodCount: detailExec.periodCount,
              targetBudget: detailWindow.targetBudget,
              rate: detailExec.rate,
              isOverBudget: detailExec.isOverBudget,
              window: detailWindow,
            };
          }
        );

        // 3차 항목이 존재하는데 3차 분류를 비워둔 거래가 있을 때만 합계 정합용 미지정 행 추가
        if (details.length > 0 && unassignedDetailExpenses.length > 0) {
          const fallbackExec = summarizeWindowExecution(
            unassignedDetailExpenses,
            subWindow
          );
          if (fallbackExec.periodSpent > 0) {
            details.push({
              planKey: `${subPlanKey}${BUDGET_PLAN_KEY_SEP}__unassigned`,
              category,
              subCategory,
              detailCategory: '세부 미지정',
              annualBudget: 0,
              periodSpent: fallbackExec.periodSpent,
              periodCount: fallbackExec.periodCount,
              targetBudget: 0,
              rate: 0,
              isOverBudget: false,
              isUnassignedFallback: true,
              window: resolveCategoryPeriodWindow(yearMonth, 0, undefined),
            });
          }
        }

        return {
          planKey: subPlanKey,
          category,
          subCategory,
          annualBudget: subAnnualBudget,
          periodSpent: subExec.periodSpent,
          periodCount: subExec.periodCount,
          targetBudget: subWindow.targetBudget,
          rate: subExec.rate,
          isOverBudget: subExec.isOverBudget,
          window: subWindow,
          details,
        };
      }
    );

    // 2차 분류가 비어 있는 지출이 있을 때만 합계 정합용 미지정 행 추가
    if (unassignedSubExpenses.length > 0) {
      const fallbackExec = summarizeWindowExecution(
        unassignedSubExpenses,
        window
      );
      if (fallbackExec.periodSpent > 0) {
        subItems.push({
          planKey: `${catPlanKey}${BUDGET_PLAN_KEY_SEP}__unassigned`,
          category,
          subCategory: '기타 · 분류 미지정',
          annualBudget: 0,
          periodSpent: fallbackExec.periodSpent,
          periodCount: fallbackExec.periodCount,
          targetBudget: 0,
          rate: 0,
          isOverBudget: false,
          isUnassignedFallback: true,
          window: resolveCategoryPeriodWindow(yearMonth, 0, undefined),
          details: [],
        });
      }
    }

    return {
      planKey: catPlanKey,
      category,
      annualBudget,
      periodSpent: catExec.periodSpent,
      periodCount: catExec.periodCount,
      monthSpent: monthInfo.total,
      monthCount: monthInfo.count,
      targetBudget: window.targetBudget,
      rate: catExec.rate,
      isOverBudget: catExec.isOverBudget,
      window,
      subItems,
      customConfiguredSubCount,
    };
  });
}
