import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface TdsModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  wide?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Native <dialog> modal / bottom-sheet following modern-web-guidance:
 * - Declarative light-dismiss via closedby="any" + bounding-box click fallback for Safari
 * - Top-layer showModal() focus trap & Esc handling
 * - Pure-CSS overscroll-behavior: contain scroll locking (no root overflow mutation)
 */
export const TdsModal: React.FC<TdsModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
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
      <div className="flex max-h-[92dvh] flex-col bg-white md:max-h-[88dvh]">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#D1D6DB] md:hidden"
        />
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[#F2F4F6] bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="text-[17px] font-bold leading-snug tracking-tight text-[#191F28] break-keep sm:text-[18px]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#6B7684] break-keep sm:text-[13px]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="닫기"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F4F6] text-[#4E5968] transition hover:bg-[#E5E8EB]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 sm:px-6 sm:py-5">
          {children}
        </div>

        {footer && (
          <footer className="sticky bottom-0 z-10 border-t border-[#F2F4F6] bg-white px-4 py-2.5 safe-area-bottom sm:px-6 sm:py-3.5">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
};
