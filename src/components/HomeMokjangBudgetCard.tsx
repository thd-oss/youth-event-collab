import React, { useMemo, useState } from 'react';
import { ArrowRight, Calculator, Wallet } from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../types/domain';
import { useFinanceBridge } from '../finance/useFinanceBridge';
import { formatWon, formatYearMonthKorean } from '../finance/utils/koreanCurrency';
import {
  getMemberEffectiveCapabilities,
  getMemberMokjangAccess,
} from '../utils/permissions';
import { getYearMonthOf, todayPlainDateIso } from '../utils/temporalBridge';
import { BudgetGaugePair } from './UiPrimitives';

interface HomeMokjangBudgetCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onOpenBudgetStatusTab: () => void;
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
  onOpenFinanceMode,
}) => {
  const today = todayPlainDateIso();
  const todayYm = getYearMonthOf(today);
  const termYear = Number(activeTerm.startDate?.slice(0, 4)) || todayYm.year;
  const targetYearMonth =
    todayYm.year === termYear
      ? `${termYear}-${String(todayYm.month).padStart(2, '0')}`
      : `${termYear}-11`;

  const finance = useFinanceBridge(termYear, targetYearMonth);
  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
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
    <section className="@container space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
      {/* 상단 헤더 */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-[min(100%,11rem)] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E8F3FF] text-[#3182F6]"
            >
              <Wallet className="h-3.5 w-3.5" />
            </span>
            <h3 className="text-ko-wrap text-[0.96875rem] font-bold tracking-tight text-[#191F28] @min-[480px]:text-[1rem]">
              {access.canViewAll ? '목장 사역비 현황' : '우리 목장 사역비'}
            </h3>
            <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[0.6875rem] font-bold text-[#4E5968] tabular-nums">
              {formatYearMonthKorean(targetYearMonth)}
            </span>
          </div>
          {subtitleLine && (
            <p className="text-ko-wrap mt-1 text-[0.75rem] font-semibold text-[#6B7684] tabular-nums">
              {subtitleLine}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {caps.canManageFinance && onOpenFinanceMode && (
            <button
              type="button"
              onClick={onOpenFinanceMode}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>회계 모드</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenBudgetStatusTab}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
          >
            <span>규정·내역</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 다중 목장 접근 권한자용 빠른 전환 칩 (JS 문자열 절단 없이 전체 이름 CSS 보존) */}
      {hasMultiChips && (
        <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 @min-[520px]:mx-0 @min-[520px]:flex-wrap @min-[520px]:overflow-visible @min-[520px]:px-0">
          {access.canViewAll && (
            <button
              type="button"
              aria-pressed={effectiveId === 'all'}
              onClick={() => setSelectedId('all')}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.71875rem] font-bold tabular-nums transition focus-visible:outline-offset-[-2px] ${
                effectiveId === 'all'
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              전체 ({access.accessibleMokjangs.length})
            </button>
          )}
          {access.accessibleMokjangs.map((mj) => {
            const active = effectiveId === mj.id;
            return (
              <button
                key={mj.id}
                type="button"
                aria-pressed={active}
                title={mj.name}
                onClick={() => setSelectedId(mj.id)}
                className={`max-w-[9.5rem] shrink-0 truncate whitespace-nowrap rounded-full px-2.5 py-1 text-[0.71875rem] font-semibold transition focus-visible:outline-offset-[-2px] ${
                  active
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                {mj.name}
              </button>
            );
          })}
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
