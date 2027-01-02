import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ListChecks,
  Plus,
  Repeat,
  RotateCcw,
} from 'lucide-react';
import {
  AppSnapshot,
  DayRunSheetItem,
  EventItem,
  FiscalTerm,
  Member,
  RunSheetRoutinePreset,
  RunSheetTimeSlot,
  TaskItem,
} from '../types/domain';
import { canManageDayRunSheet } from '../utils/permissions';
import { createId } from '../utils/scheduleEngine';
import {
  buildDefaultRunSheetRoutinePresets,
  buildDelegationKakaoText,
  buildItemsFromRoutinePresets,
  formatRunSheetAsText,
  getActiveDateEventTasksForPicker,
  getNextOrTodaySundayIso,
  getSameDayDueEventTasks,
  isSundayIso,
  resolveDefaultRunSheetDate,
  resolveRunSheetAssigneeLabel,
  RUN_SHEET_SLOT_META,
  RUN_SHEET_SLOT_ORDER,
} from '../utils/runSheetUtils';
import {
  addDaysIso,
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import type { ManualReminderPayload } from './ManualReminderModal';
import {
  RunSheetEventTasksPickerModal,
  RunSheetItemEditModal,
  RunSheetRoutinePresetsModal,
} from './RunSheetManageModals';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  EmptyStateCard,
} from './UiPrimitives';
import { useBackDismissable } from '../hooks/useBackDismissable';

interface HomeDayRunSheetCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onOpenTask: (taskId: string) => void;
  onSendManualReminder?: (payload: ManualReminderPayload) => Promise<void>;
  onToast: (message: string) => void;
}

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}

export const HomeDayRunSheetCard: React.FC<HomeDayRunSheetCardProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onUpdateSnapshot,
  onOpenTask,
  onSendManualReminder,
  onToast,
}) => {
  const today = todayPlainDateIso();
  const nextSunday = getNextOrTodaySundayIso(today);
  const canManage = useMemo(
    () => canManageDayRunSheet(snapshot, activeTerm.id, currentMember.id),
    [snapshot, activeTerm.id, currentMember.id]
  );

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );
  const activeMembers = useMemo(
    () =>
      [...snapshot.members].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [snapshot.members]
  );

  const visibleTermItems = useMemo(() => {
    const all = (snapshot.dayRunSheetItems || []).filter(
      (item) => item.termId === activeTerm.id
    );
    return canManage
      ? all
      : all.filter((item) => item.assigneeMemberId === currentMember.id);
  }, [snapshot.dayRunSheetItems, activeTerm.id, canManage, currentMember.id]);

  const [selectedDate, setSelectedDate] = useState<string>(() =>
    resolveDefaultRunSheetDate(visibleTermItems, activeTerm.id, today)
  );
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSlot, setQuickSlot] =
    useState<RunSheetTimeSlot>('before_worship');
  const [quickAssigneeId, setQuickAssigneeId] = useState('');
  const [editingItem, setEditingItem] = useState<DayRunSheetItem | null>(null);
  const [presetsModalOpen, setPresetsModalOpen] = useState(false);
  const [pickerModalOpen, setPickerModalOpen] = useState(false);

  useBackDismissable({
    open: quickAddOpen,
    priority: 'inline',
    dirty: quickTitle.trim().length > 0,
    isDirty: () => quickTitle.trim().length > 0,
    onDismiss: () => {
      setQuickAddOpen(false);
      setQuickTitle('');
    },
  });

  useEffect(() => {
    setSelectedDate(
      resolveDefaultRunSheetDate(visibleTermItems, activeTerm.id, today)
    );
    setQuickAddOpen(false);
    // 회기 전환 시에만 기본 날짜 재설정
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTerm.id]);

  const dayItems = useMemo(
    () =>
      visibleTermItems
        .filter((item) => item.dateIso === selectedDate)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [visibleTermItems, selectedDate]
  );

  const doneCount = dayItems.filter((item) => item.done).length;
  const termPresets = useMemo(
    () =>
      (snapshot.runSheetRoutinePresets || []).filter(
        (p) => p.termId === activeTerm.id
      ),
    [snapshot.runSheetRoutinePresets, activeTerm.id]
  );
  const sameDayDueTasks = useMemo(
    () =>
      getSameDayDueEventTasks(
        snapshot,
        activeTerm.id,
        selectedDate,
        currentMember.id,
        canManage
      ),
    [snapshot, activeTerm.id, selectedDate, currentMember.id, canManage]
  );
  const pickerEventGroups = useMemo(
    () =>
      pickerModalOpen
        ? getActiveDateEventTasksForPicker(snapshot, activeTerm.id, selectedDate)
        : [],
    [pickerModalOpen, snapshot, activeTerm.id, selectedDate]
  );
  const existingLinkedTaskIds = useMemo(
    () =>
      new Set(
        dayItems
          .map((item) => item.linkedTaskId)
          .filter((id): id is string => Boolean(id))
      ),
    [dayItems]
  );

  // 일반 리더에게 위임된 항목이 전혀 없으면 홈에서 카드 숨김
  if (!canManage && visibleTermItems.length === 0) {
    return null;
  }

  const handleToggleDone = (item: DayRunSheetItem) => {
    const nowIso = new Date().toISOString();
    const nextDone = !item.done;
    onUpdateSnapshot((prev) => ({
      ...prev,
      dayRunSheetItems: (prev.dayRunSheetItems || []).map((cur) =>
        cur.id === item.id
          ? {
              ...cur,
              done: nextDone,
              doneAt: nextDone ? nowIso : undefined,
              doneByMemberId: nextDone ? currentMember.id : undefined,
              updatedAt: nowIso,
            }
          : cur
      ),
    }));
  };

  const handleLoadRoutines = () => {
    const nowIso = new Date().toISOString();
    const effectivePresets =
      termPresets.length > 0
        ? termPresets
        : buildDefaultRunSheetRoutinePresets(activeTerm.id, nowIso);
    const created = buildItemsFromRoutinePresets({
      presets: effectivePresets,
      existingItemsForDate: dayItems,
      termId: activeTerm.id,
      dateIso: selectedDate,
      createdByMemberId: currentMember.id,
      nowIso,
    });
    if (created.length === 0) {
      onToast('추가할 새 루틴이 없습니다.');
      return;
    }
    onUpdateSnapshot((prev) => ({
      ...prev,
      ...(termPresets.length === 0
        ? {
            runSheetRoutinePresets: [
              ...(prev.runSheetRoutinePresets || []),
              ...effectivePresets,
            ],
          }
        : {}),
      dayRunSheetItems: [...(prev.dayRunSheetItems || []), ...created],
    }));
    onToast(`주일 루틴 ${created.length}건을 불러왔습니다.`);
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    const nowIso = new Date().toISOString();
    const maxSort = dayItems.reduce((m, i) => Math.max(m, i.sortOrder || 0), 0);
    const nextItem: DayRunSheetItem = {
      id: createId('rs'),
      termId: activeTerm.id,
      dateIso: selectedDate,
      slot: quickSlot,
      title: trimmed,
      ...(quickAssigneeId ? { assigneeMemberId: quickAssigneeId } : {}),
      done: false,
      sortOrder: maxSort + 10,
      createdByMemberId: currentMember.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onUpdateSnapshot((prev) => ({
      ...prev,
      dayRunSheetItems: [...(prev.dayRunSheetItems || []), nextItem],
    }));
    setQuickTitle('');
    setQuickAddOpen(false);
  };

  const handleSaveEdit = (patch: {
    title: string;
    slot: RunSheetTimeSlot;
    timeLabel?: string;
    note?: string;
    assigneeMemberId?: string;
    assigneeText?: string;
  }) => {
    if (!editingItem) return;
    const nowIso = new Date().toISOString();
    onUpdateSnapshot((prev) => ({
      ...prev,
      dayRunSheetItems: (prev.dayRunSheetItems || []).map((cur) =>
        cur.id === editingItem.id ? { ...cur, ...patch, updatedAt: nowIso } : cur
      ),
    }));
  };

  const handleDeleteItem = (itemId: string) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      dayRunSheetItems: (prev.dayRunSheetItems || []).filter(
        (cur) => cur.id !== itemId
      ),
    }));
    onToast('항목을 삭제했습니다.');
  };

  const handleSavePresets = (nextTermPresets: RunSheetRoutinePreset[]) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      runSheetRoutinePresets: [
        ...(prev.runSheetRoutinePresets || []).filter(
          (p) => p.termId !== activeTerm.id
        ),
        ...nextTermPresets,
      ],
    }));
    onToast('루틴 프리셋을 저장했습니다.');
  };

  const handleImportEventTasks = (
    selected: Array<{ event: EventItem; task: TaskItem; slot: RunSheetTimeSlot }>
  ) => {
    const nowIso = new Date().toISOString();
    let sortCursor = dayItems.reduce((m, i) => Math.max(m, i.sortOrder || 0), 0);
    const created: DayRunSheetItem[] = selected.map(({ event, task, slot }) => {
      sortCursor += 10;
      return {
        id: createId('rs'),
        termId: activeTerm.id,
        dateIso: selectedDate,
        slot,
        title: `${task.title}`,
        note: event.title,
        ...(task.assigneeMemberId ? { assigneeMemberId: task.assigneeMemberId } : {}),
        linkedEventId: event.id,
        linkedTaskId: task.id,
        done: false,
        sortOrder: sortCursor,
        createdByMemberId: currentMember.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    });
    onUpdateSnapshot((prev) => ({
      ...prev,
      dayRunSheetItems: [...(prev.dayRunSheetItems || []), ...created],
    }));
    onToast(`행사 업무 ${created.length}건을 추가했습니다.`);
  };

  const handleCopyText = async () => {
    const ok = await copyPlainText(
      formatRunSheetAsText(selectedDate, dayItems, memberById)
    );
    onToast(ok ? '런시트를 복사했습니다.' : '복사에 실패했습니다.');
  };

  const overflowItems: ActionOverflowMenuItem[] = canManage
    ? [
        { id: 'routines', label: '주일 루틴 불러오기', icon: <Repeat className="h-3.5 w-3.5" />, onClick: handleLoadRoutines },
        { id: 'import-tasks', label: '행사 업무 가져오기', icon: <CalendarPlus className="h-3.5 w-3.5" />, onClick: () => setPickerModalOpen(true) },
        { id: 'manage-presets', label: '루틴 프리셋 관리', icon: <ListChecks className="h-3.5 w-3.5" />, onClick: () => setPresetsModalOpen(true) },
        { id: 'copy', label: '텍스트 복사', icon: <Copy className="h-3.5 w-3.5" />, onClick: () => void handleCopyText() },
        ...(selectedDate !== nextSunday
          ? [{ id: 'go-sunday', label: '다가오는 주일로', icon: <RotateCcw className="h-3.5 w-3.5" />, onClick: () => setSelectedDate(nextSunday) }]
          : []),
      ]
    : [];

  const showEmptyRoutineCta = canManage && dayItems.length === 0 && isSundayIso(selectedDate);
  const ddayText = formatDDayLabel(selectedDate, today);

  return (
    <ContentZone variant="action" className="space-y-t3">
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <div className="flex min-w-0 flex-wrap items-center gap-t2">
          <h2 className="shrink-0 text-[16px] font-extrabold tracking-tight text-ink-primary">
            당일 런시트
          </h2>
          <div className="inline-flex items-center rounded-xl bg-surface-recessed p-0.5">
            <button type="button" aria-label="이전 날짜" onClick={() => setSelectedDate((d) => addDaysIso(d, -1))} className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-white">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 text-[12.5px] font-bold text-ink-primary tabular-nums whitespace-nowrap">
              {formatKoreanShortDate(selectedDate)}
            </span>
            <button type="button" aria-label="다음 날짜" onClick={() => setSelectedDate((d) => addDaysIso(d, 1))} className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-white">
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums whitespace-nowrap">
            {ddayText === 'D-Day' ? '오늘' : ddayText}
          </span>
          {dayItems.length > 0 && (
            <span className="text-[12px] font-bold text-ink-muted tabular-nums whitespace-nowrap">
              {doneCount}/{dayItems.length}
            </span>
          )}
        </div>

        {canManage && (
          <div className="flex shrink-0 items-center gap-t1">
            {showEmptyRoutineCta ? (
              <button type="button" onClick={handleLoadRoutines} className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-brand-primary-hover">
                <Repeat className="h-3.5 w-3.5 shrink-0" />
                <span>주일 루틴 불러오기</span>
              </button>
            ) : (
              <button type="button" onClick={() => setQuickAddOpen((v) => !v)} className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-brand-primary-hover">
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>추가</span>
              </button>
            )}
            <ActionOverflowMenu compact label="런시트 메뉴" items={overflowItems} />
          </div>
        )}
      </div>

      {canManage && quickAddOpen && (
        <form onSubmit={handleQuickAdd} className="flex flex-wrap items-center gap-t2 rounded-2xl bg-surface-subtle p-t3">
          <div className="inline-flex rounded-xl bg-surface-recessed p-0.5">
            {RUN_SHEET_SLOT_ORDER.map((s) => (
              <button key={s} type="button" onClick={() => setQuickSlot(s)} className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition whitespace-nowrap ${quickSlot === s ? 'bg-white text-ink-primary shadow-2xs' : 'text-ink-muted hover:text-ink-secondary'}`}>
                {RUN_SHEET_SLOT_META[s].shortLabel}
              </button>
            ))}
          </div>
          <input type="text" autoFocus value={quickTitle} onChange={(e) => setQuickTitle(e.target.value)} placeholder="항목명 입력" className="min-w-[160px] flex-1 rounded-xl border border-line bg-white px-3 py-1.5 text-[13px] text-ink-primary outline-none focus:border-brand-primary" />
          <select value={quickAssigneeId} onChange={(e) => setQuickAssigneeId(e.target.value)} className="rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-primary outline-none">
            <option value="">담당자 미정</option>
            {activeMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <button type="submit" disabled={!quickTitle.trim()} className="min-h-[34px] whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-1.5 text-[12.5px] font-bold text-white disabled:opacity-40">
            등록
          </button>
        </form>
      )}

      {dayItems.length === 0 ? (
        <EmptyStateCard
          compact
          title={canManage ? '등록된 항목이 없어요' : '배정된 항목이 없어요'}
          action={canManage ? <button type="button" onClick={() => setQuickAddOpen(true)} className="min-h-[36px] whitespace-nowrap rounded-xl bg-surface-recessed px-3.5 py-1.5 text-[12.5px] font-bold text-ink-primary hover:bg-line">항목 추가</button> : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 gap-t3 @3xl/main:grid-cols-3">
          {RUN_SHEET_SLOT_ORDER.map((slot) => {
            const slotItems = dayItems.filter((item) => item.slot === slot);
            if (slotItems.length === 0) {
              return (
                <div key={slot} className="hidden rounded-2xl bg-surface-subtle/60 p-t3 @3xl/main:block">
                  <div className="flex items-center gap-t1 text-[12px] font-bold text-ink-subtle">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: RUN_SHEET_SLOT_META[slot].accentDot }} />
                    <span>{RUN_SHEET_SLOT_META[slot].label}</span>
                  </div>
                </div>
              );
            }
            const meta = RUN_SHEET_SLOT_META[slot];
            return (
              <div key={slot} className="space-y-t1 rounded-2xl bg-surface-subtle p-t3">
                <div className="mb-t1 flex items-center justify-between gap-t2">
                  <span className="inline-flex items-center gap-t1 text-[12px] font-extrabold text-ink-secondary">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.accentDot }} />
                    {meta.label}
                  </span>
                  <span className="text-[11px] font-bold text-ink-subtle tabular-nums">
                    {slotItems.filter((i) => i.done).length}/{slotItems.length}
                  </span>
                </div>
                {slotItems.map((item) => {
                  const assigneeLabel = resolveRunSheetAssigneeLabel(item, memberById);
                  const isMine = item.assigneeMemberId === currentMember.id;
                  return (
                    <div key={item.id} className="flex items-center gap-t1 rounded-xl bg-white px-1.5 py-1.5 shadow-2xs">
                      <button type="button" aria-label={`${item.title} ${item.done ? '미완료로 변경' : '완료 체크'}`} onClick={() => handleToggleDone(item)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-surface-subtle">
                        <span className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${item.done ? 'border-[#00A870] bg-[#00A870] text-white' : 'border-line-strong bg-white text-transparent'}`}>
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </button>
                      <button type="button" disabled={!canManage} onClick={() => canManage && setEditingItem(item)} className={`min-w-0 flex-1 text-left ${canManage ? 'cursor-pointer' : 'cursor-default'}`}>
                        <p className={`truncate text-[13px] font-semibold ${item.done ? 'text-ink-subtle line-through' : 'text-ink-primary'}`}>
                          {item.timeLabel && <span className="mr-1 text-[11.5px] font-bold text-gold-ink tabular-nums">{item.timeLabel}</span>}
                          {item.title}
                        </p>
                        {item.note && <p className="line-clamp-1 text-[11px] text-ink-muted">{item.note}</p>}
                      </button>
                      <button type="button" disabled={!canManage} onClick={() => canManage && setEditingItem(item)} className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${assigneeLabel ? (isMine ? 'bg-brand-soft text-brand-primary' : 'bg-surface-recessed text-ink-secondary') : 'border border-dashed border-line-strong text-ink-subtle'}`}>
                        {assigneeLabel || '미배정'}
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {sameDayDueTasks.length > 0 && (
        <div className="border-t border-surface-recessed pt-t2">
          <div className="mb-t1 text-[11.5px] font-bold text-ink-muted">
            당일 마감 행사 업무 {sameDayDueTasks.length}
          </div>
          <div className="flex flex-wrap gap-t2">
            {sameDayDueTasks.map(({ event, task }) => (
              <button key={task.id} type="button" onClick={() => onOpenTask(task.id)} className="inline-flex max-w-full items-center gap-t1 rounded-xl bg-surface-subtle px-2.5 py-1.5 text-[12px] font-semibold text-ink-primary hover:bg-brand-soft">
                <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10.5px] font-bold text-ink-muted">{event.title}</span>
                <span className="truncate">{task.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <RunSheetItemEditModal
        open={Boolean(editingItem)}
        item={editingItem}
        dateIso={selectedDate}
        members={snapshot.members}
        canSendReminder={Boolean(onSendManualReminder)}
        onSave={handleSaveEdit}
        onDelete={handleDeleteItem}
        onSendDelegationPush={onSendManualReminder ? async (memberId, item) => {
          await onSendManualReminder({
            recipientMemberIds: [memberId],
            title: `[${formatKoreanShortDate(item.dateIso)} 런시트] ${item.title}`,
            body: `${RUN_SHEET_SLOT_META[item.slot].label}${item.timeLabel ? ` (${item.timeLabel})` : ''} 담당 요청입니다.${item.note ? ` ${item.note}` : ''}`,
          });
        } : undefined}
        onCopyDelegationKakao={async (item, name) => {
          const ok = await copyPlainText(buildDelegationKakaoText(item, name));
          onToast(ok ? '위임 카톡 문구를 복사했습니다.' : '복사에 실패했습니다.');
        }}
        onClose={() => setEditingItem(null)}
      />
      <RunSheetRoutinePresetsModal open={presetsModalOpen} termId={activeTerm.id} presets={termPresets} members={snapshot.members} onSavePresets={handleSavePresets} onClose={() => setPresetsModalOpen(false)} />
      <RunSheetEventTasksPickerModal open={pickerModalOpen} dateIso={selectedDate} eventTaskGroups={pickerEventGroups} existingLinkedTaskIds={existingLinkedTaskIds} onImportTasks={handleImportEventTasks} onClose={() => setPickerModalOpen(false)} />
    </ContentZone>
  );
};
