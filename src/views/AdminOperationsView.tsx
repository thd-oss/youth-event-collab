import React, { useMemo, useState } from 'react';
import { Layers, Send, Settings, Sparkles, Users } from 'lucide-react';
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
import {
  canManageDayRunSheet,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import { createId } from '../utils/scheduleEngine';
import { formatKoreanShortDate } from '../utils/temporalBridge';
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
} from '../components/UiPrimitives';
import { AdminMembersTab } from '../components/admin/AdminMembersTab';
import { AdminTemplatesTab } from '../components/admin/AdminTemplatesTab';
import { AdminSettingsTab } from '../components/admin/AdminSettingsTab';
import { AdminAiAssistantTab } from '../components/admin/AdminAiAssistantTab';

interface AdminOperationsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  subTab: AdminOperationsSubTab;
  onChangeSubTab: (tab: AdminOperationsSubTab) => void;
  onSendCustomReminder: (payload: ManualReminderPayload) => Promise<void>;
  driveQuota: DriveQuotaInfo | null;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onOpenTermSwitcher: () => void;
  onSyncMasterSheet: (direction: 'push' | 'pull') => Promise<void>;
  onToast: (message: string) => void;
  repositoryMode?: RepositoryMode;
  cloudStatus?: CloudWorkspaceStatus | null;
  onReconnectGoogle?: () => Promise<void>;
  onShareWorkspaceDriveFolder?: () => Promise<void>;
  onEnsureFinanceVault?: (
    folderIdOrUrl?: string
  ) => Promise<{ folderId: string; folderUrl: string } | null>;
  onSyncFinanceFolderPermissions?: (revokeUnlisted?: boolean) => Promise<void>;
  onConnectWorkspaceFolder?: (folderIdOrUrl: string) => Promise<void>;
  accessRequests?: AccessRequestItem[];
  pendingAccessCount?: number;
  accessRequestsLoading?: boolean;
  onRefreshAccessRequests?: () => Promise<void>;
  onApproveAccessRequests?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onRejectAccessRequests?: (emails: string[]) => Promise<void>;
  onRemoveAccessRequests?: (emails: string[]) => Promise<void>;
  onOpenHome?: () => void;
}

/**
 * 임원 전용 '운영' 탭 (단일 1단 평탄화 5탭 구조).
 * - [알림]: 임원 수동 알림 작성 및 발송 이력 통합 카드
 * - [AI 비서]: 협업 DB 기반 질의응답 · 광고문구/공지 작성
 * - [멤버]: 접근 승인 대기 · 등록된 리더십 · 임원 직책
 * - [템플릿]: 행사 템플릿 · 업무 단계 · TF 세부 역할
 * - [설정]: 워크스페이스 · 회기 · 권한 공유 · 재정 보안 · 마스터 시트 · 고급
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
  onOpenTermSwitcher,
  onSyncMasterSheet,
  onToast,
  repositoryMode,
  cloudStatus,
  onReconnectGoogle,
  onShareWorkspaceDriveFolder,
  onEnsureFinanceVault,
  onSyncFinanceFolderPermissions,
  onConnectWorkspaceFolder,
  accessRequests = [],
  pendingAccessCount = 0,
  accessRequestsLoading = false,
  onRefreshAccessRequests,
  onApproveAccessRequests,
  onRejectAccessRequests,
  onRemoveAccessRequests,
  onOpenHome,
}) => {
  const [composeOpen, setComposeOpen] = useState(false);
  const [composePrefill, setComposePrefill] = useState<{
    title: string;
    body: string;
  } | null>(null);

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
  const canManageRunSheet = useMemo(
    () => canManageDayRunSheet(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const tabItems = useMemo(() => {
    const items: Array<{
      id: AdminOperationsSubTab;
      label: string;
      icon: React.ReactNode;
      count?: number;
    }> = [];
    if (canSendNotify) {
      items.push({
        id: 'notify',
        label: '알림',
        icon: <Send className="h-3.5 w-3.5" />,
      });
    }
    items.push({
      id: 'ai',
      label: 'AI 비서',
      icon: <Sparkles className="h-3.5 w-3.5" />,
    });
    if (capabilities.canManageTerm) {
      items.push(
        {
          id: 'members',
          label: '멤버',
          icon: <Users className="h-3.5 w-3.5" />,
          count: pendingAccessCount > 0 ? pendingAccessCount : undefined,
        },
        {
          id: 'templates',
          label: '템플릿',
          icon: <Layers className="h-3.5 w-3.5" />,
        },
        {
          id: 'settings',
          label: '설정',
          icon: <Settings className="h-3.5 w-3.5" />,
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
    <div className="space-y-t5">
      <PageHeaderChrome
        title="운영"
        tabs={
          tabItems.length > 1 ? (
            <div className="w-full sm:w-auto sm:min-w-[440px]">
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

      {/* 1. 알림: 단일 통합 카드로 발송 작성과 발송 이력 통합 */}
      {effectiveSubTab === 'notify' && (
        <ContentZone variant="action" className="space-y-t3">
          <SectionHeader
            title="발송 이력"
            badge={`${recentBroadcasts.length}건`}
            action={
              <button
                type="button"
                onClick={() => {
                  setComposePrefill(null);
                  setComposeOpen(true);
                }}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span>알림 작성</span>
              </button>
            }
          />
          {recentBroadcasts.length === 0 ? (
            <EmptyStateCard
              compact
              icon={<Send className="h-5 w-5 text-ink-subtle" />}
              title="발송 이력이 없어요"
            />
          ) : (
            <div className="divide-y divide-[#E7ECF2]">
              {recentBroadcasts.map((item, idx) => (
                <div
                  key={`${item.createdAt}-${idx}`}
                  className="py-3 first:pt-1 last:pb-0.5"
                >
                  <div className="flex items-center justify-between gap-t2">
                    <p className="truncate text-[13.5px] font-semibold text-ink-primary">
                      {item.title}
                    </p>
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] font-bold text-brand-primary ring-1 ring-[#D6E4FF] tabular-nums">
                      {item.recipientCount}명 발송
                    </span>
                  </div>
                  {item.body && (
                    <p className="type-prose mt-t1 line-clamp-2 text-[12.5px]">
                      {item.body}
                    </p>
                  )}
                  <p className="type-meta mt-t1 text-[11px]">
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
      )}

      {/* 2. AI 비서: 협업 DB 기반 질의응답 · 광고문구 작성 */}
      {effectiveSubTab === 'ai' && (
        <AdminAiAssistantTab
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onCreateAnnouncement={
            canSendNotify
              ? (draft) => {
                  setComposePrefill(draft);
                  setComposeOpen(true);
                }
              : undefined
          }
          onImportRunSheetItems={
            canManageRunSheet
              ? (dateIso, items) => {
                  const nowIso = new Date().toISOString();
                  onUpdateSnapshot((prev) => {
                    const existingForDate = (prev.dayRunSheetItems || []).filter(
                      (i) => i.termId === activeTerm.id && i.dateIso === dateIso
                    );
                    let sortCursor = existingForDate.reduce(
                      (max, i) => Math.max(max, i.sortOrder || 0),
                      0
                    );
                    const created = items.map((item) => {
                      sortCursor += 10;
                      return {
                        id: createId('rs'),
                        termId: activeTerm.id,
                        dateIso,
                        slot: item.slot,
                        ...(item.timeLabel ? { timeLabel: item.timeLabel } : {}),
                        title: item.title,
                        ...(item.note ? { note: item.note } : {}),
                        ...(item.assigneeMemberId
                          ? { assigneeMemberId: item.assigneeMemberId }
                          : {}),
                        ...(item.assigneeText
                          ? { assigneeText: item.assigneeText }
                          : {}),
                        done: false,
                        sortOrder: sortCursor,
                        createdByMemberId: currentMember.id,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      };
                    });
                    return {
                      ...prev,
                      dayRunSheetItems: [
                        ...(prev.dayRunSheetItems || []),
                        ...created,
                      ],
                    };
                  });
                  onToast(
                    `${formatKoreanShortDate(dateIso)} 런시트에 ${items.length}건을 등록했습니다.`
                  );
                }
              : undefined
          }
          onOpenHome={onOpenHome}
          onToast={onToast}
        />
      )}

      {/* 3. 멤버: 접근 승인 대기 · 등록된 리더십 · 임원 직책 */}
      {effectiveSubTab === 'members' && capabilities.canManageTerm && (
        <AdminMembersTab
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMemberId={currentMember.id}
          repositoryMode={repositoryMode}
          accessRequests={accessRequests}
          pendingAccessCount={pendingAccessCount}
          accessRequestsLoading={accessRequestsLoading}
          onRefreshAccessRequests={onRefreshAccessRequests}
          onApproveAccessRequests={onApproveAccessRequests}
          onRejectAccessRequests={onRejectAccessRequests}
          onRemoveAccessRequests={onRemoveAccessRequests}
          onUpdateSnapshot={onUpdateSnapshot}
          onToast={onToast}
        />
      )}

      {/* 3. 템플릿: 행사 템플릿 · 업무 단계 · TF 세부 역할 */}
      {effectiveSubTab === 'templates' && capabilities.canManageTerm && (
        <AdminTemplatesTab
          snapshot={snapshot}
          activeTerm={activeTerm}
          onUpdateSnapshot={onUpdateSnapshot}
          onToast={onToast}
        />
      )}

      {/* 4. 설정: 워크스페이스 · 회기 · 권한 공유 · 재정 보안 · 마스터 시트 · 고급 */}
      {effectiveSubTab === 'settings' && capabilities.canManageTerm && (
        <AdminSettingsTab
          snapshot={snapshot}
          activeTerm={activeTerm}
          canManageFinance={capabilities.canManageFinance}
          driveQuota={driveQuota}
          repositoryMode={repositoryMode}
          cloudStatus={cloudStatus}
          onUpdateSnapshot={onUpdateSnapshot}
          onOpenTermSwitcher={onOpenTermSwitcher}
          onSyncMasterSheet={onSyncMasterSheet}
          onReconnectGoogle={onReconnectGoogle}
          onShareWorkspaceDriveFolder={onShareWorkspaceDriveFolder}
          onEnsureFinanceVault={onEnsureFinanceVault}
          onSyncFinanceFolderPermissions={onSyncFinanceFolderPermissions}
          onConnectWorkspaceFolder={onConnectWorkspaceFolder}
          onToast={onToast}
        />
      )}

      <ManualReminderModal
        open={composeOpen}
        onClose={() => {
          setComposeOpen(false);
          setComposePrefill(null);
        }}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        initialTargetMode="MEMBERS"
        initialTitle={composePrefill?.title || ''}
        initialBody={composePrefill?.body || ''}
        allowGroups
        onSend={onSendCustomReminder}
        onToast={onToast}
      />
    </div>
  );
};
