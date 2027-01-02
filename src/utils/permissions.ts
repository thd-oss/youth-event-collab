import {
  AppSnapshot,
  DriveFolderAccessRole,
  Member,
  MemberStandingRole,
  StandingRoleCapabilities,
  StandingRoleDef,
  TaskItem,
  TfAssignment,
  TfRoleDef,
} from '../types/domain';
import type { MokjangGroup } from '../finance/types/finance';
import { resolveOrgChartPresidentRole } from './orgChartDisplay';

export interface MemberPermissionSummary extends StandingRoleCapabilities {
  standingRoles: StandingRoleDef[];
  canManageFinance: boolean;
  canAccessLockedOrgChart: boolean;
  isPrimaryTfContact: boolean;
}

export function getMemberStandingRoles(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): StandingRoleDef[] {
  const roleIds = new Set(
    snapshot.memberStandingRoles
      .filter((msr) => msr.termId === termId && msr.memberId === memberId)
      .map((msr) => msr.standingRoleId)
  );
  return snapshot.standingRoles
    .filter((role) => role.termId === termId && roleIds.has(role.id))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * 해당 회기의 TF–임원 대표 소통 창구 직책(기본: 회장)을 조직도 SSOT 규칙으로 조회한다.
 * - 조직도 임원단 중 '회장'('부회장' 제외)을 최우선으로 반환하고, 미존재 시 isPrimaryTfContact · 임원단 첫 직책 순으로 폴백한다.
 */
export function getPrimaryTfContactStandingRole(
  snapshot: AppSnapshot,
  termId: string
): StandingRoleDef | undefined {
  return resolveOrgChartPresidentRole(snapshot, termId);
}

/**
 * TF 배정 레코드가 행사 TF장(관리 권한)인지 판별한다.
 * - 개별 배정의 isTfLead 플래그가 명시되면 우선 사용하고, 미설정 레코드는 tfRoleId 권한으로 폴백한다.
 */
export function isAssignmentTfLead(
  snapshot: AppSnapshot,
  assignment: TfAssignment
): boolean {
  if (typeof assignment.isTfLead === 'boolean') {
    return assignment.isTfLead;
  }
  const role = snapshot.tfRoles.find((r) => r.id === assignment.tfRoleId);
  return Boolean(role?.capabilities.canManageEventTasks);
}

/**
 * TF 배정 레코드의 표시 역할명을 반환한다 (자유 입력 customRoleLabel 우선).
 */
export function getAssignmentRoleLabel(
  snapshot: AppSnapshot,
  assignment: TfAssignment
): string {
  const custom = assignment.customRoleLabel?.trim();
  if (custom) return custom;
  const role = snapshot.tfRoles.find((r) => r.id === assignment.tfRoleId);
  return role?.name || 'TF 참여';
}

export function getMemberEffectiveCapabilities(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): MemberPermissionSummary {
  const roles = getMemberStandingRoles(snapshot, termId, memberId);
  const primaryContactRole = getPrimaryTfContactStandingRole(snapshot, termId);
  const termRoles = snapshot.standingRoles.filter((r) => r.termId === termId);
  const hasExplicitOrgLockConfig = termRoles.some(
    (r) => typeof r.capabilities.canAccessLockedOrgChart === 'boolean'
  );
  const isOrgChartPastor = snapshot.orgChart?.pastor?.memberId === memberId;
  const canAccessLockedOrgChart =
    isOrgChartPastor ||
    roles.some((r) =>
      typeof r.capabilities.canAccessLockedOrgChart === 'boolean'
        ? r.capabilities.canAccessLockedOrgChart
        : !hasExplicitOrgLockConfig &&
          r.capabilities.canManageTerm &&
          r.sortOrder <= 2
    );

  return {
    standingRoles: roles,
    canManageTerm: roles.some((r) => r.capabilities.canManageTerm),
    canManageAllEvents: roles.some((r) => r.capabilities.canManageAllEvents),
    canReceiveHandoff: roles.some((r) => r.capabilities.canReceiveHandoff),
    canSendReminders: roles.some((r) => r.capabilities.canSendReminders),
    canManageFinance: roles.some((r) =>
      typeof r.capabilities.canManageFinance === 'boolean'
        ? r.capabilities.canManageFinance
        : r.capabilities.canManageTerm
    ),
    canAccessLockedOrgChart,
    isPrimaryTfContact: Boolean(
      primaryContactRole && roles.some((r) => r.id === primaryContactRole.id)
    ),
  };
}

/** 현재 조직도가 비공개 잠금 상태인지 반환 */
export function isOrgChartLocked(snapshot: AppSnapshot): boolean {
  return Boolean(snapshot.orgChart?.isLocked);
}

/**
 * 조직도 비공개 잠금 설정·해제 및 잠금 상태 열람·편집 권한 정본 규칙.
 * - 직책의 canAccessLockedOrgChart 권한 보유자 (회장·부회장·교역자)
 * - 조직도 담당 교역자(orgChart.pastor.memberId)
 */
export function canManageOrgChartLock(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  return getMemberEffectiveCapabilities(snapshot, termId, memberId)
    .canAccessLockedOrgChart;
}

/**
 * 현재 시점에 해당 멤버가 조직도 본문을 열람할 수 있는지 판별한다.
 * - 공개 상태: 전 멤버 열람 가능
 * - 비공개 잠금 상태: 잠금 권한 보유자(회장·부회장·교역자)만 열람 가능
 */
export function canViewOrgChart(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  if (!isOrgChartLocked(snapshot)) return true;
  return canManageOrgChartLock(snapshot, termId, memberId);
}

/**
 * 현재 시점에 해당 멤버가 조직도를 편집할 수 있는지 판별한다.
 * - 비공개 잠금 상태: 잠금 권한 보유자(회장·부회장·교역자)만 편집 가능
 * - 공개 상태: 임원 관리/재정 권한자 또는 잠금 권한 보유자 편집 가능
 */
export function canEditOrgChart(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  const caps = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (isOrgChartLocked(snapshot)) {
    return caps.canAccessLockedOrgChart;
  }
  return Boolean(
    caps.canAccessLockedOrgChart ||
      caps.canManageAllEvents ||
      caps.canManageTerm ||
      caps.canManageFinance
  );
}

/**
 * 월례회 회의록 작성·편집 권한 정본 규칙.
 * - 상시 임원단 전원(회장·부회장·회계·서기·총무 등)
 * - 담당 교역자(orgChart.pastor) 및 부장집사(orgChart.directorDeacon)
 */
export function canEditMonthlyMeetings(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  const caps = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (
    caps.standingRoles.length > 0 ||
    caps.canManageAllEvents ||
    caps.canManageTerm
  ) {
    return true;
  }
  if (snapshot.orgChart?.pastor?.memberId === memberId) return true;
  if (snapshot.orgChart?.directorDeacon?.memberId === memberId) return true;
  return false;
}

/**
 * 청년부 회칙 편집 권한 정본 규칙 (전 가입자 열람·이력 조회 가능, 편집은 임원·교역자만 허용).
 */
export function canEditDepartmentBylaws(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  const caps = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (
    caps.standingRoles.length > 0 ||
    caps.canManageAllEvents ||
    caps.canManageTerm
  ) {
    return true;
  }
  if (snapshot.orgChart?.pastor?.memberId === memberId) return true;
  return false;
}

/**
 * 홈 '당일 런시트' 전체 열람·편집·위임·루틴 관리 권한 (임원·교역자·관리/알림 권한자).
 * 일반 리더(목자·TF원)는 false이며 본인에게 위임된 항목만 홈에서 확인·완료 체크 가능.
 */
export function canManageDayRunSheet(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  const caps = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (
    caps.standingRoles.length > 0 ||
    caps.canManageTerm ||
    caps.canManageAllEvents ||
    caps.canSendReminders
  ) {
    return true;
  }
  if (snapshot.orgChart?.pastor?.memberId === memberId) return true;
  return false;
}

export interface MemberMokjangAccess {
  /** 회계·임원 등 전체 목장 사역비 조회 권한 여부 */
  canViewAll: boolean;
  /** 현재 사용자가 권한을 가진 목장 목록 (목자·부목자는 본인 목장만, 회계·임원은 전체) */
  accessibleMokjangs: MokjangGroup[];
  /** 본인이 목자/부목자로 직접 소속된 목장 ID 집합 */
  myOwnedMokjangIds: Set<string>;
}

/**
 * 목장 사역비(심방비·회식비) 열람 권한을 단일 규칙으로 판별한다.
 * - 회계/관리 권한 보유자: 전체 목장 조회 가능
 * - 일반 목자/부목자: 본인에게 권한이 연결된 목장만 조회 가능
 */
export function getMemberMokjangAccess(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string,
  mokjangs: MokjangGroup[]
): MemberMokjangAccess {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  const member = snapshot.members.find((m) => m.id === memberId);
  const myOwnedMokjangIds = new Set<string>();

  // 1) 회계 모듈 MokjangGroup 의 직접 ID / 이름 매칭
  mokjangs.forEach((mj) => {
    if (mj.leaderMemberId === memberId) {
      myOwnedMokjangIds.add(mj.id);
      return;
    }
    if (mj.assistantMemberIds?.includes(memberId)) {
      myOwnedMokjangIds.add(mj.id);
      return;
    }
    if (member && mj.leaderName && mj.leaderName.includes(member.name)) {
      myOwnedMokjangIds.add(mj.id);
    }
  });

  // 2) 조직도 목양팀 단위 연결 매칭 (mokjangId 미지정 신규 목장도 unit.id 기준으로 매칭)
  snapshot.orgChart?.mokjangUnits.forEach((unit) => {
    const canonicalId = (unit.mokjangId || unit.id || '').trim();
    if (!canonicalId) return;
    if (
      unit.leaderMemberId === memberId ||
      unit.assistantMemberIds?.includes(memberId)
    ) {
      myOwnedMokjangIds.add(canonicalId);
    }
  });

  const canViewAll =
    cap.canManageFinance || cap.canManageTerm || cap.canManageAllEvents;

  const accessibleMokjangs = canViewAll
    ? mokjangs
    : mokjangs.filter((mj) => myOwnedMokjangIds.has(mj.id));

  return {
    canViewAll,
    accessibleMokjangs,
    myOwnedMokjangIds,
  };
}

export function getMemberTfRoleForEvent(
  snapshot: AppSnapshot,
  eventId: string,
  memberId: string
): TfRoleDef | undefined {
  const assignment = snapshot.tfAssignments.find(
    (a) => a.eventId === eventId && a.memberId === memberId
  );
  if (!assignment) return undefined;
  return snapshot.tfRoles.find((r) => r.id === assignment.tfRoleId);
}

export function isDirectlyAssignedToTask(
  task: TaskItem,
  memberId: string
): boolean {
  return (
    task.assigneeMemberId === memberId ||
    Boolean(task.assigneeMemberIds?.includes(memberId)) ||
    (task.checklist || []).some((c) =>
      Boolean(c.assigneeMemberIds?.includes(memberId))
    )
  );
}

/**
 * 전체 행사 내부 콘텐츠(업무·댓글·TF 회의록·드라이브 자료) 열람 권한 정본 규칙.
 * - 상시 임원단 전원, 회기/전 행사 관리자, 조직도 담당 교역자
 */
export function canViewAllEventContents(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): boolean {
  const caps = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  return Boolean(
    caps.standingRoles.length > 0 ||
      caps.canManageTerm ||
      caps.canManageAllEvents ||
      snapshot.orgChart?.pastor?.memberId === memberId
  );
}

/**
 * 특정 행사의 내부 콘텐츠(업무·댓글·TF 회의록·드라이브 자료) 열람 권한 정본 규칙.
 * - 임원·교역자(전체 열람)
 * - 해당 행사 TF 배정자
 * - 해당 행사 드라이브 폴더 권한 보유자(role !== 'none')
 * - 해당 행사 업무 또는 체크리스트 직접 담당자
 */
export function canViewEventContent(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  if (canViewAllEventContents(snapshot, termId, memberId)) return true;
  if (
    snapshot.tfAssignments.some(
      (a) => a.eventId === eventId && a.memberId === memberId
    )
  ) {
    return true;
  }
  if (
    (snapshot.driveFolderPermissions || []).some(
      (p) =>
        p.eventId === eventId && p.memberId === memberId && p.role !== 'none'
    )
  ) {
    return true;
  }
  return snapshot.tasks.some(
    (t) => t.eventId === eventId && isDirectlyAssignedToTask(t, memberId)
  );
}

/**
 * 특정 행사 업무 열람 권한 정본 규칙.
 * - 해당 행사 콘텐츠 열람 권한자 또는 해당 업무/체크리스트 직접 담당자
 */
export function canViewEventTask(
  snapshot: AppSnapshot,
  termId: string,
  task: TaskItem,
  memberId: string
): boolean {
  return (
    canViewEventContent(snapshot, termId, task.eventId, memberId) ||
    isDirectlyAssignedToTask(task, memberId)
  );
}

export function canManageEventTasks(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (cap.canManageAllEvents) return true;
  const assignment = snapshot.tfAssignments.find(
    (a) => a.eventId === eventId && a.memberId === memberId
  );
  return assignment ? isAssignmentTfLead(snapshot, assignment) : false;
}

export function canSendEventReminders(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (cap.canSendReminders || cap.canManageAllEvents) return true;
  // 해당 행사 TF에 소속된 모든 팀원은 자기 TF의 진행 변동·공지 푸시를 발송할 수 있음
  const isEventTfMember = snapshot.tfAssignments.some(
    (a) => a.eventId === eventId && a.memberId === memberId
  );
  if (isEventTfMember) return true;
  const tfRole = getMemberTfRoleForEvent(snapshot, eventId, memberId);
  return Boolean(tfRole?.capabilities.canSendTfReminders);
}

export function canActOnTaskHandoff(
  snapshot: AppSnapshot,
  termId: string,
  task: TaskItem,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  // 회장(대표 소통 창구) 및 전 행사 관리자는 모든 TF 요청을 접수·처리·내부 배분 가능
  if (cap.isPrimaryTfContact || cap.canManageAllEvents) return true;
  if (task.ownerKind === 'STANDING_ROLE') {
    // 회장이 내부 실무 임원에게 배분한 건은 해당 배분 직책 보유자가 처리 가능
    if (task.delegatedStandingRoleId) {
      return cap.standingRoles.some((r) => r.id === task.delegatedStandingRoleId);
    }
    if (task.targetStandingRoleId) {
      return cap.standingRoles.some((r) => r.id === task.targetStandingRoleId);
    }
  }
  return false;
}

/**
 * 행사(TF) 드라이브 폴더의 접근 권한을 관리(부여·변경·회수)할 수 있는 권한 여부.
 * - 회기 구조 관리자, 전 행사 관리자, 해당 행사 TF장(업무 관리 권한 보유)만 가능.
 */
export function canManageEventDriveAccess(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (cap.canManageTerm || cap.canManageAllEvents) return true;
  const assignment = snapshot.tfAssignments.find(
    (a) => a.eventId === eventId && a.memberId === memberId
  );
  return assignment ? isAssignmentTfLead(snapshot, assignment) : false;
}

export interface EffectiveDriveFolderAccess {
  role: DriveFolderAccessRole;
  isManager: boolean;
  isExplicit: boolean;
  isTfMember: boolean;
  reasonLabel: string;
}

/**
 * 단일 규칙으로 특정 멤버의 행사(TF) 드라이브 폴더 최종 접근 권한을 계산한다.
 * 1) 관리 권한 보유자(임원 관리자 / 해당 행사 TF장)는 잠김 방지를 위해 항상 'writer' 보장
 * 2) 명시적 DriveFolderPermission 규칙이 있으면 해당 권한('none' | 'reader' | 'writer') 적용
 * 3) 기본 정책: 해당 행사 TF 참여 멤버는 'writer', 미배정 리더는 'none'
 */
export function getEffectiveDriveFolderAccess(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): EffectiveDriveFolderAccess {
  const isTfMember = snapshot.tfAssignments.some(
    (a) => a.eventId === eventId && a.memberId === memberId
  );

  if (canManageEventDriveAccess(snapshot, termId, eventId, memberId)) {
    return {
      role: 'writer',
      isManager: true,
      isExplicit: false,
      isTfMember,
      reasonLabel: '관리 권한(자동 편집)',
    };
  }

  const explicit = (snapshot.driveFolderPermissions || []).find(
    (p) => p.eventId === eventId && p.memberId === memberId
  );
  if (explicit) {
    return {
      role: explicit.role,
      isManager: false,
      isExplicit: true,
      isTfMember,
      reasonLabel:
        explicit.role === 'writer'
          ? '지정 편집'
          : explicit.role === 'reader'
          ? '지정 보기'
          : '접근 제한',
    };
  }

  if (isTfMember) {
    return {
      role: 'writer',
      isManager: false,
      isExplicit: false,
      isTfMember: true,
      reasonLabel: 'TF 기본 편집',
    };
  }

  return {
    role: 'none',
    isManager: false,
    isExplicit: false,
    isTfMember: false,
    reasonLabel: '미부여',
  };
}

/**
 * 해당 회기에 회기 구조 관리자(canManageTerm) 권한을 보유한 멤버가 0명이 되는지 판별하는 공용 SSOT 가드.
 * 리더 편집, 임원 직책 편집·삭제, 조직도 저장 모두 동일 규칙을 사용한다.
 */
export function wouldLeaveZeroTermAdmins(
  snapshot: AppSnapshot,
  termId: string,
  nextMemberStandingRoles: ReadonlyArray<MemberStandingRole>,
  nextStandingRoles?: ReadonlyArray<StandingRoleDef>,
  nextMembers?: ReadonlyArray<Member>
): boolean {
  const rolesSource = nextStandingRoles ?? snapshot.standingRoles;
  const adminRoleIds = new Set(
    rolesSource
      .filter((r) => r.termId === termId && r.capabilities.canManageTerm)
      .map((r) => r.id)
  );
  if (adminRoleIds.size === 0) return true;

  const membersSource = nextMembers ?? snapshot.members;
  const activeMemberIds = new Set(membersSource.map((m) => m.id));
  const adminMemberCount = new Set(
    nextMemberStandingRoles
      .filter(
        (msr) =>
          msr.termId === termId &&
          adminRoleIds.has(msr.standingRoleId) &&
          activeMemberIds.has(msr.memberId)
      )
      .map((msr) => msr.memberId)
  ).size;

  return adminMemberCount === 0;
}

/**
 * 임원 직책 삭제 시 업무·알림 규칙·행사 템플릿에 남은 죽은 직책 ID 참조를 원자적으로 정리·재매핑한다.
 */
export function cleanupDeletedStandingRoleRefs(
  snapshot: AppSnapshot,
  deletedRoleIds: ReadonlySet<string>,
  termId: string,
  remainingStandingRoles: ReadonlyArray<StandingRoleDef>
): Pick<AppSnapshot, 'tasks' | 'notificationRules' | 'eventTemplates'> {
  if (deletedRoleIds.size === 0) {
    return {
      tasks: snapshot.tasks,
      notificationRules: snapshot.notificationRules,
      eventTemplates: snapshot.eventTemplates,
    };
  }

  const fallbackRoleId = remainingStandingRoles
    .filter((r) => r.termId === termId && !deletedRoleIds.has(r.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)[0]?.id;

  const tasks = snapshot.tasks.map((task) => {
    const deadTarget = Boolean(
      task.targetStandingRoleId && deletedRoleIds.has(task.targetStandingRoleId)
    );
    const deadDelegated = Boolean(
      task.delegatedStandingRoleId &&
        deletedRoleIds.has(task.delegatedStandingRoleId)
    );
    if (!deadTarget && !deadDelegated) return task;
    return {
      ...task,
      targetStandingRoleId: deadTarget
        ? task.ownerKind === 'STANDING_ROLE'
          ? fallbackRoleId
          : undefined
        : task.targetStandingRoleId,
      delegatedStandingRoleId: deadDelegated
        ? undefined
        : task.delegatedStandingRoleId,
    };
  });

  const notificationRules = snapshot.notificationRules.map((rule) =>
    rule.customStandingRoleId && deletedRoleIds.has(rule.customStandingRoleId)
      ? { ...rule, customStandingRoleId: undefined }
      : rule
  );

  const eventTemplates = snapshot.eventTemplates.map((tpl) => {
    if (tpl.termId !== termId) return tpl;
    let changed = false;
    const nextTasks = tpl.tasks.map((tt) => {
      const deadTarget = Boolean(
        tt.targetStandingRoleId && deletedRoleIds.has(tt.targetStandingRoleId)
      );
      const hasDeadRule = (tt.defaultRules || []).some(
        (r) =>
          r.customStandingRoleId && deletedRoleIds.has(r.customStandingRoleId)
      );
      if (!deadTarget && !hasDeadRule) return tt;
      changed = true;
      return {
        ...tt,
        targetStandingRoleId: deadTarget
          ? tt.ownerKind === 'STANDING_ROLE'
            ? fallbackRoleId
            : undefined
          : tt.targetStandingRoleId,
        defaultRules: (tt.defaultRules || []).map((r) =>
          r.customStandingRoleId && deletedRoleIds.has(r.customStandingRoleId)
            ? { ...r, customStandingRoleId: undefined }
            : r
        ),
      };
    });
    return changed ? { ...tpl, tasks: nextTasks } : tpl;
  });

  return { tasks, notificationRules, eventTemplates };
}

/**
 * 이메일 미입력 신규 리더 등록 시 사용하는 단일 임시 이메일 규칙 (운영·조직도 SSOT).
 */
export function buildPlaceholderMemberEmail(seed: string): string {
  const normalized = seed
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9가-힣._-]/g, '');
  const prefix = normalized || `leader${Date.now().toString(36)}`;
  return `${prefix}@youth.church`;
}

/**
 * 조직도 선등록 미가입 임시 이메일(`@youth.church`) 여부 판별.
 */
export function isPlaceholderMemberEmail(email?: string): boolean {
  const clean = (email || '').trim().toLowerCase();
  return !clean || clean.endsWith('@youth.church');
}

/**
 * 사람 이름 매칭용 정규화 (괄호 부가 표기 제거 + 공백 제거 + 소문자화).
 */
export function normalizePersonNameForMatch(raw?: string): string {
  return (raw || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

/**
 * 승인 대기 요청의 실명/구글 이름과 조직도 미가입(@youth.church) 명단을 안전하게 자동 매칭한다.
 * - 오매칭을 막기 위해 정확 일치 또는 2자 이상 포함 결과가 유일(1명)할 때만 반환한다.
 */
export function matchUnjoinedOrgMember(
  candidates: ReadonlyArray<Member>,
  requestName?: string,
  googleName?: string,
  excludeIds?: ReadonlySet<string>
): Member | null {
  const pool = excludeIds
    ? candidates.filter((m) => !excludeIds.has(m.id))
    : candidates;
  if (pool.length === 0) return null;

  const findUniqueExact = (targetRaw?: string): Member | null => {
    const target = normalizePersonNameForMatch(targetRaw);
    if (!target) return null;
    const hits = pool.filter(
      (m) => normalizePersonNameForMatch(m.name) === target
    );
    return hits.length === 1 ? hits[0] : null;
  };

  const exactByReq = findUniqueExact(requestName);
  if (exactByReq) return exactByReq;

  const exactByGoogle = findUniqueExact(googleName);
  if (exactByGoogle) return exactByGoogle;

  const normReq = normalizePersonNameForMatch(requestName);
  if (normReq.length >= 2) {
    const includedHits = pool.filter((m) => {
      const mNorm = normalizePersonNameForMatch(m.name);
      return mNorm.length >= 2 && normReq.includes(mNorm);
    });
    if (includedHits.length === 1) return includedHits[0];
  }

  return null;
}
