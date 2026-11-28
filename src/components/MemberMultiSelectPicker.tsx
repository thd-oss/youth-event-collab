import React, { useMemo, useState } from 'react';
import { BellRing, Check, Search } from 'lucide-react';
import { AppSnapshot, FiscalTerm } from '../types/domain';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar } from './UiPrimitives';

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

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
      {/* 검색 + 빠른 선택 프리셋 */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="이름, 이메일, 직책 검색..."
          aria-label="알림 받을 멤버 검색"
          className="w-full rounded-xl border border-[#E5E8EB] bg-white py-2 pr-3 pl-8 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6]"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {eventTfMemberIds.length > 0 && (
          <button
            type="button"
            onClick={() => onChangeSelectedIds(eventTfMemberIds)}
            className="rounded-lg border border-[#BFDBFE] bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
          >
            이 행사 TF ({eventTfMemberIds.length})
          </button>
        )}
        {standingMemberIds.length > 0 && (
          <button
            type="button"
            onClick={() => onChangeSelectedIds(standingMemberIds)}
            className="rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
          >
            임원단 ({standingMemberIds.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => onChangeSelectedIds(snapshot.members.map((m) => m.id))}
          className="rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
        >
          전체 ({snapshot.members.length})
        </button>
        {selectedMemberIds.length > 0 && (
          <button
            type="button"
            onClick={() => onChangeSelectedIds([])}
            className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-[#8B95A1] transition hover:bg-[#F2F4F6] hover:text-[#4E5968]"
          >
            선택 해제
          </button>
        )}
      </div>

      {/* 멤버 다중 체크 리스트 */}
      <div className="max-h-52 divide-y divide-[#F2F4F6] overflow-y-auto rounded-xl border border-[#E5E8EB] bg-white">
        {filteredList.length === 0 ? (
          <p className="py-5 text-center text-[12.5px] text-[#8B95A1]">
            검색 조건에 맞는 리더가 없습니다.
          </p>
        ) : (
          filteredList.map(({ member, roleSummary }) => {
            const checked = selectedSet.has(member.id);
            return (
              <button
                key={member.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggleMember(member.id)}
                className={`flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left transition ${
                  checked ? 'bg-[#F5F9FF]' : 'hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                      checked
                        ? 'border-[#3182F6] bg-[#3182F6] text-white'
                        : 'border-[#D1D6DB] bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <MemberAvatar
                    name={member.name}
                    colorToken={member.avatarColor}
                    size="xs"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-bold text-[#191F28]">
                        {member.name}
                      </span>
                      <span className="truncate text-[11px] font-medium text-[#6B7684]">
                        {roleSummary}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-[#8B95A1]">{member.email}</p>
                  </div>
                </div>
                {member.pushEnabled && (
                  <span
                    title="기기 웹 푸시 연결됨"
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#007A52]"
                  >
                    <BellRing className="h-2.5 w-2.5" />
                    <span>푸시</span>
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* 하단 선택 요약 */}
      <div className="flex items-center justify-between text-[12px]">
        <span className="font-medium text-[#6B7684]">선택된 수신자</span>
        <span
          className={`font-bold tabular-nums ${
            selectedMemberIds.length > 0 ? 'text-[#1B64DA]' : 'text-[#8B95A1]'
          }`}
        >
          {selectedMemberIds.length}명
        </span>
      </div>
    </div>
  );
};
