import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  FileDown,
  Plus,
  Printer,
  Settings2,
  Trash2,
  Users,
} from 'lucide-react';
import {
  ActionOverflowMenu,
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
  SectionHeader,
} from '../../components/UiPrimitives';
import {
  BudgetLineItem,
  MokjangExpenseSubType,
  MokjangGroup,
  ProcessedTransaction,
} from '../types/finance';
import {
  formatNumber,
  formatShortDate,
  formatWon,
  formatYearMonthKorean,
} from '../utils/koreanCurrency';
import { formatMokjangDisplay } from '../utils/mokjangDisplay';
import { computeMokjangSummary, MokjangSpendStat } from '../utils/syncManager';
import { AutoResizeTextarea } from './AutoResizeTextarea';
import { MokjangBudgetImportModal } from './MokjangBudgetImportModal';
import { MokjangBudgetMeter } from './MokjangBudgetMeter';

interface MokjangDashboardViewProps {
  yearMonth: string;
  mokjangs: MokjangGroup[];
  annualBudgetItems?: BudgetLineItem[];
  onUpdateMokjangs: (next: MokjangGroup[]) => void;
  processedTransactions: ProcessedTransaction[];
  onOpenNewMokjangTransaction: (
    mokjangId: string,
    subType: MokjangExpenseSubType
  ) => void;
  onSelectTransaction: (tx: ProcessedTransaction) => void;
}

const SUBTYPE_SHORT_LABELS: Record<MokjangExpenseSubType, string> = {
  visitation: '심방비',
  fellowship: '회식비',
};

export const MokjangDashboardView: React.FC<MokjangDashboardViewProps> = ({
  yearMonth,
  mokjangs,
  annualBudgetItems = [],
  onUpdateMokjangs,
  processedTransactions,
  onOpenNewMokjangTransaction,
  onSelectTransaction,
}) => {
  const [selectedMokjangId, setSelectedMokjangId] = useState<string>('all');
  const [isEditingSetup, setIsEditingSetup] = useState<boolean>(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [copiedNotice, setCopiedNotice] = useState<string>('');

  const summary = useMemo(
    () => computeMokjangSummary(mokjangs, processedTransactions),
    [mokjangs, processedTransactions]
  );

  const effectiveSelectedMokjangId =
    selectedMokjangId !== 'all' &&
    mokjangs.some((m) => m.id === selectedMokjangId)
      ? selectedMokjangId
      : 'all';

  const selectedStat: MokjangSpendStat | undefined = useMemo(
    () => summary.stats.find((s) => s.mokjang.id === effectiveSelectedMokjangId),
    [summary.stats, effectiveSelectedMokjangId]
  );

  const parseDigits = (raw: string): number => {
    const digits = raw.replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  };

  const handleMokjangFieldChange = <K extends keyof MokjangGroup>(
    id: string,
    key: K,
    val: MokjangGroup[K]
  ) => {
    onUpdateMokjangs(
      mokjangs.map((m) => (m.id === id ? { ...m, [key]: val } : m))
    );
  };

  const handleAddMokjang = () => {
    const nextIdx = mokjangs.length + 1;
    const newGroup: MokjangGroup = {
      id: `mj-${Date.now()}`,
      name: `${nextIdx}목장`,
      leaderName: '',
      memberCount: 8,
      visitationBudget: 0,
      fellowshipBudget: 0,
      note: '',
    };
    onUpdateMokjangs([...mokjangs, newGroup]);
  };

  const handleRemoveMokjang = (id: string) => {
    if (selectedMokjangId === id) setSelectedMokjangId('all');
    onUpdateMokjangs(mokjangs.filter((m) => m.id !== id));
  };

  // 목자 공유용 텍스트 복사
  const handleCopyShareText = async (targetStat?: MokjangSpendStat) => {
    const ymLabel = formatYearMonthKorean(yearMonth);
    let text = '';

    if (targetStat) {
      const { mokjang: mj } = targetStat;
      const display = formatMokjangDisplay(mj);
      const lines = targetStat.transactions.map(
        (tx, idx) =>
          `  ${idx + 1}. [${tx.date.slice(5)}] ${
            tx.mokjangSubType
              ? SUBTYPE_SHORT_LABELS[tx.mokjangSubType]
              : '목장'
          } | ${tx.title} (${formatWon(tx.amount)})${
            tx.memo ? ` - ${tx.memo}` : ''
          }`
      );

      text = [
        `[${ymLabel} ${display.title} 사역비]`,
        `• 인원: ${mj.memberCount}명`,
        ``,
        `[심방비]`,
        `  - 배정: ${formatWon(mj.visitationBudget)}`,
        `  - 사용: ${formatWon(targetStat.visitationSpent)} (${targetStat.visitationRate}%)`,
        `  - 잔액: ${formatWon(targetStat.visitationRemaining)}`,
        ``,
        `[회식비]`,
        `  - 배정: ${formatWon(mj.fellowshipBudget)}`,
        `  - 사용: ${formatWon(targetStat.fellowshipSpent)} (${targetStat.fellowshipRate}%)`,
        `  - 잔액: ${formatWon(targetStat.fellowshipRemaining)}`,
        ``,
        `• 총 잔액: ${formatWon(targetStat.totalRemaining)} (배정 ${formatWon(targetStat.totalBudget)} 중 ${formatWon(targetStat.totalSpent)} 사용 · ${targetStat.totalRate}%)`,
        ``,
        `[지출 내역 (${targetStat.transactions.length}건)]`,
        ...(lines.length > 0 ? lines : ['  - 지출 내역이 없습니다.']),
      ].join('\n');
    } else {
      const mjLines = summary.stats.map((st) => {
        const display = formatMokjangDisplay(st.mokjang);
        return `• ${display.title}: 심방 ${formatWon(
          st.visitationRemaining
        )} / 회식 ${formatWon(st.fellowshipRemaining)} (소진율 ${st.totalRate}%)`;
      });
      text = [
        `[${ymLabel} 전체 목장 사역비]`,
        `• 총 배정: ${formatWon(summary.grandTotalBudget)}`,
        `• 총 사용: ${formatWon(summary.grandTotalSpent)} (${summary.grandTotalRate}%)`,
        `• 총 잔액: ${formatWon(summary.grandTotalRemaining)}`,
        ``,
        `[목장별 잔액]`,
        ...mjLines,
      ].join('\n');
    }

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }

    setCopiedNotice(
      targetStat
        ? `${formatMokjangDisplay(targetStat.mokjang).title} 복사됨`
        : '전체 요약 복사됨'
    );
    setTimeout(() => setCopiedNotice(''), 2800);
  };

  const selectedDisplay = selectedStat
    ? formatMokjangDisplay(selectedStat.mokjang)
    : undefined;

  return (
    <div className="space-y-t5 pb-20 print-container">
      {/* 1. 탈박스 상단 헤더 & 1+1 수납 액션 */}
      <PageHeaderChrome
        className="no-print"
        title="목장 사역비"
        action={
          <div className="flex items-center gap-t2">
            <button
              type="button"
              onClick={() => handleCopyShareText(selectedStat)}
              className="h-9 px-3 rounded-xl bg-brand-soft hover:bg-brand-border text-brand-primary text-[12.5px] font-bold inline-flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>공유 복사</span>
            </button>
            <ActionOverflowMenu
              label="목장 추가 작업"
              items={[
                {
                  id: 'setup',
                  label: isEditingSetup ? '예산 설정 닫기' : '예산 설정',
                  icon: <Settings2 className="h-3.5 w-3.5" />,
                  onClick: () => setIsEditingSetup((v) => !v),
                },
                ...(annualBudgetItems.some(
                  (it) =>
                    it.entryType !== 'income' &&
                    !it.isTbd &&
                    (Number(it.amount) || 0) > 0
                )
                  ? [
                      {
                        id: 'import-budget',
                        label: '예산안 불러오기',
                        icon: <FileDown className="h-3.5 w-3.5" />,
                        onClick: () => setIsImportModalOpen(true),
                      },
                    ]
                  : []),
                {
                  id: 'print',
                  label: '인쇄',
                  icon: <Printer className="h-3.5 w-3.5" />,
                  onClick: () => window.print(),
                },
              ]}
            />
          </div>
        }
      />

      {copiedNotice && (
        <div className="no-print px-0.5 md:px-0">
          <div className="px-4 py-2.5 rounded-2xl bg-brand-soft shadow-tile text-brand-primary text-[13px] font-semibold flex items-center gap-t2">
            <Check className="w-4 h-4 shrink-0" />
            <span className="break-words [word-break:keep-all]">
              {copiedNotice}
            </span>
          </div>
        </div>
      )}

      {/* 목장 선택 필터 칩 (전체·개별 단일 #191F28 활성 언어) */}
      <div className="no-print px-0.5 md:px-0">
        <ResponsiveTabStrip
          variant="pill"
          surface="canvas"
          ariaLabel="목장 필터"
          value={effectiveSelectedMokjangId}
          onChange={setSelectedMokjangId}
          items={[
            { id: 'all', label: '전체', count: mokjangs.length },
            ...summary.stats.map((st) => ({
              id: st.mokjang.id,
              label: formatMokjangDisplay(st.mokjang).title,
            })),
          ]}
        />
      </div>

      {/* 목장 예산 설정 인라인 패널 */}
      {isEditingSetup && (
        <ContentZone variant="reference" className="no-print space-y-t3">
          <SectionHeader
            title="목장 예산 설정"
            action={
              <div className="flex items-center gap-t2">
                <button
                  type="button"
                  onClick={handleAddMokjang}
                  className="h-8 px-3 rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[12px] font-bold inline-flex items-center gap-t1 shrink-0 whitespace-nowrap active:scale-[0.97] transition"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>목장 추가</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingSetup(false)}
                  className="h-8 px-3 rounded-xl border border-line bg-white hover:bg-surface-canvas text-ink-secondary text-[12px] font-semibold shrink-0 whitespace-nowrap active:scale-[0.97] transition"
                >
                  완료
                </button>
              </div>
            }
          />
          {annualBudgetItems.some(
            (it) =>
              it.entryType !== 'income' &&
              !it.isTbd &&
              (Number(it.amount) || 0) > 0
          ) && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="h-8 px-3 rounded-xl bg-white ring-1 ring-inset ring-brand-border hover:bg-brand-soft text-brand-primary text-[12px] font-bold inline-flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
              >
                <FileDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>예산안 불러오기</span>
              </button>
            </div>
          )}

          {/* 모바일(< md): 목장별 카드 편집 리스트 */}
          <div className="md:hidden space-y-t3">
            {mokjangs.map((mj) => (
              <div
                key={mj.id}
                className="bg-surface-subtle rounded-2xl p-t3 shadow-tile space-y-t3"
              >
                <div className="flex items-start justify-between gap-t2">
                  <div className="min-w-0 flex-1">
                    <label className="block type-meta font-semibold mb-t2">
                      목장명
                    </label>
                    <input
                      type="text"
                      value={mj.name}
                      onChange={(e) =>
                        handleMokjangFieldChange(mj.id, 'name', e.target.value)
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white text-[13.5px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveMokjang(mj.id)}
                    aria-label="목장 삭제"
                    className="mt-t4 w-9 h-9 rounded-xl bg-[#FFF0F1] text-[#C81E2B] flex items-center justify-center shrink-0 active:scale-[0.95]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-t2">
                  <div className="min-w-0">
                    <label className="block type-meta font-semibold mb-t2">
                      목자
                    </label>
                    <input
                      type="text"
                      value={mj.leaderName}
                      placeholder="목자명"
                      onChange={(e) =>
                        handleMokjangFieldChange(
                          mj.id,
                          'leaderName',
                          e.target.value
                        )
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white text-[13px] text-ink-secondary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block type-meta font-semibold mb-t2">
                      인원
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={mj.memberCount}
                      onChange={(e) =>
                        handleMokjangFieldChange(
                          mj.id,
                          'memberCount',
                          Math.max(1, Number(e.target.value) || 1)
                        )
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white text-[13px] font-semibold text-ink-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-t2">
                  <div className="min-w-0">
                    <label className="block type-meta font-semibold mb-t2">
                      심방비 (원)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatNumber(mj.visitationBudget)}
                      onChange={(e) =>
                        handleMokjangFieldChange(
                          mj.id,
                          'visitationBudget',
                          parseDigits(e.target.value)
                        )
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white text-right text-[13px] font-bold text-brand-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block type-meta font-semibold mb-t2">
                      회식비 (원)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatNumber(mj.fellowshipBudget)}
                      onChange={(e) =>
                        handleMokjangFieldChange(
                          mj.id,
                          'fellowshipBudget',
                          parseDigits(e.target.value)
                        )
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white text-right text-[13px] font-bold text-brand-primary tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                  </div>
                </div>

                <div>
                  <label className="block type-meta font-semibold mb-t2">
                    메모
                  </label>
                  <input
                    type="text"
                    value={mj.note || ''}
                    placeholder="메모"
                    onChange={(e) =>
                      handleMokjangFieldChange(mj.id, 'note', e.target.value)
                    }
                    className="w-full h-9 px-3 rounded-xl bg-surface-subtle text-[12.5px] text-ink-secondary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* 데스크톱(>= md): 6열 설정 표 */}
          <div
            className="hidden md:block overflow-x-auto max-w-full"
            role="region"
            tabIndex={0}
            aria-label="목장 예산 설정 표"
          >
            <table className="w-full border-collapse text-[12.5px] tabular-nums">
              <thead>
                <tr className="bg-line text-ink-primary font-bold text-left">
                  <th className="py-2 px-2.5 rounded-l-xl w-[22%]">목장명</th>
                  <th className="py-2 px-2.5 w-[16%]">목자</th>
                  <th className="py-2 px-2 w-[10%] text-center">인원</th>
                  <th className="py-2 px-2.5 w-[18%] text-right">심방비</th>
                  <th className="py-2 px-2.5 w-[18%] text-right">회식비</th>
                  <th className="py-2 px-2.5 rounded-r-xl w-[16%]">메모</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {mokjangs.map((mj) => (
                  <tr key={mj.id} className="bg-white">
                    <td className="p-2 align-top">
                      <AutoResizeTextarea
                        value={mj.name}
                        onChange={(e) =>
                          handleMokjangFieldChange(mj.id, 'name', e.target.value)
                        }
                        className="font-semibold text-ink-primary"
                      />
                    </td>
                    <td className="p-2 align-top">
                      <AutoResizeTextarea
                        value={mj.leaderName}
                        placeholder="목자명"
                        onChange={(e) =>
                          handleMokjangFieldChange(
                            mj.id,
                            'leaderName',
                            e.target.value
                          )
                        }
                        className="text-ink-secondary"
                      />
                    </td>
                    <td className="p-2 align-top text-center">
                      <input
                        type="number"
                        min={1}
                        value={mj.memberCount}
                        onChange={(e) =>
                          handleMokjangFieldChange(
                            mj.id,
                            'memberCount',
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        }
                        className="w-14 text-center bg-surface-subtle rounded-lg py-1 font-semibold text-ink-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="p-2 align-top text-right">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={formatNumber(mj.visitationBudget)}
                        onChange={(e) =>
                          handleMokjangFieldChange(
                            mj.id,
                            'visitationBudget',
                            parseDigits(e.target.value)
                          )
                        }
                        className="w-28 text-right bg-surface-subtle rounded-lg px-2 py-1 font-semibold text-brand-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="p-2 align-top text-right">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={formatNumber(mj.fellowshipBudget)}
                        onChange={(e) =>
                          handleMokjangFieldChange(
                            mj.id,
                            'fellowshipBudget',
                            parseDigits(e.target.value)
                          )
                        }
                        className="w-28 text-right bg-surface-subtle rounded-lg px-2 py-1 font-semibold text-brand-primary focus:outline-none tabular-nums"
                      />
                    </td>
                    <td className="p-2 align-top">
                      <div className="flex items-start gap-t1">
                        <AutoResizeTextarea
                          value={mj.note || ''}
                          placeholder="메모"
                          onChange={(e) =>
                            handleMokjangFieldChange(mj.id, 'note', e.target.value)
                          }
                          className="text-ink-muted text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveMokjang(mj.id)}
                          aria-label="목장 삭제"
                          className="text-ink-muted hover:text-[#C81E2B] p-1 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ContentZone>
      )}

      {/* =====================================================================
          모드 A: 전체 목장 보기 (selectedMokjangId === 'all')
         ===================================================================== */}
      {effectiveSelectedMokjangId === 'all' && mokjangs.length === 0 && (
        <ContentZone variant="action">
          <EmptyStateCard
            icon={<Users className="h-5 w-5" />}
            title="등록된 목장이 없습니다"
            action={
              <button
                type="button"
                onClick={() => {
                  handleAddMokjang();
                  setIsEditingSetup(true);
                }}
                className="h-9 px-3.5 rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[13px] font-bold inline-flex items-center gap-t1 whitespace-nowrap active:scale-[0.97] transition"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>첫 목장 추가</span>
              </button>
            }
          />
        </ContentZone>
      )}

      {effectiveSelectedMokjangId === 'all' && mokjangs.length > 0 && (
        <div className="space-y-t5">
          {/* 전체 목장 Hero 카드 */}
          <ContentZone variant="metric" className="space-y-t4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-t2">
              <div>
                <span className="type-meta font-semibold">총 잔액</span>
                <div className="mt-t1 type-kpi-value text-ink-primary">
                  {formatWon(summary.grandTotalRemaining)}
                </div>
              </div>
              <div className="flex items-center gap-t2">
                <span className="px-2.5 py-1 rounded-md bg-brand-soft text-brand-primary text-[12px] font-bold tabular-nums">
                  소진율 {summary.grandTotalRate}%
                </span>
              </div>
            </div>

            {/* 전체 요약 3열 캡슐 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-t3">
              <div className="bg-white shadow-tile rounded-2xl p-t3">
                <div className="type-meta">총 배정</div>
                <div className="mt-t1 text-[16px] sm:text-[17px] font-bold text-ink-secondary tabular-nums">
                  {formatWon(summary.grandTotalBudget)}
                </div>
              </div>

              <div className="bg-white shadow-tile rounded-2xl p-t3">
                <div className="type-meta">심방비</div>
                <div className="mt-t1 text-[16px] sm:text-[17px] font-bold text-gold-ink tabular-nums">
                  {formatWon(summary.grandVisitationSpent)}{' '}
                  <span className="type-meta font-normal">
                    / {formatWon(summary.grandVisitationBudget)}
                  </span>
                </div>
                <div className="mt-t2 h-2 rounded-full bg-line overflow-hidden">
                  <div
                    className="h-full bg-gold-crust rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        summary.grandVisitationBudget > 0
                          ? Math.round(
                              (summary.grandVisitationSpent /
                                summary.grandVisitationBudget) *
                                100
                            )
                          : 0
                      )}%`,
                    }}
                  />
                </div>
              </div>

              <div className="bg-white shadow-tile rounded-2xl p-t3">
                <div className="type-meta">회식비</div>
                <div className="mt-t1 text-[16px] sm:text-[17px] font-bold text-ink-primary tabular-nums">
                  {formatWon(summary.grandFellowshipSpent)}{' '}
                  <span className="type-meta font-normal">
                    / {formatWon(summary.grandFellowshipBudget)}
                  </span>
                </div>
                <div className="mt-t2 h-2 rounded-full bg-line overflow-hidden">
                  <div
                    className="h-full bg-brand-primary rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        summary.grandFellowshipBudget > 0
                          ? Math.round(
                              (summary.grandFellowshipSpent /
                                summary.grandFellowshipBudget) *
                                100
                            )
                          : 0
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </ContentZone>

          {/* 목장별 카드 그리드 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-t3 md:gap-t4">
            {summary.stats.map((st) => {
              const display = formatMokjangDisplay(st.mokjang);
              const isOverOrNear =
                st.totalRate >= 85 ||
                st.visitationRemaining < 0 ||
                st.fellowshipRemaining < 0;

              return (
                <ContentZone
                  key={st.mokjang.id}
                  variant="action"
                  className="flex flex-col justify-between space-y-t4"
                >
                  <div className="space-y-t3">
                    {/* 카드 상단 */}
                    <div className="flex flex-wrap items-start justify-between gap-t2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-t2">
                          <h3 className="type-zone-title break-words [word-break:keep-all]">
                            {display.title}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11.5px] font-bold tabular-nums shrink-0 whitespace-nowrap ${
                              isOverOrNear
                                ? 'bg-[#FFF0F1] text-[#C81E2B]'
                                : 'bg-brand-soft text-brand-primary'
                            }`}
                          >
                            {st.totalRate}%
                          </span>
                        </div>
                        <div className="type-meta mt-0.5">
                          {st.mokjang.memberCount}명
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="type-meta">잔액</div>
                        <div
                          className={`text-[15.5px] sm:text-[16px] font-bold tabular-nums whitespace-nowrap ${
                            st.totalRemaining < 0
                              ? 'text-[#C81E2B]'
                              : 'text-ink-primary'
                          }`}
                        >
                          {formatWon(st.totalRemaining)}
                        </div>
                      </div>
                    </div>

                    {/* 심방비 · 회식비 공용 게이지 */}
                    <MokjangBudgetMeter
                      label="심방비"
                      spent={st.visitationSpent}
                      budget={st.mokjang.visitationBudget}
                      remaining={st.visitationRemaining}
                      rate={st.visitationRate}
                      tone="blue"
                      variant="compact"
                    />

                    <MokjangBudgetMeter
                      label="회식비"
                      spent={st.fellowshipSpent}
                      budget={st.mokjang.fellowshipBudget}
                      remaining={st.fellowshipRemaining}
                      rate={st.fellowshipRate}
                      tone="deepBlue"
                      variant="compact"
                    />
                  </div>

                  {/* 카드 하단 액션 */}
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-t2">
                    <div className="flex items-center gap-t2">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewMokjangTransaction(st.mokjang.id, 'visitation')
                        }
                        className="px-3 py-1.5 rounded-xl bg-surface-canvas hover:bg-line text-ink-secondary text-[12px] font-semibold active:scale-[0.97] transition"
                      >
                        + 심방
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewMokjangTransaction(st.mokjang.id, 'fellowship')
                        }
                        className="px-3 py-1.5 rounded-xl bg-surface-canvas hover:bg-line text-ink-secondary text-[12px] font-semibold active:scale-[0.97] transition"
                      >
                        + 회식
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedMokjangId(st.mokjang.id)}
                      className="px-3 py-1.5 rounded-xl bg-brand-soft hover:bg-brand-border text-brand-primary text-[12.5px] font-bold inline-flex items-center gap-t1 active:scale-[0.97] transition"
                    >
                      <span>상세 {st.transactions.length}건</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </ContentZone>
              );
            })}
          </div>

          {/* 목장별 집행 요약표 */}
          <ContentZone variant="action" className="space-y-t3">
            <SectionHeader title="집행 요약" />

            <div
              className="overflow-x-auto max-w-full"
              role="region"
              tabIndex={0}
              aria-label="목장별 집행 요약표"
            >
              <table className="w-full min-w-[600px] border-collapse border border-line text-[12.5px] sm:text-[13px] tabular-nums">
                <thead>
                  <tr className="bg-surface-canvas text-ink-primary font-bold text-center">
                    <th className="border border-line py-2.5 px-3 text-left">
                      목장
                    </th>
                    <th className="border border-line py-2.5 px-3 text-right">
                      심방비
                    </th>
                    <th className="border border-line py-2.5 px-3 text-right">
                      심방 잔액
                    </th>
                    <th className="border border-line py-2.5 px-3 text-right">
                      회식비
                    </th>
                    <th className="border border-line py-2.5 px-3 text-right">
                      회식 잔액
                    </th>
                    <th className="border border-line py-2.5 px-3 text-right bg-brand-soft text-brand-primary">
                      총 잔액
                    </th>
                    <th className="border border-line py-2.5 px-2.5">소진</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.stats.map((st) => {
                    const display = formatMokjangDisplay(st.mokjang);
                    return (
                      <tr
                        key={st.mokjang.id}
                        onClick={() => setSelectedMokjangId(st.mokjang.id)}
                        className="hover:bg-surface-subtle cursor-pointer transition-colors"
                      >
                        <td className="border border-line py-2.5 px-3 whitespace-pre-wrap break-words [word-break:keep-all]">
                          <div className="type-item-title font-bold">
                            {display.title}
                          </div>
                          <div className="type-meta">
                            {st.mokjang.memberCount}명
                          </div>
                        </td>
                        <td className="border border-line py-2.5 px-3 text-right">
                          <span className="font-semibold text-ink-primary">
                            {formatWon(st.visitationSpent)}
                          </span>{' '}
                          <span className="text-[11.5px] text-ink-muted">
                            / {formatWon(st.mokjang.visitationBudget)}
                          </span>
                        </td>
                        <td className="border border-line py-2.5 px-3 text-right font-bold text-brand-primary">
                          {formatWon(st.visitationRemaining)}
                        </td>
                        <td className="border border-line py-2.5 px-3 text-right">
                          <span className="font-semibold text-ink-primary">
                            {formatWon(st.fellowshipSpent)}
                          </span>{' '}
                          <span className="text-[11.5px] text-ink-muted">
                            / {formatWon(st.mokjang.fellowshipBudget)}
                          </span>
                        </td>
                        <td className="border border-line py-2.5 px-3 text-right font-bold text-brand-primary">
                          {formatWon(st.fellowshipRemaining)}
                        </td>
                        <td className="border border-line py-2.5 px-3 text-right font-bold text-ink-primary bg-surface-subtle">
                          {formatWon(st.totalRemaining)}
                        </td>
                        <td className="border border-line py-2.5 px-2.5 text-center font-bold">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11.5px] ${
                              st.totalRate >= 85
                                ? 'bg-[#FFF0F1] text-[#C81E2B]'
                                : 'bg-brand-soft text-brand-primary'
                            }`}
                          >
                            {st.totalRate}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ContentZone>
        </div>
      )}

      {/* =====================================================================
          모드 B: 개별 목장 상세 뷰
         ===================================================================== */}
      {selectedStat && selectedDisplay && (
        <div className="space-y-t5">
          {/* 개별 목장 Hero 카드 */}
          <ContentZone variant="metric" className="space-y-t4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-t4">
              <div>
                <div className="flex flex-wrap items-center gap-t2">
                  <span className="px-2.5 py-0.5 rounded-md bg-ink-primary text-white text-[12px] font-bold">
                    {selectedDisplay.shortName}
                  </span>
                  <span className="text-[13.5px] font-semibold text-ink-secondary">
                    {selectedDisplay.leader
                      ? `${selectedDisplay.leader} · ${selectedStat.mokjang.memberCount}명`
                      : `${selectedStat.mokjang.memberCount}명`}
                  </span>
                </div>

                {selectedStat.mokjang.note && (
                  <p className="mt-t2 type-meta break-words [word-break:keep-all]">
                    {selectedStat.mokjang.note}
                  </p>
                )}

                <div className="mt-t3 type-meta font-semibold">잔액</div>
                <div className="mt-t1 type-kpi-value text-ink-primary">
                  {formatWon(selectedStat.totalRemaining)}
                </div>
                <div className="mt-t1 type-meta">
                  <strong className="font-semibold text-ink-primary">
                    {formatWon(selectedStat.totalSpent)}
                  </strong>{' '}
                  / {formatWon(selectedStat.totalBudget)} · {selectedStat.totalRate}%
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center gap-t2">
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewMokjangTransaction(
                      selectedStat.mokjang.id,
                      'visitation'
                    )
                  }
                  className="h-9 px-3.5 rounded-xl bg-brand-primary hover:bg-brand-primary-hover text-white text-[13px] font-bold whitespace-nowrap active:scale-[0.97] transition"
                >
                  + 심방비
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewMokjangTransaction(
                      selectedStat.mokjang.id,
                      'fellowship'
                    )
                  }
                  className="h-9 px-3.5 rounded-xl bg-brand-soft hover:bg-brand-border text-brand-primary text-[13px] font-bold whitespace-nowrap active:scale-[0.97] transition"
                >
                  + 회식비
                </button>
              </div>
            </div>

            {/* 심방비 · 회식비 2열 공용 게이지 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-t3">
              <MokjangBudgetMeter
                label="심방비"
                spent={selectedStat.visitationSpent}
                budget={selectedStat.mokjang.visitationBudget}
                remaining={selectedStat.visitationRemaining}
                rate={selectedStat.visitationRate}
                tone="blue"
                variant="detailed"
              />
              <MokjangBudgetMeter
                label="회식비"
                spent={selectedStat.fellowshipSpent}
                budget={selectedStat.mokjang.fellowshipBudget}
                remaining={selectedStat.fellowshipRemaining}
                rate={selectedStat.fellowshipRate}
                tone="deepBlue"
                variant="detailed"
              />
            </div>
          </ContentZone>

          {/* 사용 내역 리스트 */}
          <ContentZone variant="action" className="space-y-t4">
            <SectionHeader
              title="사용 내역"
              meta={
                <span className="type-meta rounded-md bg-surface-canvas px-2 py-0.5 font-semibold">
                  {selectedStat.transactions.length}건
                </span>
              }
            />

            {selectedStat.transactions.length === 0 ? (
              <EmptyStateCard compact title="지출 내역이 없습니다" />
            ) : (
              <div className="space-y-t2">
                {selectedStat.transactions.map((tx) => {
                  const subLabel = tx.mokjangSubType
                    ? SUBTYPE_SHORT_LABELS[tx.mokjangSubType]
                    : tx.category.includes('심방')
                      ? '심방비'
                      : '회식비';
                  const isVisitation = subLabel === '심방비';
                  const showCategory =
                    Boolean(tx.category) &&
                    tx.category !== subLabel &&
                    !tx.category.includes(subLabel.replace('비', ''));

                  return (
                    <div
                      key={tx.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectTransaction(tx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectTransaction(tx);
                        }
                      }}
                      className="w-full p-t3 rounded-2xl bg-white shadow-tile hover:shadow-card flex items-start justify-between gap-t3 sm:gap-t4 cursor-pointer active:scale-[0.99] transition"
                    >
                      <div className="min-w-0 flex-1 space-y-t1">
                        <div className="flex flex-wrap items-center gap-t2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold bg-brand-soft ${
                              isVisitation
                                ? 'text-brand-primary'
                                : 'text-brand-primary'
                            }`}
                          >
                            {subLabel}
                          </span>
                          <span className="type-meta">
                            {formatShortDate(tx.date)}
                            {showCategory ? ` · ${tx.category}` : ''} ·{' '}
                            {tx.paymentMethod}
                          </span>
                          {tx.evidenceNo && tx.receiptImage && (
                            <span className="px-1.5 py-0.5 rounded-md bg-white ring-1 ring-line text-brand-primary text-[11px] font-semibold tabular-nums">
                              증빙 {tx.evidenceNo}
                            </span>
                          )}
                          {!tx.receiptImage && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[#FFF0F1] text-[#C81E2B] text-[11px] font-semibold">
                              영수증 없음
                            </span>
                          )}
                        </div>

                        <div className="type-item-title whitespace-pre-wrap break-words [word-break:keep-all]">
                          {tx.title}
                        </div>

                        {tx.memo && (
                          <div className="text-[12.5px] text-ink-secondary whitespace-pre-wrap break-words [word-break:keep-all]">
                            {tx.memo}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0 tabular-nums pt-0.5">
                        <div className="text-[15px] font-bold text-ink-primary whitespace-nowrap">
                          -{formatWon(tx.amount)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ContentZone>
        </div>
      )}

      <MokjangBudgetImportModal
        open={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        mokjangs={mokjangs}
        annualBudgetItems={annualBudgetItems}
        onApply={(nextMokjangs, summaryText) => {
          onUpdateMokjangs(nextMokjangs);
          setCopiedNotice(summaryText);
          setTimeout(() => setCopiedNotice(''), 3200);
        }}
      />
    </div>
  );
};
