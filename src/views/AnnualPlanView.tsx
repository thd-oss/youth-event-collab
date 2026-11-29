import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Edit3,
  FileSpreadsheet,
  FileText,
  Hash,
  LayoutGrid,
  MapPin,
  Plus,
  Printer,
  Search,
  Table2,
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
import { getMemberEffectiveCapabilities } from '../utils/permissions';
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
  getEventOwnerSummaryText,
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
import { TdsModal } from '../components/TdsModal';
import { ChangePushComposer } from '../components/ChangePushComposer';
import { EventPrepPostFields } from '../components/EventPrepPostFields';
import { MeetingNotesPanel } from '../components/MeetingNotesPanel';
import { MinistryBudgetStatusPanel } from '../components/MinistryBudgetStatusPanel';
import { OrgChartPanel, OrgChartSaveBundle } from '../components/OrgChartPanel';
import { RotationSchedulePanel } from '../components/RotationSchedulePanel';
import { getTermRotationSchedules } from '../utils/rotationEngine';
import {
  EmptyStateCard,
  KpiTile,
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
    planMeta: EventPlanMeta;
    templateId?: string;
    stayOnCurrentTab?: boolean;
  }) => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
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

function getShortOwnerBadge(
  snapshot: AppSnapshot,
  activeTermId: string,
  event: EventItem
): string {
  const mode = getEventOperationMode(event);
  if (mode === 'EXEC_ONLY') {
    const roleIds = event.planMeta?.leadStandingRoleIds || [];
    if (roleIds.length === 0) return '임원단 전체';
    const names = snapshot.standingRoles
      .filter((r) => r.termId === activeTermId && roleIds.includes(r.id))
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((r) => r.name);
    if (names.length === 0) return '임원단 전체';
    if (names.length <= 2) return names.join('·');
    return `${names[0]} 외 ${names.length - 1}`;
  }

  const tfRoles = snapshot.tfRoles
    .filter((r) => r.termId === activeTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roleMap = new Map(tfRoles.map((r) => [r.id, r]));
  const assigns = snapshot.tfAssignments
    .filter((a) => a.eventId === event.id)
    .sort(
      (a, b) =>
        (roleMap.get(a.tfRoleId)?.sortOrder ?? 99) -
        (roleMap.get(b.tfRoleId)?.sortOrder ?? 99)
    );

  if (assigns.length === 0) {
    return event.isRecruitingTf ? 'TF 모집 중' : 'TF 미배정';
  }
  const leadAssign =
    assigns.find((a) => roleMap.get(a.tfRoleId)?.capabilities.canManageEventTasks) ||
    assigns[0];
  const leadMember = snapshot.members.find((m) => m.id === leadAssign.memberId);
  const leadRole = roleMap.get(leadAssign.tfRoleId);
  const baseLabel = leadMember
    ? `${leadRole?.name || 'TF'} ${leadMember.name}`
    : `TF ${assigns.length}명`;
  return assigns.length > 1 ? `${baseLabel} 외 ${assigns.length - 1}` : baseLabel;
}

export const AnnualPlanView: React.FC<AnnualPlanViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  requestedSection,
  onSelectEvent,
  onOpenRoster,
  onCreateEvent,
  onUpdateEvent,
  onUpdateTermHeader,
  onUpdateSnapshot,
  onSendRotationReminders,
  onSaveMeetingNote,
  onDeleteMeetingNote,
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
    if (requestedSection) {
      setPlanSection(requestedSection.section);
    }
  }, [requestedSection]);
  const [desktopViewMode, setDesktopViewMode] = useState<DesktopViewMode>('board');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [tagDrawerOpen, setTagDrawerOpen] = useState(false);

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
  const [fLeadStandingIds, setFLeadStandingIds] = useState<string[]>([]);
  const [fCustomTagsText, setFCustomTagsText] = useState('');
  const [fTemplateId, setFTemplateId] = useState<string>('');
  const [fCascadeDates, setFCascadeDates] = useState(true);
  const [fPushEnabled, setFPushEnabled] = useState(false);
  const [fPushGroups, setFPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'EXECUTIVES',
  ]);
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
    setFLeadStandingIds(evt.planMeta?.leadStandingRoleIds || []);
    setFCustomTagsText((evt.planMeta?.customTags || []).join(', '));
    setFTemplateId('');
    setFCascadeDates(true);
    setFPushEnabled(false);
    const hasTfMembers = snapshot.tfAssignments.some((a) => a.eventId === evt.id);
    setFPushGroups(hasTfMembers ? ['EVENT_TF', 'EXECUTIVES'] : ['EXECUTIVES']);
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
        planMeta,
      };

      let pushPayload: PlanUpdatePushPayload | undefined;
      if (fPushEnabled) {
        const resolved = resolvePushAudienceMembers(
          snapshot,
          activeTerm.id,
          fPushGroups,
          { eventId: editingEvent.id, excludeMemberId: currentMember.id }
        );
        if (resolved.memberIds.length === 0) {
          onToast('변경 내용 푸시를 받을 대상을 1개 이상 선택해 주세요.');
          return;
        }
        const autoSummary = summarizeEventChanges(editingEvent, updatedEvent);
        pushPayload = {
          audienceGroups: fPushGroups,
          recipientMemberIds: resolved.memberIds,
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
          className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
          style={{
            backgroundColor: pal.softBg,
            color: pal.text,
          }}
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
        className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap transition ${
          isSelected ? 'ring-1 ring-[#191F28]' : 'hover:opacity-85'
        }`}
        style={
          isSelected
            ? { backgroundColor: '#191F28', color: '#FFFFFF' }
            : { backgroundColor: pal.softBg, color: pal.text }
        }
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

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 모바일: 연간 행사 | 순번표 | 월례회록 | 사역비 현황 | 조직도 가로 스크롤 5탭 */}
      <nav
        aria-label="연간 계획 보기 전환"
        className="flex overflow-x-auto border-b border-[#E5E8EB] bg-white px-2 no-scrollbar md:hidden"
      >
        {(
          [
            { key: 'events', label: `연간 행사 (${termEvents.length})` },
            { key: 'rotations', label: `순번표 (${termRotations.length})` },
            { key: 'meetings', label: `월례회록 (${termMonthlyNotesCount})` },
            { key: 'budget', label: '사역비 현황' },
            { key: 'org', label: '조직도' },
          ] as const
        ).map((tab) => {
          const active = planSection === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setPlanSection(tab.key)}
              aria-current={active ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-center text-[13px] transition ${
                active
                  ? 'border-[#191F28] font-bold text-[#191F28]'
                  : 'border-transparent font-medium text-[#8B95A1]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* 모바일: 컴팩트 연간계획안 요약 헤더 */}
      {planSection === 'events' && (
        <section className="space-y-3 bg-white px-4 pt-3.5 pb-3.5 md:hidden">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-semibold text-[#6B7684]">
                {activeTerm.name} · {activeTerm.planAuthorLabel || '청년부 임원단'}
              </p>
              <p className="mt-0.5 text-[15px] font-bold leading-snug text-[#191F28] break-keep">
                {activeTerm.themeTitle || '회기 연간 행사 계획안'}
              </p>
            </div>
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                aria-label="연간계획안 표어 및 목표 편집"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F2F4F6] text-[#4E5968]"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 divide-x divide-[#E5E8EB]/80 rounded-2xl bg-[#F7F8FA] py-2.5">
            <div className="px-2 text-center">
              <p className="text-[11px] font-medium text-[#6B7684]">전체 행사</p>
              <p className="mt-0.5 text-[15px] font-bold text-[#191F28] tabular-nums">
                {fullStats.totalEvents}건
              </p>
            </div>
            <div className="px-2 text-center">
              <p className="text-[11px] font-medium text-[#6B7684]">TF · 임원</p>
              <p className="mt-0.5 flex items-center justify-center gap-1.5 text-[14px] font-bold tabular-nums">
                <span className="text-[#1B64DA]">{fullStats.tfLedCount}</span>
                <span className="text-[#D1D6DB]">·</span>
                <span className="text-[#6D28D9]">{fullStats.execOnlyCount}</span>
              </p>
            </div>
            <div className="px-2 text-center">
              <p className="text-[11px] font-medium text-[#6B7684]">총 예산</p>
              <p className="mt-0.5 truncate text-[13.5px] font-bold text-[#191F28] tabular-nums">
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

      {/* 데스크톱: 공식 연간계획안 헤더 + 컴팩트 KPI + 2탭 전환 */}
      <section className="hidden space-y-3.5 rounded-3xl border border-[#E5E8EB] bg-white p-5 md:block">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA]">
                {activeTerm.name}
              </span>
              <span className="text-[12px] font-medium text-[#8B95A1] tabular-nums">
                {activeTerm.startDate} ~ {activeTerm.endDate}
              </span>
            </div>
            <h2 className="mt-1 text-[20px] font-extrabold tracking-tight text-[#191F28] break-keep">
              {snapshot.workspace.name} 연간 행사 계획안
            </h2>
            {activeTerm.themeTitle && (
              <p className="mt-0.5 text-[13px] font-semibold text-[#4E5968] break-keep">
                표어: {activeTerm.themeTitle}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {canEditPlan && (
              <button
                type="button"
                onClick={openTermHeaderModal}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
              >
                <Edit3 className="h-3.5 w-3.5" />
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
              <span>자동 서식화 · 내보내기</span>
            </button>
            {canEditPlan && (
              <button
                type="button"
                onClick={() => openCreatePlanModal()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>행사 계획 추가</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 border-t border-[#F2F4F6] pt-3.5 xl:grid-cols-4">
          <KpiTile
            label="전체 연간 행사"
            value={`${fullStats.totalEvents}건`}
            sublabel={`TF 주관 ${fullStats.tfLedCount} · 임원 주관 ${fullStats.execOnlyCount}`}
            tone="default"
            active={modeFilter === 'all'}
            onClick={() => setModeFilter('all')}
          />
          <KpiTile
            label="총 예상 예산"
            value={formatKrw(fullStats.totalBudgetKrw)}
            sublabel={
              fullStats.totalHeadcount > 0
                ? `누적 예상 ${fullStats.totalHeadcount.toLocaleString('ko-KR')}명`
                : '예상 인원 미입력'
            }
            tone="default"
          />
          <KpiTile
            label="TF 주관 (블루)"
            value={`${fullStats.tfLedCount}건`}
            sublabel={
              fullStats.missingLeadTfCount > 0
                ? `TF장 필요 ${fullStats.missingLeadTfCount}건`
                : '전 행사 TF장 배정 완료'
            }
            tone={fullStats.missingLeadTfCount > 0 ? 'rose' : 'blue'}
            active={modeFilter === 'TF_LED'}
            onClick={() =>
              setModeFilter((prev) => (prev === 'TF_LED' ? 'all' : 'TF_LED'))
            }
          />
          <KpiTile
            label="임원 주관 (바이올렛)"
            value={`${fullStats.execOnlyCount}건`}
            sublabel="별도 TF 미모집 · 임원단 운영"
            tone="default"
            active={modeFilter === 'EXEC_ONLY'}
            onClick={() =>
              setModeFilter((prev) => (prev === 'EXEC_ONLY' ? 'all' : 'EXEC_ONLY'))
            }
          />
        </div>

        {/* 데스크톱 5탭 전환: 연간 행사 계획 | 정기 순번표 | 월례회 회의록 | 사역비 현황 | 조직도 */}
        <div
          role="tablist"
          aria-label="연간 계획 하위 영역"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                {
                  key: 'events',
                  label: '연간 행사 계획',
                  count: `${termEvents.length}건`,
                },
                {
                  key: 'rotations',
                  label: '정기 순번표',
                  count: `${termRotations.length}종`,
                },
                {
                  key: 'meetings',
                  label: '월례회 회의록',
                  count: `${termMonthlyNotesCount}건`,
                },
                {
                  key: 'budget',
                  label: '사역비 현황',
                  count: '',
                },
                {
                  key: 'org',
                  label: '조직도',
                  count: '',
                },
              ] as const
            ).map((tab) => {
              const active = planSection === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPlanSection(tab.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition ${
                    active
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count && (
                    <span
                      className={`tabular-nums text-[11.5px] ${
                        active ? 'text-white/80' : 'text-[#8B95A1]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {planSection === 'events' && (
            <div className="flex items-center gap-3 text-[11.5px] font-semibold text-[#6B7684]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#3182F6]" />
                <span>TF 주관</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#7C3AED]" />
                <span>임원 주관</span>
              </span>
            </div>
          )}
        </div>
      </section>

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
          {/* 모바일: 상단 Sticky 4분기 점프 바 + 2색 슬림 필터          */}
          {/* ========================================================== */}
          <div className="sticky top-[52px] z-20 border-y border-[#F2F4F6] bg-white/95 backdrop-blur-md md:hidden">
            <div
              role="tablist"
              aria-label="분기별 빠른 이동"
              className="grid grid-cols-5 px-2 py-1.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={quarterFilter === 'all'}
                onClick={() => setQuarterFilter('all')}
                className={`flex flex-col items-center justify-center rounded-xl py-1.5 transition ${
                  quarterFilter === 'all'
                    ? 'bg-[#191F28] text-white'
                    : 'text-[#6B7684] active:bg-[#F2F4F6]'
                }`}
              >
                <span className="text-[12px] font-bold">전체</span>
                <span
                  className={`text-[10px] tabular-nums ${
                    quarterFilter === 'all' ? 'text-white/80' : 'text-[#8B95A1]'
                  }`}
                >
                  {preQuarterFilteredEvents.length}건
                </span>
              </button>
              {quarterlyBuckets.slice(0, 4).map((bucket) => {
                const active = quarterFilter === bucket.key;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() =>
                      setQuarterFilter((prev) =>
                        prev === bucket.key ? 'all' : bucket.key
                      )
                    }
                    className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 transition ${
                      active
                        ? 'bg-[#191F28] text-white'
                        : 'text-[#4E5968] active:bg-[#F2F4F6]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 text-[12px] font-bold">
                      <span>{bucket.shortLabel}</span>
                      {bucket.isCurrentQuarter && (
                        <span
                          aria-label="현재 분기"
                          className={`h-1.5 w-1.5 rounded-full ${
                            active ? 'bg-[#60A5FA]' : 'bg-[#00A870]'
                          }`}
                        />
                      )}
                    </span>
                    <span
                      className={`text-[10px] tabular-nums ${
                        active ? 'text-white/80' : 'text-[#8B95A1]'
                      }`}
                    >
                      {bucket.items.length}건
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ========================================================== */}
          {/* 데스크톱: 시간 흐름 4분기 미니맵 + 슬림 1줄 컨트롤 바      */}
          {/* ========================================================== */}
          <section className="space-y-3 bg-white px-4 py-3 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-4">
            {/* 데스크톱 4분기 시간 흐름 미니맵 (1분기 → 2분기 → 3분기 → 4분기) */}
            <div className="hidden md:block">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-[#4E5968]">
                  연간 분기 흐름 (클릭해 분기별 집중 보기)
                </span>
                {quarterFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setQuarterFilter('all')}
                    className="text-[11.5px] font-semibold text-[#3182F6] hover:underline"
                  >
                    전체 4분기 모아보기
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {quarterlyBuckets.map((bucket, idx) => {
                  const selected = quarterFilter === bucket.key;
                  const total = bucket.items.length;
                  const tfPct = total > 0 ? Math.round((bucket.tfCount / total) * 100) : 0;
                  const execPct = total > 0 ? 100 - tfPct : 0;

                  return (
                    <div key={bucket.key} className="relative flex items-stretch">
                      <button
                        type="button"
                        onClick={() =>
                          setQuarterFilter((prev) =>
                            prev === bucket.key ? 'all' : bucket.key
                          )
                        }
                        className={`flex w-full flex-col justify-between rounded-2xl border px-3.5 py-2.5 text-left transition ${
                          selected
                            ? 'border-[#191F28] bg-[#191F28] text-white shadow-xs'
                            : bucket.isCurrentQuarter
                            ? 'border-[#BFDBFE] bg-[#F5F9FF] hover:border-[#3182F6]'
                            : 'border-[#E5E8EB] bg-[#FAFBFD] hover:border-[#B0B8C1] hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`text-[13px] font-extrabold ${
                                selected ? 'text-white' : 'text-[#191F28]'
                              }`}
                            >
                              {bucket.fullLabel}
                            </span>
                            <span
                              className={`text-[11px] font-medium ${
                                selected ? 'text-white/70' : 'text-[#8B95A1]'
                              }`}
                            >
                              {bucket.monthsRange}
                            </span>
                          </div>
                          {bucket.isCurrentQuarter && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                selected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#E6F9F1] text-[#007A52]'
                              }`}
                            >
                              진행중
                            </span>
                          )}
                        </div>

                        {/* 2색 비율 바 (블루 TF / 바이올렛 임원) */}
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
                            className={`font-bold ${
                              selected ? 'text-white' : 'text-[#333D4B]'
                            }`}
                          >
                            {total}건{' '}
                            <span
                              className={`font-medium ${
                                selected ? 'text-white/75' : 'text-[#8B95A1]'
                              }`}
                            >
                              (TF {bucket.tfCount}·임원 {bucket.execCount})
                            </span>
                          </span>
                          <span
                            className={`font-semibold ${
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
                          className="pointer-events-none absolute top-1/2 -right-2 z-10 hidden h-3.5 w-3.5 -translate-y-1/2 text-[#C9CFD6] xl:block"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 공용 1줄 슬림 컨트롤 바 (2색 운영 필터 + 검색 + 태그 접기 + 데스크톱 보드/표 전환) */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between md:border-t md:border-[#F2F4F6] md:pt-3">
              <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                <button
                  type="button"
                  onClick={() => setModeFilter('all')}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    modeFilter === 'all'
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  전체 {termEvents.length}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setModeFilter((prev) => (prev === 'TF_LED' ? 'all' : 'TF_LED'))
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    modeFilter === 'TF_LED'
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#EEF5FF] text-[#1B64DA] hover:bg-[#DCEBFF]'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      modeFilter === 'TF_LED' ? 'bg-white' : 'bg-[#3182F6]'
                    }`}
                  />
                  <span>TF 주관 {fullStats.tfLedCount}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setModeFilter((prev) => (prev === 'EXEC_ONLY' ? 'all' : 'EXEC_ONLY'))
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    modeFilter === 'EXEC_ONLY'
                      ? 'bg-[#7C3AED] text-white'
                      : 'bg-[#F3E8FF] text-[#6D28D9] hover:bg-[#E9D5FF]'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      modeFilter === 'EXEC_ONLY' ? 'bg-white' : 'bg-[#7C3AED]'
                    }`}
                  />
                  <span>임원 주관 {fullStats.execOnlyCount}</span>
                </button>

                {tagCloud.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTagDrawerOpen((v) => !v)}
                    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[12px] font-semibold transition ${
                      selectedTag || tagDrawerOpen
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <Hash className="h-3 w-3 shrink-0" />
                    <span>{selectedTag ? selectedTag : '태그'}</span>
                    {selectedTag && (
                      <X
                        className="h-3 w-3 shrink-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTag(null);
                        }}
                      />
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-none">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="행사명 · 담당자 · #태그"
                    aria-label="연간 행사 검색"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-1.5 pr-8 pl-8 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="검색어 지우기"
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#8B95A1] hover:text-[#191F28]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* 데스크톱: 분기 보드 | 상세 표 전환 */}
                <div
                  role="group"
                  aria-label="연간계획 보기 방식"
                  className="hidden shrink-0 items-center rounded-xl bg-[#F2F4F6] p-0.5 md:inline-flex"
                >
                  <button
                    type="button"
                    onClick={() => setDesktopViewMode('board')}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                      desktopViewMode === 'board'
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#191F28]'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>분기 보드</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDesktopViewMode('table')}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[12px] font-bold transition ${
                      desktopViewMode === 'table'
                        ? 'bg-white text-[#191F28] shadow-2xs'
                        : 'text-[#6B7684] hover:text-[#191F28]'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    <span>상세 표</span>
                  </button>
                </div>
              </div>
            </div>

            {/* 접이식 연동 태그 필터 스트립 */}
            {tagDrawerOpen && tagCloud.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#F2F4F6] pt-2.5">
                {selectedTag && (
                  <button
                    type="button"
                    onClick={() => setSelectedTag(null)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#191F28] px-2 py-1 text-[11px] font-semibold text-white"
                  >
                    <span>#{selectedTag}</span>
                    <X className="h-3 w-3" />
                  </button>
                )}
                {tagCloud
                  .filter((t) => t.plainText !== selectedTag)
                  .slice(0, 18)
                  .map((tag) => {
                    const pal = COLOR_PALETTE[tag.colorToken] || COLOR_PALETTE.slate;
                    return (
                      <button
                        key={tag.plainText}
                        type="button"
                        onClick={() => setSelectedTag(tag.plainText)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition hover:opacity-85"
                        style={{
                          backgroundColor: pal.softBg,
                          color: pal.text,
                        }}
                      >
                        <span>{tag.label}</span>
                        {tag.count > 1 && (
                          <span className="opacity-70 tabular-nums">{tag.count}</span>
                        )}
                      </button>
                    );
                  })}
              </div>
            )}
          </section>

          {filteredEvents.length === 0 ? (
            <div className="bg-white p-4 md:bg-transparent md:p-0">
              <EmptyStateCard
                title="조건에 맞는 연간 행사 계획이 없습니다"
                description={
                  hasActiveFilters
                    ? '필터나 분기 선택을 초기화하면 전체 연간 행사 계획을 확인할 수 있습니다.'
                    : '행사 계획 추가 버튼으로 첫 회기 행사를 등록해 보세요.'
                }
                action={
                  hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-semibold text-white"
                    >
                      필터 초기화
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {/* ========================================================== */}
              {/* 모바일: 분기별 월단위 세로 타임라인 레일 + 탭 아코디언     */}
              {/* ========================================================== */}
              <div className="space-y-2 md:hidden">
                {visibleQuarters
                  .filter((b) => b.items.length > 0)
                  .map((bucket) => (
                    <section key={bucket.key} className="bg-white">
                      {/* 분기 헤더 */}
                      <div className="flex items-center justify-between border-b border-[#F2F4F6] bg-[#FAFBFD] px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[13.5px] font-extrabold text-[#191F28]">
                            {bucket.fullLabel}
                          </h3>
                          <span className="text-[11.5px] font-medium text-[#8B95A1]">
                            {bucket.monthsRange}
                          </span>
                          {bucket.isCurrentQuarter && (
                            <span className="rounded-full bg-[#E6F9F1] px-1.5 py-0.5 text-[10px] font-bold text-[#007A52]">
                              진행중
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11.5px] font-semibold text-[#6B7684] tabular-nums">
                          <span>
                            {bucket.items.length}건 · {formatBudgetCompact(bucket.budgetKrw)}
                          </span>
                        </div>
                      </div>

                      {/* 월별 세로 타임라인 레일 */}
                      <div className="divide-y divide-[#F2F4F6] px-4 py-2">
                        {bucket.monthGroups.map((mg) => (
                          <div key={mg.month} className="py-2.5 first:pt-1 last:pb-1">
                            <div className="mb-1.5 flex items-center gap-2">
                              <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968] tabular-nums">
                                {mg.monthLabel}
                              </span>
                              <span className="h-px flex-1 bg-[#F2F4F6]" />
                            </div>

                            <div className="ml-2 space-y-1.5 border-l-2 border-[#E5E8EB] pl-3">
                              {mg.events.map((evt) => {
                                const mode = getEventOperationMode(evt);
                                const modeMeta = OPERATION_MODE_META[mode];
                                const modeColor = getEventModeColorToken(evt);
                                const pal = COLOR_PALETTE[modeColor];
                                const expanded = expandedEventId === evt.id;
                                const isDone = evt.status === 'COMPLETED';
                                const shortOwner = getShortOwnerBadge(
                                  snapshot,
                                  activeTerm.id,
                                  evt
                                );
                                const tags = allEventTagsMap.get(evt.id) || [];

                                return (
                                  <div key={evt.id} className="relative">
                                    {/* 타임라인 2색 노드 점 */}
                                    <span
                                      aria-hidden="true"
                                      className="absolute top-3.5 -left-[17px] h-2.5 w-2.5 rounded-full border-2 border-white"
                                      style={{ backgroundColor: pal.dot }}
                                    />

                                    <div
                                      className={`rounded-2xl transition ${
                                        expanded ? 'bg-[#FAFBFD] p-2.5' : 'py-2'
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
                                        className="w-full text-left"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                            {isDone && (
                                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                                            )}
                                            <span
                                              className={`truncate text-[14.5px] font-bold ${
                                                isDone
                                                  ? 'text-[#6B7684]'
                                                  : 'text-[#191F28]'
                                              }`}
                                            >
                                              {evt.title}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-1">
                                            <RolePill
                                              label={mode === 'EXEC_ONLY' ? '임원' : 'TF'}
                                              colorToken={modeColor}
                                            />
                                            <ChevronDown
                                              className={`h-4 w-4 text-[#B0B8C1] transition-transform ${
                                                expanded ? 'rotate-180' : ''
                                              }`}
                                            />
                                          </div>
                                        </div>

                                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684] tabular-nums">
                                          <span className="font-semibold text-[#4E5968]">
                                            {formatDateRangeShort(
                                              evt.startDate,
                                              evt.endDate
                                            )}
                                          </span>
                                          <span className="text-[#D1D6DB]">·</span>
                                          <span className="truncate max-w-[140px]">
                                            {shortOwner}
                                          </span>
                                          {evt.planMeta?.estimatedBudgetKrw ? (
                                            <>
                                              <span className="text-[#D1D6DB]">·</span>
                                              <span className="font-semibold text-[#333D4B]">
                                                {formatBudgetCompact(
                                                  evt.planMeta.estimatedBudgetKrw
                                                )}
                                              </span>
                                            </>
                                          ) : null}
                                          {!isDone && (
                                            <>
                                              <span className="text-[#D1D6DB]">·</span>
                                              <span className="font-semibold text-[#1B64DA]">
                                                {formatDDayLabel(evt.startDate, today)}
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      </button>

                                      {/* 탭 시 펼쳐지는 상세 정보 & 바로가기 */}
                                      {expanded && (
                                        <div className="mt-2.5 space-y-2 border-t border-[#E5E8EB] pt-2.5">
                                          {(evt.planMeta?.purpose || evt.description) && (
                                            <p className="text-[12.5px] leading-relaxed text-[#4E5968] break-keep">
                                              {evt.planMeta?.purpose || evt.description}
                                            </p>
                                          )}
                                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#6B7684]">
                                            {evt.location && (
                                              <span className="inline-flex items-center gap-1">
                                                <MapPin className="h-3 w-3 text-[#8B95A1]" />
                                                {evt.location}
                                              </span>
                                            )}
                                            <span>
                                              {modeMeta.shortLabel} ·{' '}
                                              {evt.planMeta?.expectedHeadcount
                                                ? `약 ${evt.planMeta.expectedHeadcount}명`
                                                : evt.planMeta?.targetAudience || '청년부'}
                                            </span>
                                          </div>
                                          {tags.length > 0 && (
                                            <div className="flex flex-wrap gap-1">
                                              {tags.slice(0, 6).map((tag) =>
                                                renderTagPill(tag)
                                              )}
                                            </div>
                                          )}
                                          <div className="flex items-center justify-end gap-3 pt-1 text-[12px] font-bold">
                                            <button
                                              type="button"
                                              onClick={() => onSelectEvent(evt.id)}
                                              className="inline-flex items-center gap-0.5 text-[#333D4B]"
                                            >
                                              <span>작업실 열기</span>
                                              <ArrowUpRight className="h-3.5 w-3.5" />
                                            </button>
                                            {canEditPlan && (
                                              <button
                                                type="button"
                                                onClick={() => openEditPlanModal(evt)}
                                                className="text-[#3182F6]"
                                              >
                                                계획 수정
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>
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
              {/* 데스크톱 기본 뷰: 시간순 4분기 병렬 로드맵 보드 (Q1→Q4)     */}
              {/* ========================================================== */}
              {desktopViewMode === 'board' ? (
                <section
                  aria-label="분기별 연간 행사 로드맵 보드"
                  className={`hidden gap-3.5 md:grid ${
                    visibleQuarters.length === 1
                      ? 'grid-cols-1'
                      : 'md:grid-cols-2 xl:grid-cols-4'
                  }`}
                >
                  {visibleQuarters.map((bucket) => {
                    const isFocusedSingle = visibleQuarters.length === 1;

                    return (
                      <div
                        key={bucket.key}
                        className={`flex min-w-0 flex-col overflow-hidden rounded-3xl border bg-white ${
                          bucket.isCurrentQuarter
                            ? 'border-[#BFDBFE]'
                            : 'border-[#E5E8EB]'
                        }`}
                      >
                        {/* 분기 컬럼 헤더 */}
                        <div
                          className={`border-b px-4 py-3.5 ${
                            bucket.isCurrentQuarter
                              ? 'border-[#DBEAFE] bg-[#F5F9FF]'
                              : 'border-[#F2F4F6] bg-[#FAFBFD]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <h3 className="text-[15px] font-extrabold text-[#191F28]">
                                {bucket.fullLabel}
                              </h3>
                              <span className="text-[12px] font-semibold text-[#8B95A1]">
                                {bucket.monthsRange}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {bucket.isCurrentQuarter && (
                                <span className="rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                                  현재
                                </span>
                              )}
                              {canEditPlan && (
                                <button
                                  type="button"
                                  onClick={() => openCreatePlanModal(bucket.quarter)}
                                  title={`${bucket.fullLabel} 행사 추가`}
                                  aria-label={`${bucket.fullLabel} 행사 추가`}
                                  className="flex h-6 w-6 items-center justify-center rounded-lg bg-white text-[#6B7684] ring-1 ring-[#E5E8EB] transition hover:text-[#3182F6] hover:ring-[#3182F6]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                            <div className="flex items-center gap-2 font-semibold">
                              <span className="inline-flex items-center gap-1 text-[#1B64DA]">
                                <span className="h-2 w-2 rounded-full bg-[#3182F6]" />
                                TF {bucket.tfCount}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[#6D28D9]">
                                <span className="h-2 w-2 rounded-full bg-[#7C3AED]" />
                                임원 {bucket.execCount}
                              </span>
                            </div>
                            <span className="font-bold text-[#333D4B]">
                              {formatBudgetCompact(bucket.budgetKrw)}
                            </span>
                          </div>
                        </div>

                        {/* 분기 컬럼 본문 (월별 시간순 카드) */}
                        <div className="flex-1 space-y-3 p-3">
                          {bucket.monthGroups.length === 0 ? (
                            <div className="flex h-28 items-center justify-center rounded-2xl border border-dashed border-[#E5E8EB] bg-[#FAFBFD] px-3 text-center text-[12px] text-[#8B95A1]">
                              이 분기에 표시할 행사가 없습니다
                            </div>
                          ) : (
                            bucket.monthGroups.map((mg) => (
                              <div key={mg.month} className="space-y-2">
                                <div className="flex items-center gap-2 px-1">
                                  <span className="text-[11.5px] font-extrabold text-[#4E5968] tabular-nums">
                                    {mg.monthLabel}
                                  </span>
                                  <span className="h-px flex-1 bg-[#F2F4F6]" />
                                </div>

                                <div
                                  className={
                                    isFocusedSingle
                                      ? 'grid grid-cols-1 gap-2.5 lg:grid-cols-2'
                                      : 'space-y-2'
                                  }
                                >
                                  {mg.events.map((evt) => {
                                    const mode = getEventOperationMode(evt);
                                    const modeMeta = OPERATION_MODE_META[mode];
                                    const modeColor = getEventModeColorToken(evt);
                                    const pal = COLOR_PALETTE[modeColor];
                                    const isDone = evt.status === 'COMPLETED';
                                    const expanded =
                                      isFocusedSingle || expandedEventId === evt.id;
                                    const shortOwner = getShortOwnerBadge(
                                      snapshot,
                                      activeTerm.id,
                                      evt
                                    );
                                    const tags = allEventTagsMap.get(evt.id) || [];

                                    return (
                                      <article
                                        key={evt.id}
                                        className={`rounded-2xl border p-3 transition ${
                                          expanded && !isFocusedSingle
                                            ? 'border-[#3182F6] bg-[#FAFBFD] shadow-2xs'
                                            : isDone
                                            ? 'border-[#F2F4F6] bg-[#FAFBFD] hover:border-[#D1D6DB]'
                                            : 'border-[#E5E8EB] bg-white hover:border-[#B0B8C1]'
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
                                          className="block w-full text-left"
                                        >
                                          {/* 1행: 날짜 · 상태 + 2색 주관 배지 */}
                                          <div className="flex items-center justify-between gap-1.5">
                                            <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#4E5968] tabular-nums">
                                              <span
                                                aria-hidden="true"
                                                className="h-2 w-2 shrink-0 rounded-full"
                                                style={{ backgroundColor: pal.dot }}
                                              />
                                              <span>
                                                {formatDateRangeShort(
                                                  evt.startDate,
                                                  evt.endDate
                                                )}
                                              </span>
                                            </span>
                                            <RolePill
                                              label={modeMeta.shortLabel}
                                              colorToken={modeColor}
                                            />
                                          </div>

                                          {/* 2행: 행사명 */}
                                          <div className="mt-1.5 flex items-start gap-1.5">
                                            {isDone && (
                                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00A870]" />
                                            )}
                                            <h4
                                              className={`text-[13.5px] font-bold leading-snug break-keep ${
                                                isDone
                                                  ? 'text-[#6B7684]'
                                                  : 'text-[#191F28]'
                                              }`}
                                            >
                                              {evt.title}
                                            </h4>
                                          </div>

                                          {/* 3행: 핵심 담당 + 예산 / D-Day */}
                                          <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] text-[#6B7684] tabular-nums">
                                            <span className="truncate font-medium">
                                              {shortOwner}
                                            </span>
                                            <span className="shrink-0 font-bold text-[#333D4B]">
                                              {evt.planMeta?.estimatedBudgetKrw
                                                ? formatBudgetCompact(
                                                    evt.planMeta.estimatedBudgetKrw
                                                  )
                                                : isDone
                                                ? '완료'
                                                : formatDDayLabel(evt.startDate, today)}
                                            </span>
                                          </div>
                                        </button>

                                        {/* 클릭 시 펼쳐지는 상세 요약 + 바로가기 */}
                                        {expanded && (
                                          <div className="mt-2.5 space-y-2 border-t border-[#E5E8EB] pt-2.5">
                                            {(evt.planMeta?.purpose ||
                                              evt.description) && (
                                              <p className="text-[12px] leading-relaxed text-[#4E5968] break-keep">
                                                {evt.planMeta?.purpose ||
                                                  evt.description}
                                              </p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#6B7684] tabular-nums">
                                              {evt.location && (
                                                <span className="inline-flex items-center gap-0.5">
                                                  <MapPin className="h-3 w-3 text-[#8B95A1]" />
                                                  {evt.location}
                                                </span>
                                              )}
                                              {evt.planMeta?.expectedHeadcount ? (
                                                <span>
                                                  약 {evt.planMeta.expectedHeadcount}명
                                                </span>
                                              ) : null}
                                              {!isDone && (
                                                <span className="font-semibold text-[#1B64DA]">
                                                  {formatDDayLabel(evt.startDate, today)}
                                                </span>
                                              )}
                                            </div>
                                            {tags.length > 0 && (
                                              <div className="flex flex-wrap gap-1">
                                                {tags
                                                  .filter((t) => t.kind !== 'operation')
                                                  .slice(0, 5)
                                                  .map((tag) => renderTagPill(tag))}
                                              </div>
                                            )}
                                            <div className="flex items-center justify-between gap-2 pt-1">
                                              <button
                                                type="button"
                                                onClick={() => onSelectEvent(evt.id)}
                                                className="inline-flex items-center gap-0.5 text-[11.5px] font-bold text-[#3182F6] hover:underline"
                                              >
                                                <span>작업실 열기</span>
                                                <ArrowUpRight className="h-3.5 w-3.5" />
                                              </button>
                                              {canEditPlan && (
                                                <button
                                                  type="button"
                                                  onClick={() => openEditPlanModal(evt)}
                                                  className="rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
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
                /* 데스크톱 보조 뷰: 분기 구분선이 포함된 공문서형 상세 표     */
                /* ========================================================== */
                <section className="hidden overflow-hidden rounded-3xl border border-[#E5E8EB] bg-white md:block">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-[#E5E8EB] bg-[#F9FAFB] text-[12px] font-bold text-[#4E5968]">
                          <th className="w-[74px] px-4 py-3 text-center whitespace-nowrap">
                            월
                          </th>
                          <th className="w-[164px] px-3 py-3 whitespace-nowrap">
                            일정 · 장소
                          </th>
                          <th className="min-w-[230px] px-3 py-3">
                            행사명 · 목적 및 주요 내용
                          </th>
                          <th className="w-[106px] px-3 py-3 whitespace-nowrap">
                            주관 · 분류
                          </th>
                          <th className="w-[132px] px-3 py-3 whitespace-nowrap">
                            대상 · 인원 · 예산
                          </th>
                          <th className="min-w-[200px] px-3 py-3">
                            담당 · 연동 태그
                          </th>
                          <th className="w-[96px] px-3 py-3 text-right whitespace-nowrap">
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
                                  colSpan={7}
                                  className="px-4 py-2 text-[12px] font-extrabold text-[#191F28]"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <span>
                                        {bucket.fullLabel} ({bucket.monthsRange})
                                      </span>
                                      <span className="font-semibold text-[#6B7684] tabular-nums">
                                        {bucket.items.length}건 · TF {bucket.tfCount} · 임원{' '}
                                        {bucket.execCount}
                                      </span>
                                    </div>
                                    <span className="font-bold text-[#1B64DA] tabular-nums">
                                      분기 소계 {formatKrw(bucket.budgetKrw)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                              {bucket.items.map((evt) => {
                                const q = getQuarterInfo(evt.startDate);
                                const mode = getEventOperationMode(evt);
                                const modeMeta = OPERATION_MODE_META[mode];
                                const modeColor = getEventModeColorToken(evt);
                                const pal = COLOR_PALETTE[modeColor];
                                const cat = evt.planMeta?.category
                                  ? EVENT_CATEGORY_META[evt.planMeta.category]
                                  : EVENT_CATEGORY_META.ETC;
                                const tags = allEventTagsMap.get(evt.id) || [];

                                return (
                                  <tr
                                    key={evt.id}
                                    className="align-top transition hover:bg-[#FAFBFD]"
                                  >
                                    <td className="px-4 py-3.5 text-center whitespace-nowrap">
                                      <div className="text-[12.5px] font-bold text-[#191F28] tabular-nums">
                                        {q.monthLabel}
                                      </div>
                                    </td>

                                    <td className="px-3 py-3.5">
                                      <div className="text-[12.5px] font-bold text-[#191F28] tabular-nums whitespace-nowrap">
                                        {formatDateRangeShort(evt.startDate, evt.endDate)}
                                      </div>
                                      <div className="mt-0.5 text-[11.5px] font-medium text-[#6B7684] truncate max-w-[152px]">
                                        {evt.location || '장소 미정'}
                                      </div>
                                      <div className="mt-1 text-[11px] font-semibold text-[#8B95A1] tabular-nums">
                                        {formatDDayLabel(evt.startDate, today)}
                                      </div>
                                    </td>

                                    <td className="px-3 py-3.5">
                                      <button
                                        type="button"
                                        onClick={() => onSelectEvent(evt.id)}
                                        className="group inline-flex items-center gap-2 text-left"
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="h-2 w-2 shrink-0 rounded-full"
                                          style={{ backgroundColor: pal.dot }}
                                        />
                                        <span className="text-[14px] font-bold text-[#191F28] break-keep group-hover:text-[#1B64DA]">
                                          {evt.title}
                                        </span>
                                      </button>
                                      <p className="mt-1 text-[12.5px] leading-relaxed text-[#4E5968] break-keep">
                                        {evt.planMeta?.purpose || evt.description || '-'}
                                      </p>
                                      {evt.planMeta?.notes && (
                                        <p className="mt-1 text-[11.5px] text-[#8B95A1] break-keep">
                                          ※ {evt.planMeta.notes}
                                        </p>
                                      )}
                                    </td>

                                    <td className="px-3 py-3.5 whitespace-nowrap">
                                      <RolePill
                                        label={modeMeta.shortLabel}
                                        colorToken={modeColor}
                                      />
                                      <div className="mt-1.5 text-[11.5px] font-medium text-[#6B7684]">
                                        {cat.label}
                                      </div>
                                    </td>

                                    <td className="px-3 py-3.5">
                                      <div className="text-[12.5px] font-semibold text-[#333D4B] break-keep">
                                        {evt.planMeta?.targetAudience || '청년부 전체'}
                                      </div>
                                      <div className="mt-0.5 text-[11.5px] text-[#6B7684] tabular-nums">
                                        {evt.planMeta?.expectedHeadcount
                                          ? `약 ${evt.planMeta.expectedHeadcount}명`
                                          : '인원 미정'}
                                      </div>
                                      <div className="mt-1 text-[12.5px] font-bold text-[#191F28] tabular-nums whitespace-nowrap">
                                        {formatKrw(evt.planMeta?.estimatedBudgetKrw)}
                                      </div>
                                    </td>

                                    <td className="px-3 py-3.5">
                                      <p className="mb-1 text-[11.5px] font-semibold text-[#4E5968] break-keep">
                                        {getEventOwnerSummaryText(
                                          snapshot,
                                          activeTerm.id,
                                          evt
                                        )}
                                      </p>
                                      <div className="flex flex-wrap gap-1">
                                        {tags
                                          .filter((t) => t.kind !== 'operation')
                                          .map((tag) => renderTagPill(tag))}
                                      </div>
                                    </td>

                                    <td className="px-3 py-3.5 text-right whitespace-nowrap">
                                      <div className="flex flex-col items-end gap-1.5">
                                        {canEditPlan && (
                                          <button
                                            type="button"
                                            onClick={() => openEditPlanModal(evt)}
                                            className="rounded-lg bg-[#F2F4F6] px-2.5 py-1 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                                          >
                                            계획 수정
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => onSelectEvent(evt.id)}
                                          className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-[#3182F6] hover:underline"
                                        >
                                          <span>작업실 열기</span>
                                          <ArrowUpRight className="h-3 w-3" />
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
                        <tr className="border-t border-[#E5E8EB] bg-[#FAFBFD] text-[12.5px] font-bold text-[#191F28]">
                          <td colSpan={4} className="px-4 py-3">
                            합계 · 표시된 행사 {filteredStats.totalEvents}건 (TF 주관{' '}
                            {filteredStats.tfLedCount} · 임원 주관{' '}
                            {filteredStats.execOnlyCount})
                          </td>
                          <td className="px-3 py-3 tabular-nums whitespace-nowrap">
                            <div>
                              {filteredStats.totalHeadcount > 0
                                ? `총 ${filteredStats.totalHeadcount.toLocaleString('ko-KR')}명`
                                : '-'}
                            </div>
                            <div className="text-[#1B64DA]">
                              {formatKrw(filteredStats.totalBudgetKrw)}
                            </div>
                          </td>
                          <td colSpan={2} className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={onOpenRoster}
                              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#3182F6] hover:underline"
                            >
                              <Users className="h-3.5 w-3.5" />
                              <span>TF 자원·매칭 보드에서 배정 수정 →</span>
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
        title="연간계획안 자동 서식화"
        subtitle="입력된 행사 계획과 TF·임원 연동 태그를 원하는 보고·공유 서식으로 즉시 변환합니다."
        wide
      >
        <div className="space-y-4">
          {hasActiveFilters && (
            <TdsSwitch
              checked={exportFilteredOnly}
              onChange={setExportFilteredOnly}
              label={`현재 필터된 행사만 출력 (${filteredEvents.length}건)`}
              description={`끄면 이번 회기 전체 ${termEvents.length}개 행사가 모두 포함됩니다.`}
            />
          )}

          {/* 출력 서식 4종 밑줄 탭 */}
          <div
            role="tablist"
            className="grid grid-cols-4 border-b border-[#E5E8EB]"
          >
            {(
              [
                ['print', 'A4 인쇄·PDF'],
                ['kakao', '카톡·주보'],
                ['markdown', '노션·표'],
                ['csv', '엑셀 CSV'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={exportTab === key}
                onClick={() => setExportTab(key)}
                className={`border-b-2 py-2.5 text-center text-[12.5px] transition sm:text-[13.5px] ${
                  exportTab === key
                    ? 'border-[#191F28] font-bold text-[#191F28]'
                    : 'border-transparent font-medium text-[#8B95A1]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {exportTab === 'print' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E8EB] pb-3">
                  <div>
                    <p className="text-[11px] font-bold text-[#3182F6]">
                      A4 가로 공문서 서식 미리보기
                    </p>
                    <h3 className="mt-0.5 text-[16px] font-extrabold text-[#191F28]">
                      {activeTerm.name} 연간 행사 계획안
                    </h3>
                    {activeTerm.themeTitle && (
                      <p className="mt-0.5 text-[12px] text-[#4E5968]">
                        표어: {activeTerm.themeTitle}
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-3 divide-x divide-[#D1D6DB] rounded-lg border border-[#D1D6DB] bg-white text-center text-[10.5px] text-[#6B7684]">
                    <div className="px-3 py-1">
                      <div className="font-semibold">작성</div>
                      <div className="h-5" />
                    </div>
                    <div className="px-3 py-1">
                      <div className="font-semibold">회장</div>
                      <div className="h-5" />
                    </div>
                    <div className="px-3 py-1">
                      <div className="font-semibold">교역자</div>
                      <div className="h-5" />
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 text-[12px] text-[#4E5968]">
                  <p>
                    • 포함 항목: 결재란(작성·회장·교역자), 회기 표어/목표, 총 행사·예산 요약, 분기별 일정표,{' '}
                    <strong className="text-[#191F28]">TF·임원 연동 자동 태그</strong>
                    {termRotations.length > 0 && (
                      <>
                        ,{' '}
                        <strong className="text-[#191F28]">
                          정기 순번표 ({termRotations.length}종)
                        </strong>
                      </>
                    )}
                    , 합계 행
                  </p>
                  <p>
                    • 출력 대상:{' '}
                    <strong className="text-[#191F28] tabular-nums">
                      {exportTargetEvents.length}개 행사
                    </strong>{' '}
                    (예상 예산 합계{' '}
                    {formatKrw(
                      exportTargetEvents.reduce(
                        (s, e) => s + (e.planMeta?.estimatedBudgetKrw || 0),
                        0
                      )
                    )}
                    )
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  <Printer className="h-4 w-4" />
                  <span>A4 인쇄 / PDF로 저장</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadAnnualPlanHtml(snapshot, activeTerm, exportTargetEvents);
                    onToast('A4 공문서 HTML 파일을 다운로드했습니다.');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-bold text-[#191F28] transition hover:bg-[#F9FAFB]"
                >
                  <FileText className="h-4 w-4" />
                  <span>독립 HTML 문서 다운로드</span>
                </button>
              </div>
            </div>
          )}

          {exportTab === 'kakao' && (
            <div className="space-y-3">
              <pre className="max-h-72 overflow-auto rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] p-3.5 text-[12px] leading-relaxed whitespace-pre-wrap text-[#191F28]">
                {kakaoPreview}
              </pre>
              <button
                type="button"
                onClick={() => void handleCopyText(kakaoPreview, '카톡·주보 공지용')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <Copy className="h-4 w-4" />
                <span>카톡 · 주보 서식 전체 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'markdown' && (
            <div className="space-y-3">
              <pre className="max-h-72 overflow-auto rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] p-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[#191F28]">
                {markdownPreview}
              </pre>
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(markdownPreview, '노션·회의록 마크다운')
                }
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-[#191F28] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#333D4B]"
              >
                <Copy className="h-4 w-4" />
                <span>노션 · 마크다운 표 복사</span>
              </button>
            </div>
          )}

          {exportTab === 'csv' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4 text-[12.5px] leading-relaxed text-[#4E5968]">
                <p className="font-bold text-[#191F28]">
                  엑셀 · Google 스프레드시트 바로 열기 지원 (UTF-8 BOM)
                </p>
                <p className="mt-1">
                  분기, 월, 시작/종료일, 행사명, 분류, 운영방식(TF 주관 / 임원 주관), 장소, 대상, 예상 인원, 예상 예산(원), 목적, 담당 TF/임원,{' '}
                  <strong className="text-[#191F28]">자동생성 태그</strong>, 진척률, 비고가 16개 컬럼으로 자동 정리됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadAnnualPlanCsv(snapshot, activeTerm, exportTargetEvents);
                  onToast('엑셀 호환 CSV 파일을 다운로드했습니다.');
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-[#00A870] px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-[#008C5D]"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>
                  연간계획안 CSV 다운로드 ({exportTargetEvents.length}건)
                </span>
              </button>
            </div>
          )}
        </div>
      </TdsModal>

      {/* 2. 회기 표어 · 연간 목표 편집 모달 */}
      <TdsModal
        open={termHeaderOpen}
        onClose={() => setTermHeaderOpen(false)}
        title="연간계획안 표어 · 목표 편집"
        subtitle={`${activeTerm.name} 문서 상단과 자동 출력 서식에 반영됩니다.`}
      >
        <form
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
          <div>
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
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              연간 핵심 사역 목표
            </label>
            <textarea
              rows={3}
              value={draftGoal}
              onChange={(e) => setDraftGoal(e.target.value)}
              placeholder="예배 회복과 체계적인 TF·임원 협업을 통한 연간 사역 목표를 적어주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div>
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
          <button
            type="submit"
            className="w-full rounded-2xl bg-[#191F28] py-3 text-[14px] font-bold text-white"
          >
            표어 · 목표 저장
          </button>
        </form>
      </TdsModal>

      {/* 3. 행사 연간계획 추가 / 편집 모달 (TF 주관 블루 vs 임원 주관 바이올렛 자동 색상) */}
      <TdsModal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title={editingEvent ? '행사 연간계획 편집' : '새 행사 연간계획 추가'}
        subtitle="운영 방식(TF 주관 / 임원 주관)에 따라 행사 색깔 태그와 TF 보드가 자동 연동됩니다."
        wide
      >
        <form onSubmit={handleSaveEventPlan} className="space-y-4">
          {/* 운영 방식 2분할 선택 (색깔 태그 자동 매핑) */}
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              행사 운영 방식 (색깔 태그 자동 지정)
            </label>
            <div className="grid grid-cols-2 gap-2">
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
                    className={`rounded-2xl border p-3 text-left transition ${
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
                        className="inline-flex items-center gap-1.5 text-[13.5px] font-bold"
                        style={{ color: active ? pal.text : '#191F28' }}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: pal.dot }}
                        />
                        <span>{meta.shortLabel}</span>
                      </span>
                      {active && (
                        <Check className="h-4 w-4" style={{ color: pal.bg }} />
                      )}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-snug text-[#6B7684] break-keep">
                      {meta.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
            <div>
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
            <div>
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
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
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                종료일
              </label>
              <input
                type="date"
                required
                value={fEndDate}
                onChange={(e) => setFEndDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold"
              />
            </div>
            <div>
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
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
            <div>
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
            <div>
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

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              행사 목적 및 주요 내용
            </label>
            <textarea
              rows={2}
              value={fPurpose}
              onChange={(e) => setFPurpose(e.target.value)}
              placeholder="행사의 핵심 목적과 주요 프로그램 구성을 간략히 적어주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          {/* 운영 방식별 세부 설정 */}
          {fOperationMode === 'EXEC_ONLY' ? (
            <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
              <p className="text-[12.5px] font-bold text-[#191F28]">
                주관 {ROLE_TERMS.standingPosition} 선택 (미선택 시 전체 {ROLE_TERMS.standingGroup}으로 표기)
              </p>
              <div className="flex flex-wrap gap-1.5">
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
                      className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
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
                  <div>
                    <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                      플레이북 템플릿 (선택)
                    </label>
                    <select
                      value={fTemplateId}
                      onChange={(e) => setFTemplateId(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold"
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
                label="리더십 TF 자원 모집 열기"
                description="TF 자원 보드에서 리더들이 직접 참여를 신청할 수 있습니다."
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                비고 / 참고 메모 (선택)
              </label>
              <input
                type="text"
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="예: 우천 시 실내 대체, 교역자 확인 필요"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                추가 보조 태그 (쉼표로 구분, 선택)
              </label>
              <input
                type="text"
                value={fCustomTagsText}
                onChange={(e) => setFCustomTagsText(e.target.value)}
                placeholder="예: 연합집회, 외부강사"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* 실시간 연동 태그 미리보기 */}
          <div className="rounded-2xl bg-[#F7F8FA] px-3.5 py-3">
            <p className="text-[11.5px] font-semibold text-[#6B7684]">
              연동되어 자동 생성될 태그 미리보기
            </p>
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
                eventId={editingEvent.id}
                currentMemberId={currentMember.id}
                enabled={fPushEnabled}
                onChangeEnabled={setFPushEnabled}
                selectedGroups={fPushGroups}
                onChangeGroups={setFPushGroups}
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

          <div className="flex flex-col gap-2 sm:flex-row">
            {editingEvent && (
              <button
                type="button"
                onClick={() => {
                  setEventModalOpen(false);
                  onSelectEvent(editingEvent.id);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#333D4B]"
              >
                <span>행사 작업실 열기</span>
                <ArrowUpRight className="h-4 w-4" />
              </button>
            )}
            <button
              type="submit"
              className="min-h-[44px] flex-1 rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              {editingEvent
                ? fPushEnabled
                  ? '저장 후 변경 내용 푸시'
                  : '연간계획 저장하기'
                : '행사 연간계획 등록하기'}
            </button>
          </div>
        </form>
      </TdsModal>
    </div>
  );
};
