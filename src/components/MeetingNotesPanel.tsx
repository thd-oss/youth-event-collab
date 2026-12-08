import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  CloudUpload,
  Copy,
  Download,
  Edit3,
  FileAudio,
  FileCheck2,
  FileCode2,
  FileText,
  KeyRound,
  Loader2,
  MapPin,
  Mic,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileItem,
  EventItem,
  FiscalTerm,
  MeetingActionItem,
  MeetingAudioAttachment,
  MeetingEventOpinion,
  MeetingNote,
  MeetingNoteScope,
  Member,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import { compareIsoDates, todayPlainDateIso } from '../utils/temporalBridge';
import {
  generateMeetingMinutesFromAudio,
  MAX_MEETING_AUDIO_FILES,
  MAX_TOTAL_MEETING_AUDIO_BYTES,
  MeetingAiStage,
} from '../repositories/MeetingAiAdapter';
import { getSupabaseEnvConfig } from '../repositories/DataRepository';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
import { formatFileSize } from '../utils/fileFormatters';
import {
  buildMeetingNoteDocFileName,
  buildMeetingNoteDocumentHtml,
  downloadMeetingNoteMarkdown,
  downloadMeetingNoteWordDoc,
  openPrintableMeetingNote,
} from '../utils/meetingNoteDocExporter';
import {
  sanitizeAiAccessCode,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';
import { ReceiptAccessCodeError } from '../finance/utils/receiptAiAnalyzer';
import { ModalActionBar, TdsModal } from './TdsModal';
import { MeetingModalRecorderCard } from './MeetingModalRecorderCard';
import {
  buildDefaultMonthlyEventOpinions,
  MeetingEventOpinionsEditor,
  OPINION_KIND_META,
} from './MeetingEventOpinionsEditor';
import {
  EmptyStateCard,
  FilenameTruncate,
  MemberAvatar,
} from './UiPrimitives';
import {
  downloadAudioFileLocally,
  isInAppRecordingSupported,
  MEETING_RECORDING_READY_EVENT,
  meetingRecorderController,
  PendingRecordedDelivery,
} from '../utils/meetingAudioRecorder';

export interface MeetingDraftPrefill {
  nonce: number;
  title: string;
  meetingDate?: string;
  summary?: string;
  agendaItems?: string[];
  body?: string;
  eventOpinions?: MeetingEventOpinion[];
  etcNotes?: string;
}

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
  /** 회의록(AI 요약 포함)을 Google Drive 공식 문서(Google Docs)로 자동 생성 */
  onCreateMeetingDocOnDrive?: (
    note: MeetingNote,
    htmlContent: string,
    fileName: string
  ) => Promise<CreateMeetingDocumentResult | null>;
  /** 월례회 브리핑 보드 등 외부에서 안건·본문 초안을 채워 작성 모달을 바로 열 때 사용 */
  externalDraftRequest?: MeetingDraftPrefill | null;
  /** 외부 헤더 버튼에서 AI 회의록 녹음/업로드 모달을 바로 열 때 증가시키는 신호 */
  externalOpenAiNonce?: number;
  /** 상위 헤더에 단일 작성 버튼이 이미 고정되어 있을 때 목록 바의 중복 작성 버튼을 숨김 */
  hideHeaderCreateActions?: boolean;
  onToast: (message: string) => void;
}

const AI_STAGE_STEPS: Array<{ key: MeetingAiStage; label: string }> = [
  { key: 'uploading', label: '녹음 파일 준비' },
  { key: 'analyzing', label: '음성 정밀 전사 및 심층 분석' },
  { key: 'structuring', label: '상세 회의록·할 일 구조화' },
];

/** `### ` 소제목과 불릿 구조를 가독성 있게 렌더링 (일반 텍스트 회의록과 100% 호환) */
const MeetingBodyView: React.FC<{ body: string }> = ({ body }) => {
  const lines = body.split('\n');
  return (
    <div className="space-y-1.5 text-[0.8125rem] leading-relaxed text-[#333D4B]">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" aria-hidden="true" />;
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h5
              key={idx}
              className="text-ko-wrap pt-2 text-[0.875rem] font-bold text-[#191F28] first:pt-0"
            >
              {trimmed.slice(4).trim()}
            </h5>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h5
              key={idx}
              className="text-ko-wrap pt-2 text-[0.90625rem] font-bold text-[#191F28] first:pt-0"
            >
              {trimmed.slice(3).trim()}
            </h5>
          );
        }
        if (/^•\s*/.test(trimmed)) {
          return (
            <p
              key={idx}
              className="text-ko-wrap flex items-start gap-2 pl-3 text-[#333D4B]"
            >
              <span
                aria-hidden="true"
                className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#8B95A1]"
              />
              <span className="min-w-0 flex-1">
                {trimmed.replace(/^•\s*/, '')}
              </span>
            </p>
          );
        }
        if (/^-\s+/.test(trimmed)) {
          const content = trimmed.replace(/^-\s+/, '');
          const colonIdx = content.indexOf(':');
          const hasLabel = colonIdx > 0 && colonIdx <= 18;
          return (
            <p key={idx} className="text-ko-wrap flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#3182F6]/70"
              />
              <span className="min-w-0 flex-1">
                {hasLabel ? (
                  <>
                    <strong className="font-semibold text-[#191F28]">
                      {content.slice(0, colonIdx)}
                    </strong>
                    <span>{content.slice(colonIdx)}</span>
                  </>
                ) : (
                  content
                )}
              </span>
            </p>
          );
        }
        return (
          <p key={idx} className="text-ko-wrap">
            {trimmed}
          </p>
        );
      })}
    </div>
  );
};

/**
 * React 18 boolean hidden coercion을 우회하여 실제 DOM `hidden="until-found"`를 적용하고,
 * 브라우저 Find-in-page(Ctrl+F) 매칭 시 `beforematch`로 접힌 회의록을 자동 펼침.
 * (modern-web-guidance: search-hidden-content / accordion 준수 — 패딩·보더는 내부 래퍼에만 적용)
 */
const UntilFoundDisclosure: React.FC<{
  id: string;
  open: boolean;
  onReveal: () => void;
  children: React.ReactNode;
}> = ({ id, open, onReveal, children }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (open) {
      el.removeAttribute('hidden');
    } else {
      el.setAttribute('hidden', 'until-found');
    }
  }, [open]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleBeforeMatch = () => {
      onReveal();
    };
    el.addEventListener('beforematch', handleBeforeMatch);
    return () => el.removeEventListener('beforematch', handleBeforeMatch);
  }, [onReveal]);

  return (
    <div id={id} ref={containerRef}>
      {children}
    </div>
  );
};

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

function getNoteAudioAttachments(note: MeetingNote): MeetingAudioAttachment[] {
  if (note.audioFiles && note.audioFiles.length > 0) {
    return note.audioFiles;
  }
  if (note.audioFileName) {
    return [
      {
        fileName: note.audioFileName,
        driveFileId: note.audioDriveFileId,
        fileUrl: note.audioFileUrl,
      },
    ];
  }
  return [];
}

function formatAudioAttachmentSummary(
  files: MeetingAudioAttachment[]
): string | undefined {
  if (files.length === 0) return undefined;
  if (files.length === 1) return files[0].fileName;
  return `${files[0].fileName} 외 ${files.length - 1}건`;
}

function getFileSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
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
  if (note.eventOpinions && note.eventOpinions.length > 0) {
    lines.push(
      '■ 행사별 의견',
      ...note.eventOpinions.map((op) => {
        const tag = OPINION_KIND_META[op.kind]?.label || '안건';
        return `- [${tag}] ${op.eventTitle}: ${op.opinion.trim() || '(의견 없음)'}`;
      }),
      ''
    );
  }
  if (note.etcNotes && note.etcNotes.trim()) {
    lines.push('■ 기타 논의사항', note.etcNotes.trim(), '');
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
  const audioAttachments = getNoteAudioAttachments(note);
  if (audioAttachments.length > 0) {
    lines.push(
      `🎙️ 녹음: ${audioAttachments.map((item) => item.fileName).join(', ')}`
    );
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
  onCreateMeetingDocOnDrive,
  externalDraftRequest,
  externalOpenAiNonce = 0,
  hideHeaderCreateActions = false,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const searchInputId = `${uid}-note-search`;
  const aiFormId = `${uid}-ai-form`;
  const aiDateId = `${uid}-ai-date`;
  const aiLocationId = `${uid}-ai-location`;
  const aiAccessCodeInputId = `${uid}-ai-access-code`;
  const aiTempKeyId = `${uid}-ai-temp-key`;
  const editorFormId = `${uid}-editor-form`;
  const fTitleId = `${uid}-title`;
  const fDateId = `${uid}-date`;
  const fLocationId = `${uid}-location`;
  const fSummaryId = `${uid}-summary`;
  const fAgendaId = `${uid}-agenda`;
  const fDecisionsId = `${uid}-decisions`;
  const fBodyId = `${uid}-body`;
  const fTranscriptId = `${uid}-transcript`;

  const today = todayPlainDateIso();
  const isSupabaseConfigured = getSupabaseEnvConfig().isConfigured;
  const [unifiedApi, updateUnifiedApi] = useUnifiedApiConfig();
  const hasUnifiedGeminiKey = Boolean(unifiedApi.geminiApiKey.trim());
  const hasUnifiedAccessCode = Boolean(unifiedApi.aiAccessCode.trim());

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
  // 비배타적 아코디언 상태 (accordion 가이드 준수: 여러 회의록 동시 비교 + Ctrl+F 자동 펼침 지원)
  const [expandedIds, setExpandedIds] = useState<string[]>(() =>
    notes[0]?.id ? [notes[0].id] : []
  );
  const [hasInteractedWithNotes, setHasInteractedWithNotes] = useState(false);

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
  const [fEventOpinions, setFEventOpinions] = useState<MeetingEventOpinion[]>([]);
  const [fEtcNotes, setFEtcNotes] = useState('');
  const [fTranscript, setFTranscript] = useState('');
  const [fActions, setFActions] = useState<MeetingActionItem[]>([]);
  const [fNewActionText, setFNewActionText] = useState('');
  const [fNewActionOwnerId, setFNewActionOwnerId] = useState('');
  const [fNewActionDue, setFNewActionDue] = useState('');
  const [fAudioFileName, setFAudioFileName] = useState<string | undefined>(undefined);
  const [fAudioDriveFileId, setFAudioDriveFileId] = useState<string | undefined>(
    undefined
  );
  const [fAudioFileUrl, setFAudioFileUrl] = useState<string | undefined>(undefined);
  const [fAudioFiles, setFAudioFiles] = useState<MeetingAudioAttachment[]>([]);
  const [fGeneratedByAi, setFGeneratedByAi] = useState(false);
  const [fAiModelUsed, setFAiModelUsed] = useState<string | undefined>(undefined);

  // 녹음 → AI 회의록 자동생성 모달 상태 (다중 녹음 지원)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiAudioFiles, setAiAudioFiles] = useState<File[]>([]);
  const [aiMeetingDate, setAiMeetingDate] = useState(today);
  const [aiLocation, setAiLocation] = useState('');
  const [aiAttachToDrive, setAiAttachToDrive] = useState(true);
  const [aiAccessCodeDraft, setAiAccessCodeDraft] = useState('');
  const [needsAccessCodePrompt, setNeedsAccessCodePrompt] = useState(false);
  const [aiTempKey, setAiTempKey] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [aiStage, setAiStage] = useState<MeetingAiStage | null>(null);
  const [aiProgressDetail, setAiProgressDetail] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  /** 1단계 전사 체크포인트 (2단계 일시 과부하 시 재업로드·재전사 없이 이어서 생성) */
  const [aiTranscriptCheckpoint, setAiTranscriptCheckpoint] = useState<{
    filesKey: string;
    transcript: string;
  } | null>(null);
  const [aiDriveUploadCache, setAiDriveUploadCache] = useState<{
    filesKey: string;
    uploads: Array<[number, DriveFileItem]>;
  } | null>(null);
  const [recorderBusyStatus, setRecorderBusyStatus] = useState(
    () => meetingRecorderController.getState().status
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return meetingRecorderController.subscribe((st) => {
      setRecorderBusyStatus(st.status);
    });
  }, []);

  useEffect(() => {
    meetingRecorderController.setModalRecorderVisible(aiModalOpen);
    return () => {
      meetingRecorderController.setModalRecorderVisible(false);
    };
  }, [aiModalOpen]);

  const appendAudioFiles = (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;
    setAiAudioFiles((prev) => {
      const existingSigs = new Set(prev.map(getFileSignature));
      const merged = [...prev];
      for (const file of incomingFiles) {
        const sig = getFileSignature(file);
        if (!existingSigs.has(sig)) {
          existingSigs.add(sig);
          merged.push(file);
        }
      }
      if (merged.length > MAX_MEETING_AUDIO_FILES) {
        setAiError(
          `녹음 파일은 한 번에 최대 ${MAX_MEETING_AUDIO_FILES}개까지 선택할 수 있습니다.`
        );
        return merged.slice(0, MAX_MEETING_AUDIO_FILES);
      }
      const totalBytes = merged.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes > MAX_TOTAL_MEETING_AUDIO_BYTES) {
        setAiError('첨부된 녹음 파일의 합산 크기는 200MB 이하만 지원됩니다.');
      } else {
        setAiError(null);
      }
      return merged;
    });
  };

  // 전역 미니 플로팅 녹음 바에서 완료 시 해당 회의록 패널의 AI 모달 자동 오픈 및 파일 수신
  useEffect(() => {
    const tryConsumeDelivery = (candidate: PendingRecordedDelivery | null) => {
      if (!candidate || candidate.files.length === 0) return;
      const ctx = candidate.context;
      if (ctx) {
        if (ctx.scope !== scope) return;
        if (ctx.scope === 'EVENT_TF' && ctx.eventId && event?.id !== ctx.eventId) {
          return;
        }
      }
      const consumed = meetingRecorderController.consumePendingDelivery(
        candidate.id
      );
      if (!consumed) return;
      if (consumed.context?.meetingDate) {
        setAiMeetingDate(consumed.context.meetingDate);
      }
      if (consumed.context?.location) {
        setAiLocation(consumed.context.location);
      }
      appendAudioFiles(consumed.files);
      setAiAccessCodeDraft(unifiedApi.aiAccessCode || '');
      setNeedsAccessCodePrompt(false);
      setAiError(null);
      setAiModalOpen(true);
    };

    tryConsumeDelivery(meetingRecorderController.peekPendingDelivery());
    const handler = (evt: Event) => {
      tryConsumeDelivery(
        (evt as CustomEvent<PendingRecordedDelivery>).detail
      );
    };
    window.addEventListener(MEETING_RECORDING_READY_EVENT, handler);
    return () => {
      window.removeEventListener(MEETING_RECORDING_READY_EVENT, handler);
    };
  }, [scope, event?.id, unifiedApi.aiAccessCode]);

  // 회의록 문서화 · 파일 생성 모달 상태 (#1)
  const [docExportNote, setDocExportNote] = useState<MeetingNote | null>(null);
  const [docExportRunning, setDocExportRunning] = useState(false);
  const [docExportError, setDocExportError] = useState<string | null>(null);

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
        n.transcript || '',
        ...n.agendaItems,
        ...n.decisions,
        ...n.actionItems.map((a) => a.text),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [notes, searchQuery]);

  const effectiveExpandedSet = useMemo(() => {
    const valid = expandedIds.filter((id) =>
      filteredNotes.some((n) => n.id === id)
    );
    if (!hasInteractedWithNotes && valid.length === 0 && filteredNotes[0]?.id) {
      return new Set([filteredNotes[0].id]);
    }
    return new Set(valid);
  }, [expandedIds, filteredNotes, hasInteractedWithNotes]);

  const toggleNoteExpanded = (noteId: string) => {
    setHasInteractedWithNotes(true);
    setExpandedIds((prev) => {
      const base =
        !hasInteractedWithNotes && prev.length === 0 && filteredNotes[0]?.id
          ? [filteredNotes[0].id]
          : prev;
      return base.includes(noteId)
        ? base.filter((id) => id !== noteId)
        : [...base, noteId];
    });
  };

  const revealNoteById = (noteId: string) => {
    setHasInteractedWithNotes(true);
    setExpandedIds((prev) => (prev.includes(noteId) ? prev : [...prev, noteId]));
  };

  const openCreateManualModal = (prefill?: Omit<MeetingDraftPrefill, 'nonce'>) => {
    const monthNum = Number(today.split('-')[1]) || 1;
    setEditingNoteId(null);
    setFTitle(
      prefill?.title ||
        (scope === 'EVENT_TF' && event
          ? `${event.title} TF 회의록`
          : `${activeTerm.name} ${monthNum}월 월례회 회의록`)
    );
    setFDate(prefill?.meetingDate || today);
    setFLocation(scope === 'EVENT_TF' ? event?.location || '청년부실' : '청년부실');
    setFAttendees(
      scope === 'EVENT_TF' && defaultTfMemberIds.length > 0
        ? defaultTfMemberIds
        : standingExecMemberIds.length > 0
        ? standingExecMemberIds
        : [currentMember.id]
    );
    setFSummary(prefill?.summary || '');
    setFAgendaText(prefill?.agendaItems ? prefill.agendaItems.join('\n') : '');
    setFDecisionsText('');
    setFBody(prefill?.body || '');
    setFEventOpinions(
      prefill?.eventOpinions
        ? prefill.eventOpinions
        : scope === 'MONTHLY'
        ? buildDefaultMonthlyEventOpinions(
            snapshot,
            activeTerm,
            (prefill?.meetingDate || today).slice(0, 7)
          )
        : []
    );
    setFEtcNotes(prefill?.etcNotes || '');
    setFTranscript('');
    setFActions([]);
    setFNewActionText('');
    setFNewActionOwnerId('');
    setFNewActionDue(event?.startDate || '');
    setFAudioFileName(undefined);
    setFAudioDriveFileId(undefined);
    setFAudioFileUrl(undefined);
    setFAudioFiles([]);
    setFGeneratedByAi(false);
    setFAiModelUsed(undefined);
    setEditorOpen(true);
  };

  const handledDraftNonceRef = useRef<number>(0);
  useEffect(() => {
    if (
      !externalDraftRequest ||
      !canEdit ||
      externalDraftRequest.nonce === handledDraftNonceRef.current
    ) {
      return;
    }
    handledDraftNonceRef.current = externalDraftRequest.nonce;
    openCreateManualModal(externalDraftRequest);
  }, [externalDraftRequest, canEdit]);

  const handledOpenAiNonceRef = useRef<number>(0);
  useEffect(() => {
    if (
      !externalOpenAiNonce ||
      !canEdit ||
      externalOpenAiNonce === handledOpenAiNonceRef.current
    ) {
      return;
    }
    handledOpenAiNonceRef.current = externalOpenAiNonce;
    openAiAudioModal();
  }, [externalOpenAiNonce, canEdit]);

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
    setFEventOpinions(
      note.eventOpinions && note.eventOpinions.length > 0
        ? note.eventOpinions
        : scope === 'MONTHLY'
        ? buildDefaultMonthlyEventOpinions(
            snapshot,
            activeTerm,
            (note.monthKey || note.meetingDate || today).slice(0, 7)
          )
        : []
    );
    setFEtcNotes(note.etcNotes || '');
    setFTranscript(note.transcript || '');
    setFActions(note.actionItems);
    setFNewActionText('');
    setFNewActionOwnerId('');
    setFNewActionDue(event?.startDate || '');
    setFAudioFileName(note.audioFileName);
    setFAudioDriveFileId(note.audioDriveFileId);
    setFAudioFileUrl(note.audioFileUrl);
    setFAudioFiles(getNoteAudioAttachments(note));
    setFGeneratedByAi(Boolean(note.generatedByAi));
    setFAiModelUsed(note.aiModelUsed);
    setEditorOpen(true);
  };

  const openAiAudioModal = () => {
    setAiAudioFiles([]);
    setAiMeetingDate(today);
    setAiLocation(scope === 'EVENT_TF' ? event?.location || '청년부실' : '청년부실');
    setAiAttachToDrive(Boolean(scope === 'EVENT_TF' && event && onUploadAudioToDrive));
    setAiAccessCodeDraft(unifiedApi.aiAccessCode || '');
    setNeedsAccessCodePrompt(false);
    setAiStage(null);
    setAiProgressDetail(null);
    setAiError(null);
    setAiTranscriptCheckpoint(null);
    setAiDriveUploadCache(null);
    setAiModalOpen(true);
  };

  const currentAiFilesKey = useMemo(
    () => aiAudioFiles.map(getFileSignature).join('|'),
    [aiAudioFiles]
  );

  const activeCheckpointTranscript =
    aiTranscriptCheckpoint &&
    currentAiFilesKey &&
    aiTranscriptCheckpoint.filesKey === currentAiFilesKey
      ? aiTranscriptCheckpoint.transcript
      : undefined;

  const handleOpenDraftWithTranscriptOnly = () => {
    if (!activeCheckpointTranscript) return;
    const driveMap = new Map<number, DriveFileItem>(
      aiDriveUploadCache?.filesKey === currentAiFilesKey
        ? aiDriveUploadCache.uploads
        : []
    );
    const savedAttachments: MeetingAudioAttachment[] = aiAudioFiles.map(
      (file, idx) => {
        const driveItem = driveMap.get(idx);
        return {
          fileName: file.name,
          driveFileId: driveItem?.driveFileId,
          fileUrl: driveItem?.webViewLink,
          sizeBytes: file.size,
        };
      }
    );
    const fallbackAttendees =
      scope === 'EVENT_TF' && defaultTfMemberIds.length > 0
        ? defaultTfMemberIds
        : [currentMember.id];

    setEditingNoteId(null);
    setFTitle(
      scope === 'EVENT_TF' && event
        ? `${event.title} TF 회의록 (${aiMeetingDate})`
        : `${aiMeetingDate} 월례회 회의록`
    );
    setFDate(aiMeetingDate);
    setFLocation(aiLocation.trim());
    setFAttendees(fallbackAttendees);
    setFSummary('');
    setFAgendaText('');
    setFDecisionsText('');
    setFBody('');
    setFTranscript(activeCheckpointTranscript);
    setFActions([]);
    setFNewActionText('');
    setFNewActionOwnerId('');
    setFNewActionDue(event?.startDate || '');
    setFAudioFiles(savedAttachments);
    setFAudioFileName(formatAudioAttachmentSummary(savedAttachments));
    setFAudioDriveFileId(savedAttachments[0]?.driveFileId);
    setFAudioFileUrl(savedAttachments[0]?.fileUrl);
    setFGeneratedByAi(true);
    setFAiModelUsed('gemini-3.5-transcribe');
    setAiModalOpen(false);
    setEditorOpen(true);
    onToast('확보된 원문 녹취록으로 초안을 열었습니다.');
  };

  const handlePickAudioFiles = (pickedList: FileList | null) => {
    if (!pickedList || pickedList.length === 0) return;
    const incoming = Array.from(pickedList).sort((a, b) =>
      a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' })
    );

    const existingSigs = new Set(aiAudioFiles.map(getFileSignature));
    const merged = [...aiAudioFiles];
    for (const file of incoming) {
      const sig = getFileSignature(file);
      if (!existingSigs.has(sig)) {
        existingSigs.add(sig);
        merged.push(file);
      }
    }

    if (merged.length > MAX_MEETING_AUDIO_FILES) {
      setAiError(
        `녹음 파일은 한 번에 최대 ${MAX_MEETING_AUDIO_FILES}개까지 선택할 수 있습니다.`
      );
      setAiAudioFiles(merged.slice(0, MAX_MEETING_AUDIO_FILES));
    } else {
      const totalBytes = merged.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes > MAX_TOTAL_MEETING_AUDIO_BYTES) {
        setAiError('첨부된 녹음 파일의 합산 크기는 200MB 이하만 지원됩니다.');
      } else {
        setAiError(null);
      }
      setAiAudioFiles(merged);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleMoveAudioFile = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= aiAudioFiles.length) return;
    setAiAudioFiles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleRemoveAudioFile = (index: number) => {
    setAiAudioFiles((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      const totalBytes = next.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes <= MAX_TOTAL_MEETING_AUDIO_BYTES) {
        setAiError(null);
      }
      return next;
    });
  };

  const handleSelectSampleAudio = () => {
    const fileName =
      scope === 'EVENT_TF' && event
        ? `${event.title.replace(/\s+/g, '_')}_TF회의_녹음샘플.m4a`
        : `${today.slice(0, 7)}_청년부_월례회_녹음샘플.m4a`;
    const sampleBlob = new Blob(['DEMO_AUDIO_SAMPLE'], { type: 'audio/mp4' });
    const sampleFile = new File([sampleBlob], fileName, { type: 'audio/mp4' });
    setAiAudioFiles([sampleFile]);
    setAiError(null);
  };

  const executeAiGeneration = async (accessCodeOverride?: string) => {
    if (aiAudioFiles.length === 0) {
      setAiError('회의 녹음 파일(.m4a, .mp3, .wav 등)을 선택해 주세요.');
      return;
    }

    const totalBytes = aiAudioFiles.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes > MAX_TOTAL_MEETING_AUDIO_BYTES) {
      setAiError('첨부된 녹음 파일의 합산 크기는 200MB 이하만 지원됩니다.');
      return;
    }

    setAiRunning(true);
    setAiError(null);
    setAiStage(activeCheckpointTranscript ? 'structuring' : 'uploading');
    setAiProgressDetail(null);

    const filesKeyForRun = currentAiFilesKey;

    try {
      const driveUploadedMap = new Map<number, DriveFileItem>(
        aiDriveUploadCache?.filesKey === filesKeyForRun
          ? aiDriveUploadCache.uploads
          : []
      );
      if (
        driveUploadedMap.size === 0 &&
        scope === 'EVENT_TF' &&
        event &&
        aiAttachToDrive &&
        onUploadAudioToDrive
      ) {
        for (let idx = 0; idx < aiAudioFiles.length; idx++) {
          const audioFile = aiAudioFiles[idx];
          if (audioFile.size <= 64) continue;
          try {
            if (aiAudioFiles.length > 1) {
              setAiProgressDetail(
                `Google Drive 보관 중 (${idx + 1}/${aiAudioFiles.length})`
              );
            }
            const controller = new AbortController();
            const uploaded = await onUploadAudioToDrive({
              eventId: event.id,
              file: audioFile,
              sharePublic: false,
              onProgress: () => undefined,
              signal: controller.signal,
            });
            if (uploaded) {
              driveUploadedMap.set(idx, uploaded);
            }
          } catch {
            // 녹음 Drive 백업이 실패하더라도 AI 초안 생성은 계속 진행
          }
        }
        if (driveUploadedMap.size > 0) {
          setAiDriveUploadCache({
            filesKey: filesKeyForRun,
            uploads: Array.from(driveUploadedMap.entries()),
          });
        }
      }

      const firstDriveFile = driveUploadedMap.get(0);
      const draft = await generateMeetingMinutesFromAudio({
        snapshot,
        activeTerm,
        scope,
        event,
        meetingDate: aiMeetingDate,
        audioFiles: aiAudioFiles,
        driveFileId: firstDriveFile?.driveFileId,
        temporaryTestApiKey: aiTempKey.trim() || undefined,
        accessCodeOverride,
        cachedTranscript: activeCheckpointTranscript,
        onTranscriptReady: (transcript) => {
          setAiTranscriptCheckpoint({ filesKey: filesKeyForRun, transcript });
        },
        onStageChange: setAiStage,
        onProgressDetail: setAiProgressDetail,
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

      const savedAttachments: MeetingAudioAttachment[] = aiAudioFiles.map(
        (file, idx) => {
          const driveItem = driveUploadedMap.get(idx);
          return {
            fileName: file.name,
            driveFileId: driveItem?.driveFileId,
            fileUrl: driveItem?.webViewLink,
            sizeBytes: file.size,
          };
        }
      );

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
      setFTranscript(draft.transcript || '');
      setFActions(mappedActions);
      setFNewActionText('');
      setFNewActionOwnerId('');
      setFNewActionDue(event?.startDate || '');
      setFAudioFiles(savedAttachments);
      setFAudioFileName(formatAudioAttachmentSummary(savedAttachments));
      setFAudioDriveFileId(savedAttachments[0]?.driveFileId);
      setFAudioFileUrl(savedAttachments[0]?.fileUrl);
      setFGeneratedByAi(true);
      setFAiModelUsed(draft.modelUsed);

      setNeedsAccessCodePrompt(false);
      setAiTranscriptCheckpoint(null);
      setAiDriveUploadCache(null);
      setAiModalOpen(false);
      setEditorOpen(true);
      onToast(
        aiAudioFiles.length > 1
          ? `녹음 ${aiAudioFiles.length}개를 통합해 AI 회의록 초안을 생성했습니다.`
          : 'AI 회의록 초안을 생성했습니다. 내용을 확인 후 저장하세요.'
      );
    } catch (err) {
      if (err instanceof ReceiptAccessCodeError) {
        setNeedsAccessCodePrompt(true);
        setAiError(err.message);
      } else {
        setNeedsAccessCodePrompt(false);
        setAiError(
          err instanceof Error
            ? err.message
            : '녹음 분석 중 오류가 발생했습니다. 다시 시도해 주세요.'
        );
      }
    } finally {
      setAiRunning(false);
      setAiStage(null);
      setAiProgressDetail(null);
    }
  };

  const handleRunAiGeneration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsAccessCodePrompt) {
      const pendingCode = sanitizeAiAccessCode(aiAccessCodeDraft);
      if (!pendingCode) {
        setAiError('부서 접근 코드를 입력해 주세요.');
        return;
      }
      updateUnifiedApi({ aiAccessCode: pendingCode });
      await executeAiGeneration(pendingCode);
      return;
    }
    await executeAiGeneration();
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
      eventOpinions:
        scope === 'MONTHLY' && fEventOpinions.length > 0
          ? fEventOpinions.map((op) => ({
              ...op,
              opinion: op.opinion.trim(),
            }))
          : undefined,
      etcNotes:
        scope === 'MONTHLY' && fEtcNotes.trim() ? fEtcNotes.trim() : undefined,
      transcript: fTranscript.trim() || undefined,
      decisions: fDecisionsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      actionItems: fActions,
      audioDriveFileId: fAudioDriveFileId,
      audioFileName: fAudioFileName,
      audioFileUrl: fAudioFileUrl,
      audioFiles: fAudioFiles.length > 0 ? fAudioFiles : undefined,
      documentDriveFileId: existing?.documentDriveFileId,
      documentFileName: existing?.documentFileName,
      documentFileUrl: existing?.documentFileUrl,
      generatedByAi: fGeneratedByAi,
      aiModelUsed: fAiModelUsed,
      authorMemberId: existing?.authorMemberId || currentMember.id,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    onSaveNote(note);
    revealNoteById(note.id);
    setEditorOpen(false);
  };

  const openDocExportModal = (note: MeetingNote) => {
    setDocExportError(null);
    setDocExportNote(note);
  };

  const handleCreateDriveDocument = async (note: MeetingNote) => {
    if (!onCreateMeetingDocOnDrive) return;
    setDocExportRunning(true);
    setDocExportError(null);
    try {
      const htmlContent = buildMeetingNoteDocumentHtml(
        note,
        snapshot,
        activeTerm,
        event
      );
      const fileName = buildMeetingNoteDocFileName(note);
      const created = await onCreateMeetingDocOnDrive(note, htmlContent, fileName);
      if (created) {
        const nextNote: MeetingNote = {
          ...note,
          documentDriveFileId: created.driveFileId,
          documentFileName: created.fileName,
          documentFileUrl: created.webViewLink,
          updatedAt: new Date().toISOString(),
        };
        onSaveNote(nextNote);
        setDocExportNote(nextNote);
        onToast(
          created.storageMode === 'google_docs'
            ? `Google Docs("${created.fileName}")를 Drive에 생성했습니다.`
            : `공식 회의록 문서("${created.fileName}")를 로컬 보관함에 생성했습니다.`
        );
      }
    } catch (err) {
      setDocExportError(
        err instanceof Error
          ? err.message
          : '문서 생성 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    } finally {
      setDocExportRunning(false);
    }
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

  const scopeTitle = scope === 'EVENT_TF' ? 'TF 회의록' : '월례회 회의록';

  return (
    <div className="@container space-y-2 md:space-y-4">
      {/* 상단 액션 & 검색 바 */}
      {notes.length > 0 && (
        <section className="@container space-y-3 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
          <div className="flex flex-col gap-2.5 @min-[520px]:flex-row @min-[520px]:items-center @min-[520px]:justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <h3 className="text-ko-wrap text-[1rem] font-bold tracking-tight text-[#191F28] @min-[520px]:text-[1.0625rem]">
                {scopeTitle}
              </h3>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[0.6875rem] font-bold text-[#1B64DA] tabular-nums">
                {notes.length}건
              </span>
            </div>

            {canEdit && !hideHeaderCreateActions && (
              <div className="grid shrink-0 grid-cols-1 gap-2 @min-[340px]:grid-cols-2 @min-[520px]:flex @min-[520px]:items-center">
                <button
                  type="button"
                  onClick={openAiAudioModal}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-2 text-[0.78125rem] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>AI 회의록</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateManualModal()}
                  className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[0.78125rem] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>직접 작성</span>
                </button>
              </div>
            )}
          </div>

          <div className="relative">
            <label htmlFor={searchInputId} className="sr-only">
              회의록 검색
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
            />
            <input
              id={searchInputId}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="회의 제목 · 안건 · 결정사항 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-9 pl-8 text-[0.78125rem] text-[#191F28] focus:border-[#3182F6] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="검색어 지우기"
                className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-[#8B95A1] hover:text-[#191F28]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* 회의록 목록 */}
      {filteredNotes.length === 0 ? (
        <div className="bg-white p-4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={
              searchQuery ? (
                <Search className="h-5 w-5" />
              ) : (
                <FileText className="h-5 w-5 text-[#3182F6]" />
              )
            }
            title={
              searchQuery
                ? '일치하는 회의록이 없습니다'
                : scope === 'EVENT_TF'
                ? '아직 TF 회의록이 없습니다'
                : '아직 월례회 회의록이 없습니다'
            }
            action={
              searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[0.78125rem] font-semibold text-white"
                >
                  검색 초기화
                </button>
              ) : canEdit ? (
                <button
                  type="button"
                  onClick={openAiAudioModal}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[0.78125rem] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>AI 회의록</span>
                </button>
              ) : undefined
            }
            secondaryAction={
              !searchQuery && canEdit ? (
                <button
                  type="button"
                  onClick={() => openCreateManualModal()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[0.78125rem] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>직접 작성</span>
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-2 md:space-y-3">
          {filteredNotes.map((note) => {
            const expanded = effectiveExpandedSet.has(note.id);
            const author = memberById.get(note.authorMemberId);
            const doneActions = note.actionItems.filter((a) => a.done).length;
            const noteAudioSummary = formatAudioAttachmentSummary(
              getNoteAudioAttachments(note)
            );
            const panelId = `${uid}-note-panel-${note.id}`;

            return (
              <article
                key={note.id}
                className="@container overflow-hidden bg-white md:rounded-3xl md:border md:border-[#E5E8EB] md:shadow-xs"
              >
                {/* 요약 헤더 (시맨틱 <h4><button aria-expanded>로 비표준 중첩 제거) */}
                <div className="space-y-1.5 px-4 py-3.5 md:px-5 md:py-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[0.6875rem] font-bold text-[#4E5968] tabular-nums">
                      <Calendar className="h-3 w-3 shrink-0 text-[#6B7684]" aria-hidden="true" />
                      <span>{note.meetingDate}</span>
                    </span>
                    {note.generatedByAi && (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F3E8FF] px-2 py-0.5 text-[0.6875rem] font-bold text-[#6D28D9]">
                        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>AI</span>
                      </span>
                    )}
                    {noteAudioSummary && (
                      <span className="inline-flex max-w-[11rem] shrink-0 items-center gap-1 rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[0.6875rem] font-semibold text-[#1B64DA]">
                        <FileAudio className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <FilenameTruncate filename={noteAudioSummary} />
                      </span>
                    )}
                    {note.actionItems.length > 0 && (
                      <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[0.6875rem] font-bold text-[#007A52] tabular-nums">
                        할 일 {doneActions}/{note.actionItems.length}
                      </span>
                    )}
                    {note.documentFileUrl && (
                      <a
                        href={note.documentFileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[0.6875rem] font-bold text-[#007A52] ring-1 ring-[#A7F3D0] transition hover:bg-[#D1FAE5]"
                      >
                        <FileCheck2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>공식 문서</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  <h4>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => toggleNoteExpanded(note.id)}
                      className="group flex w-full items-start justify-between gap-3 rounded-lg text-left transition hover:text-[#1B64DA]"
                    >
                      <span className="text-ko-wrap min-w-0 flex-1 text-[0.96875rem] font-bold text-[#191F28] group-hover:text-[#1B64DA]">
                        {note.title}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`mt-1 h-4.5 w-4.5 shrink-0 text-[#8B95A1] transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </h4>

                  {note.summary && (
                    <p className="text-ko-wrap line-clamp-2 text-[0.78125rem] leading-relaxed text-[#6B7684]">
                      {note.summary}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[0.71875rem] text-[#8B95A1]">
                    {note.location && (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{note.location}</span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
                      <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>참석 {note.attendeeMemberIds.length}명</span>
                    </span>
                    {author && (
                      <span className="whitespace-nowrap">작성 {author.name}</span>
                    )}
                  </div>
                </div>

                {/* 펼침 상세 본문 (hidden="until-found" + beforematch로 Ctrl+F 검색 복원) */}
                <UntilFoundDisclosure
                  id={panelId}
                  open={expanded}
                  onReveal={() => revealNoteById(note.id)}
                >
                  <div className="space-y-4 border-t border-[#F2F4F6] px-4 py-4 md:px-5">
                    {/* 참석자 & 녹음 파일 바 */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FAFBFD] px-3.5 py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="shrink-0 whitespace-nowrap text-[0.71875rem] font-bold text-[#6B7684]">
                          참석자
                        </span>
                        {note.attendeeMemberIds.length === 0 ? (
                          <span className="text-[0.71875rem] text-[#8B95A1]">미지정</span>
                        ) : (
                          note.attendeeMemberIds.map((id) => {
                            const m = memberById.get(id);
                            if (!m) return null;
                            return (
                              <span
                                key={id}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[0.71875rem] font-semibold text-[#333D4B] ring-1 ring-[#E5E8EB]"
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

                      {(() => {
                        const attachments = getNoteAudioAttachments(note);
                        if (attachments.length === 0) return null;
                        return (
                          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 text-[0.71875rem]">
                            {attachments.map((att, idx) =>
                              att.fileUrl ? (
                                <a
                                  key={`${att.fileName}-${idx}`}
                                  href={att.fileUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-lg bg-[#EEF5FF] px-2.5 py-1 font-bold text-[#1B64DA] hover:bg-[#DCEBFF]"
                                >
                                  <FileAudio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <FilenameTruncate
                                    filename={att.fileName}
                                    className="max-w-[11rem]"
                                  />
                                  <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                                </a>
                              ) : (
                                <span
                                  key={`${att.fileName}-${idx}`}
                                  className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-lg bg-[#F2F4F6] px-2.5 py-1 font-semibold text-[#4E5968]"
                                >
                                  <FileAudio className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" aria-hidden="true" />
                                  <FilenameTruncate
                                    filename={att.fileName}
                                    className="max-w-[12rem]"
                                  />
                                </span>
                              )
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* 주요 안건 & 확정 결정사항 2컬럼 (@container) */}
                    {(note.agendaItems.length > 0 || note.decisions.length > 0) && (
                      <div className="grid grid-cols-1 gap-3 @min-[540px]:grid-cols-2">
                        {note.agendaItems.length > 0 && (
                          <div className="min-w-0 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5">
                            <p className="mb-2 flex items-center gap-1.5 text-[0.75rem] font-bold text-[#4E5968] tabular-nums">
                              <FileText className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" aria-hidden="true" />
                              <span>주요 안건 ({note.agendaItems.length})</span>
                            </p>
                            <ol className="space-y-1.5 text-[0.8125rem] leading-relaxed text-[#333D4B]">
                              {note.agendaItems.map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#E8F3FF] text-[0.6875rem] font-bold text-[#1B64DA] tabular-nums">
                                    {idx + 1}
                                  </span>
                                  <span className="text-ko-wrap min-w-0 flex-1">{item}</span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {note.decisions.length > 0 && (
                          <div className="min-w-0 rounded-2xl border border-[#D1FAE5] bg-[#F2FBF7] p-3.5">
                            <p className="mb-2 flex items-center gap-1.5 text-[0.75rem] font-bold text-[#007A52] tabular-nums">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>확정 결정사항 ({note.decisions.length})</span>
                            </p>
                            <ul className="space-y-1.5 text-[0.8125rem] leading-relaxed text-[#191F28]">
                              {note.decisions.map((dec, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span
                                    aria-hidden="true"
                                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00A870]"
                                  />
                                  <span className="text-ko-wrap min-w-0 flex-1 font-medium">
                                    {dec}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 행사별 의견 (월례회 구조화 기록) */}
                    {note.eventOpinions && note.eventOpinions.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
                        <p className="text-[0.75rem] font-bold text-[#191F28] tabular-nums">
                          행사별 의견 ({note.eventOpinions.length})
                        </p>
                        <div className="space-y-2">
                          {note.eventOpinions.map((op) => {
                            const meta =
                              OPINION_KIND_META[op.kind] ||
                              OPINION_KIND_META.GENERAL;
                            return (
                              <div
                                key={op.id}
                                className="rounded-xl border border-[#ECEFF2] bg-white px-3 py-2.5"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-bold"
                                    style={{
                                      backgroundColor: meta.bg,
                                      color: meta.text,
                                    }}
                                  >
                                    {meta.label}
                                  </span>
                                  <span className="text-[13px] font-bold text-[#191F28]">
                                    {op.eventTitle}
                                  </span>
                                </div>
                                <p className="text-ko-wrap mt-1 whitespace-pre-line text-[12.5px] leading-relaxed text-[#333D4B]">
                                  {op.opinion.trim() || '기록된 의견 없음'}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 기타 논의사항 ('기타' 칸) */}
                    {note.etcNotes && note.etcNotes.trim() && (
                      <div className="rounded-2xl border border-[#F2F4F6] bg-white p-3.5">
                        <p className="mb-1.5 text-[0.75rem] font-bold text-[#6B7684]">
                          기타 논의사항
                        </p>
                        <p className="text-ko-wrap whitespace-pre-line text-[0.8125rem] leading-relaxed text-[#333D4B]">
                          {note.etcNotes.trim()}
                        </p>
                      </div>
                    )}

                    {/* 상세 회의 내용 */}
                    {note.body && (
                      <div className="rounded-2xl border border-[#F2F4F6] bg-white p-3.5">
                        <p className="mb-2 text-[0.75rem] font-bold text-[#6B7684]">
                          상세 회의 기록
                        </p>
                        <MeetingBodyView body={note.body} />
                      </div>
                    )}

                    {/* 원문 녹취록 (접힘 영역 · 필요 시 펼쳐서 발언 교차 확인) */}
                    {note.transcript && note.transcript.trim() && (
                      <details className="tds-details">
                        <summary>
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <FileAudio
                              className="h-3.5 w-3.5 shrink-0 text-[#3182F6]"
                              aria-hidden="true"
                            />
                            <span className="text-ko-wrap">원문 녹취록</span>
                            <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#6B7684] tabular-nums">
                              {note.transcript.trim().length.toLocaleString()}자
                            </span>
                          </span>
                        </summary>
                        <div className="space-y-2.5 border-t border-[#E5E8EB] bg-white p-3.5">
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(
                                    note.transcript || ''
                                  );
                                  onToast('원문 녹취록을 복사했습니다.');
                                } catch {
                                  onToast('클립보드 복사에 실패했습니다.');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 py-1 text-[0.71875rem] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
                            >
                              <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>녹취 복사</span>
                            </button>
                          </div>
                          <div className="text-ko-wrap max-h-72 overflow-y-auto whitespace-pre-line rounded-xl bg-[#FAFBFD] p-3 text-[0.78125rem] leading-relaxed text-[#4E5968]">
                            {note.transcript}
                          </div>
                        </div>
                      </details>
                    )}

                    {/* 후속 할 일 (Action Items) + TF 업무 스텝 1클릭 등록 */}
                    {note.actionItems.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
                        <p className="text-[0.78125rem] font-bold text-[#191F28] tabular-nums">
                          후속 할 일 ({doneActions}/{note.actionItems.length})
                        </p>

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
                                className="flex flex-col gap-2 px-3 py-2.5 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                  <button
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() => handleToggleActionDone(note, action.id)}
                                    aria-label={
                                      action.done ? '할 일 완료 해제' : '할 일 완료 체크'
                                    }
                                    aria-pressed={action.done}
                                    className="ui-target-btn flex shrink-0 items-center justify-center rounded-full text-[#3182F6] disabled:opacity-50"
                                  >
                                    {action.done ? (
                                      <CheckCircle2
                                        className="h-4.5 w-4.5 text-[#00A870]"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Circle
                                        className="h-4.5 w-4.5 text-[#C9CFD6]"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <p
                                      className={`text-ko-wrap text-[0.8125rem] font-semibold ${
                                        action.done
                                          ? 'text-[#8B95A1] line-through'
                                          : 'text-[#191F28]'
                                      }`}
                                    >
                                      {action.text}
                                    </p>
                                    {(ownerLabel || action.dueDate) && (
                                      <p className="mt-0.5 text-[0.71875rem] text-[#6B7684] tabular-nums">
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
                                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#007A52] transition hover:bg-[#D1FAE5]"
                                      >
                                        <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        <span>업무 연결됨</span>
                                        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                                      </button>
                                    ) : (
                                      canEdit && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onConvertActionToTask(note.id, action)
                                          }
                                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
                                        >
                                          <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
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

                    {/* AI 요약 → 공식 문서화 빠른 유도 바 */}
                    {note.generatedByAi && !note.documentFileUrl && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#DDD6FE] bg-[#FAF5FF] px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-2 text-[0.75rem] font-semibold text-[#5B21B6]">
                          <Sparkles className="h-4 w-4 shrink-0 text-[#7C3AED]" aria-hidden="true" />
                          <span className="text-ko-wrap">
                            AI 요약본이 준비되었습니다. 공식 문서(Google Docs · PDF · Word)로 보관하세요.
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openDocExportModal(note)}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#6D28D9] px-3 py-1.5 text-[0.75rem] font-bold text-white transition hover:bg-[#5B21B6]"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>문서 생성</span>
                        </button>
                      </div>
                    )}

                    {/* 하단 액션 바 */}
                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[#F2F4F6] pt-3">
                      <button
                        type="button"
                        onClick={() => openDocExportModal(note)}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[0.75rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>문서화 · 파일 생성</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyKakao(note)}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[0.75rem] font-semibold text-[#333D4B] hover:bg-[#F9FAFB]"
                      >
                        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>카톡 복사</span>
                      </button>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(note)}
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[0.75rem] font-semibold text-[#333D4B] hover:bg-[#F9FAFB]"
                          >
                            <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#FECDD3] bg-white px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#C81E2B] hover:bg-[#FFF0F1]"
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>삭제</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </UntilFoundDisclosure>
              </article>
            );
          })}
        </div>
      )}

      {/* ============================================================ */}
      {/* 1. 녹음 파일 → AI 회의록 자동 생성 모달                       */}
      {/* ============================================================ */}
      <TdsModal
        open={aiModalOpen}
        onClose={() => {
          if (!aiRunning) setAiModalOpen(false);
        }}
        title="녹음으로 AI 회의록 생성"
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                disabled={aiRunning}
                onClick={() => setAiModalOpen(false)}
                className="rounded-xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[0.8125rem] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                취소
              </button>
            }
            primary={
              <button
                type="submit"
                form={aiFormId}
                disabled={
                  aiRunning ||
                  aiAudioFiles.length === 0 ||
                  recorderBusyStatus !== 'idle'
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#3182F6] px-5 py-2.5 text-[0.875rem] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
              >
                {aiRunning ? (
                  <>
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                    <span>초안 생성 중...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {activeCheckpointTranscript
                        ? '녹취록으로 회의록 생성'
                        : 'AI 초안 생성'}
                    </span>
                  </>
                )}
              </button>
            }
          />
        }
      >
        <form id={aiFormId} onSubmit={handleRunAiGeneration} className="space-y-4">
          {/* 다중 파일 선택 및 순서 관리 영역 */}
          <div className="space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac"
              onChange={(e) => handlePickAudioFiles(e.target.files)}
              className="hidden"
            />

            <MeetingModalRecorderCard
              context={{
                scope,
                eventId: scope === 'EVENT_TF' ? event?.id : undefined,
                eventTitle: scope === 'EVENT_TF' ? event?.title : undefined,
                meetingDate: aiMeetingDate,
                location: aiLocation,
              }}
              hasExistingFiles={aiAudioFiles.length > 0}
              disabled={aiRunning}
              onPickFilesClick={() => fileInputRef.current?.click()}
              onRecordedFilesReady={appendAudioFiles}
              onMinimizeModal={() => setAiModalOpen(false)}
              onToast={onToast}
            />

            {aiAudioFiles.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[0.75rem] font-bold text-[#1B64DA] tabular-nums">
                    <FileAudio className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      녹음 {aiAudioFiles.length}개 ·{' '}
                      {formatFileSize(
                        aiAudioFiles.reduce((sum, f) => sum + f.size, 0)
                      )}
                    </span>
                  </div>
                  {aiAudioFiles.length < MAX_MEETING_AUDIO_FILES &&
                    recorderBusyStatus === 'idle' && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isInAppRecordingSupported() && (
                          <button
                            type="button"
                            disabled={aiRunning}
                            onClick={() =>
                              void meetingRecorderController.start({
                                scope,
                                eventId:
                                  scope === 'EVENT_TF' ? event?.id : undefined,
                                eventTitle:
                                  scope === 'EVENT_TF'
                                    ? event?.title
                                    : undefined,
                                meetingDate: aiMeetingDate,
                                location: aiLocation,
                              })
                            }
                            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#FFF5F6] px-2.5 py-1 text-[0.71875rem] font-bold text-[#C81E2B] ring-1 ring-[#FECDD3] transition hover:bg-[#FFE4E6] disabled:opacity-50"
                          >
                            <Mic className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>추가 녹음</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={aiRunning}
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[0.71875rem] font-bold text-[#1B64DA] ring-1 ring-[#BFDBFE] transition hover:bg-[#EEF5FF] disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>파일 추가</span>
                        </button>
                      </div>
                    )}
                </div>

                <ul className="space-y-1.5">
                  {aiAudioFiles.map((file, idx) => (
                    <li
                      key={getFileSignature(file)}
                      className="flex items-center gap-2 rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#E5E8EB]"
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#EEF5FF] text-[0.6875rem] font-bold text-[#1B64DA] tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <FilenameTruncate
                          filename={file.name}
                          sizeText={formatFileSize(file.size)}
                          className="max-w-full text-[0.78125rem] font-semibold text-[#191F28]"
                        />
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={aiRunning}
                          aria-label={`${file.name} 기기에 저장`}
                          onClick={() => downloadAudioFileLocally(file)}
                          className="ui-target-btn inline-flex items-center justify-center rounded-lg p-1 text-[#6B7684] transition hover:bg-[#EEF5FF] hover:text-[#1B64DA] disabled:opacity-30"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {aiAudioFiles.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={aiRunning || idx === 0}
                              aria-label={`${idx + 1}번 녹음 위로 이동`}
                              onClick={() => handleMoveAudioFile(idx, -1)}
                              className="ui-target-btn inline-flex items-center justify-center rounded-lg p-1 text-[#6B7684] transition hover:bg-[#F2F4F6] hover:text-[#191F28] disabled:opacity-30"
                            >
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={
                                aiRunning || idx === aiAudioFiles.length - 1
                              }
                              aria-label={`${idx + 1}번 녹음 아래로 이동`}
                              onClick={() => handleMoveAudioFile(idx, 1)}
                              className="ui-target-btn inline-flex items-center justify-center rounded-lg p-1 text-[#6B7684] transition hover:bg-[#F2F4F6] hover:text-[#191F28] disabled:opacity-30"
                            >
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={aiRunning}
                          aria-label={`${file.name} 제거`}
                          onClick={() => handleRemoveAudioFile(idx)}
                          className="ui-target-btn inline-flex items-center justify-center rounded-lg p-1 text-[#8B95A1] transition hover:bg-[#FFF0F1] hover:text-[#C81E2B] disabled:opacity-30"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!isSupabaseConfigured && aiAudioFiles.length === 0 && (
              <button
                type="button"
                disabled={aiRunning}
                onClick={handleSelectSampleAudio}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#F2F4F6] px-3 py-2 text-[0.75rem] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#6D28D9]" aria-hidden="true" />
                <span>샘플 녹음으로 체험</span>
              </button>
            )}
          </div>

          {/* 회의 일자 & 장소 */}
          <div className="grid grid-cols-1 gap-3 @min-[400px]:grid-cols-2">
            <div className="min-w-0 overflow-hidden">
              <label
                htmlFor={aiDateId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                회의 일자
              </label>
              <input
                id={aiDateId}
                type="date"
                required
                disabled={aiRunning}
                value={aiMeetingDate}
                onChange={(e) => setAiMeetingDate(e.target.value)}
                className="block w-full max-w-full min-w-0 appearance-none rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[16px] font-semibold focus:border-[#3182F6] focus:bg-white sm:text-[0.8125rem]"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={aiLocationId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                회의 장소
              </label>
              <input
                id={aiLocationId}
                type="text"
                disabled={aiRunning}
                value={aiLocation}
                onChange={(e) => setAiLocation(e.target.value)}
                placeholder="청년부실 / 온라인"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[16px] focus:border-[#3182F6] focus:bg-white sm:text-[0.8125rem]"
              />
            </div>
          </div>

          {scope === 'EVENT_TF' && event && onUploadAudioToDrive && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-2.5 text-[0.75rem] font-semibold text-[#333D4B]">
              <input
                type="checkbox"
                checked={aiAttachToDrive}
                onChange={(e) => setAiAttachToDrive(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded accent-[#3182F6]"
              />
              <span className="text-ko-wrap">녹음 원본 Google Drive 함께 보관</span>
            </label>
          )}

          {/* 청년부 공용 AI 연동 상태 또는 최초 1회 부서 접근 코드 입력 (상호 배타 · 단일 Primary CTA 준수) */}
          {!isSupabaseConfigured &&
            (needsAccessCodePrompt ? (
              <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#EEF5FF] p-3.5">
                <label
                  htmlFor={aiAccessCodeInputId}
                  className="flex items-center gap-1.5 text-[0.78125rem] font-bold text-[#1B64DA]"
                >
                  <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>부서 접근 코드 입력 (최초 1회)</span>
                </label>
                <input
                  id={aiAccessCodeInputId}
                  type="text"
                  value={aiAccessCodeDraft}
                  onChange={(e) => setAiAccessCodeDraft(e.target.value)}
                  placeholder="예: DJYOUTH2027"
                  autoComplete="off"
                  className="w-full rounded-xl border border-[#BFDBFE] bg-white px-3 py-2 font-mono text-[16px] font-semibold text-[#191F28] focus:border-[#3182F6] sm:text-[0.8125rem]"
                />
              </div>
            ) : hasUnifiedGeminiKey || hasUnifiedAccessCode ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B7EBD4] bg-[#E6F9F1]/70 px-3 py-2 text-[0.75rem] font-semibold text-[#007A52]">
                <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    {hasUnifiedGeminiKey
                      ? `개인 Gemini 연결됨 (${unifiedApi.geminiModel})`
                      : '청년부 공용 AI 연결됨'}
                  </span>
                </span>
              </div>
            ) : (
              <details className="tds-details">
                <summary>
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <KeyRound
                      className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]"
                      aria-hidden="true"
                    />
                    <span className="text-ko-wrap">개인 API 키 직접 사용 (선택)</span>
                  </span>
                </summary>
                <div className="border-t border-[#E5E8EB] bg-white p-3">
                  <label htmlFor={aiTempKeyId} className="sr-only">
                    임시 개인 Gemini API 키
                  </label>
                  <input
                    id={aiTempKeyId}
                    type="password"
                    value={aiTempKey}
                    onChange={(e) => setAiTempKey(e.target.value)}
                    placeholder="AIzaSy... (미입력 시 청년부 공용 AI 사용)"
                    autoComplete="off"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[16px] focus:border-[#3182F6] focus:bg-white sm:text-[0.78125rem]"
                  />
                </div>
              </details>
            ))}

          {/* 진행 단계 표시 */}
          {aiRunning && aiStage && (
            <div className="space-y-2.5 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[0.78125rem] font-bold text-[#1B64DA]">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                  <span>AI 초안 생성 중</span>
                </span>
                {aiProgressDetail && (
                  <span className="text-[0.71875rem] font-semibold text-[#4E5968] tabular-nums">
                    {aiProgressDetail}
                  </span>
                )}
              </div>
              <progress
                aria-label="AI 회의록 생성 진행 중"
                className="tds-progress"
              />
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
                      className={`flex items-center gap-2 text-[0.75rem] ${
                        isDone
                          ? 'font-semibold text-[#007A52]'
                          : isActive
                          ? 'font-bold text-[#1B64DA]'
                          : 'text-[#8B95A1]'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-bold tabular-nums ${
                          isDone
                            ? 'bg-[#00A870] text-white'
                            : isActive
                            ? 'bg-[#3182F6] text-white'
                            : 'bg-[#E5E8EB] text-[#8B95A1]'
                        }`}
                      >
                        {isDone ? '✓' : idx + 1}
                      </span>
                      <span className="text-ko-wrap min-w-0">{st.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {aiError && (
            <div
              role="alert"
              className="space-y-2 rounded-xl bg-[#FFF0F1] px-3 py-2.5 text-[0.75rem] font-semibold text-[#C81E2B]"
            >
              <p className="text-ko-wrap">{aiError}</p>
              {activeCheckpointTranscript && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#FECDD3] pt-2">
                  <span className="text-[0.6875rem] font-bold text-[#007A52] tabular-nums">
                    원문 녹취록 확보됨 ({activeCheckpointTranscript.length.toLocaleString()}자)
                  </span>
                  <button
                    type="button"
                    disabled={aiRunning}
                    onClick={handleOpenDraftWithTranscriptOnly}
                    className="rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[0.71875rem] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                  >
                    녹취록만 먼저 열기
                  </button>
                </div>
              )}
            </div>
          )}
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
            ? 'AI 회의록 초안 검토'
            : '새 회의록 작성'
        }
        contextMeta={
          <>
            <span className="truncate font-semibold text-[#333D4B]">
              {scope === 'EVENT_TF' && event ? event.title : activeTerm.name}
            </span>
            {fGeneratedByAi && (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F3E8FF] px-2 py-0.5 text-[0.6875rem] font-bold text-[#6D28D9]">
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>AI 초안</span>
              </span>
            )}
          </>
        }
        wide
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[0.8125rem] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
              >
                취소
              </button>
            }
            primary={
              <button
                type="submit"
                form={editorFormId}
                className="rounded-xl bg-[#3182F6] px-5 py-2.5 text-[0.875rem] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                {editingNoteId ? '수정 저장' : '회의록 저장'}
              </button>
            }
          />
        }
      >
        <form id={editorFormId} onSubmit={handleSaveEditor} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 @min-[520px]:grid-cols-[minmax(0,1fr)_minmax(9.5rem,auto)_minmax(8rem,10rem)]">
            <div className="min-w-0">
              <label
                htmlFor={fTitleId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                제목
              </label>
              <input
                id={fTitleId}
                type="text"
                required
                value={fTitle}
                onChange={(e) => setFTitle(e.target.value)}
                placeholder="예: 11월 월례회 회의록"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.84375rem] font-bold focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={fDateId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                회의 일자
              </label>
              <input
                id={fDateId}
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-2 text-[0.8125rem] font-semibold focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={fLocationId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                장소
              </label>
              <input
                id={fLocationId}
                type="text"
                value={fLocation}
                onChange={(e) => setFLocation(e.target.value)}
                placeholder="청년부실"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          {/* 참석자 선택 */}
          <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.75rem] font-bold text-[#4E5968] tabular-nums">
                참석자 ({fAttendees.length}명)
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-bold">
                {scope === 'EVENT_TF' && defaultTfMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFAttendees(defaultTfMemberIds)}
                    className="shrink-0 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2 py-1 text-[#1B64DA]"
                  >
                    TF 전체
                  </button>
                )}
                {standingExecMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFAttendees(standingExecMemberIds)}
                    className="shrink-0 whitespace-nowrap rounded-lg bg-[#F3E8FF] px-2 py-1 text-[#6D28D9]"
                  >
                    임원단
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFAttendees(snapshot.members.map((m) => m.id))
                  }
                  className="shrink-0 whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2 py-1 text-[#4E5968]"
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
                    aria-pressed={selected}
                    onClick={() =>
                      setFAttendees((prev) =>
                        prev.includes(m.id)
                          ? prev.filter((id) => id !== m.id)
                          : [...prev, m.id]
                      )
                    }
                    className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.71875rem] font-semibold transition ${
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
            <label
              htmlFor={fSummaryId}
              className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
            >
              핵심 요약
            </label>
            <textarea
              id={fSummaryId}
              rows={2}
              value={fSummary}
              onChange={(e) => setFSummary(e.target.value)}
              placeholder="핵심 결론 2~3문장 요약"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[480px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={fAgendaId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                주요 안건
              </label>
              <textarea
                id={fAgendaId}
                rows={4}
                value={fAgendaText}
                onChange={(e) => setFAgendaText(e.target.value)}
                placeholder={'줄바꿈으로 구분\n예: 수련회 장소 확정\n예: 예산 배정 검토'}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.78125rem] leading-relaxed focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={fDecisionsId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                확정 결정사항
              </label>
              <textarea
                id={fDecisionsId}
                rows={4}
                value={fDecisionsText}
                onChange={(e) => setFDecisionsText(e.target.value)}
                placeholder={'줄바꿈으로 한 건씩 입력\n예: 회비 3만원 확정'}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.78125rem] leading-relaxed focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          {scope === 'MONTHLY' ? (
            <>
              <MeetingEventOpinionsEditor
                snapshot={snapshot}
                activeTerm={activeTerm}
                opinions={fEventOpinions}
                etcNotes={fEtcNotes}
                onChangeOpinions={setFEventOpinions}
                onChangeEtcNotes={setFEtcNotes}
              />
              {fBody.trim() && (
                <details className="tds-details">
                  <summary>
                    <span>기존 자유 형식 상세 기록 보기·수정</span>
                  </summary>
                  <div className="border-t border-[#E5E8EB] bg-white p-3">
                    <textarea
                      id={fBodyId}
                      rows={5}
                      value={fBody}
                      onChange={(e) => setFBody(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] leading-relaxed focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                </details>
              )}
            </>
          ) : (
            <div>
              <label
                htmlFor={fBodyId}
                className="mb-1 block text-[0.75rem] font-semibold text-[#6B7684]"
              >
                상세 회의 내용
              </label>
              <textarea
                id={fBodyId}
                rows={8}
                value={fBody}
                onChange={(e) => setFBody(e.target.value)}
                placeholder="안건별 논의 배경, 의견, 구체적 수치, 결론"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.8125rem] leading-relaxed focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          )}

          {fTranscript.trim() && (
            <details className="tds-details">
              <summary>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <FileAudio
                    className="h-3.5 w-3.5 shrink-0 text-[#3182F6]"
                    aria-hidden="true"
                  />
                  <span className="text-ko-wrap">
                    원문 녹취록 확인·수정 ({fTranscript.trim().length.toLocaleString()}자)
                  </span>
                </span>
              </summary>
              <div className="border-t border-[#E5E8EB] bg-white p-3">
                <label htmlFor={fTranscriptId} className="sr-only">
                  원문 녹취록
                </label>
                <textarea
                  id={fTranscriptId}
                  rows={6}
                  value={fTranscript}
                  onChange={(e) => setFTranscript(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.78125rem] leading-relaxed text-[#4E5968] focus:border-[#3182F6] focus:bg-white"
                />
              </div>
            </details>
          )}

          {/* 후속 할 일 (Action Items) 편집 */}
          <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
            <span className="block text-[0.75rem] font-bold text-[#191F28] tabular-nums">
              후속 할 일 ({fActions.length}건)
            </span>

            {fActions.length > 0 && (
              <div className="space-y-1.5">
                {fActions.map((act) => {
                  const ownerName = act.ownerMemberId
                    ? memberById.get(act.ownerMemberId)?.name
                    : act.ownerNameHint;
                  return (
                    <div
                      key={act.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[0.78125rem]"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-ko-wrap font-semibold text-[#191F28]">
                          {act.text}
                        </p>
                        {(ownerName || act.dueDate) && (
                          <p className="text-[0.6875rem] text-[#6B7684] tabular-nums">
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
                        className="ui-target-btn flex shrink-0 items-center justify-center rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 @min-[540px]:grid-cols-[minmax(0,1fr)_minmax(6.5rem,auto)_minmax(9.5rem,auto)_auto]">
              <input
                type="text"
                aria-label="후속 할 일 내용"
                value={fNewActionText}
                onChange={(e) => setFNewActionText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddDraftAction();
                  }
                }}
                placeholder="후속 할 일 입력"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[0.78125rem] focus:border-[#3182F6]"
              />
              <div className="grid grid-cols-1 gap-2 @min-[340px]:grid-cols-[minmax(0,1fr)_minmax(9.5rem,1fr)] @min-[540px]:contents">
                <select
                  value={fNewActionOwnerId}
                  onChange={(e) => setFNewActionOwnerId(e.target.value)}
                  aria-label="할 일 담당자"
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2 py-2 text-[0.75rem] font-semibold focus:border-[#3182F6]"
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
                  aria-label="할 일 기한"
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2 py-2 text-[0.75rem] focus:border-[#3182F6]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddDraftAction}
                className="shrink-0 whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[0.75rem] font-bold text-white transition hover:bg-[#333D4B]"
              >
                추가
              </button>
            </div>
          </div>
        </form>
      </TdsModal>

      {/* ============================================================ */}
      {/* 3. 회의록 AI 요약 문서화 · 파일 생성 모달 (#1)                */}
      {/* ============================================================ */}
      <TdsModal
        open={Boolean(docExportNote)}
        onClose={() => {
          if (!docExportRunning) setDocExportNote(null);
        }}
        title="회의록 문서화 · 파일 생성"
        contextMeta={
          docExportNote ? (
            <>
              <span className="truncate font-semibold text-[#333D4B]">
                {docExportNote.title}
              </span>
              <span className="shrink-0 whitespace-nowrap text-[#8B95A1] tabular-nums">
                {docExportNote.meetingDate}
              </span>
              {docExportNote.generatedByAi && (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F3E8FF] px-2 py-0.5 text-[0.6875rem] font-bold text-[#6D28D9]">
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>AI 요약 포함</span>
                </span>
              )}
            </>
          ) : undefined
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="button"
                disabled={docExportRunning}
                onClick={() => setDocExportNote(null)}
                className="rounded-xl bg-[#191F28] px-5 py-2.5 text-[0.875rem] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
              >
                닫기
              </button>
            }
          />
        }
      >
        {docExportNote && (
          <div className="space-y-3.5">
            {/* 대상 문서 요약 */}
            <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5 text-[0.78125rem] text-[#4E5968]">
              <p className="text-ko-wrap font-bold text-[#191F28]">
                {docExportNote.title}
              </p>
              <p className="mt-1 text-[0.71875rem] text-[#6B7684]">
                저장 경로:{' '}
                <span className="font-semibold text-[#333D4B]">
                  {scope === 'EVENT_TF' && event
                    ? `${activeTerm.name} / 03_행사별_TF / ${event.title}`
                    : `${activeTerm.name} / 01_월례회_자료`}
                </span>
              </p>
              {docExportNote.summary && (
                <p className="text-ko-wrap mt-2 line-clamp-2 rounded-xl bg-white px-3 py-2 text-[0.75rem] leading-relaxed text-[#4E5968] ring-1 ring-[#E5E8EB]">
                  {docExportNote.summary}
                </p>
              )}
            </div>

            {docExportNote.documentFileUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-[0.78125rem] font-bold text-[#007A52]">
                  <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {docExportNote.documentFileName || '생성된 공식 문서'}
                  </span>
                </div>
                <a
                  href={docExportNote.documentFileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#007A52] px-3 py-1.5 text-[0.75rem] font-bold text-white transition hover:bg-[#006142]"
                >
                  <span>문서 열기</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </a>
              </div>
            )}

            {/* 4종 문서화 액션 */}
            <div className="grid grid-cols-1 gap-2.5">
              {onCreateMeetingDocOnDrive && (
                <button
                  type="button"
                  disabled={docExportRunning}
                  onClick={() => void handleCreateDriveDocument(docExportNote)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EEF5FF] px-4 py-3.5 text-left transition hover:bg-[#DCEBFF] disabled:opacity-60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#3182F6] text-white">
                      {docExportRunning ? (
                        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CloudUpload className="h-5 w-5" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[0.875rem] font-bold text-[#1B64DA]">
                        {docExportNote.documentFileUrl
                          ? 'Google Docs로 Drive 새 버전 생성'
                          : 'Google Docs로 Drive 자동 생성'}
                      </p>
                      <p className="text-ko-wrap mt-0.5 text-[0.71875rem] text-[#4E5968]">
                        AI 요약·안건·결정·후속 할 일이 정리된 편집 가능한 공식 문서를 Drive 폴더에 자동 저장
                      </p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[#1B64DA]" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                disabled={docExportRunning}
                onClick={() => {
                  const opened = openPrintableMeetingNote(
                    docExportNote,
                    snapshot,
                    activeTerm,
                    event
                  );
                  onToast(
                    opened
                      ? 'A4 공식 회의록 인쇄 창을 열었습니다. PDF 저장도 가능합니다.'
                      : '팝업이 차단되어 A4 HTML 문서 파일로 대신 다운로드했습니다.'
                  );
                }}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-left transition hover:bg-[#F9FAFB] disabled:opacity-60"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#191F28]">
                    <Printer className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[0.84375rem] font-bold text-[#191F28]">
                      A4 공식 회의록 인쇄 / PDF 저장
                    </p>
                    <p className="mt-0.5 text-[0.71875rem] text-[#6B7684]">
                      결재란(작성·회장·교역자) 포함 A4 공문서 양식 출력
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-[#8B95A1]" aria-hidden="true" />
              </button>

              <div className="grid grid-cols-1 gap-2.5 @min-[420px]:grid-cols-2">
                <button
                  type="button"
                  disabled={docExportRunning}
                  onClick={() => {
                    downloadMeetingNoteWordDoc(
                      docExportNote,
                      snapshot,
                      activeTerm,
                      event
                    );
                    onToast('Word / 한글 호환 공식 문서(.doc)를 다운로드했습니다.');
                  }}
                  className="flex items-center gap-2.5 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-left transition hover:bg-[#F9FAFB] disabled:opacity-60"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]">
                    <Download className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] font-bold text-[#191F28]">
                      Word 문서 (.doc)
                    </p>
                    <p className="text-[0.6875rem] text-[#6B7684]">
                      Word · 한글 편집용
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={docExportRunning}
                  onClick={() => {
                    downloadMeetingNoteMarkdown(
                      docExportNote,
                      snapshot,
                      activeTerm,
                      event
                    );
                    onToast('Markdown(.md) 회의록 파일을 다운로드했습니다.');
                  }}
                  className="flex items-center gap-2.5 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-left transition hover:bg-[#F9FAFB] disabled:opacity-60"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968]">
                    <FileCode2 className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] font-bold text-[#191F28]">
                      Markdown (.md)
                    </p>
                    <p className="text-[0.6875rem] text-[#6B7684]">
                      노션 · 깃허브 보관용
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {docExportError && (
              <p
                role="alert"
                className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[0.75rem] font-semibold text-[#C81E2B]"
              >
                {docExportError}
              </p>
            )}
          </div>
        )}
      </TdsModal>
    </div>
  );
};
