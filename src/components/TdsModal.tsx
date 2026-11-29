import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

export interface TdsModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 행사명·마감일·회기 칩 등 구조화된 1줄 컨텍스트 메타 전용 (서술형 설명문 금지) */
  contextMeta?: React.ReactNode;
  wide?: boolean;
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
        <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {children}
        </div>
      </div>
    );
  }

  if (!secondary && primary) {
    return (
      <div className={`@container w-full min-w-0 ${className}`}>
        <div
          className={`flex w-full min-w-0 items-center gap-2 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap ${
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
        <div className="flex w-full min-w-0 flex-wrap items-center justify-start gap-1.5 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {secondary}
        </div>
      </div>
    );
  }

  return (
    <div className={`@container w-full min-w-0 ${className}`}>
      <div className="flex flex-col gap-2 @min-[340px]:flex-row @min-[340px]:flex-wrap @min-[340px]:items-center @min-[340px]:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
          {secondary}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 [&>*]:flex-1 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap @min-[340px]:ml-auto @min-[340px]:[&>*]:flex-none">
          {primary}
        </div>
      </div>
    </div>
  );
};

/**
 * Native <dialog> modal / bottom-sheet following modern-web-guidance:
 * - Declarative light-dismiss via closedby="any" + bounding-box click fallback for Safari
 * - Top-layer showModal() focus trap & Esc handling
 * - Pure-CSS overscroll-behavior: contain scroll locking (no root overflow mutation)
 * - Built-in @container/modal containment + overflow-x-hidden + sticky footer slot
 */
export const TdsModal: React.FC<TdsModalProps> = ({
  open,
  onClose,
  title,
  contextMeta,
  wide = false,
  footer,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      onClose();
    };

    dialog.addEventListener('close', handleClose);

    // Mandatory fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' &&
      'closedBy' in HTMLDialogElement.prototype;

    const handleFallbackBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const isInsideContent =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!isInsideContent) {
        dialog.close();
      }
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('click', handleFallbackBackdropClick);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('click', handleFallbackBackdropClick);
      }
    };
  }, [onClose]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      className={wide ? 'tds-sheet-wide' : 'tds-sheet'}
    >
      <div className="@container/modal flex max-h-[92dvh] flex-col overflow-x-hidden bg-white md:max-h-[88dvh]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#D1D6DB] md:hidden"
        />
        <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-3 border-b border-[#F2F4F6] bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-ko-wrap text-[17px] font-bold leading-snug tracking-tight text-[#191F28] sm:text-[18px]"
            >
              {title}
            </h2>
            {contextMeta && (
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] font-medium leading-snug text-[#6B7684]">
                {contextMeta}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="닫기"
            className="ui-target-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F4F6] text-[#4E5968] transition hover:bg-[#E5E8EB]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="@container scrollable-panel min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3.5 sm:px-6 sm:py-5">
          {children}
        </div>

        {footer && (
          <footer className="@container sticky bottom-0 z-10 shrink-0 border-t border-[#F2F4F6] bg-white px-4 py-2.5 safe-area-bottom sm:px-6 sm:py-3.5">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
};
