import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useBackDismissable } from '../../hooks/useBackDismissable';

interface TdsDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  meta?: string;
  variant?: 'bottom-sheet' | 'modal';
  size?: 'default' | 'wide';
  isDirty?: boolean;
  disableDirtyGuard?: boolean;
  bodyClassName?: string;
  children: React.ReactNode;
}

export const TdsDialog: React.FC<TdsDialogProps> = ({
  open,
  onClose,
  title,
  meta,
  variant = 'bottom-sheet',
  size = 'default',
  isDirty = false,
  disableDirtyGuard = false,
  bodyClassName,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const hasUserInputRef = useRef(false);
  const titleId = useId();

  const { requestDismiss, markDirty } = useBackDismissable({
    open,
    priority: 'modal',
    dirty: !disableDirtyGuard && Boolean(isDirty),
    isDirty: () => !disableDirtyGuard && Boolean(isDirty || hasUserInputRef.current),
    onDismiss: () => {
      if (dialogRef.current?.open) {
        dialogRef.current.close();
      } else {
        onClose();
      }
    },
  });

  useEffect(() => {
    hasUserInputRef.current = false;
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [open]);

  // modern-web-guidance: light-dismiss-a-dialog fallback for browsers without native closedby="any" support
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleFormActivity = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type === 'search') {
        return;
      }
      hasUserInputRef.current = true;
      if (!disableDirtyGuard) {
        markDirty();
      }
    };

    const handleCancel = (event: Event) => {
      event.preventDefault();
      requestDismiss();
    };

    const handleNativeClose = () => {
      onClose();
    };

    const handleBackdropClick = (event: MouseEvent) => {
      if ('closedBy' in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;

      const rect = dialog.getBoundingClientRect();
      const isDialogContent =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;

      if (isDialogContent) return;
      dialog.close();
    };

    dialog.addEventListener('input', handleFormActivity, true);
    dialog.addEventListener('change', handleFormActivity, true);
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleNativeClose);
    dialog.addEventListener('click', handleBackdropClick);

    return () => {
      dialog.removeEventListener('input', handleFormActivity, true);
      dialog.removeEventListener('change', handleFormActivity, true);
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleNativeClose);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onClose, requestDismiss, disableDirtyGuard, markDirty]);

  const dialogClassName =
    size === 'wide'
      ? 'tds-modal-wide no-print'
      : variant === 'bottom-sheet'
        ? 'tds-bottom-sheet no-print'
        : 'tds-modal-sheet no-print';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={dialogClassName}
      {...({ closedby: 'any' } as React.DialogHTMLAttributes<HTMLDialogElement>)}
    >
      <div
        className={`flex flex-col bg-[#FFFFFF] ${
          size === 'wide' ? 'max-h-[92dvh] h-[92dvh] md:h-auto' : 'max-h-[90dvh]'
        }`}
      >
        {/* 바텀 시트 상단 핸들바 (wide 모드는 모바일 < md 에서만 바텀시트 형태이므로 md:hidden 적용) */}
        {(variant === 'bottom-sheet' || size === 'wide') && (
          <div
            className={`pt-3 pb-1 flex justify-center shrink-0 ${
              size === 'wide' ? 'md:hidden' : ''
            }`}
          >
            <div className="w-9 h-1 bg-line-strong rounded-full" />
          </div>
        )}

        {/* 시트 헤더 */}
        <div className="px-4 sm:px-6 pt-4 pb-3 flex items-start justify-between gap-t2 shrink-0">
          <div className="min-w-0 flex-1 pr-2">
            <h2
              id={titleId}
              className="text-[18px] sm:text-[19px] font-bold text-ink-primary leading-snug break-words [word-break:keep-all]"
            >
              {title}
            </h2>
            {meta && (
              <p className="mt-0.5 truncate text-[12.5px] font-medium text-ink-subtle">
                {meta}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="닫기"
            className="w-10 h-10 shrink-0 rounded-full bg-surface-canvas text-ink-secondary flex items-center justify-center active:scale-[0.97] active:bg-line transition-all duration-150 ease-out"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 시트 스크롤 본문 */}
        <div
          className={
            bodyClassName ??
            'px-4 sm:px-6 safe-area-bottom sm:pb-7 overflow-y-auto flex-1'
          }
        >
          {children}
        </div>
      </div>
    </dialog>
  );
};
