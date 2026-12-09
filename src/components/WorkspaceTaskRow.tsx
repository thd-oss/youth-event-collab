import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Circle,
  ListPlus,
  Settings2,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Member, TaskItem } from '../types/domain';
import { getTaskProgress } from '../utils/scheduleEngine';
import {
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
} from '../utils/temporalBridge';
import { ExpandableMemberChips, RolePill } from './UiPrimitives';

interface WorkspaceTaskRowProps {
  task: TaskItem;
  ownerLabel: string;
  ownerColorToken: string;
  members: Member[];
  /** 체크리스트 항목별 지정 가능한 후보 회원 (행사 담당자 + 회장) */
  candidateMembers?: Member[];
  /** 기존 배정 회원 이름 해석용 전체 멤버 목록 */
  allMembers?: Member[];
  /** 대표 소통 창구(회장) 회원 ID 목록 */
  presidentMemberIds?: string[];
  ruleCount: number;
  today: string;
  isExpanded: boolean;
  isAddingChecklist: boolean;
  isHighlighted?: boolean;
  canEdit?: boolean;
  canRemind?: boolean;
  canDelete?: boolean;
  onToggleExpand: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleChecklistItem: (taskId: string, itemId: string) => void;
  onStartAddChecklist: (taskId: string) => void;
  onCloseAddChecklist: () => void;
  onAddChecklistItem?: (taskId: string, text: string) => void;
  onDeleteChecklistItem?: (taskId: string, itemId: string) => void;
  onToggleChecklistAssignee?: (
    taskId: string,
    itemId: string,
    memberId: string
  ) => void;
  onOpenTaskReminder?: (task: TaskItem) => void;
  onOpenTaskSettings: (taskId: string) => void;
  onDeleteTask?: (taskId: string) => void;
}

/**
 * 행사 상세 [업무] 단계 내 단일 업무 행 + 인라인 체크리스트 직접 편집.
 * - 제목 탭: 체크리스트 접기/펼치기(바텀시트 자동 호출 없음).
 * - 우측 기호 액션: 체크리스트 추가(ListPlus) · 알림(Bell) · 세부 설정(Settings2) · 삭제(Trash2).
 * - 체크리스트 삭제는 확인 팝업 없이 즉시 반영되며, 업무 삭제는 window.confirm 확인 후 삭제한다.
 */
export const WorkspaceTaskRow: React.FC<WorkspaceTaskRowProps> = ({
  task,
  ownerLabel,
  ownerColorToken,
  members,
  candidateMembers = [],
  allMembers = [],
  presidentMemberIds = [],
  ruleCount,
  today,
  isExpanded,
  isAddingChecklist,
  isHighlighted = false,
  canEdit = false,
  canRemind = false,
  canDelete = false,
  onToggleExpand,
  onToggleTaskDone,
  onToggleChecklistItem,
  onStartAddChecklist,
  onCloseAddChecklist,
  onAddChecklistItem,
  onDeleteChecklistItem,
  onToggleChecklistAssignee,
  onOpenTaskReminder,
  onOpenTaskSettings,
  onDeleteTask,
}) => {
  const [newCheckText, setNewCheckText] = useState('');
  const [openAssigneeItemId, setOpenAssigneeItemId] = useState<string | null>(
    null
  );
  const checkFormRef = useRef<HTMLFormElement | null>(null);
  const checkInputRef = useRef<HTMLInputElement | null>(null);
  const newCheckTextRef = useRef('');
  newCheckTextRef.current = newCheckText;

  const presidentSet = useMemo(
    () => new Set(presidentMemberIds),
    [presidentMemberIds]
  );

  const memberById = useMemo(() => {
    const map = new Map<string, Member>();
    allMembers.forEach((m) => map.set(m.id, m));
    candidateMembers.forEach((m) => map.set(m.id, m));
    members.forEach((m) => map.set(m.id, m));
    return map;
  }, [allMembers, candidateMembers, members]);

  useEffect(() => {
    if (!isExpanded && openAssigneeItemId !== null) {
      setOpenAssigneeItemId(null);
    }
  }, [isExpanded, openAssigneeItemId]);

  useEffect(() => {
    if (!openAssigneeItemId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(`[data-checklist-assignee-area="${openAssigneeItemId}"]`)
      ) {
        return;
      }
      setOpenAssigneeItemId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenAssigneeItemId(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openAssigneeItemId]);

  // 추가 모드가 켜질 때만 명시적으로 포커스 (autoFocus 제거로 탭 재진입 시 자판 자동 호출 차단)
  useEffect(() => {
    if (!isAddingChecklist) {
      setNewCheckText('');
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      checkInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isAddingChecklist]);

  // 빈 상태로 바깥 영역을 터치·클릭하면 즉시 인라인 입력창 닫기
  useEffect(() => {
    if (!isAddingChecklist) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (newCheckTextRef.current.trim().length > 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (checkFormRef.current?.contains(target)) return;
      if (target.closest(`[data-checklist-add-toggle="${task.id}"]`)) return;
      onCloseAddChecklist();
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [isAddingChecklist, task.id, onCloseAddChecklist]);

  const progress = useMemo(() => getTaskProgress(task), [task]);
  const hasChecklist = progress.checklistTotal > 0;
  const checklistPercent = hasChecklist
    ? Math.round((progress.checklistDone / progress.checklistTotal) * 100)
    : 0;
  const allChecklistDone =
    hasChecklist && progress.checklistDone === progress.checklistTotal;
  const showChecklistArea = (hasChecklist && isExpanded) || isAddingChecklist;

  const diff = diffCalendarDays(today, task.dueDate);
  const isOverdue = task.status !== 'DONE' && diff < 0;
  const isSoon = task.status !== 'DONE' && diff >= 0 && diff <= 3;
  const shortDate = formatKoreanShortDate(task.dueDate).replace(/\s*\(.+\)/, '');
  const dDay = formatDDayLabel(task.dueDate, today);

  const memberNames = useMemo(() => members.map((m) => m.name), [members]);
  const showRolePill = task.ownerKind !== 'INDIVIDUAL' || members.length === 0;

  const handleSubmitChecklist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCheckText.trim();
    if (!trimmed || !onAddChecklistItem) return;
    onAddChecklistItem(task.id, trimmed);
    setNewCheckText('');
  };

  return (
    <div
      data-task-row-id={task.id}
      className={`transition-colors duration-200 ${
        isHighlighted
          ? 'bg-[#EEF5FF]/70'
          : '[@media(hover:hover)]:hover:bg-[#F9FAFB]/85'
      }`}
    >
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
          {/* L1: 제목(탭 시 체크리스트 접기/펼치기) + 핸드오프 배지 + 마감일 */}
          <div className="flex min-w-0 items-start justify-between gap-2.5">
            {hasChecklist ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => onToggleExpand(task.id)}
                className="group min-w-0 flex-1 text-left touch-manipulation"
              >
                <p
                  className={`text-ko-wrap line-clamp-2 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                    task.status === 'DONE'
                      ? 'text-[#8B95A1] line-through'
                      : 'text-[#191F28] group-hover:text-[#1B64DA]'
                  }`}
                >
                  {task.title}
                </p>
              </button>
            ) : (
              <p
                className={`text-ko-wrap line-clamp-2 min-w-0 flex-1 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                  task.status === 'DONE'
                    ? 'text-[#8B95A1] line-through'
                    : 'text-[#191F28]'
                }`}
              >
                {task.title}
              </p>
            )}

            <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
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
          </div>

          {/* L2: 역할 · 담당자 네임칩 · 체크 진행률 + 우측 기호 액션(체크추가 · 알림 · 세부 · 삭제) */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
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

              {hasChecklist && (
                <button
                  type="button"
                  onClick={() => onToggleExpand(task.id)}
                  aria-expanded={isExpanded}
                  aria-label={`${task.title} 체크리스트 ${
                    isExpanded ? '접기' : '펼치기'
                  }`}
                  className={`inline-flex min-h-[26px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                    allChecklistDone
                      ? 'bg-[#E6F9F1] text-[#007A52] hover:bg-[#D1F4E5]'
                      : 'bg-[#F2F4F6] text-[#333D4B] hover:bg-[#E5E8EB]'
                  }`}
                >
                  <CheckSquare
                    className={`h-3 w-3 shrink-0 ${
                      allChecklistDone ? 'text-[#00A870]' : 'text-[#3182F6]'
                    }`}
                  />
                  <span>
                    {progress.checklistDone}/{progress.checklistTotal}
                  </span>
                  <span
                    className={
                      allChecklistDone ? 'text-[#007A52]' : 'text-[#1B64DA]'
                    }
                  >
                    {checklistPercent}%
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 text-[#6B7684] transition-transform duration-150 ${
                      isExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {/* 우측 기호 액션 그룹 */}
            <div className="flex shrink-0 items-center gap-0.5">
              {canEdit && onAddChecklistItem && (
                <button
                  type="button"
                  data-checklist-add-toggle={task.id}
                  aria-label={`${task.title} 체크리스트 추가`}
                  aria-pressed={isAddingChecklist}
                  title="체크리스트 추가"
                  onClick={() => {
                    if (isAddingChecklist) {
                      onCloseAddChecklist();
                    } else {
                      onStartAddChecklist(task.id);
                    }
                  }}
                  className={`ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg touch-manipulation transition-colors duration-150 ${
                    isAddingChecklist
                      ? 'bg-[#EEF5FF] text-[#1B64DA]'
                      : 'text-[#8B95A1] hover:bg-[#EEF5FF] hover:text-[#1B64DA]'
                  }`}
                >
                  <ListPlus className="h-3.5 w-3.5" />
                </button>
              )}

              {canRemind && onOpenTaskReminder ? (
                <button
                  type="button"
                  aria-label={`${task.title} 알림 보내기`}
                  title={
                    ruleCount > 0
                      ? `알림 보내기 (자동 알림 ${ruleCount}건)`
                      : '알림 보내기'
                  }
                  onClick={() => onOpenTaskReminder(task)}
                  className={`ui-target-btn inline-flex h-7 shrink-0 items-center justify-center gap-0.5 rounded-lg px-1.5 touch-manipulation transition-colors duration-150 ${
                    ruleCount > 0
                      ? 'text-[#D97706] hover:bg-[#FEF3C7]/70'
                      : 'text-[#8B95A1] hover:bg-[#FEF3C7]/60 hover:text-[#D97706]'
                  }`}
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  {ruleCount > 0 && (
                    <span className="text-[11px] font-bold tabular-nums">
                      {ruleCount}
                    </span>
                  )}
                </button>
              ) : (
                ruleCount > 0 && (
                  <span className="inline-flex h-7 shrink-0 items-center gap-0.5 px-1 text-[11px] font-semibold text-[#D97706] tabular-nums">
                    <Bell className="h-3.5 w-3.5 shrink-0" />
                    {ruleCount}
                  </span>
                )
              )}

              <button
                type="button"
                aria-label={`${task.title} 세부 설정`}
                title="세부 설정"
                onClick={() => onOpenTaskSettings(task.id)}
                className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8B95A1] touch-manipulation transition-colors duration-150 hover:bg-[#F2F4F6] hover:text-[#191F28]"
              >
                <Settings2 className="h-3.5 w-3.5" />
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
                  className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#B0B8C1] touch-manipulation transition-colors duration-150 hover:bg-[#FFF0F1] hover:text-[#D92D20]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 펼쳐진 하위 체크리스트 + 인라인 체크리스트 입력창 */}
      {showChecklistArea && (
        <div className="space-y-2 pb-3.5 pl-11 pr-4 sm:pl-13 sm:pr-5">
          {hasChecklist && isExpanded && (
            <ul
              aria-label={`${task.title} 체크리스트`}
              className="divide-y divide-[#F3F5F8]"
            >
              {task.checklist.map((item) => {
                const assignedIds = item.assigneeMemberIds || [];
                const assignedMembers = assignedIds
                  .map((id) => memberById.get(id))
                  .filter((m): m is Member => Boolean(m));
                const hasPresidentAssigned = assignedMembers.some((m) =>
                  presidentSet.has(m.id)
                );
                const canAssignItem =
                  canEdit &&
                  Boolean(onToggleChecklistAssignee) &&
                  candidateMembers.length > 0;
                const isPickerOpen = openAssigneeItemId === item.id;
                const assignedSummary =
                  assignedMembers.length === 1
                    ? assignedMembers[0].name
                    : assignedMembers.length > 1
                    ? `${assignedMembers[0].name} 외 ${assignedMembers.length - 1}`
                    : '';

                return (
                  <li
                    key={item.id}
                    data-checklist-assignee-area={item.id}
                    className="space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleChecklistItem(task.id, item.id)}
                        className="flex min-h-[38px] min-w-0 flex-1 items-start gap-2.5 py-1.5 text-left text-[13.5px] font-medium leading-snug touch-manipulation select-none transition-transform duration-150 active:scale-[0.99] sm:min-h-[34px] sm:gap-2 sm:text-[13px]"
                      >
                        {item.done ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#9DA6B1] transition-colors duration-150 hover:text-[#3182F6]" />
                        )}
                        <span
                          className={`text-ko-wrap min-w-0 flex-1 ${
                            item.done
                              ? 'text-[#8B95A1] line-through'
                              : 'text-[#333D4B] hover:text-[#191F28]'
                          }`}
                        >
                          {item.text}
                        </span>
                      </button>

                      <div className="mt-1 flex shrink-0 items-center gap-1">
                        {assignedMembers.length > 0 ? (
                          canAssignItem ? (
                            <button
                              type="button"
                              aria-expanded={isPickerOpen}
                              aria-label={`${item.text} 담당자 변경 (${assignedSummary})`}
                              title="체크리스트 담당자 변경"
                              onClick={() =>
                                setOpenAssigneeItemId((prev) =>
                                  prev === item.id ? null : item.id
                                )
                              }
                              className={`inline-flex h-6 max-w-[7.5rem] shrink-0 items-center truncate whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold touch-manipulation transition-colors duration-150 ${
                                hasPresidentAssigned
                                  ? 'bg-[#EEF5FF] text-[#1B64DA] hover:bg-[#DCEBFF]'
                                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                              }`}
                            >
                              {assignedSummary}
                            </button>
                          ) : (
                            <span
                              className={`inline-flex h-6 max-w-[7.5rem] shrink-0 items-center truncate whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold ${
                                hasPresidentAssigned
                                  ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                  : 'bg-[#F2F4F6] text-[#4E5968]'
                              }`}
                            >
                              {assignedSummary}
                            </span>
                          )
                        ) : (
                          canAssignItem && (
                            <button
                              type="button"
                              aria-expanded={isPickerOpen}
                              aria-label={`${item.text} 담당자 지정`}
                              title="체크리스트 담당자 지정"
                              onClick={() =>
                                setOpenAssigneeItemId((prev) =>
                                  prev === item.id ? null : item.id
                                )
                              }
                              className={`ui-target-btn flex h-6 w-6 shrink-0 items-center justify-center rounded-md touch-manipulation transition-colors duration-150 ${
                                isPickerOpen
                                  ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                  : 'text-[#C4CCD4] hover:bg-[#EEF5FF] hover:text-[#1B64DA]'
                              }`}
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                            </button>
                          )
                        )}

                        {canEdit && onDeleteChecklistItem && (
                          <button
                            type="button"
                            aria-label={`${item.text} 체크 항목 삭제`}
                            title="체크 항목 삭제"
                            onClick={() =>
                              onDeleteChecklistItem(task.id, item.id)
                            }
                            className="ui-target-btn flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#C4CCD4] touch-manipulation transition-colors duration-150 hover:bg-[#FFF0F1] hover:text-[#D92D20]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isPickerOpen && canAssignItem && (
                      <div
                        role="group"
                        aria-label={`${item.text} 담당자 후보`}
                        className="flex flex-wrap items-center gap-1.5 pb-2 pl-6 pt-0.5"
                      >
                        {candidateMembers.map((candidate) => {
                          const selected = assignedIds.includes(candidate.id);
                          const isPres = presidentSet.has(candidate.id);
                          return (
                            <button
                              key={candidate.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() =>
                                onToggleChecklistAssignee?.(
                                  task.id,
                                  item.id,
                                  candidate.id
                                )
                              }
                              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold touch-manipulation transition-colors duration-150 ${
                                selected
                                  ? 'border-[#3182F6] bg-[#3182F6] text-white'
                                  : isPres
                                  ? 'border-[#CFE2FF] bg-[#F5F9FF] text-[#1B64DA] hover:border-[#3182F6] hover:bg-[#EEF5FF]'
                                  : 'border-[#E2E7EE] bg-white text-[#333D4B] hover:border-[#B0B8C1] hover:bg-[#F7F9FC]'
                              }`}
                            >
                              {selected && (
                                <Check className="h-3 w-3 shrink-0 stroke-[2.75]" />
                              )}
                              <span>{candidate.name}</span>
                              {isPres && (
                                <span
                                  className={`text-[10.5px] ${
                                    selected ? 'text-white/85' : 'text-[#3182F6]'
                                  }`}
                                >
                                  회장
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {isAddingChecklist && canEdit && onAddChecklistItem && (
            <form
              ref={checkFormRef}
              onSubmit={handleSubmitChecklist}
              onBlur={(e) => {
                const nextFocused = e.relatedTarget as HTMLElement | null;
                if (
                  nextFocused &&
                  (e.currentTarget.contains(nextFocused) ||
                    nextFocused.closest(
                      `[data-checklist-add-toggle="${task.id}"]`
                    ))
                ) {
                  return;
                }
                if (!newCheckTextRef.current.trim()) {
                  onCloseAddChecklist();
                }
              }}
              className="flex items-center gap-1.5 rounded-xl bg-[#F5F9FF]/80 p-1.5 ring-1 ring-[#D8E7FF]"
            >
              <input
                ref={checkInputRef}
                type="text"
                aria-label={`${task.title} 체크 항목 입력`}
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    onCloseAddChecklist();
                  }
                }}
                placeholder="체크리스트 항목 입력"
                className="min-w-0 flex-1 rounded-lg border border-[#CFE2FF] bg-white px-2.5 py-1.5 text-[16px] font-medium text-[#191F28] placeholder:text-[#8B95A1] outline-none transition focus:border-[#3182F6] sm:text-[13px]"
              />
              <button
                type="submit"
                disabled={!newCheckText.trim()}
                className="shrink-0 whitespace-nowrap rounded-lg bg-[#3182F6] px-3 py-1.5 text-[12px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA] active:scale-[0.97] disabled:bg-[#DCEBFF] disabled:text-[#6B9AE8]"
              >
                추가
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
