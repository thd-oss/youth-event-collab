import React, { useMemo, useState } from 'react';
import {
  BookOpenCheck,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Plus,
  Receipt,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  AppSnapshot,
  DEFAULT_EVENT_POST_DAYS,
  FiscalTerm,
  Member,
  MinistryBudgetClauseCategory,
  MinistryBudgetPolicy,
  MinistryBudgetPolicyClause,
} from '../types/domain';
import { MOKJANG_SUBTYPE_LABELS } from '../finance/types/finance';
import { useFinanceBridge } from '../finance/useFinanceBridge';
import {
  formatShortDate,
  formatWon,
  formatYearMonthKorean,
} from '../finance/utils/koreanCurrency';
import {
  getMemberEffectiveCapabilities,
  getMemberMokjangAccess,
} from '../utils/permissions';
import { createId } from '../utils/scheduleEngine';
import { getYearMonthOf, todayPlainDateIso } from '../utils/temporalBridge';
import { TdsModal } from './TdsModal';
import { EmptyStateCard } from './UiPrimitives';

interface MinistryBudgetStatusPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSavePolicy: (policy: MinistryBudgetPolicy) => void;
  onOpenFinanceMode?: () => void;
  onToast: (message: string) => void;
}

const CLAUSE_CATEGORIES: MinistryBudgetClauseCategory[] = [
  '심방비',
  '회식·모임비',
  '증빙·정산',
  '공통 원칙',
];

const CLAUSE_STYLE: Record<
  MinistryBudgetClauseCategory,
  { bg: string; text: string }
> = {
  심방비: { bg: '#E8F3FF', text: '#1B64DA' },
  '회식·모임비': { bg: '#E6F9F1', text: '#007A52' },
  '증빙·정산': { bg: '#FEF3C7', text: '#B45309' },
  '공통 원칙': { bg: '#F2F4F6', text: '#4E5968' },
};

function buildDefaultPolicy(termId: string): MinistryBudgetPolicy {
  return {
    termId,
    summary:
      '목장 사역비는 목원 심방과 소그룹 교제를 위해 목장별로 배정되는 예산입니다.',
    settlementDeadlineDays: DEFAULT_EVENT_POST_DAYS,
    clauses: [
      {
        id: 'default_visit',
        category: '심방비',
        title: '심방비 집행 기준',
        detail: '새가족·환우·장기결석·격려 심방 식사·음료 및 선물 구입에 사용합니다.',
      },
      {
        id: 'default_fellow',
        category: '회식·모임비',
        title: '회식·모임비 집행 기준',
        detail: '정기 목장 모임 다과 및 목장 회식 식비에 사용합니다.',
      },
      {
        id: 'default_receipt',
        category: '증빙·정산',
        title: '영수증 제출 기한',
        detail: `지출 후 ${DEFAULT_EVENT_POST_DAYS}일 이내 영수증과 참석 메모를 회계에게 제출합니다.`,
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

export const MinistryBudgetStatusPanel: React.FC<MinistryBudgetStatusPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSavePolicy,
  onOpenFinanceMode,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const todayYm = getYearMonthOf(today);
  const termYear = Number(activeTerm.startDate?.slice(0, 4)) || todayYm.year;
  const defaultMonth = todayYm.year === termYear ? todayYm.month : 11;

  const [periodMode, setPeriodMode] = useState<'monthly' | 'annual'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState<number>(defaultMonth);
  const [selectedMokjangId, setSelectedMokjangId] = useState<string>('auto');

  const yearMonth = `${termYear}-${String(selectedMonth).padStart(2, '0')}`;
  const finance = useFinanceBridge(termYear, yearMonth);

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
  const canEditPolicy = caps.canManageFinance || caps.canManageTerm;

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

  const policy = useMemo(
    () => snapshot.ministryBudgetPolicy || buildDefaultPolicy(activeTerm.id),
    [snapshot.ministryBudgetPolicy, activeTerm.id]
  );

  // 규정 편집 모달 상태
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [draftSummary, setDraftSummary] = useState('');
  const [draftDeadline, setDraftDeadline] = useState<number>(
    DEFAULT_EVENT_POST_DAYS
  );
  const [draftClauses, setDraftClauses] = useState<MinistryBudgetPolicyClause[]>([]);

  const openPolicyModal = () => {
    setDraftSummary(policy.summary);
    setDraftDeadline(policy.settlementDeadlineDays);
    setDraftClauses(policy.clauses.map((c) => ({ ...c })));
    setPolicyModalOpen(true);
  };

  const handleSavePolicySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSavePolicy({
      termId: activeTerm.id,
      summary: draftSummary.trim(),
      settlementDeadlineDays: Math.max(1, Math.min(31, Number(draftDeadline) || 7)),
      clauses: draftClauses.filter((c) => c.title.trim() || c.detail.trim()),
      updatedAt: new Date().toISOString(),
    });
    setPolicyModalOpen(false);
  };

  const activeSummary =
    periodMode === 'monthly' ? finance.monthlySummary : finance.annualSummary;
  const statMap =
    periodMode === 'monthly'
      ? finance.statByMokjangIdMonthly
      : finance.statByMokjangIdAnnual;

  const effectiveMokjangId =
    selectedMokjangId !== 'auto' &&
    (selectedMokjangId === 'all' ||
      access.accessibleMokjangs.some((m) => m.id === selectedMokjangId))
      ? selectedMokjangId
      : access.canViewAll
      ? 'all'
      : access.accessibleMokjangs[0]?.id || 'all';

  const visibleStats = useMemo(() => {
    const allowedIds = new Set(access.accessibleMokjangs.map((m) => m.id));
    const allowedStats = activeSummary.stats.filter((st) =>
      allowedIds.has(st.mokjang.id)
    );
    if (effectiveMokjangId === 'all') return allowedStats;
    return allowedStats.filter((st) => st.mokjang.id === effectiveMokjangId);
  }, [activeSummary.stats, access.accessibleMokjangs, effectiveMokjangId]);

  const visibleTransactions = useMemo(() => {
    return visibleStats
      .flatMap((st) =>
        st.transactions.map((tx) => ({
          tx,
          mokjangName: st.mokjang.name,
        }))
      )
      .sort((a, b) => b.tx.date.localeCompare(a.tx.date));
  }, [visibleStats]);

  const handleCopyMokjangSummary = async (mokjangId: string) => {
    const st = statMap.get(mokjangId);
    if (!st) return;
    const periodLabel =
      periodMode === 'monthly'
        ? formatYearMonthKorean(yearMonth)
        : `${termYear}년 전체`;
    const text = [
      `[${periodLabel} ${st.mokjang.name} 사역비 현황]`,
      `• 심방비: 배정 ${formatWon(st.mokjang.visitationBudget)} / 사용 ${formatWon(st.visitationSpent)} / 잔액 ${formatWon(st.visitationRemaining)}`,
      `• 회식·모임비: 배정 ${formatWon(st.mokjang.fellowshipBudget)} / 사용 ${formatWon(st.fellowshipSpent)} / 잔액 ${formatWon(st.fellowshipRemaining)}`,
      `• 총 잔여 예산: ${formatWon(st.totalRemaining)} (사용률 ${st.totalRate}%)`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      onToast(`${st.mokjang.name} 사역비 현황을 복사했습니다.`);
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  return (
    <div className="space-y-2 md:space-y-4">
      {/* ============================================================ */}
      {/* 1. 목장 사역비 집행규정                                       */}
      {/* ============================================================ */}
      <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpenCheck className="h-4.5 w-4.5 shrink-0 text-[#3182F6]" />
              <h3 className="text-[16px] font-bold tracking-tight text-[#191F28] md:text-[17px]">
                목장 사역비 집행규정
              </h3>
              <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#B45309] tabular-nums">
                증빙 기한 {policy.settlementDeadlineDays}일 이내
              </span>
            </div>
            {policy.summary && (
              <p className="mt-1 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
                {policy.summary}
              </p>
            )}
          </div>

          {canEditPolicy && (
            <button
              type="button"
              onClick={openPolicyModal}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>규정 편집</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {policy.clauses.map((clause) => {
            const tone = CLAUSE_STYLE[clause.category] || CLAUSE_STYLE['공통 원칙'];
            return (
              <div
                key={clause.id}
                className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5"
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="rounded-md px-2 py-0.5 text-[10.5px] font-bold"
                    style={{ backgroundColor: tone.bg, color: tone.text }}
                  >
                    {clause.category}
                  </span>
                  <h4 className="text-[13.5px] font-bold text-[#191F28] break-keep">
                    {clause.title}
                  </h4>
                </div>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#4E5968] break-keep">
                  {clause.detail}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ============================================================ */}
      {/* 2. 목장별 사역비 예산 현황 & 세부 집행내역                     */}
      {/* ============================================================ */}
      <section className="space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Wallet className="h-4.5 w-4.5 shrink-0 text-[#00A870]" />
              <h3 className="text-[16px] font-bold tracking-tight text-[#191F28] md:text-[17px]">
                목장별 사역비 예산 · 세부 집행내역
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
                <ShieldCheck className="h-3 w-3 text-[#3182F6]" />
                {access.canViewAll
                  ? `전체 ${access.accessibleMokjangs.length}개 목장`
                  : access.accessibleMokjangs.length > 0
                  ? '담당 목장 전용'
                  : '권한 미배정'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 월별 / 연간 누적 토글 */}
            <div className="inline-flex rounded-xl bg-[#F2F4F6] p-0.5 text-[12px] font-bold">
              <button
                type="button"
                onClick={() => setPeriodMode('monthly')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  periodMode === 'monthly'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684]'
                }`}
              >
                월별
              </button>
              <button
                type="button"
                onClick={() => setPeriodMode('annual')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  periodMode === 'annual'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684]'
                }`}
              >
                연간 누적
              </button>
            </div>

            {periodMode === 'monthly' && (
              <div className="inline-flex items-center gap-0.5 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedMonth((m) => (m <= 1 ? 12 : m - 1))}
                  aria-label="이전 달"
                  className="rounded-lg p-1 text-[#4E5968] hover:bg-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 text-[12px] font-bold text-[#191F28] tabular-nums">
                  {formatYearMonthKorean(yearMonth)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedMonth((m) => (m >= 12 ? 1 : m + 1))}
                  aria-label="다음 달"
                  className="rounded-lg p-1 text-[#4E5968] hover:bg-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {caps.canManageFinance && onOpenFinanceMode && (
              <button
                type="button"
                onClick={onOpenFinanceMode}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Calculator className="h-3.5 w-3.5" />
                <span>회계 모드에서 관리</span>
              </button>
            )}
          </div>
        </div>

        {/* 목장 선택 필터 (2개 이상 접근 가능할 때) */}
        {access.accessibleMokjangs.length > 1 && (
          <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
            {access.canViewAll && (
              <button
                type="button"
                onClick={() => setSelectedMokjangId('all')}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-bold transition ${
                  effectiveMokjangId === 'all'
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                전체 목장 ({access.accessibleMokjangs.length})
              </button>
            )}
            {access.accessibleMokjangs.map((mj) => {
              const active = effectiveMokjangId === mj.id;
              return (
                <button
                  key={mj.id}
                  type="button"
                  onClick={() => setSelectedMokjangId(mj.id)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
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

        {access.accessibleMokjangs.length === 0 ? (
          <EmptyStateCard
            title="조회 권한이 부여된 목장이 없습니다"
            description="담당 목자·부목자로 조직도에 등록되면 해당 목장의 심방비·회식비 현황과 세부 집행내역이 자동으로 표시됩니다."
          />
        ) : (
          <>
            {/* 목장별 예산 요약 카드 그리드 */}
            <div
              className={`grid grid-cols-1 gap-3 ${
                visibleStats.length > 1 ? 'md:grid-cols-2' : ''
              }`}
            >
              {visibleStats.map((st) => (
                <div
                  key={st.mokjang.id}
                  className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="truncate text-[14.5px] font-bold text-[#191F28]">
                        {st.mokjang.name}
                      </h4>
                      <p className="mt-0.5 text-[12px] text-[#6B7684]">
                        {st.mokjang.leaderName} · {st.mokjang.memberCount}명
                        {st.mokjang.note ? ` · ${st.mokjang.note}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyMokjangSummary(st.mokjang.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] hover:bg-[#F2F4F6]"
                    >
                      <Copy className="h-3 w-3" />
                      <span>요약 복사</span>
                    </button>
                  </div>

                  {/* 심방비 + 회식비 막대 */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-[#F2F4F6]">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-bold text-[#191F28]">심방비</span>
                        <span className="font-bold text-[#1B64DA] tabular-nums">
                          잔액 {formatWon(st.visitationRemaining)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#E5E8EB]">
                        <div
                          className="h-full rounded-full bg-[#3182F6]"
                          style={{
                            width: `${Math.min(100, Math.max(0, st.visitationRate))}%`,
                          }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-[#6B7684] tabular-nums">
                        {formatWon(st.visitationSpent)} / {formatWon(st.mokjang.visitationBudget)}{' '}
                        ({st.visitationRate}%)
                      </p>
                    </div>

                    <div className="rounded-xl bg-white p-2.5 ring-1 ring-[#F2F4F6]">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-bold text-[#191F28]">회식·모임비</span>
                        <span className="font-bold text-[#007A52] tabular-nums">
                          잔액 {formatWon(st.fellowshipRemaining)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#E5E8EB]">
                        <div
                          className="h-full rounded-full bg-[#00A870]"
                          style={{
                            width: `${Math.min(100, Math.max(0, st.fellowshipRate))}%`,
                          }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-[#6B7684] tabular-nums">
                        {formatWon(st.fellowshipSpent)} / {formatWon(st.mokjang.fellowshipBudget)}{' '}
                        ({st.fellowshipRate}%)
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E5E8EB] pt-2 text-[12px] tabular-nums">
                    <span className="font-semibold text-[#6B7684]">
                      집행 {st.transactions.length}건 · 사용률 {st.totalRate}%
                    </span>
                    <span
                      className={`font-extrabold ${
                        st.totalRemaining < 0 ? 'text-[#C81E2B]' : 'text-[#191F28]'
                      }`}
                    >
                      총 잔액 {formatWon(st.totalRemaining)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* 세부 집행내역 */}
            <div className="space-y-2 border-t border-[#F2F4F6] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-[14px] font-bold text-[#191F28]">
                  <Receipt className="h-4 w-4 text-[#3182F6]" />
                  <span>
                    세부 집행내역 ({visibleTransactions.length}건)
                  </span>
                </h4>
                <span className="text-[11.5px] font-medium text-[#8B95A1]">
                  {periodMode === 'monthly'
                    ? formatYearMonthKorean(yearMonth)
                    : `${termYear}년 전체`}
                </span>
              </div>

              {visibleTransactions.length === 0 ? (
                <p className="rounded-2xl bg-[#F7F8FA] px-4 py-6 text-center text-[13px] text-[#8B95A1]">
                  선택한 기간에 기록된 목장 사역비 집행내역이 없습니다.
                </p>
              ) : (
                <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#F2F4F6]">
                  {visibleTransactions.map(({ tx, mokjangName }) => {
                    const isVisitation =
                      tx.mokjangSubType === 'visitation' ||
                      (!tx.mokjangSubType && tx.category.includes('심방'));
                    const subLabel = tx.mokjangSubType
                      ? MOKJANG_SUBTYPE_LABELS[tx.mokjangSubType]
                      : isVisitation
                      ? '심방비'
                      : '회식·모임비';

                    return (
                      <div
                        key={tx.id}
                        className="flex flex-col gap-1.5 bg-white px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11.5px] font-bold text-[#6B7684] tabular-nums">
                              {formatShortDate(tx.date)}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-bold ${
                                isVisitation
                                  ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                  : 'bg-[#E6F9F1] text-[#007A52]'
                              }`}
                            >
                              {subLabel}
                            </span>
                            {visibleStats.length > 1 && (
                              <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4E5968]">
                                {mokjangName.split(' ')[0]}
                              </span>
                            )}
                            <span className="text-[11px] text-[#8B95A1]">
                              {tx.paymentMethod}
                            </span>
                            {tx.receiptImage ? (
                              <span className="rounded-md bg-[#F2FBF7] px-1.5 py-0.5 text-[10px] font-bold text-[#007A52]">
                                영수증 완료
                              </span>
                            ) : (
                              <span className="rounded-md bg-[#FFF0F1] px-1.5 py-0.5 text-[10px] font-bold text-[#C81E2B]">
                                영수증 미첨부
                              </span>
                            )}
                          </div>
                          <p className="text-[13.5px] font-bold text-[#191F28] break-keep">
                            {tx.title}
                          </p>
                          {tx.memo && (
                            <p className="text-[12px] text-[#6B7684] break-keep">
                              {tx.memo}
                            </p>
                          )}
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="text-[14.5px] font-extrabold text-[#191F28] tabular-nums">
                            {formatWon(tx.amount)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* 집행규정 편집 모달 */}
      <TdsModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title="목장 사역비 집행규정 편집"
        subtitle={`${activeTerm.name} 목자·리더 공통 안내 규정`}
        wide
      >
        <form onSubmit={handleSavePolicySubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                규정 요약 안내
              </label>
              <input
                type="text"
                value={draftSummary}
                onChange={(e) => setDraftSummary(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                증빙 기한 (일)
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={draftDeadline}
                onChange={(e) => setDraftDeadline(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-bold text-[#191F28]">
                세부 규정 조항 ({draftClauses.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setDraftClauses((prev) => [
                    ...prev,
                    {
                      id: createId('pol'),
                      category: '공통 원칙',
                      title: '',
                      detail: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA]"
              >
                <Plus className="h-3 w-3" />
                <span>조항 추가</span>
              </button>
            </div>

            {draftClauses.map((clause, idx) => (
              <div
                key={clause.id}
                className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={clause.category}
                    onChange={(e) =>
                      setDraftClauses((prev) =>
                        prev.map((c, i) =>
                          i === idx
                            ? {
                                ...c,
                                category: e.target.value as MinistryBudgetClauseCategory,
                              }
                            : c
                        )
                      )
                    }
                    className="rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12px] font-bold"
                  >
                    {CLAUSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={clause.title}
                    onChange={(e) =>
                      setDraftClauses((prev) =>
                        prev.map((c, i) =>
                          i === idx ? { ...c, title: e.target.value } : c
                        )
                      )
                    }
                    placeholder="조항 제목"
                    className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[13px] font-bold"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraftClauses((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="조항 삭제"
                    className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={clause.detail}
                  onChange={(e) =>
                    setDraftClauses((prev) =>
                      prev.map((c, i) =>
                        i === idx ? { ...c, detail: e.target.value } : c
                      )
                    )
                  }
                  placeholder="세부 집행 기준을 입력하세요"
                  className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px]"
                />
              </div>
            ))}
          </div>

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            집행규정 저장하기
          </button>
        </form>
      </TdsModal>
    </div>
  );
};
