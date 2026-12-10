import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { DEUNGJU_MAIN_PATH, DEUNGJU_WING_PATH } from './AppBrandMark';
import { shouldEnforceMobilePwaGate } from '../utils/pwaInstallGate';

export const LAUNCH_SPLASH_SESSION_KEY = 'yh_launch_splash_shown_v1';

const HOLD_AFTER_READY_MS = 1000;
const MIN_EXIT_SETTLE_MS = 120;
const FLIGHT_DURATION_MS = 640;
const FADE_ONLY_DURATION_MS = 300;
const FLUID_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const THEME_COLOR_BLUE = '#3B8BF8';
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
  const calClipId = `${uid}-cal-clip`;
  const glassFillId = `${uid}-glass-fill`;
  const pegFillId = `${uid}-peg-fill`;
  const blueSymbolId = `${uid}-blue-sym`;
  const shimmerGradId = `${uid}-shimmer`;

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const calendarRef = useRef<HTMLDivElement | null>(null);
  const symbolRef = useRef<HTMLDivElement | null>(null);
  const whiteLayerRef = useRef<SVGSVGElement | null>(null);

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

    // 워크스페이스 헤더 실제 로고 좌표 측정 → 단일 시계(WAAPI)로 이동·축소·색상·페이드 동시 실행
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

        // 1) 심볼 이동 + 크기 축소 (t=0부터 지체 없이 즉시 가속·비행)
        const flightAnim = symbolRef.current.animate(
          [
            { transform: 'translate3d(0px, 0px, 0) scale(1)' },
            { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
          ],
          { ...opts, easing: FLUID_EASE }
        );

        // 2) 색상 모핑: 불투명 블루 레이어 위에서 화이트 레이어를 이동과 1:1 동일 곡선으로 페이드아웃
        //    → 비행 중 투명해지는 현상(ghosting) 0%, 이동·축소와 완벽 동기화된 순백→시그니처 블루 연속 변신
        const whiteAnim = whiteLayerRef.current?.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { ...opts, easing: FLUID_EASE }
        );

        // 3) 유리 달력 프레임 & 헤일로: 이동 시작과 동시에 동일 유체 곡선으로 부드럽게 소멸
        const calAnim = calendarRef.current?.animate(
          [
            { opacity: 1, transform: 'scale(1) translate3d(0, 0, 0)' },
            { opacity: 0, transform: 'scale(0.88) translate3d(0, 0, 0)' },
          ],
          { duration: Math.round(FLIGHT_DURATION_MS * 0.72), fill: 'forwards', easing: FLUID_EASE }
        );
        const haloAnim = haloRef.current?.animate(
          [{ opacity: 0.85 }, { opacity: 0 }],
          { duration: Math.round(FLIGHT_DURATION_MS * 0.65), fill: 'forwards', easing: FLUID_EASE }
        );

        // 4) 시그니처 블루 전체 배경: 이동·색상 전환과 정확히 같은 곡선으로 걷힘
        const bgAnim = backdropRef.current?.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: Math.round(FLIGHT_DURATION_MS * 0.85), fill: 'forwards', easing: FLUID_EASE }
        );

        animationsRef.current = [
          flightAnim,
          whiteAnim,
          calAnim,
          haloAnim,
          bgAnim,
        ].filter((a): a is Animation => Boolean(a));

        void flightAnim.finished
          .then(() => finishSplash(true))
          .catch(() => finishSplash(true));

        // 백그라운드 탭 등 예외 대비 안전 타이머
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
    calendarRef.current?.animate(
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(0.94)' },
      ],
      fadeOpts
    );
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
    setDocumentThemeColor(THEME_COLOR_BLUE);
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
      {/* 1. 전체 화면 시그니처 블루 배경 (180deg 수직 그라데이션 → 상단 theme-color #3B8BF8과 1:1 RGB 일치) */}
      <div
        ref={backdropRef}
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, #3B8BF8 0%, #3182F6 50%, #1960D8 100%)',
          willChange: 'opacity',
        }}
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(closest-side circle at 50% 46%, rgba(165, 214, 255, 0.32) 0%, rgba(49, 130, 246, 0) 100%)',
          }}
        />
      </div>

      {/* 2. 중앙 비례 모션 스테이지 (index.html 프리-부트와 1:1 픽셀 좌표 일치) */}
      <div
        className="relative"
        style={{
          width: 'clamp(156px, 44vmin, 196px)',
          height: 'clamp(156px, 44vmin, 196px)',
        }}
      >
        {/* 2a. 방사형 발광 헤일로 */}
        <div
          ref={haloRef}
          className="yh-splash-halo pointer-events-none absolute rounded-full"
          style={{
            inset: '-33.3333%',
            background:
              'radial-gradient(circle, rgba(215, 236, 255, 0.44) 0%, rgba(147, 197, 253, 0.16) 44%, rgba(49, 130, 246, 0) 72%)',
            willChange: 'transform, opacity',
          }}
        />

        {/* 2b. 반투명 유리 달력 프레임 + 대각선 광택 스윕 */}
        <div
          ref={calendarRef}
          className="absolute inset-0"
          style={{ willChange: 'transform, opacity' }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 1024 1024"
            fill="none"
            className="h-full w-full"
          >
            <defs>
              <clipPath id={calClipId}>
                <rect x="184" y="236" width="656" height="612" rx="122" />
              </clipPath>
              <linearGradient
                id={glassFillId}
                x1="512"
                y1="236"
                x2="512"
                y2="848"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.11" />
              </linearGradient>
              <linearGradient
                id={pegFillId}
                x1="0"
                y1="166"
                x2="0"
                y2="310"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
                <stop offset="100%" stopColor="#DCEBFF" stopOpacity="0.92" />
              </linearGradient>
              <linearGradient
                id={shimmerGradId}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="100%"
              >
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.46" />
                <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
              </linearGradient>
            </defs>

            <rect
              x="184"
              y="236"
              width="656"
              height="612"
              rx="122"
              fill={`url(#${glassFillId})`}
            />

            <g clipPath={`url(#${calClipId})`}>
              <rect
                x="184"
                y="236"
                width="656"
                height="152"
                fill="#FFFFFF"
                fillOpacity="0.18"
              />
              <rect
                x="184"
                y="386"
                width="656"
                height="4"
                fill="#FFFFFF"
                fillOpacity="0.22"
              />
              <rect
                x="326"
                y="236"
                width="84"
                height="86"
                rx="42"
                fill="#1146A8"
                fillOpacity="0.24"
              />
              <rect
                x="614"
                y="236"
                width="84"
                height="86"
                rx="42"
                fill="#1146A8"
                fillOpacity="0.24"
              />
              <g className="yh-splash-shimmer">
                <rect
                  x="-320"
                  y="140"
                  width="340"
                  height="820"
                  transform="skewX(-22)"
                  fill={`url(#${shimmerGradId})`}
                />
              </g>
            </g>

            <rect
              x="189"
              y="241"
              width="646"
              height="602"
              rx="117"
              stroke="#FFFFFF"
              strokeOpacity="0.46"
              strokeWidth="10"
            />

            <rect
              x="336"
              y="166"
              width="64"
              height="144"
              rx="32"
              fill={`url(#${pegFillId})`}
            />
            <rect
              x="624"
              y="166"
              width="64"
              height="144"
              rx="32"
              fill={`url(#${pegFillId})`}
            />
          </svg>
        </div>

        {/* 2c. 공유 요소 등주교회 심볼 (비례 스테이지 내부 % 좌표로 0px 오차 일치) */}
        <div
          ref={symbolRef}
          className="absolute"
          style={{
            left: '38.4765625%',
            top: '38.671875%',
            width: '24.609375%',
            height: '36.328125%',
            transformOrigin: 'center center',
            willChange: 'transform, opacity',
          }}
        >
          {/* 하단 불투명 시그니처 블루 레이어 (항상 opacity:1 — 위 화이트 레이어가 걷히며 투명화 없이 100% 솔리드 색상 모핑) */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="388 418 268 396"
            fill="none"
            className="absolute inset-0 h-full w-full"
          >
            <defs>
              <linearGradient
                id={blueSymbolId}
                x1="400"
                y1="430"
                x2="644"
                y2="802"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0%" stopColor="#3B8BF8" />
                <stop offset="55%" stopColor="#3182F6" />
                <stop offset="100%" stopColor="#1B64DA" />
              </linearGradient>
            </defs>
            <path d={DEUNGJU_MAIN_PATH} fill={`url(#${blueSymbolId})`} />
            <path d={DEUNGJU_WING_PATH} fill={`url(#${blueSymbolId})`} />
          </svg>

          {/* 상단 발광 순백 레이어 (로딩·홀드 시 블루를 완전 덮음 → 비행과 동일 곡선으로 페이드아웃) */}
          <svg
            ref={whiteLayerRef}
            xmlns="http://www.w3.org/2000/svg"
            viewBox="388 418 268 396"
            fill="none"
            className="yh-splash-symbol-glow absolute inset-0 h-full w-full"
            style={{ opacity: 1, willChange: 'opacity' }}
          >
            <path d={DEUNGJU_MAIN_PATH} fill="#FFFFFF" />
            <path d={DEUNGJU_WING_PATH} fill="#FFFFFF" />
          </svg>
        </div>
      </div>
    </div>
  );
};
