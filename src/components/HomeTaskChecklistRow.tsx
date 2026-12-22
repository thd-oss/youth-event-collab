import React from 'react';
import {
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Circle,
  Paperclip,
  Square,
} from 'lucide-react';
import { Member, TaskItem } from '../types/domain';
import { getTaskProgress } from '../utils/scheduleEngine';
import { diffCalendarDays, formatDDayLabel } from '../utils/temporalBridge';

export interface HomeTaskChecklistRowProps {
  task: TaskItem;
  today: string;
  memberById: ReadonlyMap<string, Member>;
  currentMemberId: string;
  isChecklistExpanded: boolean;
  onToggleChecklistExpanded: (taskId: string) => void;
  onOpenTask: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleChecklistItem: (taskId: string, itemId: string) => void;
}

/**
 * 홈 '할 일' 카드 내부 단일 업무 + 하위 체크리스트 행.
 * - 체크리스트가 있는 업무는 기본 펼침 상태로 노출하고, 진행 카운트 버튼(0/5 ▾)으로 접기/펼치기 전환.
 * - 홈 화면에서 체크리스트 항목을 바로 체크/해제할 수 있으며, 상위 업무 완료/상세 진입과 단일 진실 원천을 공유한다.
 */
export const HomeTaskChecklistRow: React.FC<HomeTaskChecklistRowProps> = ({
  task,
  today,
  memberById,
  currentMemberId,
  isChecklistExpanded,
  onToggleChecklistExpanded,
  onOpenTask,
  onToggleTaskDone,
  onToggleChecklistItem,
}) => {
  const progress = getTaskProgress(task);
  const hasChecklist = progress.checklistTotal > 0;
  const checklistPercent = hasChecklist
    ? Math.round((progress.checklistDone / progress.checklistTotal) * 100)
    : 0;
  const diff = diffCalendarDays(today, task.dueDate);
  const isOverdue = diff < 0;
  const isSoon = diff >= 0 && diff <= 7;

  return (
    <div
      data-home-task-row-id={task.id}
      className="@container py-1.5 first:pt-1 last:pb-0.5"
    >
      {/* 상위 업무 행 */}
      <div className="flex items-center justify-between gap-t2 py-1 transition-colors duration-150 hover:bg-[#F8FAFC] @min-[520px]:rounded-xl @min-[520px]:px-2">
        <div className="flex min-w-0 flex-1 items-start gap-t2">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className={`ui-target-btn mt-0.5 flex shrink-0 items-center justify-center touch-manipulation select-none transition-colors duration-150 ${
              isOverdue
                ? 'text-[#F04452] hover:text-[#D92D20]'
                : 'text-ink-subtle hover:text-brand-primary'
            }`}
          >
            {task.status === 'DONE' ? (
              <CheckCircle2 className="h-[18px] w-[18px] text-[#00A870]" />
            ) : (
              <Circle className="h-[18px] w-[18px]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenTask(task.id)}
            className="group min-w-0 flex-1 text-left touch-manipulation"
          >
            <p className="text-ko-wrap line-clamp-2 text-[13.5px] font-semibold leading-snug text-ink-primary group-hover:text-brand-primary">
              {task.title}
            </p>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-t2">
          {hasChecklist && (
            <button
              type="button"
              onClick={() => onToggleChecklistExpanded(task.id)}
              aria-expanded={isChecklistExpanded}
              aria-label={`${task.title} 체크리스트 ${
                isChecklistExpanded ? '접기' : '펼치기'
              }`}
              className={`ui-target-btn inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                checklistPercent === 100
                  ? 'bg-[#ECFDF5] text-[#007A52] hover:bg-[#D1FAE5]'
                  : 'bg-surface-canvas text-ink-secondary hover:bg-line'
              }`}
            >
              <CheckSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {progress.checklistDone}/{progress.checklistTotal}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={`h-3 w-3 shrink-0 text-ink-subtle transition-transform duration-150 ${
                  isChecklistExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>
          )}
          {task.attachments.length > 0 && (
            <span className="hidden shrink-0 items-center gap-0.5 text-[11px] text-ink-subtle tabular-nums @min-[460px]:inline-flex">
              <Paperclip className="h-3 w-3 shrink-0" />
              {task.attachments.length}
            </span>
          )}
          <span
            className={`shrink-0 whitespace-nowrap text-[11.5px] tabular-nums ${
              isOverdue
                ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 font-bold text-[#D92D20]'
                : isSoon
                ? 'font-bold text-[#B45309]'
                : 'font-medium text-ink-subtle'
            }`}
          >
            {formatDDayLabel(task.dueDate, today)}
          </span>
        </div>
      </div>

      {/* 펼쳐진 하위 체크리스트 (기본 펼침 · 홈에서 바로 체크 가능) */}
      {hasChecklist && isChecklistExpanded && (
        <ul
          aria-label={`${task.title} 체크리스트`}
          className="mt-t1 mb-t1 ml-[26px] space-y-0.5 border-l border-surface-recessed pl-3 @min-[520px]:ml-[34px]"
        >
          {task.checklist.map((item) => {
            const assignedMembers = (item.assigneeMemberIds || [])
              .map((id) => memberById.get(id))
              .filter((m): m is Member => Boolean(m));
            const includesMe = assignedMembers.some(
              (m) => m.id === currentMemberId
            );
            const assignedLabel =
              assignedMembers.length === 1
                ? assignedMembers[0].name
                : assignedMembers.length > 1
                ? `${assignedMembers[0].name} 외 ${assignedMembers.length - 1}`
                : '';

            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onToggleChecklistItem(task.id, item.id)}
                  aria-pressed={item.done}
                  className="group/chk flex min-h-[34px] w-full items-start justify-between gap-t2 rounded-lg px-1.5 py-1.5 text-left touch-manipulation select-none transition-colors duration-150 hover:bg-surface-subtle active:scale-[0.99]"
                >
                  <span className="flex min-w-0 flex-1 items-start gap-t2">
                    {item.done ? (
                      <CheckSquare
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]"
                      />
                    ) : (
                      <Square
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#9DA6B1] transition-colors duration-150 group-hover/chk:text-brand-primary"
                      />
                    )}
                    <span
                      className={`text-ko-wrap min-w-0 flex-1 text-[13px] font-medium leading-snug ${
                        item.done
                          ? 'text-ink-subtle line-through'
                          : 'text-ink-secondary group-hover/chk:text-ink-primary'
                      }`}
                    >
                      {item.text}
                    </span>
                  </span>

                  {assignedLabel && (
                    <span
                      className={`mt-0.5 shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                        includesMe
                          ? 'bg-brand-soft text-brand-primary'
                          : 'bg-surface-canvas text-ink-muted'
                      }`}
                    >
                      {assignedLabel}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
