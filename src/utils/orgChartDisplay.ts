import {
  AppSnapshot,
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

export interface ResolvedOrgChartGroups {
  presidentRole: StandingRoleDef | undefined;
  presidentIds: string[];
  executiveRoles: StandingRoleDef[];
  executiveIds: string[];
  pastorIds: string[];
  directorDeaconIds: string[];
  functionalTeamLeadIds: string[];
  mokjangLeaderIds: string[];
  allLeadershipIds: string[];
}

const SYSTEM_CHURCH_ROLE_KEYWORDS = ['교회계정', '교회 계정'];
const SYSTEM_CHURCH_EMAILS = new Set(['deungjugyohoe@gmail.com']);
const PASTOR_ROLE_NAMES = new Set([
  '교역자',
  '담당교역자',
  '지도교역자',
  '지도목사',
  '담당목사',
]);
const DIRECTOR_DEACON_ROLE_NAMES = new Set(['부장', '부장집사']);
const TIER0_DUPLICATE_ROLE_NAMES = new Set([
  ...PASTOR_ROLE_NAMES,
  ...DIRECTOR_DEACON_ROLE_NAMES,
]);

function normalizeLabel(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/** 시스템 공용 교회 계정(예: deungjugyohoe@gmail.com) 여부 */
export function isSystemChurchMember(
  member?: Pick<Member, 'email' | 'name'> | null
): boolean {
  if (!member) return false;
  if (SYSTEM_CHURCH_EMAILS.has(member.email.trim().toLowerCase())) {
    return true;
  }
  const normName = normalizeLabel(member.name || '');
  return SYSTEM_CHURCH_ROLE_KEYWORDS.some((kw) =>
    normName.includes(normalizeLabel(kw))
  );
}

/** 시스템 공용 교회 계정 전용 직책 여부 */
export function isSystemChurchStandingRole(
  role: Pick<StandingRoleDef, 'name'>
): boolean {
  const norm = normalizeLabel(role.name || '');
  return SYSTEM_CHURCH_ROLE_KEYWORDS.some((kw) =>
    norm.includes(normalizeLabel(kw))
  );
}

/** 조직도 Tier 0 담당 교역자 직책명 여부 */
export function isPastorRoleName(
  name: string,
  orgChart?: OrgChartConfig
): boolean {
  const norm = normalizeLabel(name || '');
  if (!norm) return false;
  if (PASTOR_ROLE_NAMES.has(norm)) return true;
  const chartTitle = normalizeLabel(orgChart?.pastor?.roleTitle || '');
  return Boolean(chartTitle && norm === chartTitle);
}

/** 조직도 Tier 0 부장집사 직책명 여부 */
export function isDirectorDeaconRoleName(
  name: string,
  orgChart?: OrgChartConfig
): boolean {
  const norm = normalizeLabel(name || '');
  if (!norm) return false;
  if (DIRECTOR_DEACON_ROLE_NAMES.has(norm)) return true;
  const chartTitle = normalizeLabel(orgChart?.directorDeacon?.roleTitle || '');
  return Boolean(chartTitle && norm === chartTitle);
}

/** '회장' 직책 여부 ('부회장', '부회장 겸 총무' 등은 제외) */
export function isPresidentRoleName(name: string): boolean {
  const norm = normalizeLabel(name || '');
  if (!norm) return false;
  return norm === '회장' || /(^|[^부])회장/.test(norm);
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
  orgChart?: OrgChartConfig
): OrgExecutiveRoleGroup[] {
  const tier0MemberIds = new Set(
    [orgChart?.pastor?.memberId, orgChart?.directorDeacon?.memberId].filter(
      (id): id is string => Boolean(id)
    )
  );
  const tier0NormalizedTitles = new Set(
    [
      ...TIER0_DUPLICATE_ROLE_NAMES,
      normalizeLabel(orgChart?.pastor?.roleTitle || ''),
      normalizeLabel(orgChart?.directorDeacon?.roleTitle || ''),
    ].filter(Boolean)
  );

  return roleGroups.filter(({ role, members }) => {
    const normalizedName = normalizeLabel(role.name);

    // 1) 시스템 공용 계정 직책 제외
    if (isSystemChurchStandingRole(role)) {
      return false;
    }
    if (members.length > 0 && members.every((m) => isSystemChurchMember(m))) {
      return false;
    }

    // 2) 최상단 Tier 0(교역자·부장집사) 중복 직책 제외
    if (members.length > 0 && members.every((m) => tier0MemberIds.has(m.id))) {
      return false;
    }
    if (members.length === 0 && tier0NormalizedTitles.has(normalizedName)) {
      return false;
    }

    return true;
  });
}

/**
 * 조직도 '회장 · 임원단'에 해당하는 현재 회기 직책 목록 (시스템 교회계정 · Tier 0 교역자/부장 제외).
 */
export function getOrgChartExecutiveStandingRoles(
  snapshot: AppSnapshot,
  termId: string
): StandingRoleDef[] {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const termRoles = snapshot.standingRoles
    .filter((r) => r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const roleGroups: OrgExecutiveRoleGroup[] = termRoles.map((role) => ({
    role,
    members: snapshot.memberStandingRoles
      .filter((msr) => msr.termId === termId && msr.standingRoleId === role.id)
      .map((msr) => memberById.get(msr.memberId))
      .filter((m): m is Member => Boolean(m)),
  }));

  return filterDisplayExecutiveRoles(roleGroups, snapshot.orgChart).map(
    (g) => g.role
  );
}

/**
 * 조직도 기준 '회장' 직책 정본 해석.
 * 1) 조직도 임원단 중 '회장' 직책명 일치('부회장' 제외)
 * 2) 조직도 임원단 중 isPrimaryTfContact === true
 * 3) 조직도 임원단 첫 번째 직책
 * 4) 시스템 교회계정을 제외한 회기 직책 폴백
 */
export function resolveOrgChartPresidentRole(
  snapshot: AppSnapshot,
  termId: string
): StandingRoleDef | undefined {
  const execRoles = getOrgChartExecutiveStandingRoles(snapshot, termId);
  const byPresidentName = execRoles.find((r) => isPresidentRoleName(r.name));
  if (byPresidentName) return byPresidentName;

  const byPrimaryFlag = execRoles.find((r) =>
    Boolean(r.capabilities.isPrimaryTfContact)
  );
  if (byPrimaryFlag) return byPrimaryFlag;

  if (execRoles[0]) return execRoles[0];

  const termRoles = snapshot.standingRoles
    .filter((r) => r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    termRoles.find(
      (r) =>
        !isSystemChurchStandingRole(r) &&
        Boolean(r.capabilities.isPrimaryTfContact)
    ) ||
    termRoles.find((r) => !isSystemChurchStandingRole(r)) ||
    termRoles[0]
  );
}

/**
 * 조직도(교역자 · 부장 · 임원단 · 기능팀 · 목양팀)를 단일 SSOT로 삼아 각 그룹 멤버 ID를 산출한다.
 * - 시스템 공용 계정(교회계정)은 모든 그룹에서 원천 제외된다.
 */
export function resolveOrgChartGroups(
  snapshot: AppSnapshot,
  termId: string
): ResolvedOrgChartGroups {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const orgChart = snapshot.orgChart;

  const cleanUnique = (ids: Iterable<string | undefined>): string[] => {
    const out = new Set<string>();
    for (const raw of ids) {
      const id = raw?.trim();
      if (!id) continue;
      const member = memberById.get(id);
      if (!member || isSystemChurchMember(member)) continue;
      out.add(id);
    }
    return Array.from(out);
  };

  const termRoles = snapshot.standingRoles
    .filter((r) => r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const executiveRoles = getOrgChartExecutiveStandingRoles(snapshot, termId);
  const executiveRoleIdSet = new Set(executiveRoles.map((r) => r.id));

  // 1) 회장
  const presidentRole = resolveOrgChartPresidentRole(snapshot, termId);
  const presidentIds = presidentRole
    ? cleanUnique(
        snapshot.memberStandingRoles
          .filter(
            (msr) =>
              msr.termId === termId && msr.standingRoleId === presidentRole.id
          )
          .map((msr) => msr.memberId)
      )
    : [];

  // 2) 임원단 전체 (교역자 · 부장 · 교회계정 제외)
  const executiveIds = cleanUnique(
    snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId && executiveRoleIdSet.has(msr.standingRoleId)
      )
      .map((msr) => msr.memberId)
  );

  // 3) 담당 교역자 (조직도 pastor.memberId + 교역자 직책 보유자)
  const pastorRoleIds = new Set(
    termRoles
      .filter((r) => isPastorRoleName(r.name, orgChart))
      .map((r) => r.id)
  );
  const pastorCandidates: Array<string | undefined> = [
    orgChart?.pastor?.memberId,
    ...snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId && pastorRoleIds.has(msr.standingRoleId)
      )
      .map((msr) => msr.memberId),
  ];
  let pastorIds = cleanUnique(pastorCandidates);
  if (pastorIds.length === 0) {
    const pastorName = orgChart?.pastor?.name?.trim();
    const fallbackPastors: string[] = [];
    snapshot.members.forEach((m) => {
      if (isSystemChurchMember(m)) return;
      if (
        (pastorName && m.name === pastorName) ||
        /목사|전도사|교역자/.test(m.name)
      ) {
        fallbackPastors.push(m.id);
      }
    });
    pastorIds = cleanUnique(fallbackPastors);
  }

  // 4) 부장집사 (조직도 directorDeacon.memberId + 부장 직책 보유자)
  const directorRoleIds = new Set(
    termRoles
      .filter((r) => isDirectorDeaconRoleName(r.name, orgChart))
      .map((r) => r.id)
  );
  const directorCandidates: Array<string | undefined> = [
    orgChart?.directorDeacon?.memberId,
    ...snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId && directorRoleIds.has(msr.standingRoleId)
      )
      .map((msr) => msr.memberId),
  ];
  let directorDeaconIds = cleanUnique(directorCandidates);
  if (directorDeaconIds.length === 0 && orgChart?.directorDeacon?.name?.trim()) {
    const deaconName = orgChart.directorDeacon.name.trim();
    directorDeaconIds = cleanUnique(
      snapshot.members
        .filter((m) => !isSystemChurchMember(m) && m.name === deaconName)
        .map((m) => m.id)
    );
  }

  // 5) 기능팀장 · 부팀장
  const functionalTeamLeadIds = cleanUnique(
    (orgChart?.functionalTeams || []).flatMap((team) => [
      team.leadMemberId,
      team.subLeadMemberId,
    ])
  );

  // 6) 목자 · 부목자
  const mokjangLeaderIds = cleanUnique(
    (orgChart?.mokjangUnits || []).flatMap((unit) => [
      unit.leaderMemberId,
      ...(unit.assistantMemberIds || []),
    ])
  );

  // 7) 리더십 전체 (조직도 구성원 합집합; 조직도 미구성 시 시스템 계정 제외 전체 멤버 폴백)
  const hasOrgStructure = Boolean(
    orgChart &&
      (orgChart.functionalTeams.length > 0 || orgChart.mokjangUnits.length > 0)
  );
  const combinedLeadership = cleanUnique([
    ...pastorIds,
    ...directorDeaconIds,
    ...executiveIds,
    ...functionalTeamLeadIds,
    ...mokjangLeaderIds,
  ]);
  const allLeadershipIds =
    hasOrgStructure || combinedLeadership.length > 0
      ? hasOrgStructure
        ? combinedLeadership
        : cleanUnique(snapshot.members.map((m) => m.id))
      : cleanUnique(snapshot.members.map((m) => m.id));

  return {
    presidentRole,
    presidentIds,
    executiveRoles,
    executiveIds,
    pastorIds,
    directorDeaconIds,
    functionalTeamLeadIds,
    mokjangLeaderIds,
    allLeadershipIds,
  };
}

/**
 * 특정 멤버의 조직도 기준 직책/역할 라벨 목록 반환 (피커 · 검색 · 배지 공용).
 */
export function getMemberOrgRoleLabels(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string) => {
    const clean = raw?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    labels.push(clean);
  };

  const orgChart = snapshot.orgChart;
  if (orgChart?.pastor?.memberId === memberId) {
    push(orgChart.pastor.roleTitle || '담당 교역자');
  }
  if (orgChart?.directorDeacon?.memberId === memberId) {
    push(orgChart.directorDeacon.roleTitle || '부장집사');
  }

  const execRoles = getOrgChartExecutiveStandingRoles(snapshot, termId);
  const memberRoleIds = new Set(
    snapshot.memberStandingRoles
      .filter((msr) => msr.termId === termId && msr.memberId === memberId)
      .map((msr) => msr.standingRoleId)
  );
  execRoles.forEach((role) => {
    if (memberRoleIds.has(role.id)) {
      push(role.name);
    }
  });

  (orgChart?.functionalTeams || []).forEach((team) => {
    const teamName = team.name.trim();
    if (!teamName) return;
    if (team.leadMemberId === memberId) push(`${teamName} 팀장`);
    else if (team.subLeadMemberId === memberId) push(`${teamName} 부팀장`);
  });

  (orgChart?.mokjangUnits || []).forEach((unit) => {
    const unitName = unit.name.trim();
    if (!unitName) return;
    if (unit.leaderMemberId === memberId) push(`${unitName} 목자`);
    else if (unit.assistantMemberIds?.includes(memberId)) {
      push(`${unitName} 부목자`);
    }
  });

  return labels;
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

export interface FormatOrgChartTextOptions {
  workspaceName?: string;
  termName: string;
  orgChart: OrgChartConfig;
  displayRoleGroups: OrgExecutiveRoleGroup[];
  members: Member[];
}

/**
 * 화면 조직도 표시 기준과 동일한 SSOT로 카카오톡/문서 공유용 평문 텍스트를 생성한다.
 */
export function formatOrgChartAsText(
  options: FormatOrgChartTextOptions
): string {
  const { workspaceName, termName, orgChart, displayRoleGroups, members } =
    options;
  const memberById = new Map(members.map((m) => [m.id, m]));

  const titleSubject = [termName.trim(), workspaceName?.trim()]
    .filter(Boolean)
    .join(' ');
  const lines: string[] = [`[${titleSubject} 조직도]`, ''];

  // 1. 총괄 리더십
  const pastorTitle = orgChart.pastor.roleTitle?.trim() || '담당 교역자';
  const pastorName =
    (orgChart.pastor.memberId &&
      memberById.get(orgChart.pastor.memberId)?.name?.trim()) ||
    orgChart.pastor.name?.trim() ||
    '미지정';
  const pastorNote = orgChart.pastor.note?.trim();

  const deaconTitle = orgChart.directorDeacon.roleTitle?.trim() || '부장집사';
  const deaconName =
    (orgChart.directorDeacon.memberId &&
      memberById.get(orgChart.directorDeacon.memberId)?.name?.trim()) ||
    orgChart.directorDeacon.name?.trim() ||
    '미지정';
  const deaconNote = orgChart.directorDeacon.note?.trim();

  lines.push('1. 총괄 리더십');
  lines.push(
    `• ${pastorTitle}: ${pastorName}${pastorNote ? ` (${pastorNote})` : ''}`
  );
  lines.push(
    `• ${deaconTitle}: ${deaconName}${deaconNote ? ` (${deaconNote})` : ''}`
  );
  lines.push('');

  // 2. 행정팀
  lines.push('2. 행정팀');
  lines.push('[회장 · 임원단]');
  if (displayRoleGroups.length === 0) {
    lines.push('• 등록된 임원 없음');
  } else {
    displayRoleGroups.forEach(({ role, members: roleMembers }) => {
      const names =
        roleMembers.length > 0
          ? roleMembers.map((m) => m.name).join(', ')
          : '미지정';
      lines.push(`• ${role.name}: ${names}`);
    });
  }
  lines.push('');

  if (orgChart.functionalTeams.length === 0) {
    lines.push('[기능팀]');
    lines.push('• 등록된 기능팀 없음');
  } else {
    lines.push(`[기능팀 (${orgChart.functionalTeams.length}개 팀)]`);
    orgChart.functionalTeams.forEach((team, idx) => {
      if (idx > 0) lines.push('');
      const lead = team.leadMemberId
        ? memberById.get(team.leadMemberId)
        : undefined;
      const subLead = team.subLeadMemberId
        ? memberById.get(team.subLeadMemberId)
        : undefined;
      const teamMemberNames = (team.memberNames || [])
        .map((n) => n.trim())
        .filter(Boolean);
      const teamCount =
        (lead ? 1 : 0) + (subLead ? 1 : 0) + teamMemberNames.length;
      lines.push(`• ${team.name}${teamCount > 0 ? ` (${teamCount}명)` : ''}`);
      lines.push(
        `  - 팀장: ${lead?.name || '미지정'}${
          subLead ? ` / 부팀장: ${subLead.name}` : ''
        }`
      );
      if (teamMemberNames.length > 0) {
        lines.push(`  - 팀원: ${teamMemberNames.join(', ')}`);
      }
    });
  }
  lines.push('');

  // 3. 목양팀
  const computedMokjangTotal = orgChart.mokjangUnits.reduce((sum, unit) => {
    const leader = unit.leaderMemberId
      ? memberById.get(unit.leaderMemberId)
      : undefined;
    const assistants = (unit.assistantMemberIds || [])
      .map((id) => memberById.get(id))
      .filter((m): m is Member => Boolean(m));
    const unitMemberNames = (unit.memberNames || [])
      .map((n) => n.trim())
      .filter(Boolean);
    const unitCount =
      Number(unit.memberCount) ||
      (leader ? 1 : 0) + assistants.length + unitMemberNames.length;
    return sum + unitCount;
  }, 0);
  const statsTotal = computeOrgChartStats(orgChart).totalMokjangMembers;
  const totalMembers = statsTotal > 0 ? statsTotal : computedMokjangTotal;

  lines.push(
    `3. 목양팀 (${orgChart.mokjangUnits.length}개 목장${
      totalMembers > 0 ? ` · 총 ${totalMembers}명` : ''
    })`
  );
  if (orgChart.mokjangUnits.length === 0) {
    lines.push('• 등록된 목장 없음');
  } else {
    orgChart.mokjangUnits.forEach((unit, idx) => {
      if (idx > 0) lines.push('');
      const leader = unit.leaderMemberId
        ? memberById.get(unit.leaderMemberId)
        : undefined;
      const assistants = (unit.assistantMemberIds || [])
        .map((id) => memberById.get(id))
        .filter((m): m is Member => Boolean(m));
      const unitMemberNames = (unit.memberNames || [])
        .map((n) => n.trim())
        .filter(Boolean);
      const unitCount =
        Number(unit.memberCount) ||
        (leader ? 1 : 0) + assistants.length + unitMemberNames.length;
      const note = unit.note?.trim();
      const metaParts = [
        ...(unitCount > 0 ? [`${unitCount}명`] : []),
        ...(note ? [note] : []),
      ];
      lines.push(
        `• ${unit.name}${metaParts.length > 0 ? ` (${metaParts.join(' · ')})` : ''}`
      );
      lines.push(
        `  - 목자: ${leader?.name || '미지정'}${
          assistants.length > 0
            ? ` / 부목자: ${assistants.map((a) => a.name).join(', ')}`
            : ''
        }`
      );
      if (unitMemberNames.length > 0) {
        lines.push(`  - 목원: ${unitMemberNames.join(', ')}`);
      }
    });
  }

  return lines.join('\n').trim();
}
