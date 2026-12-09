import React from 'react';
import {
  Check,
  CheckSquare,
  ChevronRight,
  SlidersHorizontal,
  User,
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
  myTasksCount: number;
  incompleteTasksCount: number;
  mineOnly: boolean;
  incompleteOnly: boolean;
  selectedPhaseId: string | null;
  selectedExecRoleName: string | null;
  scopeFilter: WorkspaceScopeFilter;
  expandableChecklistCount: number;
  hasAnyExpandedChecklist: boolean;
  onToggleMineOnly: () => void;
  onToggleIncompleteOnly: () => void;
  onSelectPhase: (phaseId: string | null) => void;
  onClearExecRole: () => void;
  onClearScope: () => void;
  onOpenFilterSheet: () => void;
  onToggleAllChecklists: () => void;
}

/**
 * 실행 집중형 업무 탭 컨트롤 레일 (모바일 + 데스크톱 단일 구조).
 * - 1행: 원탭 실행 토글('내 업무' · '미완료') + 활성 필터 칩 + 통합 [필터] 시트 + 체크 접기/펼치기.
 * - 2행: 단계 진행률 스테퍼 (1탭 단계 집중 보기).
 */
export const WorkspaceFilterBar: React.FC<WorkspaceFilterBarProps> = ({
  phases,
  allEventTasks,
  myTasksCount,
  incompleteTasksCount,
  mineOnly,
  incompleteOnly,
  selectedPhaseId,
  selectedExecRoleName,
  scopeFilter,
  expandableChecklistCount,
  hasAnyExpandedChecklist,
  onToggleMineOnly,
  onToggleIncompleteOnly,
  onSelectPhase,
  onClearExecRole,
  onClearScope,
  onOpenFilterSheet,
  onToggleAllChecklists,
}) => {
  const activeSheetFilterCount =
    (selectedExecRoleName ? 1 : 0) + (scopeFilter !== 'all' ? 1 : 0);

  return (
    <section className="space-y-2 border-y border-[#E5E8EB]/80 bg-[#F7F9FC] px-4 py-2.5 md:space-y-2.5 md:border-0 md:bg-transparent md:px-0.5 md:py-0">
      {/* 1행: 실행 빠른 토글(내 업무 · 미완료) + 통합 필터 + 체크리스트 토글 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={mineOnly}
            onClick={onToggleMineOnly}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1 text-[12px] font-bold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
              mineOnly
                ? 'bg-[#191F28] text-white shadow-2xs'
                : 'bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] hover:text-[#191F28]'
            }`}
          >
            <User className="h-3.5 w-3.5 shrink-0" />
            <span>내 업무</span>
            <span
              className={mineOnly ? 'text-white/80' : 'text-[#8B95A1]'}
            >
              {myTasksCount}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={incompleteOnly}
            onClick={onToggleIncompleteOnly}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1 text-[12px] font-bold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
              incompleteOnly
                ? 'bg-[#3182F6] text-white shadow-2xs'
                : 'bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] hover:text-[#191F28]'
            }`}
          >
            <span>미완료</span>
            <span
              className={incompleteOnly ? 'text-white/85' : 'text-[#8B95A1]'}
            >
              {incompleteTasksCount}
            </span>
          </button>

          {selectedExecRoleName && (
            <button
              type="button"
              onClick={onClearExecRole}
              aria-label={`${selectedExecRoleName} 필터 해제`}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1 text-[12px] font-semibold text-[#1B64DA] touch-manipulation transition-colors duration-150 hover:bg-[#DCEBFF]"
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
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1 text-[12px] font-semibold text-[#1B64DA] touch-manipulation transition-colors duration-150 hover:bg-[#DCEBFF]"
            >
              <span>{SCOPE_LABELS[scopeFilter]}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {expandableChecklistCount > 0 && (
            <button
              type="button"
              onClick={onToggleAllChecklists}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1 text-[12px] font-semibold text-[#4E5968] ring-1 ring-[#E2E7EE] touch-manipulation select-none transition-colors duration-150 hover:text-[#191F28]"
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
              <span>{hasAnyExpandedChecklist ? '체크 접기' : '체크 펼치기'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFilterSheet}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-[12px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
              activeSheetFilterCount > 0
                ? 'bg-[#191F28] text-white'
                : 'bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] hover:text-[#191F28]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>필터</span>
            {activeSheetFilterCount > 0 && (
              <span className="tabular-nums">{activeSheetFilterCount}</span>
            )}
          </button>
        </div>
      </div>

      {/* 2행: 단계 진행률 스테퍼 (모바일 가로 스냅 스크롤 / PC 1행 레일) */}
      <div className="no-scrollbar -mx-4 flex snap-x items-center gap-1.5 overflow-x-auto px-4 py-0.5 touch-pan-x md:mx-0 md:px-0">
        <button
          type="button"
          onClick={() => onSelectPhase(null)}
          className={`min-h-[32px] shrink-0 snap-start whitespace-nowrap rounded-xl px-3 py-1 text-[12px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
            selectedPhaseId === null
              ? 'bg-[#191F28] text-white shadow-2xs'
              : 'bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] hover:text-[#191F28]'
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
                <ChevronRight
                  aria-hidden="true"
                  className="hidden h-3.5 w-3.5 shrink-0 text-[#C4CCD4] md:block"
                />
              )}
              <button
                type="button"
                onClick={() =>
                  onSelectPhase(selectedPhaseId === phase.id ? null : phase.id)
                }
                className={`inline-flex min-h-[32px] shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-[12px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
                  isSelected
                    ? 'bg-[#EEF5FF] text-[#1B64DA] ring-1 ring-[#3182F6]'
                    : isComplete
                    ? 'bg-white/75 text-[#007A52] ring-1 ring-[#DCE5EE]'
                    : 'bg-white text-[#333D4B] ring-1 ring-[#E2E7EE] hover:bg-white'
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
                  {pTasks.length > 0 ? `${pProgress.percent}%` : '0'}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
};
