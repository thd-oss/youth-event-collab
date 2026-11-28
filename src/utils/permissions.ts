import {
  AppSnapshot,
  DriveFolderAccessRole,
  StandingRoleCapabilities,
  StandingRoleDef,
  TaskItem,
  TfRoleDef,
} from '../types/domain';

export interface MemberPermissionSummary extends StandingRoleCapabilities {
  standingRoles: StandingRoleDef[];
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

export function getMemberEffectiveCapabilities(
  snapshot: AppSnapshot,
  termId: string,
  memberId: string
): MemberPermissionSummary {
  const roles = getMemberStandingRoles(snapshot, termId, memberId);
  return {
    standingRoles: roles,
    canManageTerm: roles.some((r) => r.capabilities.canManageTerm),
    canManageAllEvents: roles.some((r) => r.capabilities.canManageAllEvents),
    canReceiveHandoff: roles.some((r) => r.capabilities.canReceiveHandoff),
    canSendReminders: roles.some((r) => r.capabilities.canSendReminders),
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

export function canManageEventTasks(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (cap.canManageAllEvents) return true;
  const tfRole = getMemberTfRoleForEvent(snapshot, eventId, memberId);
  return Boolean(tfRole?.capabilities.canManageEventTasks);
}

export function canSendEventReminders(
  snapshot: AppSnapshot,
  termId: string,
  eventId: string,
  memberId: string
): boolean {
  const cap = getMemberEffectiveCapabilities(snapshot, termId, memberId);
  if (cap.canSendReminders || cap.canManageAllEvents) return true;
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
  if (cap.canManageAllEvents) return true;
  if (task.ownerKind === 'STANDING_ROLE' && task.targetStandingRoleId) {
    return cap.standingRoles.some((r) => r.id === task.targetStandingRoleId);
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
  const tfRole = getMemberTfRoleForEvent(snapshot, eventId, memberId);
  return Boolean(tfRole?.capabilities.canManageEventTasks);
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
