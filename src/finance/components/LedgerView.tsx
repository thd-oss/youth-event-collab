import React, { useMemo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  FileCheck2,
  Minus,
  Plus,
  Rocket,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
  SectionHeader,
} from '../../components/UiPrimitives';
import {
  ACCOUNT_LABELS,
  AccountType,
  CategoryBudgetPeriodPlan,
  getCategoryIconMeta,
  MOKJANG_SUBTYPE_LABELS,
  MokjangGroup,
  ProcessedTransaction,
  Transaction,
  TransactionType,
} from '../types/finance';
import { computeCategoryExecutionStats } from '../utils/categoryBudgetPeriod';
import {
  formatDateHeader,
  formatSignedWon,
  formatWon,
  formatYearMonthKorean,
} from '../utils/koreanCurrency';
import { CategoryBudgetAllocation } from '../utils/syncManager';
import {
  BudgetPeriodSheetCategoryNode,
  CategoryBudgetPeriodSheet,
} from './CategoryBudgetPeriodSheet';

interface LedgerViewProps {
  yearMonth: string;
  accountFilter: AccountType;
  onAccountFilterChange: (acc: AccountType) => void;
  processedTransactions: ProcessedTransaction[];
  fiscalYearTransactions: Transaction[];
  carryoverAmount: number;
  monthlyIncome: number;
  monthlyExpense: number;
  currentBalance: number;
  missingReceiptCount: number;
  mokjangs: MokjangGroup[];
  categoryAllocations: Record<string, CategoryBudgetAllocation>;
  categoryBudgetPlans?: Record<string, CategoryBudgetPeriodPlan>;
  onUpdateCategoryBudgetPlans?: (
    nextPlans: Record<string, CategoryBudgetPeriodPlan>
  ) => void;
  onFlushSync?: () => void;
  isProductionMode: boolean;
  onOpenNewTransaction: (
    autoTriggerCamera?: boolean,
    initialType?: TransactionType
  ) => void;
  onSelectTransaction: (tx: ProcessedTransaction) => void;
  onExportCsv: () => void;
  onOpenProductionSetup: () => void;
}

type ListFilterType = 'all' | 'income' | 'expense' | 'missing_receipt';

export const LedgerView: React.FC<LedgerViewProps> = ({
  yearMonth,
  accountFilter,
  onAccountFilterChange,
  processedTransactions,
  fiscalYearTransactions,
  carryoverAmount,
  monthlyIncome,
  monthlyExpense,
  currentBalance,
  missingReceiptCount,
  mokjangs,
  categoryAllocations,
  categoryBudgetPlans = {},
  onUpdateCategoryBudgetPlans,
  onFlushSync,
  isProductionMode,
  onOpenNewTransaction,
  onSelectTransaction,
  onExportCsv,
  onOpenProductionSetup,
}) => {
  const [listFilter, setListFilter] = useState<ListFilterType>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isPeriodSheetOpen, setIsPeriodSheetOpen] = useState<boolean>(false);
  const [focusedPeriodPlanKey, setFocusedPeriodPlanKey] = useState<
    string | null
  >(null);
  const [expandedCategories, setExpandedCategories] = useState<
    Record<string, boolean>
  >({});

  const mokjangMap = useMemo(
    () => new Map(mokjangs.map((m) => [m.id, m])),
    [mokjangs]
  );

  const filteredTransactions = useMemo(() => {
    return processedTransactions.filter((tx) => {
      if (listFilter === 'income' && tx.type !== 'income') return false;
      if (listFilter === 'expense' && tx.type !== 'expense') return false;
      if (
        listFilter === 'missing_receipt' &&
        !(tx.type === 'expense' && !tx.receiptImage)
      ) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const mjName = tx.mokjangId
          ? (mokjangMap.get(tx.mokjangId)?.name || '').toLowerCase()
          : '';
        const matchTitle = tx.title.toLowerCase().includes(q);
        const matchMemo = tx.memo.toLowerCase().includes(q);
        const matchCategory = tx.category.toLowerCase().includes(q);
        const matchSubCategory = (tx.subCategory || '')
          .toLowerCase()
          .includes(q);
        const matchDetailCategory = (tx.detailCategory || '')
          .toLowerCase()
          .includes(q);
        const matchEvidence = (tx.evidenceNo || '').toLowerCase().includes(q);
        const matchMokjang = mjName.includes(q);
        if (
          !matchTitle &&
          !matchMemo &&
          !matchCategory &&
          !matchSubCategory &&
          !matchDetailCategory &&
          !matchEvidence &&
          !matchMokjang
        ) {
          return false;
        }
      }

      return true;
    });
  }, [processedTransactions, listFilter, searchQuery, mokjangMap]);

  const groupedByDate = useMemo(() => {
    const groups: { date: string; items: ProcessedTransaction[] }[] = [];
    filteredTransactions.forEach((tx) => {
      const lastGroup = groups[groups.length - 1];
      if (!lastGroup || lastGroup.date !== tx.date) {
        groups.push({ date: tx.date, items: [tx] });
      } else {
        lastGroup.items.push(tx);
      }
    });
    return groups;
  }, [filteredTransactions]);

  const budgetComparison = useMemo(
    () =>
      computeCategoryExecutionStats({
        yearMonth,
        accountFilter,
        fiscalYearTransactions,
        categoryAllocations,
        categoryBudgetPlans,
      }),
    [
      yearMonth,
      accountFilter,
      fiscalYearTransactions,
      categoryAllocations,
      categoryBudgetPlans,
    ]
  );

  const periodSheetCategories = useMemo<BudgetPeriodSheetCategoryNode[]>(
    () =>
      budgetComparison.map((item) => ({
        planKey: item.planKey,
        category: item.category,
        annualBudget: item.annualBudget,
        subItems: item.subItems
          .filter((sub) => !sub.isUnassignedFallback)
          .map((sub) => ({
            planKey: sub.planKey,
            label: sub.subCategory,
            annualBudget: sub.annualBudget,
            details: sub.details
              .filter((d) => !d.isUnassignedFallback)
              .map((d) => ({
                planKey: d.planKey,
                label: d.detailCategory,
                annualBudget: d.annualBudget,
              })),
          })),
      })),
    [budgetComparison]
  );

  const toggleCategoryExpanded = (category: string) => {
    setExpandedCategories((prev) => ({
      ...prev,
      [category]: !prev[category],
    }));
  };

  const openPeriodSheetForKey = (planKey: string | null) => {
    if (!onUpdateCategoryBudgetPlans) return;
    setFocusedPeriodPlanKey(planKey);
    setIsPeriodSheetOpen(true);
  };

  const accounts: AccountType[] = ['all', 'general', 'retreat', 'mission'];

  return (
    <div className="space-y-2.5 md:space-y-4 pb-16">
      <PageHeaderChrome title="출납 장부" />

      {/* 1. 통장 쪼개기 계정 필터 */}
      <div className="px-4 md:px-0">
        <ResponsiveTabStrip
          variant="pill"
          surface="canvas"
          ariaLabel="회계 계정 필터"
          value={accountFilter}
          onChange={onAccountFilterChange}
          items={accounts.map((acc) => ({
            id: acc,
            label: ACCOUNT_LABELS[acc],
          }))}
        />
      </div>

      {/* 실제 서비스 전환 안내 배너 (데모 샘플 모드일 때만 표시) */}
      {!isProductionMode && (
        <div className="px-4 md:px-0">
          <div className="rounded-2xl border border-[#DCEBFF] bg-[#EDF4FF] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white text-[#1B64DA] ring-1 ring-[#DCEBFF] flex items-center justify-center shrink-0">
                <Rocket className="w-4 h-4" />
              </div>
              <div className="text-[13.5px] font-bold text-[#191F28] break-words [word-break:keep-all]">
                샘플 데이터 표시 중
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenProductionSetup}
                className="h-9 px-3.5 rounded-xl bg-[#191F28] hover:bg-[#333D4B] text-white text-[12.5px] font-bold whitespace-nowrap active:scale-[0.97] transition"
              >
                실제 장부 시작
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. 메인 잔액 카드 (Hero Card) */}
      <ContentZone variant="metric">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="type-meta font-semibold">
            {formatYearMonthKorean(yearMonth)} · {ACCOUNT_LABELS[accountFilter]}{' '}
            잔액
          </span>
        </div>

        {/* Hero Balance */}
        <div className="mt-1 type-kpi-value text-[#191F28]">
          {formatWon(currentBalance)}
        </div>

        {/* 전월 이월금 / 이번 달 수입 / 이번 달 지출 요약 캡슐 (모바일 컴팩트 3열) */}
        <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-2.5">
          <div className="bg-[#F9FAFB] ring-1 ring-[#EFF2F5] rounded-2xl p-2.5 sm:p-3.5 min-w-0">
            <div className="type-meta truncate">전월 이월</div>
            <div className="mt-1 text-[13px] sm:text-[15px] font-bold text-[#333D4B] tabular-nums tracking-tight whitespace-nowrap truncate">
              {formatWon(carryoverAmount)}
            </div>
          </div>

          <div className="bg-[#F9FAFB] ring-1 ring-[#EFF2F5] rounded-2xl p-2.5 sm:p-3.5 min-w-0">
            <div className="type-meta truncate">이번 달 수입</div>
            <div className="mt-1 text-[13px] sm:text-[15px] font-bold text-[#1B64DA] tabular-nums tracking-tight whitespace-nowrap truncate">
              +{formatWon(monthlyIncome)}
            </div>
          </div>

          <div className="bg-[#F9FAFB] ring-1 ring-[#EFF2F5] rounded-2xl p-2.5 sm:p-3.5 min-w-0">
            <div className="type-meta truncate">이번 달 지출</div>
            <div className="mt-1 text-[13px] sm:text-[15px] font-bold text-[#191F28] tabular-nums tracking-tight whitespace-nowrap truncate">
              -{formatWon(monthlyExpense)}
            </div>
          </div>
        </div>

        {/* 하단 원스톱 액션 버튼 3종 (모바일: AI 스캔 1행 + 지출/수입 2행 나란히) */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-12 gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={() => onOpenNewTransaction(true, 'expense')}
            className="col-span-2 sm:col-span-6 h-11 sm:h-12 px-4 rounded-xl bg-[#3182F6] hover:bg-[#1B64DA] text-white text-[14.5px] font-bold flex items-center justify-center gap-2 whitespace-nowrap active:scale-[0.97] transition"
          >
            <Camera className="w-4.5 h-4.5 shrink-0" />
            <span>영수증 AI 스캔</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenNewTransaction(false, 'expense')}
            className="sm:col-span-3 h-11 sm:h-12 px-3 rounded-xl bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#333D4B] text-[13.5px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition"
          >
            <Minus className="w-4 h-4 shrink-0" />
            <span>지출 입력</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenNewTransaction(false, 'income')}
            className="sm:col-span-3 h-11 sm:h-12 px-3 rounded-xl bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#333D4B] text-[13.5px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>수입 입력</span>
          </button>
        </div>
      </ContentZone>

      {/* 3. 영수증 미증빙 알림 배너 */}
      {missingReceiptCount > 0 && (
        <div className="px-4 md:px-0">
          <button
            type="button"
            onClick={() =>
              setListFilter((prev) =>
                prev === 'missing_receipt' ? 'all' : 'missing_receipt'
              )
            }
            className="w-full rounded-2xl border border-[#FFD6D9] bg-[#FFF0F1] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FFE4E6] active:scale-[0.99] transition"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#F04452] shrink-0"
              />
              <div className="text-[13.5px] font-bold text-[#C81E2B] tabular-nums break-words [word-break:keep-all]">
                영수증 미첨부 지출 {missingReceiptCount}건
              </div>
            </div>
            <div className="flex items-center gap-1 text-[12.5px] font-bold text-[#C81E2B] shrink-0">
              <span>
                {listFilter === 'missing_receipt' ? '전체보기' : '보기'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </div>
          </button>
        </div>
      )}

      {/* 4. 사역별 예산 집행 현황 (1차 터치 시 2·3차 세부 항목 집행률 펼침) */}
      <ContentZone variant="action" className="space-y-3">
        <SectionHeader
          title="사역별 예산 집행"
          action={
            onUpdateCategoryBudgetPlans && budgetComparison.length > 0 ? (
              <button
                type="button"
                onClick={() => openPeriodSheetForKey(null)}
                className="h-8 px-3 rounded-xl border border-[#E5E8EB] bg-white hover:bg-[#F9FAFB] text-[#333D4B] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>기간 설정</span>
              </button>
            ) : undefined
          }
        />

        {budgetComparison.length === 0 ? (
          <EmptyStateCard compact title="등록된 예산 항목이 없습니다" />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 items-start gap-2.5">
            {budgetComparison.map((item) => {
              const hasSubItems = item.subItems.length > 0;
              const isExpanded = Boolean(
                hasSubItems && expandedCategories[item.category]
              );
              const canEditPeriods = Boolean(onUpdateCategoryBudgetPlans);

              return (
                <div
                  key={item.category}
                  className="bg-[#F9FAFB] ring-1 ring-[#EFF2F5] rounded-2xl overflow-hidden tabular-nums min-w-0"
                >
                  {/* 1차 사역 헤더 (터치 시 하위 2·3차 세부 항목 펼침/접힘) */}
                  <button
                    type="button"
                    disabled={!hasSubItems}
                    aria-expanded={hasSubItems ? isExpanded : undefined}
                    onClick={() => {
                      if (hasSubItems) {
                        toggleCategoryExpanded(item.category);
                      }
                    }}
                    className={`w-full p-3 space-y-1.5 text-left transition ${
                      hasSubItems
                        ? 'cursor-pointer hover:bg-[#F2F4F6]/80 active:bg-[#ECEFF3]/80'
                        : 'cursor-default'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[13px] min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-[#191F28] break-words [word-break:keep-all] min-w-0">
                          {item.category}
                        </span>
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold leading-none whitespace-nowrap ${
                            item.window.isCustomConfigured
                              ? 'bg-[#E8F3FF] text-[#1B64DA]'
                              : 'bg-[#ECEFF3] text-[#4E5968]'
                          }`}
                        >
                          {item.window.badgeLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[#4E5968] whitespace-nowrap">
                          <strong className="font-bold text-[#191F28]">
                            {formatWon(item.periodSpent)}
                          </strong>
                          {item.window.showBudgetTarget &&
                            (item.targetBudget > 0 ? (
                              <span className="type-meta">
                                {' '}
                                / {item.window.budgetPrefix}{' '}
                                {formatWon(item.targetBudget)} (
                                <span
                                  className={
                                    item.isOverBudget
                                      ? 'font-bold text-[#F04452]'
                                      : ''
                                  }
                                >
                                  {item.rate}%
                                </span>
                                )
                              </span>
                            ) : (
                              <span className="type-meta">
                                {' '}
                                / {item.window.budgetPrefix} 0원
                                {item.isOverBudget && (
                                  <span className="ml-1 font-bold text-[#F04452]">
                                    초과
                                  </span>
                                )}
                              </span>
                            ))}
                        </span>
                        {hasSubItems && (
                          <ChevronDown
                            className={`w-4 h-4 text-[#8B95A1] shrink-0 transition-transform duration-200 ${
                              isExpanded ? 'rotate-180 text-[#333D4B]' : ''
                            }`}
                          />
                        )}
                      </div>
                    </div>

                    {item.window.showBudgetTarget && (
                      <div className="h-1.5 rounded-full bg-[#E5E8EB] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.isOverBudget ? 'bg-[#F04452]' : 'bg-[#3182F6]'
                          }`}
                          style={{
                            width: `${
                              item.isOverBudget
                                ? 100
                                : Math.min(100, Math.max(0, item.rate))
                            }%`,
                          }}
                        />
                      </div>
                    )}
                  </button>

                  {/* 펼쳐진 2차 및 3차 세부 항목 집행 현황 */}
                  {isExpanded && (
                    <div className="border-t border-[#ECEFF3] bg-white px-3 py-2.5 space-y-2.5">
                      {item.subItems.map((sub) => {
                        const subInteractive =
                          canEditPeriods && !sub.isUnassignedFallback;
                        return (
                          <div key={sub.planKey} className="space-y-1.5">
                            {/* 2차 항목 행 */}
                            <div
                              role={subInteractive ? 'button' : undefined}
                              tabIndex={subInteractive ? 0 : undefined}
                              onClick={
                                subInteractive
                                  ? () => openPeriodSheetForKey(sub.planKey)
                                  : undefined
                              }
                              onKeyDown={
                                subInteractive
                                  ? (e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        openPeriodSheetForKey(sub.planKey);
                                      }
                                    }
                                  : undefined
                              }
                              className={`space-y-1 rounded-xl px-1.5 py-1 -mx-1.5 transition ${
                                subInteractive
                                  ? 'cursor-pointer hover:bg-[#F9FAFB] active:bg-[#F2F4F6]'
                                  : ''
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[12.5px] min-w-0">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`font-semibold break-words [word-break:keep-all] min-w-0 ${
                                      sub.isUnassignedFallback
                                        ? 'text-[#8B95A1]'
                                        : 'text-[#333D4B]'
                                    }`}
                                  >
                                    {sub.subCategory}
                                  </span>
                                  {sub.window.isCustomConfigured && (
                                    <span className="shrink-0 rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#1B64DA] whitespace-nowrap">
                                      {sub.window.badgeLabel}
                                    </span>
                                  )}
                                </div>

                                <span className="text-[12px] text-[#4E5968] shrink-0 whitespace-nowrap">
                                  <strong className="font-bold text-[#191F28]">
                                    {formatWon(sub.periodSpent)}
                                  </strong>
                                  {sub.window.showBudgetTarget &&
                                    (sub.targetBudget > 0 ? (
                                      <span className="text-[#8B95A1]">
                                        {' '}
                                        / {sub.window.budgetPrefix}{' '}
                                        {formatWon(sub.targetBudget)} (
                                        <span
                                          className={
                                            sub.isOverBudget
                                              ? 'font-bold text-[#F04452]'
                                              : ''
                                          }
                                        >
                                          {sub.rate}%
                                        </span>
                                        )
                                      </span>
                                    ) : (
                                      <span className="text-[#8B95A1]">
                                        {' '}
                                        / {sub.window.budgetPrefix} 0원
                                        {sub.isOverBudget && (
                                          <span className="ml-1 font-bold text-[#F04452]">
                                            초과
                                          </span>
                                        )}
                                      </span>
                                    ))}
                                </span>
                              </div>

                              {sub.window.showBudgetTarget && (
                                <div className="h-1 rounded-full bg-[#ECEFF3] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      sub.isOverBudget
                                        ? 'bg-[#F04452]'
                                        : 'bg-[#3182F6]'
                                    }`}
                                    style={{
                                      width: `${
                                        sub.isOverBudget
                                          ? 100
                                          : Math.min(100, Math.max(0, sub.rate))
                                      }%`,
                                    }}
                                  />
                                </div>
                              )}
                            </div>

                            {/* 3차 세부 내역 목록 */}
                            {sub.details.length > 0 && (
                              <div className="ml-2 pl-2.5 border-l-2 border-[#ECEFF3] space-y-1.5">
                                {sub.details.map((detail) => {
                                  const detailInteractive =
                                    canEditPeriods &&
                                    !detail.isUnassignedFallback;
                                  return (
                                    <div
                                      key={detail.planKey}
                                      role={
                                        detailInteractive ? 'button' : undefined
                                      }
                                      tabIndex={
                                        detailInteractive ? 0 : undefined
                                      }
                                      onClick={
                                        detailInteractive
                                          ? () =>
                                              openPeriodSheetForKey(
                                                detail.planKey
                                              )
                                          : undefined
                                      }
                                      onKeyDown={
                                        detailInteractive
                                          ? (e) => {
                                              if (
                                                e.key === 'Enter' ||
                                                e.key === ' '
                                              ) {
                                                e.preventDefault();
                                                openPeriodSheetForKey(
                                                  detail.planKey
                                                );
                                              }
                                            }
                                          : undefined
                                      }
                                      className={`space-y-1 rounded-lg px-1.5 py-0.5 -mx-1.5 transition ${
                                        detailInteractive
                                          ? 'cursor-pointer hover:bg-[#F9FAFB] active:bg-[#F2F4F6]'
                                          : ''
                                      }`}
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[12px] min-w-0">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <span
                                            className={`break-words [word-break:keep-all] min-w-0 ${
                                              detail.isUnassignedFallback
                                                ? 'text-[#8B95A1]'
                                                : 'font-medium text-[#4E5968]'
                                            }`}
                                          >
                                            {detail.detailCategory}
                                          </span>
                                          {detail.window.isCustomConfigured && (
                                            <span className="shrink-0 rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#1B64DA] whitespace-nowrap">
                                              {detail.window.badgeLabel}
                                            </span>
                                          )}
                                        </div>

                                        <span className="text-[11.5px] text-[#4E5968] shrink-0 whitespace-nowrap">
                                          <strong className="font-semibold text-[#191F28]">
                                            {formatWon(detail.periodSpent)}
                                          </strong>
                                          {detail.window.showBudgetTarget &&
                                            (detail.targetBudget > 0 ? (
                                              <span className="text-[#8B95A1]">
                                                {' '}
                                                / {detail.window.budgetPrefix}{' '}
                                                {formatWon(detail.targetBudget)}{' '}
                                                (
                                                <span
                                                  className={
                                                    detail.isOverBudget
                                                      ? 'font-bold text-[#F04452]'
                                                      : ''
                                                  }
                                                >
                                                  {detail.rate}%
                                                </span>
                                                )
                                              </span>
                                            ) : (
                                              <span className="text-[#8B95A1]">
                                                {' '}
                                                / {detail.window.budgetPrefix}{' '}
                                                0원
                                                {detail.isOverBudget && (
                                                  <span className="ml-1 font-bold text-[#F04452]">
                                                    초과
                                                  </span>
                                                )}
                                              </span>
                                            ))}
                                        </span>
                                      </div>

                                      {detail.window.showBudgetTarget && (
                                        <div className="h-1 rounded-full bg-[#F2F4F6] overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${
                                              detail.isOverBudget
                                                ? 'bg-[#F04452]'
                                                : 'bg-[#3182F6]/85'
                                            }`}
                                            style={{
                                              width: `${
                                                detail.isOverBudget
                                                  ? 100
                                                  : Math.min(
                                                      100,
                                                      Math.max(0, detail.rate)
                                                    )
                                              }%`,
                                            }}
                                          />
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ContentZone>

      {/* 5. 일자별 거래 내역 피드 */}
      <ContentZone variant="action" className="space-y-3.5">
        <SectionHeader
          title="거래 내역"
          meta={
            <span className="type-meta rounded-md bg-[#F2F4F6] px-2 py-0.5 font-semibold">
              {filteredTransactions.length}건
            </span>
          }
          action={
            <button
              type="button"
              onClick={onExportCsv}
              className="h-8 px-3 rounded-xl border border-[#E5E8EB] bg-white hover:bg-[#F9FAFB] text-[#333D4B] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>엑셀 저장</span>
            </button>
          }
        />

        {/* 검색창 & 상태 필터 칩 */}
        <div className="space-y-2.5">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="w-4 h-4 text-[#6B7684] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              aria-label="거래 내역 검색"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="내역·분류·목장 검색"
              className="w-full h-10 pl-10 pr-9 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] text-[13.5px] text-[#191F28] placeholder:text-[#6B7684] focus:border-[#3182F6] focus:bg-white focus:outline-none transition"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-[#6B7684] hover:text-[#191F28]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <ResponsiveTabStrip
            variant="pill"
            ariaLabel="거래 유형 필터"
            value={listFilter}
            onChange={setListFilter}
            items={[
              { id: 'all', label: '전체' },
              { id: 'expense', label: '지출' },
              { id: 'income', label: '수입' },
              {
                id: 'missing_receipt',
                label: '영수증 미첨부',
                count: missingReceiptCount,
              },
            ]}
          />
        </div>

        {/* 일자별 내역 리스트 */}
        {groupedByDate.length === 0 ? (
          <EmptyStateCard
            icon={<FileCheck2 className="h-5 w-5" />}
            title="거래 내역이 없습니다"
          />
        ) : (
          <div className="space-y-3">
            {groupedByDate.map((group) => (
              <div key={group.date}>
                <div className="pt-1 pb-1.5 type-meta font-semibold">
                  {formatDateHeader(group.date)}
                </div>

                <div className="divide-y divide-[#F2F4F6]">
                  {group.items.map((tx) => {
                    const iconMeta = getCategoryIconMeta(tx.category, tx.type);
                    const hasReceipt = Boolean(tx.receiptImage);
                    const mokjang = tx.mokjangId
                      ? mokjangMap.get(tx.mokjangId)
                      : undefined;

                    return (
                      <div
                        key={tx.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectTransaction(tx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectTransaction(tx);
                          }
                        }}
                        className="-mx-2 px-2 py-3 flex items-start justify-between gap-2.5 sm:gap-3 rounded-2xl cursor-pointer select-none hover:bg-[#F9FAFB] active:bg-[#F2F4F6] transition"
                      >
                        <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                          <div
                            style={{ backgroundColor: iconMeta.bg }}
                            className="w-9 h-9 rounded-full flex items-center justify-center text-[16px] shrink-0 mt-0.5"
                          >
                            {iconMeta.emoji}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="type-item-title whitespace-pre-wrap break-words [word-break:keep-all]">
                              {tx.title}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-1.5 type-meta">
                              <span className="font-semibold text-[#4E5968]">
                                {tx.category}
                              </span>
                              {tx.subCategory && (
                                <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-semibold text-[#333D4B]">
                                  › {tx.subCategory}
                                </span>
                              )}
                              {tx.detailCategory && (
                                <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-semibold text-[#6B7684]">
                                  › {tx.detailCategory}
                                </span>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{tx.paymentMethod}</span>

                              {mokjang && (
                                <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-semibold text-[#4E5968]">
                                  {mokjang.name.split(' ')[0]} ·{' '}
                                  {tx.mokjangSubType
                                    ? MOKJANG_SUBTYPE_LABELS[tx.mokjangSubType]
                                    : '목장지출'}
                                </span>
                              )}

                              {tx.evidenceNo && hasReceipt && (
                                <span className="rounded-md bg-[#EDF4FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA] tabular-nums">
                                  증빙 {tx.evidenceNo}
                                </span>
                              )}

                              {tx.type === 'expense' && !hasReceipt && (
                                <span className="rounded-md bg-[#FFF0F1] px-1.5 py-0.5 text-[11px] font-semibold text-[#C81E2B] tabular-nums">
                                  {tx.evidenceNo ? `${tx.evidenceNo} ` : ''}영수증 미첨부
                                </span>
                              )}
                            </div>

                            {tx.memo && (
                              <div className="mt-1 text-[12.5px] text-[#4E5968] whitespace-pre-wrap break-words [word-break:keep-all] leading-snug">
                                {tx.memo}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0 pt-0.5">
                          <div
                            className={`text-[15px] font-bold tabular-nums ${
                              tx.type === 'income'
                                ? 'text-[#1B64DA]'
                                : 'text-[#191F28]'
                            }`}
                          >
                            {formatSignedWon(tx.amount, tx.type)}
                          </div>
                          <div className="mt-0.5 type-meta">
                            잔액 {formatWon(tx.runningBalance)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </ContentZone>

      {onUpdateCategoryBudgetPlans && (
        <CategoryBudgetPeriodSheet
          open={isPeriodSheetOpen}
          onClose={() => setIsPeriodSheetOpen(false)}
          yearMonth={yearMonth}
          categories={periodSheetCategories}
          plans={categoryBudgetPlans}
          focusedPlanKey={focusedPeriodPlanKey}
          onSave={onUpdateCategoryBudgetPlans}
          onFlushSync={onFlushSync}
        />
      )}
    </div>
  );
};
