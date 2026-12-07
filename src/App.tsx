import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  Bell,
  Calculator,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cloud,
  FileText,
  FolderKanban,
  Home,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  ActiveTab,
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
  HandoffStatus,
  MeetingActionItem,
  MeetingNote,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  RotationSchedule,
  RotationSlot,
  TaskItem,
  TfAssignmentMode,
  WorkspaceUiMode,
} from './types/domain';
import type { ActiveViewMode as FinanceViewMode } from './finance/types/finance';
import { syncOrgMokjangLeadersToFinance } from './finance/useFinanceBridge';
import { SyncManager } from './finance/utils/syncManager';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  AuthSession,
  CloudWorkspaceStatus,
  DataRepository,
  getSupabaseEnvConfig,
  PendingAccessState,
  PendingGoogleProfile,
} from './repositories/DataRepository';
import {
  GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT,
  GOOGLE_DIRECT_STATUS_CHANGED_EVENT,
  GoogleDirectMergedEventDetail,
  GoogleDirectRepository,
} from './repositories/GoogleDirectRepository';
import {
  buildMeetingNoteDocFileName,
  buildMeetingNoteDocumentHtml,
} from './utils/meetingNoteDocExporter';
import { LocalDemoRepository } from './repositories/LocalDemoRepository';
import { SupabaseRepository } from './repositories/SupabaseRepository';
import { createFileHubAdapter, FileHubAdapter } from './repositories/FileHubAdapter';
import { captureAiAccessCodeFromLocation } from './utils/unifiedApiConfig';
import {
  captureWorkspaceFolderIdFromLocation,
  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
  IS_PRODUCTION_EDITION,
} from './utils/appEdition';
import {
  DRIVE_ACCESS_ROLE_LABELS,
  NAV_LABELS,
  ROLE_TERMS,
} from './constants/terminology';
import { getEventModeColorToken } from './utils/planTagEngine';
import { buildRotationNotificationContent } from './utils/rotationEngine';
import {
  buildDefaultTermPreset,
  cloneTermStructure,
} from './presets/defaultTermPreset';
import {
  canManageEventDriveAccess,
  getMemberEffectiveCapabilities,
  getMemberStandingRoles,
  getPrimaryTfContactStandingRole,
  isAssignmentTfLead,
} from './utils/permissions';
import {
  applyTaskChecklistUpdate,
  cascadeRecalculateTaskDates,
  createId,
  getEventProgress,
  instantiateFromTemplate,
  pickDefaultWorkspaceEvent,
  resolveTaskOwnerMembers,
} from './utils/scheduleEngine';
import {
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  todayPlainDateIso,
} from './utils/temporalBridge';
import {
  DRIVE_HIERARCHY_SECTIONS,
  mergePulledMasterTables,
  syncMasterSpreadsheet,
} from './utils/sheetsSyncEngine';
import { OnboardingView } from './views/OnboardingView';
import { MyHubView } from './views/MyHubView';
import { AnnualPlanSection, AnnualPlanView } from './views/AnnualPlanView';
import { TimelineView } from './views/TimelineView';
import { EventWorkspaceView } from './views/EventWorkspaceView';
import { TfRosterView } from './views/TfRosterView';
import { NotificationsView } from './views/NotificationsView';
import { TermStudioView } from './views/TermStudioView';
import { ManualReminderPayload } from './components/ManualReminderModal';
import { PushOnboardingModal } from './components/PushOnboardingModal';
import { TaskDetailModal } from './components/TaskDetailModal';
import { usePushDevice } from './hooks/usePushDevice';
import { OrgChartSaveBundle } from './components/OrgChartPanel';
import { ModalActionBar, TdsModal } from './components/TdsModal';
import { AppModeSwitch } from './components/AppModeSwitch';
import { SimpleHomeView } from './components/SimpleHomeView';
import { TermSwitcherModal } from './components/TermSwitcherModal';
import { UnifiedMeetingsView } from './components/UnifiedMeetingsView';
import { MeetingRecorderBar } from './components/MeetingRecorderBar';
import { EmptyStateCard, MemberAvatar, RolePill } from './components/UiPrimitives';

/** 회계·결산 모드는 권한 있는 임원·회계 진입 시에만 지연 로드하여 일반 팀원 번들을 가볍게 유지 */
const FinanceWorkspaceShell = React.lazy(
  () => import('./finance/FinanceWorkspaceShell')
);

const CLOUD_SAVE_DEBOUNCE_MS = 2000;
const VISIBILITY_CHECK_THROTTLE_MS = 15_000;
const REMOTE_POLL_INTERVAL_MS = 60_000;
const MIN_FISCAL_YEAR = 2020;
const MAX_FISCAL_YEAR = 2099;
const FISCAL_YEAR_REGEX = /(20\d{2})/;
const UI_MODE_STORAGE_KEY = 'deungju_hub_ui_mode_v1';

/** 사용자가 입력창 포커스 중이거나 모달 편집 중이면 백그라운드 동기화로 화면이 덮이지 않도록 보호합니다. */
function isUserActivelyEditing(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[role="dialog"], dialog[open]')) return true;
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (active as HTMLElement).isContentEditable === true;
}

function hasMeetingNoteContentChanged(
  prev: MeetingNote,
  next: MeetingNote
): boolean {
  return (
    prev.title !== next.title ||
    prev.meetingDate !== next.meetingDate ||
    (prev.location || '') !== (next.location || '') ||
    prev.summary !== next.summary ||
    prev.body !== next.body ||
    (prev.transcript || '') !== (next.transcript || '') ||
    JSON.stringify(prev.agendaItems) !== JSON.stringify(next.agendaItems) ||
    JSON.stringify(prev.decisions) !== JSON.stringify(next.decisions) ||
    JSON.stringify(prev.actionItems) !== JSON.stringify(next.actionItems) ||
    JSON.stringify(prev.attendeeMemberIds) !==
      JSON.stringify(next.attendeeMemberIds)
  );
}

function parseFiscalYearFromTerm(term: {
  name: string;
  startDate?: string;
}): number {
  const fromName = term.name.match(FISCAL_YEAR_REGEX)?.[1];
  const fromStart = term.startDate?.slice(0, 4);
  const parsed = Number(fromName || fromStart);
  if (
    Number.isInteger(parsed) &&
    parsed >= MIN_FISCAL_YEAR &&
    parsed <= MAX_FISCAL_YEAR
  ) {
    return parsed;
  }
  return new Date().getFullYear();
}

function createRepository(): DataRepository {
  const cfg = getSupabaseEnvConfig();
  if (cfg.isConfigured) {
    return new SupabaseRepository();
  }
  if (IS_PRODUCTION_EDITION) {
    return new GoogleDirectRepository();
  }
  return new LocalDemoRepository();
}

export default function App() {
  const repoRef = useRef<DataRepository | null>(null);
  if (!repoRef.current) {
    captureWorkspaceFolderIdFromLocation();
    repoRef.current = createRepository();
  }
  const repo = repoRef.current;

  const fileHubRef = useRef<FileHubAdapter | null>(null);
  if (!fileHubRef.current) {
    fileHubRef.current = createFileHubAdapter();
  }
  const fileHub = fileHubRef.current;

  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudWorkspaceStatus | null>(
    () => repo.getCloudStatus?.() ?? null
  );
  const [pendingGoogleProfile, setPendingGoogleProfile] =
    useState<PendingGoogleProfile | null>(
      () => repo.getPendingGoogleProfile?.() ?? null
    );
  const [pendingAccessState, setPendingAccessState] =
    useState<PendingAccessState | null>(
      () => repo.getPendingAccessState?.() ?? null
    );
  const [pendingAccessCount, setPendingAccessCount] = useState<number>(
    () => repo.getPendingAccessCount?.() ?? 0
  );
  const [accessRequests, setAccessRequests] = useState<AccessRequestItem[]>([]);
  const [accessRequestsLoading, setAccessRequestsLoading] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const snapshotRef = useRef<AppSnapshot | null>(null);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cloudSaveTimerRef = useRef<number | null>(null);
  const pendingCloudSnapshotRef = useRef<AppSnapshot | null>(null);
  const lastRemoteCheckAtRef = useRef<number>(0);
  const [driveQuota, setDriveQuota] = useState<DriveQuotaInfo | null>(null);
  const [activeTermId, setActiveTermId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ActiveTab>('hub');
  const [appMode, setAppMode] = useState<'collab' | 'finance'>('collab');
  const [financeInitialView, setFinanceInitialView] =
    useState<FinanceViewMode>('ledger');
  const [annualPlanSectionReq, setAnnualPlanSectionReq] = useState<{
    section: AnnualPlanSection;
    nonce: number;
  } | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [termSwitcherOpen, setTermSwitcherOpen] = useState(false);
  const [eventSwitcherOpen, setEventSwitcherOpen] = useState(false);
  const [createEventSignal, setCreateEventSignal] = useState(0);
  const [uiMode, setUiMode] = useState<WorkspaceUiMode>(() => {
    try {
      return window.localStorage.getItem(UI_MODE_STORAGE_KEY) === 'advanced'
        ? 'advanced'
        : 'simple';
    } catch {
      return 'simple';
    }
  });
  const [headerContextSlot, setHeaderContextSlot] =
    useState<HTMLDivElement | null>(null);
  const [headerActionsSlot, setHeaderActionsSlot] =
    useState<HTMLDivElement | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const applySnapshotState = useCallback((next: AppSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const enqueueRepoOperation = useCallback(
    <T,>(operation: () => Promise<T>): Promise<T> => {
      const result = writeQueueRef.current.catch(() => undefined).then(operation);
      writeQueueRef.current = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
    []
  );

  const flushPendingCloudSave = useCallback(async (): Promise<void> => {
    if (cloudSaveTimerRef.current !== null) {
      window.clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }
    const pending = pendingCloudSnapshotRef.current;
    if (!pending) return;
    pendingCloudSnapshotRef.current = null;
    await enqueueRepoOperation(async () => {
      try {
        await repo.saveSnapshot(pending);
      } catch {
        showToast('클라우드 저장 중 오류가 발생했습니다.');
      }
    });
  }, [repo, enqueueRepoOperation, showToast]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        captureWorkspaceFolderIdFromLocation();
        const capturedCode = captureAiAccessCodeFromLocation();
        if (capturedCode) {
          showToast('부서 공용 AI 접근 코드가 자동 적용되었습니다.');
        }
        const currentSession = await repo.getCurrentSession();
        const loadedSnapshot = await repo.loadSnapshot();
        if (cancelled) return;
        applySnapshotState(loadedSnapshot);
        const defaultTerm =
          loadedSnapshot.terms.find((t) => t.isActive) || loadedSnapshot.terms[0];
        if (defaultTerm) setActiveTermId(defaultTerm.id);
        setSession(currentSession);
        setCloudStatus(repo.getCloudStatus?.() ?? null);
        setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
        setPendingAccessState(repo.getPendingAccessState?.() ?? null);
        setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [repo, applySnapshotState]);

  useEffect(() => {
    if (repo.mode !== 'google_direct') return;
    const syncStatus = () => {
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
      setPendingAccessState(repo.getPendingAccessState?.() ?? null);
      setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
    };
    const handleSnapshotMerged = (evt: Event) => {
      const detail = (evt as CustomEvent<GoogleDirectMergedEventDetail>).detail;
      if (!detail?.snapshot) return;
      if (pendingCloudSnapshotRef.current) return;
      applySnapshotState(detail.snapshot);
      showToast(
        detail.conflictedEntities > 0
          ? '동시 수정된 항목을 최신 기준으로 자동 병합해 저장했습니다.'
          : '다른 기기의 변경 사항과 자동 병합해 저장했습니다.'
      );
    };

    syncStatus();
    window.addEventListener(GOOGLE_DIRECT_STATUS_CHANGED_EVENT, syncStatus);
    window.addEventListener(
      GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT,
      handleSnapshotMerged
    );
    return () => {
      window.removeEventListener(GOOGLE_DIRECT_STATUS_CHANGED_EVENT, syncStatus);
      window.removeEventListener(
        GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT,
        handleSnapshotMerged
      );
    };
  }, [repo, applySnapshotState, showToast]);

  useEffect(() => {
    return () => {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }
      const pending = pendingCloudSnapshotRef.current;
      if (pending) {
        pendingCloudSnapshotRef.current = null;
        void repo.saveSnapshot(pending).catch(() => undefined);
      }
    };
  }, [repo]);

  useEffect(() => {
    if (repo.mode !== 'google_direct') return;
    if (!session && !pendingAccessState) return;

    const runRemoteSyncCheck = (respectThrottle: boolean) => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (
        respectThrottle &&
        now - lastRemoteCheckAtRef.current < VISIBILITY_CHECK_THROTTLE_MS
      ) {
        return;
      }
      if (pendingCloudSnapshotRef.current) return;
      if (session && isUserActivelyEditing()) return;

      lastRemoteCheckAtRef.current = now;

      void (async () => {
        try {
          if (!session && pendingAccessState && repo.refreshAccessStatus) {
            const res = await enqueueRepoOperation(() =>
              repo.refreshAccessStatus!()
            );
            setPendingAccessState(res.pendingAccess);
            setPendingAccessCount(res.pendingCount);
            setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
            setCloudStatus(repo.getCloudStatus?.() ?? null);
            if (res.session) {
              const nextSnap = await enqueueRepoOperation(() =>
                repo.loadSnapshot()
              );
              applySnapshotState(nextSnap);
              const defaultTerm =
                nextSnap.terms.find((t) => t.isActive) || nextSnap.terms[0];
              if (defaultTerm) setActiveTermId(defaultTerm.id);
              setSession(res.session);
              showToast(`${res.session.name}님, 접근 승인이 완료되어 입장했습니다.`);
            }
            return;
          }

          if (!session) return;

          const check = await repo.checkRemoteUpdate?.();
          if (check?.hasRemoteUpdate) {
            if (pendingCloudSnapshotRef.current || isUserActivelyEditing()) {
              return;
            }
            const pulled = await enqueueRepoOperation(async () =>
              repo.pullLatestFromCloud ? repo.pullLatestFromCloud() : null
            );
            if (
              pulled?.snapshot &&
              !pendingCloudSnapshotRef.current &&
              !isUserActivelyEditing()
            ) {
              applySnapshotState(pulled.snapshot);
              setCloudStatus(repo.getCloudStatus?.() ?? null);
              showToast('다른 기기의 최신 변경 사항을 반영했습니다.');
            }
          }

          setPendingAccessState(repo.getPendingAccessState?.() ?? null);
          setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
        } catch {
          // 오프라인 또는 인증 만료 시 헤더 상태 칩으로 자연 노출
        }
      })();
    };

    const handleVisibilityChange = () => runRemoteSyncCheck(true);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const pollTimerId = session
      ? window.setInterval(() => runRemoteSyncCheck(false), REMOTE_POLL_INTERVAL_MS)
      : null;

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (pollTimerId !== null) {
        window.clearInterval(pollTimerId);
      }
    };
  }, [
    repo,
    session,
    pendingAccessState,
    enqueueRepoOperation,
    applySnapshotState,
    showToast,
  ]);

  const commitSnapshot = useCallback(
    (
      updater: (prev: AppSnapshot) => AppSnapshot,
      options?: { immediate?: boolean }
    ): Promise<AppSnapshot | null> => {
      const base = snapshotRef.current;
      if (!base) return Promise.resolve(null);
      const next = updater(base);
      applySnapshotState(next);

      if (repo.mode === 'google_direct' && !options?.immediate) {
        pendingCloudSnapshotRef.current = next;
        if (cloudSaveTimerRef.current !== null) {
          window.clearTimeout(cloudSaveTimerRef.current);
        }
        cloudSaveTimerRef.current = window.setTimeout(() => {
          cloudSaveTimerRef.current = null;
          void flushPendingCloudSave();
        }, CLOUD_SAVE_DEBOUNCE_MS);
        return Promise.resolve(next);
      }

      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }
      pendingCloudSnapshotRef.current = null;

      return enqueueRepoOperation(async () => {
        try {
          await repo.saveSnapshot(next);
        } catch {
          showToast('클라우드 저장 중 오류가 발생했습니다.');
        }
        return next;
      });
    },
    [repo, showToast, applySnapshotState, enqueueRepoOperation, flushPendingCloudSave]
  );

  const activeTerm = useMemo(() => {
    if (!snapshot) return null;
    return (
      snapshot.terms.find((t) => t.id === activeTermId) ||
      snapshot.terms.find((t) => t.isActive) ||
      snapshot.terms[0] ||
      null
    );
  }, [snapshot, activeTermId]);

  const currentMember = useMemo(() => {
    if (!snapshot || !session) return null;
    return (
      snapshot.members.find((m) => m.id === session.memberId) ||
      snapshot.members[0] ||
      null
    );
  }, [snapshot, session]);

  const capabilities = useMemo(() => {
    if (!snapshot || !activeTerm || !currentMember) return null;
    return getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id);
  }, [snapshot, activeTerm, currentMember]);

  // 권한이 없는 사용자 시점으로 전환된 경우 회계·결산 모드를 즉시 종료
  useEffect(() => {
    if (appMode === 'finance' && capabilities && !capabilities.canManageFinance) {
      setAppMode('collab');
    }
  }, [appMode, capabilities]);

  const unreadCount = useMemo(() => {
    if (!snapshot || !currentMember) return 0;
    return snapshot.notificationLogs.filter(
      (n) => n.recipientMemberId === currentMember.id && !n.isRead
    ).length;
  }, [snapshot, currentMember]);

  const openTask = useMemo(
    () =>
      snapshot && openTaskId
        ? snapshot.tasks.find((t) => t.id === openTaskId) || null
        : null,
    [snapshot, openTaskId]
  );

  /** 모든 화면(알림·허브·타임라인·작업실)에서 업무 클릭 시 해당 행사의 작업실로 일원화 진입 */
  const openTaskInWorkspace = useCallback(
    (taskId: string, fallbackEventId?: string) => {
      const targetTask = snapshot?.tasks.find((t) => t.id === taskId);
      const targetEventId = targetTask?.eventId || fallbackEventId;
      if (targetEventId) {
        setSelectedEventId(targetEventId);
      }
      setActiveTab('workspace');
      setOpenTaskId(taskId);
    },
    [snapshot?.tasks]
  );

  const termEvents = useMemo(() => {
    if (!snapshot || !activeTerm) return [];
    return snapshot.events
      .filter((e) => e.termId === activeTerm.id)
      .sort((a, b) => compareIsoDates(a.startDate, b.startDate));
  }, [snapshot, activeTerm]);

  const activeWorkspaceEvent = useMemo(
    () =>
      termEvents.find((e) => e.id === selectedEventId) ||
      pickDefaultWorkspaceEvent(
        termEvents,
        snapshot?.tasks || [],
        todayPlainDateIso()
      ),
    [termEvents, selectedEventId, snapshot?.tasks]
  );

  const refreshDriveQuota = useCallback(
    async (snap: AppSnapshot) => {
      try {
        const q = await fileHub.getQuota(
          snap.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
          snap.driveFiles || []
        );
        setDriveQuota(q);
      } catch {
        // Non-blocking quota probe
      }
    },
    [fileHub]
  );

  useEffect(() => {
    if (snapshot && session) {
      void refreshDriveQuota(snapshot);
    }
  }, [snapshot?.driveFiles?.length, session?.memberId, refreshDriveQuota]);

  const handleUploadDriveFile = async (params: {
    eventId: string;
    folderId?: string;
    parentDriveFolderId?: string;
    taskId?: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }): Promise<DriveFileItem | null> => {
    if (!snapshot || !activeTerm || !currentMember) return null;
    const event = snapshot.events.find((e) => e.id === params.eventId);
    if (!event) return null;

    const result = await fileHub.uploadFile({
      workspaceId: snapshot.workspace.id,
      termId: activeTerm.id,
      termName: activeTerm.name,
      eventId: event.id,
      eventTitle: event.title,
      folderId: params.folderId,
      parentDriveFolderId: params.parentDriveFolderId,
      taskId: params.taskId,
      rootFolderName:
        snapshot.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
      file: params.file,
      sharePublic: params.sharePublic,
      uploadedByMemberId: currentMember.id,
      onProgress: params.onProgress,
      signal: params.signal,
    });

    commitSnapshot((prev) => ({
      ...prev,
      workspace: result.rootFolderUrl
        ? { ...prev.workspace, driveRootFolderUrl: result.rootFolderUrl }
        : prev.workspace,
      events:
        result.eventFolderUrl || result.eventFolderId
          ? prev.events.map((e) =>
              e.id === event.id
                ? {
                    ...e,
                    driveFolderId: result.eventFolderId || e.driveFolderId,
                    driveFolderUrl: result.eventFolderUrl || e.driveFolderUrl,
                  }
                : e
            )
          : prev.events,
      driveFiles: [result.fileItem, ...(prev.driveFiles || [])],
    }));

    showToast(
      result.fileItem.isPublicShared
        ? `"${result.fileItem.name}" 업로드 완료 (외부 링크 공유 활성화됨)`
        : `"${result.fileItem.name}" 업로드 완료`
    );
    return result.fileItem;
  };

  const handleCreateDriveSubfolder = async (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
    folderName: string;
  }): Promise<DriveFolderItem | null> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return null;
    const event = latest.events.find((e) => e.id === params.eventId);
    if (!event) return null;

    try {
      const result = await fileHub.createSubfolder({
        workspaceId: latest.workspace.id,
        termId: activeTerm.id,
        termName: activeTerm.name,
        eventId: event.id,
        eventTitle: event.title,
        rootFolderName:
          latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
        parentFolderId: params.parentFolderId,
        parentDriveFolderId: params.parentDriveFolderId,
        folderName: params.folderName,
        createdByMemberId: currentMember.id,
      });

      commitSnapshot((prev) => ({
        ...prev,
        workspace: result.rootFolderUrl
          ? { ...prev.workspace, driveRootFolderUrl: result.rootFolderUrl }
          : prev.workspace,
        events:
          result.eventFolderUrl || result.eventFolderId
            ? prev.events.map((e) =>
                e.id === event.id
                  ? {
                      ...e,
                      driveFolderId: result.eventFolderId || e.driveFolderId,
                      driveFolderUrl: result.eventFolderUrl || e.driveFolderUrl,
                    }
                  : e
              )
            : prev.events,
        driveFolders: [...(prev.driveFolders || []), result.folder],
      }));

      showToast(`"${result.folder.name}" 하위 폴더를 생성했습니다.`);
      return result.folder;
    } catch (err) {
      showToast(err instanceof Error ? err.message : '폴더 생성에 실패했습니다.');
      return null;
    }
  };

  const handleSyncDriveFolderContents = async (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
  }): Promise<void> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;
    const event = latest.events.find((e) => e.id === params.eventId);
    if (!event) return;

    try {
      const result = await fileHub.listFolderContents({
        workspaceId: latest.workspace.id,
        termId: activeTerm.id,
        termName: activeTerm.name,
        eventId: event.id,
        eventTitle: event.title,
        rootFolderName:
          latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
        parentFolderId: params.parentFolderId,
        parentDriveFolderId: params.parentDriveFolderId,
        existingFolders: latest.driveFolders || [],
        existingFiles: latest.driveFiles || [],
        fallbackUploaderMemberId: currentMember.id,
      });

      if (result.syncedFromRemote) {
        commitSnapshot((prev) => {
          const otherFolders = (prev.driveFolders || []).filter(
            (f) =>
              !(
                f.eventId === event.id &&
                (f.parentFolderId || undefined) === (params.parentFolderId || undefined)
              )
          );
          const otherFiles = (prev.driveFiles || []).filter(
            (f) =>
              !(
                f.eventId === event.id &&
                (f.folderId || undefined) === (params.parentFolderId || undefined)
              )
          );
          return {
            ...prev,
            events: prev.events.map((e) =>
              e.id === event.id
                ? {
                    ...e,
                    driveFolderId: result.eventFolderId || e.driveFolderId,
                    driveFolderUrl: result.eventFolderUrl || e.driveFolderUrl,
                  }
                : e
            ),
            driveFolders: [...otherFolders, ...result.folders],
            driveFiles: [...result.files, ...otherFiles],
          };
        });
        showToast(
          `Google Drive에서 폴더 ${result.folders.length}개 · 파일 ${result.files.length}개를 동기화했습니다.`
        );
      } else {
        showToast(
          `현재 폴더 목록을 확인했습니다. (폴더 ${result.folders.length}개 · 파일 ${result.files.length}개)`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '폴더 목록 동기화에 실패했습니다.');
    }
  };

  const handleUpdateDriveFolderPermission = async (params: {
    eventId: string;
    memberId: string;
    role: DriveFolderAccessRole;
  }): Promise<void> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;
    if (
      !canManageEventDriveAccess(latest, activeTerm.id, params.eventId, currentMember.id)
    ) {
      showToast('이 행사 폴더의 접근 권한을 변경할 권한이 없습니다.');
      return;
    }

    const event = latest.events.find((e) => e.id === params.eventId);
    const targetMember = latest.members.find((m) => m.id === params.memberId);
    if (!event || !targetMember) return;

    const existingPerm = (latest.driveFolderPermissions || []).find(
      (p) => p.eventId === params.eventId && p.memberId === params.memberId
    );

    try {
      const synced = await fileHub.syncFolderPermission({
        rootFolderName:
          latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
        termName: activeTerm.name,
        eventId: event.id,
        eventTitle: event.title,
        eventDriveFolderId: event.driveFolderId,
        memberId: targetMember.id,
        memberEmail: targetMember.email,
        role: params.role,
        existingDrivePermissionId: existingPerm?.drivePermissionId,
      });

      const nowIso = new Date().toISOString();
      commitSnapshot((prev) => {
        const rest = (prev.driveFolderPermissions || []).filter(
          (p) => !(p.eventId === params.eventId && p.memberId === params.memberId)
        );
        return {
          ...prev,
          events:
            synced.eventFolderId || synced.eventFolderUrl
              ? prev.events.map((e) =>
                  e.id === event.id
                    ? {
                        ...e,
                        driveFolderId: synced.eventFolderId || e.driveFolderId,
                        driveFolderUrl: synced.eventFolderUrl || e.driveFolderUrl,
                      }
                    : e
                )
              : prev.events,
          driveFolderPermissions: [
            ...rest,
            {
              id: existingPerm?.id || createId('dfperm'),
              workspaceId: prev.workspace.id,
              eventId: params.eventId,
              memberId: params.memberId,
              role: params.role,
              drivePermissionId: synced.drivePermissionId,
              updatedByMemberId: currentMember.id,
              updatedAt: nowIso,
            },
          ],
        };
      });

      showToast(
        `${targetMember.name}님의 폴더 접근 권한을 "${DRIVE_ACCESS_ROLE_LABELS[params.role]}"(으)로 설정했습니다.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '폴더 권한 변경에 실패했습니다.');
    }
  };

  const handleBulkUpdateDriveFolderPermissions = async (params: {
    eventId: string;
    updates: Array<{ memberId: string; role: DriveFolderAccessRole }>;
  }): Promise<void> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;
    if (
      !canManageEventDriveAccess(latest, activeTerm.id, params.eventId, currentMember.id)
    ) {
      showToast('이 행사 폴더의 접근 권한을 변경할 권한이 없습니다.');
      return;
    }
    const event = latest.events.find((e) => e.id === params.eventId);
    if (!event || params.updates.length === 0) return;

    const nowIso = new Date().toISOString();
    const results: Array<{
      memberId: string;
      role: DriveFolderAccessRole;
      drivePermissionId?: string;
    }> = [];
    let nextFolderId = event.driveFolderId;
    let nextFolderUrl = event.driveFolderUrl;

    try {
      for (const item of params.updates) {
        const targetMember = latest.members.find((m) => m.id === item.memberId);
        if (!targetMember) continue;
        const existingPerm = (latest.driveFolderPermissions || []).find(
          (p) => p.eventId === params.eventId && p.memberId === item.memberId
        );
        const synced = await fileHub.syncFolderPermission({
          rootFolderName:
            latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
          termName: activeTerm.name,
          eventId: event.id,
          eventTitle: event.title,
          eventDriveFolderId: nextFolderId,
          memberId: targetMember.id,
          memberEmail: targetMember.email,
          role: item.role,
          existingDrivePermissionId: existingPerm?.drivePermissionId,
        });
        if (synced.eventFolderId) nextFolderId = synced.eventFolderId;
        if (synced.eventFolderUrl) nextFolderUrl = synced.eventFolderUrl;
        results.push({
          memberId: item.memberId,
          role: item.role,
          drivePermissionId: synced.drivePermissionId,
        });
      }

      const updatedMemberIds = new Set(results.map((r) => r.memberId));
      commitSnapshot((prev) => {
        const existingMap = new Map(
          (prev.driveFolderPermissions || [])
            .filter((p) => p.eventId === params.eventId)
            .map((p) => [p.memberId, p])
        );
        const retained = (prev.driveFolderPermissions || []).filter(
          (p) => !(p.eventId === params.eventId && updatedMemberIds.has(p.memberId))
        );
        const upserted = results.map((r) => ({
          id: existingMap.get(r.memberId)?.id || createId('dfperm'),
          workspaceId: prev.workspace.id,
          eventId: params.eventId,
          memberId: r.memberId,
          role: r.role,
          drivePermissionId: r.drivePermissionId,
          updatedByMemberId: currentMember.id,
          updatedAt: nowIso,
        }));
        return {
          ...prev,
          events: prev.events.map((e) =>
            e.id === event.id
              ? {
                  ...e,
                  driveFolderId: nextFolderId || e.driveFolderId,
                  driveFolderUrl: nextFolderUrl || e.driveFolderUrl,
                }
              : e
          ),
          driveFolderPermissions: [...retained, ...upserted],
        };
      });

      showToast(`${results.length}명의 폴더 접근 권한을 일괄 반영했습니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '일괄 권한 변경에 실패했습니다.');
    }
  };

  const handleDownloadDriveFile = async (fileItem: DriveFileItem) => {
    try {
      await fileHub.downloadFile(fileItem);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '파일 다운로드에 실패했습니다.');
    }
  };

  const handlePreviewDriveFile = async (fileItem: DriveFileItem) => {
    try {
      await fileHub.openPreview(fileItem);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '미리보기를 열 수 없습니다.');
    }
  };

  const handleToggleDriveSharing = async (
    fileItem: DriveFileItem,
    isPublic: boolean
  ) => {
    try {
      const updated = await fileHub.setPublicSharing(fileItem, isPublic);
      commitSnapshot((prev) => ({
        ...prev,
        driveFiles: (prev.driveFiles || []).map((f) =>
          f.id === fileItem.id
            ? {
                ...f,
                isPublicShared: updated.isPublicShared,
                webViewLink: updated.webViewLink,
                downloadLink: updated.downloadLink,
              }
            : f
        ),
      }));
      showToast(
        updated.isPublicShared
          ? `"${fileItem.name}" 외부 링크 공유를 켰습니다.`
          : `"${fileItem.name}" 외부 링크 공유를 껐습니다.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '공유 설정 변경에 실패했습니다.');
    }
  };

  const handleDeleteDriveFile = async (fileItem: DriveFileItem) => {
    try {
      await fileHub.deleteFile(fileItem);
      commitSnapshot((prev) => ({
        ...prev,
        driveFiles: (prev.driveFiles || []).filter((f) => f.id !== fileItem.id),
      }));
      showToast(`"${fileItem.name}" 파일을 삭제했습니다.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '파일 삭제에 실패했습니다.');
    }
  };

  // 핸들러들
  const handleGoogleLogin = async () => {
    try {
      await repo.signInWithGoogle();
      const nextSession = await repo.getCurrentSession();
      const nextSnap = await enqueueRepoOperation(() => repo.loadSnapshot());
      applySnapshotState(nextSnap);
      const defaultTerm =
        nextSnap.terms.find((t) => t.isActive) || nextSnap.terms[0];
      if (defaultTerm && !nextSnap.terms.some((t) => t.id === activeTermId)) {
        setActiveTermId(defaultTerm.id);
      }
      setSession(nextSession);
      setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
      setPendingAccessState(repo.getPendingAccessState?.() ?? null);
      setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      if (nextSession) {
        showToast(`${nextSession.name}님으로 로그인했습니다.`);
      } else if (repo.getPendingAccessState?.()) {
        showToast('접근 요청이 접수되었습니다. 관리자 승인을 기다려 주세요.');
      } else if (repo.getPendingGoogleProfile?.()) {
        showToast('Google 인증 완료 — 초대 코드를 입력해 합류해 주세요.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Google 로그인에 실패했습니다.'
      );
      throw err;
    }
  };

  const handleJoinInvite = async (params: {
    inviteCode: string;
    name: string;
    email: string;
  }) => {
    const res = await enqueueRepoOperation(() => repo.joinWithInviteCode(params));
    if (res.ok && res.member) {
      const nextSnap = await enqueueRepoOperation(() => repo.loadSnapshot());
      applySnapshotState(nextSnap);
      const defaultTerm =
        nextSnap.terms.find((t) => t.isActive) || nextSnap.terms[0];
      if (defaultTerm && !nextSnap.terms.some((t) => t.id === activeTermId)) {
        setActiveTermId(defaultTerm.id);
      }
      setSession({
        mode: repo.mode,
        memberId: res.member.id,
        email: res.member.email,
        name: res.member.name,
      });
      setPendingGoogleProfile(null);
      setPendingAccessState(null);
      setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      showToast(`${res.member.name}님, 청년부 협업 허브에 오신 것을 환영합니다!`);
    }
    return res;
  };

  const handleDemoSwitchMember = async (memberId: string) => {
    if (!repo.switchDemoMember) return;
    const nextSession = await repo.switchDemoMember(memberId);
    setSession(nextSession);
    showToast(`${nextSession.name}님 시점으로 전환했습니다.`);
  };

  const handleSignOut = async () => {
    await flushPendingCloudSave();
    await repo.signOut();
    setSession(null);
    setPendingGoogleProfile(null);
    setPendingAccessState(null);
    setPendingAccessCount(0);
    setAccessRequests([]);
    setCloudStatus(repo.getCloudStatus?.() ?? null);
  };

  const handleSyncCloudNow = useCallback(async () => {
    if (!repo.pullLatestFromCloud) return;
    setIsSyncingCloud(true);
    try {
      await flushPendingCloudSave();
      const pulled = await enqueueRepoOperation(() => repo.pullLatestFromCloud!());
      applySnapshotState(pulled.snapshot);
      const nextSession = await repo.getCurrentSession();
      if (nextSession) setSession(nextSession);
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      showToast(
        pulled.updated
          ? '클라우드 최신 변경 사항을 반영했습니다.'
          : '이미 최신 상태입니다.'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '클라우드 동기화에 실패했습니다.'
      );
    } finally {
      setIsSyncingCloud(false);
    }
  }, [
    repo,
    flushPendingCloudSave,
    enqueueRepoOperation,
    applySnapshotState,
    showToast,
  ]);

  const handleReconnectGoogle = useCallback(async () => {
    setIsSyncingCloud(true);
    try {
      const nextSession = repo.reconnectGoogle
        ? await repo.reconnectGoogle()
        : (await repo.signInWithGoogle(), await repo.getCurrentSession());
      const nextSnap = await enqueueRepoOperation(() => repo.loadSnapshot());
      applySnapshotState(nextSnap);
      const defaultTerm =
        nextSnap.terms.find((t) => t.isActive) || nextSnap.terms[0];
      if (defaultTerm && !nextSnap.terms.some((t) => t.id === activeTermId)) {
        setActiveTermId(defaultTerm.id);
      }
      setSession(nextSession);
      setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
      setPendingAccessState(repo.getPendingAccessState?.() ?? null);
      setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      showToast(
        nextSession
          ? `${nextSession.name}님 Google 계정을 다시 연결했습니다.`
          : repo.getPendingAccessState?.()
          ? '접근 요청이 접수되었습니다. 관리자 승인을 기다려 주세요.'
          : 'Google 인증 완료 — 초대 코드로 합류해 주세요.'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Google 재연결에 실패했습니다.'
      );
    } finally {
      setIsSyncingCloud(false);
    }
  }, [repo, activeTermId, enqueueRepoOperation, applySnapshotState, showToast]);

  const handleShareWorkspaceDriveFolder = useCallback(async () => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !repo.syncWorkspaceFolderPermissions) return;
    const emails = latest.members.map((m) => m.email).filter(Boolean);
    if (emails.length === 0) {
      showToast('공유할 멤버 이메일이 없습니다.');
      return;
    }
    try {
      const res = await repo.syncWorkspaceFolderPermissions(emails);
      const skippedNote =
        res.skippedEmails.length > 0
          ? ` (제외 ${res.skippedEmails.length}건)`
          : '';
      if (res.sharedCount > 0) {
        showToast(
          `리더십 ${res.sharedCount}명에게 Drive 폴더 편집 권한을 공유했습니다.${skippedNote}`
        );
      } else {
        showToast(
          `이미 ${res.alreadySharedCount}명에게 공유되어 있습니다.${skippedNote}`
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Drive 폴더 권한 공유에 실패했습니다.'
      );
    }
  }, [repo, snapshot, showToast]);

  const getActiveFinanceMemberEmails = useCallback(
    (sourceSnapshot: AppSnapshot | null): string[] => {
      if (!sourceSnapshot) return [];
      const targetTermId =
        activeTerm?.id ||
        sourceSnapshot.terms.find((t) => t.isActive)?.id ||
        sourceSnapshot.terms[0]?.id;
      if (!targetTermId) return [];
      return sourceSnapshot.members
        .filter((m) => {
          if (!m.email?.trim()) return false;
          return getMemberEffectiveCapabilities(
            sourceSnapshot,
            targetTermId,
            m.id
          ).canManageFinance;
        })
        .map((m) => m.email.trim());
    },
    [activeTerm?.id]
  );

  const handleEnsureFinanceVault = useCallback(
    async (
      folderIdOrUrl?: string
    ): Promise<{ folderId: string; folderUrl: string } | null> => {
      if (!repo.ensureFinanceVault) return null;
      setIsSyncingCloud(true);
      try {
        await flushPendingCloudSave();
        const latest = snapshotRef.current || snapshot;
        const financeEmails = getActiveFinanceMemberEmails(latest);
        const res = await enqueueRepoOperation(() =>
          repo.ensureFinanceVault!({
            folderIdOrUrl,
            financeMemberEmails: financeEmails,
            termName: activeTerm?.name,
            revokeUnlisted: false,
          })
        );
        applySnapshotState(res.snapshot);
        setCloudStatus(repo.getCloudStatus?.() ?? null);

        const grantedCount = res.permissionResult?.grantedEmails.length ?? 0;
        const sharedSummary =
          grantedCount > 0 ? ` · 재정 권한자 ${grantedCount}명 자동 공유` : '';
        showToast(
          `재정 전용 Drive 폴더(${res.folderName})를 연결했습니다.${sharedSummary}`
        );
        return { folderId: res.folderId, folderUrl: res.folderUrl };
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : '재정 전용 Drive 폴더 연결에 실패했습니다.'
        );
        throw err;
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [
      repo,
      snapshot,
      activeTerm?.name,
      flushPendingCloudSave,
      enqueueRepoOperation,
      applySnapshotState,
      getActiveFinanceMemberEmails,
      showToast,
    ]
  );

  const handleSyncFinanceFolderPermissions = useCallback(
    async (revokeUnlisted = true) => {
      const latest = snapshotRef.current || snapshot;
      if (!latest || !repo.syncFinanceFolderPermissions) return;
      const financeEmails = getActiveFinanceMemberEmails(latest);
      if (financeEmails.length === 0) {
        showToast(
          '현재 회기에 재정 관리 권한(회장·회계)이 부여된 멤버 이메일이 없습니다.'
        );
        return;
      }
      try {
        const res = await repo.syncFinanceFolderPermissions(financeEmails, {
          revokeUnlisted,
        });
        setCloudStatus(repo.getCloudStatus?.() ?? null);
        const parts: string[] = [];
        if (res.grantedEmails.length > 0) {
          parts.push(`신규 부여 ${res.grantedEmails.length}명`);
        } else {
          parts.push(`유지 ${res.alreadyAllowedEmails.length}명`);
        }
        if (res.revokedEmails.length > 0) {
          parts.push(`비인가 회수 ${res.revokedEmails.length}명`);
        }
        if (res.skippedEmails.length > 0) {
          parts.push(`제외 ${res.skippedEmails.length}건`);
        }
        showToast(
          `${DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME} 권한 동기화 완료 (${parts.join(' · ')})`
        );
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : '재정 전용 Drive 권한 동기화에 실패했습니다.'
        );
        throw err;
      }
    },
    [repo, snapshot, getActiveFinanceMemberEmails, showToast]
  );

  const handleConnectWorkspaceFolder = useCallback(
    async (folderIdOrUrl: string) => {
      if (!repo.connectWorkspaceFolder) return;
      setIsSyncingCloud(true);
      try {
        await flushPendingCloudSave();
        const res = await enqueueRepoOperation(() =>
          repo.connectWorkspaceFolder!(folderIdOrUrl)
        );
        applySnapshotState(res.snapshot);
        const defaultTerm =
          res.snapshot.terms.find((t) => t.isActive) || res.snapshot.terms[0];
        if (defaultTerm) setActiveTermId(defaultTerm.id);
        setSession(res.session);
        setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
        setPendingAccessState(repo.getPendingAccessState?.() ?? null);
        setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
        setCloudStatus(repo.getCloudStatus?.() ?? null);
        showToast('공용 Google Drive 워크스페이스 폴더를 연결했습니다.');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '공유 폴더 연결에 실패했습니다.'
        );
        throw err;
      } finally {
        setIsSyncingCloud(false);
      }
    },
    [
      repo,
      flushPendingCloudSave,
      enqueueRepoOperation,
      applySnapshotState,
      showToast,
    ]
  );

  const handleRefreshAccessStatus = useCallback(async () => {
    if (!repo.refreshAccessStatus) return;
    setIsSyncingCloud(true);
    try {
      const res = await enqueueRepoOperation(() => repo.refreshAccessStatus!());
      setPendingAccessState(res.pendingAccess);
      setPendingAccessCount(res.pendingCount);
      setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
      setCloudStatus(repo.getCloudStatus?.() ?? null);
      if (res.session) {
        const nextSnap = await enqueueRepoOperation(() => repo.loadSnapshot());
        applySnapshotState(nextSnap);
        const defaultTerm =
          nextSnap.terms.find((t) => t.isActive) || nextSnap.terms[0];
        if (defaultTerm && !nextSnap.terms.some((t) => t.id === activeTermId)) {
          setActiveTermId(defaultTerm.id);
        }
        setSession(res.session);
        showToast(`${res.session.name}님, 접근 승인이 완료되어 입장했습니다.`);
      } else if (res.pendingAccess?.status === 'rejected') {
        showToast('접근 요청이 보류되었습니다. 임원에게 문의해 주세요.');
      } else {
        showToast('아직 승인 대기 중입니다.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '승인 상태 확인에 실패했습니다.'
      );
    } finally {
      setIsSyncingCloud(false);
    }
  }, [repo, activeTermId, enqueueRepoOperation, applySnapshotState, showToast]);

  const loadAccessRequests = useCallback(
    async (silent = false) => {
      if (!repo.listAccessRequests) return;
      setAccessRequestsLoading(true);
      try {
        const list = await repo.listAccessRequests();
        setAccessRequests(list);
        setPendingAccessCount(list.filter((r) => r.status === 'pending').length);
      } catch (err) {
        if (!silent) {
          showToast(
            err instanceof Error
              ? err.message
              : '접근 승인 목록을 불러오지 못했습니다.'
          );
        }
      } finally {
        setAccessRequestsLoading(false);
      }
    },
    [repo, showToast]
  );

  const handleRefreshAccessRequests = useCallback(async () => {
    await loadAccessRequests(false);
  }, [loadAccessRequests]);

  const handleApproveAccessRequests = useCallback(
    async (items: ApproveAccessRequestInput[]) => {
      if (!repo.approveAccessRequests || items.length === 0) return;
      setAccessRequestsLoading(true);
      try {
        await flushPendingCloudSave();
        const result = await enqueueRepoOperation(() =>
          repo.approveAccessRequests!(items)
        );
        applySnapshotState(result.snapshot);
        setAccessRequests(result.requests);
        setPendingAccessCount(
          result.requests.filter((r) => r.status === 'pending').length
        );
        setCloudStatus(repo.getCloudStatus?.() ?? null);
        const skippedNote =
          result.skippedEmails.length > 0
            ? ` (제외 ${result.skippedEmails.length}건)`
            : '';
        if (result.approvedEmails.length > 0) {
          showToast(
            `${result.approvedEmails.length}명에게 접근·드라이브 권한을 부여했습니다.${skippedNote}`
          );
        } else {
          showToast(`권한을 부여할 유효한 이메일이 없습니다.${skippedNote}`);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '접근 승인 처리에 실패했습니다.'
        );
        throw err;
      } finally {
        setAccessRequestsLoading(false);
      }
    },
    [
      repo,
      flushPendingCloudSave,
      enqueueRepoOperation,
      applySnapshotState,
      showToast,
    ]
  );

  const handleRejectAccessRequests = useCallback(
    async (emails: string[]) => {
      if (!repo.rejectAccessRequests || emails.length === 0) return;
      setAccessRequestsLoading(true);
      try {
        const nextList = await enqueueRepoOperation(() =>
          repo.rejectAccessRequests!(emails)
        );
        setAccessRequests(nextList);
        setPendingAccessCount(
          nextList.filter((r) => r.status === 'pending').length
        );
        showToast(`${emails.length}건의 접근 요청을 보류했습니다.`);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '접근 요청 보류에 실패했습니다.'
        );
        throw err;
      } finally {
        setAccessRequestsLoading(false);
      }
    },
    [repo, enqueueRepoOperation, showToast]
  );

  const handleRemoveAccessRequests = useCallback(
    async (emails: string[]) => {
      if (!repo.removeAccessRequests || emails.length === 0) return;
      setAccessRequestsLoading(true);
      try {
        const nextList = await enqueueRepoOperation(() =>
          repo.removeAccessRequests!(emails)
        );
        setAccessRequests(nextList);
        setPendingAccessCount(
          nextList.filter((r) => r.status === 'pending').length
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '요청 기록 삭제에 실패했습니다.'
        );
        throw err;
      } finally {
        setAccessRequestsLoading(false);
      }
    },
    [repo, enqueueRepoOperation, showToast]
  );

  const canManageTermForQueue = Boolean(capabilities?.canManageTerm);
  const accessQueueAutoLoadedRef = useRef(false);

  // 관리자가 맞춤 설정 탭을 열거나 대기 요청이 감지되면 접근 요청 목록 자동 로드
  useEffect(() => {
    if (repo.mode !== 'google_direct' || !session || !canManageTermForQueue) {
      accessQueueAutoLoadedRef.current = false;
      return;
    }
    if (activeTab === 'studio') {
      accessQueueAutoLoadedRef.current = true;
      void loadAccessRequests(true);
      return;
    }
    if (pendingAccessCount > 0 && !accessQueueAutoLoadedRef.current) {
      accessQueueAutoLoadedRef.current = true;
      void loadAccessRequests(true);
    }
  }, [
    repo.mode,
    session,
    canManageTermForQueue,
    activeTab,
    pendingAccessCount,
    loadAccessRequests,
  ]);

  // 관리자가 다른 창에서 복귀할 때 대기 인원 배지 자동 최신화
  useEffect(() => {
    if (repo.mode !== 'google_direct' || !session || !canManageTermForQueue) return;
    let lastCheckedAt = 0;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastCheckedAt < VISIBILITY_CHECK_THROTTLE_MS) return;
      lastCheckedAt = now;
      void loadAccessRequests(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [repo.mode, session, canManageTermForQueue, loadAccessRequests]);

  const ensuredHierarchyKeyRef = useRef<string | null>(null);
  const autoProvisionedFinanceVaultRootRef = useRef<string | null>(null);
  const canManageFinanceForDrive = Boolean(capabilities?.canManageFinance);
  const effectiveFinanceRootFolderId =
    cloudStatus?.financeRootFolderId ||
    snapshot?.workspace.financeDriveRootFolderId ||
    '';

  // 관리자(회장 등 canManageTerm && canManageFinance)가 정식 Google Direct 모드에 입장했을 때
  // 재정 전용 Drive 폴더가 아직 미개설이면 자동으로 1회 프로비저닝하고 재정 권한자에게 공유
  useEffect(() => {
    if (
      repo.mode !== 'google_direct' ||
      !session ||
      !canManageTermForQueue ||
      !canManageFinanceForDrive ||
      !cloudStatus?.rootFolderId ||
      effectiveFinanceRootFolderId ||
      !repo.ensureFinanceVault
    ) {
      if (!session) autoProvisionedFinanceVaultRootRef.current = null;
      return;
    }

    const rootKey = cloudStatus.rootFolderId;
    if (autoProvisionedFinanceVaultRootRef.current === rootKey) return;
    autoProvisionedFinanceVaultRootRef.current = rootKey;

    let cancelled = false;
    const initialFinanceEmails = getActiveFinanceMemberEmails(
      snapshotRef.current || snapshot
    );
    void enqueueRepoOperation(() =>
      repo.ensureFinanceVault!({
        financeMemberEmails: initialFinanceEmails,
        termName: activeTerm?.name,
        revokeUnlisted: false,
      })
    )
      .then((res) => {
        if (cancelled) return;
        applySnapshotState(res.snapshot);
        setCloudStatus(repo.getCloudStatus?.() ?? null);
      })
      .catch(() => {
        if (!cancelled) {
          autoProvisionedFinanceVaultRootRef.current = null;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    repo,
    session,
    canManageTermForQueue,
    canManageFinanceForDrive,
    activeTerm?.name,
    snapshot,
    cloudStatus?.rootFolderId,
    effectiveFinanceRootFolderId,
    enqueueRepoOperation,
    applySnapshotState,
    getActiveFinanceMemberEmails,
  ]);

  // 정식 Google Direct 모드에서 회기 진입·전환·생성 시 4단 표준 Drive 폴더 구조 자동 보장
  // (04_회계_결산은 재정 권한자(canManageFinance) && 재정 볼트 연결 시에만 분리 생성·Shortcut 연결)
  useEffect(() => {
    if (repo.mode !== 'google_direct' || !session || !activeTerm?.name) {
      if (!session) ensuredHierarchyKeyRef.current = null;
      return;
    }
    const termName = activeTerm.name.trim();
    if (!termName || !repo.ensureDriveHierarchy) return;

    const targetKey = `${cloudStatus?.rootFolderId || ''}:${effectiveFinanceRootFolderId}:${termName}:${canManageFinanceForDrive ? 'fin' : 'std'}`;
    const links = cloudStatus?.hierarchyLinks;
    const requiredSections = DRIVE_HIERARCHY_SECTIONS.filter(
      (sec) =>
        !sec.requiresFinanceAccess ||
        (canManageFinanceForDrive && Boolean(effectiveFinanceRootFolderId))
    );
    const alreadyReadyInStatus =
      links?.term?.name === termName &&
      requiredSections.every((sec) => Boolean(links?.[sec.code]?.id));

    if (alreadyReadyInStatus) {
      ensuredHierarchyKeyRef.current = targetKey;
      return;
    }
    if (ensuredHierarchyKeyRef.current === targetKey) return;
    ensuredHierarchyKeyRef.current = targetKey;

    let cancelled = false;
    void repo
      .ensureDriveHierarchy(termName, {
        canManageFinance: canManageFinanceForDrive,
      })
      .then((result) => {
        if (cancelled) return;
        if (!result) {
          ensuredHierarchyKeyRef.current = null;
          return;
        }
        setCloudStatus(repo.getCloudStatus?.() ?? null);
      })
      .catch(() => {
        if (!cancelled) ensuredHierarchyKeyRef.current = null;
      });

    return () => {
      cancelled = true;
    };
  }, [
    repo,
    session,
    activeTerm?.name,
    cloudStatus?.rootFolderId,
    cloudStatus?.hierarchyLinks,
    effectiveFinanceRootFolderId,
    canManageFinanceForDrive,
  ]);

  const handleResetDemo = async () => {
    if (!repo.resetDemoData) return;
    const fresh = await enqueueRepoOperation(() => repo.resetDemoData!());
    applySnapshotState(fresh);
    setActiveTermId(fresh.terms[0]?.id || '');
    const nextSession = await repo.getCurrentSession();
    setSession(nextSession);
    showToast('데모 데이터를 초기 상태로 복원했습니다.');
  };

  const handleToggleTaskDone = (taskId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const nextStatus = t.status === 'DONE' ? 'TODO' : 'DONE';
        return {
          ...t,
          status: nextStatus,
          handoffStatus:
            t.requiresHandoff && nextStatus === 'DONE'
              ? 'COMPLETED'
              : t.handoffStatus,
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
  };

  const handleToggleTaskChecklistItem = (taskId: string, itemId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const nextChecklist = t.checklist.map((c) =>
          c.id === itemId ? { ...c, done: !c.done } : c
        );
        return applyTaskChecklistUpdate(t, nextChecklist);
      }),
    }));
  };

  const handleHandoffTransition = async (
    task: TaskItem,
    nextStatus: HandoffStatus
  ) => {
    if (!snapshotRef.current || !activeTerm || !currentMember) return;

    const committed = await commitSnapshot(
      (prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === task.id
            ? {
                ...t,
                handoffStatus: nextStatus,
                status:
                  nextStatus === 'COMPLETED'
                    ? 'DONE'
                    : nextStatus === 'REQUESTED'
                    ? 'IN_PROGRESS'
                    : t.status,
                updatedAt: new Date().toISOString(),
              }
            : t
        ),
      }),
      { immediate: true }
    );
    const latest = committed || snapshotRef.current;
    if (!latest) return;
    const event = latest.events.find((e) => e.id === task.eventId);

    // 알림 대상 결정 (#5): 요청 시 → 대표 창구(회장) 단일 접수, 완료/보완요청 시 → 행사 TF장(isAssignmentTfLead)
    let recipients: string[] = [];
    let title = '';
    let body = '';

    const primaryContactRole = getPrimaryTfContactStandingRole(latest, activeTerm.id);

    if (nextStatus === 'REQUESTED') {
      if (primaryContactRole) {
        recipients = Array.from(
          new Set(
            latest.memberStandingRoles
              .filter(
                (msr) =>
                  msr.termId === activeTerm.id &&
                  msr.standingRoleId === primaryContactRole.id
              )
              .map((msr) => msr.memberId)
          )
        );
      } else {
        recipients = resolveTaskOwnerMembers(latest, activeTerm.id, task).map(
          (m) => m.id
        );
      }
      title = `[${event?.title || '행사'}] 지원 요청 도착 (${primaryContactRole?.name || '회장'} 창구)`;
      body = `${currentMember.name}님이 "${task.title}" 지원을 요청했습니다.`;
    } else {
      recipients = Array.from(
        new Set(
          latest.tfAssignments
            .filter((a) => a.eventId === task.eventId && isAssignmentTfLead(latest, a))
            .map((a) => a.memberId)
        )
      );
      title =
        nextStatus === 'COMPLETED'
          ? `[${event?.title || '행사'}] 임원 지원 완료`
          : `[${event?.title || '행사'}] 자료 보완 요청`;
      body = `${currentMember.name}님이 "${task.title}" 상태를 ${
        nextStatus === 'COMPLETED' ? '지원 완료' : '보완 필요'
      }(으)로 변경했습니다.`;
    }

    if (recipients.length > 0) {
      await enqueueRepoOperation(async () => {
        await repo.dispatchReminder({
          workspaceId: latest.workspace.id,
          termId: activeTerm.id,
          eventId: task.eventId,
          taskId: task.id,
          recipientMemberIds: recipients,
          senderMemberId: currentMember.id,
          kind: 'HANDOFF',
          title,
          body,
        });
        const refreshed = await repo.loadSnapshot();
        applySnapshotState(refreshed);
      });
    }

    showToast(
      nextStatus === 'REQUESTED'
        ? `${primaryContactRole?.name || '회장'}(임원 대표 창구)에게 지원 요청을 보냈습니다.`
        : nextStatus === 'COMPLETED'
        ? '지원 완료 처리 및 TF 알림을 보냈습니다.'
        : '보완 요청 알림을 TF에 보냈습니다.'
    );
  };

  const handleDelegateHandoff = async (
    task: TaskItem,
    delegatedStandingRoleId?: string
  ) => {
    if (!snapshot || !activeTerm || !currentMember) return;
    const nowIso = new Date().toISOString();
    const committed = await commitSnapshot(
      (prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === task.id
            ? {
                ...t,
                delegatedStandingRoleId: delegatedStandingRoleId || undefined,
                delegatedByMemberId: delegatedStandingRoleId
                  ? currentMember.id
                  : undefined,
                delegatedAt: delegatedStandingRoleId ? nowIso : undefined,
                updatedAt: nowIso,
              }
            : t
        ),
      }),
      { immediate: true }
    );
    const latest = committed || snapshotRef.current;
    if (!latest) return;

    if (!delegatedStandingRoleId) {
      showToast('회장 직접 처리로 변경했습니다.');
      return;
    }

    const delegatedRole = latest.standingRoles.find(
      (r) => r.id === delegatedStandingRoleId
    );
    const event = latest.events.find((e) => e.id === task.eventId);
    const recipients = Array.from(
      new Set(
        latest.memberStandingRoles
          .filter(
            (msr) =>
              msr.termId === activeTerm.id &&
              msr.standingRoleId === delegatedStandingRoleId
          )
          .map((msr) => msr.memberId)
      )
    );

    if (recipients.length > 0) {
      await enqueueRepoOperation(async () => {
        await repo.dispatchReminder({
          workspaceId: latest.workspace.id,
          termId: activeTerm.id,
          eventId: task.eventId,
          taskId: task.id,
          recipientMemberIds: recipients,
          senderMemberId: currentMember.id,
          kind: 'HANDOFF',
          title: `[회장 배분] [${event?.title || '행사'}] ${task.title}`,
          body: `${currentMember.name}님이 "${task.title}" 지원 요청을 ${
            delegatedRole?.name || ROLE_TERMS.standing
          }에게 배분했습니다.`,
        });
        const refreshed = await repo.loadSnapshot();
        applySnapshotState(refreshed);
      });
    }

    showToast(
      `${delegatedRole?.name || ROLE_TERMS.standing}에게 내부 배분 및 알림을 보냈습니다.`
    );
  };

  const handleQuickHandoffFromHub = (
    taskId: string,
    nextStatus: 'COMPLETED' | 'REVISION_NEEDED'
  ) => {
    const task = snapshot?.tasks.find((t) => t.id === taskId);
    if (task) {
      void handleHandoffTransition(task, nextStatus);
    }
  };

  const handleDelegateHandoffFromHub = (
    taskId: string,
    delegatedStandingRoleId?: string
  ) => {
    const task = snapshot?.tasks.find((t) => t.id === taskId);
    if (task) {
      void handleDelegateHandoff(task, delegatedStandingRoleId);
    }
  };

  const handleCreateEvent = (params: {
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
  }) => {
    if (!snapshot || !activeTerm || !currentMember) return;
    const operationMode: EventOperationMode = params.operationMode || 'TF_LED';
    const isExecOnly = operationMode === 'EXEC_ONLY';

    const newEvent: EventItem = {
      id: createId('evt'),
      termId: activeTerm.id,
      title: params.title,
      description: params.description,
      location: params.location,
      colorToken: getEventModeColorToken(operationMode),
      startDate: params.startDate,
      endDate: params.endDate,
      prepLeadDays: params.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS,
      postSettleDays: params.postSettleDays ?? DEFAULT_EVENT_POST_DAYS,
      operationMode,
      isRecruitingTf: isExecOnly ? false : params.isRecruitingTf,
      advisoryTfCapacity: isExecOnly ? undefined : params.advisoryTfCapacity,
      customTfRoleSuggestions:
        !isExecOnly && params.customTfRoleSuggestions && params.customTfRoleSuggestions.length > 0
          ? params.customTfRoleSuggestions
          : undefined,
      planMeta: params.planMeta,
      status: 'PLANNING',
      createdByMemberId: currentMember.id,
      createdAt: new Date().toISOString(),
    };

    const template =
      !isExecOnly && params.templateId
        ? snapshot.eventTemplates.find((t) => t.id === params.templateId)
        : undefined;
    const fallbackPhase =
      snapshot.phases.find((p) => p.termId === activeTerm.id)?.id || '';
    const instantiated = template
      ? instantiateFromTemplate(newEvent, template, fallbackPhase)
      : { tasks: [], rules: [] };

    commitSnapshot((prev) => ({
      ...prev,
      events: [...prev.events, newEvent],
      tasks: [...prev.tasks, ...instantiated.tasks],
      notificationRules: [...prev.notificationRules, ...instantiated.rules],
    }));

    setSelectedEventId(newEvent.id);
    if (!params.stayOnCurrentTab) {
      setActiveTab('workspace');
    }
    showToast(
      template
        ? `"${newEvent.title}" 행사와 표준 업무 ${instantiated.tasks.length}건을 생성했습니다.`
        : isExecOnly
        ? `"${newEvent.title}" 임원 주관 행사를 등록했습니다.`
        : `"${newEvent.title}" 행사를 생성했습니다.`
    );
  };

  const handleUpdateTermPlanHeader = (
    termId: string,
    patch: { themeTitle: string; annualGoal: string; planAuthorLabel: string }
  ) => {
    commitSnapshot((prev) => ({
      ...prev,
      terms: prev.terms.map((t) => (t.id === termId ? { ...t, ...patch } : t)),
    }));
    showToast('연간계획안 표어와 목표를 저장했습니다.');
  };

  const handleUpdateEvent = (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => {
    const normalizedEvent: EventItem = {
      ...updated,
      colorToken: getEventModeColorToken(updated),
    };
    commitSnapshot(
      (prev) => {
        const old = prev.events.find((e) => e.id === normalizedEvent.id);
        const dateChanged = old && old.startDate !== normalizedEvent.startDate;
        return {
          ...prev,
          events: prev.events.map((e) =>
            e.id === normalizedEvent.id ? normalizedEvent : e
          ),
          tasks:
            cascadeTaskDates && dateChanged
              ? cascadeRecalculateTaskDates(
                  prev.tasks,
                  normalizedEvent.id,
                  normalizedEvent.startDate
                )
              : prev.tasks,
        };
      },
      { immediate: Boolean(pushPayload && pushPayload.recipientMemberIds.length > 0) }
    );

    const latest = snapshotRef.current || snapshot;
    if (
      pushPayload &&
      pushPayload.recipientMemberIds.length > 0 &&
      latest &&
      activeTerm &&
      currentMember
    ) {
      void enqueueRepoOperation(async () => {
        const res = await repo.dispatchReminder({
          workspaceId: latest.workspace.id,
          termId: activeTerm.id,
          eventId: normalizedEvent.id,
          recipientMemberIds: pushPayload.recipientMemberIds,
          senderMemberId: currentMember.id,
          kind: 'PLAN_UPDATE',
          title: pushPayload.title,
          body: pushPayload.body,
        });
        const refreshed = await repo.loadSnapshot();
        applySnapshotState(refreshed);
        const pushSuffix =
          typeof res.pushDeliveredDevices === 'number' &&
          res.pushDeliveredDevices > 0
            ? ` (기기 푸시 ${res.pushDeliveredDevices}대 전송)`
            : '';
        showToast(
          `변경 내용을 저장하고 ${res.sentCount}명에게 알림을 발송했습니다.${pushSuffix}`
        );
      });
      return;
    }

    showToast(
      cascadeTaskDates
        ? '행사 일정과 하위 상대 일정(D-N)을 자동 업데이트했습니다.'
        : '행사 정보를 저장했습니다.'
    );
  };

  const handleQuickUpdateEventSpan = (
    eventId: string,
    prepLeadDays: number,
    postSettleDays: number
  ) => {
    commitSnapshot((prev) => ({
      ...prev,
      events: prev.events.map((e) =>
        e.id === eventId
          ? { ...e, prepLeadDays, postSettleDays }
          : e
      ),
    }));
  };

  const handleSaveMeetingNote = (note: MeetingNote) => {
    const prevSnapshot = snapshotRef.current;
    const existingNote = (prevSnapshot?.meetingNotes || []).find(
      (n) => n.id === note.id
    );
    const isUpdate = Boolean(existingNote);
    const shouldRefreshLinkedDriveDoc = Boolean(
      existingNote &&
        existingNote.documentDriveFileId &&
        note.documentDriveFileId === existingNote.documentDriveFileId &&
        fileHub.mode === 'google_drive' &&
        hasMeetingNoteContentChanged(existingNote, note)
    );

    commitSnapshot((prev) => {
      const existing = prev.meetingNotes || [];
      const nextNotes = existing.some((n) => n.id === note.id)
        ? existing.map((n) => (n.id === note.id ? note : n))
        : [note, ...existing];
      return {
        ...prev,
        meetingNotes: nextNotes,
      };
    });

    if (shouldRefreshLinkedDriveDoc) {
      const latest = snapshotRef.current || snapshot;
      const term =
        latest?.terms.find((t) => t.id === note.termId) || activeTerm;
      if (latest && term) {
        const targetEvent = note.eventId
          ? latest.events.find((ev) => ev.id === note.eventId)
          : undefined;
        const htmlContent = buildMeetingNoteDocumentHtml(
          note,
          latest,
          term,
          targetEvent
        );
        const fileName = buildMeetingNoteDocFileName(note);
        void handleCreateMeetingDocOnDrive(note, htmlContent, fileName)
          .then((updated) => {
            if (updated) {
              showToast('회의록과 연결된 Google Docs 문서를 최신화했습니다.');
            }
          })
          .catch(() => {
            showToast('회의록은 저장되었으나 Drive 문서 자동 갱신에 실패했습니다.');
          });
        return;
      }
    }

    showToast(isUpdate ? '회의록을 수정했습니다.' : '새 회의록을 저장했습니다.');
  };

  const handleDeleteMeetingNote = (noteId: string) => {
    const targetNote = (snapshotRef.current?.meetingNotes || []).find(
      (n) => n.id === noteId
    );
    const linkedDriveIds = Array.from(
      new Set(
        [
          targetNote?.documentDriveFileId,
          targetNote?.audioDriveFileId,
          ...(targetNote?.audioFiles || []).map((att) => att.driveFileId),
        ].filter((id): id is string => Boolean(id && id.trim()))
      )
    );

    commitSnapshot((prev) => ({
      ...prev,
      meetingNotes: (prev.meetingNotes || []).filter((n) => n.id !== noteId),
      driveFiles:
        linkedDriveIds.length > 0
          ? (prev.driveFiles || []).filter(
              (df) => !linkedDriveIds.includes(df.driveFileId)
            )
          : prev.driveFiles,
    }));

    if (linkedDriveIds.length > 0) {
      void Promise.allSettled(
        linkedDriveIds.map((driveId) => fileHub.trashDriveFileById(driveId))
      ).then((results) => {
        const trashedCount = results.filter(
          (r) => r.status === 'fulfilled' && r.value
        ).length;
        showToast(
          trashedCount > 0
            ? '회의록과 연결된 Google Drive 파일을 휴지통으로 이동했습니다.'
            : '회의록을 삭제했습니다.'
        );
      });
      return;
    }

    showToast('회의록을 삭제했습니다.');
  };

  const handleCreateMeetingDocOnDrive = async (
    note: MeetingNote,
    htmlContent: string,
    fileName: string
  ) => {
    const latest = snapshotRef.current || snapshot;
    const term =
      latest?.terms.find((t) => t.id === note.termId) || activeTerm;
    if (!latest || !term) return null;
    const targetEvent = note.eventId
      ? latest.events.find((ev) => ev.id === note.eventId)
      : undefined;
    const rootFolderName =
      latest.workspace.driveRootFolderName || '등주교회 청년부 행사 협업 허브';
    return fileHub.createMeetingDocumentOnDrive({
      rootFolderName,
      termName: term.name,
      scope: note.scope,
      eventTitle: targetEvent?.title,
      fileName,
      htmlContent,
      existingDriveFileId: note.documentDriveFileId,
    });
  };

  const handleSaveBudgetPolicy = (policy: MinistryBudgetPolicy) => {
    commitSnapshot((prev) => ({
      ...prev,
      ministryBudgetPolicy: policy,
    }));
    showToast('목장 사역비 집행규정을 저장했습니다.');
  };

  const handleSaveOrgChartBundle = (bundle: OrgChartSaveBundle) => {
    const latest = snapshotRef.current || snapshot;
    const mergedMembers = [
      ...(latest?.members || []),
      ...bundle.addedMembers.filter(
        (added) => !(latest?.members || []).some((m) => m.id === added.id)
      ),
    ];

    commitSnapshot((prev) => ({
      ...prev,
      members: [
        ...prev.members,
        ...bundle.addedMembers.filter(
          (added) => !prev.members.some((m) => m.id === added.id)
        ),
      ],
      standingRoles: bundle.standingRoles,
      memberStandingRoles: bundle.memberStandingRoles,
      orgChart: bundle.orgChart,
    }));

    syncOrgMokjangLeadersToFinance(bundle.orgChart, mergedMembers);
    showToast('청년부 조직도·임원·목장 배정을 저장했습니다.');
  };

  const handleOpenBudgetStatusTab = useCallback(() => {
    setAnnualPlanSectionReq({ section: 'budget', nonce: Date.now() });
    setActiveTab('annual_plan');
  }, []);

  const handleOpenOrgChartTab = useCallback(() => {
    setAnnualPlanSectionReq({ section: 'org', nonce: Date.now() });
    setActiveTab('annual_plan');
  }, []);

  const handleOpenFinanceMode = useCallback(
    (initialView: FinanceViewMode = 'ledger') => {
      if (!capabilities?.canManageFinance) {
        showToast('회계·결산 모드는 권한이 부여된 임원·회계만 이용할 수 있습니다.');
        return;
      }
      setFinanceInitialView(initialView);
      setAppMode('finance');
    },
    [capabilities, showToast]
  );

  const handleConvertMeetingActionToTask = (
    noteId: string,
    actionItem: MeetingActionItem
  ) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;
    const note = (latest.meetingNotes || []).find((n) => n.id === noteId);
    if (!note || !note.eventId) return;
    const event = latest.events.find((e) => e.id === note.eventId);
    if (!event) return;

    const firstPhase = latest.phases
      .filter((p) => p.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const firstTfRole = latest.tfRoles
      .filter((r) => r.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];

    const dueDate =
      actionItem.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(actionItem.dueDate)
        ? actionItem.dueDate
        : event.startDate;
    const nowIso = new Date().toISOString();
    const newTaskId = createId('task');
    const eventTaskCount = latest.tasks.filter((t) => t.eventId === event.id).length;

    const newTask: TaskItem = {
      id: newTaskId,
      eventId: event.id,
      phaseId: firstPhase?.id || '',
      title: actionItem.text,
      description: `[TF 회의록 연동] ${note.title} (${note.meetingDate})`,
      ownerKind: actionItem.ownerMemberId ? 'INDIVIDUAL' : 'TF_ROLE',
      assigneeMemberId: actionItem.ownerMemberId,
      assigneeMemberIds: actionItem.ownerMemberId
        ? [actionItem.ownerMemberId]
        : undefined,
      targetTfRoleId: actionItem.ownerMemberId ? undefined : firstTfRole?.id,
      offsetDaysFromEvent: diffCalendarDays(event.startDate, dueDate),
      dueDate,
      isDatePinned: false,
      status: actionItem.done ? 'DONE' : 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [],
      attachments: [],
      sortOrder: eventTaskCount + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    commitSnapshot((prev) => ({
      ...prev,
      tasks: [...prev.tasks, newTask],
      meetingNotes: (prev.meetingNotes || []).map((n) =>
        n.id === noteId
          ? {
              ...n,
              actionItems: n.actionItems.map((a) =>
                a.id === actionItem.id
                  ? { ...a, convertedTaskId: newTaskId }
                  : a
              ),
              updatedAt: nowIso,
            }
          : n
      ),
    }));
    showToast(`"${actionItem.text}" 항목을 행사 업무 스텝으로 등록했습니다.`);
  };

  const handleSyncMasterSheet = async (direction: 'push' | 'pull') => {
    await flushPendingCloudSave();
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;

    try {
      const result = await syncMasterSpreadsheet({
        direction,
        snapshot: latest,
        activeTerm,
      });

      if (direction === 'pull' && result.pulledTables) {
        const merged = mergePulledMasterTables(latest, result.pulledTables);
        await commitSnapshot((prev) => {
          const mergedLatest = mergePulledMasterTables(prev, result.pulledTables!);
          return {
            ...mergedLatest.nextSnapshot,
            terms: mergedLatest.nextSnapshot.terms.map((t) =>
              t.id === activeTerm.id
                ? {
                    ...t,
                    masterSheetId: result.spreadsheetId,
                    masterSheetUrl: result.spreadsheetUrl,
                    lastSheetSyncAt: result.syncedAt,
                  }
                : t
            ),
          };
        });
        showToast(
          result.mode === 'local_demo'
            ? `마스터 시트 동기화 완료 (데모 · ${merged.updatedCount}건)`
            : `Google Sheets 변경 사항 ${merged.updatedCount}건을 반영했습니다.`
        );
        return;
      }

      await commitSnapshot((prev) => ({
        ...prev,
        terms: prev.terms.map((t) =>
          t.id === activeTerm.id
            ? {
                ...t,
                masterSheetId: result.spreadsheetId,
                masterSheetUrl: result.spreadsheetUrl,
                lastSheetSyncAt: result.syncedAt,
              }
            : t
        ),
      }));
      showToast(
        result.mode === 'local_demo'
          ? '마스터 시트 내보내기 완료 (데모)'
          : '마스터 Google Sheets에 최신 데이터를 반영했습니다.'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Google Sheets 동기화에 실패했습니다.'
      );
    }
  };

  const handleAssignTf = (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => {
    const cleanCustomLabel = params.customRoleLabel?.trim() || undefined;
    commitSnapshot((prev) => {
      const existing = prev.tfAssignments.find(
        (a) => a.eventId === params.eventId && a.memberId === params.memberId
      );
      if (existing) {
        return {
          ...prev,
          tfAssignments: prev.tfAssignments.map((a) =>
            a.id === existing.id
              ? {
                  ...a,
                  tfRoleId: params.tfRoleId,
                  customRoleLabel: cleanCustomLabel,
                  isTfLead:
                    typeof params.isTfLead === 'boolean'
                      ? params.isTfLead
                      : a.isTfLead,
                  assignedByMode: params.mode,
                }
              : a
          ),
        };
      }
      return {
        ...prev,
        tfAssignments: [
          ...prev.tfAssignments,
          {
            id: createId('tfa'),
            eventId: params.eventId,
            memberId: params.memberId,
            tfRoleId: params.tfRoleId,
            customRoleLabel: cleanCustomLabel,
            isTfLead: params.isTfLead,
            assignedByMode: params.mode,
            joinedAt: new Date().toISOString(),
          },
        ],
      };
    });
    showToast('TF 참여 역할을 저장했습니다.');
  };

  const handleRemoveTf = (eventId: string, memberId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      tfAssignments: prev.tfAssignments.filter(
        (a) => !(a.eventId === eventId && a.memberId === memberId)
      ),
    }));
    showToast('TF 참여를 해제했습니다.');
  };

  const handleSendManualReminder = async (params: ManualReminderPayload) => {
    if (!snapshot || !activeTerm || !currentMember) return;
    if (params.recipientMemberIds.length === 0) {
      showToast('알림을 받을 회원을 1명 이상 선택해 주세요.');
      return;
    }
    await flushPendingCloudSave();
    const res = await enqueueRepoOperation(async () => {
      const dispatchRes = await repo.dispatchReminder({
        workspaceId: snapshot.workspace.id,
        termId: activeTerm.id,
        eventId: params.eventId,
        taskId: params.taskId,
        recipientMemberIds: params.recipientMemberIds,
        senderMemberId: currentMember.id,
        kind: 'MANUAL_REMINDER',
        title: params.title,
        body: params.body,
      });
      const refreshed = await repo.loadSnapshot();
      applySnapshotState(refreshed);
      return dispatchRes;
    });
    if (
      typeof res.pushDeliveredDevices === 'number' &&
      res.pushDeliveredDevices > 0
    ) {
      showToast(
        `${res.sentCount}명에게 알림을 보냈습니다 (기기 푸시 ${res.pushDeliveredDevices}대 전송).`
      );
    } else if (repo.mode === 'google_direct' && res.pushConfigured === true) {
      showToast(
        `${res.sentCount}명에게 앱 내 알림을 보냈습니다 (수신자 푸시 기기 미등록).`
      );
    } else {
      showToast(`${res.sentCount}명에게 알림을 보냈습니다.`);
    }
  };

  const handleSendSelfTestPush = useCallback(async (): Promise<boolean> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return false;
    if (repo.mode !== 'google_direct') return false;
    try {
      const res = await enqueueRepoOperation(() =>
        repo.dispatchReminder({
          workspaceId: latest.workspace.id,
          termId: activeTerm.id,
          recipientMemberIds: [currentMember.id],
          senderMemberId: currentMember.id,
          kind: 'MANUAL_REMINDER',
          title: '청년부 협업 허브 푸시 테스트',
          body: `${currentMember.name}님의 기기로 배너 푸시 알림이 정상 도착했습니다.`,
        })
      );
      const refreshed = await enqueueRepoOperation(() => repo.loadSnapshot());
      applySnapshotState(refreshed);
      return Boolean(res.pushDeliveredDevices && res.pushDeliveredDevices > 0);
    } catch {
      return false;
    }
  }, [snapshot, activeTerm, currentMember, repo, enqueueRepoOperation, applySnapshotState]);

  // 웹 푸시 기기 등록 단일 상태(SSOT) — 로그인 시 자동 동기화 + 알림 탭 + 접속 필수 모달 공용
  const currentMemberId = currentMember?.id ?? null;
  const handleSavePushSubscription = useCallback(
    async (sub?: PushSubscriptionJSON) => {
      if (!currentMemberId) return;
      if (sub) {
        await enqueueRepoOperation(() =>
          repo.savePushSubscription(currentMemberId, sub)
        );
      }
      await commitSnapshot((prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.id === currentMemberId ? { ...m, pushEnabled: true } : m
        ),
      }));
    },
    [currentMemberId, enqueueRepoOperation, repo, commitSnapshot]
  );

  const handleSilentSyncPushSubscription = useCallback(
    async (memberId: string, sub: PushSubscriptionJSON) => {
      await enqueueRepoOperation(async () => {
        await repo.savePushSubscription(memberId, sub);
        const refreshed = await repo.loadSnapshot();
        if (!pendingCloudSnapshotRef.current) {
          applySnapshotState(refreshed);
        }
      });
    },
    [enqueueRepoOperation, repo, applySnapshotState]
  );

  const pushDevice = usePushDevice({
    repositoryMode: repo.mode,
    memberId: session?.memberId && currentMemberId ? currentMemberId : null,
    onSaveSubscription: handleSavePushSubscription,
    onSilentSyncSubscription: handleSilentSyncPushSubscription,
  });

  // 이번 접속 동안만 닫힘 유지(영구 저장 X) — 미등록 기기는 접속할 때마다 매번 안내
  const [pushOnboardingDismissedThisVisit, setPushOnboardingDismissedThisVisit] =
    useState(false);

  useEffect(() => {
    setPushOnboardingDismissedThisVisit(false);
  }, [currentMemberId]);

  const needsPushSetup =
    pushDevice.iosNonStandalone ||
    pushDevice.pushStatus.permission === 'denied' ||
    (pushDevice.pushStatus.supported && !pushDevice.isDevicePushConnected);

  const shouldOpenPushOnboarding =
    repo.mode !== 'local_demo' &&
    Boolean(session && currentMember) &&
    pushDevice.hasChecked &&
    needsPushSetup &&
    !pushOnboardingDismissedThisVisit;

  // 푸시 배너 클릭 딥링크(?eventId=...&taskId=... 또는 ?tab=notifications) 처리
  const handledDeepLinkRef = useRef(false);
  useEffect(() => {
    if (handledDeepLinkRef.current || !session || !snapshot) return;
    handledDeepLinkRef.current = true;
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const deepEventId = url.searchParams.get('eventId');
      const deepTaskId = url.searchParams.get('taskId');
      const deepTab = url.searchParams.get('tab');

      if (!deepEventId && !deepTaskId && !deepTab) return;

      if (deepTaskId && snapshot.tasks.some((t) => t.id === deepTaskId)) {
        openTaskInWorkspace(deepTaskId, deepEventId || undefined);
      } else if (deepEventId && snapshot.events.some((e) => e.id === deepEventId)) {
        setSelectedEventId(deepEventId);
        setActiveTab('workspace');
      } else if (deepTab === 'notifications') {
        setActiveTab('notifications');
      }

      url.searchParams.delete('eventId');
      url.searchParams.delete('taskId');
      url.searchParams.delete('tab');
      const cleanedSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${cleanedSearch ? `?${cleanedSearch}` : ''}${url.hash}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // URL 파싱 실패 무시
    }
  }, [session, snapshot, openTaskInWorkspace]);

  // 이미 열린 앱 창에서 푸시 배너 클릭 시(SW postMessage) SPA 재로딩 없이 즉시 이동
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !session?.memberId
    ) {
      return;
    }
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; eventId?: string; taskId?: string; url?: string }
        | undefined;
      if (!data || data.type !== 'PUSH_NAVIGATE') return;
      const latest = snapshotRef.current;
      if (!latest) return;
      setAppMode('collab');
      if (data.taskId && latest.tasks.some((t) => t.id === data.taskId)) {
        openTaskInWorkspace(data.taskId, data.eventId);
        return;
      }
      if (data.eventId && latest.events.some((e) => e.id === data.eventId)) {
        setSelectedEventId(data.eventId);
        setActiveTab('workspace');
        return;
      }
      setActiveTab('notifications');
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [session?.memberId, openTaskInWorkspace]);

  const handleSendRotationReminders = async (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;

    const payloads = slots
      .map((slot) =>
        buildRotationNotificationContent(schedule, slot, latest.members)
      )
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (payloads.length === 0) {
      showToast('알림을 받을 리더 또는 전달 목자가 지정되지 않았습니다.');
      return;
    }

    let directCount = 0;
    let relayCount = 0;

    await flushPendingCloudSave();
    await enqueueRepoOperation(async () => {
      for (const item of payloads) {
        await repo.dispatchReminder({
          workspaceId: latest.workspace.id,
          termId: activeTerm.id,
          recipientMemberIds: [item.recipientMemberId],
          senderMemberId: currentMember.id,
          kind: 'MANUAL_REMINDER',
          title: item.title,
          body: item.body,
        });
        if (item.viaLeaderRelay) relayCount += 1;
        else directCount += 1;
      }
      const refreshed = await repo.loadSnapshot();
      applySnapshotState(refreshed);
    });

    const summary =
      relayCount > 0 && directCount > 0
        ? `리더 ${directCount}건 · 목자 전달 ${relayCount}건의 순번 알림을 보냈습니다.`
        : relayCount > 0
        ? `목원 담당 순서 ${relayCount}건을 해당 목자에게 전달 알림으로 보냈습니다.`
        : `${directCount}건의 순번 사전 알림을 보냈습니다.`;
    showToast(summary);
  };

  const handleCreateNewTerm = (params: {
    name: string;
    startDate: string;
    endDate: string;
    advisoryTfCount: number;
    cloneFromTermId?: string;
  }) => {
    if (!snapshot) return;
    const newTermId = createId('term');
    const bundle = params.cloneFromTermId
      ? cloneTermStructure(snapshot, params.cloneFromTermId, newTermId)
      : buildDefaultTermPreset(newTermId);

    commitSnapshot((prev) => {
      // 새 회기 생성자는 자동으로 구조 관리 권한 직책에 연결해 잠김 방지
      const adminRole = bundle.standingRoles.find((r) => r.capabilities.canManageTerm);
      const extraMsr =
        adminRole && currentMember
          ? [
              {
                id: createId('msr'),
                termId: newTermId,
                memberId: currentMember.id,
                standingRoleId: adminRole.id,
              },
            ]
          : [];

      return {
        ...prev,
        terms: [
          ...prev.terms.map((t) => ({ ...t, isActive: false })),
          {
            id: newTermId,
            workspaceId: prev.workspace.id,
            name: params.name,
            startDate: params.startDate,
            endDate: params.endDate,
            advisoryTfCount: params.advisoryTfCount,
            isActive: true,
          },
        ],
        standingRoles: [...prev.standingRoles, ...bundle.standingRoles],
        tfRoles: [...prev.tfRoles, ...bundle.tfRoles],
        phases: [...prev.phases, ...bundle.phases],
        eventTemplates: [...prev.eventTemplates, ...bundle.eventTemplates],
        memberStandingRoles: [...prev.memberStandingRoles, ...extraMsr],
      };
    });
    setActiveTermId(newTermId);
    const createdFy = parseFiscalYearFromTerm({
      name: params.name,
      startDate: params.startDate,
    });
    SyncManager.saveActiveFiscalYear(createdFy);
    SyncManager.registerFiscalYear(createdFy);
    showToast(`"${params.name}" 회기를 생성하고 전환했습니다. (회계 ${createdFy}년 연동)`);
  };

  const handleSwitchTerm = (termId: string) => {
    setActiveTermId(termId);
    const targetTerm = snapshotRef.current?.terms.find((t) => t.id === termId);
    if (targetTerm) {
      const fy = parseFiscalYearFromTerm(targetTerm);
      SyncManager.saveActiveFiscalYear(fy);
      SyncManager.registerFiscalYear(fy);
      showToast(`${targetTerm.name}(으)로 전환했습니다. (회계 ${fy}년 연동)`);
    } else {
      showToast('회기를 전환했습니다.');
    }
  };

  const handleChangeUiMode = (nextMode: WorkspaceUiMode) => {
    setUiMode(nextMode);
    try {
      window.localStorage.setItem(UI_MODE_STORAGE_KEY, nextMode);
    } catch {
      // ignore storage quota errors
    }
    if (nextMode === 'simple') {
      const isSimpleCoreTab =
        activeTab === 'hub' ||
        activeTab === 'timeline' ||
        (activeTab === 'annual_plan' && annualPlanSectionReq?.section === 'meetings');
      if (!isSimpleCoreTab) {
        setActiveTab('hub');
      }
      showToast('간편(입문자) 모드로 전환했습니다.');
    } else {
      showToast('고도화 모드(전체 기능)를 켰습니다.');
    }
  };

  const handleOpenMeetingsTab = () => {
    setAnnualPlanSectionReq({ section: 'meetings', nonce: Date.now() });
    setActiveTab('annual_plan');
  };

  if (loading || !snapshot || !activeTerm) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#F2F4F6] px-4">
        <div className="inline-flex items-center gap-2.5 rounded-2xl bg-white px-5 py-3.5 text-[14px] font-bold text-[#4E5968] shadow-xs">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#3182F6] text-white">
            <Layers className="h-4 w-4 animate-pulse" />
          </span>
          <span className="whitespace-nowrap">불러오는 중</span>
        </div>
      </div>
    );
  }

  if (!session || !currentMember || !capabilities) {
    return (
      <OnboardingView
        mode={repo.mode}
        snapshot={snapshot}
        activeTermId={activeTerm.id}
        pendingGoogleProfile={pendingGoogleProfile}
        pendingAccessState={pendingAccessState}
        onGoogleLogin={handleGoogleLogin}
        onJoinInvite={handleJoinInvite}
        onRefreshAccessStatus={
          repo.mode === 'google_direct' ? handleRefreshAccessStatus : undefined
        }
        onSignOutGoogle={
          repo.mode === 'google_direct' ? handleSignOut : undefined
        }
        onDemoEnterAsMember={
          repo.mode === 'local_demo' ? handleDemoSwitchMember : undefined
        }
      />
    );
  }

  const canSwitchWorkspaceMode = capabilities.canManageFinance;
  const financeRoleLabel =
    capabilities.standingRoles.map((r) => r.name).join(' · ') || '회계 권한';
  const isFinanceMode = appMode === 'finance' && canSwitchWorkspaceMode;

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{
      id: ActiveTab;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
    }>;
  }> = [
    {
      groupLabel: NAV_LABELS.hub.group,
      items: [
        { id: 'hub', label: NAV_LABELS.hub.full, icon: Home },
        {
          id: 'notifications',
          label: NAV_LABELS.notifications.full,
          icon: Bell,
          badge: unreadCount,
        },
      ],
    },
    {
      groupLabel: NAV_LABELS.annual_plan.group,
      items: [
        { id: 'annual_plan', label: NAV_LABELS.annual_plan.full, icon: ClipboardList },
        { id: 'timeline', label: NAV_LABELS.timeline.full, icon: CalendarRange },
        { id: 'workspace', label: NAV_LABELS.workspace.full, icon: FolderKanban },
        { id: 'roster', label: NAV_LABELS.roster.full, icon: Users },
      ],
    },
    ...(capabilities.canManageTerm
      ? [
          {
            groupLabel: NAV_LABELS.studio.group,
            items: [
              {
                id: 'studio' as const,
                label: NAV_LABELS.studio.full,
                icon: Sliders,
                badge: pendingAccessCount > 0 ? pendingAccessCount : undefined,
              },
            ],
          },
        ]
      : []),
  ];

  const mobileNavItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'hub', label: NAV_LABELS.hub.compact, icon: Home },
    { id: 'annual_plan', label: NAV_LABELS.annual_plan.compact, icon: ClipboardList },
    { id: 'timeline', label: NAV_LABELS.timeline.compact, icon: CalendarRange },
    { id: 'workspace', label: NAV_LABELS.workspace.compact, icon: FolderKanban },
    { id: 'roster', label: NAV_LABELS.roster.compact, icon: Users },
  ];

  const todayIso = todayPlainDateIso();
  const myTermTfCount = snapshot.tfAssignments.filter(
    (a) =>
      a.memberId === currentMember.id &&
      snapshot.events.some((e) => e.id === a.eventId && e.termId === activeTerm.id)
  ).length;

  const isSecondaryMobilePage =
    activeTab === 'notifications' || activeTab === 'studio';

  const isSimpleMode = uiMode === 'simple';
  const isSimpleMeetingsActive =
    activeTab === 'annual_plan' && annualPlanSectionReq?.section === 'meetings';
  const isSimpleDrillDown =
    isSimpleMode &&
    activeTab !== 'hub' &&
    activeTab !== 'timeline' &&
    !isSimpleMeetingsActive;

  const activeTermYearShort = parseFiscalYearFromTerm(activeTerm);
  const renderTermSwitcherButton = () => (
    <button
      type="button"
      onClick={() => setTermSwitcherOpen(true)}
      aria-label="회기 변경"
      title={`현재 ${activeTerm.name} · 클릭하여 회기 변경`}
      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2 text-[12px] font-bold text-[#191F28] transition hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA] sm:px-2.5"
    >
      <span className="tabular-nums sm:hidden">{activeTermYearShort}</span>
      <span className="hidden sm:inline">{activeTerm.name}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6B7684]" aria-hidden="true" />
    </button>
  );

  const isCloudSyncing = isSyncingCloud || cloudStatus?.syncState === 'syncing';
  const isCloudNeedsAuth =
    cloudStatus?.syncState === 'needs_auth' || cloudStatus?.syncState === 'error';
  const isCloudConflict = cloudStatus?.syncState === 'conflict';

  return (
    <div className="min-h-dvh bg-[#F2F4F6]">
      {/* 최상위 단일 영속 헤더 (모드 전환 시 언마운트 0회 · AppModeSwitch 위치 0px 고정) */}
      <header className="no-print sticky top-0 z-30 border-b border-[#E5E8EB] bg-white/95 backdrop-blur-md safe-area-top">
        <div className="mx-auto flex h-[var(--app-header-h)] max-w-7xl items-center justify-between gap-1.5 px-3 sm:gap-2.5 sm:px-5 lg:px-6">
          {/* 좌측 앵커 영역 */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
            {canSwitchWorkspaceMode ? (
              <>
                <div className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#3182F6] text-white sm:flex">
                  <Layers className="h-4 w-4" />
                </div>
                <AppModeSwitch
                  mode={isFinanceMode ? 'finance' : 'collab'}
                  onChange={(next) =>
                    next === 'finance'
                      ? handleOpenFinanceMode('ledger')
                      : setAppMode('collab')
                  }
                />
                <span
                  aria-hidden="true"
                  className={`h-4 w-px shrink-0 bg-[#E5E8EB] ${
                    isFinanceMode || isSecondaryMobilePage
                      ? 'hidden sm:block'
                      : 'hidden md:block'
                  }`}
                />
                {!isFinanceMode && (
                  <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                    {isSecondaryMobilePage && (
                      <div className="flex min-w-0 items-center gap-1 lg:hidden">
                        <button
                          type="button"
                          onClick={() => setActiveTab('hub')}
                          aria-label="내 허브로 돌아가기"
                          className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#191F28] transition active:bg-[#F2F4F6]"
                        >
                          <ChevronLeft className="h-4.5 w-4.5" />
                        </button>
                        <span className="min-w-0 truncate text-[13.5px] font-bold text-[#191F28]">
                          {NAV_LABELS[activeTab].compact}
                        </span>
                      </div>
                    )}
                    {renderTermSwitcherButton()}
                    {repo.mode === 'local_demo' && (
                      <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-medium text-[#6B7684] xl:inline">
                        데모
                      </span>
                    )}
                  </div>
                )}
                {/* 회계 모드 월 스테퍼 Portal 호스트 */}
                <div
                  ref={setHeaderContextSlot}
                  className={
                    isFinanceMode
                      ? 'flex min-w-0 items-center gap-1.5 sm:gap-2'
                      : 'hidden'
                  }
                />
              </>
            ) : (
              <>
                {/* 비권한자 모바일·태블릿(<1024px) 좌측 */}
                <div className="flex min-w-0 flex-1 items-center gap-2 lg:hidden">
                  {isSecondaryMobilePage && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('hub')}
                      aria-label="내 허브로 돌아가기"
                      className="ui-target-btn -ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#191F28] transition active:bg-[#F2F4F6]"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                  )}
                  <h1 className="min-w-0 truncate text-[17px] font-bold tracking-tight text-[#191F28]">
                    {isSimpleMode && isSimpleMeetingsActive
                      ? '회의록'
                      : NAV_LABELS[activeTab].full}
                  </h1>
                  {renderTermSwitcherButton()}
                </div>

                {/* 비권한자 데스크톱(>=1024px) 좌측 */}
                <div className="hidden min-w-0 flex-1 items-center gap-2.5 lg:flex">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#3182F6] text-white">
                    <Layers className="h-4 w-4" />
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <h1 className="min-w-0 truncate text-[15px] font-bold tracking-tight text-[#191F28]">
                      {snapshot.workspace.name}
                    </h1>
                    <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                      /
                    </span>
                    {renderTermSwitcherButton()}
                    {repo.mode === 'local_demo' && (
                      <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-medium text-[#6B7684] xl:inline">
                        데모
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 우측 액션 영역 (협업 시 협업 컨트롤 / 회계 시 FinanceWorkspaceShell Portal 주입) */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 lg:gap-2">
            {!isFinanceMode && (
              <>
                {/* 모바일·태블릿(<1024px) 협업 우측 액션 */}
                <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 lg:hidden">
                  {repo.mode === 'google_direct' &&
                    (isCloudNeedsAuth ? (
                      <button
                        type="button"
                        onClick={() => void handleReconnectGoogle()}
                        aria-label="Google 계정 재연결 필요"
                        className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#FECDD3] bg-[#FFF0F1] px-2.5 text-[11.5px] font-bold text-[#C81E2B] transition active:bg-[#FFE4E6]"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="md:hidden">재연결</span>
                        <span className="hidden md:inline">재연결 필요</span>
                      </button>
                    ) : (
                      <>
                        {/* <768px: 320px 폭 보호용 컴팩트 동기화 아이콘 버튼 */}
                        <button
                          type="button"
                          onClick={() => void handleSyncCloudNow()}
                          disabled={isCloudSyncing}
                          aria-label={
                            isCloudSyncing
                              ? 'Google Drive 저장 중'
                              : isCloudConflict
                              ? 'Google Drive 충돌 확인 — 눌러서 최신화'
                              : 'Google Drive 동기화됨 — 눌러서 최신화'
                          }
                          className={`ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-[#F2F4F6] disabled:opacity-60 sm:h-9 sm:w-9 md:hidden ${
                            isCloudSyncing
                              ? 'bg-[#EEF5FF] text-[#1B64DA]'
                              : isCloudConflict
                              ? 'bg-[#FEF3C7] text-[#B45309]'
                              : 'text-[#0F766E]'
                          }`}
                        >
                          {isCloudSyncing ? (
                            <RefreshCw className="h-[18px] w-[18px] animate-spin" />
                          ) : isCloudConflict ? (
                            <AlertCircle className="h-[18px] w-[18px]" />
                          ) : (
                            <>
                              <Cloud className="h-[18px] w-[18px]" />
                              <span
                                aria-hidden="true"
                                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#10B981] ring-2 ring-white"
                              />
                            </>
                          )}
                        </button>

                        {/* 768~1023px 태블릿: 상태 칩 + 수동 최신화 버튼 */}
                        <div className="hidden shrink-0 items-center gap-1 md:flex">
                          <span
                            className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-bold ${
                              isCloudSyncing
                                ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                : isCloudConflict
                                ? 'bg-[#FEF3C7] text-[#B45309]'
                                : 'bg-[#ECFDF5] text-[#047857]'
                            }`}
                          >
                            {isCloudSyncing ? (
                              <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : isCloudConflict ? (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <Cloud className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>
                              {isCloudSyncing
                                ? '저장 중'
                                : isCloudConflict
                                ? '충돌 확인'
                                : '동기화됨'}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleSyncCloudNow()}
                            disabled={isCloudSyncing}
                            title="지금 최신화"
                            aria-label="클라우드 지금 최신화"
                            className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${
                                isCloudSyncing ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                        </div>
                      </>
                    ))}

                  <button
                    type="button"
                    onClick={() => setActiveTab('notifications')}
                    aria-label={
                      unreadCount > 0
                        ? `${NAV_LABELS.notifications.full} (안 읽은 알림 ${unreadCount}건)`
                        : NAV_LABELS.notifications.full
                    }
                    className={`ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-[#F2F4F6] sm:h-9 sm:w-9 ${
                      activeTab === 'notifications'
                        ? 'bg-[#EEF5FF] text-[#1B64DA]'
                        : 'text-[#333D4B]'
                    }`}
                  >
                    <Bell className="h-[19px] w-[19px] sm:h-[20px] sm:w-[20px]" />
                    {unreadCount > 0 && (
                      <span className="absolute top-1 right-1 flex h-2 w-2 rounded-full bg-[#F04452] ring-2 ring-white sm:top-1.5 sm:right-1.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setProfileSheetOpen(true)}
                    aria-label={
                      capabilities.canManageTerm && pendingAccessCount > 0
                        ? `프로필, 회기 및 맞춤 설정 열기 (승인 대기 ${pendingAccessCount}명)`
                        : '프로필, 회기 및 맞춤 설정 열기'
                    }
                    className="ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-[#F2F4F6] sm:h-9 sm:w-9"
                  >
                    <MemberAvatar
                      name={currentMember.name}
                      colorToken={currentMember.avatarColor}
                      size="xs"
                    />
                    {capabilities.canManageTerm && pendingAccessCount > 0 && (
                      <span className="absolute top-0.5 right-0.5 flex h-2 w-2 rounded-full bg-[#F04452] ring-2 ring-white sm:top-1 sm:right-1" />
                    )}
                  </button>
                </div>

                {/* 데스크톱(>=1024px) 협업 우측 액션 */}
                <div className="hidden shrink-0 items-center gap-2 lg:flex">
                  {repo.mode === 'google_direct' &&
                    (isCloudNeedsAuth ? (
                      <button
                        type="button"
                        onClick={() => void handleReconnectGoogle()}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#FECDD3] bg-[#FFF0F1] px-2.5 text-[12px] font-bold text-[#C81E2B] transition hover:bg-[#FFE4E6]"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>재연결 필요</span>
                      </button>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-bold ${
                            isCloudSyncing
                              ? 'bg-[#EEF5FF] text-[#1B64DA]'
                              : isCloudConflict
                              ? 'bg-[#FEF3C7] text-[#B45309]'
                              : 'bg-[#ECFDF5] text-[#047857]'
                          }`}
                        >
                          {isCloudSyncing ? (
                            <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          ) : isCloudConflict ? (
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Cloud className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>
                            {isCloudSyncing
                              ? '저장 중'
                              : isCloudConflict
                              ? '충돌 확인'
                              : '동기화됨'}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleSyncCloudNow()}
                          disabled={isCloudSyncing}
                          title="지금 최신화"
                          aria-label="클라우드 지금 최신화"
                          className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isCloudSyncing ? 'animate-spin' : ''
                            }`}
                          />
                        </button>
                      </div>
                    ))}

                  {repo.mode === 'local_demo' && (
                    <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5">
                      <span className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
                        시점
                      </span>
                      <select
                        aria-label="데모 사용자 시점 전환"
                        value={currentMember.id}
                        onChange={(e) => void handleDemoSwitchMember(e.target.value)}
                        className="max-w-[168px] bg-transparent text-[12px] font-semibold text-[#191F28] outline-none"
                      >
                        {snapshot.members.map((m) => {
                          const roles = getMemberStandingRoles(
                            snapshot,
                            activeTerm.id,
                            m.id
                          );
                          const suffix = roles.length
                            ? ` (${roles.map((r) => r.name).join('·')})`
                            : snapshot.orgChart?.pastor.memberId === m.id
                            ? ' (교역자)'
                            : snapshot.orgChart?.directorDeacon.memberId === m.id
                            ? ' (부장집사)'
                            : ' (리더)';
                          return (
                            <option key={m.id} value={m.id}>
                              {m.name}
                              {suffix}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  <MemberAvatar
                    name={currentMember.name}
                    colorToken={currentMember.avatarColor}
                    size="xs"
                  />

                  {repo.mode === 'local_demo' && (
                    <button
                      type="button"
                      onClick={() => void handleResetDemo()}
                      title="데모 데이터 초기화"
                      aria-label="데모 데이터 초기화"
                      className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    title="로그아웃"
                    aria-label="로그아웃"
                    className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:border-[#FECDD3] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            )}

            {/* 회계 모드 우측 액션 Portal 호스트 */}
            {canSwitchWorkspaceMode && (
              <div
                ref={setHeaderActionsSlot}
                className={
                  isFinanceMode
                    ? 'flex shrink-0 items-center gap-1 sm:gap-1.5 lg:gap-2'
                    : 'hidden'
                }
              />
            )}
          </div>
        </div>
      </header>

      {isFinanceMode ? (
        <Suspense
          fallback={
            <div className="flex min-h-[calc(100dvh-var(--app-sticky-top))] flex-col items-center justify-center gap-3 bg-[#F2F4F6] px-4 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF5FF] text-[#1B64DA]">
                <Calculator className="h-5 w-5 animate-pulse" />
              </div>
              <p className="text-[14px] font-bold text-[#191F28]">
                회계·결산 여는 중
              </p>
            </div>
          }
        >
          <FinanceWorkspaceShell
            currentMemberName={currentMember.name}
            currentMemberRoleLabel={financeRoleLabel}
            initialView={financeInitialView}
            onExitToCollab={() => setAppMode('collab')}
            useUnifiedHeader={true}
            headerContextSlot={headerContextSlot}
            headerActionsSlot={headerActionsSlot}
            activeTermYear={parseFiscalYearFromTerm(activeTerm)}
            activeTermName={activeTerm.name}
            collabRootFolderId={cloudStatus?.rootFolderId}
            financeRootFolderId={
              cloudStatus?.financeRootFolderId ||
              snapshot.workspace.financeDriveRootFolderId
            }
            financeRootFolderUrl={
              cloudStatus?.financeRootFolderUrl ||
              snapshot.workspace.financeDriveRootFolderUrl
            }
            canManageTerm={capabilities.canManageTerm}
            onProvisionFinanceVault={
              repo.mode === 'google_direct' &&
              capabilities.canManageTerm &&
              repo.ensureFinanceVault
                ? () => handleEnsureFinanceVault()
                : undefined
            }
          />
        </Suspense>
      ) : (
        <div className="min-h-[calc(100dvh-var(--app-sticky-top))] bg-[#F2F4F6] pb-20 lg:pb-8">

      {/* 메인 레이아웃: <768px 풀블리드 / 768~1023px 풀폭 패딩 / >=1024px 224px 사이드바 + 컨텐츠 */}
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-0 px-0 pt-0 md:px-5 md:pt-4 lg:grid-cols-[224px_minmax(0,1fr)] lg:gap-6 lg:px-6 lg:pt-5">
        {/* PC(>=1024px) 좌측 계열형 네비게이션 */}
        <aside className="hidden lg:block">
          <div className="sticky top-[var(--app-sticky-top)] space-y-3 pt-1">
            {isSimpleMode ? (
              <nav
                aria-label="간편 모드 핵심 메뉴"
                className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-white p-3"
              >
                <div>
                  <p className="mb-1.5 flex items-center gap-1 px-2.5 text-[11px] font-bold text-[#1B64DA]">
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>간편 모드 · 핵심 메뉴</span>
                  </p>
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('hub')}
                      aria-current={activeTab === 'hub' ? 'page' : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition ${
                        activeTab === 'hub'
                          ? 'bg-[#EEF5FF] font-bold text-[#1B64DA]'
                          : 'font-medium text-[#4E5968] hover:bg-[#F2F4F6]/70 hover:text-[#191F28]'
                      }`}
                    >
                      <Home className="h-4 w-4 shrink-0" />
                      <span>간편 홈</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('timeline')}
                      aria-current={activeTab === 'timeline' ? 'page' : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition ${
                        activeTab === 'timeline'
                          ? 'bg-[#EEF5FF] font-bold text-[#1B64DA]'
                          : 'font-medium text-[#4E5968] hover:bg-[#F2F4F6]/70 hover:text-[#191F28]'
                      }`}
                    >
                      <CalendarRange className="h-4 w-4 shrink-0" />
                      <span>연간 공정표</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenMeetingsTab}
                      aria-current={isSimpleMeetingsActive ? 'page' : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition ${
                        isSimpleMeetingsActive
                          ? 'bg-[#EEF5FF] font-bold text-[#1B64DA]'
                          : 'font-medium text-[#4E5968] hover:bg-[#F2F4F6]/70 hover:text-[#191F28]'
                      }`}
                    >
                      <FileText className="h-4 w-4 shrink-0" />
                      <span>회의록</span>
                    </button>
                  </div>
                </div>

                <div className="border-t border-[#F2F4F6] pt-2.5">
                  <button
                    type="button"
                    onClick={() => handleChangeUiMode('advanced')}
                    className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#FAFBFD] px-3 py-2.5 text-left text-[12.5px] font-bold text-[#333D4B] ring-1 ring-[#E5E8EB] transition hover:bg-[#EEF5FF] hover:text-[#1B64DA] hover:ring-[#BFDBFE]"
                  >
                    <span className="flex items-center gap-2">
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>고도화 모드 켜기</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                  </button>
                  <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-[#8B95A1]">
                    연간계획·TF 매칭·임원 접수함·맞춤 설정 등 전체 기능
                  </p>
                </div>
              </nav>
            ) : (
              <nav
                aria-label="주요 메뉴"
                className="space-y-4 rounded-2xl border border-[#E5E8EB] bg-white p-3"
              >
                {navGroups.map((group) => (
                  <div key={group.groupLabel}>
                    <p className="mb-1.5 px-2.5 text-[11px] font-semibold text-[#8B95A1]">
                      {group.groupLabel}
                    </p>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const active = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setActiveTab(item.id)}
                            aria-current={active ? 'page' : undefined}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13.5px] transition ${
                              active
                                ? 'bg-[#EEF5FF] font-bold text-[#1B64DA]'
                                : 'font-medium text-[#4E5968] hover:bg-[#F2F4F6]/70 hover:text-[#191F28]'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
                              <Icon className="h-4 w-4 shrink-0" />
                              <span className="truncate">{item.label}</span>
                            </span>
                            {item.badge ? (
                              <span className="shrink-0 rounded-full bg-[#F04452] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                                {item.badge}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <div className="border-t border-[#F2F4F6] pt-2.5">
                  <button
                    type="button"
                    onClick={() => handleChangeUiMode('simple')}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] font-semibold text-[#6B7684] transition hover:bg-[#F2F4F6] hover:text-[#191F28]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" aria-hidden="true" />
                      <span>간편 모드로 전환</span>
                    </span>
                  </button>
                </div>
              </nav>
            )}

            {/* L0 내 신분 컨텍스트 요약 카드 */}
            <div className="rounded-2xl border border-[#E5E8EB] bg-white p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <MemberAvatar
                  name={currentMember.name}
                  colorToken={currentMember.avatarColor}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-bold text-[#191F28]">
                    {currentMember.name}
                  </p>
                  <p className="truncate text-[11.5px] font-medium text-[#6B7684]">
                    {capabilities.standingRoles.length > 0
                      ? capabilities.standingRoles.map((r) => r.name).join(' · ')
                      : '청년부 리더십'}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[#F9FAFB] px-2.5 py-1.5 text-[11.5px]">
                <span className="shrink-0 whitespace-nowrap font-medium text-[#6B7684]">
                  참여 TF
                </span>
                <span className="shrink-0 whitespace-nowrap font-bold text-[#191F28] tabular-nums">
                  {myTermTfCount}개 / 권장 {activeTerm.advisoryTfCount}개
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* 컨텐츠 영역 (@container/main 컨테이너 쿼리 루트) */}
        <main className="@container/main min-w-0">
          {/* 간편 모드에서 상세 화면(TF 작업실·TF 자원·사역비 규정)으로 진입했을 때 복귀 바 */}
          {isSimpleDrillDown && (
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E5E8EB] bg-white px-4 py-2.5 md:mb-4 md:rounded-2xl md:border">
              <button
                type="button"
                onClick={() => setActiveTab('hub')}
                className="inline-flex items-center gap-1 text-[13px] font-bold text-[#1B64DA] hover:underline"
              >
                <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>간편 홈으로 돌아가기</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeUiMode('advanced')}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-bold text-[#4E5968] transition hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
              >
                <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>고도화 모드</span>
              </button>
            </div>
          )}

          {activeTab === 'hub' &&
            (isSimpleMode ? (
              <SimpleHomeView
                snapshot={snapshot}
                activeTerm={activeTerm}
                currentMember={currentMember}
                onSelectEvent={(evtId) => {
                  setSelectedEventId(evtId);
                  setActiveTab('workspace');
                }}
                onOpenTimeline={() => setActiveTab('timeline')}
                onOpenMeetings={handleOpenMeetingsTab}
                onOpenTfRoster={() => setActiveTab('roster')}
                onOpenBudgetStatusTab={handleOpenBudgetStatusTab}
                onOpenFinanceMode={
                  capabilities.canManageFinance
                    ? () => handleOpenFinanceMode('mokjang_share')
                    : undefined
                }
                onSwitchToAdvanced={() => handleChangeUiMode('advanced')}
              />
            ) : (
              <MyHubView
                snapshot={snapshot}
                activeTerm={activeTerm}
                currentMember={currentMember}
                onSelectEvent={(evtId) => {
                  setSelectedEventId(evtId);
                  setActiveTab('workspace');
                }}
                onOpenTask={(tId) => openTaskInWorkspace(tId)}
                onToggleTaskDone={handleToggleTaskDone}
                onQuickHandoffAction={handleQuickHandoffFromHub}
                onDelegateHandoff={handleDelegateHandoffFromHub}
                onNavigateTab={setActiveTab}
                onOpenBudgetStatusTab={handleOpenBudgetStatusTab}
                onOpenFinanceMode={
                  capabilities.canManageFinance
                    ? () => handleOpenFinanceMode('mokjang_share')
                    : undefined
                }
                onToast={showToast}
              />
            ))}

          {activeTab === 'annual_plan' &&
            (isSimpleMode && isSimpleMeetingsActive ? (
              <UnifiedMeetingsView
                snapshot={snapshot}
                activeTerm={activeTerm}
                currentMember={currentMember}
                onSaveMeetingNote={handleSaveMeetingNote}
                onDeleteMeetingNote={handleDeleteMeetingNote}
                onCreateMeetingDocOnDrive={handleCreateMeetingDocOnDrive}
                onConvertMeetingActionToTask={handleConvertMeetingActionToTask}
                onOpenTask={(tId) => openTaskInWorkspace(tId)}
                onUploadAudioToDrive={handleUploadDriveFile}
                onSelectEvent={(evtId) => {
                  setSelectedEventId(evtId);
                  setActiveTab('workspace');
                }}
                onOpenTfRoster={() => setActiveTab('roster')}
                onToast={showToast}
              />
            ) : (
              <AnnualPlanView
                snapshot={snapshot}
                activeTerm={activeTerm}
                currentMember={currentMember}
                requestedSection={annualPlanSectionReq}
                simpleSectionOnly={isSimpleMode}
                onSelectEvent={(evtId) => {
                  setSelectedEventId(evtId);
                  setActiveTab('workspace');
                }}
                onOpenRoster={() => setActiveTab('roster')}
                onCreateEvent={handleCreateEvent}
                onUpdateEvent={handleUpdateEvent}
                onUpdateTermHeader={handleUpdateTermPlanHeader}
                onUpdateSnapshot={commitSnapshot}
                onSendRotationReminders={handleSendRotationReminders}
                onSaveMeetingNote={handleSaveMeetingNote}
                onDeleteMeetingNote={handleDeleteMeetingNote}
                onCreateMeetingDocOnDrive={handleCreateMeetingDocOnDrive}
                onSaveBudgetPolicy={handleSaveBudgetPolicy}
                onSaveOrgChartBundle={handleSaveOrgChartBundle}
                onOpenFinanceMode={
                  capabilities.canManageFinance
                    ? () => handleOpenFinanceMode('mokjang_share')
                    : undefined
                }
                onToast={showToast}
              />
            ))}

          {activeTab === 'timeline' && (
            <TimelineView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              canEditEvents={
                capabilities.canManageAllEvents || capabilities.canManageTerm
              }
              onSelectEvent={(evtId) => {
                setSelectedEventId(evtId);
                setActiveTab('workspace');
              }}
              onOpenTask={(tId) => openTaskInWorkspace(tId)}
              onOpenAnnualPlan={() => setActiveTab('annual_plan')}
              onUpdateEventSpan={handleQuickUpdateEventSpan}
            />
          )}

          {activeTab === 'workspace' && (
            <EventWorkspaceView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              selectedEventId={selectedEventId}
              openCreateSignal={createEventSignal}
              onSelectEvent={setSelectedEventId}
              onOpenEventSwitcher={() => setEventSwitcherOpen(true)}
              onOpenAnnualPlan={() => setActiveTab('annual_plan')}
              onCreateEvent={handleCreateEvent}
              onUpdateEvent={handleUpdateEvent}
              onSaveMeetingNote={handleSaveMeetingNote}
              onDeleteMeetingNote={handleDeleteMeetingNote}
              onCreateMeetingDocOnDrive={handleCreateMeetingDocOnDrive}
              onConvertMeetingActionToTask={handleConvertMeetingActionToTask}
              onCreateTask={(newTask) => {
                commitSnapshot((prev) => ({
                  ...prev,
                  tasks: [...prev.tasks, newTask],
                }));
                showToast('새 업무 스텝을 등록했습니다.');
              }}
              onToggleTaskDone={handleToggleTaskDone}
              onToggleTaskChecklistItem={handleToggleTaskChecklistItem}
              onOpenTask={(tId) => setOpenTaskId(tId)}
              onSendManualReminder={handleSendManualReminder}
              driveQuota={driveQuota}
              onUploadDriveFile={handleUploadDriveFile}
              onCreateDriveSubfolder={handleCreateDriveSubfolder}
              onSyncDriveFolderContents={handleSyncDriveFolderContents}
              onUpdateDriveFolderPermission={handleUpdateDriveFolderPermission}
              onBulkUpdateDriveFolderPermissions={handleBulkUpdateDriveFolderPermissions}
              onDownloadDriveFile={handleDownloadDriveFile}
              onPreviewDriveFile={handlePreviewDriveFile}
              onToggleDriveSharing={handleToggleDriveSharing}
              onDeleteDriveFile={handleDeleteDriveFile}
              onToast={showToast}
            />
          )}

          {activeTab === 'roster' && (
            <TfRosterView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              onAssignTf={handleAssignTf}
              onRemoveTf={handleRemoveTf}
              onSelectEvent={(evtId) => {
                setSelectedEventId(evtId);
                setActiveTab('workspace');
              }}
              onToast={showToast}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              pushDevice={pushDevice}
              canSendCustomReminder={
                capabilities.canSendReminders ||
                capabilities.canManageAllEvents ||
                capabilities.canManageTerm
              }
              onSendCustomReminder={handleSendManualReminder}
              onSendSelfTestPush={
                repo.mode === 'google_direct' ? handleSendSelfTestPush : undefined
              }
              onMarkAllRead={() =>
                commitSnapshot((prev) => ({
                  ...prev,
                  notificationLogs: prev.notificationLogs.map((l) =>
                    l.recipientMemberId === currentMember.id
                      ? { ...l, isRead: true }
                      : l
                  ),
                }))
              }
              onMarkOneRead={(logId) =>
                commitSnapshot((prev) => ({
                  ...prev,
                  notificationLogs: prev.notificationLogs.map((l) =>
                    l.id === logId ? { ...l, isRead: true } : l
                  ),
                }))
              }
              onOpenFromLog={(eventId, taskId) => {
                if (taskId) {
                  openTaskInWorkspace(taskId, eventId);
                } else if (eventId) {
                  setSelectedEventId(eventId);
                  setActiveTab('workspace');
                } else {
                  setActiveTab('annual_plan');
                }
              }}
              onRegenerateIcalToken={() => {
                commitSnapshot((prev) => ({
                  ...prev,
                  members: prev.members.map((m) =>
                    m.id === currentMember.id
                      ? { ...m, icalToken: `ical_${createId('tok')}` }
                      : m
                  ),
                }));
                showToast('개인 캘린더 구독 토큰을 새로 발급했습니다.');
              }}
              onToast={showToast}
            />
          )}

          {activeTab === 'studio' && (
            <TermStudioView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMemberId={currentMember.id}
              canManageTerm={capabilities.canManageTerm}
              canManageFinance={capabilities.canManageFinance}
              driveQuota={driveQuota}
              onUpdateSnapshot={commitSnapshot}
              onCreateNewTerm={handleCreateNewTerm}
              onSwitchTerm={handleSwitchTerm}
              onSyncMasterSheet={handleSyncMasterSheet}
              onOpenOrgChart={handleOpenOrgChartTab}
              onToast={showToast}
              repositoryMode={repo.mode}
              cloudStatus={cloudStatus}
              onSyncCloudNow={
                repo.mode === 'google_direct' ? handleSyncCloudNow : undefined
              }
              onReconnectGoogle={
                repo.mode === 'google_direct' ? handleReconnectGoogle : undefined
              }
              onShareWorkspaceDriveFolder={
                repo.mode === 'google_direct'
                  ? handleShareWorkspaceDriveFolder
                  : undefined
              }
              onEnsureFinanceVault={
                repo.mode === 'google_direct' &&
                capabilities.canManageTerm &&
                repo.ensureFinanceVault
                  ? handleEnsureFinanceVault
                  : undefined
              }
              onSyncFinanceFolderPermissions={
                repo.mode === 'google_direct' &&
                capabilities.canManageTerm &&
                repo.syncFinanceFolderPermissions
                  ? handleSyncFinanceFolderPermissions
                  : undefined
              }
              onConnectWorkspaceFolder={
                repo.mode === 'google_direct'
                  ? handleConnectWorkspaceFolder
                  : undefined
              }
              onSignOutGoogle={
                repo.mode === 'google_direct' ? handleSignOut : undefined
              }
              accessRequests={accessRequests}
              pendingAccessCount={pendingAccessCount}
              accessRequestsLoading={accessRequestsLoading}
              onRefreshAccessRequests={
                repo.mode === 'google_direct'
                  ? handleRefreshAccessRequests
                  : undefined
              }
              onApproveAccessRequests={
                repo.mode === 'google_direct'
                  ? handleApproveAccessRequests
                  : undefined
              }
              onRejectAccessRequests={
                repo.mode === 'google_direct'
                  ? handleRejectAccessRequests
                  : undefined
              }
              onRemoveAccessRequests={
                repo.mode === 'google_direct'
                  ? handleRemoveAccessRequests
                  : undefined
              }
            />
          )}
        </main>
      </div>

      {/* 모바일·태블릿(<1024px) 하단 네비게이션 (간편 3탭 vs 고도화 5탭) */}
      <nav
        aria-label="하단 메뉴"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-[#F2F4F6] bg-white/95 backdrop-blur-md lg:hidden safe-area-bottom"
      >
        {isSimpleMode ? (
          <div className="mx-auto grid max-w-xl grid-cols-3 px-1 pt-1">
            <button
              type="button"
              onClick={() => setActiveTab('hub')}
              aria-current={activeTab === 'hub' ? 'page' : undefined}
              className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight touch-manipulation select-none transition-transform duration-150 active:scale-[0.96] ${
                activeTab === 'hub'
                  ? 'font-bold text-[#191F28]'
                  : 'font-medium text-[#8B95A1] active:text-[#4E5968]'
              }`}
            >
              <Home className="h-[20px] w-[20px] shrink-0" />
              <span className="max-w-full truncate whitespace-nowrap tracking-tight">
                홈
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('timeline')}
              aria-current={activeTab === 'timeline' ? 'page' : undefined}
              className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight touch-manipulation select-none transition-transform duration-150 active:scale-[0.96] ${
                activeTab === 'timeline'
                  ? 'font-bold text-[#191F28]'
                  : 'font-medium text-[#8B95A1] active:text-[#4E5968]'
              }`}
            >
              <CalendarRange className="h-[20px] w-[20px] shrink-0" />
              <span className="max-w-full truncate whitespace-nowrap tracking-tight">
                공정표
              </span>
            </button>
            <button
              type="button"
              onClick={handleOpenMeetingsTab}
              aria-current={isSimpleMeetingsActive ? 'page' : undefined}
              className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight touch-manipulation select-none transition-transform duration-150 active:scale-[0.96] ${
                isSimpleMeetingsActive
                  ? 'font-bold text-[#191F28]'
                  : 'font-medium text-[#8B95A1] active:text-[#4E5968]'
              }`}
            >
              <FileText className="h-[20px] w-[20px] shrink-0" />
              <span className="max-w-full truncate whitespace-nowrap tracking-tight">
                회의록
              </span>
            </button>
          </div>
        ) : (
          <div className="mx-auto grid max-w-xl grid-cols-5 px-1 pt-1">
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight touch-manipulation select-none transition-transform duration-150 active:scale-[0.96] ${
                    active
                      ? 'font-bold text-[#191F28]'
                      : 'font-medium text-[#8B95A1] active:text-[#4E5968]'
                  }`}
                >
                  <Icon className="h-[20px] w-[20px] shrink-0" />
                  <span className="max-w-full truncate whitespace-nowrap tracking-tight">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* 프로필 · 회기 · 시점 전환 · 맞춤 설정 바텀시트 */}
      <TdsModal
        open={profileSheetOpen}
        onClose={() => setProfileSheetOpen(false)}
        title={currentMember.name}
        contextMeta={
          <>
            {capabilities.standingRoles.length > 0 ? (
              capabilities.standingRoles.map((role) => (
                <RolePill
                  key={role.id}
                  label={role.name}
                  colorToken={role.colorToken}
                  size="xs"
                  prefixDot
                />
              ))
            ) : (
              <RolePill label="청년부 리더십" colorToken="slate" size="xs" />
            )}
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968] tabular-nums">
              TF {myTermTfCount}/{activeTerm.advisoryTfCount}
            </span>
          </>
        }
      >
        <div className="space-y-5">
          {/* 인터페이스 모드 전환 (#6 간편 ⇄ 고도화) */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">화면 모드</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  handleChangeUiMode('simple');
                  setProfileSheetOpen(false);
                }}
                className={`flex flex-col items-start gap-0.5 rounded-2xl border p-3 text-left transition ${
                  isSimpleMode
                    ? 'border-[#3182F6] bg-[#EEF5FF] text-[#1B64DA]'
                    : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                }`}
              >
                <span className="flex items-center gap-1 text-[13px] font-extrabold">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>간편 모드</span>
                </span>
                <span className="text-[11px] opacity-80">홈 · 공정표 · 회의록</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleChangeUiMode('advanced');
                  setProfileSheetOpen(false);
                }}
                className={`flex flex-col items-start gap-0.5 rounded-2xl border p-3 text-left transition ${
                  !isSimpleMode
                    ? 'border-[#3182F6] bg-[#EEF5FF] text-[#1B64DA]'
                    : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                }`}
              >
                <span className="flex items-center gap-1 text-[13px] font-extrabold">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>고도화 모드</span>
                </span>
                <span className="text-[11px] opacity-80">전체 7탭 · 임원 기능</span>
              </button>
            </div>
          </div>

          {/* 회기 선택 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">회기 선택</p>
              <button
                type="button"
                onClick={() => {
                  setProfileSheetOpen(false);
                  setTermSwitcherOpen(true);
                }}
                className="text-[12px] font-bold text-[#1B64DA]"
              >
                {capabilities.canManageTerm ? '회기 관리 · 추가' : '자세히 보기'}
              </button>
            </div>
            <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD]">
              {snapshot.terms.map((term) => {
                const selected = term.id === activeTerm.id;
                return (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => {
                      handleSwitchTerm(term.id);
                      setProfileSheetOpen(false);
                    }}
                    className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3 text-left text-[13.5px] transition active:bg-[#F2F4F6]"
                  >
                    <span
                      className={`min-w-0 truncate ${
                        selected
                          ? 'font-bold text-[#191F28]'
                          : 'font-medium text-[#4E5968]'
                      }`}
                    >
                      {term.name}
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-[#3182F6]" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 데모 사용자 시점 전환 */}
          {repo.mode === 'local_demo' && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">
                데모 사용자 시점 전환
              </p>
              <div className="scrollable-panel max-h-52 divide-y divide-[#F2F4F6] overflow-y-auto rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD]">
                {snapshot.members.map((m) => {
                  const roles = getMemberStandingRoles(snapshot, activeTerm.id, m.id);
                  const selected = m.id === currentMember.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        void handleDemoSwitchMember(m.id);
                        setProfileSheetOpen(false);
                      }}
                      className="flex w-full min-w-0 items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition active:bg-[#F2F4F6]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <MemberAvatar
                          name={m.name}
                          colorToken={m.avatarColor}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-[13.5px] ${
                              selected
                                ? 'font-bold text-[#191F28]'
                                : 'font-medium text-[#333D4B]'
                            }`}
                          >
                            {m.name}
                          </p>
                          <p className="truncate text-[11.5px] text-[#8B95A1]">
                            {roles.length
                              ? roles.map((r) => r.name).join(' · ')
                              : '청년부 리더'}
                          </p>
                        </div>
                      </div>
                      {selected && (
                        <Check className="h-4 w-4 shrink-0 text-[#3182F6]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 바로가기 및 계정 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">관리 및 계정</p>
            <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#F2F4F6] bg-white">
              {repo.mode === 'google_direct' &&
                (isCloudNeedsAuth ? (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileSheetOpen(false);
                      void handleReconnectGoogle();
                    }}
                    className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 truncate">Google 계정 재연결</span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-[#FFF0F1] px-2 py-0.5 text-[11px] font-bold text-[#C81E2B]">
                      재연결 필요
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileSheetOpen(false);
                      void handleSyncCloudNow();
                    }}
                    disabled={isCloudSyncing}
                    className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#191F28] transition active:bg-[#F2F4F6] disabled:opacity-60"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <RefreshCw
                        className={`h-4 w-4 shrink-0 text-[#0F766E] ${
                          isCloudSyncing ? 'animate-spin text-[#1B64DA]' : ''
                        }`}
                      />
                      <span className="min-w-0 truncate">클라우드 지금 동기화</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${
                        isCloudSyncing
                          ? 'bg-[#EEF5FF] text-[#1B64DA]'
                          : isCloudConflict
                          ? 'bg-[#FEF3C7] text-[#B45309]'
                          : 'bg-[#ECFDF5] text-[#047857]'
                      }`}
                    >
                      {isCloudSyncing
                        ? '저장 중'
                        : isCloudConflict
                        ? '충돌 확인'
                        : '동기화됨'}
                    </span>
                  </button>
                ))}

              {capabilities.canManageFinance && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileSheetOpen(false);
                    handleOpenFinanceMode('ledger');
                  }}
                  className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#1B64DA] transition active:bg-[#EEF5FF]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Calculator className="h-4 w-4 shrink-0 text-[#3182F6]" />
                    <span className="min-w-0 truncate">회계·결산 모드로 전환</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#93BFFD]" />
                </button>
              )}

              {capabilities.canManageTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('studio');
                    setProfileSheetOpen(false);
                  }}
                  className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#191F28] transition active:bg-[#F2F4F6]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Sliders className="h-4 w-4 shrink-0 text-[#4E5968]" />
                    <span className="min-w-0 truncate">{NAV_LABELS.studio.full}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {pendingAccessCount > 0 && (
                      <span className="shrink-0 rounded-full bg-[#F04452] px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-white tabular-nums">
                        {pendingAccessCount}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#B0B8C1]" />
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab('notifications');
                  setProfileSheetOpen(false);
                }}
                className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#191F28] transition active:bg-[#F2F4F6]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Bell className="h-4 w-4 shrink-0 text-[#4E5968]" />
                  <span className="min-w-0 truncate">
                    {NAV_LABELS.notifications.full}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {unreadCount > 0 && (
                    <span className="rounded-full bg-[#F04452] px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-white tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#B0B8C1]" />
                </span>
              </button>

              {repo.mode === 'local_demo' && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileSheetOpen(false);
                    void handleResetDemo();
                  }}
                  className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-medium text-[#4E5968] transition active:bg-[#F2F4F6]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <RotateCcw className="h-4 w-4 shrink-0 text-[#8B95A1]" />
                    <span className="min-w-0 truncate">데모 데이터 초기화</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setProfileSheetOpen(false);
                  void handleSignOut();
                }}
                className="flex w-full min-w-0 items-center justify-between gap-2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <LogOut className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">로그아웃</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </TdsModal>

      {/* 공용 행사 전환 시트 (데스크톱 모달 / 모바일 바텀시트) */}
      <TdsModal
        open={eventSwitcherOpen}
        onClose={() => setEventSwitcherOpen(false)}
        title="행사 선택"
        contextMeta={
          <>
            <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968]">
              {activeTerm.name}
            </span>
            <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
              {termEvents.length}건
            </span>
          </>
        }
        footer={
          capabilities.canManageAllEvents || capabilities.canManageTerm ? (
            <ModalActionBar
              primary={
                <button
                  type="button"
                  onClick={() => {
                    setEventSwitcherOpen(false);
                    setActiveTab('workspace');
                    setCreateEventSignal((n) => n + 1);
                  }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[#3182F6] px-4 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>새 행사 만들기</span>
                </button>
              }
            />
          ) : undefined
        }
      >
        {termEvents.length === 0 ? (
          <EmptyStateCard compact title="등록된 행사가 없어요" />
        ) : (
          <div className="divide-y divide-[#F2F4F6]">
            {termEvents.map((evt) => {
              const selected = activeWorkspaceEvent?.id === evt.id;
              const palette =
                COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
              const prog = getEventProgress(snapshot, evt.id);
              return (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => {
                    setSelectedEventId(evt.id);
                    setEventSwitcherOpen(false);
                  }}
                  className="flex w-full min-w-0 items-center justify-between gap-3 py-3.5 text-left transition active:bg-[#F9FAFB]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: palette.bg }}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-ko-wrap line-clamp-2 text-[15px] leading-snug ${
                          selected
                            ? 'font-bold text-[#191F28]'
                            : 'font-semibold text-[#333D4B]'
                        }`}
                      >
                        {evt.title}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] text-[#6B7684] tabular-nums">
                        <span className="whitespace-nowrap">
                          {formatDDayLabel(evt.startDate, todayIso)}
                        </span>
                        <span aria-hidden="true" className="text-[#D1D6DB]">
                          ·
                        </span>
                        <span className="whitespace-nowrap">
                          진척 {prog.percent}% ({prog.done}/{prog.total})
                        </span>
                      </p>
                    </div>
                  </div>
                  {selected && (
                    <Check className="h-4.5 w-4.5 shrink-0 text-[#3182F6]" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </TdsModal>

      {/* 통합 회기 변경 · 새 회기 생성 모달 (#2) */}
      <TermSwitcherModal
        open={termSwitcherOpen}
        onClose={() => setTermSwitcherOpen(false)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        canManageTerm={capabilities.canManageTerm}
        onSwitchTerm={handleSwitchTerm}
        onCreateNewTerm={handleCreateNewTerm}
      />

      {/* 공용 업무 상세 · 핸드오프 · 알림 규칙 모달 */}
      <TaskDetailModal
        open={Boolean(openTask)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        task={openTask}
        onClose={() => setOpenTaskId(null)}
        onUpdateTask={(updated) =>
          commitSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
          }))
        }
        onDeleteTask={(taskId) => {
          commitSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.filter((t) => t.id !== taskId),
            notificationRules: prev.notificationRules.filter(
              (r) => r.taskId !== taskId
            ),
            taskComments: prev.taskComments.filter((c) => c.taskId !== taskId),
          }));
          showToast('업무를 삭제했습니다.');
        }}
        onAddComment={(taskId, body) =>
          commitSnapshot((prev) => ({
            ...prev,
            taskComments: [
              ...prev.taskComments,
              {
                id: createId('cmt'),
                taskId,
                authorMemberId: currentMember.id,
                body,
                createdAt: new Date().toISOString(),
              },
            ],
          }))
        }
        onHandoffTransition={(task, nextStatus) => {
          void handleHandoffTransition(task, nextStatus);
        }}
        onDelegateHandoff={(task, delegatedStandingRoleId) => {
          void handleDelegateHandoff(task, delegatedStandingRoleId);
        }}
        onSaveTaskRules={(taskId, rules) =>
          commitSnapshot((prev) => ({
            ...prev,
            notificationRules: [
              ...prev.notificationRules.filter((r) => r.taskId !== taskId),
              ...rules,
            ],
          }))
        }
        onSendTaskReminder={handleSendManualReminder}
        onUploadTaskFile={handleUploadDriveFile}
        onDownloadDriveFile={handleDownloadDriveFile}
        onPreviewDriveFile={handlePreviewDriveFile}
        onDeleteDriveFile={handleDeleteDriveFile}
        onToast={showToast}
      />

      {/* 토스트 배너 */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="text-ko-wrap fixed bottom-20 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-[#191F28] px-4 py-2.5 text-center text-[13px] font-semibold leading-snug text-white shadow-lg lg:bottom-6"
        >
          {toast}
        </div>
      )}
        </div>
      )}

      {/* 가입 직후 · 미등록 기기 접속 시 필수 웹 푸시 등록 안내 모달 */}
      <PushOnboardingModal
        open={shouldOpenPushOnboarding}
        onDismissForThisVisit={() => setPushOnboardingDismissedThisVisit(true)}
        pushDevice={pushDevice}
        onToast={showToast}
      />

      {/* 전역 미니 회의 녹음 바 (협업/회계 모드·타 탭 이동·모달 닫기 중에도 녹음 유지) */}
      <MeetingRecorderBar
        onNavigateToMeetings={(context) => {
          setAppMode('collab');
          if (
            context?.scope === 'EVENT_TF' &&
            context.eventId &&
            !isSimpleMode
          ) {
            setSelectedEventId(context.eventId);
            setActiveTab('workspace');
            return;
          }
          setAnnualPlanSectionReq({ section: 'meetings', nonce: Date.now() });
          setActiveTab('annual_plan');
        }}
        onToast={showToast}
      />
    </div>
  );
}
