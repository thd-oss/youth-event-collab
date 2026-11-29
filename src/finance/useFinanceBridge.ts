import { useEffect, useMemo, useState } from 'react';
import { Member, OrgChartConfig } from '../types/domain';
import { MokjangGroup, ProcessedTransaction, Transaction } from './types/finance';
import {
  computeMokjangSummary,
  DEFAULT_FISCAL_YEAR,
  enrichAllTransactionsWithEvidence,
  FINANCE_DATA_CHANGED_EVENT,
  MokjangSpendStat,
  SyncManager,
} from './utils/syncManager';

/**
 * 조직도 편집에서 목장 리더·부리더가 변경될 때 회계 모듈 MokjangGroup의
 * leaderMemberId / assistantMemberIds / leaderName / memberCount 를 일관되게 동기화한다.
 */
export function syncOrgMokjangLeadersToFinance(
  orgChart: OrgChartConfig,
  members: Member[],
  fiscalYear: number = DEFAULT_FISCAL_YEAR
): void {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const currentMokjangs = SyncManager.loadMokjangs(fiscalYear);
  const unitByMokjangId = new Map(
    orgChart.mokjangUnits
      .filter((u) => Boolean(u.mokjangId))
      .map((u) => [u.mokjangId!, u])
  );

  let changed = false;
  const nextMokjangs: MokjangGroup[] = currentMokjangs.map((mj) => {
    const unit = unitByMokjangId.get(mj.id);
    if (!unit) return mj;
    const leader = unit.leaderMemberId
      ? memberById.get(unit.leaderMemberId)
      : undefined;
    const nextAssistants = unit.assistantMemberIds || [];
    const nextLeaderName = leader ? leader.name : mj.leaderName;
    const nextCount =
      typeof unit.memberCount === 'number' && unit.memberCount > 0
        ? unit.memberCount
        : mj.memberCount;

    if (
      mj.leaderMemberId !== unit.leaderMemberId ||
      mj.leaderName !== nextLeaderName ||
      mj.memberCount !== nextCount ||
      JSON.stringify(mj.assistantMemberIds || []) !== JSON.stringify(nextAssistants)
    ) {
      changed = true;
      return {
        ...mj,
        leaderMemberId: unit.leaderMemberId,
        assistantMemberIds: nextAssistants,
        leaderName: nextLeaderName,
        memberCount: nextCount,
      };
    }
    return mj;
  });

  if (changed) {
    SyncManager.saveMokjangs(nextMokjangs, fiscalYear);
  }
}

export interface FinanceBridgeSnapshot {
  fiscalYear: number;
  yearMonth: string;
  mokjangs: MokjangGroup[];
  transactions: Transaction[];
  monthlyProcessed: ProcessedTransaction[];
  annualProcessed: ProcessedTransaction[];
  monthlySummary: ReturnType<typeof computeMokjangSummary>;
  annualSummary: ReturnType<typeof computeMokjangSummary>;
  statByMokjangIdMonthly: Map<string, MokjangSpendStat>;
  statByMokjangIdAnnual: Map<string, MokjangSpendStat>;
  refresh: () => void;
}

/**
 * 협업 허브(홈 · 연간 계획 사역비 현황)와 회계 모듈(SyncManager)을 실시간 연결하는 공유 브릿지 훅.
 * 회계 모드에서 장부나 목장 예산을 수정하면 이벤트로 즉시 재집계된다.
 */
export function useFinanceBridge(
  fiscalYear: number = DEFAULT_FISCAL_YEAR,
  yearMonth: string = `${DEFAULT_FISCAL_YEAR}-11`
): FinanceBridgeSnapshot {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const onChanged = () => setRevision((r) => r + 1);
    window.addEventListener(FINANCE_DATA_CHANGED_EVENT, onChanged);
    window.addEventListener('storage', onChanged);
    return () => {
      window.removeEventListener(FINANCE_DATA_CHANGED_EVENT, onChanged);
      window.removeEventListener('storage', onChanged);
    };
  }, []);

  const { mokjangs, transactions } = useMemo(() => {
    void revision;
    return {
      mokjangs: SyncManager.loadMokjangs(fiscalYear),
      transactions: SyncManager.loadTransactions(fiscalYear),
    };
  }, [fiscalYear, revision]);

  const annualProcessed = useMemo(
    () => enrichAllTransactionsWithEvidence(transactions),
    [transactions]
  );

  const monthlyProcessed = useMemo(
    () => annualProcessed.filter((tx) => tx.date.startsWith(yearMonth)),
    [annualProcessed, yearMonth]
  );

  const monthlySummary = useMemo(
    () => computeMokjangSummary(mokjangs, monthlyProcessed),
    [mokjangs, monthlyProcessed]
  );

  const annualSummary = useMemo(
    () => computeMokjangSummary(mokjangs, annualProcessed),
    [mokjangs, annualProcessed]
  );

  const statByMokjangIdMonthly = useMemo(
    () => new Map(monthlySummary.stats.map((s) => [s.mokjang.id, s])),
    [monthlySummary.stats]
  );

  const statByMokjangIdAnnual = useMemo(
    () => new Map(annualSummary.stats.map((s) => [s.mokjang.id, s])),
    [annualSummary.stats]
  );

  return {
    fiscalYear,
    yearMonth,
    mokjangs,
    transactions,
    monthlyProcessed,
    annualProcessed,
    monthlySummary,
    annualSummary,
    statByMokjangIdMonthly,
    statByMokjangIdAnnual,
    refresh: () => setRevision((r) => r + 1),
  };
}
