import React, { useEffect, useId, useMemo, useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import {
  AppSnapshot,
  COLOR_TOKENS,
  FiscalTerm,
  Member,
  MemberStandingRole,
  StandingRoleDef,
} from '../../types/domain';
import { ROLE_TERMS } from '../../constants/terminology';
import {
  buildPlaceholderMemberEmail,
  wouldLeaveZeroTermAdmins,
} from '../../utils/permissions';
import { removeMembersFromSnapshot } from '../../utils/rotationEngine';
import { createId } from '../../utils/scheduleEngine';
import { StandingRoleTagPicker } from '../StandingRoleTagPicker';
import { ModalActionBar, TdsModal } from '../TdsModal';
import { ColorTokenPicker, RolePill, TdsSwitch } from '../UiPrimitives';

interface AddMemberModalProps {
  open: boolean;
  activeTerm: FiscalTerm;
  standingRoles: StandingRoleDef[];
  onAddMember: (params: {
    name: string;
    email: string;
    roleIds: string[];
  }) => void;
  onClose: () => void;
}

export const AddMemberModal: React.FC<AddMemberModalProps> = ({
  open,
  activeTerm,
  standingRoles,
  onAddMember,
  onClose,
}) => {
  const uid = useId().replace(/:/g, '');
  const formId = `${uid}-add-member-form`;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setName('');
    setEmail('');
    setRoleIds([]);
  }, [open]);

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="새 리더 추가"
      contextMeta={
        <span className="rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
          {activeTerm.name}
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="submit"
              form={formId}
              disabled={!name.trim()}
              className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-45"
            >
              리더 등록
            </button>
          }
        />
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onAddMember({
            name: name.trim(),
            email: email.trim() || buildPlaceholderMemberEmail(name),
            roleIds,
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
            리더 이름
          </label>
          <input
            id={`${uid}-name`}
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="이름 입력"
            className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
          />
        </div>
        <div>
          <label
            htmlFor={`${uid}-email`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            이메일 (선택)
          </label>
          <input
            id={`${uid}-email`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="example@gmail.com"
            className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[13.5px]"
          />
        </div>
        <div className="space-y-t2">
          <span className="block text-[12px] font-semibold text-ink-muted">
            직책 태그 ({activeTerm.name})
          </span>
          <StandingRoleTagPicker
            standingRoles={standingRoles}
            selectedRoleIds={roleIds}
            onChange={setRoleIds}
            ariaLabel="신규 리더 직책 태그 선택"
          />
        </div>
      </form>
    </TdsModal>
  );
};

interface EditMemberModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  member: Member | null;
  standingRoles: StandingRoleDef[];
  onSave: (
    updatedMember: Member,
    nextRoleIds: string[]
  ) => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

export const EditMemberModal: React.FC<EditMemberModalProps> = ({
  open,
  snapshot,
  activeTerm,
  member,
  standingRoles,
  onSave,
  onToast,
  onClose,
}) => {
  const uid = useId().replace(/:/g, '');
  const formId = `${uid}-member-edit-form`;

  const [draft, setDraft] = useState<Member | null>(member);
  const [roleIds, setRoleIds] = useState<string[]>([]);

  const standingRoleById = useMemo(
    () => new Map(standingRoles.map((r) => [r.id, r])),
    [standingRoles]
  );

  useEffect(() => {
    if (!open || !member) return;
    setDraft({ ...member });
    const assigned = snapshot.memberStandingRoles
      .filter(
        (msr) =>
          msr.termId === activeTerm.id &&
          msr.memberId === member.id &&
          standingRoleById.has(msr.standingRoleId)
      )
      .map((msr) => msr.standingRoleId);
    setRoleIds(Array.from(new Set(assigned)));
  }, [open, member, snapshot.memberStandingRoles, activeTerm.id, standingRoleById]);

  const isRoleDeselectBlocked = (role: StandingRoleDef): boolean => {
    if (!draft || !role.capabilities.canManageTerm) return false;
    const simulatedNextIds = roleIds.filter((id) => id !== role.id);
    const preserved = snapshot.memberStandingRoles.filter(
      (msr) => !(msr.termId === activeTerm.id && msr.memberId === draft.id)
    );
    const simulatedMsr: MemberStandingRole[] = [
      ...preserved,
      ...simulatedNextIds.map((standingRoleId) => ({
        id: `sim_${standingRoleId}`,
        termId: activeTerm.id,
        memberId: draft.id,
        standingRoleId,
      })),
    ];
    return wouldLeaveZeroTermAdmins(snapshot, activeTerm.id, simulatedMsr);
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="리더 정보 편집"
      footer={
        draft ? (
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={formId}
                className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
              >
                변경 저장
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
            const trimmedName = draft.name.trim();
            const trimmedEmail =
              draft.email.trim() || buildPlaceholderMemberEmail(trimmedName);
            const validRoleIds = Array.from(
              new Set(roleIds.filter((id) => standingRoleById.has(id)))
            );

            const preserved = snapshot.memberStandingRoles.filter(
              (msr) => !(msr.termId === activeTerm.id && msr.memberId === draft.id)
            );
            const simulatedMsr: MemberStandingRole[] = [
              ...preserved,
              ...validRoleIds.map((standingRoleId) => ({
                id: `sim_${standingRoleId}`,
                termId: activeTerm.id,
                memberId: draft.id,
                standingRoleId,
              })),
            ];
            if (wouldLeaveZeroTermAdmins(snapshot, activeTerm.id, simulatedMsr)) {
              onToast('최소 1명의 회기 관리자 직책은 유지해야 합니다.');
              return;
            }

            onSave(
              {
                ...draft,
                name: trimmedName,
                email: trimmedEmail,
              },
              validRoleIds
            );
            onClose();
          }}
          className="space-y-t4"
        >
          <div>
            <label
              htmlFor={`${uid}-mem-name`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              이름
            </label>
            <input
              id={`${uid}-mem-name`}
              type="text"
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
            />
          </div>
          <div>
            <label
              htmlFor={`${uid}-mem-email`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              이메일
            </label>
            <input
              id={`${uid}-mem-email`}
              type="email"
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[13px]"
            />
          </div>
          <div>
            <span className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              아바타 색상
            </span>
            <ColorTokenPicker
              value={draft.avatarColor}
              onChange={(c) => setDraft({ ...draft, avatarColor: c })}
            />
          </div>
          <div>
            <span className="mb-t2 block text-[12px] font-semibold text-ink-muted">
              직책 태그 ({activeTerm.name})
            </span>
            <StandingRoleTagPicker
              standingRoles={standingRoles}
              selectedRoleIds={roleIds}
              onChange={setRoleIds}
              ariaLabel={`${draft.name} 직책 태그 편집`}
              isRoleDeselectBlocked={isRoleDeselectBlocked}
              onBlockedDeselect={() =>
                onToast('최소 1명의 회기 관리자 직책은 유지해야 합니다.')
              }
            />
          </div>
        </form>
      )}
    </TdsModal>
  );
};

interface InviteCodesModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

export const InviteCodesModal: React.FC<InviteCodesModalProps> = ({
  open,
  snapshot,
  onUpdateSnapshot,
  onToast,
  onClose,
}) => {
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="초대 코드 관리"
      contextMeta={
        <span className="rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
          {snapshot.inviteCodes.length}개
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-ink-primary px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-ink-secondary"
            >
              닫기
            </button>
          }
        />
      }
    >
      <div className="space-y-t4">
        <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl border border-line bg-white">
          {snapshot.inviteCodes.map((inv) => (
            <div key={inv.id} className="space-y-t2 px-3.5 py-3">
              <div className="flex items-center justify-between gap-t2">
                <div className="flex min-w-0 flex-wrap items-center gap-t2">
                  <code className="break-all rounded-lg bg-surface-subtle px-2.5 py-0.5 text-[13.5px] font-extrabold tracking-wider text-brand-primary ring-1 ring-line">
                    {inv.code}
                  </code>
                  <RolePill
                    label={inv.isActive ? '활성' : '중지됨'}
                    colorToken={inv.isActive ? 'emerald' : 'slate'}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(inv.code);
                    onToast(`초대 코드 ${inv.code}를 복사했습니다.`);
                  }}
                  aria-label={`${inv.code} 복사`}
                  className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink-secondary transition hover:bg-surface-canvas"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <TdsSwitch
                checked={inv.isActive}
                label={inv.label || '리더십 초대 코드'}
                onChange={(checked) =>
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    inviteCodes: prev.inviteCodes.map((c) =>
                      c.id === inv.id ? { ...c, isActive: checked } : c
                    ),
                  }))
                }
              />
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newCode.trim()) return;
            onUpdateSnapshot((prev) => ({
              ...prev,
              inviteCodes: [
                ...prev.inviteCodes,
                {
                  id: createId('inv'),
                  workspaceId: prev.workspace.id,
                  code: newCode.trim().toUpperCase(),
                  label: newLabel.trim() || '리더십 초대 코드',
                  isActive: true,
                  createdAt: new Date().toISOString(),
                },
              ],
            }));
            setNewCode('');
            setNewLabel('');
            onToast('새 초대 코드를 발급했습니다.');
          }}
          className="space-y-t3 rounded-2xl bg-surface-subtle p-t3"
        >
          <p className="text-[12px] font-bold text-ink-secondary">새 초대 코드 발급</p>
          <div className="grid grid-cols-1 gap-t2 sm:grid-cols-2">
            <input
              type="text"
              required
              aria-label="새 초대 코드"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value.toUpperCase())}
              placeholder="새 코드 (예: LEADER2028)"
              className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-[16px] font-bold uppercase text-ink-primary focus:border-brand-primary focus:outline-none sm:text-[13px]"
            />
            <input
              type="text"
              aria-label="초대 코드 용도 메모"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="용도 메모"
              className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 text-[16px] text-ink-primary focus:border-brand-primary focus:outline-none sm:text-[13px]"
            />
          </div>
          <button
            type="submit"
            disabled={!newCode.trim()}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary py-2 text-[13px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-45"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>초대 코드 발급</span>
          </button>
        </form>
      </div>
    </TdsModal>
  );
};

interface DeleteMembersConfirmModalProps {
  snapshot: AppSnapshot;
  activeTermId: string;
  currentMemberId: string;
  targets: Member[];
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onSuccess: () => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

export const DeleteMembersConfirmModal: React.FC<
  DeleteMembersConfirmModalProps
> = ({
  snapshot,
  activeTermId,
  currentMemberId,
  targets,
  onUpdateSnapshot,
  onSuccess,
  onToast,
  onClose,
}) => {
  const targetIds = useMemo(
    () => new Set(targets.map((m) => m.id)),
    [targets]
  );

  const affectedStanding = snapshot.memberStandingRoles.filter((r) =>
    targetIds.has(r.memberId)
  ).length;
  const affectedTf = snapshot.tfAssignments.filter((a) =>
    targetIds.has(a.memberId)
  ).length;
  const affectedTasks = snapshot.tasks.filter(
    (t) =>
      (t.assigneeMemberId && targetIds.has(t.assigneeMemberId)) ||
      (t.assigneeMemberIds?.some((id) => targetIds.has(id)) ?? false) ||
      t.checklist.some((c) => c.assigneeMemberIds?.some((id) => targetIds.has(id)))
  ).length;

  return (
    <TdsModal
      open={targets.length > 0}
      onClose={onClose}
      title={
        targets.length === 1
          ? `"${targets[0].name}" 리더 삭제`
          : `선택한 리더 ${targets.length}명 삭제`
      }
      footer={
        targets.length > 0 ? (
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={onClose}
                className="whitespace-nowrap rounded-2xl border border-line bg-white px-4 py-2.5 text-[13.5px] font-bold text-ink-secondary transition hover:bg-surface-subtle"
              >
                취소
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => {
                  const safeIds = targets
                    .map((m) => m.id)
                    .filter((id) => id !== currentMemberId);
                  if (safeIds.length === 0) {
                    onClose();
                    return;
                  }
                  const safeSet = new Set(safeIds);
                  const remainingMembers = snapshot.members.filter(
                    (m) => !safeSet.has(m.id)
                  );
                  const remainingMsr = snapshot.memberStandingRoles.filter(
                    (msr) => !safeSet.has(msr.memberId)
                  );
                  // 현재 회기뿐 아니라 기존에 관리자가 있던 타 회기까지 모두 0명 관리자 방지 검증
                  const termsToGuard = snapshot.terms.filter(
                    (term) =>
                      term.id === activeTermId ||
                      !wouldLeaveZeroTermAdmins(
                        snapshot,
                        term.id,
                        snapshot.memberStandingRoles
                      )
                  );
                  const blockedTerm = termsToGuard.find((term) =>
                    wouldLeaveZeroTermAdmins(
                      snapshot,
                      term.id,
                      remainingMsr,
                      undefined,
                      remainingMembers
                    )
                  );
                  if (blockedTerm) {
                    onToast(
                      `${blockedTerm.name}에 최소 1명의 회기 관리자가 남아 있어야 합니다.`
                    );
                    return;
                  }

                  onUpdateSnapshot((prev) => {
                    if (prev.members.length - safeIds.length < 1) return prev;
                    return removeMembersFromSnapshot(prev, safeIds);
                  });
                  onSuccess();
                  onClose();
                  onToast(`리더 ${safeIds.length}명을 목록에서 정리했습니다.`);
                }}
                className="whitespace-nowrap rounded-2xl bg-[#F04452] px-5 py-2.5 text-[13.5px] font-bold text-white tabular-nums transition hover:bg-[#D92D3B]"
              >
                삭제하기 ({targets.length}명)
              </button>
            }
          />
        ) : undefined
      }
    >
      {targets.length > 0 && (
        <div className="space-y-t4">
          <div className="flex flex-wrap gap-t2 rounded-2xl bg-surface-subtle p-t3">
            {targets.map((m) => (
              <span
                key={m.id}
                className="shrink-0 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[12px] font-bold text-ink-primary shadow-2xs"
              >
                {m.name}
              </span>
            ))}
          </div>

          <div className="rounded-2xl border border-[#FEE2E2] bg-[#FFF8F8] px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-secondary">
            <p className="font-bold text-[#C81E2B]">함께 정리되는 연결 정보</p>
            <ul className="mt-t2 list-disc space-y-0.5 pl-4 text-[12px] tabular-nums">
              <li>
                {ROLE_TERMS.standingPosition} 배정: {affectedStanding}건 해제
              </li>
              <li>행사 TF 배정: {affectedTf}건 해제</li>
              <li>개인 지정 업무: {affectedTasks}건 미배정 전환</li>
            </ul>
          </div>
        </div>
      )}
    </TdsModal>
  );
};

export function createNewMemberRecord(
  workspaceId: string,
  existingCount: number,
  name: string,
  email: string
): Member {
  return {
    id: createId('mem'),
    workspaceId,
    name,
    email,
    avatarColor: COLOR_TOKENS[existingCount % COLOR_TOKENS.length],
    icalToken: `ical_${createId('tok')}`,
    pushEnabled: false,
    joinedAt: new Date().toISOString(),
  };
}
