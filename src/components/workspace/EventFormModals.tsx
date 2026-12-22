import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link2, ListChecks, Plus, X } from 'lucide-react';
import {
  AppSnapshot,
  ColorToken,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  EventCategory,
  EventItem,
  EventPlanMeta,
  EventTemplate,
  FiscalTerm,
  Member,
  PhaseDef,
  PlanUpdatePushPayload,
  PushAudienceGroup,
  TaskItem,
} from '../../types/domain';
import {
  resolvePushAudienceMembers,
  summarizeEventChanges,
} from '../../utils/audienceResolver';
import {
  EVENT_CATEGORY_LIST,
  EVENT_CATEGORY_META,
  getEventColorToken,
} from '../../utils/planTagEngine';
import {
  createId,
  isTaskDateLinkedToEvent,
  resolveTaskDueDateFields,
} from '../../utils/scheduleEngine';
import {
  addDaysIso,
  compareIsoDates,
  diffCalendarDays,
  formatRelativeOffset,
  isValidIsoDate,
} from '../../utils/temporalBridge';
import { ChangePushComposer } from '../ChangePushComposer';
import { EventPrepPostFields } from '../EventPrepPostFields';
import { MemberMultiSelectPicker } from '../MemberMultiSelectPicker';
import { TaskAssigneeField, TaskAssigneeValue } from '../TaskAssigneeField';
import { ModalActionBar, TdsModal } from '../TdsModal';
import { TdsSwitch } from '../UiPrimitives';

export interface CreateEventModalProps {
  open: boolean;
  snapshot?: AppSnapshot;
  activeTerm: FiscalTerm;
  templates: EventTemplate[];
  today: string;
  onClose: () => void;
  onCreateEvent: (params: {
    title: string;
    description: string;
    location: string;
    startDate: string;
    endDate: string;
    prepLeadDays?: number;
    postSettleDays?: number;
    colorToken?: ColorToken;
    isRecruitingTf: boolean;
    planMeta?: EventPlanMeta;
    templateId?: string;
    initialAssigneeMemberIds?: string[];
  }) => void;
}

export const CreateEventModal: React.FC<CreateEventModalProps> = ({
  open,
  snapshot,
  activeTerm,
  templates,
  today,
  onClose,
  onCreateEvent,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-create-evt-form`;

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [location, setLocation] = useState('');
  const [startDate, setStartDate] = useState(addDaysIso(today, 45));
  const [endDate, setEndDate] = useState(addDaysIso(today, 45));
  const [prepDays, setPrepDays] = useState<number>(DEFAULT_EVENT_PREP_DAYS);
  const [postDays, setPostDays] = useState<number>(DEFAULT_EVENT_POST_DAYS);
  const [category, setCategory] = useState<EventCategory>('ETC');
  const [recruit, setRecruit] = useState(false);
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id || '');
  const [initialAssigneeIds, setInitialAssigneeIds] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setTemplateId(templates[0]?.id || '');
      setInitialAssigneeIds([]);
    }
  }, [open, templates]);

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="새 행사 만들기"
      contextMeta={
        <span className="whitespace-nowrap rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-bold text-ink-secondary">
          {activeTerm.name}
        </span>
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="submit"
              form={formId}
              className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
            >
              행사 생성
            </button>
          }
        />
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          onCreateEvent({
            title: title.trim(),
            description: desc.trim(),
            location: location.trim(),
            startDate,
            endDate: compareIsoDates(endDate, startDate) < 0 ? startDate : endDate,
            prepLeadDays: prepDays,
            postSettleDays: postDays,
            colorToken: getEventColorToken(category),
            isRecruitingTf: recruit,
            planMeta: {
              category,
              purpose: desc.trim(),
              targetAudience: '청년부 전체',
            },
            templateId: templateId || undefined,
            initialAssigneeMemberIds:
              initialAssigneeIds.length > 0 ? initialAssigneeIds : undefined,
          });
          setTitle('');
          setDesc('');
          setLocation('');
          setCategory('ETC');
          setPrepDays(DEFAULT_EVENT_PREP_DAYS);
          setPostDays(DEFAULT_EVENT_POST_DAYS);
          setRecruit(false);
          setInitialAssigneeIds([]);
          onClose();
        }}
        className="space-y-t4"
      >
        <div className="grid grid-cols-1 gap-t3 @min-[380px]:grid-cols-[minmax(0,1fr)_8.5rem]">
          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-new-evt-title`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              행사 이름
            </label>
            <input
              id={`${idPrefix}-new-evt-title`}
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 여름 수련회"
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-semibold outline-none focus:border-brand-primary focus:bg-white sm:text-[14px]"
            />
          </div>
          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-new-evt-cat`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              행사 분류
            </label>
            <select
              id={`${idPrefix}-new-evt-cat`}
              value={category}
              onChange={(e) => setCategory(e.target.value as EventCategory)}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold sm:text-[13px]"
            >
              {EVENT_CATEGORY_LIST.map((cat) => (
                <option key={cat} value={cat}>
                  {EVENT_CATEGORY_META[cat].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-t3 @min-[380px]:grid-cols-2">
          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-new-evt-start`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              시작일 (D-Day)
            </label>
            <input
              id={`${idPrefix}-new-evt-start`}
              type="date"
              required
              value={startDate}
              onChange={(e) => {
                const nextStart = e.target.value;
                setStartDate(nextStart);
                if (
                  isValidIsoDate(nextStart) &&
                  (!isValidIsoDate(endDate) ||
                    compareIsoDates(endDate, nextStart) < 0)
                ) {
                  setEndDate(nextStart);
                }
              }}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold tabular-nums sm:text-[13px]"
            />
          </div>
          <div className="min-w-0">
            <label
              htmlFor={`${idPrefix}-new-evt-end`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              종료일
            </label>
            <input
              id={`${idPrefix}-new-evt-end`}
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold tabular-nums sm:text-[13px]"
            />
          </div>
        </div>

        <EventPrepPostFields
          startDate={startDate}
          endDate={endDate}
          prepLeadDays={prepDays}
          postSettleDays={postDays}
          onChangePrepDays={setPrepDays}
          onChangePostDays={setPostDays}
        />

        <div>
          <label
            htmlFor={`${idPrefix}-new-evt-loc`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            장소 (선택)
          </label>
          <input
            id={`${idPrefix}-new-evt-loc`}
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="예: 본당 3층"
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[16px] sm:text-[13px]"
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-new-evt-tpl`}
            className="mb-t2 block text-[12px] font-semibold text-ink-muted"
          >
            행사 템플릿
          </label>
          <select
            id={`${idPrefix}-new-evt-tpl`}
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold sm:text-[13px]"
          >
            <option value="">빈 행사로 시작</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} (업무 {tpl.tasks.length}건)
              </option>
            ))}
          </select>
        </div>

        {snapshot && (
          <div className="space-y-t2">
            <label className="block text-[12px] font-semibold text-ink-muted">
              담당자 배정 (선택)
            </label>
            <MemberMultiSelectPicker
              snapshot={snapshot}
              activeTerm={activeTerm}
              selectedMemberIds={initialAssigneeIds}
              onChangeSelectedIds={setInitialAssigneeIds}
              compact
              showPushBadge={false}
              searchLabel="행사 담당자 검색"
            />
          </div>
        )}

        <TdsSwitch
          id={`${idPrefix}-new-evt-recruit`}
          checked={recruit}
          onChange={setRecruit}
          label="TF 자원 모집 열기"
        />
      </form>
    </TdsModal>
  );
};

export interface EditEventModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  activeEvent: EventItem | null;
  allEventTasks: TaskItem[];
  onClose: () => void;
  onUpdateEvent: (
    updated: EventItem,
    cascadeTaskDates: boolean,
    pushPayload?: PlanUpdatePushPayload
  ) => void;
  onToast: (message: string) => void;
}

export const EditEventModal: React.FC<EditEventModalProps> = ({
  open,
  snapshot,
  activeTerm,
  currentMember,
  activeEvent,
  allEventTasks,
  onClose,
  onUpdateEvent,
  onToast,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-edit-evt-form`;

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('ETC');
  const [location, setLocation] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [prepDays, setPrepDays] = useState<number>(DEFAULT_EVENT_PREP_DAYS);
  const [postDays, setPostDays] = useState<number>(DEFAULT_EVENT_POST_DAYS);
  const [recruit, setRecruit] = useState(false);
  const [suggestedRolesText, setSuggestedRolesText] = useState('');
  const [cascadeDates, setCascadeDates] = useState(true);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushTargetMode, setPushTargetMode] = useState<'GROUPS' | 'MEMBERS'>(
    'GROUPS'
  );
  const [pushGroups, setPushGroups] = useState<PushAudienceGroup[]>([
    'EVENT_TF',
    'PRESIDENT',
  ]);
  const [pushMemberIds, setPushMemberIds] = useState<string[]>([]);
  const [pushMessage, setPushMessage] = useState('');

  useEffect(() => {
    if (!open || !activeEvent) return;
    setTitle(activeEvent.title);
    setCategory(activeEvent.planMeta?.category || 'ETC');
    setLocation(activeEvent.location);
    setStartDate(activeEvent.startDate);
    setEndDate(activeEvent.endDate);
    setPrepDays(activeEvent.prepLeadDays ?? DEFAULT_EVENT_PREP_DAYS);
    setPostDays(activeEvent.postSettleDays ?? DEFAULT_EVENT_POST_DAYS);
    setRecruit(activeEvent.isRecruitingTf);
    setSuggestedRolesText((activeEvent.customTfRoleSuggestions || []).join(', '));
    setCascadeDates(true);
    setPushEnabled(false);
    setPushTargetMode('GROUPS');
    const hasTfMembers = snapshot.tfAssignments.some(
      (a) => a.eventId === activeEvent.id
    );
    setPushGroups(hasTfMembers ? ['EVENT_TF', 'PRESIDENT'] : ['PRESIDENT']);
    setPushMemberIds([]);
    setPushMessage('');
  }, [open, activeEvent, snapshot.tfAssignments]);

  const linkedTaskCounts = useMemo(() => {
    let linked = 0;
    let independent = 0;
    allEventTasks.forEach((t) => {
      if (isTaskDateLinkedToEvent(t)) linked += 1;
      else independent += 1;
    });
    return { linked, independent };
  }, [allEventTasks]);

  const isStartDateChanged = Boolean(
    activeEvent && startDate && startDate !== activeEvent.startDate
  );

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="행사 일정 · 정보 수정"
      footer={
        activeEvent ? (
          <ModalActionBar
            primary={
              <button
                type="submit"
                form={formId}
                className={`whitespace-nowrap rounded-2xl px-5 py-3 text-[14px] font-bold text-white transition ${
                  pushEnabled
                    ? 'bg-brand-primary hover:bg-brand-primary-hover'
                    : 'bg-ink-primary hover:bg-ink-secondary'
                }`}
              >
                {pushEnabled ? '저장 후 푸시 발송' : '변경 저장'}
              </button>
            }
          />
        ) : undefined
      }
    >
      {activeEvent && (
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            const updatedEvent: EventItem = {
              ...activeEvent,
              title: title.trim() || activeEvent.title,
              location: location.trim(),
              startDate,
              endDate:
                compareIsoDates(endDate, startDate) < 0 ? startDate : endDate,
              prepLeadDays: prepDays,
              postSettleDays: postDays,
              colorToken: getEventColorToken(category),
              isRecruitingTf: recruit,
              customTfRoleSuggestions: (() => {
                const list = Array.from(
                  new Set(
                    suggestedRolesText
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                  )
                );
                return list.length > 0 ? list : undefined;
              })(),
              planMeta: {
                purpose: activeEvent.planMeta?.purpose || activeEvent.description,
                targetAudience:
                  activeEvent.planMeta?.targetAudience || '청년부 전체',
                ...activeEvent.planMeta,
                category,
              },
            };

            let pushPayload: PlanUpdatePushPayload | undefined;
            if (pushEnabled) {
              const recipientMemberIds =
                pushTargetMode === 'MEMBERS'
                  ? Array.from(new Set(pushMemberIds))
                  : resolvePushAudienceMembers(
                      snapshot,
                      activeTerm.id,
                      pushGroups,
                      { eventId: activeEvent.id, excludeMemberId: currentMember.id }
                    ).memberIds;
              if (recipientMemberIds.length === 0) {
                onToast(
                  pushTargetMode === 'MEMBERS'
                    ? '변경 내용 푸시를 받을 회원을 1명 이상 선택해 주세요.'
                    : '변경 내용 푸시를 받을 대상을 1개 이상 선택해 주세요.'
                );
                return;
              }
              const autoSummary = summarizeEventChanges(
                activeEvent,
                updatedEvent
              );
              pushPayload = {
                audienceGroups: pushTargetMode === 'MEMBERS' ? [] : pushGroups,
                recipientMemberIds,
                title: `[계획 변경] ${updatedEvent.title}`,
                body: pushMessage.trim() || autoSummary,
              };
            }

            onUpdateEvent(
              updatedEvent,
              cascadeDates && linkedTaskCounts.linked > 0,
              pushPayload
            );
            onClose();
          }}
          className="space-y-t4"
        >
          <div className="grid grid-cols-1 gap-t3 @min-[380px]:grid-cols-[minmax(0,1fr)_8.5rem]">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-edit-evt-title`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                행사 이름
              </label>
              <input
                id={`${idPrefix}-edit-evt-title`}
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-bold sm:text-[14px]"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-edit-evt-cat`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                행사 분류
              </label>
              <select
                id={`${idPrefix}-edit-evt-cat`}
                value={category}
                onChange={(e) => setCategory(e.target.value as EventCategory)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2.5 text-[16px] font-semibold sm:text-[13px]"
              >
                {EVENT_CATEGORY_LIST.map((cat) => (
                  <option key={cat} value={cat}>
                    {EVENT_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-t3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-edit-evt-start`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                시작일 (D-Day)
              </label>
              <input
                id={`${idPrefix}-edit-evt-start`}
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold tabular-nums sm:text-[13px]"
              />
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-edit-evt-end`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                종료일
              </label>
              <input
                id={`${idPrefix}-edit-evt-end`}
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold tabular-nums sm:text-[13px]"
              />
            </div>
          </div>

          <EventPrepPostFields
            startDate={startDate}
            endDate={endDate}
            prepLeadDays={prepDays}
            postSettleDays={postDays}
            onChangePrepDays={setPrepDays}
            onChangePostDays={setPostDays}
          />

          <div>
            <label
              htmlFor={`${idPrefix}-edit-evt-loc`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              장소
            </label>
            <input
              id={`${idPrefix}-edit-evt-loc`}
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[16px] sm:text-[13px]"
            />
          </div>

          {linkedTaskCounts.linked > 0 && (
            <TdsSwitch
              id={`${idPrefix}-edit-cascade`}
              checked={cascadeDates}
              onChange={setCascadeDates}
              label="연동된 업무 마감일 함께 이동"
              meta={
                isStartDateChanged ? (
                  <>
                    <span className="whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-bold text-brand-primary tabular-nums">
                      연동 {linkedTaskCounts.linked}건
                    </span>
                    {linkedTaskCounts.independent > 0 && (
                      <span className="whitespace-nowrap rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
                        독립 {linkedTaskCounts.independent}건
                      </span>
                    )}
                  </>
                ) : (
                  <span className="whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                    연동 {linkedTaskCounts.linked}건
                  </span>
                )
              }
            />
          )}

          <div className="space-y-t3">
            <TdsSwitch
              id={`${idPrefix}-edit-recruit`}
              checked={recruit}
              onChange={setRecruit}
              label="TF 자원 모집 열기"
            />
            {(recruit || suggestedRolesText.trim().length > 0) && (
              <div className="min-w-0">
                <label className="mb-t2 block text-[12px] font-semibold text-ink-muted">
                  모집 역할 추천 (쉼표 구분)
                </label>
                <input
                  type="text"
                  value={suggestedRolesText}
                  onChange={(e) => setSuggestedRolesText(e.target.value)}
                  placeholder="예: TF장, 프로그램, 차량·음향, 홍보·디자인"
                  className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2 text-[16px] focus:border-brand-primary focus:bg-white focus:outline-none sm:text-[12.5px]"
                />
              </div>
            )}
          </div>

          <ChangePushComposer
            snapshot={snapshot}
            termId={activeTerm.id}
            activeTerm={activeTerm}
            eventId={activeEvent.id}
            currentMemberId={currentMember.id}
            enabled={pushEnabled}
            onChangeEnabled={setPushEnabled}
            targetMode={pushTargetMode}
            onChangeTargetMode={setPushTargetMode}
            selectedGroups={pushGroups}
            onChangeGroups={setPushGroups}
            selectedMemberIds={pushMemberIds}
            onChangeMemberIds={setPushMemberIds}
            message={pushMessage}
            onChangeMessage={setPushMessage}
            autoSummary={summarizeEventChanges(activeEvent, {
              ...activeEvent,
              title: title.trim() || activeEvent.title,
              location: location.trim(),
              startDate,
              endDate:
                compareIsoDates(endDate, startDate) < 0 ? startDate : endDate,
              prepLeadDays: prepDays,
              postSettleDays: postDays,
            })}
          />
        </form>
      )}
    </TdsModal>
  );
};

export const DEFAULT_TASK_DUE_OFFSET_DAYS = -7;

export interface TaskCreateDraft {
  phaseId: string;
  title: string;
  dueDate: string;
  linkToEventDate: boolean;
  assignee: TaskAssigneeValue;
  description: string;
  checklistDrafts: string[];
}

function hasExplicitTaskAssignee(assignee: TaskAssigneeValue): boolean {
  return (
    assignee.assigneeMemberIds.length > 0 ||
    (assignee.ownerKind === 'TF_ROLE' && Boolean(assignee.targetTfRoleId)) ||
    (assignee.ownerKind === 'STANDING_ROLE' &&
      Boolean(assignee.targetStandingRoleId))
  );
}

export function createDefaultTaskDraft(
  event: EventItem,
  phaseId: string
): TaskCreateDraft {
  return {
    phaseId,
    title: '',
    dueDate: addDaysIso(event.startDate, DEFAULT_TASK_DUE_OFFSET_DAYS),
    linkToEventDate: false,
    assignee: { ownerKind: 'INDIVIDUAL', assigneeMemberIds: [] },
    description: '',
    checklistDrafts: [],
  };
}

export function isTaskCreateDraftEmpty(draft: TaskCreateDraft | null): boolean {
  if (!draft) return true;
  return (
    !draft.title.trim() &&
    !draft.description.trim() &&
    draft.checklistDrafts.length === 0 &&
    !draft.linkToEventDate &&
    !hasExplicitTaskAssignee(draft.assignee)
  );
}

export function countTaskDraftDetails(draft: TaskCreateDraft | null): number {
  if (!draft) return 0;
  let count = 0;
  if (draft.description.trim()) count += 1;
  count += draft.checklistDrafts.length;
  if (draft.linkToEventDate) count += 1;
  if (hasExplicitTaskAssignee(draft.assignee)) count += 1;
  return count;
}

export function buildTaskFromDraft(params: {
  activeEvent: EventItem;
  draft: TaskCreateDraft;
  fallbackPhaseId: string;
  nextSortOrder: number;
  extraChecklistText?: string;
}): TaskItem | null {
  const {
    activeEvent,
    draft,
    fallbackPhaseId,
    nextSortOrder,
    extraChecklistText,
  } = params;
  const trimmedTitle = draft.title.trim();
  if (!trimmedTitle) return null;

  const nowIso = new Date().toISOString();
  const due =
    draft.dueDate || addDaysIso(activeEvent.startDate, DEFAULT_TASK_DUE_OFFSET_DAYS);
  const uniqueAssignees = Array.from(new Set(draft.assignee.assigneeMemberIds));
  const rawChecklistTexts = [...draft.checklistDrafts];
  if (extraChecklistText?.trim()) {
    rawChecklistTexts.push(extraChecklistText.trim());
  }
  const checklist = rawChecklistTexts
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({
      id: createId('chk'),
      text,
      done: false,
    }));

  return {
    id: createId('task'),
    eventId: activeEvent.id,
    phaseId: draft.phaseId || fallbackPhaseId,
    title: trimmedTitle,
    description: draft.description.trim(),
    ownerKind: draft.assignee.ownerKind,
    targetStandingRoleId:
      draft.assignee.ownerKind === 'STANDING_ROLE'
        ? draft.assignee.targetStandingRoleId
        : undefined,
    targetTfRoleId:
      draft.assignee.ownerKind === 'TF_ROLE'
        ? draft.assignee.targetTfRoleId
        : undefined,
    assigneeMemberIds:
      uniqueAssignees.length > 0 ? uniqueAssignees : undefined,
    assigneeMemberId: uniqueAssignees[0] || undefined,
    ...resolveTaskDueDateFields(
      activeEvent.startDate,
      due,
      draft.linkToEventDate
    ),
    status: 'TODO',
    requiresHandoff: false,
    handoffStatus: 'NONE',
    checklist,
    attachments: [],
    sortOrder: nextSortOrder,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface CreateTaskModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  activeEvent: EventItem | null;
  phases: PhaseDef[];
  draft: TaskCreateDraft | null;
  nextSortOrder: number;
  onChangeDraft: (updater: (prev: TaskCreateDraft) => TaskCreateDraft) => void;
  onClose: () => void;
  onCreateTask: (task: TaskItem) => void;
  onSubmitted: () => void;
}

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  open,
  snapshot,
  activeTerm,
  activeEvent,
  phases,
  draft,
  nextSortOrder,
  onChangeDraft,
  onClose,
  onCreateTask,
  onSubmitted,
}) => {
  const idPrefix = useId();
  const formId = `${idPrefix}-create-task-form`;

  const [checklistInput, setChecklistInput] = useState('');
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const checklistInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    setChecklistInput('');
    const hasTitle = Boolean(draft?.title.trim());
    requestAnimationFrame(() => {
      if (hasTitle) {
        descriptionInputRef.current?.focus();
      } else {
        titleInputRef.current?.focus();
      }
    });
  }, [open, draft]);

  const handleAddChecklistDraft = () => {
    const trimmed = checklistInput.trim();
    if (!trimmed) return;
    onChangeDraft((prev) => ({
      ...prev,
      checklistDrafts: [...prev.checklistDrafts, trimmed],
    }));
    setChecklistInput('');
    checklistInputRef.current?.focus();
  };

  const handleRemoveChecklistDraft = (index: number) => {
    onChangeDraft((prev) => ({
      ...prev,
      checklistDrafts: prev.checklistDrafts.filter((_, i) => i !== index),
    }));
  };

  const handleChecklistKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleAddChecklistDraft();
    }
  };

  const handleClose = () => {
    const pending = checklistInput.trim();
    if (pending) {
      onChangeDraft((prev) => ({
        ...prev,
        checklistDrafts: [...prev.checklistDrafts, pending],
      }));
    }
    setChecklistInput('');
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !draft) return;
    const task = buildTaskFromDraft({
      activeEvent,
      draft,
      fallbackPhaseId: phases[0]?.id || '',
      nextSortOrder,
      extraChecklistText: checklistInput,
    });
    if (!task) return;
    onCreateTask(task);
    setChecklistInput('');
    onSubmitted();
  };

  return (
    <TdsModal
      open={open}
      onClose={handleClose}
      title="새 업무 추가"
      contextMeta={
        activeEvent ? (
          <span className="truncate font-semibold text-ink-secondary">
            {activeEvent.title}
          </span>
        ) : undefined
      }
      footer={
        <ModalActionBar
          primary={
            <button
              type="submit"
              form={formId}
              className="whitespace-nowrap rounded-2xl bg-brand-primary px-5 py-3 text-[14px] font-bold text-white transition hover:bg-brand-primary-hover"
            >
              업무 등록
            </button>
          }
        />
      }
    >
      {draft && (
        <form id={formId} onSubmit={handleSubmit} className="space-y-t3">
          <div>
            <label
              htmlFor={`${idPrefix}-nt-title`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              업무 제목
            </label>
            <input
              ref={titleInputRef}
              id={`${idPrefix}-nt-title`}
              type="text"
              required
              value={draft.title}
              onChange={(e) => {
                const value = e.target.value;
                onChangeDraft((prev) => ({ ...prev, title: value }));
              }}
              placeholder="예: 차량 대절 예약"
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] font-semibold sm:text-[14px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-t3 @min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-phase`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                업무 단계
              </label>
              <select
                id={`${idPrefix}-nt-phase`}
                value={draft.phaseId}
                onChange={(e) => {
                  const value = e.target.value;
                  onChangeDraft((prev) => ({ ...prev, phaseId: value }));
                }}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold sm:text-[13px]"
              >
                {phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label
                htmlFor={`${idPrefix}-nt-due`}
                className="mb-t2 block text-[12px] font-semibold text-ink-muted"
              >
                마감일
              </label>
              <input
                id={`${idPrefix}-nt-due`}
                type="date"
                required
                value={draft.dueDate}
                onChange={(e) => {
                  const value = e.target.value;
                  onChangeDraft((prev) => ({ ...prev, dueDate: value }));
                }}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] font-semibold tabular-nums sm:text-[13px]"
              />
            </div>
          </div>

          <TdsSwitch
            id={`${idPrefix}-nt-link-event`}
            checked={draft.linkToEventDate}
            onChange={(checked) =>
              onChangeDraft((prev) => ({ ...prev, linkToEventDate: checked }))
            }
            label="행사 일정과 연동"
            meta={
              draft.linkToEventDate && activeEvent ? (
                <span className="inline-flex items-center gap-t1 whitespace-nowrap rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-primary tabular-nums">
                  <Link2 className="h-3 w-3 shrink-0" />
                  <span>
                    행사{' '}
                    {formatRelativeOffset(
                      diffCalendarDays(
                        activeEvent.startDate,
                        draft.dueDate || activeEvent.startDate
                      )
                    )}
                  </span>
                </span>
              ) : undefined
            }
          />

          <TaskAssigneeField
            snapshot={snapshot}
            activeTerm={activeTerm}
            eventId={activeEvent?.id}
            frameless
            value={draft.assignee}
            onChange={(assignee) =>
              onChangeDraft((prev) => ({ ...prev, assignee }))
            }
          />

          <div className="border-t border-surface-recessed pt-4">
            <label
              htmlFor={`${idPrefix}-nt-desc`}
              className="mb-t2 block text-[12px] font-semibold text-ink-muted"
            >
              상세 메모
            </label>
            <textarea
              ref={descriptionInputRef}
              id={`${idPrefix}-nt-desc`}
              rows={3}
              value={draft.description}
              onChange={(e) => {
                const value = e.target.value;
                onChangeDraft((prev) => ({ ...prev, description: value }));
              }}
              placeholder="메모 입력"
              className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
            />
          </div>

          <div className="border-t border-surface-recessed pt-4">
            <div className="mb-t2 flex items-center justify-between gap-t2">
              <label
                htmlFor={`${idPrefix}-nt-checklist`}
                className="inline-flex items-center gap-t1 text-[12px] font-semibold text-ink-muted"
              >
                <ListChecks className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                <span>체크리스트</span>
              </label>
              {draft.checklistDrafts.length > 0 && (
                <span className="text-[11px] font-bold text-brand-primary tabular-nums">
                  {draft.checklistDrafts.length}건
                </span>
              )}
            </div>

            {draft.checklistDrafts.length > 0 && (
              <ul className="mb-t2 space-y-t1">
                {draft.checklistDrafts.map((itemText, index) => (
                  <li
                    key={`${index}-${itemText}`}
                    className="flex items-center justify-between gap-t2 rounded-xl border border-[#EAEFF4] bg-surface-subtle px-3 py-2"
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-[4px] border border-[#CBD5E1] bg-white"
                    />
                    <span className="min-w-0 flex-1 break-words text-[13px] font-medium text-ink-primary">
                      {itemText}
                    </span>
                    <button
                      type="button"
                      aria-label="체크 항목 삭제"
                      onClick={() => handleRemoveChecklistDraft(index)}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-white hover:text-ink-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center gap-t2">
              <input
                ref={checklistInputRef}
                id={`${idPrefix}-nt-checklist`}
                type="text"
                value={checklistInput}
                onChange={(e) => setChecklistInput(e.target.value)}
                onKeyDown={handleChecklistKeyDown}
                placeholder="항목 입력 후 Enter"
                className="min-w-0 flex-1 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[16px] text-ink-primary outline-none focus:border-brand-primary focus:bg-white sm:text-[13px]"
              />
              <button
                type="button"
                onClick={handleAddChecklistDraft}
                disabled={!checklistInput.trim()}
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-2 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>추가</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </TdsModal>
  );
};
