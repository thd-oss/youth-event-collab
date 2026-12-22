import React, { useId } from 'react';
import { ListChecks, Plus, Send } from 'lucide-react';
import { EventItem, PhaseDef, TaskItem } from '../../types/domain';
import { ModalActionBar, TdsModal } from '../TdsModal';

interface MeetingSendToWorkspaceModalProps {
  open: boolean;
  itemText: string;
  termEvents: EventItem[];
  termPhases: PhaseDef[];
  selectedEventTasks: TaskItem[];
  phaseNameById: Map<string, string>;
  sendEventId: string;
  sendTargetKind: 'NEW_TASK' | 'TASK_CHECKLIST';
  sendPhaseId: string;
  sendTaskId: string;
  onChangeEventId: (eventId: string) => void;
  onChangeTargetKind: (kind: 'NEW_TASK' | 'TASK_CHECKLIST') => void;
  onChangePhaseId: (phaseId: string) => void;
  onChangeTaskId: (taskId: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export const MeetingSendToWorkspaceModal: React.FC<
  MeetingSendToWorkspaceModalProps
> = ({
  open,
  itemText,
  termEvents,
  termPhases,
  selectedEventTasks,
  phaseNameById,
  sendEventId,
  sendTargetKind,
  sendPhaseId,
  sendTaskId,
  onChangeEventId,
  onChangeTargetKind,
  onChangePhaseId,
  onChangeTaskId,
  onSubmit,
  onClose,
}) => {
  const uid = useId().replace(/:/g, '');
  const formId = `${uid}-send-workspace-form`;

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="작업실로 보내기"
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={onClose}
              className="whitespace-nowrap rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-secondary hover:bg-surface-subtle"
            >
              취소
            </button>
          }
          primary={
            <button
              type="submit"
              form={formId}
              disabled={
                !sendEventId ||
                (sendTargetKind === 'TASK_CHECKLIST' && !sendTaskId)
              }
              className="inline-flex items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>
                {sendTargetKind === 'NEW_TASK'
                  ? '업무로 보내기'
                  : '체크목록에 추가'}
              </span>
            </button>
          }
        />
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-t4">
        <div className="rounded-2xl bg-brand-soft px-3.5 py-3 text-[13.5px] font-bold text-ink-primary ring-1 ring-[#D8E7FF]">
          <p className="text-ko-wrap">{itemText}</p>
        </div>

        <div className="space-y-t2">
          <label
            htmlFor={`${uid}-send-event`}
            className="block text-[12px] font-semibold text-ink-muted"
          >
            대상 행사
          </label>
          <select
            id={`${uid}-send-event`}
            value={sendEventId}
            onChange={(e) => onChangeEventId(e.target.value)}
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13.5px]"
          >
            {termEvents.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} ({ev.startDate})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-t2">
          <span className="block text-[12px] font-semibold text-ink-muted">
            보낼 위치
          </span>
          <div
            role="radiogroup"
            aria-label="작업실 등록 방식"
            className="grid grid-cols-2 rounded-xl bg-surface-canvas p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={sendTargetKind === 'NEW_TASK'}
              onClick={() => onChangeTargetKind('NEW_TASK')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-bold transition ${
                sendTargetKind === 'NEW_TASK'
                  ? 'bg-white text-brand-primary shadow-2xs'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>새 업무</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={sendTargetKind === 'TASK_CHECKLIST'}
              onClick={() => onChangeTargetKind('TASK_CHECKLIST')}
              className={`inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-bold transition ${
                sendTargetKind === 'TASK_CHECKLIST'
                  ? 'bg-white text-brand-primary shadow-2xs'
                  : 'text-ink-muted hover:text-ink-primary'
              }`}
            >
              <ListChecks className="h-3.5 w-3.5 shrink-0" />
              <span>기존 업무 체크목록</span>
            </button>
          </div>
        </div>

        {sendTargetKind === 'NEW_TASK' ? (
          <div className="space-y-t2">
            <label
              htmlFor={`${uid}-send-phase`}
              className="block text-[12px] font-semibold text-ink-muted"
            >
              업무 단계
            </label>
            <select
              id={`${uid}-send-phase`}
              value={sendPhaseId}
              onChange={(e) => onChangePhaseId(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13.5px]"
            >
              {termPhases.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-t2">
            <label
              htmlFor={`${uid}-send-task`}
              className="block text-[12px] font-semibold text-ink-muted"
            >
              체크목록을 추가할 업무
            </label>
            {selectedEventTasks.length === 0 ? (
              <p className="rounded-xl bg-surface-subtle px-3.5 py-3 text-[12.5px] font-medium text-ink-muted">
                등록된 업무가 없어 &apos;새 업무&apos;로 먼저 추가해 주세요.
              </p>
            ) : (
              <select
                id={`${uid}-send-task`}
                value={sendTaskId}
                onChange={(e) => onChangeTaskId(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13.5px]"
              >
                {selectedEventTasks.map((t) => {
                  const pName = phaseNameById.get(t.phaseId);
                  return (
                    <option key={t.id} value={t.id}>
                      {pName ? `[${pName}] ` : ''}
                      {t.title}
                      {t.status === 'DONE' ? ' (완료)' : ''}
                    </option>
                  );
                })}
              </select>
            )}
          </div>
        )}
      </form>
    </TdsModal>
  );
};
