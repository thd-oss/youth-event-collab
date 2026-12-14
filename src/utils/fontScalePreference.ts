/**
 * 앱 전역 UI 글자 크기 설정 (100% ~ 200%, 10% 단위 10단계 확대 · 기기별 로컬 저장 SSOT).
 * - 현재 기본 크기(100%)를 최솟값으로 두고 +10%씩 10단계(최대 200%)까지 조절한다.
 * - :root에 --app-font-scale-raw 및 --app-font-scale을 동시에 주입해
 *   상단·하단 네비게이션 크롬(.chrome-font-cap)이 비순환적으로 상한(1.25)을 적용할 수 있게 한다.
 * - 플로팅 컨트롤(.font-scale-isolated)과 A4 인쇄 영역(.a4-paper-stage, .a4-page, @media print)은
 *   독립적으로 1을 유지한다.
 */
export const APP_FONT_SCALE_STORAGE_KEY = 'youth_hub_font_scale_v1';
export const APP_FONT_SCALE_CHANGED_EVENT = 'yh-font-scale-changed';

export const MIN_FONT_SCALE_PERCENT = 100;
export const MAX_FONT_SCALE_PERCENT = 200;
export const FONT_SCALE_STEP_PERCENT = 10;

const LEGACY_LEVEL_TO_PERCENT: Record<string, number> = {
  normal: 100,
  large: 110,
  xlarge: 120,
};

/**
 * 저장값(숫자/문자열/구 3단계 키)을 유효한 10% 단위 퍼센트(100~200)로 정규화한다.
 */
export function normalizeFontScalePercent(raw: unknown): number {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed in LEGACY_LEVEL_TO_PERCENT) {
      return LEGACY_LEVEL_TO_PERCENT[trimmed];
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return clampAndSnapPercent(parsed);
    }
    return MIN_FONT_SCALE_PERCENT;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return clampAndSnapPercent(raw);
  }
  return MIN_FONT_SCALE_PERCENT;
}

function clampAndSnapPercent(value: number): number {
  const clamped = Math.min(
    MAX_FONT_SCALE_PERCENT,
    Math.max(MIN_FONT_SCALE_PERCENT, value)
  );
  const snapped =
    Math.round((clamped - MIN_FONT_SCALE_PERCENT) / FONT_SCALE_STEP_PERCENT) *
      FONT_SCALE_STEP_PERCENT +
    MIN_FONT_SCALE_PERCENT;
  return Math.min(
    MAX_FONT_SCALE_PERCENT,
    Math.max(MIN_FONT_SCALE_PERCENT, snapped)
  );
}

export function getFontScaleMultiplier(percent: number): number {
  const normalized = normalizeFontScalePercent(percent);
  return Number((normalized / 100).toFixed(2));
}

export function stepFontScalePercent(
  currentPercent: number,
  deltaSteps: number
): number {
  const normalized = normalizeFontScalePercent(currentPercent);
  return clampAndSnapPercent(
    normalized + deltaSteps * FONT_SCALE_STEP_PERCENT
  );
}

export function loadFontScalePercent(): number {
  if (typeof window === 'undefined') return MIN_FONT_SCALE_PERCENT;
  try {
    return normalizeFontScalePercent(
      window.localStorage.getItem(APP_FONT_SCALE_STORAGE_KEY)
    );
  } catch {
    return MIN_FONT_SCALE_PERCENT;
  }
}

export function applyFontScalePercent(percent: number): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeFontScalePercent(percent);
  const multiplier = String(getFontScaleMultiplier(normalized));
  document.documentElement.style.setProperty('--app-font-scale-raw', multiplier);
  document.documentElement.style.setProperty('--app-font-scale', multiplier);
  document.documentElement.dataset.fontScalePercent = String(normalized);
}

export function saveFontScalePercent(percent: number): number {
  const normalized = normalizeFontScalePercent(percent);
  applyFontScalePercent(normalized);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        APP_FONT_SCALE_STORAGE_KEY,
        String(normalized)
      );
    } catch {
      // 스토리지 제한 환경에서는 현재 세션에만 적용
    }
    window.dispatchEvent(
      new CustomEvent(APP_FONT_SCALE_CHANGED_EVENT, { detail: normalized })
    );
  }
  return normalized;
}
