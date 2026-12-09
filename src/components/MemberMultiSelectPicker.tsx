import React, { useId, useMemo, useState } from 'react';
import { BellRing, Check, Search, X } from 'lucide-react';
import { AppSnapshot, FiscalTerm } from '../types/domain';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar, MemberIdentityRow } from './UiPrimitives';

export interface MemberMultiSelectPreset {
  label: string;
  memberIds: string[];
}

interface MemberMultiSelectPickerProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  selectedMemberIds: string[];
  onChangeSelectedIds: (nextIds: string[]) => void;
  /** 행사 워크스페이스 내에서 열렸을 때 해당 행사 TF 멤버 빠른 선택 지원 */
  eventId?: string;
  /** 선택 가능한 후보 회원 ID 범위를 제한할 때 전달 (예: 회장 + 해당 행사 담당자) */
  allowedMemberIds?: string[];
  /** 대표 소통 창구(회장) 회원 ID 목록 (빠른 토글 칩 및 배지 표기용) */
  presidentMemberIds?: string[];
  /** 모달 내 담당자 선택 등 좁은 영역용 컴팩트 모드 */
  compact?: boolean;
  /** 상위 카드 내부에 삽입할 때 중복 외곽 테두리·배경 제거 */
  frameless?: boolean;
  /** 웹 푸시 수신 가능 배지 표시 여부 (기본 true) */
  showPushBadge?: boolean;
  /** 업무 담당자 등 문맥 기반 추가 빠른 선택 프리셋 */
  extraPreset?: MemberMultiSelectPreset;
  /** 읽기 전용 여부 */
  disabled?: boolean;
  /** 검색 입력 스크린리더 라벨 */
  searchLabel?: string;
}

export const MemberMultiSelectPicker: React.FC<MemberMultiSelectPickerProps> = ({
  snapshot,
  activeTerm,
  selectedMemberIds,
  onChangeSelectedIds,
  eventId,
  allowedMemberIds,
  presidentMemberIds = [],
  compact = false,
  frameless = false,
  showPushBadge = true,
  extraPreset,
  disabled = false,
  searchLabel = '멤버 검색',
}) => {
  const uid = useId().replace(/:/g, '');
  const searchInputId = `${uid}-member-search`;
  const [query, setQuery] = useState('');
  const selectedSet = useMemo(() => new Set(selectedMemberIds), [selectedMemberIds]);

  const eventTfMemberIds = useMemo(() => {
    if (!eventId) return [];
    return Array.from(
      new Set(
        snapshot.tfAssignments
          .filter((a) => a.eventId === eventId)
          .map((a) => a.memberId)
      )
    );
  }, [snapshot.tfAssignments, eventId]);

  const standingMemberIds = useMemo(
    () =>
      Array.from(
        new Set(
          snapshot.memberStandingRoles
            .filter((msr) => msr.termId === activeTerm.id)
            .map((msr) => msr.memberId)
        )
      ),
    [snapshot.memberStandingRoles, activeTerm.id]
  );

  const isScoped = allowedMemberIds !== undefined;
  const presidentSet = useMemo(
    () => new Set(presidentMemberIds),
    [presidentMemberIds]
  );

  const scopedPresidentIds = useMemo(
    () =>
      presidentMemberIds.filter((id) =>
        snapshot.members.some((m) => m.id === id)
      ),
    [presidentMemberIds, snapshot.members]
  );

  const memberMetaList = useMemo(() => {
    const tfRoleMap = new Map(snapshot.tfRoles.map((r) => [r.id, r.name]));
    const memberById = new Map(snapshot.members.map((m) => [m.id, m]));

    let sourceMembers = snapshot.members;
    if (isScoped) {
      const orderedIds = Array.from(
        new Set([...(allowedMemberIds || []), ...selectedMemberIds])
      );
      sourceMembers = orderedIds
        .map((id) => memberById.get(id))
        .filter((m): m is (typeof snapshot.members)[number] => Boolean(m));
    }

    return sourceMembers.map((member) => {
      const standingNames = getMemberStandingRoles(
        snapshot,
        activeTerm.id,
        member.id
      ).map((r) => r.name);
      const tfAssign = eventId
        ? snapshot.tfAssignments.find(
            (a) => a.eventId === eventId && a.memberId === member.id
          )
        : undefined;
      const tfRoleName = tfAssign
        ? tfAssign.customRoleLabel?.trim() || tfRoleMap.get(tfAssign.tfRoleId)
        : undefined;
      const roleSummary = [
        ...standingNames,
        ...(tfRoleName ? [`TF ${tfRoleName}`] : []),
      ].join(' · ');

      return {
        member,
        roleSummary: roleSummary || '청년부 리더',
        isEventTf: Boolean(tfAssign),
        isPresident: presidentSet.has(member.id),
      };
    });
  }, [
    snapshot,
    activeTerm.id,
    eventId,
    isScoped,
    allowedMemberIds,
    selectedMemberIds,
    presidentSet,
  ]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return memberMetaList;
    return memberMetaList.filter(
      ({ member, roleSummary }) =>
        member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        roleSummary.toLowerCase().includes(q)
    );
  }, [memberMetaList, query]);

  const toggleMember = (memberId: string) => {
    if (disabled) return;
    const next = new Set(selectedMemberIds);
    if (next.has(memberId)) {
      next.delete(memberId);
    } else {
      next.add(memberId);
    }
    onChangeSelectedIds(Array.from(next));
  };

  const visibleMemberIdSet = useMemo(
    () => new Set(memberMetaList.map(({ member }) => member.id)),
    [memberMetaList]
  );

  const extraPresetIds = useMemo(
    () =>
      extraPreset
        ? Array.from(
            new Set(
              extraPreset.memberIds.filter((id) => visibleMemberIdSet.has(id))
            )
          )
        : [],
    [extraPreset, visibleMemberIdSet]
  );

  const isExtraPresetSelected =
    extraPresetIds.length > 0 &&
    selectedMemberIds.length === extraPresetIds.length &&
    extraPresetIds.every((id) => selectedSet.has(id));

  const isEventTfSelected =
    eventTfMemberIds.length > 0 &&
    selectedMemberIds.length === eventTfMemberIds.length &&
    eventTfMemberIds.every((id) => selectedSet.has(id));

  const isPresidentIncluded =
    scopedPresidentIds.length > 0 &&
    scopedPresidentIds.every((id) => selectedSet.has(id));

  const isStandingSelected =
    standingMemberIds.length > 0 &&
    selectedMemberIds.length === standingMemberIds.length &&
    standingMemberIds.every((id) => selectedSet.has(id));

  const allCandidateIds = useMemo(
    () => memberMetaList.map(({ member }) => member.id),
    [memberMetaList]
  );

  const isAllSelected =
    allCandidateIds.length > 0 &&
    selectedMemberIds.length === allCandidateIds.length &&
    allCandidateIds.every((id) => selectedSet.has(id));

  const showSearchInput = !isScoped || memberMetaList.length > 6;

  const togglePresidents = () => {
    if (disabled || scopedPresidentIds.length === 0) return;
    const next = new Set(selectedMemberIds);
    if (isPresidentIncluded) {
      scopedPresidentIds.forEach((id) => next.delete(id));
    } else {
      scopedPresidentIds.forEach((id) => next.add(id));
    }
    onChangeSelectedIds(Array.from(next));
  };

  return (
    <div
      className={`@container ${
        frameless
          ? 'space-y-2'
          : `rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] ${
              compact ? 'space-y-2 p-2.5' : 'space-y-2.5 p-3'
            }`
      } ${disabled ? 'opacity-70' : ''}`}
    >
      {/* 검색 입력 (후보가 적게 제한된 행사 범위에서는 생략) */}
      {showSearchInput && (
        <div className="relative">
          <label htmlFor={searchInputId} className="sr-only">
            {searchLabel}
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
          />
          <input
            id={searchInputId}
            type="text"
            disabled={disabled}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="이름, 이메일, 직책 검색"
            className="w-full rounded-xl border border-[#E5E8EB] bg-white py-2 pr-9 pl-8 text-[16px] text-[#191F28] focus:border-[#3182F6] disabled:cursor-not-allowed sm:text-[0.8125rem]"
          />
          {query && !disabled && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
              className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-[#8B95A1] transition hover:bg-[#F2F4F6] hover:text-[#4E5968]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* 빠른 선택 프리셋 + 선택 현황 통합 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {extraPreset && extraPresetIds.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isExtraPresetSelected}
              onClick={() => onChangeSelectedIds(extraPresetIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition disabled:cursor-not-allowed ${
                isExtraPresetSelected
                  ? 'border-[#3182F6] bg-[#3182F6] text-white'
                  : 'border-[#BFDBFE] bg-[#EEF5FF] text-[#1B64DA] hover:bg-[#DCEBFF]'
              }`}
            >
              {extraPreset.label} ({extraPresetIds.length})
            </button>
          )}
          {eventTfMemberIds.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isEventTfSelected}
              onClick={() => onChangeSelectedIds(eventTfMemberIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition disabled:cursor-not-allowed ${
                isEventTfSelected
                  ? 'border-[#3182F6] bg-[#3182F6] text-white'
                  : 'border-[#BFDBFE] bg-[#EEF5FF] text-[#1B64DA] hover:bg-[#DCEBFF]'
              }`}
            >
              이 행사 TF ({eventTfMemberIds.length})
            </button>
          )}
          {isScoped && scopedPresidentIds.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isPresidentIncluded}
              onClick={togglePresidents}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold transition disabled:cursor-not-allowed ${
                isPresidentIncluded
                  ? 'border-[#3182F6] bg-[#3182F6] text-white'
                  : 'border-[#CFE2FF] bg-white text-[#1B64DA] hover:bg-[#EEF5FF]'
              }`}
            >
              회장 {isPresidentIncluded ? '✓' : '+'}
            </button>
          )}
          {!isScoped && standingMemberIds.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isStandingSelected}
              onClick={() => onChangeSelectedIds(standingMemberIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition disabled:cursor-not-allowed ${
                isStandingSelected
                  ? 'border-[#191F28] bg-[#191F28] text-white'
                  : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:bg-[#F2F4F6]'
              }`}
            >
              임원단 ({standingMemberIds.length})
            </button>
          )}
          {!compact && allCandidateIds.length > 1 && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isAllSelected}
              onClick={() => onChangeSelectedIds(allCandidateIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition disabled:cursor-not-allowed ${
                isAllSelected
                  ? 'border-[#191F28] bg-[#191F28] text-white'
                  : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:bg-[#F2F4F6]'
              }`}
            >
              전체 ({allCandidateIds.length})
            </button>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5 text-[0.71875rem]">
          <span
            className={`whitespace-nowrap rounded-full px-2 py-0.5 font-bold tabular-nums ${
              selectedMemberIds.length > 0
                ? 'bg-[#EEF5FF] text-[#1B64DA]'
                : 'bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            {selectedMemberIds.length}명 선택
          </span>
          {selectedMemberIds.length > 0 && !disabled && (
            <button
              type="button"
              onClick={() => onChangeSelectedIds([])}
              className="shrink-0 whitespace-nowrap rounded-lg px-2 py-1 font-semibold text-[#6B7684] transition hover:bg-[#F2F4F6] hover:text-[#191F28]"
            >
              해제
            </button>
          )}
        </div>
      </div>

      {/* 멤버 다중 체크 리스트 (네이티브 체크박스 + 이름 보호 MemberIdentityRow) */}
      <div
        className={`scrollable-panel divide-y divide-[#F2F4F6] overflow-y-auto rounded-xl border border-[#E5E8EB] bg-white ${
          compact ? 'max-h-[min(11.5rem,30dvh)]' : 'max-h-[min(15rem,40dvh)]'
        }`}
      >
        {filteredList.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-5 text-center">
            <p className="text-[0.78125rem] font-medium text-[#8B95A1]">
              일치하는 멤버가 없습니다
            </p>
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[0.71875rem] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
              >
                검색 초기화
              </button>
            )}
          </div>
        ) : (
          filteredList.map(({ member, roleSummary, isPresident }) => {
            const checked = selectedSet.has(member.id);
            const checkboxId = `${uid}-member-${member.id}`;
            return (
              <label
                key={member.id}
                htmlFor={checkboxId}
                className={`block w-full px-3 transition ${
                  compact ? 'py-2' : 'py-2.5'
                } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${
                  checked ? 'bg-[#F5F9FF]' : 'hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="relative flex h-4.5 w-4.5 shrink-0 items-center justify-center">
                    <input
                      id={checkboxId}
                      type="checkbox"
                      disabled={disabled}
                      checked={checked}
                      onChange={() => toggleMember(member.id)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={`flex h-4.5 w-4.5 items-center justify-center rounded-md border transition peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#3182F6] ${
                        checked
                          ? 'border-[#3182F6] bg-[#3182F6] text-white'
                          : 'border-[#D1D6DB] bg-white'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3 stroke-[3]" />}
                    </span>
                  </span>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <MemberIdentityRow
                      name={member.name}
                      roleSummary={roleSummary}
                      leading={
                        <MemberAvatar
                          name={member.name}
                          colorToken={member.avatarColor}
                          size="xs"
                        />
                      }
                      trailing={
                        <div className="flex shrink-0 items-center gap-1">
                          {isScoped && isPresident && (
                            <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#1B64DA]">
                              대표 창구
                            </span>
                          )}
                          {showPushBadge && member.pushEnabled && (
                            <span
                              aria-label="웹 푸시 수신 가능"
                              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#007A52]"
                            >
                              <BellRing
                                className="h-2.5 w-2.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span>푸시</span>
                            </span>
                          )}
                        </div>
                      }
                    />
                    {!compact && (
                      <p className="truncate pl-8 text-[0.6875rem] text-[#8B95A1]">
                        {member.email}
                      </p>
                    )}
                  </div>
                </div>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
};
