import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Mic,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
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
import { MAX_MEETING_AUDIO_FILES } from '../repositories/MeetingAiAdapter';

interface MeetingModalRecorderCardProps {
  context: MeetingRecordingContext;
  hasExistingFiles: boolean;
  disabled: boolean;
  onPickFilesClick: () => void;
  onRecordedFilesReady: (files: File[]) => void;
  onMinimizeModal: () => void;
  onToast: (message: string) => void;
}

/**
 * AI 회의록 모달 내부의 직접 녹음 · 미완료 녹음 복구 · 파일 선택 진입 카드.
 */
export const MeetingModalRecorderCard: React.FC<
  MeetingModalRecorderCardProps
> = ({
  context,
  hasExistingFiles,
  disabled,
  onPickFilesClick,
  onRecordedFilesReady,
  onMinimizeModal,
  onToast,
}) => {
  const [recState, setRecState] = useState<MeetingRecorderState>(() =>
    meetingRecorderController.getState()
  );
  const [recoverable, setRecoverable] =
    useState<RecoverableRecordingInfo | null>(null);
  const [busy, setBusy] = useState(false);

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
  const isActive = recState.status !== 'idle';
  const isRecording = recState.status === 'recording';
  const isPaused = recState.status === 'paused';
  const isInterrupted = recState.status === 'interrupted';

  const handleStart = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await meetingRecorderController.start(context);
    } finally {
      setBusy(false);
    }
  };

  const handleResumeInterrupted = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await meetingRecorderController.start(context, {
        continueExistingSession: true,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFinish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { files } = await meetingRecorderController.finish();
      if (files.length === 0) {
        onToast('저장된 녹음 내용이 없습니다.');
        return;
      }
      onRecordedFilesReady(files);
      onToast(
        files.length > 1
          ? `녹음 ${files.length}개 파트를 추가했습니다.`
          : '녹음 파일을 목록에 추가했습니다.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!window.confirm('진행 중인 녹음을 취소하고 삭제할까요?')) return;
    await meetingRecorderController.cancel();
    onToast('녹음을 취소했습니다.');
  };

  const handleRecoverBackup = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { files } = await recoverBackedUpRecordingFiles();
      await clearRecordingBackup();
      setRecoverable(null);
      if (files.length > 0) {
        onRecordedFilesReady(files);
        onToast(`이전 미완료 녹음 ${files.length}개 파트를 복구했습니다.`);
      } else {
        onToast('복구할 녹음 데이터가 비어 있습니다.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardBackup = async () => {
    await clearRecordingBackup();
    setRecoverable(null);
  };

  const barMultipliers = [0.4, 0.75, 1, 0.85, 0.55, 0.9, 0.45];

  if (isActive) {
    const partCount =
      recState.completedParts.length + (isInterrupted ? 0 : 1);
    return (
      <div className="space-y-3 rounded-2xl border border-[#FECDD3] bg-[#FFF5F6] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                isInterrupted
                  ? 'bg-[#FEF3C7] text-[#D97706]'
                  : isRecording
                    ? 'bg-[#F04452] text-white'
                    : 'bg-[#E5E8EB] text-[#4E5968]'
              }`}
            >
              {isInterrupted ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                {isRecording && (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 animate-pulse rounded-full bg-[#F04452]"
                  />
                )}
                <span className="text-[1rem] font-extrabold tracking-tight text-[#191F28] tabular-nums">
                  {formatRecordingDuration(recState.elapsedSec)}
                </span>
                {partCount > 1 && (
                  <span className="rounded-md bg-white px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#C81E2B] ring-1 ring-[#FECDD3] tabular-nums">
                    파트 {partCount}
                  </span>
                )}
              </div>
              <p className="text-[0.71875rem] font-semibold text-[#6B7684]">
                {isInterrupted
                  ? '녹음이 중단됨 · 직전 분량 저장됨'
                  : isPaused
                    ? '일시정지됨'
                    : '녹음 중 · 화면을 켜 둔 상태를 유지해 주세요'}
              </p>
            </div>
          </div>

          {/* 실시간 입력 레벨 */}
          {isRecording && (
            <div
              aria-hidden="true"
              className="flex h-6 items-end gap-1 rounded-xl bg-white/80 px-2.5 py-1"
            >
              {barMultipliers.map((mult, idx) => {
                const pct = Math.max(
                  18,
                  Math.min(100, Math.round(recState.audioLevel * mult * 100))
                );
                return (
                  <span
                    key={idx}
                    style={{ height: `${pct}%` }}
                    className="w-1 rounded-full bg-[#F04452] transition-all duration-100"
                  />
                );
              })}
            </div>
          )}
        </div>

        {recState.notice && (
          <p className="text-ko-wrap rounded-xl bg-[#FEF3C7] px-3 py-2 text-[0.71875rem] font-semibold text-[#92400E]">
            {recState.notice}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {isInterrupted ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResumeInterrupted()}
                className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E5E8EB] bg-white px-3 text-[0.75rem] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
              >
                <Play className="h-3.5 w-3.5 text-[#F04452]" />
                <span>이어 녹음</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    isRecording
                      ? meetingRecorderController.pause()
                      : meetingRecorderController.resume()
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E5E8EB] bg-white px-3 text-[0.75rem] font-bold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                >
                  {isRecording ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>일시정지</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#F04452]" />
                      <span>재개</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onMinimizeModal}
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-[#E5E8EB] bg-white px-2.5 text-[0.75rem] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>창 닫고 계속</span>
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="녹음 취소"
              onClick={() => void handleCancel()}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#8B95A1] transition hover:border-[#FECDD3] hover:text-[#C81E2B]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFinish()}
              className="inline-flex h-8 items-center gap-1 rounded-xl bg-[#191F28] px-3 text-[0.75rem] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
            >
              {isInterrupted ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Square className="h-3 w-3 fill-current" />
              )}
              <span>녹음 완료</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {recoverable && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-[0.75rem] font-bold text-[#92400E]">
              이전 미완료 녹음본이 있습니다
            </p>
            <p className="text-[0.6875rem] font-semibold text-[#B45309] tabular-nums">
              {recoverable.partCount}개 파트 ·{' '}
              {formatRecordingDuration(recoverable.totalDurationSec)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRecoverBackup()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#D97706] px-2.5 text-[0.71875rem] font-bold text-white transition hover:bg-[#B45309]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>복구</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDiscardBackup()}
              className="inline-flex h-7 items-center rounded-lg border border-[#FDE68A] bg-white px-2 text-[0.71875rem] font-semibold text-[#92400E] hover:bg-[#FEF3C7]"
            >
              삭제
            </button>
          </div>
        </div>
      )}

      {recState.error && (
        <p
          role="alert"
          className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[0.75rem] font-semibold text-[#C81E2B]"
        >
          {recState.error}
        </p>
      )}

      {!hasExistingFiles && (
        <div
          className={`grid gap-2.5 ${
            recordingSupported ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {recordingSupported && (
            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => void handleStart()}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#FECDD3] bg-[#FFF8F8] px-3 py-5 text-center transition hover:border-[#F04452] hover:bg-[#FFF0F1]/70 disabled:opacity-50"
            >
              <div
                aria-hidden="true"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#FFE4E6] text-[#F04452]"
              >
                <Mic className="h-5 w-5" />
              </div>
              <div className="space-y-0.5">
                <p className="text-[0.84375rem] font-bold text-[#191F28]">
                  직접 녹음
                </p>
                <p className="text-[0.71875rem] text-[#6B7684]">
                  회의 바로 녹음
                </p>
              </div>
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={onPickFilesClick}
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#D1D6DB] bg-[#FAFBFD] px-3 py-5 text-center transition hover:border-[#3182F6] hover:bg-[#F5F9FF]/50 disabled:opacity-50"
          >
            <div
              aria-hidden="true"
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EEF5FF] text-[#3182F6]"
            >
              <Upload className="h-5 w-5" />
            </div>
            <div className="space-y-0.5">
              <p className="text-[0.84375rem] font-bold text-[#191F28]">
                파일 선택
              </p>
              <p className="text-[0.71875rem] text-[#6B7684]">
                최대 {MAX_MEETING_AUDIO_FILES}개 첨부
              </p>
            </div>
          </button>
        </div>
      )}
    </div>
  );
};
