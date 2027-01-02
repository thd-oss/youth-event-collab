import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useBackDismissable } from '../hooks/useBackDismissable';

export interface TdsModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 행사명·마감일·회기 칩 등 구조화된 1줄 컨텍스트 메타 전용 (서술형 설명문 금지) */
  contextMeta?: React.ReactNode;
  /** 헤더 우측 닫기(X) 버튼 좌측에 배치할 보조 아이콘 액션 (예: 설정 토글) */
  headerActions?: React.ReactNode;
  wide?: boolean;
  isDirty?: boolean;
  disableDirtyGuard?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export interface ModalActionBarProps {
  /** 좌측 보조 액션들 (삭제, 초기화, 캘린더, 알림 등) */
  secondary?: React.ReactNode;
  /** 우측 주 액션 (저장, 확인, 닫기 등) */
  primary?: React.ReactNode;
  /** 커스텀 직접 배치용 슬롯 */
  children?: React.ReactNode;
  /** secondary 없이 primary 단독일 때 전체 너비 확장 여부 (기본 true) */
  stretchPrimaryWhenAlone?: boolean;
  className?: string;
}

/**
 * 모달 푸터 전용 반응형 액션 바:
 * - 컨테이너 폭 < 340px: 보조 액션과 주 액션을 2줄로 안전 분리(주 액션 전체 폭)
 * - 컨테이너 폭 >= 340px: 좌우 1줄 정렬 + 필요 시 자동 줄바꿈
 * - 내부 버튼·링크는 whitespace-nowrap 보장
 */
export const ModalActionBar: React.FC<ModalActionBarProps> = ({
  secondary,
  primary,
  children,
  stretchPrimaryWhenAlone = true,
  className = '',
}) => {
  if (!secondary && !primary) {
    return (
      <div className={`@container w-full min-w-0 ${className}`}>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-t2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {children}
        </div>
      </div>
    );
  }

  if (!secondary && primary) {
    return (
      <div className={`@container w-full min-w-0 ${className}`}>
        <div
          className={`flex w-full min-w-0 items-center gap-t2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap ${
            stretchPrimaryWhenAlone ? '[&>*]:flex-1' : 'flex-wrap justify-end'
          }`}
        >
          {primary}
        </div>
      </div>
    );
  }

  if (secondary && !primary) {
    return (
      <div className={`@container w-full min-w-0 ${className}`}>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-start gap-t2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {secondary}
        </div>
      </div>
    );
  }

  return (
    <div className={`@container w-full min-w-0 ${className}`}>
      <div className="flex flex-col gap-t2 @min-[340px]:flex-row @min-[340px]:flex-wrap @min-[340px]:items-center @min-[340px]:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-t2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {secondary}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-t2 [&>*]:flex-1 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap @min-[340px]:ml-auto @min-[340px]:[&>*]:flex-none">
          {primary}
        </div>
      </div>
    </div>
  );
};

type SheetAnimState = 'entering' | 'open' | 'closing';

const SHEET_CLOSE_DURATION_MS = 240;

/**
 * Native <dialog> modal / bottom-sheet with GPU-composited Apple fluid drawer motion:
 * - Mobile (<768px): solid bottom sheet gliding up/down with cubic-bezier(0.32, 0.72, 0, 1)
 * - Desktop (>=768px): subtle scale(0.96) + opacity entrance/exit
 * - Top-layer showModal() focus trap, animated Esc & backdrop dismissal (Safari fallback included)
 */
export const TdsModal: React.FC<TdsModalProps> = ({
  open,
  onClose,
  title,
  contextMeta,
  headerActions,
  wide = false,
  isDirty = false,
  disableDirtyGuard = false,
  footer,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);
  const openRaf2Ref = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const hasUserInputRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const titleId = useId();
  const [rendered, setRendered] = useState(open);
  const [sheetState, setSheetState] = useState<SheetAnimState>('entering');

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const clearOpenRafs = useCallback(() => {
    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    if (openRaf2Ref.current !== null) {
      window.cancelAnimationFrame(openRaf2Ref.current);
      openRaf2Ref.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    clearCloseTimer();
    clearOpenRafs();
  }, [clearCloseTimer, clearOpenRafs]);

  const finalizeClose = useCallback(
    (notifyParent: boolean) => {
      clearAllTimers();
      isClosingRef.current = false;
      const dialog = dialogRef.current;
      if (dialog && dialog.open) {
        dialog.close();
      }
      setRendered(false);
      setSheetState('entering');
      if (notifyParent) {
        onCloseRef.current();
      }
    },
    [clearAllTimers]
  );

  const startAnimatedClose = useCallback(
    (notifyParent: boolean) => {
      if (isClosingRef.current) return;
      isClosingRef.current = true;
      clearAllTimers();
      const prefersReduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReduced) {
        finalizeClose(notifyParent);
        return;
      }
      setSheetState('closing');
      closeTimerRef.current = window.setTimeout(() => {
        finalizeClose(notifyParent);
      }, SHEET_CLOSE_DURATION_MS);
    },
    [clearAllTimers, finalizeClose]
  );

  // Sync external `open` prop -> mount/open (only cancel close timer, never open rAFs!) or animated exit
  useEffect(() => {
    if (open) {
      hasUserInputRef.current = false;
      isClosingRef.current = false;
      clearCloseTimer();
      setRendered(true);
    } else {
      hasUserInputRef.current = false;
      if (rendered) {
        startAnimatedClose(false);
      }
    }
  }, [open, rendered, clearCloseTimer, startAnimatedClose]);

  const { requestDismiss, markDirty } = useBackDismissable({
    open: rendered && open && sheetState !== 'closing',
    priority: 'modal',
    dirty: !disableDirtyGuard && Boolean(isDirty),
    isDirty: () => !disableDirtyGuard && Boolean(isDirty || hasUserInputRef.current),
    onDismiss: () => startAnimatedClose(true),
  });

  // Open native <dialog> top-layer & trigger GPU entrance transition after initial frame paint (iOS Safari safe)
  useLayoutEffect(() => {
    if (!rendered || !open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    clearOpenRafs();
    if (!dialog.open) {
      setSheetState('entering');
      dialog.showModal();
      void dialog.getBoundingClientRect();
    }

    openRafRef.current = window.requestAnimationFrame(() => {
      openRafRef.current = null;
      openRaf2Ref.current = window.requestAnimationFrame(() => {
        openRaf2Ref.current = null;
        if (!isClosingRef.current) {
          setSheetState('open');
        }
      });
    });

    return () => {
      clearOpenRafs();
    };
  }, [rendered, open, clearOpenRafs]);

  // Intercept Esc & backdrop dismissal so exit glides smoothly instead of snapping
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!rendered || !dialog) return;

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

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const isInsideContent =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!isInsideContent) {
        startAnimatedClose(true);
      }
    };

    dialog.addEventListener('input', handleFormActivity, true);
    dialog.addEventListener('change', handleFormActivity, true);
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('click', handleBackdropClick);

    return () => {
      dialog.removeEventListener('input', handleFormActivity, true);
      dialog.removeEventListener('change', handleFormActivity, true);
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [rendered, startAnimatedClose, requestDismiss, disableDirtyGuard, markDirty]);

  useEffect(() => () => clearAllTimers(), [clearAllTimers]);

  if (!rendered) return null;

  return (
    <dialog
      ref={dialogRef}
      data-sheet-state={sheetState}
      aria-labelledby={titleId}
      className={wide ? 'tds-sheet-wide' : 'tds-sheet'}
    >
      <div className="@container/modal flex max-h-[92dvh] flex-col overflow-x-hidden bg-white md:max-h-[88dvh]">
        <div
          aria-hidden="true"
          className="mx-auto mt-t2 h-1 w-9 shrink-0 rounded-full bg-line-strong md:hidden"
        />
        <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-t3 border-b border-surface-canvas bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-ko-wrap text-[17px] font-bold leading-snug tracking-tight text-ink-primary sm:text-[18px]"
            >
              {title}
            </h2>
            {contextMeta && (
              <div className="mt-t1 flex min-w-0 flex-wrap items-center gap-t2 text-[12px] font-medium leading-snug text-ink-muted">
                {contextMeta}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-t2">
            {headerActions}
            <button
              type="button"
              onClick={() => startAnimatedClose(true)}
              aria-label="닫기"
              className="ui-target-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-canvas text-ink-secondary touch-manipulation transition-colors duration-150 hover:bg-line active:scale-[0.96]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="@container scrollable-panel min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3.5 sm:px-6 sm:py-5">
          {children}
        </div>

        {footer && (
          <footer className="@container sticky bottom-0 z-10 shrink-0 border-t border-surface-canvas bg-white px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom,0px))] sm:px-6 sm:pt-3.5 sm:pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
};
