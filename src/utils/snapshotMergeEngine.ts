import {
  AppSnapshot,
  DepartmentBylaws,
  DepartmentBylawsRevision,
  MeetingNote,
  TaskAttachmentLink,
  TaskChecklistItem,
  TaskItem,
} from '../types/domain';
import { mergeMeetingNoteFieldLevel } from './meetingMergeUtils';

interface IdentifiableEntity {
  id: string;
  updatedAt?: string;
}

export interface ThreeWayMergeResult {
  merged: AppSnapshot;
  /** 원격 최신본의 변경(추가·수정·삭제)이 병합 결과에 반영되었는지 여부 */
  mergedRemoteChanges: boolean;
  /** 동일 엔티티를 양쪽이 동시에 수정·충돌해 최신 updatedAt 기준으로 해소한 건수 */
  conflictedEntities: number;
}

function stableJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function pickNewerEntity<T extends IdentifiableEntity>(
  local: T,
  remote: T
): { chosen: T; pickedRemote: boolean } {
  const localTs =
    typeof local.updatedAt === 'string' ? Date.parse(local.updatedAt) : NaN;
  const remoteTs =
    typeof remote.updatedAt === 'string' ? Date.parse(remote.updatedAt) : NaN;

  if (Number.isFinite(localTs) && Number.isFinite(remoteTs)) {
    if (remoteTs > localTs) {
      return { chosen: remote, pickedRemote: true };
    }
    return { chosen: local, pickedRemote: false };
  }
  // updatedAt 비교가 불가능한 엔티티는 방금 저장을 요청한 로컬 변경을 우선
  return { chosen: local, pickedRemote: false };
}

function mergeEntityArrayThreeWay<T extends IdentifiableEntity>(
  baseArr: T[] | undefined,
  localArr: T[] | undefined,
  remoteArr: T[] | undefined,
  conflictResolver?: (base: T | undefined, local: T, remote: T) => T
): {
  items: T[];
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  const safeLocal = Array.isArray(localArr) ? localArr : [];
  const safeRemote = Array.isArray(remoteArr) ? remoteArr : [];

  // 기준 스냅샷(base)이 없으면 양쪽 합집합 (원격 전용 항목은 보존, 동일 ID는 로컬 우선)
  if (!Array.isArray(baseArr)) {
    const localMap = new Map(safeLocal.map((item) => [item.id, item]));
    const items: T[] = [...safeLocal];
    let mergedRemoteChanges = false;

    for (const remoteItem of safeRemote) {
      if (!localMap.has(remoteItem.id)) {
        items.push(remoteItem);
        mergedRemoteChanges = true;
      }
    }
    return { items, mergedRemoteChanges, conflictedEntities: 0 };
  }

  const baseMap = new Map(baseArr.map((item) => [item.id, item]));
  const localMap = new Map(safeLocal.map((item) => [item.id, item]));
  const remoteMap = new Map(safeRemote.map((item) => [item.id, item]));

  // 로컬 순서를 우선 유지하되, 원격에만 새로 추가된 항목도 누락 없이 포함
  const orderedIds: string[] = [];
  const seenIds = new Set<string>();
  for (const item of safeLocal) {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      orderedIds.push(item.id);
    }
  }
  for (const item of safeRemote) {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      orderedIds.push(item.id);
    }
  }

  const items: T[] = [];
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  for (const id of orderedIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (!b) {
      // 양쪽 중 한쪽 또는 양쪽에서 신규 추가
      if (l && !r) {
        items.push(l);
      } else if (!l && r) {
        items.push(r);
        mergedRemoteChanges = true;
      } else if (l && r) {
        if (stableJsonEqual(l, r)) {
          items.push(l);
        } else if (conflictResolver) {
          const mergedItem = conflictResolver(undefined, l, r);
          items.push(mergedItem);
          if (!stableJsonEqual(mergedItem, l)) mergedRemoteChanges = true;
          conflictedEntities++;
        } else {
          const { chosen, pickedRemote } = pickNewerEntity(l, r);
          items.push(chosen);
          if (pickedRemote) mergedRemoteChanges = true;
          conflictedEntities++;
        }
      }
      continue;
    }

    // base에 존재하던 기존 엔티티
    if (!l && !r) {
      // 양쪽 모두 삭제
      continue;
    }

    if (!l && r) {
      // 로컬에서 삭제함: 원격이 수정하지 않았으면 삭제 유지, 원격이 수정했으면 데이터 유실 방지를 위해 원격본 보존
      if (stableJsonEqual(b, r)) {
        continue;
      }
      items.push(r);
      mergedRemoteChanges = true;
      conflictedEntities++;
      continue;
    }

    if (l && !r) {
      // 원격에서 삭제함: 로컬이 수정하지 않았으면 원격 삭제 반영, 로컬이 수정했으면 로컬 수정본 보존
      if (stableJsonEqual(b, l)) {
        mergedRemoteChanges = true;
        continue;
      }
      items.push(l);
      conflictedEntities++;
      continue;
    }

    // base, local, remote 모두 존재
    if (l && r) {
      const localChanged = !stableJsonEqual(b, l);
      const remoteChanged = !stableJsonEqual(b, r);

      if (!localChanged && !remoteChanged) {
        items.push(r);
      } else if (localChanged && !remoteChanged) {
        items.push(l);
      } else if (!localChanged && remoteChanged) {
        items.push(r);
        mergedRemoteChanges = true;
      } else if (stableJsonEqual(l, r)) {
        items.push(l);
      } else if (conflictResolver) {
        const mergedItem = conflictResolver(b, l, r);
        items.push(mergedItem);
        if (!stableJsonEqual(mergedItem, l)) mergedRemoteChanges = true;
        conflictedEntities++;
      } else {
        const { chosen, pickedRemote } = pickNewerEntity(l, r);
        items.push(chosen);
        if (pickedRemote) mergedRemoteChanges = true;
        conflictedEntities++;
      }
    }
  }

  return { items, mergedRemoteChanges, conflictedEntities };
}

function extractUpdatedAtTimestamp(val: unknown): number {
  if (
    val &&
    typeof val === 'object' &&
    'updatedAt' in val &&
    typeof (val as { updatedAt?: unknown }).updatedAt === 'string'
  ) {
    return Date.parse((val as { updatedAt: string }).updatedAt);
  }
  return NaN;
}

function mergeSingletonThreeWay<T>(
  baseVal: T | undefined,
  localVal: T,
  remoteVal: T
): {
  value: T;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  if (baseVal === undefined && localVal === undefined && remoteVal === undefined) {
    return { value: localVal, mergedRemoteChanges: false, conflictedEntities: 0 };
  }

  const localChanged = !stableJsonEqual(baseVal, localVal);
  const remoteChanged = !stableJsonEqual(baseVal, remoteVal);

  if (!localChanged && remoteChanged) {
    return { value: remoteVal, mergedRemoteChanges: true, conflictedEntities: 0 };
  }
  if (localChanged && !remoteChanged) {
    return { value: localVal, mergedRemoteChanges: false, conflictedEntities: 0 };
  }
  if (!localChanged && !remoteChanged) {
    return { value: remoteVal ?? localVal, mergedRemoteChanges: false, conflictedEntities: 0 };
  }
  if (stableJsonEqual(localVal, remoteVal)) {
    return { value: localVal, mergedRemoteChanges: false, conflictedEntities: 0 };
  }

  const localTs = extractUpdatedAtTimestamp(localVal);
  const remoteTs = extractUpdatedAtTimestamp(remoteVal);

  if (Number.isFinite(localTs) && Number.isFinite(remoteTs) && remoteTs > localTs) {
    return { value: remoteVal, mergedRemoteChanges: true, conflictedEntities: 1 };
  }
  return {
    value: localVal ?? remoteVal,
    mergedRemoteChanges: false,
    conflictedEntities: 1,
  };
}

function mergeRecordByUpdatedAtThreeWay<T extends { updatedAt?: string }>(
  baseRec: Record<string, T> | undefined,
  localRec: Record<string, T> | undefined,
  remoteRec: Record<string, T> | undefined
): {
  value: Record<string, T> | undefined;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  if (!baseRec && !localRec && !remoteRec) {
    return { value: undefined, mergedRemoteChanges: false, conflictedEntities: 0 };
  }
  const keys = new Set<string>([
    ...Object.keys(baseRec || {}),
    ...Object.keys(localRec || {}),
    ...Object.keys(remoteRec || {}),
  ]);
  if (keys.size === 0) {
    return { value: undefined, mergedRemoteChanges: false, conflictedEntities: 0 };
  }
  const merged: Record<string, T> = {};
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  for (const key of keys) {
    const res = mergeSingletonThreeWay(
      baseRec?.[key],
      localRec?.[key],
      remoteRec?.[key]
    );
    if (res.value !== undefined) {
      merged[key] = res.value;
    }
    if (res.mergedRemoteChanges) mergedRemoteChanges = true;
    conflictedEntities += res.conflictedEntities;
  }

  return {
    value: Object.keys(merged).length > 0 ? merged : undefined,
    mergedRemoteChanges,
    conflictedEntities,
  };
}

function mergeStringSetThreeWay(
  baseIds: string[] | undefined,
  localIds: string[] | undefined,
  remoteIds: string[] | undefined
): string[] | undefined {
  if (!baseIds && !localIds && !remoteIds) return undefined;
  const bSet = new Set(baseIds || []);
  const lList = localIds || [];
  const rList = remoteIds || [];
  const lSet = new Set(lList);
  const rSet = new Set(rList);

  const merged: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
    }
  };

  for (const id of [...lList, ...rList]) {
    const inB = bSet.has(id);
    const inL = lSet.has(id);
    const inR = rSet.has(id);
    if (!inB) {
      // 한쪽 또는 양쪽에서 신규 추가
      if (inL || inR) add(id);
    } else if (inL && inR) {
      // 양쪽 모두 유지
      add(id);
    }
    // inB && (!inL || !inR): 한쪽이 제거 → 제거 반영
  }
  return merged;
}

function mergeTaskChecklistItemFieldLevel(
  base: TaskChecklistItem | undefined,
  local: TaskChecklistItem,
  remote: TaskChecklistItem,
  preferRemoteOnConflict: boolean
): TaskChecklistItem {
  const pickField = <V,>(bVal: V | undefined, lVal: V, rVal: V): V => {
    if (base === undefined) {
      return preferRemoteOnConflict ? rVal : lVal;
    }
    const lChanged = !stableJsonEqual(bVal, lVal);
    const rChanged = !stableJsonEqual(bVal, rVal);
    if (!lChanged && rChanged) return rVal;
    if (lChanged && !rChanged) return lVal;
    if (stableJsonEqual(lVal, rVal)) return lVal;
    return preferRemoteOnConflict ? rVal : lVal;
  };

  const mergedAssignees = mergeStringSetThreeWay(
    base?.assigneeMemberIds,
    local.assigneeMemberIds,
    remote.assigneeMemberIds
  );

  return {
    id: local.id,
    text: pickField(base?.text, local.text, remote.text),
    done: pickField(base?.done, local.done, remote.done),
    ...(mergedAssignees && mergedAssignees.length > 0
      ? { assigneeMemberIds: mergedAssignees }
      : {}),
  };
}

/**
 * 단일 업무(TaskItem)의 필드 및 하위 체크리스트(checklist[].id)·첨부(attachments[].id)를
 * 3-Way 병합한다. 같은 업무에서 A가 체크 #1, B가 체크 #2를 동시에 체크해도 양쪽 모두 보존된다.
 */
export function mergeTaskItemThreeWay(
  base: TaskItem | undefined,
  local: TaskItem,
  remote: TaskItem
): TaskItem {
  const localTs = Date.parse(local.updatedAt || '');
  const remoteTs = Date.parse(remote.updatedAt || '');
  const preferRemote =
    Number.isFinite(localTs) && Number.isFinite(remoteTs) && remoteTs > localTs;

  const pickField = <K extends keyof TaskItem>(key: K): TaskItem[K] => {
    const lVal = local[key];
    const rVal = remote[key];
    if (!base) {
      return preferRemote ? rVal : lVal;
    }
    const bVal = base[key];
    const lChanged = !stableJsonEqual(bVal, lVal);
    const rChanged = !stableJsonEqual(bVal, rVal);
    if (!lChanged && rChanged) return rVal;
    if (lChanged && !rChanged) return lVal;
    if (stableJsonEqual(lVal, rVal)) return lVal;
    return preferRemote ? rVal : lVal;
  };

  const mergedChecklist = mergeEntityArrayThreeWay<TaskChecklistItem>(
    base?.checklist,
    local.checklist,
    remote.checklist,
    (bItem, lItem, rItem) =>
      mergeTaskChecklistItemFieldLevel(bItem, lItem, rItem, preferRemote)
  ).items;

  const mergedAttachments = mergeEntityArrayThreeWay<TaskAttachmentLink>(
    base?.attachments,
    local.attachments,
    remote.attachments
  ).items;

  const mergedAssigneeIds = mergeStringSetThreeWay(
    base?.assigneeMemberIds,
    local.assigneeMemberIds,
    remote.assigneeMemberIds
  );

  const mergedStatus = pickField('status');
  const effectiveStatus =
    mergedChecklist.length > 0 &&
    !base?.checklist?.every((c) => c.done) &&
    mergedChecklist.every((c) => c.done) &&
    mergedStatus !== 'DONE' &&
    !(base && base.status === 'DONE' && (local.status !== 'DONE' || remote.status !== 'DONE'))
      ? 'DONE'
      : mergedStatus;

  const latestUpdatedAt =
    preferRemote && remote.updatedAt
      ? remote.updatedAt
      : local.updatedAt || remote.updatedAt || new Date().toISOString();

  return {
    id: local.id,
    eventId: pickField('eventId'),
    phaseId: pickField('phaseId'),
    title: pickField('title'),
    description: pickField('description'),
    ownerKind: pickField('ownerKind'),
    targetStandingRoleId: pickField('targetStandingRoleId'),
    targetTfRoleId: pickField('targetTfRoleId'),
    assigneeMemberId:
      mergedAssigneeIds && mergedAssigneeIds.length > 0
        ? mergedAssigneeIds[0]
        : pickField('assigneeMemberId'),
    ...(mergedAssigneeIds ? { assigneeMemberIds: mergedAssigneeIds } : {}),
    dueDateMode: pickField('dueDateMode'),
    offsetDaysFromEvent: pickField('offsetDaysFromEvent'),
    dueDate: pickField('dueDate'),
    isDatePinned: pickField('isDatePinned'),
    status: effectiveStatus,
    requiresHandoff: pickField('requiresHandoff'),
    handoffStatus: pickField('handoffStatus'),
    delegatedStandingRoleId: pickField('delegatedStandingRoleId'),
    delegatedByMemberId: pickField('delegatedByMemberId'),
    delegatedAt: pickField('delegatedAt'),
    checklist: mergedChecklist,
    attachments: mergedAttachments,
    sortOrder: pickField('sortOrder'),
    createdAt: local.createdAt || remote.createdAt,
    updatedAt: latestUpdatedAt,
  };
}

/**
 * 기준 스냅샷(base), 로컬 수정본(local), 원격 최신본(remote)을 엔티티 ID 단위로 3-Way 자동 병합합니다.
 * 서로 다른 항목(예: A가 업무 수정 + B가 회의록 추가)을 동시에 편집해도 덮어쓰기(Lost Update) 없이 100% 보존합니다.
 */
export function mergeSnapshotsThreeWay(
  base: AppSnapshot | null,
  local: AppSnapshot,
  remote: AppSnapshot
): ThreeWayMergeResult {
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  const track = <R extends { mergedRemoteChanges: boolean; conflictedEntities: number }>(
    res: R
  ): R => {
    if (res.mergedRemoteChanges) mergedRemoteChanges = true;
    conflictedEntities += res.conflictedEntities;
    return res;
  };

  const workspace = track(
    mergeSingletonThreeWay(base?.workspace, local.workspace, remote.workspace)
  ).value;

  const ministryBudgetPolicy = track(
    mergeSingletonThreeWay(
      base?.ministryBudgetPolicy,
      local.ministryBudgetPolicy,
      remote.ministryBudgetPolicy
    )
  ).value;

  const orgChart = track(
    mergeSingletonThreeWay(base?.orgChart, local.orgChart, remote.orgChart)
  ).value;

  const bylawsMergedSingleton = track(
    mergeSingletonThreeWay(base?.bylaws, local.bylaws, remote.bylaws)
  ).value;
  const bylaws: DepartmentBylaws | undefined = (() => {
    if (!bylawsMergedSingleton) return undefined;
    const revMap = new Map<string, DepartmentBylawsRevision>();
    for (const src of [base?.bylaws, remote.bylaws, local.bylaws]) {
      for (const rev of src?.revisions || []) {
        if (rev?.id) revMap.set(rev.id, rev);
      }
    }
    const mergedRevisions = Array.from(revMap.values()).sort((a, b) => {
      const timeDiff = (b.revisedAt || '').localeCompare(a.revisedAt || '');
      if (timeDiff !== 0) return timeDiff;
      return b.version - a.version;
    });
    const maxRevVersion = mergedRevisions.reduce(
      (max, rev) => Math.max(max, Number(rev.version) || 0),
      0
    );
    return {
      ...bylawsMergedSingleton,
      version: Math.max(Number(bylawsMergedSingleton.version) || 1, maxRevVersion),
      revisions: mergedRevisions,
    };
  })();

  const mokjangFinanceByYear = track(
    mergeRecordByUpdatedAtThreeWay(
      base?.mokjangFinanceByYear,
      local.mokjangFinanceByYear,
      remote.mokjangFinanceByYear
    )
  ).value;

  const members = track(
    mergeEntityArrayThreeWay(base?.members, local.members, remote.members)
  ).items;
  const inviteCodes = track(
    mergeEntityArrayThreeWay(base?.inviteCodes, local.inviteCodes, remote.inviteCodes)
  ).items;
  const terms = track(
    mergeEntityArrayThreeWay(base?.terms, local.terms, remote.terms)
  ).items;
  const standingRoles = track(
    mergeEntityArrayThreeWay(
      base?.standingRoles,
      local.standingRoles,
      remote.standingRoles
    )
  ).items;
  const tfRoles = track(
    mergeEntityArrayThreeWay(base?.tfRoles, local.tfRoles, remote.tfRoles)
  ).items;
  const phases = track(
    mergeEntityArrayThreeWay(base?.phases, local.phases, remote.phases)
  ).items;
  const memberStandingRoles = track(
    mergeEntityArrayThreeWay(
      base?.memberStandingRoles,
      local.memberStandingRoles,
      remote.memberStandingRoles
    )
  ).items;
  const events = track(
    mergeEntityArrayThreeWay(base?.events, local.events, remote.events)
  ).items;
  const tfAssignments = track(
    mergeEntityArrayThreeWay(
      base?.tfAssignments,
      local.tfAssignments,
      remote.tfAssignments
    )
  ).items;
  const tasks = track(
    mergeEntityArrayThreeWay<TaskItem>(
      base?.tasks,
      local.tasks,
      remote.tasks,
      (b, l, r) => mergeTaskItemThreeWay(b, l, r)
    )
  ).items;
  const taskComments = track(
    mergeEntityArrayThreeWay(
      base?.taskComments,
      local.taskComments,
      remote.taskComments
    )
  ).items;
  const notificationRules = track(
    mergeEntityArrayThreeWay(
      base?.notificationRules,
      local.notificationRules,
      remote.notificationRules
    )
  ).items;
  const notificationLogs = track(
    mergeEntityArrayThreeWay(
      base?.notificationLogs,
      local.notificationLogs,
      remote.notificationLogs
    )
  ).items;
  const eventTemplates = track(
    mergeEntityArrayThreeWay(
      base?.eventTemplates,
      local.eventTemplates,
      remote.eventTemplates
    )
  ).items;
  const driveFiles = track(
    mergeEntityArrayThreeWay(base?.driveFiles, local.driveFiles, remote.driveFiles)
  ).items;
  const driveFolders = track(
    mergeEntityArrayThreeWay(
      base?.driveFolders,
      local.driveFolders,
      remote.driveFolders
    )
  ).items;
  const driveFolderPermissions = track(
    mergeEntityArrayThreeWay(
      base?.driveFolderPermissions,
      local.driveFolderPermissions,
      remote.driveFolderPermissions
    )
  ).items;
  const rotationSchedules = track(
    mergeEntityArrayThreeWay(
      base?.rotationSchedules,
      local.rotationSchedules,
      remote.rotationSchedules
    )
  ).items;
  const meetingNotes = track(
    mergeEntityArrayThreeWay<MeetingNote>(
      base?.meetingNotes,
      local.meetingNotes,
      remote.meetingNotes,
      (b, l, r) => mergeMeetingNoteFieldLevel(b, l, r)
    )
  ).items;
  const dayRunSheetItems = track(
    mergeEntityArrayThreeWay(
      base?.dayRunSheetItems,
      local.dayRunSheetItems,
      remote.dayRunSheetItems
    )
  ).items;
  const runSheetRoutinePresets = track(
    mergeEntityArrayThreeWay(
      base?.runSheetRoutinePresets,
      local.runSheetRoutinePresets,
      remote.runSheetRoutinePresets
    )
  ).items;

  return {
    merged: {
      workspace,
      members,
      inviteCodes,
      terms,
      standingRoles,
      tfRoles,
      phases,
      memberStandingRoles,
      events,
      tfAssignments,
      tasks,
      taskComments,
      notificationRules,
      notificationLogs,
      eventTemplates,
      driveFiles,
      driveFolders,
      driveFolderPermissions,
      rotationSchedules,
      meetingNotes,
      ministryBudgetPolicy,
      orgChart,
      ...(bylaws ? { bylaws } : {}),
      ...(mokjangFinanceByYear ? { mokjangFinanceByYear } : {}),
      ...(dayRunSheetItems.length > 0 ||
      local.dayRunSheetItems !== undefined ||
      remote.dayRunSheetItems !== undefined
        ? { dayRunSheetItems }
        : {}),
      ...(runSheetRoutinePresets.length > 0 ||
      local.runSheetRoutinePresets !== undefined ||
      remote.runSheetRoutinePresets !== undefined
        ? { runSheetRoutinePresets }
        : {}),
    },
    mergedRemoteChanges,
    conflictedEntities,
  };
}
