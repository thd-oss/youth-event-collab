import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Crown, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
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
import {
  ContentZone,
  EmptyStateCard,
  MemberAvatar,
  RolePill,
  SectionHeader,
} from './UiPrimitives';

interface EventTfMembersPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  canManageTf: boolean;
  canRemind: boolean;
  /** 상위 통합 헤더의 '+ 멤버 배정' CTA 클릭 시 배정 폼을 여는 트리거 시그널 */
  externalAddToggleSignal?: number;
  /** 상위 통합 헤더에 Primary CTA가 이미 있을 때 본문 중복 파란 CTA를 숨김 */
  hideHeaderPrimaryCta?: boolean;
  onAssignTf?: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf?: (eventId: string, memberId: string) => void;
  onOpenReminder: () => void;
  onOpenTfApply?: () => void;
}

/**
 * 개별 행사 상세의 [담당 멤버] 탭.
 * - 모든 행사를 단일 담당 멤버 구조로 통합해 임원 단독·혼합·자원 참여를 자유롭게 관리한다.
 * - 관리자용 인라인 배정 폼은 '+ 멤버 배정' 클릭 시 펼쳐지며, 임원단 원클릭 빠른 추가를 지원한다.
 */
export const EventTfMembersPanel: React.FC<EventTfMembersPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  canManageTf,
  canRemind,
  externalAddToggleSignal = 0,
  hideHeaderPrimaryCta = false,
  onAssignTf,
  onRemoveTf,
  onOpenReminder,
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
    () => tfRoles.find((r) => !r.capabilities.canManageEventTasks) || leadRoleDef,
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

  // 임원 빠른 추가용: 아직 미배정 임원이 남아 있는 상시 직책 목록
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

  const handledSignalRef = useRef(0);
  useEffect(() => {
    if (
      externalAddToggleSignal > 0 &&
      externalAddToggleSignal !== handledSignalRef.current
    ) {
      handledSignalRef.current = externalAddToggleSignal;
      setAssignFormOpen((prev) => !prev);
    }
  }, [externalAddToggleSignal]);

  useEffect(() => {
    setAssignFormOpen(false);
    setSelectedMemberId('');
  }, [event.id]);

  const isMeAssigned = assignedMemberIdSet.has(currentMember.id);

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAssignTf || !selectedMemberId) return;
    const roleId = selectedRoleId || tfRoles[0]?.id;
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
    <ContentZone variant="action" className="space-y-4">
      <SectionHeader
        title="담당 멤버"
        badge={
          <span className="rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
            {assignments.length}명
          </span>
        }
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {!isMeAssigned &&
              event.isRecruitingTf &&
              onAssignTf &&
              tfRoles[0] &&
              !hideHeaderPrimaryCta && (
                <button
                  type="button"
                  onClick={() =>
                    onAssignTf({
                      eventId: event.id,
                      memberId: currentMember.id,
                      tfRoleId:
                        tfRoles[tfRoles.length - 1]?.id || tfRoles[0].id,
                      mode: 'SELF_VOLUNTEER',
                    })
                  }
                  className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>TF 참여</span>
                </button>
              )}
            {canManageTf &&
              !hideHeaderPrimaryCta &&
              availableMembers.length > 0 &&
              tfRoles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAssignFormOpen((v) => !v)}
                  className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>멤버 배정</span>
                </button>
              )}
            {canRemind &&
              !(
                canManageTf &&
                !hideHeaderPrimaryCta &&
                availableMembers.length > 0 &&
                tfRoles.length > 0
              ) && (
                <button
                  type="button"
                  onClick={onOpenReminder}
                  className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F7F8FA]"
                >
                  <Bell className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                  <span>알림 보내기</span>
                </button>
              )}
          </div>
        }
      />

      {/* 점진적 노출: 헤더 '+ 멤버 배정' 클릭 시 펼쳐지는 배정 폼 + 임원단 빠른 추가 */}
      {assignFormOpen &&
        canManageTf &&
        onAssignTf &&
        availableMembers.length > 0 &&
        tfRoles.length > 0 && (
          <div className="space-y-2.5 rounded-2xl bg-[#F7F9FC] p-3">
            <form
              onSubmit={handleAddMember}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <select
                aria-label="추가할 멤버 선택"
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                className="min-h-[40px] flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[16px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] sm:text-[13px]"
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
                value={selectedRoleId || tfRoles[0]?.id || ''}
                onChange={(e) => setSelectedRoleId(e.target.value)}
                className="min-h-[40px] rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[16px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] sm:w-44 sm:text-[13px]"
              >
                {tfRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="submit"
                  disabled={!selectedMemberId}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-40 sm:flex-none"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>추가</span>
                </button>
                <button
                  type="button"
                  aria-label="배정 폼 닫기"
                  onClick={() => setAssignFormOpen(false)}
                  className="ui-target-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#6B7684] hover:text-[#191F28]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </form>

            {quickAddStandingEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E5E8EB]/80 pt-2.5">
                <span className="mr-0.5 text-[11.5px] font-semibold text-[#6B7684]">
                  임원 빠른 추가
                </span>
                <button
                  type="button"
                  onClick={() => handleQuickAddStanding()}
                  className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-full bg-[#F3E8FF] px-2.5 py-1 text-[11.5px] font-bold text-[#6D28D9] transition hover:bg-[#E9D5FF]"
                >
                  <Plus className="h-3 w-3 shrink-0" />
                  <span>임원 전체</span>
                </button>
                {quickAddStandingEntries.map(({ role }) => (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => handleQuickAddStanding(role.id)}
                    className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-full border border-[#E5E8EB] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:border-[#C4B5FD] hover:bg-[#FAF5FF] hover:text-[#6D28D9]"
                  >
                    <Plus className="h-3 w-3 shrink-0 text-[#8B95A1]" />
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
          icon={<Users className="h-5 w-5 text-[#3182F6]" />}
          title="배정된 담당 멤버가 아직 없어요"
        />
      ) : (
        <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-2 md:gap-x-6 md:divide-y-0">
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
                className="flex items-center justify-between gap-2.5 py-3 md:border-b md:border-[#F2F4F6]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <MemberAvatar
                    name={member.name}
                    colorToken={member.avatarColor}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[14px] font-bold text-[#191F28]">
                        {member.name}
                      </span>
                      {isLead && (
                        <Crown
                          aria-label="행사 총괄 리더"
                          className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]"
                        />
                      )}
                      {member.id === currentMember.id && (
                        <span className="rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                          나
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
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
                      onClick={() => onRemoveTf(event.id, assign.memberId)}
                      aria-label={`${member.name} 담당 배정 해제`}
                      className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8B95A1] transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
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
  );
};
