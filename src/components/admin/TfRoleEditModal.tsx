import React, { useEffect, useId, useState } from 'react';
import { TfRoleDef } from '../../types/domain';
import { ROLE_TERMS } from '../../constants/terminology';
import { createId } from '../../utils/scheduleEngine';
import { ModalActionBar, TdsModal } from '../TdsModal';
import { ColorTokenPicker, TdsSwitch } from '../UiPrimitives';

interface TfRoleEditModalProps {
  open: boolean;
  initialRole: TfRoleDef | null;
  onSave: (role: TfRoleDef) => void;
  onClose: () => void;
}

export const TfRoleEditModal: React.FC<TfRoleEditModalProps> = ({
  open,
  initialRole,
  onSave,
  onClose,
}) => {
  const uid = useId().replace(/:/g, '');
  const formId = `${uid}-tf-role-form`;
  const [draft, setDraft] = useState<TfRoleDef | null>(initialRole);

  useEffect(() => {
    if (!open || !initialRole) return;
    setDraft({
      ...initialRole,
      capabilities: { ...initialRole.capabilities },
    });
  }, [open, initialRole]);

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title={
        draft?.id
          ? `${ROLE_TERMS.tfDetailRole} 편집`
          : `새 ${ROLE_TERMS.tfDetailRole} 추가`
      }
      footer={
        draft ? (
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={formId}
                className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                TF 역할 저장
              </button>
            }
          />
        ) : undefined
      }
    >
      {draft && (
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.name.trim()) return;
            onSave({
              ...draft,
              id: draft.id || createId('tfr'),
              name: draft.name.trim(),
              description: draft.description.trim(),
            });
            onClose();
          }}
          className="space-y-t4"
        >
          <div>
            <label
              htmlFor={`${uid}-name`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              역할 이름
            </label>
            <input
              id={`${uid}-name`}
              type="text"
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="예: TF장, 프로그램, 홍보·디자인"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
            />
          </div>

          <div>
            <label
              htmlFor={`${uid}-desc`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              역할 메모
            </label>
            <input
              id={`${uid}-desc`}
              type="text"
              value={draft.description}
              onChange={(e) =>
                setDraft({ ...draft, description: e.target.value })
              }
              placeholder="예: 일정 조율 및 행사 총괄"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[13.5px]"
            />
          </div>

          <div>
            <span className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              배지 색상
            </span>
            <ColorTokenPicker
              value={draft.colorToken}
              onChange={(colorToken) => setDraft({ ...draft, colorToken })}
            />
          </div>

          <div className="space-y-t2 border-t border-surface-recessed pt-3">
            <span className="block text-[12px] font-semibold text-ink-muted">
              권한 설정
            </span>
            <TdsSwitch
              checked={draft.capabilities.canManageEventTasks}
              onChange={(checked) =>
                setDraft({
                  ...draft,
                  capabilities: {
                    ...draft.capabilities,
                    canManageEventTasks: checked,
                  },
                })
              }
              label="해당 행사 일정 · 업무 · 알림 편집"
            />
            <TdsSwitch
              checked={draft.capabilities.canSendTfReminders}
              onChange={(checked) =>
                setDraft({
                  ...draft,
                  capabilities: {
                    ...draft.capabilities,
                    canSendTfReminders: checked,
                  },
                })
              }
              label="해당 행사 수동 알림 발송"
            />
          </div>
        </form>
      )}
    </TdsModal>
  );
};
