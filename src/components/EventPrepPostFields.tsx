import React, { useId } from 'react';
import {
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
} from '../types/domain';
import { addDaysIso, isValidIsoDate } from '../utils/temporalBridge';

export const EVENT_PREP_DAY_PRESETS = [
  0,
  7,
  14,
  DEFAULT_EVENT_PREP_DAYS,
  60,
] as const;

export const EVENT_POST_DAY_PRESETS = [
  0,
  3,
  DEFAULT_EVENT_POST_DAYS,
  14,
] as const;

export const MAX_PREP_LEAD_DAYS = 180;
export const MAX_POST_SETTLE_DAYS = 60;

interface EventPrepPostFieldsProps {
  startDate: string;
  endDate: string;
  prepLeadDays: number;
  postSettleDays: number;
  onChangePrepDays: (days: number) => void;
  onChangePostDays: (days: number) => void;
  /** 공정표 인스펙터 등에서 인라인 초압축 레이아웃으로 표시할 때 사용 */
  compact?: boolean;
}

function clampDays(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.round(value)));
}

export const EventPrepPostFields: React.FC<EventPrepPostFieldsProps> = ({
  startDate,
  endDate,
  prepLeadDays,
  postSettleDays,
  onChangePrepDays,
  onChangePostDays,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const prepInputId = `${uid}-prep-days`;
  const postInputId = `${uid}-post-days`;

  const safePrep = clampDays(prepLeadDays, MAX_PREP_LEAD_DAYS);
  const safePost = clampDays(postSettleDays, MAX_POST_SETTLE_DAYS);

  const previewPrepStart = isValidIsoDate(startDate)
    ? addDaysIso(startDate, -safePrep)
    : '';
  const safeEnd = isValidIsoDate(endDate) ? endDate : startDate;
  const previewPostEnd = isValidIsoDate(safeEnd)
    ? addDaysIso(safeEnd, safePost)
    : '';

  if (compact) {
    return (
      <div className="@container w-full min-w-0">
        <div className="flex flex-wrap items-center gap-t2 text-[0.71875rem]">
          <div className="inline-flex items-center gap-t1 rounded-xl border border-brand-border bg-white px-2 py-1">
            <label
              htmlFor={prepInputId}
              className="shrink-0 whitespace-nowrap font-semibold text-ink-secondary"
            >
              준비
            </label>
            <input
              id={prepInputId}
              type="number"
              min={0}
              max={MAX_PREP_LEAD_DAYS}
              aria-label="사전 준비(일)"
              value={safePrep}
              onChange={(e) =>
                onChangePrepDays(clampDays(Number(e.target.value), MAX_PREP_LEAD_DAYS))
              }
              className="w-[4.5rem] rounded-md bg-surface-canvas px-1.5 py-0.5 text-center font-bold text-ink-primary tabular-nums focus:bg-brand-soft focus:ring-1 focus:ring-brand-primary"
            />
            <span className="shrink-0 whitespace-nowrap text-ink-muted">일</span>
            <div className="ml-0.5 hidden items-center gap-0.5 @min-[380px]:inline-flex">
              {[14, DEFAULT_EVENT_PREP_DAYS, 60].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={safePrep === preset}
                  onClick={() => onChangePrepDays(preset)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold tabular-nums transition ${
                    safePrep === preset
                      ? 'bg-brand-primary text-white'
                      : 'bg-surface-canvas text-ink-muted hover:bg-line'
                  }`}
                >
                  {preset}일
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center gap-t1 rounded-xl border border-brand-border bg-white px-2 py-1">
            <label
              htmlFor={postInputId}
              className="shrink-0 whitespace-nowrap font-semibold text-ink-secondary"
            >
              정산
            </label>
            <input
              id={postInputId}
              type="number"
              min={0}
              max={MAX_POST_SETTLE_DAYS}
              aria-label="사후 정산(일)"
              value={safePost}
              onChange={(e) =>
                onChangePostDays(clampDays(Number(e.target.value), MAX_POST_SETTLE_DAYS))
              }
              className="w-[4.5rem] rounded-md bg-surface-canvas px-1.5 py-0.5 text-center font-bold text-ink-primary tabular-nums focus:bg-brand-soft focus:ring-1 focus:ring-brand-primary"
            />
            <span className="shrink-0 whitespace-nowrap text-ink-muted">일</span>
            <div className="ml-0.5 hidden items-center gap-0.5 @min-[380px]:inline-flex">
              {[0, DEFAULT_EVENT_POST_DAYS, 14].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={safePost === preset}
                  onClick={() => onChangePostDays(preset)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold tabular-nums transition ${
                    safePost === preset
                      ? 'bg-ink-primary text-white'
                      : 'bg-surface-canvas text-ink-muted hover:bg-line'
                  }`}
                >
                  {preset}일
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="@container space-y-t3 rounded-2xl border border-line bg-surface-subtle p-t3">
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <p className="text-ko-wrap text-[0.78125rem] font-bold text-ink-primary">
          준비 · 정산 기간
        </p>
        {previewPrepStart && previewPostEnd && (
          <span className="shrink-0 whitespace-nowrap rounded-lg bg-brand-soft px-2 py-1 text-[0.6875rem] font-bold text-brand-primary tabular-nums">
            공정 {previewPrepStart} ~ {previewPostEnd}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-t3 @min-[420px]:grid-cols-2">
        {/* 사전 준비 */}
        <div className="min-w-0 space-y-t2 rounded-xl border border-line bg-white p-t3">
          <div className="flex flex-wrap items-center justify-between gap-t2">
            <label
              htmlFor={prepInputId}
              className="shrink-0 whitespace-nowrap text-[0.75rem] font-semibold text-ink-secondary"
            >
              사전 준비
            </label>
            <div className="inline-flex shrink-0 items-center gap-t1">
              <input
                id={prepInputId}
                type="number"
                min={0}
                max={MAX_PREP_LEAD_DAYS}
                value={safePrep}
                onChange={(e) =>
                  onChangePrepDays(
                    clampDays(Number(e.target.value), MAX_PREP_LEAD_DAYS)
                  )
                }
                className="w-[4.5rem] rounded-lg border border-line bg-surface-subtle px-2 py-1 text-right text-[0.8125rem] font-bold text-ink-primary tabular-nums focus:border-brand-primary focus:bg-white"
              />
              <span className="shrink-0 whitespace-nowrap text-[0.75rem] font-semibold text-ink-muted">
                일
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-t1">
            {EVENT_PREP_DAY_PRESETS.map((preset) => {
              const active = safePrep === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangePrepDays(preset)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-[0.6875rem] font-bold tabular-nums transition ${
                    active
                      ? 'bg-brand-primary text-white'
                      : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                  }`}
                >
                  {preset === DEFAULT_EVENT_PREP_DAYS
                    ? `${preset}일(기본)`
                    : `${preset}일`}
                </button>
              );
            })}
          </div>
        </div>

        {/* 사후 정산 */}
        <div className="min-w-0 space-y-t2 rounded-xl border border-line bg-white p-t3">
          <div className="flex flex-wrap items-center justify-between gap-t2">
            <label
              htmlFor={postInputId}
              className="shrink-0 whitespace-nowrap text-[0.75rem] font-semibold text-ink-secondary"
            >
              사후 정산
            </label>
            <div className="inline-flex shrink-0 items-center gap-t1">
              <input
                id={postInputId}
                type="number"
                min={0}
                max={MAX_POST_SETTLE_DAYS}
                value={safePost}
                onChange={(e) =>
                  onChangePostDays(
                    clampDays(Number(e.target.value), MAX_POST_SETTLE_DAYS)
                  )
                }
                className="w-[4.5rem] rounded-lg border border-line bg-surface-subtle px-2 py-1 text-right text-[0.8125rem] font-bold text-ink-primary tabular-nums focus:border-brand-primary focus:bg-white"
              />
              <span className="shrink-0 whitespace-nowrap text-[0.75rem] font-semibold text-ink-muted">
                일
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-t1">
            {EVENT_POST_DAY_PRESETS.map((preset) => {
              const active = safePost === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangePostDays(preset)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-[0.6875rem] font-bold tabular-nums transition ${
                    active
                      ? 'bg-ink-primary text-white'
                      : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                  }`}
                >
                  {preset === DEFAULT_EVENT_POST_DAYS
                    ? `${preset}일(기본)`
                    : `${preset}일`}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
