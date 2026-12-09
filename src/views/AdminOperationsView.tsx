import React, { useMemo, useState } from 'react';
import { CalendarRange, Send, Shield } from 'lucide-react';
import {
  AdminOperationsSubTab,
  AppSnapshot,
  DriveQuotaInfo,
  FiscalTerm,
  Member,
} from '../types/domain';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  CloudWorkspaceStatus,
  RepositoryMode,
} from '../repositories/DataRepository';
import { getMemberEffectiveCapabilities } from '../utils/permissions';
import {
  ManualReminderModal,
  ManualReminderPayload,
} from '../components/ManualReminderModal';
import {
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
  SectionHeader,
  SubGroupHeader,
} from '../components/UiPrimitives';
import { TermStudioView } from './TermStudioView';

interface AdminOperationsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  subTab: AdminOperationsSubTab;
  onChangeSubTab: (tab: AdminOperationsSubTab) => void;
  onSendCustomReminder: (payload: ManualReminderPayload) => Promise<void>;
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
  onOpenOrgChart: () => void;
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
}

/**
 * IA v2.1 임원 전용 5번째 1차 탭 '운영'.
 * - [알림 발송]: 임원 수동 푸시 발송 정본 및 최근 발송 기록.
 * - [멤버 · 직책]: 가입 승인 대기 · 임원 직책 권한 · TF 역할.
 * - [회기 · 템플릿]: 새 회기 · 업무 단계 · 행사 템플릿 · Google/AI 연동.
 */
export const AdminOperationsView: React.FC<AdminOperationsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  subTab,
  onChangeSubTab,
  onSendCustomReminder,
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
  pendingAccessCount = 0,
  accessRequestsLoading = false,
  onRefreshAccessRequests,
  onApproveAccessRequests,
  onRejectAccessRequests,
  onRemoveAccessRequests,
}) => {
  const [composeOpen, setComposeOpen] = useState(false);

  const capabilities = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  // 최근 수동 발송 기록 (중복 수신자 묶어서 최근 발송 건 표시)
  const recentBroadcasts = useMemo(() => {
    const manualLogs = snapshot.notificationLogs.filter(
      (l) => l.kind === 'MANUAL_REMINDER'
    );
    const grouped = new Map<
      string,
      { title: string; body: string; createdAt: string; recipientCount: number }
    >();
    manualLogs.forEach((log) => {
      const bucketKey = `${log.title}::${log.createdAt.slice(0, 16)}`;
      const existing = grouped.get(bucketKey);
      if (existing) {
        existing.recipientCount += 1;
      } else {
        grouped.set(bucketKey, {
          title: log.title,
          body: log.body,
          createdAt: log.createdAt,
          recipientCount: 1,
        });
      }
    });
    return Array.from(grouped.values()).slice(0, 12);
  }, [snapshot.notificationLogs]);

  const canSendNotify =
    capabilities.canSendReminders ||
    capabilities.canManageAllEvents ||
    capabilities.canManageTerm;

  const tabItems = useMemo(() => {
    const items: Array<{
      id: AdminOperationsSubTab;
      label: string;
      shortLabel?: string;
      icon: React.ReactNode;
      count?: number;
    }> = [];
    if (canSendNotify) {
      items.push({
        id: 'notify',
        label: '알림 발송',
        shortLabel: '알림',
        icon: <Send className="h-3.5 w-3.5" />,
      });
    }
    if (capabilities.canManageTerm) {
      items.push(
        {
          id: 'members',
          label: '멤버 · 직책',
          shortLabel: '멤버',
          icon: <Shield className="h-3.5 w-3.5" />,
          count: pendingAccessCount > 0 ? pendingAccessCount : undefined,
        },
        {
          id: 'term',
          label: '회기 · 템플릿',
          shortLabel: '회기',
          icon: <CalendarRange className="h-3.5 w-3.5" />,
        }
      );
    }
    return items;
  }, [canSendNotify, capabilities.canManageTerm, pendingAccessCount]);

  const effectiveSubTab: AdminOperationsSubTab = tabItems.some(
    (t) => t.id === subTab
  )
    ? subTab
    : tabItems[0]?.id || 'notify';

  return (
    <div className="space-y-2.5 md:space-y-4">
      <PageHeaderChrome
        title="운영"
        tabs={
          tabItems.length > 1 ? (
            <div className="w-full sm:w-auto sm:min-w-[360px]">
              <ResponsiveTabStrip
                variant="segment"
                equalWidth
                ariaLabel="임원 운영 메뉴"
                value={effectiveSubTab}
                onChange={onChangeSubTab}
                items={tabItems}
              />
            </div>
          ) : undefined
        }
      />

      {/* 1. 임원 수동 알림 발송 정본 (발송 액션 존 vs 이력 참고 존 분리) */}
      {effectiveSubTab === 'notify' && (
        <div className="space-y-3 md:space-y-5">
          <ContentZone variant="action">
            <SectionHeader
              title="알림 발송"
              action={
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" />
                  <span>알림 작성</span>
                </button>
              }
            />
          </ContentZone>

          <ContentZone variant="reference" className="space-y-3">
            <SubGroupHeader
              label="발송 이력"
              count={`${recentBroadcasts.length}건`}
              tone="default"
            />
            {recentBroadcasts.length === 0 ? (
              <EmptyStateCard
                compact
                icon={<Send className="h-5 w-5 text-[#8B95A1]" />}
                title="발송 이력이 없어요"
              />
            ) : (
              <div className="divide-y divide-[#E7ECF2]">
                {recentBroadcasts.map((item, idx) => (
                  <div
                    key={`${item.createdAt}-${idx}`}
                    className="py-3 first:pt-1 last:pb-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13.5px] font-semibold text-[#191F28]">
                        {item.title}
                      </p>
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] ring-1 ring-[#D6E4FF] tabular-nums">
                        {item.recipientCount}명 발송
                      </span>
                    </div>
                    {item.body && (
                      <p className="type-prose mt-1 line-clamp-2 text-[12.5px]">
                        {item.body}
                      </p>
                    )}
                    <p className="type-meta mt-1 text-[11px]">
                      {new Date(item.createdAt).toLocaleString('ko-KR', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </ContentZone>
        </div>
      )}

      {/* 3. 멤버 · 직책 · TF 역할 */}
      {effectiveSubTab === 'members' && (
        <TermStudioView
          key="studio-members"
          embeddedGroup="members"
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMemberId={currentMember.id}
          canManageTerm={capabilities.canManageTerm}
          canManageFinance={capabilities.canManageFinance}
          driveQuota={driveQuota}
          onUpdateSnapshot={onUpdateSnapshot}
          onCreateNewTerm={onCreateNewTerm}
          onSwitchTerm={onSwitchTerm}
          onSyncMasterSheet={onSyncMasterSheet}
          onOpenOrgChart={onOpenOrgChart}
          onToast={onToast}
          repositoryMode={repositoryMode}
          cloudStatus={cloudStatus}
          onSyncCloudNow={onSyncCloudNow}
          onReconnectGoogle={onReconnectGoogle}
          onShareWorkspaceDriveFolder={onShareWorkspaceDriveFolder}
          onEnsureFinanceVault={onEnsureFinanceVault}
          onSyncFinanceFolderPermissions={onSyncFinanceFolderPermissions}
          onConnectWorkspaceFolder={onConnectWorkspaceFolder}
          onSignOutGoogle={onSignOutGoogle}
          accessRequests={accessRequests}
          pendingAccessCount={pendingAccessCount}
          accessRequestsLoading={accessRequestsLoading}
          onRefreshAccessRequests={onRefreshAccessRequests}
          onApproveAccessRequests={onApproveAccessRequests}
          onRejectAccessRequests={onRejectAccessRequests}
          onRemoveAccessRequests={onRemoveAccessRequests}
        />
      )}

      {/* 4. 회기 · 업무 단계 · 행사 템플릿 · 연동 */}
      {effectiveSubTab === 'term' && (
        <TermStudioView
          key="studio-term"
          embeddedGroup="term"
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMemberId={currentMember.id}
          canManageTerm={capabilities.canManageTerm}
          canManageFinance={capabilities.canManageFinance}
          driveQuota={driveQuota}
          onUpdateSnapshot={onUpdateSnapshot}
          onCreateNewTerm={onCreateNewTerm}
          onSwitchTerm={onSwitchTerm}
          onSyncMasterSheet={onSyncMasterSheet}
          onOpenOrgChart={onOpenOrgChart}
          onToast={onToast}
          repositoryMode={repositoryMode}
          cloudStatus={cloudStatus}
          onSyncCloudNow={onSyncCloudNow}
          onReconnectGoogle={onReconnectGoogle}
          onShareWorkspaceDriveFolder={onShareWorkspaceDriveFolder}
          onEnsureFinanceVault={onEnsureFinanceVault}
          onSyncFinanceFolderPermissions={onSyncFinanceFolderPermissions}
          onConnectWorkspaceFolder={onConnectWorkspaceFolder}
          onSignOutGoogle={onSignOutGoogle}
          accessRequests={accessRequests}
          pendingAccessCount={pendingAccessCount}
          accessRequestsLoading={accessRequestsLoading}
          onRefreshAccessRequests={onRefreshAccessRequests}
          onApproveAccessRequests={onApproveAccessRequests}
          onRejectAccessRequests={onRejectAccessRequests}
          onRemoveAccessRequests={onRemoveAccessRequests}
        />
      )}

      <ManualReminderModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        initialTargetMode="MEMBERS"
        allowGroups
        onSend={onSendCustomReminder}
        onToast={onToast}
      />
    </div>
  );
};
