import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  Download,
  ExternalLink,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Send,
  Table2,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  FiscalTerm,
  RotationCadence,
  RotationSchedule,
  RotationSlot,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import {
  applyBulkNamesToSlots,
  applyRoundRobinMembers,
  buildMonthlyRotationSlots,
  buildRotationNotificationContent,
  buildWeeklySundaySlots,
  findUpcomingRotationSlots,
  getTermRotationSchedules,
  resolveRotationSlot,
  ROTATION_CADENCE_LABEL,
} from '../utils/rotationEngine';
import { getQuarterInfo } from '../utils/planTagEngine';
import { isValidIsoDate, todayPlainDateIso } from '../utils/temporalBridge';
import { ModalActionBar, TdsModal } from './TdsModal';
import { RotationSheetDemoModal } from './RotationSheetDemoModal';
import { ColorTokenPicker, ResponsiveTabStrip } from './UiPrimitives';

interface RotationSchedulePanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canEdit: boolean;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendRotationReminders: (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => Promise<void>;
  /** 연동된 Google Sheets의 '5_정기순번표' 탭 바로 열기 (데모 시 'demo_modal' 반환) */
  onOpenRotationSheet?: () => Promise<'opened' | 'demo_modal' | 'error'>;
  /** '5_정기순번표' 탭 단독 Push/Pull 동기화 */
  onSyncRotationSheet?: (direction: 'push' | 'pull') => Promise<void>;
  /** 데모 시트 편집기에서 수정한 행 데이터를 실제 병합 엔진으로 반영 */
  onApplyRotationSheetRows?: (rows: string[][]) => void;
  onToast: (message: string) => void;
}

type SlotAssignMode = 'leader' | 'external' | 'skip';

const STARTER_PRESETS: Array<{
  title: string;
  cadence: RotationCadence;
  metaLabel: string;
  description: string;
  colorToken: ColorToken;
}> = [
  {
    title: '월말 기도회 순서',
    cadence: 'MONTHLY',
    metaLabel: '1~12월 · 12칸',
    description: '',
    colorToken: 'amber',
  },
  {
    title: '주일 대표기도 순서',
    cadence: 'WEEKLY',
    metaLabel: '매주 주일 · 52주',
    description: '',
    colorToken: 'blue',
  },
  {
    title: '주일 간증 순서',
    cadence: 'WEEKLY',
    metaLabel: '매주 주일 · 52주',
    description: '',
    colorToken: 'emerald',
  },
];

export const RotationSchedulePanel: React.FC<RotationSchedulePanelProps> = ({
  snapshot,
  activeTerm,
  canEdit,
  onUpdateSnapshot,
  onSendRotationReminders,
  onOpenRotationSheet,
  onSyncRotationSheet,
  onApplyRotationSheetRows,
  onToast,
}) => {
  const idPrefix = useId();
  const createFormId = `${idPrefix}-create-form`;
  const slotFormId = `${idPrefix}-slot-form`;
  const todayIso = todayPlainDateIso();

  const schedules = useMemo(
    () => getTermRotationSchedules(snapshot, activeTerm),
    [snapshot, activeTerm]
  );

  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    schedules[0]?.id || ''
  );
  const activeSchedule =
    schedules.find((s) => s.id === selectedScheduleId) || schedules[0] || null;

  // 필터/검색
  const [quarterFilter, setQuarterFilter] = useState<
    'all' | '1' | '2' | '3' | '4' | 'missing_leader'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  // 새 순번표 모달
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCadence, setNewCadence] = useState<RotationCadence>('MONTHLY');
  const [newDesc, setNewDesc] = useState('');
  const [newColor, setNewColor] = useState<ColorToken>('blue');

  // 개별 슬롯 편집 모달
  const [editingSlot, setEditingSlot] = useState<RotationSlot | null>(null);
  const [slotMode, setSlotMode] = useState<SlotAssignMode>('leader');
  const [slotLabel, setSlotLabel] = useState('');
  const [slotDateIso, setSlotDateIso] = useState('');
  const [slotMemberId, setSlotMemberId] = useState('');
  const [slotExternalName, setSlotExternalName] = useState('');
  const [slotNotifyLeaderId, setSlotNotifyLeaderId] = useState('');
  const [slotNote, setSlotNote] = useState('');

  // 빠른 채우기 모달 (명단 붙여넣기 / 리더 자동 순환)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkTab, setBulkTab] = useState<'paste' | 'round_robin'>('paste');
  const [bulkText, setBulkText] = useState('');
  const [bulkFallbackLeaderId, setBulkFallbackLeaderId] = useState('');
  const [roundRobinMemberIds, setRoundRobinMemberIds] = useState<string[]>([]);

  // 다가오는 순서 알림 미리보기 모달
  const [notifyPreviewOpen, setNotifyPreviewOpen] = useState(false);
  const [notifyTargetSlots, setNotifyTargetSlots] = useState<RotationSlot[]>([]);
  const [sendingNotify, setSendingNotify] = useState(false);

  // 시트 연동 · 더보기 메뉴 상태
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetPullBannerOpen, setSheetPullBannerOpen] = useState(false);
  const [demoSheetOpen, setDemoSheetOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!moreMenuRef.current?.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreMenuOpen]);

  const handleOpenSheetClick = async () => {
    if (!onOpenRotationSheet || sheetBusy) return;
    setSheetBusy(true);
    try {
      const outcome = await onOpenRotationSheet();
      if (outcome === 'demo_modal') {
        setDemoSheetOpen(true);
      } else if (outcome === 'opened') {
        setSheetPullBannerOpen(true);
      }
    } finally {
      setSheetBusy(false);
    }
  };

  const handleSyncSheetClick = async (direction: 'push' | 'pull') => {
    if (!onSyncRotationSheet || sheetBusy) return;
    setSheetBusy(true);
    try {
      await onSyncRotationSheet(direction);
      if (direction === 'pull') {
        setSheetPullBannerOpen(false);
      }
    } finally {
      setSheetBusy(false);
    }
  };

  // 빠른 채우기 실시간 매칭 미리보기 집계
  const bulkLivePreview = useMemo(() => {
    if (!activeSchedule || !bulkText.trim()) return null;
    return applyBulkNamesToSlots(
      activeSchedule.slots,
      bulkText,
      snapshot.members,
      bulkFallbackLeaderId || undefined
    );
  }, [activeSchedule, bulkText, snapshot.members, bulkFallbackLeaderId]);

  const createSchedule = (preset: {
    title: string;
    cadence: RotationCadence;
    description: string;
    colorToken: ColorToken;
  }) => {
    const slots =
      preset.cadence === 'MONTHLY'
        ? buildMonthlyRotationSlots(activeTerm.startDate)
        : preset.cadence === 'WEEKLY'
        ? buildWeeklySundaySlots(activeTerm.startDate, activeTerm.endDate)
        : [
            { id: createId('rslot'), label: '1회차', assigneeName: '' },
            { id: createId('rslot'), label: '2회차', assigneeName: '' },
            { id: createId('rslot'), label: '3회차', assigneeName: '' },
            { id: createId('rslot'), label: '4회차', assigneeName: '' },
          ];

    const created: RotationSchedule = {
      id: createId('rot'),
      termId: activeTerm.id,
      title: preset.title.trim(),
      cadence: preset.cadence,
      description: preset.description.trim(),
      colorToken: preset.colorToken,
      slots,
      sortOrder: schedules.length + 1,
    };

    onUpdateSnapshot((prev) => ({
      ...prev,
      rotationSchedules: [...(prev.rotationSchedules || []), created],
    }));
    setSelectedScheduleId(created.id);
    setQuarterFilter('all');
    onToast(`"${created.title}" 순번표(${slots.length}칸)를 생성했습니다.`);
  };

  const openSlotEditor = (slot: RotationSlot) => {
    const resolved = resolveRotationSlot(snapshot.members, slot);
    setEditingSlot(slot);
    setSlotLabel(slot.label);
    setSlotDateIso(slot.dateIso || '');
    setSlotNote(slot.note || '');

    if (resolved.isSkipped) {
      setSlotMode('skip');
      setSlotMemberId(snapshot.members[0]?.id || '');
      setSlotExternalName('');
      setSlotNotifyLeaderId(snapshot.members[0]?.id || '');
    } else if (resolved.isExternalMember) {
      setSlotMode('external');
      setSlotExternalName(resolved.displayName);
      setSlotNotifyLeaderId(
        slot.notifyLeaderMemberId || snapshot.members[0]?.id || ''
      );
      setSlotMemberId(snapshot.members[0]?.id || '');
    } else {
      setSlotMode('leader');
      setSlotMemberId(slot.memberId || snapshot.members[0]?.id || '');
      setSlotExternalName('');
      setSlotNotifyLeaderId(snapshot.members[0]?.id || '');
    }
  };

  const saveEditingSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSchedule || !editingSlot) return;

    let nextSlot: RotationSlot = {
      ...editingSlot,
      label: slotLabel.trim() || editingSlot.label,
      dateIso: isValidIsoDate(slotDateIso) ? slotDateIso : undefined,
      note: slotNote.trim() || undefined,
    };

    if (slotMode === 'skip') {
      nextSlot = {
        ...nextSlot,
        memberId: undefined,
        assigneeName: '-',
        notifyLeaderMemberId: undefined,
      };
    } else if (slotMode === 'leader') {
      const m = snapshot.members.find((mem) => mem.id === slotMemberId);
      nextSlot = {
        ...nextSlot,
        memberId: m?.id,
        assigneeName: m?.name || '',
        notifyLeaderMemberId: undefined,
      };
    } else {
      const trimmedExt = slotExternalName.trim();
      nextSlot = {
        ...nextSlot,
        memberId: undefined,
        assigneeName: trimmedExt,
        notifyLeaderMemberId: trimmedExt ? slotNotifyLeaderId || undefined : undefined,
      };
    }

    onUpdateSnapshot((prev) => ({
      ...prev,
      rotationSchedules: (prev.rotationSchedules || []).map((sched) =>
        sched.id === activeSchedule.id
          ? {
              ...sched,
              slots: sched.slots.map((s) => (s.id === editingSlot.id ? nextSlot : s)),
            }
          : sched
      ),
    }));
    setEditingSlot(null);
    onToast(`${nextSlot.label} 순번 담당을 저장했습니다.`);
  };

  const scheduleStats = useMemo(() => {
    if (!activeSchedule) {
      return { assigned: 0, directLeader: 0, externalRelayed: 0, missingLeader: 0 };
    }
    let assigned = 0;
    let directLeader = 0;
    let externalRelayed = 0;
    let missingLeader = 0;
    activeSchedule.slots.forEach((slot) => {
      const r = resolveRotationSlot(snapshot.members, slot);
      if (r.isEmpty || r.isSkipped) return;
      assigned += 1;
      if (r.directMember) directLeader += 1;
      else if (r.viaLeaderRelay) externalRelayed += 1;
      else missingLeader += 1;
    });
    return { assigned, directLeader, externalRelayed, missingLeader };
  }, [activeSchedule, snapshot.members]);

  const filteredSlots = useMemo(() => {
    if (!activeSchedule) return [];
    const q = searchQuery.trim().toLowerCase();
    return activeSchedule.slots.filter((slot) => {
      const resolved = resolveRotationSlot(snapshot.members, slot);
      if (quarterFilter === 'missing_leader') {
        if (!(resolved.isExternalMember && !resolved.notifyLeader)) return false;
      } else if (
        quarterFilter !== 'all' &&
        slot.dateIso &&
        isValidIsoDate(slot.dateIso)
      ) {
        const qi = getQuarterInfo(slot.dateIso);
        if (String(qi.quarter) !== quarterFilter) return false;
      }
      if (q) {
        const haystack = [
          slot.label,
          resolved.displayName,
          resolved.notifyLeader?.name || '',
          slot.note || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [activeSchedule, quarterFilter, searchQuery, snapshot.members]);

  const openUpcomingNotifyModal = () => {
    if (!activeSchedule) return;
    const upcoming = findUpcomingRotationSlots(activeSchedule, 14, todayIso);
    const actionable = upcoming.filter((slot) => {
      const r = resolveRotationSlot(snapshot.members, slot);
      return !r.isEmpty && !r.isSkipped;
    });
    if (actionable.length === 0) {
      const firstAssignable = activeSchedule.slots.find((slot) => {
        const r = resolveRotationSlot(snapshot.members, slot);
        return Boolean(r.recipientMemberId);
      });
      if (!firstAssignable) {
        onToast('알림을 발송할 배정된 순번이 아직 없습니다.');
        return;
      }
      setNotifyTargetSlots([firstAssignable]);
    } else {
      setNotifyTargetSlots(actionable);
    }
    setNotifyPreviewOpen(true);
  };

  // 슬롯 편집 모달용 드래프트 알림 미리보기
  const editingSlotPreview = useMemo(() => {
    if (!editingSlot || !activeSchedule) return null;
    const draftSlot: RotationSlot = {
      ...editingSlot,
      label: slotLabel.trim() || editingSlot.label,
      dateIso: isValidIsoDate(slotDateIso) ? slotDateIso : undefined,
      memberId: slotMode === 'leader' ? slotMemberId : undefined,
      assigneeName:
        slotMode === 'skip'
          ? '-'
          : slotMode === 'leader'
          ? snapshot.members.find((m) => m.id === slotMemberId)?.name || ''
          : slotExternalName.trim(),
      notifyLeaderMemberId:
        slotMode === 'external' ? slotNotifyLeaderId || undefined : undefined,
    };
    const preview = buildRotationNotificationContent(
      activeSchedule,
      draftSlot,
      snapshot.members
    );
    return preview ? { draftSlot, preview } : null;
  }, [
    editingSlot,
    activeSchedule,
    slotLabel,
    slotDateIso,
    slotMode,
    slotMemberId,
    slotExternalName,
    slotNotifyLeaderId,
    snapshot.members,
  ]);

  const selectedRelayLeader = useMemo(
    () => snapshot.members.find((m) => m.id === slotNotifyLeaderId),
    [snapshot.members, slotNotifyLeaderId]
  );

  const createModal = (
    <TdsModal
      open={createOpen}
      onClose={() => setCreateOpen(false)}
      title="새 순번표 만들기"
      contextMeta={
        <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
          {activeTerm.name}
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="submit"
              form={createFormId}
              className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              순번표 생성
            </button>
          }
        />
      }
    >
      <form
        id={createFormId}
        onSubmit={(e) => {
          e.preventDefault();
          if (!newTitle.trim()) return;
          createSchedule({
            title: newTitle.trim(),
            cadence: newCadence,
            description: newDesc.trim(),
            colorToken: newColor,
          });
          setCreateOpen(false);
        }}
        className="space-y-4"
      >
        <div>
          <label
            htmlFor={`${idPrefix}-new-title`}
            className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
          >
            순번표 이름
          </label>
          <input
            id={`${idPrefix}-new-title`}
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="예: 월말 기도회 / 주일 대표기도"
            className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
            반복 주기
          </span>
          <div className="grid grid-cols-1 gap-2 @min-[300px]:grid-cols-3">
            {(
              [
                { key: 'MONTHLY', label: '월간', meta: '1~12월' },
                { key: 'WEEKLY', label: '주간', meta: '매주 주일' },
                { key: 'CUSTOM', label: '자유', meta: '직접 추가' },
              ] as const
            ).map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setNewCadence(c.key)}
                className={`flex flex-col items-center justify-center rounded-xl border px-2.5 py-2 transition ${
                  newCadence === c.key
                    ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                    : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                }`}
              >
                <span className="whitespace-nowrap text-[13px] font-bold">
                  {c.label}
                </span>
                <span className="whitespace-nowrap text-[11px] font-medium opacity-75">
                  {c.meta}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-new-desc`}
            className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
          >
            메모 (선택)
          </label>
          <input
            id={`${idPrefix}-new-desc`}
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="간단한 메모"
            className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
            강조 색상
          </span>
          <ColorTokenPicker value={newColor} onChange={setNewColor} />
        </div>
      </form>
    </TdsModal>
  );

  if (schedules.length === 0) {
    return (
      <div className="@container">
        <section className="space-y-4 bg-white px-4 py-5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-ko-wrap text-[17px] font-extrabold text-[#191F28]">
              {activeTerm.name} 정기 순번표
            </h3>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setNewTitle('');
                  setNewDesc('');
                  setNewCadence('MONTHLY');
                  setNewColor('blue');
                  setCreateOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>직접 만들기</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 @min-[540px]:grid-cols-3">
            {STARTER_PRESETS.map((preset) => {
              const pal = COLOR_PALETTE[preset.colorToken];
              return (
                <button
                  key={preset.title}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => createSchedule(preset)}
                  className="flex min-w-0 flex-col justify-between rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4 text-left transition hover:border-[#3182F6] hover:bg-white disabled:opacity-50"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex shrink-0 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: pal.softBg, color: pal.text }}
                      >
                        {ROTATION_CADENCE_LABEL[preset.cadence]}
                      </span>
                      <span className="whitespace-nowrap text-[11px] font-semibold text-[#8B95A1] tabular-nums">
                        {preset.metaLabel}
                      </span>
                    </div>
                    <p className="text-ko-wrap mt-2 text-[14.5px] font-bold text-[#191F28]">
                      {preset.title}
                    </p>
                  </div>
                  <span className="mt-3 inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-bold text-[#3182F6]">
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>바로 만들기</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        {createModal}
      </div>
    );
  }

  return (
    <div className="@container space-y-2.5 md:space-y-4">
      {/* Zone 1 (Chrome): 캔버스 일체형 순번표 선택 스트립 */}
      <section className="flex items-center justify-between gap-2 px-4 py-0.5 md:px-0.5">
        <div className="min-w-0 flex-1">
          <ResponsiveTabStrip
            variant="pill"
            ariaLabel="순번표 목록"
            value={activeSchedule?.id || ''}
            onChange={(id) => {
              setSelectedScheduleId(id);
              setQuarterFilter('all');
            }}
            items={schedules.map((sched) => {
              const pal = COLOR_PALETTE[sched.colorToken] || COLOR_PALETTE.blue;
              return {
                id: sched.id,
                label: sched.title,
                count: sched.slots.length,
                icon: (
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor:
                        activeSchedule?.id === sched.id ? '#FFFFFF' : pal.dot,
                    }}
                  />
                ),
              };
            })}
          />
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setNewTitle('');
              setNewDesc('');
              setNewCadence('WEEKLY');
              setNewColor('emerald');
              setCreateOpen(true);
            }}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs transition hover:bg-[#1B64DA]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>새 순번표</span>
          </button>
        )}
      </section>

      {/* 선택된 순번표 본문 */}
      {activeSchedule && (
        <section className="space-y-4 border-y border-[#E8ECEF] bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
          {/* 상단 제목 + 알림/채우기 액션 */}
          <div className="flex flex-col gap-3 @min-[640px]:flex-row @min-[640px]:items-start @min-[640px]:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="type-zone-title text-ko-wrap">
                  {activeSchedule.title}
                </h3>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-semibold text-[#6B7684] tabular-nums">
                  {ROTATION_CADENCE_LABEL[activeSchedule.cadence]} · {activeSchedule.slots.length}칸
                </span>
              </div>

              {/* 배정·알림 수신 요약 메타 (다색 칩 억제, 미지정 경고만 시맨틱 강조) */}
              <div className="type-meta mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
                <span className="whitespace-nowrap font-semibold text-[#333D4B]">
                  배정 {scheduleStats.assigned}/{activeSchedule.slots.length}
                </span>
                <span aria-hidden="true" className="text-[#D1D6DB]">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <UserCheck className="h-3 w-3 shrink-0 text-[#6B7684]" />
                  <span>리더 {scheduleStats.directLeader}</span>
                </span>
                <span aria-hidden="true" className="text-[#D1D6DB]">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <Users className="h-3 w-3 shrink-0 text-[#6B7684]" />
                  <span>목자 전달 {scheduleStats.externalRelayed}</span>
                </span>
                {scheduleStats.missingLeader > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuarterFilter((prev) =>
                        prev === 'missing_leader' ? 'all' : 'missing_leader'
                      )
                    }
                    className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11.5px] font-bold tabular-nums transition ${
                      quarterFilter === 'missing_leader'
                        ? 'bg-[#C81E2B] text-white'
                        : 'bg-[#FFF5F6] text-[#C81E2B] ring-1 ring-[#FECDD3] hover:bg-[#FFE4E8]'
                    }`}
                  >
                    목자 미지정 {scheduleStats.missingLeader}
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 @min-[640px]:shrink-0">
              <button
                type="button"
                onClick={openUpcomingNotifyModal}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-3 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
              >
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span>순번 알림</span>
              </button>
              {canEdit && onOpenRotationSheet && (
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={() => void handleOpenSheetClick()}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#D1FAE5] bg-[#ECFDF5] px-3 py-2 text-[12.5px] font-bold text-[#007A52] transition hover:bg-[#D1FAE5] disabled:opacity-50"
                >
                  {sheetBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  ) : (
                    <Table2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>시트에서 편집</span>
                  <ExternalLink className="h-3 w-3 shrink-0 opacity-75" />
                </button>
              )}
              {canEdit && (
                <div ref={moreMenuRef} className="relative">
                  <button
                    type="button"
                    aria-label="순번표 추가 작업"
                    aria-expanded={moreMenuOpen}
                    onClick={() => setMoreMenuOpen((v) => !v)}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {moreMenuOpen && (
                    <div
                      role="menu"
                      className="absolute top-full right-0 z-30 mt-1.5 w-48 rounded-2xl border border-[#E5E8EB] bg-white p-1.5 shadow-lg"
                    >
                      {onSyncRotationSheet && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={sheetBusy}
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void handleSyncSheetClick('pull');
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#191F28] hover:bg-[#F2F4F6]"
                          >
                            <Download className="h-3.5 w-3.5 text-[#007A52]" />
                            <span>시트 변경 불러오기</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={sheetBusy}
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void handleSyncSheetClick('push');
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#191F28] hover:bg-[#F2F4F6]"
                          >
                            <Upload className="h-3.5 w-3.5 text-[#3182F6]" />
                            <span>시트로 내보내기</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          setBulkText('');
                          setBulkFallbackLeaderId(snapshot.members[0]?.id || '');
                          setRoundRobinMemberIds(snapshot.members.map((m) => m.id));
                          setBulkTab('paste');
                          setBulkOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#191F28] hover:bg-[#F2F4F6]"
                      >
                        <ListPlus className="h-3.5 w-3.5 text-[#4E5968]" />
                        <span>빠른 채우기</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          if (
                            window.confirm(
                              `"${activeSchedule.title}" 순번표를 삭제할까요?`
                            )
                          ) {
                            onUpdateSnapshot((prev) => ({
                              ...prev,
                              rotationSchedules: (
                                prev.rotationSchedules || []
                              ).filter((s) => s.id !== activeSchedule.id),
                            }));
                            onToast(`"${activeSchedule.title}" 순번표를 삭제했습니다.`);
                          }
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-[12.5px] font-semibold text-[#C81E2B] hover:bg-[#FFF0F1]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>이 순번표 삭제</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 시트 편집 복귀 시 1클릭 불러오기 바 */}
          {sheetPullBannerOpen && onSyncRotationSheet && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#065F46]">
              <span>시트 편집을 마치셨나요? 변경된 순번을 바로 반영하세요.</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={sheetBusy}
                  onClick={() => void handleSyncSheetClick('pull')}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#007A52] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#006142] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sheetBusy ? 'animate-spin' : ''}`} />
                  <span>시트 반영</span>
                </button>
                <button
                  type="button"
                  aria-label="배너 닫기"
                  onClick={() => setSheetPullBannerOpen(false)}
                  className="rounded-lg p-1 text-[#065F46]/70 hover:bg-[#D1FAE5]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 분기 필터 + 검색 */}
          <div className="flex flex-col gap-2 border-t border-[#F2F4F6] pt-3 @min-[520px]:flex-row @min-[520px]:items-center @min-[520px]:justify-between">
            <div className="min-w-0 @min-[520px]:flex-1">
              <ResponsiveTabStrip
                variant="pill"
                ariaLabel="분기 필터"
                value={quarterFilter === 'missing_leader' ? 'all' : quarterFilter}
                onChange={(k) => setQuarterFilter(k)}
                items={[
                  { id: 'all', label: '전체' },
                  { id: '1', label: '1분기' },
                  { id: '2', label: '2분기' },
                  { id: '3', label: '3분기' },
                  { id: '4', label: '4분기' },
                ]}
              />
            </div>

            <div className="relative w-full @min-[520px]:w-52 @min-[520px]:shrink-0">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
              <input
                type="text"
                aria-label="순번 검색"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="담당자 · 목자 · 날짜"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-1.5 pr-3 pl-8 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          {/* 순번 그리드 (컨테이너 폭 기준 2→3→4→6열 자동 반응) */}
          <div
            className={`grid gap-2 ${
              activeSchedule.cadence === 'MONTHLY'
                ? 'grid-cols-2 @min-[420px]:grid-cols-3 @min-[620px]:grid-cols-4 @min-[880px]:grid-cols-6'
                : 'grid-cols-2 @min-[480px]:grid-cols-3 @min-[680px]:grid-cols-4 @min-[900px]:grid-cols-5'
            }`}
          >
            {filteredSlots.map((slot) => {
              const resolved = resolveRotationSlot(snapshot.members, slot);
              const isUpcoming =
                slot.dateIso &&
                isValidIsoDate(slot.dateIso) &&
                slot.dateIso >= todayIso;
              const dotClass =
                resolved.isEmpty || resolved.isSkipped
                  ? 'bg-[#D1D6DB]'
                  : resolved.directMember
                  ? 'bg-[#3182F6]'
                  : resolved.viaLeaderRelay
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#F04452]';

              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => openSlotEditor(slot)}
                  className={`flex min-w-0 flex-col justify-between rounded-2xl border p-2.5 text-left transition @min-[420px]:p-3 ${
                    resolved.isEmpty
                      ? 'border-dashed border-[#D1D6DB] bg-[#FAFBFD] hover:border-[#3182F6] hover:bg-white'
                      : resolved.isExternalMember && !resolved.notifyLeader
                      ? 'border-[#FECACA] bg-[#FFF8F8] hover:border-[#F04452]'
                      : resolved.viaLeaderRelay
                      ? 'border-[#FDE68A] bg-[#FFFDF5] hover:border-[#F59E0B]'
                      : 'border-[#E5E8EB] bg-white hover:border-[#3182F6] hover:bg-[#FAFBFD]'
                  }`}
                >
                  <div className="flex w-full min-w-0 items-center justify-between gap-1">
                    <span className="min-w-0 truncate whitespace-nowrap text-[11.5px] font-bold tabular-nums text-[#6B7684]">
                      {slot.label}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {isUpcoming && !resolved.isEmpty && !resolved.isSkipped && (
                        <CalendarClock className="h-3 w-3 text-[#8B95A1]" />
                      )}
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                        aria-hidden="true"
                      />
                    </span>
                  </div>

                  {resolved.isEmpty ? (
                    <span className="mt-2 inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] font-bold text-[#8B95A1]">
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span>배정</span>
                    </span>
                  ) : (
                    <>
                      <p
                        title={resolved.displayName}
                        className={`mt-1.5 truncate text-[14px] font-extrabold ${
                          resolved.isSkipped ? 'text-[#B0B8C1]' : 'text-[#191F28]'
                        }`}
                      >
                        {resolved.displayName}
                      </p>

                      <p
                        title={
                          resolved.viaLeaderRelay && resolved.notifyLeader
                            ? `${resolved.notifyLeader.name} 목자 전달`
                            : resolved.recipientBadgeText
                        }
                        className={`mt-1 truncate text-[11px] font-semibold ${
                          resolved.isExternalMember && !resolved.notifyLeader
                            ? 'text-[#C81E2B]'
                            : resolved.viaLeaderRelay
                            ? 'text-[#B45309]'
                            : resolved.directMember
                            ? 'text-[#1B64DA]'
                            : 'text-[#8B95A1]'
                        }`}
                      >
                        {resolved.viaLeaderRelay && resolved.notifyLeader
                          ? `→ ${resolved.notifyLeader.name} 목자`
                          : resolved.recipientBadgeText}
                      </p>

                      {slot.note && (
                        <p
                          title={slot.note}
                          className="mt-0.5 truncate text-[10.5px] font-medium text-[#6B7684]"
                        >
                          {slot.note}
                        </p>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>

          {canEdit && (
            <div className="flex justify-end border-t border-[#F2F4F6] pt-3">
              <button
                type="button"
                onClick={() => {
                  const newSlot: RotationSlot = {
                    id: createId('rslot'),
                    label: `${activeSchedule.slots.length + 1}회차`,
                    assigneeName: '',
                  };
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    rotationSchedules: (prev.rotationSchedules || []).map((s) =>
                      s.id === activeSchedule.id
                        ? { ...s, slots: [...s.slots, newSlot] }
                        : s
                    ),
                  }));
                  onToast('새 순번 칸을 추가했습니다.');
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>칸 추가</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* 1. 새 순번표 생성 모달 */}
      {createModal}

      {/* 2. 개별 순번 담당 편집 + 목자 전달 알림 모달 */}
      <TdsModal
        open={Boolean(editingSlot)}
        onClose={() => setEditingSlot(null)}
        title={editingSlot ? `${editingSlot.label} 담당` : '순번 담당'}
        contextMeta={
          activeSchedule ? (
            <span className="truncate font-semibold text-[#4E5968]">
              {activeSchedule.title}
            </span>
          ) : undefined
        }
        footer={
          editingSlot && activeSchedule ? (
            <ModalActionBar
              secondary={
                editingSlotPreview ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await onSendRotationReminders(activeSchedule, [
                        editingSlotPreview.draftSlot,
                      ]);
                    }}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-3.5 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
                  >
                    <Send className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {editingSlotPreview.preview.viaLeaderRelay
                        ? `${editingSlotPreview.preview.recipientName} 목자 알림`
                        : `${editingSlotPreview.preview.recipientName}님 알림`}
                    </span>
                  </button>
                ) : undefined
              }
              primary={
                canEdit ? (
                  <button
                    type="submit"
                    form={slotFormId}
                    className="min-h-[40px] whitespace-nowrap rounded-xl bg-[#191F28] px-5 py-2 text-[13.5px] font-bold text-white transition hover:bg-[#333D4B]"
                  >
                    순번 저장
                  </button>
                ) : undefined
              }
            />
          ) : undefined
        }
      >
        {editingSlot && activeSchedule && (
          <form id={slotFormId} onSubmit={saveEditingSlot} className="space-y-4">
            {/* 담당 유형 3분할 (단축 라벨 + whitespace-nowrap) */}
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="담당 유형"
              value={slotMode}
              onChange={(mode) => {
                if (canEdit) setSlotMode(mode);
              }}
              items={[
                { id: 'leader', label: '리더 직접', shortLabel: '리더', disabled: !canEdit },
                { id: 'external', label: '목원 · 목자전달', shortLabel: '목원', disabled: !canEdit },
                { id: 'skip', label: '휴회 (-)', shortLabel: '휴회', disabled: !canEdit },
              ]}
            />

            {slotMode === 'leader' && (
              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-slot-member`}
                  className="block text-[12px] font-semibold text-[#6B7684]"
                >
                  담당 리더
                </label>
                <select
                  id={`${idPrefix}-slot-member`}
                  disabled={!canEdit}
                  value={slotMemberId}
                  onChange={(e) => setSlotMemberId(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13.5px] font-bold text-[#191F28]"
                >
                  {snapshot.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {slotMode === 'external' && (
              <div className="space-y-3 rounded-2xl border border-[#FDE68A] bg-[#FFFDF5] p-3.5">
                {/* 시각적 알림 전달 경로 칩 */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-bold">
                  <span className="whitespace-nowrap rounded-lg bg-white px-2 py-0.5 text-[#191F28] ring-1 ring-[#FDE68A]">
                    {slotExternalName.trim() || '목원'}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#FEF3C7] px-2 py-0.5 text-[#92400E]">
                    <Bell className="h-3 w-3 shrink-0" />
                    <span>
                      {selectedRelayLeader
                        ? `${selectedRelayLeader.name} 목자`
                        : '전달 목자 미지정'}
                    </span>
                  </span>
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-ext-name`}
                    className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                  >
                    목원 이름
                  </label>
                  <input
                    id={`${idPrefix}-ext-name`}
                    type="text"
                    required
                    disabled={!canEdit}
                    value={slotExternalName}
                    onChange={(e) => setSlotExternalName(e.target.value)}
                    placeholder="예: 채율"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] outline-none focus:border-[#3182F6]"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-relay-leader`}
                    className="mb-1 block text-[12px] font-semibold text-[#92400E]"
                  >
                    전달 목자
                  </label>
                  <select
                    id={`${idPrefix}-relay-leader`}
                    disabled={!canEdit}
                    value={slotNotifyLeaderId}
                    onChange={(e) => setSlotNotifyLeaderId(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-[#F59E0B]/50 bg-white px-3 py-2.5 text-[13.5px] font-bold text-[#191F28]"
                  >
                    <option value="">미지정</option>
                    {snapshot.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} 목자
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 @min-[380px]:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-slot-label`}
                  className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                >
                  시기 표기
                </label>
                <input
                  id={`${idPrefix}-slot-label`}
                  type="text"
                  disabled={!canEdit}
                  value={slotLabel}
                  onChange={(e) => setSlotLabel(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor={`${idPrefix}-slot-date`}
                  className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                >
                  기준 날짜 (선택)
                </label>
                <input
                  id={`${idPrefix}-slot-date`}
                  type="date"
                  disabled={!canEdit}
                  value={slotDateIso}
                  onChange={(e) => setSlotDateIso(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold tabular-nums text-[#191F28]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-slot-note`}
                className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
              >
                메모 (선택)
              </label>
              <input
                id={`${idPrefix}-slot-note`}
                type="text"
                disabled={!canEdit}
                value={slotNote}
                onChange={(e) => setSlotNote(e.target.value)}
                placeholder="예: 순서 교체"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28]"
              />
            </div>
          </form>
        )}
      </TdsModal>

      {/* 3. 빠른 채우기 모달 (명단 붙여넣기 / 리더 자동 순환) */}
      <TdsModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="빠른 채우기"
        contextMeta={
          activeSchedule ? (
            <span className="truncate font-semibold text-[#4E5968] tabular-nums">
              {activeSchedule.title} · {activeSchedule.slots.length}칸
            </span>
          ) : undefined
        }
        footer={
          activeSchedule ? (
            <ModalActionBar
              primary={
                bulkTab === 'paste' ? (
                  <button
                    type="button"
                    disabled={!bulkText.trim()}
                    onClick={() => {
                      if (!bulkText.trim()) return;
                      const res = applyBulkNamesToSlots(
                        activeSchedule.slots,
                        bulkText,
                        snapshot.members,
                        bulkFallbackLeaderId || undefined
                      );
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        rotationSchedules: (prev.rotationSchedules || []).map((s) =>
                          s.id === activeSchedule.id ? { ...s, slots: res.slots } : s
                        ),
                      }));
                      setBulkOpen(false);
                      onToast(
                        `리더 ${res.matchedLeaderCount}건 · 목원 ${res.externalMemberCount}건 반영했습니다.`
                      );
                    }}
                    className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-40"
                  >
                    명단 적용
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={roundRobinMemberIds.length === 0}
                    onClick={() => {
                      const ordered = snapshot.members.filter((m) =>
                        roundRobinMemberIds.includes(m.id)
                      );
                      const nextSlots = applyRoundRobinMembers(
                        activeSchedule.slots,
                        ordered
                      );
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        rotationSchedules: (prev.rotationSchedules || []).map((s) =>
                          s.id === activeSchedule.id ? { ...s, slots: nextSlots } : s
                        ),
                      }));
                      setBulkOpen(false);
                      onToast(`${ordered.length}명으로 순환 배정했습니다.`);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-40"
                  >
                    <RefreshCw className="h-4 w-4 shrink-0" />
                    <span>순환 배정 적용</span>
                  </button>
                )
              }
            />
          ) : undefined
        }
      >
        {activeSchedule && (
          <div className="space-y-4">
            <ResponsiveTabStrip
              variant="segment"
              equalWidth
              ariaLabel="채우기 방식"
              value={bulkTab}
              onChange={setBulkTab}
              items={[
                { id: 'paste', label: '명단 붙여넣기', shortLabel: '붙여넣기' },
                { id: 'round_robin', label: '리더 자동 순환', shortLabel: '자동 순환' },
              ]}
            />

            {bulkTab === 'paste' ? (
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-bulk-text`}
                      className="text-[12px] font-semibold text-[#6B7684]"
                    >
                      명단 입력
                    </label>
                    <div className="flex flex-wrap items-center gap-1 text-[10.5px] font-semibold text-[#6B7684]">
                      <span className="whitespace-nowrap rounded bg-[#F2F4F6] px-1.5 py-0.5">
                        쉼표·줄바꿈
                      </span>
                      <span className="whitespace-nowrap rounded bg-[#F2F4F6] px-1.5 py-0.5">
                        휴회 -
                      </span>
                    </div>
                  </div>
                  <textarea
                    id={`${idPrefix}-bulk-text`}
                    rows={5}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder="예: 송연, 종균, 주향, -, 예은"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
                  />

                  {/* 실시간 매칭 미리보기 칩 */}
                  {bulkLivePreview && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px] font-bold tabular-nums">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2 py-0.5 text-[#1B64DA]">
                        <UserCheck className="h-3 w-3 shrink-0" />
                        <span>리더 {bulkLivePreview.matchedLeaderCount}명</span>
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#FFF7ED] px-2 py-0.5 text-[#C2410C]">
                        <Users className="h-3 w-3 shrink-0" />
                        <span>목원 {bulkLivePreview.externalMemberCount}명</span>
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-bulk-leader`}
                    className="mb-1 block text-[12px] font-semibold text-[#6B7684]"
                  >
                    기본 전달 목자 (선택)
                  </label>
                  <select
                    id={`${idPrefix}-bulk-leader`}
                    value={bulkFallbackLeaderId}
                    onChange={(e) => setBulkFallbackLeaderId(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                  >
                    <option value="">미지정</option>
                    {snapshot.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} 목자
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[#6B7684]">
                    대상 리더
                  </span>
                  <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                    {roundRobinMemberIds.length}명
                  </span>
                </div>
                <div className="scrollable-panel flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-2xl bg-[#F7F8FA] p-3">
                  {snapshot.members.map((m) => {
                    const active = roundRobinMemberIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setRoundRobinMemberIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id]
                          )
                        }
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                          active
                            ? 'bg-[#191F28] text-white'
                            : 'border border-[#E5E8EB] bg-white text-[#6B7684]'
                        }`}
                      >
                        {active && <Check className="h-3 w-3 shrink-0" />}
                        <span>{m.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </TdsModal>

      {/* 4. 다가오는 순번 알림 발송 확인 모달 */}
      <TdsModal
        open={notifyPreviewOpen}
        onClose={() => setNotifyPreviewOpen(false)}
        title="순번 알림 발송"
        contextMeta={
          <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
            대상 {notifyTargetSlots.length}건
          </span>
        }
        footer={
          activeSchedule ? (
            <ModalActionBar
              primary={
                <button
                  type="button"
                  disabled={sendingNotify}
                  onClick={async () => {
                    setSendingNotify(true);
                    try {
                      await onSendRotationReminders(activeSchedule, notifyTargetSlots);
                      setNotifyPreviewOpen(false);
                    } finally {
                      setSendingNotify(false);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                >
                  <Send className="h-4 w-4 shrink-0" />
                  <span>알림 발송</span>
                </button>
              }
            />
          ) : undefined
        }
      >
        {activeSchedule && (
          <div className="divide-y divide-[#F2F4F6] rounded-2xl border border-[#E5E8EB] bg-white">
            {notifyTargetSlots.map((slot) => {
              const resolved = resolveRotationSlot(snapshot.members, slot);
              return (
                <div
                  key={slot.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-ko-wrap text-[13px] font-bold text-[#191F28] tabular-nums">
                      {slot.label} · {resolved.displayName}
                    </p>
                    <p className="text-ko-wrap text-[11.5px] text-[#6B7684]">
                      {resolved.viaLeaderRelay && resolved.notifyLeader
                        ? `${resolved.notifyLeader.name} 목자 전달`
                        : resolved.directMember
                        ? `${resolved.directMember.name} 직접 알림`
                        : '전달 목자 미지정 (제외)'}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      resolved.viaLeaderRelay
                        ? 'bg-[#FFF7ED] text-[#C2410C]'
                        : resolved.directMember
                        ? 'bg-[#EEF5FF] text-[#1B64DA]'
                        : 'bg-[#FFEBEE] text-[#C81E2B]'
                    }`}
                  >
                    {resolved.viaLeaderRelay
                      ? '목자 전달'
                      : resolved.directMember
                      ? '직접 알림'
                      : '미지정'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </TdsModal>

      {onApplyRotationSheetRows && (
        <RotationSheetDemoModal
          open={demoSheetOpen}
          snapshot={snapshot}
          activeTerm={activeTerm}
          onClose={() => setDemoSheetOpen(false)}
          onApplyRows={onApplyRotationSheetRows}
        />
      )}
    </div>
  );
};
