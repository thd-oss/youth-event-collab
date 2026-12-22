import React, { useEffect, useId, useState } from 'react';
import {
  AppSnapshot,
  FiscalTerm,
  MemberStandingRole,
  StandingRoleDef,
} from '../../types/domain';
import { ORG_VISIBILITY_TERMS, ROLE_TERMS } from '../../constants/terminology';
import { wouldLeaveZeroTermAdmins } from '../../utils/permissions';
import { createId } from '../../utils/scheduleEngine';
import { MemberMultiSelectPicker } from '../MemberMultiSelectPicker';
import { ModalActionBar, TdsModal } from '../TdsModal';
import { ColorTokenPicker, TdsSwitch } from '../UiPrimitives';

interface StandingRoleEditModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  initialRole: StandingRoleDef | null;
  canManageOrgLock?: boolean;
  onSave: (
    nextRole: StandingRoleDef,
    assignedMemberIds: string[]
  ) => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

/**
 * 임원 직책 기본 정보 · 권한 스위치 5종 · 담당 멤버 배정을 한 번에 관리하는 통합 편집 모달.
 * 저장 시 마지막 회기 구조 관리자(canManageTerm)가 0명이 되지 않도록 공용 가드를 검증한다.
 */
export const StandingRoleEditModal: React.FC<StandingRoleEditModalProps> = ({
  open,
  snapshot,
  activeTerm,
  initialRole,
  canManageOrgLock = false,
  onSave,
  onToast,
  onClose,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-standing-role-form`;

  const [draft, setDraft] = useState<StandingRoleDef | null>(initialRole);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open || !initialRole) return;
    setDraft({
      ...initialRole,
      capabilities: { ...initialRole.capabilities },
    });
    if (initialRole.id) {
      const assigned = snapshot.memberStandingRoles
        .filter(
          (msr) =>
            msr.termId === activeTerm.id && msr.standingRoleId === initialRole.id
        )
        .map((msr) => msr.memberId);
      setSelectedMemberIds(Array.from(new Set(assigned)));
    } else {
      setSelectedMemberIds([]);
    }
  }, [open, initialRole, snapshot.memberStandingRoles, activeTerm.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.name.trim()) return;

    const cleanRole: StandingRoleDef = {
      ...draft,
      id: draft.id || createId('sr'),
      name: draft.name.trim(),
      description: draft.description.trim(),
      capabilities: {
        ...draft.capabilities,
        canAccessLockedOrgChart: canManageOrgLock
          ? Boolean(draft.capabilities.canAccessLockedOrgChart)
          : Boolean(initialRole?.capabilities.canAccessLockedOrgChart),
      },
    };

    const nextRoles = draft.id
      ? snapshot.standingRoles.map((r) => (r.id === draft.id ? cleanRole : r))
      : [...snapshot.standingRoles, cleanRole];

    const preservedMsr = snapshot.memberStandingRoles.filter(
      (msr) =>
        !(msr.termId === activeTerm.id && msr.standingRoleId === cleanRole.id)
    );
    const uniqueMembers = Array.from(new Set(selectedMemberIds));
    const nextMsr: MemberStandingRole[] = [
      ...preservedMsr,
      ...uniqueMembers.map((memberId) => ({
        id: createId('msr'),
        termId: activeTerm.id,
        memberId,
        standingRoleId: cleanRole.id,
      })),
    ];

    if (
      draft.id &&
      wouldLeaveZeroTermAdmins(snapshot, activeTerm.id, nextMsr, nextRoles)
    ) {
      onToast('최소 1명의 회기 구조 관리자는 유지해야 합니다.');
      return;
    }

    onSave(cleanRole, uniqueMembers);
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title={
        draft?.id
          ? `${ROLE_TERMS.standingPosition} 편집`
          : `새 ${ROLE_TERMS.standingPosition} 추가`
      }
      wide
      footer={
        draft ? (
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={formId}
                className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                직책 저장
              </button>
            }
          />
        ) : undefined
      }
    >
      {draft && (
        <form id={formId} onSubmit={handleSubmit} className="space-y-t4">
          <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2">
            <div>
              <label
                htmlFor={`${idPrefix}-sr-name`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                직책 이름
              </label>
              <input
                id={`${idPrefix}-sr-name`}
                type="text"
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="예: 회장, 회계, 미디어팀장"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-sr-desc`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                역할 메모
              </label>
              <input
                id={`${idPrefix}-sr-desc`}
                type="text"
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
                placeholder="예: 예산 집행 및 결산 관리"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[13.5px]"
              />
            </div>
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

          <div className="space-y-t2 border-t border-surface-recessed pt-4">
            <span className="block text-[12px] font-semibold text-ink-muted">
              권한 설정
            </span>
            <div className="grid grid-cols-1 gap-t2 sm:grid-cols-2">
              <TdsSwitch
                checked={draft.capabilities.canManageTerm}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    capabilities: {
                      ...draft.capabilities,
                      canManageTerm: checked,
                    },
                  })
                }
                label="운영 구조 편집 (관리자)"
              />
              <TdsSwitch
                checked={draft.capabilities.canManageAllEvents}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    capabilities: {
                      ...draft.capabilities,
                      canManageAllEvents: checked,
                    },
                  })
                }
                label="전 행사 일정 · TF 배정"
              />
              <TdsSwitch
                checked={Boolean(draft.capabilities.isPrimaryTfContact)}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    capabilities: {
                      ...draft.capabilities,
                      isPrimaryTfContact: checked,
                    },
                  })
                }
                label="대표 소통 창구 (회장)"
              />
              <TdsSwitch
                checked={draft.capabilities.canSendReminders}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    capabilities: {
                      ...draft.capabilities,
                      canSendReminders: checked,
                    },
                  })
                }
                label="전 행사 수동 알림 발송"
              />
              <TdsSwitch
                checked={Boolean(draft.capabilities.canManageFinance)}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    capabilities: {
                      ...draft.capabilities,
                      canManageFinance: checked,
                    },
                  })
                }
                label="회계 · 결산 및 전체 사역비"
              />
              {canManageOrgLock && (
                <TdsSwitch
                  checked={Boolean(draft.capabilities.canAccessLockedOrgChart)}
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      capabilities: {
                        ...draft.capabilities,
                        canAccessLockedOrgChart: checked,
                      },
                    })
                  }
                  label={ORG_VISIBILITY_TERMS.rolePermissionSwitch}
                />
              )}
            </div>
          </div>

          <div className="space-y-t2 border-t border-surface-recessed pt-4">
            <span className="block text-[12px] font-semibold text-ink-muted tabular-nums">
              담당 멤버 ({selectedMemberIds.length}명)
            </span>
            <MemberMultiSelectPicker
              snapshot={snapshot}
              activeTerm={activeTerm}
              compact
              frameless
              showPushBadge={false}
              selectedMemberIds={selectedMemberIds}
              onChangeSelectedIds={setSelectedMemberIds}
              searchLabel="직책 담당 멤버 검색"
            />
          </div>
        </form>
      )}
    </TdsModal>
  );
};
