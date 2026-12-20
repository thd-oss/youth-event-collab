import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { MeetingNote, Member, TaskItem } from '../types/domain';
import { getSupabaseEnvConfig } from '../repositories/DataRepository';
import {
  getStoredWorkspaceFolderId,
  IS_PRODUCTION_EDITION,
} from '../utils/appEdition';
import { ensureFreshGoogleSession } from '../utils/googleAuthSession';
import { mergeMeetingNoteFieldLevel } from '../utils/meetingMergeUtils';

const BROADCAST_CHANNEL_NAME = 'youth-meeting-live-v1';
const STORAGE_DRAFT_PREFIX = 'youth_meeting_live_draft_v1_';
const CLOUD_PUSH_DEBOUNCE_MS = 5_000;
const CLOUD_ACTIVE_POLL_INTERVAL_MS = 15_000;
const CLOUD_IDLE_POLL_INTERVAL_MS = 60_000;
const ACTIVE_WINDOW_MS = 60_000;
const PEER_STALE_MS = 90_000;
const SYNC_PULSE_MS = 1400;

export interface LiveEditorPeer {
  memberId: string;
  name: string;
  lastSeenAt: number;
}

type LiveChannelMessage =
  | {
      type: 'DRAFT_PATCH';
      senderTabId: string;
      workspaceId: string;
      noteId: string;
      note: MeetingNote;
      editorMemberId: string;
      editorName: string;
      sentAt: number;
    }
  | {
      type: 'PRESENCE_PING';
      senderTabId: string;
      workspaceId: string;
      noteId: string;
      editorMemberId: string;
      editorName: string;
      sentAt: number;
    }
  | {
      type: 'COMMIT_NOTE';
      senderTabId: string;
      note: MeetingNote;
      sentAt: number;
    }
  | {
      type: 'CREATE_TASK';
      senderTabId: string;
      noteId: string;
      task: TaskItem;
      checklistItemId?: string;
      roleKey?: string;
      sentAt: number;
    };

const TAB_ID = `tab_${Math.random().toString(36).slice(2, 10)}`;

function getLiveStorageKey(noteId: string): string {
  return `${STORAGE_DRAFT_PREFIX}${noteId}`;
}

function postBroadcastMessage(msg: LiveChannelMessage): void {
  if (typeof window === 'undefined') return;
  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // BroadcastChannel 미지원 환경 무시
  }
}

/**
 * 회의록 정본 저장 완료 시 임시 라이브 드래프트(로컬 스토리지 + 프로덕션 Vercel Blob)를 정리한다.
 */
export async function cleanupMeetingLiveSession(
  workspaceId: string,
  noteId: string
): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(getLiveStorageKey(noteId));
    } catch {
      // ignore
    }
  }
  if (!IS_PRODUCTION_EDITION) return;
  const folderId = getStoredWorkspaceFolderId();
  if (!folderId) return;
  try {
    const session = await ensureFreshGoogleSession();
    if (!session?.accessToken) return;
    const qs = new URLSearchParams({ workspaceId, noteId, folderId });
    await fetch(`/api/meeting-live?${qs.toString()}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
  } catch {
    // 정리 실패는 정본 저장에 영향을 주지 않음
  }
}

/**
 * 팝아웃 창이나 편집기에서 회의록 정본 저장 시 다른 열린 창(메인 창 포함)에 즉시 알린다.
 */
export function broadcastMeetingNoteCommitted(note: MeetingNote): void {
  postBroadcastMessage({
    type: 'COMMIT_NOTE',
    senderTabId: TAB_ID,
    note,
    sentAt: Date.now(),
  });
}

/**
 * 팝아웃 창에서 TF 체크리스트를 행사 업무 스텝으로 등록했을 때 메인 창에 즉시 알린다.
 */
export function broadcastMeetingTaskCreated(params: {
  noteId: string;
  task: TaskItem;
  checklistItemId?: string;
  roleKey?: string;
}): void {
  postBroadcastMessage({
    type: 'CREATE_TASK',
    senderTabId: TAB_ID,
    noteId: params.noteId,
    task: params.task,
    checklistItemId: params.checklistItemId,
    roleKey: params.roleKey,
    sentAt: Date.now(),
  });
}

/**
 * 메인 창(App.tsx)에서 팝아웃 창의 저장/업무 생성 이벤트를 구독해 스냅샷에 즉시 반영한다.
 */
export function subscribeMeetingWindowEvents(handlers: {
  onCommitNote: (note: MeetingNote) => void;
  onCreateTask?: (payload: {
    noteId: string;
    task: TaskItem;
    checklistItemId?: string;
    roleKey?: string;
  }) => void;
}): () => void {
  if (typeof window === 'undefined' || !('BroadcastChannel' in window)) {
    return () => undefined;
  }
  const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
  channel.onmessage = (evt: MessageEvent<LiveChannelMessage>) => {
    const msg = evt.data;
    if (!msg || msg.senderTabId === TAB_ID) return;
    if (msg.type === 'COMMIT_NOTE') {
      handlers.onCommitNote(msg.note);
    } else if (msg.type === 'CREATE_TASK' && handlers.onCreateTask) {
      handlers.onCreateTask({
        noteId: msg.noteId,
        task: msg.task,
        checklistItemId: msg.checklistItemId,
        roleKey: msg.roleKey,
      });
    }
  };
  return () => {
    channel.close();
  };
}

export interface UseMeetingLiveSyncParams {
  enabled: boolean;
  workspaceId: string;
  noteId: string;
  currentMember: Member;
  /** 현재 편집 중인 최신 회의록 상태 */
  currentNote: MeetingNote;
  /** 현재 포커스해 타이핑 중인 역할 키 (원격 수신 시 해당 메모 덮어쓰기 방지) */
  activeMemoRoleKey: string | null;
  /** 원격 변경분이 병합되었을 때 편집기 상태를 갱신하는 콜백 */
  onRemoteMerged: (merged: MeetingNote, changedRoleKeys: string[]) => void;
}

export interface MeetingLiveSyncState {
  status: 'live' | 'syncing' | 'local';
  activePeers: LiveEditorPeer[];
  recentlySyncedRoleKeys: string[];
  publishLocalChange: (nextNote: MeetingNote) => void;
}

/**
 * 회의록(월례회·TF) 실시간 다중 협업 및 팝아웃 창 동기화 훅.
 * 1) 동일 기기 창/팝아웃 간: BroadcastChannel + localStorage 즉시 반영 (0ms)
 * 2) Supabase 설정 시: Supabase Realtime Broadcast 채널 자동 연결
 * 3) 프로덕션(Google Direct) 모드: `/api/meeting-live` 경량 세션 800ms 디바운스 송신 + 2.5초 폴링
 */
export function useMeetingLiveSync({
  enabled,
  workspaceId,
  noteId,
  currentMember,
  currentNote,
  activeMemoRoleKey,
  onRemoteMerged,
}: UseMeetingLiveSyncParams): MeetingLiveSyncState {
  const [status, setStatus] = useState<'live' | 'syncing' | 'local'>('live');
  const [activePeers, setActivePeers] = useState<LiveEditorPeer[]>([]);
  const [recentlySyncedRoleKeys, setRecentlySyncedRoleKeys] = useState<string[]>(
    []
  );

  const currentNoteRef = useRef(currentNote);
  currentNoteRef.current = currentNote;
  const baseNoteRef = useRef<MeetingNote>(currentNote);
  const activeMemoRoleKeyRef = useRef(activeMemoRoleKey);
  activeMemoRoleKeyRef.current = activeMemoRoleKey;
  const onRemoteMergedRef = useRef(onRemoteMerged);
  onRemoteMergedRef.current = onRemoteMerged;

  const lastCloudUpdatedAtRef = useRef<string>('');
  const lastActivityAtRef = useRef<number>(Date.now());
  const activePeersCountRef = useRef<number>(0);
  const cloudPushTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const supabaseRef = useRef<SupabaseClient | null>(null);
  const supabaseChannelRef = useRef<ReturnType<SupabaseClient['channel']> | null>(
    null
  );

  const triggerRolePulse = useCallback((roleKeys: string[]) => {
    if (roleKeys.length === 0) return;
    setRecentlySyncedRoleKeys(roleKeys);
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
    }
    pulseTimerRef.current = window.setTimeout(() => {
      setRecentlySyncedRoleKeys([]);
    }, SYNC_PULSE_MS);
  }, []);

  const applyIncomingRemoteNote = useCallback(
    (remoteNote: MeetingNote) => {
      const local = currentNoteRef.current;
      const merged = mergeMeetingNoteFieldLevel(
        baseNoteRef.current,
        local,
        remoteNote,
        {
          protectedMemoRoleKey: activeMemoRoleKeyRef.current,
        }
      );

      if (JSON.stringify(merged) === JSON.stringify(local)) {
        return;
      }

      const changedRoleKeys: string[] = [];
      const localRoleMap = new Map(
        (local.roleNotes || []).map((r) => [r.roleKey, r])
      );
      for (const rn of merged.roleNotes || []) {
        const prev = localRoleMap.get(rn.roleKey);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(rn)) {
          changedRoleKeys.push(rn.roleKey);
        }
      }

      baseNoteRef.current = merged;
      currentNoteRef.current = merged;
      triggerRolePulse(changedRoleKeys);
      onRemoteMergedRef.current(merged, changedRoleKeys);
    },
    [triggerRolePulse]
  );

  const pushToCloudLiveApi = useCallback(
    async (noteToSend: MeetingNote) => {
      if (!IS_PRODUCTION_EDITION) return;
      const folderId = getStoredWorkspaceFolderId();
      if (!folderId) return;
      const session = await ensureFreshGoogleSession();
      if (!session?.accessToken) return;

      lastActivityAtRef.current = Date.now();
      setStatus('syncing');
      try {
        const res = await fetch('/api/meeting-live', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.accessToken}`,
          },
          body: JSON.stringify({
            workspaceId,
            noteId,
            folderId,
            note: noteToSend,
            editorMemberId: currentMember.id,
            editorName: currentMember.name,
          }),
        });
        if (!res.ok) {
          setStatus('local');
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          note?: MeetingNote;
          updatedAt?: string;
          activeEditors?: LiveEditorPeer[];
        };
        if (data.updatedAt) {
          lastCloudUpdatedAtRef.current = data.updatedAt;
        }
        if (Array.isArray(data.activeEditors)) {
          const peers = data.activeEditors.filter(
            (e) => e.memberId !== currentMember.id
          );
          activePeersCountRef.current = peers.length;
          setActivePeers(peers);
        }
        if (data.note) {
          applyIncomingRemoteNote(data.note);
        }
        setStatus('live');
      } catch {
        setStatus('local');
      }
    },
    [workspaceId, noteId, currentMember.id, currentMember.name, applyIncomingRemoteNote]
  );

  const publishLocalChange = useCallback(
    (nextNote: MeetingNote) => {
      if (!enabled) return;
      currentNoteRef.current = nextNote;
      lastActivityAtRef.current = Date.now();

      // 1) 동일 기기 창/팝아웃 즉시 전파 (BroadcastChannel + localStorage 백업)
      const payload: LiveChannelMessage = {
        type: 'DRAFT_PATCH',
        senderTabId: TAB_ID,
        workspaceId,
        noteId,
        note: nextNote,
        editorMemberId: currentMember.id,
        editorName: currentMember.name,
        sentAt: Date.now(),
      };
      try {
        channelRef.current?.postMessage(payload);
      } catch {
        // ignore
      }
      try {
        localStorage.setItem(getLiveStorageKey(noteId), JSON.stringify(payload));
      } catch {
        // storage quota ignore
      }

      // 2) Supabase Realtime 채널 전파
      if (supabaseChannelRef.current) {
        void supabaseChannelRef.current.send({
          type: 'broadcast',
          event: 'draft_patch',
          payload,
        });
      }

      // 3) 프로덕션 클라우드 라이브 세션 디바운스 송신
      if (IS_PRODUCTION_EDITION) {
        if (cloudPushTimerRef.current !== null) {
          window.clearTimeout(cloudPushTimerRef.current);
        }
        cloudPushTimerRef.current = window.setTimeout(() => {
          cloudPushTimerRef.current = null;
          void pushToCloudLiveApi(currentNoteRef.current);
        }, CLOUD_PUSH_DEBOUNCE_MS);
      }
    },
    [enabled, workspaceId, noteId, currentMember.id, currentMember.name, pushToCloudLiveApi]
  );

  useEffect(() => {
    if (!enabled || !noteId) return;
    baseNoteRef.current = currentNoteRef.current;

    const recordPeer = (memberId: string, name: string, seenAt: number) => {
      setActivePeers((prev) => {
        const now = Date.now();
        const filtered = prev.filter(
          (p) => p.memberId !== memberId && now - p.lastSeenAt <= PEER_STALE_MS
        );
        return [...filtered, { memberId, name, lastSeenAt: seenAt }];
      });
    };

    // 초기 진입 시 동일 브라우저의 최신 라이브 드래프트가 있으면 병합
    try {
      const cachedRaw = localStorage.getItem(getLiveStorageKey(noteId));
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as LiveChannelMessage;
        if (
          cached.type === 'DRAFT_PATCH' &&
          cached.noteId === noteId &&
          Date.now() - cached.sentAt < 60 * 60 * 1000
        ) {
          applyIncomingRemoteNote(cached.note);
        }
      }
    } catch {
      // ignore
    }

    // 1) BroadcastChannel 구독
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (evt: MessageEvent<LiveChannelMessage>) => {
        const msg = evt.data;
        if (!msg || msg.senderTabId === TAB_ID) return;
        if (msg.type === 'DRAFT_PATCH' && msg.noteId === noteId) {
          recordPeer(msg.editorMemberId, msg.editorName, msg.sentAt);
          applyIncomingRemoteNote(msg.note);
        } else if (msg.type === 'PRESENCE_PING' && msg.noteId === noteId) {
          recordPeer(msg.editorMemberId, msg.editorName, msg.sentAt);
        } else if (msg.type === 'COMMIT_NOTE' && msg.note.id === noteId) {
          applyIncomingRemoteNote(msg.note);
        }
      };

      ch.postMessage({
        type: 'PRESENCE_PING',
        senderTabId: TAB_ID,
        workspaceId,
        noteId,
        editorMemberId: currentMember.id,
        editorName: currentMember.name,
        sentAt: Date.now(),
      } satisfies LiveChannelMessage);
    }

    // 2) storage 이벤트 폴백 (BroadcastChannel 미지원 브라우저 대응)
    const storageKey = getLiveStorageKey(noteId);
    const handleStorage = (evt: StorageEvent) => {
      if (evt.key !== storageKey || !evt.newValue) return;
      try {
        const msg = JSON.parse(evt.newValue) as LiveChannelMessage;
        if (
          msg.type === 'DRAFT_PATCH' &&
          msg.senderTabId !== TAB_ID &&
          msg.noteId === noteId
        ) {
          recordPeer(msg.editorMemberId, msg.editorName, msg.sentAt);
          applyIncomingRemoteNote(msg.note);
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('storage', handleStorage);

    // 3) Supabase Realtime Broadcast 구독 (설정된 경우 동적 로드)
    const sbCfg = getSupabaseEnvConfig();
    if (sbCfg.isConfigured) {
      void import('@supabase/supabase-js')
        .then(({ createClient }) => {
          if (pollStopped) return;
          const sb = createClient(sbCfg.url, sbCfg.anonKey);
          supabaseRef.current = sb;
          const sbCh = sb
            .channel(`meeting-live:${noteId}`)
            .on('broadcast', { event: 'draft_patch' }, ({ payload }) => {
              const msg = payload as LiveChannelMessage;
              if (
                !msg ||
                msg.senderTabId === TAB_ID ||
                msg.type !== 'DRAFT_PATCH'
              ) {
                return;
              }
              recordPeer(msg.editorMemberId, msg.editorName, msg.sentAt);
              applyIncomingRemoteNote(msg.note);
            })
            .subscribe();
          supabaseChannelRef.current = sbCh;
        })
        .catch(() => {
          // Supabase 동적 로드 실패 시 BroadcastChannel/폴링 경로 유지
        });
    }

    // 4) 프로덕션 클라우드 라이브 세션 적응형 폴링 (활성 3초 · 유휴 10초 · 숨김 탭 중단)
    let pollTimer: number | null = null;
    let pollStopped = false;
    const scheduleNextPoll = () => {
      if (pollStopped || !IS_PRODUCTION_EDITION) return;
      const isActiveWindow =
        Date.now() - lastActivityAtRef.current < ACTIVE_WINDOW_MS ||
        activePeersCountRef.current > 0;
      const delay = isActiveWindow
        ? CLOUD_ACTIVE_POLL_INTERVAL_MS
        : CLOUD_IDLE_POLL_INTERVAL_MS;
      pollTimer = window.setTimeout(() => {
        void pollOnce();
      }, delay);
    };

    const pollOnce = async () => {
      if (pollStopped) return;
      if (document.visibilityState === 'hidden') {
        scheduleNextPoll();
        return;
      }
      const folderId = getStoredWorkspaceFolderId();
      if (!folderId) {
        scheduleNextPoll();
        return;
      }
      try {
        const session = await ensureFreshGoogleSession();
        if (!session?.accessToken) {
          scheduleNextPoll();
          return;
        }
        const qs = new URLSearchParams({
          workspaceId,
          noteId,
          folderId,
          ...(lastCloudUpdatedAtRef.current
            ? { since: lastCloudUpdatedAtRef.current }
            : {}),
        });
        const res = await fetch(`/api/meeting-live?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            changed?: boolean;
            note?: MeetingNote;
            updatedAt?: string;
            activeEditors?: LiveEditorPeer[];
          };
          if (Array.isArray(data.activeEditors)) {
            const peers = data.activeEditors.filter(
              (e) => e.memberId !== currentMember.id
            );
            activePeersCountRef.current = peers.length;
            setActivePeers(peers);
          }
          if (data.changed && data.note) {
            lastActivityAtRef.current = Date.now();
            if (data.updatedAt) {
              lastCloudUpdatedAtRef.current = data.updatedAt;
            }
            applyIncomingRemoteNote(data.note);
          }
          setStatus('live');
        }
      } catch {
        // 오프라인 일시 오류 무시
      } finally {
        scheduleNextPoll();
      }
    };

    const handleVisibilityWake = () => {
      if (document.visibilityState === 'visible' && IS_PRODUCTION_EDITION) {
        if (pollTimer !== null) {
          window.clearTimeout(pollTimer);
          pollTimer = null;
        }
        void pollOnce();
      }
    };

    if (IS_PRODUCTION_EDITION) {
      document.addEventListener('visibilitychange', handleVisibilityWake);
      void pollOnce();
    }

    // 5) 주기적 피어 만료 정리 + Presence ping
    const presenceTimer = window.setInterval(() => {
      const now = Date.now();
      setActivePeers((prev) =>
        prev.filter((p) => now - p.lastSeenAt <= PEER_STALE_MS)
      );
      try {
        channelRef.current?.postMessage({
          type: 'PRESENCE_PING',
          senderTabId: TAB_ID,
          workspaceId,
          noteId,
          editorMemberId: currentMember.id,
          editorName: currentMember.name,
          sentAt: now,
        } satisfies LiveChannelMessage);
      } catch {
        // ignore
      }
    }, 8000);

    return () => {
      pollStopped = true;
      window.removeEventListener('storage', handleStorage);
      if (IS_PRODUCTION_EDITION) {
        document.removeEventListener('visibilitychange', handleVisibilityWake);
      }
      if (cloudPushTimerRef.current !== null) {
        window.clearTimeout(cloudPushTimerRef.current);
      }
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
      window.clearInterval(presenceTimer);
      channelRef.current?.close();
      channelRef.current = null;
      if (supabaseChannelRef.current && supabaseRef.current) {
        void supabaseRef.current.removeChannel(supabaseChannelRef.current);
        supabaseChannelRef.current = null;
      }
    };
  }, [enabled, workspaceId, noteId, currentMember.id, currentMember.name, applyIncomingRemoteNote]);

  return {
    status,
    activePeers,
    recentlySyncedRoleKeys,
    publishLocalChange,
  };
}
