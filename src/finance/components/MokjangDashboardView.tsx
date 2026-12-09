import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  Plus,
  Printer,
  Settings2,
  Trash2,
  Users,
} from 'lucide-react';
import {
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
import { MokjangBudgetMeter } from './MokjangBudgetMeter';

interface MokjangDashboardViewProps {
  yearMonth: string;
  mokjangs: MokjangGroup[];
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
  onUpdateMokjangs,
  processedTransactions,
  onOpenNewMokjangTransaction,
  onSelectTransaction,
}) => {
  const [selectedMokjangId, setSelectedMokjangId] = useState<string>('all');
  const [isEditingSetup, setIsEditingSetup] = useState<boolean>(false);
  const [copiedNotice, setCopiedNotice] = useState<string>('');

  const summary = useMemo(
    () => computeMokjangSummary(mokjangs, processedTransactions),
    [mokjangs, processedTransactions]
  );

  const selectedStat: MokjangSpendStat | undefined = useMemo(
    () => summary.stats.find((s) => s.mokjang.id === selectedMokjangId),
    [summary.stats, selectedMokjangId]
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
      visitationBudget: 100000,
      fellowshipBudget: 160000,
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
    <div className="max-w-[980px] mx-auto space-y-5 pb-20 print-container">
      {/* 1. 상단 컨트롤 및 목장 필터 칩 바 */}
      <section className="no-print bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <h2 className="text-[18px] sm:text-[19px] font-bold text-[#191F28] break-words [word-break:keep-all]">
            목장 사역비
          </h2>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsEditingSetup((prev) => !prev)}
              className={`h-10 px-3.5 rounded-2xl text-[13px] font-semibold flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-all duration-150 ${
                isEditingSetup
                  ? 'bg-[#191F28] text-[#FFFFFF]'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              <Settings2 className="w-4 h-4 shrink-0" />
              <span>예산 설정</span>
            </button>

            <button
              type="button"
              onClick={() => handleCopyShareText(selectedStat)}
              className="h-10 px-3.5 rounded-2xl bg-[#E8F3FF] text-[#1B64DA] text-[13px] font-semibold flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-all duration-150"
            >
              <Copy className="w-4 h-4 shrink-0" />
              <span>공유 복사</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-4 rounded-2xl border border-[#E5E8EB] bg-white text-[#333D4B] hover:bg-[#F9FAFB] text-[13px] font-semibold flex items-center gap-1.5 whitespace-nowrap active:scale-[0.97] transition-all duration-150"
            >
              <Printer className="w-4 h-4 shrink-0" />
              <span>인쇄</span>
            </button>
          </div>
        </div>

        {copiedNotice && (
          <div className="px-4 py-3 rounded-2xl bg-[#E8F3FF] text-[#1B64DA] text-[13px] font-semibold flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span className="break-words [word-break:keep-all]">
              {copiedNotice}
            </span>
          </div>
        )}

        {/* 목장 선택 필터 칩 */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedMokjangId('all')}
            className={`px-3.5 sm:px-4 py-2 rounded-full text-[13px] sm:text-[13.5px] font-semibold shrink-0 whitespace-nowrap transition-all duration-150 active:scale-[0.97] ${
              selectedMokjangId === 'all'
                ? 'bg-[#3182F6] text-[#FFFFFF]'
                : 'bg-[#F9FAFB] text-[#4E5968] hover:bg-[#E5E8EB]'
            }`}
          >
            전체 {mokjangs.length}
          </button>

          {summary.stats.map((st) => {
            const active = selectedMokjangId === st.mokjang.id;
            const display = formatMokjangDisplay(st.mokjang);
            return (
              <button
                key={st.mokjang.id}
                type="button"
                onClick={() => setSelectedMokjangId(st.mokjang.id)}
                className={`px-3.5 sm:px-4 py-2 rounded-full text-[13px] sm:text-[13.5px] font-semibold shrink-0 whitespace-nowrap flex items-center gap-1.5 transition-all duration-150 active:scale-[0.97] ${
                  active
                    ? 'bg-[#191F28] text-[#FFFFFF]'
                    : 'bg-[#F9FAFB] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                <span>{display.shortName}</span>
                {display.leader && !display.shortName.includes(display.leader) && (
                  <span
                    className={`text-[12px] ${
                      active ? 'text-[#FFFFFF]/80' : 'text-[#8B95A1]'
                    }`}
                  >
                    · {display.leader}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* 목장 예산 설정 인라인 패널 */}
        {isEditingSetup && (
          <div className="bg-[#F9FAFB] rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-bold text-[#191F28] break-words [word-break:keep-all]">
                  목장 예산 설정
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddMokjang}
                className="h-9 px-3 rounded-full bg-[#3182F6] text-[#FFFFFF] text-[12px] font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap active:scale-[0.97] transition-all duration-150"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>목장 추가</span>
              </button>
            </div>

            {/* 모바일(< md): 목장별 카드 편집 리스트 */}
            <div className="md:hidden space-y-2.5">
              {mokjangs.map((mj) => (
                <div
                  key={mj.id}
                  className="bg-[#FFFFFF] rounded-2xl p-3.5 space-y-2.5 border border-[#E5E8EB]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
                        목장명
                      </label>
                      <input
                        type="text"
                        value={mj.name}
                        onChange={(e) =>
                          handleMokjangFieldChange(mj.id, 'name', e.target.value)
                        }
                        className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-[13.5px] font-bold text-[#191F28] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveMokjang(mj.id)}
                      aria-label="목장 삭제"
                      className="mt-5 w-9 h-9 rounded-xl bg-[#FFEEF0] text-[#F04452] flex items-center justify-center shrink-0 active:scale-[0.95]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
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
                        className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-[13px] text-[#4E5968] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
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
                        className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-[13px] font-semibold text-[#191F28] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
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
                        className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-right text-[13px] font-bold text-[#3182F6] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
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
                        className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-right text-[13px] font-bold text-[#1B64DA] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#8B95A1] mb-1">
                      메모
                    </label>
                    <input
                      type="text"
                      value={mj.note || ''}
                      placeholder="메모"
                      onChange={(e) =>
                        handleMokjangFieldChange(mj.id, 'note', e.target.value)
                      }
                      className="w-full h-9 px-3 rounded-xl bg-[#F9FAFB] text-[12.5px] text-[#4E5968] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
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
                  <tr className="bg-[#E5E8EB] text-[#191F28] font-bold text-left">
                    <th className="py-2 px-2.5 rounded-l-xl w-[22%]">목장명</th>
                    <th className="py-2 px-2.5 w-[16%]">목자</th>
                    <th className="py-2 px-2 w-[10%] text-center">인원</th>
                    <th className="py-2 px-2.5 w-[18%] text-right">심방비</th>
                    <th className="py-2 px-2.5 w-[18%] text-right">회식비</th>
                    <th className="py-2 px-2.5 rounded-r-xl w-[16%]">메모</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E8EB]">
                  {mokjangs.map((mj) => (
                    <tr key={mj.id} className="bg-[#FFFFFF]">
                      <td className="p-2 align-top">
                        <AutoResizeTextarea
                          value={mj.name}
                          onChange={(e) =>
                            handleMokjangFieldChange(mj.id, 'name', e.target.value)
                          }
                          className="font-semibold text-[#191F28]"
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
                          className="text-[#4E5968]"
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
                          className="w-14 text-center bg-[#F9FAFB] rounded-lg py-1 font-semibold text-[#191F28] focus:outline-none tabular-nums"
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
                          className="w-28 text-right bg-[#F9FAFB] rounded-lg px-2 py-1 font-semibold text-[#3182F6] focus:outline-none tabular-nums"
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
                          className="w-28 text-right bg-[#F9FAFB] rounded-lg px-2 py-1 font-semibold text-[#1B64DA] focus:outline-none tabular-nums"
                        />
                      </td>
                      <td className="p-2 align-top">
                        <div className="flex items-start gap-1">
                          <AutoResizeTextarea
                            value={mj.note || ''}
                            placeholder="메모"
                            onChange={(e) =>
                              handleMokjangFieldChange(mj.id, 'note', e.target.value)
                            }
                            className="text-[#8B95A1] text-[12px]"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveMokjang(mj.id)}
                            aria-label="목장 삭제"
                            className="text-[#8B95A1] hover:text-[#F04452] p-1 shrink-0"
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
          </div>
        )}
      </section>

      {/* =====================================================================
          모드 A: 전체 목장 보기 (selectedMokjangId === 'all')
         ===================================================================== */}
      {selectedMokjangId === 'all' && mokjangs.length === 0 && (
        <section className="bg-[#FFFFFF] rounded-3xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-[#F2F4F6] text-[#8B95A1] flex items-center justify-center mx-auto">
            <Users className="w-6 h-6" />
          </div>
          <div className="text-[16px] font-bold text-[#191F28]">
            등록된 목장이 없습니다
          </div>
          <button
            type="button"
            onClick={() => {
              handleAddMokjang();
              setIsEditingSetup(true);
            }}
            className="h-10 px-4 rounded-2xl bg-[#3182F6] text-[#FFFFFF] text-[13.5px] font-bold inline-flex items-center gap-1.5 active:scale-[0.97]"
          >
            <Plus className="w-4 h-4" />
            <span>첫 목장 추가</span>
          </button>
        </section>
      )}

      {selectedMokjangId === 'all' && mokjangs.length > 0 && (
        <div className="space-y-5">
          {/* 전체 목장 Hero 카드 */}
          <section className="bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-[13px] font-semibold text-[#4E5968]">
                  총 잔액
                </span>
                <div className="text-[30px] font-bold text-[#191F28] tabular-nums mt-1">
                  {formatWon(summary.grandTotalRemaining)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-3 py-1.5 rounded-full bg-[#E8F3FF] text-[#1B64DA] text-[13px] font-bold tabular-nums">
                  소진율 {summary.grandTotalRate}%
                </span>
              </div>
            </div>

            {/* 전체 요약 3열 캡슐 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-[#F9FAFB] rounded-2xl p-4">
                <div className="text-[12px] font-medium text-[#8B95A1]">
                  총 배정
                </div>
                <div className="mt-1 text-[17px] font-bold text-[#4E5968] tabular-nums">
                  {formatWon(summary.grandTotalBudget)}
                </div>
              </div>

              <div className="bg-[#F9FAFB] rounded-2xl p-4">
                <div className="text-[12px] font-medium text-[#8B95A1]">
                  심방비
                </div>
                <div className="mt-1 text-[17px] font-bold text-[#3182F6] tabular-nums">
                  {formatWon(summary.grandVisitationSpent)}{' '}
                  <span className="text-[13px] font-normal text-[#8B95A1]">
                    / {formatWon(summary.grandVisitationBudget)}
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-[#E5E8EB] overflow-hidden">
                  <div
                    className="h-full bg-[#3182F6] rounded-full transition-all duration-300"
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

              <div className="bg-[#F9FAFB] rounded-2xl p-4">
                <div className="text-[12px] font-medium text-[#8B95A1]">
                  회식비
                </div>
                <div className="mt-1 text-[17px] font-bold text-[#191F28] tabular-nums">
                  {formatWon(summary.grandFellowshipSpent)}{' '}
                  <span className="text-[13px] font-normal text-[#8B95A1]">
                    / {formatWon(summary.grandFellowshipBudget)}
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-[#E5E8EB] overflow-hidden">
                  <div
                    className="h-full bg-[#1B64DA] rounded-full transition-all duration-300"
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
          </section>

          {/* 목장별 카드 그리드 */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {summary.stats.map((st) => {
              const display = formatMokjangDisplay(st.mokjang);
              const isOverOrNear =
                st.totalRate >= 85 ||
                st.visitationRemaining < 0 ||
                st.fellowshipRemaining < 0;

              return (
                <div
                  key={st.mokjang.id}
                  className="bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3.5">
                    {/* 카드 상단 */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <h3 className="text-[17px] sm:text-[18px] font-bold text-[#191F28] break-words [word-break:keep-all]">
                            {display.title}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11.5px] sm:text-[12px] font-bold tabular-nums shrink-0 whitespace-nowrap ${
                              isOverOrNear
                                ? 'bg-[#FFEEF0] text-[#F04452]'
                                : 'bg-[#E8F3FF] text-[#1B64DA]'
                            }`}
                          >
                            {st.totalRate}%
                          </span>
                        </div>
                        <div className="text-[12.5px] text-[#8B95A1] mt-0.5 tabular-nums">
                          {st.mokjang.memberCount}명
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-[11px] text-[#8B95A1]">잔액</div>
                        <div
                          className={`text-[15.5px] sm:text-[16px] font-bold tabular-nums whitespace-nowrap ${
                            st.totalRemaining < 0 ? 'text-[#F04452]' : 'text-[#191F28]'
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
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewMokjangTransaction(st.mokjang.id, 'visitation')
                        }
                        className="px-3 py-1.5 rounded-xl bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#4E5968] text-[12px] font-semibold active:scale-[0.97] transition-all duration-150"
                      >
                        + 심방
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenNewMokjangTransaction(st.mokjang.id, 'fellowship')
                        }
                        className="px-3 py-1.5 rounded-xl bg-[#F2F4F6] hover:bg-[#E5E8EB] text-[#4E5968] text-[12px] font-semibold active:scale-[0.97] transition-all duration-150"
                      >
                        + 회식
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedMokjangId(st.mokjang.id)}
                      className="px-3 py-1.5 rounded-xl bg-[#E8F3FF] text-[#1B64DA] text-[12.5px] font-bold flex items-center gap-1 active:scale-[0.97] transition-all duration-150"
                    >
                      <span>상세 {st.transactions.length}건</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </section>

          {/* 목장별 집행 요약표 */}
          <section className="bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <h3 className="text-[16px] sm:text-[17px] font-bold text-[#191F28] min-w-0">
                집행 요약
              </h3>
            </div>

            <div
              className="overflow-x-auto max-w-full"
              role="region"
              tabIndex={0}
              aria-label="목장별 집행 요약표"
            >
              <table className="w-full min-w-[600px] border-collapse border border-[#E5E8EB] text-[12.5px] sm:text-[13px] tabular-nums">
                <thead>
                  <tr className="bg-[#F2F4F6] text-[#191F28] font-bold text-center">
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-left">
                      목장
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                      심방비
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                      심방 잔액
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                      회식비
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                      회식 잔액
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-3 text-right bg-[#E8F3FF] text-[#1B64DA]">
                      총 잔액
                    </th>
                    <th className="border border-[#E5E8EB] py-2.5 px-2.5">소진</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.stats.map((st) => {
                    const display = formatMokjangDisplay(st.mokjang);
                    return (
                      <tr
                        key={st.mokjang.id}
                        onClick={() => setSelectedMokjangId(st.mokjang.id)}
                        className="hover:bg-[#F9FAFB] cursor-pointer transition-colors"
                      >
                        <td className="border border-[#E5E8EB] py-2.5 px-3 whitespace-pre-wrap break-words [word-break:keep-all]">
                          <div className="font-bold text-[#191F28]">
                            {display.title}
                          </div>
                          <div className="text-[12px] text-[#8B95A1]">
                            {st.mokjang.memberCount}명
                          </div>
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                          <span className="font-semibold text-[#191F28]">
                            {formatWon(st.visitationSpent)}
                          </span>{' '}
                          <span className="text-[11.5px] text-[#8B95A1]">
                            / {formatWon(st.mokjang.visitationBudget)}
                          </span>
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-3 text-right font-bold text-[#3182F6]">
                          {formatWon(st.visitationRemaining)}
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-3 text-right">
                          <span className="font-semibold text-[#191F28]">
                            {formatWon(st.fellowshipSpent)}
                          </span>{' '}
                          <span className="text-[11.5px] text-[#8B95A1]">
                            / {formatWon(st.mokjang.fellowshipBudget)}
                          </span>
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-3 text-right font-bold text-[#1B64DA]">
                          {formatWon(st.fellowshipRemaining)}
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-3 text-right font-bold text-[#191F28] bg-[#F9FAFB]">
                          {formatWon(st.totalRemaining)}
                        </td>
                        <td className="border border-[#E5E8EB] py-2.5 px-2.5 text-center font-bold">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11.5px] ${
                              st.totalRate >= 85
                                ? 'bg-[#FFEEF0] text-[#F04452]'
                                : 'bg-[#E8F3FF] text-[#1B64DA]'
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
          </section>
        </div>
      )}

      {/* =====================================================================
          모드 B: 개별 목장 상세 뷰
         ===================================================================== */}
      {selectedStat && selectedDisplay && (
        <div className="space-y-5">
          {/* 개별 목장 Hero 카드 */}
          <section className="bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3 py-1 rounded-full bg-[#191F28] text-[#FFFFFF] text-[12px] font-bold">
                    {selectedDisplay.shortName}
                  </span>
                  <span className="text-[14px] font-semibold text-[#4E5968]">
                    {selectedDisplay.leader
                      ? `${selectedDisplay.leader} · ${selectedStat.mokjang.memberCount}명`
                      : `${selectedStat.mokjang.memberCount}명`}
                  </span>
                </div>

                {selectedStat.mokjang.note && (
                  <p className="mt-1.5 text-[12.5px] text-[#8B95A1] break-words [word-break:keep-all]">
                    {selectedStat.mokjang.note}
                  </p>
                )}

                <div className="mt-3 text-[13px] font-medium text-[#8B95A1]">
                  잔액
                </div>
                <div className="mt-1 text-[30px] font-bold text-[#191F28] tabular-nums">
                  {formatWon(selectedStat.totalRemaining)}
                </div>
                <div className="mt-1 text-[13px] text-[#4E5968] tabular-nums">
                  <strong className="text-[#191F28]">
                    {formatWon(selectedStat.totalSpent)}
                  </strong>{' '}
                  / {formatWon(selectedStat.totalBudget)} · {selectedStat.totalRate}%
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onOpenNewMokjangTransaction(
                      selectedStat.mokjang.id,
                      'visitation'
                    )
                  }
                  className="px-4 py-2.5 rounded-2xl bg-[#3182F6] text-[#FFFFFF] text-[13px] font-semibold active:scale-[0.97] transition-all duration-150"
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
                  className="px-4 py-2.5 rounded-2xl bg-[#E8F3FF] text-[#1B64DA] text-[13px] font-semibold active:scale-[0.97] transition-all duration-150"
                >
                  + 회식비
                </button>
              </div>
            </div>

            {/* 심방비 · 회식비 2열 공용 게이지 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
          </section>

          {/* 사용 내역 리스트 */}
          <section className="bg-[#FFFFFF] rounded-3xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                <h3 className="text-[17px] sm:text-[18px] font-bold text-[#191F28] break-words [word-break:keep-all]">
                  사용 내역
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-[#F2F4F6] text-[#4E5968] text-[12.5px] font-bold tabular-nums shrink-0">
                  {selectedStat.transactions.length}건
                </span>
              </div>
            </div>

            {selectedStat.transactions.length === 0 ? (
              <div className="py-12 text-center bg-[#F9FAFB] rounded-2xl">
                <div className="text-[15px] font-semibold text-[#4E5968]">
                  지출 내역이 없습니다.
                </div>
              </div>
            ) : (
              <div className="space-y-2">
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
                      className="w-full p-3.5 sm:p-4 rounded-2xl bg-[#F9FAFB] hover:bg-[#F2F4F6] flex items-start justify-between gap-3 sm:gap-4 cursor-pointer active:scale-[0.97] transition-all duration-150"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11.5px] font-bold ${
                              isVisitation
                                ? 'bg-[#E8F3FF] text-[#3182F6]'
                                : 'bg-[#E8F3FF] text-[#1B64DA]'
                            }`}
                          >
                            {subLabel}
                          </span>
                          <span className="text-[12.5px] text-[#8B95A1] tabular-nums">
                            {formatShortDate(tx.date)}
                            {showCategory ? ` · ${tx.category}` : ''} ·{' '}
                            {tx.paymentMethod}
                          </span>
                          {tx.evidenceNo && tx.receiptImage && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FFFFFF] text-[#1B64DA] text-[11.5px] font-semibold tabular-nums">
                              증빙 {tx.evidenceNo}
                            </span>
                          )}
                          {!tx.receiptImage && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FFEEF0] text-[#F04452] text-[11.5px] font-semibold">
                              영수증 없음
                            </span>
                          )}
                        </div>

                        <div className="text-[15px] sm:text-[15.5px] font-semibold text-[#191F28] whitespace-pre-wrap break-words [word-break:keep-all]">
                          {tx.title}
                        </div>

                        {tx.memo && (
                          <div className="text-[12.5px] sm:text-[13px] text-[#4E5968] whitespace-pre-wrap break-words [word-break:keep-all]">
                            {tx.memo}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0 tabular-nums pt-0.5">
                        <div className="text-[15.5px] sm:text-[16px] font-bold text-[#191F28] whitespace-nowrap">
                          -{formatWon(tx.amount)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
