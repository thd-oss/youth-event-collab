import React, { useEffect, useMemo, useState } from 'react';
import { BudgetLineItem, MokjangGroup } from '../types/finance';
import { formatNumber, formatWon } from '../utils/koreanCurrency';
import {
  buildMokjangAllocationPreview,
  MokjangAllocationSource,
  MokjangApplyMode,
  MokjangDistributionRule,
  recommendMokjangBudgetItems,
} from '../utils/mokjangBudgetAllocator';
import { formatMokjangDisplay } from '../utils/mokjangDisplay';
import { TdsDialog } from './TdsDialog';

interface MokjangBudgetImportModalProps {
  open: boolean;
  onClose: () => void;
  mokjangs: MokjangGroup[];
  annualBudgetItems: BudgetLineItem[];
  onApply: (nextMokjangs: MokjangGroup[], summaryText: string) => void;
}

const DIRECT_RULES: Array<{ id: MokjangDistributionRule; label: string }> = [
  { id: 'per_mokjang', label: '목장당 정액' },
  { id: 'per_member', label: '인당 단가' },
  { id: 'total_equal', label: '총액 균등' },
  { id: 'total_proportional', label: '총액 비례' },
];

const BUDGET_RULES: Array<{
  id: 'total_equal' | 'total_proportional';
  label: string;
}> = [
  { id: 'total_equal', label: '목장 균등' },
  { id: 'total_proportional', label: '인원 비례' },
];

function formatBudgetItemLabel(item: BudgetLineItem): string {
  const name =
    item.detailCategory?.trim() ||
    item.itemName?.trim() ||
    item.subCategory?.trim() ||
    item.category.trim();
  const group = [item.category.trim(), item.subCategory?.trim()]
    .filter(Boolean)
    .join(' · ');
  return group && group !== name ? `${name} (${group})` : name;
}

function parseOptionalDigits(raw: string): number | null {
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;
  return Number(digits);
}

export const MokjangBudgetImportModal: React.FC<
  MokjangBudgetImportModalProps
> = ({ open, onClose, mokjangs, annualBudgetItems, onApply }) => {
  const selectableItems = useMemo(
    () =>
      annualBudgetItems.filter(
        (item) =>
          item.entryType !== 'income' &&
          !item.isTbd &&
          (Number(item.amount) || 0) > 0
      ),
    [annualBudgetItems]
  );

  const recommended = useMemo(
    () => recommendMokjangBudgetItems(selectableItems),
    [selectableItems]
  );

  const [source, setSource] = useState<MokjangAllocationSource>('direct');
  const [directVisitationInput, setDirectVisitationInput] = useState<string>('');
  const [directFellowshipInput, setDirectFellowshipInput] = useState<string>('');
  const [directRule, setDirectRule] =
    useState<MokjangDistributionRule>('per_mokjang');
  const [visitationItemId, setVisitationItemId] = useState<string>('');
  const [fellowshipItemId, setFellowshipItemId] = useState<string>('');
  const [budgetRule, setBudgetRule] = useState<
    'total_equal' | 'total_proportional'
  >('total_equal');
  const [applyMode, setApplyMode] = useState<MokjangApplyMode>('replace');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!open) return;
    const hasRecommended = Boolean(
      recommended.visitationId || recommended.fellowshipId
    );
    setSource(selectableItems.length > 0 && hasRecommended ? 'budget' : 'direct');
    setDirectVisitationInput('');
    setDirectFellowshipInput('');
    setDirectRule('per_mokjang');
    setVisitationItemId(recommended.visitationId);
    setFellowshipItemId(recommended.fellowshipId);
    setBudgetRule('total_equal');
    setApplyMode('replace');
    setSelectedIds(new Set(mokjangs.map((m) => m.id)));
  }, [
    open,
    selectableItems.length,
    recommended.visitationId,
    recommended.fellowshipId,
    mokjangs,
  ]);

  const selectedVisitationItem = useMemo(
    () => selectableItems.find((it) => it.id === visitationItemId) || null,
    [selectableItems, visitationItemId]
  );
  const selectedFellowshipItem = useMemo(
    () => selectableItems.find((it) => it.id === fellowshipItemId) || null,
    [selectableItems, fellowshipItemId]
  );

  const activeVisitationAmount =
    source === 'budget'
      ? selectedVisitationItem
        ? Number(selectedVisitationItem.amount) || 0
        : null
      : parseOptionalDigits(directVisitationInput);

  const activeFellowshipAmount =
    source === 'budget'
      ? selectedFellowshipItem
        ? Number(selectedFellowshipItem.amount) || 0
        : null
      : parseOptionalDigits(directFellowshipInput);

  const activeRule: MokjangDistributionRule =
    source === 'budget' ? budgetRule : directRule;

  const preview = useMemo(
    () =>
      buildMokjangAllocationPreview({
        mokjangs,
        selectedIds,
        visitationAmount: activeVisitationAmount,
        fellowshipAmount: activeFellowshipAmount,
        rule: activeRule,
        applyMode,
      }),
    [
      mokjangs,
      selectedIds,
      activeVisitationAmount,
      activeFellowshipAmount,
      activeRule,
      applyMode,
    ]
  );

  const allSelected =
    mokjangs.length > 0 && preview.selectedCount === mokjangs.length;

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(mokjangs.map((m) => m.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const canApply =
    preview.selectedCount > 0 &&
    (activeVisitationAmount !== null || activeFellowshipAmount !== null);

  const handleApply = () => {
    if (!canApply) return;
    const nextMokjangs = preview.rows.map((row) => ({
      ...row.mokjang,
      visitationBudget: row.nextVisitation,
      fellowshipBudget: row.nextFellowship,
    }));

    const parts: string[] = [];
    if (activeVisitationAmount !== null) {
      parts.push(
        applyMode === 'add'
          ? `심방비 ${formatWon(preview.totalAddedVisitation)} 추가`
          : `심방비 ${formatWon(preview.totalNextVisitation)}`
      );
    }
    if (activeFellowshipAmount !== null) {
      parts.push(
        applyMode === 'add'
          ? `회식비 ${formatWon(preview.totalAddedFellowship)} 추가`
          : `회식비 ${formatWon(preview.totalNextFellowship)}`
      );
    }

    onApply(
      nextMokjangs,
      `${preview.selectedCount}개 목장에 ${parts.join(' · ')} 반영했습니다.`
    );
    onClose();
  };

  return (
    <TdsDialog
      open={open}
      onClose={onClose}
      title="목장 사역비 일괄 배분"
      size="wide"
    >
      <div className="space-y-t4">
        {/* 배분 방식 소스 전환 (연간 예산안 지출 항목 존재 시에만 노출) */}
        {selectableItems.length > 0 && (
          <div className="grid grid-cols-2 gap-t1 rounded-xl bg-surface-recessed p-1">
            <button
              type="button"
              onClick={() => setSource('direct')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-[12.5px] font-bold transition ${
                source === 'direct'
                  ? 'bg-white text-ink-primary shadow-tile'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              직접 배분
            </button>
            <button
              type="button"
              onClick={() => setSource('budget')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-[12.5px] font-bold transition ${
                source === 'budget'
                  ? 'bg-white text-ink-primary shadow-tile'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              예산안 연동
            </button>
          </div>
        )}

        {/* 배분 입력 영역 */}
        {source === 'direct' ? (
          <div className="space-y-t3">
            <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="mj-alloc-direct-visit"
                  className="mb-t1 block text-[12px] font-bold text-ink-secondary"
                >
                  심방비 (원)
                </label>
                <input
                  id="mj-alloc-direct-visit"
                  type="text"
                  inputMode="numeric"
                  placeholder="미적용"
                  value={
                    directVisitationInput
                      ? formatNumber(Number(directVisitationInput))
                      : ''
                  }
                  onChange={(e) =>
                    setDirectVisitationInput(
                      e.target.value.replace(/[^0-9]/g, '')
                    )
                  }
                  className="w-full min-h-[40px] rounded-xl bg-surface-subtle px-3 py-2 text-right text-[13.5px] font-bold tabular-nums text-brand-primary ring-1 ring-inset ring-line focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="mj-alloc-direct-fellow"
                  className="mb-t1 block text-[12px] font-bold text-ink-secondary"
                >
                  회식비 (원)
                </label>
                <input
                  id="mj-alloc-direct-fellow"
                  type="text"
                  inputMode="numeric"
                  placeholder="미적용"
                  value={
                    directFellowshipInput
                      ? formatNumber(Number(directFellowshipInput))
                      : ''
                  }
                  onChange={(e) =>
                    setDirectFellowshipInput(
                      e.target.value.replace(/[^0-9]/g, '')
                    )
                  }
                  className="w-full min-h-[40px] rounded-xl bg-surface-subtle px-3 py-2 text-right text-[13.5px] font-bold tabular-nums text-[#007A52] ring-1 ring-inset ring-line focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
            </div>

            <div className="space-y-t1">
              <span className="block text-[12px] font-bold text-ink-secondary">
                배분 기준
              </span>
              <div className="grid grid-cols-2 gap-t2 sm:grid-cols-4">
                {DIRECT_RULES.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDirectRule(opt.id)}
                    className={`min-h-[36px] rounded-xl px-2 py-1.5 text-[12px] font-bold transition ${
                      directRule === opt.id
                        ? 'bg-ink-primary text-white'
                        : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-t3">
            <div>
              <label
                htmlFor="mj-import-visitation"
                className="mb-t1 block text-[12px] font-bold text-ink-secondary"
              >
                심방비 항목
              </label>
              <select
                id="mj-import-visitation"
                value={visitationItemId}
                onChange={(e) => setVisitationItemId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl bg-surface-subtle px-3 py-2 text-[13px] font-semibold text-ink-primary ring-1 ring-inset ring-line focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="">미적용 (기존 값 유지)</option>
                {selectableItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatBudgetItemLabel(item)} · {formatWon(item.amount)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="mj-import-fellowship"
                className="mb-t1 block text-[12px] font-bold text-ink-secondary"
              >
                회식비 항목
              </label>
              <select
                id="mj-import-fellowship"
                value={fellowshipItemId}
                onChange={(e) => setFellowshipItemId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl bg-surface-subtle px-3 py-2 text-[13px] font-semibold text-ink-primary ring-1 ring-inset ring-line focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="">미적용 (기존 값 유지)</option>
                {selectableItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatBudgetItemLabel(item)} · {formatWon(item.amount)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-t1">
              <span className="block text-[12px] font-bold text-ink-secondary">
                배분 기준
              </span>
              <div className="grid grid-cols-2 gap-t2">
                {BUDGET_RULES.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBudgetRule(opt.id)}
                    className={`min-h-[36px] rounded-xl px-2 py-1.5 text-[12.5px] font-bold transition ${
                      budgetRule === opt.id
                        ? 'bg-ink-primary text-white'
                        : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 반영 방식 */}
        <div className="space-y-t1">
          <span className="block text-[12px] font-bold text-ink-secondary">
            반영 방식
          </span>
          <div className="grid grid-cols-2 gap-t2">
            <button
              type="button"
              onClick={() => setApplyMode('replace')}
              className={`min-h-[36px] rounded-xl px-2 py-1.5 text-[12.5px] font-bold transition ${
                applyMode === 'replace'
                  ? 'bg-brand-soft text-brand-primary ring-1 ring-inset ring-brand-border'
                  : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
              }`}
            >
              덮어쓰기
            </button>
            <button
              type="button"
              onClick={() => setApplyMode('add')}
              className={`min-h-[36px] rounded-xl px-2 py-1.5 text-[12.5px] font-bold transition ${
                applyMode === 'add'
                  ? 'bg-brand-soft text-brand-primary ring-1 ring-inset ring-brand-border'
                  : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
              }`}
            >
              기존에 추가
            </button>
          </div>
        </div>

        {/* 대상 목장 선택 + 미리보기 테이블 */}
        <div className="overflow-hidden rounded-2xl bg-white shadow-tile">
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 border-b border-line bg-surface-subtle text-ink-secondary">
                <tr>
                  <th className="w-9 py-2 pl-3 pr-1 text-center">
                    <input
                      type="checkbox"
                      aria-label="전체 목장 선택"
                      checked={allSelected}
                      onChange={toggleAll}
                      className="h-4 w-4 accent-[#661926]"
                    />
                  </th>
                  <th className="py-2 pr-3 text-left font-bold">목장</th>
                  <th className="px-3 py-2 text-right font-bold">심방비</th>
                  <th className="px-3 py-2 text-right font-bold">회식비</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F2F5] bg-white">
                {preview.rows.map((row) => {
                  const display = formatMokjangDisplay(row.mokjang);
                  return (
                    <tr
                      key={row.mokjang.id}
                      onClick={() => toggleOne(row.mokjang.id)}
                      className={`cursor-pointer transition ${
                        row.included ? 'hover:bg-surface-subtle/60' : 'opacity-50'
                      }`}
                    >
                      <td className="py-2 pl-3 pr-1 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${display.title} 선택`}
                          checked={row.included}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleOne(row.mokjang.id)}
                          className="h-4 w-4 accent-[#661926]"
                        />
                      </td>
                      <td className="py-2 pr-3 font-semibold text-ink-primary">
                        {display.title}
                        <span className="ml-1 text-[11px] font-medium tabular-nums text-ink-subtle">
                          {row.mokjang.memberCount}명
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {row.visitationChanged ? (
                          <span>
                            <span className="mr-1 text-ink-subtle line-through">
                              {formatNumber(row.mokjang.visitationBudget)}
                            </span>
                            <span className="font-bold text-brand-primary">
                              {formatNumber(row.nextVisitation)}
                            </span>
                          </span>
                        ) : (
                          <span className="font-medium text-ink-secondary">
                            {formatNumber(row.nextVisitation)}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {row.fellowshipChanged ? (
                          <span>
                            <span className="mr-1 text-ink-subtle line-through">
                              {formatNumber(row.mokjang.fellowshipBudget)}
                            </span>
                            <span className="font-bold text-[#007A52]">
                              {formatNumber(row.nextFellowship)}
                            </span>
                          </span>
                        ) : (
                          <span className="font-medium text-ink-secondary">
                            {formatNumber(row.nextFellowship)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t border-line bg-surface-subtle font-bold text-ink-primary">
                <tr>
                  <td colSpan={2} className="px-3 py-2 tabular-nums">
                    합계 (선택 {preview.selectedCount}/{mokjangs.length}개)
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatWon(preview.totalNextVisitation)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatWon(preview.totalNextFellowship)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="flex items-center justify-end gap-t2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl bg-surface-canvas px-4 py-2 text-[13px] font-bold text-ink-secondary transition hover:bg-line"
          >
            취소
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={handleApply}
            className="min-h-[40px] rounded-xl bg-brand-primary px-5 py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-40"
          >
            적용하기
          </button>
        </div>
      </div>
    </TdsDialog>
  );
};
