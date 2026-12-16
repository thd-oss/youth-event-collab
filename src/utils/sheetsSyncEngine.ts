import {
  AppSnapshot,
  COLOR_TOKENS,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  FiscalTerm,
  MeetingNote,
  RotationCadence,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import { getSupabaseEnvConfig } from '../repositories/DataRepository';
import {
  DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
  getStoredWorkspaceFolderId,
  IS_PRODUCTION_EDITION,
} from './appEdition';
import {
  createSpreadsheetInFolder,
  DRIVE_ALL_DRIVES_LIST_PARAMS,
  DRIVE_FOLDER_MIME,
  escapeDriveQueryLiteral,
  findOrCreateDriveFolder,
  GOOGLE_SPREADSHEET_MIME,
  verifyDriveFolder,
} from './driveApiClient';
import {
  ensureFreshGoogleSession,
  googleAuthorizedFetch,
} from './googleAuthSession';
import {
  EVENT_CATEGORY_META,
  getQuarterInfo,
} from './planTagEngine';
import { getMemberStandingRoles } from './permissions';
import { matchMemberByNameToken } from './rotationEngine';
import { createId, resolveTaskOwnerMembers } from './scheduleEngine';
import { isValidIsoDate } from './temporalBridge';
import { DRIVE_ACCESS_ROLE_LABELS } from '../constants/terminology';

export const DRIVE_HIERARCHY_SECTIONS = [
  {
    code: '01_월례회_자료',
    title: '01_월례회_자료/',
    description: '월별 월례회 녹음 파일, 피드백 PDF, 회의 첨부 자료',
    accessNote: '앱 전용 보안 열람 (Drive 비공유)',
    requiresFinanceAccess: false,
  },
  {
    code: '02_공통_연간자료',
    title: '02_공통_연간자료/',
    description: '연간행사계획안 공문 PDF, 청년부 로고·공통 서식',
    accessNote: '앱 전용 보안 열람 (Drive 비공유)',
    requiresFinanceAccess: false,
  },
  {
    code: '03_행사별_TF',
    title: '03_행사별_TF/{YYYY-MM_행사명}/',
    description: '행사별 TF 폴더 (포스터·홍보물 / 예산·정산 / 현장 사진·영상 / 회의 녹음)',
    accessNote: '행사별 TF Drive 폴더 독립 공유',
    requiresFinanceAccess: false,
  },
  {
    code: '04_회계_결산',
    title: '04_회계_결산/',
    description: '연도별 5탭 회계장부 시트 · 월별 영수증 증빙 원본',
    accessNote: '재정 권한자 전용 (독립 보안 폴더 분리)',
    requiresFinanceAccess: true,
  },
] as const;

export const MASTER_SHEET_TABS = [
  { id: 'members', name: '1_멤버_직책', desc: '가입 리더·이메일·임원 직책' },
  { id: 'events', name: '2_연간행사_공정표', desc: '행사 일정·준비30일·정산7일·예산' },
  { id: 'tfAssignments', name: '3_TF_배정현황', desc: '행사별 TF장·세부 역할 매핑' },
  { id: 'tasks', name: '4_업무_스텝', desc: '행사별 준비 업무·마감일·핸드오프' },
  { id: 'rotations', name: '5_정기순번표', desc: '기도회·대표기도·간증·전달 목자' },
  { id: 'monthlyNotes', name: '6_월례회_회의록', desc: '월례회 안건·결정사항·녹음 링크' },
  { id: 'tfNotes', name: '7_TF_회의록', desc: 'TF 내부 회의·액션아이템·녹음 링크' },
  { id: 'driveIndex', name: '8_폴더권한_자료목록', desc: 'TF 폴더 권한·업로드 자료 링크' },
] as const;

export type MasterSheetTables = Record<string, string[][]>;

const ROTATION_CADENCE_TO_SHEET: Record<RotationCadence, string> = {
  MONTHLY: '월간',
  WEEKLY: '주간',
  CUSTOM: '자유',
};

function parseRotationCadenceFromSheet(raw?: string): RotationCadence {
  const clean = (raw || '').trim();
  if (clean.includes('주') || clean.toUpperCase() === 'WEEKLY') return 'WEEKLY';
  if (clean.includes('자유') || clean.toUpperCase() === 'CUSTOM') return 'CUSTOM';
  return 'MONTHLY';
}

export const ROTATION_SHEET_HEADERS = [
  '순번표명',
  '주기',
  '시기',
  '날짜',
  '담당자',
  '알림전달목자',
  '비고',
  '순번표ID',
  '슬롯ID',
] as const;

export function buildRotationSheetRows(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm
): string[][] {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  return [
    [...ROTATION_SHEET_HEADERS],
    ...(snapshot.rotationSchedules || [])
      .filter((s) => s.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .flatMap((sched) =>
        sched.slots.map((slot) => [
          sched.title,
          ROTATION_CADENCE_TO_SHEET[sched.cadence] || '월간',
          slot.label,
          slot.dateIso || '',
          slot.memberId
            ? memberById.get(slot.memberId)?.name || slot.assigneeName || ''
            : slot.assigneeName || '',
          slot.notifyLeaderMemberId
            ? memberById.get(slot.notifyLeaderMemberId)?.name || ''
            : '',
          slot.note || '',
          sched.id,
          slot.id,
        ])
      ),
  ];
}

/**
 * Google Sheets '5_정기순번표' 탭의 행 데이터를 앱 RotationSchedule 스냅샷에 양방향 병합한다.
 * - 신버전(9열) 및 구버전(7열) 헤더 모두 헤더명 기반으로 자동 인식한다.
 * - 담당자·알림전달목자 이름은 허브 멤버와 자동 매칭(가입 리더 / 비가입 목원 / 휴회 '-')한다.
 * - 시트에서 추가한 신규 슬롯과 신규 순번표도 자동 생성한다.
 */
export function mergePulledRotationRows(
  snapshot: AppSnapshot,
  activeTermId: string,
  rows: string[][]
): { nextRotationSchedules: RotationSchedule[]; updatedCount: number } {
  const existingAll = snapshot.rotationSchedules || [];
  if (!Array.isArray(rows) || rows.length < 2) {
    return { nextRotationSchedules: existingAll, updatedCount: 0 };
  }

  const header = rows[0].map((h) => String(h ?? '').trim());
  const colIdx = (names: string[], fallback: number): number => {
    for (const n of names) {
      const found = header.findIndex((h) => h === n);
      if (found >= 0) return found;
    }
    return fallback;
  };

  const iTitle = colIdx(['순번표명', '순번표'], 0);
  const iCadence = header.findIndex((h) => h === '주기');
  const iLabel = colIdx(['시기', '회차'], iCadence >= 0 ? 2 : 1);
  const iDate = colIdx(['날짜', '일자'], iCadence >= 0 ? 3 : 2);
  const iAssignee = colIdx(['담당자', '담당'], iCadence >= 0 ? 4 : 3);
  const iRelay = colIdx(['알림전달목자', '전달목자'], iCadence >= 0 ? 5 : 5);
  const iNote = colIdx(['비고', '메모'], iCadence >= 0 ? 6 : 6);
  const iSchedId = header.findIndex((h) => h === '순번표ID');
  const iSlotId = header.findIndex((h) => h === '슬롯ID');

  const termSchedules = existingAll.filter((s) => s.termId === activeTermId);
  const otherTermSchedules = existingAll.filter((s) => s.termId !== activeTermId);

  const scheduleById = new Map<string, RotationSchedule>(
    termSchedules.map((s) => [s.id, { ...s, slots: [...s.slots] }])
  );
  const scheduleIdByTitle = new Map<string, string>(
    termSchedules.map((s) => [s.title.trim(), s.id])
  );

  let updatedCount = 0;

  const normalizeDateCell = (raw: string): string | undefined => {
    const clean = raw.trim().replace(/[./]/g, '-');
    if (!clean) return undefined;
    const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!match) return undefined;
    const iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : undefined;
  };

  for (const rawRow of rows.slice(1)) {
    const cell = (idx: number) =>
      idx >= 0 && idx < rawRow.length ? String(rawRow[idx] ?? '').trim() : '';

    const title = cell(iTitle);
    const label = cell(iLabel);
    if (!title && !label) continue;

    const rawSchedId = cell(iSchedId);
    const rawSlotId = cell(iSlotId);
    const dateIso = normalizeDateCell(cell(iDate));
    const assigneeRaw = cell(iAssignee);
    const relayRaw = cell(iRelay);
    const note = cell(iNote) || undefined;

    let targetId =
      (rawSchedId && scheduleById.has(rawSchedId) ? rawSchedId : undefined) ||
      (title ? scheduleIdByTitle.get(title) : undefined);

    if (!targetId) {
      if (!title) continue;
      targetId = createId('rot');
      const created: RotationSchedule = {
        id: targetId,
        termId: activeTermId,
        title,
        cadence:
          iCadence >= 0
            ? parseRotationCadenceFromSheet(cell(iCadence))
            : dateIso && label.includes('/')
            ? 'WEEKLY'
            : 'MONTHLY',
        description: '',
        colorToken:
          COLOR_TOKENS[scheduleById.size % COLOR_TOKENS.length] || 'blue',
        slots: [],
        sortOrder: scheduleById.size + 1,
      };
      scheduleById.set(targetId, created);
      scheduleIdByTitle.set(title, targetId);
    }

    const sched = scheduleById.get(targetId)!;
    if (title && sched.title !== title) {
      sched.title = title;
      scheduleIdByTitle.set(title, sched.id);
    }

    const isSkipped =
      assigneeRaw === '-' || assigneeRaw === '휴회' || assigneeRaw === '없음';
    const matchedDirect = isSkipped
      ? undefined
      : matchMemberByNameToken(snapshot.members, assigneeRaw);
    const matchedRelay =
      !isSkipped && !matchedDirect && relayRaw
        ? matchMemberByNameToken(snapshot.members, relayRaw)
        : undefined;

    const slotIdx = sched.slots.findIndex(
      (s) =>
        (rawSlotId && s.id === rawSlotId) ||
        (label && s.label.trim() === label && (!dateIso || !s.dateIso || s.dateIso === dateIso)) ||
        (dateIso && s.dateIso === dateIso)
    );

    const buildNextSlot = (prev?: RotationSlot): RotationSlot => ({
      id: prev?.id || createId('rslot'),
      label: label || prev?.label || `${sched.slots.length + 1}회차`,
      dateIso: dateIso ?? prev?.dateIso,
      memberId: matchedDirect?.id,
      assigneeName: isSkipped
        ? '-'
        : matchedDirect?.name || assigneeRaw,
      notifyLeaderMemberId: matchedDirect
        ? undefined
        : matchedRelay?.id ?? (relayRaw ? undefined : prev?.notifyLeaderMemberId),
      note,
    });

    if (slotIdx >= 0) {
      const prevSlot = sched.slots[slotIdx];
      const nextSlot = buildNextSlot(prevSlot);
      const changed =
        prevSlot.label !== nextSlot.label ||
        (prevSlot.dateIso || '') !== (nextSlot.dateIso || '') ||
        (prevSlot.memberId || '') !== (nextSlot.memberId || '') ||
        (prevSlot.assigneeName || '') !== (nextSlot.assigneeName || '') ||
        (prevSlot.notifyLeaderMemberId || '') !==
          (nextSlot.notifyLeaderMemberId || '') ||
        (prevSlot.note || '') !== (nextSlot.note || '');
      if (changed) {
        sched.slots[slotIdx] = nextSlot;
        updatedCount += 1;
      }
    } else {
      sched.slots.push(buildNextSlot(undefined));
      updatedCount += 1;
    }
  }

  return {
    nextRotationSchedules: [
      ...otherTermSchedules,
      ...Array.from(scheduleById.values()),
    ],
    updatedCount,
  };
}

/**
 * 현재 회기의 AppSnapshot 전체를 8개 Google Sheets 탭 행 데이터로 변환한다.
 */
export function buildMasterSheetTables(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm
): MasterSheetTables {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const termEvents = snapshot.events.filter((e) => e.termId === activeTerm.id);
  const eventById = new Map(termEvents.map((e) => [e.id, e]));
  const tfRoleById = new Map(snapshot.tfRoles.map((r) => [r.id, r]));
  const phaseById = new Map(snapshot.phases.map((p) => [p.id, p]));

  // Tab 1: 멤버·직책
  const membersRows: string[][] = [
    ['멤버ID', '이름', 'Google 이메일', '임원 직책', '웹푸시', '가입일'],
    ...snapshot.members.map((m) => {
      const roles = getMemberStandingRoles(snapshot, activeTerm.id, m.id)
        .map((r) => r.name)
        .join(', ');
      return [
        m.id,
        m.name,
        m.email,
        roles || '청년부 리더',
        m.pushEnabled ? '연결됨' : '미설정',
        m.joinedAt.slice(0, 10),
      ];
    }),
  ];

  // Tab 2: 연간행사·공정표
  const eventRows: string[][] = [
    [
      '행사ID',
      '분기',
      '행사명',
      '분류',
      '시작일',
      '종료일',
      '준비기간(일)',
      '사후정산(일)',
      '장소',
      '예상인원',
      '예상예산(원)',
      '목적 및 주요내용',
      '비고',
      '상태',
    ],
    ...termEvents.map((evt) => {
      const q = getQuarterInfo(evt.startDate);
      const catLabel =
        EVENT_CATEGORY_META[evt.planMeta?.category || 'ETC']?.label || '기타 사역';
      return [
        evt.id,
        q.quarterLabel,
        evt.title,
        catLabel,
        evt.startDate,
        evt.endDate,
        String(evt.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS),
        String(evt.postSettleDays ?? DEFAULT_EVENT_POST_DAYS),
        evt.location || '',
        evt.planMeta?.expectedHeadcount ? String(evt.planMeta.expectedHeadcount) : '',
        evt.planMeta?.estimatedBudgetKrw ? String(evt.planMeta.estimatedBudgetKrw) : '',
        evt.planMeta?.purpose || evt.description || '',
        evt.planMeta?.notes || '',
        evt.status,
      ];
    }),
  ];

  // Tab 3: TF 배정현황
  const tfRows: string[][] = [
    ['배정ID', '행사명', 'TF 역할', '담당 리더', '이메일', '배정방식'],
    ...snapshot.tfAssignments
      .filter((a) => eventById.has(a.eventId))
      .map((a) => {
        const evt = eventById.get(a.eventId);
        const role = tfRoleById.get(a.tfRoleId);
        const mem = memberById.get(a.memberId);
        return [
          a.id,
          evt?.title || '',
          role?.name || '',
          mem?.name || '',
          mem?.email || '',
          a.assignedByMode === 'SELF_VOLUNTEER' ? '직접 자원' : '임원 배정',
        ];
      }),
  ];

  // Tab 4: 업무 스텝
  const taskRows: string[][] = [
    ['업무ID', '행사명', '단계', '업무명', '마감일', '상태', '핸드오프', '담당구분', '담당자'],
    ...snapshot.tasks
      .filter((t) => eventById.has(t.eventId))
      .map((t) => {
        const owners = resolveTaskOwnerMembers(snapshot, activeTerm.id, t)
          .map((m) => m.name)
          .join(', ');
        return [
          t.id,
          eventById.get(t.eventId)?.title || '',
          phaseById.get(t.phaseId)?.name || '',
          t.title,
          t.dueDate,
          t.status,
          t.handoffStatus,
          t.ownerKind,
          owners,
        ];
      }),
  ];

  // Tab 5: 정기순번표
  const rotationRows = buildRotationSheetRows(snapshot, activeTerm);

  const formatNoteRows = (notes: MeetingNote[]): string[][] => [
    [
      '회의록ID',
      '일자',
      '행사/구분',
      '제목',
      '참석자',
      '주요 안건',
      '핵심 요약',
      '결정사항',
      '후속 할 일',
      '상세 본문',
      'AI생성',
      '녹음파일',
    ],
    ...notes.map((n) => [
      n.id,
      n.meetingDate,
      n.eventId ? eventById.get(n.eventId)?.title || '' : n.monthKey || '월례회',
      n.title,
      n.attendeeMemberIds
        .map((id) => memberById.get(id)?.name)
        .filter(Boolean)
        .join(', '),
      n.agendaItems.join(' | '),
      n.summary,
      n.decisions.join(' | '),
      n.actionItems
        .map((a) => `${a.done ? '[완료]' : '[예정]'} ${a.text}${a.ownerNameHint ? ` (${a.ownerNameHint})` : ''}`)
        .join(' | '),
      n.body,
      n.generatedByAi ? n.aiModelUsed || 'Gemini AI' : '직접 작성',
      n.audioFileUrl || n.audioFileName || '',
    ]),
  ];

  const termNotes = (snapshot.meetingNotes || []).filter(
    (n) => n.termId === activeTerm.id
  );

  // Tab 6 & 7: 월례회 회의록 / TF 회의록
  const monthlyNoteRows = formatNoteRows(
    termNotes.filter((n) => n.scope === 'MONTHLY')
  );
  const tfNoteRows = formatNoteRows(
    termNotes.filter((n) => n.scope === 'EVENT_TF')
  );

  // Tab 8: 폴더 권한 · 업로드 자료 목록
  const driveIndexRows: string[][] = [
    ['유형', '행사명', '대상/파일명', '권한/분류', '링크/이메일', '갱신일'],
    ...(snapshot.driveFolderPermissions || [])
      .filter((p) => eventById.has(p.eventId))
      .map((p) => {
        const mem = memberById.get(p.memberId);
        return [
          '폴더권한',
          eventById.get(p.eventId)?.title || '',
          mem?.name || p.memberId,
          DRIVE_ACCESS_ROLE_LABELS[p.role],
          mem?.email || '',
          p.updatedAt.slice(0, 10),
        ];
      }),
    ...(snapshot.driveFiles || [])
      .filter((f) => f.termId === activeTerm.id)
      .map((f) => [
        '자료파일',
        eventById.get(f.eventId)?.title || '',
        f.name,
        f.category,
        f.webViewLink,
        f.uploadedAt.slice(0, 10),
      ]),
  ];

  return {
    [MASTER_SHEET_TABS[0].name]: membersRows,
    [MASTER_SHEET_TABS[1].name]: eventRows,
    [MASTER_SHEET_TABS[2].name]: tfRows,
    [MASTER_SHEET_TABS[3].name]: taskRows,
    [MASTER_SHEET_TABS[4].name]: rotationRows,
    [MASTER_SHEET_TABS[5].name]: monthlyNoteRows,
    [MASTER_SHEET_TABS[6].name]: tfNoteRows,
    [MASTER_SHEET_TABS[7].name]: driveIndexRows,
  };
}

/**
 * Google Sheets에서 수정된 행사 일정·준비/정산일·예산·회의록 요약/본문을 앱 스냅샷에 안전 병합한다.
 */
export function mergePulledMasterTables(
  snapshot: AppSnapshot,
  tables: MasterSheetTables,
  activeTermId?: string
): { nextSnapshot: AppSnapshot; updatedCount: number } {
  let updatedCount = 0;

  // 2_연간행사_공정표 병합
  const eventRows = tables[MASTER_SHEET_TABS[1].name] || [];
  const eventPatchById = new Map<string, string[]>();
  eventRows.slice(1).forEach((row) => {
    if (row[0]) eventPatchById.set(row[0].trim(), row);
  });

  const nextEvents = snapshot.events.map((evt) => {
    const row = eventPatchById.get(evt.id);
    if (!row) return evt;
    const nextPrep = Number(row[6]);
    const nextPost = Number(row[7]);
    const nextHead = Number(String(row[9] || '').replace(/[^\d]/g, ''));
    const nextBudget = Number(String(row[10] || '').replace(/[^\d]/g, ''));
    updatedCount += 1;
    return {
      ...evt,
      title: row[2]?.trim() || evt.title,
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(row[4] || '') ? row[4] : evt.startDate,
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(row[5] || '') ? row[5] : evt.endDate,
      prepLeadDays: Number.isFinite(nextPrep) && nextPrep >= 0 ? nextPrep : evt.prepLeadDays,
      postSettleDays:
        Number.isFinite(nextPost) && nextPost >= 0 ? nextPost : evt.postSettleDays,
      location: row[8] !== undefined ? row[8].trim() : evt.location,
      planMeta: evt.planMeta
        ? {
            ...evt.planMeta,
            expectedHeadcount: nextHead > 0 ? nextHead : evt.planMeta.expectedHeadcount,
            estimatedBudgetKrw:
              nextBudget > 0 ? nextBudget : evt.planMeta.estimatedBudgetKrw,
            purpose: row[11] !== undefined ? row[11].trim() : evt.planMeta.purpose,
            notes: row[12] !== undefined ? row[12].trim() || undefined : evt.planMeta.notes,
          }
        : evt.planMeta,
    };
  });

  // 6_월례회_회의록 & 7_TF_회의록 병합
  const notePatchById = new Map<string, string[]>();
  [
    ...(tables[MASTER_SHEET_TABS[5].name] || []).slice(1),
    ...(tables[MASTER_SHEET_TABS[6].name] || []).slice(1),
  ].forEach((row) => {
    if (row[0]) notePatchById.set(row[0].trim(), row);
  });

  const nextNotes = (snapshot.meetingNotes || []).map((note) => {
    const row = notePatchById.get(note.id);
    if (!row) return note;
    updatedCount += 1;
    return {
      ...note,
      title: row[3]?.trim() || note.title,
      agendaItems: row[5]
        ? row[5]
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
        : note.agendaItems,
      summary: row[6] !== undefined ? row[6].trim() : note.summary,
      decisions: row[7]
        ? row[7]
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean)
        : note.decisions,
      body: row[9] !== undefined ? row[9] : note.body,
      updatedAt: new Date().toISOString(),
    };
  });

  // 5_정기순번표 병합
  const resolvedTermId =
    activeTermId ||
    snapshot.terms.find((t) => t.isActive)?.id ||
    snapshot.terms[0]?.id ||
    '';
  const rotationMerge = resolvedTermId
    ? mergePulledRotationRows(
        snapshot,
        resolvedTermId,
        tables[MASTER_SHEET_TABS[4].name] || []
      )
    : {
        nextRotationSchedules: snapshot.rotationSchedules || [],
        updatedCount: 0,
      };
  updatedCount += rotationMerge.updatedCount;

  return {
    nextSnapshot: {
      ...snapshot,
      events: nextEvents,
      meetingNotes: nextNotes,
      rotationSchedules: rotationMerge.nextRotationSchedules,
    },
    updatedCount,
  };
}

function escapeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 8개 탭이 모두 포함된 Excel / Google Sheets 호환 통합 워크북(.xls SpreadsheetML) 다운로드.
 */
export function downloadMasterWorkbookFile(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm
): void {
  const tables = buildMasterSheetTables(snapshot, activeTerm);
  const worksheetsXml = MASTER_SHEET_TABS.map((tab) => {
    const rows = tables[tab.name] || [];
    const rowsXml = rows
      .map((row, rowIdx) => {
        const styleAttr = rowIdx === 0 ? ' ss:StyleID="Header"' : '';
        const cellsXml = row
          .map(
            (cell) =>
              `<Cell${styleAttr}><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`
          )
          .join('');
        return `<Row>${cellsXml}</Row>`;
      })
      .join('');
    return `<Worksheet ss:Name="${escapeXml(tab.name)}"><Table>${rowsXml}</Table></Worksheet>`;
  }).join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Header">
      <Font ss:Bold="1" ss:Color="#191F28"/>
      <Interior ss:Color="#EEF5FF" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;

  const blob = new Blob([xml], {
    type: 'application/vnd.ms-excel;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${activeTerm.name.replace(/\s+/g, '_')}_청년부_허브_통합데이터_8탭.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface SheetsSyncResult {
  mode: 'google_sheets' | 'local_demo';
  spreadsheetId: string;
  spreadsheetUrl: string;
  syncedAt: string;
  tabCount: number;
  sheetGids?: Record<string, number>;
  rotationSheetUrl?: string;
  rotationGid?: number;
  pulledTables?: MasterSheetTables;
}

export function buildSpreadsheetTabUrl(
  spreadsheetId: string,
  gid?: number
): string {
  const base = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  return typeof gid === 'number' && Number.isFinite(gid)
    ? `${base}#gid=${gid}`
    : base;
}

const DEMO_SHEET_ID_PREFIX = 'demo_sheet_';
const MASTER_SHEET_SEARCH_PAGE_SIZE = 5;

async function resolveDirectRootFolderId(
  accessToken: string,
  rootFolderName: string
): Promise<string | null> {
  const storedId = getStoredWorkspaceFolderId();
  if (storedId) {
    const verified = await verifyDriveFolder(accessToken, storedId);
    if (verified) {
      return verified.id;
    }
  }

  const q = `mimeType='${DRIVE_FOLDER_MIME}' and name='${escapeDriveQueryLiteral(
    rootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME
  )}' and trashed=false`;
  const searchRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=${MASTER_SHEET_SEARCH_PAGE_SIZE}`,
    accessToken
  );
  if (searchRes.ok) {
    const data = await searchRes.json();
    const first = Array.isArray(data.files) ? data.files[0] : null;
    if (first?.id) return String(first.id);
  }
  return null;
}

async function findSpreadsheetByNameInFolder(
  accessToken: string,
  title: string,
  parentFolderId: string
): Promise<string | null> {
  const q = `mimeType='${GOOGLE_SPREADSHEET_MIME}' and name='${escapeDriveQueryLiteral(
    title
  )}' and '${escapeDriveQueryLiteral(parentFolderId)}' in parents and trashed=false`;
  const searchRes = await googleAuthorizedFetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id)&orderBy=modifiedTime%20desc&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=${MASTER_SHEET_SEARCH_PAGE_SIZE}`,
    accessToken
  );
  if (!searchRes.ok) return null;
  const searchData = await searchRes.json();
  const first = Array.isArray(searchData.files) ? searchData.files[0] : null;
  return first?.id ? String(first.id) : null;
}

async function resolveOrCreateMasterSpreadsheetDirect(params: {
  accessToken: string;
  rootFolderName: string;
  termName: string;
  existingSheetId?: string;
  sheetNames: string[];
}): Promise<string> {
  const { accessToken, rootFolderName, termName, existingSheetId, sheetNames } = params;

  // 1) 기존에 바인딩된 실 스프레드시트 ID가 유효하면 그대로 재사용
  if (existingSheetId && !existingSheetId.startsWith(DEMO_SHEET_ID_PREFIX)) {
    const verifyRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        existingSheetId
      )}?fields=id,trashed&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    if (verifyRes.ok) {
      const info = await verifyRes.json();
      if (info?.id && !info.trashed) {
        return String(info.id);
      }
    }
  }

  const rootFolderId = await resolveDirectRootFolderId(accessToken, rootFolderName);
  if (!rootFolderId) {
    throw new Error(
      '공용 Google Drive 워크스페이스 폴더를 찾을 수 없습니다. 먼저 공용 폴더에 연결해 주세요.'
    );
  }

  const cleanTermName = termName.trim() || '회기 자료';
  const termFolder = await findOrCreateDriveFolder(
    accessToken,
    cleanTermName,
    rootFolderId
  );
  const targetTitle = `${cleanTermName}_청년부_허브_통합데이터`;

  // 2) 회기 폴더 우선 검색 → 없으면 구버전 공용 루트 직하위 검색
  const inTerm = await findSpreadsheetByNameInFolder(
    accessToken,
    targetTitle,
    termFolder.id
  );
  if (inTerm) return inTerm;

  const inLegacyRoot = await findSpreadsheetByNameInFolder(
    accessToken,
    targetTitle,
    rootFolderId
  );
  if (inLegacyRoot) return inLegacyRoot;

  // 3) 없으면 회기 폴더 내부에 8개 탭 구조를 갖춘 새 마스터 Google Sheets를 원자적 직접 생성
  const created = await createSpreadsheetInFolder(accessToken, {
    title: targetTitle,
    parentFolderId: termFolder.id,
    sheetTitles: sheetNames,
    locale: 'ko_KR',
    timeZone: 'Asia/Seoul',
    applyHeaderStyle: true,
  });

  return created.id;
}

async function ensureMasterSheetTabsDirect(
  accessToken: string,
  spreadsheetId: string,
  sheetNames: string[]
): Promise<Record<string, number>> {
  const metaRes = await googleAuthorizedFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=sheets.properties(sheetId,title)`,
    accessToken
  );
  if (!metaRes.ok) {
    throw new Error(`스프레드시트 탭 목록 조회 실패 (HTTP ${metaRes.status})`);
  }
  const meta = await metaRes.json();
  const gidMap: Record<string, number> = {};
  (meta.sheets || []).forEach(
    (s: { properties?: { sheetId?: number; title?: string } }) => {
      const title = s.properties?.title;
      const sid = s.properties?.sheetId;
      if (typeof title === 'string' && typeof sid === 'number') {
        gidMap[title] = sid;
      }
    }
  );

  const missingNames = sheetNames.filter((name) => !(name in gidMap));
  if (missingNames.length === 0) return gidMap;

  const batchRes = await googleAuthorizedFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: missingNames.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        })),
      }),
    }
  );
  if (!batchRes.ok) {
    throw new Error(`누락된 시트 탭 추가 실패 (HTTP ${batchRes.status})`);
  }
  const batchJson = await batchRes.json().catch(() => ({}));
  (batchJson.replies || []).forEach(
    (rep: { addSheet?: { properties?: { sheetId?: number; title?: string } } }) => {
      const title = rep.addSheet?.properties?.title;
      const sid = rep.addSheet?.properties?.sheetId;
      if (typeof title === 'string' && typeof sid === 'number') {
        gidMap[title] = sid;
      }
    }
  );
  return gidMap;
}

async function syncMasterSpreadsheetDirect(params: {
  direction: 'push' | 'pull';
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  sheetNames: string[];
  tables: MasterSheetTables;
}): Promise<SheetsSyncResult> {
  const session = await ensureFreshGoogleSession();
  const accessToken = session?.accessToken || null;
  if (!accessToken) {
    throw new Error(
      'Google 계정에 먼저 로그인한 뒤 마스터 Google Sheets를 동기화해 주세요.'
    );
  }

  const spreadsheetId = await resolveOrCreateMasterSpreadsheetDirect({
    accessToken,
    rootFolderName:
      params.snapshot.workspace.driveRootFolderName ||
      DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
    termName: params.activeTerm.name,
    existingSheetId: params.activeTerm.masterSheetId,
    sheetNames: params.sheetNames,
  });

  const sheetGids = await ensureMasterSheetTabsDirect(
    accessToken,
    spreadsheetId,
    params.sheetNames
  );
  const rotationTabName = MASTER_SHEET_TABS[4].name;
  const rotationGid = sheetGids[rotationTabName];
  const rotationSheetUrl = buildSpreadsheetTabUrl(spreadsheetId, rotationGid);

  const encodedId = encodeURIComponent(spreadsheetId);
  const ranges = params.sheetNames.map((name) => `'${name}'!A:ZZ`);

  if (params.direction === 'push') {
    const clearRes = await googleAuthorizedFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values:batchClear`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ranges }),
      }
    );
    if (!clearRes.ok) {
      throw new Error(`Google Sheets 기존 값 정리 실패 (HTTP ${clearRes.status})`);
    }

    const updateRes = await googleAuthorizedFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: params.sheetNames.map((name) => ({
            range: `'${name}'!A1`,
            values: params.tables[name] || [[]],
          })),
        }),
      }
    );
    if (!updateRes.ok) {
      const errText = await updateRes.text().catch(() => '');
      throw new Error(
        `Google Sheets 기록 실패 (HTTP ${updateRes.status}): ${errText.slice(0, 140)}`
      );
    }

    return {
      mode: 'google_sheets',
      spreadsheetId,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      syncedAt: new Date().toISOString(),
      tabCount: params.sheetNames.length,
      sheetGids,
      rotationGid,
      rotationSheetUrl,
    };
  }

  const queryParams = new URLSearchParams();
  for (const range of ranges) {
    queryParams.append('ranges', range);
  }
  const getRes = await googleAuthorizedFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values:batchGet?${queryParams.toString()}`,
    accessToken
  );
  if (!getRes.ok) {
    const errText = await getRes.text().catch(() => '');
    throw new Error(
      `Google Sheets 불러오기 실패 (HTTP ${getRes.status}): ${errText.slice(0, 140)}`
    );
  }

  const getData = await getRes.json();
  const valueRanges: Array<{ values?: string[][] }> = Array.isArray(
    getData.valueRanges
  )
    ? getData.valueRanges
    : [];
  const pulledTables: MasterSheetTables = {};
  params.sheetNames.forEach((name, idx) => {
    const rows = valueRanges[idx]?.values;
    pulledTables[name] = Array.isArray(rows)
      ? rows.map((row) => row.map((cell) => String(cell ?? '')))
      : [];
  });

  return {
    mode: 'google_sheets',
    spreadsheetId,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    syncedAt: new Date().toISOString(),
    tabCount: params.sheetNames.length,
    sheetGids,
    rotationGid,
    rotationSheetUrl,
    pulledTables,
  };
}

/**
 * 마스터 Google Sheets 내 '5_정기순번표' 탭만 안전하게 단독 Open(비파괴 열기) / Push / Pull 한다.
 * - direction === 'open': 기존 마스터 시트와 순번표 탭에 데이터가 이미 있으면 절대 덮어쓰지 않고
 *   #gid 딥링크만 반환한다. 시트를 최초 생성했거나 탭이 완전히 비어 있을 때만 초기 데이터를 1회 기록한다.
 */
export async function syncRotationSheetOnly(params: {
  direction: 'open' | 'push' | 'pull';
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
}): Promise<
  SheetsSyncResult & { pulledRotationRows?: string[][]; initializedEmptyTab?: boolean }
> {
  const rotationTabName = MASTER_SHEET_TABS[4].name;
  const rotationRows = buildRotationSheetRows(params.snapshot, params.activeTerm);
  const cfg = getSupabaseEnvConfig();

  if (!cfg.isConfigured && IS_PRODUCTION_EDITION) {
    const session = await ensureFreshGoogleSession();
    const accessToken = session?.accessToken || null;
    if (!accessToken) {
      throw new Error(
        'Google 계정에 먼저 로그인한 뒤 순번표 스프레드시트를 연동해 주세요.'
      );
    }

    const allTabNames = MASTER_SHEET_TABS.map((t) => t.name);
    const spreadsheetId = await resolveOrCreateMasterSpreadsheetDirect({
      accessToken,
      rootFolderName:
        params.snapshot.workspace.driveRootFolderName ||
        DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
      termName: params.activeTerm.name,
      existingSheetId: params.activeTerm.masterSheetId,
      sheetNames: allTabNames,
    });

    const sheetGids = await ensureMasterSheetTabsDirect(
      accessToken,
      spreadsheetId,
      allTabNames
    );
    const rotationGid = sheetGids[rotationTabName];
    const rotationSheetUrl = buildSpreadsheetTabUrl(spreadsheetId, rotationGid);
    const encodedId = encodeURIComponent(spreadsheetId);
    const range = `'${rotationTabName}'!A:ZZ`;

    if (params.direction === 'open') {
      // 비파괴 열기: 기존 시트 내용이 있는지 먼저 1~2행만 경량 확인
      const probeRes = await googleAuthorizedFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${encodeURIComponent(
          `'${rotationTabName}'!A1:B2`
        )}`,
        accessToken
      );
      let hasExistingData = false;
      if (probeRes.ok) {
        const probeJson = await probeRes.json().catch(() => ({}));
        hasExistingData =
          Array.isArray(probeJson.values) && probeJson.values.length >= 2;
      }

      if (!hasExistingData) {
        const initRes = await googleAuthorizedFetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${encodeURIComponent(
            `'${rotationTabName}'!A1`
          )}?valueInputOption=RAW`,
          accessToken,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: rotationRows }),
          }
        );
        if (!initRes.ok) {
          const errText = await initRes.text().catch(() => '');
          throw new Error(
            `정기순번표 초기 시트 기록 실패 (HTTP ${initRes.status}): ${errText.slice(0, 120)}`
          );
        }
      }

      return {
        mode: 'google_sheets',
        spreadsheetId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
        syncedAt: new Date().toISOString(),
        tabCount: 1,
        sheetGids,
        rotationGid,
        rotationSheetUrl,
        initializedEmptyTab: !hasExistingData,
      };
    }

    if (params.direction === 'push') {
      await googleAuthorizedFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values:batchClear`,
        accessToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ranges: [range] }),
        }
      );

      const updateRes = await googleAuthorizedFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${encodeURIComponent(
          `'${rotationTabName}'!A1`
        )}?valueInputOption=RAW`,
        accessToken,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: rotationRows }),
        }
      );
      if (!updateRes.ok) {
        const errText = await updateRes.text().catch(() => '');
        throw new Error(
          `정기순번표 시트 기록 실패 (HTTP ${updateRes.status}): ${errText.slice(0, 120)}`
        );
      }

      return {
        mode: 'google_sheets',
        spreadsheetId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
        syncedAt: new Date().toISOString(),
        tabCount: 1,
        sheetGids,
        rotationGid,
        rotationSheetUrl,
      };
    }

    const getRes = await googleAuthorizedFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodedId}/values/${encodeURIComponent(
        range
      )}`,
      accessToken
    );
    if (!getRes.ok) {
      const errText = await getRes.text().catch(() => '');
      throw new Error(
        `정기순번표 시트 불러오기 실패 (HTTP ${getRes.status}): ${errText.slice(0, 120)}`
      );
    }
    const data = await getRes.json();
    const pulledRotationRows: string[][] = Array.isArray(data.values)
      ? data.values.map((row: unknown[]) => row.map((c) => String(c ?? '')))
      : [];

    return {
      mode: 'google_sheets',
      spreadsheetId,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      syncedAt: new Date().toISOString(),
      tabCount: 1,
      sheetGids,
      rotationGid,
      rotationSheetUrl,
      pulledRotationRows,
      pulledTables: { [rotationTabName]: pulledRotationRows },
    };
  }

  // Supabase 설정 시 기존 URL이 있으면 비파괴 오픈, 없으면 동기화 경로 사용
  if (cfg.isConfigured) {
    if (params.direction === 'open' && params.activeTerm.masterSheetId) {
      return {
        mode: 'google_sheets',
        spreadsheetId: params.activeTerm.masterSheetId,
        spreadsheetUrl:
          params.activeTerm.masterSheetUrl ||
          buildSpreadsheetTabUrl(params.activeTerm.masterSheetId),
        rotationGid: params.activeTerm.masterSheetRotationGid,
        rotationSheetUrl: buildSpreadsheetTabUrl(
          params.activeTerm.masterSheetId,
          params.activeTerm.masterSheetRotationGid
        ),
        syncedAt: new Date().toISOString(),
        tabCount: 1,
      };
    }
    const res = await syncMasterSpreadsheet({
      ...params,
      direction: params.direction === 'open' ? 'push' : params.direction,
    });
    return {
      ...res,
      pulledRotationRows: res.pulledTables?.[rotationTabName],
    };
  }

  // 로컬 데모 에디션: 즉시 결과 반환 (내장 시트 그리드 편집기와 연동)
  const spreadsheetId =
    params.activeTerm.masterSheetId || `${DEMO_SHEET_ID_PREFIX}${params.activeTerm.id}`;
  return {
    mode: 'local_demo',
    spreadsheetId,
    spreadsheetUrl:
      params.activeTerm.masterSheetUrl ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    rotationSheetUrl:
      params.activeTerm.masterSheetUrl ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    syncedAt: new Date().toISOString(),
    tabCount: 1,
    pulledRotationRows: rotationRows,
    pulledTables: { [rotationTabName]: rotationRows },
  };
}

/**
 * 마스터 Google Sheets 양방향 동기화 실행기
 * - Supabase 연결 시: sheets-sync Edge Function
 * - 실사용(production) Google Direct 모드: 사용자 OAuth 토큰으로 Google Sheets API v4 직접 동기화
 * - 데모 에디션: 로컬 시뮬레이션
 */
export async function syncMasterSpreadsheet(params: {
  direction: 'push' | 'pull';
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
}): Promise<SheetsSyncResult> {
  const cfg = getSupabaseEnvConfig();
  const sheetNames = MASTER_SHEET_TABS.map((t) => t.name);
  const tables = buildMasterSheetTables(params.snapshot, params.activeTerm);

  if (!cfg.isConfigured && IS_PRODUCTION_EDITION) {
    return syncMasterSpreadsheetDirect({
      direction: params.direction,
      snapshot: params.snapshot,
      activeTerm: params.activeTerm,
      sheetNames,
      tables,
    });
  }

  if (!cfg.isConfigured) {
    await new Promise((r) => window.setTimeout(r, 320));
    const spreadsheetId =
      params.activeTerm.masterSheetId || `${DEMO_SHEET_ID_PREFIX}${params.activeTerm.id}`;
    return {
      mode: 'local_demo',
      spreadsheetId,
      spreadsheetUrl:
        params.activeTerm.masterSheetUrl ||
        `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      syncedAt: new Date().toISOString(),
      tabCount: sheetNames.length,
      pulledTables: params.direction === 'pull' ? tables : undefined,
    };
  }

  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  const { data, error } = await client.functions.invoke('sheets-sync', {
    body: {
      action: params.direction === 'push' ? 'push_snapshot' : 'pull_snapshot',
      rootFolderName:
        params.snapshot.workspace.driveRootFolderName || '등주교회 청년부 행사 허브',
      termName: params.activeTerm.name,
      masterSheetId: params.activeTerm.masterSheetId,
      sheetNames,
      ...(params.direction === 'push' ? { tables } : {}),
    },
  });

  if (error || !data?.ok) {
    throw new Error(
      error?.message || data?.error || 'Google Sheets 동기화에 실패했습니다.'
    );
  }

  return {
    mode: 'google_sheets',
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
    syncedAt: data.syncedAt || new Date().toISOString(),
    tabCount: Number(data.tabCount ?? sheetNames.length),
    pulledTables: data.tables,
  };
}
