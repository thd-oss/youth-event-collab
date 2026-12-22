import {
  AppSnapshot,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventItem,
  Member,
  PushAudienceGroup,
} from '../types/domain';
import {
  isSystemChurchMember,
  resolveOrgChartGroups,
} from './orgChartDisplay';

export interface PushAudienceOptionMeta {
  group: PushAudienceGroup;
  label: string;
  shortDesc: string;
  /** 조직도에 해당 멤버가 0명일 때 칩 목록에서 자동 숨김 */
  hideWhenEmpty?: boolean;
}

export const PUSH_AUDIENCE_OPTIONS: PushAudienceOptionMeta[] = [
  {
    group: 'EVENT_TF',
    label: 'TF팀',
    shortDesc: '이 행사 TF 소속 팀원',
  },
  {
    group: 'PRESIDENT',
    label: '회장',
    shortDesc: '조직도 회장 직책',
  },
  {
    group: 'EXECUTIVES',
    label: '임원 전체',
    shortDesc: '조직도 회장·임원단 전원',
  },
  {
    group: 'PASTOR',
    label: '교역자',
    shortDesc: '조직도 담당 교역자',
  },
  {
    group: 'DIRECTOR_DEACON',
    label: '부장',
    shortDesc: '조직도 부장집사',
    hideWhenEmpty: true,
  },
  {
    group: 'FUNCTIONAL_TEAMS',
    label: '기능팀장',
    shortDesc: '조직도 기능팀 팀장·부팀장',
    hideWhenEmpty: true,
  },
  {
    group: 'MOKJANG_LEADERS',
    label: '목자·부목자',
    shortDesc: '조직도 목양팀 목자·부목자',
    hideWhenEmpty: true,
  },
  {
    group: 'ALL_LEADERSHIP',
    label: '리더십 전체',
    shortDesc: '조직도 등록 리더십 전원',
  },
];

export interface ResolvedPushAudience {
  memberIds: string[];
  members: Member[];
  countsByGroup: Record<PushAudienceGroup, number>;
  groupMemberIds: Record<PushAudienceGroup, string[]>;
  /** 발송자 본인 제외 전, 조직도 실제 구성원 전체 ID 목록 */
  groupAllMemberIds: Record<PushAudienceGroup, string[]>;
  /** 발송자 본인 제외 전, 조직도 실제 인원수 */
  allCountsByGroup: Record<PushAudienceGroup, number>;
  /** 선택된 그룹에 발송자 본인이 포함되어 제외된 경우 해당 멤버 */
  excludedSelfMember: Member | null;
}

/**
 * 청년부 조직도·임원 직책·행사 TF 배정 SSOT를 기준으로 푸시 알림 수신 대상을 산출한다.
 * - 시스템 공용 계정(교회계정)은 모든 그룹에서 자동 제외한다.
 * - 복수 그룹 선택 시 합집합(Set)으로 중복을 자동 제거한다.
 * - 발송자 본인(excludeMemberId)은 실제 발송 대상에서 제외하되, UI 확인용으로 `excludedSelfMember`와 `allCountsByGroup`을 함께 반환한다.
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

  const filterMembers = (
    ids: Iterable<string>,
    applyExcludeSelf: boolean
  ): string[] => {
    const out = new Set<string>();
    for (const id of ids) {
      const member = memberById.get(id);
      if (!member || isSystemChurchMember(member)) continue;
      if (applyExcludeSelf && excludeId && id === excludeId) continue;
      out.add(id);
    }
    return Array.from(out);
  };

  // 1) 이 행사 TF팀 (시스템 계정 제외)
  const eventTfRaw = options?.eventId
    ? snapshot.tfAssignments
        .filter((a) => a.eventId === options.eventId)
        .map((a) => a.memberId)
    : [];

  // 2~8) 청년부 조직도 SSOT 기반 그룹
  const orgGroups = resolveOrgChartGroups(snapshot, termId);

  const rawByGroup: Record<PushAudienceGroup, string[]> = {
    EVENT_TF: eventTfRaw,
    PRESIDENT: orgGroups.presidentIds,
    EXECUTIVES: orgGroups.executiveIds,
    PASTOR: orgGroups.pastorIds,
    DIRECTOR_DEACON: orgGroups.directorDeaconIds,
    FUNCTIONAL_TEAMS: orgGroups.functionalTeamLeadIds,
    MOKJANG_LEADERS: orgGroups.mokjangLeaderIds,
    ALL_LEADERSHIP: orgGroups.allLeadershipIds,
  };

  const groupAllMemberIds: Record<PushAudienceGroup, string[]> = {
    EVENT_TF: filterMembers(rawByGroup.EVENT_TF, false),
    PRESIDENT: filterMembers(rawByGroup.PRESIDENT, false),
    EXECUTIVES: filterMembers(rawByGroup.EXECUTIVES, false),
    PASTOR: filterMembers(rawByGroup.PASTOR, false),
    DIRECTOR_DEACON: filterMembers(rawByGroup.DIRECTOR_DEACON, false),
    FUNCTIONAL_TEAMS: filterMembers(rawByGroup.FUNCTIONAL_TEAMS, false),
    MOKJANG_LEADERS: filterMembers(rawByGroup.MOKJANG_LEADERS, false),
    ALL_LEADERSHIP: filterMembers(rawByGroup.ALL_LEADERSHIP, false),
  };

  const groupMemberIds: Record<PushAudienceGroup, string[]> = {
    EVENT_TF: filterMembers(rawByGroup.EVENT_TF, true),
    PRESIDENT: filterMembers(rawByGroup.PRESIDENT, true),
    EXECUTIVES: filterMembers(rawByGroup.EXECUTIVES, true),
    PASTOR: filterMembers(rawByGroup.PASTOR, true),
    DIRECTOR_DEACON: filterMembers(rawByGroup.DIRECTOR_DEACON, true),
    FUNCTIONAL_TEAMS: filterMembers(rawByGroup.FUNCTIONAL_TEAMS, true),
    MOKJANG_LEADERS: filterMembers(rawByGroup.MOKJANG_LEADERS, true),
    ALL_LEADERSHIP: filterMembers(rawByGroup.ALL_LEADERSHIP, true),
  };

  const allCountsByGroup: Record<PushAudienceGroup, number> = {
    EVENT_TF: groupAllMemberIds.EVENT_TF.length,
    PRESIDENT: groupAllMemberIds.PRESIDENT.length,
    EXECUTIVES: groupAllMemberIds.EXECUTIVES.length,
    PASTOR: groupAllMemberIds.PASTOR.length,
    DIRECTOR_DEACON: groupAllMemberIds.DIRECTOR_DEACON.length,
    FUNCTIONAL_TEAMS: groupAllMemberIds.FUNCTIONAL_TEAMS.length,
    MOKJANG_LEADERS: groupAllMemberIds.MOKJANG_LEADERS.length,
    ALL_LEADERSHIP: groupAllMemberIds.ALL_LEADERSHIP.length,
  };

  const countsByGroup: Record<PushAudienceGroup, number> = {
    EVENT_TF: groupMemberIds.EVENT_TF.length,
    PRESIDENT: groupMemberIds.PRESIDENT.length,
    EXECUTIVES: groupMemberIds.EXECUTIVES.length,
    PASTOR: groupMemberIds.PASTOR.length,
    DIRECTOR_DEACON: groupMemberIds.DIRECTOR_DEACON.length,
    FUNCTIONAL_TEAMS: groupMemberIds.FUNCTIONAL_TEAMS.length,
    MOKJANG_LEADERS: groupMemberIds.MOKJANG_LEADERS.length,
    ALL_LEADERSHIP: groupMemberIds.ALL_LEADERSHIP.length,
  };

  const union = new Set<string>();
  let selfIncludedInSelected = false;
  selectedGroups.forEach((grp) => {
    if (excludeId && groupAllMemberIds[grp].includes(excludeId)) {
      selfIncludedInSelected = true;
    }
    groupMemberIds[grp].forEach((id) => union.add(id));
  });

  const memberIds = Array.from(union);
  const members = memberIds
    .map((id) => memberById.get(id))
    .filter((m): m is Member => Boolean(m));
  const excludedSelfMember =
    selfIncludedInSelected && excludeId
      ? memberById.get(excludeId) || null
      : null;

  return {
    memberIds,
    members,
    countsByGroup,
    groupMemberIds,
    groupAllMemberIds,
    allCountsByGroup,
    excludedSelfMember,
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

  if (before.isRecruitingTf !== after.isRecruitingTf) {
    diffs.push(
      `TF 자원 모집: ${before.isRecruitingTf ? '열림' : '닫힘'} → ${after.isRecruitingTf ? '열림' : '닫힘'}`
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
