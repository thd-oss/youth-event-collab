import React, { useMemo, useState } from 'react';
import { Bell, Crown, Plus, Trash2, UserPlus, Users } from 'lucide-react';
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
import { EmptyStateCard, MemberAvatar, RolePill } from './UiPrimitives';

interface EventTfMembersPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  canManageTf: boolean;
  canRemind: boolean;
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
 * 개별 행사 작업실의 [TF 멤버] 탭.
 * - 이 행사의 TF 참여자·역할을 한눈에 확인하고, TF장·임원은 멤버 추가/제외 및 TF 알림 발송을 바로 실행한다.
 */
export const EventTfMembersPanel: React.FC<EventTfMembersPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  canManageTf,
  canRemind,
  onAssignTf,
  onRemoveTf,
  onOpenReminder,
  onOpenTfApply,
}) => {
  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  const memberMap = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const roleMap = useMemo(
    () => new Map(tfRoles.map((r) => [r.id, r])),
    [tfRoles]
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

  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState(tfRoles[0]?.id || '');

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

  return (
    <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-[16px] font-bold tracking-tight text-[#191F28]">
            TF 참여 멤버
          </h3>
          <span className="rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
            {assignments.length}명
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isMeAssigned && event.isRecruitingTf && onAssignTf && tfRoles[0] && (
            <button
              type="button"
              onClick={() =>
                onAssignTf({
                  eventId: event.id,
                  memberId: currentMember.id,
                  tfRoleId: tfRoles[tfRoles.length - 1]?.id || tfRoles[0].id,
                  mode: 'SELF_VOLUNTEER',
                })
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-1.5 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" />
              <span>이 TF 신청하기</span>
            </button>
          )}
          {canRemind && (
            <button
              type="button"
              onClick={onOpenReminder}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#D1D6DB] bg-white px-3.5 py-1.5 text-[12.5px] font-bold text-[#191F28] transition hover:bg-[#F7F8FA]"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" />
              <span>TF 알림 보내기</span>
            </button>
          )}
        </div>
      </div>

      {/* TF장·임원 인라인 멤버 추가 바 */}
      {canManageTf && onAssignTf && availableMembers.length > 0 && tfRoles.length > 0 && (
        <form
          onSubmit={handleAddMember}
          className="flex flex-col gap-2 rounded-2xl border border-[#ECEFF2] bg-[#FAFBFD] p-3 sm:flex-row sm:items-center"
        >
          <select
            aria-label="추가할 멤버 선택"
            value={selectedMemberId}
            onChange={(e) => setSelectedMemberId(e.target.value)}
            className="min-h-[40px] flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
          >
            <option value="">멤버 선택...</option>
            {availableMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <select
            aria-label="배정할 TF 역할 선택"
            value={selectedRoleId || tfRoles[0]?.id || ''}
            onChange={(e) => setSelectedRoleId(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] sm:w-44"
          >
            {tfRoles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={!selectedMemberId}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-45"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>배정</span>
          </button>
        </form>
      )}

      {assignments.length === 0 ? (
        <EmptyStateCard
          compact
          icon={<Users className="h-5 w-5 text-[#3182F6]" />}
          title="배정된 TF 멤버가 아직 없어요"
          action={
            onOpenTfApply ? (
              <button
                type="button"
                onClick={onOpenTfApply}
                className="whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                TF 신청 보드 열기
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-2 md:gap-2.5 md:divide-y-0">
          {assignments.map((assign) => {
            const member = memberMap.get(assign.memberId);
            if (!member) return null;
            const roleLabel = getAssignmentRoleLabel(snapshot, assign);
            const roleDef = roleMap.get(assign.tfRoleId);
            const isLead = isAssignmentTfLead(snapshot, assign);
            const standingRoles = getMemberStandingRoles(
              snapshot,
              activeTerm.id,
              member.id
            );

            return (
              <div
                key={assign.id}
                className="flex items-center justify-between gap-2.5 py-3 md:rounded-2xl md:border md:border-[#ECEFF2] md:bg-[#FAFBFD] md:p-3.5"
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
                          aria-label="TF장"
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
                      {standingRoles.map((sr) => (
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
                      aria-label={`${member.name} TF 배정 해제`}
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
    </section>
  );
};
