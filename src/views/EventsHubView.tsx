import React from 'react';
import { CalendarRange, ClipboardList, Users } from 'lucide-react';
import {
  AppSnapshot,
  ColorToken,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  EventOperationMode,
  EventPlanMeta,
  EventsHubSubTab,
  FiscalTerm,
  MeetingActionItem,
  MeetingNote,
  MeetingRoleChecklistItem,
  Member,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  RotationSchedule,
  RotationSlot,
  TaskItem,
  TfAssignmentMode,
  WorkspaceReturnOrigin,
} from '../types/domain';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import { OrgChartSaveBundle } from '../components/OrgChartPanel';
import { ManualReminderPayload } from '../components/ManualReminderModal';
import { WorkspaceSubTab } from '../components/WorkspaceCompactHeader';
import { ResponsiveTabStrip } from '../components/UiPrimitives';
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
  workspaceReturnOrigin: WorkspaceReturnOrigin;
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
    stayOnCurrentTab?: boolean;
  }) => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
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
  onSaveBudgetPolicy: (policy: MinistryBudgetPolicy) => void;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onOpenFinanceMode?: () => void;
  onCreateTask: (task: TaskItem) => void;
  onToggleTaskDone: (taskId: string) => void;
  onToggleTaskChecklistItem: (taskId: string, checklistItemId: string) => void;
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
  workspaceReturnOrigin,
  openCreateEventSignal,
  onOpenEventWorkspace,
  onExitEventWorkspace,
  onSelectEventInWorkspace,
  onOpenEventSwitcher,
  onOpenTask,
  onCreateEvent,
  onUpdateEvent,
  onQuickUpdateEventSpan,
  onUpdateTermHeader,
  onUpdateSnapshot,
  onSendRotationReminders,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onConvertMeetingActionToTask,
  onConvertRoleChecklistToTask,
  onSaveBudgetPolicy,
  onSaveOrgChartBundle,
  onOpenFinanceMode,
  onCreateTask,
  onToggleTaskDone,
  onToggleTaskChecklistItem,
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
  if (isWorkspaceOpen) {
    return (
      <EventWorkspaceView
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        selectedEventId={selectedEventId}
        openCreateSignal={openCreateEventSignal}
        initialSubTab={workspaceInitialSubTab}
        subTabNonce={workspaceSubTabNonce}
        backLabel={workspaceReturnOrigin === 'hub' ? '홈' : '행사 목록'}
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
        onSaveMeetingNote={onSaveMeetingNote}
        onDeleteMeetingNote={onDeleteMeetingNote}
        onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
        onConvertMeetingActionToTask={onConvertMeetingActionToTask}
        onConvertRoleChecklistToTask={onConvertRoleChecklistToTask}
        onCreateTask={onCreateTask}
        onToggleTaskDone={onToggleTaskDone}
        onToggleTaskChecklistItem={onToggleTaskChecklistItem}
        onOpenTask={(tId) => onOpenTask(tId)}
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

  return (
    <div className="space-y-2 md:space-y-4">
      <section className="bg-white px-4 py-3 md:rounded-3xl md:border md:border-[#E5E8EB] md:px-5 md:py-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-[18px] font-extrabold tracking-tight text-[#191F28] md:text-[20px]">
              행사
            </h2>
            <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
              {activeTerm.name} · {termEventsCount}건
            </span>
          </div>

          <div className="w-full sm:w-auto sm:min-w-[300px]">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="행사 보기 전환"
              value={subTab}
              onChange={onChangeSubTab}
              items={[
                {
                  id: 'list',
                  label: '행사 목록',
                  shortLabel: '목록',
                  icon: <ClipboardList className="h-3.5 w-3.5" />,
                },
                {
                  id: 'calendar',
                  label: '일정표',
                  icon: <CalendarRange className="h-3.5 w-3.5" />,
                },
                {
                  id: 'tf_apply',
                  label: 'TF 신청',
                  icon: <Users className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </div>
        </div>
      </section>

      {subTab === 'list' && (
        <AnnualPlanView
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onlyEventsMode
          onSelectEvent={(evtId) => onOpenEventWorkspace(evtId, 'tasks', 'events')}
          onOpenRoster={() => onChangeSubTab('tf_apply')}
          onCreateEvent={onCreateEvent}
          onUpdateEvent={onUpdateEvent}
          onUpdateTermHeader={onUpdateTermHeader}
          onUpdateSnapshot={onUpdateSnapshot}
          onSendRotationReminders={onSendRotationReminders}
          onSaveMeetingNote={onSaveMeetingNote}
          onDeleteMeetingNote={onDeleteMeetingNote}
          onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
          onSaveBudgetPolicy={onSaveBudgetPolicy}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onOpenFinanceMode={onOpenFinanceMode}
          onToast={onToast}
        />
      )}

      {subTab === 'calendar' && (
        <TimelineView
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          canEditEvents={canEditEvents}
          onSelectEvent={(evtId) => onOpenEventWorkspace(evtId, 'tasks', 'events')}
          onOpenTask={(tId) => onOpenTask(tId)}
          onOpenAnnualPlan={() => onChangeSubTab('list')}
          onUpdateEventSpan={onQuickUpdateEventSpan}
        />
      )}

      {subTab === 'tf_apply' && (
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
