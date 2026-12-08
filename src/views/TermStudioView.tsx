import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CalendarRange,
  Check,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Share2,
  Shield,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  COLOR_TOKENS,
  ColorToken,
  DriveQuotaInfo,
  EventTemplate,
  FiscalTerm,
  Member,
  MemberStandingRole,
  PhaseDef,
  StandingRoleDef,
  TemplateTaskDef,
  TfRoleDef,
} from '../types/domain';
import { formatFileSize } from '../utils/fileFormatters';
import { createId } from '../utils/scheduleEngine';
import { formatRelativeOffset } from '../utils/temporalBridge';
import { removeMembersFromSnapshot } from '../utils/rotationEngine';
import {
  buildMasterSheetTables,
  downloadMasterWorkbookFile,
  DRIVE_HIERARCHY_SECTIONS,
  MASTER_SHEET_TABS,
} from '../utils/sheetsSyncEngine';
import { ROLE_TERMS } from '../constants/terminology';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  CloudWorkspaceStatus,
  DriveHierarchyFolderKey,
  RepositoryMode,
} from '../repositories/DataRepository';
import {
  buildWorkspaceShareUrl,
  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
} from '../utils/appEdition';
import { getMemberEffectiveCapabilities } from '../utils/permissions';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import { StandingRoleTagPicker } from '../components/StandingRoleTagPicker';
import { UnifiedApiSettingsCard } from '../components/UnifiedApiSettingsCard';
import { useUnifiedApiConfig } from '../utils/unifiedApiConfig';
import {
  ColorTokenPicker,
  EmptyStateCard,
  MemberAvatar,
  ResponsiveTabStrip,
  RolePill,
  TdsSwitch,
} from '../components/UiPrimitives';

interface TermStudioViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMemberId: string;
  canManageTerm: boolean;
  canManageFinance?: boolean;
  driveQuota: DriveQuotaInfo | null;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onCreateNewTerm: (params: {
    name: string;
    startDate: string;
    endDate: string;
    advisoryTfCount: number;
    cloneFromTermId?: string;
  }) => void;
  onSwitchTerm: (termId: string) => void;
  onSyncMasterSheet: (direction: 'push' | 'pull') => Promise<void>;
  onOpenOrgChart?: () => void;
  onToast: (message: string) => void;
  repositoryMode?: RepositoryMode;
  cloudStatus?: CloudWorkspaceStatus | null;
  onSyncCloudNow?: () => Promise<void>;
  onReconnectGoogle?: () => Promise<void>;
  onShareWorkspaceDriveFolder?: () => Promise<void>;
  onEnsureFinanceVault?: (
    folderIdOrUrl?: string
  ) => Promise<{ folderId: string; folderUrl: string } | null>;
  onSyncFinanceFolderPermissions?: (revokeUnlisted?: boolean) => Promise<void>;
  onConnectWorkspaceFolder?: (folderIdOrUrl: string) => Promise<void>;
  onSignOutGoogle?: () => Promise<void>;
  accessRequests?: AccessRequestItem[];
  pendingAccessCount?: number;
  accessRequestsLoading?: boolean;
  onRefreshAccessRequests?: () => Promise<void>;
  onApproveAccessRequests?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onRejectAccessRequests?: (emails: string[]) => Promise<void>;
  onRemoveAccessRequests?: (emails: string[]) => Promise<void>;
  /** IA v2.1 운영 탭 내부 임베드 모드 ('members': 멤버·직책·TF역할 / 'term': 회기·연동·단계·템플릿) */
  embeddedGroup?: 'members' | 'term';
}

type StudioSection = 'standing' | 'tf_template' | 'members' | 'term';
type TemplateSubFilter = 'all' | 'tf_roles' | 'phases' | 'templates';

const PermissionTag: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4E5968] ring-1 ring-[#E5E8EB]">
    {children}
  </span>
);

function formatCompactRequestTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface AccessApprovalQueueCardProps {
  activeTermId: string;
  requests: AccessRequestItem[];
  pendingCount: number;
  loading: boolean;
  standingRoles: StandingRoleDef[];
  members: Member[];
  memberStandingRoles: MemberStandingRole[];
  onEditMember?: (member: Member) => void;
  onRefresh?: () => Promise<void>;
  onApprove?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onReject?: (emails: string[]) => Promise<void>;
  onRemove?: (emails: string[]) => Promise<void>;
}

const AccessApprovalQueueCard: React.FC<AccessApprovalQueueCardProps> = ({
  activeTermId,
  requests,
  pendingCount,
  loading,
  standingRoles,
  members,
  memberStandingRoles,
  onEditMember,
  onRefresh,
  onApprove,
  onReject,
  onRemove,
}) => {
  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );
  const historyRequests = useMemo(
    () => requests.filter((r) => r.status !== 'pending'),
    [requests]
  );

  const memberByEmail = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) {
      const normalized = m.email.trim().toLowerCase();
      if (normalized) map.set(normalized, m);
    }
    return map;
  }, [members]);

  const standingRoleById = useMemo(
    () => new Map(standingRoles.map((r) => [r.id, r])),
    [standingRoles]
  );

  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [roleIdsByEmail, setRoleIdsByEmail] = useState<Record<string, string[]>>({});
  const [approveBusy, setApproveBusy] = useState(false);
  const [rejectBusy, setRejectBusy] = useState(false);
  const [removingEmail, setRemovingEmail] = useState<string | null>(null);

  useEffect(() => {
    const validSet = new Set(pendingRequests.map((r) => r.email));
    setSelectedEmails((prev) => prev.filter((email) => validSet.has(email)));
  }, [pendingRequests]);

  useEffect(() => {
    const validRoleIds = new Set(standingRoles.map((r) => r.id));
    setRoleIdsByEmail((prev) => {
      const next: Record<string, string[]> = {};
      let changed = false;
      for (const [email, ids] of Object.entries(prev)) {
        const filtered = ids.filter((id) => validRoleIds.has(id));
        if (filtered.length !== ids.length) changed = true;
        if (filtered.length > 0) next[email] = filtered;
      }
      return changed ? next : prev;
    });
  }, [standingRoles, activeTermId]);

  const effectivePending = Math.max(pendingCount, pendingRequests.length);
  const allSelected =
    pendingRequests.length > 0 && selectedEmails.length === pendingRequests.length;

  const toggleEmail = (email: string) => {
    setSelectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelectedEmails([]);
    } else {
      setSelectedEmails(pendingRequests.map((r) => r.email));
    }
  };

  const handleApproveSelected = async () => {
    if (!onApprove || selectedEmails.length === 0) return;
    const selectedSet = new Set(selectedEmails);
    const items: ApproveAccessRequestInput[] = pendingRequests
      .filter((r) => selectedSet.has(r.email))
      .map((r) => ({
        email: r.email,
        name: r.name,
        standingRoleIds: roleIdsByEmail[r.email] || [],
        termId: activeTermId,
      }));
    if (items.length === 0) return;

    setApproveBusy(true);
    try {
      await onApprove(items);
      setSelectedEmails([]);
      setRoleIdsByEmail((prev) => {
        const next = { ...prev };
        for (const item of items) delete next[item.email];
        return next;
      });
    } finally {
      setApproveBusy(false);
    }
  };

  const handleRejectSelected = async () => {
    if (!onReject || selectedEmails.length === 0) return;
    setRejectBusy(true);
    try {
      await onReject(selectedEmails);
      setSelectedEmails([]);
    } finally {
      setRejectBusy(false);
    }
  };

  return (
    <section
      className={`@container space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:p-5 ${
        effectivePending > 0
          ? 'md:border-[#FDE68A] md:bg-[#FFFEFA]'
          : 'md:border-[#E5E8EB]'
      }`}
    >
      {/* 헤더 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-[min(100%,11rem)] flex-1 flex-wrap items-center gap-2">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              effectivePending > 0
                ? 'bg-[#FEF3C7] text-[#B45309]'
                : 'bg-[#F2F4F6] text-[#4E5968]'
            }`}
          >
            <UserCheck className="h-[18px] w-[18px]" />
          </div>
          <h3 className="text-ko-wrap text-[15.5px] font-bold text-[#191F28]">
            접근 승인 대기
          </h3>
          <RolePill
            label={effectivePending > 0 ? `대기 ${effectivePending}명` : '0명'}
            colorToken={effectivePending > 0 ? 'amber' : 'slate'}
            prefixDot={effectivePending > 0}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {pendingRequests.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
            >
              {allSelected ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
              ) : (
                <Square className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
              )}
              <span>{allSelected ? '선택 해제' : '전체 선택'}</span>
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void onRefresh()}
              aria-label="접근 요청 새로고침"
              className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* 대기 리스트 / 빈 상태 */}
      {pendingRequests.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-[#E5E8EB] bg-[#FAFBFD] px-3.5 py-2.5">
          <span className="text-[12.5px] font-medium text-[#8B95A1]">
            대기 중인 로그인 요청 없음
          </span>
          {onRefresh && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void onRefresh()}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] ring-1 ring-[#E5E8EB] transition hover:bg-[#F2F4F6] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 shrink-0 ${loading ? 'animate-spin' : ''}`}
              />
              <span>새로고침</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#E5E8EB] bg-white">
            {pendingRequests.map((req) => {
              const checked = selectedEmails.includes(req.email);
              const displayName = req.name?.trim() || req.email.split('@')[0];
              const reqTime = formatCompactRequestTime(req.requestedAt);

              return (
                <div
                  key={req.email}
                  className={`@container space-y-2.5 px-3 py-3 transition sm:px-3.5 ${
                    checked ? 'bg-[#F5F9FF]' : 'bg-white'
                  }`}
                >
                  <label className="flex min-w-0 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleEmail(req.email)}
                      aria-label={`${displayName} 접근 승인 선택`}
                      className="h-4 w-4 shrink-0 rounded accent-[#3182F6]"
                    />
                    {req.picture ? (
                      <img
                        src={req.picture}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-[#E5E8EB]"
                      />
                    ) : (
                      <MemberAvatar
                        name={displayName}
                        colorToken="blue"
                        size="sm"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className="shrink-0 whitespace-nowrap text-[13.5px] font-bold text-[#191F28]">
                          {displayName}
                        </span>
                        {reqTime && (
                          <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[#8B95A1] tabular-nums">
                            {reqTime}
                          </span>
                        )}
                      </div>
                      <p
                        title={req.email}
                        className="truncate text-[12px] text-[#6B7684]"
                      >
                        {req.email}
                      </p>
                    </div>
                  </label>

                  <div className="pl-6">
                    <StandingRoleTagPicker
                      compact
                      standingRoles={standingRoles}
                      selectedRoleIds={roleIdsByEmail[req.email] || []}
                      onChange={(nextRoleIds) =>
                        setRoleIdsByEmail((prev) => ({
                          ...prev,
                          [req.email]: nextRoleIds,
                        }))
                      }
                      ariaLabel={`${displayName} 승인 시 직책 태그`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* 하단 일괄 액션 바 */}
          <div className="@container flex flex-wrap items-center gap-2">
            {onApprove && (
              <button
                type="button"
                disabled={selectedEmails.length === 0 || approveBusy || rejectBusy}
                onClick={() => void handleApproveSelected()}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white tabular-nums transition hover:bg-[#1B64DA] disabled:cursor-not-allowed disabled:bg-[#B0B8C1] @min-[380px]:flex-none"
              >
                {approveBusy ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <UserCheck className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>선택 {selectedEmails.length}명 접근 권한 부여</span>
              </button>
            )}
            {onReject && (
              <button
                type="button"
                disabled={selectedEmails.length === 0 || approveBusy || rejectBusy}
                onClick={() => void handleRejectSelected()}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#FFF0F1] px-3.5 py-2 text-[12.5px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {rejectBusy && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                )}
                <span>선택 거절</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 최근 처리 이력 (approved / rejected) */}
      {historyRequests.length > 0 && (
        <details className="tds-details rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3.5 py-2.5">
          <summary className="cursor-pointer text-[12px] font-bold text-[#4E5968] tabular-nums">
            처리 이력 {historyRequests.length}건
          </summary>
          <div className="mt-2 divide-y divide-[#E5E8EB]/60">
            {historyRequests.map((req) => {
              const displayName = req.name?.trim() || req.email.split('@')[0];
              const reviewedTime = formatCompactRequestTime(
                req.reviewedAt || req.lastSeenAt
              );
              const matchedMember =
                req.status === 'approved'
                  ? memberByEmail.get(req.email.trim().toLowerCase())
                  : undefined;
              const matchedRoles = matchedMember
                ? memberStandingRoles
                    .filter(
                      (msr) =>
                        msr.termId === activeTermId &&
                        msr.memberId === matchedMember.id
                    )
                    .map((msr) => standingRoleById.get(msr.standingRoleId))
                    .filter((r): r is StandingRoleDef => Boolean(r))
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                : [];

              return (
                <div
                  key={req.email}
                  className="flex items-center justify-between gap-2 py-2 first:pt-1 last:pb-0"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
                    <RolePill
                      label={req.status === 'approved' ? '승인됨' : '거절됨'}
                      colorToken={req.status === 'approved' ? 'emerald' : 'rose'}
                    />
                    <span className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-[#191F28]">
                      {matchedMember?.name || displayName}
                    </span>
                    {matchedMember &&
                      (matchedRoles.length > 0 ? (
                        matchedRoles.map((role) => (
                          <RolePill
                            key={role.id}
                            label={role.name}
                            colorToken={role.colorToken}
                            prefixDot
                          />
                        ))
                      ) : (
                        <RolePill label="리더" colorToken="slate" />
                      ))}
                    <span
                      title={req.email}
                      className="min-w-0 truncate text-[11.5px] text-[#6B7684]"
                    >
                      {req.email}
                    </span>
                    {reviewedTime && (
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-[#8B95A1] tabular-nums">
                        {reviewedTime}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {matchedMember && onEditMember && (
                      <button
                        type="button"
                        onClick={() => onEditMember(matchedMember)}
                        aria-label={`${matchedMember.name} 직책 및 정보 편집`}
                        className="ui-target-btn shrink-0 rounded-lg p-1 text-[#6B7684] transition hover:bg-[#E5E8EB] hover:text-[#191F28]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onRemove && (
                      <button
                        type="button"
                        disabled={removingEmail === req.email}
                        onClick={async () => {
                          setRemovingEmail(req.email);
                          try {
                            await onRemove([req.email]);
                          } finally {
                            setRemovingEmail(null);
                          }
                        }}
                        aria-label={`${displayName} 처리 이력 삭제`}
                        className="ui-target-btn shrink-0 rounded-lg p-1 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
};

export const TermStudioView: React.FC<TermStudioViewProps> = ({
  snapshot,
  activeTerm,
  currentMemberId,
  canManageTerm,
  canManageFinance = false,
  driveQuota,
  onUpdateSnapshot,
  onCreateNewTerm,
  onSwitchTerm,
  onSyncMasterSheet,
  onOpenOrgChart,
  onToast,
  repositoryMode,
  cloudStatus,
  onSyncCloudNow,
  onReconnectGoogle,
  onShareWorkspaceDriveFolder,
  onEnsureFinanceVault,
  onSyncFinanceFolderPermissions,
  onConnectWorkspaceFolder,
  onSignOutGoogle,
  accessRequests = [],
  pendingAccessCount,
  accessRequestsLoading = false,
  onRefreshAccessRequests,
  onApproveAccessRequests,
  onRejectAccessRequests,
  onRemoveAccessRequests,
  embeddedGroup,
}) => {
  const idPrefix = useId();
  const newTermFormId = `${idPrefix}-new-term-form`;
  const memberEditFormId = `${idPrefix}-member-edit-form`;
  const [section, setSection] = useState<StudioSection>(() =>
    embeddedGroup === 'members'
      ? 'members'
      : embeddedGroup === 'term'
      ? 'term'
      : 'standing'
  );
  const [embeddedMemberSub, setEmbeddedMemberSub] = useState<
    'members' | 'standing' | 'tf_roles'
  >('members');
  const [embeddedTermSub, setEmbeddedTermSub] = useState<
    'term' | 'phases' | 'templates'
  >('term');
  const [unifiedApi] = useUnifiedApiConfig();
  const [sheetSyncing, setSheetSyncing] = useState<'push' | 'pull' | null>(null);
  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [shareDriveBusy, setShareDriveBusy] = useState(false);
  const [financeVaultBusy, setFinanceVaultBusy] = useState(false);
  const [financeSyncBusy, setFinanceSyncBusy] = useState(false);
  const [connectFinanceFolderInput, setConnectFinanceFolderInput] = useState('');
  const [connectFinanceFolderBusy, setConnectFinanceFolderBusy] = useState(false);
  const [reconnectBusy, setReconnectBusy] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [connectFolderBusy, setConnectFolderBusy] = useState(false);
  const [connectFolderInput, setConnectFolderInput] = useState('');
  const [appUrlCopied, setAppUrlCopied] = useState(false);
  const appUrlCopiedTimerRef = useRef<number | null>(null);
  const [driveHierarchyOpen, setDriveHierarchyOpen] = useState(
    () => repositoryMode === 'google_direct'
  );

  useEffect(() => {
    setDriveHierarchyOpen(repositoryMode === 'google_direct');
  }, [repositoryMode]);

  const effectivePendingAccessCount = useMemo(() => {
    const fromList = accessRequests.filter((r) => r.status === 'pending').length;
    return Math.max(pendingAccessCount ?? 0, fromList);
  }, [accessRequests, pendingAccessCount]);
  const [inviteLinkCopied, setInviteLinkCopied] = useState(false);
  const inviteCopiedTimerRef = useRef<number | null>(null);
  const [templateSubFilter, setTemplateSubFilter] =
    useState<TemplateSubFilter>('all');

  useEffect(() => {
    return () => {
      if (inviteCopiedTimerRef.current !== null) {
        window.clearTimeout(inviteCopiedTimerRef.current);
      }
      if (appUrlCopiedTimerRef.current !== null) {
        window.clearTimeout(appUrlCopiedTimerRef.current);
      }
    };
  }, []);

  const validShareEmailCount = useMemo(() => {
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const unique = new Set(
      snapshot.members
        .map((m) => m.email.trim().toLowerCase())
        .filter((email) => emailPattern.test(email))
    );
    return unique.size;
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
    const unique = new Set(
      financeAuthorizedMembers
        .map((m) => m.email.trim().toLowerCase())
        .filter((email) => emailPattern.test(email))
    );
    return unique.size;
  }, [financeAuthorizedMembers]);

  const masterSheetTables = useMemo(
    () => buildMasterSheetTables(snapshot, activeTerm),
    [snapshot, activeTerm]
  );

  // 새 회기 생성 모달
  const [newTermOpen, setNewTermOpen] = useState(false);
  const [ntName, setNtName] = useState('');
  const [ntStart, setNtStart] = useState('2028-01-01');
  const [ntEnd, setNtEnd] = useState('2028-12-31');
  const [ntAdvisory, setNtAdvisory] = useState(2);
  const [ntCloneId, setNtCloneId] = useState<string>(activeTerm.id);

  // 임원 직책 추가/편집 모달
  const [editingSr, setEditingSr] = useState<StandingRoleDef | null>(null);
  const [srModalOpen, setSrModalOpen] = useState(false);

  // TF 역할 추가/편집 모달
  const [editingTfRole, setEditingTfRole] = useState<TfRoleDef | null>(null);
  const [tfRoleModalOpen, setTfRoleModalOpen] = useState(false);

  // 단계 추가 입력
  const [newPhaseName, setNewPhaseName] = useState('');
  const [newPhaseColor, setNewPhaseColor] = useState<ColorToken>('blue');

  // 템플릿 선택 & 항목 추가
  const termTemplates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    termTemplates[0]?.id || ''
  );
  const [newTplName, setNewTplName] = useState('');

  // 멤버·초대코드 입력 및 편집·안전 삭제 모달
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRoleIds, setNewMemberRoleIds] = useState<string[]>([]);
  const [newInviteCode, setNewInviteCode] = useState('');
  const [newInviteLabel, setNewInviteLabel] = useState('');
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [editingMemberRoleIds, setEditingMemberRoleIds] = useState<string[]>([]);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);
  const [deleteConfirmMembers, setDeleteConfirmMembers] = useState<Member[]>([]);

  useEffect(() => {
    setNewMemberRoleIds([]);
  }, [activeTerm.id]);

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const standingRoleById = useMemo(
    () => new Map(standingRoles.map((r) => [r.id, r])),
    [standingRoles]
  );

  const getMemberTermStandingRoles = (memberId: string): StandingRoleDef[] =>
    snapshot.memberStandingRoles
      .filter((msr) => msr.termId === activeTerm.id && msr.memberId === memberId)
      .map((msr) => standingRoleById.get(msr.standingRoleId))
      .filter((r): r is StandingRoleDef => Boolean(r))
      .sort((a, b) => a.sortOrder - b.sortOrder);

  const openMemberEditModal = (member: Member) => {
    setEditingMember({ ...member });
    setEditingMemberRoleIds(
      getMemberTermStandingRoles(member.id).map((role) => role.id)
    );
    setMemberModalOpen(true);
  };

  const isEditingRoleDeselectBlocked = (role: StandingRoleDef): boolean => {
    if (!editingMember || !role.capabilities.canManageTerm) return false;
    const adminRoleIdSet = new Set(
      standingRoles
        .filter((r) => r.capabilities.canManageTerm)
        .map((r) => r.id)
    );
    const hasOtherTermManager = snapshot.memberStandingRoles.some(
      (msr) =>
        msr.termId === activeTerm.id &&
        msr.memberId !== editingMember.id &&
        adminRoleIdSet.has(msr.standingRoleId)
    );
    if (hasOtherTermManager) return false;
    const remainingEditingAdminRoles = editingMemberRoleIds.filter((id) =>
      adminRoleIdSet.has(id)
    );
    return remainingEditingAdminRoles.length <= 1;
  };

  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  const phases = useMemo(
    () =>
      snapshot.phases
        .filter((p) => p.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.phases, activeTerm.id]
  );

  const activeTemplate =
    termTemplates.find((t) => t.id === selectedTemplateId) || termTemplates[0] || null;

  if (!canManageTerm) {
    return (
      <section className="rounded-3xl border border-[#E5E8EB] bg-white px-6 py-10 text-center">
        <Shield className="mx-auto h-8 w-8 text-[#8B95A1]" />
        <h2 className="text-ko-wrap mt-3 text-[16px] font-bold text-[#191F28]">
          구조 편집 권한이 있는 임원 전용 메뉴입니다
        </h2>
      </section>
    );
  }

  const openNewStandingRole = () => {
    setEditingSr({
      id: '',
      termId: activeTerm.id,
      name: '',
      description: '',
      colorToken: COLOR_TOKENS[standingRoles.length % COLOR_TOKENS.length],
      sortOrder: standingRoles.length + 1,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: false,
      },
    });
    setSrModalOpen(true);
  };

  const saveStandingRole = () => {
    if (!editingSr || !editingSr.name.trim()) return;
    onUpdateSnapshot((prev) => {
      if (editingSr.id) {
        return {
          ...prev,
          standingRoles: prev.standingRoles.map((r) =>
            r.id === editingSr.id ? { ...editingSr, name: editingSr.name.trim() } : r
          ),
        };
      }
      const created: StandingRoleDef = {
        ...editingSr,
        id: createId('sr'),
        name: editingSr.name.trim(),
      };
      return { ...prev, standingRoles: [...prev.standingRoles, created] };
    });
    setSrModalOpen(false);
    onToast('임원 직책 설정을 저장했습니다.');
  };

  const toggleMemberStandingRole = (memberId: string, standingRoleId: string) => {
    onUpdateSnapshot((prev) => {
      const exists = prev.memberStandingRoles.find(
        (msr) =>
          msr.termId === activeTerm.id &&
          msr.memberId === memberId &&
          msr.standingRoleId === standingRoleId
      );
      if (exists) {
        return {
          ...prev,
          memberStandingRoles: prev.memberStandingRoles.filter(
            (msr) => msr.id !== exists.id
          ),
        };
      }
      return {
        ...prev,
        memberStandingRoles: [
          ...prev.memberStandingRoles,
          {
            id: createId('msr'),
            termId: activeTerm.id,
            memberId,
            standingRoleId,
          },
        ],
      };
    });
  };

  const openNewTfRole = () => {
    setEditingTfRole({
      id: '',
      termId: activeTerm.id,
      name: '',
      description: '',
      colorToken: COLOR_TOKENS[tfRoles.length % COLOR_TOKENS.length],
      sortOrder: tfRoles.length + 1,
      capabilities: {
        canManageEventTasks: false,
        canSendTfReminders: false,
      },
    });
    setTfRoleModalOpen(true);
  };

  const saveTfRole = () => {
    if (!editingTfRole || !editingTfRole.name.trim()) return;
    onUpdateSnapshot((prev) => {
      if (editingTfRole.id) {
        return {
          ...prev,
          tfRoles: prev.tfRoles.map((r) =>
            r.id === editingTfRole.id
              ? { ...editingTfRole, name: editingTfRole.name.trim() }
              : r
          ),
        };
      }
      const created: TfRoleDef = {
        ...editingTfRole,
        id: createId('tfr'),
        name: editingTfRole.name.trim(),
      };
      return { ...prev, tfRoles: [...prev.tfRoles, created] };
    });
    setTfRoleModalOpen(false);
    onToast('TF 세부 역할을 저장했습니다.');
  };

  const movePhase = (phaseId: string, direction: -1 | 1) => {
    const idx = phases.findIndex((p) => p.id === phaseId);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= phases.length) return;
    const reordered = [...phases];
    const temp = reordered[idx];
    reordered[idx] = reordered[swapIdx];
    reordered[swapIdx] = temp;
    const orderMap = new Map(reordered.map((p, i) => [p.id, i + 1]));
    onUpdateSnapshot((prev) => ({
      ...prev,
      phases: prev.phases.map((p) =>
        orderMap.has(p.id) ? { ...p, sortOrder: orderMap.get(p.id)! } : p
      ),
    }));
  };

  const addTemplateTask = (template: EventTemplate) => {
    const nextTask: TemplateTaskDef = {
      id: createId('tplt'),
      phaseId: phases[0]?.id || '',
      title: '새 표준 준비 업무',
      description: '',
      ownerKind: standingRoles[0] ? 'STANDING_ROLE' : 'TF_ROLE',
      targetStandingRoleId: standingRoles[0]?.id,
      targetTfRoleId: standingRoles[0] ? undefined : tfRoles[0]?.id,
      offsetDaysFromEvent: -14,
      requiresHandoff: Boolean(standingRoles[0]),
      defaultChecklist: [],
      defaultRules: [
        {
          triggerKind: 'BEFORE_DUE',
          offsetDays: -3,
          sendTimeKst: '09:00',
          recipientMode: 'TASK_OWNER',
        },
      ],
    };
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === template.id
          ? { ...tpl, tasks: [...tpl.tasks, nextTask] }
          : tpl
      ),
    }));
  };

  const updateTemplateTask = (
    templateId: string,
    taskId: string,
    patch: Partial<TemplateTaskDef>
  ) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === templateId
          ? {
              ...tpl,
              tasks: tpl.tasks.map((t) =>
                t.id === taskId ? { ...t, ...patch } : t
              ),
            }
          : tpl
      ),
    }));
  };

  const deleteTemplateTask = (templateId: string, taskId: string) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === templateId
          ? { ...tpl, tasks: tpl.tasks.filter((t) => t.id !== taskId) }
          : tpl
      ),
    }));
  };

  const studioTabs = [
    {
      key: 'standing' as const,
      label: ROLE_TERMS.standing,
      shortLabel: ROLE_TERMS.standing,
      metric: `${standingRoles.length}개`,
      Icon: Shield,
    },
    {
      key: 'tf_template' as const,
      label: '역할·업무',
      shortLabel: '역할·업무',
      metric: `플레이북 ${termTemplates.length}종`,
      Icon: Layers,
    },
    {
      key: 'members' as const,
      label: '멤버·초대',
      shortLabel: '멤버',
      metric:
        effectivePendingAccessCount > 0
          ? `대기 ${effectivePendingAccessCount}명`
          : `${snapshot.members.length}명`,
      badgeCount:
        effectivePendingAccessCount > 0 ? effectivePendingAccessCount : undefined,
      highlightMetric: effectivePendingAccessCount > 0,
      Icon: KeyRound,
    },
    {
      key: 'term' as const,
      label: '연동·설정',
      shortLabel: '연동·설정',
      metric:
        repositoryMode === 'google_direct'
          ? cloudStatus?.syncState === 'needs_auth'
            ? '재연결 필요'
            : cloudStatus?.syncState === 'syncing'
            ? '저장 중'
            : 'Google 연결'
          : unifiedApi.aiAccessCode ||
            unifiedApi.geminiApiKey ||
            unifiedApi.googleClientId
          ? 'API 연동됨'
          : `${snapshot.terms.length}개 회기`,
      Icon: CalendarRange,
    },
  ] as const;

  const templateFilterChips: Array<{
    id: TemplateSubFilter;
    label: string;
    count?: number;
  }> = [
    { id: 'all', label: '전체' },
    { id: 'tf_roles', label: 'TF 역할', count: tfRoles.length },
    { id: 'phases', label: '업무 단계', count: phases.length },
    { id: 'templates', label: '행사 템플릿', count: termTemplates.length },
  ];

  const effectiveSection: StudioSection =
    embeddedGroup === 'members'
      ? embeddedMemberSub === 'tf_roles'
        ? 'tf_template'
        : embeddedMemberSub
      : embeddedGroup === 'term'
      ? embeddedTermSub === 'term'
        ? 'term'
        : 'tf_template'
      : section;

  const effectiveTemplateFilter: TemplateSubFilter =
    embeddedGroup === 'members'
      ? 'tf_roles'
      : embeddedGroup === 'term'
      ? embeddedTermSub === 'phases'
        ? 'phases'
        : 'templates'
      : templateSubFilter;

  return (
    <div className="@container space-y-2 md:space-y-4">
      {embeddedGroup === 'members' ? (
        <div className="bg-white px-4 py-2.5 md:rounded-2xl md:border md:border-[#E5E8EB]">
          <ResponsiveTabStrip
            variant="pill"
            ariaLabel="멤버 및 직책 관리"
            value={embeddedMemberSub}
            onChange={setEmbeddedMemberSub}
            items={[
              {
                id: 'members',
                label: '멤버 · 가입 승인',
                shortLabel: '멤버',
                count:
                  effectivePendingAccessCount > 0
                    ? effectivePendingAccessCount
                    : snapshot.members.length,
              },
              {
                id: 'standing',
                label: ROLE_TERMS.standingPosition,
                shortLabel: ROLE_TERMS.standing,
                count: standingRoles.length,
              },
              {
                id: 'tf_roles',
                label: 'TF 역할',
                count: tfRoles.length,
              },
            ]}
          />
        </div>
      ) : embeddedGroup === 'term' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-2.5 md:rounded-2xl md:border md:border-[#E5E8EB]">
          <ResponsiveTabStrip
            variant="pill"
            ariaLabel="회기 및 템플릿 설정"
            value={embeddedTermSub}
            onChange={setEmbeddedTermSub}
            items={[
              { id: 'term', label: '회기 · 연동', shortLabel: '회기·연동' },
              { id: 'phases', label: '업무 단계', count: phases.length },
              { id: 'templates', label: '행사 템플릿', count: termTemplates.length },
            ]}
          />
          <button
            type="button"
            onClick={() => {
              setNtName(`${new Date().getFullYear() + 1} 회기`);
              setNtCloneId(activeTerm.id);
              setNewTermOpen(true);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#333D4B]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>새 회기</span>
          </button>
        </div>
      ) : (
        <>
          {/* 모바일: ResponsiveTabStrip 4탭 (오버플로우 원천 차단) */}
          <div className="md:hidden">
            <ResponsiveTabStrip
              variant="underline"
              equalWidth
              ariaLabel="맞춤 설정 카테고리"
              value={section}
              onChange={setSection}
              items={studioTabs.map((t) => ({
                id: t.key,
                label: t.label,
                shortLabel: t.shortLabel,
                count: 'badgeCount' in t ? t.badgeCount : undefined,
              }))}
            />
          </div>

          {/* 데스크톱: 회기 구조 설정 헤더 + 4종 요약 탭 */}
          <section className="hidden space-y-4 rounded-3xl border border-[#E5E8EB] bg-white p-5 md:block">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-ko-wrap min-w-0 text-[20px] font-extrabold tracking-tight text-[#191F28]">
                {activeTerm.name} 맞춤 설정
              </h2>

              <button
                type="button"
                onClick={() => {
                  setNtName(`${new Date().getFullYear() + 1} 회기`);
                  setNtCloneId(activeTerm.id);
                  setNewTermOpen(true);
                }}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#191F28] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>새 회기</span>
              </button>
            </div>

            {/* 4개 설정 카테고리 요약 탭 (컨테이너 기반 2→4열) */}
            <div className="grid grid-cols-2 gap-2.5 border-t border-[#F2F4F6] pt-4 @min-[640px]:grid-cols-4">
              {studioTabs.map((tab) => {
                const { key, label, metric, Icon } = tab;
                const active = section === key;
                const isAlertMetric =
                  'highlightMetric' in tab && Boolean(tab.highlightMetric);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSection(key)}
                    aria-pressed={active}
                    className={`flex min-w-0 flex-col rounded-2xl border px-3.5 py-3 text-left transition ${
                      active
                        ? 'border-[#3182F6] bg-[#F4F8FF]'
                        : isAlertMetric
                        ? 'border-[#FDE68A] bg-[#FFFDF5] hover:border-[#F59E0B]'
                        : 'border-[#E5E8EB] bg-white hover:border-[#D1D6DB] hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active
                            ? 'text-[#3182F6]'
                            : isAlertMetric
                            ? 'text-[#D97706]'
                            : 'text-[#8B95A1]'
                        }`}
                      />
                      <span
                        className={`shrink-0 whitespace-nowrap text-[11px] font-bold tabular-nums ${
                          isAlertMetric
                            ? 'rounded-full bg-[#FEF3C7] px-1.5 py-0.5 text-[#B45309]'
                            : active
                            ? 'text-[#1B64DA]'
                            : 'text-[#8B95A1]'
                        }`}
                      >
                        {metric}
                      </span>
                    </div>
                    <span
                      className={`mt-2 w-full truncate whitespace-nowrap text-[13.5px] font-bold tracking-tight ${
                        active ? 'text-[#1B64DA]' : 'text-[#191F28]'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </>
      )}

      {/* 1. 임원 직책 & 권한 + 멤버 매핑 */}
      {effectiveSection === 'standing' && (
        <section className="space-y-3 bg-white px-4 py-4 md:space-y-4 md:bg-transparent md:p-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-ko-wrap text-[15.5px] font-bold text-[#191F28] tabular-nums md:text-[16px]">
              {ROLE_TERMS.standingPosition} ({standingRoles.length})
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenOrgChart && (
                <button
                  type="button"
                  onClick={onOpenOrgChart}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#DBEAFE] bg-[#F5F9FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#E8F3FF]"
                >
                  <span>조직도</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}
              <button
                type="button"
                onClick={openNewStandingRole}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] md:rounded-2xl md:px-3.5 md:py-2 md:text-[13px]"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>{ROLE_TERMS.standing} 추가</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-1 md:gap-3.5 md:divide-y-0 @min-[620px]:grid-cols-2">
            {standingRoles.map((role) => {
              const assignedMembers = snapshot.memberStandingRoles
                .filter(
                  (msr) =>
                    msr.termId === activeTerm.id && msr.standingRoleId === role.id
                )
                .map((msr) =>
                  snapshot.members.find((m) => m.id === msr.memberId)
                )
                .filter((m): m is Member => Boolean(m));

              const capLabels = [
                role.capabilities.isPrimaryTfContact && 'TF 대표 창구',
                role.capabilities.canManageTerm && '구조 편집',
                role.capabilities.canManageAllEvents && '전 행사 관리',
                role.capabilities.canReceiveHandoff && '지원 요청 수신',
                role.capabilities.canSendReminders && '전역 알림',
                role.capabilities.canManageFinance && '회계·사역비',
              ].filter((x): x is string => Boolean(x));

              return (
                <article
                  key={role.id}
                  className="min-w-0 py-4 first:pt-1 last:pb-0 md:rounded-3xl md:border md:border-[#E5E8EB] md:bg-white md:p-5 md:first:pt-5 md:last:pb-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <RolePill
                        label={role.name}
                        colorToken={role.colorToken}
                        size="sm"
                        prefixDot
                      />
                      {role.description.trim() && (
                        <p className="text-ko-wrap mt-2 text-[13px] leading-relaxed text-[#4E5968]">
                          {role.description}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSr(role);
                          setSrModalOpen(true);
                        }}
                        className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                      >
                        편집
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSnapshot((prev) => ({
                            ...prev,
                            standingRoles: prev.standingRoles.filter(
                              (r) => r.id !== role.id
                            ),
                            memberStandingRoles: prev.memberStandingRoles.filter(
                              (msr) => msr.standingRoleId !== role.id
                            ),
                          }));
                          onToast(`"${role.name}" 임원 직책을 삭제했습니다.`);
                        }}
                        aria-label={`${role.name} 삭제`}
                        className="ui-target-btn shrink-0 rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* 권한 요약 태그 */}
                  {capLabels.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {capLabels.map((label) => (
                        <span
                          key={label}
                          className="shrink-0 whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2 py-0.5 text-[11px] font-medium text-[#4E5968]"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 이 직책에 배정된 멤버 토글 */}
                  <div className="mt-4 border-t border-[#F2F4F6] pt-3">
                    <p className="mb-2 text-[11.5px] font-semibold text-[#8B95A1] tabular-nums">
                      담당 멤버 ({assignedMembers.length}명)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.members.map((mem) => {
                        const active = assignedMembers.some((m) => m.id === mem.id);
                        return (
                          <button
                            key={mem.id}
                            type="button"
                            onClick={() => toggleMemberStandingRole(mem.id, role.id)}
                            className={`inline-flex min-h-[30px] shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                              active
                                ? 'bg-[#191F28] text-white'
                                : 'bg-[#F2F4F6] text-[#6B7684] hover:bg-[#E5E8EB]'
                            }`}
                          >
                            {mem.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. TF 역할 · 업무 단계 · 행사 템플릿 */}
      {effectiveSection === 'tf_template' && (
        <div className="space-y-2 md:space-y-5">
          {/* 하위 영역 빠른 필터 칩 (독립 모드에서만 표시) */}
          {!embeddedGroup && (
            <div className="bg-white px-4 py-2.5 md:rounded-2xl md:border md:border-[#E5E8EB]">
              <ResponsiveTabStrip
                variant="pill"
                ariaLabel="역할·업무 항목 필터"
                value={templateSubFilter}
                onChange={setTemplateSubFilter}
                items={templateFilterChips}
              />
            </div>
          )}

          {/* 2-1. TF 세부 역할 편집 */}
          {(effectiveTemplateFilter === 'all' || effectiveTemplateFilter === 'tf_roles') && (
            <section className="space-y-3 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-ko-wrap text-[15.5px] font-bold text-[#191F28] tabular-nums md:text-[16px]">
                  TF 세부 역할 ({tfRoles.length})
                </h3>
                <button
                  type="button"
                  onClick={openNewTfRole}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] md:rounded-2xl md:px-3.5 md:py-2 md:text-[13px]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>TF 역할 추가</span>
                </button>
              </div>

              <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-1 md:gap-3 md:divide-y-0 @min-[540px]:grid-cols-2 @min-[820px]:grid-cols-3">
                {tfRoles.map((role) => {
                  const capLabels = [
                    role.capabilities.canManageEventTasks && '일정 편집',
                    role.capabilities.canSendTfReminders && 'TF 알림',
                  ].filter((x): x is string => Boolean(x));

                  return (
                    <article
                      key={role.id}
                      className="flex min-w-0 flex-col justify-between py-4 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#F2F4F6] md:bg-[#FAFBFD] md:p-4 md:first:pt-4 md:last:pb-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <RolePill
                            label={role.name}
                            colorToken={role.colorToken}
                            size="sm"
                            prefixDot
                          />
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTfRole(role);
                                setTfRoleModalOpen(true);
                              }}
                              className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                            >
                              편집
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSnapshot((prev) => ({
                                  ...prev,
                                  tfRoles: prev.tfRoles.filter((r) => r.id !== role.id),
                                }))
                              }
                              aria-label={`${role.name} 삭제`}
                              className="ui-target-btn shrink-0 rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        {role.description.trim() && (
                          <p className="text-ko-wrap mt-2.5 text-[13px] leading-relaxed text-[#6B7684]">
                            {role.description}
                          </p>
                        )}
                      </div>

                      {capLabels.length > 0 && (
                        <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-[#E5E8EB]/60 pt-3">
                          {capLabels.map((label) => (
                            <span
                              key={label}
                              className="shrink-0 whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4E5968]"
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* 2-2. 업무 단계(Phase) 편집 */}
          {(effectiveTemplateFilter === 'all' || effectiveTemplateFilter === 'phases') && (
            <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <h3 className="text-ko-wrap text-[16px] font-bold text-[#191F28] tabular-nums">
                업무 단계 ({phases.length})
              </h3>

              <div className="divide-y divide-[#F2F4F6] overflow-hidden md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white">
                {phases.map((phase, idx) => {
                  const pal = COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;
                  return (
                    <div
                      key={phase.id}
                      className="flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4"
                    >
                      <span className="w-5 shrink-0 text-center text-[12px] font-bold tabular-nums text-[#8B95A1]">
                        {idx + 1}
                      </span>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        aria-label={`${idx + 1}번째 단계 이름`}
                        value={phase.name}
                        onChange={(e) =>
                          onUpdateSnapshot((prev) => ({
                            ...prev,
                            phases: prev.phases.map((p) =>
                              p.id === phase.id ? { ...p, name: e.target.value } : p
                            ),
                          }))
                        }
                        className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-1.5 text-[13.5px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                      />

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePhase(phase.id, -1)}
                          aria-label="위로 이동"
                          className="ui-target-btn rounded-lg border border-[#E5E8EB] bg-white p-1.5 text-[#4E5968] transition hover:bg-[#F9FAFB] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === phases.length - 1}
                          onClick={() => movePhase(phase.id, 1)}
                          aria-label="아래로 이동"
                          className="ui-target-btn rounded-lg border border-[#E5E8EB] bg-white p-1.5 text-[#4E5968] transition hover:bg-[#F9FAFB] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={phases.length <= 1}
                          onClick={() =>
                            onUpdateSnapshot((prev) => ({
                              ...prev,
                              phases: prev.phases.filter((p) => p.id !== phase.id),
                            }))
                          }
                          aria-label="단계 삭제"
                          className="ui-target-btn rounded-lg p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-3 border-t border-[#F2F4F6] pt-4">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    aria-label="새 단계 이름"
                    value={newPhaseName}
                    onChange={(e) => setNewPhaseName(e.target.value)}
                    placeholder="새 단계 이름 (예: 사전 답사)"
                    className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newPhaseName.trim()) return;
                      const nextPhase: PhaseDef = {
                        id: createId('ph'),
                        termId: activeTerm.id,
                        name: newPhaseName.trim(),
                        colorToken: newPhaseColor,
                        sortOrder: phases.length + 1,
                      };
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        phases: [...prev.phases, nextPhase],
                      }));
                      setNewPhaseName('');
                      onToast('새 업무 단계를 추가했습니다.');
                    }}
                    className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                  >
                    단계 추가
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[12px] font-semibold text-[#6B7684]">
                    단계 색상
                  </span>
                  <ColorTokenPicker value={newPhaseColor} onChange={setNewPhaseColor} />
                </div>
              </div>
            </section>
          )}

          {/* 2-3. 행사 플레이북 템플릿 빌더 */}
          {(effectiveTemplateFilter === 'all' || effectiveTemplateFilter === 'templates') && (
            <section className="@container space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-col gap-3 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between">
                <h3 className="text-ko-wrap text-[15.5px] font-bold text-[#191F28] tabular-nums md:text-[16px]">
                  행사 플레이북 ({termTemplates.length})
                </h3>

                <div className="flex w-full items-center gap-2 @min-[480px]:w-auto">
                  <input
                    type="text"
                    aria-label="새 플레이북 이름"
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    placeholder="새 플레이북 이름"
                    className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none @min-[480px]:w-44"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newTplName.trim()) return;
                      const created: EventTemplate = {
                        id: createId('tpl'),
                        termId: activeTerm.id,
                        name: newTplName.trim(),
                        description: '',
                        colorToken: 'blue',
                        tasks: [],
                      };
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        eventTemplates: [...prev.eventTemplates, created],
                      }));
                      setSelectedTemplateId(created.id);
                      setNewTplName('');
                      onToast('새 플레이북 템플릿을 만들었습니다.');
                    }}
                    className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                  >
                    추가
                  </button>
                </div>
              </div>

              {termTemplates.length > 0 && (
                <div className="border-b border-[#F2F4F6] pb-3">
                  <ResponsiveTabStrip
                    variant="pill"
                    ariaLabel="플레이북 선택"
                    value={activeTemplate?.id || ''}
                    onChange={setSelectedTemplateId}
                    items={termTemplates.map((tpl) => ({
                      id: tpl.id,
                      label: tpl.name,
                      count: tpl.tasks.length,
                    }))}
                  />
                </div>
              )}

              {activeTemplate && (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <h4 className="text-ko-wrap text-[14.5px] font-bold text-[#191F28]">
                        {activeTemplate.name}
                      </h4>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] font-medium text-[#6B7684]">
                        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                          <span className="h-2 w-2 rounded-full bg-[#3182F6]" />
                          임원 협업
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                          <span className="h-2 w-2 rounded-full bg-[#B0B8C1]" />
                          TF 내부
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => addTemplateTask(activeTemplate)}
                        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-3 py-1.5 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>업무 추가</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSnapshot((prev) => ({
                            ...prev,
                            eventTemplates: prev.eventTemplates.filter(
                              (t) => t.id !== activeTemplate.id
                            ),
                          }))
                        }
                        className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12.5px] font-bold text-[#4E5968] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                      >
                        삭제
                      </button>
                    </div>
                  </div>

                  {/* 컨테이너 기준 정렬형 D-Day 플레이북 리스트 */}
                  {activeTemplate.tasks.length === 0 ? (
                    <EmptyStateCard
                      compact
                      icon={<Layers className="h-5 w-5" />}
                      title="표준 업무가 아직 없어요"
                      action={
                        <button
                          type="button"
                          onClick={() => addTemplateTask(activeTemplate)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" />
                          <span>첫 표준 업무 추가</span>
                        </button>
                      }
                    />
                  ) : (
                    <div className="border-t border-[#F2F4F6] md:overflow-hidden md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white">
                      {/* 820px+ 컨테이너 컬럼 헤더 */}
                      <div className="hidden border-b border-[#E5E8EB] bg-[#F9FAFB] px-4 py-2 text-[11.5px] font-semibold text-[#6B7684] @min-[820px]:grid @min-[820px]:grid-cols-[7.75rem_6.75rem_minmax(12rem,1fr)_5.75rem_7rem_2rem] @min-[820px]:items-center @min-[820px]:gap-2.5">
                        <span>D-Day</span>
                        <span>단계</span>
                        <span>표준 업무명</span>
                        <span>구분</span>
                        <span>담당 역할</span>
                        <span className="sr-only">삭제</span>
                      </div>

                      <div className="divide-y divide-[#F2F4F6]">
                        {[...activeTemplate.tasks]
                          .sort((a, b) => a.offsetDaysFromEvent - b.offsetDaysFromEvent)
                          .map((t) => {
                            const isStanding = t.ownerKind === 'STANDING_ROLE';
                            return (
                              <div
                                key={t.id}
                                className="flex flex-col gap-2 px-3 py-3 transition-colors hover:bg-[#FAFBFD] sm:px-3.5 @min-[820px]:grid @min-[820px]:grid-cols-[7.75rem_6.75rem_minmax(12rem,1fr)_5.75rem_7rem_2rem] @min-[820px]:items-center @min-[820px]:gap-2.5 @min-[820px]:px-4 @min-[820px]:py-2.5"
                              >
                                {/* 좁은 화면 1행: D-Day + 업무 단계 */}
                                <div className="flex flex-wrap items-center gap-2 @min-[820px]:contents">
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${
                                        isStanding ? 'bg-[#3182F6]' : 'bg-[#B0B8C1]'
                                      }`}
                                    />
                                    <span
                                      className={`inline-flex min-w-[44px] shrink-0 justify-center whitespace-nowrap rounded-md px-1.5 py-1 text-[11.5px] font-bold tabular-nums ${
                                        isStanding
                                          ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                          : 'bg-[#F2F4F6] text-[#4E5968]'
                                      }`}
                                    >
                                      {formatRelativeOffset(t.offsetDaysFromEvent)}
                                    </span>
                                    <input
                                      type="number"
                                      value={t.offsetDaysFromEvent}
                                      onChange={(e) =>
                                        updateTemplateTask(activeTemplate.id, t.id, {
                                          offsetDaysFromEvent: Number(e.target.value),
                                        })
                                      }
                                      aria-label="행사 기준 오프셋 일수"
                                      className="w-14 shrink-0 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-right text-[12px] font-semibold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                                    />
                                  </div>

                                  <select
                                    aria-label="업무 단계"
                                    value={t.phaseId}
                                    onChange={(e) =>
                                      updateTemplateTask(activeTemplate.id, t.id, {
                                        phaseId: e.target.value,
                                      })
                                    }
                                    className="min-w-[6rem] flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#333D4B] focus:border-[#3182F6] focus:outline-none @min-[820px]:w-full @min-[820px]:min-w-0"
                                  >
                                    {phases.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {/* 표준 업무명 */}
                                <input
                                  type="text"
                                  aria-label="표준 업무명"
                                  value={t.title}
                                  onChange={(e) =>
                                    updateTemplateTask(activeTemplate.id, t.id, {
                                      title: e.target.value,
                                    })
                                  }
                                  className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 py-1.5 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                                />

                                {/* 좁은 화면 2행: 구분 + 담당 역할 + 삭제 */}
                                <div className="flex items-center gap-2 @min-[820px]:contents">
                                  <select
                                    aria-label="담당 구분"
                                    value={t.ownerKind}
                                    onChange={(e) => {
                                      const nextKind = e.target.value as
                                        | 'STANDING_ROLE'
                                        | 'TF_ROLE';
                                      updateTemplateTask(activeTemplate.id, t.id, {
                                        ownerKind: nextKind,
                                        targetStandingRoleId:
                                          nextKind === 'STANDING_ROLE'
                                            ? standingRoles[0]?.id
                                            : undefined,
                                        targetTfRoleId:
                                          nextKind === 'TF_ROLE'
                                            ? tfRoles[0]?.id
                                            : undefined,
                                        requiresHandoff: nextKind === 'STANDING_ROLE',
                                      });
                                    }}
                                    className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#333D4B] focus:border-[#3182F6] focus:outline-none @min-[820px]:w-full"
                                  >
                                    <option value="STANDING_ROLE">임원 협업</option>
                                    <option value="TF_ROLE">TF 내부</option>
                                  </select>

                                  {t.ownerKind === 'STANDING_ROLE' ? (
                                    <select
                                      aria-label="담당 임원 직책"
                                      value={t.targetStandingRoleId || ''}
                                      onChange={(e) =>
                                        updateTemplateTask(activeTemplate.id, t.id, {
                                          targetStandingRoleId: e.target.value,
                                        })
                                      }
                                      className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:outline-none @min-[820px]:w-full"
                                    >
                                      {standingRoles.map((r) => (
                                        <option key={r.id} value={r.id}>
                                          {r.name}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <select
                                      aria-label="담당 TF 역할"
                                      value={t.targetTfRoleId || ''}
                                      onChange={(e) =>
                                        updateTemplateTask(activeTemplate.id, t.id, {
                                          targetTfRoleId: e.target.value,
                                        })
                                      }
                                      className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:outline-none @min-[820px]:w-full"
                                    >
                                      {tfRoles.map((r) => (
                                        <option key={r.id} value={r.id}>
                                          {r.name}
                                        </option>
                                      ))}
                                    </select>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => deleteTemplateTask(activeTemplate.id, t.id)}
                                    aria-label="템플릿 업무 삭제"
                                    className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* 3. 멤버 & 초대 코드 관리 */}
      {effectiveSection === 'members' && (
        <div className="space-y-2 md:space-y-4">
          {repositoryMode === 'google_direct' && (
            <AccessApprovalQueueCard
              activeTermId={activeTerm.id}
              requests={accessRequests}
              pendingCount={effectivePendingAccessCount}
              loading={accessRequestsLoading}
              standingRoles={standingRoles}
              members={snapshot.members}
              memberStandingRoles={snapshot.memberStandingRoles}
              onEditMember={openMemberEditModal}
              onRefresh={onRefreshAccessRequests}
              onApprove={onApproveAccessRequests}
              onReject={onRejectAccessRequests}
              onRemove={onRemoveAccessRequests}
            />
          )}

          <div className="grid grid-cols-1 gap-2 md:gap-4 @min-[760px]:grid-cols-2">
            <section className="min-w-0 space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <h3 className="text-ko-wrap text-[16px] font-bold text-[#191F28] tabular-nums">
              초대 코드 ({snapshot.inviteCodes.length})
            </h3>
            <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
              {snapshot.inviteCodes.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#F2F4F6] md:bg-[#F9FAFB] md:px-3.5 md:py-3 md:first:pt-3 md:last:pb-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="break-all rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-0.5 text-[13.5px] font-extrabold tracking-wider text-[#1B64DA]">
                        {inv.code}
                      </code>
                      <RolePill
                        label={inv.isActive ? '활성' : '중지됨'}
                        colorToken={inv.isActive ? 'emerald' : 'slate'}
                      />
                    </div>
                    <p className="text-ko-wrap mt-1 text-[12px] text-[#6B7684]">
                      {inv.label}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(inv.code);
                        onToast(`초대 코드 ${inv.code}를 복사했습니다.`);
                      }}
                      className="ui-target-btn rounded-xl border border-[#E5E8EB] bg-white p-2 text-[#333D4B] transition hover:bg-[#F2F4F6]"
                      aria-label="초대 코드 복사"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="checkbox"
                      {...({ switch: '' } as Record<string, unknown>)}
                      checked={inv.isActive}
                      onChange={(e) =>
                        onUpdateSnapshot((prev) => ({
                          ...prev,
                          inviteCodes: prev.inviteCodes.map((c) =>
                            c.id === inv.id ? { ...c, isActive: e.target.checked } : c
                          ),
                        }))
                      }
                      aria-label="초대 코드 활성화 토글"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-[#F2F4F6] pt-3.5 sm:grid-cols-2">
              <input
                type="text"
                aria-label="새 초대 코드"
                value={newInviteCode}
                onChange={(e) => setNewInviteCode(e.target.value.toUpperCase())}
                placeholder="새 코드 (예: LEADER2028)"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-bold uppercase text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <input
                type="text"
                aria-label="초대 코드 용도 메모"
                value={newInviteLabel}
                onChange={(e) => setNewInviteLabel(e.target.value)}
                placeholder="용도 메모"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newInviteCode.trim()) return;
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    inviteCodes: [
                      ...prev.inviteCodes,
                      {
                        id: createId('inv'),
                        workspaceId: prev.workspace.id,
                        code: newInviteCode.trim().toUpperCase(),
                        label: newInviteLabel.trim() || '리더십 초대 코드',
                        isActive: true,
                        createdAt: new Date().toISOString(),
                      },
                    ],
                  }));
                  setNewInviteCode('');
                  setNewInviteLabel('');
                  onToast('새 초대 코드를 발급했습니다.');
                }}
                className="whitespace-nowrap rounded-xl bg-[#3182F6] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA] sm:col-span-2"
              >
                초대 코드 발급
              </button>
            </div>
          </section>

          <section className="min-w-0 space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-ko-wrap text-[16px] font-bold text-[#191F28] tabular-nums">
                등록된 리더십 ({snapshot.members.length}명)
              </h3>
              <div className="flex shrink-0 items-center gap-1.5">
                {bulkSelectMode ? (
                  <>
                    <button
                      type="button"
                      disabled={selectedDeleteIds.length === 0}
                      onClick={() => {
                        const targets = snapshot.members.filter((m) =>
                          selectedDeleteIds.includes(m.id)
                        );
                        if (targets.length > 0) {
                          setDeleteConfirmMembers(targets);
                        }
                      }}
                      className="shrink-0 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-2.5 py-1.5 text-[12px] font-bold text-[#C81E2B] tabular-nums transition hover:bg-[#FFD7DC] disabled:opacity-40"
                    >
                      선택 삭제 ({selectedDeleteIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkSelectMode(false);
                        setSelectedDeleteIds([]);
                      }}
                      className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                    >
                      취소
                    </button>
                  </>
                ) : (
                  snapshot.members.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkSelectMode(true);
                        setSelectedDeleteIds([]);
                      }}
                      className="shrink-0 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                    >
                      선택 정리
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="scrollable-panel max-h-[340px] divide-y divide-[#F2F4F6] overflow-y-auto pr-1 md:space-y-2 md:divide-y-0">
              {snapshot.members.map((m) => {
                const isSelf = m.id === currentMemberId;
                const canDelete = !isSelf && snapshot.members.length > 1;
                const isChecked = selectedDeleteIds.includes(m.id);
                const assignedRoles = getMemberTermStandingRoles(m.id);
                const activeTermEventIds = new Set(
                  snapshot.events
                    .filter((e) => e.termId === activeTerm.id)
                    .map((e) => e.id)
                );
                const tfCount = snapshot.tfAssignments.filter(
                  (a) => a.memberId === m.id && activeTermEventIds.has(a.eventId)
                ).length;

                return (
                  <div
                    key={m.id}
                    className="flex items-center gap-2.5 py-2.5 first:pt-1 last:pb-0 md:rounded-2xl md:bg-[#F9FAFB] md:px-3.5 md:py-2.5 md:first:pt-2.5 md:last:pb-2.5"
                  >
                    {bulkSelectMode && (
                      <button
                        type="button"
                        disabled={!canDelete}
                        onClick={() =>
                          setSelectedDeleteIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id]
                          )
                        }
                        aria-label={`${m.name} 삭제 선택`}
                        className="ui-target-btn shrink-0 text-[#4E5968] disabled:opacity-30"
                      >
                        {isChecked ? (
                          <CheckSquare className="h-4 w-4 text-[#C81E2B]" />
                        ) : (
                          <Square className="h-4 w-4 text-[#B0B8C1]" />
                        )}
                      </button>
                    )}

                    <MemberAvatar name={m.name} colorToken={m.avatarColor} size="xs" />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="shrink-0 whitespace-nowrap text-[13px] font-bold text-[#191F28]">
                          {m.name}
                        </span>
                        {isSelf && (
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                            나
                          </span>
                        )}
                        {assignedRoles.length > 0 ? (
                          assignedRoles.map((sr) => (
                            <RolePill
                              key={sr.id}
                              label={sr.name}
                              colorToken={sr.colorToken}
                              prefixDot
                            />
                          ))
                        ) : (
                          <RolePill label="리더" colorToken="slate" />
                        )}
                        {tfCount > 0 && (
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF2F6] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4E5968] tabular-nums">
                            TF {tfCount}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11.5px] text-[#6B7684]">{m.email}</p>
                    </div>

                    {!bulkSelectMode && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openMemberEditModal(m)}
                          aria-label={`${m.name} 직책 및 정보 편집`}
                          className="ui-target-btn rounded-xl p-1.5 text-[#6B7684] transition hover:bg-[#E5E8EB] hover:text-[#191F28]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canDelete}
                          title={
                            isSelf
                              ? '현재 시점 계정은 삭제할 수 없습니다.'
                              : `${m.name} 삭제`
                          }
                          onClick={() => setDeleteConfirmMembers([m])}
                          aria-label={`${m.name} 삭제`}
                          className="ui-target-btn rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-[#F2F4F6] pt-3.5 sm:grid-cols-2">
              <input
                type="text"
                aria-label="리더 이름"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="리더 이름"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <input
                type="email"
                aria-label="이메일 (선택)"
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                placeholder="이메일 (선택)"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <div className="space-y-1.5 sm:col-span-2">
                <span className="block text-[11.5px] font-semibold text-[#6B7684]">
                  직책 태그 ({activeTerm.name})
                </span>
                <StandingRoleTagPicker
                  compact
                  standingRoles={standingRoles}
                  selectedRoleIds={newMemberRoleIds}
                  onChange={setNewMemberRoleIds}
                  ariaLabel="신규 리더 직책 태그 선택"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!newMemberName.trim()) return;
                  const newMemberId = createId('mem');
                  const validRoleIds = Array.from(
                    new Set(
                      newMemberRoleIds.filter((id) => standingRoleById.has(id))
                    )
                  );
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    members: [
                      ...prev.members,
                      {
                        id: newMemberId,
                        workspaceId: prev.workspace.id,
                        name: newMemberName.trim(),
                        email:
                          newMemberEmail.trim() ||
                          `${newMemberName.trim()}@youth.church`,
                        avatarColor:
                          COLOR_TOKENS[prev.members.length % COLOR_TOKENS.length],
                        icalToken: `ical_${createId('tok')}`,
                        pushEnabled: false,
                        joinedAt: new Date().toISOString(),
                      },
                    ],
                    memberStandingRoles: [
                      ...prev.memberStandingRoles,
                      ...validRoleIds.map((standingRoleId) => ({
                        id: createId('msr'),
                        termId: activeTerm.id,
                        memberId: newMemberId,
                        standingRoleId,
                      })),
                    ],
                  }));
                  setNewMemberName('');
                  setNewMemberEmail('');
                  setNewMemberRoleIds([]);
                  onToast('새 리더십 멤버를 등록했습니다.');
                }}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#191F28] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B] sm:col-span-2"
              >
                <UserPlus className="h-4 w-4 shrink-0" />
                <span>리더 추가</span>
              </button>
            </div>
          </section>
          </div>
        </div>
      )}

      {/* 4. 회기 & 워크스페이스 기본 정보 + 통합 API + 공용 Google Drive 허브 */}
      {effectiveSection === 'term' && (
        <div className="space-y-2 md:space-y-4">
          {repositoryMode === 'google_direct' && (() => {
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

            const needsReconnect =
              syncState === 'needs_auth' || syncState === 'error';

            return (
              <section className="@container space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2.5">
                  <div className="flex min-w-[min(100%,12rem)] flex-1 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]">
                      <Cloud className="h-[18px] w-[18px]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-ko-wrap text-[15.5px] font-bold text-[#191F28]">
                        Google 워크스페이스 · 권한 공유
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#6B7684]">
                        {cloudStatus?.connectedEmail && (
                          <span className="min-w-0 truncate font-medium text-[#4E5968]">
                            {cloudStatus.connectedEmail}
                          </span>
                        )}
                        {cloudStatus?.lastSyncedAt && (
                          <span className="shrink-0 whitespace-nowrap tabular-nums text-[#8B95A1]">
                            {new Date(cloudStatus.lastSyncedAt).toLocaleString('ko-KR', {
                              month: 'numeric',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <RolePill
                    label={statusBadge.label}
                    colorToken={statusBadge.tone}
                    prefixDot
                  />
                </div>

                {cloudStatus?.lastError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-[#FECDD3] bg-[#FFF8F8] px-3 py-2 text-[12px] font-medium text-[#C81E2B]"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="text-ko-wrap min-w-0">{cloudStatus.lastError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {onSyncCloudNow && (
                    <button
                      type="button"
                      disabled={cloudSyncBusy || syncState === 'syncing'}
                      onClick={async () => {
                        setCloudSyncBusy(true);
                        try {
                          await onSyncCloudNow();
                        } finally {
                          setCloudSyncBusy(false);
                        }
                      }}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                    >
                      {cloudSyncBusy || syncState === 'syncing' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>지금 동기화</span>
                    </button>
                  )}

                  {onShareWorkspaceDriveFolder && (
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
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3.5 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-50"
                    >
                      {shareDriveBusy ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>리더십 Drive 권한 공유</span>
                      <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                        {validShareEmailCount}명
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      const baseUrl =
                        typeof window !== 'undefined' && window.location.origin
                          ? window.location.origin
                          : 'https://youth-event-collab.vercel.app';
                      try {
                        await navigator.clipboard.writeText(baseUrl);
                        setAppUrlCopied(true);
                        if (appUrlCopiedTimerRef.current !== null) {
                          window.clearTimeout(appUrlCopiedTimerRef.current);
                        }
                        appUrlCopiedTimerRef.current = window.setTimeout(() => {
                          setAppUrlCopied(false);
                        }, 2000);
                        onToast('접속 주소를 복사했습니다.');
                      } catch {
                        onToast('접속 주소 복사에 실패했습니다.');
                      }
                    }}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
                  >
                    {appUrlCopied ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                    ) : (
                      <Globe className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                    )}
                    <span>{appUrlCopied ? '복사됨' : '접속 주소 복사'}</span>
                  </button>

                  {cloudStatus?.rootFolderId && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const shareUrl = buildWorkspaceShareUrl(cloudStatus.rootFolderId!);
                          await navigator.clipboard.writeText(shareUrl);
                          setInviteLinkCopied(true);
                          if (inviteCopiedTimerRef.current !== null) {
                            window.clearTimeout(inviteCopiedTimerRef.current);
                          }
                          inviteCopiedTimerRef.current = window.setTimeout(() => {
                            setInviteLinkCopied(false);
                          }, 2000);
                          onToast('워크스페이스 초대 링크를 복사했습니다.');
                        } catch {
                          onToast('초대 링크 복사에 실패했습니다.');
                        }
                      }}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
                    >
                      {inviteLinkCopied ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>{inviteLinkCopied ? '복사됨' : '초대 링크 복사'}</span>
                    </button>
                  )}

                  {cloudStatus?.rootFolderUrl && (
                    <a
                      href={cloudStatus.rootFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                      <span>Drive 폴더 열기</span>
                      <ArrowUpRight className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                    </a>
                  )}

                  {onReconnectGoogle && (
                    <button
                      type="button"
                      disabled={reconnectBusy}
                      onClick={async () => {
                        setReconnectBusy(true);
                        try {
                          await onReconnectGoogle();
                        } finally {
                          setReconnectBusy(false);
                        }
                      }}
                      className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] font-semibold transition disabled:opacity-50 ${
                        needsReconnect
                          ? 'bg-[#FEF3C7] font-bold text-[#B45309] hover:bg-[#FDE68A]'
                          : 'border border-[#E5E8EB] bg-white text-[#4E5968] hover:bg-[#F2F4F6]'
                      }`}
                    >
                      {reconnectBusy ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>재연결</span>
                    </button>
                  )}

                  {onSignOutGoogle && (
                    <button
                      type="button"
                      disabled={signOutBusy}
                      onClick={async () => {
                        setSignOutBusy(true);
                        try {
                          await onSignOutGoogle();
                        } finally {
                          setSignOutBusy(false);
                        }
                      }}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#6B7684] transition hover:border-[#FECDD3] hover:bg-[#FFF8F8] hover:text-[#C81E2B] disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>로그아웃</span>
                    </button>
                  )}
                </div>

                {onConnectWorkspaceFolder && (
                  <details className="tds-details rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3.5 py-2.5">
                    <summary className="cursor-pointer text-[12.5px] font-bold text-[#333D4B]">
                      다른 공유 폴더 연결
                    </summary>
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
                      className="mt-2.5 flex flex-col gap-2 @min-[420px]:flex-row @min-[420px]:items-center"
                    >
                      <input
                        type="text"
                        aria-label="Google Drive 공유 폴더 URL 또는 ID"
                        value={connectFolderInput}
                        onChange={(e) => setConnectFolderInput(e.target.value)}
                        placeholder="Drive 폴더 URL 또는 ID"
                        className="w-full min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6]"
                      />
                      <button
                        type="submit"
                        disabled={connectFolderBusy || !connectFolderInput.trim()}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-40"
                      >
                        {connectFolderBusy && (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        )}
                        <span>폴더 연결</span>
                      </button>
                    </form>
                  </details>
                )}

                {/* 재정 전용 Google Drive 보안 권한 분리 패널 (회장·회계 등 canManageFinance 전용) */}
                {(onEnsureFinanceVault ||
                  onSyncFinanceFolderPermissions ||
                  canManageFinance) &&
                  (() => {
                    const financeVaultId =
                      cloudStatus?.financeRootFolderId ||
                      snapshot.workspace.financeDriveRootFolderId;
                    const financeVaultUrl =
                      cloudStatus?.financeRootFolderUrl ||
                      snapshot.workspace.financeDriveRootFolderUrl;
                    const financeVaultName =
                      snapshot.workspace.financeDriveRootFolderName ||
                      DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME;
                    const financeNamesPreview = financeAuthorizedMembers
                      .map((m) => m.name)
                      .join(', ');

                    return (
                      <div className="space-y-3 rounded-2xl border border-[#DCEBFF] bg-[#F8FBFF] p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E8F3FF] text-[#1B64DA]">
                              <ShieldCheck className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h4 className="text-[13.5px] font-bold text-[#191F28]">
                                  재정 전용 Drive 보안 권한
                                </h4>
                                <RolePill
                                  label={
                                    financeVaultId
                                      ? '독립 볼트 연결됨'
                                      : '미개설'
                                  }
                                  colorToken={
                                    financeVaultId ? 'emerald' : 'amber'
                                  }
                                  prefixDot
                                />
                              </div>
                              <p className="text-ko-wrap mt-0.5 text-[11.5px] leading-snug text-[#4E5968]">
                                공용 행사 허브와 분리된 독립 루트(
                                <strong>{financeVaultName}</strong>)에 장부·비공개
                                영수증을 보관하며, 재정 권한자(회장·회계)에게만
                                편집 권한을 부여합니다.
                              </p>
                              <p className="mt-1 text-[11.5px] font-semibold text-[#1B64DA]">
                                현재 회기 재정 권한자 ({validFinanceEmailCount}
                                명):{' '}
                                <span className="font-medium text-[#333D4B]">
                                  {financeNamesPreview || '지정된 멤버 없음'}
                                </span>
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {!financeVaultId && onEnsureFinanceVault && (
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
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1B64DA] px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-[#1552B5] disabled:opacity-50"
                            >
                              {financeVaultBusy ? (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                              ) : (
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>재정 전용 폴더 생성·연결</span>
                            </button>
                          )}

                          {financeVaultId && onSyncFinanceFolderPermissions && (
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
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
                            >
                              {financeSyncBusy ? (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                              ) : (
                                <Share2 className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>재정 Drive 권한 동기화</span>
                              <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums">
                                {validFinanceEmailCount}명
                              </span>
                            </button>
                          )}

                          {canManageFinance && financeVaultUrl && (
                            <a
                              href={financeVaultUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCEBFF] bg-white px-3 py-2 text-[12px] font-semibold text-[#1B64DA] transition hover:bg-[#EEF5FF]"
                            >
                              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                              <span>재정 폴더 열기</span>
                              <ArrowUpRight className="h-3 w-3 shrink-0" />
                            </a>
                          )}
                        </div>

                        {onEnsureFinanceVault && (
                          <details className="tds-details rounded-xl border border-[#E5E8EB] bg-white px-3 py-2">
                            <summary className="cursor-pointer text-[12px] font-bold text-[#4E5968]">
                              기존 청년부 재정 폴더 URL/ID 직접 연결
                            </summary>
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
                              className="mt-2 flex flex-col gap-2 @min-[420px]:flex-row @min-[420px]:items-center"
                            >
                              <input
                                type="text"
                                aria-label="재정 전용 Google Drive 폴더 URL 또는 ID"
                                value={connectFinanceFolderInput}
                                onChange={(e) =>
                                  setConnectFinanceFolderInput(e.target.value)
                                }
                                placeholder="재정 전용 Drive 폴더 URL 또는 ID"
                                className="w-full min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1.5 text-[12px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
                              />
                              <button
                                type="submit"
                                disabled={
                                  connectFinanceFolderBusy ||
                                  !connectFinanceFolderInput.trim()
                                }
                                className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1B64DA] px-3.5 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#1552B5] disabled:opacity-40"
                              >
                                {connectFinanceFolderBusy && (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                )}
                                <span>재정 폴더 연결</span>
                              </button>
                            </form>
                          </details>
                        )}
                      </div>
                    );
                  })()}
              </section>
            );
          })()}

          {repositoryMode === 'google_direct' && (
            <AccessApprovalQueueCard
              activeTermId={activeTerm.id}
              requests={accessRequests}
              pendingCount={effectivePendingAccessCount}
              loading={accessRequestsLoading}
              standingRoles={standingRoles}
              members={snapshot.members}
              memberStandingRoles={snapshot.memberStandingRoles}
              onEditMember={openMemberEditModal}
              onRefresh={onRefreshAccessRequests}
              onApprove={onApproveAccessRequests}
              onReject={onRejectAccessRequests}
              onRemove={onRemoveAccessRequests}
            />
          )}

          <UnifiedApiSettingsCard onToast={onToast} />

          <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-ko-wrap text-[16px] font-bold text-[#191F28]">
                워크스페이스 · 회기
              </h3>
              <button
                type="button"
                onClick={() => {
                  setNtName(`${new Date().getFullYear() + 1} 회기`);
                  setNtCloneId(activeTerm.id);
                  setNewTermOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white md:hidden"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>새 회기</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 @min-[480px]:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-ws-name`}
                  className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]"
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
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-advisory-tf`}
                  className="text-ko-wrap mb-1.5 block text-[12px] font-semibold text-[#6B7684]"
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
                          ? { ...t, advisoryTfCount: Math.max(1, Number(e.target.value)) }
                          : t
                      ),
                    }))
                  }
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#F2F4F6] pt-4">
              <p className="mb-2.5 text-[13px] font-bold text-[#191F28] tabular-nums">
                등록된 회기 ({snapshot.terms.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {snapshot.terms.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSwitchTerm(t.id)}
                    className={`flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-2xl border px-3.5 py-2 text-left text-[13px] font-bold transition ${
                      t.id === activeTerm.id
                        ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#D1D6DB]'
                    }`}
                  >
                    <span className="whitespace-nowrap">{t.name}</span>
                    <span className="whitespace-nowrap text-[11.5px] font-medium tabular-nums opacity-75">
                      {t.startDate} ~ {t.endDate}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 공용 Google Drive 허브 설정 */}
          {(() => {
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

            return (
              <section className="@container space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F4F8FF] text-[#3182F6]">
                      <Cloud className="h-4 w-4" />
                    </div>
                    <h3 className="text-ko-wrap min-w-0 text-[15.5px] font-bold text-[#191F28]">
                      공용 Google Drive 허브
                    </h3>
                  </div>
                  {hubRootFolderUrl && (
                    <a
                      href={hubRootFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#F2F4F6] px-3.5 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                    >
                      <FolderOpen className="h-4 w-4 shrink-0 text-[#3182F6]" />
                      <span>루트 폴더</span>
                    </a>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-drive-root`}
                    className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]"
                  >
                    루트 폴더명
                  </label>
                  <input
                    id={`${idPrefix}-drive-root`}
                    type="text"
                    value={rootFolderLabel}
                    onChange={(e) =>
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        workspace: { ...prev.workspace, driveRootFolderName: e.target.value },
                      }))
                    }
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                  />
                </div>

                {driveQuota && (
                  <div className="rounded-2xl border border-[#F2F4F6] bg-[#F9FAFB] p-3.5 sm:p-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate font-semibold text-[#4E5968]">
                        {driveQuota.connectedEmail || '미연결'}
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-[#191F28]">
                        {formatFileSize(driveQuota.usedBytes)} / {formatFileSize(driveQuota.limitBytes)}
                      </span>
                    </div>
                    <progress
                      max={100}
                      value={
                        driveQuota.limitBytes > 0
                          ? Math.min(
                              100,
                              Math.round((driveQuota.usedBytes / driveQuota.limitBytes) * 100)
                            )
                          : 0
                      }
                      aria-label="공용 Google Drive 전체 용량"
                      className="tds-progress"
                    />
                  </div>
                )}

                {/* 4단 표준 폴더 위계 (접이식 경로 트리 · Google Drive 바로가기 및 재정 보안 격리 연동) */}
                <details
                  open={driveHierarchyOpen}
                  onToggle={(e) => setDriveHierarchyOpen(e.currentTarget.open)}
                  className="tds-details rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3.5 py-2.5"
                >
                  <summary className="cursor-pointer text-[12.5px] font-bold text-[#333D4B]">
                    <span className="inline-flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <FolderTree className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                        <span className="text-ko-wrap">4단 표준 폴더 위계</span>
                      </span>
                      {linkedSubfolderCount > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52] tabular-nums">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#00A870]"
                            aria-hidden="true"
                          />
                          <span>
                            연결됨 {linkedSubfolderCount}/{accessibleSections.length}
                          </span>
                        </span>
                      )}
                    </span>
                  </summary>
                  <div className="mt-3 space-y-2.5">
                    {termFolderUrl ? (
                      <a
                        href={termFolderUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={`${rootFolderLabel} / ${activeTerm.name} Google Drive 폴더 열기`}
                        className="group flex min-w-0 items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 font-mono text-[11.5px] text-[#333D4B] ring-1 ring-[#E5E8EB] transition hover:bg-[#F4F8FF] hover:text-[#1B64DA] hover:ring-[#3182F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3182F6]"
                      >
                        <span className="text-ko-wrap min-w-0 flex-1">
                          {rootFolderLabel} / {activeTerm.name} /
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
                          {termFolderRef?.url && (
                            <span
                              title="연결됨"
                              aria-label="연결됨"
                              className="h-2 w-2 shrink-0 rounded-full bg-[#00A870]"
                            />
                          )}
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#3182F6]" />
                        </span>
                      </a>
                    ) : (
                      <p className="text-ko-wrap rounded-xl bg-white px-3 py-2 font-mono text-[11.5px] text-[#4E5968] ring-1 ring-[#E5E8EB]">
                        {rootFolderLabel} / {activeTerm.name} /
                      </p>
                    )}

                    <div className="grid grid-cols-1 gap-2 @min-[540px]:grid-cols-2 @min-[760px]:grid-cols-4">
                      {DRIVE_HIERARCHY_SECTIONS.map((sec) => {
                        const folderRef =
                          hierarchyLinks?.[sec.code as DriveHierarchyFolderKey];
                        const isFinanceRestricted = Boolean(
                          sec.requiresFinanceAccess
                        );

                        if (isFinanceRestricted && !canManageFinance) {
                          return (
                            <div
                              key={sec.code}
                              className="flex min-w-0 flex-col justify-between rounded-xl border border-dashed border-[#D1D6DB] bg-[#F9FAFB] p-3 opacity-85"
                            >
                              <div className="flex min-w-0 items-start justify-between gap-2">
                                <p className="text-ko-wrap min-w-0 flex-1 text-[12.5px] font-bold text-[#6B7684]">
                                  {sec.title}
                                </p>
                                <Lock
                                  aria-label="재정 권한자 전용"
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8B95A1]"
                                />
                              </div>
                              <p className="text-ko-wrap mt-1.5 text-[11px] font-semibold text-[#8B95A1]">
                                재정 권한자 전용 · 접근 제한
                              </p>
                            </div>
                          );
                        }

                        const isDirectFolderLinked = Boolean(folderRef?.url);
                        const targetUrl = isFinanceRestricted
                          ? folderRef?.url
                          : folderRef?.url || cloudStatus?.rootFolderUrl;

                        if (targetUrl) {
                          return (
                            <a
                              key={sec.code}
                              href={targetUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={
                                isDirectFolderLinked
                                  ? `${folderRef?.name || sec.code} Google Drive 폴더 열기`
                                  : `${sec.code} (루트 폴더 열기)`
                              }
                              className="group flex min-w-0 flex-col justify-between rounded-xl border border-[#E5E8EB] bg-white p-3 transition hover:border-[#3182F6] hover:bg-[#F8FBFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3182F6]"
                            >
                              <div className="flex min-w-0 items-start justify-between gap-2">
                                <p className="text-ko-wrap min-w-0 flex-1 text-[12.5px] font-bold text-[#191F28] transition-colors group-hover:text-[#1B64DA]">
                                  {sec.title}
                                </p>
                                <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
                                  {isDirectFolderLinked && (
                                    <span
                                      title="연결됨"
                                      aria-label="연결됨"
                                      className="h-2 w-2 shrink-0 rounded-full bg-[#00A870]"
                                    />
                                  )}
                                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#3182F6]" />
                                </span>
                              </div>
                              <p className="text-ko-wrap mt-1.5 text-[11px] font-semibold text-[#1B64DA]">
                                {sec.accessNote}
                              </p>
                            </a>
                          );
                        }

                        return (
                          <div
                            key={sec.code}
                            className="flex min-w-0 flex-col justify-between rounded-xl border border-[#E5E8EB] bg-white p-3"
                          >
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <p className="text-ko-wrap min-w-0 flex-1 text-[12.5px] font-bold text-[#191F28]">
                                {sec.title}
                              </p>
                              {isFinanceRestricted && (
                                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1B64DA]" />
                              )}
                            </div>
                            <p className="text-ko-wrap mt-1.5 text-[11px] font-semibold text-[#1B64DA]">
                              {isFinanceRestricted
                                ? '재정 폴더 연결 대기'
                                : sec.accessNote}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </details>
              </section>
            );
          })()}

          {/* 8탭 통합 마스터 Google Sheets 양방향 동기화 */}
          <section className="@container space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E6F9F1] text-[#00A870]">
                  <FileSpreadsheet className="h-4 w-4" />
                </div>
                <h3 className="text-ko-wrap min-w-0 text-[15.5px] font-bold text-[#191F28]">
                  마스터 스프레드시트 (8탭)
                </h3>
              </div>

              {activeTerm.masterSheetUrl && (
                <a
                  href={activeTerm.masterSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-2xl bg-[#E6F9F1] px-3.5 py-2 text-[12.5px] font-bold text-[#007A52] transition hover:bg-[#D1FAE5]"
                >
                  <span>시트 열기</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                </a>
              )}
            </div>

            {/* 동기화 상태 & Push / Pull / 엑셀 다운로드 버튼 (700px+ 가로 정렬) */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5 @min-[700px]:flex-row @min-[700px]:items-center @min-[700px]:justify-between">
              <div className="min-w-0 text-[12px] text-[#4E5968]">
                <p className="text-ko-wrap font-bold text-[#191F28]">
                  {activeTerm.name}_청년부_허브_통합데이터
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] tabular-nums">
                  {activeTerm.lastSheetSyncAt ? (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[#007A52]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#00A870]" />
                      {new Date(activeTerm.lastSheetSyncAt).toLocaleString('ko-KR')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 font-semibold text-[#6B7684]">
                      미동기화
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 @min-[700px]:shrink-0">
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
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-2 text-[12px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                >
                  {sheetSyncing === 'push' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>내보내기 (Push)</span>
                </button>
                <button
                  type="button"
                  disabled={sheetSyncing !== null}
                  onClick={async () => {
                    setSheetSyncing('pull');
                    try {
                      await onSyncMasterSheet('pull');
                    } finally {
                      setSheetSyncing(null);
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12px] font-bold text-[#191F28] transition hover:bg-[#F2F4F6] disabled:opacity-50"
                >
                  {sheetSyncing === 'pull' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>불러오기 (Pull)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadMasterWorkbookFile(snapshot, activeTerm);
                    onToast('8개 탭이 모두 담긴 통합 엑셀(.xls) 파일을 다운로드했습니다.');
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span>엑셀 (.xls)</span>
                </button>
              </div>
            </div>

            {/* 8탭 실시간 레코드 수 컴팩트 그리드 */}
            <div className="grid grid-cols-2 gap-2 @min-[520px]:grid-cols-3 @min-[720px]:grid-cols-4">
              {MASTER_SHEET_TABS.map((tab) => {
                const rows = masterSheetTables[tab.name] || [];
                const dataRowCount = Math.max(0, rows.length - 1);
                return (
                  <div
                    key={tab.id}
                    title={tab.desc}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3 py-2.5"
                  >
                    <span className="truncate text-[12px] font-bold text-[#191F28]">
                      {tab.name}
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA] tabular-nums">
                      {dataRowCount}행
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* 임원 직책 편집 모달 */}
      <TdsModal
        open={srModalOpen}
        onClose={() => setSrModalOpen(false)}
        title={
          editingSr?.id
            ? `${ROLE_TERMS.standingPosition} 편집`
            : `새 ${ROLE_TERMS.standingPosition} 추가`
        }
        footer={
          editingSr ? (
            <ModalActionBar
              primary={
                <button
                  type="button"
                  onClick={saveStandingRole}
                  className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  임원 저장
                </button>
              }
            />
          ) : undefined
        }
      >
        {editingSr && (
          <div className="space-y-4">
            <div>
              <label
                htmlFor={`${idPrefix}-sr-name`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                직책 이름
              </label>
              <input
                id={`${idPrefix}-sr-name`}
                type="text"
                value={editingSr.name}
                onChange={(e) => setEditingSr({ ...editingSr, name: e.target.value })}
                placeholder="예: 회장 / 재정간사"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-sr-desc`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                역할 메모 (선택)
              </label>
              <input
                id={`${idPrefix}-sr-desc`}
                type="text"
                value={editingSr.description}
                onChange={(e) =>
                  setEditingSr({ ...editingSr, description: e.target.value })
                }
                placeholder="담당 영역 한 줄 메모"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                배지 색상
              </span>
              <ColorTokenPicker
                value={editingSr.colorToken}
                onChange={(c) => setEditingSr({ ...editingSr, colorToken: c })}
              />
            </div>

            <div className="space-y-2">
              <p className="text-[12px] font-bold text-[#4E5968]">임원 권한</p>
              <TdsSwitch
                id={`${idPrefix}-cap-term`}
                checked={editingSr.capabilities.canManageTerm}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageTerm: v },
                  })
                }
                label="운영 구조 편집 (관리자)"
                meta={
                  <>
                    <PermissionTag>임원·역할</PermissionTag>
                    <PermissionTag>플레이북</PermissionTag>
                    <PermissionTag>초대 코드</PermissionTag>
                  </>
                }
              />
              <TdsSwitch
                id={`${idPrefix}-cap-events`}
                checked={editingSr.capabilities.canManageAllEvents}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageAllEvents: v },
                  })
                }
                label="전 행사 일정 · TF 배정"
                meta={
                  <>
                    <PermissionTag>행사 생성·수정</PermissionTag>
                    <PermissionTag>TF 매칭표</PermissionTag>
                  </>
                }
              />
              <TdsSwitch
                id={`${idPrefix}-cap-primary-contact`}
                checked={Boolean(editingSr.capabilities.isPrimaryTfContact)}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: {
                      ...editingSr.capabilities,
                      isPrimaryTfContact: v,
                      canReceiveHandoff: v ? true : editingSr.capabilities.canReceiveHandoff,
                    },
                  })
                }
                label="TF–임원 대표 소통 창구 (단일 접수)"
                meta={<PermissionTag>회장 대표 접수함</PermissionTag>}
              />
              <TdsSwitch
                id={`${idPrefix}-cap-handoff`}
                checked={editingSr.capabilities.canReceiveHandoff}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canReceiveHandoff: v },
                  })
                }
                label="지원 요청(핸드오프) 수신"
                meta={<PermissionTag>홈 지원 요청함</PermissionTag>}
              />
              <TdsSwitch
                id={`${idPrefix}-cap-remind`}
                checked={editingSr.capabilities.canSendReminders}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canSendReminders: v },
                  })
                }
                label="전 행사 수동 알림 발송"
                meta={<PermissionTag>역할별 푸시</PermissionTag>}
              />
              <TdsSwitch
                id={`${idPrefix}-cap-finance`}
                checked={Boolean(editingSr.capabilities.canManageFinance)}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageFinance: v },
                  })
                }
                label="회계·결산 및 전체 사역비"
                meta={
                  <>
                    <PermissionTag>회계 모드</PermissionTag>
                    <PermissionTag>전체 목장 사역비</PermissionTag>
                  </>
                }
              />
            </div>
          </div>
        )}
      </TdsModal>

      {/* TF 세부 역할 편집 모달 */}
      <TdsModal
        open={tfRoleModalOpen}
        onClose={() => setTfRoleModalOpen(false)}
        title={editingTfRole?.id ? 'TF 역할 편집' : '새 TF 역할 추가'}
        footer={
          editingTfRole ? (
            <ModalActionBar
              primary={
                <button
                  type="button"
                  onClick={saveTfRole}
                  className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  TF 역할 저장
                </button>
              }
            />
          ) : undefined
        }
      >
        {editingTfRole && (
          <div className="space-y-4">
            <div>
              <label
                htmlFor={`${idPrefix}-tfr-name`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                TF 역할명
              </label>
              <input
                id={`${idPrefix}-tfr-name`}
                type="text"
                value={editingTfRole.name}
                onChange={(e) =>
                  setEditingTfRole({ ...editingTfRole, name: e.target.value })
                }
                placeholder="예: TF장 / 기획 / 홍보"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-tfr-desc`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                역할 메모 (선택)
              </label>
              <input
                id={`${idPrefix}-tfr-desc`}
                type="text"
                value={editingTfRole.description}
                onChange={(e) =>
                  setEditingTfRole({ ...editingTfRole, description: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                배지 색상
              </span>
              <ColorTokenPicker
                value={editingTfRole.colorToken}
                onChange={(c) => setEditingTfRole({ ...editingTfRole, colorToken: c })}
              />
            </div>
            <div className="space-y-2">
              <TdsSwitch
                id={`${idPrefix}-tfr-tasks`}
                checked={editingTfRole.capabilities.canManageEventTasks}
                onChange={(v) =>
                  setEditingTfRole({
                    ...editingTfRole,
                    capabilities: { ...editingTfRole.capabilities, canManageEventTasks: v },
                  })
                }
                label="해당 행사 일정·업무·알림 편집"
              />
              <TdsSwitch
                id={`${idPrefix}-tfr-remind`}
                checked={editingTfRole.capabilities.canSendTfReminders}
                onChange={(v) =>
                  setEditingTfRole({
                    ...editingTfRole,
                    capabilities: { ...editingTfRole.capabilities, canSendTfReminders: v },
                  })
                }
                label="해당 행사 수동 알림 발송"
              />
            </div>
          </div>
        )}
      </TdsModal>

      {/* 새 회기 생성 모달 */}
      <TdsModal
        open={newTermOpen}
        onClose={() => setNewTermOpen(false)}
        title="새 회기 만들기"
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={newTermFormId}
                className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                회기 생성 및 전환
              </button>
            }
          />
        }
      >
        <form
          id={newTermFormId}
          onSubmit={(e) => {
            e.preventDefault();
            if (!ntName.trim()) return;
            onCreateNewTerm({
              name: ntName.trim(),
              startDate: ntStart,
              endDate: ntEnd,
              advisoryTfCount: ntAdvisory,
              cloneFromTermId: ntCloneId || undefined,
            });
            setNewTermOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor={`${idPrefix}-nt-name`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              회기 이름
            </label>
            <input
              id={`${idPrefix}-nt-name`}
              type="text"
              required
              value={ntName}
              onChange={(e) => setNtName(e.target.value)}
              placeholder="예: 2028 회기"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-start`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                시작일
              </label>
              <input
                id={`${idPrefix}-nt-start`}
                type="date"
                value={ntStart}
                onChange={(e) => setNtStart(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-end`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                종료일
              </label>
              <input
                id={`${idPrefix}-nt-end`}
                type="date"
                value={ntEnd}
                onChange={(e) => setNtEnd(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-nt-clone`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              구조 복제
            </label>
            <select
              id={`${idPrefix}-nt-clone`}
              value={ntCloneId}
              onChange={(e) => setNtCloneId(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            >
              <option value="">기본 프리셋으로 시작</option>
              {snapshot.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} 구조 복제
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-nt-advisory`}
              className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
            >
              권장 TF 참여 수
            </label>
            <input
              id={`${idPrefix}-nt-advisory`}
              type="number"
              min={1}
              max={10}
              value={ntAdvisory}
              onChange={(e) => setNtAdvisory(Math.max(1, Number(e.target.value)))}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-bold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            />
          </div>
        </form>
      </TdsModal>

      {/* 리더 정보 편집 모달 */}
      <TdsModal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title="리더 정보 편집"
        footer={
          editingMember ? (
            <ModalActionBar
              primary={
                <button
                  type="submit"
                  form={memberEditFormId}
                  className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  변경 저장
                </button>
              }
            />
          ) : undefined
        }
      >
        {editingMember && (
          <form
            id={memberEditFormId}
            onSubmit={(e) => {
              e.preventDefault();
              if (!editingMember.name.trim()) return;
              const trimmedName = editingMember.name.trim();
              const trimmedEmail =
                editingMember.email.trim() || `${trimmedName}@youth.church`;
              const validSelectedRoleIds = Array.from(
                new Set(
                  editingMemberRoleIds.filter((id) => standingRoleById.has(id))
                )
              );
              const adminRoleIdSet = new Set(
                standingRoles
                  .filter((r) => r.capabilities.canManageTerm)
                  .map((r) => r.id)
              );
              const hadAdminBefore = snapshot.memberStandingRoles.some(
                (msr) =>
                  msr.termId === activeTerm.id &&
                  msr.memberId === editingMember.id &&
                  adminRoleIdSet.has(msr.standingRoleId)
              );
              const hasOtherAdmin = snapshot.memberStandingRoles.some(
                (msr) =>
                  msr.termId === activeTerm.id &&
                  msr.memberId !== editingMember.id &&
                  adminRoleIdSet.has(msr.standingRoleId)
              );
              const keepsAdminAfter = validSelectedRoleIds.some((id) =>
                adminRoleIdSet.has(id)
              );
              if (hadAdminBefore && !hasOtherAdmin && !keepsAdminAfter) {
                onToast('최소 1명의 회기 관리자 직책은 유지해야 합니다.');
                return;
              }

              onUpdateSnapshot((prev) => {
                const preservedRoles = prev.memberStandingRoles.filter(
                  (msr) =>
                    !(
                      msr.termId === activeTerm.id &&
                      msr.memberId === editingMember.id
                    )
                );
                const nextRoles: MemberStandingRole[] = validSelectedRoleIds.map(
                  (standingRoleId) => ({
                    id: createId('msr'),
                    termId: activeTerm.id,
                    memberId: editingMember.id,
                    standingRoleId,
                  })
                );
                return {
                  ...prev,
                  members: prev.members.map((m) =>
                    m.id === editingMember.id
                      ? {
                          ...m,
                          name: trimmedName,
                          email: trimmedEmail,
                          avatarColor: editingMember.avatarColor,
                        }
                      : m
                  ),
                  memberStandingRoles: [...preservedRoles, ...nextRoles],
                  rotationSchedules: (prev.rotationSchedules || []).map((sched) => ({
                    ...sched,
                    slots: sched.slots.map((slot) =>
                      slot.memberId === editingMember.id
                        ? { ...slot, assigneeName: trimmedName }
                        : slot
                    ),
                  })),
                };
              });
              setMemberModalOpen(false);
              onToast(`"${trimmedName}" 정보 및 직책을 수정했습니다.`);
            }}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor={`${idPrefix}-mem-name`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                이름
              </label>
              <input
                id={`${idPrefix}-mem-name`}
                type="text"
                required
                value={editingMember.name}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, name: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-mem-email`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                이메일
              </label>
              <input
                id={`${idPrefix}-mem-email`}
                type="email"
                value={editingMember.email}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, email: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                아바타 색상
              </span>
              <ColorTokenPicker
                value={editingMember.avatarColor}
                onChange={(c) =>
                  setEditingMember({ ...editingMember, avatarColor: c })
                }
              />
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                직책 태그 ({activeTerm.name})
              </span>
              <StandingRoleTagPicker
                standingRoles={standingRoles}
                selectedRoleIds={editingMemberRoleIds}
                onChange={setEditingMemberRoleIds}
                ariaLabel={`${editingMember.name} 직책 태그 편집`}
                isRoleDeselectBlocked={isEditingRoleDeselectBlocked}
                onBlockedDeselect={() =>
                  onToast('최소 1명의 회기 관리자 직책은 유지해야 합니다.')
                }
              />
            </div>
          </form>
        )}
      </TdsModal>

      {/* 리더 안전 삭제 확인 모달 (필수 영향 건수 경고 유지) */}
      <TdsModal
        open={deleteConfirmMembers.length > 0}
        onClose={() => setDeleteConfirmMembers([])}
        title={
          deleteConfirmMembers.length === 1
            ? `"${deleteConfirmMembers[0].name}" 리더를 삭제할까요?`
            : `선택한 리더 ${deleteConfirmMembers.length}명을 삭제할까요?`
        }
        footer={
          deleteConfirmMembers.length > 0 ? (
            <ModalActionBar
              secondary={
                <button
                  type="button"
                  onClick={() => setDeleteConfirmMembers([])}
                  className="whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-bold text-[#4E5968] transition hover:bg-[#F9FAFB]"
                >
                  취소
                </button>
              }
              primary={
                <button
                  type="button"
                  onClick={() => {
                    const safeIds = deleteConfirmMembers
                      .map((m) => m.id)
                      .filter((id) => id !== currentMemberId);
                    if (safeIds.length === 0) {
                      setDeleteConfirmMembers([]);
                      return;
                    }
                    onUpdateSnapshot((prev) => {
                      if (prev.members.length - safeIds.length < 1) {
                        return prev;
                      }
                      return removeMembersFromSnapshot(prev, safeIds);
                    });
                    setDeleteConfirmMembers([]);
                    setSelectedDeleteIds([]);
                    setBulkSelectMode(false);
                    onToast(`리더 ${safeIds.length}명을 목록에서 정리했습니다.`);
                  }}
                  className="whitespace-nowrap rounded-2xl bg-[#F04452] px-5 py-2.5 text-[13.5px] font-bold text-white tabular-nums transition hover:bg-[#D92D3B]"
                >
                  삭제하기 ({deleteConfirmMembers.length}명)
                </button>
              }
            />
          ) : undefined
        }
      >
        {deleteConfirmMembers.length > 0 && (() => {
          const targetIds = new Set(deleteConfirmMembers.map((m) => m.id));
          const affectedStanding = snapshot.memberStandingRoles.filter((r) =>
            targetIds.has(r.memberId)
          ).length;
          const affectedTf = snapshot.tfAssignments.filter((a) =>
            targetIds.has(a.memberId)
          ).length;
          const affectedTasks = snapshot.tasks.filter(
            (t) => t.assigneeMemberId && targetIds.has(t.assigneeMemberId)
          ).length;

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5 rounded-2xl bg-[#F7F8FA] p-3">
                {deleteConfirmMembers.map((m) => (
                  <span
                    key={m.id}
                    className="shrink-0 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[12px] font-bold text-[#191F28] shadow-2xs"
                  >
                    {m.name}
                  </span>
                ))}
              </div>

              <div className="rounded-2xl border border-[#FEE2E2] bg-[#FFF8F8] px-3.5 py-3 text-[12.5px] leading-relaxed text-[#4E5968]">
                <p className="font-bold text-[#C81E2B]">함께 정리되는 연결 정보</p>
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12px] tabular-nums">
                  <li>{ROLE_TERMS.standingPosition} 배정: {affectedStanding}건 해제</li>
                  <li>행사 TF 배정: {affectedTf}건 해제</li>
                  <li>개인 지정 업무: {affectedTasks}건 미배정 전환</li>
                  <li>순번표 기존 이름 텍스트는 보존됩니다.</li>
                </ul>
              </div>
            </div>
          );
        })()}
      </TdsModal>
    </div>
  );
};
