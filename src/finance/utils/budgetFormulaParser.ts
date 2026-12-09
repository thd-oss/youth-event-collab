import { BudgetCalcSpec, BudgetLineItem } from '../types/finance';

export const BUDGET_QTY_UNITS = ['명', '개월', '개', '식', '부'] as const;
export const BUDGET_FREQ_UNITS = ['회', '개월', '박', '끼'] as const;

const FREQ_ONLY_UNITS = new Set<string>(['회', '박', '끼']);

function formatDigits(num: number): string {
  return Math.round(num).toLocaleString('ko-KR');
}

export function calculateBudgetCalcSpecAmount(spec: BudgetCalcSpec): number {
  const unit = Math.round(Number(spec.unitPrice) || 0);
  if (unit <= 0) return 0;
  const qty = spec.qty && spec.qty > 0 ? Math.round(spec.qty) : 1;
  const freq = spec.freq && spec.freq > 0 ? Math.round(spec.freq) : 1;
  return unit * qty * freq;
}

export function formatBudgetFormula(spec: BudgetCalcSpec): string {
  const unit = Math.round(Number(spec.unitPrice) || 0);
  if (unit <= 0) return '';
  const parts: string[] = [`${formatDigits(unit)}원`];
  if (spec.qty && spec.qty > 0) {
    parts.push(`${formatDigits(spec.qty)}${spec.qtyUnit || '명'}`);
  }
  if (spec.freq && spec.freq > 0) {
    parts.push(`${formatDigits(spec.freq)}${spec.freqUnit || '회'}`);
  }
  return parts.join(' × ');
}

/**
 * 산출식 문자열(예: "30,000원 × 40명 × 2회", "월 250,000원 × 12개월", "10,000원 × 5개")을
 * 구조화된 단가·수량·횟수로 역파싱한다.
 * - 덧셈('+')이나 부가 설명이 섞인 자유 복합식은 손상 방지를 위해 null을 반환한다.
 */
export function parseBudgetFormula(
  formula?: string | null
): BudgetCalcSpec | null {
  const raw = (formula || '').trim();
  if (!raw) return null;
  // 복합 수식(덧셈/뺄셈/나눗셈/괄호 메모 포함)은 자유 서술로 존중해 덮어쓰지 않음
  if (/[+\-/÷()]/.test(raw)) return null;

  const tokens = raw
    .split(/\s*[×xX*]\s*/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0 || tokens.length > 3) return null;

  // 첫 토큰: 단가 (예: "30,000원", "월 250,000원", "10000")
  const unitMatch = tokens[0].match(/^(?:월\s*)?([\d,]+)\s*원?$/);
  if (!unitMatch) return null;
  const unitPrice = Number(unitMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return null;

  const parseFactor = (
    token: string
  ): { value: number; unit: string } | null => {
    const m = token.match(/^([\d,]+)\s*([가-힣a-zA-Z]*)$/);
    if (!m) return null;
    const value = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(value) || value <= 0) return null;
    return { value, unit: m[2].trim() };
  };

  if (tokens.length === 1) {
    return { unitPrice };
  }

  const second = parseFactor(tokens[1]);
  if (!second) return null;

  if (tokens.length === 2) {
    if (FREQ_ONLY_UNITS.has(second.unit)) {
      return {
        unitPrice,
        freq: second.value,
        freqUnit: second.unit,
      };
    }
    return {
      unitPrice,
      qty: second.value,
      qtyUnit: second.unit || '명',
    };
  }

  const third = parseFactor(tokens[2]);
  if (!third) return null;

  return {
    unitPrice,
    qty: second.value,
    qtyUnit: second.unit || '명',
    freq: third.value,
    freqUnit: third.unit || '회',
  };
}

/**
 * 항목에 저장된 calcSpec을 최우선으로 사용하고,
 * 시트 불러오기 등으로 calcSpec이 없는 기존 항목은 formula 문자열에서 자동 복원한다.
 */
export function resolveItemCalcSpec(
  item: Pick<BudgetLineItem, 'calcSpec' | 'formula'>
): BudgetCalcSpec | null {
  if (item.calcSpec && item.calcSpec.unitPrice > 0) {
    return item.calcSpec;
  }
  return parseBudgetFormula(item.formula);
}
