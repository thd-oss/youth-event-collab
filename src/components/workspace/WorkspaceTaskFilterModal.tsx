import React from 'react';
import { EventItem, PhaseDef, StandingRoleDef, TaskItem } from '../../types/domain';
import { getTasksProgress } from '../../utils/scheduleEngine';
import { WorkspaceScopeFilter } from '../WorkspaceFilterBar';
import { ModalActionBar, TdsModal } from '../TdsModal';

export interface ExecSupportRoleSummary {
  role: StandingRoleDef;
  total: number;
  done: number;
  allDone: boolean;
}

interface WorkspaceTaskFilterModalProps {
  open: boolean;
  activeEvent: EventItem | null;
  phases: PhaseDef[];
  allEventTasks: TaskItem[];
  filteredCount: number;
  myTasksCount: number;
  incompleteTasksCount: number;
  execSupportSummary: ExecSupportRoleSummary[];
  mineOnly: boolean;
  incompleteOnly: boolean;
  selectedPhaseId: string | null;
  scopeFilter: WorkspaceScopeFilter;
  selectedExecRoleId: string | null;
  onToggleMineOnly: () => void;
  onToggleIncompleteOnly: () => void;
  onSelectPhaseId: (phaseId: string | null) => void;
  onSelectScopeFilter: (scope: WorkspaceScopeFilter) => void;
  onSelectExecRoleId: (roleId: string | null) => void;
  onResetAll: () => void;
  onClose: () => void;
}

/**
 * 행사 작업실 [업무] 탭 공용 필터 바텀시트/모달.
 * 임원 직책 연동(STANDING_ROLE) 업무가 없는 행사에서는 협업 범위·임원 직책별 필터를 자동 숨김 처리한다.
 */
export const WorkspaceTaskFilterModal: React.FC<WorkspaceTaskFilterModalProps> = ({
  open,
  activeEvent,
  phases,
  allEventTasks,
  filteredCount,
  myTasksCount,
  incompleteTasksCount,
  execSupportSummary,
  mineOnly,
  incompleteOnly,
  selectedPhaseId,
  scopeFilter,
  selectedExecRoleId,
  onToggleMineOnly,
  onToggleIncompleteOnly,
  onSelectPhaseId,
  onSelectScopeFilter,
  onSelectExecRoleId,
  onResetAll,
  onClose,
}) => {
  const hasStandingTasks = execSupportSummary.length > 0;

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="업무 필터"
      contextMeta={
        activeEvent ? (
          <span className="truncate font-semibold text-[#4E5968]">
            {activeEvent.title}
          </span>
        ) : undefined
      }
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={onResetAll}
              className="whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13px] font-semibold text-[#4E5968]"
            >
              초기화
            </button>
          }
          primary={
            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-2.5 text-[13.5px] font-bold text-white tabular-nums"
            >
              업무 {filteredCount}건 보기
            </button>
          }
        />
      }
    >
      <div className="space-y-t4">
        <div className="space-y-t2">
          <p className="text-[12px] font-semibold text-[#8B95A1]">보기 조건</p>
          <div className="flex flex-wrap gap-t2">
            <button
              type="button"
              aria-pressed={mineOnly}
              onClick={onToggleMineOnly}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                mineOnly
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              내 업무만 ({myTasksCount})
            </button>
            <button
              type="button"
              aria-pressed={incompleteOnly}
              onClick={onToggleIncompleteOnly}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                incompleteOnly
                  ? 'bg-[#3182F6] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              미완료만 ({incompleteTasksCount})
            </button>
          </div>
        </div>

        <div className="space-y-t2">
          <p className="text-[12px] font-semibold text-[#8B95A1]">업무 단계</p>
          <div className="flex flex-wrap gap-t2">
            <button
              type="button"
              onClick={() => onSelectPhaseId(null)}
              className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold tabular-nums transition ${
                selectedPhaseId === null
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              전체 ({allEventTasks.length})
            </button>
            {phases.map((phase) => {
              const pTasks = allEventTasks.filter((t) => t.phaseId === phase.id);
              const pProgress = getTasksProgress(pTasks);
              const active = selectedPhaseId === phase.id;
              return (
                <button
                  key={phase.id}
                  type="button"
                  onClick={() =>
                    onSelectPhaseId(active ? null : phase.id)
                  }
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                    active
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  {phase.name}{' '}
                  {pTasks.length > 0 ? `${pProgress.percent}%` : '0건'}
                </button>
              );
            })}
          </div>
        </div>

        {hasStandingTasks && (
          <>
            <div className="space-y-t2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">
                협업 범위
              </p>
              <div className="flex flex-wrap gap-t2">
                {(
                  [
                    ['all', '전체'],
                    ['tf', 'TF 내부'],
                    ['standing', '임원 담당'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      onSelectScopeFilter(key);
                      onSelectExecRoleId(null);
                    }}
                    className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                      scopeFilter === key && !selectedExecRoleId
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-t2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">
                임원 직책별 보기
              </p>
              <div className="flex flex-wrap gap-t2">
                {execSupportSummary.map(({ role, done, total, allDone }) => {
                  const active = selectedExecRoleId === role.id;
                  return (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => {
                        onSelectExecRoleId(active ? null : role.id);
                        onSelectScopeFilter('all');
                      }}
                      className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                        active
                          ? 'bg-[#191F28] text-white'
                          : 'bg-[#F2F4F6] text-[#4E5968]'
                      }`}
                    >
                      {role.name}{' '}
                      <span className="opacity-75 tabular-nums">
                        {allDone ? '완료' : `${done}/${total}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </TdsModal>
  );
};
