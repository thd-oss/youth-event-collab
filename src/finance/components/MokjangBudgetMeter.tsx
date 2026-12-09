import React from 'react';
import { formatWon } from '../utils/koreanCurrency';

export interface MokjangBudgetMeterProps {
  /** 항목명 ("심방비" | "회식비") */
  label: string;
  spent: number;
  budget: number;
  remaining: number;
  rate: number;
  tone: 'blue' | 'deepBlue';
  /** compact: 10개 목장 카드 그리드용 / detailed: 단일 목장 상세 뷰용 */
  variant?: 'compact' | 'detailed';
}

const ACCENT_BAR_CLASS: Record<MokjangBudgetMeterProps['tone'], string> = {
  blue: 'bg-[#3182F6]',
  deepBlue: 'bg-[#1B64DA]',
};

const ACCENT_TEXT_CLASS: Record<MokjangBudgetMeterProps['tone'], string> = {
  blue: 'text-[#3182F6]',
  deepBlue: 'text-[#1B64DA]',
};

/**
 * 목장 심방비·회식비 게이지 슬롯 제한 공용 프리미티브.
 * 장식 이모지와 중복 라벨("가용 ~ 잔액", "남은 ~ 한도", "사용액 / 배정액") 생성을 원천 차단한다.
 */
export const MokjangBudgetMeter: React.FC<MokjangBudgetMeterProps> = ({
  label,
  spent,
  budget,
  remaining,
  rate,
  tone,
  variant = 'compact',
}) => {
  const isOver = remaining < 0;
  const clampedWidth = Math.min(100, Math.max(0, rate));
  const barColor = isOver ? 'bg-[#F04452]' : ACCENT_BAR_CLASS[tone];
  const valueColor = isOver ? 'text-[#F04452]' : ACCENT_TEXT_CLASS[tone];

  if (variant === 'detailed') {
    return (
      <div className="bg-[#F9FAFB] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[15px] font-bold text-[#191F28]">{label}</span>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[12px] font-bold tabular-nums ${
              isOver
                ? 'bg-[#FFEEF0] text-[#F04452]'
                : `bg-[#E8F3FF] ${ACCENT_TEXT_CLASS[tone]}`
            }`}
          >
            {rate}%
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <div>
            <div className="text-[12px] text-[#8B95A1]">잔액</div>
            <div className={`text-[22px] font-bold ${valueColor}`}>
              {formatWon(remaining)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[12px] text-[#8B95A1]">사용 / 배정</div>
            <div className="text-[14px] font-semibold text-[#191F28]">
              {formatWon(spent)}{' '}
              <span className="text-[#8B95A1] font-normal">
                / {formatWon(budget)}
              </span>
            </div>
          </div>
        </div>

        <div className="h-3 rounded-full bg-[#E5E8EB] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
            style={{ width: `${clampedWidth}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#F9FAFB] rounded-2xl p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[13px] tabular-nums">
        <span className="font-semibold text-[#191F28] whitespace-nowrap">
          {label}
        </span>
        <span className={`font-bold whitespace-nowrap ${valueColor}`}>
          {formatWon(remaining)}
        </span>
      </div>

      <div className="h-2 rounded-full bg-[#E5E8EB] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clampedWidth}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 text-[12px] text-[#8B95A1] tabular-nums">
        <span className="truncate">
          <strong className="font-semibold text-[#4E5968]">
            {formatWon(spent)}
          </strong>{' '}
          / {formatWon(budget)}
        </span>
        <span className="font-semibold shrink-0">{rate}%</span>
      </div>
    </div>
  );
};
