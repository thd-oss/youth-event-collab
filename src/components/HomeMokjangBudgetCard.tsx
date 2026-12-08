import React, { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, Wallet } from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../types/domain';
import { useFinanceBridge } from '../finance/useFinanceBridge';
import { formatWon, formatYearMonthKorean } from '../finance/utils/koreanCurrency';
import { getMemberMokjangAccess } from '../utils/permissions';
import { getYearMonthOf, todayPlainDateIso } from '../utils/temporalBridge';
import { BudgetGaugePair } from './UiPrimitives';

interface HomeMokjangBudgetCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onOpenBudgetStatusTab: () => void;
  /** 하위 호환용(글로벌 상단 스위처로 단일화되어 카드 내 중복 버튼은 노출하지 않음) */
  onOpenFinanceMode?: () => void;
}

function getGaugeTone(
  rate: number,
  defaultTone: 'blue' | 'emerald'
): 'blue' | 'emerald' | 'amber' | 'rose' {
  if (rate >= 95) return 'rose';
  if (rate >= 75) return 'amber';
  return defaultTone;
}

export const HomeMokjangBudgetCard: React.FC<HomeMokjangBudgetCardProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onOpenBudgetStatusTab,
}) => {
  const today = todayPlainDateIso();
  const todayYm = getYearMonthOf(today);
  const termYear = Number(activeTerm.startDate?.slice(0, 4)) || todayYm.year;
  const targetYearMonth =
    todayYm.year === termYear
      ? `${termYear}-${String(todayYm.month).padStart(2, '0')}`
      : `${termYear}-11`;

  const finance = useFinanceBridge(termYear, targetYearMonth);
  const access = useMemo(
    () =>
      getMemberMokjangAccess(
        snapshot,
        activeTerm.id,
        currentMember.id,
        finance.mokjangs
      ),
    [snapshot, activeTerm.id, currentMember.id, finance.mokjangs]
  );

  const [selectedId, setSelectedId] = useState<string>('auto');

  if (access.accessibleMokjangs.length === 0) {
    return null;
  }

  const effectiveId =
    selectedId !== 'auto' &&
    (selectedId === 'all' ||
      access.accessibleMokjangs.some((m) => m.id === selectedId))
      ? selectedId
      : access.canViewAll
      ? 'all'
      : access.accessibleMokjangs[0].id;

  const selectedStat =
    effectiveId !== 'all'
      ? finance.statByMokjangIdMonthly.get(effectiveId)
      : undefined;

  const hasMultiChips = access.accessibleMokjangs.length > 1;
  const subtitleLine = selectedStat
    ? hasMultiChips
      ? selectedStat.mokjang.leaderName
        ? `${selectedStat.mokjang.leaderName} · ${selectedStat.mokjang.memberCount}명`
        : `${selectedStat.mokjang.memberCount}명`
      : `${selectedStat.mokjang.name}${
          selectedStat.mokjang.leaderName
            ? ` · ${selectedStat.mokjang.leaderName}`
            : ''
        }`
    : !hasMultiChips
    ? `전체 ${access.accessibleMokjangs.length}개 목장`
    : '';

  const visitationBudget = selectedStat
    ? selectedStat.mokjang.visitationBudget
    : finance.monthlySummary.grandVisitationBudget;
  const visitationSpent = selectedStat
    ? selectedStat.visitationSpent
    : finance.monthlySummary.grandVisitationSpent;
  const visitationRate =
    visitationBudget > 0 ? Math.round((visitationSpent / visitationBudget) * 100) : 0;

  const fellowshipBudget = selectedStat
    ? selectedStat.mokjang.fellowshipBudget
    : finance.monthlySummary.grandFellowshipBudget;
  const fellowshipSpent = selectedStat
    ? selectedStat.fellowshipSpent
    : finance.monthlySummary.grandFellowshipSpent;
  const fellowshipRate =
    fellowshipBudget > 0 ? Math.round((fellowshipSpent / fellowshipBudget) * 100) : 0;

  const totalBudget = visitationBudget + fellowshipBudget;
  const totalSpent = visitationSpent + fellowshipSpent;
  const totalRemaining = totalBudget - totalSpent;
  const totalRate = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;

  return (
    <section className="@container space-y-2.5 bg-white px-4 py-3.5 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-4">
      {/* 상단 헤더 */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E8F3FF] text-[#3182F6]"
            >
              <Wallet className="h-3.5 w-3.5" />
            </span>
            <h3 className="text-ko-wrap text-[15px] font-bold tracking-tight text-[#191F28]">
              {access.canViewAll ? '목장 사역비' : '우리 목장 사역비'}
            </h3>
            <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
              {formatYearMonthKorean(targetYearMonth)}
            </span>
          </div>
          {subtitleLine && (
            <p className="text-ko-wrap mt-1 text-[12px] font-semibold text-[#6B7684] tabular-nums">
              {subtitleLine}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenBudgetStatusTab}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[#3182F6] touch-manipulation select-none hover:underline"
        >
          <span>규정·내역</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
      </div>

      {/* 다중 목장 접근 권한자용 단일 드롭다운 선택기 */}
      {hasMultiChips && (
        <div className="relative">
          <select
            aria-label="조회할 목장 선택"
            value={effectiveId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="min-h-[40px] w-full appearance-none rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pl-3 pr-9 text-[13px] font-semibold text-[#191F28] outline-none transition-colors duration-150 focus:border-[#3182F6] focus:bg-white"
          >
            {access.canViewAll && (
              <option value="all">
                전체 목장 ({access.accessibleMokjangs.length}개)
              </option>
            )}
            {access.accessibleMokjangs.map((mj) => (
              <option key={mj.id} value={mj.id}>
                {mj.name}
                {mj.leaderName ? ` (${mj.leaderName})` : ''}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-[#6B7684]"
          />
        </div>
      )}

      {/* 총 잔여 예산 요약 */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 rounded-2xl bg-[#F7F8FA] px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-[0.71875rem] font-semibold text-[#6B7684]">
            잔여 사역비
          </p>
          <p
            className={`mt-0.5 whitespace-nowrap text-[clamp(1.125rem,5.5cqi,1.375rem)] font-extrabold tracking-tight tabular-nums ${
              totalRemaining < 0 ? 'text-[#C81E2B]' : 'text-[#191F28]'
            }`}
          >
            {formatWon(totalRemaining)}
          </p>
        </div>
        <div className="space-y-0.5 text-left text-[0.71875rem] text-[#6B7684] tabular-nums @min-[300px]:text-right">
          <p className="whitespace-nowrap">
            배정 <strong className="text-[#333D4B]">{formatWon(totalBudget)}</strong>
          </p>
          <p className="whitespace-nowrap">
            사용{' '}
            <strong className="text-[#1B64DA]">
              {formatWon(totalSpent)} ({totalRate}%)
            </strong>
          </p>
        </div>
      </div>

      {/* 심방비 / 회식·모임비 공용 @container 게이지 */}
      <BudgetGaugePair
        items={[
          {
            label: '심방비',
            spent: visitationSpent,
            budget: visitationBudget,
            tone: getGaugeTone(visitationRate, 'blue'),
            formatAmount: formatWon,
          },
          {
            label: '회식·모임비',
            spent: fellowshipSpent,
            budget: fellowshipBudget,
            tone: getGaugeTone(fellowshipRate, 'emerald'),
            formatAmount: formatWon,
          },
        ]}
      />
    </section>
  );
};
