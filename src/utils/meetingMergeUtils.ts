import {
  AppSnapshot,
  EventItem,
  MeetingActionItem,
  MeetingAudioAttachment,
  MeetingEtcAgendaItem,
  MeetingEventOpinion,
  MeetingEventOpinionKind,
  MeetingNote,
  MeetingRoleChecklistItem,
  MeetingRoleNote,
} from '../types/domain';
import { formatKoreanDateRange } from './temporalBridge';

export const COMMON_TF_ROLE_KEY = '__common__';
export const COMMON_TF_ROLE_LABEL = '공통 · 기타';

function parseIsoMs(iso?: string): number {
  if (!iso) return NaN;
  return Date.parse(iso);
}

function isRemoteNewer(localIso?: string, remoteIso?: string): boolean {
  const l = parseIsoMs(localIso);
  const r = parseIsoMs(remoteIso);
  if (Number.isFinite(l) && Number.isFinite(r)) {
    return r > l;
  }
  return Number.isFinite(r) && !Number.isFinite(l);
}

function maxIso(a?: string, b?: string): string {
  const ta = parseIsoMs(a);
  const tb = parseIsoMs(b);
  if (Number.isFinite(ta) && Number.isFinite(tb)) {
    return tb > ta ? (b as string) : (a as string);
  }
  return a || b || new Date().toISOString();
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function normalizeTfRoleKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9가-힣_-]/g, '');
  return cleaned || 'custom';
}

export function createRoleNoteId(roleKey: string): string {
  return `rnote_${roleKey}`;
}

/**
 * 행사의 TF 배정(`tfAssignments`)을 기반으로 역할별 체크리스트·메모 카드를 자동 구성한다.
 * - 커스텀 역할명(`customRoleLabel`)이 있으면 커스텀 라벨 기준으로, 없으면 `tfRoleDef.name` 기준으로 그룹화한다.
 * - 항상 마지막에 '공통 · 기타' 카드를 1개 포함한다.
 */
export function buildDefaultTfRoleNotes(
  snapshot: AppSnapshot,
  event?: EventItem
): MeetingRoleNote[] {
  const nowIso = new Date().toISOString();
  const roleDefMap = new Map(snapshot.tfRoles.map((r) => [r.id, r]));
  const grouped = new Map<
    string,
    { roleKey: string; roleLabel: string; memberIds: string[]; sortOrder: number }
  >();

  if (event) {
    const assignments = snapshot.tfAssignments.filter(
      (a) => a.eventId === event.id
    );
    for (const assign of assignments) {
      const def = roleDefMap.get(assign.tfRoleId);
      const customLabel = assign.customRoleLabel?.trim();
      const roleLabel = customLabel || def?.name || 'TF 담당';
      const roleKey = customLabel
        ? `custom_${normalizeTfRoleKey(customLabel)}`
        : assign.tfRoleId;
      const existing = grouped.get(roleKey);
      if (existing) {
        if (!existing.memberIds.includes(assign.memberId)) {
          existing.memberIds.push(assign.memberId);
        }
      } else {
        grouped.set(roleKey, {
          roleKey,
          roleLabel,
          memberIds: [assign.memberId],
          sortOrder: def?.sortOrder ?? 99,
        });
      }
    }

    // 행사에 추천 역할만 있고 아직 배정 인원이 없으면 추천 역할로 뼈대 생성
    if (grouped.size === 0 && event.customTfRoleSuggestions?.length) {
      event.customTfRoleSuggestions.forEach((rawLabel, idx) => {
        const label = rawLabel.trim();
        if (!label) return;
        const roleKey = `custom_${normalizeTfRoleKey(label)}`;
        if (!grouped.has(roleKey)) {
          grouped.set(roleKey, {
            roleKey,
            roleLabel: label,
            memberIds: [],
            sortOrder: idx + 1,
          });
        }
      });
    }
  }

  const ordered = Array.from(grouped.values()).sort(
    (a, b) => a.sortOrder - b.sortOrder || a.roleLabel.localeCompare(b.roleLabel, 'ko')
  );

  const cards: MeetingRoleNote[] = ordered.map((item) => ({
    id: createRoleNoteId(item.roleKey),
    roleKey: item.roleKey,
    roleLabel: item.roleLabel,
    assigneeMemberIds: item.memberIds,
    memo: '',
    memoUpdatedAt: nowIso,
    checklist: [],
    updatedAt: nowIso,
  }));

  cards.push({
    id: createRoleNoteId(COMMON_TF_ROLE_KEY),
    roleKey: COMMON_TF_ROLE_KEY,
    roleLabel: COMMON_TF_ROLE_LABEL,
    assigneeMemberIds: [],
    memo: '',
    memoUpdatedAt: nowIso,
    checklist: [],
    updatedAt: nowIso,
  });

  return cards;
}

/**
 * 체크리스트 항목 배열을 item.id + item.updatedAt 기준으로 3-Way 병합한다.
 * - A가 항목 1을 체크하고 B가 항목 2를 추가해도 양쪽 변경 모두 보존된다.
 */
export function mergeRoleChecklistThreeWay(
  baseList: MeetingRoleChecklistItem[] | undefined,
  localList: MeetingRoleChecklistItem[],
  remoteList: MeetingRoleChecklistItem[]
): MeetingRoleChecklistItem[] {
  const safeBase = Array.isArray(baseList) ? baseList : null;
  const localMap = new Map(localList.map((i) => [i.id, i]));
  const remoteMap = new Map(remoteList.map((i) => [i.id, i]));
  const baseMap = safeBase ? new Map(safeBase.map((i) => [i.id, i])) : null;

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const item of localList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }
  for (const item of remoteList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }

  const merged: MeetingRoleChecklistItem[] = [];
  for (const id of orderedIds) {
    const b = baseMap?.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (!baseMap) {
      if (l && !r) {
        merged.push(l);
      } else if (!l && r) {
        merged.push(r);
      } else if (l && r) {
        merged.push(isRemoteNewer(l.updatedAt, r.updatedAt) ? r : l);
      }
      continue;
    }

    if (!b) {
      if (l && !r) merged.push(l);
      else if (!l && r) merged.push(r);
      else if (l && r) merged.push(isRemoteNewer(l.updatedAt, r.updatedAt) ? r : l);
      continue;
    }

    if (!l && !r) continue;
    if (!l && r) {
      // 로컬 삭제 vs 원격 수정: 원격이 수정했으면 보존, 미수정이었으면 삭제 존중
      if (!stableEqual(b, r)) merged.push(r);
      continue;
    }
    if (l && !r) {
      if (!stableEqual(b, l)) merged.push(l);
      continue;
    }
    if (l && r) {
      const lChanged = !stableEqual(b, l);
      const rChanged = !stableEqual(b, r);
      if (!lChanged && rChanged) {
        merged.push(r);
      } else if (lChanged && !rChanged) {
        merged.push(l);
      } else if (stableEqual(l, r)) {
        merged.push(l);
      } else {
        const pickR = isRemoteNewer(l.updatedAt, r.updatedAt);
        const primary = pickR ? r : l;
        const secondary = pickR ? l : r;
        merged.push({
          ...primary,
          convertedTaskId: primary.convertedTaskId || secondary.convertedTaskId,
        });
      }
    }
  }

  return merged;
}

/**
 * TF 역할별 협업 카드(roleNotes)를 roleKey 단위 + 메모/체크리스트 분리 3-Way 병합한다.
 * - `protectedMemoRoleKey`가 주어지면 현재 사용자가 타이핑 중인 역할의 메모는 로컬 값을 보호한다.
 */
export function mergeMeetingRoleNotesThreeWay(
  baseNotes: MeetingRoleNote[] | undefined,
  localNotes: MeetingRoleNote[] | undefined,
  remoteNotes: MeetingRoleNote[] | undefined,
  options?: { protectedMemoRoleKey?: string | null }
): MeetingRoleNote[] {
  const safeLocal = Array.isArray(localNotes) ? localNotes : [];
  const safeRemote = Array.isArray(remoteNotes) ? remoteNotes : [];
  const baseMap = Array.isArray(baseNotes)
    ? new Map(baseNotes.map((r) => [r.roleKey, r]))
    : null;
  const localMap = new Map(safeLocal.map((r) => [r.roleKey, r]));
  const remoteMap = new Map(safeRemote.map((r) => [r.roleKey, r]));

  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const r of safeLocal) {
    if (!seen.has(r.roleKey)) {
      seen.add(r.roleKey);
      orderedKeys.push(r.roleKey);
    }
  }
  for (const r of safeRemote) {
    if (!seen.has(r.roleKey)) {
      seen.add(r.roleKey);
      orderedKeys.push(r.roleKey);
    }
  }

  const result: MeetingRoleNote[] = [];
  for (const roleKey of orderedKeys) {
    const b = baseMap?.get(roleKey);
    const l = localMap.get(roleKey);
    const r = remoteMap.get(roleKey);

    if (!l && r) {
      if (!b || !stableEqual(b, r)) {
        result.push(r);
      }
      continue;
    }
    if (l && !r) {
      if (!b || !stableEqual(b, l)) {
        result.push(l);
      }
      continue;
    }
    if (!l || !r) continue;

    const isMemoProtected = options?.protectedMemoRoleKey === roleKey;
    let chosenMemo = l.memo;
    let chosenMemoUpdatedAt = l.memoUpdatedAt;
    let chosenMemoAuthor = l.memoAuthorMemberId;

    if (!isMemoProtected) {
      const localMemoChanged = b ? b.memo !== l.memo : l.memo !== r.memo;
      const remoteMemoChanged = b ? b.memo !== r.memo : l.memo !== r.memo;

      if (!localMemoChanged && remoteMemoChanged) {
        chosenMemo = r.memo;
        chosenMemoUpdatedAt = r.memoUpdatedAt;
        chosenMemoAuthor = r.memoAuthorMemberId;
      } else if (localMemoChanged && !remoteMemoChanged) {
        chosenMemo = l.memo;
        chosenMemoUpdatedAt = l.memoUpdatedAt;
        chosenMemoAuthor = l.memoAuthorMemberId;
      } else if (l.memo !== r.memo) {
        if (isRemoteNewer(l.memoUpdatedAt, r.memoUpdatedAt)) {
          chosenMemo = r.memo;
          chosenMemoUpdatedAt = r.memoUpdatedAt;
          chosenMemoAuthor = r.memoAuthorMemberId;
        }
      }
    }

    const mergedChecklist = mergeRoleChecklistThreeWay(
      b?.checklist,
      l.checklist,
      r.checklist
    );

    const mergedAssignees = Array.from(
      new Set([...(l.assigneeMemberIds || []), ...(r.assigneeMemberIds || [])])
    );

    result.push({
      id: l.id || r.id || createRoleNoteId(roleKey),
      roleKey,
      roleLabel: isRemoteNewer(l.updatedAt, r.updatedAt)
        ? r.roleLabel || l.roleLabel
        : l.roleLabel || r.roleLabel,
      assigneeMemberIds: mergedAssignees,
      memo: chosenMemo,
      memoUpdatedAt: chosenMemoUpdatedAt,
      memoAuthorMemberId: chosenMemoAuthor,
      checklist: mergedChecklist,
      updatedAt: maxIso(l.updatedAt, r.updatedAt),
    });
  }

  return result;
}

export function resolveMeetingEventOpinionDateLabel(
  op: Pick<MeetingEventOpinion, 'eventId' | 'eventStartDate' | 'eventEndDate'>,
  eventById?: Map<string, Pick<EventItem, 'startDate' | 'endDate'>>
): string {
  const liveEvt = eventById?.get(op.eventId);
  const start = op.eventStartDate || liveEvt?.startDate;
  const end = op.eventStartDate ? op.eventEndDate : liveEvt?.endDate;
  return formatKoreanDateRange(start, end);
}

function mergeEventOpinionsFieldLevel(
  baseList: MeetingEventOpinion[] | undefined,
  localList: MeetingEventOpinion[] | undefined,
  remoteList: MeetingEventOpinion[] | undefined,
  remoteIsNewerNote: boolean
): MeetingEventOpinion[] | undefined {
  if (!localList?.length && !remoteList?.length) return undefined;
  const safeLocal = localList || [];
  const safeRemote = remoteList || [];
  const baseByKey = new Map(
    (baseList || []).map((o) => [`${o.eventId}::${o.kind}`, o])
  );
  const localByKey = new Map(
    safeLocal.map((o) => [`${o.eventId}::${o.kind}`, o])
  );
  const remoteByKey = new Map(
    safeRemote.map((o) => [`${o.eventId}::${o.kind}`, o])
  );

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const o of safeLocal) {
    const k = `${o.eventId}::${o.kind}`;
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  for (const o of safeRemote) {
    const k = `${o.eventId}::${o.kind}`;
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }

  const out: MeetingEventOpinion[] = [];
  for (const key of keys) {
    const b = baseByKey.get(key);
    const l = localByKey.get(key);
    const r = remoteByKey.get(key);
    if (l && !r) {
      if (!b || !stableEqual(b, l)) out.push(l);
    } else if (!l && r) {
      if (!b || !stableEqual(b, r)) out.push(r);
    } else if (l && r) {
      const preserveDates = (
        winner: MeetingEventOpinion,
        other: MeetingEventOpinion
      ): MeetingEventOpinion =>
        winner.eventStartDate || !other.eventStartDate
          ? winner
          : {
              ...winner,
              eventStartDate: other.eventStartDate,
              eventEndDate: other.eventEndDate,
            };
      const lChanged = b ? b.opinion !== l.opinion : true;
      const rChanged = b ? b.opinion !== r.opinion : true;
      if (!lChanged && rChanged) out.push(preserveDates(r, l));
      else if (lChanged && !rChanged) out.push(preserveDates(l, r));
      else out.push(remoteIsNewerNote ? preserveDates(r, l) : preserveDates(l, r));
    }
  }
  return out;
}

function mergeActionItemsFieldLevel(
  baseList: MeetingActionItem[] | undefined,
  localList: MeetingActionItem[],
  remoteList: MeetingActionItem[],
  remoteIsNewerNote: boolean
): MeetingActionItem[] {
  const baseMap = baseList ? new Map(baseList.map((a) => [a.id, a])) : null;
  const localMap = new Map(localList.map((a) => [a.id, a]));
  const remoteMap = new Map(remoteList.map((a) => [a.id, a]));

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of localList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      ids.push(item.id);
    }
  }
  for (const item of remoteList) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      ids.push(item.id);
    }
  }

  const out: MeetingActionItem[] = [];
  for (const id of ids) {
    const b = baseMap?.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    if (l && !r) {
      if (!b || !stableEqual(b, l)) out.push(l);
    } else if (!l && r) {
      if (!b || !stableEqual(b, r)) out.push(r);
    } else if (l && r) {
      const lChanged = b ? !stableEqual(b, l) : true;
      const rChanged = b ? !stableEqual(b, r) : true;
      if (!lChanged && rChanged) out.push(r);
      else if (lChanged && !rChanged) out.push(l);
      else {
        const primary = remoteIsNewerNote ? r : l;
        const secondary = remoteIsNewerNote ? l : r;
        out.push({
          ...primary,
          convertedTaskId: primary.convertedTaskId || secondary.convertedTaskId,
        });
      }
    }
  }
  return out;
}

/**
 * 녹음 파일 첨부 목록을 `driveFileId` 우선으로 보존·승격하며 병합한다.
 * - 동일 파일(`driveFileId` 일치, 또는 이름 일치 + 크기 호환)이 양쪽에 있으면
 *   어느 한쪽이 가진 `driveFileId`/`fileUrl`/`sizeBytes`를 잃지 않고 채워 넣는다.
 */
export function mergeMeetingAudioAttachments(
  primary?: MeetingAudioAttachment[],
  secondary?: MeetingAudioAttachment[]
): MeetingAudioAttachment[] {
  const safePrimary = Array.isArray(primary) ? primary : [];
  const safeSecondary = Array.isArray(secondary) ? secondary : [];
  const result: MeetingAudioAttachment[] = [];

  const isSameAttachment = (
    a: MeetingAudioAttachment,
    b: MeetingAudioAttachment
  ): boolean => {
    const aId = a.driveFileId?.trim();
    const bId = b.driveFileId?.trim();
    if (aId && bId) return aId === bId;
    const aName = a.fileName.trim().toLowerCase();
    const bName = b.fileName.trim().toLowerCase();
    if (!aName || aName !== bName) return false;
    if (
      typeof a.sizeBytes === 'number' &&
      a.sizeBytes > 0 &&
      typeof b.sizeBytes === 'number' &&
      b.sizeBytes > 0
    ) {
      return a.sizeBytes === b.sizeBytes;
    }
    return true;
  };

  const upsert = (incoming: MeetingAudioAttachment) => {
    if (!incoming?.fileName?.trim()) return;
    const idx = result.findIndex((existing) =>
      isSameAttachment(existing, incoming)
    );
    if (idx < 0) {
      result.push({ ...incoming });
      return;
    }
    const existing = result[idx];
    result[idx] = {
      ...existing,
      fileName: existing.fileName || incoming.fileName,
      driveFileId: existing.driveFileId?.trim() || incoming.driveFileId?.trim() || undefined,
      fileUrl: existing.fileUrl?.trim() || incoming.fileUrl?.trim() || undefined,
      sizeBytes:
        typeof existing.sizeBytes === 'number' && existing.sizeBytes > 0
          ? existing.sizeBytes
          : incoming.sizeBytes,
    };
  };

  for (const item of safePrimary) upsert(item);
  for (const item of safeSecondary) upsert(item);
  return result;
}

/**
 * 월례회 기타 안건 정본 목록 조회 (구조화 etcAgendas 우선, 레거시 etcNotes 자동 변환).
 */
export function resolveMeetingEtcAgendas(
  note: Pick<MeetingNote, 'etcAgendas' | 'etcNotes'>
): MeetingEtcAgendaItem[] {
  if (Array.isArray(note.etcAgendas) && note.etcAgendas.length > 0) {
    return note.etcAgendas;
  }
  const legacy = note.etcNotes?.trim();
  if (legacy) {
    return [
      {
        id: 'etc_legacy',
        title: '기타 논의',
        content: legacy,
      },
    ];
  }
  return [];
}

function mergeEtcAgendasFieldLevel(
  baseList: MeetingEtcAgendaItem[] | undefined,
  localList: MeetingEtcAgendaItem[] | undefined,
  remoteList: MeetingEtcAgendaItem[] | undefined,
  remoteIsNewerNote: boolean
): MeetingEtcAgendaItem[] | undefined {
  if (!localList?.length && !remoteList?.length) return undefined;
  const safeLocal = localList || [];
  const safeRemote = remoteList || [];
  const baseById = baseList ? new Map(baseList.map((a) => [a.id, a])) : null;
  const localById = new Map(safeLocal.map((a) => [a.id, a]));
  const remoteById = new Map(safeRemote.map((a) => [a.id, a]));

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of safeLocal) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      ids.push(item.id);
    }
  }
  for (const item of safeRemote) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      ids.push(item.id);
    }
  }

  const out: MeetingEtcAgendaItem[] = [];
  for (const id of ids) {
    const b = baseById?.get(id);
    const l = localById.get(id);
    const r = remoteById.get(id);
    if (l && !r) {
      if (!b || !stableEqual(b, l)) out.push(l);
    } else if (!l && r) {
      if (!b || !stableEqual(b, r)) out.push(r);
    } else if (l && r) {
      const lChanged = b ? !stableEqual(b, l) : true;
      const rChanged = b ? !stableEqual(b, r) : true;
      if (!lChanged && rChanged) out.push(r);
      else if (lChanged && !rChanged) out.push(l);
      else out.push(remoteIsNewerNote ? r : l);
    }
  }
  return out;
}

/**
 * 동일 ID의 MeetingNote를 필드·역할·체크리스트·행사 의견 단위로 세밀하게 3-Way 병합한다.
 * - snapshotMergeEngine 및 실시간 라이브 동기화 훅 양측에서 단일 병합 규칙으로 공유한다.
 */
export function mergeMeetingNoteFieldLevel(
  base: MeetingNote | undefined,
  local: MeetingNote,
  remote: MeetingNote,
  options?: { protectedMemoRoleKey?: string | null; protectScalarFields?: boolean }
): MeetingNote {
  const remoteNewer = isRemoteNewer(local.updatedAt, remote.updatedAt);

  const pickScalar = <K extends keyof MeetingNote>(key: K): MeetingNote[K] => {
    if (options?.protectScalarFields) return local[key];
    if (base) {
      const lChanged = !stableEqual(base[key], local[key]);
      const rChanged = !stableEqual(base[key], remote[key]);
      if (!lChanged && rChanged) return remote[key];
      if (lChanged && !rChanged) return local[key];
    }
    return remoteNewer ? remote[key] : local[key];
  };

  const mergedRoleNotes =
    local.roleNotes || remote.roleNotes
      ? mergeMeetingRoleNotesThreeWay(
          base?.roleNotes,
          local.roleNotes,
          remote.roleNotes,
          { protectedMemoRoleKey: options?.protectedMemoRoleKey }
        )
      : undefined;

  const mergedEventOpinions = mergeEventOpinionsFieldLevel(
    base?.eventOpinions,
    local.eventOpinions,
    remote.eventOpinions,
    remoteNewer
  );

  const mergedEtcAgendas = mergeEtcAgendasFieldLevel(
    base?.etcAgendas,
    local.etcAgendas,
    remote.etcAgendas,
    remoteNewer
  );

  const mergedActionItems = mergeActionItemsFieldLevel(
    base?.actionItems,
    local.actionItems || [],
    remote.actionItems || [],
    remoteNewer
  );

  const mergedAttendees = Array.from(
    new Set([
      ...(local.attendeeMemberIds || []),
      ...(remote.attendeeMemberIds || []),
    ])
  );

  const mergedAudioFiles = mergeMeetingAudioAttachments(
    local.audioFiles,
    remote.audioFiles
  );
  const firstBackedAudio = mergedAudioFiles.find((a) =>
    Boolean(a.driveFileId?.trim())
  );

  return {
    ...local,
    title: pickScalar('title'),
    meetingDate: pickScalar('meetingDate'),
    location: pickScalar('location'),
    summary: pickScalar('summary'),
    body: pickScalar('body'),
    etcNotes: pickScalar('etcNotes'),
    etcAgendas: mergedEtcAgendas,
    transcript: local.transcript || remote.transcript,
    agendaItems: pickScalar('agendaItems'),
    decisions: pickScalar('decisions'),
    attendeeMemberIds: mergedAttendees,
    eventOpinions: mergedEventOpinions,
    roleNotes: mergedRoleNotes,
    actionItems: mergedActionItems,
    audioFiles: mergedAudioFiles.length > 0 ? mergedAudioFiles : undefined,
    audioFileName: local.audioFileName || remote.audioFileName,
    audioDriveFileId:
      local.audioDriveFileId ||
      remote.audioDriveFileId ||
      firstBackedAudio?.driveFileId,
    audioFileUrl:
      local.audioFileUrl || remote.audioFileUrl || firstBackedAudio?.fileUrl,
    documentDriveFileId: local.documentDriveFileId || remote.documentDriveFileId,
    documentFileName: local.documentFileName || remote.documentFileName,
    documentFileUrl: local.documentFileUrl || remote.documentFileUrl,
    generatedByAi: Boolean(local.generatedByAi || remote.generatedByAi),
    aiModelUsed: local.aiModelUsed || remote.aiModelUsed,
    updatedAt: maxIso(local.updatedAt, remote.updatedAt),
  };
}

/**
 * 편집 중인 회의록에 사용자가 직접 작성한 실질 내용이 있는지 판별한다.
 * - true면 AI 실행 시 '기존 내용 대조 → 빠진 부분 보충' 모드로 동작한다.
 * - false면 'AI 초안 전체 채우기' 모드로 동작한다.
 */
export function hasSubstantiveMeetingDraft(draft: {
  summary?: string;
  body?: string;
  etcNotes?: string;
  etcAgendas?: MeetingEtcAgendaItem[];
  agendaItems?: string[];
  decisions?: string[];
  eventOpinions?: MeetingEventOpinion[];
  roleNotes?: MeetingRoleNote[];
  actionItems?: MeetingActionItem[];
}): boolean {
  if (draft.summary?.trim()) return true;
  if (draft.body?.trim()) return true;
  if (draft.etcNotes?.trim()) return true;
  if (draft.etcAgendas?.some((a) => a.title.trim() || a.content.trim())) return true;
  if (draft.agendaItems?.some((a) => a.trim())) return true;
  if (draft.decisions?.some((d) => d.trim())) return true;
  if (draft.eventOpinions?.some((o) => o.opinion.trim())) return true;
  if (
    draft.roleNotes?.some(
      (r) => r.memo.trim() || r.checklist.some((c) => c.text.trim())
    )
  ) {
    return true;
  }
  if (draft.actionItems?.some((a) => a.text.trim())) return true;
  return false;
}

export interface PreviousMonthlyEventOpinionRecord {
  noteId: string;
  noteTitle: string;
  monthKey: string;
  monthLabel: string;
  meetingDate: string;
  kind: MeetingEventOpinionKind;
  opinion: string;
}

export interface PreviousMonthlyEtcAgendaRecord {
  noteId: string;
  noteTitle: string;
  monthKey: string;
  monthLabel: string;
  meetingDate: string;
  agendaId: string;
  title: string;
  content: string;
}

const OPINION_KIND_LABEL: Record<MeetingEventOpinionKind, string> = {
  FEEDBACK: '피드백',
  BRIEFING: '브리핑',
  GENERAL: '안건',
};

function resolveMonthlyNoteMonthKey(
  note: Pick<MeetingNote, 'monthKey' | 'meetingDate'>
): string {
  return (note.monthKey || note.meetingDate || '').slice(0, 7);
}

function formatMonthlyShortLabel(
  monthKey: string,
  referenceMonthKey?: string
): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey || '이전';
  const [, year, monthStr] = match;
  const monthNum = Number(monthStr);
  const refYear =
    referenceMonthKey && /^\d{4}-\d{2}$/.test(referenceMonthKey)
      ? referenceMonthKey.slice(0, 4)
      : undefined;
  if (refYear && refYear !== year) {
    return `${year.slice(2)}년 ${monthNum}월`;
  }
  return `${monthNum}월`;
}

function normalizeTitleKey(raw?: string): string {
  return (raw || '').replace(/\s+/g, '').toLowerCase();
}

function isPriorMonthlyNote(
  candidate: MeetingNote,
  params: {
    currentNoteId?: string;
    beforeMonthKey?: string;
    beforeMeetingDate?: string;
  }
): boolean {
  if (candidate.scope !== 'MONTHLY') return false;
  if (params.currentNoteId && candidate.id === params.currentNoteId) return false;
  const candYm = resolveMonthlyNoteMonthKey(candidate);
  if (!params.beforeMonthKey) return true;
  if (!candYm) return false;
  if (candYm < params.beforeMonthKey) return true;
  if (candYm > params.beforeMonthKey) return false;
  // 동일 월인 경우: 더 이른 meetingDate인 기록만 포함
  if (
    params.beforeMeetingDate &&
    candidate.meetingDate &&
    candidate.meetingDate < params.beforeMeetingDate
  ) {
    return true;
  }
  return false;
}

/**
 * 특정 행사에 대해 이전 월례회들에서 기록된 의견(브리핑·피드백·안건)을 시간순으로 조회한다.
 * - 1순위: eventId 일치 (회기 경계 전년도 12월 논의 등 포함)
 * - 2순위(폴백): 동일 회기 내 정규화 행사명(eventTitle) 일치
 */
export function getPreviousMonthlyEventOpinions(params: {
  meetingNotes?: MeetingNote[];
  termId: string;
  eventId?: string;
  eventTitle?: string;
  currentNoteId?: string;
  beforeMonthKey?: string;
  beforeMeetingDate?: string;
}): PreviousMonthlyEventOpinionRecord[] {
  const notes = params.meetingNotes || [];
  if (notes.length === 0) return [];
  const targetEventId = params.eventId?.trim();
  const targetTitleKey = normalizeTitleKey(params.eventTitle);
  if (!targetEventId && !targetTitleKey) return [];

  const priorNotes = notes
    .filter((n) =>
      isPriorMonthlyNote(n, {
        currentNoteId: params.currentNoteId,
        beforeMonthKey: params.beforeMonthKey,
        beforeMeetingDate: params.beforeMeetingDate,
      })
    )
    .sort((a, b) => {
      const ymCmp = resolveMonthlyNoteMonthKey(a).localeCompare(
        resolveMonthlyNoteMonthKey(b)
      );
      if (ymCmp !== 0) return ymCmp;
      const dateCmp = (a.meetingDate || '').localeCompare(b.meetingDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  const out: PreviousMonthlyEventOpinionRecord[] = [];
  for (const note of priorNotes) {
    const opinions = note.eventOpinions || [];
    if (opinions.length === 0) continue;
    const monthKey = resolveMonthlyNoteMonthKey(note);
    const monthLabel = formatMonthlyShortLabel(monthKey, params.beforeMonthKey);

    for (const op of opinions) {
      const text = op.opinion.trim();
      if (!text) continue;
      const idMatched = Boolean(targetEventId && op.eventId === targetEventId);
      const titleFallbackMatched =
        !idMatched &&
        note.termId === params.termId &&
        Boolean(
          targetTitleKey &&
            normalizeTitleKey(op.eventTitle) === targetTitleKey
        );
      if (!idMatched && !titleFallbackMatched) continue;
      out.push({
        noteId: note.id,
        noteTitle: note.title,
        monthKey,
        monthLabel,
        meetingDate: note.meetingDate,
        kind: op.kind,
        opinion: text,
      });
    }
  }
  return out;
}

/**
 * 동일 회기 내 최근 이전 월례회의 기타 안건 목록을 최신순으로 조회한다.
 * - 구조화 `etcAgendas`와 레거시 `etcNotes`를 모두 포함하며, 비어 있지 않은 안건이 있는 최근 `maxMonths`개 월례회만 반환한다.
 */
export function getPreviousMonthlyEtcAgendas(params: {
  meetingNotes?: MeetingNote[];
  termId: string;
  currentNoteId?: string;
  beforeMonthKey?: string;
  beforeMeetingDate?: string;
  maxMonths?: number;
}): PreviousMonthlyEtcAgendaRecord[] {
  const notes = params.meetingNotes || [];
  if (notes.length === 0) return [];
  const limit = Math.max(1, params.maxMonths ?? 3);

  const priorNotes = notes
    .filter(
      (n) =>
        n.termId === params.termId &&
        isPriorMonthlyNote(n, {
          currentNoteId: params.currentNoteId,
          beforeMonthKey: params.beforeMonthKey,
          beforeMeetingDate: params.beforeMeetingDate,
        })
    )
    .sort((a, b) => {
      const ymCmp = resolveMonthlyNoteMonthKey(b).localeCompare(
        resolveMonthlyNoteMonthKey(a)
      );
      if (ymCmp !== 0) return ymCmp;
      const dateCmp = (b.meetingDate || '').localeCompare(a.meetingDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  const out: PreviousMonthlyEtcAgendaRecord[] = [];
  let collectedMonths = 0;

  for (const note of priorNotes) {
    const agendas = resolveMeetingEtcAgendas(note).filter(
      (a) => a.title.trim() || a.content.trim()
    );
    if (agendas.length === 0) continue;
    collectedMonths += 1;
    const monthKey = resolveMonthlyNoteMonthKey(note);
    const monthLabel = formatMonthlyShortLabel(monthKey, params.beforeMonthKey);
    for (const agenda of agendas) {
      out.push({
        noteId: note.id,
        noteTitle: note.title,
        monthKey,
        monthLabel,
        meetingDate: note.meetingDate,
        agendaId: agenda.id,
        title: agenda.title.trim(),
        content: agenda.content.trim(),
      });
    }
    if (collectedMonths >= limit) break;
  }

  return out;
}

export function formatCarriedOverOpinionSnippet(
  record: Pick<PreviousMonthlyEventOpinionRecord, 'monthLabel' | 'kind' | 'opinion'>
): string {
  const body = record.opinion.trim();
  if (!body) return '';
  const tag = `[${record.monthLabel} ${OPINION_KIND_LABEL[record.kind] || '안건'}]`;
  return body.includes('\n') ? `${tag}\n${body}` : `${tag} ${body}`;
}

export function formatCarriedOverEtcSnippet(
  record: Pick<PreviousMonthlyEtcAgendaRecord, 'monthLabel' | 'content'>
): string {
  const body = record.content.trim();
  if (!body) return '';
  const tag = `[${record.monthLabel} 논의]`;
  return body.includes('\n') ? `${tag}\n${body}` : `${tag} ${body}`;
}

export function isSnippetAlreadyIncluded(
  existingText: string,
  snippet: string
): boolean {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return true;
  return existingText.trim().includes(cleanSnippet);
}

export function appendCarriedOverText(
  existingText: string,
  snippet: string
): { text: string; added: boolean } {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return { text: existingText, added: false };
  const cleanExisting = existingText.trim();
  if (cleanExisting.includes(cleanSnippet)) {
    return { text: existingText, added: false };
  }
  if (!cleanExisting) {
    return { text: cleanSnippet, added: true };
  }
  return { text: `${cleanExisting}\n${cleanSnippet}`, added: true };
}
