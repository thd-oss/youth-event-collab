import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppBrandMark } from '../components/AppBrandMark';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calculator,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderLock,
  Layers,
  LogIn,
  Printer,
  RefreshCw,
  Settings,
  ShieldAlert,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  AccountType,
  ActiveViewMode,
  AppSettings,
  BudgetDocument,
  CategoryBudgetPeriodPlan,
  DEFAULT_GEMINI_MODEL,
  DuesLedgerState,
  FiscalYearCloudRef,
  MokjangExpenseSubType,
  MokjangGroup,
  ProcessedTransaction,
  ReceiptBookLayoutEntry,
  ReceiptBookLayoutsMap,
  SyncStatus,
  Transaction,
  TransactionType,
} from './types/finance';
import {
  clearGoogleSession,
  ensureFreshGoogleSession,
  ensureGoogleWorkspace,
  FinanceDriveTargetContext,
  FinanceVaultAccessError,
  getEffectiveGoogleClientId,
  getSpreadsheetModifiedTime,
  GOOGLE_AUTH_SESSION_CHANGED_EVENT,
  GoogleSession,
  GoogleWorkspaceInfo,
  listDriveFiscalYears,
  loadGoogleSession,
  pullAllFromGoogleSheets,
  pushAllToGoogleSheets,
  signInWithGoogle,
  warmGoogleAuthClient,
} from './utils/googleDirectSync';
import { IS_PRODUCTION_EDITION } from '../utils/appEdition';
import {
  reconcileCategoryBudgetPlansWithBudgetItems,
  sanitizeCategoryBudgetPlansMap,
} from './utils/categoryBudgetPeriod';
import { formatYearMonthKorean } from './utils/koreanCurrency';
import { notifyReceiptAuthChanged } from './utils/receiptImageLoader';
import {
  Member,
  MokjangFinanceYearMirror,
  OrgChartConfig,
} from '../types/domain';
import {
  applyWorkspaceDefaultsToSettings,
  areMokjangGroupsEqual,
  FinanceWorkspaceDefaults,
  mergePulledMokjangsWithOrgChart,
  resolveAuthoritativeOrgChartForYear,
  resolveUnifiedMokjangGroups,
  stampChangedMokjangs,
} from './useFinanceBridge';
import {
  BudgetsMap,
  computeMonthlyLedger,
  computeYearEndBalancesByAccount,
  deriveDynamicFiscalSchema,
  enrichAllTransactionsWithEvidence,
  MAX_FISCAL_YEAR,
  MIN_FISCAL_YEAR,
  normalizeBudgetsMap,
  syncBudgetsWithDepartment,
  SyncManager,
} from './utils/syncManager';
import { BudgetBuilderView } from './components/BudgetBuilderView';
import { FiscalPeriodModal } from './components/FiscalPeriodModal';
import { LedgerView } from './components/LedgerView';
import { MokjangDashboardView } from './components/MokjangDashboardView';
import { DuesLedgerView } from './components/DuesLedgerView';
import { NewFiscalYearModal } from './components/NewFiscalYearModal';
import { PrintCenterView } from './components/PrintCenterView';
import {
  SettingsTabType,
  SyncSettingsModal,
} from './components/SyncSettingsModal';
import { TdsDialog } from './components/TdsDialog';
import { TransactionBottomSheet } from './components/TransactionBottomSheet';
import {
  loadUnifiedApiConfig,
  normalizeGoogleClientIdOverride,
  UNIFIED_API_CONFIG_CHANGED_EVENT,
} from '../utils/unifiedApiConfig';
import {
  isUserActivelyEditing,
  startAdaptiveSyncPoller,
} from '../utils/adaptivePollScheduler';
import {
  clearFinanceLocalDirty,
  detectUnexpectedMassWipe,
  FinanceCloudSnapshot,
  FinanceCoreCollection,
  hasAnyFinanceData,
  hasPersistedLocalUnsyncedEdits,
  loadFinanceSyncedBase,
  markFinanceLocalDirty,
  mergeFinanceSnapshotsThreeWay,
  patchUploadedReceiptsIntoTransactions,
  saveFinanceSyncedBase,
  stampChangedBudgetsMap,
} from './utils/financeMergeEngine';

const AUTO_SYNC_DEBOUNCE_MS = 500;
const FOLLOWUP_PUSH_DELAY_MS = 150;
const SYNC_TOAST_DURATION_MS = 3500;
const ERROR_TOAST_DURATION_MS = 6000;
const URL_PARAM_TOAST_DURATION_MS = 5500;
const GOOGLE_CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';

export type FinanceVaultStatus = 'ready' | 'needs_setup' | 'no_access';

interface PendingCloudConflict {
  session: GoogleSession;
  workspace: GoogleWorkspaceInfo;
  nextSettings: AppSettings;
  remoteModifiedTime?: string;
}

interface SyncToastMessage {
  text: string;
  tone: 'info' | 'warning';
}

function parseIsoTimestampMs(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function isSameCloudTimestamp(
  remoteIso?: string | null,
  localIso?: string | null
): boolean {
  if (!remoteIso || !localIso) return false;
  const remoteMs = parseIsoTimestampMs(remoteIso);
  const localMs = parseIsoTimestampMs(localIso);
  if (remoteMs !== null && localMs !== null) {
    return remoteMs === localMs;
  }
  return remoteIso === localIso;
}

function isRemoteTimestampNewer(
  remoteIso?: string | null,
  localIso?: string | null
): boolean {
  if (!remoteIso) return false;
  if (!localIso) return true;
  const remoteMs = parseIsoTimestampMs(remoteIso);
  const localMs = parseIsoTimestampMs(localIso);
  if (remoteMs !== null && localMs !== null) {
    return remoteMs > localMs;
  }
  return remoteIso !== localIso;
}

function pickDefaultMonthForFiscalYear(
  fiscalYear: number,
  txs: Transaction[],
  isProductionMode: boolean
): string {
  const now = new Date();
  if (now.getFullYear() === fiscalYear) {
    return `${fiscalYear}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  if (!isProductionMode && fiscalYear === 2026) {
    return '2026-11';
  }
  const yearMonths = txs
    .map((tx) => tx.date?.slice(0, 7) || '')
    .filter((ym) => ym.startsWith(`${fiscalYear}-`))
    .sort();
  if (yearMonths.length > 0) {
    return yearMonths[yearMonths.length - 1];
  }
  return `${fiscalYear}-01`;
}

function applyCloudRefToSettings(
  base: AppSettings,
  fiscalYear: number,
  ref?: FiscalYearCloudRef | null
): AppSettings {
  const fyKey = String(fiscalYear);
  const nextMap: Record<string, FiscalYearCloudRef> = {
    ...(base.fiscalYearWorkspaces || {}),
  };
  if (ref) {
    nextMap[fyKey] = ref;
  }
  return {
    ...base,
    fiscalYearWorkspaces: nextMap,
    googleSpreadsheetId: ref?.spreadsheetId || '',
    googleSpreadsheetUrl: ref?.spreadsheetUrl || '',
    googleReceiptFolderId: ref?.receiptFolderId || '',
    googleReceiptFolderUrl: ref?.receiptFolderUrl || '',
    lastSyncedAt: ref?.lastSyncedAt,
    lastCloudModifiedTime: ref?.lastCloudModifiedTime,
  };
}

export interface FinanceWorkspaceShellProps {
  currentMemberName: string;
  currentMemberRoleLabel: string;
  initialView?: ActiveViewMode;
  controlledView?: ActiveViewMode;
  onViewChange?: (view: ActiveViewMode) => void;
  onExitToCollab: () => void;
  useUnifiedHeader?: boolean;
  headerContextSlot?: HTMLElement | null;
  headerActionsSlot?: HTMLElement | null;
  /** 협업 허브에서 현재 선택된 활성 회기의 연도 (예: 2026) */
  activeTermYear?: number;
  /** 협업 허브에서 현재 선택된 활성 회기명 (예: "2026 회기") */
  activeTermName?: string;
  /** 협업 허브 단일 진실 원천(SSOT) 조직도 마스터 */
  orgChart?: OrgChartConfig;
  /** orgChart.termId가 속한 회기 연도 (타 연도 장부 오염 방지) */
  orgChartFiscalYear?: number | null;
  /** 현재 사용자가 조직도 편성 수정 권한을 가지는지 여부 */
  canEditOrgRoster?: boolean;
  /** 협업 허브 전체 멤버 목록 (목자·부목자 ID 매핑용) */
  workspaceMembers?: Member[];
  /** 공용 스냅샷에 저장된 연도별 목장 사역비 비민감 미러 */
  mokjangFinanceByYear?: Record<string, MokjangFinanceYearMirror>;
  /** 협업 허브에서 유도된 부서명·작성자·결재선·회기 기본값 */
  workspaceDefaults?: FinanceWorkspaceDefaults;
  /** 목장 예산·지출 변경 시 공용 스냅샷 미러(및 선택적 조직도 목장 편성)에 양방향 반영 */
  onSyncMokjangFinance?: (
    fiscalYear: number,
    mokjangs: MokjangGroup[],
    transactions: Transaction[],
    options?: {
      syncOrgRoster?: boolean;
      preserveMirrorExpensesIfEmpty?: boolean;
    }
  ) => void;
  /** 공용 협업 Google Drive 루트 폴더 ID (04_회계_결산 Shortcut 연결용) */
  collabRootFolderId?: string;
  /** 재정 권한자(canManageFinance) 전용 Google Drive 보안 루트 폴더 ID */
  financeRootFolderId?: string;
  /** 재정 권한자 전용 Google Drive 보안 루트 폴더 URL */
  financeRootFolderUrl?: string;
  /** 현재 사용자가 전역 회계 관리 권한(canManageFinance)을 가지는지 여부 */
  canManageFinance?: boolean;
  /** 현재 사용자가 회기/워크스페이스 관리 권한(회장·관리자)을 가지는지 여부 */
  canManageTerm?: boolean;
  /** 관리자용: 재정 전용 Google Drive 루트 폴더를 즉시 생성·연결하는 콜백 */
  onProvisionFinanceVault?: () => Promise<{
    folderId: string;
    folderUrl: string;
  } | null>;
}

export const FinanceWorkspaceShell: React.FC<FinanceWorkspaceShellProps> = ({
  currentMemberName,
  currentMemberRoleLabel,
  initialView = 'ledger',
  controlledView,
  onViewChange,
  onExitToCollab,
  useUnifiedHeader = false,
  headerContextSlot = null,
  headerActionsSlot = null,
  activeTermYear,
  activeTermName,
  orgChart,
  orgChartFiscalYear = null,
  canEditOrgRoster = false,
  workspaceMembers,
  mokjangFinanceByYear,
  workspaceDefaults,
  onSyncMokjangFinance,
  collabRootFolderId,
  financeRootFolderId,
  financeRootFolderUrl,
  canManageFinance = true,
  canManageTerm = false,
  onProvisionFinanceVault,
}) => {
  const [internalView, setInternalView] = useState<ActiveViewMode>(
    controlledView ?? initialView
  );
  useEffect(() => {
    if (controlledView !== undefined) {
      setInternalView(controlledView);
      return;
    }
    setInternalView(initialView);
  }, [controlledView, initialView]);

  const activeView = controlledView ?? internalView;
  const setActiveView = useCallback(
    (nextView: ActiveViewMode) => {
      setInternalView(nextView);
      onViewChange?.(nextView);
    },
    [onViewChange]
  );

  const initialFiscalYearRef = useRef<number>(
    SyncManager.hasStoredActiveFiscalYear()
      ? SyncManager.loadActiveFiscalYear()
      : activeTermYear &&
          activeTermYear >= MIN_FISCAL_YEAR &&
          activeTermYear <= MAX_FISCAL_YEAR
        ? activeTermYear
        : SyncManager.loadActiveFiscalYear()
  );
  const [activeFiscalYear, setActiveFiscalYear] = useState<number>(
    () => initialFiscalYearRef.current
  );
  const activeFiscalYearRef = useRef<number>(activeFiscalYear);
  activeFiscalYearRef.current = activeFiscalYear;

  const orgChartRef = useRef<OrgChartConfig | undefined>(orgChart);
  orgChartRef.current = orgChart;
  const orgChartFiscalYearRef = useRef<number | null>(orgChartFiscalYear);
  orgChartFiscalYearRef.current = orgChartFiscalYear;
  const activeTermYearRef = useRef<number | undefined>(activeTermYear);
  activeTermYearRef.current = activeTermYear;
  const canEditOrgRosterRef = useRef<boolean>(canEditOrgRoster);
  canEditOrgRosterRef.current = canEditOrgRoster;
  const pendingOrgMokjangSyncRef = useRef<boolean>(false);
  const getEffectiveOrgChartForYear = useCallback(
    (fy: number): OrgChartConfig | undefined =>
      resolveAuthoritativeOrgChartForYear(
        orgChartRef.current,
        orgChartFiscalYearRef.current ?? activeTermYearRef.current ?? null,
        fy
      ),
    []
  );
  const workspaceMembersRef = useRef<Member[] | undefined>(workspaceMembers);
  workspaceMembersRef.current = workspaceMembers;
  const mokjangFinanceByYearRef = useRef<
    Record<string, MokjangFinanceYearMirror> | undefined
  >(mokjangFinanceByYear);
  mokjangFinanceByYearRef.current = mokjangFinanceByYear;
  const onSyncMokjangFinanceRef = useRef(onSyncMokjangFinance);
  onSyncMokjangFinanceRef.current = onSyncMokjangFinance;
  const workspaceDefaultsRef = useRef<FinanceWorkspaceDefaults | undefined>(
    workspaceDefaults
  );
  workspaceDefaultsRef.current = workspaceDefaults;
  const prevWorkspaceDefaultsRef = useRef<FinanceWorkspaceDefaults | undefined>(
    workspaceDefaults
  );

  const [availableFiscalYears, setAvailableFiscalYears] = useState<number[]>(
    () => {
      const initialFy = initialFiscalYearRef.current;
      SyncManager.saveActiveFiscalYear(initialFy);
      let years = SyncManager.registerFiscalYear(initialFy);
      for (const y of workspaceDefaults?.termFiscalYears || []) {
        years = SyncManager.registerFiscalYear(y);
      }
      return years;
    }
  );
  const [isPeriodModalOpen, setIsPeriodModalOpen] = useState<boolean>(false);
  const [isNewFiscalYearOpen, setIsNewFiscalYearOpen] = useState<boolean>(false);
  const [isSwitchingYear, setIsSwitchingYear] = useState<boolean>(false);

  const [accountFilter, setAccountFilter] = useState<AccountType>('all');

  const [transactions, setTransactions] = useState<Transaction[]>(() =>
    SyncManager.loadTransactions(initialFiscalYearRef.current)
  );
  const transactionsRef = useRef<Transaction[]>(transactions);
  transactionsRef.current = transactions;

  const [budgets, setBudgets] = useState<BudgetsMap>(() =>
    SyncManager.loadBudgets(initialFiscalYearRef.current)
  );
  const budgetsRef = useRef<BudgetsMap>(budgets);
  budgetsRef.current = budgets;
  const pendingDeptHealSyncRef = useRef<boolean>(false);
  const [mokjangs, setMokjangs] = useState<MokjangGroup[]>(() => {
    const fy = initialFiscalYearRef.current;
    const localMokjangs = SyncManager.loadMokjangs(fy);
    const mirror = mokjangFinanceByYear?.[String(fy)] || null;
    const effectiveOrg = resolveAuthoritativeOrgChartForYear(
      orgChart,
      orgChartFiscalYear ?? activeTermYear ?? null,
      fy
    );
    return resolveUnifiedMokjangGroups({
      orgChart: effectiveOrg,
      members: workspaceMembers,
      mirror,
      localMokjangs,
      preferLocalBudgets: localMokjangs.length > 0 || !mirror,
      allowEmptyOrgUnits: Boolean(effectiveOrg && !effectiveOrg.isLocked),
    });
  });
  const mokjangsRef = useRef<MokjangGroup[]>(mokjangs);
  mokjangsRef.current = mokjangs;

  const [duesLedger, setDuesLedger] = useState<DuesLedgerState>(() =>
    SyncManager.loadDuesLedger(initialFiscalYearRef.current)
  );
  const duesLedgerRef = useRef<DuesLedgerState>(duesLedger);
  duesLedgerRef.current = duesLedger;

  const [settings, setSettings] = useState<AppSettings>(() => {
    const fy = initialFiscalYearRef.current;
    const loaded = SyncManager.loadSettings();
    const ref = loaded.fiscalYearWorkspaces?.[String(fy)];
    const withRef = ref ? applyCloudRefToSettings(loaded, fy, ref) : loaded;
    const { settings: synced, changed } = applyWorkspaceDefaultsToSettings(
      withRef,
      workspaceDefaults
    );
    if (changed) {
      SyncManager.saveSettings(synced);
    }
    return synced;
  });
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  const financeTargetContext = useMemo<FinanceDriveTargetContext>(
    () => ({
      financeRootFolderId: financeRootFolderId?.trim() || undefined,
      collabRootFolderId: collabRootFolderId?.trim() || undefined,
      termName:
        activeTermName &&
        activeTermYear &&
        activeFiscalYear === activeTermYear
          ? activeTermName
          : `${activeFiscalYear} 회기`,
      requireSharedVault: IS_PRODUCTION_EDITION,
    }),
    [
      financeRootFolderId,
      collabRootFolderId,
      activeTermName,
      activeTermYear,
      activeFiscalYear,
    ]
  );
  const financeTargetContextRef =
    useRef<FinanceDriveTargetContext>(financeTargetContext);
  financeTargetContextRef.current = financeTargetContext;

  const [vaultStatus, setVaultStatus] = useState<FinanceVaultStatus>('ready');
  const [vaultMessage, setVaultMessage] = useState<string | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [isProvisioningVault, setIsProvisioningVault] =
    useState<boolean>(false);
  const [vaultRetryNonce, setVaultRetryNonce] = useState<number>(0);
  const lastBootstrappedKeyRef = useRef<string>('');
  const isBootstrappingRef = useRef<boolean>(false);
  const prevActiveTermYearPropRef = useRef<number | undefined>(activeTermYear);

  // 행사 협업 '맞춤 설정' 등에서 통합 API 설정이 변경되면 즉시 회계 settings에 반영
  useEffect(() => {
    const syncUnifiedApi = () => {
      const unified = loadUnifiedApiConfig();
      setSettings((prev) => ({
        ...prev,
        aiAccessCode: unified.aiAccessCode,
        geminiApiKey: unified.geminiApiKey,
        geminiModel: unified.geminiModel || prev.geminiModel,
        availableGeminiModels:
          unified.availableGeminiModels.length > 0
            ? unified.availableGeminiModels
            : prev.availableGeminiModels,
        googleClientId: unified.googleClientIdOverride,
      }));
    };
    window.addEventListener(UNIFIED_API_CONFIG_CHANGED_EVENT, syncUnifiedApi);
    return () => {
      window.removeEventListener(UNIFIED_API_CONFIG_CHANGED_EVENT, syncUnifiedApi);
    };
  }, []);

  const [yearMonth, setYearMonth] = useState<string>(() => {
    const fy = initialFiscalYearRef.current;
    const loadedSettings = SyncManager.loadSettings();
    const loadedTxs = SyncManager.loadTransactions(fy);
    return pickDefaultMonthForFiscalYear(
      fy,
      loadedTxs,
      loadedSettings.isProductionMode
    );
  });

  const [receiptLayouts, setReceiptLayouts] = useState<ReceiptBookLayoutsMap>(
    () => SyncManager.loadReceiptLayouts(initialFiscalYearRef.current)
  );
  const receiptLayoutsRef = useRef<ReceiptBookLayoutsMap>(receiptLayouts);
  receiptLayoutsRef.current = receiptLayouts;

  const [storageQuotaWarning, setStorageQuotaWarning] = useState<boolean>(false);
  const [syncToast, setSyncToast] = useState<SyncToastMessage | null>(null);
  const syncToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pendingCloudConflict, setPendingCloudConflict] =
    useState<PendingCloudConflict | null>(null);
  const pendingCloudConflictRef = useRef<PendingCloudConflict | null>(
    pendingCloudConflict
  );
  pendingCloudConflictRef.current = pendingCloudConflict;
  const [isResolvingConflict, setIsResolvingConflict] =
    useState<boolean>(false);

  const [googleSession, setGoogleSession] = useState<GoogleSession | null>(() =>
    loadGoogleSession()
  );
  // 초기 클라우드 바인딩 완료 전 자동 푸시/보정 레이스를 원천 차단하는 하이드레이션 게이트
  const [isCloudHydrated, setIsCloudHydrated] = useState<boolean>(
    () => !loadGoogleSession()
  );
  const isCloudHydratedRef = useRef<boolean>(isCloudHydrated);
  isCloudHydratedRef.current = isCloudHydrated;
  // 사용자가 UI에서 명시적으로 비우기·마지막 항목 삭제를 승인한 컬렉션 추적
  const explicitlyClearedCollectionsRef = useRef<Set<FinanceCoreCollection>>(
    new Set()
  );

  // 협업 허브에서 로그인·토큰 갱신·로그아웃이 일어나면 회계 쉘의 Google 세션을 즉시 동기화
  useEffect(() => {
    const handleSessionChanged = () => {
      const latest = loadGoogleSession();
      setGoogleSession((prev) => {
        if (!latest) {
          lastBootstrappedKeyRef.current = '';
          explicitlyClearedCollectionsRef.current.clear();
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
        } else if (!prev || prev.email !== latest.email) {
          setIsCloudHydrated(false);
          isCloudHydratedRef.current = false;
        }
        return latest;
      });
    };
    window.addEventListener(
      GOOGLE_AUTH_SESSION_CHANGED_EVENT,
      handleSessionChanged
    );
    return () => {
      window.removeEventListener(
        GOOGLE_AUTH_SESSION_CHANGED_EVENT,
        handleSessionChanged
      );
    };
  }, []);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => {
    const s = SyncManager.loadSettings();
    const sess = loadGoogleSession();
    if (sess && s.googleSpreadsheetId) return 'synced';
    if (s.gasWebAppUrl) return 'synced';
    return 'local';
  });

  // 자동 백업 트리거 및 미저장 변경 추적용 리비전 카운터 (Pull/드라이브 URL 반영 시에는 증가시키지 않음)
  const [dataRevision, setDataRevision] = useState<number>(0);
  const dataRevisionRef = useRef<number>(0);
  const lastSyncedRevisionRef = useRef<number>(0);
  const autoSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPushingGoogleRef = useRef<boolean>(false);
  const isPullingGoogleRef = useRef<boolean>(false);

  const showSyncToast = useCallback(
    (
      text: string,
      tone: 'info' | 'warning' = 'info',
      durationMs = SYNC_TOAST_DURATION_MS
    ) => {
      if (syncToastTimerRef.current) {
        clearTimeout(syncToastTimerRef.current);
      }
      setSyncToast({ text, tone });
      syncToastTimerRef.current = setTimeout(() => {
        setSyncToast(null);
        syncToastTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current) {
        clearTimeout(syncToastTimerRef.current);
      }
    };
  }, []);

  const bumpDataRevision = useCallback(
    (options?: { markDirty?: boolean; fiscalYear?: number }) => {
      const targetFy = options?.fiscalYear ?? activeFiscalYearRef.current;
      if (options?.markDirty !== false) {
        markFinanceLocalDirty(targetFy);
      }
      const next = dataRevisionRef.current + 1;
      dataRevisionRef.current = next;
      setDataRevision(next);
      if (
        isCloudHydratedRef.current &&
        !isBootstrappingRef.current &&
        loadGoogleSession() &&
        settingsRef.current.googleSpreadsheetId &&
        settingsRef.current.googleAutoSync !== false
      ) {
        setSyncStatus('syncing');
      }
    },
    []
  );

  // 바텀시트 및 설정 모달 상태
  const [isTxSheetOpen, setIsTxSheetOpen] = useState<boolean>(false);
  const [autoTriggerCamera, setAutoTriggerCamera] = useState<boolean>(false);
  const [defaultTxType, setDefaultTxType] =
    useState<TransactionType>('expense');
  const [editingTx, setEditingTx] = useState<ProcessedTransaction | null>(null);
  const [presetMokjangId, setPresetMokjangId] = useState<string | undefined>(
    undefined
  );
  const [presetMokjangSubType, setPresetMokjangSubType] = useState<
    MokjangExpenseSubType | undefined
  >(undefined);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] =
    useState<SettingsTabType>('gemini');

  const ledgerSummary = useMemo(
    () => computeMonthlyLedger(transactions, yearMonth, accountFilter),
    [transactions, yearMonth, accountFilter]
  );

  const allAccountsMonthlySummary = useMemo(
    () => computeMonthlyLedger(transactions, yearMonth, 'all'),
    [transactions, yearMonth]
  );

  const fiscalSchema = useMemo(
    () =>
      deriveDynamicFiscalSchema(budgets.annual_budget, settings, transactions),
    [budgets.annual_budget, settings, transactions]
  );

  const monthlyTxCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const tx of transactions) {
      const ym = tx.date?.slice(0, 7);
      if (ym) {
        counts[ym] = (counts[ym] || 0) + 1;
      }
    }
    return counts;
  }, [transactions]);

  const currentYearClosingBalances = useMemo(
    () => computeYearEndBalancesByAccount(transactions),
    [transactions]
  );

  const mergeDiscoveredFiscalYears = useCallback((years: number[]) => {
    let nextYears = SyncManager.loadKnownFiscalYears();
    for (const y of years) {
      nextYears = SyncManager.registerFiscalYear(y);
    }
    setAvailableFiscalYears(nextYears);
  }, []);

  // SSOT #4: 협업 허브 회기(terms) 연도 목록을 회계 선택 가능 회기 목록에 자동 병합
  const termFiscalYearsKey = (workspaceDefaults?.termFiscalYears || []).join(',');
  useEffect(() => {
    if (!workspaceDefaults?.termFiscalYears?.length) return;
    mergeDiscoveredFiscalYears(workspaceDefaults.termFiscalYears);
  }, [termFiscalYearsKey, mergeDiscoveredFiscalYears]);

  // SSOT #1 & #2: 조직도 마스터 또는 공용 사역비 미러 변경 시 회계 목장 목록 즉시 재조인 + 시트 자동 동기화 예약
  useEffect(() => {
    const fy = activeFiscalYear;
    const mirror = mokjangFinanceByYear?.[String(fy)] || null;
    const effectiveOrg = getEffectiveOrgChartForYear(fy);
    const resolved = resolveUnifiedMokjangGroups({
      orgChart: effectiveOrg,
      members: workspaceMembers,
      mirror,
      localMokjangs: mokjangsRef.current,
      preferLocalBudgets: mokjangsRef.current.length > 0 || !mirror,
      allowEmptyOrgUnits: Boolean(effectiveOrg && !effectiveOrg.isLocked),
    });
    if (!areMokjangGroupsEqual(resolved, mokjangsRef.current)) {
      const stamped = stampChangedMokjangs(mokjangsRef.current, resolved);
      setMokjangs(stamped);
      mokjangsRef.current = stamped;
      SyncManager.saveMokjangs(stamped, fy);
      if (effectiveOrg && canManageFinance) {
        if (isCloudHydratedRef.current) {
          bumpDataRevision({ fiscalYear: fy });
        } else {
          pendingOrgMokjangSyncRef.current = true;
          markFinanceLocalDirty(fy);
        }
      }
    }
  }, [
    activeFiscalYear,
    orgChart,
    orgChartFiscalYear,
    workspaceMembers,
    mokjangFinanceByYear,
    canManageFinance,
    bumpDataRevision,
    getEffectiveOrgChartForYear,
  ]);

  // SSOT #2 초기 부트스트랩: 기존 로컬 회계 데이터가 있으나 공용 미러가 비어 있는 경우 1회 게시
  useEffect(() => {
    const fyKey = String(activeFiscalYear);
    if (mokjangFinanceByYear?.[fyKey]) return;
    const hasAlloc = mokjangsRef.current.some(
      (m) => m.visitationBudget > 0 || m.fellowshipBudget > 0
    );
    const hasExpense = transactionsRef.current.some(
      (tx) => tx.type === 'expense' && Boolean(tx.mokjangId)
    );
    if (hasAlloc || hasExpense) {
      onSyncMokjangFinanceRef.current?.(
        activeFiscalYear,
        mokjangsRef.current,
        transactionsRef.current,
        { syncOrgRoster: false }
      );
    }
  }, [activeFiscalYear, mokjangFinanceByYear]);

  // SSOT #3: 협업 허브 부서명·회계 담당자·결재선 기본값 변경 시 회계 설정 추종
  useEffect(() => {
    if (!workspaceDefaults) return;
    const prevDefaults = prevWorkspaceDefaultsRef.current;
    prevWorkspaceDefaultsRef.current = workspaceDefaults;
    const { settings: nextSettings, changed } = applyWorkspaceDefaultsToSettings(
      settingsRef.current,
      workspaceDefaults,
      prevDefaults
    );
    if (changed) {
      setSettings(nextSettings);
      settingsRef.current = nextSettings;
      SyncManager.saveSettings(nextSettings);
      const { budgets: syncedBudgets, changed: budgetsChanged } =
        syncBudgetsWithDepartment(
          budgetsRef.current,
          nextSettings.departmentName,
          prevDefaults?.departmentName,
          nextSettings.authorName,
          prevDefaults?.authorName
        );
      if (budgetsChanged) {
        setBudgets(syncedBudgets);
        budgetsRef.current = syncedBudgets;
        SyncManager.saveBudgets(syncedBudgets, activeFiscalYearRef.current);
      }
    }
  }, [workspaceDefaults]);

  const handleSaveTransaction = async (savedTx: Transaction) => {
    const fy = activeFiscalYearRef.current;
    const stampedTx: Transaction = {
      ...savedTx,
      updatedAt: new Date().toISOString(),
    };
    const currentTxs = transactionsRef.current;
    const exists = currentTxs.some((t) => t.id === stampedTx.id);
    const nextTransactions = exists
      ? currentTxs.map((t) => (t.id === stampedTx.id ? stampedTx : t))
      : [...currentTxs, stampedTx];

    setTransactions(nextTransactions);
    transactionsRef.current = nextTransactions;
    if (nextTransactions.length > 0) {
      explicitlyClearedCollectionsRef.current.delete('transactions');
    }
    const savedLocal = SyncManager.saveTransactions(nextTransactions, fy);
    setStorageQuotaWarning(!savedLocal);
    onSyncMokjangFinanceRef.current?.(
      fy,
      mokjangsRef.current,
      nextTransactions,
      { syncOrgRoster: false }
    );
    bumpDataRevision();

    const txYm = stampedTx.date.slice(0, 7);
    if (txYm.startsWith(`${fy}-`) && txYm !== yearMonth) {
      setYearMonth(txYm);
    }

    if (settings.gasWebAppUrl.trim()) {
      setSyncStatus('syncing');
      try {
        const computedForMonth = computeMonthlyLedger(
          nextTransactions,
          txYm,
          'all'
        );
        const enrichedTx =
          computedForMonth.processedTransactions.find(
            (t) => t.id === stampedTx.id
          ) || stampedTx;
        const res = await SyncManager.pushTransactionToGas(
          settings.gasWebAppUrl,
          enrichedTx
        );
        if (res.ok) {
          if (res.receiptDriveUrl) {
            const withDrive = transactionsRef.current.map((t) =>
              t.id === stampedTx.id
                ? {
                    ...t,
                    receiptImage: res.receiptImage || t.receiptImage,
                    receiptDriveUrl: res.receiptDriveUrl,
                  }
                : t
            );
            setTransactions(withDrive);
            transactionsRef.current = withDrive;
            const savedDriveLocal = SyncManager.saveTransactions(withDrive, fy);
            setStorageQuotaWarning(!savedDriveLocal);
          }
          setSyncStatus('synced');
        } else {
          setSyncStatus('local');
        }
      } catch {
        setSyncStatus('local');
      }
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const fy = activeFiscalYearRef.current;
    const prevCount = transactionsRef.current.length;
    const nextTransactions = transactionsRef.current.filter((t) => t.id !== id);
    if (prevCount > 0 && nextTransactions.length === 0) {
      explicitlyClearedCollectionsRef.current.add('transactions');
    }
    setTransactions(nextTransactions);
    transactionsRef.current = nextTransactions;
    const savedLocal = SyncManager.saveTransactions(nextTransactions, fy);
    if (savedLocal) setStorageQuotaWarning(false);
    onSyncMokjangFinanceRef.current?.(
      fy,
      mokjangsRef.current,
      nextTransactions,
      { syncOrgRoster: false }
    );
    bumpDataRevision();

    if (settings.gasWebAppUrl.trim()) {
      setSyncStatus('syncing');
      try {
        await SyncManager.deleteTransactionFromGas(settings.gasWebAppUrl, id);
        setSyncStatus('synced');
      } catch {
        setSyncStatus('local');
      }
    }
  };

  const handleUpdateBudgets = (nextBudgets: BudgetsMap) => {
    const fy = activeFiscalYearRef.current;
    const prevBudgets = budgetsRef.current;
    const annualItemsChanged =
      prevBudgets.annual_budget.items !== nextBudgets.annual_budget.items;
    const preparedBudgets: BudgetsMap =
      annualItemsChanged && nextBudgets.annual_budget.categoryBudgetPlans
        ? {
            ...nextBudgets,
            annual_budget: {
              ...nextBudgets.annual_budget,
              categoryBudgetPlans: reconcileCategoryBudgetPlansWithBudgetItems(
                prevBudgets.annual_budget.items,
                nextBudgets.annual_budget.items,
                nextBudgets.annual_budget.categoryBudgetPlans
              ),
            },
          }
        : nextBudgets;
    const normalized = stampChangedBudgetsMap(prevBudgets, preparedBudgets, fy);

    const prevAnnualCount = prevBudgets.annual_budget.items.length;
    const nextAnnualCount = normalized.annual_budget.items.length;
    if (prevAnnualCount > 0 && nextAnnualCount === 0) {
      explicitlyClearedCollectionsRef.current.add('annual_budget');
    } else if (nextAnnualCount > 0) {
      explicitlyClearedCollectionsRef.current.delete('annual_budget');
    }

    const prevClaimCount = prevBudgets.claims.reduce(
      (sum, c) => sum + c.items.length,
      0
    );
    const nextClaimCount = normalized.claims.reduce(
      (sum, c) => sum + c.items.length,
      0
    );
    if (prevClaimCount > 0 && nextClaimCount === 0) {
      explicitlyClearedCollectionsRef.current.add('claims');
    } else if (nextClaimCount > 0) {
      explicitlyClearedCollectionsRef.current.delete('claims');
    }

    setBudgets(normalized);
    budgetsRef.current = normalized;
    SyncManager.saveBudgets(normalized, fy);
    bumpDataRevision();
  };

  const handleUpdateCategoryBudgetPlans = (
    nextPlans: Record<string, CategoryBudgetPeriodPlan>
  ) => {
    const currentBudgets = budgetsRef.current;
    const cleanPlans = sanitizeCategoryBudgetPlansMap(nextPlans);
    handleUpdateBudgets({
      ...currentBudgets,
      annual_budget: {
        ...currentBudgets.annual_budget,
        categoryBudgetPlans: cleanPlans,
      },
    });
  };

  const handleUpdateMokjangs = (nextMokjangs: MokjangGroup[]) => {
    const fy = activeFiscalYearRef.current;
    const now = new Date().toISOString();
    const prevById = new Map(mokjangsRef.current.map((m) => [m.id, m]));
    const stampedMokjangs = nextMokjangs.map((m) => {
      const prev = prevById.get(m.id);
      if (
        !prev ||
        prev.name !== m.name ||
        prev.leaderName !== m.leaderName ||
        prev.memberCount !== m.memberCount ||
        prev.visitationBudget !== m.visitationBudget ||
        prev.fellowshipBudget !== m.fellowshipBudget ||
        (prev.note || '') !== (m.note || '')
      ) {
        return { ...m, updatedAt: now };
      }
      return m;
    });
    setMokjangs(stampedMokjangs);
    mokjangsRef.current = stampedMokjangs;
    SyncManager.saveMokjangs(stampedMokjangs, fy);
    const canSyncRosterToOrg = Boolean(
      canEditOrgRosterRef.current &&
        (orgChartFiscalYearRef.current == null ||
          orgChartFiscalYearRef.current === fy)
    );
    onSyncMokjangFinanceRef.current?.(
      fy,
      stampedMokjangs,
      transactionsRef.current,
      {
        syncOrgRoster: canSyncRosterToOrg,
        preserveMirrorExpensesIfEmpty: true,
      }
    );
    bumpDataRevision();
  };

  const handleUpdateDuesLedger = (nextDues: DuesLedgerState) => {
    const fy = activeFiscalYearRef.current;
    const now = new Date().toISOString();
    const prevById = new Map(
      (duesLedgerRef.current.entries || []).map((e) => [e.id, e])
    );
    const stampedEntries = (nextDues.entries || []).map((entry) => {
      const prev = prevById.get(entry.id);
      if (
        !prev ||
        prev.date !== entry.date ||
        prev.type !== entry.type ||
        prev.title !== entry.title ||
        (prev.counterparty || '') !== (entry.counterparty || '') ||
        prev.paymentMethod !== entry.paymentMethod ||
        Number(prev.amount) !== Number(entry.amount) ||
        (prev.memo || '') !== (entry.memo || '')
      ) {
        return { ...entry, updatedAt: now };
      }
      return entry;
    });
    const prevDuesCount = duesLedgerRef.current.entries?.length || 0;
    if (prevDuesCount > 0 && stampedEntries.length === 0) {
      explicitlyClearedCollectionsRef.current.add('dues');
    } else if (stampedEntries.length > 0) {
      explicitlyClearedCollectionsRef.current.delete('dues');
    }
    const normalized: DuesLedgerState = {
      ...nextDues,
      fiscalYear: fy,
      entries: stampedEntries,
      updatedAt: now,
    };
    setDuesLedger(normalized);
    duesLedgerRef.current = normalized;
    SyncManager.saveDuesLedger(normalized, fy);
    bumpDataRevision();
  };

  const handleAddCustomCategory = (
    type: TransactionType,
    newCategory: string,
    monthlyBudgetAmount?: number
  ) => {
    const fy = activeFiscalYearRef.current;
    if (type === 'income') {
      const nextCustom = Array.from(
        new Set([...(settings.customIncomeCategories || []), newCategory])
      );
      const nextSettings = { ...settings, customIncomeCategories: nextCustom };
      setSettings(nextSettings);
      settingsRef.current = nextSettings;
      SyncManager.saveSettings(nextSettings);
    } else {
      const nextCustom = Array.from(
        new Set([...(settings.customExpenseCategories || []), newCategory])
      );
      const nextSettings = { ...settings, customExpenseCategories: nextCustom };
      setSettings(nextSettings);
      settingsRef.current = nextSettings;
      SyncManager.saveSettings(nextSettings);

      if (monthlyBudgetAmount && monthlyBudgetAmount > 0) {
        const annualAmount = monthlyBudgetAmount * 12;
        const nextAnnualDoc: BudgetDocument = {
          ...budgets.annual_budget,
          items: [
            ...budgets.annual_budget.items,
            {
              id: `ab-${Date.now()}`,
              category: newCategory,
              subCategory: '기타',
              itemName: '',
              formula: `월 ${monthlyBudgetAmount.toLocaleString('ko-KR')}원 × 12개월`,
              amount: annualAmount,
              note: '',
            },
          ],
        };
        handleUpdateBudgets({
          ...budgets,
          annual_budget: nextAnnualDoc,
        });
      }
    }
    void fy;
  };

  const handleUpdateSettings = (nextSettings: AppSettings) => {
    const prevSettings = settingsRef.current;
    setSettings(nextSettings);
    settingsRef.current = nextSettings;
    SyncManager.saveSettings(nextSettings);

    // 전역 기본 정보(부서명·작성자)를 연간예산안·수련회청구서 문서에 단일 기준(SSOT)으로 전파
    const { budgets: syncedBudgets, changed: budgetsChanged } =
      syncBudgetsWithDepartment(
        budgetsRef.current,
        nextSettings.departmentName,
        prevSettings.departmentName,
        nextSettings.authorName,
        prevSettings.authorName
      );
    if (budgetsChanged) {
      setBudgets(syncedBudgets);
      budgetsRef.current = syncedBudgets;
      SyncManager.saveBudgets(syncedBudgets, activeFiscalYearRef.current);
    }

    bumpDataRevision();
    if (!googleSession || !nextSettings.googleSpreadsheetId) {
      setSyncStatus(nextSettings.gasWebAppUrl.trim() ? 'synced' : 'local');
    } else if (nextSettings.googleAutoSync === false) {
      setSyncStatus('synced');
    }
  };

  const handleUpdateReceiptLayout = useCallback(
    (scopeKey: string, entry: ReceiptBookLayoutEntry) => {
      const next: ReceiptBookLayoutsMap = {
        ...receiptLayoutsRef.current,
        [scopeKey]: entry,
      };
      receiptLayoutsRef.current = next;
      setReceiptLayouts(next);
      const saved = SyncManager.saveReceiptLayouts(
        next,
        activeFiscalYearRef.current
      );
      if (!saved) {
        setStorageQuotaWarning(true);
      } else {
        setStorageQuotaWarning(false);
      }
      bumpDataRevision();
    },
    [bumpDataRevision]
  );

  const applyFinanceVaultError = useCallback(
    (err: unknown): err is FinanceVaultAccessError => {
      if (!(err instanceof FinanceVaultAccessError)) return false;
      setVaultStatus(
        err.code === 'VAULT_NOT_CONFIGURED' ? 'needs_setup' : 'no_access'
      );
      setVaultMessage(err.message);
      setLastSyncError(err.message);
      setSyncStatus('local');
      return true;
    },
    []
  );

  /**
   * 구글 시트에서 특정 회계연도의 전체 데이터를 내려받아 로컬 상태와 저장소에 원자적으로 반영합니다.
   */
  const applyCloudPull = useCallback(
    async (
      accessToken: string,
      spreadsheetId: string,
      baseSettings: AppSettings,
      targetYear = activeFiscalYearRef.current
    ) => {
      if (isPullingGoogleRef.current) return null;
      isPullingGoogleRef.current = true;
      setSyncStatus('syncing');
      try {
        const pulled = await pullAllFromGoogleSheets(
          accessToken,
          spreadsheetId,
          baseSettings,
          targetYear
        );
        // 구글 시트 설정 탭에 남아 있던 과거 샘플 작성자('김동훈' 등)를 현재 회기 회계 직책자로 자동 교정
        const { settings: healedPulledSettings, changed: settingsHealed } =
          applyWorkspaceDefaultsToSettings(
            pulled.settings,
            workspaceDefaultsRef.current
          );
        const { budgets: normalizedBudgets, changed: deptHealed } =
          syncBudgetsWithDepartment(
            pulled.budgets,
            healedPulledSettings.departmentName,
            undefined,
            healedPulledSettings.authorName
          );
        const existingRef = baseSettings.fiscalYearWorkspaces?.[String(targetYear)];
        const updatedRef: FiscalYearCloudRef = {
          folderId: existingRef?.folderId,
          folderUrl: existingRef?.folderUrl,
          spreadsheetId,
          spreadsheetUrl:
            existingRef?.spreadsheetUrl ||
            baseSettings.googleSpreadsheetUrl ||
            `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
          receiptFolderId:
            existingRef?.receiptFolderId ||
            baseSettings.googleReceiptFolderId ||
            '',
          receiptFolderUrl:
            existingRef?.receiptFolderUrl ||
            baseSettings.googleReceiptFolderUrl ||
            '',
          lastSyncedAt: healedPulledSettings.lastSyncedAt,
          lastCloudModifiedTime:
            pulled.remoteModifiedTime ||
            healedPulledSettings.lastCloudModifiedTime,
        };
        const syncedSettings = applyCloudRefToSettings(
          healedPulledSettings,
          targetYear,
          updatedRef
        );

        const effectiveOrg = getEffectiveOrgChartForYear(targetYear);
        const allowEmptyOrgUnits = Boolean(effectiveOrg && !effectiveOrg.isLocked);
        const resolvedMokjangs = mergePulledMokjangsWithOrgChart(
          pulled.mokjangs,
          effectiveOrg,
          workspaceMembersRef.current,
          { allowEmptyOrgUnits }
        );
        const mokjangHealed =
          Boolean(effectiveOrg) &&
          !areMokjangGroupsEqual(pulled.mokjangs, resolvedMokjangs);
        const finalMokjangs = mokjangHealed
          ? stampChangedMokjangs(pulled.mokjangs, resolvedMokjangs)
          : resolvedMokjangs;
        const savedTx = SyncManager.saveTransactions(
          pulled.transactions,
          targetYear
        );
        SyncManager.saveMokjangs(finalMokjangs, targetYear);
        SyncManager.saveDuesLedger(pulled.duesLedger, targetYear);
        SyncManager.saveBudgets(normalizedBudgets, targetYear);
        SyncManager.saveSettings(syncedSettings);
        const savedLayouts = SyncManager.saveReceiptLayouts(
          pulled.receiptLayouts,
          targetYear
        );
        saveFinanceSyncedBase(targetYear, {
          transactions: pulled.transactions,
          mokjangs: pulled.mokjangs,
          duesLedger: pulled.duesLedger,
          budgets: normalizedBudgets,
          settings: syncedSettings,
          receiptLayouts: pulled.receiptLayouts,
        });
        const canBackfillOrgFromSheet = Boolean(
          canEditOrgRosterRef.current &&
            !effectiveOrg &&
            (orgChartFiscalYearRef.current == null ||
              orgChartFiscalYearRef.current === targetYear) &&
            finalMokjangs.length > 0
        );
        onSyncMokjangFinanceRef.current?.(
          targetYear,
          finalMokjangs,
          pulled.transactions,
          {
            syncOrgRoster: canBackfillOrgFromSheet,
          }
        );

        if (activeFiscalYearRef.current === targetYear) {
          setTransactions(pulled.transactions);
          transactionsRef.current = pulled.transactions;
          setMokjangs(finalMokjangs);
          mokjangsRef.current = finalMokjangs;
          setDuesLedger(pulled.duesLedger);
          duesLedgerRef.current = pulled.duesLedger;
          setBudgets(normalizedBudgets);
          budgetsRef.current = normalizedBudgets;
          setSettings(syncedSettings);
          settingsRef.current = syncedSettings;
          setReceiptLayouts(pulled.receiptLayouts);
          receiptLayoutsRef.current = pulled.receiptLayouts;
          setStorageQuotaWarning(!savedTx || !savedLayouts);
          if (deptHealed || settingsHealed || (mokjangHealed && canManageFinance)) {
            bumpDataRevision({ fiscalYear: targetYear });
          } else {
            clearFinanceLocalDirty(targetYear);
            lastSyncedRevisionRef.current = dataRevisionRef.current;
          }
          setLastSyncError(null);
          setSyncStatus('synced');
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
        }
        return {
          transactionCount: pulled.transactions.length,
          mokjangCount: finalMokjangs.length,
          annualBudgetCount: normalizedBudgets.annual_budget.items.length,
          retreatBudgetCount: normalizedBudgets.claims.reduce(
            (sum, c) => sum + c.items.length,
            0
          ),
          remoteModifiedTime: pulled.remoteModifiedTime,
        };
      } catch (err) {
        const refreshed = await ensureFreshGoogleSession();
        if (!refreshed) setGoogleSession(null);
        setLastSyncError(
          err instanceof Error
            ? err.message
            : '구글 시트 데이터를 불러오는 중 오류가 발생했습니다.'
        );
        setSyncStatus('error');
        throw err;
      } finally {
        isPullingGoogleRef.current = false;
      }
    },
    [bumpDataRevision, canManageFinance, getEffectiveOrgChartForYear]
  );

  /**
   * 활성 Google 세션과 재정 전용 Drive 볼트 컨텍스트를 기준으로
   * 현재 회기의 회계장부 시트·영수증 폴더를 자동 바인딩하고 스마트 병합/백업합니다.
   */
  const bindWorkspaceWithSession = useCallback(
    async (
      session: GoogleSession,
      options?: {
        clientIdOverride?: string;
      }
    ): Promise<{
      session: GoogleSession;
      workspace: GoogleWorkspaceInfo;
      autoBackedUp: boolean;
      autoHydrated?: boolean;
      conflictPending?: boolean;
    }> => {
      setGoogleSession(session);
      setSyncStatus('syncing');
      setLastSyncError(null);

      const fy = activeFiscalYearRef.current;
      const currentSettings = settingsRef.current;
      const currentTransactions = transactionsRef.current;
      const currentBudgets = budgetsRef.current;
      const currentMokjangs = mokjangsRef.current;
      const targetContext: FinanceDriveTargetContext = {
        ...financeTargetContextRef.current,
        termName:
          financeTargetContextRef.current.termName || `${fy} 회기`,
      };

      // 다른 계정으로 로그인한 경우 이전 계정의 워크스페이스 맵은 비우고 새 컨텍스트로 재탐색
      const isSameAccount = Boolean(
        currentSettings.googleAccountEmail &&
          currentSettings.googleAccountEmail === session.email
      );
      const existingFyRef = isSameAccount
        ? currentSettings.fiscalYearWorkspaces?.[String(fy)]
        : undefined;
      const previousSpreadsheetId =
        existingFyRef?.spreadsheetId ||
        (isSameAccount ? currentSettings.googleSpreadsheetId : undefined);

      try {
        const [workspace, remoteYears] = await Promise.all([
          ensureGoogleWorkspace(
            session.accessToken,
            currentSettings.departmentName,
            fy,
            previousSpreadsheetId,
            targetContext
          ),
          listDriveFiscalYears(session.accessToken, targetContext),
        ]);

        setVaultStatus('ready');
        setVaultMessage(null);
        mergeDiscoveredFiscalYears([...remoteYears, fy]);

        const isSameSheet = Boolean(
          previousSpreadsheetId &&
            previousSpreadsheetId === workspace.spreadsheetId
        );
        const newFyRef: FiscalYearCloudRef = {
          folderId: workspace.yearFolderId,
          folderUrl: workspace.yearFolderUrl,
          spreadsheetId: workspace.spreadsheetId,
          spreadsheetUrl: workspace.spreadsheetUrl,
          receiptFolderId: workspace.receiptFolderId,
          receiptFolderUrl: workspace.receiptFolderUrl,
          lastSyncedAt:
            isSameAccount && isSameSheet
              ? existingFyRef?.lastSyncedAt
              : undefined,
          lastCloudModifiedTime:
            isSameAccount && isSameSheet
              ? existingFyRef?.lastCloudModifiedTime ||
                currentSettings.lastCloudModifiedTime
              : undefined,
        };

        const baseNextSettings: AppSettings = {
          ...currentSettings,
          googleClientId:
            options?.clientIdOverride !== undefined
              ? normalizeGoogleClientIdOverride(options.clientIdOverride)
              : currentSettings.googleClientId,
          googleAccountEmail: session.email,
          googleAccountName: session.name,
          googleAutoSync: currentSettings.googleAutoSync ?? true,
          fiscalYearWorkspaces: isSameAccount
            ? currentSettings.fiscalYearWorkspaces || {}
            : {},
        };
        const nextSettings = applyCloudRefToSettings(
          baseNextSettings,
          fy,
          newFyRef
        );
        setSettings(nextSettings);
        settingsRef.current = nextSettings;
        SyncManager.saveSettings(nextSettings);

        const localSnapshotAtBind: FinanceCloudSnapshot = {
          transactions: currentTransactions,
          mokjangs: currentMokjangs,
          duesLedger: duesLedgerRef.current,
          budgets: currentBudgets,
          settings: nextSettings,
          receiptLayouts: receiptLayoutsRef.current,
        };
        const localHasMeaningfulData = hasAnyFinanceData(localSnapshotAtBind);

        // 1) 시트가 새로 생성되었거나 API 검증 결과 모든 데이터 탭이 비어 있는 경우에만 초기 백업
        if (workspace.createdNewSpreadsheet || !workspace.hasExistingData) {
          if (!workspace.createdNewSpreadsheet && !localHasMeaningfulData) {
            lastSyncedRevisionRef.current = dataRevisionRef.current;
            setLastSyncError(null);
            setSyncStatus('synced');
            setIsCloudHydrated(true);
            isCloudHydratedRef.current = true;
            return {
              session,
              workspace,
              autoBackedUp: false,
              autoHydrated: false,
              conflictPending: false,
            };
          }
          const revisionAtPushStart = dataRevisionRef.current;
          const pushRes = await pushAllToGoogleSheets(
            session.accessToken,
            workspace.spreadsheetId,
            workspace.receiptFolderId,
            {
              fiscalYear: fy,
              transactions:
                enrichAllTransactionsWithEvidence(currentTransactions),
              budgets: currentBudgets,
              mokjangs: currentMokjangs,
              duesLedger: duesLedgerRef.current,
              settings: nextSettings,
              receiptLayouts: receiptLayoutsRef.current,
            }
          );
          const patchedTxs = patchUploadedReceiptsIntoTransactions(
            transactionsRef.current,
            pushRes.updatedTransactions
          );
          setTransactions(patchedTxs);
          transactionsRef.current = patchedTxs;
          const savedTx = SyncManager.saveTransactions(patchedTxs, fy);
          setStorageQuotaWarning(!savedTx);
          const syncedSettings = applyCloudRefToSettings(nextSettings, fy, {
            ...newFyRef,
            lastSyncedAt: pushRes.syncedAt,
            lastCloudModifiedTime:
              pushRes.remoteModifiedTime || pushRes.syncedAt,
          });
          setSettings(syncedSettings);
          settingsRef.current = syncedSettings;
          SyncManager.saveSettings(syncedSettings);
          saveFinanceSyncedBase(fy, {
            transactions: pushRes.updatedTransactions,
            mokjangs: currentMokjangs,
            duesLedger: duesLedgerRef.current,
            budgets: currentBudgets,
            settings: syncedSettings,
            receiptLayouts: receiptLayoutsRef.current,
          });
          explicitlyClearedCollectionsRef.current.clear();
          if (dataRevisionRef.current === revisionAtPushStart) {
            clearFinanceLocalDirty(fy);
          }
          lastSyncedRevisionRef.current = revisionAtPushStart;
          setLastSyncError(null);
          setSyncStatus('synced');
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          return {
            session,
            workspace,
            autoBackedUp: true,
            autoHydrated: false,
            conflictPending: false,
          };
        }

        // 2) 드라이브에 기존 작업 데이터가 있는 경우: 동일 버전 / 자동 이어받기 / 무손실 3-Way 병합 / 충돌 보호 분기
        //    명시적 로컬 수정(dirty) 또는 syncedBase 대비 실제 차이만 미저장 로컬 변경으로 인정해
        //    기준선(base)이 없는 유휴 기기/구버전 캐시의 좀비 역덮어쓰기를 원천 차단한다.
        const persistedDirty = hasPersistedLocalUnsyncedEdits(
          fy,
          localSnapshotAtBind
        );
        const hasLocalUnsavedEdits =
          dataRevisionRef.current !== lastSyncedRevisionRef.current ||
          persistedDirty;
        // 거래내역뿐 아니라 예산안·청구서·회비·목장예산 중 하나라도 있으면 절대 빈 로컬로 오판하지 않음
        const isLocalSampleOrEmpty = !localHasMeaningfulData;
        const isSwitchedAccount = Boolean(
          currentSettings.googleAccountEmail &&
            currentSettings.googleAccountEmail !== session.email
        );
        const localKnownModified = isSameSheet
          ? existingFyRef?.lastCloudModifiedTime ||
            currentSettings.lastCloudModifiedTime
          : undefined;
        const isSameCloudVersion = Boolean(
          isSameAccount &&
            isSameSheet &&
            isSameCloudTimestamp(
              workspace.remoteModifiedTime,
              localKnownModified
            )
        );
        const isCloudNewer = isRemoteTimestampNewer(
          workspace.remoteModifiedTime,
          localKnownModified
        );

        if (isSameCloudVersion && !hasLocalUnsavedEdits) {
          clearFinanceLocalDirty(fy);
          setLastSyncError(null);
          setSyncStatus('synced');
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          if (pendingDeptHealSyncRef.current || pendingOrgMokjangSyncRef.current) {
            pendingDeptHealSyncRef.current = false;
            pendingOrgMokjangSyncRef.current = false;
            bumpDataRevision({ fiscalYear: fy });
          }
          return {
            session,
            workspace,
            autoBackedUp: false,
            autoHydrated: false,
            conflictPending: false,
          };
        }

        if (
          isLocalSampleOrEmpty ||
          isSwitchedAccount ||
          (!hasLocalUnsavedEdits && (!isSameSheet || isCloudNewer))
        ) {
          await applyCloudPull(
            session.accessToken,
            workspace.spreadsheetId,
            nextSettings,
            fy
          );
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          return {
            session,
            workspace,
            autoBackedUp: false,
            autoHydrated: true,
            conflictPending: false,
          };
        }

        // 동일 계정에서 새로고침 전 미업로드 로컬 변경이 남아 있으면 덮어쓰지 않고 무손실 3-Way 병합
        if (isSameAccount && hasLocalUnsavedEdits) {
          const pulled = await pullAllFromGoogleSheets(
            session.accessToken,
            workspace.spreadsheetId,
            nextSettings,
            fy
          );
          const { settings: healedRemoteSettings } =
            applyWorkspaceDefaultsToSettings(
              pulled.settings,
              workspaceDefaultsRef.current
            );
          const { budgets: normalizedRemoteBudgets } =
            syncBudgetsWithDepartment(
              pulled.budgets,
              healedRemoteSettings.departmentName,
              undefined,
              healedRemoteSettings.authorName
            );
          const bindEffectiveOrg = getEffectiveOrgChartForYear(fy);
          const resolvedRemoteMokjangs = mergePulledMokjangsWithOrgChart(
            pulled.mokjangs,
            bindEffectiveOrg,
            workspaceMembersRef.current,
            { allowEmptyOrgUnits: Boolean(bindEffectiveOrg && !bindEffectiveOrg.isLocked) }
          );
          const remoteSnapshot: FinanceCloudSnapshot = {
            transactions: pulled.transactions,
            mokjangs: resolvedRemoteMokjangs,
            duesLedger: pulled.duesLedger,
            budgets: normalizedRemoteBudgets,
            settings: healedRemoteSettings,
            receiptLayouts: pulled.receiptLayouts,
          };
          const mergeRes = mergeFinanceSnapshotsThreeWay(
            loadFinanceSyncedBase(fy),
            localSnapshotAtBind,
            remoteSnapshot,
            fy,
            {
              explicitlyClearedCollections:
                explicitlyClearedCollectionsRef.current,
            }
          );
          if (bindEffectiveOrg) {
            mergeRes.merged.mokjangs = stampChangedMokjangs(
              remoteSnapshot.mokjangs,
              resolveUnifiedMokjangGroups({
                orgChart: bindEffectiveOrg,
                members: workspaceMembersRef.current,
                localMokjangs: mergeRes.merged.mokjangs,
                preferLocalBudgets: true,
                allowEmptyOrgUnits: !bindEffectiveOrg.isLocked,
              })
            );
          }
          const mergedSettings = applyCloudRefToSettings(
            mergeRes.merged.settings,
            fy,
            {
              ...newFyRef,
              lastCloudModifiedTime:
                pulled.remoteModifiedTime ||
                workspace.remoteModifiedTime ||
                newFyRef.lastCloudModifiedTime,
            }
          );
          if (activeFiscalYearRef.current === fy) {
            setTransactions(mergeRes.merged.transactions);
            transactionsRef.current = mergeRes.merged.transactions;
            SyncManager.saveTransactions(mergeRes.merged.transactions, fy);

            setMokjangs(mergeRes.merged.mokjangs);
            mokjangsRef.current = mergeRes.merged.mokjangs;
            SyncManager.saveMokjangs(mergeRes.merged.mokjangs, fy);

            setDuesLedger(mergeRes.merged.duesLedger);
            duesLedgerRef.current = mergeRes.merged.duesLedger;
            SyncManager.saveDuesLedger(mergeRes.merged.duesLedger, fy);

            setBudgets(mergeRes.merged.budgets);
            budgetsRef.current = mergeRes.merged.budgets;
            SyncManager.saveBudgets(mergeRes.merged.budgets, fy);

            setReceiptLayouts(mergeRes.merged.receiptLayouts);
            receiptLayoutsRef.current = mergeRes.merged.receiptLayouts;
            SyncManager.saveReceiptLayouts(mergeRes.merged.receiptLayouts, fy);

            setSettings(mergedSettings);
            settingsRef.current = mergedSettings;
            SyncManager.saveSettings(mergedSettings);
          }
          setLastSyncError(null);
          setSyncStatus('synced');
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          bumpDataRevision();
          return {
            session,
            workspace,
            autoBackedUp: false,
            autoHydrated: true,
            conflictPending: false,
          };
        }

        // 양쪽에 서로 다른 실제 작업 내역이 충돌할 때만 선택 다이얼로그 오픈
        setPendingCloudConflict({
          session,
          workspace,
          nextSettings,
          remoteModifiedTime: workspace.remoteModifiedTime,
        });
        setSyncStatus('local');
        setIsCloudHydrated(false);
        isCloudHydratedRef.current = false;
        return {
          session,
          workspace,
          autoBackedUp: false,
          autoHydrated: false,
          conflictPending: true,
        };
      } catch (err) {
        if (applyFinanceVaultError(err)) {
          throw err;
        }
        const errMsg =
          err instanceof Error
            ? err.message
            : '구글 드라이브 회계 워크스페이스 연결 중 오류가 발생했습니다.';
        setLastSyncError(errMsg);
        setSyncStatus('error');
        throw err;
      }
    },
    [
      applyCloudPull,
      applyFinanceVaultError,
      bumpDataRevision,
      mergeDiscoveredFiscalYears,
    ]
  );

  /**
   * Google OAuth 로그인 + 재정 전용 드라이브 폴더({YYYY 회기}/04_회계_결산) 자동 연결 + 스마트 이어받기/충돌 보호
   */
  const handleGoogleSignIn = async (
    clientId: string
  ): Promise<{
    session: GoogleSession;
    workspace: GoogleWorkspaceInfo;
    autoBackedUp: boolean;
    autoHydrated?: boolean;
    conflictPending?: boolean;
  }> => {
    const cleanClientId = clientId.trim();
    const session = await signInWithGoogle(
      cleanClientId,
      'select_account',
      settingsRef.current.googleAccountEmail || undefined
    );
    return bindWorkspaceWithSession(session, {
      clientIdOverride: cleanClientId,
    });
  };

  const handleResolveCloudConflict = async (choice: 'pull' | 'push') => {
    if (!pendingCloudConflict || isResolvingConflict) return;
    const conflict = pendingCloudConflict;
    const fy = conflict.workspace.fiscalYear || activeFiscalYearRef.current;
    setIsResolvingConflict(true);
    try {
      const activeSession =
        (await ensureFreshGoogleSession()) || conflict.session;
      if (choice === 'pull') {
        await applyCloudPull(
          activeSession.accessToken,
          conflict.workspace.spreadsheetId,
          conflict.nextSettings,
          fy
        );
        pendingCloudConflictRef.current = null;
        setPendingCloudConflict(null);
        setIsCloudHydrated(true);
        isCloudHydratedRef.current = true;
        showSyncToast(`${fy}년 드라이브 데이터를 불러왔습니다.`);
      } else {
        setSyncStatus('syncing');
        const revisionAtPushStart = dataRevisionRef.current;
        const pushRes = await pushAllToGoogleSheets(
          activeSession.accessToken,
          conflict.workspace.spreadsheetId,
          conflict.workspace.receiptFolderId,
          {
            fiscalYear: fy,
            transactions: enrichAllTransactionsWithEvidence(
              transactionsRef.current
            ),
            budgets: budgetsRef.current,
            mokjangs: mokjangsRef.current,
            duesLedger: duesLedgerRef.current,
            settings: conflict.nextSettings,
            receiptLayouts: receiptLayoutsRef.current,
          }
        );
        const patchedTxs = patchUploadedReceiptsIntoTransactions(
          transactionsRef.current,
          pushRes.updatedTransactions
        );
        setTransactions(patchedTxs);
        transactionsRef.current = patchedTxs;
        const savedTx = SyncManager.saveTransactions(patchedTxs, fy);
        setStorageQuotaWarning(!savedTx);
        const prevRef = conflict.nextSettings.fiscalYearWorkspaces?.[String(fy)];
        const syncedSettings = applyCloudRefToSettings(
          conflict.nextSettings,
          fy,
          {
            folderId: prevRef?.folderId || conflict.workspace.yearFolderId,
            folderUrl: prevRef?.folderUrl || conflict.workspace.yearFolderUrl,
            spreadsheetId: conflict.workspace.spreadsheetId,
            spreadsheetUrl: conflict.workspace.spreadsheetUrl,
            receiptFolderId: conflict.workspace.receiptFolderId,
            receiptFolderUrl: conflict.workspace.receiptFolderUrl,
            lastSyncedAt: pushRes.syncedAt,
            lastCloudModifiedTime:
              pushRes.remoteModifiedTime || pushRes.syncedAt,
          }
        );
        setSettings(syncedSettings);
        settingsRef.current = syncedSettings;
        SyncManager.saveSettings(syncedSettings);
        saveFinanceSyncedBase(fy, {
          transactions: pushRes.updatedTransactions,
          mokjangs: mokjangsRef.current,
          duesLedger: duesLedgerRef.current,
          budgets: budgetsRef.current,
          settings: syncedSettings,
          receiptLayouts: receiptLayoutsRef.current,
        });
        explicitlyClearedCollectionsRef.current.clear();
        if (dataRevisionRef.current === revisionAtPushStart) {
          clearFinanceLocalDirty(fy);
        }
        lastSyncedRevisionRef.current = revisionAtPushStart;
        setLastSyncError(null);
        setSyncStatus('synced');
        pendingCloudConflictRef.current = null;
        setPendingCloudConflict(null);
        setIsCloudHydrated(true);
        isCloudHydratedRef.current = true;
        showSyncToast(`${fy}년 로컬 데이터로 백업했습니다.`);
      }
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : '동기화 처리 중 오류가 발생했습니다.';
      setLastSyncError(errMsg);
      setSyncStatus('error');
      showSyncToast(errMsg, 'warning', ERROR_TOAST_DURATION_MS);
    } finally {
      setIsResolvingConflict(false);
    }
  };

  const handleGooglePushAll = useCallback(
    async (silent = false) => {
      if (isPushingGoogleRef.current || pendingCloudConflictRef.current) return;
      if (silent && (!isCloudHydratedRef.current || isBootstrappingRef.current)) {
        return;
      }
      const activeSession = await ensureFreshGoogleSession();
      const fy = activeFiscalYearRef.current;
      const currentSettings = settingsRef.current;
      if (
        !activeSession ||
        !currentSettings.googleSpreadsheetId ||
        !currentSettings.googleReceiptFolderId
      ) {
        if (!silent) {
          throw new Error(
            'Google 로그인이 만료되었거나 시트가 연결되지 않았습니다. 다시 로그인해 주세요.'
          );
        }
        if (!activeSession) {
          setGoogleSession(null);
        }
        setSyncStatus('local');
        return;
      }

      isPushingGoogleRef.current = true;
      setSyncStatus('syncing');
      const revisionAtPushStart = dataRevisionRef.current;
      const sheetIdAtPush = currentSettings.googleSpreadsheetId;
      const sheetUrlAtPush = currentSettings.googleSpreadsheetUrl || '';
      const receiptIdAtPush = currentSettings.googleReceiptFolderId;
      const receiptUrlAtPush = currentSettings.googleReceiptFolderUrl || '';

      const localSnapshotAtStart: FinanceCloudSnapshot = {
        transactions: transactionsRef.current,
        mokjangs: mokjangsRef.current,
        duesLedger: duesLedgerRef.current,
        budgets: budgetsRef.current,
        settings: currentSettings,
        receiptLayouts: receiptLayoutsRef.current,
      };
      let snapshotToUpload: FinanceCloudSnapshot = localSnapshotAtStart;
      let mergedRemoteChanges = false;
      let conflictedEntities = 0;
      let pushSucceeded = false;
      const clearedAtPushStart = new Set(explicitlyClearedCollectionsRef.current);

      try {
        // 1) 상시 CAS 검사 (Fail-Closed): lastKnownModified 유무와 관계없이 매 저장 전 원격 시트 상태를 먼저 확인
        const lastKnownModified =
          currentSettings.fiscalYearWorkspaces?.[String(fy)]
            ?.lastCloudModifiedTime || currentSettings.lastCloudModifiedTime;
        const remoteMeta = await getSpreadsheetModifiedTime(
          activeSession.accessToken,
          sheetIdAtPush
        );
        if (remoteMeta.trashed) {
          throw new Error(
            '연결된 회계 시트가 휴지통에 있어 저장을 중단했습니다. 회계 설정에서 시트 연결을 확인해 주세요.'
          );
        }
        if (!remoteMeta.modifiedTime) {
          throw new Error(
            '원격 회계 시트 버전을 확인할 수 없어 덮어쓰기를 중단했습니다. 잠시 후 다시 시도해 주세요.'
          );
        }

        const localClaimItemCount = localSnapshotAtStart.budgets.claims.reduce(
          (sum, c) => sum + c.items.length,
          0
        );
        const hasAnyEmptyCoreCollection =
          localSnapshotAtStart.transactions.length === 0 ||
          localSnapshotAtStart.budgets.annual_budget.items.length === 0 ||
          localClaimItemCount === 0 ||
          (localSnapshotAtStart.duesLedger.entries?.length || 0) === 0;
        const remoteChangedSinceKnown =
          !lastKnownModified ||
          isRemoteTimestampNewer(remoteMeta.modifiedTime, lastKnownModified);

        if (remoteChangedSinceKnown || hasAnyEmptyCoreCollection) {
          const pulled = await pullAllFromGoogleSheets(
            activeSession.accessToken,
            sheetIdAtPush,
            currentSettings,
            fy
          );
          const { settings: healedRemoteSettings } =
            applyWorkspaceDefaultsToSettings(
              pulled.settings,
              workspaceDefaultsRef.current
            );
          const { budgets: normalizedRemoteBudgets } =
            syncBudgetsWithDepartment(
              pulled.budgets,
              healedRemoteSettings.departmentName,
              undefined,
              healedRemoteSettings.authorName
            );
          const pushEffectiveOrg = getEffectiveOrgChartForYear(fy);
          const resolvedRemoteMokjangs = mergePulledMokjangsWithOrgChart(
            pulled.mokjangs,
            pushEffectiveOrg,
            workspaceMembersRef.current,
            { allowEmptyOrgUnits: Boolean(pushEffectiveOrg && !pushEffectiveOrg.isLocked) }
          );
          const remoteSnapshot: FinanceCloudSnapshot = {
            transactions: pulled.transactions,
            mokjangs: resolvedRemoteMokjangs,
            duesLedger: pulled.duesLedger,
            budgets: normalizedRemoteBudgets,
            settings: healedRemoteSettings,
            receiptLayouts: pulled.receiptLayouts,
          };

          if (remoteChangedSinceKnown) {
            const mergeRes = mergeFinanceSnapshotsThreeWay(
              loadFinanceSyncedBase(fy),
              localSnapshotAtStart,
              remoteSnapshot,
              fy,
              { explicitlyClearedCollections: clearedAtPushStart }
            );
            if (pushEffectiveOrg) {
              mergeRes.merged.mokjangs = stampChangedMokjangs(
                remoteSnapshot.mokjangs,
                resolveUnifiedMokjangGroups({
                  orgChart: pushEffectiveOrg,
                  members: workspaceMembersRef.current,
                  localMokjangs: mergeRes.merged.mokjangs,
                  preferLocalBudgets: true,
                  allowEmptyOrgUnits: !pushEffectiveOrg.isLocked,
                })
              );
            }
            snapshotToUpload = mergeRes.merged;
            mergedRemoteChanges = mergeRes.mergedRemoteChanges;
            conflictedEntities = mergeRes.conflictedEntities;
          } else if (pushEffectiveOrg) {
            snapshotToUpload = {
              ...snapshotToUpload,
              mokjangs: stampChangedMokjangs(
                remoteSnapshot.mokjangs,
                resolveUnifiedMokjangGroups({
                  orgChart: pushEffectiveOrg,
                  members: workspaceMembersRef.current,
                  localMokjangs: snapshotToUpload.mokjangs,
                  preferLocalBudgets: true,
                  allowEmptyOrgUnits: !pushEffectiveOrg.isLocked,
                })
              ),
            };
          }

          // 1-B) 대량 소실 차단기(Mass-Wipe Circuit Breaker): 명시적 삭제 권한 없이 원격 데이터가 0건이 되려 하면 즉시 중단
          const blockedCollections = detectUnexpectedMassWipe(
            remoteSnapshot,
            snapshotToUpload,
            clearedAtPushStart
          );
          if (blockedCollections.length > 0) {
            throw new Error(
              `구글 시트 데이터 보호를 위해 저장을 중단했습니다 (${blockedCollections.join(', ')}). 상단 [동기화]로 최신 시트를 불러와 주세요.`
            );
          }
        }

        // 2) 원자적 덮어쓰기(batchUpdate 선행 + 꼬리 행만 후속 정리) 업로드
        const res = await pushAllToGoogleSheets(
          activeSession.accessToken,
          sheetIdAtPush,
          receiptIdAtPush,
          {
            fiscalYear: fy,
            transactions: enrichAllTransactionsWithEvidence(
              snapshotToUpload.transactions
            ),
            budgets: snapshotToUpload.budgets,
            mokjangs: snapshotToUpload.mokjangs,
            duesLedger: snapshotToUpload.duesLedger,
            settings: snapshotToUpload.settings,
            receiptLayouts: snapshotToUpload.receiptLayouts,
          }
        );

        const uploadedSnapshot: FinanceCloudSnapshot = {
          ...snapshotToUpload,
          transactions: res.updatedTransactions,
        };

        const latestSettings = settingsRef.current;
        const prevRef = latestSettings.fiscalYearWorkspaces?.[String(fy)];
        const updatedRef: FiscalYearCloudRef = {
          folderId: prevRef?.folderId,
          folderUrl: prevRef?.folderUrl,
          spreadsheetId: sheetIdAtPush,
          spreadsheetUrl: sheetUrlAtPush,
          receiptFolderId: receiptIdAtPush,
          receiptFolderUrl: receiptUrlAtPush,
          lastSyncedAt: res.syncedAt,
          lastCloudModifiedTime:
            res.remoteModifiedTime ||
            prevRef?.lastCloudModifiedTime ||
            res.syncedAt,
        };

        // 마지막 동기화 완료 기준선(Base) 영속화
        saveFinanceSyncedBase(fy, {
          ...uploadedSnapshot,
          settings: applyCloudRefToSettings(
            uploadedSnapshot.settings,
            fy,
            updatedRef
          ),
        });

        if (activeFiscalYearRef.current === fy) {
          const editedDuringPush =
            dataRevisionRef.current !== revisionAtPushStart;

          if (!editedDuringPush) {
            // Push 중 추가 편집 없음: 영수증 URL·원격 병합본을 안전하게 반영
            const finalTxs = mergedRemoteChanges
              ? uploadedSnapshot.transactions
              : patchUploadedReceiptsIntoTransactions(
                  transactionsRef.current,
                  res.updatedTransactions
                );
            setTransactions(finalTxs);
            transactionsRef.current = finalTxs;
            const savedTx = SyncManager.saveTransactions(finalTxs, fy);
            let savedLayouts = true;

            if (mergedRemoteChanges) {
              setMokjangs(uploadedSnapshot.mokjangs);
              mokjangsRef.current = uploadedSnapshot.mokjangs;
              SyncManager.saveMokjangs(uploadedSnapshot.mokjangs, fy);

              setDuesLedger(uploadedSnapshot.duesLedger);
              duesLedgerRef.current = uploadedSnapshot.duesLedger;
              SyncManager.saveDuesLedger(uploadedSnapshot.duesLedger, fy);

              setBudgets(uploadedSnapshot.budgets);
              budgetsRef.current = uploadedSnapshot.budgets;
              SyncManager.saveBudgets(uploadedSnapshot.budgets, fy);

              setReceiptLayouts(uploadedSnapshot.receiptLayouts);
              receiptLayoutsRef.current = uploadedSnapshot.receiptLayouts;
              savedLayouts = SyncManager.saveReceiptLayouts(
                uploadedSnapshot.receiptLayouts,
                fy
              );

              onSyncMokjangFinanceRef.current?.(
                fy,
                uploadedSnapshot.mokjangs,
                finalTxs,
                { syncOrgRoster: false }
              );
            }

            setStorageQuotaWarning(!savedTx || !savedLayouts);
            const syncedSettings = applyCloudRefToSettings(
              mergedRemoteChanges ? uploadedSnapshot.settings : latestSettings,
              fy,
              updatedRef
            );
            setSettings(syncedSettings);
            settingsRef.current = syncedSettings;
            SyncManager.saveSettings(syncedSettings);
            clearFinanceLocalDirty(fy);
            lastSyncedRevisionRef.current = revisionAtPushStart;
            setLastSyncError(null);
            setSyncStatus('synced');

            if (mergedRemoteChanges || conflictedEntities > 0) {
              showSyncToast(
                conflictedEntities > 0
                  ? '동시 수정된 회계 항목을 최신 기준으로 자동 합쳐 저장했습니다.'
                  : '다른 기기의 변경 사항과 자동 합쳐 저장했습니다.'
              );
            }
          } else {
            // Push 도중 사용자가 추가 입력/수정함: 절대 현재 편집을 덮어쓰지 않고
            // 영수증 URL만 ID 부분 패치(+ 원격 변경이 있었다면 현재 최신 로컬과 재병합)한 뒤 후속 푸시 예약
            let nextTxs = patchUploadedReceiptsIntoTransactions(
              transactionsRef.current,
              res.updatedTransactions
            );
            let nextMokjangs = mokjangsRef.current;
            let nextDues = duesLedgerRef.current;
            let nextBudgets = budgetsRef.current;
            let nextLayouts = receiptLayoutsRef.current;
            let nextMergedSettings = latestSettings;

            if (mergedRemoteChanges) {
              const latestLocalNow: FinanceCloudSnapshot = {
                transactions: nextTxs,
                mokjangs: nextMokjangs,
                duesLedger: nextDues,
                budgets: nextBudgets,
                settings: latestSettings,
                receiptLayouts: nextLayouts,
              };
              const reMerged = mergeFinanceSnapshotsThreeWay(
                localSnapshotAtStart,
                latestLocalNow,
                uploadedSnapshot,
                fy
              );
              const reMergeEffectiveOrg = getEffectiveOrgChartForYear(fy);
              nextTxs = reMerged.merged.transactions;
              nextMokjangs = reMergeEffectiveOrg
                ? stampChangedMokjangs(
                    uploadedSnapshot.mokjangs,
                    resolveUnifiedMokjangGroups({
                      orgChart: reMergeEffectiveOrg,
                      members: workspaceMembersRef.current,
                      localMokjangs: reMerged.merged.mokjangs,
                      preferLocalBudgets: true,
                      allowEmptyOrgUnits: !reMergeEffectiveOrg.isLocked,
                    })
                  )
                : reMerged.merged.mokjangs;
              nextDues = reMerged.merged.duesLedger;
              nextBudgets = reMerged.merged.budgets;
              nextLayouts = reMerged.merged.receiptLayouts;
              nextMergedSettings = reMerged.merged.settings;

              setMokjangs(nextMokjangs);
              mokjangsRef.current = nextMokjangs;
              SyncManager.saveMokjangs(nextMokjangs, fy);

              setDuesLedger(nextDues);
              duesLedgerRef.current = nextDues;
              SyncManager.saveDuesLedger(nextDues, fy);

              setBudgets(nextBudgets);
              budgetsRef.current = nextBudgets;
              SyncManager.saveBudgets(nextBudgets, fy);

              setReceiptLayouts(nextLayouts);
              receiptLayoutsRef.current = nextLayouts;
              SyncManager.saveReceiptLayouts(nextLayouts, fy);
            }

            if (nextTxs !== transactionsRef.current) {
              setTransactions(nextTxs);
              transactionsRef.current = nextTxs;
              const savedTx = SyncManager.saveTransactions(nextTxs, fy);
              setStorageQuotaWarning(!savedTx);
            }

            const syncedSettings = applyCloudRefToSettings(
              nextMergedSettings,
              fy,
              updatedRef
            );
            setSettings(syncedSettings);
            settingsRef.current = syncedSettings;
            SyncManager.saveSettings(syncedSettings);
            // Push 도중 추가 편집이 남아 있으므로 dirty를 유지하고 'synced'로 거짓 표시하지 않는다.
            markFinanceLocalDirty(fy);
            lastSyncedRevisionRef.current = revisionAtPushStart;
            setLastSyncError(null);
            setSyncStatus('syncing');
          }
        } else {
          // 회기 전환 중 완료된 푸시는 해당 회기의 워크스페이스 메타만 안전하게 기록
          const patchedSettings: AppSettings = {
            ...latestSettings,
            fiscalYearWorkspaces: {
              ...(latestSettings.fiscalYearWorkspaces || {}),
              [String(fy)]: updatedRef,
            },
          };
          setSettings(patchedSettings);
          settingsRef.current = patchedSettings;
          SyncManager.saveSettings(patchedSettings);
        }
        pushSucceeded = true;
        for (const col of clearedAtPushStart) {
          explicitlyClearedCollectionsRef.current.delete(col);
        }
      } catch (err) {
        const refreshed = await ensureFreshGoogleSession();
        if (!refreshed) setGoogleSession(null);
        const errMsg =
          err instanceof Error
            ? err.message
            : '구글 드라이브 백업 중 오류가 발생했습니다.';
        setLastSyncError(errMsg);
        setSyncStatus('error');
        if (silent) {
          showSyncToast(errMsg, 'warning', ERROR_TOAST_DURATION_MS);
          return;
        }
        throw err;
      } finally {
        isPushingGoogleRef.current = false;
        // Push 도중 추가 수정이 있었다면 누락 없이 즉시 후속 1회 푸시 예약
        if (
          pushSucceeded &&
          activeFiscalYearRef.current === fy &&
          dataRevisionRef.current !== lastSyncedRevisionRef.current &&
          !pendingCloudConflictRef.current &&
          settingsRef.current.googleAutoSync !== false
        ) {
          if (autoSyncTimerRef.current) {
            clearTimeout(autoSyncTimerRef.current);
          }
          autoSyncTimerRef.current = setTimeout(() => {
            void handleGooglePushAll(true);
          }, FOLLOWUP_PUSH_DELAY_MS);
        }
      }
    },
    [showSyncToast]
  );

  const flushPendingCloudSync = useCallback(() => {
    if (
      !isCloudHydratedRef.current ||
      isBootstrappingRef.current ||
      pendingCloudConflictRef.current ||
      settingsRef.current.googleAutoSync === false ||
      !settingsRef.current.googleSpreadsheetId ||
      !settingsRef.current.googleReceiptFolderId
    ) {
      return;
    }
    if (dataRevisionRef.current === lastSyncedRevisionRef.current) return;
    if (isPushingGoogleRef.current) {
      setSyncStatus('syncing');
      return;
    }
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
      autoSyncTimerRef.current = null;
    }
    void handleGooglePushAll(true);
  }, [handleGooglePushAll]);

  const handleGooglePullAll = async () => {
    const activeSession = await ensureFreshGoogleSession();
    const fy = activeFiscalYearRef.current;
    const currentSettings = settingsRef.current;
    if (!activeSession || !currentSettings.googleSpreadsheetId) {
      if (!activeSession) setGoogleSession(null);
      throw new Error(
        'Google 로그인이 만료되었거나 시트가 연결되지 않았습니다. 다시 로그인해 주세요.'
      );
    }

    const pulledSummary = await applyCloudPull(
      activeSession.accessToken,
      currentSettings.googleSpreadsheetId,
      currentSettings,
      fy
    );
    return (
      pulledSummary || {
        transactionCount: transactionsRef.current.length,
        mokjangCount: mokjangsRef.current.length,
        annualBudgetCount: budgetsRef.current.annual_budget.items.length,
        retreatBudgetCount: budgetsRef.current.claims.reduce(
          (sum, c) => sum + c.items.length,
          0
        ),
      }
    );
  };

  /**
   * 회계연도(회기) 전환: 현재 회기 미저장 변경분 선반영 → 대상 회기 로컬 로드 → 로그인 시 재정 전용 드라이브 연도 폴더 연결·불러오기
   */
  const handleSwitchFiscalYear = useCallback(
    async (targetYear: number, preferredMonth?: string) => {
      if (targetYear === activeFiscalYearRef.current || isSwitchingYear) return;
      setIsSwitchingYear(true);

      try {
        if (autoSyncTimerRef.current) {
          clearTimeout(autoSyncTimerRef.current);
          autoSyncTimerRef.current = null;
        }

        const activeSession = await ensureFreshGoogleSession();
        if (
          activeSession &&
          settingsRef.current.googleSpreadsheetId &&
          settingsRef.current.googleReceiptFolderId &&
          dataRevisionRef.current !== lastSyncedRevisionRef.current &&
          !pendingCloudConflictRef.current
        ) {
          await handleGooglePushAll(true);
        }

        const hadLocalTarget = SyncManager.hasLocalFiscalYearData(targetYear);
        explicitlyClearedCollectionsRef.current.clear();
        setIsCloudHydrated(false);
        isCloudHydratedRef.current = false;
        SyncManager.saveActiveFiscalYear(targetYear);
        activeFiscalYearRef.current = targetYear;
        setActiveFiscalYear(targetYear);
        mergeDiscoveredFiscalYears([targetYear]);

        const nextTxs = SyncManager.loadTransactions(targetYear);
        const nextBudgets = SyncManager.loadBudgets(targetYear);
        const targetMirror =
          mokjangFinanceByYearRef.current?.[String(targetYear)] || null;
        const switchEffectiveOrg = getEffectiveOrgChartForYear(targetYear);
        const localTargetMokjangs = SyncManager.loadMokjangs(targetYear);
        const nextMokjangs = resolveUnifiedMokjangGroups({
          orgChart: switchEffectiveOrg,
          members: workspaceMembersRef.current,
          mirror: targetMirror,
          localMokjangs: localTargetMokjangs,
          preferLocalBudgets: localTargetMokjangs.length > 0 || !targetMirror,
          allowEmptyOrgUnits: Boolean(
            switchEffectiveOrg && !switchEffectiveOrg.isLocked
          ),
        });
        const nextDues = SyncManager.loadDuesLedger(targetYear);
        const nextLayouts = SyncManager.loadReceiptLayouts(targetYear);

        setTransactions(nextTxs);
        transactionsRef.current = nextTxs;
        setBudgets(nextBudgets);
        budgetsRef.current = nextBudgets;
        setMokjangs(nextMokjangs);
        mokjangsRef.current = nextMokjangs;
        setDuesLedger(nextDues);
        duesLedgerRef.current = nextDues;
        setReceiptLayouts(nextLayouts);
        receiptLayoutsRef.current = nextLayouts;
        setAccountFilter('all');
        setYearMonth(
          preferredMonth && preferredMonth.startsWith(`${targetYear}-`)
            ? preferredMonth
            : pickDefaultMonthForFiscalYear(
                targetYear,
                nextTxs,
                settingsRef.current.isProductionMode
              )
        );

        // 전환 직후 불필요한 자동 푸시가 발생하지 않도록 리비전 기준선 동기화
        lastSyncedRevisionRef.current = dataRevisionRef.current;

        const existingRef =
          settingsRef.current.fiscalYearWorkspaces?.[String(targetYear)] ||
          null;
        const switchedSettings = applyCloudRefToSettings(
          settingsRef.current,
          targetYear,
          existingRef
        );
        setSettings(switchedSettings);
        settingsRef.current = switchedSettings;
        SyncManager.saveSettings(switchedSettings);

        if (activeSession) {
          setSyncStatus('syncing');
          const switchTargetContext: FinanceDriveTargetContext = {
            ...financeTargetContextRef.current,
            termName:
              activeTermName &&
              activeTermYear &&
              targetYear === activeTermYear
                ? activeTermName
                : `${targetYear} 회기`,
          };
          const workspace = await ensureGoogleWorkspace(
            activeSession.accessToken,
            switchedSettings.departmentName,
            targetYear,
            existingRef?.spreadsheetId,
            switchTargetContext
          );
          setVaultStatus('ready');
          setVaultMessage(null);
          lastBootstrappedKeyRef.current = `${activeSession.email}::${switchTargetContext.financeRootFolderId || 'none'}::${targetYear}::${vaultRetryNonce}`;

          const cloudRef: FiscalYearCloudRef = {
            folderId: workspace.yearFolderId,
            folderUrl: workspace.yearFolderUrl,
            spreadsheetId: workspace.spreadsheetId,
            spreadsheetUrl: workspace.spreadsheetUrl,
            receiptFolderId: workspace.receiptFolderId,
            receiptFolderUrl: workspace.receiptFolderUrl,
            lastSyncedAt: existingRef?.lastSyncedAt,
            lastCloudModifiedTime: existingRef?.lastCloudModifiedTime,
          };
          const connectedSettings = applyCloudRefToSettings(
            switchedSettings,
            targetYear,
            cloudRef
          );
          setSettings(connectedSettings);
          settingsRef.current = connectedSettings;
          SyncManager.saveSettings(connectedSettings);

          const isSameSheet = Boolean(
            existingRef?.spreadsheetId &&
              existingRef.spreadsheetId === workspace.spreadsheetId
          );
          const isCloudNewer = isRemoteTimestampNewer(
            workspace.remoteModifiedTime,
            isSameSheet ? existingRef?.lastCloudModifiedTime : undefined
          );

          const targetLocalSnapshot: FinanceCloudSnapshot = {
            transactions: nextTxs,
            mokjangs: nextMokjangs,
            duesLedger: nextDues,
            budgets: nextBudgets,
            settings: connectedSettings,
            receiptLayouts: nextLayouts,
          };
          const localTargetHasData = hasAnyFinanceData(targetLocalSnapshot);
          const targetHasUnsyncedEdits = hasPersistedLocalUnsyncedEdits(
            targetYear,
            targetLocalSnapshot
          );

          if (
            workspace.hasExistingData &&
            targetHasUnsyncedEdits &&
            localTargetHasData
          ) {
            // 대상 회기에 미업로드 로컬 변경분이 남아 있으면 덮어쓰지 않고 무손실 3-Way 병합 후 업로드
            const pulled = await pullAllFromGoogleSheets(
              activeSession.accessToken,
              workspace.spreadsheetId,
              connectedSettings,
              targetYear
            );
            const { settings: healedRemoteSettings } =
              applyWorkspaceDefaultsToSettings(
                pulled.settings,
                workspaceDefaultsRef.current
              );
            const { budgets: normalizedRemoteBudgets } =
              syncBudgetsWithDepartment(
                pulled.budgets,
                healedRemoteSettings.departmentName,
                undefined,
                healedRemoteSettings.authorName
              );
            const resolvedRemoteMokjangs = mergePulledMokjangsWithOrgChart(
              pulled.mokjangs,
              switchEffectiveOrg,
              workspaceMembersRef.current,
              {
                allowEmptyOrgUnits: Boolean(
                  switchEffectiveOrg && !switchEffectiveOrg.isLocked
                ),
              }
            );
            const remoteSnapshot: FinanceCloudSnapshot = {
              transactions: pulled.transactions,
              mokjangs: resolvedRemoteMokjangs,
              duesLedger: pulled.duesLedger,
              budgets: normalizedRemoteBudgets,
              settings: healedRemoteSettings,
              receiptLayouts: pulled.receiptLayouts,
            };
            const mergeRes = mergeFinanceSnapshotsThreeWay(
              loadFinanceSyncedBase(targetYear),
              targetLocalSnapshot,
              remoteSnapshot,
              targetYear
            );
            if (switchEffectiveOrg) {
              mergeRes.merged.mokjangs = stampChangedMokjangs(
                remoteSnapshot.mokjangs,
                resolveUnifiedMokjangGroups({
                  orgChart: switchEffectiveOrg,
                  members: workspaceMembersRef.current,
                  localMokjangs: mergeRes.merged.mokjangs,
                  preferLocalBudgets: true,
                  allowEmptyOrgUnits: !switchEffectiveOrg.isLocked,
                })
              );
            }
            const mergedSettings = applyCloudRefToSettings(
              mergeRes.merged.settings,
              targetYear,
              {
                ...cloudRef,
                lastCloudModifiedTime:
                  pulled.remoteModifiedTime ||
                  workspace.remoteModifiedTime ||
                  cloudRef.lastCloudModifiedTime,
              }
            );
            setTransactions(mergeRes.merged.transactions);
            transactionsRef.current = mergeRes.merged.transactions;
            SyncManager.saveTransactions(
              mergeRes.merged.transactions,
              targetYear
            );

            setMokjangs(mergeRes.merged.mokjangs);
            mokjangsRef.current = mergeRes.merged.mokjangs;
            SyncManager.saveMokjangs(mergeRes.merged.mokjangs, targetYear);

            setDuesLedger(mergeRes.merged.duesLedger);
            duesLedgerRef.current = mergeRes.merged.duesLedger;
            SyncManager.saveDuesLedger(mergeRes.merged.duesLedger, targetYear);

            setBudgets(mergeRes.merged.budgets);
            budgetsRef.current = mergeRes.merged.budgets;
            SyncManager.saveBudgets(mergeRes.merged.budgets, targetYear);

            setReceiptLayouts(mergeRes.merged.receiptLayouts);
            receiptLayoutsRef.current = mergeRes.merged.receiptLayouts;
            SyncManager.saveReceiptLayouts(
              mergeRes.merged.receiptLayouts,
              targetYear
            );

            setSettings(mergedSettings);
            settingsRef.current = mergedSettings;
            SyncManager.saveSettings(mergedSettings);

            setLastSyncError(null);
            setSyncStatus('syncing');
            setIsCloudHydrated(true);
            isCloudHydratedRef.current = true;
            bumpDataRevision({ markDirty: true, fiscalYear: targetYear });
          } else if (
            workspace.hasExistingData &&
            (!hadLocalTarget ||
              !localTargetHasData ||
              !isSameSheet ||
              isCloudNewer)
          ) {
            await applyCloudPull(
              activeSession.accessToken,
              workspace.spreadsheetId,
              connectedSettings,
              targetYear
            );
            const refreshedTxs = SyncManager.loadTransactions(targetYear);
            if (!preferredMonth) {
              setYearMonth(
                pickDefaultMonthForFiscalYear(
                  targetYear,
                  refreshedTxs,
                  connectedSettings.isProductionMode
                )
              );
            }
          } else if (
            (workspace.createdNewSpreadsheet || !workspace.hasExistingData) &&
            localTargetHasData
          ) {
            const pushRes = await pushAllToGoogleSheets(
              activeSession.accessToken,
              workspace.spreadsheetId,
              workspace.receiptFolderId,
              {
                fiscalYear: targetYear,
                transactions: enrichAllTransactionsWithEvidence(nextTxs),
                budgets: nextBudgets,
                mokjangs: nextMokjangs,
                duesLedger: nextDues,
                settings: connectedSettings,
                receiptLayouts: nextLayouts,
              }
            );
            const savedSettings = applyCloudRefToSettings(
              connectedSettings,
              targetYear,
              {
                ...cloudRef,
                lastSyncedAt: pushRes.syncedAt,
                lastCloudModifiedTime:
                  pushRes.remoteModifiedTime || pushRes.syncedAt,
              }
            );
            setSettings(savedSettings);
            settingsRef.current = savedSettings;
            SyncManager.saveSettings(savedSettings);
            saveFinanceSyncedBase(targetYear, {
              transactions: pushRes.updatedTransactions,
              mokjangs: nextMokjangs,
              duesLedger: nextDues,
              budgets: nextBudgets,
              settings: savedSettings,
              receiptLayouts: nextLayouts,
            });
            clearFinanceLocalDirty(targetYear);
            setLastSyncError(null);
            setSyncStatus('synced');
          } else {
            clearFinanceLocalDirty(targetYear);
            setLastSyncError(null);
            setSyncStatus('synced');
          }
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
        } else {
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          setSyncStatus(
            switchedSettings.gasWebAppUrl.trim() ? 'synced' : 'local'
          );
        }
      } catch (err) {
        if (!applyFinanceVaultError(err)) {
          const errMsg =
            err instanceof Error
              ? err.message
              : '회계연도 전환 중 오류가 발생했습니다.';
          setLastSyncError(errMsg);
          setSyncStatus('error');
          showSyncToast(errMsg, 'warning', ERROR_TOAST_DURATION_MS);
        }
      } finally {
        setIsSwitchingYear(false);
      }
    },
    [
      activeTermName,
      activeTermYear,
      applyCloudPull,
      applyFinanceVaultError,
      bumpDataRevision,
      handleGooglePushAll,
      isSwitchingYear,
      mergeDiscoveredFiscalYears,
      showSyncToast,
      vaultRetryNonce,
    ]
  );

  // 협업 허브 상단 회기 선택기가 변경되면 회계 쉘의 회계연도도 자동 동기화
  useEffect(() => {
    if (
      !activeTermYear ||
      activeTermYear < MIN_FISCAL_YEAR ||
      activeTermYear > MAX_FISCAL_YEAR
    ) {
      return;
    }
    if (prevActiveTermYearPropRef.current === activeTermYear) return;
    prevActiveTermYearPropRef.current = activeTermYear;
    if (activeTermYear !== activeFiscalYearRef.current) {
      void handleSwitchFiscalYear(activeTermYear);
    }
  }, [activeTermYear, handleSwitchFiscalYear]);

  /**
   * 새 회계연도(1월~12월) 생성 및 직전 회기 계정별 기말잔액 전기이월 + 재정 전용 드라이브 연도 폴더 자동 생성
   */
  const handleCreateFiscalYear = async (params: {
    targetYear: number;
    carryoverByAccount: { general: number; retreat: number; mission: number };
    copyMokjangs: boolean;
    copyAnnualBudget: boolean;
  }) => {
    if (isSwitchingYear) return;
    setIsSwitchingYear(true);

    try {
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }

      const activeSession = await ensureFreshGoogleSession();
      if (
        activeSession &&
        settingsRef.current.googleSpreadsheetId &&
        settingsRef.current.googleReceiptFolderId &&
        dataRevisionRef.current !== lastSyncedRevisionRef.current &&
        !pendingCloudConflictRef.current
      ) {
        await handleGooglePushAll(true);
      }

      const created = SyncManager.createFiscalYearWorkspace({
        targetYear: params.targetYear,
        carryoverByAccount: params.carryoverByAccount,
        copyMokjangsFrom: params.copyMokjangs ? mokjangs : undefined,
        copyAnnualBudgetFrom: params.copyAnnualBudget
          ? budgets.annual_budget
          : undefined,
        settings: settingsRef.current,
      });

      const createEffectiveOrg = getEffectiveOrgChartForYear(params.targetYear);
      const createdMokjangs = resolveUnifiedMokjangGroups({
        orgChart: createEffectiveOrg,
        members: workspaceMembersRef.current,
        mirror: null,
        localMokjangs: created.mokjangs,
        preferLocalBudgets: true,
        allowEmptyOrgUnits: Boolean(
          createEffectiveOrg && !createEffectiveOrg.isLocked
        ),
      });
      if (JSON.stringify(createdMokjangs) !== JSON.stringify(created.mokjangs)) {
        SyncManager.saveMokjangs(createdMokjangs, params.targetYear);
      }

      activeFiscalYearRef.current = params.targetYear;
      setActiveFiscalYear(params.targetYear);
      mergeDiscoveredFiscalYears([params.targetYear]);

      setTransactions(created.transactions);
      transactionsRef.current = created.transactions;
      setBudgets(created.budgets);
      budgetsRef.current = created.budgets;
      setMokjangs(createdMokjangs);
      mokjangsRef.current = createdMokjangs;
      setReceiptLayouts(created.receiptLayouts);
      receiptLayoutsRef.current = created.receiptLayouts;
      setAccountFilter('all');
      setYearMonth(`${params.targetYear}-01`);
      lastSyncedRevisionRef.current = dataRevisionRef.current;
      onSyncMokjangFinanceRef.current?.(
        params.targetYear,
        createdMokjangs,
        created.transactions,
        { syncOrgRoster: false }
      );

      const baseSettings: AppSettings = applyCloudRefToSettings(
        {
          ...settingsRef.current,
          isProductionMode: true,
        },
        params.targetYear,
        null
      );
      setSettings(baseSettings);
      settingsRef.current = baseSettings;
      SyncManager.saveSettings(baseSettings);

      if (activeSession) {
        setSyncStatus('syncing');
        const createTargetContext: FinanceDriveTargetContext = {
          ...financeTargetContextRef.current,
          termName: `${params.targetYear} 회기`,
        };
        const workspace = await ensureGoogleWorkspace(
          activeSession.accessToken,
          baseSettings.departmentName,
          params.targetYear,
          undefined,
          createTargetContext
        );
        setVaultStatus('ready');
        setVaultMessage(null);
        lastBootstrappedKeyRef.current = `${activeSession.email}::${createTargetContext.financeRootFolderId || 'none'}::${params.targetYear}::${vaultRetryNonce}`;

        const cloudRef: FiscalYearCloudRef = {
          folderId: workspace.yearFolderId,
          folderUrl: workspace.yearFolderUrl,
          spreadsheetId: workspace.spreadsheetId,
          spreadsheetUrl: workspace.spreadsheetUrl,
          receiptFolderId: workspace.receiptFolderId,
          receiptFolderUrl: workspace.receiptFolderUrl,
        };
        const linkedSettings = applyCloudRefToSettings(
          baseSettings,
          params.targetYear,
          cloudRef
        );
        // 기존 드라이브에 이미 데이터가 있는 회기 시트를 절대 빈 데이터로 덮어쓰지 않고 안전하게 불러오기
        if (workspace.hasExistingData && !workspace.createdNewSpreadsheet) {
          setSettings(linkedSettings);
          settingsRef.current = linkedSettings;
          SyncManager.saveSettings(linkedSettings);
          await applyCloudPull(
            activeSession.accessToken,
            workspace.spreadsheetId,
            linkedSettings,
            params.targetYear
          );
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          setIsNewFiscalYearOpen(false);
          showSyncToast(
            `${params.targetYear}년 기존 드라이브 회계 시트를 연결했습니다.`
          );
          return;
        }
        const pushRes = await pushAllToGoogleSheets(
          activeSession.accessToken,
          workspace.spreadsheetId,
          workspace.receiptFolderId,
          {
            fiscalYear: params.targetYear,
            transactions: enrichAllTransactionsWithEvidence(
              created.transactions
            ),
            budgets: created.budgets,
            mokjangs: createdMokjangs,
            duesLedger: SyncManager.loadDuesLedger(params.targetYear),
            settings: linkedSettings,
            receiptLayouts: created.receiptLayouts,
          }
        );
        const syncedSettings = applyCloudRefToSettings(
          linkedSettings,
          params.targetYear,
          {
            ...cloudRef,
            lastSyncedAt: pushRes.syncedAt,
            lastCloudModifiedTime:
              pushRes.remoteModifiedTime || pushRes.syncedAt,
          }
        );
        setSettings(syncedSettings);
        settingsRef.current = syncedSettings;
        SyncManager.saveSettings(syncedSettings);
        saveFinanceSyncedBase(params.targetYear, {
          transactions: pushRes.updatedTransactions,
          mokjangs: createdMokjangs,
          duesLedger: SyncManager.loadDuesLedger(params.targetYear),
          budgets: created.budgets,
          settings: syncedSettings,
          receiptLayouts: created.receiptLayouts,
        });
        clearFinanceLocalDirty(params.targetYear);
        setLastSyncError(null);
        setSyncStatus('synced');
        setIsCloudHydrated(true);
        isCloudHydratedRef.current = true;
      } else {
        setIsCloudHydrated(true);
        isCloudHydratedRef.current = true;
      }

      setIsNewFiscalYearOpen(false);
      showSyncToast(`${params.targetYear}년 회기를 시작했습니다.`);
    } catch (err) {
      if (!applyFinanceVaultError(err)) {
        const errMsg =
          err instanceof Error
            ? err.message
            : '새 회계연도 생성 중 오류가 발생했습니다.';
        setLastSyncError(errMsg);
        setSyncStatus('error');
        showSyncToast(errMsg, 'warning', ERROR_TOAST_DURATION_MS);
      }
    } finally {
      setIsSwitchingYear(false);
    }
  };

  const handleProvisionFinanceVaultClick = async () => {
    if (!onProvisionFinanceVault || isProvisioningVault) return;
    setIsProvisioningVault(true);
    try {
      const result = await onProvisionFinanceVault();
      if (result?.folderId) {
        lastBootstrappedKeyRef.current = '';
        setVaultRetryNonce((n) => n + 1);
        showSyncToast('재정 드라이브가 연결되었습니다.');
      }
    } catch (err) {
      showSyncToast(
        err instanceof Error
          ? err.message
          : '재정 전용 Drive 폴더 생성 중 오류가 발생했습니다.',
        'warning',
        ERROR_TOAST_DURATION_MS
      );
    } finally {
      setIsProvisioningVault(false);
    }
  };

  const handleRetryVaultCheck = useCallback(() => {
    lastBootstrappedKeyRef.current = '';
    setVaultRetryNonce((n) => n + 1);
  }, []);

  const stepMonth = (delta: -1 | 1) => {
    const [y, m] = yearMonth.split('-').map(Number);
    const nextMonth = m + delta;
    if (nextMonth >= 1 && nextMonth <= 12) {
      setYearMonth(`${y}-${String(nextMonth).padStart(2, '0')}`);
      return;
    }
    const targetYear = nextMonth < 1 ? y - 1 : y + 1;
    const targetYm = `${targetYear}-${nextMonth < 1 ? '12' : '01'}`;
    if (availableFiscalYears.includes(targetYear)) {
      void handleSwitchFiscalYear(targetYear, targetYm);
    } else {
      showSyncToast(
        nextMonth > 12
          ? `${y}년 마지막 달입니다. 상단 연월에서 새 회기를 시작하세요.`
          : `${y}년 첫 달입니다. 상단 연월에서 회기를 변경하세요.`,
        'info'
      );
    }
  };

  const handleGoogleSignOut = (disconnectSheet = false) => {
    clearGoogleSession();
    setGoogleSession(null);
    lastBootstrappedKeyRef.current = '';
    explicitlyClearedCollectionsRef.current.clear();
    setIsCloudHydrated(true);
    isCloudHydratedRef.current = true;
    pendingCloudConflictRef.current = null;
    setPendingCloudConflict(null);
    setLastSyncError(null);
    if (disconnectSheet) {
      const cleared: AppSettings = {
        ...settings,
        googleAccountEmail: '',
        googleAccountName: '',
        googleSpreadsheetId: '',
        googleSpreadsheetUrl: '',
        googleReceiptFolderId: '',
        googleReceiptFolderUrl: '',
        fiscalYearWorkspaces: {},
        lastCloudModifiedTime: undefined,
      };
      setSettings(cleared);
      settingsRef.current = cleared;
      SyncManager.saveSettings(cleared);
    }
    setSyncStatus(settings.gasWebAppUrl.trim() ? 'synced' : 'local');
  };

  // Google 로그인 토큰 확보 시 마운트된 모든 영수증 이미지가 인증 Drive API로 즉시 재해석되도록 알림
  useEffect(() => {
    if (googleSession?.accessToken) {
      notifyReceiptAuthChanged();
    }
  }, [googleSession?.accessToken]);

  // 초기 클라우드 하이드레이션 완료 후에만 구 샘플 부서명·작성자 예산 문서 자동 보정 (새로고침 선제 푸시 레이스 방지)
  useEffect(() => {
    if (!isCloudHydrated || isBootstrappingRef.current) return;
    const { budgets: healedBudgets, changed } = syncBudgetsWithDepartment(
      budgetsRef.current,
      settingsRef.current.departmentName,
      undefined,
      settingsRef.current.authorName
    );
    if (changed) {
      setBudgets(healedBudgets);
      budgetsRef.current = healedBudgets;
      SyncManager.saveBudgets(healedBudgets, activeFiscalYearRef.current);
      if (loadGoogleSession()) {
        bumpDataRevision();
      } else {
        pendingDeptHealSyncRef.current = true;
      }
    }
  }, [isCloudHydrated, bumpDataRevision]);

  // 1-A) 최초 마운트: URL ?gclient=... 자동 등록
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const gclientParam = params.get('gclient')?.trim() || '';
    if (!gclientParam || !gclientParam.endsWith(GOOGLE_CLIENT_ID_SUFFIX)) {
      return;
    }
    const current = SyncManager.loadSettings();
    const updated: AppSettings = {
      ...current,
      googleClientId: normalizeGoogleClientIdOverride(gclientParam),
    };
    setSettings(updated);
    settingsRef.current = updated;
    SyncManager.saveSettings(updated);

    params.delete('gclient');
    const nextQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${
      nextQuery ? `?${nextQuery}` : ''
    }${window.location.hash}`;
    window.history.replaceState(window.history.state, document.title, cleanUrl);

    showSyncToast(
      '연결 설정이 적용되었습니다. 상단에서 Google 로그인해 주세요.',
      'info',
      URL_PARAM_TOAST_DURATION_MS
    );
  }, [showSyncToast]);

  // 1-B) 자동 워크스페이스 바인딩: 협업 허브에서 이미 로그인한 세션 또는 BFF 자동 갱신 세션으로
  //      재정 전용 Drive 볼트({YYYY 회기}/04_회계_결산)를 추가 팝업 없이 즉시 연결·동기화
  useEffect(() => {
    let cancelled = false;

    const bootstrapFinanceWorkspace = async () => {
      if (isBootstrappingRef.current || pendingCloudConflictRef.current) return;

      const targetVaultId = financeTargetContext.financeRootFolderId || 'none';
      const bootstrapKey = `${googleSession?.email || 'anon'}::${targetVaultId}::${activeFiscalYear}::${vaultRetryNonce}`;
      if (lastBootstrappedKeyRef.current === bootstrapKey) {
        return;
      }

      isBootstrappingRef.current = true;
      setIsCloudHydrated(false);
      isCloudHydratedRef.current = false;
      try {
        const activeSession = await ensureFreshGoogleSession();
        if (cancelled) return;

        if (!activeSession) {
          warmGoogleAuthClient();
          setIsCloudHydrated(true);
          isCloudHydratedRef.current = true;
          return;
        }

        const resolvedKey = `${activeSession.email}::${targetVaultId}::${activeFiscalYear}::${vaultRetryNonce}`;
        lastBootstrappedKeyRef.current = resolvedKey;

        await bindWorkspaceWithSession(activeSession);
      } catch (err) {
        if (cancelled) return;
        // FinanceVaultAccessError는 bindWorkspaceWithSession 내부에서 배너 상태로 이미 반영됨
        if (!(err instanceof FinanceVaultAccessError)) {
          const errMsg =
            err instanceof Error
              ? err.message
              : '청년부 재정 드라이브 자동 연결에 실패했습니다.';
          setLastSyncError(errMsg);
          setSyncStatus('error');
        }
      } finally {
        isBootstrappingRef.current = false;
      }
    };

    void bootstrapFinanceWorkspace();

    return () => {
      cancelled = true;
    };
  }, [
    googleSession?.email,
    financeTargetContext.financeRootFolderId,
    financeTargetContext.collabRootFolderId,
    activeFiscalYear,
    vaultRetryNonce,
    bindWorkspaceWithSession,
  ]);

  // 2) 스마트 3초 적응형 원격 폴링(활성 3초 / 유휴 15초 / 백그라운드 0회) + 탭 이탈 즉시 플러시
  useEffect(() => {
    if (vaultStatus !== 'ready' || !isCloudHydrated) return;

    const stopPoller = startAdaptiveSyncPoller({
      onPoll: async () => {
        const currentSettings = settingsRef.current;
        if (
          !isCloudHydratedRef.current ||
          isBootstrappingRef.current ||
          !currentSettings.googleSpreadsheetId ||
          isPushingGoogleRef.current ||
          isPullingGoogleRef.current ||
          pendingCloudConflictRef.current ||
          dataRevisionRef.current !== lastSyncedRevisionRef.current ||
          isUserActivelyEditing()
        ) {
          return 'skipped';
        }

        const activeSession = await ensureFreshGoogleSession();
        if (!activeSession) {
          return 'skipped';
        }

        try {
          const meta = await getSpreadsheetModifiedTime(
            activeSession.accessToken,
            currentSettings.googleSpreadsheetId
          );
          const knownModified =
            settingsRef.current.fiscalYearWorkspaces?.[
              String(activeFiscalYearRef.current)
            ]?.lastCloudModifiedTime ||
            settingsRef.current.lastCloudModifiedTime;

          if (
            !meta.trashed &&
            isRemoteTimestampNewer(meta.modifiedTime, knownModified) &&
            dataRevisionRef.current === lastSyncedRevisionRef.current &&
            !pendingCloudConflictRef.current &&
            !isUserActivelyEditing()
          ) {
            await applyCloudPull(
              activeSession.accessToken,
              currentSettings.googleSpreadsheetId,
              settingsRef.current
            );
            showSyncToast('다른 기기의 최신 회계 변경 사항을 반영했습니다.');
          }
          return 'ok';
        } catch {
          const refreshed = await ensureFreshGoogleSession();
          if (!refreshed) {
            setGoogleSession(null);
            setSyncStatus('local');
          }
          return 'error';
        }
      },
    });

    // 탭 전환·앱 닫힘 시 디바운스 대기 중인 로컬 변경을 지체 없이 즉시 업로드
    const flushPendingOnLeave = () => {
      if (
        !isCloudHydratedRef.current ||
        isBootstrappingRef.current ||
        isPushingGoogleRef.current ||
        pendingCloudConflictRef.current ||
        dataRevisionRef.current === lastSyncedRevisionRef.current ||
        settingsRef.current.googleAutoSync === false ||
        !settingsRef.current.googleSpreadsheetId ||
        !settingsRef.current.googleReceiptFolderId
      ) {
        return;
      }
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
        autoSyncTimerRef.current = null;
      }
      void handleGooglePushAll(true);
    };

    const handleVisibilityLeave = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingOnLeave();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityLeave);
    window.addEventListener('pagehide', flushPendingOnLeave);
    return () => {
      stopPoller();
      document.removeEventListener('visibilitychange', handleVisibilityLeave);
      window.removeEventListener('pagehide', flushPendingOnLeave);
    };
  }, [applyCloudPull, handleGooglePushAll, isCloudHydrated, showSyncToast, vaultStatus]);

  // 3) 구글 로그인 & 재정 볼트 준비 & 초기 하이드레이션 완료 시에만 구글 시트 자동 백업
  useEffect(() => {
    if (dataRevision === 0) return;
    if (dataRevision === lastSyncedRevisionRef.current) return;
    if (
      !isCloudHydrated ||
      isBootstrappingRef.current ||
      vaultStatus !== 'ready' ||
      !googleSession ||
      !settings.googleSpreadsheetId ||
      !settings.googleReceiptFolderId ||
      settings.googleAutoSync === false ||
      pendingCloudConflict
    ) {
      return;
    }

    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = setTimeout(() => {
      void handleGooglePushAll(true);
    }, AUTO_SYNC_DEBOUNCE_MS);

    return () => {
      if (autoSyncTimerRef.current) {
        clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, [
    dataRevision,
    isCloudHydrated,
    vaultStatus,
    googleSession,
    settings.googleSpreadsheetId,
    settings.googleReceiptFolderId,
    settings.googleAutoSync,
    pendingCloudConflict,
    handleGooglePushAll,
  ]);

  // 4) 미저장 변경 대기 중 또는 업로드 중 브라우저 이탈 방지
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const hasActiveCloud = Boolean(
        loadGoogleSession() &&
          settingsRef.current.googleSpreadsheetId &&
          settingsRef.current.googleAutoSync !== false
      );
      if (!hasActiveCloud) return;
      const hasPendingSync =
        isPushingGoogleRef.current ||
        dataRevisionRef.current !== lastSyncedRevisionRef.current;
      if (!hasPendingSync) return;

      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  const handlePullFromGas = async (url: string) => {
    setSyncStatus('syncing');
    const result = await SyncManager.fetchAllFromGas(url);
    if (!result.ok) {
      setSyncStatus('local');
      throw new Error(result.error || '시트 응답 오류');
    }
    const fy = activeFiscalYearRef.current;
    let syncedTxs = transactionsRef.current;
    let syncedMokjangs = mokjangsRef.current;
    if (Array.isArray(result.transactions)) {
      syncedTxs = result.transactions;
      setTransactions(result.transactions);
      transactionsRef.current = result.transactions;
      const savedTx = SyncManager.saveTransactions(
        result.transactions,
        fy
      );
      if (!savedTx) setStorageQuotaWarning(true);
    }
    if (result.budgets) {
      const mergedBudgets = normalizeBudgetsMap(
        {
          annual_budget: result.budgets.annual_budget || budgets.annual_budget,
          retreat_claim: result.budgets.retreat_claim || budgets.retreat_claim,
          claims: result.budgets.claims || budgets.claims,
        },
        fy
      );
      setBudgets(mergedBudgets);
      budgetsRef.current = mergedBudgets;
      SyncManager.saveBudgets(mergedBudgets, fy);
    }
    if (Array.isArray(result.mokjangs) && result.mokjangs.length > 0) {
      const gasEffectiveOrg = getEffectiveOrgChartForYear(fy);
      syncedMokjangs = mergePulledMokjangsWithOrgChart(
        result.mokjangs,
        gasEffectiveOrg,
        workspaceMembersRef.current,
        { allowEmptyOrgUnits: Boolean(gasEffectiveOrg && !gasEffectiveOrg.isLocked) }
      );
      setMokjangs(syncedMokjangs);
      mokjangsRef.current = syncedMokjangs;
      SyncManager.saveMokjangs(syncedMokjangs, fy);
    }
    if (result.receiptLayouts) {
      setReceiptLayouts(result.receiptLayouts);
      receiptLayoutsRef.current = result.receiptLayouts;
      const savedLayouts = SyncManager.saveReceiptLayouts(
        result.receiptLayouts,
        fy
      );
      if (!savedLayouts) setStorageQuotaWarning(true);
    }
    const gasEffectiveOrg = getEffectiveOrgChartForYear(fy);
    onSyncMokjangFinanceRef.current?.(fy, syncedMokjangs, syncedTxs, {
      syncOrgRoster: Boolean(
        canEditOrgRosterRef.current &&
          !gasEffectiveOrg &&
          (orgChartFiscalYearRef.current == null ||
            orgChartFiscalYearRef.current === fy) &&
          syncedMokjangs.length > 0
      ),
    });
    setSyncStatus('synced');
  };

  const handlePushAllToGas = async (url: string) => {
    setSyncStatus('syncing');
    const result = await SyncManager.pushAllToGas(url, {
      transactions: enrichAllTransactionsWithEvidence(transactions),
      budgets,
      mokjangs,
      settings,
      receiptLayouts,
    });
    if (!result.ok) {
      setSyncStatus('local');
      throw new Error(result.error || '시트 업로드 실패');
    }
    setSyncStatus('synced');
  };

  const handleImportJson = (
    file: File
  ): Promise<{ ok: boolean; message: string }> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = SyncManager.parseAndValidateBackupJson(
          String(e.target?.result || '')
        );
        if (!result.ok) {
          resolve({ ok: false, message: result.error });
          return;
        }

        const fy = activeFiscalYearRef.current;
        setTransactions(result.transactions);
        const savedTx = SyncManager.saveTransactions(result.transactions, fy);

        const nextBudgets = normalizeBudgetsMap(
          {
            annual_budget:
              result.budgets.annual_budget || budgets.annual_budget,
            retreat_claim:
              result.budgets.retreat_claim || budgets.retreat_claim,
            claims: result.budgets.claims || undefined,
          },
          fy
        );
        setBudgets(nextBudgets);
        budgetsRef.current = nextBudgets;
        SyncManager.saveBudgets(nextBudgets, fy);

        const importEffectiveOrg = getEffectiveOrgChartForYear(fy);
        const nextMokjangs =
          result.mokjangs !== null
            ? mergePulledMokjangsWithOrgChart(
                result.mokjangs,
                importEffectiveOrg,
                workspaceMembersRef.current,
                {
                  allowEmptyOrgUnits: Boolean(
                    importEffectiveOrg && !importEffectiveOrg.isLocked
                  ),
                }
              )
            : mokjangsRef.current;
        if (result.mokjangs !== null) {
          setMokjangs(nextMokjangs);
          mokjangsRef.current = nextMokjangs;
          SyncManager.saveMokjangs(nextMokjangs, fy);
        }
        transactionsRef.current = result.transactions;
        onSyncMokjangFinanceRef.current?.(
          fy,
          nextMokjangs,
          result.transactions,
          {
            syncOrgRoster: Boolean(
              canEditOrgRosterRef.current &&
                !importEffectiveOrg &&
                (orgChartFiscalYearRef.current == null ||
                  orgChartFiscalYearRef.current === fy) &&
                nextMokjangs.length > 0
            ),
          }
        );

        const nextReceiptLayouts = result.receiptLayouts ?? {};
        setReceiptLayouts(nextReceiptLayouts);
        receiptLayoutsRef.current = nextReceiptLayouts;
        const savedLayouts = SyncManager.saveReceiptLayouts(
          nextReceiptLayouts,
          fy
        );
        setStorageQuotaWarning(!savedTx || !savedLayouts);

        if (result.settings) {
          const merged: AppSettings = {
            ...settings,
            ...result.settings,
            // 백업 파일에 API 키·접근 코드가 비어 있으면 현재 기기 값을 보존
            aiAccessCode:
              result.settings.aiAccessCode?.trim() ||
              settings.aiAccessCode ||
              '',
            geminiApiKey:
              result.settings.geminiApiKey?.trim() ||
              settings.geminiApiKey ||
              '',
          };
          setSettings(merged);
          settingsRef.current = merged;
          SyncManager.saveSettings(merged);
          setSyncStatus(merged.gasWebAppUrl.trim() ? 'synced' : 'local');
        }

        resolve({
          ok: true,
          message: `전체 복원 완료 (${fy}년) · 장부 ${result.transactions.length}건, 목장 ${nextMokjangs.length}개, 연간예산 ${nextBudgets.annual_budget.items.length}건, 청구서 ${nextBudgets.claims.length}건`,
        });
      };
      reader.onerror = () => {
        resolve({ ok: false, message: '파일을 읽는 중 오류가 발생했습니다.' });
      };
      reader.readAsText(file);
    });
  };

  const handleResetAllData = (
    initialCarryover: number,
    keepConnections: boolean
  ) => {
    const fy = activeFiscalYearRef.current;
    const clean = SyncManager.resetAllDataClean(
      yearMonth,
      initialCarryover,
      keepConnections,
      fy
    );
    const resetEffectiveOrg = getEffectiveOrgChartForYear(fy);
    const resetMokjangs = resolveUnifiedMokjangGroups({
      orgChart: resetEffectiveOrg,
      members: workspaceMembersRef.current,
      mirror: null,
      localMokjangs: [],
      allowEmptyOrgUnits: Boolean(
        resetEffectiveOrg && !resetEffectiveOrg.isLocked
      ),
    });
    SyncManager.saveMokjangs(resetMokjangs, fy);
    setTransactions(clean.transactions);
    transactionsRef.current = clean.transactions;
    setBudgets(clean.budgets);
    budgetsRef.current = clean.budgets;
    setMokjangs(resetMokjangs);
    mokjangsRef.current = resetMokjangs;
    onSyncMokjangFinanceRef.current?.(fy, resetMokjangs, clean.transactions, {
      syncOrgRoster: false,
    });
    const cleanDues = SyncManager.loadDuesLedger(fy);
    setDuesLedger(cleanDues);
    duesLedgerRef.current = cleanDues;
    const { settings: syncedCleanSettings } = applyWorkspaceDefaultsToSettings(
      clean.settings,
      workspaceDefaults
    );
    if (syncedCleanSettings !== clean.settings) {
      SyncManager.saveSettings(syncedCleanSettings);
    }
    setSettings(syncedCleanSettings);
    settingsRef.current = syncedCleanSettings;
    setReceiptLayouts(clean.receiptLayouts);
    receiptLayoutsRef.current = clean.receiptLayouts;
    setStorageQuotaWarning(false);
    if (!keepConnections) {
      clearGoogleSession();
      setGoogleSession(null);
      explicitlyClearedCollectionsRef.current.clear();
      setIsCloudHydrated(true);
      isCloudHydratedRef.current = true;
      setSyncStatus('local');
    } else {
      explicitlyClearedCollectionsRef.current.add('transactions');
      explicitlyClearedCollectionsRef.current.add('annual_budget');
      explicitlyClearedCollectionsRef.current.add('claims');
      explicitlyClearedCollectionsRef.current.add('dues');
      bumpDataRevision();
    }
    setAccountFilter('all');
  };

  const handleResetSampleData = () => {
    const fy = activeFiscalYearRef.current;
    const reset = SyncManager.resetToSampleData(fy);
    const sampleEffectiveOrg = getEffectiveOrgChartForYear(fy);
    const resetMokjangs = resolveUnifiedMokjangGroups({
      orgChart: sampleEffectiveOrg,
      members: workspaceMembersRef.current,
      mirror: null,
      localMokjangs: reset.mokjangs,
      preferLocalBudgets: true,
      allowEmptyOrgUnits: Boolean(
        sampleEffectiveOrg && !sampleEffectiveOrg.isLocked
      ),
    });
    if (JSON.stringify(resetMokjangs) !== JSON.stringify(reset.mokjangs)) {
      SyncManager.saveMokjangs(resetMokjangs, fy);
    }
    setTransactions(reset.transactions);
    transactionsRef.current = reset.transactions;
    setBudgets(reset.budgets);
    budgetsRef.current = reset.budgets;
    setMokjangs(resetMokjangs);
    mokjangsRef.current = resetMokjangs;
    onSyncMokjangFinanceRef.current?.(fy, resetMokjangs, reset.transactions, {
      syncOrgRoster: false,
    });
    const resetDues = SyncManager.loadDuesLedger(fy);
    setDuesLedger(resetDues);
    duesLedgerRef.current = resetDues;
    setSettings(reset.settings);
    settingsRef.current = reset.settings;
    setReceiptLayouts(reset.receiptLayouts);
    receiptLayoutsRef.current = reset.receiptLayouts;
    setStorageQuotaWarning(false);
    setYearMonth(`${fy}-11`);
    setAccountFilter('all');
    bumpDataRevision();
  };

  const openSettingsAt = (tab: SettingsTabType) => {
    setSettingsInitialTab(tab);
    setIsSettingsOpen(true);
  };

  const effectiveClientId = getEffectiveGoogleClientId(settings);

  const handleHeaderQuickSignIn = async () => {
    if (!effectiveClientId) {
      openSettingsAt('connection');
      return;
    }
    try {
      const res = await handleGoogleSignIn(effectiveClientId);
      if (res.autoBackedUp) {
        showSyncToast('백업 완료');
      } else if (!res.autoHydrated && !res.conflictPending) {
        showSyncToast('드라이브 연결 완료');
      }
    } catch (err) {
      if (!(err instanceof FinanceVaultAccessError)) {
        setSyncStatus('local');
      }
      showSyncToast(
        err instanceof Error ? err.message : '구글 로그인에 실패했습니다.',
        'warning',
        ERROR_TOAST_DURATION_MS
      );
    }
  };

  const handleHeaderSyncNow = async () => {
    if (pendingCloudConflictRef.current) {
      showSyncToast(
        '동기화 충돌 선택을 먼저 완료해 주세요.',
        'warning',
        ERROR_TOAST_DURATION_MS
      );
      return;
    }
    if (isPushingGoogleRef.current || isPullingGoogleRef.current) return;
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
      autoSyncTimerRef.current = null;
    }
    const hasUnsavedChanges =
      isCloudHydratedRef.current &&
      dataRevisionRef.current !== lastSyncedRevisionRef.current;
    try {
      if (hasUnsavedChanges) {
        await handleGooglePushAll(false);
        showSyncToast('동기화 완료');
      } else {
        await handleGooglePullAll();
        showSyncToast('최신화 완료');
      }
    } catch (err) {
      showSyncToast(
        err instanceof Error
          ? err.message
          : hasUnsavedChanges
            ? '구글 드라이브 동기화에 실패했습니다.'
            : '최신 데이터를 불러오지 못했습니다.',
        'warning',
        ERROR_TOAST_DURATION_MS
      );
    }
  };

  const handleHeaderRetryPush = async () => {
    try {
      await handleGooglePushAll(false);
      showSyncToast('백업 완료');
    } catch (err) {
      showSyncToast(
        err instanceof Error
          ? err.message
          : '구글 드라이브 백업에 실패했습니다.',
        'warning',
        ERROR_TOAST_DURATION_MS
      );
    }
  };

  const hasPendingLocalSync =
    dataRevision > 0 && dataRevision !== lastSyncedRevisionRef.current;

  const renderSyncBadge = (compactUnified = false) => {
    if (compactUnified) {
      if (syncStatus === 'syncing') {
        return (
          <span
            role="status"
            aria-label="구글 드라이브 동기화 중"
            title="구글 드라이브 동기화 중"
            className="h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-brand-soft text-brand-primary text-[12px] font-semibold flex items-center justify-center gap-t2 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="hidden md:inline">동기화 중</span>
          </span>
        );
      }
      if (vaultStatus !== 'ready') {
        return (
          <button
            type="button"
            onClick={handleRetryVaultCheck}
            aria-label="재정 드라이브 연결 확인 필요"
            title={vaultMessage || '재정 드라이브 연결 확인 필요'}
            className="relative h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-[#FFF8E6] hover:bg-[#FEF0C7] text-[#B45309] text-[12px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
          >
            <FolderLock className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">재정 Drive 대기</span>
          </button>
        );
      }
      if (syncStatus === 'error') {
        return (
          <button
            type="button"
            onClick={() => void handleHeaderRetryPush()}
            aria-label="구글 드라이브 백업 오류 - 다시 시도"
            title={lastSyncError || '구글 드라이브 백업 오류 (클릭해 재시도)'}
            className="relative h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-[#FFEEF0] hover:bg-[#FFE0E4] text-[#F04452] text-[12px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">백업 오류</span>
          </button>
        );
      }
      if (settings.googleSpreadsheetUrl) {
        if (googleSession) {
          return (
            <div className="flex items-center gap-t1 shrink-0">
              {/* <768px: 협업 헤더와 동일한 단일 동기화 버튼 (시트 열기 링크 제거) */}
              <button
                type="button"
                onClick={() => void handleHeaderSyncNow()}
                aria-label={
                  hasPendingLocalSync
                    ? '미저장 변경 있음 — 눌러서 지금 동기화'
                    : 'Google Drive 동기화됨 — 눌러서 최신화'
                }
                title={
                  hasPendingLocalSync
                    ? '변경사항 지금 동기화'
                    : 'Google Drive 지금 동기화'
                }
                className={`relative h-7 w-7 sm:h-8 sm:w-8 md:hidden rounded-full flex items-center justify-center shrink-0 active:scale-[0.97] transition-all duration-150 ${
                  hasPendingLocalSync
                    ? 'bg-[#FEF3C7] text-[#B45309]'
                    : 'bg-surface-subtle hover:bg-line text-[#0F766E]'
                }`}
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span
                  aria-hidden="true"
                  className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ring-2 ring-white ${
                    hasPendingLocalSync ? 'bg-[#F59E0B]' : 'bg-[#00C471]'
                  }`}
                />
              </button>

              {/* >=768px: 비클릭 상태 칩 + 수동 동기화 버튼 (협업 헤더 시맨틱 통일) */}
              <span
                className={`hidden md:inline-flex h-8 px-2.5 rounded-full text-[12px] font-bold items-center gap-t1 whitespace-nowrap shrink-0 ${
                  hasPendingLocalSync
                    ? 'bg-[#FEF3C7] text-[#B45309]'
                    : 'bg-[#ECFDF5] text-[#047857]'
                }`}
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span>{hasPendingLocalSync ? '저장 대기' : '동기화됨'}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleHeaderSyncNow()}
                aria-label={
                  hasPendingLocalSync
                    ? '변경사항 지금 동기화'
                    : '구글 드라이브 최신화'
                }
                title={
                  hasPendingLocalSync
                    ? '변경사항 지금 동기화'
                    : '구글 드라이브 최신 데이터 불러오기'
                }
                className="hidden md:flex w-8 h-8 rounded-full border border-line bg-white hover:bg-surface-canvas text-ink-secondary items-center justify-center shrink-0 active:scale-[0.97] transition-all duration-150"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        }
        return (
          <button
            type="button"
            onClick={() => void handleHeaderQuickSignIn()}
            aria-label="Google 드라이브 다시 연결"
            title="Google 드라이브 다시 연결"
            className="relative h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-[#FFF8E6] hover:bg-[#FEF0C7] text-[#B45309] text-[12px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
          >
            <Cloud className="w-3.5 h-3.5 shrink-0 md:hidden" />
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#F59E0B] ring-2 ring-[#FFF8E6] md:static md:w-2 md:h-2 md:ring-0 shrink-0"
            />
            <span className="hidden md:inline">다시 연결</span>
          </button>
        );
      }
      if (syncStatus === 'synced' && settings.gasWebAppUrl.trim()) {
        return (
          <span
            aria-label="시트 연동됨"
            title="시트 연동됨"
            className="relative h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-surface-subtle text-ink-primary text-[12px] font-semibold flex items-center justify-center gap-t2 whitespace-nowrap shrink-0"
          >
            <Cloud className="w-3.5 h-3.5 text-[#0F766E] shrink-0 md:hidden" />
            <span
              aria-hidden="true"
              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#00C471] ring-2 ring-white md:static md:w-2 md:h-2 md:ring-0 shrink-0"
            />
            <span className="hidden md:inline">시트 연동</span>
          </span>
        );
      }
      if (effectiveClientId) {
        return (
          <button
            type="button"
            onClick={() => void handleHeaderQuickSignIn()}
            aria-label="Google 로그인"
            title="Google 로그인"
            className="h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-brand-primary hover:bg-brand-primary-hover text-[#FFFFFF] text-[12px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline lg:hidden">로그인</span>
            <span className="hidden lg:inline">Google 로그인</span>
          </button>
        );
      }
      return (
        <button
          type="button"
          onClick={() => openSettingsAt('connection')}
          aria-label="드라이브 연결"
          title="드라이브 연결"
          className="h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-2.5 rounded-full bg-surface-subtle hover:bg-line text-ink-secondary text-[12px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
        >
          <Cloud className="w-3.5 h-3.5 text-brand-primary shrink-0" />
          <span className="hidden md:inline lg:hidden">드라이브</span>
          <span className="hidden lg:inline">드라이브 연결</span>
        </button>
      );
    }

    if (syncStatus === 'syncing') {
      return (
        <span className="h-8 px-2.5 rounded-full bg-brand-soft text-brand-primary text-[12px] font-semibold flex items-center gap-t2 whitespace-nowrap shrink-0">
          <span className="w-2 h-2 rounded-full bg-brand-primary animate-pulse shrink-0" />
          <span className="sm:hidden">동기화</span>
          <span className="hidden sm:inline">동기화 중</span>
        </span>
      );
    }
    if (vaultStatus !== 'ready') {
      return (
        <button
          type="button"
          onClick={handleRetryVaultCheck}
          title={vaultMessage || '재정 드라이브 연결 확인 필요'}
          className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-full bg-[#FFF8E6] hover:bg-[#FEF0C7] text-[#B45309] text-[11.5px] sm:text-[12px] font-semibold flex items-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
        >
          <FolderLock className="w-3.5 h-3.5 shrink-0" />
          <span>재정 Drive 대기</span>
        </button>
      );
    }
    if (syncStatus === 'error') {
      return (
        <button
          type="button"
          onClick={() => void handleHeaderRetryPush()}
          title={lastSyncError || '구글 드라이브 백업 오류 (클릭해 재시도)'}
          className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-full bg-[#FFEEF0] hover:bg-[#FFE0E4] text-[#F04452] text-[11.5px] sm:text-[12px] font-bold flex items-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>백업 오류</span>
        </button>
      );
    }
    if (settings.googleSpreadsheetUrl) {
      if (googleSession) {
        return (
          <div className="flex items-center gap-t1 shrink-0">
            <span
              className={`h-7 sm:h-8 px-2 sm:px-2.5 rounded-full text-[11.5px] sm:text-[12px] font-bold flex items-center gap-t1 sm:gap-t2 whitespace-nowrap shrink-0 ${
                hasPendingLocalSync
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : 'bg-[#ECFDF5] text-[#047857]'
              }`}
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span>{hasPendingLocalSync ? '저장 대기' : '동기화됨'}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleHeaderSyncNow()}
              aria-label={
                hasPendingLocalSync
                  ? '변경사항 지금 동기화'
                  : '구글 드라이브 최신화'
              }
              title={
                hasPendingLocalSync
                  ? '변경사항 지금 동기화'
                  : '구글 드라이브 최신 데이터 불러오기'
              }
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-line bg-white hover:bg-surface-canvas text-ink-secondary flex items-center justify-center shrink-0 active:scale-[0.97] transition-all duration-150"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }
      return (
        <button
          type="button"
          onClick={() => void handleHeaderQuickSignIn()}
          className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-full bg-[#FFF8E6] hover:bg-[#FEF0C7] text-[#B45309] text-[11.5px] sm:text-[12px] font-semibold flex items-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
        >
          <span className="w-2 h-2 rounded-full bg-[#F59E0B] shrink-0" />
          <span>다시 연결</span>
        </button>
      );
    }
    if (syncStatus === 'synced' && settings.gasWebAppUrl.trim()) {
      return (
        <span className="h-8 px-2.5 rounded-full bg-surface-subtle text-ink-primary text-[12px] font-semibold flex items-center gap-t2 whitespace-nowrap shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#00C471] shrink-0" />
          <span className="sm:hidden">연동</span>
          <span className="hidden sm:inline">시트 연동</span>
        </span>
      );
    }
    if (effectiveClientId) {
      return (
        <button
          type="button"
          onClick={() => void handleHeaderQuickSignIn()}
          className="h-8 px-2.5 rounded-full bg-brand-primary hover:bg-brand-primary-hover text-[#FFFFFF] text-[12px] font-semibold flex items-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
        >
          <LogIn className="w-3.5 h-3.5 shrink-0" />
          <span className="sm:hidden">로그인</span>
          <span className="hidden sm:inline">Google 로그인</span>
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => openSettingsAt('connection')}
        className="h-8 px-2.5 rounded-full bg-surface-subtle hover:bg-line text-ink-secondary text-[12px] font-semibold flex items-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150"
      >
        <Cloud className="w-3.5 h-3.5 text-brand-primary shrink-0" />
        <span className="sm:hidden">드라이브</span>
        <span className="hidden sm:inline">드라이브 연결</span>
      </button>
    );
  };

  const compactYearMonthLabel = `${yearMonth.slice(2, 4)}.${yearMonth.slice(5, 7)}`;

  const unifiedMonthStepper = (
    <div className="flex items-center bg-surface-subtle rounded-full p-0.5 sm:px-1 sm:py-0.5 shrink-0">
      <button
        type="button"
        onClick={() => stepMonth(-1)}
        aria-label="이전 달"
        className="w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-ink-secondary hover:bg-line shrink-0 active:scale-[0.97] transition-all duration-150"
      >
        <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
      </button>
      <button
        type="button"
        onClick={() => setIsPeriodModalOpen(true)}
        aria-label="회계연도 및 귀속 월 선택"
        className="flex items-center gap-t1 px-1 sm:px-1.5 py-0.5 rounded-full hover:bg-line/60 active:scale-[0.97] transition-all"
      >
        <Calendar className="hidden lg:block w-3.5 h-3.5 text-brand-primary shrink-0" />
        <span className="text-[12px] font-bold text-ink-primary tabular-nums whitespace-nowrap sm:hidden">
          {compactYearMonthLabel}
        </span>
        <span className="hidden sm:inline text-[13px] md:text-[14px] font-bold text-ink-primary tabular-nums whitespace-nowrap">
          {formatYearMonthKorean(yearMonth)}
        </span>
        <ChevronDown
          aria-hidden="true"
          className="hidden sm:block w-3.5 h-3.5 text-ink-secondary shrink-0"
        />
      </button>
      <button
        type="button"
        onClick={() => stepMonth(1)}
        aria-label="다음 달"
        className="w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-ink-secondary hover:bg-line shrink-0 active:scale-[0.97] transition-all duration-150"
      >
        <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
      </button>
    </div>
  );

  const unifiedHeaderActions = (
    <>
      {renderSyncBadge(true)}

      <button
        type="button"
        onClick={() => openSettingsAt('connection')}
        aria-label="회계 설정"
        title="회계 설정"
        className="h-7 w-7 sm:h-8 sm:w-8 md:w-auto md:px-3 rounded-full bg-line hover:bg-line-strong text-ink-primary text-[12px] md:text-[12.5px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150 ease-out"
      >
        <Settings className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden md:inline">설정</span>
      </button>
    </>
  );

  const grantNavTabs: Array<{
    id: Exclude<ActiveViewMode, 'dues_ledger'>;
    mobileLabel: string;
    desktopLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'ledger', mobileLabel: '장부', desktopLabel: '장부', icon: BookOpen },
    { id: 'mokjang_share', mobileLabel: '목장', desktopLabel: '목장 현황', icon: Users },
    { id: 'print_center', mobileLabel: '결산', desktopLabel: '결산·인쇄', icon: Printer },
    { id: 'budget_builder', mobileLabel: '예산', desktopLabel: '예산안·청구서', icon: Calculator },
  ];

  const isDuesActive = activeView === 'dues_ledger';

  const fourTabNav = (
    <nav
      aria-label="재정 영역 전환 (교회 교부금 / 자체 회비)"
      className="flex items-center gap-t2"
    >
      {/* 좌측 그룹: 교회 교부금 예산 (블루 시맨틱) */}
      <div
        role="group"
        aria-label="교회 교부금"
        className="flex min-w-0 flex-1 items-center gap-t1 rounded-2xl bg-line/90 p-1 ring-1 ring-inset ring-line-strong/70"
      >
        <span className="hidden shrink-0 items-center gap-t2 whitespace-nowrap px-2.5 text-[11px] font-bold text-ink-secondary md:inline-flex">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-brand-primary"
          />
          <span>교부금</span>
        </span>
        <span
          aria-hidden="true"
          className="hidden h-4 w-px shrink-0 bg-[#D8DCE2] md:block"
        />
        <div className="grid min-w-0 flex-1 grid-cols-4 gap-t1">
          {grantNavTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveView(tab.id)}
                className={`flex items-center justify-center gap-t1 whitespace-nowrap rounded-xl px-1 py-2 text-[11.5px] font-bold transition-all duration-150 ease-out active:scale-[0.97] sm:gap-t1 sm:px-2 sm:py-2 sm:text-[12.5px] ${
                  active
                    ? 'bg-[#FFFFFF] text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4 ${
                    active ? 'text-brand-primary' : ''
                  }`}
                />
                <span className="sm:hidden">{tab.mobileLabel}</span>
                <span className="hidden sm:inline">{tab.desktopLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 자금 성격 물리적 구분선 */}
      <span
        aria-hidden="true"
        className="h-6 w-px shrink-0 bg-line-strong"
      />

      {/* 우측 독립 그룹: 청년부 자체 회비 (에메랄드 시맨틱 · 경조사·생일주간) */}
      <div
        role="group"
        aria-label="청년부 자체 회비"
        className={`shrink-0 rounded-2xl p-1 transition-colors ${
          isDuesActive
            ? 'bg-[#E6F7F1]'
            : 'bg-[#F0FBF7] hover:bg-[#E6F7F1]'
        }`}
      >
        <button
          type="button"
          aria-current={isDuesActive ? 'page' : undefined}
          aria-label="청년부 자체 회비"
          title="청년부 자체 회비"
          onClick={() => setActiveView('dues_ledger')}
          className={`flex items-center justify-center gap-t1 whitespace-nowrap rounded-xl px-2.5 py-2 text-[11.5px] font-bold transition-all duration-150 ease-out active:scale-[0.97] sm:gap-t1 sm:px-3.5 sm:py-2.5 sm:text-[13px] ${
            isDuesActive
              ? 'bg-[#008A5E] text-white shadow-2xs'
              : 'text-[#007A52] hover:bg-white/80'
          }`}
        >
          <Wallet className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
          <span className="sm:hidden">회비</span>
          <span className="hidden sm:inline">자체 회비</span>
        </button>
      </div>
    </nav>
  );

  return (
    <div
      className={`${
        useUnifiedHeader
          ? 'min-h-[calc(100dvh-var(--app-sticky-top))]'
          : 'min-h-screen'
      } bg-surface-canvas text-ink-primary print:min-h-0 print:bg-white`}
    >
      {useUnifiedHeader ? (
        <>
          {headerContextSlot && createPortal(unifiedMonthStepper, headerContextSlot)}
          {headerActionsSlot && createPortal(unifiedHeaderActions, headerActionsSlot)}

          {/* 단일 통합 헤더 바로 아래 고정되는 4대 뷰 네비게이션 sub-bar */}
          <div className="no-print sticky top-[var(--app-sticky-top)] z-20 border-b border-line bg-white/95 backdrop-blur-md">
            <div className="max-w-[980px] mx-auto px-3 py-2 sm:px-6 sm:py-2.5">
              {fourTabNav}
            </div>
          </div>
        </>
      ) : (
        /* ===================================================================
            독립 폴백 헤더 (전역 통합 헤더 미사용 시)
           =================================================================== */
        <header className="no-print sticky top-0 z-30 border-b border-line bg-[#FFFFFF]/95 backdrop-blur-md safe-area-top">
          <div className="border-b border-surface-canvas bg-surface-subtle">
            <div className="mx-auto flex max-w-[980px] items-center justify-between gap-t2 px-3 py-1.5 sm:px-6">
              <div className="flex min-w-0 items-center gap-t2">
                <AppBrandMark
                  variant="symbol"
                  className="h-[24px] w-auto shrink-0 sm:h-7"
                />
                <button
                  type="button"
                  onClick={onExitToCollab}
                  className="inline-flex items-center gap-t1 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[12px] font-bold text-ink-secondary ring-1 ring-line transition hover:bg-surface-canvas sm:hidden"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>행사 협업</span>
                </button>

                <div
                  role="tablist"
                  aria-label="앱 모드 전환"
                  className="hidden items-center rounded-xl bg-surface-recessed p-0.5 sm:inline-flex"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={false}
                    onClick={onExitToCollab}
                    className="inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[12px] font-semibold text-ink-secondary transition hover:text-ink-primary"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>행사 협업</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={true}
                    className="inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[12px] font-bold text-brand-primary shadow-2xs"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span>회계·결산</span>
                  </button>
                </div>
              </div>

              <div className="flex min-w-0 items-center gap-t2 text-[11.5px] font-semibold text-ink-muted">
                <span className="truncate font-bold text-ink-primary">
                  {currentMemberName}
                </span>
                <span className="hidden truncate sm:inline">
                  · {currentMemberRoleLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="max-w-[980px] mx-auto px-2.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-t1 sm:gap-t2">
            {/* 좌측: 브랜드 & 귀속 연월 선택기 */}
            <div className="flex items-center gap-t2 min-w-0">
              <div className="hidden sm:flex w-9 h-9 rounded-2xl bg-brand-primary text-[#FFFFFF] items-center justify-center font-bold text-[15px] shrink-0">
                청
              </div>

              <div className="flex items-center bg-surface-subtle rounded-full px-0.5 py-0.5 sm:px-1.5 sm:py-1 shrink-0">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label="이전 달"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-ink-secondary hover:bg-line shrink-0 active:scale-[0.97] transition-all duration-150"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsPeriodModalOpen(true)}
                  aria-label="회계연도 및 귀속 월 선택"
                  className="flex items-center gap-0.5 sm:gap-t1 px-1 sm:px-2 py-1 rounded-full hover:bg-line/60 active:scale-[0.97] transition-all"
                >
                  <Calendar className="hidden sm:block w-3.5 h-3.5 text-brand-primary shrink-0" />
                  <span className="text-[13px] sm:text-[15px] font-bold text-ink-primary tabular-nums whitespace-nowrap">
                    {formatYearMonthKorean(yearMonth)}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-ink-secondary shrink-0"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label="다음 달"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-ink-secondary hover:bg-line shrink-0 active:scale-[0.97] transition-all duration-150"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 우측: 구글 시트 배지 + 설정 */}
            <div className="flex items-center gap-t1 sm:gap-t2 shrink-0">
              {renderSyncBadge(false)}

              <button
                type="button"
                onClick={() => openSettingsAt('connection')}
                aria-label="설정"
                className="w-7 h-7 sm:w-auto sm:h-8 sm:px-3 rounded-full bg-line hover:bg-line-strong text-ink-primary text-[12.5px] font-semibold flex items-center justify-center gap-t1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all duration-150 ease-out"
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">설정</span>
              </button>
            </div>
          </div>

          <div className="max-w-[980px] mx-auto px-3 sm:px-6 pb-2.5 sm:pb-3">
            {fourTabNav}
          </div>
        </header>
      )}

      {/* 클라우드 동기화 안내 토스트 (@media print 시 숨김) */}
      {syncToast && (
        <div className="no-print max-w-[980px] mx-auto px-4 sm:px-6 pt-3">
          <div
            className={`rounded-2xl px-4 py-2.5 flex items-center justify-between gap-t3 text-[13px] font-semibold ${
              syncToast.tone === 'warning'
                ? 'bg-[#FFEEF0] text-[#F04452]'
                : 'bg-brand-soft text-brand-primary'
            }`}
          >
            <div className="flex items-center gap-t2 min-w-0">
              {syncToast.tone === 'warning' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <Cloud className="w-4 h-4 shrink-0" />
              )}
              <span className="break-words [word-break:keep-all]">
                {syncToast.text}
              </span>
            </div>
            <button
              type="button"
              aria-label="알림 닫기"
              onClick={() => setSyncToast(null)}
              className="p-1 rounded-lg opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 재정 전용 Google Drive 볼트 미개설 / 권한 부족 안내 배너 (@media print 시 숨김) */}
      {vaultStatus !== 'ready' && (
        <div className="no-print max-w-[980px] mx-auto px-4 sm:px-6 pt-3">
          <div className="rounded-2xl bg-[#FFFBEB] px-4 py-2.5 shadow-tile flex flex-wrap sm:flex-nowrap items-center justify-between gap-t2 text-[13px] font-semibold text-[#92400E]">
            <div className="flex items-start gap-t2 min-w-0 flex-1">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
              <span className="break-words [word-break:keep-all]">
                {vaultMessage ||
                  (vaultStatus === 'needs_setup'
                    ? '자동 백업이 중단된 상태입니다. 재정 드라이브를 연결해 주세요.'
                    : `재정 드라이브 편집 권한이 없습니다(${googleSession?.email || '미확인'}). 관리자에게 권한을 요청해 주세요.`)}
              </span>
            </div>
            <div className="flex items-center gap-t2 shrink-0">
              {vaultStatus === 'needs_setup' &&
                canManageTerm &&
                onProvisionFinanceVault && (
                  <button
                    type="button"
                    disabled={isProvisioningVault}
                    onClick={() => void handleProvisionFinanceVaultClick()}
                    className="px-3 py-1.5 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-[12px] font-bold whitespace-nowrap active:scale-[0.97] transition-all disabled:opacity-60"
                  >
                    {isProvisioningVault ? '연결 중...' : '드라이브 연결'}
                  </button>
                )}
              <button
                type="button"
                onClick={handleRetryVaultCheck}
                className="px-3 py-1.5 rounded-xl bg-white border border-[#FCD34D] text-[#92400E] text-[12px] font-bold whitespace-nowrap hover:bg-[#FEF3C7] active:scale-[0.97] transition-all"
              >
                다시 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 구글 드라이브 백업 오류 즉시 알림 배너 (@media print 시 숨김) */}
      {vaultStatus === 'ready' && syncStatus === 'error' && lastSyncError && (
        <div className="no-print max-w-[980px] mx-auto px-4 sm:px-6 pt-3">
          <div className="rounded-2xl bg-[#FFEEF0] px-4 py-2.5 shadow-tile flex flex-wrap sm:flex-nowrap items-center justify-between gap-t2 text-[13px] font-semibold text-[#F04452]">
            <div className="flex items-start gap-t2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words [word-break:keep-all]">
                구글 드라이브 동기화 실패: {lastSyncError}
              </span>
            </div>
            <div className="flex items-center gap-t2 shrink-0">
              <button
                type="button"
                onClick={() => void handleHeaderRetryPush()}
                className="px-2.5 py-1 rounded-xl bg-[#F04452] text-white text-[12px] font-bold whitespace-nowrap active:scale-[0.97] transition-all"
              >
                지금 다시 백업
              </button>
              <button
                type="button"
                onClick={() => openSettingsAt('connection')}
                className="px-2.5 py-1 rounded-xl bg-white text-[#F04452] text-[12px] font-bold whitespace-nowrap active:scale-[0.97] transition-all"
              >
                연결 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 로컬 스토리지 용량 부족 경고 배너 (@media print 시 숨김) */}
      {storageQuotaWarning && (
        <div className="no-print max-w-[980px] mx-auto px-4 sm:px-6 pt-3">
          <div className="rounded-2xl bg-[#FFF8E6] px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-t2 text-[13px] font-semibold text-[#B45309]">
            <div className="flex items-center gap-t2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="break-words [word-break:keep-all]">
                브라우저 저장 공간이 부족합니다. 구글 시트 백업을 권장합니다.
              </span>
            </div>
            <div className="flex items-center gap-t2 shrink-0">
              <button
                type="button"
                onClick={() => openSettingsAt('connection')}
                className="px-2.5 py-1 rounded-xl bg-[#FFFFFF] text-[#B45309] text-[12px] font-bold active:scale-[0.97] transition-all duration-150"
              >
                백업 설정
              </button>
              <button
                type="button"
                aria-label="경고 닫기"
                onClick={() => setStorageQuotaWarning(false)}
                className="p-1 rounded-lg text-[#B45309]/70 hover:text-[#B45309]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          메인 뷰 영역 (협업 모드와 동일: <768px 풀블리드 ContentZone / >=768px 라운드 카드)
         =================================================================== */}
      <main className="mx-auto max-w-[980px] px-3 pt-1 md:px-6 md:pt-5 print:max-w-none print:p-0">
        {activeView === 'ledger' && (
          <LedgerView
            yearMonth={yearMonth}
            accountFilter={accountFilter}
            onAccountFilterChange={setAccountFilter}
            processedTransactions={ledgerSummary.processedTransactions}
            fiscalYearTransactions={transactions}
            carryoverAmount={ledgerSummary.carryoverAmount}
            monthlyIncome={ledgerSummary.monthlyIncome}
            monthlyExpense={ledgerSummary.monthlyExpense}
            currentBalance={ledgerSummary.currentBalance}
            missingReceiptCount={ledgerSummary.missingReceiptCount}
            mokjangs={mokjangs}
            categoryAllocations={fiscalSchema.categoryAllocations}
            categoryBudgetPlans={
              budgets.annual_budget.categoryBudgetPlans || {}
            }
            onUpdateCategoryBudgetPlans={handleUpdateCategoryBudgetPlans}
            onFlushSync={flushPendingCloudSync}
            isProductionMode={settings.isProductionMode}
            onOpenNewTransaction={(
              triggerCam = false,
              initialType: TransactionType = 'expense'
            ) => {
              setEditingTx(null);
              setPresetMokjangId(undefined);
              setPresetMokjangSubType(undefined);
              setDefaultTxType(initialType);
              setAutoTriggerCamera(Boolean(triggerCam));
              setIsTxSheetOpen(true);
            }}
            onSelectTransaction={(tx) => {
              setEditingTx(tx);
              setPresetMokjangId(undefined);
              setPresetMokjangSubType(undefined);
              setDefaultTxType(tx.type);
              setAutoTriggerCamera(false);
              setIsTxSheetOpen(true);
            }}
            onExportCsv={() =>
              SyncManager.exportTransactionsCsv(
                ledgerSummary.processedTransactions,
                yearMonth,
                mokjangs
              )
            }
            onOpenProductionSetup={() => openSettingsAt('backup')}
          />
        )}

        {activeView === 'mokjang_share' && (
          <MokjangDashboardView
            yearMonth={yearMonth}
            mokjangs={mokjangs}
            annualBudgetItems={budgets.annual_budget.items}
            onUpdateMokjangs={handleUpdateMokjangs}
            processedTransactions={
              allAccountsMonthlySummary.processedTransactions
            }
            onOpenNewMokjangTransaction={(mjId, subType) => {
              setEditingTx(null);
              setPresetMokjangId(mjId);
              setPresetMokjangSubType(subType);
              setAutoTriggerCamera(false);
              setIsTxSheetOpen(true);
            }}
            onSelectTransaction={(tx) => {
              setEditingTx(tx);
              setPresetMokjangId(undefined);
              setPresetMokjangSubType(undefined);
              setAutoTriggerCamera(false);
              setIsTxSheetOpen(true);
            }}
          />
        )}

        {activeView === 'dues_ledger' && (
          <DuesLedgerView
            fiscalYear={activeFiscalYear}
            yearMonth={yearMonth}
            duesLedger={duesLedger}
            onUpdateDuesLedger={handleUpdateDuesLedger}
            onToast={(msg) => showSyncToast(msg)}
          />
        )}

        {activeView === 'print_center' && (
          <PrintCenterView
            yearMonth={yearMonth}
            accountFilter={accountFilter}
            onAccountFilterChange={setAccountFilter}
            processedTransactions={ledgerSummary.processedTransactions}
            fiscalYearTransactions={transactions}
            carryoverAmount={ledgerSummary.carryoverAmount}
            monthlyIncome={ledgerSummary.monthlyIncome}
            monthlyExpense={ledgerSummary.monthlyExpense}
            currentBalance={ledgerSummary.currentBalance}
            mokjangs={mokjangs}
            categoryAllocations={fiscalSchema.categoryAllocations}
            categoryBudgetPlans={
              budgets.annual_budget.categoryBudgetPlans || {}
            }
            annualBudget={budgets.annual_budget}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onSelectTransaction={(tx) => {
              setEditingTx(tx);
              setPresetMokjangId(undefined);
              setPresetMokjangSubType(undefined);
              setAutoTriggerCamera(false);
              setIsTxSheetOpen(true);
            }}
            onQuickSaveTransaction={handleSaveTransaction}
            receiptLayouts={receiptLayouts}
            onUpdateReceiptLayout={handleUpdateReceiptLayout}
          />
        )}

        {activeView === 'budget_builder' && (
          <BudgetBuilderView
            fiscalYear={activeFiscalYear}
            yearMonth={yearMonth}
            budgets={budgets}
            onUpdateBudgets={handleUpdateBudgets}
            onFlushSync={flushPendingCloudSync}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            activeExpenseCategories={fiscalSchema.activeExpenseCategories}
            activeIncomeCategories={fiscalSchema.activeIncomeCategories}
            canManageFinance={canManageFinance}
            currentMemberName={currentMemberName}
            currentMemberRoleLabel={currentMemberRoleLabel}
          />
        )}
      </main>

      {/* 내역 입력 및 AI 영수증 업로드 바텀시트 */}
      <TransactionBottomSheet
        open={isTxSheetOpen}
        onClose={() => {
          setIsTxSheetOpen(false);
          setEditingTx(null);
          setPresetMokjangId(undefined);
          setPresetMokjangSubType(undefined);
          setAutoTriggerCamera(false);
        }}
        initialTransaction={editingTx}
        defaultYearMonth={yearMonth}
        defaultAccount={accountFilter === 'all' ? 'general' : accountFilter}
        defaultType={defaultTxType}
        presetMokjangId={presetMokjangId}
        presetMokjangSubType={presetMokjangSubType}
        autoTriggerCamera={autoTriggerCamera}
        geminiApiKey={settings.geminiApiKey || ''}
        geminiModel={settings.geminiModel || DEFAULT_GEMINI_MODEL}
        aiAccessCode={settings.aiAccessCode || ''}
        onSaveAccessCode={(nextCode) => {
          handleUpdateSettings({
            ...settings,
            aiAccessCode: nextCode,
          });
        }}
        incomeCategories={fiscalSchema.activeIncomeCategories}
        expenseCategories={fiscalSchema.activeExpenseCategories}
        categoryAllocations={fiscalSchema.categoryAllocations}
        mokjangs={mokjangs}
        onAddCustomCategory={handleAddCustomCategory}
        onSave={handleSaveTransaction}
        onDelete={handleDeleteTransaction}
      />

      {/* AI 스캐너 · 구글 시트 통합 백업 · 초기화 모달 */}
      <SyncSettingsModal
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsInitialTab}
        activeFiscalYear={activeFiscalYear}
        availableFiscalYears={availableFiscalYears}
        onSwitchFiscalYear={(y) => void handleSwitchFiscalYear(y)}
        onOpenNewFiscalYear={() => {
          setIsSettingsOpen(false);
          setIsNewFiscalYearOpen(true);
        }}
        settings={settings}
        workspaceDefaults={workspaceDefaults}
        googleSession={googleSession}
        financeRootFolderUrl={financeRootFolderUrl}
        vaultStatus={vaultStatus}
        vaultMessage={vaultMessage}
        lastSyncError={lastSyncError}
        onRetryVaultCheck={handleRetryVaultCheck}
        onSaveSettings={handleUpdateSettings}
        onGoogleSignIn={handleGoogleSignIn}
        onGooglePushAll={() => handleGooglePushAll(false)}
        onGooglePullAll={handleGooglePullAll}
        onGoogleSignOut={handleGoogleSignOut}
        onPullFromGas={handlePullFromGas}
        onPushAllToGas={handlePushAllToGas}
        onExportCsv={() =>
          SyncManager.exportTransactionsCsv(
            ledgerSummary.processedTransactions,
            yearMonth,
            mokjangs
          )
        }
        onExportJson={() =>
          SyncManager.exportBackupJson({
            fiscalYear: activeFiscalYear,
            transactions,
            budgets,
            mokjangs,
            settings,
            receiptLayouts,
          })
        }
        onImportJson={handleImportJson}
        onResetAllData={handleResetAllData}
        onResetSampleData={handleResetSampleData}
        dataSummary={{
          transactionCount: transactions.length,
          mokjangCount: mokjangs.length,
          annualBudgetCount: budgets.annual_budget.items.length,
          retreatBudgetCount: budgets.claims.reduce(
            (sum, c) => sum + c.items.length,
            0
          ),
          claimDocumentCount: budgets.claims.length,
        }}
      />

      {/* 회계연도(회기) 전환 및 1~12월 선택 모달 */}
      <FiscalPeriodModal
        open={isPeriodModalOpen}
        onClose={() => setIsPeriodModalOpen(false)}
        activeFiscalYear={activeFiscalYear}
        yearMonth={yearMonth}
        availableFiscalYears={availableFiscalYears}
        cloudWorkspaces={settings.fiscalYearWorkspaces}
        monthlyTxCounts={monthlyTxCounts}
        isSwitchingYear={isSwitchingYear}
        onSelectFiscalYear={(y) => void handleSwitchFiscalYear(y)}
        onSelectMonth={(ym) => setYearMonth(ym)}
        onOpenNewFiscalYear={() => setIsNewFiscalYearOpen(true)}
      />

      {/* 새 회계연도 시작(전기이월 자동 승계) 모달 */}
      <NewFiscalYearModal
        open={isNewFiscalYearOpen}
        onClose={() => setIsNewFiscalYearOpen(false)}
        sourceFiscalYear={activeFiscalYear}
        existingYears={availableFiscalYears}
        closingBalances={currentYearClosingBalances}
        mokjangCount={mokjangs.length}
        annualBudgetItemCount={budgets.annual_budget.items.length}
        isGoogleConnected={Boolean(googleSession)}
        isSubmitting={isSwitchingYear}
        onCreateFiscalYear={handleCreateFiscalYear}
      />

      {/* 구글 드라이브 ↔ 이 기기 동기화 충돌 선택 다이얼로그 */}
      <TdsDialog
        open={Boolean(pendingCloudConflict)}
        onClose={() => {
          // 해결 완료로 닫히는 네이티브 dialog close 이벤트나 처리 중 닫기는 무시
          if (isResolvingConflict || !pendingCloudConflictRef.current) return;
          // 실제 미해결 취소일 때만 세션을 보류해 2초 자동 푸시가 드라이브를 무단 덮어쓰는 것을 차단
          pendingCloudConflictRef.current = null;
          clearGoogleSession();
          setGoogleSession(null);
          setPendingCloudConflict(null);
          setSyncStatus('local');
          showSyncToast(
            '동기화가 보류되었습니다. 상단 [다시 연결]에서 다시 선택하세요.',
            'info'
          );
        }}
        title="구글 드라이브 동기화 선택"
        meta={pendingCloudConflict?.session.email}
        variant="modal"
      >
        <div className="space-y-t4 pt-1">
          <p className="text-[14px] text-ink-secondary leading-relaxed [word-break:keep-all]">
            로컬과 드라이브에 서로 다른 내역이 있습니다. 유지할 데이터를 선택하세요.
          </p>

          <div className="rounded-2xl bg-surface-subtle p-t3 space-y-t2 text-[13px] text-ink-secondary tabular-nums">
            <div className="flex items-center justify-between">
              <span>이 기기 장부 내역</span>
              <span className="font-bold text-ink-primary">
                {transactions.length}건
              </span>
            </div>
            {pendingCloudConflict?.remoteModifiedTime && (
              <div className="flex items-center justify-between">
                <span>구글 드라이브 최근 저장</span>
                <span className="font-semibold text-brand-primary">
                  {new Date(
                    pendingCloudConflict.remoteModifiedTime
                  ).toLocaleString('ko-KR')}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-t2">
            <button
              type="button"
              disabled={isResolvingConflict}
              onClick={() => void handleResolveCloudConflict('pull')}
              className="w-full h-12 rounded-2xl bg-brand-primary hover:bg-brand-primary-hover disabled:opacity-50 text-[#FFFFFF] text-[14.5px] font-bold active:scale-[0.97] transition-all duration-150"
            >
              {isResolvingConflict
                ? '동기화 처리 중...'
                : '구글 드라이브 최신 이어받기 (권장)'}
            </button>
            <button
              type="button"
              disabled={isResolvingConflict}
              onClick={() => void handleResolveCloudConflict('push')}
              className="w-full h-11 rounded-2xl bg-surface-canvas hover:bg-line disabled:opacity-50 text-ink-primary text-[13.5px] font-semibold active:scale-[0.97] transition-all duration-150"
            >
              이 기기 데이터로 드라이브 덮어쓰기
            </button>
          </div>
        </div>
      </TdsDialog>
    </div>
  );
};

export default FinanceWorkspaceShell;
