import { BlobNotFoundError, get } from '@vercel/blob';
import {
  AuthenticatedCaller,
  authenticateCaller,
} from './callerAuth.js';
import {
  CHURCH_MASTER_EMAIL,
  churchDriveFetch,
  getChurchDriveFolderIds,
} from './churchDriveAuth.js';

const SNAPSHOT_FILE_NAME = 'collab_snapshot.json';
const SNAPSHOT_MIME = 'application/json';
const REQUESTS_BLOB_PATH = 'queue/requests.json';
const SNAPSHOT_CACHE_TTL_MS = 20_000;
const ACCESS_QUEUE_CACHE_TTL_MS = 60_000;
const DRIVE_ALL_DRIVES_PARAMS =
  'supportsAllDrives=true&includeItemsFromAllDrives=true';
const DRIVE_SUPPORTS_ALL_DRIVES = 'supportsAllDrives=true';

export interface ServerMember {
  id: string;
  name: string;
  email: string;
  avatarColor?: string;
  phone?: string;
  active?: boolean;
  joinedAt?: string;
}

export interface ServerStandingRoleDef {
  id: string;
  termId: string;
  name: string;
  sortOrder: number;
  capabilities: {
    canManageTerm?: boolean;
    canManageAllEvents?: boolean;
    canReceiveHandoff?: boolean;
    canSendReminders?: boolean;
    canManageFinance?: boolean;
    canAccessLockedOrgChart?: boolean;
    isPrimaryTfContact?: boolean;
  };
}

export interface ServerMemberStandingRole {
  id: string;
  termId: string;
  memberId: string;
  standingRoleId: string;
}

export interface ServerTfAssignment {
  id: string;
  eventId: string;
  memberId: string;
  tfRoleId: string;
  isTfLead?: boolean;
}

export interface ServerTfRoleDef {
  id: string;
  capabilities?: {
    canManageEventTasks?: boolean;
  };
}

export interface ServerOrgChart {
  termId: string;
  pastor?: { memberId?: string; title?: string; displayName?: string };
  directorDeacon?: { memberId?: string; title?: string; displayName?: string };
  functionalTeams?: Array<Record<string, unknown>>;
  mokjangUnits?: Array<{
    id?: string;
    mokjangId?: string;
    leaderMemberId?: string;
    assistantMemberIds?: string[];
    [k: string]: unknown;
  }>;
  isLocked?: boolean;
  lockedAt?: string;
  lockedByMemberId?: string;
  lockedByName?: string;
  updatedAt?: string;
}

export interface ServerMokjangYearMirror {
  fiscalYear: number;
  allocations: Array<{ mokjangId: string; [k: string]: unknown }>;
  expenses: Array<{ id: string; mokjangId: string; [k: string]: unknown }>;
  updatedAt: string;
}

export interface ServerAppSnapshot {
  workspace: {
    id?: string;
    name?: string;
    subtitle?: string;
    driveRootFolderName?: string;
    driveRootFolderUrl?: string;
    financeDriveRootFolderId?: string;
    financeDriveRootFolderName?: string;
    financeDriveRootFolderUrl?: string;
    [k: string]: unknown;
  };
  members: ServerMember[];
  inviteCodes: Array<Record<string, unknown>>;
  terms: Array<{ id: string; isActive?: boolean; [k: string]: unknown }>;
  standingRoles: ServerStandingRoleDef[];
  tfRoles: ServerTfRoleDef[];
  phases: Array<Record<string, unknown>>;
  memberStandingRoles: ServerMemberStandingRole[];
  events: Array<Record<string, unknown>>;
  tfAssignments: ServerTfAssignment[];
  tasks: Array<Record<string, unknown>>;
  taskComments: Array<Record<string, unknown>>;
  notificationRules: Array<Record<string, unknown>>;
  notificationLogs: Array<Record<string, unknown>>;
  eventTemplates: Array<Record<string, unknown>>;
  driveFiles: Array<Record<string, unknown>>;
  driveFolders: Array<Record<string, unknown>>;
  driveFolderPermissions: Array<Record<string, unknown>>;
  rotationSchedules: Array<Record<string, unknown>>;
  meetingNotes: Array<Record<string, unknown>>;
  ministryBudgetPolicy?: Record<string, unknown>;
  orgChart?: ServerOrgChart;
  bylaws?: {
    title?: string;
    content?: string;
    version?: number;
    updatedAt?: string;
    updatedByName?: string;
    lastRevisionSummary?: string;
    revisions?: Array<{ id: string; version?: number; revisedAt?: string; [k: string]: unknown }>;
  };
  mokjangFinanceByYear?: Record<string, ServerMokjangYearMirror>;
  dayRunSheetItems?: Array<{
    id: string;
    assigneeMemberId?: string;
    done?: boolean;
    doneAt?: string;
    doneByMemberId?: string;
    updatedAt?: string;
    [k: string]: unknown;
  }>;
  runSheetRoutinePresets?: Array<{ id: string; [k: string]: unknown }>;
  [k: string]: unknown;
}

export interface ServerCapabilities {
  canManageTerm: boolean;
  canManageAllEvents: boolean;
  canReceiveHandoff: boolean;
  canSendReminders: boolean;
  canManageFinance: boolean;
  canAccessLockedOrgChart: boolean;
  isPrimaryTfContact: boolean;
  canViewOrgChart: boolean;
  canEditOrgChart: boolean;
  canEditMonthlyMeetings: boolean;
  canEditDepartmentBylaws: boolean;
  canManageRunSheet: boolean;
  canViewAllMokjangBudgets: boolean;
  canViewAllEventContents: boolean;
  myOwnedMokjangIds: Set<string>;
  assignedEventIds: Set<string>;
  tfLeadEventIds: Set<string>;
  accessibleEventIds: Set<string>;
  directlyAssignedTaskIds: Set<string>;
}

export interface AuthoritativeSnapshotRecord {
  fileId: string;
  modifiedTime?: string;
  rootFolderId: string;
  snapshot: ServerAppSnapshot;
  fetchedAt: number;
}

export interface CallerWorkspaceContext {
  caller: AuthenticatedCaller;
  isChurchOwner: boolean;
  isApprovedMember: boolean;
  isApprovedInQueue: boolean;
  member: ServerMember | null;
  activeTermId: string;
  caps: ServerCapabilities;
  authSnap: AuthoritativeSnapshotRecord;
}

let cachedSnapshotRecord: AuthoritativeSnapshotRecord | null = null;
let inFlightSnapshotLoad: Promise<AuthoritativeSnapshotRecord> | null = null;
let cachedSnapshotFileId: string | null = null;

export function invalidateAuthoritativeSnapshotCache(): void {
  cachedSnapshotRecord = null;
}

export function getCachedSnapshotFileId(): string | null {
  return cachedSnapshotFileId || cachedSnapshotRecord?.fileId || null;
}

function normalizeEmail(raw?: string | null): string {
  return (raw || '').trim().toLowerCase();
}

export function resolveActiveTermId(snapshot: ServerAppSnapshot): string {
  const terms = Array.isArray(snapshot.terms) ? snapshot.terms : [];
  const active = terms.find((t) => t?.isActive) || terms[0];
  return typeof active?.id === 'string' ? active.id : '';
}

export async function findAuthoritativeSnapshotFileRef(): Promise<{
  fileId: string;
  modifiedTime?: string;
  rootFolderId: string;
} | null> {
  const { workspaceRootFolderId } = await getChurchDriveFolderIds();
  if (!workspaceRootFolderId) return null;

  if (cachedSnapshotFileId) {
    const metaRes = await churchDriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        cachedSnapshotFileId
      )}?fields=id,name,trashed,modifiedTime,parents&${DRIVE_ALL_DRIVES_PARAMS}`
    );
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as {
        id?: string;
        trashed?: boolean;
        modifiedTime?: string;
      };
      if (meta?.id && !meta.trashed) {
        return {
          fileId: meta.id,
          modifiedTime: meta.modifiedTime,
          rootFolderId: workspaceRootFolderId,
        };
      }
    }
    cachedSnapshotFileId = null;
  }

  const query = `name = '${SNAPSHOT_FILE_NAME}' and '${workspaceRootFolderId}' in parents and trashed = false`;
  const listRes = await churchDriveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      query
    )}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=5&${DRIVE_ALL_DRIVES_PARAMS}`
  );
  if (!listRes.ok) {
    throw new Error(`SNAPSHOT_LOOKUP_FAILED:${listRes.status}`);
  }
  const listJson = (await listRes.json()) as {
    files?: Array<{ id?: string; modifiedTime?: string }>;
  };
  const first = listJson.files?.[0];
  if (!first?.id) return null;
  cachedSnapshotFileId = first.id;
  return {
    fileId: first.id,
    modifiedTime: first.modifiedTime,
    rootFolderId: workspaceRootFolderId,
  };
}

export async function loadAuthoritativeSnapshot(options?: {
  bypassCache?: boolean;
}): Promise<AuthoritativeSnapshotRecord> {
  if (
    !options?.bypassCache &&
    cachedSnapshotRecord &&
    Date.now() - cachedSnapshotRecord.fetchedAt < SNAPSHOT_CACHE_TTL_MS
  ) {
    return cachedSnapshotRecord;
  }

  if (!options?.bypassCache && inFlightSnapshotLoad) {
    return inFlightSnapshotLoad;
  }

  const run = (async (): Promise<AuthoritativeSnapshotRecord> => {
    const fileRef = await findAuthoritativeSnapshotFileRef();
    if (!fileRef) {
      throw new Error('SNAPSHOT_NOT_FOUND');
    }

    const mediaRes = await churchDriveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileRef.fileId
      )}?alt=media&${DRIVE_SUPPORTS_ALL_DRIVES}`
    );
    if (!mediaRes.ok) {
      throw new Error(`SNAPSHOT_READ_FAILED:${mediaRes.status}`);
    }
    const parsed = (await mediaRes.json()) as ServerAppSnapshot;
    const record: AuthoritativeSnapshotRecord = {
      fileId: fileRef.fileId,
      modifiedTime: fileRef.modifiedTime,
      rootFolderId: fileRef.rootFolderId,
      snapshot: parsed,
      fetchedAt: Date.now(),
    };
    cachedSnapshotRecord = record;
    cachedSnapshotFileId = fileRef.fileId;
    return record;
  })();

  if (!options?.bypassCache) {
    inFlightSnapshotLoad = run;
    try {
      return await run;
    } finally {
      inFlightSnapshotLoad = null;
    }
  }
  return run;
}

export async function saveAuthoritativeSnapshot(
  snapshot: ServerAppSnapshot,
  existingFileId: string
): Promise<{ fileId: string; modifiedTime?: string }> {
  const serialized = JSON.stringify(snapshot);
  const res = await churchDriveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      existingFileId
    )}?uploadType=media&fields=id,modifiedTime&${DRIVE_SUPPORTS_ALL_DRIVES}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': `${SNAPSHOT_MIME}; charset=UTF-8` },
      body: serialized,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `SNAPSHOT_WRITE_FAILED:${res.status}:${errText.slice(0, 120)}`
    );
  }
  const updated = (await res.json()) as { id?: string; modifiedTime?: string };
  const fileId = String(updated.id || existingFileId);
  const { workspaceRootFolderId } = await getChurchDriveFolderIds();
  cachedSnapshotFileId = fileId;
  cachedSnapshotRecord = {
    fileId,
    modifiedTime: updated.modifiedTime,
    rootFolderId: workspaceRootFolderId,
    snapshot,
    fetchedAt: Date.now(),
  };
  return {
    fileId,
    modifiedTime: updated.modifiedTime,
  };
}

function isMemberDirectlyAssignedToServerTask(
  task: Record<string, unknown>,
  memberId: string
): boolean {
  if (String(task?.assigneeMemberId || '') === memberId) return true;
  if (
    Array.isArray(task?.assigneeMemberIds) &&
    task.assigneeMemberIds.some((id) => String(id || '') === memberId)
  ) {
    return true;
  }
  if (Array.isArray(task?.checklist)) {
    return task.checklist.some((item) => {
      if (!item || typeof item !== 'object') return false;
      const ids = (item as Record<string, unknown>).assigneeMemberIds;
      return (
        Array.isArray(ids) && ids.some((id) => String(id || '') === memberId)
      );
    });
  }
  return false;
}

function isEventScopedMeetingNote(note: Record<string, unknown>): boolean {
  const scope = String(note?.scope || '');
  return scope === 'EVENT_TF' || scope === 'EVENT';
}

export function computeMemberServerCapabilities(
  snapshot: ServerAppSnapshot,
  termId: string,
  member: ServerMember | null,
  isChurchOwner: boolean
): ServerCapabilities {
  const emptyCaps: ServerCapabilities = {
    canManageTerm: false,
    canManageAllEvents: false,
    canReceiveHandoff: false,
    canSendReminders: false,
    canManageFinance: false,
    canAccessLockedOrgChart: false,
    isPrimaryTfContact: false,
    canViewOrgChart: !snapshot.orgChart?.isLocked,
    canEditOrgChart: false,
    canEditMonthlyMeetings: false,
    canEditDepartmentBylaws: false,
    canManageRunSheet: false,
    canViewAllMokjangBudgets: false,
    canViewAllEventContents: false,
    myOwnedMokjangIds: new Set<string>(),
    assignedEventIds: new Set<string>(),
    tfLeadEventIds: new Set<string>(),
    accessibleEventIds: new Set<string>(),
    directlyAssignedTaskIds: new Set<string>(),
  };

  if (isChurchOwner && !member) {
    return {
      ...emptyCaps,
      canManageTerm: true,
      canManageAllEvents: true,
      canReceiveHandoff: true,
      canSendReminders: true,
      canManageFinance: true,
      canAccessLockedOrgChart: false, // 교회계정 자체는 조직도 숨김 3인 정책(회장·부회장·교역자)을 존중
      canViewOrgChart: !snapshot.orgChart?.isLocked,
      canEditOrgChart: !snapshot.orgChart?.isLocked,
      canEditMonthlyMeetings: true,
      canEditDepartmentBylaws: true,
      canManageRunSheet: true,
      canViewAllMokjangBudgets: true,
      canViewAllEventContents: true,
    };
  }

  if (!member) return emptyCaps;

  const memberId = member.id;
  const memberStandingRoles = Array.isArray(snapshot.memberStandingRoles)
    ? snapshot.memberStandingRoles
    : [];
  const standingRoles = Array.isArray(snapshot.standingRoles)
    ? snapshot.standingRoles
    : [];

  const roleIds = new Set(
    memberStandingRoles
      .filter((msr) => msr.termId === termId && msr.memberId === memberId)
      .map((msr) => msr.standingRoleId)
  );
  const termRoles = standingRoles
    .filter((r) => r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roles = termRoles.filter((r) => roleIds.has(r.id));

  const nonChurchRoles = termRoles.filter((r) => {
    const norm = (r.name || '').trim().toLowerCase().replace(/\s+/g, '');
    return !norm.includes('교회계정');
  });
  const primaryContactRole =
    nonChurchRoles.find((r) => {
      const norm = (r.name || '').trim().toLowerCase().replace(/\s+/g, '');
      return norm === '회장' || /(^|[^부])회장/.test(norm);
    }) ||
    nonChurchRoles.find((r) => r.capabilities?.isPrimaryTfContact) ||
    nonChurchRoles[0] ||
    termRoles[0];
  const hasExplicitOrgLockConfig = termRoles.some(
    (r) => typeof r.capabilities?.canAccessLockedOrgChart === 'boolean'
  );
  const isOrgChartPastor = snapshot.orgChart?.pastor?.memberId === memberId;
  const isOrgChartDirector =
    snapshot.orgChart?.directorDeacon?.memberId === memberId;

  const canManageTerm = roles.some((r) => Boolean(r.capabilities?.canManageTerm));
  const canManageAllEvents = roles.some((r) =>
    Boolean(r.capabilities?.canManageAllEvents)
  );
  const canReceiveHandoff = roles.some((r) =>
    Boolean(r.capabilities?.canReceiveHandoff)
  );
  const canSendReminders = roles.some((r) =>
    Boolean(r.capabilities?.canSendReminders)
  );
  const canManageFinance = roles.some((r) =>
    typeof r.capabilities?.canManageFinance === 'boolean'
      ? r.capabilities.canManageFinance
      : Boolean(r.capabilities?.canManageTerm)
  );
  const canAccessLockedOrgChart =
    isOrgChartPastor ||
    roles.some((r) =>
      typeof r.capabilities?.canAccessLockedOrgChart === 'boolean'
        ? r.capabilities.canAccessLockedOrgChart
        : !hasExplicitOrgLockConfig &&
          Boolean(r.capabilities?.canManageTerm) &&
          r.sortOrder <= 2
    );
  const isPrimaryTfContact = Boolean(
    primaryContactRole && roles.some((r) => r.id === primaryContactRole.id)
  );

  const isLocked = Boolean(snapshot.orgChart?.isLocked);
  const canViewOrgChart = !isLocked || canAccessLockedOrgChart;
  const canEditOrgChart = isLocked
    ? canAccessLockedOrgChart
    : Boolean(
        canAccessLockedOrgChart ||
          canManageAllEvents ||
          canManageTerm ||
          canManageFinance
      );
  const canEditMonthlyMeetings = Boolean(
    roles.length > 0 ||
      canManageAllEvents ||
      canManageTerm ||
      isOrgChartPastor ||
      isOrgChartDirector
  );
  const canEditDepartmentBylaws = Boolean(
    roles.length > 0 || canManageAllEvents || canManageTerm || isOrgChartPastor
  );
  const canManageRunSheet = Boolean(
    roles.length > 0 ||
      canManageTerm ||
      canManageAllEvents ||
      canSendReminders ||
      isOrgChartPastor
  );
  const canViewAllMokjangBudgets = Boolean(
    canManageFinance || canManageTerm || canManageAllEvents
  );
  const canViewAllEventContents = Boolean(
    roles.length > 0 || canManageTerm || canManageAllEvents || isOrgChartPastor
  );

  const myOwnedMokjangIds = new Set<string>();
  (snapshot.orgChart?.mokjangUnits || []).forEach((unit) => {
    const canonicalId = (unit.mokjangId || unit.id || '').trim();
    if (!canonicalId) return;
    if (
      unit.leaderMemberId === memberId ||
      (Array.isArray(unit.assistantMemberIds) &&
        unit.assistantMemberIds.includes(memberId))
    ) {
      myOwnedMokjangIds.add(canonicalId);
    }
  });

  const assignedEventIds = new Set<string>();
  const tfLeadEventIds = new Set<string>();
  const tfRoles = Array.isArray(snapshot.tfRoles) ? snapshot.tfRoles : [];
  (snapshot.tfAssignments || []).forEach((assignment) => {
    if (assignment.memberId !== memberId) return;
    assignedEventIds.add(assignment.eventId);
    const isLead =
      typeof assignment.isTfLead === 'boolean'
        ? assignment.isTfLead
        : Boolean(
            tfRoles.find((r) => r.id === assignment.tfRoleId)?.capabilities
              ?.canManageEventTasks
          );
    if (isLead) {
      tfLeadEventIds.add(assignment.eventId);
    }
  });

  const accessibleEventIds = new Set<string>(assignedEventIds);
  (Array.isArray(snapshot.driveFolderPermissions)
    ? snapshot.driveFolderPermissions
    : []
  ).forEach((p) => {
    if (
      String(p?.memberId || '') === memberId &&
      String(p?.role || 'none') !== 'none'
    ) {
      const evtId = String(p?.eventId || '');
      if (evtId) accessibleEventIds.add(evtId);
    }
  });

  const directlyAssignedTaskIds = new Set<string>();
  (Array.isArray(snapshot.tasks) ? snapshot.tasks : []).forEach((task) => {
    if (!task || !isMemberDirectlyAssignedToServerTask(task, memberId)) return;
    const taskId = String(task.id || '');
    const evtId = String(task.eventId || '');
    if (taskId) directlyAssignedTaskIds.add(taskId);
    if (evtId) accessibleEventIds.add(evtId);
  });

  return {
    canManageTerm,
    canManageAllEvents,
    canReceiveHandoff,
    canSendReminders,
    canManageFinance,
    canAccessLockedOrgChart,
    isPrimaryTfContact,
    canViewOrgChart,
    canEditOrgChart,
    canEditMonthlyMeetings,
    canEditDepartmentBylaws,
    canManageRunSheet,
    canViewAllMokjangBudgets,
    canViewAllEventContents,
    myOwnedMokjangIds,
    assignedEventIds,
    tfLeadEventIds,
    accessibleEventIds,
    directlyAssignedTaskIds,
  };
}

let cachedApprovedEmails: { emails: Set<string>; fetchedAt: number } | null = null;

async function isEmailApprovedInAccessQueue(email: string): Promise<boolean> {
  if (
    cachedApprovedEmails &&
    Date.now() - cachedApprovedEmails.fetchedAt < ACCESS_QUEUE_CACHE_TTL_MS
  ) {
    return cachedApprovedEmails.emails.has(email);
  }
  try {
    const result = await get(REQUESTS_BLOB_PATH, {
      access: 'private',
      useCache: true,
    });
    if (!result || result.statusCode !== 200 || !result.stream) {
      cachedApprovedEmails = { emails: new Set(), fetchedAt: Date.now() };
      return false;
    }
    const parsed = (await new Response(result.stream).json()) as {
      requests?: Array<{ email?: string; status?: string }>;
    };
    const approved = new Set<string>();
    for (const r of parsed?.requests || []) {
      if (r.status === 'approved') {
        const normalized = normalizeEmail(r.email);
        if (normalized) approved.add(normalized);
      }
    }
    cachedApprovedEmails = { emails: approved, fetchedAt: Date.now() };
    return approved.has(email);
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      cachedApprovedEmails = { emails: new Set(), fetchedAt: Date.now() };
      return false;
    }
    return false;
  }
}

export async function resolveCallerWorkspaceContext(
  request: Request,
  options?: { bypassSnapshotCache?: boolean }
): Promise<CallerWorkspaceContext | null> {
  const caller = await authenticateCaller(request);
  if (!caller) return null;

  const authSnap = await loadAuthoritativeSnapshot({
    bypassCache: options?.bypassSnapshotCache,
  });
  const snapshot = authSnap.snapshot;
  const activeTermId = resolveActiveTermId(snapshot);
  const callerEmail = normalizeEmail(caller.email);
  const isChurchOwner = callerEmail === CHURCH_MASTER_EMAIL;
  const member =
    (snapshot.members || []).find(
      (m) => normalizeEmail(m.email) === callerEmail && m.active !== false
    ) || null;

  const isApprovedInQueue = member
    ? true
    : isChurchOwner
      ? true
      : await isEmailApprovedInAccessQueue(callerEmail);

  const isApprovedMember = Boolean(member || isChurchOwner || isApprovedInQueue);
  const caps = computeMemberServerCapabilities(
    snapshot,
    activeTermId,
    member,
    isChurchOwner
  );

  return {
    caller,
    isChurchOwner,
    isApprovedMember,
    isApprovedInQueue,
    member,
    activeTermId,
    caps,
    authSnap,
  };
}

/**
 * Zero-Trust 서버 응답 필터링(Projection):
 * 호출자 권한이 없는 민감 필드(숨김 조직도 명단·초대 코드·재정 폴더 ID·타 목장 사역비)를
 * 네트워크 응답 전에 서버에서 완전히 제거한다.
 */
export function redactSnapshotForContext(
  snapshot: ServerAppSnapshot,
  ctx: Pick<CallerWorkspaceContext, 'caps' | 'member'>
): ServerAppSnapshot {
  const { caps, member } = ctx;
  const nextWorkspace = { ...snapshot.workspace };

  if (!caps.canManageFinance) {
    delete nextWorkspace.financeDriveRootFolderId;
    delete nextWorkspace.financeDriveRootFolderName;
    delete nextWorkspace.financeDriveRootFolderUrl;
  }

  let nextOrgChart = snapshot.orgChart;
  if (snapshot.orgChart && !caps.canViewOrgChart) {
    nextOrgChart = {
      termId: snapshot.orgChart.termId,
      pastor: { title: '담당 교역자', displayName: '' },
      directorDeacon: { title: '부장집사', displayName: '' },
      functionalTeams: [],
      mokjangUnits: [],
      isLocked: true,
      lockedAt: snapshot.orgChart.lockedAt,
      lockedByName: snapshot.orgChart.lockedByName,
      updatedAt: snapshot.orgChart.updatedAt,
    };
  }

  const nextInviteCodes =
    caps.canManageTerm || caps.canManageAllEvents
      ? snapshot.inviteCodes || []
      : [];

  let nextMokjangFinanceByYear = snapshot.mokjangFinanceByYear;
  if (snapshot.mokjangFinanceByYear && !caps.canViewAllMokjangBudgets) {
    const filtered: Record<string, ServerMokjangYearMirror> = {};
    for (const [yearKey, mirror] of Object.entries(
      snapshot.mokjangFinanceByYear
    )) {
      if (!mirror || typeof mirror !== 'object') continue;
      filtered[yearKey] = {
        ...mirror,
        allocations: (mirror.allocations || []).filter((a) =>
          caps.myOwnedMokjangIds.has(String(a.mokjangId || '').trim())
        ),
        expenses: (mirror.expenses || []).filter((e) =>
          caps.myOwnedMokjangIds.has(String(e.mokjangId || '').trim())
        ),
      };
    }
    nextMokjangFinanceByYear = filtered;
  }

  const nextDayRunSheetItems =
    snapshot.dayRunSheetItems === undefined
      ? undefined
      : caps.canManageRunSheet
        ? snapshot.dayRunSheetItems
        : member
          ? snapshot.dayRunSheetItems.filter(
              (item) => item?.assigneeMemberId === member.id
            )
          : [];
  const nextRunSheetRoutinePresets =
    snapshot.runSheetRoutinePresets === undefined
      ? undefined
      : caps.canManageRunSheet
        ? snapshot.runSheetRoutinePresets
        : [];

  let nextTasks = snapshot.tasks;
  let nextTaskComments = snapshot.taskComments;
  let nextMeetingNotes = snapshot.meetingNotes;
  let nextDriveFiles = snapshot.driveFiles;
  let nextDriveFolders = snapshot.driveFolders;
  if (!caps.canViewAllEventContents) {
    const rawTasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
    nextTasks = rawTasks.filter(
      (t) =>
        caps.accessibleEventIds.has(String(t?.eventId || '')) ||
        caps.directlyAssignedTaskIds.has(String(t?.id || ''))
    );
    const visibleTaskIds = new Set<string>();
    for (const t of nextTasks) {
      const id = String(t?.id || '');
      if (id) visibleTaskIds.add(id);
    }
    const rawComments = Array.isArray(snapshot.taskComments)
      ? snapshot.taskComments
      : [];
    nextTaskComments = rawComments.filter((c) =>
      visibleTaskIds.has(String(c?.taskId || ''))
    );
    const rawNotes = Array.isArray(snapshot.meetingNotes)
      ? snapshot.meetingNotes
      : [];
    nextMeetingNotes = rawNotes.filter((n) =>
      !isEventScopedMeetingNote(n)
        ? true
        : caps.accessibleEventIds.has(String(n?.eventId || ''))
    );
    const rawDriveFiles = Array.isArray(snapshot.driveFiles)
      ? snapshot.driveFiles
      : [];
    nextDriveFiles = rawDriveFiles.filter((item) =>
      caps.accessibleEventIds.has(String(item?.eventId || ''))
    );
    const rawDriveFolders = Array.isArray(snapshot.driveFolders)
      ? snapshot.driveFolders
      : [];
    nextDriveFolders = rawDriveFolders.filter((item) =>
      caps.accessibleEventIds.has(String(item?.eventId || ''))
    );
  }

  return {
    ...snapshot,
    workspace: nextWorkspace,
    inviteCodes: nextInviteCodes,
    orgChart: nextOrgChart,
    mokjangFinanceByYear: nextMokjangFinanceByYear,
    tasks: nextTasks,
    taskComments: nextTaskComments,
    meetingNotes: nextMeetingNotes,
    driveFiles: nextDriveFiles,
    driveFolders: nextDriveFolders,
    ...(nextDayRunSheetItems !== undefined
      ? { dayRunSheetItems: nextDayRunSheetItems }
      : {}),
    ...(nextRunSheetRoutinePresets !== undefined
      ? { runSheetRoutinePresets: nextRunSheetRoutinePresets }
      : {}),
  };
}

/**
 * Zero-Trust 서버 쓰기 가드(Write-Guard):
 * 1) 권한 부족으로 redact된 필드가 클라이언트 저장 시 원본을 덮어써 소실되는 현상을 차단하고,
 * 2) 악의적 API 직접 호출을 통한 직책 승격·조직도/회칙/재정 무단 변조를 원천 차단한다.
 */
export function applyWriteGuardsToSnapshot(
  localSnapshot: ServerAppSnapshot,
  remoteSnapshot: ServerAppSnapshot,
  ctx: Pick<
    CallerWorkspaceContext,
    'caps' | 'member' | 'isChurchOwner' | 'isApprovedInQueue' | 'caller'
  >
): ServerAppSnapshot {
  const { caps, member, isChurchOwner } = ctx;
  const guarded: ServerAppSnapshot = {
    ...localSnapshot,
    workspace: { ...localSnapshot.workspace },
  };

  // 1. 조직도 보호
  if (!caps.canEditOrgChart) {
    guarded.orgChart = remoteSnapshot.orgChart;
  } else if (guarded.orgChart && !caps.canAccessLockedOrgChart) {
    // 잠금 권한 미보유자는 isLocked 플래그 변경 금지
    guarded.orgChart = {
      ...guarded.orgChart,
      isLocked: remoteSnapshot.orgChart?.isLocked,
      lockedAt: remoteSnapshot.orgChart?.lockedAt,
      lockedByMemberId: remoteSnapshot.orgChart?.lockedByMemberId,
      lockedByName: remoteSnapshot.orgChart?.lockedByName,
    };
  }

  // 2. 청년부 회칙 보호 (임원·교역자만 수정 가능)
  if (!caps.canEditDepartmentBylaws) {
    guarded.bylaws = remoteSnapshot.bylaws;
  }

  // 3. 회의록 보호 (월례회: 임원·교역자·부장집사 / 행사 TF: 행사 권한 보유자)
  const remoteNotes = Array.isArray(remoteSnapshot.meetingNotes)
    ? remoteSnapshot.meetingNotes
    : [];
  const localNotes = Array.isArray(localSnapshot.meetingNotes)
    ? localSnapshot.meetingNotes
    : [];
  const preservedRemoteMonthlyNotes =
    !caps.canEditMonthlyMeetings && !isChurchOwner
      ? remoteNotes.filter((n) => !isEventScopedMeetingNote(n))
      : [];
  const preservedRemoteEventNotes =
    !caps.canViewAllEventContents && !isChurchOwner
      ? remoteNotes.filter(
          (n) =>
            isEventScopedMeetingNote(n) &&
            !caps.accessibleEventIds.has(String(n?.eventId || ''))
        )
      : [];
  const lockedNoteIds = new Set<string>(
    [...preservedRemoteMonthlyNotes, ...preservedRemoteEventNotes]
      .filter((n) => n?.id)
      .map((n) => String(n.id))
  );
  const nextMonthlyNotes =
    !caps.canEditMonthlyMeetings && !isChurchOwner
      ? preservedRemoteMonthlyNotes
      : localNotes.filter(
          (n) =>
            !isEventScopedMeetingNote(n) &&
            !(n?.id && lockedNoteIds.has(String(n.id)))
        );
  const nextEventNotes =
    !caps.canViewAllEventContents && !isChurchOwner
      ? [
          ...preservedRemoteEventNotes,
          ...localNotes.filter(
            (n) =>
              isEventScopedMeetingNote(n) &&
              caps.accessibleEventIds.has(String(n?.eventId || '')) &&
              !(n?.id && lockedNoteIds.has(String(n.id)))
          ),
        ]
      : localNotes.filter(
          (n) =>
            isEventScopedMeetingNote(n) &&
            !(n?.id && lockedNoteIds.has(String(n.id)))
        );
  guarded.meetingNotes = [...nextMonthlyNotes, ...nextEventNotes];

  // 3-0. 행사 업무·댓글·드라이브 자료 보호 (비권한 행사 데이터 유실·변조 및 ID 스푸핑 차단)
  if (!caps.canViewAllEventContents && !isChurchOwner) {
    const canAccessTask = (t: Record<string, unknown>): boolean =>
      caps.accessibleEventIds.has(String(t?.eventId || '')) ||
      caps.directlyAssignedTaskIds.has(String(t?.id || ''));

    const remoteTasks = Array.isArray(remoteSnapshot.tasks)
      ? remoteSnapshot.tasks
      : [];
    const localTasks = Array.isArray(localSnapshot.tasks)
      ? localSnapshot.tasks
      : [];
    const preservedRemoteTasks = remoteTasks.filter((t) => !canAccessTask(t));
    const lockedTaskIds = new Set<string>(
      preservedRemoteTasks.filter((t) => t?.id).map((t) => String(t.id))
    );
    const acceptedLocalTasks = localTasks.filter(
      (t) => canAccessTask(t) && !(t?.id && lockedTaskIds.has(String(t.id)))
    );
    guarded.tasks = [...preservedRemoteTasks, ...acceptedLocalTasks];

    const accessibleTaskIds = new Set<string>();
    for (const t of remoteTasks) {
      if (canAccessTask(t) && t?.id) accessibleTaskIds.add(String(t.id));
    }
    for (const t of acceptedLocalTasks) {
      if (t?.id) accessibleTaskIds.add(String(t.id));
    }
    const remoteComments = Array.isArray(remoteSnapshot.taskComments)
      ? remoteSnapshot.taskComments
      : [];
    const localComments = Array.isArray(localSnapshot.taskComments)
      ? localSnapshot.taskComments
      : [];
    const preservedRemoteComments = remoteComments.filter(
      (c) => !accessibleTaskIds.has(String(c?.taskId || ''))
    );
    const lockedCommentIds = new Set<string>(
      preservedRemoteComments.filter((c) => c?.id).map((c) => String(c.id))
    );
    guarded.taskComments = [
      ...preservedRemoteComments,
      ...localComments.filter(
        (c) =>
          accessibleTaskIds.has(String(c?.taskId || '')) &&
          !(c?.id && lockedCommentIds.has(String(c.id)))
      ),
    ];

    const remoteDriveFiles = Array.isArray(remoteSnapshot.driveFiles)
      ? remoteSnapshot.driveFiles
      : [];
    const localDriveFiles = Array.isArray(localSnapshot.driveFiles)
      ? localSnapshot.driveFiles
      : [];
    const preservedRemoteDriveFiles = remoteDriveFiles.filter(
      (item) => !caps.accessibleEventIds.has(String(item?.eventId || ''))
    );
    const lockedDriveFileIds = new Set<string>(
      preservedRemoteDriveFiles.filter((f) => f?.id).map((f) => String(f.id))
    );
    guarded.driveFiles = [
      ...preservedRemoteDriveFiles,
      ...localDriveFiles.filter(
        (item) =>
          caps.accessibleEventIds.has(String(item?.eventId || '')) &&
          !(item?.id && lockedDriveFileIds.has(String(item.id)))
      ),
    ];

    const remoteDriveFolders = Array.isArray(remoteSnapshot.driveFolders)
      ? remoteSnapshot.driveFolders
      : [];
    const localDriveFolders = Array.isArray(localSnapshot.driveFolders)
      ? localSnapshot.driveFolders
      : [];
    const preservedRemoteDriveFolders = remoteDriveFolders.filter(
      (item) => !caps.accessibleEventIds.has(String(item?.eventId || ''))
    );
    const lockedDriveFolderIds = new Set<string>(
      preservedRemoteDriveFolders.filter((f) => f?.id).map((f) => String(f.id))
    );
    guarded.driveFolders = [
      ...preservedRemoteDriveFolders,
      ...localDriveFolders.filter(
        (item) =>
          caps.accessibleEventIds.has(String(item?.eventId || '')) &&
          !(item?.id && lockedDriveFolderIds.has(String(item.id)))
      ),
    ];
  } else {
    guarded.tasks = Array.isArray(localSnapshot.tasks)
      ? localSnapshot.tasks
      : [];
    guarded.taskComments = Array.isArray(localSnapshot.taskComments)
      ? localSnapshot.taskComments
      : [];
    guarded.driveFiles = Array.isArray(localSnapshot.driveFiles)
      ? localSnapshot.driveFiles
      : [];
    guarded.driveFolders = Array.isArray(localSnapshot.driveFolders)
      ? localSnapshot.driveFolders
      : [];
  }

  // 3-1. 당일 런시트 보호 (비임원은 프리셋 수정 금지, 본인 위임 항목 완료 체크만 허용)
  if (!caps.canManageRunSheet && !isChurchOwner) {
    guarded.runSheetRoutinePresets = remoteSnapshot.runSheetRoutinePresets;
    const remoteItems = Array.isArray(remoteSnapshot.dayRunSheetItems)
      ? remoteSnapshot.dayRunSheetItems
      : undefined;
    if (remoteItems === undefined) {
      guarded.dayRunSheetItems = undefined;
    } else {
      const localById = new Map(
        (Array.isArray(localSnapshot.dayRunSheetItems)
          ? localSnapshot.dayRunSheetItems
          : []
        )
          .filter((item) => item?.id)
          .map((item) => [item.id, item])
      );
      guarded.dayRunSheetItems = remoteItems.map((remoteItem) => {
        if (!member || remoteItem.assigneeMemberId !== member.id) {
          return remoteItem;
        }
        const localItem = localById.get(remoteItem.id);
        if (!localItem) return remoteItem;
        const nextDone =
          typeof localItem.done === 'boolean'
            ? localItem.done
            : Boolean(remoteItem.done);
        return {
          ...remoteItem,
          done: nextDone,
          doneAt: nextDone
            ? typeof localItem.doneAt === 'string'
              ? localItem.doneAt
              : remoteItem.doneAt
            : undefined,
          doneByMemberId: nextDone ? member.id : undefined,
          updatedAt:
            typeof localItem.updatedAt === 'string'
              ? localItem.updatedAt
              : remoteItem.updatedAt,
        };
      });
    }
  }

  // 4. 재정 정책·목장 사역비 미러·재정 볼트 메타 보호
  if (!caps.canManageFinance) {
    guarded.ministryBudgetPolicy = remoteSnapshot.ministryBudgetPolicy;
    guarded.mokjangFinanceByYear = remoteSnapshot.mokjangFinanceByYear;
    guarded.workspace.financeDriveRootFolderId =
      remoteSnapshot.workspace.financeDriveRootFolderId;
    guarded.workspace.financeDriveRootFolderName =
      remoteSnapshot.workspace.financeDriveRootFolderName;
    guarded.workspace.financeDriveRootFolderUrl =
      remoteSnapshot.workspace.financeDriveRootFolderUrl;
  }

  // 5. 회기·직책·권한·초대코드·워크스페이스 핵심 설정 보호 (Privilege Escalation 원천 차단)
  if (!caps.canManageTerm && !isChurchOwner) {
    guarded.terms = remoteSnapshot.terms;
    guarded.standingRoles = remoteSnapshot.standingRoles;
    guarded.tfRoles = remoteSnapshot.tfRoles;
    guarded.phases = remoteSnapshot.phases;
    guarded.memberStandingRoles = remoteSnapshot.memberStandingRoles;
    guarded.workspace = {
      ...remoteSnapshot.workspace,
      ...(caps.canManageFinance
        ? {
            financeDriveRootFolderId:
              localSnapshot.workspace.financeDriveRootFolderId ??
              remoteSnapshot.workspace.financeDriveRootFolderId,
            financeDriveRootFolderName:
              localSnapshot.workspace.financeDriveRootFolderName ??
              remoteSnapshot.workspace.financeDriveRootFolderName,
            financeDriveRootFolderUrl:
              localSnapshot.workspace.financeDriveRootFolderUrl ??
              remoteSnapshot.workspace.financeDriveRootFolderUrl,
          }
        : {}),
    };

    // 멤버 목록은 본인 프로필(phone/avatarColor/name) 변경 외 타인 수정·삭제 불가
    const remoteMembers = remoteSnapshot.members || [];
    const callerEmail = normalizeEmail(ctx.caller?.email);
    const localSelf = member
      ? (localSnapshot.members || []).find((m) => m.id === member.id)
      : ctx.isApprovedInQueue && callerEmail
        ? (localSnapshot.members || []).find(
            (m) => normalizeEmail(m.email) === callerEmail
          )
        : null;
    guarded.members = remoteMembers.map((rm) => {
      if (member && rm.id === member.id && localSelf) {
        return {
          ...rm,
          name:
            typeof localSelf.name === 'string' && localSelf.name.trim()
              ? localSelf.name.trim()
              : rm.name,
          phone: localSelf.phone,
          avatarColor: localSelf.avatarColor ?? rm.avatarColor,
        };
      }
      return rm;
    });
    // 승인 완료된 신규 리더십 최초 1회 자가 등록 허용 (본인 이메일 레코드 1건만 추가)
    if (!member && ctx.isApprovedInQueue && localSelf && callerEmail) {
      const alreadyExists = guarded.members.some(
        (m) => normalizeEmail(m.email) === callerEmail
      );
      if (!alreadyExists && typeof localSelf.id === 'string' && localSelf.id) {
        guarded.members.push({
          ...localSelf,
          email: callerEmail,
          active: true,
        });
      }
    }
  }

  if (!caps.canManageTerm && !caps.canManageAllEvents && !isChurchOwner) {
    guarded.inviteCodes = remoteSnapshot.inviteCodes;
    guarded.eventTemplates = remoteSnapshot.eventTemplates;
  }

  return guarded;
}

function stableJson(val: unknown): string {
  return JSON.stringify(val ?? null);
}

function mergeEntityArrayById<T extends { id?: string }>(
  baseArr: T[] | undefined,
  localArr: T[] | undefined,
  remoteArr: T[] | undefined
): { merged: T[]; hadRemote: boolean; conflicts: number } {
  const base = Array.isArray(baseArr) ? baseArr : [];
  const local = Array.isArray(localArr) ? localArr : [];
  const remote = Array.isArray(remoteArr) ? remoteArr : [];

  const baseMap = new Map(base.filter((x) => x?.id).map((x) => [x.id!, x]));
  const localMap = new Map(local.filter((x) => x?.id).map((x) => [x.id!, x]));
  const remoteMap = new Map(remote.filter((x) => x?.id).map((x) => [x.id!, x]));

  const allIds = new Set<string>([
    ...remoteMap.keys(),
    ...localMap.keys(),
    ...baseMap.keys(),
  ]);

  const merged: T[] = [];
  let hadRemote = false;
  let conflicts = 0;

  for (const id of allIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    const lChanged = stableJson(b) !== stableJson(l);
    const rChanged = stableJson(b) !== stableJson(r);

    if (!lChanged && !rChanged) {
      if (r !== undefined) merged.push(r);
    } else if (lChanged && !rChanged) {
      if (l !== undefined) merged.push(l);
    } else if (!lChanged && rChanged) {
      hadRemote = true;
      if (r !== undefined) merged.push(r);
    } else {
      // 양쪽 모두 수정: 동일하면 수용, 다르면 최신 updatedAt 또는 local 우선
      if (stableJson(l) === stableJson(r)) {
        if (l !== undefined) merged.push(l);
      } else {
        conflicts += 1;
        hadRemote = true;
        if (l !== undefined) merged.push(l);
        else if (r !== undefined) merged.push(r);
      }
    }
  }

  return { merged, hadRemote, conflicts };
}

function mergeBylawsThreeWayServer(
  base: ServerAppSnapshot['bylaws'],
  local: ServerAppSnapshot['bylaws'],
  remote: ServerAppSnapshot['bylaws']
): ServerAppSnapshot['bylaws'] {
  if (!local && !remote) return undefined;
  if (!local) return remote;
  if (!remote) return local;

  const localChanged =
    stableJson(base?.content) !== stableJson(local.content) ||
    stableJson(base?.title) !== stableJson(local.title);
  const remoteChanged =
    stableJson(base?.content) !== stableJson(remote.content) ||
    stableJson(base?.title) !== stableJson(remote.title);

  // 개정 이력은 삭제 불가 append-only 합집합 병합
  const revMap = new Map<
    string,
    { id: string; version?: number; revisedAt?: string; [k: string]: unknown }
  >();
  for (const src of [base, remote, local]) {
    for (const rev of src?.revisions || []) {
      if (rev?.id) revMap.set(rev.id, rev);
    }
  }
  const mergedRevisions = Array.from(revMap.values()).sort(
    (a, b) =>
      (Number(b.version) || 0) - (Number(a.version) || 0) ||
      String(b.revisedAt || '').localeCompare(String(a.revisedAt || ''))
  );

  const chosen =
    localChanged && !remoteChanged
      ? local
      : !localChanged && remoteChanged
        ? remote
        : (Number(local.version) || 0) >= (Number(remote.version) || 0)
          ? local
          : remote;

  const maxVersion = Math.max(
    Number(chosen.version) || 1,
    ...mergedRevisions.map((r) => Number(r.version) || 1)
  );

  return {
    ...chosen,
    version: maxVersion,
    revisions: mergedRevisions,
  };
}

/**
 * 서버 측 3-Way 병합 엔진 (다중 기기 동시 저장 유실 방지 + 회칙 이력 합집합 보존).
 */
export function mergeSnapshotsThreeWayServer(
  base: ServerAppSnapshot | null,
  local: ServerAppSnapshot,
  remote: ServerAppSnapshot
): {
  merged: ServerAppSnapshot;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  const effectiveBase = base || remote;
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  const mergeList = <T extends { id?: string }>(
    key: keyof ServerAppSnapshot
  ): T[] => {
    const res = mergeEntityArrayById<T>(
      effectiveBase[key] as T[] | undefined,
      local[key] as T[] | undefined,
      remote[key] as T[] | undefined
    );
    if (res.hadRemote) mergedRemoteChanges = true;
    conflictedEntities += res.conflicts;
    return res.merged;
  };

  const mergeObj = <T>(b: T, l: T, r: T): T => {
    const lChanged = stableJson(b) !== stableJson(l);
    const rChanged = stableJson(b) !== stableJson(r);
    if (!lChanged && rChanged) {
      mergedRemoteChanges = true;
      return r;
    }
    return l ?? r;
  };

  const merged: ServerAppSnapshot = {
    ...remote,
    ...local,
    workspace: mergeObj(effectiveBase.workspace, local.workspace, remote.workspace),
    members: mergeList('members'),
    inviteCodes: mergeList('inviteCodes'),
    terms: mergeList('terms'),
    standingRoles: mergeList('standingRoles'),
    tfRoles: mergeList('tfRoles'),
    phases: mergeList('phases'),
    memberStandingRoles: mergeList('memberStandingRoles'),
    events: mergeList('events'),
    tfAssignments: mergeList('tfAssignments'),
    tasks: mergeList('tasks'),
    taskComments: mergeList('taskComments'),
    notificationRules: mergeList('notificationRules'),
    notificationLogs: mergeList('notificationLogs'),
    eventTemplates: mergeList('eventTemplates'),
    driveFiles: mergeList('driveFiles'),
    driveFolders: mergeList('driveFolders'),
    driveFolderPermissions: mergeList('driveFolderPermissions'),
    rotationSchedules: mergeList('rotationSchedules'),
    meetingNotes: mergeList('meetingNotes'),
    ministryBudgetPolicy: mergeObj(
      effectiveBase.ministryBudgetPolicy,
      local.ministryBudgetPolicy,
      remote.ministryBudgetPolicy
    ),
    orgChart: mergeObj(effectiveBase.orgChart, local.orgChart, remote.orgChart),
    bylaws: mergeBylawsThreeWayServer(
      effectiveBase.bylaws,
      local.bylaws,
      remote.bylaws
    ),
    mokjangFinanceByYear: mergeObj(
      effectiveBase.mokjangFinanceByYear,
      local.mokjangFinanceByYear,
      remote.mokjangFinanceByYear
    ),
    ...(effectiveBase.dayRunSheetItems !== undefined ||
    local.dayRunSheetItems !== undefined ||
    remote.dayRunSheetItems !== undefined
      ? { dayRunSheetItems: mergeList('dayRunSheetItems') }
      : {}),
    ...(effectiveBase.runSheetRoutinePresets !== undefined ||
    local.runSheetRoutinePresets !== undefined ||
    remote.runSheetRoutinePresets !== undefined
      ? { runSheetRoutinePresets: mergeList('runSheetRoutinePresets') }
      : {}),
  };

  return { merged, mergedRemoteChanges, conflictedEntities };
}
