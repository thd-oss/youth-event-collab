import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { ModalActionBar, TdsModal } from './TdsModal';
import { AppBrandMark } from './AppBrandMark';
import {
  IosAddToHomeInlineBadge,
  IosShareInlineBadge,
} from './IosShareSymbol';
import { buildIosReinstallUrl } from '../utils/pwaInstallGate';

export interface IosIconUpdateModalProps {
  open: boolean;
  onDismissForThisVisit: () => void;
  onDismissPermanently: () => void;
  onToast: (message: string) => void;
}

/**
 * 구버전 iOS 홈 화면 아이콘 실행자에게 새 아이콘/이름 재설치를 부드럽게 안내하는 비강제 모달.
 * - 강제 차단이 없으며 '이미 바꿨어요'로 영구 숨김이 가능하다.
 */
export const IosIconUpdateModal: React.FC<IosIconUpdateModalProps> = ({
  open,
  onDismissForThisVisit,
  onDismissPermanently,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyUrl = async () => {
    const url = buildIosReinstallUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      onToast('설치 주소를 복사했어요. Safari에 붙여넣어 열어 주세요.');
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      try {
        const input = document.createElement('textarea');
        input.value = url;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopied(true);
        onToast('설치 주소를 복사했어요. Safari에 붙여넣어 열어 주세요.');
        window.setTimeout(() => setCopied(false), 2200);
      } catch {
        onToast('주소 복사에 실패했습니다. 다시 시도해 주세요.');
      }
    }
  };

  return (
    <TdsModal
      open={open}
      onClose={onDismissForThisVisit}
      title="새 홈 화면 아이콘 안내"
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={onDismissPermanently}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-xl border border-line bg-white px-3.5 text-[13.5px] font-semibold text-ink-secondary transition hover:bg-surface-subtle active:scale-[0.98]"
            >
              이미 바꿨어요
            </button>
          }
          primary={
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex min-h-[44px] items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover active:scale-[0.98]"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>주소 복사됨</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>설치 주소 복사하기</span>
                </>
              )}
            </button>
          }
        />
      }
    >
      <div className="space-y-t4 px-5 py-4">
        <div className="flex flex-col items-center rounded-2xl bg-surface-offwhite px-4 py-4 text-center ring-1 ring-line">
          <AppBrandMark
            variant="app-icon"
            className="h-14 w-14 drop-shadow-[0_6px_14px_rgba(102,25,38,0.14)]"
          />
          <div className="mt-t2 text-[14.5px] font-extrabold tracking-tight text-ink-primary">
            빵빵한 청년부
          </div>
        </div>

        <ol className="space-y-t3 rounded-2xl bg-surface-subtle p-t4">
          <li className="flex items-start gap-t3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-primary text-[12px] font-bold text-white tabular-nums">
              1
            </span>
            <p className="text-ko-wrap min-w-0 flex-1 text-[13.5px] font-medium leading-[1.58] text-ink-primary">
              홈 화면의 기존 <strong className="font-bold">청년부TF</strong> 아이콘을 먼저 삭제해 주세요.
            </p>
          </li>
          <li className="flex items-start gap-t3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-primary text-[12px] font-bold text-white tabular-nums">
              2
            </span>
            <p className="text-ko-wrap min-w-0 flex-1 text-[13.5px] font-medium leading-[1.58] text-ink-primary">
              아래 버튼으로 주소를 복사해 <strong className="font-bold">Safari</strong>에 붙여넣어 열어 주세요.
            </p>
          </li>
          <li className="flex items-start gap-t3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-primary text-[12px] font-bold text-white tabular-nums">
              3
            </span>
            <p className="text-ko-wrap min-w-0 flex-1 text-[13.5px] font-medium leading-[1.58] text-ink-primary">
              Safari에서 <IosShareInlineBadge /> → <IosAddToHomeInlineBadge />로 추가해 주세요.
            </p>
          </li>
        </ol>

        <p className="text-ko-wrap text-[12px] font-medium leading-relaxed text-ink-muted">
          재설치 후 Google 로그인과 알림 허용만 1회 다시 진행해 주세요.
        </p>
      </div>
    </TdsModal>
  );
};
