import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  FileText,
  FolderKanban,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  FiscalTerm,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  Member,
  SendMeetingActionToWorkspaceParams,
} from '../types/domain';
import {
  CreateMeetingDocumentResult,
  DriveBackedMeetingAudioItem,
} from '../repositories/FileHubAdapter';
import {
  canEditMonthlyMeetings,
  canViewEventContent,
} from '../utils/permissions';
import { getEventColorToken } from '../utils/planTagEngine';
import { getMemberTermTfEvents } from '../utils/scheduleEngine';
import {
  compareIsoDates,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { MeetingDraftPrefill, MeetingNotesPanel } from './MeetingNotesPanel';
import {
  buildDefaultMonthlyEventOpinions,
  formatYearMonthKey,
  resolveDefaultMonthlyMeetingYearMonth,
} from './MeetingEventOpinionsEditor';
import { MonthlyMeetingBriefingCard } from './MonthlyMeetingBriefingCard';
import type { WorkspaceSubTab } from './WorkspaceCompactHeader';
import { TdsModal } from './TdsModal';
import {
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
} from './UiPrimitives';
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
  onUploadMeetingAudioToDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
    file: File;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<MeetingAudioAttachment | null>;
  onListMeetingAudioFromDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
  }) => Promise<DriveBackedMeetingAudioItem[]>;
  /** 월례회·TF 회의록의 할 일을 작업실 업무 또는 기존 업무 체크목록으로 바로 보내기 */
  onSendMeetingActionToWorkspace?: (
    params: SendMeetingActionToWorkspaceParams
  ) => void;
  /** 연결된 업무를 작업실에서 바로 열기 */
  onOpenTask?: (taskId: string, eventId?: string) => void;
  /** 행사 작업실의 특정 서브탭(기본 'tasks', TF 회의록 클릭 시 'meetings')으로 진입 */
  onSelectEvent: (eventId: string, subTab?: WorkspaceSubTab) => void;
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
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onSendMeetingActionToWorkspace,
  onOpenTask,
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
  const [isMonthlyEditing, setIsMonthlyEditing] = useState(false);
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

  const accessibleTermEvents = useMemo(
    () =>
      termEvents.filter((evt) =>
        canViewEventContent(snapshot, activeTerm.id, evt.id, currentMember.id)
      ),
    [termEvents, snapshot, activeTerm.id, currentMember.id]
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
            Boolean(
              n.eventId &&
                eventMap.has(n.eventId) &&
                canViewEventContent(
                  snapshot,
                  activeTerm.id,
                  n.eventId,
                  currentMember.id
                )
            )
        )
        .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate)),
    [snapshot, activeTerm.id, eventMap, currentMember.id]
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
    const defaultYm = resolveDefaultMonthlyMeetingYearMonth(activeTerm, today);
    const monthKey = formatYearMonthKey(defaultYm.year, defaultYm.month);
    setMonthlyDraft({
      nonce: Date.now(),
      title: `${defaultYm.year}년 ${defaultYm.month}월 정기 월례회 회의록`,
      monthKey,
      meetingDate: today,
      eventOpinions: buildDefaultMonthlyEventOpinions(
        snapshot,
        activeTerm,
        monthKey
      ),
      etcAgendas: [],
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

  const headerPrimaryAction =
    activeMeetingTab === 'monthly' && canEditMonthly ? (
      <button
        type="button"
        onClick={handleQuickCreateMonthly}
        className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-1.5 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" />
        <span>작성</span>
      </button>
    ) : activeMeetingTab === 'tf' && accessibleTermEvents.length > 0 ? (
      <button
        type="button"
        onClick={handleQuickCreateTfNote}
        className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-1.5 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" />
        <span>작성</span>
      </button>
    ) : undefined;

  return (
    <div className="space-y-t5">
      {/* Zone 1 (Chrome): 캔버스 일체형 상단 헤더 + 2탭 전환 + 단일 Primary CTA */}
      <PageHeaderChrome
        title="회의록"
        tabs={
          <div className="w-full sm:w-auto sm:min-w-[240px]">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="회의록 분류 전환"
              value={activeMeetingTab}
              onChange={setActiveMeetingTab}
              items={[
                {
                  id: 'monthly',
                  label: '월례회',
                  icon: <FileText className="h-3.5 w-3.5" />,
                  count: monthlyNoteCount,
                },
                {
                  id: 'tf',
                  label: 'TF',
                  icon: <FolderKanban className="h-3.5 w-3.5" />,
                  count: allTfNotes.length,
                },
              ]}
            />
          </div>
        }
        action={headerPrimaryAction}
      />

      {activeMeetingTab === 'monthly' ? (
        <div className="space-y-t5">
          {!isMonthlyEditing && (
            <MonthlyMeetingBriefingCard
              snapshot={snapshot}
              activeTerm={activeTerm}
              canEditMonthly={canEditMonthly}
              onSelectEvent={(evtId) => onSelectEvent(evtId, 'tasks')}
              onDraftMonthlyNote={(draft) =>
                setMonthlyDraft({ ...draft, nonce: Date.now() })
              }
            />
          )}

          <MeetingNotesPanel
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            scope="MONTHLY"
            canEdit={canEditMonthly}
            onSaveNote={onSaveMeetingNote}
            onDeleteNote={onDeleteMeetingNote}
            onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
            onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
            onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
            onSendActionToWorkspace={onSendMeetingActionToWorkspace}
            onOpenTask={onOpenTask}
            externalDraftRequest={monthlyDraft}
            hideHeaderCreateActions
            onEditingChange={setIsMonthlyEditing}
            onToast={onToast}
          />
        </div>
      ) : (
        /* TF 회의록 모아보기: 캔버스 컨트롤 레일 + 순백 문서 피드 */
        <div className="space-y-t5">
          <div className="flex flex-wrap items-center justify-between gap-t2 px-0.5">
            <div
              role="tablist"
              aria-label="TF 회의록 범위"
              className="inline-flex items-center gap-t1 rounded-xl bg-line/90 p-1 text-[12px] font-bold ring-1 ring-inset ring-line-strong/70"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tfFilter === 'mine'}
                onClick={() => setTfFilter('mine')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                  tfFilter === 'mine'
                    ? 'bg-white text-brand-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                내 TF {myTfNotes.length}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tfFilter === 'all'}
                onClick={() => setTfFilter('all')}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 tabular-nums transition ${
                  tfFilter === 'all'
                    ? 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                전체 {allTfNotes.length}
              </button>
            </div>

            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
              />
              <input
                type="text"
                value={tfQuery}
                onChange={(e) => setTfQuery(e.target.value)}
                aria-label="TF 회의록 검색"
                placeholder="검색"
                className="w-full rounded-xl border border-line-strong bg-white py-2 pr-3 pl-8 text-[12.5px] text-ink-primary outline-none transition focus:border-brand-primary"
              />
            </div>
          </div>

          <ContentZone variant="action">
            {filteredTfNotes.length === 0 ? (
              <EmptyStateCard
                compact
                icon={<Users className="h-5 w-5 text-brand-primary" />}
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
                      className="whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                    >
                      전체 TF 회의록 보기 ({allTfNotes.length})
                    </button>
                  ) : myTfEntries.length === 0 ? (
                    <button
                      type="button"
                      onClick={onOpenTfApply}
                      className="whitespace-nowrap rounded-xl border border-line bg-white px-4 py-2 text-[12.5px] font-bold text-ink-secondary transition hover:bg-surface-subtle"
                    >
                      TF 신청하기
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="divide-y divide-surface-recessed">
                {filteredTfNotes.map((note) => {
                  const evt = note.eventId ? eventMap.get(note.eventId) : undefined;
                  const palette = evt
                    ? COLOR_PALETTE[getEventColorToken(evt)] || COLOR_PALETTE.blue
                    : COLOR_PALETTE.slate;
                  const authorName = memberNameById.get(note.authorMemberId);

                  return (
                    <button
                      key={note.id}
                      type="button"
                      onClick={() =>
                        note.eventId && onSelectEvent(note.eventId, 'meetings')
                      }
                      className="group block w-full py-3.5 text-left transition first:pt-1 last:pb-1 hover:bg-surface-subtle md:-mx-2 md:w-[calc(100%+1rem)] md:rounded-2xl md:px-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-t2">
                        {evt && (
                          <span
                            className="inline-flex items-center gap-t1 rounded-md px-2 py-0.5 text-[11px] font-bold"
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
                        <span className="type-meta inline-flex shrink-0 items-center gap-t1">
                          <Calendar className="h-3 w-3 shrink-0" />
                          <span>{formatKoreanShortDate(note.meetingDate)}</span>
                          {authorName && <span>· {authorName}</span>}
                        </span>
                      </div>

                      <div className="mt-t2 flex items-start justify-between gap-t2">
                        <p className="type-item-title text-ko-wrap min-w-0 flex-1 group-hover:text-brand-primary">
                          {note.title}
                        </p>
                        <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle group-hover:text-brand-primary" />
                      </div>

                      {note.summary.trim() && (
                        <p className="type-prose text-ko-wrap mt-t1 line-clamp-2 text-[12.5px] text-ink-muted">
                          {note.summary}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </ContentZone>
        </div>
      )}

      {/* TF 회의록 작성할 행사 선택 모달 (작성 정본인 개별 행사 작업실 > TF 회의록으로 이동) */}
      <TdsModal
        open={tfEventPickerOpen}
        onClose={() => setTfEventPickerOpen(false)}
        title="TF 회의록을 작성할 행사 선택"
      >
        <div className="space-y-t3">
          {myTfEntries.length > 0 && (
            <div className="space-y-t2">
              <p className="text-[12px] font-bold text-brand-primary">내 참여 행사 TF</p>
              <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl bg-brand-soft shadow-tile">
                {myTfEntries.map(({ event }) => (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => {
                      setTfEventPickerOpen(false);
                      onSelectEvent(event.id, 'meetings');
                    }}
                    className="flex w-full items-center justify-between gap-t2 px-3.5 py-3 text-left transition hover:bg-[#EAF3FF]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-bold text-ink-primary">
                        {event.title}
                      </p>
                      <p className="text-[11.5px] text-ink-muted tabular-nums">
                        {formatKoreanShortDate(event.startDate)}
                      </p>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-brand-primary" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-t2">
            <p className="text-[12px] font-bold text-ink-muted">전체 행사</p>
            <div className="scrollable-panel max-h-64 divide-y divide-surface-canvas overflow-y-auto rounded-2xl bg-white shadow-tile">
              {accessibleTermEvents.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => {
                    setTfEventPickerOpen(false);
                    onSelectEvent(evt.id, 'meetings');
                  }}
                  className="flex w-full items-center justify-between gap-t2 px-3.5 py-2.5 text-left transition hover:bg-surface-subtle"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-ink-primary">
                      {evt.title}
                    </p>
                    <p className="text-[11.5px] text-ink-subtle tabular-nums">
                      {formatKoreanShortDate(evt.startDate)}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-ink-subtle" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </TdsModal>
    </div>
  );
};
