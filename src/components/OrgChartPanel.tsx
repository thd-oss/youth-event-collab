import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Building2,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  HeartHandshake,
  Plus,
  Users,
  Wallet,
} from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../types/domain';
import {
  canEditOrgChart,
  canManageOrgChartLock,
  canViewOrgChart,
  isOrgChartLocked,
} from '../utils/permissions';
import {
  buildFallbackOrgChart,
  computeOrgChartStats,
  filterDisplayExecutiveRoles,
  formatOrgChartAsText,
} from '../utils/orgChartDisplay';
import { ORG_VISIBILITY_TERMS } from '../constants/terminology';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
} from './UiPrimitives';
import {
  OrgChartEditModal,
  OrgChartSaveBundle,
  OrgChartVisibilityConfirmModal,
  OrgEditTab,
} from './OrgChartEditModal';

export type { OrgChartSaveBundle } from './OrgChartEditModal';

interface OrgChartPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canEdit: boolean;
  canManageLock?: boolean;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onToggleOrgChartLock?: (nextLocked: boolean) => void;
  onOpenBudgetStatusTab?: () => void;
  onToast?: (message: string) => void;
}

/**
 * Tier 0(부장 ∥ 담당 교역자), 비대칭 커넥터, Tier 1(좌 행정팀 ∥ 우 목양팀)이
 * 동일 컬럼 트랙을 공유하는 반응형 그리드 컬럼 클래스 (display 클래스와 분리해 hidden 충돌 방지).
 * - >= 720px: 좌측 행정 고정폭(236~288px) ∥ 우측 목양 전체폭(1fr)
 * - <  720px: 단일 열 수직 스택 (목양팀 상단 order-1, 행정팀 하단 order-2)
 */
const ASYMMETRIC_TRACK_COLS =
  'grid-cols-1 gap-t3 ' +
  '@min-[720px]/org:grid-cols-[236px_minmax(0,1fr)] @min-[720px]/org:gap-t3 ' +
  '@min-[960px]/org:grid-cols-[256px_minmax(0,1fr)] ' +
  '@min-[1100px]/org:grid-cols-[272px_minmax(0,1fr)] ' +
  '@min-[1240px]/org:grid-cols-[288px_minmax(0,1fr)] @min-[1240px]/org:gap-t4';

/** 사람 이름을 간결한 태그(Pill) 형태로 통일 표기 */
const NameTag: React.FC<{
  name: string;
  isMe?: boolean;
  tone?: 'blue' | 'emerald' | 'slate' | 'violet';
  prefix?: string;
}> = ({ name, isMe = false, tone = 'slate', prefix }) => {
  const toneClass = isMe
    ? 'bg-brand-primary text-white ring-1 ring-brand-primary'
    : tone === 'blue'
    ? 'bg-brand-soft text-brand-primary ring-1 ring-[#D4E6FF]'
    : tone === 'emerald'
    ? 'bg-[#E6F9F1] text-[#007A52] ring-1 ring-[#B7EBD4]'
    : tone === 'violet'
    ? 'bg-[#F3E8FF] text-[#6D28D9] ring-1 ring-[#E2D0FE]'
    : 'bg-surface-canvas text-ink-primary ring-1 ring-line';

  return (
    <span
      title={prefix ? `${prefix} ${name}` : name}
      className={`inline-flex max-w-full shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold leading-tight whitespace-nowrap ${toneClass}`}
    >
      {prefix && (
        <span
          className={`shrink-0 text-[9.5px] font-semibold ${
            isMe ? 'text-white/85' : 'opacity-70'
          }`}
        >
          {prefix}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
      {isMe && (
        <span className="shrink-0 text-[9px] font-extrabold opacity-90">
          ·나
        </span>
      )}
    </span>
  );
};

export const OrgChartPanel: React.FC<OrgChartPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canEdit,
  canManageLock,
  onSaveOrgChartBundle,
  onToggleOrgChartLock,
  onOpenBudgetStatusTab,
  onToast,
}) => {
  const adminSectionRef = useRef<HTMLDivElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editInitialTab, setEditInitialTab] = useState<OrgEditTab>('leadership');
  const [lockConfirmMode, setLockConfirmMode] = useState<'lock' | 'unlock' | null>(
    null
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const isLocked = isOrgChartLocked(snapshot);
  const hasLockControl =
    typeof canManageLock === 'boolean'
      ? canManageLock
      : canManageOrgChartLock(snapshot, activeTerm.id, currentMember.id);
  const canView = canViewOrgChart(snapshot, activeTerm.id, currentMember.id);
  const effectiveCanEdit =
    canEdit && canEditOrgChart(snapshot, activeTerm.id, currentMember.id);

  const orgChart = useMemo(
    () => snapshot.orgChart || buildFallbackOrgChart(activeTerm.id),
    [snapshot.orgChart, activeTerm.id]
  );

  const memberById = useMemo(
    () => new Map(snapshot.members.map((m) => [m.id, m])),
    [snapshot.members]
  );

  const roleGroups = useMemo(() => {
    const roles = snapshot.standingRoles
      .filter((r) => r.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    return roles.map((role) => {
      const assignedMembers = snapshot.memberStandingRoles
        .filter(
          (msr) => msr.termId === activeTerm.id && msr.standingRoleId === role.id
        )
        .map((msr) => memberById.get(msr.memberId))
        .filter((m): m is Member => Boolean(m));
      return { role, members: assignedMembers };
    });
  }, [snapshot.standingRoles, snapshot.memberStandingRoles, activeTerm.id, memberById]);

  const displayRoleGroups = useMemo(
    () => filterDisplayExecutiveRoles(roleGroups, orgChart),
    [roleGroups, orgChart]
  );

  const stats = useMemo(() => computeOrgChartStats(orgChart), [orgChart]);

  const pastorDisplayName =
    (orgChart.pastor.memberId && memberById.get(orgChart.pastor.memberId)?.name) ||
    orgChart.pastor.name;
  const deaconDisplayName =
    (orgChart.directorDeacon.memberId &&
      memberById.get(orgChart.directorDeacon.memberId)?.name) ||
    orgChart.directorDeacon.name;

  const lockedAtDateLabel = useMemo(() => {
    if (!orgChart.lockedAt) return '';
    const d = new Date(orgChart.lockedAt);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }, [orgChart.lockedAt]);

  const openEditModal = (tab: OrgEditTab = 'leadership') => {
    setEditInitialTab(tab);
    setEditOpen(true);
  };

  const handleConfirmLockToggle = () => {
    if (!lockConfirmMode || !hasLockControl || !onToggleOrgChartLock) {
      setLockConfirmMode(null);
      return;
    }
    onToggleOrgChartLock(lockConfirmMode === 'lock');
    setLockConfirmMode(null);
  };

  const scrollToAdminSection = () => {
    adminSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const handleCopyOrgChartText = async () => {
    const text = formatOrgChartAsText({
      workspaceName: snapshot.workspace.name,
      termName: activeTerm.name,
      orgChart,
      displayRoleGroups,
      members: snapshot.members,
    });

    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      try {
        ta.select();
        ta.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        document.body.removeChild(ta);
      }
    }

    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 2200);
      onToast?.('조직도 텍스트를 복사했습니다.');
    } else {
      onToast?.('클립보드 복사에 실패했습니다.');
    }
  };

  const headerOverflowItems: ActionOverflowMenuItem[] = [];
  if (effectiveCanEdit) {
    headerOverflowItems.push({
      id: 'edit',
      label: '조직도 편집',
      icon: <Edit3 className="h-3.5 w-3.5" />,
      onClick: () => openEditModal('leadership'),
    });
  }
  if (hasLockControl && onToggleOrgChartLock && !isLocked) {
    headerOverflowItems.push({
      id: 'hide',
      label: ORG_VISIBILITY_TERMS.actionHide,
      icon: <EyeOff className="h-3.5 w-3.5" />,
      onClick: () => setLockConfirmMode('lock'),
    });
  }

  if (!canView) {
    return (
      <section className="flex flex-col items-center justify-center rounded-[22px] bg-white px-6 py-14 text-center shadow-card md:rounded-3xl md:py-20">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-canvas text-ink-secondary">
          <EyeOff className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-t4 text-[16px] font-extrabold tracking-tight text-ink-primary">
          {ORG_VISIBILITY_TERMS.blockedTitle}
        </h3>
        <p className="mt-t2 text-[13px] font-medium text-ink-muted">
          {ORG_VISIBILITY_TERMS.blockedBody}
        </p>
      </section>
    );
  }

  return (
    <div className="@container/org space-y-t2 md:space-y-t3">
      <section className="space-y-t3 rounded-[22px] bg-white px-3 py-3 shadow-card md:rounded-3xl md:p-t4">
        {/* 상단 헤더 */}
        <div className="flex flex-wrap items-center justify-between gap-t2">
          <div className="flex min-w-0 items-center gap-t2">
            <h3 className="text-ko-wrap min-w-0 text-[15.5px] font-extrabold tracking-tight text-ink-primary md:text-[17px]">
              조직도
            </h3>
            {isLocked && (
              <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-full bg-[#FFF7E6] px-2 py-0.5 text-[11px] font-bold text-[#92400E] ring-1 ring-inset ring-[#F3D9A4]">
                <EyeOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{ORG_VISIBILITY_TERMS.badgeHidden}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-t2">
            <button
              type="button"
              onClick={() => void handleCopyOrgChartText()}
              className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12px] font-bold transition active:scale-[0.97] ${
                copied
                  ? 'bg-[#E6F9F1] text-[#007A52]'
                  : 'bg-brand-soft text-brand-primary hover:bg-brand-border'
              }`}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{copied ? '복사됨' : '텍스트 복사'}</span>
            </button>

            {headerOverflowItems.length > 0 && (
              <ActionOverflowMenu
                compact
                label="조직도 추가 작업"
                items={headerOverflowItems}
              />
            )}
          </div>
        </div>

        {/* 조직도 숨김 상태 안내 바 (숨김 중 열람 권한 보유자 전용 — 원클릭 공개 전환) */}
        {isLocked && hasLockControl && (
          <div className="flex flex-wrap items-center justify-between gap-t2 rounded-2xl bg-[#FFF7E6] px-3.5 py-2 shadow-tile">
            <div className="flex min-w-0 flex-wrap items-center gap-x-t2 gap-y-0.5">
              <EyeOff
                className="h-3.5 w-3.5 shrink-0 text-[#B45309]"
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-bold text-[#78350F]">
                {ORG_VISIBILITY_TERMS.bannerHiddenTitle}
              </span>
              {(lockedAtDateLabel || orgChart.lockedByName) && (
                <span className="text-[11.5px] font-semibold text-[#92400E]/85 tabular-nums">
                  {[lockedAtDateLabel, orgChart.lockedByName]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
            {onToggleOrgChartLock && (
              <button
                type="button"
                onClick={() => setLockConfirmMode('unlock')}
                className="inline-flex h-8 shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl border border-[#E9C488] bg-white px-3 text-[12px] font-bold text-[#92400E] transition hover:bg-[#FEF3C7] active:scale-[0.97]"
              >
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{ORG_VISIBILITY_TERMS.actionUnhide}</span>
              </button>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* Tier 0: 최상단 리더십 — 병렬 시 비대칭 트랙 정합, 좁은 화면 2열 */}
        {/* ============================================================ */}
        <div className="pt-0.5">
          <div
            className={`grid grid-cols-1 gap-t2 @min-[340px]/org:grid-cols-2 @min-[720px]/org:grid-cols-[236px_minmax(0,1fr)] @min-[720px]/org:gap-t3 @min-[960px]/org:grid-cols-[256px_minmax(0,1fr)] @min-[1100px]/org:grid-cols-[272px_minmax(0,1fr)] @min-[1240px]/org:grid-cols-[288px_minmax(0,1fr)] @min-[1240px]/org:gap-t4`}
          >
            {/* 좌측(넓은 화면) / 우측(좁은 화면): 부장집사 */}
            <div className="order-2 flex min-w-0 items-center justify-between gap-t2 rounded-2xl bg-[#F4F7FC] px-3 py-2 @min-[720px]/org:order-1 @min-[720px]/org:px-3.5">
              <div className="flex min-w-0 flex-wrap items-center gap-t2">
                <span className="text-ko-wrap text-[12.5px] font-extrabold text-ink-primary @min-[720px]/org:text-[13.5px]">
                  {orgChart.directorDeacon.roleTitle || '부장집사'}
                </span>
                <NameTag
                  name={deaconDisplayName}
                  isMe={orgChart.directorDeacon.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="hidden shrink-0 items-center whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-brand-primary @min-[420px]/org:inline-flex">
                행정 총괄
              </span>
            </div>

            {/* 우측(넓은 화면) / 좌측(좁은 화면): 담당 교역자 */}
            <div className="order-1 flex min-w-0 items-center justify-between gap-t2 rounded-2xl bg-[#EBF3FF] px-3 py-2 @min-[720px]/org:order-2 @min-[720px]/org:px-4">
              <div className="flex min-w-0 flex-wrap items-center gap-t2">
                <span className="text-ko-wrap text-[12.5px] font-extrabold text-ink-primary @min-[720px]/org:text-[13.5px]">
                  {orgChart.pastor.roleTitle || '담당 교역자'}
                </span>
                <NameTag
                  name={pastorDisplayName}
                  isMe={orgChart.pastor.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="hidden shrink-0 items-center whitespace-nowrap rounded-md bg-brand-primary px-2 py-0.5 text-[10px] font-bold text-white @min-[420px]/org:inline-flex">
                행정·목양 총괄
              </span>
            </div>
          </div>

          {/* 병렬 모드(@min-[720px]/org): 비대칭 컬럼 트랙 정합 커넥터 */}
          <div
            aria-hidden="true"
            className={`hidden @min-[720px]/org:grid ${ASYMMETRIC_TRACK_COLS}`}
          >
            {/* 좌측 행정 컬럼 커넥터: 부장 → 행정팀 수직선 + 우측 교역자 브릿지 접속 */}
            <div className="relative h-7">
              <div className="absolute top-0 bottom-1.5 left-1/2 w-0.5 -translate-x-1/2 bg-[#3B82F6]" />
              <div className="absolute bottom-0 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[4.5px] border-t-[6px] border-x-transparent border-t-[#3B82F6]" />
              <div className="absolute top-0 right-[-16px] left-1/2 h-1/2 border-b-2 border-[#3B82F6]" />
            </div>

            {/* 우측 목양 컬럼 커넥터: 교역자 → 목양팀 수직선 + 교역자 → 행정 브릿지 */}
            <div className="relative h-7">
              <div className="absolute top-0 left-[-16px] h-1/2 w-[calc(32%+16px)] rounded-br-md border-r-2 border-b-2 border-[#3B82F6]" />
              <div className="absolute top-0 bottom-1.5 left-1/2 w-0.5 -translate-x-1/2 bg-[#10B981]" />
              <div className="absolute bottom-0 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[4.5px] border-t-[6px] border-x-transparent border-t-[#10B981]" />
            </div>
          </div>

          {/* 좁은 화면(< 720px): 최상단 → 목양팀 직결 미니 커넥터 */}
          <div
            aria-hidden="true"
            className="flex flex-col items-center py-0.5 @min-[720px]/org:hidden"
          >
            <div className="h-3 w-0.5 bg-[#10B981]" />
            <div className="h-0 w-0 border-x-[4.5px] border-t-[5px] border-x-transparent border-t-[#10B981]" />
          </div>

          {/* ============================================================ */}
          {/* Tier 1+: 병렬 시 좌 행정(고정폭) ∥ 우 목양(1fr)                */}
          {/*          좁은 화면(<720px) 시 목양(상) → 행정(하)             */}
          {/* ============================================================ */}
          <div className={`grid ${ASYMMETRIC_TRACK_COLS}`}>
            {/* -------------------- 행정팀 (병렬 좌측 / 좁은 화면 하단) -------------------- */}
            <div
              ref={adminSectionRef}
              className="@container/admin order-2 min-w-0 scroll-mt-20 @min-[720px]/org:order-1"
            >
              <div className="flex h-full min-w-0 flex-col gap-t2 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
                {/* 행정팀 헤더 */}
                <div className="flex items-center justify-between gap-t2 border-b border-[#E5E9F0] pb-2">
                  <div className="flex min-w-0 items-center gap-t2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand-primary">
                      <Building2 className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="whitespace-nowrap text-[13.5px] font-bold tracking-tight text-ink-primary">
                      행정팀
                    </h4>
                  </div>
                  {effectiveCanEdit && (
                    <button
                      type="button"
                      onClick={() => openEditModal('executives')}
                      className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-brand-primary hover:underline"
                    >
                      편집
                    </button>
                  )}
                </div>

                {/* 행정 Tier 1: 회장 · 임원단 (Tier 0 중복·시스템 계정 자동 제외, 1줄 행 리스트) */}
                <div className="rounded-xl bg-white p-t3 shadow-tile">
                  <div className="mb-t2 flex items-center justify-between gap-t2">
                    <span className="text-[11.5px] font-extrabold text-ink-secondary">
                      회장 · 임원단
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[10.5px] font-semibold text-ink-subtle tabular-nums">
                      {displayRoleGroups.length}직책
                    </span>
                  </div>
                  {displayRoleGroups.length > 0 ? (
                    <div className="space-y-t1">
                      {displayRoleGroups.map(({ role, members }) => (
                        <div
                          key={role.id}
                          className="flex flex-wrap items-center justify-between gap-t2 rounded-lg bg-surface-subtle px-2 py-1"
                        >
                          <span className="shrink-0 whitespace-nowrap text-[11.5px] font-bold text-ink-secondary">
                            {role.name}
                          </span>
                          {members.length > 0 ? (
                            <div className="flex flex-wrap items-center justify-end gap-t1">
                              {members.map((m) => (
                                <NameTag
                                  key={m.id}
                                  name={m.name}
                                  isMe={m.id === currentMember.id}
                                  tone="blue"
                                />
                              ))}
                            </div>
                          ) : (
                            <span className="whitespace-nowrap text-[10.5px] text-ink-subtle">
                              미지정
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="py-2 text-center text-[11px] text-ink-subtle">
                      등록된 임원 없음
                    </p>
                  )}
                </div>

                {/* 임원단 → 기능팀 연결 화살표 */}
                <div
                  className="-my-1 flex flex-col items-center"
                  aria-hidden="true"
                >
                  <div className="h-2.5 w-0.5 bg-[#60A5FA]" />
                  <div className="h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-[#60A5FA]" />
                </div>

                {/* 행정 Tier 2: 기능팀 */}
                <div className="space-y-t2">
                  <div className="flex items-center justify-between gap-t2 px-0.5">
                    <span className="text-[11.5px] font-extrabold text-ink-secondary tabular-nums">
                      기능팀 ({orgChart.functionalTeams.length})
                    </span>
                    {effectiveCanEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal('teams')}
                        className="shrink-0 whitespace-nowrap text-[10.5px] font-semibold text-ink-muted hover:text-brand-primary"
                      >
                        팀 관리
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-t2 @min-[480px]/admin:grid-cols-2">
                    {orgChart.functionalTeams.map((team) => {
                      const lead = team.leadMemberId
                        ? memberById.get(team.leadMemberId)
                        : undefined;
                      const subLead = team.subLeadMemberId
                        ? memberById.get(team.subLeadMemberId)
                        : undefined;

                      return (
                        <div
                          key={team.id}
                          title={team.description || undefined}
                          className="min-w-0 rounded-xl bg-white px-2.5 py-2 shadow-tile"
                        >
                          <div className="flex min-w-0 items-center justify-between gap-t1">
                            <span className="truncate text-[12px] font-extrabold text-ink-primary">
                              {team.name}
                            </span>
                            {team.memberNames && team.memberNames.length > 0 && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[10px] font-semibold text-ink-subtle tabular-nums">
                                <Users className="h-2.5 w-2.5 shrink-0" />
                                {(lead ? 1 : 0) +
                                  (subLead ? 1 : 0) +
                                  team.memberNames.length}
                              </span>
                            )}
                          </div>
                          <div className="mt-t1 flex flex-wrap items-center gap-t1">
                            {lead ? (
                              <NameTag
                                name={lead.name}
                                prefix="팀장"
                                isMe={lead.id === currentMember.id}
                                tone="slate"
                              />
                            ) : (
                              <span className="text-[10.5px] text-ink-subtle">
                                팀장 미지정
                              </span>
                            )}
                            {subLead && (
                              <NameTag
                                name={subLead.name}
                                prefix="부팀장"
                                isMe={subLead.id === currentMember.id}
                                tone="slate"
                              />
                            )}
                          </div>
                          {team.memberNames && team.memberNames.length > 0 && (
                            <div className="mt-t2 flex flex-wrap gap-t1 border-t border-surface-recessed pt-1.5">
                              {team.memberNames.map((memberName) => (
                                <span
                                  key={memberName}
                                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                                    memberName === currentMember.name
                                      ? 'bg-brand-soft text-brand-primary'
                                      : 'bg-[#F6F8FA] text-ink-secondary'
                                  }`}
                                >
                                  {memberName}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {orgChart.functionalTeams.length === 0 &&
                      (effectiveCanEdit ? (
                        <button
                          type="button"
                          onClick={() => openEditModal('teams')}
                          className="col-span-full inline-flex items-center justify-center gap-t1 rounded-xl border border-dashed border-brand-border bg-white py-3 text-[12px] font-bold text-brand-primary transition hover:bg-brand-soft"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" />
                          <span>기능팀 추가</span>
                        </button>
                      ) : (
                        <p className="col-span-full rounded-xl border border-dashed border-line-strong py-2.5 text-center text-[11.5px] text-ink-subtle">
                          기능팀 없음
                        </p>
                      ))}
                  </div>
                </div>
              </div>
            </div>

            {/* -------------------- 목양팀 (병렬 우측 전체폭 / 좁은 화면 상단) -------------------- */}
            <div className="@container/shepherding order-1 min-w-0 @min-[720px]/org:order-2">
              <div className="flex h-full min-w-0 flex-col gap-t2 rounded-2xl bg-[#F5FBF8] p-t3 shadow-tile">
                {/* 목양팀 헤더 */}
                <div className="flex flex-wrap items-center justify-between gap-t2 border-b border-[#DCEEE5] pb-2">
                  <div className="flex min-w-0 items-center gap-t2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E6F9F1] text-[#007A52]">
                      <HeartHandshake className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="whitespace-nowrap text-[13.5px] font-bold tracking-tight text-ink-primary">
                      목양팀
                    </h4>
                    <span className="whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#007A52] ring-1 ring-[#C6EBD8] tabular-nums">
                      {stats.mokjangCount}개 목장
                      {stats.totalMokjangMembers > 0
                        ? ` · ${stats.totalMokjangMembers}명`
                        : ''}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-t2">
                    <button
                      type="button"
                      onClick={scrollToAdminSection}
                      className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-lg bg-white px-2 py-1 text-[11px] font-bold text-ink-secondary ring-1 ring-[#DCEEE5] transition hover:bg-brand-soft hover:text-brand-primary @min-[720px]/org:hidden"
                    >
                      <span>행정팀</span>
                      <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </button>
                    {effectiveCanEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal('mokjangs')}
                        className="whitespace-nowrap text-[11px] font-semibold text-[#007A52] hover:underline"
                      >
                        편집
                      </button>
                    )}
                  </div>
                </div>

                {/* 목장 반응형 그리드: 1열 -> 2열(350px+) -> 3열(560px+) -> 4열(760px+) */}
                <div className="grid grid-cols-1 gap-t2 @min-[350px]/shepherding:grid-cols-2 @min-[560px]/shepherding:grid-cols-3 @min-[760px]/shepherding:grid-cols-4">
                  {orgChart.mokjangUnits.map((unit) => {
                    const leader = unit.leaderMemberId
                      ? memberById.get(unit.leaderMemberId)
                      : undefined;
                    const assistants = (unit.assistantMemberIds || [])
                      .map((id) => memberById.get(id))
                      .filter((m): m is Member => Boolean(m));
                    const isMyMokjang =
                      unit.leaderMemberId === currentMember.id ||
                      (unit.assistantMemberIds || []).includes(currentMember.id) ||
                      Boolean(unit.memberNames?.includes(currentMember.name));

                    return (
                      <div
                        key={unit.id}
                        className={`min-w-0 rounded-xl px-2.5 py-2 transition ${
                          isMyMokjang
                            ? 'bg-[#EAF8F1] ring-1 ring-[#00A870]/30'
                            : 'bg-white/95 ring-1 ring-[#E4ECE8]'
                        }`}
                      >
                        {/* 1줄: 목장명 + 인원수 */}
                        <div className="flex items-center justify-between gap-t1">
                          <div className="flex min-w-0 items-center gap-t1">
                            <span
                              title={unit.name}
                              className="truncate text-[12px] font-extrabold text-ink-primary"
                            >
                              {unit.name}
                            </span>
                            {isMyMokjang && (
                              <span className="shrink-0 whitespace-nowrap rounded bg-[#00A870] px-1 py-0.2 text-[9px] font-bold text-white">
                                내 목장
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-t1">
                            {unit.memberCount ? (
                              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[10px] font-semibold text-ink-subtle tabular-nums">
                                <Users className="h-2.5 w-2.5 shrink-0" />
                                {unit.memberCount}
                              </span>
                            ) : null}
                            {isMyMokjang && onOpenBudgetStatusTab && (
                              <button
                                type="button"
                                onClick={onOpenBudgetStatusTab}
                                title="우리 목장 사역비 보기"
                                className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-[#E6F9F1] px-1.5 py-0.5 text-[9.5px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                              >
                                <Wallet className="h-2.5 w-2.5 shrink-0" />
                                <span>사역비</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 2줄: 리더 · 부리더 가로 병렬 압축 */}
                        <div className="mt-t1 flex flex-wrap items-center gap-t1">
                          {leader ? (
                            <NameTag
                              name={leader.name}
                              prefix="리더"
                              isMe={leader.id === currentMember.id}
                              tone="emerald"
                            />
                          ) : (
                            <span className="text-[10.5px] text-ink-subtle">
                              리더 미지정
                            </span>
                          )}
                          {assistants.map((asst) => (
                            <NameTag
                              key={asst.id}
                              name={asst.name}
                              prefix="부리더"
                              isMe={asst.id === currentMember.id}
                              tone="slate"
                            />
                          ))}
                        </div>

                        {/* 3줄: 목원 명단 컴팩트 상시 펼침 */}
                        {unit.memberNames && unit.memberNames.length > 0 && (
                          <div className="mt-t2 flex flex-wrap gap-t1 border-t border-[#EBF3EF] pt-1.5">
                            {unit.memberNames.map((memberName) => (
                              <span
                                key={memberName}
                                className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold leading-tight ${
                                  memberName === currentMember.name
                                    ? 'bg-brand-soft text-brand-primary'
                                    : 'bg-[#F4F7F6] text-ink-secondary'
                                }`}
                              >
                                {memberName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {orgChart.mokjangUnits.length === 0 &&
                    (effectiveCanEdit ? (
                      <button
                        type="button"
                        onClick={() => openEditModal('mokjangs')}
                        className="col-span-full inline-flex items-center justify-center gap-t1 rounded-xl border border-dashed border-[#6EE7B7] bg-white py-3.5 text-[12px] font-bold text-[#007A52] transition hover:bg-[#F3FBF7]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>목장 추가</span>
                      </button>
                    ) : (
                      <p className="col-span-full rounded-xl border border-dashed border-[#A7F3D0] py-3 text-center text-[11.5px] text-ink-subtle">
                        목장 없음
                      </p>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <OrgChartEditModal
        open={editOpen}
        initialTab={editInitialTab}
        snapshot={snapshot}
        activeTerm={activeTerm}
        orgChart={orgChart}
        onSave={onSaveOrgChartBundle}
        onClose={() => setEditOpen(false)}
      />

      <OrgChartVisibilityConfirmModal
        mode={lockConfirmMode}
        onConfirm={handleConfirmLockToggle}
        onClose={() => setLockConfirmMode(null)}
      />
    </div>
  );
};
