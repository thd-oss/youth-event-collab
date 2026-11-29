import React from 'react';
import { COLOR_PALETTE, COLOR_TOKENS, ColorToken, HandoffStatus } from '../types/domain';

export const RolePill: React.FC<{
  label: string;
  colorToken: ColorToken | string;
  size?: 'xs' | 'sm';
  prefixDot?: boolean;
}> = ({ label, colorToken, size = 'xs', prefixDot = false }) => {
  const token = COLOR_PALETTE[colorToken as ColorToken] || COLOR_PALETTE.slate;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-md font-semibold whitespace-nowrap ${
        size === 'xs'
          ? 'px-2 py-0.5 text-[11px] leading-4'
          : 'px-2.5 py-1 text-[12px] leading-4'
      }`}
      style={{
        backgroundColor: token.softBg,
        color: token.text,
      }}
    >
      {prefixDot && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: token.dot }}
        />
      )}
      <span className="truncate">{label}</span>
    </span>
  );
};

export const HandoffStatusBadge: React.FC<{ status: HandoffStatus }> = ({
  status,
}) => {
  if (status === 'NONE') return null;
  const map: Record<
    Exclude<HandoffStatus, 'NONE'>,
    { label: string; bg: string; text: string; dot: string }
  > = {
    DRAFT: { label: '요청 준비중', bg: '#F2F4F6', text: '#4E5968', dot: '#8B95A1' },
    REQUESTED: { label: '임원 요청됨', bg: '#EDF4FF', text: '#1B64DA', dot: '#3182F6' },
    REVISION_NEEDED: { label: '보완 필요', bg: '#FFF0F1', text: '#C81E2B', dot: '#F04452' },
    COMPLETED: { label: '지원 완료', bg: '#EAF8F2', text: '#007A52', dot: '#00A870' },
  };
  const style = map[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap"
      style={{ backgroundColor: style.bg, color: style.text }}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: style.dot }}
      />
      {style.label}
    </span>
  );
};

export const MemberAvatar: React.FC<{
  name: string;
  colorToken: ColorToken;
  size?: 'xs' | 'sm' | 'md';
}> = ({ name, colorToken, size = 'sm' }) => {
  const palette = COLOR_PALETTE[colorToken] || COLOR_PALETTE.blue;
  const initials = name.trim().slice(-2) || '?';
  const dim =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'sm'
      ? 'h-8 w-8 text-[11px]'
      : 'h-10 w-10 text-[13px]';
  return (
    <span
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold leading-none text-white ${dim}`}
      style={{ backgroundColor: palette.bg }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
};

export const ColorTokenPicker: React.FC<{
  value: ColorToken;
  onChange: (token: ColorToken) => void;
}> = ({ value, onChange }) => {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="색상 선택">
      {COLOR_TOKENS.map((token) => {
        const p = COLOR_PALETTE[token];
        const selected = value === token;
        return (
          <button
            key={token}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={p.label}
            onClick={() => onChange(token)}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3182F6] ${
              selected
                ? 'ring-2 ring-offset-2 ring-[#191F28] scale-105'
                : 'opacity-80 hover:opacity-100'
            }`}
            style={{ backgroundColor: p.bg }}
          >
            {selected && <span className="h-2 w-2 rounded-full bg-white" />}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Accessible native switch control using HTML <input type="checkbox" switch>
 * with progressive enhancement via input-switch-polyfill in main.tsx.
 */
export const TdsSwitch: React.FC<{
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}> = ({ id, checked, onChange, label, description, disabled = false }) => {
  return (
    <label
      htmlFor={id}
      className={`flex items-center justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-3 transition ${
        disabled
          ? 'opacity-50 cursor-not-allowed'
          : 'cursor-pointer hover:bg-[#F2F4F6]/70'
      }`}
    >
      <div className="min-w-0">
        <div className="text-[14px] font-semibold text-[#191F28] break-keep">
          {label}
        </div>
        {description && (
          <div className="mt-0.5 text-[12px] leading-relaxed text-[#6B7684] break-keep">
            {description}
          </div>
        )}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        {...({ switch: '' } as Record<string, unknown>)}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="shrink-0"
      />
    </label>
  );
};

export const EmptyStateCard: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] px-5 py-8 text-center sm:px-6 sm:py-10">
    <p className="text-[14.5px] font-semibold text-[#333D4B] break-keep">{title}</p>
    <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-[#6B7684] break-keep">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** L1 3초 요약 클릭형 KPI 타일 (전체 페이지 공통 정보 문법) */
export const KpiTile: React.FC<{
  label: string;
  value: React.ReactNode;
  sublabel?: string;
  tone?: 'default' | 'blue' | 'emerald' | 'amber' | 'rose';
  active?: boolean;
  onClick?: () => void;
}> = ({ label, value, sublabel, tone = 'default', active = false, onClick }) => {
  const toneStyles: Record<
    NonNullable<typeof tone>,
    { num: string; dot: string | null; activeSurface: string }
  > = {
    default: {
      num: 'text-[#191F28]',
      dot: null,
      activeSurface: 'border-[#191F28] bg-[#FAFBFD] ring-1 ring-[#191F28]/10',
    },
    blue: {
      num: 'text-[#1B64DA]',
      dot: '#3182F6',
      activeSurface: 'border-[#3182F6] bg-[#F5F9FF] ring-1 ring-[#3182F6]/15',
    },
    emerald: {
      num: 'text-[#007A52]',
      dot: '#00A870',
      activeSurface: 'border-[#00A870] bg-[#F3FBF7] ring-1 ring-[#00A870]/15',
    },
    amber: {
      num: 'text-[#B45309]',
      dot: '#F59E0B',
      activeSurface: 'border-[#D97706] bg-[#FFFDF5] ring-1 ring-[#F59E0B]/15',
    },
    rose: {
      num: 'text-[#C81E2B]',
      dot: '#F04452',
      activeSurface: 'border-[#F04452] bg-[#FFF7F8] ring-1 ring-[#F04452]/15',
    },
  };
  const st = toneStyles[tone];
  const baseClass = `flex w-full min-w-0 flex-col justify-between overflow-hidden rounded-2xl border px-3.5 py-3 text-left transition @container sm:px-4 sm:py-3.5 ${
    active
      ? st.activeSurface
      : 'border-[#E5E8EB] bg-white hover:border-[#C9CFD6]'
  }`;

  const valueTitle =
    typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : undefined;

  const content = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium leading-snug text-[#6B7684] break-keep">
        {st.dot && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: st.dot }}
          />
        )}
        <span className="truncate">{label}</span>
      </span>
      <div className="mt-1.5 flex min-w-0 items-baseline justify-between gap-2">
        <span
          title={valueTitle}
          className={`min-w-0 truncate text-[15px] font-bold tracking-tight tabular-nums leading-tight @[145px]:text-[17px] @[175px]:text-[19px] @[210px]:text-[22px] ${st.num}`}
        >
          {value}
        </span>
      </div>
      {sublabel && (
        <span
          title={sublabel}
          className="mt-1 truncate text-[11.5px] font-medium text-[#8B95A1]"
        >
          {sublabel}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${baseClass} cursor-pointer`}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
};

/** L2 섹션 계열 헤더 */
export const SectionHeader: React.FC<{
  stepTag?: string;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ stepTag, title, subtitle, badge, action }) => (
  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[16px] font-bold tracking-tight text-[#191F28] break-keep">
          {title}
        </h3>
        {stepTag && (
          <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968] whitespace-nowrap">
            {stepTag}
          </span>
        )}
        {badge}
      </div>
      {subtitle && (
        <p className="mt-1 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
          {subtitle}
        </p>
      )}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);
