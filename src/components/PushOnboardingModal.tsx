import React, { useState } from 'react';
import {
  AlertCircle,
  BellOff,
  BellRing,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { PushDeviceState } from '../hooks/usePushDevice';
import { IosAddToHomeSymbol, IosShareSymbol } from './IosShareSymbol';
import { ModalActionBar, TdsModal } from './TdsModal';
import { RolePill } from './UiPrimitives';

interface PushOnboardingModalProps {
  open: boolean;
  onDismissForThisVisit: () => void;
  pushDevice: PushDeviceState;
  onToast: (message: string) => void;
}

type PromptVariant = 'ios_install' | 'denied' | 'register';

const IOS_INSTALL_STEPS = [
  {
    step: '1',
    icon: IosShareSymbol,
    text: 'Safari 주소창 왼쪽 메뉴에서 공유를 눌러 주세요.',
  },
  {
    step: '2',
    icon: IosAddToHomeSymbol,
    text: '메뉴에서 홈 화면에 추가를 선택해 주세요.',
  },
  {
    step: '3',
    icon: Smartphone,
    text: '홈 화면에 생긴 빵빵한 청년부 아이콘으로 열어 알림을 켜 주세요.',
  },
] as const;

/**
 * 가입 직후 및 미등록 기기 재접속 시 매번 표시되는 필수 푸시 기기 등록 안내 모달.
 * - 영구 숨김 없이 이번 접속(메모리)에서만 닫히며, 기기 등록 완료 시 자동으로 사라진다.
 * - NotificationsView와 동일한 usePushDevice 상태/핸들러를 공유한다 (1 State = 1 Control).
 */
export const PushOnboardingModal: React.FC<PushOnboardingModalProps> = ({
  open,
  onDismissForThisVisit,
  pushDevice,
  onToast,
}) => {
  const [rechecking, setRechecking] = useState(false);

  const variant: PromptVariant = pushDevice.iosNonStandalone
    ? 'ios_install'
    : pushDevice.pushStatus.permission === 'denied'
    ? 'denied'
    : 'register';

  const handleClose = () => {
    onDismissForThisVisit();
  };

  const handleEnableClick = async () => {
    const result = await pushDevice.enablePush();
    onToast(result.message);
  };

  const handleRecheckClick = async () => {
    setRechecking(true);
    try {
      const latest = await pushDevice.refreshStatus();
      if (latest.connected) {
        onToast('알림 권한이 확인되어 이 기기가 등록되었습니다.');
      } else if (latest.permission === 'granted') {
        onToast('권한이 허용되었습니다. 기기 재등록을 눌러 연결을 완료해 주세요.');
      } else if (latest.permission === 'denied') {
        onToast(
          '아직 알림이 차단되어 있습니다. 기기 설정에서 허용 후 다시 확인해 주세요.'
        );
      } else {
        onToast('이제 푸시 알림 켜기 버튼을 눌러 등록을 완료해 주세요.');
      }
    } finally {
      setRechecking(false);
    }
  };

  const modalTitle =
    variant === 'ios_install'
      ? '홈 화면에 추가 후 알림 켜기'
      : variant === 'denied'
      ? '알림 권한이 차단되어 있어요'
      : pushDevice.needsDeviceReregister
      ? '이 기기 푸시 재등록이 필요해요'
      : '이 기기에서 알림 받기';

  const badgeLabel =
    variant === 'denied'
      ? '차단됨'
      : pushDevice.needsDeviceReregister
      ? '재등록 필요'
      : '필수 설정';

  const badgeTone = variant === 'denied' ? 'rose' : 'amber';

  const footer =
    variant === 'ios_install' ? (
      <ModalActionBar
        primary={
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex min-h-[46px] items-center justify-center rounded-xl bg-brand-primary px-4 py-2.5 text-[14px] font-semibold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-brand-primary-hover"
          >
            확인했어요
          </button>
        }
      />
    ) : (
      <ModalActionBar
        secondary={
          <button
            type="button"
            disabled={pushDevice.pushBusy || rechecking}
            onClick={handleClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3.5 py-2 text-[13.5px] font-semibold text-ink-muted touch-manipulation select-none transition-colors duration-150 hover:bg-surface-canvas hover:text-ink-secondary disabled:opacity-50"
          >
            나중에 하기
          </button>
        }
        primary={
          variant === 'denied' ? (
            <button
              type="button"
              disabled={rechecking}
              onClick={() => void handleRecheckClick()}
              className="inline-flex min-h-[46px] items-center justify-center gap-t2 rounded-xl bg-brand-primary px-5 py-2.5 text-[14px] font-semibold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-brand-primary-hover disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${rechecking ? 'animate-spin' : ''}`}
              />
              <span>{rechecking ? '확인 중...' : '권한 다시 확인'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={pushDevice.pushBusy}
              onClick={() => void handleEnableClick()}
              className="inline-flex min-h-[46px] items-center justify-center gap-t2 rounded-xl bg-brand-primary px-5 py-2.5 text-[14px] font-semibold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-brand-primary-hover disabled:opacity-60"
            >
              <BellRing className="h-4 w-4 shrink-0" />
              <span>
                {pushDevice.pushBusy
                  ? '등록 중...'
                  : pushDevice.needsDeviceReregister
                  ? '기기 재등록'
                  : '푸시 알림 켜기'}
              </span>
            </button>
          )
        }
      />
    );

  return (
    <TdsModal
      open={open}
      onClose={handleClose}
      title={modalTitle}
      contextMeta={
        <RolePill label={badgeLabel} colorToken={badgeTone} prefixDot />
      }
      footer={footer}
    >
      <div className="space-y-t4">
        <div className="flex items-start gap-t3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
              variant === 'denied'
                ? 'bg-[#FFF0F1] text-[#F04452]'
                : 'bg-brand-soft text-brand-primary'
            }`}
          >
            {variant === 'denied' ? (
              <BellOff className="h-5 w-5" />
            ) : variant === 'ios_install' ? (
              <Smartphone className="h-5 w-5" />
            ) : (
              <BellRing className="h-5 w-5" />
            )}
          </div>
          <p className="text-ko-wrap min-w-0 flex-1 pt-0.5 text-[14px] font-medium leading-[1.65] text-ink-secondary">
            {variant === 'ios_install'
              ? '아이폰은 홈 화면에 앱을 추가해야 일정·담당 업무 푸시 알림을 받을 수 있어요.'
              : variant === 'denied'
              ? '알림이 꺼져 있으면 공지와 담당 업무 알림을 놓칠 수 있어요. 브라우저 또는 기기 설정에서 알림을 허용해 주세요.'
              : '행사 공지·담당 업무 알림을 받으려면 이 기기의 푸시 알림을 꼭 켜 두어야 해요.'}
          </p>
        </div>

        {variant === 'ios_install' && (
          <ol className="space-y-t3 rounded-2xl bg-surface-subtle p-t3">
            {IOS_INSTALL_STEPS.map(({ step, icon: Icon, text }) => (
              <li key={step} className="flex items-start gap-t3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[12px] font-bold text-brand-primary tabular-nums ring-1 ring-line">
                  {step}
                </span>
                <div className="flex min-w-0 flex-1 items-start gap-t2 pt-0.5">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-secondary" />
                  <span className="text-ko-wrap min-w-0 text-[13.5px] font-medium leading-snug text-ink-primary">
                    {text}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}

        {variant === 'denied' && (
          <div className="rounded-2xl bg-[#FFF8EB] px-3.5 py-3 text-[13px] font-medium leading-relaxed text-[#92400E]">
            주소창 왼쪽 사이트 설정(또는 기기 설정 → 알림 → 빵빵한 청년부)에서 알림을{' '}
            <strong className="font-bold">허용</strong>으로 바꾼 뒤 아래{' '}
            <strong className="font-bold">권한 다시 확인</strong>을 눌러 주세요.
          </div>
        )}

        {variant === 'register' && pushDevice.lastError && (
          <div
            role="alert"
            className="flex items-start gap-t2 rounded-2xl bg-[#FFF0F1] px-3.5 py-3 text-[13px] font-semibold leading-snug text-[#C81E2B]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="text-ko-wrap min-w-0">{pushDevice.lastError}</span>
          </div>
        )}
      </div>
    </TdsModal>
  );
};
