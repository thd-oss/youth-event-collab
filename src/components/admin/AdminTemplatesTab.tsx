import React, { useId, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Layers,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import {
  AppSnapshot,
  COLOR_PALETTE,
  COLOR_TOKENS,
  ColorToken,
  EventTemplate,
  FiscalTerm,
  PhaseDef,
  TemplateTaskDef,
  TfRoleDef,
} from '../../types/domain';
import { ROLE_TERMS } from '../../constants/terminology';
import { createId } from '../../utils/scheduleEngine';
import { formatRelativeOffset } from '../../utils/temporalBridge';
import { ConfirmActionModal } from '../ConfirmActionModal';
import { ModalActionBar, TdsModal } from '../TdsModal';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ColorTokenPicker,
  ContentZone,
  EmptyStateCard,
  RolePill,
  SectionHeader,
} from '../UiPrimitives';
import { TfRoleEditModal } from './TfRoleEditModal';

type PendingDeleteAction =
  | { kind: 'template'; template: EventTemplate }
  | { kind: 'template_task'; templateId: string; task: TemplateTaskDef }
  | { kind: 'phase'; phase: PhaseDef }
  | { kind: 'tf_role'; role: TfRoleDef };

export interface AdminTemplatesTabProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  onUpdateSnapshot: (updater: (prev: AppSnapshot) => AppSnapshot) => void;
  onToast: (message: string) => void;
}

/**
 * 운영 > [템플릿] 1단 탭.
 * - ① 행사 템플릿 (단일 Primary CTA '+ 업무 추가' · 템플릿 셀렉트 + ⋯ 새 템플릿/삭제 · 모바일 2줄 안전 행)
 * - ② 업무 단계 (접힘 섹션 · + 단계 추가 온디맨드 토글 · 확인 모달 삭제)
 * - ③ TF 세부 역할 (접힘 섹션 · 편집 모달 · 확인 모달 삭제)
 */
export const AdminTemplatesTab: React.FC<AdminTemplatesTabProps> = ({
  snapshot,
  activeTerm,
  onUpdateSnapshot,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const newTplFormId = `${uid}-new-tpl-form`;

  const termTemplates = useMemo(
    () => snapshot.eventTemplates.filter((t) => t.termId === activeTerm.id),
    [snapshot.eventTemplates, activeTerm.id]
  );
  const phases = useMemo(
    () =>
      snapshot.phases
        .filter((p) => p.termId === activeTerm.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [snapshot.phases, activeTerm.id]
  );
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

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    termTemplates[0]?.id || ''
  );
  const [newTplModalOpen, setNewTplModalOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');

  const [addPhaseOpen, setAddPhaseOpen] = useState(false);
  const [newPhaseName, setNewPhaseName] = useState('');
  const [newPhaseColor, setNewPhaseColor] = useState<ColorToken>('blue');

  const [editingTfRole, setEditingTfRole] = useState<TfRoleDef | null>(null);
  const [tfRoleModalOpen, setTfRoleModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] =
    useState<PendingDeleteAction | null>(null);

  const activeTemplate =
    termTemplates.find((t) => t.id === selectedTemplateId) ||
    termTemplates[0] ||
    null;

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
      requiresHandoff: false,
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

  const templateOverflowItems: ActionOverflowMenuItem[] = [
    {
      id: 'new_template',
      label: '새 행사 템플릿 추가',
      icon: <Plus className="h-4 w-4 text-brand-primary" />,
      onClick: () => {
        setNewTplName('');
        setNewTplModalOpen(true);
      },
    },
  ];
  if (activeTemplate) {
    templateOverflowItems.push({
      id: 'delete_template',
      label: '현재 템플릿 삭제',
      icon: <Trash2 className="h-4 w-4" />,
      tone: 'danger',
      dividerBefore: true,
      onClick: () =>
        setPendingDelete({ kind: 'template', template: activeTemplate }),
    });
  }

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === 'template') {
      const target = pendingDelete.template;
      onUpdateSnapshot((prev) => ({
        ...prev,
        eventTemplates: prev.eventTemplates.filter((t) => t.id !== target.id),
      }));
      const remaining = termTemplates.filter((t) => t.id !== target.id);
      setSelectedTemplateId(remaining[0]?.id || '');
      onToast(`"${target.name}" 템플릿을 삭제했습니다.`);
    } else if (pendingDelete.kind === 'template_task') {
      const { templateId, task } = pendingDelete;
      onUpdateSnapshot((prev) => ({
        ...prev,
        eventTemplates: prev.eventTemplates.map((tpl) =>
          tpl.id === templateId
            ? { ...tpl, tasks: tpl.tasks.filter((t) => t.id !== task.id) }
            : tpl
        ),
      }));
    } else if (pendingDelete.kind === 'phase') {
      const target = pendingDelete.phase;
      const remainingTermPhases = phases.filter((p) => p.id !== target.id);
      const fallbackPhaseId = remainingTermPhases[0]?.id;
      if (!fallbackPhaseId) {
        onToast('최소 1개의 업무 단계는 유지해야 합니다.');
        setPendingDelete(null);
        return;
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        phases: prev.phases.filter((p) => p.id !== target.id),
        tasks: prev.tasks.map((t) =>
          t.phaseId === target.id ? { ...t, phaseId: fallbackPhaseId } : t
        ),
        eventTemplates: prev.eventTemplates.map((tpl) =>
          tpl.termId !== activeTerm.id
            ? tpl
            : {
                ...tpl,
                tasks: tpl.tasks.map((tt) =>
                  tt.phaseId === target.id
                    ? { ...tt, phaseId: fallbackPhaseId }
                    : tt
                ),
              }
        ),
      }));
      onToast(
        `"${target.name}" 단계를 삭제하고 기존 업무를 "${remainingTermPhases[0].name}" 단계로 이동했습니다.`
      );
    } else if (pendingDelete.kind === 'tf_role') {
      const target = pendingDelete.role;
      const remainingTermRoles = tfRoles.filter((r) => r.id !== target.id);
      const fallbackRoleId = remainingTermRoles[0]?.id;
      if (!fallbackRoleId) {
        onToast('최소 1개의 TF 역할은 유지해야 합니다.');
        setPendingDelete(null);
        return;
      }
      onUpdateSnapshot((prev) => ({
        ...prev,
        tfRoles: prev.tfRoles.filter((r) => r.id !== target.id),
        tfAssignments: prev.tfAssignments.map((a) =>
          a.tfRoleId === target.id
            ? {
                ...a,
                tfRoleId: fallbackRoleId,
                // 삭제된 역할이 TF장 역할이었다면 기존 배정의 TF장 지위를 명시적으로 보존
                isTfLead:
                  typeof a.isTfLead === 'boolean'
                    ? a.isTfLead
                    : Boolean(target.capabilities.canManageEventTasks),
              }
            : a
        ),
        tasks: prev.tasks.map((t) =>
          t.targetTfRoleId === target.id
            ? { ...t, targetTfRoleId: fallbackRoleId }
            : t
        ),
        eventTemplates: prev.eventTemplates.map((tpl) =>
          tpl.termId !== activeTerm.id
            ? tpl
            : {
                ...tpl,
                tasks: tpl.tasks.map((tt) =>
                  tt.targetTfRoleId === target.id
                    ? { ...tt, targetTfRoleId: fallbackRoleId }
                    : tt
                ),
              }
        ),
      }));
      onToast(
        `"${target.name}" 역할을 삭제하고 기존 배정·업무를 "${remainingTermRoles[0].name}" 역할로 이동했습니다.`
      );
    }
    setPendingDelete(null);
  };

  return (
    <div className="space-y-t5">
      {/* 1. 행사 템플릿 (핵심 1차 영역) */}
      <ContentZone variant="action" className="space-y-t4">
        <SectionHeader
          title="행사 템플릿"
          badge={
            <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary tabular-nums">
              {termTemplates.length}종
            </span>
          }
          action={
            <div className="flex shrink-0 items-center gap-t2">
              {activeTemplate ? (
                <button
                  type="button"
                  onClick={() => addTemplateTask(activeTemplate)}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover active:scale-[0.97]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>업무 추가</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNewTplName('');
                    setNewTplModalOpen(true);
                  }}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3 py-1.5 text-[12px] font-bold text-white shadow-2xs transition hover:bg-brand-primary-hover"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>템플릿 추가</span>
                </button>
              )}
              <ActionOverflowMenu
                label="행사 템플릿 메뉴"
                items={templateOverflowItems}
              />
            </div>
          }
        />

        {termTemplates.length === 0 ? (
          <EmptyStateCard
            compact
            icon={<Layers className="h-5 w-5 text-brand-primary" />}
            title="등록된 행사 템플릿이 없어요"
          />
        ) : (
          <div className="space-y-t3">
            {/* 4단 중첩 탭 대신 깔끔한 단일 템플릿 셀렉트 */}
            <div className="flex flex-wrap items-center justify-between gap-t2">
              <select
                aria-label="편집할 행사 템플릿 선택"
                value={activeTemplate?.id || ''}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-bold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:max-w-xs sm:text-[13.5px]"
              >
                {termTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.tasks.length}건)
                  </option>
                ))}
              </select>

              {activeTemplate && (
                <span className="text-[12px] font-semibold text-ink-subtle tabular-nums">
                  표준 업무 {activeTemplate.tasks.length}건
                </span>
              )}
            </div>

            {activeTemplate && activeTemplate.tasks.length === 0 ? (
              <EmptyStateCard
                compact
                title="등록된 표준 업무가 없어요"
                action={
                  <button
                    type="button"
                    onClick={() => addTemplateTask(activeTemplate)}
                    className="min-h-[38px] whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-ink-secondary"
                  >
                    + 첫 표준 업무 추가
                  </button>
                }
              />
            ) : (
              activeTemplate && (
                <div className="divide-y divide-[#F0F2F5]">
                  {activeTemplate.tasks.map((task) => {
                    const isStanding = task.ownerKind === 'STANDING_ROLE';
                    return (
                      <div
                        key={task.id}
                        className="space-y-t2 py-3 first:pt-1 last:pb-0"
                      >
                        {/* 1행: D-Day 오프셋 + 단계 + 업무명 */}
                        <div className="flex flex-wrap items-center gap-t2 sm:flex-nowrap">
                          <div className="flex w-full items-center gap-t2 sm:w-auto sm:shrink-0">
                            <span
                              className={`inline-flex min-w-[46px] shrink-0 justify-center whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-extrabold tabular-nums ${
                                isStanding
                                  ? 'bg-[#F3E8FF] text-[#6D28D9]'
                                  : 'bg-brand-soft text-brand-primary'
                              }`}
                            >
                              {formatRelativeOffset(task.offsetDaysFromEvent)}
                            </span>
                            <input
                              type="number"
                              aria-label="행사일 기준 오프셋 일수"
                              value={task.offsetDaysFromEvent}
                              onChange={(e) =>
                                updateTemplateTask(activeTemplate.id, task.id, {
                                  offsetDaysFromEvent: Number(e.target.value),
                                })
                              }
                              className="w-16 shrink-0 rounded-xl border border-line bg-surface-subtle px-2 py-1.5 text-center text-[16px] font-bold tabular-nums text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
                            />
                            <select
                              aria-label="업무 단계"
                              value={task.phaseId}
                              onChange={(e) =>
                                updateTemplateTask(activeTemplate.id, task.id, {
                                  phaseId: e.target.value,
                                })
                              }
                              className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-2.5 py-1.5 text-[16px] font-semibold text-ink-secondary outline-none focus:border-brand-primary focus:bg-white sm:w-36 sm:flex-none sm:text-[12.5px]"
                            >
                              {phases.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <input
                            type="text"
                            aria-label="표준 업무 이름"
                            value={task.title}
                            onChange={(e) =>
                              updateTemplateTask(activeTemplate.id, task.id, {
                                title: e.target.value,
                              })
                            }
                            className="w-full min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-1.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
                          />
                        </div>

                        {/* 2행: 담당 구분 + 대상 역할 + 삭제 */}
                        <div className="flex flex-wrap items-center gap-t2">
                          <select
                            aria-label="담당 구분"
                            value={task.ownerKind}
                            onChange={(e) => {
                              const nextKind = e.target.value as
                                | 'TF_ROLE'
                                | 'STANDING_ROLE';
                              updateTemplateTask(activeTemplate.id, task.id, {
                                ownerKind: nextKind,
                                targetStandingRoleId:
                                  nextKind === 'STANDING_ROLE'
                                    ? standingRoles[0]?.id
                                    : undefined,
                                targetTfRoleId:
                                  nextKind === 'TF_ROLE'
                                    ? tfRoles[0]?.id
                                    : undefined,
                              });
                            }}
                            className="min-w-0 flex-1 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[16px] font-semibold text-ink-secondary sm:w-32 sm:flex-none sm:text-[12px]"
                          >
                            <option value="STANDING_ROLE">임원 협업</option>
                            <option value="TF_ROLE">TF 내부</option>
                          </select>

                          {isStanding ? (
                            <select
                              aria-label="담당 임원 직책"
                              value={task.targetStandingRoleId || ''}
                              onChange={(e) =>
                                updateTemplateTask(activeTemplate.id, task.id, {
                                  targetStandingRoleId: e.target.value,
                                })
                              }
                              className="min-w-0 flex-1 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[16px] font-semibold text-ink-secondary sm:max-w-[12rem] sm:text-[12px]"
                            >
                              {standingRoles.map((sr) => (
                                <option key={sr.id} value={sr.id}>
                                  {sr.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <select
                              aria-label="담당 TF 역할"
                              value={task.targetTfRoleId || ''}
                              onChange={(e) =>
                                updateTemplateTask(activeTemplate.id, task.id, {
                                  targetTfRoleId: e.target.value,
                                })
                              }
                              className="min-w-0 flex-1 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[16px] font-semibold text-ink-secondary sm:max-w-[12rem] sm:text-[12px]"
                            >
                              {tfRoles.map((tr) => (
                                <option key={tr.id} value={tr.id}>
                                  {tr.name}
                                </option>
                              ))}
                            </select>
                          )}

                          <button
                            type="button"
                            aria-label={`${task.title} 삭제`}
                            onClick={() =>
                              setPendingDelete({
                                kind: 'template_task',
                                templateId: activeTemplate.id,
                                task,
                              })
                            }
                            className="ui-target-btn ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-subtle transition hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </div>
        )}
      </ContentZone>

      {/* 2. 업무 단계 (접힘 섹션) */}
      <details className="tds-details rounded-[22px] bg-white shadow-card-soft md:rounded-3xl">
        <summary className="px-4 py-3.5 md:px-5">
          <span className="inline-flex min-w-0 flex-1 items-center gap-t2">
            <Layers className="h-4 w-4 shrink-0 text-brand-primary" />
            <span className="text-[14.5px] font-bold text-ink-primary">
              업무 단계
            </span>
            <span className="rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
              {phases.length}개
            </span>
          </span>
        </summary>

        <div className="space-y-t3 border-t border-surface-recessed bg-white px-4 py-4 md:rounded-b-3xl md:px-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setAddPhaseOpen((v) => !v)}
              className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>단계 추가</span>
            </button>
          </div>

          {addPhaseOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newPhaseName.trim()) return;
                onUpdateSnapshot((prev) => ({
                  ...prev,
                  phases: [
                    ...prev.phases,
                    {
                      id: createId('ph'),
                      termId: activeTerm.id,
                      name: newPhaseName.trim(),
                      colorToken: newPhaseColor,
                      sortOrder: phases.length + 1,
                    },
                  ],
                }));
                setNewPhaseName('');
                setAddPhaseOpen(false);
                onToast('새 업무 단계를 추가했습니다.');
              }}
              className="space-y-t3 rounded-2xl bg-surface-subtle p-t3"
            >
              <div className="flex flex-col gap-t2 sm:flex-row">
                <input
                  type="text"
                  required
                  aria-label="새 단계 이름"
                  value={newPhaseName}
                  onChange={(e) => setNewPhaseName(e.target.value)}
                  placeholder="예: 사전 답사"
                  className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary sm:text-[13px]"
                />
                <button
                  type="submit"
                  className="min-h-[38px] shrink-0 whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-ink-secondary"
                >
                  단계 등록
                </button>
              </div>
              <ColorTokenPicker
                value={newPhaseColor}
                onChange={setNewPhaseColor}
              />
            </form>
          )}

          <div className="divide-y divide-surface-canvas">
            {phases.map((phase, idx) => {
              const pal = COLOR_PALETTE[phase.colorToken] || COLOR_PALETTE.blue;
              return (
                <div
                  key={phase.id}
                  className="flex flex-wrap items-center gap-t2 py-2.5 first:pt-0 last:pb-0"
                >
                  <span className="w-5 shrink-0 text-center text-[12px] font-bold text-ink-subtle tabular-nums">
                    {idx + 1}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: pal.bg }}
                  />
                  <input
                    type="text"
                    aria-label={`${idx + 1}번 단계 이름`}
                    value={phase.name}
                    onChange={(e) =>
                      onUpdateSnapshot((prev) => ({
                        ...prev,
                        phases: prev.phases.map((p) =>
                          p.id === phase.id
                            ? { ...p, name: e.target.value }
                            : p
                        ),
                      }))
                    }
                    className="min-w-[8rem] flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-1.5 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
                  />
                  <div className="flex shrink-0 items-center gap-t1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => movePhase(phase.id, -1)}
                      aria-label={`${phase.name} 위로 이동`}
                      className="ui-target-btn flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-canvas disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === phases.length - 1}
                      onClick={() => movePhase(phase.id, 1)}
                      aria-label={`${phase.name} 아래로 이동`}
                      className="ui-target-btn flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-canvas disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={phases.length <= 1}
                      onClick={() =>
                        setPendingDelete({ kind: 'phase', phase })
                      }
                      aria-label={`${phase.name} 삭제`}
                      className="ui-target-btn flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B] disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </details>

      {/* 3. TF 세부 역할 (접힘 섹션) */}
      <details className="tds-details rounded-[22px] bg-white shadow-card-soft md:rounded-3xl">
        <summary className="px-4 py-3.5 md:px-5">
          <span className="inline-flex min-w-0 flex-1 items-center gap-t2">
            <Users className="h-4 w-4 shrink-0 text-[#00A870]" />
            <span className="text-[14.5px] font-bold text-ink-primary">
              {ROLE_TERMS.tfDetailRole}
            </span>
            <span className="rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary tabular-nums">
              {tfRoles.length}개
            </span>
          </span>
        </summary>

        <div className="space-y-t3 border-t border-surface-recessed bg-white px-4 py-4 md:rounded-b-3xl md:px-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openNewTfRole}
              className="inline-flex min-h-[34px] items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>TF 역할 추가</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-t3 sm:grid-cols-2 lg:grid-cols-3">
            {tfRoles.map((role) => (
              <div
                key={role.id}
                className="flex items-start justify-between gap-t2 rounded-2xl bg-white p-t3 shadow-tile"
              >
                <div className="min-w-0 flex-1 space-y-t2">
                  <RolePill
                    label={role.name}
                    colorToken={role.colorToken}
                    size="sm"
                  />
                  {role.description && (
                    <p className="text-ko-wrap text-[12px] text-ink-muted">
                      {role.description}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-t1 text-[10.5px] font-semibold text-ink-secondary">
                    {role.capabilities.canManageEventTasks && (
                      <span className="rounded-md bg-white px-1.5 py-0.5 ring-1 ring-line">
                        일정 편집
                      </span>
                    )}
                    {role.capabilities.canSendTfReminders && (
                      <span className="rounded-md bg-white px-1.5 py-0.5 ring-1 ring-line">
                        TF 알림
                      </span>
                    )}
                  </div>
                </div>
                <ActionOverflowMenu
                  compact
                  label={`${role.name} 관리`}
                  items={[
                    {
                      id: 'edit',
                      label: '역할 편집',
                      icon: <Edit3 className="h-4 w-4" />,
                      onClick: () => {
                        setEditingTfRole(role);
                        setTfRoleModalOpen(true);
                      },
                    },
                    {
                      id: 'delete',
                      label: '역할 삭제',
                      icon: <Trash2 className="h-4 w-4" />,
                      tone: 'danger',
                      dividerBefore: true,
                      disabled: tfRoles.length <= 1,
                      onClick: () =>
                        setPendingDelete({ kind: 'tf_role', role }),
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        </div>
      </details>

      {/* 새 행사 템플릿 모달 */}
      <TdsModal
        open={newTplModalOpen}
        onClose={() => setNewTplModalOpen(false)}
        title="새 행사 템플릿 추가"
        footer={
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={newTplFormId}
                disabled={!newTplName.trim()}
                className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-45"
              >
                템플릿 생성
              </button>
            }
          />
        }
      >
        <form
          id={newTplFormId}
          onSubmit={(e) => {
            e.preventDefault();
            if (!newTplName.trim()) return;
            const created: EventTemplate = {
              id: createId('tpl'),
              termId: activeTerm.id,
              name: newTplName.trim(),
              description: '',
              colorToken: COLOR_TOKENS[termTemplates.length % COLOR_TOKENS.length],
              tasks: [],
            };
            onUpdateSnapshot((prev) => ({
              ...prev,
              eventTemplates: [...prev.eventTemplates, created],
            }));
            setSelectedTemplateId(created.id);
            setNewTplModalOpen(false);
            onToast(`"${created.name}" 템플릿을 추가했습니다.`);
          }}
          className="space-y-t3"
        >
          <label
            htmlFor={`${uid}-new-tpl-name`}
            className="block text-[12px] font-semibold text-ink-muted"
          >
            템플릿 이름
          </label>
          <input
            id={`${uid}-new-tpl-name`}
            type="text"
            required
            value={newTplName}
            onChange={(e) => setNewTplName(e.target.value)}
            placeholder="예: 수련회 표준 템플릿"
            className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold text-ink-primary focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[14px]"
          />
        </form>
      </TdsModal>

      <TfRoleEditModal
        open={tfRoleModalOpen}
        initialRole={editingTfRole}
        onClose={() => setTfRoleModalOpen(false)}
        onSave={(saved) => {
          onUpdateSnapshot((prev) => {
            const exists = prev.tfRoles.some((r) => r.id === saved.id);
            return {
              ...prev,
              tfRoles: exists
                ? prev.tfRoles.map((r) => (r.id === saved.id ? saved : r))
                : [...prev.tfRoles, saved],
            };
          });
          onToast('TF 세부 역할을 저장했습니다.');
        }}
      />

      <ConfirmActionModal
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'template'
            ? '행사 템플릿 삭제'
            : pendingDelete?.kind === 'template_task'
            ? '표준 업무 삭제'
            : pendingDelete?.kind === 'phase'
            ? '업무 단계 삭제'
            : 'TF 역할 삭제'
        }
        targetName={
          pendingDelete?.kind === 'template'
            ? pendingDelete.template.name
            : pendingDelete?.kind === 'template_task'
            ? pendingDelete.task.title
            : pendingDelete?.kind === 'phase'
            ? pendingDelete.phase.name
            : pendingDelete?.kind === 'tf_role'
            ? pendingDelete.role.name
            : ''
        }
        impactBadges={
          pendingDelete?.kind === 'template' &&
          pendingDelete.template.tasks.length > 0
            ? [`포함된 표준 업무 ${pendingDelete.template.tasks.length}건 삭제`]
            : pendingDelete?.kind === 'phase'
            ? (() => {
                const movedTasks = snapshot.tasks.filter(
                  (t) => t.phaseId === pendingDelete.phase.id
                ).length;
                const fallbackName = phases.find(
                  (p) => p.id !== pendingDelete.phase.id
                )?.name;
                return movedTasks > 0 && fallbackName
                  ? [`기존 업무 ${movedTasks}건 → "${fallbackName}" 자동 이동`]
                  : undefined;
              })()
            : pendingDelete?.kind === 'tf_role'
            ? (() => {
                const movedAssigns = snapshot.tfAssignments.filter(
                  (a) => a.tfRoleId === pendingDelete.role.id
                ).length;
                const fallbackName = tfRoles.find(
                  (r) => r.id !== pendingDelete.role.id
                )?.name;
                return movedAssigns > 0 && fallbackName
                  ? [`기존 배정 ${movedAssigns}건 → "${fallbackName}" 자동 이동`]
                  : undefined;
              })()
            : undefined
        }
        confirmLabel="삭제하기"
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
