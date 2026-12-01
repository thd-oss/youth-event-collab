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
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cloud,
  FolderKanban,
  Home,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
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
} from './types/domain';
import type { ActiveViewMode as FinanceViewMode } from './finance/types/finance';
import { syncOrgMokjangLeadersToFinance } from './finance/useFinanceBridge';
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
  GOOGLE_DIRECT_STATUS_CHANGED_EVENT,
  GoogleDirectRepository,
} from './repositories/GoogleDirectRepository';
import { LocalDemoRepository } from './repositories/LocalDemoRepository';
import { SupabaseRepository } from './repositories/SupabaseRepository';
import { createFileHubAdapter, FileHubAdapter } from './repositories/FileHubAdapter';
import {
  captureWorkspaceFolderIdFromLocation,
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
} from './utils/permissions';
import {
  cascadeRecalculateTaskDates,
  createId,
  getEventProgress,
  instantiateFromTemplate,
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
import { TaskDetailModal } from './components/TaskDetailModal';
import { OrgChartSaveBundle } from './components/OrgChartPanel';
import { ModalActionBar, TdsModal } from './components/TdsModal';
import { AppModeSwitch } from './components/AppModeSwitch';
import { EmptyStateCard, MemberAvatar, RolePill } from './components/UiPrimitives';

/** 회계·결산 모드는 권한 있는 임원·회계 진입 시에만 지연 로드하여 일반 팀원 번들을 가볍게 유지 */
const FinanceWorkspaceShell = React.lazy(
  () => import('./finance/FinanceWorkspaceShell')
);

const CLOUD_SAVE_DEBOUNCE_MS = 2000;
const VISIBILITY_CHECK_THROTTLE_MS = 15_000;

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
  const [eventSwitcherOpen, setEventSwitcherOpen] = useState(false);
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
    syncStatus();
    window.addEventListener(GOOGLE_DIRECT_STATUS_CHANGED_EVENT, syncStatus);
    return () => {
      window.removeEventListener(GOOGLE_DIRECT_STATUS_CHANGED_EVENT, syncStatus);
    };
  }, [repo]);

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
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastRemoteCheckAtRef.current < VISIBILITY_CHECK_THROTTLE_MS) return;
      lastRemoteCheckAtRef.current = now;
      if (pendingCloudSnapshotRef.current) return;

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
            const pulled = await enqueueRepoOperation(async () =>
              repo.pullLatestFromCloud ? repo.pullLatestFromCloud() : null
            );
            if (pulled?.snapshot) {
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

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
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
    () => termEvents.find((e) => e.id === selectedEventId) || termEvents[0] || null,
    [termEvents, selectedEventId]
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

  // 정식 Google Direct 모드에서 회기 진입·전환·생성 시 3단 표준 Drive 폴더 구조 자동 보장
  useEffect(() => {
    if (repo.mode !== 'google_direct' || !session || !activeTerm?.name) {
      if (!session) ensuredHierarchyKeyRef.current = null;
      return;
    }
    const termName = activeTerm.name.trim();
    if (!termName || !repo.ensureDriveHierarchy) return;

    const targetKey = `${cloudStatus?.rootFolderId || ''}:${termName}`;
    const links = cloudStatus?.hierarchyLinks;
    const alreadyReadyInStatus =
      links?.term?.name === termName &&
      DRIVE_HIERARCHY_SECTIONS.every((sec) => Boolean(links?.[sec.code]?.id));

    if (alreadyReadyInStatus) {
      ensuredHierarchyKeyRef.current = targetKey;
      return;
    }
    if (ensuredHierarchyKeyRef.current === targetKey) return;
    ensuredHierarchyKeyRef.current = targetKey;

    let cancelled = false;
    void repo
      .ensureDriveHierarchy(termName)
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

    // 알림 대상 결정: 요청 시 → 임원 보유자, 완료/보완요청 시 → 행사 TF장(관리 권한자)
    let recipients: string[] = [];
    let title = '';
    let body = '';

    if (nextStatus === 'REQUESTED') {
      recipients = resolveTaskOwnerMembers(latest, activeTerm.id, task).map(
        (m) => m.id
      );
      title = `[${event?.title || '행사'}] 지원 요청 도착`;
      body = `${currentMember.name}님이 "${task.title}" 지원을 요청했습니다.`;
    } else {
      const leadRoleIds = new Set(
        latest.tfRoles
          .filter(
            (r) => r.termId === activeTerm.id && r.capabilities.canManageEventTasks
          )
          .map((r) => r.id)
      );
      recipients = latest.tfAssignments
        .filter((a) => a.eventId === task.eventId && leadRoleIds.has(a.tfRoleId))
        .map((a) => a.memberId);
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
        ? `담당 ${ROLE_TERMS.standing}에게 지원 요청을 보냈습니다.`
        : nextStatus === 'COMPLETED'
        ? '지원 완료 처리 및 TF 알림을 보냈습니다.'
        : '보완 요청 알림을 TF에 보냈습니다.'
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
        showToast(
          `변경 내용을 저장하고 ${res.sentCount}명에게 푸시 알림을 발송했습니다.`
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
    const isUpdate = (snapshotRef.current?.meetingNotes || []).some(
      (n) => n.id === note.id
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
    showToast(isUpdate ? '회의록을 수정했습니다.' : '새 회의록을 저장했습니다.');
  };

  const handleDeleteMeetingNote = (noteId: string) => {
    commitSnapshot((prev) => ({
      ...prev,
      meetingNotes: (prev.meetingNotes || []).filter((n) => n.id !== noteId),
    }));
    showToast('회의록을 삭제했습니다.');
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
    mode: TfAssignmentMode;
  }) => {
    commitSnapshot((prev) => {
      const existing = prev.tfAssignments.find(
        (a) => a.eventId === params.eventId && a.memberId === params.memberId
      );
      if (existing) {
        return {
          ...prev,
          tfAssignments: prev.tfAssignments.map((a) =>
            a.id === existing.id
              ? { ...a, tfRoleId: params.tfRoleId, assignedByMode: params.mode }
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

  const handleSendManualReminder = async (params: {
    eventId?: string;
    recipientMemberIds: string[];
    title: string;
    body: string;
  }) => {
    if (!snapshot || !activeTerm || !currentMember) return;
    if (params.recipientMemberIds.length === 0) {
      showToast('알림을 받을 대상을 1명 이상 선택해 주세요.');
      return;
    }
    await flushPendingCloudSave();
    const sentCount = await enqueueRepoOperation(async () => {
      const res = await repo.dispatchReminder({
        workspaceId: snapshot.workspace.id,
        termId: activeTerm.id,
        eventId: params.eventId,
        recipientMemberIds: params.recipientMemberIds,
        senderMemberId: currentMember.id,
        kind: 'MANUAL_REMINDER',
        title: params.title,
        body: params.body,
      });
      const refreshed = await repo.loadSnapshot();
      applySnapshotState(refreshed);
      return res.sentCount;
    });
    showToast(`${sentCount}명에게 알림 · 웹 푸시를 발송했습니다.`);
  };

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
    showToast(`"${params.name}" 회기를 생성하고 전환했습니다.`);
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
                    <select
                      aria-label="회기 선택"
                      value={activeTerm.id}
                      onChange={(e) => setActiveTermId(e.target.value)}
                      className="hidden shrink-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1 text-[12px] font-semibold text-[#333D4B] outline-none transition hover:border-[#C9CFD6] focus:border-[#3182F6] md:inline-block"
                    >
                      {snapshot.terms.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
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
                    {NAV_LABELS[activeTab].full}
                  </h1>
                  <select
                    aria-label="회기 선택"
                    value={activeTerm.id}
                    onChange={(e) => setActiveTermId(e.target.value)}
                    className="hidden shrink-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1 text-[12px] font-semibold text-[#333D4B] outline-none transition hover:border-[#C9CFD6] focus:border-[#3182F6] md:inline-block"
                  >
                    {snapshot.terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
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
                    <select
                      aria-label="회기 선택"
                      value={activeTerm.id}
                      onChange={(e) => setActiveTermId(e.target.value)}
                      className="shrink-0 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1 text-[12px] font-semibold text-[#333D4B] outline-none transition hover:border-[#C9CFD6] focus:border-[#3182F6]"
                    >
                      {snapshot.terms.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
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
          />
        </Suspense>
      ) : (
        <div className="min-h-[calc(100dvh-var(--app-sticky-top))] bg-[#F2F4F6] pb-20 lg:pb-8">

      {/* 메인 레이아웃: <768px 풀블리드 / 768~1023px 풀폭 패딩 / >=1024px 224px 사이드바 + 컨텐츠 */}
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-0 px-0 pt-0 md:px-5 md:pt-4 lg:grid-cols-[224px_minmax(0,1fr)] lg:gap-6 lg:px-6 lg:pt-5">
        {/* PC(>=1024px) 좌측 계열형 네비게이션 */}
        <aside className="hidden lg:block">
          <div className="sticky top-[var(--app-sticky-top)] space-y-3 pt-1">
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
            </nav>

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
          {activeTab === 'hub' && (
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
              onNavigateTab={setActiveTab}
              onOpenBudgetStatusTab={handleOpenBudgetStatusTab}
              onOpenFinanceMode={
                capabilities.canManageFinance
                  ? () => handleOpenFinanceMode('mokjang_share')
                  : undefined
              }
              onToast={showToast}
            />
          )}

          {activeTab === 'annual_plan' && (
            <AnnualPlanView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              requestedSection={annualPlanSectionReq}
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
              onSaveBudgetPolicy={handleSaveBudgetPolicy}
              onSaveOrgChartBundle={handleSaveOrgChartBundle}
              onOpenFinanceMode={
                capabilities.canManageFinance
                  ? () => handleOpenFinanceMode('mokjang_share')
                  : undefined
              }
              onToast={showToast}
            />
          )}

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
              onConvertMeetingActionToTask={handleConvertMeetingActionToTask}
              onCreateTask={(newTask) => {
                commitSnapshot((prev) => ({
                  ...prev,
                  tasks: [...prev.tasks, newTask],
                }));
                showToast('새 업무 스텝을 등록했습니다.');
              }}
              onToggleTaskDone={handleToggleTaskDone}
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
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              snapshot={snapshot}
              activeTerm={activeTerm}
              currentMember={currentMember}
              canSendCustomReminder={
                capabilities.canSendReminders ||
                capabilities.canManageAllEvents ||
                capabilities.canManageTerm
              }
              onSendCustomReminder={handleSendManualReminder}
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
              onSavePushSubscription={async (sub) => {
                if (sub) {
                  await enqueueRepoOperation(() =>
                    repo.savePushSubscription(currentMember.id, sub)
                  );
                }
                await commitSnapshot((prev) => ({
                  ...prev,
                  members: prev.members.map((m) =>
                    m.id === currentMember.id ? { ...m, pushEnabled: true } : m
                  ),
                }));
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
              driveQuota={driveQuota}
              onUpdateSnapshot={commitSnapshot}
              onCreateNewTerm={handleCreateNewTerm}
              onSwitchTerm={(id) => {
                setActiveTermId(id);
                showToast('회기를 전환했습니다.');
              }}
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

      {/* 모바일·태블릿(<1024px) 하단 네비게이션 (5탭 컴팩트 바) */}
      <nav
        aria-label="하단 메뉴"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-[#F2F4F6] bg-white/95 backdrop-blur-md lg:hidden safe-area-bottom"
      >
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
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] leading-tight transition ${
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
          {/* 회기 선택 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">회기 선택</p>
            <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD]">
              {snapshot.terms.map((term) => {
                const selected = term.id === activeTerm.id;
                return (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => {
                      setActiveTermId(term.id);
                      setProfileSheetOpen(false);
                      showToast(`${term.name} 회기로 전환했습니다.`);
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

      {/* 모바일 행사 전환 바텀시트 */}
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
        onSaveTaskRules={(taskId, rules) =>
          commitSnapshot((prev) => ({
            ...prev,
            notificationRules: [
              ...prev.notificationRules.filter((r) => r.taskId !== taskId),
              ...rules,
            ],
          }))
        }
        onSendQuickReminder={(task) => {
          const recipients = resolveTaskOwnerMembers(snapshot, activeTerm.id, task).map(
            (m) => m.id
          );
          const evt = snapshot.events.find((e) => e.id === task.eventId);
          void handleSendManualReminder({
            eventId: task.eventId,
            recipientMemberIds: recipients,
            title: `[${evt?.title || '행사'}] 준비 리마인더`,
            body: `"${task.title}" 마감일(${task.dueDate})을 확인해 주세요.`,
          });
        }}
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
    </div>
  );
}
