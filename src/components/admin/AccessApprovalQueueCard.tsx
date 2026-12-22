import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  Link2,
  Loader2,
  RefreshCw,
  Square,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  Member,
  MemberStandingRole,
  StandingRoleDef,
} from '../../types/domain';
import {
  AccessRequestItem,
  ApproveAccessRequestInput,
} from '../../repositories/DataRepository';
import {
  getMemberOrgRoleLabels,
  isSystemChurchMember,
} from '../../utils/orgChartDisplay';
import {
  isPlaceholderMemberEmail,
  matchUnjoinedOrgMember,
} from '../../utils/permissions';
import { StandingRoleTagPicker } from '../StandingRoleTagPicker';
import { ContentZone, MemberAvatar, RolePill } from '../UiPrimitives';

function formatCompactRequestTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface AccessApprovalQueueCardProps {
  snapshot?: AppSnapshot;
  activeTermId: string;
  requests: AccessRequestItem[];
  pendingCount: number;
  loading: boolean;
  standingRoles: StandingRoleDef[];
  members: Member[];
  memberStandingRoles: MemberStandingRole[];
  onEditMember?: (member: Member) => void;
  onRefresh?: () => Promise<void>;
  onApprove?: (items: ApproveAccessRequestInput[]) => Promise<void>;
  onReject?: (emails: string[]) => Promise<void>;
  onRemove?: (emails: string[]) => Promise<void>;
}

/**
 * 운영 > 멤버 탭 최상단의 접근 승인 대기 단일 정본 카드.
 * - 대기자 0명일 때는 중복 새로고침 버튼 없이 컴팩트 1줄 상태로 축소 표시한다.
 * - 대기자 >= 1명일 때만 일괄 선택·직책 태그 지정·승인/거절 영역을 펼친다.
 */
export const AccessApprovalQueueCard: React.FC<AccessApprovalQueueCardProps> = ({
  snapshot,
  activeTermId,
  requests,
  pendingCount,
  loading,
  standingRoles,
  members,
  memberStandingRoles,
  onEditMember,
  onRefresh,
  onApprove,
  onReject,
  onRemove,
}) => {
  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );
  const historyRequests = useMemo(
    () => requests.filter((r) => r.status !== 'pending'),
    [requests]
  );

  const memberByEmail = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) {
      const normalized = m.email.trim().toLowerCase();
      if (normalized) map.set(normalized, m);
    }
    return map;
  }, [members]);

  const standingRoleById = useMemo(
    () => new Map(standingRoles.map((r) => [r.id, r])),
    [standingRoles]
  );

  // 조직도에 @youth.church 임시 이메일로 선등록된 미가입 멤버 목록 (직책 보유 우선 · 가나다순)
  const unjoinedOrgMembers = useMemo(() => {
    return members
      .filter((m) => isPlaceholderMemberEmail(m.email) && !isSystemChurchMember(m))
      .map((member) => ({
        member,
        orgRoleLabel: snapshot
          ? getMemberOrgRoleLabels(snapshot, activeTermId, member.id).join(' · ')
          : '',
      }))
      .sort((a, b) => {
        const aHasRole = a.orgRoleLabel ? 0 : 1;
        const bHasRole = b.orgRoleLabel ? 0 : 1;
        if (aHasRole !== bHasRole) return aHasRole - bHasRole;
        return a.member.name.localeCompare(b.member.name, 'ko');
      });
  }, [members, snapshot, activeTermId]);

  const unjoinedById = useMemo(
    () => new Map(unjoinedOrgMembers.map((x) => [x.member.id, x])),
    [unjoinedOrgMembers]
  );

  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [roleIdsByEmail, setRoleIdsByEmail] = useState<
    Record<string, string[]>
  >({});
  const [linkMemberIdByEmail, setLinkMemberIdByEmail] = useState<
    Record<string, string>
  >({});
  const [displayNameByEmail, setDisplayNameByEmail] = useState<
    Record<string, string>
  >({});
  const manualLinkTouchedRef = useRef<Set<string>>(new Set());
  const [approveBusy, setApproveBusy] = useState(false);
  const [rejectBusy, setRejectBusy] = useState(false);
  const [removingEmail, setRemovingEmail] = useState<string | null>(null);

  useEffect(() => {
    const validSet = new Set(pendingRequests.map((r) => r.email));
    setSelectedEmails((prev) => prev.filter((email) => validSet.has(email)));
    for (const email of Array.from(manualLinkTouchedRef.current)) {
      if (!validSet.has(email)) manualLinkTouchedRef.current.delete(email);
    }
  }, [pendingRequests]);

  // 대기 요청의 실명·구글 이름을 조직도 미가입 명단과 자동 매칭 (수동 선택 항목은 보호)
  useEffect(() => {
    if (pendingRequests.length === 0) return;
    const candidateMembers = unjoinedOrgMembers.map((x) => x.member);
    setLinkMemberIdByEmail((prev) => {
      const next: Record<string, string> = {};
      const usedIds = new Set<string>();
      const validPendingEmails = new Set(pendingRequests.map((r) => r.email));

      // 1) 수동 선택한 유효 매핑을 우선 고정
      for (const email of Array.from(validPendingEmails)) {
        const chosen = prev[email];
        if (
          manualLinkTouchedRef.current.has(email) &&
          chosen &&
          unjoinedById.has(chosen) &&
          !usedIds.has(chosen)
        ) {
          next[email] = chosen;
          usedIds.add(chosen);
        } else if (manualLinkTouchedRef.current.has(email)) {
          next[email] = '';
        }
      }

      // 2) 나머지 대기 요청 자동 매칭
      for (const req of pendingRequests) {
        if (manualLinkTouchedRef.current.has(req.email)) continue;
        const matched = matchUnjoinedOrgMember(
          candidateMembers,
          req.name,
          req.googleName,
          usedIds
        );
        if (matched) {
          next[req.email] = matched.id;
          usedIds.add(matched.id);
        } else {
          next[req.email] = '';
        }
      }

      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((k) => prev[k] === next[k])
      ) {
        return prev;
      }
      return next;
    });
  }, [pendingRequests, unjoinedOrgMembers, unjoinedById]);

  useEffect(() => {
    const validRoleIds = new Set(standingRoles.map((r) => r.id));
    setRoleIdsByEmail((prev) => {
      const next: Record<string, string[]> = {};
      let changed = false;
      for (const [email, ids] of Object.entries(prev)) {
        const filtered = ids.filter((id) => validRoleIds.has(id));
        if (filtered.length !== ids.length) changed = true;
        if (filtered.length > 0) next[email] = filtered;
      }
      return changed ? next : prev;
    });
  }, [standingRoles, activeTermId]);

  const effectivePending = Math.max(pendingCount, pendingRequests.length);
  const allSelected =
    pendingRequests.length > 0 &&
    selectedEmails.length === pendingRequests.length;

  const toggleEmail = (email: string) => {
    setSelectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelectedEmails([]);
    } else {
      setSelectedEmails(pendingRequests.map((r) => r.email));
    }
  };

  const handleApproveSelected = async () => {
    if (!onApprove || selectedEmails.length === 0) return;
    const selectedSet = new Set(selectedEmails);
    const items: ApproveAccessRequestInput[] = pendingRequests
      .filter((r) => selectedSet.has(r.email))
      .map((r) => {
        const linkedId = linkMemberIdByEmail[r.email]?.trim() || '';
        const linkedMember = linkedId ? unjoinedById.get(linkedId)?.member : undefined;
        const customDisplayName = (
          displayNameByEmail[r.email] ??
          r.name ??
          ''
        ).trim();
        return {
          email: r.email,
          ...(linkedMember
            ? {
                linkMemberId: linkedMember.id,
                name: linkedMember.name,
              }
            : {
                name: customDisplayName || r.name,
              }),
          standingRoleIds: roleIdsByEmail[r.email] || [],
          termId: activeTermId,
        };
      });
    if (items.length === 0) return;

    setApproveBusy(true);
    try {
      await onApprove(items);
      setSelectedEmails([]);
      setRoleIdsByEmail((prev) => {
        const next = { ...prev };
        for (const item of items) delete next[item.email];
        return next;
      });
      setLinkMemberIdByEmail((prev) => {
        const next = { ...prev };
        for (const item of items) {
          delete next[item.email];
          manualLinkTouchedRef.current.delete(item.email);
        }
        return next;
      });
      setDisplayNameByEmail((prev) => {
        const next = { ...prev };
        for (const item of items) delete next[item.email];
        return next;
      });
    } finally {
      setApproveBusy(false);
    }
  };

  const handleRejectSelected = async () => {
    if (!onReject || selectedEmails.length === 0) return;
    setRejectBusy(true);
    try {
      await onReject(selectedEmails);
      setSelectedEmails([]);
    } finally {
      setRejectBusy(false);
    }
  };

  return (
    <ContentZone
      variant={effectivePending > 0 ? 'action' : 'reference'}
      padding="compact"
      className={`space-y-t3 ${
        effectivePending > 0 ? 'md:border-[#FDE68A] md:bg-[#FFFEFA]' : ''
      }`}
    >
      {/* 헤더: 대기자 0명일 때는 단일 1줄 상태 + 새로고침 1개 */}
      <div className="flex flex-wrap items-center justify-between gap-t2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-t2">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              effectivePending > 0
                ? 'bg-[#FEF3C7] text-[#B45309]'
                : 'bg-white text-ink-muted ring-1 ring-line'
            }`}
          >
            <UserCheck className="h-4 w-4" />
          </div>
          <h3 className="text-ko-wrap text-[14.5px] font-bold text-ink-primary">
            접근 승인 대기
          </h3>
          <RolePill
            label={effectivePending > 0 ? `대기 ${effectivePending}명` : '없음'}
            colorToken={effectivePending > 0 ? 'amber' : 'slate'}
            prefixDot={effectivePending > 0}
          />
        </div>

        <div className="flex shrink-0 items-center gap-t2">
          {pendingRequests.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink-secondary transition hover:bg-surface-canvas"
            >
              {allSelected ? (
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
              ) : (
                <Square className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
              )}
              <span>{allSelected ? '선택 해제' : '전체 선택'}</span>
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void onRefresh()}
              aria-label="접근 요청 새로고침"
              className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink-secondary transition hover:bg-surface-canvas disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* 대기자 리스트 */}
      {pendingRequests.length > 0 && (
        <div className="space-y-t3">
          <div className="divide-y divide-surface-canvas overflow-hidden rounded-2xl border border-line bg-white">
            {pendingRequests.map((req) => {
              const checked = selectedEmails.includes(req.email);
              const displayName = req.name?.trim() || req.email.split('@')[0];
              const reqTime = formatCompactRequestTime(req.requestedAt);
              const linkedMemberId = linkMemberIdByEmail[req.email] || '';
              const linkedEntry = linkedMemberId
                ? unjoinedById.get(linkedMemberId)
                : undefined;
              const otherSelectedIds = new Set(
                Object.entries(linkMemberIdByEmail)
                  .filter(([email, id]) => email !== req.email && Boolean(id))
                  .map(([, id]) => id)
              );
              const showGoogleDiff =
                Boolean(req.googleName?.trim()) &&
                req.googleName!.trim() !== displayName;

              return (
                <div
                  key={req.email}
                  className={`space-y-t3 px-3 py-3 transition sm:px-3.5 ${
                    checked ? 'bg-brand-soft' : 'bg-white'
                  }`}
                >
                  <label className="flex min-w-0 cursor-pointer items-center gap-t2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleEmail(req.email)}
                      aria-label={`${displayName} 접근 승인 선택`}
                      className="h-4 w-4 shrink-0 rounded accent-brand-primary"
                    />
                    {req.picture ? (
                      <img
                        src={req.picture}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-line"
                      />
                    ) : (
                      <MemberAvatar
                        name={displayName}
                        colorToken="blue"
                        size="sm"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-t2 gap-y-0.5">
                        <span className="shrink-0 whitespace-nowrap text-[13.5px] font-bold text-ink-primary">
                          {displayName}
                        </span>
                        {showGoogleDiff && (
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-muted">
                            Google: {req.googleName}
                          </span>
                        )}
                        {reqTime && (
                          <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-ink-subtle tabular-nums">
                            {reqTime}
                          </span>
                        )}
                      </div>
                      <p
                        title={req.email}
                        className="truncate text-[12px] text-ink-muted"
                      >
                        {req.email}
                      </p>
                    </div>
                  </label>

                  <div className="space-y-t2 pl-6">
                    <div className="flex flex-wrap items-center gap-t2">
                      {unjoinedOrgMembers.length > 0 && (
                        <select
                          aria-label={`${displayName} 조직도 명단 연결`}
                          value={linkedMemberId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            manualLinkTouchedRef.current.add(req.email);
                            setLinkMemberIdByEmail((prev) => ({
                              ...prev,
                              [req.email]: nextId,
                            }));
                          }}
                          className="h-8 min-w-0 max-w-full rounded-xl border border-line bg-white px-2.5 text-[12px] font-semibold text-ink-secondary outline-none focus:border-brand-primary"
                        >
                          <option value="">새 리더로 등록</option>
                          {unjoinedOrgMembers.map(({ member, orgRoleLabel }) => (
                            <option
                              key={member.id}
                              value={member.id}
                              disabled={otherSelectedIds.has(member.id)}
                            >
                              {member.name}
                              {orgRoleLabel ? ` · ${orgRoleLabel}` : ''}
                            </option>
                          ))}
                        </select>
                      )}

                      {linkedEntry ? (
                        <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg bg-[#E6F9F1] px-2 py-1 text-[11px] font-bold text-[#007A52]">
                          <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>조직도 &apos;{linkedEntry.member.name}&apos; 연동</span>
                        </span>
                      ) : (
                        <input
                          type="text"
                          aria-label={`${displayName} 앱 표시 이름`}
                          maxLength={40}
                          value={displayNameByEmail[req.email] ?? displayName}
                          onChange={(e) =>
                            setDisplayNameByEmail((prev) => ({
                              ...prev,
                              [req.email]: e.target.value,
                            }))
                          }
                          placeholder="표시할 실명"
                          className="h-8 w-36 min-w-0 rounded-xl border border-line bg-surface-subtle px-2.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[12px]"
                        />
                      )}
                    </div>

                    <StandingRoleTagPicker
                      compact
                      standingRoles={standingRoles}
                      selectedRoleIds={roleIdsByEmail[req.email] || []}
                      onChange={(nextRoleIds) =>
                        setRoleIdsByEmail((prev) => ({
                          ...prev,
                          [req.email]: nextRoleIds,
                        }))
                      }
                      ariaLabel={`${displayName} 승인 시 직책 태그`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-t2">
            {onApprove && (
              <button
                type="button"
                disabled={
                  selectedEmails.length === 0 || approveBusy || rejectBusy
                }
                onClick={() => void handleApproveSelected()}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2 text-[13px] font-bold text-white tabular-nums transition hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:bg-ink-subtle sm:flex-none"
              >
                {approveBusy ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <UserCheck className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>선택 {selectedEmails.length}명 승인</span>
              </button>
            )}
            {onReject && (
              <button
                type="button"
                disabled={
                  selectedEmails.length === 0 || approveBusy || rejectBusy
                }
                onClick={() => void handleRejectSelected()}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-[#FFF0F1] px-3.5 py-2 text-[12.5px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {rejectBusy && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                )}
                <span>선택 거절</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 처리 이력 */}
      {historyRequests.length > 0 && (
        <details className="tds-details tds-details-flat">
          <summary className="text-[12px] font-semibold text-ink-muted tabular-nums">
            처리 이력 {historyRequests.length}건
          </summary>
          <div className="mt-t2 divide-y divide-line/60 rounded-2xl border border-line bg-white px-3 py-1">
            {historyRequests.map((req) => {
              const displayName = req.name?.trim() || req.email.split('@')[0];
              const reviewedTime = formatCompactRequestTime(
                req.reviewedAt || req.lastSeenAt
              );
              const matchedMember =
                req.status === 'approved'
                  ? memberByEmail.get(req.email.trim().toLowerCase())
                  : undefined;
              const matchedRoles = matchedMember
                ? memberStandingRoles
                    .filter(
                      (msr) =>
                        msr.termId === activeTermId &&
                        msr.memberId === matchedMember.id
                    )
                    .map((msr) => standingRoleById.get(msr.standingRoleId))
                    .filter((r): r is StandingRoleDef => Boolean(r))
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                : [];

              return (
                <div
                  key={req.email}
                  className="flex items-center justify-between gap-t2 py-2"
                >
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-t2 gap-y-t1">
                    <RolePill
                      label={req.status === 'approved' ? '승인됨' : '거절됨'}
                      colorToken={
                        req.status === 'approved' ? 'emerald' : 'rose'
                      }
                    />
                    <span className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-ink-primary">
                      {matchedMember?.name || displayName}
                    </span>
                    {matchedMember &&
                      (matchedRoles.length > 0 ? (
                        matchedRoles.map((role) => (
                          <RolePill
                            key={role.id}
                            label={role.name}
                            colorToken={role.colorToken}
                            prefixDot
                          />
                        ))
                      ) : (
                        <RolePill label="리더" colorToken="slate" />
                      ))}
                    <span
                      title={req.email}
                      className="min-w-0 truncate text-[11.5px] text-ink-muted"
                    >
                      {req.email}
                    </span>
                    {reviewedTime && (
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-ink-subtle tabular-nums">
                        {reviewedTime}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-t1">
                    {matchedMember && onEditMember && (
                      <button
                        type="button"
                        onClick={() => onEditMember(matchedMember)}
                        aria-label={`${matchedMember.name} 직책 및 정보 편집`}
                        className="ui-target-btn shrink-0 rounded-lg p-1 text-ink-muted transition hover:bg-line hover:text-ink-primary"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onRemove && (
                      <button
                        type="button"
                        disabled={removingEmail === req.email}
                        onClick={async () => {
                          setRemovingEmail(req.email);
                          try {
                            await onRemove([req.email]);
                          } finally {
                            setRemovingEmail(null);
                          }
                        }}
                        aria-label={`${displayName} 처리 이력 삭제`}
                        className="ui-target-btn shrink-0 rounded-lg p-1 text-ink-subtle transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </ContentZone>
  );
};
