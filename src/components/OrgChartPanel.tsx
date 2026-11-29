import React, { useMemo, useState } from 'react';
import {
  Building2,
  Crown,
  Edit3,
  HeartHandshake,
  Plus,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  ColorToken,
  FiscalTerm,
  Member,
  OrgChartConfig,
  OrgFunctionalTeam,
  OrgMokjangUnit,
} from '../types/domain';
import { createId } from '../utils/scheduleEngine';
import { TdsModal } from './TdsModal';
import { MemberAvatar } from './UiPrimitives';

interface OrgChartPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canEdit: boolean;
  onSaveOrgChart: (orgChart: OrgChartConfig) => void;
  onOpenBudgetStatusTab?: () => void;
}

const TEAM_COLORS: ColorToken[] = ['blue', 'emerald', 'violet', 'cyan', 'amber', 'orange', 'rose'];

function buildFallbackOrgChart(termId: string): OrgChartConfig {
  return {
    termId,
    pastor: {
      name: '담당 목사님',
      roleTitle: '청년부 담당 교역자',
      note: '행정팀 · 목양팀 양측 총괄',
    },
    directorDeacon: {
      name: '부장 집사님',
      roleTitle: '청년부 부장집사',
      note: '행정팀 총괄',
    },
    functionalTeams: [],
    mokjangUnits: [],
    updatedAt: new Date().toISOString(),
  };
}

export const OrgChartPanel: React.FC<OrgChartPanelProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canEdit,
  onSaveOrgChart,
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

  // 임원단(상시 직책) 자동 집계
  const executiveMembers = useMemo(() => {
    const roles = snapshot.standingRoles
      .filter((r) => r.termId === activeTerm.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const roleById = new Map(roles.map((r) => [r.id, r]));
    const byMember = new Map<
      string,
      { member: Member; roleNames: string[]; primaryColor: ColorToken; order: number }
    >();

    snapshot.memberStandingRoles
      .filter((msr) => msr.termId === activeTerm.id)
      .forEach((msr) => {
        const mem = memberById.get(msr.memberId);
        const role = roleById.get(msr.standingRoleId);
        if (!mem || !role) return;
        const prev = byMember.get(mem.id);
        if (prev) {
          prev.roleNames.push(role.name);
          prev.order = Math.min(prev.order, role.sortOrder);
        } else {
          byMember.set(mem.id, {
            member: mem,
            roleNames: [role.name],
            primaryColor: role.colorToken,
            order: role.sortOrder,
          });
        }
      });

    return Array.from(byMember.values()).sort((a, b) => a.order - b.order);
  }, [snapshot.standingRoles, snapshot.memberStandingRoles, activeTerm.id, memberById]);

  // 편집 모달 상태
  const [editOpen, setEditOpen] = useState(false);
  const [dPastorName, setDPastorName] = useState('');
  const [dPastorRole, setDPastorRole] = useState('');
  const [dPastorNote, setDPastorNote] = useState('');
  const [dDeaconName, setDDeaconName] = useState('');
  const [dDeaconRole, setDDeaconRole] = useState('');
  const [dDeaconNote, setDDeaconNote] = useState('');
  const [dTeams, setDTeams] = useState<OrgFunctionalTeam[]>([]);
  const [dMokjangs, setDMokjangs] = useState<OrgMokjangUnit[]>([]);

  const openEditModal = () => {
    setDPastorName(orgChart.pastor.name);
    setDPastorRole(orgChart.pastor.roleTitle);
    setDPastorNote(orgChart.pastor.note || '');
    setDDeaconName(orgChart.directorDeacon.name);
    setDDeaconRole(orgChart.directorDeacon.roleTitle);
    setDDeaconNote(orgChart.directorDeacon.note || '');
    setDTeams(orgChart.functionalTeams.map((t) => ({ ...t })));
    setDMokjangs(
      orgChart.mokjangUnits.map((m) => ({
        ...m,
        assistantMemberIds: m.assistantMemberIds ? [...m.assistantMemberIds] : [],
      }))
    );
    setEditOpen(true);
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveOrgChart({
      termId: activeTerm.id,
      pastor: {
        name: dPastorName.trim() || '담당 목사님',
        roleTitle: dPastorRole.trim() || '청년부 담당 교역자',
        note: dPastorNote.trim() || undefined,
      },
      directorDeacon: {
        name: dDeaconName.trim() || '부장 집사님',
        roleTitle: dDeaconRole.trim() || '청년부 부장집사',
        note: dDeaconNote.trim() || undefined,
      },
      functionalTeams: dTeams.filter((t) => t.name.trim()),
      mokjangUnits: dMokjangs.filter((m) => m.name.trim()),
      updatedAt: new Date().toISOString(),
    });
    setEditOpen(false);
  };

  const showAdmin = mobileTrack === 'all' || mobileTrack === 'admin';
  const showShepherding = mobileTrack === 'all' || mobileTrack === 'shepherding';

  return (
    <div className="space-y-2 md:space-y-4">
      {/* 상단 요약 헤더 + 모바일 필터 */}
      <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[16.5px] font-bold tracking-tight text-[#191F28] md:text-[18px]">
                {activeTerm.name} 청년부 조직도
              </h3>
              <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA]">
                행정팀 · 목양팀 이원화
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-[#6B7684] break-keep">
              교역자(목사님)가 행정팀과 목양팀을 함께 총괄하고, 행정팀은 부장집사–임원단–기능팀, 목양팀은 리더(목자)–부리더로 구성됩니다.
            </p>
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>조직도 편집</span>
            </button>
          )}
        </div>

        {/* 모바일 전용: 행정팀 | 목양팀 세그먼트 필터 */}
        <div
          role="group"
          aria-label="조직도 축 선택"
          className="grid grid-cols-3 gap-1 rounded-2xl bg-[#F2F4F6] p-1 md:hidden"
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
              className={`rounded-xl py-1.5 text-[12px] font-bold transition ${
                mobileTrack === key
                  ? 'bg-white text-[#191F28] shadow-2xs'
                  : 'text-[#6B7684]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* ============================================================ */}
      {/* 조직도 본문: 중앙 교역자(목사님) 총괄 노드 + 좌(행정)/우(목양) */}
      {/* ============================================================ */}
      <section className="bg-white px-4 py-5 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6 md:shadow-xs">
        {/* 1) 최상위 공통 총괄 노드: 교역자 (목사님) */}
        <div className="mx-auto max-w-md">
          <div className="relative rounded-2xl border-2 border-[#3182F6] bg-[#F5F9FF] px-4 py-3.5 text-center shadow-2xs">
            <div className="mb-1.5 flex flex-wrap items-center justify-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#3182F6] px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                <Crown className="h-3 w-3" />
                <span>행정 · 목양 양측 총괄</span>
              </span>
            </div>
            <p className="text-[16px] font-extrabold text-[#191F28]">
              {orgChart.pastor.name}
            </p>
            <p className="text-[12px] font-semibold text-[#1B64DA]">
              {orgChart.pastor.roleTitle}
            </p>
            {orgChart.pastor.note && (
              <p className="mt-1 text-[11.5px] text-[#4E5968] break-keep">
                {orgChart.pastor.note}
              </p>
            )}
          </div>
        </div>

        {/* 데스크톱 2갈래 T-분지 연결선 (교역자 → 좌 행정팀 / 우 목양팀) */}
        <div className="hidden md:block" aria-hidden="true">
          <div className="mx-auto h-6 w-0.5 bg-[#BFDBFE]" />
          <div className="mx-auto grid max-w-4xl grid-cols-2">
            <div className="flex justify-center">
              <div className="h-6 w-1/2 translate-x-1/2 border-t-2 border-l-2 border-[#BFDBFE] rounded-tl-xl" />
            </div>
            <div className="flex justify-center">
              <div className="h-6 w-1/2 -translate-x-1/2 border-t-2 border-r-2 border-[#A7F3D0] rounded-tr-xl" />
            </div>
          </div>
        </div>

        {/* 모바일 세로 연결선 */}
        <div className="mx-auto h-4 w-0.5 bg-[#D1D6DB] md:hidden" aria-hidden="true" />

        {/* 2) 좌측: 행정팀 / 우측: 목양팀 2열 트리 */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
          {/* -------------------- 좌측: 행정팀 -------------------- */}
          <div className={`${showAdmin ? 'block' : 'hidden md:block'}`}>
            <div className="space-y-3 rounded-3xl border border-[#DBEAFE] bg-[#FAFBFD] p-4">
              {/* 행정팀 헤더 */}
              <div className="flex items-center justify-between gap-2 border-b border-[#E5E8EB] pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#E8F3FF] text-[#1B64DA]">
                    <Building2 className="h-4 w-4" />
                  </span>
                  <div>
                    <h4 className="text-[14.5px] font-extrabold text-[#191F28]">
                      행정팀
                    </h4>
                    <p className="text-[11px] font-medium text-[#6B7684]">
                      교역자 협의 · 부장집사 – 임원단 – 기능팀
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA]">
                  행정 축
                </span>
              </div>

              {/* Tier 1: 부장집사 (행정 전담 총괄) */}
              <div className="rounded-2xl border border-[#BFDBFE] bg-white p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                      행정 총괄
                    </span>
                    <p className="mt-1 text-[14.5px] font-extrabold text-[#191F28]">
                      {orgChart.directorDeacon.name}
                    </p>
                    <p className="text-[12px] font-semibold text-[#4E5968]">
                      {orgChart.directorDeacon.roleTitle}
                    </p>
                  </div>
                </div>
                {orgChart.directorDeacon.note && (
                  <p className="mt-1.5 text-[11.5px] text-[#6B7684] break-keep">
                    {orgChart.directorDeacon.note}
                  </p>
                )}
              </div>

              <div className="mx-auto h-3 w-0.5 bg-[#BFDBFE]" aria-hidden="true" />

              {/* Tier 2: 회장 · 임원단 */}
              <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-white p-3.5">
                <div className="flex items-center justify-between">
                  <p className="text-[12.5px] font-bold text-[#191F28]">
                    회장 · 임원단 ({executiveMembers.length}명)
                  </p>
                  <span className="text-[11px] font-medium text-[#8B95A1]">
                    회기 직책 연동
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {executiveMembers.map(({ member, roleNames, primaryColor }) => {
                    const pal = COLOR_PALETTE[primaryColor] || COLOR_PALETTE.blue;
                    const isMe = member.id === currentMember.id;
                    return (
                      <div
                        key={member.id}
                        className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-2 ${
                          isMe
                            ? 'border-[#3182F6] bg-[#F5F9FF]'
                            : 'border-[#F2F4F6] bg-[#FAFBFD]'
                        }`}
                      >
                        <MemberAvatar
                          name={member.name}
                          colorToken={member.avatarColor}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <span className="truncate text-[13px] font-bold text-[#191F28]">
                              {member.name}
                            </span>
                            {isMe && (
                              <span className="rounded bg-[#3182F6] px-1 py-0.2 text-[9.5px] font-bold text-white">
                                나
                              </span>
                            )}
                          </div>
                          <span
                            className="inline-block truncate text-[11px] font-bold"
                            style={{ color: pal.text }}
                          >
                            {roleNames.join(' · ')}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mx-auto h-3 w-0.5 bg-[#BFDBFE]" aria-hidden="true" />

              {/* Tier 3: 기능팀 (새가족팀 · 안내팀 · 체육친교팀 등) */}
              <div className="space-y-2">
                <p className="px-0.5 text-[12.5px] font-bold text-[#191F28]">
                  기능팀 ({orgChart.functionalTeams.length}개 팀)
                </p>
                <div className="space-y-2 border-l-2 border-[#BFDBFE] pl-3">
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
                        className="rounded-2xl border border-[#E5E8EB] bg-white p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: pal.bg }}
                            />
                            <h5 className="text-[13.5px] font-bold text-[#191F28]">
                              {team.name}
                            </h5>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold">
                            {lead && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#F2F4F6] px-2 py-0.5 text-[#191F28]">
                                <span className="text-[#6B7684]">팀장</span>
                                <span>{lead.name}</span>
                              </span>
                            )}
                            {subLead && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FAFBFD] px-2 py-0.5 text-[#4E5968] ring-1 ring-[#E5E8EB]">
                                <span className="text-[#8B95A1]">부팀장</span>
                                <span>{subLead.name}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        {team.description && (
                          <p className="mt-1 text-[12px] leading-snug text-[#6B7684] break-keep">
                            {team.description}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* -------------------- 우측: 목양팀 -------------------- */}
          <div className={`${showShepherding ? 'block' : 'hidden md:block'}`}>
            <div className="space-y-3 rounded-3xl border border-[#A7F3D0] bg-[#F7FDF9] p-4">
              {/* 목양팀 헤더 */}
              <div className="flex items-center justify-between gap-2 border-b border-[#D1FAE5] pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#E6F9F1] text-[#007A52]">
                    <HeartHandshake className="h-4 w-4" />
                  </span>
                  <div>
                    <h4 className="text-[14.5px] font-extrabold text-[#191F28]">
                      목양팀
                    </h4>
                    <p className="text-[11px] font-medium text-[#6B7684]">
                      교역자(목사님) 직속 · 리더(목자) – (일부) 부리더
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52] tabular-nums">
                  {orgChart.mokjangUnits.length}개 목장
                </span>
              </div>

              {/* 목장별 리더(목자) → (일부) 부리더 트리 */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                      className={`rounded-2xl border bg-white p-3 transition ${
                        isMyMokjang
                          ? 'border-[#00A870] ring-1 ring-[#00A870]/20'
                          : 'border-[#E5E8EB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13px] font-extrabold text-[#191F28]">
                            {unit.name.split(' ')[0]}
                          </span>
                          {isMyMokjang && (
                            <span className="shrink-0 rounded-full bg-[#00A870] px-1.5 py-0.5 text-[9.5px] font-bold text-white">
                              내 목장
                            </span>
                          )}
                        </div>
                        {unit.memberCount ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-[#8B95A1] tabular-nums">
                            <Users className="h-3 w-3" />
                            {unit.memberCount}명
                          </span>
                        ) : null}
                      </div>

                      {/* 리더 (목자) */}
                      <div className="mt-2 flex items-center gap-2">
                        {leader ? (
                          <>
                            <MemberAvatar
                              name={leader.name}
                              colorToken={leader.avatarColor}
                              size="xs"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-bold text-[#191F28]">
                                {leader.name}{' '}
                                <span className="text-[11px] font-semibold text-[#007A52]">
                                  리더(목자)
                                </span>
                              </p>
                            </div>
                          </>
                        ) : (
                          <span className="text-[12px] text-[#8B95A1]">리더 미지정</span>
                        )}
                      </div>

                      {/* 부리더 (부목자) — 일부 목장만 존재 */}
                      {assistants.length > 0 && (
                        <div className="mt-2 ml-2.5 space-y-1 border-l-2 border-[#A7F3D0] pl-2.5">
                          {assistants.map((asst) => (
                            <div
                              key={asst.id}
                              className="flex items-center gap-1.5 text-[12px]"
                            >
                              <MemberAvatar
                                name={asst.name}
                                colorToken={asst.avatarColor}
                                size="xs"
                              />
                              <span className="font-semibold text-[#333D4B]">
                                {asst.name}
                              </span>
                              <span className="rounded bg-[#F2F4F6] px-1.5 py-0.5 text-[10px] font-bold text-[#6B7684]">
                                부리더
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {isMyMokjang && onOpenBudgetStatusTab && (
                        <button
                          type="button"
                          onClick={onOpenBudgetStatusTab}
                          className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-xl bg-[#E6F9F1] py-1.5 text-[11.5px] font-bold text-[#007A52] transition hover:bg-[#D1FAE5]"
                        >
                          <Wallet className="h-3 w-3" />
                          <span>우리 목장 사역비 보기</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* 조직도 편집 모달 (임원/관리자 전용)                            */}
      {/* ============================================================ */}
      <TdsModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="청년부 조직도 편집"
        subtitle="교역자 · 부장집사 · 행정 기능팀 · 목양팀(리더/부리더)을 수정합니다."
        wide
      >
        <form onSubmit={handleSaveSubmit} className="space-y-4">
          {/* 교역자 & 부장집사 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3">
              <p className="text-[12px] font-bold text-[#1B64DA]">
                교역자 (목사님 · 행정/목양 총괄)
              </p>
              <input
                type="text"
                value={dPastorName}
                onChange={(e) => setDPastorName(e.target.value)}
                placeholder="성함 (예: 홍길동 목사)"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[13px] font-bold"
              />
              <input
                type="text"
                value={dPastorRole}
                onChange={(e) => setDPastorRole(e.target.value)}
                placeholder="직책 표기"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
              />
              <input
                type="text"
                value={dPastorNote}
                onChange={(e) => setDPastorNote(e.target.value)}
                placeholder="설명 (선택)"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
              />
            </div>

            <div className="space-y-2 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3">
              <p className="text-[12px] font-bold text-[#191F28]">
                부장집사 (행정팀 총괄)
              </p>
              <input
                type="text"
                value={dDeaconName}
                onChange={(e) => setDDeaconName(e.target.value)}
                placeholder="성함 (예: 김부장 집사)"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[13px] font-bold"
              />
              <input
                type="text"
                value={dDeaconRole}
                onChange={(e) => setDDeaconRole(e.target.value)}
                placeholder="직책 표기"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12.5px]"
              />
              <input
                type="text"
                value={dDeaconNote}
                onChange={(e) => setDDeaconNote(e.target.value)}
                placeholder="설명 (선택)"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px]"
              />
            </div>
          </div>

          {/* 행정팀 기능팀 편집 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-bold text-[#191F28]">
                행정팀 · 기능팀 ({dTeams.length})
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
                className="inline-flex items-center gap-1 rounded-lg bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA]"
              >
                <Plus className="h-3 w-3" />
                <span>기능팀 추가</span>
              </button>
            </div>

            <div className="space-y-2">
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
                      {snapshot.members.map((m) => (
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
                      {snapshot.members.map((m) => (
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
                    placeholder="팀 역할 설명"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px]"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* 목양팀 목장 리더/부리더 편집 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-bold text-[#191F28]">
                목양팀 · 목장 리더 / 부리더 ({dMokjangs.length})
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
                className="inline-flex items-center gap-1 rounded-lg bg-[#E6F9F1] px-2.5 py-1 text-[11.5px] font-bold text-[#007A52]"
              >
                <Plus className="h-3 w-3" />
                <span>목장 추가</span>
              </button>
            </div>

            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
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
                    {snapshot.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        목자 {m.name}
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
                    {snapshot.members.map((m) => (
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
                    aria-label="목장 삭제"
                    className="rounded-lg p-1 text-[#8B95A1] hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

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
