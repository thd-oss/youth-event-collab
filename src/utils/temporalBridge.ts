/**
 * Location-agnostic calendar date & wall-clock time utilities powered by Temporal Plain types.
 * Uses native Temporal when supported, falling back conditionally to temporal-polyfill.
 */

type TemporalNamespace = typeof import('temporal-polyfill').Temporal;

declare global {
  // eslint-disable-next-line no-var
  var Temporal: TemporalNamespace | undefined;
}

const SEOUL_TIMEZONE = 'Asia/Seoul';
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export async function ensureTemporalReady(): Promise<void> {
  if (typeof globalThis.Temporal === 'undefined') {
    const mod = await import('temporal-polyfill');
    globalThis.Temporal = mod.Temporal;
  }
}

function getTemporal(): TemporalNamespace {
  const api = globalThis.Temporal;
  if (!api) {
    throw new Error('Temporal API is not initialized. Call ensureTemporalReady() before rendering.');
  }
  return api;
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  try {
    getTemporal().PlainDate.from(value);
    return true;
  } catch {
    return false;
  }
}

export function parsePlainDate(isoDate: string) {
  const safeIso = isValidIsoDate(isoDate) ? isoDate : todayPlainDateIso();
  return getTemporal().PlainDate.from(safeIso);
}

export function parsePlainTime(timeStr: string) {
  return getTemporal().PlainTime.from(timeStr);
}

export function todayPlainDateIso(): string {
  const api = getTemporal();
  try {
    return api.Now.plainDateISO(SEOUL_TIMEZONE).toString();
  } catch {
    return api.Now.plainDateISO().toString();
  }
}

export function addDaysIso(isoDate: string, days: number): string {
  const base = parsePlainDate(isoDate);
  return base.add({ days }).toString();
}

/** Returns (target - base) in whole calendar days without timezone drift */
export function diffCalendarDays(baseIso: string, targetIso: string): number {
  if (!isValidIsoDate(baseIso) || !isValidIsoDate(targetIso)) return 0;
  const base = parsePlainDate(baseIso);
  const target = parsePlainDate(targetIso);
  return base.until(target, { largestUnit: 'day' }).days;
}

export function compareIsoDates(a: string, b: string): number {
  const aValid = isValidIsoDate(a);
  const bValid = isValidIsoDate(b);
  if (!aValid || !bValid) {
    if (aValid === bValid) return 0;
    return aValid ? -1 : 1;
  }
  return getTemporal().PlainDate.compare(parsePlainDate(a), parsePlainDate(b));
}

export function formatKoreanShortDate(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '일정 미정';
  const d = parsePlainDate(isoDate);
  const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
  const dow = weekdays[d.dayOfWeek - 1] || '';
  return `${d.month}월 ${d.day}일 (${dow})`;
}

/** 단일 일정은 "3월 28일 (일)", 다일 일정은 "3월 22일 (월) ~ 3월 27일 (토)" 형식으로 반환. 유효하지 않으면 빈 문자열. */
export function formatKoreanDateRange(
  startDate?: string,
  endDate?: string
): string {
  if (!startDate || !isValidIsoDate(startDate)) return '';
  const s = formatKoreanShortDate(startDate);
  if (!endDate || endDate === startDate || !isValidIsoDate(endDate)) return s;
  return `${s} ~ ${formatKoreanShortDate(endDate)}`;
}

export function formatKoreanFullDate(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '일정 미정';
  const d = parsePlainDate(isoDate);
  const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
  const dow = weekdays[d.dayOfWeek - 1] || '';
  return `${d.year}.${String(d.month).padStart(2, '0')}.${String(d.day).padStart(2, '0')} (${dow})`;
}

export function formatDDayLabel(targetIso: string, referenceIso?: string): string {
  if (!isValidIsoDate(targetIso)) return '미정';
  const ref = referenceIso ?? todayPlainDateIso();
  if (!isValidIsoDate(ref)) return '미정';
  const diff = diffCalendarDays(ref, targetIso);
  if (diff === 0) return 'D-Day';
  if (diff > 0) return `D-${diff}`;
  return `D+${Math.abs(diff)}`;
}

export function formatRelativeOffset(offsetDays: number): string {
  if (offsetDays === 0) return 'D-Day';
  if (offsetDays < 0) return `D${offsetDays}`;
  return `D+${offsetDays}`;
}

export interface MonthCalendarCell {
  isoDate: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export function buildMonthCalendarGrid(year: number, month: number): MonthCalendarCell[] {
  const api = getTemporal();
  const firstDay = api.PlainDate.from({ year, month, day: 1, calendar: 'iso8601' });
  // Sunday-first grid: PlainDate.dayOfWeek is 1(Mon)..7(Sun), so Sun => 0, Mon => 1..Sat => 6
  const leadingBlankDays = firstDay.dayOfWeek % 7;
  const gridStart = firstDay.subtract({ days: leadingBlankDays });
  const today = todayPlainDateIso();

  const totalCells = leadingBlankDays + firstDay.daysInMonth > 35 ? 42 : 35;
  const cells: MonthCalendarCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const current = gridStart.add({ days: i });
    const iso = current.toString();
    cells.push({
      isoDate: iso,
      day: current.day,
      inCurrentMonth: current.month === month,
      isToday: iso === today,
    });
  }
  return cells;
}

export function getYearMonthOf(isoDate: string): { year: number; month: number } {
  const d = parsePlainDate(isoDate);
  return { year: d.year, month: d.month };
}

export function shiftYearMonth(
  year: number,
  month: number,
  deltaMonths: number
): { year: number; month: number } {
  const api = getTemporal();
  const ym = api.PlainYearMonth.from({ year, month, calendar: 'iso8601' });
  const next = ym.add({ months: deltaMonths });
  return { year: next.year, month: next.month };
}
