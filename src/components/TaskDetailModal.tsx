import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  CalendarPlus,
  CheckSquare,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Link2,
  MessageSquare,
  Plus,
  Send,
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
  ROLE_TERMS,
  TASK_OWNER_KIND_LABELS,
} from '../constants/terminology';
import {
  canActOnTaskHandoff,
  canManageEventTasks,
  canSendEventReminders,
} from '../utils/permissions';
import {
  createId,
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
import { TdsModal } from './TdsModal';
import {
  HandoffStatusBadge,
  MemberAvatar,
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
  onSaveTaskRules: (taskId: string, rules: NotificationRule[]) => void;
  onSendQuickReminder: (task: TaskItem) => void;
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
  onSaveTaskRules,
  onSendQuickReminder,
  onUploadTaskFile,
  onDownloadDriveFile,
  onPreviewDriveFile,
  onDeleteDriveFile,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isEditingSettings, setIsEditingSettings] = useState(false);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [newCheckText, setNewCheckText] = useState('');
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadingName, setUploadingName] = useState<string>('');

  // 업무를 열 때마다 깔끔한 실행 뷰부터 시작
  useEffect(() => {
    setIsEditingSettings(false);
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

  const resolvedOwners = resolveTaskOwnerMembers(snapshot, activeTerm.id, task);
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

  const handleDueDateChange = (nextDate: string) => {
    const newOffset = diffCalendarDays(event.startDate, nextDate);
    patchTask({
      dueDate: nextDate,
      offsetDaysFromEvent: newOffset,
    });
  };

  const handleOwnerKindChange = (nextKind: TaskOwnerKind) => {
    patchTask({
      ownerKind: nextKind,
      targetStandingRoleId:
        nextKind === 'STANDING_ROLE' ? standingRoles[0]?.id : undefined,
      targetTfRoleId: nextKind === 'TF_ROLE' ? tfRoles[0]?.id : undefined,
      assigneeMemberId:
        nextKind === 'INDIVIDUAL' ? currentMember.id : undefined,
      requiresHandoff: nextKind === 'STANDING_ROLE' ? task.requiresHandoff : false,
      handoffStatus:
        nextKind === 'STANDING_ROLE' && task.requiresHandoff
          ? task.handoffStatus === 'NONE'
            ? 'DRAFT'
            : task.handoffStatus
          : 'NONE',
    });
  };

  const handleAddChecklist = () => {
    if (!newCheckText.trim()) return;
    patchTask({
      checklist: [
        ...task.checklist,
        { id: createId('chk'), text: newCheckText.trim(), done: false },
      ],
    });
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

  const handleAddRule = () => {
    const nextRule: NotificationRule = {
      id: createId('nrule'),
      taskId: task.id,
      triggerKind: 'BEFORE_DUE',
      offsetDays: -3,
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
    <TdsModal
      open={open}
      onClose={onClose}
      title={isEditingSettings ? '일정 · 담당 · 알림 설정' : task.title}
      subtitle={`${event.title} · 마감 ${formatKoreanFullDate(task.dueDate)} (${formatDDayLabel(
        task.dueDate,
        today
      )})`}
      wide
      footer={
        isEditingSettings ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onDeleteTask(task.id);
                onClose();
              }}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>업무 삭제</span>
            </button>
            <button
              type="button"
              onClick={() => setIsEditingSettings(false)}
              className="rounded-xl bg-[#191F28] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
            >
              설정 완료
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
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
                  onClick={() => onSendQuickReminder(task)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-2 text-[12px] font-semibold text-[#1B64DA] transition hover:bg-[#D4E8FF]"
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span>담당자 알림</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap rounded-xl bg-[#191F28] px-5 py-2 text-[13px] font-semibold text-white transition hover:bg-[#333D4B]"
            >
              닫기
            </button>
          </div>
        )
      }
    >
      {isEditingSettings ? (
        /* ============================
         * 설정 편집 모드 (일정·담당·알림 규칙)
         * ============================ */
        <div className="space-y-5">
          <button
            type="button"
            onClick={() => setIsEditingSettings(false)}
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4E5968] hover:text-[#191F28]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>실행 · 기록 화면으로 돌아가기</span>
          </button>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                업무 제목
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={task.title}
                onChange={(e) => patchTask({ title: e.target.value })}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white disabled:opacity-70"
              />
            </div>

            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                업무 단계
              </label>
              <select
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
              <label className="mb-1 flex flex-wrap items-center gap-1 text-[12px] font-semibold text-[#6B7684]">
                <span>마감일</span>
                {task.offsetDaysFromEvent !== null && (
                  <span className="whitespace-nowrap text-[#3182F6] tabular-nums">
                    (행사 기준 {formatRelativeOffset(task.offsetDaysFromEvent)})
                  </span>
                )}
              </label>
              <input
                type="date"
                disabled={!canEdit}
                value={task.dueDate}
                onChange={(e) => handleDueDateChange(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
              />
            </div>

            <div className="sm:col-span-2">
              <TdsSwitch
                checked={task.isDatePinned}
                disabled={!canEdit}
                onChange={(checked) => patchTask({ isDatePinned: checked })}
                label="마감일 고정"
                description="행사 날짜가 바뀌어도 이 마감일을 유지해요"
              />
            </div>
          </div>

          {/* 담당 역할 지정 */}
          <section className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#191F28]">담당 주체</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11.5px] font-medium text-[#6B7684]">
                  현재 담당자
                </span>
                {resolvedOwners.length === 0 ? (
                  <span className="text-[11.5px] font-semibold text-[#F04452]">
                    배정 인원 없음
                  </span>
                ) : (
                  resolvedOwners.map((m) => (
                    <RolePill key={m.id} label={m.name} colorToken={m.avatarColor} />
                  ))
                )}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <select
                disabled={!canEdit}
                value={task.ownerKind}
                onChange={(e) =>
                  handleOwnerKindChange(e.target.value as TaskOwnerKind)
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28]"
              >
                <option value="TF_ROLE">{TASK_OWNER_KIND_LABELS.TF_ROLE}</option>
                <option value="STANDING_ROLE">{TASK_OWNER_KIND_LABELS.STANDING_ROLE}</option>
                <option value="INDIVIDUAL">{TASK_OWNER_KIND_LABELS.INDIVIDUAL}</option>
              </select>

              {task.ownerKind === 'STANDING_ROLE' && (
                <select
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

              {task.ownerKind === 'INDIVIDUAL' && (
                <select
                  disabled={!canEdit}
                  value={task.assigneeMemberId || ''}
                  onChange={(e) => patchTask({ assigneeMemberId: e.target.value })}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                >
                  {snapshot.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {task.ownerKind === 'STANDING_ROLE' && (
              <TdsSwitch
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
                label="임원 지원 요청으로 연결"
                description={`켜면 ${ROLE_TERMS.standingInbox}에서 요청 · 보완 · 완료 상태로 함께 관리해요.`}
              />
            )}
          </section>

          {/* 상세 메모 */}
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              상세 메모
            </label>
            <textarea
              rows={3}
              disabled={!canEdit}
              value={task.description}
              onChange={(e) => patchTask({ description: e.target.value })}
              placeholder="업무 진행 방법이나 전달 사항을 적어주세요"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          {/* 업무별 자동 알림 규칙 */}
          <section className="rounded-2xl border border-[#E5E8EB] p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-[#191F28]">
                <Bell className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                <span>자동 준비 알림 규칙 ({taskRules.length})</span>
              </h4>
              {canEdit && (
                <button
                  type="button"
                  onClick={handleAddRule}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1 text-[12px] font-semibold text-[#333D4B] hover:bg-[#E5E8EB]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>규칙 추가</span>
                </button>
              )}
            </div>

            <div className="mt-3 space-y-2">
              {taskRules.length === 0 ? (
                <p className="text-[12px] text-[#8B95A1]">
                  등록된 자동 알림 규칙이 없습니다.
                </p>
              ) : (
                taskRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="space-y-2 rounded-xl border border-[#F2F4F6] bg-[#F9FAFB] p-3 text-[12px] sm:flex sm:flex-wrap sm:items-center sm:gap-2 sm:space-y-0"
                  >
                    <div className="grid grid-cols-2 gap-2 sm:contents">
                      <select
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold sm:w-auto sm:py-1"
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold sm:w-auto sm:py-1"
                      />
                    </div>

                    <select
                      disabled={!canEdit}
                      value={rule.recipientMode}
                      onChange={(e) =>
                        onSaveTaskRules(
                          task.id,
                          taskRules.map((r) =>
                            r.id === rule.id
                              ? {
                                  ...r,
                                  recipientMode: e.target
                                    .value as NotificationRule['recipientMode'],
                                  customStandingRoleId:
                                    e.target.value === 'CUSTOM_STANDING_ROLE'
                                      ? standingRoles[0]?.id
                                      : undefined,
                                }
                              : r
                          )
                        )
                      }
                      className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold sm:w-auto sm:py-1"
                    >
                      <option value="TASK_OWNER">{REMINDER_RECIPIENT_MODE_LABELS.TASK_OWNER}</option>
                      <option value="TF_LEADS">{REMINDER_RECIPIENT_MODE_LABELS.TF_LEADS}</option>
                      <option value="ALL_TF">{REMINDER_RECIPIENT_MODE_LABELS.ALL_TF}</option>
                      <option value="CUSTOM_STANDING_ROLE">
                        {REMINDER_RECIPIENT_MODE_LABELS.CUSTOM_STANDING_ROLE}
                      </option>
                    </select>

                    {rule.recipientMode === 'CUSTOM_STANDING_ROLE' && (
                      <select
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
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 font-semibold sm:w-auto sm:py-1"
                      >
                        {standingRoles.map((sr) => (
                          <option key={sr.id} value={sr.id}>
                            {sr.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <div className="flex items-center justify-between border-t border-[#E5E8EB]/60 pt-2 sm:ml-auto sm:justify-end sm:gap-2 sm:border-0 sm:pt-0">
                      <span className="text-[11.5px] font-medium text-[#6B7684] sm:hidden">
                        알림 활성화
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
                            className="rounded-lg p-1 text-[#B0B8C1] hover:text-[#F04452]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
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
          {/* 요약 메타 스트립 + 편집 진입 버튼 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              {phase && (
                <RolePill label={phase.name} colorToken={phase.colorToken} />
              )}
              <RolePill
                label={
                  resolvedOwners.length > 0
                    ? `${ownerInfo.label} · ${resolvedOwners
                        .map((m) => m.name)
                        .join(', ')}`
                    : ownerInfo.label
                }
                colorToken={ownerInfo.colorToken}
                prefixDot={task.ownerKind === 'STANDING_ROLE'}
              />
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  isOverdue
                    ? 'bg-[#FFF0F1] text-[#C81E2B]'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
                }`}
              >
                <Calendar className="h-3 w-3 shrink-0" />
                <span>
                  {formatDDayLabel(task.dueDate, today)}
                  {task.isDatePinned ? ' · 고정' : ''}
                </span>
              </span>
              {activeRuleCount > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#B45309] tabular-nums">
                  <Bell className="h-3 w-3" />
                  <span>알림 {activeRuleCount}</span>
                </span>
              )}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => setIsEditingSettings(true)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB] hover:text-[#191F28]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>일정·담당 편집</span>
              </button>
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
                  className={`min-h-[36px] rounded-lg text-[13px] font-semibold transition ${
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

          {/* 임원 지원 요청 액션 바 (연결된 경우에만 표시) */}
          {task.requiresHandoff && (
            <section className="rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] px-3.5 py-3">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-bold text-[#1B64DA]">
                    임원 지원 요청
                  </span>
                  <HandoffStatusBadge status={task.handoffStatus} />
                </div>

                <div className="flex flex-wrap gap-2">
                  {(task.handoffStatus === 'DRAFT' ||
                    task.handoffStatus === 'REVISION_NEEDED') && (
                    <button
                      type="button"
                      onClick={() => onHandoffTransition(task, 'REQUESTED')}
                      className="w-full whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] sm:w-auto"
                    >
                      임원에게 요청 제출하기
                    </button>
                  )}
                  {canHandoffAct && task.handoffStatus === 'REQUESTED' && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onHandoffTransition(task, 'REVISION_NEEDED')
                        }
                        className="flex-1 whitespace-nowrap rounded-xl border border-[#FECDD3] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#C81E2B] sm:flex-none"
                      >
                        보완 요청
                      </button>
                      <button
                        type="button"
                        onClick={() => onHandoffTransition(task, 'COMPLETED')}
                        className="flex-1 whitespace-nowrap rounded-xl bg-[#00A870] px-3.5 py-2 text-[12.5px] font-semibold text-white sm:flex-none"
                      >
                        지원 완료
                      </button>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 메모 요약 (내용이 있을 때만 표시) */}
          {task.description.trim() && (
            <p className="rounded-xl bg-[#F7F8FA] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#4E5968] break-keep whitespace-pre-wrap">
              {task.description}
            </p>
          )}

          {/* 1. 세부 스텝 · 체크리스트 */}
          <section className="space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
            <div className="flex items-center justify-between">
              <h4 className="text-[13.5px] font-bold text-[#191F28]">
                세부 스텝 · 체크리스트
              </h4>
              {task.checklist.length > 0 && (
                <span className="text-[12px] font-semibold text-[#8B95A1] tabular-nums">
                  {task.checklist.filter((c) => c.done).length}/{task.checklist.length}
                </span>
              )}
            </div>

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
                        patchTask({
                          checklist: task.checklist.map((c) =>
                            c.id === item.id ? { ...c, done: !c.done } : c
                          ),
                        })
                      }
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left text-[13.5px] text-[#333D4B]"
                    >
                      {item.done ? (
                        <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]" />
                      ) : (
                        <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#B0B8C1]" />
                      )}
                      <span
                        className={`min-w-0 break-words ${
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
                          patchTask({
                            checklist: task.checklist.filter((c) => c.id !== item.id),
                          })
                        }
                        aria-label="체크 항목 삭제"
                        className="mt-0.5 shrink-0 text-[#B0B8C1] hover:text-[#F04452]"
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
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddChecklist();
                  }
                }}
                placeholder="실행 스텝 추가 후 Enter..."
                className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
              />
              <button
                type="button"
                onClick={handleAddChecklist}
                aria-label="체크 항목 추가"
                className="shrink-0 rounded-xl bg-[#F2F4F6] px-3 py-2 text-[12.5px] font-bold text-[#333D4B] hover:bg-[#E5E8EB]"
              >
                추가
              </button>
            </div>
          </section>

          {/* 2. 산출물 파일 · 참고 링크 */}
          <section className="space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#191F28]">
                <Link2 className="h-4 w-4 shrink-0 text-[#3182F6]" />
                <span>첨부 파일 · 링크 ({task.attachments.length})</span>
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
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] hover:bg-[#E5E8EB]"
                >
                  <Plus className="h-3 w-3" />
                  <span>링크</span>
                </button>
                <button
                  type="button"
                  disabled={uploadPct !== null}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#1B64DA] hover:bg-[#D4E8FF] disabled:opacity-60"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>파일 올리기</span>
                </button>
              </div>
            </div>

            {uploadPct !== null && (
              <div className="rounded-xl bg-[#EEF5FF]/60 px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px] font-bold text-[#1B64DA]">
                  <span className="min-w-0 truncate">{uploadingName}</span>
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
                          title={driveFile.name}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-[#1B64DA] hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {driveFile.name} ({formatFileSize(driveFile.sizeBytes)})
                          </span>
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
                          <span className="truncate">{att.label}</span>
                        </a>
                      )}

                      <div className="flex shrink-0 items-center gap-1">
                        {driveFile && (
                          <>
                            <button
                              type="button"
                              onClick={() => void onDownloadDriveFile(driveFile)}
                              aria-label={`${driveFile.name} 다운로드`}
                              className="rounded-lg p-1 text-[#4E5968] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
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
                              className="rounded-lg p-1 text-[#4E5968] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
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
                          className="rounded-lg p-1 text-[#B0B8C1] hover:text-[#F04452]"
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
                  value={newLinkLabel}
                  onChange={(e) => setNewLinkLabel(e.target.value)}
                  placeholder="링크 이름 (예: 기획안 구글독스)"
                  className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] outline-none focus:border-[#3182F6]"
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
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
            <h4 className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#191F28]">
              <MessageSquare className="h-4 w-4 shrink-0 text-[#3182F6]" />
              <span>협업 코멘트 ({comments.length})</span>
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
                        <span className="text-[12px] font-bold text-[#191F28]">
                          {author?.name || '멤버'}
                        </span>
                        <p className="mt-0.5 break-words whitespace-pre-wrap text-[13px] text-[#333D4B]">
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
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commentBody.trim()) {
                    e.preventDefault();
                    onAddComment(task.id, commentBody.trim());
                    setCommentBody('');
                  }
                }}
                placeholder="진행 상황이나 전달 메모를 남겨주세요..."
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
                <Send className="h-3.5 w-3.5" />
                <span>전송</span>
              </button>
            </div>
          </section>
        </div>
      )}
    </TdsModal>
  );
};
