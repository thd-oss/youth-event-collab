import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calendar, CheckCircle2, ChevronDown, Plus, Trash2 } from 'lucide-react';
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
  HandoffStatus,
  MeetingActionItem,
  MeetingNote,
  MeetingRoleChecklistItem,
  Member,
  PlanUpdatePushPayload,
  PushAudienceGroup,
  SendMeetingActionToWorkspaceParams,
  TaskItem,
  TfAssignmentMode,
} from '../types/domain';
import {
  resolvePushAudienceMembers,
  summarizeEventChanges,
} from '../utils/audienceResolver';
import {
  getEventModeColorToken,
  getEventOperationMode,
  OPERATION_MODE_META,
} from '../utils/planTagEngine';
import { ROLE_TERMS } from '../constants/terminology';
import {
  canEditMonthlyMeetings,
  canManageEventTasks,
  canSendEventReminders,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import {
  createId,
  getTaskOwnerLabel,
  getTasksProgress,
  pickDefaultWorkspaceEvent,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import {
  addDaysIso,
  compareIsoDates,
  diffCalendarDays,
  isValidIsoDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { DriveFilesPanel } from '../components/DriveFilesPanel';
import { ChangePushComposer } from '../components/ChangePushComposer';
import { EventDeleteConfirmModal } from '../components/EventDeleteConfirmModal';
import { EventPrepPostFields } from '../components/EventPrepPostFields';
import {
  ManualReminderModal,
  ManualReminderPayload,
} from '../components/ManualReminderModal';
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import {
  TaskAssigneeField,
  TaskAssigneeValue,
} from '../components/TaskAssigneeField';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import {
  WorkspaceCompactHeader,
  WorkspaceSubTab,
} from '../components/WorkspaceCompactHeader';
import {
  WorkspaceFilterBar,
  WorkspaceScopeFilter,
} from '../components/WorkspaceFilterBar';
import { WorkspaceTaskRow } from '../components/WorkspaceTaskRow';
import {
  CreateExecRequestParams,
  EventExecRequestsPanel,
} from '../components/EventExecRequestsPanel';
import { EventTfMembersPanel } from '../components/EventTfMembersPanel';
import { EmptyStateCard, TdsSwitch } from '../components/UiPrimitives';

interface EventWorkspaceViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  selectedEventId: string | null;
  openCreateSignal?: number;
  initialSubTab?: WorkspaceSubTab;
  subTabNonce?: number;
  focusedTaskSignal?: { taskId: string; nonce: number } | null;
  backLabel?: string;
  onBack?: () => void;
  onSelectEvent: (eventId: string) => void;
  onOpenEventSwitcher?: () => void;
  onOpenAnnualPlan?: () => void;
  onOpenTfApply?: () => void;
  onAssignTf?: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf?: (eventId: string, memberId: string) => void;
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
  onDeleteEvent?: (eventId: string) => void;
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
  onConvertRoleChecklistToTask?: (params: {
    note: MeetingNote;
    roleKey: string;
    roleLabel: string;
    item: MeetingRoleChecklistItem;
  }) => string | undefined;
  onSendMeetingActionToWorkspace?: (
    params: SendMeetingActionToWorkspaceParams
  ) => void;
  onCreateTask: (task: TaskItem) => void;
  onDeleteTask?: (taskId: string) => void;
  onCreateExecRequest?: (params: CreateExecRequestParams) => Promise<void> | void;
  onHandoffTransition?: (task: TaskItem, nextStatus: HandoffStatus) => void;
  onDelegateHandoff?: (task: TaskItem, delegatedStandingRoleId?: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleTaskChecklistItem: (taskId: string, itemId: string) => void;
  onAddTaskChecklistItem?: (taskId: string, text: string) => void;
  onDeleteTaskChecklistItem?: (taskId: string, itemId: string) => void;
  onOpenTask: (taskId: string, eventId?: string) => void;
  onFocusTask?: (taskId: string, eventId?: string) => void;
  onSendManualReminder: (params: ManualReminderPayload) => Promise<void>;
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
  initialSubTab,
  subTabNonce = 0,
  focusedTaskSignal = null,
  backLabel,
  onBack,
  onSelectEvent,
  onOpenEventSwitcher,
  onOpenAnnualPlan,
  onOpenTfApply,
  onAssignTf,
  onRemoveTf,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onConvertMeetingActionToTask,
  onConvertRoleChecklistToTask,
  onSendMeetingActionToWorkspace,
  onCreateTask,
  onDeleteTask,
  onCreateExecRequest,
  onHandoffTransition,
  onDelegateHandoff,
  onToggleTaskDone,
  onToggleTaskChecklistItem,
  onAddTaskChecklistItem,
  onDeleteTaskChecklistItem,
  onOpenTask,
  onFocusTask,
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
    () =>
      termEvents.find((e) => e.id === selectedEventId) ||
      pickDefaultWorkspaceEvent(termEvents, snapshot.tasks, today),
    [termEvents, selectedEventId, snapshot.tasks, today]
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

  const [subTab, setSubTab] = useState<WorkspaceSubTab>(initialSubTab || 'tasks');
  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, subTabNonce]);
  const [scopeFilter, setScopeFilter] = useState<WorkspaceScopeFilter>('all');
  const [mineOnly, setMineOnly] = useState(false);
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [selectedPhaseId, setSelectedPhaseId] = useState<string | null>(null);
  const [selectedExecRoleId, setSelectedExecRoleId] = useState<string | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderTargetTask, setReminderTargetTask] = useState<TaskItem | null>(
    null
  );
  const [addingChecklistTaskId, setAddingChecklistTaskId] = useState<
    string | null
  >(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  // 체크리스트가 있는 업무는 기본 펼침(접힌 업무 ID만 추적)
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<string[]>([]);
  // 단계별 수동 접힘/펼침 오버라이드 (완료 단계는 기본 자동 접힘)
  const [phaseOpenOverrides, setPhaseOpenOverrides] = useState<
    Record<string, boolean>
  >({});

  // 단계 내 빠른 인라인 업무 입력 상태 (빈 상태로 외부 클릭·탭 이동 시 자동 닫힘)
  const [quickAddPhaseId, setQuickAddPhaseId] = useState<string | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState('');
  const [quickAddDue, setQuickAddDue] = useState('');
  const quickAddFormRef = useRef<HTMLFormElement | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const quickAddTitleRef = useRef('');
  quickAddTitleRef.current = quickAddTitle;

  const closeQuickAdd = () => {
    setQuickAddPhaseId(null);
    setQuickAddTitle('');
  };

  // 다른 서브탭으로 전환 시 열려 있던 빠른 추가 창(업무·체크리스트)을 정리해 재진입 시 키보드 자동 호출을 차단
  useEffect(() => {
    if (subTab !== 'tasks') {
      if (quickAddPhaseId !== null) closeQuickAdd();
      if (addingChecklistTaskId !== null) setAddingChecklistTaskId(null);
    }
  }, [subTab, quickAddPhaseId, addingChecklistTaskId]);

  // 바깥 영역을 터치·클릭했을 때 입력 내용이 비어 있으면 즉시 닫기
  useEffect(() => {
    if (!quickAddPhaseId) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (quickAddTitleRef.current.trim().length > 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (quickAddFormRef.current?.contains(target)) return;
      if (target.closest('[data-quick-add-toggle="true"]')) return;
      closeQuickAdd();
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [quickAddPhaseId]);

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
    setMineOnly(false);
    setIncompleteOnly(false);
    setCollapsedTaskIds([]);
    setPhaseOpenOverrides({});
    setQuickAddPhaseId(null);
    setQuickAddTitle('');
    setAddingChecklistTaskId(null);
    setHighlightedTaskId(null);
  }, [activeEvent?.id]);

  // 회의록·운영 탭 등에서 특정 업무·요청 링크로 진입 시 해당 탭/단계/체크리스트 자동 펼침 및 스크롤 포커스
  useEffect(() => {
    if (!focusedTaskSignal || !activeEvent) return;
    const target = snapshot.tasks.find(
      (t) => t.id === focusedTaskSignal.taskId && t.eventId === activeEvent.id
    );
    if (!target) return;
    if (target.requiresHandoff) {
      setSubTab('requests');
      const scrollTimer = window.setTimeout(() => {
        const el = document.querySelector(
          `[data-exec-request-id="${target.id}"]`
        ) as HTMLElement | null;
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
      return () => window.clearTimeout(scrollTimer);
    }
    setSubTab('tasks');
    setSelectedPhaseId(null);
    setMineOnly(false);
    setIncompleteOnly(false);
    setSelectedExecRoleId(null);
    setScopeFilter('all');
    setPhaseOpenOverrides((prev) => ({ ...prev, [target.phaseId]: true }));
    setCollapsedTaskIds((prev) => prev.filter((id) => id !== target.id));
    setHighlightedTaskId(target.id);
    const scrollTimer = window.setTimeout(() => {
      const el = document.querySelector(
        `[data-task-row-id="${target.id}"]`
      ) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    const clearTimer = window.setTimeout(() => {
      setHighlightedTaskId((curr) => (curr === target.id ? null : curr));
    }, 2400);
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [focusedTaskSignal, activeEvent?.id]);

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
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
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
  const [editPushTargetMode, setEditPushTargetMode] = useState<
    'GROUPS' | 'MEMBERS'
  >('GROUPS');
  const [editPushGroups, setEditPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'PRESIDENT',
  ]);
  const [editPushMemberIds, setEditPushMemberIds] = useState<string[]>([]);
  const [editPushMessage, setEditPushMessage] = useState('');

  // 새 업무 추가 모달 상태
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [newTaskPhaseId, setNewTaskPhaseId] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState<TaskAssigneeValue>({
    ownerKind: 'INDIVIDUAL',
    assigneeMemberIds: [],
    requiresHandoff: false,
  });
  const [newTaskDue, setNewTaskDue] = useState('');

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

  const allEventRawTasks = useMemo(() => {
    if (!activeEvent) return [];
    return snapshot.tasks
      .filter((t) => t.eventId === activeEvent.id)
      .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate));
  }, [snapshot.tasks, activeEvent]);

  // 단독 [임원 요청] 항목과 순수 [업무] 항목을 완전히 분리
  const eventExecRequests = useMemo(
    () => allEventRawTasks.filter((t) => Boolean(t.requiresHandoff)),
    [allEventRawTasks]
  );

  const allEventTasks = useMemo(
    () => allEventRawTasks.filter((t) => !t.requiresHandoff),
    [allEventRawTasks]
  );

  // D-Day 변경 시 이동/고정 영향 건수 동적 집계
  const cascadeImpact = useMemo(() => {
    if (!activeEvent || !editStart || editStart === activeEvent.startDate) {
      return null;
    }
    let movable = 0;
    let pinned = 0;
    allEventRawTasks.forEach((t) => {
      if (t.isDatePinned || t.offsetDaysFromEvent === null) pinned += 1;
      else movable += 1;
    });
    return { movable, pinned };
  }, [activeEvent, editStart, allEventRawTasks]);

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

  const myTasksCount = useMemo(
    () =>
      allEventTasks.filter((t) =>
        resolveTaskOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
      ).length,
    [allEventTasks, snapshot, activeTerm.id, currentMember.id]
  );

  const incompleteTasksCount = useMemo(
    () => allEventTasks.filter((t) => t.status !== 'DONE').length,
    [allEventTasks]
  );

  const allPhasesComplete =
    allEventTasks.length > 0 && incompleteTasksCount === 0;

  const filteredTasks = useMemo(() => {
    return allEventTasks.filter((t) => {
      if (selectedPhaseId && t.phaseId !== selectedPhaseId) return false;
      if (incompleteOnly && t.status === 'DONE') return false;
      if (
        mineOnly &&
        !resolveTaskOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
      ) {
        return false;
      }
      if (selectedExecRoleId) {
        return (
          t.ownerKind === 'STANDING_ROLE' &&
          t.targetStandingRoleId === selectedExecRoleId
        );
      }
      if (scopeFilter === 'tf')
        return t.ownerKind === 'TF_ROLE' || t.ownerKind === 'INDIVIDUAL';
      if (scopeFilter === 'standing') return t.ownerKind === 'STANDING_ROLE';
      return true;
    });
  }, [
    allEventTasks,
    selectedPhaseId,
    incompleteOnly,
    mineOnly,
    snapshot,
    activeTerm.id,
    currentMember.id,
    selectedExecRoleId,
    scopeFilter,
  ]);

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
    setEditPushTargetMode('GROUPS');
    const hasTfMembers = snapshot.tfAssignments.some(
      (a) => a.eventId === activeEvent.id
    );
    setEditPushGroups(hasTfMembers ? ['EVENT_TF', 'PRESIDENT'] : ['PRESIDENT']);
    setEditPushMemberIds([]);
    setEditPushMessage('');
    setEditEventOpen(true);
  };

  const openCreateTaskModal = (phaseId?: string) => {
    if (!activeEvent) return;
    closeQuickAdd();
    setNewTaskPhaseId(phaseId || selectedPhaseId || phases[0]?.id || '');
    setNewTaskTitle('');
    setNewTaskAssignee({
      ownerKind: 'INDIVIDUAL',
      assigneeMemberIds: [],
      requiresHandoff: false,
    });
    setNewTaskDue(addDaysIso(activeEvent.startDate, -14));
    setCreateTaskOpen(true);
  };

  const handleCreateTaskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !newTaskTitle.trim()) return;
    const nowIso = new Date().toISOString();
    const due = newTaskDue || activeEvent.startDate;
    const uniqueAssignees = Array.from(new Set(newTaskAssignee.assigneeMemberIds));
    const task: TaskItem = {
      id: createId('task'),
      eventId: activeEvent.id,
      phaseId: newTaskPhaseId || phases[0]?.id || '',
      title: newTaskTitle.trim(),
      description: '',
      ownerKind: newTaskAssignee.ownerKind,
      targetStandingRoleId:
        newTaskAssignee.ownerKind === 'STANDING_ROLE'
          ? newTaskAssignee.targetStandingRoleId
          : undefined,
      targetTfRoleId:
        newTaskAssignee.ownerKind === 'TF_ROLE'
          ? newTaskAssignee.targetTfRoleId
          : undefined,
      assigneeMemberIds:
        uniqueAssignees.length > 0 ? uniqueAssignees : undefined,
      assigneeMemberId: uniqueAssignees[0] || undefined,
      offsetDaysFromEvent: diffCalendarDays(activeEvent.startDate, due),
      dueDate: due,
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [],
      attachments: [],
      sortOrder: allEventRawTasks.length + 1,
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
    canManage ||
    canEditMonthlyMeetings(snapshot, activeTerm.id, currentMember.id) ||
    eventAssignments.some((a) => a.memberId === currentMember.id);

  const activeEventColorToken = activeEvent
    ? getEventModeColorToken(activeEvent)
    : 'blue';

  const activeEventProgress = activeEvent
    ? getTasksProgress(allEventTasks)
    : {
        done: 0,
        total: 0,
        percent: 0,
        checklistDone: 0,
        checklistTotal: 0,
        checklistPercent: null,
      };

  const expandableChecklistTaskIds = useMemo(
    () =>
      filteredTasks
        .filter((t) => t.checklist.length > 0)
        .map((t) => t.id),
    [filteredTasks]
  );

  const reminderTargetOwnerIds = useMemo(() => {
    if (!reminderTargetTask) return [];
    return resolveTaskOwnerMembers(
      snapshot,
      activeTerm.id,
      reminderTargetTask
    ).map((m) => m.id);
  }, [reminderTargetTask, snapshot, activeTerm.id]);

  const hasAnyExpandedChecklist = expandableChecklistTaskIds.some(
    (id) => !collapsedTaskIds.includes(id)
  );

  const handleToggleTaskChecklistExpand = (taskId: string) => {
    setCollapsedTaskIds((prev) =>
      prev.includes(taskId)
        ? prev.filter((id) => id !== taskId)
        : [...prev, taskId]
    );
  };

  const handleToggleAllChecklists = () => {
    if (hasAnyExpandedChecklist) {
      setCollapsedTaskIds(expandableChecklistTaskIds);
    } else {
      setCollapsedTaskIds([]);
    }
  };

  const activeEventMode: EventOperationMode = activeEvent
    ? getEventOperationMode(activeEvent)
    : 'TF_LED';

  useEffect(() => {
    if (
      subTab === 'requests' &&
      activeEventMode === 'EXEC_ONLY' &&
      eventExecRequests.length === 0
    ) {
      setSubTab('tasks');
    }
  }, [subTab, activeEventMode, eventExecRequests.length]);

  const tfMembers = useMemo(
    () =>
      eventAssignments
        .map((a) => snapshot.members.find((m) => m.id === a.memberId))
        .filter((m): m is Member => Boolean(m)),
    [eventAssignments, snapshot.members]
  );

  // 임원 주관(EXEC_ONLY) 행사 담당 임원 목록 (헤더 네임칩 및 탭 카운트용)
  const execOwnerMembers = useMemo(() => {
    if (!activeEvent || activeEventMode !== 'EXEC_ONLY') return [];
    const leadRoleIds = activeEvent.planMeta?.leadStandingRoleIds || [];
    const targetRoleSet = new Set(
      leadRoleIds.length > 0 ? leadRoleIds : standingRoles.map((r) => r.id)
    );
    const seen = new Set<string>();
    const result: Member[] = [];
    snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === activeTerm.id && targetRoleSet.has(msr.standingRoleId)
      )
      .forEach((msr) => {
        if (seen.has(msr.memberId)) return;
        const m = snapshot.members.find((mem) => mem.id === msr.memberId);
        if (m) {
          seen.add(m.id);
          result.push(m);
        }
      });
    return result;
  }, [
    activeEvent,
    activeEventMode,
    standingRoles,
    snapshot.memberStandingRoles,
    snapshot.members,
    activeTerm.id,
  ]);

  const canCreateEvent = caps.canManageAllEvents || caps.canManageTerm;
  const canDeleteActiveEvent =
    Boolean(onDeleteEvent) && (caps.canManageAllEvents || caps.canManageTerm);

  const activeFilterCount =
    (mineOnly ? 1 : 0) +
    (incompleteOnly ? 1 : 0) +
    (selectedPhaseId ? 1 : 0) +
    (selectedExecRoleId ? 1 : 0) +
    (scopeFilter !== 'all' ? 1 : 0);

  const hasAnyActiveTaskFilter = activeFilterCount > 0;

  const resetAllTaskFilters = () => {
    setMineOnly(false);
    setIncompleteOnly(false);
    setSelectedPhaseId(null);
    setSelectedExecRoleId(null);
    setScopeFilter('all');
  };

  void onSelectEvent;
  void onOpenAnnualPlan;

  return (
    <div className="@container space-y-2.5 md:space-y-4">
      {!activeEvent ? (
        <div className="bg-white p-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6">
          <EmptyStateCard
            icon={<Calendar className="h-5 w-5" />}
            title="아직 등록된 행사가 없어요"
            action={
              canCreateEvent && (
                <button
                  type="button"
                  onClick={() => {
                    setNewEvtTemplateId(templates[0]?.id || '');
                    setCreateEventOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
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
          <WorkspaceCompactHeader
            activeEvent={activeEvent}
            activeEventColorToken={activeEventColorToken}
            activeEventMode={activeEventMode}
            activeEventProgress={activeEventProgress}
            tfMembers={tfMembers}
            execOwnerNames={execOwnerMembers.map((m) => m.name)}
            today={today}
            subTab={subTab}
            onChangeSubTab={setSubTab}
            allEventTasksCount={allEventTasks.length}
            eventExecRequestsCount={eventExecRequests.length}
            eventMeetingNotesCount={eventMeetingNotesCount}
            eventFilesCount={eventFilesCount}
            memberTabCount={
              activeEventMode === 'EXEC_ONLY'
                ? execOwnerMembers.length
                : tfMembers.length
            }
            canManage={canManage}
            canDeleteEvent={canDeleteActiveEvent}
            canRemind={canRemind}
            backLabel={backLabel}
            onBack={onBack}
            onOpenEventSwitcher={onOpenEventSwitcher}
            onOpenEditEvent={openEditEventModal}
            onOpenDeleteEvent={() => setDeleteConfirmOpen(true)}
            onOpenReminder={() => {
              setReminderTargetTask(null);
              setReminderModalOpen(true);
            }}
          />

          {subTab === 'tasks' ? (
            <div className="space-y-2.5 md:space-y-4">
              <WorkspaceFilterBar
                activeFilterCount={activeFilterCount}
                expandableChecklistCount={expandableChecklistTaskIds.length}
                hasAnyExpandedChecklist={hasAnyExpandedChecklist}
                onOpenFilterSheet={() => {
                  if (!quickAddTitle.trim()) closeQuickAdd();
                  setFilterSheetOpen(true);
                }}
                onResetFilters={resetAllTaskFilters}
                onToggleAllChecklists={handleToggleAllChecklists}
              />

              {filteredTasks.length === 0 && hasAnyActiveTaskFilter ? (
                <div className="bg-white p-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6">
                  <EmptyStateCard
                    compact
                    icon={<CheckCircle2 className="h-5 w-5 text-[#00A870]" />}
                    title={
                      mineOnly && incompleteOnly
                        ? '남은 내 업무가 없어요'
                        : mineOnly
                        ? '담당으로 배정된 업무가 없어요'
                        : incompleteOnly
                        ? '미완료 업무가 없어요'
                        : '조건에 맞는 업무가 없어요'
                    }
                    action={
                      <button
                        type="button"
                        onClick={resetAllTaskFilters}
                        className="min-h-[38px] whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B]"
                      >
                        전체 업무 보기
                      </button>
                    }
                  />
                </div>
              ) : (
                /* 단계별 업무 리스트 (완료 100% 단계 기본 자동 접힘 + 터치 시 펼침) */
                <div className="space-y-2.5 md:space-y-4">
                  {phases
                    .filter((p) => !selectedPhaseId || p.id === selectedPhaseId)
                    .map((phase) => {
                      const phaseTasks = filteredTasks.filter(
                        (t) => t.phaseId === phase.id
                      );
                      if (hasAnyActiveTaskFilter && phaseTasks.length === 0) {
                        return null;
                      }
                      const phasePal =
                        COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;
                      const phaseProgress = getTasksProgress(phaseTasks);
                      const isPhaseDone =
                        phaseTasks.length > 0 && phaseProgress.percent === 100;
                      const defaultOpen =
                        !isPhaseDone ||
                        allPhasesComplete ||
                        Boolean(selectedPhaseId) ||
                        incompleteOnly ||
                        quickAddPhaseId === phase.id;
                      const isPhaseOpen =
                        phaseOpenOverrides[phase.id] ?? defaultOpen;

                      return (
                        <section
                          key={phase.id}
                          className="overflow-hidden border-y border-[#E8ECEF] bg-white md:rounded-3xl md:border md:border-[#E5E8EB] md:shadow-[0_1px_2px_rgba(15,23,42,0.035)]"
                        >
                          <div className="flex items-center justify-between gap-2 bg-[#F7F9FC] px-4 py-2.5 sm:px-5">
                            <button
                              type="button"
                              aria-expanded={isPhaseOpen}
                              onClick={() =>
                                setPhaseOpenOverrides((prev) => ({
                                  ...prev,
                                  [phase.id]: !isPhaseOpen,
                                }))
                              }
                              className="group flex min-w-0 flex-1 items-center gap-2 text-left touch-manipulation"
                            >
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: isPhaseDone
                                    ? '#00A870'
                                    : phasePal.bg,
                                }}
                              />
                              <h3 className="text-ko-wrap truncate text-[14.5px] font-bold tracking-tight text-[#191F28] group-hover:text-[#1B64DA]">
                                {phase.name}
                              </h3>
                              <span className="type-meta shrink-0 whitespace-nowrap tabular-nums">
                                {phaseTasks.length}건
                              </span>
                              {phaseTasks.length > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[11.5px] font-bold ring-1 ring-[#E6EAF0] tabular-nums">
                                  <span
                                    className={
                                      isPhaseDone
                                        ? 'text-[#007A52]'
                                        : 'text-[#1B64DA]'
                                    }
                                  >
                                    {isPhaseDone
                                      ? '완료'
                                      : `${phaseProgress.percent}%`}
                                  </span>
                                  {!isPhaseDone && (
                                    <span
                                      aria-hidden="true"
                                      className="h-[3px] w-9 overflow-hidden rounded-full bg-[#E5E9F0]"
                                    >
                                      <span
                                        className="block h-full w-full origin-left rounded-full bg-[#3182F6] transition-transform duration-200"
                                        style={{
                                          transform: `scaleX(${
                                            phaseProgress.percent / 100
                                          })`,
                                        }}
                                      />
                                    </span>
                                  )}
                                </span>
                              )}
                              <ChevronDown
                                aria-hidden="true"
                                className={`ml-auto h-4 w-4 shrink-0 text-[#8B95A1] transition-transform duration-150 ${
                                  isPhaseOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>

                            {canManage && (
                              <button
                                type="button"
                                data-quick-add-toggle="true"
                                aria-label={`${phase.name} 단계 업무 빠른 추가`}
                                title={`${phase.name} 업무 빠른 추가`}
                                onClick={() => {
                                  if (quickAddPhaseId === phase.id) {
                                    closeQuickAdd();
                                  } else {
                                    setPhaseOpenOverrides((prev) => ({
                                      ...prev,
                                      [phase.id]: true,
                                    }));
                                    setQuickAddPhaseId(phase.id);
                                    setQuickAddTitle('');
                                    setQuickAddDue(
                                      addDaysIso(activeEvent.startDate, -7)
                                    );
                                    requestAnimationFrame(() => {
                                      quickAddInputRef.current?.focus();
                                    });
                                  }
                                }}
                                className={`ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 ${
                                  quickAddPhaseId === phase.id
                                    ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                    : 'text-[#6B7684] hover:bg-white hover:text-[#1B64DA]'
                                }`}
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            )}
                          </div>

                          {isPhaseOpen && (
                            <div className="border-t border-[#EAEFF4]">
                              {phaseTasks.length === 0 ? (
                                quickAddPhaseId !== phase.id && (
                                  <p className="px-4 py-3 text-[12px] font-medium text-[#8B95A1] sm:px-5">
                                    등록된 업무가 없어요
                                  </p>
                                )
                              ) : (
                                <div className="divide-y divide-[#F2F4F6]">
                                  {phaseTasks.map((task) => {
                                    const owner = getTaskOwnerLabel(snapshot, task);
                                    const members = resolveTaskOwnerMembers(
                                      snapshot,
                                      activeTerm.id,
                                      task
                                    );
                                    const ruleCount =
                                      snapshot.notificationRules.filter(
                                        (r) => r.taskId === task.id && r.isEnabled
                                      ).length;

                                    return (
                                      <WorkspaceTaskRow
                                        key={task.id}
                                        task={task}
                                        ownerLabel={owner.label}
                                        ownerColorToken={owner.colorToken}
                                        members={members}
                                        ruleCount={ruleCount}
                                        today={today}
                                        isExpanded={
                                          !collapsedTaskIds.includes(task.id)
                                        }
                                        isAddingChecklist={
                                          addingChecklistTaskId === task.id
                                        }
                                        isHighlighted={
                                          highlightedTaskId === task.id
                                        }
                                        canEdit={canManage}
                                        canRemind={canRemind}
                                        canDelete={canManage}
                                        onToggleExpand={
                                          handleToggleTaskChecklistExpand
                                        }
                                        onToggleTaskDone={onToggleTaskDone}
                                        onToggleChecklistItem={
                                          onToggleTaskChecklistItem
                                        }
                                        onStartAddChecklist={(tId) => {
                                          if (!quickAddTitle.trim()) {
                                            closeQuickAdd();
                                          }
                                          setCollapsedTaskIds((prev) =>
                                            prev.filter((id) => id !== tId)
                                          );
                                          setAddingChecklistTaskId(tId);
                                        }}
                                        onCloseAddChecklist={() =>
                                          setAddingChecklistTaskId(null)
                                        }
                                        onAddChecklistItem={
                                          onAddTaskChecklistItem
                                        }
                                        onDeleteChecklistItem={
                                          onDeleteTaskChecklistItem
                                        }
                                        onOpenTaskReminder={(targetTask) => {
                                          setReminderTargetTask(targetTask);
                                          setReminderModalOpen(true);
                                        }}
                                        onOpenTaskSettings={(tId) =>
                                          onOpenTask(tId, activeEvent.id)
                                        }
                                        onDeleteTask={onDeleteTask}
                                      />
                                    );
                                  })}
                                </div>
                              )}

                              {/* 단계 내 빠른 인라인 업무 입력 (리스트와 조화되는 화이트+블루 톤, 빈 상태 포커스 이탈 시 자동 닫힘) */}
                              {canManage && quickAddPhaseId === phase.id && (
                                <form
                                  ref={quickAddFormRef}
                                  onSubmit={(e) =>
                                    handleQuickAddSubmit(e, phase.id)
                                  }
                                  onBlur={(e) => {
                                    const nextFocused =
                                      e.relatedTarget as HTMLElement | null;
                                    if (
                                      nextFocused &&
                                      (e.currentTarget.contains(nextFocused) ||
                                        nextFocused.closest(
                                          '[data-quick-add-toggle="true"]'
                                        ))
                                    ) {
                                      return;
                                    }
                                    if (!quickAddTitleRef.current.trim()) {
                                      closeQuickAdd();
                                    }
                                  }}
                                  className="border-t border-[#E6EFFC] bg-[#F5F9FF]/75 px-4 py-3 sm:px-5"
                                >
                                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                    <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#CFE2FF] bg-white px-3 py-1.5 shadow-2xs transition-colors focus-within:border-[#3182F6] focus-within:ring-2 focus-within:ring-[#3182F6]/15">
                                      <span
                                        aria-hidden="true"
                                        className="h-2 w-2 shrink-0 rounded-full"
                                        style={{ backgroundColor: phasePal.bg }}
                                      />
                                      <input
                                        ref={quickAddInputRef}
                                        type="text"
                                        aria-label={`${phase.name} 단계 업무 제목`}
                                        required
                                        value={quickAddTitle}
                                        onChange={(e) =>
                                          setQuickAddTitle(e.target.value)
                                        }
                                        onKeyDown={(e) => {
                                          if (e.key === 'Escape') {
                                            e.preventDefault();
                                            closeQuickAdd();
                                          }
                                        }}
                                        placeholder={`${phase.name} 업무 제목 입력`}
                                        className="min-w-0 flex-1 bg-transparent py-0.5 text-[16px] font-semibold text-[#191F28] placeholder:font-medium placeholder:text-[#8B95A1] outline-none sm:text-[13.5px]"
                                      />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="date"
                                        aria-label="마감일"
                                        value={quickAddDue}
                                        onChange={(e) =>
                                          setQuickAddDue(e.target.value)
                                        }
                                        className="min-w-0 flex-1 rounded-xl border border-[#CFE2FF] bg-white px-2.5 py-2 text-[14px] font-semibold tabular-nums text-[#191F28] outline-none focus:border-[#3182F6] sm:w-auto sm:flex-none sm:text-[12.5px]"
                                      />
                                      <button
                                        type="submit"
                                        className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA] active:scale-[0.97]"
                                      >
                                        추가
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openCreateTaskModal(phase.id)
                                        }
                                        className="shrink-0 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-2.5 py-2 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
                                      >
                                        상세
                                      </button>
                                    </div>
                                  </div>
                                </form>
                              )}
                            </div>
                          )}
                        </section>
                      );
                    })}
                </div>
              )}
            </div>
          ) : subTab === 'requests' ? (
            <EventExecRequestsPanel
              snapshot={snapshot}
              activeTerm={activeTerm}
              event={activeEvent}
              currentMember={currentMember}
              requests={eventExecRequests}
              canCreate={canManage}
              onCreateRequest={
                onCreateExecRequest ||
                (() => {
                  onToast('임원 요청 기능을 사용할 수 없습니다.');
                })
              }
              onHandoffTransition={
                onHandoffTransition ||
                (() => {
                  onToast('임원 요청 상태를 변경할 수 없습니다.');
                })
              }
              onDelegateHandoff={onDelegateHandoff}
              onDeleteRequest={onDeleteTask}
            />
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
              onSendActionToWorkspace={onSendMeetingActionToWorkspace}
              onConvertActionToTask={onConvertMeetingActionToTask}
              onConvertRoleChecklistToTask={onConvertRoleChecklistToTask}
              onOpenTask={(tId, evtId) =>
                onFocusTask ? onFocusTask(tId, evtId) : onOpenTask(tId, evtId)
              }
              onUploadAudioToDrive={onUploadDriveFile}
              onToast={onToast}
            />
          ) : subTab === 'members' ? (
            <EventTfMembersPanel
              snapshot={snapshot}
              activeTerm={activeTerm}
              event={activeEvent}
              currentMember={currentMember}
              canManageTf={canManage}
              canRemind={canRemind}
              onAssignTf={onAssignTf}
              onRemoveTf={onRemoveTf}
              onOpenReminder={() => {
                setReminderTargetTask(null);
                setReminderModalOpen(true);
              }}
              onOpenTfApply={onOpenTfApply}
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

      {/* 공용 회원 지정 · 대상 그룹 알림 발송 모달 (행사 전체 + 개별 업무 공용) */}
      <ManualReminderModal
        open={reminderModalOpen}
        onClose={() => {
          setReminderModalOpen(false);
          setReminderTargetTask(null);
        }}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        eventId={activeEvent?.id}
        taskId={reminderTargetTask?.id}
        contextLabel={
          reminderTargetTask && activeEvent
            ? `${activeEvent.title} · ${reminderTargetTask.title}`
            : activeEvent?.title
        }
        titlePrefix={activeEvent ? `[${activeEvent.title}]` : undefined}
        initialTargetMode="MEMBERS"
        initialMemberIds={
          reminderTargetTask ? reminderTargetOwnerIds : undefined
        }
        initialTitle={reminderTargetTask?.title}
        initialBody={
          reminderTargetTask
            ? `"${reminderTargetTask.title}" 마감일(${reminderTargetTask.dueDate})을 확인해 주세요.`
            : undefined
        }
        extraPreset={
          reminderTargetTask && reminderTargetOwnerIds.length > 0
            ? { label: '이 업무 담당자', memberIds: reminderTargetOwnerIds }
            : undefined
        }
        onSend={onSendManualReminder}
        onToast={onToast}
      />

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
              secondary={
                canCreateEvent && onDeleteEvent ? (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirmOpen(true)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-[#FFD6D9] bg-[#FFF5F6] px-4 py-2.5 text-[13.5px] font-semibold text-[#C81E2B] transition hover:bg-[#FFEBEE]"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span>행사 삭제</span>
                  </button>
                ) : undefined
              }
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
                const recipientMemberIds =
                  editPushTargetMode === 'MEMBERS'
                    ? Array.from(new Set(editPushMemberIds))
                    : resolvePushAudienceMembers(
                        snapshot,
                        activeTerm.id,
                        editPushGroups,
                        { eventId: activeEvent.id, excludeMemberId: currentMember.id }
                      ).memberIds;
                if (recipientMemberIds.length === 0) {
                  onToast(
                    editPushTargetMode === 'MEMBERS'
                      ? '변경 내용 푸시를 받을 회원을 1명 이상 선택해 주세요.'
                      : '변경 내용 푸시를 받을 대상을 1개 이상 선택해 주세요.'
                  );
                  return;
                }
                const autoSummary = summarizeEventChanges(
                  activeEvent,
                  updatedEvent
                );
                pushPayload = {
                  audienceGroups:
                    editPushTargetMode === 'MEMBERS' ? [] : editPushGroups,
                  recipientMemberIds,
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
              activeTerm={activeTerm}
              eventId={activeEvent.id}
              currentMemberId={currentMember.id}
              enabled={editPushEnabled}
              onChangeEnabled={setEditPushEnabled}
              targetMode={editPushTargetMode}
              onChangeTargetMode={setEditPushTargetMode}
              selectedGroups={editPushGroups}
              onChangeGroups={setEditPushGroups}
              selectedMemberIds={editPushMemberIds}
              onChangeMemberIds={setEditPushMemberIds}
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

          <TaskAssigneeField
            snapshot={snapshot}
            activeTerm={activeTerm}
            eventId={activeEvent?.id}
            value={newTaskAssignee}
            onChange={setNewTaskAssignee}
          />
        </form>
      </TdsModal>

      {/* 공용 업무 필터 시트 (데스크톱 모달 / 모바일 바텀시트) */}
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
                onClick={resetAllTaskFilters}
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
          {/* 보기 조건 (내 업무 · 미완료) */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">보기 조건</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={mineOnly}
                onClick={() => setMineOnly((v) => !v)}
                className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                  mineOnly
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
                }`}
              >
                내 업무만 ({myTasksCount})
              </button>
              <button
                type="button"
                aria-pressed={incompleteOnly}
                onClick={() => setIncompleteOnly((v) => !v)}
                className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                  incompleteOnly
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
                }`}
              >
                미완료만 ({incompleteTasksCount})
              </button>
            </div>
          </div>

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
                const pProgress = getTasksProgress(pTasks);
                const active = selectedPhaseId === phase.id;
                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() =>
                      setSelectedPhaseId((prev) => (prev === phase.id ? null : phase.id))
                    }
                    className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-semibold tabular-nums touch-manipulation select-none transition-colors duration-150 ${
                      active
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968]'
                    }`}
                  >
                    {phase.name}{' '}
                    {pTasks.length > 0 ? `${pProgress.percent}%` : '0건'}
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
                  ['standing', '임원 담당'],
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

      <EventDeleteConfirmModal
        open={deleteConfirmOpen}
        snapshot={snapshot}
        event={activeEvent}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={(eventId) => {
          setDeleteConfirmOpen(false);
          setEditEventOpen(false);
          onDeleteEvent?.(eventId);
        }}
      />
    </div>
  );
};
