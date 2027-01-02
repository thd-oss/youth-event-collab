import {
  AppSnapshot,
  FiscalTerm,
  Member,
  OrgChartConfig,
} from '../types/domain';
import { buildDefaultDepartmentBylaws } from '../constants/defaultBylaws';
import {
  canManageDayRunSheet,
  canViewEventContent,
  canViewOrgChart,
} from './permissions';
import {
  resolveRunSheetAssigneeLabel,
  RUN_SHEET_SLOT_META,
} from './runSheetUtils';
import {
  buildFallbackOrgChart,
  filterDisplayExecutiveRoles,
  formatOrgChartAsText,
} from './orgChartDisplay';
import {
  getTermRotationSchedules,
  resolveRotationSlot,
  ROTATION_CADENCE_LABEL,
} from './rotationEngine';
import {
  resolveMeetingEtcAgendas,
  resolveMeetingEventOpinionDateLabel,
} from './meetingMergeUtils';
import {
  addDaysIso,
  compareIsoDates,
  formatDDayLabel,
  formatKoreanDateRange,
  formatKoreanShortDate,
  todayPlainDateIso,
} from './temporalBridge';

export type CollabAiContextScopeKey =
  | 'events'
  | 'orgChart'
  | 'rotations'
  | 'meetings'
  | 'bylaws';

export interface CollabAiContextOptions {
  scopes: Record<CollabAiContextScopeKey, boolean>;
  includeMeetingTranscripts?: boolean;
  includeAllTerms?: boolean;
}

export interface CollabAiContextSummary {
  contextText: string;
  charLength: number;
  truncated: boolean;
  counts: {
    events: number;
    mokjangs: number;
    rotations: number;
    meetings: number;
    hasBylaws: boolean;
    orgChartRestricted: boolean;
  };
}

export const DEFAULT_COLLAB_AI_SCOPES: Record<CollabAiContextScopeKey, boolean> =
  {
    events: true,
    orgChart: true,
    rotations: true,
    meetings: true,
    bylaws: true,
  };

const MAX_TOTAL_CONTEXT_CHARS = 110_000;
const MAX_OPEN_TASKS_PER_EVENT = 12;
const MAX_CHECKLIST_ITEMS_PER_TASK = 6;
const MAX_PAST_ROTATION_SLOTS = 2;
const MAX_UPCOMING_ROTATION_SLOTS = 40;
const MAX_TRANSCRIPT_MEETINGS = 2;
const MAX_TRANSCRIPT_CHARS_PER_MEETING = 3_000;

function formatCompactDateFromIso(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function buildDisplayExecutiveRoleGroups(
  snapshot: AppSnapshot,
  termId: string,
  orgChart: OrgChartConfig,
  memberById: Map<string, Member>
) {
  const termRoles = snapshot.standingRoles
    .filter((r) => r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const roleGroups = termRoles.map((role) => ({
    role,
    members: snapshot.memberStandingRoles
      .filter((msr) => msr.termId === termId && msr.standingRoleId === role.id)
      .map((msr) => memberById.get(msr.memberId))
      .filter((m): m is Member => Boolean(m)),
  }));
  return filterDisplayExecutiveRoles(roleGroups, orgChart);
}

/**
 * 현재 사용자가 열람 권한을 가진 협업 앱 스냅샷을 AI 질의·광고문구 생성용
 * 읽기 전용 평문 컨텍스트로 직렬화한다.
 * - inviteCodes, icalToken, driveFolderPermissions, 이메일, 회계 원장/영수증은 원천 제외한다.
 * - 숨김 조직도 비권한자에게는 조직도 내용을 절대 포함하지 않는다.
 */
export function buildCollabKnowledgeContext(params: {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  options?: Partial<CollabAiContextOptions>;
  todayIso?: string;
}): CollabAiContextSummary {
  const { snapshot, activeTerm, currentMember, options } = params;
  const todayIso = params.todayIso || todayPlainDateIso();
  const scopes: Record<CollabAiContextScopeKey, boolean> = {
    ...DEFAULT_COLLAB_AI_SCOPES,
    ...(options?.scopes || {}),
  };
  const includeTranscripts = Boolean(options?.includeMeetingTranscripts);
  const includeAllTerms = Boolean(options?.includeAllTerms);

  const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
  const eventById = new Map(snapshot.events.map((e) => [e.id, e]));
  const tfRoleById = new Map(snapshot.tfRoles.map((r) => [r.id, r]));
  const termById = new Map(snapshot.terms.map((t) => [t.id, t]));

  const sections: string[] = [];

  // 공통 헤더 (개인 이메일·토큰·초대코드 제외)
  sections.push(
    [
      '## 기본 정보',
      `- 공동체: ${snapshot.workspace.name}`,
      `- 활성 회기: ${activeTerm.name} (${activeTerm.startDate} ~ ${activeTerm.endDate})`,
      `- 기준일: ${todayIso} (${formatKoreanShortDate(todayIso)})`,
      `- 요청자: ${currentMember.name}`,
    ].join('\n')
  );

  // 1. 행사 · TF · 업무
  let eventCount = 0;
  if (scopes.events) {
    const targetEvents = snapshot.events
      .filter((e) => includeAllTerms || e.termId === activeTerm.id)
      .sort((a, b) => compareIsoDates(a.startDate, b.startDate));
    eventCount = targetEvents.length;

    const lines: string[] = [
      `## 행사 · TF · 업무 (${targetEvents.length}건)`,
    ];
    if (targetEvents.length === 0) {
      lines.push('등록된 행사가 없습니다.');
    } else {
      targetEvents.forEach((evt) => {
        const termName =
          includeAllTerms ? termById.get(evt.termId)?.name : undefined;
        const dateSpan =
          formatKoreanDateRange(evt.startDate, evt.endDate) || evt.startDate;
        const dday = formatDDayLabel(evt.startDate, todayIso);
        const headMeta = [
          termName ? `${termName}` : '',
          `${dateSpan} (${dday})`,
          evt.location ? `장소: ${evt.location}` : '',
          evt.status ? `상태: ${evt.status}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        lines.push(`\n### ${evt.title}`);
        lines.push(`- 일정·장소: ${headMeta}`);

        const detailMeta = [
          typeof evt.planMeta?.estimatedBudgetKrw === 'number' &&
          evt.planMeta.estimatedBudgetKrw > 0
            ? `예상예산: ${evt.planMeta.estimatedBudgetKrw.toLocaleString('ko-KR')}원`
            : '',
          typeof evt.planMeta?.expectedHeadcount === 'number' &&
          evt.planMeta.expectedHeadcount > 0
            ? `예상인원: ${evt.planMeta.expectedHeadcount}명`
            : '',
          evt.planMeta?.targetAudience?.trim()
            ? `대상: ${evt.planMeta.targetAudience.trim()}`
            : '',
          evt.isRecruitingTf ? 'TF 모집 중' : '',
        ]
          .filter(Boolean)
          .join(' | ');
        if (detailMeta) lines.push(`- 규모: ${detailMeta}`);
        if (evt.description?.trim()) {
          lines.push(`- 설명: ${evt.description.trim().replace(/\s+/g, ' ')}`);
        }

        const assigns = snapshot.tfAssignments.filter(
          (a) => a.eventId === evt.id
        );
        if (assigns.length > 0) {
          const tfSummary = assigns
            .map((a) => {
              const memberName = memberById.get(a.memberId)?.name || '미지정';
              const roleName =
                tfRoleById.get(a.tfRoleId)?.name || '팀원';
              const leadMark = a.isTfLead ? '(팀장)' : '';
              return `${roleName}: ${memberName}${leadMark}`;
            })
            .join(', ');
          lines.push(`- TF 배정 (${assigns.length}명): ${tfSummary}`);
        }

        const canViewEvt = canViewEventContent(
          snapshot,
          activeTerm.id,
          evt.id,
          currentMember.id
        );
        const evtTasks = canViewEvt
          ? snapshot.tasks.filter((t) => t.eventId === evt.id)
          : [];
        if (evtTasks.length > 0) {
          const doneCount = evtTasks.filter((t) => t.status === 'DONE').length;
          lines.push(`- 업무 진행: ${doneCount}/${evtTasks.length} 완료`);
          const openTasks = evtTasks
            .filter((t) => t.status !== 'DONE')
            .sort((a, b) => compareIsoDates(a.dueDate, b.dueDate))
            .slice(0, MAX_OPEN_TASKS_PER_EVENT);
          openTasks.forEach((task) => {
            const owner = task.assigneeMemberId
              ? memberById.get(task.assigneeMemberId)?.name
              : undefined;
            const roleLabel = task.targetTfRoleId
              ? tfRoleById.get(task.targetTfRoleId)?.name
              : undefined;
            const tMeta = [
              task.dueDate ? `마감 ${task.dueDate}` : '',
              owner || roleLabel || '',
            ]
              .filter(Boolean)
              .join(' · ');
            lines.push(
              `  - [미완료] ${task.title}${tMeta ? ` (${tMeta})` : ''}`
            );
            const checklist = (task.checklist || []).slice(
              0,
              MAX_CHECKLIST_ITEMS_PER_TASK
            );
            checklist.forEach((ci) => {
              lines.push(`    · [${ci.done ? 'x' : ' '}] ${ci.text}`);
            });
          });
        }
      });
    }
    sections.push(lines.join('\n'));
  }

  // 2. 조직도 (숨김 권한 재검증 필수)
  let mokjangCount = 0;
  let orgChartRestricted = false;
  if (scopes.orgChart) {
    const rawOrg = snapshot.orgChart;
    const allowedToView = canViewOrgChart(
      snapshot,
      activeTerm.id,
      currentMember.id
    );
    const looksRedacted = Boolean(
      rawOrg?.isLocked && rawOrg.mokjangUnits.length === 0
    );
    if (!allowedToView || looksRedacted) {
      orgChartRestricted = true;
    } else {
      const orgChart = rawOrg || buildFallbackOrgChart(activeTerm.id);
      mokjangCount = orgChart.mokjangUnits.length;
      const displayRoleGroups = buildDisplayExecutiveRoleGroups(
        snapshot,
        activeTerm.id,
        orgChart,
        memberById
      );
      const orgText = formatOrgChartAsText({
        workspaceName: snapshot.workspace.name,
        termName: activeTerm.name,
        orgChart,
        displayRoleGroups,
        members: snapshot.members,
      });
      sections.push(`## 조직도\n${orgText}`);
    }
  }

  // 3. 정기 순번표
  let rotationCount = 0;
  if (scopes.rotations) {
    const schedules = getTermRotationSchedules(snapshot, activeTerm);
    rotationCount = schedules.length;
    const lines: string[] = [`## 정기 순번표 (${schedules.length}종)`];
    if (schedules.length === 0) {
      lines.push('등록된 순번표가 없습니다.');
    } else {
      schedules.forEach((sch) => {
        const cadenceLabel = ROTATION_CADENCE_LABEL[sch.cadence] || sch.cadence;
        lines.push(`\n### ${sch.title} (${cadenceLabel})`);
        const sortedSlots = [...(sch.slots || [])].sort((a, b) =>
          compareIsoDates(a.dateIso || '', b.dateIso || '')
        );
        const pastSlots = sortedSlots
          .filter((s) => s.dateIso && compareIsoDates(s.dateIso, todayIso) < 0)
          .slice(-MAX_PAST_ROTATION_SLOTS);
        const upcomingSlots = sortedSlots
          .filter((s) => !s.dateIso || compareIsoDates(s.dateIso, todayIso) >= 0)
          .slice(0, MAX_UPCOMING_ROTATION_SLOTS);
        const selected = [...pastSlots, ...upcomingSlots];
        if (selected.length === 0) {
          lines.push('- 배정된 순번이 없습니다.');
        } else {
          selected.forEach((slot) => {
            const resolved = resolveRotationSlot(snapshot.members, slot);
            const dateLabel = slot.dateIso
              ? `${slot.dateIso} (${formatKoreanShortDate(slot.dateIso)})`
              : slot.label || '일정 미정';
            const assigneeLabel = resolved.isSkipped
              ? '휴회/없음'
              : resolved.isEmpty
              ? '미배정'
              : resolved.displayName;
            lines.push(`- ${dateLabel}: ${assigneeLabel}`);
          });
        }
      });
    }
    sections.push(lines.join('\n'));
  }

  // 4. 회의록 (월례회 · TF)
  let meetingCount = 0;
  if (scopes.meetings) {
    const targetNotes = (snapshot.meetingNotes || [])
      .filter((n) => includeAllTerms || n.termId === activeTerm.id)
      .filter((n) => {
        if (n.scope === 'MONTHLY') return true;
        return Boolean(
          n.eventId &&
            canViewEventContent(
              snapshot,
              activeTerm.id,
              n.eventId,
              currentMember.id
            )
        );
      })
      .sort((a, b) => compareIsoDates(b.meetingDate, a.meetingDate));
    meetingCount = targetNotes.length;
    const lines: string[] = [`## 회의록 (${targetNotes.length}건)`];
    if (targetNotes.length === 0) {
      lines.push('등록된 회의록이 없습니다.');
    } else {
      let transcriptIncluded = 0;
      targetNotes.forEach((note) => {
        const scopeLabel =
          note.scope === 'EVENT_TF'
            ? `${eventById.get(note.eventId || '')?.title || '행사'} TF`
            : '월례회';
        const attendees = (note.attendeeMemberIds || [])
          .map((id) => memberById.get(id)?.name)
          .filter(Boolean)
          .join(', ');
        lines.push(`\n### ${note.title} [${scopeLabel}]`);
        lines.push(
          `- 일시: ${note.meetingDate}${
            note.location ? ` | 장소: ${note.location}` : ''
          }`
        );
        if (attendees) lines.push(`- 참석: ${attendees}`);
        if (note.summary?.trim()) {
          lines.push(`- 요약: ${note.summary.trim()}`);
        }
        if (note.agendaItems?.length > 0) {
          lines.push(`- 안건: ${note.agendaItems.join(' / ')}`);
        }
        if (note.eventOpinions && note.eventOpinions.length > 0) {
          lines.push('- 행사별 의견:');
          note.eventOpinions.forEach((op) => {
            const kindLabel =
              op.kind === 'FEEDBACK'
                ? '피드백'
                : op.kind === 'BRIEFING'
                ? '브리핑'
                : '안건';
            const dateLabel = resolveMeetingEventOpinionDateLabel(op, eventById);
            const titleWithDate = dateLabel
              ? `${op.eventTitle} (${dateLabel})`
              : op.eventTitle;
            lines.push(
              `  · [${kindLabel}] ${titleWithDate}: ${op.opinion.trim() || '(기록 없음)'}`
            );
          });
        }
        const etcItems = resolveMeetingEtcAgendas(note);
        if (etcItems.length > 0) {
          lines.push('- 기타 안건:');
          etcItems.forEach((item, idx) => {
            lines.push(
              `  · ${idx + 1}. ${item.title.trim() || `안건 ${idx + 1}`}: ${
                item.content.trim() || '(기록 없음)'
              }`
            );
          });
        }
        if (note.roleNotes && note.roleNotes.length > 0) {
          const filledRoles = note.roleNotes.filter(
            (rn) => rn.memo.trim() || rn.checklist.length > 0
          );
          if (filledRoles.length > 0) {
            lines.push('- 역할별 논의:');
            filledRoles.forEach((rn) => {
              lines.push(`  · [${rn.roleLabel}]`);
              rn.checklist.forEach((ci) => {
                lines.push(`    - [${ci.done ? 'x' : ' '}] ${ci.text}`);
              });
              if (rn.memo.trim()) {
                lines.push(`    - 메모: ${rn.memo.trim()}`);
              }
            });
          }
        }
        if (note.decisions?.length > 0) {
          lines.push('- 결정사항:');
          note.decisions.forEach((d) => lines.push(`  · ${d}`));
        }
        if (note.actionItems?.length > 0) {
          lines.push('- 후속 할 일:');
          note.actionItems.forEach((ai) => {
            const owner = ai.ownerMemberId
              ? memberById.get(ai.ownerMemberId)?.name || ai.ownerNameHint
              : ai.ownerNameHint;
            const meta = [owner, ai.dueDate].filter(Boolean).join(' · ');
            lines.push(
              `  · [${ai.done ? 'x' : ' '}] ${ai.text}${meta ? ` (${meta})` : ''}`
            );
          });
        }
        if (note.body?.trim()) {
          lines.push(`- 상세 내용: ${note.body.trim().slice(0, 1500)}`);
        }
        if (
          includeTranscripts &&
          transcriptIncluded < MAX_TRANSCRIPT_MEETINGS &&
          note.transcript?.trim()
        ) {
          transcriptIncluded += 1;
          lines.push(
            `- 녹취록 일부:\n${note.transcript
              .trim()
              .slice(0, MAX_TRANSCRIPT_CHARS_PER_MEETING)}`
          );
        }
      });
    }
    sections.push(lines.join('\n'));
  }

  // 5. 청년부 회칙 · 목장 사역비 집행규정
  let hasBylaws = false;
  if (scopes.bylaws) {
    const bylaws = snapshot.bylaws || buildDefaultDepartmentBylaws();
    hasBylaws = Boolean(bylaws?.content?.trim());
    const lines: string[] = [
      `## 청년부 회칙 (v${bylaws.version}${
        bylaws.updatedAt ? ` · 최근 개정 ${formatCompactDateFromIso(bylaws.updatedAt)}` : ''
      })`,
      bylaws.content.trim(),
    ];
    if (snapshot.ministryBudgetPolicy) {
      const pol = snapshot.ministryBudgetPolicy;
      lines.push(
        `\n## 목장 사역비 집행규정 (정산 기한 ${pol.settlementDeadlineDays}일 이내)`
      );
      if (pol.summary?.trim()) lines.push(pol.summary.trim());
      (pol.clauses || []).forEach((cl) => {
        lines.push(`- [${cl.category}] ${cl.title}: ${cl.detail}`);
      });
    }
    sections.push(lines.join('\n'));
  }

  // 6. 예정 당일 런시트 (향후 14일, 권한 범위 내)
  const canManageRunSheet = canManageDayRunSheet(
    snapshot,
    activeTerm.id,
    currentMember.id
  );
  const horizonIso = addDaysIso(todayIso, 14);
  const upcomingRunSheetItems = (snapshot.dayRunSheetItems || [])
    .filter((item) => item.termId === activeTerm.id)
    .filter(
      (item) =>
        compareIsoDates(item.dateIso, todayIso) >= 0 &&
        compareIsoDates(item.dateIso, horizonIso) <= 0
    )
    .filter(
      (item) =>
        canManageRunSheet || item.assigneeMemberId === currentMember.id
    )
    .sort(
      (a, b) =>
        compareIsoDates(a.dateIso, b.dateIso) || a.sortOrder - b.sortOrder
    );
  if (upcomingRunSheetItems.length > 0) {
    const rsLines: string[] = [
      `## 예정 당일 런시트 (향후 14일 · ${upcomingRunSheetItems.length}건)`,
    ];
    upcomingRunSheetItems.forEach((item) => {
      const slotLabel = RUN_SHEET_SLOT_META[item.slot]?.shortLabel || '예배 전';
      const timePart = item.timeLabel?.trim() ? ` ${item.timeLabel.trim()}` : '';
      const assignee = resolveRunSheetAssigneeLabel(item, memberById);
      const statusPart = item.done ? '[완료]' : '[예정]';
      rsLines.push(
        `- ${item.dateIso} (${slotLabel}${timePart}) ${statusPart} ${item.title}${
          assignee ? ` — 담당: ${assignee}` : ''
        }${item.note?.trim() ? ` (${item.note.trim()})` : ''}`
      );
    });
    sections.push(rsLines.join('\n'));
  }

  let contextText = sections.join('\n\n').trim();
  let truncated = false;
  if (contextText.length > MAX_TOTAL_CONTEXT_CHARS) {
    contextText =
      contextText.slice(0, MAX_TOTAL_CONTEXT_CHARS) +
      '\n\n...(데이터 길이 상한으로 뒷부분이 생략되었습니다.)';
    truncated = true;
  }

  return {
    contextText,
    charLength: contextText.length,
    truncated,
    counts: {
      events: eventCount,
      mokjangs: mokjangCount,
      rotations: rotationCount,
      meetings: meetingCount,
      hasBylaws,
      orgChartRestricted,
    },
  };
}
