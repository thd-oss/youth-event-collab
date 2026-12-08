import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  FileText,
  FolderKanban,
  Mic,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  MeetingNote,
  Member,
} from '../types/domain';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import { canEditMonthlyMeetings } from '../utils/permissions';
import { getEventModeColorToken } from '../utils/planTagEngine';
import { getMemberTermTfEvents } from '../utils/scheduleEngine';
import {
  compareIsoDates,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { MeetingDraftPrefill, MeetingNotesPanel } from './MeetingNotesPanel';
import { buildDefaultMonthlyEventOpinions } from './MeetingEventOpinionsEditor';
import { MonthlyMeetingBriefingCard } from './MonthlyMeetingBriefingCard';
import { TdsModal } from './TdsModal';
import { EmptyStateCard, ResponsiveTabStrip } from './UiPrimitives';
import {
  MEETING_RECORDING_READY_EVENT,
  meetingRecorderController,
  PendingRecordedDelivery,
} from '../utils/meetingAudioRecorder';

type UnifiedMeetingTab = 'monthly' | 'tf';
type TfEventScopeFilter = 'mine' | 'all';

interface UnifiedMeetingsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onSaveMeetingNote: (note: MeetingNote) => void;
  onDeleteMeetingNote: (noteId: string) => void;
  onCreateMeetingDocOnDrive?: (
    note: MeetingNote,
    htmlContent: string,
    fileName: string
  ) => Promise<CreateMeetingDocumentResult | null>;
  /** 행사 작업실의 특정 서브탭(기본 'tasks', TF 회의록 클릭 시 'meetings')으로 진입 */
  onSelectEvent: (
    eventId: string,
    subTab?: 'tasks' | 'meetings' | 'files' | 'members'
  ) => void;
  onOpenTfApply: () => void;
  onToast: (message: string) => void;
}

/**
 * IA v2.1 1차 탭 '회의록'.
 * - 상단 헤더에 단일 Primary CTA('+ 월례회 작성' / '+ TF 회의록 작성') 고정.
 * - 월례회 작성 권한: 임원단 전체 + 교역자 + 부장집사 (canEditMonthlyMeetings 정본).
 * - [월례회 · 브리핑]: 행사별 의견 + 기타 논의사항 구조화 작성 & 브리핑 보드.
 * - [TF 회의록 모아보기]: 크로스 행사 열람·검색 피드 + 작성 시 행사 선택 → 작업실 정본 직행.
 */
export const UnifiedMeetingsView: React.FC<UnifiedMeetingsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onSelectEvent,
  onOpenTfApply,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const [activeMeetingTab, setActiveMeetingTab] =
    useState<UnifiedMeetingTab>('monthly');
  const [tfFilter, setTfFilter] = useState<TfEventScopeFilter>('mine');
  const [tfQuery, setTfQuery] = useState('');
  const [monthlyDraft, setMonthlyDraft] = useState<MeetingDraftPrefill | null>(
    null
  );
  const [openMonthlyAiNonce, setOpenMonthlyAiNonce] = useState(0);
  const [tfEventPickerOpen, setTfEventPickerOpen] = useState(false);

  // 전역 미니 녹음 바 완료 시 해당 맥락으로 자동 전환
  useEffect(() => {
    const syncToDelivery = (delivery: PendingRecordedDelivery | null) => {
      if (!delivery?.context) return;
      if (delivery.context.scope === 'EVENT_TF' && delivery.context.eventId) {
        onSelectEvent(delivery.context.eventId, 'meetings');
      } else {
        setActiveMeetingTab('monthly');
      }
    };
    syncToDelivery(meetingRecorderController.peekPendingDelivery());
    const handler = (evt: Event) => {
      syncToDelivery((evt as CustomEvent<PendingRecordedDelivery>).detail);
    };
    window.addEventListener(MEETING_RECORDING_READY_EVENT, handler);
    return () => {
      window.removeEventListener(MEETING_RECORDING_READY_EVENT, handler);
    };
  }, [onSelectEvent]);

  const canEditMonthly = useMemo(
    () => canEditMonthlyMeetings(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const eventMap = useMemo(
    () => new Map(termEvents.map((e) => [e.id, e])),
    [termEvents]
  );

  const memberNameById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m.name])),
    [snapshot.members]
  );

  const monthlyNoteCount = useMemo(
    () =>
      (snapshot.meetingNotes || []).filter(
        (n) => n.termId === activeTerm.id && n.scope === 'MONTHLY'
      ).length,
    [snapshot.meetingNotes, activeTerm.id]
  );

  const myTfEntries = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
  const myTfEventIdSet = useMemo(
    () => new Set(myTfEntries.map((x) => x.event.id)),
    [myTfEntries]
  );

  const allTfNotes = useMemo(
    () =>
      (snapshot.meetingNotes || [])
        .filter(
          (n) =>
            n.termId === activeTerm.id &&
            n.scope === 'EVENT_TF' &&
            Boolean(n.eventId && eventMap.has(n.eventId))
        )
        .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate)),
    [snapshot.meetingNotes, activeTerm.id, eventMap]
  );

  const myTfNotes = useMemo(
    () =>
      allTfNotes.filter((n) => Boolean(n.eventId && myTfEventIdSet.has(n.eventId))),
    [allTfNotes, myTfEventIdSet]
  );

  const filteredTfNotes = useMemo(() => {
    const base = tfFilter === 'mine' ? myTfNotes : allTfNotes;
    const q = tfQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((note) => {
      const evtTitle = (note.eventId ? eventMap.get(note.eventId)?.title : '') || '';
      return (
        note.title.toLowerCase().includes(q) ||
        note.summary.toLowerCase().includes(q) ||
        evtTitle.toLowerCase().includes(q) ||
        note.agendaItems.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [tfFilter, myTfNotes, allTfNotes, tfQuery, eventMap]);

  const handleQuickCreateMonthly = () => {
    const monthNum = Number(today.slice(5, 7)) || 1;
    const yearNum = Number(today.slice(0, 4)) || new Date().getFullYear();
    setMonthlyDraft({
      nonce: Date.now(),
      title: `${yearNum}년 ${monthNum}월 정기 월례회 회의록`,
      meetingDate: today,
      eventOpinions: buildDefaultMonthlyEventOpinions(
        snapshot,
        activeTerm,
        today.slice(0, 7)
      ),
      etcNotes: '',
      body: '',
    });
  };

  const handleQuickCreateTfNote = () => {
    if (myTfEntries.length === 1) {
      onSelectEvent(myTfEntries[0].event.id, 'meetings');
      return;
    }
    setTfEventPickerOpen(true);
  };

  return (
    <div className="space-y-2.5 md:space-y-4">
      {/* 상단 헤더: 타이틀 + 명확한 단일 작성 CTA + 2탭 전환 */}
      <section className="space-y-3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[18px] font-extrabold tracking-tight text-[#191F28] md:text-[20px]">
              회의록
            </h2>
            <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684]">
              {activeTerm.name}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {activeMeetingTab === 'monthly' && canEditMonthly && (
              <>
                <button
                  type="button"
                  onClick={() => setOpenMonthlyAiNonce((n) => n + 1)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#F2F4F6]"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                  <span>AI 녹음</span>
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateMonthly}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>월례회 작성</span>
                </button>
              </>
            )}

            {activeMeetingTab === 'tf' && termEvents.length > 0 && (
              <button
                type="button"
                onClick={handleQuickCreateTfNote}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>TF 회의록 작성</span>
              </button>
            )}
          </div>
        </div>

        <ResponsiveTabStrip
          variant="segment"
          equalWidth
          ariaLabel="회의록 분류 전환"
          value={activeMeetingTab}
          onChange={setActiveMeetingTab}
          items={[
            {
              id: 'monthly',
              label: '월례회 · 브리핑',
              shortLabel: '월례회',
              icon: <FileText className="h-3.5 w-3.5" />,
              count: monthlyNoteCount,
            },
            {
              id: 'tf',
              label: 'TF 회의록 모아보기',
              shortLabel: 'TF 회의록',
              icon: <FolderKanban className="h-3.5 w-3.5" />,
              count: allTfNotes.length,
            },
          ]}
        />
      </section>

      {activeMeetingTab === 'monthly' ? (
        <div className="space-y-2.5 md:space-y-4">
          <MonthlyMeetingBriefingCard
            snapshot={snapshot}
            activeTerm={activeTerm}
            canEditMonthly={canEditMonthly}
            onSelectEvent={(evtId) => onSelectEvent(evtId, 'tasks')}
            onDraftMonthlyNote={(draft) =>
              setMonthlyDraft({ ...draft, nonce: Date.now() })
            }
          />

          <MeetingNotesPanel
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            scope="MONTHLY"
            canEdit={canEditMonthly}
            onSaveNote={onSaveMeetingNote}
            onDeleteNote={onDeleteMeetingNote}
            onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
            externalDraftRequest={monthlyDraft}
            externalOpenAiNonce={openMonthlyAiNonce}
            hideHeaderCreateActions
            onToast={onToast}
          />
        </div>
      ) : (
        /* TF 회의록 모아보기: 크로스 행사 열람·검색 전용 피드 */
        <section className="space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label="TF 회의록 범위"
              className="inline-flex items-center gap-1 rounded-xl bg-[#F2F4F6] p-1 text-[12px] font-bold"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tfFilter === 'mine'}
                onClick={() => setTfFilter('mine')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                  tfFilter === 'mine'
                    ? 'bg-white text-[#1B64DA] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                내 참여 TF ({myTfNotes.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tfFilter === 'all'}
                onClick={() => setTfFilter('all')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                  tfFilter === 'all'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                전체 TF ({allTfNotes.length})
              </button>
            </div>

            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
              />
              <input
                type="text"
                value={tfQuery}
                onChange={(e) => setTfQuery(e.target.value)}
                aria-label="TF 회의록 검색"
                placeholder="행사명·제목·안건 검색"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-3 pl-8 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          {filteredTfNotes.length === 0 ? (
            <EmptyStateCard
              compact
              icon={<Users className="h-5 w-5 text-[#3182F6]" />}
              title={
                tfQuery.trim()
                  ? '일치하는 TF 회의록이 없어요'
                  : tfFilter === 'mine'
                  ? '내 참여 TF 회의록이 아직 없어요'
                  : '등록된 TF 회의록이 없어요'
              }
              action={
                tfFilter === 'mine' && allTfNotes.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setTfFilter('all')}
                    className="whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                  >
                    전체 TF 회의록 보기 ({allTfNotes.length})
                  </button>
                ) : myTfEntries.length === 0 ? (
                  <button
                    type="button"
                    onClick={onOpenTfApply}
                    className="whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                  >
                    TF 신청하기
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-[#F2F4F6] md:space-y-2.5 md:divide-y-0">
              {filteredTfNotes.map((note) => {
                const evt = note.eventId ? eventMap.get(note.eventId) : undefined;
                const palette = evt
                  ? COLOR_PALETTE[getEventModeColorToken(evt)] || COLOR_PALETTE.blue
                  : COLOR_PALETTE.slate;
                const authorName = memberNameById.get(note.authorMemberId);

                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() =>
                      note.eventId && onSelectEvent(note.eventId, 'meetings')
                    }
                    className="group block w-full py-3 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white md:p-4 md:first:pt-4 md:last:pb-4 md:hover:border-[#3182F6] md:hover:bg-[#FAFBFD]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {evt && (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-bold"
                          style={{
                            backgroundColor: palette.softBg,
                            color: palette.text,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: palette.dot }}
                          />
                          <span className="max-w-[12rem] truncate">{evt.title}</span>
                        </span>
                      )}
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-[#8B95A1] tabular-nums">
                        <Calendar className="h-3 w-3 shrink-0" />
                        <span>{formatKoreanShortDate(note.meetingDate)}</span>
                        {authorName && <span>· {authorName}</span>}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-start justify-between gap-2">
                      <p className="text-ko-wrap min-w-0 flex-1 text-[14.5px] font-bold leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
                        {note.title}
                      </p>
                      <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-[#8B95A1] group-hover:text-[#3182F6]" />
                    </div>

                    {note.summary.trim() && (
                      <p className="text-ko-wrap mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-[#4E5968]">
                        {note.summary}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TF 회의록 작성할 행사 선택 모달 (작성 정본인 개별 행사 작업실 > TF 회의록으로 이동) */}
      <TdsModal
        open={tfEventPickerOpen}
        onClose={() => setTfEventPickerOpen(false)}
        title="TF 회의록을 작성할 행사 선택"
      >
        <div className="space-y-3">
          {myTfEntries.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[12px] font-bold text-[#1B64DA]">내 참여 행사 TF</p>
              <div className="divide-y divide-[#F2F4F6] overflow-hidden rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF]">
                {myTfEntries.map(({ event }) => (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => {
                      setTfEventPickerOpen(false);
                      onSelectEvent(event.id, 'meetings');
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-[#EAF3FF]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-bold text-[#191F28]">
                        {event.title}
                      </p>
                      <p className="text-[11.5px] text-[#6B7684] tabular-nums">
                        {formatKoreanShortDate(event.startDate)}
                      </p>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-[#3182F6]" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[12px] font-bold text-[#6B7684]">전체 행사</p>
            <div className="scrollable-panel max-h-64 divide-y divide-[#F2F4F6] overflow-y-auto rounded-2xl border border-[#E5E8EB] bg-white">
              {termEvents.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => {
                    setTfEventPickerOpen(false);
                    onSelectEvent(evt.id, 'meetings');
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-[#FAFBFD]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-[#191F28]">
                      {evt.title}
                    </p>
                    <p className="text-[11.5px] text-[#8B95A1] tabular-nums">
                      {formatKoreanShortDate(evt.startDate)}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[#8B95A1]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </TdsModal>
    </div>
  );
};
