import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  Cloud,
  Edit3,
  FileText,
  MapPin,
  Paperclip,
  Plus,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  EventOperationMode,
  EventPlanMeta,
  FiscalTerm,
  MeetingActionItem,
  MeetingNote,
  Member,
  PlanUpdatePushPayload,
  PushAudienceGroup,
  TaskItem,
  TaskOwnerKind,
} from '../types/domain';
import {
  resolvePushAudienceMembers,
  summarizeEventChanges,
} from '../utils/audienceResolver';
import {
  generateEventTags,
  getEventModeColorToken,
  getEventOperationMode,
  OPERATION_MODE_META,
} from '../utils/planTagEngine';
import {
  ROLE_TERMS,
  TASK_OWNER_KIND_SHORT_LABELS,
} from '../constants/terminology';
import {
  canManageEventTasks,
  canSendEventReminders,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import {
  createId,
  getEventProgress,
  getTaskOwnerLabel,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  addDaysIso,
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
  isValidIsoDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { DriveFilesPanel } from '../components/DriveFilesPanel';
import {
  AudienceGroupSelector,
  ChangePushComposer,
} from '../components/ChangePushComposer';
import { EventPrepPostFields } from '../components/EventPrepPostFields';
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import { MemberMultiSelectPicker } from '../components/MemberMultiSelectPicker';
import { TdsModal } from '../components/TdsModal';
import {
  EmptyStateCard,
  HandoffStatusBadge,
  MemberAvatar,
  RolePill,
  TdsSwitch,
} from '../components/UiPrimitives';

interface EventWorkspaceViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  selectedEventId: string | null;
  openCreateSignal?: number;
  onSelectEvent: (eventId: string) => void;
  onOpenEventSwitcher?: () => void;
  onOpenAnnualPlan?: () => void;
  onCreateEvent: (params: {
    title: string;
    description: string;
    location: string;
    startDate: string;
    endDate: string;
    prepLeadDays?: number;
    postSettleDays?: number;
    colorToken?: ColorToken;
    operationMode?: EventOperationMode;
    isRecruitingTf: boolean;
    advisoryTfCapacity?: number;
    planMeta?: EventPlanMeta;
    templateId?: string;
  }) => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
  onSaveMeetingNote: (note: MeetingNote) => void;
  onDeleteMeetingNote: (noteId: string) => void;
  onConvertMeetingActionToTask: (
    noteId: string,
    actionItem: MeetingActionItem
  ) => void;
  onCreateTask: (task: TaskItem) => void;
  onToggleTaskDone: (taskId: string) => void;
  onOpenTask: (taskId: string) => void;
  onSendManualReminder: (params: {
    eventId: string;
    recipientMemberIds: string[];
    title: string;
    body: string;
  }) => Promise<void>;
  driveQuota: DriveQuotaInfo | null;
  onUploadDriveFile: (params: {
    eventId: string;
    folderId?: string;
    parentDriveFolderId?: string;
    taskId?: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onCreateDriveSubfolder: (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
    folderName: string;
  }) => Promise<DriveFolderItem | null>;
  onSyncDriveFolderContents: (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
  }) => Promise<void>;
  onUpdateDriveFolderPermission: (params: {
    eventId: string;
    memberId: string;
    role: DriveFolderAccessRole;
  }) => Promise<void>;
  onBulkUpdateDriveFolderPermissions: (params: {
    eventId: string;
    updates: Array<{ memberId: string; role: DriveFolderAccessRole }>;
  }) => Promise<void>;
  onDownloadDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onPreviewDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onToggleDriveSharing: (fileItem: DriveFileItem, isPublic: boolean) => Promise<void>;
  onDeleteDriveFile: (fileItem: DriveFileItem) => Promise<void>;
  onToast: (message: string) => void;
}

export const EventWorkspaceView: React.FC<EventWorkspaceViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  selectedEventId,
  openCreateSignal = 0,
  onSelectEvent,
  onOpenEventSwitcher,
  onOpenAnnualPlan,
  onCreateEvent,
  onUpdateEvent,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onConvertMeetingActionToTask,
  onCreateTask,
  onToggleTaskDone,
  onOpenTask,
  onSendManualReminder,
  driveQuota,
  onUploadDriveFile,
  onCreateDriveSubfolder,
  onSyncDriveFolderContents,
  onUpdateDriveFolderPermission,
  onBulkUpdateDriveFolderPermissions,
  onDownloadDriveFile,
  onPreviewDriveFile,
  onToggleDriveSharing,
  onDeleteDriveFile,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const activeEvent = useMemo(
    () => termEvents.find((e) => e.id === selectedEventId) || termEvents[0] || null,
    [termEvents, selectedEventId]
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
  const templates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const [subTab, setSubTab] = useState<'tasks' | 'meetings' | 'files'>('tasks');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'tf' | 'standing' | 'handoff'>('all');
  const [selectedPhaseId, setSelectedPhaseId] = useState<string | null>(null);
  const [selectedExecRoleId, setSelectedExecRoleId] = useState<string | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);

  // 단계 내 빠른 인라인 스텝 입력 상태
  const [quickAddPhaseId, setQuickAddPhaseId] = useState<string | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState('');
  const [quickAddDue, setQuickAddDue] = useState('');

  // 새 행사 생성 모달 상태
  const [createEventOpen, setCreateEventOpen] = useState(false);

  useEffect(() => {
    if (openCreateSignal > 0) {
      setNewEvtTemplateId(templates[0]?.id || '');
      setCreateEventOpen(true);
    }
  }, [openCreateSignal, templates]);

  useEffect(() => {
    setSelectedPhaseId(null);
    setSelectedExecRoleId(null);
    setScopeFilter('all');
  }, [activeEvent?.id]);
  const [newEvtTitle, setNewEvtTitle] = useState('');
  const [newEvtDesc, setNewEvtDesc] = useState('');
  const [newEvtLocation, setNewEvtLocation] = useState('');
  const [newEvtStart, setNewEvtStart] = useState(addDaysIso(today, 45));
  const [newEvtEnd, setNewEvtEnd] = useState(addDaysIso(today, 45));
  const [newEvtPrepDays, setNewEvtPrepDays] = useState<number>(
    DEFAULT_EVENT_PREP_DAYS
  );
  const [newEvtPostDays, setNewEvtPostDays] = useState<number>(
    DEFAULT_EVENT_POST_DAYS
  );
  const [newEvtOperationMode, setNewEvtOperationMode] =
    useState<EventOperationMode>('TF_LED');
  const [newEvtLeadStandingIds, setNewEvtLeadStandingIds] = useState<string[]>([]);
  const [newEvtRecruit, setNewEvtRecruit] = useState(true);
  const [newEvtTemplateId, setNewEvtTemplateId] = useState<string>(templates[0]?.id || '');

  // 행사 정보/D-Day 수정 모달 상태
  const [editEventOpen, setEditEventOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editPrepDays, setEditPrepDays] = useState<number>(DEFAULT_EVENT_PREP_DAYS);
  const [editPostDays, setEditPostDays] = useState<number>(DEFAULT_EVENT_POST_DAYS);
  const [editOperationMode, setEditOperationMode] =
    useState<EventOperationMode>('TF_LED');
  const [editLeadStandingIds, setEditLeadStandingIds] = useState<string[]>([]);
  const [editRecruit, setEditRecruit] = useState(true);
  const [cascadeDates, setCascadeDates] = useState(true);
  const [editPushEnabled, setEditPushEnabled] = useState(false);
  const [editPushGroups, setEditPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'EXECUTIVES',
  ]);
  const [editPushMessage, setEditPushMessage] = useState('');

  // 새 업무 추가 모달 상태
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [newTaskPhaseId, setNewTaskPhaseId] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskOwnerKind, setNewTaskOwnerKind] = useState<TaskOwnerKind>('TF_ROLE');
  const [newTaskRoleId, setNewTaskRoleId] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskHandoff, setNewTaskHandoff] = useState(false);

  // TF 공지 · 푸시 발송 상태 (그룹 다중 선택 / 특정 인원 직접 선택)
  const [remTargetMode, setRemTargetMode] = useState<'GROUPS' | 'MEMBERS'>(
    'GROUPS'
  );
  const [remAudienceGroups, setRemAudienceGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'EXECUTIVES',
  ]);
  const [remSelectedMemberIds, setRemSelectedMemberIds] = useState<string[]>([]);
  const [remTitle, setRemTitle] = useState('');
  const [remBody, setRemBody] = useState('');

  const canManage = activeEvent
    ? canManageEventTasks(snapshot, activeTerm.id, activeEvent.id, currentMember.id)
    : caps.canManageAllEvents;
  const canRemind = activeEvent
    ? canSendEventReminders(snapshot, activeTerm.id, activeEvent.id, currentMember.id)
    : false;

  const eventAssignments = useMemo(() => {
    if (!activeEvent) return [];
    return snapshot.tfAssignments.filter((a) => a.eventId === activeEvent.id);
  }, [snapshot.tfAssignments, activeEvent]);

  const allEventTasks = useMemo(() => {
    if (!activeEvent) return [];
    return snapshot.tasks
      .filter((t) => t.eventId === activeEvent.id)
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));
  }, [snapshot.tasks, activeEvent]);

  // 임원(상시 직책)별 지원 현황 요약 스트립 계산
  const execSupportSummary = useMemo(() => {
    return standingRoles
      .map((role) => {
        const tasks = allEventTasks.filter(
          (t) => t.ownerKind === 'STANDING_ROLE' && t.targetStandingRoleId === role.id
        );
        if (tasks.length === 0) return null;
        const requested = tasks.filter(
          (t) => t.handoffStatus === 'REQUESTED' || t.handoffStatus === 'REVISION_NEEDED'
        ).length;
        const done = tasks.filter((t) => t.status === 'DONE').length;
        return {
          role,
          total: tasks.length,
          requested,
          done,
          allDone: done === tasks.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [standingRoles, allEventTasks]);

  const filteredTasks = useMemo(() => {
    return allEventTasks.filter((t) => {
      if (selectedPhaseId && t.phaseId !== selectedPhaseId) return false;
      if (selectedExecRoleId) {
        return (
          t.ownerKind === 'STANDING_ROLE' &&
          t.targetStandingRoleId === selectedExecRoleId
        );
      }
      if (scopeFilter === 'tf')
        return t.ownerKind === 'TF_ROLE' || t.ownerKind === 'INDIVIDUAL';
      if (scopeFilter === 'standing') return t.ownerKind === 'STANDING_ROLE';
      if (scopeFilter === 'handoff')
        return t.requiresHandoff && t.handoffStatus !== 'COMPLETED';
      return true;
    });
  }, [allEventTasks, selectedPhaseId, selectedExecRoleId, scopeFilter]);

  const openEditEventModal = () => {
    if (!activeEvent) return;
    const mode = getEventOperationMode(activeEvent);
    setEditTitle(activeEvent.title);
    setEditLocation(activeEvent.location);
    setEditStart(activeEvent.startDate);
    setEditEnd(activeEvent.endDate);
    setEditPrepDays(activeEvent.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS);
    setEditPostDays(activeEvent.postSettleDays ?? DEFAULT_EVENT_POST_DAYS);
    setEditOperationMode(mode);
    setEditLeadStandingIds(activeEvent.planMeta?.leadStandingRoleIds || []);
    setEditRecruit(mode === 'TF_LED' ? activeEvent.isRecruitingTf : false);
    setCascadeDates(true);
    setEditPushEnabled(false);
    const hasTfMembers = snapshot.tfAssignments.some(
      (a) => a.eventId === activeEvent.id
    );
    setEditPushGroups(hasTfMembers ? ['EVENT_TF', 'EXECUTIVES'] : ['EXECUTIVES']);
    setEditPushMessage('');
    setEditEventOpen(true);
  };

  const openCreateTaskModal = (phaseId?: string) => {
    if (!activeEvent) return;
    setNewTaskPhaseId(phaseId || selectedPhaseId || phases[0]?.id || '');
    setNewTaskTitle('');
    setNewTaskOwnerKind('TF_ROLE');
    setNewTaskRoleId(tfRoles[0]?.id || '');
    setNewTaskDue(addDaysIso(activeEvent.startDate, -14));
    setNewTaskHandoff(false);
    setCreateTaskOpen(true);
  };

  const handleCreateTaskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !newTaskTitle.trim()) return;
    const nowIso = new Date().toISOString();
    const due = newTaskDue || activeEvent.startDate;
    const task: TaskItem = {
      id: createId('task'),
      eventId: activeEvent.id,
      phaseId: newTaskPhaseId || phases[0]?.id || '',
      title: newTaskTitle.trim(),
      description: '',
      ownerKind: newTaskOwnerKind,
      targetStandingRoleId:
        newTaskOwnerKind === 'STANDING_ROLE'
          ? newTaskRoleId || standingRoles[0]?.id
          : undefined,
      targetTfRoleId:
        newTaskOwnerKind === 'TF_ROLE'
          ? newTaskRoleId || tfRoles[0]?.id
          : undefined,
      assigneeMemberId:
        newTaskOwnerKind === 'INDIVIDUAL' ? newTaskRoleId || currentMember.id : undefined,
      offsetDaysFromEvent: diffCalendarDays(activeEvent.startDate, due),
      dueDate: due,
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: newTaskOwnerKind === 'STANDING_ROLE' && newTaskHandoff,
      handoffStatus:
        newTaskOwnerKind === 'STANDING_ROLE' && newTaskHandoff ? 'DRAFT' : 'NONE',
      checklist: [],
      attachments: [],
      sortOrder: allEventTasks.length + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onCreateTask(task);
    setCreateTaskOpen(false);
  };

  const handleQuickAddSubmit = (e: React.FormEvent, phaseId: string) => {
    e.preventDefault();
    if (!activeEvent || !quickAddTitle.trim()) return;
    const nowIso = new Date().toISOString();
    const due = quickAddDue || addDaysIso(activeEvent.startDate, -7);
    const isExecOnly = getEventOperationMode(activeEvent) === 'EXEC_ONLY';
    const leadSrId =
      activeEvent.planMeta?.leadStandingRoleIds?.[0] || standingRoles[0]?.id;

    const task: TaskItem = {
      id: createId('task'),
      eventId: activeEvent.id,
      phaseId,
      title: quickAddTitle.trim(),
      description: '',
      ownerKind: isExecOnly ? 'STANDING_ROLE' : 'TF_ROLE',
      targetStandingRoleId: isExecOnly ? leadSrId : undefined,
      targetTfRoleId: isExecOnly ? undefined : tfRoles[0]?.id,
      offsetDaysFromEvent: diffCalendarDays(activeEvent.startDate, due),
      dueDate: due,
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [],
      attachments: [],
      sortOrder: allEventTasks.length + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onCreateTask(task);
    setQuickAddTitle('');
  };

  const resolvedReminderRecipients = useMemo(() => {
    if (!activeEvent) return [];
    if (remTargetMode === 'MEMBERS') {
      return Array.from(new Set(remSelectedMemberIds));
    }
    return resolvePushAudienceMembers(snapshot, activeTerm.id, remAudienceGroups, {
      eventId: activeEvent.id,
      excludeMemberId: currentMember.id,
    }).memberIds;
  }, [
    activeEvent,
    remTargetMode,
    remSelectedMemberIds,
    snapshot,
    activeTerm.id,
    remAudienceGroups,
    currentMember.id,
  ]);

  const handleSendManualReminderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !remTitle.trim() || !remBody.trim()) return;

    if (resolvedReminderRecipients.length === 0) {
      onToast(
        remTargetMode === 'MEMBERS'
          ? '알림을 받을 리더를 1명 이상 선택해 주세요.'
          : '선택한 수신 대상에 해당하는 멤버가 없습니다.'
      );
      return;
    }

    await onSendManualReminder({
      eventId: activeEvent.id,
      recipientMemberIds: resolvedReminderRecipients,
      title: `[${activeEvent.title}] ${remTitle.trim()}`,
      body: remBody.trim(),
    });
    setRemTitle('');
    setRemBody('');
    setRemSelectedMemberIds([]);
    setReminderModalOpen(false);
  };

  const eventFilesCount = activeEvent
    ? (snapshot.driveFiles || []).filter((f) => f.eventId === activeEvent.id).length
    : 0;

  const eventMeetingNotesCount = activeEvent
    ? (snapshot.meetingNotes || []).filter(
        (n) => n.termId === activeTerm.id && n.scope === 'EVENT_TF' && n.eventId === activeEvent.id
      ).length
    : 0;

  const canEditTfMeetings =
    canManage || eventAssignments.some((a) => a.memberId === currentMember.id);

  const activeEventColorToken = activeEvent
    ? getEventModeColorToken(activeEvent)
    : 'blue';
  const activeEventPalette =
    COLOR_PALETTE[activeEventColorToken] || COLOR_PALETTE.blue;

  const activeEventProgress = activeEvent
    ? getEventProgress(snapshot, activeEvent.id)
    : { done: 0, total: 0, percent: 0 };

  const activeEventMode: EventOperationMode = activeEvent
    ? getEventOperationMode(activeEvent)
    : 'TF_LED';

  const activeEventTags = useMemo(
    () =>
      activeEvent ? generateEventTags(snapshot, activeTerm.id, activeEvent) : [],
    [snapshot, activeTerm.id, activeEvent]
  );

  const activeFilterCount =
    (selectedPhaseId ? 1 : 0) +
    (selectedExecRoleId ? 1 : 0) +
    (scopeFilter !== 'all' ? 1 : 0);

  const selectedPhaseObj = selectedPhaseId
    ? phases.find((p) => p.id === selectedPhaseId)
    : null;
  const selectedExecRoleObj = selectedExecRoleId
    ? standingRoles.find((r) => r.id === selectedExecRoleId)
    : null;
  const scopeLabelMap: Record<'all' | 'tf' | 'standing' | 'handoff', string> = {
    all: '전체',
    tf: 'TF 내부',
    standing: '임원 협업',
    handoff: '핸드오프 대기',
  };

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 데스크톱 L1 탭 헤더(행사 작업실) + L2 행사 선택 바 */}
      <section className="hidden space-y-3 rounded-3xl border border-[#E5E8EB] bg-white p-4 shadow-xs md:block md:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="text-[20px] font-bold tracking-tight text-[#191F28] break-keep">
              행사 작업실
            </h2>
            <span className="text-[12.5px] font-semibold text-[#8B95A1] tabular-nums">
              {activeTerm.name} · {termEvents.length}개 행사
            </span>
          </div>

          {(caps.canManageAllEvents || caps.canManageTerm) && (
            <button
              type="button"
              onClick={() => {
                setNewEvtTemplateId(templates[0]?.id || '');
                setCreateEventOpen(true);
              }}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white shadow-xs transition hover:bg-[#1B64DA]"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>새 행사</span>
            </button>
          )}
        </div>

        {termEvents.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#F2F4F6] pt-3 pb-0.5 no-scrollbar">
            {termEvents.map((evt) => {
              const selected = activeEvent?.id === evt.id;
              const palette =
                COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
              return (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => {
                    onSelectEvent(evt.id);
                    setSelectedPhaseId(null);
                    setSelectedExecRoleId(null);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition ${
                    selected
                      ? 'border-[#191F28] bg-[#191F28] text-white shadow-xs'
                      : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#B0B8C1]'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: selected ? '#FFFFFF' : palette.bg }}
                  />
                  <span>{evt.title}</span>
                  <span
                    className={`text-[11px] tabular-nums ${
                      selected ? 'text-white/75' : 'text-[#8B95A1]'
                    }`}
                  >
                    {formatDDayLabel(evt.startDate, today)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {!activeEvent ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            title="아직 생성된 행사가 없습니다"
            description="새 행사를 만들면 업무 스텝과 자료실이 자동으로 준비됩니다."
            action={
              (caps.canManageAllEvents || caps.canManageTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setNewEvtTemplateId(templates[0]?.id || '');
                    setCreateEventOpen(true);
                  }}
                  className="rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-semibold text-white md:hidden"
                >
                  새 행사 만들기
                </button>
              )
            }
          />
        </div>
      ) : (
        <>
          {/* 모바일: L2 선택 행사 전환 바 + L3 밑줄 3탭 (업무 스텝 | 회의록 | 자료실) */}
          <section className="bg-white md:hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#F2F4F6] bg-[#FAFBFD] px-4 py-2.5">
              <button
                type="button"
                onClick={onOpenEventSwitcher}
                aria-label="조회 중인 행사 전환"
                className="flex min-w-0 flex-1 items-center gap-2 text-left transition active:opacity-75"
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: activeEventPalette.bg }}
                />
                <span className="truncate text-[15px] font-bold tracking-tight text-[#191F28]">
                  {activeEvent.title}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[#6B7684]" />
              </button>
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                style={{
                  backgroundColor: activeEventPalette.softBg,
                  color: activeEventPalette.text,
                }}
              >
                {formatDDayLabel(activeEvent.startDate, today)}
              </span>
            </div>

            <div
              role="tablist"
              aria-label="행사 작업실 메뉴"
              className="grid grid-cols-3 border-b border-[#E5E8EB]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'tasks'}
                onClick={() => setSubTab('tasks')}
                className={`flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 text-[13px] transition ${
                  subTab === 'tasks'
                    ? 'border-[#191F28] font-bold text-[#191F28]'
                    : 'border-transparent font-medium text-[#8B95A1]'
                }`}
              >
                <span>업무 스텝</span>
                <span className="text-[11.5px] font-semibold tabular-nums text-[#8B95A1]">
                  {allEventTasks.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'meetings'}
                onClick={() => setSubTab('meetings')}
                className={`flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 text-[13px] transition ${
                  subTab === 'meetings'
                    ? 'border-[#191F28] font-bold text-[#191F28]'
                    : 'border-transparent font-medium text-[#8B95A1]'
                }`}
              >
                <span>회의록</span>
                <span className="text-[11.5px] font-semibold tabular-nums text-[#8B95A1]">
                  {eventMeetingNotesCount}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'files'}
                onClick={() => setSubTab('files')}
                className={`flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 text-[13px] transition ${
                  subTab === 'files'
                    ? 'border-[#191F28] font-bold text-[#191F28]'
                    : 'border-transparent font-medium text-[#8B95A1]'
                }`}
              >
                <span>자료실</span>
                <span className="text-[11.5px] font-semibold tabular-nums text-[#8B95A1]">
                  {eventFilesCount}
                </span>
              </button>
            </div>

            {subTab === 'tasks' && (
              <>
                <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                  {canManage ? (
                    <button
                      type="button"
                      onClick={openEditEventModal}
                      className="flex min-w-0 items-center gap-1.5 text-left text-[12.5px] font-semibold text-[#4E5968]"
                    >
                      <span className="shrink-0 font-bold text-[#191F28] tabular-nums">
                        진척 {activeEventProgress.percent}%
                      </span>
                      <span className="text-[#D1D6DB]">·</span>
                      <span className="truncate text-[#6B7684]">
                        {activeEventMode === 'EXEC_ONLY'
                          ? '임원 주관'
                          : `TF ${eventAssignments.length}명`}
                      </span>
                      <Edit3 className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                    </button>
                  ) : (
                    <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-[#4E5968]">
                      <span className="shrink-0 font-bold text-[#191F28] tabular-nums">
                        진척 {activeEventProgress.percent}%
                      </span>
                      <span className="text-[#D1D6DB]">·</span>
                      <span className="truncate text-[#6B7684]">
                        {activeEventMode === 'EXEC_ONLY'
                          ? '임원 주관'
                          : `TF ${eventAssignments.length}명`}
                      </span>
                    </div>
                  )}

                  <div className="flex shrink-0 items-center gap-1.5">
                    {canRemind && (
                      <button
                        type="button"
                        onClick={() => setReminderModalOpen(true)}
                        aria-label="TF 공지 · 푸시 보내기"
                        className="flex h-[34px] w-[34px] items-center justify-center rounded-full border border-[#E5E8EB] bg-white text-[#4E5968]"
                      >
                        <Bell className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFilterSheetOpen(true)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-semibold transition ${
                        activeFilterCount > 0
                          ? 'border-[#191F28] bg-[#191F28] text-white'
                          : 'border-[#E5E8EB] bg-white text-[#333D4B]'
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                      <span>필터</span>
                      {activeFilterCount > 0 && (
                        <span className="tabular-nums">{activeFilterCount}</span>
                      )}
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openCreateTaskModal()}
                        aria-label="업무 추가"
                        className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-full bg-[#3182F6] px-3 py-1 text-[12px] font-semibold text-white"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>스텝</span>
                      </button>
                    )}
                  </div>
                </div>

                {activeFilterCount > 0 && (
                  <div className="flex items-center justify-between gap-2 border-t border-[#F2F4F6] bg-[#FAFBFD] px-4 py-2 text-[12px]">
                    <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
                      {selectedPhaseObj && (
                        <span className="shrink-0 rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
                          {selectedPhaseObj.name}
                        </span>
                      )}
                      {selectedExecRoleObj && (
                        <span className="shrink-0 rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
                          {selectedExecRoleObj.name}
                        </span>
                      )}
                      {scopeFilter !== 'all' && (
                        <span className="shrink-0 rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
                          {scopeLabelMap[scopeFilter]}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPhaseId(null);
                        setSelectedExecRoleId(null);
                        setScopeFilter('all');
                      }}
                      className="shrink-0 font-semibold text-[#6B7684] underline"
                    >
                      초기화
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* 데스크톱: 통합 행사 헤더 + 워크스페이스 탭 */}
          <section className="hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white shadow-xs md:block">
            <div className="px-5 pt-4 pb-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: activeEventPalette.bg }}
                    />
                    <h3 className="text-[18px] font-bold tracking-tight text-[#191F28] break-keep">
                      {activeEvent.title}
                    </h3>
                    <RolePill
                      label={formatDDayLabel(activeEvent.startDate, today)}
                      colorToken={activeEventColorToken}
                    />
                    <RolePill
                      label={OPERATION_MODE_META[activeEventMode].shortLabel}
                      colorToken={OPERATION_MODE_META[activeEventMode].colorToken}
                    />
                    {activeEventMode === 'TF_LED' && activeEvent.isRecruitingTf && (
                      <RolePill label="TF 모집중" colorToken="slate" />
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12px] text-[#6B7684]">
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
                      {formatKoreanShortDate(activeEvent.startDate)}
                      {activeEvent.endDate !== activeEvent.startDate
                        ? ` ~ ${formatKoreanShortDate(activeEvent.endDate)}`
                        : ''}
                    </span>
                    {activeEvent.location && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
                        <span className="truncate">{activeEvent.location}</span>
                      </span>
                    )}
                    {activeEventMode === 'TF_LED' && (
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="flex -space-x-1.5">
                          {eventAssignments.slice(0, 5).map((a) => {
                            const mem = snapshot.members.find((m) => m.id === a.memberId);
                            return mem ? (
                              <MemberAvatar
                                key={a.id}
                                name={mem.name}
                                colorToken={mem.avatarColor}
                                size="xs"
                              />
                            ) : null;
                          })}
                        </span>
                        <span className="font-semibold text-[#4E5968]">
                          TF {eventAssignments.length}명
                        </span>
                      </span>
                    )}
                  </div>

                  {/* TF · 임원 연동 자동 태그 스트립 */}
                  {activeEventTags.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {activeEventTags.map((tag) => {
                        const pal =
                          COLOR_PALETTE[tag.colorToken] || COLOR_PALETTE.slate;
                        return (
                          <span
                            key={tag.id}
                            className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
                            style={{
                              backgroundColor: pal.softBg,
                              color: pal.text,
                            }}
                          >
                            {tag.label}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 우측: 진척률 + 편집/업무추가 */}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <div className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-[#F2F4F6] bg-[#F9FAFB] px-3 py-1.5 text-[12px]">
                    <span className="font-medium text-[#6B7684]">진척</span>
                    <span className="font-bold text-[#191F28] tabular-nums">
                      {activeEventProgress.done}/{activeEventProgress.total} ·{' '}
                      {activeEventProgress.percent}%
                    </span>
                  </div>
                  {onOpenAnnualPlan && (
                    <button
                      type="button"
                      onClick={onOpenAnnualPlan}
                      className="inline-flex items-center whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB] hover:text-[#191F28]"
                    >
                      연간 계획
                    </button>
                  )}
                  {canRemind && (
                    <button
                      type="button"
                      onClick={() => setReminderModalOpen(true)}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                    >
                      <Bell className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                      <span>TF 공지 · 푸시</span>
                    </button>
                  )}
                  {canManage && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={openEditEventModal}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                      >
                        <Edit3 className="h-3.5 w-3.5 shrink-0" />
                        <span>일정 수정</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCreateTaskModal()}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#333D4B]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>스텝 추가</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 작업실 3개 핵심 탭 바 (업무 스텝 | TF 회의록 | 자료실) */}
            <div className="flex items-center gap-1 overflow-x-auto border-t border-[#F2F4F6] bg-[#F9FAFB]/70 px-5 py-2 no-scrollbar">
              <button
                type="button"
                onClick={() => setSubTab('tasks')}
                className={`shrink-0 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  subTab === 'tasks'
                    ? 'bg-white text-[#191F28] shadow-2xs ring-1 ring-[#E5E8EB]'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                업무 스텝 ({allEventTasks.length})
              </button>
              <button
                type="button"
                onClick={() => setSubTab('meetings')}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  subTab === 'meetings'
                    ? 'bg-white text-[#191F28] shadow-2xs ring-1 ring-[#E5E8EB]'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                <span>TF 회의록 ({eventMeetingNotesCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('files')}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  subTab === 'files'
                    ? 'bg-white text-[#191F28] shadow-2xs ring-1 ring-[#E5E8EB]'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                <Cloud className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                <span>자료실 ({eventFilesCount})</span>
              </button>
            </div>
          </section>

          {subTab === 'tasks' ? (
            <div className="space-y-2 md:space-y-4">
              {/* 데스크톱 전용: 단계 파이프라인 스테퍼 + 임원 지원 현황 & 계열 필터 */}
              <section className="hidden space-y-3 rounded-3xl border border-[#E5E8EB] bg-white p-4 shadow-xs md:block">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setSelectedPhaseId(null)}
                    className={`shrink-0 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition ${
                      selectedPhaseId === null
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#B0B8C1]'
                    }`}
                  >
                    전체 단계 {allEventTasks.length}
                  </button>

                  {phases.map((phase, idx) => {
                    const pTasks = allEventTasks.filter((t) => t.phaseId === phase.id);
                    const pDone = pTasks.filter((t) => t.status === 'DONE').length;
                    const isComplete = pTasks.length > 0 && pDone === pTasks.length;
                    const isSelected = selectedPhaseId === phase.id;
                    const pColor = COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;

                    return (
                      <React.Fragment key={phase.id}>
                        {idx > 0 && (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#D1D6DB]" />
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedPhaseId((prev) =>
                              prev === phase.id ? null : phase.id
                            )
                          }
                          className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition ${
                            isSelected
                              ? 'border-[#3182F6] bg-[#E8F3FF]/60 text-[#1B64DA]'
                              : isComplete
                              ? 'border-[#E5E8EB] bg-[#F9FAFB] text-[#007A52]'
                              : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#B0B8C1]'
                          }`}
                        >
                          <span
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                            style={{
                              backgroundColor: isComplete ? '#00A870' : pColor.bg,
                            }}
                          >
                            {isComplete ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                          </span>
                          <span>{phase.name}</span>
                          <span className="text-[11px] text-[#8B95A1] tabular-nums">
                            {pDone}/{pTasks.length}
                          </span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>

                {/* 임원(상시 직책) 지원 요약 + 계열 필터 */}
                <div className="flex flex-col gap-2.5 border-t border-[#F2F4F6] pt-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar sm:flex-wrap sm:overflow-visible sm:pb-0">
                    <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-[#8B95A1]">
                      임원 지원
                    </span>
                    {execSupportSummary.length === 0 ? (
                      <span className="whitespace-nowrap text-[11.5px] text-[#8B95A1]">
                        연결된 업무 없음
                      </span>
                    ) : (
                      execSupportSummary.map(({ role, requested, done, total, allDone }) => {
                        const active = selectedExecRoleId === role.id;
                        const dotColor = allDone
                          ? '#00A870'
                          : requested > 0
                          ? '#3182F6'
                          : '#B0B8C1';
                        return (
                          <button
                            key={role.id}
                            type="button"
                            onClick={() => {
                              setSelectedExecRoleId((prev) =>
                                prev === role.id ? null : role.id
                              );
                              setScopeFilter('all');
                            }}
                            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                              active
                                ? 'border-[#191F28] bg-[#191F28] text-white'
                                : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#B0B8C1]'
                            }`}
                          >
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: active ? '#FFFFFF' : dotColor }}
                            />
                            <span>{role.name}</span>
                            <span
                              className={`tabular-nums ${
                                active
                                  ? 'text-white/80'
                                  : requested > 0
                                  ? 'text-[#1B64DA]'
                                  : allDone
                                  ? 'text-[#007A52]'
                                  : 'text-[#8B95A1]'
                              }`}
                            >
                              {allDone
                                ? '완료'
                                : requested > 0
                                ? `요청 ${requested}`
                                : `${done}/${total}`}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar sm:pb-0">
                    {(
                      [
                        ['all', '전체'],
                        ['tf', 'TF 내부'],
                        ['standing', '임원 협업'],
                        ['handoff', '핸드오프 대기'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setScopeFilter(key);
                          setSelectedExecRoleId(null);
                        }}
                        className={`shrink-0 whitespace-nowrap rounded-xl px-2.5 py-1 text-[11.5px] font-semibold transition ${
                          scopeFilter === key && !selectedExecRoleId
                            ? 'bg-[#3182F6] text-white'
                            : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* 단계별 업무 리스트 */}
              <div className="space-y-2 md:space-y-3.5">
                {phases
                  .filter((p) => !selectedPhaseId || p.id === selectedPhaseId)
                  .map((phase) => {
                    const phaseTasks = filteredTasks.filter(
                      (t) => t.phaseId === phase.id
                    );
                    if (
                      (scopeFilter !== 'all' || selectedExecRoleId) &&
                      phaseTasks.length === 0
                    ) {
                      return null;
                    }
                    const phasePal =
                      COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;

                    return (
                      <section
                        key={phase.id}
                        className="overflow-hidden bg-white md:rounded-3xl md:border md:border-[#E5E8EB] md:shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-[#F2F4F6] px-4 py-3 sm:px-5">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: phasePal.bg }}
                            />
                            <h3 className="truncate text-[14px] font-bold text-[#191F28]">
                              {phase.name}
                            </h3>
                            <span className="shrink-0 text-[12px] font-medium text-[#8B95A1] tabular-nums">
                              {phaseTasks.length}건
                            </span>
                          </div>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => {
                                if (quickAddPhaseId === phase.id) {
                                  setQuickAddPhaseId(null);
                                } else {
                                  setQuickAddPhaseId(phase.id);
                                  setQuickAddTitle('');
                                  setQuickAddDue(addDaysIso(activeEvent.startDate, -7));
                                }
                              }}
                              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap px-1.5 py-1 text-[12px] font-semibold text-[#6B7684] transition hover:text-[#3182F6]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>스텝 추가</span>
                            </button>
                          )}
                        </div>

                        {phaseTasks.length === 0 ? (
                          <p className="px-4 py-5 text-center text-[12.5px] text-[#8B95A1] sm:px-5">
                            이 단계에 표시할 업무가 없습니다.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#F2F4F6]">
                            {phaseTasks.map((task) => {
                              const owner = getTaskOwnerLabel(snapshot, task);
                              const members = resolveTaskOwnerMembers(
                                snapshot,
                                activeTerm.id,
                                task
                              );
                              const ruleCount = snapshot.notificationRules.filter(
                                (r) => r.taskId === task.id && r.isEnabled
                              ).length;
                              const chkDone = task.checklist.filter((c) => c.done).length;
                              const isOverdue =
                                task.status !== 'DONE' &&
                                diffCalendarDays(today, task.dueDate) < 0;
                              const shortDate = formatKoreanShortDate(
                                task.dueDate
                              ).replace(/\s*\(.+\)/, '');

                              return (
                                <div
                                  key={task.id}
                                  className="flex items-center justify-between gap-2.5 px-4 py-3 transition hover:bg-[#F9FAFB]/80 sm:gap-4 sm:px-5 sm:py-3.5"
                                >
                                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => onToggleTaskDone(task.id)}
                                      aria-label={`${task.title} 완료 전환`}
                                      className="mt-0.5 shrink-0 text-[#B0B8C1] transition hover:text-[#3182F6]"
                                    >
                                      {task.status === 'DONE' ? (
                                        <CheckCircle2 className="h-[19px] w-[19px] text-[#00A870]" />
                                      ) : (
                                        <Circle className="h-[19px] w-[19px]" />
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onOpenTask(task.id)}
                                      className="min-w-0 flex-1 text-left"
                                    >
                                      <p
                                        className={`truncate text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                                          task.status === 'DONE'
                                            ? 'text-[#8B95A1] line-through'
                                            : 'text-[#191F28] hover:text-[#1B64DA]'
                                        }`}
                                      >
                                        {task.title}
                                      </p>

                                      {/* 모바일: 1줄 ·-구분 메타데이터 */}
                                      <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[12px] text-[#6B7684] sm:hidden">
                                        <span className="shrink-0 font-medium text-[#4E5968]">
                                          {owner.label}
                                        </span>
                                        {members.length > 0 && (
                                          <>
                                            <span className="shrink-0 text-[#D1D6DB]">
                                              ·
                                            </span>
                                            <span className="truncate">
                                              {members[0].name}
                                              {members.length > 1
                                                ? ` 외 ${members.length - 1}`
                                                : ''}
                                            </span>
                                          </>
                                        )}
                                        <span className="shrink-0 text-[#D1D6DB]">·</span>
                                        <span
                                          className={`shrink-0 font-semibold tabular-nums whitespace-nowrap ${
                                            isOverdue ? 'text-[#C81E2B]' : 'text-[#6B7684]'
                                          }`}
                                        >
                                          {shortDate} ({formatDDayLabel(task.dueDate, today)})
                                        </span>
                                      </div>

                                      {/* 데스크톱: 부가 메타데이터 */}
                                      {(members.length > 0 ||
                                        task.checklist.length > 0 ||
                                        task.attachments.length > 0 ||
                                        ruleCount > 0) && (
                                        <div className="mt-1 hidden flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-[#8B95A1] sm:flex">
                                          {members.length > 0 && (
                                            <span className="truncate">
                                              {members.map((m) => m.name).join(', ')}
                                            </span>
                                          )}
                                          {task.checklist.length > 0 && (
                                            <span className="inline-flex items-center gap-0.5 whitespace-nowrap tabular-nums">
                                              <CheckSquare className="h-3 w-3" />
                                              {chkDone}/{task.checklist.length}
                                            </span>
                                          )}
                                          {task.attachments.length > 0 && (
                                            <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[#3182F6] tabular-nums">
                                              <Paperclip className="h-3 w-3" />
                                              {task.attachments.length}
                                            </span>
                                          )}
                                          {ruleCount > 0 && (
                                            <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[#D97706] tabular-nums">
                                              <Bell className="h-3 w-3" />
                                              {ruleCount}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </button>
                                  </div>

                                  {/* 우측 메타: 모바일 최대 1개 상태 배지 / 데스크톱 역할+상태+마감일 */}
                                  <div className="flex shrink-0 items-center gap-2">
                                    <div className="hidden items-center gap-1.5 sm:flex">
                                      <RolePill
                                        label={owner.label}
                                        colorToken={owner.colorToken}
                                        prefixDot={task.ownerKind === 'STANDING_ROLE'}
                                      />
                                    </div>
                                    <HandoffStatusBadge status={task.handoffStatus} />
                                    <span
                                      className={`hidden min-w-[84px] shrink-0 whitespace-nowrap text-right text-[12px] font-semibold tabular-nums sm:inline ${
                                        isOverdue ? 'text-[#C81E2B]' : 'text-[#6B7684]'
                                      }`}
                                    >
                                      {shortDate} · {formatDDayLabel(task.dueDate, today)}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* 단계 내 빠른 인라인 스텝 입력 */}
                        {canManage && quickAddPhaseId === phase.id && (
                          <form
                            onSubmit={(e) => handleQuickAddSubmit(e, phase.id)}
                            className="border-t border-[#F2F4F6] bg-[#FAFBFD] px-4 py-3 sm:px-5"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                              <input
                                type="text"
                                required
                                autoFocus
                                value={quickAddTitle}
                                onChange={(e) => setQuickAddTitle(e.target.value)}
                                placeholder={`${phase.name} 단계 스텝 제목 입력...`}
                                className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13.5px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
                              />
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="date"
                                  aria-label="마감일"
                                  value={quickAddDue}
                                  onChange={(e) => setQuickAddDue(e.target.value)}
                                  className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[12.5px] font-semibold text-[#333D4B] sm:w-auto sm:flex-none"
                                />
                                <button
                                  type="submit"
                                  className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white"
                                >
                                  기록
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openCreateTaskModal(phase.id)}
                                  className="shrink-0 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[12px] font-semibold text-[#6B7684]"
                                >
                                  상세
                                </button>
                              </div>
                            </div>
                          </form>
                        )}
                      </section>
                    );
                  })}
              </div>
            </div>
          ) : subTab === 'meetings' ? (
            <MeetingNotesPanel
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              scope="EVENT_TF"
              event={activeEvent}
              canEdit={canEditTfMeetings}
              onSaveNote={onSaveMeetingNote}
              onDeleteNote={onDeleteMeetingNote}
              onConvertActionToTask={onConvertMeetingActionToTask}
              onOpenTask={onOpenTask}
              onUploadAudioToDrive={onUploadDriveFile}
              onToast={onToast}
            />
          ) : (
            <DriveFilesPanel
              snapshot={snapshot}
              activeTerm={activeTerm}
              event={activeEvent}
              currentMember={currentMember}
              quota={driveQuota}
              canDeleteAny={canManage}
              onUploadFile={onUploadDriveFile}
              onCreateSubfolder={onCreateDriveSubfolder}
              onSyncFolderContents={onSyncDriveFolderContents}
              onUpdateFolderPermission={onUpdateDriveFolderPermission}
              onBulkUpdateFolderPermissions={onBulkUpdateDriveFolderPermissions}
              onDownloadFile={onDownloadDriveFile}
              onPreviewFile={onPreviewDriveFile}
              onToggleSharing={onToggleDriveSharing}
              onDeleteFile={onDeleteDriveFile}
              onToast={onToast}
            />
          )}
        </>
      )}

      {/* 역할별 · 특정 인원 지정 수동 알림 발송 모달 */}
      <TdsModal
        open={reminderModalOpen}
        onClose={() => setReminderModalOpen(false)}
        title="TF 공지 · 푸시 보내기"
        subtitle={
          activeEvent
            ? `${activeEvent.title} · 진행상황 변동이나 공지사항을 원하는 대상에게 발송합니다.`
            : undefined
        }
      >
        <form
          onSubmit={handleSendManualReminderSubmit}
          className="space-y-3.5"
        >
          {/* 대상 선택 방식 전환 (그룹 다중 선택 / 특정 인원 직접 선택) */}
          <div
            role="tablist"
            aria-label="알림 수신 대상 선택 방식"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#F2F4F6] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={remTargetMode === 'GROUPS'}
              onClick={() => setRemTargetMode('GROUPS')}
              className={`rounded-lg py-1.5 text-[12px] font-bold transition ${
                remTargetMode === 'GROUPS'
                  ? 'bg-white text-[#191F28] shadow-2xs'
                  : 'text-[#6B7684]'
              }`}
            >
              대상 그룹 (중복 선택)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={remTargetMode === 'MEMBERS'}
              onClick={() => setRemTargetMode('MEMBERS')}
              className={`rounded-lg py-1.5 text-[12px] font-bold transition ${
                remTargetMode === 'MEMBERS'
                  ? 'bg-white text-[#191F28] shadow-2xs'
                  : 'text-[#6B7684]'
              }`}
            >
              특정 인원 직접 선택
            </button>
          </div>

          {remTargetMode === 'GROUPS' ? (
            <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
              <AudienceGroupSelector
                snapshot={snapshot}
                termId={activeTerm.id}
                eventId={activeEvent?.id}
                excludeMemberId={currentMember.id}
                selectedGroups={remAudienceGroups}
                onChangeGroups={setRemAudienceGroups}
              />
            </div>
          ) : (
            <MemberMultiSelectPicker
              snapshot={snapshot}
              activeTerm={activeTerm}
              eventId={activeEvent?.id}
              selectedMemberIds={remSelectedMemberIds}
              onChangeSelectedIds={setRemSelectedMemberIds}
            />
          )}

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              알림 제목
            </label>
            <input
              type="text"
              required
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
              placeholder="예: 내일 오후 6시까지 예산 산출표 취합 부탁드립니다"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              상세 내용
            </label>
            <textarea
              rows={3}
              required
              value={remBody}
              onChange={(e) => setRemBody(e.target.value)}
              placeholder="준비할 사항이나 링크, 마감 기한을 적어주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <button
            type="submit"
            disabled={resolvedReminderRecipients.length === 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:cursor-not-allowed disabled:bg-[#B0B8C1]"
          >
            <Send className="h-4 w-4" />
            <span>
              {resolvedReminderRecipients.length > 0
                ? `${resolvedReminderRecipients.length}명에게 알림 · 푸시 보내기`
                : '수신 대상을 선택해 주세요'}
            </span>
          </button>
        </form>
      </TdsModal>

      {/* 새 행사 만들기 모달 */}
      <TdsModal
        open={createEventOpen}
        onClose={() => setCreateEventOpen(false)}
        title="새 행사 만들기"
        subtitle="플레이북 템플릿을 고르면 D-Day 기준으로 TF·임원 일정과 알림이 자동 생성됩니다."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newEvtTitle.trim()) return;
            onCreateEvent({
              title: newEvtTitle.trim(),
              description: newEvtDesc.trim(),
              location: newEvtLocation.trim(),
              startDate: newEvtStart,
              endDate:
                compareIsoDates(newEvtEnd, newEvtStart) < 0 ? newEvtStart : newEvtEnd,
              prepLeadDays: newEvtPrepDays,
              postSettleDays: newEvtPostDays,
              colorToken: getEventModeColorToken(newEvtOperationMode),
              operationMode: newEvtOperationMode,
              isRecruitingTf:
                newEvtOperationMode === 'EXEC_ONLY' ? false : newEvtRecruit,
              planMeta:
                newEvtOperationMode === 'EXEC_ONLY'
                  ? {
                      category: 'LEADERSHIP',
                      purpose: newEvtDesc.trim(),
                      targetAudience: '청년부',
                      leadStandingRoleIds: newEvtLeadStandingIds,
                    }
                  : undefined,
              templateId:
                newEvtOperationMode === 'TF_LED'
                  ? newEvtTemplateId || undefined
                  : undefined,
            });
            setNewEvtTitle('');
            setNewEvtDesc('');
            setNewEvtLocation('');
            setNewEvtPrepDays(DEFAULT_EVENT_PREP_DAYS);
            setNewEvtPostDays(DEFAULT_EVENT_POST_DAYS);
            setNewEvtOperationMode('TF_LED');
            setNewEvtLeadStandingIds([]);
            setCreateEventOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              운영 방식
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['TF_LED', 'EXEC_ONLY'] as const).map((mode) => {
                const meta = OPERATION_MODE_META[mode];
                const active = newEvtOperationMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setNewEvtOperationMode(mode);
                      if (mode === 'EXEC_ONLY') setNewEvtRecruit(false);
                      else setNewEvtRecruit(true);
                    }}
                    className={`rounded-xl border px-3 py-2 text-left text-[12.5px] font-bold transition ${
                      active
                        ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                    }`}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              행사 이름
            </label>
            <input
              type="text"
              required
              value={newEvtTitle}
              onChange={(e) => setNewEvtTitle(e.target.value)}
              placeholder="예: 여름 수련회 / 추수감사 찬양집회"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                시작일 (D-Day)
              </label>
              <input
                type="date"
                required
                value={newEvtStart}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setNewEvtStart(nextStart);
                  if (
                    isValidIsoDate(nextStart) &&
                    (!isValidIsoDate(newEvtEnd) || compareIsoDates(newEvtEnd, nextStart) < 0)
                  ) {
                    setNewEvtEnd(nextStart);
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                종료일
              </label>
              <input
                type="date"
                required
                value={newEvtEnd}
                onChange={(e) => setNewEvtEnd(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
          </div>

          <EventPrepPostFields
            startDate={newEvtStart}
            endDate={newEvtEnd}
            prepLeadDays={newEvtPrepDays}
            postSettleDays={newEvtPostDays}
            onChangePrepDays={setNewEvtPrepDays}
            onChangePostDays={setNewEvtPostDays}
          />

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              장소 (선택)
            </label>
            <input
              type="text"
              value={newEvtLocation}
              onChange={(e) => setNewEvtLocation(e.target.value)}
              placeholder="예: 본당 3층 / 가평 수양관"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px]"
            />
          </div>

          {newEvtOperationMode === 'TF_LED' ? (
            <>
              <div>
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  적용할 플레이북 템플릿
                </label>
                <select
                  value={newEvtTemplateId}
                  onChange={(e) => setNewEvtTemplateId(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold"
                >
                  <option value="">빈 행사로 시작 (템플릿 미적용)</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} (업무 {tpl.tasks.length}건 자동 생성)
                    </option>
                  ))}
                </select>
              </div>
              <TdsSwitch
                checked={newEvtRecruit}
                onChange={setNewEvtRecruit}
                label="리더십 TF 자원 모집 열기"
                description="TF 자원 보드에서 리더들이 직접 참여를 신청할 수 있게 합니다."
              />
            </>
          ) : (
            <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
              <p className="text-[12px] font-bold text-[#191F28]">
                주관 {ROLE_TERMS.standingPosition} (미선택 시 전체 {ROLE_TERMS.standingGroup}으로 표시)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {standingRoles.map((role) => {
                  const sel = newEvtLeadStandingIds.includes(role.id);
                  return (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() =>
                        setNewEvtLeadStandingIds((prev) =>
                          prev.includes(role.id)
                            ? prev.filter((id) => id !== role.id)
                            : [...prev, role.id]
                        )
                      }
                      className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                        sel
                          ? 'bg-[#6D28D9] text-white'
                          : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                      }`}
                    >
                      {role.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 text-[12px]">
            <span className="font-medium text-[#6B7684]">
              운영 방식에 따라 행사 색깔 태그가 자동 지정됩니다
            </span>
            <RolePill
              label={OPERATION_MODE_META[newEvtOperationMode].shortLabel}
              colorToken={OPERATION_MODE_META[newEvtOperationMode].colorToken}
              prefixDot
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white hover:bg-[#1B64DA]"
          >
            행사 생성하기
          </button>
        </form>
      </TdsModal>

      {/* 행사 D-Day / 정보 수정 모달 */}
      <TdsModal
        open={editEventOpen}
        onClose={() => setEditEventOpen(false)}
        title="행사 일정 및 정보 수정"
      >
        {activeEvent && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const updatedEvent: EventItem = {
                ...activeEvent,
                title: editTitle.trim() || activeEvent.title,
                location: editLocation.trim(),
                startDate: editStart,
                endDate:
                  compareIsoDates(editEnd, editStart) < 0 ? editStart : editEnd,
                prepLeadDays: editPrepDays,
                postSettleDays: editPostDays,
                colorToken: getEventModeColorToken(editOperationMode),
                operationMode: editOperationMode,
                isRecruitingTf:
                  editOperationMode === 'EXEC_ONLY' ? false : editRecruit,
                planMeta:
                  editOperationMode === 'EXEC_ONLY'
                    ? {
                        category: activeEvent.planMeta?.category || 'LEADERSHIP',
                        purpose:
                          activeEvent.planMeta?.purpose || activeEvent.description,
                        targetAudience:
                          activeEvent.planMeta?.targetAudience || '청년부',
                        ...activeEvent.planMeta,
                        leadStandingRoleIds: editLeadStandingIds,
                      }
                    : activeEvent.planMeta,
              };

              let pushPayload: PlanUpdatePushPayload | undefined;
              if (editPushEnabled) {
                const resolved = resolvePushAudienceMembers(
                  snapshot,
                  activeTerm.id,
                  editPushGroups,
                  { eventId: activeEvent.id, excludeMemberId: currentMember.id }
                );
                if (resolved.memberIds.length === 0) {
                  onToast('변경 내용 푸시를 받을 대상을 1개 이상 선택해 주세요.');
                  return;
                }
                const autoSummary = summarizeEventChanges(
                  activeEvent,
                  updatedEvent
                );
                pushPayload = {
                  audienceGroups: editPushGroups,
                  recipientMemberIds: resolved.memberIds,
                  title: `[계획 변경] ${updatedEvent.title}`,
                  body: editPushMessage.trim() || autoSummary,
                };
              }

              onUpdateEvent(updatedEvent, cascadeDates, pushPayload);
              setEditEventOpen(false);
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                운영 방식
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['TF_LED', 'EXEC_ONLY'] as const).map((mode) => {
                  const meta = OPERATION_MODE_META[mode];
                  const active = editOperationMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setEditOperationMode(mode);
                        if (mode === 'EXEC_ONLY') setEditRecruit(false);
                      }}
                      className={`rounded-xl border px-3 py-2 text-left text-[12.5px] font-bold transition ${
                        active
                          ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                          : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                행사 이름
              </label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  시작일 (D-Day)
                </label>
                <input
                  type="date"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  종료일
                </label>
                <input
                  type="date"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
                />
              </div>
            </div>

            <EventPrepPostFields
              startDate={editStart}
              endDate={editEnd}
              prepLeadDays={editPrepDays}
              postSettleDays={editPostDays}
              onChangePrepDays={setEditPrepDays}
              onChangePostDays={setEditPostDays}
            />

            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                장소
              </label>
              <input
                type="text"
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px]"
              />
            </div>

            <TdsSwitch
              checked={cascadeDates}
              onChange={setCascadeDates}
              label="D-Day 변경 시 하위 업무 마감일 자동 이동"
              description="날짜 고정(핀)되지 않은 상대 일정(D-N) 업무들을 새 D-Day에 맞춰 일괄 재계산합니다."
            />
            {editOperationMode === 'TF_LED' ? (
              <TdsSwitch
                checked={editRecruit}
                onChange={setEditRecruit}
                label="TF 자원 모집 열기"
              />
            ) : (
              <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
                <p className="text-[12px] font-bold text-[#191F28]">
                  주관 {ROLE_TERMS.standingPosition} (미선택 시 전체 {ROLE_TERMS.standingGroup})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {standingRoles.map((role) => {
                    const sel = editLeadStandingIds.includes(role.id);
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() =>
                          setEditLeadStandingIds((prev) =>
                            prev.includes(role.id)
                              ? prev.filter((id) => id !== role.id)
                              : [...prev, role.id]
                          )
                        }
                        className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                          sel
                            ? 'bg-[#6D28D9] text-white'
                            : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                        }`}
                      >
                        {role.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <ChangePushComposer
              snapshot={snapshot}
              termId={activeTerm.id}
              eventId={activeEvent.id}
              currentMemberId={currentMember.id}
              enabled={editPushEnabled}
              onChangeEnabled={setEditPushEnabled}
              selectedGroups={editPushGroups}
              onChangeGroups={setEditPushGroups}
              message={editPushMessage}
              onChangeMessage={setEditPushMessage}
              autoSummary={summarizeEventChanges(activeEvent, {
                ...activeEvent,
                title: editTitle.trim() || activeEvent.title,
                location: editLocation.trim(),
                startDate: editStart,
                endDate:
                  compareIsoDates(editEnd, editStart) < 0 ? editStart : editEnd,
                prepLeadDays: editPrepDays,
                postSettleDays: editPostDays,
                operationMode: editOperationMode,
              })}
            />

            <button
              type="submit"
              className={`w-full rounded-2xl py-3 text-[14px] font-bold text-white transition ${
                editPushEnabled
                  ? 'bg-[#3182F6] hover:bg-[#1B64DA]'
                  : 'bg-[#191F28] hover:bg-[#333D4B]'
              }`}
            >
              {editPushEnabled ? '저장 후 변경 내용 푸시' : '변경 사항 저장'}
            </button>
          </form>
        )}
      </TdsModal>

      {/* 새 업무 추가 모달 */}
      <TdsModal
        open={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
        title="새 업무 추가"
        subtitle={activeEvent?.title}
      >
        <form onSubmit={handleCreateTaskSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              업무 제목
            </label>
            <input
              type="text"
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="예: 차량 대절 견적 비교 및 예약 요청"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                업무 단계
              </label>
              <select
                value={newTaskPhaseId}
                onChange={(e) => setNewTaskPhaseId(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              >
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                마감일
              </label>
              <input
                type="date"
                required
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                담당 주체 유형
              </label>
              <select
                value={newTaskOwnerKind}
                onChange={(e) => {
                  const next = e.target.value as TaskOwnerKind;
                  setNewTaskOwnerKind(next);
                  setNewTaskRoleId(
                    next === 'STANDING_ROLE'
                      ? standingRoles[0]?.id || ''
                      : next === 'TF_ROLE'
                      ? tfRoles[0]?.id || ''
                      : currentMember.id
                  );
                  if (next === 'STANDING_ROLE') setNewTaskHandoff(true);
                }}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              >
                <option value="TF_ROLE">{TASK_OWNER_KIND_SHORT_LABELS.TF_ROLE}</option>
                <option value="STANDING_ROLE">{TASK_OWNER_KIND_SHORT_LABELS.STANDING_ROLE}</option>
                <option value="INDIVIDUAL">{TASK_OWNER_KIND_SHORT_LABELS.INDIVIDUAL}</option>
              </select>
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                세부 역할 / 담당자
              </label>
              <select
                value={newTaskRoleId}
                onChange={(e) => setNewTaskRoleId(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              >
                {newTaskOwnerKind === 'STANDING_ROLE' &&
                  standingRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                {newTaskOwnerKind === 'TF_ROLE' &&
                  tfRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                {newTaskOwnerKind === 'INDIVIDUAL' &&
                  snapshot.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {newTaskOwnerKind === 'STANDING_ROLE' && (
            <TdsSwitch
              checked={newTaskHandoff}
              onChange={setNewTaskHandoff}
              label="임원 지원 요청으로 연결"
              description={`담당 ${ROLE_TERMS.standingInbox}에 자동으로 연동됩니다.`}
            />
          )}

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white"
          >
            업무 등록하기
          </button>
        </form>
      </TdsModal>

      {/* 모바일 전용 업무 필터 바텀시트 */}
      <TdsModal
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="업무 필터"
        subtitle={activeEvent?.title}
        footer={
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedPhaseId(null);
                setSelectedExecRoleId(null);
                setScopeFilter('all');
              }}
              className="rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-[13.5px] font-semibold text-[#4E5968]"
            >
              초기화
            </button>
            <button
              type="button"
              onClick={() => setFilterSheetOpen(false)}
              className="rounded-2xl bg-[#191F28] py-3 text-[14px] font-bold text-white"
            >
              업무 {filteredTasks.length}건 보기
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* 단계 필터 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">업무 단계</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedPhaseId(null)}
                className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                  selectedPhaseId === null
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
                }`}
              >
                전체 단계 ({allEventTasks.length})
              </button>
              {phases.map((phase) => {
                const pTasks = allEventTasks.filter((t) => t.phaseId === phase.id);
                const pDone = pTasks.filter((t) => t.status === 'DONE').length;
                const active = selectedPhaseId === phase.id;
                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() =>
                      setSelectedPhaseId((prev) => (prev === phase.id ? null : phase.id))
                    }
                    className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968]'
                    }`}
                  >
                    {phase.name} {pDone}/{pTasks.length}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 협업 범위 필터 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">협업 범위</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', '전체'],
                  ['tf', 'TF 내부'],
                  ['standing', '임원 협업'],
                  ['handoff', '핸드오프 대기'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setScopeFilter(key);
                    setSelectedExecRoleId(null);
                  }}
                  className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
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

          {/* 임원(상시 직책)별 필터 */}
          {execSupportSummary.length > 0 && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">
                임원 지원별 보기
              </p>
              <div className="flex flex-wrap gap-1.5">
                {execSupportSummary.map(({ role, requested, done, total, allDone }) => {
                  const active = selectedExecRoleId === role.id;
                  return (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => {
                        setSelectedExecRoleId((prev) =>
                          prev === role.id ? null : role.id
                        );
                        setScopeFilter('all');
                      }}
                      className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
                        active
                          ? 'bg-[#191F28] text-white'
                          : 'bg-[#F2F4F6] text-[#4E5968]'
                      }`}
                    >
                      {role.name}{' '}
                      <span className="opacity-75 tabular-nums">
                        {allDone
                          ? '완료'
                          : requested > 0
                          ? `요청 ${requested}`
                          : `${done}/${total}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </TdsModal>
    </div>
  );
};
