import React, { useEffect, useState } from 'react';
import {
  CalendarRange,
  LayoutGrid,
  Table2,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  ColorToken,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  EventPlanMeta,
  EventsHubSubTab,
  FiscalTerm,
  MeetingActionItem,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  MeetingRoleChecklistItem,
  Member,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  RotationSchedule,
  RotationSlot,
  SendMeetingActionToWorkspaceParams,
  TaskItem,
  TfAssignmentMode,
  WorkspaceReturnOrigin,
} from '../types/domain';
import {
  CreateMeetingDocumentResult,
  DriveBackedMeetingAudioItem,
} from '../repositories/FileHubAdapter';
import { OrgChartSaveBundle } from '../components/OrgChartPanel';
import { ManualReminderPayload } from '../components/ManualReminderModal';
import { WorkspaceSubTab } from '../components/WorkspaceCompactHeader';
import { PageHeaderChrome, ResponsiveTabStrip } from '../components/UiPrimitives';
import { AnnualPlanView } from './AnnualPlanView';
import { TimelineView } from './TimelineView';
import { TfRosterView } from './TfRosterView';
import { EventWorkspaceView } from './EventWorkspaceView';

interface EventsHubViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canEditEvents: boolean;
  /** 허브 3탭 상태 ('list' | 'calendar' | 'tf_apply') */
  subTab: EventsHubSubTab;
  onChangeSubTab: (tab: EventsHubSubTab) => void;
  /** 개별 행사 드릴다운(작업실) 활성화 여부 및 대상 행사 */
  isWorkspaceOpen: boolean;
  selectedEventId: string | null;
  workspaceInitialSubTab?: WorkspaceSubTab;
  workspaceSubTabNonce?: number;
  onChangeWorkspaceSubTab?: (
    tab: WorkspaceSubTab,
    options?: { replace?: boolean }
  ) => void;
  workspaceReturnOrigin: WorkspaceReturnOrigin;
  focusedTaskSignal?: { taskId: string; nonce: number } | null;
  openCreateEventSignal?: number;
  onOpenEventWorkspace: (
    eventId: string,
    subTab?: WorkspaceSubTab,
    origin?: WorkspaceReturnOrigin
  ) => void;
  onExitEventWorkspace: () => void;
  onSelectEventInWorkspace: (eventId: string) => void;
  onOpenEventSwitcher: () => void;
  onOpenTask: (taskId: string, eventId?: string) => void;
  onFocusTask?: (taskId: string, eventId?: string) => void;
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
    stayOnCurrentTab?: boolean;
    initialAssigneeMemberIds?: string[];
  }) => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
  onDeleteEvent: (eventId: string) => void;
  onQuickUpdateEventSpan: (
    eventId: string,
    prepLeadDays: number,
    postSettleDays: number
  ) => void;
  onUpdateTermHeader: (
    termId: string,
    patch: { themeTitle: string; annualGoal: string; planAuthorLabel: string }
  ) => void;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendRotationReminders: (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => Promise<void>;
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
  onSaveBudgetPolicy: (policy: MinistryBudgetPolicy) => void;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onToggleOrgChartLock?: (nextLocked: boolean) => void;
  onOpenFinanceMode?: () => void;
  onCreateTask: (task: TaskItem) => void;
  onDeleteTask: (taskId: string) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleTaskChecklistItem: (taskId: string, checklistItemId: string) => void;
  onAddTaskChecklistItem: (taskId: string, text: string) => void;
  onUpdateTaskChecklistItem?: (
    taskId: string,
    checklistItemId: string,
    text: string
  ) => void;
  onDeleteTaskChecklistItem: (taskId: string, checklistItemId: string) => void;
  onToggleTaskChecklistAssignee?: (
    taskId: string,
    checklistItemId: string,
    memberId: string
  ) => void;
  onSendManualReminder: (payload: ManualReminderPayload) => Promise<void>;
  onAssignTf: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf: (eventId: string, memberId: string) => void;
  driveQuota: DriveQuotaInfo | null;
  onUploadDriveFile: (params: {
    eventId: string;
    parentFolderId?: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onCreateDriveSubfolder: (params: {
    eventId: string;
    parentFolderId?: string;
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

/**
 * IA v2.1 1차 탭 '행사' 통합 허브 + 개별 행사 작업실 드릴다운.
 * - 허브 상태: [행사 목록] | [일정표] | [TF 신청] 1단 로컬 탭.
 * - 행사 클릭 시: 개별 행사 작업실([업무 | TF 회의록 | 자료 | TF 멤버])로 드릴다운하며 출발지 뒤로가기 제공.
 */
export const EventsHubView: React.FC<EventsHubViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canEditEvents,
  subTab,
  onChangeSubTab,
  isWorkspaceOpen,
  selectedEventId,
  workspaceInitialSubTab,
  workspaceSubTabNonce,
  onChangeWorkspaceSubTab,
  workspaceReturnOrigin,
  focusedTaskSignal,
  openCreateEventSignal,
  onOpenEventWorkspace,
  onExitEventWorkspace,
  onSelectEventInWorkspace,
  onOpenEventSwitcher,
  onOpenTask,
  onFocusTask,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onQuickUpdateEventSpan,
  onUpdateTermHeader,
  onUpdateSnapshot,
  onSendRotationReminders,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onConvertMeetingActionToTask,
  onConvertRoleChecklistToTask,
  onSendMeetingActionToWorkspace,
  onSaveBudgetPolicy,
  onSaveOrgChartBundle,
  onToggleOrgChartLock,
  onOpenFinanceMode,
  onCreateTask,
  onDeleteTask,
  onToggleTaskDone,
  onToggleTaskChecklistItem,
  onAddTaskChecklistItem,
  onUpdateTaskChecklistItem,
  onDeleteTaskChecklistItem,
  onToggleTaskChecklistAssignee,
  onSendManualReminder,
  onAssignTf,
  onRemoveTf,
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
  const [eventsDisplayMode, setEventsDisplayMode] = useState<
    'board' | 'calendar' | 'table'
  >(() => (subTab === 'calendar' ? 'calendar' : 'board'));

  useEffect(() => {
    if (subTab === 'calendar') {
      setEventsDisplayMode('calendar');
    } else if (subTab === 'list' && eventsDisplayMode === 'calendar') {
      setEventsDisplayMode('board');
    }
  }, [subTab]);

  if (isWorkspaceOpen) {
    const returnBackLabel =
      workspaceReturnOrigin === 'hub'
        ? '홈'
        : workspaceReturnOrigin === 'meetings'
        ? '회의록'
        : workspaceReturnOrigin === 'notifications'
        ? '알림'
        : workspaceReturnOrigin === 'admin'
        ? '운영'
        : '행사';

    return (
      <EventWorkspaceView
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        selectedEventId={selectedEventId}
        openCreateSignal={openCreateEventSignal}
        initialSubTab={workspaceInitialSubTab}
        subTabNonce={workspaceSubTabNonce}
        onChangeSubTab={onChangeWorkspaceSubTab}
        focusedTaskSignal={focusedTaskSignal}
        backLabel={returnBackLabel}
        onBack={onExitEventWorkspace}
        onSelectEvent={onSelectEventInWorkspace}
        onOpenEventSwitcher={onOpenEventSwitcher}
        onOpenAnnualPlan={() => {
          onChangeSubTab('list');
          onExitEventWorkspace();
        }}
        onOpenTfApply={() => {
          onChangeSubTab('tf_apply');
          onExitEventWorkspace();
        }}
        onAssignTf={onAssignTf}
        onRemoveTf={onRemoveTf}
        onCreateEvent={onCreateEvent}
        onUpdateEvent={onUpdateEvent}
        onDeleteEvent={onDeleteEvent}
        onSaveMeetingNote={onSaveMeetingNote}
        onDeleteMeetingNote={onDeleteMeetingNote}
        onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
        onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
        onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
        onConvertMeetingActionToTask={onConvertMeetingActionToTask}
        onConvertRoleChecklistToTask={onConvertRoleChecklistToTask}
        onSendMeetingActionToWorkspace={onSendMeetingActionToWorkspace}
        onCreateTask={onCreateTask}
        onDeleteTask={onDeleteTask}
        onToggleTaskDone={onToggleTaskDone}
        onToggleTaskChecklistItem={onToggleTaskChecklistItem}
        onAddTaskChecklistItem={onAddTaskChecklistItem}
        onUpdateTaskChecklistItem={onUpdateTaskChecklistItem}
        onDeleteTaskChecklistItem={onDeleteTaskChecklistItem}
        onToggleTaskChecklistAssignee={onToggleTaskChecklistAssignee}
        onOpenTask={(tId, evtId) => onOpenTask(tId, evtId)}
        onFocusTask={onFocusTask}
        onSendManualReminder={onSendManualReminder}
        driveQuota={driveQuota}
        onUploadDriveFile={onUploadDriveFile}
        onCreateDriveSubfolder={onCreateDriveSubfolder}
        onSyncDriveFolderContents={onSyncDriveFolderContents}
        onUpdateDriveFolderPermission={onUpdateDriveFolderPermission}
        onBulkUpdateDriveFolderPermissions={onBulkUpdateDriveFolderPermissions}
        onDownloadDriveFile={onDownloadDriveFile}
        onPreviewDriveFile={onPreviewDriveFile}
        onToggleDriveSharing={onToggleDriveSharing}
        onDeleteDriveFile={onDeleteDriveFile}
        onToast={onToast}
      />
    );
  }

  const termEventsCount = snapshot.events.filter(
    (e) => e.termId === activeTerm.id
  ).length;

  const activePrimaryTab: 'events' | 'tf_apply' =
    subTab === 'tf_apply' ? 'tf_apply' : 'events';

  const handleChangePrimaryTab = (next: 'events' | 'tf_apply') => {
    if (next === 'tf_apply') {
      onChangeSubTab('tf_apply');
    } else {
      onChangeSubTab(eventsDisplayMode === 'calendar' ? 'calendar' : 'list');
    }
  };

  const handleSelectDisplayMode = (mode: 'board' | 'calendar' | 'table') => {
    setEventsDisplayMode(mode);
    if (mode === 'calendar') {
      if (subTab !== 'calendar') onChangeSubTab('calendar');
    } else {
      if (subTab !== 'list') onChangeSubTab('list');
    }
  };

  const viewSwitcher = (
    <div
      role="group"
      aria-label="행사 보기 방식"
      className="inline-flex shrink-0 items-center rounded-xl bg-line/90 p-0.5 ring-1 ring-inset ring-line-strong/70"
    >
      <button
        type="button"
        aria-pressed={eventsDisplayMode === 'board'}
        onClick={() => handleSelectDisplayMode('board')}
        className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
          eventsDisplayMode === 'board'
            ? 'bg-white text-ink-primary shadow-2xs'
            : 'text-ink-muted hover:text-ink-primary'
        }`}
      >
        <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
        <span>보드</span>
      </button>
      <button
        type="button"
        aria-pressed={eventsDisplayMode === 'calendar'}
        onClick={() => handleSelectDisplayMode('calendar')}
        className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
          eventsDisplayMode === 'calendar'
            ? 'bg-white text-ink-primary shadow-2xs'
            : 'text-ink-muted hover:text-ink-primary'
        }`}
      >
        <CalendarRange className="h-3.5 w-3.5 shrink-0" />
        <span>달력</span>
      </button>
      <button
        type="button"
        aria-pressed={eventsDisplayMode === 'table'}
        onClick={() => handleSelectDisplayMode('table')}
        className={`hidden items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition @min-[680px]/main:inline-flex ${
          eventsDisplayMode === 'table'
            ? 'bg-white text-ink-primary shadow-2xs'
            : 'text-ink-muted hover:text-ink-primary'
        }`}
      >
        <Table2 className="h-3.5 w-3.5 shrink-0" />
        <span>표</span>
      </button>
    </div>
  );

  return (
    <div className="space-y-t5">
      <PageHeaderChrome
        title="행사"
        badge={
          <span className="rounded-md bg-white/90 px-2 py-0.5 text-[11.5px] font-semibold text-ink-muted ring-1 ring-line tabular-nums">
            {termEventsCount}
          </span>
        }
        tabs={
          <div className="w-full sm:w-auto sm:min-w-[200px]">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="행사 영역 전환"
              value={activePrimaryTab}
              onChange={handleChangePrimaryTab}
              items={[
                {
                  id: 'events',
                  label: '행사',
                  icon: <LayoutGrid className="h-3.5 w-3.5" />,
                },
                {
                  id: 'tf_apply',
                  label: 'TF',
                  icon: <Users className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </div>
        }
      />

      {activePrimaryTab === 'events' && eventsDisplayMode !== 'calendar' && (
        <AnnualPlanView
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onlyEventsMode
          controlledDesktopViewMode={eventsDisplayMode}
          viewSwitcher={viewSwitcher}
          onSelectEvent={(evtId) => onOpenEventWorkspace(evtId, 'tasks', 'events')}
          onOpenRoster={() => onChangeSubTab('tf_apply')}
          onCreateEvent={onCreateEvent}
          onUpdateEvent={onUpdateEvent}
          onDeleteEvent={onDeleteEvent}
          onUpdateTermHeader={onUpdateTermHeader}
          onUpdateSnapshot={onUpdateSnapshot}
          onSendRotationReminders={onSendRotationReminders}
          onSaveMeetingNote={onSaveMeetingNote}
          onDeleteMeetingNote={onDeleteMeetingNote}
          onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
          onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
          onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
          onSaveBudgetPolicy={onSaveBudgetPolicy}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onToggleOrgChartLock={onToggleOrgChartLock}
          onOpenFinanceMode={onOpenFinanceMode}
          onAssignTf={onAssignTf}
          onRemoveTf={onRemoveTf}
          onToast={onToast}
        />
      )}

      {activePrimaryTab === 'events' && eventsDisplayMode === 'calendar' && (
        <TimelineView
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          canEditEvents={canEditEvents}
          viewSwitcher={viewSwitcher}
          onSelectEvent={(evtId) => onOpenEventWorkspace(evtId, 'tasks', 'events')}
          onOpenTask={(tId) => onOpenTask(tId)}
          onOpenAnnualPlan={() => handleSelectDisplayMode('board')}
          onUpdateEventSpan={onQuickUpdateEventSpan}
        />
      )}

      {activePrimaryTab === 'tf_apply' && (
        <TfRosterView
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onAssignTf={onAssignTf}
          onRemoveTf={onRemoveTf}
          onSelectEvent={(evtId) => onOpenEventWorkspace(evtId, 'tasks', 'events')}
          onToast={onToast}
        />
      )}
    </div>
  );
};
