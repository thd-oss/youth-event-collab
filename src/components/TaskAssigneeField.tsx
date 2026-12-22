import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  Member,
  TaskOwnerKind,
} from '../types/domain';
import {
  getEventScopedCandidateMemberIds,
  resolveTaskOwnerMembers,
} from '../utils/scheduleEngine';
import { isSystemChurchStandingRole } from '../utils/orgChartDisplay';
import { getPrimaryTfContactStandingRole } from '../utils/permissions';
import { MemberMultiSelectPicker } from './MemberMultiSelectPicker';
import { RolePill } from './UiPrimitives';

export interface TaskAssigneeValue {
  ownerKind: TaskOwnerKind;
  targetTfRoleId?: string;
  targetStandingRoleId?: string;
  assigneeMemberIds: string[];
}

interface TaskAssigneeFieldProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  eventId?: string;
  value: TaskAssigneeValue;
  disabled?: boolean;
  /** 모달 등 카드 내부에 배치될 때 이중 보더를 제거하고 구분선으로 평탄화 */
  frameless?: boolean;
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
  value,
  disabled = false,
  frameless = false,
  onChange,
}) => {
  const idPrefix = useId();
  const roleSelectId = `${idPrefix}-role-link`;
  const [showAllLeaders, setShowAllLeaders] = useState(false);

  useEffect(() => {
    setShowAllLeaders(false);
  }, [eventId]);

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
        .filter(
          (r) =>
            r.termId === activeTerm.id &&
            (!isSystemChurchStandingRole(r) ||
              r.id === value.targetStandingRoleId)
        )
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id, value.targetStandingRoleId]
  );

  const eventCandidateScope = useMemo(
    () =>
      eventId
        ? getEventScopedCandidateMemberIds(snapshot, activeTerm.id, eventId)
        : null,
    [snapshot, activeTerm.id, eventId]
  );

  const hasScopedEventOwners = Boolean(
    eventId &&
      eventCandidateScope &&
      eventCandidateScope.eventOwnerIds.length > 0
  );

  const primaryContactRole = useMemo(
    () => getPrimaryTfContactStandingRole(snapshot, activeTerm.id),
    [snapshot, activeTerm.id]
  );

  // 행사 담당 멤버가 보유한 상시 직책 + 대표 소통 창구(회장) + 기존 배정 직책을 노출
  const visibleStandingRoles = useMemo(() => {
    if (!eventId || !eventCandidateScope) return standingRoles;
    const ownerIdSet = new Set(eventCandidateScope.eventOwnerIds);
    const ownerStandingRoleIds = new Set(
      snapshot.memberStandingRoles
        .filter(
          (msr) =>
            msr.termId === activeTerm.id && ownerIdSet.has(msr.memberId)
        )
        .map((msr) => msr.standingRoleId)
    );
    return standingRoles.filter(
      (r) =>
        ownerStandingRoleIds.has(r.id) ||
        r.id === primaryContactRole?.id ||
        r.id === value.targetStandingRoleId
    );
  }, [
    eventId,
    eventCandidateScope,
    standingRoles,
    snapshot.memberStandingRoles,
    activeTerm.id,
    primaryContactRole?.id,
    value.targetStandingRoleId,
  ]);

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
      assigneeMemberId: value.assigneeMemberIds[0],
      assigneeMemberIds: value.assigneeMemberIds,
    });
  }, [snapshot, activeTerm.id, eventId, value]);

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
      });
    }
  };

  return (
    <section
      className={
        frameless
          ? 'space-y-t3 border-t border-surface-recessed pt-4'
          : 'space-y-t3 rounded-2xl border border-line bg-surface-subtle p-t3'
      }
    >
      {/* 1. 현재 배정된 담당자 요약 */}
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <div className="flex min-w-0 flex-wrap items-center gap-t2">
          <span className="text-[13px] font-bold text-ink-primary tabular-nums">
            담당자 ({resolvedOwners.length}명)
          </span>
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
        {hasScopedEventOwners && !disabled && (
          <button
            type="button"
            onClick={() => setShowAllLeaders((v) => !v)}
            className="shrink-0 whitespace-nowrap rounded-lg bg-brand-soft px-2 py-1 text-[11px] font-bold text-brand-primary touch-manipulation transition hover:bg-brand-border"
          >
            {showAllLeaders ? '행사 담당만 보기' : '+ 전체 리더 보기'}
          </button>
        )}
      </div>

      {/* 2. 최우선 1차 영역: 사람 직접 복수 선택 (행사 담당자 미배정 시 전체 리더 자동 허용) */}
      <MemberMultiSelectPicker
        snapshot={snapshot}
        activeTerm={activeTerm}
        eventId={eventId}
        allowedMemberIds={
          hasScopedEventOwners && !showAllLeaders
            ? eventCandidateScope?.candidateIds
            : undefined
        }
        presidentMemberIds={eventCandidateScope?.presidentIds}
        compact
        frameless
        showPushBadge={false}
        disabled={disabled}
        selectedMemberIds={value.assigneeMemberIds}
        onChangeSelectedIds={handleAssigneesChange}
        searchLabel="담당할 사람 검색"
      />

      {/* 3. 선택적 보조 영역: 역할 연동 단일 드롭다운 1개 */}
      <div className="space-y-t3 border-t border-surface-recessed pt-3">
        <div className="space-y-t1">
          <label
            htmlFor={roleSelectId}
            className="block text-[12px] font-semibold text-ink-muted"
          >
            역할 연동 (선택)
          </label>
          <div className="relative">
            <select
              id={roleSelectId}
              disabled={disabled}
              value={roleSelectValue}
              onChange={(e) => handleRoleLinkChange(e.target.value)}
              className="min-h-[42px] w-full appearance-none rounded-xl border border-line bg-white py-2 pl-3 pr-9 text-[16px] font-semibold text-ink-primary outline-none transition-colors duration-150 focus:border-brand-primary disabled:bg-surface-canvas disabled:text-ink-subtle sm:text-[13px]"
            >
              <option value="none">선택 안 함</option>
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
              {visibleStandingRoles.length > 0 && (
                <optgroup label="임원 직책">
                  {visibleStandingRoles.map((r) => (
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
              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-ink-muted"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
