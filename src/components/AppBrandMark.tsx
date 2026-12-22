import React, { useId } from 'react';

export interface AppBrandMarkProps {
  /** 'symbol'(기본): 앱 내부 헤더·앵커용 배경 없는 탑뷰 떡·잔 심볼 / 'app-icon': 런처·배지용 풀 아이콘 타일 */
  variant?: 'symbol' | 'app-icon';
  className?: string;
  /** Shared-element 스플래시 비행 착지 타겟 표시용 */
  isSplashAnchor?: boolean;
}

/** 2027 빵빵한 청년부 · FULL OF GRACE 공식 브랜딩 보드 실측 벡터 상수 (1024×1024 좌표계) */
export const BRAND_BREAD_COLOR = '#C28443';
export const BRAND_CUP_COLOR = '#661926';
export const BRAND_OFFWHITE_COLOR = '#FBF7F4';

export const BRAND_CROSS_V_PATH =
  'M 456,308 C 468,338 486,460 487,560 C 486,660 468,782 456,812 C 444,782 426,660 425,560 C 426,460 444,338 456,308 Z';

export const BRAND_CROSS_H_PATH =
  'M 204,560 C 234,548 356,530 456,529 C 556,530 678,548 708,560 C 678,572 556,590 456,591 C 356,590 234,572 204,560 Z';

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
        viewBox="98 140 790 790"
        fill="none"
        aria-hidden="true"
        data-brand-mark-anchor={isSplashAnchor ? 'true' : undefined}
        className={className ?? 'h-6 w-auto shrink-0 sm:h-7'}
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
          <circle cx="744" cy="297" r="178" fill="#000000" />
        </mask>
      </defs>

      <g clipPath={`url(#${squircleId})`}>
        <rect width="1024" height="1024" fill={BRAND_OFFWHITE_COLOR} />
        <rect width="1024" height="1024" fill={`url(#${warmGlowId})`} />
        <g transform="translate(512 512) scale(0.84) translate(-493 -535.5)">
          <g mask={`url(#${maskId})`}>
            <circle cx="456" cy="560" r="340" fill={BRAND_BREAD_COLOR} />
            <path d={BRAND_CROSS_V_PATH} fill={BRAND_OFFWHITE_COLOR} />
            <path d={BRAND_CROSS_H_PATH} fill={BRAND_OFFWHITE_COLOR} />
          </g>
          <circle cx="744" cy="297" r="126" fill={BRAND_CUP_COLOR} />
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
