import React, { useId, useMemo, useState } from 'react';
import {
  Check,
  Crown,
  FolderKanban,
  Grid3X3,
  HandHeart,
  Pencil,
  Plus,
  UserMinus,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  EventItem,
  FiscalTerm,
  Member,
  TfAssignmentMode,
  TfRoleDef,
} from '../types/domain';
import {
  getAssignmentRoleLabel,
  getMemberEffectiveCapabilities,
  getMemberStandingRoles,
  isAssignmentTfLead,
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
import { TfCategorizedOverview } from '../components/TfCategorizedOverview';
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
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf: (eventId: string, memberId: string) => void;
  onSelectEvent?: (eventId: string) => void;
  onToast?: (message: string) => void;
}

/** 행사별 추천 역할 칩 목록 (행사 커스텀 추천 우선 + 회기 기본 역할 보강, 중복 제거) */
function getSuggestedRoleChips(evt: EventItem, tfRoles: TfRoleDef[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (raw: string) => {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    result.push(clean);
  };
  (evt.customTfRoleSuggestions || []).forEach(push);
  tfRoles.forEach((r) => push(r.name));
  return result;
}

export const TfRosterView: React.FC<TfRosterViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onAssignTf,
  onRemoveTf,
  onSelectEvent,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const tableCaptionId = useId();
  const roleInputId = useId();
  const memberSelectId = useId();

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const [viewMode, setViewMode] = useState<'volunteer' | 'categorized' | 'matrix'>(
    'volunteer'
  );
  const [memberFilter, setMemberFilter] = useState<'all' | 'zero' | 'met'>('all');

  // 데스크톱 직접 자원 카드의 자유 역할명·TF장 초안
  const [draftLabelByEvent, setDraftLabelByEvent] = useState<Record<string, string>>({});
  const [draftLeadByEvent, setDraftLeadByEvent] = useState<Record<string, boolean>>({});

  // 역할 배정·수정 모달 상태 (memberId가 비어있으면 관리자가 행사에 새 인원 선택 추가)
  const [editCell, setEditCell] = useState<{
    eventId: string;
    memberId?: string;
  } | null>(null);
  const [cellMemberId, setCellMemberId] = useState<string>('');
  const [cellRoleId, setCellRoleId] = useState<string>('');
  const [cellCustomLabel, setCellCustomLabel] = useState<string>('');
  const [cellIsTfLead, setCellIsTfLead] = useState<boolean>(false);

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

  const leadRoleDef = useMemo(
    () => tfRoles.find((r) => r.capabilities.canManageEventTasks) || tfRoles[0],
    [tfRoles]
  );
  const defaultTfRoleId = useMemo(
    () =>
      tfRoles.find((r) => !r.capabilities.canManageEventTasks)?.id ||
      tfRoles[tfRoles.length - 1]?.id ||
      tfRoles[0]?.id ||
      '',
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

  // 충원 KPI 집계 (isAssignmentTfLead SSOT 기준)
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
          (a) => a.eventId === evt.id && isAssignmentTfLead(snapshot, a)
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

  /** 역할 텍스트와 TF장 여부에 가장 잘 맞는 기준 tfRoleId 매칭 */
  const resolveMatchingTfRoleId = (
    labelText: string,
    isLead: boolean,
    fallbackId?: string
  ): string => {
    const clean = labelText.trim();
    const exactByName = tfRoles.find((r) => r.name === clean);
    if (exactByName) return exactByName.id;
    if (isLead && leadRoleDef) return leadRoleDef.id;
    if (fallbackId && tfRoles.some((r) => r.id === fallbackId)) return fallbackId;
    return defaultTfRoleId;
  };

  const openRoleEditorModal = (eventId: string, memberId?: string) => {
    const targetMemberId =
      memberId ||
      tfEligibleMembers.find(
        (m) =>
          !snapshot.tfAssignments.some(
            (a) => a.eventId === eventId && a.memberId === m.id
          )
      )?.id ||
      tfEligibleMembers[0]?.id ||
      currentMember.id;

    const existing = memberId
      ? snapshot.tfAssignments.find(
          (a) => a.eventId === eventId && a.memberId === memberId
        )
      : undefined;

    const evt = termEvents.find((e) => e.id === eventId);
    const suggestions = evt ? getSuggestedRoleChips(evt, tfRoles) : [];
    const defaultLabel =
      existing
        ? getAssignmentRoleLabel(snapshot, existing)
        : suggestions.find((s) => s !== 'TF장') || suggestions[0] || 'TF 팀원';

    setCellMemberId(targetMemberId);
    setCellRoleId(existing?.tfRoleId || defaultTfRoleId);
    setCellCustomLabel(defaultLabel);
    setCellIsTfLead(existing ? isAssignmentTfLead(snapshot, existing) : false);
    setEditCell({ eventId, memberId });
  };

  const editCellEvent = editCell
    ? termEvents.find((e) => e.id === editCell.eventId)
    : undefined;
  const activeModalMemberId = editCell?.memberId || cellMemberId;
  const editCellMember = activeModalMemberId
    ? snapshot.members.find((m) => m.id === activeModalMemberId)
    : undefined;
  const editCellExistingAssign =
    editCell && activeModalMemberId
      ? snapshot.tfAssignments.find(
          (a) => a.eventId === editCell.eventId && a.memberId === activeModalMemberId
        )
      : undefined;
  const modalSuggestedRoles = editCellEvent
    ? getSuggestedRoleChips(editCellEvent, tfRoles)
    : [];

  // 모달 내 인원 선택 시 미배정 리더를 우선 정렬
  const sortedModalCandidates = useMemo(() => {
    if (!editCell) return [];
    const assignedSet = new Set(
      snapshot.tfAssignments
        .filter((a) => a.eventId === editCell.eventId)
        .map((a) => a.memberId)
    );
    return [...tfEligibleMembers].sort((a, b) => {
      const aAssigned = assignedSet.has(a.id) ? 1 : 0;
      const bAssigned = assignedSet.has(b.id) ? 1 : 0;
      if (aAssigned !== bAssigned) return aAssigned - bAssigned;
      const aCnt = getMemberTermTfEvents(snapshot, activeTerm.id, a.id).length;
      const bCnt = getMemberTermTfEvents(snapshot, activeTerm.id, b.id).length;
      return aCnt - bCnt;
    });
  }, [editCell, snapshot, tfEligibleMembers, activeTerm.id]);

  return (
    <div className="@container space-y-2 md:space-y-5">
      {/* 모바일: 밑줄 3탭 + 1행 요약 스트립 */}
      <section className="bg-white md:hidden">
        <ResponsiveTabStrip
          variant="underline"
          equalWidth
          ariaLabel="TF 자원 및 매칭 보기"
          value={viewMode}
          onChange={setViewMode}
          items={[
            { id: 'volunteer', label: '직접 자원' },
            { id: 'categorized', label: 'TF별 보기' },
            { id: 'matrix', label: '매칭표' },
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
              <button
                type="button"
                onClick={() => setViewMode('categorized')}
                className="whitespace-nowrap font-semibold text-[#C81E2B]"
              >
                TF장 미정 {rosterStats.missingLeadEvents}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 데스크톱: 헤더 & 3관점 전환 + 컨테이너 대응 KPI 스트립 */}
      <section className="hidden space-y-3.5 md:block">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-ko-wrap min-w-0 text-[20px] font-extrabold tracking-tight text-[#191F28]">
            리더십 TF 자원 · 매칭
          </h2>

          <div className="w-full shrink-0 @min-[620px]:w-auto">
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
                  id: 'categorized',
                  label: 'TF별 한눈에 보기',
                  icon: <FolderKanban className="h-3.5 w-3.5" />,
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
            active={viewMode === 'categorized'}
            onClick={() => setViewMode('categorized')}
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
              const myRoleLabel = myAssignment
                ? getAssignmentRoleLabel(snapshot, myAssignment)
                : '';
              const myIsLead = myAssignment
                ? isAssignmentTfLead(snapshot, myAssignment)
                : false;
              const hasLead = eventMembers.some((a) =>
                isAssignmentTfLead(snapshot, a)
              );
              const pal =
                COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue;
              const memberSummary = eventMembers
                .map((a) => {
                  const m = snapshot.members.find((x) => x.id === a.memberId);
                  return m ? `${m.name}(${getAssignmentRoleLabel(snapshot, a)})` : null;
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
                      onClick={() => openRoleEditorModal(evt.id, currentMember.id)}
                      className="inline-flex max-w-[8.5rem] shrink-0 items-center gap-1 truncate whitespace-nowrap rounded-xl bg-[#EAF8F2] px-3 py-2 text-[12px] font-bold text-[#007A52] transition active:bg-[#D5F2E6]"
                    >
                      {myIsLead && <Crown className="h-3 w-3 shrink-0" aria-hidden="true" />}
                      <span className="truncate">{myRoleLabel || '참여 중'}</span>
                      <Pencil className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!evt.isRecruitingTf && !caps.canManageAllEvents}
                      onClick={() => openRoleEditorModal(evt.id, currentMember.id)}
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

          {/* 데스크톱: 리더십 직접 자원 카드 뷰 (자유 역할 입력 + 추천 칩 + TF장 체크) */}
          <div className="hidden gap-3.5 md:grid md:grid-cols-1 @min-[620px]:grid-cols-2">
            {tfLedEvents.map((evt) => {
              const eventMembers = snapshot.tfAssignments.filter(
                (a) => a.eventId === evt.id
              );
              const myAssignment = eventMembers.find(
                (a) => a.memberId === currentMember.id
              );
              const hasLead = eventMembers.some((a) =>
                isAssignmentTfLead(snapshot, a)
              );
              const suggestedRoles = getSuggestedRoleChips(evt, tfRoles);

              const existingRoleLabel = myAssignment
                ? getAssignmentRoleLabel(snapshot, myAssignment)
                : '';
              const existingIsLead = myAssignment
                ? isAssignmentTfLead(snapshot, myAssignment)
                : false;

              const currentLabel =
                draftLabelByEvent[evt.id] !== undefined
                  ? draftLabelByEvent[evt.id]
                  : existingRoleLabel ||
                    suggestedRoles.find((s) => s !== 'TF장') ||
                    suggestedRoles[0] ||
                    'TF 팀원';
              const currentIsLead =
                draftLeadByEvent[evt.id] !== undefined
                  ? draftLeadByEvent[evt.id]
                  : existingIsLead;

              const hasUnsavedChange =
                Boolean(myAssignment) &&
                (currentLabel.trim() !== existingRoleLabel ||
                  currentIsLead !== existingIsLead);

              const commitVolunteerRole = () => {
                const trimmed = currentLabel.trim() || 'TF 참여';
                const matchedRoleId = resolveMatchingTfRoleId(
                  trimmed,
                  currentIsLead,
                  myAssignment?.tfRoleId
                );
                onAssignTf({
                  eventId: evt.id,
                  memberId: currentMember.id,
                  tfRoleId: matchedRoleId,
                  customRoleLabel: trimmed,
                  isTfLead: currentIsLead,
                  mode: 'SELF_VOLUNTEER',
                });
              };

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

                    {/* 현재 참여자 칩 */}
                    <div className="mt-3.5 flex flex-wrap gap-1.5">
                      {eventMembers.map((a) => {
                        const m = snapshot.members.find((x) => x.id === a.memberId);
                        if (!m) return null;
                        const isMe = m.id === currentMember.id;
                        const isLead = isAssignmentTfLead(snapshot, a);
                        const roleLabel = getAssignmentRoleLabel(snapshot, a);
                        const canClick = caps.canManageAllEvents || isMe;
                        return (
                          <button
                            key={a.id}
                            type="button"
                            disabled={!canClick}
                            onClick={() => openRoleEditorModal(evt.id, m.id)}
                            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                              isMe
                                ? 'bg-[#E8F3FF] text-[#1B64DA] hover:bg-[#D6E8FF]'
                                : isLead
                                ? 'bg-[#EEF5FF] text-[#1B64DA] ring-1 ring-[#BFDBFE] hover:bg-[#DCEBFF]'
                                : 'bg-[#F2F4F6] text-[#333D4B] hover:bg-[#E5E8EB]'
                            } disabled:cursor-default`}
                          >
                            {isLead && (
                              <Crown className="h-3 w-3 shrink-0" aria-hidden="true" />
                            )}
                            <span>{m.name}</span>
                            <span className={isMe || isLead ? 'opacity-80' : 'text-[#8B95A1]'}>
                              {roleLabel}
                            </span>
                          </button>
                        );
                      })}
                      {eventMembers.length === 0 && (
                        <span className="inline-flex items-center whitespace-nowrap rounded-full border border-dashed border-[#D1D6DB] px-2.5 py-0.5 text-[11.5px] font-medium text-[#8B95A1]">
                          모집 중
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 자유 역할 입력 + 추천 칩 + TF장 체크박스 + 자원/수정 액션 */}
                  <div className="mt-4 space-y-2.5 border-t border-[#F2F4F6] pt-3.5">
                    {suggestedRoles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="mr-0.5 text-[10.5px] font-semibold text-[#8B95A1]">
                          추천 역할:
                        </span>
                        {suggestedRoles.slice(0, 6).map((chip) => {
                          const isSelectedChip = currentLabel.trim() === chip;
                          return (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => {
                                setDraftLabelByEvent((prev) => ({
                                  ...prev,
                                  [evt.id]: chip,
                                }));
                                const matched = tfRoles.find((r) => r.name === chip);
                                if (matched) {
                                  setDraftLeadByEvent((prev) => ({
                                    ...prev,
                                    [evt.id]: Boolean(
                                      matched.capabilities.canManageEventTasks
                                    ),
                                  }));
                                }
                              }}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                                isSelectedChip
                                  ? 'bg-[#191F28] text-white'
                                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                              }`}
                            >
                              {chip}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-col gap-2 @min-[340px]:flex-row @min-[340px]:items-center">
                      <input
                        type="text"
                        aria-label={`${evt.title} 담당 역할 자유 입력`}
                        value={currentLabel}
                        onChange={(e) =>
                          setDraftLabelByEvent((prev) => ({
                            ...prev,
                            [evt.id]: e.target.value,
                          }))
                        }
                        placeholder="역할 자유 입력 (예: 차량·음향)"
                        className="min-h-[38px] w-full min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1.5 text-[12.5px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                      />

                      <label className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 text-[12px] font-bold text-[#333D4B]">
                        <input
                          type="checkbox"
                          checked={currentIsLead}
                          onChange={(e) =>
                            setDraftLeadByEvent((prev) => ({
                              ...prev,
                              [evt.id]: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded accent-[#3182F6]"
                        />
                        <span>TF장</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {myAssignment ? (
                        <>
                          {hasUnsavedChange && (
                            <button
                              type="button"
                              onClick={commitVolunteerRole}
                              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                            >
                              <Check className="h-4 w-4 shrink-0" />
                              <span>역할 변경 저장</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveTf(evt.id, currentMember.id)}
                            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3.5 py-1.5 text-[12.5px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
                          >
                            <UserMinus className="h-4 w-4 shrink-0" />
                            <span>참여 취소</span>
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={!evt.isRecruitingTf && !caps.canManageAllEvents}
                          onClick={commitVolunteerRole}
                          className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                        >
                          <Check className="h-4 w-4 shrink-0" />
                          <span>
                            {evt.isRecruitingTf ? 'TF 자원하기' : '모집 마감'}
                          </span>
                        </button>
                      )}
                    </div>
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
      ) : viewMode === 'categorized' ? (
        <TfCategorizedOverview
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          canManageAllEvents={caps.canManageAllEvents}
          onEditAssignment={(eventId, memberId) =>
            openRoleEditorModal(eventId, memberId)
          }
          onOpenAddMember={(eventId) => openRoleEditorModal(eventId)}
          onSelectEvent={onSelectEvent}
          onToast={onToast}
        />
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
                      isAssignmentTfLead(snapshot, a)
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
                        const label = assign
                          ? getAssignmentRoleLabel(snapshot, assign)
                          : '';
                        const isLead = assign
                          ? isAssignmentTfLead(snapshot, assign)
                          : false;

                        return (
                          <td
                            key={evt.id}
                            className="border-b border-r border-[#F2F4F6] px-2 py-2 last:border-r-0 sm:px-3 sm:py-2.5"
                          >
                            <button
                              type="button"
                              disabled={!canEditRow}
                              aria-label={`${member.name} · ${evt.title} ${
                                assign ? label : 'TF 배정'
                              }`}
                              onClick={() => openRoleEditorModal(evt.id, member.id)}
                              className={`flex min-h-[36px] w-full items-center justify-center rounded-xl px-2 py-1.5 text-[12px] font-bold transition ${
                                assign
                                  ? 'bg-[#F9FAFB] hover:ring-2 hover:ring-[#3182F6]/30'
                                  : canEditRow
                                  ? 'border border-dashed border-[#D1D6DB] text-[#8B95A1] hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#3182F6]'
                                  : 'border border-dashed border-[#F2F4F6] text-[#D1D6DB]'
                              } disabled:cursor-default`}
                            >
                              {assign ? (
                                <RolePill
                                  label={isLead && !label.includes('TF장') ? `👑 ${label}` : label}
                                  colorToken={isLead ? 'blue' : role?.colorToken || 'slate'}
                                  prefixDot={!isLead}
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

      {/* TF 역할 자유 입력 · 배정 · 해제 모달 (#3) */}
      <TdsModal
        open={Boolean(editCell)}
        onClose={() => setEditCell(null)}
        title="TF 역할 배정 · 자유 수정"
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
                editCellExistingAssign && activeModalMemberId ? (
                  <button
                    type="button"
                    onClick={() => {
                      onRemoveTf(editCell.eventId, activeModalMemberId);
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
                  disabled={!activeModalMemberId}
                  onClick={() => {
                    if (!activeModalMemberId) return;
                    const trimmedLabel = cellCustomLabel.trim() || 'TF 참여';
                    const matchedRoleId = resolveMatchingTfRoleId(
                      trimmedLabel,
                      cellIsTfLead,
                      cellRoleId
                    );
                    onAssignTf({
                      eventId: editCell.eventId,
                      memberId: activeModalMemberId,
                      tfRoleId: matchedRoleId,
                      customRoleLabel: trimmedLabel,
                      isTfLead: cellIsTfLead,
                      mode:
                        activeModalMemberId === currentMember.id
                          ? 'SELF_VOLUNTEER'
                          : 'ADMIN_ASSIGNED',
                    });
                    setEditCell(null);
                  }}
                  className="whitespace-nowrap rounded-xl bg-[#3182F6] px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                >
                  저장하기
                </button>
              }
            />
          ) : undefined
        }
      >
        {editCell && (
          <div className="space-y-4">
            {/* 관리자가 유목화 보드에서 "+ 인원 추가"로 열었을 때 멤버 선택 */}
            {!editCell.memberId && (
              <div>
                <label
                  htmlFor={memberSelectId}
                  className="mb-1.5 block text-[12px] font-bold text-[#4E5968]"
                >
                  배정할 리더 선택
                </label>
                <select
                  id={memberSelectId}
                  value={cellMemberId}
                  onChange={(e) => {
                    const nextMid = e.target.value;
                    setCellMemberId(nextMid);
                    const ex = snapshot.tfAssignments.find(
                      (a) => a.eventId === editCell.eventId && a.memberId === nextMid
                    );
                    if (ex) {
                      setCellCustomLabel(getAssignmentRoleLabel(snapshot, ex));
                      setCellIsTfLead(isAssignmentTfLead(snapshot, ex));
                      setCellRoleId(ex.tfRoleId);
                    }
                  }}
                  className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                >
                  {sortedModalCandidates.map((m) => {
                    const cnt = getMemberTermTfEvents(snapshot, activeTerm.id, m.id).length;
                    const alreadyHere = snapshot.tfAssignments.some(
                      (a) => a.eventId === editCell.eventId && a.memberId === m.id
                    );
                    return (
                      <option key={m.id} value={m.id}>
                        {m.name} (현재 TF {cnt}개{alreadyHere ? ' · 이 행사 참여 중' : ''})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {/* 자유 역할명 직접 입력 */}
            <div>
              <label
                htmlFor={roleInputId}
                className="mb-1.5 block text-[12px] font-bold text-[#4E5968]"
              >
                담당 역할 (자유롭게 입력·수정)
              </label>
              <input
                id={roleInputId}
                type="text"
                value={cellCustomLabel}
                onChange={(e) => setCellCustomLabel(e.target.value)}
                placeholder="예: 차량·음향 지원, 프로그램 기획, 숙소·식사 총괄"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13.5px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <p className="mt-1 text-[11.5px] text-[#6B7684]">
                추천 역할을 클릭하거나 원하는 역할명을 직접 적어 수정할 수 있습니다.
              </p>
            </div>

            {/* 추천 역할 칩 */}
            {modalSuggestedRoles.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[11.5px] font-bold text-[#6B7684]">
                  빠른 추천 역할 선택
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {modalSuggestedRoles.map((chip) => {
                    const selected = cellCustomLabel.trim() === chip;
                    const matchedRole = tfRoles.find((r) => r.name === chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          setCellCustomLabel(chip);
                          if (matchedRole) {
                            setCellRoleId(matchedRole.id);
                            setCellIsTfLead(
                              Boolean(matchedRole.capabilities.canManageEventTasks)
                            );
                          }
                        }}
                        className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[12px] font-bold transition ${
                          selected
                            ? 'bg-[#191F28] text-white'
                            : 'border border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#3182F6] hover:text-[#1B64DA]'
                        }`}
                      >
                        {selected && <Check className="h-3 w-3 shrink-0" />}
                        <span>{chip}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TF장 관리 권한 분리 체크박스 */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 transition hover:border-[#BFDBFE] hover:bg-[#F5F9FF]">
              <input
                type="checkbox"
                checked={cellIsTfLead}
                onChange={(e) => setCellIsTfLead(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#3182F6]"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[13px] font-extrabold text-[#191F28]">
                  <Crown className="h-3.5 w-3.5 text-[#3182F6]" aria-hidden="true" />
                  <span>TF장(행사 관리) 권한 부여</span>
                </p>
                <p className="text-ko-wrap mt-0.5 text-[11.5px] leading-relaxed text-[#6B7684]">
                  역할명과 무관하게 체크 시 해당 행사의 업무 스텝 편집, 드라이브 권한 관리, TF 알림 발송 권한이 부여됩니다.
                </p>
              </div>
            </label>
          </div>
        )}
      </TdsModal>
    </div>
  );
};
