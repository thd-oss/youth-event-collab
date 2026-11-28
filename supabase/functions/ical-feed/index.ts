// Supabase Edge Function: ical-feed
// GET /functions/v1/ical-feed?token=<member.ical_token>&scope=my_tasks|my_tfs|all_events
// Serves live RFC 5545 iCalendar (.ics) feeds with VALARM reminders for Google/Apple Calendar subscription.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

function escapeIcs(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function addOneDayCompact(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return (
    `${next.getUTCFullYear()}` +
    `${String(next.getUTCMonth() + 1).padStart(2, '0')}` +
    `${String(next.getUTCDate()).padStart(2, '0')}`
  );
}

function formatUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function isMemberOwnerOfTask(
  snapshot: Record<string, any>,
  termId: string,
  task: Record<string, any>,
  memberId: string
): boolean {
  if (task.ownerKind === 'INDIVIDUAL') {
    return task.assigneeMemberId === memberId;
  }
  if (task.ownerKind === 'STANDING_ROLE' && task.targetStandingRoleId) {
    return (snapshot.memberStandingRoles || []).some(
      (msr: any) =>
        msr.termId === termId &&
        msr.memberId === memberId &&
        msr.standingRoleId === task.targetStandingRoleId
    );
  }
  if (task.ownerKind === 'TF_ROLE' && task.targetTfRoleId) {
    return (snapshot.tfAssignments || []).some(
      (a: any) =>
        a.eventId === task.eventId &&
        a.memberId === memberId &&
        a.tfRoleId === task.targetTfRoleId
    );
  }
  return false;
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const token = url.searchParams.get('token')?.trim();
  const scope = (url.searchParams.get('scope') || 'my_tasks') as
    | 'my_tasks'
    | 'my_tfs'
    | 'all_events';

  if (!token) {
    return new Response('Missing token', { status: 400 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const { data: member } = await supabase
    .from('members')
    .select('id, workspace_id, name')
    .eq('ical_token', token)
    .maybeSingle();

  if (!member) {
    return new Response('Invalid calendar token', { status: 404 });
  }

  const { data: snapRow } = await supabase
    .from('workspace_snapshots')
    .select('snapshot')
    .eq('workspace_id', member.workspace_id)
    .maybeSingle();

  if (!snapRow?.snapshot) {
    return new Response('Workspace snapshot not found', { status: 404 });
  }

  const snapshot = snapRow.snapshot;
  const activeTerm =
    (snapshot.terms || []).find((t: any) => t.isActive) || (snapshot.terms || [])[0];
  const termId = activeTerm?.id || '';
  const termEvents: any[] = (snapshot.events || []).filter(
    (e: any) => !termId || e.termId === termId
  );
  const eventMap = new Map(termEvents.map((e) => [e.id, e]));
  const myEventIds = new Set(
    (snapshot.tfAssignments || [])
      .filter((a: any) => a.memberId === member.id && eventMap.has(a.eventId))
      .map((a: any) => a.eventId)
  );

  const nowStamp = formatUtcStamp(new Date());
  const scopeTitle =
    scope === 'all_events'
      ? '전체 행사 일정'
      : scope === 'my_tfs'
      ? '내 소속 TF 전체'
      : '내 담당 업무';

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//YouthEventCollab//KR//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(`${snapshot.workspace?.name || '청년부TF'} - ${scopeTitle}`)}`,
    'X-WR-TIMEZONE:Asia/Seoul',
  ];

  const pushEvent = (evt: any) => {
    lines.push(
      'BEGIN:VEVENT',
      `UID:event-${evt.id}@youth-event-collab`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${String(evt.startDate).replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${addOneDayCompact(evt.endDate || evt.startDate)}`,
      `SUMMARY:${escapeIcs(`[행사] ${evt.title}`)}`,
      `DESCRIPTION:${escapeIcs(evt.description || '')}`,
      ...(evt.location ? [`LOCATION:${escapeIcs(evt.location)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcs(`${evt.title} 하루 전입니다.`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  };

  const pushTask = (task: any, evt: any) => {
    const prefix = task.requiresHandoff ? '[임원요청] ' : '';
    const doneMark = task.status === 'DONE' ? '✅ ' : '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:task-${task.id}@youth-event-collab`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${String(task.dueDate).replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${addOneDayCompact(task.dueDate)}`,
      `SUMMARY:${escapeIcs(`${doneMark}${prefix}[${evt.title}] ${task.title}`)}`,
      `DESCRIPTION:${escapeIcs(task.description || '')}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcs(`[${evt.title}] ${task.title} 마감 1일 전`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  };

  if (scope === 'all_events') {
    termEvents.forEach(pushEvent);
  } else if (scope === 'my_tfs') {
    termEvents.filter((e) => myEventIds.has(e.id)).forEach(pushEvent);
    (snapshot.tasks || [])
      .filter((t: any) => myEventIds.has(t.eventId) && eventMap.has(t.eventId))
      .forEach((t: any) => pushTask(t, eventMap.get(t.eventId)));
  } else {
    (snapshot.tasks || [])
      .filter((t: any) => eventMap.has(t.eventId))
      .filter((t: any) => isMemberOwnerOfTask(snapshot, termId, t, member.id))
      .forEach((t: any) => pushTask(t, eventMap.get(t.eventId)));
  }

  lines.push('END:VCALENDAR');

  return new Response(`${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
});
