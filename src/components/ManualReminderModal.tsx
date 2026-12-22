import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  Member,
  PushAudienceGroup,
} from '../types/domain';
import { resolvePushAudienceMembers } from '../utils/audienceResolver';
import { AudienceGroupSelector } from './ChangePushComposer';
import {
  MemberMultiSelectPicker,
  MemberMultiSelectPreset,
} from './MemberMultiSelectPicker';
import { ModalActionBar, TdsModal } from './TdsModal';
import { ResponsiveTabStrip } from './UiPrimitives';

export interface ManualReminderPayload {
  eventId?: string;
  taskId?: string;
  recipientMemberIds: string[];
  title: string;
  body: string;
}

interface ManualReminderModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  /** 행사 문맥 ID (있으면 행사명 접두사·TF 빠른 선택 지원) */
  eventId?: string;
  /** 개별 업무 문맥 ID (알림 클릭 시 해당 업무로 바로 이동) */
  taskId?: string;
  /** 모달 헤더에 표시할 문맥 라벨 (예: 행사명 또는 업무명) */
  contextLabel?: string;
  /** 발송 시 제목 앞에 자동 부착할 접두사 (예: "[여름 수련회]") */
  titlePrefix?: string;
  /** 기본 수신 대상 모드 (기본값: 'MEMBERS' — 회원 직접 지정 우선) */
  initialTargetMode?: 'MEMBERS' | 'GROUPS';
  /** 초기 선택 회원 ID 목록 */
  initialMemberIds?: string[];
  /** 초기 선택 그룹 목록 */
  initialGroups?: PushAudienceGroup[];
  /** 초기 제목 */
  initialTitle?: string;
  /** 초기 내용 */
  initialBody?: string;
  /** 업무 담당자 등 추가 빠른 선택 프리셋 */
  extraPreset?: MemberMultiSelectPreset;
  /** 선택 가능한 후보 회원 ID 범위를 제한할 때 전달 (예: 회장 + 해당 행사 담당자) */
  allowedMemberIds?: string[];
  /** 대표 소통 창구(회장) 회원 ID 목록 */
  presidentMemberIds?: string[];
  /** 그룹 선택 탭 표시 여부 (기본 true) */
  allowGroups?: boolean;
  onSend: (payload: ManualReminderPayload) => Promise<void>;
  onToast: (message: string) => void;
}

/**
 * 작업실 · 개별 업무 · 알림 탭 전역에서 사용하는 단일 수동 알림 발송 모달 (1 Action = 1 Canonical Place).
 * 특정 회원 지정(기본)과 대상 그룹 선택을 모두 지원합니다.
 */
export const ManualReminderModal: React.FC<ManualReminderModalProps> = ({
  open,
  onClose,
  snapshot,
  activeTerm,
  currentMember,
  eventId,
  taskId,
  contextLabel,
  titlePrefix,
  initialTargetMode = 'MEMBERS',
  initialMemberIds,
  initialGroups,
  initialTitle = '',
  initialBody = '',
  extraPreset,
  allowedMemberIds,
  presidentMemberIds,
  allowGroups = true,
  onSend,
  onToast,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-manual-rem-form`;
  const prevOpenRef = useRef(false);

  const [targetMode, setTargetMode] = useState<'MEMBERS' | 'GROUPS'>(
    initialTargetMode
  );
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'PRESIDENT',
  ]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;

    setTargetMode(allowGroups ? initialTargetMode : 'MEMBERS');
    setSelectedMemberIds(Array.from(new Set(initialMemberIds || [])));
    setSelectedGroups(
      initialGroups && initialGroups.length > 0
        ? initialGroups
        : eventId
        ? ['EVENT_TF', 'PRESIDENT']
        : ['EXECUTIVES']
    );
    setTitle(initialTitle);
    setBody(initialBody);
  }, [
    open,
    allowGroups,
    initialTargetMode,
    initialMemberIds,
    initialGroups,
    initialTitle,
    initialBody,
    eventId,
  ]);

  const resolvedRecipients = useMemo(() => {
    if (targetMode === 'MEMBERS' || !allowGroups) {
      const validIds = new Set(snapshot.members.map((m) => m.id));
      return Array.from(new Set(selectedMemberIds)).filter((id) =>
        validIds.has(id)
      );
    }
    return resolvePushAudienceMembers(snapshot, activeTerm.id, selectedGroups, {
      eventId,
      excludeMemberId: currentMember.id,
    }).memberIds;
  }, [
    targetMode,
    allowGroups,
    selectedMemberIds,
    snapshot,
    activeTerm.id,
    selectedGroups,
    eventId,
    currentMember.id,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle || !cleanBody) return;

    if (resolvedRecipients.length === 0) {
      onToast(
        targetMode === 'MEMBERS'
          ? '알림을 받을 회원을 1명 이상 선택해 주세요.'
          : '선택한 대상 그룹에 해당하는 회원이 없습니다.'
      );
      return;
    }

    const finalTitle =
      titlePrefix && !cleanTitle.startsWith(titlePrefix)
        ? `${titlePrefix} ${cleanTitle}`
        : cleanTitle;

    setSending(true);
    try {
      await onSend({
        eventId,
        taskId,
        recipientMemberIds: resolvedRecipients,
        title: finalTitle,
        body: cleanBody,
      });
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="알림 보내기"
      contextMeta={
        <>
          {contextLabel && (
            <span className="truncate font-semibold text-ink-secondary">
              {contextLabel}
            </span>
          )}
          <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
            수신 {resolvedRecipients.length}명
          </span>
        </>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="submit"
              form={formId}
              disabled={sending || resolvedRecipients.length === 0}
              className="inline-flex items-center justify-center gap-t2 whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:bg-ink-subtle"
            >
              <Send className="h-4 w-4 shrink-0" />
              <span className="tabular-nums">
                {sending
                  ? '발송 중...'
                  : resolvedRecipients.length > 0
                  ? `${resolvedRecipients.length}명에게 알림 보내기`
                  : '수신 회원 선택'}
              </span>
            </button>
          }
        />
      }
    >
      <form
        id={formId}
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-t3"
      >
        {allowGroups && (
          <ResponsiveTabStrip
            variant="segment"
            equalWidth
            ariaLabel="알림 수신 대상 선택 방식"
            value={targetMode}
            onChange={setTargetMode}
            items={[
              { id: 'MEMBERS', label: '회원 지정', shortLabel: '회원 지정' },
              { id: 'GROUPS', label: '대상 그룹', shortLabel: '그룹' },
            ]}
          />
        )}

        {targetMode === 'MEMBERS' || !allowGroups ? (
          <MemberMultiSelectPicker
            snapshot={snapshot}
            activeTerm={activeTerm}
            eventId={eventId}
            allowedMemberIds={allowedMemberIds}
            presidentMemberIds={presidentMemberIds}
            selectedMemberIds={selectedMemberIds}
            onChangeSelectedIds={setSelectedMemberIds}
            extraPreset={extraPreset}
            searchLabel="알림 받을 회원 검색"
          />
        ) : (
          <div className="rounded-2xl border border-line bg-surface-subtle p-t3">
            <AudienceGroupSelector
              snapshot={snapshot}
              termId={activeTerm.id}
              eventId={eventId}
              excludeMemberId={currentMember.id}
              selectedGroups={selectedGroups}
              onChangeGroups={setSelectedGroups}
              hideEventTf={!eventId}
            />
          </div>
        )}

        <div>
          <label
            htmlFor={`${idPrefix}-title`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            알림 제목
          </label>
          <input
            id={`${idPrefix}-title`}
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="예: 예산 산출표 확인 요청"
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-body`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            내용
          </label>
          <textarea
            id={`${idPrefix}-body`}
            rows={3}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="전달할 내용 입력"
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[13px] outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>
      </form>
    </TdsModal>
  );
};
