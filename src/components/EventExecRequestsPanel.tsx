import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Calendar, Plus, Send, Trash2, X } from 'lucide-react';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  HandoffStatus,
  Member,
  TaskItem,
} from '../types/domain';
import {
  canActOnTaskHandoff,
  getMemberEffectiveCapabilities,
  getPrimaryTfContactStandingRole,
} from '../utils/permissions';
import {
  addDaysIso,
  compareIsoDates,
  diffCalendarDays,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  ContentZone,
  EmptyStateCard,
  HandoffStatusBadge,
  SectionHeader,
} from './UiPrimitives';

export interface CreateExecRequestParams {
  eventId: string;
  title: string;
  dueDate: string;
  description: string;
}

interface EventExecRequestsPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  requests: TaskItem[];
  canCreate: boolean;
  onCreateRequest: (params: CreateExecRequestParams) => Promise<void> | void;
  onHandoffTransition: (task: TaskItem, nextStatus: HandoffStatus) => void;
  onDelegateHandoff?: (task: TaskItem, delegatedStandingRoleId?: string) => void;
  onDeleteRequest?: (taskId: string) => void;
}

const STATUS_SORT_WEIGHT: Record<HandoffStatus, number> = {
  REVISION_NEEDED: 0,
  REQUESTED: 1,
  DRAFT: 2,
  NONE: 3,
  COMPLETED: 4,
};

/**
 * 개별 행사 작업실의 단독 [임원 요청] 패널.
 * - 업무 생성/단계와 완전히 분리되어, TF가 요청 제목·희망 기한·상세 내용만으로
 *   대표 창구(회장)에게 즉시 요청을 접수하고 처리/배분 현황을 추적한다.
 */
export const EventExecRequestsPanel: React.FC<EventExecRequestsPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  requests,
  canCreate,
  onCreateRequest,
  onHandoffTransition,
  onDelegateHandoff,
  onDeleteRequest,
}) => {
  const idPrefix = useId();
  const today = todayPlainDateIso();
  const defaultDueDate = useMemo(() => {
    const twoWeeksBefore = addDaysIso(event.startDate, -14);
    return compareIsoDates(twoWeeksBefore, today) >= 0 ? twoWeeksBefore : event.startDate;
  }, [event.startDate, today]);

  const [composeOpen, setComposeOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(defaultDueDate);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setComposeOpen(false);
    setTitle('');
    setDescription('');
    setDueDate(defaultDueDate);
  }, [event.id, defaultDueDate]);

  useEffect(() => {
    if (!composeOpen) return;
    const raf = window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [composeOpen]);

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const primaryContactRole = useMemo(
    () => getPrimaryTfContactStandingRole(snapshot, activeTerm.id),
    [snapshot, activeTerm.id]
  );

  const currentCaps = useMemo(
    () =>
      getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const canDelegate = Boolean(
    onDelegateHandoff &&
      (currentCaps.isPrimaryTfContact || currentCaps.canManageAllEvents)
  );

  const getRoleHoldersText = (roleId: string) =>
    snapshot.memberStandingRoles
      .filter(
        (msr) => msr.termId === activeTerm.id && msr.standingRoleId === roleId
      )
      .map((msr) => snapshot.members.find((m) => m.id === msr.memberId)?.name)
      .filter(Boolean)
      .join('·');

  const sortedRequests = useMemo(() => {
    return [...requests].sort((a, b) => {
      const aDone = a.status === 'DONE' || a.handoffStatus === 'COMPLETED' ? 1 : 0;
      const bDone = b.status === 'DONE' || b.handoffStatus === 'COMPLETED' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const wDiff =
        (STATUS_SORT_WEIGHT[a.handoffStatus] ?? 3) -
        (STATUS_SORT_WEIGHT[b.handoffStatus] ?? 3);
      if (wDiff !== 0) return wDiff;
      return compareIsoDates(a.dueDate, b.dueDate);
    });
  }, [requests]);

  const openCount = useMemo(
    () =>
      requests.filter(
        (r) => r.status !== 'DONE' && r.handoffStatus !== 'COMPLETED'
      ).length,
    [requests]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreateRequest({
        eventId: event.id,
        title: trimmed,
        dueDate: dueDate || event.startDate,
        description: description.trim(),
      });
      setTitle('');
      setDescription('');
      setDueDate(defaultDueDate);
      setComposeOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const primaryRoleName = primaryContactRole?.name || '회장';
  const showHeaderCta = canCreate && (sortedRequests.length > 0 || composeOpen);

  return (
    <ContentZone variant="action" className="space-y-4">
      <SectionHeader
        title="임원 요청"
        badge={
          <span className="rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
            {openCount > 0 ? `진행 ${openCount}건` : `${sortedRequests.length}건`}
          </span>
        }
        action={
          showHeaderCta ? (
            <button
              type="button"
              onClick={() => setComposeOpen((v) => !v)}
              className={`inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12px] font-bold touch-manipulation transition active:scale-[0.97] ${
                composeOpen
                  ? 'border border-[#E5E8EB] bg-white text-[#4E5968] hover:bg-[#F7F8FA]'
                  : 'bg-[#3182F6] text-white shadow-2xs hover:bg-[#1B64DA]'
              }`}
            >
              {composeOpen ? (
                <>
                  <X className="h-3.5 w-3.5 shrink-0" />
                  <span>닫기</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>요청 보내기</span>
                </>
              )}
            </button>
          ) : undefined
        }
      />

      {/* 단독 임원 요청 작성 폼 (업무 단계·직책 선택 없이 즉시 회장 창구로 전송) */}
      {composeOpen && canCreate && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3 rounded-2xl bg-[#F5F9FF]/80 p-3.5 ring-1 ring-[#D8E7FF] sm:p-4"
        >
          <div className="space-y-1">
            <label
              htmlFor={`${idPrefix}-req-title`}
              className="block text-[12px] font-semibold text-[#4E5968]"
            >
              요청 내용
            </label>
            <input
              ref={titleInputRef}
              id={`${idPrefix}-req-title`}
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 본당 공간 대관 및 다과 지원 요청"
              className="w-full min-w-0 rounded-xl border border-[#CFE2FF] bg-white px-3.5 py-2.5 text-[16px] font-semibold text-[#191F28] placeholder:font-medium placeholder:text-[#8B95A1] outline-none transition focus:border-[#3182F6] focus:ring-2 focus:ring-[#3182F6]/15 sm:text-[13.5px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="space-y-1">
              <label
                htmlFor={`${idPrefix}-req-due`}
                className="block text-[12px] font-semibold text-[#4E5968]"
              >
                희망 기한
              </label>
              <input
                id={`${idPrefix}-req-due`}
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#CFE2FF] bg-white px-3 py-2 text-[14px] font-semibold tabular-nums text-[#191F28] outline-none focus:border-[#3182F6] sm:text-[13px]"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`${idPrefix}-req-desc`}
                className="block text-[12px] font-semibold text-[#4E5968]"
              >
                세부 메모 (선택)
              </label>
              <input
                id={`${idPrefix}-req-desc`}
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="필요 수량, 시간, 참고 사항"
                className="w-full min-w-0 rounded-xl border border-[#CFE2FF] bg-white px-3 py-2 text-[16px] text-[#191F28] placeholder:text-[#8B95A1] outline-none transition focus:border-[#3182F6] sm:text-[13px]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-[12px] font-semibold text-[#4E5968]">
              접수 창구:{' '}
              <strong className="font-bold text-[#1B64DA]">
                {primaryRoleName}
                {primaryContactRole && getRoleHoldersText(primaryContactRole.id)
                  ? ` (${getRoleHoldersText(primaryContactRole.id)})`
                  : ''}
              </strong>
            </span>
            <button
              type="submit"
              disabled={!title.trim() || submitting}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA] active:scale-[0.97] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>{primaryRoleName}에게 요청 보내기</span>
            </button>
          </div>
        </form>
      )}

      {/* 요청 목록 */}
      {sortedRequests.length === 0 ? (
        !composeOpen && (
          <EmptyStateCard
            compact
            icon={<Send className="h-5 w-5 text-[#3182F6]" />}
            title="보낸 임원 요청이 아직 없어요"
            action={
              canCreate ? (
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA] active:scale-[0.97]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>임원 요청 보내기</span>
                </button>
              ) : undefined
            }
          />
        )
      ) : (
        <div className="divide-y divide-[#F2F4F6]">
          {sortedRequests.map((req) => {
            const isCompleted =
              req.status === 'DONE' || req.handoffStatus === 'COMPLETED';
            const canAct = canActOnTaskHandoff(
              snapshot,
              activeTerm.id,
              req,
              currentMember.id
            );
            const delegatedRole = req.delegatedStandingRoleId
              ? standingRoles.find((r) => r.id === req.delegatedStandingRoleId)
              : undefined;
            const diff = diffCalendarDays(today, req.dueDate);
            const isOverdue = !isCompleted && diff < 0;
            const shortDate = formatKoreanShortDate(req.dueDate).replace(
              /\s*\(.+\)/,
              ''
            );
            const dDay = formatDDayLabel(req.dueDate, today);

            return (
              <article
                key={req.id}
                data-exec-request-id={req.id}
                className="space-y-2.5 py-3.5 first:pt-1 last:pb-1"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <HandoffStatusBadge status={req.handoffStatus} />
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-semibold tabular-nums ${
                          isOverdue
                            ? 'rounded-md bg-[#FFF0F1] px-1.5 py-0.5 font-bold text-[#D92D20]'
                            : 'text-[#6B7684]'
                        }`}
                      >
                        <Calendar className="h-3 w-3 shrink-0" />
                        <span>
                          {shortDate} · {dDay}
                        </span>
                      </span>
                    </div>

                    <h4
                      className={`text-ko-wrap text-[14.5px] font-bold leading-snug ${
                        isCompleted
                          ? 'text-[#8B95A1] line-through'
                          : 'text-[#191F28]'
                      }`}
                    >
                      {req.title}
                    </h4>

                    {req.description.trim() && (
                      <p className="text-ko-wrap whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#4E5968]">
                        {req.description.trim()}
                      </p>
                    )}

                    <p className="text-[11.5px] font-medium text-[#6B7684]">
                      {delegatedRole ? (
                        <>
                          담당 배분:{' '}
                          <strong className="font-bold text-[#1B64DA]">
                            {delegatedRole.name}
                            {getRoleHoldersText(delegatedRole.id)
                              ? ` (${getRoleHoldersText(delegatedRole.id)})`
                              : ''}
                          </strong>
                        </>
                      ) : (
                        <>
                          접수 창구:{' '}
                          <strong className="font-semibold text-[#333D4B]">
                            {primaryRoleName}
                            {primaryContactRole &&
                            getRoleHoldersText(primaryContactRole.id)
                              ? ` (${getRoleHoldersText(primaryContactRole.id)})`
                              : ''}
                          </strong>
                        </>
                      )}
                    </p>
                  </div>

                  {canCreate && onDeleteRequest && (
                    <button
                      type="button"
                      aria-label={`${req.title} 요청 삭제`}
                      title="요청 삭제"
                      onClick={() => {
                        if (window.confirm(`"${req.title}" 요청을 삭제할까요?`)) {
                          onDeleteRequest(req.id);
                        }
                      }}
                      className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#B0B8C1] touch-manipulation transition-colors duration-150 hover:bg-[#FFF0F1] hover:text-[#D92D20]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* 상태별 실행 액션 (TF 제출/재요청 · 임원 보완/완료 · 회장 내부 배분) */}
                {!isCompleted && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(req.handoffStatus === 'DRAFT' ||
                        req.handoffStatus === 'REVISION_NEEDED') &&
                        canCreate && (
                          <button
                            type="button"
                            onClick={() => onHandoffTransition(req, 'REQUESTED')}
                            className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>
                              {req.handoffStatus === 'REVISION_NEEDED'
                                ? '보완 후 재요청'
                                : `${primaryRoleName}에게 요청 제출`}
                            </span>
                          </button>
                        )}

                      {canAct && req.handoffStatus === 'REQUESTED' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onHandoffTransition(req, 'REVISION_NEEDED')
                            }
                            className="min-h-[34px] whitespace-nowrap rounded-xl border border-[#FECDD3] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#C81E2B] transition hover:bg-[#FFF0F1]"
                          >
                            보완 요청
                          </button>
                          <button
                            type="button"
                            onClick={() => onHandoffTransition(req, 'COMPLETED')}
                            className="min-h-[34px] whitespace-nowrap rounded-xl bg-[#00A870] px-3.5 py-1.5 text-[12px] font-bold text-white transition hover:bg-[#008F5F]"
                          >
                            지원 완료
                          </button>
                        </>
                      )}
                    </div>

                    {canDelegate && standingRoles.length > 1 && (
                      <select
                        aria-label={`${req.title} 내부 실무 임원 배분`}
                        value={req.delegatedStandingRoleId || ''}
                        onChange={(e) =>
                          onDelegateHandoff?.(req, e.target.value || undefined)
                        }
                        className="min-h-[34px] rounded-xl border border-[#DCE6F5] bg-[#F7FAFF] px-2.5 py-1 text-[12px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
                      >
                        <option value="">직접 처리 ({primaryRoleName})</option>
                        {standingRoles
                          .filter((r) => r.id !== primaryContactRole?.id)
                          .map((r) => {
                            const holders = getRoleHoldersText(r.id);
                            return (
                              <option key={r.id} value={r.id}>
                                {r.name}
                                {holders ? ` (${holders})` : ''}에게 배분
                              </option>
                            );
                          })}
                      </select>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </ContentZone>
  );
};
