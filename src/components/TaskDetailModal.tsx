import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarPlus,
  Pin,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  HandoffStatus,
  Member,
  NotificationRule,
  TaskItem,
  TaskStatus,
} from '../types/domain';
import { REMINDER_RECIPIENT_MODE_LABELS } from '../constants/terminology';
import {
  canActOnTaskHandoff,
  canManageEventTasks,
  getMemberEffectiveCapabilities,
  getPrimaryTfContactStandingRole,
} from '../utils/permissions';
import {
  createId,
  getTaskExplicitAssigneeIds,
  resolveTaskOwnerMembers,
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
import { ModalActionBar, TdsModal } from './TdsModal';
import { HandoffStatusBadge, TdsSwitch } from './UiPrimitives';

interface TaskDetailModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  task: TaskItem | null;
  onClose: () => void;
  onUpdateTask: (updated: TaskItem) => void;
  onDeleteTask: (taskId: string) => void;
  onHandoffTransition: (
    task: TaskItem,
    nextStatus: HandoffStatus,
    note?: string
  ) => void;
  /** 회장(대표 창구)이 TF 요청을 내부 실무 임원에게 배분하거나 직접 처리로 되돌림 */
  onDelegateHandoff?: (task: TaskItem, delegatedStandingRoleId?: string) => void;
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
 *   이 시트는 세부 설정(상태·핸드오프·제목·단계·마감일/고정·담당자·메모·자동 알림 규칙·삭제)만 담당한다.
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
  onHandoffTransition,
  onDelegateHandoff,
  onSaveTaskRules,
}) => {
  const idPrefix = useId();
  // 닫힘 슬라이드 애니메이션 동안 직전 업무 내용을 유지해 깜빡임 방지
  const [cachedTask, setCachedTask] = useState<TaskItem | null>(task);

  useEffect(() => {
    if (task) {
      setCachedTask(task);
    }
  }, [task]);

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
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  if (!activeTask || !event) return null;
  const resolvedTask = activeTask;

  const today = todayPlainDateIso();

  const canEdit = canManageEventTasks(
    snapshot,
    activeTerm.id,
    event.id,
    currentMember.id
  );
  const canHandoffAct = canActOnTaskHandoff(
    snapshot,
    activeTerm.id,
    resolvedTask,
    currentMember.id
  );
  const currentCaps = getMemberEffectiveCapabilities(
    snapshot,
    activeTerm.id,
    currentMember.id
  );
  const primaryContactRole = getPrimaryTfContactStandingRole(
    snapshot,
    activeTerm.id
  );
  const canDelegateHandoff = Boolean(
    onDelegateHandoff &&
      (currentCaps.isPrimaryTfContact || currentCaps.canManageAllEvents)
  );
  const delegatedRole = resolvedTask.delegatedStandingRoleId
    ? standingRoles.find((r) => r.id === resolvedTask.delegatedStandingRoleId)
    : undefined;
  const getStandingRoleHoldersText = (roleId: string) =>
    snapshot.memberStandingRoles
      .filter(
        (msr) => msr.termId === activeTerm.id && msr.standingRoleId === roleId
      )
      .map((msr) => snapshot.members.find((m) => m.id === msr.memberId)?.name)
      .filter(Boolean)
      .join('·');

  const explicitAssigneeIds = getTaskExplicitAssigneeIds(resolvedTask);
  const resolvedOwners = resolveTaskOwnerMembers(
    snapshot,
    activeTerm.id,
    resolvedTask
  );
  const resolvedOwnerIds = resolvedOwners.map((m) => m.id);
  const taskRules = snapshot.notificationRules.filter(
    (r) => r.taskId === resolvedTask.id
  );

  const patchTask = (patch: Partial<TaskItem>) => {
    onUpdateTask({
      ...resolvedTask,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDueDateChange = (nextDate: string) => {
    const newOffset = diffCalendarDays(event.startDate, nextDate);
    patchTask({
      dueDate: nextDate,
      offsetDaysFromEvent: newOffset,
    });
  };

  const handleAssigneeFieldChange = (next: TaskAssigneeValue) => {
    const unique = Array.from(new Set(next.assigneeMemberIds));
    const requiresHandoff =
      next.ownerKind === 'STANDING_ROLE' && next.requiresHandoff;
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
      requiresHandoff,
      handoffStatus: requiresHandoff
        ? resolvedTask.handoffStatus === 'NONE'
          ? 'DRAFT'
          : resolvedTask.handoffStatus
        : 'NONE',
      delegatedStandingRoleId: requiresHandoff
        ? resolvedTask.delegatedStandingRoleId
        : undefined,
    });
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
    <TdsModal
      open={open}
      onClose={onClose}
      title={resolvedTask.title}
      contextMeta={
        <>
          <span className="truncate font-semibold text-[#4E5968]">
            {event.title}
          </span>
          <span aria-hidden="true" className="text-[#D1D6DB]">
            ·
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
              isOverdue
                ? 'bg-[#FFF0F1] text-[#C81E2B]'
                : 'bg-[#F2F4F6] text-[#4E5968]'
            }`}
          >
            <Calendar className="h-3 w-3 shrink-0" />
            <span>
              {formatKoreanFullDate(resolvedTask.dueDate)} (
              {formatDDayLabel(resolvedTask.dueDate, today)})
            </span>
          </span>
          {resolvedTask.isDatePinned && (
            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
              <Pin className="h-2.5 w-2.5 shrink-0" />
              <span>고정</span>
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
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-2 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
              >
                <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                <span>캘린더</span>
              </a>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        `"${resolvedTask.title}" 업무를 삭제할까요?`
                      )
                    ) {
                      onDeleteTask(resolvedTask.id);
                      onClose();
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3 py-2 text-[12px] font-semibold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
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
              className="whitespace-nowrap rounded-xl bg-[#191F28] px-5 py-2 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
            >
              완료
            </button>
          }
        />
      }
    >
      <div className="space-y-5">
        {/* 진행 상태 세그먼트 */}
        <div
          role="radiogroup"
          aria-label="진행 상태"
          className="grid grid-cols-3 rounded-xl bg-[#F2F4F6] p-1"
        >
          {STATUS_OPTIONS.map(({ value, label }) => {
            const active = resolvedTask.status === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() =>
                  patchTask({
                    status: value,
                    handoffStatus:
                      resolvedTask.requiresHandoff && value === 'DONE'
                        ? 'COMPLETED'
                        : resolvedTask.handoffStatus,
                  })
                }
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold transition ${
                  active
                    ? value === 'DONE'
                      ? 'bg-[#00A870] text-white shadow-2xs'
                      : 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* 임원 지원 요청 액션 바 (해당 업무에만 표시) */}
        {resolvedTask.requiresHandoff && (
          <section className="space-y-2.5 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] px-3.5 py-3">
            <div className="flex flex-col gap-2.5 @min-[420px]:flex-row @min-[420px]:items-center @min-[420px]:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="whitespace-nowrap text-[13px] font-bold text-[#1B64DA]">
                    {primaryContactRole?.name || '회장'} 대표 창구 · 임원 지원 요청
                  </span>
                  <HandoffStatusBadge status={resolvedTask.handoffStatus} />
                </div>
                <p className="text-[11.5px] font-medium text-[#4E5968]">
                  {delegatedRole ? (
                    <>
                      내부 배분:{' '}
                      <strong className="font-bold text-[#1B64DA]">
                        {delegatedRole.name}
                        {getStandingRoleHoldersText(delegatedRole.id)
                          ? ` (${getStandingRoleHoldersText(delegatedRole.id)})`
                          : ''}
                      </strong>
                    </>
                  ) : (
                    <>
                      접수 창구:{' '}
                      <strong className="font-bold text-[#191F28]">
                        {primaryContactRole?.name || '회장'}
                        {primaryContactRole &&
                        getStandingRoleHoldersText(primaryContactRole.id)
                          ? ` (${getStandingRoleHoldersText(primaryContactRole.id)})`
                          : ''}
                      </strong>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {(resolvedTask.handoffStatus === 'DRAFT' ||
                  resolvedTask.handoffStatus === 'REVISION_NEEDED') && (
                  <button
                    type="button"
                    onClick={() => onHandoffTransition(resolvedTask, 'REQUESTED')}
                    className="w-full whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] @min-[420px]:w-auto"
                  >
                    {primaryContactRole?.name || '회장'}에게 요청 제출
                  </button>
                )}
                {canHandoffAct && resolvedTask.handoffStatus === 'REQUESTED' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onHandoffTransition(resolvedTask, 'REVISION_NEEDED')
                      }
                      className="flex-1 whitespace-nowrap rounded-xl border border-[#FECDD3] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#C81E2B] @min-[420px]:flex-none"
                    >
                      보완 요청
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onHandoffTransition(resolvedTask, 'COMPLETED')
                      }
                      className="flex-1 whitespace-nowrap rounded-xl bg-[#00A870] px-3.5 py-2 text-[12.5px] font-semibold text-white @min-[420px]:flex-none"
                    >
                      지원 완료
                    </button>
                  </>
                )}
              </div>
            </div>

            {canDelegateHandoff &&
              resolvedTask.handoffStatus !== 'COMPLETED' &&
              standingRoles.length > 1 && (
                <div className="flex flex-col gap-1.5 border-t border-[#DBEAFE] pt-2.5 @min-[420px]:flex-row @min-[420px]:items-center @min-[420px]:justify-between">
                  <span className="text-[11.5px] font-bold text-[#1B64DA]">
                    내부 실무 임원 배분
                  </span>
                  <select
                    aria-label="내부 실무 임원 배분 선택"
                    value={resolvedTask.delegatedStandingRoleId || ''}
                    onChange={(e) =>
                      onDelegateHandoff?.(
                        resolvedTask,
                        e.target.value || undefined
                      )
                    }
                    className="w-full rounded-xl border border-[#BFDBFE] bg-white px-3 py-1.5 text-[12px] font-bold text-[#191F28] focus:border-[#3182F6] focus:outline-none @min-[420px]:w-auto"
                  >
                    <option value="">
                      직접 처리 ({primaryContactRole?.name || '회장'})
                    </option>
                    {standingRoles
                      .filter((r) => r.id !== primaryContactRole?.id)
                      .map((r) => {
                        const holders = getStandingRoleHoldersText(r.id);
                        return (
                          <option key={r.id} value={r.id}>
                            {r.name}
                            {holders ? ` (${holders})` : ''}에게 배분
                          </option>
                        );
                      })}
                  </select>
                </div>
              )}
          </section>
        )}

        {/* 제목 · 단계 · 마감일 · 마감일 고정 */}
        <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2">
          <div className="min-w-0 @min-[420px]:col-span-2">
            <label
              htmlFor={`${idPrefix}-title`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              업무 제목
            </label>
            <input
              id={`${idPrefix}-title`}
              type="text"
              disabled={!canEdit}
              value={resolvedTask.title}
              onChange={(e) => patchTask({ title: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white disabled:opacity-70"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-phase`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              업무 단계
            </label>
            <select
              id={`${idPrefix}-phase`}
              disabled={!canEdit}
              value={resolvedTask.phaseId}
              onChange={(e) => patchTask({ phaseId: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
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
              className="mb-1 flex flex-wrap items-center gap-1 text-[12px] font-semibold text-[#6B7684]"
            >
              <span>마감일</span>
              {resolvedTask.offsetDaysFromEvent !== null && (
                <span className="whitespace-nowrap text-[#3182F6] tabular-nums">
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
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
            />
          </div>

          <div className="@min-[420px]:col-span-2">
            <TdsSwitch
              id={`${idPrefix}-pin`}
              checked={resolvedTask.isDatePinned}
              disabled={!canEdit}
              onChange={(checked) => patchTask({ isDatePinned: checked })}
              label="마감일 고정"
              meta={
                <span
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    resolvedTask.isDatePinned
                      ? 'bg-[#EEF5FF] text-[#1B64DA]'
                      : 'bg-[#F2F4F6] text-[#6B7684]'
                  }`}
                >
                  <Pin className="h-3 w-3 shrink-0" />
                  <span>
                    {resolvedTask.isDatePinned ? '고정 유지' : '행사일 연동'}
                  </span>
                </span>
              }
            />
          </div>
        </div>

        {/* 담당자 배정 */}
        <TaskAssigneeField
          snapshot={snapshot}
          activeTerm={activeTerm}
          eventId={event.id}
          delegatedStandingRoleId={resolvedTask.delegatedStandingRoleId}
          disabled={!canEdit}
          value={{
            ownerKind: resolvedTask.ownerKind,
            targetTfRoleId: resolvedTask.targetTfRoleId,
            targetStandingRoleId: resolvedTask.targetStandingRoleId,
            assigneeMemberIds: explicitAssigneeIds,
            requiresHandoff: resolvedTask.requiresHandoff,
          }}
          onChange={handleAssigneeFieldChange}
        />

        {/* 상세 메모 */}
        <div>
          <label
            htmlFor={`${idPrefix}-desc`}
            className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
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
            className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[16px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white sm:text-[13px]"
          />
        </div>

        {/* 업무별 자동 알림 규칙 */}
        <section className="rounded-2xl bg-[#F7F9FC] p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-[#191F28] tabular-nums">
              <Bell className="h-4 w-4 shrink-0 text-[#F59E0B]" />
              <span>자동 알림 ({taskRules.length})</span>
            </h4>
            {canEdit && (
              <button
                type="button"
                onClick={() => handleAddRule(-3)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-1 text-[12px] font-bold text-[#1B64DA] hover:bg-[#DCEBFF]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>규칙 추가</span>
              </button>
            )}
          </div>

          <div className="mt-3 space-y-2">
            {taskRules.length === 0 ? (
              canEdit ? (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddRule(-3)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-dashed border-[#CFE2FF] bg-white px-3 py-2 text-[12px] font-semibold text-[#1B64DA] transition hover:border-[#3182F6] hover:bg-[#F5F9FF]"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>D-3 알림 추가</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddRule(-1)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-dashed border-[#CFE2FF] bg-white px-3 py-2 text-[12px] font-semibold text-[#1B64DA] transition hover:border-[#3182F6] hover:bg-[#F5F9FF]"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>D-1 알림 추가</span>
                  </button>
                </div>
              ) : (
                <p className="text-[12px] text-[#8B95A1]">알림 없음</p>
              )
            ) : (
              taskRules.map((rule) => (
                <div
                  key={rule.id}
                  className="@container rounded-xl border border-[#E8EDF3] bg-white p-3 text-[12px]"
                >
                  <div className="space-y-2 @min-[520px]:flex @min-[520px]:flex-wrap @min-[520px]:items-center @min-[520px]:gap-2 @min-[520px]:space-y-0">
                    <div className="grid grid-cols-1 gap-2 @min-[290px]:grid-cols-2 @min-[520px]:contents">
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 font-semibold tabular-nums @min-[520px]:w-auto @min-[520px]:py-1"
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
                      className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
                      >
                        {standingRoles.map((sr) => (
                          <option key={sr.id} value={sr.id}>
                            {sr.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <div className="flex items-center justify-between border-t border-[#E5E8EB]/60 pt-2 @min-[520px]:ml-auto @min-[520px]:justify-end @min-[520px]:gap-2 @min-[520px]:border-0 @min-[520px]:pt-0">
                      <span className="text-[11.5px] font-medium text-[#6B7684] @min-[520px]:hidden">
                        활성화
                      </span>
                      <div className="flex items-center gap-2">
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
                            className="ui-target-btn rounded-lg p-1 text-[#B0B8C1] hover:text-[#F04452]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {rule.recipientMode === 'CUSTOM_MEMBERS' && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#E5E8EB]/60 pt-2.5">
                      {snapshot.members.map((m) => {
                        const selectedIds = rule.customMemberIds || [];
                        const active = selectedIds.includes(m.id);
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
                                ? 'border-[#3182F6] bg-[#3182F6] text-white'
                                : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#B0B8C1]'
                            }`}
                          >
                            {m.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </TdsModal>
  );
};
