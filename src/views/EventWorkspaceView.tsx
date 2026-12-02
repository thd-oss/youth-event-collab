import React, { useEffect, useId, useMemo, useState } from 'react';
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
  getPrimaryTfContactStandingRole,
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
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import { MemberMultiSelectPicker } from '../components/MemberMultiSelectPicker';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import {
  EmptyStateCard,
  HandoffStatusBadge,
  MemberAvatar,
  ResponsiveTabStrip,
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
    customTfRoleSuggestions?: string[];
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
  onCreateMeetingDocOnDrive?: (
    note: MeetingNote,
    htmlContent: string,
    fileName: string
  ) => Promise<CreateMeetingDocumentResult | null>;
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
  onCreateMeetingDocOnDrive,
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
  const idPrefix = useId();
  const reminderFormId = `${idPrefix}-rem-form`;
  const createEventFormId = `${idPrefix}-create-evt-form`;
  const editEventFormId = `${idPrefix}-edit-evt-form`;
  const createTaskFormId = `${idPrefix}-create-task-form`;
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
  const primaryTfContactRole = useMemo(
    () => getPrimaryTfContactStandingRole(snapshot, activeTerm.id),
    [snapshot, activeTerm.id]
  );
  const primaryTfContactHolderNames = useMemo(() => {
    if (!primaryTfContactRole) return '';
    return snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === activeTerm.id &&
          msr.standingRoleId === primaryTfContactRole.id
      )
      .map((msr) => snapshot.members.find((m) => m.id === msr.memberId)?.name)
      .filter(Boolean)
      .join('·');
  }, [snapshot.memberStandingRoles, snapshot.members, activeTerm.id, primaryTfContactRole]);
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
  const [editSuggestedRolesText, setEditSuggestedRolesText] = useState('');
  const [cascadeDates, setCascadeDates] = useState(true);
  const [editPushEnabled, setEditPushEnabled] = useState(false);
  const [editPushGroups, setEditPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'PRESIDENT',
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

  // TF 공지 · 푸시 발송 상태
  const [remTargetMode, setRemTargetMode] = useState<'GROUPS' | 'MEMBERS'>(
    'GROUPS'
  );
  const [remAudienceGroups, setRemAudienceGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'PRESIDENT',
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

  // D-Day 변경 시 이동/고정 영향 건수 동적 집계
  const cascadeImpact = useMemo(() => {
    if (!activeEvent || !editStart || editStart === activeEvent.startDate) {
      return null;
    }
    let movable = 0;
    let pinned = 0;
    allEventTasks.forEach((t) => {
      if (t.isDatePinned || t.offsetDaysFromEvent === null) pinned += 1;
      else movable += 1;
    });
    return { movable, pinned };
  }, [activeEvent, editStart, allEventTasks]);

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
    setEditSuggestedRolesText((activeEvent.customTfRoleSuggestions || []).join(', '));
    setCascadeDates(true);
    setEditPushEnabled(false);
    const hasTfMembers = snapshot.tfAssignments.some(
      (a) => a.eventId === activeEvent.id
    );
    setEditPushGroups(hasTfMembers ? ['EVENT_TF', 'PRESIDENT'] : ['PRESIDENT']);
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
        (n) =>
          n.termId === activeTerm.id &&
          n.scope === 'EVENT_TF' &&
          n.eventId === activeEvent.id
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
    <div className="@container space-y-2 md:space-y-4">
      {/* 데스크톱 L1 탭 헤더(행사 작업실) + L2 행사 선택 바 */}
      <section className="hidden space-y-3 rounded-3xl border border-[#E5E8EB] bg-white p-4 shadow-xs md:block md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2">
            <h2 className="text-ko-wrap text-[20px] font-bold tracking-tight text-[#191F28]">
              행사 작업실
            </h2>
            <span className="whitespace-nowrap text-[12.5px] font-semibold text-[#8B95A1] tabular-nums">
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
          <div className="border-t border-[#F2F4F6] pt-3">
            <ResponsiveTabStrip
              variant="pill"
              ariaLabel="행사 선택"
              value={activeEvent?.id || ''}
              onChange={(eventId) => {
                onSelectEvent(eventId);
                setSelectedPhaseId(null);
                setSelectedExecRoleId(null);
              }}
              items={termEvents.map((evt) => {
                const selected = activeEvent?.id === evt.id;
                const palette =
                  COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                return {
                  id: evt.id,
                  label: `${evt.title} · ${formatDDayLabel(evt.startDate, today)}`,
                  icon: (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: selected ? '#FFFFFF' : palette.bg }}
                    />
                  ),
                };
              })}
            />
          </div>
        )}
      </section>

      {!activeEvent ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={<Calendar className="h-5 w-5" />}
            title="아직 등록된 행사가 없어요"
            action={
              (caps.canManageAllEvents || caps.canManageTerm) && (
                <button
                  type="button"
                  onClick={() => {
                    setNewEvtTemplateId(templates[0]?.id || '');
                    setCreateEventOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>새 행사 만들기</span>
                </button>
              )
            }
          />
        </div>
      ) : (
        <>
          {/* 모바일: L2 선택 행사 전환 바 + L3 밑줄 3탭 */}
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
                className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                style={{
                  backgroundColor: activeEventPalette.softBg,
                  color: activeEventPalette.text,
                }}
              >
                {formatDDayLabel(activeEvent.startDate, today)}
              </span>
            </div>

            <ResponsiveTabStrip
              variant="underline"
              equalWidth
              ariaLabel="행사 작업실 메뉴"
              value={subTab}
              onChange={setSubTab}
              items={[
                { id: 'tasks', label: '업무 스텝', shortLabel: '스텝', count: allEventTasks.length },
                { id: 'meetings', label: '회의록', count: eventMeetingNotesCount },
                { id: 'files', label: '자료실', count: eventFilesCount },
              ]}
            />

            {subTab === 'tasks' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  {canManage ? (
                    <button
                      type="button"
                      onClick={openEditEventModal}
                      className="flex min-w-0 items-center gap-1.5 text-left text-[12.5px] font-semibold text-[#4E5968]"
                    >
                      <span className="shrink-0 whitespace-nowrap font-bold text-[#191F28] tabular-nums">
                        진척 {activeEventProgress.percent}%
                      </span>
                      <span aria-hidden="true" className="text-[#D1D6DB]">
                        ·
                      </span>
                      <span className="whitespace-nowrap text-[#6B7684] tabular-nums">
                        {activeEventMode === 'EXEC_ONLY'
                          ? '임원 주관'
                          : `TF ${eventAssignments.length}명`}
                      </span>
                      <Edit3 className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                    </button>
                  ) : (
                    <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-[#4E5968]">
                      <span className="shrink-0 whitespace-nowrap font-bold text-[#191F28] tabular-nums">
                        진척 {activeEventProgress.percent}%
                      </span>
                      <span aria-hidden="true" className="text-[#D1D6DB]">
                        ·
                      </span>
                      <span className="whitespace-nowrap text-[#6B7684] tabular-nums">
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
                        className="ui-target-btn flex h-[34px] w-[34px] items-center justify-center rounded-full border border-[#E5E8EB] bg-white text-[#4E5968]"
                      >
                        <Bell className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFilterSheetOpen(true)}
                      className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[12px] font-semibold transition ${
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
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#3182F6] px-3 py-1 text-[12px] font-semibold text-white"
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
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
                          {selectedPhaseObj.name}
                        </span>
                      )}
                      {selectedExecRoleObj && (
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
                          {selectedExecRoleObj.name}
                        </span>
                      )}
                      {scopeFilter !== 'all' && (
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 font-semibold text-[#1B64DA]">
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
                      className="shrink-0 whitespace-nowrap font-semibold text-[#6B7684] underline"
                    >
                      초기화
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* 데스크톱: 통합 행사 헤더 (@container 기반 자동 줄바꿈) + 워크스페이스 탭 */}
          <section className="@container hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white shadow-xs md:block">
            <div className="px-5 pt-4 pb-3.5">
              <div className="flex flex-col gap-3 @min-[720px]:flex-row @min-[720px]:items-start @min-[720px]:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: activeEventPalette.bg }}
                    />
                    <h3 className="text-ko-wrap text-[18px] font-bold tracking-tight text-[#191F28]">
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
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums">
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
                      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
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
                        <span className="font-semibold text-[#4E5968] tabular-nums">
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
                            className="inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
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

                {/* 우측: 진척률 + 편집/업무추가 (충돌 없이 안전 래핑) */}
                <div className="flex flex-wrap items-center gap-1.5 @min-[720px]:shrink-0 @min-[720px]:justify-end">
                  <div className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#F2F4F6] bg-[#F9FAFB] px-3 py-1.5 text-[12px]">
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
                      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB] hover:text-[#191F28]"
                    >
                      연간 계획
                    </button>
                  )}
                  {canRemind && (
                    <button
                      type="button"
                      onClick={() => setReminderModalOpen(true)}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                    >
                      <Bell className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                      <span>공지 · 푸시</span>
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        type="button"
                        onClick={openEditEventModal}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                      >
                        <Edit3 className="h-3.5 w-3.5 shrink-0" />
                        <span>일정 수정</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openCreateTaskModal()}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#333D4B]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>스텝 추가</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* 작업실 3개 핵심 탭 바 */}
            <div className="border-t border-[#F2F4F6] bg-[#F9FAFB]/70 px-5 py-2">
              <ResponsiveTabStrip
                variant="pill"
                ariaLabel="작업실 섹션"
                value={subTab}
                onChange={setSubTab}
                items={[
                  { id: 'tasks', label: '업무 스텝', count: allEventTasks.length },
                  {
                    id: 'meetings',
                    label: 'TF 회의록',
                    count: eventMeetingNotesCount,
                    icon: <FileText className="h-3.5 w-3.5 text-[#7C3AED]" />,
                  },
                  {
                    id: 'files',
                    label: '자료실',
                    count: eventFilesCount,
                    icon: <Cloud className="h-3.5 w-3.5 text-[#3182F6]" />,
                  },
                ]}
              />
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
                    className={`shrink-0 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12px] font-semibold tabular-nums transition ${
                      selectedPhaseId === null
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#B0B8C1]'
                    }`}
                  >
                    전체 {allEventTasks.length}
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
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white tabular-nums"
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
                <div className="flex flex-col gap-2.5 border-t border-[#F2F4F6] pt-3 @min-[760px]:flex-row @min-[760px]:items-center @min-[760px]:justify-between">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-[#8B95A1]">
                      임원 지원
                    </span>
                    {execSupportSummary.length === 0 ? (
                      <span className="whitespace-nowrap text-[11.5px] text-[#8B95A1]">
                        없음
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

                  <div className="flex shrink-0 flex-wrap items-center gap-1">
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
                            <h3 className="text-ko-wrap truncate text-[14px] font-bold text-[#191F28]">
                              {phase.name}
                            </h3>
                            <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-[#8B95A1] tabular-nums">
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
                              <Plus className="h-3.5 w-3.5 shrink-0" />
                              <span>스텝 추가</span>
                            </button>
                          )}
                        </div>

                        {phaseTasks.length === 0 ? (
                          <div className="px-4 py-3.5 sm:px-5">
                            {canManage ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickAddPhaseId(phase.id);
                                  setQuickAddTitle('');
                                  setQuickAddDue(addDaysIso(activeEvent.startDate, -7));
                                }}
                                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D1D6DB] bg-[#FAFBFD] py-2.5 text-[12.5px] font-semibold text-[#6B7684] transition hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#1B64DA]"
                              >
                                <Plus className="h-3.5 w-3.5 shrink-0" />
                                <span>스텝 추가</span>
                              </button>
                            ) : (
                              <p className="py-1 text-center text-[12px] text-[#8B95A1]">
                                업무 없음
                              </p>
                            )}
                          </div>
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
                                  className="flex items-start justify-between gap-2.5 px-4 py-3 transition hover:bg-[#F9FAFB]/80 sm:items-center sm:gap-4 sm:px-5 sm:py-3.5"
                                >
                                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => onToggleTaskDone(task.id)}
                                      aria-label={`${task.title} 완료 전환`}
                                      className="ui-target-btn mt-0.5 shrink-0 text-[#B0B8C1] transition hover:text-[#3182F6]"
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
                                        className={`text-ko-wrap line-clamp-2 text-[14.5px] font-semibold leading-snug sm:text-[14px] ${
                                          task.status === 'DONE'
                                            ? 'text-[#8B95A1] line-through'
                                            : 'text-[#191F28] hover:text-[#1B64DA]'
                                        }`}
                                      >
                                        {task.title}
                                      </p>

                                      {/* 모바일: 안전 래핑 메타데이터 */}
                                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684] sm:hidden">
                                        <span className="shrink-0 whitespace-nowrap font-medium text-[#4E5968]">
                                          {owner.label}
                                        </span>
                                        {members.length > 0 && (
                                          <>
                                            <span aria-hidden="true" className="text-[#D1D6DB]">
                                              ·
                                            </span>
                                            <span className="whitespace-nowrap">
                                              {members[0].name}
                                              {members.length > 1
                                                ? ` 외 ${members.length - 1}`
                                                : ''}
                                            </span>
                                          </>
                                        )}
                                        <span aria-hidden="true" className="text-[#D1D6DB]">
                                          ·
                                        </span>
                                        <span
                                          className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${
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
                                            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap tabular-nums">
                                              <CheckSquare className="h-3 w-3 shrink-0" />
                                              {chkDone}/{task.checklist.length}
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
                                  </div>

                                  {/* 우측 메타: 모바일 compact 배지 / 데스크톱 역할+상태+마감일 */}
                                  <div className="flex shrink-0 items-center gap-2">
                                    <div className="hidden items-center gap-1.5 sm:flex">
                                      <RolePill
                                        label={owner.label}
                                        colorToken={owner.colorToken}
                                        prefixDot={task.ownerKind === 'STANDING_ROLE'}
                                      />
                                    </div>
                                    <span className="sm:hidden">
                                      <HandoffStatusBadge
                                        status={task.handoffStatus}
                                        compact
                                      />
                                    </span>
                                    <span className="hidden sm:inline-flex">
                                      <HandoffStatusBadge status={task.handoffStatus} />
                                    </span>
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
                                aria-label={`${phase.name} 단계 스텝 제목`}
                                required
                                autoFocus
                                value={quickAddTitle}
                                onChange={(e) => setQuickAddTitle(e.target.value)}
                                placeholder={`${phase.name} 스텝 제목`}
                                className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13.5px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
                              />
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="date"
                                  aria-label="마감일"
                                  value={quickAddDue}
                                  onChange={(e) => setQuickAddDue(e.target.value)}
                                  className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[12.5px] font-semibold tabular-nums text-[#333D4B] sm:w-auto sm:flex-none"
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
              onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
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
        title="공지 · 푸시 보내기"
        contextMeta={
          activeEvent ? (
            <>
              <span className="truncate font-semibold text-[#4E5968]">
                {activeEvent.title}
              </span>
              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                수신 {resolvedReminderRecipients.length}명
              </span>
            </>
          ) : undefined
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={reminderFormId}
                disabled={resolvedReminderRecipients.length === 0}
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:cursor-not-allowed disabled:bg-[#B0B8C1]"
              >
                <Send className="h-4 w-4 shrink-0" />
                <span className="tabular-nums">
                  {resolvedReminderRecipients.length > 0
                    ? `${resolvedReminderRecipients.length}명에게 발송`
                    : '수신 대상 선택'}
                </span>
              </button>
            }
          />
        }
      >
        <form
          id={reminderFormId}
          onSubmit={handleSendManualReminderSubmit}
          className="space-y-3.5"
        >
          <ResponsiveTabStrip
            variant="segment"
            equalWidth
            ariaLabel="알림 수신 대상 선택 방식"
            value={remTargetMode}
            onChange={setRemTargetMode}
            items={[
              { id: 'GROUPS', label: '대상 그룹', shortLabel: '그룹' },
              { id: 'MEMBERS', label: '특정 인원', shortLabel: '인원' },
            ]}
          />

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
            <label
              htmlFor={`${idPrefix}-rem-title`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              알림 제목
            </label>
            <input
              id={`${idPrefix}-rem-title`}
              type="text"
              required
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
              placeholder="예: 예산 산출표 취합 안내"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-rem-body`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              상세 내용
            </label>
            <textarea
              id={`${idPrefix}-rem-body`}
              rows={3}
              required
              value={remBody}
              onChange={(e) => setRemBody(e.target.value)}
              placeholder="전달할 내용 입력"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
        </form>
      </TdsModal>

      {/* 새 행사 만들기 모달 */}
      <TdsModal
        open={createEventOpen}
        onClose={() => setCreateEventOpen(false)}
        title="새 행사 만들기"
        contextMeta={
          <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
            {activeTerm.name}
          </span>
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={createEventFormId}
                className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                행사 생성
              </button>
            }
          />
        }
      >
        <form
          id={createEventFormId}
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
            <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              운영 방식
            </span>
            <div className="grid grid-cols-1 gap-2 @min-[300px]:grid-cols-2">
              {(['TF_LED', 'EXEC_ONLY'] as const).map((mode) => {
                const meta = OPERATION_MODE_META[mode];
                const pal = COLOR_PALETTE[meta.colorToken] || COLOR_PALETTE.blue;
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
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[12.5px] font-bold transition ${
                      active
                        ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: pal.dot }}
                    />
                    <span className="text-ko-wrap min-w-0">{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-new-evt-title`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              행사 이름
            </label>
            <input
              id={`${idPrefix}-new-evt-title`}
              type="text"
              required
              value={newEvtTitle}
              onChange={(e) => setNewEvtTitle(e.target.value)}
              placeholder="예: 여름 수련회"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-new-evt-start`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                시작일 (D-Day)
              </label>
              <input
                id={`${idPrefix}-new-evt-start`}
                type="date"
                required
                value={newEvtStart}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setNewEvtStart(nextStart);
                  if (
                    isValidIsoDate(nextStart) &&
                    (!isValidIsoDate(newEvtEnd) ||
                      compareIsoDates(newEvtEnd, nextStart) < 0)
                  ) {
                    setNewEvtEnd(nextStart);
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-new-evt-end`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                종료일
              </label>
              <input
                id={`${idPrefix}-new-evt-end`}
                type="date"
                required
                value={newEvtEnd}
                onChange={(e) => setNewEvtEnd(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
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
            <label
              htmlFor={`${idPrefix}-new-evt-loc`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              장소 (선택)
            </label>
            <input
              id={`${idPrefix}-new-evt-loc`}
              type="text"
              value={newEvtLocation}
              onChange={(e) => setNewEvtLocation(e.target.value)}
              placeholder="예: 본당 3층"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px]"
            />
          </div>

          {newEvtOperationMode === 'TF_LED' ? (
            <>
              <div>
                <label
                  htmlFor={`${idPrefix}-new-evt-tpl`}
                  className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                >
                  플레이북 템플릿
                </label>
                <select
                  id={`${idPrefix}-new-evt-tpl`}
                  value={newEvtTemplateId}
                  onChange={(e) => setNewEvtTemplateId(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold"
                >
                  <option value="">빈 행사로 시작</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} (업무 {tpl.tasks.length}건)
                    </option>
                  ))}
                </select>
              </div>
              <TdsSwitch
                id={`${idPrefix}-new-evt-recruit`}
                checked={newEvtRecruit}
                onChange={setNewEvtRecruit}
                label="TF 자원 모집 열기"
              />
            </>
          ) : (
            <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
              <span className="block text-[12px] font-bold text-[#191F28]">
                주관 {ROLE_TERMS.standingPosition}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setNewEvtLeadStandingIds([])}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                    newEvtLeadStandingIds.length === 0
                      ? 'bg-[#6D28D9] text-white'
                      : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                  }`}
                >
                  전체 {ROLE_TERMS.standingGroup}
                </button>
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
                      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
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
        </form>
      </TdsModal>

      {/* 행사 D-Day / 정보 수정 모달 */}
      <TdsModal
        open={editEventOpen}
        onClose={() => setEditEventOpen(false)}
        title="행사 일정 · 정보 수정"
        footer={
          activeEvent ? (
            <ModalActionBar
              primary={
                <button
                  type="submit"
                  form={editEventFormId}
                  className={`whitespace-nowrap rounded-2xl px-5 py-3 text-[14px] font-bold text-white transition ${
                    editPushEnabled
                      ? 'bg-[#3182F6] hover:bg-[#1B64DA]'
                      : 'bg-[#191F28] hover:bg-[#333D4B]'
                  }`}
                >
                  {editPushEnabled ? '저장 후 푸시 발송' : '변경 저장'}
                </button>
              }
            />
          ) : undefined
        }
      >
        {activeEvent && (
          <form
            id={editEventFormId}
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
                customTfRoleSuggestions:
                  editOperationMode === 'TF_LED'
                    ? (() => {
                        const list = Array.from(
                          new Set(
                            editSuggestedRolesText
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean)
                          )
                        );
                        return list.length > 0 ? list : undefined;
                      })()
                    : undefined,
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
              <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                운영 방식
              </span>
              <div className="grid grid-cols-1 gap-2 @min-[300px]:grid-cols-2">
                {(['TF_LED', 'EXEC_ONLY'] as const).map((mode) => {
                  const meta = OPERATION_MODE_META[mode];
                  const pal = COLOR_PALETTE[meta.colorToken] || COLOR_PALETTE.blue;
                  const active = editOperationMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setEditOperationMode(mode);
                        if (mode === 'EXEC_ONLY') setEditRecruit(false);
                      }}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[12.5px] font-bold transition ${
                        active
                          ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                          : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                      />
                      <span className="text-ko-wrap min-w-0">{meta.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-edit-evt-title`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                행사 이름
              </label>
              <input
                id={`${idPrefix}-edit-evt-title`}
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-edit-evt-start`}
                  className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                >
                  시작일 (D-Day)
                </label>
                <input
                  id={`${idPrefix}-edit-evt-start`}
                  type="date"
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-edit-evt-end`}
                  className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                >
                  종료일
                </label>
                <input
                  id={`${idPrefix}-edit-evt-end`}
                  type="date"
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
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
              <label
                htmlFor={`${idPrefix}-edit-evt-loc`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                장소
              </label>
              <input
                id={`${idPrefix}-edit-evt-loc`}
                type="text"
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px]"
              />
            </div>

            <TdsSwitch
              id={`${idPrefix}-edit-cascade`}
              checked={cascadeDates}
              onChange={setCascadeDates}
              label="하위 업무 마감일 함께 이동"
              meta={
                cascadeImpact ? (
                  <>
                    <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                      이동 {cascadeImpact.movable}건
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-semibold text-[#4E5968] tabular-nums">
                      고정 {cascadeImpact.pinned}건
                    </span>
                  </>
                ) : undefined
              }
            />

            {editOperationMode === 'TF_LED' ? (
              <div className="space-y-2.5">
                <TdsSwitch
                  id={`${idPrefix}-edit-recruit`}
                  checked={editRecruit}
                  onChange={setEditRecruit}
                  label="TF 자원 모집 열기"
                />
                <div className="min-w-0">
                  <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                    추천 모집 역할 칩 (쉼표 구분, 자유 추가·수정)
                  </label>
                  <input
                    type="text"
                    value={editSuggestedRolesText}
                    onChange={(e) => setEditSuggestedRolesText(e.target.value)}
                    placeholder="예: TF장, 프로그램, 차량·음향, 홍보·디자인"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[12.5px] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
                <span className="block text-[12px] font-bold text-[#191F28]">
                  주관 {ROLE_TERMS.standingPosition}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditLeadStandingIds([])}
                    className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                      editLeadStandingIds.length === 0
                        ? 'bg-[#6D28D9] text-white'
                        : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                    }`}
                  >
                    전체 {ROLE_TERMS.standingGroup}
                  </button>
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
                        className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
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
          </form>
        )}
      </TdsModal>

      {/* 새 업무 추가 모달 */}
      <TdsModal
        open={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
        title="새 업무 추가"
        contextMeta={
          activeEvent ? (
            <span className="truncate font-semibold text-[#4E5968]">
              {activeEvent.title}
            </span>
          ) : undefined
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={createTaskFormId}
                className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                업무 등록
              </button>
            }
          />
        }
      >
        <form
          id={createTaskFormId}
          onSubmit={handleCreateTaskSubmit}
          className="space-y-3.5"
        >
          <div>
            <label
              htmlFor={`${idPrefix}-nt-title`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              업무 제목
            </label>
            <input
              id={`${idPrefix}-nt-title`}
              type="text"
              required
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="예: 차량 대절 예약"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-phase`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                업무 단계
              </label>
              <select
                id={`${idPrefix}-nt-phase`}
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
              <label
                htmlFor={`${idPrefix}-nt-due`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                마감일
              </label>
              <input
                id={`${idPrefix}-nt-due`}
                type="date"
                required
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-kind`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                담당 주체
              </label>
              <select
                id={`${idPrefix}-nt-kind`}
                value={newTaskOwnerKind}
                onChange={(e) => {
                  const next = e.target.value as TaskOwnerKind;
                  setNewTaskOwnerKind(next);
                  setNewTaskRoleId(
                    next === 'STANDING_ROLE'
                      ? primaryTfContactRole?.id || standingRoles[0]?.id || ''
                      : next === 'TF_ROLE'
                      ? tfRoles[0]?.id || ''
                      : currentMember.id
                  );
                  if (next === 'STANDING_ROLE') setNewTaskHandoff(true);
                }}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              >
                <option value="TF_ROLE">{TASK_OWNER_KIND_SHORT_LABELS.TF_ROLE}</option>
                <option value="STANDING_ROLE">
                  {activeEventMode === 'TF_LED'
                    ? `${primaryTfContactRole?.name || '회장'} (임원 대표 창구)`
                    : TASK_OWNER_KIND_SHORT_LABELS.STANDING_ROLE}
                </option>
                <option value="INDIVIDUAL">
                  {TASK_OWNER_KIND_SHORT_LABELS.INDIVIDUAL}
                </option>
              </select>
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-role`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                {newTaskOwnerKind === 'STANDING_ROLE' && activeEventMode === 'TF_LED'
                  ? '단일 접수 창구'
                  : '세부 역할 · 담당자'}
              </label>
              {newTaskOwnerKind === 'STANDING_ROLE' && activeEventMode === 'TF_LED' ? (
                <div className="flex min-h-[38px] items-center justify-between gap-2 rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[12.5px] font-bold text-[#1B64DA]">
                  <span className="truncate">
                    {primaryTfContactRole?.name || '회장'}
                    {primaryTfContactHolderNames ? ` (${primaryTfContactHolderNames})` : ''}
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                    대표 창구
                  </span>
                </div>
              ) : (
                <select
                  id={`${idPrefix}-nt-role`}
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
              )}
            </div>
          </div>

          {newTaskOwnerKind === 'STANDING_ROLE' && (
            <div className="space-y-1.5">
              <TdsSwitch
                id={`${idPrefix}-nt-handoff`}
                checked={newTaskHandoff}
                onChange={setNewTaskHandoff}
                label={
                  activeEventMode === 'TF_LED'
                    ? `${primaryTfContactRole?.name || '회장'} 대표 창구로 지원 요청 연동`
                    : '임원 지원 요청 연동'
                }
                meta={
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#3182F6]" />
                    <span>회장 접수 → 임원 배분/완료</span>
                  </span>
                }
              />
              {activeEventMode === 'TF_LED' && (
                <p className="text-[11.5px] leading-relaxed text-[#6B7684]">
                  TF에서 임원단으로 보내는 지원 요청은 모두 {primaryTfContactRole?.name || '회장'} 대표 창구로 일원화되어 접수되며, 접수 후 필요한 실무 임원에게 내부 배분됩니다.
                </p>
              )}
            </div>
          )}
        </form>
      </TdsModal>

      {/* 모바일 전용 업무 필터 바텀시트 */}
      <TdsModal
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="업무 필터"
        contextMeta={
          activeEvent ? (
            <span className="truncate font-semibold text-[#4E5968]">
              {activeEvent.title}
            </span>
          ) : undefined
        }
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => {
                  setSelectedPhaseId(null);
                  setSelectedExecRoleId(null);
                  setScopeFilter('all');
                }}
                className="whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13px] font-semibold text-[#4E5968]"
              >
                초기화
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setFilterSheetOpen(false)}
                className="whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-2.5 text-[13.5px] font-bold text-white tabular-nums"
              >
                업무 {filteredTasks.length}건 보기
              </button>
            }
          />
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
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold tabular-nums transition ${
                  selectedPhaseId === null
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
                }`}
              >
                전체 ({allEventTasks.length})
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
                    className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold tabular-nums transition ${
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
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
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
                      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition ${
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
