import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Search,
  Send,
  UserPlus,
} from 'lucide-react';
import {
  AppSnapshot,
  FiscalTerm,
  RotationEligibleScope,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import {
  buildRotationEligibleCandidates,
  buildRotationNotificationContent,
  findMemberOrExternalLeaderForName,
  resolveRotationSlot,
  ROTATION_ELIGIBLE_SCOPE_LABEL,
  RotationEligibleCandidate,
} from '../utils/rotationEngine';
import { isValidIsoDate } from '../utils/temporalBridge';
import { ModalActionBar, TdsModal } from './TdsModal';

const SCOPE_ORDER: RotationEligibleScope[] = ['ALL', 'LEADERSHIP', 'SHEPHERDING'];

interface RotationSlotPickerModalProps {
  open: boolean;
  schedule: RotationSchedule | null;
  slotId: string | null;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canEdit: boolean;
  onSelectSlotId: (slotId: string) => void;
  onChangeScope: (scope: RotationEligibleScope) => void;
  onSaveSlot: (
    nextSlot: RotationSlot,
    options?: { advanceToNext?: boolean; keepOpen?: boolean }
  ) => void;
  onSendReminder: (
    schedule: RotationSchedule,
    slot: RotationSlot
  ) => Promise<void>;
  onClose: () => void;
}

export const RotationSlotPickerModal: React.FC<RotationSlotPickerModalProps> = ({
  open,
  schedule,
  slotId,
  snapshot,
  activeTerm,
  canEdit,
  onSelectSlotId,
  onChangeScope,
  onSaveSlot,
  onSendReminder,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [continuousMode, setContinuousMode] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDateIso, setDraftDateIso] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [draftNotifyLeaderId, setDraftNotifyLeaderId] = useState('');
  const [sending, setSending] = useState(false);

  const slots = schedule?.slots || [];
  const currentIndex = useMemo(
    () => slots.findIndex((s) => s.id === slotId),
    [slots, slotId]
  );
  const activeSlot = currentIndex >= 0 ? slots[currentIndex] : null;
  const effectiveScope: RotationEligibleScope = schedule?.eligibleScope || 'ALL';

  useEffect(() => {
    if (!open || !activeSlot) return;
    setSearch('');
    setDraftLabel(activeSlot.label);
    setDraftDateIso(activeSlot.dateIso || '');
    setDraftNote(activeSlot.note || '');
    setDraftNotifyLeaderId(activeSlot.notifyLeaderMemberId || '');
  }, [open, activeSlot?.id]);

  useEffect(() => {
    if (!open) {
      setDetailsOpen(false);
      setSearch('');
    }
  }, [open]);

  const resolvedCurrent = useMemo(
    () =>
      activeSlot ? resolveRotationSlot(snapshot.members, activeSlot) : null,
    [activeSlot, snapshot.members]
  );

  const candidates = useMemo(
    () =>
      buildRotationEligibleCandidates(
        snapshot,
        activeTerm.id,
        effectiveScope,
        schedule
      ),
    [snapshot, activeTerm.id, effectiveScope, schedule]
  );

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.defaultNotifyLeaderName || '').toLowerCase().includes(q)
    );
  }, [candidates, search]);

  const hasExactMatch = useMemo(() => {
    const q = search.trim().replace(/\s+/g, '').toLowerCase();
    if (!q) return true;
    return candidates.some(
      (c) => c.name.replace(/\s+/g, '').toLowerCase() === q
    );
  }, [candidates, search]);

  const reminderPreview = useMemo(() => {
    if (!schedule || !activeSlot) return null;
    return buildRotationNotificationContent(
      schedule,
      activeSlot,
      snapshot.members
    );
  }, [schedule, activeSlot, snapshot.members]);

  const sortedMembers = useMemo(
    () =>
      [...snapshot.members].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [snapshot.members]
  );

  const handlePickCandidate = (candidate: RotationEligibleCandidate) => {
    if (!canEdit || !activeSlot) return;
    const nextSlot: RotationSlot = candidate.memberId
      ? {
          ...activeSlot,
          memberId: candidate.memberId,
          assigneeName: candidate.name,
          notifyLeaderMemberId: undefined,
        }
      : {
          ...activeSlot,
          memberId: undefined,
          assigneeName: candidate.name,
          notifyLeaderMemberId: candidate.defaultNotifyLeaderMemberId,
        };
    onSaveSlot(nextSlot, { advanceToNext: continuousMode });
  };

  const handlePickCustomName = () => {
    if (!canEdit || !activeSlot) return;
    const clean = search.trim();
    if (!clean) return;
    const match = findMemberOrExternalLeaderForName(snapshot, clean);
    const nextSlot: RotationSlot = match.memberId
      ? {
          ...activeSlot,
          memberId: match.memberId,
          assigneeName:
            snapshot.members.find((m) => m.id === match.memberId)?.name || clean,
          notifyLeaderMemberId: undefined,
        }
      : {
          ...activeSlot,
          memberId: undefined,
          assigneeName: clean,
          notifyLeaderMemberId: match.defaultNotifyLeaderMemberId,
        };
    setSearch('');
    onSaveSlot(nextSlot, { advanceToNext: continuousMode });
  };

  const handleClearOrSkip = (mode: 'clear' | 'skip') => {
    if (!canEdit || !activeSlot) return;
    onSaveSlot(
      {
        ...activeSlot,
        memberId: undefined,
        assigneeName: mode === 'skip' ? '-' : '',
        notifyLeaderMemberId: undefined,
      },
      { advanceToNext: mode === 'skip' && continuousMode, keepOpen: mode === 'clear' }
    );
  };

  const handleSaveDetails = () => {
    if (!canEdit || !activeSlot) return;
    onSaveSlot(
      {
        ...activeSlot,
        label: draftLabel.trim() || activeSlot.label,
        dateIso: isValidIsoDate(draftDateIso) ? draftDateIso : undefined,
        note: draftNote.trim() || undefined,
        ...(resolvedCurrent?.isExternalMember
          ? { notifyLeaderMemberId: draftNotifyLeaderId || undefined }
          : {}),
      },
      { advanceToNext: false, keepOpen: true }
    );
    setDetailsOpen(false);
  };

  const isSelectedCandidate = (c: RotationEligibleCandidate): boolean => {
    if (!activeSlot || !resolvedCurrent || resolvedCurrent.isEmpty || resolvedCurrent.isSkipped) {
      return false;
    }
    if (c.memberId && activeSlot.memberId === c.memberId) return true;
    return !c.memberId && !activeSlot.memberId && resolvedCurrent.displayName === c.name;
  };

  const hasDetailsDirty = Boolean(
    activeSlot &&
      (draftLabel !== activeSlot.label ||
        draftDateIso !== (activeSlot.dateIso || '') ||
        draftNote !== (activeSlot.note || '') ||
        (resolvedCurrent?.isExternalMember &&
          draftNotifyLeaderId !== (activeSlot.notifyLeaderMemberId || '')))
  );

  return (
    <TdsModal
      open={Boolean(open && activeSlot && schedule)}
      onClose={onClose}
      title={activeSlot ? `${activeSlot.label} 담당` : '순번 담당'}
      isDirty={hasDetailsDirty}
      disableDirtyGuard={!detailsOpen}
      contextMeta={
        schedule && activeSlot ? (
          <div className="flex flex-wrap items-center gap-t2">
            <span className="truncate font-semibold text-ink-secondary">
              {schedule.title}
            </span>
            <div className="inline-flex items-center rounded-lg bg-surface-recessed p-0.5">
              <button
                type="button"
                aria-label="이전 칸"
                disabled={currentIndex <= 0}
                onClick={() =>
                  currentIndex > 0 && onSelectSlotId(slots[currentIndex - 1].id)
                }
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-white disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-bold text-ink-primary tabular-nums whitespace-nowrap">
                {currentIndex + 1}/{slots.length}
              </span>
              <button
                type="button"
                aria-label="다음 칸"
                disabled={currentIndex >= slots.length - 1}
                onClick={() =>
                  currentIndex < slots.length - 1 &&
                  onSelectSlotId(slots[currentIndex + 1].id)
                }
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary hover:bg-white disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : undefined
      }
      footer={
        schedule && activeSlot ? (
          <ModalActionBar
            secondary={
              reminderPreview ? (
                <button
                  type="button"
                  disabled={sending}
                  onClick={async () => {
                    setSending(true);
                    try {
                      await onSendReminder(schedule, activeSlot);
                    } finally {
                      setSending(false);
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3.5 py-2 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-border disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {reminderPreview.viaLeaderRelay
                      ? `${reminderPreview.recipientName} 목자 알림`
                      : `${reminderPreview.recipientName}님 알림`}
                  </span>
                </button>
              ) : undefined
            }
            primary={
              detailsOpen && hasDetailsDirty && canEdit ? (
                <button
                  type="button"
                  onClick={handleSaveDetails}
                  className="min-h-[40px] whitespace-nowrap rounded-xl bg-brand-primary px-5 py-2 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                >
                  세부 저장
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] whitespace-nowrap rounded-xl bg-surface-recessed px-5 py-2 text-[13.5px] font-bold text-ink-primary transition hover:bg-line"
                >
                  닫기
                </button>
              )
            }
          />
        ) : undefined
      }
    >
      {activeSlot && schedule && (
        <div className="space-y-t3">
          {/* 대상 범위 + 연속 배정 */}
          {canEdit && (
            <div className="flex flex-wrap items-center justify-between gap-t2">
              <div className="inline-flex rounded-xl bg-surface-recessed p-0.5">
                {SCOPE_ORDER.map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => onChangeScope(scope)}
                    className={`min-h-[30px] whitespace-nowrap rounded-lg px-2.5 py-1 text-[12px] font-bold transition ${
                      effectiveScope === scope
                        ? 'bg-white text-ink-primary shadow-2xs'
                        : 'text-ink-muted hover:text-ink-secondary'
                    }`}
                  >
                    {ROTATION_ELIGIBLE_SCOPE_LABEL[scope]}
                  </button>
                ))}
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={continuousMode}
                onClick={() => setContinuousMode((v) => !v)}
                className={`inline-flex min-h-[30px] items-center gap-t1 whitespace-nowrap rounded-xl px-2.5 py-1 text-[12px] font-bold transition ${
                  continuousMode
                    ? 'bg-brand-soft text-brand-primary'
                    : 'bg-surface-recessed text-ink-muted'
                }`}
              >
                <span>연속 배정</span>
                <span className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition ${continuousMode ? 'bg-brand-primary justify-end' : 'bg-line-strong justify-start'}`}>
                  <span className="h-3 w-3 rounded-full bg-white shadow-2xs" />
                </span>
              </button>
            </div>
          )}

          {/* 현재 배정 요약 + 비우기/휴회 */}
          <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-surface-subtle px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-t1 text-[12.5px]">
              <span className="font-semibold text-ink-muted">현재</span>
              <span className="font-extrabold text-ink-primary">
                {!resolvedCurrent || resolvedCurrent.isEmpty
                  ? '미배정'
                  : resolvedCurrent.isSkipped
                  ? '휴회 (-)'
                  : resolvedCurrent.displayName}
              </span>
              {resolvedCurrent?.viaLeaderRelay && resolvedCurrent.notifyLeader && (
                <span className="rounded-md bg-[#FEF3C7] px-1.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                  → {resolvedCurrent.notifyLeader.name} 목자
                </span>
              )}
              {resolvedCurrent?.isExternalMember && !resolvedCurrent.notifyLeader && (
                <span className="rounded-md bg-[#FFF0F1] px-1.5 py-0.5 text-[11px] font-bold text-[#C81E2B]">
                  목자 미지정
                </span>
              )}
            </div>
            {canEdit && (
              <div className="flex shrink-0 items-center gap-t1">
                {resolvedCurrent && !resolvedCurrent.isEmpty && (
                  <button
                    type="button"
                    onClick={() => handleClearOrSkip('clear')}
                    className="rounded-lg bg-white px-2 py-1 text-[11.5px] font-bold text-ink-secondary ring-1 ring-line hover:bg-surface-canvas"
                  >
                    비우기
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleClearOrSkip('skip')}
                  className="rounded-lg bg-white px-2 py-1 text-[11.5px] font-bold text-ink-muted ring-1 ring-line hover:bg-surface-canvas"
                >
                  휴회(-)
                </button>
              </div>
            )}
          </div>

          {/* 검색 / 직접 입력 */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="이름 검색 또는 직접 입력"
              aria-label="담당자 검색"
              className="w-full rounded-xl border border-line bg-white py-2.5 pr-3 pl-9 text-[13.5px] font-medium text-ink-primary outline-none focus:border-brand-primary"
            />
          </div>

          {/* 1탭 후보 그리드 (0회 우선) */}
          <div className="scrollable-panel max-h-[42dvh] overflow-y-auto pr-0.5">
            {filteredCandidates.length === 0 ? (
              <p className="rounded-2xl bg-surface-subtle px-4 py-6 text-center text-[13px] font-medium text-ink-muted">
                일치하는 후보가 없습니다.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-t2 sm:grid-cols-3">
                {filteredCandidates.map((c) => {
                  const selected = isSelectedCandidate(c);
                  return (
                    <button
                      key={c.key}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => handlePickCandidate(c)}
                      className={`flex min-h-[44px] min-w-0 items-center justify-between gap-t1 rounded-xl px-3 py-2 text-left transition touch-manipulation ${
                        selected
                          ? 'bg-brand-primary text-white shadow-2xs'
                          : 'bg-surface-subtle text-ink-primary hover:bg-brand-soft'
                      } disabled:opacity-60`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-bold">
                          {c.name}
                        </span>
                        {c.isExternal && c.defaultNotifyLeaderName && (
                          <span
                            className={`block truncate text-[10.5px] font-semibold ${
                              selected ? 'text-white/80' : 'text-ink-muted'
                            }`}
                          >
                            → {c.defaultNotifyLeaderName}
                          </span>
                        )}
                      </span>
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums whitespace-nowrap ${
                          selected
                            ? 'bg-white/20 text-white'
                            : c.assignedCount === 0
                            ? 'bg-brand-soft text-brand-primary'
                            : 'bg-surface-recessed text-ink-muted'
                        }`}
                      >
                        {c.assignedCount}회
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {canEdit && search.trim() && !hasExactMatch && (
              <button
                type="button"
                onClick={handlePickCustomName}
                className="mt-t2 flex w-full items-center justify-center gap-t1 rounded-xl bg-ink-primary px-3 py-2.5 text-[13px] font-bold text-white transition hover:bg-ink-secondary"
              >
                <UserPlus className="h-4 w-4 shrink-0" />
                <span>"{search.trim()}" 직접 배정</span>
              </button>
            )}
          </div>

          {/* 접힘 세부 설정 (시기 표기 · 날짜 · 메모 · 전달 목자) */}
          <div className="border-t border-surface-canvas pt-t2">
            <button
              type="button"
              onClick={() => setDetailsOpen((v) => !v)}
              className="flex w-full items-center justify-between py-1 text-[12.5px] font-bold text-ink-muted hover:text-ink-primary"
            >
              <span>날짜 · 메모 · 전달 목자</span>
              {detailsOpen ? (
                <ChevronUp className="h-4 w-4 shrink-0" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0" />
              )}
            </button>
            {detailsOpen && (
              <div className="mt-t2 space-y-t3 rounded-2xl bg-surface-subtle p-t3">
                <div className="grid grid-cols-1 gap-t2 sm:grid-cols-2">
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    placeholder="시기 표기"
                    aria-label="시기 표기"
                    className="rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold text-ink-primary outline-none"
                  />
                  <input
                    type="date"
                    disabled={!canEdit}
                    value={draftDateIso}
                    onChange={(e) => setDraftDateIso(e.target.value)}
                    aria-label="기준 날짜"
                    className="rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold tabular-nums text-ink-primary outline-none"
                  />
                </div>
                {resolvedCurrent?.isExternalMember && (
                  <select
                    disabled={!canEdit}
                    value={draftNotifyLeaderId}
                    onChange={(e) => setDraftNotifyLeaderId(e.target.value)}
                    aria-label="전달 목자"
                    className="w-full rounded-xl border border-[#F59E0B]/50 bg-white px-3 py-2 text-[13px] font-bold text-ink-primary outline-none"
                  >
                    <option value="">전달 목자 미지정</option>
                    {sortedMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} 목자
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  disabled={!canEdit}
                  value={draftNote}
                  onChange={(e) => setDraftNote(e.target.value)}
                  placeholder="메모 (선택)"
                  aria-label="메모"
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] text-ink-primary outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </TdsModal>
  );
};
