import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  FileCheck2,
  FileText,
  MapPin,
  Plus,
  Search,
  Send,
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
  MeetingEtcAgendaItem,
  MeetingEventOpinion,
  MeetingNote,
  MeetingNoteScope,
  MeetingRoleChecklistItem,
  Member,
  SendMeetingActionToWorkspaceParams,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import { compareIsoDates, todayPlainDateIso } from '../utils/temporalBridge';
import {
  CreateMeetingDocumentResult,
  DriveBackedMeetingAudioItem,
} from '../repositories/FileHubAdapter';
import {
  buildMeetingNoteDocFileName,
  buildMeetingNoteDocumentHtml,
} from '../utils/meetingNoteDocExporter';
import {
  buildDefaultTfRoleNotes,
  resolveMeetingEtcAgendas,
  resolveMeetingEventOpinionDateLabel,
} from '../utils/meetingMergeUtils';
import { ConfirmActionModal } from './ConfirmActionModal';
import {
  buildDefaultMonthlyEventOpinions,
  formatYearMonthKey,
  OPINION_KIND_META,
  resolveDefaultMonthlyMeetingYearMonth,
} from './MeetingEventOpinionsEditor';
import { resolveWorkspaceFileHref } from '../utils/googleAuthSession';
import { MeetingNoteEditorWorkspace } from './MeetingNoteEditorWorkspace';
import { MeetingAiRunMode } from '../repositories/MeetingAiAdapter';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  EmptyStateCard,
  ExpandableAttendeeChips,
  FilenameTruncate,
} from './UiPrimitives';
import { MeetingExportModal } from './workspace/MeetingExportModal';
import { MeetingSendToWorkspaceModal } from './workspace/MeetingSendToWorkspaceModal';
import {
  MEETING_RECORDING_READY_EVENT,
  meetingRecorderController,
  PendingRecordedDelivery,
} from '../utils/meetingAudioRecorder';

export interface MeetingDraftPrefill {
  nonce: number;
  title: string;
  monthKey?: string;
  meetingDate?: string;
  summary?: string;
  agendaItems?: string[];
  body?: string;
  eventOpinions?: MeetingEventOpinion[];
  etcAgendas?: MeetingEtcAgendaItem[];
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
  /** 회의록·월례회 할 일을 행사 작업실의 새 업무 또는 기존 업무 체크목록으로 보내기 */
  onSendActionToWorkspace?: (params: SendMeetingActionToWorkspaceParams) => void;
  /** TF 회의록 액션아이템을 1클릭으로 행사 작업실 업무 스텝에 등록 (레거시 폴백) */
  onConvertActionToTask?: (noteId: string, actionItem: MeetingActionItem) => void;
  /** TF 역할별 체크리스트 항목을 1클릭으로 행사 작업실 업무 스텝에 등록 */
  onConvertRoleChecklistToTask?: (params: {
    note: MeetingNote;
    roleKey: string;
    roleLabel: string;
    item: MeetingRoleChecklistItem;
  }) => string | undefined;
  /** 이미 변환된 업무를 바로 열기 */
  onOpenTask?: (taskId: string, eventId?: string) => void;
  /** 월례회·TF 회의 녹음 파일을 Google Drive(01_월례회_자료 또는 행사 폴더)에 백업할 때 사용 */
  onUploadMeetingAudioToDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
    file: File;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<MeetingAudioAttachment | null>;
  /** 월례회·TF 회의 녹음 폴더에 이미 백업된 녹음 파일 목록 조회 */
  onListMeetingAudioFromDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
  }) => Promise<DriveBackedMeetingAudioItem[]>;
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
  /** 월례회 브리핑 보드 등 외부에서 안건·본문 초안을 채워 작성 편집기를 바로 열 때 사용 */
  externalDraftRequest?: MeetingDraftPrefill | null;
  /** 상위 헤더에 단일 작성 버튼이 이미 고정되어 있을 때 목록 바의 중복 작성 버튼을 숨김 */
  hideHeaderCreateActions?: boolean;
  /** 인라인 편집기 열림/닫힘 상태를 상위에 알림 (월례회 브리핑 자동 숨김 등) */
  onEditingChange?: (editing: boolean) => void;
  onToast: (message: string) => void;
}

/** 회의록 본문 전용 L1 섹션 헤더 (15px ExtraBold — 하위 L2 소제목 13.5px Bold / L3 본문 13.5px Regular과 뚜렷한 3단 위계) */
const MeetingSectionHeader: React.FC<{
  label: string;
  count?: number | string;
  tone?: 'default' | 'blue' | 'emerald';
  icon?: React.ReactNode;
}> = ({ label, count, tone = 'default', icon }) => {
  const toneStyle =
    tone === 'emerald'
      ? { text: 'text-[#006B47]', badge: 'bg-white/90 text-[#007A52]' }
      : tone === 'blue'
      ? { text: 'text-brand-primary', badge: 'bg-brand-soft text-brand-primary' }
      : { text: 'text-ink-primary', badge: 'bg-surface-canvas text-ink-secondary' };

  return (
    <h5 className="flex items-center gap-t2 pb-0.5">
      {icon && <span className={`shrink-0 ${toneStyle.text}`}>{icon}</span>}
      <span
        className={`text-[15px] font-extrabold tracking-tight leading-snug ${toneStyle.text}`}
      >
        {label}
      </span>
      {count !== undefined && (
        <span
          className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums ${toneStyle.badge}`}
        >
          {count}
        </span>
      )}
    </h5>
  );
};

const MeetingBodyView: React.FC<{ body: string }> = ({ body }) => {
  const lines = body.split('\n');
  return (
    <div className="space-y-t2 text-[13.5px] font-normal leading-[1.65] text-ink-secondary">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return <div key={idx} className="h-1.5" aria-hidden="true" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h6
              key={idx}
              className="text-ko-wrap pt-3 text-[13.5px] font-bold tracking-tight text-ink-primary first:pt-0"
            >
              {trimmed.slice(4).trim()}
            </h6>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h6
              key={idx}
              className="text-ko-wrap pt-3.5 text-[13.5px] font-bold tracking-tight text-ink-primary first:pt-0"
            >
              {trimmed.slice(3).trim()}
            </h6>
          );
        }
        if (/^•\s*/.test(trimmed)) {
          return (
            <p
              key={idx}
              className="text-ko-wrap flex items-start gap-t2 pl-3 text-ink-secondary"
            >
              <span
                aria-hidden="true"
                className="mt-t3 h-1 w-1 shrink-0 rounded-full bg-[#9CA3AF]"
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
            <p
              key={idx}
              className="text-ko-wrap flex items-start gap-t2 pl-1.5 text-ink-secondary"
            >
              <span
                aria-hidden="true"
                className="mt-t3 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-primary/65"
              />
              <span className="min-w-0 flex-1">
                {hasLabel ? (
                  <>
                    <strong className="font-semibold text-ink-primary">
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
          <p key={idx} className="text-ko-wrap pl-1">
            {trimmed}
          </p>
        );
      })}
    </div>
  );
};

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
    const handleBeforeMatch = () => onReveal();
    el.addEventListener('beforematch', handleBeforeMatch);
    return () => el.removeEventListener('beforematch', handleBeforeMatch);
  }, [onReveal]);

  return (
    <div id={id} ref={containerRef}>
      {children}
    </div>
  );
};

function getNoteAudioAttachments(note: MeetingNote): MeetingAudioAttachment[] {
  if (Array.isArray(note.audioFiles) && note.audioFiles.length > 0) {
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

function formatMeetingNoteForKakao(
  note: MeetingNote,
  members: Member[],
  eventTitle?: string,
  eventById?: Map<string, Pick<EventItem, 'startDate' | 'endDate'>>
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
        const dateLabel = resolveMeetingEventOpinionDateLabel(op, eventById);
        const titleWithDate = dateLabel
          ? `${op.eventTitle} (${dateLabel})`
          : op.eventTitle;
        return `- [${tag}] ${titleWithDate}: ${op.opinion.trim() || '(의견 없음)'}`;
      }),
      ''
    );
  }
  const etcItems = resolveMeetingEtcAgendas(note);
  if (etcItems.length > 0) {
    lines.push(
      '■ 기타 안건',
      ...etcItems.map((item, idx) => {
        const heading = item.title.trim() || `안건 ${idx + 1}`;
        const body = item.content.trim();
        return body ? `${idx + 1}. ${heading}\n   ${body}` : `${idx + 1}. ${heading}`;
      }),
      ''
    );
  }
  if (note.roleNotes && note.roleNotes.length > 0) {
    const filledRoles = note.roleNotes.filter(
      (r) => r.memo.trim() || r.checklist.length > 0
    );
    if (filledRoles.length > 0) {
      lines.push('■ 역할별 체크리스트 · 메모');
      filledRoles.forEach((rn) => {
        lines.push(`[${rn.roleLabel}]`);
        rn.checklist.forEach((c) => {
          lines.push(`${c.done ? '✅' : '⬜'} ${c.text}`);
        });
        if (rn.memo.trim()) {
          lines.push(`메모: ${rn.memo.trim()}`);
        }
      });
      lines.push('');
    }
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
  onSendActionToWorkspace,
  onConvertActionToTask,
  onConvertRoleChecklistToTask,
  onOpenTask,
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onUploadAudioToDrive,
  onCreateMeetingDocOnDrive,
  externalDraftRequest,
  hideHeaderCreateActions = false,
  onEditingChange,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const searchInputId = `${uid}-note-search`;
  const today = todayPlainDateIso();

  const eventById = useMemo(
    () => new Map(snapshot.events.map((e) => [e.id, e])),
    [snapshot.events]
  );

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
  const [expandedIds, setExpandedIds] = useState<string[]>(() =>
    notes[0]?.id ? [notes[0].id] : []
  );
  const [hasInteractedWithNotes, setHasInteractedWithNotes] = useState(false);

  // 통합 인라인 편집기 상태 (수동 작성 + 하이브리드 녹음/AI 보충 + 실시간 역할 보드 통합)
  const [activeEditorState, setActiveEditorState] = useState<{
    note: MeetingNote;
    initialAudioFiles?: File[];
    initialRunMode?: MeetingAiRunMode;
  } | null>(null);

  useEffect(() => {
    onEditingChange?.(Boolean(activeEditorState));
  }, [activeEditorState, onEditingChange]);

  // 문서화 · 파일 생성 모달
  const [docExportNote, setDocExportNote] = useState<MeetingNote | null>(null);
  const [docExportRunning, setDocExportRunning] = useState(false);
  const [docExportError, setDocExportError] = useState<string | null>(null);
  const [pendingDeleteNote, setPendingDeleteNote] =
    useState<MeetingNote | null>(null);

  // 회의록·월례회 할 일 -> 작업실(새 업무 / 기존 업무 체크목록) 전송 모달 상태
  const [sendDraft, setSendDraft] = useState<{
    noteId: string;
    sourceKind: 'action' | 'role_checklist';
    text: string;
    actionItem?: MeetingActionItem;
    roleKey?: string;
    roleLabel?: string;
    roleChecklistItem?: MeetingRoleChecklistItem;
  } | null>(null);
  const [sendEventId, setSendEventId] = useState<string>('');
  const [sendTargetKind, setSendTargetKind] = useState<'NEW_TASK' | 'TASK_CHECKLIST'>('NEW_TASK');
  const [sendPhaseId, setSendPhaseId] = useState<string>('');
  const [sendTaskId, setSendTaskId] = useState<string>('');

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  const termPhases = useMemo(
    () =>
      snapshot.phases
        .filter((p) => p.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.phases, activeTerm.id]
  );

  const phaseNameById = useMemo(
    () => new Map(termPhases.map((p) => [p.id, p.name])),
    [termPhases]
  );

  const selectedEventTasks = useMemo(() => {
    if (!sendEventId) return [];
    const phaseOrder = new Map(termPhases.map((p, idx) => [p.id, idx]));
    return snapshot.tasks
      .filter((t) => t.eventId === sendEventId)
      .sort((a, b) => {
        const doneDiff = (a.status === 'DONE' ? 1 : 0) - (b.status === 'DONE' ? 1 : 0);
        if (doneDiff !== 0) return doneDiff;
        const pDiff = (phaseOrder.get(a.phaseId) ?? 99) - (phaseOrder.get(b.phaseId) ?? 99);
        if (pDiff !== 0) return pDiff;
        return compareIsoDates(a.dueDate, b.dueDate);
      });
  }, [snapshot.tasks, sendEventId, termPhases]);

  const openSendToWorkspaceModal = (draft: {
    noteId: string;
    sourceKind: 'action' | 'role_checklist';
    text: string;
    actionItem?: MeetingActionItem;
    roleKey?: string;
    roleLabel?: string;
    roleChecklistItem?: MeetingRoleChecklistItem;
  }) => {
    const defaultEvent =
      (scope === 'EVENT_TF' && event ? event : undefined) ||
      termEvents.find((e) => draft.text.includes(e.title)) ||
      termEvents.find((e) => compareIsoDates(e.startDate, today) >= 0) ||
      termEvents[0];
    const nextEventId = defaultEvent?.id || '';
    const defaultTasks = snapshot.tasks.filter((t) => t.eventId === nextEventId);
    const firstIncomplete = defaultTasks.find((t) => t.status !== 'DONE') || defaultTasks[0];

    setSendDraft(draft);
    setSendEventId(nextEventId);
    setSendTargetKind('NEW_TASK');
    setSendPhaseId(termPhases[0]?.id || '');
    setSendTaskId(firstIncomplete?.id || '');
  };

  useEffect(() => {
    if (!sendDraft) return;
    if (selectedEventTasks.length === 0) {
      setSendTaskId('');
      return;
    }
    if (!selectedEventTasks.some((t) => t.id === sendTaskId)) {
      setSendTaskId(selectedEventTasks[0].id);
    }
  }, [sendDraft, selectedEventTasks, sendTaskId]);

  const handleConfirmSendToWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendDraft || !onSendActionToWorkspace || !sendEventId) return;
    if (sendTargetKind === 'TASK_CHECKLIST' && !sendTaskId) return;
    onSendActionToWorkspace({
      noteId: sendDraft.noteId,
      sourceKind: sendDraft.sourceKind,
      actionItem: sendDraft.actionItem,
      roleKey: sendDraft.roleKey,
      roleLabel: sendDraft.roleLabel,
      roleChecklistItem: sendDraft.roleChecklistItem,
      eventId: sendEventId,
      targetKind: sendTargetKind,
      phaseId: sendTargetKind === 'NEW_TASK' ? sendPhaseId || termPhases[0]?.id : undefined,
      targetTaskId: sendTargetKind === 'TASK_CHECKLIST' ? sendTaskId : undefined,
    });
    setSendDraft(null);
  };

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

  const standingExecMemberIds = useMemo(
    () =>
      Array.from(
        new Set(
          snapshot.memberStandingRoles
            .filter((msr) => msr.termId === activeTerm.id)
            .map((msr) => msr.memberId)
        )
      ),
    [snapshot.memberStandingRoles, activeTerm.id]
  );

  const buildNewDraftNote = (
    prefill?: Omit<MeetingDraftPrefill, 'nonce'>
  ): MeetingNote => {
    const nowIso = new Date().toISOString();
    const meetingDate = prefill?.meetingDate || today;
    const defaultMonthlyYm = resolveDefaultMonthlyMeetingYearMonth(
      activeTerm,
      today
    );
    const resolvedMonthKey =
      scope === 'MONTHLY'
        ? prefill?.monthKey ||
          (prefill?.meetingDate
            ? prefill.meetingDate.slice(0, 7)
            : formatYearMonthKey(defaultMonthlyYm.year, defaultMonthlyYm.month))
        : undefined;
    const monthNum = resolvedMonthKey
      ? Number(resolvedMonthKey.slice(5, 7)) || defaultMonthlyYm.month
      : Number(meetingDate.split('-')[1]) || 1;
    const defaultAttendees =
      scope === 'EVENT_TF' && defaultTfMemberIds.length > 0
        ? defaultTfMemberIds
        : standingExecMemberIds.length > 0
        ? standingExecMemberIds
        : [currentMember.id];

    return {
      id: createId('mnote'),
      workspaceId: snapshot.workspace.id,
      termId: activeTerm.id,
      scope,
      eventId: scope === 'EVENT_TF' ? event?.id : undefined,
      monthKey: resolvedMonthKey,
      title:
        prefill?.title ||
        (scope === 'EVENT_TF' && event
          ? `${event.title} TF 회의록`
          : `${activeTerm.name} ${monthNum}월 월례회 회의록`),
      meetingDate,
      location: scope === 'EVENT_TF' ? event?.location || '청년부실' : '청년부실',
      attendeeMemberIds: defaultAttendees,
      agendaItems: prefill?.agendaItems || [],
      summary: prefill?.summary || '',
      body: prefill?.body || '',
      eventOpinions:
        scope === 'MONTHLY'
          ? prefill?.eventOpinions ||
            buildDefaultMonthlyEventOpinions(
              snapshot,
              activeTerm,
              resolvedMonthKey
            )
          : undefined,
      etcAgendas:
        scope === 'MONTHLY'
          ? prefill?.etcAgendas || resolveMeetingEtcAgendas({ etcNotes: prefill?.etcNotes })
          : undefined,
      etcNotes: scope === 'MONTHLY' ? prefill?.etcNotes || '' : undefined,
      roleNotes:
        scope === 'EVENT_TF'
          ? buildDefaultTfRoleNotes(snapshot, event)
          : undefined,
      decisions: [],
      actionItems: [],
      authorMemberId: currentMember.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  };

  const openCreateEditor = (
    prefill?: Omit<MeetingDraftPrefill, 'nonce'>,
    initialAudioFiles?: File[]
  ) => {
    setActiveEditorState({
      note: buildNewDraftNote(prefill),
      initialAudioFiles,
    });
  };

  const openEditEditor = (
    note: MeetingNote,
    options?: {
      initialAudioFiles?: File[];
      initialRunMode?: MeetingAiRunMode;
    }
  ) => {
    const hydrated: MeetingNote = {
      ...note,
      eventOpinions:
        scope === 'MONTHLY' &&
        (!note.eventOpinions || note.eventOpinions.length === 0)
          ? buildDefaultMonthlyEventOpinions(
              snapshot,
              activeTerm,
              (note.monthKey || note.meetingDate || today).slice(0, 7)
            )
          : note.eventOpinions,
      roleNotes:
        scope === 'EVENT_TF' && (!note.roleNotes || note.roleNotes.length === 0)
          ? buildDefaultTfRoleNotes(snapshot, event)
          : note.roleNotes,
    };
    setActiveEditorState({
      note: hydrated,
      initialAudioFiles: options?.initialAudioFiles,
      initialRunMode: options?.initialRunMode,
    });
  };

  // 외부 초안 요청 수신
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
    openCreateEditor(externalDraftRequest);
  }, [externalDraftRequest, canEdit]);

  // 전역 플로팅 녹음 바에서 완료된 파일 수신 시 통합 편집기 자동 오픈
  useEffect(() => {
    if (activeEditorState) return;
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
      openCreateEditor(
        {
          title:
            scope === 'EVENT_TF' && event
              ? `${event.title} TF 회의록`
              : `${activeTerm.name} ${Number((consumed.context?.meetingDate || today).slice(5, 7)) || 1}월 월례회 회의록`,
          meetingDate: consumed.context?.meetingDate || today,
        },
        consumed.files
      );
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
  }, [scope, event?.id, activeEditorState, activeTerm.name, today]);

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
        n.etcNotes || '',
        ...resolveMeetingEtcAgendas(n).map((a) => `${a.title} ${a.content}`),
        n.transcript || '',
        ...(n.eventOpinions || []).map(
          (o) =>
            `${o.eventTitle} ${resolveMeetingEventOpinionDateLabel(o, eventById)} ${o.opinion}`
        ),
        ...(n.roleNotes || []).map(
          (r) =>
            `${r.roleLabel} ${r.memo} ${r.checklist.map((c) => c.text).join(' ')}`
        ),
        ...n.agendaItems,
        ...n.decisions,
        ...n.actionItems.map((a) => a.text),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [notes, searchQuery, eventById]);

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

  const handleToggleActionDone = (note: MeetingNote, actionId: string) => {
    onSaveNote({
      ...note,
      actionItems: note.actionItems.map((a) =>
        a.id === actionId ? { ...a, done: !a.done } : a
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleToggleRoleChecklistInView = (
    note: MeetingNote,
    roleKey: string,
    itemId: string
  ) => {
    const nowIso = new Date().toISOString();
    onSaveNote({
      ...note,
      roleNotes: (note.roleNotes || []).map((rn) =>
        rn.roleKey === roleKey
          ? {
              ...rn,
              checklist: rn.checklist.map((c) =>
                c.id === itemId
                  ? {
                      ...c,
                      done: !c.done,
                      updatedAt: nowIso,
                      updatedByMemberId: currentMember.id,
                    }
                  : c
              ),
              updatedAt: nowIso,
            }
          : rn
      ),
      updatedAt: nowIso,
    });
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

  const handleCopyKakao = async (note: MeetingNote) => {
    try {
      const formatted = formatMeetingNoteForKakao(
        note,
        snapshot.members,
        event?.title,
        eventById
      );
      await navigator.clipboard.writeText(formatted);
      onToast('회의록 요약본을 클립보드에 복사했습니다.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const scopeTitle = scope === 'EVENT_TF' ? 'TF 회의록' : '월례회 회의록';

  // 통합 인라인 편집기(모바일 풀시트 / 데스크톱 넓은 편집 영역) 활성 시 바로 표시
  if (activeEditorState) {
    return (
      <MeetingNoteEditorWorkspace
        key={activeEditorState.note.id}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        scope={scope}
        event={event}
        initialNote={activeEditorState.note}
        initialAudioFiles={activeEditorState.initialAudioFiles}
        initialRunMode={activeEditorState.initialRunMode}
        onSaveNote={(saved) => {
          onSaveNote(saved);
          revealNoteById(saved.id);
        }}
        onClose={() => setActiveEditorState(null)}
        onConvertChecklistToTask={onConvertRoleChecklistToTask}
        onOpenTask={onOpenTask}
        onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
        onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
        onUploadAudioToDrive={onUploadAudioToDrive}
        onToast={onToast}
      />
    );
  }

  return (
    <div className="@container space-y-t5">
      {/* Zone 1 (Chrome): 캔버스 일체형 검색 + 단일 Primary CTA 레일 (작업실 임베드 시 중복 제목 숨김) */}
      {notes.length > 0 && (
        <section className="@container flex flex-col gap-t2 px-0.5 py-0.5 @min-[540px]:flex-row @min-[540px]:items-center @min-[540px]:justify-between">
          {scope !== 'EVENT_TF' && !hideHeaderCreateActions && (
            <div className="flex min-w-0 items-center gap-t2">
              <h3 className="type-zone-title text-ko-wrap">{scopeTitle}</h3>
              <span className="shrink-0 whitespace-nowrap rounded-md bg-white/90 px-2 py-0.5 text-[11.5px] font-bold text-ink-secondary ring-1 ring-line tabular-nums">
                {notes.length}건
              </span>
            </div>
          )}

          <div
            className={`flex min-w-0 flex-1 items-center justify-end gap-t2 ${
              scope === 'EVENT_TF' ? 'w-full' : '@min-[540px]:max-w-md'
            }`}
          >
            <div className="relative min-w-0 flex-1">
              <label htmlFor={searchInputId} className="sr-only">
                회의록 검색
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
              />
              <input
                id={searchInputId}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="회의록 검색"
                className="w-full rounded-xl border border-line-strong bg-white py-2 pr-9 pl-8 text-[16px] text-ink-primary outline-none transition focus:border-brand-primary sm:text-[13px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="검색어 지우기"
                  className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-ink-subtle hover:text-ink-primary"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {canEdit && !hideHeaderCreateActions && (
              <button
                type="button"
                onClick={() => openCreateEditor()}
                className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-1.5 text-[12px] font-bold text-white shadow-2xs touch-manipulation transition hover:bg-brand-primary-hover active:scale-[0.97]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>회의록 작성</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* 회의록 목록 */}
      {filteredNotes.length === 0 ? (
        <div className="bg-white p-t4 md:bg-transparent md:p-0">
          <EmptyStateCard
            icon={
              searchQuery ? (
                <Search className="h-5 w-5" />
              ) : (
                <FileText className="h-5 w-5 text-brand-primary" />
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
                  className="whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[0.78125rem] font-semibold text-white"
                >
                  검색 초기화
                </button>
              ) : canEdit && !hideHeaderCreateActions ? (
                <button
                  type="button"
                  onClick={() => openCreateEditor()}
                  className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[0.8125rem] font-bold text-white transition hover:bg-brand-primary-hover"
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>회의록 작성</span>
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-t2 md:space-y-t3">
          {filteredNotes.map((note) => {
            const expanded = effectiveExpandedSet.has(note.id);
            const author = memberById.get(note.authorMemberId);
            const doneActions = note.actionItems.filter((a) => a.done).length;
            const roleChecklistStats = (note.roleNotes || []).reduce(
              (acc, r) => ({
                total: acc.total + r.checklist.length,
                done: acc.done + r.checklist.filter((c) => c.done).length,
              }),
              { total: 0, done: 0 }
            );
            const totalChecklistAndActions =
              roleChecklistStats.total + note.actionItems.length;
            const doneChecklistAndActions =
              roleChecklistStats.done + doneActions;
            const panelId = `${uid}-note-panel-${note.id}`;

            const noteAudioAttachments = getNoteAudioAttachments(note);
            const noteMenuItems: ActionOverflowMenuItem[] = [];
            if (
              canEdit &&
              (noteAudioAttachments.length > 0 ||
                Boolean(onListMeetingAudioFromDrive))
            ) {
              noteMenuItems.push({
                id: 'reanalyze_audio',
                label: '녹음 다시 분석',
                icon: <Sparkles className="h-4 w-4 text-brand-primary" />,
                onClick: () =>
                  openEditEditor(note, { initialRunMode: 'overwrite' }),
              });
            }
            if (canEdit) {
              noteMenuItems.push({
                id: 'export',
                label: '문서화 · 내보내기',
                icon: <FileText className="h-4 w-4 text-brand-primary" />,
                onClick: () => {
                  setDocExportError(null);
                  setDocExportNote(note);
                },
              });
            }
            noteMenuItems.push({
              id: 'copy_kakao',
              label: '카톡 요약 복사',
              icon: <Copy className="h-4 w-4" />,
              onClick: () => void handleCopyKakao(note),
            });
            if (canEdit) {
              noteMenuItems.push({
                id: 'delete',
                label: '회의록 삭제',
                icon: <Trash2 className="h-4 w-4" />,
                tone: 'danger',
                dividerBefore: true,
                onClick: () => setPendingDeleteNote(note),
              });
            }

            return (
              <article
                key={note.id}
                className="@container overflow-x-clip rounded-[22px] bg-white shadow-card md:rounded-3xl"
              >
                <div className="space-y-t2 px-4 py-3.5 md:px-5 md:py-4">
                  {/* 핵심 배지 2~3개로 압축 (날짜 · 진행 요약 · 공식 문서/AI 보충) */}
                  <div className="flex flex-wrap items-center gap-t2">
                    <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
                      <Calendar className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
                      <span>{note.meetingDate}</span>
                    </span>
                    {totalChecklistAndActions > 0 && (
                      <span
                        className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                          doneChecklistAndActions === totalChecklistAndActions
                            ? 'bg-[#E6F9F1] text-[#007A52]'
                            : 'bg-brand-soft text-brand-primary'
                        }`}
                      >
                        할 일 {doneChecklistAndActions}/{totalChecklistAndActions}
                      </span>
                    )}
                    {(() => {
                      const docHref = resolveWorkspaceFileHref(
                        note.documentDriveFileId,
                        note.documentFileUrl,
                        note.scope === 'EVENT_TF'
                      );
                      return docHref ? (
                      <a
                        href={docHref}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52] ring-1 ring-[#A7F3D0] transition hover:bg-[#D1FAE5]"
                      >
                        <FileCheck2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>공식 문서</span>
                        <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      note.generatedByAi && (
                        <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md bg-[#F3E8FF] px-2 py-0.5 text-[11px] font-bold text-[#6D28D9]">
                          <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>AI 보충</span>
                        </span>
                      )
                    );
                    })()}
                  </div>

                  <h4>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => toggleNoteExpanded(note.id)}
                      className="group flex w-full items-start justify-between gap-t3 rounded-lg text-left transition hover:text-brand-primary"
                    >
                      <span className="text-ko-wrap min-w-0 flex-1 text-[0.96875rem] font-bold text-ink-primary group-hover:text-brand-primary">
                        {note.title}
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`mt-t1 h-4.5 w-4.5 shrink-0 text-ink-subtle transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </h4>

                  {note.summary && (
                    <p className="text-ko-wrap line-clamp-2 text-[0.78125rem] leading-relaxed text-ink-muted">
                      {note.summary}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-t3 gap-y-t1 pt-0.5 text-[0.71875rem] text-ink-subtle">
                    {note.location && (
                      <span className="inline-flex items-center gap-t1 whitespace-nowrap">
                        <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{note.location}</span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-t1 whitespace-nowrap tabular-nums">
                      <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>참석 {note.attendeeMemberIds.length}명</span>
                    </span>
                    {author && (
                      <span className="whitespace-nowrap">작성 {author.name}</span>
                    )}
                  </div>
                </div>

                <UntilFoundDisclosure
                  id={panelId}
                  open={expanded}
                  onReveal={() => revealNoteById(note.id)}
                >
                  {/* 공식 회의록 에디토리얼 본문 (3단 타이포 위계 + 섹션 경계 헤어라인) */}
                  <div className="space-y-t4 border-t border-surface-recessed px-4 py-5 md:px-6">
                    {/* 1. 메타데이터 스트립 (2+겹침 '외 n인' 네임칩 & 녹음 파일) */}
                    <div className="flex flex-wrap items-center justify-between gap-t2 border-b border-surface-recessed pb-4">
                      <div className="flex min-w-0 flex-wrap items-center gap-t2">
                        <span className="type-meta shrink-0 whitespace-nowrap font-bold text-ink-muted">
                          참석자
                        </span>
                        <ExpandableAttendeeChips
                          names={note.attendeeMemberIds
                            .map((id) => memberById.get(id)?.name)
                            .filter((n): n is string => Boolean(n))}
                        />
                      </div>

                      {(() => {
                        const attachments = getNoteAudioAttachments(note);
                        if (attachments.length === 0) return null;
                        return (
                          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-t2 text-[11.5px]">
                            {attachments.map((att, idx) => {
                              const audioHref = resolveWorkspaceFileHref(
                                att.driveFileId,
                                att.fileUrl,
                                note.scope === 'EVENT_TF'
                              );
                              return audioHref ? (
                                <a
                                  key={`${att.fileName}-${idx}`}
                                  href={audioHref}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-full min-w-0 items-center gap-t1 rounded-lg bg-brand-soft px-2.5 py-1 font-bold text-brand-primary hover:bg-brand-border"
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
                                  className="inline-flex max-w-full min-w-0 items-center gap-t1 rounded-lg bg-surface-canvas px-2.5 py-1 font-semibold text-ink-secondary"
                                >
                                  <FileAudio className="h-3.5 w-3.5 shrink-0 text-brand-primary" aria-hidden="true" />
                                  <FilenameTruncate
                                    filename={att.fileName}
                                    className="max-w-[12rem]"
                                  />
                                </span>
                              );
                            })}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  openEditEditor(note, {
                                    initialRunMode: 'overwrite',
                                  })
                                }
                                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border border-brand-primary/30 bg-white px-2.5 py-1 text-[11.5px] font-bold text-brand-primary shadow-2xs transition hover:bg-brand-soft"
                              >
                                <Sparkles
                                  className="h-3 w-3 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>녹음 다시 분석</span>
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* 본문 섹션 컨테이너 (존재하는 섹션 사이에만 자동 경계선 부여) */}
                    <div className="divide-y divide-surface-recessed">
                    {/* 2. TF 역할별 체크리스트 & 메모 */}
                    {note.roleNotes &&
                      note.roleNotes.some(
                        (r) => r.memo.trim() || r.checklist.length > 0
                      ) && (
                        <section className="space-y-t3 py-5 first:pt-0 last:pb-0">
                          <MeetingSectionHeader
                            label="역할별 메모"
                            count={
                              note.roleNotes.filter(
                                (r) => r.memo.trim() || r.checklist.length > 0
                              ).length
                            }
                            tone="blue"
                          />
                          <div className="grid grid-cols-1 gap-t3 @min-[580px]:grid-cols-2">
                            {note.roleNotes
                              .filter(
                                (r) => r.memo.trim() || r.checklist.length > 0
                              )
                              .map((rn) => (
                                <div
                                  key={rn.roleKey}
                                  className="space-y-t2 rounded-2xl bg-[#F8FAFC] p-t3"
                                >
                                  <div className="flex items-center justify-between gap-t2">
                                    <span className="text-[13.5px] font-bold text-ink-primary">
                                      {rn.roleLabel}
                                    </span>
                                    {rn.checklist.length > 0 && (
                                      <span className="type-meta font-bold text-ink-secondary">
                                        {rn.checklist.filter((c) => c.done).length}/
                                        {rn.checklist.length}
                                      </span>
                                    )}
                                  </div>
                                  {rn.checklist.length > 0 && (
                                    <ul className="space-y-t2">
                                      {rn.checklist.map((item) => (
                                        <li
                                          key={item.id}
                                          className="flex items-start justify-between gap-t2 text-[13px]"
                                        >
                                          <button
                                            type="button"
                                            disabled={!canEdit}
                                            onClick={() =>
                                              handleToggleRoleChecklistInView(
                                                note,
                                                rn.roleKey,
                                                item.id
                                              )
                                            }
                                            className="flex min-w-0 flex-1 items-start gap-t1 text-left"
                                          >
                                            {item.done ? (
                                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                                            ) : (
                                              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                                            )}
                                            <span
                                              className={`text-ko-wrap ${
                                                item.done
                                                  ? 'text-ink-subtle line-through'
                                                  : 'text-ink-secondary'
                                              }`}
                                            >
                                              {item.text}
                                            </span>
                                          </button>
                                          {item.convertedTaskId && onOpenTask ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onOpenTask(
                                                  item.convertedTaskId!,
                                                  item.convertedEventId || event?.id
                                                )
                                              }
                                              className="ui-target-btn inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-1 text-[11px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                                            >
                                              {item.convertedTargetKind === 'CHECKLIST'
                                                ? '체크 연결됨 ↗'
                                                : '업무 ↗'}
                                            </button>
                                          ) : (
                                            canEdit &&
                                            onSendActionToWorkspace &&
                                            termEvents.length > 0 && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openSendToWorkspaceModal({
                                                    noteId: note.id,
                                                    sourceKind: 'role_checklist',
                                                    text: item.text,
                                                    roleKey: rn.roleKey,
                                                    roleLabel: rn.roleLabel,
                                                    roleChecklistItem: item,
                                                  })
                                                }
                                                className="ui-target-btn inline-flex min-h-[28px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-brand-soft px-2 py-1 text-[11px] font-bold text-brand-primary hover:bg-brand-border"
                                              >
                                                <Send className="h-2.5 w-2.5 shrink-0" />
                                                <span>작업실</span>
                                              </button>
                                            )
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                  {rn.memo.trim() && (
                                    <p className="type-prose text-ko-wrap whitespace-pre-line border-t border-[#E8EDF3] pt-2 text-[13px]">
                                      {rn.memo.trim()}
                                    </p>
                                  )}
                                </div>
                              ))}
                          </div>
                        </section>
                      )}

                    {/* 3. 월례회 행사별 의견 (헤어라인 분리 리스트) */}
                    {note.eventOpinions && note.eventOpinions.length > 0 && (
                      <section className="space-y-t3 py-5 first:pt-0 last:pb-0">
                        <MeetingSectionHeader
                          label="행사별 의견"
                          count={note.eventOpinions.length}
                        />
                        <div className="divide-y divide-[#F0F2F5]">
                          {note.eventOpinions.map((op) => {
                            const meta =
                              OPINION_KIND_META[op.kind] ||
                              OPINION_KIND_META.GENERAL;
                            const dateLabel =
                              resolveMeetingEventOpinionDateLabel(
                                op,
                                eventById
                              );
                            return (
                              <div key={op.id} className="py-2.5 first:pt-0.5 last:pb-0">
                                <div className="flex flex-wrap items-center gap-t2">
                                  <span
                                    className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-bold"
                                    style={{
                                      backgroundColor: meta.bg,
                                      color: meta.text,
                                    }}
                                  >
                                    {meta.label}
                                  </span>
                                  <span className="text-[13.5px] font-bold text-ink-primary">
                                    {op.eventTitle}
                                  </span>
                                  {dateLabel && (
                                    <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-ink-muted tabular-nums">
                                      {dateLabel}
                                    </span>
                                  )}
                                </div>
                                <p className="type-prose text-ko-wrap mt-t1 whitespace-pre-line pl-1 text-[13.5px] text-ink-secondary">
                                  {op.opinion.trim() || '기록된 의견 없음'}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* 4. 주요 안건 & 확정 결정사항 */}
                    {(note.agendaItems.length > 0 || note.decisions.length > 0) && (
                      <section className="grid grid-cols-1 gap-t4 py-5 first:pt-0 last:pb-0 @min-[560px]:grid-cols-2">
                        {note.agendaItems.length > 0 && (
                          <div className="min-w-0 space-y-t3">
                            <MeetingSectionHeader
                              label="안건"
                              count={note.agendaItems.length}
                            />
                            <ol className="space-y-t2 pl-0.5 text-[13.5px] leading-[1.6] text-ink-secondary">
                              {note.agendaItems.map((item, idx) => (
                                <li key={idx} className="flex items-baseline gap-t2">
                                  <span className="w-4 shrink-0 text-[12px] font-semibold text-ink-subtle tabular-nums">
                                    {idx + 1}.
                                  </span>
                                  <span className="text-ko-wrap min-w-0 flex-1 font-normal text-ink-secondary">
                                    {item}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {note.decisions.length > 0 && (
                          <div className="min-w-0 space-y-t3 rounded-2xl bg-[#F1FAF6] px-4 py-4">
                            <MeetingSectionHeader
                              label="결정"
                              count={note.decisions.length}
                              tone="emerald"
                              icon={
                                <CheckCircle2
                                  className="h-4 w-4 shrink-0"
                                  aria-hidden="true"
                                />
                              }
                            />
                            <ul className="space-y-t2 text-[13.5px] leading-[1.6] text-ink-primary">
                              {note.decisions.map((dec, idx) => (
                                <li key={idx} className="flex items-start gap-t2">
                                  <span
                                    aria-hidden="true"
                                    className="mt-t2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00875A]"
                                  />
                                  <span className="text-ko-wrap min-w-0 flex-1 font-medium text-ink-primary">
                                    {dec}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </section>
                    )}

                    {/* 5. 기타 안건별 논의사항 */}
                    {(() => {
                      const etcItems = resolveMeetingEtcAgendas(note);
                      if (etcItems.length === 0) return null;
                      return (
                        <section className="space-y-t3 py-5 first:pt-0 last:pb-0">
                          <MeetingSectionHeader
                            label="기타 안건"
                            count={etcItems.length}
                          />
                          <div className="space-y-t3">
                            {etcItems.map((item, idx) => (
                              <div
                                key={item.id}
                                className="space-y-t1 rounded-xl bg-surface-subtle px-3.5 py-2.5"
                              >
                                <div className="flex items-center gap-t2">
                                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white text-[11px] font-bold text-ink-secondary tabular-nums ring-1 ring-line">
                                    {idx + 1}
                                  </span>
                                  <p className="text-[13.5px] font-bold text-ink-primary">
                                    {item.title.trim() || `안건 ${idx + 1}`}
                                  </p>
                                </div>
                                {item.content.trim() && (
                                  <p className="type-prose text-ko-wrap whitespace-pre-line pl-7 text-ink-secondary">
                                    {item.content.trim()}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </section>
                      );
                    })()}

                    {/* 6. 상세 회의 내용 */}
                    {note.body && (
                      <section className="space-y-t3 py-5 first:pt-0 last:pb-0">
                        <MeetingSectionHeader label="내용" />
                        <div className="max-w-[66ch] pl-0.5">
                          <MeetingBodyView body={note.body} />
                        </div>
                      </section>
                    )}

                    {/* 원문 녹취록 */}
                    {note.transcript && note.transcript.trim() && (
                      <section className="py-5 first:pt-0 last:pb-0">
                      <details className="tds-details">
                        <summary>
                          <span className="inline-flex min-w-0 items-center gap-t2">
                            <FileAudio
                              className="h-3.5 w-3.5 shrink-0 text-brand-primary"
                              aria-hidden="true"
                            />
                            <span className="text-ko-wrap">원문 녹취록</span>
                            <span className="shrink-0 whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[0.6875rem] font-semibold text-ink-muted tabular-nums">
                              {note.transcript.trim().length.toLocaleString()}자
                            </span>
                          </span>
                        </summary>
                        <div className="space-y-t3 border-t border-line bg-white p-t3">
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
                              className="inline-flex items-center gap-t1 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[0.71875rem] font-semibold text-ink-secondary transition hover:bg-surface-canvas"
                            >
                              <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>녹취 복사</span>
                            </button>
                          </div>
                          <div className="text-ko-wrap max-h-72 overflow-y-auto whitespace-pre-line rounded-xl bg-surface-subtle p-t3 text-[0.78125rem] leading-relaxed text-ink-secondary">
                            {note.transcript}
                          </div>
                        </div>
                      </details>
                      </section>
                    )}

                    {/* 7. 후속 할 일 */}
                    {note.actionItems.length > 0 && (
                      <section className="space-y-t3 py-5 first:pt-0 last:pb-0">
                        <MeetingSectionHeader
                          label="할 일"
                          count={`${doneActions}/${note.actionItems.length}`}
                          tone="blue"
                        />
                        <div className="divide-y divide-[#F0F2F5] pl-0.5">
                          {note.actionItems.map((action) => {
                            const owner = action.ownerMemberId
                              ? memberById.get(action.ownerMemberId)
                              : undefined;
                            const ownerLabel = owner?.name || action.ownerNameHint;
                            const linkedTask = action.convertedTaskId
                              ? snapshot.tasks.find(
                                  (t) => t.id === action.convertedTaskId
                                )
                              : undefined;
                            return (
                              <div
                                key={action.id}
                                className="flex flex-col gap-t2 py-2.5 @min-[480px]:flex-row @min-[480px]:items-center @min-[480px]:justify-between"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-t2">
                                  <button
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() =>
                                      handleToggleActionDone(note, action.id)
                                    }
                                    aria-pressed={action.done}
                                    className="ui-target-btn flex shrink-0 items-center justify-center rounded-full text-brand-primary disabled:opacity-50"
                                  >
                                    {action.done ? (
                                      <CheckCircle2 className="h-4.5 w-4.5 text-[#00A870]" />
                                    ) : (
                                      <Circle className="h-4.5 w-4.5 text-line-strong" />
                                    )}
                                  </button>
                                  <div className="min-w-0 flex-1">
                                    <p
                                      className={`text-ko-wrap text-[13.5px] font-medium ${
                                        action.done
                                          ? 'text-ink-subtle line-through'
                                          : 'text-ink-primary'
                                      }`}
                                    >
                                      {action.text}
                                    </p>
                                    {(ownerLabel || action.dueDate) && (
                                      <p className="type-meta mt-0.5 text-[11.5px]">
                                        {[ownerLabel || '', action.dueDate || '']
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {(onSendActionToWorkspace ||
                                  (scope === 'EVENT_TF' && onConvertActionToTask)) && (
                                  <div className="flex shrink-0 items-center justify-end">
                                    {linkedTask ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenTask?.(
                                            linkedTask.id,
                                            action.convertedEventId || linkedTask.eventId
                                          )
                                        }
                                        className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2.5 py-1.5 text-[11.5px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                                      >
                                        <Check className="h-3 w-3 shrink-0" />
                                        <span>
                                          {action.convertedTargetKind === 'CHECKLIST'
                                            ? '체크목록 연결됨'
                                            : '업무 연결됨'}
                                        </span>
                                        <ArrowUpRight className="h-3 w-3 shrink-0" />
                                      </button>
                                    ) : (
                                      canEdit &&
                                      termEvents.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (onSendActionToWorkspace) {
                                              openSendToWorkspaceModal({
                                                noteId: note.id,
                                                sourceKind: 'action',
                                                text: action.text,
                                                actionItem: action,
                                              });
                                            } else {
                                              onConvertActionToTask?.(note.id, action);
                                            }
                                          }}
                                          className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg bg-brand-soft px-2.5 py-1.5 text-[11.5px] font-bold text-brand-primary transition hover:bg-brand-border"
                                        >
                                          <Send className="h-3 w-3 shrink-0" />
                                          <span>작업실로 보내기</span>
                                        </button>
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}
                    </div>

                    {/* 하단 액션 바: 핵심 1개 + ⋯ 더보기 수납 */}
                    <div className="flex items-center justify-end gap-t2 border-t border-surface-canvas pt-3">
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => openEditEditor(note)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3.5 py-1.5 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-border"
                        >
                          <Edit3 className="h-3.5 w-3.5 shrink-0" />
                          <span>편집</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setDocExportError(null);
                            setDocExportNote(note);
                          }}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3.5 py-1.5 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-border"
                        >
                          <FileText className="h-3.5 w-3.5 shrink-0" />
                          <span>문서화</span>
                        </button>
                      )}
                      <ActionOverflowMenu
                        label={`${note.title} 추가 작업`}
                        items={noteMenuItems}
                      />
                    </div>
                  </div>
                </UntilFoundDisclosure>
              </article>
            );
          })}
        </div>
      )}

      <MeetingExportModal
        note={docExportNote}
        snapshot={snapshot}
        activeTerm={activeTerm}
        event={event}
        running={docExportRunning}
        error={docExportError}
        canCreateDriveDoc={canEdit && Boolean(onCreateMeetingDocOnDrive)}
        onCreateDriveDoc={handleCreateDriveDocument}
        onToast={onToast}
        onClose={() => setDocExportNote(null)}
      />

      <MeetingSendToWorkspaceModal
        open={Boolean(sendDraft)}
        itemText={sendDraft?.text || ''}
        termEvents={termEvents}
        termPhases={termPhases}
        selectedEventTasks={selectedEventTasks}
        phaseNameById={phaseNameById}
        sendEventId={sendEventId}
        sendTargetKind={sendTargetKind}
        sendPhaseId={sendPhaseId}
        sendTaskId={sendTaskId}
        onChangeEventId={setSendEventId}
        onChangeTargetKind={setSendTargetKind}
        onChangePhaseId={setSendPhaseId}
        onChangeTaskId={setSendTaskId}
        onSubmit={handleConfirmSendToWorkspace}
        onClose={() => setSendDraft(null)}
      />

      <ConfirmActionModal
        open={Boolean(pendingDeleteNote)}
        title="회의록 삭제"
        targetName={pendingDeleteNote?.title || ''}
        impactBadges={
          pendingDeleteNote ? [pendingDeleteNote.meetingDate] : undefined
        }
        confirmLabel="삭제하기"
        onClose={() => setPendingDeleteNote(null)}
        onConfirm={() => {
          if (pendingDeleteNote) {
            onDeleteNote(pendingDeleteNote.id);
          }
          setPendingDeleteNote(null);
        }}
      />
    </div>
  );
};
