import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  FileAudio,
  Plus,
  Radio,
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
  MeetingRoleChecklistItem,
  MeetingRoleNote,
  Member,
} from '../types/domain';
import { DriveBackedMeetingAudioItem } from '../repositories/FileHubAdapter';
import {
  ExistingMeetingDraftContext,
  generateMeetingMinutesFromAudio,
  MAX_MEETING_AUDIO_FILES,
  MAX_TOTAL_MEETING_AUDIO_BYTES,
  MeetingAiEnrichProposal,
  MeetingAiRunMode,
  MeetingAiStage,
} from '../repositories/MeetingAiAdapter';
import { ReceiptAccessCodeError } from '../finance/utils/receiptAiAnalyzer';
import { resolveWorkspaceFileHref } from '../utils/googleAuthSession';
import {
  sanitizeAiAccessCode,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';
import { createId } from '../utils/scheduleEngine';
import { todayPlainDateIso } from '../utils/temporalBridge';
import {
  buildDefaultTfRoleNotes,
  COMMON_TF_ROLE_KEY,
  createRoleNoteId,
  hasSubstantiveMeetingDraft,
  mergeMeetingAudioAttachments,
  resolveMeetingEtcAgendas,
} from '../utils/meetingMergeUtils';
import {
  meetingRecorderController,
  MEETING_RECORDING_READY_EVENT,
  PendingRecordedDelivery,
} from '../utils/meetingAudioRecorder';
import {
  broadcastMeetingNoteCommitted,
  cleanupMeetingLiveSession,
  useMeetingLiveSync,
} from '../hooks/useMeetingLiveSync';
import { useBackDismissable } from '../hooks/useBackDismissable';
import {
  buildDefaultMonthlyEventOpinions,
  MeetingEventOpinionsEditor,
} from './MeetingEventOpinionsEditor';
import { MeetingHybridAudioBar } from './MeetingHybridAudioBar';
import {
  EnrichSelectableItem,
  MeetingEnrichReviewBar,
} from './MeetingEnrichReviewBar';
import { TfRoleMeetingBoard } from './TfRoleMeetingBoard';

function getFileSignature(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function getRawAttachmentsFromNote(
  note: MeetingNote
): MeetingAudioAttachment[] {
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

function getBackedUpAttachmentsFromNote(
  note: MeetingNote
): MeetingAudioAttachment[] {
  return getRawAttachmentsFromNote(note).filter((att) =>
    Boolean(att.driveFileId?.trim())
  );
}

function appendSupplementText(base: string, addition: string): string {
  const cleanAdd = addition.trim();
  if (!cleanAdd) return base;
  const cleanBase = base.trim();
  if (!cleanBase) return cleanAdd;
  if (cleanBase.includes(cleanAdd)) return cleanBase;
  return `${cleanBase}\n+ ${cleanAdd}`;
}

function matchMemberIdsByNames(members: Member[], names: string[]): string[] {
  const matched: string[] = [];
  for (const raw of names) {
    const clean = raw.trim();
    if (!clean) continue;
    const hit =
      members.find((m) => m.name === clean) ||
      members.find((m) => clean.includes(m.name) || m.name.includes(clean));
    if (hit && !matched.includes(hit.id)) {
      matched.push(hit.id);
    }
  }
  return matched;
}

export interface MeetingNoteEditorWorkspaceProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  scope: MeetingNoteScope;
  event?: EventItem;
  /** 수정 대상 또는 초기화된 신규 MeetingNote */
  initialNote: MeetingNote;
  /** 별도 팝아웃 창 모드 여부 */
  isPopout?: boolean;
  /** 외부(녹음 바 완료 등)에서 미리 첨부된 오디오 파일 */
  initialAudioFiles?: File[];
  /** 외부('백업 녹음 다시 분석' 메뉴 등)에서 지정한 초기 AI 실행 모드 */
  initialRunMode?: MeetingAiRunMode;
  onSaveNote: (note: MeetingNote) => void;
  onClose: () => void;
  onConvertChecklistToTask?: (params: {
    note: MeetingNote;
    roleKey: string;
    roleLabel: string;
    item: MeetingRoleChecklistItem;
  }) => string | undefined;
  onOpenTask?: (taskId: string) => void;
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
  onUploadAudioToDrive?: (params: {
    eventId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onToast: (message: string) => void;
}

/**
 * 월례회 · TF 회의록 통합 편집 워크스페이스 (인라인 / 모바일 풀시트 / 별도 창 팝아웃 공용).
 * - 상단 1줄 하이브리드 오디오 바(입력하며 녹음 + 파일 업로드 + AI 누락 보충)
 * - 확인 후 병합 바(MeetingEnrichReviewBar)
 * - 월례회(행사별 의견 + 기타) / TF(역할별 체크리스트·메모 실시간 동기화)
 */
export const MeetingNoteEditorWorkspace: React.FC<
  MeetingNoteEditorWorkspaceProps
> = ({
  snapshot,
  activeTerm,
  currentMember,
  scope,
  event,
  initialNote,
  isPopout = false,
  initialAudioFiles,
  initialRunMode,
  onSaveNote,
  onClose,
  onConvertChecklistToTask,
  onOpenTask,
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onUploadAudioToDrive,
  onToast,
}) => {
  const uid = useId();
  const today = todayPlainDateIso();
  const [unifiedApi, updateUnifiedApi] = useUnifiedApiConfig();

  const [note, setNote] = useState<MeetingNote>(() => {
    if (scope === 'EVENT_TF' && (!initialNote.roleNotes || initialNote.roleNotes.length === 0)) {
      return {
        ...initialNote,
        roleNotes: buildDefaultTfRoleNotes(snapshot, event),
      };
    }
    if (scope === 'MONTHLY') {
      const nextOpinions =
        !initialNote.eventOpinions || initialNote.eventOpinions.length === 0
          ? buildDefaultMonthlyEventOpinions(
              snapshot,
              activeTerm,
              (initialNote.monthKey || initialNote.meetingDate || today).slice(0, 7)
            )
          : initialNote.eventOpinions;
      const nextEtcAgendas = resolveMeetingEtcAgendas(initialNote);
      return {
        ...initialNote,
        eventOpinions: nextOpinions,
        etcAgendas: nextEtcAgendas,
      };
    }
    return initialNote;
  });

  const [agendaText, setAgendaText] = useState(() =>
    (initialNote.agendaItems || []).join('\n')
  );
  const [decisionsText, setDecisionsText] = useState(() =>
    (initialNote.decisions || []).join('\n')
  );
  const [newActionText, setNewActionText] = useState('');
  const [newActionOwnerId, setNewActionOwnerId] = useState('');
  const [newActionDue, setNewActionDue] = useState(event?.startDate || '');
  const [activeMemoRoleKey, setActiveMemoRoleKey] = useState<string | null>(null);

  // 하이브리드 오디오 · AI 상태
  const [audioFiles, setAudioFiles] = useState<File[]>(
    () => initialAudioFiles || []
  );
  const [backedUpAudioFiles, setBackedUpAudioFiles] = useState<
    MeetingAudioAttachment[]
  >(() => getBackedUpAttachmentsFromNote(initialNote));
  const [driveAudioList, setDriveAudioList] = useState<
    DriveBackedMeetingAudioItem[] | null
  >(null);
  const [driveAudioLoading, setDriveAudioLoading] = useState(false);
  const [driveAudioAutoMatching, setDriveAudioAutoMatching] = useState(false);
  const [driveAudioError, setDriveAudioError] = useState<string | null>(null);
  const initialRawAudioAttachments = useMemo(
    () => getRawAttachmentsFromNote(initialNote),
    [initialNote]
  );
  const hasUnlinkedInitialAudio = useMemo(
    () => initialRawAudioAttachments.some((att) => !att.driveFileId?.trim()),
    [initialRawAudioAttachments]
  );
  const [aiRunMode, setAiRunMode] = useState<MeetingAiRunMode>(() => {
    if (initialRunMode) return initialRunMode;
    const hasInitialDraft = hasSubstantiveMeetingDraft({
      summary: initialNote.summary,
      body: initialNote.body,
      etcNotes: initialNote.etcNotes,
      etcAgendas: resolveMeetingEtcAgendas(initialNote),
      agendaItems: initialNote.agendaItems,
      decisions: initialNote.decisions,
      eventOpinions: initialNote.eventOpinions,
      roleNotes: initialNote.roleNotes,
      actionItems: initialNote.actionItems,
    });
    return hasInitialDraft ? 'enrich' : 'overwrite';
  });
  const [transcriptSectionOpen, setTranscriptSectionOpen] = useState(
    () => initialRunMode === 'transcribe_only'
  );
  const [aiRunning, setAiRunning] = useState(false);
  const [aiStage, setAiStage] = useState<MeetingAiStage | null>(null);
  const [aiProgressDetail, setAiProgressDetail] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [needsAccessCode, setNeedsAccessCode] = useState(false);
  const [accessCodeDraft, setAccessCodeDraft] = useState(
    () => unifiedApi.aiAccessCode || ''
  );
  const [transcriptCheckpoint, setTranscriptCheckpoint] = useState<{
    filesKey: string;
    transcript: string;
  } | null>(null);
  const [enrichProposal, setEnrichProposal] =
    useState<MeetingAiEnrichProposal | null>(null);

  const noteRef = useRef(note);
  noteRef.current = note;

  const serializeDirtySnapshot = (
    targetNote: MeetingNote,
    targetAgendaText: string,
    targetDecisionsText: string
  ): string =>
    JSON.stringify({
      title: targetNote.title,
      summary: targetNote.summary,
      body: targetNote.body,
      etcNotes: targetNote.etcNotes || '',
      etcAgendas: targetNote.etcAgendas || [],
      agendaText: targetAgendaText,
      decisionsText: targetDecisionsText,
      eventOpinions: targetNote.eventOpinions || [],
      roleNotes: targetNote.roleNotes || [],
      actionItems: targetNote.actionItems || [],
    });

  const initialDirtyKeyRef = useRef<string | null>(null);
  if (initialDirtyKeyRef.current === null) {
    initialDirtyKeyRef.current = serializeDirtySnapshot(
      note,
      agendaText,
      decisionsText
    );
  }

  const hasUnsavedChanges = useMemo(
    () =>
      newActionText.trim().length > 0 ||
      audioFiles.length > 0 ||
      serializeDirtySnapshot(note, agendaText, decisionsText) !==
        initialDirtyKeyRef.current,
    [note, agendaText, decisionsText, newActionText, audioFiles.length]
  );

  useBackDismissable({
    open: true,
    priority: 'modal',
    dirty: hasUnsavedChanges,
    isDirty: () => hasUnsavedChanges,
    onDismiss: onClose,
  });

  // 편집기 활성 중에는 하단 플로팅 녹음 바 중복 노출 방지
  useEffect(() => {
    meetingRecorderController.setModalRecorderVisible(true);
    return () => {
      meetingRecorderController.setModalRecorderVisible(false);
    };
  }, []);

  // 실시간 동기화 훅 (BroadcastChannel + 클라우드 라이브 세션 / Supabase Realtime)
  const {
    status: liveStatus,
    activePeers,
    recentlySyncedRoleKeys,
    publishLocalChange,
  } = useMeetingLiveSync({
    enabled: true,
    workspaceId: snapshot.workspace.id,
    noteId: note.id,
    currentMember,
    currentNote: note,
    activeMemoRoleKey,
    onRemoteMerged: (merged) => {
      noteRef.current = merged;
      setNote(merged);
      setAgendaText((merged.agendaItems || []).join('\n'));
      setDecisionsText((merged.decisions || []).join('\n'));
    },
  });

  const updateNoteAndBroadcast = useCallback(
    (updater: (prev: MeetingNote) => MeetingNote) => {
      const next: MeetingNote = {
        ...updater(noteRef.current),
        updatedAt: new Date().toISOString(),
      };
      noteRef.current = next;
      setNote(next);
      publishLocalChange(next);
    },
    [publishLocalChange]
  );

  // 전역 녹음 완료 이벤트 수신 시 오디오 첨부에 자동 합류
  useEffect(() => {
    const consume = (candidate: PendingRecordedDelivery | null) => {
      if (!candidate || candidate.files.length === 0) return;
      const ctx = candidate.context;
      if (ctx) {
        if (ctx.scope !== scope) return;
        if (ctx.scope === 'EVENT_TF' && ctx.eventId && event?.id !== ctx.eventId) {
          return;
        }
      }
      const done = meetingRecorderController.consumePendingDelivery(candidate.id);
      if (!done) return;
      handleAddAudioFiles(done.files);
    };

    const handler = (evt: Event) => {
      consume((evt as CustomEvent<PendingRecordedDelivery>).detail);
    };
    window.addEventListener(MEETING_RECORDING_READY_EVENT, handler);
    return () => {
      window.removeEventListener(MEETING_RECORDING_READY_EVENT, handler);
    };
  }, [scope, event?.id]);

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

  const currentFilesKey = useMemo(() => {
    const localKey = audioFiles.map(getFileSignature).join('|');
    const backedKey = backedUpAudioFiles
      .map((a) => `drv:${a.driveFileId || a.fileName}`)
      .join('|');
    return [backedKey, localKey].filter(Boolean).join('||');
  }, [audioFiles, backedUpAudioFiles]);

  const activeCheckpointTranscript =
    transcriptCheckpoint &&
    currentFilesKey &&
    transcriptCheckpoint.filesKey === currentFilesKey
      ? transcriptCheckpoint.transcript
      : undefined;

  const hasDraftContent = useMemo(
    () =>
      hasSubstantiveMeetingDraft({
        summary: note.summary,
        body: note.body,
        etcNotes: note.etcNotes,
        etcAgendas: note.etcAgendas,
        agendaItems: agendaText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        decisions: decisionsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        eventOpinions: note.eventOpinions,
        roleNotes: note.roleNotes,
        actionItems: note.actionItems,
      }),
    [note, agendaText, decisionsText]
  );

  const handleAddAudioFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    setAudioFiles((prev) => {
      const sigs = new Set(prev.map(getFileSignature));
      const merged = [...prev];
      for (const f of incoming) {
        const sig = getFileSignature(f);
        if (!sigs.has(sig)) {
          sigs.add(sig);
          merged.push(f);
        }
      }
      if (merged.length > MAX_MEETING_AUDIO_FILES) {
        setAiError(
          `녹음 파일은 최대 ${MAX_MEETING_AUDIO_FILES}개까지 첨부할 수 있습니다.`
        );
        return merged.slice(0, MAX_MEETING_AUDIO_FILES);
      }
      const total = merged.reduce((s, f) => s + f.size, 0);
      setAiError(
        total > MAX_TOTAL_MEETING_AUDIO_BYTES
          ? '녹음 파일 합산 크기는 200MB 이하만 지원됩니다.'
          : null
      );
      return merged;
    });
  };

  const handleRemoveAudioFile = (idx: number) => {
    setAudioFiles((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      const total = next.reduce((s, f) => s + f.size, 0);
      if (total <= MAX_TOTAL_MEETING_AUDIO_BYTES) setAiError(null);
      return next;
    });
  };

  const handleRemoveBackedUpFile = (idx: number) => {
    setBackedUpAudioFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleLoadDriveAudioList = useCallback(
    async (forceRefresh = false) => {
      if (!onListMeetingAudioFromDrive) return;
      if (driveAudioList !== null && !forceRefresh) return;
      setDriveAudioLoading(true);
      setDriveAudioError(null);
      try {
        const items = await onListMeetingAudioFromDrive({
          scope,
          eventId: event?.id,
        });
        setDriveAudioList(items);
      } catch (err) {
        setDriveAudioError(
          err instanceof Error
            ? err.message
            : '드라이브 백업 녹음을 불러오지 못했습니다.'
        );
      } finally {
        setDriveAudioLoading(false);
      }
    },
    [onListMeetingAudioFromDrive, driveAudioList, scope, event?.id]
  );

  const handleToggleDriveAudio = useCallback(
    (item: DriveBackedMeetingAudioItem) => {
      setBackedUpAudioFiles((prev) => {
        const exists = prev.some((att) => att.driveFileId === item.driveFileId);
        if (exists) {
          return prev.filter((att) => att.driveFileId !== item.driveFileId);
        }
        if (prev.length + audioFiles.length >= MAX_MEETING_AUDIO_FILES) {
          setAiError(
            `녹음 파일은 최대 ${MAX_MEETING_AUDIO_FILES}개까지 첨부할 수 있습니다.`
          );
          return prev;
        }
        setAiError(null);
        return mergeMeetingAudioAttachments(prev, [
          {
            fileName: item.fileName,
            driveFileId: item.driveFileId,
            fileUrl: item.fileUrl,
            sizeBytes: item.sizeBytes,
          },
        ]);
      });
    },
    [audioFiles.length]
  );

  // 기존 회의록에 driveFileId가 누락된 녹음이 있거나 재분석으로 진입한 경우 드라이브 폴더 자동 매칭
  useEffect(() => {
    if (!onListMeetingAudioFromDrive) return;
    const shouldAutoLookup =
      hasUnlinkedInitialAudio ||
      (Boolean(initialRunMode) && backedUpAudioFiles.length === 0);
    if (!shouldAutoLookup) return;

    let cancelled = false;
    setDriveAudioAutoMatching(true);
    setDriveAudioError(null);
    void onListMeetingAudioFromDrive({
      scope,
      eventId: event?.id,
    })
      .then((items) => {
        if (cancelled) return;
        setDriveAudioList(items);
        if (!hasUnlinkedInitialAudio || items.length === 0) return;

        const matched: MeetingAudioAttachment[] = [];
        for (const att of initialRawAudioAttachments) {
          if (att.driveFileId?.trim()) {
            matched.push(att);
            continue;
          }
          const normName = att.fileName.trim().toLowerCase();
          const exactHit =
            typeof att.sizeBytes === 'number' && att.sizeBytes > 0
              ? items.find(
                  (d) =>
                    d.fileName.trim().toLowerCase() === normName &&
                    d.sizeBytes === att.sizeBytes
                )
              : undefined;
          const nameHit =
            exactHit ||
            items.find((d) => d.fileName.trim().toLowerCase() === normName);
          if (nameHit) {
            matched.push({
              ...att,
              driveFileId: nameHit.driveFileId,
              fileUrl: nameHit.fileUrl,
              sizeBytes: nameHit.sizeBytes ?? att.sizeBytes,
            });
          }
        }
        if (matched.length > 0) {
          setBackedUpAudioFiles((prev) =>
            mergeMeetingAudioAttachments(matched, prev)
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDriveAudioError(
            err instanceof Error
              ? err.message
              : '드라이브 백업 녹음을 확인하지 못했습니다.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDriveAudioAutoMatching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    onListMeetingAudioFromDrive,
    hasUnlinkedInitialAudio,
    initialRawAudioAttachments,
    initialRunMode,
    scope,
    event?.id,
  ]);

  const unlinkedAudioCount = useMemo(() => {
    if (driveAudioList === null || driveAudioAutoMatching) return 0;
    return initialRawAudioAttachments.filter((att) => {
      if (att.driveFileId?.trim()) return false;
      const normName = att.fileName.trim().toLowerCase();
      return !backedUpAudioFiles.some(
        (b) =>
          b.fileName.trim().toLowerCase() === normName &&
          Boolean(b.driveFileId?.trim())
      );
    }).length;
  }, [
    driveAudioList,
    driveAudioAutoMatching,
    initialRawAudioAttachments,
    backedUpAudioFiles,
  ]);

  const handleAddSampleFile = () => {
    const fileName =
      scope === 'EVENT_TF' && event
        ? `${event.title.replace(/\s+/g, '_')}_TF회의_녹음샘플.m4a`
        : `${today.slice(0, 7)}_월례회_녹음샘플.m4a`;
    const sampleFile = new File(
      [new Blob(['DEMO_AUDIO_SAMPLE'], { type: 'audio/mp4' })],
      fileName,
      { type: 'audio/mp4' }
    );
    handleAddAudioFiles([sampleFile]);
  };

  const buildSnapshotNote = (): MeetingNote => {
    const mergedAudio =
      backedUpAudioFiles.length > 0
        ? mergeMeetingAudioAttachments(
            noteRef.current.audioFiles,
            backedUpAudioFiles
          )
        : noteRef.current.audioFiles;
    const firstBacked = mergedAudio?.find((a) => Boolean(a.driveFileId?.trim()));
    return {
      ...noteRef.current,
      title: noteRef.current.title.trim() || `${noteRef.current.meetingDate} 회의록`,
      location: noteRef.current.location?.trim() || undefined,
      monthKey:
        scope === 'MONTHLY'
          ? noteRef.current.monthKey || noteRef.current.meetingDate.slice(0, 7)
          : undefined,
      agendaItems: agendaText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      decisions: decisionsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      summary: noteRef.current.summary.trim(),
      body: noteRef.current.body.trim(),
      etcAgendas:
        scope === 'MONTHLY'
          ? (() => {
              const cleaned = (noteRef.current.etcAgendas || [])
                .map((item) => ({
                  ...item,
                  title: item.title.trim(),
                  content: item.content.trim(),
                }))
                .filter((item) => item.title || item.content);
              return cleaned.length > 0 ? cleaned : undefined;
            })()
          : undefined,
      etcNotes: undefined,
      audioFiles: mergedAudio,
      audioDriveFileId:
        firstBacked?.driveFileId || noteRef.current.audioDriveFileId,
      audioFileUrl: firstBacked?.fileUrl || noteRef.current.audioFileUrl,
      updatedAt: new Date().toISOString(),
    };
  };

  const handleRunHybridAi = async (accessCodeOverride?: string) => {
    if (audioFiles.length === 0 && backedUpAudioFiles.length === 0) return;
    if (accessCodeOverride) {
      updateUnifiedApi({ aiAccessCode: sanitizeAiAccessCode(accessCodeOverride) });
    }

    const effectiveRunMode: MeetingAiRunMode =
      !hasDraftContent && aiRunMode === 'enrich' ? 'overwrite' : aiRunMode;
    const isTranscribeOnly = effectiveRunMode === 'transcribe_only';
    const isEnrichMode = effectiveRunMode === 'enrich' && hasDraftContent;

    setAiRunning(true);
    setAiError(null);
    setAiStage(
      !isTranscribeOnly && activeCheckpointTranscript
        ? 'structuring'
        : 'uploading'
    );
    setAiProgressDetail(null);

    const filesKeyForRun = currentFilesKey;
    const currentSnap = buildSnapshotNote();

    const existingDraft: ExistingMeetingDraftContext | undefined = isEnrichMode
      ? {
          title: currentSnap.title,
          summary: currentSnap.summary,
          body: currentSnap.body,
          etcNotes:
            scope === 'MONTHLY'
              ? resolveMeetingEtcAgendas(currentSnap)
                  .map((a) =>
                    [a.title ? `[${a.title}]` : '', a.content]
                      .filter(Boolean)
                      .join(' ')
                  )
                  .filter(Boolean)
                  .join('\n') || undefined
              : currentSnap.etcNotes,
          agendaItems: currentSnap.agendaItems,
          decisions: currentSnap.decisions,
          eventOpinions: (currentSnap.eventOpinions || []).map((o) => ({
            eventId: o.eventId,
            eventTitle: o.eventTitle,
            kind: o.kind,
            opinion: o.opinion,
          })),
          roleNotes: (currentSnap.roleNotes || []).map((r) => ({
            roleKey: r.roleKey,
            roleLabel: r.roleLabel,
            memo: r.memo,
            checklist: r.checklist.map((c) => c.text),
          })),
          actionItems: (currentSnap.actionItems || []).map((a) => ({
            text: a.text,
            ownerNameHint: a.ownerNameHint,
            dueDate: a.dueDate,
          })),
        }
      : undefined;

    try {
      // 새로 첨부한 로컬 녹음 파일만 드라이브 백업 (이미 백업된 파일 중복 업로드 방지)
      const uploadedAttachments: MeetingAudioAttachment[] = [];
      for (let i = 0; i < audioFiles.length; i++) {
        const f = audioFiles[i];
        let backedAttachment: MeetingAudioAttachment | null = null;
        if (f.size > 64) {
          if (onUploadMeetingAudioToDrive) {
            try {
              const ctrl = new AbortController();
              backedAttachment = await onUploadMeetingAudioToDrive({
                scope,
                eventId: event?.id,
                file: f,
                onProgress: () => undefined,
                signal: ctrl.signal,
              });
            } catch {
              // Drive 백업 실패해도 AI 분석 계속 진행
            }
          } else if (scope === 'EVENT_TF' && event && onUploadAudioToDrive) {
            try {
              const ctrl = new AbortController();
              const driveItem = await onUploadAudioToDrive({
                eventId: event.id,
                file: f,
                sharePublic: false,
                onProgress: () => undefined,
                signal: ctrl.signal,
              });
              if (driveItem) {
                backedAttachment = {
                  fileName: driveItem.name || f.name,
                  driveFileId: driveItem.driveFileId,
                  fileUrl: driveItem.webViewLink,
                  sizeBytes: driveItem.sizeBytes ?? f.size,
                };
              }
            } catch {
              // Drive 백업 실패해도 AI 분석 계속 진행
            }
          }
        }
        uploadedAttachments.push(
          backedAttachment || {
            fileName: f.name,
            sizeBytes: f.size,
          }
        );
      }

      const result = await generateMeetingMinutesFromAudio({
        snapshot,
        activeTerm,
        scope,
        event,
        meetingDate: currentSnap.meetingDate,
        audioFiles,
        backedUpAudioAttachments: backedUpAudioFiles,
        transcribeOnly: isTranscribeOnly,
        driveFileId:
          backedUpAudioFiles[0]?.driveFileId ||
          uploadedAttachments[0]?.driveFileId,
        existingDraft,
        accessCodeOverride,
        cachedTranscript: isTranscribeOnly
          ? undefined
          : activeCheckpointTranscript,
        onTranscriptReady: (transcript) => {
          setTranscriptCheckpoint({ filesKey: filesKeyForRun, transcript });
        },
        onStageChange: setAiStage,
        onProgressDetail: setAiProgressDetail,
      });

      const mergedAttachments: MeetingAudioAttachment[] =
        mergeMeetingAudioAttachments(
          mergeMeetingAudioAttachments(
            currentSnap.audioFiles,
            backedUpAudioFiles
          ),
          uploadedAttachments
        );
      const audioSummaryMeta = {
        audioFiles: mergedAttachments,
        audioFileName:
          mergedAttachments.length > 1
            ? `${mergedAttachments[0].fileName} 외 ${mergedAttachments.length - 1}개`
            : mergedAttachments[0]?.fileName || currentSnap.audioFileName,
        audioDriveFileId:
          mergedAttachments.find((a) => a.driveFileId)?.driveFileId ||
          currentSnap.audioDriveFileId,
        audioFileUrl:
          mergedAttachments.find((a) => a.fileUrl)?.fileUrl ||
          currentSnap.audioFileUrl,
      };

      // 방금 백업 성공한 로컬 파일은 backedUpAudioFiles로 승격해 동일 세션 재분석 시 중복 업로드 차단
      const newlyBackedUp = uploadedAttachments.filter((u) =>
        Boolean(u.driveFileId)
      );
      if (newlyBackedUp.length > 0) {
        setBackedUpAudioFiles((prev) => [
          ...prev,
          ...newlyBackedUp.filter(
            (u) => !prev.some((ex) => ex.driveFileId === u.driveFileId)
          ),
        ]);
        const uploadedNames = new Set(newlyBackedUp.map((u) => u.fileName));
        setAudioFiles((prev) =>
          prev.filter((f) => !uploadedNames.has(f.name))
        );
      }

      if (isTranscribeOnly) {
        updateNoteAndBroadcast((prev) => ({
          ...prev,
          transcript: result.transcript || prev.transcript,
          ...audioSummaryMeta,
          aiModelUsed: result.modelUsed,
        }));
        setTranscriptSectionOpen(true);
        setNeedsAccessCode(false);
        onToast('녹음의 모든 대화를 원문 그대로 다시 전사했습니다.');
      } else if (result.enrichProposal) {
        // 하이브리드 대조 보충 모드: 원문 녹취·오디오 메타만 보관하고, 보충 제안은 사용자 확인 바에 노출
        updateNoteAndBroadcast((prev) => ({
          ...prev,
          transcript: result.transcript || prev.transcript,
          ...audioSummaryMeta,
          aiModelUsed: result.modelUsed,
        }));
        setEnrichProposal(result.enrichProposal);
        setNeedsAccessCode(false);
        onToast('녹음 대조가 완료되었습니다. 보충할 항목을 확인해 반영하세요.');
      } else {
        // 전체 생성 / 전체 다시 분석 모드 (작업실 연동 actionItems는 보존)
        const matchedAttendees = matchMemberIdsByNames(
          snapshot.members,
          result.attendeeNames
        );
        const mappedActions: MeetingActionItem[] = result.actionItems.map((a) => {
          const ownerIds = a.ownerNameHint
            ? matchMemberIdsByNames(snapshot.members, [a.ownerNameHint])
            : [];
          return {
            id: createId('mact'),
            text: a.text,
            ownerMemberId: ownerIds[0],
            ownerNameHint: a.ownerNameHint,
            dueDate:
              a.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)
                ? a.dueDate
                : undefined,
            done: false,
          };
        });

        setAgendaText(result.agendaItems.join('\n'));
        setDecisionsText(result.decisions.join('\n'));
        updateNoteAndBroadcast((prev) => {
          const linkedActions = prev.actionItems.filter((a) =>
            Boolean(a.convertedTaskId)
          );
          const linkedTextSet = new Set(
            linkedActions.map((a) => a.text.replace(/\s+/g, '').trim())
          );
          const dedupedNewActions = mappedActions.filter(
            (a) => !linkedTextSet.has(a.text.replace(/\s+/g, '').trim())
          );
          return {
            ...prev,
            title: result.title || prev.title,
            summary: result.summary || prev.summary,
            agendaItems: result.agendaItems,
            decisions: result.decisions,
            body: result.body || prev.body,
            etcAgendas:
              scope === 'MONTHLY' && result.body?.trim()
                ? [
                    ...(prev.etcAgendas || []),
                    {
                      id: createId('etca'),
                      title: '추가 논의',
                      content: result.body.trim(),
                    },
                  ]
                : prev.etcAgendas,
            transcript: result.transcript || prev.transcript,
            attendeeMemberIds:
              matchedAttendees.length > 0
                ? Array.from(
                    new Set([...prev.attendeeMemberIds, ...matchedAttendees])
                  )
                : prev.attendeeMemberIds,
            actionItems: [...linkedActions, ...dedupedNewActions],
            ...audioSummaryMeta,
            generatedByAi: true,
            aiModelUsed: result.modelUsed,
          };
        });
        setEnrichProposal(null);
        setNeedsAccessCode(false);
        onToast(
          hasDraftContent
            ? '녹음 파일로 회의록을 다시 분석했습니다.'
            : 'AI 회의록 초안을 채웠습니다.'
        );
      }
    } catch (err) {
      if (err instanceof ReceiptAccessCodeError) {
        setNeedsAccessCode(true);
        setAiError(err.message);
      } else {
        setAiError(
          err instanceof Error ? err.message : '녹음 분석 중 오류가 발생했습니다.'
        );
      }
    } finally {
      setAiRunning(false);
      setAiStage(null);
      setAiProgressDetail(null);
    }
  };

  const handleApplyEnrichItems = (selected: EnrichSelectableItem[]) => {
    if (selected.length === 0) return;
    const nowIso = new Date().toISOString();

    const addedAgendas: string[] = [];
    const addedDecisions: string[] = [];

    updateNoteAndBroadcast((prev) => {
      let nextSummary = prev.summary;
      const nextEtcAgendas = [...(prev.etcAgendas || [])];
      let nextBody = prev.body;
      let nextOpinions: MeetingEventOpinion[] = [...(prev.eventOpinions || [])];
      let nextRoleNotes: MeetingRoleNote[] = [...(prev.roleNotes || [])];
      const nextActions: MeetingActionItem[] = [...(prev.actionItems || [])];

      for (const item of selected) {
        if (item.kind === 'summary') {
          nextSummary = appendSupplementText(nextSummary, item.text);
        } else if (item.kind === 'etc') {
          nextEtcAgendas.push({
            id: createId('etca'),
            title: '추가 논의',
            content: item.text,
          });
        } else if (item.kind === 'body') {
          nextBody = appendSupplementText(nextBody, item.text);
        } else if (item.kind === 'agenda') {
          addedAgendas.push(item.text);
        } else if (item.kind === 'decision') {
          addedDecisions.push(item.text);
        } else if (item.kind === 'action_item') {
          const ownerIds = item.actionItem.ownerNameHint
            ? matchMemberIdsByNames(snapshot.members, [
                item.actionItem.ownerNameHint,
              ])
            : [];
          nextActions.push({
            id: createId('mact'),
            text: item.actionItem.text.trim(),
            ownerMemberId: ownerIds[0],
            ownerNameHint: item.actionItem.ownerNameHint,
            dueDate:
              item.actionItem.dueDate &&
              /^\d{4}-\d{2}-\d{2}$/.test(item.actionItem.dueDate)
                ? item.actionItem.dueDate
                : undefined,
            done: false,
          });
        } else if (item.kind === 'event_opinion') {
          const matchedEvt = snapshot.events.find(
            (e) =>
              (item.eventId && e.id === item.eventId) ||
              (e.termId === activeTerm.id && e.title === item.eventTitle)
          );
          const idx = nextOpinions.findIndex(
            (o) =>
              (item.eventId && o.eventId === item.eventId) ||
              o.eventTitle === item.eventTitle
          );
          if (idx >= 0) {
            nextOpinions[idx] = {
              ...nextOpinions[idx],
              eventStartDate:
                nextOpinions[idx].eventStartDate || matchedEvt?.startDate,
              eventEndDate: nextOpinions[idx].eventStartDate
                ? nextOpinions[idx].eventEndDate
                : matchedEvt?.endDate,
              opinion: appendSupplementText(nextOpinions[idx].opinion, item.text),
            };
          } else {
            nextOpinions.push({
              id: createId('eop'),
              eventId: item.eventId || matchedEvt?.id || createId('evref'),
              eventTitle: item.eventTitle,
              eventStartDate: matchedEvt?.startDate,
              eventEndDate: matchedEvt?.endDate,
              kind: item.opinionKind,
              opinion: item.text,
            });
          }
        } else if (
          item.kind === 'role_memo' ||
          item.kind === 'role_checklist'
        ) {
          let rIdx = nextRoleNotes.findIndex(
            (r) =>
              r.roleKey === item.roleKey || r.roleLabel === item.roleLabel
          );
          if (rIdx < 0) {
            const fallbackCommon = nextRoleNotes.findIndex(
              (r) => r.roleKey === COMMON_TF_ROLE_KEY
            );
            if (item.roleKey === COMMON_TF_ROLE_KEY && fallbackCommon >= 0) {
              rIdx = fallbackCommon;
            } else {
              nextRoleNotes.push({
                id: createRoleNoteId(item.roleKey),
                roleKey: item.roleKey,
                roleLabel: item.roleLabel,
                assigneeMemberIds: [],
                memo: '',
                memoUpdatedAt: nowIso,
                checklist: [],
                updatedAt: nowIso,
              });
              rIdx = nextRoleNotes.length - 1;
            }
          }
          if (item.kind === 'role_memo') {
            nextRoleNotes[rIdx] = {
              ...nextRoleNotes[rIdx],
              memo: appendSupplementText(nextRoleNotes[rIdx].memo, item.text),
              memoUpdatedAt: nowIso,
              memoAuthorMemberId: currentMember.id,
              updatedAt: nowIso,
            };
          } else {
            const dup = nextRoleNotes[rIdx].checklist.some(
              (c) => c.text.trim() === item.text.trim()
            );
            if (!dup) {
              nextRoleNotes[rIdx] = {
                ...nextRoleNotes[rIdx],
                checklist: [
                  ...nextRoleNotes[rIdx].checklist,
                  {
                    id: createId('rchk'),
                    text: item.text,
                    done: false,
                    updatedAt: nowIso,
                    updatedByMemberId: currentMember.id,
                  },
                ],
                updatedAt: nowIso,
              };
            }
          }
        }
      }

      const nextAgendas = Array.from(
        new Set([...(prev.agendaItems || []), ...addedAgendas])
      );
      const nextDecisions = Array.from(
        new Set([...(prev.decisions || []), ...addedDecisions])
      );
      const extraAttendeeIds = enrichProposal?.attendeeNames
        ? matchMemberIdsByNames(snapshot.members, enrichProposal.attendeeNames)
        : [];

      return {
        ...prev,
        summary: nextSummary,
        etcAgendas: scope === 'MONTHLY' ? nextEtcAgendas : prev.etcAgendas,
        etcNotes: undefined,
        body: nextBody,
        eventOpinions: scope === 'MONTHLY' ? nextOpinions : prev.eventOpinions,
        roleNotes: scope === 'EVENT_TF' ? nextRoleNotes : prev.roleNotes,
        agendaItems: nextAgendas,
        decisions: nextDecisions,
        actionItems: nextActions,
        attendeeMemberIds: Array.from(
          new Set([...prev.attendeeMemberIds, ...extraAttendeeIds])
        ),
        generatedByAi: true,
      };
    });

    if (addedAgendas.length > 0) {
      setAgendaText((prev) =>
        [prev.trim(), ...addedAgendas].filter(Boolean).join('\n')
      );
    }
    if (addedDecisions.length > 0) {
      setDecisionsText((prev) =>
        [prev.trim(), ...addedDecisions].filter(Boolean).join('\n')
      );
    }
    setEnrichProposal(null);
    onToast(`녹음 보충 ${selected.length}건을 회의록에 반영했습니다.`);
  };

  const handleOpenPopoutWindow = () => {
    const saved = buildSnapshotNote();
    onSaveNote(saved);
    broadcastMeetingNoteCommitted(saved);

    const url = new URL(window.location.href);
    url.searchParams.set('popout', 'meeting');
    url.searchParams.set('noteId', saved.id);
    url.searchParams.set('scope', scope);
    if (scope === 'EVENT_TF' && event?.id) {
      url.searchParams.set('eventId', event.id);
    } else {
      url.searchParams.delete('eventId');
    }

    const popup = window.open(
      url.toString(),
      `youth_meeting_popout_${saved.id}`,
      'width=920,height=840,resizable=yes,scrollbars=yes'
    );
    if (!popup) {
      onToast('브라우저 팝업 차단을 해제한 뒤 다시 눌러 주세요.');
      return;
    }
    popup.focus();
    onClose();
    onToast('별도 창으로 회의록을 열었습니다. 공정표와 함께 작성해 보세요.');
  };

  const handleSubmitSave = (e: React.FormEvent) => {
    e.preventDefault();
    const committed = buildSnapshotNote();
    onSaveNote(committed);
    broadcastMeetingNoteCommitted(committed);
    void cleanupMeetingLiveSession(snapshot.workspace.id, committed.id);
    if (!isPopout) {
      onClose();
    } else {
      onToast('회의록을 저장했습니다.');
    }
  };

  const handleAddManualAction = () => {
    const text = newActionText.trim();
    if (!text) return;
    const owner = newActionOwnerId ? memberById.get(newActionOwnerId) : undefined;
    updateNoteAndBroadcast((prev) => ({
      ...prev,
      actionItems: [
        ...prev.actionItems,
        {
          id: createId('mact'),
          text,
          ownerMemberId: owner?.id,
          ownerNameHint: owner?.name,
          dueDate: newActionDue || undefined,
          done: false,
        },
      ],
    }));
    setNewActionText('');
    setNewActionOwnerId('');
  };

  const handleConvertRoleChecklist = (
    roleKey: string,
    roleLabel: string,
    item: MeetingRoleChecklistItem
  ) => {
    if (!onConvertChecklistToTask) return;
    const currentSnap = buildSnapshotNote();
    const createdTaskId = onConvertChecklistToTask({
      note: currentSnap,
      roleKey,
      roleLabel,
      item,
    });
    if (!createdTaskId) return;
    const nowIso = new Date().toISOString();
    updateNoteAndBroadcast((prev) => ({
      ...prev,
      roleNotes: (prev.roleNotes || []).map((rn) =>
        rn.roleKey === roleKey
          ? {
              ...rn,
              checklist: rn.checklist.map((c) =>
                c.id === item.id
                  ? { ...c, convertedTaskId: createdTaskId, updatedAt: nowIso }
                  : c
              ),
              updatedAt: nowIso,
            }
          : rn
      ),
    }));
  };

  const extrasBadgeCount =
    (note.summary.trim() ? 1 : 0) +
    agendaText.split('\n').filter((s) => s.trim()).length +
    decisionsText.split('\n').filter((s) => s.trim()).length +
    note.actionItems.length;

  return (
    <form
      onSubmit={handleSubmitSave}
      className={`@container flex flex-col bg-white ${
        isPopout
          ? 'min-h-screen'
          : 'fixed inset-0 z-50 overflow-y-auto safe-area-bottom md:static md:z-auto md:overflow-visible md:rounded-3xl md:pb-0 md:shadow-card'
      }`}
    >
      {/* 상단 고정 헤더 바 (데스크톱 전역 헤더 아래 정렬 + 모바일 safe-area-top 적용) */}
      <header
        className={`sticky top-0 z-20 flex flex-wrap items-center justify-between gap-t2 border-b border-line bg-white/95 px-4 py-3 backdrop-blur-md md:rounded-t-3xl md:px-5 ${
          isPopout
            ? ''
            : 'pt-[calc(0.75rem+env(safe-area-inset-top,0px))] md:top-[var(--app-sticky-top)] md:pt-3'
        }`}
      >
        <div className="flex min-w-0 items-center gap-t2">
          <button
            type="button"
            onClick={onClose}
            aria-label="편집기 닫기"
            className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-secondary transition hover:bg-surface-canvas hover:text-ink-primary"
          >
            {isPopout ? (
              <X className="h-4 w-4" />
            ) : (
              <ArrowLeft className="h-4 w-4" />
            )}
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-t2">
              <h3 className="truncate text-[15px] font-extrabold text-ink-primary">
                {scope === 'EVENT_TF'
                  ? `${event?.title || 'TF'} 회의록`
                  : '월례회 회의록'}
              </h3>
              <span className="inline-flex shrink-0 items-center gap-t1 rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                <Radio className="h-2.5 w-2.5" />
                <span>
                  {liveStatus === 'syncing'
                    ? '동기화 중'
                    : activePeers.length > 0
                      ? `실시간 · ${activePeers.map((p) => p.name).slice(0, 2).join(', ')}`
                      : '실시간'}
                </span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-t2">
          {!isPopout && (
            <button
              type="button"
              onClick={handleOpenPopoutWindow}
              className="hidden min-h-[36px] items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px] font-bold text-ink-secondary transition hover:bg-surface-canvas md:inline-flex"
            >
              <ExternalLink className="h-3.5 w-3.5 text-ink-muted" />
              <span>새 창으로 열기</span>
            </button>
          )}
          <button
            type="submit"
            className="inline-flex min-h-[36px] items-center whitespace-nowrap rounded-xl bg-brand-primary px-4 py-1.5 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover"
          >
            회의록 저장
          </button>
        </div>
      </header>

      {/* 편집 본문 */}
      <div className="mx-auto w-full max-w-4xl flex-1 space-y-t4 px-4 py-4 md:px-5 md:py-5">
        {/* 제목 · 날짜 · 장소 */}
        <div className="grid grid-cols-1 gap-t3 @min-[540px]:grid-cols-[minmax(0,1fr)_9.5rem_9rem]">
          <input
            id={`${uid}-title`}
            type="text"
            required
            aria-label="회의록 제목"
            value={note.title}
            onChange={(e) =>
              updateNoteAndBroadcast((prev) => ({ ...prev, title: e.target.value }))
            }
            placeholder={
              scope === 'MONTHLY'
                ? '예: 2026년 12월 정기 월례회 회의록'
                : '예: 성탄절 특별 공연 2차 TF 회의'
            }
            className="min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-extrabold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[14px]"
          />
          <input
            id={`${uid}-date`}
            type="date"
            required
            aria-label="회의 일자"
            value={note.meetingDate}
            onChange={(e) =>
              updateNoteAndBroadcast((prev) => ({
                ...prev,
                meetingDate: e.target.value,
                monthKey:
                  scope === 'MONTHLY'
                    ? e.target.value
                      ? e.target.value.slice(0, 7)
                      : prev.monthKey
                    : prev.monthKey,
              }))
            }
            className="min-w-0 rounded-xl border border-line bg-surface-subtle px-2.5 py-2 text-[16px] font-semibold text-ink-secondary tabular-nums outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
          />
          <input
            id={`${uid}-location`}
            type="text"
            aria-label="회의 장소"
            value={note.location || ''}
            onChange={(e) =>
              updateNoteAndBroadcast((prev) => ({
                ...prev,
                location: e.target.value,
              }))
            }
            placeholder="장소 (예: 청년부실)"
            className="min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] text-ink-secondary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
          />
        </div>

        {/* 상단 1줄 하이브리드 오디오 바 */}
        <MeetingHybridAudioBar
          context={{
            scope,
            eventId: event?.id,
            eventTitle: event?.title,
            meetingDate: note.meetingDate,
            location: note.location || '청년부실',
          }}
          audioFiles={audioFiles}
          backedUpAudioFiles={backedUpAudioFiles}
          resolveBackedUpFileHref={(att) =>
            resolveWorkspaceFileHref(
              att.driveFileId,
              att.fileUrl,
              scope === 'EVENT_TF'
            )
          }
          runMode={aiRunMode}
          onChangeRunMode={setAiRunMode}
          hasExistingDraft={hasDraftContent}
          running={aiRunning}
          stage={aiStage}
          progressDetail={aiProgressDetail}
          error={aiError}
          needsAccessCode={needsAccessCode}
          accessCodeDraft={accessCodeDraft}
          onChangeAccessCodeDraft={setAccessCodeDraft}
          onAddFiles={handleAddAudioFiles}
          onRemoveFile={handleRemoveAudioFile}
          onRemoveBackedUpFile={handleRemoveBackedUpFile}
          onAddSampleFile={handleAddSampleFile}
          driveAudioSupported={Boolean(onListMeetingAudioFromDrive)}
          driveAudioList={driveAudioList}
          driveAudioLoading={driveAudioLoading}
          driveAudioAutoMatching={driveAudioAutoMatching}
          driveAudioError={driveAudioError}
          unlinkedAudioCount={unlinkedAudioCount}
          onLoadDriveAudioList={(force) => void handleLoadDriveAudioList(force)}
          onToggleDriveAudio={handleToggleDriveAudio}
          onRunAi={(code) => void handleRunHybridAi(code)}
          onToast={onToast}
        />

        {/* AI 녹음 대조 결과 — 사용자 확인 후 병합 바 */}
        {enrichProposal && (
          <MeetingEnrichReviewBar
            proposal={enrichProposal}
            onApplySelected={handleApplyEnrichItems}
            onDismiss={() => setEnrichProposal(null)}
          />
        )}

        {/* 핵심 작성 영역: 월례회(행사별 의견+기타) vs TF(역할별 체크리스트·메모) */}
        {scope === 'MONTHLY' ? (
          <MeetingEventOpinionsEditor
            snapshot={snapshot}
            activeTerm={activeTerm}
            opinions={note.eventOpinions || []}
            etcAgendas={note.etcAgendas || []}
            currentNoteId={note.id}
            currentMonthKey={(note.monthKey || note.meetingDate || today).slice(
              0,
              7
            )}
            currentMeetingDate={note.meetingDate}
            onChangeOpinions={(nextOpinions) =>
              updateNoteAndBroadcast((prev) => ({
                ...prev,
                eventOpinions: nextOpinions,
              }))
            }
            onChangeEtcAgendas={(nextEtcAgendas) =>
              updateNoteAndBroadcast((prev) => ({
                ...prev,
                etcAgendas: nextEtcAgendas,
                etcNotes: undefined,
              }))
            }
          />
        ) : (
          <TfRoleMeetingBoard
            roleNotes={note.roleNotes || []}
            members={snapshot.members}
            currentMemberId={currentMember.id}
            recentlySyncedRoleKeys={recentlySyncedRoleKeys}
            onUpdateRoleNotes={(updater) =>
              updateNoteAndBroadcast((prev) => ({
                ...prev,
                roleNotes: updater(prev.roleNotes || []),
              }))
            }
            onActiveMemoRoleChange={setActiveMemoRoleKey}
            onConvertChecklistToTask={
              onConvertChecklistToTask ? handleConvertRoleChecklist : undefined
            }
            onOpenTask={onOpenTask}
          />
        )}

        {/* 보조 항목 1: 참석자 · 요약 · 안건 · 결정 */}
        <details className="tds-details">
          <summary>
            <span className="inline-flex items-center gap-t2">
              <Users className="h-3.5 w-3.5 text-ink-muted" />
              <span>참석자 · 요약 · 안건 · 결정</span>
              <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
                참석 {note.attendeeMemberIds.length}명
                {extrasBadgeCount - note.actionItems.length > 0
                  ? ` · ${extrasBadgeCount - note.actionItems.length}건`
                  : ''}
              </span>
            </span>
          </summary>

          <div className="space-y-t4 border-t border-line bg-white p-t3">
            {/* 참석자 선택 */}
            <div className="space-y-t2">
              <div className="flex flex-wrap items-center justify-between gap-t2">
                <span className="text-[12px] font-bold text-ink-secondary">
                  참석자 ({note.attendeeMemberIds.length}명)
                </span>
                <div className="flex flex-wrap items-center gap-t2 text-[11px] font-bold">
                  {scope === 'EVENT_TF' && defaultTfMemberIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateNoteAndBroadcast((prev) => ({
                          ...prev,
                          attendeeMemberIds: defaultTfMemberIds,
                        }))
                      }
                      className="min-h-[28px] rounded-lg bg-brand-soft px-2 py-1 text-brand-primary"
                    >
                      TF 전체
                    </button>
                  )}
                  {standingExecMemberIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateNoteAndBroadcast((prev) => ({
                          ...prev,
                          attendeeMemberIds: standingExecMemberIds,
                        }))
                      }
                      className="min-h-[28px] rounded-lg bg-[#F3E8FF] px-2 py-1 text-[#6D28D9]"
                    >
                      임원단
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      updateNoteAndBroadcast((prev) => ({
                        ...prev,
                        attendeeMemberIds: snapshot.members.map((m) => m.id),
                      }))
                    }
                    className="min-h-[28px] rounded-lg bg-surface-canvas px-2 py-1 text-ink-secondary"
                  >
                    전체
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-t2">
                {snapshot.members.map((m) => {
                  const selected = note.attendeeMemberIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updateNoteAndBroadcast((prev) => ({
                          ...prev,
                          attendeeMemberIds: prev.attendeeMemberIds.includes(m.id)
                            ? prev.attendeeMemberIds.filter((id) => id !== m.id)
                            : [...prev.attendeeMemberIds, m.id],
                        }))
                      }
                      className={`min-h-[30px] rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                        selected
                          ? 'bg-ink-primary text-white'
                          : 'border border-line bg-white text-ink-secondary'
                      }`}
                    >
                      {m.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 핵심 요약 */}
            <div>
              <label
                htmlFor={`${uid}-summary`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                핵심 요약
              </label>
              <textarea
                id={`${uid}-summary`}
                rows={2}
                value={note.summary}
                onChange={(e) =>
                  updateNoteAndBroadcast((prev) => ({
                    ...prev,
                    summary: e.target.value,
                  }))
                }
                placeholder="핵심 결론 요약"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
              />
            </div>

            {/* 안건 & 결정사항 */}
            <div className="grid grid-cols-1 gap-t3 @min-[480px]:grid-cols-2">
              <div>
                <label
                  htmlFor={`${uid}-agenda`}
                  className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                >
                  주요 안건
                </label>
                <textarea
                  id={`${uid}-agenda`}
                  rows={3}
                  value={agendaText}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setAgendaText(nextVal);
                    updateNoteAndBroadcast((prev) => ({
                      ...prev,
                      agendaItems: nextVal
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }));
                  }}
                  placeholder="안건 입력"
                  className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                />
              </div>
              <div>
                <label
                  htmlFor={`${uid}-decisions`}
                  className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                >
                  확정 결정사항
                </label>
                <textarea
                  id={`${uid}-decisions`}
                  rows={3}
                  value={decisionsText}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDecisionsText(nextVal);
                    updateNoteAndBroadcast((prev) => ({
                      ...prev,
                      decisions: nextVal
                        .split('\n')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }));
                  }}
                  placeholder="결정사항 입력"
                  className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                />
              </div>
            </div>
          </div>
        </details>

        {/* 보조 항목 2: 후속 할 일 */}
        <details className="tds-details">
          <summary>
            <span className="inline-flex items-center gap-t2">
              <span>후속 할 일</span>
              <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
                {note.actionItems.length}건
              </span>
            </span>
          </summary>

          <div className="space-y-t3 border-t border-line bg-white p-t3">
            {note.actionItems.map((act) => {
              const ownerName = act.ownerMemberId
                ? memberById.get(act.ownerMemberId)?.name
                : act.ownerNameHint;
              return (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-2.5 py-1.5 text-[12.5px]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink-primary">{act.text}</p>
                    {(ownerName || act.dueDate) && (
                      <p className="text-[11px] text-ink-muted tabular-nums">
                        {[ownerName, act.dueDate].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="할 일 제거"
                    onClick={() =>
                      updateNoteAndBroadcast((prev) => ({
                        ...prev,
                        actionItems: prev.actionItems.filter(
                          (a) => a.id !== act.id
                        ),
                      }))
                    }
                    className="ui-target-btn flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}

            <div className="grid grid-cols-1 gap-t2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
              <input
                type="text"
                value={newActionText}
                onChange={(e) => setNewActionText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddManualAction();
                  }
                }}
                placeholder="후속 할 일 추가"
                className="min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
              />
              <select
                aria-label="할 일 담당자"
                value={newActionOwnerId}
                onChange={(e) => setNewActionOwnerId(e.target.value)}
                className="rounded-xl border border-line bg-white px-2.5 py-2 text-[16px] font-semibold text-ink-secondary sm:text-[12px]"
              >
                <option value="">담당 미지정</option>
                {snapshot.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="할 일 마감일"
                value={newActionDue}
                onChange={(e) => setNewActionDue(e.target.value)}
                className="rounded-xl border border-line bg-white px-2.5 py-2 text-[16px] tabular-nums text-ink-secondary sm:text-[12px]"
              />
              <button
                type="button"
                onClick={handleAddManualAction}
                className="inline-flex min-h-[38px] items-center justify-center gap-t1 rounded-xl bg-ink-primary px-3 py-1.5 text-[12px] font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>추가</span>
              </button>
            </div>
          </div>
        </details>

        {/* 보조 항목 3: 자유 기록 · 원문 녹취록 */}
        <details
          className="tds-details"
          open={transcriptSectionOpen}
          onToggle={(e) => setTranscriptSectionOpen(e.currentTarget.open)}
        >
          <summary>
            <span className="inline-flex items-center gap-t2">
              <FileAudio className="h-3.5 w-3.5 text-ink-muted" />
              <span>자유 기록 · 녹취록</span>
              {Boolean(note.transcript?.trim()) && (
                <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
                  {(note.transcript || '').trim().length.toLocaleString()}자
                </span>
              )}
            </span>
          </summary>
          <div className="space-y-t3 border-t border-line bg-white p-t3">
            <div>
              <label
                htmlFor={`${uid}-body`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                자유 상세 기록
              </label>
              <textarea
                id={`${uid}-body`}
                rows={4}
                value={note.body}
                onChange={(e) =>
                  updateNoteAndBroadcast((prev) => ({
                    ...prev,
                    body: e.target.value,
                  }))
                }
                placeholder="추가 메모"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] leading-relaxed outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
              />
            </div>

            {Boolean(note.transcript?.trim()) && (
              <div>
                <label
                  htmlFor={`${uid}-transcript`}
                  className="mb-t2 block text-[12px] font-semibold text-ink-muted"
                >
                  원문 녹취록
                </label>
                <textarea
                  id={`${uid}-transcript`}
                  rows={5}
                  value={note.transcript || ''}
                  onChange={(e) =>
                    updateNoteAndBroadcast((prev) => ({
                      ...prev,
                      transcript: e.target.value,
                    }))
                  }
                  className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] leading-relaxed text-ink-secondary outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                />
              </div>
            )}
          </div>
        </details>
      </div>
    </form>
  );
};
