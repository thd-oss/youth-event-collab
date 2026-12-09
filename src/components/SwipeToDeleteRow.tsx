import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';

const SWIPE_OPEN_EVENT = 'youth-swipe-row-open';
const REVEAL_WIDTH_PX = 76;
const INTENT_THRESHOLD_PX = 10;
const SNAP_OPEN_RATIO = 0.5;
const FLICK_VELOCITY_PX_PER_MS = -0.45;
const MAX_OVERSWIPE_PX = 36;
const RUBBER_BAND_FACTOR = 0.25;

export interface SwipeToDeleteRowProps {
  rowId: string;
  disabled?: boolean;
  deleteLabel?: string;
  compact?: boolean;
  /** 닫힌 상태 기본 배경 클래스 (좌측 슬라이드 시 우측 삭제 영역을 깔끔히 가림) */
  surfaceClassName?: string;
  onRequestDelete: () => void;
  children: React.ReactNode;
}

/**
 * 1:1 직접 조작 좌측 슬라이드 삭제 컨테이너.
 * - `touch-action: pan-y`로 세로 스크롤을 보존하고, 수평 의도가 확정될 때만 포인터를 캡처한다.
 * - 드래그 중 React setState 없이 DOM transform(GPU translate3d)만 직접 갱신해 60/120fps를 유지한다.
 * - 한 화면에서 동시에 1개 행만 열리도록 전역 CustomEvent로 동기화한다.
 */
export const SwipeToDeleteRow: React.FC<SwipeToDeleteRowProps> = ({
  rowId,
  disabled = false,
  deleteLabel = '삭제',
  compact = false,
  surfaceClassName = 'bg-white',
  onRequestDelete,
  children,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const revealRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const isOpenRef = useRef(false);
  isOpenRef.current = isOpen;

  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    baseOffset: number;
    currentOffset: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    lockedAxis: 'none' | 'horizontal' | 'vertical';
    didMove: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    baseOffset: 0,
    currentOffset: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    lockedAxis: 'none',
    didMove: false,
  });

  const applyOffset = useCallback((offsetPx: number, animate: boolean) => {
    const el = contentRef.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.style.transition =
      animate && !prefersReduced
        ? 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1)'
        : 'none';
    el.style.transform = `translate3d(${offsetPx}px, 0, 0)`;
    dragRef.current.currentOffset = offsetPx;

    const revealEl = revealRef.current;
    if (revealEl) {
      const visible = offsetPx < -1;
      revealEl.style.opacity = visible ? '1' : '0';
      revealEl.style.pointerEvents =
        offsetPx <= -REVEAL_WIDTH_PX * SNAP_OPEN_RATIO ? 'auto' : 'none';
    }
  }, []);

  const closeRow = useCallback(() => {
    setIsOpen(false);
    applyOffset(0, true);
  }, [applyOffset]);

  const openRow = useCallback(() => {
    setIsOpen(true);
    applyOffset(-REVEAL_WIDTH_PX, true);
    window.dispatchEvent(
      new CustomEvent<{ rowId: string }>(SWIPE_OPEN_EVENT, {
        detail: { rowId },
      })
    );
  }, [applyOffset, rowId]);

  useEffect(() => {
    if (disabled && isOpenRef.current) {
      closeRow();
    }
  }, [disabled, closeRow]);

  // 다른 행이 열리거나 외부 영역 터치 시 자동 닫힘
  useEffect(() => {
    const handleOtherOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ rowId: string }>).detail;
      if (detail?.rowId !== rowId && isOpenRef.current) {
        closeRow();
      }
    };
    window.addEventListener(SWIPE_OPEN_EVENT, handleOtherOpen);
    return () => {
      window.removeEventListener(SWIPE_OPEN_EVENT, handleOtherOpen);
    };
  }, [rowId, closeRow]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      closeRow();
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [isOpen, closeRow]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    // 멀티터치 진행 중 두 번째 포인터로 인한 드래그 상태 덮어쓰기·반열림 고착 방지
    if (dragRef.current.pointerId !== null) return;
    // 마우스 좌클릭 외 버튼 무시, 입력 필드 내부 드래그(텍스트 선택) 방해 방지
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;

    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseOffset: isOpenRef.current ? -REVEAL_WIDTH_PX : 0,
      currentOffset: isOpenRef.current ? -REVEAL_WIDTH_PX : 0,
      lastX: e.clientX,
      lastTime: now,
      velocityX: 0,
      lockedAxis: 'none',
      didMove: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (disabled || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.lockedAxis === 'none') {
      if (Math.abs(dx) < INTENT_THRESHOLD_PX && Math.abs(dy) < INTENT_THRESHOLD_PX) {
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        // 닫힌 상태에서 오른쪽으로 스와이프 시작하면 의도 없음 처리
        if (!isOpenRef.current && dx > 0) {
          drag.lockedAxis = 'vertical';
          return;
        }
        drag.lockedAxis = 'horizontal';
        drag.didMove = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 일부 브라우저 환경 폴백
        }
      } else {
        drag.lockedAxis = 'vertical';
        return;
      }
    }

    if (drag.lockedAxis !== 'horizontal') return;

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    drag.velocityX = (e.clientX - drag.lastX) / dt;
    drag.lastX = e.clientX;
    drag.lastTime = now;

    let nextOffset = drag.baseOffset + dx;
    if (nextOffset > 0) {
      nextOffset = 0;
    } else if (nextOffset < -REVEAL_WIDTH_PX) {
      const over = -nextOffset - REVEAL_WIDTH_PX;
      const damped = Math.min(MAX_OVERSWIPE_PX, over * RUBBER_BAND_FACTOR);
      nextOffset = -(REVEAL_WIDTH_PX + damped);
    }

    applyOffset(nextOffset, false);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag.pointerId !== e.pointerId) return;

    if (drag.lockedAxis === 'horizontal') {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // 무시
      }

      const shouldOpen =
        drag.currentOffset <= -REVEAL_WIDTH_PX * SNAP_OPEN_RATIO ||
        (drag.velocityX < FLICK_VELOCITY_PX_PER_MS && drag.currentOffset < -12);

      if (shouldOpen) {
        openRow();
      } else {
        closeRow();
      }
    }

    drag.pointerId = null;
    drag.lockedAxis = 'none';
    if (drag.didMove) {
      // 터치 스와이프·pointercancel 뒤 후속 click이 없는 경우 키보드 클릭 1회 삼킴 방지
      window.setTimeout(() => {
        dragRef.current.didMove = false;
      }, 0);
    }
  };

  const handleContentClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragRef.current.didMove) {
      e.preventDefault();
      e.stopPropagation();
      dragRef.current.didMove = false;
      return;
    }
    if (isOpenRef.current) {
      e.preventDefault();
      e.stopPropagation();
      closeRow();
    }
  };

  if (disabled) {
    return <>{children}</>;
  }

  return (
    <div
      ref={rootRef}
      className="group/swipe relative overflow-x-clip"
      data-swipe-open={isOpen ? 'true' : 'false'}
    >
      {/* 우측 뒤편 삭제 액션 영역 (닫힌 상태에서는 완전 투명·비활성화로 전경 hover/강조 배경 비침 원천 차단) */}
      <div
        ref={revealRef}
        aria-hidden={!isOpen}
        style={{
          width: `${REVEAL_WIDTH_PX}px`,
          opacity: isOpen ? 1 : 0,
          pointerEvents: isOpen ? 'auto' : 'none',
        }}
        className="absolute inset-y-0 right-0 flex items-stretch justify-end bg-[#F04452]"
      >
        <button
          type="button"
          tabIndex={isOpen ? 0 : -1}
          aria-label={deleteLabel}
          onClick={(e) => {
            e.stopPropagation();
            closeRow();
            onRequestDelete();
          }}
          className={`flex w-full flex-col items-center justify-center gap-0.5 text-white touch-manipulation select-none transition-colors active:bg-[#D92D20] ${
            compact ? 'text-[11px] font-bold' : 'text-[12px] font-bold'
          }`}
        >
          <Trash2
            className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'}
            aria-hidden="true"
          />
          <span className="whitespace-nowrap leading-none">{deleteLabel}</span>
        </button>
      </div>

      {/* 전경 스와이프 콘텐츠 */}
      <div
        ref={contentRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onClickCapture={handleContentClickCapture}
        style={{ touchAction: 'pan-y', willChange: 'transform' }}
        className={`relative z-10 ${surfaceClassName}`}
      >
        {children}
      </div>
    </div>
  );
};
