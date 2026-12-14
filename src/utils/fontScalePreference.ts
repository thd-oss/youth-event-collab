/**
 * 앱 전역 UI 글자 크기 설정 (3단계 · 기기별 로컬 저장 SSOT).
 * - 현재 기본 크기(100%)를 최소 단계로 두고 2단계 확장(110% / 120%)을 제공한다.
 * - :root의 --app-font-scale CSS 변수만 제어하며 A4 인쇄 영역(.a4-paper-stage, .a4-page, @media print)은
 *   독립적으로 1을 유지한다.
 */
export type AppFontScaleLevel = 'normal' | 'large' | 'xlarge';

export interface AppFontScaleOption {
  readonly id: AppFontScaleLevel;
  readonly label: string;
  readonly percentLabel: string;
  readonly scale: number;
}

export const APP_FONT_SCALE_STORAGE_KEY = 'youth_hub_font_scale_v1';
export const APP_FONT_SCALE_CHANGED_EVENT = 'yh-font-scale-changed';

export const APP_FONT_SCALE_OPTIONS: readonly AppFontScaleOption[] = [
  { id: 'normal', label: '보통', percentLabel: '100%', scale: 1 },
  { id: 'large', label: '크게', percentLabel: '110%', scale: 1.1 },
  { id: 'xlarge', label: '아주 크게', percentLabel: '120%', scale: 1.2 },
] as const;

const SCALE_BY_LEVEL: Record<AppFontScaleLevel, number> = {
  normal: 1,
  large: 1.1,
  xlarge: 1.2,
};

export function normalizeFontScaleLevel(raw: unknown): AppFontScaleLevel {
  if (raw === 'large' || raw === 'xlarge' || raw === 'normal') {
    return raw;
  }
  return 'normal';
}

export function getFontScaleMultiplier(level: AppFontScaleLevel): number {
  return SCALE_BY_LEVEL[level] ?? 1;
}

export function loadFontScaleLevel(): AppFontScaleLevel {
  if (typeof window === 'undefined') return 'normal';
  try {
    return normalizeFontScaleLevel(
      window.localStorage.getItem(APP_FONT_SCALE_STORAGE_KEY)
    );
  } catch {
    return 'normal';
  }
}

export function applyFontScaleLevel(level: AppFontScaleLevel): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeFontScaleLevel(level);
  const multiplier = getFontScaleMultiplier(normalized);
  document.documentElement.style.setProperty(
    '--app-font-scale',
    String(multiplier)
  );
  document.documentElement.dataset.fontScale = normalized;
}

export function saveFontScaleLevel(level: AppFontScaleLevel): AppFontScaleLevel {
  const normalized = normalizeFontScaleLevel(level);
  applyFontScaleLevel(normalized);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(APP_FONT_SCALE_STORAGE_KEY, normalized);
    } catch {
      // 프라이빗 브라우징 등 스토리지 제한 환경에서는 현재 세션에만 적용
    }
    window.dispatchEvent(
      new CustomEvent(APP_FONT_SCALE_CHANGED_EVENT, { detail: normalized })
    );
  }
  return normalized;
}
