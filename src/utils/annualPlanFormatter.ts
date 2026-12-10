import { AppSnapshot, EventItem, FiscalTerm } from '../types/domain';
import { computeAnnualPlanColumnLayout } from '../finance/utils/printTableColumnSizer';
import { getEventProgress } from './scheduleEngine';
import {
  getTermRotationSchedules,
  resolveRotationSlot,
  ROTATION_CADENCE_LABEL,
} from './rotationEngine';
import {
  EVENT_CATEGORY_META,
  generateEventTags,
  getEventOwnerSummaryText,
  getQuarterInfo,
  hasEventLeadOrExecOwner,
} from './planTagEngine';
import {
  compareIsoDates,
  formatKoreanShortDate,
  todayPlainDateIso,
} from './temporalBridge';

export function formatKrw(amount?: number): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return '-';
  }
  return `${amount.toLocaleString('ko-KR')}원`;
}

export function formatDateRangeShort(startDate: string, endDate: string): string {
  const s = formatKoreanShortDate(startDate);
  if (!endDate || endDate === startDate) return s;
  return `${s} ~ ${formatKoreanShortDate(endDate)}`;
}

export interface AnnualPlanStats {
  totalEvents: number;
  assignedCount: number;
  missingLeadCount: number;
  recruitingTfCount: number;
  totalBudgetKrw: number;
  totalHeadcount: number;
}

export function buildAnnualPlanStats(
  snapshot: AppSnapshot,
  activeTermId: string,
  events: EventItem[]
): AnnualPlanStats {
  let assignedCount = 0;
  let missingLeadCount = 0;
  let recruitingTfCount = 0;
  let totalBudgetKrw = 0;
  let totalHeadcount = 0;

  events.forEach((evt) => {
    const hasLead = hasEventLeadOrExecOwner(snapshot, activeTermId, evt);
    if (hasLead) {
      assignedCount += 1;
    } else {
      missingLeadCount += 1;
    }
    if (evt.isRecruitingTf) {
      recruitingTfCount += 1;
    }
    totalBudgetKrw += evt.planMeta?.estimatedBudgetKrw || 0;
    totalHeadcount += evt.planMeta?.expectedHeadcount || 0;
  });

  return {
    totalEvents: events.length,
    assignedCount,
    missingLeadCount,
    recruitingTfCount,
    totalBudgetKrw,
    totalHeadcount,
  };
}

function getSortedEvents(events: EventItem[]): EventItem[] {
  return [...events].sort((a, b) => compareIsoDates(a.startDate, b.startDate));
}

/**
 * 카톡·주보 공지용 / 노션·회의록 마크다운용 자동 텍스트 서식 생성
 */
export function formatAnnualPlanText(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[],
  preset: 'kakao' | 'markdown'
): string {
  const sorted = getSortedEvents(events);
  const stats = buildAnnualPlanStats(snapshot, activeTerm.id, sorted);
  const author = activeTerm.planAuthorLabel || `${snapshot.workspace.name} 임원단`;

  if (preset === 'kakao') {
    const lines: string[] = [];
    lines.push(`[${snapshot.workspace.name} · ${activeTerm.name} 연간 행사 계획안]`);
    if (activeTerm.themeTitle) {
      lines.push(`표어: ${activeTerm.themeTitle}`);
    }
    if (activeTerm.annualGoal) {
      lines.push(`목표: ${activeTerm.annualGoal}`);
    }
    lines.push(
      `총 ${stats.totalEvents}개 행사 (담당 확정 ${stats.assignedCount}건${
        stats.recruitingTfCount > 0 ? ` · TF 모집 중 ${stats.recruitingTfCount}건` : ''
      })${
        stats.totalBudgetKrw > 0 ? ` · 총 예상 예산 ${formatKrw(stats.totalBudgetKrw)}` : ''
      }`
    );
    lines.push('');

    let currentQuarterKey = '';
    sorted.forEach((evt) => {
      const q = getQuarterInfo(evt.startDate);
      const qKey = `${q.year}년 ${q.quarterLabel}`;
      if (qKey !== currentQuarterKey) {
        if (currentQuarterKey) lines.push('');
        lines.push(`■ ${qKey}`);
        currentQuarterKey = qKey;
      }

      const catLabel = evt.planMeta?.category
        ? EVENT_CATEGORY_META[evt.planMeta.category].label
        : '행사';
      const tags = generateEventTags(snapshot, activeTerm.id, evt);
      const dateText = formatDateRangeShort(evt.startDate, evt.endDate);

      lines.push(`• [${q.monthLabel}] ${evt.title} (${catLabel})`);
      lines.push(
        `  - 일시/장소: ${dateText}${evt.location ? ` / ${evt.location}` : ''}`
      );
      if (evt.planMeta?.targetAudience || evt.planMeta?.expectedHeadcount) {
        lines.push(
          `  - 대상/인원: ${evt.planMeta?.targetAudience || '청년부 전체'}${
            evt.planMeta?.expectedHeadcount ? ` (약 ${evt.planMeta.expectedHeadcount}명)` : ''
          }${
            evt.planMeta?.estimatedBudgetKrw
              ? ` · 예산 ${formatKrw(evt.planMeta.estimatedBudgetKrw)}`
              : ''
          }`
        );
      }
      if (evt.planMeta?.purpose || evt.description) {
        lines.push(`  - 목적: ${evt.planMeta?.purpose || evt.description}`);
      }
      if (tags.length > 0) {
        lines.push(`  - 태그: ${tags.map((t) => t.label).join(' ')}`);
      }
    });

    const termRotations = getTermRotationSchedules(snapshot, activeTerm);
    if (termRotations.length > 0) {
      lines.push('');
      lines.push('■ 정기 사역 순번표');
      termRotations.forEach((sched) => {
        const entries = sched.slots
          .map((slot) => {
            const r = resolveRotationSlot(snapshot.members, slot);
            if (r.isEmpty) return null;
            const relay =
              r.viaLeaderRelay && r.notifyLeader
                ? `(${r.notifyLeader.name} 목자 전달)`
                : '';
            return `${slot.label} ${r.displayName}${relay}`;
          })
          .filter((x): x is string => Boolean(x));
        if (entries.length > 0) {
          lines.push(`• ${sched.title}: ${entries.join(' / ')}`);
        }
      });
    }

    lines.push('');
    lines.push(`작성: ${author} (${todayPlainDateIso()})`);
    return lines.join('\n');
  }

  // Markdown (노션 / 회의록 / 문서 정리용)
  const lines: string[] = [];
  lines.push(`# ${snapshot.workspace.name} ${activeTerm.name} 연간 행사 계획안`);
  lines.push('');
  if (activeTerm.themeTitle) lines.push(`> **표어**: ${activeTerm.themeTitle}`);
  if (activeTerm.annualGoal) lines.push(`> **연간 목표**: ${activeTerm.annualGoal}`);
  lines.push(
    `- **작성**: ${author} · **회기 기간**: ${activeTerm.startDate} ~ ${activeTerm.endDate}`
  );
  lines.push(
    `- **행사 구성**: 총 ${stats.totalEvents}건 (담당 확정 ${stats.assignedCount}건${
      stats.recruitingTfCount > 0 ? ` / TF 모집 중 ${stats.recruitingTfCount}건` : ''
    }) · **총 예상 예산**: ${formatKrw(stats.totalBudgetKrw)}`
  );
  lines.push('');
  lines.push('| 분기 | 일정 | 행사명 | 분류 | 장소 | 대상(인원) | 예상 예산 | 담당 멤버 | 태그 |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | ---: | :--- | :--- |');

  sorted.forEach((evt) => {
    const q = getQuarterInfo(evt.startDate);
    const cat = evt.planMeta?.category
      ? EVENT_CATEGORY_META[evt.planMeta.category].label
      : '-';
    const ownerSummary = getEventOwnerSummaryText(snapshot, activeTerm.id, evt);
    const tags = generateEventTags(snapshot, activeTerm.id, evt)
      .map((t) => `\`${t.label}\``)
      .join(' ');
    const audience = [
      evt.planMeta?.targetAudience || '-',
      evt.planMeta?.expectedHeadcount ? `(${evt.planMeta.expectedHeadcount}명)` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const row = [
      `${q.year} ${q.quarterLabel}`,
      formatDateRangeShort(evt.startDate, evt.endDate),
      `**${evt.title}**`,
      cat,
      evt.location || '-',
      audience,
      formatKrw(evt.planMeta?.estimatedBudgetKrw),
      ownerSummary,
      tags || '-',
    ].map((cell) => cell.replace(/\|/g, '\\|'));

    lines.push(`| ${row.join(' | ')} |`);
  });

  lines.push('');
  lines.push('## 행사별 세부 목적 및 비고');
  lines.push('');
  sorted.forEach((evt, idx) => {
    const cat = evt.planMeta?.category
      ? EVENT_CATEGORY_META[evt.planMeta.category].label
      : '행사';
    const tags = generateEventTags(snapshot, activeTerm.id, evt)
      .map((t) => t.label)
      .join(' ');
    lines.push(
      `### ${idx + 1}. ${evt.title} (${formatDateRangeShort(evt.startDate, evt.endDate)} · ${cat})`
    );
    lines.push(`- **목적**: ${evt.planMeta?.purpose || evt.description || '-'}`);
    if (evt.planMeta?.notes) {
      lines.push(`- **비고**: ${evt.planMeta.notes}`);
    }
    if (tags) {
      lines.push(`- **연동 태그**: ${tags}`);
    }
    lines.push('');
  });

  const mdRotations = getTermRotationSchedules(snapshot, activeTerm);
  if (mdRotations.length > 0) {
    lines.push('## 정기 사역 순번표');
    lines.push('');
    mdRotations.forEach((sched) => {
      lines.push(`### ${sched.title} (${ROTATION_CADENCE_LABEL[sched.cadence]})`);
      if (sched.description) lines.push(`> ${sched.description}`);
      lines.push('');
      lines.push('| 시기 | 담당 | 알림 수신 |');
      lines.push('| :--- | :--- | :--- |');
      sched.slots.forEach((slot) => {
        const r = resolveRotationSlot(snapshot.members, slot);
        if (r.isEmpty) return;
        lines.push(
          `| ${slot.label.replace(/\|/g, '\\|')} | ${r.displayName.replace(/\|/g, '\\|')} | ${r.recipientBadgeText.replace(/\|/g, '\\|')} |`
        );
      });
      lines.push('');
    });
  }

  return lines.join('\n').trim();
}

function escapeCsvCell(val: string | number | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * 엑셀 / Google Sheets 호환 UTF-8 BOM CSV 생성
 */
export function generateAnnualPlanCsv(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[]
): string {
  const sorted = getSortedEvents(events);
  const headers = [
    '분기',
    '월',
    '시작일',
    '종료일',
    '행사명',
    '분류',
    'TF모집',
    '장소',
    '대상',
    '예상인원(명)',
    '예상예산(원)',
    '목적 및 주요내용',
    '담당 멤버',
    '자동생성 태그',
    '진척률(%)',
    '비고',
  ];

  const rows = sorted.map((evt) => {
    const q = getQuarterInfo(evt.startDate);
    const cat = evt.planMeta?.category
      ? EVENT_CATEGORY_META[evt.planMeta.category].label
      : '기타 사역';
    const ownerSummary = getEventOwnerSummaryText(snapshot, activeTerm.id, evt);
    const tags = generateEventTags(snapshot, activeTerm.id, evt)
      .map((t) => t.label)
      .join(' ');
    const prog = getEventProgress(snapshot, evt.id);

    return [
      `${q.year} ${q.quarterLabel}`,
      q.monthLabel,
      evt.startDate,
      evt.endDate,
      evt.title,
      cat,
      evt.isRecruitingTf ? '모집중' : '-',
      evt.location || '',
      evt.planMeta?.targetAudience || '',
      evt.planMeta?.expectedHeadcount ?? '',
      evt.planMeta?.estimatedBudgetKrw ?? '',
      evt.planMeta?.purpose || evt.description || '',
      ownerSummary,
      tags,
      prog.percent,
      evt.planMeta?.notes || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
}

export function downloadAnnualPlanCsv(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[]
): void {
  const csv = generateAnnualPlanCsv(snapshot, activeTerm, events);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const safeName = `${activeTerm.name}_연간행사계획안`.replace(/[^\w가-힣-]+/g, '_');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 교역자·당회·임원회 보고용 A4 가로 공문서형 HTML 자동 서식 생성
 */
export function buildPrintableAnnualPlanHtml(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[]
): string {
  const sorted = getSortedEvents(events);
  const stats = buildAnnualPlanStats(snapshot, activeTerm.id, sorted);
  const author = activeTerm.planAuthorLabel || `${snapshot.workspace.name} 임원단`;
  const printedDate = todayPlainDateIso();

  const planCols = computeAnnualPlanColumnLayout({
    rowCount: sorted.length,
    quarterLabels: sorted.flatMap((evt) => {
      const q = getQuarterInfo(evt.startDate);
      return [q.quarterLabel, q.monthLabel];
    }),
    dateLocationTexts: sorted.flatMap((evt) => [
      formatDateRangeShort(evt.startDate, evt.endDate),
      evt.location || '장소 미정',
    ]),
    categoryLabels: sorted.map((evt) =>
      evt.planMeta?.category
        ? EVENT_CATEGORY_META[evt.planMeta.category].label
        : '기타 사역'
    ),
    audienceTexts: sorted.flatMap((evt) => [
      evt.planMeta?.targetAudience || '청년부 전체',
      evt.planMeta?.expectedHeadcount ? `약 ${evt.planMeta.expectedHeadcount}명` : '-',
    ]),
    budgetTexts: [
      ...sorted.map((evt) => formatKrw(evt.planMeta?.estimatedBudgetKrw)),
      formatKrw(stats.totalBudgetKrw),
    ],
  });

  const rowsHtml = sorted
    .map((evt, idx) => {
      const q = getQuarterInfo(evt.startDate);
      const cat = evt.planMeta?.category
        ? EVENT_CATEGORY_META[evt.planMeta.category].label
        : '기타 사역';
      const tags = generateEventTags(snapshot, activeTerm.id, evt);
      const dateText = formatDateRangeShort(evt.startDate, evt.endDate);
      const purpose = evt.planMeta?.purpose || evt.description || '-';
      const notes = evt.planMeta?.notes ? `<div class="note">※ ${escapeHtml(evt.planMeta.notes)}</div>` : '';

      const tagsHtml = tags
        .map(
          (t) =>
            `<span class="tag ${t.kind === 'tf_status' ? 'tag-status' : ''}">${escapeHtml(
              t.label
            )}</span>`
        )
        .join(' ');

      return `
        <tr>
          <td class="c num">${idx + 1}</td>
          <td class="c nowrap">
            <div class="q-label">${escapeHtml(q.quarterLabel)}</div>
            <div class="muted">${escapeHtml(q.monthLabel)}</div>
          </td>
          <td class="nowrap">
            <div class="bold">${escapeHtml(dateText)}</div>
            <div class="muted">${escapeHtml(evt.location || '장소 미정')}</div>
          </td>
          <td>
            <div class="evt-title">${escapeHtml(evt.title)}</div>
            <div class="purpose">${escapeHtml(purpose)}</div>
            ${notes}
          </td>
          <td class="c nowrap">
            <span class="badge badge-tf">${escapeHtml(cat)}</span>
          </td>
          <td class="c">
            <div>${escapeHtml(evt.planMeta?.targetAudience || '청년부 전체')}</div>
            <div class="muted num">${
              evt.planMeta?.expectedHeadcount ? `약 ${evt.planMeta.expectedHeadcount}명` : '-'
            }</div>
          </td>
          <td class="r num nowrap">${escapeHtml(formatKrw(evt.planMeta?.estimatedBudgetKrw))}</td>
          <td>
            <div class="tag-wrap">${tagsHtml || '<span class="muted">-</span>'}</div>
          </td>
        </tr>
      `;
    })
    .join('');

  const termRotations = getTermRotationSchedules(snapshot, activeTerm);
  const rotationsHtml =
    termRotations.length > 0
      ? `<section style="margin-top:16px;page-break-inside:avoid;break-inside:avoid;">
          <h2 style="margin:0 0 8px;font-size:var(--print-font-section);font-weight:800;color:#191F28;">정기 사역 순번표</h2>
          ${termRotations
            .map((sched) => {
              const cells = sched.slots
                .filter((slot) => !resolveRotationSlot(snapshot.members, slot).isEmpty)
                .map((slot) => {
                  const r = resolveRotationSlot(snapshot.members, slot);
                  const relay =
                    r.viaLeaderRelay && r.notifyLeader
                      ? `<div class="muted">→ ${escapeHtml(r.notifyLeader.name)} 목자</div>`
                      : '';
                  return `<div style="border:1px solid #E5E8EB;border-radius:6px;padding:6px 8px;background:#FAFBFD;">
                    <div class="muted num">${escapeHtml(slot.label)}</div>
                    <div class="bold">${escapeHtml(r.displayName)}</div>
                    ${relay}
                  </div>`;
                })
                .join('');
              if (!cells) return '';
              return `<div style="margin-bottom:10px;page-break-inside:avoid;break-inside:avoid;">
                <div style="font-size:var(--print-font-subhead);font-weight:700;color:#333D4B;margin-bottom:4px;">${escapeHtml(
                  sched.title
                )} <span class="muted">(${escapeHtml(ROTATION_CADENCE_LABEL[sched.cadence])})</span></div>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px;">${cells}</div>
              </div>`;
            })
            .join('')}
        </section>`
      : '';

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(snapshot.workspace.name)} ${escapeHtml(activeTerm.name)} 연간 행사 계획안</title>
  <style>
    :root {
      --print-font-body: 9pt;
      --print-font-subhead: 10pt;
      --print-font-section: 11pt;
      --print-font-title: 16pt;
    }
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      font-family: "Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      color: #191F28;
      background: #F4F6F8;
      font-size: var(--print-font-body);
      line-height: 1.28;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      max-width: 1120px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      background: #191F28;
      color: #FFFFFF;
      border-radius: 12px;
      font-size: 13px;
    }
    .toolbar button {
      border: none;
      border-radius: 8px;
      padding: 7px 14px;
      font-weight: 700;
      font-size: 12px;
      cursor: pointer;
    }
    .btn-print { background: #3182F6; color: #FFFFFF; }
    .btn-close { background: rgba(255,255,255,0.14); color: #FFFFFF; margin-left: 6px; }
    .sheet {
      max-width: 1120px;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #E5E8EB;
      border-radius: 12px;
      padding: 24px 26px;
    }
    .doc-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #191F28;
      padding-bottom: 14px;
      margin-bottom: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-kicker { font-size: var(--print-font-body); font-weight: 700; color: #3182F6; }
    .doc-title { margin: 4px 0 0; font-size: var(--print-font-title); font-weight: 800; letter-spacing: -0.02em; line-height: 1.24; }
    .doc-theme { margin: 6px 0 0; font-size: var(--print-font-subhead); font-weight: 700; color: #333D4B; }
    .doc-goal { margin: 2px 0 0; font-size: var(--print-font-body); color: #4E5968; }
    .approval {
      border-collapse: collapse;
      flex-shrink: 0;
      font-size: var(--print-font-body);
    }
    .approval th, .approval td {
      border: 1px solid #191F28;
      text-align: center;
      width: 72px;
    }
    .approval th { background: #F7F8FA; padding: 4px 6px; font-weight: 700; color: #191F28; }
    .approval td { height: 46px; }
    .summary-bar {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .summary-box {
      border: 1px solid #D1D6DB;
      border-radius: 8px;
      padding: 8px 10px;
      background: #FAFBFD;
    }
    .summary-box .k { font-size: var(--print-font-body); color: #4E5968; font-weight: 600; }
    .summary-box .v { font-size: var(--print-font-section); font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; }
    table.plan {
      width: 100%;
      max-width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: var(--print-font-body);
    }
    table.plan thead { display: table-header-group; }
    table.plan tfoot { display: table-row-group; }
    table.plan tr { break-inside: avoid; page-break-inside: avoid; }
    table.plan th {
      background: #F2F4F6;
      color: #191F28;
      font-size: var(--print-font-subhead);
      font-weight: 700;
      padding: 5px 5px;
      border: 1px solid #191F28;
      text-align: center;
      white-space: nowrap;
    }
    table.plan td {
      padding: 4.5px 6px;
      border: 1px solid #CBD2D9;
      vertical-align: top;
      word-break: keep-all;
      overflow-wrap: anywhere;
    }
    table.plan tfoot td {
      background: #FAFBFD;
      font-size: var(--print-font-subhead);
      font-weight: 800;
      border-top: 1.5px solid #191F28;
      border-color: #191F28;
    }
    .c { text-align: center; }
    .r { text-align: right; }
    .num { font-variant-numeric: tabular-nums; }
    .nowrap { white-space: nowrap; }
    .bold { font-weight: 700; }
    .q-label { font-weight: 700; color: #191F28; }
    .evt-title { font-weight: 800; font-size: var(--print-font-subhead); color: #191F28; }
    .purpose { margin-top: 2px; color: #333D4B; }
    .note { margin-top: 3px; font-size: var(--print-font-body); color: #4E5968; }
    .muted { color: #4E5968; font-size: var(--print-font-body); }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-weight: 700;
      font-size: var(--print-font-body);
    }
    .badge-tf { background: #E8F3FF; color: #1B64DA; }
    .badge-exec { background: #F3E8FF; color: #6D28D9; }
    .tag-wrap { display: flex; flex-wrap: wrap; gap: 4px; }
    .tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      background: #F2F4F6;
      color: #333D4B;
      font-size: var(--print-font-body);
      font-weight: 600;
      white-space: nowrap;
    }
    .tag-exec { background: #F3E8FF; color: #6D28D9; }
    .tag-status { background: #FFF0F1; color: #C81E2B; }
    .doc-footer {
      margin-top: 12px;
      display: flex;
      justify-content: space-between;
      font-size: var(--print-font-body);
      color: #4E5968;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    @media print {
      html, body { background: #FFFFFF; padding: 0; overflow: visible !important; }
      .toolbar { display: none; }
      .sheet { border: none; border-radius: 0; padding: 2px; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>A4 가로 공문서 서식으로 자동 정렬되었습니다. 인쇄 대화상자에서 <strong>PDF로 저장</strong>을 선택할 수 있습니다.</span>
    <div>
      <button class="btn-print" onclick="window.print()">인쇄 / PDF 저장</button>
      <button class="btn-close" onclick="window.close()">닫기</button>
    </div>
  </div>
  <main class="sheet">
    <header class="doc-top">
      <div>
        <div class="doc-kicker">${escapeHtml(snapshot.workspace.name)} · ${escapeHtml(activeTerm.name)}</div>
        <h1 class="doc-title">${escapeHtml(activeTerm.name)} 연간 행사 계획안</h1>
        ${activeTerm.themeTitle ? `<p class="doc-theme">표어: ${escapeHtml(activeTerm.themeTitle)}</p>` : ''}
        ${activeTerm.annualGoal ? `<p class="doc-goal">목표: ${escapeHtml(activeTerm.annualGoal)}</p>` : ''}
      </div>
      <table class="approval" aria-label="결재란">
        <thead>
          <tr><th>작성</th><th>회장</th><th>교역자</th></tr>
        </thead>
        <tbody>
          <tr><td></td><td></td><td></td></tr>
        </tbody>
      </table>
    </header>

    <section class="summary-bar">
      <div class="summary-box">
        <div class="k">총 연간 행사</div>
        <div class="v">${stats.totalEvents}건 (담당 확정 ${stats.assignedCount}건)</div>
      </div>
      <div class="summary-box">
        <div class="k">총 예상 예산</div>
        <div class="v">${escapeHtml(formatKrw(stats.totalBudgetKrw))}</div>
      </div>
      <div class="summary-box">
        <div class="k">누적 예상 인원</div>
        <div class="v">${stats.totalHeadcount > 0 ? `${stats.totalHeadcount.toLocaleString('ko-KR')}명` : '-'}</div>
      </div>
      <div class="summary-box">
        <div class="k">회기 기간</div>
        <div class="v" style="font-size:var(--print-font-body);">${escapeHtml(activeTerm.startDate)} ~ ${escapeHtml(activeTerm.endDate)}</div>
      </div>
    </section>

    <table class="plan">
      <colgroup>
        <col style="width:${planCols[0]};" />
        <col style="width:${planCols[1]};" />
        <col style="width:${planCols[2]};" />
        <col style="width:${planCols[3]};" />
        <col style="width:${planCols[4]};" />
        <col style="width:${planCols[5]};" />
        <col style="width:${planCols[6]};" />
        <col style="width:${planCols[7]};" />
      </colgroup>
      <thead>
        <tr>
          <th>No</th>
          <th>시기</th>
          <th>일정 · 장소</th>
          <th>행사명 · 목적 및 주요 내용</th>
          <th>분류</th>
          <th>대상 · 인원</th>
          <th>예상 예산</th>
          <th>담당 멤버 · 태그</th>
        </tr>
      </thead>
      <tbody>
        ${
          rowsHtml ||
          '<tr><td colspan="8" class="c muted" style="padding:24px;">등록된 연간 행사가 없습니다.</td></tr>'
        }
      </tbody>
      <tfoot>
        <tr>
          <td colspan="5" class="c">합계 (${stats.totalEvents}개 행사)</td>
          <td class="c num">${stats.totalHeadcount > 0 ? `${stats.totalHeadcount.toLocaleString('ko-KR')}명` : '-'}</td>
          <td class="r num">${escapeHtml(formatKrw(stats.totalBudgetKrw))}</td>
          <td class="muted">담당 확정 ${stats.assignedCount}건${
            stats.missingLeadCount > 0 ? ` · 미배정 ${stats.missingLeadCount}건` : ''
          }</td>
        </tr>
      </tfoot>
    </table>
    ${rotationsHtml}

    <footer class="doc-footer">
      <span>작성: ${escapeHtml(author)}</span>
      <span>출력일: ${escapeHtml(printedDate)} · 자동 서식화 문서</span>
    </footer>
  </main>
</body>
</html>`;
}

export function openPrintableAnnualPlan(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[]
): boolean {
  const html = buildPrintableAnnualPlanHtml(snapshot, activeTerm, events);
  const win = window.open('', '_blank', 'noopener,noreferrer');
  if (!win) {
    downloadAnnualPlanHtml(snapshot, activeTerm, events);
    return false;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

export function downloadAnnualPlanHtml(
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  events: EventItem[]
): void {
  const html = buildPrintableAnnualPlanHtml(snapshot, activeTerm, events);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const safeName = `${activeTerm.name}_연간행사계획안_A4서식`.replace(/[^\w가-힣-]+/g, '_');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
