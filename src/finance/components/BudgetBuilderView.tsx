import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eraser,
  Eye,
  FileText,
  FileUp,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
  SectionHeader,
} from '../../components/UiPrimitives';
import {
  AppSettings,
  BudgetCalcSpec,
  BudgetDocument,
  BudgetLineItem,
  BudgetTemplateType,
  ChurchBudgetSupportPlan,
  COMMON_EXPENSE_SUBCATEGORIES,
  COMMON_INCOME_SUBCATEGORIES,
  TransactionType,
} from '../types/finance';
import {
  buildChurchAnnualBudgetPreset,
  computeAnnualChurchSupportSummary,
} from '../utils/annualBudgetChurchPreset';
import {
  BUDGET_FREQ_UNITS,
  BUDGET_QTY_UNITS,
  calculateBudgetCalcSpecAmount,
  formatBudgetFormula,
  parseBudgetFormula,
  resolveItemCalcSpec,
} from '../utils/budgetFormulaParser';
import {
  auditBudgetConsistency,
  collectAnnualBudgetPlanTargets,
  fixAutoReconcilablePeriodPlans,
  migrateCategoryBudgetPlanKeysOnCategoryRename,
  migrateCategoryBudgetPlanKeysOnSubRename,
  sanitizeCategoryBudgetPlansMap,
} from '../utils/categoryBudgetPeriod';
import {
  formatNumber,
  formatShortDate,
  formatWon,
  numberToKoreanCurrency,
} from '../utils/koreanCurrency';
import { computeClaimTableColumnLayout } from '../utils/printTableColumnSizer';
import {
  INITIAL_ANNUAL_BUDGET,
  INITIAL_RETREAT_BUDGET,
} from '../utils/sampleData';
import {
  BudgetsMap,
  createBlankClaimDocument,
  syncBudgetDocumentWithDepartment,
} from '../utils/syncManager';
import { A4ScalePreview } from './A4ScalePreview';
import { AnnualBudgetChurchSheet } from './AnnualBudgetChurchSheet';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { BudgetDocumentImportModal } from './BudgetDocumentImportModal';
import { CategoryBudgetPeriodSheet } from './CategoryBudgetPeriodSheet';
import { TdsDialog } from './TdsDialog';

interface BudgetBuilderViewProps {
  fiscalYear: number;
  yearMonth?: string;
  budgets: BudgetsMap;
  onUpdateBudgets: (nextBudgets: BudgetsMap) => void;
  onFlushSync?: () => void;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  activeExpenseCategories: string[];
  activeIncomeCategories?: string[];
  initialTemplate?: BudgetTemplateType;
  canManageFinance?: boolean;
  currentMemberName?: string;
  currentMemberRoleLabel?: string;
}

type BuilderScreenMode = 'card_editor' | 'a4_preview';

interface BudgetSubCategoryGroup {
  key: string;
  subCategory: string;
  items: BudgetLineItem[];
  subtotal: number;
  shareOfParent: number;
  hasThirdTier: boolean;
}

interface BudgetCategoryGroup {
  key: string;
  entryType: TransactionType;
  category: string;
  items: BudgetLineItem[];
  subGroups: BudgetSubCategoryGroup[];
  subtotal: number;
  sharePercent: number;
  color: string;
}

const EXPENSE_PALETTE = [
  '#661926',
  '#C28443',
  '#008A6E',
  '#8A531C',
  '#6D28D9',
  '#B45309',
  '#44403C',
  '#6E655E',
];

const INCOME_PALETTE = [
  '#10B981',
  '#059669',
  '#C28443',
  '#661926',
  '#44403C',
];

interface DraftFormState {
  category: string;
  subCategory: string;
  detailCategory: string;
  itemName: string;
  unitPriceStr: string;
  qtyStr: string;
  qtyUnit: string;
  freqStr: string;
  freqUnit: string;
  formula: string;
  amountStr: string;
  isTbd: boolean;
  note: string;
}

const EMPTY_DRAFT: DraftFormState = {
  category: '',
  subCategory: '',
  detailCategory: '',
  itemName: '',
  unitPriceStr: '',
  qtyStr: '',
  qtyUnit: '명',
  freqStr: '',
  freqUnit: '회',
  formula: '',
  amountStr: '',
  isTbd: false,
  note: '',
};

const UNASSIGNED_SUBCATEGORY_LABEL = '세부 항목 미지정';
const MAX_QUICK_CHIPS = 10;

const getEffectiveSubCategory = (item: BudgetLineItem): string =>
  item.subCategory?.trim() ||
  item.detailCategory?.trim() ||
  item.itemName?.trim() ||
  UNASSIGNED_SUBCATEGORY_LABEL;

const parseDigits = (raw: string): number => {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : 0;
};

export const BudgetBuilderView: React.FC<BudgetBuilderViewProps> = ({
  fiscalYear,
  yearMonth,
  budgets,
  onUpdateBudgets,
  onFlushSync,
  settings,
  activeExpenseCategories,
  activeIncomeCategories = [],
  initialTemplate = 'annual_budget',
  canManageFinance = true,
  currentMemberName,
  currentMemberRoleLabel,
}) => {
  const [activeTemplate, setActiveTemplate] =
    useState<BudgetTemplateType>(initialTemplate);
  const [activeClaimId, setActiveClaimId] = useState<string>(
    () => budgets.claims?.[0]?.id || budgets.retreat_claim?.id || 'claim-1'
  );

  useEffect(() => {
    if (initialTemplate) {
      setActiveTemplate(initialTemplate);
    }
  }, [initialTemplate]);

  const claims = useMemo(
    () =>
      budgets.claims && budgets.claims.length > 0
        ? budgets.claims
        : [budgets.retreat_claim],
    [budgets.claims, budgets.retreat_claim]
  );

  useEffect(() => {
    if (!claims.some((c) => c.id === activeClaimId)) {
      setActiveClaimId(claims[0]?.id || 'claim-1');
    }
  }, [claims, activeClaimId]);

  const activeClaimDoc = useMemo(
    () => claims.find((c) => c.id === activeClaimId) || claims[0],
    [claims, activeClaimId]
  );

  const onUpdateBudget = (
    templateType: BudgetTemplateType,
    nextDoc: BudgetDocument
  ) => {
    const stampedUpdatedAt = new Date().toISOString();
    if (templateType === 'annual_budget') {
      onUpdateBudgets({
        ...budgets,
        annual_budget: {
          ...nextDoc,
          id: 'annual_budget',
          templateType: 'annual_budget',
          fiscalYear: nextDoc.fiscalYear || fiscalYear,
          updatedAt: stampedUpdatedAt,
        },
      });
      return;
    }

    const targetId = activeClaimDoc.id || 'claim-1';
    const nextClaims = claims.map((c) =>
      c.id === targetId
        ? {
            ...nextDoc,
            id: targetId,
            templateType: 'retreat_claim' as const,
            fiscalYear: nextDoc.fiscalYear || fiscalYear,
            updatedAt: stampedUpdatedAt,
          }
        : c
    );
    onUpdateBudgets({
      ...budgets,
      claims: nextClaims,
      retreat_claim: nextClaims[0],
    });
  };

  const [screenMode, setScreenMode] =
    useState<BuilderScreenMode>('card_editor');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [isPeriodSheetOpen, setIsPeriodSheetOpen] = useState(false);
  const [churchPresetConfirmOpen, setChurchPresetConfirmOpen] = useState(false);
  const [lockConfirmMode, setLockConfirmMode] = useState<
    'lock' | 'unlock' | null
  >(null);
  const [a4ZoomMode, setA4ZoomMode] = useState<'fit' | 'actual'>('fit');

  // 아코디언 / 트리 UI 상태
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [collapsedSubGroups, setCollapsedSubGroups] = useState<
    Record<string, boolean>
  >({});
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [renamingGroupKey, setRenamingGroupKey] = useState<string | null>(null);
  const [renameGroupValue, setRenameGroupValue] = useState<string>('');
  const [renamingSubGroupKey, setRenamingSubGroupKey] = useState<string | null>(
    null
  );
  const [renameSubGroupValue, setRenameSubGroupValue] = useState<string>('');

  // 그룹/소그룹 내부 빠른 항목 추가 상태
  const [addingTarget, setAddingTarget] = useState<{
    entryType: TransactionType;
    category: string | null; // null이면 '새 1차 분류' 모드
    subCategory?: string | null; // 지정되면 '2차 소그룹 [+ 3차]' 모드
  } | null>(null);
  const [draft, setDraft] = useState<DraftFormState>(EMPTY_DRAFT);
  const [feedback, setFeedback] = useState<string>('');

  // 문서 기본정보 & 계좌정보 접이식 상태
  const [isDocMetaExpanded, setIsDocMetaExpanded] = useState<boolean>(false);

  // 인라인 편집 시 간편 단가 계산기 상태
  const [editCalcUnit, setEditCalcUnit] = useState<string>('');
  const [editCalcQty, setEditCalcQty] = useState<string>('');
  const [editCalcQtyUnit, setEditCalcQtyUnit] = useState<string>('명');
  const [editCalcFreq, setEditCalcFreq] = useState<string>('');
  const [editCalcFreqUnit, setEditCalcFreqUnit] = useState<string>('회');

  const draftCatInputRef = useRef<HTMLInputElement | null>(null);
  const draftSubInputRef = useRef<HTMLInputElement | null>(null);
  const draftDetailInputRef = useRef<HTMLInputElement | null>(null);

  const doc =
    activeTemplate === 'annual_budget' ? budgets.annual_budget : activeClaimDoc;
  const isLocked = Boolean(doc.approvalLock?.locked);

  const lockedAtDateLabel = useMemo(() => {
    const raw = doc.approvalLock?.lockedAt;
    if (!raw) return '';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }, [doc.approvalLock?.lockedAt]);

  // 템플릿 또는 활성 청구서 전환 시 편집/입력 패널 초기화
  useEffect(() => {
    setEditingItemId(null);
    setAddingTarget(null);
    setRenamingGroupKey(null);
    setRenamingSubGroupKey(null);
    setLockConfirmMode(null);
    setFeedback('');
  }, [activeTemplate, activeClaimId, fiscalYear]);

  // 결재 확정 잠금 시 열려 있던 편집기/모달 일괄 종료
  useEffect(() => {
    if (!isLocked) return;
    setEditingItemId(null);
    setAddingTarget(null);
    setRenamingGroupKey(null);
    setRenamingSubGroupKey(null);
    setIsDocMetaExpanded(false);
    setImportModalOpen(false);
    setChurchPresetConfirmOpen(false);
  }, [isLocked]);

  const handleAddNewClaim = () => {
    const newClaim = createBlankClaimDocument(
      fiscalYear,
      settings.departmentName,
      settings.authorName,
      settings.authorRole,
      {
        title: `${fiscalYear}년 ${settings.departmentName || '청년부'} 특별 예산 청구서 #${claims.length + 1}`,
        bankName: activeClaimDoc.bankName,
        accountNumber: activeClaimDoc.accountNumber,
        accountHolder: activeClaimDoc.accountHolder,
      }
    );
    const nextClaims = [...claims, newClaim];
    onUpdateBudgets({
      ...budgets,
      claims: nextClaims,
      retreat_claim: nextClaims[0],
    });
    setActiveTemplate('retreat_claim');
    setActiveClaimId(newClaim.id || 'claim-1');
    setScreenMode('card_editor');
    setIsDocMetaExpanded(true);
    showToast('새 특별예산 청구서를 추가했습니다.');
  };

  const handleDuplicateActiveClaim = () => {
    const clonedId = `claim-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const cloned: BudgetDocument = {
      ...activeClaimDoc,
      id: clonedId,
      templateType: 'retreat_claim',
      fiscalYear,
      title: `${activeClaimDoc.title} (사본)`,
      approvalLock: undefined,
      updatedAt: new Date().toISOString(),
      items: activeClaimDoc.items.map((item, idx) => ({
        ...item,
        id: `bg-${Date.now()}-${idx}`,
      })),
    };
    const nextClaims = [...claims, cloned];
    onUpdateBudgets({
      ...budgets,
      claims: nextClaims,
      retreat_claim: nextClaims[0],
    });
    setActiveClaimId(clonedId);
    showToast('현재 청구서를 복제했습니다.');
  };

  const handleDeleteActiveClaim = () => {
    if (isLocked) return;
    if (claims.length <= 1) return;
    if (
      !window.confirm(
        `"${activeClaimDoc.title || '이 청구서'}"를 삭제할까요?\n(다른 청구서와 연간 예산안은 유지됩니다)`
      )
    ) {
      return;
    }
    const nextClaims = claims.filter((c) => c.id !== activeClaimDoc.id);
    onUpdateBudgets({
      ...budgets,
      claims: nextClaims,
      retreat_claim: nextClaims[0],
    });
    setActiveClaimId(nextClaims[0]?.id || 'claim-1');
    showToast('청구서를 삭제했습니다.');
  };

  // 3단계 중첩 위계 트리 파생: 1차 분류 -> 2차 소그룹 -> 3차 세부 항목
  const {
    expenseGroups,
    incomeGroups,
    totalExpense,
    totalIncome,
    netChurchClaimAmount,
  } = useMemo(() => {
    const expMap = new Map<string, BudgetLineItem[]>();
    const incMap = new Map<string, BudgetLineItem[]>();
    let expTotal = 0;
    let incTotal = 0;

    doc.items.forEach((item) => {
      const eType: TransactionType =
        item.entryType === 'income' ? 'income' : 'expense';
      const cat = item.category.trim() || '미분류';
      const amt = item.isTbd ? 0 : Number(item.amount) || 0;

      if (eType === 'income') {
        incTotal += amt;
        const arr = incMap.get(cat) || [];
        arr.push(item);
        incMap.set(cat, arr);
      } else {
        expTotal += amt;
        const arr = expMap.get(cat) || [];
        arr.push(item);
        expMap.set(cat, arr);
      }
    });

    const buildCategoryGroups = (
      entryType: TransactionType,
      map: Map<string, BudgetLineItem[]>,
      grandTotal: number,
      palette: string[]
    ): BudgetCategoryGroup[] =>
      Array.from(map.entries()).map(([category, items], idx) => {
        const subtotal = items.reduce(
          (sum, it) => sum + (it.isTbd ? 0 : Number(it.amount) || 0),
          0
        );
        const sharePercent =
          grandTotal > 0 ? Math.round((subtotal / grandTotal) * 1000) / 10 : 0;

        // 2차 분류 기준 소그룹 파생
        const subMap = new Map<string, BudgetLineItem[]>();
        items.forEach((it) => {
          const subKey = getEffectiveSubCategory(it);
          const arr = subMap.get(subKey) || [];
          arr.push(it);
          subMap.set(subKey, arr);
        });

        const subGroups: BudgetSubCategoryGroup[] = Array.from(
          subMap.entries()
        ).map(([subCategory, subItems]) => {
          const subTotal = subItems.reduce(
            (sum, it) => sum + (it.isTbd ? 0 : Number(it.amount) || 0),
            0
          );
          const shareOfParent =
            subtotal > 0 ? Math.round((subTotal / subtotal) * 1000) / 10 : 0;
          const hasThirdTier =
            subItems.length >= 2 ||
            subItems.some((it) =>
              Boolean(it.subCategory?.trim() && it.detailCategory?.trim())
            );

          return {
            key: `${entryType}::${category}::${subCategory}`,
            subCategory,
            items: subItems,
            subtotal: subTotal,
            shareOfParent,
            hasThirdTier,
          };
        });

        return {
          key: `${entryType}::${category}`,
          entryType,
          category,
          items,
          subGroups,
          subtotal,
          sharePercent,
          color: palette[idx % palette.length],
        };
      });

    const expGroups = buildCategoryGroups(
      'expense',
      expMap,
      expTotal,
      EXPENSE_PALETTE
    );
    const incGroups = buildCategoryGroups(
      'income',
      incMap,
      incTotal,
      INCOME_PALETTE
    );

    const netClaim = Math.max(
      0,
      expTotal - (Number(doc.selfBurdenAmount) || 0)
    );

    return {
      expenseGroups: expGroups,
      incomeGroups: incGroups,
      totalExpense: expTotal,
      totalIncome: incTotal,
      netChurchClaimAmount: netClaim,
    };
  }, [doc.items, doc.selfBurdenAmount]);

  const annualSupportSummary = useMemo(
    () => computeAnnualChurchSupportSummary(doc),
    [doc]
  );

  const budgetAudit = useMemo(
    () =>
      activeTemplate === 'annual_budget'
        ? auditBudgetConsistency(doc)
        : { periodIssues: [], supportIssues: [], totalIssueCount: 0 },
    [activeTemplate, doc]
  );

  const budgetPeriodTree = useMemo(
    () =>
      activeTemplate === 'annual_budget'
        ? collectAnnualBudgetPlanTargets(doc.items).tree
        : [],
    [activeTemplate, doc.items]
  );

  const handleBulkReconcilePeriods = () => {
    if (isLocked || activeTemplate !== 'annual_budget') return;
    const nextPlans = fixAutoReconcilablePeriodPlans(doc, 'proportional');
    onUpdateBudget('annual_budget', {
      ...doc,
      categoryBudgetPlans: nextPlans,
    });
    showToast('세부 기간별 예산을 최신 항목 금액에 맞춰 정리했습니다.');
  };

  const claimTableCols = useMemo(() => {
    const categories = [
      ...expenseGroups.map((g) => g.category),
      ...incomeGroups.map((g) => g.category),
    ];
    const amountTexts = [
      ...doc.items.map((it) => formatNumber(it.amount)),
      ...expenseGroups.map((g) => formatWon(g.subtotal)),
      ...expenseGroups.flatMap((g) =>
        g.subGroups.map((sg) => formatWon(sg.subtotal))
      ),
      ...incomeGroups.map((g) => `+${formatWon(g.subtotal)}`),
      formatWon(totalExpense),
      `+${formatWon(totalIncome)}`,
      formatWon(netChurchClaimAmount),
    ];
    const noteTexts = doc.items
      .map((it) => it.note?.trim() || '')
      .filter(Boolean);
    return computeClaimTableColumnLayout({
      categories,
      amountTexts,
      selfBurdenText: `-${formatNumber(doc.selfBurdenAmount)}원`,
      noteTexts,
      isEditable: !isLocked,
    });
  }, [
    expenseGroups,
    incomeGroups,
    doc.items,
    doc.selfBurdenAmount,
    totalExpense,
    totalIncome,
    netChurchClaimAmount,
    isLocked,
  ]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(''), 2600);
  };

  const handleRequestLockMode = (mode: 'lock' | 'unlock') => {
    if (!canManageFinance) {
      showToast('회계 관리 권한이 있는 임원만 잠금·해제할 수 있습니다.');
      return;
    }
    setLockConfirmMode(mode);
  };

  const handleConfirmLockToggle = () => {
    if (!lockConfirmMode) return;
    if (!canManageFinance) {
      setLockConfirmMode(null);
      showToast('회계 관리 권한이 있는 임원만 잠금·해제할 수 있습니다.');
      return;
    }
    const nowIso = new Date().toISOString();
    if (lockConfirmMode === 'lock') {
      onUpdateBudget(activeTemplate, {
        ...doc,
        approvalLock: {
          locked: true,
          lockedAt: nowIso,
          lockedBy:
            currentMemberName?.trim() || settings.authorName?.trim() || '회계',
          lockedByRole:
            currentMemberRoleLabel?.trim() ||
            settings.authorRole?.trim() ||
            '회계',
        },
        updatedAt: nowIso,
      });
      setLockConfirmMode(null);
      showToast('결재 확정으로 수정이 잠겼습니다.');
      return;
    }
    onUpdateBudget(activeTemplate, {
      ...doc,
      approvalLock: undefined,
      updatedAt: nowIso,
    });
    setLockConfirmMode(null);
    showToast('수정 잠금이 해제되었습니다.');
  };

  const handleFieldChange = <K extends keyof BudgetDocument>(
    key: K,
    value: BudgetDocument[K]
  ) => {
    if (isLocked) return;
    onUpdateBudget(activeTemplate, {
      ...doc,
      [key]: value,
    });
  };

  const handleUpdateSupportPlan = (patch: Partial<ChurchBudgetSupportPlan>) => {
    if (isLocked) return;
    onUpdateBudget(activeTemplate, {
      ...doc,
      churchSupportPlan: {
        ...(doc.churchSupportPlan || {}),
        ...patch,
      },
    });
  };

  const handleResetSupportPlanOverrides = () => {
    if (isLocked) return;
    const prev = doc.churchSupportPlan || {};
    onUpdateBudget(activeTemplate, {
      ...doc,
      churchSupportPlan: {
        approvalRoles: prev.approvalRoles,
        winterRetreatClaimAmount: prev.winterRetreatClaimAmount,
        summerRetreatClaimAmount: prev.summerRetreatClaimAmount,
        retreatScheduleNote: prev.retreatScheduleNote,
      },
    });
    showToast('지원금 계산을 자동 산출로 되돌렸습니다.');
  };

  const handleApplyChurchPreset = (force = false) => {
    if (isLocked) return;
    if (activeTemplate !== 'annual_budget') return;
    if (!force && doc.items.length > 0) {
      setChurchPresetConfirmOpen(true);
      return;
    }
    const nextDoc = buildChurchAnnualBudgetPreset(fiscalYear, doc);
    onUpdateBudget('annual_budget', nextDoc);
    setChurchPresetConfirmOpen(false);
    setEditingItemId(null);
    setAddingTarget(null);
    setRenamingGroupKey(null);
    setRenamingSubGroupKey(null);
    showToast('우리 교회 연간 예산안 기본 양식을 불러왔습니다.');
  };

  const handleToggleItemTbd = (id: string, nextTbd: boolean) => {
    if (isLocked) return;
    const nextItems = doc.items.map((item) => {
      if (item.id !== id) return item;
      if (nextTbd) {
        return {
          ...item,
          isTbd: true,
          amount: 0,
          calcSpec: undefined,
        };
      }
      return {
        ...item,
        isTbd: false,
        note: item.note === '추후책정' ? '' : item.note,
      };
    });
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: nextItems,
    });
    if (nextTbd && editingItemId === id) {
      setEditCalcUnit('');
      setEditCalcQty('');
      setEditCalcFreq('');
    }
  };

  const handleItemChange = <K extends keyof BudgetLineItem>(
    id: string,
    key: K,
    value: BudgetLineItem[K]
  ) => {
    if (isLocked) return;
    const nextItems = doc.items.map((item) =>
      item.id === id ? { ...item, [key]: value } : item
    );
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: nextItems,
    });
  };

  const handleItemFormulaChange = (id: string, nextFormula: string) => {
    if (isLocked) return;
    const parsed = parseBudgetFormula(nextFormula);
    const nextItems = doc.items.map((item) => {
      if (item.id !== id) return item;
      if (parsed) {
        return {
          ...item,
          formula: nextFormula,
          calcSpec: parsed,
          amount: calculateBudgetCalcSpecAmount(parsed),
          isTbd: false,
        };
      }
      return {
        ...item,
        formula: nextFormula,
        calcSpec: undefined,
      };
    });
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: nextItems,
    });
    if (editingItemId === id) {
      if (parsed) {
        setEditCalcUnit(formatNumber(parsed.unitPrice));
        setEditCalcQty(parsed.qty && parsed.qty > 0 ? String(parsed.qty) : '');
        setEditCalcQtyUnit(parsed.qtyUnit || '명');
        setEditCalcFreq(parsed.freq && parsed.freq > 0 ? String(parsed.freq) : '');
        setEditCalcFreqUnit(parsed.freqUnit || '회');
      } else {
        setEditCalcUnit('');
        setEditCalcQty('');
        setEditCalcFreq('');
      }
    }
  };

  const handleItemDirectAmountChange = (id: string, nextAmount: number) => {
    if (isLocked) return;
    const nextItems = doc.items.map((item) => {
      if (item.id !== id) return item;
      const prevSpec = resolveItemCalcSpec(item);
      const wasAutoFormula = Boolean(
        prevSpec && item.formula.trim() === formatBudgetFormula(prevSpec)
      );
      return {
        ...item,
        amount: nextAmount,
        isTbd: nextAmount > 0 ? false : item.isTbd,
        calcSpec: undefined,
        // 이전 단가×수량 자동 산출식이 금액과 모순되지 않도록 자동 식이었던 경우에만 정리
        formula: wasAutoFormula ? '' : item.formula,
      };
    });
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: nextItems,
    });
    if (editingItemId === id) {
      setEditCalcUnit('');
      setEditCalcQty('');
      setEditCalcFreq('');
    }
  };

  const handleRemoveRow = (id: string) => {
    if (isLocked) return;
    if (editingItemId === id) setEditingItemId(null);
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: doc.items.filter((item) => item.id !== id),
    });
  };

  const handleRenameGroup = (
    entryType: TransactionType,
    oldCategory: string,
    newCategoryRaw: string
  ) => {
    if (isLocked) return;
    const nextCat = newCategoryRaw.trim();
    if (!nextCat || nextCat === oldCategory) {
      setRenamingGroupKey(null);
      return;
    }
    const nextItems = doc.items.map((item) => {
      const itemType: TransactionType =
        item.entryType === 'income' ? 'income' : 'expense';
      const itemCat = item.category.trim() || '미분류';
      if (itemType === entryType && itemCat === oldCategory) {
        return { ...item, category: nextCat };
      }
      return item;
    });
    const nextCategoryBudgetPlans =
      activeTemplate === 'annual_budget' && entryType === 'expense'
        ? migrateCategoryBudgetPlanKeysOnCategoryRename(
            doc.categoryBudgetPlans,
            oldCategory,
            nextCat
          )
        : doc.categoryBudgetPlans;
    onUpdateBudget(activeTemplate, {
      ...doc,
      ...(activeTemplate === 'annual_budget'
        ? { categoryBudgetPlans: nextCategoryBudgetPlans }
        : {}),
      items: nextItems,
    });
    setRenamingGroupKey(null);
    showToast(`1차 분류가 [${nextCat}]로 변경되었습니다.`);
  };

  const handleRenameSubGroup = (
    entryType: TransactionType,
    category: string,
    oldSubCategory: string,
    newSubCategoryRaw: string
  ) => {
    if (isLocked) return;
    const nextSub = newSubCategoryRaw.trim();
    if (!nextSub || nextSub === oldSubCategory) {
      setRenamingSubGroupKey(null);
      return;
    }
    const nextItems = doc.items.map((item) => {
      const itemType: TransactionType =
        item.entryType === 'income' ? 'income' : 'expense';
      const itemCat = item.category.trim() || '미분류';
      const itemSub = getEffectiveSubCategory(item);
      if (
        itemType === entryType &&
        itemCat === category &&
        itemSub === oldSubCategory
      ) {
        return { ...item, subCategory: nextSub };
      }
      return item;
    });
    const nextCategoryBudgetPlans =
      activeTemplate === 'annual_budget' && entryType === 'expense'
        ? migrateCategoryBudgetPlanKeysOnSubRename(
            doc.categoryBudgetPlans,
            category,
            oldSubCategory,
            nextSub
          )
        : doc.categoryBudgetPlans;
    onUpdateBudget(activeTemplate, {
      ...doc,
      ...(activeTemplate === 'annual_budget'
        ? { categoryBudgetPlans: nextCategoryBudgetPlans }
        : {}),
      items: nextItems,
    });
    setRenamingSubGroupKey(null);
    showToast(`2차 분류가 [${nextSub}]로 변경되었습니다.`);
  };

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  const toggleSubGroupCollapsed = (subGroupKey: string) => {
    setCollapsedSubGroups((prev) => ({
      ...prev,
      [subGroupKey]: !prev[subGroupKey],
    }));
  };

  const openInlineAdd = (
    entryType: TransactionType,
    category: string | null,
    subCategory: string | null = null
  ) => {
    if (isLocked) return;
    setEditingItemId(null);
    setRenamingGroupKey(null);
    setRenamingSubGroupKey(null);
    if (category) {
      const gKey = `${entryType}::${category}`;
      setCollapsedGroups((prev) => ({ ...prev, [gKey]: false }));
      if (subCategory) {
        const subKey = `${entryType}::${category}::${subCategory}`;
        setCollapsedSubGroups((prev) => ({ ...prev, [subKey]: false }));
      }
    }
    setAddingTarget({ entryType, category, subCategory });
    setDraft({
      ...EMPTY_DRAFT,
      category: category || '',
      subCategory: subCategory || '',
    });
    setTimeout(() => {
      if (category && subCategory) {
        draftDetailInputRef.current?.focus();
      } else if (category) {
        draftSubInputRef.current?.focus();
      } else {
        draftCatInputRef.current?.focus();
      }
    }, 60);
  };

  const updateDraftMultipliers = (patch: Partial<DraftFormState>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      const unitPrice = parseDigits(next.unitPriceStr);
      const qty = parseDigits(next.qtyStr);
      const freq = parseDigits(next.freqStr);
      if (unitPrice > 0) {
        const spec: BudgetCalcSpec = {
          unitPrice,
          ...(qty > 0 ? { qty, qtyUnit: next.qtyUnit } : {}),
          ...(freq > 0 ? { freq, freqUnit: next.freqUnit } : {}),
        };
        next.amountStr = formatNumber(calculateBudgetCalcSpecAmount(spec));
        next.formula = formatBudgetFormula(spec);
      } else if ('unitPriceStr' in patch) {
        const prevUnit = parseDigits(prev.unitPriceStr);
        if (prevUnit > 0) {
          next.amountStr = '';
          next.formula = '';
        }
      }
      return next;
    });
  };

  const handleSubmitInlineAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !addingTarget) return;

    const cleanCategory =
      (addingTarget.category || draft.category).trim() ||
      (addingTarget.entryType === 'income' ? '교회지원금(예산)' : '기타운영비');
    const cleanSubCategory = (
      addingTarget.subCategory || draft.subCategory
    ).trim();
    const cleanDetailCategory = draft.detailCategory.trim();
    const cleanDescription = draft.itemName.trim();
    const numericAmount = draft.isTbd ? 0 : parseDigits(draft.amountStr);

    if (!cleanSubCategory && !cleanDetailCategory) {
      showToast('2차 분류 또는 3차 분류를 입력해 주세요.');
      return;
    }

    if (addingTarget.subCategory && !cleanDetailCategory && !cleanDescription) {
      showToast('3차 분류 또는 설명을 입력해 주세요.');
      return;
    }

    const draftUnit = parseDigits(draft.unitPriceStr);
    const draftQty = parseDigits(draft.qtyStr);
    const draftFreq = parseDigits(draft.freqStr);
    const derivedCalcSpec: BudgetCalcSpec | undefined = draft.isTbd
      ? undefined
      : draftUnit > 0
        ? {
            unitPrice: draftUnit,
            ...(draftQty > 0 ? { qty: draftQty, qtyUnit: draft.qtyUnit } : {}),
            ...(draftFreq > 0 ? { freq: draftFreq, freqUnit: draft.freqUnit } : {}),
          }
        : parseBudgetFormula(draft.formula) ||
          (numericAmount > 0
            ? { unitPrice: numericAmount, qty: 1, qtyUnit: '식' }
            : undefined);

    const newItem: BudgetLineItem = {
      id: `bg-${Date.now()}`,
      entryType: addingTarget.entryType,
      category: cleanCategory,
      subCategory: cleanSubCategory,
      detailCategory: cleanDetailCategory || undefined,
      itemName: cleanDescription,
      formula: draft.isTbd
        ? ''
        : draft.formula.trim() ||
          (derivedCalcSpec ? formatBudgetFormula(derivedCalcSpec) : ''),
      ...(derivedCalcSpec ? { calcSpec: derivedCalcSpec } : {}),
      amount: numericAmount,
      ...(draft.isTbd ? { isTbd: true } : {}),
      note: draft.note.trim(),
    };

    onUpdateBudget(activeTemplate, {
      ...doc,
      items: [...doc.items, newItem],
    });

    const keepLockedSub = addingTarget.subCategory ? cleanSubCategory : null;
    setAddingTarget({
      entryType: addingTarget.entryType,
      category: cleanCategory,
      subCategory: keepLockedSub,
    });
    setDraft({
      ...EMPTY_DRAFT,
      category: cleanCategory,
      subCategory: keepLockedSub || '',
    });

    const pathLabel = cleanDetailCategory
      ? cleanSubCategory
        ? `${cleanCategory} › ${cleanSubCategory} › ${cleanDetailCategory}`
        : `${cleanCategory} › ${cleanDetailCategory}`
      : `${cleanCategory} › ${cleanSubCategory}`;
    showToast(
      draft.isTbd
        ? `[${pathLabel}] 추후책정으로 추가됨`
        : `[${pathLabel}] ${formatWon(numericAmount)} 추가됨`
    );

    if (keepLockedSub) {
      setTimeout(() => {
        draftDetailInputRef.current?.focus();
      }, 40);
    }
  };

  const handleOpenEditItem = (item: BudgetLineItem) => {
    if (isLocked) return;
    if (editingItemId === item.id) {
      setEditingItemId(null);
      return;
    }
    setAddingTarget(null);
    setEditingItemId(item.id);
    // 저장된 산출내역(calcSpec) 또는 기존 산출식 문자열에서 단가·수량·횟수를 그대로 복원
    const spec = resolveItemCalcSpec(item);
    setEditCalcUnit(spec && spec.unitPrice > 0 ? formatNumber(spec.unitPrice) : '');
    setEditCalcQty(spec && spec.qty && spec.qty > 0 ? String(spec.qty) : '');
    setEditCalcQtyUnit(spec?.qtyUnit || '명');
    setEditCalcFreq(spec && spec.freq && spec.freq > 0 ? String(spec.freq) : '');
    setEditCalcFreqUnit(spec?.freqUnit || '회');
  };

  const applyEditItemCalculator = (
    itemId: string,
    uStr: string,
    qStr: string,
    qUnit: string,
    fStr: string,
    fUnit: string
  ) => {
    if (isLocked) return;
    const unitPrice = parseDigits(uStr);
    const qty = parseDigits(qStr);
    const freq = parseDigits(fStr);

    if (unitPrice <= 0) {
      const nextItems = doc.items.map((item) =>
        item.id === itemId
          ? { ...item, calcSpec: undefined, amount: 0, formula: '' }
          : item
      );
      onUpdateBudget(activeTemplate, {
        ...doc,
        items: nextItems,
      });
      return;
    }

    const nextSpec: BudgetCalcSpec = {
      unitPrice,
      ...(qty > 0 ? { qty, qtyUnit: qUnit } : {}),
      ...(freq > 0 ? { freq, freqUnit: fUnit } : {}),
    };
    const total = calculateBudgetCalcSpecAmount(nextSpec);
    const nextFormula = formatBudgetFormula(nextSpec);

    const nextItems = doc.items.map((item) =>
      item.id === itemId
        ? {
            ...item,
            calcSpec: nextSpec,
            amount: total,
            formula: nextFormula,
            isTbd: false,
          }
        : item
    );
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: nextItems,
    });
  };

  const handleAddBlankRowForA4 = () => {
    if (isLocked) return;
    const newItem: BudgetLineItem = {
      id: `bg-${Date.now()}`,
      entryType: 'expense',
      category: expenseGroups[expenseGroups.length - 1]?.category || '기타운영비',
      subCategory: '',
      detailCategory: '',
      itemName: '',
      formula: '',
      amount: 0,
      note: '',
    };
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: [...doc.items, newItem],
    });
  };

  const handleClearAllItems = () => {
    if (isLocked) return;
    onUpdateBudget(activeTemplate, {
      ...doc,
      items: [],
      selfBurdenAmount: 0,
      selfBurdenNote: '',
    });
    setEditingItemId(null);
    setAddingTarget({ entryType: 'expense', category: null, subCategory: null });
    setDraft(EMPTY_DRAFT);
    setScreenMode('card_editor');
    showToast('항목을 모두 비웠습니다.');
  };

  const handleResetTemplate = () => {
    if (isLocked) return;
    const rawDefaultDoc =
      activeTemplate === 'retreat_claim'
        ? INITIAL_RETREAT_BUDGET
        : INITIAL_ANNUAL_BUDGET;
    const { doc: syncedDefaultDoc } = syncBudgetDocumentWithDepartment(
      rawDefaultDoc,
      settings.departmentName,
      undefined,
      settings.authorName
    );
    onUpdateBudget(activeTemplate, syncedDefaultDoc);
    setEditingItemId(null);
    setAddingTarget(null);
    setRenamingGroupKey(null);
    setRenamingSubGroupKey(null);
    showToast('샘플 예산안이 복원되었습니다.');
  };

  const allExpanded =
    expenseGroups.length + incomeGroups.length > 0 &&
    [...expenseGroups, ...incomeGroups].every((g) => !collapsedGroups[g.key]);

  const toggleExpandAll = () => {
    const nextGroupState: Record<string, boolean> = {};
    const nextSubState: Record<string, boolean> = {};
    const shouldCollapse = allExpanded;
    [...expenseGroups, ...incomeGroups].forEach((g) => {
      nextGroupState[g.key] = shouldCollapse;
      g.subGroups.forEach((sg) => {
        nextSubState[sg.key] = shouldCollapse;
      });
    });
    setCollapsedGroups(nextGroupState);
    setCollapsedSubGroups(nextSubState);
  };

  // 인라인 추가 폼 렌더러 (새 1차 분류 / 1차 그룹 [+ 항목] / 2차 소그룹 [+ 3차] 3종 공용)
  const renderInlineAddForm = (
    entryType: TransactionType,
    lockedCategory: string | null,
    lockedSubCategory: string | null = null,
    existingSubCategories: string[] = []
  ) => {
    const isIncome = entryType === 'income';
    const commonDetailChips = isIncome
      ? COMMON_INCOME_SUBCATEGORIES
      : COMMON_EXPENSE_SUBCATEGORIES;
    const catChips = Array.from(
      new Set([
        ...(isIncome ? activeIncomeCategories : activeExpenseCategories),
      ])
    ).slice(0, MAX_QUICK_CHIPS);
    const subChips = Array.from(
      new Set([...existingSubCategories, ...commonDetailChips])
    ).slice(0, MAX_QUICK_CHIPS);

    const formTitle =
      lockedCategory && lockedSubCategory
        ? `[${lockedCategory} › ${lockedSubCategory}] 3차 항목 추가`
        : lockedCategory
          ? `[${lockedCategory}] 항목 추가`
          : isIncome
            ? '새 수입 분류 추가'
            : '새 1차 분류 추가';

    return (
      <form
        onSubmit={handleSubmitInlineAdd}
        className="bg-surface-subtle rounded-2xl p-t3 space-y-t3 border border-line"
      >
        <div className="flex items-center justify-between gap-t2">
          <span className="text-[13px] font-bold text-ink-primary truncate">
            {formTitle}
          </span>
          <button
            type="button"
            onClick={() => setAddingTarget(null)}
            aria-label="입력 닫기"
            className="w-8 h-8 rounded-full bg-[#FFFFFF] text-ink-secondary flex items-center justify-center hover:bg-line shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1차 분류 입력 (새 1차 분류 모드일 때만) */}
        {!lockedCategory && (
          <div className="space-y-t2">
            <label className="block text-[11.5px] font-semibold text-ink-secondary">
              1차 분류 (필수)
            </label>
            <input
              ref={draftCatInputRef}
              type="text"
              value={draft.category}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, category: e.target.value }))
              }
              placeholder={
                isIncome ? '예: 교회지원금' : '예: 수련회/행사비'
              }
              className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13.5px] font-bold text-ink-primary placeholder:text-ink-subtle placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
            {catChips.length > 0 && (
              <div className="flex flex-wrap gap-t2">
                {catChips.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, category: cat }))
                    }
                    className={`px-2.5 py-1 rounded-full text-[11.5px] font-semibold transition-all active:scale-[0.97] ${
                      draft.category === cat
                        ? 'bg-brand-primary text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] text-ink-secondary hover:bg-line'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 2차 분류 입력 (2차 소그룹 고정 모드가 아닐 때) */}
        {!lockedSubCategory && (
          <div className="space-y-t2">
            <label className="block text-[11.5px] font-semibold text-ink-secondary">
              2차 분류 (필수)
            </label>
            <input
              ref={draftSubInputRef}
              type="text"
              value={draft.subCategory}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, subCategory: e.target.value }))
              }
              placeholder={
                isIncome ? '예: 정기예산' : '예: 동계수련회'
              }
              className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13.5px] font-bold text-ink-primary placeholder:text-ink-subtle placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
            {subChips.length > 0 && (
              <div className="flex flex-wrap gap-t2">
                {subChips.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, subCategory: sub }))
                    }
                    className={`px-2.5 py-1 rounded-full text-[11.5px] font-semibold transition-all active:scale-[0.97] ${
                      draft.subCategory === sub
                        ? 'bg-ink-primary text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] text-ink-secondary hover:bg-line'
                    }`}
                  >
                    {sub}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3차 분류 (선택) + 설명 (선택) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
          <div className="space-y-t2">
            <label className="block text-[11.5px] font-semibold text-ink-secondary">
              3차 분류 (선택)
            </label>
            <input
              ref={draftDetailInputRef}
              type="text"
              value={draft.detailCategory}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  detailCategory: e.target.value,
                }))
              }
              placeholder={
                isIncome ? '예: 1차 등록비' : '예: 식비·간식'
              }
              className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13.5px] font-bold text-ink-primary placeholder:text-ink-subtle placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>

          <div className="space-y-t2">
            <label className="block text-[11.5px] font-semibold text-ink-secondary">
              설명 (선택)
            </label>
            <input
              type="text"
              value={draft.itemName}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, itemName: e.target.value }))
              }
              placeholder="구체적 내역"
              className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13.5px] text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>
        </div>

        {/* 3차 세목 빠른 칩 */}
        <div className="flex flex-wrap gap-t2">
          {commonDetailChips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  detailCategory: prev.detailCategory === chip ? '' : chip,
                }))
              }
              className={`px-2.5 py-1 rounded-full text-[11.5px] font-semibold transition-all active:scale-[0.97] ${
                draft.detailCategory === chip
                  ? 'bg-brand-primary text-[#FFFFFF]'
                  : 'bg-[#FFFFFF] text-ink-secondary hover:bg-line'
              }`}
            >
              {chip}
            </button>
          ))}
        </div>

        {/* 단가 × 수량 × 횟수 간편 계산기 (모바일 2행: 단가 풀폭 + 수량|횟수 2열) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-t2">
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[11px] font-medium text-ink-subtle mb-t2">
              단가 (원)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={draft.unitPriceStr}
              onChange={(e) => {
                const n = parseDigits(e.target.value);
                updateDraftMultipliers({
                  unitPriceStr: n > 0 ? formatNumber(n) : '',
                });
              }}
              placeholder="예: 10,000"
              className="w-full min-w-0 h-9 px-2.5 rounded-xl bg-[#FFFFFF] text-right text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-ink-subtle mb-t2">
              수량
            </label>
            <div className="flex gap-t1 min-w-0">
              <input
                type="text"
                inputMode="numeric"
                value={draft.qtyStr}
                onChange={(e) => {
                  const n = parseDigits(e.target.value);
                  updateDraftMultipliers({
                    qtyStr: n > 0 ? String(n) : '',
                  });
                }}
                placeholder="40"
                className="min-w-0 flex-1 h-9 px-2 rounded-xl bg-[#FFFFFF] text-right text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <select
                value={draft.qtyUnit}
                onChange={(e) =>
                  updateDraftMultipliers({ qtyUnit: e.target.value })
                }
                aria-label="수량 단위"
                className="h-9 px-1.5 rounded-xl bg-[#FFFFFF] text-[12px] font-semibold text-ink-secondary shrink-0 focus:outline-none"
              >
                <option value="명">명</option>
                <option value="개월">개월</option>
                <option value="개">개</option>
                <option value="식">식</option>
                <option value="부">부</option>
              </select>
            </div>
          </div>
          <div className="min-w-0">
            <label className="block text-[11px] font-medium text-ink-subtle mb-t2">
              횟수
            </label>
            <div className="flex gap-t1 min-w-0">
              <input
                type="text"
                inputMode="numeric"
                value={draft.freqStr}
                onChange={(e) => {
                  const n = parseDigits(e.target.value);
                  updateDraftMultipliers({
                    freqStr: n > 0 ? String(n) : '',
                  });
                }}
                placeholder="1"
                className="min-w-0 flex-1 h-9 px-2 rounded-xl bg-[#FFFFFF] text-right text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <select
                value={draft.freqUnit}
                onChange={(e) =>
                  updateDraftMultipliers({ freqUnit: e.target.value })
                }
                aria-label="횟수 단위"
                className="h-9 px-1.5 rounded-xl bg-[#FFFFFF] text-[12px] font-semibold text-ink-secondary shrink-0 focus:outline-none"
              >
                <option value="회">회</option>
                <option value="개월">개월</option>
                <option value="박">박</option>
                <option value="끼">끼</option>
              </select>
            </div>
          </div>
        </div>

        {/* 금액 · 산출식 · 비고 */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-t3">
          <div className="sm:col-span-4">
            <div className="flex items-center justify-between gap-t2 mb-t1">
              <label className="block text-[11.5px] font-semibold text-ink-secondary">
                예산 금액 (원)
              </label>
              <label className="inline-flex items-center gap-t1 text-[11.5px] font-semibold text-ink-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.isTbd}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDraft((prev) => ({
                      ...prev,
                      isTbd: checked,
                      ...(checked
                        ? {
                            amountStr: '',
                            unitPriceStr: '',
                            qtyStr: '',
                            freqStr: '',
                            formula: '',
                          }
                        : {}),
                    }));
                  }}
                  className="h-3.5 w-3.5 rounded accent-brand-primary"
                />
                <span>추후책정</span>
              </label>
            </div>
            <div className="relative flex items-center">
              <input
                type="text"
                inputMode="numeric"
                disabled={draft.isTbd}
                value={draft.isTbd ? '' : draft.amountStr}
                onChange={(e) => {
                  const n = parseDigits(e.target.value);
                  setDraft((prev) => ({
                    ...prev,
                    amountStr: n > 0 ? formatNumber(n) : '',
                    isTbd: false,
                  }));
                }}
                placeholder={draft.isTbd ? '추후책정' : '0'}
                className="w-full h-10 pl-3 pr-8 rounded-xl bg-[#FFFFFF] text-right text-[15px] font-bold text-brand-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary disabled:bg-surface-canvas disabled:text-ink-subtle"
              />
              {!draft.isTbd && (
                <span className="absolute right-3 text-[12.5px] font-bold text-ink-secondary pointer-events-none">
                  원
                </span>
              )}
            </div>
          </div>

          <div className="sm:col-span-5">
            <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
              산출식
            </label>
            <input
              type="text"
              value={draft.formula}
              onChange={(e) => {
                const nextFormula = e.target.value;
                const parsed = parseBudgetFormula(nextFormula);
                setDraft((prev) =>
                  parsed
                    ? {
                        ...prev,
                        formula: nextFormula,
                        unitPriceStr: formatNumber(parsed.unitPrice),
                        qtyStr: parsed.qty ? String(parsed.qty) : '',
                        qtyUnit: parsed.qtyUnit || prev.qtyUnit,
                        freqStr: parsed.freq ? String(parsed.freq) : '',
                        freqUnit: parsed.freqUnit || prev.freqUnit,
                        amountStr: formatNumber(
                          calculateBudgetCalcSpecAmount(parsed)
                        ),
                      }
                    : { ...prev, formula: nextFormula }
                );
              }}
              placeholder="예: 10,000원 × 40명"
              className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13px] text-ink-secondary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
              비고 (선택)
            </label>
            <input
              type="text"
              value={draft.note}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, note: e.target.value }))
              }
              placeholder="비고"
              className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13px] text-ink-secondary focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-t2 pt-1">
          <button
            type="button"
            onClick={() => setAddingTarget(null)}
            className="h-9 px-3.5 rounded-xl bg-[#FFFFFF] text-ink-secondary text-[12.5px] font-semibold hover:bg-line"
          >
            닫기
          </button>
          <button
            type="submit"
            className="h-9 px-4 rounded-xl bg-brand-primary text-[#FFFFFF] text-[13px] font-bold flex items-center gap-t1 active:scale-[0.97]"
          >
            <Plus className="w-4 h-4" />
            <span>항목 추가</span>
          </button>
        </div>
      </form>
    );
  };

  // 그룹 섹션 렌더러 (지출 예산 / 수입 예산 공용)
  const renderSection = (
    entryType: TransactionType,
    groups: BudgetCategoryGroup[],
    sectionTotal: number
  ) => {
    const isIncome = entryType === 'income';
    const sectionItemCount = groups.reduce((acc, g) => acc + g.items.length, 0);
    const isAddingNewGroup =
      addingTarget?.entryType === entryType && addingTarget.category === null;

    const categoryMoveOptions = Array.from(
      new Set([
        ...groups.map((g) => g.category),
        ...(isIncome ? activeIncomeCategories : activeExpenseCategories),
      ])
    );

    const renderInlineEditCard = (
      item: BudgetLineItem,
      existingSubCategories: string[]
    ) => {
      const detailChips = isIncome
        ? COMMON_INCOME_SUBCATEGORIES
        : COMMON_EXPENSE_SUBCATEGORIES;
      const subDatalistId = `sub-list-${entryType}-${item.id}`;

      return (
        <div
          key={item.id}
          className="bg-surface-subtle rounded-2xl p-t3 space-y-t3 border border-brand-primary/30"
        >
          <div className="flex items-center justify-between gap-t2">
            <span className="text-[12.5px] font-bold text-brand-primary">
              항목 편집
            </span>
            <div className="flex items-center gap-t2">
              <button
                type="button"
                onClick={() => handleRemoveRow(item.id)}
                className="h-8 px-2.5 rounded-lg bg-[#FFEEF0] text-[#F04452] text-[12px] font-bold flex items-center gap-t1 whitespace-nowrap active:scale-[0.97]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>삭제</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingItemId(null);
                  onFlushSync?.();
                }}
                className="h-8 px-3 rounded-lg bg-brand-primary text-[#FFFFFF] text-[12px] font-bold flex items-center gap-t1 whitespace-nowrap active:scale-[0.97]"
              >
                <Check className="w-3.5 h-3.5" />
                <span>완료</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-t3">
            <div>
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                1차 분류
              </label>
              <input
                type="text"
                list={`cat-list-${entryType}`}
                value={item.category}
                onChange={(e) =>
                  handleItemChange(item.id, 'category', e.target.value)
                }
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[13px] font-bold text-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <datalist id={`cat-list-${entryType}`}>
                {categoryMoveOptions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                2차 분류
              </label>
              <input
                type="text"
                list={subDatalistId}
                value={item.subCategory || ''}
                onChange={(e) =>
                  handleItemChange(item.id, 'subCategory', e.target.value)
                }
                placeholder="예: 동계수련회"
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[13px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <datalist id={subDatalistId}>
                {existingSubCategories.map((sub) => (
                  <option key={sub} value={sub} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                3차 분류 (선택)
              </label>
              <input
                type="text"
                value={item.detailCategory || ''}
                onChange={(e) =>
                  handleItemChange(
                    item.id,
                    'detailCategory',
                    e.target.value || undefined
                  )
                }
                placeholder="예: 식비·간식/다과"
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[13px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
          </div>

          {/* 3차 세목 빠른 선택 칩 */}
          <div className="flex flex-wrap gap-t2">
            {detailChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() =>
                  handleItemChange(
                    item.id,
                    'detailCategory',
                    item.detailCategory === chip ? undefined : chip
                  )
                }
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all active:scale-[0.97] ${
                  item.detailCategory === chip
                    ? 'bg-brand-primary text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] text-ink-secondary hover:bg-line'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>

          {/* 설명 & 금액 */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-t3">
            <div className="sm:col-span-7">
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                설명 (선택)
              </label>
              <input
                type="text"
                value={item.itemName}
                onChange={(e) =>
                  handleItemChange(item.id, 'itemName', e.target.value)
                }
                placeholder="구체적 내역"
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>

            <div className="sm:col-span-5">
              <div className="flex items-center justify-between gap-t2 mb-t1">
                <label className="block text-[11px] font-semibold text-ink-subtle">
                  금액 (원)
                </label>
                <label className="inline-flex items-center gap-t1 text-[11.5px] font-semibold text-ink-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(item.isTbd)}
                    onChange={(e) =>
                      handleToggleItemTbd(item.id, e.target.checked)
                    }
                    className="h-3.5 w-3.5 rounded accent-brand-primary"
                  />
                  <span>추후책정</span>
                </label>
              </div>
              <div className="relative flex items-center">
                <input
                  type="text"
                  inputMode="numeric"
                  disabled={Boolean(item.isTbd)}
                  value={
                    item.isTbd
                      ? ''
                      : item.amount > 0
                        ? formatNumber(item.amount)
                        : ''
                  }
                  placeholder={item.isTbd ? '추후책정' : '0'}
                  onChange={(e) =>
                    handleItemDirectAmountChange(
                      item.id,
                      parseDigits(e.target.value)
                    )
                  }
                  className="w-full h-9 pl-3 pr-8 rounded-xl bg-[#FFFFFF] text-right text-[14.5px] font-bold text-brand-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary disabled:bg-surface-canvas disabled:text-ink-subtle"
                />
                {!item.isTbd && (
                  <span className="absolute right-3 text-[12px] font-bold text-ink-secondary pointer-events-none">
                    원
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 간편 단가 자동계산 보조줄 (모바일 2행: 단가 풀폭 + 수량|횟수 2열) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-t2 pt-1">
            <input
              type="text"
              inputMode="numeric"
              value={editCalcUnit}
              onChange={(e) => {
                const n = parseDigits(e.target.value);
                const nextU = n > 0 ? formatNumber(n) : '';
                setEditCalcUnit(nextU);
                applyEditItemCalculator(
                  item.id,
                  nextU,
                  editCalcQty,
                  editCalcQtyUnit,
                  editCalcFreq,
                  editCalcFreqUnit
                );
              }}
              placeholder="단가 (원)"
              className="col-span-2 sm:col-span-1 w-full min-w-0 h-9 px-2.5 rounded-lg bg-[#FFFFFF] text-right text-[12.5px] text-ink-secondary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
            />
            <div className="flex gap-t1 min-w-0">
              <input
                type="text"
                inputMode="numeric"
                value={editCalcQty}
                onChange={(e) => {
                  const n = parseDigits(e.target.value);
                  const nextQ = n > 0 ? String(n) : '';
                  setEditCalcQty(nextQ);
                  applyEditItemCalculator(
                    item.id,
                    editCalcUnit,
                    nextQ,
                    editCalcQtyUnit,
                    editCalcFreq,
                    editCalcFreqUnit
                  );
                }}
                placeholder="수량"
                className="min-w-0 flex-1 h-9 px-2 rounded-lg bg-[#FFFFFF] text-right text-[12.5px] text-ink-secondary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <select
                value={editCalcQtyUnit}
                onChange={(e) => {
                  setEditCalcQtyUnit(e.target.value);
                  applyEditItemCalculator(
                    item.id,
                    editCalcUnit,
                    editCalcQty,
                    e.target.value,
                    editCalcFreq,
                    editCalcFreqUnit
                  );
                }}
                aria-label="수량 단위"
                className="h-9 px-1.5 rounded-lg bg-[#FFFFFF] text-[12px] text-ink-secondary shrink-0 focus:outline-none"
              >
                {BUDGET_QTY_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                {!BUDGET_QTY_UNITS.includes(
                  editCalcQtyUnit as (typeof BUDGET_QTY_UNITS)[number]
                ) && <option value={editCalcQtyUnit}>{editCalcQtyUnit}</option>}
              </select>
            </div>
            <div className="flex gap-t1 min-w-0">
              <input
                type="text"
                inputMode="numeric"
                value={editCalcFreq}
                onChange={(e) => {
                  const n = parseDigits(e.target.value);
                  const nextF = n > 0 ? String(n) : '';
                  setEditCalcFreq(nextF);
                  applyEditItemCalculator(
                    item.id,
                    editCalcUnit,
                    editCalcQty,
                    editCalcQtyUnit,
                    nextF,
                    editCalcFreqUnit
                  );
                }}
                placeholder="횟수"
                className="min-w-0 flex-1 h-9 px-2 rounded-lg bg-[#FFFFFF] text-right text-[12.5px] text-ink-secondary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <select
                value={editCalcFreqUnit}
                onChange={(e) => {
                  setEditCalcFreqUnit(e.target.value);
                  applyEditItemCalculator(
                    item.id,
                    editCalcUnit,
                    editCalcQty,
                    editCalcQtyUnit,
                    editCalcFreq,
                    e.target.value
                  );
                }}
                aria-label="횟수 단위"
                className="h-9 px-1.5 rounded-lg bg-[#FFFFFF] text-[12px] text-ink-secondary shrink-0 focus:outline-none"
              >
                {BUDGET_FREQ_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                {!BUDGET_FREQ_UNITS.includes(
                  editCalcFreqUnit as (typeof BUDGET_FREQ_UNITS)[number]
                ) && <option value={editCalcFreqUnit}>{editCalcFreqUnit}</option>}
              </select>
            </div>
          </div>

          {/* 산출식 & 비고 */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-t3">
            <div className="sm:col-span-8">
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                산출식
              </label>
              <input
                type="text"
                value={item.formula}
                onChange={(e) =>
                  handleItemFormulaChange(item.id, e.target.value)
                }
                placeholder="단가 × 수량 × 횟수"
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[12.5px] text-ink-secondary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-ink-subtle mb-t2">
                비고 (선택)
              </label>
              <input
                type="text"
                value={item.note}
                onChange={(e) =>
                  handleItemChange(item.id, 'note', e.target.value)
                }
                placeholder="비고"
                className="w-full h-9 px-3 rounded-xl bg-[#FFFFFF] text-[12.5px] text-ink-secondary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
          </div>
        </div>
      );
    };

    return (
      <section className="space-y-t3">
        {/* L2 섹션 헤더 (앱 전역 표준 SectionHeader · 18px ExtraBold) */}
        <div className="px-4 pt-1 md:px-0">
          <SectionHeader
            title={isIncome ? '수입 예산' : '지출 예산'}
            tone="action"
            badge={
              <span
                className={`rounded-md px-2 py-0.5 text-[11.5px] font-bold leading-none tabular-nums ${
                  isIncome
                    ? 'bg-brand-soft text-brand-primary'
                    : 'bg-surface-canvas text-ink-secondary'
                }`}
              >
                {groups.length}개 분류 · {sectionItemCount}건
              </span>
            }
            meta={
              <span
                className={`text-[15.5px] font-extrabold tabular-nums whitespace-nowrap ${
                  isIncome ? 'text-brand-primary' : 'text-ink-primary'
                }`}
              >
                {formatWon(sectionTotal)}
              </span>
            }
            action={
              <>
                {!isIncome && expenseGroups.length + incomeGroups.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleExpandAll}
                    className="h-8 px-2.5 rounded-xl border border-line bg-white text-ink-secondary text-[12px] font-semibold whitespace-nowrap hover:bg-surface-canvas active:scale-[0.97] transition"
                  >
                    {allExpanded ? '모두 접기' : '모두 펼치기'}
                  </button>
                )}
                {!isLocked && (
                  <button
                    type="button"
                    onClick={() => openInlineAdd(entryType, null, null)}
                    className="h-8 px-3 rounded-xl border border-line bg-white text-ink-primary text-[12px] font-bold inline-flex items-center gap-t1 whitespace-nowrap hover:bg-surface-canvas active:scale-[0.97] transition"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0 text-ink-secondary" />
                    <span>{isIncome ? '새 수입 분류' : '새 분류'}</span>
                  </button>
                )}
              </>
            }
          />
        </div>

        {/* 새 1차 분류 생성 폼 */}
        {isAddingNewGroup && (
          <ContentZone variant="action" padding="compact">
            {renderInlineAddForm(entryType, null, null, [])}
          </ContentZone>
        )}

        {/* 그룹 카드 목록 */}
        {groups.length === 0 ? (
          !isAddingNewGroup && (
            <div className="px-4 md:px-0">
              <EmptyStateCard
                compact
                icon={<FileText className="h-4 w-4" />}
                title={
                  isIncome
                    ? '등록된 수입 예산 항목이 없습니다'
                    : '등록된 지출 예산 항목이 없습니다'
                }
                action={
                  !isLocked && !isIncome && doc.items.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-center gap-t2">
                      {activeTemplate === 'annual_budget' && (
                        <button
                          type="button"
                          onClick={() => handleApplyChurchPreset(true)}
                          className="inline-flex h-9 items-center gap-t1 rounded-xl border border-brand-primary/30 bg-brand-soft px-3.5 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-border active:scale-[0.97]"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>우리 교회 기본 양식 불러오기</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setImportModalOpen(true)}
                        className="inline-flex h-9 items-center gap-t1 rounded-xl border border-line bg-white px-3.5 text-[12.5px] font-bold text-ink-primary transition hover:bg-surface-canvas active:scale-[0.97]"
                      >
                        <FileUp className="h-3.5 w-3.5 text-brand-primary" />
                        <span>문서 불러오기</span>
                      </button>
                    </div>
                  ) : undefined
                }
              />
            </div>
          )
        ) : (
          <div className="space-y-t3">
            {groups.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.key]);
              const isRenaming = renamingGroupKey === group.key;
              const isAddingAtGroupLevel =
                addingTarget?.entryType === entryType &&
                addingTarget.category === group.category &&
                !addingTarget.subCategory;
              const existingSubsInGroup = group.subGroups.map(
                (sg) => sg.subCategory
              );
              const groupAllTbd =
                group.items.length > 0 &&
                group.items.every((it) => Boolean(it.isTbd));

              return (
                <ContentZone
                  key={group.key}
                  as="div"
                  variant="action"
                  padding="none"
                  className="overflow-hidden"
                >
                  {/* 1차 분류 헤더 (모바일 2행으로 분류명 말줄임 방지, sm 이상 1행 유지) */}
                  <div className="px-3.5 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-t2 bg-[#FFFFFF]">
                    <div className="flex items-center gap-t2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(group.key)}
                        aria-label={isCollapsed ? '펼치기' : '접기'}
                        className="w-8 h-8 rounded-xl bg-surface-canvas text-ink-secondary flex items-center justify-center shrink-0 hover:bg-line active:scale-[0.97]"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>

                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: group.color }}
                      />

                      {isRenaming ? (
                        <div className="flex items-center gap-t2 flex-1 min-w-0">
                          <input
                            type="text"
                            value={renameGroupValue}
                            onChange={(e) =>
                              setRenameGroupValue(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                handleRenameGroup(
                                  entryType,
                                  group.category,
                                  renameGroupValue
                                );
                              } else if (e.key === 'Escape') {
                                setRenamingGroupKey(null);
                              }
                            }}
                            autoFocus
                            className="h-8 px-2.5 rounded-lg bg-surface-subtle text-[14px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary min-w-0 flex-1 max-w-[200px]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleRenameGroup(
                                entryType,
                                group.category,
                                renameGroupValue
                              )
                            }
                            className="w-8 h-8 rounded-lg bg-brand-primary text-[#FFFFFF] flex items-center justify-center shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingGroupKey(null)}
                            className="w-8 h-8 rounded-lg bg-surface-canvas text-ink-secondary flex items-center justify-center shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-t2 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => toggleGroupCollapsed(group.key)}
                            className="text-[15px] sm:text-[15.5px] font-bold text-ink-primary break-words [word-break:keep-all] sm:truncate text-left"
                          >
                            {group.category}
                          </button>
                          <span className="px-2 py-0.5 rounded-full bg-surface-canvas text-ink-secondary text-[11px] font-semibold tabular-nums shrink-0 whitespace-nowrap">
                            {group.items.length}건
                          </span>
                          {!isLocked && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingSubGroupKey(null);
                                setRenamingGroupKey(group.key);
                                setRenameGroupValue(group.category);
                              }}
                              aria-label="1차 분류 이름 변경"
                              title="1차 분류 이름 변경"
                              className="w-8 h-8 rounded-lg text-ink-subtle hover:text-ink-primary hover:bg-surface-canvas flex items-center justify-center shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 우측(모바일 2행): 그룹 소계 · 비중(%) · [+ 항목] */}
                    <div className="flex items-center justify-between sm:justify-end gap-t2 pl-10 sm:pl-0 shrink-0 tabular-nums">
                      <div className="flex items-baseline gap-t2 sm:block sm:text-right">
                        <div
                          className={`text-[15px] sm:text-[15.5px] font-bold whitespace-nowrap ${
                            groupAllTbd
                              ? 'text-ink-muted'
                              : isIncome
                                ? 'text-brand-primary'
                                : 'text-ink-primary'
                          }`}
                        >
                          {groupAllTbd ? '추후책정' : formatWon(group.subtotal)}
                        </div>
                        <div className="text-[11px] font-semibold text-ink-muted whitespace-nowrap">
                          {groupAllTbd ? '-' : `비중 ${group.sharePercent}%`}
                        </div>
                      </div>

                      {!isLocked && (
                        <button
                          type="button"
                          onClick={() =>
                            openInlineAdd(entryType, group.category, null)
                          }
                          className="h-8 px-2.5 rounded-xl bg-brand-soft text-brand-primary text-[12px] font-bold flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition-all"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>항목</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 그룹 비중 얇은 바 */}
                  <div className="px-3.5 sm:px-5">
                    <div className="h-1 rounded-full bg-surface-canvas overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(2, group.sharePercent))}%`,
                          backgroundColor: group.color,
                        }}
                      />
                    </div>
                  </div>

                  {/* 2차 소그룹 & 3차 세부 항목 유연 공존 트리 */}
                  {!isCollapsed && (
                    <div className="px-3 sm:px-5 pt-2.5 pb-3.5 sm:pb-4">
                      <div className="border-l-2 border-line ml-1.5 pl-2.5 sm:ml-3 sm:pl-3.5 space-y-t2">
                        {group.subGroups.map((subGroup) => {
                          const isAddingInThisSub =
                            addingTarget?.entryType === entryType &&
                            addingTarget.category === group.category &&
                            addingTarget.subCategory === subGroup.subCategory;
                          const isEditingSoleItem =
                            subGroup.items.length === 1 &&
                            editingItemId === subGroup.items[0]?.id;
                          const useSubGroupWrapper =
                            !isEditingSoleItem &&
                            (subGroup.hasThirdTier || isAddingInThisSub);

                          // Case A: 2차 소그룹 래퍼 (3차 분류가 있거나 2건 이상 묶인 경우)
                          if (useSubGroupWrapper) {
                            const isSubCollapsed = Boolean(
                              collapsedSubGroups[subGroup.key]
                            );
                            const isRenamingSub =
                              renamingSubGroupKey === subGroup.key;

                            return (
                              <div
                                key={subGroup.key}
                                className="rounded-2xl bg-surface-subtle p-t3 space-y-t2"
                              >
                                {/* 2차 소그룹 헤더 */}
                                <div className="flex flex-wrap items-center justify-between gap-t2">
                                  <div className="flex items-center gap-t2 min-w-0 flex-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleSubGroupCollapsed(subGroup.key)
                                      }
                                      aria-label={
                                        isSubCollapsed ? '펼치기' : '접기'
                                      }
                                      className="w-8 h-8 rounded-lg bg-[#FFFFFF] text-ink-secondary flex items-center justify-center shrink-0 hover:bg-line"
                                    >
                                      {isSubCollapsed ? (
                                        <ChevronRight className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      )}
                                    </button>

                                    {isRenamingSub ? (
                                      <div className="flex items-center gap-t1 flex-1 min-w-0">
                                        <input
                                          type="text"
                                          value={renameSubGroupValue}
                                          onChange={(e) =>
                                            setRenameSubGroupValue(
                                              e.target.value
                                            )
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              handleRenameSubGroup(
                                                entryType,
                                                group.category,
                                                subGroup.subCategory,
                                                renameSubGroupValue
                                              );
                                            } else if (e.key === 'Escape') {
                                              setRenamingSubGroupKey(null);
                                            }
                                          }}
                                          autoFocus
                                          className="h-8 px-2 rounded-lg bg-[#FFFFFF] text-[13px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary min-w-0 flex-1 max-w-[160px]"
                                        />
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleRenameSubGroup(
                                              entryType,
                                              group.category,
                                              subGroup.subCategory,
                                              renameSubGroupValue
                                            )
                                          }
                                          className="w-8 h-8 rounded-lg bg-brand-primary text-[#FFFFFF] flex items-center justify-center shrink-0"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setRenamingSubGroupKey(null)
                                          }
                                          className="w-8 h-8 rounded-lg bg-[#FFFFFF] text-ink-secondary flex items-center justify-center shrink-0"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-t1 min-w-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            toggleSubGroupCollapsed(
                                              subGroup.key
                                            )
                                          }
                                          className="text-[13.5px] font-bold text-ink-primary truncate text-left"
                                        >
                                          {subGroup.subCategory}
                                        </button>
                                        <span className="px-1.5 py-0.5 rounded-full bg-[#FFFFFF] text-ink-secondary text-[11px] font-semibold tabular-nums shrink-0">
                                          {subGroup.items.length}건
                                        </span>
                                        {!isLocked && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setRenamingGroupKey(null);
                                              setRenamingSubGroupKey(
                                                subGroup.key
                                              );
                                              setRenameSubGroupValue(
                                                subGroup.subCategory
                                              );
                                            }}
                                            aria-label="2차 분류 이름 변경"
                                            title="2차 분류 이름 변경"
                                            className="w-8 h-8 rounded-lg text-ink-subtle hover:text-ink-primary hover:bg-[#FFFFFF] flex items-center justify-center shrink-0"
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-t2 shrink-0 tabular-nums">
                                    <span
                                      className={`text-[13.5px] font-bold whitespace-nowrap ${
                                        subGroup.items.every((it) => Boolean(it.isTbd))
                                          ? 'text-ink-muted'
                                          : isIncome
                                            ? 'text-brand-primary'
                                            : 'text-ink-primary'
                                      }`}
                                    >
                                      {subGroup.items.every((it) => Boolean(it.isTbd))
                                        ? '추후책정'
                                        : formatWon(subGroup.subtotal)}
                                    </span>
                                    {!isLocked && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openInlineAdd(
                                            entryType,
                                            group.category,
                                            subGroup.subCategory
                                          )
                                        }
                                        className="h-8 px-2.5 rounded-lg bg-brand-soft text-brand-primary text-[11.5px] font-bold flex items-center gap-0.5 whitespace-nowrap active:scale-[0.97]"
                                      >
                                        <Plus className="w-3 h-3" />
                                        <span>3차</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* 3차 세부 항목 리스트 */}
                                {!isSubCollapsed && (
                                  <div className="border-l-2 border-line ml-1 pl-2 sm:ml-2.5 sm:pl-3 space-y-t2">
                                    {subGroup.items.map((item) => {
                                      if (editingItemId === item.id) {
                                        return renderInlineEditCard(
                                          item,
                                          existingSubsInGroup
                                        );
                                      }

                                      const primaryTitle =
                                        item.detailCategory?.trim() ||
                                        item.itemName?.trim() ||
                                        subGroup.subCategory;
                                      const descText =
                                        item.detailCategory?.trim()
                                          ? item.itemName?.trim()
                                          : '';

                                      return (
                                        <div
                                          key={item.id}
                                          role={isLocked ? undefined : 'button'}
                                          tabIndex={isLocked ? undefined : 0}
                                          onClick={
                                            isLocked
                                              ? undefined
                                              : () => handleOpenEditItem(item)
                                          }
                                          onKeyDown={
                                            isLocked
                                              ? undefined
                                              : (e) => {
                                                  if (
                                                    e.key === 'Enter' ||
                                                    e.key === ' '
                                                  ) {
                                                    e.preventDefault();
                                                    handleOpenEditItem(item);
                                                  }
                                                }
                                          }
                                          className={`group px-2.5 sm:px-3 py-2.5 rounded-xl bg-[#FFFFFF] flex items-start justify-between gap-t2 ${
                                            isLocked
                                              ? ''
                                              : 'hover:bg-surface-canvas cursor-pointer transition-all duration-150 active:scale-[0.99]'
                                          }`}
                                        >
                                          <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-baseline gap-x-t2 gap-y-0.5">
                                              <span className="text-[13.5px] font-bold text-ink-primary break-words [word-break:keep-all]">
                                                {primaryTitle}
                                              </span>
                                              {descText && (
                                                <span className="text-[12px] text-ink-secondary break-words [word-break:keep-all]">
                                                  {descText}
                                                </span>
                                              )}
                                            </div>
                                            {(item.formula ||
                                              (item.note &&
                                                !(
                                                  item.isTbd &&
                                                  item.note === '추후책정'
                                                ))) && (
                                              <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums break-words [word-break:keep-all]">
                                                {item.formula}
                                                {item.formula &&
                                                item.note &&
                                                !(
                                                  item.isTbd &&
                                                  item.note === '추후책정'
                                                )
                                                  ? ' · '
                                                  : ''}
                                                {item.isTbd &&
                                                item.note === '추후책정'
                                                  ? ''
                                                  : item.note}
                                              </div>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-t2 shrink-0 pt-0.5">
                                            <span
                                              className={`text-[13.5px] sm:text-[14px] font-bold tabular-nums whitespace-nowrap ${
                                                item.isTbd
                                                  ? 'text-ink-muted'
                                                  : isIncome
                                                    ? 'text-brand-primary'
                                                    : 'text-ink-primary'
                                              }`}
                                            >
                                              {item.isTbd
                                                ? '추후책정'
                                                : formatWon(item.amount)}
                                            </span>
                                            {!isLocked && (
                                              <Pencil className="hidden sm:block w-3.5 h-3.5 text-ink-subtle opacity-60 group-hover:opacity-100 group-hover:text-brand-primary transition-opacity" />
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}

                                    {/* 2차 소그룹 내부 [+ 3차] 추가 폼 */}
                                    {isAddingInThisSub && (
                                      <div className="pt-1">
                                        {renderInlineAddForm(
                                          entryType,
                                          group.category,
                                          subGroup.subCategory,
                                          existingSubsInGroup
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          }

                          // Case B: 단순 2차 1줄 항목 (모바일 2단 분리로 제목·금액 폭 확보)
                          const item = subGroup.items[0];
                          if (!item) return null;
                          if (editingItemId === item.id) {
                            return renderInlineEditCard(
                              item,
                              existingSubsInGroup
                            );
                          }

                          const displaySub = getEffectiveSubCategory(item);
                          const displayDesc = item.subCategory?.trim()
                            ? item.itemName?.trim()
                            : '';

                          return (
                            <div
                              key={item.id}
                              role={isLocked ? undefined : 'button'}
                              tabIndex={isLocked ? undefined : 0}
                              onClick={
                                isLocked
                                  ? undefined
                                  : () => handleOpenEditItem(item)
                              }
                              onKeyDown={
                                isLocked
                                  ? undefined
                                  : (e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        handleOpenEditItem(item);
                                      }
                                    }
                              }
                              className={`group px-3 sm:px-3.5 py-2.5 rounded-2xl bg-surface-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-t2 sm:gap-t3 ${
                                isLocked
                                  ? ''
                                  : 'hover:bg-surface-canvas cursor-pointer transition-all duration-150 active:scale-[0.99]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-t2 sm:block min-w-0 sm:flex-1">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-baseline gap-x-t2 gap-y-0.5">
                                    <span className="text-[14px] font-bold text-ink-primary break-words [word-break:keep-all]">
                                      {displaySub}
                                    </span>
                                    {displayDesc && (
                                      <span className="text-[12.5px] text-ink-secondary break-words [word-break:keep-all]">
                                        {displayDesc}
                                      </span>
                                    )}
                                  </div>

                                  {(item.formula ||
                                    (item.note &&
                                      !(
                                        item.isTbd && item.note === '추후책정'
                                      ))) && (
                                    <div className="hidden sm:block mt-0.5 text-[11.5px] text-ink-muted tabular-nums break-words [word-break:keep-all]">
                                      {item.formula}
                                      {item.formula &&
                                      item.note &&
                                      !(item.isTbd && item.note === '추후책정')
                                        ? ' · '
                                        : ''}
                                      {item.isTbd && item.note === '추후책정'
                                        ? ''
                                        : item.note}
                                    </div>
                                  )}
                                </div>

                                <span
                                  className={`sm:hidden text-[14px] font-bold tabular-nums whitespace-nowrap shrink-0 pt-0.5 ${
                                    item.isTbd
                                      ? 'text-ink-muted'
                                      : isIncome
                                        ? 'text-brand-primary'
                                        : 'text-ink-primary'
                                  }`}
                                >
                                  {item.isTbd
                                    ? '추후책정'
                                    : formatWon(item.amount)}
                                </span>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-t2 shrink-0">
                                {(item.formula ||
                                  (item.note &&
                                    !(
                                      item.isTbd && item.note === '추후책정'
                                    ))) ? (
                                  <div className="sm:hidden text-[11px] text-ink-muted tabular-nums break-words [word-break:keep-all] min-w-0 flex-1">
                                    {item.formula}
                                    {item.formula &&
                                    item.note &&
                                    !(item.isTbd && item.note === '추후책정')
                                      ? ' · '
                                      : ''}
                                    {item.isTbd && item.note === '추후책정'
                                      ? ''
                                      : item.note}
                                  </div>
                                ) : (
                                  <span className="sm:hidden" />
                                )}

                                {!isLocked && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openInlineAdd(
                                        entryType,
                                        group.category,
                                        subGroup.subCategory
                                      );
                                    }}
                                    className="h-8 px-2.5 rounded-lg bg-[#FFFFFF] text-ink-secondary hover:bg-brand-soft hover:text-brand-primary text-[11.5px] font-bold flex items-center gap-0.5 whitespace-nowrap shrink-0 active:scale-[0.97]"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>3차</span>
                                  </button>
                                )}
                                <span
                                  className={`hidden sm:inline text-[14.5px] font-bold tabular-nums whitespace-nowrap ${
                                    item.isTbd
                                      ? 'text-ink-muted'
                                      : isIncome
                                        ? 'text-brand-primary'
                                        : 'text-ink-primary'
                                  }`}
                                >
                                  {item.isTbd
                                    ? '추후책정'
                                    : formatWon(item.amount)}
                                </span>
                                {!isLocked && (
                                  <Pencil className="hidden sm:block w-3.5 h-3.5 text-ink-subtle opacity-60 group-hover:opacity-100 group-hover:text-brand-primary transition-opacity" />
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {/* 1차 그룹 내부 [+ 항목] 추가 폼 */}
                        {isAddingAtGroupLevel && (
                          <div className="pt-1.5">
                            {renderInlineAddForm(
                              entryType,
                              group.category,
                              null,
                              existingSubsInGroup
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </ContentZone>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  const headerOverflowItems: ActionOverflowMenuItem[] = isLocked
    ? [
        ...(activeTemplate === 'retreat_claim'
          ? [
              {
                id: 'duplicate-claim',
                label: '현재 청구서 복제',
                icon: <Copy className="h-3.5 w-3.5" />,
                onClick: handleDuplicateActiveClaim,
              },
            ]
          : []),
      ]
    : [
        ...(activeTemplate === 'annual_budget'
          ? [
              {
                id: 'apply-church-preset',
                label: '우리 교회 기본 양식 불러오기',
                icon: <FileText className="h-3.5 w-3.5" />,
                onClick: () => handleApplyChurchPreset(false),
              },
            ]
          : []),
        {
          id: 'import',
          label: '문서 불러오기',
          icon: <FileUp className="h-3.5 w-3.5" />,
          onClick: () => setImportModalOpen(true),
        },
        {
          id: 'doc-meta',
          label:
            activeTemplate === 'annual_budget'
              ? '결재·지원금·계좌 설정'
              : '문서·계좌 설정',
          icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
          onClick: () => setIsDocMetaExpanded(true),
        },
        ...(canManageFinance
          ? [
              {
                id: 'lock-budget',
                label: '결재 확정 · 수정 잠금',
                icon: <Lock className="h-3.5 w-3.5" />,
                dividerBefore: true,
                onClick: () => handleRequestLockMode('lock'),
              },
            ]
          : []),
        ...(activeTemplate === 'retreat_claim'
          ? [
              {
                id: 'duplicate-claim',
                label: '현재 청구서 복제',
                icon: <Copy className="h-3.5 w-3.5" />,
                dividerBefore: true,
                onClick: handleDuplicateActiveClaim,
              },
              ...(claims.length > 1
                ? [
                    {
                      id: 'delete-claim',
                      label: '현재 청구서 삭제',
                      icon: <Trash2 className="h-3.5 w-3.5" />,
                      tone: 'danger' as const,
                      onClick: handleDeleteActiveClaim,
                    },
                  ]
                : []),
              {
                id: 'reset-template',
                label: '샘플 복원',
                icon: <RotateCcw className="h-3.5 w-3.5" />,
                dividerBefore: true,
                onClick: handleResetTemplate,
              },
            ]
          : []),
        {
          id: 'clear-all',
          label: '항목 비우기',
          icon: <Eraser className="h-3.5 w-3.5" />,
          dividerBefore: activeTemplate === 'annual_budget',
          tone: 'danger',
          onClick: handleClearAllItems,
        },
      ];

  return (
    <div className="space-y-t5 pb-24 sm:pb-12 print:space-y-0 print:pb-0 print-container">
      {/* =====================================================================
          Level 1: 탈박스 상단 헤더 (.no-print)
         ===================================================================== */}
      <PageHeaderChrome
        className="no-print"
        title="예산안·청구서"
        badge={
          <span className="shrink-0 whitespace-nowrap rounded-md bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-ink-muted ring-1 ring-line tabular-nums">
            {fiscalYear}년
          </span>
        }
        action={
          <div className="flex items-center gap-t2">
            <button
              type="button"
              onClick={() => window.print()}
              className="h-9 px-3.5 rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[12.5px] font-bold flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>인쇄 / PDF</span>
            </button>
            {headerOverflowItems.length > 0 && (
              <ActionOverflowMenu
                label="예산안 추가 작업"
                items={headerOverflowItems}
              />
            )}
          </div>
        }
      />

      {/* =====================================================================
          Level 2 · 2.5 · 3: 문서 전환 / 특별예산 청구서 칩 / 보기 모드 전환
         ===================================================================== */}
      <div className="no-print space-y-t3">
        {/* Level 2: 1차 문서 전환 */}
        <div className="px-4 md:px-0">
          <ResponsiveTabStrip
            variant="underline"
            value={activeTemplate}
            onChange={setActiveTemplate}
            ariaLabel="예산 문서 종류"
            className="!bg-transparent border-line-strong"
            items={[
              {
                id: 'annual_budget',
                label: '연간 예산안',
                icon: budgets.annual_budget.approvalLock?.locked ? (
                  <Lock className="h-3.5 w-3.5 text-[#B45309]" />
                ) : undefined,
              },
              {
                id: 'retreat_claim',
                label: '특별예산·청구서',
                count: claims.length,
              },
            ]}
          />
        </div>

        {/* Level 2.5: 특별예산 청구서 선택 행 */}
        {activeTemplate === 'retreat_claim' && (
          <div className="px-4 md:px-0">
            <div className="flex items-center gap-t2 overflow-x-auto no-scrollbar py-0.5">
              {claims.map((claimDoc, idx) => {
                const isSelected = claimDoc.id === activeClaimDoc.id;
                const claimNet = Math.max(
                  0,
                  claimDoc.items
                    .filter((i) => i.entryType !== 'income')
                    .reduce((s, i) => s + (Number(i.amount) || 0), 0) -
                    (Number(claimDoc.selfBurdenAmount) || 0)
                );
                const shortLabel =
                  claimDoc.eventName?.trim() ||
                  claimDoc.title?.trim() ||
                  `특별예산 청구서 #${idx + 1}`;
                return (
                  <button
                    key={claimDoc.id || `claim-${idx}`}
                    type="button"
                    onClick={() =>
                      setActiveClaimId(claimDoc.id || `claim-${idx + 1}`)
                    }
                    className={`h-9 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-t1 shrink-0 max-w-[240px] transition active:scale-[0.97] ${
                      isSelected
                        ? 'bg-ink-primary text-white'
                        : 'bg-white text-ink-secondary ring-1 ring-inset ring-line-strong hover:bg-surface-subtle'
                    }`}
                  >
                    {claimDoc.approvalLock?.locked ? (
                      <Lock
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#FCD34D]' : 'text-[#B45309]'
                        }`}
                        aria-label="결재 확정 잠금"
                      />
                    ) : (
                      <FileText className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    )}
                    <span className="truncate">{shortLabel}</span>
                    {claimNet > 0 && (
                      <span
                        className={`text-[11px] font-bold tabular-nums shrink-0 ${
                          isSelected ? 'text-[#93C5FD]' : 'text-brand-primary'
                        }`}
                      >
                        {formatWon(claimNet)}
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleAddNewClaim}
                className="h-9 shrink-0 inline-flex items-center gap-t1 whitespace-nowrap rounded-full border border-dashed border-line-strong bg-white px-3 py-1.5 text-[12px] font-semibold text-ink-secondary transition hover:border-brand-primary hover:text-brand-primary active:scale-[0.97]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>새 청구서</span>
              </button>
            </div>
          </div>
        )}

        {/* Level 3: 2차 뷰 전환 (편집 | A4 미리보기) */}
        <div className="@container flex items-center justify-between gap-t2 px-4 md:px-0">
          <ResponsiveTabStrip
            variant="segment"
            fitContent
            value={screenMode}
            onChange={setScreenMode}
            ariaLabel="예산 보기 모드"
            items={[
              {
                id: 'card_editor',
                label: '계층 편집',
                shortLabel: '편집',
                icon: <Smartphone className="h-3.5 w-3.5" />,
              },
              {
                id: 'a4_preview',
                label: 'A4 미리보기',
                shortLabel: 'A4 보기',
                icon: <Eye className="h-3.5 w-3.5" />,
              },
            ]}
          />

          {screenMode === 'a4_preview' && (
            <button
              type="button"
              onClick={() =>
                setA4ZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
              }
              className="h-9 px-3 rounded-xl border border-line bg-white text-ink-secondary text-[12px] font-semibold flex items-center justify-center gap-t1 shrink-0 whitespace-nowrap hover:bg-surface-canvas active:scale-[0.97] transition"
            >
              {a4ZoomMode === 'fit' ? (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-brand-primary shrink-0" />
                  <span>100% 보기</span>
                </>
              ) : (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-brand-primary shrink-0" />
                  <span>화면 맞춤</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* 결재 확정 잠금 상태 바 (.no-print) */}
      {isLocked && (
        <div className="no-print px-4 md:px-0">
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl border border-[#F3D19C] bg-[#FFFBEB] px-3.5 py-2.5 text-[#92400E]"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-t2 gap-y-0.5">
              <Lock
                className="h-4 w-4 shrink-0 text-[#B45309]"
                aria-hidden="true"
              />
              <span className="text-[13px] font-bold text-[#78350F]">
                결재 확정 · 수정 잠금됨
              </span>
              {(lockedAtDateLabel || doc.approvalLock?.lockedBy) && (
                <span className="text-[12px] font-semibold text-[#92400E]/85 tabular-nums">
                  {[lockedAtDateLabel, doc.approvalLock?.lockedBy]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
            {canManageFinance && (
              <button
                type="button"
                onClick={() => handleRequestLockMode('unlock')}
                className="inline-flex h-8 shrink-0 items-center gap-t1 rounded-xl border border-[#E9C488] bg-white px-3 text-[12px] font-bold text-[#92400E] transition hover:bg-[#FEF3C7] active:scale-[0.97]"
              >
                <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>잠금 해제</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 토스트 알림 */}
      {feedback && (
        <div className="no-print px-4 md:px-0">
          <div className="px-4 py-3 rounded-2xl bg-brand-soft text-brand-primary text-[13px] font-bold">
            {feedback}
          </div>
        </div>
      )}

      {/* 세부 기간 계획 · 교회 지원 요청 불일치 소프트 경고 */}
      {activeTemplate === 'annual_budget' && budgetAudit.totalIssueCount > 0 && (
        <div className="no-print px-4 md:px-0">
          <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-[#FFF8EB] px-4 py-2.5 text-[12.5px] font-semibold text-[#92400E] ring-1 ring-inset ring-[#FDE68A]">
            <span className="min-w-0 break-words [word-break:keep-all]">
              불일치 {budgetAudit.totalIssueCount}건:{' '}
              {[
                ...budgetAudit.periodIssues.map((it) => it.label),
                ...budgetAudit.supportIssues.map((it) => it.label),
              ]
                .slice(0, 2)
                .join(', ')}
              {budgetAudit.totalIssueCount > 2
                ? ` 외 ${budgetAudit.totalIssueCount - 2}건`
                : ''}
            </span>
            {!isLocked && (
              <div className="flex flex-wrap items-center gap-t2 shrink-0">
                {budgetAudit.periodIssues.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleBulkReconcilePeriods}
                      className="h-8 px-3 rounded-xl bg-white ring-1 ring-inset ring-[#E9C488] hover:bg-[#FEF3C7] text-[#92400E] text-[12px] font-bold whitespace-nowrap transition active:scale-[0.97]"
                    >
                      일괄 정리
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsPeriodSheetOpen(true)}
                      className="h-8 px-3 rounded-xl bg-white ring-1 ring-inset ring-line hover:bg-surface-canvas text-ink-secondary text-[12px] font-bold whitespace-nowrap transition active:scale-[0.97]"
                    >
                      기간 설정
                    </button>
                  </>
                )}
                {budgetAudit.supportIssues.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsDocMetaExpanded(true)}
                    className="h-8 px-3 rounded-xl bg-white ring-1 ring-inset ring-line hover:bg-surface-canvas text-brand-primary text-[12px] font-bold whitespace-nowrap transition active:scale-[0.97]"
                  >
                    지원금 확인
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          모드 A: 계층형 예산 계획 대시보드 & 트리 에디터
         ===================================================================== */}
      {screenMode === 'card_editor' && (
        <div className="no-print space-y-t5">
          {/* 1. 예산 총액 요약 + 사역별 비중 막대 */}
          <ContentZone variant="metric" className="space-y-t4">
            <div className="flex items-start justify-between gap-t3">
              <div className="min-w-0">
                <span className="type-meta font-semibold text-brand-primary">
                  {activeTemplate === 'retreat_claim'
                    ? '교회 실청구액'
                    : '교회 지원 요청액'}
                </span>
                <div className="type-kpi-value text-ink-primary mt-t1">
                  {formatWon(
                    activeTemplate === 'annual_budget'
                      ? annualSupportSummary.totalSupportRequest
                      : netChurchClaimAmount
                  )}
                </div>
                <div className="type-meta mt-0.5">
                  {numberToKoreanCurrency(
                    activeTemplate === 'annual_budget'
                      ? annualSupportSummary.totalSupportRequest
                      : netChurchClaimAmount
                  )}
                </div>
              </div>

              <span className="px-2.5 py-1 rounded-full bg-surface-subtle ring-1 ring-inset ring-line text-ink-secondary text-[12px] font-bold tabular-nums shrink-0 whitespace-nowrap">
                {expenseGroups.length + incomeGroups.length}개 분류 ·{' '}
                {doc.items.length}건
              </span>
            </div>

            {activeTemplate === 'annual_budget' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-t3 tabular-nums">
                <div className="rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                  <div className="type-meta font-semibold">총예산</div>
                  <div className="text-[15.5px] font-bold text-ink-primary mt-0.5">
                    {formatWon(annualSupportSummary.totalExpense)}
                  </div>
                </div>

                <div className="rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                  <div className="type-meta font-semibold">수입 예산</div>
                  <div className="text-[15.5px] font-bold text-brand-primary mt-0.5">
                    +{formatWon(annualSupportSummary.totalIncome)}
                  </div>
                </div>

                <div className="col-span-2 sm:col-span-1 rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                  <div className="type-meta font-semibold">
                    수련회 · 월별 지원
                  </div>
                  <div className="text-[13px] font-bold text-ink-secondary mt-t1 truncate">
                    {formatNumber(annualSupportSummary.retreatSupport)} ·{' '}
                    {formatNumber(annualSupportSummary.monthlySupport)}
                  </div>
                </div>
              </div>
            ) : (
              /* 지출 / 자체부담(설정 시트 연결) / 별도 수입 요약 캡슐 */
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-t3 tabular-nums">
                <div className="rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                  <div className="type-meta font-semibold">지출 총액</div>
                  <div className="text-[15.5px] font-bold text-ink-primary mt-0.5">
                    {formatWon(totalExpense)}
                  </div>
                </div>

                <div className="sm:order-3 rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                  <div className="type-meta font-semibold">별도 수입</div>
                  <div className="text-[15.5px] font-bold text-brand-primary mt-0.5">
                    +{formatWon(totalIncome)}
                  </div>
                </div>

                {isLocked ? (
                  <div className="col-span-2 sm:col-span-1 sm:order-2 rounded-2xl bg-surface-subtle px-3.5 py-3 ring-1 ring-inset ring-line">
                    <div className="type-meta font-semibold">자체 부담금</div>
                    <div className="text-[15.5px] font-bold text-ink-secondary mt-0.5 truncate">
                      -{formatWon(doc.selfBurdenAmount)}
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsDocMetaExpanded(true)}
                    className="group col-span-2 sm:col-span-1 sm:order-2 flex items-center justify-between gap-t2 rounded-2xl bg-surface-subtle px-3.5 py-3 text-left ring-1 ring-inset ring-line transition hover:bg-brand-soft/60 hover:ring-brand-primary/30 active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <div className="type-meta font-semibold">자체 부담금</div>
                      <div className="text-[15.5px] font-bold text-ink-secondary mt-0.5 truncate">
                        -{formatWon(doc.selfBurdenAmount)}
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-t1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-ink-secondary ring-1 ring-inset ring-line transition group-hover:text-brand-primary group-hover:ring-brand-primary/40">
                      <Edit3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>설정</span>
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* 1차 사역별 지출 비중 스택 바 */}
            {expenseGroups.length > 0 && totalExpense > 0 && (
              <div className="space-y-t2 pt-1">
                <div className="h-3 rounded-full bg-surface-canvas overflow-hidden flex gap-0.5">
                  {expenseGroups
                    .filter((g) => g.subtotal > 0)
                    .map((g) => (
                      <div
                        key={g.key}
                        title={`${g.category}: ${formatWon(g.subtotal)} (${g.sharePercent}%)`}
                        style={{
                          width: `${Math.max(2, g.sharePercent)}%`,
                          backgroundColor: g.color,
                        }}
                        className="h-full transition-all duration-300"
                      />
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-x-t3 gap-y-t2 text-[12px] tabular-nums">
                  {expenseGroups.map((g) => {
                    const isGroupTbd =
                      g.items.length > 0 &&
                      g.items.every((it) => Boolean(it.isTbd));
                    return (
                      <button
                        key={g.key}
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [g.key]: false,
                          }))
                        }
                        className="flex items-center gap-t1 text-ink-secondary hover:text-ink-primary"
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: g.color }}
                        />
                        <span className="font-semibold">{g.category}</span>
                        <span className="type-meta">
                          {isGroupTbd ? '추후책정' : `${g.sharePercent}%`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </ContentZone>

          {activeTemplate === 'annual_budget' ? (
            <>
              {/* 연간 예산안: 교회 공식 PDF 순서대로 수입 예산 -> 지출 예산 -> 교회 지원 요청 금액 */}
              {renderSection('income', incomeGroups, totalIncome)}
              {renderSection('expense', expenseGroups, totalExpense)}

              {(() => {
                const retreatDisplayNote =
                  doc.churchSupportPlan?.retreatNoteOverride?.trim() ||
                  annualSupportSummary.autoRetreatLines.join('\n');
                const monthlyDisplayNote =
                  doc.churchSupportPlan?.monthlyNoteOverride?.trim() ||
                  annualSupportSummary.autoMonthlyNote;
                const accountSummary = [
                  doc.bankName?.trim(),
                  doc.accountNumber?.trim(),
                  doc.accountHolder?.trim()
                    ? `<예금주:${doc.accountHolder.trim()}>`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <section className="space-y-t3">
                    <div className="px-4 pt-1 md:px-0">
                      <SectionHeader
                        title="교회 지원 요청 금액"
                        tone="action"
                        meta={
                          <span className="text-[15.5px] font-extrabold tabular-nums whitespace-nowrap text-brand-primary">
                            {formatWon(
                              annualSupportSummary.totalSupportRequest
                            )}
                          </span>
                        }
                        action={
                          !isLocked ? (
                            <button
                              type="button"
                              onClick={() => setIsDocMetaExpanded(true)}
                              className="inline-flex h-8 items-center gap-t1 px-3 rounded-xl border border-line bg-white hover:bg-surface-subtle text-[12px] font-bold text-ink-secondary transition active:scale-[0.98]"
                            >
                              <Pencil className="w-3.5 h-3.5 text-brand-primary" />
                              <span>지원금·본문 편집</span>
                            </button>
                          ) : undefined
                        }
                      />
                    </div>

                    <ContentZone
                      variant="action"
                      padding="none"
                      className="divide-y divide-[#F0F2F5] overflow-hidden"
                    >
                      <div
                        role={!isLocked ? 'button' : undefined}
                        tabIndex={!isLocked ? 0 : undefined}
                        onClick={
                          !isLocked
                            ? () => setIsDocMetaExpanded(true)
                            : undefined
                        }
                        onKeyDown={
                          !isLocked
                            ? (e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setIsDocMetaExpanded(true);
                                }
                              }
                            : undefined
                        }
                        className={`px-4 py-3.5 flex items-start justify-between gap-t3 ${
                          !isLocked
                            ? 'cursor-pointer hover:bg-brand-soft transition-colors'
                            : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-t1">
                          <div className="text-[13.5px] font-bold text-ink-primary">
                            수련회 지원
                          </div>
                          <div className="text-[12.5px] leading-relaxed text-ink-secondary whitespace-pre-line break-words [word-break:keep-all] tabular-nums">
                            {retreatDisplayNote || '-'}
                          </div>
                        </div>
                        <div className="text-[14.5px] font-bold text-ink-primary tabular-nums whitespace-nowrap shrink-0">
                          {formatWon(annualSupportSummary.retreatSupport)}
                        </div>
                      </div>

                      <div
                        role={!isLocked ? 'button' : undefined}
                        tabIndex={!isLocked ? 0 : undefined}
                        onClick={
                          !isLocked
                            ? () => setIsDocMetaExpanded(true)
                            : undefined
                        }
                        onKeyDown={
                          !isLocked
                            ? (e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setIsDocMetaExpanded(true);
                                }
                              }
                            : undefined
                        }
                        className={`px-4 py-3.5 flex items-start justify-between gap-t3 ${
                          !isLocked
                            ? 'cursor-pointer hover:bg-brand-soft transition-colors'
                            : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-t1">
                          <div className="text-[13.5px] font-bold text-ink-primary">
                            월별 사역 지원
                          </div>
                          <div className="text-[12.5px] leading-relaxed text-ink-secondary whitespace-pre-line break-words [word-break:keep-all] tabular-nums">
                            {monthlyDisplayNote || '-'}
                          </div>
                        </div>
                        <div className="text-[14.5px] font-bold text-ink-primary tabular-nums whitespace-nowrap shrink-0">
                          {formatWon(annualSupportSummary.monthlySupport)}
                        </div>
                      </div>

                      <div className="px-4 py-3 bg-surface-subtle flex flex-wrap items-center justify-between gap-t2 text-[12.5px] tabular-nums">
                        <span className="font-semibold text-ink-secondary">
                          월 지원금 입금계좌
                        </span>
                        <span
                          className={
                            accountSummary
                              ? 'font-bold text-ink-primary'
                              : 'text-ink-subtle'
                          }
                        >
                          {accountSummary || '계좌 미입력'}
                        </span>
                      </div>
                    </ContentZone>
                  </section>
                );
              })()}
            </>
          ) : (
            <>
              {/* 특별예산·청구서: 지출 예산 -> 수입 예산 */}
              {renderSection('expense', expenseGroups, totalExpense)}
              {renderSection('income', incomeGroups, totalIncome)}
            </>
          )}
        </div>
      )}

      {/* =====================================================================
          모드 B & 실제 인쇄 DOM: 연간 예산안(교회 공식 1페이지 양식) / 특별예산 청구서
         ===================================================================== */}
      <div
        role={a4ZoomMode === 'actual' ? 'region' : undefined}
        tabIndex={a4ZoomMode === 'actual' ? 0 : undefined}
        aria-label={a4ZoomMode === 'actual' ? '예산서 A4 미리보기' : undefined}
        className={`max-w-[980px] mx-auto px-3 md:px-0 print:px-0 print-force-show ${
          screenMode === 'card_editor' ? 'hidden' : 'block'
        } ${
          a4ZoomMode === 'actual'
            ? 'overflow-x-auto max-w-full print:overflow-visible'
            : ''
        }`}
      >
        <A4ScalePreview zoomMode={a4ZoomMode}>
          {activeTemplate === 'annual_budget' ? (
            <AnnualBudgetChurchSheet
              fiscalYear={fiscalYear}
              doc={doc}
              incomeGroups={incomeGroups}
              expenseGroups={expenseGroups}
              supportSummary={annualSupportSummary}
              onChangeDocField={handleFieldChange}
              readOnly={isLocked}
              onEditItemFromSheet={
                isLocked
                  ? undefined
                  : (item) => {
                      setScreenMode('card_editor');
                      handleOpenEditItem(item);
                    }
              }
              onOpenSupportConfig={
                isLocked ? undefined : () => setIsDocMetaExpanded(true)
              }
              onAddBlankExpenseRow={
                isLocked ? undefined : handleAddBlankRowForA4
              }
            />
          ) : (
          <article className="a4-page a4-page-flow flex flex-col justify-between">
            <div>
              {/* 상단 문서 타이틀 & 우측 4칸 결재란 */}
              <div className="flex items-start justify-between gap-4 pb-2.5 border-b-2 border-ink-primary print-avoid-break">
                <div className="flex-1 min-w-0 pt-1">
                  <div className="print-type-body font-semibold text-ink-secondary flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-brand-primary no-print shrink-0" />
                    <span>
                      [
                      {activeTemplate === 'retreat_claim'
                        ? '교회 재정부 제출용 · 특별예산/지원금 청구서'
                        : '교회 예산위원회 제출용 · 정기 예산 심의안'}
                      ]
                    </span>
                  </div>

                  <AutoResizeTextarea
                    value={doc.title}
                    readOnly={isLocked}
                    onChange={(e) => handleFieldChange('title', e.target.value)}
                    className={`print-type-title text-ink-primary mt-1 rounded px-1 -ml-1 ${
                      isLocked ? '' : 'focus:bg-surface-subtle'
                    }`}
                  />
                  <AutoResizeTextarea
                    value={doc.subtitle}
                    readOnly={isLocked}
                    onChange={(e) =>
                      handleFieldChange('subtitle', e.target.value)
                    }
                    className={`print-type-body text-ink-secondary mt-0.5 rounded px-1 -ml-1 ${
                      isLocked ? '' : 'focus:bg-surface-subtle'
                    }`}
                  />
                </div>

                {settings.showApprovalBox && (
                  <table className="border-collapse border border-ink-primary text-center shrink-0">
                    <tbody>
                      <tr className="bg-surface-canvas">
                        <td
                          rowSpan={2}
                          className="border border-ink-primary px-2 py-1 print-type-body font-bold text-ink-primary w-8 leading-tight"
                        >
                          결
                          <br />재
                        </td>
                        {settings.approvalRoles.map((role, i) => (
                          <th
                            key={i}
                            className="border border-ink-primary px-2.5 py-1 print-type-body font-bold text-ink-primary min-w-[60px]"
                          >
                            {role}
                          </th>
                        ))}
                      </tr>
                      <tr>
                        {settings.approvalRoles.map((_, i) => (
                          <td
                            key={i}
                            className="border border-ink-primary h-10 print-type-body text-ink-subtle align-bottom pb-1"
                          >
                            (인)
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                )}
              </div>

              {/* 한글 금액 강조 박스 (A4 인쇄 규격 고정: 모바일 뷰포트 분기 배제) */}
              <div className="mt-3 bg-surface-subtle border-2 border-ink-primary rounded-xl px-3 py-2 flex flex-row items-center justify-between gap-2 print-avoid-break">
                <div className="print-type-subhead text-ink-secondary">
                  {activeTemplate === 'retreat_claim'
                    ? '■ 교회 재정 실청구 금액 (총 소요예산 - 자체 부담금)'
                    : '■ 교회 본부 예산 편성 요청 총액'}
                </div>
                <div className="print-type-section text-ink-primary tabular-nums tracking-tight break-words [word-break:keep-all]">
                  {numberToKoreanCurrency(netChurchClaimAmount)}
                </div>
              </div>

              {/* 1. 사역 및 청구 개요 */}
              <div className="mt-3 print-avoid-break">
                <div className="print-type-section text-ink-primary mb-1 print-keep-with-next">
                  1. 사역 및 청구 개요
                </div>
                <table className="print-table print-type-body border border-ink-primary tabular-nums">
                  <colgroup>
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '32%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '32%' }} />
                  </colgroup>
                  <tbody>
                    <tr>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        청구 부서
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.department}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('department', e.target.value)
                          }
                          className={`font-medium rounded px-1 ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        청구 일자
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <input
                          type="date"
                          value={doc.requestDate}
                          readOnly={isLocked}
                          tabIndex={isLocked ? -1 : undefined}
                          onChange={(e) =>
                            handleFieldChange('requestDate', e.target.value)
                          }
                          className={`w-full bg-transparent focus:outline-none font-medium tabular-nums px-1 ${
                            isLocked
                              ? 'pointer-events-none'
                              : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                    </tr>
                    <tr>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        사역/행사명
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.eventName}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('eventName', e.target.value)
                          }
                          className={`font-semibold rounded px-1 ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        일시 / 기간
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.eventPeriod}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('eventPeriod', e.target.value)
                          }
                          className={`rounded px-1 ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                    </tr>
                    <tr>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        장소
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.eventLocation}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('eventLocation', e.target.value)
                          }
                          className={`rounded px-1 ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <th className="border border-ink-primary bg-surface-canvas py-1 px-2 text-left font-bold align-middle">
                        참석 대상/인원
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.participants}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('participants', e.target.value)
                          }
                          className={`rounded px-1 ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 2. 계층형(1차 구분별 그룹 + 소계) 산출 기초 테이블 */}
              <div className="mt-t3">
                <div className="flex items-center justify-between mb-1 print-keep-with-next">
                  <span className="print-type-section text-ink-primary">
                    2. 분류별 예산 산출 기초 명세 (단가 × 수량 × 횟수)
                  </span>
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={handleAddBlankRowForA4}
                      className="no-print px-3 py-1 rounded-full bg-brand-soft text-brand-primary text-[12px] font-semibold flex items-center gap-t1 active:scale-[0.97]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>빈 항목 행 추가</span>
                    </button>
                  )}
                </div>

                <table className="print-table print-type-body border border-ink-primary tabular-nums">
                  <colgroup>
                    <col style={{ width: claimTableCols[0] }} />
                    <col style={{ width: claimTableCols[1] }} />
                    <col style={{ width: claimTableCols[2] }} />
                    <col style={{ width: claimTableCols[3] }} />
                    <col style={{ width: claimTableCols[4] }} />
                  </colgroup>
                  <thead>
                    <tr className="bg-surface-canvas print-type-subhead text-ink-primary text-center">
                      <th className="border border-ink-primary py-1 px-1.5">
                        1차 분류
                      </th>
                      <th className="border border-ink-primary py-1 px-1.5 text-left">
                        2차 · 3차 세부 항목
                      </th>
                      <th className="border border-ink-primary py-1 px-1.5 text-left">
                        산출식
                      </th>
                      <th className="border border-ink-primary py-1 px-1.5 text-right">
                        금액
                      </th>
                      <th className="border border-ink-primary py-1 px-1.5">
                        비고
                      </th>
                    </tr>
                  </thead>
                  {expenseGroups.map((group) => (
                    <tbody key={group.key} className="print-table-group">
                      {group.items.length >= 2 && (
                        <tr className="bg-surface-canvas/80 print-type-subhead text-ink-primary print-keep-with-next">
                          <td
                            colSpan={3}
                            className="border border-ink-primary py-1 px-2 text-left"
                          >
                            ■ {group.category}{' '}
                            <span className="print-type-body font-normal text-ink-secondary">
                              ({group.items.length}건 · 비중 {group.sharePercent}%)
                            </span>
                          </td>
                          <td className="border border-ink-primary py-1 px-1.5 text-right font-bold text-ink-primary whitespace-nowrap">
                            {formatWon(group.subtotal)}
                          </td>
                          <td className="border border-ink-primary py-1 px-1.5 text-center print-type-body font-normal text-ink-muted">
                            1차 소계
                          </td>
                        </tr>
                      )}

                      {(() => {
                        const hasSubGroupHeaders = group.subGroups.some(
                          (sg) => sg.items.length >= 2
                        );
                        let renderedInGroup = 0;

                        return group.subGroups.map((subGroup) => (
                          <React.Fragment key={subGroup.key}>
                            {subGroup.items.length >= 2 && (
                              <tr className="bg-surface-subtle print-type-body font-semibold text-ink-secondary print-keep-with-next">
                                <td
                                  colSpan={3}
                                  className="border border-line border-l-ink-primary py-1 px-3 text-left"
                                >
                                  └ {subGroup.subCategory}{' '}
                                  <span className="font-normal text-ink-muted">
                                    ({subGroup.items.length}건)
                                  </span>
                                </td>
                                <td className="border border-line py-1 px-2 text-right font-bold text-ink-primary whitespace-nowrap">
                                  {formatWon(subGroup.subtotal)}
                                </td>
                                <td className="border border-line border-r-ink-primary py-1 px-2 text-center font-normal text-ink-muted">
                                  2차 소계
                                </td>
                              </tr>
                            )}

                            {subGroup.items.map((item, itemIdxInSub) => {
                              const hasDetail = Boolean(
                                item.detailCategory?.trim()
                              );
                              const showCategoryCell = hasSubGroupHeaders
                                ? itemIdxInSub === 0
                                : renderedInGroup === 0;
                              const categoryRowSpan = hasSubGroupHeaders
                                ? subGroup.items.length
                                : group.items.length;
                              renderedInGroup += 1;

                              return (
                                <tr key={item.id}>
                                  {showCategoryCell && (
                                    <td
                                      rowSpan={categoryRowSpan}
                                      className="border border-line border-l-ink-primary bg-surface-subtle/50 p-1 text-center font-semibold text-ink-secondary align-middle whitespace-pre-wrap break-words [word-break:keep-all]"
                                    >
                                      <div>{group.category}</div>
                                      {group.items.length === 1 && (
                                        <div className="font-normal text-ink-muted mt-0.5">
                                          ({group.sharePercent}%)
                                        </div>
                                      )}
                                    </td>
                                  )}
                                  <td className="border border-line p-1 align-top space-y-0.5">
                                    <AutoResizeTextarea
                                      value={item.subCategory || ''}
                                      readOnly={isLocked}
                                      placeholder="2차 분류"
                                      onChange={(e) =>
                                        handleItemChange(
                                          item.id,
                                          'subCategory',
                                          e.target.value
                                        )
                                      }
                                      className={`${
                                        isLocked ? '' : 'focus:bg-surface-subtle'
                                      } rounded px-1 py-0.5 ${
                                        hasDetail
                                          ? 'font-semibold text-ink-secondary'
                                          : 'font-bold text-ink-primary'
                                      }`}
                                    />
                                    {hasDetail && (
                                      <div className="flex items-start gap-t1 pl-1">
                                        <span className="text-brand-primary font-bold leading-snug pt-0.5 shrink-0">
                                          ›
                                        </span>
                                        <AutoResizeTextarea
                                          value={item.detailCategory || ''}
                                          readOnly={isLocked}
                                          placeholder="3차 분류"
                                          onChange={(e) =>
                                            handleItemChange(
                                              item.id,
                                              'detailCategory',
                                              e.target.value || undefined
                                            )
                                          }
                                          className={`font-bold text-ink-primary rounded px-1 py-0.5 ${
                                            isLocked ? '' : 'focus:bg-surface-subtle'
                                          }`}
                                        />
                                      </div>
                                    )}
                                    {(item.itemName ||
                                      (!item.subCategory && !hasDetail)) && (
                                      <AutoResizeTextarea
                                        value={item.itemName}
                                        readOnly={isLocked}
                                        placeholder="설명"
                                        onChange={(e) =>
                                          handleItemChange(
                                            item.id,
                                            'itemName',
                                            e.target.value
                                          )
                                        }
                                        className={`text-ink-secondary rounded px-1 py-0.5 print:placeholder-transparent ${
                                          isLocked ? '' : 'focus:bg-surface-subtle'
                                        }`}
                                      />
                                    )}
                                  </td>
                                  <td className="border border-line p-1 align-top">
                                    <AutoResizeTextarea
                                      value={item.formula}
                                      readOnly={isLocked}
                                      placeholder="단가 × 수량 × 횟수"
                                      onChange={(e) =>
                                        handleItemFormulaChange(
                                          item.id,
                                          e.target.value
                                        )
                                      }
                                      className={`text-ink-secondary rounded px-1 py-0.5 print:placeholder-transparent ${
                                        isLocked ? '' : 'focus:bg-surface-subtle'
                                      }`}
                                    />
                                  </td>
                                  <td className="border border-line p-1 align-top">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      readOnly={isLocked}
                                      value={formatNumber(item.amount)}
                                      onChange={(e) =>
                                        handleItemDirectAmountChange(
                                          item.id,
                                          parseDigits(e.target.value)
                                        )
                                      }
                                      className={`w-full text-right font-bold text-ink-primary bg-transparent focus:outline-none rounded px-1 py-0.5 tabular-nums whitespace-nowrap ${
                                        isLocked ? '' : 'focus:bg-surface-subtle'
                                      }`}
                                    />
                                  </td>
                                  <td className="border border-line border-r-ink-primary p-1 align-top">
                                    <div className="flex items-start gap-t1">
                                      <AutoResizeTextarea
                                        value={item.note}
                                        readOnly={isLocked}
                                        onChange={(e) =>
                                          handleItemChange(
                                            item.id,
                                            'note',
                                            e.target.value
                                          )
                                        }
                                        placeholder="-"
                                        className={`text-center text-ink-secondary rounded px-1 py-0.5 ${
                                          isLocked ? '' : 'focus:bg-surface-subtle'
                                        }`}
                                      />
                                      {!isLocked && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleRemoveRow(item.id)
                                          }
                                          title="행 삭제"
                                          className="no-print text-ink-subtle hover:text-[#F04452] p-0.5 shrink-0"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        ));
                      })()}
                    </tbody>
                  ))}

                  {/* 수입 예산 항목이 있는 경우 별도 구분 출력 */}
                  {incomeGroups.length > 0 && (
                    <>
                      <tbody className="print-table-group">
                        <tr className="bg-brand-soft/70 print-type-subhead text-brand-primary print-keep-with-next">
                          <td
                            colSpan={3}
                            className="border border-ink-primary py-1.5 px-2.5 text-left"
                          >
                            [별도 수입 예산 항목]
                          </td>
                          <td className="border border-ink-primary py-1.5 px-2 text-right font-bold text-brand-primary whitespace-nowrap">
                            +{formatWon(totalIncome)}
                          </td>
                          <td className="border border-ink-primary py-1.5 px-2 text-center print-type-body font-semibold text-brand-primary">
                            수입 합계
                          </td>
                        </tr>
                      </tbody>
                      {incomeGroups.map((group) => (
                        <tbody key={group.key} className="print-table-group">
                          {(() => {
                            const hasSubGroupHeaders = group.subGroups.some(
                              (sg) => sg.items.length >= 2
                            );
                            let renderedInGroup = 0;

                            return group.subGroups.map((subGroup) => (
                              <React.Fragment key={subGroup.key}>
                                {subGroup.items.length >= 2 && (
                                  <tr className="bg-surface-subtle print-type-body font-semibold text-ink-secondary print-keep-with-next">
                                    <td
                                      colSpan={3}
                                      className="border border-line border-l-ink-primary py-1 px-3 text-left"
                                    >
                                      └ {subGroup.subCategory}{' '}
                                      <span className="font-normal text-ink-muted">
                                        ({subGroup.items.length}건)
                                      </span>
                                    </td>
                                    <td className="border border-line py-1 px-2 text-right font-bold text-brand-primary whitespace-nowrap">
                                      +{formatWon(subGroup.subtotal)}
                                    </td>
                                    <td className="border border-line border-r-ink-primary py-1 px-2 text-center font-normal text-ink-muted">
                                      2차 소계
                                    </td>
                                  </tr>
                                )}
                                {subGroup.items.map((item, itemIdxInSub) => {
                                  const showCategoryCell = hasSubGroupHeaders
                                    ? itemIdxInSub === 0
                                    : renderedInGroup === 0;
                                  const categoryRowSpan = hasSubGroupHeaders
                                    ? subGroup.items.length
                                    : group.items.length;
                                  renderedInGroup += 1;

                                  return (
                                    <tr key={item.id}>
                                      {showCategoryCell && (
                                        <td
                                          rowSpan={categoryRowSpan}
                                          className="border border-line border-l-ink-primary bg-surface-subtle/50 p-1.5 text-center font-semibold text-brand-primary align-middle whitespace-pre-wrap break-words [word-break:keep-all]"
                                        >
                                          {group.category}
                                        </td>
                                      )}
                                      <td className="border border-line p-1.5 align-top whitespace-pre-wrap break-words [word-break:keep-all]">
                                        <div
                                          className={
                                            item.detailCategory
                                              ? 'font-semibold text-ink-secondary'
                                              : 'font-bold text-ink-primary'
                                          }
                                        >
                                          {item.subCategory || item.itemName}
                                        </div>
                                        {item.detailCategory && (
                                          <div className="font-bold text-ink-primary">
                                            › {item.detailCategory}
                                          </div>
                                        )}
                                        {item.subCategory && item.itemName && (
                                          <div className="text-ink-secondary">
                                            {item.itemName}
                                          </div>
                                        )}
                                      </td>
                                      <td className="border border-line p-1.5 align-top text-ink-secondary whitespace-pre-wrap break-words [word-break:keep-all]">
                                        {item.formula}
                                      </td>
                                      <td className="border border-line p-1.5 align-top text-right font-bold text-brand-primary whitespace-nowrap">
                                        +{formatNumber(item.amount)}
                                      </td>
                                      <td className="border border-line border-r-ink-primary p-1.5 align-top text-center text-ink-secondary whitespace-pre-wrap break-words [word-break:keep-all]">
                                        {item.note || '-'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </React.Fragment>
                            ));
                          })()}
                        </tbody>
                      ))}
                    </>
                  )}

                  {/* 합계 및 자체부담금 / 교회 재정 청구액 (표 맨 끝 1회 출력) */}
                  <tbody className="print-table-group">
                    <tr className="bg-surface-subtle border-t-2 border-ink-primary font-semibold">
                      <td
                        colSpan={3}
                        className="border border-ink-primary py-1.5 px-2.5 text-right print-type-subhead text-ink-secondary"
                      >
                        총 지출 소요 예산 합계 (A)
                      </td>
                      <td className="border border-ink-primary py-1.5 px-1.5 text-right print-type-subhead text-ink-primary whitespace-nowrap">
                        {formatWon(totalExpense)}
                      </td>
                      <td className="border border-ink-primary py-1.5 px-1.5 text-center print-type-body font-normal text-ink-muted">
                        {expenseGroups.length}개 분류
                      </td>
                    </tr>

                    <tr className="bg-[#FFFFFF]">
                      <td className="border border-ink-primary py-1.5 px-1.5 text-center font-bold text-ink-secondary align-middle">
                        자체 부담금 (B)
                      </td>
                      <td
                        colSpan={2}
                        className="border border-ink-primary py-1 px-1.5 align-middle"
                      >
                        <AutoResizeTextarea
                          value={doc.selfBurdenNote}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('selfBurdenNote', e.target.value)
                          }
                          placeholder="자체 부담금 내역"
                          className={`text-ink-secondary rounded px-1 py-0.5 print:placeholder-transparent ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <div className="flex items-center justify-end gap-0.5 w-full min-w-0 font-semibold text-ink-secondary whitespace-nowrap">
                          <span className="shrink-0">-</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            readOnly={isLocked}
                            value={formatNumber(doc.selfBurdenAmount)}
                            onChange={(e) =>
                              handleFieldChange(
                                'selfBurdenAmount',
                                parseDigits(e.target.value)
                              )
                            }
                            className={`w-full min-w-0 flex-1 text-right bg-transparent focus:outline-none rounded px-0.5 py-0.5 tabular-nums ${
                              isLocked ? '' : 'focus:bg-surface-subtle'
                            }`}
                          />
                          <span className="shrink-0">원</span>
                        </div>
                      </td>
                      <td className="border border-ink-primary py-1 px-1.5 text-center print-type-body font-normal text-ink-muted align-middle">
                        부서 자체 충당
                      </td>
                    </tr>

                    <tr className="bg-brand-soft print-type-section">
                      <td
                        colSpan={3}
                        className="border border-ink-primary py-1.5 px-2.5 text-right text-brand-primary"
                      >
                        교회 재정 실청구액 / 본부 지원 요청액 (A - B)
                      </td>
                      <td className="border border-ink-primary py-1.5 px-1.5 text-right text-brand-primary whitespace-nowrap">
                        {formatWon(netChurchClaimAmount)}
                      </td>
                      <td className="border border-ink-primary py-1.5 px-1.5 text-center print-type-body font-bold text-brand-primary">
                        실지급 요청액
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 3. 입금 계좌 정보 */}
              <div className="mt-3 print-avoid-break">
                <div className="print-type-section text-ink-primary mb-1">
                  3. 예산 수령 지정 입금 계좌 정보
                </div>
                <table className="print-table print-type-body border border-ink-primary tabular-nums">
                  <colgroup>
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '28%' }} />
                    <col style={{ width: '11%' }} />
                    <col style={{ width: '17%' }} />
                  </colgroup>
                  <tbody>
                    <tr>
                      <th className="border border-ink-primary bg-surface-canvas py-1.5 px-1.5 text-center font-bold align-middle">
                        입금 은행
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.bankName}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('bankName', e.target.value)
                          }
                          className={`font-semibold text-ink-primary ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <th className="border border-ink-primary bg-surface-canvas py-1.5 px-1.5 text-center font-bold align-middle">
                        계좌 번호
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.accountNumber}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('accountNumber', e.target.value)
                          }
                          className={`font-bold text-ink-primary tabular-nums ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                      <th className="border border-ink-primary bg-surface-canvas py-1.5 px-1.5 text-center font-bold align-middle">
                        예금주
                      </th>
                      <td className="border border-ink-primary py-1 px-1.5 align-middle">
                        <AutoResizeTextarea
                          value={doc.accountHolder}
                          readOnly={isLocked}
                          onChange={(e) =>
                            handleFieldChange('accountHolder', e.target.value)
                          }
                          className={`font-semibold text-ink-primary ${
                            isLocked ? '' : 'focus:bg-surface-subtle'
                          }`}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 하단 청구 문구 및 청구인 서명란 */}
            <div className="pt-4 mt-4 border-t border-ink-primary space-y-4 print-avoid-break">
              <AutoResizeTextarea
                value={doc.purposeNote}
                readOnly={isLocked}
                onChange={(e) =>
                  handleFieldChange('purposeNote', e.target.value)
                }
                className={`text-center print-type-subhead font-semibold text-ink-primary py-1 ${
                  isLocked ? '' : 'focus:bg-surface-subtle'
                }`}
              />

              <div className="flex flex-col items-end space-y-1.5 print-type-body tabular-nums pr-2">
                <div className="text-ink-secondary font-medium">
                  {formatShortDate(doc.requestDate)}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3 print-type-subhead text-ink-primary">
                  <span>청구 부서: {doc.department}</span>
                  <span>·</span>
                  <div className="flex items-center gap-t1">
                    <span>청구인({doc.proposerRole}):</span>
                    <input
                      type="text"
                      readOnly={isLocked}
                      value={doc.proposerName}
                      onChange={(e) =>
                        handleFieldChange('proposerName', e.target.value)
                      }
                      className="w-24 text-center font-bold bg-transparent border-b border-ink-subtle focus:outline-none"
                    />
                    <span className="text-ink-muted font-normal">
                      (서명/인)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </article>
          )}
        </A4ScalePreview>
      </div>

      <TdsDialog
        open={isDocMetaExpanded}
        onClose={() => {
          setIsDocMetaExpanded(false);
          onFlushSync?.();
        }}
        title={
          activeTemplate === 'annual_budget'
            ? '결재 · 지원금 · 계좌 설정'
            : '문서 · 계좌 설정'
        }
        variant="bottom-sheet"
      >
        {activeTemplate === 'annual_budget' ? (
          <div className="space-y-t4">
            {/* 문서 제목 및 우측 상단 결재란(2칸) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-t3">
              <div className="sm:col-span-6">
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  문서 제목
                </label>
                <input
                  type="text"
                  value={doc.title}
                  onChange={(e) => handleFieldChange('title', e.target.value)}
                  placeholder={`${fiscalYear} 청년부 회계 예산(안)`}
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  결재란 1
                </label>
                <input
                  type="text"
                  value={
                    doc.churchSupportPlan?.approvalRoles?.[0] ??
                    annualSupportSummary.approvalRoles[0]
                  }
                  onChange={(e) =>
                    handleUpdateSupportPlan({
                      approvalRoles: [
                        e.target.value,
                        doc.churchSupportPlan?.approvalRoles?.[1] ??
                          annualSupportSummary.approvalRoles[1],
                      ],
                    })
                  }
                  placeholder="회계"
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  결재란 2
                </label>
                <input
                  type="text"
                  value={
                    doc.churchSupportPlan?.approvalRoles?.[1] ??
                    annualSupportSummary.approvalRoles[1]
                  }
                  onChange={(e) =>
                    handleUpdateSupportPlan({
                      approvalRoles: [
                        doc.churchSupportPlan?.approvalRoles?.[0] ??
                          annualSupportSummary.approvalRoles[0],
                        e.target.value,
                      ],
                    })
                  }
                  placeholder="부장"
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
            </div>

            {/* 교회 지원 요청 금액 (수련회 지원 / 월별 사역 지원) */}
            <div className="space-y-t3 bg-surface-subtle p-t3 rounded-2xl ring-1 ring-inset ring-line">
              <div className="flex items-center justify-between gap-t2">
                <span className="text-[12.5px] font-bold text-ink-primary">
                  교회 지원 요청 금액
                </span>
                {(doc.churchSupportPlan?.retreatSupportOverride != null ||
                  doc.churchSupportPlan?.monthlySupportOverride != null ||
                  Boolean(doc.churchSupportPlan?.retreatNoteOverride?.trim()) ||
                  Boolean(
                    doc.churchSupportPlan?.monthlyNoteOverride?.trim()
                  )) && (
                  <button
                    type="button"
                    onClick={handleResetSupportPlanOverrides}
                    className="text-[11.5px] font-bold text-brand-primary hover:underline"
                  >
                    자동 계산으로 초기화
                  </button>
                )}
              </div>

              {budgetAudit.supportIssues.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-t2 rounded-xl bg-[#FFFBEB] px-3 py-2 text-[11.5px] font-semibold text-[#B45309] ring-1 ring-inset ring-[#FDE68A]">
                  <span className="min-w-0 break-words [word-break:keep-all]">
                    {budgetAudit.supportIssues
                      .map((it) => `${it.label}(${it.detail})`)
                      .join(' · ')}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetSupportPlanOverrides}
                    className="shrink-0 font-bold text-[#92400E] underline whitespace-nowrap"
                  >
                    자동 계산 반영
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
                <div>
                  <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                    수련회 지원 금액 (원)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={
                        typeof doc.churchSupportPlan?.retreatSupportOverride ===
                        'number'
                          ? formatNumber(
                              doc.churchSupportPlan.retreatSupportOverride
                            )
                          : ''
                      }
                      placeholder={formatNumber(
                        annualSupportSummary.autoRetreatSupport
                      )}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9]/g, '');
                        handleUpdateSupportPlan({
                          retreatSupportOverride: raw ? Number(raw) : null,
                        });
                      }}
                      className="w-full h-10 pl-3 pr-8 rounded-xl bg-white ring-1 ring-inset ring-line text-right text-[16px] sm:text-[14px] font-bold text-ink-primary tabular-nums placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                    <span className="absolute right-3 text-[12px] font-bold text-ink-secondary pointer-events-none">
                      원
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                    월별 사역 지원 금액 (원)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={
                        typeof doc.churchSupportPlan?.monthlySupportOverride ===
                        'number'
                          ? formatNumber(
                              doc.churchSupportPlan.monthlySupportOverride
                            )
                          : ''
                      }
                      placeholder={formatNumber(
                        annualSupportSummary.autoMonthlySupport
                      )}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9]/g, '');
                        handleUpdateSupportPlan({
                          monthlySupportOverride: raw ? Number(raw) : null,
                        });
                      }}
                      className="w-full h-10 pl-3 pr-8 rounded-xl bg-white ring-1 ring-inset ring-line text-right text-[16px] sm:text-[14px] font-bold text-ink-primary tabular-nums placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                    <span className="absolute right-3 text-[12px] font-bold text-ink-secondary pointer-events-none">
                      원
                    </span>
                  </div>
                </div>
              </div>

              {/* 겨울 · 여름 수련회 분할 청구예정액 */}
              <div className="space-y-t2 pt-1 border-t border-line">
                <div className="flex items-center justify-between gap-t2">
                  <span className="text-[11.5px] font-bold text-ink-secondary">
                    수련회 분할 청구예정액
                  </span>
                  {(annualSupportSummary.winterClaimAmount !== null ||
                    annualSupportSummary.summerClaimAmount !== null) && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateSupportPlan({
                          winterRetreatClaimAmount: null,
                          summerRetreatClaimAmount: null,
                        })
                      }
                      className="text-[11px] font-semibold text-ink-muted hover:text-ink-primary"
                    >
                      분할 금액 지우기
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
                  <div>
                    <div className="flex items-center justify-between gap-t1 mb-t1">
                      <label className="text-[11.5px] font-semibold text-ink-secondary">
                        겨울 수련회 청구예정 (원)
                      </label>
                      {annualSupportSummary.winterClaimAmount === null &&
                        annualSupportSummary.summerClaimAmount !== null &&
                        annualSupportSummary.retreatSupport >
                          annualSupportSummary.summerClaimAmount && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateSupportPlan({
                                winterRetreatClaimAmount:
                                  annualSupportSummary.retreatSupport -
                                  (annualSupportSummary.summerClaimAmount ?? 0),
                                retreatScheduleNote: '',
                              })
                            }
                            className="text-[11px] font-bold text-brand-primary hover:underline tabular-nums"
                          >
                            나머지{' '}
                            {formatNumber(
                              annualSupportSummary.retreatSupport -
                                annualSupportSummary.summerClaimAmount
                            )}
                            원
                          </button>
                        )}
                    </div>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="겨울 수련회 청구예정액"
                        value={
                          annualSupportSummary.winterClaimAmount !== null
                            ? formatNumber(
                                annualSupportSummary.winterClaimAmount
                              )
                            : ''
                        }
                        placeholder="예: 1,500,000"
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9]/g, '');
                          handleUpdateSupportPlan({
                            winterRetreatClaimAmount: raw ? Number(raw) : null,
                            ...(raw ? { retreatScheduleNote: '' } : {}),
                          });
                        }}
                        className="w-full h-10 pl-3 pr-8 rounded-xl bg-white ring-1 ring-inset ring-line text-right text-[16px] sm:text-[13.5px] font-bold text-ink-primary tabular-nums placeholder:text-ink-subtle placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-brand-primary"
                      />
                      <span className="absolute right-3 text-[12px] font-bold text-ink-secondary pointer-events-none">
                        원
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-t1 mb-t1">
                      <label className="text-[11.5px] font-semibold text-ink-secondary">
                        여름 수련회 청구예정 (원)
                      </label>
                      {annualSupportSummary.summerClaimAmount === null &&
                        annualSupportSummary.winterClaimAmount !== null &&
                        annualSupportSummary.retreatSupport >
                          annualSupportSummary.winterClaimAmount && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateSupportPlan({
                                summerRetreatClaimAmount:
                                  annualSupportSummary.retreatSupport -
                                  (annualSupportSummary.winterClaimAmount ?? 0),
                                retreatScheduleNote: '',
                              })
                            }
                            className="text-[11px] font-bold text-brand-primary hover:underline tabular-nums"
                          >
                            나머지{' '}
                            {formatNumber(
                              annualSupportSummary.retreatSupport -
                                annualSupportSummary.winterClaimAmount
                            )}
                            원
                          </button>
                        )}
                    </div>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="여름 수련회 청구예정액"
                        value={
                          annualSupportSummary.summerClaimAmount !== null
                            ? formatNumber(
                                annualSupportSummary.summerClaimAmount
                              )
                            : ''
                        }
                        placeholder="예: 2,400,000"
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9]/g, '');
                          handleUpdateSupportPlan({
                            summerRetreatClaimAmount: raw ? Number(raw) : null,
                            ...(raw ? { retreatScheduleNote: '' } : {}),
                          });
                        }}
                        className="w-full h-10 pl-3 pr-8 rounded-xl bg-white ring-1 ring-inset ring-line text-right text-[16px] sm:text-[13.5px] font-bold text-ink-primary tabular-nums placeholder:text-ink-subtle placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-brand-primary"
                      />
                      <span className="absolute right-3 text-[12px] font-bold text-ink-secondary pointer-events-none">
                        원
                      </span>
                    </div>
                  </div>
                </div>

                {((annualSupportSummary.winterClaimAmount !== null &&
                  annualSupportSummary.summerClaimAmount !== null) ||
                  annualSupportSummary.retreatClaimSplitSum >
                    annualSupportSummary.retreatSupport) &&
                  annualSupportSummary.retreatClaimSplitDiff !== 0 && (
                    <div className="rounded-xl bg-[#FFFBEB] px-3 py-2 text-[11.5px] font-semibold text-[#B45309] ring-1 ring-inset ring-[#FDE68A] tabular-nums">
                      겨울·여름 합계(
                      {formatNumber(annualSupportSummary.retreatClaimSplitSum)}
                      원)가 수련회 지원 금액(
                      {formatNumber(annualSupportSummary.retreatSupport)}원)보다{' '}
                      {formatNumber(
                        Math.abs(annualSupportSummary.retreatClaimSplitDiff)
                      )}
                      원{' '}
                      {annualSupportSummary.retreatClaimSplitDiff > 0
                        ? '초과'
                        : '부족'}
                      합니다.
                    </div>
                  )}

                {Boolean(doc.churchSupportPlan?.retreatNoteOverride?.trim()) &&
                  (annualSupportSummary.winterClaimAmount !== null ||
                    annualSupportSummary.summerClaimAmount !== null) && (
                    <div className="flex items-center justify-between gap-t2 rounded-xl bg-[#FFFBEB] px-3 py-2 text-[11.5px] font-semibold text-[#B45309] ring-1 ring-inset ring-[#FDE68A]">
                      <span>
                        직접 편집 본문이 우선 적용 중이어서 위 분할 금액이 자동
                        반영되지 않습니다.
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSupportPlan({ retreatNoteOverride: '' })
                        }
                        className="shrink-0 font-bold text-[#92400E] underline"
                      >
                        자동 복원
                      </button>
                    </div>
                  )}

                {annualSupportSummary.winterClaimAmount === null &&
                  annualSupportSummary.summerClaimAmount === null &&
                  Boolean(doc.churchSupportPlan?.retreatScheduleNote?.trim()) && (
                    <div className="flex items-center justify-between gap-t2 rounded-xl bg-white px-3 py-2 text-[12px] text-ink-secondary ring-1 ring-inset ring-line">
                      <span className="truncate">
                        {doc.churchSupportPlan?.retreatScheduleNote}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSupportPlan({ retreatScheduleNote: '' })
                        }
                        className="shrink-0 text-[11px] font-semibold text-ink-muted hover:text-[#F04452]"
                      >
                        삭제
                      </button>
                    </div>
                  )}
              </div>

              {/* 수련회 · 월별 사역 본문 직접 편집 */}
              <div className="space-y-t3 pt-1 border-t border-line">
                <div>
                  <div className="flex items-center justify-between gap-t2 mb-t1">
                    <label className="text-[11.5px] font-semibold text-ink-secondary">
                      수련회 지원 본문
                    </label>
                    {doc.churchSupportPlan?.retreatNoteOverride?.trim() ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSupportPlan({ retreatNoteOverride: '' })
                        }
                        className="inline-flex items-center gap-t1 text-[11px] font-bold text-brand-primary hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>자동 문구 복원</span>
                      </button>
                    ) : (
                      annualSupportSummary.autoRetreatLines.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateSupportPlan({
                              retreatNoteOverride:
                                annualSupportSummary.autoRetreatLines.join(
                                  '\n'
                                ),
                            })
                          }
                          className="inline-flex items-center gap-t1 text-[11px] font-bold text-brand-primary hover:underline"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>현재 문구 불러와 편집</span>
                        </button>
                      )
                    )}
                  </div>
                  <textarea
                    rows={3}
                    aria-label="수련회 지원 본문"
                    value={doc.churchSupportPlan?.retreatNoteOverride || ''}
                    onChange={(e) =>
                      handleUpdateSupportPlan({
                        retreatNoteOverride: e.target.value,
                      })
                    }
                    placeholder={
                      annualSupportSummary.autoRetreatLines.join('\n') ||
                      '수련회 항목 기반 자동 생성'
                    }
                    className="w-full p-2.5 rounded-xl bg-white ring-1 ring-inset ring-line text-[16px] sm:text-[12.5px] leading-snug text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-t2 mb-t1">
                    <label className="text-[11.5px] font-semibold text-ink-secondary">
                      월별 사역 지원 본문
                    </label>
                    {doc.churchSupportPlan?.monthlyNoteOverride?.trim() ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSupportPlan({ monthlyNoteOverride: '' })
                        }
                        className="inline-flex items-center gap-t1 text-[11px] font-bold text-brand-primary hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>자동 문구 복원</span>
                      </button>
                    ) : (
                      annualSupportSummary.autoMonthlyNote && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateSupportPlan({
                              monthlyNoteOverride:
                                annualSupportSummary.autoMonthlyNote,
                            })
                          }
                          className="inline-flex items-center gap-t1 text-[11px] font-bold text-brand-primary hover:underline"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          <span>현재 문구 불러와 편집</span>
                        </button>
                      )
                    )}
                  </div>
                  <textarea
                    rows={2}
                    aria-label="월별 사역 지원 본문"
                    value={doc.churchSupportPlan?.monthlyNoteOverride || ''}
                    onChange={(e) =>
                      handleUpdateSupportPlan({
                        monthlyNoteOverride: e.target.value,
                      })
                    }
                    placeholder={
                      annualSupportSummary.autoMonthlyNote ||
                      '총예산 기반 자동 생성'
                    }
                    className="w-full p-2.5 rounded-xl bg-white ring-1 ring-inset ring-line text-[16px] sm:text-[12.5px] leading-snug text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>
              </div>
            </div>

            {/* 월 지원금 입금계좌 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-t3">
              <div>
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  입금 은행
                </label>
                <input
                  type="text"
                  value={doc.bankName}
                  onChange={(e) =>
                    handleFieldChange('bankName', e.target.value)
                  }
                  placeholder="예: 카카오뱅크"
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  계좌 번호
                </label>
                <input
                  type="text"
                  value={doc.accountNumber}
                  onChange={(e) =>
                    handleFieldChange('accountNumber', e.target.value)
                  }
                  placeholder="예: 3333-29-2090356"
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                  예금주
                </label>
                <input
                  type="text"
                  value={doc.accountHolder}
                  onChange={(e) =>
                    handleFieldChange('accountHolder', e.target.value)
                  }
                  placeholder="예: 홍길동"
                  className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[16px] sm:text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsDocMetaExpanded(false);
                  onFlushSync?.();
                }}
                className="w-full h-11 rounded-2xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[14px] font-bold active:scale-[0.98] transition"
              >
                완료
              </button>
            </div>
          </div>
        ) : (
        <div className="space-y-t4">
          {/* 자체 부담금 */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-t3 bg-surface-subtle p-t3 rounded-2xl ring-1 ring-inset ring-line">
            <div className="sm:col-span-7">
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                자체 부담금 내역
              </label>
              <input
                type="text"
                value={doc.selfBurdenNote}
                onChange={(e) =>
                  handleFieldChange('selfBurdenNote', e.target.value)
                }
                placeholder="예: 참가자 등록비"
                className="w-full h-10 px-3 rounded-xl bg-white ring-1 ring-inset ring-line text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                자체 부담금 (원)
              </label>
              <div className="relative flex items-center">
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatNumber(doc.selfBurdenAmount)}
                  onChange={(e) =>
                    handleFieldChange(
                      'selfBurdenAmount',
                      parseDigits(e.target.value)
                    )
                  }
                  className="w-full h-10 pl-3 pr-8 rounded-xl bg-white ring-1 ring-inset ring-line text-right text-[14.5px] font-bold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
                <span className="absolute right-3 text-[12.5px] font-bold text-ink-secondary pointer-events-none">
                  원
                </span>
              </div>
            </div>
          </div>

          {/* 문서 기본정보 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                문서 제목
              </label>
              <input
                type="text"
                value={doc.title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                청구 부서
              </label>
              <input
                type="text"
                value={doc.department}
                onChange={(e) =>
                  handleFieldChange('department', e.target.value)
                }
                placeholder={settings.departmentName}
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                사역/행사명
              </label>
              <input
                type="text"
                value={doc.eventName}
                onChange={(e) =>
                  handleFieldChange('eventName', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                일시 / 기간
              </label>
              <input
                type="text"
                value={doc.eventPeriod}
                onChange={(e) =>
                  handleFieldChange('eventPeriod', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                대상 / 인원
              </label>
              <input
                type="text"
                value={doc.participants}
                onChange={(e) =>
                  handleFieldChange('participants', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
          </div>

          {/* 계좌 및 청구인 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                입금 은행
              </label>
              <input
                type="text"
                value={doc.bankName}
                onChange={(e) => handleFieldChange('bankName', e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                계좌 번호
              </label>
              <input
                type="text"
                value={doc.accountNumber}
                onChange={(e) =>
                  handleFieldChange('accountNumber', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                예금주
              </label>
              <input
                type="text"
                value={doc.accountHolder}
                onChange={(e) =>
                  handleFieldChange('accountHolder', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <div>
              <label className="block text-[11.5px] font-semibold text-ink-secondary mb-t2">
                청구인
              </label>
              <input
                type="text"
                value={doc.proposerName}
                onChange={(e) =>
                  handleFieldChange('proposerName', e.target.value)
                }
                className="w-full h-10 px-3 rounded-xl bg-surface-subtle text-[13px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                setIsDocMetaExpanded(false);
                onFlushSync?.();
              }}
              className="w-full h-11 rounded-2xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[14px] font-bold active:scale-[0.98] transition"
            >
              완료
            </button>
          </div>
        </div>
        )}
      </TdsDialog>

      <ConfirmActionModal
        open={lockConfirmMode !== null}
        title={
          lockConfirmMode === 'lock'
            ? '결재 확정 및 수정 잠금'
            : '결재 확정 잠금 해제'
        }
        targetName={
          doc.title?.trim() ||
          (activeTemplate === 'annual_budget'
            ? `${fiscalYear} 청년부 회계 예산(안)`
            : `${fiscalYear} 특별예산 청구서`)
        }
        impactBadges={
          lockConfirmMode === 'lock'
            ? [
                activeTemplate === 'annual_budget'
                  ? '연간 예산안'
                  : '특별예산·청구서',
                `항목 ${doc.items.length}건`,
                formatWon(
                  activeTemplate === 'annual_budget'
                    ? annualSupportSummary.totalSupportRequest
                    : netChurchClaimAmount
                ),
              ]
            : [
                ...(lockedAtDateLabel ? [`확정일 ${lockedAtDateLabel}`] : []),
                ...(doc.approvalLock?.lockedBy
                  ? [`확정자 ${doc.approvalLock.lockedBy}`]
                  : []),
              ]
        }
        warningLine={
          lockConfirmMode === 'unlock'
            ? '결재 확정된 문서입니다. 잠금을 해제하면 항목과 금액을 다시 수정할 수 있습니다.'
            : lockConfirmMode === 'lock' && budgetAudit.totalIssueCount > 0
              ? `세부 기간 계획 또는 교회지원 요청 금액에 불일치 ${budgetAudit.totalIssueCount}건이 남아 있습니다. 그대로 확정하거나 취소 후 정리할 수 있습니다.`
              : undefined
        }
        confirmLabel={
          lockConfirmMode === 'lock' ? '결재 확정 · 잠금' : '잠금 해제'
        }
        tone={lockConfirmMode === 'lock' ? 'primary' : 'danger'}
        onConfirm={handleConfirmLockToggle}
        onClose={() => setLockConfirmMode(null)}
      />

      <ConfirmActionModal
        open={churchPresetConfirmOpen}
        title="우리 교회 기본 양식 불러오기"
        targetName={`${fiscalYear} 청년부 회계 예산(안)`}
        impactBadges={[
          `기존 항목 ${doc.items.length}건 교체`,
          '계좌 정보 유지',
        ]}
        confirmLabel="불러오기"
        tone="primary"
        onConfirm={() => handleApplyChurchPreset(true)}
        onClose={() => setChurchPresetConfirmOpen(false)}
      />

      <BudgetDocumentImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        templateType={activeTemplate}
        fiscalYear={fiscalYear}
        departmentName={settings.departmentName || doc.department || '청년부'}
        currentDoc={doc}
        existingExpenseCategories={activeExpenseCategories}
        existingIncomeCategories={activeIncomeCategories}
        onApplyDocument={(nextDoc, meta) => {
          if (isLocked) return;
          onUpdateBudget(activeTemplate, nextDoc);
          showToast(`"${meta.fileName}" ${meta.count}건 적용됨`);
        }}
      />

      {activeTemplate === 'annual_budget' && (
        <CategoryBudgetPeriodSheet
          open={isPeriodSheetOpen}
          onClose={() => setIsPeriodSheetOpen(false)}
          yearMonth={yearMonth || `${fiscalYear}-01`}
          categories={budgetPeriodTree}
          plans={doc.categoryBudgetPlans || {}}
          onSave={(nextPlans) => {
            if (isLocked) return;
            onUpdateBudget('annual_budget', {
              ...doc,
              categoryBudgetPlans: sanitizeCategoryBudgetPlansMap(nextPlans),
            });
            showToast('세부 기간별 예산을 저장했습니다.');
          }}
          onFlushSync={onFlushSync}
        />
      )}
    </div>
  );
};
