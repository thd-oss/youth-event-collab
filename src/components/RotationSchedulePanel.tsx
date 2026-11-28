import React, { useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  ListPlus,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserCheck,
  Users,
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
import { TdsModal } from './TdsModal';
import { ColorTokenPicker } from './UiPrimitives';

interface RotationSchedulePanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  canEdit: boolean;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSendRotationReminders: (
    schedule: RotationSchedule,
    slots: RotationSlot[]
  ) => Promise<void>;
  onToast: (message: string) => void;
}

type SlotAssignMode = 'leader' | 'external' | 'skip';

const STARTER_PRESETS: Array<{
  title: string;
  cadence: RotationCadence;
  description: string;
  colorToken: ColorToken;
}> = [
  {
    title: '월말 기도회 순서',
    cadence: 'MONTHLY',
    description: '매달 마지막주 토요기도회 진행자 순서 (1~12월)',
    colorToken: 'amber',
  },
  {
    title: '주일 대표기도 순서',
    cadence: 'WEEKLY',
    description: '매주 주일 예배 대표기도 담당 순서 (52주)',
    colorToken: 'blue',
  },
  {
    title: '주일 간증 순서',
    cadence: 'WEEKLY',
    description: '주일 말씀 묵상 간증 순서 (비가입 목원은 담당 목자에게 알림 전달)',
    colorToken: 'emerald',
  },
];

export const RotationSchedulePanel: React.FC<RotationSchedulePanelProps> = ({
  snapshot,
  activeTerm,
  canEdit,
  onUpdateSnapshot,
  onSendRotationReminders,
  onToast,
}) => {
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
  const [quarterFilter, setQuarterFilter] = useState<'all' | '1' | '2' | '3' | '4' | 'missing_leader'>('all');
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
      } else if (quarterFilter !== 'all' && slot.dateIso && isValidIsoDate(slot.dateIso)) {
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
      // 다가오는 날짜 슬롯이 배정 전이면 전체 중 알림 가능한 첫 슬롯을 기본 후보로 제시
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

  if (schedules.length === 0) {
    return (
      <section className="space-y-4 bg-white px-4 py-6 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6">
        <div className="max-w-xl">
          <p className="text-[12px] font-semibold text-[#3182F6]">
            매월 · 매주 반복 사역 순번 관리
          </p>
          <h3 className="mt-1 break-keep text-[18px] font-extrabold text-[#191F28]">
            {activeTerm.name} 정기 순번표를 시작해 보세요
          </h3>
          <p className="mt-1.5 break-keep text-[13px] leading-relaxed text-[#6B7684]">
            월말 기도회·주일 대표기도·간증 순서처럼 반복되는 순번표를 관리할 수 있습니다.
            허브에 가입하지 않은 <strong className="text-[#191F28]">목원</strong>이 담당일 때는{' '}
            <strong className="text-[#191F28]">담당 목자</strong>를 연결해 두면 사전 알림이 해당 목자에게 자동 전달됩니다.
          </p>
        </div>

        <div className="grid gap-2.5 md:grid-cols-3">
          {STARTER_PRESETS.map((preset) => {
            const pal = COLOR_PALETTE[preset.colorToken];
            return (
              <button
                key={preset.title}
                type="button"
                disabled={!canEdit}
                onClick={() => createSchedule(preset)}
                className="flex flex-col justify-between rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-4 text-left transition hover:border-[#3182F6] hover:bg-white disabled:opacity-50"
              >
                <div>
                  <span
                    className="inline-flex rounded-lg px-2 py-0.5 text-[11px] font-bold"
                    style={{ backgroundColor: pal.softBg, color: pal.text }}
                  >
                    {ROTATION_CADENCE_LABEL[preset.cadence]}
                  </span>
                  <p className="mt-2 text-[14.5px] font-bold text-[#191F28]">
                    {preset.title}
                  </p>
                  <p className="mt-1 break-keep text-[12px] leading-relaxed text-[#6B7684]">
                    {preset.description}
                  </p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-bold text-[#3182F6]">
                  <Plus className="h-3.5 w-3.5" />
                  <span>바로 만들기</span>
                </span>
              </button>
            );
          })}
        </div>

        {canEdit && (
          <div className="border-t border-[#F2F4F6] pt-3">
            <button
              type="button"
              onClick={() => {
                setNewTitle('');
                setNewDesc('');
                setNewCadence('MONTHLY');
                setNewColor('blue');
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F4F6] px-3.5 py-2 text-[13px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
            >
              <Plus className="h-4 w-4" />
              <span>직접 이름으로 새 순번표 만들기</span>
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 순번표 선택 스트립 */}
      <section className="flex items-center justify-between gap-2 bg-white px-4 py-3 md:rounded-2xl md:border md:border-[#E5E8EB] md:px-4 md:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar">
          {schedules.map((sched) => {
            const active = activeSchedule?.id === sched.id;
            const pal = COLOR_PALETTE[sched.colorToken] || COLOR_PALETTE.blue;
            return (
              <button
                key={sched.id}
                type="button"
                onClick={() => {
                  setSelectedScheduleId(sched.id);
                  setQuarterFilter('all');
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-bold transition ${
                  active
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: active ? '#FFFFFF' : pal.dot }}
                  aria-hidden="true"
                />
                <span>{sched.title}</span>
                <span className={`tabular-nums text-[11px] ${active ? 'text-white/75' : 'text-[#8B95A1]'}`}>
                  {sched.slots.length}
                </span>
              </button>
            );
          })}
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
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>새 순번표</span>
          </button>
        )}
      </section>

      {/* 선택된 순번표 본문 */}
      {activeSchedule && (
        <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
          {/* 상단 제목 + 알림/채우기 액션 */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="break-keep text-[17px] font-extrabold text-[#191F28]">
                  {activeSchedule.title}
                </h3>
                <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
                  {ROTATION_CADENCE_LABEL[activeSchedule.cadence]} · {activeSchedule.slots.length}칸
                </span>
              </div>
              {activeSchedule.description && (
                <p className="mt-1 break-keep text-[12.5px] text-[#6B7684]">
                  {activeSchedule.description}
                </p>
              )}

              {/* 배정·알림 수신 요약 칩 */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold">
                <span className="rounded-lg bg-[#F7F8FA] px-2 py-1 text-[#333D4B] tabular-nums">
                  배정 {scheduleStats.assigned}/{activeSchedule.slots.length}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#EEF5FF] px-2 py-1 text-[#1B64DA] tabular-nums">
                  <UserCheck className="h-3 w-3" />
                  리더 직접 {scheduleStats.directLeader}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#FFF7ED] px-2 py-1 text-[#C2410C] tabular-nums">
                  <Users className="h-3 w-3" />
                  목원(목자 전달) {scheduleStats.externalRelayed}
                </span>
                {scheduleStats.missingLeader > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuarterFilter((prev) =>
                        prev === 'missing_leader' ? 'all' : 'missing_leader'
                      )
                    }
                    className="rounded-lg bg-[#FFEBEE] px-2 py-1 font-bold text-[#C81E2B] tabular-nums transition hover:bg-[#FFD7DC]"
                  >
                    전달 목자 미지정 {scheduleStats.missingLeader}건
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
              <button
                type="button"
                onClick={openUpcomingNotifyModal}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-3 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
              >
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span>순번 알림 발송</span>
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkText('');
                      setBulkFallbackLeaderId(snapshot.members[0]?.id || '');
                      setRoundRobinMemberIds(snapshot.members.map((m) => m.id));
                      setBulkTab('paste');
                      setBulkOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                  >
                    <ListPlus className="h-3.5 w-3.5 shrink-0" />
                    <span>빠른 채우기</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        rotationSchedules: (prev.rotationSchedules || []).filter(
                          (s) => s.id !== activeSchedule.id
                        ),
                      }));
                      onToast(`"${activeSchedule.title}" 순번표를 삭제했습니다.`);
                    }}
                    aria-label={`${activeSchedule.title} 순번표 삭제`}
                    className="rounded-xl p-2 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 분기 필터 + 검색 (주간 52주일 때 특히 유용) */}
          <div className="flex flex-col gap-2 border-t border-[#F2F4F6] pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { key: 'all', label: '전체' },
                  { key: '1', label: '1분기' },
                  { key: '2', label: '2분기' },
                  { key: '3', label: '3분기' },
                  { key: '4', label: '4분기' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setQuarterFilter(item.key)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold transition ${
                    quarterFilter === item.key
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#6B7684] hover:bg-[#E5E8EB]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="담당자 · 목자 · 날짜 검색"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-1.5 pr-3 pl-8 text-[12.5px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
              />
            </div>
          </div>

          {/* 순번 그리드 */}
          <div
            className={`grid gap-2 ${
              activeSchedule.cadence === 'MONTHLY'
                ? 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-6'
                : 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-5'
            }`}
          >
            {filteredSlots.map((slot) => {
              const resolved = resolveRotationSlot(snapshot.members, slot);
              const isUpcoming =
                slot.dateIso &&
                isValidIsoDate(slot.dateIso) &&
                slot.dateIso >= todayIso;
              const dotClass = resolved.isEmpty || resolved.isSkipped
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
                  className={`flex min-w-0 flex-col justify-between rounded-2xl border p-3 text-left transition ${
                    resolved.isExternalMember && !resolved.notifyLeader
                      ? 'border-[#FECACA] bg-[#FFF8F8] hover:border-[#F04452]'
                      : resolved.viaLeaderRelay
                      ? 'border-[#FDE68A] bg-[#FFFDF5] hover:border-[#F59E0B]'
                      : 'border-[#E5E8EB] bg-white hover:border-[#3182F6] hover:bg-[#FAFBFD]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-[11.5px] font-bold tabular-nums text-[#6B7684]">
                      {slot.label}
                    </span>
                    <span className="flex items-center gap-1">
                      {isUpcoming && !resolved.isEmpty && !resolved.isSkipped && (
                        <CalendarClock className="h-3 w-3 text-[#8B95A1]" />
                      )}
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                        aria-hidden="true"
                      />
                    </span>
                  </div>

                  <p
                    className={`mt-1.5 truncate text-[14px] font-extrabold ${
                      resolved.isEmpty || resolved.isSkipped
                        ? 'text-[#B0B8C1]'
                        : 'text-[#191F28]'
                    }`}
                  >
                    {resolved.isEmpty ? '미배정' : resolved.displayName}
                  </p>

                  <p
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
                </button>
              );
            })}
          </div>

          {canEdit && (
            <div className="flex items-center justify-between border-t border-[#F2F4F6] pt-3 text-[12px] text-[#6B7684]">
              <span>
                각 칸을 눌러 담당자 변경·목원 전달 목자 지정·단건 알림 발송을 할 수 있습니다.
              </span>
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
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>칸 추가</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* 1. 새 순번표 생성 모달 */}
      <TdsModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="새 정기 순번표 만들기"
        subtitle="월간(1~12월) 또는 주간(회기 내 매주 주일 52주) 날짜가 자동으로 생성됩니다."
      >
        <form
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
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              순번표 이름
            </label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="예: 월말 기도회 순서 / 주일 대표기도 / 주일 간증 순서"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              반복 주기
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { key: 'MONTHLY', label: '월간 (1~12월)' },
                  { key: 'WEEKLY', label: '주간 (매주 주일)' },
                  { key: 'CUSTOM', label: '자유 칸' },
                ] as const
              ).map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setNewCadence(c.key)}
                  className={`rounded-xl border px-2.5 py-2 text-[12.5px] font-bold transition ${
                    newCadence === c.key
                      ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                      : 'border-[#E5E8EB] bg-white text-[#4E5968]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              안내 메모 (선택)
            </label>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="예: 전 주에 미리 공지 · 비가입 목원은 담당 목자 전달"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
              강조 색상
            </label>
            <ColorTokenPicker value={newColor} onChange={setNewColor} />
          </div>

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            순번표 생성하기
          </button>
        </form>
      </TdsModal>

      {/* 2. 개별 순번 담당 편집 + 목자 전달 알림 모달 */}
      <TdsModal
        open={Boolean(editingSlot)}
        onClose={() => setEditingSlot(null)}
        title={
          editingSlot && activeSchedule
            ? `${activeSchedule.title} · ${editingSlot.label}`
            : '순번 담당 편집'
        }
        subtitle="허브 미가입 목원이 담당인 경우 전달 목자를 지정하면 알림이 해당 목자에게 발송됩니다."
      >
        {editingSlot && activeSchedule && (
          <form onSubmit={saveEditingSlot} className="space-y-4">
            {/* 담당 유형 3분할 */}
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F2F4F6] p-1">
              {(
                [
                  { key: 'leader', label: '리더십 직접' },
                  { key: 'external', label: '목원 (목자 전달)' },
                  { key: 'skip', label: '휴회 (-)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setSlotMode(tab.key)}
                  className={`rounded-xl py-2 text-[12.5px] font-bold transition ${
                    slotMode === tab.key
                      ? 'bg-white text-[#191F28] shadow-2xs'
                      : 'text-[#6B7684]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {slotMode === 'leader' && (
              <div className="space-y-2">
                <label className="block text-[12px] font-semibold text-[#6B7684]">
                  담당 리더 선택 (본인에게 직접 알림 발송)
                </label>
                <select
                  disabled={!canEdit}
                  value={slotMemberId}
                  onChange={(e) => setSlotMemberId(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13.5px] font-bold text-[#191F28]"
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
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                    허브 미가입 목원 이름
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!canEdit}
                    value={slotExternalName}
                    onChange={(e) => setSlotExternalName(e.target.value)}
                    placeholder="예: 채율 / 성훈 / 경주"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] outline-none focus:border-[#3182F6]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-[#92400E]">
                    알림 수신 · 전달할 담당 목자 (리더)
                  </label>
                  <select
                    disabled={!canEdit}
                    value={slotNotifyLeaderId}
                    onChange={(e) => setSlotNotifyLeaderId(e.target.value)}
                    className="w-full rounded-xl border border-[#F59E0B]/50 bg-white px-3 py-2.5 text-[13.5px] font-bold text-[#191F28]"
                  >
                    <option value="">전달 목자 미지정</option>
                    {snapshot.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} 목자
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#92400E]">
                    허브에 가입하지 않은 목원이므로 사전 순서 알림이 선택한 목자님께 발송됩니다.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  시기 표기
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={slotLabel}
                  onChange={(e) => setSlotLabel(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                  기준 날짜 (선택)
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={slotDateIso}
                  onChange={(e) => setSlotDateIso(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                메모 (선택)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={slotNote}
                onChange={(e) => setSlotNote(e.target.value)}
                placeholder="예: 전 주 공지 완료 / 순서 교체"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28]"
              />
            </div>

            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              {(() => {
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
                if (!preview) return null;
                return (
                  <button
                    type="button"
                    onClick={async () => {
                      await onSendRotationReminders(activeSchedule, [draftSlot]);
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl bg-[#E8F3FF] px-4 py-2.5 text-[13px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {preview.viaLeaderRelay
                        ? `${preview.recipientName} 목자에게 알림`
                        : `${preview.recipientName}님께 알림`}
                    </span>
                  </button>
                );
              })()}

              {canEdit && (
                <button
                  type="submit"
                  className="min-h-[44px] flex-1 rounded-2xl bg-[#191F28] py-2.5 text-[14px] font-bold text-white transition hover:bg-[#333D4B]"
                >
                  순번 저장
                </button>
              )}
            </div>
          </form>
        )}
      </TdsModal>

      {/* 3. 빠른 채우기 모달 (명단 붙여넣기 / 리더 자동 순환) */}
      <TdsModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="순번표 빠른 채우기"
        subtitle="등록된 리더 이름(또는 2글자 이름)은 자동 연결되며, 미등록 목원은 전달 목자 알림 대상으로 구분됩니다."
      >
        {activeSchedule && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#F2F4F6] p-1">
              <button
                type="button"
                onClick={() => setBulkTab('paste')}
                className={`rounded-xl py-2 text-[12.5px] font-bold transition ${
                  bulkTab === 'paste'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684]'
                }`}
              >
                명단 붙여넣기
              </button>
              <button
                type="button"
                onClick={() => setBulkTab('round_robin')}
                className={`rounded-xl py-2 text-[12.5px] font-bold transition ${
                  bulkTab === 'round_robin'
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684]'
                }`}
              >
                리더 자동 순환
              </button>
            </div>

            {bulkTab === 'paste' ? (
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                    순서대로 이름 입력 (쉼표 또는 줄바꿈 구분, 휴회는 &lsquo;-&rsquo;)
                  </label>
                  <textarea
                    rows={5}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder="예: 송연, 종균, 주향, 유민, 예은, 예지, 규언, 혜림, 준규, 성윤, 하율, 수빈"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                    미등록 목원 기본 전달 목자 (선택 — 나중에 개별 변경 가능)
                  </label>
                  <select
                    value={bulkFallbackLeaderId}
                    onChange={(e) => setBulkFallbackLeaderId(e.target.value)}
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-semibold text-[#191F28]"
                  >
                    <option value="">미지정 (나중에 목원별 담당 목자 지정)</option>
                    {snapshot.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} 목자
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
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
                      `리더 ${res.matchedLeaderCount}건 자동 연결 · 비가입 목원 ${res.externalMemberCount}건 반영했습니다.`
                    );
                  }}
                  className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
                >
                  명단 일괄 적용하기
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[12px] text-[#6B7684]">
                  순환 배정에 포함할 리더를 선택하세요 ({roundRobinMemberIds.length}명 선택됨).
                </p>
                <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-2xl bg-[#F7F8FA] p-3">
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
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                          active
                            ? 'bg-[#191F28] text-white'
                            : 'bg-white text-[#6B7684] border border-[#E5E8EB]'
                        }`}
                      >
                        {active && <Check className="h-3 w-3" />}
                        <span>{m.name}</span>
                      </button>
                    );
                  })}
                </div>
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
                    onToast(`${ordered.length}명으로 순번표를 자동 순환 배정했습니다.`);
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl bg-[#191F28] py-3 text-[14px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-40"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>자동 순환 배정 적용</span>
                </button>
              </div>
            )}
          </div>
        )}
      </TdsModal>

      {/* 4. 다가오는 순번 알림 발송 확인 모달 (리더 직접 vs 목자 전달 구분 표시) */}
      <TdsModal
        open={notifyPreviewOpen}
        onClose={() => setNotifyPreviewOpen(false)}
        title="다가오는 순번 사전 알림 발송"
        subtitle="허브 미가입 목원 순서는 지정된 담당 목자님께 전달 요청 알림으로 자동 발송됩니다."
      >
        {activeSchedule && (
          <div className="space-y-4">
            <div className="divide-y divide-[#F2F4F6] rounded-2xl border border-[#E5E8EB] bg-white">
              {notifyTargetSlots.map((slot) => {
                const resolved = resolveRotationSlot(snapshot.members, slot);
                return (
                  <div
                    key={slot.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-bold text-[#191F28]">
                        {slot.label} · {resolved.displayName}
                      </p>
                      <p className="text-[11.5px] text-[#6B7684]">
                        {resolved.viaLeaderRelay && resolved.notifyLeader
                          ? `목원 담당 → ${resolved.notifyLeader.name} 목자님께 전달 알림`
                          : resolved.directMember
                          ? `${resolved.directMember.name}님 본인에게 직접 알림`
                          : '전달 목자가 미지정되어 발송에서 제외됩니다.'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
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
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              <span>알림 지금 발송하기</span>
            </button>
          </div>
        )}
      </TdsModal>
    </div>
  );
};
