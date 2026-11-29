import React, { useMemo } from 'react';
import { BellRing, Check, RotateCcw, Users } from 'lucide-react';
import {
  AppSnapshot,
  PushAudienceGroup,
} from '../types/domain';
import {
  PUSH_AUDIENCE_OPTIONS,
  resolvePushAudienceMembers,
} from '../utils/audienceResolver';
import { TdsSwitch } from './UiPrimitives';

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
 * TF팀 · 임원 · 교역자 · 리더십 전체 중 복수(중복) 선택 가능한 공용 수신 대상 선택기.
 * - 복수 그룹 선택 시 합집합(Set)으로 중복 수신을 자동 제거하고 예상 수신 인원을 실시간 표시한다.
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
      hideEventTf
        ? PUSH_AUDIENCE_OPTIONS.filter((opt) => opt.group !== 'EVENT_TF')
        : PUSH_AUDIENCE_OPTIONS,
    [hideEventTf]
  );

  const toggleGroup = (group: PushAudienceGroup) => {
    if (selectedGroups.includes(group)) {
      onChangeGroups(selectedGroups.filter((g) => g !== group));
    } else {
      onChangeGroups([...selectedGroups, group]);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11.5px] font-bold text-[#333D4B]">
          수신 대상 선택{' '}
          <span className="font-medium text-[#8B95A1]">(중복 선택 가능)</span>
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
          <Users className="h-3 w-3" />
          <span>
            {resolved.memberIds.length > 0
              ? `총 ${resolved.memberIds.length}명 수신`
              : '수신 대상 없음'}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {visibleOptions.map((opt) => {
          const active = selectedGroups.includes(opt.group);
          const count = resolved.countsByGroup[opt.group];
          return (
            <button
              key={opt.group}
              type="button"
              onClick={() => toggleGroup(opt.group)}
              className={`flex items-center justify-between gap-1 rounded-xl border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-[#3182F6] bg-[#EEF5FF] text-[#1B64DA] shadow-2xs'
                  : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#C9CFD6]'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="truncate text-[12px] font-bold">
                    {opt.label}
                  </span>
                  <span
                    className={`text-[10.5px] font-semibold tabular-nums ${
                      active ? 'text-[#1B64DA]' : 'text-[#8B95A1]'
                    }`}
                  >
                    {count}
                  </span>
                </div>
              </div>
              <span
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

      {resolved.members.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-white/80 px-2.5 py-1.5 text-[11px] text-[#4E5968] ring-1 ring-[#E5E8EB]">
          <span className="font-semibold text-[#8B95A1]">발송 대상:</span>
          {resolved.members.slice(0, 7).map((m) => (
            <span
              key={m.id}
              className="rounded bg-[#F2F4F6] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#191F28]"
            >
              {m.name}
            </span>
          ))}
          {resolved.members.length > 7 && (
            <span className="text-[10.5px] font-semibold text-[#6B7684]">
              외 {resolved.members.length - 7}명
            </span>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-[#8B95A1]">
          발송자 본인을 제외하고 수신할 대상을 1개 이상 선택해 주세요.
        </p>
      )}
    </div>
  );
};

interface ChangePushComposerProps {
  snapshot: AppSnapshot;
  termId: string;
  eventId?: string;
  currentMemberId: string;
  enabled: boolean;
  onChangeEnabled: (next: boolean) => void;
  selectedGroups: PushAudienceGroup[];
  onChangeGroups: (groups: PushAudienceGroup[]) => void;
  message: string;
  onChangeMessage: (text: string) => void;
  autoSummary: string;
}

/**
 * 행사 계획 수정 모달 하단 공용 옵트인(기본 OFF) '변경 내용 푸시' 블록.
 * - 매번 수정 시 알림 피로를 막기 위해 기본 OFF로 유지하며, 필요할 때만 켜서 대상을 중복 선택해 발송한다.
 */
export const ChangePushComposer: React.FC<ChangePushComposerProps> = ({
  snapshot,
  termId,
  eventId,
  currentMemberId,
  enabled,
  onChangeEnabled,
  selectedGroups,
  onChangeGroups,
  message,
  onChangeMessage,
  autoSummary,
}) => {
  return (
    <div
      className={`space-y-3 rounded-2xl border p-3.5 transition ${
        enabled
          ? 'border-[#BFDBFE] bg-[#F5F9FF]'
          : 'border-[#E5E8EB] bg-[#FAFBFD]'
      }`}
    >
      <TdsSwitch
        checked={enabled}
        onChange={(next) => {
          onChangeEnabled(next);
          if (next && !message.trim()) {
            onChangeMessage(autoSummary);
          }
        }}
        label="저장 시 변경 내용 푸시 알림 보내기"
        description={
          enabled
            ? '선택한 대상에게 변경 요약과 함께 알림을 발송합니다.'
            : '꺼두면 알림 없이 변경 내용만 조용히 저장합니다.'
        }
      />

      {enabled && (
        <div className="space-y-3 border-t border-[#DBEAFE] pt-3">
          <AudienceGroupSelector
            snapshot={snapshot}
            termId={termId}
            eventId={eventId}
            excludeMemberId={currentMemberId}
            selectedGroups={selectedGroups}
            onChangeGroups={onChangeGroups}
          />

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#333D4B]">
                <BellRing className="h-3.5 w-3.5 text-[#3182F6]" />
                <span>푸시 알림 메시지</span>
              </label>
              <button
                type="button"
                onClick={() => onChangeMessage(autoSummary)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B64DA] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>변경 요약 자동 채우기</span>
              </button>
            </div>
            <textarea
              rows={2}
              value={message}
              onChange={(e) => onChangeMessage(e.target.value)}
              placeholder={autoSummary}
              className="w-full rounded-xl border border-[#BFDBFE] bg-white px-3 py-2 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6]"
            />
          </div>
        </div>
      )}
    </div>
  );
};
