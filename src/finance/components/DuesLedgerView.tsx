import React, { useId, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Copy,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  ActionOverflowMenu,
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
} from '../../components/UiPrimitives';
import {
  DuesEntry,
  DuesLedgerState,
  PaymentMethod,
  TransactionType,
} from '../types/finance';
import { computeDuesLedgerSummary } from '../utils/syncManager';
import { TdsDialog } from './TdsDialog';

interface DuesLedgerViewProps {
  fiscalYear: number;
  yearMonth: string;
  duesLedger: DuesLedgerState;
  onUpdateDuesLedger: (next: DuesLedgerState) => void;
  onToast?: (message: string) => void;
}

const PAYMENT_METHODS: PaymentMethod[] = [
  '계좌이체',
  '체크카드',
  '현금',
  '개인선결제(청구)',
];

const QUICK_AMOUNT_CHIPS = [10000, 30000, 50000, 100000];

const QUICK_TITLE_PRESETS: Record<TransactionType, string[]> = {
  income: ['정기회비 입금', '신입 회비 입금', '특별 찬조'],
  expense: ['경조사비', '생일기념주간 간식', '축하 케이크·선물'],
};

function formatWon(amount: number): string {
  return `${Math.round(amount).toLocaleString('ko-KR')}원`;
}

function formatYearMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  return `${y}년 ${Number(m)}월`;
}

export const DuesLedgerView: React.FC<DuesLedgerViewProps> = ({
  fiscalYear,
  yearMonth,
  duesLedger,
  onUpdateDuesLedger,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const [scope, setScope] = useState<'monthly' | 'annual'>('monthly');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // 입출금 추가/편집 모달 상태
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [fType, setFType] = useState<TransactionType>('income');
  const [fDate, setFDate] = useState('');
  const [fAmount, setFAmount] = useState('');
  const [fTitle, setFTitle] = useState('');
  const [fCounterparty, setFCounterparty] = useState('');
  const [fPaymentMethod, setFPaymentMethod] = useState<PaymentMethod>('계좌이체');
  const [fMemo, setFMemo] = useState('');

  // 기초 이월금 편집 모달 상태
  const [carryoverModalOpen, setCarryoverModalOpen] = useState(false);
  const [fCarryover, setFCarryover] = useState('');

  const summary = useMemo(
    () =>
      computeDuesLedgerSummary(
        duesLedger,
        scope === 'monthly' ? yearMonth : undefined
      ),
    [duesLedger, scope, yearMonth]
  );

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...summary.filteredProcessed]
      .reverse() // 최신 내역이 위로 오도록 표시 (runningBalance는 시간순 누적 완료)
      .filter((row) => {
        if (typeFilter !== 'all' && row.type !== typeFilter) return false;
        if (!q) return true;
        const hay = `${row.title} ${row.counterparty || ''} ${row.memo || ''} ${row.date}`.toLowerCase();
        return hay.includes(q);
      });
  }, [summary.filteredProcessed, typeFilter, searchQuery]);

  const openCreateModal = (presetType: TransactionType = 'income') => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const defaultDate = todayIso.startsWith(yearMonth)
      ? todayIso
      : `${yearMonth}-01`;
    setEditingEntryId(null);
    setFType(presetType);
    setFDate(defaultDate);
    setFAmount('');
    setFTitle('');
    setFCounterparty('');
    setFPaymentMethod(presetType === 'income' ? '계좌이체' : '체크카드');
    setFMemo('');
    setEntryModalOpen(true);
  };

  const openEditModal = (entry: DuesEntry) => {
    setEditingEntryId(entry.id);
    setFType(entry.type);
    setFDate(entry.date);
    setFAmount(String(entry.amount));
    setFTitle(entry.title);
    setFCounterparty(entry.counterparty || '');
    setFPaymentMethod(entry.paymentMethod);
    setFMemo(entry.memo || '');
    setEntryModalOpen(true);
  };

  const handleSaveEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(fAmount.replace(/[^\d]/g, ''));
    if (!fTitle.trim() || !fDate || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      onToast?.('일자, 내용, 1원 이상의 금액을 입력해 주세요.');
      return;
    }

    const nowIso = new Date().toISOString();
    const nextEntry: DuesEntry = {
      id: editingEntryId || `dues-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: fDate,
      type: fType,
      title: fTitle.trim(),
      counterparty: fCounterparty.trim() || undefined,
      paymentMethod: fPaymentMethod,
      amount: Math.round(numericAmount),
      memo: fMemo.trim() || undefined,
      createdAt:
        editingEntryId
          ? duesLedger.entries.find((x) => x.id === editingEntryId)?.createdAt || nowIso
          : nowIso,
    };

    const nextEntries = editingEntryId
      ? duesLedger.entries.map((x) => (x.id === editingEntryId ? nextEntry : x))
      : [...duesLedger.entries, nextEntry];

    onUpdateDuesLedger({
      ...duesLedger,
      fiscalYear,
      entries: nextEntries,
      updatedAt: nowIso,
    });
    setEntryModalOpen(false);
    onToast?.(
      editingEntryId
        ? '수정 완료'
        : fType === 'income'
        ? '입금 기록됨'
        : '지출 기록됨'
    );
  };

  const handleDeleteEntry = (entryId: string) => {
    onUpdateDuesLedger({
      ...duesLedger,
      fiscalYear,
      entries: duesLedger.entries.filter((x) => x.id !== entryId),
      updatedAt: new Date().toISOString(),
    });
    setEntryModalOpen(false);
    onToast?.('삭제 완료');
  };

  const handleSaveCarryover = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(fCarryover.replace(/[^\d-]/g, ''));
    if (!Number.isFinite(parsed)) return;
    onUpdateDuesLedger({
      ...duesLedger,
      fiscalYear,
      carryoverBalance: Math.round(parsed),
      updatedAt: new Date().toISOString(),
    });
    setCarryoverModalOpen(false);
    onToast?.('이월금 저장 완료');
  };

  const handleCopyKakaoSummary = async () => {
    const scopeLabel =
      scope === 'monthly' ? formatYearMonthLabel(yearMonth) : `${fiscalYear}년 연간`;
    const periodInc = scope === 'monthly' ? summary.periodIncome : summary.totalIncome;
    const periodExp = scope === 'monthly' ? summary.periodExpense : summary.totalExpense;
    const lines: string[] = [
      `💰 [청년부 회비 관리 결산 · ${scopeLabel}]`,
      `• 기초 이월금: ${formatWon(
        scope === 'monthly' ? summary.periodOpeningBalance : summary.carryoverBalance
      )}`,
      `• 수입 합계: +${formatWon(periodInc)}`,
      `• 지출 합계: -${formatWon(periodExp)}`,
      `• 잔액: ${formatWon(summary.currentBalance)}`,
      '',
    ];
    if (summary.filteredProcessed.length > 0) {
      lines.push('■ 입출금 내역');
      summary.filteredProcessed.forEach((row) => {
        const sign = row.type === 'income' ? '+' : '-';
        lines.push(
          `${row.date.slice(5)} ${sign}${formatWon(row.amount)} ${row.title}${
            row.counterparty ? ` (${row.counterparty})` : ''
          }`
        );
      });
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n').trim());
      onToast?.('결산 요약 복사됨');
    } catch {
      onToast?.('클립보드 복사에 실패했습니다.');
    }
  };

  const handleExportCsv = () => {
    const header = ['일자', '구분', '내용', '입금자/사용처', '결제수단', '입금액', '출금액', '누적잔액', '메모'];
    const rows = summary.allProcessed.map((r) => [
      r.date,
      r.type === 'income' ? '입금' : '지출',
      r.title,
      r.counterparty || '',
      r.paymentMethod,
      r.type === 'income' ? String(r.amount) : '',
      r.type === 'expense' ? String(r.amount) : '',
      String(r.runningBalance),
      r.memo || '',
    ]);
    const csvLines = [
      ['기초이월', '', '기초 이월금', '', '', '', '', String(summary.carryoverBalance), ''],
      ...rows,
    ];
    const escapeCell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv =
      '\uFEFF' +
      [header, ...csvLines].map((line) => line.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fiscalYear}년_청년부_회비관리_입출금장부.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    onToast?.('CSV 다운로드 완료');
  };

  const displayIncome = scope === 'monthly' ? summary.periodIncome : summary.totalIncome;
  const displayExpense = scope === 'monthly' ? summary.periodExpense : summary.totalExpense;
  const displayOpening =
    scope === 'monthly' ? summary.periodOpeningBalance : summary.carryoverBalance;

  return (
    <div className="space-y-t5 pb-16">
      <PageHeaderChrome
        title="자체 회비"
        action={
          <div className="flex items-center gap-t2">
            <button
              type="button"
              onClick={() => openCreateModal('income')}
              className="h-9 px-3.5 rounded-xl bg-[#008A5E] hover:bg-[#00704C] text-white text-[12.5px] font-bold flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>입출금 기록</span>
            </button>
            <ActionOverflowMenu
              label="회비 추가 작업"
              items={[
                {
                  id: 'copy-kakao',
                  label: '카톡 복사',
                  icon: <Copy className="h-3.5 w-3.5" />,
                  onClick: () => void handleCopyKakaoSummary(),
                },
                {
                  id: 'export-csv',
                  label: 'CSV 저장',
                  icon: <Download className="h-3.5 w-3.5" />,
                  onClick: handleExportCsv,
                },
              ]}
            />
          </div>
        }
      />

      {/* 1. 현재 회비 잔액 히어로 요약 카드 (자체 회비 에메랄드 시맨틱) */}
      <ContentZone
        variant="metric"
        className="ring-1 ring-inset ring-[#B7EBD4]/80"
      >
        <div className="space-y-t1">
          <p className="type-meta font-semibold">
            잔액 ({fiscalYear}년 누적)
          </p>
          <p
            data-testid="dues-current-balance"
            className={`mt-t1 type-kpi-value ${
              summary.currentBalance < 0 ? 'text-[#C81E2B]' : 'text-ink-primary'
            }`}
          >
            {formatWon(summary.currentBalance)}
          </p>
        </div>

        {/* 3단 요약 지표: 기초 이월금(수정 가능) · 수입 · 지출 */}
        <div className="mt-t4 grid grid-cols-1 gap-t3 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => {
              setFCarryover(String(duesLedger.carryoverBalance));
              setCarryoverModalOpen(true);
            }}
            className="group flex items-center justify-between rounded-2xl bg-surface-subtle px-4 py-3 text-left ring-1 ring-surface-recessed transition hover:bg-surface-canvas"
          >
            <div>
              <p className="type-meta font-semibold">
                {scope === 'monthly' ? '전월 이월' : `${fiscalYear}년 기초 이월금`}
              </p>
              <p className="mt-0.5 text-[16px] font-extrabold text-ink-primary tabular-nums">
                {formatWon(displayOpening)}
              </p>
            </div>
            <span className="inline-flex items-center gap-t1 rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-ink-secondary ring-1 ring-line group-hover:text-[#007A52]">
              <Edit3 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>이월금</span>
            </span>
          </button>

          <div className="rounded-2xl bg-[#F2FBF7] px-4 py-3 ring-1 ring-[#B7EBD4]/80">
            <p className="type-meta font-semibold text-[#007A52]">
              {scope === 'monthly' ? `${Number(yearMonth.slice(5))}월 수입` : '연간 수입'}
            </p>
            <p className="mt-0.5 text-[16px] font-extrabold text-[#007A52] tabular-nums">
              +{formatWon(displayIncome)}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF0F1] px-4 py-3 ring-1 ring-[#FFD6D9]/80">
            <p className="type-meta font-semibold text-[#C81E2B]">
              {scope === 'monthly' ? `${Number(yearMonth.slice(5))}월 지출` : '연간 지출'}
            </p>
            <p className="mt-0.5 text-[16px] font-extrabold text-[#C81E2B] tabular-nums">
              -{formatWon(displayExpense)}
            </p>
          </div>
        </div>
      </ContentZone>

      {/* 2. 기간 · 유형 필터 & 입출금 내역 */}
      <ContentZone variant="action" className="space-y-t3">
        <div className="flex flex-wrap items-center justify-between gap-t2">
          {/* 월별 / 연간 전체 전환 */}
          <ResponsiveTabStrip
            variant="segment"
            fitContent
            ariaLabel="회비 조회 기간"
            value={scope}
            onChange={setScope}
            items={[
              { id: 'monthly', label: formatYearMonthLabel(yearMonth) },
              { id: 'annual', label: `${fiscalYear}년 전체` },
            ]}
          />

          <span className="type-meta rounded-md bg-surface-canvas px-2 py-0.5 font-semibold">
            {visibleRows.length}건
          </span>
        </div>

        <div className="flex flex-col gap-t2 sm:flex-row sm:items-center sm:justify-between">
          <ResponsiveTabStrip
            variant="pill"
            fitContent
            ariaLabel="입출금 구분 필터"
            value={typeFilter}
            onChange={setTypeFilter}
            items={[
              { id: 'all', label: '전체' },
              { id: 'income', label: '입금만' },
              { id: 'expense', label: '지출만' },
            ]}
          />

          <div className="relative w-full sm:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            />
            <input
              type="text"
              aria-label="회비 입출금 검색"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="내용 · 입금자 · 메모 검색"
              className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-8 pl-8 text-[12.5px] text-ink-primary placeholder:text-ink-muted focus:border-brand-primary focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-ink-muted hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* 3. 입출금 내역 리스트 */}
        {visibleRows.length === 0 ? (
          <EmptyStateCard
            icon={<Wallet className="h-5 w-5" />}
            title={
              searchQuery || typeFilter !== 'all'
                ? '검색 결과가 없습니다'
                : '회비 내역이 없습니다'
            }
          />
        ) : (
          <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl border border-surface-canvas">
            {visibleRows.map((row) => {
              const isIncome = row.type === 'income';
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => openEditModal(row)}
                  className="flex w-full items-center justify-between gap-t3 bg-white px-3.5 py-3.5 text-left transition hover:bg-surface-subtle sm:px-4"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-t3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        isIncome
                          ? 'bg-[#F2FBF7] text-[#007A52]'
                          : 'bg-[#FFF0F1] text-[#C81E2B]'
                      }`}
                    >
                      {isIncome ? (
                        <ArrowDownCircle className="h-4.5 w-4.5" aria-hidden="true" />
                      ) : (
                        <ArrowUpCircle className="h-4.5 w-4.5" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate type-item-title">
                        {row.title}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-t2 gap-y-0.5 type-meta">
                        <span>{row.date}</span>
                        {row.counterparty && (
                          <>
                            <span aria-hidden="true" className="text-line-strong">
                              ·
                            </span>
                            <span className="truncate font-medium text-ink-secondary">
                              {row.counterparty}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-line-strong">
                          ·
                        </span>
                        <span>{row.paymentMethod}</span>
                      </div>
                      {row.memo && (
                        <p className="mt-0.5 truncate type-meta">
                          {row.memo}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <p
                      className={`text-[15px] font-bold ${
                        isIncome ? 'text-[#007A52]' : 'text-ink-primary'
                      }`}
                    >
                      {isIncome ? '+' : '-'}
                      {formatWon(row.amount)}
                    </p>
                    <p className="mt-0.5 type-meta">
                      잔액 {formatWon(row.runningBalance)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </ContentZone>

      {/* 회비 입출금 추가 / 편집 모달 */}
      <TdsDialog
        open={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title={editingEntryId ? '자체 회비 내역 수정' : '자체 회비 입출금 기록'}
      >
        <form onSubmit={handleSaveEntry} className="space-y-t4">
          {/* 입금 / 지출 2분할 토글 */}
          <div className="grid grid-cols-2 gap-t2 rounded-2xl bg-surface-canvas p-1">
            <button
              type="button"
              onClick={() => setFType('income')}
              className={`rounded-xl py-2.5 text-[13.5px] font-extrabold transition ${
                fType === 'income'
                  ? 'bg-[#008A5E] text-white shadow-2xs'
                  : 'text-ink-secondary'
              }`}
            >
              입금
            </button>
            <button
              type="button"
              onClick={() => setFType('expense')}
              className={`rounded-xl py-2.5 text-[13.5px] font-extrabold transition ${
                fType === 'expense'
                  ? 'bg-[#F04452] text-white shadow-2xs'
                  : 'text-ink-secondary'
              }`}
            >
              지출
            </button>
          </div>

          <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${uid}-amount`}
                className="mb-t2 block text-[12px] font-bold text-ink-secondary"
              >
                금액 (원)
              </label>
              <input
                id={`${uid}-amount`}
                type="text"
                inputMode="numeric"
                required
                value={fAmount}
                onChange={(e) => setFAmount(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="0"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-extrabold text-ink-primary tabular-nums focus:border-brand-primary focus:bg-white focus:outline-none"
              />
              <div className="mt-t2 flex flex-wrap gap-t1">
                {QUICK_AMOUNT_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      const prev = Number(fAmount.replace(/[^\d]/g, '')) || 0;
                      setFAmount(String(prev + chip));
                    }}
                    className="rounded-lg bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary hover:bg-line"
                  >
                    +{(chip / 10000).toLocaleString()}만
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor={`${uid}-date`}
                className="mb-t2 block text-[12px] font-bold text-ink-secondary"
              >
                거래 일자
              </label>
              <input
                id={`${uid}-date`}
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-bold tabular-nums focus:border-brand-primary focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={`${uid}-title`}
              className="mb-t2 block text-[12px] font-bold text-ink-secondary"
            >
              내용 (적요)
            </label>
            <input
              id={`${uid}-title`}
              type="text"
              required
              value={fTitle}
              onChange={(e) => setFTitle(e.target.value)}
              placeholder="내용 입력"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-bold text-ink-primary focus:border-[#008A5E] focus:bg-white focus:outline-none"
            />
            <div className="mt-t2 flex flex-wrap gap-t2">
              {QUICK_TITLE_PRESETS[fType].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setFTitle(preset)}
                  className="rounded-lg bg-[#F0FBF7] px-2.5 py-1 text-[11.5px] font-bold text-[#007A52] ring-1 ring-[#B7EBD4] transition hover:bg-[#E6F7F1]"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${uid}-counterparty`}
                className="mb-t2 block text-[12px] font-bold text-ink-secondary"
              >
                {fType === 'income' ? '입금자 (선택)' : '사용처 (선택)'}
              </label>
              <input
                id={`${uid}-counterparty`}
                type="text"
                value={fCounterparty}
                onChange={(e) => setFCounterparty(e.target.value)}
                placeholder={fType === 'income' ? '입금자' : '사용처'}
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[13px] focus:border-brand-primary focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={`${uid}-pm`}
                className="mb-t2 block text-[12px] font-bold text-ink-secondary"
              >
                결제 수단
              </label>
              <select
                id={`${uid}-pm`}
                value={fPaymentMethod}
                onChange={(e) => setFPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor={`${uid}-memo`}
              className="mb-t2 block text-[12px] font-bold text-ink-secondary"
            >
              메모 (선택)
            </label>
            <input
              id={`${uid}-memo`}
              type="text"
              value={fMemo}
              onChange={(e) => setFMemo(e.target.value)}
              placeholder="메모 입력"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[13px] focus:border-brand-primary focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between gap-t2 pt-2">
            {editingEntryId ? (
              <button
                type="button"
                onClick={() => handleDeleteEntry(editingEntryId)}
                className="inline-flex items-center gap-t1 rounded-xl bg-[#FFF0F1] px-4 py-2.5 text-[13px] font-bold text-[#C81E2B] hover:bg-[#FFE0E2]"
              >
                <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>삭제</span>
              </button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-t2">
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                className="rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-secondary"
              >
                취소
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#008A5E] px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#00704C]"
              >
                {editingEntryId ? '수정 저장' : '기록하기'}
              </button>
            </div>
          </div>
        </form>
      </TdsDialog>

      {/* 기초 이월 회비 수정 모달 */}
      <TdsDialog
        open={carryoverModalOpen}
        onClose={() => setCarryoverModalOpen(false)}
        title={`${fiscalYear}년 기초 이월금`}
        variant="modal"
      >
        <form onSubmit={handleSaveCarryover} className="space-y-t4">
          <div>
            <label
              htmlFor={`${uid}-carryover`}
              className="mb-t2 block text-[12px] font-bold text-ink-secondary"
            >
              기초 이월금 (원)
            </label>
            <input
              id={`${uid}-carryover`}
              type="text"
              inputMode="numeric"
              value={fCarryover}
              onChange={(e) => setFCarryover(e.target.value.replace(/[^\d-]/g, ''))}
              placeholder="0"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-extrabold text-ink-primary tabular-nums focus:border-[#008A5E] focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-t2">
            <button
              type="button"
              onClick={() => setCarryoverModalOpen(false)}
              className="rounded-xl border border-line bg-white px-4 py-2 text-[13px] font-semibold text-ink-secondary"
            >
              취소
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#008A5E] px-5 py-2 text-[13px] font-bold text-white hover:bg-[#00704C]"
            >
              저장
            </button>
          </div>
        </form>
      </TdsDialog>
    </div>
  );
};
