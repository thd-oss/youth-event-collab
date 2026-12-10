import {
  AppSnapshot,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventItem,
  EventTemplate,
  Member,
  NotificationRule,
  TaskChecklistItem,
  TaskItem,
  TaskStatus,
} from '../types/domain';
import { addDaysIso, compareIsoDates, diffCalendarDays } from './temporalBridge';
import {
  getAssignmentRoleLabel,
  getPrimaryTfContactStandingRole,
  isAssignmentTfLead,
} from './permissions';

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * 업무에 직접 지정된 담당 회원 ID 목록을 정규화 반환한다.
 * - 신규 배열 필드(assigneeMemberIds)와 레거시 단수 필드(assigneeMemberId)를 무손실 통합한다.
 */
export function getTaskExplicitAssigneeIds(
  task: Pick<TaskItem, 'assigneeMemberId' | 'assigneeMemberIds'>
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (id?: string) => {
    const clean = id?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ids.push(clean);
  };
  if (Array.isArray(task.assigneeMemberIds)) {
    task.assigneeMemberIds.forEach(push);
  }
  push(task.assigneeMemberId);
  return ids;
}

/** 현재 회기의 대표 소통 창구(회장) 보유 회원 ID 목록 */
export function getPrimaryContactMemberIds(
  snapshot: AppSnapshot,
  termId: string
): string[] {
  const primaryRole = getPrimaryTfContactStandingRole(snapshot, termId);
  if (!primaryRole) return [];
  const validIds = new Set(snapshot.members.map((m) => m.id));
  return Array.from(
    new Set(
      snapshot.memberStandingRoles
        .filter(
          (msr) =>
            msr.termId === termId &&
            msr.standingRoleId === primaryRole.id &&
            validIds.has(msr.memberId)
        )
        .map((msr) => msr.memberId)
    )
  );
}

/**
 * 특정 행사의 실제 담당 멤버 회원 ID 목록 (단일 SSOT: tfAssignments).
 */
export function getEventOwnerMemberIds(
  snapshot: AppSnapshot,
  _termId: string,
  eventId: string
): string[] {
  const event = snapshot.events.find((e) => e.id === eventId);
  if (!event) return [];
  const validIds = new Set(snapshot.members.map((m) => m.id));

  return Array.from(
    new Set(
      snapshot.tfAssignments
        .filter((a) => a.eventId === eventId && validIds.has(a.memberId))
        .map((a) => a.memberId)
    )
  );
}

/**
 * 행사 내부(업무 담당자·체크리스트 담당자·알림 수신 대상)에서 선택 가능한 후보 회원 ID 목록.
 * - 기본 범위: 해당 행사 담당자(TF 멤버 또는 주관 임원) + 회장(목양팀·대외 소통 대표 창구)로 제한.
 */
export function getEventScopedCandidateMemberIds(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string
): {
  candidateIds: string[];
  eventOwnerIds: string[];
  presidentIds: string[];
} {
  const eventOwnerIds = getEventOwnerMemberIds(snapshot, termId, eventId);
  const presidentIds = getPrimaryContactMemberIds(snapshot, termId);
  const candidateIds = Array.from(new Set([...eventOwnerIds, ...presidentIds]));
  return { candidateIds, eventOwnerIds, presidentIds };
}

/** 업무의 역할 슬롯(상시 직책/TF 역할/개인) 및 공동 담당 회원을 현재 회기 기준 실제 멤버 목록으로 동적 해석 */
export function resolveTaskOwnerMembers(
  snapshot: AppSnapshot,
  termId: string,
  task: Pick<
    TaskItem,
    | 'eventId'
    | 'ownerKind'
    | 'targetTfRoleId'
    | 'targetStandingRoleId'
    | 'assigneeMemberId'
    | 'assigneeMemberIds'
  >
): Member[] {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));
  const ids = new Set<string>();
  const explicitIds = getTaskExplicitAssigneeIds(task);

  if (task.ownerKind === 'INDIVIDUAL') {
    explicitIds.forEach((id) => ids.add(id));
  } else if (task.ownerKind === 'STANDING_ROLE') {
    if (task.targetStandingRoleId) {
      snapshot.memberStandingRoles
        .filter(
          (msr) =>
            msr.termId === termId &&
            msr.standingRoleId === task.targetStandingRoleId
        )
        .forEach((msr) => ids.add(msr.memberId));
    }
    // 역할 외에 추가로 공동 지정된 회원이 있으면 합집합에 포함
    explicitIds.forEach((id) => ids.add(id));
  } else if (task.ownerKind === 'TF_ROLE') {
    if (task.targetTfRoleId) {
      snapshot.tfAssignments
        .filter(
          (a) => a.eventId === task.eventId && a.tfRoleId === task.targetTfRoleId
        )
        .forEach((a) => ids.add(a.memberId));
    }
    // TF 역할 외에 추가로 공동 지정된 회원이 있으면 합집합에 포함
    explicitIds.forEach((id) => ids.add(id));
  }

  return Array.from(ids)
    .map((id) => memberMap.get(id))
    .filter((m): m is Member => Boolean(m));
}

/** 업무 담당자 + 하위 체크리스트 개별 담당자 전체 합집합을 실제 멤버 목록으로 해석 */
export function resolveTaskAndChecklistOwnerMembers(
  snapshot: AppSnapshot,
  termId: string,
  task: Pick<
    TaskItem,
    | 'eventId'
    | 'ownerKind'
    | 'targetTfRoleId'
    | 'targetStandingRoleId'
    | 'assigneeMemberId'
    | 'assigneeMemberIds'
    | 'checklist'
  >
): Member[] {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));
  const ids = new Set<string>(
    resolveTaskOwnerMembers(snapshot, termId, task).map((m) => m.id)
  );
  (task.checklist || []).forEach((item) => {
    (item.assigneeMemberIds || []).forEach((id) => {
      if (id) ids.add(id);
    });
  });
  return Array.from(ids)
    .map((id) => memberMap.get(id))
    .filter((m): m is Member => Boolean(m));
}

/** 알림 규칙의 recipientMode를 실제 수신자 Member[]로 해석 */
export function resolveRuleRecipients(
  snapshot: AppSnapshot,
  termId: string,
  task: TaskItem,
  rule: Pick<
    NotificationRule,
    'recipientMode' | 'customStandingRoleId' | 'customMemberIds'
  >
): Member[] {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));

  if (rule.recipientMode === 'TASK_OWNER') {
    return resolveTaskAndChecklistOwnerMembers(snapshot, termId, task);
  }

  if (rule.recipientMode === 'CUSTOM_MEMBERS') {
    const ids = Array.isArray(rule.customMemberIds) ? rule.customMemberIds : [];
    return Array.from(new Set(ids))
      .map((id) => memberMap.get(id))
      .filter((m): m is Member => Boolean(m));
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
    const ids = snapshot.tfAssignments
      .filter((a) => a.eventId === task.eventId && isAssignmentTfLead(snapshot, a))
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
  if (task.ownerKind === 'STANDING_ROLE') {
    const role = task.targetStandingRoleId
      ? snapshot.standingRoles.find((r) => r.id === task.targetStandingRoleId)
      : undefined;
    return {
      label: role ? `${role.name}` : '임원',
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
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));
  const assignedMembers = getTaskExplicitAssigneeIds(task)
    .map((id) => memberMap.get(id))
    .filter((m): m is Member => Boolean(m));

  if (assignedMembers.length === 0) {
    return {
      label: '담당자 미정',
      badgeType: 'member',
      colorToken: 'slate',
    };
  }
  const primary = assignedMembers[0];
  return {
    label:
      assignedMembers.length === 1
        ? primary.name
        : `${primary.name} 외 ${assignedMembers.length - 1}명`,
    badgeType: 'member',
    colorToken: primary.avatarColor || 'slate',
  };
}

/**
 * 업무 마감일이 행사 시작일 변동과 연동되도록 명시적으로 설정되었는지 판별한다.
 * - dueDateMode 미지정(구버전 레거시 데이터)은 개별 독립 마감일(false)로 안전하게 해석한다.
 */
export function isTaskDateLinkedToEvent(
  task: Pick<TaskItem, 'dueDateMode' | 'offsetDaysFromEvent'>
): boolean {
  return (
    task.dueDateMode === 'LINKED_TO_EVENT' && task.offsetDaysFromEvent !== null
  );
}

/**
 * 업무 마감일 저장 시 독립(FIXED) / 행사 일정 연동(LINKED_TO_EVENT) 필드를 일관되게 계산한다.
 */
export function resolveTaskDueDateFields(
  eventStartDate: string,
  dueDate: string,
  linkToEvent: boolean
): Pick<
  TaskItem,
  'dueDate' | 'dueDateMode' | 'offsetDaysFromEvent' | 'isDatePinned'
> {
  if (linkToEvent) {
    return {
      dueDate,
      dueDateMode: 'LINKED_TO_EVENT',
      offsetDaysFromEvent: diffCalendarDays(eventStartDate, dueDate),
      isDatePinned: false,
    };
  }
  return {
    dueDate,
    dueDateMode: 'FIXED',
    offsetDaysFromEvent: null,
    isDatePinned: true,
  };
}

/** 행사 D-Day 변경 시 '행사 일정과 연동'으로 설정된 하위 업무 마감일만 Cascade 재계산 */
export function cascadeRecalculateTaskDates(
  tasks: TaskItem[],
  eventId: string,
  newEventStartDate: string
): TaskItem[] {
  const nowIso = new Date().toISOString();
  return tasks.map((task) => {
    if (task.eventId !== eventId) return task;
    if (!isTaskDateLinkedToEvent(task) || task.offsetDaysFromEvent === null) {
      return task;
    }
    return {
      ...task,
      dueDate: addDaysIso(newEventStartDate, task.offsetDaysFromEvent),
      updatedAt: nowIso,
    };
  });
}

/** 행사 템플릿(플레이북)으로부터 업무 + 기본 알림 규칙 일괄 인스턴스화 (템플릿 업무는 기본 행사 일정 연동) */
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
      dueDateMode: 'LINKED_TO_EVENT',
      offsetDaysFromEvent: tpl.offsetDaysFromEvent,
      dueDate,
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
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
): Array<{
  event: EventItem;
  tfRoleId: string;
  roleLabel: string;
  isTfLead: boolean;
  assignmentId: string;
}> {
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
      roleLabel: getAssignmentRoleLabel(snapshot, a),
      isTfLead: isAssignmentTfLead(snapshot, a),
      assignmentId: a.id,
    }))
    .sort((a, b) => compareIsoDates(a.event.startDate, b.event.startDate));
}

export interface TaskProgress {
  checklistTotal: number;
  checklistDone: number;
  checklistPending: number;
  /** 0 ~ 1 */
  ratio: number;
  /** 0 ~ 100 */
  percent: number;
}

export interface ProgressSummary {
  total: number;
  done: number;
  percent: number;
  checklistTotal: number;
  checklistDone: number;
  /** 체크리스트 항목이 1개 이상일 때 체크리스트 기준 0~100%, 없으면 null */
  checklistPercent: number | null;
}

/**
 * 단일 스텝(업무)의 진행률 계산.
 * - 스텝이 DONE이면 100%
 * - 미완료 상태에서 하위 체크리스트가 있으면 체크 완료 비율(0~100%) 반영
 */
export function getTaskProgress(
  task: Pick<TaskItem, 'status' | 'checklist'>
): TaskProgress {
  const checklist = Array.isArray(task.checklist) ? task.checklist : [];
  const checklistTotal = checklist.length;
  const checklistDone = checklist.filter((c) => c.done).length;
  const checklistPending = checklistTotal - checklistDone;

  const ratio =
    task.status === 'DONE'
      ? 1
      : checklistTotal > 0
      ? checklistDone / checklistTotal
      : 0;

  return {
    checklistTotal,
    checklistDone,
    checklistPending,
    ratio,
    percent: Math.round(ratio * 100),
  };
}

/**
 * 스텝 목록(단계 또는 행사 단위)의 통합 진행률 계산.
 * - 각 스텝의 체크리스트 부분 진행률(0~1)을 평균해 0~100% 산출
 */
export function getTasksProgress(
  tasks: Array<Pick<TaskItem, 'status' | 'checklist'>>
): ProgressSummary {
  const total = tasks.length;
  let done = 0;
  let ratioSum = 0;
  let checklistTotal = 0;
  let checklistDone = 0;

  for (const task of tasks) {
    if (task.status === 'DONE') done += 1;
    const progress = getTaskProgress(task);
    ratioSum += progress.ratio;
    checklistTotal += progress.checklistTotal;
    checklistDone += progress.checklistDone;
  }

  return {
    total,
    done,
    percent: total === 0 ? 0 : Math.round((ratioSum / total) * 100),
    checklistTotal,
    checklistDone,
    checklistPercent:
      checklistTotal === 0
        ? null
        : Math.round((checklistDone / checklistTotal) * 100),
  };
}

/**
 * 체크리스트 변경 시 스텝 진행 상태를 일관되게 동기화하는 순수 도메인 함수.
 * - 전부 체크: DONE / 일부 체크: IN_PROGRESS / 전부 해제: TODO(BLOCKED는 유지)
 */
export function applyTaskChecklistUpdate(
  task: TaskItem,
  nextChecklist: TaskChecklistItem[],
  updatedAt: string = new Date().toISOString()
): TaskItem {
  let nextStatus: TaskStatus = task.status;
  if (nextChecklist.length > 0) {
    const doneCount = nextChecklist.filter((c) => c.done).length;
    if (doneCount === nextChecklist.length) {
      nextStatus = 'DONE';
    } else if (doneCount > 0) {
      nextStatus = 'IN_PROGRESS';
    } else if (task.status === 'DONE' || task.status === 'IN_PROGRESS') {
      nextStatus = 'TODO';
    }
  }

  return {
    ...task,
    checklist: nextChecklist,
    status: nextStatus,
    updatedAt,
  };
}

/**
 * 작업실 기본 진입 행사 결정(SSOT).
 * 1) 오늘 기준 다가오는/진행 중인 행사 중 스텝이 등록된 가장 가까운 행사
 * 2) 다가오는/진행 중인 가장 가까운 행사
 * 3) 스텝이 등록된 가장 최근 행사
 * 4) 가장 최근 행사
 */
export function pickDefaultWorkspaceEvent(
  sortedTermEvents: EventItem[],
  tasks: Array<Pick<TaskItem, 'eventId'>>,
  todayIso: string
): EventItem | null {
  if (sortedTermEvents.length === 0) return null;

  const eventIdsWithTasks = new Set(tasks.map((t) => t.eventId));
  const upcoming = sortedTermEvents.filter(
    (e) => compareIsoDates(e.endDate || e.startDate, todayIso) >= 0
  );

  const upcomingWithTasks = upcoming.find((e) => eventIdsWithTasks.has(e.id));
  if (upcomingWithTasks) return upcomingWithTasks;
  if (upcoming.length > 0) return upcoming[0];

  for (let i = sortedTermEvents.length - 1; i >= 0; i -= 1) {
    if (eventIdsWithTasks.has(sortedTermEvents[i].id)) {
      return sortedTermEvents[i];
    }
  }
  return sortedTermEvents[sortedTermEvents.length - 1];
}

/** 행사 진척률 계산 (체크리스트 부분 진행률 가중 반영, 0 ~ 100) */
export function getEventProgress(
  snapshot: AppSnapshot,
  eventId: string
): ProgressSummary {
  const eventTasks = snapshot.tasks.filter((t) => t.eventId === eventId);
  return getTasksProgress(eventTasks);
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

export type EventActiveStage = 'PREP' | 'LIVE' | 'SETTLE' | 'UPCOMING' | 'DONE';

export interface EventActiveStageInfo {
  stage: EventActiveStage;
  isInProgress: boolean;
  shortLabel: string;
}

export const EVENT_ACTIVE_STAGE_META: Record<
  EventActiveStage,
  { shortLabel: string; isInProgress: boolean }
> = {
  PREP: { shortLabel: '준비 중', isInProgress: true },
  LIVE: { shortLabel: '진행 중', isInProgress: true },
  SETTLE: { shortLabel: '정산 중', isInProgress: true },
  UPCOMING: { shortLabel: '예정', isInProgress: false },
  DONE: { shortLabel: '완료', isInProgress: false },
};

/**
 * 기준일(todayIso)을 기준으로 행사의 현재 공정 상태(준비 중 · 진행 중 · 정산 중 · 예정 · 완료)를 판별한다.
 */
export function getEventActiveStage(
  span: DetailedEventSpan,
  event: EventItem,
  todayIso: string
): EventActiveStageInfo {
  if (event.status === 'COMPLETED' || event.status === 'ARCHIVED') {
    return { stage: 'DONE', ...EVENT_ACTIVE_STAGE_META.DONE };
  }
  if (compareIsoDates(todayIso, span.prepStart) < 0) {
    return { stage: 'UPCOMING', ...EVENT_ACTIVE_STAGE_META.UPCOMING };
  }
  if (compareIsoDates(todayIso, span.eventStart) < 0) {
    return { stage: 'PREP', ...EVENT_ACTIVE_STAGE_META.PREP };
  }
  if (compareIsoDates(todayIso, span.eventEnd) <= 0) {
    return { stage: 'LIVE', ...EVENT_ACTIVE_STAGE_META.LIVE };
  }
  if (compareIsoDates(todayIso, span.postEnd) <= 0) {
    return { stage: 'SETTLE', ...EVENT_ACTIVE_STAGE_META.SETTLE };
  }
  return { stage: 'DONE', ...EVENT_ACTIVE_STAGE_META.DONE };
}
