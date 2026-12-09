import React, { useId } from 'react';

export interface AppBrandMarkProps {
  /** 'symbol'(기본): 앱 내부 헤더용 배경 없는 순수 등주교회 심볼 / 'app-icon': 런처·배지용 풀 캘린더 아이콘 */
  variant?: 'symbol' | 'app-icon';
  className?: string;
  /** Shared-element 스플래시 비행 착지 타겟 표시용 */
  isSplashAnchor?: boolean;
}

export const DEUNGJU_MAIN_PATH =
  'M 478,430 L 514,430 Q 518,430 518,434 L 518,488 L 574,488 Q 578,488 578,492 L 578,528 Q 578,532 574,532 L 518,532 L 518,758 L 600,758 L 600,704 L 546,650 L 546,556 L 590,587 L 590,632 L 644,686 L 644,798 Q 644,802 640,802 L 478,802 Q 474,802 474,798 L 474,532 L 418,532 Q 414,532 414,528 L 414,492 Q 414,488 418,488 L 474,488 L 474,434 Q 474,430 478,430 Z';

export const DEUNGJU_WING_PATH =
  'M 400,686 L 444,646 L 444,798 Q 444,802 440,802 L 404,802 Q 400,802 400,798 Z';

export const AppBrandMark: React.FC<AppBrandMarkProps> = ({
  variant = 'symbol',
  className,
  isSplashAnchor = false,
}) => {
  const uid = useId().replace(/:/g, '');

  if (variant === 'symbol') {
    const symbolBlueId = `${uid}-symbol-blue`;
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="388 418 268 396"
        fill="none"
        aria-hidden="true"
        data-brand-mark-anchor={isSplashAnchor ? 'true' : undefined}
        className={className ?? 'h-6 w-auto shrink-0 sm:h-7'}
      >
        <defs>
          <linearGradient
            id={symbolBlueId}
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
        <path d={DEUNGJU_MAIN_PATH} fill={`url(#${symbolBlueId})`} />
        <path d={DEUNGJU_WING_PATH} fill={`url(#${symbolBlueId})`} />
      </svg>
    );
  }

  const squircleId = `${uid}-squircle`;
  const calCardClipId = `${uid}-cal-card`;
  const bgSkyId = `${uid}-bg-sky`;
  const topSheenId = `${uid}-top-sheen`;
  const calBodyId = `${uid}-cal-body`;
  const calHeaderId = `${uid}-cal-header`;
  const pegFillId = `${uid}-peg-fill`;
  const deungjuId = `${uid}-deungju`;
  const cardShadowId = `${uid}-card-shadow`;
  const pegShadowId = `${uid}-peg-shadow`;
  const emblemShadowId = `${uid}-emblem-shadow`;
  const rimId = `${uid}-rim`;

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
        <clipPath id={calCardClipId}>
          <rect x="184" y="236" width="656" height="612" rx="122" />
        </clipPath>
        <linearGradient
          id={bgSkyId}
          x1="180"
          y1="20"
          x2="860"
          y2="1004"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#53A4FF" />
          <stop offset="48%" stopColor="#3182F6" />
          <stop offset="100%" stopColor="#1960D8" />
        </linearGradient>
        <radialGradient
          id={topSheenId}
          cx="512"
          cy="140"
          r="560"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#9BD3FF" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#3182F6" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={calBodyId}
          x1="512"
          y1="388"
          x2="512"
          y2="848"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F1F6FE" />
        </linearGradient>
        <linearGradient
          id={calHeaderId}
          x1="184"
          y1="236"
          x2="840"
          y2="388"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#2270EA" />
          <stop offset="100%" stopColor="#144DBE" />
        </linearGradient>
        <linearGradient
          id={pegFillId}
          x1="0"
          y1="166"
          x2="0"
          y2="310"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="72%" stopColor="#F2F7FF" />
          <stop offset="100%" stopColor="#CFE2FC" />
        </linearGradient>
        <linearGradient
          id={deungjuId}
          x1="400"
          y1="430"
          x2="644"
          y2="802"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#3B8BF8" />
          <stop offset="52%" stopColor="#3182F6" />
          <stop offset="100%" stopColor="#1B64DA" />
        </linearGradient>
        <filter
          id={cardShadowId}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="1024"
          height="1024"
        >
          <feDropShadow
            dx="0"
            dy="24"
            stdDeviation="24"
            floodColor="#0B3280"
            floodOpacity="0.30"
          />
        </filter>
        <filter
          id={pegShadowId}
          filterUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="1024"
          height="1024"
        >
          <feDropShadow
            dx="0"
            dy="10"
            stdDeviation="8"
            floodColor="#0A2B72"
            floodOpacity="0.34"
          />
        </filter>
        <filter
          id={emblemShadowId}
          filterUnits="userSpaceOnUse"
          x="340"
          y="390"
          width="364"
          height="456"
        >
          <feDropShadow
            dx="0"
            dy="5"
            stdDeviation="5"
            floodColor="#0B3280"
            floodOpacity="0.16"
          />
        </filter>
        <linearGradient
          id={rimId}
          x1="512"
          y1="0"
          x2="512"
          y2="1024"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.36" />
          <stop offset="30%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#0A2B72" stopOpacity="0.22" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#${squircleId})`}>
        <rect width="1024" height="1024" fill={`url(#${bgSkyId})`} />
        <rect width="1024" height="1024" fill={`url(#${topSheenId})`} />

        <g filter={`url(#${cardShadowId})`}>
          <rect
            x="184"
            y="236"
            width="656"
            height="612"
            rx="122"
            fill={`url(#${calBodyId})`}
          />
        </g>

        <g clipPath={`url(#${calCardClipId})`}>
          <rect
            x="184"
            y="236"
            width="656"
            height="152"
            fill={`url(#${calHeaderId})`}
          />
          <rect
            x="184"
            y="236"
            width="656"
            height="6"
            fill="#FFFFFF"
            fillOpacity="0.24"
          />
          <rect
            x="184"
            y="388"
            width="656"
            height="10"
            fill="#1B64DA"
            fillOpacity="0.06"
          />
          <rect
            x="326"
            y="236"
            width="84"
            height="86"
            rx="42"
            fill="#0B3488"
            fillOpacity="0.28"
          />
          <rect
            x="614"
            y="236"
            width="84"
            height="86"
            rx="42"
            fill="#0B3488"
            fillOpacity="0.28"
          />
        </g>

        <g filter={`url(#${pegShadowId})`}>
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
        </g>

        <g filter={`url(#${emblemShadowId})`}>
          <path d={DEUNGJU_MAIN_PATH} fill={`url(#${deungjuId})`} />
          <path d={DEUNGJU_WING_PATH} fill={`url(#${deungjuId})`} />
        </g>

        <path
          d="M 320,2 L 704,2 C 946,2 1022,78 1022,320 L 1022,704 C 1022,946 946,1022 704,1022 L 320,1022 C 78,1022 2,946 2,704 L 2,320 C 2,78 78,2 320,2 Z"
          stroke={`url(#${rimId})`}
          strokeWidth="4"
          fill="none"
        />
      </g>
    </svg>
  );
};
