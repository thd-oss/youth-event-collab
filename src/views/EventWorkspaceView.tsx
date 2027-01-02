import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CheckCircle2, ChevronDown, Lock, Plus, X } from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  EventPlanMeta,
  FiscalTerm,
  MeetingActionItem,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  MeetingRoleChecklistItem,
  Member,
  PlanUpdatePushPayload,
  SendMeetingActionToWorkspaceParams,
  TaskItem,
  TfAssignmentMode,
} from '../types/domain';
import { getEventColorToken } from '../utils/planTagEngine';
import { isSystemChurchMember } from '../utils/orgChartDisplay';
import {
  canEditMonthlyMeetings,
  canManageEventTasks,
  canSendEventReminders,
  canViewEventContent,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import {
  getEventScopedCandidateMemberIds,
  getTaskOwnerLabel,
  getTasksProgress,
  pickDefaultWorkspaceEvent,
  resolveTaskAndChecklistOwnerMembers,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import { useBackDismissable } from '../hooks/useBackDismissable';
import { compareIsoDates, todayPlainDateIso } from '../utils/temporalBridge';
import { ConfirmActionModal } from '../components/ConfirmActionModal';
import { DriveFilesPanel } from '../components/DriveFilesPanel';
import { EventDeleteConfirmModal } from '../components/EventDeleteConfirmModal';
import {
  ManualReminderModal,
  ManualReminderPayload,
} from '../components/ManualReminderModal';
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import {
  CreateMeetingDocumentResult,
  DriveBackedMeetingAudioItem,
} from '../repositories/FileHubAdapter';
import {
  WorkspaceCompactHeader,
  WorkspaceSubTab,
} from '../components/WorkspaceCompactHeader';
import {
  WorkspaceFilterBar,
  WorkspaceScopeFilter,
} from '../components/WorkspaceFilterBar';
import { WorkspaceTaskRow } from '../components/WorkspaceTaskRow';
import { EventTfMembersPanel } from '../components/EventTfMembersPanel';
import { EmptyStateCard } from '../components/UiPrimitives';
import {
  buildTaskFromDraft,
  countTaskDraftDetails,
  createDefaultTaskDraft,
  CreateEventModal,
  CreateTaskModal,
  EditEventModal,
  isTaskCreateDraftEmpty,
  TaskCreateDraft,
} from '../components/workspace/EventFormModals';
import { EventAssigneesModal } from '../components/workspace/EventAssigneesModal';
import { WorkspaceTaskFilterModal } from '../components/workspace/WorkspaceTaskFilterModal';

interface EventWorkspaceViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  selectedEventId: string | null;
  openCreateSignal?: number;
  initialSubTab?: WorkspaceSubTab;
  subTabNonce?: number;
  onChangeSubTab?: (tab: WorkspaceSubTab, options?: { replace?: boolean }) => void;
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
    isRecruitingTf: boolean;
    advisoryTfCapacity?: number;
    customTfRoleSuggestions?: string[];
    planMeta?: EventPlanMeta;
    templateId?: string;
    initialAssigneeMemberIds?: string[];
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
  onUploadMeetingAudioToDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
    file: File;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<MeetingAudioAttachment | null>;
  onListMeetingAudioFromDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
  }) => Promise<DriveBackedMeetingAudioItem[]>;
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
  onToggleTaskDone: (taskId: string) => void;
  onToggleTaskChecklistItem: (taskId: string, itemId: string) => void;
  onAddTaskChecklistItem?: (taskId: string, text: string) => void;
  onUpdateTaskChecklistItem?: (
    taskId: string,
    itemId: string,
    text: string
  ) => void;
  onDeleteTaskChecklistItem?: (taskId: string, itemId: string) => void;
  onToggleTaskChecklistAssignee?: (
    taskId: string,
    itemId: string,
    memberId: string
  ) => void;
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
  onToggleDriveSharing: (
    fileItem: DriveFileItem,
    isPublic: boolean
  ) => Promise<void>;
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
  onChangeSubTab,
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
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onConvertMeetingActionToTask,
  onConvertRoleChecklistToTask,
  onSendMeetingActionToWorkspace,
  onCreateTask,
  onDeleteTask,
  onToggleTaskDone,
  onToggleTaskChecklistItem,
  onAddTaskChecklistItem,
  onUpdateTaskChecklistItem,
  onDeleteTaskChecklistItem,
  onToggleTaskChecklistAssignee,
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
  const templates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );

  const caps = useMemo(
    () =>
      getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const [subTab, setSubTab] = useState<WorkspaceSubTab>(
    initialSubTab || 'tasks'
  );
  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, subTabNonce]);

  const [scopeFilter, setScopeFilter] = useState<WorkspaceScopeFilter>('all');
  const [mineOnly, setMineOnly] = useState(false);
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [selectedPhaseId, setSelectedPhaseId] = useState<string | null>(null);
  const [selectedExecRoleId, setSelectedExecRoleId] = useState<string | null>(
    null
  );
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderTargetTask, setReminderTargetTask] = useState<TaskItem | null>(
    null
  );
  const [addingChecklistTaskId, setAddingChecklistTaskId] = useState<
    string | null
  >(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(
    null
  );
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<string[]>([]);
  const [phaseOpenOverrides, setPhaseOpenOverrides] = useState<
    Record<string, boolean>
  >({});

  // 모달 상태
  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [editEventOpen, setEditEventOpen] = useState(false);
  const [assigneesModalOpen, setAssigneesModalOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [pendingDeleteTask, setPendingDeleteTask] = useState<TaskItem | null>(
    null
  );

  // 인라인 빠른 입력·상세 모달 단일 초안 상태 (1 State = 2 Views)
  const [composerMode, setComposerMode] = useState<
    'closed' | 'inline' | 'modal'
  >('closed');
  const [taskDraft, setTaskDraft] = useState<TaskCreateDraft | null>(null);
  const quickAddFormRef = useRef<HTMLFormElement | null>(null);
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);

  const inlineQuickAddPhaseId =
    composerMode === 'inline' ? taskDraft?.phaseId ?? null : null;
  const inlineDraftDetailCount =
    composerMode === 'inline' ? countTaskDraftDetails(taskDraft) : 0;

  const closeComposerDiscard = () => {
    setComposerMode('closed');
    setTaskDraft(null);
  };

  const focusInlineQuickAdd = () => {
    requestAnimationFrame(() => {
      quickAddFormRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
      quickAddInputRef.current?.focus({
        preventScroll: true,
      });
    });
  };

  const handleUpdateTaskDraft = (
    updater: (prev: TaskCreateDraft) => TaskCreateDraft
  ) => {
    setTaskDraft((prev) => (prev ? updater(prev) : prev));
  };

  useBackDismissable({
    open: composerMode === 'inline',
    priority: 'inline',
    dirty: !isTaskCreateDraftEmpty(taskDraft),
    isDirty: () => !isTaskCreateDraftEmpty(taskDraft),
    onDismiss: closeComposerDiscard,
  });
  useBackDismissable({
    open: addingChecklistTaskId !== null,
    priority: 'inline',
    onDismiss: () => setAddingChecklistTaskId(null),
  });

  useEffect(() => {
    if (subTab !== 'tasks') {
      if (composerMode !== 'closed') closeComposerDiscard();
      if (addingChecklistTaskId !== null) setAddingChecklistTaskId(null);
    }
  }, [subTab, composerMode, addingChecklistTaskId]);

  useEffect(() => {
    if (openCreateSignal > 0) {
      setCreateEventOpen(true);
    }
  }, [openCreateSignal]);

  useEffect(() => {
    setSelectedPhaseId(null);
    setSelectedExecRoleId(null);
    setScopeFilter('all');
    setMineOnly(false);
    setIncompleteOnly(false);
    setCollapsedTaskIds([]);
    setPhaseOpenOverrides({});
    setComposerMode('closed');
    setTaskDraft(null);
    setAddingChecklistTaskId(null);
    setHighlightedTaskId(null);
    setAssigneesModalOpen(false);
  }, [activeEvent?.id]);

  const tasksRef = useRef(snapshot.tasks);
  tasksRef.current = snapshot.tasks;
  const lastHandledFocusNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!focusedTaskSignal || !activeEvent) return;
    if (lastHandledFocusNonceRef.current === focusedTaskSignal.nonce) return;
    const target = tasksRef.current.find(
      (t) => t.id === focusedTaskSignal.taskId && t.eventId === activeEvent.id
    );
    if (!target) return;
    lastHandledFocusNonceRef.current = focusedTaskSignal.nonce;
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

  const canManage = activeEvent
    ? canManageEventTasks(snapshot, activeTerm.id, activeEvent.id, currentMember.id)
    : caps.canManageAllEvents;
  const canRemind = activeEvent
    ? canSendEventReminders(snapshot, activeTerm.id, activeEvent.id, currentMember.id)
    : false;
  const canViewContent = useMemo(
    () =>
      activeEvent
        ? canViewEventContent(
            snapshot,
            activeTerm.id,
            activeEvent.id,
            currentMember.id
          )
        : false,
    [snapshot, activeTerm.id, activeEvent, currentMember.id]
  );

  const lastEventIdForDefaultTabRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeEvent?.id) return;
    if (lastEventIdForDefaultTabRef.current === activeEvent.id) return;
    lastEventIdForDefaultTabRef.current = activeEvent.id;
    if (!canViewContent) {
      setSubTab('members');
      onChangeSubTab?.('members', { replace: true });
    }
  }, [activeEvent?.id, canViewContent, onChangeSubTab]);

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

  const eventCandidateScope = useMemo(
    () =>
      activeEvent
        ? getEventScopedCandidateMemberIds(
            snapshot,
            activeTerm.id,
            activeEvent.id
          )
        : { candidateIds: [], eventOwnerIds: [], presidentIds: [] },
    [snapshot, activeTerm.id, activeEvent]
  );

  const eventCandidateMembers = useMemo(() => {
    if (eventCandidateScope.eventOwnerIds.length === 0) {
      return snapshot.members.filter((m) => !isSystemChurchMember(m));
    }
    const byId = new Map(snapshot.members.map((m) => [m.id, m]));
    return eventCandidateScope.candidateIds
      .map((id) => byId.get(id))
      .filter((m): m is Member => Boolean(m) && !isSystemChurchMember(m));
  }, [
    snapshot.members,
    eventCandidateScope.eventOwnerIds.length,
    eventCandidateScope.candidateIds,
  ]);

  const execSupportSummary = useMemo(() => {
    return standingRoles
      .map((role) => {
        const tasks = allEventTasks.filter(
          (t) =>
            t.ownerKind === 'STANDING_ROLE' && t.targetStandingRoleId === role.id
        );
        if (tasks.length === 0) return null;
        const done = tasks.filter((t) => t.status === 'DONE').length;
        return {
          role,
          total: tasks.length,
          done,
          allDone: done === tasks.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [standingRoles, allEventTasks]);

  const myTasksCount = useMemo(
    () =>
      allEventTasks.filter((t) =>
        resolveTaskAndChecklistOwnerMembers(snapshot, activeTerm.id, t).some(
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
        !resolveTaskAndChecklistOwnerMembers(snapshot, activeTerm.id, t).some(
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

  const openDetailModalFromInline = (phaseId?: string) => {
    if (!activeEvent) return;
    const fallbackPhaseId =
      phaseId || taskDraft?.phaseId || selectedPhaseId || phases[0]?.id || '';
    setTaskDraft((prev) =>
      prev
        ? { ...prev, phaseId: prev.phaseId || fallbackPhaseId }
        : createDefaultTaskDraft(activeEvent, fallbackPhaseId)
    );
    setComposerMode('modal');
  };

  const handleCloseDetailModal = () => {
    if (!activeEvent || !taskDraft) {
      closeComposerDiscard();
      return;
    }
    setPhaseOpenOverrides((prev) => ({
      ...prev,
      [taskDraft.phaseId]: true,
    }));
    setComposerMode('inline');
    focusInlineQuickAdd();
  };

  const handleDetailModalSubmitted = () => {
    closeComposerDiscard();
  };

  const handleToggleInlineQuickAdd = (phaseId: string) => {
    if (!activeEvent) return;
    if (inlineQuickAddPhaseId === phaseId) {
      closeComposerDiscard();
      return;
    }
    setPhaseOpenOverrides((prev) => ({
      ...prev,
      [phaseId]: true,
    }));
    setTaskDraft((prev) =>
      prev && !isTaskCreateDraftEmpty(prev)
        ? { ...prev, phaseId }
        : createDefaultTaskDraft(activeEvent, phaseId)
    );
    setComposerMode('inline');
    focusInlineQuickAdd();
  };

  const handleQuickAddSubmit = (e: React.FormEvent, phaseId: string) => {
    e.preventDefault();
    if (!activeEvent || !taskDraft) return;
    const task = buildTaskFromDraft({
      activeEvent,
      draft: { ...taskDraft, phaseId },
      fallbackPhaseId: phases[0]?.id || '',
      nextSortOrder: allEventTasks.length + 1,
    });
    if (!task) return;
    onCreateTask(task);
    setTaskDraft({
      ...createDefaultTaskDraft(activeEvent, phaseId),
      dueDate: taskDraft.dueDate,
    });
    quickAddInputRef.current?.focus();
  };

  const eventFilesCount = activeEvent
    ? (snapshot.driveFiles || []).filter((f) => f.eventId === activeEvent.id)
        .length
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
    ? getEventColorToken(activeEvent)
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
    return resolveTaskAndChecklistOwnerMembers(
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

  const tfMembers = useMemo(
    () =>
      eventAssignments
        .map((a) => snapshot.members.find((m) => m.id === a.memberId))
        .filter((m): m is Member => Boolean(m)),
    [eventAssignments, snapshot.members]
  );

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
  void onOpenTfApply;

  return (
    <div className="@container space-y-t5">
      {!activeEvent ? (
        <div className="rounded-[22px] bg-white p-t4 shadow-card md:rounded-3xl">
          <EmptyStateCard
            icon={<Calendar className="h-5 w-5" />}
            title="아직 등록된 행사가 없어요"
            action={
              canCreateEvent && (
                <button
                  type="button"
                  onClick={() => setCreateEventOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-brand-primary-hover"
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
            activeEventProgress={activeEventProgress}
            tfMembers={tfMembers}
            today={today}
            subTab={subTab}
            onChangeSubTab={(nextTab) => {
              setSubTab(nextTab);
              onChangeSubTab?.(nextTab);
            }}
            showProgress={canViewContent}
            allEventTasksCount={canViewContent ? allEventTasks.length : 0}
            eventMeetingNotesCount={canViewContent ? eventMeetingNotesCount : 0}
            eventFilesCount={canViewContent ? eventFilesCount : 0}
            memberTabCount={tfMembers.length}
            canManage={canManage}
            canDeleteEvent={canDeleteActiveEvent}
            canRemind={canRemind}
            backLabel={backLabel}
            onBack={onBack}
            onOpenEventSwitcher={onOpenEventSwitcher}
            onOpenEditEvent={() => setEditEventOpen(true)}
            onOpenDeleteEvent={() => setDeleteConfirmOpen(true)}
            onOpenReminder={() => {
              setReminderTargetTask(null);
              setReminderModalOpen(true);
            }}
            onOpenAssignees={
              onAssignTf &&
              onRemoveTf &&
              (canManage || activeEvent.isRecruitingTf)
                ? () => setAssigneesModalOpen(true)
                : undefined
            }
          />

          {!canViewContent &&
          (subTab === 'tasks' || subTab === 'meetings' || subTab === 'files') ? (
            <div className="rounded-[22px] bg-white p-t4 shadow-card md:rounded-3xl">
              <EmptyStateCard
                icon={<Lock className="h-5 w-5 text-ink-subtle" />}
                title="행사 권한이 있는 멤버만 열람할 수 있어요"
                action={
                  activeEvent.isRecruitingTf && onAssignTf ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSubTab('members');
                        onChangeSubTab?.('members');
                      }}
                      className="inline-flex min-h-[40px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white touch-manipulation transition hover:bg-brand-primary-hover active:scale-[0.98]"
                    >
                      <span>TF 참여 확인</span>
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : subTab === 'tasks' ? (
            <div className="space-y-t5">
              <WorkspaceFilterBar
                activeFilterCount={activeFilterCount}
                expandableChecklistCount={expandableChecklistTaskIds.length}
                hasAnyExpandedChecklist={hasAnyExpandedChecklist}
                onOpenFilterSheet={() => {
                  if (
                    composerMode === 'inline' &&
                    isTaskCreateDraftEmpty(taskDraft)
                  ) {
                    closeComposerDiscard();
                  }
                  setFilterSheetOpen(true);
                }}
                onResetFilters={resetAllTaskFilters}
                onToggleAllChecklists={handleToggleAllChecklists}
              />

              {filteredTasks.length === 0 && hasAnyActiveTaskFilter ? (
                <div className="rounded-[22px] bg-white p-t4 shadow-card md:rounded-3xl">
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
                        className="min-h-[38px] whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-ink-secondary"
                      >
                        전체 업무 보기
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="space-y-t5">
                  {phases
                    .filter(
                      (p) =>
                        !selectedPhaseId ||
                        p.id === selectedPhaseId ||
                        inlineQuickAddPhaseId === p.id
                    )
                    .map((phase) => {
                      const phaseTasks = filteredTasks.filter(
                        (t) => t.phaseId === phase.id
                      );
                      if (
                        hasAnyActiveTaskFilter &&
                        phaseTasks.length === 0 &&
                        inlineQuickAddPhaseId !== phase.id
                      ) {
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
                        inlineQuickAddPhaseId === phase.id;
                      const isPhaseOpen =
                        phaseOpenOverrides[phase.id] ?? defaultOpen;

                      return (
                        <section
                          key={phase.id}
                          className="overflow-x-clip rounded-[22px] bg-white shadow-card md:rounded-3xl"
                        >
                          <div className="flex items-center justify-between gap-t2 rounded-t-[22px] bg-surface-subtle px-4 py-2.5 md:rounded-t-3xl sm:px-5">
                            <button
                              type="button"
                              aria-expanded={isPhaseOpen}
                              onClick={() =>
                                setPhaseOpenOverrides((prev) => ({
                                  ...prev,
                                  [phase.id]: !isPhaseOpen,
                                }))
                              }
                              className="group flex min-w-0 flex-1 items-center gap-t2 text-left touch-manipulation"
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
                              <h3 className="text-ko-wrap truncate text-[14.5px] font-bold tracking-tight text-ink-primary group-hover:text-brand-primary">
                                {phase.name}
                              </h3>
                              <span className="type-meta shrink-0 whitespace-nowrap tabular-nums">
                                {phaseTasks.length}건
                              </span>
                              {phaseTasks.length > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[11.5px] font-bold ring-1 ring-line tabular-nums">
                                  <span
                                    className={
                                      isPhaseDone
                                        ? 'text-[#007A52]'
                                        : 'text-brand-primary'
                                    }
                                  >
                                    {isPhaseDone
                                      ? '완료'
                                      : `${phaseProgress.percent}%`}
                                  </span>
                                  {!isPhaseDone && (
                                    <span
                                      aria-hidden="true"
                                      className="h-[3px] w-9 overflow-hidden rounded-full bg-line"
                                    >
                                      <span
                                        className="block h-full w-full origin-left rounded-full bg-gold-crust transition-transform duration-200"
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
                                className={`ml-auto h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 ${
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
                                onClick={() =>
                                  handleToggleInlineQuickAdd(phase.id)
                                }
                                className={`ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 ${
                                  inlineQuickAddPhaseId === phase.id
                                    ? 'bg-brand-soft text-brand-primary'
                                    : 'text-ink-muted hover:bg-white hover:text-brand-primary'
                                }`}
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            )}
                          </div>

                          {isPhaseOpen && (
                            <div className="border-t border-[#EAEFF4]">
                              {canManage &&
                                inlineQuickAddPhaseId === phase.id &&
                                taskDraft && (
                                  <form
                                    ref={quickAddFormRef}
                                    onSubmit={(e) =>
                                      handleQuickAddSubmit(e, phase.id)
                                    }
                                    className={`border-b border-[#E6EFFC] bg-brand-soft/80 px-4 py-3 sm:px-5 ${
                                      phaseTasks.length === 0
                                        ? 'border-b-0 md:rounded-b-3xl'
                                        : ''
                                    }`}
                                  >
                                    <div className="flex flex-col gap-t2 sm:flex-row sm:items-center">
                                      <div className="flex min-w-0 flex-1 items-center gap-t2 rounded-xl border border-brand-border bg-white px-3 py-1.5 shadow-2xs transition-colors focus-within:border-brand-primary focus-within:ring-2 focus-within:ring-brand-primary/15">
                                        <span
                                          aria-hidden="true"
                                          className="h-2 w-2 shrink-0 rounded-full"
                                          style={{
                                            backgroundColor: phasePal.bg,
                                          }}
                                        />
                                        <input
                                          ref={quickAddInputRef}
                                          type="text"
                                          aria-label={`${phase.name} 단계 업무 제목`}
                                          required
                                          value={taskDraft.title}
                                          onChange={(e) => {
                                            const value = e.target.value;
                                            handleUpdateTaskDraft((prev) => ({
                                              ...prev,
                                              title: value,
                                            }));
                                          }}
                                          onKeyDown={(e) => {
                                            if (
                                              e.key === 'Escape' &&
                                              !e.nativeEvent.isComposing
                                            ) {
                                              e.preventDefault();
                                              closeComposerDiscard();
                                            }
                                          }}
                                          placeholder={`${phase.name} 업무 제목 입력`}
                                          className="min-w-0 flex-1 bg-transparent py-0.5 text-[16px] font-semibold text-ink-primary placeholder:font-medium placeholder:text-ink-subtle outline-none sm:text-[13.5px]"
                                        />
                                      </div>
                                      <div className="flex items-center gap-t2">
                                        <input
                                          type="date"
                                          aria-label="마감일"
                                          value={taskDraft.dueDate}
                                          onChange={(e) => {
                                            const value = e.target.value;
                                            handleUpdateTaskDraft((prev) => ({
                                              ...prev,
                                              dueDate: value,
                                            }));
                                          }}
                                          className="min-w-0 flex-1 rounded-xl border border-brand-border bg-white px-2.5 py-2 text-[16px] font-semibold tabular-nums text-ink-primary outline-none focus:border-brand-primary sm:w-auto sm:flex-none sm:text-[12.5px]"
                                        />
                                        <button
                                          type="submit"
                                          className="shrink-0 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover active:scale-[0.97]"
                                        >
                                          추가
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openDetailModalFromInline(phase.id)
                                          }
                                          className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-2.5 py-2 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
                                        >
                                          <span>상세</span>
                                          {inlineDraftDetailCount > 0 && (
                                            <span className="rounded-full bg-brand-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                                              {inlineDraftDetailCount}
                                            </span>
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={closeComposerDiscard}
                                          aria-label="업무 빠른 추가 닫기"
                                          className="ui-target-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand-border bg-white text-ink-muted transition hover:text-ink-primary"
                                        >
                                          <X className="h-4 w-4" />
                                        </button>
                                      </div>
                                    </div>
                                  </form>
                                )}

                              {phaseTasks.length === 0 ? (
                                inlineQuickAddPhaseId !== phase.id && (
                                  <p className="px-4 py-3 text-[12px] font-medium text-ink-subtle sm:px-5">
                                    등록된 업무가 없어요
                                  </p>
                                )
                              ) : (
                                <div className="divide-y divide-surface-canvas">
                                  {phaseTasks.map((task) => {
                                    const owner = getTaskOwnerLabel(
                                      snapshot,
                                      task
                                    );
                                    const members = resolveTaskOwnerMembers(
                                      snapshot,
                                      activeTerm.id,
                                      task
                                    );
                                    const ruleCount =
                                      snapshot.notificationRules.filter(
                                        (r) =>
                                          r.taskId === task.id && r.isEnabled
                                      ).length;

                                    return (
                                      <WorkspaceTaskRow
                                        key={task.id}
                                        task={task}
                                        ownerLabel={owner.label}
                                        ownerColorToken={owner.colorToken}
                                        members={members}
                                        candidateMembers={eventCandidateMembers}
                                        allMembers={snapshot.members}
                                        presidentMemberIds={
                                          eventCandidateScope.presidentIds
                                        }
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
                                          if (
                                            composerMode === 'inline' &&
                                            isTaskCreateDraftEmpty(taskDraft)
                                          ) {
                                            closeComposerDiscard();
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
                                        onUpdateChecklistItem={
                                          onUpdateTaskChecklistItem
                                        }
                                        onDeleteChecklistItem={
                                          onDeleteTaskChecklistItem
                                        }
                                        onToggleChecklistAssignee={
                                          onToggleTaskChecklistAssignee
                                        }
                                        onOpenTaskReminder={(targetTask) => {
                                          setReminderTargetTask(targetTask);
                                          setReminderModalOpen(true);
                                        }}
                                        onOpenTaskSettings={(tId) =>
                                          onOpenTask(tId, activeEvent.id)
                                        }
                                        onRequestDeleteTask={
                                          onDeleteTask
                                            ? (t) => setPendingDeleteTask(t)
                                            : undefined
                                        }
                                      />
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </section>
                      );
                    })}
                </div>
              )}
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
              onSendActionToWorkspace={onSendMeetingActionToWorkspace}
              onConvertActionToTask={onConvertMeetingActionToTask}
              onConvertRoleChecklistToTask={onConvertRoleChecklistToTask}
              onOpenTask={(tId, evtId) =>
                onFocusTask ? onFocusTask(tId, evtId) : onOpenTask(tId, evtId)
              }
              onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
              onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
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
              onAssignTf={onAssignTf}
              onRemoveTf={onRemoveTf}
              onToggleRecruitTf={(nextRecruiting) => {
                onUpdateEvent(
                  { ...activeEvent, isRecruitingTf: nextRecruiting },
                  false
                );
                onToast(
                  `"${activeEvent.title}" TF 모집을 ${
                    nextRecruiting ? '열었습니다.' : '닫았습니다.'
                  }`
                );
              }}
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
        allowGroups
        allowedMemberIds={eventCandidateScope.candidateIds}
        presidentMemberIds={eventCandidateScope.presidentIds}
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

      <CreateEventModal
        open={createEventOpen}
        snapshot={snapshot}
        activeTerm={activeTerm}
        templates={templates}
        today={today}
        onClose={() => setCreateEventOpen(false)}
        onCreateEvent={onCreateEvent}
      />

      <EventAssigneesModal
        open={assigneesModalOpen}
        event={activeEvent}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        canManage={canManage}
        onAssignTf={onAssignTf}
        onRemoveTf={onRemoveTf}
        onClose={() => setAssigneesModalOpen(false)}
      />

      <EditEventModal
        open={editEventOpen}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        activeEvent={activeEvent}
        allEventTasks={allEventTasks}
        onClose={() => setEditEventOpen(false)}
        onUpdateEvent={onUpdateEvent}
        onToast={onToast}
      />

      <CreateTaskModal
        open={composerMode === 'modal' && Boolean(taskDraft)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        activeEvent={activeEvent}
        phases={phases}
        draft={taskDraft}
        nextSortOrder={allEventTasks.length + 1}
        onChangeDraft={handleUpdateTaskDraft}
        onClose={handleCloseDetailModal}
        onCreateTask={onCreateTask}
        onSubmitted={handleDetailModalSubmitted}
      />

      <WorkspaceTaskFilterModal
        open={filterSheetOpen}
        activeEvent={activeEvent}
        phases={phases}
        allEventTasks={allEventTasks}
        filteredCount={filteredTasks.length}
        myTasksCount={myTasksCount}
        incompleteTasksCount={incompleteTasksCount}
        execSupportSummary={execSupportSummary}
        mineOnly={mineOnly}
        incompleteOnly={incompleteOnly}
        selectedPhaseId={selectedPhaseId}
        scopeFilter={scopeFilter}
        selectedExecRoleId={selectedExecRoleId}
        onToggleMineOnly={() => setMineOnly((v) => !v)}
        onToggleIncompleteOnly={() => setIncompleteOnly((v) => !v)}
        onSelectPhaseId={setSelectedPhaseId}
        onSelectScopeFilter={setScopeFilter}
        onSelectExecRoleId={setSelectedExecRoleId}
        onResetAll={resetAllTaskFilters}
        onClose={() => setFilterSheetOpen(false)}
      />

      <ConfirmActionModal
        open={Boolean(pendingDeleteTask)}
        title="업무 삭제"
        targetName={pendingDeleteTask?.title || ''}
        impactBadges={
          pendingDeleteTask && pendingDeleteTask.checklist.length > 0
            ? [`체크리스트 ${pendingDeleteTask.checklist.length}건 함께 삭제`]
            : undefined
        }
        confirmLabel="삭제하기"
        onClose={() => setPendingDeleteTask(null)}
        onConfirm={() => {
          if (pendingDeleteTask && onDeleteTask) {
            onDeleteTask(pendingDeleteTask.id);
          }
          setPendingDeleteTask(null);
        }}
      />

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
