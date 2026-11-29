import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Copy,
  Edit3,
  FileAudio,
  FileText,
  KeyRound,
  Loader2,
  MapPin,
  Mic,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileItem,
  EventItem,
  FiscalTerm,
  MeetingActionItem,
  MeetingNote,
  MeetingNoteScope,
  Member,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import { compareIsoDates, todayPlainDateIso } from '../utils/temporalBridge';
import {
  GEMINI_MEETING_MODEL,
  generateMeetingMinutesFromAudio,
  MeetingAiStage,
} from '../repositories/MeetingAiAdapter';
import { getSupabaseEnvConfig } from '../repositories/DataRepository';
import { formatFileSize } from '../utils/fileFormatters';
import { TdsModal } from './TdsModal';
import { EmptyStateCard, MemberAvatar, RolePill } from './UiPrimitives';

interface MeetingNotesPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  scope: MeetingNoteScope;
  /** scope === 'EVENT_TF'일 때 연결된 행사 */
  event?: EventItem;
  canEdit: boolean;
  onSaveNote: (note: MeetingNote) => void;
  onDeleteNote: (noteId: string) => void;
  /** TF 회의록 액션아이템을 1클릭으로 행사 작업실 업무 스텝에 등록 */
  onConvertActionToTask?: (noteId: string, actionItem: MeetingActionItem) => void;
  /** 이미 변환된 업무 스텝을 바로 열기 */
  onOpenTask?: (taskId: string) => void;
  /** TF 회의 녹음 파일을 행사 자료실(Google Drive)에도 함께 보관할 때 사용 */
  onUploadAudioToDrive?: (params: {
    eventId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onToast: (message: string) => void;
}

const AI_STAGE_STEPS: Array<{ key: MeetingAiStage; label: string }> = [
  { key: 'uploading', label: '녹음 파일 준비·업로드' },
  { key: 'analyzing', label: 'Gemini 4 Hydrogen 음성 분석' },
  { key: 'structuring', label: '안건·결정사항·할 일 구조화' },
];

function matchMemberIdsByNames(members: Member[], names: string[]): string[] {
  const matched = new Set<string>();
  names.forEach((raw) => {
    const clean = raw.trim();
    if (!clean) return;
    const exact = members.find((m) => m.name === clean);
    if (exact) {
      matched.add(exact.id);
      return;
    }
    const partial = members.find(
      (m) => clean.includes(m.name) || m.name.includes(clean)
    );
    if (partial) matched.add(partial.id);
  });
  return Array.from(matched);
}

function formatMeetingNoteForKakao(
  note: MeetingNote,
  members: Member[],
  eventTitle?: string
): string {
  const memberMap = new Map(members.map((m) => [m.id, m.name]));
  const attendees = note.attendeeMemberIds
    .map((id) => memberMap.get(id))
    .filter(Boolean)
    .join(', ');

  const lines: string[] = [
    `📋 ${note.title}`,
    `일시: ${note.meetingDate}${note.location ? ` · ${note.location}` : ''}`,
    ...(eventTitle ? [`행사: ${eventTitle}`] : []),
    ...(attendees ? [`참석: ${attendees}`] : []),
    '',
  ];

  if (note.summary.trim()) {
    lines.push('■ 핵심 요약', note.summary.trim(), '');
  }
  if (note.agendaItems.length > 0) {
    lines.push(
      '■ 주요 안건',
      ...note.agendaItems.map((a, i) => `${i + 1}. ${a}`),
      ''
    );
  }
  if (note.decisions.length > 0) {
    lines.push(
      '■ 결정사항',
      ...note.decisions.map((d) => `• ${d}`),
      ''
    );
  }
  if (note.actionItems.length > 0) {
    lines.push(
      '■ 후속 할 일',
      ...note.actionItems.map((item) => {
        const owner = item.ownerMemberId
          ? memberMap.get(item.ownerMemberId)
          : item.ownerNameHint;
        const suffix = [owner, item.dueDate].filter(Boolean).join(' · ');
        return `${item.done ? '✅' : '⬜'} ${item.text}${suffix ? ` (${suffix})` : ''}`;
      }),
      ''
    );
  }
  if (note.audioFileName) {
    lines.push(`🎙️ 녹음: ${note.audioFileName}`);
  }
  return lines.join('\n').trim();
}

export const MeetingNotesPanel: React.FC<MeetingNotesPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  scope,
  event,
  canEdit,
  onSaveNote,
  onDeleteNote,
  onConvertActionToTask,
  onOpenTask,
  onUploadAudioToDrive,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const isSupabaseConfigured = getSupabaseEnvConfig().isConfigured;

  const notes = useMemo(() => {
    return (snapshot.meetingNotes || [])
      .filter((n) => {
        if (n.termId !== activeTerm.id || n.scope !== scope) return false;
        if (scope === 'EVENT_TF') {
          return event ? n.eventId === event.id : false;
        }
        return true;
      })
      .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate));
  }, [snapshot.meetingNotes, activeTerm.id, scope, event]);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(
    () => notes[0]?.id || null
  );

  // 편집 모달 상태
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [fTitle, setFTitle] = useState('');
  const [fDate, setFDate] = useState(today);
  const [fLocation, setFLocation] = useState('');
  const [fAttendees, setFAttendees] = useState<string[]>([]);
  const [fSummary, setFSummary] = useState('');
  const [fAgendaText, setFAgendaText] = useState('');
  const [fDecisionsText, setFDecisionsText] = useState('');
  const [fBody, setFBody] = useState('');
  const [fActions, setFActions] = useState<MeetingActionItem[]>([]);
  const [fNewActionText, setFNewActionText] = useState('');
  const [fNewActionOwnerId, setFNewActionOwnerId] = useState('');
  const [fNewActionDue, setFNewActionDue] = useState('');
  const [fAudioFileName, setFAudioFileName] = useState<string | undefined>(undefined);
  const [fAudioDriveFileId, setFAudioDriveFileId] = useState<string | undefined>(
    undefined
  );
  const [fAudioFileUrl, setFAudioFileUrl] = useState<string | undefined>(undefined);
  const [fGeneratedByAi, setFGeneratedByAi] = useState(false);
  const [fAiModelUsed, setFAiModelUsed] = useState<string | undefined>(undefined);

  // 녹음 → AI 회의록 자동생성 모달 상태
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiAudioFile, setAiAudioFile] = useState<File | null>(null);
  const [aiMeetingDate, setAiMeetingDate] = useState(today);
  const [aiLocation, setAiLocation] = useState('');
  const [aiAttachToDrive, setAiAttachToDrive] = useState(true);
  const [aiShowTestKey, setAiShowTestKey] = useState(false);
  const [aiTempKey, setAiTempKey] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [aiStage, setAiStage] = useState<MeetingAiStage | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const defaultTfMemberIds = useMemo(() => {
    if (!event) return [];
    return Array.from(
      new Set(
        snapshot.tfAssignments
          .filter((a) => a.eventId === event.id)
          .map((a) => a.memberId)
      )
    );
  }, [snapshot.tfAssignments, event]);

  const standingExecMemberIds = useMemo(() => {
    return Array.from(
      new Set(
        snapshot.memberStandingRoles
          .filter((msr) => msr.termId === activeTerm.id)
          .map((msr) => msr.memberId)
      )
    );
  }, [snapshot.memberStandingRoles, activeTerm.id]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => {
      const hay = [
        n.title,
        n.meetingDate,
        n.location || '',
        n.summary,
        n.body,
        ...n.agendaItems,
        ...n.decisions,
        ...n.actionItems.map((a) => a.text),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [notes, searchQuery]);

  const effectiveExpandedId =
    expandedNoteId && filteredNotes.some((n) => n.id === expandedNoteId)
      ? expandedNoteId
      : filteredNotes[0]?.id || null;

  const openCreateManualModal = () => {
    const monthNum = Number(today.split('-')[1]) || 1;
    setEditingNoteId(null);
    setFTitle(
      scope === 'EVENT_TF' && event
        ? `${event.title} TF 회의록`
        : `${activeTerm.name} ${monthNum}월 월례회 회의록`
    );
    setFDate(today);
    setFLocation(scope === 'EVENT_TF' ? event?.location || '청년부실' : '청년부실');
    setFAttendees(
      scope === 'EVENT_TF' && defaultTfMemberIds.length > 0
        ? defaultTfMemberIds
        : standingExecMemberIds.length > 0
        ? standingExecMemberIds
        : [currentMember.id]
    );
    setFSummary('');
    setFAgendaText('');
    setFDecisionsText('');
    setFBody('');
    setFActions([]);
    setFNewActionText('');
    setFNewActionOwnerId('');
    setFNewActionDue(event?.startDate || '');
    setFAudioFileName(undefined);
    setFAudioDriveFileId(undefined);
    setFAudioFileUrl(undefined);
    setFGeneratedByAi(false);
    setFAiModelUsed(undefined);
    setEditorOpen(true);
  };

  const openEditModal = (note: MeetingNote) => {
    setEditingNoteId(note.id);
    setFTitle(note.title);
    setFDate(note.meetingDate);
    setFLocation(note.location || '');
    setFAttendees(note.attendeeMemberIds);
    setFSummary(note.summary);
    setFAgendaText(note.agendaItems.join('\n'));
    setFDecisionsText(note.decisions.join('\n'));
    setFBody(note.body);
    setFActions(note.actionItems);
    setFNewActionText('');
    setFNewActionOwnerId('');
    setFNewActionDue(event?.startDate || '');
    setFAudioFileName(note.audioFileName);
    setFAudioDriveFileId(note.audioDriveFileId);
    setFAudioFileUrl(note.audioFileUrl);
    setFGeneratedByAi(Boolean(note.generatedByAi));
    setFAiModelUsed(note.aiModelUsed);
    setEditorOpen(true);
  };

  const openAiAudioModal = () => {
    setAiAudioFile(null);
    setAiMeetingDate(today);
    setAiLocation(scope === 'EVENT_TF' ? event?.location || '청년부실' : '청년부실');
    setAiAttachToDrive(Boolean(scope === 'EVENT_TF' && event && onUploadAudioToDrive));
    setAiStage(null);
    setAiError(null);
    setAiModalOpen(true);
  };

  const handleSelectSampleAudio = () => {
    const fileName =
      scope === 'EVENT_TF' && event
        ? `${event.title.replace(/\s+/g, '_')}_TF회의_녹음샘플.m4a`
        : `${today.slice(0, 7)}_청년부_월례회_녹음샘플.m4a`;
    const sampleBlob = new Blob(['DEMO_AUDIO_SAMPLE'], { type: 'audio/mp4' });
    const sampleFile = new File([sampleBlob], fileName, { type: 'audio/mp4' });
    setAiAudioFile(sampleFile);
    setAiError(null);
  };

  const handleRunAiGeneration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiAudioFile) {
      setAiError('회의 녹음 파일(.m4a, .mp3, .wav 등)을 선택해 주세요.');
      return;
    }

    setAiRunning(true);
    setAiError(null);
    setAiStage('uploading');

    try {
      let uploadedDriveFile: DriveFileItem | null = null;
      if (
        scope === 'EVENT_TF' &&
        event &&
        aiAttachToDrive &&
        onUploadAudioToDrive &&
        aiAudioFile.size > 64
      ) {
        try {
          const controller = new AbortController();
          uploadedDriveFile = await onUploadAudioToDrive({
            eventId: event.id,
            file: aiAudioFile,
            sharePublic: false,
            onProgress: () => undefined,
            signal: controller.signal,
          });
        } catch {
          // 녹음 Drive 백업이 실패하더라도 AI 초안 생성은 계속 진행
        }
      }

      const draft = await generateMeetingMinutesFromAudio({
        snapshot,
        activeTerm,
        scope,
        event,
        meetingDate: aiMeetingDate,
        audioFile: aiAudioFile,
        driveFileId: uploadedDriveFile?.driveFileId,
        temporaryTestApiKey: aiTempKey.trim() || undefined,
        onStageChange: setAiStage,
      });

      const matchedAttendeeIds = matchMemberIdsByNames(
        snapshot.members,
        draft.attendeeNames
      );
      const fallbackAttendees =
        scope === 'EVENT_TF' && defaultTfMemberIds.length > 0
          ? defaultTfMemberIds
          : [currentMember.id];

      const mappedActions: MeetingActionItem[] = draft.actionItems.map((item) => {
        const ownerMatches = item.ownerNameHint
          ? matchMemberIdsByNames(snapshot.members, [item.ownerNameHint])
          : [];
        return {
          id: createId('mact'),
          text: item.text,
          ownerMemberId: ownerMatches[0],
          ownerNameHint: item.ownerNameHint,
          dueDate:
            item.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)
              ? item.dueDate
              : undefined,
          done: false,
        };
      });

      // 생성된 초안을 즉시 편집 모달에 채워 검수·수정 후 저장하도록 유도
      setEditingNoteId(null);
      setFTitle(draft.title || `${aiMeetingDate} 회의록`);
      setFDate(aiMeetingDate);
      setFLocation(aiLocation.trim());
      setFAttendees(
        matchedAttendeeIds.length > 0 ? matchedAttendeeIds : fallbackAttendees
      );
      setFSummary(draft.summary);
      setFAgendaText(draft.agendaItems.join('\n'));
      setFDecisionsText(draft.decisions.join('\n'));
      setFBody(draft.body);
      setFActions(mappedActions);
      setFNewActionText('');
      setFNewActionOwnerId('');
      setFNewActionDue(event?.startDate || '');
      setFAudioFileName(aiAudioFile.name);
      setFAudioDriveFileId(uploadedDriveFile?.driveFileId);
      setFAudioFileUrl(uploadedDriveFile?.webViewLink);
      setFGeneratedByAi(true);
      setFAiModelUsed(draft.modelUsed);

      setAiModalOpen(false);
      setEditorOpen(true);
      onToast(
        draft.sourceMode === 'local_demo_sim'
          ? 'Gemini AI 회의록 초안(데모 시뮬레이션)을 생성했습니다. 내용을 확인 후 저장하세요.'
          : 'Gemini 4 Hydrogen이 회의록 초안을 자동 생성했습니다. 검토 후 저장하세요.'
      );
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : '녹음 분석 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    } finally {
      setAiRunning(false);
      setAiStage(null);
    }
  };

  const handleAddDraftAction = () => {
    if (!fNewActionText.trim()) return;
    const owner = fNewActionOwnerId ? memberById.get(fNewActionOwnerId) : undefined;
    setFActions((prev) => [
      ...prev,
      {
        id: createId('mact'),
        text: fNewActionText.trim(),
        ownerMemberId: owner?.id,
        ownerNameHint: owner?.name,
        dueDate: fNewActionDue || undefined,
        done: false,
      },
    ]);
    setFNewActionText('');
    setFNewActionOwnerId('');
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fTitle.trim()) return;
    const nowIso = new Date().toISOString();
    const existing = editingNoteId
      ? notes.find((n) => n.id === editingNoteId)
      : undefined;

    const note: MeetingNote = {
      id: existing?.id || createId('mnote'),
      workspaceId: snapshot.workspace.id,
      termId: activeTerm.id,
      scope,
      eventId: scope === 'EVENT_TF' ? event?.id : undefined,
      monthKey: scope === 'MONTHLY' ? fDate.slice(0, 7) : undefined,
      title: fTitle.trim(),
      meetingDate: fDate,
      location: fLocation.trim() || undefined,
      attendeeMemberIds: fAttendees,
      agendaItems: fAgendaText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      summary: fSummary.trim(),
      body: fBody.trim(),
      decisions: fDecisionsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      actionItems: fActions,
      audioDriveFileId: fAudioDriveFileId,
      audioFileName: fAudioFileName,
      audioFileUrl: fAudioFileUrl,
      generatedByAi: fGeneratedByAi,
      aiModelUsed: fAiModelUsed,
      authorMemberId: existing?.authorMemberId || currentMember.id,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    onSaveNote(note);
    setExpandedNoteId(note.id);
    setEditorOpen(false);
  };

  const handleToggleActionDone = (note: MeetingNote, actionId: string) => {
    const nextNote: MeetingNote = {
      ...note,
      actionItems: note.actionItems.map((a) =>
        a.id === actionId ? { ...a, done: !a.done } : a
      ),
      updatedAt: new Date().toISOString(),
    };
    onSaveNote(nextNote);
  };

  const handleCopyKakao = async (note: MeetingNote) => {
    try {
      const formatted = formatMeetingNoteForKakao(
        note,
        snapshot.members,
        event?.title
      );
      await navigator.clipboard.writeText(formatted);
      onToast('회의록 요약본을 클립보드에 복사했습니다. 카톡방에 바로 붙여넣으세요.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const scopeTitle =
    scope === 'EVENT_TF' && event ? `${event.title} TF 회의록` : '월례회 회의록';
  const scopeSubtitle =
    scope === 'EVENT_TF'
      ? 'TF 내부 회의 내용을 기록하고 후속 할 일을 1클릭으로 업무 스텝에 등록합니다. (시트 7_TF_회의록 연동)'
      : '월별 리더십 월례회 안건·결정사항을 보관하고 녹음 파일로 AI 초안을 자동 생성합니다. (시트 6_월례회_회의록 연동)';

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 상단 액션 & 검색 헤더 */}
      <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[16.5px] font-bold tracking-tight text-[#191F28] md:text-[18px]">
                {scopeTitle}
              </h3>
              <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                {notes.length}건
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F3E8FF] px-2 py-0.5 text-[10.5px] font-bold text-[#6D28D9]">
                <Sparkles className="h-3 w-3" />
                <span>Gemini 녹음 자동작성</span>
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
              {scopeSubtitle}
            </p>
          </div>

          {canEdit && (
            <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:items-center">
              <button
                type="button"
                onClick={openAiAudioModal}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
              >
                <Mic className="h-3.5 w-3.5 shrink-0" />
                <span>녹음 → AI 회의록</span>
              </button>
              <button
                type="button"
                onClick={openCreateManualModal}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2 text-[12.5px] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>직접 작성</span>
              </button>
            </div>
          )}
        </div>

        {/* 검색 바 */}
        {notes.length > 0 && (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="회의 제목 · 안건 · 결정사항 · 할 일 검색"
              aria-label="회의록 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-8 pl-8 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="검색어 지우기"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#8B95A1] hover:text-[#191F28]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </section>

      {/* 회의록 목록 */}
      {filteredNotes.length === 0 ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            title={
              searchQuery
                ? '검색 조건에 맞는 회의록이 없습니다'
                : scope === 'EVENT_TF'
                ? '아직 작성된 TF 회의록이 없습니다'
                : '아직 작성된 월례회 회의록이 없습니다'
            }
            description="녹음 파일을 올리면 Gemini AI가 안건·결정사항·후속 할 일까지 초안을 자동으로 정리해 줍니다."
            action={
              canEdit ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={openAiAudioModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>녹음으로 AI 회의록 만들기</span>
                  </button>
                  <button
                    type="button"
                    onClick={openCreateManualModal}
                    className="rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[12.5px] font-semibold text-[#333D4B]"
                  >
                    직접 작성하기
                  </button>
                </div>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-2 md:space-y-3">
          {filteredNotes.map((note) => {
            const expanded = effectiveExpandedId === note.id;
            const author = memberById.get(note.authorMemberId);
            const doneActions = note.actionItems.filter((a) => a.done).length;

            return (
              <article
                key={note.id}
                className="overflow-hidden bg-white md:rounded-3xl md:border md:border-[#E5E8EB] md:shadow-xs"
              >
                {/* 요약 헤더 (클릭 시 펼침/접힘) */}
                <button
                  type="button"
                  onClick={() =>
                    setExpandedNoteId((prev) =>
                      prev === note.id ? '__collapsed__' : note.id
                    )
                  }
                  aria-expanded={expanded}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-[#FAFBFD] md:px-5 md:py-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
                        <Calendar className="h-3 w-3 text-[#6B7684]" />
                        {note.meetingDate}
                      </span>
                      {note.generatedByAi && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-[#F3E8FF] px-2 py-0.5 text-[10.5px] font-bold text-[#6D28D9]">
                          <Sparkles className="h-3 w-3" />
                          <span>Gemini AI</span>
                        </span>
                      )}
                      {note.audioFileName && (
                        <span className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[10.5px] font-semibold text-[#1B64DA]">
                          <FileAudio className="h-3 w-3 shrink-0" />
                          <span className="truncate">{note.audioFileName}</span>
                        </span>
                      )}
                      {note.actionItems.length > 0 && (
                        <span className="rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52] tabular-nums">
                          할 일 {doneActions}/{note.actionItems.length}
                        </span>
                      )}
                    </div>

                    <h4 className="text-[15.5px] font-bold text-[#191F28] break-keep">
                      {note.title}
                    </h4>

                    {note.summary && (
                      <p className="line-clamp-2 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
                        {note.summary}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11.5px] text-[#8B95A1]">
                      {note.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {note.location}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        참석 {note.attendeeMemberIds.length}명
                      </span>
                      {author && <span>작성 {author.name}</span>}
                    </div>
                  </div>

                  <ChevronDown
                    className={`mt-1 h-4.5 w-4.5 shrink-0 text-[#8B95A1] transition-transform ${
                      expanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {/* 펼침 상세 본문 */}
                {expanded && (
                  <div className="space-y-4 border-t border-[#F2F4F6] px-4 py-4 md:px-5">
                    {/* 참석자 & 녹음 파일 바 */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAFBFD] px-3.5 py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-[11.5px] font-bold text-[#6B7684]">
                          참석자
                        </span>
                        {note.attendeeMemberIds.length === 0 ? (
                          <span className="text-[11.5px] text-[#8B95A1]">미지정</span>
                        ) : (
                          note.attendeeMemberIds.map((id) => {
                            const m = memberById.get(id);
                            if (!m) return null;
                            return (
                              <span
                                key={id}
                                className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11.5px] font-semibold text-[#333D4B] ring-1 ring-[#E5E8EB]"
                              >
                                <MemberAvatar
                                  name={m.name}
                                  colorToken={m.avatarColor}
                                  size="xs"
                                />
                                <span>{m.name}</span>
                              </span>
                            );
                          })
                        )}
                      </div>

                      {note.audioFileName && (
                        <div className="flex items-center gap-1.5 text-[11.5px]">
                          {note.audioFileUrl ? (
                            <a
                              href={note.audioFileUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg bg-[#EEF5FF] px-2.5 py-1 font-bold text-[#1B64DA] hover:bg-[#DCEBFF]"
                            >
                              <FileAudio className="h-3.5 w-3.5" />
                              <span className="max-w-[160px] truncate">
                                {note.audioFileName}
                              </span>
                              <ArrowUpRight className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-[#F2F4F6] px-2.5 py-1 font-semibold text-[#4E5968]">
                              <FileAudio className="h-3.5 w-3.5 text-[#3182F6]" />
                              <span>{note.audioFileName}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 주요 안건 & 확정 결정사항 2컬럼(데스크톱) */}
                    {(note.agendaItems.length > 0 || note.decisions.length > 0) && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {note.agendaItems.length > 0 && (
                          <div className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5">
                            <p className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-[#4E5968]">
                              <FileText className="h-3.5 w-3.5 text-[#3182F6]" />
                              <span>주요 안건 ({note.agendaItems.length})</span>
                            </p>
                            <ol className="space-y-1.5 text-[13px] leading-relaxed text-[#333D4B]">
                              {note.agendaItems.map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#E8F3FF] text-[10.5px] font-bold text-[#1B64DA] tabular-nums">
                                    {idx + 1}
                                  </span>
                                  <span className="break-keep">{item}</span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {note.decisions.length > 0 && (
                          <div className="rounded-2xl border border-[#D1FAE5] bg-[#F2FBF7] p-3.5">
                            <p className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-[#007A52]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>확정 결정사항 ({note.decisions.length})</span>
                            </p>
                            <ul className="space-y-1.5 text-[13px] leading-relaxed text-[#191F28]">
                              {note.decisions.map((dec, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00A870]" />
                                  <span className="font-medium break-keep">{dec}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 상세 회의 내용 */}
                    {note.body && (
                      <div className="rounded-2xl border border-[#F2F4F6] bg-white p-3.5">
                        <p className="mb-1.5 text-[12px] font-bold text-[#6B7684]">
                          상세 회의 기록
                        </p>
                        <div className="whitespace-pre-line text-[13px] leading-relaxed text-[#333D4B] break-keep">
                          {note.body}
                        </div>
                      </div>
                    )}

                    {/* 후속 할 일 (Action Items) + TF 업무 스텝 1클릭 등록 */}
                    {note.actionItems.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[12.5px] font-bold text-[#191F28]">
                            후속 할 일 ({doneActions}/{note.actionItems.length})
                          </p>
                          {scope === 'EVENT_TF' && onConvertActionToTask && (
                            <span className="text-[11px] font-medium text-[#6B7684]">
                              버튼 한 번으로 행사 작업실 업무 스텝에 바로 등록됩니다
                            </span>
                          )}
                        </div>

                        <div className="divide-y divide-[#F2F4F6] rounded-xl border border-[#F2F4F6] bg-white">
                          {note.actionItems.map((action) => {
                            const owner = action.ownerMemberId
                              ? memberById.get(action.ownerMemberId)
                              : undefined;
                            const ownerLabel = owner?.name || action.ownerNameHint;
                            const linkedTask = action.convertedTaskId
                              ? snapshot.tasks.find((t) => t.id === action.convertedTaskId)
                              : undefined;

                            return (
                              <div
                                key={action.id}
                                className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                  <button
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() => handleToggleActionDone(note, action.id)}
                                    aria-label={
                                      action.done ? '할 일 완료 해제' : '할 일 완료 체크'
                                    }
                                    className="mt-0.5 shrink-0 text-[#3182F6] disabled:opacity-50"
                                  >
                                    {action.done ? (
                                      <CheckCircle2 className="h-4.5 w-4.5 text-[#00A870]" />
                                    ) : (
                                      <Circle className="h-4.5 w-4.5 text-[#C9CFD6]" />
                                    )}
                                  </button>
                                  <div className="min-w-0">
                                    <p
                                      className={`text-[13px] font-semibold break-keep ${
                                        action.done
                                          ? 'text-[#8B95A1] line-through'
                                          : 'text-[#191F28]'
                                      }`}
                                    >
                                      {action.text}
                                    </p>
                                    {(ownerLabel || action.dueDate) && (
                                      <p className="mt-0.5 text-[11.5px] text-[#6B7684] tabular-nums">
                                        {[
                                          ownerLabel ? `담당 ${ownerLabel}` : '',
                                          action.dueDate ? `기한 ${action.dueDate}` : '',
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {scope === 'EVENT_TF' && onConvertActionToTask && (
                                  <div className="flex shrink-0 items-center justify-end">
                                    {linkedTask ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenTask?.(linkedTask.id)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-[#E6F9F1] px-2.5 py-1 text-[11.5px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                                      >
                                        <Check className="h-3 w-3" />
                                        <span>업무 스텝 연결됨</span>
                                        <ArrowUpRight className="h-3 w-3" />
                                      </button>
                                    ) : (
                                      canEdit && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onConvertActionToTask(note.id, action)
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
                                        >
                                          <Plus className="h-3 w-3" />
                                          <span>업무 스텝 등록</span>
                                        </button>
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 하단 액션 바 */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3">
                      <span className="text-[11px] text-[#8B95A1]">
                        {note.aiModelUsed
                          ? `생성 모델: ${note.aiModelUsed}`
                          : '직접 작성된 회의록'}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyKakao(note)}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] hover:bg-[#F9FAFB]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>카톡 공유 복사</span>
                        </button>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(note)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] hover:bg-[#F9FAFB]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>편집</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `"${note.title}" 회의록을 삭제할까요?`
                                  )
                                ) {
                                  onDeleteNote(note.id);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#FECDD3] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#C81E2B] hover:bg-[#FFF0F1]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>삭제</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* ============================================================ */}
      {/* 1. 녹음 파일 → Gemini 4 Hydrogen AI 회의록 자동 생성 모달     */}
      {/* ============================================================ */}
      <TdsModal
        open={aiModalOpen}
        onClose={() => {
          if (!aiRunning) setAiModalOpen(false);
        }}
        title="녹음 파일로 AI 회의록 자동 생성"
        subtitle={`청년부 계정의 Gemini API (${GEMINI_MEETING_MODEL})로 녹음 내용을 안건·결정사항·할 일로 구조화합니다.`}
      >
        <form onSubmit={handleRunAiGeneration} className="space-y-4">
          {/* 파일 선택 영역 */}
          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg"
              onChange={(e) => {
                const picked = e.target.files?.[0] || null;
                setAiAudioFile(picked);
                setAiError(null);
              }}
              className="hidden"
            />

            <button
              type="button"
              disabled={aiRunning}
              onClick={() => fileInputRef.current?.click()}
              className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition ${
                aiAudioFile
                  ? 'border-[#3182F6] bg-[#F5F9FF]'
                  : 'border-[#D1D6DB] bg-[#FAFBFD] hover:border-[#3182F6] hover:bg-[#F5F9FF]/50'
              }`}
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF5FF] text-[#3182F6]">
                {aiAudioFile ? (
                  <FileAudio className="h-5 w-5" />
                ) : (
                  <Upload className="h-5 w-5" />
                )}
              </div>
              {aiAudioFile ? (
                <div className="space-y-0.5">
                  <p className="text-[13.5px] font-bold text-[#191F28] break-all">
                    {aiAudioFile.name}
                  </p>
                  <p className="text-[11.5px] text-[#6B7684] tabular-nums">
                    {formatFileSize(aiAudioFile.size)} · 다시 눌러 다른 녹음 파일 선택
                  </p>
                </div>
              ) : (
                <div className="space-y-0.5">
                  <p className="text-[13.5px] font-bold text-[#191F28]">
                    회의 녹음 파일 선택하기
                  </p>
                  <p className="text-[11.5px] text-[#6B7684]">
                    스마트폰 음성메모(.m4a), MP3, WAV, WebM 지원 (최대 9.5시간 분석 가능)
                  </p>
                </div>
              )}
            </button>

            {!isSupabaseConfigured && !aiAudioFile && (
              <button
                type="button"
                disabled={aiRunning}
                onClick={handleSelectSampleAudio}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#F2F4F6] px-3 py-2 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#6D28D9]" />
                <span>로컬 테스트용 샘플 녹음 파일로 바로 체험하기</span>
              </button>
            )}
          </div>

          {/* 회의 일자 & 장소 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                회의 일자
              </label>
              <input
                type="date"
                required
                disabled={aiRunning}
                value={aiMeetingDate}
                onChange={(e) => setAiMeetingDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                회의 장소 (선택)
              </label>
              <input
                type="text"
                disabled={aiRunning}
                value={aiLocation}
                onChange={(e) => setAiLocation(e.target.value)}
                placeholder="예: 청년부실 / 온라인 Zoom"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {scope === 'EVENT_TF' && event && onUploadAudioToDrive && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-2.5 text-[12px] font-semibold text-[#333D4B]">
              <input
                type="checkbox"
                checked={aiAttachToDrive}
                onChange={(e) => setAiAttachToDrive(e.target.checked)}
                className="h-4 w-4 rounded accent-[#3182F6]"
              />
              <span>녹음 원본 파일을 행사 Google Drive 자료실에도 함께 보관</span>
            </label>
          )}

          {/* 로컬 데모 환경 안내 + 선택적 일회성 테스트 키 입력 */}
          {!isSupabaseConfigured && (
            <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#333D4B]">
                  <KeyRound className="h-3.5 w-3.5 text-[#3182F6]" />
                  <span>Gemini API 연동 상태 (로컬 테스트 모드)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setAiShowTestKey((v) => !v)}
                  className="text-[11.5px] font-bold text-[#3182F6] hover:underline"
                >
                  {aiShowTestKey ? '접기' : '직접 테스트 키 입력'}
                </button>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[#6B7684] break-keep">
                청년부 서버 연동 전에는 키 없이도 데모 시뮬레이션으로 전체 흐름을 체험할 수 있습니다.
                실서비스에서는 서버 시크릿(`GEMINI_API_KEY`)으로 안전하게 호출됩니다.
              </p>

              {aiShowTestKey && (
                <div className="mt-2.5 space-y-1">
                  <input
                    type="password"
                    value={aiTempKey}
                    onChange={(e) => setAiTempKey(e.target.value)}
                    placeholder="AIza... (브라우저에 저장되지 않는 일회성 테스트 키)"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] outline-none focus:border-[#3182F6]"
                  />
                  <p className="text-[11px] text-[#8B95A1]">
                    비워 두면 시뮬레이션 초안으로 동작하며, 키를 넣으면 실제{' '}
                    <code>{GEMINI_MEETING_MODEL}</code>에 직접 요청합니다.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 진행 단계 표시 */}
          {aiRunning && aiStage && (
            <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3.5">
              <div className="flex items-center gap-2 text-[12.5px] font-bold text-[#1B64DA]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Gemini AI가 회의 녹음을 분석해 회의록을 작성하고 있습니다...</span>
              </div>
              <div className="space-y-1.5">
                {AI_STAGE_STEPS.map((st, idx) => {
                  const stageOrder: Record<MeetingAiStage, number> = {
                    uploading: 0,
                    analyzing: 1,
                    structuring: 2,
                    done: 3,
                  };
                  const currentIdx = stageOrder[aiStage];
                  const isDone = currentIdx > idx;
                  const isActive = currentIdx === idx;
                  return (
                    <div
                      key={st.key}
                      className={`flex items-center gap-2 text-[12px] ${
                        isDone
                          ? 'font-semibold text-[#007A52]'
                          : isActive
                          ? 'font-bold text-[#1B64DA]'
                          : 'text-[#8B95A1]'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                          isDone
                            ? 'bg-[#00A870] text-white'
                            : isActive
                            ? 'bg-[#3182F6] text-white'
                            : 'bg-[#E5E8EB] text-[#8B95A1]'
                        }`}
                      >
                        {isDone ? '✓' : idx + 1}
                      </span>
                      <span>{st.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {aiError && (
            <p className="rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]">
              {aiError}
            </p>
          )}

          <button
            type="submit"
            disabled={aiRunning || !aiAudioFile}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
          >
            {aiRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>회의록 초안 생성 중...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                <span>AI 회의록 초안 자동 생성하기</span>
              </>
            )}
          </button>
        </form>
      </TdsModal>

      {/* ============================================================ */}
      {/* 2. 회의록 작성 / AI 초안 검수·편집 모달                       */}
      {/* ============================================================ */}
      <TdsModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={
          editingNoteId
            ? '회의록 편집'
            : fGeneratedByAi
            ? 'AI 회의록 초안 검토 · 저장'
            : '새 회의록 작성'
        }
        subtitle={
          scope === 'EVENT_TF' && event
            ? `${event.title} TF 내부 회의록`
            : `${activeTerm.name} 월례회 회의록`
        }
        wide
      >
        <form onSubmit={handleSaveEditor} className="space-y-4">
          {fGeneratedByAi && (
            <div className="flex items-start gap-2 rounded-2xl border border-[#DDD6FE] bg-[#F5F3FF] px-3.5 py-2.5 text-[12px] text-[#5B21B6]">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#7C3AED]" />
              <div className="min-w-0">
                <p className="font-bold">
                  AI가 녹음({fAudioFileName || '오디오'})을 바탕으로 초안을 채웠습니다.
                </p>
                <p className="mt-0.5 text-[11.5px] opacity-85">
                  인명·숫자·할 일 담당자를 확인·수정한 뒤 아래 &lsquo;회의록 저장&rsquo;을 누르면 시트 동기화 데이터에 반영됩니다.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px_140px]">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                회의록 제목
              </label>
              <input
                type="text"
                required
                value={fTitle}
                onChange={(e) => setFTitle(e.target.value)}
                placeholder="예: 2026년 11월 월례회 회의록"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13.5px] font-bold outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                회의 일자
              </label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                장소
              </label>
              <input
                type="text"
                value={fLocation}
                onChange={(e) => setFLocation(e.target.value)}
                placeholder="청년부실"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* 참석자 선택 */}
          <div className="space-y-1.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-bold text-[#4E5968]">
                참석자 ({fAttendees.length}명)
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {scope === 'EVENT_TF' && defaultTfMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFAttendees(defaultTfMemberIds)}
                    className="rounded-lg bg-[#EEF5FF] px-2 py-0.5 text-[#1B64DA]"
                  >
                    TF 전체
                  </button>
                )}
                {standingExecMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFAttendees(standingExecMemberIds)}
                    className="rounded-lg bg-[#F3E8FF] px-2 py-0.5 text-[#6D28D9]"
                  >
                    임원단
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFAttendees(snapshot.members.map((m) => m.id))
                  }
                  className="rounded-lg bg-[#F2F4F6] px-2 py-0.5 text-[#4E5968]"
                >
                  전체 리더
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {snapshot.members.map((m) => {
                const selected = fAttendees.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setFAttendees((prev) =>
                        prev.includes(m.id)
                          ? prev.filter((id) => id !== m.id)
                          : [...prev, m.id]
                      )
                    }
                    className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      selected
                        ? 'bg-[#191F28] text-white'
                        : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                    }`}
                  >
                    {m.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              핵심 요약 (2~3문장)
            </label>
            <textarea
              rows={2}
              value={fSummary}
              onChange={(e) => setFSummary(e.target.value)}
              placeholder="이번 회의의 핵심 결론을 간결하게 요약해 주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                주요 안건 (줄바꿈으로 항목 구분)
              </label>
              <textarea
                rows={4}
                value={fAgendaText}
                onChange={(e) => setFAgendaText(e.target.value)}
                placeholder={'1차 안건\n2차 안건'}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px] leading-relaxed outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                확정 결정사항 (줄바꿈으로 항목 구분)
              </label>
              <textarea
                rows={4}
                value={fDecisionsText}
                onChange={(e) => setFDecisionsText(e.target.value)}
                placeholder={'확정된 예산/일정/역할 분담 등을 한 줄씩 기록'}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px] leading-relaxed outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              상세 회의 내용
            </label>
            <textarea
              rows={5}
              value={fBody}
              onChange={(e) => setFBody(e.target.value)}
              placeholder="안건별 논의 배경, 참석자 의견, 참고 메모를 자유롭게 기록하세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          {/* 후속 할 일 (Action Items) 편집 */}
          <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-bold text-[#191F28]">
                후속 할 일 ({fActions.length}건)
              </span>
              {scope === 'EVENT_TF' && (
                <RolePill label="저장 후 업무 스텝 1클릭 등록 가능" colorToken="blue" />
              )}
            </div>

            {fActions.length > 0 && (
              <div className="space-y-1.5">
                {fActions.map((act) => {
                  const ownerName = act.ownerMemberId
                    ? memberById.get(act.ownerMemberId)?.name
                    : act.ownerNameHint;
                  return (
                    <div
                      key={act.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[12.5px]"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#191F28] break-keep">
                          {act.text}
                        </p>
                        {(ownerName || act.dueDate) && (
                          <p className="text-[11px] text-[#6B7684] tabular-nums">
                            {[ownerName, act.dueDate].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setFActions((prev) => prev.filter((a) => a.id !== act.id))
                        }
                        aria-label="할 일 제거"
                        className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_110px_130px_auto]">
              <input
                type="text"
                value={fNewActionText}
                onChange={(e) => setFNewActionText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddDraftAction();
                  }
                }}
                placeholder="후속 할 일 입력..."
                className="rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#3182F6]"
              />
              <select
                value={fNewActionOwnerId}
                onChange={(e) => setFNewActionOwnerId(e.target.value)}
                aria-label="담당자"
                className="rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold"
              >
                <option value="">담당 미정</option>
                {snapshot.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={fNewActionDue}
                onChange={(e) => setFNewActionDue(e.target.value)}
                aria-label="기한"
                className="rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px]"
              />
              <button
                type="button"
                onClick={handleAddDraftAction}
                className="rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white"
              >
                추가
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            {editingNoteId ? '회의록 수정 저장' : '회의록 저장하기'}
          </button>
        </form>
      </TdsModal>
    </div>
  );
};
