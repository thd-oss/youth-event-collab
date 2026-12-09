import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { DEUNGJU_MAIN_PATH, DEUNGJU_WING_PATH } from './AppBrandMark';

export const LAUNCH_SPLASH_SESSION_KEY = 'yh_launch_splash_shown_v1';

const HOLD_AFTER_READY_MS = 1000;
const FLIGHT_DURATION_MS = 560;
const FADE_ONLY_DURATION_MS = 320;
const THEME_COLOR_BLUE = '#3182F6';
const THEME_COLOR_DEFAULT = '#FFFFFF';

export function shouldShowLaunchSplash(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.search.includes('popout=')) return false;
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
   * flewToHeader === true 일 때만 세션 1회 완료로 기록(온보딩 로그인 화면에서 페이드아웃된 뒤 로그인 성공 시 워크스페이스 비행 모션 재생 가능).
   */
  onComplete: (flewToHeader: boolean) => void;
}

interface FlightTransform {
  dx: number;
  dy: number;
  scale: number;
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

  const symbolRef = useRef<HTMLDivElement | null>(null);
  const completedRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<'glow' | 'flying' | 'fading'>('glow');
  const [flight, setFlight] = useState<FlightTransform | null>(null);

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
    if (completedRef.current || phase !== 'glow') return;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    setDocumentThemeColor(THEME_COLOR_DEFAULT);

    // 워크스페이스 헤더의 실제 로고 위치 측정 → FLIP 공유 요소 비행
    if (hasWorkspaceHeader && symbolRef.current) {
      const targetRect = findVisibleBrandAnchor();
      const sourceRect = symbolRef.current.getBoundingClientRect();
      if (targetRect && sourceRect.height > 0) {
        const dx =
          targetRect.left +
          targetRect.width / 2 -
          (sourceRect.left + sourceRect.width / 2);
        const dy =
          targetRect.top +
          targetRect.height / 2 -
          (sourceRect.top + sourceRect.height / 2);
        const scale = targetRect.height / sourceRect.height;

        setFlight({ dx, dy, scale });
        setPhase('flying');

        finishTimerRef.current = window.setTimeout(() => {
          finishSplash(true);
        }, FLIGHT_DURATION_MS);
        return;
      }
    }

    // 헤더 로고가 없는 온보딩/로그인 화면 등에서는 부드러운 페이드아웃 폴백
    setPhase('fading');
    finishTimerRef.current = window.setTimeout(() => {
      finishSplash(false);
    }, FADE_ONLY_DURATION_MS);
  }, [finishSplash, hasWorkspaceHeader, phase]);

  // 브라우저 상단 theme-color 동기화 (마운트 시 시그니처 블루, 언마운트 시 흰색 복원)
  useEffect(() => {
    setDocumentThemeColor(THEME_COLOR_BLUE);
    return () => {
      setDocumentThemeColor(THEME_COLOR_DEFAULT);
    };
  }, []);

  // 로딩 완료 감지: 워크스페이스 진입 시 정확히 1초 홀드 후 비행 시작, 온보딩 게이트면 즉시 페이드
  useEffect(() => {
    if (isLoading || phase !== 'glow' || completedRef.current) return;

    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }

    const delayMs = hasWorkspaceHeader ? HOLD_AFTER_READY_MS : 180;
    holdTimerRef.current = window.setTimeout(() => {
      // 레이아웃 페인트 완료 프레임에서 정확히 좌표 측정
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
  }, [isLoading, hasWorkspaceHeader, phase, startExitTransition]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (finishTimerRef.current !== null)
        window.clearTimeout(finishTimerRef.current);
    };
  }, []);

  const isFlying = phase === 'flying';
  const isFading = phase === 'fading';
  const isExiting = isFlying || isFading;

  return (
    <div
      role="presentation"
      aria-hidden="true"
      onClick={() => {
        if (!isLoading && phase === 'glow') {
          startExitTransition();
        }
      }}
      className="fixed inset-0 z-[9999] flex select-none items-center justify-center overflow-hidden"
      style={{
        pointerEvents: isExiting ? 'none' : 'auto',
      }}
    >
      {/* 1. 전체 화면 시그니처 블루 배경 (비행 시작 시 페이드아웃) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(155deg, #4B9DFF 0%, #3182F6 48%, #1960D8 100%)',
          opacity: isExiting ? 0 : 1,
          transition: isFlying
            ? 'opacity 440ms cubic-bezier(0.23, 1, 0.32, 1)'
            : 'opacity 300ms cubic-bezier(0.23, 1, 0.32, 1)',
          willChange: 'opacity',
        }}
      >
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 34%, rgba(165, 214, 255, 0.36) 0%, rgba(49, 130, 246, 0) 62%)',
          }}
        />
      </div>

      {/* 2. 중앙 128x128 모션 스테이지 (index.html 프리-부트와 1:1 픽셀 좌표 일치) */}
      <div className="relative h-32 w-32">
        {/* 2a. 방사형 발광 헤일로 */}
        <div
          className="yh-splash-halo pointer-events-none absolute -inset-12 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(215, 236, 255, 0.44) 0%, rgba(147, 197, 253, 0.16) 44%, rgba(49, 130, 246, 0) 72%)',
            opacity: isExiting ? 0 : 1,
            transition: 'opacity 300ms cubic-bezier(0.23, 1, 0.32, 1)',
            willChange: 'transform, opacity',
          }}
        />

        {/* 2b. 반투명 유리 달력 프레임 + 대각선 광택 스윕 (비행 시작 시 페이드아웃) */}
        <div
          className="absolute inset-0"
          style={{
            opacity: isExiting ? 0 : 1,
            transform: isExiting
              ? 'scale(0.92) translate3d(0, 0, 0)'
              : 'scale(1) translate3d(0, 0, 0)',
            transition:
              'opacity 340ms cubic-bezier(0.23, 1, 0.32, 1), transform 340ms cubic-bezier(0.23, 1, 0.32, 1)',
            willChange: 'transform, opacity',
          }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 1024 1024"
            fill="none"
            className="h-32 w-32"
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

            {/* 글래스 캘린더 본체 */}
            <rect
              x="184"
              y="236"
              width="656"
              height="612"
              rx="122"
              fill={`url(#${glassFillId})`}
            />

            {/* 캘린더 상단 바 + 바인딩 소켓 + 광택 스윕 */}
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
              {/* 대각선 빛 스윕 (GPU transform only) */}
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

            {/* 글래스 캘린더 외곽 발광 테두리 */}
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

            {/* 상단 2개 바인딩 핀 */}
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

        {/* 2c. 공유 요소(Shared-Element) 등주교회 심볼: 128px 글래스 캘린더 시트 정중앙 광학 정렬 */}
        <div
          ref={symbolRef}
          className="absolute"
          style={{
            left: '49.25px',
            top: '49.5px',
            width: '31.5px',
            height: '46.5px',
            transformOrigin: 'center center',
            transform:
              isFlying && flight
                ? `translate3d(${flight.dx}px, ${flight.dy}px, 0) scale(${flight.scale})`
                : isFading
                ? 'scale(0.94) translate3d(0, 0, 0)'
                : 'translate3d(0, 0, 0) scale(1)',
            opacity: isFading ? 0 : 1,
            transition: isFlying
              ? 'transform 540ms cubic-bezier(0.77, 0, 0.175, 1)'
              : 'opacity 300ms cubic-bezier(0.23, 1, 0.32, 1), transform 300ms cubic-bezier(0.23, 1, 0.32, 1)',
            willChange: 'transform, opacity',
          }}
        >
          {/* 발광 화이트 심볼 (로딩·홀드 시 표시 → 비행 중 투명화) */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="388 418 268 396"
            fill="none"
            className="yh-splash-symbol-glow absolute inset-0 h-full w-full"
            style={{
              opacity: isFlying ? 0 : 1,
              transition: 'opacity 420ms cubic-bezier(0.23, 1, 0.32, 1)',
              willChange: 'opacity',
            }}
          >
            <path d={DEUNGJU_MAIN_PATH} fill="#FFFFFF" />
            <path d={DEUNGJU_WING_PATH} fill="#FFFFFF" />
          </svg>

          {/* 시그니처 블루 심볼 (비행 중 크로스페이드로 드러나며 헤더 로고와 1:1 합체) */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="388 418 268 396"
            fill="none"
            className="absolute inset-0 h-full w-full"
            style={{
              opacity: isFlying ? 1 : 0,
              transition: 'opacity 420ms cubic-bezier(0.23, 1, 0.32, 1)',
              willChange: 'opacity',
            }}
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
        </div>
      </div>
    </div>
  );
};
