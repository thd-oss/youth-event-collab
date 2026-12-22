import React from 'react';

interface SymbolIconProps {
  className?: string;
}

/**
 * Apple iOS / iPadOS Safari 공식 공유 심볼 (SF Symbols: square.and.arrow.up).
 * - 상단 중앙이 열린 둥근 사각형 트레이와 그 중앙을 관통해 올라가는 일체형 화살표로 구성된다.
 */
export const IosShareSymbol: React.FC<SymbolIconProps> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.9}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path d="M12 2.75V15.25" />
    <path d="M8.25 6.5L12 2.75L15.75 6.5" />
    <path d="M8.75 9.5H6.5A2.25 2.25 0 0 0 4.25 11.75V18.75A2.25 2.25 0 0 0 6.5 21H17.5A2.25 2.25 0 0 0 19.75 18.75V11.75A2.25 2.25 0 0 0 17.5 9.5H15.25" />
  </svg>
);

/**
 * 최신 iOS / iPadOS Safari 주소창 왼쪽 페이지 메뉴 심볼.
 */
export const IosSafariMenuSymbol: React.FC<SymbolIconProps> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.9}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <rect x="4" y="4.5" width="16" height="6.5" rx="2" />
    <path d="M4.5 15H19.5" />
    <path d="M4.5 19.25H14.5" />
  </svg>
);

/**
 * Apple iOS / iPadOS Safari 공유 시트의 '홈 화면에 추가' 심볼 (SF Symbols: plus.app).
 */
export const IosAddToHomeSymbol: React.FC<SymbolIconProps> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.85}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <rect x="3.5" y="3.5" width="17" height="17" rx="4.25" />
    <path d="M12 8.25V15.75" />
    <path d="M8.25 12H15.75" />
  </svg>
);

/** 문장 내부 인라인 삽입용 iOS Safari 주소창 왼쪽 메뉴 버튼 칩 */
export const IosSafariMenuInlineBadge: React.FC = () => (
  <span className="mx-0.5 inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-white px-2 py-0.5 align-text-bottom text-[13px] font-bold leading-none text-ink-primary ring-1 ring-line">
    <IosSafariMenuSymbol className="h-[15px] w-[15px] text-ink-secondary" />
    <span>메뉴</span>
  </span>
);

/** 문장 내부 인라인 삽입용 iOS 공유 버튼 칩 (Safari 블루 실제 심볼 포함) */
export const IosShareInlineBadge: React.FC = () => (
  <span className="mx-0.5 inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-[#EBF4FF] px-2 py-0.5 align-text-bottom text-[13px] font-bold leading-none text-[#007AFF] ring-1 ring-[#007AFF]/15">
    <IosShareSymbol className="h-[17px] w-[17px]" />
    <span>공유</span>
  </span>
);

/** 문장 내부 인라인 삽입용 iOS '홈 화면에 추가' 칩 */
export const IosAddToHomeInlineBadge: React.FC = () => (
  <span className="mx-0.5 inline-flex items-center gap-t1 whitespace-nowrap rounded-lg bg-white px-2 py-0.5 align-text-bottom text-[13px] font-bold leading-none text-ink-primary ring-1 ring-line">
    <IosAddToHomeSymbol className="h-[16px] w-[16px] text-ink-secondary" />
    <span>홈 화면에 추가</span>
  </span>
);
