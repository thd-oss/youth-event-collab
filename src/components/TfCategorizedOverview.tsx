import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Copy,
  Crown,
  FolderKanban,
  Layers,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  EventCategory,
  EventItem,
  FiscalTerm,
  Member,
} from '../types/domain';
import {
  getAssignmentRoleLabel,
  isAssignmentTfLead,
} from '../utils/permissions';
import {
  EVENT_CATEGORY_LIST,
  EVENT_CATEGORY_META,
  hasEventLeadOrExecOwner,
} from '../utils/planTagEngine';
import {
  compareIsoDates,
  formatDDayLabel,
  formatKoreanShortDate,
  getYearMonthOf,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  EmptyStateCard,
  ExpandableMemberChipItem,
  ExpandableMemberChips,
  ResponsiveTabStrip,
  RolePill,
} from './UiPrimitives';

export type TfCategorizationMode = 'quarter' | 'category' | 'staffing';

interface TfGroupBucket {
  id: string;
  label: string;
  sublabel?: string;
  colorToken: ColorToken;
  events: EventItem[];
}

interface TfCategorizedOverviewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canManageAllEvents: boolean;
  onEditAssignment: (eventId: string, memberId: string) => void;
  onOpenAddMember: (eventId: string) => void;
  onSelectEvent?: (eventId: string) => void;
  onToast?: (message: string) => void;
}

const QUARTER_LABELS: Record<number, { label: string; sublabel: string; colorToken: ColorToken }> = {
  1: { label: '1분기', sublabel: '1~3월', colorToken: 'blue' },
  2: { label: '2분기', sublabel: '4~6월', colorToken: 'emerald' },
  3: { label: '3분기', sublabel: '7~9월', colorToken: 'orange' },
  4: { label: '4분기', sublabel: '10~12월', colorToken: 'violet' },
};

function getEventQuarter(startDate: string): number {
  const { month } = getYearMonthOf(startDate);
  return Math.min(4, Math.max(1, Math.ceil(month / 3)));
}

function getStaffingBucketKey(
  snapshot: AppSnapshot,
  activeTermId: string,
  evt: EventItem
): 'missing_lead' | 'recruiting' | 'assigned' {
  const hasLead = hasEventLeadOrExecOwner(snapshot, activeTermId, evt);
  if (!hasLead) return 'missing_lead';
  const assigns = snapshot.tfAssignments.filter((a) => a.eventId === evt.id);
  const isFull =
    typeof evt.advisoryTfCapacity === 'number' &&
    evt.advisoryTfCapacity > 0 &&
    assigns.length >= evt.advisoryTfCapacity;
  if (evt.isRecruitingTf && !isFull) return 'recruiting';
  return 'assigned';
}

export const TfCategorizedOverview: React.FC<TfCategorizedOverviewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canManageAllEvents,
  onEditAssignment,
  onOpenAddMember,
  onSelectEvent,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const [groupBy, setGroupBy] = useState<TfCategorizationMode>('staffing');
  const [searchQuery, setSearchQuery] = useState('');

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return termEvents;
    return termEvents.filter((evt) => {
      const assigns = snapshot.tfAssignments.filter((a) => a.eventId === evt.id);
      const memberTexts = assigns
        .map((a) => {
          const m = memberById.get(a.memberId);
          return `${m?.name || ''} ${getAssignmentRoleLabel(snapshot, a)}`;
        })
        .join(' ');
      const hay = `${evt.title} ${evt.location || ''} ${memberTexts}`.toLowerCase();
      return hay.includes(q);
    });
  }, [termEvents, searchQuery, snapshot, memberById]);

  const groups: TfGroupBucket[] = useMemo(() => {
    if (groupBy === 'quarter') {
      return [1, 2, 3, 4]
        .map((q) => {
          const meta = QUARTER_LABELS[q];
          return {
            id: `q-${q}`,
            label: meta.label,
            sublabel: meta.sublabel,
            colorToken: meta.colorToken,
            events: filteredEvents.filter((e) => getEventQuarter(e.startDate) === q),
          };
        })
        .filter((g) => g.events.length > 0);
    }

    if (groupBy === 'category') {
      return EVENT_CATEGORY_LIST.map((cat: EventCategory) => {
        const meta = EVENT_CATEGORY_META[cat];
        return {
          id: `cat-${cat}`,
          label: meta.label,
          colorToken: meta.colorToken,
          events: filteredEvents.filter(
            (e) => (e.planMeta?.category || 'ETC') === cat
          ),
        };
      }).filter((g) => g.events.length > 0);
    }

    // staffing: 충원 상태별
    const buckets: Array<{
      id: 'missing_lead' | 'recruiting' | 'assigned';
      label: string;
      sublabel: string;
      colorToken: ColorToken;
    }> = [
      {
        id: 'missing_lead',
        label: '담당 · 리더 필요',
        sublabel: '우선 배정 필요',
        colorToken: 'rose',
      },
      {
        id: 'recruiting',
        label: 'TF 모집 중',
        sublabel: '추가 자원 가능',
        colorToken: 'blue',
      },
      {
        id: 'assigned',
        label: '담당 구성 완료',
        sublabel: '배정 완료',
        colorToken: 'emerald',
      },
    ];

    return buckets
      .map((b) => ({
        ...b,
        events: filteredEvents.filter(
          (e) => getStaffingBucketKey(snapshot, activeTerm.id, e) === b.id
        ),
      }))
      .filter((g) => g.events.length > 0);
  }, [groupBy, filteredEvents, snapshot, activeTerm.id]);

  const handleCopyKakaoOverview = async () => {
    const modeLabel =
      groupBy === 'quarter'
        ? '분기별'
        : groupBy === 'category'
        ? '사역 분류별'
        : '충원 상태별';

    const lines: string[] = [
      `📋 [${activeTerm.name}] 행사별 담당 멤버 현황 (${modeLabel})`,
      '',
    ];

    groups.forEach((group) => {
      lines.push(`■ ${group.label} (${group.events.length}건)`);
      group.events.forEach((evt) => {
        const dateStr = formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '');
        const assigns = snapshot.tfAssignments
          .filter((a) => a.eventId === evt.id)
          .sort((a, b) => Number(isAssignmentTfLead(snapshot, b)) - Number(isAssignmentTfLead(snapshot, a)));

        const membersText =
          assigns.length === 0
            ? '미배정'
            : assigns
                .map((a) => {
                  const m = memberById.get(a.memberId);
                  if (!m) return null;
                  const roleLabel = getAssignmentRoleLabel(snapshot, a);
                  const leadMark = isAssignmentTfLead(snapshot, a) ? '👑' : '';
                  return `${leadMark}${m.name}(${roleLabel})`;
                })
                .filter(Boolean)
                .join(', ');
        lines.push(`• ${evt.title} (${dateStr}, ${assigns.length}명): ${membersText}`);
      });
      lines.push('');
    });

    try {
      await navigator.clipboard.writeText(lines.join('\n').trim());
      onToast?.('행사별 담당 멤버 현황을 클립보드에 복사했습니다.');
    } catch {
      onToast?.('클립보드 복사에 실패했습니다.');
    }
  };

  return (
    <div className="@container space-y-t5">
      {/* 상단 유목화 기준 전환 + 검색 + 카톡 복사 */}
      <section className="space-y-t3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-line md:p-t4">
        <div className="flex flex-col gap-t2 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-t2 text-[15px] font-extrabold text-ink-primary">
              <FolderKanban className="h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
              <span>행사별 담당 멤버</span>
            </h3>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyKakaoOverview()}
            className="inline-flex shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-bold text-ink-secondary transition hover:bg-surface-subtle"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>요약 복사</span>
          </button>
        </div>

        <div className="flex flex-col gap-t2 @min-[580px]:flex-row @min-[580px]:items-center @min-[580px]:justify-between">
          <div className="w-full @min-[580px]:w-auto">
            <ResponsiveTabStrip
              variant="pill"
              fitContent
              ariaLabel="TF 유목화 기준 선택"
              value={groupBy}
              onChange={setGroupBy}
              items={[
                { id: 'staffing', label: '충원 상태' },
                { id: 'quarter', label: '분기' },
                { id: 'category', label: '분류' },
              ]}
            />
          </div>

          <div className="relative w-full @min-[580px]:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
            />
            <input
              type="text"
              aria-label="행사명·참여자·역할 검색"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="검색"
              className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-8 pl-8 text-[12.5px] text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-ink-subtle hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 유목화 그룹 카드 리스트 */}
      {groups.length === 0 ? (
        <div className="bg-white p-t4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={<Layers className="h-5 w-5 text-brand-primary" />}
            title="일치하는 행사가 없습니다"
            action={
              searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-bold text-white"
                >
                  검색 초기화
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-t5">
          {groups.map((group) => {
            const groupPal = COLOR_PALETTE[group.colorToken] || COLOR_PALETTE.blue;
            const totalParticipants = group.events.reduce(
              (acc, evt) =>
                acc + snapshot.tfAssignments.filter((a) => a.eventId === evt.id).length,
              0
            );

            return (
              <section
                key={group.id}
                className="space-y-t3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-line md:p-t4"
              >
                {/* 그룹 헤더 */}
                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <div className="flex flex-wrap items-center gap-t2">
                    <span
                      className="inline-flex items-center gap-t1 rounded-full px-3 py-1 text-[12.5px] font-extrabold"
                      style={{
                        backgroundColor: groupPal.softBg,
                        color: groupPal.text,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: groupPal.dot }}
                      />
                      <span>{group.label}</span>
                    </span>
                    {group.sublabel && (
                      <span className="text-[12px] font-medium text-ink-subtle">
                        {group.sublabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-t2 text-[12px] font-bold text-ink-muted tabular-nums">
                    <span>행사 {group.events.length}건</span>
                    <span aria-hidden="true" className="text-line-strong">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-t1 text-ink-primary">
                      <Users className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
                      <span>배정 {totalParticipants}명</span>
                    </span>
                  </div>
                </div>

                {/* 그룹 내 행사 카드 그리드 */}
                <div className="grid grid-cols-1 gap-t3 @min-[640px]:grid-cols-2">
                  {group.events.map((evt) => {
                    const assigns = snapshot.tfAssignments
                      .filter((a) => a.eventId === evt.id)
                      .sort(
                        (a, b) =>
                          Number(isAssignmentTfLead(snapshot, b)) -
                          Number(isAssignmentTfLead(snapshot, a))
                      );
                    const hasLead = hasEventLeadOrExecOwner(snapshot, activeTerm.id, evt);
                    const isMyJoined = assigns.some((a) => a.memberId === currentMember.id);
                    const catMeta =
                      EVENT_CATEGORY_META[evt.planMeta?.category || 'ETC'] ||
                      EVENT_CATEGORY_META.ETC;

                    return (
                      <article
                        key={evt.id}
                        className="flex min-w-0 flex-col justify-between gap-t3 rounded-2xl border border-line bg-surface-subtle p-t3 transition hover:border-line-strong hover:bg-white"
                      >
                        <div className="space-y-t2">
                          <div className="flex items-start justify-between gap-t2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-t2">
                                <RolePill
                                  label={catMeta.label}
                                  colorToken={catMeta.colorToken}
                                />
                                {evt.isRecruitingTf && (
                                  <RolePill label="모집중" colorToken="blue" />
                                )}
                                <span className="text-[11.5px] font-semibold text-ink-muted tabular-nums">
                                  {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}{' '}
                                  · {formatDDayLabel(evt.startDate, today)}
                                </span>
                              </div>
                              <div className="mt-t2 flex items-center gap-t1">
                                {onSelectEvent ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectEvent(evt.id)}
                                    className="group inline-flex min-w-0 items-center gap-t1 text-left"
                                  >
                                    <span className="text-ko-wrap truncate text-[15px] font-extrabold text-ink-primary group-hover:text-brand-primary">
                                      {evt.title}
                                    </span>
                                    <ArrowUpRight
                                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle group-hover:text-brand-primary"
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : (
                                  <h4 className="text-ko-wrap text-[15px] font-extrabold text-ink-primary">
                                    {evt.title}
                                  </h4>
                                )}
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-col items-end gap-t1 tabular-nums">
                              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-ink-secondary ring-1 ring-line">
                                {assigns.length}명
                                {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                              </span>
                              {!hasLead && (
                                <span className="rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10.5px] font-bold text-[#C81E2B]">
                                  {assigns.length === 0 ? '담당 미정' : '리더 필요'}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* 담당 멤버 칩 목록 (최대 2명 + 겹침 넛지 '외 n인' + 터치 팬아웃) */}
                          <div className="pt-0.5">
                            <ExpandableMemberChips
                              emptyText="배정 인원 없음"
                              size="xs"
                              items={assigns
                                .map((a): ExpandableMemberChipItem | null => {
                                  const m = memberById.get(a.memberId);
                                  if (!m) return null;
                                  const isLead = isAssignmentTfLead(snapshot, a);
                                  const roleLabel = getAssignmentRoleLabel(snapshot, a);
                                  const isMe = m.id === currentMember.id;
                                  const canEditChip = canManageAllEvents || isMe;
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
                                    title: canEditChip ? '역할 수정' : undefined,
                                    onClick: canEditChip
                                      ? () => onEditAssignment(evt.id, m.id)
                                      : undefined,
                                  };
                                })
                                .filter(
                                  (item): item is ExpandableMemberChipItem =>
                                    item !== null
                                )}
                            />
                          </div>
                        </div>

                        {/* 하단 빠른 액션 */}
                        {(canManageAllEvents || (!isMyJoined && evt.isRecruitingTf)) && (
                          <div className="flex items-center justify-end gap-t2 border-t border-surface-recessed pt-2.5">
                            {canManageAllEvents ? (
                              <button
                                type="button"
                                onClick={() => onOpenAddMember(evt.id)}
                                className="inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-brand-primary ring-1 ring-brand-border transition hover:bg-brand-soft"
                              >
                                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>담당 추가·역할 배정</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onEditAssignment(evt.id, currentMember.id)}
                                className="inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-brand-primary px-3 py-1 text-[11.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                              >
                                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>이 TF 자원하기</span>
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
