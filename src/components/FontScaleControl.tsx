import React, { useEffect, useState } from 'react';
import {
  APP_FONT_SCALE_CHANGED_EVENT,
  APP_FONT_SCALE_OPTIONS,
  APP_FONT_SCALE_STORAGE_KEY,
  AppFontScaleLevel,
  loadFontScaleLevel,
  saveFontScaleLevel,
} from '../utils/fontScalePreference';

interface FontScaleControlProps {
  onChangeLevel?: (level: AppFontScaleLevel) => void;
}

/**
 * 앱 전역 글자 크기 3단계(보통 · 크게 · 아주 크게) 조절 컨트롤.
 * - 현재 기본 크기를 최소 단계로 두고 2단계 확대(110% / 120%)를 지원한다.
 * - 선택 즉시 :root --app-font-scale에 반영되어 아래 미리보기와 앱 전체가 실시간으로 갱신된다.
 */
export const FontScaleControl: React.FC<FontScaleControlProps> = ({
  onChangeLevel,
}) => {
  const [level, setLevel] = useState<AppFontScaleLevel>(() =>
    loadFontScaleLevel()
  );

  useEffect(() => {
    const syncFromStorage = () => {
      setLevel(loadFontScaleLevel());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === APP_FONT_SCALE_STORAGE_KEY) {
        syncFromStorage();
      }
    };
    window.addEventListener(APP_FONT_SCALE_CHANGED_EVENT, syncFromStorage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(APP_FONT_SCALE_CHANGED_EVENT, syncFromStorage);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleSelect = (next: AppFontScaleLevel) => {
    const saved = saveFontScaleLevel(next);
    setLevel(saved);
    onChangeLevel?.(saved);
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3">
      <div
        role="radiogroup"
        aria-label="글자 크기 단계 선택"
        className="grid grid-cols-3 gap-1 rounded-xl bg-[#EAECEF] p-1"
      >
        {APP_FONT_SCALE_OPTIONS.map((opt) => {
          const active = level === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => handleSelect(opt.id)}
              className={`flex items-center justify-center rounded-lg px-2 py-2 text-[13px] transition ${
                active
                  ? 'bg-white font-bold text-[#191F28] shadow-xs'
                  : 'font-semibold text-[#6B7684] hover:text-[#191F28]'
              }`}
            >
              <span className="whitespace-nowrap">{opt.label}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded-xl bg-white px-3 py-2.5 ring-1 ring-[#EFF2F5]">
        <p className="text-[14px] font-bold text-[#191F28]">
          예배와 사역을 한눈에 확인합니다
        </p>
        <p className="mt-0.5 text-[12px] font-medium text-[#6B7684] tabular-nums">
          주일 오후 2:00 · 예산 12,340원
        </p>
      </div>
    </div>
  );
};
