import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarPlus,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  Link2,
  MessageSquare,
  Pin,
  Plus,
  Send,
  Settings2,
  Square,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileItem,
  FiscalTerm,
  HandoffStatus,
  Member,
  NotificationRule,
  TaskItem,
  TaskOwnerKind,
  TaskStatus,
} from '../types/domain';
import { formatFileSize } from '../utils/fileFormatters';
import {
  REMINDER_RECIPIENT_MODE_LABELS,
  TASK_OWNER_KIND_LABELS,
} from '../constants/terminology';
import {
  canActOnTaskHandoff,
  canManageEventTasks,
  canSendEventReminders,
  getMemberEffectiveCapabilities,
  getPrimaryTfContactStandingRole,
} from '../utils/permissions';
import {
  applyTaskChecklistUpdate,
  createId,
  getTaskExplicitAssigneeIds,
  getTaskOwnerLabel,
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
import { ManualReminderModal, ManualReminderPayload } from './ManualReminderModal';
import { MemberMultiSelectPicker } from './MemberMultiSelectPicker';
import { ModalActionBar, TdsModal } from './TdsModal';
import {
  FilenameTruncate,
  HandoffStatusBadge,
  MemberAvatar,
  ResponsiveTabStrip,
  RolePill,
  TdsSwitch,
} from './UiPrimitives';

interface TaskDetailModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  task: TaskItem | null;
  onClose: () => void;
  onUpdateTask: (updated: TaskItem) => void;
  onDeleteTask: (taskId: string) => void;
  onAddComment: (taskId: string, body: string) => void;
  onHandoffTransition: (
    task: TaskItem,
    nextStatus: HandoffStatus,
    note?: string
  ) => void;
  /** 회장(대표 창구)이 TF 요청을 내부 실무 임원에게 배분하거나 직접 처리로 되돌림 */
  onDelegateHandoff?: (task: TaskItem, delegatedStandingRoleId?: string) => void;
  onSaveTaskRules: (taskId: string, rules: NotificationRule[]) => void;
  onSendTaskReminder: (payload: ManualReminderPayload) => Promise<void>;
  onUploadTaskFile: (params: {
    eventId: string;
    taskId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onDownloadDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onPreviewDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onDeleteDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onToast: (message: string) => void;
}

const STATUS_OPTIONS: Array<{ value: TaskStatus; label: string }> = [
  { value: 'TODO', label: '할 일' },
  { value: 'IN_PROGRESS', label: '진행 중' },
  { value: 'DONE', label: '완료' },
];

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  open,
  snapshot,
  activeTerm,
  currentMember,
  task,
  onClose,
  onUpdateTask,
  onDeleteTask,
  onAddComment,
  onHandoffTransition,
  onDelegateHandoff,
  onSaveTaskRules,
  onSendTaskReminder,
  onUploadTaskFile,
  onDownloadDriveFile,
  onPreviewDriveFile,
  onDeleteDriveFile,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const idPrefix = useId();
  const [modalMode, setModalMode] = useState<'run' | 'settings'>('run');
  const [reminderComposerOpen, setReminderComposerOpen] = useState(false);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [newCheckText, setNewCheckText] = useState('');
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadingName, setUploadingName] = useState<string>('');

  // 업무를 열 때마다 깔끔한 실행 뷰부터 시작
  useEffect(() => {
    setModalMode('run');
    setReminderComposerOpen(false);
    setShowLinkForm(false);
  }, [open, task?.id]);

  const event = useMemo(
    () => (task ? snapshot.events.find((e) => e.id === task.eventId) : undefined),
    [snapshot.events, task]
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

  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  if (!task || !event) return null;

  const today = todayPlainDateIso();
  const phase = phases.find((p) => p.id === task.phaseId);
  const ownerInfo = getTaskOwnerLabel(snapshot, task);

  const canEdit = canManageEventTasks(
    snapshot,
    activeTerm.id,
    event.id,
    currentMember.id
  );
  const canHandoffAct = canActOnTaskHandoff(
    snapshot,
    activeTerm.id,
    task,
    currentMember.id
  );
  const canRemind = canSendEventReminders(
    snapshot,
    activeTerm.id,
    event.id,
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
  const delegatedRole = task.delegatedStandingRoleId
    ? standingRoles.find((r) => r.id === task.delegatedStandingRoleId)
    : undefined;
  const getStandingRoleHoldersText = (roleId: string) =>
    snapshot.memberStandingRoles
      .filter(
        (msr) => msr.termId === activeTerm.id && msr.standingRoleId === roleId
      )
      .map((msr) => snapshot.members.find((m) => m.id === msr.memberId)?.name)
      .filter(Boolean)
      .join('·');

  const isEditingSettings = canEdit && modalMode === 'settings';
  const explicitAssigneeIds = getTaskExplicitAssigneeIds(task);
  const resolvedOwners = resolveTaskOwnerMembers(snapshot, activeTerm.id, task);
  const resolvedOwnerIds = resolvedOwners.map((m) => m.id);
  const comments = snapshot.taskComments.filter((c) => c.taskId === task.id);
  const taskRules = snapshot.notificationRules.filter((r) => r.taskId === task.id);
  const activeRuleCount = taskRules.filter((r) => r.isEnabled).length;

  const patchTask = (patch: Partial<TaskItem>) => {
    onUpdateTask({
      ...task,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleExplicitAssigneesChange = (nextIds: string[]) => {
    const unique = Array.from(new Set(nextIds));
    patchTask({
      assigneeMemberIds: unique.length > 0 ? unique : undefined,
      assigneeMemberId: unique[0] || undefined,
    });
  };

  const handleDueDateChange = (nextDate: string) => {
    const newOffset = diffCalendarDays(event.startDate, nextDate);
    patchTask({
      dueDate: nextDate,
      offsetDaysFromEvent: newOffset,
    });
  };

  const handleOwnerKindChange = (nextKind: TaskOwnerKind) => {
    const nextIndividualIds =
      nextKind === 'INDIVIDUAL'
        ? explicitAssigneeIds.length > 0
          ? explicitAssigneeIds
          : [currentMember.id]
        : explicitAssigneeIds;
    patchTask({
      ownerKind: nextKind,
      targetStandingRoleId:
        nextKind === 'STANDING_ROLE'
          ? task.targetStandingRoleId || primaryContactRole?.id || standingRoles[0]?.id
          : undefined,
      targetTfRoleId:
        nextKind === 'TF_ROLE'
          ? task.targetTfRoleId || tfRoles[0]?.id
          : undefined,
      assigneeMemberIds:
        nextIndividualIds.length > 0 ? nextIndividualIds : undefined,
      assigneeMemberId: nextIndividualIds[0] || undefined,
      requiresHandoff: nextKind === 'STANDING_ROLE' ? task.requiresHandoff : false,
      handoffStatus:
        nextKind === 'STANDING_ROLE' && task.requiresHandoff
          ? task.handoffStatus === 'NONE'
            ? 'DRAFT'
            : task.handoffStatus
          : 'NONE',
    });
  };

  const updateChecklist = (nextChecklist: TaskItem['checklist']) => {
    onUpdateTask(applyTaskChecklistUpdate(task, nextChecklist));
  };

  const handleAddChecklist = () => {
    if (!newCheckText.trim()) return;
    updateChecklist([
      ...task.checklist,
      { id: createId('chk'), text: newCheckText.trim(), done: false },
    ]);
    setNewCheckText('');
  };

  const handleAddAttachment = () => {
    if (!newLinkLabel.trim() || !newLinkUrl.trim()) return;
    const normalizedUrl = /^https?:\/\//i.test(newLinkUrl.trim())
      ? newLinkUrl.trim()
      : `https://${newLinkUrl.trim()}`;
    patchTask({
      attachments: [
        ...task.attachments,
        { id: createId('att'), label: newLinkLabel.trim(), url: normalizedUrl },
      ],
    });
    setNewLinkLabel('');
    setNewLinkUrl('');
    setShowLinkForm(false);
  };

  const handleAddRule = (offsetDays = -3) => {
    const nextRule: NotificationRule = {
      id: createId('nrule'),
      taskId: task.id,
      triggerKind:
        offsetDays < 0 ? 'BEFORE_DUE' : offsetDays === 0 ? 'ON_DUE' : 'OVERDUE',
      offsetDays,
      sendTimeKst: '09:00',
      recipientMode: 'TASK_OWNER',
      isEnabled: true,
    };
    onSaveTaskRules(task.id, [...taskRules, nextRule]);
  };

  const gcalUrl = buildGoogleCalendarUrl({
    title: `[${event.title}] ${task.title}`,
    startDate: task.dueDate,
    details: task.description,
  });

  const isOverdue =
    task.status !== 'DONE' && diffCalendarDays(today, task.dueDate) < 0;

  return (
    <>
    <TdsModal
      open={open}
      onClose={onClose}
      title={task.title}
      contextMeta={
        <>
          <span className="truncate font-semibold text-[#4E5968]">{event.title}</span>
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
              {formatKoreanFullDate(task.dueDate)} ({formatDDayLabel(task.dueDate, today)})
            </span>
          </span>
          {task.isDatePinned && (
            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
              <Pin className="h-2.5 w-2.5 shrink-0" />
              <span>고정</span>
            </span>
          )}
        </>
      }
      wide
      footer={
        isEditingSettings ? (
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => {
                  onDeleteTask(task.id);
                  onClose();
                }}
                className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>업무 삭제</span>
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setModalMode('run')}
                className="whitespace-nowrap rounded-xl bg-[#191F28] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
              >
                설정 완료
              </button>
            }
          />
        ) : (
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
                {canRemind && (
                  <button
                    type="button"
                    onClick={() => setReminderComposerOpen(true)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-2 text-[12px] font-semibold text-[#1B64DA] transition hover:bg-[#D4E8FF]"
                  >
                    <Bell className="h-3.5 w-3.5 shrink-0" />
                    <span>알림 보내기</span>
                  </button>
                )}
              </>
            }
            primary={
              <button
                type="button"
                onClick={onClose}
                className="whitespace-nowrap rounded-xl bg-[#191F28] px-5 py-2 text-[13px] font-semibold text-white transition hover:bg-[#333D4B]"
              >
                닫기
              </button>
            }
          />
        )
      }
    >
      <div className="space-y-4">
        {canEdit && (
          <ResponsiveTabStrip
            variant="segment"
            equalWidth
            ariaLabel="업무 보기 모드"
            value={modalMode}
            onChange={setModalMode}
            items={[
              { id: 'run', label: '실행 · 기록', shortLabel: '실행' },
              {
                id: 'settings',
                label: '일정 · 담당 · 알림',
                shortLabel: '설정',
                icon: <Settings2 className="h-3.5 w-3.5" />,
                count: activeRuleCount > 0 ? activeRuleCount : undefined,
              },
            ]}
          />
        )}

        {isEditingSettings ? (
          /* ============================
           * 설정 편집 모드 (일정·담당·알림 규칙)
           * ============================ */
          <div className="space-y-5">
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
                  value={task.title}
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
                  value={task.phaseId}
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
                  {task.offsetDaysFromEvent !== null && (
                    <span className="whitespace-nowrap text-[#3182F6] tabular-nums">
                      ({formatRelativeOffset(task.offsetDaysFromEvent)})
                    </span>
                  )}
                </label>
                <input
                  id={`${idPrefix}-due`}
                  type="date"
                  disabled={!canEdit}
                  value={task.dueDate}
                  onChange={(e) => handleDueDateChange(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
                />
              </div>

              <div className="@min-[420px]:col-span-2">
                <TdsSwitch
                  id={`${idPrefix}-pin`}
                  checked={task.isDatePinned}
                  disabled={!canEdit}
                  onChange={(checked) => patchTask({ isDatePinned: checked })}
                  label="마감일 고정"
                  meta={
                    <span
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                        task.isDatePinned
                          ? 'bg-[#EEF5FF] text-[#1B64DA]'
                          : 'bg-[#F2F4F6] text-[#6B7684]'
                      }`}
                    >
                      <Pin className="h-3 w-3 shrink-0" />
                      <span>{task.isDatePinned ? '고정 유지' : '행사일 연동'}</span>
                    </span>
                  }
                />
              </div>
            </div>

            {/* 담당 역할 · 복수 담당자 지정 */}
            <section className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-[#191F28]">
                  담당자 ({resolvedOwners.length}명)
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {resolvedOwners.length === 0 ? (
                    <span className="whitespace-nowrap text-[11.5px] font-semibold text-[#F04452]">
                      미배정
                    </span>
                  ) : (
                    resolvedOwners.map((m) => (
                      <RolePill key={m.id} label={m.name} colorToken={m.avatarColor} />
                    ))
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 @min-[420px]:grid-cols-2">
                <select
                  aria-label="담당 주체 구분"
                  disabled={!canEdit}
                  value={task.ownerKind}
                  onChange={(e) =>
                    handleOwnerKindChange(e.target.value as TaskOwnerKind)
                  }
                  className={`w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28] ${
                    task.ownerKind === 'INDIVIDUAL' ? '@min-[420px]:col-span-2' : ''
                  }`}
                >
                  <option value="TF_ROLE">{TASK_OWNER_KIND_LABELS.TF_ROLE}</option>
                  <option value="STANDING_ROLE">{TASK_OWNER_KIND_LABELS.STANDING_ROLE}</option>
                  <option value="INDIVIDUAL">{TASK_OWNER_KIND_LABELS.INDIVIDUAL} (복수 선택)</option>
                </select>

                {task.ownerKind === 'STANDING_ROLE' && (
                  <select
                    aria-label="담당 임원 직책"
                    disabled={!canEdit}
                    value={task.targetStandingRoleId || ''}
                    onChange={(e) => patchTask({ targetStandingRoleId: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                  >
                    {standingRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}

                {task.ownerKind === 'TF_ROLE' && (
                  <select
                    aria-label="담당 TF 역할"
                    disabled={!canEdit}
                    value={task.targetTfRoleId || ''}
                    onChange={(e) => patchTask({ targetTfRoleId: e.target.value })}
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                  >
                    {tfRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {task.ownerKind === 'INDIVIDUAL' ? (
                <MemberMultiSelectPicker
                  snapshot={snapshot}
                  activeTerm={activeTerm}
                  eventId={event.id}
                  compact
                  showPushBadge={false}
                  disabled={!canEdit}
                  selectedMemberIds={explicitAssigneeIds}
                  onChangeSelectedIds={handleExplicitAssigneesChange}
                  searchLabel="담당 회원 검색"
                />
              ) : (
                <details
                  open={explicitAssigneeIds.length > 0}
                  className="tds-details rounded-xl border border-[#E5E8EB] bg-white px-3 py-2"
                >
                  <summary className="cursor-pointer text-[12px] font-semibold text-[#4E5968]">
                    공동 담당 회원 추가 지정
                    {explicitAssigneeIds.length > 0
                      ? ` (${explicitAssigneeIds.length}명)`
                      : ''}
                  </summary>
                  <div className="mt-2.5">
                    <MemberMultiSelectPicker
                      snapshot={snapshot}
                      activeTerm={activeTerm}
                      eventId={event.id}
                      compact
                      showPushBadge={false}
                      disabled={!canEdit}
                      selectedMemberIds={explicitAssigneeIds}
                      onChangeSelectedIds={handleExplicitAssigneesChange}
                      searchLabel="공동 담당 회원 검색"
                    />
                  </div>
                </details>
              )}

              {task.ownerKind === 'STANDING_ROLE' && (
                <TdsSwitch
                  id={`${idPrefix}-handoff`}
                  checked={task.requiresHandoff}
                  disabled={!canEdit}
                  onChange={(checked) =>
                    patchTask({
                      requiresHandoff: checked,
                      handoffStatus: checked
                        ? task.handoffStatus === 'NONE'
                          ? 'DRAFT'
                          : task.handoffStatus
                        : 'NONE',
                    })
                  }
                  label="임원 지원 요청 연동"
                  meta={
                    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3182F6]" />
                      <span>요청 → 보완/완료</span>
                    </span>
                  }
                />
              )}
            </section>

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
                value={task.description}
                onChange={(e) => patchTask({ description: e.target.value })}
                placeholder="메모 입력"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>

            {/* 업무별 자동 알림 규칙 */}
            <section className="rounded-2xl border border-[#E5E8EB] p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-[#191F28] tabular-nums">
                  <Bell className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <span>자동 알림 ({taskRules.length})</span>
                </h4>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleAddRule(-3)}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1 text-[12px] font-semibold text-[#333D4B] hover:bg-[#E5E8EB]"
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
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-dashed border-[#D1D6DB] bg-[#FAFBFD] px-3 py-2 text-[12px] font-semibold text-[#4E5968] transition hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#1B64DA]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>D-3 알림 추가</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddRule(-1)}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-dashed border-[#D1D6DB] bg-[#FAFBFD] px-3 py-2 text-[12px] font-semibold text-[#4E5968] transition hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#1B64DA]"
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
                      className="@container rounded-xl border border-[#F2F4F6] bg-[#F9FAFB] p-3 text-[12px]"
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
                                task.id,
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
                            className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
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
                                task.id,
                                taskRules.map((r) =>
                                  r.id === rule.id
                                    ? { ...r, sendTimeKst: e.target.value }
                                    : r
                                )
                              )
                            }
                            className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold tabular-nums @min-[520px]:w-auto @min-[520px]:py-1"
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
                              task.id,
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
                                          ? r.customMemberIds && r.customMemberIds.length > 0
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
                          className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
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
                                task.id,
                                taskRules.map((r) =>
                                  r.id === rule.id
                                    ? { ...r, customStandingRoleId: e.target.value }
                                    : r
                                )
                              )
                            }
                            className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold @min-[520px]:w-auto @min-[520px]:py-1"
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
                                  task.id,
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
                                    task.id,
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
                                    task.id,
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
        ) : (
          /* ============================
           * 기본 실행 · 기록 뷰 (읽기·체크·파일·코멘트 집중)
           * ============================ */
          <div className="space-y-4">
            {/* 요약 메타 스트립 (단계 + 역할 + 개별 담당자 칩 + 알림 수) */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12px]">
              {phase && (
                <RolePill label={phase.name} colorToken={phase.colorToken} />
              )}
              {(task.ownerKind !== 'INDIVIDUAL' || resolvedOwners.length === 0) && (
                <RolePill
                  label={ownerInfo.label}
                  colorToken={ownerInfo.colorToken}
                  prefixDot={task.ownerKind === 'STANDING_ROLE'}
                />
              )}
              {resolvedOwners.map((m) => (
                <RolePill
                  key={m.id}
                  label={m.name}
                  colorToken={m.avatarColor}
                />
              ))}
              {activeRuleCount > 0 && (
                <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#B45309] tabular-nums">
                  <Bell className="h-3 w-3 shrink-0" />
                  <span>알림 {activeRuleCount}</span>
                </span>
              )}
            </div>

            {/* 원탭 상태 전환 세그먼트 */}
            <div
              role="radiogroup"
              aria-label="진행 상태"
              className="grid grid-cols-3 rounded-xl bg-[#F2F4F6] p-1"
            >
              {STATUS_OPTIONS.map(({ value, label }) => {
                const active = task.status === value;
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
                          task.requiresHandoff && value === 'DONE'
                            ? 'COMPLETED'
                            : task.handoffStatus,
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

            {/* 임원 지원 요청 액션 바 (회장 단일 접수 + 내부 임원 배분 #5) */}
            {task.requiresHandoff && (
              <section className="space-y-2.5 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] px-3.5 py-3">
                <div className="flex flex-col gap-2.5 @min-[420px]:flex-row @min-[420px]:items-center @min-[420px]:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="whitespace-nowrap text-[13px] font-bold text-[#1B64DA]">
                        {primaryContactRole?.name || '회장'} 대표 창구 · 임원 지원 요청
                      </span>
                      <HandoffStatusBadge status={task.handoffStatus} />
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
                    {(task.handoffStatus === 'DRAFT' ||
                      task.handoffStatus === 'REVISION_NEEDED') && (
                      <button
                        type="button"
                        onClick={() => onHandoffTransition(task, 'REQUESTED')}
                        className="w-full whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] @min-[420px]:w-auto"
                      >
                        {primaryContactRole?.name || '회장'}에게 요청 제출
                      </button>
                    )}
                    {canHandoffAct && task.handoffStatus === 'REQUESTED' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onHandoffTransition(task, 'REVISION_NEEDED')
                          }
                          className="flex-1 whitespace-nowrap rounded-xl border border-[#FECDD3] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#C81E2B] @min-[420px]:flex-none"
                        >
                          보완 요청
                        </button>
                        <button
                          type="button"
                          onClick={() => onHandoffTransition(task, 'COMPLETED')}
                          className="flex-1 whitespace-nowrap rounded-xl bg-[#00A870] px-3.5 py-2 text-[12.5px] font-semibold text-white @min-[420px]:flex-none"
                        >
                          지원 완료
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* 회장 전용 내부 임원 배분 컨트롤 */}
                {canDelegateHandoff &&
                  task.handoffStatus !== 'COMPLETED' &&
                  standingRoles.length > 1 && (
                    <div className="flex flex-col gap-1.5 border-t border-[#DBEAFE] pt-2.5 @min-[420px]:flex-row @min-[420px]:items-center @min-[420px]:justify-between">
                      <span className="text-[11.5px] font-bold text-[#1B64DA]">
                        내부 실무 임원 배분
                      </span>
                      <select
                        aria-label="내부 실무 임원 배분 선택"
                        value={task.delegatedStandingRoleId || ''}
                        onChange={(e) =>
                          onDelegateHandoff?.(task, e.target.value || undefined)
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

            {/* 메모 요약 (내용이 있을 때만 표시) */}
            {task.description.trim() && (
              <p className="text-ko-wrap rounded-xl bg-[#F7F8FA] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#4E5968] whitespace-pre-wrap">
                {task.description}
              </p>
            )}

            {/* 1. 세부 스텝 · 체크리스트 */}
            <section className="space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
              {(() => {
                const chkTotal = task.checklist.length;
                const chkDone = task.checklist.filter((c) => c.done).length;
                const chkPct =
                  chkTotal > 0 ? Math.round((chkDone / chkTotal) * 100) : 0;
                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-[13.5px] font-bold text-[#191F28]">
                        체크리스트
                      </h4>
                      {chkTotal > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold tabular-nums">
                          <span className="text-[#8B95A1]">
                            {chkDone}/{chkTotal}
                          </span>
                          <span
                            className={
                              chkPct === 100
                                ? 'text-[#007A52]'
                                : 'text-[#1B64DA]'
                            }
                          >
                            {chkPct}%
                          </span>
                        </span>
                      )}
                    </div>
                    {chkTotal > 0 && (
                      <div
                        aria-hidden="true"
                        className="h-1.5 w-full overflow-hidden rounded-full bg-[#ECEFF2]"
                      >
                        <div
                          className={`h-full w-full origin-left rounded-full transition-transform duration-200 ${
                            chkPct === 100 ? 'bg-[#00A870]' : 'bg-[#3182F6]'
                          }`}
                          style={{ transform: `scaleX(${chkPct / 100})` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              {task.checklist.length > 0 && (
                <div className="divide-y divide-[#F2F4F6]">
                  {task.checklist.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 py-2 first:pt-0"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          updateChecklist(
                            task.checklist.map((c) =>
                              c.id === item.id ? { ...c, done: !c.done } : c
                            )
                          )
                        }
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left text-[13.5px] text-[#333D4B]"
                      >
                        {item.done ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#B0B8C1]" />
                        )}
                        <span
                          className={`text-ko-wrap min-w-0 ${
                            item.done ? 'text-[#8B95A1] line-through' : ''
                          }`}
                        >
                          {item.text}
                        </span>
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() =>
                            updateChecklist(
                              task.checklist.filter((c) => c.id !== item.id)
                            )
                          }
                          aria-label="체크 항목 삭제"
                          className="ui-target-btn mt-0.5 shrink-0 text-[#B0B8C1] hover:text-[#F04452]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="할 일 추가"
                  value={newCheckText}
                  onChange={(e) => setNewCheckText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddChecklist();
                    }
                  }}
                  placeholder="할 일 추가"
                  className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddChecklist}
                  aria-label="체크 항목 추가"
                  className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-2 text-[12.5px] font-bold text-[#333D4B] hover:bg-[#E5E8EB]"
                >
                  추가
                </button>
              </div>
            </section>

            {/* 2. 산출물 파일 · 참고 링크 */}
            <section className="space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-bold text-[#191F28] tabular-nums">
                  <Link2 className="h-4 w-4 shrink-0 text-[#3182F6]" />
                  <span>첨부 ({task.attachments.length})</span>
                </h4>

                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setUploadingName(file.name);
                      setUploadPct(0);
                      const controller = new AbortController();
                      try {
                        const uploaded = await onUploadTaskFile({
                          eventId: event.id,
                          taskId: task.id,
                          file,
                          sharePublic: true,
                          onProgress: (p) => setUploadPct(p),
                          signal: controller.signal,
                        });
                        if (uploaded) {
                          patchTask({
                            attachments: [
                              ...task.attachments,
                              {
                                id: createId('att'),
                                label: uploaded.name,
                                url: uploaded.webViewLink,
                                driveFileItemId: uploaded.id,
                              },
                            ],
                          });
                        }
                      } catch (err) {
                        onToast(
                          err instanceof Error
                            ? err.message
                            : '파일 업로드에 실패했습니다.'
                        );
                      } finally {
                        setUploadPct(null);
                        setUploadingName('');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowLinkForm((v) => !v)}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] hover:bg-[#E5E8EB]"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span>링크</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadPct !== null}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#1B64DA] hover:bg-[#D4E8FF] disabled:opacity-60"
                  >
                    <UploadCloud className="h-3.5 w-3.5 shrink-0" />
                    <span>파일 올리기</span>
                  </button>
                </div>
              </div>

              {uploadPct !== null && (
                <div className="rounded-xl bg-[#EEF5FF]/60 px-3 py-2">
                  <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px] font-bold text-[#1B64DA]">
                    <FilenameTruncate filename={uploadingName} className="min-w-0 flex-1" />
                    <span className="shrink-0 tabular-nums">{uploadPct}%</span>
                  </div>
                  <progress
                    max={100}
                    value={uploadPct > 0 ? uploadPct : undefined}
                    aria-label="업무 파일 업로드 진행률"
                    className="tds-progress"
                  />
                </div>
              )}

              {task.attachments.length > 0 && (
                <div className="divide-y divide-[#F2F4F6]">
                  {task.attachments.map((att) => {
                    const driveFile = att.driveFileItemId
                      ? (snapshot.driveFiles || []).find(
                          (f) => f.id === att.driveFileItemId
                        )
                      : undefined;

                    return (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                      >
                        {driveFile ? (
                          <button
                            type="button"
                            onClick={() => void onPreviewDriveFile(driveFile)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-[#1B64DA] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            <FilenameTruncate
                              filename={driveFile.name}
                              sizeText={formatFileSize(driveFile.sizeBytes)}
                              className="min-w-0 flex-1"
                            />
                          </button>
                        ) : (
                          <a
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            title={att.label}
                            className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-[#1B64DA] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            <span className="min-w-0 truncate">{att.label}</span>
                          </a>
                        )}

                        <div className="flex shrink-0 items-center gap-1">
                          {driveFile && (
                            <>
                              <button
                                type="button"
                                onClick={() => void onDownloadDriveFile(driveFile)}
                                aria-label={`${driveFile.name} 다운로드`}
                                className="ui-target-btn rounded-lg p-1 text-[#4E5968] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(
                                    driveFile.webViewLink
                                  );
                                  onToast('외부 공유 링크를 복사했습니다.');
                                }}
                                aria-label={`${driveFile.name} 공유 링크 복사`}
                                className="ui-target-btn rounded-lg p-1 text-[#4E5968] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (driveFile) {
                                void onDeleteDriveFile(driveFile);
                              }
                              patchTask({
                                attachments: task.attachments.filter(
                                  (a) => a.id !== att.id
                                ),
                              });
                            }}
                            aria-label="첨부 삭제"
                            className="ui-target-btn rounded-lg p-1 text-[#B0B8C1] hover:text-[#F04452]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {showLinkForm && (
                <div className="space-y-1.5 rounded-xl bg-[#F7F8FA] p-2.5">
                  <input
                    type="text"
                    aria-label="링크 이름"
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                    placeholder="링크 이름 (예: 기획안)"
                    className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] outline-none focus:border-[#3182F6]"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      aria-label="링크 주소"
                      value={newLinkUrl}
                      onChange={(e) => setNewLinkUrl(e.target.value)}
                      placeholder="https://..."
                      className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] outline-none focus:border-[#3182F6]"
                    />
                    <button
                      type="button"
                      onClick={handleAddAttachment}
                      className="shrink-0 whitespace-nowrap rounded-lg bg-[#191F28] px-3 py-1.5 text-[12px] font-semibold text-white"
                    >
                      저장
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 3. 협업 코멘트 */}
            <section className="space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
              <h4 className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#191F28] tabular-nums">
                <MessageSquare className="h-4 w-4 shrink-0 text-[#3182F6]" />
                <span>코멘트 ({comments.length})</span>
              </h4>

              {comments.length > 0 && (
                <div className="space-y-2">
                  {comments.map((c) => {
                    const author = snapshot.members.find(
                      (m) => m.id === c.authorMemberId
                    );
                    return (
                      <div
                        key={c.id}
                        className="flex items-start gap-2.5 rounded-xl bg-[#F7F8FA] p-3"
                      >
                        <MemberAvatar
                          name={author?.name || '?'}
                          colorToken={author?.avatarColor || 'slate'}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="whitespace-nowrap text-[12px] font-bold text-[#191F28]">
                            {author?.name || '멤버'}
                          </span>
                          <p className="text-ko-wrap mt-0.5 whitespace-pre-wrap text-[13px] text-[#333D4B]">
                            {c.body}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label="코멘트 입력"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && commentBody.trim()) {
                      e.preventDefault();
                      onAddComment(task.id, commentBody.trim());
                      setCommentBody('');
                    }
                  }}
                  placeholder="코멘트 입력"
                  className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!commentBody.trim()) return;
                    onAddComment(task.id, commentBody.trim());
                    setCommentBody('');
                  }}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[13px] font-semibold text-white transition hover:bg-[#1B64DA]"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" />
                  <span>전송</span>
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </TdsModal>
    <ManualReminderModal
      open={reminderComposerOpen}
      onClose={() => setReminderComposerOpen(false)}
      snapshot={snapshot}
      activeTerm={activeTerm}
      currentMember={currentMember}
      eventId={event.id}
      taskId={task.id}
      contextLabel={`${event.title} · ${task.title}`}
      titlePrefix={`[${event.title}]`}
      initialTargetMode="MEMBERS"
      initialMemberIds={resolvedOwnerIds}
      initialTitle={task.title}
      initialBody={`"${task.title}" 마감일(${task.dueDate})을 확인해 주세요.`}
      extraPreset={
        resolvedOwnerIds.length > 0
          ? { label: '이 업무 담당자', memberIds: resolvedOwnerIds }
          : undefined
      }
      onSend={onSendTaskReminder}
      onToast={onToast}
    />
    </>
  );
};
