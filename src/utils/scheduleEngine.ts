import {
  AppSnapshot,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventItem,
  EventTemplate,
  Member,
  NotificationRule,
  TaskItem,
} from '../types/domain';
import { addDaysIso, compareIsoDates, diffCalendarDays } from './temporalBridge';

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
  const detail = getEventDetailedSpan(snapshot, event);
  return { spanStart: detail.prepStart, spanEnd: detail.postEnd };
}

export interface DetailedEventSpan {
  eventId: string;
  /** 적용된 사전 준비기간 일수 (기본 30일) */
  prepLeadDays: number;
  /** 적용된 사후 정산기간 일수 (기본 7일) */
  postSettleDays: number;
  /** 준비 시작일 (행사 시작일 - 준비일수와 가장 이른 업무일 중 빠른 날) */
  prepStart: string;
  /** 본 행사 시작일 */
  eventStart: string;
  /** 본 행사 종료일 */
  eventEnd: string;
  /** 최종 종료·정산일 (행사 종료일 + 정산일수와 가장 늦은 업무일 중 늦은 날) */
  postEnd: string;
  /** 전체 공정 일수 (prepStart ~ postEnd 포함) */
  totalSpanDays: number;
  /** 사전 준비 구간 존재 여부 */
  hasPrepLead: boolean;
}

/**
 * 행사의 4단계 공정 시점(준비 시작 · 본 행사 시작 · 본 행사 종료 · 사후 정산 종료)을 계산한다.
 * - 기본 준비기간 30일(한 달), 사후 정산기간 7일(일주일)을 적용하되 사용자 지정값과 실제 업무 마감일을 모두 존중한다.
 */
export function getEventDetailedSpan(
  snapshot: AppSnapshot,
  event: EventItem
): DetailedEventSpan {
  const prepLeadDays =
    typeof event.prepLeadDays === 'number' && Number.isFinite(event.prepLeadDays) && event.prepLeadDays >= 0
      ? Math.round(event.prepLeadDays)
      : DEFAULT_EVENT_PREP_DAYS;
  const postSettleDays =
    typeof event.postSettleDays === 'number' && Number.isFinite(event.postSettleDays) && event.postSettleDays >= 0
      ? Math.round(event.postSettleDays)
      : DEFAULT_EVENT_POST_DAYS;

  const eventStart = event.startDate;
  const eventEnd =
    compareIsoDates(event.endDate, event.startDate) >= 0
      ? event.endDate
      : event.startDate;

  let prepStart = addDaysIso(eventStart, -prepLeadDays);
  let postEnd = addDaysIso(eventEnd, postSettleDays);

  const eventTasks = snapshot.tasks.filter((t) => t.eventId === event.id);
  eventTasks.forEach((t) => {
    if (compareIsoDates(t.dueDate, prepStart) < 0) {
      prepStart = t.dueDate;
    }
    if (compareIsoDates(t.dueDate, postEnd) > 0) {
      postEnd = t.dueDate;
    }
  });

  return {
    eventId: event.id,
    prepLeadDays,
    postSettleDays,
    prepStart,
    eventStart,
    eventEnd,
    postEnd,
    totalSpanDays: Math.max(1, diffCalendarDays(prepStart, postEnd) + 1),
    hasPrepLead: compareIsoDates(prepStart, eventStart) < 0,
  };
}

export interface ConcurrencyBucket {
  startIso: string;
  endIso: string;
  leftPercent: number;
  widthPercent: number;
  count: number;
  eventIds: string[];
}

export interface TimelineOverlapAnalysis {
  /** 각 행사별로 준비~종료 구간이 1일 이상 겹치는 다른 행사 ID 목록 */
  overlapsByEventId: Map<string, string[]>;
  /** 1건 이상 다른 행사와 구간이 겹치는 행사 수 */
  overlappingEventCount: number;
  /** 기간 내 동시 진행 최대 행사 수 */
  peakConcurrency: number;
  /** 상단 동시 진행 밀도 히트맵 버킷 */
  buckets: ConcurrencyBucket[];
}

/**
 * 복수 행사의 준비~종료 공정 구간을 대조해 중첩(동시 진행) 관계와 기간별 밀도 히트맵을 계산한다.
 */
export function computeTimelineOverlaps(
  spans: DetailedEventSpan[],
  rangeStartIso: string,
  rangeEndIso: string
): TimelineOverlapAnalysis {
  const overlapsByEventId = new Map<string, string[]>();
  spans.forEach((s) => overlapsByEventId.set(s.eventId, []));

  for (let i = 0; i < spans.length; i += 1) {
    for (let j = i + 1; j < spans.length; j += 1) {
      const a = spans[i];
      const b = spans[j];
      const intersects =
        compareIsoDates(a.prepStart, b.postEnd) <= 0 &&
        compareIsoDates(b.prepStart, a.postEnd) <= 0;
      if (intersects) {
        overlapsByEventId.get(a.eventId)?.push(b.eventId);
        overlapsByEventId.get(b.eventId)?.push(a.eventId);
      }
    }
  }

  let overlappingEventCount = 0;
  overlapsByEventId.forEach((list) => {
    if (list.length > 0) overlappingEventCount += 1;
  });

  const totalDays = Math.max(1, diffCalendarDays(rangeStartIso, rangeEndIso));
  const stepDays = totalDays > 220 ? 7 : totalDays > 95 ? 5 : 3;
  const buckets: ConcurrencyBucket[] = [];
  let peakConcurrency = 0;

  for (let offset = 0; offset < totalDays; offset += stepDays) {
    const endOffset = Math.min(totalDays, offset + stepDays);
    const bStart = addDaysIso(rangeStartIso, offset);
    const bEnd = addDaysIso(rangeStartIso, Math.max(offset, endOffset - 1));
    const activeIds = spans
      .filter(
        (s) =>
          compareIsoDates(s.prepStart, bEnd) <= 0 &&
          compareIsoDates(s.postEnd, bStart) >= 0
      )
      .map((s) => s.eventId);

    if (activeIds.length > peakConcurrency) {
      peakConcurrency = activeIds.length;
    }

    buckets.push({
      startIso: bStart,
      endIso: bEnd,
      leftPercent: (offset / totalDays) * 100,
      widthPercent: ((endOffset - offset) / totalDays) * 100,
      count: activeIds.length,
      eventIds: activeIds,
    });
  }

  return {
    overlapsByEventId,
    overlappingEventCount,
    peakConcurrency,
    buckets,
  };
}
