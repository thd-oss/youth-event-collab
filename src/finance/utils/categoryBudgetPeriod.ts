import {
  AccountType,
  BudgetDocument,
  BudgetLineItem,
  CategoryBudgetPeriodMode,
  CategoryBudgetPeriodPlan,
  Transaction,
} from '../types/finance';
import { computeAnnualChurchSupportSummary } from './annualBudgetChurchPreset';
import { formatNumber } from './koreanCurrency';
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

/** 두 숫자 배열이 완전히 동일한지 비교 */
export function isEqualSplitMatch(
  arr: readonly number[] | undefined,
  target: readonly number[]
): boolean {
  if (!arr || arr.length !== target.length) return false;
  return arr.every((v, i) => toSafeNonNegInt(v, 0) === toSafeNonNegInt(target[i], 0));
}

/** 레거시 균등 분할 배열 여부 판별 (모든 구간 동일 또는 합계의 기본 균등 분할과 일치) */
export function isLegacyUniformArray(
  arr: readonly number[] | undefined
): boolean {
  if (!arr || arr.length < 2) return false;
  const safe = arr.map((v) => toSafeNonNegInt(v, 0));
  if (safe.every((v) => v === safe[0])) return true;
  const sum = safe.reduce((acc, v) => acc + v, 0);
  if (sum === 0) return true;
  if (safe.length === QUARTERS_PER_YEAR) {
    return isEqualSplitMatch(safe, buildDefaultQuarterBudgets(sum));
  }
  if (safe.length === HALVES_PER_YEAR) {
    return isEqualSplitMatch(safe, buildDefaultHalfYearBudgets(sum));
  }
  return false;
}

/** 수동 차등 배분 배열의 비율을 유지한 채 새 연간 예산(오차 0원)으로 비례 재배분 */
export function scalePeriodBudgetsProportionally(
  prevBudgets: readonly number[],
  nextAnnual: number
): number[] {
  const len = prevBudgets.length;
  const target = toSafeNonNegInt(nextAnnual, 0);
  if (len === 0) return [];
  if (target === 0) return new Array<number>(len).fill(0);

  const safePrev = prevBudgets.map((v) => toSafeNonNegInt(v, 0));
  const prevSum = safePrev.reduce((acc, v) => acc + v, 0);
  if (prevSum <= 0) {
    if (len === QUARTERS_PER_YEAR) return [...buildDefaultQuarterBudgets(target)];
    if (len === HALVES_PER_YEAR) return [...buildDefaultHalfYearBudgets(target)];
    const base = Math.floor(target / len);
    const rem = target - base * len;
    return Array.from({ length: len }, (_, i) => base + (i < rem ? 1 : 0));
  }

  const unit = target >= 1000 && target % 1000 === 0 ? 1000 : 1;
  const rawShares = safePrev.map((v) => (v / prevSum) * target);
  const scaled = rawShares.map((v) =>
    unit === 1000 ? Math.round(v / 1000) * 1000 : Math.round(v)
  );
  const diff = target - scaled.reduce((acc, v) => acc + v, 0);
  if (diff !== 0) {
    let anchorIdx = 0;
    let maxVal = -1;
    for (let i = 0; i < rawShares.length; i += 1) {
      if (rawShares[i] > maxVal) {
        maxVal = rawShares[i];
        anchorIdx = i;
      }
    }
    const candidate = scaled[anchorIdx] + diff;
    if (candidate >= 0) {
      scaled[anchorIdx] = candidate;
    } else {
      let remaining = diff;
      for (let i = 0; i < scaled.length && remaining !== 0; i += 1) {
        const next = Math.max(0, scaled[i] + remaining);
        remaining -= next - scaled[i];
        scaled[i] = next;
      }
    }
  }
  return scaled;
}

export interface AnnualBudgetPlanTreeDetailNode {
  planKey: string;
  label: string;
  annualBudget: number;
}

export interface AnnualBudgetPlanTreeSubNode {
  planKey: string;
  label: string;
  annualBudget: number;
  details: AnnualBudgetPlanTreeDetailNode[];
}

export interface AnnualBudgetPlanTreeCategoryNode {
  planKey: string;
  category: string;
  annualBudget: number;
  subItems: AnnualBudgetPlanTreeSubNode[];
}

interface ItemDerivedKeys {
  category: string;
  subLabel: string;
  detailLabel: string;
  catKey: string;
  subKey: string | null;
  detailKey: string | null;
  amount: number;
}

function deriveBudgetItemPlanKeys(items: BudgetLineItem[]): {
  byItemId: Map<string, ItemDerivedKeys>;
  totals: Map<string, number>;
  tree: AnnualBudgetPlanTreeCategoryNode[];
} {
  const subItemCounts = new Map<string, number>();
  for (const item of items) {
    if (item.entryType === 'income') continue;
    const cat = item.category.trim();
    if (!cat) continue;
    const subLabel =
      item.subCategory?.trim() ||
      item.detailCategory?.trim() ||
      item.itemName.trim();
    if (!subLabel) continue;
    const key = `${cat}${BUDGET_PLAN_KEY_SEP}${subLabel}`;
    subItemCounts.set(key, (subItemCounts.get(key) || 0) + 1);
  }

  const byItemId = new Map<string, ItemDerivedKeys>();
  const totals = new Map<string, number>();
  const catOrder: string[] = [];
  const catMap = new Map<
    string,
    {
      node: AnnualBudgetPlanTreeCategoryNode;
      subOrder: string[];
      subMap: Map<
        string,
        {
          node: AnnualBudgetPlanTreeSubNode;
          detailOrder: string[];
          detailMap: Map<string, AnnualBudgetPlanTreeDetailNode>;
        }
      >;
    }
  >();

  for (const item of items) {
    if (item.entryType === 'income') continue;
    const category = item.category.trim();
    if (!category) continue;
    const amount = item.isTbd ? 0 : toSafeNonNegInt(item.amount, 0);
    const catKey = buildCategoryBudgetPlanKey(category);

    let catEntry = catMap.get(category);
    if (!catEntry) {
      catOrder.push(category);
      catEntry = {
        node: { planKey: catKey, category, annualBudget: 0, subItems: [] },
        subOrder: [],
        subMap: new Map(),
      };
      catMap.set(category, catEntry);
    }
    catEntry.node.annualBudget += amount;
    totals.set(catKey, (totals.get(catKey) || 0) + amount);

    const subLabel =
      item.subCategory?.trim() ||
      item.detailCategory?.trim() ||
      item.itemName.trim();
    let subKey: string | null = null;
    let detailLabel = '';
    let detailKey: string | null = null;

    if (subLabel) {
      subKey = buildSubCategoryBudgetPlanKey(category, subLabel);
      let subEntry = catEntry.subMap.get(subLabel);
      if (!subEntry) {
        catEntry.subOrder.push(subLabel);
        subEntry = {
          node: { planKey: subKey, label: subLabel, annualBudget: 0, details: [] },
          detailOrder: [],
          detailMap: new Map(),
        };
        catEntry.subMap.set(subLabel, subEntry);
      }
      subEntry.node.annualBudget += amount;
      totals.set(subKey, (totals.get(subKey) || 0) + amount);

      const subGroupCount = subItemCounts.get(subKey) || 0;
      const explicitDetail = item.detailCategory?.trim() || '';
      const fallbackDetail =
        !explicitDetail &&
        subGroupCount > 1 &&
        item.itemName.trim() &&
        item.itemName.trim() !== subLabel
          ? item.itemName.trim()
          : '';
      detailLabel = explicitDetail || fallbackDetail;

      if (detailLabel) {
        detailKey = buildDetailCategoryBudgetPlanKey(
          category,
          subLabel,
          detailLabel
        );
        let detailNode = subEntry.detailMap.get(detailLabel);
        if (!detailNode) {
          subEntry.detailOrder.push(detailLabel);
          detailNode = {
            planKey: detailKey,
            label: detailLabel,
            annualBudget: 0,
          };
          subEntry.detailMap.set(detailLabel, detailNode);
        }
        detailNode.annualBudget += amount;
        totals.set(detailKey, (totals.get(detailKey) || 0) + amount);
      }
    }

    if (item.id) {
      byItemId.set(item.id, {
        category,
        subLabel,
        detailLabel,
        catKey,
        subKey,
        detailKey,
        amount,
      });
    }
  }

  const tree: AnnualBudgetPlanTreeCategoryNode[] = catOrder.map((cat) => {
    const catEntry = catMap.get(cat)!;
    const subItems = catEntry.subOrder.map((sub) => {
      const subEntry = catEntry.subMap.get(sub)!;
      const details = subEntry.detailOrder.map(
        (det) => subEntry.detailMap.get(det)!
      );
      return { ...subEntry.node, details };
    });
    return { ...catEntry.node, subItems };
  });

  return { byItemId, totals, tree };
}

/**
 * 연간 예산안 지출 항목에서 syncManager.categoryAllocations와 동일한 키 규칙으로
 * 1~3차 연간 합계 맵과 기간 설정 시트용 트리를 파생한다.
 */
export function collectAnnualBudgetPlanTargets(items: BudgetLineItem[]): {
  totals: Map<string, number>;
  tree: AnnualBudgetPlanTreeCategoryNode[];
} {
  const { totals, tree } = deriveBudgetItemPlanKeys(items);
  return { totals, tree };
}

/**
 * 예산안 항목 변경 시 세부 기간 계획(categoryBudgetPlans)을 구조적으로 자동 조정한다.
 * - 동일 ID 항목의 3차·2차 분류명 변경 시 키 자동 이전
 * - 삭제되거나 연간 합계가 0원/추후책정인 키 자동 제거
 * - 균등 배분(과거 균등·레거시 동일값 배열)은 고정 배열 제거 후 연간 예산 동적 추종
 * - 수동 차등 배분(구간별 값이 서로 다른 경우)은 덮어쓰지 않고 보존
 */
export function reconcileCategoryBudgetPlansWithBudgetItems(
  prevItems: BudgetLineItem[],
  nextItems: BudgetLineItem[],
  prevPlans: Record<string, CategoryBudgetPeriodPlan> | undefined
): Record<string, CategoryBudgetPeriodPlan> | undefined {
  if (!prevPlans || Object.keys(prevPlans).length === 0) return undefined;

  const prevDerived = deriveBudgetItemPlanKeys(prevItems);
  const nextDerived = deriveBudgetItemPlanKeys(nextItems);

  // 1) 동일 ID 항목의 키 변경 추적(2·3차 분류명 변경 자동 이전)
  const renamedPlans: Record<string, CategoryBudgetPeriodPlan> = {
    ...prevPlans,
  };
  for (const [itemId, nextInfo] of nextDerived.byItemId.entries()) {
    const prevInfo = prevDerived.byItemId.get(itemId);
    if (!prevInfo) continue;

    if (
      prevInfo.detailKey &&
      nextInfo.detailKey &&
      prevInfo.detailKey !== nextInfo.detailKey &&
      renamedPlans[prevInfo.detailKey] &&
      !nextDerived.totals.has(prevInfo.detailKey) &&
      !renamedPlans[nextInfo.detailKey]
    ) {
      renamedPlans[nextInfo.detailKey] = renamedPlans[prevInfo.detailKey];
      delete renamedPlans[prevInfo.detailKey];
    }

    if (
      prevInfo.subKey &&
      nextInfo.subKey &&
      prevInfo.subKey !== nextInfo.subKey &&
      renamedPlans[prevInfo.subKey] &&
      !nextDerived.totals.has(prevInfo.subKey) &&
      !renamedPlans[nextInfo.subKey]
    ) {
      renamedPlans[nextInfo.subKey] = renamedPlans[prevInfo.subKey];
      delete renamedPlans[prevInfo.subKey];
    }
  }

  // 2) 키별 0원·고아 정리 및 균등 배분 동적 파생 전환
  const result: Record<string, CategoryBudgetPeriodPlan> = {};
  for (const [planKey, rawPlan] of Object.entries(renamedPlans)) {
    if (!nextDerived.totals.has(planKey)) continue;
    const nextAnnual = nextDerived.totals.get(planKey) ?? 0;
    if (nextAnnual <= 0) continue;

    const prevAnnual = prevDerived.totals.get(planKey) ?? 0;
    const plan = sanitizeCategoryBudgetPeriodPlan(rawPlan);
    if (plan.mode === 'annual') continue;

    if (plan.mode === 'quarter') {
      if (plan.quarterBudgets) {
        const shouldDynamic =
          isEqualSplitMatch(
            plan.quarterBudgets,
            buildDefaultQuarterBudgets(prevAnnual)
          ) ||
          isEqualSplitMatch(
            plan.quarterBudgets,
            buildDefaultQuarterBudgets(nextAnnual)
          ) ||
          isLegacyUniformArray(plan.quarterBudgets);
        result[planKey] = shouldDynamic
          ? { mode: 'quarter' }
          : { mode: 'quarter', quarterBudgets: plan.quarterBudgets };
      } else {
        result[planKey] = { mode: 'quarter' };
      }
      continue;
    }

    if (plan.mode === 'half_year') {
      if (plan.halfYearBudgets) {
        const shouldDynamic =
          isEqualSplitMatch(
            plan.halfYearBudgets,
            buildDefaultHalfYearBudgets(prevAnnual)
          ) ||
          isEqualSplitMatch(
            plan.halfYearBudgets,
            buildDefaultHalfYearBudgets(nextAnnual)
          ) ||
          isLegacyUniformArray(plan.halfYearBudgets);
        result[planKey] = shouldDynamic
          ? { mode: 'half_year' }
          : { mode: 'half_year', halfYearBudgets: plan.halfYearBudgets };
      } else {
        result[planKey] = { mode: 'half_year' };
      }
      continue;
    }

    if (plan.mode === 'monthly') {
      if (
        typeof plan.monthlyBudgetOverride === 'number' &&
        (plan.monthlyBudgetOverride === buildDefaultMonthlyBudget(prevAnnual) ||
          plan.monthlyBudgetOverride === buildDefaultMonthlyBudget(nextAnnual))
      ) {
        result[planKey] = { mode: 'monthly' };
      } else {
        result[planKey] = plan;
      }
      continue;
    }

    // custom
    if (
      typeof plan.customTargetAmount === 'number' &&
      plan.customTargetAmount === nextAnnual
    ) {
      const { customTargetAmount: _drop, ...rest } = plan;
      result[planKey] = rest;
    } else {
      result[planKey] = plan;
    }
  }

  return sanitizeCategoryBudgetPlansMap(result);
}

export interface BudgetPeriodConsistencyIssue {
  planKey: string;
  label: string;
  mode: CategoryBudgetPeriodMode;
  annualBudget: number;
  configuredTotal: number;
  diff: number;
  isOrphan: boolean;
  isLegacyUniform: boolean;
}

export interface BudgetSupportConsistencyIssue {
  field: 'retreatSupport' | 'monthlySupport' | 'retreatNote' | 'monthlyNote';
  label: string;
  detail: string;
}

export interface BudgetConsistencyAudit {
  periodIssues: BudgetPeriodConsistencyIssue[];
  supportIssues: BudgetSupportConsistencyIssue[];
  totalIssueCount: number;
}

function planKeyDisplayLabel(planKey: string): string {
  const parts = planKey.split(BUDGET_PLAN_KEY_SEP).filter(Boolean);
  return parts[parts.length - 1] || planKey;
}

/**
 * 연간 예산안의 세부 기간 계획(categoryBudgetPlans)과 하단 교회 지원 요청(churchSupportPlan)
 * 수동 오버라이드가 최신 예산 항목 합계와 어긋나는지 통합 감사한다.
 */
export function auditBudgetConsistency(
  doc: BudgetDocument
): BudgetConsistencyAudit {
  const { totals } = collectAnnualBudgetPlanTargets(doc.items);
  const plans = doc.categoryBudgetPlans || {};
  const periodIssues: BudgetPeriodConsistencyIssue[] = [];

  for (const [planKey, rawPlan] of Object.entries(plans)) {
    const plan = sanitizeCategoryBudgetPeriodPlan(rawPlan);
    if (plan.mode === 'annual') continue;

    const isOrphan = !totals.has(planKey);
    const annualBudget = isOrphan ? 0 : totals.get(planKey) ?? 0;
    const label = planKeyDisplayLabel(planKey);

    if (plan.mode === 'quarter') {
      if (isOrphan || annualBudget <= 0) {
        const configuredTotal = plan.quarterBudgets
          ? plan.quarterBudgets.reduce((s, v) => s + v, 0)
          : 0;
        periodIssues.push({
          planKey,
          label,
          mode: 'quarter',
          annualBudget,
          configuredTotal,
          diff: configuredTotal - annualBudget,
          isOrphan,
          isLegacyUniform: isLegacyUniformArray(plan.quarterBudgets),
        });
      } else if (plan.quarterBudgets) {
        const sum = plan.quarterBudgets.reduce((s, v) => s + v, 0);
        if (sum !== annualBudget) {
          periodIssues.push({
            planKey,
            label,
            mode: 'quarter',
            annualBudget,
            configuredTotal: sum,
            diff: sum - annualBudget,
            isOrphan: false,
            isLegacyUniform: isLegacyUniformArray(plan.quarterBudgets),
          });
        }
      }
      continue;
    }

    if (plan.mode === 'half_year') {
      if (isOrphan || annualBudget <= 0) {
        const configuredTotal = plan.halfYearBudgets
          ? plan.halfYearBudgets.reduce((s, v) => s + v, 0)
          : 0;
        periodIssues.push({
          planKey,
          label,
          mode: 'half_year',
          annualBudget,
          configuredTotal,
          diff: configuredTotal - annualBudget,
          isOrphan,
          isLegacyUniform: isLegacyUniformArray(plan.halfYearBudgets),
        });
      } else if (plan.halfYearBudgets) {
        const sum = plan.halfYearBudgets.reduce((s, v) => s + v, 0);
        if (sum !== annualBudget) {
          periodIssues.push({
            planKey,
            label,
            mode: 'half_year',
            annualBudget,
            configuredTotal: sum,
            diff: sum - annualBudget,
            isOrphan: false,
            isLegacyUniform: isLegacyUniformArray(plan.halfYearBudgets),
          });
        }
      }
      continue;
    }

    if (plan.mode === 'monthly') {
      if (isOrphan || annualBudget <= 0) {
        const configuredTotal =
          typeof plan.monthlyBudgetOverride === 'number'
            ? plan.monthlyBudgetOverride * MONTHS_PER_YEAR
            : 0;
        periodIssues.push({
          planKey,
          label,
          mode: 'monthly',
          annualBudget,
          configuredTotal,
          diff: configuredTotal - annualBudget,
          isOrphan,
          isLegacyUniform: false,
        });
      } else if (
        typeof plan.monthlyBudgetOverride === 'number' &&
        Math.abs(plan.monthlyBudgetOverride * MONTHS_PER_YEAR - annualBudget) >=
          MONTHS_PER_YEAR
      ) {
        const total = plan.monthlyBudgetOverride * MONTHS_PER_YEAR;
        periodIssues.push({
          planKey,
          label,
          mode: 'monthly',
          annualBudget,
          configuredTotal: total,
          diff: total - annualBudget,
          isOrphan: false,
          isLegacyUniform: false,
        });
      }
      continue;
    }

    // custom
    if (isOrphan || annualBudget <= 0) {
      const configuredTotal =
        typeof plan.customTargetAmount === 'number'
          ? plan.customTargetAmount
          : 0;
      periodIssues.push({
        planKey,
        label,
        mode: 'custom',
        annualBudget,
        configuredTotal,
        diff: configuredTotal - annualBudget,
        isOrphan,
        isLegacyUniform: false,
      });
    } else if (
      typeof plan.customTargetAmount === 'number' &&
      plan.customTargetAmount !== annualBudget
    ) {
      periodIssues.push({
        planKey,
        label,
        mode: 'custom',
        annualBudget,
        configuredTotal: plan.customTargetAmount,
        diff: plan.customTargetAmount - annualBudget,
        isOrphan: false,
        isLegacyUniform: false,
      });
    }
  }

  // 하단 교회 지원 요청 금액(churchSupportPlan) 수동 오버라이드 정합성 점검
  const supportIssues: BudgetSupportConsistencyIssue[] = [];
  const supportPlan = doc.churchSupportPlan;
  if (supportPlan) {
    const summary = computeAnnualChurchSupportSummary(doc);
    if (
      typeof supportPlan.retreatSupportOverride === 'number' &&
      Number.isFinite(supportPlan.retreatSupportOverride) &&
      Math.round(supportPlan.retreatSupportOverride) !==
        summary.autoRetreatSupport
    ) {
      supportIssues.push({
        field: 'retreatSupport',
        label: '수련회 지원 금액',
        detail: `수동 ${formatNumber(supportPlan.retreatSupportOverride)}원 ≠ 자동 ${formatNumber(summary.autoRetreatSupport)}원`,
      });
    }

    if (
      typeof supportPlan.monthlySupportOverride === 'number' &&
      Number.isFinite(supportPlan.monthlySupportOverride) &&
      Math.round(supportPlan.monthlySupportOverride) !==
        summary.autoMonthlySupport
    ) {
      supportIssues.push({
        field: 'monthlySupport',
        label: '월별 사역 지원 금액',
        detail: `수동 ${formatNumber(supportPlan.monthlySupportOverride)}원 ≠ 자동 ${formatNumber(summary.autoMonthlySupport)}원`,
      });
    }

    const retreatNote = supportPlan.retreatNoteOverride?.trim() || '';
    const autoRetreatText = summary.autoRetreatLines.join('\n').trim();
    if (retreatNote && autoRetreatText && retreatNote !== autoRetreatText) {
      const hasLatestRetreatSupport = retreatNote.includes(
        formatNumber(summary.retreatSupport)
      );
      const hasLatestRetreatExpense = retreatNote.includes(
        formatNumber(summary.retreatExpense)
      );
      if (!hasLatestRetreatSupport && !hasLatestRetreatExpense) {
        supportIssues.push({
          field: 'retreatNote',
          label: '수련회 지원 본문',
          detail: '직접 편집 본문에 최신 수련회 금액이 반영되지 않았습니다.',
        });
      }
    }

    const monthlyNote = supportPlan.monthlyNoteOverride?.trim() || '';
    const autoMonthlyText = summary.autoMonthlyNote.trim();
    if (monthlyNote && autoMonthlyText && monthlyNote !== autoMonthlyText) {
      const hasLatestMonthlySupport = monthlyNote.includes(
        formatNumber(summary.monthlySupport)
      );
      const hasLatestTotalExpense = monthlyNote.includes(
        formatNumber(summary.totalExpense)
      );
      if (!hasLatestMonthlySupport || !hasLatestTotalExpense) {
        supportIssues.push({
          field: 'monthlyNote',
          label: '월별 사역 지원 본문',
          detail: '직접 편집 본문의 총계 또는 지원 금액이 최신 항목과 다릅니다.',
        });
      }
    }
  }

  return {
    periodIssues,
    supportIssues,
    totalIssueCount: periodIssues.length + supportIssues.length,
  };
}

/**
 * 1클릭 일괄 정리:
 * - 고아 키 및 0원·추후책정 항목 제거
 * - 레거시 균등 배열은 동적 균등(연간 연동)으로 전환
 * - 수동 차등 배분 불일치는 strategy('proportional' | 'equal')에 따라 합계 일치
 */
export function fixAutoReconcilablePeriodPlans(
  doc: BudgetDocument,
  strategy: 'proportional' | 'equal' = 'proportional'
): Record<string, CategoryBudgetPeriodPlan> | undefined {
  const plans = doc.categoryBudgetPlans;
  if (!plans || Object.keys(plans).length === 0) return undefined;

  const { totals } = collectAnnualBudgetPlanTargets(doc.items);
  const next: Record<string, CategoryBudgetPeriodPlan> = {};

  for (const [planKey, rawPlan] of Object.entries(plans)) {
    if (!totals.has(planKey)) continue;
    const annualBudget = totals.get(planKey) ?? 0;
    if (annualBudget <= 0) continue;

    const plan = sanitizeCategoryBudgetPeriodPlan(rawPlan);
    if (plan.mode === 'annual') continue;

    if (plan.mode === 'quarter') {
      if (!plan.quarterBudgets) {
        next[planKey] = { mode: 'quarter' };
      } else {
        const sum = plan.quarterBudgets.reduce((s, v) => s + v, 0);
        if (sum === annualBudget && !isLegacyUniformArray(plan.quarterBudgets)) {
          next[planKey] = plan;
        } else if (
          strategy === 'equal' ||
          isLegacyUniformArray(plan.quarterBudgets)
        ) {
          next[planKey] = { mode: 'quarter' };
        } else {
          const scaled = scalePeriodBudgetsProportionally(
            plan.quarterBudgets,
            annualBudget
          ) as [number, number, number, number];
          next[planKey] = isLegacyUniformArray(scaled)
            ? { mode: 'quarter' }
            : { mode: 'quarter', quarterBudgets: scaled };
        }
      }
      continue;
    }

    if (plan.mode === 'half_year') {
      if (!plan.halfYearBudgets) {
        next[planKey] = { mode: 'half_year' };
      } else {
        const sum = plan.halfYearBudgets.reduce((s, v) => s + v, 0);
        if (sum === annualBudget && !isLegacyUniformArray(plan.halfYearBudgets)) {
          next[planKey] = plan;
        } else if (
          strategy === 'equal' ||
          isLegacyUniformArray(plan.halfYearBudgets)
        ) {
          next[planKey] = { mode: 'half_year' };
        } else {
          const scaled = scalePeriodBudgetsProportionally(
            plan.halfYearBudgets,
            annualBudget
          ) as [number, number];
          next[planKey] = isLegacyUniformArray(scaled)
            ? { mode: 'half_year' }
            : { mode: 'half_year', halfYearBudgets: scaled };
        }
      }
      continue;
    }

    if (plan.mode === 'monthly') {
      next[planKey] = { mode: 'monthly' };
      continue;
    }

    // custom
    const { customTargetAmount: _drop, ...rest } = plan;
    next[planKey] = rest;
  }

  return sanitizeCategoryBudgetPlansMap(next);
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
