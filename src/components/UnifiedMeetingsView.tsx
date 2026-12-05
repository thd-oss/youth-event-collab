import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  FileText,
  FolderKanban,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileItem,
  EventItem,
  FiscalTerm,
  MeetingActionItem,
  MeetingNote,
  Member,
} from '../types/domain';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import {
  canManageEventTasks,
  getMemberEffectiveCapabilities,
} from '../utils/permissions';
import { getEventOperationMode } from '../utils/planTagEngine';
import { getMemberTermTfEvents } from '../utils/scheduleEngine';
import { compareIsoDates, formatKoreanShortDate } from '../utils/temporalBridge';
import { MeetingNotesPanel } from './MeetingNotesPanel';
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
  onConvertMeetingActionToTask?: (
    noteId: string,
    actionItem: MeetingActionItem
  ) => void;
  onOpenTask?: (taskId: string) => void;
  onUploadAudioToDrive?: (params: {
    eventId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onSelectEvent: (eventId: string) => void;
  onOpenTfRoster: () => void;
  onToast: (message: string) => void;
}

export const UnifiedMeetingsView: React.FC<UnifiedMeetingsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onConvertMeetingActionToTask,
  onOpenTask,
  onUploadAudioToDrive,
  onSelectEvent,
  onOpenTfRoster,
  onToast,
}) => {
  const [activeMeetingTab, setActiveMeetingTab] =
    useState<UnifiedMeetingTab>('monthly');
  // TF 회의록은 기본적으로 내가 참여한 TF만 먼저 필터링
  const [tfFilter, setTfFilter] = useState<TfEventScopeFilter>('mine');
  const [selectedTfEventId, setSelectedTfEventId] = useState<string | null>(null);

  // 전역 미니 녹음 바에서 완료 시 해당 회의록 하위 탭(월례회 / TF 행사)으로 자동 전환
  useEffect(() => {
    const syncToDelivery = (delivery: PendingRecordedDelivery | null) => {
      if (!delivery?.context) return;
      if (delivery.context.scope === 'EVENT_TF' && delivery.context.eventId) {
        setActiveMeetingTab('tf');
        setTfFilter('all');
        setSelectedTfEventId(delivery.context.eventId);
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
  }, []);

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const canEditMonthly = caps.canManageAllEvents || caps.canManageTerm;

  const monthlyNoteCount = useMemo(
    () =>
      (snapshot.meetingNotes || []).filter(
        (n) => n.termId === activeTerm.id && n.scope === 'MONTHLY'
      ).length,
    [snapshot.meetingNotes, activeTerm.id]
  );

  const tfNoteCountByEventId = useMemo(() => {
    const map = new Map<string, number>();
    (snapshot.meetingNotes || []).forEach((n) => {
      if (n.termId === activeTerm.id && n.scope === 'EVENT_TF' && n.eventId) {
        map.set(n.eventId, (map.get(n.eventId) || 0) + 1);
      }
    });
    return map;
  }, [snapshot.meetingNotes, activeTerm.id]);

  const myTfEntries = useMemo(
    () => getMemberTermTfEvents(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
  const myTfEventIdSet = useMemo(
    () => new Set(myTfEntries.map((x) => x.event.id)),
    [myTfEntries]
  );

  const allTfEvents = useMemo(
    () =>
      snapshot.events
        .filter(
          (e) => e.termId === activeTerm.id && getEventOperationMode(e) === 'TF_LED'
        )
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const myTfEvents = useMemo(
    () => allTfEvents.filter((e) => myTfEventIdSet.has(e.id)),
    [allTfEvents, myTfEventIdSet]
  );

  const visibleTfEvents: EventItem[] =
    tfFilter === 'mine' ? myTfEvents : allTfEvents;

  const visibleTfNoteTotal = useMemo(
    () =>
      visibleTfEvents.reduce(
        (sum, evt) => sum + (tfNoteCountByEventId.get(evt.id) || 0),
        0
      ),
    [visibleTfEvents, tfNoteCountByEventId]
  );

  const myTfNoteTotal = useMemo(
    () =>
      myTfEvents.reduce(
        (sum, evt) => sum + (tfNoteCountByEventId.get(evt.id) || 0),
        0
      ),
    [myTfEvents, tfNoteCountByEventId]
  );

  const allTfNoteTotal = useMemo(
    () =>
      allTfEvents.reduce(
        (sum, evt) => sum + (tfNoteCountByEventId.get(evt.id) || 0),
        0
      ),
    [allTfEvents, tfNoteCountByEventId]
  );

  // 선택된 TF 행사가 현재 필터 목록에 없으면 첫 번째 행사(회의록 있는 행사 우선)로 자동 선택
  useEffect(() => {
    if (visibleTfEvents.length === 0) {
      setSelectedTfEventId(null);
      return;
    }
    if (
      selectedTfEventId &&
      visibleTfEvents.some((e) => e.id === selectedTfEventId)
    ) {
      return;
    }
    const firstWithNotes = visibleTfEvents.find(
      (e) => (tfNoteCountByEventId.get(e.id) || 0) > 0
    );
    setSelectedTfEventId((firstWithNotes || visibleTfEvents[0]).id);
  }, [visibleTfEvents, selectedTfEventId, tfNoteCountByEventId]);

  const selectedTfEvent = useMemo(
    () => visibleTfEvents.find((e) => e.id === selectedTfEventId) || null,
    [visibleTfEvents, selectedTfEventId]
  );

  const canEditSelectedTf = useMemo(() => {
    if (!selectedTfEvent) return false;
    const isTaskManager = canManageEventTasks(
      snapshot,
      activeTerm.id,
      selectedTfEvent.id,
      currentMember.id
    );
    const isAssigned = myTfEventIdSet.has(selectedTfEvent.id);
    return isTaskManager || isAssigned;
  }, [snapshot, activeTerm.id, selectedTfEvent, currentMember.id, myTfEventIdSet]);

  return (
    <div className="space-y-2.5 md:space-y-4">
      {/* 상단 2원화 전환 헤더: 월례회 | TF 회의록 */}
      <section className="space-y-3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-[18px] font-extrabold tracking-tight text-[#191F28] md:text-[20px]">
              회의록
            </h2>
            <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#6B7684]">
              {activeTerm.name}
            </span>
          </div>

          <div className="w-full sm:w-auto sm:min-w-[260px]">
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
                  label: 'TF 회의록',
                  icon: <FolderKanban className="h-3.5 w-3.5" />,
                  count: tfFilter === 'mine' ? myTfNoteTotal : allTfNoteTotal,
                },
              ]}
            />
          </div>
        </div>

        {/* TF 회의록 전용 필터 바: 내 참여 TF(기본) ⇄ 전체 TF + 행사 선택 칩 */}
        {activeMeetingTab === 'tf' && (
          <div className="space-y-2.5 border-t border-[#F2F4F6] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="TF 회의록 범위 필터"
                className="inline-flex items-center gap-1 rounded-xl bg-[#F2F4F6] p-1 text-[12px] font-bold"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tfFilter === 'mine'}
                  onClick={() => setTfFilter('mine')}
                  className={`rounded-lg px-2.5 py-1 whitespace-nowrap transition tabular-nums ${
                    tfFilter === 'mine'
                      ? 'bg-white text-[#1B64DA] shadow-2xs'
                      : 'text-[#6B7684] hover:text-[#191F28]'
                  }`}
                >
                  내 참여 TF ({myTfEvents.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tfFilter === 'all'}
                  onClick={() => setTfFilter('all')}
                  className={`rounded-lg px-2.5 py-1 whitespace-nowrap transition tabular-nums ${
                    tfFilter === 'all'
                      ? 'bg-white text-[#191F28] shadow-2xs'
                      : 'text-[#6B7684] hover:text-[#191F28]'
                  }`}
                >
                  전체 TF ({allTfEvents.length})
                </button>
              </div>

              {selectedTfEvent && (
                <button
                  type="button"
                  onClick={() => onSelectEvent(selectedTfEvent.id)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#EEF5FF]"
                >
                  <span>행사 작업실</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </button>
              )}
            </div>

            {visibleTfEvents.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {visibleTfEvents.map((evt) => {
                  const selected = selectedTfEvent?.id === evt.id;
                  const noteCnt = tfNoteCountByEventId.get(evt.id) || 0;
                  const isMine = myTfEventIdSet.has(evt.id);

                  return (
                    <button
                      key={evt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedTfEventId(evt.id)}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-bold transition ${
                        selected
                          ? 'bg-[#191F28] text-white shadow-2xs'
                          : 'border border-[#E5E8EB] bg-[#FAFBFD] text-[#333D4B] hover:border-[#3182F6] hover:bg-white'
                      }`}
                    >
                      {tfFilter === 'all' && isMine && (
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            selected ? 'bg-[#60A5FA]' : 'bg-[#3182F6]'
                          }`}
                        />
                      )}
                      <span className="truncate">{evt.title}</span>
                      <span
                        className={`shrink-0 whitespace-nowrap text-[11px] tabular-nums ${
                          selected ? 'text-white/75' : 'text-[#8B95A1]'
                        }`}
                      >
                        {noteCnt}건
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 본문 영역: 월례회 vs 선택한 TF 행사의 회의록 패널 */}
      {activeMeetingTab === 'monthly' ? (
        <MeetingNotesPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          scope="MONTHLY"
          canEdit={canEditMonthly}
          onSaveNote={onSaveMeetingNote}
          onDeleteNote={onDeleteMeetingNote}
          onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
          onToast={onToast}
        />
      ) : visibleTfEvents.length === 0 ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={<Users className="h-5 w-5 text-[#3182F6]" />}
            title={
              tfFilter === 'mine'
                ? '참여 중인 TF가 아직 없어요'
                : '등록된 TF 행사가 없습니다'
            }
            action={
              tfFilter === 'mine' && allTfEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setTfFilter('all')}
                  className="whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  전체 TF 회의록 보기 ({allTfEvents.length})
                </button>
              ) : undefined
            }
            secondaryAction={
              tfFilter === 'mine' ? (
                <button
                  type="button"
                  onClick={onOpenTfRoster}
                  className="whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[13px] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                >
                  TF 지원하기
                </button>
              ) : undefined
            }
          />
        </div>
      ) : selectedTfEvent ? (
        <div className="space-y-2 md:space-y-3">
          {/* 선택된 TF 행사 컨텍스트 요약 스트립 */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAFBFD] px-4 py-2.5 text-[12px] text-[#4E5968] md:rounded-2xl md:border md:border-[#E5E8EB]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate font-extrabold text-[#191F28]">
                {selectedTfEvent.title}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[#6B7684] tabular-nums">
                <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {formatKoreanShortDate(selectedTfEvent.startDate).replace(
                    /\s*\(.+\)/,
                    ''
                  )}
                </span>
              </span>
              {myTfEventIdSet.has(selectedTfEvent.id) && (
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                  내 참여 TF
                </span>
              )}
            </div>
            <span className="shrink-0 whitespace-nowrap font-semibold text-[#6B7684] tabular-nums">
              {visibleTfNoteTotal > 0
                ? `${tfFilter === 'mine' ? '내 TF' : '전체 TF'} 회의록 ${visibleTfNoteTotal}건`
                : '회의록 작성 가능'}
            </span>
          </div>

          <MeetingNotesPanel
            key={selectedTfEvent.id}
            snapshot={snapshot}
            activeTerm={activeTerm}
            currentMember={currentMember}
            scope="EVENT_TF"
            event={selectedTfEvent}
            canEdit={canEditSelectedTf}
            onSaveNote={onSaveMeetingNote}
            onDeleteNote={onDeleteMeetingNote}
            onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
            onConvertActionToTask={onConvertMeetingActionToTask}
            onOpenTask={onOpenTask}
            onUploadAudioToDrive={onUploadAudioToDrive}
            onToast={onToast}
          />
        </div>
      ) : null}
    </div>
  );
};
