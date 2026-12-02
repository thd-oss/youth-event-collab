import React, { useMemo } from 'react';
import {
  ArrowRight,
  CalendarRange,
  ChevronRight,
  Crown,
  FileText,
  Inbox,
  Sparkles,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
} from '../types/domain';
import { getMemberEffectiveCapabilities } from '../utils/permissions';
import { getEventModeColorToken } from '../utils/planTagEngine';
import {
  getEventProgress,
  getMemberTermTfEvents,
} from '../utils/scheduleEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { HomeMokjangBudgetCard } from './HomeMokjangBudgetCard';
import { EmptyStateCard, RolePill } from './UiPrimitives';

interface SimpleHomeViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSelectEvent: (eventId: string) => void;
  onOpenTimeline: () => void;
  onOpenMeetings: () => void;
  onOpenTfRoster: () => void;
  onOpenBudgetStatusTab: () => void;
  onOpenFinanceMode?: () => void;
  onSwitchToAdvanced: () => void;
}

export const SimpleHomeView: React.FC<SimpleHomeViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSelectEvent,
  onOpenTimeline,
  onOpenMeetings,
  onOpenTfRoster,
  onOpenBudgetStatusTab,
  onOpenFinanceMode,
  onSwitchToAdvanced,
}) => {
  const today = todayPlainDateIso();

  const capabilities = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const upcomingEvent = useMemo(
    () => termEvents.find((e) => compareIsoDates(e.endDate, today) >= 0) || termEvents[0],
    [termEvents, today]
  );

  const myTfEvents = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const myTfEventIds = useMemo(
    () => new Set(myTfEvents.map((x) => x.event.id)),
    [myTfEvents]
  );

  const monthlyNotes = useMemo(
    () =>
      (snapshot.meetingNotes || [])
        .filter((n) => n.termId === activeTerm.id && n.scope === 'MONTHLY')
        .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate)),
    [snapshot.meetingNotes, activeTerm.id]
  );

  const myTfNotes = useMemo(
    () =>
      (snapshot.meetingNotes || [])
        .filter(
          (n) =>
            n.termId === activeTerm.id &&
            n.scope === 'EVENT_TF' &&
            Boolean(n.eventId && myTfEventIds.has(n.eventId))
        )
        .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate)),
    [snapshot.meetingNotes, activeTerm.id, myTfEventIds]
  );

  const latestNote = useMemo(
    () =>
      [...monthlyNotes, ...myTfNotes].sort((a, b) =>
        compareIsoDates(b.meetingDate, a.meetingDate)
      )[0],
    [monthlyNotes, myTfNotes]
  );

  // 회장·임원 대기 요청이 있을 경우 간편 모드에서도 놓치지 않도록 1줄 안내 배지 표시
  const pendingHandoffCount = useMemo(() => {
    if (!capabilities.canReceiveHandoff || capabilities.standingRoles.length === 0) {
      return 0;
    }
    const eventIds = new Set(termEvents.map((e) => e.id));
    const myRoleIds = new Set(capabilities.standingRoles.map((r) => r.id));
    return snapshot.tasks.filter((t) => {
      if (
        !eventIds.has(t.eventId) ||
        t.ownerKind !== 'STANDING_ROLE' ||
        t.status === 'DONE' ||
        t.handoffStatus === 'COMPLETED'
      ) {
        return false;
      }
      const isActionable =
        t.handoffStatus === 'REQUESTED' || t.handoffStatus === 'REVISION_NEEDED';
      if (!isActionable) return false;
      if (capabilities.isPrimaryTfContact) return Boolean(t.requiresHandoff);
      return Boolean(t.delegatedStandingRoleId && myRoleIds.has(t.delegatedStandingRoleId));
    }).length;
  }, [snapshot.tasks, termEvents, capabilities]);

  return (
    <div className="space-y-3 md:space-y-5">
      {/* 1. 간결 환영 헤더 + 고도화 모드 전환 */}
      <section className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:px-6 md:py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF5FF] px-2.5 py-0.5 text-[11px] font-bold text-[#1B64DA]">
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>간편 모드</span>
              </span>
              {capabilities.standingRoles.length > 0 ? (
                capabilities.standingRoles.map((r) => (
                  <RolePill
                    key={r.id}
                    label={r.name}
                    colorToken={r.colorToken}
                    size="xs"
                    prefixDot
                  />
                ))
              ) : (
                <RolePill label="청년부 리더" colorToken="slate" size="xs" />
              )}
            </div>
            <h2 className="text-ko-wrap text-[19px] font-extrabold tracking-tight text-[#191F28] md:text-[21px]">
              {currentMember.name}님, 안녕하세요
            </h2>
            <p className="text-[12.5px] text-[#6B7684]">
              내 목장 사역비와 참여 중인 TF, 연간 공정표·회의록을 한눈에 확인하세요.
            </p>
          </div>

          <button
            type="button"
            onClick={onSwitchToAdvanced}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-3.5 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>고도화 모드 켜기</span>
          </button>
        </div>

        {/* 임원·회장 대기 요청 알림 1줄 힌트 */}
        {pendingHandoffCount > 0 && (
          <button
            type="button"
            onClick={onSwitchToAdvanced}
            className="mt-3 flex w-full items-center justify-between gap-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] px-3.5 py-2.5 text-left transition hover:bg-[#EAF3FF]"
          >
            <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-bold text-[#1B64DA]">
              <Inbox className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {capabilities.isPrimaryTfContact
                  ? `회장 대표 접수함에 TF 지원 요청 ${pendingHandoffCount}건이 도착했습니다.`
                  : `회장이 배분한 지원 요청 ${pendingHandoffCount}건이 대기 중입니다.`}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[12px] font-bold text-[#1B64DA]">
              <span>확인하기</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </span>
          </button>
        )}
      </section>

      {/* 2. 내 목장 사역비 요약 카드 (기존 SSOT 컴포넌트 재사용) */}
      <HomeMokjangBudgetCard
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        onOpenBudgetStatusTab={onOpenBudgetStatusTab}
        onOpenFinanceMode={onOpenFinanceMode}
      />

      {/* 3. 내가 지원한 TF */}
      <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[16px] font-extrabold tracking-tight text-[#191F28]">
              내가 지원한 TF
            </h3>
            <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
              {myTfEvents.length}개
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenTfRoster}
            className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12.5px] font-bold text-[#3182F6] hover:underline"
          >
            <span>TF 자원·수정</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>

        {myTfEvents.length === 0 ? (
          <EmptyStateCard
            compact
            icon={<Users className="h-5 w-5 text-[#3182F6]" />}
            title="아직 지원한 행사 TF가 없어요"
            description="함께 준비하고 싶은 행사를 선택해 원하는 역할로 자유롭게 지원해 보세요."
            action={
              <button
                type="button"
                onClick={onOpenTfRoster}
                className="whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                TF 지원하러 가기
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {myTfEvents.map(({ event, roleLabel, isTfLead }) => {
              const prog = getEventProgress(snapshot, event.id);
              const palette =
                COLOR_PALETTE[getEventModeColorToken(event)] || COLOR_PALETTE.blue;
              const nextTask = snapshot.tasks
                .filter((t) => t.eventId === event.id && t.status !== 'DONE')
                .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate))[0];

              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => onSelectEvent(event.id)}
                  className="group flex flex-col justify-between gap-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4 text-left transition hover:border-[#3182F6] hover:bg-white"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex min-w-0 items-start gap-2">
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: palette.dot }}
                        />
                        <span className="text-ko-wrap line-clamp-2 text-[15px] font-extrabold text-[#191F28] group-hover:text-[#1B64DA]">
                          {event.title}
                        </span>
                      </span>
                      <span
                        className="shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={{
                          backgroundColor: palette.softBg,
                          color: palette.text,
                        }}
                      >
                        {formatDDayLabel(event.startDate, today)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#6B7684]">
                      <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-bold text-[#1B64DA] ring-1 ring-[#DCEBFF]">
                        {isTfLead && (
                          <Crown className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>{roleLabel}</span>
                      </span>
                      <span className="tabular-nums">
                        {formatKoreanShortDate(event.startDate).replace(/\s*\(.+\)/, '')}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11.5px] text-[#6B7684] tabular-nums">
                      <span className="min-w-0 truncate">
                        {nextTask ? `다음 할 일: ${nextTask.title}` : '진행 중인 업무 확인'}
                      </span>
                      <span className="shrink-0 font-bold text-[#191F28]">
                        {prog.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E8EB]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${prog.percent}%`,
                          backgroundColor: palette.dot,
                        }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. 핵심 2대 바로가기 (연간 공정표 + 월례회 회의록) */}
      <section className="grid grid-cols-1 gap-2.5 px-4 sm:grid-cols-2 md:px-0">
        <button
          type="button"
          onClick={onOpenTimeline}
          className="group flex items-center justify-between gap-3 rounded-3xl border border-[#E5E8EB] bg-white p-5 text-left transition hover:border-[#3182F6] hover:bg-[#FAFBFD]"
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EEF5FF] text-[#1B64DA]">
              <CalendarRange className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-[16px] font-extrabold text-[#191F28] group-hover:text-[#1B64DA]">
                  연간 공정표
                </p>
                <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
                  {termEvents.length}건
                </span>
              </div>
              <p className="mt-0.5 truncate text-[12.5px] text-[#6B7684]">
                {upcomingEvent
                  ? `다음 행사 · ${upcomingEvent.title} (${formatDDayLabel(
                      upcomingEvent.startDate,
                      today
                    )})`
                  : `${activeTerm.name} 전체 일정 한눈에 보기`}
              </p>
            </div>
          </div>
          <ChevronRight
            className="h-5 w-5 shrink-0 text-[#B0B8C1] transition group-hover:translate-x-0.5 group-hover:text-[#3182F6]"
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          onClick={onOpenMeetings}
          className="group flex items-center justify-between gap-3 rounded-3xl border border-[#E5E8EB] bg-white p-5 text-left transition hover:border-[#3182F6] hover:bg-[#FAFBFD]"
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F3E8FF] text-[#6D28D9]">
              <FileText className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-[16px] font-extrabold text-[#191F28] group-hover:text-[#1B64DA]">
                  회의록
                </p>
                <span className="rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
                  월례회 {monthlyNotes.length} · 내 TF {myTfNotes.length}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[12.5px] text-[#6B7684]">
                {latestNote
                  ? `최근 · ${latestNote.title} (${latestNote.meetingDate})`
                  : '월례회 · TF 회의록 열람 및 문서 생성'}
              </p>
            </div>
          </div>
          <ChevronRight
            className="h-5 w-5 shrink-0 text-[#B0B8C1] transition group-hover:translate-x-0.5 group-hover:text-[#3182F6]"
            aria-hidden="true"
          />
        </button>
      </section>
    </div>
  );
};
