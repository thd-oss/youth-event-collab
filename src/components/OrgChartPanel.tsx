import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  HeartHandshake,
  Lock,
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
import { createId } from '../utils/scheduleEngine';
import { TdsModal } from './TdsModal';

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
  onSaveOrgChartBundle: (bundle: OrgChartSaveBundle) => void;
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
      className={`inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-bold leading-tight whitespace-nowrap ${toneClass}`}
    >
      {prefix && (
        <span
          className={`text-[10px] font-semibold ${
            isMe ? 'text-white/80' : 'opacity-70'
          }`}
        >
          {prefix}
        </span>
      )}
      <span className="truncate">{name}</span>
      {isMe && <span className="text-[9.5px] font-extrabold opacity-90">·나</span>}
    </span>
  );
};

export const OrgChartPanel: React.FC<OrgChartPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canEdit,
  onSaveOrgChartBundle,
  onOpenBudgetStatusTab,
}) => {
  const [mobileTrack, setMobileTrack] = useState<'all' | 'admin' | 'shepherding'>(
    'all'
  );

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

  // Tab 4: 목양팀(목장)
  const [dMokjangs, setDMokjangs] = useState<OrgMokjangUnit[]>([]);

  const allEditableMembers = useMemo(
    () => [...snapshot.members, ...dAddedMembers],
    [snapshot.members, dAddedMembers]
  );

  const openEditModal = (initialTab: OrgEditTab = 'leadership') => {
    setEditTab(initialTab);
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
    setDTeams(orgChart.functionalTeams.map((t) => ({ ...t })));
    setDMokjangs(
      orgChart.mokjangUnits.map((m) => ({
        ...m,
        assistantMemberIds: m.assistantMemberIds ? [...m.assistantMemberIds] : [],
      }))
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
      email: `${newId}@youth.local`,
      avatarColor: COLOR_TOKENS[allEditableMembers.length % COLOR_TOKENS.length],
      icalToken: `ical_${newId}`,
      pushEnabled: false,
      joinedAt: new Date().toISOString(),
    };
    setDAddedMembers((prev) => [...prev, created]);
    setQuickMemberName('');
  };

  const toggleExecRoleMember = (standingRoleId: string, memberId: string) => {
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
      },
    };
    setDStandingRoles((prev) => [...prev, created]);
    setNewExecRoleName('');
  };

  const handleDeleteStandingRole = (roleId: string) => {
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
        functionalTeams: dTeams.filter((t) => t.name.trim()),
        mokjangUnits: dMokjangs.filter((m) => m.name.trim()),
        updatedAt: new Date().toISOString(),
      },
      standingRoles: [
        ...otherTermRoles,
        ...dStandingRoles.map((r, idx) => ({ ...r, sortOrder: idx + 1 })),
      ],
      memberStandingRoles: [
        ...otherTermMsr,
        ...dMemberStandingRoles.filter((msr) => validRoleIds.has(msr.standingRoleId)),
      ],
      addedMembers: dAddedMembers,
    });
    setEditOpen(false);
  };

  const showAdmin = mobileTrack === 'all' || mobileTrack === 'admin';
  const showShepherding = mobileTrack === 'all' || mobileTrack === 'shepherding';

  return (
    <div className="space-y-2 md:space-y-3">
      {/* ============================================================ */}
      {/* 조직도 통합 단일 카드: 한 화면 '전체 보기' 최적화 레이아웃     */}
      {/* ============================================================ */}
      <section className="space-y-3 bg-white px-3.5 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        {/* 상단 1줄 헤더 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <h3 className="text-[15.5px] font-extrabold tracking-tight text-[#191F28] md:text-[17px]">
              {activeTerm.name} 조직도
            </h3>
            <span className="rounded-full bg-[#F2F4F6] px-2 py-0.5 text-[10.5px] font-bold text-[#4E5968]">
              행정 · 목양 이원화
            </span>
          </div>

          {canEdit ? (
            <button
              type="button"
              onClick={() => openEditModal('leadership')}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>조직도 편집</span>
            </button>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F9FAFB] px-2.5 py-1 text-[11px] font-medium text-[#8B95A1] ring-1 ring-[#E5E8EB]">
              <Lock className="h-3 w-3" />
              <span>임원단 편집 권한</span>
            </span>
          )}
        </div>

        {/* 모바일 축 선택 (컴팩트 3탭) */}
        <div
          role="group"
          aria-label="조직도 축 선택"
          className="grid grid-cols-3 gap-1 rounded-xl bg-[#F2F4F6] p-0.5 md:hidden"
        >
          {(
            [
              ['all', '전체 보기'],
              ['admin', '행정팀'],
              ['shepherding', '목양팀'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMobileTrack(key)}
              className={`rounded-[10px] py-1 text-[11.5px] font-bold transition ${
                mobileTrack === key
                  ? 'bg-white text-[#191F28] shadow-2xs'
                  : 'text-[#6B7684]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ============================================================ */}
        {/* Tier 0: 최상단 병렬 리더십 — 부장집사(좌) ∥ 담당 교역자(우)   */}
        {/* ============================================================ */}
        <div className="pt-0.5">
          <div
            className={`grid gap-2 md:grid-cols-2 md:gap-4 ${
              mobileTrack === 'shepherding' ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            {/* 좌측: 부장집사 (행정팀 총괄 — 모바일 '목양팀' 단독 보기에서는 숨김) */}
            <div
              className={`${
                mobileTrack === 'shepherding' ? 'hidden md:flex' : 'flex'
              } flex-col justify-center rounded-2xl border border-[#BFDBFE] bg-[#F8FBFF] px-3 py-2.5 md:flex-row md:items-center md:justify-between md:px-4`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13.5px] font-extrabold text-[#191F28] md:text-[14.5px]">
                  {orgChart.directorDeacon.roleTitle || '부장집사'}
                </span>
                <NameTag
                  name={deaconDisplayName}
                  isMe={orgChart.directorDeacon.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="mt-1 inline-flex w-fit items-center rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#1B64DA] ring-1 ring-[#DBEAFE] md:mt-0">
                행정 총괄
              </span>
            </div>

            {/* 우측: 담당 교역자 (행정·목양 양측 직결 총괄) */}
            <div className="flex flex-col justify-center rounded-2xl border-2 border-[#3182F6] bg-[#EEF5FF]/70 px-3 py-2.5 md:flex-row md:items-center md:justify-between md:px-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13.5px] font-extrabold text-[#191F28] md:text-[14.5px]">
                  {orgChart.pastor.roleTitle || '담당 교역자'}
                </span>
                <NameTag
                  name={pastorDisplayName}
                  isMe={orgChart.pastor.memberId === currentMember.id}
                  tone="blue"
                />
              </div>
              <span className="mt-1 inline-flex w-fit items-center rounded-md bg-[#3182F6] px-1.5 py-0.5 text-[10px] font-bold text-white md:mt-0">
                행정 · 목양 총괄
              </span>
            </div>
          </div>

          {/* 데스크톱 실선 직결 커넥터:
              - 부장집사(245) → 행정팀(245) 실선 직결
              - 담당 교역자 좌측 분기(640) → 행정팀(245) 동등 실선 합류 직결 (점선/협의 표기 제거)
              - 담당 교역자 우측 분기(760) → 목양팀(760) 에메랄드 실선 직결 */}
          <svg
            viewBox="0 0 1000 38"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="hidden h-9 w-full md:block"
          >
            {/* 부장집사 → 행정팀 실선 */}
            <path
              d="M 245 0 V 34"
              fill="none"
              stroke="#3B82F6"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {/* 담당 교역자 → 행정팀 동등 실선 직결 합류 */}
            <path
              d="M 640 0 V 17 H 245"
              fill="none"
              stroke="#3B82F6"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {/* 행정팀 진입 화살표 */}
            <polygon points="239,30 251,30 245,38" fill="#3B82F6" />

            {/* 담당 교역자 → 목양팀 에메랄드 실선 직결 */}
            <path
              d="M 760 0 V 34"
              fill="none"
              stroke="#10B981"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {/* 목양팀 진입 화살표 */}
            <polygon points="754,30 766,30 760,38" fill="#10B981" />
          </svg>

          {/* 모바일 전용 상단 트리 실선 커넥터 */}
          {mobileTrack === 'shepherding' ? (
            /* 목양팀 단독 보기: 담당 교역자 → 목양팀 세로 실선 직결 */
            <div
              className="flex flex-col items-center py-0.5 md:hidden"
              aria-hidden="true"
            >
              <div className="h-4 w-0.5 bg-[#10B981]" />
              <div className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-[#10B981]" />
            </div>
          ) : (
            /* 전체 보기 · 행정팀 보기: 부장집사(25%) + 담당 교역자(75%) 실선 합류(└─┬─┘) → 행정팀 */
            <svg
              viewBox="0 0 360 28"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="block h-7 w-full md:hidden"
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
          )}

          {/* ============================================================ */}
          {/* Tier 1+: 좌측 행정팀 / 우측 목양팀 — 한 화면 고밀도 2열 그리드  */}
          {/* ============================================================ */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
            {/* -------------------- 좌측: 행정팀 -------------------- */}
            <div className={`${showAdmin ? 'block' : 'hidden md:block'}`}>
              <div className="flex h-full flex-col gap-2 rounded-2xl border border-[#DBEAFE] bg-[#FAFBFD] p-3">
                {/* 행정팀 컴팩트 헤더 */}
                <div className="flex items-center justify-between gap-2 border-b border-[#E5E8EB] pb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#E8F3FF] text-[#1B64DA]">
                      <Building2 className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="text-[13.5px] font-extrabold text-[#191F28]">
                      행정팀
                    </h4>
                    <span className="text-[10.5px] font-medium text-[#8B95A1]">
                      임원단 → 기능팀
                    </span>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditModal('executives')}
                      className="text-[11px] font-semibold text-[#1B64DA] hover:underline"
                    >
                      편집
                    </button>
                  )}
                </div>

                {/* 행정 Tier 1: 회장 · 임원단 (직함 우선 + 이름 태그) */}
                <div className="rounded-xl border border-[#E5E8EB] bg-white p-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11.5px] font-extrabold text-[#333D4B]">
                      회장 · 임원단
                    </span>
                    <span className="text-[10px] font-semibold text-[#8B95A1]">
                      직함 · 담당자
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {roleGroups.map(({ role, members }) => (
                      <div
                        key={role.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#F2F4F6] bg-[#FAFBFD] px-2 py-1"
                      >
                        <span className="text-[11.5px] font-extrabold text-[#333D4B]">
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
                          <span className="text-[10.5px] text-[#B0B8C1]">미지정</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 임원단 → 기능팀 실선 화살표 연결 */}
                <div
                  className="-my-1 flex flex-col items-center"
                  aria-hidden="true"
                >
                  <div className="h-3 w-0.5 bg-[#60A5FA]" />
                  <div className="h-0 w-0 border-x-[4px] border-t-[5px] border-x-transparent border-t-[#60A5FA]" />
                </div>

                {/* 행정 Tier 2: 기능팀 (팀명 우선 + 팀장 → 부팀장 위계) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11.5px] font-extrabold text-[#333D4B]">
                      기능팀 ({orgChart.functionalTeams.length})
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal('teams')}
                        className="text-[10.5px] font-semibold text-[#6B7684] hover:text-[#1B64DA]"
                      >
                        팀 추가/수정
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {orgChart.functionalTeams.map((team) => {
                      const pal = COLOR_PALETTE[team.colorToken] || COLOR_PALETTE.blue;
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
                          className="rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: pal.bg }}
                              />
                              <span className="truncate text-[12.5px] font-extrabold text-[#191F28]">
                                {team.name}
                              </span>
                            </div>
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
                        </div>
                      );
                    })}
                    {orgChart.functionalTeams.length === 0 && (
                      <p className="col-span-full rounded-xl border border-dashed border-[#D1D6DB] py-3 text-center text-[11.5px] text-[#8B95A1]">
                        등록된 기능팀이 없습니다.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* -------------------- 우측: 목양팀 -------------------- */}
            <div className={`${showShepherding ? 'block' : 'hidden md:block'}`}>
              {/* 모바일 '전체 보기' 전용: 목양팀이 행정팀 하위가 아닌 '담당 교역자 직속'임을 실선으로 명시 */}
              {mobileTrack === 'all' && (
                <div className="mb-0.5 flex flex-col items-center pt-1 md:hidden">
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#3182F6] bg-[#EEF5FF] px-3 py-1.5">
                    <span className="text-[12px] font-extrabold text-[#191F28]">
                      {orgChart.pastor.roleTitle || '담당 교역자'}
                    </span>
                    <NameTag
                      name={pastorDisplayName}
                      isMe={orgChart.pastor.memberId === currentMember.id}
                      tone="blue"
                    />
                    <span className="rounded bg-[#00A870] px-1.5 py-0.5 text-[9.5px] font-bold text-white">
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

              <div className="flex h-full flex-col gap-2 rounded-2xl border border-[#A7F3D0] bg-[#F7FDF9] p-3">
                {/* 목양팀 컴팩트 헤더 */}
                <div className="flex items-center justify-between gap-2 border-b border-[#D1FAE5] pb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#E6F9F1] text-[#007A52]">
                      <HeartHandshake className="h-3.5 w-3.5" />
                    </span>
                    <h4 className="text-[13.5px] font-extrabold text-[#191F28]">
                      목양팀
                    </h4>
                    <span className="text-[10.5px] font-medium text-[#6B7684]">
                      리더(목자) → 부리더
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[10.5px] font-bold text-[#007A52] tabular-nums">
                      {orgChart.mokjangUnits.length}개 목장
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal('mokjangs')}
                        className="text-[11px] font-semibold text-[#007A52] hover:underline"
                      >
                        편집
                      </button>
                    )}
                  </div>
                </div>

                {/* 10개 목장 초고밀도 2열 그리드 (리더 → 부리더 상하 위계 브랜치) */}
                <div className="grid grid-cols-2 gap-1.5">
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
                    const shortName = unit.name.split(' ')[0];

                    return (
                      <div
                        key={unit.id}
                        className={`rounded-xl border bg-white px-2.5 py-2 transition ${
                          isMyMokjang
                            ? 'border-[#00A870] bg-[#FAFFFC] ring-1 ring-[#00A870]/25'
                            : 'border-[#E5E8EB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-[12px] font-extrabold text-[#191F28]">
                              {shortName}
                            </span>
                            {isMyMokjang && (
                              <span className="shrink-0 rounded bg-[#00A870] px-1 py-0.2 text-[9px] font-bold text-white">
                                내 목장
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {unit.memberCount ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#8B95A1] tabular-nums">
                                <Users className="h-2.5 w-2.5" />
                                {unit.memberCount}
                              </span>
                            ) : null}
                            {isMyMokjang && onOpenBudgetStatusTab && (
                              <button
                                type="button"
                                onClick={onOpenBudgetStatusTab}
                                title="우리 목장 사역비 보기"
                                className="inline-flex items-center gap-0.5 rounded bg-[#E6F9F1] px-1.5 py-0.5 text-[9.5px] font-bold text-[#007A52] hover:bg-[#D1FAE5]"
                              >
                                <Wallet className="h-2.5 w-2.5" />
                                <span>사역비</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 리더(목자) → (일부) 부리더 상하 계층 트리 */}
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
                      </div>
                    );
                  })}
                  {orgChart.mokjangUnits.length === 0 && (
                    <p className="col-span-full rounded-xl border border-dashed border-[#A7F3D0] py-3 text-center text-[11.5px] text-[#8B95A1]">
                      등록된 목장이 없습니다.
                    </p>
                  )}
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
        title="청년부 조직도 편집"
        subtitle="부장집사·교역자, 회장·임원단, 기능팀 신설/폐지, 목장 리더·부리더를 한 번에 수정합니다."
        wide
      >
        <form onSubmit={handleSaveSubmit} className="space-y-4">
          {/* 섹션 전환 탭 */}
          <div
            role="tablist"
            aria-label="조직도 편집 항목"
            className="grid grid-cols-4 gap-1 rounded-2xl bg-[#F2F4F6] p-1"
          >
            {(
              [
                ['leadership', '부장·교역자'],
                ['executives', `임원단 (${dStandingRoles.length})`],
                ['teams', `기능팀 (${dTeams.length})`],
                ['mokjangs', `목양팀 (${dMokjangs.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={editTab === key}
                onClick={() => setEditTab(key)}
                className={`rounded-xl py-1.5 text-[11.5px] font-bold transition sm:text-[12px] ${
                  editTab === key
                    ? 'bg-white text-[#191F28] shadow-2xs'
                    : 'text-[#6B7684]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 명단에 없는 새 구성원 빠른 추가 바 */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-2">
            <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#4E5968]">
              <UserPlus className="h-3.5 w-3.5 text-[#3182F6]" />
              <span>명단에 없는 인물 빠른 추가</span>
            </span>
            <div className="flex flex-1 items-center gap-1.5">
              <input
                type="text"
                value={quickMemberName}
                onChange={(e) => setQuickMemberName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleQuickAddMember();
                  }
                }}
                placeholder="새 구성원 이름 입력 (예: 홍길동)"
                className="min-w-[140px] flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[12px]"
              />
              <button
                type="button"
                onClick={handleQuickAddMember}
                className="shrink-0 rounded-lg bg-[#191F28] px-2.5 py-1 text-[11.5px] font-bold text-white"
              >
                + 등록
              </button>
            </div>
            {dAddedMembers.length > 0 && (
              <span className="text-[11px] font-semibold text-[#007A52]">
                신규 {dAddedMembers.length}명 추가 대기
              </span>
            )}
          </div>

          {/* ---------------- Tab 1: 부장집사 · 담당 교역자 ---------------- */}
          {editTab === 'leadership' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2 rounded-2xl border border-[#DBEAFE] bg-[#F8FBFF] p-3.5">
                <p className="text-[12.5px] font-extrabold text-[#191F28]">
                  좌측 상단 · 부장집사 (행정 총괄)
                </p>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6B7684]">
                    직함 표기
                  </label>
                  <input
                    type="text"
                    value={dDeaconRole}
                    onChange={(e) => setDDeaconRole(e.target.value)}
                    placeholder="예: 부장집사"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6B7684]">
                    표시 이름 (태그)
                  </label>
                  <input
                    type="text"
                    value={dDeaconName}
                    onChange={(e) => setDDeaconName(e.target.value)}
                    placeholder="예: 김부장 집사"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#6B7684]">
                    허브 계정 연결 (선택)
                  </label>
                  <select
                    value={dDeaconMemberId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDDeaconMemberId(id);
                      const found = allEditableMembers.find((m) => m.id === id);
                      if (found) setDDeaconName(found.name);
                    }}
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                  >
                    <option value="">계정 미연결 (이름만 표기)</option>
                    {allEditableMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={dDeaconNote}
                  onChange={(e) => setDDeaconNote(e.target.value)}
                  placeholder="비고 (선택)"
                  className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
                />
              </div>

              <div className="space-y-2 rounded-2xl border-2 border-[#BFDBFE] bg-[#F5F9FF] p-3.5">
                <p className="text-[12.5px] font-extrabold text-[#1B64DA]">
                  우측 상단 · 담당 교역자 (행정 · 목양 총괄)
                </p>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#4E5968]">
                    직함 표기
                  </label>
                  <input
                    type="text"
                    value={dPastorRole}
                    onChange={(e) => setDPastorRole(e.target.value)}
                    placeholder="예: 담당 교역자"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px] font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#4E5968]">
                    표시 이름 (태그)
                  </label>
                  <input
                    type="text"
                    value={dPastorName}
                    onChange={(e) => setDPastorName(e.target.value)}
                    placeholder="예: 홍길동 목사"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#4E5968]">
                    교역자 푸시 수신 계정 연결
                  </label>
                  <select
                    value={dPastorMemberId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDPastorMemberId(id);
                      const found = allEditableMembers.find((m) => m.id === id);
                      if (found) setDPastorName(found.name);
                    }}
                    className="w-full rounded-xl border border-[#BFDBFE] bg-white px-2.5 py-1.5 text-[12px] font-semibold"
                  >
                    <option value="">계정 미연결</option>
                    {allEditableMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.email})
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={dPastorNote}
                  onChange={(e) => setDPastorNote(e.target.value)}
                  placeholder="비고 (선택)"
                  className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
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
                  value={newExecRoleName}
                  onChange={(e) => setNewExecRoleName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddStandingRole();
                    }
                  }}
                  placeholder="새 임원 직책명 (예: 기획부장, 홍보부장)"
                  className="flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px]"
                />
                <button
                  type="button"
                  onClick={handleAddStandingRole}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#EEF5FF] px-3 py-2 text-[12px] font-bold text-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>직책 추가</span>
                </button>
              </div>

              <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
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
                          value={role.name}
                          onChange={(e) =>
                            setDStandingRoles((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, name: e.target.value } : r
                              )
                            )
                          }
                          className="w-40 rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-1 text-[13px] font-extrabold text-[#191F28]"
                        />
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-[#6B7684]">
                            배정 {assignedIds.size}명
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteStandingRole(role.id)}
                            aria-label={`${role.name} 직책 삭제`}
                            className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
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
                              className={`rounded-lg px-2 py-1 text-[11.5px] font-semibold transition ${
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
              <p className="text-[11px] text-[#8B95A1]">
                ※ 임원 직책의 세부 권한(회계 모드·맞춤 설정 권한)은 ‘맞춤 설정’ 탭에서 계속 세밀하게 조정할 수 있습니다.
              </p>
            </div>
          )}

          {/* ---------------- Tab 3: 행정 기능팀 ---------------- */}
          {editTab === 'teams' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-bold text-[#191F28]">
                  행정팀 · 기능팀 신설 / 폐지 / 팀장 변경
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
                  className="inline-flex items-center gap-1 rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[11.5px] font-bold text-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>기능팀 신설</span>
                </button>
              </div>

              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {dTeams.map((team, idx) => (
                  <div
                    key={team.id}
                    className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_130px_130px_auto]">
                      <input
                        type="text"
                        value={team.name}
                        onChange={(e) =>
                          setDTeams((prev) =>
                            prev.map((t, i) =>
                              i === idx ? { ...t, name: e.target.value } : t
                            )
                          )
                        }
                        placeholder="팀명 (예: 새가족팀)"
                        className="rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[13px] font-bold"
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
                        className="rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold"
                      >
                        <option value="">팀장 미지정</option>
                        {allEditableMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            팀장 {m.name}
                          </option>
                        ))}
                      </select>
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
                        className="rounded-xl border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold"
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
                        aria-label="기능팀 폐지"
                        className="rounded-lg p-1.5 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={team.description}
                      onChange={(e) =>
                        setDTeams((prev) =>
                          prev.map((t, i) =>
                            i === idx ? { ...t, description: e.target.value } : t
                          )
                        )
                      }
                      placeholder="팀 역할 설명 (마우스 오버 안내)"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ---------------- Tab 4: 목양팀(목장) ---------------- */}
          {editTab === 'mokjangs' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-bold text-[#191F28]">
                  목양팀 · 목장 신설 / 폐지 / 리더·부리더 변경
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDMokjangs((prev) => [
                      ...prev,
                      {
                        id: createId('omj'),
                        name: `${prev.length + 1}목장`,
                        memberCount: 8,
                        assistantMemberIds: [],
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-[#E6F9F1] px-3 py-1.5 text-[11.5px] font-bold text-[#007A52]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>목장 신설</span>
                </button>
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {dMokjangs.map((unit, idx) => (
                  <div
                    key={unit.id}
                    className="grid grid-cols-1 gap-1.5 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] p-2.5 sm:grid-cols-[1fr_130px_130px_68px_auto]"
                  >
                    <input
                      type="text"
                      value={unit.name}
                      onChange={(e) =>
                        setDMokjangs((prev) =>
                          prev.map((m, i) =>
                            i === idx ? { ...m, name: e.target.value } : m
                          )
                        )
                      }
                      placeholder="목장명"
                      className="rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12.5px] font-bold"
                    />
                    <select
                      value={unit.leaderMemberId || ''}
                      onChange={(e) =>
                        setDMokjangs((prev) =>
                          prev.map((m, i) =>
                            i === idx
                              ? { ...m, leaderMemberId: e.target.value || undefined }
                              : m
                          )
                        )
                      }
                      aria-label="리더(목자)"
                      className="rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12px] font-semibold"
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
                      onChange={(e) =>
                        setDMokjangs((prev) =>
                          prev.map((m, i) =>
                            i === idx
                              ? {
                                  ...m,
                                  assistantMemberIds: e.target.value
                                    ? [e.target.value]
                                    : [],
                                }
                              : m
                          )
                        )
                      }
                      aria-label="부리더"
                      className="rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-[12px]"
                    >
                      <option value="">부리더 없음</option>
                      {allEditableMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          부리더 {m.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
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
                      className="rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-center text-[12px] tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDMokjangs((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="목장 폐지"
                      className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-[#8B95A1]">
                ※ 목장 리더·부리더를 변경하면 홈 및 ‘사역비 현황’ 열람 권한에도 자동 반영됩니다.
              </p>
            </div>
          )}

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            조직도 저장하기
          </button>
        </form>
      </TdsModal>
    </div>
  );
};
