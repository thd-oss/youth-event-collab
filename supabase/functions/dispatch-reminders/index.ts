// Supabase Edge Function: dispatch-reminders
// Supports two modes:
// 1. mode = 'manual': triggered immediately by TF leads/standing role members or Handoff transitions
// 2. mode = 'cron': invoked hourly by pg_cron to evaluate due-date notification rules in Asia/Seoul (KST)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface NotificationRule {
  id: string;
  taskId: string;
  triggerKind: string;
  offsetDays: number;
  sendTimeKst: string;
  recipientMode:
    | 'TASK_OWNER'
    | 'CUSTOM_STANDING_ROLE'
    | 'CUSTOM_MEMBERS'
    | 'TF_LEADS'
    | 'ALL_TF';
  customStandingRoleId?: string;
  customMemberIds?: string[];
  isEnabled: boolean;
}

interface TaskItem {
  id: string;
  eventId: string;
  title: string;
  dueDate: string;
  status: string;
  ownerKind: 'TF_ROLE' | 'STANDING_ROLE' | 'INDIVIDUAL';
  targetStandingRoleId?: string;
  targetTfRoleId?: string;
  assigneeMemberId?: string;
  assigneeMemberIds?: string[];
}

function getKstNowParts(): { dateIso: string; hourPadded: string } {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  return { dateIso: `${y}-${m}-${d}`, hourPadded: hh };
}

function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function resolveRecipients(
  snapshot: Record<string, any>,
  termId: string,
  task: TaskItem,
  rule: NotificationRule
): string[] {
  const ids = new Set<string>();
  const msrList: any[] = snapshot.memberStandingRoles || [];
  const tfList: any[] = snapshot.tfAssignments || [];
  const tfRoles: any[] = snapshot.tfRoles || [];

  const explicitAssigneeIds = Array.from(
    new Set([
      ...(Array.isArray(task.assigneeMemberIds) ? task.assigneeMemberIds : []),
      ...(task.assigneeMemberId ? [task.assigneeMemberId] : []),
    ])
  );

  if (rule.recipientMode === 'TASK_OWNER') {
    if (task.ownerKind === 'INDIVIDUAL') {
      explicitAssigneeIds.forEach((id) => ids.add(id));
    } else if (task.ownerKind === 'STANDING_ROLE') {
      if (task.targetStandingRoleId) {
        msrList
          .filter((x) => x.termId === termId && x.standingRoleId === task.targetStandingRoleId)
          .forEach((x) => ids.add(x.memberId));
      }
      explicitAssigneeIds.forEach((id) => ids.add(id));
    } else if (task.ownerKind === 'TF_ROLE') {
      if (task.targetTfRoleId) {
        tfList
          .filter((x) => x.eventId === task.eventId && x.tfRoleId === task.targetTfRoleId)
          .forEach((x) => ids.add(x.memberId));
      }
      explicitAssigneeIds.forEach((id) => ids.add(id));
    }
  } else if (rule.recipientMode === 'CUSTOM_MEMBERS') {
    (rule.customMemberIds || []).forEach((id) => ids.add(id));
  } else if (rule.recipientMode === 'CUSTOM_STANDING_ROLE' && rule.customStandingRoleId) {
    msrList
      .filter((x) => x.termId === termId && x.standingRoleId === rule.customStandingRoleId)
      .forEach((x) => ids.add(x.memberId));
  } else if (rule.recipientMode === 'TF_LEADS') {
    const leadIds = new Set(
      tfRoles
        .filter((r) => r.termId === termId && r.capabilities?.canManageEventTasks)
        .map((r) => r.id)
    );
    tfList
      .filter((x) => x.eventId === task.eventId && leadIds.has(x.tfRoleId))
      .forEach((x) => ids.add(x.memberId));
  } else if (rule.recipientMode === 'ALL_TF') {
    tfList
      .filter((x) => x.eventId === task.eventId)
      .forEach((x) => ids.add(x.memberId));
  }

  return Array.from(ids);
}

async function sendWebPushToMembers(
  supabase: any,
  memberIds: string[],
  payload: { title: string; body: string; tag: string }
): Promise<number> {
  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@youth.church';

  if (!vapidPublic || !vapidPrivate || memberIds.length === 0) return 0;

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const { data: subs } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .in('member_id', memberIds);

  let sent = 0;
  for (const sub of subs || []) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify(payload)
      );
      sent += 1;
    } catch (err: any) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', sub.id);
      }
    }
  }
  return sent;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json();

    if (body.mode === 'manual') {
      const {
        workspaceId,
        termId,
        eventId,
        taskId,
        recipientMemberIds,
        senderMemberId,
        kind,
        title,
        body: messageBody,
      } = body;

      const uniqueIds: string[] = Array.from(new Set(recipientMemberIds || []));
      const { data: snapRow } = await supabase
        .from('workspace_snapshots')
        .select('snapshot')
        .eq('workspace_id', workspaceId)
        .single();

      if (snapRow?.snapshot && uniqueIds.length > 0) {
        const nowIso = new Date().toISOString();
        const newLogs = uniqueIds.map((rid) => ({
          id: `nlog_${crypto.randomUUID().slice(0, 10)}`,
          workspaceId,
          termId,
          eventId,
          taskId,
          recipientMemberId: rid,
          senderMemberId,
          channel: 'IN_APP',
          kind: kind || 'MANUAL_REMINDER',
          title,
          body: messageBody,
          isRead: false,
          createdAt: nowIso,
        }));

        const nextSnapshot = {
          ...snapRow.snapshot,
          notificationLogs: [
            ...newLogs,
            ...(snapRow.snapshot.notificationLogs || []),
          ].slice(0, 200),
        };

        await supabase
          .from('workspace_snapshots')
          .update({ snapshot: nextSnapshot, updated_at: nowIso })
          .eq('workspace_id', workspaceId);
      }

      const pushSent = await sendWebPushToMembers(supabase, uniqueIds, {
        title,
        body: messageBody,
        tag: `manual-${eventId || 'general'}`,
      });

      return new Response(
        JSON.stringify({ ok: true, sentCount: uniqueIds.length, pushSent }),
        { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    // Scheduled Cron Mode (KST)
    const { dateIso: todayKst, hourPadded } = getKstNowParts();
    const { data: rows } = await supabase
      .from('workspace_snapshots')
      .select('workspace_id, snapshot');

    let totalDispatched = 0;

    for (const row of rows || []) {
      const snap = row.snapshot;
      if (!snap) continue;
      const eventsMap = new Map<string, any>(
        (snap.events || []).map((e: any) => [e.id, e])
      );
      const tasksMap = new Map<string, TaskItem>(
        (snap.tasks || []).map((t: TaskItem) => [t.id, t])
      );

      const newLogs: any[] = [];

      for (const rule of (snap.notificationRules || []) as NotificationRule[]) {
        if (!rule.isEnabled) continue;
        const ruleHour = (rule.sendTimeKst || '09:00').slice(0, 2);
        if (ruleHour !== hourPadded) continue;

        const task = tasksMap.get(rule.taskId);
        if (!task || task.status === 'DONE') continue;

        const targetDate = addDaysToIso(task.dueDate, rule.offsetDays);
        if (targetDate !== todayKst) continue;

        const event = eventsMap.get(task.eventId);
        if (!event) continue;

        const recipients = resolveRecipients(snap, event.termId, task, rule);
        const title = `[${event.title}] 준비 알림 (${task.dueDate})`;
        const msg =
          rule.offsetDays < 0
            ? `"${task.title}" 마감까지 ${Math.abs(rule.offsetDays)}일 남았습니다.`
            : rule.offsetDays === 0
            ? `오늘이 "${task.title}" 마감일입니다.`
            : `"${task.title}" 마감이 ${rule.offsetDays}일 지났습니다. 확인해 주세요.`;

        const eligibleRecipients: string[] = [];
        for (const memberId of recipients) {
          const idemKey = `${rule.id}:${todayKst}:${memberId}`;
          const { error: dedupErr } = await supabase
            .from('notification_dispatch_dedup')
            .insert({
              idempotency_key: idemKey,
              workspace_id: row.workspace_id,
            });
          if (!dedupErr) {
            eligibleRecipients.push(memberId);
            newLogs.push({
              id: `nlog_${crypto.randomUUID().slice(0, 10)}`,
              workspaceId: row.workspace_id,
              termId: event.termId,
              eventId: event.id,
              taskId: task.id,
              recipientMemberId: memberId,
              channel: 'WEB_PUSH',
              kind: 'AUTO_SCHEDULE',
              title,
              body: msg,
              isRead: false,
              createdAt: new Date().toISOString(),
            });
          }
        }

        if (eligibleRecipients.length > 0) {
          await sendWebPushToMembers(supabase, eligibleRecipients, {
            title,
            body: msg,
            tag: `rule-${rule.id}`,
          });
          totalDispatched += eligibleRecipients.length;
        }
      }

      if (newLogs.length > 0) {
        const nextSnap = {
          ...snap,
          notificationLogs: [...newLogs, ...(snap.notificationLogs || [])].slice(0, 200),
        };
        await supabase
          .from('workspace_snapshots')
          .update({ snapshot: nextSnap, updated_at: new Date().toISOString() })
          .eq('workspace_id', row.workspace_id);
      }
    }

    return new Response(
      JSON.stringify({ ok: true, todayKst, hourPadded, totalDispatched }),
      { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || 'Internal error' }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    );
  }
});
