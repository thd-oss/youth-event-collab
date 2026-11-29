import React from 'react';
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
      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#DBEAFE] bg-white px-2 py-1">
          <span className="font-semibold text-[#4E5968]">준비</span>
          <input
            type="number"
            min={0}
            max={MAX_PREP_LEAD_DAYS}
            aria-label="사전 준비기간(일)"
            value={safePrep}
            onChange={(e) =>
              onChangePrepDays(clampDays(Number(e.target.value), MAX_PREP_LEAD_DAYS))
            }
            className="w-11 rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-center font-bold text-[#191F28] tabular-nums outline-none focus:bg-[#EEF5FF] focus:ring-1 focus:ring-[#3182F6]"
          />
          <span className="text-[#6B7684]">일</span>
          <div className="ml-0.5 hidden items-center gap-0.5 sm:inline-flex">
            {[14, DEFAULT_EVENT_PREP_DAYS, 60].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangePrepDays(preset)}
                className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums transition ${
                  safePrep === preset
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-[#F2F4F6] text-[#6B7684] hover:bg-[#E5E8EB]'
                }`}
              >
                {preset}일
              </button>
            ))}
          </div>
        </div>

        <div className="inline-flex items-center gap-1 rounded-xl border border-[#DBEAFE] bg-white px-2 py-1">
          <span className="font-semibold text-[#4E5968]">정산</span>
          <input
            type="number"
            min={0}
            max={MAX_POST_SETTLE_DAYS}
            aria-label="사후 정산기간(일)"
            value={safePost}
            onChange={(e) =>
              onChangePostDays(clampDays(Number(e.target.value), MAX_POST_SETTLE_DAYS))
            }
            className="w-10 rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-center font-bold text-[#191F28] tabular-nums outline-none focus:bg-[#EEF5FF] focus:ring-1 focus:ring-[#3182F6]"
          />
          <span className="text-[#6B7684]">일</span>
          <div className="ml-0.5 hidden items-center gap-0.5 sm:inline-flex">
            {[0, DEFAULT_EVENT_POST_DAYS, 14].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangePostDays(preset)}
                className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums transition ${
                  safePost === preset
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#6B7684] hover:bg-[#E5E8EB]'
                }`}
              >
                {preset}일
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[12.5px] font-bold text-[#191F28]">
            공정표 준비 · 사후 정산 기간
          </p>
          <p className="text-[11px] text-[#6B7684]">
            기본값은 사전 준비 {DEFAULT_EVENT_PREP_DAYS}일(1개월) · 사후 정산{' '}
            {DEFAULT_EVENT_POST_DAYS}일(1주일)이며 언제든 조절할 수 있습니다.
          </p>
        </div>
        {previewPrepStart && previewPostEnd && (
          <span className="rounded-lg bg-[#EEF5FF] px-2 py-1 text-[11px] font-bold text-[#1B64DA] tabular-nums">
            공정 {previewPrepStart} ~ {previewPostEnd}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {/* 사전 준비기간 */}
        <div className="space-y-1.5 rounded-xl border border-[#E5E8EB] bg-white p-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[12px] font-semibold text-[#4E5968]">
              사전 준비기간 (일)
            </label>
            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={MAX_PREP_LEAD_DAYS}
                value={safePrep}
                onChange={(e) =>
                  onChangePrepDays(
                    clampDays(Number(e.target.value), MAX_PREP_LEAD_DAYS)
                  )
                }
                className="w-16 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2 py-1 text-right text-[13px] font-bold text-[#191F28] tabular-nums outline-none focus:border-[#3182F6] focus:bg-white"
              />
              <span className="text-[12px] font-semibold text-[#6B7684]">일</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {EVENT_PREP_DAY_PRESETS.map((preset) => {
              const active = safePrep === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangePrepDays(preset)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums transition ${
                    active
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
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

        {/* 사후 정산기간 */}
        <div className="space-y-1.5 rounded-xl border border-[#E5E8EB] bg-white p-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[12px] font-semibold text-[#4E5968]">
              사후 정산 · 정리기간 (일)
            </label>
            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={MAX_POST_SETTLE_DAYS}
                value={safePost}
                onChange={(e) =>
                  onChangePostDays(
                    clampDays(Number(e.target.value), MAX_POST_SETTLE_DAYS)
                  )
                }
                className="w-16 rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2 py-1 text-right text-[13px] font-bold text-[#191F28] tabular-nums outline-none focus:border-[#3182F6] focus:bg-white"
              />
              <span className="text-[12px] font-semibold text-[#6B7684]">일</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {EVENT_POST_DAY_PRESETS.map((preset) => {
              const active = safePost === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangePostDays(preset)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums transition ${
                    active
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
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
