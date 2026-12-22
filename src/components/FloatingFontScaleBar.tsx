import React, { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  APP_FONT_SCALE_CHANGED_EVENT,
  APP_FONT_SCALE_STORAGE_KEY,
  MAX_FONT_SCALE_PERCENT,
  MIN_FONT_SCALE_PERCENT,
  loadFontScalePercent,
  saveFontScalePercent,
  stepFontScalePercent,
} from '../utils/fontScalePreference';

/**
 * 화면 우측 하단에 상시 플로팅되는 전역 글자 크기 조절 알약형 바 (100% ~ 200%, 10%씩 10단계).
 * - .font-scale-isolated로 컨트롤 자체는 항상 100% 고정 크기를 유지한다.
 * - .no-print로 A4 인쇄 시 자동 제외된다.
 * - 가운데 배율(%) 클릭 시 100% 기본 크기로 즉시 초기화된다.
 */
export const FloatingFontScaleBar: React.FC = () => {
  const [percent, setPercent] = useState<number>(() => loadFontScalePercent());

  useEffect(() => {
    const sync = () => setPercent(loadFontScalePercent());
    const onStorage = (e: StorageEvent) => {
      if (e.key === APP_FONT_SCALE_STORAGE_KEY) sync();
    };
    window.addEventListener(APP_FONT_SCALE_CHANGED_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(APP_FONT_SCALE_CHANGED_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const isMin = percent <= MIN_FONT_SCALE_PERCENT;
  const isMax = percent >= MAX_FONT_SCALE_PERCENT;

  const handleStep = (delta: -1 | 1) => {
    const next = saveFontScalePercent(stepFontScalePercent(percent, delta));
    setPercent(next);
  };

  const handleReset = () => {
    if (isMin) return;
    const next = saveFontScalePercent(MIN_FONT_SCALE_PERCENT);
    setPercent(next);
  };

  return (
    <div
      role="group"
      aria-label="글자 크기 조절"
      className="no-print font-scale-isolated fixed right-3 bottom-[calc(4.6rem+env(safe-area-inset-bottom,0px))] z-40 inline-flex items-center gap-0.5 rounded-full bg-white/92 p-1 ring-1 ring-[#D9E0E8] shadow-[0_6px_20px_rgba(25,31,40,0.12)] backdrop-blur-md lg:right-5 lg:bottom-5"
    >
      <button
        type="button"
        onClick={() => handleStep(-1)}
        disabled={isMin}
        aria-label="글자 크기 작게"
        title="글자 크기 작게 (-10%)"
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-secondary transition hover:bg-surface-canvas active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={handleReset}
        disabled={isMin}
        aria-label={
          isMin
            ? `현재 글자 크기 ${percent}% (기본)`
            : `현재 글자 크기 ${percent}%, 클릭하여 100%로 초기화`
        }
        title={isMin ? '기본 글자 크기 (100%)' : '클릭하여 100%로 초기화'}
        className={`flex h-8 min-w-[46px] items-center justify-center rounded-full px-1.5 text-[11.5px] font-extrabold tracking-tight tabular-nums transition ${
          isMin
            ? 'cursor-default text-ink-muted'
            : 'bg-brand-soft text-brand-primary hover:bg-brand-border active:scale-95'
        }`}
      >
        {percent}%
      </button>

      <button
        type="button"
        onClick={() => handleStep(1)}
        disabled={isMax}
        aria-label="글자 크기 크게"
        title="글자 크기 크게 (+10%)"
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-secondary transition hover:bg-brand-soft hover:text-brand-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-secondary"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
};
