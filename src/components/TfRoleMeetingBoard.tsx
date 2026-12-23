import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Plus,
  Users,
  X,
} from 'lucide-react';
import {
  MeetingRoleChecklistItem,
  MeetingRoleNote,
  Member,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import {
  COMMON_TF_ROLE_KEY,
  createRoleNoteId,
  normalizeTfRoleKey,
} from '../utils/meetingMergeUtils';

interface TfRoleMeetingBoardProps {
  roleNotes: MeetingRoleNote[];
  members: Member[];
  currentMemberId: string;
  recentlySyncedRoleKeys: string[];
  onUpdateRoleNotes: (
    updater: (prev: MeetingRoleNote[]) => MeetingRoleNote[]
  ) => void;
  onActiveMemoRoleChange: (roleKey: string | null) => void;
  onConvertChecklistToTask?: (
    roleKey: string,
    roleLabel: string,
    item: MeetingRoleChecklistItem
  ) => void;
  onOpenTask?: (taskId: string) => void;
}

/**
 * TF 회의록 핵심 영역: 역할별 체크리스트 + 메모 실시간 협업 보드.
 * - 상단 1줄 필터([전체] [내 역할] + 역할별 칩)로 필요한 역할에만 집중할 수 있다.
 * - 체크리스트 항목은 1클릭으로 행사 작업실 업무 스텝으로 승격 연동할 수 있다.
 */
export const TfRoleMeetingBoard: React.FC<TfRoleMeetingBoardProps> = ({
  roleNotes,
  members,
  currentMemberId,
  recentlySyncedRoleKeys,
  onUpdateRoleNotes,
  onActiveMemoRoleChange,
  onConvertChecklistToTask,
  onOpenTask,
}) => {
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [draftChecklistByRole, setDraftChecklistByRole] = useState<
    Record<string, string>
  >({});
  const [addingRoleOpen, setAddingRoleOpen] = useState(false);
  const [newRoleLabel, setNewRoleLabel] = useState('');

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.id, m.name])),
    [members]
  );

  const myRoleKeys = useMemo(
    () =>
      roleNotes
        .filter((r) => r.assigneeMemberIds.includes(currentMemberId))
        .map((r) => r.roleKey),
    [roleNotes, currentMemberId]
  );

  const syncedSet = useMemo(
    () => new Set(recentlySyncedRoleKeys),
    [recentlySyncedRoleKeys]
  );

  const visibleRoles = useMemo(() => {
    if (roleFilter === 'ALL') return roleNotes;
    if (roleFilter === 'MINE') {
      const mine = roleNotes.filter(
        (r) =>
          r.assigneeMemberIds.includes(currentMemberId) ||
          r.roleKey === COMMON_TF_ROLE_KEY
      );
      return mine.length > 0 ? mine : roleNotes;
    }
    return roleNotes.filter((r) => r.roleKey === roleFilter);
  }, [roleNotes, roleFilter, currentMemberId]);

  const updateRole = (
    roleKey: string,
    updater: (role: MeetingRoleNote) => MeetingRoleNote
  ) => {
    const nowIso = new Date().toISOString();
    onUpdateRoleNotes((prev) =>
      prev.map((r) =>
        r.roleKey === roleKey ? { ...updater(r), updatedAt: nowIso } : r
      )
    );
  };

  const handleAddChecklistItem = (roleKey: string) => {
    const text = (draftChecklistByRole[roleKey] || '').trim();
    if (!text) return;
    const nowIso = new Date().toISOString();
    const newItem: MeetingRoleChecklistItem = {
      id: createId('rchk'),
      text,
      done: false,
      updatedAt: nowIso,
      updatedByMemberId: currentMemberId,
    };
    updateRole(roleKey, (r) => ({
      ...r,
      checklist: [...r.checklist, newItem],
    }));
    setDraftChecklistByRole((prev) => ({ ...prev, [roleKey]: '' }));
  };

  const handleToggleChecklistItem = (roleKey: string, itemId: string) => {
    const nowIso = new Date().toISOString();
    updateRole(roleKey, (r) => ({
      ...r,
      checklist: r.checklist.map((item) =>
        item.id === itemId
          ? {
              ...item,
              done: !item.done,
              updatedAt: nowIso,
              updatedByMemberId: currentMemberId,
            }
          : item
      ),
    }));
  };

  const handleRemoveChecklistItem = (roleKey: string, itemId: string) => {
    updateRole(roleKey, (r) => ({
      ...r,
      checklist: r.checklist.filter((item) => item.id !== itemId),
    }));
  };

  const handleMemoChange = (roleKey: string, memo: string) => {
    const nowIso = new Date().toISOString();
    updateRole(roleKey, (r) => ({
      ...r,
      memo,
      memoUpdatedAt: nowIso,
      memoAuthorMemberId: currentMemberId,
    }));
  };

  const handleAddCustomRole = () => {
    const label = newRoleLabel.trim();
    if (!label) return;
    const roleKey = `custom_${normalizeTfRoleKey(label)}`;
    if (roleNotes.some((r) => r.roleKey === roleKey)) {
      setRoleFilter(roleKey);
      setNewRoleLabel('');
      setAddingRoleOpen(false);
      return;
    }
    const nowIso = new Date().toISOString();
    const created: MeetingRoleNote = {
      id: createRoleNoteId(roleKey),
      roleKey,
      roleLabel: label,
      assigneeMemberIds: [currentMemberId],
      memo: '',
      memoUpdatedAt: nowIso,
      checklist: [],
      updatedAt: nowIso,
    };
    onUpdateRoleNotes((prev) => {
      if (prev.some((r) => r.roleKey === roleKey)) return prev;
      const commonIdx = prev.findIndex(
        (r) => r.roleKey === COMMON_TF_ROLE_KEY
      );
      return commonIdx >= 0
        ? [...prev.slice(0, commonIdx), created, ...prev.slice(commonIdx)]
        : [...prev, created];
    });
    setNewRoleLabel('');
    setAddingRoleOpen(false);
    setRoleFilter('ALL');
  };

  return (
    <div className="space-y-t3">
      {/* 역할 필터 칩 1줄 */}
      <div className="flex flex-wrap items-center gap-t2">
        <button
          type="button"
          onClick={() => setRoleFilter('ALL')}
          className={`rounded-full px-2.5 py-1 text-[12px] font-bold transition ${
            roleFilter === 'ALL'
              ? 'bg-ink-primary text-white'
              : 'border border-line bg-white text-ink-secondary hover:bg-surface-canvas'
          }`}
        >
          전체 ({roleNotes.length})
        </button>

        {myRoleKeys.length > 0 && (
          <button
            type="button"
            onClick={() => setRoleFilter('MINE')}
            className={`rounded-full px-2.5 py-1 text-[12px] font-bold transition ${
              roleFilter === 'MINE'
                ? 'bg-brand-primary text-white'
                : 'border border-brand-border bg-brand-soft text-brand-primary hover:bg-brand-border'
            }`}
          >
            내 역할
          </button>
        )}

        {roleNotes.map((role) => {
          const active = roleFilter === role.roleKey;
          const doneCount = role.checklist.filter((c) => c.done).length;
          return (
            <button
              key={role.roleKey}
              type="button"
              onClick={() => setRoleFilter(active ? 'ALL' : role.roleKey)}
              className={`inline-flex items-center gap-t1 rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                active
                  ? 'bg-ink-primary text-white'
                  : 'border border-line bg-white text-ink-secondary hover:bg-surface-canvas'
              }`}
            >
              <span>{role.roleLabel}</span>
              {role.checklist.length > 0 && (
                <span className="text-[10.5px] opacity-75 tabular-nums">
                  {doneCount}/{role.checklist.length}
                </span>
              )}
            </button>
          );
        })}

        {addingRoleOpen ? (
          <div className="inline-flex items-center gap-t1 rounded-full border border-brand-primary bg-white px-2 py-0.5">
            <input
              type="text"
              autoFocus
              value={newRoleLabel}
              onChange={(e) => setNewRoleLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomRole();
                } else if (e.key === 'Escape') {
                  setAddingRoleOpen(false);
                }
              }}
              placeholder="역할명"
              className="w-24 bg-transparent text-[16px] font-semibold text-ink-primary outline-none sm:text-[12px]"
            />
            <button
              type="button"
              onClick={handleAddCustomRole}
              className="rounded-full bg-ink-primary px-2.5 py-0.5 text-[11px] font-bold text-white"
            >
              추가
            </button>
            <button
              type="button"
              aria-label="역할 추가 취소"
              onClick={() => setAddingRoleOpen(false)}
              className="ui-target-btn flex h-6 w-6 items-center justify-center text-ink-subtle hover:text-ink-primary"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAddingRoleOpen(true)}
            className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-line-strong px-2.5 py-1 text-[11.5px] font-semibold text-ink-muted transition hover:border-brand-primary hover:text-brand-primary"
          >
            <Plus className="h-3 w-3" />
            <span>역할</span>
          </button>
        )}
      </div>

      {/* 역할별 체크리스트 · 메모 카드 그리드 */}
      <div className="grid grid-cols-1 gap-t3 @min-[700px]:grid-cols-2">
        {visibleRoles.map((role) => {
          const isMine = role.assigneeMemberIds.includes(currentMemberId);
          const isSyncedPulse = syncedSet.has(role.roleKey);
          const doneCount = role.checklist.filter((c) => c.done).length;
          const assigneeNames = role.assigneeMemberIds
            .map((id) => memberNameMap.get(id))
            .filter((n): n is string => Boolean(n));

          return (
            <section
              key={role.roleKey}
              data-role-key={role.roleKey}
              className={`flex flex-col gap-t2 rounded-2xl p-t3 transition-all duration-300 ${
                isSyncedPulse
                  ? 'bg-brand-soft shadow-card ring-2 ring-brand-primary/30'
                  : isMine
                    ? 'bg-brand-soft/75 shadow-tile'
                    : 'bg-white shadow-tile'
              }`}
            >
              {/* 카드 헤더 */}
              <div className="flex items-center justify-between gap-t2">
                <div className="flex min-w-0 items-center gap-t2">
                  <h4 className="truncate text-[13.5px] font-extrabold text-ink-primary">
                    {role.roleLabel}
                  </h4>
                  {isMine && (
                    <span className="shrink-0 rounded-md bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-bold text-brand-primary">
                      내 역할
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-t2 text-[11.5px] font-semibold text-ink-muted">
                  {assigneeNames.length > 0 && (
                    <span className="inline-flex max-w-[120px] items-center gap-t1 truncate">
                      <Users className="h-3 w-3 shrink-0 text-ink-subtle" />
                      <span className="truncate">
                        {assigneeNames.slice(0, 3).join(', ')}
                      </span>
                    </span>
                  )}
                  {role.checklist.length > 0 && (
                    <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
                      {doneCount}/{role.checklist.length}
                    </span>
                  )}
                </div>
              </div>

              {/* 체크리스트 */}
              <div className="space-y-t1">
                {role.checklist.map((item) => (
                  <div
                    key={item.id}
                    className="group flex items-start gap-t2 rounded-xl px-1.5 py-1 hover:bg-surface-subtle"
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={item.done}
                      onClick={() =>
                        handleToggleChecklistItem(role.roleKey, item.id)
                      }
                      className="ui-target-btn mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-brand-primary"
                    >
                      {item.done ? (
                        <CheckCircle2 className="h-4 w-4 text-[#00A870]" />
                      ) : (
                        <Circle className="h-4 w-4 text-ink-subtle" />
                      )}
                    </button>
                    <span
                      className={`text-ko-wrap min-w-0 flex-1 text-[13px] leading-snug ${
                        item.done
                          ? 'text-ink-subtle line-through'
                          : 'font-medium text-ink-primary'
                      }`}
                    >
                      {item.text}
                    </span>
                    <div className="flex shrink-0 items-center gap-t2">
                      {item.convertedTaskId ? (
                        onOpenTask ? (
                          <button
                            type="button"
                            onClick={() => onOpenTask(item.convertedTaskId!)}
                            className="ui-target-btn inline-flex min-h-[26px] items-center gap-0.5 rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                          >
                            <span>업무</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52]">
                            업무 등록됨
                          </span>
                        )
                      ) : (
                        onConvertChecklistToTask && (
                          <button
                            type="button"
                            onClick={() =>
                              onConvertChecklistToTask(
                                role.roleKey,
                                role.roleLabel,
                                item
                              )
                            }
                            className="ui-target-btn inline-flex min-h-[26px] items-center rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary transition hover:bg-brand-soft hover:text-brand-primary"
                          >
                            작업실 등록
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        aria-label="체크 항목 삭제"
                        onClick={() =>
                          handleRemoveChecklistItem(role.roleKey, item.id)
                        }
                        className="ui-target-btn flex h-6 w-6 items-center justify-center rounded text-ink-subtle opacity-75 hover:bg-[#FFF0F1] hover:text-[#C81E2B] group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                {/* 빠른 항목 추가 1줄 */}
                <div className="flex items-center gap-t2 pt-0.5">
                  <input
                    type="text"
                    aria-label={`${role.roleLabel} 체크 항목 추가`}
                    value={draftChecklistByRole[role.roleKey] || ''}
                    onChange={(e) =>
                      setDraftChecklistByRole((prev) => ({
                        ...prev,
                        [role.roleKey]: e.target.value,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddChecklistItem(role.roleKey);
                      }
                    }}
                    placeholder="체크 항목 추가"
                    className="min-w-0 flex-1 rounded-xl border border-transparent bg-surface-subtle px-2.5 py-1.5 text-[16px] text-ink-primary outline-none placeholder:text-ink-subtle focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                  />
                  {(draftChecklistByRole[role.roleKey] || '').trim() && (
                    <button
                      type="button"
                      onClick={() => handleAddChecklistItem(role.roleKey)}
                      className="shrink-0 rounded-xl bg-ink-primary px-2.5 py-1.5 text-[11.5px] font-bold text-white"
                    >
                      추가
                    </button>
                  )}
                </div>
              </div>

              {/* 역할 메모 */}
              <textarea
                rows={2}
                aria-label={`${role.roleLabel} 메모`}
                value={role.memo}
                onFocus={() => onActiveMemoRoleChange(role.roleKey)}
                onBlur={() => onActiveMemoRoleChange(null)}
                onChange={(e) => handleMemoChange(role.roleKey, e.target.value)}
                placeholder={`${role.roleLabel} 메모`}
                className="w-full resize-y rounded-xl border border-line bg-surface-subtle px-2.5 py-2 text-[16px] leading-relaxed text-ink-primary outline-none placeholder:text-ink-subtle focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
              />
            </section>
          );
        })}
      </div>
    </div>
  );
};
