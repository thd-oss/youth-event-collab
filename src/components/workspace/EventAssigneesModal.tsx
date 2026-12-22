import React, { useEffect, useMemo, useState } from 'react';
import { Check, Crown, Plus, Search, UserPlus, X } from 'lucide-react';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  Member,
  TfAssignmentMode,
} from '../../types/domain';
import {
  getAssignmentRoleLabel,
  getMemberStandingRoles,
  isAssignmentTfLead,
} from '../../utils/permissions';
import { ModalActionBar, TdsModal } from '../TdsModal';
import { MemberAvatar, RolePill } from '../UiPrimitives';

export interface EventAssigneesModalProps {
  open: boolean;
  event: EventItem | null;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canManage: boolean;
  onAssignTf?: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf?: (eventId: string, memberId: string) => void;
  onClose: () => void;
}

/**
 * 행사 탭(목록·보드·표·편집 모달) 및 행사 작업실 헤더 공용 담당자 1탭 배정 모달.
 * - 단일 tfAssignments SSOT를 즉시 반영한다.
 */
export const EventAssigneesModal: React.FC<EventAssigneesModalProps> = ({
  open,
  event,
  snapshot,
  activeTerm,
  currentMember,
  canManage,
  onAssignTf,
  onRemoveTf,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedRoleChip, setSelectedRoleChip] = useState('');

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

  const assignments = useMemo(() => {
    if (!event) return [];
    return snapshot.tfAssignments
      .filter((a) => a.eventId === event.id)
      .sort((a, b) => {
        const aLead = isAssignmentTfLead(snapshot, a) ? 0 : 1;
        const bLead = isAssignmentTfLead(snapshot, b) ? 0 : 1;
        if (aLead !== bLead) return aLead - bLead;
        return (
          (roleMap.get(a.tfRoleId)?.sortOrder ?? 99) -
          (roleMap.get(b.tfRoleId)?.sortOrder ?? 99)
        );
      });
  }, [snapshot, event, roleMap]);

  const assignmentByMemberId = useMemo(
    () => new Map(assignments.map((a) => [a.memberId, a])),
    [assignments]
  );

  const suggestedRoleChips = useMemo(() => {
    if (!event) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (raw: string) => {
      const clean = raw.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      list.push(clean);
    };
    (event.customTfRoleSuggestions || []).forEach(push);
    tfRoles.forEach((r) => push(r.name));
    return list;
  }, [event, tfRoles]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedRoleChip('');
    }
  }, [open, event?.id]);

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
                  !assignmentByMemberId.has(msr.memberId)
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
    assignmentByMemberId,
  ]);

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...snapshot.members]
      .filter((m) => {
        if (!q) return true;
        if (
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q)
        ) {
          return true;
        }
        return getMemberStandingRoles(snapshot, activeTerm.id, m.id).some((r) =>
          r.name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aAssigned = assignmentByMemberId.has(a.id) ? 0 : 1;
        const bAssigned = assignmentByMemberId.has(b.id) ? 0 : 1;
        if (aAssigned !== bAssigned) return aAssigned - bAssigned;
        return a.name.localeCompare(b.name, 'ko');
      });
  }, [snapshot, activeTerm.id, query, assignmentByMemberId]);

  const hasCurrentLead = useMemo(
    () => assignments.some((a) => isAssignmentTfLead(snapshot, a)),
    [assignments, snapshot]
  );

  const handleToggleMember = (member: Member) => {
    if (!event || !onAssignTf || !onRemoveTf) return;
    if (assignmentByMemberId.has(member.id)) {
      onRemoveTf(event.id, member.id);
      return;
    }
    const chosenChip = selectedRoleChip.trim();
    const matchedRole = chosenChip
      ? tfRoles.find((r) => r.name === chosenChip)
      : undefined;
    const makeLead = chosenChip
      ? Boolean(matchedRole?.capabilities.canManageEventTasks || chosenChip === 'TF장')
      : !hasCurrentLead;
    const targetRoleId =
      matchedRole?.id ||
      (makeLead ? leadRoleDef?.id : memberRoleDef?.id) ||
      tfRoles[0]?.id ||
      '';
    if (!targetRoleId) return;

    onAssignTf({
      eventId: event.id,
      memberId: member.id,
      tfRoleId: targetRoleId,
      customRoleLabel: chosenChip || undefined,
      isTfLead: makeLead,
      mode: member.id === currentMember.id && !canManage ? 'SELF_VOLUNTEER' : 'ADMIN_ASSIGNED',
    });
  };

  const handleToggleLead = (memberId: string) => {
    if (!event || !onAssignTf) return;
    const existing = assignmentByMemberId.get(memberId);
    if (!existing) return;
    const nextLead = !isAssignmentTfLead(snapshot, existing);
    const nextRoleId = nextLead
      ? leadRoleDef?.id || existing.tfRoleId
      : memberRoleDef?.id || existing.tfRoleId;
    onAssignTf({
      eventId: event.id,
      memberId,
      tfRoleId: nextRoleId,
      customRoleLabel: existing.customRoleLabel,
      isTfLead: nextLead,
      mode: existing.assignedByMode,
    });
  };

  const handleQuickAddStanding = (targetRoleId?: string) => {
    if (!event || !onAssignTf || !memberRoleDef) return;
    const targets = targetRoleId
      ? quickAddStandingEntries.filter((entry) => entry.role.id === targetRoleId)
      : quickAddStandingEntries;

    let hasLead = hasCurrentLead;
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

  const isMeAssigned = assignmentByMemberId.has(currentMember.id);

  return (
    <TdsModal
      open={open && Boolean(event)}
      onClose={onClose}
      title="행사 담당자"
      contextMeta={
        event ? (
          <>
            <span className="truncate font-semibold text-ink-secondary">
              {event.title}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
              {assignments.length}명
            </span>
          </>
        ) : undefined
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] whitespace-nowrap rounded-xl bg-ink-primary px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-ink-secondary"
            >
              완료
            </button>
          }
        />
      }
    >
      {event && (
        <div className="space-y-t3">
          {assignments.length > 0 && (
            <div className="space-y-t2">
              <p className="text-[12px] font-bold text-ink-secondary tabular-nums">
                배정된 담당자 ({assignments.length}명)
              </p>
              <div className="divide-y divide-surface-canvas rounded-2xl border border-line bg-surface-subtle px-3">
                {assignments.map((assign) => {
                  const member = memberMap.get(assign.memberId);
                  if (!member) return null;
                  const isLead = isAssignmentTfLead(snapshot, assign);
                  const roleLabel = getAssignmentRoleLabel(snapshot, assign);
                  return (
                    <div
                      key={assign.id}
                      className="flex items-center justify-between gap-t2 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-t2">
                        <MemberAvatar
                          name={member.name}
                          colorToken={member.avatarColor}
                          size="xs"
                        />
                        <span className="truncate text-[13px] font-bold text-ink-primary">
                          {member.name}
                        </span>
                        <RolePill
                          label={roleLabel}
                          colorToken={isLead ? 'blue' : 'slate'}
                        />
                      </div>
                      {canManage && onAssignTf && onRemoveTf && (
                        <div className="flex shrink-0 items-center gap-t1">
                          <button
                            type="button"
                            onClick={() => handleToggleLead(member.id)}
                            aria-pressed={isLead}
                            className={`inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-bold touch-manipulation transition ${
                              isLead
                                ? 'bg-brand-primary text-white'
                                : 'bg-white text-ink-muted ring-1 ring-line hover:text-brand-primary'
                            }`}
                          >
                            <Crown className="h-3 w-3 shrink-0" />
                            <span>TF장</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`${member.name} 배정 해제`}
                            onClick={() => onRemoveTf(event.id, member.id)}
                            className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {canManage && onAssignTf && onRemoveTf ? (
            <>
              {suggestedRoleChips.length > 0 && (
                <div className="flex flex-wrap items-center gap-t2">
                  <span className="text-[11.5px] font-semibold text-ink-muted">
                    추가 역할
                  </span>
                  <button
                    type="button"
                    aria-pressed={selectedRoleChip === ''}
                    onClick={() => setSelectedRoleChip('')}
                    className={`min-h-[28px] shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold touch-manipulation transition ${
                      selectedRoleChip === ''
                        ? 'bg-ink-primary text-white'
                        : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                    }`}
                  >
                    자동
                  </button>
                  {suggestedRoleChips.map((chip) => {
                    const active = selectedRoleChip === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedRoleChip(active ? '' : chip)}
                        className={`min-h-[28px] shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold touch-manipulation transition ${
                          active
                            ? 'bg-brand-primary text-white'
                            : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
              )}

              {quickAddStandingEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-t2 border-t border-surface-canvas pt-3">
                  <span className="text-[11.5px] font-semibold text-ink-muted">
                    임원 빠른 배정
                  </span>
                  <button
                    type="button"
                    onClick={() => handleQuickAddStanding()}
                    className="inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full bg-[#F3E8FF] px-2.5 py-0.5 text-[11.5px] font-bold text-[#6D28D9] touch-manipulation transition hover:bg-[#E9D5FF]"
                  >
                    <Plus className="h-3 w-3 shrink-0" />
                    <span>임원 전체</span>
                  </button>
                  {quickAddStandingEntries.map(({ role }) => (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => handleQuickAddStanding(role.id)}
                      className="inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-secondary touch-manipulation transition hover:border-[#C4B5FD] hover:bg-[#FAF5FF] hover:text-[#6D28D9]"
                    >
                      <Plus className="h-3 w-3 shrink-0 text-ink-subtle" />
                      <span>{role.name}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-t2 border-t border-surface-canvas pt-3">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
                  />
                  <input
                    type="text"
                    aria-label="배정할 리더 검색"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="이름, 직책 검색"
                    className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-8 pl-8 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="검색어 지우기"
                      className="ui-target-btn absolute top-1/2 right-2 -translate-y-1/2 text-ink-subtle hover:text-ink-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="scrollable-panel max-h-[260px] divide-y divide-surface-canvas overflow-y-auto rounded-2xl border border-line bg-white">
                  {filteredMembers.map((member) => {
                    const assigned = assignmentByMemberId.has(member.id);
                    const standingNames = getMemberStandingRoles(
                      snapshot,
                      activeTerm.id,
                      member.id
                    )
                      .map((r) => r.name)
                      .join(' · ');
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => handleToggleMember(member)}
                        className={`flex w-full items-center justify-between gap-t2 px-3 py-2.5 text-left touch-manipulation transition ${
                          assigned ? 'bg-brand-soft' : 'hover:bg-surface-subtle'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-t2">
                          <MemberAvatar
                            name={member.name}
                            colorToken={member.avatarColor}
                            size="xs"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-bold text-ink-primary">
                              {member.name}
                            </p>
                            {standingNames && (
                              <p className="truncate text-[11px] text-ink-muted">
                                {standingNames}
                              </p>
                            )}
                          </div>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-bold ${
                            assigned
                              ? 'bg-brand-primary text-white'
                              : 'bg-surface-canvas text-ink-secondary'
                          }`}
                        >
                          {assigned ? (
                            <>
                              <Check className="h-3 w-3 shrink-0" />
                              <span>배정됨</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3 w-3 shrink-0" />
                              <span>추가</span>
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            event.isRecruitingTf &&
            onAssignTf &&
            onRemoveTf && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => handleToggleMember(currentMember)}
                  className={`flex min-h-[44px] w-full items-center justify-center gap-t1 whitespace-nowrap rounded-xl px-4 py-2.5 text-[13.5px] font-bold touch-manipulation transition ${
                    isMeAssigned
                      ? 'bg-[#FFF0F1] text-[#C81E2B] hover:bg-[#FFD7DC]'
                      : 'bg-brand-primary text-white hover:bg-brand-primary-hover'
                  }`}
                >
                  <UserPlus className="h-4 w-4 shrink-0" />
                  <span>{isMeAssigned ? '참여 취소' : 'TF 참여하기'}</span>
                </button>
              </div>
            )
          )}
        </div>
      )}
    </TdsModal>
  );
};
