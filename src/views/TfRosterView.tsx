import React, { useId, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Crown,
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
  getEventColorToken,
  hasEventLeadOrExecOwner,
} from '../utils/planTagEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import {
  EmptyStateCard,
  ExpandableMemberChipItem,
  ExpandableMemberChips,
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
}) => {
  const today = todayPlainDateIso();
  const tableCaptionId = useId();
  const roleInputId = useId();
  const memberSelectId = useId();

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const [viewMode, setViewMode] = useState<'volunteer' | 'matrix'>('volunteer');
  const effectiveViewMode: 'volunteer' | 'matrix' = caps.canManageAllEvents
    ? viewMode
    : 'volunteer';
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

  const myTfEvents = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const myTfEventIdSet = useMemo(
    () => new Set(myTfEvents.map((item) => item.event.id)),
    [myTfEvents]
  );

  // 자원 신청 보드에는 모집 중인 행사 또는 내가 이미 참여 중인 행사만 표시
  const volunteerEvents = useMemo(
    () =>
      termEvents.filter(
        (e) => e.isRecruitingTf || myTfEventIdSet.has(e.id)
      ),
    [termEvents, myTfEventIdSet]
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
    const missingLeadEvents = termEvents.filter(
      (evt) => !hasEventLeadOrExecOwner(snapshot, activeTerm.id, evt)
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
    termEvents,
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
    <div className="@container space-y-t5">
      {/* 통합 1줄 요약 + 임원 전용 [신청 | 배정표] 전환 레일 (중복 제목·KPI 4카드·TF별 보기 삭제) */}
      <section className="flex flex-wrap items-center justify-between gap-t2 px-4 py-1 md:px-0.5 md:py-0">
        <div className="flex flex-wrap items-center gap-t2 text-[12.5px] tabular-nums">
          <span
            className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-full px-2.5 py-1 font-bold ${
              myTfEvents.length >= activeTerm.advisoryTfCount
                ? 'bg-[#E9F9F1] text-[#007A52]'
                : 'bg-white text-ink-primary ring-1 ring-line'
            }`}
          >
            내 참여 {myTfEvents.length}/{activeTerm.advisoryTfCount}
          </span>

          {caps.canManageAllEvents && rosterStats.zeroCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setViewMode('matrix');
                setMemberFilter((prev) => (prev === 'zero' ? 'all' : 'zero'));
              }}
              className="whitespace-nowrap rounded-full bg-[#FFF7ED] px-2.5 py-1 text-[12px] font-semibold text-[#B45309] transition hover:bg-[#FFEDD5]"
            >
              미참여 {rosterStats.zeroCount}명
            </button>
          )}

          {caps.canManageAllEvents && rosterStats.missingLeadEvents > 0 && (
            <span className="whitespace-nowrap rounded-full bg-[#FFF0F1] px-2.5 py-1 text-[12px] font-semibold text-[#C81E2B]">
              TF장 미정 {rosterStats.missingLeadEvents}
            </span>
          )}
        </div>

        {caps.canManageAllEvents && (
          <div
            role="tablist"
            aria-label="TF 보기 전환"
            className="inline-flex shrink-0 items-center rounded-xl bg-line/90 p-0.5 text-[12px] font-bold ring-1 ring-inset ring-line-strong/70"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'volunteer'}
              onClick={() => setViewMode('volunteer')}
              className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition ${
                effectiveViewMode === 'volunteer'
                  ? 'bg-white text-ink-primary shadow-2xs'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              <HandHeart className="h-3.5 w-3.5 shrink-0" />
              <span>신청</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewMode === 'matrix'}
              onClick={() => setViewMode('matrix')}
              className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition ${
                effectiveViewMode === 'matrix'
                  ? 'bg-white text-ink-primary shadow-2xs'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5 shrink-0" />
              <span>배정표</span>
            </button>
          </div>
        )}
      </section>

      {effectiveViewMode === 'volunteer' ? (
        volunteerEvents.length === 0 ? (
          <div className="bg-white p-t4 md:rounded-3xl md:border md:border-line">
            <EmptyStateCard
              compact
              icon={<HandHeart className="h-5 w-5 text-brand-primary" />}
              title="현재 열려 있는 TF 자원 모집 행사가 없어요"
            />
          </div>
        ) : (
        <div className="space-y-t5">
          {/* 모바일: 풀블리드 ListRow 자원 목록 (모집 열림 또는 내 참여 행사) */}
          <section className="divide-y divide-surface-canvas bg-white md:hidden">
            {volunteerEvents.map((evt) => {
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
              const hasLead = hasEventLeadOrExecOwner(snapshot, activeTerm.id, evt);
              const pal =
                COLOR_PALETTE[getEventColorToken(evt)] || COLOR_PALETTE.blue;
              const mobileChipItems: ExpandableMemberChipItem[] = eventMembers
                .map((a): ExpandableMemberChipItem | null => {
                  const m = snapshot.members.find((x) => x.id === a.memberId);
                  if (!m) return null;
                  const isMe = m.id === currentMember.id;
                  const isLead = isAssignmentTfLead(snapshot, a);
                  const roleLabel = getAssignmentRoleLabel(snapshot, a);
                  return {
                    id: a.id,
                    label: m.name,
                    sublabel: roleLabel,
                    tone: isLead ? 'lead' : isMe ? 'me' : 'default',
                    leadingIcon: isLead ? (
                      <Crown
                        className="h-3 w-3 shrink-0 text-brand-primary"
                        aria-hidden="true"
                      />
                    ) : undefined,
                  };
                })
                .filter((it): it is ExpandableMemberChipItem => it !== null);

              return (
                <div
                  key={evt.id}
                  className="flex items-start justify-between gap-t3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-t2">
                      <span
                        aria-hidden="true"
                        className="mt-t2 h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: pal.dot }}
                      />
                      {onSelectEvent ? (
                        <button
                          type="button"
                          onClick={() => onSelectEvent(evt.id)}
                          className="group inline-flex min-w-0 items-center gap-t1 text-left touch-manipulation"
                        >
                          <h3 className="text-ko-wrap line-clamp-2 min-w-0 text-[15px] font-bold leading-snug text-ink-primary group-active:text-brand-primary">
                            {evt.title}
                          </h3>
                          <ChevronRight
                            aria-hidden="true"
                            className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-brand-primary"
                          />
                        </button>
                      ) : (
                        <h3 className="text-ko-wrap line-clamp-2 min-w-0 text-[15px] font-bold leading-snug text-ink-primary">
                          {evt.title}
                        </h3>
                      )}
                    </div>
                    <div className="mt-t1 flex flex-wrap items-center gap-x-t2 gap-y-0.5 text-[12px] text-ink-muted tabular-nums">
                      <span className="shrink-0 whitespace-nowrap">
                        {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}
                      </span>
                      <span aria-hidden="true" className="text-line-strong">
                        ·
                      </span>
                      <span className="shrink-0 whitespace-nowrap font-semibold text-ink-secondary">
                        {formatDDayLabel(evt.startDate, today)}
                      </span>
                      <span aria-hidden="true" className="text-line-strong">
                        ·
                      </span>
                      <span className="shrink-0 whitespace-nowrap">
                        {eventMembers.length}명
                        {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                      </span>
                      {!hasLead && (
                        <>
                          <span aria-hidden="true" className="text-line-strong">
                            ·
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-semibold text-[#C81E2B]">
                            TF장 필요
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-t2">
                      <ExpandableMemberChips
                        items={mobileChipItems}
                        emptyText="모집 중"
                        size="xs"
                        surface="white"
                      />
                    </div>
                  </div>

                  {myAssignment ? (
                    <button
                      type="button"
                      onClick={() => openRoleEditorModal(evt.id, currentMember.id)}
                      className="inline-flex max-w-[8.5rem] shrink-0 items-center gap-t1 truncate whitespace-nowrap rounded-xl bg-[#EAF8F2] px-3 py-2 text-[12px] font-bold text-[#007A52] transition active:bg-[#D5F2E6]"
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
                      className={`shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-[12.5px] font-bold transition ${
                        evt.isRecruitingTf
                          ? 'bg-[#EBF3FE] text-brand-primary active:bg-[#DCEAFE]'
                          : 'bg-surface-canvas text-ink-subtle active:bg-line'
                      }`}
                    >
                      {evt.isRecruitingTf ? '자원하기' : '마감'}
                    </button>
                  )}
                </div>
              );
            })}
          </section>

          {/* 데스크톱: 리더십 직접 자원 카드 뷰 (자유 역할 입력 + 추천 칩 + TF장 체크) */}
          <div className="hidden gap-t3 md:grid md:grid-cols-1 @min-[620px]:grid-cols-2">
            {volunteerEvents.map((evt) => {
              const eventMembers = snapshot.tfAssignments.filter(
                (a) => a.eventId === evt.id
              );
              const myAssignment = eventMembers.find(
                (a) => a.memberId === currentMember.id
              );
              const hasLead = hasEventLeadOrExecOwner(snapshot, activeTerm.id, evt);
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
                  className="@container flex min-w-0 flex-col justify-between rounded-3xl border border-line bg-white p-t4 transition hover:border-line-strong"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-t2">
                      <RolePill
                        label={`${formatKoreanShortDate(evt.startDate)} · ${formatDDayLabel(
                          evt.startDate,
                          today
                        )}`}
                        colorToken={getEventColorToken(evt)}
                        prefixDot
                      />
                      <div className="flex shrink-0 flex-wrap items-center gap-t2 whitespace-nowrap text-[11.5px] font-bold tabular-nums">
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
                        <span className="text-ink-muted">
                          {eventMembers.length}명
                          {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                        </span>
                      </div>
                    </div>

                    {onSelectEvent ? (
                      <button
                        type="button"
                        onClick={() => onSelectEvent(evt.id)}
                        className="group mt-t3 inline-flex max-w-full items-center gap-t1 text-left"
                      >
                        <h3 className="text-ko-wrap text-[16px] font-extrabold tracking-tight text-ink-primary transition-colors group-hover:text-brand-primary">
                          {evt.title}
                        </h3>
                        <ChevronRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-brand-primary"
                        />
                      </button>
                    ) : (
                      <h3 className="text-ko-wrap mt-t3 text-[16px] font-extrabold tracking-tight text-ink-primary">
                        {evt.title}
                      </h3>
                    )}
                    {evt.description && (
                      <p className="text-ko-wrap mt-t1 line-clamp-2 text-[12.5px] leading-relaxed text-ink-muted">
                        {evt.description}
                      </p>
                    )}

                    {/* 현재 참여자 칩 (전역 2+겹침 '외 n인' 네임칩 적용) */}
                    <div className="mt-t3">
                      <ExpandableMemberChips
                        emptyText="모집 중"
                        size="xs"
                        items={eventMembers
                          .map((a): ExpandableMemberChipItem | null => {
                            const m = snapshot.members.find((x) => x.id === a.memberId);
                            if (!m) return null;
                            const isMe = m.id === currentMember.id;
                            const isLead = isAssignmentTfLead(snapshot, a);
                            const roleLabel = getAssignmentRoleLabel(snapshot, a);
                            const canClick = caps.canManageAllEvents || isMe;
                            return {
                              id: a.id,
                              label: m.name,
                              sublabel: roleLabel,
                              tone: isLead ? 'lead' : isMe ? 'me' : 'default',
                              leadingIcon: isLead ? (
                                <Crown
                                  className="h-3 w-3 shrink-0 text-brand-primary"
                                  aria-hidden="true"
                                />
                              ) : undefined,
                              title: canClick ? '역할 수정' : undefined,
                              onClick: canClick
                                ? () => openRoleEditorModal(evt.id, m.id)
                                : undefined,
                            };
                          })
                          .filter(
                            (it): it is ExpandableMemberChipItem => it !== null
                          )}
                      />
                    </div>
                  </div>

                  {/* 자유 역할 입력 + 추천 칩 + TF장 체크박스 + 자원/수정 액션 */}
                  <div className="mt-t4 space-y-t3 border-t border-surface-canvas pt-3.5">
                    {suggestedRoles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-t1">
                        <span className="mr-0.5 text-[10.5px] font-semibold text-ink-subtle">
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
                                  ? 'bg-ink-primary text-white'
                                  : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                              }`}
                            >
                              {chip}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-col gap-t2 @min-[340px]:flex-row @min-[340px]:items-center">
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
                        className="min-h-[38px] w-full min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-1.5 text-[12.5px] font-semibold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none"
                      />

                      <label className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-surface-subtle px-2.5 text-[12px] font-bold text-ink-secondary">
                        <input
                          type="checkbox"
                          checked={currentIsLead}
                          onChange={(e) =>
                            setDraftLeadByEvent((prev) => ({
                              ...prev,
                              [evt.id]: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded accent-brand-primary"
                        />
                        <span>TF장</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-t2">
                      {myAssignment ? (
                        <>
                          {hasUnsavedChange && (
                            <button
                              type="button"
                              onClick={commitVolunteerRole}
                              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                            >
                              <Check className="h-4 w-4 shrink-0" />
                              <span>역할 변경 저장</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveTf(evt.id, currentMember.id)}
                            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-[#FFEBEE] px-3.5 py-1.5 text-[12.5px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC]"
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
                          className={`inline-flex min-h-[38px] w-full items-center justify-center gap-t1 whitespace-nowrap rounded-xl px-4 py-1.5 text-[12.5px] font-bold transition disabled:opacity-60 ${
                            evt.isRecruitingTf
                              ? 'bg-[#EBF3FE] text-brand-primary hover:bg-brand-primary hover:text-white'
                              : 'bg-surface-canvas text-ink-muted hover:bg-line'
                          }`}
                        >
                          {evt.isRecruitingTf && <Check className="h-4 w-4 shrink-0" />}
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

        </div>
        )
      ) : (
        /* 임원 전용 전체 매칭 매트릭스 테이블 */
        <section className="bg-white px-4 py-4 md:rounded-3xl md:border md:border-line md:p-t4">
          <div className="mb-t3 flex flex-col gap-t2 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between">
            <h3
              id={tableCaptionId}
              className="text-ko-wrap min-w-0 text-[15px] font-extrabold text-ink-primary"
            >
              TF 배정표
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
            className="matrix-table-wrapper border border-line"
          >
            <table className="matrix-table text-left text-[13px]">
              <caption className="sr-only">
                청년부 리더십별 행사 TF 배정 및 참여 현황 매트릭스
              </caption>
              <thead>
                <tr className="bg-surface-subtle text-[12px] font-bold text-ink-secondary">
                  <th
                    scope="col"
                    className="w-[104px] min-w-[104px] max-w-[112px] whitespace-nowrap border-b border-r border-line bg-surface-subtle px-2 py-2.5 sm:w-[176px] sm:min-w-[176px] sm:max-w-none sm:px-4 sm:py-3"
                  >
                    <span className="sm:hidden">리더</span>
                    <span className="hidden sm:inline">리더십 · 참여 수</span>
                  </th>
                  {termEvents.map((evt) => {
                    const evtAssigns = snapshot.tfAssignments.filter(
                      (a) => a.eventId === evt.id
                    );
                    const hasLead = hasEventLeadOrExecOwner(
                      snapshot,
                      activeTerm.id,
                      evt
                    );
                    return (
                      <th
                        key={evt.id}
                        scope="col"
                        className="min-w-[124px] border-b border-r border-line bg-surface-subtle px-2.5 py-2.5 last:border-r-0 sm:min-w-[152px] sm:px-3.5 sm:py-3"
                      >
                        <div
                          title={evt.title}
                          className="max-w-[116px] truncate text-[12.5px] font-bold text-ink-primary sm:max-w-[148px]"
                        >
                          {evt.title}
                        </div>
                        <div className="mt-t1 flex items-center justify-between gap-t2 whitespace-nowrap text-[11px] font-medium text-ink-subtle tabular-nums">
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
                            <span>{hasLead ? '확정' : '미정'}</span>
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
                      : 'bg-surface-canvas text-ink-secondary';

                  return (
                    <tr
                      key={member.id}
                      className={`hover:bg-surface-subtle/60 ${
                        !canEditRow ? 'opacity-75' : ''
                      }`}
                    >
                      <th
                        scope="row"
                        className={`w-[104px] min-w-[104px] max-w-[112px] border-b border-r border-line px-2 py-2.5 font-normal sm:w-[176px] sm:min-w-[176px] sm:max-w-none sm:px-4 sm:py-3 ${
                          isMe
                            ? 'border-l-[3px] border-l-brand-primary bg-brand-soft'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-t1 sm:gap-t2">
                          <div className="flex min-w-0 items-center gap-t2">
                            <span className="hidden shrink-0 sm:inline-flex">
                              <MemberAvatar
                                name={member.name}
                                colorToken={member.avatarColor}
                                size="xs"
                              />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-t1">
                                <span className="shrink-0 whitespace-nowrap text-[12px] font-bold text-ink-primary sm:text-[13px]">
                                  {member.name}
                                </span>
                                {isMe && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-brand-primary px-1 py-0.2 text-[9px] font-bold text-white">
                                    나
                                  </span>
                                )}
                              </div>
                              {standingRoles.length > 0 && (
                                <div className="truncate text-[10px] text-ink-muted sm:text-[11px]">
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

                      {termEvents.map((evt) => {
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
                            className="border-b border-r border-surface-canvas px-2 py-2 last:border-r-0 sm:px-3 sm:py-2.5"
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
                                  ? 'bg-surface-subtle hover:ring-2 hover:ring-brand-primary/30'
                                  : canEditRow
                                  ? 'border border-dashed border-line-strong text-ink-subtle hover:border-brand-primary hover:bg-brand-soft hover:text-brand-primary'
                                  : 'border border-dashed border-surface-canvas text-line-strong'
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
                <span className="truncate font-semibold text-ink-secondary">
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
                  className="whitespace-nowrap rounded-xl bg-brand-primary px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-50"
                >
                  저장하기
                </button>
              }
            />
          ) : undefined
        }
      >
        {editCell && (
          <div className="space-y-t4">
            {/* 관리자가 유목화 보드에서 "+ 인원 추가"로 열었을 때 멤버 선택 */}
            {!editCell.memberId && (
              <div>
                <label
                  htmlFor={memberSelectId}
                  className="mb-t2 block text-[12px] font-bold text-ink-secondary"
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
                  className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[13px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none"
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
                className="mb-t2 block text-[12px] font-bold text-ink-secondary"
              >
                담당 역할
              </label>
              <input
                id={roleInputId}
                type="text"
                value={cellCustomLabel}
                onChange={(e) => setCellCustomLabel(e.target.value)}
                placeholder="역할 입력"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[13.5px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none"
              />
            </div>

            {/* 추천 역할 칩 */}
            {modalSuggestedRoles.length > 0 && (
              <div className="space-y-t2">
                <span className="block text-[11.5px] font-bold text-ink-muted">
                  추천 역할
                </span>
                <div className="flex flex-wrap gap-t2">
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
                        className={`inline-flex items-center gap-t1 rounded-xl px-3 py-1.5 text-[12px] font-bold transition ${
                          selected
                            ? 'bg-ink-primary text-white'
                            : 'border border-line bg-white text-ink-secondary hover:border-brand-primary hover:text-brand-primary'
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
            <label className="flex cursor-pointer items-start gap-t2 rounded-2xl border border-line bg-surface-subtle p-3.5 transition hover:border-brand-border hover:bg-brand-soft">
              <input
                type="checkbox"
                checked={cellIsTfLead}
                onChange={(e) => setCellIsTfLead(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-brand-primary"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-t1 text-[13px] font-extrabold text-ink-primary">
                  <Crown className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                  <span>TF장 권한</span>
                </p>
              </div>
            </label>
          </div>
        )}
      </TdsModal>
    </div>
  );
};
