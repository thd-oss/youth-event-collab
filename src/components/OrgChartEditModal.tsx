import React, { useEffect, useId, useMemo, useState } from 'react';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import {
  AppSnapshot,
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
  wouldLeaveZeroTermAdmins,
} from '../utils/permissions';
import {
  isDirectorDeaconRoleName,
  isPastorRoleName,
  isPresidentRoleName,
  isSystemChurchStandingRole,
  parseMemberNamesText,
} from '../utils/orgChartDisplay';
import { createId } from '../utils/scheduleEngine';
import { ORG_VISIBILITY_TERMS } from '../constants/terminology';
import { ModalActionBar, TdsModal } from './TdsModal';
import { ResponsiveTabStrip } from './UiPrimitives';

export interface OrgChartSaveBundle {
  orgChart: OrgChartConfig;
  standingRoles: StandingRoleDef[];
  memberStandingRoles: MemberStandingRole[];
  addedMembers: Member[];
}

export type OrgEditTab = 'leadership' | 'executives' | 'teams' | 'mokjangs';

const TEAM_COLORS: ColorToken[] = [
  'blue',
  'emerald',
  'violet',
  'cyan',
  'amber',
  'orange',
  'rose',
];

interface OrgChartEditModalProps {
  open: boolean;
  initialTab: OrgEditTab;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  orgChart: OrgChartConfig;
  onSave: (bundle: OrgChartSaveBundle) => void;
  onClose: () => void;
}

/**
 * 원스톱 조직도 편집 모달 (부장·교역자 / 임원단 / 기능팀 / 목양팀).
 * - 저장 시 isLocked 등 숨김 메타데이터를 무손실 보존한다.
 * - 기능팀·목양팀 일반 명단(memberNames)은 리더십 명단과 분리해 관리한다.
 */
export const OrgChartEditModal: React.FC<OrgChartEditModalProps> = ({
  open,
  initialTab,
  snapshot,
  activeTerm,
  orgChart,
  onSave,
  onClose,
}) => {
  const idPrefix = useId();
  const orgFormId = `${idPrefix}-org-form`;

  const [editTab, setEditTab] = useState<OrgEditTab>(initialTab);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [dAddedMembers, setDAddedMembers] = useState<Member[]>([]);
  const [quickMemberName, setQuickMemberName] = useState('');

  // Tab 1: 부장집사 · 담당 교역자
  const [dPastorMemberId, setDPastorMemberId] = useState('');
  const [dPastorName, setDPastorName] = useState('');
  const [dPastorRole, setDPastorRole] = useState('');
  const [dPastorNote, setDPastorNote] = useState('');
  const [dDeaconMemberId, setDDeaconMemberId] = useState('');
  const [dDeaconName, setDDeaconName] = useState('');
  const [dDeaconRole, setDDeaconRole] = useState('');
  const [dDeaconNote, setDDeaconNote] = useState('');

  // Tab 2: 임원단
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

  useEffect(() => {
    if (!open) return;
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
  }, [open, initialTab, orgChart, snapshot.standingRoles, snapshot.memberStandingRoles, activeTerm.id]);

  const allEditableMembers = useMemo(
    () => [...snapshot.members, ...dAddedMembers],
    [snapshot.members, dAddedMembers]
  );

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
        (msr) =>
          msr.standingRoleId === standingRoleId && msr.memberId === memberId
      );
      if (exists) {
        return prev.filter((msr) => msr.id !== exists.id);
      }
      return [
        ...prev,
        {
          id: createId('msr'),
          termId: activeTerm.id,
          memberId,
          standingRoleId,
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

    const nextTermRolesBase = dStandingRoles.map((r, idx) => ({
      ...r,
      sortOrder: idx + 1,
      capabilities: { ...r.capabilities },
    }));
    const presidentRoleInDraft = nextTermRolesBase.find(
      (r) => !isSystemChurchStandingRole(r) && isPresidentRoleName(r.name)
    );
    const nextTermRoles = presidentRoleInDraft
      ? nextTermRolesBase.map((r) => ({
          ...r,
          capabilities: {
            ...r.capabilities,
            isPrimaryTfContact: r.id === presidentRoleInDraft.id,
          },
        }))
      : nextTermRolesBase;

    const syncedTermMsr = dMemberStandingRoles.filter((msr) =>
      validRoleIds.has(msr.standingRoleId)
    );
    const syncTier0RoleAssignment = (
      matchFn: (name: string) => boolean,
      memberId: string,
      prevMemberId?: string
    ) => {
      if (memberId === (prevMemberId || '')) return;
      const targetRole = nextTermRoles.find((r) => matchFn(r.name));
      if (!targetRole) return;
      for (let i = syncedTermMsr.length - 1; i >= 0; i -= 1) {
        if (syncedTermMsr[i].standingRoleId === targetRole.id) {
          syncedTermMsr.splice(i, 1);
        }
      }
      if (memberId) {
        syncedTermMsr.push({
          id: createId('msr'),
          termId: activeTerm.id,
          memberId,
          standingRoleId: targetRole.id,
        });
      }
    };
    syncTier0RoleAssignment(
      (name) => isPastorRoleName(name, orgChart),
      dPastorMemberId,
      orgChart.pastor.memberId
    );
    syncTier0RoleAssignment(
      (name) => isDirectorDeaconRoleName(name, orgChart),
      dDeaconMemberId,
      orgChart.directorDeacon.memberId
    );

    const nextStandingRoles = [...otherTermRoles, ...nextTermRoles];
    const nextMemberStandingRoles = [...otherTermMsr, ...syncedTermMsr];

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

    onSave({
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
    onClose();
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="조직도 편집"
      contextMeta={
        <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary">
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
              className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
            >
              조직도 저장
            </button>
          }
        />
      }
    >
      <form id={orgFormId} onSubmit={handleSaveSubmit} className="space-y-t4">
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
        <div className="flex flex-wrap items-center gap-t2 rounded-2xl border border-line bg-surface-subtle px-3 py-2">
          <UserPlus
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-brand-primary"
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
            className="min-w-0 flex-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-brand-primary"
          />
          <button
            type="button"
            onClick={handleQuickAddMember}
            className="shrink-0 whitespace-nowrap rounded-lg bg-ink-primary px-3 py-1.5 text-[11.5px] font-bold text-white"
          >
            + 등록
          </button>
          {dAddedMembers.length > 0 && (
            <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-semibold text-[#007A52] tabular-nums">
              +{dAddedMembers.length}명
            </span>
          )}
        </div>

        {/* Tab 1: 부장집사 · 담당 교역자 */}
        {editTab === 'leadership' && (
          <div className="grid grid-cols-1 gap-t3 @min-[480px]:grid-cols-2">
            <div className="min-w-0 space-y-t2 rounded-2xl border border-brand-border bg-[#F8FBFF] p-t3">
              <div className="flex items-center justify-between gap-t2">
                <span className="text-[13px] font-extrabold text-ink-primary">
                  부장집사
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-brand-primary ring-1 ring-brand-border">
                  행정 총괄
                </span>
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-deacon-role`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-muted"
                >
                  직함
                </label>
                <input
                  id={`${idPrefix}-deacon-role`}
                  type="text"
                  value={dDeaconRole}
                  onChange={(e) => setDDeaconRole(e.target.value)}
                  placeholder="부장집사"
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px] font-bold"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-deacon-name`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-muted"
                >
                  이름
                </label>
                <input
                  id={`${idPrefix}-deacon-name`}
                  type="text"
                  value={dDeaconName}
                  onChange={(e) => setDDeaconName(e.target.value)}
                  placeholder="예: 김부장 집사"
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px]"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-deacon-member`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-muted"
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
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px]"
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
                className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12px]"
              />
            </div>

            <div className="min-w-0 space-y-t2 rounded-2xl border-2 border-brand-border bg-brand-soft p-t3">
              <div className="flex items-center justify-between gap-t2">
                <span className="text-[13px] font-extrabold text-brand-primary">
                  담당 교역자
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-primary px-1.5 py-0.5 text-[10px] font-bold text-white">
                  행정·목양 총괄
                </span>
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-pastor-role`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-secondary"
                >
                  직함
                </label>
                <input
                  id={`${idPrefix}-pastor-role`}
                  type="text"
                  value={dPastorRole}
                  onChange={(e) => setDPastorRole(e.target.value)}
                  placeholder="담당 교역자"
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px] font-bold"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-pastor-name`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-secondary"
                >
                  이름
                </label>
                <input
                  id={`${idPrefix}-pastor-name`}
                  type="text"
                  value={dPastorName}
                  onChange={(e) => setDPastorName(e.target.value)}
                  placeholder="예: 홍길동 목사"
                  className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12.5px]"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-pastor-member`}
                  className="mb-t2 block text-[11px] font-semibold text-ink-secondary"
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
                  className="w-full min-w-0 rounded-xl border border-brand-border bg-white px-2.5 py-1.5 text-[12px] font-semibold"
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
                className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-1.5 text-[12px]"
              />
            </div>
          </div>
        )}

        {/* Tab 2: 회장 · 임원단 */}
        {editTab === 'executives' && (
          <div className="space-y-t3">
            <div className="flex items-center gap-t2">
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
                className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[12.5px]"
              />
              <button
                type="button"
                onClick={handleAddStandingRole}
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-2 text-[12px] font-bold text-brand-primary"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>직책 추가</span>
              </button>
            </div>

            <div className="scrollable-panel max-h-72 space-y-t3 overflow-y-auto pr-1">
              {dStandingRoles.map((role, idx) => {
                const assignedIds = new Set(
                  dMemberStandingRoles
                    .filter((msr) => msr.standingRoleId === role.id)
                    .map((msr) => msr.memberId)
                );
                return (
                  <div
                    key={role.id}
                    className="space-y-t2 rounded-2xl border border-line bg-surface-subtle p-t3"
                  >
                    <div className="flex items-center justify-between gap-t2">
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
                        className="min-w-0 flex-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[13px] font-extrabold text-ink-primary"
                      />
                      <div className="flex shrink-0 items-center gap-t2">
                        <span className="whitespace-nowrap text-[11px] font-semibold text-ink-muted tabular-nums">
                          {assignedIds.size}명
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteStandingRole(role.id)}
                          aria-label={`${role.name} 직책 삭제`}
                          className="ui-target-btn rounded-lg p-1 text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-t1">
                      {allEditableMembers.map((m) => {
                        const active = assignedIds.has(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleExecRoleMember(role.id, m.id)}
                            className={`whitespace-nowrap rounded-lg px-2 py-1 text-[11.5px] font-semibold transition ${
                              active
                                ? 'bg-brand-primary text-white'
                                : 'bg-white text-ink-secondary ring-1 ring-line hover:bg-surface-canvas'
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

        {/* Tab 3: 행정 기능팀 */}
        {editTab === 'teams' && (
          <div className="space-y-t3">
            <div className="flex items-center justify-between gap-t2">
              <span className="text-[12.5px] font-bold text-ink-primary tabular-nums">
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
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[11.5px] font-bold text-brand-primary"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>기능팀 추가</span>
              </button>
            </div>

            <div className="scrollable-panel max-h-72 space-y-t2 overflow-y-auto pr-1">
              {dTeams.map((team, idx) => (
                <div
                  key={team.id}
                  className="space-y-t2 rounded-2xl border border-line bg-surface-subtle p-t3"
                >
                  <div className="grid grid-cols-1 gap-t2 @min-[440px]:grid-cols-2 @min-[600px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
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
                      className="w-full min-w-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[13px] font-bold @min-[440px]:col-span-2 @min-[600px]:col-span-1"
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
                      className="w-full min-w-0 rounded-xl border border-line bg-white px-2 py-1.5 text-[12px] font-semibold"
                    >
                      <option value="">팀장 미지정</option>
                      {allEditableMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          팀장 {m.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex min-w-0 items-center gap-t2 @min-[600px]:contents">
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
                        className="w-full min-w-0 flex-1 rounded-xl border border-line bg-white px-2 py-1.5 text-[12px] font-semibold"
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
                        className="ui-target-btn shrink-0 rounded-lg p-1.5 text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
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
                    className="w-full min-w-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px]"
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
                    className="w-full min-w-0 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[12px]"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 4: 목양팀(목장) */}
        {editTab === 'mokjangs' && (
          <div className="space-y-t3">
            <div className="flex flex-wrap items-center justify-between gap-t2">
              <span className="text-[12.5px] font-bold text-ink-primary tabular-nums">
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
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-[#E6F9F1] px-3 py-1.5 text-[11.5px] font-bold text-[#007A52]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>목장 추가</span>
              </button>
            </div>

            <div className="scrollable-panel max-h-72 space-y-t2 overflow-y-auto pr-1">
              {dMokjangs.map((unit, idx) => (
                <div
                  key={unit.id}
                  className="space-y-t2 rounded-xl border border-line bg-surface-subtle p-t3"
                >
                  <div className="grid grid-cols-1 gap-t2 @min-[440px]:grid-cols-2 @min-[620px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto]">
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
                      className="w-full min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-[12.5px] font-bold @min-[440px]:col-span-2 @min-[620px]:col-span-1"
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
                      className="w-full min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-[12px] font-semibold"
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
                      className="w-full min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-[12px]"
                    >
                      <option value="">부리더 없음</option>
                      {allEditableMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          부리더 {m.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-t2 @min-[440px]:col-span-2 @min-[620px]:contents">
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
                        className="w-full min-w-0 flex-1 rounded-lg border border-line bg-white px-2 py-1 text-center text-[12px] tabular-nums @min-[620px]:flex-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDMokjangs((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="목장 삭제"
                        className="ui-target-btn shrink-0 rounded-lg p-1 text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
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
                    className="w-full min-w-0 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px]"
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </form>
    </TdsModal>
  );
};

interface OrgChartVisibilityConfirmModalProps {
  mode: 'lock' | 'unlock' | null;
  onConfirm: () => void;
  onClose: () => void;
}

export const OrgChartVisibilityConfirmModal: React.FC<
  OrgChartVisibilityConfirmModalProps
> = ({ mode, onConfirm, onClose }) => (
  <TdsModal
    open={mode !== null}
    onClose={onClose}
    title={
      mode === 'lock'
        ? ORG_VISIBILITY_TERMS.modalHideTitle
        : ORG_VISIBILITY_TERMS.modalUnhideTitle
    }
    footer={
      <ModalActionBar
        secondary={
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 items-center justify-center rounded-xl bg-surface-canvas px-4 text-[14px] font-bold text-ink-secondary transition hover:bg-line"
          >
            취소
          </button>
        }
        primary={
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-brand-primary px-4 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover active:scale-[0.98]"
          >
            {mode === 'lock'
              ? ORG_VISIBILITY_TERMS.modalHideConfirm
              : ORG_VISIBILITY_TERMS.modalUnhideConfirm}
          </button>
        }
      />
    }
  >
    <p className="text-[14px] leading-relaxed text-ink-secondary">
      {mode === 'lock'
        ? ORG_VISIBILITY_TERMS.modalHideBody
        : ORG_VISIBILITY_TERMS.modalUnhideBody}
    </p>
  </TdsModal>
);
