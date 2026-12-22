import React, { useEffect, useMemo, useState } from 'react';
import { BudgetLineItem, MokjangGroup } from '../types/finance';
import { formatNumber, formatWon } from '../utils/koreanCurrency';
import { formatMokjangDisplay } from '../utils/mokjangDisplay';
import { TdsDialog } from './TdsDialog';

type DistributionMode = 'equal' | 'member_proportional';

interface MokjangBudgetImportModalProps {
  open: boolean;
  onClose: () => void;
  mokjangs: MokjangGroup[];
  annualBudgetItems: BudgetLineItem[];
  onApply: (nextMokjangs: MokjangGroup[], summaryText: string) => void;
}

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

function getItemSearchText(item: BudgetLineItem): string {
  return [
    item.category,
    item.subCategory || '',
    item.detailCategory || '',
    item.itemName || '',
  ]
    .join(' ')
    .replace(/\s+/g, '');
}

/** 1,000원 단위(가능 시) 반올림 후 총합 오차 0원으로 목장별 배분 */
function distributeAmountAcrossMokjangs(
  totalAmount: number,
  mokjangs: MokjangGroup[],
  mode: DistributionMode
): number[] {
  const count = mokjangs.length;
  const target = Math.max(0, Math.round(totalAmount));
  if (count === 0) return [];
  if (target === 0) return new Array<number>(count).fill(0);

  const weights =
    mode === 'member_proportional'
      ? mokjangs.map((m) => Math.max(1, Number(m.memberCount) || 1))
      : mokjangs.map(() => 1);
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

  const recommended = useMemo(() => {
    const visit = selectableItems.find((item) => {
      const text = getItemSearchText(item);
      return text.includes('목장') && text.includes('심방');
    });
    const fellowship = selectableItems.find((item) => {
      const text = getItemSearchText(item);
      return (
        text.includes('목장') &&
        (text.includes('회식') || text.includes('모임'))
      );
    });
    return {
      visitationId: visit?.id || '',
      fellowshipId: fellowship?.id || '',
    };
  }, [selectableItems]);

  const [visitationItemId, setVisitationItemId] = useState<string>('');
  const [fellowshipItemId, setFellowshipItemId] = useState<string>('');
  const [distributionMode, setDistributionMode] =
    useState<DistributionMode>('equal');

  useEffect(() => {
    if (!open) return;
    setVisitationItemId(recommended.visitationId);
    setFellowshipItemId(recommended.fellowshipId);
    setDistributionMode('equal');
  }, [open, recommended.visitationId, recommended.fellowshipId]);

  const selectedVisitationItem = useMemo(
    () => selectableItems.find((it) => it.id === visitationItemId) || null,
    [selectableItems, visitationItemId]
  );
  const selectedFellowshipItem = useMemo(
    () => selectableItems.find((it) => it.id === fellowshipItemId) || null,
    [selectableItems, fellowshipItemId]
  );

  const previewRows = useMemo(() => {
    const visitAmounts = selectedVisitationItem
      ? distributeAmountAcrossMokjangs(
          Number(selectedVisitationItem.amount) || 0,
          mokjangs,
          distributionMode
        )
      : null;
    const fellowAmounts = selectedFellowshipItem
      ? distributeAmountAcrossMokjangs(
          Number(selectedFellowshipItem.amount) || 0,
          mokjangs,
          distributionMode
        )
      : null;

    return mokjangs.map((mj, idx) => ({
      mokjang: mj,
      nextVisitation: visitAmounts ? visitAmounts[idx] : mj.visitationBudget,
      nextFellowship: fellowAmounts ? fellowAmounts[idx] : mj.fellowshipBudget,
      visitationChanged: Boolean(visitAmounts),
      fellowshipChanged: Boolean(fellowAmounts),
    }));
  }, [
    mokjangs,
    selectedVisitationItem,
    selectedFellowshipItem,
    distributionMode,
  ]);

  const totals = useMemo(
    () => ({
      nextVisitation: previewRows.reduce((s, r) => s + r.nextVisitation, 0),
      nextFellowship: previewRows.reduce((s, r) => s + r.nextFellowship, 0),
    }),
    [previewRows]
  );

  const canApply =
    mokjangs.length > 0 &&
    Boolean(selectedVisitationItem || selectedFellowshipItem);

  const handleApply = () => {
    if (!canApply) return;
    const nextMokjangs = previewRows.map((row) => ({
      ...row.mokjang,
      visitationBudget: row.nextVisitation,
      fellowshipBudget: row.nextFellowship,
    }));
    const parts: string[] = [];
    if (selectedVisitationItem) {
      parts.push(`심방비 ${formatWon(totals.nextVisitation)}`);
    }
    if (selectedFellowshipItem) {
      parts.push(`회식비 ${formatWon(totals.nextFellowship)}`);
    }
    onApply(
      nextMokjangs,
      `예산안에서 ${parts.join(' · ')}를 ${mokjangs.length}개 목장에 반영했습니다.`
    );
    onClose();
  };

  return (
    <TdsDialog
      open={open}
      onClose={onClose}
      title="예산안에서 목장 예산 불러오기"
      size="wide"
    >
      <div className="space-y-t4">
        <div className="space-y-t3">
          <div>
            <label
              htmlFor="mj-import-visitation"
              className="block text-[12px] font-bold text-ink-secondary mb-t1"
            >
              심방비 항목
            </label>
            <select
              id="mj-import-visitation"
              value={visitationItemId}
              onChange={(e) => setVisitationItemId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-surface-subtle ring-1 ring-inset ring-line text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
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
              className="block text-[12px] font-bold text-ink-secondary mb-t1"
            >
              회식·모임비 항목
            </label>
            <select
              id="mj-import-fellowship"
              value={fellowshipItemId}
              onChange={(e) => setFellowshipItemId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-surface-subtle ring-1 ring-inset ring-line text-[13px] font-semibold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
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
              배분 방식
            </span>
            <div className="grid grid-cols-2 gap-t2">
              <button
                type="button"
                onClick={() => setDistributionMode('equal')}
                className={`h-9 rounded-xl text-[12.5px] font-bold transition ${
                  distributionMode === 'equal'
                    ? 'bg-ink-primary text-white'
                    : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
                }`}
              >
                목장 균등 배분
              </button>
              <button
                type="button"
                onClick={() => setDistributionMode('member_proportional')}
                className={`h-9 rounded-xl text-[12.5px] font-bold transition ${
                  distributionMode === 'member_proportional'
                    ? 'bg-ink-primary text-white'
                    : 'bg-surface-subtle text-ink-secondary ring-1 ring-inset ring-line hover:bg-surface-canvas'
                }`}
              >
                인원수 비례 배분
              </button>
            </div>
          </div>
        </div>

        {/* 미리보기 테이블 */}
        <div className="rounded-2xl ring-1 ring-inset ring-line overflow-hidden">
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-surface-subtle border-b border-line text-ink-secondary">
                <tr>
                  <th className="py-2 px-3 text-left font-bold">목장</th>
                  <th className="py-2 px-3 text-right font-bold">심방비</th>
                  <th className="py-2 px-3 text-right font-bold">회식비</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F2F5] bg-white">
                {previewRows.map((row) => {
                  const display = formatMokjangDisplay(row.mokjang);
                  return (
                    <tr key={row.mokjang.id}>
                      <td className="py-2 px-3 font-semibold text-ink-primary">
                        {display.title}
                        <span className="ml-1 text-[11px] font-medium text-ink-subtle tabular-nums">
                          {row.mokjang.memberCount}명
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                        {row.visitationChanged &&
                        row.nextVisitation !== row.mokjang.visitationBudget ? (
                          <span>
                            <span className="text-ink-subtle line-through mr-1">
                              {formatNumber(row.mokjang.visitationBudget)}
                            </span>
                            <span className="font-bold text-brand-primary">
                              {formatNumber(row.nextVisitation)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-ink-secondary font-medium">
                            {formatNumber(row.nextVisitation)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                        {row.fellowshipChanged &&
                        row.nextFellowship !== row.mokjang.fellowshipBudget ? (
                          <span>
                            <span className="text-ink-subtle line-through mr-1">
                              {formatNumber(row.mokjang.fellowshipBudget)}
                            </span>
                            <span className="font-bold text-[#007A52]">
                              {formatNumber(row.nextFellowship)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-ink-secondary font-medium">
                            {formatNumber(row.nextFellowship)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-surface-subtle border-t border-line font-bold text-ink-primary">
                <tr>
                  <td className="py-2 px-3">합계 ({mokjangs.length}개)</td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {formatWon(totals.nextVisitation)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {formatWon(totals.nextFellowship)}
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
            className="h-10 px-4 rounded-xl bg-surface-canvas text-ink-secondary text-[13px] font-bold hover:bg-line transition"
          >
            취소
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={handleApply}
            className="h-10 px-5 rounded-xl bg-brand-primary text-white text-[13px] font-bold hover:bg-brand-primary-hover disabled:opacity-40 transition"
          >
            적용하기
          </button>
        </div>
      </div>
    </TdsDialog>
  );
};
