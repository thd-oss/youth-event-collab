import {
  AppSnapshot,
  EventItem,
  EventTemplate,
  Member,
  NotificationRule,
  TaskItem,
} from '../types/domain';
import { addDaysIso, compareIsoDates } from './temporalBridge';

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 11)}`;
}

/** 업무의 역할 슬롯(상시 직책/TF 역할/개인)을 현재 회기 기준 실제 멤버 목록으로 동적 해석 */
export function resolveTaskOwnerMembers(
  snapshot: AppSnapshot,
  termId: string,
  task: TaskItem
): Member[] {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));
  const ids = new Set<string>();

  if (task.ownerKind === 'INDIVIDUAL' && task.assigneeMemberId) {
    ids.add(task.assigneeMemberId);
  } else if (task.ownerKind === 'STANDING_ROLE' && task.targetStandingRoleId) {
    snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId && msr.standingRoleId === task.targetStandingRoleId
      )
      .forEach((msr) => ids.add(msr.memberId));
  } else if (task.ownerKind === 'TF_ROLE' && task.targetTfRoleId) {
    snapshot.tfAssignments
      .filter(
        (a) => a.eventId === task.eventId && a.tfRoleId === task.targetTfRoleId
      )
      .forEach((a) => ids.add(a.memberId));
  }

  return Array.from(ids)
    .map((id) => memberMap.get(id))
    .filter((m): m is Member => Boolean(m));
}

/** 알림 규칙의 recipientMode를 실제 수신자 Member[]로 해석 */
export function resolveRuleRecipients(
  snapshot: AppSnapshot,
  termId: string,
  task: TaskItem,
  rule: Pick<NotificationRule, 'recipientMode' | 'customStandingRoleId'>
): Member[] {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));

  if (rule.recipientMode === 'TASK_OWNER') {
    return resolveTaskOwnerMembers(snapshot, termId, task);
  }

  if (rule.recipientMode === 'CUSTOM_STANDING_ROLE' && rule.customStandingRoleId) {
    const ids = snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId &&
          msr.standingRoleId === rule.customStandingRoleId
      )
      .map((msr) => msr.memberId);
    return Array.from(new Set(ids))
      .map((id) => memberMap.get(id))
      .filter((m): m is Member => Boolean(m));
  }

  if (rule.recipientMode === 'TF_LEADS') {
    const leadRoleIds = new Set(
      snapshot.tfRoles
        .filter((r) => r.termId === termId && r.capabilities.canManageEventTasks)
        .map((r) => r.id)
    );
    const ids = snapshot.tfAssignments
      .filter((a) => a.eventId === task.eventId && leadRoleIds.has(a.tfRoleId))
      .map((a) => a.memberId);
    return Array.from(new Set(ids))
      .map((id) => memberMap.get(id))
      .filter((m): m is Member => Boolean(m));
  }

  if (rule.recipientMode === 'ALL_TF') {
    const ids = snapshot.tfAssignments
      .filter((a) => a.eventId === task.eventId)
      .map((a) => a.memberId);
    return Array.from(new Set(ids))
      .map((id) => memberMap.get(id))
      .filter((m): m is Member => Boolean(m));
  }

  return [];
}

/** 업무의 표시용 역할/담당자 라벨 반환 */
export function getTaskOwnerLabel(
  snapshot: AppSnapshot,
  task: TaskItem
): { label: string; badgeType: 'standing' | 'tf' | 'member'; colorToken: string } {
  if (task.ownerKind === 'STANDING_ROLE' && task.targetStandingRoleId) {
    const role = snapshot.standingRoles.find(
      (r) => r.id === task.targetStandingRoleId
    );
    return {
      label: role ? `${role.name}` : '미지정 직책',
      badgeType: 'standing',
      colorToken: role?.colorToken || 'slate',
    };
  }
  if (task.ownerKind === 'TF_ROLE' && task.targetTfRoleId) {
    const role = snapshot.tfRoles.find((r) => r.id === task.targetTfRoleId);
    return {
      label: role ? `TF · ${role.name}` : '미지정 TF 역할',
      badgeType: 'tf',
      colorToken: role?.colorToken || 'blue',
    };
  }
  const member = snapshot.members.find((m) => m.id === task.assigneeMemberId);
  return {
    label: member ? member.name : '담당자 미정',
    badgeType: 'member',
    colorToken: member?.avatarColor || 'slate',
  };
}

/** 행사 D-Day 변경 시 핀 고정되지 않은 하위 업무 날짜 일괄 Cascade 재계산 */
export function cascadeRecalculateTaskDates(
  tasks: TaskItem[],
  eventId: string,
  newEventStartDate: string
): TaskItem[] {
  const nowIso = new Date().toISOString();
  return tasks.map((task) => {
    if (task.eventId !== eventId) return task;
    if (task.isDatePinned || task.offsetDaysFromEvent === null) return task;
    return {
      ...task,
      dueDate: addDaysIso(newEventStartDate, task.offsetDaysFromEvent),
      updatedAt: nowIso,
    };
  });
}

/** 행사 템플릿(플레이북)으로부터 업무 + 기본 알림 규칙 일괄 인스턴스화 */
export function instantiateFromTemplate(
  event: EventItem,
  template: EventTemplate,
  fallbackPhaseId: string
): { tasks: TaskItem[]; rules: NotificationRule[] } {
  const nowIso = new Date().toISOString();
  const tasks: TaskItem[] = [];
  const rules: NotificationRule[] = [];

  template.tasks.forEach((tpl, idx) => {
    const taskId = createId('task');
    const dueDate = addDaysIso(event.startDate, tpl.offsetDaysFromEvent);
    const task: TaskItem = {
      id: taskId,
      eventId: event.id,
      phaseId: tpl.phaseId || fallbackPhaseId,
      title: tpl.title,
      description: tpl.description,
      ownerKind: tpl.ownerKind,
      targetStandingRoleId:
        tpl.ownerKind === 'STANDING_ROLE' ? tpl.targetStandingRoleId : undefined,
      targetTfRoleId:
        tpl.ownerKind === 'TF_ROLE' ? tpl.targetTfRoleId : undefined,
      offsetDaysFromEvent: tpl.offsetDaysFromEvent,
      dueDate,
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: tpl.requiresHandoff,
      handoffStatus: tpl.requiresHandoff ? 'DRAFT' : 'NONE',
      checklist: tpl.defaultChecklist.map((text) => ({
        id: createId('chk'),
        text,
        done: false,
      })),
      attachments: [],
      sortOrder: idx + 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tasks.push(task);

    tpl.defaultRules.forEach((r) => {
      rules.push({
        id: createId('nrule'),
        taskId,
        triggerKind: r.triggerKind,
        offsetDays: r.offsetDays,
        sendTimeKst: r.sendTimeKst,
        recipientMode: r.recipientMode,
        customStandingRoleId: r.customStandingRoleId,
        isEnabled: true,
      });
    });
  });

  return { tasks, rules };
}

/** 특정 회기에서 멤버가 참여 중인 TF 행사 목록 (권장 수는 소프트 안내 전용) */
export function getMemberTermTfEvents(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): Array<{ event: EventItem; tfRoleId: string; assignmentId: string }> {
  const termEventMap = new Map(
    snapshot.events
      .filter((e) => e.termId === termId)
      .map((e) => [e.id, e])
  );
  return snapshot.tfAssignments
    .filter((a) => a.memberId === memberId && termEventMap.has(a.eventId))
    .map((a) => ({
      event: termEventMap.get(a.eventId)!,
      tfRoleId: a.tfRoleId,
      assignmentId: a.id,
    }))
    .sort((a, b) => compareIsoDates(a.event.startDate, b.event.startDate));
}

/** 행사 진척률 계산 (0 ~ 100) */
export function getEventProgress(snapshot: AppSnapshot, eventId: string): {
  total: number;
  done: number;
  percent: number;
} {
  const eventTasks = snapshot.tasks.filter((t) => t.eventId === eventId);
  const done = eventTasks.filter((t) => t.status === 'DONE').length;
  const total = eventTasks.length;
  return {
    total,
    done,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

/** 행사의 준비 타임라인 바 범위(가장 이른 업무일 ~ 행사 종료일/최종 정산일) 계산 */
export function getEventTimelineSpan(
  snapshot: AppSnapshot,
  event: EventItem
): { spanStart: string; spanEnd: string } {
  const eventTasks = snapshot.tasks.filter((t) => t.eventId === event.id);
  let spanStart = event.startDate;
  let spanEnd = event.endDate;

  eventTasks.forEach((t) => {
    if (compareIsoDates(t.dueDate, spanStart) < 0) {
      spanStart = t.dueDate;
    }
    if (compareIsoDates(t.dueDate, spanEnd) > 0) {
      spanEnd = t.dueDate;
    }
  });

  return { spanStart, spanEnd };
}
