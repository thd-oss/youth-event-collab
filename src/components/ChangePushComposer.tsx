import React, { useId, useMemo } from 'react';
import { BellRing, Check, RotateCcw, Users } from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  PushAudienceGroup,
} from '../types/domain';
import {
  PUSH_AUDIENCE_OPTIONS,
  resolvePushAudienceMembers,
} from '../utils/audienceResolver';
import { getEventScopedCandidateMemberIds } from '../utils/scheduleEngine';
import { MemberMultiSelectPicker } from './MemberMultiSelectPicker';
import { ResponsiveTabStrip, TdsSwitch } from './UiPrimitives';

interface AudienceGroupSelectorProps {
  snapshot: AppSnapshot;
  termId: string;
  eventId?: string;
  excludeMemberId?: string;
  selectedGroups: PushAudienceGroup[];
  onChangeGroups: (groups: PushAudienceGroup[]) => void;
  /** 이벤트가 없는 전역 공지에서는 TF팀 칩 숨김 여부 (기본 false) */
  hideEventTf?: boolean;
}

/**
 * TF팀 · 임원 · 교역자 · 리더십 전체 중 복수 선택 가능한 공용 수신 대상 선택기.
 */
export const AudienceGroupSelector: React.FC<AudienceGroupSelectorProps> = ({
  snapshot,
  termId,
  eventId,
  excludeMemberId,
  selectedGroups,
  onChangeGroups,
  hideEventTf = false,
}) => {
  const resolved = useMemo(
    () =>
      resolvePushAudienceMembers(snapshot, termId, selectedGroups, {
        eventId,
        excludeMemberId,
      }),
    [snapshot, termId, selectedGroups, eventId, excludeMemberId]
  );

  const visibleOptions = useMemo(
    () =>
      PUSH_AUDIENCE_OPTIONS.filter((opt) => {
        if (hideEventTf && opt.group === 'EVENT_TF') return false;
        if (
          opt.hideWhenEmpty &&
          !selectedGroups.includes(opt.group) &&
          resolved.allCountsByGroup[opt.group] === 0
        ) {
          return false;
        }
        return true;
      }),
    [hideEventTf, selectedGroups, resolved.allCountsByGroup]
  );

  const toggleGroup = (group: PushAudienceGroup) => {
    if (selectedGroups.includes(group)) {
      onChangeGroups(selectedGroups.filter((g) => g !== group));
    } else {
      onChangeGroups([...selectedGroups, group]);
    }
  };

  const hasRecipients = resolved.memberIds.length > 0;
  const onlySelfExcluded = !hasRecipients && Boolean(resolved.excludedSelfMember);

  return (
    <div className="@container space-y-t2">
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <span className="text-[0.75rem] font-bold text-[#333D4B]">
          수신 대상
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-full px-2 py-0.5 text-[0.6875rem] font-bold tabular-nums ${
            hasRecipients
              ? 'bg-[#EEF5FF] text-[#1B64DA]'
              : onlySelfExcluded
              ? 'bg-[#F2F4F6] text-[#4E5968]'
              : 'bg-[#FFF0F1] text-[#C81E2B]'
          }`}
        >
          <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            {hasRecipients
              ? `${resolved.memberIds.length}명 수신`
              : onlySelfExcluded
              ? '본인 제외 · 0명'
              : '대상 선택 필요'}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-t2">
        {visibleOptions.map((opt) => {
          const active = selectedGroups.includes(opt.group);
          const count = resolved.allCountsByGroup[opt.group];
          return (
            <button
              key={opt.group}
              type="button"
              aria-pressed={active}
              onClick={() => toggleGroup(opt.group)}
              className={`flex min-w-0 items-center justify-between gap-t1 rounded-xl border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-[#3182F6] bg-[#EEF5FF] text-[#1B64DA] shadow-2xs'
                  : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#C9CFD6]'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-t1">
                <span className="min-w-0 truncate text-[0.75rem] font-bold">
                  {opt.label}
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap text-[0.6875rem] font-semibold tabular-nums ${
                    active ? 'text-[#1B64DA]' : 'text-[#8B95A1]'
                  }`}
                >
                  {count}
                </span>
              </div>
              <span
                aria-hidden="true"
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition ${
                  active
                    ? 'border-[#3182F6] bg-[#3182F6] text-white'
                    : 'border-[#D1D6DB] bg-white text-transparent'
                }`}
              >
                <Check className="h-2.5 w-2.5" />
              </span>
            </button>
          );
        })}
      </div>

      {(resolved.members.length > 0 || resolved.excludedSelfMember) && (
        <div className="flex flex-wrap items-center gap-t1 rounded-xl bg-white/80 px-2.5 py-1.5 text-[0.6875rem] text-[#4E5968] ring-1 ring-[#E5E8EB]">
          <span className="shrink-0 whitespace-nowrap font-semibold text-[#8B95A1]">
            발송 대상:
          </span>
          {resolved.members.slice(0, 7).map((m) => (
            <span
              key={m.id}
              className="shrink-0 whitespace-nowrap rounded bg-[#F2F4F6] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#191F28]"
            >
              {m.name}
            </span>
          ))}
          {resolved.members.length > 7 && (
            <span className="shrink-0 whitespace-nowrap text-[0.6875rem] font-semibold text-[#6B7684] tabular-nums">
              외 {resolved.members.length - 7}명
            </span>
          )}
          {resolved.excludedSelfMember && (
            <span className="shrink-0 whitespace-nowrap rounded border border-dashed border-[#CBD2D9] bg-[#F9FAFB] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#6B7684]">
              {resolved.excludedSelfMember.name} (본인 제외)
            </span>
          )}
        </div>
      )}
    </div>
  );
};

interface ChangePushComposerProps {
  snapshot: AppSnapshot;
  termId: string;
  activeTerm?: FiscalTerm;
  eventId?: string;
  currentMemberId: string;
  enabled: boolean;
  onChangeEnabled: (next: boolean) => void;
  targetMode?: 'GROUPS' | 'MEMBERS';
  onChangeTargetMode?: (mode: 'GROUPS' | 'MEMBERS') => void;
  selectedGroups: PushAudienceGroup[];
  onChangeGroups: (groups: PushAudienceGroup[]) => void;
  selectedMemberIds?: string[];
  onChangeMemberIds?: (ids: string[]) => void;
  message: string;
  onChangeMessage: (text: string) => void;
  autoSummary: string;
}

/**
 * 행사 계획 수정 모달 하단 공용 옵트인(기본 OFF) '변경 내용 푸시' 블록.
 */
export const ChangePushComposer: React.FC<ChangePushComposerProps> = ({
  snapshot,
  termId,
  activeTerm,
  eventId,
  currentMemberId,
  enabled,
  onChangeEnabled,
  targetMode = 'GROUPS',
  onChangeTargetMode,
  selectedGroups,
  onChangeGroups,
  selectedMemberIds = [],
  onChangeMemberIds,
  message,
  onChangeMessage,
  autoSummary,
}) => {
  const uid = useId().replace(/:/g, '');
  const switchId = `${uid}-push-enabled`;
  const messageId = `${uid}-push-message`;
  const resolvedTerm =
    activeTerm || snapshot.terms.find((t) => t.id === termId) || snapshot.terms[0];
  const supportsMemberPicker = Boolean(
    resolvedTerm && onChangeTargetMode && onChangeMemberIds
  );
  const eventCandidateScope = useMemo(
    () =>
      eventId && resolvedTerm
        ? getEventScopedCandidateMemberIds(snapshot, resolvedTerm.id, eventId)
        : null,
    [snapshot, resolvedTerm, eventId]
  );

  return (
    <div
      className={`@container space-y-t3 rounded-2xl border p-t3 transition ${
        enabled
          ? 'border-[#BFDBFE] bg-[#F5F9FF]'
          : 'border-[#E5E8EB] bg-[#FAFBFD]'
      }`}
    >
      <TdsSwitch
        id={switchId}
        checked={enabled}
        onChange={(next) => {
          onChangeEnabled(next);
          if (next && !message.trim()) {
            onChangeMessage(autoSummary);
          }
        }}
        label="저장 시 변경 내용 푸시 알림"
        meta={
          !enabled ? (
            <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#6B7684]">
              꺼짐 · 조용히 저장
            </span>
          ) : undefined
        }
        className="border-none bg-transparent p-0 hover:bg-transparent"
      />

      {enabled && (
        <div className="space-y-t3 border-t border-[#DBEAFE] pt-3">
          {supportsMemberPicker && (
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="변경 알림 수신 방식"
              value={targetMode}
              onChange={onChangeTargetMode!}
              items={[
                { id: 'GROUPS', label: '대상 그룹', shortLabel: '그룹' },
                { id: 'MEMBERS', label: '회원 지정', shortLabel: '회원 지정' },
              ]}
            />
          )}

          {supportsMemberPicker && targetMode === 'MEMBERS' && resolvedTerm ? (
            <MemberMultiSelectPicker
              snapshot={snapshot}
              activeTerm={resolvedTerm}
              eventId={eventId}
              allowedMemberIds={eventCandidateScope?.candidateIds}
              presidentMemberIds={eventCandidateScope?.presidentIds}
              compact
              selectedMemberIds={selectedMemberIds}
              onChangeSelectedIds={onChangeMemberIds!}
              searchLabel="변경 알림 받을 회원 검색"
            />
          ) : (
            <AudienceGroupSelector
              snapshot={snapshot}
              termId={termId}
              eventId={eventId}
              excludeMemberId={currentMemberId}
              selectedGroups={selectedGroups}
              onChangeGroups={onChangeGroups}
            />
          )}

          <div className="space-y-t2">
            <div className="flex flex-wrap items-center justify-between gap-x-t2 gap-y-t1">
              <label
                htmlFor={messageId}
                className="inline-flex items-center gap-t1 whitespace-nowrap text-[0.75rem] font-bold text-[#333D4B]"
              >
                <BellRing
                  className="h-3.5 w-3.5 shrink-0 text-[#3182F6]"
                  aria-hidden="true"
                />
                <span>푸시 메시지</span>
              </label>
              <button
                type="button"
                onClick={() => onChangeMessage(autoSummary)}
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2 py-1 text-[0.6875rem] font-semibold text-[#1B64DA] transition hover:bg-[#EEF5FF]"
              >
                <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>자동 요약</span>
              </button>
            </div>
            <textarea
              id={messageId}
              rows={2}
              value={message}
              onChange={(e) => onChangeMessage(e.target.value)}
              placeholder={autoSummary}
              className="w-full rounded-xl border border-[#BFDBFE] bg-white px-3 py-2 text-[0.78125rem] text-[#191F28] focus:border-[#3182F6]"
            />
          </div>
        </div>
      )}
    </div>
  );
};
