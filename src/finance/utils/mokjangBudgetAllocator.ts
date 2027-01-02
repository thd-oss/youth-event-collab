import { BudgetLineItem, MokjangGroup } from '../types/finance';

export type MokjangAllocationSource = 'direct' | 'budget';
export type MokjangDistributionRule =
  | 'per_mokjang'
  | 'per_member'
  | 'total_equal'
  | 'total_proportional';
export type MokjangApplyMode = 'replace' | 'add';

export interface MokjangAllocationPreviewRow {
  mokjang: MokjangGroup;
  included: boolean;
  nextVisitation: number;
  nextFellowship: number;
  visitationDelta: number;
  fellowshipDelta: number;
  visitationChanged: boolean;
  fellowshipChanged: boolean;
}

export interface MokjangAllocationPreview {
  rows: MokjangAllocationPreviewRow[];
  selectedCount: number;
  totalNextVisitation: number;
  totalNextFellowship: number;
  totalAddedVisitation: number;
  totalAddedFellowship: number;
}

function compactText(parts: Array<string | undefined>): string {
  return parts
    .filter(Boolean)
    .join('')
    .replace(/\s+/g, '')
    .toLowerCase();
}

const VISITATION_EXCLUDE_KEYWORDS = [
  '청년부심방',
  '교역자',
  '목사',
  '새가족',
] as const;

const FELLOWSHIP_EXCLUDE_KEYWORDS = [
  '교제',
  '새가족',
  '임원',
  '또래',
] as const;

function hasAnyKeyword(text: string, keywords: readonly string[]): boolean {
  return keywords.some((kw) => text.includes(kw));
}

/**
 * 연간 예산안 지출 항목 중 목장별 심방비/회식비 자동 매칭 추천 ID를 반환한다.
 * - `청년부 심방`(목사님 심방비), `새가족부`, `교제 지원비`(임원 전체 추진 예산) 등은 명시적으로 제외한다.
 */
export function recommendMokjangBudgetItems(items: BudgetLineItem[]): {
  visitationId: string;
  fellowshipId: string;
} {
  const candidates = items.filter(
    (item) =>
      item.entryType !== 'income' &&
      !item.isTbd &&
      (Number(item.amount) || 0) > 0
  );

  const visitationPrimary = candidates.find((item) => {
    const specific = compactText([
      item.detailCategory,
      item.itemName,
      item.subCategory,
    ]);
    if (hasAnyKeyword(specific, VISITATION_EXCLUDE_KEYWORDS)) return false;
    return (
      specific.includes('심방') &&
      (specific.includes('목장') || specific.includes('목자'))
    );
  });

  const visitationFallback = visitationPrimary
    ? undefined
    : candidates.find((item) => {
        const specific = compactText([
          item.detailCategory,
          item.itemName,
          item.subCategory,
        ]);
        const full = compactText([
          item.category,
          item.subCategory,
          item.detailCategory,
          item.itemName,
        ]);
        if (hasAnyKeyword(specific, VISITATION_EXCLUDE_KEYWORDS)) return false;
        return full.includes('심방') && full.includes('지원');
      });

  const fellowshipPrimary = candidates.find((item) => {
    const specific = compactText([
      item.detailCategory,
      item.itemName,
      item.subCategory,
    ]);
    if (hasAnyKeyword(specific, FELLOWSHIP_EXCLUDE_KEYWORDS)) return false;
    return (
      (specific.includes('목장') || specific.includes('목자')) &&
      (specific.includes('회식') ||
        specific.includes('모임') ||
        specific.includes('식사'))
    );
  });

  const fellowshipFallback = fellowshipPrimary
    ? undefined
    : candidates.find((item) => {
        const specific = compactText([
          item.detailCategory,
          item.itemName,
          item.subCategory,
        ]);
        const full = compactText([
          item.category,
          item.subCategory,
          item.detailCategory,
          item.itemName,
        ]);
        if (hasAnyKeyword(specific, FELLOWSHIP_EXCLUDE_KEYWORDS)) return false;
        return (
          full.includes('목장') &&
          (full.includes('회식') || full.includes('식사'))
        );
      });

  return {
    visitationId: (visitationPrimary || visitationFallback)?.id || '',
    fellowshipId: (fellowshipPrimary || fellowshipFallback)?.id || '',
  };
}

/**
 * 선택된 목장 목록에 대해 지정된 배분 규칙으로 각 목장의 배분 금액 배열을 계산한다.
 * - `total_equal` / `total_proportional`: 가능 시 1,000원 단위 반올림 후 총합 오차 0원 보정.
 */
export function computeAllocatedAmountsForSelected(
  inputAmount: number,
  selectedMokjangs: MokjangGroup[],
  rule: MokjangDistributionRule
): number[] {
  const count = selectedMokjangs.length;
  const target = Math.max(0, Math.round(inputAmount));
  if (count === 0) return [];
  if (target === 0) return new Array<number>(count).fill(0);

  if (rule === 'per_mokjang') {
    return new Array<number>(count).fill(target);
  }

  if (rule === 'per_member') {
    return selectedMokjangs.map(
      (m) => Math.max(1, Number(m.memberCount) || 1) * target
    );
  }

  const weights =
    rule === 'total_proportional'
      ? selectedMokjangs.map((m) => Math.max(1, Number(m.memberCount) || 1))
      : selectedMokjangs.map(() => 1);
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  const useThousandUnit = target >= count * 1000 && target % 1000 === 0;
  const rawShares = weights.map((w) => (w / weightSum) * target);
  const result = rawShares.map((v) =>
    useThousandUnit ? Math.round(v / 1000) * 1000 : Math.floor(v)
  );
  const diff = target - result.reduce((acc, v) => acc + v, 0);

  if (diff !== 0) {
    if (useThousandUnit) {
      let anchorIdx = 0;
      let maxRaw = -1;
      rawShares.forEach((v, idx) => {
        if (v > maxRaw) {
          maxRaw = v;
          anchorIdx = idx;
        }
      });
      result[anchorIdx] = Math.max(0, result[anchorIdx] + diff);
    } else {
      const remCount = Math.abs(diff);
      const step = diff > 0 ? 1 : -1;
      for (let i = 0; i < remCount; i += 1) {
        const idx = i % count;
        result[idx] = Math.max(0, result[idx] + step);
      }
    }
  }

  return result;
}

/**
 * 전체 목장 목록 대비 선택된 목장들에만 일괄 배분을 적용한 미리보기 결과를 계산한다.
 * - `visitationAmount` / `fellowshipAmount`가 `null`이면 해당 항목은 기존 값을 유지한다.
 */
export function buildMokjangAllocationPreview(params: {
  mokjangs: MokjangGroup[];
  selectedIds: ReadonlySet<string>;
  visitationAmount: number | null;
  fellowshipAmount: number | null;
  rule: MokjangDistributionRule;
  applyMode: MokjangApplyMode;
}): MokjangAllocationPreview {
  const {
    mokjangs,
    selectedIds,
    visitationAmount,
    fellowshipAmount,
    rule,
    applyMode,
  } = params;

  const selectedMokjangs = mokjangs.filter((m) => selectedIds.has(m.id));
  const visitShares =
    visitationAmount !== null
      ? computeAllocatedAmountsForSelected(
          visitationAmount,
          selectedMokjangs,
          rule
        )
      : null;
  const fellowShares =
    fellowshipAmount !== null
      ? computeAllocatedAmountsForSelected(
          fellowshipAmount,
          selectedMokjangs,
          rule
        )
      : null;

  const shareIndexById = new Map<string, number>();
  selectedMokjangs.forEach((m, idx) => {
    shareIndexById.set(m.id, idx);
  });

  const rows: MokjangAllocationPreviewRow[] = mokjangs.map((mj) => {
    const sIdx = shareIndexById.get(mj.id);
    const included = sIdx !== undefined;
    const baseVisitation = Number(mj.visitationBudget) || 0;
    const baseFellowship = Number(mj.fellowshipBudget) || 0;

    let nextVisitation = baseVisitation;
    let nextFellowship = baseFellowship;

    if (included && visitShares !== null) {
      nextVisitation =
        applyMode === 'add'
          ? baseVisitation + visitShares[sIdx]
          : visitShares[sIdx];
    }
    if (included && fellowShares !== null) {
      nextFellowship =
        applyMode === 'add'
          ? baseFellowship + fellowShares[sIdx]
          : fellowShares[sIdx];
    }

    const visitationDelta = nextVisitation - baseVisitation;
    const fellowshipDelta = nextFellowship - baseFellowship;

    return {
      mokjang: mj,
      included,
      nextVisitation,
      nextFellowship,
      visitationDelta,
      fellowshipDelta,
      visitationChanged: included && visitShares !== null && visitationDelta !== 0,
      fellowshipChanged: included && fellowShares !== null && fellowshipDelta !== 0,
    };
  });

  return {
    rows,
    selectedCount: selectedMokjangs.length,
    totalNextVisitation: rows.reduce((s, r) => s + r.nextVisitation, 0),
    totalNextFellowship: rows.reduce((s, r) => s + r.nextFellowship, 0),
    totalAddedVisitation: rows.reduce((s, r) => s + r.visitationDelta, 0),
    totalAddedFellowship: rows.reduce((s, r) => s + r.fellowshipDelta, 0),
  };
}
