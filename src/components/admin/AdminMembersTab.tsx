import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  KeyRound,
  Plus,
  Search,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_TOKENS,
  FiscalTerm,
  Member,
  MemberStandingRole,
  StandingRoleDef,
} from '../../types/domain';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
  RepositoryMode,
} from '../../repositories/DataRepository';
import { ORG_VISIBILITY_TERMS, ROLE_TERMS } from '../../constants/terminology';
import {
  canManageOrgChartLock,
  cleanupDeletedStandingRoleRefs,
  wouldLeaveZeroTermAdmins,
} from '../../utils/permissions';
import { createId } from '../../utils/scheduleEngine';
import { ConfirmActionModal } from '../ConfirmActionModal';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  EmptyStateCard,
  ExpandableMemberChips,
  MemberAvatar,
  RolePill,
  SectionHeader,
} from '../UiPrimitives';
import { AccessApprovalQueueCard } from './AccessApprovalQueueCard';
import {
  AddMemberModal,
  createNewMemberRecord,
  DeleteMembersConfirmModal,
  EditMemberModal,
  InviteCodesModal,
} from './MemberManageModals';
import { StandingRoleEditModal } from './StandingRoleEditModal';

const PermissionTag: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => (
  <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-secondary ring-1 ring-line">
    {children}
  </span>
);

export interface AdminMembersTabProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMemberId: string;
  repositoryMode?: RepositoryMode;
  accessRequests?: AccessRequestItem[];
  pendingAccessCount?: number;
  accessRequestsLoading?: boolean;
  onRefreshAccessRequests?: () => Promise<void>;
  onApproveAccessRequests?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onRejectAccessRequests?: (emails: string[]) => Promise<void>;
  onRemoveAccessRequests?: (emails: string[]) => Promise<void>;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onToast: (message: string) => void;
}

/**
 * 운영 > [멤버] 1단 탭.
 * - ① 접근 승인 대기 (단일 정본) ② 등록된 리더십 (검색 · + 리더 추가 모달 · ⋯ 초대 코드/선택 정리)
 *   ③ 임원 직책 (150개 멤버 칩 벽 제거 → 배정 임원 요약 + 통합 편집 모달).
 */
export const AdminMembersTab: React.FC<AdminMembersTabProps> = ({
  snapshot,
  activeTerm,
  currentMemberId,
  repositoryMode,
  accessRequests = [],
  pendingAccessCount = 0,
  accessRequestsLoading = false,
  onRefreshAccessRequests,
  onApproveAccessRequests,
  onRejectAccessRequests,
  onRemoveAccessRequests,
  onUpdateSnapshot,
  onToast,
}) => {
  const [memberSearch, setMemberSearch] = useState('');
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [deleteConfirmMembers, setDeleteConfirmMembers] = useState<Member[]>(
    []
  );

  const [editingSr, setEditingSr] = useState<StandingRoleDef | null>(null);
  const [srModalOpen, setSrModalOpen] = useState(false);
  const [pendingDeleteSr, setPendingDeleteSr] =
    useState<StandingRoleDef | null>(null);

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

  const canManageOrgLock = useMemo(
    () => canManageOrgChartLock(snapshot, activeTerm.id, currentMemberId),
    [snapshot, activeTerm.id, currentMemberId]
  );

  const orgLockedRoleIdSet = useMemo(
    () =>
      new Set(
        standingRoles
          .filter((r) => r.capabilities.canAccessLockedOrgChart)
          .map((r) => r.id)
      ),
    [standingRoles]
  );

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const activeTermEventIds = useMemo(
    () =>
      new Set(
        snapshot.events
          .filter((e) => e.termId === activeTerm.id)
          .map((e) => e.id)
      ),
    [snapshot.events, activeTerm.id]
  );

  const getMemberTermRoles = (memberId: string): StandingRoleDef[] =>
    snapshot.memberStandingRoles
      .filter((msr) => msr.termId === activeTerm.id && msr.memberId === memberId)
      .map((msr) => standingRoleById.get(msr.standingRoleId))
      .filter((r): r is StandingRoleDef => Boolean(r))
      .sort((a, b) => a.sortOrder - b.sortOrder);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return snapshot.members;
    return snapshot.members.filter((m) => {
      if (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q)
      ) {
        return true;
      }
      return getMemberTermRoles(m.id).some((r) =>
        r.name.toLowerCase().includes(q)
      );
    });
  }, [snapshot.members, memberSearch, snapshot.memberStandingRoles, standingRoleById, activeTerm.id]);

  const effectivePendingAccessCount = useMemo(() => {
    const fromList = accessRequests.filter((r) => r.status === 'pending').length;
    return Math.max(pendingAccessCount, fromList);
  }, [accessRequests, pendingAccessCount]);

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
        canAccessLockedOrgChart: false,
      },
    });
    setSrModalOpen(true);
  };

  const leaderOverflowItems: ActionOverflowMenuItem[] = [
    {
      id: 'invites',
      label: `초대 코드 관리 (${snapshot.inviteCodes.length})`,
      icon: <KeyRound className="h-4 w-4 text-brand-primary" />,
      onClick: () => setInviteModalOpen(true),
    },
  ];
  if (snapshot.members.length > 1) {
    leaderOverflowItems.push({
      id: 'bulk',
      label: bulkSelectMode ? '선택 정리 종료' : '리더 선택 정리',
      icon: <Users className="h-4 w-4" />,
      onClick: () => {
        setBulkSelectMode((v) => !v);
        setSelectedDeleteIds([]);
      },
    });
  }

  return (
    <div className="space-y-t5">
      {/* 1. 접근 승인 대기 (단일 정본) */}
      {repositoryMode === 'google_direct' && (
        <AccessApprovalQueueCard
          snapshot={snapshot}
          activeTermId={activeTerm.id}
          requests={accessRequests}
          pendingCount={effectivePendingAccessCount}
          loading={accessRequestsLoading}
          standingRoles={standingRoles}
          members={snapshot.members}
          memberStandingRoles={snapshot.memberStandingRoles}
          onEditMember={(m) => setEditingMember(m)}
          onRefresh={onRefreshAccessRequests}
          onApprove={onApproveAccessRequests}
          onReject={onRejectAccessRequests}
          onRemove={onRemoveAccessRequests}
        />
      )}

      {/* 2. 등록된 리더십 (단일 Primary CTA '+ 리더 추가' + ⋯ 초대코드/선택정리) */}
      <ContentZone variant="action" className="space-y-t4">
        <SectionHeader
          title="리더십"
          badge={
            <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary tabular-nums">
              {snapshot.members.length}명
            </span>
          }
          action={
            bulkSelectMode ? (
              <div className="flex shrink-0 items-center gap-t2">
                <button
                  type="button"
                  disabled={selectedDeleteIds.length === 0}
                  onClick={() => {
                    const targets = snapshot.members.filter((m) =>
                      selectedDeleteIds.includes(m.id)
                    );
                    if (targets.length > 0) setDeleteConfirmMembers(targets);
                  }}
                  className="min-h-[34px] shrink-0 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3 py-1.5 text-[12px] font-bold text-[#C81E2B] tabular-nums transition hover:bg-[#FFD7DC] disabled:opacity-40"
                >
                  선택 삭제 ({selectedDeleteIds.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBulkSelectMode(false);
                    setSelectedDeleteIds([]);
                  }}
                  className="min-h-[34px] shrink-0 whitespace-nowrap rounded-xl bg-surface-canvas px-3 py-1.5 text-[12px] font-bold text-ink-secondary transition hover:bg-line"
                >
                  취소
                </button>
              </div>
            ) : (
              <div className="flex shrink-0 items-center gap-t2">
                <button
                  type="button"
                  onClick={() => setAddMemberOpen(true)}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover active:scale-[0.97]"
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>리더 추가</span>
                </button>
                <ActionOverflowMenu
                  label="리더십 추가 메뉴"
                  items={leaderOverflowItems}
                />
              </div>
            )
          }
        />

        {snapshot.members.length > 5 && (
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
            />
            <input
              type="text"
              aria-label="리더 검색"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="이름, 이메일, 직책 검색"
              className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-9 pl-8 text-[16px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white sm:text-[13px]"
            />
            {memberSearch && (
              <button
                type="button"
                onClick={() => setMemberSearch('')}
                aria-label="검색어 지우기"
                className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-ink-subtle hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {filteredMembers.length === 0 ? (
          <EmptyStateCard compact title="일치하는 리더가 없어요" />
        ) : (
          <div className="divide-y divide-surface-canvas md:grid md:grid-cols-2 md:gap-x-t4 md:divide-y-0">
            {filteredMembers.map((m) => {
              const isSelf = m.id === currentMemberId;
              const canDelete = !isSelf && snapshot.members.length > 1;
              const isChecked = selectedDeleteIds.includes(m.id);
              const assignedRoles = getMemberTermRoles(m.id);
              const tfCount = snapshot.tfAssignments.filter(
                (a) => a.memberId === m.id && activeTermEventIds.has(a.eventId)
              ).length;

              return (
                <div
                  key={m.id}
                  className="flex items-center gap-t2 py-2.5 md:border-b md:border-surface-canvas"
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
                      className="ui-target-btn shrink-0 text-ink-secondary disabled:opacity-30"
                    >
                      {isChecked ? (
                        <CheckSquare className="h-4 w-4 text-[#C81E2B]" />
                      ) : (
                        <Square className="h-4 w-4 text-ink-subtle" />
                      )}
                    </button>
                  )}

                  <MemberAvatar
                    name={m.name}
                    colorToken={m.avatarColor}
                    size="xs"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-t2">
                      <span className="shrink-0 whitespace-nowrap text-[13.5px] font-bold text-ink-primary">
                        {m.name}
                      </span>
                      {isSelf && (
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary">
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
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF2F6] px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-secondary tabular-nums">
                          TF {tfCount}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11.5px] text-ink-muted">
                      {m.email}
                    </p>
                  </div>

                  {!bulkSelectMode && (
                    <ActionOverflowMenu
                      compact
                      label={`${m.name} 관리`}
                      items={[
                        {
                          id: 'edit',
                          label: '정보 · 직책 편집',
                          icon: <Edit3 className="h-4 w-4" />,
                          onClick: () => setEditingMember(m),
                        },
                        ...(canDelete
                          ? [
                              {
                                id: 'delete',
                                label: '리더 삭제',
                                icon: <Trash2 className="h-4 w-4" />,
                                tone: 'danger' as const,
                                dividerBefore: true,
                                onClick: () => setDeleteConfirmMembers([m]),
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ContentZone>

      {/* 3. 임원 직책 (150개 멤버 칩 벽 제거 → 배정 임원 요약 + 모달 통합 편집) */}
      <ContentZone variant="reference" className="space-y-t4">
        <SectionHeader
          title={ROLE_TERMS.standingPosition}
          tone="reference"
          badge={
            <span className="rounded-md bg-white px-2 py-0.5 text-[11.5px] font-bold text-ink-secondary ring-1 ring-line tabular-nums">
              {standingRoles.length}개
            </span>
          }
          action={
            <button
              type="button"
              onClick={openNewStandingRole}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>직책 추가</span>
            </button>
          }
        />

        {standingRoles.length === 0 ? (
          <EmptyStateCard compact title="등록된 임원 직책이 없어요" />
        ) : (
          <div className="grid grid-cols-1 gap-t3 md:grid-cols-2">
            {standingRoles.map((role) => {
              const assignedNames = snapshot.memberStandingRoles
                .filter(
                  (msr) =>
                    msr.termId === activeTerm.id &&
                    msr.standingRoleId === role.id
                )
                .map((msr) => memberById.get(msr.memberId)?.name)
                .filter((n): n is string => Boolean(n));

              return (
                <div
                  key={role.id}
                  className="space-y-t3 rounded-2xl border border-line bg-white p-t3"
                >
                  <div className="flex items-start justify-between gap-t2">
                    <div className="min-w-0 flex-1 space-y-t1">
                      <div className="flex flex-wrap items-center gap-t2">
                        <RolePill
                          label={role.name}
                          colorToken={role.colorToken}
                          size="sm"
                          prefixDot
                        />
                        <span className="text-[11.5px] font-semibold text-ink-subtle tabular-nums">
                          {assignedNames.length}명
                        </span>
                      </div>
                      {role.description && (
                        <p className="text-ko-wrap text-[12px] text-ink-muted">
                          {role.description}
                        </p>
                      )}
                    </div>

                    <ActionOverflowMenu
                      compact
                      label={`${role.name} 관리`}
                      items={[
                        {
                          id: 'edit',
                          label: '직책 · 담당자 편집',
                          icon: <Edit3 className="h-4 w-4" />,
                          onClick: () => {
                            setEditingSr(role);
                            setSrModalOpen(true);
                          },
                        },
                        {
                          id: 'delete',
                          label: '직책 삭제',
                          icon: <Trash2 className="h-4 w-4" />,
                          tone: 'danger',
                          dividerBefore: true,
                          onClick: () => setPendingDeleteSr(role),
                        },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-t1">
                    {role.capabilities.isPrimaryTfContact && (
                      <PermissionTag>대표 소통 창구</PermissionTag>
                    )}
                    {role.capabilities.canManageTerm && (
                      <PermissionTag>관리자</PermissionTag>
                    )}
                    {role.capabilities.canManageAllEvents && (
                      <PermissionTag>전 행사 관리</PermissionTag>
                    )}
                    {role.capabilities.canSendReminders && (
                      <PermissionTag>전역 알림</PermissionTag>
                    )}
                    {role.capabilities.canManageFinance && (
                      <PermissionTag>회계·사역비</PermissionTag>
                    )}
                    {role.capabilities.canAccessLockedOrgChart && (
                      <PermissionTag>
                        {ORG_VISIBILITY_TERMS.rolePermissionTag}
                      </PermissionTag>
                    )}
                  </div>

                  <div className="border-t border-surface-canvas pt-2">
                    <ExpandableMemberChips
                      names={assignedNames}
                      emptyText="담당자 미배정"
                      size="xs"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ContentZone>

      {/* 모달 4종 */}
      <AddMemberModal
        open={addMemberOpen}
        activeTerm={activeTerm}
        standingRoles={
          canManageOrgLock
            ? standingRoles
            : standingRoles.filter((r) => !orgLockedRoleIdSet.has(r.id))
        }
        onClose={() => setAddMemberOpen(false)}
        onAddMember={({ name, email, roleIds }) => {
          const validRoleIds = Array.from(
            new Set(
              roleIds.filter(
                (id) =>
                  standingRoleById.has(id) &&
                  (canManageOrgLock || !orgLockedRoleIdSet.has(id))
              )
            )
          );
          onUpdateSnapshot((prev) => {
            const newMem = createNewMemberRecord(
              prev.workspace.id,
              prev.members.length,
              name,
              email
            );
            return {
              ...prev,
              members: [...prev.members, newMem],
              memberStandingRoles: [
                ...prev.memberStandingRoles,
                ...validRoleIds.map((standingRoleId) => ({
                  id: createId('msr'),
                  termId: activeTerm.id,
                  memberId: newMem.id,
                  standingRoleId,
                })),
              ],
            };
          });
          onToast('새 리더십 멤버를 등록했습니다.');
        }}
      />

      <EditMemberModal
        open={Boolean(editingMember)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        member={editingMember}
        standingRoles={standingRoles}
        onClose={() => setEditingMember(null)}
        onToast={onToast}
        onSave={(updatedMember, nextRoleIds) => {
          if (!canManageOrgLock) {
            const prevProtected = new Set(
              snapshot.memberStandingRoles
                .filter(
                  (msr) =>
                    msr.termId === activeTerm.id &&
                    msr.memberId === updatedMember.id &&
                    orgLockedRoleIdSet.has(msr.standingRoleId)
                )
                .map((msr) => msr.standingRoleId)
            );
            const nextProtected = new Set(
              nextRoleIds.filter((rid) => orgLockedRoleIdSet.has(rid))
            );
            const protectedChanged =
              prevProtected.size !== nextProtected.size ||
              Array.from(prevProtected).some((id) => !nextProtected.has(id));
            if (protectedChanged) {
              onToast(ORG_VISIBILITY_TERMS.roleAssignForbidden);
              return;
            }
          }
          onUpdateSnapshot((prev) => {
            const preserved = prev.memberStandingRoles.filter(
              (msr) =>
                !(
                  msr.termId === activeTerm.id &&
                  msr.memberId === updatedMember.id
                )
            );
            const nextRoles: MemberStandingRole[] = nextRoleIds.map(
              (standingRoleId) => ({
                id: createId('msr'),
                termId: activeTerm.id,
                memberId: updatedMember.id,
                standingRoleId,
              })
            );
            return {
              ...prev,
              members: prev.members.map((m) =>
                m.id === updatedMember.id ? updatedMember : m
              ),
              memberStandingRoles: [...preserved, ...nextRoles],
              rotationSchedules: (prev.rotationSchedules || []).map(
                (sched) => ({
                  ...sched,
                  slots: sched.slots.map((slot) =>
                    slot.memberId === updatedMember.id
                      ? { ...slot, assigneeName: updatedMember.name }
                      : slot
                  ),
                })
              ),
            };
          });
          onToast(`"${updatedMember.name}" 정보 및 직책을 수정했습니다.`);
        }}
      />

      <InviteCodesModal
        open={inviteModalOpen}
        snapshot={snapshot}
        onUpdateSnapshot={onUpdateSnapshot}
        onToast={onToast}
        onClose={() => setInviteModalOpen(false)}
      />

      <DeleteMembersConfirmModal
        snapshot={snapshot}
        activeTermId={activeTerm.id}
        currentMemberId={currentMemberId}
        targets={deleteConfirmMembers}
        onUpdateSnapshot={onUpdateSnapshot}
        onSuccess={() => {
          setSelectedDeleteIds([]);
          setBulkSelectMode(false);
        }}
        onToast={onToast}
        onClose={() => setDeleteConfirmMembers([])}
      />

      <StandingRoleEditModal
        open={srModalOpen}
        snapshot={snapshot}
        activeTerm={activeTerm}
        initialRole={editingSr}
        canManageOrgLock={canManageOrgLock}
        onClose={() => setSrModalOpen(false)}
        onToast={onToast}
        onSave={(savedRole, assignedMemberIds) => {
          if (!canManageOrgLock && orgLockedRoleIdSet.has(savedRole.id)) {
            onToast(ORG_VISIBILITY_TERMS.roleEditForbidden);
            return;
          }
          onUpdateSnapshot((prev) => {
            const exists = prev.standingRoles.some(
              (r) => r.id === savedRole.id
            );
            const rawNextRoles = exists
              ? prev.standingRoles.map((r) =>
                  r.id === savedRole.id ? savedRole : r
                )
              : [...prev.standingRoles, savedRole];
            const nextRoles = savedRole.capabilities.isPrimaryTfContact
              ? rawNextRoles.map((r) =>
                  r.termId === activeTerm.id &&
                  r.id !== savedRole.id &&
                  r.capabilities.isPrimaryTfContact
                    ? {
                        ...r,
                        capabilities: {
                          ...r.capabilities,
                          isPrimaryTfContact: false,
                        },
                      }
                    : r
                )
              : rawNextRoles;
            const preservedMsr = prev.memberStandingRoles.filter(
              (msr) =>
                !(
                  msr.termId === activeTerm.id &&
                  msr.standingRoleId === savedRole.id
                )
            );
            const nextMsr: MemberStandingRole[] = [
              ...preservedMsr,
              ...assignedMemberIds.map((memberId) => ({
                id: createId('msr'),
                termId: activeTerm.id,
                memberId,
                standingRoleId: savedRole.id,
              })),
            ];
            return {
              ...prev,
              standingRoles: nextRoles,
              memberStandingRoles: nextMsr,
            };
          });
          onToast('임원 직책 및 담당자 설정을 저장했습니다.');
        }}
      />

      <ConfirmActionModal
        open={Boolean(pendingDeleteSr)}
        title="임원 직책 삭제"
        targetName={pendingDeleteSr?.name || ''}
        impactBadges={
          pendingDeleteSr
            ? (() => {
                const cnt = snapshot.memberStandingRoles.filter(
                  (msr) =>
                    msr.termId === activeTerm.id &&
                    msr.standingRoleId === pendingDeleteSr.id
                ).length;
                return cnt > 0 ? [`배정 임원 ${cnt}명 해제`] : undefined;
              })()
            : undefined
        }
        confirmLabel="삭제하기"
        onClose={() => setPendingDeleteSr(null)}
        onConfirm={() => {
          if (!pendingDeleteSr) return;
          const target = pendingDeleteSr;
          if (!canManageOrgLock && orgLockedRoleIdSet.has(target.id)) {
            onToast(ORG_VISIBILITY_TERMS.roleDeleteForbidden);
            setPendingDeleteSr(null);
            return;
          }
          const nextRoles = snapshot.standingRoles.filter(
            (r) => r.id !== target.id
          );
          const nextMsr = snapshot.memberStandingRoles.filter(
            (msr) => msr.standingRoleId !== target.id
          );
          if (
            wouldLeaveZeroTermAdmins(snapshot, activeTerm.id, nextMsr, nextRoles)
          ) {
            onToast('최소 1명의 회기 구조 관리자는 유지해야 합니다.');
            setPendingDeleteSr(null);
            return;
          }
          onUpdateSnapshot((prev) => {
            const remainingStandingRoles = prev.standingRoles.filter(
              (r) => r.id !== target.id
            );
            const cleanedRefs = cleanupDeletedStandingRoleRefs(
              prev,
              new Set([target.id]),
              activeTerm.id,
              remainingStandingRoles
            );
            return {
              ...prev,
              ...cleanedRefs,
              standingRoles: remainingStandingRoles,
              memberStandingRoles: prev.memberStandingRoles.filter(
                (msr) => msr.standingRoleId !== target.id
              ),
            };
          });
          setPendingDeleteSr(null);
          onToast(`"${target.name}" 직책을 삭제했습니다.`);
        }}
      />
    </div>
  );
};
