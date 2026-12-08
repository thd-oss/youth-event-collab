import React, { useId, useMemo, useState } from 'react';
import {
  BookOpenCheck,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Plus,
  ShieldCheck,
  Trash2,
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
import { ModalActionBar, TdsModal } from './TdsModal';
import {
  BudgetGaugePair,
  ContentZone,
  EmptyStateCard,
  SectionHeader,
  SubGroupHeader,
} from './UiPrimitives';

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
    summary: '',
    settlementDeadlineDays: DEFAULT_EVENT_POST_DAYS,
    clauses: [
      {
        id: 'default_visit',
        category: '심방비',
        title: '식사 · 음료 · 선물',
        detail: '새가족·환우·장기결석·격려 심방 식사·음료 및 선물 구입에 사용합니다.',
      },
      {
        id: 'default_fellow',
        category: '회식·모임비',
        title: '다과 · 모임 식비',
        detail: '정기 목장 모임 다과 및 목장 회식 식비에 사용합니다.',
      },
      {
        id: 'default_receipt',
        category: '증빙·정산',
        title: '영수증 · 참석 메모',
        detail: `지출 후 ${DEFAULT_EVENT_POST_DAYS}일 이내 영수증과 참석 메모를 회계에게 제출합니다.`,
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function getBudgetTone(
  rate: number,
  defaultTone: 'blue' | 'emerald'
): 'blue' | 'emerald' | 'amber' | 'rose' {
  if (rate >= 95) return 'rose';
  if (rate >= 75) return 'amber';
  return defaultTone;
}

export const MinistryBudgetStatusPanel: React.FC<MinistryBudgetStatusPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSavePolicy,
  onOpenFinanceMode,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const policyFormId = `${uid}-policy-form`;
  const summaryInputId = `${uid}-policy-summary`;
  const deadlineInputId = `${uid}-policy-deadline`;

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
    <div className="space-y-3 md:space-y-5">
      {/* ============================================================ */}
      {/* Zone 3 (Reference): 목장 사역비 집행규정 (틴트 참고 아코디언) */}
      {/* ============================================================ */}
      <ContentZone variant="reference" padding="none" className="px-4 py-2 md:px-5 md:py-2.5">
        <div className="flex items-start gap-2">
          <details className="tds-details tds-details-flat min-w-0 flex-1">
            <summary>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <BookOpenCheck
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-[#4E5968]"
                />
                <span className="whitespace-nowrap text-[13.5px] font-bold text-[#333D4B]">
                  집행규정
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-bold text-[#B45309] ring-1 ring-[#FDE68A] tabular-nums">
                  증빙 {policy.settlementDeadlineDays}일 이내
                </span>
                <span className="type-meta shrink-0 whitespace-nowrap text-[11.5px]">
                  조항 {policy.clauses.length}건
                </span>
              </span>
            </summary>

            <div className="space-y-3 border-t border-[#E2E7EE] pt-3 pb-2">
              {policy.summary &&
                policy.summary !==
                  '목장 사역비는 목원 심방과 소그룹 교제를 위해 목장별로 배정되는 예산입니다.' && (
                  <p className="type-prose text-ko-wrap text-[12.5px] text-[#6B7684]">
                    {policy.summary}
                  </p>
                )}

              <div className="grid grid-cols-1 gap-2.5 @min-[520px]:grid-cols-2">
                {policy.clauses.map((clause) => {
                  const tone =
                    CLAUSE_STYLE[clause.category] || CLAUSE_STYLE['공통 원칙'];
                  return (
                    <div
                      key={clause.id}
                      className="min-w-0 rounded-2xl bg-white p-3.5 ring-1 ring-[#E7ECF2]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: tone.bg, color: tone.text }}
                        >
                          {clause.category}
                        </span>
                        <h4 className="text-ko-wrap min-w-0 text-[13.5px] font-bold text-[#191F28]">
                          {clause.title}
                        </h4>
                      </div>
                      <p className="type-prose text-ko-wrap mt-1.5 text-[12.5px]">
                        {clause.detail}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </details>

          {canEditPolicy && (
            <button
              type="button"
              onClick={openPolicyModal}
              aria-label="집행규정 편집"
              className="ui-target-btn mt-1 inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#333D4B] ring-1 ring-[#E2E7EE] transition hover:bg-[#F2F4F6]"
            >
              <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden @min-[420px]:inline">편집</span>
            </button>
          )}
        </div>
      </ContentZone>

      {/* ============================================================ */}
      {/* Zone 4 (Metric): 사역비 현황 & 세부 집행내역                  */}
      {/* ============================================================ */}
      <ContentZone variant="metric" className="space-y-5">
        <div className="flex flex-col gap-3 @min-[600px]:flex-row @min-[600px]:items-center @min-[600px]:justify-between">
          <SectionHeader
            title="사역비"
            badge={
              !access.canViewAll && access.accessibleMokjangs.length > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
                  <ShieldCheck
                    aria-hidden="true"
                    className="h-3 w-3 shrink-0 text-[#3182F6]"
                  />
                  <span>담당</span>
                </span>
              ) : undefined
            }
          />

          <div className="flex flex-wrap items-center gap-2">
            {/* 월별 / 연간 누적 토글 */}
            <div
              role="group"
              aria-label="집계 기간 전환"
              className="inline-flex shrink-0 rounded-xl bg-[#EAEEF2] p-0.5 text-[12px] font-bold"
            >
              <button
                type="button"
                aria-pressed={periodMode === 'monthly'}
                onClick={() => setPeriodMode('monthly')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 transition ${
                  periodMode === 'monthly'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                월별
              </button>
              <button
                type="button"
                aria-pressed={periodMode === 'annual'}
                onClick={() => setPeriodMode('annual')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 transition ${
                  periodMode === 'annual'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                연간
              </button>
            </div>

            {periodMode === 'monthly' && (
              <div className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-[#E5E8EB] bg-[#F7F9FC] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedMonth((m) => (m <= 1 ? 12 : m - 1))}
                  aria-label="이전 달"
                  className="ui-target-btn flex items-center justify-center rounded-lg p-1 text-[#4E5968] hover:bg-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="whitespace-nowrap px-1.5 text-[12px] font-bold text-[#191F28] tabular-nums">
                  {formatYearMonthKorean(yearMonth)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedMonth((m) => (m >= 12 ? 1 : m + 1))}
                  aria-label="다음 달"
                  className="ui-target-btn flex items-center justify-center rounded-lg p-1 text-[#4E5968] hover:bg-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {caps.canManageFinance && onOpenFinanceMode && (
              <button
                type="button"
                onClick={onOpenFinanceMode}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>회계 모드</span>
              </button>
            )}
          </div>
        </div>

        {/* 목장 선택 필터 (2개 이상 접근 가능할 때) */}
        {access.accessibleMokjangs.length > 1 && (
          <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 @min-[540px]:mx-0 @min-[540px]:flex-wrap @min-[540px]:overflow-visible @min-[540px]:px-0">
            {access.canViewAll && (
              <button
                type="button"
                aria-pressed={effectiveMokjangId === 'all'}
                onClick={() => setSelectedMokjangId('all')}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[0.75rem] font-bold tabular-nums transition focus-visible:outline-offset-[-2px] ${
                  effectiveMokjangId === 'all'
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                전체 ({access.accessibleMokjangs.length})
              </button>
            )}
            {access.accessibleMokjangs.map((mj) => {
              const active = effectiveMokjangId === mj.id;
              return (
                <button
                  key={mj.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedMokjangId(mj.id)}
                  className={`max-w-[11rem] shrink-0 truncate whitespace-nowrap rounded-full px-3 py-1.5 text-[0.75rem] font-semibold transition focus-visible:outline-offset-[-2px] ${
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
            icon={<ShieldCheck className="h-5 w-5" />}
            title="조회 가능한 목장이 없습니다"
          />
        ) : (
          <>
            {/* 목장별 예산 요약 (단일 목장은 중첩 박스 제거 + 대형 KPI 히어로 / 다중 목장은 평탄 2열 그리드) */}
            <div
              className={`grid grid-cols-1 gap-3.5 ${
                visibleStats.length > 1 ? '@min-[640px]:grid-cols-2' : ''
              }`}
            >
              {visibleStats.map((st) => {
                const isSingle = visibleStats.length === 1;
                return (
                  <div
                    key={st.mokjang.id}
                    className={`@container min-w-0 space-y-4 ${
                      isSingle
                        ? 'border-t border-[#EFF2F5] pt-4'
                        : 'rounded-2xl bg-[#F8FAFC] p-4'
                    }`}
                  >
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="min-w-[min(100%,11rem)] flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-ko-wrap text-[15px] font-bold tracking-tight text-[#191F28]">
                            {st.mokjang.name}
                          </h4>
                          <button
                            type="button"
                            onClick={() => void handleCopyMokjangSummary(st.mokjang.id)}
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2 py-1 text-[11px] font-semibold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                          >
                            <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>복사</span>
                          </button>
                        </div>
                        <p className="type-meta text-ko-wrap mt-0.5">
                          {(() => {
                            const leaderBase = st.mokjang.leaderName
                              .replace(/\s*목자$/, '')
                              .trim();
                            const leaderAlreadyInName =
                              Boolean(leaderBase) &&
                              st.mokjang.name.includes(leaderBase);
                            return [
                              st.mokjang.leaderName && !leaderAlreadyInName
                                ? st.mokjang.leaderName
                                : null,
                              `${st.mokjang.memberCount}명`,
                              st.mokjang.note || null,
                            ]
                              .filter(Boolean)
                              .join(' · ');
                          })()}
                        </p>
                      </div>

                      <div className="text-left @min-[420px]:text-right">
                        <p className="text-[11px] font-semibold text-[#6B7684]">
                          잔액 · {st.totalRate}%
                        </p>
                        <p
                          className={`type-kpi-value mt-0.5 whitespace-nowrap ${
                            st.totalRemaining < 0 ? 'text-[#C81E2B]' : 'text-[#191F28]'
                          }`}
                        >
                          {formatWon(st.totalRemaining)}
                        </p>
                      </div>
                    </div>

                    {/* 공용 @container 기반 심방비 / 회식·모임비 헤어라인 분할 게이지 */}
                    <div className="border-t border-[#EFF2F5] pt-3.5">
                      <BudgetGaugePair
                        items={[
                          {
                            label: '심방비',
                            spent: st.visitationSpent,
                            budget: st.mokjang.visitationBudget,
                            tone: getBudgetTone(st.visitationRate, 'blue'),
                            formatAmount: formatWon,
                          },
                          {
                            label: '회식·모임비',
                            spent: st.fellowshipSpent,
                            budget: st.mokjang.fellowshipBudget,
                            tone: getBudgetTone(st.fellowshipRate, 'emerald'),
                            formatAmount: formatWon,
                          },
                        ]}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 세부 집행내역 */}
            <div className="space-y-3 border-t border-[#EFF2F5] pt-5">
              <SubGroupHeader
                label="집행내역"
                count={`${visibleTransactions.length}건`}
                tone="default"
                action={
                  <span className="type-meta text-[11.5px]">
                    {periodMode === 'monthly'
                      ? formatYearMonthKorean(yearMonth)
                      : `${termYear}년 전체`}
                  </span>
                }
              />

              {visibleTransactions.length === 0 ? (
                <EmptyStateCard
                  compact
                  title="집행내역이 없습니다"
                  action={
                    periodMode === 'monthly' ? (
                      <button
                        type="button"
                        onClick={() => setPeriodMode('annual')}
                        className="whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2 text-[12px] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
                      >
                        연간 보기
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-[#EFF2F5]">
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
                        className="flex flex-col gap-1.5 bg-white px-3.5 py-3 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="shrink-0 whitespace-nowrap text-[0.71875rem] font-bold text-[#6B7684] tabular-nums">
                              {formatShortDate(tx.date)}
                            </span>
                            <span
                              className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold ${
                                isVisitation
                                  ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                  : 'bg-[#E6F9F1] text-[#007A52]'
                              }`}
                            >
                              {subLabel}
                            </span>
                            {visibleStats.length > 1 && (
                              <span
                                title={mokjangName}
                                className="max-w-[9rem] shrink-0 truncate whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#4E5968]"
                              >
                                {mokjangName}
                              </span>
                            )}
                            <span className="shrink-0 whitespace-nowrap text-[0.6875rem] text-[#8B95A1]">
                              {tx.paymentMethod}
                            </span>
                            {tx.receiptImage ? (
                              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2FBF7] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#007A52]">
                                영수증
                              </span>
                            ) : (
                              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#FFF0F1] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#C81E2B]">
                                미첨부
                              </span>
                            )}
                          </div>
                          <p className="text-ko-wrap text-[0.84375rem] font-bold text-[#191F28]">
                            {tx.title}
                          </p>
                          {tx.memo && (
                            <p className="text-ko-wrap text-[0.75rem] text-[#6B7684]">
                              {tx.memo}
                            </p>
                          )}
                        </div>

                        <div className="shrink-0 text-right">
                          <span className="whitespace-nowrap text-[0.90625rem] font-extrabold text-[#191F28] tabular-nums">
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
      </ContentZone>

      {/* 집행규정 편집 모달 */}
      <TdsModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title="집행규정 편집"
        contextMeta={
          <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[0.6875rem] font-bold text-[#4E5968]">
            {activeTerm.name}
          </span>
        }
        wide
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => setPolicyModalOpen(false)}
                className="rounded-xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[0.8125rem] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
              >
                취소
              </button>
            }
            primary={
              <button
                type="submit"
                form={policyFormId}
                className="rounded-xl bg-[#3182F6] px-5 py-2.5 text-[0.875rem] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                집행규정 저장
              </button>
            }
          />
        }
      >
        <form id={policyFormId} onSubmit={handleSavePolicySubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 @min-[440px]:grid-cols-[minmax(0,1fr)_8.75rem]">
            <div className="min-w-0">
              <label
                htmlFor={summaryInputId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                규정 메모 (선택)
              </label>
              <input
                id={summaryInputId}
                type="text"
                value={draftSummary}
                onChange={(e) => setDraftSummary(e.target.value)}
                placeholder="공통 안내가 필요할 때만 입력"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={deadlineInputId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                증빙 기한 (일)
              </label>
              <input
                id={deadlineInputId}
                type="number"
                min={1}
                max={31}
                value={draftDeadline}
                onChange={(e) => setDraftDeadline(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] font-bold tabular-nums focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.78125rem] font-bold text-[#191F28] tabular-nums">
                세부 조항 ({draftClauses.length})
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
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
              >
                <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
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
                    aria-label={`조항 ${idx + 1} 분류`}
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
                    className="shrink-0 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[0.75rem] font-bold"
                  >
                    {CLAUSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label={`조항 ${idx + 1} 제목`}
                    value={clause.title}
                    onChange={(e) =>
                      setDraftClauses((prev) =>
                        prev.map((c, i) =>
                          i === idx ? { ...c, title: e.target.value } : c
                        )
                      )
                    }
                    placeholder="조항 제목"
                    className="min-w-[min(100%,10rem)] flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.8125rem] font-bold focus:border-[#3182F6]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraftClauses((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label={`조항 ${idx + 1} 삭제`}
                    className="ui-target-btn flex shrink-0 items-center justify-center rounded-lg p-1 text-[#8B95A1] transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  aria-label={`조항 ${idx + 1} 세부 기준`}
                  value={clause.detail}
                  onChange={(e) =>
                    setDraftClauses((prev) =>
                      prev.map((c, i) =>
                        i === idx ? { ...c, detail: e.target.value } : c
                      )
                    )
                  }
                  placeholder="세부 집행 기준"
                  className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[0.78125rem] focus:border-[#3182F6]"
                />
              </div>
            ))}
          </div>
        </form>
      </TdsModal>
    </div>
  );
};
