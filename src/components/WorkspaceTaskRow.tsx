import React, { useMemo } from 'react';
import {
  Bell,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Circle,
  Paperclip,
  Square,
} from 'lucide-react';
import { Member, TaskItem } from '../types/domain';
import { getTaskProgress } from '../utils/scheduleEngine';
import {
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
} from '../utils/temporalBridge';
import { HandoffStatusBadge, RolePill } from './UiPrimitives';

interface WorkspaceTaskRowProps {
  task: TaskItem;
  ownerLabel: string;
  ownerColorToken: string;
  members: Member[];
  ruleCount: number;
  today: string;
  isExpanded: boolean;
  onToggleExpand: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleChecklistItem: (taskId: string, itemId: string) => void;
  onOpenTask: (taskId: string) => void;
}

/**
 * 작업실 단계 내 단일 스텝 행 + 인라인 체크리스트 펼침 영역.
 * - 체크리스트가 있는 스텝은 기본 펼침 상태로 미완료 항목만 표시한다.
 * - 완료된 체크리스트 항목은 숨겨지며 스텝을 눌러 상세 모달에서 확인할 수 있다.
 */
export const WorkspaceTaskRow: React.FC<WorkspaceTaskRowProps> = ({
  task,
  ownerLabel,
  ownerColorToken,
  members,
  ruleCount,
  today,
  isExpanded,
  onToggleExpand,
  onToggleTaskDone,
  onToggleChecklistItem,
  onOpenTask,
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

  const isOverdue =
    task.status !== 'DONE' && diffCalendarDays(today, task.dueDate) < 0;
  const shortDate = formatKoreanShortDate(task.dueDate).replace(/\s*\(.+\)/, '');

  return (
    <div className="transition-colors duration-150 hover:bg-[#F9FAFB]/80">
      {/* 메인 스텝 행 */}
      <div className="flex items-start justify-between gap-2.5 px-4 py-3 sm:gap-4 sm:px-5 sm:py-3.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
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

          <div className="min-w-0 flex-1">
            {/* 제목 · 기본 메타 (상세 모달 진입점 — 체크리스트 토글과 중첩 금지) */}
            <button
              type="button"
              onClick={() => onOpenTask(task.id)}
              className="block w-full min-w-0 text-left"
            >
              <p
                className={`text-ko-wrap line-clamp-2 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                  task.status === 'DONE'
                    ? 'text-[#8B95A1] line-through'
                    : 'text-[#191F28] hover:text-[#1B64DA]'
                }`}
              >
                {task.title}
              </p>

              {/* 모바일 메타 */}
              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684] sm:hidden">
                <span className="shrink-0 whitespace-nowrap font-medium text-[#4E5968]">
                  {ownerLabel}
                </span>
                {task.ownerKind !== 'INDIVIDUAL' && members.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-[#D1D6DB]">
                      ·
                    </span>
                    <span className="whitespace-nowrap">
                      {members[0].name}
                      {members.length > 1 ? ` 외 ${members.length - 1}` : ''}
                    </span>
                  </>
                )}
                <span aria-hidden="true" className="text-[#D1D6DB]">
                  ·
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${
                    isOverdue
                      ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 text-[11px] font-bold text-[#D92D20]'
                      : 'text-[#6B7684]'
                  }`}
                >
                  {shortDate} ({formatDDayLabel(task.dueDate, today)})
                </span>
              </div>

              {/* 데스크톱 부가 메타 */}
              {(members.length > 0 ||
                task.attachments.length > 0 ||
                ruleCount > 0) && (
                <div className="mt-1 hidden flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-[#8B95A1] sm:flex">
                  {members.length > 0 && (
                    <span className="truncate">
                      {members.map((m) => m.name).join(', ')}
                    </span>
                  )}
                  {task.attachments.length > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[#3182F6] tabular-nums">
                      <Paperclip className="h-3 w-3 shrink-0" />
                      {task.attachments.length}
                    </span>
                  )}
                  {ruleCount > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[#D97706] tabular-nums">
                      <Bell className="h-3 w-3 shrink-0" />
                      {ruleCount}
                    </span>
                  )}
                </div>
              )}
            </button>

            {/* 체크리스트 진행률 요약 칩 + 펼치기/접기 토글 (모바일·데스크톱 공통) */}
            {hasChecklist && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {allChecklistDone ? (
                  <button
                    type="button"
                    onClick={() => onOpenTask(task.id)}
                    aria-label={`${task.title} 완료된 체크리스트 상세 보기`}
                    className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#007A52] touch-manipulation select-none transition-colors duration-150 hover:bg-[#D1F4E5] tabular-nums sm:min-h-[28px] sm:px-2"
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
                    className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#333D4B] touch-manipulation select-none transition-colors duration-150 hover:bg-[#E5E8EB] tabular-nums sm:min-h-[28px] sm:px-2"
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

        {/* 우측 메타: 모바일 compact 배지 / 데스크톱 역할+상태+마감일 */}
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          <div className="hidden items-center gap-1.5 sm:flex">
            <RolePill
              label={ownerLabel}
              colorToken={ownerColorToken}
              prefixDot={task.ownerKind === 'STANDING_ROLE'}
            />
          </div>
          <span className="sm:hidden">
            <HandoffStatusBadge status={task.handoffStatus} compact />
          </span>
          <span className="hidden sm:inline-flex">
            <HandoffStatusBadge status={task.handoffStatus} />
          </span>
          <span
            className={`hidden shrink-0 whitespace-nowrap text-right text-[12px] font-semibold tabular-nums sm:inline ${
              isOverdue
                ? 'rounded-md bg-[#FFF0F1] px-2 py-0.5 font-bold text-[#D92D20]'
                : 'min-w-[84px] text-[#6B7684]'
            }`}
          >
            {shortDate} · {formatDDayLabel(task.dueDate, today)}
          </span>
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
