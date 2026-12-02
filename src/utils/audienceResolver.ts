import {
  AppSnapshot,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventItem,
  Member,
  PushAudienceGroup,
} from '../types/domain';
import { getEventOperationMode, OPERATION_MODE_META } from './planTagEngine';
import { getPrimaryTfContactStandingRole } from './permissions';

export interface PushAudienceOptionMeta {
  group: PushAudienceGroup;
  label: string;
  shortDesc: string;
}

export const PUSH_AUDIENCE_OPTIONS: PushAudienceOptionMeta[] = [
  {
    group: 'EVENT_TF',
    label: 'TF팀',
    shortDesc: '이 행사 TF 소속 팀원',
  },
  {
    group: 'PRESIDENT',
    label: '회장(대표 창구)',
    shortDesc: 'TF–임원 공식 소통 창구',
  },
  {
    group: 'EXECUTIVES',
    label: '임원 전체',
    shortDesc: '회기 임원단 전체',
  },
  {
    group: 'PASTOR',
    label: '교역자',
    shortDesc: '조직도 담당 교역자',
  },
  {
    group: 'ALL_LEADERSHIP',
    label: '리더십 전체',
    shortDesc: '임원·교역자·목자·팀장 전원',
  },
];

export interface ResolvedPushAudience {
  memberIds: string[];
  members: Member[];
  countsByGroup: Record<PushAudienceGroup, number>;
  groupMemberIds: Record<PushAudienceGroup, string[]>;
}

/**
 * 조직도·임원 직책·행사 TF 배정 SSOT를 기준으로 푸시 알림 수신 대상을 산출한다.
 * - 복수 그룹 선택 시 합집합(Set)으로 중복을 자동 제거한다.
 * - 발송자 본인(excludeMemberId)은 불필요한 자기 알림을 방지하기 위해 기본 제외할 수 있다.
 */
export function resolvePushAudienceMembers(
  snapshot: AppSnapshot,
  termId: string,
  selectedGroups: PushAudienceGroup[],
  options?: {
    eventId?: string;
    excludeMemberId?: string;
  }
): ResolvedPushAudience {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const excludeId = options?.excludeMemberId;

  const filterExisting = (ids: Iterable<string>): string[] => {
    const out = new Set<string>();
    for (const id of ids) {
      if (!memberById.has(id)) continue;
      if (excludeId && id === excludeId) continue;
      out.add(id);
    }
    return Array.from(out);
  };

  // 1) 이 행사 TF팀
  const eventTfRaw = options?.eventId
    ? snapshot.tfAssignments
        .filter((a) => a.eventId === options.eventId)
        .map((a) => a.memberId)
    : [];
  const eventTfIds = filterExisting(eventTfRaw);

  // 2) 회장 (TF–임원 공식 대표 소통 창구)
  const primaryContactRole = getPrimaryTfContactStandingRole(snapshot, termId);
  const presidentRaw = primaryContactRole
    ? snapshot.memberStandingRoles
        .filter(
          (msr) =>
            msr.termId === termId && msr.standingRoleId === primaryContactRole.id
        )
        .map((msr) => msr.memberId)
    : [];
  const presidentIds = filterExisting(presidentRaw);

  // 3) 임원단 전체 (현재 회기 상시 직책 보유자)
  const execRaw = snapshot.memberStandingRoles
    .filter((msr) => msr.termId === termId)
    .map((msr) => msr.memberId);
  const execIds = filterExisting(execRaw);

  // 4) 교역자 (조직도 pastor.memberId 우선, 미지정 시 이름에 '목사'/'전도사'/'교역자' 포함 멤버 폴백)
  const pastorRaw: string[] = [];
  const pastorNode = snapshot.orgChart?.pastor;
  if (pastorNode?.memberId && memberById.has(pastorNode.memberId)) {
    pastorRaw.push(pastorNode.memberId);
  } else {
    snapshot.members.forEach((m) => {
      if (
        (pastorNode?.name && m.name === pastorNode.name) ||
        /목사|전도사|교역자/.test(m.name)
      ) {
        pastorRaw.push(m.id);
      }
    });
  }
  const pastorIds = filterExisting(pastorRaw);

  // 5) 리더십 전체
  const allLeadershipIds = filterExisting(snapshot.members.map((m) => m.id));

  const groupMemberIds: Record<PushAudienceGroup, string[]> = {
    EVENT_TF: eventTfIds,
    PRESIDENT: presidentIds,
    EXECUTIVES: execIds,
    PASTOR: pastorIds,
    ALL_LEADERSHIP: allLeadershipIds,
  };

  const countsByGroup: Record<PushAudienceGroup, number> = {
    EVENT_TF: eventTfIds.length,
    PRESIDENT: presidentIds.length,
    EXECUTIVES: execIds.length,
    PASTOR: pastorIds.length,
    ALL_LEADERSHIP: allLeadershipIds.length,
  };

  const union = new Set<string>();
  selectedGroups.forEach((grp) => {
    groupMemberIds[grp].forEach((id) => union.add(id));
  });

  const memberIds = Array.from(union);
  const members = memberIds
    .map((id) => memberById.get(id))
    .filter((m): m is Member => Boolean(m));

  return {
    memberIds,
    members,
    countsByGroup,
    groupMemberIds,
  };
}

/**
 * 행사 계획 수정 전/후를 비교하여 푸시 알림 본문에 넣을 간결한 변경 요약을 생성한다.
 */
export function summarizeEventChanges(before: EventItem, after: EventItem): string {
  const diffs: string[] = [];

  if (before.title.trim() !== after.title.trim()) {
    diffs.push(`행사명: ${before.title} → ${after.title}`);
  }

  const beforeRange =
    before.endDate && before.endDate !== before.startDate
      ? `${before.startDate}~${before.endDate}`
      : before.startDate;
  const afterRange =
    after.endDate && after.endDate !== after.startDate
      ? `${after.startDate}~${after.endDate}`
      : after.startDate;
  if (beforeRange !== afterRange) {
    diffs.push(`일정: ${beforeRange} → ${afterRange}`);
  }

  const beforePrep = before.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS;
  const afterPrep = after.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS;
  const beforePost = before.postSettleDays ?? DEFAULT_EVENT_POST_DAYS;
  const afterPost = after.postSettleDays ?? DEFAULT_EVENT_POST_DAYS;
  if (beforePrep !== afterPrep || beforePost !== afterPost) {
    diffs.push(`준비/정산: ${beforePrep}일/${beforePost}일 → ${afterPrep}일/${afterPost}일`);
  }

  if ((before.location || '').trim() !== (after.location || '').trim()) {
    diffs.push(`장소: ${before.location || '미정'} → ${after.location || '미정'}`);
  }

  const beforeMode = getEventOperationMode(before);
  const afterMode = getEventOperationMode(after);
  if (beforeMode !== afterMode) {
    diffs.push(
      `운영방식: ${OPERATION_MODE_META[beforeMode].shortLabel} → ${OPERATION_MODE_META[afterMode].shortLabel}`
    );
  }

  const beforeBudget = before.planMeta?.estimatedBudgetKrw || 0;
  const afterBudget = after.planMeta?.estimatedBudgetKrw || 0;
  if (beforeBudget !== afterBudget) {
    diffs.push(
      `예상예산: ${beforeBudget.toLocaleString('ko-KR')}원 → ${afterBudget.toLocaleString('ko-KR')}원`
    );
  }

  if (
    (before.planMeta?.notes || '').trim() !== (after.planMeta?.notes || '').trim() &&
    after.planMeta?.notes?.trim()
  ) {
    diffs.push(`비고 업데이트: ${after.planMeta.notes.trim()}`);
  }

  if (diffs.length === 0) {
    return `"${after.title}" 행사 계획 정보가 업데이트되었습니다.`;
  }
  return diffs.join(' · ');
}
