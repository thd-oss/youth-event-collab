import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  BRAND_BREAD_COLOR,
  BRAND_CROSS_H_PATH,
  BRAND_CROSS_V_PATH,
  BRAND_CUP_COLOR,
  BRAND_OFFWHITE_COLOR,
} from './AppBrandMark';
import { shouldEnforceMobilePwaGate } from '../utils/pwaInstallGate';

export const LAUNCH_SPLASH_SESSION_KEY = 'yh_launch_splash_shown_v1';

const HOLD_AFTER_READY_MS = 1000;
const MIN_EXIT_SETTLE_MS = 120;
const FLIGHT_DURATION_MS = 640;
const FADE_ONLY_DURATION_MS = 300;
const FLUID_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const THEME_COLOR_SPLASH = '#FBF7F4';
const THEME_COLOR_DEFAULT = '#FFFFFF';

export function shouldShowLaunchSplash(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.search.includes('popout=')) return false;
    if (shouldEnforceMobilePwaGate()) return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
    return window.sessionStorage.getItem(LAUNCH_SPLASH_SESSION_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markLaunchSplashShown(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(LAUNCH_SPLASH_SESSION_KEY, '1');
  } catch {
    // ignore storage restrictions
  }
}

function setDocumentThemeColor(color: string): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (meta) {
    meta.content = color;
  }
}

function findVisibleBrandAnchor(): DOMRect | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<Element>(
    '[data-brand-mark-anchor="true"]'
  );
  for (const el of Array.from(candidates)) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 4 && rect.height > 4) {
      return rect;
    }
  }
  return null;
}

interface AppLaunchSplashProps {
  /** 앱 초기 데이터 로딩 진행 중 여부 */
  isLoading: boolean;
  /** 로그인 완료 후 실제 헤더 브랜드 마크가 DOM에 마운트된 워크스페이스 상태인지 여부 */
  hasWorkspaceHeader: boolean;
  /**
   * 모션 종료 콜백.
   * flewToHeader === true 일 때만 세션 1회 완료로 기록.
   */
  onComplete: (flewToHeader: boolean) => void;
}

export const AppLaunchSplash: React.FC<AppLaunchSplashProps> = ({
  isLoading,
  hasWorkspaceHeader,
  onComplete,
}) => {
  const uid = useId().replace(/:/g, '');
  const maskId = `${uid}-cup-cutout`;

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const wordmarkRef = useRef<HTMLDivElement | null>(null);
  const symbolRef = useRef<HTMLDivElement | null>(null);

  const completedRef = useRef(false);
  const startedRef = useRef(false);
  const mountedAtRef = useRef<number>(Date.now());
  const holdTimerRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const animationsRef = useRef<Animation[]>([]);

  const [isExiting, setIsExiting] = useState(false);

  const finishSplash = useCallback(
    (flewToHeader: boolean) => {
      if (completedRef.current) return;
      completedRef.current = true;
      setDocumentThemeColor(THEME_COLOR_DEFAULT);
      if (flewToHeader) {
        markLaunchSplashShown();
      }
      onComplete(flewToHeader);
    },
    [onComplete]
  );

  const startExitTransition = useCallback(() => {
    if (completedRef.current || startedRef.current) return;
    startedRef.current = true;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    setIsExiting(true);
    setDocumentThemeColor(THEME_COLOR_DEFAULT);

    // 워크스페이스 헤더 실제 로고 좌표 측정 → 단일 시계(WAAPI)로 이동·축소·페이드 동시 실행
    if (hasWorkspaceHeader && symbolRef.current) {
      const targetRect = findVisibleBrandAnchor();
      const sourceRect = symbolRef.current.getBoundingClientRect();

      if (
        targetRect &&
        sourceRect.height > 0 &&
        typeof symbolRef.current.animate === 'function'
      ) {
        const dx =
          targetRect.left +
          targetRect.width / 2 -
          (sourceRect.left + sourceRect.width / 2);
        const dy =
          targetRect.top +
          targetRect.height / 2 -
          (sourceRect.top + sourceRect.height / 2);
        const scale = targetRect.height / sourceRect.height;

        const opts: KeyframeAnimationOptions = {
          duration: FLIGHT_DURATION_MS,
          fill: 'forwards',
        };

        const flightAnim = symbolRef.current.animate(
          [
            { transform: 'translate3d(0px, 0px, 0) scale(1)' },
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
          ],
          { ...opts, easing: FLUID_EASE }
        );

        const wordmarkAnim = wordmarkRef.current?.animate(
          [
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
          ],
          {
            duration: Math.round(FLIGHT_DURATION_MS * 0.55),
            fill: 'forwards',
            easing: FLUID_EASE,
          }
        );

        const haloAnim = haloRef.current?.animate(
          [{ opacity: 0.9 }, { opacity: 0 }],
          {
            duration: Math.round(FLIGHT_DURATION_MS * 0.65),
            fill: 'forwards',
            easing: FLUID_EASE,
          }
        );

        const bgAnim = backdropRef.current?.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          {
            duration: Math.round(FLIGHT_DURATION_MS * 0.85),
            fill: 'forwards',
            easing: FLUID_EASE,
          }
        );

        animationsRef.current = [
          flightAnim,
          wordmarkAnim,
          haloAnim,
          bgAnim,
        ].filter((a): a is Animation => Boolean(a));

        void flightAnim.finished
          .then(() => finishSplash(true))
          .catch(() => finishSplash(true));

        finishTimerRef.current = window.setTimeout(() => {
          finishSplash(true);
        }, FLIGHT_DURATION_MS + 140);
        return;
      }
    }

    // 헤더 로고가 없는 온보딩/로그인 화면 등에서는 부드러운 페이드아웃 폴백
    const fadeOpts: KeyframeAnimationOptions = {
      duration: FADE_ONLY_DURATION_MS,
      easing: FLUID_EASE,
      fill: 'forwards',
    };
    const bgFade = backdropRef.current?.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      fadeOpts
    );
    wordmarkRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], fadeOpts);
    haloRef.current?.animate([{ opacity: 0.8 }, { opacity: 0 }], fadeOpts);
    symbolRef.current?.animate(
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(0.94)' },
      ],
      fadeOpts
    );

    if (bgFade) {
      void bgFade.finished
        .then(() => finishSplash(false))
        .catch(() => finishSplash(false));
    }
    finishTimerRef.current = window.setTimeout(() => {
      finishSplash(false);
    }, FADE_ONLY_DURATION_MS + 80);
  }, [finishSplash, hasWorkspaceHeader]);

  useEffect(() => {
    setDocumentThemeColor(THEME_COLOR_SPLASH);
    return () => {
      setDocumentThemeColor(THEME_COLOR_DEFAULT);
    };
  }, []);

  useEffect(() => {
    if (isLoading || startedRef.current || completedRef.current) return;

    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }

    const elapsed = Date.now() - mountedAtRef.current;
    const delayMs = hasWorkspaceHeader
      ? Math.max(MIN_EXIT_SETTLE_MS, HOLD_AFTER_READY_MS - elapsed)
      : Math.max(MIN_EXIT_SETTLE_MS, 180 - elapsed);
    holdTimerRef.current = window.setTimeout(() => {
      window.requestAnimationFrame(() => {
        startExitTransition();
      });
    }, delayMs);

    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, [isLoading, hasWorkspaceHeader, startExitTransition]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (finishTimerRef.current !== null)
        window.clearTimeout(finishTimerRef.current);
      animationsRef.current.forEach((a) => a.cancel());
    };
  }, []);

  return (
    <div
      role="presentation"
      aria-hidden="true"
      onClick={() => {
        if (!isLoading && !startedRef.current) {
          startExitTransition();
        }
      }}
      className="fixed inset-0 z-[9999] box-border flex select-none items-center justify-center overflow-hidden"
      style={{
        pointerEvents: isExiting ? 'none' : 'auto',
        paddingBottom:
          'calc(var(--yh-splash-ios-offset, 0px) + clamp(24px, 5dvh, 48px))',
      }}
    >
      {/* 1. 전체 화면 Off-White 배경 (index.html 프리-부트와 1:1 일치) */}
      <div
        ref={backdropRef}
        className="absolute inset-0"
        style={{
          background: 'linear-gradient(180deg, #FBF7F4 0%, #F7EFE7 100%)',
          willChange: 'opacity',
        }}
      />

      {/* 2. 중앙 비례 모션 스테이지 (index.html 프리-부트와 1:1 픽셀 좌표 일치) */}
      <div className="relative flex flex-col items-center">
        <div
          className="relative"
          style={{
            width: 'clamp(132px, 34vmin, 168px)',
            height: 'clamp(132px, 34vmin, 168px)',
          }}
        >
          {/* 2a. 은은한 Golden Crust 방사형 온기 헤일로 */}
          <div
            ref={haloRef}
            className="yh-splash-halo pointer-events-none absolute rounded-full"
            style={{
              inset: '-42%',
              background:
                'radial-gradient(circle, rgba(194, 132, 67, 0.16) 0%, rgba(194, 132, 67, 0.05) 48%, rgba(251, 247, 244, 0) 74%)',
              willChange: 'transform, opacity',
            }}
          />

          {/* 2b. 공유 요소 탑뷰 떡·잔 심볼 */}
          <div
            ref={symbolRef}
            className="absolute inset-0"
            style={{
              transformOrigin: 'center center',
              willChange: 'transform, opacity',
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="98 140 790 790"
              fill="none"
              className="yh-splash-symbol-glow h-full w-full"
            >
              <defs>
                <mask id={maskId}>
                  <rect x="0" y="0" width="1024" height="1024" fill="#FFFFFF" />
                  <circle cx="744" cy="297" r="178" fill="#000000" />
                </mask>
              </defs>
              <g mask={`url(#${maskId})`}>
                <circle cx="456" cy="560" r="340" fill={BRAND_BREAD_COLOR} />
                <path d={BRAND_CROSS_V_PATH} fill={BRAND_OFFWHITE_COLOR} />
                <path d={BRAND_CROSS_H_PATH} fill={BRAND_OFFWHITE_COLOR} />
              </g>
              <circle cx="744" cy="297" r="126" fill={BRAND_CUP_COLOR} />
            </svg>
          </div>
        </div>

        {/* 2c. 브랜드 워드마크 */}
        <div
          ref={wordmarkRef}
          className="text-center"
          style={{ marginTop: '16px', willChange: 'transform, opacity' }}
        >
          <div
            style={{
              color: '#1C1917',
              fontSize: '20px',
              fontWeight: 800,
              letterSpacing: '-0.03em',
              lineHeight: 1.2,
            }}
          >
            빵빵한 청년부
          </div>
          <div
            style={{
              marginTop: '6px',
              color: '#8A531C',
              fontSize: '11px',
              fontWeight: 700,
              letterSpacing: '0.16em',
              lineHeight: 1.2,
            }}
          >
            FULL OF GRACE
          </div>
        </div>
      </div>
    </div>
  );
};
