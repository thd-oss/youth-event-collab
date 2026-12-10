export type AccountType = 'all' | 'general' | 'retreat' | 'mission';

export type LedgerAccount = Exclude<AccountType, 'all'>;

export type TransactionType = 'income' | 'expense';

export type IncomeCategory = string;
export type ExpenseCategory = string;

export type PaymentMethod =
  | '체크카드'
  | '계좌이체'
  | '현금'
  | '개인선결제(청구)';

export type MokjangExpenseSubType = 'visitation' | 'fellowship';

export const MOKJANG_SUBTYPE_LABELS: Record<MokjangExpenseSubType, string> = {
  visitation: '심방비',
  fellowship: '회식·모임비',
};

export interface MokjangGroup {
  id: string;
  name: string; // 예: 1목장 (김송연 목장)
  leaderName: string; // 예: 김송연 목자
  /** 협업 허브 멤버 ID 연결 (목자 본인 권한 매칭용) */
  leaderMemberId?: string;
  /** 협업 허브 부목자(부리더) 멤버 ID 목록 (열람 권한 공동 부여) */
  assistantMemberIds?: string[];
  memberCount: number;
  visitationBudget: number; // 심방비 배정 예산
  fellowshipBudget: number; // 회식·모임비 배정 예산
  note?: string;
  updatedAt?: string;
}

export interface ReceiptMetadata {
  width: number;
  height: number;
  sizeKb: number;
  fileName?: string;
}

/** 비파괴 영수증 분할 세그먼트 (원본 이미지 기준 정규화 좌표 0.0 ~ 1.0) */
export interface ReceiptSegment {
  id: string;
  yStart: number;
  yEnd: number;
  xStart?: number;
  xEnd?: number;
}

/** 거래에 귀속되는 비파괴 영수증 분할 편집 설정 (Cut SSOT) */
export interface ReceiptEditConfig {
  version: 1;
  segments: ReceiptSegment[];
  updatedAt?: string;
}

/** 슬롯 내부 이미지 박스(W_img × H_img) 기준 정규화 자유 배치 좌표 (0.0 ~ 1.0) */
export interface SlotSegmentPlacement {
  segmentId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z?: number;
}

/** 단일 슬롯 내부 패킹 계산 결과 (자동 패킹·오버플로우·자유 배치 시드 공용) */
export interface PackedSlotResult {
  segmentIds: string[];
  placements: SlotSegmentPlacement[];
  renderedWidthMm: number;
  isUnderReadableWidth: boolean;
}

/** 영수증철 A4 페이지당 슬롯 밀도 (2: 1행2열, 4: 2행2열) */
export type ReceiptDensity = 2 | 4;

/** 개별 영수증 또는 분할 조각 참조 (미배치 대기함 등 공용) */
export type ReceiptItemRef =
  | { kind: 'tx'; txId: string }
  | { kind: 'segment'; txId: string; segmentId: string };

/** 같은 영수증의 1개 이상 분할 조각을 수용하는 A4 슬롯 카드 참조 */
export interface SegmentGroupSlotRef {
  kind: 'segment_group';
  txId: string;
  segmentIds: string[];
  layoutMode?: 'auto' | 'custom';
  placements?: SlotSegmentPlacement[];
}

/** A4 1칸(슬롯)의 내용물 판별 유니온 */
export type ReceiptSlotRef =
  | { kind: 'tx'; txId: string }
  | SegmentGroupSlotRef
  | { kind: 'empty' };

/** A4 영수증철 단일 페이지의 슬롯 배열 (길이는 해당 density와 일치) */
export interface ReceiptPageLayout {
  pageId: string;
  slots: ReceiptSlotRef[];
}

/** 특정 밀도(2-up 또는 4-up)의 페이지·슬롯 배치 상태 */
export interface ReceiptDensityLayout {
  density: ReceiptDensity;
  pages: ReceiptPageLayout[];
  unplaced?: ReceiptItemRef[];
  updatedAt: string;
}

/** 월·계정 스코프별 영수증철 배치 설정 (Packing & Placement SSOT) */
export interface ReceiptBookLayoutEntry {
  version: 1;
  activeDensity?: ReceiptDensity;
  byDensity: Partial<Record<ReceiptDensity, ReceiptDensityLayout>>;
  updatedAt: string;
}

/** key 형식: `${yearMonth}:${accountFilter}` (예: '2026-11:all') */
export type ReceiptBookLayoutsMap = Record<string, ReceiptBookLayoutEntry>;

export interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  type: TransactionType;
  account: LedgerAccount;
  category: string; // 1차 분류 (관/항: 사역 목적 또는 수입원)
  subCategory?: string; // 2차 분류 (항/세목: 세부 사역·행사·명목)
  detailCategory?: string; // 3차 분류 (목/세부목: 품목·집행 유형, 선택 입력)
  title: string; // 적요 (가맹점/내역명)
  memo: string; // 상세 산출근거 메모 (예: 김밥 3,500원×10줄)
  amount: number;
  paymentMethod: PaymentMethod;
  mokjangId?: string; // 귀속 목장 ID (선택)
  mokjangSubType?: MokjangExpenseSubType; // 'visitation'(심방비) | 'fellowship'(회식·모임비)
  receiptImage?: string; // Base64 Data URL 또는 Google Drive 썸네일 URL
  receiptDriveUrl?: string; // Google Drive 원본 뷰어 URL
  receiptMeta?: ReceiptMetadata;
  receiptEdit?: ReceiptEditConfig; // 비파괴 영수증 분할 정보 (미분할 시 undefined)
  createdAt: string;
  updatedAt?: string;
}

export interface ProcessedTransaction extends Transaction {
  runningBalance: number;
  evidenceNo?: string; // '#01', '#02', ...
}

/** 예산 항목의 구조화된 산출 기초 (단가 × 수량 × 횟수) */
export interface BudgetCalcSpec {
  unitPrice: number;
  qty?: number;
  qtyUnit?: string;
  freq?: number;
  freqUnit?: string;
}

export interface BudgetLineItem {
  id: string;
  entryType?: TransactionType; // 'expense'(기본) | 'income'(수입 예산 항목)
  category: string; // 1차 구분 (관) - 앱의 동적 카테고리 스키마와 연동
  subCategory?: string; // 2차 구분 (항: 선택)
  detailCategory?: string; // 3차 구분 (목: 선택)
  itemName: string; // 세부 항목명
  formula: string; // 산출 기초 (단가 × 수량 × 횟수)
  calcSpec?: BudgetCalcSpec; // 산출내역 편집 복원 및 즉시 재계산용 구조화 데이터
  amount: number; // 청구/예산 금액
  isTbd?: boolean; // true이면 금액 대신 '추후책정' 표기
  note: string; // 비고
  updatedAt?: string; // 항목별 최종 수정 시각 (다기기 3-Way 병합 최신 판정용)
}

/** 연간 예산안 하단 '교회 지원 요청 금액' 설정 및 결재선 (등주교회 청년부 공식 양식) */
export interface ChurchBudgetSupportPlan {
  /** 연간 예산안 우측 상단 2칸 결재란 (기본: ['회계', '부장']) */
  approvalRoles?: [string, string];
  /** 수련회 지원 요청액 수동 지정 (미지정 시 수련회 지출 - 수련회 수입 자동 계산) */
  retreatSupportOverride?: number | null;
  /** 수련회 지원 산출 근거 수동 문구 (미지정 시 자동 생성) */
  retreatNoteOverride?: string;
  /** 겨울 수련회 분할 청구예정액 (원) — 지정 시 자동 문구 3번째 줄로 조합 */
  winterRetreatClaimAmount?: number | null;
  /** 여름 수련회 분할 청구예정액 (원) — 지정 시 자동 문구 3번째 줄로 조합 */
  summerRetreatClaimAmount?: number | null;
  /** 수련회 지원 청구 예정 메모 (구버전/자유 메모 호환: 겨울·여름 금액 미입력 시 fallback 표시) */
  retreatScheduleNote?: string;
  /** 월별 사역 지원 요청액 수동 지정 (미지정 시 총 지원요청액 - 수련회 지원 자동 계산) */
  monthlySupportOverride?: number | null;
  /** 월별 사역 지원 산출 근거 수동 문구 (미지정 시 자동 생성) */
  monthlyNoteOverride?: string;
}

/** 예산안·특별예산 청구서 결재 확정 수정 잠금 상태 */
export interface BudgetApprovalLock {
  locked: boolean;
  lockedAt: string;
  lockedBy: string;
  lockedByRole?: string;
}

/** 사역(1차 분류)별 출납 장부 예산 집행 추적 기간 모드 */
export type CategoryBudgetPeriodMode =
  | 'annual'
  | 'half_year'
  | 'quarter'
  | 'monthly'
  | 'custom';

/** 사역(1차 분류)별 예산 집행 대상 기간 및 기간별 배정 예산 설정 */
export interface CategoryBudgetPeriodPlan {
  mode: CategoryBudgetPeriodMode;
  /** mode === 'quarter' 시 [1분기, 2분기, 3분기, 4분기] 배정 예산(원). 미설정 시 연간예산 균등 분할 */
  quarterBudgets?: [number, number, number, number];
  /** mode === 'half_year' 시 [상반기, 하반기] 배정 예산(원). 미설정 시 연간예산 균등 분할 */
  halfYearBudgets?: [number, number];
  /** mode === 'monthly' 시 월 배정 예산 수동 지정(원). 미지정 시 연간예산 ÷ 12 */
  monthlyBudgetOverride?: number | null;
  /** mode === 'custom' 시 대상 기간 시작일 (YYYY-MM-DD) */
  customStartDate?: string;
  /** mode === 'custom' 시 대상 기간 종료일 (YYYY-MM-DD) */
  customEndDate?: string;
  /** mode === 'custom' 시 대상 기간 목표 예산(원). 미지정 시 연간예산 */
  customTargetAmount?: number | null;
  /** mode === 'custom' 시 기간 표시명 (예: '여름수련회', 선택) */
  customLabel?: string;
}

export type BudgetTemplateType = 'retreat_claim' | 'annual_budget';

export interface BudgetDocument {
  id?: string; // 복수 특별예산 청구서 식별자 (예: 'claim-1', 'claim-...')
  templateType: BudgetTemplateType;
  fiscalYear?: number;
  title: string;
  subtitle: string;
  department: string;
  eventName: string;
  eventPeriod: string;
  eventLocation: string;
  participants: string;
  proposerName: string;
  proposerRole: string;
  requestDate: string;
  selfBurdenAmount: number; // 자체 부담금 (회비/등록비 등)
  selfBurdenNote: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  purposeNote: string;
  churchSupportPlan?: ChurchBudgetSupportPlan;
  /** 사역(1차 분류)별 예산 집행 기간·배정액 계획 (미설정 시 '연간' 기본 적용) */
  categoryBudgetPlans?: Record<string, CategoryBudgetPeriodPlan>;
  /** 결재 확정 시 수정 잠금 메타 (null/undefined이면 편집 가능) */
  approvalLock?: BudgetApprovalLock | null;
  items: BudgetLineItem[];
  updatedAt?: string;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface GeminiModelOption {
  id: string; // 예: 'gemini-3.5-flash-lite'
  displayName: string; // 예: 'Gemini 3.5 Flash-Lite'
  description?: string;
}

export interface FiscalYearCloudRef {
  folderId?: string;
  folderUrl?: string;
  spreadsheetId: string;
  spreadsheetUrl: string;
  receiptFolderId: string;
  receiptFolderUrl: string;
  lastSyncedAt?: string;
  lastCloudModifiedTime?: string;
}

export interface AccountBalancesSummary {
  general: number;
  retreat: number;
  mission: number;
  total: number;
}

export interface AppSettings {
  gasWebAppUrl: string;
  googleClientId?: string;
  googleAccountEmail?: string;
  googleAccountName?: string;
  googleSpreadsheetId?: string;
  googleSpreadsheetUrl?: string;
  googleReceiptFolderId?: string;
  googleReceiptFolderUrl?: string;
  googleAutoSync?: boolean;
  fiscalYearWorkspaces?: Record<string, FiscalYearCloudRef>;
  aiAccessCode?: string;
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels?: GeminiModelOption[];
  isProductionMode: boolean;
  departmentName: string;
  authorName: string;
  authorRole: string;
  approvalRoles: [string, string, string, string];
  showApprovalBox: boolean;
  syncCategoriesWithAnnualBudget: boolean;
  customIncomeCategories: string[];
  customExpenseCategories: string[];
  lastSyncedAt?: string;
  lastCloudModifiedTime?: string;
}

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'error';

export type ActiveViewMode =
  | 'ledger'
  | 'mokjang_share'
  | 'dues_ledger'
  | 'print_center'
  | 'budget_builder';

/** 회비 전용 입출금 내역 (교회 예산 장부·예산안과 완전히 격리) */
export interface DuesEntry {
  id: string;
  date: string; // YYYY-MM-DD
  type: TransactionType; // 'income' | 'expense'
  title: string; // 적요 (예: 11월 청년부 정기회비 입금, 임원 회의 간식)
  counterparty?: string; // 입금자 / 사용처 (선택)
  paymentMethod: PaymentMethod;
  amount: number;
  memo?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ProcessedDuesEntry extends DuesEntry {
  runningBalance: number;
}

export interface DuesLedgerState {
  fiscalYear: number;
  /** 전기(연초) 이월 회비 잔액 */
  carryoverBalance: number;
  entries: DuesEntry[];
  updatedAt: string;
}

export const ACCOUNT_LABELS: Record<AccountType, string> = {
  all: '전체',
  general: '일반회계(운영비)',
  retreat: '수련회·행사비',
  mission: '목적헌금·선교',
};

/**
 * 1차 수입 관/항 (무엇으로부터 들어온 수입인가?)
 */
export const INCOME_CATEGORIES: string[] = [
  '전월이월',
  '교회지원금(예산)',
  '부서회비/등록비',
  '찬조/기타수입',
  '수련회등록비',
  '회비수입',
];

/**
 * 2차 수입 세목 (수입 세부 명목)
 */
export const INCOME_SUBCATEGORIES_MAP: Record<string, string[]> = {
  전월이월: ['전월 이월금', '연초 이월금', '행사계정 이월금'],
  '교회지원금(예산)': [
    '월 정기예산 수령',
    '수련회·행사 특별지원금',
    '리더십·양육 지원금',
    '새가족·전도 지원금',
  ],
  '부서회비/등록비': [
    '월 정기회비',
    '수련회 참가등록비',
    '리더십 훈련 참가비',
    '청년부 행사 참가비',
  ],
  수련회등록비: [
    '수련회 참가등록비(정기)',
    '수련회 얼리버드 등록비',
    '수련회 부분참가 등록비',
  ],
  회비수입: ['월 정기회비', '임원·리더 회비', '목장 모임 회비'],
  '찬조/기타수입': [
    '교역자·장로·선배 찬조금',
    '수련회·행사 특별찬조',
    '예금 결산이자',
    '집행 잔액 환입',
  ],
};

export const COMMON_INCOME_SUBCATEGORIES: string[] = [
  '월 정기예산 수령',
  '수련회·행사 특별지원금',
  '수련회 참가등록비',
  '월 정기회비',
  '교역자·선배 찬조금',
  '전월 이월금',
  '예금 결산이자',
];

/**
 * 1차 지출 관/항 (어떤 사역 목적을 위한 지출인가?)
 */
export const EXPENSE_CATEGORIES: string[] = [
  '예배/양육비',
  '간식/다과비',
  '청년부행사/전도비',
  '수련회/행사비',
  '심방/축하/조의',
  '주보/인쇄/비품',
  '기타운영비',
];

/**
 * 2차 지출 세목 (그 사역에서 무엇을 구매/지출했는가? — 모든 사역 공통 품목)
 * 예: 리더십 훈련(1차) + 식비·간식/다과(2차), 청년부 행사(1차) + 식비·간식/다과(2차), 수련회(1차) + 식비·간식/다과(2차)
 */
export const COMMON_EXPENSE_SUBCATEGORIES: string[] = [
  '식비·간식/다과',
  '교재·도서·양육물품',
  '강사·사례비',
  '숙박·대관·차량',
  '심방·선물·꽃',
  '주보·인쇄·홍보물',
  '비품·데코·소모품',
];

export function getSuggestedSubCategories(
  type: TransactionType,
  category: string,
  budgetItemNames: string[] = []
): string[] {
  if (type === 'income') {
    const mapped = INCOME_SUBCATEGORIES_MAP[category] || [];
    return Array.from(
      new Set([...budgetItemNames, ...mapped, ...COMMON_INCOME_SUBCATEGORIES])
    );
  }
  return Array.from(
    new Set([...budgetItemNames, ...COMMON_EXPENSE_SUBCATEGORIES])
  );
}

export const PAYMENT_METHODS: PaymentMethod[] = [
  '체크카드',
  '계좌이체',
  '현금',
  '개인선결제(청구)',
];

export const CATEGORY_ICONS: Record<string, { emoji: string; bg: string }> = {
  전월이월: { emoji: '🏦', bg: '#E8F3FF' },
  '교회지원금(예산)': { emoji: '⛪', bg: '#E8F3FF' },
  '부서회비/등록비': { emoji: '💳', bg: '#E8F3FF' },
  회비수입: { emoji: '💳', bg: '#E8F3FF' },
  수련회등록비: { emoji: '🏕️', bg: '#E8F3FF' },
  '찬조/기타수입': { emoji: '🎁', bg: '#E8F3FF' },
  '간식/다과비': { emoji: '🍙', bg: '#F2F4F6' },
  '간식/새가족비': { emoji: '🍙', bg: '#F2F4F6' },
  '예배/양육비': { emoji: '📖', bg: '#F2F4F6' },
  '청년부행사/전도비': { emoji: '🎉', bg: '#F2F4F6' },
  '수련회/행사비': { emoji: '⛺', bg: '#F2F4F6' },
  '심방/축하/조의': { emoji: '💐', bg: '#F2F4F6' },
  '심방/선교/기타': { emoji: '💐', bg: '#F2F4F6' },
  '목장심방/회식비': { emoji: '🤝', bg: '#F2F4F6' },
  '주보/인쇄/비품': { emoji: '🖨️', bg: '#F2F4F6' },
  기타운영비: { emoji: '🗂️', bg: '#F2F4F6' },
};

/**
 * 예산안 구조가 변경되어 새로운 관/항 카테고리가 생성되더라도
 * 키워드를 분석해 가장 알맞은 아이콘과 배경색을 반환합니다.
 */
export function getCategoryIconMeta(
  category: string,
  type: TransactionType
): { emoji: string; bg: string } {
  if (CATEGORY_ICONS[category]) {
    return CATEGORY_ICONS[category];
  }
  if (type === 'income') {
    if (category.includes('이월')) return { emoji: '🏦', bg: '#E8F3FF' };
    if (category.includes('지원') || category.includes('예산'))
      return { emoji: '⛪', bg: '#E8F3FF' };
    if (category.includes('수련회') || category.includes('등록'))
      return { emoji: '🏕️', bg: '#E8F3FF' };
    if (category.includes('회비')) return { emoji: '💳', bg: '#E8F3FF' };
    return { emoji: '💰', bg: '#E8F3FF' };
  }
  if (
    category.includes('간식') ||
    category.includes('다과') ||
    category.includes('식비') ||
    category.includes('회식')
  ) {
    return { emoji: '🍙', bg: '#F2F4F6' };
  }
  if (
    category.includes('예배') ||
    category.includes('양육') ||
    category.includes('리더') ||
    category.includes('훈련')
  ) {
    return { emoji: '📖', bg: '#F2F4F6' };
  }
  if (category.includes('행사') || category.includes('전도')) {
    return { emoji: '🎉', bg: '#F2F4F6' };
  }
  if (
    category.includes('수련회') ||
    category.includes('아웃리치') ||
    category.includes('숙박')
  ) {
    return { emoji: '⛺', bg: '#F2F4F6' };
  }
  if (
    category.includes('심방') ||
    category.includes('축하') ||
    category.includes('목장')
  ) {
    return { emoji: '💐', bg: '#F2F4F6' };
  }
  if (
    category.includes('인쇄') ||
    category.includes('주보') ||
    category.includes('비품')
  ) {
    return { emoji: '🖨️', bg: '#F2F4F6' };
  }
  return { emoji: '🧾', bg: '#F2F4F6' };
}
