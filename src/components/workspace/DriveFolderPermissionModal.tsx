import React, { useId, useMemo, useState } from 'react';
import { Search, ShieldCheck, Users, X } from 'lucide-react';
import {
  DriveFolderAccessRole,
  EventItem,
  Member,
} from '../../types/domain';
import { DRIVE_ACCESS_ROLE_LABELS } from '../../constants/terminology';
import { EffectiveDriveFolderAccess } from '../../utils/permissions';
import { ModalActionBar, TdsModal } from '../TdsModal';
import {
  ActionOverflowMenu,
  MemberAvatar,
  MemberIdentityRow,
} from '../UiPrimitives';

const ACCESS_ROLE_OPTIONS: DriveFolderAccessRole[] = ['none', 'reader', 'writer'];

export interface MemberDriveAccessEntry {
  member: Member;
  access: EffectiveDriveFolderAccess;
  roleLabel: string;
}

interface DriveFolderPermissionModalProps {
  open: boolean;
  event: EventItem;
  memberAccessList: MemberDriveAccessEntry[];
  accessSummary: {
    writers: number;
    readers: number;
    blocked: number;
    allowed: number;
  };
  onUpdateFolderPermission: (params: {
    eventId: string;
    memberId: string;
    role: DriveFolderAccessRole;
  }) => Promise<void>;
  onBulkUpdateFolderPermissions: (params: {
    eventId: string;
    updates: Array<{ memberId: string; role: DriveFolderAccessRole }>;
  }) => Promise<void>;
  onToast: (message: string) => void;
  onClose: () => void;
}

/**
 * 행사(TF) 폴더 접근 권한 관리 모달.
 * 일괄 권한 프리셋 3종은 ⋯ 메뉴로 수납하고 개별 멤버 3단 권한 제어를 깔끔하게 제공한다.
 */
export const DriveFolderPermissionModal: React.FC<DriveFolderPermissionModalProps> = ({
  open,
  event,
  memberAccessList,
  accessSummary,
  onUpdateFolderPermission,
  onBulkUpdateFolderPermissions,
  onToast,
  onClose,
}) => {
  const uid = useId().replace(/:/g, '');
  const accessSearchId = `${uid}-access-search`;

  const [accessSearch, setAccessSearch] = useState('');
  const [busyPermMemberId, setBusyPermMemberId] = useState<string | null>(null);
  const [bulkPermBusy, setBulkPermBusy] = useState(false);

  const filteredAccessMembers = useMemo(() => {
    const q = accessSearch.trim().toLowerCase();
    if (!q) return memberAccessList;
    return memberAccessList.filter(
      ({ member, roleLabel }) =>
        member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        roleLabel.toLowerCase().includes(q)
    );
  }, [memberAccessList, accessSearch]);

  const handleBulkPreset = async (
    preset: 'tf_writers' | 'all_readers' | 'only_tf'
  ) => {
    setBulkPermBusy(true);
    try {
      const updates: Array<{ memberId: string; role: DriveFolderAccessRole }> =
        [];
      memberAccessList.forEach(({ member, access }) => {
        if (access.isManager) return;
        if (preset === 'tf_writers' && access.isTfMember) {
          updates.push({ memberId: member.id, role: 'writer' });
        } else if (preset === 'all_readers' && access.role === 'none') {
          updates.push({ memberId: member.id, role: 'reader' });
        } else if (preset === 'only_tf' && !access.isTfMember) {
          updates.push({ memberId: member.id, role: 'none' });
        }
      });

      if (updates.length === 0) {
        onToast('변경할 대상 멤버가 없습니다.');
        return;
      }

      await onBulkUpdateFolderPermissions({
        eventId: event.id,
        updates,
      });
    } finally {
      setBulkPermBusy(false);
    }
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="TF Drive 폴더 권한"
      contextMeta={
        <span className="truncate font-semibold text-ink-secondary">
          {event.title}
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-ink-primary px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-ink-secondary"
            >
              완료
            </button>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="flex items-center justify-between gap-t2 rounded-2xl bg-surface-subtle px-3.5 py-2.5">
          <div className="min-w-0 text-[12.5px]">
            <span className="font-semibold text-ink-muted">접근 현황</span>
            <span className="ml-2 whitespace-nowrap font-bold text-ink-primary tabular-nums">
              편집 {accessSummary.writers} · 보기 {accessSummary.readers} · 없음{' '}
              {accessSummary.blocked}
            </span>
          </div>
          <ActionOverflowMenu
            compact
            label="일괄 권한 프리셋"
            items={[
              {
                id: 'tf_writers',
                label: 'TF 전원 편집 허용',
                icon: <Users className="h-4 w-4 text-brand-primary" />,
                disabled: bulkPermBusy,
                onClick: () => void handleBulkPreset('tf_writers'),
              },
              {
                id: 'all_readers',
                label: '전체 리더 보기 허용',
                icon: <ShieldCheck className="h-4 w-4 text-ink-secondary" />,
                disabled: bulkPermBusy,
                onClick: () => void handleBulkPreset('all_readers'),
              },
              {
                id: 'only_tf',
                label: 'TF 외 접근 해제',
                tone: 'danger',
                dividerBefore: true,
                disabled: bulkPermBusy,
                onClick: () => void handleBulkPreset('only_tf'),
              },
            ]}
          />
        </div>

        <div className="relative">
          <label htmlFor={accessSearchId} className="sr-only">
            폴더 권한 대상 리더 검색
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle"
          />
          <input
            id={accessSearchId}
            type="text"
            value={accessSearch}
            onChange={(e) => setAccessSearch(e.target.value)}
            placeholder="이름, 이메일, 직책 검색"
            className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-9 pl-8 text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white sm:text-[13px]"
          />
          {accessSearch && (
            <button
              type="button"
              onClick={() => setAccessSearch('')}
              aria-label="검색어 지우기"
              className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-ink-subtle hover:bg-surface-canvas hover:text-ink-secondary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="scrollable-panel max-h-[min(19rem,48dvh)] divide-y divide-surface-canvas overflow-y-auto rounded-2xl border border-line bg-white">
          {filteredAccessMembers.map(({ member, access, roleLabel }) => {
            const isRowBusy = busyPermMemberId === member.id || bulkPermBusy;
            return (
              <div
                key={member.id}
                className="flex flex-col gap-t2 px-3.5 py-2.5 @min-[440px]:flex-row @min-[440px]:items-center @min-[440px]:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <MemberIdentityRow
                    name={member.name}
                    roleSummary={roleLabel}
                    leading={
                      <MemberAvatar
                        name={member.name}
                        colorToken={member.avatarColor}
                        size="xs"
                      />
                    }
                  />
                  <p className="truncate pl-8 text-[11.5px] text-ink-subtle">
                    {member.email}
                  </p>
                </div>

                <div className="shrink-0">
                  {access.isManager ? (
                    <span className="inline-flex items-center gap-t1 whitespace-nowrap rounded-xl bg-[#E6F9F1] px-2.5 py-1.5 text-[11.5px] font-bold text-[#007A52]">
                      <ShieldCheck
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>관리자</span>
                    </span>
                  ) : (
                    <div
                      role="group"
                      aria-label={`${member.name} 폴더 접근 권한`}
                      className="inline-flex w-full rounded-xl bg-surface-canvas p-0.5 @min-[440px]:w-auto"
                    >
                      {ACCESS_ROLE_OPTIONS.map((opt) => {
                        const active = access.role === opt;
                        const activeClass =
                          opt === 'writer'
                            ? 'bg-brand-primary text-white'
                            : opt === 'reader'
                            ? 'bg-ink-primary text-white'
                            : 'bg-white text-[#C81E2B] shadow-2xs';
                        return (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={active}
                            disabled={isRowBusy}
                            onClick={async () => {
                              if (active) return;
                              setBusyPermMemberId(member.id);
                              try {
                                await onUpdateFolderPermission({
                                  eventId: event.id,
                                  memberId: member.id,
                                  role: opt,
                                });
                              } finally {
                                setBusyPermMemberId(null);
                              }
                            }}
                            className={`min-h-[32px] flex-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition disabled:opacity-60 @min-[440px]:flex-none ${
                              active
                                ? activeClass
                                : 'text-ink-muted hover:text-ink-primary'
                            }`}
                          >
                            {opt === 'none'
                              ? '없음'
                              : DRIVE_ACCESS_ROLE_LABELS[opt]}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </TdsModal>
  );
};
