import React, { useMemo } from 'react';
import {
  Bell,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Circle,
  Square,
  Trash2,
} from 'lucide-react';
import { Member, TaskItem } from '../types/domain';
import { getTaskProgress } from '../utils/scheduleEngine';
import {
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
} from '../utils/temporalBridge';
import {
  ExpandableMemberChips,
  HandoffStatusBadge,
  RolePill,
} from './UiPrimitives';

interface WorkspaceTaskRowProps {
  task: TaskItem;
  ownerLabel: string;
  ownerColorToken: string;
  members: Member[];
  ruleCount: number;
  today: string;
  isExpanded: boolean;
  canDelete?: boolean;
  onToggleExpand: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleChecklistItem: (taskId: string, itemId: string) => void;
  onOpenTask: (taskId: string) => void;
  onDeleteTask?: (taskId: string) => void;
}

/**
 * 행사 상세 [업무] 단계 내 단일 업무 행 + 인라인 체크리스트 펼침 영역.
 * - 정보 위계(L1 제목·마감·핸드오프 → L2 역할·담당자 2+겹침 네임칩·첨부/알림 → L3 체크리스트)를
 *   모바일·데스크톱 공통으로 일관되게 정렬한다.
 */
export const WorkspaceTaskRow: React.FC<WorkspaceTaskRowProps> = ({
  task,
  ownerLabel,
  ownerColorToken,
  members,
  ruleCount,
  today,
  isExpanded,
  canDelete = false,
  onToggleExpand,
  onToggleTaskDone,
  onToggleChecklistItem,
  onOpenTask,
  onDeleteTask,
}) => {
  const progress = useMemo(() => getTaskProgress(task), [task]);
  const pendingItems = useMemo(
    () => task.checklist.filter((c) => !c.done),
    [task.checklist]
  );

  const hasChecklist = progress.checklistTotal > 0;
  const checklistPercent = hasChecklist
    ? Math.round((progress.checklistDone / progress.checklistTotal) * 100)
    : 0;
  const allChecklistDone =
    hasChecklist && (pendingItems.length === 0 || task.status === 'DONE');
  const showInlineChecklist =
    task.status !== 'DONE' &&
    hasChecklist &&
    pendingItems.length > 0 &&
    isExpanded;

  const diff = diffCalendarDays(today, task.dueDate);
  const isOverdue = task.status !== 'DONE' && diff < 0;
  const isSoon = task.status !== 'DONE' && diff >= 0 && diff <= 3;
  const shortDate = formatKoreanShortDate(task.dueDate).replace(/\s*\(.+\)/, '');
  const dDay = formatDDayLabel(task.dueDate, today);

  const memberNames = useMemo(
    () => members.map((m) => m.name),
    [members]
  );
  const showRolePill = task.ownerKind !== 'INDIVIDUAL' || members.length === 0;

  return (
    <div className="transition-colors duration-150 [@media(hover:hover)]:hover:bg-[#F9FAFB]/85">
      {/* 메인 업무 행 */}
      <div className="flex items-start gap-2.5 px-4 py-3 sm:px-5 sm:py-3.5">
        <button
          type="button"
          onClick={() => onToggleTaskDone(task.id)}
          aria-label={`${task.title} 완료 전환`}
          className={`ui-target-btn mt-0.5 shrink-0 touch-manipulation select-none transition-colors duration-150 ${
            isOverdue
              ? 'text-[#F04452] hover:text-[#D92D20]'
              : 'text-[#B0B8C1] hover:text-[#3182F6]'
          }`}
        >
          {task.status === 'DONE' ? (
            <CheckCircle2 className="h-[19px] w-[19px] text-[#00A870]" />
          ) : (
            <Circle className="h-[19px] w-[19px]" />
          )}
        </button>

        <div className="min-w-0 flex-1 space-y-1.5">
          {/* L1: 제목 + 핸드오프 배지 + 마감일 + 즉시 삭제 */}
          <div className="flex min-w-0 items-start gap-1.5">
            <button
              type="button"
              onClick={() => onOpenTask(task.id)}
              className="group flex min-w-0 flex-1 items-start justify-between gap-2.5 text-left touch-manipulation"
            >
              <p
                className={`text-ko-wrap line-clamp-2 min-w-0 flex-1 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                  task.status === 'DONE'
                    ? 'text-[#8B95A1] line-through'
                    : 'text-[#191F28] group-hover:text-[#1B64DA]'
                }`}
              >
                {task.title}
              </p>

              <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                <span className="sm:hidden">
                  <HandoffStatusBadge status={task.handoffStatus} compact />
                </span>
                <span className="hidden sm:inline-flex">
                  <HandoffStatusBadge status={task.handoffStatus} />
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap text-[11.5px] font-semibold tabular-nums sm:text-[12px] ${
                    isOverdue
                      ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 font-bold text-[#D92D20]'
                      : isSoon
                      ? 'font-bold text-[#B45309]'
                      : 'text-[#6B7684]'
                  }`}
                >
                  <span className="hidden sm:inline">{shortDate} · </span>
                  {dDay}
                </span>
              </div>
            </button>

            {canDelete && onDeleteTask && (
              <button
                type="button"
                aria-label={`${task.title} 삭제`}
                title="업무 삭제"
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`"${task.title}" 업무를 삭제할까요?`)) {
                    onDeleteTask(task.id);
                  }
                }}
                className="ui-target-btn -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[#B0B8C1] touch-manipulation transition-colors duration-150 hover:bg-[#FFF0F1] hover:text-[#D92D20]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* L2: 역할 + 담당자 2+겹침 네임칩 + 알림 수 (네임칩 클릭은 행 진입과 분리) */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {showRolePill && (
              <RolePill
                label={ownerLabel}
                colorToken={ownerColorToken}
                size="xs"
                prefixDot={task.ownerKind === 'STANDING_ROLE'}
              />
            )}

            {memberNames.length > 0 && (
              <div onClick={(e) => e.stopPropagation()}>
                <ExpandableMemberChips
                  names={memberNames}
                  size="xs"
                  surface="white"
                />
              </div>
            )}

            {ruleCount > 0 && (
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-[#D97706] tabular-nums">
                <Bell className="h-3 w-3 shrink-0" />
                {ruleCount}
              </span>
            )}
          </div>

          {/* L3: 체크리스트 진행률 요약 칩 + 펼치기/접기 토글 */}
          {hasChecklist && (
            <div className="pt-0.5">
              {allChecklistDone ? (
                <button
                  type="button"
                  onClick={() => onOpenTask(task.id)}
                  aria-label={`${task.title} 완료된 체크리스트 상세 보기`}
                  className="inline-flex min-h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#007A52] touch-manipulation select-none transition-colors duration-150 hover:bg-[#D1F4E5] tabular-nums sm:min-h-[28px] sm:px-2"
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {pendingItems.length === 0
                      ? `${progress.checklistDone}/${progress.checklistTotal} · 100%`
                      : `완료 · 체크리스트 ${progress.checklistTotal}건`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggleExpand(task.id)}
                  aria-expanded={showInlineChecklist}
                  aria-label={`${task.title} 하위 체크리스트 ${
                    showInlineChecklist ? '접기' : '펼치기'
                  }`}
                  className="inline-flex min-h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#333D4B] touch-manipulation select-none transition-colors duration-150 hover:bg-[#E5E8EB] tabular-nums sm:min-h-[28px] sm:px-2"
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                  <span>
                    {progress.checklistDone}/{progress.checklistTotal}
                  </span>
                  <span className="text-[#1B64DA]">{checklistPercent}%</span>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-10 overflow-hidden rounded-full bg-[#DCE1E7]"
                  >
                    <span
                      className="block h-full w-full origin-left rounded-full bg-[#3182F6] transition-transform duration-200"
                      style={{
                        transform: `scaleX(${checklistPercent / 100})`,
                      }}
                    />
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-[#6B7684] transition-transform duration-150 ${
                      showInlineChecklist ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 펼쳐진 하위 체크리스트 (세로선 없이 순수 들여쓰기로 계층 분리) */}
      {showInlineChecklist && (
        <div className="pb-3.5 pl-11 pr-4 sm:pl-13 sm:pr-5">
          <ul
            aria-label={`${task.title} 미완료 체크리스트`}
            className="divide-y divide-[#F3F5F8]"
          >
            {pendingItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onToggleChecklistItem(task.id, item.id)}
                  className="flex min-h-[42px] w-full min-w-0 items-start gap-2.5 py-2 text-left text-[13.5px] font-medium leading-snug text-[#333D4B] touch-manipulation select-none transition-transform duration-150 active:scale-[0.99] hover:text-[#191F28] sm:min-h-[36px] sm:gap-2 sm:py-1.5 sm:text-[13px]"
                >
                  <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#9DA6B1] transition-colors duration-150 hover:text-[#3182F6]" />
                  <span className="text-ko-wrap min-w-0 flex-1">{item.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
