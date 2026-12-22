import React from 'react';
import { Trash2 } from 'lucide-react';
import { AppSnapshot, EventItem } from '../types/domain';
import { getEventDeleteImpact } from '../utils/eventDeletion';
import { ModalActionBar, TdsModal } from './TdsModal';

interface EventDeleteConfirmModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  event: EventItem | null;
  onClose: () => void;
  onConfirm: (eventId: string) => void;
}

export const EventDeleteConfirmModal: React.FC<EventDeleteConfirmModalProps> = ({
  open,
  snapshot,
  event,
  onClose,
  onConfirm,
}) => {
  if (!event) return null;

  const impact = getEventDeleteImpact(snapshot, event.id);
  const impactItems = [
    impact.taskCount > 0 ? `업무 ${impact.taskCount}건` : null,
    impact.tfCount > 0 ? `TF 배정 ${impact.tfCount}명` : null,
    impact.tfMeetingNoteCount > 0
      ? `TF 회의록 ${impact.tfMeetingNoteCount}건`
      : null,
  ].filter((x): x is string => Boolean(x));

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="행사를 삭제할까요?"
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] whitespace-nowrap rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink-secondary transition hover:bg-surface-subtle"
            >
              취소
            </button>
          }
          primary={
            <button
              type="button"
              onClick={() => onConfirm(event.id)}
              className="inline-flex min-h-[44px] items-center justify-center gap-t1 whitespace-nowrap rounded-2xl bg-[#F04452] px-5 py-2.5 text-[14px] font-bold text-white transition hover:bg-[#D92D3E]"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>행사 삭제</span>
            </button>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="rounded-2xl bg-surface-subtle px-4 py-3">
          <p className="text-[14.5px] font-bold text-ink-primary">{event.title}</p>
          {impactItems.length > 0 && (
            <p className="mt-t1 text-[12.5px] font-medium text-ink-muted tabular-nums">
              함께 삭제: {impactItems.join(' · ')}
            </p>
          )}
        </div>
        <p className="text-[13px] leading-relaxed text-[#C81E2B]">
          삭제한 행사와 연결된 업무·TF 배정은 복구할 수 없어요.
        </p>
      </div>
    </TdsModal>
  );
};
