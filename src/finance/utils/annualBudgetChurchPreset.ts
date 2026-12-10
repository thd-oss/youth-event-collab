import {
  BudgetDocument,
  BudgetLineItem,
  ChurchBudgetSupportPlan,
} from '../types/finance';
import { formatNumber } from './koreanCurrency';

export interface AnnualChurchSupportSummary {
  totalExpense: number;
  totalIncome: number;
  retreatExpense: number;
  retreatIncome: number;
  carryoverIncome: number;
  autoRetreatSupport: number;
  autoMonthlySupport: number;
  retreatSupport: number;
  monthlySupport: number;
  totalSupportRequest: number;
  winterClaimAmount: number | null;
  summerClaimAmount: number | null;
  retreatScheduleAutoLine: string;
  retreatClaimSplitSum: number;
  retreatClaimSplitDiff: number;
  autoRetreatLines: string[];
  autoMonthlyNote: string;
  approvalRoles: [string, string];
}

function isRetreatExpenseItem(item: BudgetLineItem): boolean {
  if (item.entryType === 'income') return false;
  return item.category.includes('수련회');
}

function isCarryoverIncomeItem(item: BudgetLineItem): boolean {
  if (item.entryType !== 'income') return false;
  const hay = `${item.category} ${item.subCategory || ''} ${item.itemName || ''}`;
  return hay.includes('이월');
}

function isRetreatIncomeItem(item: BudgetLineItem): boolean {
  if (item.entryType !== 'income') return false;
  if (isCarryoverIncomeItem(item)) return false;
  const hay = `${item.category} ${item.subCategory || ''} ${item.itemName || ''} ${item.formula || ''}`;
  return (
    hay.includes('수련회') ||
    hay.includes('찬조') ||
    hay.includes('회비') ||
    hay.includes('등록비')
  );
}

/**
 * 연간 예산안(등주교회 청년부 공식 양식) 하단 '교회 지원 요청 금액' 자동 산출 엔진.
 * - 총 지원요청액 = 총 지출예산 - 총 수입예산(전년도 이월 + 찬조금 + 회비 등)
 * - 수련회 지원 = 수련회 구분 지출 - 수련회 예상수입(찬조금 + 회비)
 * - 월별 사역 지원 = 총 지원요청액 - 수련회 지원
 * - 사용자가 수동 금액/문구를 지정한 경우(churchSupportPlan) 해당 값을 우선 반영한다.
 */
export function computeAnnualChurchSupportSummary(
  doc: BudgetDocument
): AnnualChurchSupportSummary {
  let totalExpense = 0;
  let totalIncome = 0;
  let retreatExpense = 0;
  let retreatIncome = 0;
  let carryoverIncome = 0;
  const retreatItems: BudgetLineItem[] = [];

  for (const item of doc.items) {
    const amt = item.isTbd ? 0 : Math.max(0, Number(item.amount) || 0);
    if (item.entryType === 'income') {
      totalIncome += amt;
      if (isCarryoverIncomeItem(item)) {
        carryoverIncome += amt;
      } else if (isRetreatIncomeItem(item)) {
        retreatIncome += amt;
      }
    } else {
      totalExpense += amt;
      if (isRetreatExpenseItem(item)) {
        retreatExpense += amt;
        if (amt > 0) retreatItems.push(item);
      }
    }
  }

  const plan: ChurchBudgetSupportPlan = doc.churchSupportPlan || {};
  const autoRetreatSupport = Math.max(0, retreatExpense - retreatIncome);
  const autoTotalSupport = Math.max(0, totalExpense - totalIncome);

  const retreatSupport =
    typeof plan.retreatSupportOverride === 'number' &&
    Number.isFinite(plan.retreatSupportOverride)
      ? Math.max(0, Math.round(plan.retreatSupportOverride))
      : autoRetreatSupport;

  const autoMonthlySupport = Math.max(0, autoTotalSupport - retreatSupport);
  const monthlySupport =
    typeof plan.monthlySupportOverride === 'number' &&
    Number.isFinite(plan.monthlySupportOverride)
      ? Math.max(0, Math.round(plan.monthlySupportOverride))
      : autoMonthlySupport;

  const totalSupportRequest = retreatSupport + monthlySupport;

  const winterClaimAmount =
    typeof plan.winterRetreatClaimAmount === 'number' &&
    Number.isFinite(plan.winterRetreatClaimAmount)
      ? Math.max(0, Math.round(plan.winterRetreatClaimAmount))
      : null;
  const summerClaimAmount =
    typeof plan.summerRetreatClaimAmount === 'number' &&
    Number.isFinite(plan.summerRetreatClaimAmount)
      ? Math.max(0, Math.round(plan.summerRetreatClaimAmount))
      : null;

  const scheduleParts: string[] = [];
  if (winterClaimAmount !== null) {
    scheduleParts.push(`겨울수련회 ${formatNumber(winterClaimAmount)}`);
  }
  if (summerClaimAmount !== null) {
    scheduleParts.push(`여름수련회 ${formatNumber(summerClaimAmount)}`);
  }
  const retreatScheduleAutoLine =
    scheduleParts.length > 0 ? `(${scheduleParts.join(' / ')} 청구예정)` : '';
  const retreatClaimSplitSum =
    (winterClaimAmount ?? 0) + (summerClaimAmount ?? 0);
  const retreatClaimSplitDiff =
    winterClaimAmount !== null || summerClaimAmount !== null
      ? retreatClaimSplitSum - retreatSupport
      : 0;

  // 수련회 지원 산출 근거 자동 문구 구성
  const autoRetreatLines: string[] = [];
  if (retreatItems.length > 0) {
    const breakdown = retreatItems
      .map((item) => {
        const label =
          item.detailCategory?.trim() ||
          item.itemName?.trim() ||
          item.subCategory?.trim() ||
          '수련회';
        return `${label} ${formatNumber(item.amount)}`;
      })
      .join(' + ');
    autoRetreatLines.push(breakdown);
  }
  if (retreatExpense > 0 || retreatIncome > 0) {
    autoRetreatLines.push(
      `${formatNumber(retreatExpense)} - ${formatNumber(retreatIncome)} 예상수입(찬조금+회비) = ${formatNumber(retreatSupport)}`
    );
  }
  if (retreatScheduleAutoLine) {
    autoRetreatLines.push(retreatScheduleAutoLine);
  } else if (plan.retreatScheduleNote?.trim()) {
    autoRetreatLines.push(plan.retreatScheduleNote.trim());
  }

  const nonMonthlyDeducted = Math.max(0, totalExpense - monthlySupport);
  const autoMonthlyNote =
    totalExpense > 0
      ? `총계 ${formatNumber(totalExpense)} - 수련회·예상수입(이월금 포함) ${formatNumber(nonMonthlyDeducted)} = ${formatNumber(monthlySupport)}`
      : '';

  const approvalRoles: [string, string] =
    plan.approvalRoles &&
    plan.approvalRoles.length === 2 &&
    plan.approvalRoles[0].trim() &&
    plan.approvalRoles[1].trim()
      ? [plan.approvalRoles[0].trim(), plan.approvalRoles[1].trim()]
      : ['회계', '부장'];

  return {
    totalExpense,
    totalIncome,
    retreatExpense,
    retreatIncome,
    carryoverIncome,
    autoRetreatSupport,
    autoMonthlySupport,
    retreatSupport,
    monthlySupport,
    totalSupportRequest,
    winterClaimAmount,
    summerClaimAmount,
    retreatScheduleAutoLine,
    retreatClaimSplitSum,
    retreatClaimSplitDiff,
    autoRetreatLines,
    autoMonthlyNote,
    approvalRoles,
  };
}

/**
 * 첨부해 주신 등주교회 청년부 공식 연간 회계 예산(안) 표준 템플릿을 생성한다.
 * 기존 문서의 은행·계좌·예금주·부서·기안자 정보는 보존한다.
 */
export function buildChurchAnnualBudgetPreset(
  fiscalYear: number,
  existingDoc: BudgetDocument
): BudgetDocument {
  const ts = Date.now();
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${fiscalYear}-${ts}-${seq++}`;

  const items: BudgetLineItem[] = [
    // ── 수입 예산 ──────────────────────────────────────────────────
    {
      id: nextId('inc'),
      entryType: 'income',
      category: '전년도 이월 금액',
      subCategory: '전년도 이월 금액',
      itemName: '',
      formula: '6,109,240',
      calcSpec: { unitPrice: 6109240 },
      amount: 6109240,
      note: '',
    },
    {
      id: nextId('inc'),
      entryType: 'income',
      category: '찬조금',
      subCategory: '찬조금',
      itemName: '겨울 / 여름수련회',
      formula: '300,000 + 300,000',
      amount: 600000,
      note: '',
    },
    {
      id: nextId('inc'),
      entryType: 'income',
      category: '회비',
      subCategory: '회비',
      itemName: '겨울 / 여름수련회',
      formula: '30,000*20 + 50,000*20',
      amount: 1600000,
      note: '',
    },

    // ── 지출 예산: 1. 수련회 ───────────────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '수련회',
      subCategory: '여름, 겨울 수련회',
      detailCategory: '겨울수련회',
      itemName: '',
      formula: '35,000*30명',
      amount: 2000000,
      note: '내부진행',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '수련회',
      subCategory: '여름, 겨울 수련회',
      detailCategory: '여름수련회',
      itemName: '',
      formula: '100,000*30명',
      amount: 2200000,
      note: '외부진행',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '수련회',
      subCategory: '여름, 겨울 수련회',
      detailCategory: '강사비',
      itemName: '',
      formula: '500,000원 × 2회',
      calcSpec: { unitPrice: 500000, freq: 2, freqUnit: '회' },
      amount: 1000000,
      note: '',
    },

    // ── 지출 예산: 2. 예배 ─────────────────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '예배',
      subCategory: '절기예배',
      detailCategory: '부활주일',
      itemName: '',
      formula: '',
      amount: 200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '예배',
      subCategory: '절기예배',
      detailCategory: '추수감사주일',
      itemName: '',
      formula: '',
      amount: 300000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '예배',
      subCategory: '특별',
      detailCategory: '청년주일(특별강사) 년 2회',
      itemName: '',
      formula: '',
      amount: 500000,
      note: '',
    },

    // ── 지출 예산: 3. 훈련 ─────────────────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '제자훈련',
      detailCategory: '봄, 가을학기 교재비 및 간식비',
      itemName: '',
      formula: '',
      amount: 200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '리더십',
      detailCategory: '리더엠티(전/후반기) 2회',
      itemName: '',
      formula: '300,000*2',
      amount: 800000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '리더십',
      detailCategory: '리더 모임 지원비',
      itemName: '',
      formula: '(10,000*20회)+(회식비 300,000)',
      amount: 500000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '신입생',
      detailCategory: '새내기 적응지원(환영회 및 선물)',
      itemName: '',
      formula: '',
      amount: 100000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '새가족',
      detailCategory: '새가족부 다과비 및 심방비',
      itemName: '',
      formula: '',
      amount: 300000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '훈련',
      subCategory: '새가족',
      detailCategory: '새가족부 운영비(교재, 목장 파송 선물, 회식 등)',
      itemName: '',
      formula: '',
      amount: 300000,
      note: '',
    },

    // ── 지출 예산: 4. 목장(사역교제) ───────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '심방',
      detailCategory: '청년부 심방',
      itemName: '',
      formula: '25,000원 × 40명',
      calcSpec: { unitPrice: 25000, qty: 40, qtyUnit: '명' },
      amount: 1000000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '심방',
      detailCategory: '목자 심방 지원비',
      itemName: '',
      formula: '전/후반기 150,000*8개 목장',
      calcSpec: { unitPrice: 150000, qty: 8, qtyUnit: '개' },
      amount: 1200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '심방',
      detailCategory: '목장 회식 지원비',
      itemName: '',
      formula: '150,000*8개 목장',
      calcSpec: { unitPrice: 150000, qty: 8, qtyUnit: '개' },
      amount: 1200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '축하',
      detailCategory: '졸업식 축하(새내기, 대학졸업 등)',
      itemName: '',
      formula: '',
      amount: 200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '축하',
      detailCategory: '간식비',
      itemName: '',
      formula: '',
      amount: 100000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '사역',
      detailCategory: '또래모임 2회',
      itemName: '',
      formula: '10,000원 × 50명',
      calcSpec: { unitPrice: 10000, qty: 50, qtyUnit: '명' },
      amount: 500000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '사역',
      detailCategory: '청년 응원키트(분기별 시험기간 등 응원)',
      itemName: '',
      formula: '',
      amount: 200000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '사역',
      detailCategory: '수능 응원',
      itemName: '',
      formula: '20,000*10명',
      amount: 100000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '사역',
      detailCategory: '송년회',
      itemName: '',
      formula: '20,000*30명',
      amount: 700000,
      note: '',
    },
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '목장(사역교제)',
      subCategory: '사역',
      detailCategory: '대그룹모임(상, 하반기/명절 등)',
      itemName: '',
      formula: '',
      amount: 600000,
      note: '',
    },

    // ── 지출 예산: 5. 기타 ─────────────────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '기타',
      subCategory: '비품구매',
      detailCategory: '사무 용품, 기타 비품',
      itemName: '',
      formula: '',
      amount: 300000,
      note: '',
    },

    // ── 지출 예산: 6. 선교 ─────────────────────────────────────────
    {
      id: nextId('exp'),
      entryType: 'expense',
      category: '선교',
      subCategory: '',
      detailCategory: '해외 단기선교',
      itemName: '',
      formula: '',
      amount: 0,
      isTbd: true,
      note: '추후책정',
    },
  ];

  return {
    ...existingDoc,
    fiscalYear,
    title: `${fiscalYear} 청년부 회계 예산(안)`,
    subtitle: '',
    churchSupportPlan: {
      approvalRoles: existingDoc.churchSupportPlan?.approvalRoles || ['회계', '부장'],
      retreatScheduleNote:
        existingDoc.churchSupportPlan?.retreatScheduleNote ||
        '(겨울수련회 / 여름수련회 별도 청구예정)',
    },
    items,
    updatedAt: new Date().toISOString(),
  };
}
