import React, { useEffect, useMemo, useState } from 'react';
import { Crown, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  Member,
  TfAssignmentMode,
} from '../types/domain';
import {
  getAssignmentRoleLabel,
  getMemberStandingRoles,
  isAssignmentTfLead,
} from '../utils/permissions';
import { ConfirmActionModal } from './ConfirmActionModal';
import { useBackDismissable } from '../hooks/useBackDismissable';
import {
  ContentZone,
  EmptyStateCard,
  MemberAvatar,
  RolePill,
} from './UiPrimitives';

interface EventTfMembersPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  canManageTf: boolean;
  onAssignTf?: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf?: (eventId: string, memberId: string) => void;
  onToggleRecruitTf?: (nextRecruiting: boolean) => void;
}

/**
 * 개별 행사 작업실의 [담당 멤버] 탭.
 * - 상단 중복 탭 제목 및 중복 알림 보내기 버튼(헤더 ⋯ 정본)을 제거하고 1줄 컨트롤 바 + 단일 Primary CTA로 통일한다.
 * - TF 자원 참여 버튼은 관리자 배정 CTA와 충돌하지 않도록 Tonal 보조 버튼으로 분리한다.
 */
export const EventTfMembersPanel: React.FC<EventTfMembersPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  canManageTf,
  onAssignTf,
  onRemoveTf,
  onToggleRecruitTf,
}) => {
  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const memberMap = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const roleMap = useMemo(
    () => new Map(tfRoles.map((r) => [r.id, r])),
    [tfRoles]
  );

  const leadRoleDef = useMemo(
    () => tfRoles.find((r) => r.capabilities.canManageEventTasks) || tfRoles[0],
    [tfRoles]
  );
  const memberRoleDef = useMemo(
    () =>
      tfRoles.find((r) => !r.capabilities.canManageEventTasks) || leadRoleDef,
    [tfRoles, leadRoleDef]
  );

  const assignments = useMemo(
    () =>
      snapshot.tfAssignments
        .filter((a) => a.eventId === event.id)
        .sort((a, b) => {
          const aLead = isAssignmentTfLead(snapshot, a) ? 0 : 1;
          const bLead = isAssignmentTfLead(snapshot, b) ? 0 : 1;
          if (aLead !== bLead) return aLead - bLead;
          const aOrd = roleMap.get(a.tfRoleId)?.sortOrder ?? 99;
          const bOrd = roleMap.get(b.tfRoleId)?.sortOrder ?? 99;
          return aOrd - bOrd;
        }),
    [snapshot, event.id, roleMap]
  );

  const assignedMemberIdSet = useMemo(
    () => new Set(assignments.map((a) => a.memberId)),
    [assignments]
  );

  const availableMembers = useMemo(
    () =>
      snapshot.members
        .filter((m) => !assignedMemberIdSet.has(m.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [snapshot.members, assignedMemberIdSet]
  );

  const quickAddStandingEntries = useMemo(() => {
    return standingRoles
      .map((role) => {
        const unassignedMemberIds = Array.from(
          new Set(
            snapshot.memberStandingRoles
              .filter(
                (msr) =>
                  msr.termId === activeTerm.id &&
                  msr.standingRoleId === role.id &&
                  memberMap.has(msr.memberId) &&
                  !assignedMemberIdSet.has(msr.memberId)
              )
              .map((msr) => msr.memberId)
          )
        );
        return { role, unassignedMemberIds };
      })
      .filter((entry) => entry.unassignedMemberIds.length > 0);
  }, [
    standingRoles,
    snapshot.memberStandingRoles,
    activeTerm.id,
    memberMap,
    assignedMemberIdSet,
  ]);

  const [assignFormOpen, setAssignFormOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState(tfRoles[0]?.id || '');
  const effectiveSelectedRoleId = tfRoles.some((r) => r.id === selectedRoleId)
    ? selectedRoleId
    : tfRoles[0]?.id || '';
  const [pendingRemove, setPendingRemove] = useState<{
    memberId: string;
    memberName: string;
    roleLabel: string;
  } | null>(null);

  useEffect(() => {
    setAssignFormOpen(false);
    setSelectedMemberId('');
    setPendingRemove(null);
  }, [event.id]);

  useBackDismissable({
    open: assignFormOpen,
    priority: 'inline',
    dirty: Boolean(selectedMemberId),
    isDirty: () => Boolean(selectedMemberId),
    onDismiss: () => setAssignFormOpen(false),
  });

  const isMeAssigned = assignedMemberIdSet.has(currentMember.id);
  const canSelfVolunteer =
    !isMeAssigned && event.isRecruitingTf && Boolean(onAssignTf) && Boolean(tfRoles[0]);
  const canOpenAssignForm =
    canManageTf && availableMembers.length > 0 && tfRoles.length > 0;

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAssignTf || !selectedMemberId) return;
    const roleId = effectiveSelectedRoleId;
    if (!roleId) return;
    onAssignTf({
      eventId: event.id,
      memberId: selectedMemberId,
      tfRoleId: roleId,
      mode: 'ADMIN_ASSIGNED',
    });
    setSelectedMemberId('');
  };

  const handleQuickAddStanding = (targetRoleId?: string) => {
    if (!onAssignTf || !memberRoleDef) return;
    const targets = targetRoleId
      ? quickAddStandingEntries.filter((entry) => entry.role.id === targetRoleId)
      : quickAddStandingEntries;

    let hasLead = assignments.some((a) => isAssignmentTfLead(snapshot, a));
    const addedIds = new Set<string>();

    targets.forEach(({ role, unassignedMemberIds }) => {
      unassignedMemberIds.forEach((memberId) => {
        if (addedIds.has(memberId)) return;
        addedIds.add(memberId);
        const makeLead = !hasLead;
        if (makeLead) hasLead = true;
        onAssignTf({
          eventId: event.id,
          memberId,
          tfRoleId: (makeLead ? leadRoleDef : memberRoleDef)?.id || memberRoleDef.id,
          customRoleLabel: role.name,
          isTfLead: makeLead,
          mode: 'ADMIN_ASSIGNED',
        });
      });
    });
  };

  return (
    <div className="space-y-t5">
      {/* 4탭 공통 1줄 컨트롤 바 (중복 탭 제목 제거 · 단일 Primary CTA) */}
      <section className="flex flex-wrap items-center justify-between gap-t2 px-0.5 py-0.5 md:py-0">
        <div className="flex items-center gap-t2 text-[12.5px] font-semibold text-ink-muted tabular-nums">
          <span>배정 {assignments.length}명</span>
          {canManageTf && onToggleRecruitTf ? (
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(event.isRecruitingTf)}
              aria-label={`${event.title} TF 모집 ${event.isRecruitingTf ? '닫기' : '열기'}`}
              onClick={() => onToggleRecruitTf(!event.isRecruitingTf)}
              className={`inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11.5px] font-bold touch-manipulation transition active:scale-[0.97] ${
                event.isRecruitingTf
                  ? 'text-brand-primary hover:bg-brand-soft'
                  : 'text-ink-muted hover:bg-surface-subtle'
              }`}
            >
              <span>TF 모집</span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-[16px] w-[28px] shrink-0 items-center rounded-full transition-colors duration-150 ${
                  event.isRecruitingTf ? 'bg-brand-primary' : 'bg-line-strong'
                }`}
              >
                <span
                  className={`inline-block h-[12px] w-[12px] rounded-full bg-white shadow-2xs transition-transform duration-150 ${
                    event.isRecruitingTf ? 'translate-x-[14px]' : 'translate-x-[2px]'
                  }`}
                />
              </span>
            </button>
          ) : (
            event.isRecruitingTf && (
              <RolePill label="모집중" colorToken="blue" size="xs" />
            )
          )}
        </div>

        <div className="flex shrink-0 items-center gap-t2">
          {canSelfVolunteer && (
            <button
              type="button"
              onClick={() =>
                onAssignTf?.({
                  eventId: event.id,
                  memberId: currentMember.id,
                  tfRoleId: tfRoles[tfRoles.length - 1]?.id || tfRoles[0].id,
                  mode: 'SELF_VOLUNTEER',
                })
              }
              className={`inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12px] font-bold touch-manipulation transition ${
                canOpenAssignForm
                  ? 'bg-brand-soft text-brand-primary hover:bg-brand-border'
                  : 'bg-brand-primary text-white hover:bg-brand-primary-hover'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" />
              <span>TF 참여</span>
            </button>
          )}
          {canOpenAssignForm && (
            <button
              type="button"
              aria-expanded={assignFormOpen}
              onClick={() => setAssignFormOpen((v) => !v)}
              className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white shadow-2xs touch-manipulation transition hover:bg-brand-primary-hover active:scale-[0.97]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>멤버 배정</span>
            </button>
          )}
        </div>
      </section>

      <ContentZone variant="action" className="space-y-t4">
        {assignFormOpen && canOpenAssignForm && onAssignTf && (
          <div className="space-y-t3 rounded-2xl bg-surface-subtle p-t3">
            <form
              onSubmit={handleAddMember}
              className="flex flex-col gap-t2 sm:flex-row sm:items-center"
            >
              <select
                aria-label="추가할 멤버 선택"
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                className="min-h-[40px] flex-1 rounded-xl border border-line bg-white px-3 py-2 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary sm:text-[13px]"
              >
                <option value="">멤버 선택...</option>
                {availableMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="배정할 역할 선택"
                value={effectiveSelectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
                className="min-h-[40px] rounded-xl border border-line bg-white px-3 py-2 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary sm:w-44 sm:text-[13px]"
              >
                {tfRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>

              <div className="flex shrink-0 items-center gap-t2">
                <button
                  type="submit"
                  disabled={!selectedMemberId}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[13px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-40 sm:flex-none"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>추가</span>
                </button>
                <button
                  type="button"
                  aria-label="배정 폼 닫기"
                  onClick={() => setAssignFormOpen(false)}
                  className="ui-target-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink-muted hover:text-ink-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </form>

            {quickAddStandingEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-t2 border-t border-line/80 pt-2.5">
                <span className="mr-0.5 text-[11.5px] font-semibold text-ink-muted">
                  임원 빠른 추가
                </span>
                <button
                  type="button"
                  onClick={() => handleQuickAddStanding()}
                  className="inline-flex min-h-[32px] items-center gap-t1 whitespace-nowrap rounded-full bg-[#F3E8FF] px-2.5 py-1 text-[11.5px] font-bold text-[#6D28D9] transition hover:bg-[#E9D5FF]"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>임원 전체</span>
                </button>
                {quickAddStandingEntries.map(({ role }) => (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => handleQuickAddStanding(role.id)}
                    className="inline-flex min-h-[32px] items-center gap-t1 whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-1 text-[11.5px] font-semibold text-ink-secondary transition hover:border-[#C4B5FD] hover:bg-[#FAF5FF] hover:text-[#6D28D9]"
                  >
                    <Plus className="h-3 w-3 shrink-0 text-ink-subtle" />
                    <span>{role.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {assignments.length === 0 ? (
          <EmptyStateCard
            compact
            icon={<Users className="h-5 w-5 text-brand-primary" />}
            title="배정된 담당 멤버가 아직 없어요"
          />
        ) : (
          <div className="divide-y divide-surface-canvas md:grid md:grid-cols-2 md:gap-x-t5 md:divide-y-0">
            {assignments.map((assign) => {
              const member = memberMap.get(assign.memberId);
              if (!member) return null;
              const roleLabel = getAssignmentRoleLabel(snapshot, assign);
              const roleDef = roleMap.get(assign.tfRoleId);
              const isLead = isAssignmentTfLead(snapshot, assign);
              const standingRolesList = getMemberStandingRoles(
                snapshot,
                activeTerm.id,
                member.id
              ).filter((sr) => sr.name !== roleLabel);

              return (
                <div
                  key={assign.id}
                  className="flex items-center justify-between gap-t2 py-3 md:border-b md:border-surface-canvas"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-t2">
                    <MemberAvatar
                      name={member.name}
                      colorToken={member.avatarColor}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-t2">
                        <span className="truncate text-[14px] font-bold text-ink-primary">
                          {member.name}
                        </span>
                        {isLead && (
                          <Crown
                            aria-label="행사 총괄 리더"
                            className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]"
                          />
                        )}
                        {member.id === currentMember.id && (
                          <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary">
                            나
                          </span>
                        )}
                      </div>
                      <div className="mt-t1 flex flex-wrap items-center gap-t1">
                        <RolePill
                          label={roleLabel}
                          colorToken={roleDef?.colorToken || 'blue'}
                          size="xs"
                        />
                        {standingRolesList.map((sr) => (
                          <RolePill
                            key={sr.id}
                            label={sr.name}
                            colorToken={sr.colorToken}
                            size="xs"
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  {onRemoveTf &&
                    (canManageTf || assign.memberId === currentMember.id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingRemove({
                            memberId: assign.memberId,
                            memberName: member.name,
                            roleLabel,
                          })
                        }
                        aria-label={`${member.name} 담당 배정 해제`}
                        className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </ContentZone>

      <ConfirmActionModal
        open={Boolean(pendingRemove)}
        title="담당 배정 해제"
        targetName={
          pendingRemove
            ? `${pendingRemove.memberName} (${pendingRemove.roleLabel})`
            : ''
        }
        confirmLabel="배정 해제"
        onClose={() => setPendingRemove(null)}
        onConfirm={() => {
          if (pendingRemove && onRemoveTf) {
            onRemoveTf(event.id, pendingRemove.memberId);
          }
          setPendingRemove(null);
        }}
      />
    </div>
  );
};
