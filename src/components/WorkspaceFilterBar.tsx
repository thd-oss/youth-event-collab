import React from 'react';
import {
  Check,
  CheckSquare,
  ChevronRight,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { COLOR_PALETTE, PhaseDef, TaskItem } from '../types/domain';
import { getTasksProgress } from '../utils/scheduleEngine';

export type WorkspaceScopeFilter = 'all' | 'tf' | 'standing' | 'handoff';

const SCOPE_LABELS: Record<WorkspaceScopeFilter, string> = {
  all: '전체',
  tf: 'TF 내부',
  standing: '임원 협업',
  handoff: '핸드오프 대기',
};

interface WorkspaceFilterBarProps {
  phases: PhaseDef[];
  allEventTasks: TaskItem[];
  selectedPhaseId: string | null;
  selectedExecRoleName: string | null;
  scopeFilter: WorkspaceScopeFilter;
  activeFilterCount: number;
  expandableChecklistCount: number;
  hasAnyExpandedChecklist: boolean;
  onSelectPhase: (phaseId: string | null) => void;
  onClearExecRole: () => void;
  onClearScope: () => void;
  onResetAllFilters: () => void;
  onOpenFilterSheet: () => void;
  onToggleAllChecklists: () => void;
}

/**
 * 작업실 단일 행 단계 스테퍼 + 통합 필터/체크리스트 토글 바.
 * - 데스크톱: 5단계 진행률 스테퍼 + 공용 필터 시트 버튼 + 실제 활성화된 필터 제거 칩 + 체크 접기/펼치기.
 * - 모바일: 가로 스크롤 1탭 단계 칩 + 체크 접기/펼치기 + 활성 필터 제거 바.
 */
export const WorkspaceFilterBar: React.FC<WorkspaceFilterBarProps> = ({
  phases,
  allEventTasks,
  selectedPhaseId,
  selectedExecRoleName,
  scopeFilter,
  activeFilterCount,
  expandableChecklistCount,
  hasAnyExpandedChecklist,
  onSelectPhase,
  onClearExecRole,
  onClearScope,
  onResetAllFilters,
  onOpenFilterSheet,
  onToggleAllChecklists,
}) => {
  const activeNonPhaseCount =
    (selectedExecRoleName ? 1 : 0) + (scopeFilter !== 'all' ? 1 : 0);

  return (
    <>
      {/* 데스크톱 단일 행 단계 스테퍼 + 필터 바 */}
      <section className="hidden items-center justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-2.5 shadow-2xs md:flex">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto touch-pan-x">
          <button
            type="button"
            onClick={() => onSelectPhase(null)}
            className={`shrink-0 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150 ${
              selectedPhaseId === null
                ? 'border-[#191F28] bg-[#191F28] text-white'
                : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#B0B8C1]'
            }`}
          >
            전체 {allEventTasks.length}
          </button>

          {phases.map((phase, idx) => {
            const pTasks = allEventTasks.filter((t) => t.phaseId === phase.id);
            const pProgress = getTasksProgress(pTasks);
            const isComplete = pTasks.length > 0 && pProgress.percent === 100;
            const isSelected = selectedPhaseId === phase.id;
            const pColor = COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;

            return (
              <React.Fragment key={phase.id}>
                {idx > 0 && (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#D1D6DB]" />
                )}
                <button
                  type="button"
                  onClick={() =>
                    onSelectPhase(selectedPhaseId === phase.id ? null : phase.id)
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[12px] font-semibold transition-colors duration-150 ${
                    isSelected
                      ? 'border-[#3182F6] bg-[#E8F3FF]/70 text-[#1B64DA]'
                      : isComplete
                      ? 'border-[#E5E8EB] bg-[#F9FAFB] text-[#007A52]'
                      : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#B0B8C1]'
                  }`}
                >
                  <span
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white tabular-nums"
                    style={{
                      backgroundColor: isComplete ? '#00A870' : pColor.bg,
                    }}
                  >
                    {isComplete ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                  </span>
                  <span>{phase.name}</span>
                  <span className="text-[11px] text-[#8B95A1] tabular-nums">
                    {pTasks.length > 0 ? `${pProgress.percent}%` : '0건'}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 border-l border-[#F2F4F6] pl-3">
          {selectedExecRoleName && (
            <button
              type="button"
              onClick={onClearExecRole}
              aria-label={`${selectedExecRoleName} 필터 해제`}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#1B64DA] transition-colors duration-150 hover:bg-[#DCEBFF]"
            >
              <span>{selectedExecRoleName}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          )}
          {scopeFilter !== 'all' && (
            <button
              type="button"
              onClick={onClearScope}
              aria-label={`${SCOPE_LABELS[scopeFilter]} 필터 해제`}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#1B64DA] transition-colors duration-150 hover:bg-[#DCEBFF]"
            >
              <span>{SCOPE_LABELS[scopeFilter]}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFilterSheet}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[12px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
              activeNonPhaseCount > 0
                ? 'border-[#191F28] bg-[#191F28] text-white'
                : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:bg-[#F9FAFB] hover:text-[#191F28]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>필터</span>
            {activeNonPhaseCount > 0 && (
              <span className="tabular-nums">{activeNonPhaseCount}</span>
            )}
          </button>

          {expandableChecklistCount > 0 && (
            <button
              type="button"
              onClick={onToggleAllChecklists}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] touch-manipulation select-none transition-colors duration-150 hover:bg-[#F9FAFB] hover:text-[#191F28]"
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
              <span>{hasAnyExpandedChecklist ? '체크 접기' : '체크 펼치기'}</span>
            </button>
          )}
        </div>
      </section>

      {/* 모바일: 풀블리드 가로 스크롤 1탭 단계 칩 + 체크 접기/펼치기 */}
      <div className="space-y-1.5 md:hidden">
        <div className="flex items-center gap-2 bg-white py-2 pr-4">
          <div
            className="no-scrollbar flex min-w-0 flex-1 snap-x items-center gap-1.5 overflow-x-auto pl-4 pr-5 touch-pan-x [mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)]"
          >
            <button
              type="button"
              onClick={() => onSelectPhase(null)}
              className={`min-h-[32px] shrink-0 snap-start whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                selectedPhaseId === null
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              전체 {allEventTasks.length}
            </button>
            {phases.map((phase) => {
              const pTasks = allEventTasks.filter((t) => t.phaseId === phase.id);
              const pProgress = getTasksProgress(pTasks);
              const isSelected = selectedPhaseId === phase.id;
              return (
                <button
                  key={phase.id}
                  type="button"
                  onClick={() =>
                    onSelectPhase(selectedPhaseId === phase.id ? null : phase.id)
                  }
                  className={`min-h-[32px] shrink-0 snap-start whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                    isSelected
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  {phase.name}
                  {pTasks.length > 0 ? ` ${pProgress.percent}%` : ''}
                </button>
              );
            })}
          </div>

          {expandableChecklistCount > 0 && (
            <button
              type="button"
              onClick={onToggleAllChecklists}
              className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#E5E8EB] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] touch-manipulation select-none active:bg-[#F2F4F6]"
            >
              <CheckSquare className="h-3 w-3 shrink-0 text-[#3182F6]" />
              <span>{hasAnyExpandedChecklist ? '접기' : '펼치기'}</span>
            </button>
          )}
        </div>

        {/* 모바일 활성 비-단계 필터 표시 바 */}
        {activeFilterCount > 0 && activeNonPhaseCount > 0 && (
          <div className="flex items-center justify-between gap-2 bg-[#FAFBFD] px-4 py-2 text-[12px]">
            <div className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto">
              {selectedExecRoleName && (
                <button
                  type="button"
                  onClick={onClearExecRole}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]"
                >
                  <span>{selectedExecRoleName}</span>
                  <X className="h-3 w-3 shrink-0" />
                </button>
              )}
              {scopeFilter !== 'all' && (
                <button
                  type="button"
                  onClick={onClearScope}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]"
                >
                  <span>{SCOPE_LABELS[scopeFilter]}</span>
                  <X className="h-3 w-3 shrink-0" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onResetAllFilters}
              className="shrink-0 whitespace-nowrap font-semibold text-[#6B7684] underline"
            >
              초기화
            </button>
          </div>
        )}
      </div>
    </>
  );
};
