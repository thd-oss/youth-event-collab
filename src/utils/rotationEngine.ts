import {
  AppSnapshot,
  FiscalTerm,
  Member,
  RotationCadence,
  RotationEligibleScope,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import {
  isSystemChurchMember,
  resolveOrgChartGroups,
} from './orgChartDisplay';
import { createId } from './scheduleEngine';
import {
  compareIsoDates,
  isValidIsoDate,
  parsePlainDate,
  todayPlainDateIso,
} from './temporalBridge';

export const ROTATION_CADENCE_LABEL: Record<RotationCadence, string> = {
  MONTHLY: '월간',
  WEEKLY: '주간',
  CUSTOM: '자유',
};

export const ROTATION_ELIGIBLE_SCOPE_LABEL: Record<RotationEligibleScope, string> = {
  ALL: '전체회원',
  LEADERSHIP: '리더십',
  SHEPHERDING: '목양팀',
};

export interface RotationEligibleCandidate {
  key: string;
  name: string;
  /** 앱 가입 멤버 ID (미가입 목원이면 undefined) */
  memberId?: string;
  isExternal: boolean;
  /** 미가입 목원일 때 조직도 소속 목장에서 자동 해석된 전달 목자 멤버 ID */
  defaultNotifyLeaderMemberId?: string;
  /** 전달 목자 표시명 (칩 미리보기용) */
  defaultNotifyLeaderName?: string;
  /** 이 순번표에서의 누적 배정 횟수 */
  assignedCount: number;
}

/** 순번표 탭 맥락에서 중복되는 "~~ 순서 / ~~ 순번 / ~~ 순번표" 접미어를 정리한 간결 표시명 */
export function formatRotationDisplayTitle(rawTitle: string): string {
  const trimmed = (rawTitle || '').trim();
  const stripped = trimmed.replace(/\s*(정기\s*)?(순번표|순번|순서)$/u, '').trim();
  return stripped || trimmed;
}

/**
 * 멤버 삭제 시 스냅샷 전체의 참조 무결성을 원자적으로 정리한다.
 * - memberStandingRoles, tfAssignments, notificationLogs 제거
 * - 개인 지정 업무(assigneeMemberId) 안전 해제
 * - 정기 순번표의 memberId / notifyLeaderMemberId 참조 해제 (표시 이름은 보존)
 */
export function removeMembersFromSnapshot(
  snapshot: AppSnapshot,
  memberIdsToRemove: string[]
): AppSnapshot {
  const removeSet = new Set(memberIdsToRemove);
  if (removeSet.size === 0) return snapshot;

  const removedNameMap = new Map(
    snapshot.members
      .filter((m) => removeSet.has(m.id))
      .map((m) => [m.id, m.name])
  );

  return {
    ...snapshot,
    members: snapshot.members.filter((m) => !removeSet.has(m.id)),
    memberStandingRoles: snapshot.memberStandingRoles.filter(
      (msr) => !removeSet.has(msr.memberId)
    ),
    tfAssignments: snapshot.tfAssignments.filter(
      (a) => !removeSet.has(a.memberId)
    ),
    notificationLogs: snapshot.notificationLogs.filter(
      (log) => !removeSet.has(log.recipientMemberId)
    ),
    driveFolderPermissions: (snapshot.driveFolderPermissions || []).filter(
      (perm) => !removeSet.has(perm.memberId)
    ),
    meetingNotes: (snapshot.meetingNotes || []).map((note) => ({
      ...note,
      attendeeMemberIds: note.attendeeMemberIds.filter((id) => !removeSet.has(id)),
      actionItems: note.actionItems.map((item) =>
        item.ownerMemberId && removeSet.has(item.ownerMemberId)
          ? { ...item, ownerMemberId: undefined }
          : item
      ),
      roleNotes: note.roleNotes?.map((rn) => ({
        ...rn,
        assigneeMemberIds: (rn.assigneeMemberIds || []).filter(
          (id) => !removeSet.has(id)
        ),
      })),
    })),
    notificationRules: (snapshot.notificationRules || []).map((rule) =>
      rule.customMemberIds?.some((id) => removeSet.has(id))
        ? {
            ...rule,
            customMemberIds: rule.customMemberIds.filter(
              (id) => !removeSet.has(id)
            ),
          }
        : rule
    ),
    tasks: snapshot.tasks.map((task) => {
      const deadSingle = Boolean(
        task.assigneeMemberId && removeSet.has(task.assigneeMemberId)
      );
      const deadMulti = Boolean(
        task.assigneeMemberIds?.some((id) => removeSet.has(id))
      );
      const deadChecklist = task.checklist.some((c) =>
        c.assigneeMemberIds?.some((id) => removeSet.has(id))
      );
      if (!deadSingle && !deadMulti && !deadChecklist) return task;
      const nextMulti = task.assigneeMemberIds
        ? task.assigneeMemberIds.filter((id) => !removeSet.has(id))
        : undefined;
      return {
        ...task,
        assigneeMemberId: deadSingle
          ? nextMulti && nextMulti.length > 0
            ? nextMulti[0]
            : undefined
          : task.assigneeMemberId,
        ...(task.assigneeMemberIds ? { assigneeMemberIds: nextMulti } : {}),
        checklist: deadChecklist
          ? task.checklist.map((c) =>
              c.assigneeMemberIds?.some((id) => removeSet.has(id))
                ? {
                    ...c,
                    assigneeMemberIds: c.assigneeMemberIds.filter(
                      (id) => !removeSet.has(id)
                    ),
                  }
                : c
            )
          : task.checklist,
      };
    }),
    ...(snapshot.dayRunSheetItems
      ? {
          dayRunSheetItems: snapshot.dayRunSheetItems.map((item) => {
            const deadAssignee = Boolean(
              item.assigneeMemberId && removeSet.has(item.assigneeMemberId)
            );
            const deadDoneBy = Boolean(
              item.doneByMemberId && removeSet.has(item.doneByMemberId)
            );
            if (!deadAssignee && !deadDoneBy) return item;
            return {
              ...item,
              assigneeMemberId: deadAssignee ? undefined : item.assigneeMemberId,
              assigneeText:
                deadAssignee && !item.assigneeText?.trim()
                  ? removedNameMap.get(item.assigneeMemberId!)
                  : item.assigneeText,
              doneByMemberId: deadDoneBy ? undefined : item.doneByMemberId,
            };
          }),
        }
      : {}),
    ...(snapshot.runSheetRoutinePresets
      ? {
          runSheetRoutinePresets: snapshot.runSheetRoutinePresets.map((preset) =>
            preset.defaultAssigneeMemberId &&
            removeSet.has(preset.defaultAssigneeMemberId)
              ? { ...preset, defaultAssigneeMemberId: undefined }
              : preset
          ),
        }
      : {}),
    ...(snapshot.orgChart
      ? {
          orgChart: {
            ...snapshot.orgChart,
            pastor:
              snapshot.orgChart.pastor.memberId &&
              removeSet.has(snapshot.orgChart.pastor.memberId)
                ? { ...snapshot.orgChart.pastor, memberId: undefined }
                : snapshot.orgChart.pastor,
            directorDeacon:
              snapshot.orgChart.directorDeacon.memberId &&
              removeSet.has(snapshot.orgChart.directorDeacon.memberId)
                ? { ...snapshot.orgChart.directorDeacon, memberId: undefined }
                : snapshot.orgChart.directorDeacon,
            functionalTeams: snapshot.orgChart.functionalTeams.map((team) => ({
              ...team,
              leadMemberId:
                team.leadMemberId && removeSet.has(team.leadMemberId)
                  ? undefined
                  : team.leadMemberId,
              subLeadMemberId:
                team.subLeadMemberId && removeSet.has(team.subLeadMemberId)
                  ? undefined
                  : team.subLeadMemberId,
              memberIds: team.memberIds?.filter((id) => !removeSet.has(id)),
            })),
            mokjangUnits: snapshot.orgChart.mokjangUnits.map((unit) => ({
              ...unit,
              leaderMemberId:
                unit.leaderMemberId && removeSet.has(unit.leaderMemberId)
                  ? undefined
                  : unit.leaderMemberId,
              assistantMemberIds: unit.assistantMemberIds?.filter(
                (id) => !removeSet.has(id)
              ),
            })),
          },
        }
      : {}),
    rotationSchedules: (snapshot.rotationSchedules || []).map((schedule) => ({
      ...schedule,
      slots: schedule.slots.map((slot) => {
        const hadMember = slot.memberId && removeSet.has(slot.memberId);
        const hadLeader =
          slot.notifyLeaderMemberId && removeSet.has(slot.notifyLeaderMemberId);
        if (!hadMember && !hadLeader) return slot;
        return {
          ...slot,
          memberId: hadMember ? undefined : slot.memberId,
          assigneeName:
            slot.assigneeName ||
            (slot.memberId ? removedNameMap.get(slot.memberId) || '' : ''),
          notifyLeaderMemberId: hadLeader
            ? undefined
            : slot.notifyLeaderMemberId,
        };
      }),
    })),
  };
}

/** 회기 시작 연도 기준 1~12월 월간 순번 슬롯 생성 (각 월 마지막 토요일 기준) */
export function buildMonthlyRotationSlots(termStartDate: string): RotationSlot[] {
  const base = parsePlainDate(termStartDate);
  const year = base.year;
  const slots: RotationSlot[] = [];

  for (let month = 1; month <= 12; month += 1) {
    const firstOfMonth = parsePlainDate(
      `${year}-${String(month).padStart(2, '0')}-01`
    );
    const lastDayNum = firstOfMonth.daysInMonth;
    let cursor = parsePlainDate(
      `${year}-${String(month).padStart(2, '0')}-${String(lastDayNum).padStart(2, '0')}`
    );
    // dayOfWeek: 1(Mon)..6(Sat)..7(Sun) -> 마지막 토요일 계산
    while (cursor.dayOfWeek !== 6) {
      cursor = cursor.subtract({ days: 1 });
    }
    slots.push({
      id: createId('rslot'),
      label: `${month}월`,
      dateIso: cursor.toString(),
      assigneeName: '',
    });
  }
  return slots;
}

/** 회기 기간(startDate ~ endDate) 내 매주 주일(일요일) 슬롯 자동 생성 */
export function buildWeeklySundaySlots(
  startDate: string,
  endDate: string
): RotationSlot[] {
  const start = parsePlainDate(startDate);
  const end = parsePlainDate(endDate);
  if (compareIsoDates(start.toString(), end.toString()) > 0) {
    return [];
  }

  // 시작일 당일 또는 이후 첫 번째 일요일(dayOfWeek === 7)
  const offsetToSunday = (7 - start.dayOfWeek) % 7;
  let cursor = start.add({ days: offsetToSunday });
  const slots: RotationSlot[] = [];

  while (compareIsoDates(cursor.toString(), end.toString()) <= 0) {
    slots.push({
      id: createId('rslot'),
      label: `${cursor.month}/${cursor.day}`,
      dateIso: cursor.toString(),
      assigneeName: '',
    });
    cursor = cursor.add({ days: 7 });
  }
  return slots;
}

export interface ResolvedRotationSlot {
  displayName: string;
  isSkipped: boolean;
  isEmpty: boolean;
  /** true이면 허브에 미가입된 일반 목원이 담당 */
  isExternalMember: boolean;
  directMember?: Member;
  notifyLeader?: Member;
  /** 실제 허브 알림을 받을 대상 멤버 ID (리더 본인이면 본인, 비가입 목원이면 전달 목자) */
  recipientMemberId?: string;
  /** true이면 비가입 목원을 대신해 목자가 알림을 수신·전달 */
  viaLeaderRelay: boolean;
  recipientBadgeText: string;
}

/**
 * 순번 슬롯의 표시 이름과 실제 알림 수신 대상(리더 본인 vs 비가입 목원의 전달 목자)을 단일 규칙으로 해석한다.
 */
export function resolveRotationSlot(
  members: Member[],
  slot: RotationSlot
): ResolvedRotationSlot {
  const directMember = slot.memberId
    ? members.find((m) => m.id === slot.memberId)
    : undefined;
  const rawName = (directMember?.name || slot.assigneeName || '').trim();
  const isSkipped = rawName === '-' || rawName === '휴회' || rawName === '없음';
  const isEmpty = !rawName;

  if (isEmpty) {
    return {
      displayName: '',
      isSkipped: false,
      isEmpty: true,
      isExternalMember: false,
      viaLeaderRelay: false,
      recipientBadgeText: '미배정',
    };
  }

  if (isSkipped) {
    return {
      displayName: rawName,
      isSkipped: true,
      isEmpty: false,
      isExternalMember: false,
      viaLeaderRelay: false,
      recipientBadgeText: '휴회',
    };
  }

  if (directMember) {
    return {
      displayName: directMember.name,
      isSkipped: false,
      isEmpty: false,
      isExternalMember: false,
      directMember,
      recipientMemberId: directMember.id,
      viaLeaderRelay: false,
      recipientBadgeText: '본인 알림',
    };
  }

  const notifyLeader = slot.notifyLeaderMemberId
    ? members.find((m) => m.id === slot.notifyLeaderMemberId)
    : undefined;

  if (notifyLeader) {
    return {
      displayName: rawName,
      isSkipped: false,
      isEmpty: false,
      isExternalMember: true,
      notifyLeader,
      recipientMemberId: notifyLeader.id,
      viaLeaderRelay: true,
      recipientBadgeText: `${notifyLeader.name} 목자 전달`,
    };
  }

  return {
    displayName: rawName,
    isSkipped: false,
    isEmpty: false,
    isExternalMember: true,
    viaLeaderRelay: false,
    recipientBadgeText: '전달 목자 미지정',
  };
}

/**
 * 이름 문자열(전체 이름 또는 고유 2글자 이름, 예: "송연" -> "김송연")로 등록 리더를 탐색한다.
 * 동명이인/동일 2글자 충돌이 있으면 모호성을 피하기 위해 undefined를 반환한다.
 */
export function matchMemberByNameToken(
  members: Member[],
  rawToken: string
): Member | undefined {
  const token = rawToken.trim();
  if (!token || token === '-' || token === '휴회') return undefined;

  const exact = members.find((m) => m.name.trim() === token);
  if (exact) return exact;

  if (token.length >= 2) {
    const suffixMatches = members.filter(
      (m) => m.name.trim().length >= token.length && m.name.trim().endsWith(token)
    );
    if (suffixMatches.length === 1) {
      return suffixMatches[0];
    }
  }
  return undefined;
}

/**
 * 쉼표/줄바꿈/슬래시로 구분된 이름 목록을 기존 슬롯에 순서대로 일괄 채운다.
 * - 허브 등록 리더와 일치하면 memberId 자동 연결
 * - 미등록 목원 이름이면 memberId는 비우고 fallbackNotifyLeaderId(선택)를 전달 목자로 연결
 */
export function applyBulkNamesToSlots(
  slots: RotationSlot[],
  rawNamesText: string,
  members: Member[],
  fallbackNotifyLeaderId?: string
): { slots: RotationSlot[]; matchedLeaderCount: number; externalMemberCount: number } {
  const tokens = rawNamesText
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  let matchedLeaderCount = 0;
  let externalMemberCount = 0;

  const nextSlots = slots.map((slot, idx) => {
    if (idx >= tokens.length) return slot;
    const token = tokens[idx];
    if (token === '-' || token === '휴회') {
      return {
        ...slot,
        memberId: undefined,
        assigneeName: '-',
        notifyLeaderMemberId: undefined,
      };
    }
    const matched = matchMemberByNameToken(members, token);
    if (matched) {
      matchedLeaderCount += 1;
      return {
        ...slot,
        memberId: matched.id,
        assigneeName: matched.name,
        notifyLeaderMemberId: undefined,
      };
    }
    externalMemberCount += 1;
    return {
      ...slot,
      memberId: undefined,
      assigneeName: token,
      notifyLeaderMemberId:
        slot.notifyLeaderMemberId || fallbackNotifyLeaderId || undefined,
    };
  });

  return { slots: nextSlots, matchedLeaderCount, externalMemberCount };
}

/** 선택한 리더 목록을 슬롯에 라운드 로빈으로 자동 순환 배정한다 */
export function applyRoundRobinMembers(
  slots: RotationSlot[],
  orderedMembers: Member[]
): RotationSlot[] {
  if (orderedMembers.length === 0) return slots;
  let memberCursor = 0;
  return slots.map((slot) => {
    const trimmed = slot.assigneeName.trim();
    if (trimmed === '-' || trimmed === '휴회') return slot;
    const m = orderedMembers[memberCursor % orderedMembers.length];
    memberCursor += 1;
    return {
      ...slot,
      memberId: m.id,
      assigneeName: m.name,
      notifyLeaderMemberId: undefined,
    };
  });
}

/**
 * 순번 슬롯 알림 발송용 메시지 페이로드를 생성한다.
 * - 리더 본인: 직접 준비 안내
 * - 허브 미가입 목원: 담당 목자에게 사전 전달 요청 발송
 */
export function buildRotationNotificationContent(
  schedule: RotationSchedule,
  slot: RotationSlot,
  members: Member[]
): {
  recipientMemberId: string;
  viaLeaderRelay: boolean;
  recipientName: string;
  title: string;
  body: string;
} | null {
  const resolved = resolveRotationSlot(members, slot);
  if (!resolved.recipientMemberId) return null;

  const dateInfo =
    slot.dateIso && isValidIsoDate(slot.dateIso) ? ` (${slot.dateIso})` : '';

  if (resolved.viaLeaderRelay && resolved.notifyLeader) {
    return {
      recipientMemberId: resolved.recipientMemberId,
      viaLeaderRelay: true,
      recipientName: resolved.notifyLeader.name,
      title: `[${schedule.title}] ${slot.label} ${resolved.displayName} 목원 순서 전달 요청`,
      body: `${slot.label}${dateInfo} "${schedule.title}" 담당은 ${resolved.displayName} 목원입니다. 허브 미가입 목원이므로 담당 목자님(${resolved.notifyLeader.name})께서 사전에 안내·전달해 주세요.`,
    };
  }

  return {
    recipientMemberId: resolved.recipientMemberId,
    viaLeaderRelay: false,
    recipientName: resolved.displayName,
    title: `[${schedule.title}] ${slot.label} 담당 순서 안내`,
    body: `${slot.label}${dateInfo} "${schedule.title}" 담당 순서입니다. 사전에 준비 사항을 확인해 주세요.`,
  };
}

/** 오늘 기준으로 가장 가까운 다가오는 순번 슬롯(최대 N일 이내, 없으면 다음 1건)을 찾는다 */
export function findUpcomingRotationSlots(
  schedule: RotationSchedule,
  withinDays = 14,
  todayIso = todayPlainDateIso()
): RotationSlot[] {
  const dated = schedule.slots
    .filter((s) => s.dateIso && isValidIsoDate(s.dateIso))
    .filter((s) => compareIsoDates(s.dateIso!, todayIso) >= 0)
    .sort((a, b) => compareIsoDates(a.dateIso!, b.dateIso!));

  if (dated.length === 0) return [];

  const horizon = parsePlainDate(todayIso).add({ days: withinDays }).toString();
  const near = dated.filter((s) => compareIsoDates(s.dateIso!, horizon) <= 0);
  return near.length > 0 ? near : [dated[0]];
}

export function getTermRotationSchedules(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm
): RotationSchedule[] {
  return (snapshot.rotationSchedules || [])
    .filter((s) => s.termId === activeTerm.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

function normalizeCandidateName(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toLowerCase();
}

/**
 * 자유 입력된 이름에 대해 가입 멤버 ID 또는 조직도 소속 목장 전달 목자를 자동 탐색한다.
 */
export function findMemberOrExternalLeaderForName(
  snapshot: AppSnapshot,
  name: string
): { memberId?: string; defaultNotifyLeaderMemberId?: string } {
  const norm = normalizeCandidateName(name);
  if (!norm) return {};

  const matchedMember = snapshot.members.find(
    (m) => !isSystemChurchMember(m) && normalizeCandidateName(m.name) === norm
  );
  if (matchedMember) {
    return { memberId: matchedMember.id };
  }

  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  for (const unit of snapshot.orgChart?.mokjangUnits || []) {
    const hasMatch = (unit.memberNames || []).some(
      (n) => normalizeCandidateName(n) === norm
    );
    if (!hasMatch) continue;
    const leaderId =
      (unit.leaderMemberId && memberById.has(unit.leaderMemberId)
        ? unit.leaderMemberId
        : undefined) ||
      (unit.assistantMemberIds || []).find((id) => memberById.has(id));
    if (leaderId) {
      return { defaultNotifyLeaderMemberId: leaderId };
    }
  }
  return {};
}

/**
 * 순번표별 대상자 범위(ALL / LEADERSHIP / SHEPHERDING)에 맞는 후보 목록을 산출한다.
 * - 시스템 교회계정, 담당 교역자, 부장집사는 기본 후보에서 제외된다.
 * - 동일 이름은 가입 멤버를 우선해 중복 제거한다.
 * - 이 순번표 배정 횟수 0회 우선 + 가나다순 정렬.
 */
export function buildRotationEligibleCandidates(
  snapshot: AppSnapshot,
  termId: string,
  scope: RotationEligibleScope,
  schedule?: RotationSchedule | null
): RotationEligibleCandidate[] {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const groups = resolveOrgChartGroups(snapshot, termId);
  const excludedIds = new Set<string>([
    ...groups.pastorIds,
    ...groups.directorDeaconIds,
  ]);
  for (const m of snapshot.members) {
    if (isSystemChurchMember(m)) excludedIds.add(m.id);
  }

  // 현재 순번표 누적 배정 횟수 집계 (휴회 '-', 빈 칸 제외)
  const countByMemberId = new Map<string, number>();
  const countByNormName = new Map<string, number>();
  for (const slot of schedule?.slots || []) {
    const trimmed = (slot.assigneeName || '').trim();
    if (trimmed === '-' || trimmed === '휴회') continue;
    if (slot.memberId && memberById.has(slot.memberId)) {
      countByMemberId.set(
        slot.memberId,
        (countByMemberId.get(slot.memberId) || 0) + 1
      );
    } else if (trimmed) {
      const norm = normalizeCandidateName(trimmed);
      if (norm) {
        countByNormName.set(norm, (countByNormName.get(norm) || 0) + 1);
      }
    }
  }

  const seenMemberIds = new Set<string>();
  const seenNormNames = new Set<string>();
  const candidates: RotationEligibleCandidate[] = [];

  const pushMember = (memberId: string) => {
    if (excludedIds.has(memberId) || seenMemberIds.has(memberId)) return;
    const member = memberById.get(memberId);
    if (!member) return;
    const norm = normalizeCandidateName(member.name);
    seenMemberIds.add(memberId);
    if (norm) seenNormNames.add(norm);
    candidates.push({
      key: `m:${memberId}`,
      name: member.name,
      memberId,
      isExternal: false,
      assignedCount:
        countByMemberId.get(memberId) || (norm ? countByNormName.get(norm) || 0 : 0),
    });
  };

  const pushExternal = (rawName: string, leaderMemberId?: string) => {
    const clean = rawName.trim();
    const norm = normalizeCandidateName(clean);
    if (!clean || !norm || seenNormNames.has(norm)) return;
    seenNormNames.add(norm);
    const validLeaderId =
      leaderMemberId && memberById.has(leaderMemberId)
        ? leaderMemberId
        : undefined;
    const leaderName = validLeaderId
      ? memberById.get(validLeaderId)?.name
      : undefined;
    candidates.push({
      key: `e:${norm}`,
      name: clean,
      isExternal: true,
      ...(validLeaderId
        ? {
            defaultNotifyLeaderMemberId: validLeaderId,
            defaultNotifyLeaderName: leaderName,
          }
        : {}),
      assignedCount: countByNormName.get(norm) || 0,
    });
  };

  if (scope === 'SHEPHERDING') {
    groups.mokjangLeaderIds.forEach(pushMember);
  } else if (scope === 'LEADERSHIP') {
    const orgChart = snapshot.orgChart;
    const leadershipIds = new Set<string>([
      ...groups.executiveIds,
      ...groups.functionalTeamLeadIds,
      ...groups.mokjangLeaderIds,
      ...(orgChart?.functionalTeams || []).flatMap((t) => t.memberIds || []),
    ]);
    if (leadershipIds.size > 0) {
      leadershipIds.forEach(pushMember);
    } else {
      snapshot.members.forEach((m) => pushMember(m.id));
    }
  } else {
    // ALL: 가입 멤버 우선 + 조직도 목장/기능팀 일반 명단 추가(전달 목자 자동 연결)
    snapshot.members.forEach((m) => pushMember(m.id));
    for (const unit of snapshot.orgChart?.mokjangUnits || []) {
      const leaderId =
        (unit.leaderMemberId && memberById.has(unit.leaderMemberId)
          ? unit.leaderMemberId
          : undefined) ||
        (unit.assistantMemberIds || []).find((id) => memberById.has(id));
      for (const name of unit.memberNames || []) {
        pushExternal(name, leaderId);
      }
    }
    for (const team of snapshot.orgChart?.functionalTeams || []) {
      for (const name of team.memberNames || []) {
        pushExternal(name);
      }
    }
  }

  return candidates.sort(
    (a, b) =>
      a.assignedCount - b.assignedCount || a.name.localeCompare(b.name, 'ko')
  );
}
