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
  blue: 'bg-brand-primary',
  deepBlue: 'bg-brand-primary-hover',
};

const ACCENT_TEXT_CLASS: Record<MokjangBudgetMeterProps['tone'], string> = {
  blue: 'text-brand-primary',
  deepBlue: 'text-brand-primary',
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
  const valueColor = isOver ? 'text-[#C81E2B]' : ACCENT_TEXT_CLASS[tone];

  if (variant === 'detailed') {
    return (
      <div className="bg-surface-subtle ring-1 ring-surface-recessed rounded-2xl p-t3 sm:p-t4 space-y-t3">
        <div className="flex items-center justify-between gap-t2">
          <span className="type-item-title font-bold">{label}</span>
          <span
            className={`px-2 py-0.5 rounded-md text-[11.5px] font-bold tabular-nums ${
              isOver
                ? 'bg-[#FFF0F1] text-[#C81E2B]'
                : `bg-brand-soft ${ACCENT_TEXT_CLASS[tone]}`
            }`}
          >
            {rate}%
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-t2 tabular-nums">
          <div>
            <div className="type-meta">잔액</div>
            <div className={`mt-0.5 text-[22px] font-extrabold tracking-tight ${valueColor}`}>
              {formatWon(remaining)}
            </div>
          </div>
          <div className="text-right">
            <div className="type-meta">사용 / 배정</div>
            <div className="mt-0.5 text-[13.5px] font-bold text-ink-primary">
              {formatWon(spent)}{' '}
              <span className="type-meta font-normal">
                / {formatWon(budget)}
              </span>
            </div>
          </div>
        </div>

        <div className="h-2.5 rounded-full bg-line overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
            style={{ width: `${clampedWidth}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-surface-subtle ring-1 ring-surface-recessed rounded-2xl p-t3 space-y-t2">
      <div className="flex items-center justify-between gap-t2 text-[13px] tabular-nums">
        <span className="font-semibold text-ink-primary whitespace-nowrap">
          {label}
        </span>
        <span className={`font-bold whitespace-nowrap ${valueColor}`}>
          {formatWon(remaining)}
        </span>
      </div>

      <div className="h-2 rounded-full bg-line overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${clampedWidth}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-t2 type-meta">
        <span className="truncate">
          <strong className="font-semibold text-ink-secondary">
            {formatWon(spent)}
          </strong>{' '}
          / {formatWon(budget)}
        </span>
        <span className="font-semibold text-ink-muted shrink-0">{rate}%</span>
      </div>
    </div>
  );
};
