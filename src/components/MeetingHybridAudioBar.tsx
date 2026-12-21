import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Cloud,
  FileAudio,
  KeyRound,
  Loader2,
  Mic,
  Paperclip,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { MeetingAudioAttachment } from '../types/domain';
import {
  clearRecordingBackup,
  formatRecordingDuration,
  inspectRecoverableRecording,
  isInAppRecordingSupported,
  meetingRecorderController,
  MeetingRecorderState,
  MeetingRecordingContext,
  recoverBackedUpRecordingFiles,
  RecoverableRecordingInfo,
} from '../utils/meetingAudioRecorder';
import {
  MAX_MEETING_AUDIO_FILES,
  MAX_TOTAL_MEETING_AUDIO_BYTES,
  MeetingAiRunMode,
  MeetingAiStage,
} from '../repositories/MeetingAiAdapter';
import { IS_PRODUCTION_EDITION } from '../utils/appEdition';
import { formatFileSize } from '../utils/fileFormatters';
import { ConfirmActionModal } from './ConfirmActionModal';

interface MeetingHybridAudioBarProps {
  context: MeetingRecordingContext;
  audioFiles: File[];
  backedUpAudioFiles?: MeetingAudioAttachment[];
  resolveBackedUpFileHref?: (att: MeetingAudioAttachment) => string | undefined;
  runMode?: MeetingAiRunMode;
  onChangeRunMode?: (mode: MeetingAiRunMode) => void;
  hasExistingDraft: boolean;
  running: boolean;
  stage: MeetingAiStage | null;
  progressDetail: string | null;
  error: string | null;
  needsAccessCode: boolean;
  accessCodeDraft: string;
  onChangeAccessCodeDraft: (val: string) => void;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onRemoveBackedUpFile?: (index: number) => void;
  onAddSampleFile?: () => void;
  onRunAi: (accessCodeOverride?: string) => void;
  onToast: (message: string) => void;
}

const STAGE_LABEL: Record<MeetingAiStage, string> = {
  uploading: '준비 중...',
  analyzing: '분석 중...',
  structuring: '정리 중...',
  done: '완료',
};

/**
 * 회의록 통합 편집기 상단의 1줄 하이브리드 오디오 컨트롤 바.
 * - 입력하면서 바로 녹음하거나, 외부 녹음 파일을 첨부해 AI 초안/누락 보충을 실행한다.
 */
export const MeetingHybridAudioBar: React.FC<MeetingHybridAudioBarProps> = ({
  context,
  audioFiles,
  backedUpAudioFiles = [],
  resolveBackedUpFileHref,
  runMode = 'overwrite',
  onChangeRunMode,
  hasExistingDraft,
  running,
  stage,
  progressDetail,
  error,
  needsAccessCode,
  accessCodeDraft,
  onChangeAccessCodeDraft,
  onAddFiles,
  onRemoveFile,
  onRemoveBackedUpFile,
  onAddSampleFile,
  onRunAi,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [recState, setRecState] = useState<MeetingRecorderState>(() =>
    meetingRecorderController.getState()
  );
  const [recoverable, setRecoverable] =
    useState<RecoverableRecordingInfo | null>(null);
  const [recBusy, setRecBusy] = useState(false);
  const [cancelRecConfirmOpen, setCancelRecConfirmOpen] = useState(false);

  useEffect(() => {
    return meetingRecorderController.subscribe(setRecState);
  }, []);

  useEffect(() => {
    if (recState.status !== 'idle') {
      setRecoverable(null);
      return;
    }
    let cancelled = false;
    void inspectRecoverableRecording().then((info) => {
      if (!cancelled) setRecoverable(info);
    });
    return () => {
      cancelled = true;
    };
  }, [recState.status]);

  const recordingSupported = isInAppRecordingSupported();
  const isRecActive = recState.status !== 'idle';
  const isRecording = recState.status === 'recording';
  const isInterrupted = recState.status === 'interrupted';

  const handleStartRec = async () => {
    if (recBusy || running) return;
    setRecBusy(true);
    try {
      await meetingRecorderController.start(context);
    } finally {
      setRecBusy(false);
    }
  };

  const handleResumeInterrupted = async () => {
    if (recBusy || running) return;
    setRecBusy(true);
    try {
      await meetingRecorderController.start(context, {
        continueExistingSession: true,
      });
    } finally {
      setRecBusy(false);
    }
  };

  const handleFinishRec = async () => {
    if (recBusy) return;
    setRecBusy(true);
    try {
      const { files } = await meetingRecorderController.finish();
      if (files.length === 0) {
        onToast('저장된 녹음 내용이 없습니다.');
        return;
      }
      onAddFiles(files);
      onToast(
        files.length > 1
          ? `녹음 ${files.length}개 파트를 첨부했습니다.`
          : '녹음을 완료해 첨부했습니다.'
      );
    } finally {
      setRecBusy(false);
    }
  };

  const handleCancelRecConfirmed = async () => {
    setCancelRecConfirmOpen(false);
    await meetingRecorderController.cancel();
    onToast('녹음을 취소했습니다.');
  };

  const handleRecoverBackup = async () => {
    if (recBusy) return;
    setRecBusy(true);
    try {
      const { files } = await recoverBackedUpRecordingFiles();
      await clearRecordingBackup();
      setRecoverable(null);
      if (files.length > 0) {
        onAddFiles(files);
        onToast(`이전 녹음 ${files.length}개 파트를 복구했습니다.`);
      }
    } finally {
      setRecBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files;
    if (picked && picked.length > 0) {
      const sorted = Array.from(picked).sort((a, b) =>
        a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' })
      );
      onAddFiles(sorted);
    }
    e.target.value = '';
  };

  const totalBytes = audioFiles.reduce((s, f) => s + f.size, 0);
  const hasAnyAudio = audioFiles.length > 0 || backedUpAudioFiles.length > 0;
  const effectiveRunMode: MeetingAiRunMode =
    !hasExistingDraft && runMode === 'enrich' ? 'overwrite' : runMode;
  const actionLabel =
    effectiveRunMode === 'transcribe_only'
      ? '전체 전사'
      : effectiveRunMode === 'enrich'
        ? '빠진 내용 보충'
        : hasExistingDraft
          ? '다시 분석'
          : 'AI 초안 채우기';
  const overLimit =
    audioFiles.length + backedUpAudioFiles.length > MAX_MEETING_AUDIO_FILES ||
    totalBytes > MAX_TOTAL_MEETING_AUDIO_BYTES;

  return (
    <div className="space-y-t2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-2.5">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.aac,.flac,.amr,.3gp"
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* 메인 1줄 컨트롤 바 */}
      <div className="flex flex-wrap items-center justify-between gap-t2">
        {isRecActive ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-t2">
            <span
              className={`inline-flex items-center gap-t1 rounded-xl px-2.5 py-1.5 text-[12.5px] font-extrabold tabular-nums ${
                isInterrupted
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : isRecording
                    ? 'bg-[#FFF0F1] text-[#C81E2B]'
                    : 'bg-[#F2F4F6] text-[#4E5968]'
              }`}
            >
              {isInterrupted ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    isRecording ? 'animate-pulse bg-[#F04452]' : 'bg-[#8B95A1]'
                  }`}
                />
              )}
              <span>{formatRecordingDuration(recState.elapsedSec)}</span>
              {recState.completedParts.length > 0 && (
                <span className="text-[10.5px] font-bold opacity-80">
                  파트 {recState.completedParts.length + (isInterrupted ? 0 : 1)}
                </span>
              )}
            </span>

            {isInterrupted ? (
              <button
                type="button"
                disabled={recBusy}
                onClick={() => void handleResumeInterrupted()}
                className="inline-flex h-8 items-center gap-t1 rounded-xl border border-[#E5E8EB] bg-white px-2.5 text-[12px] font-bold text-[#191F28] transition hover:bg-[#F2F4F6]"
              >
                <Play className="h-3 w-3 text-[#F04452]" />
                <span>이어 녹음</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  isRecording
                    ? meetingRecorderController.pause()
                    : meetingRecorderController.resume()
                }
                className="inline-flex h-8 items-center gap-t1 rounded-xl border border-[#E5E8EB] bg-white px-2.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#F2F4F6]"
              >
                {isRecording ? (
                  <>
                    <Pause className="h-3 w-3" />
                    <span>일시정지</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 text-[#F04452]" />
                    <span>재개</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              disabled={recBusy}
              onClick={() => void handleFinishRec()}
              className="inline-flex h-8 items-center gap-t1 rounded-xl bg-[#191F28] px-3 text-[12px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
            >
              {isInterrupted ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Square className="h-3 w-3 fill-current" />
              )}
              <span>녹음 완료</span>
            </button>

            <button
              type="button"
              aria-label="녹음 취소"
              onClick={() => setCancelRecConfirmOpen(true)}
              className="ui-target-btn flex h-8 w-8 items-center justify-center rounded-xl text-[#8B95A1] transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-t2">
            {recordingSupported && (
              <button
                type="button"
                disabled={running || recBusy}
                onClick={() => void handleStartRec()}
                className="inline-flex h-8 items-center gap-t1 whitespace-nowrap rounded-xl border border-[#FECDD3] bg-[#FFF5F6] px-2.5 text-[12px] font-bold text-[#C81E2B] transition hover:bg-[#FFE4E6] disabled:opacity-50"
              >
                <Mic className="h-3.5 w-3.5 shrink-0" />
                <span>녹음</span>
              </button>
            )}
            <button
              type="button"
              disabled={running}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-t1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#F2F4F6] disabled:opacity-50"
            >
              <Paperclip className="h-3.5 w-3.5 shrink-0 text-[#6B7684]" />
              <span>녹음 올리기</span>
            </button>
            {!IS_PRODUCTION_EDITION && onAddSampleFile && !hasAnyAudio && (
              <button
                type="button"
                disabled={running}
                onClick={onAddSampleFile}
                className="inline-flex h-8 items-center gap-t1 whitespace-nowrap rounded-xl px-2 text-[11.5px] font-semibold text-[#6B7684] transition hover:bg-[#F2F4F6] hover:text-[#191F28]"
              >
                <FileAudio className="h-3.5 w-3.5 shrink-0" />
                <span>샘플 녹음</span>
              </button>
            )}
          </div>
        )}

        {/* 우측: 녹음(로컬 또는 백업)이 있을 때만 활성화되는 분석 방식 선택 + 단일 실행 버튼 */}
        {hasAnyAudio && !isRecActive && (
          <div className="flex flex-wrap items-center gap-t2">
            {onChangeRunMode && !running && (
              <select
                aria-label="분석 방식"
                value={effectiveRunMode}
                onChange={(e) =>
                  onChangeRunMode(e.target.value as MeetingAiRunMode)
                }
                className="h-8 rounded-xl border border-[#E5E8EB] bg-white px-2.5 text-[12px] font-semibold text-[#333D4B] outline-none focus:border-[#3182F6]"
              >
                <option value="overwrite">
                  {hasExistingDraft ? '전체 다시 분석' : '초안 채우기'}
                </option>
                {hasExistingDraft && (
                  <option value="enrich">빠진 내용 보충</option>
                )}
                <option value="transcribe_only">전사만 다시 하기</option>
              </select>
            )}
            <button
              type="button"
              disabled={running || overLimit}
              onClick={() => onRunAi()}
              className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 text-[12px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>
                    {progressDetail || (stage ? STAGE_LABEL[stage] : '분석 중...')}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                  <span>{actionLabel}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* 미완료 녹음 복구 안내 (백업이 있을 때만 노출) */}
      {!isRecActive && recoverable && (
        <div className="flex flex-wrap items-center justify-between gap-t2 rounded-xl bg-[#FFFBEB] px-2.5 py-2 text-[11.5px] font-semibold text-[#92400E]">
          <span className="inline-flex items-center gap-t2">
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>
              미완료 녹음 ({recoverable.partCount}개 ·{' '}
              {formatRecordingDuration(recoverable.totalDurationSec)})
            </span>
          </span>
          <div className="flex items-center gap-t2">
            <button
              type="button"
              onClick={() => void handleRecoverBackup()}
              className="rounded-lg bg-[#D97706] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#B45309]"
            >
              불러오기
            </button>
            <button
              type="button"
              onClick={() => {
                void clearRecordingBackup();
                setRecoverable(null);
              }}
              className="rounded-lg px-1.5 py-1 text-[11px] font-semibold text-[#92400E]/75 hover:bg-[#FEF3C7]"
            >
              삭제
            </button>
          </div>
        </div>
      )}

      {/* 첨부된 녹음 파일 칩 목록 (백업 녹음 + 신규 로컬 파일) */}
      {hasAnyAudio && (
        <div className="flex flex-wrap items-center gap-t2">
          {backedUpAudioFiles.map((att, idx) => {
            const href = resolveBackedUpFileHref?.(att);
            return (
              <span
                key={`backup-${att.driveFileId || att.fileName}-${idx}`}
                className="inline-flex max-w-full items-center gap-t1 rounded-lg border border-[#CFE2FF] bg-[#F5F9FF] px-2 py-1 text-[11.5px] font-semibold text-[#1B64DA]"
              >
                <Cloud className="h-3.5 w-3.5 shrink-0" />
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-w-0 items-center gap-t1 hover:underline"
                  >
                    <span className="max-w-[180px] truncate">{att.fileName}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="max-w-[180px] truncate">{att.fileName}</span>
                )}
                {typeof att.sizeBytes === 'number' && att.sizeBytes > 0 && (
                  <span className="shrink-0 text-[10.5px] text-[#4E7CC9] tabular-nums">
                    {formatFileSize(att.sizeBytes)}
                  </span>
                )}
                {!running && onRemoveBackedUpFile && (
                  <button
                    type="button"
                    aria-label={`${att.fileName} 분석 대상에서 제외`}
                    onClick={() => onRemoveBackedUpFile(idx)}
                    className="ui-target-btn flex h-5 w-5 items-center justify-center rounded text-[#4E7CC9] hover:bg-white hover:text-[#191F28]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            );
          })}
          {audioFiles.map((file, idx) => (
            <span
              key={`${file.name}-${file.size}-${idx}`}
              className="inline-flex max-w-full items-center gap-t1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[11.5px] font-semibold text-[#333D4B]"
            >
              <FileAudio className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
              <span className="max-w-[180px] truncate">{file.name}</span>
              <span className="shrink-0 text-[10.5px] text-[#8B95A1] tabular-nums">
                {formatFileSize(file.size)}
              </span>
              {!running && (
                <button
                  type="button"
                  aria-label={`${file.name} 제거`}
                  onClick={() => onRemoveFile(idx)}
                  className="ui-target-btn flex h-5 w-5 items-center justify-center rounded text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#191F28]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* 부서 접근 코드 필요 시 인라인 1줄 입력 */}
      {needsAccessCode && (
        <div className="flex flex-wrap items-center gap-t2 rounded-xl border border-[#BFDBFE] bg-[#F4F8FF] p-2">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#1B64DA]" />
          <input
            type="password"
            value={accessCodeDraft}
            onChange={(e) => onChangeAccessCodeDraft(e.target.value)}
            placeholder="부서 AI 접근 코드 입력"
            className="min-w-[140px] flex-1 rounded-lg border border-[#D1D6DB] bg-white px-2.5 py-1.5 text-[16px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6] sm:text-[12px]"
          />
          <button
            type="button"
            disabled={running || !accessCodeDraft.trim()}
            onClick={() => onRunAi(accessCodeDraft.trim())}
            className="min-h-[34px] rounded-lg bg-[#191F28] px-3 py-1 text-[11.5px] font-bold text-white hover:bg-[#333D4B] disabled:opacity-50"
          >
            확인 후 실행
          </button>
        </div>
      )}

      {error && (
        <p className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#C81E2B]">
          {error}
        </p>
      )}

      <ConfirmActionModal
        open={cancelRecConfirmOpen}
        title="녹음 취소"
        targetName="진행 중인 녹음"
        impactBadges={[formatRecordingDuration(recState.elapsedSec)]}
        confirmLabel="녹음 취소"
        onClose={() => setCancelRecConfirmOpen(false)}
        onConfirm={() => void handleCancelRecConfirmed()}
      />
    </div>
  );
};
