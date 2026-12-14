import React, { useId, useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  Eye,
  EyeOff,
  HeartHandshake,
  Plus,
  Trash2,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  COLOR_TOKENS,
  ColorToken,
  FiscalTerm,
  Member,
  MemberStandingRole,
  OrgChartConfig,
  OrgFunctionalTeam,
  OrgMokjangUnit,
  StandingRoleDef,
} from '../types/domain';
import {
  buildPlaceholderMemberEmail,
  canEditOrgChart,
  canManageOrgChartLock,
  canViewOrgChart,
  isOrgChartLocked,
  wouldLeaveZeroTermAdmins,
} from '../utils/permissions';
import { ORG_VISIBILITY_TERMS } from '../constants/terminology';
import { createId } from '../utils/scheduleEngine';
import { ModalActionBar, TdsModal } from './TdsModal';
import { ResponsiveTabStrip } from './UiPrimitives';

export interface OrgChartSaveBundle {
  orgChart: OrgChartConfig;
  standingRoles: StandingRoleDef[];
  memberStandingRoles: MemberStandingRole[];
  addedMembers: Member[];
}

interface OrgChartPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canEdit: boolean;
  canManageLock?: boolean;
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
  onToggleOrgChartLock?: (nextLocked: boolean) => void;
  onOpenBudgetStatusTab?: () => void;
}

type OrgEditTab = 'leadership' | 'executives' | 'teams' | 'mokjangs';

const TEAM_COLORS: ColorToken[] = [
  'blue',
  'emerald',
  'violet',
  'cyan',
  'amber',
  'orange',
  'rose',
];

function parseMemberNamesText(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  raw
    .split(/[,\n·/]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .forEach((name) => {
      if (!seen.has(name)) {
        seen.add(name);
        result.push(name);
      }
    });
  return result;
}

function buildFallbackOrgChart(termId: string): OrgChartConfig {
  return {
    termId,
    pastor: {
      name: '담당 목사님',
      roleTitle: '담당 교역자',
      note: '행정·목양 양측 총괄',
    },
    directorDeacon: {
      name: '부장 집사님',
      roleTitle: '부장집사',
      note: '행정팀 총괄',
    },
    functionalTeams: [],
    mokjangUnits: [],
    updatedAt: new Date().toISOString(),
  };
}

/** 사람 이름을 간결한 태그(Pill) 형태로 통일 표기 */
const NameTag: React.FC<{
  name: string;
  isMe?: boolean;
  tone?: 'blue' | 'emerald' | 'slate' | 'violet';
  prefix?: string;
}> = ({ name, isMe = false, tone = 'slate', prefix }) => {
  const toneClass = isMe
    ? 'bg-[#3182F6] text-white ring-1 ring-[#3182F6]'
    : tone === 'blue'
    ? 'bg-[#EEF5FF] text-[#1B64DA] ring-1 ring-[#D4E6FF]'
    : tone === 'emerald'
    ? 'bg-[#E6F9F1] text-[#007A52] ring-1 ring-[#B7EBD4]'
    : tone === 'violet'
    ? 'bg-[#F3E8FF] text-[#6D28D9] ring-1 ring-[#E2D0FE]'
    : 'bg-[#F2F4F6] text-[#191F28] ring-1 ring-[#E5E8EB]';

  return (
    <span
      title={prefix ? `${prefix} ${name}` : name}
      className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-bold leading-tight whitespace-nowrap ${toneClass}`}
    >
      {prefix && (
        <span
          className={`shrink-0 text-[10px] font-semibold ${
            isMe ? 'text-white/80' : 'opacity-70'
          }`}
        >
          {prefix}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
      {isMe && (
        <span className="shrink-0 text-[9.5px] font-extrabold opacity-90">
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
}) => {
  const idPrefix = useId();
  const orgFormId = `${idPrefix}-org-form`;
  const [mobileTrack, setMobileTrack] = useState<'all' | 'admin' | 'shepherding'>(
    'all'
  );
  const [lockConfirmMode, setLockConfirmMode] = useState<'lock' | 'unlock' | null>(
    null
  );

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

  // 직책 우선(직함 → 담당자 태그 목록) 임원단 집계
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

  const pastorDisplayName =
    (orgChart.pastor.memberId && memberById.get(orgChart.pastor.memberId)?.name) ||
    orgChart.pastor.name;
  const deaconDisplayName =
    (orgChart.directorDeacon.memberId &&
      memberById.get(orgChart.directorDeacon.memberId)?.name) ||
    orgChart.directorDeacon.name;

  // =========================================================================
  // 원스톱 조직도 편집 모달 상태 (교역자·부장 / 임원단 / 기능팀 / 목양팀)
  // =========================================================================
  const [editOpen, setEditOpen] = useState(false);
  const [editTab, setEditTab] = useState<OrgEditTab>('leadership');
  const [saveError, setSaveError] = useState<string | null>(null);

  // 빠른 구성원 추가 (모달 내 새 인물 즉시 등록)
  const [dAddedMembers, setDAddedMembers] = useState<Member[]>([]);
  const [quickMemberName, setQuickMemberName] = useState('');

  // Tab 1: 교역자 · 부장집사
  const [dPastorMemberId, setDPastorMemberId] = useState('');
  const [dPastorName, setDPastorName] = useState('');
  const [dPastorRole, setDPastorRole] = useState('');
  const [dPastorNote, setDPastorNote] = useState('');
  const [dDeaconMemberId, setDDeaconMemberId] = useState('');
  const [dDeaconName, setDDeaconName] = useState('');
  const [dDeaconRole, setDDeaconRole] = useState('');
  const [dDeaconNote, setDDeaconNote] = useState('');

  // Tab 2: 임원단 (standingRoles + memberStandingRoles)
  const [dStandingRoles, setDStandingRoles] = useState<StandingRoleDef[]>([]);
  const [dMemberStandingRoles, setDMemberStandingRoles] = useState<
    MemberStandingRole[]
  >([]);
  const [newExecRoleName, setNewExecRoleName] = useState('');

  // Tab 3: 기능팀
  const [dTeams, setDTeams] = useState<OrgFunctionalTeam[]>([]);
  const [dTeamMemberTextById, setDTeamMemberTextById] = useState<
    Record<string, string>
  >({});

  // Tab 4: 목양팀(목장)
  const [dMokjangs, setDMokjangs] = useState<OrgMokjangUnit[]>([]);
  const [dMokjangMemberTextById, setDMokjangMemberTextById] = useState<
    Record<string, string>
  >({});

  const allEditableMembers = useMemo(
    () => [...snapshot.members, ...dAddedMembers],
    [snapshot.members, dAddedMembers]
  );

  const openEditModal = (initialTab: OrgEditTab = 'leadership') => {
    setEditTab(initialTab);
    setSaveError(null);
    setDAddedMembers([]);
    setQuickMemberName('');
    setNewExecRoleName('');

    setDPastorMemberId(orgChart.pastor.memberId || '');
    setDPastorName(orgChart.pastor.name);
    setDPastorRole(orgChart.pastor.roleTitle || '담당 교역자');
    setDPastorNote(orgChart.pastor.note || '');

    setDDeaconMemberId(orgChart.directorDeacon.memberId || '');
    setDDeaconName(orgChart.directorDeacon.name);
    setDDeaconRole(orgChart.directorDeacon.roleTitle || '부장집사');
    setDDeaconNote(orgChart.directorDeacon.note || '');

    setDStandingRoles(
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((r) => ({ ...r, capabilities: { ...r.capabilities } }))
    );
    setDMemberStandingRoles(
      snapshot.memberStandingRoles
        .filter((msr) => msr.termId === activeTerm.id)
        .map((msr) => ({ ...msr }))
    );
    setDTeams(
      orgChart.functionalTeams.map((t) => ({
        ...t,
        memberNames: t.memberNames ? [...t.memberNames] : undefined,
      }))
    );
    setDTeamMemberTextById(
      Object.fromEntries(
        orgChart.functionalTeams.map((t) => [
          t.id,
          (t.memberNames || []).join(', '),
        ])
      )
    );
    setDMokjangs(
      orgChart.mokjangUnits.map((m) => ({
        ...m,
        assistantMemberIds: m.assistantMemberIds ? [...m.assistantMemberIds] : [],
        memberNames: m.memberNames ? [...m.memberNames] : undefined,
      }))
    );
    setDMokjangMemberTextById(
      Object.fromEntries(
        orgChart.mokjangUnits.map((m) => [
          m.id,
          (m.memberNames || []).join(', '),
        ])
      )
    );
    setEditOpen(true);
  };

  const handleQuickAddMember = () => {
    const trimmed = quickMemberName.trim();
    if (!trimmed) return;
    if (allEditableMembers.some((m) => m.name === trimmed)) {
      setQuickMemberName('');
      return;
    }
    const newId = createId('mem');
    const created: Member = {
      id: newId,
      workspaceId: snapshot.workspace.id,
      name: trimmed,
      email: buildPlaceholderMemberEmail(trimmed),
      avatarColor: COLOR_TOKENS[allEditableMembers.length % COLOR_TOKENS.length],
      icalToken: `ical_${newId}`,
      pushEnabled: false,
      joinedAt: new Date().toISOString(),
    };
    setDAddedMembers((prev) => [...prev, created]);
    setQuickMemberName('');
  };

  const toggleExecRoleMember = (standingRoleId: string, memberId: string) => {
    setSaveError(null);
    setDMemberStandingRoles((prev) => {
      const exists = prev.find(
        (x) => x.standingRoleId === standingRoleId && x.memberId === memberId
      );
      if (exists) {
        return prev.filter((x) => x.id !== exists.id);
      }
      return [
        ...prev,
        {
          id: createId('msr'),
          termId: activeTerm.id,
          standingRoleId,
          memberId,
        },
      ];
    });
  };

  const handleAddStandingRole = () => {
    const trimmed = newExecRoleName.trim();
    if (!trimmed) return;
    const created: StandingRoleDef = {
      id: createId('sr'),
      termId: activeTerm.id,
      name: trimmed,
      description: `${trimmed} 직책`,
      colorToken: TEAM_COLORS[dStandingRoles.length % TEAM_COLORS.length],
      sortOrder: dStandingRoles.length + 1,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: false,
        canAccessLockedOrgChart: false,
      },
    };
    setDStandingRoles((prev) => [...prev, created]);
    setNewExecRoleName('');
  };

  const handleDeleteStandingRole = (roleId: string) => {
    setSaveError(null);
    setDStandingRoles((prev) => prev.filter((r) => r.id !== roleId));
    setDMemberStandingRoles((prev) =>
      prev.filter((msr) => msr.standingRoleId !== roleId)
    );
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validRoleIds = new Set(dStandingRoles.map((r) => r.id));
    const otherTermRoles = snapshot.standingRoles.filter(
      (r) => r.termId !== activeTerm.id
    );
    const otherTermMsr = snapshot.memberStandingRoles.filter(
      (msr) => msr.termId !== activeTerm.id
    );

    const nextStandingRoles = [
      ...otherTermRoles,
      ...dStandingRoles.map((r, idx) => ({ ...r, sortOrder: idx + 1 })),
    ];
    const nextMemberStandingRoles = [
      ...otherTermMsr,
      ...dMemberStandingRoles.filter((msr) => validRoleIds.has(msr.standingRoleId)),
    ];

    if (
      wouldLeaveZeroTermAdmins(
        snapshot,
        activeTerm.id,
        nextMemberStandingRoles,
        nextStandingRoles,
        allEditableMembers
      )
    ) {
      setSaveError(
        '현재 회기에 운영 관리 권한을 가진 임원이 최소 1명 이상 필요합니다.'
      );
      setEditTab('executives');
      return;
    }

    setSaveError(null);

    const linkedPastor = dPastorMemberId
      ? allEditableMembers.find((m) => m.id === dPastorMemberId)
      : undefined;
    const linkedDeacon = dDeaconMemberId
      ? allEditableMembers.find((m) => m.id === dDeaconMemberId)
      : undefined;

    onSaveOrgChartBundle({
      orgChart: {
        termId: activeTerm.id,
        pastor: {
          memberId: dPastorMemberId || undefined,
          name: dPastorName.trim() || linkedPastor?.name || '담당 목사님',
          roleTitle: dPastorRole.trim() || '담당 교역자',
          note: dPastorNote.trim() || undefined,
        },
        directorDeacon: {
          memberId: dDeaconMemberId || undefined,
          name: dDeaconName.trim() || linkedDeacon?.name || '부장 집사님',
          roleTitle: dDeaconRole.trim() || '부장집사',
          note: dDeaconNote.trim() || undefined,
        },
        functionalTeams: dTeams
          .filter((t) => t.name.trim())
          .map((t) => {
            const parsedMembers = parseMemberNamesText(
              dTeamMemberTextById[t.id] ?? (t.memberNames || []).join(', ')
            );
            return {
              ...t,
              memberNames: parsedMembers.length > 0 ? parsedMembers : undefined,
            };
          }),
        mokjangUnits: dMokjangs
          .filter((m) => m.name.trim())
          .map((m) => {
            const parsedMembers = parseMemberNamesText(
              dMokjangMemberTextById[m.id] ?? (m.memberNames || []).join(', ')
            );
            return {
              ...m,
              mokjangId: (m.mokjangId || m.id).trim(),
              memberNames: parsedMembers.length > 0 ? parsedMembers : undefined,
            };
          }),
        ...(typeof orgChart.isLocked === 'boolean'
          ? { isLocked: orgChart.isLocked }
          : {}),
        ...(orgChart.lockedAt ? { lockedAt: orgChart.lockedAt } : {}),
        ...(orgChart.lockedByMemberId
          ? { lockedByMemberId: orgChart.lockedByMemberId }
          : {}),
        ...(orgChart.lockedByName ? { lockedByName: orgChart.lockedByName } : {}),
        updatedAt: new Date().toISOString(),
      },
      standingRoles: nextStandingRoles,
      memberStandingRoles: nextMemberStandingRoles,
      addedMembers: dAddedMembers,
    });
    setEditOpen(false);
  };

  const lockedAtDateLabel = useMemo(() => {
    if (!orgChart.lockedAt) return '';
    const d = new Date(orgChart.lockedAt);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }, [orgChart.lockedAt]);

  const handleConfirmLockToggle = () => {
    if (!lockConfirmMode || !hasLockControl || !onToggleOrgChartLock) {
      setLockConfirmMode(null);
      return;
    }
    onToggleOrgChartLock(lockConfirmMode === 'lock');
    setLockConfirmMode(null);
  };

  if (!canView) {
    return (
      <section className="flex flex-col items-center justify-center bg-white px-6 py-14 text-center md:rounded-3xl md:border md:border-[#E5E8EB] md:py-20 md:shadow-xs">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F2F4F6] text-[#4E5968]">
          <EyeOff className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-4 text-[16px] font-extrabold tracking-tight text-[#191F28]">
          {ORG_VISIBILITY_TERMS.blockedTitle}
        </h3>
        <p className="mt-1.5 text-[13px] font-medium text-[#6B7684]">
          {ORG_VISIBILITY_TERMS.blockedBody}
        </p>
      </section>
    );
  }

  const showAdmin = mobileTrack === 'all' || mobileTrack === 'admin';
  const showShepherding = mobileTrack === 'all' || mobileTrack === 'shepherding';

  return (
    <div className="@container space-y-2 md:space-y-3">
      {/* ============================================================ */}
      {/* 조직도 통합 단일 카드: 컨테이너 폭 기반 동적 1→2열 레이아웃   */}
      {/* ============================================================ */}
      <section className="space-y-3 bg-white px-3.5 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        {/* 상단 헤더 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="text-ko-wrap min-w-0 text-[15.5px] font-extrabold tracking-tight text-[#191F28] md:text-[17px]">
              조직도
            </h3>
            {isLocked && (
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#FFF7E6] px-2 py-0.5 text-[11px] font-bold text-[#92400E] ring-1 ring-inset ring-[#F3D9A4]">
                <EyeOff className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{ORG_VISIBILITY_TERMS.badgeHidden}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasLockControl && onToggleOrgChartLock && !isLocked && (
              <button
                type="button"
                onClick={() => setLockConfirmMode('lock')}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#F9FAFB]"
              >
                <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{ORG_VISIBILITY_TERMS.actionHide}</span>
              </button>
            )}

            {effectiveCanEdit && (
              <button
                type="button"
                onClick={() => openEditModal('leadership')}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
              >
                <Edit3 className="h-3.5 w-3.5 shrink-0" />
                <span>편집</span>
              </button>
            )}
          </div>
        </div>

        {/* 조직도 숨김 상태 안내 바 (숨김 중 열람 권한 보유자 전용 — 원클릭 공개 전환) */}
        {isLocked && hasLockControl && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F3D9A4] bg-[#FFF7E6] px-3.5 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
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
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E9C488] bg-white px-3 text-[12px] font-bold text-[#92400E] transition hover:bg-[#FEF3C7] active:scale-[0.97]"
              >
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{ORG_VISIBILITY_TERMS.actionUnhide}</span>
              </button>
            )}
          </div>
        )}

        {/* 좁은 메인 컨테이너 전용 축 선택 3탭 */}
        <div className="@3xl/main:hidden">
          <ResponsiveTabStrip
            variant="segment"
            equalWidth
            ariaLabel="조직도 축 선택"
            value={mobileTrack}
            onChange={setMobileTrack}
            items={[
              { id: 'all', label: '전체' },
              { id: 'admin', label: '행정팀' },
              { id: 'shepherding', label: '목양팀' },
            ]}
          />
        </div>

        {/* ============================================================ */}
        {/* Tier 0: 최상단 병렬 리더십 — 부장집사(좌) ∥ 담당 교역자(우)   */}
        {/* ============================================================ */}
        <div className="pt-0.5">
          <div
            className={`grid gap-2 @3xl/main:grid-cols-2 @3xl/main:gap-4 ${
              mobileTrack === 'shepherding'
                ? 'grid-cols-1'
                : 'grid-cols-1 @min-[360px]:grid-cols-2'
            }`}
          >
            {/* 좌측: 부장집사 */}
            <div
              className={`${
                mobileTrack === 'shepherding' ? 'hidden @3xl/main:flex' : 'flex'
              } min-w-0 flex-col justify-center gap-1.5 rounded-2xl bg-[#F4F7FC] px-3.5 py-2.5 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between @min-[560px]:px-4`}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-ko-wrap text-[13.5px] font-extrabold text-[#191F28] md:text-[14.5px]">
                  {orgChart.directorDeacon.roleTitle || '부장집사'}
                </span>
                <NameTag
                  name={deaconDisplayName}
                  isMe={orgChart.directorDeacon.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-md bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                행정 총괄
              </span>
            </div>

            {/* 우측: 담당 교역자 */}
            <div className="flex min-w-0 flex-col justify-center gap-1.5 rounded-2xl bg-[#EBF3FF] px-3.5 py-2.5 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:justify-between @min-[560px]:px-4">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-ko-wrap text-[13.5px] font-extrabold text-[#191F28] md:text-[14.5px]">
                  {orgChart.pastor.roleTitle || '담당 교역자'}
                </span>
                <NameTag
                  name={pastorDisplayName}
                  isMe={orgChart.pastor.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-md bg-[#3182F6] px-2 py-0.5 text-[10.5px] font-bold text-white">
                행정·목양 총괄
              </span>
            </div>
          </div>

          {/* 넓은 메인 컨테이너(@3xl/main) 실선 직결 커넥터 */}
          <svg
            viewBox="0 0 1000 38"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="hidden h-9 w-full @3xl/main:block"
          >
            <path
              d="M 245 0 V 34"
              fill="none"
              stroke="#3B82F6"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M 640 0 V 17 H 245"
              fill="none"
              stroke="#3B82F6"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            <polygon points="239,30 251,30 245,38" fill="#3B82F6" />
            <path
              d="M 760 0 V 34"
              fill="none"
              stroke="#10B981"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            <polygon points="754,30 766,30 760,38" fill="#10B981" />
          </svg>

          {/* 좁은 메인 컨테이너 상단 트리 커넥터 */}
          {mobileTrack === 'shepherding' ? (
            <div
              className="flex flex-col items-center py-0.5 @3xl/main:hidden"
              aria-hidden="true"
            >
              <div className="h-4 w-0.5 bg-[#10B981]" />
              <div className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-[#10B981]" />
            </div>
          ) : (
            <div className="@3xl/main:hidden" aria-hidden="true">
              <div className="flex flex-col items-center py-0.5 @min-[360px]:hidden">
                <div className="h-4 w-0.5 bg-[#3B82F6]" />
                <div className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-[#3B82F6]" />
              </div>
              <svg
                viewBox="0 0 360 28"
                preserveAspectRatio="none"
                className="hidden h-7 w-full @min-[360px]:block"
              >
                <path
                  d="M 88 0 V 12 H 272 V 0"
                  fill="none"
                  stroke="#3B82F6"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d="M 180 12 V 23"
                  fill="none"
                  stroke="#3B82F6"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                <polygon points="175,21 185,21 180,28" fill="#3B82F6" />
              </svg>
            </div>
          )}

          {/* ============================================================ */}
          {/* Tier 1+: 좌측 행정팀 / 우측 목양팀 — @3xl/main 2열 그리드      */}
          {/* ============================================================ */}
          <div className="grid grid-cols-1 gap-3 @3xl/main:grid-cols-2 @3xl/main:gap-4">
            {/* -------------------- 좌측: 행정팀 -------------------- */}
            <div
              className={`min-w-0 ${showAdmin ? 'block' : 'hidden @3xl/main:block'}`}
            >
              <div className="flex h-full min-w-0 flex-col gap-2.5 rounded-2xl border border-[#E2E7EE] bg-[#F7F9FC] p-3.5">
                {/* 행정팀 헤더 */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E9F0] pb-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E8F3FF] text-[#1B64DA]">
                      <Building2 className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="whitespace-nowrap text-[14px] font-bold tracking-tight text-[#191F28]">
                      행정팀
                    </h4>
                  </div>
                  {effectiveCanEdit && (
                    <button
                      type="button"
                      onClick={() => openEditModal('executives')}
                      className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-[#1B64DA] hover:underline"
                    >
                      편집
                    </button>
                  )}
                </div>

                {/* 행정 Tier 1: 회장 · 임원단 */}
                <div className="rounded-xl border border-[#E5E8EB] bg-white p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-extrabold text-[#333D4B]">
                      회장 · 임원단
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-[10.5px] font-semibold text-[#8B95A1] tabular-nums">
                      {roleGroups.length}직책
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {roleGroups.map(({ role, members }) => (
                      <div
                        key={role.id}
                        className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-[#F2F4F6] bg-[#FAFBFD] px-2 py-1"
                      >
                        <span className="shrink-0 whitespace-nowrap text-[11.5px] font-extrabold text-[#333D4B]">
                          {role.name}
                        </span>
                        {members.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1">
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
                          <span className="whitespace-nowrap text-[10.5px] text-[#B0B8C1]">
                            미지정
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 임원단 → 기능팀 실선 화살표 */}
                <div
                  className="-my-1 flex flex-col items-center"
                  aria-hidden="true"
                >
                  <div className="h-3 w-0.5 bg-[#60A5FA]" />
                  <div className="h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-[#60A5FA]" />
                </div>

                {/* 행정 Tier 2: 기능팀 (컨테이너 안전 auto-fit 그리드) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="text-[11.5px] font-extrabold text-[#333D4B] tabular-nums">
                      기능팀 ({orgChart.functionalTeams.length})
                    </span>
                    {effectiveCanEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal('teams')}
                        className="shrink-0 whitespace-nowrap text-[10.5px] font-semibold text-[#6B7684] hover:text-[#1B64DA]"
                      >
                        팀 관리
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-1.5">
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
                          className="min-w-0 rounded-xl bg-white px-3 py-2.5 ring-1 ring-[#E7ECF2]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[13px] font-bold text-[#191F28]">
                              {team.name}
                            </span>
                          </div>
                          <div className="mt-1.5 space-y-1">
                            <div>
                              {lead ? (
                                <NameTag
                                  name={lead.name}
                                  prefix="팀장"
                                  isMe={lead.id === currentMember.id}
                                  tone="slate"
                                />
                              ) : (
                                <span className="text-[10.5px] text-[#B0B8C1]">
                                  팀장 미지정
                                </span>
                              )}
                            </div>
                            {subLead && (
                              <div className="ml-1.5 flex items-center gap-1 border-l-2 border-[#BFDBFE] pl-2">
                                <NameTag
                                  name={subLead.name}
                                  prefix="부팀장"
                                  isMe={subLead.id === currentMember.id}
                                  tone="slate"
                                />
                              </div>
                            )}
                          </div>
                          {team.memberNames && team.memberNames.length > 0 && (
                            <div className="mt-2 border-t border-[#EFF2F5] pt-1.5">
                              <span className="mb-1 block text-[10px] font-semibold text-[#8B95A1] tabular-nums">
                                팀원 {team.memberNames.length}
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {team.memberNames.map((memberName) => (
                                  <span
                                    key={memberName}
                                    className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                                      memberName === currentMember.name
                                        ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                        : 'bg-[#F6F8FA] text-[#4E5968]'
                                    }`}
                                  >
                                    {memberName}
                                  </span>
                                ))}
                              </div>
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
                          className="col-span-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#BFDBFE] bg-white py-3.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#F5F9FF]"
                        >
                          <Plus className="h-3.5 w-3.5 shrink-0" />
                          <span>기능팀 추가</span>
                        </button>
                      ) : (
                        <p className="col-span-full rounded-xl border border-dashed border-[#D1D6DB] py-3 text-center text-[11.5px] text-[#8B95A1]">
                          기능팀 없음
                        </p>
                      ))}
                  </div>
                </div>
              </div>
            </div>

            {/* -------------------- 우측: 목양팀 -------------------- */}
            <div
              className={`min-w-0 ${showShepherding ? 'block' : 'hidden @3xl/main:block'}`}
            >
              {/* 좁은 화면 '전체 보기' 전용: 목양팀이 담당 교역자 직속임을 표시 */}
              {mobileTrack === 'all' && (
                <div className="mb-0.5 flex flex-col items-center pt-1 @3xl/main:hidden">
                  <div className="inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-xl border border-[#3182F6] bg-[#EEF5FF] px-3 py-1.5">
                    <span className="whitespace-nowrap text-[12px] font-extrabold text-[#191F28]">
                      {orgChart.pastor.roleTitle || '담당 교역자'}
                    </span>
                    <NameTag
                      name={pastorDisplayName}
                      isMe={orgChart.pastor.memberId === currentMember.id}
                      tone="blue"
                    />
                    <span className="shrink-0 whitespace-nowrap rounded bg-[#00A870] px-1.5 py-0.5 text-[9.5px] font-bold text-white">
                      목양 직속
                    </span>
                  </div>
                  <div className="h-3.5 w-0.5 bg-[#10B981]" aria-hidden="true" />
                  <div
                    className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-[#10B981]"
                    aria-hidden="true"
                  />
                </div>
              )}

              <div className="flex h-full min-w-0 flex-col gap-2.5 rounded-2xl border border-[#D8EFE4] bg-[#F5FBF8] p-3.5">
                {/* 목양팀 헤더 */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCEEE5] pb-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E6F9F1] text-[#007A52]">
                      <HeartHandshake className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="whitespace-nowrap text-[14px] font-bold tracking-tight text-[#191F28]">
                      목양팀
                    </h4>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#007A52] ring-1 ring-[#C6EBD8] tabular-nums">
                      {orgChart.mokjangUnits.length}개 목장
                    </span>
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

                {/* 목장 컨테이너 안전 auto-fit 그리드 (14rem 최소폭 보장) */}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
                  {orgChart.mokjangUnits.map((unit) => {
                    const leader = unit.leaderMemberId
                      ? memberById.get(unit.leaderMemberId)
                      : undefined;
                    const assistants = (unit.assistantMemberIds || [])
                      .map((id) => memberById.get(id))
                      .filter((m): m is Member => Boolean(m));
                    const isMyMokjang =
                      unit.leaderMemberId === currentMember.id ||
                      (unit.assistantMemberIds || []).includes(currentMember.id);

                    return (
                      <div
                        key={unit.id}
                        className={`min-w-0 rounded-2xl px-3 py-2.5 transition ${
                          isMyMokjang
                            ? 'bg-[#EAF8F1] ring-1 ring-[#00A870]/25'
                            : 'bg-white/95 ring-1 ring-[#E4ECE8]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1">
                            <span
                              title={unit.name}
                              className="truncate text-[12px] font-extrabold text-[#191F28]"
                            >
                              {unit.name}
                            </span>
                            {isMyMokjang && (
                              <span className="shrink-0 whitespace-nowrap rounded bg-[#00A870] px-1 py-0.2 text-[9px] font-bold text-white">
                                내 목장
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {unit.memberCount ? (
                              <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[10px] font-semibold text-[#8B95A1] tabular-nums">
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

                        {/* 리더(목자) → 부리더 상하 계층 트리 */}
                        <div className="mt-1.5 space-y-1">
                          <div>
                            {leader ? (
                              <NameTag
                                name={leader.name}
                                prefix="리더"
                                isMe={leader.id === currentMember.id}
                                tone="emerald"
                              />
                            ) : (
                              <span className="text-[10.5px] text-[#B0B8C1]">
                                리더 미지정
                              </span>
                            )}
                          </div>
                          {assistants.length > 0 && (
                            <div className="ml-1.5 space-y-1 border-l-2 border-[#6EE7B7] pl-2">
                              {assistants.map((asst) => (
                                <div key={asst.id}>
                                  <NameTag
                                    name={asst.name}
                                    prefix="부리더"
                                    isMe={asst.id === currentMember.id}
                                    tone="slate"
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {unit.memberNames && unit.memberNames.length > 0 && (
                          <div className="mt-2 border-t border-[#EBF3EF] pt-1.5">
                            <span className="mb-1 block text-[10px] font-semibold text-[#6B7684] tabular-nums">
                              목원 {unit.memberNames.length}
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {unit.memberNames.map((memberName) => (
                                <span
                                  key={memberName}
                                  className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                                    memberName === currentMember.name
                                      ? 'bg-[#EEF5FF] text-[#1B64DA]'
                                      : 'bg-[#F4F7F6] text-[#4E5968]'
                                  }`}
                                >
                                  {memberName}
                                </span>
                              ))}
                            </div>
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
                        className="col-span-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#6EE7B7] bg-white py-3.5 text-[12px] font-bold text-[#007A52] transition hover:bg-[#F3FBF7]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>목장 추가</span>
                      </button>
                    ) : (
                      <p className="col-span-full rounded-xl border border-dashed border-[#A7F3D0] py-3 text-center text-[11.5px] text-[#8B95A1]">
                        목장 없음
                      </p>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* 원스톱 조직도 편집 모달 (교역자·부장 / 임원단 / 기능팀 / 목장)  */}
      {/* ============================================================ */}
      <TdsModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="조직도 편집"
        contextMeta={
          <span className="whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11px] font-bold text-[#4E5968]">
            {activeTerm.name}
          </span>
        }
        wide
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={orgFormId}
                className="whitespace-nowrap rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                조직도 저장
              </button>
            }
          />
        }
      >
        <form id={orgFormId} onSubmit={handleSaveSubmit} className="space-y-4">
          {/* 섹션 전환 탭 */}
          <ResponsiveTabStrip
            variant="segment"
            equalWidth
            ariaLabel="조직도 편집 항목"
            value={editTab}
            onChange={setEditTab}
            items={[
              { id: 'leadership', label: '부장·교역자', shortLabel: '리더십' },
              { id: 'executives', label: '임원단', count: dStandingRoles.length },
              { id: 'teams', label: '기능팀', count: dTeams.length },
              { id: 'mokjangs', label: '목양팀', count: dMokjangs.length },
            ]}
          />

          {saveError && (
            <p
              role="alert"
              className="rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#E11D48] ring-1 ring-[#FFE0E3]"
            >
              {saveError}
            </p>
          )}

          {/* 새 구성원 빠른 추가 바 */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-2">
            <UserPlus
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[#3182F6]"
            />
            <input
              type="text"
              aria-label="새 구성원 이름"
              value={quickMemberName}
              onChange={(e) => setQuickMemberName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickAddMember();
                }
              }}
              placeholder="새 구성원 이름"
              className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-[#3182F6]"
            />
            <button
              type="button"
              onClick={handleQuickAddMember}
              className="shrink-0 whitespace-nowrap rounded-lg bg-[#191F28] px-3 py-1.5 text-[11.5px] font-bold text-white"
            >
              + 등록
            </button>
            {dAddedMembers.length > 0 && (
              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-semibold text-[#007A52] tabular-nums">
                +{dAddedMembers.length}명
              </span>
            )}
          </div>

          {/* ---------------- Tab 1: 부장집사 · 담당 교역자 ---------------- */}
          {editTab === 'leadership' && (
            <div className="grid grid-cols-1 gap-3 @min-[480px]:grid-cols-2">
              <div className="min-w-0 space-y-2 rounded-2xl border border-[#DBEAFE] bg-[#F8FBFF] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-extrabold text-[#191F28]">
                    부장집사
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#1B64DA] ring-1 ring-[#DBEAFE]">
                    행정 총괄
                  </span>
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-deacon-role`}
                    className="mb-1 block text-[11px] font-semibold text-[#6B7684]"
                  >
                    직함
                  </label>
                  <input
                    id={`${idPrefix}-deacon-role`}
                    type="text"
                    value={dDeaconRole}
                    onChange={(e) => setDDeaconRole(e.target.value)}
                    placeholder="부장집사"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-bold"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-deacon-name`}
                    className="mb-1 block text-[11px] font-semibold text-[#6B7684]"
                  >
                    이름
                  </label>
                  <input
                    id={`${idPrefix}-deacon-name`}
                    type="text"
                    value={dDeaconName}
                    onChange={(e) => setDDeaconName(e.target.value)}
                    placeholder="예: 김부장 집사"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-deacon-member`}
                    className="mb-1 block text-[11px] font-semibold text-[#6B7684]"
                  >
                    허브 계정 (선택)
                  </label>
                  <select
                    id={`${idPrefix}-deacon-member`}
                    value={dDeaconMemberId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDDeaconMemberId(id);
                      const found = allEditableMembers.find((m) => m.id === id);
                      if (found) setDDeaconName(found.name);
                    }}
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                  >
                    <option value="">미연결</option>
                    {allEditableMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  aria-label="부장집사 비고"
                  value={dDeaconNote}
                  onChange={(e) => setDDeaconNote(e.target.value)}
                  placeholder="비고 (선택)"
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
                />
              </div>

              <div className="min-w-0 space-y-2 rounded-2xl border-2 border-[#BFDBFE] bg-[#F5F9FF] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-extrabold text-[#1B64DA]">
                    담당 교역자
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-[#3182F6] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    행정·목양 총괄
                  </span>
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-pastor-role`}
                    className="mb-1 block text-[11px] font-semibold text-[#4E5968]"
                  >
                    직함
                  </label>
                  <input
                    id={`${idPrefix}-pastor-role`}
                    type="text"
                    value={dPastorRole}
                    onChange={(e) => setDPastorRole(e.target.value)}
                    placeholder="담당 교역자"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-bold"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-pastor-name`}
                    className="mb-1 block text-[11px] font-semibold text-[#4E5968]"
                  >
                    이름
                  </label>
                  <input
                    id={`${idPrefix}-pastor-name`}
                    type="text"
                    value={dPastorName}
                    onChange={(e) => setDPastorName(e.target.value)}
                    placeholder="예: 홍길동 목사"
                    className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-pastor-member`}
                    className="mb-1 block text-[11px] font-semibold text-[#4E5968]"
                  >
                    푸시 수신 계정
                  </label>
                  <select
                    id={`${idPrefix}-pastor-member`}
                    value={dPastorMemberId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDPastorMemberId(id);
                      const found = allEditableMembers.find((m) => m.id === id);
                      if (found) setDPastorName(found.name);
                    }}
                    className="w-full min-w-0 rounded-xl border border-[#BFDBFE] bg-white px-2.5 py-1.5 text-[12px] font-semibold"
                  >
                    <option value="">미연결</option>
                    {allEditableMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.email})
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  aria-label="담당 교역자 비고"
                  value={dPastorNote}
                  onChange={(e) => setDPastorNote(e.target.value)}
                  placeholder="비고 (선택)"
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
                />
              </div>
            </div>
          )}

          {/* ---------------- Tab 2: 회장 · 임원단 ---------------- */}
          {editTab === 'executives' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  aria-label="새 임원 직책명"
                  value={newExecRoleName}
                  onChange={(e) => setNewExecRoleName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddStandingRole();
                    }
                  }}
                  placeholder="새 직책명 (예: 기획부장)"
                  className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px]"
                />
                <button
                  type="button"
                  onClick={handleAddStandingRole}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-2 text-[12px] font-bold text-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>직책 추가</span>
                </button>
              </div>

              <div className="scrollable-panel max-h-72 space-y-2.5 overflow-y-auto pr-1">
                {dStandingRoles.map((role, idx) => {
                  const assignedIds = new Set(
                    dMemberStandingRoles
                      .filter((msr) => msr.standingRoleId === role.id)
                      .map((msr) => msr.memberId)
                  );
                  return (
                    <div
                      key={role.id}
                      className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          aria-label={`${role.name} 직책명`}
                          value={role.name}
                          onChange={(e) =>
                            setDStandingRoles((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, name: e.target.value } : r
                              )
                            )
                          }
                          className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[13px] font-extrabold text-[#191F28]"
                        />
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="whitespace-nowrap text-[11px] font-semibold text-[#6B7684] tabular-nums">
                            {assignedIds.size}명
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteStandingRole(role.id)}
                            aria-label={`${role.name} 직책 삭제`}
                            className="ui-target-btn rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {allEditableMembers.map((m) => {
                          const active = assignedIds.has(m.id);
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => toggleExecRoleMember(role.id, m.id)}
                              className={`whitespace-nowrap rounded-lg px-2 py-1 text-[11.5px] font-semibold transition ${
                                active
                                  ? 'bg-[#3182F6] text-white'
                                  : 'bg-white text-[#4E5968] ring-1 ring-[#E5E8EB] hover:bg-[#F2F4F6]'
                              }`}
                            >
                              {m.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ---------------- Tab 3: 행정 기능팀 ---------------- */}
          {editTab === 'teams' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-bold text-[#191F28] tabular-nums">
                  총 {dTeams.length}개 팀
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDTeams((prev) => [
                      ...prev,
                      {
                        id: createId('fteam'),
                        name: '',
                        description: '',
                        colorToken: TEAM_COLORS[prev.length % TEAM_COLORS.length],
                      },
                    ])
                  }
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[11.5px] font-bold text-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>기능팀 추가</span>
                </button>
              </div>

              <div className="scrollable-panel max-h-72 space-y-2 overflow-y-auto pr-1">
                {dTeams.map((team, idx) => (
                  <div
                    key={team.id}
                    className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3"
                  >
                    <div className="grid grid-cols-1 gap-2 @min-[440px]:grid-cols-2 @min-[600px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                      <input
                        type="text"
                        aria-label="기능팀 이름"
                        value={team.name}
                        onChange={(e) =>
                          setDTeams((prev) =>
                            prev.map((t, i) =>
                              i === idx ? { ...t, name: e.target.value } : t
                            )
                          )
                        }
                        placeholder="팀명 (예: 새가족팀)"
                        className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[13px] font-bold @min-[440px]:col-span-2 @min-[600px]:col-span-1"
                      />
                      <select
                        value={team.leadMemberId || ''}
                        onChange={(e) =>
                          setDTeams((prev) =>
                            prev.map((t, i) =>
                              i === idx
                                ? { ...t, leadMemberId: e.target.value || undefined }
                                : t
                            )
                          )
                        }
                        aria-label="팀장"
                        className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold"
                      >
                        <option value="">팀장 미지정</option>
                        {allEditableMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            팀장 {m.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex min-w-0 items-center gap-1.5 @min-[600px]:contents">
                        <select
                          value={team.subLeadMemberId || ''}
                          onChange={(e) =>
                            setDTeams((prev) =>
                              prev.map((t, i) =>
                                i === idx
                                  ? {
                                      ...t,
                                      subLeadMemberId: e.target.value || undefined,
                                    }
                                  : t
                              )
                            )
                          }
                          aria-label="부팀장"
                          className="w-full min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold"
                        >
                          <option value="">부팀장 없음</option>
                          {allEditableMembers.map((m) => (
                            <option key={m.id} value={m.id}>
                              부팀장 {m.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setDTeams((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="기능팀 삭제"
                          className="ui-target-btn shrink-0 rounded-lg p-1.5 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      aria-label="팀 역할 메모"
                      value={team.description}
                      onChange={(e) =>
                        setDTeams((prev) =>
                          prev.map((t, i) =>
                            i === idx ? { ...t, description: e.target.value } : t
                          )
                        )
                      }
                      placeholder="역할 메모 (선택)"
                      className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                    />
                    <input
                      type="text"
                      aria-label="팀원 명단"
                      value={dTeamMemberTextById[team.id] ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setDTeamMemberTextById((prev) => ({
                          ...prev,
                          [team.id]: raw,
                        }));
                      }}
                      placeholder="팀원 명단 (쉼표로 구분 · 예: 김주원, 정하율, 박진우)"
                      className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ---------------- Tab 4: 목양팀(목장) ---------------- */}
          {editTab === 'mokjangs' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] font-bold text-[#191F28] tabular-nums">
                  총 {dMokjangs.length}개 목장
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDMokjangs((prev) => {
                      const newId = createId('omj');
                      return [
                        ...prev,
                        {
                          id: newId,
                          mokjangId: newId,
                          name: `${prev.length + 1}목장`,
                          memberCount: 8,
                          assistantMemberIds: [],
                        },
                      ];
                    })
                  }
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#E6F9F1] px-3 py-1.5 text-[11.5px] font-bold text-[#007A52]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>목장 추가</span>
                </button>
              </div>

              <div className="scrollable-panel max-h-72 space-y-2 overflow-y-auto pr-1">
                {dMokjangs.map((unit, idx) => (
                  <div
                    key={unit.id}
                    className="space-y-1.5 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] p-2.5"
                  >
                    <div className="grid grid-cols-1 gap-1.5 @min-[440px]:grid-cols-2 @min-[620px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto]">
                      <input
                        type="text"
                        aria-label="목장명"
                        value={unit.name}
                        onChange={(e) =>
                          setDMokjangs((prev) =>
                            prev.map((m, i) =>
                              i === idx ? { ...m, name: e.target.value } : m
                            )
                          )
                        }
                        placeholder="목장명"
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12.5px] font-bold @min-[440px]:col-span-2 @min-[620px]:col-span-1"
                      />
                      <select
                        value={unit.leaderMemberId || ''}
                        onChange={(e) => {
                          const nextLeaderId = e.target.value || undefined;
                          const parsedMembers = parseMemberNamesText(
                            dMokjangMemberTextById[unit.id] ?? ''
                          );
                          setDMokjangs((prev) =>
                            prev.map((m, i) =>
                              i === idx
                                ? {
                                    ...m,
                                    leaderMemberId: nextLeaderId,
                                    ...(parsedMembers.length > 0
                                      ? {
                                          memberCount:
                                            (nextLeaderId ? 1 : 0) +
                                            (m.assistantMemberIds?.length || 0) +
                                            parsedMembers.length,
                                        }
                                      : {}),
                                  }
                                : m
                            )
                          );
                        }}
                        aria-label="리더(목자)"
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12px] font-semibold"
                      >
                        <option value="">리더 미지정</option>
                        {allEditableMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            리더 {m.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={unit.assistantMemberIds?.[0] || ''}
                        onChange={(e) => {
                          const nextAssistants = e.target.value
                            ? [e.target.value]
                            : [];
                          const parsedMembers = parseMemberNamesText(
                            dMokjangMemberTextById[unit.id] ?? ''
                          );
                          setDMokjangs((prev) =>
                            prev.map((m, i) =>
                              i === idx
                                ? {
                                    ...m,
                                    assistantMemberIds: nextAssistants,
                                    ...(parsedMembers.length > 0
                                      ? {
                                          memberCount:
                                            (m.leaderMemberId ? 1 : 0) +
                                            nextAssistants.length +
                                            parsedMembers.length,
                                        }
                                      : {}),
                                  }
                                : m
                            )
                          );
                        }}
                        aria-label="부리더"
                        className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12px]"
                      >
                        <option value="">부리더 없음</option>
                        {allEditableMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            부리더 {m.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5 @min-[440px]:col-span-2 @min-[620px]:contents">
                        <input
                          type="number"
                          aria-label="목장 인원"
                          min={0}
                          value={unit.memberCount ?? ''}
                          onChange={(e) =>
                            setDMokjangs((prev) =>
                              prev.map((m, i) =>
                                i === idx
                                  ? { ...m, memberCount: Number(e.target.value) || 0 }
                                  : m
                              )
                            )
                          }
                          placeholder="인원"
                          className="w-full min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-center text-[12px] tabular-nums @min-[620px]:flex-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDMokjangs((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="목장 삭제"
                          className="ui-target-btn shrink-0 rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      aria-label="목원 명단"
                      value={dMokjangMemberTextById[unit.id] ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const parsed = parseMemberNamesText(raw);
                        setDMokjangMemberTextById((prev) => ({
                          ...prev,
                          [unit.id]: raw,
                        }));
                        setDMokjangs((prev) =>
                          prev.map((m, i) =>
                            i === idx && parsed.length > 0
                              ? {
                                  ...m,
                                  memberCount:
                                    (m.leaderMemberId ? 1 : 0) +
                                    (m.assistantMemberIds?.length || 0) +
                                    parsed.length,
                                }
                              : m
                          )
                        );
                      }}
                      placeholder="목원 명단 (쉼표로 구분 · 예: 김하은, 송찬영)"
                      className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>
      </TdsModal>

      {/* 조직도 숨김 / 전체 공개 확인 모달 */}
      <TdsModal
        open={lockConfirmMode !== null}
        onClose={() => setLockConfirmMode(null)}
        title={
          lockConfirmMode === 'lock'
            ? ORG_VISIBILITY_TERMS.modalHideTitle
            : ORG_VISIBILITY_TERMS.modalUnhideTitle
        }
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => setLockConfirmMode(null)}
                className="inline-flex h-11 items-center justify-center rounded-xl bg-[#F2F4F6] px-4 text-[14px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
              >
                취소
              </button>
            }
            primary={
              <button
                type="button"
                onClick={handleConfirmLockToggle}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-[#3182F6] px-4 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] active:scale-[0.98]"
              >
                {lockConfirmMode === 'lock'
                  ? ORG_VISIBILITY_TERMS.modalHideConfirm
                  : ORG_VISIBILITY_TERMS.modalUnhideConfirm}
              </button>
            }
          />
        }
      >
        <p className="text-[14px] leading-relaxed text-[#4E5968]">
          {lockConfirmMode === 'lock'
            ? ORG_VISIBILITY_TERMS.modalHideBody
            : ORG_VISIBILITY_TERMS.modalUnhideBody}
        </p>
      </TdsModal>
    </div>
  );
};
