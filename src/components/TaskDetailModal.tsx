import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarPlus,
  CheckSquare,
  Link2,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  Member,
  NotificationRule,
  TaskItem,
  TaskStatus,
} from '../types/domain';
import { REMINDER_RECIPIENT_MODE_LABELS } from '../constants/terminology';
import { isSystemChurchStandingRole } from '../utils/orgChartDisplay';
import { canManageEventTasks } from '../utils/permissions';
import {
  applyTaskChecklistUpdate,
  createId,
  getEventScopedCandidateMemberIds,
  getTaskExplicitAssigneeIds,
  isTaskDateLinkedToEvent,
  resolveTaskAndChecklistOwnerMembers,
  resolveTaskDueDateFields,
} from '../utils/scheduleEngine';
import {
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanFullDate,
  formatRelativeOffset,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { buildGoogleCalendarUrl } from '../utils/icalGenerator';
import { TaskAssigneeField, TaskAssigneeValue } from './TaskAssigneeField';
import { ConfirmActionModal } from './ConfirmActionModal';
import { ModalActionBar, TdsModal } from './TdsModal';
import { TdsSwitch } from './UiPrimitives';

interface TaskDetailModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  task: TaskItem | null;
  onClose: () => void;
  onUpdateTask: (updated: TaskItem) => void;
  onDeleteTask: (taskId: string) => void;
  onSaveTaskRules: (taskId: string, rules: NotificationRule[]) => void;
}

const STATUS_OPTIONS: Array<{ value: TaskStatus; label: string }> = [
  { value: 'TODO', label: '할 일' },
  { value: 'IN_PROGRESS', label: '진행 중' },
  { value: 'DONE', label: '완료' },
];

/**
 * 업무 세부 설정 전용 단일 바텀시트/모달.
 * - 체크리스트 추가·완료·삭제와 수동 알림은 작업실 목록 행에서 직접 처리하고,
 *   이 시트는 세부 설정(상태·제목·단계·마감일/고정·담당자·메모·자동 알림 규칙·삭제)만 담당한다.
 */
export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  open,
  snapshot,
  activeTerm,
  currentMember,
  task,
  onClose,
  onUpdateTask,
  onDeleteTask,
  onSaveTaskRules,
}) => {
  const idPrefix = useId();
  // 닫힘 슬라이드 애니메이션 동안 직전 업무 내용을 유지해 깜빡임 방지
  const [cachedTask, setCachedTask] = useState<TaskItem | null>(task);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [newChecklistText, setNewChecklistText] = useState('');
  const [checklistTextDrafts, setChecklistTextDrafts] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    if (task) {
      setCachedTask(task);
    }
  }, [task]);

  useEffect(() => {
    if (!open) {
      setDeleteConfirmOpen(false);
      setNewChecklistText('');
      setChecklistTextDrafts({});
    }
  }, [open]);

  const activeTask = task || cachedTask;

  const event = useMemo(
    () =>
      activeTask
        ? snapshot.events.find((e) => e.id === activeTask.eventId)
        : undefined,
    [snapshot.events, activeTask]
  );

  const phases = useMemo(
    () =>
      snapshot.phases
        .filter((p) => p.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.phases, activeTerm.id]
  );

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id && !isSystemChurchStandingRole(r))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const memberNameById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m.name])),
    [snapshot.members]
  );

  const getStandingHolderSuffix = (roleId: string): string => {
    const names = snapshot.memberStandingRoles
      .filter((msr) => msr.termId === activeTerm.id && msr.standingRoleId === roleId)
      .map((msr) => memberNameById.get(msr.memberId))
      .filter((name): name is string => Boolean(name));
    return names.length > 0 ? ` (${names.join('·')})` : '';
  };

  if (!activeTask || !event) return null;
  const resolvedTask = activeTask;

  const today = todayPlainDateIso();

  const canEdit = canManageEventTasks(
    snapshot,
    activeTerm.id,
    event.id,
    currentMember.id
  );

  const explicitAssigneeIds = getTaskExplicitAssigneeIds(resolvedTask);
  const resolvedOwners = resolveTaskAndChecklistOwnerMembers(
    snapshot,
    activeTerm.id,
    resolvedTask
  );
  const resolvedOwnerIds = resolvedOwners.map((m) => m.id);
  const eventCandidateScope = getEventScopedCandidateMemberIds(
    snapshot,
    activeTerm.id,
    event.id
  );
  const presidentIdSet = new Set(eventCandidateScope.presidentIds);
  const taskRules = snapshot.notificationRules.filter(
    (r) => r.taskId === resolvedTask.id
  );

  const isLinkedToEvent = isTaskDateLinkedToEvent(resolvedTask);

  const patchTask = (patch: Partial<TaskItem>) => {
    onUpdateTask({
      ...resolvedTask,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDueDateChange = (nextDate: string) => {
    patchTask(
      resolveTaskDueDateFields(event.startDate, nextDate, isLinkedToEvent)
    );
  };

  const handleAssigneeFieldChange = (next: TaskAssigneeValue) => {
    const unique = Array.from(new Set(next.assigneeMemberIds));
    patchTask({
      ownerKind: next.ownerKind,
      targetStandingRoleId:
        next.ownerKind === 'STANDING_ROLE'
          ? next.targetStandingRoleId
          : undefined,
      targetTfRoleId:
        next.ownerKind === 'TF_ROLE' ? next.targetTfRoleId : undefined,
      assigneeMemberIds: unique.length > 0 ? unique : undefined,
      assigneeMemberId: unique[0] || undefined,
    });
  };

  const handleAddChecklistItem = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = newChecklistText.trim();
    if (!trimmed || !canEdit) return;
    const nextChecklist = [
      ...resolvedTask.checklist,
      { id: createId('chk'), text: trimmed, done: false },
    ];
    onUpdateTask(applyTaskChecklistUpdate(resolvedTask, nextChecklist));
    setNewChecklistText('');
  };

  const handleToggleChecklistDone = (itemId: string) => {
    if (!canEdit) return;
    const nextChecklist = resolvedTask.checklist.map((c) =>
      c.id === itemId ? { ...c, done: !c.done } : c
    );
    onUpdateTask(applyTaskChecklistUpdate(resolvedTask, nextChecklist));
  };

  const handleCommitChecklistText = (itemId: string, originalText: string) => {
    const draft = checklistTextDrafts[itemId];
    setChecklistTextDrafts((prev) => {
      if (!(itemId in prev)) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
    if (draft === undefined) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === originalText) return;
    const nextChecklist = resolvedTask.checklist.map((c) =>
      c.id === itemId ? { ...c, text: trimmed } : c
    );
    onUpdateTask({
      ...resolvedTask,
      checklist: nextChecklist,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteChecklistItem = (itemId: string) => {
    if (!canEdit) return;
    setChecklistTextDrafts((prev) => {
      if (!(itemId in prev)) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
    const nextChecklist = resolvedTask.checklist.filter((c) => c.id !== itemId);
    onUpdateTask(applyTaskChecklistUpdate(resolvedTask, nextChecklist));
  };

  const handleAddRule = (offsetDays = -3) => {
    const nextRule: NotificationRule = {
      id: createId('nrule'),
      taskId: resolvedTask.id,
      triggerKind:
        offsetDays < 0 ? 'BEFORE_DUE' : offsetDays === 0 ? 'ON_DUE' : 'OVERDUE',
      offsetDays,
      sendTimeKst: '09:00',
      recipientMode: 'TASK_OWNER',
      isEnabled: true,
    };
    onSaveTaskRules(resolvedTask.id, [...taskRules, nextRule]);
  };

  const gcalUrl = buildGoogleCalendarUrl({
    title: `[${event.title}] ${resolvedTask.title}`,
    startDate: resolvedTask.dueDate,
    details: resolvedTask.description,
  });

  const isOverdue =
    resolvedTask.status !== 'DONE' &&
    diffCalendarDays(today, resolvedTask.dueDate) < 0;

  return (
    <>
    <TdsModal
      open={open}
      onClose={onClose}
      title={resolvedTask.title}
      contextMeta={
        <>
          <span className="truncate font-semibold text-ink-secondary">
            {event.title}
          </span>
          <span aria-hidden="true" className="text-line-strong">
            ·
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
              isOverdue
                ? 'bg-[#FFF0F1] text-[#C81E2B]'
                : 'bg-surface-canvas text-ink-secondary'
            }`}
          >
            <Calendar className="h-3 w-3 shrink-0" />
            <span>
              {formatKoreanFullDate(resolvedTask.dueDate)} (
              {formatDDayLabel(resolvedTask.dueDate, today)})
            </span>
          </span>
          {isLinkedToEvent && (
            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary">
              <Link2 className="h-2.5 w-2.5 shrink-0" />
              <span>행사 연동</span>
            </span>
          )}
        </>
      }
      wide
      footer={
        <ModalActionBar
          secondary={
            <>
              <a
                href={gcalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[38px] items-center gap-t1 whitespace-nowrap rounded-xl bg-surface-canvas px-3 py-2 text-[12px] font-semibold text-ink-secondary transition hover:bg-line"
              >
                <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
                <span>캘린더</span>
              </a>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmOpen(true)}
                  className="inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3 py-2 text-[12px] font-semibold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>삭제</span>
                </button>
              )}
            </>
          }
          primary={
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] whitespace-nowrap rounded-xl bg-ink-primary px-5 py-2 text-[13px] font-bold text-white transition hover:bg-ink-secondary"
            >
              완료
            </button>
          }
        />
      }
    >
      <div className="space-y-t4">
        {/* 진행 상태 세그먼트 */}
        <div
          role="radiogroup"
          aria-label="진행 상태"
          className="grid grid-cols-3 rounded-xl bg-surface-canvas p-1"
        >
          {STATUS_OPTIONS.map(({ value, label }) => {
            const active = resolvedTask.status === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => patchTask({ status: value })}
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold transition ${
                  active
                    ? value === 'DONE'
                      ? 'bg-[#00A870] text-white shadow-2xs'
                      : 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* 제목 · 단계 · 마감일 · 마감일 고정 */}
        <div className="grid grid-cols-1 gap-t3 @min-[420px]:grid-cols-2">
          <div className="min-w-0 @min-[420px]:col-span-2">
            <label
              htmlFor={`${idPrefix}-title`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              업무 제목
            </label>
            <input
              id={`${idPrefix}-title`}
              type="text"
              disabled={!canEdit}
              value={resolvedTask.title}
              onChange={(e) => patchTask({ title: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white disabled:opacity-70"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-phase`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              업무 단계
            </label>
            <select
              id={`${idPrefix}-phase`}
              disabled={!canEdit}
              value={resolvedTask.phaseId}
              onChange={(e) => patchTask({ phaseId: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[13px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
            >
              {phases.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-due`}
              className="mb-t2 flex flex-wrap items-center gap-t1 text-[12px] font-semibold text-ink-muted"
            >
              <span>마감일</span>
              {isLinkedToEvent && resolvedTask.offsetDaysFromEvent !== null && (
                <span className="whitespace-nowrap text-brand-primary tabular-nums">
                  ({formatRelativeOffset(resolvedTask.offsetDaysFromEvent)})
                </span>
              )}
            </label>
            <input
              id={`${idPrefix}-due`}
              type="date"
              disabled={!canEdit}
              value={resolvedTask.dueDate}
              onChange={(e) => handleDueDateChange(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
            />
          </div>

          <div className="@min-[420px]:col-span-2">
            <TdsSwitch
              id={`${idPrefix}-link-event`}
              checked={isLinkedToEvent}
              disabled={!canEdit}
              onChange={(checked) =>
                patchTask(
                  resolveTaskDueDateFields(
                    event.startDate,
                    resolvedTask.dueDate,
                    checked
                  )
                )
              }
              label="행사 일정과 연동"
              meta={
                isLinkedToEvent && resolvedTask.offsetDaysFromEvent !== null ? (
                  <span className="inline-flex items-center gap-t1 whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                    <Link2 className="h-3 w-3 shrink-0" />
                    <span>
                      행사 {formatRelativeOffset(resolvedTask.offsetDaysFromEvent)}
                    </span>
                  </span>
                ) : undefined
              }
            />
          </div>
        </div>

        {/* 담당자 배정 (이중 보더 제거 · 구분선 평탄화) */}
        <TaskAssigneeField
          snapshot={snapshot}
          activeTerm={activeTerm}
          eventId={event.id}
          disabled={!canEdit}
          frameless
          value={{
            ownerKind: resolvedTask.ownerKind,
            targetTfRoleId: resolvedTask.targetTfRoleId,
            targetStandingRoleId: resolvedTask.targetStandingRoleId,
            assigneeMemberIds: explicitAssigneeIds,
          }}
          onChange={handleAssigneeFieldChange}
        />

        {/* 상세 메모 */}
        <div className="border-t border-surface-recessed pt-4">
          <label
            htmlFor={`${idPrefix}-desc`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            상세 메모
          </label>
          <textarea
            id={`${idPrefix}-desc`}
            rows={3}
            disabled={!canEdit}
            value={resolvedTask.description}
            onChange={(e) => patchTask({ description: e.target.value })}
            placeholder="메모 입력"
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
          />
        </div>

        {/* 체크리스트 편집 */}
        <section className="space-y-t3 border-t border-surface-recessed pt-4">
          <div className="flex items-center justify-between gap-t2">
            <h4 className="flex items-center gap-t2 text-[13px] font-bold text-ink-primary tabular-nums">
              <CheckSquare className="h-4 w-4 shrink-0 text-gold-ink" />
              <span>체크리스트 ({resolvedTask.checklist.length})</span>
            </h4>
          </div>

          {resolvedTask.checklist.length > 0 ? (
            <ul className="space-y-t2">
              {resolvedTask.checklist.map((item) => {
                const displayValue =
                  item.id in checklistTextDrafts
                    ? checklistTextDrafts[item.id]
                    : item.text;
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-t2 rounded-xl border border-line bg-surface-subtle px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => handleToggleChecklistDone(item.id)}
                      aria-label={`${item.text} ${item.done ? '미완료로 변경' : '완료로 표시'}`}
                      className="ui-target-btn flex shrink-0 items-center justify-center disabled:cursor-not-allowed"
                    >
                      {item.done ? (
                        <CheckSquare className="h-4 w-4 shrink-0 text-[#00A870]" />
                      ) : (
                        <Square className="h-4 w-4 shrink-0 text-ink-subtle hover:text-brand-primary" />
                      )}
                    </button>
                    <input
                      type="text"
                      disabled={!canEdit}
                      aria-label={`${item.text} 체크 항목 내용`}
                      value={displayValue}
                      onFocus={() =>
                        setChecklistTextDrafts((prev) =>
                          item.id in prev ? prev : { ...prev, [item.id]: item.text }
                        )
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        setChecklistTextDrafts((prev) => ({
                          ...prev,
                          [item.id]: val,
                        }));
                      }}
                      onBlur={() =>
                        handleCommitChecklistText(item.id, item.text)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          (e.currentTarget as HTMLInputElement).blur();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setChecklistTextDrafts((prev) => {
                            if (!(item.id in prev)) return prev;
                            const next = { ...prev };
                            delete next[item.id];
                            return next;
                          });
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      className={`min-w-0 flex-1 bg-transparent px-1 py-1 text-[16px] font-medium outline-none sm:text-[13px] ${
                        item.done
                          ? 'text-ink-subtle line-through'
                          : 'text-ink-primary'
                      }`}
                    />
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleDeleteChecklistItem(item.id)}
                        aria-label={`${item.text} 체크 항목 삭제`}
                        className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#D92D20]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            !canEdit && (
              <p className="text-[12px] text-ink-subtle">등록된 항목 없음</p>
            )
          )}

          {canEdit && (
            <form
              onSubmit={handleAddChecklistItem}
              className="flex items-center gap-t2"
            >
              <input
                type="text"
                aria-label="새 체크리스트 항목 입력"
                value={newChecklistText}
                onChange={(e) => setNewChecklistText(e.target.value)}
                placeholder="체크리스트 항목 추가"
                className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-medium text-ink-primary placeholder:text-ink-subtle outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
              />
              <button
                type="submit"
                disabled={!newChecklistText.trim()}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover disabled:bg-line disabled:text-ink-subtle"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>추가</span>
              </button>
            </form>
          )}
        </section>

        {/* 업무별 자동 알림 규칙 (중첩 카드 완화 · 0건 시 중복 추가 버튼 제거) */}
        <section className="border-t border-surface-recessed pt-4">
          <div className="flex flex-wrap items-center justify-between gap-t2">
            <h4 className="flex items-center gap-t2 text-[13px] font-bold text-ink-primary tabular-nums">
              <Bell className="h-4 w-4 shrink-0 text-[#F59E0B]" />
              <span>자동 알림 ({taskRules.length})</span>
            </h4>
            {canEdit && taskRules.length > 0 && (
              <button
                type="button"
                onClick={() => handleAddRule(-3)}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-2.5 py-1 text-[12px] font-bold text-brand-primary hover:bg-brand-border"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>규칙 추가</span>
              </button>
            )}
          </div>

          <div className="mt-t3 space-y-t2">
            {taskRules.length === 0 ? (
              canEdit ? (
                <div className="flex flex-wrap gap-t2">
                  <button
                    type="button"
                    onClick={() => handleAddRule(-3)}
                    className="inline-flex min-h-[36px] items-center gap-t1 whitespace-nowrap rounded-xl border border-dashed border-brand-border bg-brand-soft/60 px-3 py-1.5 text-[12px] font-semibold text-brand-primary transition hover:border-brand-primary hover:bg-brand-soft"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>D-3 알림 추가</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddRule(-1)}
                    className="inline-flex min-h-[36px] items-center gap-t1 whitespace-nowrap rounded-xl border border-dashed border-brand-border bg-brand-soft/60 px-3 py-1.5 text-[12px] font-semibold text-brand-primary transition hover:border-brand-primary hover:bg-brand-soft"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>D-1 알림 추가</span>
                  </button>
                </div>
              ) : (
                <p className="text-[12px] text-ink-subtle">알림 없음</p>
              )
            ) : (
              taskRules.map((rule) => (
                <div
                  key={rule.id}
                  className="@container rounded-2xl bg-surface-subtle p-t3 text-[12px]"
                >
                  <div className="space-y-t2 @min-[520px]:flex @min-[520px]:flex-wrap @min-[520px]:items-center @min-[520px]:gap-t2 @min-[520px]:space-y-0">
                    <div className="grid grid-cols-1 gap-t2 @min-[290px]:grid-cols-2 @min-[520px]:contents">
                      <select
                        aria-label="알림 시점"
                        disabled={!canEdit}
                        value={rule.offsetDays}
                        onChange={(e) => {
                          const offset = Number(e.target.value);
                          onSaveTaskRules(
                            resolvedTask.id,
                            taskRules.map((r) =>
                              r.id === rule.id
                                ? {
                                    ...r,
                                    offsetDays: offset,
                                    triggerKind:
                                      offset < 0
                                        ? 'BEFORE_DUE'
                                        : offset === 0
                                        ? 'ON_DUE'
                                        : 'OVERDUE',
                                  }
                                : r
                            )
                          );
                        }}
                        className="w-full min-w-0 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
                      >
                        <option value={-14}>마감 14일 전</option>
                        <option value={-7}>마감 7일 전</option>
                        <option value={-5}>마감 5일 전</option>
                        <option value={-3}>마감 3일 전</option>
                        <option value={-1}>마감 1일 전</option>
                        <option value={0}>마감 당일</option>
                        <option value={1}>지연 D+1</option>
                      </select>

                      <input
                        type="time"
                        aria-label="발송 시각"
                        disabled={!canEdit}
                        value={rule.sendTimeKst}
                        onChange={(e) =>
                          onSaveTaskRules(
                            resolvedTask.id,
                            taskRules.map((r) =>
                              r.id === rule.id
                                ? { ...r, sendTimeKst: e.target.value }
                                : r
                            )
                          )
                        }
                        className="w-full min-w-0 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 font-semibold tabular-nums @min-[520px]:w-auto @min-[520px]:py-1"
                      />
                    </div>

                    <select
                      aria-label="알림 수신 대상"
                      disabled={!canEdit}
                      value={rule.recipientMode}
                      onChange={(e) => {
                        const nextMode = e.target
                          .value as NotificationRule['recipientMode'];
                        onSaveTaskRules(
                          resolvedTask.id,
                          taskRules.map((r) =>
                            r.id === rule.id
                              ? {
                                  ...r,
                                  recipientMode: nextMode,
                                  customStandingRoleId:
                                    nextMode === 'CUSTOM_STANDING_ROLE'
                                      ? standingRoles[0]?.id
                                      : undefined,
                                  customMemberIds:
                                    nextMode === 'CUSTOM_MEMBERS'
                                      ? r.customMemberIds &&
                                        r.customMemberIds.length > 0
                                        ? r.customMemberIds
                                        : resolvedOwnerIds.length > 0
                                        ? resolvedOwnerIds
                                        : [currentMember.id]
                                      : undefined,
                                }
                              : r
                          )
                        );
                      }}
                      className="w-full min-w-0 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
                    >
                      <option value="TASK_OWNER">
                        {REMINDER_RECIPIENT_MODE_LABELS.TASK_OWNER}
                      </option>
                      <option value="CUSTOM_MEMBERS">
                        {REMINDER_RECIPIENT_MODE_LABELS.CUSTOM_MEMBERS}
                      </option>
                      <option value="TF_LEADS">
                        {REMINDER_RECIPIENT_MODE_LABELS.TF_LEADS}
                      </option>
                      <option value="ALL_TF">
                        {REMINDER_RECIPIENT_MODE_LABELS.ALL_TF}
                      </option>
                      <option value="CUSTOM_STANDING_ROLE">
                        {REMINDER_RECIPIENT_MODE_LABELS.CUSTOM_STANDING_ROLE}
                      </option>
                    </select>

                    {rule.recipientMode === 'CUSTOM_STANDING_ROLE' && (
                      <select
                        aria-label="수신 임원 직책"
                        disabled={!canEdit}
                        value={rule.customStandingRoleId || ''}
                        onChange={(e) =>
                          onSaveTaskRules(
                            resolvedTask.id,
                            taskRules.map((r) =>
                              r.id === rule.id
                                ? { ...r, customStandingRoleId: e.target.value }
                                : r
                            )
                          )
                        }
                        className="w-full min-w-0 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
                      >
                        {standingRoles.map((sr) => (
                          <option key={sr.id} value={sr.id}>
                            {sr.name}
                            {getStandingHolderSuffix(sr.id)}
                          </option>
                        ))}
                        {rule.customStandingRoleId &&
                          !standingRoles.some(
                            (sr) => sr.id === rule.customStandingRoleId
                          ) && (
                            <option value={rule.customStandingRoleId}>
                              {snapshot.standingRoles.find(
                                (r) => r.id === rule.customStandingRoleId
                              )?.name || '지정 직책'}
                            </option>
                          )}
                      </select>
                    )}

                    <div className="flex items-center justify-between border-t border-line/60 pt-2 @min-[520px]:ml-auto @min-[520px]:justify-end @min-[520px]:gap-t2 @min-[520px]:border-0 @min-[520px]:pt-0">
                      <span className="text-[11.5px] font-medium text-ink-muted @min-[520px]:hidden">
                        활성화
                      </span>
                      <div className="flex items-center gap-t2">
                        <input
                          type="checkbox"
                          {...({ switch: '' } as Record<string, unknown>)}
                          disabled={!canEdit}
                          checked={rule.isEnabled}
                          onChange={(e) =>
                            onSaveTaskRules(
                              resolvedTask.id,
                              taskRules.map((r) =>
                                r.id === rule.id
                                  ? { ...r, isEnabled: e.target.checked }
                                  : r
                              )
                            )
                          }
                          aria-label="알림 규칙 활성화"
                        />
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              onSaveTaskRules(
                                resolvedTask.id,
                                taskRules.filter((r) => r.id !== rule.id)
                              )
                            }
                            aria-label="알림 규칙 삭제"
                            className="ui-target-btn rounded-lg p-1 text-ink-subtle hover:text-[#F04452]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {rule.recipientMode === 'CUSTOM_MEMBERS' && (
                    <div className="mt-t3 flex flex-wrap gap-t2 border-t border-line/60 pt-2.5">
                      {(() => {
                        const selectedIds = rule.customMemberIds || [];
                        const scopedIds = Array.from(
                          new Set([
                            ...eventCandidateScope.candidateIds,
                            ...selectedIds,
                          ])
                        );
                        const memberMap = new Map(
                          snapshot.members.map((mem) => [mem.id, mem])
                        );
                        return scopedIds
                          .map((id) => memberMap.get(id))
                          .filter((mem): mem is Member => Boolean(mem))
                          .map((m) => {
                            const active = selectedIds.includes(m.id);
                            const isPres = presidentIdSet.has(m.id);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                disabled={!canEdit}
                                aria-pressed={active}
                                onClick={() => {
                                  const nextIds = active
                                    ? selectedIds.filter((id) => id !== m.id)
                                    : [...selectedIds, m.id];
                                  onSaveTaskRules(
                                    resolvedTask.id,
                                    taskRules.map((r) =>
                                      r.id === rule.id
                                        ? { ...r, customMemberIds: nextIds }
                                        : r
                                    )
                                  );
                                }}
                                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed ${
                                  active
                                    ? 'border-brand-primary bg-brand-primary text-white'
                                    : 'border-line bg-white text-ink-secondary hover:border-ink-subtle'
                                }`}
                              >
                                {m.name}
                                {isPres ? ' · 회장' : ''}
                              </button>
                            );
                          });
                      })()}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </TdsModal>

    <ConfirmActionModal
      open={deleteConfirmOpen}
      title="업무 삭제"
      targetName={resolvedTask.title}
      impactBadges={
        resolvedTask.checklist.length > 0
          ? [`체크리스트 ${resolvedTask.checklist.length}건 함께 삭제`]
          : undefined
      }
      confirmLabel="삭제하기"
      onClose={() => setDeleteConfirmOpen(false)}
      onConfirm={() => {
        setDeleteConfirmOpen(false);
        onDeleteTask(resolvedTask.id);
        onClose();
      }}
    />
    </>
  );
};
