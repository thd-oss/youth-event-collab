import React, { useId, useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  Member,
  TaskOwnerKind,
} from '../types/domain';
import { resolveTaskOwnerMembers } from '../utils/scheduleEngine';
import { MemberMultiSelectPicker } from './MemberMultiSelectPicker';
import { RolePill, TdsSwitch } from './UiPrimitives';

export interface TaskAssigneeValue {
  ownerKind: TaskOwnerKind;
  targetTfRoleId?: string;
  targetStandingRoleId?: string;
  assigneeMemberIds: string[];
  requiresHandoff: boolean;
}

interface TaskAssigneeFieldProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  eventId?: string;
  delegatedStandingRoleId?: string;
  value: TaskAssigneeValue;
  disabled?: boolean;
  onChange: (next: TaskAssigneeValue) => void;
}

/**
 * 업무 담당자 배정 공용 필드 (업무 상세 모달 · 스텝 생성 모달 단일 진실).
 * - 사람 직접 선택(MemberMultiSelectPicker)을 최상단 1차 영역으로 노출한다.
 * - 역할 단위 배정(TF 역할 / 임원 직책)은 하단 단일 <optgroup> 드롭다운 1개로 통합한다.
 */
export const TaskAssigneeField: React.FC<TaskAssigneeFieldProps> = ({
  snapshot,
  activeTerm,
  eventId,
  delegatedStandingRoleId,
  value,
  disabled = false,
  onChange,
}) => {
  const idPrefix = useId();
  const roleSelectId = `${idPrefix}-role-link`;
  const handoffSwitchId = `${idPrefix}-handoff`;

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

  const memberNameById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m.name])),
    [snapshot.members]
  );

  const getStandingHolderLabel = (roleId: string): string => {
    const names = snapshot.memberStandingRoles
      .filter((x) => x.termId === activeTerm.id && x.standingRoleId === roleId)
      .map((x) => memberNameById.get(x.memberId))
      .filter(Boolean) as string[];
    return names.length > 0 ? ` (${names.join('·')})` : '';
  };

  const getTfRoleHolderLabel = (roleId: string): string => {
    if (!eventId) return '';
    const names = snapshot.tfAssignments
      .filter((x) => x.eventId === eventId && x.tfRoleId === roleId)
      .map((x) => memberNameById.get(x.memberId))
      .filter(Boolean) as string[];
    return names.length > 0 ? ` (${names.join('·')})` : '';
  };

  const resolvedOwners: Member[] = useMemo(() => {
    return resolveTaskOwnerMembers(snapshot, activeTerm.id, {
      eventId: eventId || '',
      ownerKind: value.ownerKind,
      targetTfRoleId: value.targetTfRoleId,
      targetStandingRoleId: value.targetStandingRoleId,
      delegatedStandingRoleId,
      requiresHandoff: value.requiresHandoff,
      assigneeMemberId: value.assigneeMemberIds[0],
      assigneeMemberIds: value.assigneeMemberIds,
    });
  }, [snapshot, activeTerm.id, eventId, delegatedStandingRoleId, value]);

  const roleSelectValue =
    value.ownerKind === 'TF_ROLE' && value.targetTfRoleId
      ? `tf:${value.targetTfRoleId}`
      : value.ownerKind === 'STANDING_ROLE' && value.targetStandingRoleId
      ? `standing:${value.targetStandingRoleId}`
      : 'none';

  const handleAssigneesChange = (nextIds: string[]) => {
    onChange({
      ...value,
      assigneeMemberIds: Array.from(new Set(nextIds)),
    });
  };

  const handleRoleLinkChange = (encoded: string) => {
    if (encoded === 'none') {
      onChange({
        ...value,
        ownerKind: 'INDIVIDUAL',
        targetTfRoleId: undefined,
        targetStandingRoleId: undefined,
        requiresHandoff: false,
      });
      return;
    }

    if (encoded.startsWith('tf:')) {
      const roleId = encoded.slice(3);
      onChange({
        ...value,
        ownerKind: 'TF_ROLE',
        targetTfRoleId: roleId,
        targetStandingRoleId: undefined,
        requiresHandoff: false,
      });
      return;
    }

    if (encoded.startsWith('standing:')) {
      const roleId = encoded.slice(9);
      onChange({
        ...value,
        ownerKind: 'STANDING_ROLE',
        targetStandingRoleId: roleId,
        targetTfRoleId: undefined,
        requiresHandoff:
          value.ownerKind === 'STANDING_ROLE' && value.targetStandingRoleId === roleId
            ? value.requiresHandoff
            : false,
      });
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 sm:p-4">
      {/* 1. 현재 배정된 담당자 요약 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-bold text-[#191F28] tabular-nums">
          담당자 ({resolvedOwners.length}명)
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {resolvedOwners.length === 0 ? (
            <span className="whitespace-nowrap text-[11.5px] font-semibold text-[#F04452]">
              미배정
            </span>
          ) : (
            resolvedOwners.map((m) => (
              <RolePill key={m.id} label={m.name} colorToken={m.avatarColor} />
            ))
          )}
        </div>
      </div>

      {/* 2. 최우선 1차 영역: 사람 직접 복수 선택 */}
      <MemberMultiSelectPicker
        snapshot={snapshot}
        activeTerm={activeTerm}
        eventId={eventId}
        compact
        frameless
        showPushBadge={false}
        disabled={disabled}
        selectedMemberIds={value.assigneeMemberIds}
        onChangeSelectedIds={handleAssigneesChange}
        searchLabel="담당할 사람 검색"
      />

      {/* 3. 선택적 보조 영역: 역할 연동 단일 드롭다운 1개 */}
      <div className="space-y-2.5 border-t border-[#ECEFF2] pt-3">
        <div className="space-y-1">
          <label
            htmlFor={roleSelectId}
            className="block text-[12px] font-semibold text-[#6B7684]"
          >
            역할 연동 (선택)
          </label>
          <div className="relative">
            <select
              id={roleSelectId}
              disabled={disabled}
              value={roleSelectValue}
              onChange={(e) => handleRoleLinkChange(e.target.value)}
              className="min-h-[42px] w-full appearance-none rounded-xl border border-[#E5E8EB] bg-white py-2 pl-3 pr-9 text-[13px] font-semibold text-[#191F28] outline-none transition-colors duration-150 focus:border-[#3182F6] disabled:bg-[#F2F4F6] disabled:text-[#8B95A1]"
            >
              <option value="none">없음 (직접 선택한 사람만 담당)</option>
              {tfRoles.length > 0 && (
                <optgroup label="TF 역할">
                  {tfRoles.map((r) => (
                    <option key={r.id} value={`tf:${r.id}`}>
                      TF · {r.name}
                      {getTfRoleHolderLabel(r.id)}
                    </option>
                  ))}
                </optgroup>
              )}
              {standingRoles.length > 0 && (
                <optgroup label="임원 직책">
                  {standingRoles.map((r) => (
                    <option key={r.id} value={`standing:${r.id}`}>
                      임원 · {r.name}
                      {getStandingHolderLabel(r.id)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-[#6B7684]"
            />
          </div>
        </div>

        {/* 임원 직책이 연동된 경우에만 지원 요청 스위치 노출 */}
        {value.ownerKind === 'STANDING_ROLE' && (
          <TdsSwitch
            id={handoffSwitchId}
            checked={value.requiresHandoff}
            disabled={disabled}
            onChange={(checked) =>
              onChange({
                ...value,
                requiresHandoff: checked,
              })
            }
            label="임원 접수함으로 지원 요청 연동"
            meta={
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#3182F6]" />
                <span>요청 → 보완/완료</span>
              </span>
            }
          />
        )}
      </div>
    </section>
  );
};
