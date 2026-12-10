/**
 * 공문서 A4 인쇄 표 전용 콘텐츠 기반 동적 열 너비 · 동일 계열 정렬 솔버.
 *
 * 설계 원칙:
 * 1. 전체 표 너비는 항상 100%(A4 실인쇄 폭)를 유지한다.
 * 2. 고정·숫자·분류·코드 성격의 열(`fit`)은 실제 헤더·행 텍스트 길이에 맞춰 동적 산출한다.
 * 3. 같은 계열 열(`syncGroup`) 및 상·하 분리 표(연간 예산안 표 1·2·3)는 동일 트랙 폭으로
 *    동기화해 표 간·행 간 세로선이 들쭉날쭉(누더기)해지지 않도록 보장한다.
 * 4. 남은 가용 폭 전부는 본문 성격의 열(`flex`: 사역·적요·산출근거·행사명)에 배분한다.
 */

export const A4_PORTRAIT_PRINTABLE_PX = 714;
export const A4_LANDSCAPE_PRINTABLE_PX = 1031;

/** 11pt = 14.67px, 13pt = 17.33px (CSS 96dpi 기준) */
export const PRINT_BODY_FONT_PX = (11 * 96) / 72;
export const PRINT_SUBHEAD_FONT_PX = (13 * 96) / 72;

const CHAR_WIDTH_RATIO_WIDE = 0.96;
const CHAR_WIDTH_RATIO_NUMERIC = 0.55;
const CHAR_WIDTH_RATIO_LATIN = 0.54;
const CHAR_WIDTH_RATIO_SPACE = 0.32;
const BOLD_WIDTH_MULTIPLIER = 1.04;
const DEFAULT_CELL_PADDING_PX = 14;

export interface PrintTextSample {
  text: string;
  fontPx?: number;
  bold?: boolean;
  extraPx?: number;
}

export interface DynamicColumnSpec {
  id: string;
  role: 'fit' | 'flex';
  samples?: Array<string | PrintTextSample>;
  /** 동일 syncGroup을 공유하는 fit 열은 그룹 내 최대 필요 폭으로 통일 */
  syncGroup?: string;
  minPx: number;
  maxPx?: number;
  flexWeight?: number;
  paddingPx?: number;
}

const isWideChar = (code: number): boolean =>
  (code >= 0xac00 && code <= 0xd7a3) || // 한글 완성형
  (code >= 0x3131 && code <= 0x318e) || // 한글 자모
  (code >= 0x4e00 && code <= 0x9fff) || // CJK 한자
  (code >= 0xff00 && code <= 0xffef); // 전각 기호

const isNumericChar = (ch: string): boolean =>
  (ch >= '0' && ch <= '9') ||
  ch === ',' ||
  ch === '.' ||
  ch === '-' ||
  ch === '+' ||
  ch === '₩' ||
  ch === '%' ||
  ch === '#';

/**
 * 줄바꿈을 고려해 인쇄 셀 내부 텍스트의 필요 시각 폭(px)을 결정론적으로 계산한다.
 */
export function measurePrintTextPx(
  rawText: string,
  options?: {
    fontPx?: number;
    bold?: boolean;
    paddingPx?: number;
    extraPx?: number;
  }
): number {
  const fontPx = options?.fontPx ?? PRINT_BODY_FONT_PX;
  const boldMult = options?.bold ? BOLD_WIDTH_MULTIPLIER : 1;
  const paddingPx = options?.paddingPx ?? DEFAULT_CELL_PADDING_PX;
  const extraPx = options?.extraPx ?? 0;

  const trimmed = (rawText || '').trim();
  if (!trimmed) return paddingPx + extraPx;

  const lines = trimmed.split('\n');
  let maxUnits = 0;

  for (const line of lines) {
    let units = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const code = line.charCodeAt(i);
      if (ch === ' ' || ch === '\t') {
        units += CHAR_WIDTH_RATIO_SPACE;
      } else if (isWideChar(code)) {
        units += CHAR_WIDTH_RATIO_WIDE;
      } else if (isNumericChar(ch)) {
        units += CHAR_WIDTH_RATIO_NUMERIC;
      } else {
        units += CHAR_WIDTH_RATIO_LATIN;
      }
    }
    if (units > maxUnits) maxUnits = units;
  }

  return Math.ceil(maxUnits * fontPx * boldMult + paddingPx + extraPx);
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function toExactPercentStrings(
  pxWidths: number[],
  totalWidthPx: number,
  absorbIndex: number
): string[] {
  const safeTotal = totalWidthPx > 0 ? totalWidthPx : 1;
  const rounded = pxWidths.map((px) =>
    Math.round((px / safeTotal) * 10000) / 100
  );
  const sum = rounded.reduce((acc, v) => acc + v, 0);
  const diff = Math.round((100 - sum) * 100) / 100;
  const targetIdx =
    absorbIndex >= 0 && absorbIndex < rounded.length
      ? absorbIndex
      : rounded.length - 1;
  if (targetIdx >= 0) {
    rounded[targetIdx] = Math.round((rounded[targetIdx] + diff) * 100) / 100;
  }
  return rounded.map((v) => `${v.toFixed(2)}%`);
}

/**
 * 열 스펙 배열과 인쇄 가능 총 폭(px)을 받아 합계가 정확히 100.00%인 열 너비(`%`) 배열을 반환한다.
 */
export function solveDynamicTableColumns(
  specs: DynamicColumnSpec[],
  totalWidthPx: number = A4_PORTRAIT_PRINTABLE_PX
): string[] {
  if (specs.length === 0) return [];

  const pxWidths = new Array<number>(specs.length).fill(0);

  // 1) 각 fit 열의 콘텐츠 기반 필요 폭 산출
  specs.forEach((spec, idx) => {
    if (spec.role !== 'fit') return;
    const defaultPad = spec.paddingPx ?? DEFAULT_CELL_PADDING_PX;
    let maxNeed = spec.minPx;

    (spec.samples || []).forEach((sample) => {
      if (typeof sample === 'string') {
        const w = measurePrintTextPx(sample, {
          fontPx: PRINT_BODY_FONT_PX,
          paddingPx: defaultPad,
        });
        if (w > maxNeed) maxNeed = w;
      } else {
        const w = measurePrintTextPx(sample.text, {
          fontPx: sample.fontPx ?? PRINT_BODY_FONT_PX,
          bold: sample.bold,
          paddingPx: defaultPad,
          extraPx: sample.extraPx,
        });
        if (w > maxNeed) maxNeed = w;
      }
    });

    pxWidths[idx] = clamp(maxNeed, spec.minPx, spec.maxPx ?? totalWidthPx);
  });

  // 2) 동일 syncGroup에 속한 fit 열들을 그룹 최댓값으로 통일
  const groupMaxMap = new Map<string, number>();
  specs.forEach((spec, idx) => {
    if (spec.role !== 'fit' || !spec.syncGroup) return;
    const prev = groupMaxMap.get(spec.syncGroup) ?? 0;
    if (pxWidths[idx] > prev) groupMaxMap.set(spec.syncGroup, pxWidths[idx]);
  });
  specs.forEach((spec, idx) => {
    if (spec.role !== 'fit' || !spec.syncGroup) return;
    const synced = groupMaxMap.get(spec.syncGroup) ?? pxWidths[idx];
    pxWidths[idx] = clamp(synced, spec.minPx, spec.maxPx ?? totalWidthPx);
  });

  // 3) flex 열 최소 보장 폭을 침범하지 않도록 fit 열 여유분 비례 조정
  const flexIndices: number[] = [];
  const fitIndices: number[] = [];
  specs.forEach((spec, idx) => {
    if (spec.role === 'flex') flexIndices.push(idx);
    else fitIndices.push(idx);
  });

  const minFlexSum = flexIndices.reduce((acc, i) => acc + specs[i].minPx, 0);
  let fitSum = fitIndices.reduce((acc, i) => acc + pxWidths[i], 0);
  const maxAllowedFitSum = Math.max(0, totalWidthPx - minFlexSum);

  if (fitSum > maxAllowedFitSum && fitIndices.length > 0) {
    const excess = fitSum - maxAllowedFitSum;
    const totalSurplus = fitIndices.reduce(
      (acc, i) => acc + Math.max(0, pxWidths[i] - specs[i].minPx),
      0
    );
    if (totalSurplus > 0) {
      const ratio = Math.min(1, excess / totalSurplus);
      fitIndices.forEach((i) => {
        const surplus = Math.max(0, pxWidths[i] - specs[i].minPx);
        pxWidths[i] = pxWidths[i] - surplus * ratio;
      });
    }
    fitSum = fitIndices.reduce((acc, i) => acc + pxWidths[i], 0);
  }

  // 4) 남은 가용 폭을 flex 열에 가중치 배분
  const remaining = Math.max(0, totalWidthPx - fitSum);
  if (flexIndices.length > 0) {
    const totalWeight = flexIndices.reduce(
      (acc, i) => acc + (specs[i].flexWeight ?? 1),
      0
    );
    // 우선 각 flex 열에 minPx 할당 후 잔여분을 가중치로 배분
    const extraForFlex = Math.max(0, remaining - minFlexSum);
    flexIndices.forEach((i) => {
      const weight = specs[i].flexWeight ?? 1;
      pxWidths[i] = specs[i].minPx + (extraForFlex * weight) / totalWeight;
    });
  } else if (fitSum > 0 && fitSum !== totalWidthPx) {
    // flex 열이 없는 표는 비례 스케일링으로 100% 맞춤
    const scale = totalWidthPx / fitSum;
    fitIndices.forEach((i) => {
      pxWidths[i] = pxWidths[i] * scale;
    });
  }

  const primaryFlexIdx =
    flexIndices.length > 0
      ? flexIndices.reduce((best, idx) =>
          (specs[idx].flexWeight ?? 1) >= (specs[best].flexWeight ?? 1)
            ? idx
            : best
        )
      : specs.length - 1;

  return toExactPercentStrings(pxWidths, totalWidthPx, primaryFlexIdx);
}

/**
 * 연간 예산안 표 1(수입)·표 2(지출)·표 3(교회 지원 요청) 통합 트랙 솔버.
 * - 표 1·3의 4열과 표 2의 5열 세로 구분선을 1px 오차 없이 정렬한다.
 * - 표 2 [구분 + 항목] 합폭 === 표 1·3 [좌측 분류] 폭
 * - 표 1·2·3 [개별 금액] 및 [총합 금액]은 동일 금액 계열로 동기화한다.
 */
export function computeAnnualBudgetColumnLayout(params: {
  incomeCategories: string[];
  expenseCategories: string[];
  expenseSubCategories: string[];
  individualAmountTexts: string[];
  totalAmountTexts: string[];
}): {
  table4Cols: [string, string, string, string];
  table5Cols: [string, string, string, string, string];
} {
  const {
    incomeCategories,
    expenseCategories,
    expenseSubCategories,
    individualAmountTexts,
    totalAmountTexts,
  } = params;

  const catSamples: Array<string | PrintTextSample> = [
    { text: '구분', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
    ...expenseCategories.map((text) => ({ text, bold: true })),
  ];
  const subSamples: Array<string | PrintTextSample> = [
    { text: '항목', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
    ...expenseSubCategories.map((text) => ({ text, bold: true })),
  ];

  // 표 1·표 3의 좌측 라벨(수입 분류, 수련회 지원, 월별 사역 지원, 총합 지원요청금액) 필요 폭
  const leftMergedSamples: Array<string | PrintTextSample> = [
    { text: '수련회 지원', bold: true },
    { text: '월별 사역 지원', bold: true },
    { text: '총합\n지원요청금액', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
    ...incomeCategories.map((text) => ({ text, bold: true })),
  ];

  const rawCatPx = clamp(
    Math.max(
      ...catSamples.map((s) =>
        typeof s === 'string'
          ? measurePrintTextPx(s, { paddingPx: 12 })
          : measurePrintTextPx(s.text, {
              fontPx: s.fontPx,
              bold: s.bold,
              paddingPx: 12,
            })
      )
    ),
    58,
    92
  );
  const rawSubPx = clamp(
    Math.max(
      ...subSamples.map((s) =>
        typeof s === 'string'
          ? measurePrintTextPx(s, { paddingPx: 12 })
          : measurePrintTextPx(s.text, {
              fontPx: s.fontPx,
              bold: s.bold,
              paddingPx: 12,
            })
      )
    ),
    62,
    96
  );
  const rawLeftMergedPx = clamp(
    Math.max(
      ...leftMergedSamples.map((s) =>
        typeof s === 'string'
          ? measurePrintTextPx(s, { paddingPx: 14 })
          : measurePrintTextPx(s.text, {
              fontPx: s.fontPx,
              bold: s.bold,
              paddingPx: 14,
            })
      )
    ),
    120,
    188
  );

  // 표 2의 구분+항목 합폭이 표 1·3의 좌측 열 최소 요구 폭 이상이 되도록 비례 보정
  let targetCatMin = rawCatPx;
  let targetSubMin = rawSubPx;
  if (rawLeftMergedPx > rawCatPx + rawSubPx) {
    const boost = rawLeftMergedPx - (rawCatPx + rawSubPx);
    targetCatMin = rawCatPx + boost * 0.48;
    targetSubMin = rawSubPx + boost * 0.52;
  }

  const amountSamples: Array<string | PrintTextSample> = [
    { text: '예산(안)', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
    ...individualAmountTexts.map((text) => ({ text })),
  ];
  const totalSamples: Array<string | PrintTextSample> = [
    { text: '예산총합', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
    ...totalAmountTexts.map((text) => ({
      text,
      fontPx: PRINT_SUBHEAD_FONT_PX,
      bold: true,
    })),
  ];

  const cols5 = solveDynamicTableColumns(
    [
      {
        id: 'cat',
        role: 'fit',
        samples: catSamples,
        minPx: Math.round(targetCatMin),
        maxPx: 96,
        paddingPx: 12,
      },
      {
        id: 'sub',
        role: 'fit',
        samples: subSamples,
        minPx: Math.round(targetSubMin),
        maxPx: 98,
        paddingPx: 12,
      },
      {
        id: 'ministry',
        role: 'flex',
        minPx: 270,
        flexWeight: 1,
      },
      {
        id: 'amount',
        role: 'fit',
        syncGroup: 'money',
        samples: amountSamples,
        minPx: 84,
        maxPx: 124,
        paddingPx: 14,
      },
      {
        id: 'total',
        role: 'fit',
        syncGroup: 'money',
        samples: totalSamples,
        minPx: 84,
        maxPx: 124,
        paddingPx: 14,
      },
    ],
    A4_PORTRAIT_PRINTABLE_PX
  );

  const catNum = Number.parseFloat(cols5[0]);
  const subNum = Number.parseFloat(cols5[1]);
  const leftCombinedPct = `${(catNum + subNum).toFixed(2)}%`;

  return {
    table4Cols: [leftCombinedPct, cols5[2], cols5[3], cols5[4]],
    table5Cols: [cols5[0], cols5[1], cols5[2], cols5[3], cols5[4]],
  };
}

/**
 * 특별예산·청구서 표 2(5열 산출 명세표) 동적 열 너비 솔버.
 */
export function computeClaimTableColumnLayout(params: {
  categories: string[];
  amountTexts: string[];
  selfBurdenText: string;
  noteTexts: string[];
  isEditable: boolean;
}): [string, string, string, string, string] {
  const { categories, amountTexts, selfBurdenText, noteTexts, isEditable } =
    params;

  const cols = solveDynamicTableColumns(
    [
      {
        id: 'category',
        role: 'fit',
        samples: [
          { text: '1차 분류', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...categories.map((text) => ({ text, bold: true })),
        ],
        minPx: 76,
        maxPx: 120,
        paddingPx: 14,
      },
      {
        id: 'detail',
        role: 'flex',
        minPx: 145,
        flexWeight: 1.05,
      },
      {
        id: 'formula',
        role: 'flex',
        minPx: 135,
        flexWeight: 1.0,
      },
      {
        id: 'amount',
        role: 'fit',
        samples: [
          { text: '금액', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...amountTexts.map((text) => ({
            text,
            fontPx: PRINT_SUBHEAD_FONT_PX,
            bold: true,
          })),
          {
            text: selfBurdenText,
            bold: true,
            extraPx: 18,
          },
        ],
        minPx: 104,
        maxPx: 152,
        paddingPx: 16,
      },
      {
        id: 'note',
        role: 'fit',
        samples: [
          { text: '비고', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          '1차 소계',
          '2차 소계',
          '부서 자체 충당',
          '실지급 요청액',
          ...noteTexts.map((text) => ({
            text,
            extraPx: isEditable ? 18 : 0,
          })),
        ],
        minPx: 78,
        maxPx: 122,
        paddingPx: 14,
      },
    ],
    A4_PORTRAIT_PRINTABLE_PX
  );

  return [cols[0], cols[1], cols[2], cols[3], cols[4]];
}

/**
 * 월별 회계 결산 보고서(문서 1) 8열 상세 명세표 동적 열 너비 솔버.
 * - 수입·지출·잔액 3개 금액 열을 `syncGroup: 'money'`로 묶어 동일 폭으로 통일한다.
 */
export function computeSettlementTableColumnLayout(params: {
  categories: string[];
  incomeTexts: string[];
  expenseTexts: string[];
  balanceTexts: string[];
  evidenceTexts: string[];
}): [string, string, string, string, string, string, string, string] {
  const {
    categories,
    incomeTexts,
    expenseTexts,
    balanceTexts,
    evidenceTexts,
  } = params;

  const cols = solveDynamicTableColumns(
    [
      {
        id: 'date',
        role: 'fit',
        samples: [
          { text: '일자', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          '12.31',
        ],
        minPx: 50,
        maxPx: 62,
        paddingPx: 10,
      },
      {
        id: 'type',
        role: 'fit',
        samples: [
          { text: '구분', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          { text: '수입', bold: true },
          { text: '지출', bold: true },
        ],
        minPx: 44,
        maxPx: 54,
        paddingPx: 10,
      },
      {
        id: 'category',
        role: 'fit',
        samples: [
          { text: '분류', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...categories.map((text) => ({ text, bold: true })),
        ],
        minPx: 72,
        maxPx: 98,
        paddingPx: 10,
      },
      {
        id: 'summary',
        role: 'flex',
        minPx: 190,
        flexWeight: 1,
      },
      {
        id: 'income',
        role: 'fit',
        syncGroup: 'money',
        samples: [
          { text: '수입', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...incomeTexts.map((text) => ({ text, bold: true })),
        ],
        minPx: 68,
        maxPx: 102,
        paddingPx: 12,
      },
      {
        id: 'expense',
        role: 'fit',
        syncGroup: 'money',
        samples: [
          { text: '지출', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...expenseTexts.map((text) => ({ text, bold: true })),
        ],
        minPx: 68,
        maxPx: 102,
        paddingPx: 12,
      },
      {
        id: 'balance',
        role: 'fit',
        syncGroup: 'money',
        samples: [
          { text: '잔액', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...balanceTexts.map((text) => ({ text, bold: true })),
        ],
        minPx: 68,
        maxPx: 102,
        paddingPx: 12,
      },
      {
        id: 'evidence',
        role: 'fit',
        samples: [
          { text: '증빙', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...evidenceTexts.map((text) => ({ text, bold: true, extraPx: 8 })),
        ],
        minPx: 46,
        maxPx: 68,
        paddingPx: 10,
      },
    ],
    A4_PORTRAIT_PRINTABLE_PX
  );

  return [
    cols[0],
    cols[1],
    cols[2],
    cols[3],
    cols[4],
    cols[5],
    cols[6],
    cols[7],
  ];
}

/**
 * 연간 행사 계획안 (A4 가로 8열) 동적 열 너비 솔버.
 */
export function computeAnnualPlanColumnLayout(params: {
  rowCount: number;
  quarterLabels: string[];
  dateLocationTexts: string[];
  categoryLabels: string[];
  audienceTexts: string[];
  budgetTexts: string[];
}): [string, string, string, string, string, string, string, string] {
  const {
    rowCount,
    quarterLabels,
    dateLocationTexts,
    categoryLabels,
    audienceTexts,
    budgetTexts,
  } = params;

  const cols = solveDynamicTableColumns(
    [
      {
        id: 'no',
        role: 'fit',
        samples: [
          { text: 'No', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          String(Math.max(10, rowCount)),
        ],
        minPx: 38,
        maxPx: 50,
        paddingPx: 12,
      },
      {
        id: 'quarter',
        role: 'fit',
        samples: [
          { text: '시기', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...quarterLabels.map((text) => ({ text, bold: true })),
        ],
        minPx: 56,
        maxPx: 78,
        paddingPx: 12,
      },
      {
        id: 'schedule',
        role: 'fit',
        samples: [
          { text: '일정 · 장소', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...dateLocationTexts,
        ],
        minPx: 128,
        maxPx: 180,
        paddingPx: 14,
      },
      {
        id: 'content',
        role: 'flex',
        minPx: 220,
        flexWeight: 1.45,
      },
      {
        id: 'category',
        role: 'fit',
        samples: [
          { text: '분류', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...categoryLabels.map((text) => ({ text, bold: true, extraPx: 12 })),
        ],
        minPx: 70,
        maxPx: 108,
        paddingPx: 14,
      },
      {
        id: 'audience',
        role: 'fit',
        samples: [
          { text: '대상 · 인원', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...audienceTexts,
        ],
        minPx: 92,
        maxPx: 136,
        paddingPx: 14,
      },
      {
        id: 'budget',
        role: 'fit',
        samples: [
          { text: '예상 예산', fontPx: PRINT_SUBHEAD_FONT_PX, bold: true },
          ...budgetTexts.map((text) => ({ text, bold: true })),
        ],
        minPx: 88,
        maxPx: 132,
        paddingPx: 14,
      },
      {
        id: 'owners',
        role: 'flex',
        minPx: 150,
        flexWeight: 1.0,
      },
    ],
    A4_LANDSCAPE_PRINTABLE_PX
  );

  return [
    cols[0],
    cols[1],
    cols[2],
    cols[3],
    cols[4],
    cols[5],
    cols[6],
    cols[7],
  ];
}
