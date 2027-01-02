import {
  AppSnapshot,
  DayRunSheetItem,
  EventItem,
  Member,
  RunSheetRoutineCadence,
  RunSheetRoutinePreset,
  RunSheetTimeSlot,
  TaskItem,
} from '../types/domain';
import {
  createId,
  resolveTaskAndChecklistOwnerMembers,
} from './scheduleEngine';
import {
  compareIsoDates,
  formatKoreanShortDate,
  isValidIsoDate,
  parsePlainDate,
  todayPlainDateIso,
} from './temporalBridge';

export const RUN_SHEET_SLOT_ORDER: RunSheetTimeSlot[] = [
  'before_worship',
  'during_worship',
  'after_worship',
];

export const RUN_SHEET_SLOT_META: Record<
  RunSheetTimeSlot,
  { label: string; shortLabel: string; accentDot: string }
> = {
  before_worship: {
    label: '예배 전',
    shortLabel: '예배 전',
    accentDot: '#C28443',
  },
  during_worship: {
    label: '예배 · 진행',
    shortLabel: '예배·진행',
    accentDot: '#661926',
  },
  after_worship: {
    label: '예배 후',
    shortLabel: '예배 후',
    accentDot: '#00A870',
  },
};

export const RUN_SHEET_CADENCE_LABEL: Record<RunSheetRoutineCadence, string> = {
  weekly: '매주',
  first_sunday: '매월 첫째 주',
};

export function isSundayIso(dateIso: string): boolean {
  if (!isValidIsoDate(dateIso)) return false;
  return parsePlainDate(dateIso).dayOfWeek === 7;
}

export function isFirstSundayOfMonth(dateIso: string): boolean {
  if (!isSundayIso(dateIso)) return false;
  return parsePlainDate(dateIso).day <= 7;
}

export function getNextOrTodaySundayIso(todayIso = todayPlainDateIso()): string {
  const d = parsePlainDate(todayIso);
  const delta = (7 - d.dayOfWeek) % 7;
  return d.add({ days: delta }).toString();
}

export function resolveDefaultRunSheetDate(
  items: DayRunSheetItem[],
  termId: string,
  todayIso = todayPlainDateIso()
): string {
  const nextSunday = getNextOrTodaySundayIso(todayIso);
  const upcomingDates = items
    .filter(
      (item) =>
        item.termId === termId &&
        isValidIsoDate(item.dateIso) &&
        compareIsoDates(item.dateIso, todayIso) >= 0
    )
    .map((item) => item.dateIso)
    .sort(compareIsoDates);

  const nearestItemDate = upcomingDates[0];
  if (nearestItemDate && compareIsoDates(nearestItemDate, nextSunday) <= 0) {
    return nearestItemDate;
  }
  return nextSunday;
}

export function normalizeRunSheetTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function buildDefaultRunSheetRoutinePresets(
  termId: string,
  nowIso = new Date().toISOString()
): RunSheetRoutinePreset[] {
  return [
    {
      id: `rsp_${termId}_weekly_qr`,
      termId,
      cadence: 'weekly',
      slot: 'before_worship',
      title: '출석 QR 세팅',
      note: '예배당 입구 출석 QR 배치 및 스캔 테스트',
      enabled: true,
      sortOrder: 10,
      updatedAt: nowIso,
    },
    {
      id: `rsp_${termId}_weekly_agape`,
      termId,
      cadence: 'weekly',
      slot: 'before_worship',
      title: '애찬상 세팅 및 옮김이 섭외',
      note: '애찬상 세팅 확인 및 옮김이 인원 섭외',
      enabled: true,
      sortOrder: 20,
      updatedAt: nowIso,
    },
    {
      id: `rsp_${termId}_weekly_ppt`,
      termId,
      cadence: 'weekly',
      slot: 'before_worship',
      title: '방송실 예배 PPT 세팅',
      note: '방송실 컴퓨터 예배 PPT 전달 및 시연 확인',
      enabled: true,
      sortOrder: 30,
      updatedAt: nowIso,
    },
    {
      id: `rsp_${termId}_first_sun_meeting`,
      termId,
      cadence: 'first_sunday',
      slot: 'after_worship',
      title: '월례회 진행 · 자료 확인',
      note: '월례회 안건·회의록 사전 점검',
      enabled: true,
      sortOrder: 40,
      updatedAt: nowIso,
    },
  ];
}

export function buildItemsFromRoutinePresets(params: {
  presets: RunSheetRoutinePreset[];
  existingItemsForDate: DayRunSheetItem[];
  termId: string;
  dateIso: string;
  createdByMemberId: string;
  nowIso?: string;
}): DayRunSheetItem[] {
  const {
    presets,
    existingItemsForDate,
    termId,
    dateIso,
    createdByMemberId,
    nowIso = new Date().toISOString(),
  } = params;
  const firstSunday = isFirstSundayOfMonth(dateIso);

  const existingPresetIds = new Set(
    existingItemsForDate
      .map((item) => item.routinePresetId)
      .filter((id): id is string => Boolean(id))
  );
  const existingTitles = new Set(
    existingItemsForDate.map((item) => normalizeRunSheetTitle(item.title))
  );

  let nextSortOrder =
    existingItemsForDate.reduce(
      (max, item) => Math.max(max, item.sortOrder || 0),
      0
    ) + 10;

  return presets
    .filter((preset) => preset.enabled)
    .filter(
      (preset) =>
        preset.cadence === 'weekly' ||
        (preset.cadence === 'first_sunday' && firstSunday)
    )
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((preset) => {
      if (existingPresetIds.has(preset.id)) return false;
      const normTitle = normalizeRunSheetTitle(preset.title);
      if (existingTitles.has(normTitle)) return false;
      existingTitles.add(normTitle);
      return true;
    })
    .map((preset) => {
      const sortOrder = nextSortOrder;
      nextSortOrder += 10;
      return {
        id: createId('rs'),
        termId,
        dateIso,
        slot: preset.slot,
        ...(preset.timeLabel?.trim() ? { timeLabel: preset.timeLabel.trim() } : {}),
        title: preset.title.trim(),
        ...(preset.note?.trim() ? { note: preset.note.trim() } : {}),
        ...(preset.defaultAssigneeMemberId
          ? { assigneeMemberId: preset.defaultAssigneeMemberId }
          : {}),
        ...(preset.defaultAssigneeText?.trim()
          ? { assigneeText: preset.defaultAssigneeText.trim() }
          : {}),
        routinePresetId: preset.id,
        done: false,
        sortOrder,
        createdByMemberId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    });
}

export function matchMemberByNameHint(
  members: Member[],
  nameHint?: string
): Member | undefined {
  const cleaned = (nameHint || '').replace(/\s+/g, '').trim().toLowerCase();
  if (!cleaned) return undefined;

  const exactMatches = members.filter(
    (m) => m.name.replace(/\s+/g, '').trim().toLowerCase() === cleaned
  );
  if (exactMatches.length > 0) {
    return exactMatches[0];
  }

  const partialMatches = members.filter((m) => {
    const norm = m.name.replace(/\s+/g, '').trim().toLowerCase();
    return norm && (norm.includes(cleaned) || cleaned.includes(norm));
  });
  return partialMatches.length === 1 ? partialMatches[0] : undefined;
}

export function resolveRunSheetAssigneeLabel(
  item: DayRunSheetItem,
  memberById: Map<string, Member>
): string {
  if (item.assigneeMemberId) {
    const member = memberById.get(item.assigneeMemberId);
    if (member?.name) return member.name;
  }
  return item.assigneeText?.trim() || '';
}

export function formatRunSheetAsText(
  dateIso: string,
  items: DayRunSheetItem[],
  memberById: Map<string, Member>
): string {
  const header = `[${formatKoreanShortDate(dateIso)} 런시트]`;
  if (items.length === 0) {
    return `${header}\n등록된 항목이 없습니다.`;
  }

  const blocks: string[] = [header];
  for (const slot of RUN_SHEET_SLOT_ORDER) {
    const slotItems = items
      .filter((item) => item.slot === slot)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (slotItems.length === 0) continue;

    blocks.push(`\n${RUN_SHEET_SLOT_META[slot].label}`);
    for (const item of slotItems) {
      const check = item.done ? '☑' : '☐';
      const time = item.timeLabel?.trim() ? `[${item.timeLabel.trim()}] ` : '';
      const assignee = resolveRunSheetAssigneeLabel(item, memberById);
      const assigneeSuffix = assignee ? ` — ${assignee}` : '';
      blocks.push(`${check} ${time}${item.title}${assigneeSuffix}`);
    }
  }
  return blocks.join('\n');
}

export function buildDelegationKakaoText(
  item: DayRunSheetItem,
  assigneeName: string
): string {
  const lines: string[] = [
    `[${formatKoreanShortDate(item.dateIso)} 런시트 요청]`,
    `${assigneeName ? `${assigneeName}님, ` : ''}아래 항목 담당 부탁드립니다.`,
    '',
    `- 시간대: ${RUN_SHEET_SLOT_META[item.slot].label}${
      item.timeLabel?.trim() ? ` (${item.timeLabel.trim()})` : ''
    }`,
    `- 내용: ${item.title}`,
  ];
  if (item.note?.trim()) {
    lines.push(`- 메모: ${item.note.trim()}`);
  }
  lines.push('', '완료하시면 앱 홈에서 체크 부탁드립니다!');
  return lines.join('\n');
}

export function getSameDayDueEventTasks(
  snapshot: AppSnapshot,
  termId: string,
  dateIso: string,
  currentMemberId: string,
  canManageAll: boolean
): Array<{ event: EventItem; task: TaskItem }> {
  const eventById = new Map(
    snapshot.events
      .filter((e) => e.termId === termId)
      .map((e) => [e.id, e])
  );

  return snapshot.tasks
    .filter((task) => task.status !== 'DONE' && task.dueDate === dateIso)
    .filter((task) => eventById.has(task.eventId))
    .filter((task) => {
      if (canManageAll) return true;
      return resolveTaskAndChecklistOwnerMembers(snapshot, termId, task).some(
        (m) => m.id === currentMemberId
      );
    })
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((task) => ({
      event: eventById.get(task.eventId)!,
      task,
    }));
}

export function getActiveDateEventTasksForPicker(
  snapshot: AppSnapshot,
  termId: string,
  dateIso: string
): Array<{ event: EventItem; tasks: TaskItem[] }> {
  const termEvents = snapshot.events
    .filter((e) => e.termId === termId)
    .sort((a, b) => compareIsoDates(a.startDate, b.startDate));

  const groups: Array<{ event: EventItem; tasks: TaskItem[] }> = [];
  for (const event of termEvents) {
    const endIso =
      event.endDate && isValidIsoDate(event.endDate)
        ? event.endDate
        : event.startDate;
    const isRunningOnDate =
      isValidIsoDate(event.startDate) &&
      compareIsoDates(event.startDate, dateIso) <= 0 &&
      compareIsoDates(endIso, dateIso) >= 0;

    const openTasks = snapshot.tasks
      .filter((task) => task.eventId === event.id && task.status !== 'DONE')
      .filter((task) => isRunningOnDate || task.dueDate === dateIso)
      .sort(
        (a, b) =>
          compareIsoDates(a.dueDate, b.dueDate) || a.sortOrder - b.sortOrder
      );

    if (openTasks.length > 0) {
      groups.push({ event, tasks: openTasks });
    }
  }
  return groups;
}
