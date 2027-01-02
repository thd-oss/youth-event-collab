import { AppSnapshot, EventItem, FiscalTerm, MeetingNote } from '../types/domain';
import {
  resolveMeetingEtcAgendas,
  resolveMeetingEventOpinionDateLabel,
} from './meetingMergeUtils';

function escapeHtml(raw: string): string {
  return (raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFileSegment(raw: string): string {
  return (raw || '회의록')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 60);
}

/** 간단한 마크다운(제목·목록·볼드)을 공식 문서용 HTML 단락으로 안전 변환 */
function formatBodyToHtml(body: string): string {
  const lines = (body || '').split('\n');
  const htmlParts: string[] = [];
  let inList = false;

  const flushList = () => {
    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }
  };

  const inlineBold = (text: string) =>
    escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      htmlParts.push(`<h4>${inlineBold(line.slice(4))}</h4>`);
    } else if (line.startsWith('## ')) {
      flushList();
      htmlParts.push(`<h3>${inlineBold(line.slice(3))}</h3>`);
    } else if (line.startsWith('- ') || line.startsWith('• ')) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${inlineBold(line.slice(2))}</li>`);
    } else {
      flushList();
      htmlParts.push(`<p>${inlineBold(line)}</p>`);
    }
  }
  flushList();
  return htmlParts.join('\n') || '<p>상세 회의 내용이 입력되지 않았습니다.</p>';
}

/**
 * 회의록(AI 요약 포함)을 A4 세로 공문서 · Word(.doc) · Google Docs 변환 겸용 HTML로 조판한다.
 */
export function buildMeetingNoteDocumentHtml(
  note: MeetingNote,
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  event?: EventItem
): string {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m.name]));
  const eventById = new Map(snapshot.events.map((e) => [e.id, e]));
  const authorName = memberMap.get(note.authorMemberId) || '서기';
  const attendeesText =
    note.attendeeMemberIds
      .map((id) => memberMap.get(id))
      .filter(Boolean)
      .join(', ') || '미지정';

  const scopeTitle =
    note.scope === 'EVENT_TF' && event
      ? `${event.title} TF 회의록`
      : `${activeTerm.name} 월례회 공식 회의록`;

  const agendaRows =
    note.agendaItems.length > 0
      ? `<ol class="numbered">${note.agendaItems
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join('')}</ol>`
      : '<p class="muted">등록된 안건 없음</p>';

  const decisionRows =
    note.decisions.length > 0
      ? `<ul class="decisions">${note.decisions
          .map((item) => `<li>${escapeHtml(item)}</li>`)
          .join('')}</ul>`
      : '<p class="muted">확정된 결정사항 없음</p>';

  const actionRows =
    note.actionItems.length > 0
      ? `<table class="action-table">
          <thead>
            <tr>
              <th style="width:44px">상태</th>
              <th>후속 실행 항목</th>
              <th style="width:100px">담당자</th>
              <th style="width:96px">기한</th>
            </tr>
          </thead>
          <tbody>
            ${note.actionItems
              .map((item) => {
                const owner = item.ownerMemberId
                  ? memberMap.get(item.ownerMemberId) || item.ownerNameHint || '-'
                  : item.ownerNameHint || '-';
                return `<tr>
                  <td style="text-align:center">${item.done ? '완료' : '진행'}</td>
                  <td>${escapeHtml(item.text)}</td>
                  <td style="text-align:center">${escapeHtml(owner)}</td>
                  <td style="text-align:center">${escapeHtml(item.dueDate || '-')}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`
      : '<p class="muted">등록된 후속 실행 항목 없음</p>';

  const aiBadge = note.generatedByAi
    ? `<span class="ai-badge">AI 요약 기반 작성${
        note.aiModelUsed ? ` · ${escapeHtml(note.aiModelUsed)}` : ''
      }</span>`
    : '';

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(note.title)} — ${escapeHtml(snapshot.workspace.name)}</title>
  <style>
    :root {
      --print-font-body: 9pt;
      --print-font-subhead: 10pt;
      --print-font-section: 11pt;
      --print-font-title: 16pt;
    }
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", -apple-system, sans-serif;
      color: #191F28;
      background: #FFFFFF;
      line-height: 1.38;
      font-size: var(--print-font-body);
    }
    .page { max-width: 780px; margin: 0 auto; padding: 12px; }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #191F28;
      padding-bottom: 12px;
      margin-bottom: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .doc-sub { font-size: var(--print-font-body); font-weight: 700; color: #661926; margin-bottom: 4px; }
    h1 { margin: 0; font-size: var(--print-font-title); font-weight: 800; letter-spacing: -0.02em; line-height: 1.24; }
    .ai-badge {
      display: inline-block;
      margin-top: 6px;
      background: #F3E8FF;
      color: #6D28D9;
      font-size: var(--print-font-body);
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .approval-box {
      border-collapse: collapse;
      font-size: var(--print-font-body);
      flex-shrink: 0;
    }
    .approval-box th, .approval-box td {
      border: 1px solid #191F28;
      width: 68px;
      text-align: center;
      padding: 4px 4px;
    }
    .approval-box th { background: #F9FAFB; font-weight: 700; color: #191F28; }
    .approval-box td { height: 42px; }
    .meta-table {
      width: 100%;
      max-width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      margin-bottom: 14px;
      font-size: var(--print-font-body);
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .meta-table th, .meta-table td {
      border: 1px solid #D1D6DB;
      padding: 6px 10px;
      text-align: left;
      word-break: keep-all;
      overflow-wrap: anywhere;
    }
    .meta-table th {
      width: 112px;
      background: #F9FAFB;
      color: #333D4B;
      font-weight: 700;
    }
    .summary-box {
      background: #FBF7F4;
      border: 1px solid #E8CFAF;
      border-left: 4px solid #C28443;
      border-radius: 8px;
      padding: 10px 14px;
      margin-bottom: 16px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .summary-label {
      font-size: var(--print-font-subhead);
      font-weight: 800;
      color: #8A531C;
      margin: 0 0 4px 0;
    }
    .summary-box p { margin: 0; font-size: var(--print-font-body); color: #191F28; }
    h2 {
      font-size: var(--print-font-section);
      font-weight: 800;
      color: #191F28;
      border-bottom: 1px solid #D1D6DB;
      padding-bottom: 4px;
      margin: 16px 0 8px 0;
      break-after: avoid;
      page-break-after: avoid;
    }
    h3 { font-size: var(--print-font-subhead); margin: 10px 0 4px 0; color: #191F28; break-after: avoid; page-break-after: avoid; }
    h4 { font-size: var(--print-font-body); font-weight: 700; margin: 8px 0 4px 0; color: #333D4B; }
    ol.numbered, ul.decisions, .body-area ul { margin: 4px 0 8px 0; padding-left: 22px; }
    li { margin-bottom: 4px; }
    .body-area p { margin: 4px 0 6px 0; }
    .action-table {
      width: 100%;
      max-width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: var(--print-font-body);
      margin-top: 6px;
    }
    .action-table thead { display: table-header-group; }
    .action-table tr { break-inside: avoid; page-break-inside: avoid; }
    .action-table th, .action-table td {
      border: 1px solid #191F28;
      padding: 4.5px 7px;
      word-break: keep-all;
      overflow-wrap: anywhere;
    }
    .action-table th { background: #F2F4F6; font-size: var(--print-font-subhead); font-weight: 700; color: #191F28; }
    .muted { color: #4E5968; font-size: var(--print-font-body); }
    .doc-footer {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid #E5E8EB;
      font-size: var(--print-font-body);
      color: #4E5968;
      display: flex;
      justify-content: space-between;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    @media print {
      html, body { overflow: visible !important; }
      .no-print { display: none !important; }
      .page { padding: 2px; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="doc-header">
      <div>
        <div class="doc-sub">${escapeHtml(snapshot.workspace.name)} · ${escapeHtml(scopeTitle)}</div>
        <h1>${escapeHtml(note.title)}</h1>
        ${aiBadge}
      </div>
      <table class="approval-box">
        <thead>
          <tr><th>작성</th><th>회장</th><th>교역자</th></tr>
        </thead>
        <tbody>
          <tr><td></td><td></td><td></td></tr>
        </tbody>
      </table>
    </header>

    <table class="meta-table">
      <tbody>
        <tr>
          <th>회의 일시</th>
          <td>${escapeHtml(note.meetingDate)}</td>
          <th>장소</th>
          <td>${escapeHtml(note.location || '-')}</td>
        </tr>
        <tr>
          <th>작성자</th>
          <td>${escapeHtml(authorName)}</td>
          <th>참석 인원</th>
          <td>${note.attendeeMemberIds.length}명</td>
        </tr>
        <tr>
          <th>참석자</th>
          <td colspan="3">${escapeHtml(attendeesText)}</td>
        </tr>
        ${
          note.audioFiles && note.audioFiles.length > 0
            ? `<tr><th>녹음 원본 (${note.audioFiles.length}건)</th><td colspan="3">${escapeHtml(
                note.audioFiles.map((item) => item.fileName).join(', ')
              )}</td></tr>`
            : note.audioFileName
              ? `<tr><th>녹음 원본</th><td colspan="3">${escapeHtml(
                  note.audioFileName
                )}</td></tr>`
              : ''
        }
      </tbody>
    </table>

    ${
      note.summary.trim()
        ? `<section class="summary-box">
            <div class="summary-label">핵심 요약${note.generatedByAi ? ' (AI 정리)' : ''}</div>
            <p>${escapeHtml(note.summary.trim())}</p>
          </section>`
        : ''
    }

    <h2>1. 주요 안건</h2>
    ${agendaRows}

    <h2>2. 확정 결정사항</h2>
    ${decisionRows}

    ${
      note.roleNotes &&
      note.roleNotes.some((r) => r.memo.trim() || r.checklist.length > 0)
        ? `<h2>역할별 체크리스트 및 메모</h2>
    <table class="action-table">
      <thead>
        <tr>
          <th style="width:130px">역할</th>
          <th style="width:260px">체크리스트</th>
          <th>메모</th>
        </tr>
      </thead>
      <tbody>
        ${note.roleNotes
          .filter((r) => r.memo.trim() || r.checklist.length > 0)
          .map((rn) => {
            const chkHtml =
              rn.checklist.length > 0
                ? `<ul style="margin:0;padding-left:16px">${rn.checklist
                    .map(
                      (c) =>
                        `<li>${c.done ? '[완료] ' : '[예정] '}${escapeHtml(c.text)}</li>`
                    )
                    .join('')}</ul>`
                : '<span class="muted">-</span>';
            return `<tr>
              <td style="font-weight:700">${escapeHtml(rn.roleLabel)}</td>
              <td>${chkHtml}</td>
              <td style="white-space:pre-line">${escapeHtml(rn.memo.trim() || '-')}</td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`
        : ''
    }

    ${
      note.eventOpinions && note.eventOpinions.length > 0
        ? `<h2>행사별 의견</h2>
    <table class="action-table">
      <thead>
        <tr>
          <th style="width:68px">구분</th>
          <th style="width:180px">행사명</th>
          <th>의견 및 논의 내용</th>
        </tr>
      </thead>
      <tbody>
        ${note.eventOpinions
          .map((op) => {
            const label =
              op.kind === 'FEEDBACK'
                ? '피드백'
                : op.kind === 'BRIEFING'
                ? '브리핑'
                : '안건';
            const dateLabel = resolveMeetingEventOpinionDateLabel(op, eventById);
            return `<tr>
              <td style="text-align:center;font-weight:700">${label}</td>
              <td style="font-weight:700">${escapeHtml(op.eventTitle)}${
                dateLabel
                  ? `<div style="font-size:11px;font-weight:500;color:#6B7684;margin-top:2px">${escapeHtml(dateLabel)}</div>`
                  : ''
              }</td>
              <td style="white-space:pre-line">${escapeHtml(op.opinion.trim() || '-')}</td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`
        : ''
    }

    ${(() => {
      const etcItems = resolveMeetingEtcAgendas(note);
      if (etcItems.length === 0) return '';
      return `<h2>기타 안건</h2>
    <table>
      <thead>
        <tr><th style="width:28%;">안건</th><th>논의 내용</th></tr>
      </thead>
      <tbody>
        ${etcItems
          .map(
            (item, idx) =>
              `<tr>
                <td><strong>${idx + 1}. ${escapeHtml(
                  item.title.trim() || `안건 ${idx + 1}`
                )}</strong></td>
                <td style="white-space:pre-line">${escapeHtml(
                  item.content.trim() || '-'
                )}</td>
              </tr>`
          )
          .join('')}
      </tbody>
    </table>`;
    })()}

    ${
      note.body.trim()
        ? `<h2>상세 회의 내용</h2>
    <div class="body-area">
      ${formatBodyToHtml(note.body)}
    </div>`
        : ''
    }

    <h2>4. 후속 할 일 및 담당자</h2>
    ${actionRows}

    ${
      note.transcript && note.transcript.trim()
        ? `<h2>5. 원문 녹취록 (부록)</h2>
    <div class="body-area" style="white-space: pre-line; font-size: var(--print-font-body); color: #333D4B;">
      ${escapeHtml(note.transcript.trim())}
    </div>`
        : ''
    }

    <footer class="doc-footer">
      <span>${escapeHtml(snapshot.workspace.name)} (${escapeHtml(activeTerm.name)})</span>
      <span>문서 생성일: ${new Date().toLocaleDateString('ko-KR')}</span>
    </footer>
  </div>
</body>
</html>`;
}

/** 회의록 Markdown(.md) 포맷 생성 */
export function buildMeetingNoteMarkdown(
  note: MeetingNote,
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  event?: EventItem
): string {
  const memberMap = new Map(snapshot.members.map((m) => [m.id, m.name]));
  const eventById = new Map(snapshot.events.map((e) => [e.id, e]));
  const attendees = note.attendeeMemberIds
    .map((id) => memberMap.get(id))
    .filter(Boolean)
    .join(', ');

  const lines: string[] = [
    `# ${note.title}`,
    '',
    `- **워크스페이스**: ${snapshot.workspace.name} (${activeTerm.name})`,
    `- **구분**: ${
      note.scope === 'EVENT_TF' && event ? `${event.title} TF 회의록` : '월례회 회의록'
    }`,
    `- **일시**: ${note.meetingDate}${note.location ? ` / **장소**: ${note.location}` : ''}`,
    `- **참석자 (${note.attendeeMemberIds.length}명)**: ${attendees || '미지정'}`,
    ...(note.generatedByAi
      ? [`- **작성 방식**: AI 요약 초안 기반${note.aiModelUsed ? ` (${note.aiModelUsed})` : ''}`]
      : []),
    ...(note.audioFiles && note.audioFiles.length > 0
      ? [
          `- **녹음 파일 (${note.audioFiles.length}건)**: ${note.audioFiles
            .map((item) => item.fileName)
            .join(', ')}`,
        ]
      : note.audioFileName
        ? [`- **녹음 파일**: ${note.audioFileName}`]
        : []),
    '',
  ];

  if (note.summary.trim()) {
    lines.push('## 핵심 요약', '', `> ${note.summary.trim()}`, '');
  }
  if (note.agendaItems.length > 0) {
    lines.push(
      '## 1. 주요 안건',
      '',
      ...note.agendaItems.map((a, idx) => `${idx + 1}. ${a}`),
      ''
    );
  }
  if (note.decisions.length > 0) {
    lines.push(
      '## 2. 확정 결정사항',
      '',
      ...note.decisions.map((d) => `- ${d}`),
      ''
    );
  }
  if (
    note.roleNotes &&
    note.roleNotes.some((r) => r.memo.trim() || r.checklist.length > 0)
  ) {
    lines.push('## 역할별 체크리스트 및 메모', '');
    note.roleNotes
      .filter((r) => r.memo.trim() || r.checklist.length > 0)
      .forEach((rn) => {
        lines.push(`### ${rn.roleLabel}`, '');
        rn.checklist.forEach((c) => {
          lines.push(`- [${c.done ? 'x' : ' '}] ${c.text}`);
        });
        if (rn.memo.trim()) {
          lines.push('', rn.memo.trim());
        }
        lines.push('');
      });
  }
  if (note.eventOpinions && note.eventOpinions.length > 0) {
    lines.push(
      '## 행사별 의견',
      '',
      ...note.eventOpinions.map((op) => {
        const label =
          op.kind === 'FEEDBACK'
            ? '피드백'
            : op.kind === 'BRIEFING'
            ? '브리핑'
            : '안건';
        const dateLabel = resolveMeetingEventOpinionDateLabel(op, eventById);
        const titleWithDate = dateLabel
          ? `${op.eventTitle} (${dateLabel})`
          : op.eventTitle;
        return `- **[${label}] ${titleWithDate}**: ${op.opinion.trim() || '-'}`;
      }),
      ''
    );
  }
  const etcItems = resolveMeetingEtcAgendas(note);
  if (etcItems.length > 0) {
    lines.push('## 기타 안건', '');
    etcItems.forEach((item, idx) => {
      lines.push(`### ${idx + 1}. ${item.title.trim() || `안건 ${idx + 1}`}`);
      if (item.content.trim()) {
        lines.push('', item.content.trim());
      }
      lines.push('');
    });
  }
  if (note.body.trim()) {
    lines.push('## 상세 회의 내용', '', note.body.trim(), '');
  }
  if (note.actionItems.length > 0) {
    lines.push(
      '## 4. 후속 할 일',
      '',
      ...note.actionItems.map((item) => {
        const owner = item.ownerMemberId
          ? memberMap.get(item.ownerMemberId) || item.ownerNameHint
          : item.ownerNameHint;
        const meta = [owner, item.dueDate].filter(Boolean).join(' · ');
        return `- [${item.done ? 'x' : ' '}] ${item.text}${meta ? ` (${meta})` : ''}`;
      }),
      ''
    );
  }

  if (note.transcript && note.transcript.trim()) {
    lines.push('## 5. 원문 녹취록 (부록)', '', note.transcript.trim(), '');
  }

  return lines.join('\n').trim() + '\n';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A4 공식 회의록 새 창 열기 + 인쇄/PDF 저장 */
export function openPrintableMeetingNote(
  note: MeetingNote,
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  event?: EventItem
): boolean {
  const html = buildMeetingNoteDocumentHtml(note, snapshot, activeTerm, event);
  const popup = window.open('', '_blank', 'width=900,height=1040');
  if (!popup) {
    // 팝업 차단 시 HTML 문서 다운로드 폴백
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerDownload(
      blob,
      `${note.meetingDate}_${sanitizeFileSegment(note.title)}.html`
    );
    return false;
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    popup.print();
  }, 350);
  return true;
}

/** Word/한글 호환 공식 문서(.doc) 다운로드 */
export function downloadMeetingNoteWordDoc(
  note: MeetingNote,
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  event?: EventItem
): void {
  const html = buildMeetingNoteDocumentHtml(note, snapshot, activeTerm, event);
  const blob = new Blob(['\uFEFF', html], {
    type: 'application/msword;charset=utf-8',
  });
  triggerDownload(
    blob,
    `${note.meetingDate}_${sanitizeFileSegment(note.title)}.doc`
  );
}

/** Markdown(.md) 다운로드 */
export function downloadMeetingNoteMarkdown(
  note: MeetingNote,
  snapshot: AppSnapshot,
  activeTerm: FiscalTerm,
  event?: EventItem
): void {
  const md = buildMeetingNoteMarkdown(note, snapshot, activeTerm, event);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(
    blob,
    `${note.meetingDate}_${sanitizeFileSegment(note.title)}.md`
  );
}

/** Drive 문서 생성 시 사용할 파일명(확장자 제외) */
export function buildMeetingNoteDocFileName(note: MeetingNote): string {
  return `${note.meetingDate}_${sanitizeFileSegment(note.title)}`;
}
