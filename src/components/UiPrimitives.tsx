import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { COLOR_PALETTE, COLOR_TOKENS, ColorToken, HandoffStatus } from '../types/domain';

export interface RolePillProps {
  label: string;
  colorToken: ColorToken | string;
  size?: 'xs' | 'sm';
  prefixDot?: boolean;
  className?: string;
}

export const RolePill: React.FC<RolePillProps> = ({
  label,
  colorToken,
  size = 'xs',
  prefixDot = false,
  className = '',
}) => {
  const token = COLOR_PALETTE[colorToken as ColorToken] || COLOR_PALETTE.slate;
  return (
    <span
      title={label}
      className={`inline-flex max-w-full shrink-0 items-center gap-t2 rounded-md font-semibold whitespace-nowrap ${
        size === 'xs'
          ? 'px-2 py-0.5 text-[11px] leading-4'
          : 'px-2.5 py-1 text-[12px] leading-4'
      } ${className}`}
      style={{
        backgroundColor: token.softBg,
        color: token.text,
      }}
    >
      {prefixDot && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: token.dot }}
        />
      )}
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
};

export interface HandoffStatusBadgeProps {
  status: HandoffStatus;
  compact?: boolean;
  className?: string;
}

export const HandoffStatusBadge: React.FC<HandoffStatusBadgeProps> = ({
  status,
  compact = false,
  className = '',
}) => {
  if (status === 'NONE') return null;
  const map: Record<
    Exclude<HandoffStatus, 'NONE'>,
    { label: string; shortLabel: string; bg: string; text: string; dot: string }
  > = {
    DRAFT: {
      label: '대기',
      shortLabel: '대기',
      bg: '#EFE7DE',
      text: '#44403C',
      dot: '#8F857C',
    },
    REQUESTED: {
      label: '요청됨',
      shortLabel: '요청됨',
      bg: '#F7EAEB',
      text: '#661926',
      dot: '#661926',
    },
    REVISION_NEEDED: {
      label: '보완',
      shortLabel: '보완',
      bg: '#FEF2F2',
      text: '#DC2626',
      dot: '#EF4444',
    },
    COMPLETED: {
      label: '완료',
      shortLabel: '완료',
      bg: '#EAF8F2',
      text: '#007A52',
      dot: '#00A870',
    },
  };
  const style = map[status];
  const displayLabel = compact ? style.shortLabel : style.label;
  return (
    <span
      title={style.label}
      className={`inline-flex max-w-full shrink-0 items-center gap-t1 rounded-md px-2 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap ${className}`}
      style={{ backgroundColor: style.bg, color: style.text }}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: style.dot }}
      />
      <span className="min-w-0 truncate">{displayLabel}</span>
    </span>
  );
};

export interface MemberAvatarProps {
  name: string;
  colorToken: ColorToken;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export const MemberAvatar: React.FC<MemberAvatarProps> = ({
  name,
  colorToken,
  size = 'sm',
  className = '',
}) => {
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
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold leading-none text-white ${dim} ${className}`}
      style={{ backgroundColor: palette.bg }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
};

export interface ColorTokenPickerProps {
  value: ColorToken;
  onChange: (token: ColorToken) => void;
  className?: string;
}

export const ColorTokenPicker: React.FC<ColorTokenPickerProps> = ({
  value,
  onChange,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-wrap gap-t2 ${className}`}
      role="radiogroup"
      aria-label="색상 선택"
    >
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
            className={`ui-target-btn flex h-7 w-7 items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary ${
              selected
                ? 'scale-105 ring-2 ring-ink-primary ring-offset-2'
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

export interface TdsSwitchProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** 짧은 상태·범위 칩 전용 (서술형 설명문 금지) */
  meta?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

/**
 * Accessible native switch control using HTML <input type="checkbox" switch>
 * with progressive enhancement via input-switch-polyfill in main.tsx.
 */
export const TdsSwitch: React.FC<TdsSwitchProps> = ({
  id,
  checked,
  onChange,
  label,
  meta,
  disabled = false,
  className = '',
}) => {
  return (
    <label
      htmlFor={id}
      className={`flex items-center justify-between gap-t3 rounded-2xl border border-line bg-surface-subtle px-3.5 py-3 transition ${
        disabled
          ? 'cursor-not-allowed opacity-50'
          : 'cursor-pointer hover:bg-surface-recessed/70'
      } ${className}`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-ko-wrap text-[14px] font-semibold leading-snug text-ink-primary">
          {label}
        </div>
        {meta && (
          <div className="mt-t1 flex min-w-0 flex-wrap items-center gap-t2 text-[11.5px] font-medium text-ink-muted">
            {meta}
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

export interface EmptyStateCardProps {
  icon?: React.ReactNode;
  title: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export const EmptyStateCard: React.FC<EmptyStateCardProps> = ({
  icon,
  title,
  action,
  secondaryAction,
  compact = false,
  className = '',
}) => (
  <div
    className={`@container flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D8DDE3] bg-surface-subtle text-center ${
      compact
        ? 'px-4 py-5'
        : 'px-4 py-7 @min-[360px]:px-6 @min-[360px]:py-9'
    } ${className}`}
  >
    {icon && (
      <div
        aria-hidden="true"
        className="mb-t3 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-ink-muted ring-1 ring-line"
      >
        {icon}
      </div>
    )}
    <p className="text-ko-wrap text-[14.5px] font-semibold text-ink-secondary">
      {title}
    </p>
    {(action || secondaryAction) && (
      <div className="mt-t3 flex flex-wrap items-center justify-center gap-t2">
        {action}
        {secondaryAction}
      </div>
    )}
  </div>
);

export type SemanticTone = 'default' | 'blue' | 'violet' | 'emerald' | 'amber' | 'rose';

export interface KpiTileProps {
  label: string;
  value: React.ReactNode;
  /** 짧은 실데이터 보조 지표 전용 (예: "78%", "전체 12명") */
  sublabel?: React.ReactNode;
  tone?: SemanticTone;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

/** L1 3초 요약 클릭형 KPI 타일 (수치 말줄임 방지 + 컨테이너 유동 폰트) */
export const KpiTile: React.FC<KpiTileProps> = ({
  label,
  value,
  sublabel,
  tone = 'default',
  active = false,
  onClick,
  className = '',
}) => {
  const toneStyles: Record<
    SemanticTone,
    { num: string; dot: string | null; activeSurface: string }
  > = {
    default: {
      num: 'text-ink-primary',
      dot: null,
      activeSurface: 'border-ink-primary bg-surface-subtle ring-1 ring-ink-primary/10',
    },
    blue: {
      num: 'text-brand-primary',
      dot: '#661926',
      activeSurface: 'border-brand-primary bg-brand-soft ring-1 ring-brand-primary/15',
    },
    violet: {
      num: 'text-[#6D28D9]',
      dot: '#7C3AED',
      activeSurface: 'border-[#7C3AED] bg-[#FAF5FF] ring-1 ring-[#7C3AED]/15',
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
  const baseClass = `@container flex w-full min-w-0 flex-col justify-between rounded-2xl border px-3 py-2.5 text-left transition @min-[160px]:px-3.5 @min-[160px]:py-3 @min-[210px]:px-4 @min-[210px]:py-3.5 ${
    active
      ? st.activeSurface
      : 'border-line bg-white hover:border-line-strong'
  } ${className}`;

  const content = (
    <>
      <span className="flex min-w-0 items-center gap-t2 text-[11.5px] font-medium leading-snug text-ink-muted @min-[165px]:text-[12px]">
        {st.dot && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: st.dot }}
          />
        )}
        <span className="text-ko-wrap min-w-0">{label}</span>
      </span>
      <div className="mt-t2 flex min-w-0 items-baseline justify-between gap-t2">
        <span
          className={`text-ko-wrap min-w-0 text-[clamp(0.9375rem,9.5cqi,1.375rem)] font-bold leading-tight tracking-tight tabular-nums ${st.num}`}
        >
          {value}
        </span>
      </div>
      {sublabel && (
        <span className="text-ko-wrap mt-t1 text-[11px] font-medium leading-snug text-ink-subtle tabular-nums @min-[165px]:text-[11.5px]">
          {sublabel}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} cursor-pointer`}
      >
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
};

export interface SectionHeaderProps {
  title: string;
  /** action(18px 진한 먹색) vs reference(13.5px 회색 소제목) 순수 타이포 크기·명도 차등 */
  tone?: 'action' | 'reference';
  /** 카운트·상태 칩 등 구조화된 메타 전용 (서술형 부제·키커 금지) */
  meta?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/** L2 섹션 계열 헤더 (키커·장식선 없이 순수 제목 크기·명도로 구획 위계 표현) */
export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  tone = 'action',
  meta,
  badge,
  action,
  className = '',
}) => (
  <div
    className={`flex flex-wrap items-center justify-between gap-x-t3 gap-y-t2 ${className}`}
  >
    <div className="min-w-[min(100%,11rem)] flex-1">
      <div className="flex flex-wrap items-center gap-t2">
        <h3
          className={`text-ko-wrap ${
            tone === 'reference' ? 'type-zone-title-ref' : 'type-zone-title'
          }`}
        >
          {title}
        </h3>
        {badge}
        {meta}
      </div>
    </div>
    {action && (
      <div className="flex shrink-0 flex-wrap items-center gap-t2">
        {action}
      </div>
    )}
  </div>
);

export interface PageHeaderChromeProps {
  title: string;
  badge?: React.ReactNode;
  tabs?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * Zone 1 (Chrome · Control): 캔버스(#F2F4F6) 위에 직접 안착하는 탈박스 상단 헤더.
 * - 탭 헤더가 흰색 카드 테두리로 본문 콘텐츠와 시각 경쟁하는 문제를 제거한다.
 */
export const PageHeaderChrome: React.FC<PageHeaderChromeProps> = ({
  title,
  badge,
  tabs,
  action,
  className = '',
}) => (
  <header className={`px-4 pt-2 pb-1 md:px-0.5 md:pt-0.5 md:pb-1 ${className}`}>
    <div className="flex flex-col gap-t2 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-h-[36px] min-w-0 items-center justify-between gap-t2 sm:min-h-[44px] sm:justify-start">
        <div className="flex min-w-0 items-center gap-t2">
          <h2 className="type-page-title truncate">{title}</h2>
          {badge}
        </div>
        {action && <div className="shrink-0 sm:hidden">{action}</div>}
      </div>

      {(tabs || action) && (
        <div className="flex flex-wrap items-center gap-t2 sm:min-h-[44px] sm:justify-end">
          {tabs && <div className="w-full min-w-0 sm:w-auto">{tabs}</div>}
          {action && <div className="hidden shrink-0 sm:block">{action}</div>}
        </div>
      )}
    </div>
  </header>
);

export type ContentZoneVariant = 'action' | 'reference' | 'metric';

export interface ContentZoneProps {
  variant?: ContentZoneVariant;
  padding?: 'default' | 'compact' | 'none';
  as?: 'section' | 'div' | 'article';
  className?: string;
  children: React.ReactNode;
}

/**
 * Zone 2~4 (Action / Reference / Metric) 시맨틱 컨테이너:
 * - action: 순백 #FFFFFF + 또렷한 보더 + 얕은 리프트 (처리할 업무·편집·공식 문서)
 * - reference: 미세 쿨-슬레이트 틴트 #F7F9FC + 저대비 보더 + 무그림자 (순번·브리핑·규정)
 * - metric: 순백 #FFFFFF + 상하 헤어라인 계층 (재정·집행률 KPI)
 * - 모바일에서는 풀블리드 배경 대비 + 구획 간 10px 캔버스 밴드로 가시적 분리 보장.
 */
export const ContentZone: React.FC<ContentZoneProps> = ({
  variant = 'action',
  padding = 'default',
  as = 'section',
  className = '',
  children,
}) => {
  const Tag = as;
  const surfaceClass =
    variant === 'reference'
      ? 'border-y border-line bg-surface-subtle md:rounded-3xl md:border md:border-line'
      : 'border-y border-line bg-white md:rounded-3xl md:border md:border-line md:shadow-[0_1px_2px_rgba(15,23,42,0.035)]';

  const paddingClass =
    padding === 'none'
      ? ''
      : padding === 'compact'
      ? 'px-t4 py-t3'
      : 'p-t4';

  return (
    <Tag className={`@container ${surfaceClass} ${paddingClass} ${className}`}>
      {children}
    </Tag>
  );
};

export interface SubGroupHeaderProps {
  label: string;
  count?: number | string;
  tone?: 'default' | 'blue' | 'emerald' | 'amber' | 'rose';
  action?: React.ReactNode;
  className?: string;
}

const SUBGROUP_TONE_MAP: Record<
  NonNullable<SubGroupHeaderProps['tone']>,
  { text: string; pill: string }
> = {
  default: { text: 'text-ink-secondary', pill: 'bg-surface-canvas text-ink-muted' },
  blue: { text: 'text-brand-primary', pill: 'bg-brand-soft text-brand-primary' },
  emerald: { text: 'text-[#007A52]', pill: 'bg-[#E9F9F1] text-[#007A52]' },
  amber: { text: 'text-[#B45309]', pill: 'bg-[#FEF3C7] text-[#B45309]' },
  rose: { text: 'text-[#C81E2B]', pill: 'bg-[#FFF0F1] text-[#C81E2B]' },
};

/** 선·도트 장식 없이 타이포와 소프트 카운트 칩으로 하위 정보군을 가르는 인라인 서브그룹 헤더 */
export const SubGroupHeader: React.FC<SubGroupHeaderProps> = ({
  label,
  count,
  tone = 'default',
  action,
  className = '',
}) => {
  const st = SUBGROUP_TONE_MAP[tone];
  return (
    <div className={`flex items-center justify-between gap-t2 pb-1 ${className}`}>
      <div className="flex min-w-0 items-center gap-t2">
        <span className={`text-[12.5px] font-bold tracking-tight ${st.text}`}>
          {label}
        </span>
        {count !== undefined && (
          <span
            className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums ${st.pill}`}
          >
            {count}
          </span>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};

export interface ResponsiveTabItem<T extends string = string> {
  id: T;
  label: string;
  shortLabel?: string;
  count?: number;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface ResponsiveTabStripProps<T extends string> {
  items: ReadonlyArray<ResponsiveTabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  variant?: 'segment' | 'underline' | 'pill';
  /** true일 때 공간이 충분하면 균등 배치, 좁으면 자동 가로 스크롤 + 페이드 힌트 전환 */
  equalWidth?: boolean;
  /** true일 때 콘텐츠 폭에 맞춤(w-fit max-w-full). w-auto flex item 내부 0px 붕괴 방지 */
  fitContent?: boolean;
  /** pill/underline 스크롤 페이드 배경 표면 ('white' | 'canvas') */
  surface?: 'white' | 'canvas';
  ariaLabel?: string;
  className?: string;
}

/**
 * 동적 컨테이너 대응 탭 스트립:
 * - 모든 탭 whitespace-nowrap + tabular-nums 보장
 * - shortLabel 지정(비-fitContent) 시에만 @container 적용 → w-auto flex item 0px 붕괴 원천 차단
 * - 가로 넘침 발생 시 자동 스크롤 + 좌/우 페이드 힌트 표시
 */
export function ResponsiveTabStrip<T extends string>({
  items,
  value,
  onChange,
  variant = 'pill',
  equalWidth = false,
  fitContent = false,
  surface = 'white',
  ariaLabel,
  className = '',
}: ResponsiveTabStripProps<T>) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const hasShortLabel = items.some((item) => Boolean(item.shortLabel));
  const useSelfContainer = hasShortLabel && !fitContent;

  const updateScrollHints = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollHints();
    el.addEventListener('scroll', updateScrollHints, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateScrollHints);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', updateScrollHints);
      observer?.disconnect();
    };
  }, [items, updateScrollHints]);

  const wrapperTrackClass =
    variant === 'underline'
      ? 'border-b border-line bg-white'
      : variant === 'segment'
      ? 'rounded-2xl bg-line/90 p-1 ring-1 ring-inset ring-line-strong/70'
      : '';

  const fadeFromClass =
    variant === 'segment'
      ? 'from-line'
      : surface === 'canvas'
      ? 'from-surface-canvas'
      : 'from-white';
  const fadeRadiusLeft = variant === 'segment' ? 'rounded-l-2xl' : '';
  const fadeRadiusRight = variant === 'segment' ? 'rounded-r-2xl' : '';

  const listGapClass =
    variant === 'underline'
      ? ''
      : variant === 'segment'
      ? 'gap-t1'
      : 'gap-t2';

  const sizingClass = fitContent ? 'w-fit max-w-full' : 'w-full';

  return (
    <div
      className={`${
        useSelfContainer ? '@container ' : ''
      }relative min-w-0 ${sizingClass} ${wrapperTrackClass} ${className}`}
    >
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={ariaLabel}
        className={`no-scrollbar flex min-w-0 items-stretch overflow-x-auto ${listGapClass}`}
      >
        {items.map((item) => {
          const active = item.id === value;
          const widthClass = equalWidth ? 'flex-1 shrink-0' : 'shrink-0';

          const variantButtonClass =
            variant === 'underline'
              ? `min-h-[44px] border-b-2 px-3 text-[13.5px] ${
                  active
                    ? 'border-ink-primary font-bold text-ink-primary'
                    : 'border-transparent font-medium text-ink-subtle hover:text-ink-secondary'
                }`
              : variant === 'segment'
              ? `min-h-[36px] rounded-xl px-3 py-1.5 text-[12.5px] font-bold ${
                  active
                    ? 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`
              : `min-h-[34px] rounded-full px-3 py-1.5 text-[12.5px] font-bold ${
                  active
                    ? 'bg-ink-primary text-white shadow-2xs'
                    : 'bg-white/90 text-ink-secondary ring-1 ring-inset ring-line-strong hover:bg-white hover:text-ink-primary'
                }`;

          const countClass =
            variant === 'pill'
              ? active
                ? 'text-white/80'
                : 'text-ink-subtle'
              : variant === 'underline'
              ? active
                ? 'rounded-full bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-primary'
                : 'text-[11.5px] font-semibold text-ink-subtle'
              : active
              ? 'text-ink-secondary'
              : 'text-ink-subtle';

          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={item.disabled}
              onClick={() => onChange(item.id)}
              className={`inline-flex items-center justify-center gap-t1 whitespace-nowrap tabular-nums transition disabled:cursor-not-allowed disabled:opacity-40 ${widthClass} ${variantButtonClass}`}
            >
              {item.icon && (
                <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                  {item.icon}
                </span>
              )}
              {item.shortLabel ? (
                <>
                  <span className="@min-[400px]:hidden">{item.shortLabel}</span>
                  <span className="hidden @min-[400px]:inline">{item.label}</span>
                </>
              ) : (
                <span>{item.label}</span>
              )}
              {item.count !== undefined && (
                <span className={`shrink-0 text-[11px] tabular-nums ${countClass}`}>
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {canScrollLeft && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r ${fadeFromClass} to-transparent ${fadeRadiusLeft}`}
        />
      )}
      {canScrollRight && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l ${fadeFromClass} to-transparent ${fadeRadiusRight}`}
        />
      )}
    </div>
  );
}

export interface MemberIdentityRowProps {
  name: string;
  roleSummary?: string;
  badge?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}

/**
 * 멤버 식별 행:
 * - 이름(name)은 shrink-0 whitespace-nowrap으로 절대 말줄임되지 않도록 보호
 * - roleSummary는 공간 여유 시 1줄 truncate, 컨테이너 <220px에서 2줄로 자동 전환
 */
export const MemberIdentityRow: React.FC<MemberIdentityRowProps> = ({
  name,
  roleSummary,
  badge,
  leading,
  trailing,
  className = '',
}) => (
  <div
    className={`@container flex min-w-0 items-center justify-between gap-t2 ${className}`}
  >
    <div className="flex min-w-0 flex-1 items-center gap-t2">
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="flex min-w-0 flex-1 flex-col @min-[220px]:flex-row @min-[220px]:items-center @min-[220px]:gap-t2">
        <div className="flex min-w-0 items-center gap-t2">
          <span className="shrink-0 whitespace-nowrap text-[13.5px] font-bold leading-snug text-ink-primary">
            {name}
          </span>
          {badge && (
            <span className="inline-flex shrink-0 items-center">{badge}</span>
          )}
        </div>
        {roleSummary && (
          <span
            title={roleSummary}
            className="min-w-0 truncate text-[12px] font-medium leading-snug text-ink-muted"
          >
            {roleSummary}
          </span>
        )}
      </div>
    </div>
    {trailing && (
      <div className="flex shrink-0 items-center gap-t2">{trailing}</div>
    )}
  </div>
);

export interface FilenameTruncateProps {
  filename: string;
  sizeText?: string;
  className?: string;
}

function splitFilenameExtension(filename: string): { stem: string; ext: string } {
  const trimmed = filename.trim();
  const lastDot = trimmed.lastIndexOf('.');
  const hasExt =
    lastDot > 0 &&
    trimmed.length - lastDot <= 11 &&
    !/\s/.test(trimmed.slice(lastDot));
  if (!hasExt) {
    return { stem: trimmed, ext: '' };
  }
  return {
    stem: trimmed.slice(0, lastDot),
    ext: trimmed.slice(lastDot),
  };
}

/**
 * single-line-overflow 표준 파일명 말줄임:
 * - 확장자 앞 본명만 min-w-0 truncate 처리
 * - .ext와 sizeText는 shrink-0 whitespace-nowrap tabular-nums로 끝까지 보존
 */
export const FilenameTruncate: React.FC<FilenameTruncateProps> = ({
  filename,
  sizeText,
  className = '',
}) => {
  const { stem, ext } = splitFilenameExtension(filename);
  return (
    <span
      title={sizeText ? `${filename} (${sizeText})` : filename}
      className={`inline-flex max-w-full min-w-0 items-baseline ${className}`}
    >
      <span className="min-w-0 truncate">{stem}</span>
      {ext && <span className="shrink-0 whitespace-nowrap">{ext}</span>}
      {sizeText && (
        <span className="ml-1 shrink-0 whitespace-nowrap text-[0.88em] font-medium text-ink-subtle tabular-nums">
          {sizeText}
        </span>
      )}
    </span>
  );
};

export type BudgetGaugeTone = 'blue' | 'violet' | 'emerald' | 'amber' | 'rose';

export interface BudgetGaugeItem {
  label: string;
  spent: number;
  budget: number;
  tone?: BudgetGaugeTone;
  formatAmount?: (n: number) => string;
}

export interface BudgetGaugePairProps {
  items: ReadonlyArray<BudgetGaugeItem>;
  className?: string;
}

const BUDGET_TONE_STYLES: Record<
  BudgetGaugeTone,
  { dot: string; text: string; accent: string }
> = {
  blue: { dot: '#661926', text: 'text-brand-primary', accent: '#661926' },
  violet: { dot: '#7C3AED', text: 'text-[#6D28D9]', accent: '#7C3AED' },
  emerald: { dot: '#00A870', text: 'text-[#007A52]', accent: '#00A870' },
  amber: { dot: '#F59E0B', text: 'text-[#B45309]', accent: '#F59E0B' },
  rose: { dot: '#F04452', text: 'text-[#C81E2B]', accent: '#F04452' },
};

const defaultFormatBudgetAmount = (n: number): string =>
  `${Math.round(n).toLocaleString('ko-KR')}원`;

/**
 * 예산 집행 게이지 페어:
 * - @container + @min-[360px]:grid-cols-2로 좁은 카드에서 1열, 여유 시 2열 자동 전환
 * - 시맨틱 <progress className="tds-progress"> + 금액·퍼센트 tabular-nums whitespace-nowrap
 */
export const BudgetGaugePair: React.FC<BudgetGaugePairProps> = ({
  items,
  className = '',
}) => {
  if (items.length === 0) return null;

  return (
    <div className={`@container w-full min-w-0 ${className}`}>
      <div
        className={`grid grid-cols-1 divide-y divide-surface-recessed ${
          items.length > 1
            ? '@min-[340px]:grid-cols-2 @min-[340px]:divide-x @min-[340px]:divide-y-0'
            : ''
        }`}
      >
        {items.map((item, index) => {
          const tone = BUDGET_TONE_STYLES[item.tone || 'blue'];
          const fmt = item.formatAmount || defaultFormatBudgetAmount;
          const pct =
            item.budget > 0 ? Math.round((item.spent / item.budget) * 100) : 0;
          const clampedPct = Math.max(0, Math.min(100, pct));
          const isOver = item.budget > 0 && item.spent > item.budget;

          return (
            <div
              key={`${item.label}-${index}`}
              className={`min-w-0 py-2.5 first:pt-0 last:pb-0 @min-[340px]:py-0.5 ${
                index === 0 && items.length > 1
                  ? '@min-[340px]:pr-4'
                  : index > 0
                  ? '@min-[340px]:pl-4'
                  : ''
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-t2 gap-y-0.5">
                <span className="flex min-w-0 items-center gap-t2">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: isOver ? '#F04452' : tone.dot }}
                  />
                  <span className="text-ko-wrap min-w-0 text-[12px] font-semibold text-ink-secondary">
                    {item.label}
                  </span>
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap text-[14.5px] font-extrabold tracking-tight tabular-nums ${
                    isOver ? 'text-[#C81E2B]' : tone.text
                  }`}
                >
                  {pct}%
                </span>
              </div>

              <progress
                max={100}
                value={clampedPct}
                aria-label={`${item.label} 집행률 ${pct}%`}
                className="tds-progress mt-t2 block w-full"
                style={
                  {
                    accentColor: isOver ? '#F04452' : tone.accent,
                    '--progress-bar-fill': isOver ? '#F04452' : tone.accent,
                  } as React.CSSProperties
                }
              />

              <div className="mt-t2 flex flex-wrap items-baseline justify-between gap-x-t2 gap-y-0.5 text-[12px] tabular-nums">
                <span className="whitespace-nowrap font-bold text-ink-primary">
                  {fmt(item.spent)}
                </span>
                <span className="whitespace-nowrap font-medium text-ink-subtle">
                  / {fmt(item.budget)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export interface EventGroupHeaderProps {
  title: string;
  dotColor: string;
  /** 제목 옆 짧은 보조 메타 (예: TF 역할 또는 항목 수) */
  meta?: React.ReactNode;
  /** 우측 D-Day 라벨 */
  dDayLabel?: string;
  /** 우측 진척률 % (선택) */
  progressPercent?: number;
  /** 하단 얇은 진척 바 표시 여부 */
  showProgressBar?: boolean;
  /** 클릭 시 행사 작업실 이동 */
  onClick?: () => void;
  className?: string;
}

/**
 * 공용 행사(상위) 헤더:
 * - 회색 띠 배경 없이 순백 위 15.5px ExtraBold(#191F28) + 10px 색상 점으로 최상위 위계를 선명하게 확립한다.
 * - 클릭 hover 시에만 연한 틴트로 반응한다.
 */
export const EventGroupHeader: React.FC<EventGroupHeaderProps> = ({
  title,
  dotColor,
  meta,
  dDayLabel,
  progressPercent,
  showProgressBar = false,
  onClick,
  className = '',
}) => {
  const isDone = progressPercent !== undefined && progressPercent >= 100;
  const content = (
    <>
      <div className="flex items-center justify-between gap-t2">
        <div className="flex min-w-0 flex-1 items-center gap-t2">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
          <span
            className={`truncate text-[15.5px] font-extrabold tracking-tight leading-snug transition-colors ${
              isDone
                ? 'text-ink-muted group-hover:text-brand-primary'
                : 'text-ink-primary group-hover:text-brand-primary'
            }`}
          >
            {title}
          </span>
          {meta && (
            <span className="inline-flex shrink-0 items-center gap-t2">
              {meta}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-t2">
          {progressPercent !== undefined && (
            <span
              className={`text-[12px] font-bold tabular-nums ${
                isDone ? 'text-[#007A52]' : 'text-ink-muted'
              }`}
            >
              {isDone ? '완료' : `${progressPercent}%`}
            </span>
          )}
          {dDayLabel && (
            <span className="text-[12px] font-semibold text-ink-muted tabular-nums">
              {dDayLabel}
            </span>
          )}
          {onClick && (
            <ChevronRight
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#9CA3AF] transition-colors group-hover:text-brand-primary"
            />
          )}
        </div>
      </div>

      {showProgressBar && progressPercent !== undefined && (
        <div className="mt-t2 ml-5 h-[2.5px] overflow-hidden rounded-full bg-[#E5E9F0]">
          <div
            className="h-full w-full origin-left rounded-full transition-transform duration-200"
            style={{
              transform: `scaleX(${Math.max(0, Math.min(100, progressPercent)) / 100})`,
              backgroundColor: isDone ? '#00A870' : dotColor,
            }}
          />
        </div>
      )}
    </>
  );

  const baseClass = `group -mx-2 block w-[calc(100%+1rem)] rounded-xl px-2 py-1.5 text-left transition-colors duration-150 ${
    onClick ? 'hover:bg-surface-subtle touch-manipulation' : ''
  } ${className}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
};

export interface EventGroupBlockProps extends EventGroupHeaderProps {
  /** 하위 세부 체크리스트·지원 요청 목록 (상위 색상 점 아래 중립 트리 가이드라인으로 종속 표시) */
  children?: React.ReactNode;
}

/**
 * 공용 행사(L1) → 세부 항목(L2) 트리 컨테이너.
 * 상위 색상 점 중심선(x=5px) 아래로 1.5px 중립 수직 가이드라인 + 16px 들여쓰기를 배치해 종속 위계를 직관적으로 전달한다.
 */
export const EventGroupBlock: React.FC<EventGroupBlockProps> = ({
  children,
  className = '',
  ...headerProps
}) => (
  <div className={`py-3.5 first:pt-0 last:pb-0 ${className}`}>
    <EventGroupHeader {...headerProps} />
    {children && (
      <div className="mt-t1 ml-[4.5px] border-l-[1.5px] border-[#E5E9F0] pl-4">
        <div className="divide-y divide-surface-canvas">{children}</div>
      </div>
    )}
  </div>
);

export interface ExpandableMemberChipItem {
  id: string;
  label: string;
  sublabel?: string;
  tone?: 'default' | 'lead' | 'me';
  leadingIcon?: React.ReactNode;
  title?: string;
  onClick?: () => void;
}

export interface ExpandableAttendeeChipsProps {
  /** 단순 이름 목록 (회의록 참석자, 작업실 TF 멤버, 폴더 관리자, 권한자 등) */
  names?: string[];
  /** 역할 부가 라벨·클릭 액션이 필요한 확장 칩 목록 (TF 참여자 현황 등) */
  items?: ExpandableMemberChipItem[];
  emptyText?: string;
  size?: 'xs' | 'sm';
  /** 부모 배경 톤 ('tinted'는 #F6F8FB 카드 위에서 흰 칩으로 또렷한 대비 확보) */
  surface?: 'white' | 'tinted';
  className?: string;
}

const CHIP_TONE_CLASS: Record<
  NonNullable<ExpandableMemberChipItem['tone']>,
  string
> = {
  default: 'bg-surface-canvas text-ink-secondary',
  lead: 'bg-brand-soft text-brand-primary',
  me: 'bg-[#E9F9F1] text-[#007A52]',
};

/**
 * 전역 참여·참석 인원 네임칩:
 * - 최대 2개까지 표시하고 3명 이상일 때는 2번째 칩 뒤에 겹침 넛지 + 연한 회색 '외 n인'으로 축약.
 * - 터치/클릭 시 숨겨진 네임칩이 2번째 칩 뒤에서 부드럽게 팬아웃되며 '접기'로 다시 접을 수 있다.
 */
export const ExpandableAttendeeChips: React.FC<ExpandableAttendeeChipsProps> = ({
  names,
  items,
  emptyText = '미지정',
  size = 'sm',
  surface = 'white',
  className = '',
}) => {
  const [expanded, setExpanded] = useState(false);

  const resolvedItems: ExpandableMemberChipItem[] =
    items ??
    (names || []).map((name, idx) => ({
      id: `${name}-${idx}`,
      label: name,
    }));

  if (resolvedItems.length === 0) {
    return (
      <span className={`type-meta text-ink-subtle ${className}`}>{emptyText}</span>
    );
  }

  const sizeClass =
    size === 'xs'
      ? 'px-2 py-0.5 text-[11.5px] leading-[18px]'
      : 'px-2.5 py-0.5 text-[12px] leading-[19px]';
  const peekHeightClass = size === 'xs' ? 'h-[20px]' : 'h-[22px]';
  const ringClass =
    surface === 'tinted' ? 'ring-[1.5px] ring-surface-subtle' : 'ring-[1.5px] ring-white';
  const defaultChipBg =
    surface === 'tinted'
      ? 'bg-white text-ink-secondary shadow-[0_1px_1px_rgba(15,23,42,0.04)]'
      : CHIP_TONE_CLASS.default;
  const peek1Bg = surface === 'tinted' ? 'bg-[#E2E7F0]' : 'bg-[#E3E8EF]';
  const peek2Bg = surface === 'tinted' ? 'bg-[#EBEFF5]' : 'bg-[#ECEFF4]';
  const hasInteractiveItems = resolvedItems.some((it) => Boolean(it.onClick));

  const renderChip = (
    item: ExpandableMemberChipItem,
    extraClass = '',
    style?: React.CSSProperties,
    allowClick = true
  ) => {
    const toneCls =
      !item.tone || item.tone === 'default'
        ? defaultChipBg
        : CHIP_TONE_CLASS[item.tone];
    const baseChipCls = `inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-full font-medium ${sizeClass} ${toneCls} ${extraClass}`;
    const inner = (
      <>
        {item.leadingIcon}
        <span className={item.sublabel ? 'font-semibold' : ''}>{item.label}</span>
        {item.sublabel && <span className="opacity-75">· {item.sublabel}</span>}
      </>
    );

    if (allowClick && item.onClick) {
      return (
        <button
          key={item.id}
          type="button"
          title={item.title}
          onClick={item.onClick}
          style={style}
          className={`${baseChipCls} transition-colors hover:brightness-95 active:scale-[0.97] touch-manipulation`}
        >
          {inner}
        </button>
      );
    }

    return (
      <span key={item.id} title={item.title} style={style} className={baseChipCls}>
        {inner}
      </span>
    );
  };

  if (resolvedItems.length <= 2) {
    return (
      <div className={`inline-flex flex-wrap items-center gap-t2 ${className}`}>
        {resolvedItems.map((item) => renderChip(item))}
      </div>
    );
  }

  const extraCount = resolvedItems.length - 2;

  if (!expanded) {
    // 클릭 액션이 있는 칩(예: TF 역할 수정)은 앞 2개 칩을 개별 클릭 가능하게 두고 겹침 넛지+'외 n인'을 펼침 트리거로 분리
    if (hasInteractiveItems) {
      return (
        <div
          className={`attendee-stack-enter inline-flex flex-wrap items-center gap-t2 ${className}`}
        >
          {renderChip(resolvedItems[0])}
          <span className="inline-flex items-center">
            {renderChip(resolvedItems[1], `relative z-20 ${ringClass}`)}
            <button
              type="button"
              aria-expanded={false}
              aria-label={`참여 인원 ${resolvedItems.length}명 전체 보기`}
              onClick={() => setExpanded(true)}
              className="attendee-stack-trigger inline-flex items-center rounded-full py-0.5 text-left touch-manipulation select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            >
              <span
                aria-hidden="true"
                className={`attendee-stack-peek attendee-stack-peek-1 relative z-10 -ml-3.5 inline-block ${peekHeightClass} w-6 shrink-0 rounded-full ${peek1Bg} ${ringClass}`}
              />
              {extraCount >= 2 && (
                <span
                  aria-hidden="true"
                  className={`attendee-stack-peek attendee-stack-peek-2 relative z-0 -ml-4.5 inline-block ${peekHeightClass} w-6 shrink-0 rounded-full ${peek2Bg} ${ringClass}`}
                />
              )}
              <span className="ml-1.5 shrink-0 whitespace-nowrap text-[12px] font-medium text-ink-subtle tabular-nums">
                외 {extraCount}인
              </span>
            </button>
          </span>
        </div>
      );
    }

    return (
      <button
        type="button"
        aria-expanded={false}
        aria-label={`인원 ${resolvedItems.length}명 전체 보기`}
        onClick={() => setExpanded(true)}
        className={`attendee-stack-trigger attendee-stack-enter inline-flex flex-wrap items-center gap-t1 rounded-full py-0.5 text-left touch-manipulation select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary ${className}`}
      >
        {renderChip(resolvedItems[0], '', undefined, false)}

        {/* 2번째 칩 + 3번째 이후 겹침 넛지 스택 */}
        <span className="inline-flex items-center">
          {renderChip(
            resolvedItems[1],
            `relative z-20 ${ringClass}`,
            undefined,
            false
          )}
          <span
            aria-hidden="true"
            className={`attendee-stack-peek attendee-stack-peek-1 relative z-10 -ml-3.5 inline-block ${peekHeightClass} w-6 shrink-0 rounded-full ${peek1Bg} ${ringClass}`}
          />
          {extraCount >= 2 && (
            <span
              aria-hidden="true"
              className={`attendee-stack-peek attendee-stack-peek-2 relative z-0 -ml-4.5 inline-block ${peekHeightClass} w-6 shrink-0 rounded-full ${peek2Bg} ${ringClass}`}
            />
          )}
        </span>

        <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-ink-subtle tabular-nums">
          외 {extraCount}인
        </span>
      </button>
    );
  }

  return (
    <div
      role="region"
      aria-label={`인원 ${resolvedItems.length}명`}
      className={`inline-flex flex-wrap items-center gap-t2 ${className}`}
    >
      {resolvedItems.map((item, idx) => {
        const isRevealed = idx >= 2;
        const delayMs = isRevealed ? Math.min(idx - 2, 5) * 28 : 0;
        return renderChip(
          item,
          isRevealed ? 'attendee-chip-enter' : '',
          isRevealed ? { animationDelay: `${delayMs}ms` } : undefined
        );
      })}
      <button
        type="button"
        aria-expanded={true}
        aria-label="인원 목록 접기"
        onClick={() => setExpanded(false)}
        className="attendee-chip-enter inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-medium text-ink-subtle transition-colors hover:bg-surface-canvas hover:text-ink-secondary touch-manipulation select-none"
        style={{ animationDelay: `${Math.min(extraCount, 5) * 28}ms` }}
      >
        접기
      </button>
    </div>
  );
};

export const ExpandableMemberChips = ExpandableAttendeeChips;

export interface ActionOverflowMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  dividerBefore?: boolean;
}

export interface ActionOverflowMenuProps {
  label: string;
  items: ReadonlyArray<ActionOverflowMenuItem>;
  buttonClassName?: string;
  align?: 'right' | 'left';
  /** 행 내부 등 밀집 리스트에서 테두리 없는 경량 아이콘 트리거로 렌더 */
  compact?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  openUpward: boolean;
}

const MENU_ESTIMATED_MIN_WIDTH = 176;
const MENU_EDGE_MARGIN = 10;
const MENU_TRIGGER_GAP = 6;

/**
 * 3개 이상의 보조 액션을 수납하는 단일 `⋯` 더보기 메뉴 프리미티브.
 * - Portal(dialog 내부면 dialog, 일반 DOM이면 document.body) + fixed 좌표로 overflow-hidden 클리핑을 원천 차단한다.
 * - 뷰포트 하단 여유가 부족하면 트리거 위쪽으로 자동 플립하고 가로 넘침을 보정한다.
 */
export const ActionOverflowMenu: React.FC<ActionOverflowMenuProps> = ({
  label,
  items,
  buttonClassName = '',
  align = 'right',
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const computeCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const host = (trigger.closest('dialog') as HTMLElement | null) ?? document.body;
    setPortalHost(host);

    const tRect = trigger.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || MENU_ESTIMATED_MIN_WIDTH;
    const menuHeight =
      menuEl?.offsetHeight || Math.min(340, items.length * 40 + 16);

    const hRect =
      host === document.body ? null : host.getBoundingClientRect();
    const bounds =
      hRect === null
        ? {
            left: MENU_EDGE_MARGIN,
            top: MENU_EDGE_MARGIN,
            right: window.innerWidth - MENU_EDGE_MARGIN,
            bottom: window.innerHeight - MENU_EDGE_MARGIN,
          }
        : {
            left: hRect.left + MENU_EDGE_MARGIN,
            top: hRect.top + MENU_EDGE_MARGIN,
            right: hRect.right - MENU_EDGE_MARGIN,
            bottom: hRect.bottom - MENU_EDGE_MARGIN,
          };

    const spaceBelow = bounds.bottom - tRect.bottom - MENU_TRIGGER_GAP;
    const spaceAbove = tRect.top - bounds.top - MENU_TRIGGER_GAP;
    const openUpward = spaceBelow < menuHeight && spaceAbove > spaceBelow;

    const rawTop = openUpward
      ? tRect.top - MENU_TRIGGER_GAP - menuHeight
      : tRect.bottom + MENU_TRIGGER_GAP;
    const viewportTop = Math.max(
      bounds.top,
      Math.min(rawTop, bounds.bottom - menuHeight)
    );

    const rawLeft =
      align === 'left' ? tRect.left : tRect.right - menuWidth;
    const viewportLeft = Math.max(
      bounds.left,
      Math.min(rawLeft, bounds.right - menuWidth)
    );

    // transform / will-change: transform 이 적용된 <dialog>는 position: fixed 의 containing block 이므로
    // 뷰포트 좌표를 host 패딩 박스 기준 상대 좌표로 보정해 overflow: hidden 클리핑을 원천 차단한다.
    let offsetLeft = 0;
    let offsetTop = 0;
    if (hRect !== null) {
      const hostStyle = window.getComputedStyle(host);
      const createsContainingBlock =
        (hostStyle.transform && hostStyle.transform !== 'none') ||
        hostStyle.willChange.includes('transform') ||
        (hostStyle.filter && hostStyle.filter !== 'none') ||
        (hostStyle.perspective && hostStyle.perspective !== 'none');
      if (createsContainingBlock) {
        offsetLeft = hRect.left + host.clientLeft;
        offsetTop = hRect.top + host.clientTop;
      }
    }

    setCoords({
      top: viewportTop - offsetTop,
      left: viewportLeft - offsetLeft,
      openUpward,
    });
  }, [align, items.length]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    computeCoords();
    const rafId = window.requestAnimationFrame(computeCoords);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, computeCoords]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onDialogCancel = (e: Event) => {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onScrollOrResize = (e: Event) => {
      const target = e.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const dialogEl =
      portalHost && portalHost.tagName === 'DIALOG' ? portalHost : null;

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    dialogEl?.addEventListener('cancel', onDialogCancel);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      dialogEl?.removeEventListener('cancel', onDialogCancel);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, portalHost]);

  if (items.length === 0) return null;

  const menuContent =
    open && portalHost
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            style={{
              position: 'fixed',
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              visibility: coords ? 'visible' : 'hidden',
              transformOrigin: coords?.openUpward
                ? align === 'left'
                  ? 'bottom left'
                  : 'bottom right'
                : align === 'left'
                ? 'top left'
                : 'top right',
            }}
            className="z-[90] max-h-[min(22rem,70dvh)] min-w-[176px] max-w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-white p-1.5 shadow-[0_12px_32px_rgba(25,31,40,0.16)]"
          >
            {items.map((item) => (
              <React.Fragment key={item.id}>
                {item.dividerBefore && (
                  <div
                    role="separator"
                    className="my-1 h-px bg-surface-recessed"
                  />
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    item.onClick();
                  }}
                  className={`flex min-h-[38px] w-full items-center gap-t2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold whitespace-nowrap touch-manipulation transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
                    item.tone === 'danger'
                      ? 'text-[#C81E2B] hover:bg-[#FFF0F1] active:bg-[#FFE4E6]'
                      : 'text-ink-secondary hover:bg-surface-canvas active:bg-line'
                  }`}
                >
                  {item.icon && (
                    <span
                      className={`inline-flex shrink-0 items-center ${
                        item.tone === 'danger' ? 'text-[#F04452]' : 'text-ink-muted'
                      }`}
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                  )}
                  <span>{item.label}</span>
                </button>
              </React.Fragment>
            ))}
          </div>,
          portalHost
        )
      : null;

  return (
    <div className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`ui-target-btn inline-flex items-center justify-center rounded-xl touch-manipulation select-none transition-colors duration-150 active:scale-[0.96] ${
          compact
            ? open
              ? 'h-8 w-8 bg-brand-soft text-brand-primary'
              : 'h-8 w-8 text-ink-muted hover:bg-surface-canvas hover:text-ink-primary'
            : open
            ? 'h-9 w-9 border border-[#BFD8FF] bg-brand-soft text-brand-primary'
            : 'h-9 w-9 border border-line bg-white text-ink-secondary hover:bg-surface-canvas hover:text-ink-primary'
        } ${buttonClassName}`}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {menuContent}
    </div>
  );
};
