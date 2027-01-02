import React, {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  Cloud,
  FileText,
  Home,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  ActiveTab,
  AdminOperationsSubTab,
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  DepartmentSubTab,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  EventPlanMeta,
  EventsHubSubTab,
  MeetingActionItem,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  MeetingRoleChecklistItem,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  RotationSchedule,
  RotationSlot,
  SendMeetingActionToWorkspaceParams,
  TaskItem,
  TfAssignmentMode,
  WorkspaceReturnOrigin,
} from './types/domain';
import type {
  ActiveViewMode as FinanceViewMode,
  MokjangGroup,
  Transaction,
} from './finance/types/finance';
import {
  buildMokjangFinanceYearMirror,
  buildOrgChartFromFinanceMokjangs,
  deriveFinanceWorkspaceDefaults,
  mergeMokjangAllocationsIntoMirror,
  resolveOrgChartFiscalYear,
  syncOrgMokjangLeadersToFinance,
} from './finance/useFinanceBridge';
import { removeEventFromSnapshot } from './utils/eventDeletion';
import {
  isUserActivelyEditing,
  startAdaptiveSyncPoller,
  SYNC_FOCUS_THROTTLE_MS,
} from './utils/adaptivePollScheduler';
import { mergeSnapshotsThreeWay } from './utils/snapshotMergeEngine';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  AuthSession,
  CachedBootstrapData,
  CloudWorkspaceStatus,
  DataRepository,
  DriveHierarchyFolderKey,
  getSupabaseEnvConfig,
  PendingAccessState,
  PendingGoogleProfile,
  RememberedAccountInfo,
} from './repositories/DataRepository';
import {
  GOOGLE_DIRECT_SNAPSHOT_MERGED_EVENT,
  GOOGLE_DIRECT_STATUS_CHANGED_EVENT,
  GoogleDirectMergedEventDetail,
  GoogleDirectRepository,
} from './repositories/GoogleDirectRepository';
import { SupabaseRepository } from './repositories/SupabaseRepository';
import {
  createFileHubAdapter,
  DriveBackedMeetingAudioItem,
  FileHubAdapter,
} from './repositories/FileHubAdapter';
import {
  isChurchDriveProxyReady,
  warmGoogleAuthClient,
} from './utils/googleAuthSession';
import { captureAiAccessCodeFromLocation } from './utils/unifiedApiConfig';
import { backNavigationManager } from './utils/backNavigationManager';
import {
  captureWorkspaceFolderIdFromLocation,
  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
  IS_PRODUCTION_EDITION,
} from './utils/appEdition';
import {
  DRIVE_ACCESS_ROLE_LABELS,
  NAV_LABELS,
  ORG_VISIBILITY_TERMS,
} from './constants/terminology';
import { getEventColorToken } from './utils/planTagEngine';
import { buildRotationNotificationContent } from './utils/rotationEngine';
import {
  buildDefaultTermPreset,
  cloneTermStructure,
} from './presets/defaultTermPreset';
import {
  canEditDepartmentBylaws,
  canEditOrgChart,
  canManageEventDriveAccess,
  canManageOrgChartLock,
  canViewOrgChart,
  cleanupDeletedStandingRoleRefs,
  getMemberEffectiveCapabilities,
  getMemberStandingRoles,
  getPrimaryTfContactStandingRole,
} from './utils/permissions';
import { buildDefaultDepartmentBylaws } from './constants/defaultBylaws';
import { detectChangedBylawsArticles } from './utils/bylawsParser';
import type { BylawsSavePayload } from './components/BylawsModals';
import {
  applyTaskChecklistUpdate,
  cascadeRecalculateTaskDates,
  createId,
  getEventProgress,
  getPrimaryContactMemberIds,
  instantiateFromTemplate,
  isTaskDateLinkedToEvent,
  pickDefaultWorkspaceEvent,
  resolveTaskAndChecklistOwnerMembers,
  resolveTaskDueDateFields,
  resolveTaskOwnerMembers,
} from './utils/scheduleEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  todayPlainDateIso,
} from './utils/temporalBridge';
import {
  broadcastMeetingTaskCreated,
  subscribeMeetingWindowEvents,
} from './hooks/useMeetingLiveSync';
import { MyHubView } from './views/MyHubView';
import type { ManualReminderPayload } from './components/ManualReminderModal';
import { PushOnboardingModal } from './components/PushOnboardingModal';
import { IosIconUpdateModal } from './components/IosIconUpdateModal';
import { usePushDevice } from './hooks/usePushDevice';
import type { OrgChartSaveBundle } from './components/OrgChartPanel';
import { ModalActionBar, TdsModal } from './components/TdsModal';
import { AppModeSwitch } from './components/AppModeSwitch';
import { AppBrandMark } from './components/AppBrandMark';
import {
  AppLaunchSplash,
  shouldShowLaunchSplash,
} from './components/AppLaunchSplash';
import { MobilePwaInstallGate } from './components/MobilePwaInstallGate';
import {
  captureIosIconVersionFromLocation,
  dismissIosIconUpdateNotice,
  shouldEnforceMobilePwaGate,
  shouldShowIosIconUpdateNotice,
} from './utils/pwaInstallGate';
import { TermSwitcherModal } from './components/TermSwitcherModal';
import { MeetingRecorderBar } from './components/MeetingRecorderBar';
import { PersonalDeviceCalendarPanel } from './components/PersonalDeviceCalendarPanel';
import { FloatingFontScaleBar } from './components/FloatingFontScaleBar';
import type { WorkspaceSubTab } from './components/WorkspaceCompactHeader';
import { EmptyStateCard, MemberAvatar, RolePill } from './components/UiPrimitives';

/** 비홈 탭·모달·온보딩·팝아웃 뷰는 진입 시 지연 로드해 초기 홈 번들을 최소화 */
const EventsHubView = React.lazy(() =>
  import('./views/EventsHubView').then((m) => ({ default: m.EventsHubView }))
);
const UnifiedMeetingsView = React.lazy(() =>
  import('./components/UnifiedMeetingsView').then((m) => ({
    default: m.UnifiedMeetingsView,
  }))
);
const DepartmentView = React.lazy(() =>
  import('./views/DepartmentView').then((m) => ({ default: m.DepartmentView }))
);
const AdminOperationsView = React.lazy(() =>
  import('./views/AdminOperationsView').then((m) => ({
    default: m.AdminOperationsView,
  }))
);
const NotificationsView = React.lazy(() =>
  import('./views/NotificationsView').then((m) => ({
    default: m.NotificationsView,
  }))
);
const MeetingPopoutWindow = React.lazy(() =>
  import('./views/MeetingPopoutWindow').then((m) => ({
    default: m.MeetingPopoutWindow,
  }))
);
const TaskDetailModal = React.lazy(() =>
  import('./components/TaskDetailModal').then((m) => ({
    default: m.TaskDetailModal,
  }))
);
const OnboardingView = React.lazy(() =>
  import('./views/OnboardingView').then((m) => ({ default: m.OnboardingView }))
);

/** 회계·결산 모드는 권한 있는 임원·회계 진입 시에만 지연 로드하여 일반 팀원 번들을 가볍게 유지 */
const FinanceWorkspaceShell = React.lazy(
  () => import('./finance/FinanceWorkspaceShell')
);

const CLOUD_SAVE_DEBOUNCE_MS = 400;
const VISIBILITY_CHECK_THROTTLE_MS = SYNC_FOCUS_THROTTLE_MS;
const DRIVE_QUOTA_DEFER_MS = 1800;
const DRIVE_QUOTA_IDLE_TIMEOUT_MS = 2000;
const DRIVE_HIERARCHY_SECTION_SPECS: ReadonlyArray<{
  code: Exclude<DriveHierarchyFolderKey, 'term'>;
  requiresFinanceAccess: boolean;
}> = [
  { code: '01_월례회_자료', requiresFinanceAccess: false },
  { code: '02_공통_연간자료', requiresFinanceAccess: false },
  { code: '03_행사별_TF', requiresFinanceAccess: false },
  { code: '04_회계_결산', requiresFinanceAccess: true },
];
const MIN_FISCAL_YEAR = 2020;
const MAX_FISCAL_YEAR = 2099;
const FISCAL_YEAR_REGEX = /(20\d{2})/;

function ShellLoadingFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface-canvas px-4">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-xs">
        <AppBrandMark variant="symbol" className="h-9 w-auto animate-pulse" />
      </div>
    </div>
  );
}

function TabLoadingFallback() {
  return (
    <div
      aria-busy="true"
      aria-label="화면 불러오는 중"
      className="space-y-t4 pt-2 md:pt-0"
    >
      <div className="h-9 w-40 animate-pulse rounded-xl bg-line/80" />
      <div className="space-y-t3 rounded-2xl bg-white p-t4 shadow-card">
        <div className="h-4 w-1/3 animate-pulse rounded-lg bg-surface-canvas" />
        <div className="h-20 w-full animate-pulse rounded-xl bg-surface-canvas" />
        <div className="h-20 w-full animate-pulse rounded-xl bg-surface-canvas" />
      </div>
    </div>
  );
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
    (prev.etcNotes || '') !== (next.etcNotes || '') ||
    JSON.stringify(prev.etcAgendas || []) !==
      JSON.stringify(next.etcAgendas || []) ||
    JSON.stringify(prev.eventOpinions || []) !==
      JSON.stringify(next.eventOpinions || []) ||
    JSON.stringify(prev.roleNotes || []) !==
      JSON.stringify(next.roleNotes || []) ||
    (prev.transcript || '') !== (next.transcript || '') ||
    JSON.stringify(prev.agendaItems) !== JSON.stringify(next.agendaItems) ||
    JSON.stringify(prev.decisions) !== JSON.stringify(next.decisions) ||
    JSON.stringify(prev.actionItems) !== JSON.stringify(next.actionItems) ||
    JSON.stringify(prev.attendeeMemberIds) !==
      JSON.stringify(next.attendeeMemberIds)
  );
}

function parseFiscalYearFromTerm(
  term?: {
    name: string;
    startDate?: string;
  } | null
): number {
  const fromName = term?.name.match(FISCAL_YEAR_REGEX)?.[1];
  const fromStart = term?.startDate?.slice(0, 4);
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

function createLazyLocalDemoRepository(): DataRepository {
  const instancePromise: Promise<DataRepository> = import(
    './repositories/LocalDemoRepository'
  ).then((m) => new m.LocalDemoRepository());

  return {
    mode: 'local_demo',
    getCurrentSession: () => instancePromise.then((r) => r.getCurrentSession()),
    signInWithGoogle: () => instancePromise.then((r) => r.signInWithGoogle()),
    signOut: () => instancePromise.then((r) => r.signOut()),
    joinWithInviteCode: (params) =>
      instancePromise.then((r) => r.joinWithInviteCode(params)),
    loadSnapshot: () => instancePromise.then((r) => r.loadSnapshot()),
    saveSnapshot: (snapshot) =>
      instancePromise.then((r) => r.saveSnapshot(snapshot)),
    resetDemoData: () => instancePromise.then((r) => r.resetDemoData!()),
    switchDemoMember: (memberId) =>
      instancePromise.then((r) => r.switchDemoMember!(memberId)),
    savePushSubscription: (memberId, subscription) =>
      instancePromise.then((r) =>
        r.savePushSubscription(memberId, subscription)
      ),
    dispatchReminder: (payload) =>
      instancePromise.then((r) => r.dispatchReminder(payload)),
  };
}

function createRepository(): DataRepository {
  const cfg = getSupabaseEnvConfig();
  if (cfg.isConfigured) {
    return new SupabaseRepository();
  }
  if (
    import.meta.env.VITE_APP_EDITION === 'production' ||
    IS_PRODUCTION_EDITION
  ) {
    return new GoogleDirectRepository();
  }
  return createLazyLocalDemoRepository();
}

export default function App() {
  const [mustInstallPwa, setMustInstallPwa] = useState<boolean>(() =>
    shouldEnforceMobilePwaGate()
  );

  useEffect(() => {
    const syncGate = () => setMustInstallPwa(shouldEnforceMobilePwaGate());
    const mqStandalone = window.matchMedia?.('(display-mode: standalone)');
    const mqFullscreen = window.matchMedia?.('(display-mode: fullscreen)');
    const mqMinimalUi = window.matchMedia?.('(display-mode: minimal-ui)');

    mqStandalone?.addEventListener?.('change', syncGate);
    mqFullscreen?.addEventListener?.('change', syncGate);
    mqMinimalUi?.addEventListener?.('change', syncGate);
    window.addEventListener('pageshow', syncGate);
    document.addEventListener('visibilitychange', syncGate);

    return () => {
      mqStandalone?.removeEventListener?.('change', syncGate);
      mqFullscreen?.removeEventListener?.('change', syncGate);
      mqMinimalUi?.removeEventListener?.('change', syncGate);
      window.removeEventListener('pageshow', syncGate);
      document.removeEventListener('visibilitychange', syncGate);
    };
  }, []);

  if (mustInstallPwa) {
    return <MobilePwaInstallGate />;
  }

  return <AppShell />;
}

function AppShell() {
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
  const [launchSplashVisible, setLaunchSplashVisible] = useState<boolean>(() =>
    shouldShowLaunchSplash()
  );
  const [shouldShowIosIconNotice, setShouldShowIosIconNotice] = useState<boolean>(
    () => {
      captureIosIconVersionFromLocation();
      return shouldShowIosIconUpdateNotice();
    }
  );
  const [iosIconNoticeDismissedThisVisit, setIosIconNoticeDismissedThisVisit] =
    useState<boolean>(false);
  const prevWorkspaceReadyRef = useRef<boolean>(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [rememberedAccount, setRememberedAccount] =
    useState<RememberedAccountInfo | null>(null);
  const [bootNetworkError, setBootNetworkError] = useState<{
    message: string;
    cachedBootstrap: CachedBootstrapData | null;
  } | null>(null);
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
  const lastSubmittedSnapshotRef = useRef<AppSnapshot | null>(null);
  const [driveQuota, setDriveQuota] = useState<DriveQuotaInfo | null>(null);
  const [activeTermId, setActiveTermId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ActiveTab>('hub');
  const [appMode, setAppMode] = useState<'collab' | 'finance'>('collab');
  const [financeInitialView, setFinanceInitialView] =
    useState<FinanceViewMode>('ledger');
  const [financeActiveView, setFinanceActiveView] =
    useState<FinanceViewMode>('ledger');
  const [eventsSubTab, setEventsSubTab] = useState<EventsHubSubTab>('list');
  const [isEventWorkspaceOpen, setIsEventWorkspaceOpen] = useState(false);
  const [workspaceInitialSubTab, setWorkspaceInitialSubTab] =
    useState<WorkspaceSubTab>('tasks');
  const workspaceInitialSubTabRef = useRef<WorkspaceSubTab>(workspaceInitialSubTab);
  workspaceInitialSubTabRef.current = workspaceInitialSubTab;
  const replaceNextRouteRef = useRef(false);
  const [workspaceSubTabNonce, setWorkspaceSubTabNonce] = useState(0);
  const [workspaceReturnOrigin, setWorkspaceReturnOrigin] =
    useState<WorkspaceReturnOrigin>('events');
  const [departmentSubTab, setDepartmentSubTab] =
    useState<DepartmentSubTab>('org');
  const manuallySelectedDeptTabMemberRef = useRef<string | null>(null);
  const [adminSubTab, setAdminSubTab] =
    useState<AdminOperationsSubTab>('notify');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [focusedTaskSignal, setFocusedTaskSignal] = useState<{
    taskId: string;
    nonce: number;
  } | null>(null);
  const [hasMountedTaskModal, setHasMountedTaskModal] = useState(false);
  useEffect(() => {
    if (openTaskId) setHasMountedTaskModal(true);
  }, [openTaskId]);
  const [toast, setToast] = useState<string | null>(null);
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [termSwitcherOpen, setTermSwitcherOpen] = useState(false);
  const [eventSwitcherOpen, setEventSwitcherOpen] = useState(false);
  const [eventSwitcherQuery, setEventSwitcherQuery] = useState('');
  const [createEventSignal, setCreateEventSignal] = useState(0);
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

  useEffect(() => {
    return backNavigationManager.install({
      onToast: showToast,
      onRestoreRoute: (route) => {
        setAppMode(route.appMode);
        setActiveTab(route.activeTab as ActiveTab);
        setEventsSubTab(route.eventsSubTab as EventsHubSubTab);
        setIsEventWorkspaceOpen(route.isEventWorkspaceOpen);
        setSelectedEventId(route.selectedEventId);
        const nextWorkspaceSubTab = route.workspaceSubTab as WorkspaceSubTab;
        if (workspaceInitialSubTabRef.current !== nextWorkspaceSubTab) {
          setWorkspaceInitialSubTab(nextWorkspaceSubTab);
          setWorkspaceSubTabNonce((n) => n + 1);
        }
        setDepartmentSubTab(route.departmentSubTab as DepartmentSubTab);
        setAdminSubTab(route.adminSubTab as AdminOperationsSubTab);
        const nextFinanceView = route.financeView as FinanceViewMode;
        setFinanceActiveView(nextFinanceView);
        setFinanceInitialView(nextFinanceView);
      },
    });
  }, [showToast]);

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
    lastSubmittedSnapshotRef.current = pending;
    await enqueueRepoOperation(async () => {
      try {
        await repo.saveSnapshot(pending);
      } catch {
        showToast('클라우드 저장 중 오류가 발생했습니다.');
      }
    });
  }, [repo, enqueueRepoOperation, showToast]);

  const runBootSync = useCallback(
    async (options?: {
      forceRefresh?: boolean;
      isCancelled?: () => boolean;
    }): Promise<void> => {
      const isCancelled = options?.isCancelled ?? (() => false);
      try {
        if (repo.bootstrapSessionAndSync) {
          const outcome = await repo.bootstrapSessionAndSync({
            forceRefresh: options?.forceRefresh,
          });
          if (isCancelled()) return;

          const syncRepoStatus = () => {
            setCloudStatus(repo.getCloudStatus?.() ?? null);
            setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
            setPendingAccessState(repo.getPendingAccessState?.() ?? null);
            setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
          };

          const applyTermForSnapshot = (snap: AppSnapshot) => {
            const defaultTerm =
              snap.terms.find((t) => t.isActive) || snap.terms[0];
            if (defaultTerm) {
              setActiveTermId((prev) =>
                prev && snap.terms.some((t) => t.id === prev)
                  ? prev
                  : defaultTerm.id
              );
            }
          };

          if (outcome.status === 'ready') {
            if (!pendingCloudSnapshotRef.current) {
              applySnapshotState(outcome.snapshot);
            }
            applyTermForSnapshot(outcome.snapshot);
            setSession(outcome.session);
            setRememberedAccount(null);
            setBootNetworkError(null);
            syncRepoStatus();
            return;
          }

          if (outcome.status === 'needs_auth') {
            applySnapshotState(outcome.snapshot);
            applyTermForSnapshot(outcome.snapshot);
            setSession(null);
            setRememberedAccount(outcome.rememberedAccount ?? null);
            setBootNetworkError(null);
            syncRepoStatus();
            return;
          }

          if (
            outcome.status === 'pending_access' ||
            outcome.status === 'pending_invite'
          ) {
            applySnapshotState(outcome.snapshot);
            applyTermForSnapshot(outcome.snapshot);
            setSession(null);
            setRememberedAccount(null);
            setBootNetworkError(null);
            syncRepoStatus();
            return;
          }

          // outcome.status === 'network_error'
          applySnapshotState(outcome.fallbackSnapshot);
          applyTermForSnapshot(outcome.fallbackSnapshot);
          setSession(null);
          setBootNetworkError({
            message: outcome.error,
            cachedBootstrap: outcome.cachedBootstrap,
          });
          syncRepoStatus();
          return;
        }

        const currentSession = await repo.getCurrentSession();
        if (isCancelled()) return;
        const loadedSnapshot = await repo.loadSnapshot();
        if (isCancelled()) return;
        if (!pendingCloudSnapshotRef.current) {
          applySnapshotState(loadedSnapshot);
        }
        const defaultTerm =
          loadedSnapshot.terms.find((t) => t.isActive) || loadedSnapshot.terms[0];
        if (defaultTerm) {
          setActiveTermId((prev) =>
            prev && loadedSnapshot.terms.some((t) => t.id === prev)
              ? prev
              : defaultTerm.id
          );
        }
        setSession(currentSession);
        setRememberedAccount(null);
        setBootNetworkError(null);
        setCloudStatus(repo.getCloudStatus?.() ?? null);
        setPendingGoogleProfile(repo.getPendingGoogleProfile?.() ?? null);
        setPendingAccessState(repo.getPendingAccessState?.() ?? null);
        setPendingAccessCount(repo.getPendingAccessCount?.() ?? 0);
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    },
    [repo, applySnapshotState]
  );

  useEffect(() => {
    let cancelled = false;
    captureWorkspaceFolderIdFromLocation();
    const capturedCode = captureAiAccessCodeFromLocation();
    if (capturedCode) {
      showToast('부서 공용 AI 접근 코드가 자동 적용되었습니다.');
    }
    void runBootSync({ isCancelled: () => cancelled });
    return () => {
      cancelled = true;
    };
  }, [runBootSync, showToast]);

  // 온보딩(!session) 또는 재연결 필요 상태일 때 Google OAuth 클라이언트를 사전 예열해
  // 사용자 클릭 시 Safari 제스처 유실 없이 동기적으로 인증 팝업을 띄울 수 있도록 보장
  const needsGoogleAuthWarmup =
    repo.mode === 'google_direct' &&
    (!session ||
      cloudStatus?.syncState === 'needs_auth' ||
      cloudStatus?.syncState === 'error');

  useEffect(() => {
    if (!needsGoogleAuthWarmup) return;
    warmGoogleAuthClient();
  }, [needsGoogleAuthWarmup]);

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
      if (pendingCloudSnapshotRef.current) {
        // 저장 도중 추가 로컬 수정이 대기 중이면 병합 결과를 버리지 않고 3-Way 재병합해 유실·회귀 방지
        const remerged = mergeSnapshotsThreeWay(
          lastSubmittedSnapshotRef.current,
          pendingCloudSnapshotRef.current,
          detail.snapshot
        );
        pendingCloudSnapshotRef.current = remerged.merged;
        applySnapshotState(remerged.merged);
      } else {
        applySnapshotState(detail.snapshot);
      }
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

  const isMeetingPopoutMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('popout') === 'meeting';

  useEffect(() => {
    if (isMeetingPopoutMode) return;
    if (repo.mode !== 'google_direct') return;
    if (!session && !pendingAccessState) return;

    const stopPoller = startAdaptiveSyncPoller({
      onPoll: async () => {
        if (pendingCloudSnapshotRef.current) return 'skipped';
        if (session && isUserActivelyEditing()) return 'skipped';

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
            return 'ok';
          }

          if (!session) return 'skipped';

          const check = await repo.checkRemoteUpdate?.();
          if (check?.hasRemoteUpdate) {
            if (pendingCloudSnapshotRef.current || isUserActivelyEditing()) {
              return 'skipped';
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
          return 'ok';
        } catch {
          // 오프라인 또는 인증 만료 시 백오프 적용 및 헤더 상태 칩으로 자연 노출
          return 'error';
        }
      },
    });

    // 탭 전환·앱 닫힘 시 디바운스 대기 중인 로컬 변경을 지체 없이 즉시 업로드
    const flushOnLeave = () => {
      if (pendingCloudSnapshotRef.current) {
        void flushPendingCloudSave();
      }
    };
    const handleVisibilityLeave = () => {
      if (document.visibilityState === 'hidden') {
        flushOnLeave();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityLeave);
    window.addEventListener('pagehide', flushOnLeave);

    return () => {
      stopPoller();
      document.removeEventListener('visibilitychange', handleVisibilityLeave);
      window.removeEventListener('pagehide', flushOnLeave);
    };
  }, [
    isMeetingPopoutMode,
    repo,
    session,
    pendingAccessState,
    enqueueRepoOperation,
    applySnapshotState,
    flushPendingCloudSave,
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
      lastSubmittedSnapshotRef.current = next;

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

  const isRouteReady =
    !loading &&
    Boolean(snapshot) &&
    Boolean(activeTerm) &&
    Boolean(session) &&
    Boolean(currentMember) &&
    Boolean(capabilities);

  useEffect(() => {
    if (!isRouteReady) return;
    const shouldReplace = replaceNextRouteRef.current;
    replaceNextRouteRef.current = false;
    backNavigationManager.recordRoute(
      {
        appMode,
        activeTab,
        eventsSubTab,
        isEventWorkspaceOpen,
        selectedEventId,
        workspaceSubTab: workspaceInitialSubTab,
        departmentSubTab,
        adminSubTab,
        financeView: financeActiveView,
      },
      shouldReplace ? { replace: true } : undefined
    );
  }, [
    isRouteReady,
    appMode,
    activeTab,
    eventsSubTab,
    isEventWorkspaceOpen,
    selectedEventId,
    workspaceInitialSubTab,
    departmentSubTab,
    adminSubTab,
    financeActiveView,
  ]);

  const handleSelectDepartmentSubTab = useCallback(
    (tab: DepartmentSubTab) => {
      manuallySelectedDeptTabMemberRef.current = currentMember?.id || '__manual__';
      setDepartmentSubTab(tab);
    },
    [currentMember?.id]
  );

  // 비공개 조직도 열람 권한이 없는 멤버는 청년부 탭 최초 진입 시 잠금 화면 대신 순번표로 바로 진입
  useEffect(() => {
    if (!snapshot || !activeTerm || !currentMember) return;
    if (manuallySelectedDeptTabMemberRef.current === currentMember.id) return;
    const canViewOrg = canViewOrgChart(snapshot, activeTerm.id, currentMember.id);
    if (!canViewOrg && departmentSubTab === 'org') {
      replaceNextRouteRef.current = true;
      setDepartmentSubTab('rotations');
    }
  }, [snapshot, activeTerm, currentMember, departmentSubTab]);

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

  const openEventWorkspace = useCallback(
    (
      eventId: string,
      subTab: WorkspaceSubTab = 'tasks',
      origin: WorkspaceReturnOrigin = 'events'
    ) => {
      setSelectedEventId(eventId);
      setWorkspaceInitialSubTab(subTab);
      setWorkspaceSubTabNonce((n) => n + 1);
      setWorkspaceReturnOrigin(origin);
      setIsEventWorkspaceOpen(true);
      setActiveTab('events');
    },
    []
  );

  const exitEventWorkspace = useCallback(() => {
    if (backNavigationManager.goBackInTrail()) {
      return;
    }
    setIsEventWorkspaceOpen(false);
    if (
      workspaceReturnOrigin === 'hub' ||
      workspaceReturnOrigin === 'meetings' ||
      workspaceReturnOrigin === 'notifications' ||
      workspaceReturnOrigin === 'admin'
    ) {
      setActiveTab(workspaceReturnOrigin);
    } else {
      setActiveTab('events');
    }
  }, [workspaceReturnOrigin]);

  /** 모든 화면(알림·허브·일정표·회의록·작업실)에서 업무 클릭 시 해당 행사의 작업실로 일원화 진입 */
  const openTaskInWorkspace = useCallback(
    (
      taskId: string,
      fallbackEventId?: string,
      options?: { openModal?: boolean }
    ) => {
      const targetTask = snapshot?.tasks.find((t) => t.id === taskId);
      const targetEventId = targetTask?.eventId || fallbackEventId;
      if (targetEventId) {
        setSelectedEventId(targetEventId);
      }
      setWorkspaceInitialSubTab('tasks');
      setWorkspaceSubTabNonce((n) => n + 1);
      setFocusedTaskSignal({ taskId, nonce: Date.now() });
      const resolvedOrigin: WorkspaceReturnOrigin =
        activeTab === 'hub' ||
        activeTab === 'meetings' ||
        activeTab === 'notifications' ||
        activeTab === 'admin'
          ? activeTab
          : 'events';
      setWorkspaceReturnOrigin(resolvedOrigin);
      setIsEventWorkspaceOpen(true);
      setActiveTab('events');
      if (options?.openModal !== false) {
        setOpenTaskId(taskId);
      }
    },
    [snapshot?.tasks, activeTab]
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
    if (!snapshot || !session) return;
    let cancelled = false;
    let idleId: number | null = null;
    const runProbe = () => {
      if (cancelled) return;
      const latest = snapshotRef.current;
      if (latest) {
        void refreshDriveQuota(latest);
      }
    };
    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        idleId = (
          window as Window & {
            requestIdleCallback: (
              cb: () => void,
              opts?: { timeout: number }
            ) => number;
          }
        ).requestIdleCallback(runProbe, {
          timeout: DRIVE_QUOTA_IDLE_TIMEOUT_MS,
        });
      } else {
        runProbe();
      }
    }, DRIVE_QUOTA_DEFER_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (
        idleId !== null &&
        typeof window !== 'undefined' &&
        'cancelIdleCallback' in window
      ) {
        (
          window as Window & { cancelIdleCallback: (id: number) => void }
        ).cancelIdleCallback(idleId);
      }
    };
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

  const handleUploadMeetingAudioToDrive = async (params: {
    scope: MeetingNoteScope;
    eventId?: string;
    file: File;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }): Promise<MeetingAudioAttachment | null> => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return null;
    const event =
      params.scope === 'EVENT_TF' && params.eventId
        ? latest.events.find((e) => e.id === params.eventId)
        : undefined;

    const result = await fileHub.uploadMeetingAudioToDrive({
      workspaceId: latest.workspace.id,
      termId: activeTerm.id,
      termName: activeTerm.name,
      scope: params.scope,
      eventId: event?.id,
      eventTitle: event?.title,
      rootFolderName:
        latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
      file: params.file,
      uploadedByMemberId: currentMember.id,
      onProgress: params.onProgress,
      signal: params.signal,
    });

    if (result.driveFileItem || result.rootFolderUrl || result.eventFolderUrl) {
      commitSnapshot((prev) => ({
        ...prev,
        workspace: result.rootFolderUrl
          ? { ...prev.workspace, driveRootFolderUrl: result.rootFolderUrl }
          : prev.workspace,
        events:
          event && (result.eventFolderUrl || result.eventFolderId)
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
        driveFiles: result.driveFileItem
          ? [result.driveFileItem, ...(prev.driveFiles || [])]
          : prev.driveFiles,
      }));
    }

    return result.attachment;
  };

  const handleListMeetingAudioFromDrive = useCallback(
    async (params: {
      scope: MeetingNoteScope;
      eventId?: string;
    }): Promise<DriveBackedMeetingAudioItem[]> => {
      const latest = snapshotRef.current || snapshot;
      if (!latest || !activeTerm || !fileHub.listMeetingAudioFromDrive) return [];
      const event =
        params.scope === 'EVENT_TF' && params.eventId
          ? latest.events.find((e) => e.id === params.eventId)
          : undefined;
      return fileHub.listMeetingAudioFromDrive({
        termName: activeTerm.name,
        scope: params.scope,
        eventTitle: event?.title,
        eventDriveFolderId: event?.driveFolderId,
        rootFolderName:
          latest.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
      });
    },
    [snapshot, activeTerm, fileHub]
  );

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
      setRememberedAccount(null);
      setBootNetworkError(null);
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
    setRememberedAccount(null);
    setBootNetworkError(null);
    setPendingGoogleProfile(null);
    setPendingAccessState(null);
    setPendingAccessCount(0);
    setAccessRequests([]);
    setCloudStatus(repo.getCloudStatus?.() ?? null);
  };

  const handleRetryBootSync = useCallback(async () => {
    await runBootSync({ forceRefresh: true });
  }, [runBootSync]);

  const handleContinueOfflineCached = useCallback(() => {
    const cached = bootNetworkError?.cachedBootstrap;
    if (!cached) return;
    applySnapshotState(cached.snapshot);
    const defaultTerm =
      cached.snapshot.terms.find((t) => t.isActive) || cached.snapshot.terms[0];
    if (defaultTerm) {
      setActiveTermId(defaultTerm.id);
    }
    setSession(cached.session);
    setBootNetworkError(null);
  }, [bootNetworkError, applySnapshotState]);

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
      setRememberedAccount(null);
      setBootNetworkError(null);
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
        const failedRevokeCount = res.failedRevokeEmails?.length ?? 0;
        if (failedRevokeCount > 0) {
          const ownerLabel =
            res.financeRootFolderOwnerEmail || '폴더 소유자(등주교회 계정)';
          showToast(
            `${DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME} 권한 부여 완료 · ${failedRevokeCount}명 회수는 소유자(${ownerLabel})에서 실행해 주세요.`
          );
        } else {
          showToast(
            `${DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME} 권한 동기화 완료 (${parts.join(' · ')})`
          );
        }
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

  const handleUpdatePendingAccessName = useCallback(
    async (displayName: string) => {
      if (!repo.updatePendingAccessName) return;
      try {
        const updated = await enqueueRepoOperation(() =>
          repo.updatePendingAccessName!(displayName)
        );
        if (updated) {
          setPendingAccessState(updated);
        }
        showToast('청년부 실명을 저장했습니다.');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '실명 저장에 실패했습니다.'
        );
        throw err;
      }
    },
    [repo, enqueueRepoOperation, showToast]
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
            `${result.approvedEmails.length}명의 리더십 접근을 승인했습니다.${skippedNote}`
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
    if (activeTab === 'admin') {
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

  // 공용 협업 루트 폴더의 실제 소유자(등주교회 계정 등 rootFolderOwnedByMe === true)가 입장했을 때만
  // 미개설 재정 전용 Drive 폴더를 자동 프로비저닝한다. (임원·교역자 등 공유 계정의 개인 드라이브 자동 생성 차단)
  useEffect(() => {
    if (
      repo.mode !== 'google_direct' ||
      !session ||
      !canManageTermForQueue ||
      !canManageFinanceForDrive ||
      !cloudStatus?.rootFolderId ||
      cloudStatus?.rootFolderOwnedByMe !== true ||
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
    cloudStatus?.rootFolderOwnedByMe,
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
    const requiredSections = DRIVE_HIERARCHY_SECTION_SPECS.filter(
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

  const handleAddTaskChecklistItem = (taskId: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const nextChecklist = [
          ...t.checklist,
          { id: createId('chk'), text: trimmed, done: false },
        ];
        return applyTaskChecklistUpdate(t, nextChecklist);
      }),
    }));
  };

  const handleDeleteTaskChecklistItem = (taskId: string, itemId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const nextChecklist = t.checklist.filter((c) => c.id !== itemId);
        return applyTaskChecklistUpdate(t, nextChecklist);
      }),
    }));
  };

  const handleUpdateTaskChecklistItem = (
    taskId: string,
    itemId: string,
    text: string
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const nextChecklist = t.checklist.map((c) =>
          c.id === itemId ? { ...c, text: trimmed } : c
        );
        return {
          ...t,
          checklist: nextChecklist,
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
  };

  /**
   * TF가 행사 업무 또는 체크리스트의 담당자로 회장(대표 소통 창구)을 새로 지정했을 때만 알림 발송.
   */
  const dispatchPresidentAssignmentNotice = async (params: {
    latestSnapshot: AppSnapshot;
    eventId: string;
    taskId: string;
    taskTitle: string;
    checklistText?: string;
    recipientIds: string[];
  }) => {
    if (!activeTerm || !currentMember || params.recipientIds.length === 0) return;
    const event = params.latestSnapshot.events.find(
      (e) => e.id === params.eventId
    );
    const primaryRole = getPrimaryTfContactStandingRole(
      params.latestSnapshot,
      activeTerm.id
    );
    const roleName = primaryRole?.name || '회장';
    const recipientNames = params.recipientIds
      .map(
        (id) =>
          params.latestSnapshot.members.find((m) => m.id === id)?.name || ''
      )
      .filter(Boolean)
      .join('·');

    const title = params.checklistText
      ? `[${event?.title || '행사'}] 체크리스트 담당 지정`
      : `[${event?.title || '행사'}] 업무 담당 지정`;
    const body = params.checklistText
      ? `${currentMember.name}님이 "${params.taskTitle}" · "${params.checklistText}" 담당자로 지정했습니다.`
      : `${currentMember.name}님이 "${params.taskTitle}" 업무 담당자로 지정했습니다.`;

    await enqueueRepoOperation(async () => {
      await repo.dispatchReminder({
        workspaceId: params.latestSnapshot.workspace.id,
        termId: activeTerm.id,
        eventId: params.eventId,
        taskId: params.taskId,
        recipientMemberIds: params.recipientIds,
        senderMemberId: currentMember.id,
        kind: 'MANUAL_REMINDER',
        title,
        body,
      });
      const refreshed = await repo.loadSnapshot();
      applySnapshotState(refreshed);
    });

    showToast(
      recipientNames
        ? `${roleName}(${recipientNames})에게 담당 지정 알림을 보냈습니다.`
        : `${roleName}에게 담당 지정 알림을 보냈습니다.`
    );
  };

  const handleCreateTask = (newTask: TaskItem) => {
    const base = snapshotRef.current || snapshot;
    const event = base?.events.find((e) => e.id === newTask.eventId);
    const presidentIds =
      base && activeTerm ? getPrimaryContactMemberIds(base, activeTerm.id) : [];
    const newlyAssignedPresidentIds =
      base &&
      activeTerm &&
      currentMember &&
      event
        ? (() => {
            const owners = new Set(
              resolveTaskAndChecklistOwnerMembers(base, activeTerm.id, newTask).map(
                (m) => m.id
              )
            );
            return presidentIds.filter(
              (pid) => owners.has(pid) && pid !== currentMember.id
            );
          })()
        : [];

    if (newlyAssignedPresidentIds.length > 0) {
      void (async () => {
        const committed = await commitSnapshot(
          (prev) => ({
            ...prev,
            tasks: [...prev.tasks, newTask],
          }),
          { immediate: true }
        );
        const latest = committed || snapshotRef.current || base;
        if (!latest) return;
        await dispatchPresidentAssignmentNotice({
          latestSnapshot: latest,
          eventId: newTask.eventId,
          taskId: newTask.id,
          taskTitle: newTask.title,
          recipientIds: newlyAssignedPresidentIds,
        });
      })();
      return;
    }

    commitSnapshot((prev) => ({
      ...prev,
      tasks: [...prev.tasks, newTask],
    }));
    showToast('새 업무를 등록했습니다.');
  };

  const handleUpdateTask = (updated: TaskItem) => {
    const base = snapshotRef.current || snapshot;
    const prevTask = base?.tasks.find((t) => t.id === updated.id);
    const presidentIds =
      base && activeTerm ? getPrimaryContactMemberIds(base, activeTerm.id) : [];

    const newlyAssignedPresidentIds =
      base && activeTerm && currentMember && prevTask && presidentIds.length > 0
        ? (() => {
            const prevOwners = new Set(
              resolveTaskOwnerMembers(base, activeTerm.id, prevTask).map(
                (m) => m.id
              )
            );
            const nextOwners = new Set(
              resolveTaskOwnerMembers(base, activeTerm.id, updated).map(
                (m) => m.id
              )
            );
            return presidentIds.filter(
              (pid) =>
                !prevOwners.has(pid) &&
                nextOwners.has(pid) &&
                pid !== currentMember.id
            );
          })()
        : [];

    if (newlyAssignedPresidentIds.length > 0) {
      void (async () => {
        const committed = await commitSnapshot(
          (prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
          }),
          { immediate: true }
        );
        const latest = committed || snapshotRef.current || base;
        if (!latest) return;
        await dispatchPresidentAssignmentNotice({
          latestSnapshot: latest,
          eventId: updated.eventId,
          taskId: updated.id,
          taskTitle: updated.title,
          recipientIds: newlyAssignedPresidentIds,
        });
      })();
      return;
    }

    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
    }));
  };

  const handleToggleTaskChecklistAssignee = (
    taskId: string,
    itemId: string,
    memberId: string
  ) => {
    const base = snapshotRef.current || snapshot;
    const targetTask = base?.tasks.find((t) => t.id === taskId);
    const targetItem = targetTask?.checklist.find((c) => c.id === itemId);
    if (!base || !targetTask || !targetItem) return;

    const currentIds = targetItem.assigneeMemberIds || [];
    const isAdding = !currentIds.includes(memberId);
    const nextIds = isAdding
      ? [...currentIds, memberId]
      : currentIds.filter((id) => id !== memberId);

    const presidentIds = activeTerm
      ? getPrimaryContactMemberIds(base, activeTerm.id)
      : [];
    const shouldNotifyPresident =
      isAdding &&
      Boolean(currentMember) &&
      presidentIds.includes(memberId) &&
      memberId !== currentMember?.id;

    const applyAssigneeUpdate = (prev: AppSnapshot): AppSnapshot => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        return {
          ...t,
          checklist: t.checklist.map((c) =>
            c.id === itemId
              ? {
                  ...c,
                  assigneeMemberIds: nextIds.length > 0 ? nextIds : undefined,
                }
              : c
          ),
          updatedAt: new Date().toISOString(),
        };
      }),
    });

    if (shouldNotifyPresident) {
      void (async () => {
        const committed = await commitSnapshot(applyAssigneeUpdate, {
          immediate: true,
        });
        const latest = committed || snapshotRef.current || base;
        if (!latest) return;
        await dispatchPresidentAssignmentNotice({
          latestSnapshot: latest,
          eventId: targetTask.eventId,
          taskId: targetTask.id,
          taskTitle: targetTask.title,
          checklistText: targetItem.text,
          recipientIds: [memberId],
        });
      })();
      return;
    }

    commitSnapshot(applyAssigneeUpdate);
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
    isRecruitingTf: boolean;
    advisoryTfCapacity?: number;
    customTfRoleSuggestions?: string[];
    planMeta?: EventPlanMeta;
    templateId?: string;
    stayOnCurrentTab?: boolean;
    initialAssigneeMemberIds?: string[];
  }) => {
    if (!snapshot || !activeTerm || !currentMember) return;

    const newEvent: EventItem = {
      id: createId('evt'),
      termId: activeTerm.id,
      title: params.title,
      description: params.description,
      location: params.location,
      colorToken: getEventColorToken({
        colorToken: params.colorToken || 'blue',
        planMeta: params.planMeta,
      }),
      startDate: params.startDate,
      endDate: params.endDate,
      prepLeadDays: params.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS,
      postSettleDays: params.postSettleDays ?? DEFAULT_EVENT_POST_DAYS,
      isRecruitingTf: params.isRecruitingTf,
      advisoryTfCapacity: params.advisoryTfCapacity,
      customTfRoleSuggestions:
        params.customTfRoleSuggestions && params.customTfRoleSuggestions.length > 0
          ? params.customTfRoleSuggestions
          : undefined,
      planMeta: params.planMeta,
      status: 'PLANNING',
      createdByMemberId: currentMember.id,
      createdAt: new Date().toISOString(),
    };

    const template = params.templateId
      ? snapshot.eventTemplates.find((t) => t.id === params.templateId)
      : undefined;
    const fallbackPhase =
      snapshot.phases.find((p) => p.termId === activeTerm.id)?.id || '';
    const instantiated = template
      ? instantiateFromTemplate(newEvent, template, fallbackPhase)
      : { tasks: [], rules: [] };

    const validMemberIdSet = new Set(snapshot.members.map((m) => m.id));
    const uniqueInitialAssigneeIds = Array.from(
      new Set(
        (params.initialAssigneeMemberIds || []).filter((id) =>
          validMemberIdSet.has(id)
        )
      )
    );
    const termTfRoles = snapshot.tfRoles
      .filter((r) => r.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const leadRoleDef =
      termTfRoles.find((r) => r.capabilities.canManageEventTasks) ||
      termTfRoles[0];
    const memberRoleDef =
      termTfRoles.find((r) => !r.capabilities.canManageEventTasks) ||
      leadRoleDef;
    const joinedAt = new Date().toISOString();
    const initialTfAssignments =
      leadRoleDef && uniqueInitialAssigneeIds.length > 0
        ? uniqueInitialAssigneeIds.map((memberId, idx) => ({
            id: createId('tfa'),
            eventId: newEvent.id,
            memberId,
            tfRoleId:
              (idx === 0 ? leadRoleDef : memberRoleDef)?.id || leadRoleDef.id,
            isTfLead: idx === 0,
            assignedByMode: 'ADMIN_ASSIGNED' as const,
            joinedAt,
          }))
        : [];

    commitSnapshot((prev) => ({
      ...prev,
      events: [...prev.events, newEvent],
      tasks: [...prev.tasks, ...instantiated.tasks],
      notificationRules: [...prev.notificationRules, ...instantiated.rules],
      tfAssignments:
        initialTfAssignments.length > 0
          ? [...prev.tfAssignments, ...initialTfAssignments]
          : prev.tfAssignments,
    }));

    setSelectedEventId(newEvent.id);
    if (!params.stayOnCurrentTab) {
      openEventWorkspace(newEvent.id, 'tasks', 'events');
    }
    showToast(
      template
        ? `"${newEvent.title}" 행사와 표준 업무 ${instantiated.tasks.length}건을 생성했습니다.`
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
      colorToken: getEventColorToken(updated),
    };
    let movedLinkedTaskCount = 0;
    commitSnapshot(
      (prev) => {
        const old = prev.events.find((e) => e.id === normalizedEvent.id);
        const dateChanged = Boolean(
          old && old.startDate !== normalizedEvent.startDate
        );
        const shouldCascade = cascadeTaskDates && dateChanged;
        if (shouldCascade) {
          movedLinkedTaskCount = prev.tasks.filter(
            (t) =>
              t.eventId === normalizedEvent.id && isTaskDateLinkedToEvent(t)
          ).length;
        }
        return {
          ...prev,
          events: prev.events.map((e) =>
            e.id === normalizedEvent.id ? normalizedEvent : e
          ),
          tasks: shouldCascade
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
      movedLinkedTaskCount > 0
        ? `행사 일정과 연동된 업무 ${movedLinkedTaskCount}건의 마감일을 함께 업데이트했습니다.`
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

  const handleDeleteEvent = (eventId: string) => {
    if (!capabilities?.canManageAllEvents && !capabilities?.canManageTerm) {
      showToast('행사를 삭제할 권한이 없습니다.');
      return;
    }
    const currentSnap = snapshotRef.current || snapshot;
    if (!currentSnap) return;

    const preview = removeEventFromSnapshot(currentSnap, eventId);
    if (!preview.deletedEvent) return;

    const deletedTitle = preview.deletedEvent.title;
    const deletedTaskIds = preview.deletedTaskIds;
    const deletedTermId = preview.deletedEvent.termId;

    commitSnapshot(
      (prev) => removeEventFromSnapshot(prev, eventId).next,
      { immediate: true }
    );

    if (selectedEventId === eventId) {
      const remainingInTerm = currentSnap.events.filter(
        (e) => e.termId === deletedTermId && e.id !== eventId
      );
      setIsEventWorkspaceOpen(false);
      setSelectedEventId(remainingInTerm[0]?.id ?? null);
    }
    if (openTaskId && deletedTaskIds.has(openTaskId)) {
      setOpenTaskId(null);
    }

    showToast(`"${deletedTitle}" 행사를 삭제했습니다.`);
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
        void import('./utils/meetingNoteDocExporter')
          .then(({ buildMeetingNoteDocFileName, buildMeetingNoteDocumentHtml }) => {
            const htmlContent = buildMeetingNoteDocumentHtml(
              note,
              latest,
              term,
              targetEvent
            );
            const fileName = buildMeetingNoteDocFileName(note);
            return handleCreateMeetingDocOnDrive(note, htmlContent, fileName);
          })
          .then((updated) => {
            if (updated) {
              showToast('회의록 공식 문서를 최신화했습니다.');
            }
          })
          .catch(() => {
            showToast('회의록은 저장되었으나 공식 문서 자동 갱신에 실패했습니다.');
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
            ? '회의록과 연결된 보관 파일을 함께 정리했습니다.'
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

  const financeWorkspaceDefaults = useMemo(
    () => deriveFinanceWorkspaceDefaults(snapshot, activeTerm, currentMember),
    [snapshot, activeTerm, currentMember]
  );

  const handleSyncFinanceMokjangState = useCallback(
    (
      fiscalYear: number,
      nextMokjangs: MokjangGroup[],
      nextTransactions: Transaction[],
      options?: {
        syncOrgRoster?: boolean;
        preserveMirrorExpensesIfEmpty?: boolean;
      }
    ) => {
      const base = snapshotRef.current;
      if (!base) return;
      const fyKey = String(fiscalYear);
      const syncOrgRoster = Boolean(options?.syncOrgRoster);
      const preserveIfEmpty = Boolean(options?.preserveMirrorExpensesIfEmpty);

      const prevMirror = base.mokjangFinanceByYear?.[fyKey];
      const nextMirror =
        preserveIfEmpty && nextTransactions.length === 0 && prevMirror
          ? mergeMokjangAllocationsIntoMirror(
              fiscalYear,
              nextMokjangs,
              prevMirror
            )
          : buildMokjangFinanceYearMirror(
              fiscalYear,
              nextMokjangs,
              nextTransactions
            );

      const prevMirrorCompare = prevMirror
        ? JSON.stringify({
            allocations: prevMirror.allocations,
            expenses: prevMirror.expenses,
          })
        : '';
      const nextMirrorCompare = JSON.stringify({
        allocations: nextMirror.allocations,
        expenses: nextMirror.expenses,
      });
      const mirrorChanged = prevMirrorCompare !== nextMirrorCompare;

      let candidateOrg = base.orgChart;
      let orgChanged = false;
      const orgChartFy = resolveOrgChartFiscalYear(base.orgChart, base.terms);
      const orgGuardTermId =
        base.orgChart?.termId ||
        base.terms.find((t) => parseFiscalYearFromTerm(t) === fiscalYear)?.id ||
        activeTerm?.id ||
        'term_2026';
      const allowedOrgSync =
        syncOrgRoster &&
        Boolean(
          currentMember && canEditOrgChart(base, orgGuardTermId, currentMember.id)
        ) &&
        (orgChartFy === null || orgChartFy === fiscalYear);
      if (allowedOrgSync) {
        candidateOrg = buildOrgChartFromFinanceMokjangs(
          nextMokjangs,
          base.orgChart,
          orgGuardTermId,
          base.members
        );
        orgChanged =
          JSON.stringify(base.orgChart?.mokjangUnits || []) !==
          JSON.stringify(candidateOrg.mokjangUnits);
      }

      if (!mirrorChanged && !orgChanged) {
        return;
      }

      commitSnapshot((prev) => {
        const latestPrevMirror = prev.mokjangFinanceByYear?.[fyKey];
        const finalMirror =
          preserveIfEmpty && nextTransactions.length === 0 && latestPrevMirror
            ? mergeMokjangAllocationsIntoMirror(
                fiscalYear,
                nextMokjangs,
                latestPrevMirror
              )
            : nextMirror;

        let finalOrg = prev.orgChart;
        if (allowedOrgSync) {
          const prevOrgChartFy = resolveOrgChartFiscalYear(
            prev.orgChart,
            prev.terms
          );
          const targetTermId =
            prev.orgChart?.termId ||
            prev.terms.find((t) => parseFiscalYearFromTerm(t) === fiscalYear)
              ?.id ||
            activeTerm?.id ||
            'term_2026';
          if (prevOrgChartFy === null || prevOrgChartFy === fiscalYear) {
            finalOrg = buildOrgChartFromFinanceMokjangs(
              nextMokjangs,
              prev.orgChart,
              targetTermId,
              prev.members
            );
          }
        }

        return {
          ...prev,
          ...(orgChanged ? { orgChart: finalOrg } : {}),
          mokjangFinanceByYear: {
            ...(prev.mokjangFinanceByYear || {}),
            ...(mirrorChanged ? { [fyKey]: finalMirror } : {}),
          },
        };
      });
    },
    [activeTerm?.id, commitSnapshot, currentMember]
  );

  const handleSaveOrgChartBundle = (bundle: OrgChartSaveBundle) => {
    const latest = snapshotRef.current || snapshot;
    const guardTermId = activeTerm?.id || bundle.orgChart.termId;
    if (
      latest &&
      currentMember &&
      !canEditOrgChart(latest, guardTermId, currentMember.id)
    ) {
      showToast(ORG_VISIBILITY_TERMS.toastEditForbidden);
      return;
    }
    const mergedMembers = [
      ...(latest?.members || []),
      ...bundle.addedMembers.filter(
        (added) => !(latest?.members || []).some((m) => m.id === added.id)
      ),
    ];
    const activeFy =
      resolveOrgChartFiscalYear(bundle.orgChart, latest?.terms) ??
      parseFiscalYearFromTerm(activeTerm);
    const fyKey = String(activeFy);
    const existingMirror = latest?.mokjangFinanceByYear?.[fyKey];
    const syncedMokjangs = syncOrgMokjangLeadersToFinance(
      bundle.orgChart,
      mergedMembers,
      activeFy,
      existingMirror
    );

    commitSnapshot((prev) => {
      const prevMirror = prev.mokjangFinanceByYear?.[fyKey];
      const nextMirror = mergeMokjangAllocationsIntoMirror(
        activeFy,
        syncedMokjangs,
        prevMirror
      );
      const targetTermId = activeTerm?.id || bundle.orgChart.termId;
      const nextRoleIds = new Set(bundle.standingRoles.map((r) => r.id));
      const deletedRoleIds = new Set(
        prev.standingRoles
          .filter((r) => r.termId === targetTermId && !nextRoleIds.has(r.id))
          .map((r) => r.id)
      );
      const cleanedRefs = cleanupDeletedStandingRoleRefs(
        prev,
        deletedRoleIds,
        targetTermId,
        bundle.standingRoles
      );
      return {
        ...prev,
        ...cleanedRefs,
        members: [
          ...prev.members,
          ...bundle.addedMembers.filter(
            (added) => !prev.members.some((m) => m.id === added.id)
          ),
        ],
        standingRoles: bundle.standingRoles,
        memberStandingRoles: bundle.memberStandingRoles,
        orgChart: bundle.orgChart,
        mokjangFinanceByYear: {
          ...(prev.mokjangFinanceByYear || {}),
          [fyKey]: nextMirror,
        },
      };
    });

    showToast('청년부 조직도·임원·목장 배정을 저장했습니다.');
  };

  const handleToggleOrgChartLock = (nextLocked: boolean) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;
    if (!canManageOrgChartLock(latest, activeTerm.id, currentMember.id)) {
      showToast(ORG_VISIBILITY_TERMS.toastToggleForbidden);
      return;
    }
    const nowIso = new Date().toISOString();
    commitSnapshot((prev) => {
      const baseOrg = prev.orgChart || {
        termId: activeTerm.id,
        pastor: {
          name: '담당 목사님',
          roleTitle: '담당 교역자',
          note: '행정·목양 양측 총괄',
        },
        directorDeacon: {
          name: '부장 집사님',
          roleTitle: '부장집사',
          note: '행정팀 총괄',
        },
        functionalTeams: [],
        mokjangUnits: [],
        updatedAt: nowIso,
      };
      return {
        ...prev,
        orgChart: {
          ...baseOrg,
          isLocked: nextLocked,
          lockedAt: nextLocked ? nowIso : undefined,
          lockedByMemberId: nextLocked ? currentMember.id : undefined,
          lockedByName: nextLocked ? currentMember.name : undefined,
          updatedAt: nowIso,
        },
      };
    });
    showToast(
      nextLocked
        ? ORG_VISIBILITY_TERMS.toastHidden
        : ORG_VISIBILITY_TERMS.toastUnhidden
    );
  };

  const handleSaveBylaws = (payload: BylawsSavePayload) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !currentMember) return;
    if (!canEditDepartmentBylaws(latest, activeTerm.id, currentMember.id)) {
      showToast('청년부 회칙은 임원·교역자만 수정할 수 있습니다.');
      return;
    }
    const cleanTitle = payload.title.trim();
    const cleanContent = payload.content.trim();
    const cleanSummary = payload.summary.trim();
    if (!cleanTitle || !cleanContent || !cleanSummary) return;

    const nowIso = new Date().toISOString();
    commitSnapshot((prev) => {
      const baseBylaws = prev.bylaws || buildDefaultDepartmentBylaws(nowIso);
      const nextVersion = (Number(baseBylaws.version) || 1) + 1;
      const changedArticles = detectChangedBylawsArticles(
        baseBylaws.content,
        cleanContent
      );
      const newRevision = {
        id: createId('bylaw_rev'),
        version: nextVersion,
        revisedAt: nowIso,
        revisedByMemberId: currentMember.id,
        revisedByName: currentMember.name,
        summary: cleanSummary,
        previousContent: baseBylaws.content,
        nextContent: cleanContent,
        changedArticles:
          changedArticles.length > 0 ? changedArticles : ['제목·서식 수정'],
      };
      return {
        ...prev,
        bylaws: {
          title: cleanTitle,
          content: cleanContent,
          version: nextVersion,
          updatedAt: nowIso,
          updatedByName: currentMember.name,
          lastRevisionSummary: cleanSummary,
          revisions: [newRevision, ...(baseBylaws.revisions || [])],
        },
      };
    });
    showToast('청년부 회칙을 개정하고 변경 이력을 기록했습니다.');
  };

  const handleOpenBudgetStatusTab = useCallback(() => {
    setDepartmentSubTab('budget');
    setActiveTab('department');
  }, []);

  const handleOpenRotationsTab = useCallback(() => {
    setDepartmentSubTab('rotations');
    setActiveTab('department');
  }, []);

  const handleOpenFinanceMode = useCallback(
    (initialView: FinanceViewMode = 'ledger') => {
      if (!capabilities?.canManageFinance) {
        showToast('회계·결산 모드는 권한이 부여된 임원·회계만 이용할 수 있습니다.');
        return;
      }
      setFinanceInitialView(initialView);
      setFinanceActiveView(initialView);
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
      ...resolveTaskDueDateFields(event.startDate, dueDate, false),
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

  const handleConvertRoleChecklistToTask = (params: {
    note: MeetingNote;
    roleKey: string;
    roleLabel: string;
    item: MeetingRoleChecklistItem;
  }): string | undefined => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm || !params.note.eventId) return undefined;
    const event = latest.events.find((e) => e.id === params.note.eventId);
    if (!event) return undefined;

    const firstPhase = latest.phases
      .filter((p) => p.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];
    const matchedTfRole = latest.tfRoles.find(
      (r) =>
        r.termId === activeTerm.id &&
        (r.id === params.roleKey || r.name === params.roleLabel)
    );
    const roleNote = (params.note.roleNotes || []).find(
      (rn) => rn.roleKey === params.roleKey
    );
    const assignees = roleNote?.assigneeMemberIds || [];

    const nowIso = new Date().toISOString();
    const newTaskId = createId('task');
    const dueDate = event.startDate;
    const eventTaskCount = latest.tasks.filter(
      (t) => t.eventId === event.id
    ).length;

    const newTask: TaskItem = {
      id: newTaskId,
      eventId: event.id,
      phaseId: firstPhase?.id || '',
      title: params.item.text,
      description: `[TF 회의록 · ${params.roleLabel}] ${params.note.title} (${params.note.meetingDate})`,
      ownerKind: matchedTfRole
        ? 'TF_ROLE'
        : assignees.length > 0
        ? 'INDIVIDUAL'
        : 'TF_ROLE',
      targetTfRoleId: matchedTfRole?.id,
      assigneeMemberId: assignees[0],
      assigneeMemberIds: assignees.length > 0 ? assignees : undefined,
      ...resolveTaskDueDateFields(event.startDate, dueDate, false),
      status: params.item.done ? 'DONE' : 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [],
      attachments: [],
      sortOrder: eventTaskCount + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    commitSnapshot((prev) => {
      const existsNote = (prev.meetingNotes || []).some(
        (n) => n.id === params.note.id
      );
      const updatedNote: MeetingNote = {
        ...params.note,
        roleNotes: (params.note.roleNotes || []).map((rn) =>
          rn.roleKey === params.roleKey
            ? {
                ...rn,
                checklist: rn.checklist.map((c) =>
                  c.id === params.item.id
                    ? { ...c, convertedTaskId: newTaskId, updatedAt: nowIso }
                    : c
                ),
                updatedAt: nowIso,
              }
            : rn
        ),
        updatedAt: nowIso,
      };
      return {
        ...prev,
        tasks: [...prev.tasks, newTask],
        meetingNotes: existsNote
          ? (prev.meetingNotes || []).map((n) =>
              n.id === params.note.id ? updatedNote : n
            )
          : [updatedNote, ...(prev.meetingNotes || [])],
      };
    });

    broadcastMeetingTaskCreated({
      noteId: params.note.id,
      task: newTask,
      checklistItemId: params.item.id,
      roleKey: params.roleKey,
    });
    showToast(`"${params.item.text}" 항목을 행사 업무로 등록했습니다.`);
    return newTaskId;
  };

  /** 회의록(월례회 · TF) 후속 할 일 / 역할 체크리스트 -> 행사 작업실 새 업무 또는 기존 업무 체크목록으로 바로 전송 */
  const handleSendMeetingActionToWorkspace = (
    params: SendMeetingActionToWorkspaceParams
  ) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;
    const note = (latest.meetingNotes || []).find((n) => n.id === params.noteId);
    const event = latest.events.find((e) => e.id === params.eventId);
    if (!note || !event) return;

    const itemText =
      params.sourceKind === 'action'
        ? params.actionItem?.text?.trim() || ''
        : params.roleChecklistItem?.text?.trim() || '';
    if (!itemText) return;

    const itemDone =
      params.sourceKind === 'action'
        ? Boolean(params.actionItem?.done)
        : Boolean(params.roleChecklistItem?.done);
    const nowIso = new Date().toISOString();

    const applyNoteLink = (
      notesList: MeetingNote[],
      linkedTaskId: string,
      convertedTargetKind: 'TASK' | 'CHECKLIST',
      checklistItemId?: string
    ): MeetingNote[] =>
      notesList.map((n) => {
        if (n.id !== note.id) return n;
        if (params.sourceKind === 'action' && params.actionItem) {
          return {
            ...n,
            actionItems: n.actionItems.map((a) =>
              a.id === params.actionItem!.id
                ? {
                    ...a,
                    convertedTaskId: linkedTaskId,
                    convertedEventId: event.id,
                    convertedTargetKind,
                    convertedChecklistItemId: checklistItemId,
                  }
                : a
            ),
            updatedAt: nowIso,
          };
        }
        if (
          params.sourceKind === 'role_checklist' &&
          params.roleKey &&
          params.roleChecklistItem
        ) {
          return {
            ...n,
            roleNotes: (n.roleNotes || []).map((rn) =>
              rn.roleKey === params.roleKey
                ? {
                    ...rn,
                    checklist: rn.checklist.map((c) =>
                      c.id === params.roleChecklistItem!.id
                        ? {
                            ...c,
                            convertedTaskId: linkedTaskId,
                            convertedEventId: event.id,
                            convertedTargetKind,
                            convertedChecklistItemId: checklistItemId,
                            updatedAt: nowIso,
                          }
                        : c
                    ),
                    updatedAt: nowIso,
                  }
                : rn
            ),
            updatedAt: nowIso,
          };
        }
        return n;
      });

    if (params.targetKind === 'TASK_CHECKLIST' && params.targetTaskId) {
      const targetTask = latest.tasks.find(
        (t) => t.id === params.targetTaskId && t.eventId === event.id
      );
      if (!targetTask) return;
      const newCheckId = createId('chk');
      const nextTask = applyTaskChecklistUpdate(targetTask, [
        ...targetTask.checklist,
        { id: newCheckId, text: itemText, done: itemDone },
      ]);
      commitSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === targetTask.id ? nextTask : t)),
        meetingNotes: applyNoteLink(
          prev.meetingNotes || [],
          targetTask.id,
          'CHECKLIST',
          newCheckId
        ),
      }));
      showToast(`"${itemText}" 항목을 [${targetTask.title}] 체크목록에 추가했습니다.`);
      return;
    }

    const sortedPhases = latest.phases
      .filter((p) => p.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const chosenPhase =
      sortedPhases.find((p) => p.id === params.phaseId) || sortedPhases[0];
    const firstTfRole = latest.tfRoles
      .filter((r) => r.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)[0];

    const ownerMemberId =
      params.sourceKind === 'action' ? params.actionItem?.ownerMemberId : undefined;
    const roleNote =
      params.sourceKind === 'role_checklist' && params.roleKey
        ? (note.roleNotes || []).find((rn) => rn.roleKey === params.roleKey)
        : undefined;
    const roleAssignees = roleNote?.assigneeMemberIds || [];
    const matchedTfRole =
      params.sourceKind === 'role_checklist'
        ? latest.tfRoles.find(
            (r) =>
              r.termId === activeTerm.id &&
              (r.id === params.roleKey || r.name === params.roleLabel)
          )
        : undefined;

    const rawDue =
      params.sourceKind === 'action' ? params.actionItem?.dueDate : undefined;
    const dueDate =
      rawDue && /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : event.startDate;
    const newTaskId = createId('task');
    const eventTaskCount = latest.tasks.filter((t) => t.eventId === event.id).length;
    const scopePrefix = note.scope === 'MONTHLY' ? '월례회 연동' : 'TF 회의록 연동';
    const assigneeIds = ownerMemberId
      ? [ownerMemberId]
      : roleAssignees.length > 0
      ? roleAssignees
      : undefined;

    const newTask: TaskItem = {
      id: newTaskId,
      eventId: event.id,
      phaseId: chosenPhase?.id || '',
      title: itemText,
      description: `[${scopePrefix}${params.roleLabel ? ` · ${params.roleLabel}` : ''}] ${note.title} (${note.meetingDate})`,
      ownerKind: matchedTfRole
        ? 'TF_ROLE'
        : assigneeIds
        ? 'INDIVIDUAL'
        : 'TF_ROLE',
      assigneeMemberId: assigneeIds?.[0],
      assigneeMemberIds: assigneeIds,
      targetTfRoleId: matchedTfRole?.id || (!assigneeIds ? firstTfRole?.id : undefined),
      ...resolveTaskDueDateFields(event.startDate, dueDate, false),
      status: itemDone ? 'DONE' : 'TODO',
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
      meetingNotes: applyNoteLink(prev.meetingNotes || [], newTaskId, 'TASK'),
    }));
    showToast(`"${itemText}" 항목을 [${event.title}] 업무로 보냈습니다.`);
  };

  const handleDeleteTask = (taskId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
      notificationRules: prev.notificationRules.filter(
        (r) => r.taskId !== taskId
      ),
      taskComments: prev.taskComments.filter((c) => c.taskId !== taskId),
    }));
    setOpenTaskId((curr) => (curr === taskId ? null : curr));
    showToast('업무를 삭제했습니다.');
  };

  const handleOpenRotationSheet = async (): Promise<
    'opened' | 'demo_modal' | 'error'
  > => {
    await flushPendingCloudSave();
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return 'error';
    if (
      repo.mode === 'google_direct' &&
      isChurchDriveProxyReady() &&
      cloudStatus?.rootFolderOwnedByMe !== true
    ) {
      return 'demo_modal';
    }
    try {
      // 비파괴 열기('open'): 기존 시트 내용이 있으면 덮어쓰지 않고 5_정기순번표 탭만 바로 연다.
      const { syncRotationSheetOnly } = await import('./utils/sheetsSyncEngine');
      const result = await syncRotationSheetOnly({
        direction: 'open',
        snapshot: latest,
        activeTerm,
      });
      if (result.mode === 'local_demo') {
        return 'demo_modal';
      }
      const needsMetaSave =
        activeTerm.masterSheetId !== result.spreadsheetId ||
        activeTerm.masterSheetUrl !== result.spreadsheetUrl ||
        (result.rotationGid !== undefined &&
          activeTerm.masterSheetRotationGid !== result.rotationGid);
      if (needsMetaSave) {
        await commitSnapshot((prev) => ({
          ...prev,
          terms: prev.terms.map((t) =>
            t.id === activeTerm.id
              ? {
                  ...t,
                  masterSheetId: result.spreadsheetId,
                  masterSheetUrl: result.spreadsheetUrl,
                  masterSheetRotationGid:
                    result.rotationGid ?? t.masterSheetRotationGid,
                  lastSheetSyncAt: result.syncedAt,
                }
              : t
          ),
        }));
      }
      const targetUrl = result.rotationSheetUrl || result.spreadsheetUrl;
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      showToast(
        result.initializedEmptyTab
          ? '정기순번표 시트를 초기화하고 새 탭으로 열었습니다.'
          : '연동된 Google Sheets 정기순번표 탭을 열었습니다.'
      );
      return 'opened';
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : '순번표 시트를 열지 못했습니다.'
      );
      return 'error';
    }
  };

  const handleSyncRotationSheet = async (direction: 'push' | 'pull') => {
    await flushPendingCloudSave();
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;
    try {
      const { mergePulledRotationRows, syncRotationSheetOnly } = await import(
        './utils/sheetsSyncEngine'
      );
      const result = await syncRotationSheetOnly({
        direction,
        snapshot: latest,
        activeTerm,
      });
      if (direction === 'pull' && result.pulledRotationRows) {
        const previewMerge = mergePulledRotationRows(
          latest,
          activeTerm.id,
          result.pulledRotationRows
        );
        await commitSnapshot((prev) => {
          const merged = mergePulledRotationRows(
            prev,
            activeTerm.id,
            result.pulledRotationRows!
          );
          return {
            ...prev,
            rotationSchedules: merged.nextRotationSchedules,
            terms: prev.terms.map((t) =>
              t.id === activeTerm.id
                ? {
                    ...t,
                    masterSheetId: result.spreadsheetId,
                    masterSheetUrl: result.spreadsheetUrl,
                    masterSheetRotationGid:
                      result.rotationGid ?? t.masterSheetRotationGid,
                    lastSheetSyncAt: result.syncedAt,
                  }
                : t
            ),
          };
        });
        showToast(
          previewMerge.updatedCount > 0
            ? `시트 변경 사항 ${previewMerge.updatedCount}건을 순번표에 반영했습니다.`
            : '시트와 앱 순번표가 이미 최신 상태입니다.'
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
                masterSheetRotationGid:
                  result.rotationGid ?? t.masterSheetRotationGid,
                lastSheetSyncAt: result.syncedAt,
              }
            : t
        ),
      }));
      showToast('최신 순번표를 Google Sheets에 반영했습니다.');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : '순번표 시트 동기화에 실패했습니다.'
      );
    }
  };

  const handleApplyDemoRotationSheetRows = (rows: string[][]) => {
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;
    const termId = activeTerm.id;
    const targetTerm = activeTerm;
    void import('./utils/sheetsSyncEngine').then(
      ({ mergePulledRotationRows, syncRotationSheetOnly }) => {
        const preview = mergePulledRotationRows(latest, termId, rows);
        let nextSnapshotForSheet: AppSnapshot | null = null;
        void commitSnapshot((prev) => {
          const merged = mergePulledRotationRows(prev, termId, rows);
          const next: AppSnapshot = {
            ...prev,
            rotationSchedules: merged.nextRotationSchedules,
            terms: prev.terms.map((t) =>
              t.id === termId
                ? { ...t, lastSheetSyncAt: new Date().toISOString() }
                : t
            ),
          };
          nextSnapshotForSheet = next;
          return next;
        }).then(() => {
          if (repo.mode === 'google_direct' && nextSnapshotForSheet) {
            const updatedTerm =
              nextSnapshotForSheet.terms.find((t) => t.id === termId) ||
              targetTerm;
            void syncRotationSheetOnly({
              direction: 'push',
              snapshot: nextSnapshotForSheet,
              activeTerm: updatedTerm,
            }).catch(() => {});
          }
        });
        showToast(
          preview.updatedCount > 0
            ? `시트 편집 내용 ${preview.updatedCount}건을 순번표에 반영했습니다.`
            : '변경된 항목이 없습니다.'
        );
      }
    );
  };

  const handleSyncMasterSheet = async (direction: 'push' | 'pull') => {
    await flushPendingCloudSave();
    const latest = snapshotRef.current || snapshot;
    if (!latest || !activeTerm) return;

    try {
      const { mergePulledMasterTables, syncMasterSpreadsheet } = await import(
        './utils/sheetsSyncEngine'
      );
      const result = await syncMasterSpreadsheet({
        direction,
        snapshot: latest,
        activeTerm,
      });

      if (direction === 'pull' && result.pulledTables) {
        const merged = mergePulledMasterTables(
          latest,
          result.pulledTables,
          activeTerm.id
        );
        await commitSnapshot((prev) => {
          const mergedLatest = mergePulledMasterTables(
            prev,
            result.pulledTables!,
            activeTerm.id
          );
          return {
            ...mergedLatest.nextSnapshot,
            terms: mergedLatest.nextSnapshot.terms.map((t) =>
              t.id === activeTerm.id
                ? {
                    ...t,
                    masterSheetId: result.spreadsheetId,
                    masterSheetUrl: result.spreadsheetUrl,
                    masterSheetRotationGid:
                      result.rotationGid ?? t.masterSheetRotationGid,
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

  const shouldOpenPushOnboarding =
    repo.mode !== 'local_demo' &&
    Boolean(session && currentMember) &&
    pushDevice.needsAutoOnboardingPrompt &&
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
        openEventWorkspace(deepEventId, 'tasks', 'events');
      } else if (deepTab === 'notifications') {
        setActiveTab('notifications');
      }

      url.searchParams.delete('eventId');
      url.searchParams.delete('taskId');
      url.searchParams.delete('tab');
      const cleanedSearch = url.searchParams.toString();
      const nextUrl = `${url.pathname}${cleanedSearch ? `?${cleanedSearch}` : ''}${url.hash}`;
      window.history.replaceState(window.history.state, '', nextUrl);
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
        openEventWorkspace(data.eventId, 'tasks', 'events');
        return;
      }
      setActiveTab('notifications');
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [session?.memberId, openTaskInWorkspace, openEventWorkspace]);

  // 별도 팝아웃 회의록 창에서 저장/업무 등록 시 메인 창 UI 상태만 즉시 동기화
  // (팝아웃 창이 이미 정본 저장을 완료하므로 Drive 이중 쓰기 방지를 위해 commitSnapshot 대신 applySnapshotState 사용)
  useEffect(() => {
    if (isMeetingPopoutMode) return;
    return subscribeMeetingWindowEvents({
      onCommitNote: (committedNote) => {
        const prev = snapshotRef.current;
        if (!prev) return;
        const exists = (prev.meetingNotes || []).some(
          (n) => n.id === committedNote.id
        );
        applySnapshotState({
          ...prev,
          meetingNotes: exists
            ? (prev.meetingNotes || []).map((n) =>
                n.id === committedNote.id ? committedNote : n
              )
            : [committedNote, ...(prev.meetingNotes || [])],
        });
      },
      onCreateTask: ({ noteId, task, checklistItemId, roleKey }) => {
        const prev = snapshotRef.current;
        if (!prev) return;
        applySnapshotState({
          ...prev,
          tasks: prev.tasks.some((t) => t.id === task.id)
            ? prev.tasks
            : [...prev.tasks, task],
          meetingNotes: (prev.meetingNotes || []).map((n) =>
            n.id === noteId && roleKey && checklistItemId
              ? {
                  ...n,
                  roleNotes: (n.roleNotes || []).map((rn) =>
                    rn.roleKey === roleKey
                      ? {
                          ...rn,
                          checklist: rn.checklist.map((c) =>
                            c.id === checklistItemId
                              ? { ...c, convertedTaskId: task.id }
                              : c
                          ),
                        }
                      : rn
                  ),
                }
              : n
          ),
        });
      },
    });
  }, [isMeetingPopoutMode, applySnapshotState]);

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
    void import('./finance/utils/syncManager').then(({ SyncManager }) => {
      SyncManager.saveActiveFiscalYear(createdFy);
      SyncManager.registerFiscalYear(createdFy);
    });
    showToast(`"${params.name}" 회기를 생성하고 전환했습니다. (회계 ${createdFy}년 연동)`);
  };

  const handleSwitchTerm = (termId: string) => {
    setActiveTermId(termId);
    const targetTerm = snapshotRef.current?.terms.find((t) => t.id === termId);
    if (targetTerm) {
      const fy = parseFiscalYearFromTerm(targetTerm);
      void import('./finance/utils/syncManager').then(({ SyncManager }) => {
        SyncManager.saveActiveFiscalYear(fy);
        SyncManager.registerFiscalYear(fy);
      });
      showToast(`${targetTerm.name}(으)로 전환했습니다. (회계 ${fy}년 연동)`);
    } else {
      showToast('회기를 전환했습니다.');
    }
  };

  // 임원 전용 '운영' 탭 접근 권한 (일반 TF 리더에게는 노출하지 않아 4탭 경량 골격 유지)
  const isExecutiveNav = Boolean(
    capabilities &&
      (capabilities.canManageTerm ||
        capabilities.canSendReminders ||
        capabilities.canManageAllEvents)
  );

  // 비임원 시점 전환 시 '운영' 탭에서 홈으로 안전 복귀
  useEffect(() => {
    if (activeTab === 'admin' && capabilities && !isExecutiveNav) {
      setActiveTab('hub');
    }
  }, [activeTab, capabilities, isExecutiveNav]);

  const isPopoutMeeting =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('popout') === 'meeting';

  const isWorkspaceRendered = Boolean(
    !loading &&
      snapshot &&
      activeTerm &&
      session &&
      currentMember &&
      capabilities &&
      !isPopoutMeeting
  );

  // 온보딩/데모 로그인 직후 세션 첫 워크스페이스 진입 시 페인트 전(0-frame) 비행 모션 활성화
  useLayoutEffect(() => {
    const wasReady = prevWorkspaceReadyRef.current;
    prevWorkspaceReadyRef.current = isWorkspaceRendered;
    if (!wasReady && isWorkspaceRendered && shouldShowLaunchSplash()) {
      setLaunchSplashVisible(true);
    }
  }, [isWorkspaceRendered]);

  const handleLaunchSplashComplete = useCallback(() => {
    setLaunchSplashVisible(false);
  }, []);

  const splashOverlay = launchSplashVisible ? (
    <AppLaunchSplash
      isLoading={loading || !snapshot || !activeTerm}
      hasWorkspaceHeader={isWorkspaceRendered}
      onComplete={handleLaunchSplashComplete}
    />
  ) : null;

  if (loading || !snapshot || !activeTerm) {
    return (
      <>
        {!launchSplashVisible && <ShellLoadingFallback />}
        {splashOverlay}
      </>
    );
  }

  if (!session || !currentMember || !capabilities) {
    return (
      <>
        <Suspense fallback={<ShellLoadingFallback />}>
          <OnboardingView
            mode={repo.mode}
            snapshot={snapshot}
            activeTermId={activeTerm.id}
            pendingGoogleProfile={pendingGoogleProfile}
            pendingAccessState={pendingAccessState}
            rememberedAccount={rememberedAccount}
            bootNetworkError={bootNetworkError?.message ?? null}
            onGoogleLogin={handleGoogleLogin}
            onRetryBootSync={
              repo.bootstrapSessionAndSync ? handleRetryBootSync : undefined
            }
            onContinueOffline={
              bootNetworkError?.cachedBootstrap
                ? handleContinueOfflineCached
                : undefined
            }
            onJoinInvite={handleJoinInvite}
            onRefreshAccessStatus={
              repo.mode === 'google_direct'
                ? handleRefreshAccessStatus
                : undefined
            }
            onUpdatePendingAccessName={
              repo.updatePendingAccessName
                ? handleUpdatePendingAccessName
                : undefined
            }
            onSignOutGoogle={
              repo.mode === 'google_direct' ? handleSignOut : undefined
            }
            onDemoEnterAsMember={
              repo.mode === 'local_demo' ? handleDemoSwitchMember : undefined
            }
          />
        </Suspense>
        {splashOverlay}
      </>
    );
  }

  // 별도 창 팝아웃 회의록 모드 (`?popout=meeting&noteId=...`)
  const popoutParams =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : null;
  if (popoutParams?.get('popout') === 'meeting') {
    const popoutNoteId = popoutParams.get('noteId') || createId('mnote');
    const popoutScope: MeetingNoteScope =
      popoutParams.get('scope') === 'EVENT_TF' ? 'EVENT_TF' : 'MONTHLY';
    const popoutEventId = popoutParams.get('eventId') || undefined;
    return (
      <>
        <Suspense fallback={<ShellLoadingFallback />}>
          <MeetingPopoutWindow
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            noteId={popoutNoteId}
            scope={popoutScope}
            eventId={popoutEventId}
            onSaveNote={handleSaveMeetingNote}
            onConvertChecklistToTask={handleConvertRoleChecklistToTask}
            onUploadMeetingAudioToDrive={handleUploadMeetingAudioToDrive}
            onListMeetingAudioFromDrive={handleListMeetingAudioFromDrive}
            onUploadAudioToDrive={handleUploadDriveFile}
            onToast={showToast}
          />
        </Suspense>
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="no-print fixed bottom-6 left-1/2 z-[120] -translate-x-1/2 rounded-full bg-ink-primary px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg"
          >
            {toast}
          </div>
        )}
      </>
    );
  }

  const canSwitchWorkspaceMode = capabilities.canManageFinance;
  const financeRoleLabel =
    capabilities.standingRoles.map((r) => r.name).join(' · ') || '회계 권한';
  const isFinanceMode = appMode === 'finance' && canSwitchWorkspaceMode;

  const adminBadgeCount = capabilities.canManageTerm ? pendingAccessCount : 0;

  // IA v2.1 단일 1차 네비게이션 (데스크톱 좌측 = 모바일 하단 100% 1:1 대칭: 일반 4탭 / 임원 5탭)
  const primaryNavItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'hub', label: NAV_LABELS.hub.full, icon: Home },
    { id: 'events', label: NAV_LABELS.events.full, icon: CalendarRange },
    { id: 'meetings', label: NAV_LABELS.meetings.full, icon: FileText },
    { id: 'department', label: NAV_LABELS.department.full, icon: Users },
    ...(isExecutiveNav
      ? [
          {
            id: 'admin' as const,
            label: NAV_LABELS.admin.full,
            icon: Shield,
            badge: adminBadgeCount > 0 ? adminBadgeCount : undefined,
          },
        ]
      : []),
  ];

  const handleSelectPrimaryTab = (tabId: ActiveTab) => {
    if (tabId === 'events') {
      // 행사 탭을 누르면 개별 작업실 드릴다운을 닫고 행사 허브 루트로 복귀 (HIG 탭 루트 팝)
      setIsEventWorkspaceOpen(false);
    }
    setActiveTab(tabId);
  };

  const todayIso = todayPlainDateIso();
  const myTermTfCount = snapshot.tfAssignments.filter(
    (a) =>
      a.memberId === currentMember.id &&
      snapshot.events.some((e) => e.id === a.eventId && e.termId === activeTerm.id)
  ).length;

  const isSecondaryMobilePage = activeTab === 'notifications';

  const activeTermYearShort = parseFiscalYearFromTerm(activeTerm);
  const renderTermSwitcherButton = () => (
    <button
      type="button"
      onClick={() => setTermSwitcherOpen(true)}
      aria-label="회기 변경"
      title={`현재 ${activeTerm.name} · 클릭하여 회기 변경`}
      className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border border-line bg-surface-subtle px-2 text-[12px] font-bold text-ink-primary transition hover:border-brand-primary hover:bg-brand-soft hover:text-brand-primary sm:px-2.5"
    >
      <span className="tabular-nums sm:hidden">{activeTermYearShort}</span>
      <span className="hidden sm:inline">{activeTerm.name}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
    </button>
  );

  const isCloudSyncing = isSyncingCloud || cloudStatus?.syncState === 'syncing';
  const isCloudNeedsAuth =
    cloudStatus?.syncState === 'needs_auth' || cloudStatus?.syncState === 'error';
  const isCloudConflict = cloudStatus?.syncState === 'conflict';
  const isWideOrgChartView =
    !isFinanceMode && activeTab === 'department' && departmentSubTab === 'org';

  return (
    <>
      <div className="min-h-dvh bg-surface-canvas print:min-h-0 print:bg-white">
      {/* 최상위 단일 영속 헤더 (모드 전환 시 언마운트 0회 · AppModeSwitch 위치 0px 고정) */}
      <header className="no-print chrome-font-cap sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur-md safe-area-top">
        <div className="mx-auto flex h-[var(--app-header-h)] max-w-7xl items-center justify-between gap-t2 px-3 sm:px-5 lg:px-6">
          {/* 좌측 앵커 영역 */}
          <div className="flex min-w-0 flex-1 items-center gap-t2">
            {canSwitchWorkspaceMode ? (
              <>
                <AppBrandMark
                  variant="symbol"
                  isSplashAnchor
                  className={`h-[26px] w-auto shrink-0 sm:h-7 ${
                    launchSplashVisible ? 'opacity-0' : 'opacity-100'
                  }`}
                />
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
                  className={`h-4 w-px shrink-0 bg-line ${
                    isFinanceMode || isSecondaryMobilePage
                      ? 'hidden sm:block'
                      : 'hidden md:block'
                  }`}
                />
                {!isFinanceMode && (
                  <div className="flex min-w-0 items-center gap-t2">
                    {isSecondaryMobilePage && (
                      <div className="flex min-w-0 items-center gap-t1 lg:hidden">
                        <button
                          type="button"
                          onClick={() => setActiveTab('hub')}
                          aria-label="내 허브로 돌아가기"
                          className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-primary transition active:bg-surface-canvas"
                        >
                          <ChevronLeft className="h-4.5 w-4.5" />
                        </button>
                        <span className="min-w-0 truncate text-[13.5px] font-bold text-ink-primary">
                          {NAV_LABELS[activeTab].compact}
                        </span>
                      </div>
                    )}
                    {renderTermSwitcherButton()}
                    {repo.mode === 'local_demo' && (
                      <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-muted xl:inline">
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
                      ? 'flex min-w-0 items-center gap-t2'
                      : 'hidden'
                  }
                />
              </>
            ) : (
              <>
                {/* 비권한자 모바일·태블릿(<1024px) 좌측 */}
                <div className="flex min-w-0 flex-1 items-center gap-t2 lg:hidden">
                  {isSecondaryMobilePage ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('hub')}
                      aria-label="내 허브로 돌아가기"
                      className="ui-target-btn -ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-primary transition active:bg-surface-canvas"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                  ) : (
                    <AppBrandMark
                      variant="symbol"
                      isSplashAnchor
                      className={`h-[26px] w-auto shrink-0 sm:h-7 ${
                        launchSplashVisible ? 'opacity-0' : 'opacity-100'
                      }`}
                    />
                  )}
                  <h1 className="min-w-0 truncate text-[17px] font-bold tracking-tight text-ink-primary">
                    {NAV_LABELS[activeTab].full}
                  </h1>
                  {renderTermSwitcherButton()}
                </div>

                {/* 비권한자 데스크톱(>=1024px) 좌측 */}
                <div className="hidden min-w-0 flex-1 items-center gap-t2 lg:flex">
                  <AppBrandMark
                    variant="symbol"
                    isSplashAnchor
                    className={`h-7 w-auto shrink-0 ${
                      launchSplashVisible ? 'opacity-0' : 'opacity-100'
                    }`}
                  />
                  <div className="flex min-w-0 flex-1 items-center gap-t2">
                    <h1 className="min-w-0 truncate text-[15px] font-bold tracking-tight text-ink-primary">
                      {snapshot.workspace.name}
                    </h1>
                    <span aria-hidden="true" className="shrink-0 text-line-strong">
                      /
                    </span>
                    {renderTermSwitcherButton()}
                    {repo.mode === 'local_demo' && (
                      <span className="hidden shrink-0 whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-muted xl:inline">
                        데모
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 우측 액션 영역 (협업 시 협업 컨트롤 / 회계 시 FinanceWorkspaceShell Portal 주입) */}
          <div className="flex shrink-0 items-center gap-t1 sm:gap-t2 lg:gap-t2">
            {!isFinanceMode && (
              <>
                {/* 모바일·태블릿(<1024px) 협업 우측 액션 */}
                <div className="flex shrink-0 items-center gap-t1 sm:gap-t2 lg:hidden">
                  {repo.mode === 'google_direct' &&
                    (isCloudNeedsAuth ? (
                      <button
                        type="button"
                        onClick={() => void handleReconnectGoogle()}
                        aria-label="Google 계정 재연결 필요"
                        className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-full border border-[#FECDD3] bg-[#FFF0F1] px-2.5 text-[11.5px] font-bold text-[#C81E2B] transition active:bg-[#FFE4E6]"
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
                              ? '변경사항 저장 중'
                              : isCloudConflict
                              ? '동기화 충돌 확인 — 눌러서 최신화'
                              : '동기화됨 — 눌러서 최신화'
                          }
                          className={`ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-surface-canvas disabled:opacity-60 sm:h-9 sm:w-9 md:hidden ${
                            isCloudSyncing
                              ? 'bg-brand-soft text-brand-primary'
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
                        <div className="hidden shrink-0 items-center gap-t1 md:flex">
                          <span
                            className={`inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-bold ${
                              isCloudSyncing
                                ? 'bg-brand-soft text-brand-primary'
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
                            className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-white text-ink-secondary transition hover:bg-surface-canvas disabled:opacity-50"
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
                    className={`ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-surface-canvas sm:h-9 sm:w-9 ${
                      activeTab === 'notifications'
                        ? 'bg-brand-soft text-brand-primary'
                        : 'text-ink-secondary'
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
                    aria-label="프로필 및 개인 설정 열기"
                    className="ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:bg-surface-canvas sm:h-9 sm:w-9"
                  >
                    <MemberAvatar
                      name={currentMember.name}
                      colorToken={currentMember.avatarColor}
                      size="xs"
                    />
                  </button>
                </div>

                {/* 데스크톱(>=1024px) 협업 우측 액션 */}
                <div className="hidden shrink-0 items-center gap-t2 lg:flex">
                  {repo.mode === 'google_direct' &&
                    (isCloudNeedsAuth ? (
                      <button
                        type="button"
                        onClick={() => void handleReconnectGoogle()}
                        className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border border-[#FECDD3] bg-[#FFF0F1] px-2.5 text-[12px] font-bold text-[#C81E2B] transition hover:bg-[#FFE4E6]"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>재연결 필요</span>
                      </button>
                    ) : (
                      <div className="flex shrink-0 items-center gap-t2">
                        <span
                          className={`inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-bold ${
                            isCloudSyncing
                              ? 'bg-brand-soft text-brand-primary'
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
                          className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-white text-ink-secondary transition hover:bg-surface-canvas disabled:opacity-50"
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
                    <div className="flex shrink-0 items-center gap-t2 rounded-xl border border-line bg-surface-subtle px-2.5 py-1.5">
                      <span className="whitespace-nowrap text-[11px] font-medium text-ink-muted">
                        시점
                      </span>
                      <select
                        aria-label="데모 사용자 시점 전환"
                        value={currentMember.id}
                        onChange={(e) => void handleDemoSwitchMember(e.target.value)}
                        className="max-w-[168px] bg-transparent text-[12px] font-semibold text-ink-primary outline-none"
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

                  <button
                    type="button"
                    onClick={() => setActiveTab('notifications')}
                    aria-label={
                      unreadCount > 0
                        ? `${NAV_LABELS.notifications.full} (안 읽은 알림 ${unreadCount}건)`
                        : NAV_LABELS.notifications.full
                    }
                    title={NAV_LABELS.notifications.full}
                    className={`ui-target-btn relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
                      activeTab === 'notifications'
                        ? 'border-brand-border bg-brand-soft text-brand-primary'
                        : 'border-line bg-white text-ink-secondary hover:bg-surface-canvas'
                    }`}
                  >
                    <Bell className="h-4 w-4" />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 flex min-w-[16px] items-center justify-center rounded-full bg-[#F04452] px-1 py-0.5 text-[9.5px] font-bold leading-none text-white tabular-nums ring-2 ring-white">
                        {unreadCount > 99 ? '99+' : unreadCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setProfileSheetOpen(true)}
                    aria-label="프로필 및 개인 설정 열기"
                    title="프로필 · 웹 푸시 · 개인 캘린더 설정"
                    className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:ring-2 hover:ring-brand-primary/30"
                  >
                    <MemberAvatar
                      name={currentMember.name}
                      colorToken={currentMember.avatarColor}
                      size="xs"
                    />
                  </button>

                  {repo.mode === 'local_demo' && (
                    <button
                      type="button"
                      onClick={() => void handleResetDemo()}
                      title="데모 데이터 초기화"
                      aria-label="데모 데이터 초기화"
                      className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-white text-ink-secondary transition hover:bg-surface-canvas"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </>
            )}

            {/* 회계 모드 우측 액션 Portal 호스트 */}
            {canSwitchWorkspaceMode && (
              <div
                ref={setHeaderActionsSlot}
                className={
                  isFinanceMode
                    ? 'flex shrink-0 items-center gap-t1 sm:gap-t2 lg:gap-t2'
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
            <div className="flex min-h-[calc(100dvh-var(--app-sticky-top))] flex-col items-center justify-center gap-t3 bg-surface-canvas px-4 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-soft text-brand-primary">
                <Calculator className="h-5 w-5 animate-pulse" />
              </div>
              <p className="text-[14px] font-bold text-ink-primary">
                회계·결산 여는 중
              </p>
            </div>
          }
        >
          <FinanceWorkspaceShell
            currentMemberName={currentMember.name}
            currentMemberRoleLabel={financeRoleLabel}
            initialView={financeInitialView}
            controlledView={financeActiveView}
            onViewChange={setFinanceActiveView}
            onExitToCollab={() => setAppMode('collab')}
            useUnifiedHeader={true}
            headerContextSlot={headerContextSlot}
            headerActionsSlot={headerActionsSlot}
            activeTermYear={parseFiscalYearFromTerm(activeTerm)}
            activeTermName={activeTerm.name}
            orgChart={snapshot.orgChart}
            orgChartFiscalYear={
              resolveOrgChartFiscalYear(snapshot.orgChart, snapshot.terms) ??
              parseFiscalYearFromTerm(activeTerm)
            }
            canEditOrgRoster={canEditOrgChart(
              snapshot,
              snapshot.orgChart?.termId || activeTerm.id,
              currentMember.id
            )}
            workspaceMembers={snapshot.members}
            mokjangFinanceByYear={snapshot.mokjangFinanceByYear}
            workspaceDefaults={financeWorkspaceDefaults}
            onSyncMokjangFinance={handleSyncFinanceMokjangState}
            collabRootFolderId={cloudStatus?.rootFolderId}
            financeRootFolderId={
              cloudStatus?.financeRootFolderId ||
              snapshot.workspace.financeDriveRootFolderId
            }
            financeRootFolderUrl={
              cloudStatus?.financeRootFolderUrl ||
              snapshot.workspace.financeDriveRootFolderUrl
            }
            canManageFinance={capabilities.canManageFinance}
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
        <div className="min-h-[calc(100dvh-var(--app-sticky-top))] bg-surface-canvas pb-[calc(7.75rem+env(safe-area-inset-bottom,0px))] lg:pb-16 print:min-h-0 print:bg-white print:pb-0">

      {/* 메인 레이아웃: <768px 풀블리드 / 768~1023px 풀폭 패딩 / >=1024px 224px 사이드바 + 컨텐츠 (조직도 전용 1600px 와이드 확장) */}
      <div
        className={`mx-auto grid grid-cols-1 gap-0 px-3 pt-2 md:px-5 md:pt-4 lg:grid-cols-[224px_minmax(0,1fr)] lg:gap-t5 lg:px-6 lg:pt-5 ${
          isWideOrgChartView ? 'max-w-[1600px]' : 'max-w-7xl'
        }`}
      >
        {/* PC(>=1024px) 좌측 단일 네비게이션 (일반 4탭 / 임원 5탭 · 모바일 하단과 1:1 대칭) */}
        <aside className="hidden lg:block">
          <div className="sticky top-[var(--app-sticky-top)] space-y-t3 pt-1">
            <nav
              aria-label="주요 메뉴"
              className="space-y-t1 rounded-2xl bg-white p-t3 shadow-card"
            >
              {primaryNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPrimaryTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-center justify-between gap-t2 rounded-xl px-3 py-2.5 text-[14px] transition ${
                      active
                        ? 'bg-brand-soft font-bold text-brand-primary'
                        : 'font-medium text-ink-secondary hover:bg-surface-canvas/70 hover:text-ink-primary'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-t2 whitespace-nowrap">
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
            </nav>

            {/* L0 내 신분 컨텍스트 요약 카드 (클릭 시 프로필·푸시·캘린더 설정 열기) */}
            <button
              type="button"
              onClick={() => setProfileSheetOpen(true)}
              className="block w-full rounded-2xl bg-white p-3.5 text-left shadow-card transition hover:shadow-card-hover"
            >
              <div className="flex min-w-0 items-center gap-t2">
                <MemberAvatar
                  name={currentMember.name}
                  colorToken={currentMember.avatarColor}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-bold text-ink-primary">
                    {currentMember.name}
                  </p>
                  <p className="truncate text-[11.5px] font-medium text-ink-muted">
                    {capabilities.standingRoles.length > 0
                      ? capabilities.standingRoles.map((r) => r.name).join(' · ')
                      : '청년부 리더'}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle" />
              </div>
              <div className="mt-t3 flex items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-2.5 py-1.5 text-[11.5px]">
                <span className="shrink-0 whitespace-nowrap font-medium text-ink-muted">
                  참여 TF
                </span>
                <span className="shrink-0 whitespace-nowrap font-bold text-ink-primary tabular-nums">
                  {myTermTfCount}개 / 권장 {activeTerm.advisoryTfCount}개
                </span>
              </div>
            </button>
          </div>
        </aside>

        {/* 컨텐츠 영역 (@container/main 컨테이너 쿼리 루트) */}
        <main className="@container/main min-w-0">
          {activeTab === 'hub' && (
            <MyHubView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              onSelectEvent={(evtId) => openEventWorkspace(evtId, 'tasks', 'hub')}
              onOpenTask={(tId) => openTaskInWorkspace(tId)}
              onToggleTaskDone={handleToggleTaskDone}
              onToggleTaskChecklistItem={handleToggleTaskChecklistItem}
              onOpenRotations={handleOpenRotationsTab}
              onOpenBudgetStatusTab={handleOpenBudgetStatusTab}
              onOpenTfApply={() => {
                setIsEventWorkspaceOpen(false);
                setEventsSubTab('tf_apply');
                setActiveTab('events');
              }}
              onOpenFinanceMode={
                capabilities.canManageFinance
                  ? () => handleOpenFinanceMode('mokjang_share')
                  : undefined
              }
              onUpdateSnapshot={commitSnapshot}
              onSendManualReminder={handleSendManualReminder}
              onToast={showToast}
            />
          )}

          <Suspense fallback={<TabLoadingFallback />}>
            {activeTab === 'events' && (
              <EventsHubView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              canEditEvents={
                capabilities.canManageAllEvents || capabilities.canManageTerm
              }
              subTab={eventsSubTab}
              onChangeSubTab={setEventsSubTab}
              isWorkspaceOpen={isEventWorkspaceOpen}
              selectedEventId={selectedEventId}
              workspaceInitialSubTab={workspaceInitialSubTab}
              workspaceSubTabNonce={workspaceSubTabNonce}
              onChangeWorkspaceSubTab={(tab, options) => {
                if (options?.replace) {
                  replaceNextRouteRef.current = true;
                }
                setWorkspaceInitialSubTab(tab);
              }}
              workspaceReturnOrigin={workspaceReturnOrigin}
              focusedTaskSignal={focusedTaskSignal}
              openCreateEventSignal={createEventSignal}
              onOpenEventWorkspace={openEventWorkspace}
              onExitEventWorkspace={exitEventWorkspace}
              onSelectEventInWorkspace={setSelectedEventId}
              onOpenEventSwitcher={() => setEventSwitcherOpen(true)}
              onOpenTask={(tId, evtId) => openTaskInWorkspace(tId, evtId)}
              onFocusTask={(tId, evtId) =>
                openTaskInWorkspace(tId, evtId, { openModal: false })
              }
              onCreateEvent={handleCreateEvent}
              onUpdateEvent={handleUpdateEvent}
              onDeleteEvent={handleDeleteEvent}
              onQuickUpdateEventSpan={handleQuickUpdateEventSpan}
              onUpdateTermHeader={handleUpdateTermPlanHeader}
              onUpdateSnapshot={commitSnapshot}
              onSendRotationReminders={handleSendRotationReminders}
              onSaveMeetingNote={handleSaveMeetingNote}
              onDeleteMeetingNote={handleDeleteMeetingNote}
              onCreateMeetingDocOnDrive={handleCreateMeetingDocOnDrive}
              onUploadMeetingAudioToDrive={handleUploadMeetingAudioToDrive}
              onListMeetingAudioFromDrive={handleListMeetingAudioFromDrive}
              onConvertMeetingActionToTask={handleConvertMeetingActionToTask}
              onConvertRoleChecklistToTask={handleConvertRoleChecklistToTask}
              onSendMeetingActionToWorkspace={handleSendMeetingActionToWorkspace}
              onSaveBudgetPolicy={handleSaveBudgetPolicy}
              onSaveOrgChartBundle={handleSaveOrgChartBundle}
              onToggleOrgChartLock={handleToggleOrgChartLock}
              onOpenFinanceMode={
                capabilities.canManageFinance
                  ? () => handleOpenFinanceMode('mokjang_share')
                  : undefined
              }
              onCreateTask={handleCreateTask}
              onDeleteTask={handleDeleteTask}
              onToggleTaskDone={handleToggleTaskDone}
              onToggleTaskChecklistItem={handleToggleTaskChecklistItem}
              onAddTaskChecklistItem={handleAddTaskChecklistItem}
              onUpdateTaskChecklistItem={handleUpdateTaskChecklistItem}
              onDeleteTaskChecklistItem={handleDeleteTaskChecklistItem}
              onToggleTaskChecklistAssignee={handleToggleTaskChecklistAssignee}
              onSendManualReminder={handleSendManualReminder}
              onAssignTf={handleAssignTf}
              onRemoveTf={handleRemoveTf}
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

          {activeTab === 'meetings' && (
            <UnifiedMeetingsView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              onSaveMeetingNote={handleSaveMeetingNote}
              onDeleteMeetingNote={handleDeleteMeetingNote}
              onCreateMeetingDocOnDrive={handleCreateMeetingDocOnDrive}
              onUploadMeetingAudioToDrive={handleUploadMeetingAudioToDrive}
              onListMeetingAudioFromDrive={handleListMeetingAudioFromDrive}
              onSendMeetingActionToWorkspace={handleSendMeetingActionToWorkspace}
              onOpenTask={(tId, evtId) =>
                openTaskInWorkspace(tId, evtId, { openModal: false })
              }
              onSelectEvent={(evtId, subTab) =>
                openEventWorkspace(evtId, subTab || 'tasks', 'meetings')
              }
              onOpenTfApply={() => {
                setIsEventWorkspaceOpen(false);
                setEventsSubTab('tf_apply');
                setActiveTab('events');
              }}
              onToast={showToast}
            />
          )}

          {activeTab === 'department' && (
            <DepartmentView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              subTab={departmentSubTab}
              onChangeSubTab={handleSelectDepartmentSubTab}
              onUpdateSnapshot={commitSnapshot}
              onSendRotationReminders={handleSendRotationReminders}
              onOpenRotationSheet={handleOpenRotationSheet}
              onSyncRotationSheet={handleSyncRotationSheet}
              onApplyRotationSheetRows={handleApplyDemoRotationSheetRows}
              onSaveBudgetPolicy={handleSaveBudgetPolicy}
              onSaveOrgChartBundle={handleSaveOrgChartBundle}
              onToggleOrgChartLock={handleToggleOrgChartLock}
              onSaveBylaws={handleSaveBylaws}
              onOpenFinanceMode={
                capabilities.canManageFinance
                  ? () => handleOpenFinanceMode('mokjang_share')
                  : undefined
              }
              onToast={showToast}
            />
          )}

          {activeTab === 'admin' && isExecutiveNav && (
            <AdminOperationsView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              subTab={adminSubTab}
              onChangeSubTab={setAdminSubTab}
              onSendCustomReminder={handleSendManualReminder}
              driveQuota={driveQuota}
              onUpdateSnapshot={commitSnapshot}
              onOpenTermSwitcher={() => setTermSwitcherOpen(true)}
              onSyncMasterSheet={handleSyncMasterSheet}
              onToast={showToast}
              repositoryMode={repo.mode}
              cloudStatus={cloudStatus}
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
              onOpenHome={() => {
                setIsEventWorkspaceOpen(false);
                setActiveTab('hub');
              }}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              snapshot={snapshot}
              currentMember={currentMember}
              canSendCustomReminder={
                capabilities.canSendReminders ||
                capabilities.canManageAllEvents ||
                capabilities.canManageTerm
              }
              onOpenAdminNotify={
                isExecutiveNav
                  ? () => {
                      setAdminSubTab('notify');
                      setActiveTab('admin');
                    }
                  : undefined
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
                  openEventWorkspace(eventId, 'tasks', 'notifications');
                } else {
                  setDepartmentSubTab('rotations');
                  setActiveTab('department');
                }
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* 모바일·태블릿(<1024px) 하단 네비게이션 (일반 4탭 / 임원 5탭 · 데스크톱 좌측과 1:1 대칭) */}
      <nav
        aria-label="하단 메뉴"
        className="no-print chrome-font-cap fixed right-0 bottom-0 left-0 z-30 border-t border-surface-canvas bg-white/95 backdrop-blur-md lg:hidden safe-area-bottom"
      >
        <div
          className={`mx-auto grid max-w-xl px-1 pt-1 ${
            primaryNavItems.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          }`}
        >
          {primaryNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectPrimaryTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight touch-manipulation select-none transition-transform duration-150 active:scale-[0.96] ${
                  active
                    ? 'font-bold text-ink-primary'
                    : 'font-medium text-ink-subtle active:text-ink-secondary'
                }`}
              >
                <span className="relative">
                  <Icon className="h-[20px] w-[20px] shrink-0" />
                  {item.badge ? (
                    <span className="absolute -top-1 -right-2 flex min-w-[15px] items-center justify-center rounded-full bg-[#F04452] px-1 py-0.5 text-[9px] font-bold leading-none text-white tabular-nums ring-2 ring-white">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate whitespace-nowrap tracking-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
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
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
              TF {myTermTfCount}/{activeTerm.advisoryTfCount}
            </span>
          </>
        }
      >
        <div className="space-y-t4">
          {/* 개인 기기 푸시 및 개인 캘린더(.ics) 설정 정본 */}
          <div className="space-y-t2">
            <p className="text-[12px] font-semibold text-ink-subtle">
              기기 알림 및 개인 캘린더
            </p>
            <PersonalDeviceCalendarPanel
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              pushDevice={pushDevice}
              onSendSelfTestPush={
                repo.mode === 'google_direct' ? handleSendSelfTestPush : undefined
              }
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
          </div>

          {/* 회기 선택 */}
          <div className="space-y-t2">
            <div className="flex items-center justify-between gap-t2">
              <p className="text-[12px] font-semibold text-ink-subtle">회기 선택</p>
              <button
                type="button"
                onClick={() => {
                  setProfileSheetOpen(false);
                  setTermSwitcherOpen(true);
                }}
                className="text-[12px] font-bold text-brand-primary"
              >
                {capabilities.canManageTerm ? '회기 관리 · 추가' : '자세히 보기'}
              </button>
            </div>
            <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl bg-white shadow-tile">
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
                    className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3 text-left text-[13.5px] transition active:bg-surface-canvas"
                  >
                    <span
                      className={`min-w-0 truncate ${
                        selected
                          ? 'font-bold text-ink-primary'
                          : 'font-medium text-ink-secondary'
                      }`}
                    >
                      {term.name}
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-brand-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 데모 사용자 시점 전환 */}
          {repo.mode === 'local_demo' && (
            <div className="space-y-t2">
              <p className="text-[12px] font-semibold text-ink-subtle">
                데모 사용자 시점 전환
              </p>
              <div className="scrollable-panel max-h-52 divide-y divide-surface-canvas overflow-y-auto rounded-2xl bg-white shadow-tile">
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
                      className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-2.5 text-left transition active:bg-surface-canvas"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-t2">
                        <MemberAvatar
                          name={m.name}
                          colorToken={m.avatarColor}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-[13.5px] ${
                              selected
                                ? 'font-bold text-ink-primary'
                                : 'font-medium text-ink-secondary'
                            }`}
                          >
                            {m.name}
                          </p>
                          <p className="truncate text-[11.5px] text-ink-subtle">
                            {roles.length
                              ? roles.map((r) => r.name).join(' · ')
                              : '청년부 리더'}
                          </p>
                        </div>
                      </div>
                      {selected && (
                        <Check className="h-4 w-4 shrink-0 text-brand-primary" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 바로가기 및 계정 */}
          <div className="space-y-t2">
            <p className="text-[12px] font-semibold text-ink-subtle">관리 및 계정</p>
            <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl bg-white shadow-tile">
              {repo.mode === 'google_direct' &&
                (isCloudNeedsAuth ? (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileSheetOpen(false);
                      void handleReconnectGoogle();
                    }}
                    className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
                  >
                    <span className="flex min-w-0 items-center gap-t2">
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
                    className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-ink-primary transition active:bg-surface-canvas disabled:opacity-60"
                  >
                    <span className="flex min-w-0 items-center gap-t2">
                      <RefreshCw
                        className={`h-4 w-4 shrink-0 text-[#0F766E] ${
                          isCloudSyncing ? 'animate-spin text-brand-primary' : ''
                        }`}
                      />
                      <span className="min-w-0 truncate">클라우드 지금 동기화</span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${
                        isCloudSyncing
                          ? 'bg-brand-soft text-brand-primary'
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
                  className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-brand-primary transition active:bg-brand-soft"
                >
                  <span className="flex min-w-0 items-center gap-t2">
                    <Calculator className="h-4 w-4 shrink-0 text-brand-primary" />
                    <span className="min-w-0 truncate">회계·결산 모드로 전환</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#93BFFD]" />
                </button>
              )}

              {repo.mode === 'local_demo' && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileSheetOpen(false);
                    void handleResetDemo();
                  }}
                  className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3.5 text-left text-[14px] font-medium text-ink-secondary transition active:bg-surface-canvas"
                >
                  <span className="flex min-w-0 items-center gap-t2">
                    <RotateCcw className="h-4 w-4 shrink-0 text-ink-subtle" />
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
                className="flex w-full min-w-0 items-center justify-between gap-t2 px-3.5 py-3.5 text-left text-[14px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
              >
                <span className="flex min-w-0 items-center gap-t2">
                  <LogOut className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 truncate">로그아웃</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      </TdsModal>

      {/* 공용 행사 전환 시트 (내 참여 TF 상단 고정 + 검색 + 다가오는 행사 우선) */}
      <TdsModal
        open={eventSwitcherOpen}
        onClose={() => {
          setEventSwitcherOpen(false);
          setEventSwitcherQuery('');
        }}
        title="행사 전환"
        contextMeta={
          <>
            <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
              {activeTerm.name}
            </span>
            <span className="whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
              {termEvents.length}건
            </span>
          </>
        }
      >
        {termEvents.length === 0 ? (
          <EmptyStateCard compact title="등록된 행사가 없어요" />
        ) : (
          (() => {
            const myTfEventIdSet = new Set(
              snapshot.tfAssignments
                .filter((a) => a.memberId === currentMember.id)
                .map((a) => a.eventId)
            );
            const cleanQuery = eventSwitcherQuery.trim().toLowerCase();
            const matched = cleanQuery
              ? termEvents.filter(
                  (evt) =>
                    evt.title.toLowerCase().includes(cleanQuery) ||
                    (evt.location || '').toLowerCase().includes(cleanQuery)
                )
              : termEvents;

            const sortEvents = (list: typeof termEvents) =>
              [...list].sort((a, b) => {
                const aDone = a.status === 'COMPLETED' ? 1 : 0;
                const bDone = b.status === 'COMPLETED' ? 1 : 0;
                if (aDone !== bDone) return aDone - bDone;
                const aPast = compareIsoDates(a.endDate, todayIso) < 0 ? 1 : 0;
                const bPast = compareIsoDates(b.endDate, todayIso) < 0 ? 1 : 0;
                if (aPast !== bPast) return aPast - bPast;
                return compareIsoDates(a.startDate, b.startDate);
              });

            const myEvents = sortEvents(
              matched.filter((e) => myTfEventIdSet.has(e.id))
            );
            const otherEvents = sortEvents(
              matched.filter((e) => !myTfEventIdSet.has(e.id))
            );

            const renderSwitcherItem = (evt: (typeof termEvents)[number]) => {
              const selected = activeWorkspaceEvent?.id === evt.id;
              const palette =
                COLOR_PALETTE[getEventColorToken(evt)] || COLOR_PALETTE.blue;
              const prog = getEventProgress(snapshot, evt.id);
              return (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => {
                    setSelectedEventId(evt.id);
                    setEventSwitcherOpen(false);
                    setEventSwitcherQuery('');
                  }}
                  className="flex min-h-[54px] w-full min-w-0 items-center justify-between gap-t3 rounded-xl px-2 py-2.5 text-left touch-manipulation transition-colors duration-150 hover:bg-surface-subtle active:bg-[#EEF2F7]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-t3">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: palette.bg }}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-ko-wrap line-clamp-2 text-[14.5px] leading-snug ${
                          selected
                            ? 'font-bold text-ink-primary'
                            : 'font-semibold text-ink-secondary'
                        }`}
                      >
                        {evt.title}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-t2 text-[12px] text-ink-muted tabular-nums">
                        <span className="whitespace-nowrap">
                          {formatDDayLabel(evt.startDate, todayIso)}
                        </span>
                        <span aria-hidden="true" className="text-line-strong">
                          ·
                        </span>
                        <span className="whitespace-nowrap">
                          진척 {prog.percent}% ({prog.done}/{prog.total})
                        </span>
                      </p>
                    </div>
                  </div>
                  {selected && (
                    <Check className="h-4.5 w-4.5 shrink-0 text-brand-primary" />
                  )}
                </button>
              );
            };

            return (
              <div className="space-y-t3">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-subtle"
                  />
                  <input
                    type="text"
                    aria-label="행사 검색"
                    value={eventSwitcherQuery}
                    onChange={(e) => setEventSwitcherQuery(e.target.value)}
                    placeholder="행사명·장소 검색"
                    className="w-full rounded-xl border border-line bg-surface-subtle py-2.5 pr-9 pl-9 text-[16px] font-medium text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white sm:text-[13.5px]"
                  />
                  {eventSwitcherQuery && (
                    <button
                      type="button"
                      onClick={() => setEventSwitcherQuery('')}
                      aria-label="검색어 지우기"
                      className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-1 text-ink-subtle hover:text-ink-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {matched.length === 0 ? (
                  <EmptyStateCard compact title="일치하는 행사가 없어요" />
                ) : (
                  <div className="space-y-t3">
                    {myEvents.length > 0 && (
                      <div className="space-y-t1">
                        <p className="px-2 text-[11.5px] font-bold text-brand-primary">
                          내 참여 TF ({myEvents.length})
                        </p>
                        <div className="divide-y divide-surface-canvas">
                          {myEvents.map(renderSwitcherItem)}
                        </div>
                      </div>
                    )}
                    {otherEvents.length > 0 && (
                      <div className="space-y-t1">
                        {myEvents.length > 0 && (
                          <p className="px-2 text-[11.5px] font-bold text-ink-subtle">
                            전체 행사 ({otherEvents.length})
                          </p>
                        )}
                        <div className="divide-y divide-surface-canvas">
                          {otherEvents.map(renderSwitcherItem)}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()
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

      {/* 공용 업무 상세 · 핸드오프 · 알림 규칙 모달 (닫힘 트랜지션 보존을 위해 최초 마운트 후 유지) */}
      {(hasMountedTaskModal || Boolean(openTask)) && (
        <Suspense fallback={null}>
          <TaskDetailModal
            open={Boolean(openTask)}
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            task={openTask}
            onClose={() => setOpenTaskId(null)}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onSaveTaskRules={(taskId, rules) =>
              commitSnapshot((prev) => ({
                ...prev,
                notificationRules: [
                  ...prev.notificationRules.filter((r) => r.taskId !== taskId),
                  ...rules,
                ],
              }))
            }
          />
        </Suspense>
      )}

      {/* 토스트 배너 */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print text-ko-wrap fixed bottom-20 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-ink-primary px-4 py-2.5 text-center text-[13px] font-semibold leading-snug text-white shadow-lg lg:bottom-6"
        >
          {toast}
        </div>
      )}
        </div>
      )}

      {/* 가입 직후 · 미등록 기기 접속 시 필수 웹 푸시 등록 안내 모달 */}
      <PushOnboardingModal
        open={shouldOpenPushOnboarding && !launchSplashVisible}
        onDismissForThisVisit={() => setPushOnboardingDismissedThisVisit(true)}
        pushDevice={pushDevice}
        onToast={showToast}
      />

      {/* 구버전 iOS 홈 화면 아이콘 실행자 대상 비강제 재설치 안내 모달 */}
      <IosIconUpdateModal
        open={
          shouldShowIosIconNotice &&
          !iosIconNoticeDismissedThisVisit &&
          !launchSplashVisible &&
          !shouldOpenPushOnboarding
        }
        onDismissForThisVisit={() => setIosIconNoticeDismissedThisVisit(true)}
        onDismissPermanently={() => {
          dismissIosIconUpdateNotice(true);
          setShouldShowIosIconNotice(false);
        }}
        onToast={showToast}
      />

      {/* 전역 상시 플로팅 글자 크기 조절 바 (협업/회계 모든 탭 공용 · 100%~200% 10단계) */}
      <FloatingFontScaleBar />

      {/* 전역 미니 회의 녹음 바 (협업/회계 모드·타 탭 이동·모달 닫기 중에도 녹음 유지) */}
      <MeetingRecorderBar
        onNavigateToMeetings={(context) => {
          setAppMode('collab');
          if (context?.scope === 'EVENT_TF' && context.eventId) {
            openEventWorkspace(context.eventId, 'meetings', 'events');
            return;
          }
          setActiveTab('meetings');
        }}
        onToast={showToast}
      />
      </div>
      {splashOverlay}
    </>
  );
}
