import React, { useMemo } from 'react';
import {
  AppSnapshot,
  DriveFileItem,
  FiscalTerm,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  MeetingRoleChecklistItem,
  Member,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import { todayPlainDateIso } from '../utils/temporalBridge';
import { buildDefaultTfRoleNotes } from '../utils/meetingMergeUtils';
import { buildDefaultMonthlyEventOpinions } from '../components/MeetingEventOpinionsEditor';
import { DriveBackedMeetingAudioItem } from '../repositories/FileHubAdapter';
import { MeetingNoteEditorWorkspace } from '../components/MeetingNoteEditorWorkspace';

interface MeetingPopoutWindowProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  noteId: string;
  scope: MeetingNoteScope;
  eventId?: string;
  onSaveNote: (note: MeetingNote) => void;
  onConvertChecklistToTask?: (params: {
    note: MeetingNote;
    roleKey: string;
    roleLabel: string;
    item: MeetingRoleChecklistItem;
  }) => string | undefined;
  onUploadMeetingAudioToDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
    file: File;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<MeetingAudioAttachment | null>;
  onListMeetingAudioFromDrive?: (params: {
    scope: MeetingNoteScope;
    eventId?: string;
  }) => Promise<DriveBackedMeetingAudioItem[]>;
  onUploadAudioToDrive?: (params: {
    eventId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onToast: (message: string) => void;
}

/**
 * 공정표·작업실·자료실과 나란히 띄워 작성하는 회의록 전용 독립 팝아웃 창 (`?popout=meeting`).
 */
export const MeetingPopoutWindow: React.FC<MeetingPopoutWindowProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  noteId,
  scope,
  eventId,
  onSaveNote,
  onConvertChecklistToTask,
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onUploadAudioToDrive,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const targetEvent = useMemo(
    () =>
      scope === 'EVENT_TF' && eventId
        ? snapshot.events.find((e) => e.id === eventId)
        : undefined,
    [snapshot.events, scope, eventId]
  );

  const initialNote = useMemo<MeetingNote>(() => {
    const existing = (snapshot.meetingNotes || []).find((n) => n.id === noteId);
    if (existing) return existing;

    const nowIso = new Date().toISOString();
    const defaultAttendees =
      scope === 'EVENT_TF' && targetEvent
        ? Array.from(
            new Set(
              snapshot.tfAssignments
                .filter((a) => a.eventId === targetEvent.id)
                .map((a) => a.memberId)
            )
          )
        : [currentMember.id];

    return {
      id: noteId || createId('mnote'),
      workspaceId: snapshot.workspace.id,
      termId: activeTerm.id,
      scope,
      eventId: scope === 'EVENT_TF' ? targetEvent?.id : undefined,
      monthKey: scope === 'MONTHLY' ? today.slice(0, 7) : undefined,
      title:
        scope === 'EVENT_TF' && targetEvent
          ? `${targetEvent.title} TF 회의록`
          : `${Number(today.slice(0, 4))}년 ${Number(today.slice(5, 7))}월 정기 월례회 회의록`,
      meetingDate: today,
      location: targetEvent?.location || '청년부실',
      attendeeMemberIds:
        defaultAttendees.length > 0 ? defaultAttendees : [currentMember.id],
      agendaItems: [],
      summary: '',
      body: '',
      eventOpinions:
        scope === 'MONTHLY'
          ? buildDefaultMonthlyEventOpinions(snapshot, activeTerm, today.slice(0, 7))
          : undefined,
      etcAgendas: scope === 'MONTHLY' ? [] : undefined,
      etcNotes: scope === 'MONTHLY' ? '' : undefined,
      roleNotes:
        scope === 'EVENT_TF'
          ? buildDefaultTfRoleNotes(snapshot, targetEvent)
          : undefined,
      decisions: [],
      actionItems: [],
      authorMemberId: currentMember.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }, [snapshot, activeTerm, currentMember.id, noteId, scope, targetEvent, today]);

  return (
    <div className="min-h-screen bg-surface-subtle">
      <MeetingNoteEditorWorkspace
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        scope={scope}
        event={targetEvent}
        initialNote={initialNote}
        isPopout
        onSaveNote={onSaveNote}
        onClose={() => window.close()}
        onConvertChecklistToTask={onConvertChecklistToTask}
        onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
        onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
        onUploadAudioToDrive={onUploadAudioToDrive}
        onToast={onToast}
      />
    </div>
  );
};
