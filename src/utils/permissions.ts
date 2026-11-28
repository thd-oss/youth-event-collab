import {
  AppSnapshot,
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
