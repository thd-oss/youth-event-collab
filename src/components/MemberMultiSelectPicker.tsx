import React, { useId, useMemo, useState } from 'react';
import { BellRing, Check, Search, X } from 'lucide-react';
import { AppSnapshot, FiscalTerm } from '../types/domain';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar, MemberIdentityRow } from './UiPrimitives';

interface MemberMultiSelectPickerProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  selectedMemberIds: string[];
  onChangeSelectedIds: (nextIds: string[]) => void;
  /** 행사 워크스페이스 내에서 열렸을 때 해당 행사 TF 멤버 빠른 선택 지원 */
  eventId?: string;
}

export const MemberMultiSelectPicker: React.FC<MemberMultiSelectPickerProps> = ({
  snapshot,
  activeTerm,
  selectedMemberIds,
  onChangeSelectedIds,
  eventId,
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

  const memberMetaList = useMemo(() => {
    const tfRoleMap = new Map(snapshot.tfRoles.map((r) => [r.id, r.name]));
    return snapshot.members.map((member) => {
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
      const tfRoleName = tfAssign ? tfRoleMap.get(tfAssign.tfRoleId) : undefined;
      const roleSummary = [
        ...standingNames,
        ...(tfRoleName ? [`TF ${tfRoleName}`] : []),
      ].join(' · ');

      return {
        member,
        roleSummary: roleSummary || '청년부 리더',
        isEventTf: Boolean(tfAssign),
      };
    });
  }, [snapshot, activeTerm.id, eventId]);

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
    const next = new Set(selectedMemberIds);
    if (next.has(memberId)) {
      next.delete(memberId);
    } else {
      next.add(memberId);
    }
    onChangeSelectedIds(Array.from(next));
  };

  const isEventTfSelected =
    eventTfMemberIds.length > 0 &&
    selectedMemberIds.length === eventTfMemberIds.length &&
    eventTfMemberIds.every((id) => selectedSet.has(id));

  const isStandingSelected =
    standingMemberIds.length > 0 &&
    selectedMemberIds.length === standingMemberIds.length &&
    standingMemberIds.every((id) => selectedSet.has(id));

  const isAllSelected =
    snapshot.members.length > 0 &&
    selectedMemberIds.length === snapshot.members.length;

  return (
    <div className="@container space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
      {/* 검색 입력 */}
      <div className="relative">
        <label htmlFor={searchInputId} className="sr-only">
          알림 받을 멤버 검색
        </label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
        />
        <input
          id={searchInputId}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="이름, 이메일, 직책 검색"
          className="w-full rounded-xl border border-[#E5E8EB] bg-white py-2 pr-9 pl-8 text-[0.8125rem] text-[#191F28] focus:border-[#3182F6]"
        />
        {query && (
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

      {/* 빠른 선택 프리셋 + 선택 현황 통합 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {eventTfMemberIds.length > 0 && (
            <button
              type="button"
              aria-pressed={isEventTfSelected}
              onClick={() => onChangeSelectedIds(eventTfMemberIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition ${
                isEventTfSelected
                  ? 'border-[#3182F6] bg-[#3182F6] text-white'
                  : 'border-[#BFDBFE] bg-[#EEF5FF] text-[#1B64DA] hover:bg-[#DCEBFF]'
              }`}
            >
              이 행사 TF ({eventTfMemberIds.length})
            </button>
          )}
          {standingMemberIds.length > 0 && (
            <button
              type="button"
              aria-pressed={isStandingSelected}
              onClick={() => onChangeSelectedIds(standingMemberIds)}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition ${
                isStandingSelected
                  ? 'border-[#191F28] bg-[#191F28] text-white'
                  : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:bg-[#F2F4F6]'
              }`}
            >
              임원단 ({standingMemberIds.length})
            </button>
          )}
          <button
            type="button"
            aria-pressed={isAllSelected}
            onClick={() => onChangeSelectedIds(snapshot.members.map((m) => m.id))}
            className={`shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[0.71875rem] font-semibold tabular-nums transition ${
              isAllSelected
                ? 'border-[#191F28] bg-[#191F28] text-white'
                : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:bg-[#F2F4F6]'
            }`}
          >
            전체 ({snapshot.members.length})
          </button>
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
          {selectedMemberIds.length > 0 && (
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
      <div className="scrollable-panel max-h-[min(15rem,40dvh)] divide-y divide-[#F2F4F6] overflow-y-auto rounded-xl border border-[#E5E8EB] bg-white">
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
          filteredList.map(({ member, roleSummary }) => {
            const checked = selectedSet.has(member.id);
            const checkboxId = `${uid}-member-${member.id}`;
            return (
              <label
                key={member.id}
                htmlFor={checkboxId}
                className={`block w-full cursor-pointer px-3 py-2.5 transition ${
                  checked ? 'bg-[#F5F9FF]' : 'hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="relative flex h-4.5 w-4.5 shrink-0 items-center justify-center">
                    <input
                      id={checkboxId}
                      type="checkbox"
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
                        member.pushEnabled ? (
                          <span
                            aria-label="웹 푸시 수신 가능"
                            className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#007A52]"
                          >
                            <BellRing className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                            <span>푸시</span>
                          </span>
                        ) : undefined
                      }
                    />
                    <p className="truncate pl-8 text-[0.6875rem] text-[#8B95A1]">
                      {member.email}
                    </p>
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
