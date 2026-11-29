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
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import {
  KpiTile,
  MemberAvatar,
  ResponsiveTabStrip,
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

    const metPercent =
      tfEligibleMembers.length > 0
        ? Math.round((metCount / tfEligibleMembers.length) * 100)
        : 0;

    return {
      totalMembers: tfEligibleMembers.length,
      zeroCount,
      metCount,
      metPercent,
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

  const editCellMember = editCell
    ? snapshot.members.find((m) => m.id === editCell.memberId)
    : undefined;
  const editCellEvent = editCell
    ? termEvents.find((e) => e.id === editCell.eventId)
    : undefined;
  const editCellHasAssignment = editCell
    ? snapshot.tfAssignments.some(
        (a) => a.eventId === editCell.eventId && a.memberId === editCell.memberId
      )
    : false;

  return (
    <div className="@container space-y-2 md:space-y-5">
      {/* 모바일: 밑줄 2탭 + 1행 요약 스트립 */}
      <section className="bg-white md:hidden">
        <ResponsiveTabStrip
          variant="underline"
          equalWidth
          ariaLabel="TF 자원 및 매칭 보기"
          value={viewMode}
          onChange={setViewMode}
          items={[
            { id: 'volunteer', label: '직접 자원' },
            { id: 'matrix', label: '전체 매칭표' },
          ]}
        />

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-[12px] text-[#6B7684] tabular-nums">
          <span className="whitespace-nowrap">
            내 참여{' '}
            <strong className="font-bold text-[#191F28]">
              {myTfEvents.length}/{activeTerm.advisoryTfCount}
            </strong>
          </span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <button
              type="button"
              onClick={() => {
                setViewMode('matrix');
                setMemberFilter((prev) => (prev === 'zero' ? 'all' : 'zero'));
              }}
              className="whitespace-nowrap font-semibold text-[#B45309]"
            >
              미참여 {rosterStats.zeroCount}명
            </button>
            {rosterStats.missingLeadEvents > 0 && (
              <span className="whitespace-nowrap font-semibold text-[#C81E2B]">
                TF장 미정 {rosterStats.missingLeadEvents}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* 데스크톱: 헤더 & 관점 전환 + 컨테이너 대응 KPI 스트립 */}
      <section className="hidden space-y-3.5 md:block">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-ko-wrap min-w-0 text-[20px] font-extrabold tracking-tight text-[#191F28]">
            리더십 TF 자원 · 매칭
          </h2>

          <div className="w-full shrink-0 @min-[520px]:w-auto">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="TF 보기 방식"
              value={viewMode}
              onChange={setViewMode}
              items={[
                {
                  id: 'volunteer',
                  label: '직접 자원',
                  icon: <HandHeart className="h-3.5 w-3.5" />,
                },
                {
                  id: 'matrix',
                  label: '전체 매칭표',
                  icon: <Grid3X3 className="h-3.5 w-3.5" />,
                },
              ]}
            />
          </div>
        </div>

        {/* 충원 현황 KPI 스트립 (좁은 메인 2열 → 640px+ 4열) */}
        <div className="grid grid-cols-2 gap-2.5 @min-[640px]:grid-cols-4">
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
            sublabel={`대상 ${rosterStats.totalMembers}명`}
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
            sublabel={`${rosterStats.metPercent}%`}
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
                  className="flex items-start justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                      />
                      <h3 className="text-ko-wrap line-clamp-2 min-w-0 text-[15px] font-bold leading-snug text-[#191F28]">
                        {evt.title}
                      </h3>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684] tabular-nums">
                      <span className="shrink-0 whitespace-nowrap">
                        {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}
                      </span>
                      <span aria-hidden="true" className="text-[#D1D6DB]">
                        ·
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-semibold text-[#4E5968]">
                        {formatDDayLabel(evt.startDate, today)}
                      </span>
                      <span aria-hidden="true" className="text-[#D1D6DB]">
                        ·
                      </span>
                      <span className="shrink-0 whitespace-nowrap">
                        {eventMembers.length}명
                        {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                      </span>
                      {!hasLead && (
                        <>
                          <span aria-hidden="true" className="text-[#D1D6DB]">
                            ·
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-semibold text-[#C81E2B]">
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
                      className="max-w-[7.5rem] shrink-0 truncate whitespace-nowrap rounded-xl bg-[#EAF8F2] px-3 py-2 text-[12.5px] font-bold text-[#007A52] transition active:bg-[#D5F2E6]"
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
                <h3 className="text-ko-wrap text-[13.5px] font-bold text-[#191F28]">
                  {currentMember.name}님의 연간 TF 분포
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-[11.5px] font-medium text-[#6B7684]">
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2 w-2 rounded-full bg-[#3182F6]" />
                    참여 중
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2 w-2 rounded-full border border-dashed border-[#8B95A1] bg-[#F2F4F6]" />
                    미참여
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 @min-[420px]:grid-cols-2 @min-[760px]:grid-cols-4">
                {tfLedEvents.map((evt) => {
                  const joined = myEventIdSet.has(evt.id);
                  const pal =
                    COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
                  return (
                    <div
                      key={evt.id}
                      className={`flex min-w-0 flex-col items-stretch gap-1.5 rounded-2xl border px-3 py-2.5 transition ${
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
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <span className="flex min-w-0 items-start gap-1.5">
                          <span
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: joined ? pal.dot : '#C5CCD4',
                            }}
                          />
                          <span className="text-ko-wrap line-clamp-2 text-[12.5px] font-bold leading-snug">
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

          {/* 데스크톱: 리더십 직접 자원 카드 뷰 (컨테이너 기반 1→2열) */}
          <div className="hidden gap-3.5 md:grid md:grid-cols-1 @min-[620px]:grid-cols-2">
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
                  className="@container flex min-w-0 flex-col justify-between rounded-3xl border border-[#E5E8EB] bg-white p-4 transition hover:border-[#D1D6DB] sm:p-5"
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
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5 whitespace-nowrap text-[11.5px] font-bold tabular-nums">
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

                    <h3 className="text-ko-wrap mt-3 text-[17px] font-extrabold tracking-tight text-[#191F28]">
                      {evt.title}
                    </h3>
                    {evt.description && (
                      <p className="text-ko-wrap mt-1 line-clamp-2 text-[13px] leading-relaxed text-[#6B7684]">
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
                            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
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
                        <span className="inline-flex items-center whitespace-nowrap rounded-full border border-dashed border-[#D1D6DB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#8B95A1]">
                          모집 중
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-1 items-center gap-2 border-t border-[#F2F4F6] pt-3.5 @min-[290px]:grid-cols-[minmax(0,1fr)_auto]">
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

          {/* 임원단 직접 주관 행사 목록 */}
          {execOnlyEvents.length > 0 && (
            <section className="space-y-2.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13.5px] font-bold text-[#191F28] tabular-nums">
                  임원단 직접 주관 ({execOnlyEvents.length})
                </h3>
                <RolePill label="임원 주관" colorToken="violet" prefixDot />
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
                        <span className="shrink-0 whitespace-nowrap text-[12px] text-[#6B7684] tabular-nums">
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
                              className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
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
          <div className="mb-3.5 flex flex-col gap-2.5 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between">
            <h3
              id={tableCaptionId}
              className="text-ko-wrap min-w-0 text-[15px] font-extrabold text-[#191F28]"
            >
              리더십 × 행사 TF 매칭표
            </h3>

            <div className="min-w-0 max-w-full @min-[560px]:shrink-0">
              <ResponsiveTabStrip
                variant="pill"
                fitContent
                ariaLabel="매칭표 리더 필터"
                value={memberFilter}
                onChange={setMemberFilter}
                items={[
                  { id: 'all', label: '전체', count: rosterStats.totalMembers },
                  { id: 'zero', label: '미참여', count: rosterStats.zeroCount },
                  { id: 'met', label: '권장 충족', count: rosterStats.metCount },
                ]}
              />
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
                    className="w-[104px] min-w-[104px] max-w-[112px] whitespace-nowrap border-b border-r border-[#E5E8EB] bg-[#F9FAFB] px-2 py-2.5 sm:w-[176px] sm:min-w-[176px] sm:max-w-none sm:px-4 sm:py-3"
                  >
                    <span className="sm:hidden">리더</span>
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
                        className="min-w-[124px] border-b border-r border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-2.5 last:border-r-0 sm:min-w-[152px] sm:px-3.5 sm:py-3"
                      >
                        <div
                          title={evt.title}
                          className="max-w-[116px] truncate text-[12.5px] font-bold text-[#191F28] sm:max-w-[148px]"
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
                  const isMe = member.id === currentMember.id;
                  const canEditRow = caps.canManageAllEvents || isMe;

                  const countTone =
                    memberTfCount === 0
                      ? 'bg-[#FEF3C7] text-[#B45309]'
                      : memberTfCount >= activeTerm.advisoryTfCount
                      ? 'bg-[#E6F9F1] text-[#007A52]'
                      : 'bg-[#F2F4F6] text-[#4E5968]';

                  return (
                    <tr
                      key={member.id}
                      className={`hover:bg-[#F9FAFB]/60 ${
                        !canEditRow ? 'opacity-75' : ''
                      }`}
                    >
                      <th
                        scope="row"
                        className={`w-[104px] min-w-[104px] max-w-[112px] border-b border-r border-[#E5E8EB] px-2 py-2.5 font-normal sm:w-[176px] sm:min-w-[176px] sm:max-w-none sm:px-4 sm:py-3 ${
                          isMe
                            ? 'border-l-[3px] border-l-[#3182F6] bg-[#F5F9FF]'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 sm:gap-2">
                          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                            <span className="hidden shrink-0 sm:inline-flex">
                              <MemberAvatar
                                name={member.name}
                                colorToken={member.avatarColor}
                                size="xs"
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="shrink-0 whitespace-nowrap text-[12px] font-bold text-[#191F28] sm:text-[13px]">
                                  {member.name}
                                </span>
                                {isMe && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-[#3182F6] px-1 py-0.2 text-[9px] font-bold text-white">
                                    나
                                  </span>
                                )}
                              </div>
                              {standingRoles.length > 0 && (
                                <div className="truncate text-[10px] text-[#6B7684] sm:text-[11px]">
                                  {standingRoles.map((r) => r.name).join('·')}
                                </div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums sm:px-2 sm:text-[11px] ${countTone}`}
                            title={`권장 ${activeTerm.advisoryTfCount}개`}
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

                        return (
                          <td
                            key={evt.id}
                            className="border-b border-r border-[#F2F4F6] px-2 py-2 last:border-r-0 sm:px-3 sm:py-2.5"
                          >
                            <button
                              type="button"
                              disabled={!canEditRow}
                              aria-label={`${member.name} · ${evt.title} ${
                                role ? role.name : 'TF 배정'
                              }`}
                              onClick={() => openMatrixCellEditor(evt.id, member.id)}
                              className={`flex min-h-[36px] w-full items-center justify-center rounded-xl px-2 py-1.5 text-[12px] font-bold transition ${
                                assign && role
                                  ? 'bg-[#F9FAFB] hover:ring-2 hover:ring-[#3182F6]/30'
                                  : canEditRow
                                  ? 'border border-dashed border-[#D1D6DB] text-[#8B95A1] hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#3182F6]'
                                  : 'border border-dashed border-[#F2F4F6] text-[#D1D6DB]'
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

      {/* 매트릭스 셀 배정/해제 모달 (카드형 라디오 선택 UI + sticky ModalActionBar) */}
      <TdsModal
        open={Boolean(editCell)}
        onClose={() => setEditCell(null)}
        title="TF 역할 배정"
        contextMeta={
          editCell ? (
            <>
              {editCellMember && (
                <RolePill
                  label={editCellMember.name}
                  colorToken={editCellMember.avatarColor}
                />
              )}
              {editCellEvent && (
                <span className="truncate font-semibold text-[#4E5968]">
                  {editCellEvent.title}
                </span>
              )}
            </>
          ) : undefined
        }
        footer={
          editCell ? (
            <ModalActionBar
              secondary={
                editCellHasAssignment ? (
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
                ) : undefined
              }
              primary={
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
                  className="whitespace-nowrap rounded-xl bg-[#3182F6] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  저장하기
                </button>
              }
            />
          ) : undefined
        }
      >
        {editCell && (
          <div
            role="radiogroup"
            aria-label="배정할 TF 세부 역할"
            className="grid grid-cols-1 gap-2 @min-[360px]:grid-cols-2"
          >
            {tfRoles.map((r) => {
              const selected = (cellRoleId || defaultTfRoleId) === r.id;
              const pal = COLOR_PALETTE[r.colorToken] || COLOR_PALETTE.blue;
              const capsList = [
                r.capabilities.canManageEventTasks && '일정 편집',
                r.capabilities.canSendTfReminders && 'TF 알림',
              ].filter((x): x is string => Boolean(x));

              return (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setCellRoleId(r.id)}
                  className={`flex min-w-0 flex-col items-start gap-1.5 rounded-2xl border p-3 text-left transition ${
                    selected
                      ? 'border-[#3182F6] bg-[#F5F9FF] ring-1 ring-[#3182F6]/20'
                      : 'border-[#E5E8EB] bg-white hover:border-[#C9CFD6]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                      />
                      <span className="text-ko-wrap text-[13.5px] font-bold text-[#191F28]">
                        {r.name}
                      </span>
                    </span>
                    {selected && (
                      <Check className="h-4 w-4 shrink-0 text-[#3182F6]" />
                    )}
                  </div>
                  {r.description && (
                    <span className="text-ko-wrap line-clamp-2 text-[11.5px] leading-snug text-[#6B7684]">
                      {r.description}
                    </span>
                  )}
                  {capsList.length > 0 && (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {capsList.map((cap) => (
                        <span
                          key={cap}
                          className="whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4E5968] ring-1 ring-[#E5E8EB]"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </TdsModal>
    </div>
  );
};
