import React, { useMemo } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { BudgetDocument, BudgetLineItem } from '../types/finance';
import { AnnualChurchSupportSummary } from '../utils/annualBudgetChurchPreset';
import { formatNumber } from '../utils/koreanCurrency';
import { computeAnnualBudgetColumnLayout } from '../utils/printTableColumnSizer';

export interface AnnualBudgetSubGroupView {
  key: string;
  subCategory: string;
  items: BudgetLineItem[];
  subtotal: number;
}

export interface AnnualBudgetGroupView {
  key: string;
  category: string;
  items: BudgetLineItem[];
  subGroups: AnnualBudgetSubGroupView[];
  subtotal: number;
}

interface AnnualBudgetChurchSheetProps {
  fiscalYear: number;
  doc: BudgetDocument;
  incomeGroups: AnnualBudgetGroupView[];
  expenseGroups: AnnualBudgetGroupView[];
  supportSummary: AnnualChurchSupportSummary;
  onChangeDocField: <K extends keyof BudgetDocument>(
    key: K,
    value: BudgetDocument[K]
  ) => void;
  readOnly?: boolean;
  onEditItemFromSheet?: (item: BudgetLineItem) => void;
  onOpenSupportConfig?: () => void;
  onAddBlankExpenseRow?: () => void;
}

/** 사역 열 표시 문자열 조합: 사역명 + (산출식) + (비고) */
function formatMinistryCellText(item: BudgetLineItem): string {
  const nameParts: string[] = [];
  const detail = item.detailCategory?.trim() || '';
  const desc = item.itemName?.trim() || '';
  const sub = item.subCategory?.trim() || '';

  if (detail) {
    nameParts.push(detail);
    if (desc && desc !== detail) nameParts.push(desc);
  } else if (desc) {
    nameParts.push(desc);
  } else if (sub) {
    nameParts.push(sub);
  } else {
    nameParts.push(item.category.trim() || '사역');
  }

  const baseName = nameParts.join(' ');
  const formula = item.formula?.trim() || '';
  const note = item.note?.trim() || '';

  const suffixParts: string[] = [];
  if (formula) {
    const wrapped =
      formula.startsWith('(') && formula.endsWith(')') ? formula : `(${formula})`;
    if (!baseName.includes(formula)) {
      suffixParts.push(wrapped);
    }
  }
  if (note && note !== '추후책정' && !baseName.includes(note)) {
    const wrappedNote =
      note.startsWith('(') && note.endsWith(')') ? note : `(${note})`;
    suffixParts.push(wrappedNote);
  }

  return suffixParts.length > 0
    ? `${baseName} ${suffixParts.join(' ')}`
    : baseName;
}

/** 수입 예산 산출근거 열 표시 문자열 조합: 항목명(2·3차/설명) + (산출식) + (비고) */
function formatIncomeBasisText(item: BudgetLineItem): string {
  const cat = item.category?.trim() || '';
  const sub = item.subCategory?.trim() || '';
  const detail = item.detailCategory?.trim() || '';
  const desc = item.itemName?.trim() || '';

  const nameParts: string[] = [];
  if (sub && sub !== cat) {
    nameParts.push(sub);
  }
  if (detail && detail !== sub && detail !== cat) {
    nameParts.push(detail);
  }
  if (desc && desc !== detail && desc !== sub && desc !== cat) {
    nameParts.push(desc);
  }

  const label = nameParts.join(' ');
  const formula = item.formula?.trim() || '';
  const note = item.note?.trim() || '';

  const suffixParts: string[] = [];
  if (formula) {
    if (!label) {
      suffixParts.push(formula);
    } else if (!label.includes(formula)) {
      const wrapped =
        formula.startsWith('(') && formula.endsWith(')')
          ? formula
          : `(${formula})`;
      suffixParts.push(wrapped);
    }
  }
  if (note && note !== '추후책정' && !label.includes(note)) {
    const wrappedNote =
      note.startsWith('(') && note.endsWith(')') ? note : `(${note})`;
    suffixParts.push(wrappedNote);
  }

  if (label && suffixParts.length > 0) {
    return `${label} ${suffixParts.join(' ')}`;
  }
  if (label) return label;
  if (suffixParts.length > 0) return suffixParts.join(' ');
  return item.amount > 0 ? formatNumber(item.amount) : '-';
}

/** 1차 구분 내 동일 2차 세목(subCategory) 항목을 첫 등장 순서대로 묶어 항목 셀을 1회만 병합 표시 */
function groupItemsByDisplayedSubCategory(
  items: BudgetLineItem[]
): Array<{ subLabel: string; items: BudgetLineItem[] }> {
  const map = new Map<string, BudgetLineItem[]>();
  for (const item of items) {
    const subLabel = item.subCategory?.trim() || '';
    const list = map.get(subLabel);
    if (list) {
      list.push(item);
    } else {
      map.set(subLabel, [item]);
    }
  }
  return Array.from(map.entries()).map(([subLabel, bucketItems]) => ({
    subLabel,
    items: bucketItems,
  }));
}

/**
 * 등주교회 청년부 공식 연간 회계 예산(안) A4 1페이지 공문서 양식.
 * - 우측 상단 2칸 결재란(회계 | 부장)
 * - 표 1: 수입 예산 (전년도 이월 금액 · 찬조금 · 회비 + 우측 총합 세로병합)
 * - 표 2: 지출 예산 5열 병합표 (구분 · 항목 · 사역 · 예산(안) · 예산총합 + 하단 총예산)
 * - 표 3: 교회 지원 요청 금액 (수련회 지원 · 월별 사역 지원 · 총합 지원요청금액 · 입금계좌)
 */
export const AnnualBudgetChurchSheet: React.FC<
  AnnualBudgetChurchSheetProps
> = ({
  fiscalYear,
  doc,
  incomeGroups,
  expenseGroups,
  supportSummary,
  onChangeDocField,
  readOnly = false,
  onEditItemFromSheet,
  onOpenSupportConfig,
  onAddBlankExpenseRow,
}) => {
  const effectiveEditItem = readOnly ? undefined : onEditItemFromSheet;
  const effectiveOpenSupportConfig = readOnly ? undefined : onOpenSupportConfig;
  const effectiveAddBlankExpenseRow = readOnly ? undefined : onAddBlankExpenseRow;
  const totalIncomeRowCount = incomeGroups.reduce(
    (sum, g) => sum + g.items.length,
    0
  );
  const plan = doc.churchSupportPlan || {};
  const retreatNoteText =
    plan.retreatNoteOverride?.trim() ||
    supportSummary.autoRetreatLines.join('\n');
  const monthlyNoteText =
    plan.monthlyNoteOverride?.trim() || supportSummary.autoMonthlyNote;

  const accountLine = [
    doc.bankName?.trim(),
    doc.accountNumber?.trim(),
    doc.accountHolder?.trim() ? `<예금주:${doc.accountHolder.trim()}>` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const { table4Cols, table5Cols } = useMemo(() => {
    const incomeCategories = incomeGroups.map(
      (g) => g.category || g.items[0]?.subCategory || '수입'
    );
    const expenseCategories = expenseGroups.map((g) => g.category);
    const expenseSubCategories = expenseGroups.flatMap((g) =>
      g.items.map((it) => it.subCategory?.trim() || '').filter(Boolean)
    );
    const individualAmountTexts = [
      ...incomeGroups.flatMap((g) =>
        g.items.map((it) => (it.isTbd ? '추후책정' : formatNumber(it.amount)))
      ),
      ...expenseGroups.flatMap((g) =>
        g.items.map((it) => (it.isTbd ? '추후책정' : formatNumber(it.amount)))
      ),
      formatNumber(supportSummary.retreatSupport),
      formatNumber(supportSummary.monthlySupport),
    ];
    const totalAmountTexts = [
      formatNumber(supportSummary.totalIncome),
      ...expenseGroups.map((g) => formatNumber(g.subtotal)),
      formatNumber(supportSummary.totalExpense),
      formatNumber(supportSummary.totalSupportRequest),
    ];
    return computeAnnualBudgetColumnLayout({
      incomeCategories,
      expenseCategories,
      expenseSubCategories,
      individualAmountTexts,
      totalAmountTexts,
    });
  }, [incomeGroups, expenseGroups, supportSummary]);

  return (
    <article
      aria-label="청년부 회계 예산(안) A4 공문서"
      className="a4-page a4-page-flow bg-white text-[#111111] flex flex-col justify-start"
    >
      {/* 1. 우측 상단 2칸 결재란 + 문서 타이틀 */}
      <div className="flex flex-col print-avoid-break">
        <div className="flex justify-end">
          <table className="border-collapse border-[1.5px] border-[#111111] text-center table-fixed w-[148px]">
            <tbody>
              <tr>
                <th className="border border-[#111111] py-[2px] px-1.5 print-type-subhead text-[#111111] w-1/2">
                  {supportSummary.approvalRoles[0]}
                </th>
                <th className="border border-[#111111] py-[2px] px-1.5 print-type-subhead text-[#111111] w-1/2">
                  {supportSummary.approvalRoles[1]}
                </th>
              </tr>
              <tr>
                <td className="border border-[#111111] h-[36px]" />
                <td className="border border-[#111111] h-[36px]" />
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-1 mb-1.5 flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0 flex-1 flex-wrap">
            {readOnly ? (
              <span className="print-type-title text-[#111111]">
                {doc.title || `${fiscalYear} 청년부 회계 예산(안)`}
              </span>
            ) : (
              <span className="relative inline-grid items-center max-w-full">
                <span
                  aria-hidden="true"
                  className="col-start-1 row-start-1 invisible whitespace-pre print-type-title px-1"
                >
                  {doc.title || `${fiscalYear} 청년부 회계 예산(안)`}
                </span>
                <input
                  type="text"
                  size={1}
                  aria-label="예산안 문서 제목"
                  value={doc.title || `${fiscalYear} 청년부 회계 예산(안)`}
                  onChange={(e) => onChangeDocField('title', e.target.value)}
                  className="col-start-1 row-start-1 w-full min-w-0 bg-transparent print-type-title text-[#111111] focus:bg-[#F9FAFB] focus:outline-none rounded px-1 -ml-1 print:hidden"
                />
                <span className="hidden print:inline col-start-1 row-start-1 print-type-title text-[#111111]">
                  {doc.title || `${fiscalYear} 청년부 회계 예산(안)`}
                </span>
              </span>
            )}
            <span className="print-type-body font-bold text-[#111111] whitespace-nowrap shrink-0">
              (단위-원)
            </span>
          </div>

          {!readOnly && (effectiveOpenSupportConfig || effectiveAddBlankExpenseRow) && (
            <div className="no-print flex items-center gap-1.5 shrink-0">
              {effectiveOpenSupportConfig && (
                <button
                  type="button"
                  onClick={effectiveOpenSupportConfig}
                  className="px-2.5 py-1 rounded-full bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#333D4B] text-[11.5px] font-semibold inline-flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" />
                  <span>결재·지원금·계좌 설정</span>
                </button>
              )}
              {effectiveAddBlankExpenseRow && (
                <button
                  type="button"
                  onClick={effectiveAddBlankExpenseRow}
                  className="px-2.5 py-1 rounded-full bg-brand-soft hover:bg-brand-border/60 text-brand-primary text-[11.5px] font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>행 추가</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. 표 1 — 수입 예산 */}
      <table className="print-table print-type-body print-avoid-break border-[1.5px] border-[#111111] tabular-nums">
        <colgroup>
          <col style={{ width: table4Cols[0] }} />
          <col style={{ width: table4Cols[1] }} />
          <col style={{ width: table4Cols[2] }} />
          <col style={{ width: table4Cols[3] }} />
        </colgroup>
        <thead>
          <tr className="bg-[#D9E1F2]">
            <th
              colSpan={4}
              className="border border-[#111111] py-[3px] px-1.5 text-center print-type-section text-[#111111]"
            >
              수입 예산
            </th>
          </tr>
        </thead>
        <tbody className="print-table-group">
          {totalIncomeRowCount === 0 ? (
            <tr className="bg-[#EEF2FA]">
              <td
                colSpan={3}
                className="border border-[#111111] py-1.5 px-1.5 text-center text-[#6B7684]"
              >
                등록된 수입 예산 항목이 없습니다
              </td>
              <td className="border border-[#111111] py-1.5 px-1.5 text-right print-type-subhead text-[#111111] whitespace-nowrap">
                0
              </td>
            </tr>
          ) : (
            (() => {
              let globalIncomeRowIdx = 0;
              return incomeGroups.map((group) =>
                group.items.map((item, itemIdxInGroup) => {
                  const isFirstOfTable = globalIncomeRowIdx === 0;
                  const isFirstOfGroup = itemIdxInGroup === 0;
                  globalIncomeRowIdx += 1;

                  return (
                    <tr
                      key={item.id}
                      onClick={
                        effectiveEditItem
                          ? () => effectiveEditItem(item)
                          : undefined
                      }
                      className={`bg-[#EEF2FA] ${
                        effectiveEditItem
                          ? 'cursor-pointer hover:bg-[#E1E8F7] transition-colors'
                          : ''
                      }`}
                    >
                      {isFirstOfGroup && (
                        <td
                          rowSpan={group.items.length}
                          className="border border-[#111111] py-[2px] px-1.5 text-center font-semibold text-[#111111] align-middle break-keep"
                        >
                          {group.category || item.subCategory || '수입'}
                        </td>
                      )}
                      <td className="border border-[#111111] py-[2px] px-1.5 text-center text-[#111111] break-words [word-break:keep-all]">
                        {formatIncomeBasisText(item)}
                      </td>
                      <td className="border border-[#111111] py-[2px] px-1.5 text-right text-[#111111] whitespace-nowrap">
                        {item.isTbd ? '추후책정' : formatNumber(item.amount)}
                      </td>
                      {isFirstOfTable && (
                        <td
                          rowSpan={totalIncomeRowCount}
                          className="border border-[#111111] py-[2px] px-1.5 text-right print-type-subhead text-[#111111] align-middle whitespace-nowrap"
                        >
                          {formatNumber(supportSummary.totalIncome)}
                        </td>
                      )}
                    </tr>
                  );
                })
              );
            })()
          )}
        </tbody>
      </table>

      {/* 3. 표 2 — 지출 예산 5열 세로병합표 (다중 페이지 시 thead 반복 + 1차 구분별 tbody 보호) */}
      <table className="print-table print-type-body mt-1.5 border-[1.5px] border-[#111111] tabular-nums">
        <colgroup>
          <col style={{ width: table5Cols[0] }} />
          <col style={{ width: table5Cols[1] }} />
          <col style={{ width: table5Cols[2] }} />
          <col style={{ width: table5Cols[3] }} />
          <col style={{ width: table5Cols[4] }} />
        </colgroup>
        <thead>
          <tr className="bg-[#D9D9D9]">
            <th className="border border-[#111111] py-[3px] px-1 text-center print-type-subhead text-[#111111]">
              구분
            </th>
            <th className="border border-[#111111] py-[3px] px-1 text-center print-type-subhead text-[#111111]">
              항목
            </th>
            <th className="border border-[#111111] py-[3px] px-1.5 text-center print-type-subhead text-[#111111]">
              사역
            </th>
            <th className="border border-[#111111] py-[3px] px-1 text-center print-type-subhead text-[#111111]">
              예산(안)
            </th>
            <th className="border border-[#111111] py-[3px] px-1 text-center print-type-subhead text-[#111111]">
              예산총합
            </th>
          </tr>
        </thead>
        {expenseGroups.length === 0 ? (
          <tbody>
            <tr>
              <td
                colSpan={5}
                className="border border-[#111111] py-4 px-2 text-center text-[#6B7684]"
              >
                등록된 지출 예산 항목이 없습니다
              </td>
            </tr>
          </tbody>
        ) : (
          expenseGroups.map((group, groupIdx) => {
            const mergedSubBuckets = groupItemsByDisplayedSubCategory(
              group.items
            );
            const groupRowCount = group.items.length;
            const isAllTbd =
              group.subtotal === 0 &&
              group.items.every((it) => it.isTbd || it.amount === 0);
            let renderedInGroup = 0;

            return (
              <tbody key={group.key} className="print-table-group">
                {mergedSubBuckets.map((subBucket) => {
                  const subRowCount = subBucket.items.length;

                  return subBucket.items.map((item, itemIdxInSub) => {
                    const isFirstOfGroup = renderedInGroup === 0;
                    const isFirstOfSub = itemIdxInSub === 0;
                    renderedInGroup += 1;

                    const groupTopBorder =
                      isFirstOfGroup && groupIdx > 0
                        ? 'border-t-[1.5px] border-t-[#111111]'
                        : '';

                    return (
                      <tr
                        key={item.id}
                        onClick={
                          effectiveEditItem
                            ? () => effectiveEditItem(item)
                            : undefined
                        }
                        className={
                          effectiveEditItem
                            ? 'cursor-pointer hover:bg-[#F7FAFF] transition-colors'
                            : ''
                        }
                      >
                        {isFirstOfGroup && (
                          <td
                            rowSpan={groupRowCount}
                            className={`border border-[#111111] ${groupTopBorder} py-[2px] px-1 text-center font-bold text-[#111111] align-middle break-keep`}
                          >
                            {group.category}
                          </td>
                        )}

                        {isFirstOfSub && (
                          <td
                            rowSpan={subRowCount}
                            className={`border border-[#111111] ${groupTopBorder} py-[2px] px-1 text-center font-semibold text-[#111111] align-middle break-keep`}
                          >
                            {subBucket.subLabel}
                          </td>
                        )}

                        <td
                          className={`border border-[#111111] ${groupTopBorder} py-[2px] px-1.5 text-left text-[#111111] break-words [word-break:keep-all]`}
                        >
                          {formatMinistryCellText(item)}
                        </td>

                        <td
                          className={`border border-[#111111] ${groupTopBorder} py-[2px] px-1.5 whitespace-nowrap ${
                            item.isTbd
                              ? 'text-center text-[#111111]'
                              : 'text-right text-[#111111]'
                          }`}
                        >
                          {item.isTbd ? '추후책정' : formatNumber(item.amount)}
                        </td>

                        {isFirstOfGroup && (
                          <td
                            rowSpan={groupRowCount}
                            className={`border border-[#111111] ${groupTopBorder} py-[2px] px-1.5 text-right print-type-subhead text-[#111111] align-middle whitespace-nowrap`}
                          >
                            {isAllTbd ? '-' : formatNumber(group.subtotal)}
                          </td>
                        )}
                      </tr>
                    );
                  });
                })}
              </tbody>
            );
          })
        )}

        {/* 총예산 행 (표 맨 끝 1회만 출력) */}
        <tbody className="print-table-group">
          <tr className="bg-[#D9D9D9] border-t-[1.5px] border-[#111111]">
            <td
              colSpan={2}
              className="border border-[#111111] py-[3.5px] px-1.5 text-center print-type-section text-[#111111]"
            >
              총예산
            </td>
            <td
              colSpan={3}
              className="border border-[#111111] py-[3.5px] px-2 text-right print-type-section text-[#111111] whitespace-nowrap"
            >
              {formatNumber(supportSummary.totalExpense)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* 4. 표 3 — 교회 지원 요청 금액 (통째로 페이지 넘김 보호) */}
      <table className="print-table print-type-body print-avoid-break mt-1.5 border-[1.5px] border-[#111111] tabular-nums">
        <colgroup>
          <col style={{ width: table4Cols[0] }} />
          <col style={{ width: table4Cols[1] }} />
          <col style={{ width: table4Cols[2] }} />
          <col style={{ width: table4Cols[3] }} />
        </colgroup>
        <thead>
          <tr className="bg-[#D9D9D9]">
            <th
              colSpan={4}
              className="relative border border-[#111111] py-[3px] px-1.5 text-center print-type-section text-[#111111]"
            >
              <span>교회 지원 요청 금액</span>
              {effectiveOpenSupportConfig && (
                <button
                  type="button"
                  onClick={effectiveOpenSupportConfig}
                  className="no-print absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-full bg-white/90 hover:bg-white px-2 py-0.5 text-[10.5px] font-bold text-brand-primary ring-1 ring-inset ring-brand-primary/25 transition-colors"
                >
                  <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>편집</span>
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody className="print-table-group">
          <tr
            onClick={effectiveOpenSupportConfig}
            className={
              effectiveOpenSupportConfig
                ? 'group cursor-pointer hover:bg-[#F7FAFF] transition-colors'
                : ''
            }
          >
            <td className="border border-[#111111] py-[3px] px-1.5 text-center font-bold text-[#111111] align-middle">
              수련회 지원
            </td>
            <td className="relative border border-[#111111] py-[3px] px-1.5 text-center text-[#111111] whitespace-pre-line break-words [word-break:keep-all] align-middle">
              {retreatNoteText || '-'}
              {effectiveOpenSupportConfig && (
                <Pencil
                  aria-hidden="true"
                  className="no-print pointer-events-none absolute right-1.5 top-1.5 w-3 h-3 text-ink-subtle/70 group-hover:text-brand-primary transition-colors"
                />
              )}
            </td>
            <td className="border border-[#111111] py-[3px] px-1.5 text-right text-[#111111] align-middle whitespace-nowrap">
              {formatNumber(supportSummary.retreatSupport)}
            </td>
            <td
              rowSpan={2}
              className="border border-[#111111] py-[3px] px-1.5 text-right print-type-subhead text-[#111111] align-middle whitespace-nowrap"
            >
              {formatNumber(supportSummary.totalSupportRequest)}
            </td>
          </tr>

          <tr
            onClick={effectiveOpenSupportConfig}
            className={
              effectiveOpenSupportConfig
                ? 'group cursor-pointer hover:bg-[#F7FAFF] transition-colors'
                : ''
            }
          >
            <td className="border border-[#111111] py-[3px] px-1.5 text-center font-bold text-[#111111] align-middle">
              월별 사역 지원
            </td>
            <td className="relative border border-[#111111] py-[3px] px-1.5 text-center text-[#111111] whitespace-pre-line break-words [word-break:keep-all] align-middle">
              {monthlyNoteText || '-'}
              {effectiveOpenSupportConfig && (
                <Pencil
                  aria-hidden="true"
                  className="no-print pointer-events-none absolute right-1.5 top-1.5 w-3 h-3 text-ink-subtle/70 group-hover:text-brand-primary transition-colors"
                />
              )}
            </td>
            <td className="border border-[#111111] py-[3px] px-1.5 text-right text-[#111111] align-middle whitespace-nowrap">
              {formatNumber(supportSummary.monthlySupport)}
            </td>
          </tr>

          <tr className="bg-[#D9D9D9] border-t-[1.5px] border-[#111111]">
            <td className="border border-[#111111] py-[3.5px] px-1.5 text-center print-type-subhead leading-tight text-[#111111]">
              총합
              <br />
              지원요청금액
            </td>
            <td
              colSpan={3}
              className="border border-[#111111] py-[3.5px] px-2 text-right print-type-section text-[#111111] align-middle whitespace-nowrap"
            >
              {formatNumber(supportSummary.totalSupportRequest)}
            </td>
          </tr>

          <tr
            onClick={effectiveOpenSupportConfig}
            className={`bg-[#D9D9D9] border-t border-[#111111] ${
              effectiveOpenSupportConfig ? 'cursor-pointer hover:bg-[#CFD3D9]' : ''
            }`}
          >
            <td colSpan={4} className="border border-[#111111] py-[4px] px-2 text-center">
              <div className="print-type-body font-semibold text-[#111111]">
                총계 {formatNumber(supportSummary.totalSupportRequest)} - 수련회{' '}
                {formatNumber(supportSummary.retreatSupport)} ={' '}
                {formatNumber(supportSummary.monthlySupport)}원
              </div>
              <div className="mt-1 print-type-subhead text-[#111111]">
                월 지원금 입금계좌{' '}
                {accountLine ? (
                  <span>{accountLine}</span>
                ) : (
                  <span className="no-print font-normal text-[#6B7684]">
                    (계좌 미입력)
                  </span>
                )}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  );
};
