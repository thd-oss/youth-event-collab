import {
  AppSnapshot,
  ColorToken,
  EventCategory,
  EventItem,
  EventOperationMode,
} from '../types/domain';
import { getYearMonthOf } from './temporalBridge';
import { getAssignmentRoleLabel, isAssignmentTfLead } from './permissions';
import { ROLE_TERMS } from '../constants/terminology';

export type EventTagKind =
  | 'operation'
  | 'tf_lead'
  | 'tf_member'
  | 'tf_status'
  | 'exec_lead'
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

export const OPERATION_MODE_META: Record<
  EventOperationMode,
  {
    label: string;
    shortLabel: string;
    description: string;
    colorToken: ColorToken;
  }
> = {
  TF_LED: {
    label: 'TF 주관 · 협업',
    shortLabel: 'TF 주관',
    description: `리더십 TF를 모집·구성하고 ${ROLE_TERMS.standingGroup}과 협업해 준비합니다.`,
    colorToken: 'blue',
  },
  EXEC_ONLY: {
    label: '임원 주관 (직접 운영)',
    shortLabel: '임원 주관',
    description: `별도 TF를 모집하지 않고 ${ROLE_TERMS.standingGroup}끼리 직접 준비·진행합니다.`,
    colorToken: 'violet',
  },
};

export function getEventOperationMode(event: EventItem): EventOperationMode {
  return event.operationMode || 'TF_LED';
}

/**
 * 행사 색깔 태그 단일 소스(SSOT):
 * - TF 주관(TF_LED) → 블루('blue')
 * - 임원 주관(EXEC_ONLY) → 바이올렛('violet')
 */
export function getEventModeColorToken(
  eventOrMode: Pick<EventItem, 'operationMode'> | EventOperationMode
): ColorToken {
  const mode: EventOperationMode =
    typeof eventOrMode === 'string'
      ? eventOrMode
      : eventOrMode.operationMode || 'TF_LED';
  return OPERATION_MODE_META[mode].colorToken;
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
 * TF 배정(TfAssignment) · 상시 직책(StandingRoleDef) · 운영 방식(TF_LED / EXEC_ONLY)에서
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

  const mode = getEventOperationMode(event);
  const termStandingRoles = snapshot.standingRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const termTfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (mode === 'EXEC_ONLY') {
    pushUnique({
      label: '#임원주관',
      plainText: '임원주관',
      kind: 'operation',
      colorToken: 'violet',
      isAuto: true,
    });

    const configuredRoleIds = event.planMeta?.leadStandingRoleIds?.filter(Boolean) || [];
    const inferredRoleIds =
      configuredRoleIds.length > 0
        ? configuredRoleIds
        : Array.from(
            new Set(
              snapshot.tasks
                .filter(
                  (t) =>
                    t.eventId === event.id &&
                    t.ownerKind === 'STANDING_ROLE' &&
                    t.targetStandingRoleId
                )
                .map((t) => t.targetStandingRoleId!)
            )
          );

    const matchedRoles = termStandingRoles.filter((r) =>
      inferredRoleIds.includes(r.id)
    );

    if (matchedRoles.length === 0) {
      pushUnique({
        label: '#임원단전체',
        plainText: '임원단전체',
        kind: 'exec_lead',
        colorToken: 'slate',
        isAuto: true,
      });
    } else {
      matchedRoles.forEach((role) => {
        const roleMembers = snapshot.memberStandingRoles
          .filter(
            (msr) => msr.termId === activeTermId && msr.standingRoleId === role.id
          )
          .map((msr) => snapshot.members.find((m) => m.id === msr.memberId))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));

        const cleanRole = role.name.replace(/\s+/g, '');
        if (roleMembers.length === 0) {
          pushUnique({
            label: `#임원_${cleanRole}`,
            plainText: `임원_${cleanRole}`,
            kind: 'exec_lead',
            colorToken: 'slate',
            roleId: role.id,
            isAuto: true,
          });
        } else {
          roleMembers.forEach((mem) => {
            pushUnique({
              label: `#${cleanRole}_${mem.name}`,
              plainText: `${cleanRole}_${mem.name}`,
              kind: 'exec_lead',
              colorToken: 'slate',
              memberId: mem.id,
              roleId: role.id,
              isAuto: true,
            });
          });
        }
      });
    }
  } else {
    // TF_LED: #TF주관(블루) + TF 배정 역할/멤버(차분한 뉴트럴) 및 충원 상태 자동 연동
    pushUnique({
      label: '#TF주관',
      plainText: 'TF주관',
      kind: 'operation',
      colorToken: 'blue',
      isAuto: true,
    });

    const roleOrderMap = new Map(termTfRoles.map((r) => [r.id, r.sortOrder]));
    const assignments = snapshot.tfAssignments
      .filter((a) => a.eventId === event.id)
      .sort(
        (a, b) =>
          (roleOrderMap.get(a.tfRoleId) ?? 99) - (roleOrderMap.get(b.tfRoleId) ?? 99)
      );

    let hasLead = false;

    assignments.forEach((assign) => {
      const role = termTfRoles.find((r) => r.id === assign.tfRoleId);
      const member = snapshot.members.find((m) => m.id === assign.memberId);
      if (!member) return;

      const isLead = isAssignmentTfLead(snapshot, assign);
      if (isLead) hasLead = true;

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

    if (!hasLead) {
      pushUnique({
        label: '#TF장필요',
        plainText: 'TF장필요',
        kind: 'tf_status',
        colorToken: 'rose',
        isAuto: true,
      });
    }

    const isFull =
      typeof event.advisoryTfCapacity === 'number' &&
      event.advisoryTfCapacity > 0 &&
      assignments.length >= event.advisoryTfCapacity;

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
        label: '#모집중',
        plainText: '모집중',
        kind: 'tf_status',
        colorToken: 'slate',
        isAuto: true,
      });
    }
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

/** 공문서 표 · CSV의 '담당 / 주관' 셀용 요약 텍스트 생성 */
export function getEventOwnerSummaryText(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): string {
  const mode = getEventOperationMode(event);
  if (mode === 'EXEC_ONLY') {
    const tags = generateEventTags(snapshot, activeTermId, event).filter(
      (t) => t.kind === 'exec_lead'
    );
    if (tags.length === 0) return '임원단 전체';
    return `임원 주관 (${tags.map((t) => t.plainText.replace('_', ' ')).join(', ')})`;
  }

  const tfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roleOrder = new Map(tfRoles.map((r) => [r.id, r.sortOrder]));
  const assigns = snapshot.tfAssignments
    .filter((a) => a.eventId === event.id)
    .sort((a, b) => (roleOrder.get(a.tfRoleId) ?? 99) - (roleOrder.get(b.tfRoleId) ?? 99));

  if (assigns.length === 0) {
    return event.isRecruitingTf ? 'TF 모집 중 (미배정)' : 'TF 미배정';
  }

  const parts = assigns
    .map((a) => {
      const m = snapshot.members.find((x) => x.id === a.memberId);
      if (!m) return null;
      const roleLabel = getAssignmentRoleLabel(snapshot, a);
      return `${roleLabel} ${m.name}`;
    })
    .filter((x): x is string => Boolean(x));

  return `TF ${assigns.length}명 (${parts.join(', ')})`;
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
    operation: 1,
    tf_status: 2,
    tf_lead: 3,
    exec_lead: 4,
    tf_member: 5,
    custom: 6,
  };

  return Array.from(map.values()).sort((a, b) => {
    if (priority[a.kind] !== priority[b.kind]) return priority[a.kind] - priority[b.kind];
    if (b.count !== a.count) return b.count - a.count;
    return a.plainText.localeCompare(b.plainText, 'ko');
  });
}
