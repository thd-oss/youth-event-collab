import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  CalendarRange,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Square,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  COLOR_TOKENS,
  ColorToken,
  DriveQuotaInfo,
  EventTemplate,
  FiscalTerm,
  Member,
  PhaseDef,
  StandingRoleDef,
  TemplateTaskDef,
  TfRoleDef,
} from '../types/domain';
import { formatFileSize } from '../utils/fileFormatters';
import { createId } from '../utils/scheduleEngine';
import { formatRelativeOffset } from '../utils/temporalBridge';
import { removeMembersFromSnapshot } from '../utils/rotationEngine';
import {
  buildMasterSheetTables,
  downloadMasterWorkbookFile,
  DRIVE_HIERARCHY_SECTIONS,
  MASTER_SHEET_TABS,
} from '../utils/sheetsSyncEngine';
import { ROLE_TERMS } from '../constants/terminology';
import { TdsModal } from '../components/TdsModal';
import { UnifiedApiSettingsCard } from '../components/UnifiedApiSettingsCard';
import { useUnifiedApiConfig } from '../utils/unifiedApiConfig';
import {
  ColorTokenPicker,
  MemberAvatar,
  RolePill,
  TdsSwitch,
} from '../components/UiPrimitives';

interface TermStudioViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMemberId: string;
  canManageTerm: boolean;
  driveQuota: DriveQuotaInfo | null;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onCreateNewTerm: (params: {
    name: string;
    startDate: string;
    endDate: string;
    advisoryTfCount: number;
    cloneFromTermId?: string;
  }) => void;
  onSwitchTerm: (termId: string) => void;
  onSyncMasterSheet: (direction: 'push' | 'pull') => Promise<void>;
  onOpenOrgChart?: () => void;
  onToast: (message: string) => void;
}

type StudioSection = 'standing' | 'tf_template' | 'members' | 'term';
type TemplateSubFilter = 'all' | 'tf_roles' | 'phases' | 'templates';

export const TermStudioView: React.FC<TermStudioViewProps> = ({
  snapshot,
  activeTerm,
  currentMemberId,
  canManageTerm,
  driveQuota,
  onUpdateSnapshot,
  onCreateNewTerm,
  onSwitchTerm,
  onSyncMasterSheet,
  onOpenOrgChart,
  onToast,
}) => {
  const [section, setSection] = useState<StudioSection>('standing');
  const [unifiedApi] = useUnifiedApiConfig();
  const [sheetSyncing, setSheetSyncing] = useState<'push' | 'pull' | null>(null);
  const [templateSubFilter, setTemplateSubFilter] =
    useState<TemplateSubFilter>('all');

  const masterSheetTables = useMemo(
    () => buildMasterSheetTables(snapshot, activeTerm),
    [snapshot, activeTerm]
  );

  // 새 회기 생성 모달
  const [newTermOpen, setNewTermOpen] = useState(false);
  const [ntName, setNtName] = useState('');
  const [ntStart, setNtStart] = useState('2028-01-01');
  const [ntEnd, setNtEnd] = useState('2028-12-31');
  const [ntAdvisory, setNtAdvisory] = useState(2);
  const [ntCloneId, setNtCloneId] = useState<string>(activeTerm.id);

  // 임원 직책 추가/편집 모달
  const [editingSr, setEditingSr] = useState<StandingRoleDef | null>(null);
  const [srModalOpen, setSrModalOpen] = useState(false);

  // TF 역할 추가/편집 모달
  const [editingTfRole, setEditingTfRole] = useState<TfRoleDef | null>(null);
  const [tfRoleModalOpen, setTfRoleModalOpen] = useState(false);

  // 단계 추가 입력
  const [newPhaseName, setNewPhaseName] = useState('');
  const [newPhaseColor, setNewPhaseColor] = useState<ColorToken>('blue');

  // 템플릿 선택 & 항목 추가
  const termTemplates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    termTemplates[0]?.id || ''
  );
  const [newTplName, setNewTplName] = useState('');

  // 멤버·초대코드 입력 및 편집·안전 삭제 모달
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newInviteCode, setNewInviteCode] = useState('');
  const [newInviteLabel, setNewInviteLabel] = useState('');
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);
  const [deleteConfirmMembers, setDeleteConfirmMembers] = useState<Member[]>([]);

  const standingRoles = useMemo(
    () =>
      snapshot.standingRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.standingRoles, activeTerm.id]
  );

  const tfRoles = useMemo(
    () =>
      snapshot.tfRoles
        .filter((r) => r.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.tfRoles, activeTerm.id]
  );

  const phases = useMemo(
    () =>
      snapshot.phases
        .filter((p) => p.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.phases, activeTerm.id]
  );

  const activeTemplate =
    termTemplates.find((t) => t.id === selectedTemplateId) || termTemplates[0] || null;

  if (!canManageTerm) {
    return (
      <section className="rounded-3xl border border-[#E5E8EB] bg-white px-6 py-10 text-center">
        <Shield className="mx-auto h-8 w-8 text-[#8B95A1]" />
        <h2 className="mt-3 break-keep text-[17px] font-bold text-[#191F28]">
          회기 설정 편집 권한이 필요합니다
        </h2>
        <p className="mx-auto mt-1.5 max-w-md break-keep text-[13px] leading-relaxed text-[#6B7684]">
          현재 회기에서 구조 편집 권한이 있는 임원 직책만 조직, 임원, 업무 단계와 플레이북을 수정할 수 있습니다.
        </p>
      </section>
    );
  }

  const openNewStandingRole = () => {
    setEditingSr({
      id: '',
      termId: activeTerm.id,
      name: '',
      description: '',
      colorToken: COLOR_TOKENS[standingRoles.length % COLOR_TOKENS.length],
      sortOrder: standingRoles.length + 1,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: false,
      },
    });
    setSrModalOpen(true);
  };

  const saveStandingRole = () => {
    if (!editingSr || !editingSr.name.trim()) return;
    onUpdateSnapshot((prev) => {
      if (editingSr.id) {
        return {
          ...prev,
          standingRoles: prev.standingRoles.map((r) =>
            r.id === editingSr.id ? { ...editingSr, name: editingSr.name.trim() } : r
          ),
        };
      }
      const created: StandingRoleDef = {
        ...editingSr,
        id: createId('sr'),
        name: editingSr.name.trim(),
      };
      return { ...prev, standingRoles: [...prev.standingRoles, created] };
    });
    setSrModalOpen(false);
    onToast('임원 직책 설정을 저장했습니다.');
  };

  const toggleMemberStandingRole = (memberId: string, standingRoleId: string) => {
    onUpdateSnapshot((prev) => {
      const exists = prev.memberStandingRoles.find(
        (msr) =>
          msr.termId === activeTerm.id &&
          msr.memberId === memberId &&
          msr.standingRoleId === standingRoleId
      );
      if (exists) {
        return {
          ...prev,
          memberStandingRoles: prev.memberStandingRoles.filter(
            (msr) => msr.id !== exists.id
          ),
        };
      }
      return {
        ...prev,
        memberStandingRoles: [
          ...prev.memberStandingRoles,
          {
            id: createId('msr'),
            termId: activeTerm.id,
            memberId,
            standingRoleId,
          },
        ],
      };
    });
  };

  const openNewTfRole = () => {
    setEditingTfRole({
      id: '',
      termId: activeTerm.id,
      name: '',
      description: '',
      colorToken: COLOR_TOKENS[tfRoles.length % COLOR_TOKENS.length],
      sortOrder: tfRoles.length + 1,
      capabilities: {
        canManageEventTasks: false,
        canSendTfReminders: false,
      },
    });
    setTfRoleModalOpen(true);
  };

  const saveTfRole = () => {
    if (!editingTfRole || !editingTfRole.name.trim()) return;
    onUpdateSnapshot((prev) => {
      if (editingTfRole.id) {
        return {
          ...prev,
          tfRoles: prev.tfRoles.map((r) =>
            r.id === editingTfRole.id
              ? { ...editingTfRole, name: editingTfRole.name.trim() }
              : r
          ),
        };
      }
      const created: TfRoleDef = {
        ...editingTfRole,
        id: createId('tfr'),
        name: editingTfRole.name.trim(),
      };
      return { ...prev, tfRoles: [...prev.tfRoles, created] };
    });
    setTfRoleModalOpen(false);
    onToast('TF 세부 역할을 저장했습니다.');
  };

  const movePhase = (phaseId: string, direction: -1 | 1) => {
    const idx = phases.findIndex((p) => p.id === phaseId);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= phases.length) return;
    const reordered = [...phases];
    const temp = reordered[idx];
    reordered[idx] = reordered[swapIdx];
    reordered[swapIdx] = temp;
    const orderMap = new Map(reordered.map((p, i) => [p.id, i + 1]));
    onUpdateSnapshot((prev) => ({
      ...prev,
      phases: prev.phases.map((p) =>
        orderMap.has(p.id) ? { ...p, sortOrder: orderMap.get(p.id)! } : p
      ),
    }));
  };

  const addTemplateTask = (template: EventTemplate) => {
    const nextTask: TemplateTaskDef = {
      id: createId('tplt'),
      phaseId: phases[0]?.id || '',
      title: '새 표준 준비 업무',
      description: '',
      ownerKind: standingRoles[0] ? 'STANDING_ROLE' : 'TF_ROLE',
      targetStandingRoleId: standingRoles[0]?.id,
      targetTfRoleId: standingRoles[0] ? undefined : tfRoles[0]?.id,
      offsetDaysFromEvent: -14,
      requiresHandoff: Boolean(standingRoles[0]),
      defaultChecklist: [],
      defaultRules: [
        {
          triggerKind: 'BEFORE_DUE',
          offsetDays: -3,
          sendTimeKst: '09:00',
          recipientMode: 'TASK_OWNER',
        },
      ],
    };
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === template.id
          ? { ...tpl, tasks: [...tpl.tasks, nextTask] }
          : tpl
      ),
    }));
  };

  const updateTemplateTask = (
    templateId: string,
    taskId: string,
    patch: Partial<TemplateTaskDef>
  ) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === templateId
          ? {
              ...tpl,
              tasks: tpl.tasks.map((t) =>
                t.id === taskId ? { ...t, ...patch } : t
              ),
            }
          : tpl
      ),
    }));
  };

  const deleteTemplateTask = (templateId: string, taskId: string) => {
    onUpdateSnapshot((prev) => ({
      ...prev,
      eventTemplates: prev.eventTemplates.map((tpl) =>
        tpl.id === templateId
          ? { ...tpl, tasks: tpl.tasks.filter((t) => t.id !== taskId) }
          : tpl
      ),
    }));
  };

  const studioTabs = [
    {
      key: 'standing' as const,
      label: ROLE_TERMS.standing,
      metric: `${standingRoles.length}개`,
      Icon: Shield,
    },
    {
      key: 'tf_template' as const,
      label: 'TF·템플릿',
      metric: `역할 ${tfRoles.length} · 단계 ${phases.length} · ${termTemplates.length}종`,
      Icon: Layers,
    },
    {
      key: 'members' as const,
      label: '멤버·초대',
      metric: `${snapshot.members.length}명`,
      Icon: KeyRound,
    },
    {
      key: 'term' as const,
      label: '회기·API·드라이브',
      metric:
        unifiedApi.geminiApiKey || unifiedApi.googleClientId
          ? 'API 연동됨'
          : `${snapshot.terms.length}개 회기`,
      Icon: CalendarRange,
    },
  ] as const;

  const templateFilterChips: Array<{
    key: TemplateSubFilter;
    label: string;
    count?: number;
  }> = [
    { key: 'all', label: '전체' },
    { key: 'tf_roles', label: 'TF 역할', count: tfRoles.length },
    { key: 'phases', label: '업무 단계', count: phases.length },
    { key: 'templates', label: '플레이북', count: termTemplates.length },
  ];

  return (
    <div className="space-y-2 md:space-y-5">
      {/* 모바일: 4등분 균등 밑줄 탭 (스크롤 없음) */}
      <nav
        aria-label="맞춤 설정 카테고리"
        className="grid grid-cols-4 border-b border-[#E5E8EB] bg-white md:hidden"
      >
        {studioTabs.map(({ key, label }) => {
          const active = section === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              aria-current={active ? 'page' : undefined}
              className={`whitespace-nowrap border-b-2 px-1 py-3 text-center text-[13px] transition ${
                active
                  ? 'border-[#191F28] font-bold text-[#191F28]'
                  : 'border-transparent font-medium text-[#8B95A1]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </nav>

      {/* 데스크톱: 회기 · 조직 구조 설정 헤더 + 4종 요약 탭 */}
      <section className="hidden space-y-4 rounded-3xl border border-[#E5E8EB] bg-white p-5 md:block">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold text-[#6B7684]">
              회기 · 조직 구조 설정
            </p>
            <h2 className="mt-0.5 break-keep text-[20px] font-extrabold tracking-tight text-[#191F28]">
              {activeTerm.name} 구조 관리
            </h2>
            <p className="mt-1 break-keep text-[13px] leading-snug text-[#6B7684]">
              임원 직책, TF·업무 템플릿, 멤버와 회기를 팀에 맞게 관리합니다.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setNtName(`${new Date().getFullYear() + 1} 회기`);
              setNtCloneId(activeTerm.id);
              setNewTermOpen(true);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#191F28] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>새 회기 만들기</span>
          </button>
        </div>

        {/* 4개 설정 카테고리 요약 탭 */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-[#F2F4F6] pt-4 lg:grid-cols-4">
          {studioTabs.map(({ key, label, metric, Icon }) => {
            const active = section === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSection(key)}
                aria-pressed={active}
                className={`flex min-w-0 flex-col rounded-2xl border px-3.5 py-3 text-left transition ${
                  active
                    ? 'border-[#3182F6] bg-[#F4F8FF]'
                    : 'border-[#E5E8EB] bg-white hover:border-[#D1D6DB] hover:bg-[#F9FAFB]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#3182F6]' : 'text-[#8B95A1]'
                    }`}
                  />
                  <span
                    className={`truncate whitespace-nowrap text-[11px] font-bold tabular-nums ${
                      active ? 'text-[#1B64DA]' : 'text-[#8B95A1]'
                    }`}
                  >
                    {metric}
                  </span>
                </div>
                <span
                  className={`mt-2 w-full truncate whitespace-nowrap text-[13.5px] font-bold tracking-tight ${
                    active ? 'text-[#1B64DA]' : 'text-[#191F28]'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 1. 임원 직책 & 권한 + 멤버 매핑 */}
      {section === 'standing' && (
        <section className="space-y-3 bg-white px-4 py-4 md:space-y-4 md:bg-transparent md:p-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="break-keep text-[15.5px] font-bold text-[#191F28] md:text-[16px]">
              {ROLE_TERMS.standingPosition} 목록 ({standingRoles.length}개)
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {onOpenOrgChart && (
                <button
                  type="button"
                  onClick={onOpenOrgChart}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#DBEAFE] bg-[#F5F9FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#E8F3FF]"
                >
                  <span>조직도 보기·편집</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={openNewStandingRole}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] md:rounded-2xl md:px-3.5 md:py-2 md:text-[13px]"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>{ROLE_TERMS.standing} 추가</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-2 md:gap-3.5 md:divide-y-0">
            {standingRoles.map((role) => {
              const assignedMembers = snapshot.memberStandingRoles
                .filter(
                  (msr) =>
                    msr.termId === activeTerm.id && msr.standingRoleId === role.id
                )
                .map((msr) =>
                  snapshot.members.find((m) => m.id === msr.memberId)
                )
                .filter((m): m is Member => Boolean(m));

              const capLabels = [
                role.capabilities.canManageTerm && '구조 편집',
                role.capabilities.canManageAllEvents && '전 행사 관리',
                role.capabilities.canReceiveHandoff && '지원 요청 수신',
                role.capabilities.canSendReminders && '전역 알림 발송',
              ].filter((x): x is string => Boolean(x));

              return (
                <article
                  key={role.id}
                  className="min-w-0 py-4 first:pt-1 last:pb-0 md:rounded-3xl md:border md:border-[#E5E8EB] md:bg-white md:p-5 md:first:pt-5 md:last:pb-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <RolePill
                        label={role.name}
                        colorToken={role.colorToken}
                        size="sm"
                        prefixDot
                      />
                      <p className="mt-2 break-keep text-[13px] leading-relaxed text-[#4E5968]">
                        {role.description || '설명이 입력되지 않았습니다.'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSr(role);
                          setSrModalOpen(true);
                        }}
                        className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                      >
                        편집
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSnapshot((prev) => ({
                            ...prev,
                            standingRoles: prev.standingRoles.filter(
                              (r) => r.id !== role.id
                            ),
                            memberStandingRoles: prev.memberStandingRoles.filter(
                              (msr) => msr.standingRoleId !== role.id
                            ),
                          }));
                          onToast(`"${role.name}" 임원 직책을 삭제했습니다.`);
                        }}
                        aria-label={`${role.name} 삭제`}
                        className="rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* 권한 요약 태그 */}
                  {capLabels.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {capLabels.map((label) => (
                        <span
                          key={label}
                          className="whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-[#F9FAFB] px-2 py-0.5 text-[11px] font-medium text-[#4E5968]"
                        >
                          {label}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 이 직책에 배정된 멤버 토글 */}
                  <div className="mt-4 border-t border-[#F2F4F6] pt-3">
                    <p className="mb-2 text-[11.5px] font-semibold text-[#8B95A1]">
                      담당 멤버 ({assignedMembers.length}명)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.members.map((mem) => {
                        const active = assignedMembers.some((m) => m.id === mem.id);
                        return (
                          <button
                            key={mem.id}
                            type="button"
                            onClick={() => toggleMemberStandingRole(mem.id, role.id)}
                            className={`inline-flex min-h-[30px] items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold transition ${
                              active
                                ? 'bg-[#191F28] text-white'
                                : 'bg-[#F2F4F6] text-[#6B7684] hover:bg-[#E5E8EB]'
                            }`}
                          >
                            {mem.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. TF 역할 · 업무 단계 · 행사 플레이북 통합 템플릿 */}
      {section === 'tf_template' && (
        <div className="space-y-2 md:space-y-5">
          {/* 하위 영역 빠른 필터 칩 */}
          <div
            role="tablist"
            aria-label="TF·템플릿 항목 필터"
            className="flex items-center gap-1.5 overflow-x-auto bg-white px-4 py-2.5 no-scrollbar md:rounded-2xl md:border md:border-[#E5E8EB] md:px-4 md:py-2.5"
          >
            {templateFilterChips.map((chip) => {
              const active = templateSubFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTemplateSubFilter(chip.key)}
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-[12.5px] font-bold transition ${
                    active
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  <span>{chip.label}</span>
                  {chip.count !== undefined && (
                    <span
                      className={`tabular-nums ${
                        active ? 'text-white/80' : 'text-[#8B95A1]'
                      }`}
                    >
                      {chip.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 2-1. TF 세부 역할 편집 */}
          {(templateSubFilter === 'all' || templateSubFilter === 'tf_roles') && (
            <section className="space-y-3 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="break-keep text-[15.5px] font-bold text-[#191F28] md:text-[16px]">
                    행사별 TF 세부 역할 ({tfRoles.length}개)
                  </h3>
                  <p className="mt-0.5 break-keep text-[12.5px] text-[#6B7684]">
                    행사 TF를 구성할 때 배정할 수 있는 세부 역할과 권한입니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewTfRole}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] md:rounded-2xl md:px-3.5 md:py-2 md:text-[13px]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>TF 역할 추가</span>
                </button>
              </div>

              <div className="divide-y divide-[#F2F4F6] md:grid md:grid-cols-2 md:gap-3 md:divide-y-0 lg:grid-cols-3">
                {tfRoles.map((role) => {
                  const capLabels = [
                    role.capabilities.canManageEventTasks && '행사 일정 편집',
                    role.capabilities.canSendTfReminders && 'TF 알림 발송',
                  ].filter((x): x is string => Boolean(x));

                  return (
                    <article
                      key={role.id}
                      className="flex min-w-0 flex-col justify-between py-4 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#F2F4F6] md:bg-[#FAFBFD] md:p-4 md:first:pt-4 md:last:pb-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <RolePill
                            label={role.name}
                            colorToken={role.colorToken}
                            size="sm"
                            prefixDot
                          />
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTfRole(role);
                                setTfRoleModalOpen(true);
                              }}
                              className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                            >
                              편집
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSnapshot((prev) => ({
                                  ...prev,
                                  tfRoles: prev.tfRoles.filter((r) => r.id !== role.id),
                                }))
                              }
                              aria-label={`${role.name} 삭제`}
                              className="rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <p className="mt-2.5 break-keep text-[13px] leading-relaxed text-[#6B7684]">
                          {role.description || '설명이 입력되지 않았습니다.'}
                        </p>
                      </div>

                      {capLabels.length > 0 && (
                        <div className="mt-3.5 flex flex-wrap gap-1.5 border-t border-[#E5E8EB]/60 pt-3">
                          {capLabels.map((label) => (
                            <span
                              key={label}
                              className="whitespace-nowrap rounded-lg border border-[#E5E8EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4E5968]"
                            >
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* 2-2. 업무 단계(Phase) 편집 */}
          {(templateSubFilter === 'all' || templateSubFilter === 'phases') && (
            <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
          <div>
            <h3 className="break-keep text-[16px] font-bold text-[#191F28]">
              업무 단계 순서 및 명칭 ({phases.length}단계)
            </h3>
            <p className="mt-0.5 break-keep text-[12.5px] text-[#6B7684]">
              행사 준비 업무를 묶어 보여주는 기본 단계 순서입니다.
            </p>
          </div>

          <div className="divide-y divide-[#F2F4F6] overflow-hidden md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white">
            {phases.map((phase, idx) => {
              const pal = COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;
              return (
                <div
                  key={phase.id}
                  className="flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4"
                >
                  <span className="w-5 shrink-0 text-center text-[12px] font-bold tabular-nums text-[#8B95A1]">
                    {idx + 1}
                  </span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: pal.dot }}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label={`${idx + 1}번째 단계 이름`}
                    value={phase.name}
                    onChange={(e) =>
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        phases: prev.phases.map((p) =>
                          p.id === phase.id ? { ...p, name: e.target.value } : p
                        ),
                      }))
                    }
                    className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-3 py-1.5 text-[13.5px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                  />

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => movePhase(phase.id, -1)}
                      aria-label="위로 이동"
                      className="rounded-lg border border-[#E5E8EB] bg-white p-1.5 text-[#4E5968] transition hover:bg-[#F9FAFB] disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === phases.length - 1}
                      onClick={() => movePhase(phase.id, 1)}
                      aria-label="아래로 이동"
                      className="rounded-lg border border-[#E5E8EB] bg-white p-1.5 text-[#4E5968] transition hover:bg-[#F9FAFB] disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={phases.length <= 1}
                      onClick={() =>
                        onUpdateSnapshot((prev) => ({
                          ...prev,
                          phases: prev.phases.filter((p) => p.id !== phase.id),
                        }))
                      }
                      aria-label="단계 삭제"
                      className="rounded-lg p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-3 border-t border-[#F2F4F6] pt-4">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newPhaseName}
                onChange={(e) => setNewPhaseName(e.target.value)}
                placeholder="새 단계 이름 (예: 사전 답사)"
                className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newPhaseName.trim()) return;
                  const nextPhase: PhaseDef = {
                    id: createId('ph'),
                    termId: activeTerm.id,
                    name: newPhaseName.trim(),
                    colorToken: newPhaseColor,
                    sortOrder: phases.length + 1,
                  };
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    phases: [...prev.phases, nextPhase],
                  }));
                  setNewPhaseName('');
                  onToast('새 업무 단계를 추가했습니다.');
                }}
                className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                단계 추가
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[12px] font-semibold text-[#6B7684]">
                단계 색상
              </span>
              <ColorTokenPicker value={newPhaseColor} onChange={setNewPhaseColor} />
            </div>
          </div>
        </section>
          )}

          {/* 2-3. 행사 플레이북 템플릿 빌더 */}
          {(templateSubFilter === 'all' || templateSubFilter === 'templates') && (
            <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                  <h3 className="break-keep text-[15.5px] font-bold text-[#191F28] md:text-[16px]">
                    행사 플레이북 ({termTemplates.length}종)
                  </h3>
                  <p className="mt-0.5 break-keep text-[12.5px] leading-relaxed text-[#6B7684]">
                    새 행사 생성 시 D-Day 기준으로 자동 등록될 표준 업무와 담당 역할입니다.
                  </p>
                </div>

                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <input
                    type="text"
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    placeholder="새 플레이북 이름"
                    className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none sm:w-44"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newTplName.trim()) return;
                      const created: EventTemplate = {
                        id: createId('tpl'),
                        termId: activeTerm.id,
                        name: newTplName.trim(),
                        description: '사용자 정의 행사 준비 플레이북',
                        colorToken: 'blue',
                        tasks: [],
                      };
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        eventTemplates: [...prev.eventTemplates, created],
                      }));
                      setSelectedTemplateId(created.id);
                      setNewTplName('');
                      onToast('새 플레이북 템플릿을 만들었습니다.');
                    }}
                    className="shrink-0 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
                  >
                    추가
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#F2F4F6] pb-3 no-scrollbar sm:flex-wrap sm:overflow-visible">
                {termTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedTemplateId(tpl.id)}
                    className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-left text-[12.5px] font-bold transition md:rounded-2xl md:px-3.5 md:py-1.5 md:text-[13px] ${
                      activeTemplate?.id === tpl.id
                        ? 'border-[#191F28] bg-[#191F28] text-white'
                        : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#D1D6DB]'
                    }`}
                  >
                    <span>
                      {tpl.name}{' '}
                      <span className="tabular-nums opacity-75">({tpl.tasks.length})</span>
                    </span>
                  </button>
                ))}
              </div>

              {activeTemplate && (
                <div className="space-y-3.5">
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h4 className="break-keep text-[14.5px] font-bold text-[#191F28]">
                        {activeTemplate.name}
                      </h4>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] font-medium text-[#6B7684]">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="h-2 w-2 rounded-full bg-[#3182F6]" />
                          임원 협업 요청
                        </span>
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <span className="h-2 w-2 rounded-full bg-[#B0B8C1]" />
                          TF 내부 실행
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => addTemplateTask(activeTemplate)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-3 py-1.5 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#D6E8FF]"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>표준 업무 추가</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSnapshot((prev) => ({
                            ...prev,
                            eventTemplates: prev.eventTemplates.filter(
                              (t) => t.id !== activeTemplate.id
                            ),
                          }))
                        }
                        className="whitespace-nowrap rounded-xl bg-[#F2F4F6] px-3 py-1.5 text-[12.5px] font-bold text-[#4E5968] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                      >
                        삭제
                      </button>
                    </div>
                  </div>

                  {/* 깔끔한 정렬형 D-Day 플레이북 리스트 */}
                  {activeTemplate.tasks.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[#D1D6DB] bg-[#F9FAFB] px-4 py-8 text-center">
                      <p className="text-[13px] font-semibold text-[#6B7684]">
                        등록된 표준 업무가 없습니다. 상단의 &ldquo;표준 업무 추가&rdquo; 버튼으로 첫 항목을 만들어 보세요.
                      </p>
                    </div>
                  ) : (
                    <div className="border-t border-[#F2F4F6] md:overflow-hidden md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-white">
                  {/* 데스크톱 컬럼 헤더 */}
                  <div className="hidden border-b border-[#E5E8EB] bg-[#F9FAFB] px-4 py-2 text-[11.5px] font-semibold text-[#6B7684] lg:grid lg:grid-cols-[136px_118px_minmax(0,1fr)_104px_122px_32px] lg:items-center lg:gap-2.5">
                    <span>D-Day (일)</span>
                    <span>업무 단계</span>
                    <span>표준 업무명</span>
                    <span>구분</span>
                    <span>담당 역할</span>
                    <span className="sr-only">삭제</span>
                  </div>

                  <div className="divide-y divide-[#F2F4F6]">
                    {[...activeTemplate.tasks]
                      .sort((a, b) => a.offsetDaysFromEvent - b.offsetDaysFromEvent)
                      .map((t) => {
                        const isStanding = t.ownerKind === 'STANDING_ROLE';
                        return (
                          <div
                            key={t.id}
                            className="flex flex-col gap-2 px-3 py-3 transition-colors hover:bg-[#FAFBFD] sm:px-3.5 lg:grid lg:grid-cols-[136px_118px_minmax(0,1fr)_104px_122px_32px] lg:items-center lg:gap-2.5 lg:px-4 lg:py-2.5"
                          >
                            {/* 모바일 1행: D-Day + 업무 단계 (데스크톱에서는 컬럼으로 평탄화) */}
                            <div className="flex items-center gap-2 lg:contents">
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={`h-2 w-2 shrink-0 rounded-full ${
                                    isStanding ? 'bg-[#3182F6]' : 'bg-[#B0B8C1]'
                                  }`}
                                />
                                <span
                                  className={`inline-flex min-w-[46px] justify-center whitespace-nowrap rounded-md px-1.5 py-1 text-[11.5px] font-bold tabular-nums ${
                                    isStanding
                                      ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                      : 'bg-[#F2F4F6] text-[#4E5968]'
                                  }`}
                                >
                                  {formatRelativeOffset(t.offsetDaysFromEvent)}
                                </span>
                                <input
                                  type="number"
                                  value={t.offsetDaysFromEvent}
                                  onChange={(e) =>
                                    updateTemplateTask(activeTemplate.id, t.id, {
                                      offsetDaysFromEvent: Number(e.target.value),
                                    })
                                  }
                                  aria-label="행사 기준 오프셋 일수"
                                  className="w-14 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1 text-right text-[12px] font-semibold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:outline-none"
                                />
                              </div>

                              <select
                                aria-label="업무 단계"
                                value={t.phaseId}
                                onChange={(e) =>
                                  updateTemplateTask(activeTemplate.id, t.id, {
                                    phaseId: e.target.value,
                                  })
                                }
                                className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#333D4B] focus:border-[#3182F6] focus:outline-none lg:w-full"
                              >
                                {phases.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {/* 표준 업무명 (모바일 전체 폭 / 데스크톱 1fr) */}
                            <input
                              type="text"
                              aria-label="표준 업무명"
                              value={t.title}
                              onChange={(e) =>
                                updateTemplateTask(activeTemplate.id, t.id, {
                                  title: e.target.value,
                                })
                              }
                              className="w-full min-w-0 rounded-lg border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 py-1.5 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                            />

                            {/* 모바일 2행: 구분 + 담당 역할 + 삭제 (데스크톱에서는 컬럼으로 평탄화) */}
                            <div className="flex items-center gap-2 lg:contents">
                              <select
                                aria-label="담당 구분"
                                value={t.ownerKind}
                                onChange={(e) => {
                                  const nextKind = e.target.value as
                                    | 'STANDING_ROLE'
                                    | 'TF_ROLE';
                                  updateTemplateTask(activeTemplate.id, t.id, {
                                    ownerKind: nextKind,
                                    targetStandingRoleId:
                                      nextKind === 'STANDING_ROLE'
                                        ? standingRoles[0]?.id
                                        : undefined,
                                    targetTfRoleId:
                                      nextKind === 'TF_ROLE'
                                        ? tfRoles[0]?.id
                                        : undefined,
                                    requiresHandoff: nextKind === 'STANDING_ROLE',
                                  });
                                }}
                                className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#333D4B] focus:border-[#3182F6] focus:outline-none lg:w-full"
                              >
                                <option value="STANDING_ROLE">임원 협업</option>
                                <option value="TF_ROLE">TF 내부</option>
                              </select>

                              {t.ownerKind === 'STANDING_ROLE' ? (
                                <select
                                  aria-label="담당 임원 직책"
                                  value={t.targetStandingRoleId || ''}
                                  onChange={(e) =>
                                    updateTemplateTask(activeTemplate.id, t.id, {
                                      targetStandingRoleId: e.target.value,
                                    })
                                  }
                                  className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:outline-none lg:w-full"
                                >
                                  {standingRoles.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <select
                                  aria-label="담당 TF 역할"
                                  value={t.targetTfRoleId || ''}
                                  onChange={(e) =>
                                    updateTemplateTask(activeTemplate.id, t.id, {
                                      targetTfRoleId: e.target.value,
                                    })
                                  }
                                  className="min-w-0 flex-1 rounded-lg border border-[#E5E8EB] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:outline-none lg:w-full"
                                >
                                  {tfRoles.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name}
                                    </option>
                                  ))}
                                </select>
                              )}

                              <button
                                type="button"
                                onClick={() => deleteTemplateTask(activeTemplate.id, t.id)}
                                aria-label="템플릿 업무 삭제"
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
          )}
        </div>
      )}

      {/* 3. 멤버 & 초대 코드 관리 */}
      {section === 'members' && (
        <div className="grid gap-2 md:gap-4 lg:grid-cols-2">
          <section className="min-w-0 space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <h3 className="break-keep text-[16px] font-bold text-[#191F28]">
              워크스페이스 초대 코드 ({snapshot.inviteCodes.length})
            </h3>
            <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
              {snapshot.inviteCodes.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#F2F4F6] md:bg-[#F9FAFB] md:px-3.5 md:py-3 md:first:pt-3 md:last:pb-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="max-w-full truncate rounded-lg border border-[#E5E8EB] bg-white px-2.5 py-0.5 text-[13.5px] font-extrabold tracking-wider text-[#1B64DA]">
                        {inv.code}
                      </code>
                      <RolePill
                        label={inv.isActive ? '활성' : '중지됨'}
                        colorToken={inv.isActive ? 'emerald' : 'slate'}
                      />
                    </div>
                    <p className="mt-1 truncate text-[12px] text-[#6B7684]">
                      {inv.label}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(inv.code);
                        onToast(`초대 코드 ${inv.code}를 복사했습니다.`);
                      }}
                      className="rounded-xl border border-[#E5E8EB] bg-white p-2 text-[#333D4B] transition hover:bg-[#F2F4F6]"
                      aria-label="초대 코드 복사"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="checkbox"
                      {...({ switch: '' } as Record<string, unknown>)}
                      checked={inv.isActive}
                      onChange={(e) =>
                        onUpdateSnapshot((prev) => ({
                          ...prev,
                          inviteCodes: prev.inviteCodes.map((c) =>
                            c.id === inv.id ? { ...c, isActive: e.target.checked } : c
                          ),
                        }))
                      }
                      aria-label="초대 코드 활성화 토글"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-[#F2F4F6] pt-3.5 sm:grid-cols-2">
              <input
                type="text"
                value={newInviteCode}
                onChange={(e) => setNewInviteCode(e.target.value.toUpperCase())}
                placeholder="새 코드 (예: LEADER2028)"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-bold uppercase text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <input
                type="text"
                value={newInviteLabel}
                onChange={(e) => setNewInviteLabel(e.target.value)}
                placeholder="용도 메모"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newInviteCode.trim()) return;
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    inviteCodes: [
                      ...prev.inviteCodes,
                      {
                        id: createId('inv'),
                        workspaceId: prev.workspace.id,
                        code: newInviteCode.trim().toUpperCase(),
                        label: newInviteLabel.trim() || '리더십 초대 코드',
                        isActive: true,
                        createdAt: new Date().toISOString(),
                      },
                    ],
                  }));
                  setNewInviteCode('');
                  setNewInviteLabel('');
                  onToast('새 초대 코드를 발급했습니다.');
                }}
                className="rounded-xl bg-[#3182F6] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA] sm:col-span-2"
              >
                초대 코드 발급
              </button>
            </div>
          </section>

          <section className="min-w-0 space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="break-keep text-[16px] font-bold text-[#191F28]">
                등록된 리더십 ({snapshot.members.length}명)
              </h3>
              <div className="flex items-center gap-1.5">
                {bulkSelectMode ? (
                  <>
                    <button
                      type="button"
                      disabled={selectedDeleteIds.length === 0}
                      onClick={() => {
                        const targets = snapshot.members.filter((m) =>
                          selectedDeleteIds.includes(m.id)
                        );
                        if (targets.length > 0) {
                          setDeleteConfirmMembers(targets);
                        }
                      }}
                      className="rounded-xl bg-[#FFEBEE] px-2.5 py-1.5 text-[12px] font-bold text-[#C81E2B] transition hover:bg-[#FFD7DC] disabled:opacity-40"
                    >
                      선택 삭제 ({selectedDeleteIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkSelectMode(false);
                        setSelectedDeleteIds([]);
                      }}
                      className="rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                    >
                      취소
                    </button>
                  </>
                ) : (
                  snapshot.members.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkSelectMode(true);
                        setSelectedDeleteIds([]);
                      }}
                      className="rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-bold text-[#4E5968] transition hover:bg-[#E5E8EB]"
                    >
                      선택 정리
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="max-h-[340px] divide-y divide-[#F2F4F6] overflow-y-auto pr-1 md:space-y-2 md:divide-y-0">
              {snapshot.members.map((m) => {
                const isSelf = m.id === currentMemberId;
                const canDelete = !isSelf && snapshot.members.length > 1;
                const isChecked = selectedDeleteIds.includes(m.id);
                const roleCount = snapshot.memberStandingRoles.filter(
                  (r) => r.termId === activeTerm.id && r.memberId === m.id
                ).length;
                const activeTermEventIds = new Set(
                  snapshot.events
                    .filter((e) => e.termId === activeTerm.id)
                    .map((e) => e.id)
                );
                const tfCount = snapshot.tfAssignments.filter(
                  (a) => a.memberId === m.id && activeTermEventIds.has(a.eventId)
                ).length;

                return (
                  <div
                    key={m.id}
                    className="flex items-center gap-2.5 py-2.5 first:pt-1 last:pb-0 md:rounded-2xl md:bg-[#F9FAFB] md:px-3.5 md:py-2.5 md:first:pt-2.5 md:last:pb-2.5"
                  >
                    {bulkSelectMode && (
                      <button
                        type="button"
                        disabled={!canDelete}
                        onClick={() =>
                          setSelectedDeleteIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id]
                          )
                        }
                        aria-label={`${m.name} 삭제 선택`}
                        className="shrink-0 text-[#4E5968] disabled:opacity-30"
                      >
                        {isChecked ? (
                          <CheckSquare className="h-4 w-4 text-[#C81E2B]" />
                        ) : (
                          <Square className="h-4 w-4 text-[#B0B8C1]" />
                        )}
                      </button>
                    )}

                    <MemberAvatar name={m.name} colorToken={m.avatarColor} size="xs" />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-[13px] font-bold text-[#191F28]">
                          {m.name}
                        </p>
                        {isSelf && (
                          <span className="rounded-md bg-[#E8F3FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                            현재 계정
                          </span>
                        )}
                        {roleCount > 0 && (
                          <span className="rounded-md bg-[#F3E8FF] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#6D28D9]">
                            {ROLE_TERMS.standing}
                          </span>
                        )}
                        {tfCount > 0 && (
                          <span className="rounded-md bg-[#EEF2F6] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4E5968] tabular-nums">
                            TF {tfCount}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11.5px] text-[#6B7684]">{m.email}</p>
                    </div>

                    {!bulkSelectMode && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMember({ ...m });
                            setMemberModalOpen(true);
                          }}
                          aria-label={`${m.name} 정보 편집`}
                          className="rounded-xl p-1.5 text-[#6B7684] transition hover:bg-[#E5E8EB] hover:text-[#191F28]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canDelete}
                          title={
                            isSelf
                              ? '현재 시점 계정은 삭제할 수 없습니다.'
                              : `${m.name} 삭제`
                          }
                          onClick={() => setDeleteConfirmMembers([m])}
                          aria-label={`${m.name} 삭제`}
                          className="rounded-xl p-1.5 text-[#8B95A1] transition hover:bg-[#FFEBEE] hover:text-[#C81E2B] disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-[#F2F4F6] pt-3.5 sm:grid-cols-2">
              <input
                type="text"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="리더 이름"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <input
                type="email"
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                placeholder="이메일 (선택)"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newMemberName.trim()) return;
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    members: [
                      ...prev.members,
                      {
                        id: createId('mem'),
                        workspaceId: prev.workspace.id,
                        name: newMemberName.trim(),
                        email:
                          newMemberEmail.trim() ||
                          `${newMemberName.trim()}@youth.church`,
                        avatarColor:
                          COLOR_TOKENS[prev.members.length % COLOR_TOKENS.length],
                        icalToken: `ical_${createId('tok')}`,
                        pushEnabled: false,
                        joinedAt: new Date().toISOString(),
                      },
                    ],
                  }));
                  setNewMemberName('');
                  setNewMemberEmail('');
                  onToast('새 리더십 멤버를 등록했습니다.');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#191F28] py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B] sm:col-span-2"
              >
                <UserPlus className="h-4 w-4 shrink-0" />
                <span>리더 직접 추가</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* 6. 회기 & 워크스페이스 기본 정보 + 통합 API + 공용 Google Drive 허브 */}
      {section === 'term' && (
        <div className="space-y-2 md:space-y-4">
          <UnifiedApiSettingsCard onToast={onToast} />

          <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="break-keep text-[16px] font-bold text-[#191F28]">
                워크스페이스 · 회기 설정
              </h3>
              <button
                type="button"
                onClick={() => {
                  setNtName(`${new Date().getFullYear() + 1} 회기`);
                  setNtCloneId(activeTerm.id);
                  setNewTermOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-bold text-white md:hidden"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>새 회기</span>
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                  청년부 워크스페이스 이름
                </label>
                <input
                  type="text"
                  value={snapshot.workspace.name}
                  onChange={(e) =>
                    onUpdateSnapshot((prev) => ({
                      ...prev,
                      workspace: { ...prev.workspace, name: e.target.value },
                    }))
                  }
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="min-w-0">
                <label className="mb-1.5 block break-keep text-[12px] font-semibold text-[#6B7684]">
                  권장 TF 참여 수 (자유 조절 가이드)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={activeTerm.advisoryTfCount}
                  onChange={(e) =>
                    onUpdateSnapshot((prev) => ({
                      ...prev,
                      terms: prev.terms.map((t) =>
                        t.id === activeTerm.id
                          ? { ...t, advisoryTfCount: Math.max(1, Number(e.target.value)) }
                          : t
                      ),
                    }))
                  }
                  className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#F2F4F6] pt-4">
              <p className="mb-2.5 text-[13px] font-bold text-[#191F28]">
                등록된 회기 ({snapshot.terms.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {snapshot.terms.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSwitchTerm(t.id)}
                    className={`flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-2xl border px-3.5 py-2 text-left text-[13px] font-bold transition ${
                      t.id === activeTerm.id
                        ? 'border-[#3182F6] bg-[#F4F8FF] text-[#1B64DA]'
                        : 'border-[#E5E8EB] bg-white text-[#4E5968] hover:border-[#D1D6DB]'
                    }`}
                  >
                    <span className="whitespace-nowrap">{t.name}</span>
                    <span className="whitespace-nowrap text-[11.5px] font-medium tabular-nums opacity-75">
                      {t.startDate} ~ {t.endDate}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 공용 Google Drive 허브 설정 */}
          <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F4F8FF] text-[#3182F6]">
                  <Cloud className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="break-keep text-[15.5px] font-bold text-[#191F28]">
                    청년부 공용 Google Drive 파일 허브
                  </h3>
                  <p className="mt-0.5 break-keep text-[12.5px] text-[#6B7684]">
                    공용 Drive 계정으로 행사 자료와 대용량 파일을 폴더별로 자동 보관합니다.
                  </p>
                </div>
              </div>
              {(driveQuota?.rootFolderUrl || snapshot.workspace.driveRootFolderUrl) && (
                <a
                  href={driveQuota?.rootFolderUrl || snapshot.workspace.driveRootFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 self-start items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#F2F4F6] px-3.5 py-2 text-[12.5px] font-bold text-[#333D4B] transition hover:bg-[#E5E8EB] sm:self-auto"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-[#3182F6]" />
                  <span>루트 폴더 열기</span>
                </a>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                Google Drive 루트 폴더명
              </label>
              <input
                type="text"
                value={snapshot.workspace.driveRootFolderName || '등주교회 청년부 행사 허브'}
                onChange={(e) =>
                  onUpdateSnapshot((prev) => ({
                    ...prev,
                    workspace: { ...prev.workspace, driveRootFolderName: e.target.value },
                  }))
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
              <p className="mt-1.5 break-words text-[11.5px] leading-relaxed text-[#8B95A1]">
                3단 위계(&ldquo;{snapshot.workspace.driveRootFolderName || '등주교회 청년부 행사 허브'}/{activeTerm.name}/01_월례회_자료 · 02_공통_연간자료 · 03_행사별_TF/[행사명]&rdquo;)로 자동 정리됩니다.
              </p>
            </div>

            {driveQuota && (
              <div className="rounded-2xl border border-[#F2F4F6] bg-[#F9FAFB] p-3.5 sm:p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="min-w-0 truncate font-semibold text-[#4E5968]">
                    연결 계정 · {driveQuota.connectedEmail || '미연결'}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-bold tabular-nums text-[#191F28]">
                    {formatFileSize(driveQuota.usedBytes)} / {formatFileSize(driveQuota.limitBytes)}
                  </span>
                </div>
                <progress
                  max={100}
                  value={
                    driveQuota.limitBytes > 0
                      ? Math.min(100, Math.round((driveQuota.usedBytes / driveQuota.limitBytes) * 100))
                      : 0
                  }
                  aria-label="공용 Google Drive 전체 용량"
                  className="tds-progress"
                />
              </div>
            )}

            {/* 3단 표준 폴더 위계 요약 */}
            <div className="space-y-2 border-t border-[#F2F4F6] pt-4">
              <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#191F28]">
                <FolderTree className="h-4 w-4 text-[#3182F6]" />
                <span>Google Drive 3단 표준 폴더 위계</span>
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                {DRIVE_HIERARCHY_SECTIONS.map((sec) => (
                  <div
                    key={sec.code}
                    className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3"
                  >
                    <p className="text-[12.5px] font-bold text-[#191F28] break-all">
                      {sec.title}
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-[#6B7684] break-keep">
                      {sec.description}
                    </p>
                    <p className="mt-1.5 text-[11px] font-semibold text-[#1B64DA] break-keep">
                      {sec.accessNote}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 8탭 통합 마스터 Google Sheets 양방향 동기화 */}
          <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E6F9F1] text-[#00A870]">
                  <FileSpreadsheet className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="break-keep text-[15.5px] font-bold text-[#191F28]">
                    회기 통합 마스터 스프레드시트 (8탭 양방향 동기화)
                  </h3>
                  <p className="mt-0.5 break-keep text-[12.5px] text-[#6B7684]">
                    행사·공정표·TF·업무·순번표·월례회록·TF회의록·자료목록이 한 파일의 8개 탭으로 자동 동기화되어, 한두 사람이 고쳐도 모두의 앱에 반영됩니다.
                  </p>
                </div>
              </div>

              {activeTerm.masterSheetUrl && (
                <a
                  href={activeTerm.masterSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 self-start items-center gap-1 whitespace-nowrap rounded-2xl bg-[#E6F9F1] px-3.5 py-2 text-[12.5px] font-bold text-[#007A52] transition hover:bg-[#D1FAE5] sm:self-auto"
                >
                  <span>마스터 시트 열기</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </div>

            {/* 동기화 상태 & Push / Pull / 엑셀 다운로드 버튼 */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-[12px] text-[#4E5968]">
                <p className="font-bold text-[#191F28] break-keep">
                  파일명: {activeTerm.name}_청년부_허브_통합데이터
                </p>
                <p className="mt-0.5 text-[11.5px] text-[#6B7684] tabular-nums">
                  {activeTerm.lastSheetSyncAt
                    ? `마지막 동기화: ${new Date(activeTerm.lastSheetSyncAt).toLocaleString('ko-KR')}`
                    : '아직 동기화 이력이 없습니다. 아래 버튼으로 시트를 생성·동기화할 수 있습니다.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={sheetSyncing !== null}
                  onClick={async () => {
                    setSheetSyncing('push');
                    try {
                      await onSyncMasterSheet('push');
                    } finally {
                      setSheetSyncing(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-2 text-[12px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-50"
                >
                  {sheetSyncing === 'push' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>시트로 내보내기 (Push)</span>
                </button>
                <button
                  type="button"
                  disabled={sheetSyncing !== null}
                  onClick={async () => {
                    setSheetSyncing('pull');
                    try {
                      await onSyncMasterSheet('pull');
                    } finally {
                      setSheetSyncing(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12px] font-bold text-[#191F28] transition hover:bg-[#F2F4F6] disabled:opacity-50"
                >
                  {sheetSyncing === 'pull' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>시트에서 불러오기 (Pull)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadMasterWorkbookFile(snapshot, activeTerm);
                    onToast('8개 탭이 모두 담긴 통합 엑셀(.xls) 파일을 다운로드했습니다.');
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>8탭 엑셀(.xls)</span>
                </button>
              </div>
            </div>

            {/* 8탭 실시간 레코드 수 그리드 */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MASTER_SHEET_TABS.map((tab) => {
                const rows = masterSheetTables[tab.name] || [];
                const dataRowCount = Math.max(0, rows.length - 1);
                return (
                  <div
                    key={tab.id}
                    className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[12px] font-bold text-[#191F28]">
                        {tab.name}
                      </span>
                      <span className="shrink-0 rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA] tabular-nums">
                        {dataRowCount}행
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#6B7684] break-keep">
                      {tab.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* 임원 직책 편집 모달 */}
      <TdsModal
        open={srModalOpen}
        onClose={() => setSrModalOpen(false)}
        title={
          editingSr?.id
            ? `${ROLE_TERMS.standingPosition} 편집`
            : `새 ${ROLE_TERMS.standingPosition} 추가`
        }
        subtitle={`${ROLE_TERMS.standingPosition} 이름과 권한 항목을 팀에 맞게 조합해 설정합니다.`}
      >
        {editingSr && (
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                임원 직책 이름
              </label>
              <input
                type="text"
                value={editingSr.name}
                onChange={(e) => setEditingSr({ ...editingSr, name: e.target.value })}
                placeholder="예: 회장 / 총괄디렉터 / 재정간사 / 미디어국장"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                역할 설명
              </label>
              <input
                type="text"
                value={editingSr.description}
                onChange={(e) =>
                  setEditingSr({ ...editingSr, description: e.target.value })
                }
                placeholder="이 직책이 전 행사에서 맡는 고유 지원 역할"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                배지 색상
              </label>
              <ColorTokenPicker
                value={editingSr.colorToken}
                onChange={(c) => setEditingSr({ ...editingSr, colorToken: c })}
              />
            </div>

            <div className="space-y-2">
              <p className="text-[12px] font-bold text-[#4E5968]">임원 권한</p>
              <TdsSwitch
                checked={editingSr.capabilities.canManageTerm}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageTerm: v },
                  })
                }
                label="운영 구조 편집 (관리자)"
                description="임원, TF 역할, 업무 단계, 행사 플레이북, 초대 코드 편집"
              />
              <TdsSwitch
                checked={editingSr.capabilities.canManageAllEvents}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageAllEvents: v },
                  })
                }
                label="전 행사 일정 · TF 배정 관리"
                description="모든 행사 생성·수정 및 매칭표에서 리더 TF 배정"
              />
              <TdsSwitch
                checked={editingSr.capabilities.canReceiveHandoff}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canReceiveHandoff: v },
                  })
                }
                label="지원 요청(핸드오프) 수신"
                description="TF가 이 직책으로 지원 요청을 보낼 수 있고 홈에 수신함 표시"
              />
              <TdsSwitch
                checked={editingSr.capabilities.canSendReminders}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canSendReminders: v },
                  })
                }
                label="전 행사 대상 수동 알림 발송"
                description="모든 행사에서 역할별 준비 알림 즉시 발송 가능"
              />
              <TdsSwitch
                checked={Boolean(editingSr.capabilities.canManageFinance)}
                onChange={(v) =>
                  setEditingSr({
                    ...editingSr,
                    capabilities: { ...editingSr.capabilities, canManageFinance: v },
                  })
                }
                label="회계·결산 모드 및 전체 사역비 관리"
                description="상단 스위처로 회계·결산 모드(장부·인쇄·예산안) 진입 및 전체 목장 사역비 조회"
              />
            </div>

            <button
              type="button"
              onClick={saveStandingRole}
              className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              임원 저장하기
            </button>
          </div>
        )}
      </TdsModal>

      {/* TF 세부 역할 편집 모달 */}
      <TdsModal
        open={tfRoleModalOpen}
        onClose={() => setTfRoleModalOpen(false)}
        title={editingTfRole?.id ? 'TF 역할 편집' : '새 TF 역할 추가'}
      >
        {editingTfRole && (
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                TF 역할명
              </label>
              <input
                type="text"
                value={editingTfRole.name}
                onChange={(e) =>
                  setEditingTfRole({ ...editingTfRole, name: e.target.value })
                }
                placeholder="예: TF장 / 기획 / 홍보 / 예배 / 차량팀"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                설명
              </label>
              <input
                type="text"
                value={editingTfRole.description}
                onChange={(e) =>
                  setEditingTfRole({ ...editingTfRole, description: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                배지 색상
              </label>
              <ColorTokenPicker
                value={editingTfRole.colorToken}
                onChange={(c) => setEditingTfRole({ ...editingTfRole, colorToken: c })}
              />
            </div>
            <div className="space-y-2">
              <TdsSwitch
                checked={editingTfRole.capabilities.canManageEventTasks}
                onChange={(v) =>
                  setEditingTfRole({
                    ...editingTfRole,
                    capabilities: { ...editingTfRole.capabilities, canManageEventTasks: v },
                  })
                }
                label="해당 행사 일정·업무·알림 규칙 편집"
              />
              <TdsSwitch
                checked={editingTfRole.capabilities.canSendTfReminders}
                onChange={(v) =>
                  setEditingTfRole({
                    ...editingTfRole,
                    capabilities: { ...editingTfRole.capabilities, canSendTfReminders: v },
                  })
                }
                label="해당 행사 역할별 수동 알림 발송"
              />
            </div>
            <button
              type="button"
              onClick={saveTfRole}
              className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              TF 역할 저장하기
            </button>
          </div>
        )}
      </TdsModal>

      {/* 새 회기 생성 (전년도 복제 지원) 모달 */}
      <TdsModal
        open={newTermOpen}
        onClose={() => setNewTermOpen(false)}
        title="새 회기 만들기"
        subtitle="이전 회기의 임원·TF 역할·업무 단계·플레이북을 복제한 뒤 올해에 맞게 수정할 수 있습니다."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ntName.trim()) return;
            onCreateNewTerm({
              name: ntName.trim(),
              startDate: ntStart,
              endDate: ntEnd,
              advisoryTfCount: ntAdvisory,
              cloneFromTermId: ntCloneId || undefined,
            });
            setNewTermOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              회기 이름
            </label>
            <input
              type="text"
              required
              value={ntName}
              onChange={(e) => setNtName(e.target.value)}
              placeholder="예: 2028 회기"
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                시작일
              </label>
              <input
                type="date"
                value={ntStart}
                onChange={(e) => setNtStart(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="min-w-0">
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                종료일
              </label>
              <input
                type="date"
                value={ntEnd}
                onChange={(e) => setNtEnd(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              구조 복제 기준
            </label>
            <select
              value={ntCloneId}
              onChange={(e) => setNtCloneId(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            >
              <option value="">기본 예시 프리셋으로 새로 시작</option>
              {snapshot.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} 구조(임원·역할·단계·플레이북) 그대로 복제
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              권장 TF 참여 수 (자유 조절 가이드)
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={ntAdvisory}
              onChange={(e) => setNtAdvisory(Math.max(1, Number(e.target.value)))}
              className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] font-bold tabular-nums text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            회기 생성 및 전환
          </button>
        </form>
      </TdsModal>

      {/* 리더 정보 편집 모달 */}
      <TdsModal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title="리더 정보 편집"
        subtitle="이름·이메일·아바타 색상을 수정하면 모든 화면과 순번표에 즉시 반영됩니다."
      >
        {editingMember && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!editingMember.name.trim()) return;
              const trimmedName = editingMember.name.trim();
              const trimmedEmail =
                editingMember.email.trim() || `${trimmedName}@youth.church`;
              onUpdateSnapshot((prev) => ({
                ...prev,
                members: prev.members.map((m) =>
                  m.id === editingMember.id
                    ? {
                        ...m,
                        name: trimmedName,
                        email: trimmedEmail,
                        avatarColor: editingMember.avatarColor,
                      }
                    : m
                ),
                rotationSchedules: (prev.rotationSchedules || []).map((sched) => ({
                  ...sched,
                  slots: sched.slots.map((slot) =>
                    slot.memberId === editingMember.id
                      ? { ...slot, assigneeName: trimmedName }
                      : slot
                  ),
                })),
              }));
              setMemberModalOpen(false);
              onToast(`"${trimmedName}" 정보를 수정했습니다.`);
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                이름
              </label>
              <input
                type="text"
                required
                value={editingMember.name}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, name: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-bold text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
                이메일
              </label>
              <input
                type="email"
                value={editingMember.email}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, email: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2 text-[13px] text-[#191F28] focus:border-[#3182F6] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold text-[#6B7684]">
                아바타 색상
              </label>
              <ColorTokenPicker
                value={editingMember.avatarColor}
                onChange={(c) =>
                  setEditingMember({ ...editingMember, avatarColor: c })
                }
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-2xl bg-[#3182F6] py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              변경 사항 저장
            </button>
          </form>
        )}
      </TdsModal>

      {/* 리더 안전 삭제 확인 모달 */}
      <TdsModal
        open={deleteConfirmMembers.length > 0}
        onClose={() => setDeleteConfirmMembers([])}
        title={
          deleteConfirmMembers.length === 1
            ? `"${deleteConfirmMembers[0].name}" 리더를 삭제할까요?`
            : `선택한 리더 ${deleteConfirmMembers.length}명을 삭제할까요?`
        }
        subtitle="연결된 임원 배정·TF 참여·알림 내역이 함께 안전하게 정리됩니다."
      >
        {deleteConfirmMembers.length > 0 && (() => {
          const targetIds = new Set(deleteConfirmMembers.map((m) => m.id));
          const affectedStanding = snapshot.memberStandingRoles.filter((r) =>
            targetIds.has(r.memberId)
          ).length;
          const affectedTf = snapshot.tfAssignments.filter((a) =>
            targetIds.has(a.memberId)
          ).length;
          const affectedTasks = snapshot.tasks.filter(
            (t) => t.assigneeMemberId && targetIds.has(t.assigneeMemberId)
          ).length;

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5 rounded-2xl bg-[#F7F8FA] p-3">
                {deleteConfirmMembers.map((m) => (
                  <span
                    key={m.id}
                    className="rounded-full bg-white px-2.5 py-1 text-[12px] font-bold text-[#191F28] shadow-2xs"
                  >
                    {m.name}
                  </span>
                ))}
              </div>

              <div className="rounded-2xl border border-[#FEE2E2] bg-[#FFF8F8] px-3.5 py-3 text-[12.5px] leading-relaxed text-[#4E5968]">
                <p className="font-bold text-[#C81E2B]">함께 정리되는 연결 정보</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px]">
                  <li>{ROLE_TERMS.standingPosition} 배정: {affectedStanding}건 해제</li>
                  <li>행사 TF 배정: {affectedTf}건 해제</li>
                  <li>개인 지정 업무: {affectedTasks}건 미배정으로 전환</li>
                  <li>정기 순번표 기록은 기존 이름 텍스트를 보존합니다.</li>
                </ul>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmMembers([])}
                  className="rounded-2xl border border-[#E5E8EB] bg-white py-3 text-[13.5px] font-bold text-[#4E5968] transition hover:bg-[#F9FAFB]"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const safeIds = deleteConfirmMembers
                      .map((m) => m.id)
                      .filter((id) => id !== currentMemberId);
                    if (safeIds.length === 0) {
                      setDeleteConfirmMembers([]);
                      return;
                    }
                    onUpdateSnapshot((prev) => {
                      if (prev.members.length - safeIds.length < 1) {
                        return prev;
                      }
                      return removeMembersFromSnapshot(prev, safeIds);
                    });
                    setDeleteConfirmMembers([]);
                    setSelectedDeleteIds([]);
                    setBulkSelectMode(false);
                    onToast(`리더 ${safeIds.length}명을 목록에서 정리했습니다.`);
                  }}
                  className="rounded-2xl bg-[#F04452] py-3 text-[13.5px] font-bold text-white transition hover:bg-[#D92D3B]"
                >
                  삭제하기 ({deleteConfirmMembers.length}명)
                </button>
              </div>
            </div>
          );
        })()}
      </TdsModal>
    </div>
  );
};
