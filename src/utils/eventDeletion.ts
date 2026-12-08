import { AppSnapshot, EventItem } from '../types/domain';

export interface EventDeleteImpact {
  taskCount: number;
  tfCount: number;
  tfMeetingNoteCount: number;
  driveFileCount: number;
}

export function getEventDeleteImpact(
  snapshot: AppSnapshot,
  eventId: string
): EventDeleteImpact {
  const taskCount = snapshot.tasks.filter((t) => t.eventId === eventId).length;
  const tfCount = snapshot.tfAssignments.filter(
    (a) => a.eventId === eventId
  ).length;
  const tfMeetingNoteCount = (snapshot.meetingNotes || []).filter(
    (n) => n.scope === 'EVENT_TF' && n.eventId === eventId
  ).length;
  const driveFileCount = (snapshot.driveFiles || []).filter(
    (f) => f.eventId === eventId
  ).length;

  return {
    taskCount,
    tfCount,
    tfMeetingNoteCount,
    driveFileCount,
  };
}

export function removeEventFromSnapshot(
  prev: AppSnapshot,
  eventId: string
): {
  next: AppSnapshot;
  deletedEvent: EventItem | null;
  deletedTaskIds: Set<string>;
} {
  const deletedEvent = prev.events.find((e) => e.id === eventId) || null;
  if (!deletedEvent) {
    return { next: prev, deletedEvent: null, deletedTaskIds: new Set() };
  }

  const deletedTaskIds = new Set(
    prev.tasks.filter((t) => t.eventId === eventId).map((t) => t.id)
  );

  const next: AppSnapshot = {
    ...prev,
    events: prev.events.filter((e) => e.id !== eventId),
    tfAssignments: prev.tfAssignments.filter((a) => a.eventId !== eventId),
    tasks: prev.tasks.filter((t) => t.eventId !== eventId),
    taskComments: prev.taskComments.filter(
      (c) => !deletedTaskIds.has(c.taskId)
    ),
    notificationRules: prev.notificationRules.filter(
      (r) => !deletedTaskIds.has(r.taskId)
    ),
    notificationLogs: prev.notificationLogs.filter(
      (l) =>
        l.eventId !== eventId &&
        (!l.taskId || !deletedTaskIds.has(l.taskId))
    ),
    driveFiles: (prev.driveFiles || []).filter((f) => f.eventId !== eventId),
    driveFolders: (prev.driveFolders || []).filter(
      (f) => f.eventId !== eventId
    ),
    driveFolderPermissions: (prev.driveFolderPermissions || []).filter(
      (p) => p.eventId !== eventId
    ),
    // 월례회 회의록(MONTHLY) 내 eventOpinions는 과거 기록 스냅샷 보존 정책에 따라 유지
    meetingNotes: (prev.meetingNotes || []).filter(
      (n) => !(n.scope === 'EVENT_TF' && n.eventId === eventId)
    ),
  };

  return { next, deletedEvent, deletedTaskIds };
}
