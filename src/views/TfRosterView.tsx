import React, { useId, useMemo, useState } from 'react';
import {
  Check,
  Crown,
  Grid3X3,
  HandHeart,
  Plus,
  UserMinus,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  Member,
  TfAssignmentMode,
} from '../types/domain';
import {
  getMemberEffectiveCapabilities,
  getMemberStandingRoles,
} from '../utils/permissions';
import { getMemberTermTfEvents } from '../utils/scheduleEngine';
import {
  generateEventTags,
  getEventModeColorToken,
  getEventOperationMode,
} from '../utils/planTagEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { TdsModal } from '../components/TdsModal';
import {
  KpiTile,
  MemberAvatar,
  RolePill,
} from '../components/UiPrimitives';

interface TfRosterViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onAssignTf: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf: (eventId: string, memberId: string) => void;
}

export const TfRosterView: React.FC<TfRosterViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onAssignTf,
  onRemoveTf,
}) => {
  const today = todayPlainDateIso();
  const tableCaptionId = useId();
  const [viewMode, setViewMode] = useState<'volunteer' | 'matrix'>('volunteer');
  const [memberFilter, setMemberFilter] = useState<'all' | 'zero' | 'met'>('all');
  const [draftRoleByEvent, setDraftRoleByEvent] = useState<Record<string, string>>({});

  const [editCell, setEditCell] = useState<{
    eventId: string;
    memberId: string;
  } | null>(null);
  const [cellRoleId, setCellRoleId] = useState<string>('');

  const caps = useMemo(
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

  const tfLedEvents = useMemo(
    () => termEvents.filter((e) => getEventOperationMode(e) === 'TF_LED'),
    [termEvents]
  );

  const execOnlyEvents = useMemo(
    () => termEvents.filter((e) => getEventOperationMode(e) === 'EXEC_ONLY'),
    [termEvents]
  );

  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  const leadRoleIds = useMemo(
    () =>
      new Set(
        tfRoles.filter((r) => r.capabilities.canManageEventTasks).map((r) => r.id)
      ),
    [tfRoles]
  );

  const myTfEvents = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
  const myEventIdSet = useMemo(
    () => new Set(myTfEvents.map((x) => x.event.id)),
    [myTfEvents]
  );

  // 교역자·부장집사 계정은 TF 배정 권장 대상(미배정 경고)에서 제외
  const nonTfLeaderIds = useMemo(() => {
    const ids = new Set<string>();
    if (snapshot.orgChart?.pastor.memberId) {
      ids.add(snapshot.orgChart.pastor.memberId);
    }
    if (snapshot.orgChart?.directorDeacon.memberId) {
      ids.add(snapshot.orgChart.directorDeacon.memberId);
    }
    return ids;
  }, [snapshot.orgChart]);

  const tfEligibleMembers = useMemo(
    () => snapshot.members.filter((m) => !nonTfLeaderIds.has(m.id)),
    [snapshot.members, nonTfLeaderIds]
  );

  // 충원 KPI 집계
  const rosterStats = useMemo(() => {
    let zeroCount = 0;
    let metCount = 0;
    tfEligibleMembers.forEach((m) => {
      const cnt = getMemberTermTfEvents(snapshot, activeTerm.id, m.id).length;
      if (cnt === 0) zeroCount += 1;
      if (cnt >= activeTerm.advisoryTfCount) metCount += 1;
    });
    const missingLeadEvents = tfLedEvents.filter(
      (evt) =>
        !snapshot.tfAssignments.some(
          (a) => a.eventId === evt.id && leadRoleIds.has(a.tfRoleId)
        )
    ).length;

    return {
      totalMembers: tfEligibleMembers.length,
      zeroCount,
      metCount,
      missingLeadEvents,
    };
  }, [
    snapshot,
    tfEligibleMembers,
    activeTerm.id,
    activeTerm.advisoryTfCount,
    tfLedEvents,
    leadRoleIds,
  ]);

  const filteredMembers = useMemo(() => {
    return tfEligibleMembers.filter((m) => {
      const cnt = getMemberTermTfEvents(snapshot, activeTerm.id, m.id).length;
      if (memberFilter === 'zero') return cnt === 0;
      if (memberFilter === 'met') return cnt >= activeTerm.advisoryTfCount;
      return true;
    });
  }, [
    snapshot,
    tfEligibleMembers,
    activeTerm.id,
    activeTerm.advisoryTfCount,
    memberFilter,
  ]);

  const defaultTfRoleId = tfRoles[tfRoles.length - 1]?.id || tfRoles[0]?.id || '';

  const openMatrixCellEditor = (eventId: string, memberId: string) => {
    const existing = snapshot.tfAssignments.find(
      (a) => a.eventId === eventId && a.memberId === memberId
    );
    setCellRoleId(existing?.tfRoleId || defaultTfRoleId);
    setEditCell({ eventId, memberId });
  };

  return (
    <div className="space-y-2 md:space-y-5">
      {/* 모바일: 밑줄 2탭 + 1행 요약 스트립 */}
      <section className="bg-white md:hidden">
        <div
          role="tablist"
          aria-label="TF 자원 및 매칭 보기"
          className="grid grid-cols-2 border-b border-[#E5E8EB]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'volunteer'}
            onClick={() => setViewMode('volunteer')}
            className={`flex min-h-[44px] items-center justify-center border-b-2 px-3 text-[14px] transition ${
              viewMode === 'volunteer'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            직접 자원
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'matrix'}
            onClick={() => setViewMode('matrix')}
            className={`flex min-h-[44px] items-center justify-center border-b-2 px-3 text-[14px] transition ${
              viewMode === 'matrix'
                ? 'border-[#191F28] font-bold text-[#191F28]'
                : 'border-transparent font-medium text-[#8B95A1]'
            }`}
          >
            전체 매칭표
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-4 py-2.5 text-[12px] text-[#6B7684] tabular-nums">
          <span>
            내 참여{' '}
            <strong className="font-bold text-[#191F28]">
              {myTfEvents.length}/{activeTerm.advisoryTfCount}
            </strong>
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setViewMode('matrix');
                setMemberFilter((prev) => (prev === 'zero' ? 'all' : 'zero'));
              }}
              className="font-semibold text-[#B45309]"
            >
              미참여 {rosterStats.zeroCount}명
            </button>
            {rosterStats.missingLeadEvents > 0 && (
              <span className="font-semibold text-[#C81E2B]">
                TF장 미정 {rosterStats.missingLeadEvents}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* 데스크톱: 헤더 & 관점 전환 + 4칸 KPI 스트립 */}
      <section className="hidden space-y-3.5 md:block">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-keep text-[20px] font-extrabold tracking-tight text-[#191F28]">
              리더십 TF 자원 · 매칭 보드
            </h2>
            <p className="mt-1 break-keep text-[13px] leading-relaxed text-[#6B7684]">
              연간 행사 시기를 확인하며 자유롭게 자원하고, 전체 매칭표에서 회기 충원 균형을 조율합니다.
            </p>
          </div>

          <div className="inline-flex rounded-2xl border border-[#E5E8EB] bg-white p-1">
            <button
              type="button"
              onClick={() => setViewMode('volunteer')}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-[12.5px] font-bold transition ${
                viewMode === 'volunteer'
                  ? 'bg-[#191F28] text-white'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <HandHeart className="h-4 w-4 shrink-0" />
              <span>직접 자원하기</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-[12.5px] font-bold transition ${
                viewMode === 'matrix'
                  ? 'bg-[#191F28] text-white'
                  : 'text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <Grid3X3 className="h-4 w-4 shrink-0" />
              <span>전체 매칭표</span>
            </button>
          </div>
        </div>

        {/* 충원 현황 4칸 KPI 스트립 */}
        <div className="grid grid-cols-4 gap-2.5">
          <KpiTile
            label="내 참여 TF"
            value={`${myTfEvents.length}개`}
            sublabel={`권장 ${activeTerm.advisoryTfCount}개`}
            tone={myTfEvents.length >= activeTerm.advisoryTfCount ? 'emerald' : 'blue'}
            onClick={() => setViewMode('volunteer')}
          />
          <KpiTile
            label="미참여 리더"
            value={`${rosterStats.zeroCount}명`}
            sublabel={`전체 ${rosterStats.totalMembers}명`}
            tone={rosterStats.zeroCount > 0 ? 'amber' : 'emerald'}
            active={viewMode === 'matrix' && memberFilter === 'zero'}
            onClick={() => {
              setViewMode('matrix');
              setMemberFilter((prev) => (prev === 'zero' ? 'all' : 'zero'));
            }}
          />
          <KpiTile
            label={`권장 ${activeTerm.advisoryTfCount}개+`}
            value={`${rosterStats.metCount}명`}
            sublabel="충족 리더"
            tone="emerald"
            active={viewMode === 'matrix' && memberFilter === 'met'}
            onClick={() => {
              setViewMode('matrix');
              setMemberFilter((prev) => (prev === 'met' ? 'all' : 'met'));
            }}
          />
          <KpiTile
            label="TF장 미정"
            value={`${rosterStats.missingLeadEvents}개`}
            sublabel={`TF 행사 ${tfLedEvents.length}개`}
            tone={rosterStats.missingLeadEvents > 0 ? 'rose' : 'default'}
            onClick={() => setViewMode('matrix')}
          />
        </div>
      </section>

      {viewMode === 'volunteer' ? (
        <div className="space-y-2 md:space-y-4">
          {/* 모바일: 풀블리드 ListRow 자원 목록 (TF 운영 행사만 자원 대상) */}
          <section className="divide-y divide-[#F2F4F6] bg-white md:hidden">
            {tfLedEvents.map((evt) => {
              const eventMembers = snapshot.tfAssignments.filter(
                (a) => a.eventId === evt.id
              );
              const myAssignment = eventMembers.find(
                (a) => a.memberId === currentMember.id
              );
              const myRole = myAssignment
                ? tfRoles.find((r) => r.id === myAssignment.tfRoleId)
                : undefined;
              const hasLead = eventMembers.some((a) => leadRoleIds.has(a.tfRoleId));
              const pal =
                COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
              const memberSummary = eventMembers
                .map((a) => {
                  const m = snapshot.members.find((x) => x.id === a.memberId);
                  return m?.name;
                })
                .filter((n): n is string => Boolean(n));

              return (
                <div
                  key={evt.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                      />
                      <h3 className="truncate text-[15px] font-bold text-[#191F28]">
                        {evt.title}
                      </h3>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[#6B7684] tabular-nums">
                      <span className="shrink-0">
                        {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}
                      </span>
                      <span className="text-[#D1D6DB]">·</span>
                      <span className="shrink-0 font-semibold text-[#4E5968]">
                        {formatDDayLabel(evt.startDate, today)}
                      </span>
                      <span className="text-[#D1D6DB]">·</span>
                      <span className="shrink-0">
                        {eventMembers.length}명
                        {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                      </span>
                      {!hasLead && (
                        <>
                          <span className="text-[#D1D6DB]">·</span>
                          <span className="shrink-0 font-semibold text-[#C81E2B]">
                            TF장 필요
                          </span>
                        </>
                      )}
                    </div>
                    {memberSummary.length > 0 && (
                      <p className="mt-1 truncate text-[11.5px] text-[#8B95A1]">
                        {memberSummary.join(', ')}
                      </p>
                    )}
                  </div>

                  {myAssignment ? (
                    <button
                      type="button"
                      onClick={() => openMatrixCellEditor(evt.id, currentMember.id)}
                      className="shrink-0 whitespace-nowrap rounded-xl bg-[#EAF8F2] px-3 py-2 text-[12.5px] font-bold text-[#007A52] transition active:bg-[#D5F2E6]"
                    >
                      {myRole ? myRole.name : '참여 중'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!evt.isRecruitingTf && !caps.canManageAllEvents}
                      onClick={() => openMatrixCellEditor(evt.id, currentMember.id)}
                      className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition active:bg-[#1B64DA] disabled:bg-[#F2F4F6] disabled:text-[#8B95A1]"
                    >
                      {evt.isRecruitingTf ? '자원하기' : '마감'}
                    </button>
                  )}
                </div>
              );
            })}
          </section>

          {/* 데스크톱: 내 연간 TF 시기 분포 (TF 운영 행사 기준) */}
          {tfLedEvents.length > 0 && (
            <section className="hidden rounded-3xl border border-[#E5E8EB] bg-white p-5 md:block">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="break-keep text-[13.5px] font-bold text-[#191F28]">
                  {currentMember.name}님의 연간 TF 일정 분포
                </h3>
                <div className="flex items-center gap-3 text-[11.5px] font-medium text-[#6B7684]">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2 w-2 rounded-full bg-[#3182F6]" />
                    참여 중
                  </span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2 w-2 rounded-full border border-dashed border-[#8B95A1] bg-[#F2F4F6]" />
                    미참여
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {tfLedEvents.map((evt) => {
                  const joined = myEventIdSet.has(evt.id);
                  const pal =
                    COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                  return (
                    <div
                      key={evt.id}
                      className={`flex flex-col items-stretch gap-1.5 rounded-2xl border px-3 py-2.5 transition ${
                        joined
                          ? 'text-[#191F28]'
                          : 'border-dashed border-[#D1D6DB] bg-[#F9FAFB] text-[#6B7684]'
                      }`}
                      style={
                        joined
                          ? {
                              backgroundColor: pal.softBg,
                              borderColor: pal.border,
                            }
                          : undefined
                      }
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: joined ? pal.dot : '#C5CCD4',
                            }}
                          />
                          <span className="truncate text-[12.5px] font-bold">
                            {evt.title}
                          </span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-bold tabular-nums text-[#6B7684]">
                          {formatDDayLabel(evt.startDate, today)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="whitespace-nowrap text-[#6B7684]">
                          {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}
                        </span>
                        <span
                          className="whitespace-nowrap font-bold"
                          style={joined ? { color: pal.text } : undefined}
                        >
                          {joined ? '참여 중' : '미참여'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 데스크톱: 리더십 직접 자원 카드 뷰 */}
          <div className="hidden gap-3.5 md:grid md:grid-cols-2">
            {tfLedEvents.map((evt) => {
              const eventMembers = snapshot.tfAssignments.filter(
                (a) => a.eventId === evt.id
              );
              const myAssignment = eventMembers.find(
                (a) => a.memberId === currentMember.id
              );
              const hasLead = eventMembers.some((a) => leadRoleIds.has(a.tfRoleId));
              const selectedRoleId =
                draftRoleByEvent[evt.id] || myAssignment?.tfRoleId || defaultTfRoleId;

              return (
                <article
                  key={evt.id}
                  className="flex min-w-0 flex-col justify-between rounded-3xl border border-[#E5E8EB] bg-white p-4 transition hover:border-[#D1D6DB] sm:p-5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <RolePill
                        label={`${formatKoreanShortDate(evt.startDate)} · ${formatDDayLabel(
                          evt.startDate,
                          today
                        )}`}
                        colorToken={getEventModeColorToken(evt)}
                        prefixDot
                      />
                      <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11.5px] font-bold tabular-nums">
                        {myAssignment && (
                          <span className="rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                            참여 중
                          </span>
                        )}
                        {!hasLead && (
                          <span className="rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10.5px] font-bold text-[#C81E2B]">
                            TF장 필요
                          </span>
                        )}
                        <span className="text-[#6B7684]">
                          {eventMembers.length}명
                          {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                        </span>
                      </div>
                    </div>

                    <h3 className="mt-3 break-keep text-[17px] font-extrabold tracking-tight text-[#191F28]">
                      {evt.title}
                    </h3>
                    {evt.description && (
                      <p className="mt-1 break-keep text-[13px] leading-relaxed text-[#6B7684]">
                        {evt.description}
                      </p>
                    )}

                    <div className="mt-3.5 flex flex-wrap gap-1.5">
                      {eventMembers.map((a) => {
                        const m = snapshot.members.find((x) => x.id === a.memberId);
                        const role = tfRoles.find((r) => r.id === a.tfRoleId);
                        if (!m) return null;
                        const isMe = m.id === currentMember.id;
                        return (
                          <span
                            key={a.id}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                              isMe
                                ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                : 'bg-[#F2F4F6] text-[#333D4B]'
                            }`}
                          >
                            <span>{m.name}</span>
                            {role && (
                              <span className={isMe ? 'text-[#3182F6]' : 'text-[#8B95A1]'}>
                                {role.name}
                              </span>
                            )}
                          </span>
                        );
                      })}
                      {eventMembers.length === 0 && (
                        <span className="text-[12px] text-[#8B95A1]">
                          아직 배정된 TF 인원이 없습니다.
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-[#F2F4F6] pt-3.5">
                    <select
                      aria-label={`${evt.title} 희망 TF 역할`}
                      value={selectedRoleId}
                      onChange={(e) => {
                        const nextRole = e.target.value;
                        setDraftRoleByEvent((prev) => ({
                          ...prev,
                          [evt.id]: nextRole,
                        }));
                        if (myAssignment) {
                          onAssignTf({
                            eventId: evt.id,
                            memberId: currentMember.id,
                            tfRoleId: nextRole,
                            mode: 'SELF_VOLUNTEER',
                          });
                        }
                      }}
                      className="min-h-[40px] w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                    >
                      {tfRoles.map((role) => (
                        <option key={role.id} value={role.id}>
                          역할 · {role.name}
                        </option>
                      ))}
                    </select>

                    {myAssignment ? (
                      <button
                        type="button"
                        onClick={() => onRemoveTf(evt.id, currentMember.id)}
                        className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3.5 py-2 text-[12.5px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
                      >
                        <UserMinus className="h-4 w-4 shrink-0" />
                        <span>참여 취소</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!evt.isRecruitingTf && !caps.canManageAllEvents}
                        onClick={() =>
                          onAssignTf({
                            eventId: evt.id,
                            memberId: currentMember.id,
                            tfRoleId: selectedRoleId,
                            mode: 'SELF_VOLUNTEER',
                          })
                        }
                        className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                      >
                        <Check className="h-4 w-4 shrink-0" />
                        <span>
                          {evt.isRecruitingTf ? 'TF 자원하기' : '모집 마감'}
                        </span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {/* 임원단 직접 주관 행사 안내 (별도 TF 모집 대상 아님) */}
          {execOnlyEvents.length > 0 && (
            <section className="space-y-2.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13.5px] font-bold text-[#191F28]">
                  임원단 직접 주관 행사 ({execOnlyEvents.length}건)
                </h3>
                <span className="text-[12px] font-medium text-[#6B7684]">
                  별도 TF 모집 없이 임원단이 직접 준비합니다
                </span>
              </div>
              <div className="divide-y divide-[#F2F4F6]">
                {execOnlyEvents.map((evt) => {
                  const tags = generateEventTags(snapshot, activeTerm.id, evt);
                  const pal =
                    COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.violet;
                  return (
                    <div
                      key={evt.id}
                      className="flex flex-col gap-1.5 py-2.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: pal.dot }}
                        />
                        <span className="truncate text-[14px] font-bold text-[#191F28]">
                          {evt.title}
                        </span>
                        <span className="shrink-0 text-[12px] text-[#6B7684] tabular-nums">
                          {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {tags.map((tag) => {
                          const tPal =
                            COLOR_PALETTE[tag.colorToken] || COLOR_PALETTE.slate;
                          return (
                            <span
                              key={tag.id}
                              className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: tPal.softBg,
                                color: tPal.text,
                              }}
                            >
                              {tag.label}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* 전체 매칭 매트릭스 테이블 */
        <section className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
          <div className="mb-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3
                id={tableCaptionId}
                className="break-keep text-[15px] font-extrabold text-[#191F28]"
              >
                리더십 × 연간 행사 TF 매칭표
              </h3>
              <p className="mt-0.5 break-keep text-[12px] text-[#6B7684]">
                {caps.canManageAllEvents
                  ? '셀을 눌러 리더 배정 및 역할을 바로 수정할 수 있습니다.'
                  : '본인 행의 셀을 눌러 참여 여부를 변경할 수 있습니다.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `전체 ${snapshot.members.length}`],
                  ['zero', `미참여 ${rosterStats.zeroCount}`],
                  ['met', `권장 충족 ${rosterStats.metCount}`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMemberFilter(k)}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[11.5px] font-bold transition ${
                    memberFilter === k
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="matrix-table-wrapper border border-[#E5E8EB]"
          >
            <table className="matrix-table text-left text-[13px]">
              <caption className="sr-only">
                청년부 리더십별 행사 TF 배정 및 참여 현황 매트릭스
              </caption>
              <thead>
                <tr className="bg-[#F9FAFB] text-[12px] font-bold text-[#4E5968]">
                  <th
                    scope="col"
                    className="w-[132px] min-w-[132px] max-w-[136px] whitespace-nowrap border-b border-r border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-2.5 sm:w-[184px] sm:min-w-[184px] sm:max-w-none sm:px-4 sm:py-3"
                  >
                    <span className="sm:hidden">리더 · 참여</span>
                    <span className="hidden sm:inline">리더십 · 참여 수</span>
                  </th>
                  {tfLedEvents.map((evt) => {
                    const evtAssigns = snapshot.tfAssignments.filter(
                      (a) => a.eventId === evt.id
                    );
                    const hasLead = evtAssigns.some((a) =>
                      leadRoleIds.has(a.tfRoleId)
                    );
                    return (
                      <th
                        key={evt.id}
                        scope="col"
                        className="min-w-[132px] border-b border-r border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-2.5 last:border-r-0 sm:min-w-[156px] sm:px-3.5 sm:py-3"
                      >
                        <div
                          title={evt.title}
                          className="max-w-[124px] truncate text-[12.5px] font-bold text-[#191F28] sm:max-w-[152px]"
                        >
                          {evt.title}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1.5 whitespace-nowrap text-[11px] font-medium text-[#8B95A1] tabular-nums">
                          <span>
                            {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}{' '}
                            · {evtAssigns.length}명
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              hasLead
                                ? 'bg-[#E6F9F1] text-[#007A52]'
                                : 'bg-[#FFEBEE] text-[#C81E2B]'
                            }`}
                          >
                            <Crown className="h-2.5 w-2.5 shrink-0" />
                            <span>{hasLead ? 'TF장' : '미정'}</span>
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map((member) => {
                  const standingRoles = getMemberStandingRoles(
                    snapshot,
                    activeTerm.id,
                    member.id
                  );
                  const memberTfCount = getMemberTermTfEvents(
                    snapshot,
                    activeTerm.id,
                    member.id
                  ).length;

                  const countTone =
                    memberTfCount === 0
                      ? 'bg-[#FEF3C7] text-[#B45309]'
                      : memberTfCount >= activeTerm.advisoryTfCount
                      ? 'bg-[#E6F9F1] text-[#007A52]'
                      : 'bg-[#F2F4F6] text-[#4E5968]';

                  return (
                    <tr key={member.id} className="hover:bg-[#F9FAFB]/60">
                      <th
                        scope="row"
                        className="w-[132px] min-w-[132px] max-w-[136px] border-b border-r border-[#E5E8EB] px-2.5 py-2.5 font-normal sm:w-[184px] sm:min-w-[184px] sm:max-w-none sm:px-4 sm:py-3"
                      >
                        <div className="flex items-center justify-between gap-1.5 sm:gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="hidden shrink-0 sm:inline-flex">
                              <MemberAvatar
                                name={member.name}
                                colorToken={member.avatarColor}
                                size="xs"
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-[12.5px] font-bold text-[#191F28] sm:text-[13px]">
                                {member.name}
                              </div>
                              {standingRoles.length > 0 && (
                                <div className="truncate text-[10.5px] text-[#6B7684] sm:text-[11px]">
                                  {standingRoles.map((r) => r.name).join('·')}
                                </div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums sm:px-2 sm:text-[11px] ${countTone}`}
                            title={`권장 ${activeTerm.advisoryTfCount}개 (자유 조절)`}
                          >
                            {memberTfCount}/{activeTerm.advisoryTfCount}
                          </span>
                        </div>
                      </th>

                      {tfLedEvents.map((evt) => {
                        const assign = snapshot.tfAssignments.find(
                          (a) => a.eventId === evt.id && a.memberId === member.id
                        );
                        const role = assign
                          ? tfRoles.find((r) => r.id === assign.tfRoleId)
                          : undefined;
                        const canEditCell =
                          caps.canManageAllEvents || member.id === currentMember.id;

                        return (
                          <td
                            key={evt.id}
                            className="border-b border-r border-[#F2F4F6] px-2 py-2 last:border-r-0 sm:px-3 sm:py-2.5"
                          >
                            <button
                              type="button"
                              disabled={!canEditCell}
                              onClick={() => openMatrixCellEditor(evt.id, member.id)}
                              className={`flex min-h-[36px] w-full items-center justify-center rounded-xl px-2 py-1.5 text-[12px] font-bold transition ${
                                assign && role
                                  ? 'bg-[#F9FAFB] hover:ring-2 hover:ring-[#3182F6]/30'
                                  : 'border border-dashed border-[#E5E8EB] text-[#B0B8C1] hover:border-[#3182F6] hover:text-[#3182F6]'
                              } disabled:cursor-default`}
                            >
                              {assign && role ? (
                                <RolePill
                                  label={role.name}
                                  colorToken={role.colorToken}
                                  prefixDot
                                />
                              ) : (
                                <Plus className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 매트릭스 셀 배정/해제 모달 */}
      <TdsModal
        open={Boolean(editCell)}
        onClose={() => setEditCell(null)}
        title="TF 역할 배정 및 수정"
        subtitle={
          editCell
            ? `${snapshot.members.find((m) => m.id === editCell.memberId)?.name || ''} · ${
                termEvents.find((e) => e.id === editCell.eventId)?.title || ''
              }`
            : ''
        }
      >
        {editCell && (
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                배정할 TF 세부 역할
              </label>
              <select
                value={cellRoleId}
                onChange={(e) => setCellRoleId(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              >
                {tfRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} — {r.description}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {snapshot.tfAssignments.some(
                (a) =>
                  a.eventId === editCell.eventId && a.memberId === editCell.memberId
              ) && (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveTf(editCell.eventId, editCell.memberId);
                    setEditCell(null);
                  }}
                  className="whitespace-nowrap rounded-xl bg-[#FFEBEE] px-4 py-2.5 text-[13px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
                >
                  TF 배정 해제
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onAssignTf({
                    eventId: editCell.eventId,
                    memberId: editCell.memberId,
                    tfRoleId: cellRoleId || defaultTfRoleId,
                    mode:
                      editCell.memberId === currentMember.id
                        ? 'SELF_VOLUNTEER'
                        : 'ADMIN_ASSIGNED',
                  });
                  setEditCell(null);
                }}
                className="ml-auto whitespace-nowrap rounded-xl bg-[#3182F6] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                저장하기
              </button>
            </div>
          </div>
        )}
      </TdsModal>
    </div>
  );
};
