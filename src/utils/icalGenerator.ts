import { AppSnapshot, CalendarScope, EventItem, TaskItem } from '../types/domain';
import { addDaysIso } from './temporalBridge';
import { getTaskOwnerLabel, resolveTaskOwnerMembers } from './scheduleEngine';

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function toIcsDateValue(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function formatUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/** RFC 5545 규격 iCalendar(.ics) 문자열 생성 (VALARM 포함) */
export function generateIcsContent(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string,
  scope: CalendarScope
): string {
  const nowStamp = formatUtcStamp(new Date());
  const termEvents = snapshot.events.filter((e) => e.termId === termId);
  const eventMap = new Map(termEvents.map((e) => [e.id, e]));
  const myEventIds = new Set(
    snapshot.tfAssignments
      .filter((a) => a.memberId === memberId && eventMap.has(a.eventId))
      .map((a) => a.eventId)
  );

  const calNameMap: Record<CalendarScope, string> = {
    my_tasks: `${snapshot.workspace.name} - 내 담당 업무`,
    my_tfs: `${snapshot.workspace.name} - 내 소속 TF 전체`,
    all_events: `${snapshot.workspace.name} - 전체 행사 일정`,
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//YouthEventCollab//KR//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calNameMap[scope])}`,
    'X-WR-TIMEZONE:Asia/Seoul',
  ];

  const appendEventVEvent = (event: EventItem) => {
    const dtStart = toIcsDateValue(event.startDate);
    // All-day DTEND is exclusive in RFC 5545
    const dtEnd = toIcsDateValue(addDaysIso(event.endDate, 1));
    lines.push(
      'BEGIN:VEVENT',
      `UID:event-${event.id}@youth-event-collab`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${escapeIcsText(`[행사] ${event.title}`)}`,
      `DESCRIPTION:${escapeIcsText(event.description || '청년부 행사 일정')}`,
      ...(event.location ? [`LOCATION:${escapeIcsText(event.location)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcsText(`${event.title} 행사 하루 전입니다.`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  };

  const appendTaskVEvent = (task: TaskItem, event: EventItem) => {
    const dtStart = toIcsDateValue(task.dueDate);
    const dtEnd = toIcsDateValue(addDaysIso(task.dueDate, 1));
    const owner = getTaskOwnerLabel(snapshot, task);
    const handoffPrefix = task.requiresHandoff ? '[임원요청] ' : '';
    const statusLabel = task.status === 'DONE' ? '✅ ' : '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:task-${task.id}@youth-event-collab`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${escapeIcsText(`${statusLabel}${handoffPrefix}[${event.title}] ${task.title}`)}`,
      `DESCRIPTION:${escapeIcsText(`담당: ${owner.label}\n${task.description || ''}`)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcsText(`[${event.title}] ${task.title} 마감 1일 전`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:PT9H',
      `DESCRIPTION:${escapeIcsText(`[${event.title}] ${task.title} 마감 당일`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  };

  if (scope === 'all_events') {
    termEvents.forEach(appendEventVEvent);
  } else if (scope === 'my_tfs') {
    termEvents.filter((e) => myEventIds.has(e.id)).forEach(appendEventVEvent);
    snapshot.tasks
      .filter((t) => myEventIds.has(t.eventId) && eventMap.has(t.eventId))
      .forEach((t) => appendTaskVEvent(t, eventMap.get(t.eventId)!));
  } else {
    // my_tasks: 내가 담당자이거나, 내 상시 직책/TF 역할로 매핑된 모든 업무
    snapshot.tasks
      .filter((t) => eventMap.has(t.eventId))
      .filter((t) =>
        resolveTaskOwnerMembers(snapshot, termId, t).some((m) => m.id === memberId)
      )
      .forEach((t) => appendTaskVEvent(t, eventMap.get(t.eventId)!));
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadIcsFile(filename: string, icsContent: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** 단건 Google Calendar 웹 추가 링크 생성 */
export function buildGoogleCalendarUrl(params: {
  title: string;
  startDate: string;
  endDate?: string;
  details?: string;
  location?: string;
}): string {
  const start = toIcsDateValue(params.startDate);
  const end = toIcsDateValue(addDaysIso(params.endDate || params.startDate, 1));
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text: params.title,
    dates: `${start}/${end}`,
    details: params.details || '',
    location: params.location || '',
    ctz: 'Asia/Seoul',
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

export interface SubscriptionFeedUrlResult {
  url: string;
  isLiveServer: boolean;
  isLiveSubscription: boolean;
}

/**
 * Supabase Edge Function 기반 실시간 구독 URL 조립.
 * 서버리스(Google Direct) 및 미연결 환경에서는 가짜 placeholder URL 대신 빈 문자열을 반환한다.
 */
export function buildSubscriptionFeedUrl(
  icalToken: string,
  scope: CalendarScope
): SubscriptionFeedUrlResult {
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  if (supabaseUrl) {
    const base = supabaseUrl.replace(/\/$/, '');
    return {
      url: `${base}/functions/v1/ical-feed?token=${encodeURIComponent(icalToken)}&scope=${scope}`,
      isLiveServer: true,
      isLiveSubscription: true,
    };
  }
  return {
    url: '',
    isLiveServer: false,
    isLiveSubscription: false,
  };
}

/** 실시간 iCal 구독 URL 생성기 별칭 */
export const buildIcalFeedUrl = buildSubscriptionFeedUrl;
