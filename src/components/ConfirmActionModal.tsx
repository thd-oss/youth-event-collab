import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { ModalActionBar, TdsModal } from './TdsModal';

export interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  targetName: string;
  /** 짧은 영향 수치 배지 전용 (예: "체크리스트 3건", "배정 임원 2명 해제") */
  impactBadges?: ReadonlyArray<string>;
  /** 데이터 영구 삭제 등 즉각 주의가 필요한 경우 1줄 경고 */
  warningLine?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * window.confirm 및 확인 없는 즉시 파괴적 삭제를 대체하는 공용 확인 모달.
 */
export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  title,
  targetName,
  impactBadges = [],
  warningLine,
  confirmLabel = '삭제',
  cancelLabel = '취소',
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose,
}) => {
  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[44px] whitespace-nowrap rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-semibold text-ink-secondary transition hover:bg-surface-canvas disabled:opacity-50"
            >
              {cancelLabel}
            </button>
          }
          primary={
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className={`min-h-[44px] whitespace-nowrap rounded-2xl px-5 py-2.5 text-[14px] font-bold text-white transition active:scale-[0.98] disabled:opacity-50 ${
                tone === 'danger'
                  ? 'bg-[#F04452] hover:bg-[#D92D20]'
                  : 'bg-brand-primary hover:bg-brand-primary-hover'
              }`}
            >
              {confirmLabel}
            </button>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="flex items-start gap-t2 rounded-2xl bg-surface-subtle px-3.5 py-3">
          {tone === 'danger' && (
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-[#F04452]"
            />
          )}
          <div className="min-w-0 flex-1 space-y-t2">
            <p className="text-ko-wrap text-[14.5px] font-bold leading-snug text-ink-primary">
              {targetName}
            </p>
            {impactBadges.length > 0 && (
              <div className="flex flex-wrap gap-t2">
                {impactBadges.map((badge) => (
                  <span
                    key={badge}
                    className="rounded-md bg-white px-2 py-0.5 text-[11.5px] font-semibold text-ink-secondary ring-1 ring-line tabular-nums"
                  >
                    {badge}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        {warningLine && (
          <p className="text-ko-wrap px-1 text-[12.5px] font-semibold text-[#C81E2B]">
            {warningLine}
          </p>
        )}
      </div>
    </TdsModal>
  );
};
