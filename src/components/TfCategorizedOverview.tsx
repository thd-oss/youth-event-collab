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
  generateEventTags,
  getEventModeColorToken,
  getEventOperationMode,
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
  evt: EventItem
): 'missing_lead' | 'recruiting' | 'full' | 'exec_only' {
  if (getEventOperationMode(evt) === 'EXEC_ONLY') return 'exec_only';
  const assigns = snapshot.tfAssignments.filter((a) => a.eventId === evt.id);
  const hasLead = assigns.some((a) => isAssignmentTfLead(snapshot, a));
  if (!hasLead) return 'missing_lead';
  const isFull =
    typeof evt.advisoryTfCapacity === 'number' &&
    evt.advisoryTfCapacity > 0 &&
    assigns.length >= evt.advisoryTfCapacity;
  return isFull ? 'full' : 'recruiting';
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
      id: 'missing_lead' | 'recruiting' | 'full' | 'exec_only';
      label: string;
      sublabel: string;
      colorToken: ColorToken;
    }> = [
      {
        id: 'missing_lead',
        label: 'TF장 미정 (우선 배정)',
        sublabel: 'TF장 지정 필요',
        colorToken: 'rose',
      },
      {
        id: 'recruiting',
        label: '인원 모집 중',
        sublabel: '추가 자원 가능',
        colorToken: 'blue',
      },
      {
        id: 'full',
        label: '충원 완료',
        sublabel: '권장 인원 달성',
        colorToken: 'emerald',
      },
      {
        id: 'exec_only',
        label: '임원 직접 주관',
        sublabel: '별도 TF 미모집',
        colorToken: 'violet',
      },
    ];

    return buckets
      .map((b) => ({
        ...b,
        events: filteredEvents.filter(
          (e) => getStaffingBucketKey(snapshot, e) === b.id
        ),
      }))
      .filter((g) => g.events.length > 0);
  }, [groupBy, filteredEvents, snapshot]);

  const handleCopyKakaoOverview = async () => {
    const modeLabel =
      groupBy === 'quarter'
        ? '분기별'
        : groupBy === 'category'
        ? '사역 분류별'
        : '충원 상태별';

    const lines: string[] = [
      `📋 [${activeTerm.name}] TF별 참여자 현황 (${modeLabel})`,
      '',
    ];

    groups.forEach((group) => {
      lines.push(`■ ${group.label} (${group.events.length}건)`);
      group.events.forEach((evt) => {
        const mode = getEventOperationMode(evt);
        const dateStr = formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '');
        if (mode === 'EXEC_ONLY') {
          lines.push(`• ${evt.title} (${dateStr}) — 임원 직접 주관`);
          return;
        }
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
      onToast?.('유목화된 TF별 참여자 현황을 클립보드에 복사했습니다.');
    } catch {
      onToast?.('클립보드 복사에 실패했습니다.');
    }
  };

  return (
    <div className="@container space-y-3 md:space-y-4">
      {/* 상단 유목화 기준 전환 + 검색 + 카톡 복사 */}
      <section className="space-y-3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
        <div className="flex flex-col gap-2.5 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 text-[15px] font-extrabold text-[#191F28]">
              <FolderKanban className="h-4 w-4 shrink-0 text-[#3182F6]" aria-hidden="true" />
              <span>TF별 참여자 한눈에 보기</span>
            </h3>
            <p className="mt-0.5 text-[12px] text-[#6B7684]">
              원하는 기준으로 유목화해 TF 편성 현황을 점검하고, 참여자 칩을 눌러 역할을 바로 수정하세요.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyKakaoOverview()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
          >
            <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>카톡 요약 복사</span>
          </button>
        </div>

        <div className="flex flex-col gap-2.5 @min-[580px]:flex-row @min-[580px]:items-center @min-[580px]:justify-between">
          <div className="w-full @min-[580px]:w-auto">
            <ResponsiveTabStrip
              variant="pill"
              fitContent
              ariaLabel="TF 유목화 기준 선택"
              value={groupBy}
              onChange={setGroupBy}
              items={[
                { id: 'staffing', label: '충원 상태별' },
                { id: 'quarter', label: '분기별' },
                { id: 'category', label: '사역 분류별' },
              ]}
            />
          </div>

          <div className="relative w-full @min-[580px]:w-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
            />
            <input
              type="text"
              aria-label="행사명·참여자·역할 검색"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="행사명 · 이름 · 역할 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-8 pl-8 text-[12.5px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-[#8B95A1] hover:text-[#191F28]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 유목화 그룹 카드 리스트 */}
      {groups.length === 0 ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={<Layers className="h-5 w-5 text-[#3182F6]" />}
            title="조건에 일치하는 TF 행사가 없습니다"
            description="검색어를 지우거나 다른 유목화 기준을 선택해 보세요."
            action={
              searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-bold text-white"
                >
                  검색 초기화
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-3 md:space-y-4">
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
                className="space-y-2.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5"
              >
                {/* 그룹 헤더 */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-extrabold"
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
                      <span className="text-[12px] font-medium text-[#8B95A1]">
                        {group.sublabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[12px] font-bold text-[#6B7684] tabular-nums">
                    <span>행사 {group.events.length}건</span>
                    <span aria-hidden="true" className="text-[#D1D6DB]">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#191F28]">
                      <Users className="h-3.5 w-3.5 text-[#3182F6]" aria-hidden="true" />
                      <span>배정 {totalParticipants}명</span>
                    </span>
                  </div>
                </div>

                {/* 그룹 내 행사 카드 그리드 */}
                <div className="grid grid-cols-1 gap-2.5 @min-[640px]:grid-cols-2">
                  {group.events.map((evt) => {
                    const mode = getEventOperationMode(evt);
                    const assigns = snapshot.tfAssignments
                      .filter((a) => a.eventId === evt.id)
                      .sort(
                        (a, b) =>
                          Number(isAssignmentTfLead(snapshot, b)) -
                          Number(isAssignmentTfLead(snapshot, a))
                      );
                    const hasLead = assigns.some((a) => isAssignmentTfLead(snapshot, a));
                    const isMyJoined = assigns.some((a) => a.memberId === currentMember.id);
                    const catMeta =
                      EVENT_CATEGORY_META[evt.planMeta?.category || 'ETC'] ||
                      EVENT_CATEGORY_META.ETC;

                    return (
                      <article
                        key={evt.id}
                        className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 transition hover:border-[#C9CFD6] hover:bg-white"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <RolePill
                                  label={catMeta.label}
                                  colorToken={catMeta.colorToken}
                                />
                                <span className="text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                                  {formatKoreanShortDate(evt.startDate).replace(/\s*\(.+\)/, '')}{' '}
                                  · {formatDDayLabel(evt.startDate, today)}
                                </span>
                              </div>
                              <div className="mt-1.5 flex items-center gap-1">
                                {onSelectEvent ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectEvent(evt.id)}
                                    className="group inline-flex min-w-0 items-center gap-1 text-left"
                                  >
                                    <span className="text-ko-wrap truncate text-[15px] font-extrabold text-[#191F28] group-hover:text-[#1B64DA]">
                                      {evt.title}
                                    </span>
                                    <ArrowUpRight
                                      className="h-3.5 w-3.5 shrink-0 text-[#8B95A1] group-hover:text-[#1B64DA]"
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : (
                                  <h4 className="text-ko-wrap text-[15px] font-extrabold text-[#191F28]">
                                    {evt.title}
                                  </h4>
                                )}
                              </div>
                            </div>

                            {mode === 'TF_LED' ? (
                              <div className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
                                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#333D4B] ring-1 ring-[#E5E8EB]">
                                  {assigns.length}명
                                  {evt.advisoryTfCapacity ? `/${evt.advisoryTfCapacity}` : ''}
                                </span>
                                {!hasLead && (
                                  <span className="rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10.5px] font-bold text-[#C81E2B]">
                                    TF장 미정
                                  </span>
                                )}
                              </div>
                            ) : (
                              <RolePill
                                label="임원 주관"
                                colorToken={getEventModeColorToken(evt)}
                                prefixDot
                              />
                            )}
                          </div>

                          {/* 참여자 칩 목록 */}
                          {mode === 'TF_LED' ? (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {assigns.length === 0 ? (
                                <span className="inline-flex items-center rounded-full border border-dashed border-[#D1D6DB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#8B95A1]">
                                  아직 배정된 TF 인원이 없습니다
                                </span>
                              ) : (
                                assigns.map((a) => {
                                  const m = memberById.get(a.memberId);
                                  if (!m) return null;
                                  const isLead = isAssignmentTfLead(snapshot, a);
                                  const roleLabel = getAssignmentRoleLabel(snapshot, a);
                                  const isMe = m.id === currentMember.id;
                                  const canEditChip = canManageAllEvents || isMe;

                                  return (
                                    <button
                                      key={a.id}
                                      type="button"
                                      disabled={!canEditChip}
                                      onClick={() => onEditAssignment(evt.id, m.id)}
                                      title={
                                        canEditChip
                                          ? '클릭하여 역할 수정 또는 배정 해제'
                                          : undefined
                                      }
                                      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                                        isLead
                                          ? 'bg-[#EEF5FF] text-[#1B64DA] ring-1 ring-[#BFDBFE] hover:bg-[#DCEBFF]'
                                          : isMe
                                          ? 'bg-[#E6F9F1] text-[#007A52] ring-1 ring-[#A7F3D0] hover:bg-[#D1FAE5]'
                                          : 'bg-white text-[#333D4B] ring-1 ring-[#E5E8EB] hover:ring-[#3182F6]'
                                      } disabled:cursor-default disabled:hover:ring-[#E5E8EB]`}
                                    >
                                      {isLead && (
                                        <Crown
                                          className="h-3 w-3 shrink-0 text-[#1B64DA]"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span className="font-bold">{m.name}</span>
                                      <span className="opacity-75">· {roleLabel}</span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {generateEventTags(snapshot, activeTerm.id, evt)
                                .filter((t) => t.kind === 'exec_lead')
                                .map((tag) => (
                                  <span
                                    key={tag.id}
                                    className="rounded-full bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5B21B6] ring-1 ring-[#DDD6FE]"
                                  >
                                    {tag.plainText.replace('_', ' ')}
                                  </span>
                                ))}
                            </div>
                          )}
                        </div>

                        {/* 하단 빠른 액션 */}
                        {mode === 'TF_LED' && (canManageAllEvents || (!isMyJoined && evt.isRecruitingTf)) && (
                          <div className="flex items-center justify-end gap-1.5 border-t border-[#ECEFF2] pt-2.5">
                            {canManageAllEvents ? (
                              <button
                                type="button"
                                onClick={() => onOpenAddMember(evt.id)}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA] ring-1 ring-[#BFDBFE] transition hover:bg-[#EEF5FF]"
                              >
                                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>인원 추가·역할 배정</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onEditAssignment(evt.id, currentMember.id)}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#3182F6] px-3 py-1 text-[11.5px] font-bold text-white transition hover:bg-[#1B64DA]"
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
