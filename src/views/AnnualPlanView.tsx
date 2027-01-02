import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Copy,
  Edit3,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  MoreHorizontal,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Table2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventCategory,
  EventItem,
  EventPlanMeta,
  FiscalTerm,
  MeetingAudioAttachment,
  MeetingNote,
  MeetingNoteScope,
  Member,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  PushAudienceGroup,
  RotationSchedule,
  RotationSlot,
  TfAssignmentMode,
} from '../types/domain';
import {
  resolvePushAudienceMembers,
  summarizeEventChanges,
} from '../utils/audienceResolver';
import {
  canEditOrgChart,
  canManageEventTasks,
  canManageOrgChartLock,
  getMemberEffectiveCapabilities,
  isAssignmentTfLead,
  isOrgChartLocked,
} from '../utils/permissions';
import { ORG_VISIBILITY_TERMS } from '../constants/terminology';
import { isTaskDateLinkedToEvent } from '../utils/scheduleEngine';
import {
  addDaysIso,
  compareIsoDates,
  formatDDayLabel,
  getYearMonthOf,
  isValidIsoDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import {
  collectTermTagCloud,
  EVENT_CATEGORY_LIST,
  EVENT_CATEGORY_META,
  generateEventTags,
  getEventColorToken,
  getQuarterInfo,
  hasEventLeadOrExecOwner,
  normalizeTagToken,
} from '../utils/planTagEngine';
import {
  buildAnnualPlanStats,
  downloadAnnualPlanCsv,
  downloadAnnualPlanHtml,
  formatAnnualPlanText,
  formatDateRangeShort,
  formatKrw,
  openPrintableAnnualPlan,
} from '../utils/annualPlanFormatter';
import { ModalActionBar, TdsModal } from '../components/TdsModal';
import { ChangePushComposer } from '../components/ChangePushComposer';
import { EventDeleteConfirmModal } from '../components/EventDeleteConfirmModal';
import { EventPrepPostFields } from '../components/EventPrepPostFields';
import { MemberMultiSelectPicker } from '../components/MemberMultiSelectPicker';
import { EventAssigneesModal } from '../components/workspace/EventAssigneesModal';
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import {
  CreateMeetingDocumentResult,
  DriveBackedMeetingAudioItem,
} from '../repositories/FileHubAdapter';
import { MinistryBudgetStatusPanel } from '../components/MinistryBudgetStatusPanel';
import { OrgChartPanel, OrgChartSaveBundle } from '../components/OrgChartPanel';
import { RotationSchedulePanel } from '../components/RotationSchedulePanel';
import { getTermRotationSchedules } from '../utils/rotationEngine';
import {
  EmptyStateCard,
  ExpandableMemberChips,
  KpiTile,
  ResponsiveTabStrip,
  RolePill,
  TdsSwitch,
} from '../components/UiPrimitives';

export type AnnualPlanSection =
  | 'events'
  | 'rotations'
  | 'meetings'
  | 'budget'
  | 'org';

interface AnnualPlanViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  requestedSection?: { section: AnnualPlanSection; nonce: number } | null;
  /** 간편 모드에서 월례회 회의록·사역비 현황만 단독으로 깔끔하게 표시할 때 true */
  simpleSectionOnly?: boolean;
  /** IA v2.1 '행사 > 행사 목록' 전용 모드: 5탭 서랍 크롬을 숨기고 연간 행사 목록만 깔끔하게 렌더링 */
  onlyEventsMode?: boolean;
  /** 상위 EventsHubView에서 보드/표 전환을 제어할 때 사용 */
  controlledDesktopViewMode?: DesktopViewMode;
  /** 상위에서 주입하는 통합 [보드 | 달력 | 표] 보기 전환 컨트롤 */
  viewSwitcher?: React.ReactNode;
  onSelectEvent: (eventId: string) => void;
  onOpenRoster: () => void;
  onCreateEvent: (params: {
    title: string;
    description: string;
    location: string;
    startDate: string;
    endDate: string;
    prepLeadDays?: number;
    postSettleDays?: number;
    colorToken?: ColorToken;
    isRecruitingTf: boolean;
    advisoryTfCapacity?: number;
    customTfRoleSuggestions?: string[];
    planMeta: EventPlanMeta;
    templateId?: string;
    stayOnCurrentTab?: boolean;
    initialAssigneeMemberIds?: string[];
  }) => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
  onDeleteEvent?: (eventId: string) => void;
  onUpdateTermHeader: (
    termId: string,
    patch: { themeTitle: string; annualGoal: string; planAuthorLabel: string }
  ) => void;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendRotationReminders: (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => Promise<void>;
  onSaveMeetingNote: (note: MeetingNote) => void;
  onDeleteMeetingNote: (noteId: string) => void;
  onCreateMeetingDocOnDrive?: (
    note: MeetingNote,
    htmlContent: string,
    fileName: string
  ) => Promise<CreateMeetingDocumentResult | null>;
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
  onSaveBudgetPolicy: (policy: MinistryBudgetPolicy) => void;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onToggleOrgChartLock?: (nextLocked: boolean) => void;
  onOpenFinanceMode?: () => void;
  onAssignTf?: (params: {
    eventId: string;
    memberId: string;
    tfRoleId: string;
    customRoleLabel?: string;
    isTfLead?: boolean;
    mode: TfAssignmentMode;
  }) => void;
  onRemoveTf?: (eventId: string, memberId: string) => void;
  onToast: (message: string) => void;
}

type ExportTab = 'print' | 'kakao' | 'markdown' | 'csv';
type DesktopViewMode = 'board' | 'table';

const QUARTER_MONTH_RANGES: Record<number, string> = {
  1: '1~3월',
  2: '4~6월',
  3: '7~9월',
  4: '10~12월',
};

function formatBudgetCompact(amount?: number): string {
  if (!amount || amount <= 0) return '-';
  if (amount >= 10_000) {
    const man = Math.round(amount / 10_000);
    return `${man.toLocaleString('ko-KR')}만`;
  }
  return `${amount.toLocaleString('ko-KR')}원`;
}

const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

function parseIsoParts(iso: string): { y: number; m: number; d: number; w: string } | null {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  return { y, m, d, w: KOREAN_WEEKDAYS[dt.getDay()] || '' };
}

/**
 * 상위 'N월' 그룹 아래에서 월 중복 없이 잘림을 방지하는 간결 날짜 포맷:
 * - 당일: "4일 (일)"
 * - 같은 월 기간: "12(목) ~ 14(토)"
 * - 월 넘김 기간: "3/8(일) ~ 4/5(일)"
 */
function formatDateRangeInMonth(startDate: string, endDate: string): string {
  const s = parseIsoParts(startDate);
  if (!s) return startDate;
  const e = parseIsoParts(endDate);
  if (!e || startDate === endDate) {
    return `${s.d}일 (${s.w})`;
  }
  if (s.y === e.y && s.m === e.m) {
    return `${s.d}(${s.w}) ~ ${e.d}(${e.w})`;
  }
  return `${s.m}/${s.d}(${s.w}) ~ ${e.m}/${e.d}(${e.w})`;
}

/**
 * 행사 담당 멤버를 전역 2+겹침 '외 n인' 네임칩용 실명 배열로 변환.
 * - 단일 tfAssignments SSOT 기준: 총괄 리더 우선 → 역할 순 실명 목록.
 */
function getEventOwnerChipNames(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): { names: string[]; emptyText: string } {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));

  const tfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roleMap = new Map(tfRoles.map((r) => [r.id, r]));
  const assigns = snapshot.tfAssignments
    .filter((a) => a.eventId === event.id)
    .sort((a, b) => {
      const aLead = isAssignmentTfLead(snapshot, a) ? 0 : 1;
      const bLead = isAssignmentTfLead(snapshot, b) ? 0 : 1;
      if (aLead !== bLead) return aLead - bLead;
      return (
        (roleMap.get(a.tfRoleId)?.sortOrder ?? 99) -
        (roleMap.get(b.tfRoleId)?.sortOrder ?? 99)
      );
    });

  const seen = new Set<string>();
  const names: string[] = [];
  assigns.forEach((a) => {
    if (seen.has(a.memberId)) return;
    const member = memberMap.get(a.memberId);
    if (member) {
      seen.add(a.memberId);
      names.push(member.name);
    }
  });

  return {
    names,
    emptyText: event.isRecruitingTf ? 'TF 모집 중' : 'TF 미배정',
  };
}

export const AnnualPlanView: React.FC<AnnualPlanViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  requestedSection,
  simpleSectionOnly = false,
  onlyEventsMode = false,
  controlledDesktopViewMode,
  viewSwitcher,
  onSelectEvent,
  onOpenRoster,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onUpdateTermHeader,
  onUpdateSnapshot,
  onSendRotationReminders,
  onSaveMeetingNote,
  onDeleteMeetingNote,
  onCreateMeetingDocOnDrive,
  onUploadMeetingAudioToDrive,
  onListMeetingAudioFromDrive,
  onSaveBudgetPolicy,
  onSaveOrgChartBundle,
  onToggleOrgChartLock,
  onOpenFinanceMode,
  onAssignTf,
  onRemoveTf,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const todayQuarter = getQuarterInfo(today);
  const todayQuarterKey = `${todayQuarter.year}-${todayQuarter.quarter}`;

  const [planSection, setPlanSection] = useState<AnnualPlanSection>('events');
  useEffect(() => {
    if (onlyEventsMode) {
      setPlanSection('events');
      return;
    }
    if (requestedSection) {
      setPlanSection(requestedSection.section);
    }
  }, [requestedSection, onlyEventsMode]);
  const [desktopViewMode, setDesktopViewMode] = useState<DesktopViewMode>('board');
  const effectiveDesktopViewMode = controlledDesktopViewMode ?? desktopViewMode;
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [assigneeModalEventId, setAssigneeModalEventId] = useState<
    string | null
  >(null);
  const [fInitialAssigneeIds, setFInitialAssigneeIds] = useState<string[]>([]);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!actionsMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        actionsMenuRef.current &&
        !actionsMenuRef.current.contains(e.target as Node)
      ) {
        setActionsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [actionsMenuOpen]);

  const termRotations = useMemo(
    () => getTermRotationSchedules(snapshot, activeTerm),
    [snapshot, activeTerm]
  );

  const termMonthlyNotesCount = useMemo(
    () =>
      (snapshot.meetingNotes || []).filter(
        (n) => n.termId === activeTerm.id && n.scope === 'MONTHLY'
      ).length,
    [snapshot.meetingNotes, activeTerm.id]
  );

  const caps = useMemo(
    () => getMemberEffectiveCapabilities(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );
  const canEditPlan = caps.canManageAllEvents || caps.canManageTerm;

  const templates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );

  const termEvents = useMemo(
    () =>
      snapshot.events
        .filter((e) => e.termId === activeTerm.id)
        .sort((a, b) => compareIsoDates(a.startDate, b.startDate)),
    [snapshot.events, activeTerm.id]
  );

  // 필터 상태
  const [staffingFilter, setStaffingFilter] = useState<
    'all' | 'missing_lead' | 'recruiting'
  >('all');
  const [quarterFilter, setQuarterFilter] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // 자동 서식 출력 모달 상태
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTab, setExportTab] = useState<ExportTab>('print');
  const [exportFilteredOnly, setExportFilteredOnly] = useState(false);

  // 회기 연간계획안 표어/목표 모달 상태
  const [termHeaderOpen, setTermHeaderOpen] = useState(false);
  const [draftTheme, setDraftTheme] = useState('');
  const [draftGoal, setDraftGoal] = useState('');
  const [draftAuthor, setDraftAuthor] = useState('');

  // 행사 연간계획 추가/편집 모달 상태
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventItem | null>(null);
  const [fTitle, setFTitle] = useState('');
  const [fCategory, setFCategory] = useState<EventCategory>('WORSHIP');
  const [fStartDate, setFStartDate] = useState(addDaysIso(today, 30));
  const [fEndDate, setFEndDate] = useState(addDaysIso(today, 30));
  const [fPrepDays, setFPrepDays] = useState<number>(DEFAULT_EVENT_PREP_DAYS);
  const [fPostDays, setFPostDays] = useState<number>(DEFAULT_EVENT_POST_DAYS);
  const [fLocation, setFLocation] = useState('');
  const [fTargetAudience, setFTargetAudience] = useState('청년부 전체');
  const [fHeadcount, setFHeadcount] = useState<string>('');
  const [fBudget, setFBudget] = useState<string>('');
  const [fPurpose, setFPurpose] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fRecruitTf, setFRecruitTf] = useState(false);
  const [fCapacity, setFCapacity] = useState<string>('');
  const [fSuggestedRolesText, setFSuggestedRolesText] = useState<string>('');
  const [fCustomTagsText, setFCustomTagsText] = useState('');
  const [fTemplateId, setFTemplateId] = useState<string>('');
  const [fCascadeDates, setFCascadeDates] = useState(true);

  const editingEventLinkCounts = useMemo(() => {
    if (!editingEvent) return { linked: 0, independent: 0 };
    let linked = 0;
    let independent = 0;
    snapshot.tasks.forEach((t) => {
      if (t.eventId !== editingEvent.id) return;
      if (isTaskDateLinkedToEvent(t)) linked += 1;
      else independent += 1;
    });
    return { linked, independent };
  }, [editingEvent, snapshot.tasks]);
  const [fPushEnabled, setFPushEnabled] = useState(false);
  const [fPushTargetMode, setFPushTargetMode] = useState<'GROUPS' | 'MEMBERS'>(
    'GROUPS'
  );
  const [fPushGroups, setFPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'EXECUTIVES',
  ]);
  const [fPushMemberIds, setFPushMemberIds] = useState<string[]>([]);
  const [fPushMessage, setFPushMessage] = useState('');

  const allEventTagsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof generateEventTags>>();
    termEvents.forEach((evt) => {
      map.set(evt.id, generateEventTags(snapshot, activeTerm.id, evt));
    });
    return map;
  }, [snapshot, activeTerm.id, termEvents]);

  const tagCloud = useMemo(
    () => collectTermTagCloud(snapshot, activeTerm.id, termEvents),
    [snapshot, activeTerm.id, termEvents]
  );

  // 분기 선택을 제외한 1차 필터 결과 (상단 4분기 흐름 미니맵에 반영)
  const preQuarterFilteredEvents = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    return termEvents.filter((evt) => {
      if (
        staffingFilter === 'missing_lead' &&
        hasEventLeadOrExecOwner(snapshot, activeTerm.id, evt)
      ) {
        return false;
      }
      if (staffingFilter === 'recruiting' && !evt.isRecruitingTf) {
        return false;
      }
      const tags = allEventTagsMap.get(evt.id) || [];
      if (selectedTag && !tags.some((t) => t.plainText === selectedTag)) {
        return false;
      }
      if (qLower) {
        const haystack = [
          evt.title,
          evt.location,
          evt.description,
          evt.planMeta?.purpose || '',
          evt.planMeta?.targetAudience || '',
          evt.planMeta?.notes || '',
          ...tags.map((t) => t.label),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }
      return true;
    });
  }, [
    termEvents,
    staffingFilter,
    selectedTag,
    searchQuery,
    allEventTagsMap,
    snapshot,
    activeTerm.id,
  ]);

  const filteredEvents = useMemo(() => {
    if (quarterFilter === 'all') return preQuarterFilteredEvents;
    return preQuarterFilteredEvents.filter((evt) => {
      const q = getQuarterInfo(evt.startDate);
      return `${q.year}-${q.quarter}` === quarterFilter;
    });
  }, [preQuarterFilteredEvents, quarterFilter]);

  // 시간순 4분기 버킷 (1Q → 2Q → 3Q → 4Q 항상 고정 순서 유지 + 회기 외 연도 보강)
  const quarterlyBuckets = useMemo(() => {
    const baseYear = isValidIsoDate(activeTerm.startDate)
      ? getYearMonthOf(activeTerm.startDate).year
      : todayQuarter.year;

    const keySet = new Set<string>([
      `${baseYear}-1`,
      `${baseYear}-2`,
      `${baseYear}-3`,
      `${baseYear}-4`,
    ]);
    termEvents.forEach((evt) => {
      const q = getQuarterInfo(evt.startDate);
      keySet.add(`${q.year}-${q.quarter}`);
    });

    const sortedKeys = Array.from(keySet).sort((a, b) => {
      const [ay, aq] = a.split('-').map(Number);
      const [by, bq] = b.split('-').map(Number);
      return ay !== by ? ay - by : aq - bq;
    });

    return sortedKeys.map((key) => {
      const [year, quarter] = key.split('-').map(Number);
      const items = preQuarterFilteredEvents.filter((evt) => {
        const q = getQuarterInfo(evt.startDate);
        return q.year === year && q.quarter === quarter;
      });
      const allTermQuarterItems = termEvents.filter((evt) => {
        const q = getQuarterInfo(evt.startDate);
        return q.year === year && q.quarter === quarter;
      });
      const assignedCount = items.filter((e) =>
        hasEventLeadOrExecOwner(snapshot, activeTerm.id, e)
      ).length;
      const missingCount = items.length - assignedCount;
      const recruitingCount = items.filter((e) => e.isRecruitingTf).length;
      const budgetKrw = items.reduce(
        (sum, e) => sum + (e.planMeta?.estimatedBudgetKrw || 0),
        0
      );

      // 분기 내부 월별 그룹핑
      const monthGroups: Array<{ month: number; monthLabel: string; events: EventItem[] }> =
        [];
      const monthIndexMap = new Map<number, number>();
      items.forEach((evt) => {
        const q = getQuarterInfo(evt.startDate);
        const existingIdx = monthIndexMap.get(q.month);
        if (existingIdx === undefined) {
          monthIndexMap.set(q.month, monthGroups.length);
          monthGroups.push({
            month: q.month,
            monthLabel: `${q.month}월`,
            events: [evt],
          });
        } else {
          monthGroups[existingIdx].events.push(evt);
        }
      });

      return {
        key,
        year,
        quarter,
        shortLabel: `${quarter}Q`,
        title: `${quarter}분기`,
        fullLabel: year === baseYear ? `${quarter}분기` : `${year}년 ${quarter}분기`,
        monthsRange: QUARTER_MONTH_RANGES[quarter] || '',
        isCurrentQuarter: key === todayQuarterKey,
        totalTermCount: allTermQuarterItems.length,
        items,
        monthGroups,
        assignedCount,
        missingCount,
        recruitingCount,
        budgetKrw,
      };
    });
  }, [
    activeTerm.startDate,
    activeTerm.id,
    todayQuarter.year,
    todayQuarterKey,
    termEvents,
    preQuarterFilteredEvents,
    snapshot,
  ]);

  const visibleQuarters = useMemo(() => {
    if (quarterFilter === 'all') return quarterlyBuckets;
    return quarterlyBuckets.filter((b) => b.key === quarterFilter);
  }, [quarterlyBuckets, quarterFilter]);

  const fullStats = useMemo(
    () => buildAnnualPlanStats(snapshot, activeTerm.id, termEvents),
    [snapshot, activeTerm.id, termEvents]
  );

  const sectionTabItems = useMemo(
    () =>
      [
        {
          id: 'events' as const,
          label: '연간 행사 계획',
          shortLabel: '연간 행사',
          count: termEvents.length,
        },
        {
          id: 'rotations' as const,
          label: '정기 순번표',
          shortLabel: '순번표',
          count: termRotations.length,
        },
        {
          id: 'meetings' as const,
          label: '월례회 회의록',
          shortLabel: '월례회록',
          count: termMonthlyNotesCount,
        },
        {
          id: 'budget' as const,
          label: '사역비 현황',
          shortLabel: '사역비',
        },
        {
          id: 'org' as const,
          label: isOrgChartLocked(snapshot)
            ? ORG_VISIBILITY_TERMS.tabHiddenLabel
            : '조직도',
        },
      ] as const,
    [
      termEvents.length,
      termRotations.length,
      termMonthlyNotesCount,
      snapshot.orgChart?.isLocked,
    ]
  );

  const filteredStats = useMemo(
    () => buildAnnualPlanStats(snapshot, activeTerm.id, filteredEvents),
    [snapshot, activeTerm.id, filteredEvents]
  );

  const hasActiveFilters =
    staffingFilter !== 'all' ||
    quarterFilter !== 'all' ||
    Boolean(selectedTag) ||
    Boolean(searchQuery.trim());

  const exportTargetEvents =
    exportFilteredOnly && hasActiveFilters ? filteredEvents : termEvents;

  const kakaoPreview = useMemo(
    () =>
      exportOpen && exportTab === 'kakao'
        ? formatAnnualPlanText(snapshot, activeTerm, exportTargetEvents, 'kakao')
        : '',
    [exportOpen, exportTab, snapshot, activeTerm, exportTargetEvents]
  );

  const markdownPreview = useMemo(
    () =>
      exportOpen && exportTab === 'markdown'
        ? formatAnnualPlanText(snapshot, activeTerm, exportTargetEvents, 'markdown')
        : '',
    [exportOpen, exportTab, snapshot, activeTerm, exportTargetEvents]
  );

  const openTermHeaderModal = () => {
    setDraftTheme(activeTerm.themeTitle || '');
    setDraftGoal(activeTerm.annualGoal || '');
    setDraftAuthor(activeTerm.planAuthorLabel || `${snapshot.workspace.name} 임원단`);
    setTermHeaderOpen(true);
  };

  const openCreatePlanModal = (presetQuarter?: number) => {
    setEditingEvent(null);
    setFTitle('');
    setFCategory('WORSHIP');
    if (presetQuarter && isValidIsoDate(activeTerm.startDate)) {
      const baseYear = getYearMonthOf(activeTerm.startDate).year;
      const startMonth = String((presetQuarter - 1) * 3 + 1).padStart(2, '0');
      const presetIso = `${baseYear}-${startMonth}-15`;
      setFStartDate(presetIso);
      setFEndDate(presetIso);
    } else {
      setFStartDate(addDaysIso(today, 45));
      setFEndDate(addDaysIso(today, 45));
    }
    setFPrepDays(DEFAULT_EVENT_PREP_DAYS);
    setFPostDays(DEFAULT_EVENT_POST_DAYS);
    setFLocation('');
    setFTargetAudience('청년부 전체');
    setFHeadcount('');
    setFBudget('');
    setFPurpose('');
    setFNotes('');
    setFRecruitTf(false);
    setFCapacity('');
    setFSuggestedRolesText('');
    setFCustomTagsText('');
    setFTemplateId(templates[0]?.id || '');
    setFInitialAssigneeIds([]);
    setFCascadeDates(true);
    setEventModalOpen(true);
  };

  const openEditPlanModal = (evt: EventItem) => {
    setEditingEvent(evt);
    setFTitle(evt.title);
    setFCategory(evt.planMeta?.category || 'ETC');
    setFStartDate(evt.startDate);
    setFEndDate(evt.endDate);
    setFPrepDays(evt.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS);
    setFPostDays(evt.postSettleDays ?? DEFAULT_EVENT_POST_DAYS);
    setFLocation(evt.location);
    setFTargetAudience(evt.planMeta?.targetAudience || '청년부 전체');
    setFHeadcount(
      evt.planMeta?.expectedHeadcount ? String(evt.planMeta.expectedHeadcount) : ''
    );
    setFBudget(
      evt.planMeta?.estimatedBudgetKrw ? String(evt.planMeta.estimatedBudgetKrw) : ''
    );
    setFPurpose(evt.planMeta?.purpose || evt.description || '');
    setFNotes(evt.planMeta?.notes || '');
    setFRecruitTf(evt.isRecruitingTf);
    setFCapacity(evt.advisoryTfCapacity ? String(evt.advisoryTfCapacity) : '');
    setFSuggestedRolesText((evt.customTfRoleSuggestions || []).join(', '));
    setFCustomTagsText((evt.planMeta?.customTags || []).join(', '));
    setFTemplateId('');
    setFCascadeDates(true);
    setFPushEnabled(false);
    setFPushTargetMode('GROUPS');
    const hasTfMembers = snapshot.tfAssignments.some((a) => a.eventId === evt.id);
    setFPushGroups(hasTfMembers ? ['EVENT_TF', 'PRESIDENT'] : ['PRESIDENT']);
    setFPushMemberIds([]);
    setFPushMessage('');
    setEventModalOpen(true);
  };

  // 모달 내부 실시간 태그 미리보기
  const previewModalTags = useMemo(() => {
    if (!eventModalOpen) return [];
    const customTags = fCustomTagsText
      .split(',')
      .map((s) => normalizeTagToken(s))
      .filter(Boolean);
    const mockEvent: EventItem = {
      id: editingEvent?.id || '__preview__',
      termId: activeTerm.id,
      title: fTitle || '새 행사',
      description: fPurpose,
      location: fLocation,
      colorToken: getEventColorToken(fCategory),
      startDate: fStartDate,
      endDate: fEndDate,
      isRecruitingTf: fRecruitTf,
      advisoryTfCapacity: Number(fCapacity) > 0 ? Number(fCapacity) : undefined,
      planMeta: {
        category: fCategory,
        purpose: fPurpose,
        targetAudience: fTargetAudience,
        customTags,
      },
      status: editingEvent?.status || 'PLANNING',
      createdByMemberId: currentMember.id,
      createdAt: '',
    };
    return generateEventTags(snapshot, activeTerm.id, mockEvent);
  }, [
    eventModalOpen,
    editingEvent,
    activeTerm.id,
    fTitle,
    fPurpose,
    fLocation,
    fStartDate,
    fEndDate,
    fRecruitTf,
    fCapacity,
    fCategory,
    fTargetAudience,
    fCustomTagsText,
    currentMember.id,
    snapshot,
  ]);

  const handleSaveEventPlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fTitle.trim()) return;

    const safeEnd =
      compareIsoDates(fEndDate, fStartDate) < 0 ? fStartDate : fEndDate;
    const parsedHeadcount = Number(fHeadcount.replace(/[^\d]/g, ''));
    const parsedBudget = Number(fBudget.replace(/[^\d]/g, ''));
    const parsedCapacity = Number(fCapacity.replace(/[^\d]/g, ''));
    const customTags = Array.from(
      new Set(
        fCustomTagsText
          .split(',')
          .map((t) => normalizeTagToken(t))
          .filter(Boolean)
      )
    );
    const customTfRoleSuggestions = Array.from(
      new Set(
        fSuggestedRolesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );

    const planMeta: EventPlanMeta = {
      category: fCategory,
      purpose: fPurpose.trim(),
      targetAudience: fTargetAudience.trim() || '청년부 전체',
      expectedHeadcount: parsedHeadcount > 0 ? parsedHeadcount : undefined,
      estimatedBudgetKrw: parsedBudget > 0 ? parsedBudget : undefined,
      notes: fNotes.trim() || undefined,
      customTags: customTags.length > 0 ? customTags : undefined,
    };

    const derivedColor = getEventColorToken(fCategory);

    if (editingEvent) {
      const updatedEvent: EventItem = {
        ...editingEvent,
        title: fTitle.trim(),
        description: fPurpose.trim() || editingEvent.description,
        location: fLocation.trim(),
        colorToken: derivedColor,
        startDate: fStartDate,
        endDate: safeEnd,
        prepLeadDays: fPrepDays,
        postSettleDays: fPostDays,
        isRecruitingTf: fRecruitTf,
        advisoryTfCapacity: parsedCapacity > 0 ? parsedCapacity : undefined,
        customTfRoleSuggestions:
          customTfRoleSuggestions.length > 0 ? customTfRoleSuggestions : undefined,
        planMeta,
      };

      let pushPayload: PlanUpdatePushPayload | undefined;
      if (fPushEnabled) {
        const recipientMemberIds =
          fPushTargetMode === 'MEMBERS'
            ? Array.from(new Set(fPushMemberIds))
            : resolvePushAudienceMembers(snapshot, activeTerm.id, fPushGroups, {
                eventId: editingEvent.id,
                excludeMemberId: currentMember.id,
              }).memberIds;
        if (recipientMemberIds.length === 0) {
          onToast(
            fPushTargetMode === 'MEMBERS'
              ? '변경 내용 푸시를 받을 회원을 1명 이상 선택해 주세요.'
              : '변경 내용 푸시를 받을 대상을 1개 이상 선택해 주세요.'
          );
          return;
        }
        const autoSummary = summarizeEventChanges(editingEvent, updatedEvent);
        pushPayload = {
          audienceGroups: fPushTargetMode === 'MEMBERS' ? [] : fPushGroups,
          recipientMemberIds,
          title: `[계획 변경] ${updatedEvent.title}`,
          body: fPushMessage.trim() || autoSummary,
        };
      }

      onUpdateEvent(
        updatedEvent,
        fCascadeDates && editingEventLinkCounts.linked > 0,
        pushPayload
      );
    } else {
      onCreateEvent({
        title: fTitle.trim(),
        description: fPurpose.trim(),
        location: fLocation.trim(),
        startDate: fStartDate,
        endDate: safeEnd,
        prepLeadDays: fPrepDays,
        postSettleDays: fPostDays,
        colorToken: derivedColor,
        isRecruitingTf: fRecruitTf,
        advisoryTfCapacity: parsedCapacity > 0 ? parsedCapacity : undefined,
        customTfRoleSuggestions:
          customTfRoleSuggestions.length > 0 ? customTfRoleSuggestions : undefined,
        planMeta,
        templateId: fTemplateId || undefined,
        stayOnCurrentTab: true,
        initialAssigneeMemberIds:
          fInitialAssigneeIds.length > 0 ? fInitialAssigneeIds : undefined,
      });
    }
    setEventModalOpen(false);
  };

  const renderEventAssigneeControl = (
    evt: EventItem,
    ownerInfo: { names: string[]; emptyText: string },
    surface: 'white' | 'tinted'
  ) => {
    const canManageEvtTf =
      Boolean(onAssignTf && onRemoveTf) &&
      (canEditPlan ||
        canManageEventTasks(snapshot, activeTerm.id, evt.id, currentMember.id));
    const canVolunteerEvtTf =
      !canManageEvtTf &&
      Boolean(onAssignTf && onRemoveTf) &&
      evt.isRecruitingTf;
    const canOpenModal = canManageEvtTf || canVolunteerEvtTf;

    if (ownerInfo.names.length === 0) {
      if (canOpenModal) {
        return (
          <button
            type="button"
            onClick={() => setAssigneeModalEventId(evt.id)}
            className="inline-flex min-h-[24px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full border border-dashed border-[#B9D3FA] bg-brand-soft px-2.5 py-0.5 text-[11.5px] font-bold text-brand-primary touch-manipulation transition hover:border-brand-primary hover:bg-brand-soft active:scale-[0.97]"
          >
            <Plus className="h-3 w-3 shrink-0" />
            <span>{canManageEvtTf ? '담당자 추가' : 'TF 참여'}</span>
          </button>
        );
      }
      return (
        <ExpandableMemberChips
          names={ownerInfo.names}
          emptyText={ownerInfo.emptyText}
          size="xs"
          surface={surface}
        />
      );
    }

    return (
      <div className="inline-flex flex-wrap items-center gap-t1">
        <ExpandableMemberChips
          names={ownerInfo.names}
          emptyText={ownerInfo.emptyText}
          size="xs"
          surface={surface}
        />
        {canOpenModal && (
          <button
            type="button"
            aria-label={`${evt.title} 담당자 추가·편집`}
            title="담당자 추가·편집"
            onClick={() => setAssigneeModalEventId(evt.id)}
            className="ui-target-btn inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-white text-brand-primary ring-1 ring-brand-border touch-manipulation transition hover:bg-brand-soft active:scale-95"
          >
            <Plus className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  };

  const renderEventRecruitToggle = (evt: EventItem) => {
    if (!canEditPlan) {
      if (!evt.isRecruitingTf) return null;
      return (
        <span className="inline-flex min-h-[22px] shrink-0 items-center whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 text-[10.5px] font-bold text-brand-primary">
          TF 모집 중
        </span>
      );
    }
    const isOpen = Boolean(evt.isRecruitingTf);
    const nextOpen = !isOpen;
    return (
      <button
        type="button"
        role="switch"
        aria-checked={isOpen}
        aria-label={`${evt.title} TF 모집 ${isOpen ? '닫기' : '열기'}`}
        onClick={(e) => {
          e.stopPropagation();
          onUpdateEvent({ ...evt, isRecruitingTf: nextOpen }, false);
          onToast?.(
            `"${evt.title}" TF 모집을 ${nextOpen ? '열었습니다.' : '닫았습니다.'}`
          );
        }}
        className={`inline-flex min-h-[28px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] font-bold touch-manipulation transition active:scale-[0.97] ${
          isOpen
            ? 'text-brand-primary hover:bg-brand-soft'
            : 'text-ink-muted hover:bg-surface-subtle'
        }`}
      >
        <span>TF 모집</span>
        <span
          aria-hidden="true"
          className={`relative inline-flex h-[16px] w-[28px] shrink-0 items-center rounded-full transition-colors duration-150 ${
            isOpen ? 'bg-brand-primary' : 'bg-line-strong'
          }`}
        >
          <span
            className={`inline-block h-[12px] w-[12px] rounded-full bg-white shadow-2xs transition-transform duration-150 ${
              isOpen ? 'translate-x-[14px]' : 'translate-x-[2px]'
            }`}
          />
        </span>
      </button>
    );
  };

  const assigneeModalEvent = assigneeModalEventId
    ? snapshot.events.find((e) => e.id === assigneeModalEventId) || null
    : null;
  const assigneeModalCanManage = Boolean(
    assigneeModalEvent &&
      (canEditPlan ||
        canManageEventTasks(
          snapshot,
          activeTerm.id,
          assigneeModalEvent.id,
          currentMember.id
        ))
  );

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} 서식을 클립보드에 복사했습니다.`);
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const renderTagPill = (
    tag: ReturnType<typeof generateEventTags>[number],
    clickable = true
  ) => {
    const pal = COLOR_PALETTE[tag.colorToken] || COLOR_PALETTE.slate;
    const isSelected = selectedTag === tag.plainText;

    if (!clickable) {
      return (
        <span
          key={tag.id}
          className="inline-flex items-center rounded-md bg-surface-recessed px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-ink-secondary"
        >
          {tag.label}
        </span>
      );
    }

    return (
      <button
        key={tag.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setSelectedTag((prev) => (prev === tag.plainText ? null : tag.plainText));
        }}
        className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition ${
          isSelected
            ? 'bg-ink-primary font-semibold text-white'
            : 'bg-surface-recessed text-ink-secondary hover:bg-line'
        }`}
      >
        {tag.label}
      </button>
    );
  };

  const resetAllFilters = () => {
    setStaffingFilter('all');
    setQuarterFilter('all');
    setSelectedTag(null);
    setSearchQuery('');
  };

  const hideAnnualChrome =
    onlyEventsMode ||
    (simpleSectionOnly &&
      (planSection === 'meetings' || planSection === 'budget'));

  return (
    <div className="space-y-t2 @min-[680px]/main:space-y-t4">
      {/* 좁은 메인(<680px): 5탭 반응형 밑줄 탭 스트립 (자동 페이드 힌트) */}
      {!hideAnnualChrome && (
        <div className="@min-[680px]/main:hidden">
          <ResponsiveTabStrip
            variant="underline"
            value={planSection}
            onChange={setPlanSection}
            ariaLabel="연간 계획 보기 전환"
            items={sectionTabItems}
          />
        </div>
      )}

      {/* 좁은 메인(<680px): 컴팩트 연간계획안 요약 헤더 (onlyEventsMode에서는 숨겨 첫 화면에 바로 행사 노출) */}
      {!hideAnnualChrome && planSection === 'events' && (
        <section className="space-y-t3 bg-white px-4 pt-3.5 pb-3.5 @min-[680px]/main:hidden">
          <div className="flex items-start justify-between gap-t2">
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-semibold text-ink-muted">
                {activeTerm.name} · {activeTerm.planAuthorLabel || '청년부 임원단'}
              </p>
              <p className="text-ko-wrap mt-0.5 text-[15px] font-bold leading-snug text-ink-primary">
                {activeTerm.themeTitle || '회기 연간 행사 계획안'}
              </p>
            </div>
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                aria-label="연간계획안 표어 및 목표 편집"
                className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-canvas text-ink-secondary"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-line/80 rounded-2xl bg-surface-subtle py-2.5">
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-ink-muted">
                전체 행사
              </p>
              <p className="mt-0.5 whitespace-nowrap text-[15px] font-bold text-ink-primary tabular-nums">
                {fullStats.totalEvents}건
              </p>
            </div>
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-ink-muted">
                담당 확정
              </p>
              <p className="mt-0.5 flex items-center justify-center gap-t1 whitespace-nowrap text-[14px] font-bold tabular-nums">
                <span className="text-brand-primary">{fullStats.assignedCount}</span>
                <span aria-hidden="true" className="text-line-strong">
                  /
                </span>
                <span className="text-ink-secondary">{fullStats.totalEvents}</span>
              </p>
            </div>
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-ink-muted">
                총 예산
              </p>
              <p className="mt-0.5 whitespace-nowrap text-[13.5px] font-bold text-ink-primary tabular-nums">
                {formatBudgetCompact(fullStats.totalBudgetKrw)}
              </p>
            </div>
          </div>

          <div className={`grid gap-t2 ${canEditPlan ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => {
                setExportTab('print');
                setExportOpen(true);
              }}
              className="inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-bold text-ink-primary transition active:bg-surface-canvas"
            >
              <Printer className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
              <span>서식 · 출력</span>
            </button>
            {canEditPlan && (
              <button
                type="button"
                onClick={() => openCreatePlanModal()}
                className="inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-2 text-[12.5px] font-bold text-white transition active:bg-brand-primary-hover"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>행사 추가</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* 풀 헤더 (>=680px 메인 컨테이너): 공식 연간계획안 헤더 + KPI + 5탭 전환 */}
      {!hideAnnualChrome && (
        <section className="hidden space-y-t3 rounded-3xl bg-white p-t4 shadow-card @min-[680px]/main:block">
        <div className="flex flex-wrap items-start justify-between gap-t3">
          <div className="min-w-[min(100%,15rem)] flex-1">
            <div className="flex flex-wrap items-center gap-t2">
              <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary">
                {activeTerm.name}
              </span>
              <span className="whitespace-nowrap text-[12px] font-medium text-ink-subtle tabular-nums">
                {activeTerm.startDate} ~ {activeTerm.endDate}
              </span>
            </div>
            <h2 className="text-ko-wrap mt-t1 text-[20px] font-extrabold tracking-tight text-ink-primary">
              {snapshot.workspace.name} 연간 행사 계획안
            </h2>
            {activeTerm.themeTitle && (
              <p className="text-ko-wrap mt-0.5 text-[13px] font-semibold text-ink-secondary">
                {activeTerm.themeTitle}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-t2">
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-semibold text-ink-secondary transition hover:bg-surface-subtle"
              >
                <Edit3 className="h-3.5 w-3.5 shrink-0" />
                <span>표어·목표</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setExportTab('print');
                setExportOpen(true);
              }}
              className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[12.5px] font-bold text-ink-primary transition hover:border-brand-primary hover:bg-brand-soft hover:text-brand-primary"
            >
              <Printer className="h-4 w-4 shrink-0 text-brand-primary" />
              <span>서식 · 내보내기</span>
            </button>
            {canEditPlan && (
              <button
                type="button"
                onClick={() => openCreatePlanModal()}
                className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>행사 추가</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-t3 border-t border-surface-canvas pt-3.5 @3xl/main:grid-cols-4">
          <KpiTile
            label="전체 연간 행사"
            value={`${fullStats.totalEvents}건`}
            sublabel={`담당 확정 ${fullStats.assignedCount}건`}
            tone="default"
            active={staffingFilter === 'all'}
            onClick={() => setStaffingFilter('all')}
          />
          <KpiTile
            label="총 예상 예산"
            value={formatKrw(fullStats.totalBudgetKrw)}
            sublabel={
              fullStats.totalHeadcount > 0
                ? `예상 ${fullStats.totalHeadcount.toLocaleString('ko-KR')}명`
                : '인원 미입력'
            }
            tone="default"
          />
          <KpiTile
            label="담당 배정"
            value={
              fullStats.missingLeadCount > 0
                ? `${fullStats.missingLeadCount}건 필요`
                : '배정 완료'
            }
            sublabel={
              fullStats.missingLeadCount > 0
                ? `확정 ${fullStats.assignedCount}/${fullStats.totalEvents}건`
                : `${fullStats.assignedCount}건 모두 확정`
            }
            tone={fullStats.missingLeadCount > 0 ? 'rose' : 'emerald'}
            active={staffingFilter === 'missing_lead'}
            onClick={() =>
              setStaffingFilter((prev) =>
                prev === 'missing_lead' ? 'all' : 'missing_lead'
              )
            }
          />
          <KpiTile
            label="TF 자원 모집"
            value={`${fullStats.recruitingTfCount}건`}
            sublabel={
              fullStats.recruitingTfCount > 0 ? '자원 보드 노출 중' : '모집 중인 행사 없음'
            }
            tone="blue"
            active={staffingFilter === 'recruiting'}
            onClick={() =>
              setStaffingFilter((prev) =>
                prev === 'recruiting' ? 'all' : 'recruiting'
              )
            }
          />
        </div>

        {/* 풀 헤더 5탭 전환 (onlyEventsMode에서는 상위 행사 허브 탭이 대체) */}
        {!onlyEventsMode && (
          <div className="border-t border-surface-canvas pt-3">
            <ResponsiveTabStrip
              variant="pill"
              value={planSection}
              onChange={setPlanSection}
              ariaLabel="연간 계획 하위 영역"
              items={sectionTabItems}
            />
          </div>
        )}
        </section>
      )}

      {planSection === 'rotations' ? (
        <RotationSchedulePanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          canEdit={canEditPlan}
          onUpdateSnapshot={onUpdateSnapshot}
          onSendRotationReminders={onSendRotationReminders}
          onToast={onToast}
        />
      ) : planSection === 'meetings' ? (
        <MeetingNotesPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          scope="MONTHLY"
          canEdit={canEditPlan}
          onSaveNote={onSaveMeetingNote}
          onDeleteNote={onDeleteMeetingNote}
          onCreateMeetingDocOnDrive={onCreateMeetingDocOnDrive}
          onUploadMeetingAudioToDrive={onUploadMeetingAudioToDrive}
          onListMeetingAudioFromDrive={onListMeetingAudioFromDrive}
          onToast={onToast}
        />
      ) : planSection === 'budget' ? (
        <MinistryBudgetStatusPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          onSavePolicy={onSaveBudgetPolicy}
          onOpenFinanceMode={onOpenFinanceMode}
          onToast={onToast}
        />
      ) : planSection === 'org' ? (
        <OrgChartPanel
          snapshot={snapshot}
          activeTerm={activeTerm}
          currentMember={currentMember}
          canEdit={canEditOrgChart(snapshot, activeTerm.id, currentMember.id)}
          canManageLock={canManageOrgChartLock(
            snapshot,
            activeTerm.id,
            currentMember.id
          )}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onToggleOrgChartLock={onToggleOrgChartLock}
          onOpenBudgetStatusTab={() => setPlanSection('budget')}
          onToast={onToast}
        />
      ) : (
        <>
          {/* ========================================================== */}
          {/* Zone 1 (Chrome): 캔버스 일체형 1줄 검색·필터·보기 전환 레일 */}
          {/* (분기·주관·태그 조건 칩은 모두 '필터' 시트 안으로 통합)      */}
          {/* ========================================================== */}
          <section className="@container/ctrl space-y-t2 px-0.5 py-1 @min-[680px]/main:py-0">
            {/* 분기 미니맵은 풀 연간계획안(비-onlyEventsMode)에서만 유지; 행사 목록 탭에서는 아래 4분기 보드와 중복 제거 */}
            {!onlyEventsMode && (
              <div className="hidden rounded-3xl bg-white p-t4 shadow-card-soft @min-[680px]/main:block">
                <div className="mb-t2 flex items-center justify-between gap-t2">
                  <span className="text-[12px] font-bold text-ink-secondary">분기별 흐름</span>
                  {quarterFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setQuarterFilter('all')}
                      className="whitespace-nowrap text-[11.5px] font-semibold text-brand-primary hover:underline"
                    >
                      전체 분기 보기
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-t2 @min-[860px]/main:grid-cols-4">
                  {quarterlyBuckets.map((bucket, idx) => {
                    const selected = quarterFilter === bucket.key;
                    const total = bucket.items.length;
                    const assignedPct =
                      total > 0 ? Math.round((bucket.assignedCount / total) * 100) : 0;
                    const missingPct = total > 0 ? 100 - assignedPct : 0;

                    return (
                      <div key={bucket.key} className="relative flex min-w-0 items-stretch">
                        <button
                          type="button"
                          onClick={() =>
                            setQuarterFilter((prev) =>
                              prev === bucket.key ? 'all' : bucket.key
                            )
                          }
                          className={`@container/qcard flex w-full min-w-0 flex-col justify-between rounded-2xl px-3 py-2.5 text-left transition ${
                            selected
                              ? 'bg-ink-primary text-white shadow-card'
                              : bucket.isCurrentQuarter
                              ? 'bg-brand-soft shadow-tile hover:bg-brand-border/50 hover:shadow-card'
                              : 'bg-white shadow-tile hover:shadow-card'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-t2">
                            <div className="flex min-w-0 items-baseline gap-t2">
                              <span
                                className={`shrink-0 whitespace-nowrap text-[13px] font-extrabold ${
                                  selected ? 'text-white' : 'text-ink-primary'
                                }`}
                              >
                                {bucket.fullLabel}
                              </span>
                              <span
                                className={`shrink-0 whitespace-nowrap text-[11px] font-medium ${
                                  selected ? 'text-white/70' : 'text-ink-subtle'
                                }`}
                              >
                                {bucket.monthsRange}
                              </span>
                            </div>
                            {bucket.isCurrentQuarter && (
                              <span
                                className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                  selected
                                    ? 'bg-white/20 text-white'
                                    : 'bg-[#E6F9F1] text-[#007A52]'
                                }`}
                              >
                                진행중
                              </span>
                            )}
                          </div>

                          <div className="mt-t2 flex h-1.5 w-full overflow-hidden rounded-full bg-line/70">
                            {total > 0 && (
                              <>
                                {bucket.assignedCount > 0 && (
                                  <div
                                    className="h-full bg-brand-primary"
                                    style={{ width: `${assignedPct}%` }}
                                  />
                                )}
                                {bucket.missingCount > 0 && (
                                  <div
                                    className="h-full bg-[#F04452]"
                                    style={{ width: `${missingPct}%` }}
                                  />
                                )}
                              </>
                            )}
                          </div>

                          <div className="mt-t2 flex items-center justify-between gap-t1 text-[11.5px] tabular-nums">
                            <span
                              className={`min-w-0 truncate whitespace-nowrap font-bold ${
                                selected ? 'text-white' : 'text-ink-secondary'
                              }`}
                            >
                              {total}건
                              {bucket.missingCount > 0 && (
                                <span
                                  className={`hidden font-medium @min-[190px]/qcard:inline ${
                                    selected ? 'text-white/75' : 'text-[#C81E2B]'
                                  }`}
                                >
                                  {' '}
                                  · 미배정 {bucket.missingCount}
                                </span>
                              )}
                            </span>
                            <span
                              className={`shrink-0 whitespace-nowrap font-semibold ${
                                selected ? 'text-white/90' : 'text-ink-muted'
                              }`}
                            >
                              {formatBudgetCompact(bucket.budgetKrw)}
                            </span>
                          </div>
                        </button>

                        {idx < quarterlyBuckets.length - 1 && (
                          <ArrowRight
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1/2 -right-2 z-10 hidden h-3.5 w-3.5 -translate-y-1/2 text-line-strong @min-[860px]/main:block"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 공용 1줄 슬림 컨트롤 바 (@container/ctrl 기준 반응형, 모든 조건 칩은 '필터'로 수납) */}
            {(() => {
              const activeConditionCount =
                (staffingFilter !== 'all' ? 1 : 0) +
                (quarterFilter !== 'all' ? 1 : 0) +
                (selectedTag ? 1 : 0);

              const filterTrigger = (
                <button
                  type="button"
                  onClick={() => setFilterModalOpen(true)}
                  aria-label="행사 필터"
                  aria-expanded={filterModalOpen}
                  className={`inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl px-2.5 text-[12px] font-semibold transition ${
                    activeConditionCount > 0
                      ? 'bg-ink-primary text-white'
                      : 'bg-white text-ink-secondary ring-1 ring-line-strong hover:bg-surface-subtle'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  <span>필터</span>
                  {activeConditionCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white/20 px-1 text-[10.5px] font-bold tabular-nums text-white">
                      {activeConditionCount}
                    </span>
                  )}
                </button>
              );

              const createButton = onlyEventsMode && canEditPlan && (
                <button
                  type="button"
                  onClick={() => openCreatePlanModal()}
                  className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 text-[12px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>추가</span>
                </button>
              );

              const overflowMenu = onlyEventsMode && (
                <div ref={actionsMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-label="행사 더보기"
                    aria-expanded={actionsMenuOpen}
                    onClick={() => setActionsMenuOpen((v) => !v)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white text-ink-secondary ring-1 ring-line-strong transition hover:bg-surface-subtle"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {actionsMenuOpen && (
                    <div
                      role="menu"
                      className="absolute top-full right-0 z-30 mt-t2 w-40 rounded-2xl bg-white p-1.5 shadow-float"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          setExportTab('print');
                          setExportOpen(true);
                        }}
                        className="flex w-full items-center gap-t2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-ink-primary hover:bg-surface-canvas"
                      >
                        <Printer className="h-3.5 w-3.5 text-brand-primary" />
                        <span>서식 · 출력</span>
                      </button>
                      {canEditPlan && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActionsMenuOpen(false);
                            openTermHeaderModal();
                          }}
                          className="flex w-full items-center gap-t2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-ink-primary hover:bg-surface-canvas"
                        >
                          <Edit3 className="h-3.5 w-3.5 text-ink-secondary" />
                          <span>표어 · 목표</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );

              return (
                <>
                  {/* 데스크톱(>=680px): 검색 · 필터 | 보기 전환 · 추가 · 더보기 단일 라인 */}
                  <div className="hidden items-center justify-between gap-t2 @min-[680px]/ctrl:flex">
                    <div className="flex min-w-0 items-center gap-t2">
                      <div className="relative w-52 shrink-0">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="검색"
                          aria-label="연간 행사 검색"
                          className="h-8 w-full rounded-xl border border-line-strong bg-white pr-8 pl-8 text-[12.5px] text-ink-primary outline-none transition focus:border-brand-primary"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="검색어 지우기"
                            className="ui-target-btn absolute top-1/2 right-2 -translate-y-1/2 text-ink-subtle hover:text-ink-primary"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      {filterTrigger}
                      {activeConditionCount > 0 && (
                        <button
                          type="button"
                          onClick={resetAllFilters}
                          className="whitespace-nowrap rounded-lg px-2 py-1 text-[11.5px] font-semibold text-ink-muted transition hover:bg-line/70 hover:text-ink-primary"
                        >
                          초기화
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-t2">
                      {viewSwitcher ? (
                        <div className="inline-flex shrink-0">{viewSwitcher}</div>
                      ) : (
                        <div
                          role="group"
                          aria-label="연간계획 보기 방식"
                          className="hidden shrink-0 items-center rounded-xl bg-line/90 p-0.5 ring-1 ring-inset ring-line-strong/70 @min-[680px]/main:inline-flex"
                        >
                          <button
                            type="button"
                            onClick={() => setDesktopViewMode('board')}
                            className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                              effectiveDesktopViewMode === 'board'
                                ? 'bg-white text-ink-primary shadow-2xs'
                                : 'text-ink-muted hover:text-ink-primary'
                            }`}
                          >
                            <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                            <span>보드</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDesktopViewMode('table')}
                            className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                              effectiveDesktopViewMode === 'table'
                                ? 'bg-white text-ink-primary shadow-2xs'
                                : 'text-ink-muted hover:text-ink-primary'
                            }`}
                          >
                            <Table2 className="h-3.5 w-3.5 shrink-0" />
                            <span>표</span>
                          </button>
                        </div>
                      )}
                      {createButton}
                      {overflowMenu}
                    </div>
                  </div>

                  {/* 모바일(<680px): 1행 [필터 · 추가 · 더보기 | 보드·달력], 2행 [검색] */}
                  <div className="space-y-t2 @min-[680px]/ctrl:hidden">
                    <div className="flex items-center justify-between gap-t2">
                      <div className="flex items-center gap-t2">
                        {filterTrigger}
                        {createButton}
                        {overflowMenu}
                      </div>
                      {viewSwitcher && (
                        <div className="shrink-0">{viewSwitcher}</div>
                      )}
                    </div>
                    <div className="relative min-w-0">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="검색"
                        aria-label="연간 행사 검색"
                        className="h-9 w-full rounded-xl border border-line-strong bg-white pr-8 pl-8 text-[13px] text-ink-primary outline-none transition focus:border-brand-primary"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="검색어 지우기"
                          className="ui-target-btn absolute top-1/2 right-2 -translate-y-1/2 text-ink-subtle hover:text-ink-primary"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </section>

          {filteredEvents.length === 0 ? (
            <div className="rounded-[22px] bg-white p-t4 shadow-card @min-[680px]/main:bg-transparent @min-[680px]/main:p-0 @min-[680px]/main:shadow-none">
              <EmptyStateCard
                icon={<CalendarDays className="h-5 w-5 text-brand-primary" />}
                title={
                  hasActiveFilters
                    ? '조건에 맞는 행사가 없어요'
                    : '등록된 연간 행사가 없어요'
                }
                action={
                  hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-ink-secondary"
                    >
                      필터 초기화
                    </button>
                  ) : canEditPlan ? (
                    <button
                      type="button"
                      onClick={() => openCreatePlanModal()}
                      className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                    >
                      <Plus className="h-4 w-4 shrink-0" />
                      <span>첫 행사 추가</span>
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {/* ========================================================== */}
              {/* 좁은 메인(<680px): 무헤어라인 월→행사명→날짜→담당자 리스트 */}
              {/* ========================================================== */}
              <div className="space-y-t3 @min-[680px]/main:hidden">
                {visibleQuarters
                  .filter((b) => b.items.length > 0)
                  .map((bucket) => (
                    <section key={bucket.key} className="overflow-hidden rounded-[22px] bg-white shadow-card">
                      {/* 분기 헤더 (예산·월범위 중복 제거) */}
                      <div
                        className={`flex items-center justify-between gap-t2 px-4 py-3 ${
                          bucket.isCurrentQuarter ? 'bg-brand-soft' : 'bg-surface-subtle'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-t2">
                          <h3 className="whitespace-nowrap text-[14.5px] font-extrabold tracking-tight text-ink-primary">
                            {bucket.fullLabel}
                          </h3>
                          {bucket.isCurrentQuarter && (
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-brand-primary px-2 py-0.5 text-[10.5px] font-bold text-white">
                              현재
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-t2 whitespace-nowrap text-[11.5px] font-semibold tabular-nums">
                          <span className="text-ink-secondary">{bucket.items.length}건</span>
                          {bucket.missingCount > 0 && (
                            <span className="rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10.5px] font-bold text-[#C81E2B]">
                              담당 필요 {bucket.missingCount}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* 월별 블록 (헤어라인 없이 타이포+여백+소프트 면으로 구분) */}
                      <div className="space-y-t4 px-4 py-4">
                        {bucket.monthGroups.map((mg) => (
                          <div key={mg.month} className="space-y-t3">
                            <h4 className="px-0.5 text-[14.5px] font-extrabold tracking-tight text-ink-primary tabular-nums">
                              {mg.monthLabel}
                            </h4>

                            <div className="space-y-t2">
                              {mg.events.map((evt) => {
                                const eventColor = getEventColorToken(evt);
                                const pal = COLOR_PALETTE[eventColor];
                                const isDone = evt.status === 'COMPLETED';
                                const ownerInfo = getEventOwnerChipNames(
                                  snapshot,
                                  activeTerm.id,
                                  evt
                                );

                                return (
                                  <article
                                    key={evt.id}
                                    className={`rounded-2xl p-t3 shadow-tile transition-shadow duration-150 ${
                                      isDone
                                        ? 'bg-white active:shadow-card'
                                        : 'bg-white active:shadow-card'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => onSelectEvent(evt.id)}
                                      className="group block w-full text-left touch-manipulation"
                                    >
                                      {/* L2: 행사명 (최상단 1행 — 1탭 즉시 상세 진입) */}
                                      <div className="flex items-start justify-between gap-t2">
                                        <div className="flex min-w-0 flex-1 items-start gap-t2">
                                          {isDone ? (
                                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]" />
                                          ) : (
                                            <span
                                              aria-hidden="true"
                                              className="mt-t2 h-2 w-2 shrink-0 rounded-full"
                                              style={{ backgroundColor: pal.dot }}
                                            />
                                          )}
                                          <span
                                            className={`text-ko-wrap min-w-0 flex-1 text-[14.5px] font-bold leading-snug tracking-tight transition-colors group-hover:text-brand-primary ${
                                              isDone
                                                ? 'text-ink-muted'
                                                : 'text-ink-primary'
                                            }`}
                                          >
                                            {evt.title}
                                          </span>
                                        </div>
                                        <ChevronRight
                                          aria-hidden="true"
                                          className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-brand-primary"
                                        />
                                      </div>

                                      {/* L3: 날짜 (월 중복 제거 + D-Day) */}
                                      <div className="mt-t1 flex items-center justify-between gap-t2 pl-4 text-[12px] font-medium text-ink-muted tabular-nums">
                                        <span className="truncate">
                                          {formatDateRangeInMonth(
                                            evt.startDate,
                                            evt.endDate
                                          )}
                                        </span>
                                        {!isDone && (
                                          <span className="shrink-0 whitespace-nowrap font-semibold text-brand-primary">
                                            {formatDDayLabel(evt.startDate, today)}
                                          </span>
                                        )}
                                      </div>
                                    </button>

                                    {/* L4: 담당자 (2+겹침 '외 n인' 네임칩 + 1탭 추가, 카드 클릭과 독립) */}
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="mt-t2 flex flex-wrap items-center justify-between gap-t2 pl-4"
                                    >
                                      {renderEventAssigneeControl(
                                        evt,
                                        ownerInfo,
                                        'white'
                                      )}
                                      {renderEventRecruitToggle(evt)}
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
              </div>

              {/* ========================================================== */}
              {/* 풀 뷰(>=680px): 분기별 연간 행사 로드맵 보드 (@container)  */}
              {/* ========================================================== */}
              {effectiveDesktopViewMode === 'board' ? (
                <section
                  aria-label="분기별 연간 행사 로드맵 보드"
                  className={`hidden gap-t3 @min-[680px]/main:grid ${
                    visibleQuarters.length === 1
                      ? 'grid-cols-1'
                      : 'grid-cols-2 @min-[920px]/main:grid-cols-4'
                  }`}
                >
                  {visibleQuarters.map((bucket) => {
                    const isFocusedSingle = visibleQuarters.length === 1;

                    return (
                      <div
                        key={bucket.key}
                        className={`flex min-w-0 flex-col overflow-hidden rounded-3xl bg-white ${
                          bucket.isCurrentQuarter
                            ? 'shadow-card-hover'
                            : 'shadow-card'
                        }`}
                      >
                        {/* 분기 컬럼 헤더 (예산·월범위 중복 제거) */}
                        <div
                          className={`px-3.5 py-3 ${
                            bucket.isCurrentQuarter
                              ? 'bg-brand-soft'
                              : 'bg-surface-subtle'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-t2">
                            <button
                              type="button"
                              onClick={() =>
                                setQuarterFilter((prev) =>
                                  prev === bucket.key ? 'all' : bucket.key
                                )
                              }
                              title={
                                quarterFilter === bucket.key
                                  ? '전체 분기 보기'
                                  : `${bucket.fullLabel}만 집중 보기`
                              }
                              className="flex min-w-0 items-center gap-t1 text-left transition hover:opacity-75"
                            >
                              <h3 className="shrink-0 whitespace-nowrap text-[15px] font-extrabold tracking-tight text-ink-primary">
                                {bucket.fullLabel}
                              </h3>
                              {bucket.isCurrentQuarter && (
                                <span className="whitespace-nowrap rounded-full bg-brand-primary px-2 py-0.5 text-[10.5px] font-bold text-white">
                                  현재
                                </span>
                              )}
                            </button>
                            {canEditPlan && (
                              <button
                                type="button"
                                onClick={() => openCreatePlanModal(bucket.quarter)}
                                title={`${bucket.fullLabel} 행사 추가`}
                                aria-label={`${bucket.fullLabel} 행사 추가`}
                                className="ui-target-btn flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white text-ink-muted ring-1 ring-line transition hover:text-brand-primary hover:ring-brand-primary"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          <div className="mt-t2 flex items-center gap-t2 whitespace-nowrap text-[11.5px] font-semibold tabular-nums">
                            <span className="text-ink-secondary">
                              행사 {bucket.items.length}건
                            </span>
                            {bucket.missingCount > 0 && (
                              <span className="rounded-full bg-[#FFEBEE] px-2 py-0.5 text-[10.5px] font-bold text-[#C81E2B]">
                                담당 필요 {bucket.missingCount}
                              </span>
                            )}
                            {bucket.recruitingCount > 0 && (
                              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10.5px] font-bold text-brand-primary">
                                모집 {bucket.recruitingCount}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 분기 컬럼 본문 (무헤어라인 월→행사명→날짜→담당자) */}
                        <div className="flex-1 space-y-t4 p-t3">
                          {bucket.monthGroups.length === 0 ? (
                            canEditPlan ? (
                              <button
                                type="button"
                                onClick={() => openCreatePlanModal(bucket.quarter)}
                                className="flex h-28 w-full flex-col items-center justify-center gap-t1 rounded-2xl bg-surface-subtle px-3 text-center text-[12px] font-semibold text-ink-muted transition hover:bg-brand-soft hover:text-brand-primary"
                              >
                                <Plus className="h-4 w-4 shrink-0" />
                                <span className="whitespace-nowrap">
                                  {bucket.fullLabel} 행사 추가
                                </span>
                              </button>
                            ) : (
                              <div className="flex h-28 items-center justify-center rounded-2xl bg-surface-subtle px-3 text-center text-[12px] text-ink-subtle">
                                일정 없음
                              </div>
                            )
                          ) : (
                            bucket.monthGroups.map((mg) => (
                              <div key={mg.month} className="space-y-t2">
                                {/* L1: 월 (헤어라인 없이 순수 타이포 앵커) */}
                                <h4 className="px-1 text-[14.5px] font-extrabold tracking-tight text-ink-primary tabular-nums">
                                  {mg.monthLabel}
                                </h4>

                                <div
                                  className={
                                    isFocusedSingle
                                      ? 'grid grid-cols-1 gap-t3 @min-[680px]/main:grid-cols-2'
                                      : 'space-y-t2'
                                  }
                                >
                                  {mg.events.map((evt) => {
                                    const eventColor = getEventColorToken(evt);
                                    const pal = COLOR_PALETTE[eventColor];
                                    const isDone = evt.status === 'COMPLETED';
                                    const ownerInfo = getEventOwnerChipNames(
                                      snapshot,
                                      activeTerm.id,
                                      evt
                                    );

                                    return (
                                      <article
                                        key={evt.id}
                                        className={`@container/ecard rounded-2xl p-t3 shadow-tile transition-shadow duration-150 ${
                                          isDone
                                            ? 'bg-white hover:shadow-card'
                                            : 'bg-white hover:shadow-card'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => onSelectEvent(evt.id)}
                                          className="group block w-full text-left"
                                        >
                                          {/* L2: 행사명 (최상단 1행 — 1탭 즉시 상세 진입) */}
                                          <div className="flex items-start justify-between gap-t2">
                                            <div className="flex min-w-0 flex-1 items-start gap-t2">
                                              {isDone ? (
                                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                                              ) : (
                                                <span
                                                  aria-hidden="true"
                                                  className="mt-t2 h-2 w-2 shrink-0 rounded-full"
                                                  style={{ backgroundColor: pal.dot }}
                                                />
                                              )}
                                              <h5
                                                className={`text-ko-wrap min-w-0 flex-1 text-[14px] font-bold leading-snug tracking-tight transition-colors group-hover:text-brand-primary ${
                                                  isDone
                                                    ? 'text-ink-muted'
                                                    : 'text-ink-primary'
                                                }`}
                                              >
                                                {evt.title}
                                              </h5>
                                            </div>
                                            <ChevronRight
                                              aria-hidden="true"
                                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-brand-primary"
                                            />
                                          </div>

                                          {/* L3: 날짜 (월 중복 생략 + 예정 행사 D-Day) */}
                                          <div className="mt-t1 flex items-center justify-between gap-t2 pl-4 text-[12px] font-medium text-ink-muted tabular-nums">
                                            <span className="truncate">
                                              {formatDateRangeInMonth(
                                                evt.startDate,
                                                evt.endDate
                                              )}
                                            </span>
                                            {!isDone && (
                                              <span className="shrink-0 whitespace-nowrap font-semibold text-brand-primary">
                                                {formatDDayLabel(evt.startDate, today)}
                                              </span>
                                            )}
                                          </div>
                                        </button>

                                        {/* L4: 담당자 (2+겹침 '외 n인' 네임칩 + 1탭 추가, 카드 클릭과 분리) */}
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className="mt-t2 flex flex-wrap items-center justify-between gap-t2 pl-4"
                                        >
                                          {renderEventAssigneeControl(
                                            evt,
                                            ownerInfo,
                                            'white'
                                          )}
                                          {renderEventRecruitToggle(evt)}
                                        </div>
                                      </article>
                                    );
                                  })}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>
              ) : (
                /* ========================================================== */
                /* 풀 뷰(>=680px) 보조: 분기 구분선 + Sticky 1열 상세 표      */
                /* (총 최소폭 866px <= 984px — 1280/1440px 가로 스크롤 0px)   */
                /* ========================================================== */
                <section className="hidden overflow-hidden rounded-3xl bg-white shadow-card @min-[680px]/main:block">
                  <div className="matrix-table-wrapper scrollable-panel" tabIndex={0}>
                    <table className="matrix-table text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-line bg-surface-subtle text-[11.5px] font-bold text-ink-secondary">
                          <th className="w-[56px] border-b border-line bg-surface-subtle px-3 py-3 text-center whitespace-nowrap">
                            월
                          </th>
                          <th className="min-w-[210px] border-b border-line bg-surface-subtle px-2.5 py-3">
                            행사명
                          </th>
                          <th className="w-[148px] border-b border-line bg-surface-subtle px-2.5 py-3 whitespace-nowrap">
                            날짜
                          </th>
                          <th className="min-w-[180px] border-b border-line bg-surface-subtle px-2.5 py-3">
                            담당자
                          </th>
                          <th className="w-[126px] border-b border-line bg-surface-subtle px-2.5 py-3 whitespace-nowrap">
                            예산
                          </th>
                          <th className="w-[88px] border-b border-line bg-surface-subtle px-3 py-3 text-right whitespace-nowrap">
                            관리
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-surface-canvas">
                        {visibleQuarters
                          .filter((b) => b.items.length > 0)
                          .map((bucket) => (
                            <React.Fragment key={bucket.key}>
                              <tr className="bg-surface-subtle">
                                <td
                                  colSpan={6}
                                  className="px-3.5 py-2 text-[12px] font-extrabold text-ink-primary"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-t2">
                                    <div className="flex flex-wrap items-center gap-t2">
                                      <span className="whitespace-nowrap">
                                        {bucket.fullLabel}
                                      </span>
                                      <span className="whitespace-nowrap font-semibold text-ink-muted tabular-nums">
                                        {bucket.items.length}건 · 확정 {bucket.assignedCount}
                                        {bucket.missingCount > 0
                                          ? ` · 담당 필요 ${bucket.missingCount}`
                                          : ''}
                                      </span>
                                    </div>
                                    <span className="whitespace-nowrap font-bold text-brand-primary tabular-nums">
                                      소계 {formatKrw(bucket.budgetKrw)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                              {bucket.items.map((evt) => {
                                const q = getQuarterInfo(evt.startDate);
                                const eventColor = getEventColorToken(evt);
                                const pal = COLOR_PALETTE[eventColor];
                                const ownerInfo = getEventOwnerChipNames(
                                  snapshot,
                                  activeTerm.id,
                                  evt
                                );

                                return (
                                  <tr
                                    key={evt.id}
                                    className="align-top transition hover:bg-surface-subtle"
                                  >
                                    {/* L1: 월 */}
                                    <th
                                      scope="row"
                                      className="px-3 py-3 text-center font-extrabold whitespace-nowrap"
                                    >
                                      <div className="text-[13px] font-extrabold text-ink-primary tabular-nums">
                                        {q.monthLabel}
                                      </div>
                                    </th>

                                    {/* L2: 행사명 */}
                                    <td className="px-2.5 py-3">
                                      <button
                                        type="button"
                                        onClick={() => onSelectEvent(evt.id)}
                                        className="group inline-flex items-start gap-t2 text-left"
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="mt-t2 h-2 w-2 shrink-0 rounded-full"
                                          style={{ backgroundColor: pal.dot }}
                                        />
                                        <span className="text-ko-wrap text-[13.5px] font-bold leading-snug text-ink-primary group-hover:text-brand-primary">
                                          {evt.title}
                                        </span>
                                      </button>
                                      {(evt.planMeta?.purpose || evt.description) && (
                                        <p className="text-ko-wrap mt-t1 pl-4 text-[12px] leading-relaxed text-ink-muted">
                                          {evt.planMeta?.purpose || evt.description}
                                        </p>
                                      )}
                                    </td>

                                    {/* L3: 날짜 (+ 장소) */}
                                    <td className="px-2.5 py-3">
                                      <div className="whitespace-nowrap text-[12.5px] font-semibold text-ink-secondary tabular-nums">
                                        {formatDateRangeInMonth(
                                          evt.startDate,
                                          evt.endDate
                                        )}
                                      </div>
                                      {evt.location && (
                                        <div className="text-ko-wrap mt-0.5 line-clamp-2 text-[11.5px] text-ink-muted">
                                          {evt.location}
                                        </div>
                                      )}
                                      <div className="mt-0.5 whitespace-nowrap text-[11px] font-semibold text-ink-subtle tabular-nums">
                                        {formatDDayLabel(evt.startDate, today)}
                                      </div>
                                    </td>

                                    {/* L4: 담당자 (2+겹침 '외 n인' 네임칩 + 1탭 추가) */}
                                    <td className="px-2.5 py-3">
                                      <div className="flex flex-col items-start gap-t1">
                                        {renderEventAssigneeControl(
                                          evt,
                                          ownerInfo,
                                          'white'
                                        )}
                                        {renderEventRecruitToggle(evt)}
                                      </div>
                                    </td>

                                    {/* 예산 (상세 표 전용 노출) */}
                                    <td className="px-2.5 py-3">
                                      <div className="whitespace-nowrap text-[12.5px] font-bold text-ink-primary tabular-nums">
                                        {formatKrw(evt.planMeta?.estimatedBudgetKrw)}
                                      </div>
                                      {evt.planMeta?.expectedHeadcount ? (
                                        <div className="mt-0.5 whitespace-nowrap text-[11.5px] text-ink-muted tabular-nums">
                                          약 {evt.planMeta.expectedHeadcount}명
                                        </div>
                                      ) : null}
                                    </td>

                                    <td className="px-3 py-3 text-right whitespace-nowrap">
                                      <div className="flex flex-col items-end gap-t2">
                                        {canEditPlan && (
                                          <button
                                            type="button"
                                            onClick={() => openEditPlanModal(evt)}
                                            className="whitespace-nowrap rounded-lg bg-surface-canvas px-2.5 py-1 text-[11.5px] font-semibold text-ink-secondary transition hover:bg-line"
                                          >
                                            계획 수정
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => onSelectEvent(evt.id)}
                                          className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11.5px] font-semibold text-brand-primary hover:underline"
                                        >
                                          <span>상세</span>
                                          <ArrowUpRight className="h-3 w-3 shrink-0" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </React.Fragment>
                          ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-line bg-surface-subtle text-[12px] font-bold text-ink-primary">
                          <td colSpan={4} className="px-3.5 py-3 tabular-nums">
                            합계 · {filteredStats.totalEvents}건 (담당 확정{' '}
                            {filteredStats.assignedCount}건
                            {filteredStats.missingLeadCount > 0
                              ? ` · 담당 필요 ${filteredStats.missingLeadCount}건`
                              : ''}
                            )
                          </td>
                          <td className="px-2.5 py-3 tabular-nums whitespace-nowrap">
                            <div className="text-brand-primary">
                              {formatKrw(filteredStats.totalBudgetKrw)}
                            </div>
                            {filteredStats.totalHeadcount > 0 && (
                              <div className="text-[11px] font-medium text-ink-muted">
                                총 {filteredStats.totalHeadcount.toLocaleString('ko-KR')}명
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={onOpenRoster}
                              className="inline-flex items-center gap-t1 whitespace-nowrap text-[12px] font-semibold text-brand-primary hover:underline"
                            >
                              <Users className="h-3.5 w-3.5 shrink-0" />
                              <span>TF 관리</span>
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                            </button>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </>
      )}

      {/* 1. 자동 서식화 미리보기 · 내보내기 모달 */}
      <TdsModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="연간계획안 내보내기"
        contextMeta={
          <>
            <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
              {activeTerm.name}
            </span>
            <span className="whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
              {exportTargetEvents.length}건
            </span>
          </>
        }
        wide
      >
        <div className="space-y-t4">
          {hasActiveFilters && (
            <div
              role="group"
              aria-label="출력 대상 범위"
              className="grid grid-cols-2 gap-t1 rounded-2xl bg-surface-canvas p-1"
            >
              <button
                type="button"
                onClick={() => setExportFilteredOnly(false)}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] font-bold tabular-nums transition ${
                  !exportFilteredOnly
                    ? 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                전체 {termEvents.length}건
              </button>
              <button
                type="button"
                onClick={() => setExportFilteredOnly(true)}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] font-bold tabular-nums transition ${
                  exportFilteredOnly
                    ? 'bg-white text-brand-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                필터 적용 {filteredEvents.length}건
              </button>
            </div>
          )}

          {/* 출력 서식 4종 반응형 탭 */}
          <ResponsiveTabStrip
            variant="underline"
            equalWidth
            value={exportTab}
            onChange={setExportTab}
            ariaLabel="출력 서식 선택"
            items={[
              { id: 'print', label: 'A4 인쇄·PDF', shortLabel: 'A4·PDF' },
              { id: 'kakao', label: '카톡·주보', shortLabel: '카톡' },
              { id: 'markdown', label: '노션·표', shortLabel: '노션' },
              { id: 'csv', label: '엑셀 CSV', shortLabel: 'CSV' },
            ]}
          />

          {exportTab === 'print' && (
            <div className="space-y-t4">
              <div className="rounded-2xl bg-surface-subtle p-t3 shadow-tile">
                <div className="flex flex-wrap items-start justify-between gap-t3 border-b border-line pb-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold text-brand-primary">
                      A4 가로 공문서
                    </p>
                    <h3 className="text-ko-wrap mt-0.5 text-[16px] font-extrabold text-ink-primary">
                      {activeTerm.name} 연간 행사 계획안
                    </h3>
                    {activeTerm.themeTitle && (
                      <p className="text-ko-wrap mt-0.5 text-[12px] text-ink-secondary">
                        {activeTerm.themeTitle}
                      </p>
                    )}
                  </div>
                  <div className="grid shrink-0 grid-cols-3 divide-x divide-line-strong rounded-lg border border-line-strong bg-white text-center text-[10.5px] text-ink-muted">
                    <div className="px-2.5 py-1 whitespace-nowrap">
                      <div className="font-semibold">작성</div>
                      <div className="h-5" />
                    </div>
                    <div className="px-2.5 py-1 whitespace-nowrap">
                      <div className="font-semibold">회장</div>
                      <div className="h-5" />
                    </div>
                    <div className="px-2.5 py-1 whitespace-nowrap">
                      <div className="font-semibold">교역자</div>
                      <div className="h-5" />
                    </div>
                  </div>
                </div>

                <div className="mt-t3 flex flex-wrap items-center justify-between gap-t2">
                  <div className="flex flex-wrap items-center gap-t2 text-[11px] font-semibold text-ink-secondary">
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-line">
                      결재란
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-line">
                      표어·목표
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-line">
                      분기 일정표
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-line">
                      연동 태그
                    </span>
                    {termRotations.length > 0 && (
                      <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 tabular-nums ring-1 ring-line">
                        순번표 {termRotations.length}종
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-[12px] font-bold text-ink-primary tabular-nums">
                    {exportTargetEvents.length}건 ·{' '}
                    {formatKrw(
                      exportTargetEvents.reduce(
                        (s, e) => s + (e.planMeta?.estimatedBudgetKrw || 0),
                        0
                      )
                    )}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-t2 @min-[420px]:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    const opened = openPrintableAnnualPlan(
                      snapshot,
                      activeTerm,
                      exportTargetEvents
                    );
                    onToast(
                      opened
                        ? 'A4 인쇄/PDF 미리보기 창을 열었습니다.'
                        : '팝업이 차단되어 A4 HTML 문서로 저장했습니다.'
                    );
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-t2 whitespace-nowrap rounded-2xl bg-brand-primary px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover"
                >
                  <Printer className="h-4 w-4 shrink-0" />
                  <span>A4 인쇄 / PDF 저장</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadAnnualPlanHtml(snapshot, activeTerm, exportTargetEvents);
                    onToast('A4 공문서 HTML 파일을 다운로드했습니다.');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-t2 whitespace-nowrap rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-bold text-ink-primary transition hover:bg-surface-subtle"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  <span>HTML 문서 다운로드</span>
                </button>
              </div>
            </div>
          )}

          {exportTab === 'kakao' && (
            <div className="space-y-t3">
              <pre className="scrollable-panel max-h-72 overflow-auto rounded-2xl bg-surface-subtle p-t3 shadow-tile text-[12px] leading-relaxed whitespace-pre-wrap text-ink-primary">
                {kakaoPreview}
              </pre>
              <button
                type="button"
                onClick={() => void handleCopyText(kakaoPreview, '카톡·주보 공지용')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-t2 whitespace-nowrap rounded-2xl bg-brand-primary px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>카톡 · 주보 서식 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'markdown' && (
            <div className="space-y-t3">
              <pre className="scrollable-panel max-h-72 overflow-auto rounded-2xl bg-surface-subtle p-t3 shadow-tile font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-primary">
                {markdownPreview}
              </pre>
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(markdownPreview, '노션·회의록 마크다운')
                }
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-t2 whitespace-nowrap rounded-2xl bg-ink-primary px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-ink-secondary"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>노션 · 마크다운 표 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'csv' && (
            <div className="space-y-t4">
              <div className="overflow-hidden rounded-2xl bg-surface-subtle shadow-tile">
                <div className="flex flex-wrap items-center justify-between gap-t2 border-b border-line px-3.5 py-2.5 text-[11.5px] font-semibold text-ink-secondary">
                  <span className="whitespace-nowrap">엑셀 · 구글시트 호환</span>
                  <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-ink-primary tabular-nums ring-1 ring-line">
                    16개 열 · {exportTargetEvents.length}행
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[11.5px]">
                    <thead>
                      <tr className="border-b border-line bg-white text-ink-subtle">
                        <th className="px-3 py-2 whitespace-nowrap">일정</th>
                        <th className="px-3 py-2 whitespace-nowrap">행사명</th>
                        <th className="px-3 py-2 whitespace-nowrap">분류</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">예산</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-canvas bg-white/70">
                      {exportTargetEvents.slice(0, 3).map((evt) => {
                        const catMeta =
                          EVENT_CATEGORY_META[evt.planMeta?.category || 'ETC'] ||
                          EVENT_CATEGORY_META.ETC;
                        return (
                          <tr key={evt.id}>
                            <td className="px-3 py-2 whitespace-nowrap text-ink-muted tabular-nums">
                              {formatDateRangeShort(evt.startDate, evt.endDate)}
                            </td>
                            <td className="px-3 py-2 font-semibold text-ink-primary">
                              {evt.title}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-ink-secondary">
                              {catMeta.label}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap font-semibold text-ink-primary tabular-nums">
                              {formatBudgetCompact(evt.planMeta?.estimatedBudgetKrw)}
                            </td>
                          </tr>
                        );
                      })}
                      {exportTargetEvents.length > 3 && (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-3 py-1.5 text-center text-[11px] font-medium text-ink-subtle tabular-nums"
                          >
                            외 {exportTargetEvents.length - 3}건 포함
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadAnnualPlanCsv(snapshot, activeTerm, exportTargetEvents);
                  onToast('엑셀 호환 CSV 파일을 다운로드했습니다.');
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-t2 whitespace-nowrap rounded-2xl bg-[#00A870] px-4 py-2.5 text-[13.5px] font-bold text-white tabular-nums transition hover:bg-[#008C5D]"
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0" />
                <span>CSV 다운로드 ({exportTargetEvents.length}건)</span>
              </button>
            </div>
          )}
        </div>
      </TdsModal>

      {/* 2. 회기 표어 · 연간 목표 편집 모달 */}
      <TdsModal
        open={termHeaderOpen}
        onClose={() => setTermHeaderOpen(false)}
        title="표어 · 목표 편집"
        contextMeta={
          <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
            {activeTerm.name}
          </span>
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form="annual-term-header-form"
                className="min-h-[44px] w-full rounded-2xl bg-ink-primary px-4 py-3 text-[14px] font-bold text-white transition hover:bg-ink-secondary"
              >
                표어 · 목표 저장
              </button>
            }
          />
        }
      >
        <form
          id="annual-term-header-form"
          onSubmit={(e) => {
            e.preventDefault();
            onUpdateTermHeader(activeTerm.id, {
              themeTitle: draftTheme.trim(),
              annualGoal: draftGoal.trim(),
              planAuthorLabel: draftAuthor.trim(),
            });
            setTermHeaderOpen(false);
          }}
          className="space-y-t4"
        >
          <div className="min-w-0">
            <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              회기 표어 / 주제 말씀
            </label>
            <input
              type="text"
              value={draftTheme}
              onChange={(e) => setDraftTheme(e.target.value)}
              placeholder="예: 복음으로 하나 되어 함께 세워가는 청년 공동체"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-semibold outline-none focus:border-brand-primary focus:bg-white"
            />
          </div>
          <div className="min-w-0">
            <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              연간 핵심 사역 목표
            </label>
            <textarea
              rows={3}
              value={draftGoal}
              onChange={(e) => setDraftGoal(e.target.value)}
              placeholder="연간 사역 목표를 입력해 주세요."
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[13px] outline-none focus:border-brand-primary focus:bg-white"
            />
          </div>
          <div className="min-w-0">
            <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              작성 부서 / 작성자 표기
            </label>
            <input
              type="text"
              value={draftAuthor}
              onChange={(e) => setDraftAuthor(e.target.value)}
              placeholder="예: 등주교회 청년부 임원단"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[13px] outline-none focus:border-brand-primary focus:bg-white"
            />
          </div>
        </form>
      </TdsModal>

      {/* 3. 행사 연간계획 추가 / 편집 모달 */}
      <TdsModal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title={editingEvent ? '행사 연간계획 편집' : '새 행사 추가'}
        contextMeta={
          <>
            <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
              {activeTerm.name}
            </span>
            <RolePill
              label={EVENT_CATEGORY_META[fCategory].label}
              colorToken={EVENT_CATEGORY_META[fCategory].colorToken}
              prefixDot
            />
          </>
        }
        wide
        footer={
          <ModalActionBar
            secondary={
              editingEvent ? (
                <div className="flex flex-wrap items-center gap-t2">
                  {canEditPlan && onDeleteEvent && (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmOpen(true)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-t1 rounded-2xl border border-[#FFD6D9] bg-[#FFF5F6] px-3.5 py-2.5 text-[13.5px] font-semibold text-[#C81E2B] transition hover:bg-[#FFEBEE]"
                    >
                      <Trash2 className="h-4 w-4 shrink-0" />
                      <span>삭제</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEventModalOpen(false);
                      onSelectEvent(editingEvent.id);
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-t1 rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink-secondary transition hover:bg-surface-subtle"
                  >
                    <span>행사 상세</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              ) : undefined
            }
            primary={
              <button
                type="submit"
                form="annual-event-form"
                className="min-h-[44px] rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                {editingEvent
                  ? fPushEnabled
                    ? '저장 후 변경 푸시'
                    : '저장하기'
                  : '행사 등록하기'}
              </button>
            }
          />
        }
      >
        <form id="annual-event-form" onSubmit={handleSaveEventPlan} className="space-y-t4">
          <div className="grid grid-cols-1 gap-t3 @min-[420px]:grid-cols-[minmax(0,1fr)_9.5rem]">
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                행사 이름
              </label>
              <input
                type="text"
                required
                value={fTitle}
                onChange={(e) => setFTitle(e.target.value)}
                placeholder="예: 여름 수련회 / 상반기 정기 총회"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-bold outline-none focus:border-brand-primary focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                행사 분류
              </label>
              <select
                value={fCategory}
                onChange={(e) => setFCategory(e.target.value as EventCategory)}
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[13px] font-semibold"
              >
                {EVENT_CATEGORY_LIST.map((cat) => (
                  <option key={cat} value={cat}>
                    {EVENT_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-t3 @min-[420px]:grid-cols-2 @min-[580px]:grid-cols-[minmax(9.5rem,1fr)_minmax(9.5rem,1fr)_minmax(0,1.1fr)]">
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                시작일 (D-Day)
              </label>
              <input
                type="date"
                required
                value={fStartDate}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setFStartDate(nextStart);
                  if (
                    isValidIsoDate(nextStart) &&
                    (!isValidIsoDate(fEndDate) || compareIsoDates(fEndDate, nextStart) < 0)
                  ) {
                    setFEndDate(nextStart);
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                종료일
              </label>
              <input
                type="date"
                required
                value={fEndDate}
                onChange={(e) => setFEndDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
            <div className="min-w-0 @min-[420px]:col-span-2 @min-[580px]:col-span-1">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                장소
              </label>
              <input
                type="text"
                value={fLocation}
                onChange={(e) => setFLocation(e.target.value)}
                placeholder="예: 본당 3층 / 수양관"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <EventPrepPostFields
            startDate={fStartDate}
            endDate={fEndDate}
            prepLeadDays={fPrepDays}
            postSettleDays={fPostDays}
            onChangePrepDays={setFPrepDays}
            onChangePostDays={setFPostDays}
          />

          <div className="grid grid-cols-1 gap-t3 @min-[420px]:grid-cols-3">
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                참여 대상
              </label>
              <input
                type="text"
                value={fTargetAudience}
                onChange={(e) => setFTargetAudience(e.target.value)}
                placeholder="예: 청년부 전체"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px]"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                예상 인원 (명)
              </label>
              <input
                type="number"
                min={0}
                value={fHeadcount}
                onChange={(e) => setFHeadcount(e.target.value)}
                placeholder="예: 80"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                예상 예산 (원)
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                value={fBudget}
                onChange={(e) => setFBudget(e.target.value)}
                placeholder="예: 1200000"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] tabular-nums"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              행사 목적 및 주요 내용
            </label>
            <textarea
              rows={2}
              value={fPurpose}
              onChange={(e) => setFPurpose(e.target.value)}
              placeholder="핵심 목적과 주요 프로그램 구성"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[13px] outline-none focus:border-brand-primary focus:bg-white"
            />
          </div>

          {/* 담당자 배정 */}
          {!editingEvent ? (
            <div className="space-y-t2">
              <label className="block text-[12px] font-semibold text-ink-muted">
                담당자 배정 (선택)
              </label>
              <MemberMultiSelectPicker
                snapshot={snapshot}
                activeTerm={activeTerm}
                selectedMemberIds={fInitialAssigneeIds}
                onChangeSelectedIds={setFInitialAssigneeIds}
                compact
                showPushBadge={false}
                searchLabel="행사 담당자 검색"
              />
            </div>
          ) : (
            onAssignTf &&
            onRemoveTf && (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-surface-subtle px-3.5 py-3 shadow-tile">
                <div className="min-w-0 flex-1 space-y-t1">
                  <span className="block text-[12px] font-semibold text-ink-muted">
                    행사 담당자
                  </span>
                  <ExpandableMemberChips
                    names={
                      getEventOwnerChipNames(
                        snapshot,
                        activeTerm.id,
                        editingEvent
                      ).names
                    }
                    emptyText="미배정"
                    size="xs"
                    surface="white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setAssigneeModalEventId(editingEvent.id)}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary touch-manipulation transition hover:bg-brand-border"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>담당자 추가 · 편집</span>
                </button>
              </div>
            )
          )}

          {/* 플레이북 템플릿 · TF 자원 모집 설정 */}
          <div className="space-y-t3 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
            {!editingEvent && (
              <div className="min-w-0">
                <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                  플레이북 템플릿 (선택)
                </label>
                <select
                  value={fTemplateId}
                  onChange={(e) => setFTemplateId(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-semibold"
                >
                  <option value="">빈 행사로 시작</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.tasks.length}건)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <TdsSwitch
              checked={fRecruitTf}
              onChange={setFRecruitTf}
              label="TF 자원 모집 열기"
            />

            {(fRecruitTf || fCapacity.trim() !== '' || fSuggestedRolesText.trim() !== '') && (
              <div className="grid grid-cols-1 gap-t3 border-t border-surface-recessed pt-3 @min-[440px]:grid-cols-[8.5rem_minmax(0,1fr)]">
                <div className="min-w-0">
                  <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                    권장 인원 (선택)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={fCapacity}
                    onChange={(e) => setFCapacity(e.target.value)}
                    placeholder="예: 4"
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] tabular-nums"
                  />
                </div>
                <div className="min-w-0">
                  <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                    추천 모집 역할 칩 (쉼표 구분)
                  </label>
                  <input
                    type="text"
                    value={fSuggestedRolesText}
                    onChange={(e) => setFSuggestedRolesText(e.target.value)}
                    placeholder="예: TF장, 예배·찬양, 차량·음향, 디자인·홍보"
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[12.5px]"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-t3 @min-[440px]:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                비고 (선택)
              </label>
              <input
                type="text"
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="예: 우천 시 실내 대체, 교역자 확인 필요"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px]"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                추가 태그 (선택)
              </label>
              <input
                type="text"
                value={fCustomTagsText}
                onChange={(e) => setFCustomTagsText(e.target.value)}
                placeholder="쉼표로 구분 (예: 연합집회, 외부강사)"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* 실시간 연동 태그 미리보기 */}
          <div className="rounded-2xl bg-surface-subtle px-3.5 py-3">
            <p className="text-[11.5px] font-semibold text-ink-muted">적용될 태그</p>
            <div className="mt-t2 flex flex-wrap gap-t1">
              {previewModalTags.map((tag) => renderTagPill(tag, false))}
            </div>
          </div>

          {editingEvent && (
            <>
              {editingEventLinkCounts.linked > 0 && (
                <TdsSwitch
                  checked={fCascadeDates}
                  onChange={setFCascadeDates}
                  label="연동된 업무 마감일 함께 이동"
                  meta={
                    fStartDate && fStartDate !== editingEvent.startDate ? (
                      <>
                        <span className="whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
                          연동 {editingEventLinkCounts.linked}건
                        </span>
                        {editingEventLinkCounts.independent > 0 && (
                          <span className="whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
                            독립 {editingEventLinkCounts.independent}건
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                        연동 {editingEventLinkCounts.linked}건
                      </span>
                    )
                  }
                />
              )}
              <ChangePushComposer
                snapshot={snapshot}
                termId={activeTerm.id}
                activeTerm={activeTerm}
                eventId={editingEvent.id}
                currentMemberId={currentMember.id}
                enabled={fPushEnabled}
                onChangeEnabled={setFPushEnabled}
                targetMode={fPushTargetMode}
                onChangeTargetMode={setFPushTargetMode}
                selectedGroups={fPushGroups}
                onChangeGroups={setFPushGroups}
                selectedMemberIds={fPushMemberIds}
                onChangeMemberIds={setFPushMemberIds}
                message={fPushMessage}
                onChangeMessage={setFPushMessage}
                autoSummary={summarizeEventChanges(editingEvent, {
                  ...editingEvent,
                  title: fTitle.trim() || editingEvent.title,
                  location: fLocation.trim(),
                  startDate: fStartDate,
                  endDate:
                    compareIsoDates(fEndDate, fStartDate) < 0 ? fStartDate : fEndDate,
                  prepLeadDays: fPrepDays,
                  postSettleDays: fPostDays,
                  planMeta: {
                    ...editingEvent.planMeta,
                    category: fCategory,
                    purpose: fPurpose.trim(),
                    targetAudience: fTargetAudience.trim() || '청년부 전체',
                    estimatedBudgetKrw:
                      Number(fBudget.replace(/[^\d]/g, '')) || undefined,
                    notes: fNotes.trim() || undefined,
                  },
                })}
              />
            </>
          )}
        </form>
      </TdsModal>

      {/* 4. 통합 행사 필터 시트 (분기 · 운영 방식 · 태그) */}
      <TdsModal
        open={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        title="행사 필터"
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={resetAllFilters}
                className="min-h-[44px] whitespace-nowrap rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink-secondary transition hover:bg-surface-subtle"
              >
                초기화
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setFilterModalOpen(false)}
                className="min-h-[44px] whitespace-nowrap rounded-2xl bg-ink-primary px-5 py-2.5 text-[14px] font-bold text-white tabular-nums transition hover:bg-ink-secondary"
              >
                적용 ({filteredEvents.length}건)
              </button>
            }
          />
        }
      >
        <div className="space-y-t4">
          {/* 배정 · 모집 상태 */}
          <div className="space-y-t2">
            <p className="text-[12px] font-semibold text-ink-subtle">배정 · 모집 상태</p>
            <div className="flex flex-wrap gap-t2">
              {(
                [
                  ['all', '전체'],
                  ['missing_lead', '담당 필요'],
                  ['recruiting', 'TF 모집 중'],
                ] as const
              ).map(([key, label]) => {
                const active = staffingFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStaffingFilter(key)}
                    className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-ink-primary text-white'
                        : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 분기 */}
          <div className="space-y-t2">
            <p className="text-[12px] font-semibold text-ink-subtle">분기</p>
            <div className="flex flex-wrap gap-t2">
              <button
                type="button"
                aria-pressed={quarterFilter === 'all'}
                onClick={() => setQuarterFilter('all')}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  quarterFilter === 'all'
                    ? 'bg-ink-primary text-white'
                    : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                }`}
              >
                전체
              </button>
              {quarterlyBuckets.map((bucket) => {
                const active = quarterFilter === bucket.key;
                const multiYear =
                  new Set(quarterlyBuckets.map((b) => b.year)).size > 1;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setQuarterFilter((prev) =>
                        prev === bucket.key ? 'all' : bucket.key
                      )
                    }
                    className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-ink-primary text-white'
                        : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                    }`}
                  >
                    <span>
                      {multiYear
                        ? `${String(bucket.year).slice(-2)}.${bucket.shortLabel}`
                        : bucket.shortLabel}
                    </span>
                    {bucket.isCurrentQuarter && (
                      <span
                        aria-label="현재 분기"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          active ? 'bg-[#60A5FA]' : 'bg-brand-primary'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 태그 */}
          {tagCloud.length > 0 && (
            <div className="space-y-t2">
              <p className="text-[12px] font-semibold text-ink-subtle">태그</p>
              <div className="flex flex-wrap gap-t2">
                {tagCloud
                  .slice(0, 20)
                  .map((tag) => {
                  const active = selectedTag === tag.plainText;
                  return (
                    <button
                      key={tag.plainText}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setSelectedTag((prev) =>
                          prev === tag.plainText ? null : tag.plainText
                        )
                      }
                      className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                        active
                          ? 'bg-ink-primary text-white'
                          : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                      }`}
                    >
                      <span>{tag.label}</span>
                      {tag.count > 1 && (
                        <span
                          className={`tabular-nums ${
                            active ? 'text-white/75' : 'text-ink-subtle'
                          }`}
                        >
                          {tag.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </TdsModal>

      {/* 5. 행사 담당자 1탭 배정 모달 */}
      <EventAssigneesModal
        open={Boolean(assigneeModalEvent)}
        event={assigneeModalEvent}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        canManage={assigneeModalCanManage}
        onAssignTf={onAssignTf}
        onRemoveTf={onRemoveTf}
        onClose={() => setAssigneeModalEventId(null)}
      />

      {/* 6. 행사 삭제 확인 모달 */}
      <EventDeleteConfirmModal
        open={deleteConfirmOpen}
        snapshot={snapshot}
        event={editingEvent}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={(eventId) => {
          setDeleteConfirmOpen(false);
          setEventModalOpen(false);
          setEditingEvent(null);
          onDeleteEvent?.(eventId);
        }}
      />
    </div>
  );
};
