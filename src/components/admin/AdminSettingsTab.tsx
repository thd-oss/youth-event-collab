import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarRange,
  Copy,
  Download,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  Globe,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Settings2,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveQuotaInfo,
  FiscalTerm,
} from '../../types/domain';
import {
  CloudWorkspaceStatus,
  DriveHierarchyFolderKey,
  RepositoryMode,
} from '../../repositories/DataRepository';
import {
  buildAppInviteUrl,
  buildWorkspaceShareUrl,
} from '../../utils/appEdition';
import {
  GOOGLE_AUTH_SESSION_CHANGED_EVENT,
  isChurchDriveProxyReady,
  linkChurchMasterDriveAccount,
} from '../../utils/googleAuthSession';
import { formatFileSize } from '../../utils/fileFormatters';
import { getMemberEffectiveCapabilities } from '../../utils/permissions';
import {
  buildMasterSheetTables,
  downloadMasterWorkbookFile,
  DRIVE_HIERARCHY_SECTIONS,
  MASTER_SHEET_TABS,
} from '../../utils/sheetsSyncEngine';
import { UnifiedApiSettingsCard } from '../UnifiedApiSettingsCard';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  ExpandableMemberChips,
  RolePill,
  SectionHeader,
} from '../UiPrimitives';

export interface AdminSettingsTabProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canManageFinance?: boolean;
  driveQuota: DriveQuotaInfo | null;
  repositoryMode?: RepositoryMode;
  cloudStatus?: CloudWorkspaceStatus | null;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onOpenTermSwitcher: () => void;
  onSyncMasterSheet: (direction: 'push' | 'pull') => Promise<void>;
  onReconnectGoogle?: () => Promise<void>;
  onShareWorkspaceDriveFolder?: () => Promise<void>;
  onEnsureFinanceVault?: (
    folderIdOrUrl?: string
  ) => Promise<{ folderId: string; folderUrl: string } | null>;
  onSyncFinanceFolderPermissions?: (revokeUnlisted?: boolean) => Promise<void>;
  onConnectWorkspaceFolder?: (folderIdOrUrl: string) => Promise<void>;
  onToast: (message: string) => void;
}

/**
 * 운영 > [설정] 1단 탭.
 * - ① 워크스페이스 · 회기 기본 (최상단 배치 · 회기 변경/생성은 공용 TermSwitcherModal 단일 정본 호출)
 * - ② 권한 공유 · 재정 보안 (7버튼 벽 해체 · 중복 동기화/로그아웃 제거 · 보조 액션 ⋯ 수납)
 * - ③ 마스터 시트 · 부서 공용 AI 코드 (개발자 용어 Push/Pull 제거)
 * - ④ 고급 · 초기 세팅 (기본 접힘: OAuth/개인 API 키 · 폴더 URL 직접 연결 · Drive 4단 위계 · 시트 8탭 상세)
 */
export const AdminSettingsTab: React.FC<AdminSettingsTabProps> = ({
  snapshot,
  activeTerm,
  canManageFinance = false,
  driveQuota,
  repositoryMode,
  cloudStatus,
  onUpdateSnapshot,
  onOpenTermSwitcher,
  onSyncMasterSheet,
  onReconnectGoogle,
  onShareWorkspaceDriveFolder,
  onEnsureFinanceVault,
  onSyncFinanceFolderPermissions,
  onConnectWorkspaceFolder,
  onToast,
}) => {
  const idPrefix = useId();
  const [shareDriveBusy, setShareDriveBusy] = useState(false);
  const [financeVaultBusy, setFinanceVaultBusy] = useState(false);
  const [financeSyncBusy, setFinanceSyncBusy] = useState(false);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const [sheetSyncing, setSheetSyncing] = useState<'push' | 'pull' | null>(null);
  const [connectFolderInput, setConnectFolderInput] = useState('');
  const [connectFolderBusy, setConnectFolderBusy] = useState(false);
  const [connectFinanceFolderInput, setConnectFinanceFolderInput] = useState('');
  const [connectFinanceFolderBusy, setConnectFinanceFolderBusy] = useState(false);
  const [churchMasterBusy, setChurchMasterBusy] = useState(false);
  const [churchProxyReady, setChurchProxyReady] = useState(() =>
    isChurchDriveProxyReady()
  );
  const advancedDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const financeConnectInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const syncProxyState = () => {
      setChurchProxyReady(isChurchDriveProxyReady());
    };
    syncProxyState();
    window.addEventListener(GOOGLE_AUTH_SESSION_CHANGED_EVENT, syncProxyState);
    return () => {
      window.removeEventListener(
        GOOGLE_AUTH_SESSION_CHANGED_EVENT,
        syncProxyState
      );
    };
  }, [cloudStatus]);

  const isZeroShareActive = churchProxyReady;
  const isChurchOwnerSession = cloudStatus?.rootFolderOwnedByMe === true;

  const openFinanceFolderLinkInput = () => {
    if (advancedDetailsRef.current) {
      advancedDetailsRef.current.open = true;
    }
    window.setTimeout(() => {
      financeConnectInputRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      financeConnectInputRef.current?.focus();
    }, 60);
  };

  const validShareEmailCount = useMemo(() => {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return new Set(
      snapshot.members
        .map((m) => m.email.trim().toLowerCase())
        .filter(
          (email) =>
            emailPattern.test(email) && !email.endsWith('@youth.church')
        )
    ).size;
  }, [snapshot.members]);

  const financeAuthorizedMembers = useMemo(
    () =>
      snapshot.members.filter(
        (m) =>
          getMemberEffectiveCapabilities(snapshot, activeTerm.id, m.id)
            .canManageFinance
      ),
    [snapshot, activeTerm.id]
  );

  const validFinanceEmailCount = useMemo(() => {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return new Set(
      financeAuthorizedMembers
        .map((m) => m.email.trim().toLowerCase())
        .filter((email) => emailPattern.test(email))
    ).size;
  }, [financeAuthorizedMembers]);

  const masterSheetTables = useMemo(
    () => buildMasterSheetTables(snapshot, activeTerm),
    [snapshot, activeTerm]
  );

  const syncState = cloudStatus?.syncState || 'idle';
  const statusBadge =
    syncState === 'synced'
      ? { label: '동기화됨', tone: 'emerald' as const }
      : syncState === 'syncing'
      ? { label: '저장 중', tone: 'blue' as const }
      : syncState === 'needs_auth'
      ? { label: '재연결 필요', tone: 'amber' as const }
      : syncState === 'conflict'
      ? { label: '충돌 확인', tone: 'amber' as const }
      : syncState === 'error'
      ? { label: '오류', tone: 'rose' as const }
      : { label: '연결됨', tone: 'slate' as const };

  const financeVaultId =
    cloudStatus?.financeRootFolderId ||
    snapshot.workspace.financeDriveRootFolderId;
  const financeVaultUrl =
    cloudStatus?.financeRootFolderUrl ||
    snapshot.workspace.financeDriveRootFolderUrl;
  const rootFolderOwnerEmail = cloudStatus?.rootFolderOwnerEmail;
  const financeFolderOwnerEmail = cloudStatus?.financeRootFolderOwnerEmail;
  const isSharedNonOwnerOfRoot = cloudStatus?.rootFolderOwnedByMe === false;
  const hasFinanceOwnerMismatch = Boolean(
    financeVaultId &&
      rootFolderOwnerEmail &&
      financeFolderOwnerEmail &&
      rootFolderOwnerEmail !== financeFolderOwnerEmail
  );

  const rootFolderLabel =
    snapshot.workspace.driveRootFolderName || '등주교회 청년부 행사 허브';
  const hubRootFolderUrl =
    cloudStatus?.rootFolderUrl ||
    driveQuota?.rootFolderUrl ||
    snapshot.workspace.driveRootFolderUrl;

  const rawHierarchyLinks = cloudStatus?.hierarchyLinks;
  const normalizedActiveTermName = activeTerm.name.trim() || '회기 자료';
  const isHierarchyForActiveTerm =
    !rawHierarchyLinks?.term?.name ||
    rawHierarchyLinks.term.name.trim() === normalizedActiveTermName;
  const hierarchyLinks = isHierarchyForActiveTerm
    ? rawHierarchyLinks
    : undefined;
  const termFolderRef = hierarchyLinks?.term;
  const termFolderUrl = termFolderRef?.url || cloudStatus?.rootFolderUrl;
  const accessibleSections = DRIVE_HIERARCHY_SECTIONS.filter(
    (sec) => !sec.requiresFinanceAccess || canManageFinance
  );
  const linkedSubfolderCount = accessibleSections.filter((sec) =>
    Boolean(hierarchyLinks?.[sec.code as DriveHierarchyFolderKey]?.url)
  ).length;

  // 계정 · 접근 보안 보조 메뉴 (⋯)
  const shareOverflowItems: ActionOverflowMenuItem[] = [];
  if (isZeroShareActive) {
    const appInviteUrl = buildAppInviteUrl();
    const baseAppUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '/';
    shareOverflowItems.push({
      id: 'copy_invite',
      label: '리더십 초대 링크 복사',
      icon: <Link2 className="h-4 w-4 text-brand-primary" />,
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(appInviteUrl);
          onToast('리더십 초대 링크를 복사했습니다.');
        } catch {
          onToast('클립보드 복사에 실패했습니다.');
        }
      },
    });
    if (appInviteUrl !== baseAppUrl) {
      shareOverflowItems.push({
        id: 'copy_origin',
        label: '앱 접속 주소 복사',
        icon: <Globe className="h-4 w-4" />,
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(window.location.origin);
            onToast('앱 접속 주소를 복사했습니다.');
          } catch {
            onToast('클립보드 복사에 실패했습니다.');
          }
        },
      });
    }
  } else {
    if (cloudStatus?.rootFolderId) {
      shareOverflowItems.push({
        id: 'copy_invite',
        label: '워크스페이스 초대 링크 복사',
        icon: <Link2 className="h-4 w-4 text-brand-primary" />,
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(
              buildWorkspaceShareUrl(cloudStatus.rootFolderId!)
            );
            onToast('워크스페이스 초대 링크를 복사했습니다.');
          } catch {
            onToast('클립보드 복사에 실패했습니다.');
          }
        },
      });
    }
    shareOverflowItems.push({
      id: 'copy_origin',
      label: '앱 접속 주소 복사',
      icon: <Globe className="h-4 w-4" />,
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(window.location.origin);
          onToast('앱 접속 주소를 복사했습니다.');
        } catch {
          onToast('클립보드 복사에 실패했습니다.');
        }
      },
    });
  }
  if (hubRootFolderUrl && (!isZeroShareActive || isChurchOwnerSession)) {
    shareOverflowItems.push({
      id: 'open_root',
      label: '교회 원본 Drive 열기',
      icon: <FolderOpen className="h-4 w-4 text-brand-primary" />,
      onClick: () =>
        window.open(hubRootFolderUrl, '_blank', 'noopener,noreferrer'),
    });
  }
  if (canManageFinance && financeVaultUrl) {
    shareOverflowItems.push({
      id: 'open_finance',
      label: '재정 Drive 폴더 열기',
      icon: <ShieldCheck className="h-4 w-4 text-[#007A52]" />,
      onClick: () =>
        window.open(financeVaultUrl, '_blank', 'noopener,noreferrer'),
    });
  }
  if (onReconnectGoogle) {
    shareOverflowItems.push({
      id: 'reconnect',
      label: reconnectBusy ? '재연결 중...' : 'Google 계정 재연결',
      icon: <RefreshCw className="h-4 w-4" />,
      dividerBefore: true,
      disabled: reconnectBusy,
      onClick: async () => {
        setReconnectBusy(true);
        try {
          await onReconnectGoogle();
        } finally {
          setReconnectBusy(false);
        }
      },
    });
  }

  // 마스터 시트 보조 메뉴 (⋯)
  const sheetOverflowItems: ActionOverflowMenuItem[] = [
    {
      id: 'pull',
      label: sheetSyncing === 'pull' ? '불러오는 중...' : '시트에서 불러오기',
      icon: <RefreshCw className="h-4 w-4" />,
      disabled: sheetSyncing !== null,
      onClick: async () => {
        setSheetSyncing('pull');
        try {
          await onSyncMasterSheet('pull');
        } finally {
          setSheetSyncing(null);
        }
      },
    },
    {
      id: 'excel',
      label: '엑셀 파일 다운로드 (.xls)',
      icon: <Download className="h-4 w-4" />,
      onClick: () => {
        downloadMasterWorkbookFile(snapshot, activeTerm);
        onToast('통합 엑셀(.xls) 파일을 다운로드했습니다.');
      },
    },
  ];
  if (activeTerm.masterSheetUrl && (!isZeroShareActive || isChurchOwnerSession)) {
    sheetOverflowItems.push({
      id: 'open_sheet',
      label: 'Google Sheets 원본 열기',
      icon: <ArrowUpRight className="h-4 w-4 text-[#007A52]" />,
      dividerBefore: true,
      onClick: () =>
        window.open(activeTerm.masterSheetUrl, '_blank', 'noopener,noreferrer'),
    });
  }

  return (
    <div className="space-y-t5">
      {/* 1. 최상단: 워크스페이스 · 현재 회기 기본 설정 */}
      <ContentZone variant="action" className="space-y-t4">
        <SectionHeader
          title="워크스페이스 · 회기"
          badge={
            <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary">
              {activeTerm.name}
            </span>
          }
          action={
            <button
              type="button"
              onClick={onOpenTermSwitcher}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
            >
              <CalendarRange className="h-3.5 w-3.5 shrink-0" />
              <span>회기 변경 · 추가</span>
            </button>
          }
        />

        <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-ws-name`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              워크스페이스 이름
            </label>
            <input
              id={`${idPrefix}-ws-name`}
              type="text"
              value={snapshot.workspace.name}
              onChange={(e) =>
                onUpdateSnapshot((prev) => ({
                  ...prev,
                  workspace: { ...prev.workspace, name: e.target.value },
                }))
              }
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-advisory-tf`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              권장 TF 참여 수
            </label>
            <input
              id={`${idPrefix}-advisory-tf`}
              type="number"
              min={1}
              max={10}
              value={activeTerm.advisoryTfCount}
              onChange={(e) =>
                onUpdateSnapshot((prev) => ({
                  ...prev,
                  terms: prev.terms.map((t) =>
                    t.id === activeTerm.id
                      ? {
                          ...t,
                          advisoryTfCount: Math.max(1, Number(e.target.value)),
                        }
                      : t
                  ),
                }))
              }
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold tabular-nums text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
            />
          </div>
        </div>
      </ContentZone>

      {/* 2. 계정 · 접근 보안 · 재정 Drive 보안 (google_direct 전용 · ⋯ 수납) */}
      {repositoryMode === 'google_direct' && (
        <ContentZone variant="action" className="space-y-t4">
          <SectionHeader
            title="계정 · 접근 보안"
            badge={
              <RolePill
                label={statusBadge.label}
                colorToken={statusBadge.tone}
                prefixDot
              />
            }
            action={
              <ActionOverflowMenu
                label="Google 워크스페이스 메뉴"
                items={shareOverflowItems}
              />
            }
          />

          {cloudStatus?.lastError && (
            <div className="flex items-start gap-t2 rounded-2xl bg-[#FFF0F1] px-3.5 py-2.5 text-[12px] font-semibold text-[#C81E2B]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="text-ko-wrap min-w-0 flex-1">
                {cloudStatus.lastError}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-surface-subtle px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-bold text-ink-primary">
                {cloudStatus?.connectedEmail || 'Google 계정 연결됨'}
              </p>
              <div className="type-meta mt-0.5 flex flex-wrap items-center gap-x-t2 gap-y-0.5 text-[11px]">
                {rootFolderOwnerEmail && (
                  <span className="truncate">
                    {isZeroShareActive
                      ? `보관소 ${rootFolderOwnerEmail}`
                      : `폴더 소유 ${rootFolderOwnerEmail}`}
                  </span>
                )}
                {cloudStatus?.lastSyncedAt && (
                  <span className="whitespace-nowrap">
                    최근 동기화{' '}
                    {new Date(cloudStatus.lastSyncedAt).toLocaleTimeString(
                      'ko-KR',
                      { hour: '2-digit', minute: '2-digit' }
                    )}
                  </span>
                )}
              </div>
            </div>

            {isZeroShareActive ? (
              <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2.5 py-1 text-[11.5px] font-bold text-[#007A52]">
                <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Drive 비공유 보호</span>
              </span>
            ) : (
              isChurchOwnerSession &&
              onShareWorkspaceDriveFolder && (
                <button
                  type="button"
                  disabled={shareDriveBusy}
                  onClick={async () => {
                    setShareDriveBusy(true);
                    try {
                      await onShareWorkspaceDriveFolder();
                    } finally {
                      setShareDriveBusy(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover disabled:opacity-50"
                >
                  {shareDriveBusy ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>리더십 Drive 공유</span>
                  <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums">
                    {validShareEmailCount}명
                  </span>
                </button>
              )
            )}
          </div>

          {(onEnsureFinanceVault ||
            onSyncFinanceFolderPermissions ||
            canManageFinance) && (
            <div className="space-y-t3 rounded-2xl border border-brand-border bg-[#F8FBFF] px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-t2">
                <div className="min-w-0 flex-1 space-y-t1">
                  <div className="flex flex-wrap items-center gap-t2">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-brand-primary" />
                    <span className="text-[13px] font-bold text-ink-primary">
                      재정 전용 Drive 폴더
                    </span>
                    <RolePill
                      label={financeVaultId ? '연결됨' : '미개설'}
                      colorToken={financeVaultId ? 'emerald' : 'amber'}
                      prefixDot
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-t2 gap-y-t1">
                    <span className="text-[11.5px] font-semibold text-brand-primary tabular-nums">
                      권한자 {validFinanceEmailCount}명
                    </span>
                    {financeFolderOwnerEmail && (
                      <span className="type-meta truncate text-[11px]">
                        소유 {financeFolderOwnerEmail}
                      </span>
                    )}
                    <ExpandableMemberChips
                      names={financeAuthorizedMembers.map((m) => m.name)}
                      emptyText="없음"
                      size="xs"
                    />
                  </div>
                </div>

                {!financeVaultId && onEnsureFinanceVault ? (
                  isSharedNonOwnerOfRoot ? (
                    <button
                      type="button"
                      onClick={openFinanceFolderLinkInput}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-ink-secondary"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0" />
                      <span>재정 폴더 연결</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={financeVaultBusy}
                      onClick={async () => {
                        setFinanceVaultBusy(true);
                        try {
                          await onEnsureFinanceVault();
                        } finally {
                          setFinanceVaultBusy(false);
                        }
                      }}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-50"
                    >
                      {financeVaultBusy ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>재정 폴더 생성</span>
                    </button>
                  )
                ) : (
                  financeVaultId &&
                  onSyncFinanceFolderPermissions && (
                    <button
                      type="button"
                      disabled={financeSyncBusy}
                      onClick={async () => {
                        setFinanceSyncBusy(true);
                        try {
                          await onSyncFinanceFolderPermissions(true);
                        } finally {
                          setFinanceSyncBusy(false);
                        }
                      }}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-50"
                    >
                      {financeSyncBusy ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>재정 권한 동기화</span>
                    </button>
                  )
                )}
              </div>

              {hasFinanceOwnerMismatch && (
                <div className="flex flex-wrap items-center justify-between gap-t2 rounded-xl bg-[#FFF8EB] px-3 py-2 text-[11.5px] font-semibold text-[#B45309]">
                  <span className="text-ko-wrap min-w-0 flex-1">
                    공용 폴더 소유자({rootFolderOwnerEmail})와 다른 드라이브에
                    연결돼 있습니다.
                  </span>
                  {onEnsureFinanceVault && (
                    <button
                      type="button"
                      onClick={openFinanceFolderLinkInput}
                      className="shrink-0 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#B45309] ring-1 ring-[#FDE68A] transition hover:bg-[#FEF3C7]"
                    >
                      소유자 폴더 연결
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </ContentZone>
      )}

      {/* 3. 마스터 시트 · 부서 공용 AI */}
      <ContentZone variant="reference" className="space-y-t4">
        <div className="flex flex-wrap items-center justify-between gap-t2">
          <div className="flex min-w-0 items-center gap-t2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E6F9F1] text-[#00A870]">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-bold text-ink-primary">
                마스터 스프레드시트
              </h3>
              <p className="type-meta text-[11px]">
                {activeTerm.lastSheetSyncAt
                  ? `최근 동기화 ${new Date(
                      activeTerm.lastSheetSyncAt
                    ).toLocaleString('ko-KR')}`
                  : '미동기화'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-t2">
            <button
              type="button"
              disabled={sheetSyncing !== null}
              onClick={async () => {
                setSheetSyncing('push');
                try {
                  await onSyncMasterSheet('push');
                } finally {
                  setSheetSyncing(null);
                }
              }}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border disabled:opacity-50"
            >
              {sheetSyncing === 'push' ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>시트 내보내기</span>
            </button>
            <ActionOverflowMenu
              label="마스터 시트 추가 작업"
              items={sheetOverflowItems}
            />
          </div>
        </div>

        <div className="border-t border-line pt-4">
          <UnifiedApiSettingsCard section="basic" onToast={onToast} />
        </div>
      </ContentZone>

      {/* 4. 고급 · 초기 세팅 (기본 접힘: OAuth · 개인 API 키 · 폴더 직접 연결 · Drive 위계 · 8탭 상세) */}
      <details
        ref={advancedDetailsRef}
        className="tds-details bg-white md:rounded-3xl"
      >
        <summary className="px-4 py-3.5 md:px-5">
          <span className="inline-flex min-w-0 flex-1 items-center gap-t2">
            <Settings2 className="h-4 w-4 shrink-0 text-ink-muted" />
            <span className="text-[14px] font-bold text-ink-secondary">
              고급 · 초기 세팅
            </span>
          </span>
        </summary>

        <div className="space-y-t4 border-t border-surface-recessed bg-white px-4 py-4 md:rounded-b-3xl md:px-5">
          {/* 개인 API 키 + Google OAuth Client ID */}
          <UnifiedApiSettingsCard section="advanced" onToast={onToast} />

          {/* 보관소 · 폴더 구조 */}
          <div className="space-y-t3 border-t border-surface-recessed pt-4">
            <h4 className="text-[13px] font-bold text-ink-primary">
              보관소 · 폴더 구조
            </h4>

            {repositoryMode === 'google_direct' && (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-surface-subtle p-t3">
                <div className="flex min-w-0 items-center gap-t2">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      churchProxyReady ? 'text-[#00A870]' : 'text-ink-subtle'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-[12.5px] font-bold text-ink-primary">
                    등주교회 드라이브 서버 연동
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      churchProxyReady
                        ? 'bg-[#E6F9F1] text-[#007A52]'
                        : 'bg-surface-canvas text-ink-muted'
                    }`}
                  >
                    {churchProxyReady ? '활성' : '미연동'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={churchMasterBusy}
                  onClick={async () => {
                    setChurchMasterBusy(true);
                    try {
                      const res = await linkChurchMasterDriveAccount();
                      setChurchProxyReady(res.churchProxyReady);
                      onToast(
                        `${res.masterEmail} 서버 드라이브 연동이 완료되었습니다.`
                      );
                    } catch (err) {
                      onToast(
                        err instanceof Error
                          ? err.message
                          : '등주교회 드라이브 서버 연동에 실패했습니다.'
                      );
                    } finally {
                      setChurchMasterBusy(false);
                    }
                  }}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border disabled:opacity-50"
                >
                  {churchMasterBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {churchProxyReady ? '교회 계정 재연동' : '교회 계정 연동'}
                  </span>
                </button>
              </div>
            )}

            <div>
              <label
                htmlFor={`${idPrefix}-drive-root`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                루트 폴더명
              </label>
              <input
                id={`${idPrefix}-drive-root`}
                type="text"
                value={snapshot.workspace.driveRootFolderName ?? ''}
                placeholder="등주교회 청년부 행사 허브"
                onChange={(e) =>
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    workspace: {
                      ...prev.workspace,
                      driveRootFolderName: e.target.value,
                    },
                  }))
                }
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[13.5px]"
              />
            </div>

            {driveQuota && (
              <div className="rounded-2xl bg-surface-subtle p-t3">
                <div className="mb-t2 flex flex-wrap items-center justify-between gap-t2 text-[12px]">
                  <span className="min-w-0 truncate font-semibold text-ink-secondary">
                    {driveQuota.connectedEmail || '미연결'}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-ink-primary">
                    {formatFileSize(driveQuota.usedBytes)} /{' '}
                    {formatFileSize(driveQuota.limitBytes)}
                  </span>
                </div>
                <progress
                  max={100}
                  value={
                    driveQuota.limitBytes > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (driveQuota.usedBytes / driveQuota.limitBytes) * 100
                          )
                        )
                      : 0
                  }
                  aria-label="공용 Google Drive 용량"
                  className="tds-progress"
                />
              </div>
            )}

            {repositoryMode === 'google_direct' &&
              onConnectWorkspaceFolder &&
              (!isZeroShareActive || isChurchOwnerSession) && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = connectFolderInput.trim();
                  if (!trimmed) return;
                  setConnectFolderBusy(true);
                  try {
                    await onConnectWorkspaceFolder(trimmed);
                    setConnectFolderInput('');
                  } finally {
                    setConnectFolderBusy(false);
                  }
                }}
                className="flex flex-col gap-t2 sm:flex-row"
              >
                <input
                  type="text"
                  aria-label="다른 공유 Drive 폴더 URL 또는 ID"
                  value={connectFolderInput}
                  onChange={(e) => setConnectFolderInput(e.target.value)}
                  placeholder="다른 공유 Drive 폴더 URL 또는 ID"
                  className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                />
                <button
                  type="submit"
                  disabled={connectFolderBusy || !connectFolderInput.trim()}
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-40"
                >
                  {connectFolderBusy && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>공유 폴더 연결</span>
                </button>
              </form>
            )}

            {repositoryMode === 'google_direct' &&
              canManageFinance &&
              onEnsureFinanceVault && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = connectFinanceFolderInput.trim();
                  if (!trimmed) return;
                  setConnectFinanceFolderBusy(true);
                  try {
                    await onEnsureFinanceVault(trimmed);
                    setConnectFinanceFolderInput('');
                  } finally {
                    setConnectFinanceFolderBusy(false);
                  }
                }}
                className="flex flex-col gap-t2 sm:flex-row"
              >
                <input
                  ref={financeConnectInputRef}
                  type="text"
                  aria-label="기존 재정 Drive 폴더 URL 또는 ID"
                  value={connectFinanceFolderInput}
                  onChange={(e) => setConnectFinanceFolderInput(e.target.value)}
                  placeholder="기존 재정 폴더 URL 또는 ID 직접 연결"
                  className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                />
                <button
                  type="submit"
                  disabled={
                    connectFinanceFolderBusy ||
                    !connectFinanceFolderInput.trim()
                  }
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-40"
                >
                  {connectFinanceFolderBusy && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>재정 폴더 연결</span>
                </button>
              </form>
            )}
          </div>

          {/* 4단 표준 폴더 위계 */}
          <div className="space-y-t3 border-t border-surface-recessed pt-4">
            <div className="flex flex-wrap items-center justify-between gap-t2">
              <span className="inline-flex items-center gap-t2 text-[13px] font-bold text-ink-primary">
                <FolderTree className="h-4 w-4 text-brand-primary" />
                <span>보관소 폴더 구조</span>
              </span>
              {linkedSubfolderCount > 0 && (
                <span className="rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52] tabular-nums">
                  연결됨 {linkedSubfolderCount}/{accessibleSections.length}
                </span>
              )}
            </div>

            {termFolderUrl &&
              (!isZeroShareActive || isChurchOwnerSession ? (
                <a
                  href={termFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-3 py-2 font-mono text-[11.5px] text-ink-secondary hover:bg-brand-soft hover:text-brand-primary"
                >
                  <span className="truncate">
                    {rootFolderLabel} / {activeTerm.name} /
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                </a>
              ) : (
                <div className="flex min-w-0 items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-3 py-2 font-mono text-[11.5px] text-ink-secondary">
                  <span className="truncate">
                    {rootFolderLabel} / {activeTerm.name} /
                  </span>
                  <Lock
                    className="h-3.5 w-3.5 shrink-0 text-[#007A52]"
                    aria-hidden="true"
                  />
                </div>
              ))}

            <div className="grid grid-cols-1 gap-t2 sm:grid-cols-2 lg:grid-cols-4">
              {DRIVE_HIERARCHY_SECTIONS.map((sec) => {
                const folderRef =
                  hierarchyLinks?.[sec.code as DriveHierarchyFolderKey];
                const isFinanceRestricted = Boolean(sec.requiresFinanceAccess);
                if (isFinanceRestricted && !canManageFinance) {
                  return (
                    <div
                      key={sec.code}
                      className="rounded-xl border border-dashed border-line-strong bg-surface-subtle p-t3 text-[12px] text-ink-subtle"
                    >
                      <div className="flex items-center justify-between gap-t1">
                        <span className="font-bold">{sec.title}</span>
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                      </div>
                    </div>
                  );
                }
                if (
                  !isFinanceRestricted &&
                  isZeroShareActive &&
                  !isChurchOwnerSession
                ) {
                  const isTfSection = sec.code === '03_행사별_TF';
                  return (
                    <div
                      key={sec.code}
                      className="flex items-center justify-between gap-t2 rounded-xl border border-line bg-surface-subtle p-t3 text-[12px] font-bold text-ink-secondary"
                    >
                      <span className="truncate">{sec.title}</span>
                      {isTfSection ? (
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary">
                          TF별 공유
                        </span>
                      ) : (
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                          앱 전용
                        </span>
                      )}
                    </div>
                  );
                }
                const targetUrl = isFinanceRestricted
                  ? financeVaultUrl || folderRef?.url
                  : folderRef?.url || cloudStatus?.rootFolderUrl;
                return targetUrl ? (
                  <a
                    key={sec.code}
                    href={targetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-t1 rounded-xl border border-line bg-white p-2.5 text-[12px] font-bold text-ink-primary transition hover:border-brand-primary hover:text-brand-primary"
                  >
                    <span className="truncate">{sec.title}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                  </a>
                ) : (
                  <div
                    key={sec.code}
                    className="rounded-xl border border-line bg-surface-subtle p-t3 text-[12px] font-bold text-ink-secondary"
                  >
                    {sec.title}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 마스터 시트 8탭 상세 현황 */}
          <div className="space-y-t3 border-t border-surface-recessed pt-4">
            <h4 className="text-[13px] font-bold text-ink-primary">
              마스터 시트 탭별 행 수 ({MASTER_SHEET_TABS.length}탭)
            </h4>
            <div className="grid grid-cols-2 gap-t2 sm:grid-cols-4">
              {MASTER_SHEET_TABS.map((tab) => {
                const rows = masterSheetTables[tab.name] || [];
                const dataRowCount = Math.max(0, rows.length - 1);
                return (
                  <div
                    key={tab.id}
                    className="flex min-w-0 items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-2.5 py-2"
                  >
                    <span className="truncate text-[11.5px] font-semibold text-ink-secondary">
                      {tab.name}
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary tabular-nums">
                      {dataRowCount}행
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
};
