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

interface HomeMokjangBudgetCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onOpenBudgetStatusTab: () => void;
  onOpenFinanceMode?: () => void;
}

function getRateBarColor(rate: number): string {
  if (rate >= 95) return '#F04452';
  if (rate >= 75) return '#F59E0B';
  return '#3182F6';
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

  const displayTitle = selectedStat
    ? selectedStat.mokjang.name
    : `전체 목장 (${access.accessibleMokjangs.length}개)`;

  const visitationBudget = selectedStat
    ? selectedStat.mokjang.visitationBudget
    : finance.monthlySummary.grandVisitationBudget;
  const visitationSpent = selectedStat
    ? selectedStat.visitationSpent
    : finance.monthlySummary.grandVisitationSpent;
  const visitationRemaining = visitationBudget - visitationSpent;
  const visitationRate =
    visitationBudget > 0 ? Math.round((visitationSpent / visitationBudget) * 100) : 0;

  const fellowshipBudget = selectedStat
    ? selectedStat.mokjang.fellowshipBudget
    : finance.monthlySummary.grandFellowshipBudget;
  const fellowshipSpent = selectedStat
    ? selectedStat.fellowshipSpent
    : finance.monthlySummary.grandFellowshipSpent;
  const fellowshipRemaining = fellowshipBudget - fellowshipSpent;
  const fellowshipRate =
    fellowshipBudget > 0 ? Math.round((fellowshipSpent / fellowshipBudget) * 100) : 0;

  const totalBudget = visitationBudget + fellowshipBudget;
  const totalSpent = visitationSpent + fellowshipSpent;
  const totalRemaining = totalBudget - totalSpent;
  const totalRate = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;

  return (
    <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
      {/* 상단 헤더 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E8F3FF] text-[#3182F6]">
              <Wallet className="h-3.5 w-3.5" />
            </span>
            <h3 className="text-[15.5px] font-bold tracking-tight text-[#191F28] md:text-[16px]">
              {access.canViewAll ? '목장 사역비 현황' : '우리 목장 사역비 현황'}
            </h3>
            <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
              {formatYearMonthKorean(targetYearMonth)}
            </span>
          </div>
          <p className="mt-1 text-[12px] font-semibold text-[#6B7684]">
            {displayTitle}
            {selectedStat?.mokjang.leaderName
              ? ` · ${selectedStat.mokjang.leaderName}`
              : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {caps.canManageFinance && onOpenFinanceMode && (
            <button
              type="button"
              onClick={onOpenFinanceMode}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1.5 text-[11.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>회계 모드</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenBudgetStatusTab}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[11.5px] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
          >
            <span>규정·내역</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 다중 목장 접근 권한자용 빠른 전환 칩 */}
      {access.accessibleMokjangs.length > 1 && (
        <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
          {access.canViewAll && (
            <button
              type="button"
              onClick={() => setSelectedId('all')}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold transition ${
                effectiveId === 'all'
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              전체 합계
            </button>
          )}
          {access.accessibleMokjangs.map((mj) => {
            const active = effectiveId === mj.id;
            const shortName = mj.name.split(' ')[0] || mj.name;
            return (
              <button
                key={mj.id}
                type="button"
                onClick={() => setSelectedId(mj.id)}
                className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  active
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                {shortName}
              </button>
            );
          })}
        </div>
      )}

      {/* 총 잔여 가용 예산 요약 */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-2xl bg-[#F7F8FA] px-3.5 py-3">
        <div>
          <p className="text-[11.5px] font-semibold text-[#6B7684]">
            남은 가용 사역비
          </p>
          <p
            className={`mt-0.5 text-[20px] font-extrabold tracking-tight tabular-nums ${
              totalRemaining < 0 ? 'text-[#C81E2B]' : 'text-[#191F28]'
            }`}
          >
            {formatWon(totalRemaining)}
          </p>
        </div>
        <div className="text-right text-[11.5px] text-[#6B7684] tabular-nums">
          <p>
            배정 <strong className="text-[#333D4B]">{formatWon(totalBudget)}</strong>
          </p>
          <p className="mt-0.5">
            사용{' '}
            <strong className="text-[#1B64DA]">
              {formatWon(totalSpent)} ({totalRate}%)
            </strong>
          </p>
        </div>
      </div>

      {/* 심방비 / 회식·모임비 2분할 게이지 */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="font-bold text-[#191F28]">심방비</span>
            <span className="font-bold text-[#1B64DA] tabular-nums">
              잔액 {formatWon(visitationRemaining)}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E5E8EB]">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${Math.min(100, Math.max(0, visitationRate))}%`,
                backgroundColor: getRateBarColor(visitationRate),
              }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#6B7684] tabular-nums">
            <span>사용 {formatWon(visitationSpent)}</span>
            <span>
              배정 {formatWon(visitationBudget)} ({visitationRate}%)
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="font-bold text-[#191F28]">회식·모임비</span>
            <span className="font-bold text-[#007A52] tabular-nums">
              잔액 {formatWon(fellowshipRemaining)}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E5E8EB]">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${Math.min(100, Math.max(0, fellowshipRate))}%`,
                backgroundColor:
                  fellowshipRate >= 95
                    ? '#F04452'
                    : fellowshipRate >= 75
                    ? '#F59E0B'
                    : '#00A870',
              }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#6B7684] tabular-nums">
            <span>사용 {formatWon(fellowshipSpent)}</span>
            <span>
              배정 {formatWon(fellowshipBudget)} ({fellowshipRate}%)
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
