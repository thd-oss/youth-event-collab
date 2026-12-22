import React, { useId } from 'react';

export interface AppBrandMarkProps {
  /** 'symbol'(기본): 앱 내부 헤더·앵커용 배경 없는 탑뷰 떡·잔 심볼 / 'app-icon': 런처·배지용 풀 아이콘 타일 */
  variant?: 'symbol' | 'app-icon';
  className?: string;
  /** Shared-element 스플래시 비행 착지 타겟 표시용 */
  isSplashAnchor?: boolean;
}

/** 2027 빵빵한 청년부 · FULL OF GRACE 공식 컬러 & 벡터 상수 (1024×1024 좌표계) */
export const BRAND_BREAD_COLOR = '#C28443';
export const BRAND_CUP_COLOR = '#661926';
export const BRAND_OFFWHITE_COLOR = '#FBF7F4';

export const BRAND_CROSS_PATH =
  'M 456,348 Q 480,532 646,558 Q 480,584 456,768 Q 432,584 266,558 Q 432,532 456,348 Z';

export const AppBrandMark: React.FC<AppBrandMarkProps> = ({
  variant = 'symbol',
  className,
  isSplashAnchor = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const maskId = `${uid}-cup-cutout`;

  if (variant === 'symbol') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="112 130 762 772"
        fill="none"
        aria-hidden="true"
        data-brand-mark-anchor={isSplashAnchor ? 'true' : undefined}
        className={className ?? 'h-6 w-auto shrink-0 sm:h-7'}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="1024" height="1024" fill="#FFFFFF" />
            <circle cx="718" cy="286" r="176" fill="#000000" />
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
          <circle cx="456" cy="558" r="328" fill={BRAND_BREAD_COLOR} />
          <path d={BRAND_CROSS_PATH} fill={BRAND_OFFWHITE_COLOR} />
        </g>
        <circle cx="718" cy="286" r="140" fill={BRAND_CUP_COLOR} />
      </svg>
    );
  }

  const squircleId = `${uid}-squircle`;
  const warmGlowId = `${uid}-warm-glow`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      fill="none"
      aria-hidden="true"
      className={className ?? 'h-8 w-8 shrink-0'}
    >
      <defs>
        <clipPath id={squircleId}>
          <path d="M 320,0 L 704,0 C 948,0 1024,76 1024,320 L 1024,704 C 1024,948 948,1024 704,1024 L 320,1024 C 76,1024 0,948 0,704 L 0,320 C 0,76 76,0 320,0 Z" />
        </clipPath>
        <radialGradient
          id={warmGlowId}
          cx="512"
          cy="180"
          r="640"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={BRAND_BREAD_COLOR} stopOpacity="0.10" />
          <stop offset="100%" stopColor={BRAND_OFFWHITE_COLOR} stopOpacity="0" />
        </radialGradient>
        <mask id={maskId}>
          <rect x="0" y="0" width="1024" height="1024" fill="#FFFFFF" />
          <circle cx="718" cy="286" r="176" fill="#000000" />
        </mask>
      </defs>

      <g clipPath={`url(#${squircleId})`}>
        <rect width="1024" height="1024" fill={BRAND_OFFWHITE_COLOR} />
        <rect width="1024" height="1024" fill={`url(#${warmGlowId})`} />
        <g transform="translate(512 512) scale(0.84) translate(-493 -516)">
          <g mask={`url(#${maskId})`}>
            <circle cx="456" cy="558" r="328" fill={BRAND_BREAD_COLOR} />
            <path d={BRAND_CROSS_PATH} fill={BRAND_OFFWHITE_COLOR} />
          </g>
          <circle cx="718" cy="286" r="140" fill={BRAND_CUP_COLOR} />
        </g>
        <path
          d="M 320,2 L 704,2 C 946,2 1022,78 1022,320 L 1022,704 C 1022,946 946,1022 704,1022 L 320,1022 C 78,1022 2,946 2,704 L 2,320 C 2,78 78,2 320,2 Z"
          stroke="#E6DDD4"
          strokeWidth="8"
          fill="none"
        />
      </g>
    </svg>
  );
};
