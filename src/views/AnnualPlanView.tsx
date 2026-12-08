import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Edit3,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  MapPin,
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
  EventOperationMode,
  EventPlanMeta,
  FiscalTerm,
  MeetingNote,
  Member,
  MinistryBudgetPolicy,
  PlanUpdatePushPayload,
  PushAudienceGroup,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import {
  resolvePushAudienceMembers,
  summarizeEventChanges,
} from '../utils/audienceResolver';
import {
  getMemberEffectiveCapabilities,
  isAssignmentTfLead,
} from '../utils/permissions';
import { ROLE_TERMS } from '../constants/terminology';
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
  getEventModeColorToken,
  getEventOperationMode,
  getQuarterInfo,
  normalizeTagToken,
  OPERATION_MODE_META,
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
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import { CreateMeetingDocumentResult } from '../repositories/FileHubAdapter';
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
    operationMode: EventOperationMode;
    isRecruitingTf: boolean;
    advisoryTfCapacity?: number;
    customTfRoleSuggestions?: string[];
    planMeta: EventPlanMeta;
    templateId?: string;
    stayOnCurrentTab?: boolean;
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
  onSaveBudgetPolicy: (policy: MinistryBudgetPolicy) => void;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onOpenFinanceMode?: () => void;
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
 * 행사 담당 인원을 전역 2+겹침 '외 n인' 네임칩용 실명 배열로 변환.
 * - TF 주관: TF장 우선 → 역할 순 실명 목록
 * - 임원 주관: 담당 상임 직책 보유 실명 목록 (미배정 시 직책명 폴백)
 */
function getEventOwnerChipNames(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): { names: string[]; emptyText: string } {
  const mode = getEventOperationMode(event);
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m]));

  if (mode === 'EXEC_ONLY') {
    const roleIds = event.planMeta?.leadStandingRoleIds || [];
    const targetRoles = snapshot.standingRoles
      .filter(
        (r) =>
          r.termId === activeTermId &&
          (roleIds.length === 0 || roleIds.includes(r.id))
      )
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const seenMemberIds = new Set<string>();
    const holderNames: string[] = [];
    targetRoles.forEach((role) => {
      snapshot.memberStandingRoles
        .filter(
          (msr) => msr.termId === activeTermId && msr.standingRoleId === role.id
        )
        .forEach((msr) => {
          if (seenMemberIds.has(msr.memberId)) return;
          const member = memberMap.get(msr.memberId);
          if (member) {
            seenMemberIds.add(msr.memberId);
            holderNames.push(member.name);
          }
        });
    });

    if (holderNames.length > 0) {
      return { names: holderNames, emptyText: '임원단' };
    }
    if (roleIds.length > 0 && targetRoles.length > 0) {
      return { names: targetRoles.map((r) => r.name), emptyText: '임원단' };
    }
    return { names: [], emptyText: '임원단' };
  }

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
  onSaveBudgetPolicy,
  onSaveOrgChartBundle,
  onOpenFinanceMode,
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
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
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

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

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
  const [modeFilter, setModeFilter] = useState<'all' | EventOperationMode>('all');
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
  const [fOperationMode, setFOperationMode] = useState<EventOperationMode>('TF_LED');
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
  const [fRecruitTf, setFRecruitTf] = useState(true);
  const [fCapacity, setFCapacity] = useState<string>('4');
  const [fSuggestedRolesText, setFSuggestedRolesText] = useState<string>('');
  const [fLeadStandingIds, setFLeadStandingIds] = useState<string[]>([]);
  const [fCustomTagsText, setFCustomTagsText] = useState('');
  const [fTemplateId, setFTemplateId] = useState<string>('');
  const [fCascadeDates, setFCascadeDates] = useState(true);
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
      const mode = getEventOperationMode(evt);
      if (modeFilter !== 'all' && mode !== modeFilter) return false;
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
  }, [termEvents, modeFilter, selectedTag, searchQuery, allEventTagsMap]);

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
      const tfCount = items.filter((e) => getEventOperationMode(e) === 'TF_LED').length;
      const execCount = items.filter(
        (e) => getEventOperationMode(e) === 'EXEC_ONLY'
      ).length;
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
        tfCount,
        execCount,
        budgetKrw,
      };
    });
  }, [activeTerm.startDate, todayQuarter.year, todayQuarterKey, termEvents, preQuarterFilteredEvents]);

  const visibleQuarters = useMemo(() => {
    if (quarterFilter === 'all') return quarterlyBuckets;
    return quarterlyBuckets.filter((b) => b.key === quarterFilter);
  }, [quarterlyBuckets, quarterFilter]);

  const fullStats = useMemo(
    () => buildAnnualPlanStats(snapshot, activeTerm.id, termEvents),
    [snapshot, activeTerm.id, termEvents]
  );

  const execBudgetKrw = useMemo(
    () =>
      termEvents
        .filter((e) => getEventOperationMode(e) === 'EXEC_ONLY')
        .reduce((sum, e) => sum + (e.planMeta?.estimatedBudgetKrw || 0), 0),
    [termEvents]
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
          label: '조직도',
        },
      ] as const,
    [termEvents.length, termRotations.length, termMonthlyNotesCount]
  );

  const filteredStats = useMemo(
    () => buildAnnualPlanStats(snapshot, activeTerm.id, filteredEvents),
    [snapshot, activeTerm.id, filteredEvents]
  );

  const hasActiveFilters =
    modeFilter !== 'all' ||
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
    setFOperationMode('TF_LED');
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
    setFRecruitTf(true);
    setFCapacity('4');
    setFSuggestedRolesText('');
    setFLeadStandingIds(standingRoles.slice(0, 2).map((r) => r.id));
    setFCustomTagsText('');
    setFTemplateId(templates[0]?.id || '');
    setFCascadeDates(true);
    setEventModalOpen(true);
  };

  const openEditPlanModal = (evt: EventItem) => {
    const mode = getEventOperationMode(evt);
    setEditingEvent(evt);
    setFTitle(evt.title);
    setFCategory(evt.planMeta?.category || 'ETC');
    setFOperationMode(mode);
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
    setFRecruitTf(mode === 'TF_LED' ? evt.isRecruitingTf : false);
    setFCapacity(evt.advisoryTfCapacity ? String(evt.advisoryTfCapacity) : '');
    setFSuggestedRolesText((evt.customTfRoleSuggestions || []).join(', '));
    setFLeadStandingIds(evt.planMeta?.leadStandingRoleIds || []);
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
      colorToken: getEventModeColorToken(fOperationMode),
      startDate: fStartDate,
      endDate: fEndDate,
      operationMode: fOperationMode,
      isRecruitingTf: fOperationMode === 'TF_LED' ? fRecruitTf : false,
      advisoryTfCapacity:
        fOperationMode === 'TF_LED' && Number(fCapacity) > 0
          ? Number(fCapacity)
          : undefined,
      planMeta: {
        category: fCategory,
        purpose: fPurpose,
        targetAudience: fTargetAudience,
        customTags,
        leadStandingRoleIds: fOperationMode === 'EXEC_ONLY' ? fLeadStandingIds : undefined,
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
    fOperationMode,
    fRecruitTf,
    fCapacity,
    fCategory,
    fTargetAudience,
    fLeadStandingIds,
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
      leadStandingRoleIds:
        fOperationMode === 'EXEC_ONLY' ? fLeadStandingIds : undefined,
    };

    const derivedColor = getEventModeColorToken(fOperationMode);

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
        operationMode: fOperationMode,
        isRecruitingTf: fOperationMode === 'TF_LED' ? fRecruitTf : false,
        advisoryTfCapacity:
          fOperationMode === 'TF_LED' && parsedCapacity > 0
            ? parsedCapacity
            : undefined,
        customTfRoleSuggestions:
          fOperationMode === 'TF_LED' && customTfRoleSuggestions.length > 0
            ? customTfRoleSuggestions
            : undefined,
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

      onUpdateEvent(updatedEvent, fCascadeDates, pushPayload);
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
        operationMode: fOperationMode,
        isRecruitingTf: fOperationMode === 'TF_LED' ? fRecruitTf : false,
        advisoryTfCapacity:
          fOperationMode === 'TF_LED' && parsedCapacity > 0
            ? parsedCapacity
            : undefined,
        customTfRoleSuggestions:
          fOperationMode === 'TF_LED' && customTfRoleSuggestions.length > 0
            ? customTfRoleSuggestions
            : undefined,
        planMeta,
        templateId:
          fOperationMode === 'TF_LED' ? fTemplateId || undefined : undefined,
        stayOnCurrentTab: true,
      });
    }
    setEventModalOpen(false);
  };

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
          className="inline-flex items-center rounded-md bg-[#EEF1F5] px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-[#4E5968]"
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
            ? 'bg-[#191F28] font-semibold text-white'
            : 'bg-[#EEF1F5] text-[#4E5968] hover:bg-[#E2E7EE]'
        }`}
      >
        {tag.label}
      </button>
    );
  };

  const resetAllFilters = () => {
    setModeFilter('all');
    setQuarterFilter('all');
    setSelectedTag(null);
    setSearchQuery('');
  };

  const hideAnnualChrome =
    onlyEventsMode ||
    (simpleSectionOnly &&
      (planSection === 'meetings' || planSection === 'budget'));

  return (
    <div className="space-y-2 @min-[680px]/main:space-y-4">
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
        <section className="space-y-3 bg-white px-4 pt-3.5 pb-3.5 @min-[680px]/main:hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-semibold text-[#6B7684]">
                {activeTerm.name} · {activeTerm.planAuthorLabel || '청년부 임원단'}
              </p>
              <p className="text-ko-wrap mt-0.5 text-[15px] font-bold leading-snug text-[#191F28]">
                {activeTerm.themeTitle || '회기 연간 행사 계획안'}
              </p>
            </div>
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                aria-label="연간계획안 표어 및 목표 편집"
                className="ui-target-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F2F4F6] text-[#4E5968]"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-[#E5E8EB]/80 rounded-2xl bg-[#F7F8FA] py-2.5">
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
                전체 행사
              </p>
              <p className="mt-0.5 whitespace-nowrap text-[15px] font-bold text-[#191F28] tabular-nums">
                {fullStats.totalEvents}건
              </p>
            </div>
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
                TF · 임원
              </p>
              <p className="mt-0.5 flex items-center justify-center gap-1.5 whitespace-nowrap text-[14px] font-bold tabular-nums">
                <span className="text-[#1B64DA]">{fullStats.tfLedCount}</span>
                <span aria-hidden="true" className="text-[#D1D6DB]">
                  ·
                </span>
                <span className="text-[#6D28D9]">{fullStats.execOnlyCount}</span>
              </p>
            </div>
            <div className="min-w-0 px-2 text-center">
              <p className="whitespace-nowrap text-[11px] font-medium text-[#6B7684]">
                총 예산
              </p>
              <p className="mt-0.5 whitespace-nowrap text-[13.5px] font-bold text-[#191F28] tabular-nums">
                {formatBudgetCompact(fullStats.totalBudgetKrw)}
              </p>
            </div>
          </div>

          <div className={`grid gap-2 ${canEditPlan ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => {
                setExportTab('print');
                setExportOpen(true);
              }}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-bold text-[#191F28] transition active:bg-[#F2F4F6]"
            >
              <Printer className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
              <span>서식 · 출력</span>
            </button>
            {canEditPlan && (
              <button
                type="button"
                onClick={() => openCreatePlanModal()}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-2 text-[12.5px] font-bold text-white transition active:bg-[#1B64DA]"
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
        <section className="hidden space-y-3.5 rounded-3xl border border-[#E5E8EB] bg-white p-5 @min-[680px]/main:block">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-[min(100%,15rem)] flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA]">
                {activeTerm.name}
              </span>
              <span className="whitespace-nowrap text-[12px] font-medium text-[#8B95A1] tabular-nums">
                {activeTerm.startDate} ~ {activeTerm.endDate}
              </span>
            </div>
            <h2 className="text-ko-wrap mt-1 text-[20px] font-extrabold tracking-tight text-[#191F28]">
              {snapshot.workspace.name} 연간 행사 계획안
            </h2>
            {activeTerm.themeTitle && (
              <p className="text-ko-wrap mt-0.5 text-[13px] font-semibold text-[#4E5968]">
                {activeTerm.themeTitle}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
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
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[12.5px] font-bold text-[#191F28] transition hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
            >
              <Printer className="h-4 w-4 shrink-0 text-[#3182F6]" />
              <span>서식 · 내보내기</span>
            </button>
            {canEditPlan && (
              <button
                type="button"
                onClick={() => openCreatePlanModal()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>행사 추가</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 border-t border-[#F2F4F6] pt-3.5 @3xl/main:grid-cols-4">
          <KpiTile
            label="전체 연간 행사"
            value={`${fullStats.totalEvents}건`}
            sublabel={`TF ${fullStats.tfLedCount} · 임원 ${fullStats.execOnlyCount}`}
            tone="default"
            active={modeFilter === 'all'}
            onClick={() => setModeFilter('all')}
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
            label="TF 주관"
            value={`${fullStats.tfLedCount}건`}
            sublabel={
              fullStats.missingLeadTfCount > 0
                ? `TF장 필요 ${fullStats.missingLeadTfCount}건`
                : 'TF장 배정 완료'
            }
            tone={fullStats.missingLeadTfCount > 0 ? 'rose' : 'blue'}
            active={modeFilter === 'TF_LED'}
            onClick={() =>
              setModeFilter((prev) => (prev === 'TF_LED' ? 'all' : 'TF_LED'))
            }
          />
          <KpiTile
            label="임원 주관"
            value={`${fullStats.execOnlyCount}건`}
            sublabel={
              execBudgetKrw > 0
                ? `예산 ${formatBudgetCompact(execBudgetKrw)}`
                : `전체의 ${
                    fullStats.totalEvents > 0
                      ? Math.round((fullStats.execOnlyCount / fullStats.totalEvents) * 100)
                      : 0
                  }%`
            }
            tone="violet"
            active={modeFilter === 'EXEC_ONLY'}
            onClick={() =>
              setModeFilter((prev) => (prev === 'EXEC_ONLY' ? 'all' : 'EXEC_ONLY'))
            }
          />
        </div>

        {/* 풀 헤더 5탭 전환 (onlyEventsMode에서는 상위 행사 허브 탭이 대체) */}
        {!onlyEventsMode && (
          <div className="border-t border-[#F2F4F6] pt-3">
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
          canEdit={canEditPlan || caps.canManageFinance}
          onSaveOrgChartBundle={onSaveOrgChartBundle}
          onOpenBudgetStatusTab={() => setPlanSection('budget')}
        />
      ) : (
        <>
          {/* ========================================================== */}
          {/* Zone 1 (Chrome): 캔버스 일체형 1줄 검색·필터·보기 전환 레일 */}
          {/* (분기·주관·태그 조건 칩은 모두 '필터' 시트 안으로 통합)      */}
          {/* ========================================================== */}
          <section className="@container/ctrl space-y-2 px-4 py-1 @min-[680px]/main:px-0.5 @min-[680px]/main:py-0">
            {/* 분기 미니맵은 풀 연간계획안(비-onlyEventsMode)에서만 유지; 행사 목록 탭에서는 아래 4분기 보드와 중복 제거 */}
            {!onlyEventsMode && (
              <div className="hidden rounded-3xl border border-[#E2E7EE] bg-[#F7F9FC] p-4 @min-[680px]/main:block">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[12px] font-bold text-[#4E5968]">분기별 흐름</span>
                  {quarterFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setQuarterFilter('all')}
                      className="whitespace-nowrap text-[11.5px] font-semibold text-[#3182F6] hover:underline"
                    >
                      전체 분기 보기
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 @min-[860px]/main:grid-cols-4">
                  {quarterlyBuckets.map((bucket, idx) => {
                    const selected = quarterFilter === bucket.key;
                    const total = bucket.items.length;
                    const tfPct = total > 0 ? Math.round((bucket.tfCount / total) * 100) : 0;
                    const execPct = total > 0 ? 100 - tfPct : 0;

                    return (
                      <div key={bucket.key} className="relative flex min-w-0 items-stretch">
                        <button
                          type="button"
                          onClick={() =>
                            setQuarterFilter((prev) =>
                              prev === bucket.key ? 'all' : bucket.key
                            )
                          }
                          className={`@container/qcard flex w-full min-w-0 flex-col justify-between rounded-2xl border px-3 py-2.5 text-left transition ${
                            selected
                              ? 'border-[#191F28] bg-[#191F28] text-white shadow-xs'
                              : bucket.isCurrentQuarter
                              ? 'border-[#BFDBFE] bg-white hover:border-[#3182F6]'
                              : 'border-[#E5E8EB] bg-white/80 hover:border-[#B0B8C1] hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex min-w-0 items-baseline gap-1.5">
                              <span
                                className={`shrink-0 whitespace-nowrap text-[13px] font-extrabold ${
                                  selected ? 'text-white' : 'text-[#191F28]'
                                }`}
                              >
                                {bucket.fullLabel}
                              </span>
                              <span
                                className={`shrink-0 whitespace-nowrap text-[11px] font-medium ${
                                  selected ? 'text-white/70' : 'text-[#8B95A1]'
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

                          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#E5E8EB]/70">
                            {total > 0 && (
                              <>
                                {bucket.tfCount > 0 && (
                                  <div
                                    className="h-full bg-[#3182F6]"
                                    style={{ width: `${tfPct}%` }}
                                  />
                                )}
                                {bucket.execCount > 0 && (
                                  <div
                                    className="h-full bg-[#7C3AED]"
                                    style={{ width: `${execPct}%` }}
                                  />
                                )}
                              </>
                            )}
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-1 text-[11.5px] tabular-nums">
                            <span
                              className={`min-w-0 truncate whitespace-nowrap font-bold ${
                                selected ? 'text-white' : 'text-[#333D4B]'
                              }`}
                            >
                              {total}건
                              <span
                                className={`hidden font-medium @min-[190px]/qcard:inline ${
                                  selected ? 'text-white/75' : 'text-[#8B95A1]'
                                }`}
                              >
                                {' '}
                                (TF {bucket.tfCount}·임원 {bucket.execCount})
                              </span>
                            </span>
                            <span
                              className={`shrink-0 whitespace-nowrap font-semibold ${
                                selected ? 'text-white/90' : 'text-[#6B7684]'
                              }`}
                            >
                              {formatBudgetCompact(bucket.budgetKrw)}
                            </span>
                          </div>
                        </button>

                        {idx < quarterlyBuckets.length - 1 && (
                          <ArrowRight
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1/2 -right-2 z-10 hidden h-3.5 w-3.5 -translate-y-1/2 text-[#C9CFD6] @min-[860px]/main:block"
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
                (modeFilter !== 'all' ? 1 : 0) +
                (quarterFilter !== 'all' ? 1 : 0) +
                (selectedTag ? 1 : 0);

              const filterTrigger = (
                <button
                  type="button"
                  onClick={() => setFilterModalOpen(true)}
                  aria-label="행사 필터"
                  aria-expanded={filterModalOpen}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-[12px] font-semibold transition ${
                    activeConditionCount > 0
                      ? 'bg-[#191F28] text-white'
                      : 'bg-white text-[#4E5968] ring-1 ring-[#DCE2EA] hover:bg-[#F9FAFB]'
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
                  className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 text-[12px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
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
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white text-[#4E5968] ring-1 ring-[#DCE2EA] transition hover:bg-[#F9FAFB]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {actionsMenuOpen && (
                    <div
                      role="menu"
                      className="absolute top-full right-0 z-30 mt-1.5 w-40 rounded-2xl border border-[#E5E8EB] bg-white p-1.5 shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          setExportTab('print');
                          setExportOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#191F28] hover:bg-[#F2F4F6]"
                      >
                        <Printer className="h-3.5 w-3.5 text-[#3182F6]" />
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
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#191F28] hover:bg-[#F2F4F6]"
                        >
                          <Edit3 className="h-3.5 w-3.5 text-[#4E5968]" />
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
                  <div className="hidden items-center justify-between gap-2 @min-[680px]/ctrl:flex">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <div className="relative w-52 shrink-0">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="검색"
                          aria-label="연간 행사 검색"
                          className="h-8 w-full rounded-xl border border-[#DCE2EA] bg-white pr-8 pl-8 text-[12.5px] text-[#191F28] outline-none transition focus:border-[#3182F6]"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="검색어 지우기"
                            className="ui-target-btn absolute top-1/2 right-2 -translate-y-1/2 text-[#8B95A1] hover:text-[#191F28]"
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
                          className="whitespace-nowrap rounded-lg px-2 py-1 text-[11.5px] font-semibold text-[#6B7684] transition hover:bg-[#E6EAF0]/70 hover:text-[#191F28]"
                        >
                          초기화
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {viewSwitcher ? (
                        <div className="inline-flex shrink-0">{viewSwitcher}</div>
                      ) : (
                        <div
                          role="group"
                          aria-label="연간계획 보기 방식"
                          className="hidden shrink-0 items-center rounded-xl bg-[#E6EAF0]/90 p-0.5 ring-1 ring-inset ring-[#DCE2EA]/70 @min-[680px]/main:inline-flex"
                        >
                          <button
                            type="button"
                            onClick={() => setDesktopViewMode('board')}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                              effectiveDesktopViewMode === 'board'
                                ? 'bg-white text-[#191F28] shadow-2xs'
                                : 'text-[#6B7684] hover:text-[#191F28]'
                            }`}
                          >
                            <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                            <span>보드</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDesktopViewMode('table')}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                              effectiveDesktopViewMode === 'table'
                                ? 'bg-white text-[#191F28] shadow-2xs'
                                : 'text-[#6B7684] hover:text-[#191F28]'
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
                  <div className="space-y-2 @min-[680px]/ctrl:hidden">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {filterTrigger}
                        {createButton}
                        {overflowMenu}
                      </div>
                      {viewSwitcher && (
                        <div className="shrink-0">{viewSwitcher}</div>
                      )}
                    </div>
                    <div className="relative min-w-0">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="검색"
                        aria-label="연간 행사 검색"
                        className="h-9 w-full rounded-xl border border-[#DCE2EA] bg-white pr-8 pl-8 text-[13px] text-[#191F28] outline-none transition focus:border-[#3182F6]"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="검색어 지우기"
                          className="ui-target-btn absolute top-1/2 right-2 -translate-y-1/2 text-[#8B95A1] hover:text-[#191F28]"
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
            <div className="bg-white p-4 @min-[680px]/main:bg-transparent @min-[680px]/main:p-0">
              <EmptyStateCard
                icon={<CalendarDays className="h-5 w-5 text-[#3182F6]" />}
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
                      className="whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B]"
                    >
                      필터 초기화
                    </button>
                  ) : canEditPlan ? (
                    <button
                      type="button"
                      onClick={() => openCreatePlanModal()}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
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
              <div className="space-y-3 @min-[680px]/main:hidden">
                {visibleQuarters
                  .filter((b) => b.items.length > 0)
                  .map((bucket) => (
                    <section key={bucket.key} className="bg-white">
                      {/* 분기 헤더 (예산·월범위 중복 제거) */}
                      <div
                        className={`flex items-center justify-between gap-2 px-4 py-3 ${
                          bucket.isCurrentQuarter ? 'bg-[#F2F7FF]' : 'bg-[#F6F8FB]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <h3 className="whitespace-nowrap text-[14.5px] font-extrabold tracking-tight text-[#191F28]">
                            {bucket.fullLabel}
                          </h3>
                          {bucket.isCurrentQuarter && (
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-[#3182F6] px-2 py-0.5 text-[10.5px] font-bold text-white">
                              현재
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-[11.5px] font-semibold tabular-nums">
                          <span className="inline-flex items-center gap-1 text-[#1B64DA]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#3182F6]" />
                            TF {bucket.tfCount}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[#6D28D9]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#7C3AED]" />
                            임원 {bucket.execCount}
                          </span>
                        </div>
                      </div>

                      {/* 월별 블록 (헤어라인 없이 타이포+여백+소프트 면으로 구분) */}
                      <div className="space-y-5 px-4 py-4">
                        {bucket.monthGroups.map((mg) => (
                          <div key={mg.month} className="space-y-2.5">
                            <h4 className="px-0.5 text-[14.5px] font-extrabold tracking-tight text-[#191F28] tabular-nums">
                              {mg.monthLabel}
                            </h4>

                            <div className="space-y-2">
                              {mg.events.map((evt) => {
                                const modeColor = getEventModeColorToken(evt);
                                const pal = COLOR_PALETTE[modeColor];
                                const expanded = expandedEventId === evt.id;
                                const isDone = evt.status === 'COMPLETED';
                                const ownerInfo = getEventOwnerChipNames(
                                  snapshot,
                                  activeTerm.id,
                                  evt
                                );
                                const tags = allEventTagsMap.get(evt.id) || [];

                                return (
                                  <article
                                    key={evt.id}
                                    className={`rounded-2xl p-3.5 transition-colors duration-150 ${
                                      expanded
                                        ? 'bg-white ring-1 ring-[#3182F6]/35 shadow-[0_6px_20px_rgba(15,23,42,0.06)]'
                                        : isDone
                                        ? 'bg-[#FAFBFD] active:bg-[#F2F5FA]'
                                        : 'bg-[#F6F8FB] active:bg-[#EDF2F9]'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedEventId((prev) =>
                                          prev === evt.id ? null : evt.id
                                        )
                                      }
                                      aria-expanded={expanded}
                                      className="block w-full text-left touch-manipulation"
                                    >
                                      {/* L2: 행사명 (최상단 1행) */}
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="flex min-w-0 flex-1 items-start gap-2">
                                          {isDone ? (
                                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#00A870]" />
                                          ) : (
                                            <span
                                              aria-hidden="true"
                                              className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                              style={{ backgroundColor: pal.dot }}
                                            />
                                          )}
                                          <span
                                            className={`text-ko-wrap min-w-0 flex-1 text-[14.5px] font-bold leading-snug tracking-tight ${
                                              isDone
                                                ? 'text-[#6B7684]'
                                                : 'text-[#191F28]'
                                            }`}
                                          >
                                            {evt.title}
                                          </span>
                                        </div>
                                        <ChevronDown
                                          aria-hidden="true"
                                          className={`mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF] transition-transform duration-150 ${
                                            expanded ? 'rotate-180 text-[#3182F6]' : ''
                                          }`}
                                        />
                                      </div>

                                      {/* L3: 날짜 (월 중복 제거 + D-Day) */}
                                      <div className="mt-1 flex items-center justify-between gap-2 pl-4 text-[12px] font-medium text-[#6B7684] tabular-nums">
                                        <span className="truncate">
                                          {formatDateRangeInMonth(
                                            evt.startDate,
                                            evt.endDate
                                          )}
                                        </span>
                                        {!isDone && (
                                          <span className="shrink-0 whitespace-nowrap font-semibold text-[#1B64DA]">
                                            {formatDDayLabel(evt.startDate, today)}
                                          </span>
                                        )}
                                      </div>
                                    </button>

                                    {/* L4: 담당자 (2+겹침 '외 n인' 네임칩, 카드 토글과 독립) */}
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="mt-2 pl-4"
                                    >
                                      <ExpandableMemberChips
                                        names={ownerInfo.names}
                                        emptyText={ownerInfo.emptyText}
                                        size="xs"
                                        surface={expanded ? 'white' : 'tinted'}
                                      />
                                    </div>

                                    {/* B안: 탭 시 펼쳐지는 개별 행사 상세 프리뷰 (본인 행사 예산 포함) */}
                                    {expanded && (
                                      <div className="mt-3 space-y-2.5 pl-4">
                                        {(evt.planMeta?.purpose || evt.description) && (
                                          <p className="text-ko-wrap text-[12.5px] leading-relaxed text-[#4E5968]">
                                            {evt.planMeta?.purpose || evt.description}
                                          </p>
                                        )}
                                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#6B7684] tabular-nums">
                                          {evt.location && (
                                            <span className="inline-flex min-w-0 items-center gap-1">
                                              <MapPin className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                                              <span className="text-ko-wrap">
                                                {evt.location}
                                              </span>
                                            </span>
                                          )}
                                          {evt.planMeta?.expectedHeadcount ? (
                                            <span className="whitespace-nowrap">
                                              약 {evt.planMeta.expectedHeadcount}명
                                            </span>
                                          ) : null}
                                          {evt.planMeta?.estimatedBudgetKrw ? (
                                            <span className="whitespace-nowrap font-semibold text-[#333D4B]">
                                              예산{' '}
                                              {formatKrw(
                                                evt.planMeta.estimatedBudgetKrw
                                              )}
                                            </span>
                                          ) : null}
                                        </div>
                                        {tags.some(
                                          (t) =>
                                            t.kind === 'custom' ||
                                            t.kind === 'tf_status'
                                        ) && (
                                          <div className="flex flex-wrap gap-1">
                                            {tags
                                              .filter(
                                                (t) =>
                                                  t.kind === 'custom' ||
                                                  t.kind === 'tf_status'
                                              )
                                              .slice(0, 4)
                                              .map((tag) => renderTagPill(tag))}
                                          </div>
                                        )}
                                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                          <button
                                            type="button"
                                            onClick={() => onSelectEvent(evt.id)}
                                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#EDF4FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DFEBFB]"
                                          >
                                            <span>작업실 열기</span>
                                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                                          </button>
                                          {canEditPlan && (
                                            <button
                                              type="button"
                                              onClick={() => openEditPlanModal(evt)}
                                              className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                                            >
                                              계획 수정
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    )}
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
                  className={`hidden gap-3.5 @min-[680px]/main:grid ${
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
                        className={`flex min-w-0 flex-col overflow-hidden rounded-3xl border bg-white ${
                          bucket.isCurrentQuarter
                            ? 'border-[#C8DCFA] shadow-[0_2px_10px_rgba(49,130,246,0.07)]'
                            : 'border-[#E5E8EB] shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                        }`}
                      >
                        {/* 분기 컬럼 헤더 (예산·월범위 중복 제거) */}
                        <div
                          className={`px-3.5 py-3 ${
                            bucket.isCurrentQuarter
                              ? 'bg-[#F2F7FF]'
                              : 'bg-[#F6F8FB]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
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
                              className="flex min-w-0 items-center gap-1.5 text-left transition hover:opacity-75"
                            >
                              <h3 className="shrink-0 whitespace-nowrap text-[15px] font-extrabold tracking-tight text-[#191F28]">
                                {bucket.fullLabel}
                              </h3>
                              {bucket.isCurrentQuarter && (
                                <span className="whitespace-nowrap rounded-full bg-[#3182F6] px-2 py-0.5 text-[10.5px] font-bold text-white">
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
                                className="ui-target-btn flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white text-[#6B7684] ring-1 ring-[#E5E8EB] transition hover:text-[#3182F6] hover:ring-[#3182F6]"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          <div className="mt-1.5 flex items-center gap-2.5 whitespace-nowrap text-[11.5px] font-semibold tabular-nums">
                            <span className="inline-flex items-center gap-1 text-[#1B64DA]">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#3182F6]" />
                              TF {bucket.tfCount}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[#6D28D9]">
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#7C3AED]" />
                              임원 {bucket.execCount}
                            </span>
                          </div>
                        </div>

                        {/* 분기 컬럼 본문 (무헤어라인 월→행사명→날짜→담당자) */}
                        <div className="flex-1 space-y-5 p-3.5">
                          {bucket.monthGroups.length === 0 ? (
                            canEditPlan ? (
                              <button
                                type="button"
                                onClick={() => openCreatePlanModal(bucket.quarter)}
                                className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#D8DDE3] bg-[#FAFBFD] px-3 text-center text-[12px] font-semibold text-[#6B7684] transition hover:border-[#3182F6] hover:bg-[#F5F9FF] hover:text-[#1B64DA]"
                              >
                                <Plus className="h-4 w-4 shrink-0" />
                                <span className="whitespace-nowrap">
                                  {bucket.fullLabel} 행사 추가
                                </span>
                              </button>
                            ) : (
                              <div className="flex h-28 items-center justify-center rounded-2xl border border-dashed border-[#E5E8EB] bg-[#FAFBFD] px-3 text-center text-[12px] text-[#8B95A1]">
                                일정 없음
                              </div>
                            )
                          ) : (
                            bucket.monthGroups.map((mg) => (
                              <div key={mg.month} className="space-y-2">
                                {/* L1: 월 (헤어라인 없이 순수 타이포 앵커) */}
                                <h4 className="px-1 text-[14.5px] font-extrabold tracking-tight text-[#191F28] tabular-nums">
                                  {mg.monthLabel}
                                </h4>

                                <div
                                  className={
                                    isFocusedSingle
                                      ? 'grid grid-cols-1 gap-2.5 @min-[680px]/main:grid-cols-2'
                                      : 'space-y-2'
                                  }
                                >
                                  {mg.events.map((evt) => {
                                    const modeColor = getEventModeColorToken(evt);
                                    const pal = COLOR_PALETTE[modeColor];
                                    const isDone = evt.status === 'COMPLETED';
                                    const expanded =
                                      isFocusedSingle || expandedEventId === evt.id;
                                    const ownerInfo = getEventOwnerChipNames(
                                      snapshot,
                                      activeTerm.id,
                                      evt
                                    );
                                    const tags = allEventTagsMap.get(evt.id) || [];

                                    return (
                                      <article
                                        key={evt.id}
                                        className={`@container/ecard rounded-2xl p-3 transition-colors duration-150 ${
                                          expanded && !isFocusedSingle
                                            ? 'bg-white ring-1 ring-[#3182F6]/35 shadow-[0_6px_20px_rgba(15,23,42,0.06)]'
                                            : isDone
                                            ? 'bg-[#FAFBFD] hover:bg-[#F2F5FA]'
                                            : 'bg-[#F6F8FB] hover:bg-[#EDF2F9]'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (isFocusedSingle) {
                                              onSelectEvent(evt.id);
                                            } else {
                                              setExpandedEventId((prev) =>
                                                prev === evt.id ? null : evt.id
                                              );
                                            }
                                          }}
                                          aria-expanded={expanded}
                                          className="block w-full text-left"
                                        >
                                          {/* L2: 행사명 (최상단 1행 — 반복 TF/임원 배지 삭제) */}
                                          <div className="flex items-start justify-between gap-1.5">
                                            <div className="flex min-w-0 flex-1 items-start gap-2">
                                              {isDone ? (
                                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                                              ) : (
                                                <span
                                                  aria-hidden="true"
                                                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                                  style={{ backgroundColor: pal.dot }}
                                                />
                                              )}
                                              <h5
                                                className={`text-ko-wrap min-w-0 flex-1 text-[14px] font-bold leading-snug tracking-tight ${
                                                  isDone
                                                    ? 'text-[#6B7684]'
                                                    : 'text-[#191F28]'
                                                }`}
                                              >
                                                {evt.title}
                                              </h5>
                                            </div>
                                            {!isFocusedSingle && (
                                              <ChevronDown
                                                aria-hidden="true"
                                                className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9CA3AF] transition-transform duration-150 ${
                                                  expanded
                                                    ? 'rotate-180 text-[#3182F6]'
                                                    : ''
                                                }`}
                                              />
                                            )}
                                          </div>

                                          {/* L3: 날짜 (월 중복 생략 + 예정 행사 D-Day) */}
                                          <div className="mt-1 flex items-center justify-between gap-2 pl-4 text-[12px] font-medium text-[#6B7684] tabular-nums">
                                            <span className="truncate">
                                              {formatDateRangeInMonth(
                                                evt.startDate,
                                                evt.endDate
                                              )}
                                            </span>
                                            {!isDone && (
                                              <span className="shrink-0 whitespace-nowrap font-semibold text-[#1B64DA]">
                                                {formatDDayLabel(evt.startDate, today)}
                                              </span>
                                            )}
                                          </div>
                                        </button>

                                        {/* L4: 담당자 (2+겹침 '외 n인' 네임칩, 카드 클릭과 분리) */}
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className="mt-2 pl-4"
                                        >
                                          <ExpandableMemberChips
                                            names={ownerInfo.names}
                                            emptyText={ownerInfo.emptyText}
                                            size="xs"
                                            surface={
                                              expanded && !isFocusedSingle
                                                ? 'white'
                                                : 'tinted'
                                            }
                                          />
                                        </div>

                                        {/* B안: 클릭 시 펼쳐지는 상세 요약 + 작업실 이동 (개별 예산 포함) */}
                                        {expanded && (
                                          <div className="mt-3 space-y-2.5 pl-4">
                                            {(evt.planMeta?.purpose ||
                                              evt.description) && (
                                              <p className="text-ko-wrap text-[12px] leading-relaxed text-[#4E5968]">
                                                {evt.planMeta?.purpose ||
                                                  evt.description}
                                              </p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#6B7684] tabular-nums">
                                              {evt.location && (
                                                <span className="inline-flex min-w-0 items-center gap-0.5">
                                                  <MapPin className="h-3 w-3 shrink-0 text-[#8B95A1]" />
                                                  <span className="text-ko-wrap">
                                                    {evt.location}
                                                  </span>
                                                </span>
                                              )}
                                              {evt.planMeta?.expectedHeadcount ? (
                                                <span className="whitespace-nowrap">
                                                  약 {evt.planMeta.expectedHeadcount}명
                                                </span>
                                              ) : null}
                                              {evt.planMeta?.estimatedBudgetKrw ? (
                                                <span className="whitespace-nowrap font-semibold text-[#333D4B]">
                                                  예산{' '}
                                                  {formatKrw(
                                                    evt.planMeta.estimatedBudgetKrw
                                                  )}
                                                </span>
                                              ) : null}
                                            </div>
                                            {tags.some(
                                              (t) =>
                                                t.kind === 'custom' ||
                                                t.kind === 'tf_status'
                                            ) && (
                                              <div className="flex flex-wrap gap-1">
                                                {tags
                                                  .filter(
                                                    (t) =>
                                                      t.kind === 'custom' ||
                                                      t.kind === 'tf_status'
                                                  )
                                                  .slice(0, 4)
                                                  .map((tag) => renderTagPill(tag))}
                                              </div>
                                            )}
                                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                              <button
                                                type="button"
                                                onClick={() => onSelectEvent(evt.id)}
                                                className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-xl bg-[#EDF4FF] px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA] transition hover:bg-[#DFEBFB]"
                                              >
                                                <span>작업실 열기</span>
                                                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                                              </button>
                                              {canEditPlan && (
                                                <button
                                                  type="button"
                                                  onClick={() => openEditPlanModal(evt)}
                                                  className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                                                >
                                                  계획 수정
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        )}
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
                <section className="hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white @min-[680px]/main:block">
                  <div className="matrix-table-wrapper scrollable-panel" tabIndex={0}>
                    <table className="matrix-table text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-[#E5E8EB] bg-[#F9FAFB] text-[11.5px] font-bold text-[#4E5968]">
                          <th className="w-[56px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-3 py-3 text-center whitespace-nowrap">
                            월
                          </th>
                          <th className="min-w-[210px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-3">
                            행사명
                          </th>
                          <th className="w-[148px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-3 whitespace-nowrap">
                            날짜
                          </th>
                          <th className="min-w-[180px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-3">
                            담당자
                          </th>
                          <th className="w-[126px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-3 whitespace-nowrap">
                            예산
                          </th>
                          <th className="w-[88px] border-b border-[#E5E8EB] bg-[#F9FAFB] px-3 py-3 text-right whitespace-nowrap">
                            관리
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2F4F6]">
                        {visibleQuarters
                          .filter((b) => b.items.length > 0)
                          .map((bucket) => (
                            <React.Fragment key={bucket.key}>
                              <tr className="bg-[#FAFBFD]">
                                <td
                                  colSpan={6}
                                  className="px-3.5 py-2 text-[12px] font-extrabold text-[#191F28]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="whitespace-nowrap">
                                        {bucket.fullLabel}
                                      </span>
                                      <span className="whitespace-nowrap font-semibold text-[#6B7684] tabular-nums">
                                        {bucket.items.length}건 · TF {bucket.tfCount} · 임원{' '}
                                        {bucket.execCount}
                                      </span>
                                    </div>
                                    <span className="whitespace-nowrap font-bold text-[#1B64DA] tabular-nums">
                                      소계 {formatKrw(bucket.budgetKrw)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                              {bucket.items.map((evt) => {
                                const q = getQuarterInfo(evt.startDate);
                                const modeColor = getEventModeColorToken(evt);
                                const pal = COLOR_PALETTE[modeColor];
                                const ownerInfo = getEventOwnerChipNames(
                                  snapshot,
                                  activeTerm.id,
                                  evt
                                );

                                return (
                                  <tr
                                    key={evt.id}
                                    className="align-top transition hover:bg-[#FAFBFD]"
                                  >
                                    {/* L1: 월 */}
                                    <th
                                      scope="row"
                                      className="px-3 py-3 text-center font-extrabold whitespace-nowrap"
                                    >
                                      <div className="text-[13px] font-extrabold text-[#191F28] tabular-nums">
                                        {q.monthLabel}
                                      </div>
                                    </th>

                                    {/* L2: 행사명 */}
                                    <td className="px-2.5 py-3">
                                      <button
                                        type="button"
                                        onClick={() => onSelectEvent(evt.id)}
                                        className="group inline-flex items-start gap-2 text-left"
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                          style={{ backgroundColor: pal.dot }}
                                        />
                                        <span className="text-ko-wrap text-[13.5px] font-bold leading-snug text-[#191F28] group-hover:text-[#1B64DA]">
                                          {evt.title}
                                        </span>
                                      </button>
                                      {(evt.planMeta?.purpose || evt.description) && (
                                        <p className="text-ko-wrap mt-1 pl-4 text-[12px] leading-relaxed text-[#6B7684]">
                                          {evt.planMeta?.purpose || evt.description}
                                        </p>
                                      )}
                                    </td>

                                    {/* L3: 날짜 (+ 장소) */}
                                    <td className="px-2.5 py-3">
                                      <div className="whitespace-nowrap text-[12.5px] font-semibold text-[#333D4B] tabular-nums">
                                        {formatDateRangeInMonth(
                                          evt.startDate,
                                          evt.endDate
                                        )}
                                      </div>
                                      {evt.location && (
                                        <div className="text-ko-wrap mt-0.5 line-clamp-2 text-[11.5px] text-[#6B7684]">
                                          {evt.location}
                                        </div>
                                      )}
                                      <div className="mt-0.5 whitespace-nowrap text-[11px] font-semibold text-[#8B95A1] tabular-nums">
                                        {formatDDayLabel(evt.startDate, today)}
                                      </div>
                                    </td>

                                    {/* L4: 담당자 (2+겹침 '외 n인' 네임칩) */}
                                    <td className="px-2.5 py-3">
                                      <ExpandableMemberChips
                                        names={ownerInfo.names}
                                        emptyText={ownerInfo.emptyText}
                                        size="xs"
                                      />
                                    </td>

                                    {/* 예산 (상세 표 전용 노출) */}
                                    <td className="px-2.5 py-3">
                                      <div className="whitespace-nowrap text-[12.5px] font-bold text-[#191F28] tabular-nums">
                                        {formatKrw(evt.planMeta?.estimatedBudgetKrw)}
                                      </div>
                                      {evt.planMeta?.expectedHeadcount ? (
                                        <div className="mt-0.5 whitespace-nowrap text-[11.5px] text-[#6B7684] tabular-nums">
                                          약 {evt.planMeta.expectedHeadcount}명
                                        </div>
                                      ) : null}
                                    </td>

                                    <td className="px-3 py-3 text-right whitespace-nowrap">
                                      <div className="flex flex-col items-end gap-1.5">
                                        {canEditPlan && (
                                          <button
                                            type="button"
                                            onClick={() => openEditPlanModal(evt)}
                                            className="whitespace-nowrap rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                                          >
                                            계획 수정
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => onSelectEvent(evt.id)}
                                          className="inline-flex items-center gap-0.5 whitespace-nowrap text-[11.5px] font-semibold text-[#3182F6] hover:underline"
                                        >
                                          <span>작업실</span>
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
                        <tr className="border-t border-[#E5E8EB] bg-[#FAFBFD] text-[12px] font-bold text-[#191F28]">
                          <td colSpan={4} className="px-3.5 py-3 tabular-nums">
                            합계 · {filteredStats.totalEvents}건 (TF{' '}
                            {filteredStats.tfLedCount} · 임원{' '}
                            {filteredStats.execOnlyCount})
                          </td>
                          <td className="px-2.5 py-3 tabular-nums whitespace-nowrap">
                            <div className="text-[#1B64DA]">
                              {formatKrw(filteredStats.totalBudgetKrw)}
                            </div>
                            {filteredStats.totalHeadcount > 0 && (
                              <div className="text-[11px] font-medium text-[#6B7684]">
                                총 {filteredStats.totalHeadcount.toLocaleString('ko-KR')}명
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={onOpenRoster}
                              className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] font-semibold text-[#3182F6] hover:underline"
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
            <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968]">
              {activeTerm.name}
            </span>
            <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
              {exportTargetEvents.length}건
            </span>
          </>
        }
        wide
      >
        <div className="space-y-4">
          {hasActiveFilters && (
            <div
              role="group"
              aria-label="출력 대상 범위"
              className="grid grid-cols-2 gap-1 rounded-2xl bg-[#F2F4F6] p-1"
            >
              <button
                type="button"
                onClick={() => setExportFilteredOnly(false)}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] font-bold tabular-nums transition ${
                  !exportFilteredOnly
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
                }`}
              >
                전체 {termEvents.length}건
              </button>
              <button
                type="button"
                onClick={() => setExportFilteredOnly(true)}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-[12.5px] font-bold tabular-nums transition ${
                  exportFilteredOnly
                    ? 'bg-white text-[#1B64DA] shadow-2xs'
                    : 'text-[#6B7684] hover:text-[#191F28]'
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
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E8EB] pb-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold text-[#3182F6]">
                      A4 가로 공문서
                    </p>
                    <h3 className="text-ko-wrap mt-0.5 text-[16px] font-extrabold text-[#191F28]">
                      {activeTerm.name} 연간 행사 계획안
                    </h3>
                    {activeTerm.themeTitle && (
                      <p className="text-ko-wrap mt-0.5 text-[12px] text-[#4E5968]">
                        {activeTerm.themeTitle}
                      </p>
                    )}
                  </div>
                  <div className="grid shrink-0 grid-cols-3 divide-x divide-[#D1D6DB] rounded-lg border border-[#D1D6DB] bg-white text-center text-[10.5px] text-[#6B7684]">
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

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#4E5968]">
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-[#E5E8EB]">
                      결재란
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-[#E5E8EB]">
                      표어·목표
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-[#E5E8EB]">
                      분기 일정표
                    </span>
                    <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 ring-1 ring-[#E5E8EB]">
                      연동 태그
                    </span>
                    {termRotations.length > 0 && (
                      <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 tabular-nums ring-1 ring-[#E5E8EB]">
                        순번표 {termRotations.length}종
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-[12px] font-bold text-[#191F28] tabular-nums">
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

              <div className="grid grid-cols-1 gap-2 @min-[420px]:grid-cols-2">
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
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#3182F6] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#1B64DA]"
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
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  <span>HTML 문서 다운로드</span>
                </button>
              </div>
            </div>
          )}

          {exportTab === 'kakao' && (
            <div className="space-y-3">
              <pre className="scrollable-panel max-h-72 overflow-auto rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] p-3.5 text-[12px] leading-relaxed whitespace-pre-wrap text-[#191F28]">
                {kakaoPreview}
              </pre>
              <button
                type="button"
                onClick={() => void handleCopyText(kakaoPreview, '카톡·주보 공지용')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#3182F6] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>카톡 · 주보 서식 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'markdown' && (
            <div className="space-y-3">
              <pre className="scrollable-panel max-h-72 overflow-auto rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#191F28]">
                {markdownPreview}
              </pre>
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(markdownPreview, '노션·회의록 마크다운')
                }
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#191F28] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#333D4B]"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>노션 · 마크다운 표 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'csv' && (
            <div className="space-y-4">
              <div className="overflow-hidden rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E8EB] px-3.5 py-2.5 text-[11.5px] font-semibold text-[#4E5968]">
                  <span className="whitespace-nowrap">엑셀 · 구글시트 호환</span>
                  <span className="whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[#191F28] tabular-nums ring-1 ring-[#E5E8EB]">
                    16개 열 · {exportTargetEvents.length}행
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[11.5px]">
                    <thead>
                      <tr className="border-b border-[#E5E8EB] bg-white text-[#8B95A1]">
                        <th className="px-3 py-2 whitespace-nowrap">일정</th>
                        <th className="px-3 py-2 whitespace-nowrap">행사명</th>
                        <th className="px-3 py-2 whitespace-nowrap">주관</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">예산</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2F4F6] bg-white/70">
                      {exportTargetEvents.slice(0, 3).map((evt) => {
                        const m = getEventOperationMode(evt);
                        return (
                          <tr key={evt.id}>
                            <td className="px-3 py-2 whitespace-nowrap text-[#6B7684] tabular-nums">
                              {formatDateRangeShort(evt.startDate, evt.endDate)}
                            </td>
                            <td className="px-3 py-2 font-semibold text-[#191F28]">
                              {evt.title}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-[#4E5968]">
                              {OPERATION_MODE_META[m].shortLabel}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap font-semibold text-[#191F28] tabular-nums">
                              {formatBudgetCompact(evt.planMeta?.estimatedBudgetKrw)}
                            </td>
                          </tr>
                        );
                      })}
                      {exportTargetEvents.length > 3 && (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-3 py-1.5 text-center text-[11px] font-medium text-[#8B95A1] tabular-nums"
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
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#00A870] px-4 py-2.5 text-[13.5px] font-bold text-white tabular-nums transition hover:bg-[#008C5D]"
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
          <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968]">
            {activeTerm.name}
          </span>
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form="annual-term-header-form"
                className="min-h-[44px] w-full rounded-2xl bg-[#191F28] px-4 py-3 text-[14px] font-bold text-white transition hover:bg-[#333D4B]"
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
          className="space-y-4"
        >
          <div className="min-w-0">
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              회기 표어 / 주제 말씀
            </label>
            <input
              type="text"
              value={draftTheme}
              onChange={(e) => setDraftTheme(e.target.value)}
              placeholder="예: 복음으로 하나 되어 함께 세워가는 청년 공동체"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              연간 핵심 사역 목표
            </label>
            <textarea
              rows={3}
              value={draftGoal}
              onChange={(e) => setDraftGoal(e.target.value)}
              placeholder="연간 사역 목표를 입력해 주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              작성 부서 / 작성자 표기
            </label>
            <input
              type="text"
              value={draftAuthor}
              onChange={(e) => setDraftAuthor(e.target.value)}
              placeholder="예: 등주교회 청년부 임원단"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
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
            <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#4E5968]">
              {activeTerm.name}
            </span>
            <RolePill
              label={OPERATION_MODE_META[fOperationMode].shortLabel}
              colorToken={OPERATION_MODE_META[fOperationMode].colorToken}
              prefixDot
            />
          </>
        }
        wide
        footer={
          <ModalActionBar
            secondary={
              editingEvent ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canEditPlan && onDeleteEvent && (
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmOpen(true)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-[#FFD6D9] bg-[#FFF5F6] px-3.5 py-2.5 text-[13.5px] font-semibold text-[#C81E2B] transition hover:bg-[#FFEBEE]"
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
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                  >
                    <span>작업실 열기</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              ) : undefined
            }
            primary={
              <button
                type="submit"
                form="annual-event-form"
                className="min-h-[44px] rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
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
        <form id="annual-event-form" onSubmit={handleSaveEventPlan} className="space-y-4">
          {/* 운영 방식 2분할 선택 */}
          <div className="min-w-0">
            <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              운영 방식
            </label>
            <div className="grid grid-cols-1 gap-2 @min-[340px]:grid-cols-2">
              {(['TF_LED', 'EXEC_ONLY'] as const).map((mode) => {
                const meta = OPERATION_MODE_META[mode];
                const pal = COLOR_PALETTE[meta.colorToken];
                const active = fOperationMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setFOperationMode(mode);
                      if (mode === 'EXEC_ONLY') {
                        setFRecruitTf(false);
                      } else {
                        setFRecruitTf(true);
                      }
                    }}
                    className={`min-w-0 rounded-2xl border p-3 text-left transition ${
                      active
                        ? 'bg-white shadow-2xs'
                        : 'border-[#E5E8EB] bg-white hover:bg-[#F9FAFB]'
                    }`}
                    style={
                      active
                        ? {
                            borderColor: pal.bg,
                            backgroundColor: pal.softBg,
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px] font-bold"
                        style={{ color: active ? pal.text : '#191F28' }}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: pal.dot }}
                        />
                        <span>{meta.shortLabel}</span>
                      </span>
                      {active && (
                        <Check className="h-4 w-4 shrink-0" style={{ color: pal.bg }} />
                      )}
                    </div>
                    <p className="text-ko-wrap mt-1 text-[11.5px] leading-snug text-[#6B7684]">
                      {mode === 'TF_LED'
                        ? '별도 TF 모집 · 역할 분담'
                        : '임원단 직접 준비 · 운영'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-[minmax(0,1fr)_9.5rem]">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                행사 이름
              </label>
              <input
                type="text"
                required
                value={fTitle}
                onChange={(e) => setFTitle(e.target.value)}
                placeholder="예: 여름 수련회 / 상반기 정기 총회"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                행사 분류
              </label>
              <select
                value={fCategory}
                onChange={(e) => setFCategory(e.target.value as EventCategory)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold"
              >
                {EVENT_CATEGORY_LIST.map((cat) => (
                  <option key={cat} value={cat}>
                    {EVENT_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2 @min-[580px]:grid-cols-[minmax(9.5rem,1fr)_minmax(9.5rem,1fr)_minmax(0,1.1fr)]">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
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
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                종료일
              </label>
              <input
                type="date"
                required
                value={fEndDate}
                onChange={(e) => setFEndDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums"
              />
            </div>
            <div className="min-w-0 @min-[420px]:col-span-2 @min-[580px]:col-span-1">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                장소
              </label>
              <input
                type="text"
                value={fLocation}
                onChange={(e) => setFLocation(e.target.value)}
                placeholder="예: 본당 3층 / 수양관"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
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

          <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-3">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                참여 대상
              </label>
              <input
                type="text"
                value={fTargetAudience}
                onChange={(e) => setFTargetAudience(e.target.value)}
                placeholder="예: 청년부 전체"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                예상 인원 (명)
              </label>
              <input
                type="number"
                min={0}
                value={fHeadcount}
                onChange={(e) => setFHeadcount(e.target.value)}
                placeholder="예: 80"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                예상 예산 (원)
              </label>
              <input
                type="number"
                min={0}
                step={10000}
                value={fBudget}
                onChange={(e) => setFBudget(e.target.value)}
                placeholder="예: 1200000"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] tabular-nums"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              행사 목적 및 주요 내용
            </label>
            <textarea
              rows={2}
              value={fPurpose}
              onChange={(e) => setFPurpose(e.target.value)}
              placeholder="핵심 목적과 주요 프로그램 구성"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          {/* 운영 방식별 세부 설정 */}
          {fOperationMode === 'EXEC_ONLY' ? (
            <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
              <p className="text-[12.5px] font-bold text-[#191F28]">
                주관 {ROLE_TERMS.standing}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setFLeadStandingIds([])}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    fLeadStandingIds.length === 0
                      ? 'bg-[#6D28D9] text-white'
                      : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                  }`}
                >
                  전체 {ROLE_TERMS.standingGroup}
                </button>
                {standingRoles.map((role) => {
                  const selected = fLeadStandingIds.includes(role.id);
                  return (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() =>
                        setFLeadStandingIds((prev) =>
                          prev.includes(role.id)
                            ? prev.filter((id) => id !== role.id)
                            : [...prev, role.id]
                        )
                      }
                      className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                        selected
                          ? 'bg-[#6D28D9] text-white'
                          : 'border border-[#E5E8EB] bg-white text-[#4E5968]'
                      }`}
                    >
                      {role.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
              <div className="grid grid-cols-1 gap-3 @min-[440px]:grid-cols-2">
                <div className="min-w-0">
                  <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                    권장 TF 인원 (선택)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={fCapacity}
                    onChange={(e) => setFCapacity(e.target.value)}
                    placeholder="예: 4"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] tabular-nums"
                  />
                </div>
                {!editingEvent && (
                  <div className="min-w-0">
                    <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                      플레이북 템플릿 (선택)
                    </label>
                    <select
                      value={fTemplateId}
                      onChange={(e) => setFTemplateId(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold"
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
              </div>
              <TdsSwitch
                checked={fRecruitTf}
                onChange={setFRecruitTf}
                label="TF 자원 모집 받기"
                meta={
                  <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#4E5968] ring-1 ring-[#E5E8EB]">
                    TF 자원 보드 노출
                  </span>
                }
              />
              <div className="min-w-0">
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  추천 모집 역할 칩 (쉼표 구분, 자유 추가·수정)
                </label>
                <input
                  type="text"
                  value={fSuggestedRolesText}
                  onChange={(e) => setFSuggestedRolesText(e.target.value)}
                  placeholder="예: TF장, 예배·찬양, 차량·음향, 숙소·식사, 디자인·홍보"
                  className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px]"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 @min-[440px]:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                비고 (선택)
              </label>
              <input
                type="text"
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="예: 우천 시 실내 대체, 교역자 확인 필요"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                추가 태그 (선택)
              </label>
              <input
                type="text"
                value={fCustomTagsText}
                onChange={(e) => setFCustomTagsText(e.target.value)}
                placeholder="쉼표로 구분 (예: 연합집회, 외부강사)"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* 실시간 연동 태그 미리보기 */}
          <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-3">
            <p className="text-[11.5px] font-semibold text-[#6B7684]">적용될 태그</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {previewModalTags.map((tag) => renderTagPill(tag, false))}
            </div>
          </div>

          {editingEvent && (
            <>
              <TdsSwitch
                checked={fCascadeDates}
                onChange={setFCascadeDates}
                label="D-Day 변경 시 하위 업무 마감일 자동 이동"
              />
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
                  operationMode: fOperationMode,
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
                className="min-h-[44px] whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
              >
                초기화
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setFilterModalOpen(false)}
                className="min-h-[44px] whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-2.5 text-[14px] font-bold text-white tabular-nums transition hover:bg-[#333D4B]"
              >
                적용 ({filteredEvents.length}건)
              </button>
            }
          />
        }
      >
        <div className="space-y-5">
          {/* 운영 방식 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">운영 방식</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', '전체'],
                  ['TF_LED', 'TF 주관'],
                  ['EXEC_ONLY', '임원 주관'],
                ] as const
              ).map(([key, label]) => {
                const active = modeFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setModeFilter(key)}
                    className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-[#191F28] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 분기 */}
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">분기</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={quarterFilter === 'all'}
                onClick={() => setQuarterFilter('all')}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  quarterFilter === 'all'
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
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
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      active
                        ? 'bg-[#191F28] text-white'
                        : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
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
                          active ? 'bg-[#60A5FA]' : 'bg-[#3182F6]'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 태그 (운영 방식 섹션과 중복되는 operation 태그는 제외) */}
          {tagCloud.filter((t) => t.kind !== 'operation').length > 0 && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold text-[#8B95A1]">태그</p>
              <div className="flex flex-wrap gap-1.5">
                {tagCloud
                  .filter((t) => t.kind !== 'operation')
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
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                        active
                          ? 'bg-[#191F28] text-white'
                          : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                      }`}
                    >
                      <span>{tag.label}</span>
                      {tag.count > 1 && (
                        <span
                          className={`tabular-nums ${
                            active ? 'text-white/75' : 'text-[#8B95A1]'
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

      {/* 5. 행사 삭제 확인 모달 */}
      <EventDeleteConfirmModal
        open={deleteConfirmOpen}
        snapshot={snapshot}
        event={editingEvent}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={(eventId) => {
          setDeleteConfirmOpen(false);
          setEventModalOpen(false);
          setEditingEvent(null);
          if (expandedEventId === eventId) {
            setExpandedEventId(null);
          }
          onDeleteEvent?.(eventId);
        }}
      />
    </div>
  );
};
