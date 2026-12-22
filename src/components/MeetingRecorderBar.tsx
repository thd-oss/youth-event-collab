import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Mic,
  Pause,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import {
  formatRecordingDuration,
  meetingRecorderController,
  MeetingRecorderState,
  MeetingRecordingContext,
} from '../utils/meetingAudioRecorder';

interface MeetingRecorderBarProps {
  /** 미니 바에서 완료·열기를 눌렀을 때 회의록 탭으로 이동하는 핸들러 */
  onNavigateToMeetings: (context: MeetingRecordingContext | null) => void;
  onToast: (message: string) => void;
}

/**
 * 모달을 닫거나 다른 탭(일정·예산·회계)을 보는 동안에도
 * 화면 하단에 유지되는 콤팩트 전역 회의 녹음 컨트롤 바.
 */
export const MeetingRecorderBar: React.FC<MeetingRecorderBarProps> = ({
  onNavigateToMeetings,
  onToast,
}) => {
  const [recState, setRecState] = useState<MeetingRecorderState>(() =>
    meetingRecorderController.getState()
  );
  const [modalVisible, setModalVisible] = useState<boolean>(() =>
    meetingRecorderController.getModalRecorderVisible()
  );
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    return meetingRecorderController.subscribe((next) => {
      setRecState(next);
      setModalVisible(meetingRecorderController.getModalRecorderVisible());
    });
  }, []);

  // 대기 상태이거나 AI 회의록 모달이 열려 있어 인라인 UI가 보일 때는 플로팅 바를 숨김
  if (recState.status === 'idle' || modalVisible) {
    return null;
  }

  const isRecording = recState.status === 'recording';
  const isPaused = recState.status === 'paused';
  const isInterrupted = recState.status === 'interrupted';
  const partCount =
    recState.completedParts.length + (isInterrupted ? 0 : 1);

  const handleFinish = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      const { files, context } = await meetingRecorderController.finish();
      if (files.length === 0) {
        onToast('저장된 녹음 데이터가 없어 취소되었습니다.');
        return;
      }
      meetingRecorderController.queueDeliveryForAiModal(files, context);
      onNavigateToMeetings(context);
      onToast(
        files.length > 1
          ? `녹음 ${files.length}개 파트를 완료해 AI 회의록 모달에 담았습니다.`
          : '녹음을 완료해 AI 회의록 모달에 담았습니다.'
      );
    } finally {
      setFinishing(false);
    }
  };

  const handleResumeFromInterrupt = async () => {
    if (!recState.context) return;
    await meetingRecorderController.start(recState.context, {
      continueExistingSession: true,
    });
  };

  const handleDiscard = async () => {
    if (!window.confirm('진행 중인 녹음을 취소하고 삭제할까요?')) return;
    await meetingRecorderController.cancel();
    onToast('녹음을 취소했습니다.');
  };

  const barHeights = [0.45, 0.85, 1, 0.7, 0.5];

  return (
    <div
      role="region"
      aria-label="회의 녹음 상태"
      className="no-print fixed right-3 bottom-20 left-3 z-40 mx-auto max-w-[440px] sm:bottom-5"
    >
      <div className="flex items-center justify-between gap-t2 rounded-2xl border border-ink-primary/10 bg-ink-primary/95 px-3.5 py-2.5 text-white shadow-xl backdrop-blur-md">
        {/* 좌측: 상태 점 + 타이머 + 레벨 바 */}
        <div className="flex min-w-0 items-center gap-t2">
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              isInterrupted
                ? 'bg-[#F59E0B]/20 text-[#FBBF24]'
                : isRecording
                  ? 'bg-[#F04452]/20 text-[#FF6B76]'
                  : 'bg-white/10 text-white/75'
            }`}
          >
            {isInterrupted ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-t2">
              {isRecording && (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#F04452]"
                />
              )}
              <span className="text-[13.5px] font-bold tracking-tight tabular-nums">
                {formatRecordingDuration(recState.elapsedSec)}
              </span>
              {partCount > 1 && (
                <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white/90 tabular-nums">
                  파트 {partCount}
                </span>
              )}
              {isRecording && (
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-flex h-3.5 items-end gap-[2px]"
                >
                  {barHeights.map((mult, idx) => {
                    const pct = Math.max(
                      20,
                      Math.min(100, Math.round(recState.audioLevel * mult * 100))
                    );
                    return (
                      <span
                        key={idx}
                        style={{ height: `${pct}%` }}
                        className="w-[2.5px] rounded-full bg-[#4ADE80] transition-all duration-100"
                      />
                    );
                  })}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-white/70">
              {isInterrupted
                ? '녹음 중단됨 · 직전 분량 저장됨'
                : isPaused
                  ? '일시정지됨'
                  : recState.context?.eventTitle || '회의 녹음 중'}
            </p>
          </div>
        </div>

        {/* 우측: 제어 버튼 */}
        <div className="flex shrink-0 items-center gap-t2">
          {isInterrupted ? (
            <button
              type="button"
              onClick={() => void handleResumeFromInterrupt()}
              className="inline-flex h-8 items-center gap-t1 rounded-xl bg-white/15 px-2.5 text-[11.5px] font-bold text-white transition hover:bg-white/25"
            >
              <Play className="h-3 w-3" />
              <span>이어 녹음</span>
            </button>
          ) : (
            <button
              type="button"
              aria-label={isRecording ? '녹음 일시정지' : '녹음 재개'}
              onClick={() =>
                isRecording
                  ? meetingRecorderController.pause()
                  : meetingRecorderController.resume()
              }
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 text-white transition hover:bg-white/25"
            >
              {isRecording ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            disabled={finishing}
            onClick={() => void handleFinish()}
            className="inline-flex h-8 items-center gap-t1 rounded-xl bg-brand-primary px-3 text-[12px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-50"
          >
            {isInterrupted ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Square className="h-3 w-3 fill-current" />
            )}
            <span>완료</span>
          </button>

          <button
            type="button"
            aria-label="녹음 취소"
            onClick={() => void handleDiscard()}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-white/60 transition hover:bg-white/10 hover:text-[#FF6B76]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
