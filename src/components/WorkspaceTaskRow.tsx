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
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ExpandableMemberChips,
  RolePill,
} from './UiPrimitives';
import { SwipeToDeleteRow } from './SwipeToDeleteRow';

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
  onUpdateChecklistItem?: (taskId: string, itemId: string, text: string) => void;
  onDeleteChecklistItem?: (taskId: string, itemId: string) => void;
  onToggleChecklistAssignee?: (
    taskId: string,
    itemId: string,
    memberId: string
  ) => void;
  onOpenTaskReminder?: (task: TaskItem) => void;
  onOpenTaskSettings: (taskId: string) => void;
  onRequestDeleteTask?: (task: TaskItem) => void;
  onDeleteTask?: (taskId: string) => void;
}

/**
 * 행사 상세 [업무] 단계 내 단일 업무 행 + 인라인 체크리스트 직접 편집.
 * - 제목 탭: 세부 설정(TaskDetailModal) 오픈 / 진행률 칩 탭: 체크리스트 접기·펼치기.
 * - 우측 액션: 알림(Bell) · 체크 추가(ListPlus) · 더보기(⋯, 세부 설정·완료 전환·삭제).
 * - 삭제 제스처: 업무 행과 체크리스트 항목 모두 좌측 슬라이드 → 삭제 버튼 탭(데스크톱은 ⋯·호버 보조).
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
  onUpdateChecklistItem,
  onDeleteChecklistItem,
  onToggleChecklistAssignee,
  onOpenTaskReminder,
  onOpenTaskSettings,
  onRequestDeleteTask,
  onDeleteTask,
}) => {
  const [newCheckText, setNewCheckText] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [openAssigneeItemId, setOpenAssigneeItemId] = useState<string | null>(
    null
  );
  const checkFormRef = useRef<HTMLFormElement | null>(null);
  const checkInputRef = useRef<HTMLInputElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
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

  const effectiveCandidateMembers = useMemo(() => {
    const seen = new Set<string>();
    const list: Member[] = [];
    const push = (m: Member) => {
      if (seen.has(m.id)) return;
      seen.add(m.id);
      list.push(m);
    };
    candidateMembers.forEach(push);
    members.forEach(push);
    return list;
  }, [candidateMembers, members]);

  useEffect(() => {
    if (!isExpanded) {
      if (openAssigneeItemId !== null) setOpenAssigneeItemId(null);
      if (editingItemId !== null) {
        setEditingItemId(null);
        setEditingText('');
      }
    }
  }, [isExpanded, openAssigneeItemId, editingItemId]);

  useEffect(() => {
    if (!editingItemId) return;
    const raf = window.requestAnimationFrame(() => {
      const input = editInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [editingItemId]);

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

  useEffect(() => {
    if (!isAddingChecklist) {
      setNewCheckText('');
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      checkFormRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
      checkInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isAddingChecklist]);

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
  const hasDeleteHandler = Boolean(onRequestDeleteTask || onDeleteTask);

  const triggerTaskDelete = () => {
    if (onRequestDeleteTask) {
      onRequestDeleteTask(task);
    } else if (onDeleteTask) {
      onDeleteTask(task.id);
    }
  };

  const overflowItems: ActionOverflowMenuItem[] = [
    {
      id: 'settings',
      label: '세부 설정',
      icon: <Settings2 className="h-4 w-4" />,
      onClick: () => onOpenTaskSettings(task.id),
    },
    {
      id: 'toggle-done',
      label: task.status === 'DONE' ? '미완료로 되돌리기' : '완료로 표시',
      icon: <CheckCircle2 className="h-4 w-4" />,
      onClick: () => onToggleTaskDone(task.id),
    },
  ];
  if (canDelete && hasDeleteHandler) {
    overflowItems.push({
      id: 'delete',
      label: '업무 삭제',
      icon: <Trash2 className="h-4 w-4" />,
      tone: 'danger',
      dividerBefore: true,
      onClick: triggerTaskDelete,
    });
  }

  const handleSubmitChecklist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCheckText.trim();
    if (!trimmed || !onAddChecklistItem) return;
    onAddChecklistItem(task.id, trimmed);
    setNewCheckText('');
  };

  const commitEditChecklistItem = (itemId: string, originalText: string) => {
    const trimmed = editingText.trim();
    if (trimmed && trimmed !== originalText && onUpdateChecklistItem) {
      onUpdateChecklistItem(task.id, itemId, trimmed);
    }
    setEditingItemId(null);
    setEditingText('');
  };

  const cancelEditChecklistItem = () => {
    setEditingItemId(null);
    setEditingText('');
  };

  const rowSurfaceClass = isHighlighted
    ? 'bg-brand-soft'
    : 'bg-white [@media(hover:hover)]:hover:bg-surface-subtle';

  return (
    <div
      data-task-row-id={task.id}
      className={`transition-colors duration-200 ${
        isHighlighted ? 'bg-brand-soft/70' : 'bg-white'
      }`}
    >
      {/* 메인 업무 행 (좌측 슬라이드 시 삭제 노출) */}
      <SwipeToDeleteRow
        rowId={`task-${task.id}`}
        disabled={!canDelete || !hasDeleteHandler}
        deleteLabel="삭제"
        surfaceClassName={rowSurfaceClass}
        onRequestDelete={triggerTaskDelete}
      >
        <div className="flex items-start gap-t2 px-4 py-3 sm:px-5 sm:py-3.5">
          <button
            type="button"
            onClick={() => onToggleTaskDone(task.id)}
            aria-label={`${task.title} 완료 전환`}
            className={`ui-target-btn mt-0.5 shrink-0 touch-manipulation select-none transition-colors duration-150 ${
              isOverdue
                ? 'text-[#F04452] hover:text-[#D92D20]'
                : 'text-ink-subtle hover:text-brand-primary'
            }`}
          >
            {task.status === 'DONE' ? (
              <CheckCircle2 className="h-[19px] w-[19px] text-[#00A870]" />
            ) : (
              <Circle className="h-[19px] w-[19px]" />
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-t2">
            {/* L1: 제목(탭 시 세부 설정 오픈) + 마감일 */}
            <div className="flex min-w-0 items-start justify-between gap-t2">
              <button
                type="button"
                onClick={() => onOpenTaskSettings(task.id)}
                className="group min-w-0 flex-1 text-left touch-manipulation"
              >
                <p
                  className={`text-ko-wrap line-clamp-2 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                    task.status === 'DONE'
                      ? 'text-ink-subtle line-through'
                      : 'text-ink-primary group-hover:text-brand-primary'
                  }`}
                >
                  {task.title}
                </p>
              </button>

              <div className="flex shrink-0 items-center gap-t2 pt-0.5">
                <span
                  className={`shrink-0 whitespace-nowrap text-[11.5px] font-semibold tabular-nums sm:text-[12px] ${
                    isOverdue
                      ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 font-bold text-[#D92D20]'
                      : isSoon
                      ? 'font-bold text-[#B45309]'
                      : 'text-ink-muted'
                  }`}
                >
                  <span className="hidden sm:inline">{shortDate} · </span>
                  {dDay}
                </span>
              </div>
            </div>

            {/* L2: 역할 · 담당자 · 체크 진행률 + 우측 3액션(알림 · 체크 추가 · 더보기) */}
            <div className="flex flex-wrap items-center justify-between gap-x-t2 gap-y-t2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-t2 gap-y-t1">
                {showRolePill && (
                  <RolePill
                    label={ownerLabel}
                    colorToken={ownerColorToken}
                    size="xs"
                    prefixDot={task.ownerKind === 'STANDING_ROLE'}
                  />
                )}

                {memberNames.length > 0 ? (
                  <div onClick={(e) => e.stopPropagation()}>
                    <ExpandableMemberChips
                      names={memberNames}
                      size="xs"
                      surface="white"
                    />
                  </div>
                ) : (
                  canEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenTaskSettings(task.id);
                      }}
                      className="inline-flex min-h-[22px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border border-dashed border-brand-border bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand-primary touch-manipulation transition hover:border-brand-primary hover:bg-brand-soft"
                    >
                      <UserPlus className="h-3 w-3 shrink-0" />
                      <span>담당자</span>
                    </button>
                  )
                )}

                {hasChecklist && (
                  <button
                    type="button"
                    onClick={() => onToggleExpand(task.id)}
                    aria-expanded={isExpanded}
                    aria-label={`${task.title} 체크리스트 ${
                      isExpanded ? '접기' : '펼치기'
                    }`}
                    className={`inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                      allChecklistDone
                        ? 'bg-[#E6F9F1] text-[#007A52] hover:bg-[#D1F4E5]'
                        : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                    }`}
                  >
                    <CheckSquare
                      className={`h-3 w-3 shrink-0 ${
                        allChecklistDone ? 'text-[#00A870]' : 'text-brand-primary'
                      }`}
                    />
                    <span>
                      {progress.checklistDone}/{progress.checklistTotal}
                    </span>
                    <span
                      className={
                        allChecklistDone ? 'text-[#007A52]' : 'text-brand-primary'
                      }
                    >
                      {checklistPercent}%
                    </span>
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 text-ink-muted transition-transform duration-150 ${
                        isExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                )}
              </div>

              {/* 우측 3액션: 알림 · 체크 추가 · 더보기 (터치 충돌 방지 gap-t2) */}
              <div className="flex shrink-0 items-center gap-t2">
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
                    className={`ui-target-btn inline-flex h-8 shrink-0 items-center justify-center gap-0.5 rounded-lg px-2 touch-manipulation transition-colors duration-150 ${
                      ruleCount > 0
                        ? 'text-[#D97706] hover:bg-[#FEF3C7]/70'
                        : 'text-ink-subtle hover:bg-[#FEF3C7]/60 hover:text-[#D97706]'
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
                    <span className="inline-flex h-8 shrink-0 items-center gap-0.5 px-1.5 text-[11px] font-semibold text-[#D97706] tabular-nums">
                      <Bell className="h-3.5 w-3.5 shrink-0" />
                      {ruleCount}
                    </span>
                  )
                )}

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
                    className={`ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg touch-manipulation transition-colors duration-150 ${
                      isAddingChecklist
                        ? 'bg-brand-soft text-brand-primary'
                        : 'text-ink-subtle hover:bg-brand-soft hover:text-brand-primary'
                    }`}
                  >
                    <ListPlus className="h-4 w-4" />
                  </button>
                )}

                <ActionOverflowMenu
                  compact
                  label={`${task.title} 더보기`}
                  items={overflowItems}
                />
              </div>
            </div>
          </div>
        </div>
      </SwipeToDeleteRow>

      {/* 펼쳐진 하위 체크리스트 (기본 펼침 유지 · 항목별 좌측 슬라이드 삭제) */}
      {showChecklistArea && (
        <div className="space-y-t2 pb-3.5 pl-9 pr-3 sm:pl-12 sm:pr-5">
          {hasChecklist && isExpanded && (
            <ul
              aria-label={`${task.title} 체크리스트`}
              className="divide-y divide-surface-canvas"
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
                  effectiveCandidateMembers.length > 0;
                const canEditItemText = canEdit && Boolean(onUpdateChecklistItem);
                const isEditingItem = editingItemId === item.id;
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
                    className="group/chk space-y-t1"
                  >
                    <SwipeToDeleteRow
                      rowId={`chk-${task.id}-${item.id}`}
                      compact
                      disabled={!canEdit || !onDeleteChecklistItem || isEditingItem}
                      deleteLabel="삭제"
                      surfaceClassName={
                        isHighlighted ? 'bg-brand-soft' : 'bg-white'
                      }
                      onRequestDelete={() =>
                        onDeleteChecklistItem?.(task.id, item.id)
                      }
                    >
                      {isEditingItem ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            commitEditChecklistItem(item.id, item.text);
                          }}
                          className="flex items-center gap-t2 rounded-xl bg-brand-soft/80 p-1.5 ring-1 ring-brand-border"
                        >
                          <input
                            ref={editInputRef}
                            type="text"
                            aria-label={`${item.text} 체크 항목 수정`}
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelEditChecklistItem();
                              }
                            }}
                            className="min-w-0 flex-1 rounded-lg border border-brand-border bg-white px-2.5 py-1.5 text-[16px] font-medium text-ink-primary outline-none transition focus:border-brand-primary sm:text-[13px]"
                          />
                          <button
                            type="submit"
                            disabled={!editingText.trim()}
                            className="shrink-0 whitespace-nowrap rounded-lg bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-brand-primary-hover active:scale-[0.97] disabled:bg-line disabled:text-ink-subtle"
                          >
                            저장
                          </button>
                          <button
                            type="button"
                            onClick={cancelEditChecklistItem}
                            aria-label="체크 항목 수정 취소"
                            className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-white hover:text-ink-primary"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </form>
                      ) : (
                      <div className="flex items-start justify-between gap-t2 py-0.5">
                        <div className="flex min-w-0 flex-1 items-start gap-t2">
                          <button
                            type="button"
                            aria-label={`${item.text} ${item.done ? '미완료로 변경' : '완료로 표시'}`}
                            onClick={() => onToggleChecklistItem(task.id, item.id)}
                            className="ui-target-btn mt-t1 flex shrink-0 items-center justify-center touch-manipulation select-none transition-transform duration-150 active:scale-[0.92]"
                          >
                            {item.done ? (
                              <CheckSquare className="h-4 w-4 shrink-0 text-[#00A870]" />
                            ) : (
                              <Square className="h-4 w-4 shrink-0 text-ink-subtle transition-colors duration-150 hover:text-brand-primary" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (canEditItemText) {
                                setOpenAssigneeItemId(null);
                                setEditingItemId(item.id);
                                setEditingText(item.text);
                              } else {
                                onToggleChecklistItem(task.id, item.id);
                              }
                            }}
                            title={canEditItemText ? '탭하여 수정' : undefined}
                            className="flex min-h-[38px] min-w-0 flex-1 items-start py-1.5 text-left text-[13.5px] font-medium leading-snug touch-manipulation select-none sm:min-h-[34px] sm:text-[13px]"
                          >
                            <span
                              className={`text-ko-wrap min-w-0 flex-1 ${
                                item.done
                                  ? 'text-ink-subtle line-through'
                                  : canEditItemText
                                  ? 'text-ink-secondary hover:text-brand-primary'
                                  : 'text-ink-secondary hover:text-ink-primary'
                              }`}
                            >
                              {item.text}
                            </span>
                          </button>
                        </div>

                        <div className="mt-t1 flex shrink-0 items-center gap-t2 pr-0.5">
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
                                className={`inline-flex h-7 max-w-[7.5rem] shrink-0 items-center truncate whitespace-nowrap rounded-md px-2 text-[11px] font-semibold touch-manipulation transition-colors duration-150 ${
                                  hasPresidentAssigned
                                    ? 'bg-brand-soft text-brand-primary hover:bg-brand-border'
                                    : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                                }`}
                              >
                                {assignedSummary}
                              </button>
                            ) : (
                              <span
                                className={`inline-flex h-7 max-w-[7.5rem] shrink-0 items-center truncate whitespace-nowrap rounded-md px-2 text-[11px] font-semibold ${
                                  hasPresidentAssigned
                                    ? 'bg-brand-soft text-brand-primary'
                                    : 'bg-surface-canvas text-ink-secondary'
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
                                className={`ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-md touch-manipulation transition-colors duration-150 ${
                                  isPickerOpen
                                    ? 'bg-brand-soft text-brand-primary'
                                    : 'text-ink-subtle hover:bg-brand-soft hover:text-brand-primary'
                                }`}
                              >
                                <UserPlus className="h-3.5 w-3.5" />
                              </button>
                            )
                          )}

                          {/* 데스크톱(정밀 포인터)·키보드 전용 보조 삭제 버튼 (터치 화면에서는 좌측 슬라이드 사용) */}
                          {canEdit && onDeleteChecklistItem && (
                            <button
                              type="button"
                              aria-label={`${item.text} 체크 항목 삭제`}
                              title="체크 항목 삭제"
                              onClick={() =>
                                onDeleteChecklistItem(task.id, item.id)
                              }
                              className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-subtle opacity-0 transition-opacity duration-150 hover:bg-[#FFF0F1] hover:text-[#D92D20] focus-visible:opacity-100 group-hover/chk:opacity-100 group-data-[swipe-open=true]/swipe:!hidden sm:[@media(hover:hover)_and_(pointer:fine)]:inline-flex"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      )}
                    </SwipeToDeleteRow>

                    {isPickerOpen && canAssignItem && (
                      <div
                        role="group"
                        aria-label={`${item.text} 담당자 후보`}
                        className="flex flex-wrap items-center gap-t2 pb-2 pl-6 pt-0.5"
                      >
                        {effectiveCandidateMembers.map((candidate) => {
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
                              className={`inline-flex min-h-[30px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold touch-manipulation transition-colors duration-150 ${
                                selected
                                  ? 'border-brand-primary bg-brand-primary text-white'
                                  : isPres
                                  ? 'border-brand-border bg-brand-soft text-brand-primary hover:border-brand-primary hover:bg-brand-soft'
                                  : 'border-line bg-white text-ink-secondary hover:border-ink-subtle hover:bg-surface-subtle'
                              }`}
                            >
                              {selected && (
                                <Check className="h-3 w-3 shrink-0 stroke-[2.75]" />
                              )}
                              <span>{candidate.name}</span>
                              {isPres && (
                                <span
                                  className={`text-[10.5px] ${
                                    selected ? 'text-white/85' : 'text-brand-primary'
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
              className="flex items-center gap-t2 rounded-xl bg-brand-soft/80 p-1.5 ring-1 ring-brand-border"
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
                className="min-w-0 flex-1 rounded-lg border border-brand-border bg-white px-2.5 py-1.5 text-[16px] font-medium text-ink-primary placeholder:text-ink-subtle outline-none transition focus:border-brand-primary sm:text-[13px]"
              />
              <button
                type="submit"
                disabled={!newCheckText.trim()}
                className="shrink-0 whitespace-nowrap rounded-lg bg-ink-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-ink-secondary active:scale-[0.97] disabled:bg-line disabled:text-ink-subtle"
              >
                추가
              </button>
              <button
                type="button"
                onClick={onCloseAddChecklist}
                aria-label="체크 항목 입력 닫기"
                className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-white hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
