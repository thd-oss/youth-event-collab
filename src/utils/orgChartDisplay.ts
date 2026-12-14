import {
  Member,
  OrgChartConfig,
  StandingRoleDef,
} from '../types/domain';

export interface OrgExecutiveRoleGroup {
  role: StandingRoleDef;
  members: Member[];
}

export interface OrgChartHeadcountSummary {
  mokjangCount: number;
  totalMokjangMembers: number;
  functionalTeamCount: number;
}

const SYSTEM_CHURCH_ROLE_KEYWORDS = ['교회계정', '교회 계정'];
const SYSTEM_CHURCH_EMAILS = new Set(['deungjugyohoe@gmail.com']);
const TIER0_DUPLICATE_ROLE_NAMES = new Set([
  '교역자',
  '담당교역자',
  '지도교역자',
  '지도목사',
  '담당목사',
  '부장',
  '부장집사',
]);

function normalizeLabel(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * 쉼표·중점·슬래시·줄바꿈으로 구분된 목원/팀원 명단 문자열을 중복 없는 배열로 파싱한다.
 */
export function parseMemberNamesText(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  raw
    .split(/[,\n·/]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .forEach((name) => {
      if (!seen.has(name)) {
        seen.add(name);
        result.push(name);
      }
    });
  return result;
}

export function buildFallbackOrgChart(termId: string): OrgChartConfig {
  return {
    termId,
    pastor: {
      name: '담당 목사님',
      roleTitle: '담당 교역자',
      note: '행정·목양 양측 총괄',
    },
    directorDeacon: {
      name: '부장 집사님',
      roleTitle: '부장집사',
      note: '행정팀 총괄',
    },
    functionalTeams: [],
    mokjangUnits: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 좌측 행정팀 '회장 · 임원단' 카드 표시용 필터 (편집 모달·권한 계산에는 영향 없음).
 * - 최상단 Tier 0(부장집사·담당 교역자)에 이미 표시된 중복 직책을 제외
 * - 시스템 공용 계정(교회계정)을 제외
 */
export function filterDisplayExecutiveRoles(
  roleGroups: OrgExecutiveRoleGroup[],
  orgChart: OrgChartConfig
): OrgExecutiveRoleGroup[] {
  const tier0MemberIds = new Set(
    [orgChart.pastor?.memberId, orgChart.directorDeacon?.memberId].filter(
      (id): id is string => Boolean(id)
    )
  );
  const tier0NormalizedTitles = new Set(
    [
      ...TIER0_DUPLICATE_ROLE_NAMES,
      normalizeLabel(orgChart.pastor?.roleTitle || ''),
      normalizeLabel(orgChart.directorDeacon?.roleTitle || ''),
    ].filter(Boolean)
  );

  return roleGroups.filter(({ role, members }) => {
    const normalizedName = normalizeLabel(role.name);

    // 1) 시스템 공용 계정 직책 제외
    if (
      SYSTEM_CHURCH_ROLE_KEYWORDS.some((kw) =>
        normalizedName.includes(normalizeLabel(kw))
      )
    ) {
      return false;
    }
    if (
      members.length > 0 &&
      members.every((m) =>
        SYSTEM_CHURCH_EMAILS.has(m.email.trim().toLowerCase())
      )
    ) {
      return false;
    }

    // 2) 최상단 Tier 0(교역자·부장집사) 중복 직책 제외
    if (
      members.length > 0 &&
      members.every((m) => tier0MemberIds.has(m.id))
    ) {
      return false;
    }
    if (
      members.length === 0 &&
      tier0NormalizedTitles.has(normalizedName)
    ) {
      return false;
    }

    return true;
  });
}

export function computeOrgChartStats(
  orgChart: OrgChartConfig
): OrgChartHeadcountSummary {
  const totalMokjangMembers = orgChart.mokjangUnits.reduce(
    (sum, unit) => sum + (Number(unit.memberCount) || 0),
    0
  );
  return {
    mokjangCount: orgChart.mokjangUnits.length,
    totalMokjangMembers,
    functionalTeamCount: orgChart.functionalTeams.length,
  };
}
