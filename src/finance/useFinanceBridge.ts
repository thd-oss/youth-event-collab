import { useEffect, useMemo, useState } from 'react';
import { MokjangGroup, ProcessedTransaction, Transaction } from './types/finance';
import {
  computeMokjangSummary,
  DEFAULT_FISCAL_YEAR,
  enrichAllTransactionsWithEvidence,
  FINANCE_DATA_CHANGED_EVENT,
  MokjangSpendStat,
  SyncManager,
} from './utils/syncManager';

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
