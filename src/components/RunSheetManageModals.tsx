import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Plus,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import {
  DayRunSheetItem,
  EventItem,
  Member,
  RunSheetRoutineCadence,
  RunSheetRoutinePreset,
  RunSheetTimeSlot,
  TaskItem,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import {
  buildDefaultRunSheetRoutinePresets,
  RUN_SHEET_CADENCE_LABEL,
  RUN_SHEET_SLOT_META,
  RUN_SHEET_SLOT_ORDER,
} from '../utils/runSheetUtils';
import { formatKoreanShortDate } from '../utils/temporalBridge';
import { ModalActionBar, TdsModal } from './TdsModal';

interface RunSheetItemEditModalProps {
  open: boolean;
  item: DayRunSheetItem | null;
  dateIso: string;
  members: Member[];
  canSendReminder: boolean;
  onSave: (patch: {
    title: string;
    slot: RunSheetTimeSlot;
    timeLabel?: string;
    note?: string;
    assigneeMemberId?: string;
    assigneeText?: string;
  }) => void;
  onDelete?: (itemId: string) => void;
  onSendDelegationPush?: (memberId: string, item: DayRunSheetItem) => Promise<void>;
  onCopyDelegationKakao: (item: DayRunSheetItem, assigneeName: string) => void;
  onClose: () => void;
}

export const RunSheetItemEditModal: React.FC<RunSheetItemEditModalProps> = ({
  open,
  item,
  dateIso,
  members,
  canSendReminder,
  onSave,
  onDelete,
  onSendDelegationPush,
  onCopyDelegationKakao,
  onClose,
}) => {
  const [title, setTitle] = useState('');
  const [slot, setSlot] = useState<RunSheetTimeSlot>('before_worship');
  const [timeLabel, setTimeLabel] = useState('');
  const [note, setNote] = useState('');
  const [assigneeMemberId, setAssigneeMemberId] = useState('');
  const [assigneeText, setAssigneeText] = useState('');
  const [sendingPush, setSendingPush] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(item?.title || '');
    setSlot(item?.slot || 'before_worship');
    setTimeLabel(item?.timeLabel || '');
    setNote(item?.note || '');
    setAssigneeMemberId(item?.assigneeMemberId || '');
    setAssigneeText(item?.assigneeText || '');
    setSendingPush(false);
  }, [open, item]);

  const sortedMembers = useMemo(
    () =>
      [...members].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [members]
  );

  const selectedMember = useMemo(
    () => sortedMembers.find((m) => m.id === assigneeMemberId),
    [sortedMembers, assigneeMemberId]
  );
  const resolvedAssigneeName =
    selectedMember?.name || assigneeText.trim() || '';

  const previewItem: DayRunSheetItem | null = item
    ? {
        ...item,
        title: title.trim() || item.title,
        slot,
        timeLabel: timeLabel.trim() || undefined,
        note: note.trim() || undefined,
        assigneeMemberId: assigneeMemberId || undefined,
        assigneeText: assigneeMemberId ? undefined : assigneeText.trim() || undefined,
      }
    : null;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    onSave({
      title: trimmedTitle,
      slot,
      timeLabel: timeLabel.trim() || undefined,
      note: note.trim() || undefined,
      assigneeMemberId: assigneeMemberId || undefined,
      assigneeText: assigneeMemberId ? undefined : assigneeText.trim() || undefined,
    });
    onClose();
  };

  const handlePush = async () => {
    if (!previewItem || !assigneeMemberId || !onSendDelegationPush) return;
    setSendingPush(true);
    try {
      await onSendDelegationPush(assigneeMemberId, previewItem);
    } finally {
      setSendingPush(false);
    }
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title={item ? '항목 편집 · 위임' : '런시트 항목 추가'}
      contextMeta={
        <span className="inline-flex items-center gap-t1 text-[12px] font-semibold text-ink-muted">
          {formatKoreanShortDate(dateIso)}
        </span>
      }
      footer={
        <ModalActionBar
          secondary={
            item && onDelete ? (
              <button
                type="button"
                onClick={() => {
                  onDelete(item.id);
                  onClose();
                }}
                className="inline-flex min-h-[40px] items-center gap-t1 rounded-xl px-3 py-2 text-[13px] font-semibold text-[#C81E2B] transition hover:bg-[#FFF0F1]"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>삭제</span>
              </button>
            ) : undefined
          }
          primary={
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-surface-recessed px-4 py-2 text-[13px] font-semibold text-ink-secondary transition hover:bg-line"
              >
                취소
              </button>
              <button
                type="button"
                disabled={!title.trim()}
                onClick={() => handleSubmit()}
                className="min-h-[40px] rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-40"
              >
                저장
              </button>
            </>
          }
        />
      }
    >
      <form onSubmit={handleSubmit} className="space-y-t3">
        <div className="space-y-t2">
          <label className="block text-[12px] font-bold text-ink-secondary">
            제목
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="예: 출석 QR 세팅"
            className="w-full rounded-xl border border-line bg-white px-3 py-2.5 text-[14px] font-medium text-ink-primary outline-none focus:border-brand-primary"
          />
        </div>

        <div className="space-y-t2">
          <span className="block text-[12px] font-bold text-ink-secondary">
            시간대
          </span>
          <div className="grid grid-cols-3 gap-t1 rounded-xl bg-surface-recessed p-1">
            {RUN_SHEET_SLOT_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSlot(s)}
                className={`min-h-[34px] rounded-lg text-[12.5px] font-bold transition ${
                  slot === s
                    ? 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {RUN_SHEET_SLOT_META[s].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
          <div className="space-y-t2">
            <label className="block text-[12px] font-bold text-ink-secondary">
              시각 메모
            </label>
            <input
              type="text"
              value={timeLabel}
              onChange={(e) => setTimeLabel(e.target.value)}
              placeholder="예: 13:00"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] text-ink-primary outline-none focus:border-brand-primary"
            />
          </div>

          <div className="space-y-t2">
            <label className="block text-[12px] font-bold text-ink-secondary">
              담당자
            </label>
            <select
              value={assigneeMemberId}
              onChange={(e) => {
                setAssigneeMemberId(e.target.value);
                if (e.target.value) setAssigneeText('');
              }}
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] font-medium text-ink-primary outline-none focus:border-brand-primary"
            >
              <option value="">미배정 / 직접 입력</option>
              {sortedMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!assigneeMemberId && (
          <div className="space-y-t2">
            <label className="block text-[12px] font-bold text-ink-secondary">
              직접 입력 담당자
            </label>
            <input
              type="text"
              value={assigneeText}
              onChange={(e) => setAssigneeText(e.target.value)}
              placeholder="예: 방송실 간사, 옮김이 2명"
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] text-ink-primary outline-none focus:border-brand-primary"
            />
          </div>
        )}

        <div className="space-y-t2">
          <label className="block text-[12px] font-bold text-ink-secondary">
            메모
          </label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="현장 체크 사항"
            className="w-full resize-none rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] leading-relaxed text-ink-primary outline-none focus:border-brand-primary"
          />
        </div>

        {previewItem && resolvedAssigneeName && (
          <div className="flex flex-wrap items-center gap-t2 rounded-2xl bg-surface-subtle p-t3">
            <span className="mr-auto text-[12px] font-bold text-ink-secondary">
              {resolvedAssigneeName} 위임
            </span>
            {canSendReminder && assigneeMemberId && onSendDelegationPush && (
              <button
                type="button"
                disabled={sendingPush}
                onClick={() => void handlePush()}
                className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                <span>{sendingPush ? '발송 중' : '앱 알림 보내기'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onCopyDelegationKakao(previewItem, resolvedAssigneeName)
              }
              className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-1.5 text-[12px] font-bold text-ink-primary transition hover:bg-surface-canvas"
            >
              <Copy className="h-3.5 w-3.5 shrink-0" />
              <span>카톡 문구 복사</span>
            </button>
          </div>
        )}
      </form>
    </TdsModal>
  );
};

interface RunSheetRoutinePresetsModalProps {
  open: boolean;
  termId: string;
  presets: RunSheetRoutinePreset[];
  members: Member[];
  onSavePresets: (nextPresets: RunSheetRoutinePreset[]) => void;
  onClose: () => void;
}

export const RunSheetRoutinePresetsModal: React.FC<
  RunSheetRoutinePresetsModalProps
> = ({ open, termId, presets, members, onSavePresets, onClose }) => {
  const [draft, setDraft] = useState<RunSheetRoutinePreset[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [newCadence, setNewCadence] = useState<RunSheetRoutineCadence>('weekly');
  const [newSlot, setNewSlot] = useState<RunSheetTimeSlot>('before_worship');
  const [newAssigneeId, setNewAssigneeId] = useState('');

  useEffect(() => {
    if (!open) return;
    setDraft(
      [...presets].sort((a, b) => a.sortOrder - b.sortOrder)
    );
    setNewTitle('');
    setNewCadence('weekly');
    setNewSlot('before_worship');
    setNewAssigneeId('');
  }, [open, presets]);

  const sortedMembers = useMemo(
    () =>
      [...members].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [members]
  );

  const memberNameById = useMemo(
    () => new Map(members.map((m) => [m.id, m.name])),
    [members]
  );

  const handleAddPreset = () => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const maxSort = draft.reduce((m, p) => Math.max(m, p.sortOrder || 0), 0);
    setDraft((prev) => [
      ...prev,
      {
        id: createId('rsp'),
        termId,
        cadence: newCadence,
        slot: newSlot,
        title: trimmed,
        ...(newAssigneeId ? { defaultAssigneeMemberId: newAssigneeId } : {}),
        enabled: true,
        sortOrder: maxSort + 10,
        updatedAt: new Date().toISOString(),
      },
    ]);
    setNewTitle('');
    setNewAssigneeId('');
  };

  const handleSave = () => {
    onSavePresets(draft);
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="주일 루틴 프리셋 관리"
      wide
      footer={
        <ModalActionBar
          secondary={
            draft.length === 0 ? (
              <button
                type="button"
                onClick={() =>
                  setDraft(buildDefaultRunSheetRoutinePresets(termId))
                }
                className="inline-flex min-h-[40px] items-center gap-t1 rounded-xl px-3 py-2 text-[13px] font-semibold text-ink-secondary transition hover:bg-surface-recessed"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>기본 루틴 복원</span>
              </button>
            ) : undefined
          }
          primary={
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-surface-recessed px-4 py-2 text-[13px] font-semibold text-ink-secondary transition hover:bg-line"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="min-h-[40px] rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                저장
              </button>
            </>
          }
        />
      }
    >
      <div className="space-y-t4">
        <div className="divide-y divide-surface-recessed rounded-2xl border border-line bg-white">
          {draft.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] font-medium text-ink-muted">
              등록된 루틴이 없습니다.
            </p>
          ) : (
            draft.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center gap-t2 px-3 py-2.5"
              >
                <button
                  type="button"
                  aria-label={preset.enabled ? '비활성화' : '활성화'}
                  onClick={() =>
                    setDraft((prev) =>
                      prev.map((p) =>
                        p.id === preset.id
                          ? {
                              ...p,
                              enabled: !p.enabled,
                              updatedAt: new Date().toISOString(),
                            }
                          : p
                      )
                    )
                  }
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${
                    preset.enabled
                      ? 'border-[#00A870] bg-[#00A870] text-white'
                      : 'border-line-strong bg-white text-transparent'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-t1">
                    <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-bold text-ink-secondary">
                      {RUN_SHEET_CADENCE_LABEL[preset.cadence]}
                    </span>
                    <span className="rounded-md bg-gold-soft px-1.5 py-0.5 text-[10.5px] font-bold text-gold-ink">
                      {RUN_SHEET_SLOT_META[preset.slot].shortLabel}
                    </span>
                    <span
                      className={`truncate text-[13.5px] font-semibold ${
                        preset.enabled
                          ? 'text-ink-primary'
                          : 'text-ink-subtle line-through'
                      }`}
                    >
                      {preset.title}
                    </span>
                  </div>
                  {preset.defaultAssigneeMemberId && (
                    <p className="mt-0.5 text-[11.5px] font-medium text-ink-muted">
                      기본 담당: {memberNameById.get(preset.defaultAssigneeMemberId) || '미지정'}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="루틴 삭제"
                  onClick={() =>
                    setDraft((prev) => prev.filter((p) => p.id !== preset.id))
                  }
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="space-y-t2 rounded-2xl bg-surface-subtle p-t3">
          <div className="grid grid-cols-1 gap-t2 sm:grid-cols-[1fr_auto_auto]">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleAddPreset();
                }
              }}
              placeholder="새 루틴 항목명"
              className="min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-[13px] text-ink-primary outline-none focus:border-brand-primary"
            />
            <select
              value={newCadence}
              onChange={(e) =>
                setNewCadence(e.target.value as RunSheetRoutineCadence)
              }
              className="rounded-xl border border-line bg-white px-2.5 py-2 text-[12.5px] font-semibold text-ink-primary outline-none"
            >
              <option value="weekly">매주</option>
              <option value="first_sunday">매월 첫째 주</option>
            </select>
            <select
              value={newSlot}
              onChange={(e) => setNewSlot(e.target.value as RunSheetTimeSlot)}
              className="rounded-xl border border-line bg-white px-2.5 py-2 text-[12.5px] font-semibold text-ink-primary outline-none"
            >
              {RUN_SHEET_SLOT_ORDER.map((s) => (
                <option key={s} value={s}>
                  {RUN_SHEET_SLOT_META[s].shortLabel}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-t2">
            <select
              value={newAssigneeId}
              onChange={(e) => setNewAssigneeId(e.target.value)}
              className="min-w-0 flex-1 rounded-xl border border-line bg-white px-2.5 py-2 text-[12.5px] font-medium text-ink-primary outline-none"
            >
              <option value="">기본 담당자 없음</option>
              {sortedMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!newTitle.trim()}
              onClick={handleAddPreset}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-t1 rounded-xl bg-ink-primary px-3.5 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-ink-secondary disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>추가</span>
            </button>
          </div>
        </div>
      </div>
    </TdsModal>
  );
};

interface RunSheetEventTasksPickerModalProps {
  open: boolean;
  dateIso: string;
  eventTaskGroups: Array<{ event: EventItem; tasks: TaskItem[] }>;
  existingLinkedTaskIds: Set<string>;
  onImportTasks: (
    selected: Array<{ event: EventItem; task: TaskItem; slot: RunSheetTimeSlot }>
  ) => void;
  onClose: () => void;
}

export const RunSheetEventTasksPickerModal: React.FC<
  RunSheetEventTasksPickerModalProps
> = ({
  open,
  dateIso,
  eventTaskGroups,
  existingLinkedTaskIds,
  onImportTasks,
  onClose,
}) => {
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(
    () => new Set()
  );
  const [targetSlot, setTargetSlot] =
    useState<RunSheetTimeSlot>('before_worship');

  useEffect(() => {
    if (!open) return;
    setSelectedTaskIds(new Set());
    setTargetSlot('before_worship');
  }, [open, dateIso]);

  const toggleTask = (taskId: string) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const handleConfirm = () => {
    const chosen: Array<{
      event: EventItem;
      task: TaskItem;
      slot: RunSheetTimeSlot;
    }> = [];
    for (const group of eventTaskGroups) {
      for (const task of group.tasks) {
        if (selectedTaskIds.has(task.id) && !existingLinkedTaskIds.has(task.id)) {
          chosen.push({ event: group.event, task, slot: targetSlot });
        }
      }
    }
    if (chosen.length === 0) return;
    onImportTasks(chosen);
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="행사 업무 가져오기"
      contextMeta={
        <span className="text-[12px] font-semibold text-ink-muted">
          {formatKoreanShortDate(dateIso)}
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-surface-recessed px-4 py-2 text-[13px] font-semibold text-ink-secondary transition hover:bg-line"
              >
                취소
              </button>
              <button
                type="button"
                disabled={selectedTaskIds.size === 0}
                onClick={handleConfirm}
                className="min-h-[40px] rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-40"
              >
                선택한 {selectedTaskIds.size}건 추가
              </button>
            </>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="flex items-center justify-between gap-t2">
          <span className="text-[12px] font-bold text-ink-secondary">
            추가 시간대
          </span>
          <div className="inline-flex rounded-xl bg-surface-recessed p-0.5">
            {RUN_SHEET_SLOT_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setTargetSlot(s)}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition ${
                  targetSlot === s
                    ? 'bg-white text-ink-primary shadow-2xs'
                    : 'text-ink-muted hover:text-ink-secondary'
                }`}
              >
                {RUN_SHEET_SLOT_META[s].shortLabel}
              </button>
            ))}
          </div>
        </div>

        {eventTaskGroups.length === 0 ? (
          <p className="rounded-2xl bg-surface-subtle px-4 py-8 text-center text-[13px] font-medium text-ink-muted">
            해당 날짜에 진행 중인 미완료 행사 업무가 없습니다.
          </p>
        ) : (
          <div className="space-y-t3">
            {eventTaskGroups.map(({ event, tasks }) => (
              <div
                key={event.id}
                className="overflow-hidden rounded-2xl border border-line bg-white"
              >
                <div className="bg-surface-subtle px-3 py-2 text-[12.5px] font-bold text-ink-primary">
                  {event.title}
                </div>
                <div className="divide-y divide-surface-recessed">
                  {tasks.map((task) => {
                    const alreadyAdded = existingLinkedTaskIds.has(task.id);
                    const checked = selectedTaskIds.has(task.id);
                    return (
                      <label
                        key={task.id}
                        className={`flex items-center gap-t2 px-3 py-2.5 ${
                          alreadyAdded
                            ? 'cursor-not-allowed opacity-55'
                            : 'cursor-pointer hover:bg-surface-offwhite'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={alreadyAdded}
                          checked={checked}
                          onChange={() => toggleTask(task.id)}
                          className="h-4 w-4 rounded border-line-strong text-brand-primary focus:ring-brand-primary"
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-primary">
                          {task.title}
                        </span>
                        {alreadyAdded ? (
                          <span className="shrink-0 rounded-md bg-surface-recessed px-1.5 py-0.5 text-[10.5px] font-bold text-ink-muted">
                            추가됨
                          </span>
                        ) : (
                          <span className="shrink-0 text-[11px] font-semibold text-ink-subtle tabular-nums">
                            {task.dueDate.slice(5)}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </TdsModal>
  );
};
