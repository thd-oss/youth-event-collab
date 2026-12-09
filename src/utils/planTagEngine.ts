import {
  AppSnapshot,
  ColorToken,
  EventCategory,
  EventItem,
  TfAssignment,
} from '../types/domain';
import { getYearMonthOf } from './temporalBridge';
import {
  getAssignmentRoleLabel,
  getMemberEffectiveCapabilities,
  isAssignmentTfLead,
} from './permissions';

export type EventTagKind =
  | 'tf_lead'
  | 'tf_member'
  | 'tf_status'
  | 'custom';

export interface GeneratedEventTag {
  id: string;
  label: string;
  plainText: string;
  kind: EventTagKind;
  colorToken: ColorToken;
  memberId?: string;
  roleId?: string;
  isAuto: boolean;
}

export const EVENT_CATEGORY_META: Record<
  EventCategory,
  { label: string; colorToken: ColorToken }
> = {
  WORSHIP: { label: '예배·찬양', colorToken: 'rose' },
  RETREAT: { label: '수련회·MT', colorToken: 'blue' },
  FELLOWSHIP: { label: '교제·친교', colorToken: 'emerald' },
  MISSION: { label: '선교·봉사', colorToken: 'orange' },
  LEADERSHIP: { label: '임원·리더십', colorToken: 'violet' },
  EDUCATION: { label: '양육·세미나', colorToken: 'cyan' },
  ETC: { label: '기타 사역', colorToken: 'slate' },
};

export const EVENT_CATEGORY_LIST = Object.keys(EVENT_CATEGORY_META) as EventCategory[];

/**
 * 행사 색깔 토큰 단일 소스(SSOT):
 * - 행사 분류(EventCategory)가 지정되어 있으면 해당 분류 컬러를 우선 사용한다.
 * - 분류 미지정 시 행사에 저장된 colorToken → 기본 'blue'로 폴백한다.
 */
export function getEventColorToken(
  eventOrCategory:
    | Pick<EventItem, 'colorToken' | 'planMeta'>
    | EventCategory
    | undefined
): ColorToken {
  if (!eventOrCategory) return 'blue';
  if (typeof eventOrCategory === 'string') {
    return EVENT_CATEGORY_META[eventOrCategory]?.colorToken || 'blue';
  }
  const cat = eventOrCategory.planMeta?.category;
  if (cat && EVENT_CATEGORY_META[cat]) {
    return EVENT_CATEGORY_META[cat].colorToken;
  }
  return eventOrCategory.colorToken || 'blue';
}

/**
 * 행사에 총괄 담당자(리더 권한 배정자 또는 자체 운영 행사의 상시 관리 임원)가 확보되었는지 판별한다.
 * - 담당자가 0명이면 false
 * - isTfLead === true 배정자가 1명 이상이면 true
 * - 공개 모집이 꺼진(!isRecruitingTf) 행사에 전 행사 관리 권한 임원이 배정되어 있으면 true
 */
export function hasEventLeadOrExecOwner(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): boolean {
  const assignments = snapshot.tfAssignments.filter((a) => a.eventId === event.id);
  if (assignments.length === 0) return false;
  if (assignments.some((a) => isAssignmentTfLead(snapshot, a))) return true;
  if (!event.isRecruitingTf) {
    return assignments.some(
      (a) =>
        getMemberEffectiveCapabilities(snapshot, activeTermId, a.memberId)
          .canManageAllEvents
    );
  }
  return false;
}

/**
 * 레거시 EXEC_ONLY(임원 주관) 행사를 단일 담당 멤버(tfAssignments) 모델로 무손실 정규화한다.
 * - 멱등성 보장: 이미 tfAssignments가 있거나 EXEC_ONLY가 아닌 행사는 배정을 건드리지 않는다.
 * - 행사 색상은 분류(EventCategory) 기반 SSOT로 정규화한다.
 */
export function normalizeLegacyExecEvents(snapshot: AppSnapshot): AppSnapshot {
  if (!snapshot || !Array.isArray(snapshot.events)) return snapshot;

  const existingAssignments = Array.isArray(snapshot.tfAssignments)
    ? snapshot.tfAssignments
    : [];
  const addedAssignments: TfAssignment[] = [];
  const validMemberIds = new Set((snapshot.members || []).map((m) => m.id));
  const assignedKeySet = new Set(
    existingAssignments.map((a) => `${a.eventId}::${a.memberId}`)
  );

  let changed = false;

  const nextEvents: EventItem[] = snapshot.events.map((evt) => {
    const resolvedColor = getEventColorToken(evt);
    const eventAssignments = existingAssignments.filter((a) => a.eventId === evt.id);

    if (evt.operationMode === 'EXEC_ONLY' && eventAssignments.length === 0) {
      const termStandingRoles = (snapshot.standingRoles || [])
        .filter((r) => r.termId === evt.termId)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const standingRoleMap = new Map(termStandingRoles.map((r) => [r.id, r]));

      const configuredIds = (evt.planMeta?.leadStandingRoleIds || []).filter((id) =>
        standingRoleMap.has(id)
      );
      const targetRoleIds =
        configuredIds.length > 0
          ? configuredIds
          : termStandingRoles.map((r) => r.id);

      const termTfRoles = (snapshot.tfRoles || [])
        .filter((r) => r.termId === evt.termId)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const leadTfRoleId =
        termTfRoles.find((r) => r.capabilities.canManageEventTasks)?.id ||
        termTfRoles[0]?.id ||
        'tf_role_default';
      const memberTfRoleId =
        termTfRoles.find((r) => !r.capabilities.canManageEventTasks)?.id ||
        leadTfRoleId;

      let orderIdx = 0;
      targetRoleIds.forEach((roleId) => {
        const roleDef = standingRoleMap.get(roleId);
        const holders = (snapshot.memberStandingRoles || []).filter(
          (msr) =>
            msr.termId === evt.termId &&
            msr.standingRoleId === roleId &&
            validMemberIds.has(msr.memberId)
        );
        holders.forEach((msr) => {
          const key = `${evt.id}::${msr.memberId}`;
          if (assignedKeySet.has(key)) return;
          assignedKeySet.add(key);
          const isLead = orderIdx === 0;
          orderIdx += 1;
          addedAssignments.push({
            id: `tfa_mig_${evt.id}_${msr.memberId}`,
            eventId: evt.id,
            memberId: msr.memberId,
            tfRoleId: isLead ? leadTfRoleId : memberTfRoleId,
            customRoleLabel: roleDef?.name || '임원',
            isTfLead: isLead,
            assignedByMode: 'ADMIN_ASSIGNED',
            joinedAt: evt.createdAt || new Date().toISOString(),
          });
        });
      });
      changed = true;
    }

    const hasLegacyFields =
      evt.operationMode !== undefined ||
      evt.planMeta?.leadStandingRoleIds !== undefined ||
      evt.colorToken !== resolvedColor;

    if (!hasLegacyFields) return evt;
    changed = true;

    const nextPlanMeta = evt.planMeta ? { ...evt.planMeta } : undefined;
    if (nextPlanMeta && 'leadStandingRoleIds' in nextPlanMeta) {
      delete nextPlanMeta.leadStandingRoleIds;
    }

    const { operationMode: _legacyMode, ...restEvt } = evt;
    return {
      ...restEvt,
      colorToken: resolvedColor,
      planMeta: nextPlanMeta,
    };
  });

  if (!changed && addedAssignments.length === 0) {
    return snapshot;
  }

  return {
    ...snapshot,
    events: nextEvents,
    tfAssignments:
      addedAssignments.length > 0
        ? [...existingAssignments, ...addedAssignments]
        : existingAssignments,
  };
}

export function normalizeTagToken(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '_');
}

export function getQuarterInfo(isoDate: string): {
  year: number;
  month: number;
  quarter: number;
  quarterLabel: string;
  monthLabel: string;
} {
  const { year, month } = getYearMonthOf(isoDate);
  const quarter = Math.floor((month - 1) / 3) + 1;
  return {
    year,
    month,
    quarter,
    quarterLabel: `${quarter}분기`,
    monthLabel: `${month}월`,
  };
}

/**
 * 단일 담당 멤버 배정(TfAssignment)과 모집 상태(isRecruitingTf)에서
 * 행사 태그를 실시간 파생 생성합니다. (SSOT 기반 자동 동기화)
 */
export function generateEventTags(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): GeneratedEventTag[] {
  const tags: GeneratedEventTag[] = [];
  const seenPlain = new Set<string>();

  const pushUnique = (tag: Omit<GeneratedEventTag, 'id'>) => {
    const clean = normalizeTagToken(tag.plainText);
    if (!clean || seenPlain.has(clean)) return;
    seenPlain.add(clean);
    tags.push({
      ...tag,
      id: `${tag.kind}:${clean}`,
      plainText: clean,
      label: `#${clean}`,
    });
  };

  const termTfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const roleOrderMap = new Map(termTfRoles.map((r) => [r.id, r.sortOrder]));
  const assignments = snapshot.tfAssignments
    .filter((a) => a.eventId === event.id)
    .sort((a, b) => {
      const aLead = isAssignmentTfLead(snapshot, a) ? 0 : 1;
      const bLead = isAssignmentTfLead(snapshot, b) ? 0 : 1;
      if (aLead !== bLead) return aLead - bLead;
      return (
        (roleOrderMap.get(a.tfRoleId) ?? 99) -
        (roleOrderMap.get(b.tfRoleId) ?? 99)
      );
    });

  assignments.forEach((assign) => {
    const role = termTfRoles.find((r) => r.id === assign.tfRoleId);
    const member = snapshot.members.find((m) => m.id === assign.memberId);
    if (!member) return;

    const isLead = isAssignmentTfLead(snapshot, assign);
    const roleLabel = getAssignmentRoleLabel(snapshot, assign);
    const roleName = roleLabel.replace(/\s+/g, '');
    pushUnique({
      label: `#${roleName}_${member.name}`,
      plainText: `${roleName}_${member.name}`,
      kind: isLead ? 'tf_lead' : 'tf_member',
      colorToken: 'slate',
      memberId: member.id,
      roleId: role?.id,
      isAuto: true,
    });
  });

  const hasLead = hasEventLeadOrExecOwner(snapshot, activeTermId, event);
  const isFull =
    typeof event.advisoryTfCapacity === 'number' &&
    event.advisoryTfCapacity > 0 &&
    assignments.length >= event.advisoryTfCapacity;

  if (assignments.length === 0 && !event.isRecruitingTf) {
    pushUnique({
      label: '#담당미정',
      plainText: '담당미정',
      kind: 'tf_status',
      colorToken: 'rose',
      isAuto: true,
    });
  } else if (!hasLead) {
    pushUnique({
      label: '#리더필요',
      plainText: '리더필요',
      kind: 'tf_status',
      colorToken: 'rose',
      isAuto: true,
    });
  }

  if (isFull) {
    pushUnique({
      label: '#충원완료',
      plainText: '충원완료',
      kind: 'tf_status',
      colorToken: 'slate',
      isAuto: true,
    });
  } else if (event.isRecruitingTf) {
    pushUnique({
      label: '#TF모집중',
      plainText: 'TF모집중',
      kind: 'tf_status',
      colorToken: 'blue',
      isAuto: true,
    });
  }

  // 사용자 수동 보조 태그
  (event.planMeta?.customTags || []).forEach((rawTag) => {
    const clean = normalizeTagToken(rawTag);
    if (!clean) return;
    pushUnique({
      label: `#${clean}`,
      plainText: clean,
      kind: 'custom',
      colorToken: 'slate',
      isAuto: false,
    });
  });

  return tags;
}

/** 공문서 표 · CSV의 '담당 멤버' 셀용 요약 텍스트 생성 */
export function getEventOwnerSummaryText(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): string {
  const tfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roleOrder = new Map(tfRoles.map((r) => [r.id, r.sortOrder]));
  const assigns = snapshot.tfAssignments
    .filter((a) => a.eventId === event.id)
    .sort((a, b) => {
      const aLead = isAssignmentTfLead(snapshot, a) ? 0 : 1;
      const bLead = isAssignmentTfLead(snapshot, b) ? 0 : 1;
      if (aLead !== bLead) return aLead - bLead;
      return (roleOrder.get(a.tfRoleId) ?? 99) - (roleOrder.get(b.tfRoleId) ?? 99);
    });

  if (assigns.length === 0) {
    return event.isRecruitingTf ? 'TF 모집 중 (미배정)' : '담당 미배정';
  }

  const parts = assigns
    .map((a) => {
      const m = snapshot.members.find((x) => x.id === a.memberId);
      if (!m) return null;
      const roleLabel = getAssignmentRoleLabel(snapshot, a);
      return `${roleLabel} ${m.name}`;
    })
    .filter((x): x is string => Boolean(x));

  return `담당 ${assigns.length}명 (${parts.join(', ')})`;
}

/** 회기 전체 행사에서 생성된 태그를 집계해 필터용 태그 목록 반환 */
export function collectTermTagCloud(
  snapshot: AppSnapshot,
  activeTermId: string,
  events: EventItem[]
): Array<{
  plainText: string;
  label: string;
  kind: EventTagKind;
  colorToken: ColorToken;
  count: number;
}> {
  const map = new Map<
    string,
    {
      plainText: string;
      label: string;
      kind: EventTagKind;
      colorToken: ColorToken;
      count: number;
    }
  >();

  events.forEach((evt) => {
    const tags = generateEventTags(snapshot, activeTermId, evt);
    tags.forEach((tag) => {
      const existing = map.get(tag.plainText);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(tag.plainText, {
          plainText: tag.plainText,
          label: tag.label,
          kind: tag.kind,
          colorToken: tag.colorToken,
          count: 1,
        });
      }
    });
  });

  const priority: Record<EventTagKind, number> = {
    tf_status: 1,
    tf_lead: 2,
    tf_member: 3,
    custom: 4,
  };

  return Array.from(map.values()).sort((a, b) => {
    if (priority[a.kind] !== priority[b.kind]) return priority[a.kind] - priority[b.kind];
    if (b.count !== a.count) return b.count - a.count;
    return a.plainText.localeCompare(b.plainText, 'ko');
  });
}
