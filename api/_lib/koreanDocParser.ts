import * as CFB from 'cfb';
import { inflateSync, unzipSync, unzlibSync } from 'fflate';

export type KoreanDocExtractResult =
  | {
      ok: true;
      text: string;
      tableCount: number;
    }
  | {
      ok: false;
      code: 'ENCRYPTED' | 'DISTRIBUTED' | 'INVALID_FORMAT' | 'EMPTY_CONTENT';
      message: string;
    };

const MAX_EXTRACTED_DOC_CHARS = 120_000;
const HWP5_FILE_HEADER_SIGNATURE = 'HWP Document File';
const HWP5_FLAG_COMPRESSED = 0x01;
const HWP5_FLAG_ENCRYPTED = 0x02;
const HWP5_FLAG_DISTRIBUTED = 0x04;
const HWPTAG_PARA_TEXT = 67;
const HWPTAG_LIST_HEADER = 72;
const HWPTAG_TABLE = 77;
/** HWP 5.0 확장/인라인 제어 문자 코드 (본 문자 1 + 부가 데이터 7 code unit = 총 8 code unit) */
const HWP5_EIGHT_UNIT_CONTROLS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
]);
const HWP5_CONTROL_TAB = 9;
const HWP5_CONTROL_LINE_BREAK = 10;
const HWP5_CONTROL_PARA_BREAK = 13;
const HWP5_CONTROL_HYPHEN = 24;
const HWP5_CONTROL_NBSP = 30;
const HWP5_CONTROL_FIXED_SPACE = 31;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    });
}

function normalizeCellText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '/')
    .trim();
}

function extractInlineTextsFromXmlFragment(xmlFragment: string): string {
  const parts: string[] = [];
  const tokenRegex =
    /<(?:[a-zA-Z0-9_-]+:)?(t|tab|lineBreak)\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?\1>)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(xmlFragment)) !== null) {
    const tag = match[1];
    if (tag === 'tab') {
      parts.push(' ');
    } else if (tag === 'lineBreak') {
      parts.push('\n');
    } else if (typeof match[2] === 'string') {
      parts.push(decodeXmlEntities(match[2]));
    }
  }
  return parts.join('').replace(/[ \t]+/g, ' ').trim();
}

function formatMarkdownTableRows(rows: string[][]): string {
  const nonEmptyRows = rows
    .map((cells) => cells.map(normalizeCellText))
    .filter((cells) => cells.some(Boolean));
  if (nonEmptyRows.length === 0) return '';

  const maxCols = nonEmptyRows.reduce((m, r) => Math.max(m, r.length), 0);
  if (maxCols === 0) return '';

  const lines: string[] = [];
  nonEmptyRows.forEach((cells, rowIdx) => {
    const padded = Array.from({ length: maxCols }, (_, i) => cells[i] || '');
    lines.push(`| ${padded.join(' | ')} |`);
    if (rowIdx === 0) {
      lines.push(`| ${Array.from({ length: maxCols }, () => '---').join(' | ')} |`);
    }
  });
  return lines.join('\n');
}

function parseHwpxTableXml(tableXml: string): string {
  const rows: string[][] = [];
  const rowRegex =
    /<(?:[a-zA-Z0-9_-]+:)?tr\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?tr>/g;
  const cellRegex =
    /<(?:[a-zA-Z0-9_-]+:)?tc\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?tc>/g;
  const paraRegex =
    /<(?:[a-zA-Z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?p>/g;

  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(tableXml)) !== null) {
    const rowBody = rowMatch[1];
    const cells: string[] = [];
    let cellMatch: RegExpExecArray | null;
    cellRegex.lastIndex = 0;
    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const cellBody = cellMatch[1];
      const cellLines: string[] = [];
      let pMatch: RegExpExecArray | null;
      paraRegex.lastIndex = 0;
      while ((pMatch = paraRegex.exec(cellBody)) !== null) {
        const line = extractInlineTextsFromXmlFragment(pMatch[1]);
        if (line) cellLines.push(line);
      }
      if (cellLines.length === 0) {
        const fallback = extractInlineTextsFromXmlFragment(cellBody);
        if (fallback) cellLines.push(fallback);
      }
      cells.push(cellLines.join(' '));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  return formatMarkdownTableRows(rows);
}

function extractHwpxSectionBlocks(xml: string): {
  blocks: string[];
  tableCount: number;
} {
  const blocks: string[] = [];
  let tableCount = 0;

  // 최상위 표(<hp:tbl>...</hp:tbl>)를 문서 순서대로 분할해 표 구조 보존
  const tableTokenRegex =
    /<(?:[a-zA-Z0-9_-]+:)?tbl\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?tbl>/g;
  const paraRegex =
    /<(?:[a-zA-Z0-9_-]+:)?p\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?p>/g;

  const pushPlainFragment = (fragment: string) => {
    let pMatch: RegExpExecArray | null;
    paraRegex.lastIndex = 0;
    while ((pMatch = paraRegex.exec(fragment)) !== null) {
      const text = extractInlineTextsFromXmlFragment(pMatch[1]);
      if (text) blocks.push(text);
    }
  };

  let cursor = 0;
  let tblMatch: RegExpExecArray | null;
  while ((tblMatch = tableTokenRegex.exec(xml)) !== null) {
    if (tblMatch.index > cursor) {
      pushPlainFragment(xml.slice(cursor, tblMatch.index));
    }
    const tableMd = parseHwpxTableXml(tblMatch[0]);
    if (tableMd) {
      tableCount++;
      blocks.push(tableMd);
    }
    cursor = tblMatch.index + tblMatch[0].length;
  }

  if (cursor < xml.length) {
    pushPlainFragment(xml.slice(cursor));
  }

  return { blocks, tableCount };
}

/**
 * 최신 한글 표준(`.hwpx`, ZIP + OWPML XML) 문서에서 표 행·열 구조를 보존한 마크다운 텍스트를 추출합니다.
 */
export function extractHwpxDocumentText(
  bytes: Uint8Array
): KoreanDocExtractResult {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      message:
        '한글(.hwpx) 파일 형식이 손상되었거나 올바른 HWPX 문서가 아닙니다.',
    };
  }

  const entryPaths = Object.keys(entries);
  if (
    entryPaths.some((p) => p.toLowerCase().includes('encryption.xml'))
  ) {
    return {
      ok: false,
      code: 'ENCRYPTED',
      message:
        '암호화된 한글(.hwpx) 문서는 직접 읽을 수 없습니다. 암호를 해제하거나 PDF로 저장해 올려주세요.',
    };
  }

  const sectionPaths = entryPaths
    .filter((p) => /^contents\/section\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/(\d+)\.xml$/i)?.[1] || 0);
      const nb = Number(b.match(/(\d+)\.xml$/i)?.[1] || 0);
      return na - nb;
    });

  if (sectionPaths.length === 0) {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      message: '한글(.hwpx) 문서 내부에서 본문 섹션을 찾지 못했습니다.',
    };
  }

  const decoder = new TextDecoder('utf-8');
  const allBlocks: string[] = [];
  let totalTables = 0;

  for (const path of sectionPaths) {
    const xml = decoder.decode(entries[path]);
    const { blocks, tableCount } = extractHwpxSectionBlocks(xml);
    totalTables += tableCount;
    allBlocks.push(...blocks);
  }

  const combined = allBlocks
    .join('\n\n')
    .slice(0, MAX_EXTRACTED_DOC_CHARS)
    .trim();

  if (!combined) {
    return {
      ok: false,
      code: 'EMPTY_CONTENT',
      message:
        '한글(.hwpx) 문서에서 읽을 수 있는 텍스트·표 내용을 찾지 못했습니다. 스캔 이미지만 포함된 문서라면 PDF로 저장해 올려주세요.',
    };
  }

  return { ok: true, text: combined, tableCount: totalTables };
}

function decodeHwp5ParaText(payload: Uint8Array): string {
  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength
  );
  const unitCount = Math.floor(payload.byteLength / 2);
  const chars: string[] = [];

  for (let i = 0; i < unitCount; ) {
    const code = view.getUint16(i * 2, true);
    if (code === 0) {
      i += 1;
      continue;
    }
    if (HWP5_EIGHT_UNIT_CONTROLS.has(code)) {
      if (code === HWP5_CONTROL_TAB) {
        chars.push('\t');
      }
      i += 8;
      continue;
    }
    if (code === HWP5_CONTROL_LINE_BREAK || code === HWP5_CONTROL_PARA_BREAK) {
      chars.push('\n');
      i += 1;
      continue;
    }
    if (code === HWP5_CONTROL_HYPHEN) {
      chars.push('-');
      i += 1;
      continue;
    }
    if (code === HWP5_CONTROL_NBSP || code === HWP5_CONTROL_FIXED_SPACE) {
      chars.push(' ');
      i += 1;
      continue;
    }
    if (code >= 32) {
      chars.push(String.fromCharCode(code));
    }
    i += 1;
  }

  return chars
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decompressHwp5Stream(raw: Uint8Array): Uint8Array {
  try {
    return inflateSync(raw);
  } catch {
    return unzlibSync(raw);
  }
}

function parseHwp5SectionRecords(sectionBytes: Uint8Array): {
  blocks: string[];
  tableCount: number;
} {
  const view = new DataView(
    sectionBytes.buffer,
    sectionBytes.byteOffset,
    sectionBytes.byteLength
  );
  const blocks: string[] = [];
  let tableCount = 0;

  interface ActiveTableState {
    tableLevel: number;
    colCount: number;
    cells: string[];
    currentCellParts: string[] | null;
  }

  let activeTable: ActiveTableState | null = null;

  const flushActiveTable = () => {
    if (!activeTable) return;
    if (activeTable.currentCellParts !== null) {
      activeTable.cells.push(activeTable.currentCellParts.join(' ').trim());
      activeTable.currentCellParts = null;
    }
    if (activeTable.cells.length > 0) {
      const cols = Math.max(1, activeTable.colCount);
      const rows: string[][] = [];
      for (let idx = 0; idx < activeTable.cells.length; idx += cols) {
        rows.push(activeTable.cells.slice(idx, idx + cols));
      }
      const md = formatMarkdownTableRows(rows);
      if (md) {
        tableCount++;
        blocks.push(md);
      }
    }
    activeTable = null;
  };

  let offset = 0;
  while (offset + 4 <= sectionBytes.byteLength) {
    const header = view.getUint32(offset, true);
    offset += 4;
    const tagId = header & 0x3ff;
    const level = (header >> 10) & 0x3ff;
    let size = (header >> 20) & 0xfff;
    if (size === 0xfff) {
      if (offset + 4 > sectionBytes.byteLength) break;
      size = view.getUint32(offset, true);
      offset += 4;
    }
    if (offset + size > sectionBytes.byteLength) break;

    const payload = sectionBytes.subarray(offset, offset + size);
    offset += size;

    // 표 수준(level) 밖으로 빠져나오면 진행 중인 표를 마크다운 테이블로 확정
    if (activeTable && level < activeTable.tableLevel) {
      flushActiveTable();
    }

    if (tagId === HWPTAG_TABLE && payload.byteLength >= 8) {
      flushActiveTable();
      const tblView = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength
      );
      const colCount = tblView.getUint16(6, true) || 1;
      activeTable = {
        tableLevel: level,
        colCount,
        cells: [],
        currentCellParts: null,
      };
      continue;
    }

    if (tagId === HWPTAG_LIST_HEADER && activeTable && level === activeTable.tableLevel) {
      if (activeTable.currentCellParts !== null) {
        activeTable.cells.push(activeTable.currentCellParts.join(' ').trim());
      }
      activeTable.currentCellParts = [];
      continue;
    }

    if (tagId === HWPTAG_PARA_TEXT) {
      const text = decodeHwp5ParaText(payload);
      if (!text) continue;
      if (activeTable && activeTable.currentCellParts !== null) {
        activeTable.currentCellParts.push(text);
      } else {
        blocks.push(text);
      }
    }
  }

  flushActiveTable();
  return { blocks, tableCount };
}

function decodeUtf16LeSafe(bytes: Uint8Array): string {
  const decoder = new TextDecoder('utf-16le');
  return decoder.decode(bytes).replace(/\0/g, '').trim();
}

/**
 * 구형 한글 5.0(`.hwp`, OLE2 Compound File Binary) 문서에서 텍스트와 표 구조를 추출합니다.
 */
export function extractHwp5DocumentText(
  bytes: Uint8Array
): KoreanDocExtractResult {
  let container: CFB.CFB$Container;
  try {
    container = CFB.read(bytes, { type: 'array' });
  } catch {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      message:
        '한글(.hwp) 파일 형식이 손상되었거나 지원되지 않는 구버전(HWP 3.0 등) 문서입니다. 한글에서 HWPX 또는 PDF로 저장해 올려주세요.',
    };
  }

  const headerEntry = CFB.find(container, 'FileHeader');
  if (!headerEntry || !headerEntry.content) {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      message: '올바른 한글 5.0(.hwp) 문서 헤더를 찾지 못했습니다.',
    };
  }

  const headerBytes = Uint8Array.from(headerEntry.content);
  const sig = new TextDecoder('ascii').decode(headerBytes.subarray(0, 17));
  if (!sig.startsWith(HWP5_FILE_HEADER_SIGNATURE)) {
    return {
      ok: false,
      code: 'INVALID_FORMAT',
      message: '지원되지 않는 한글 파일 형식입니다. PDF 또는 HWPX로 저장해 올려주세요.',
    };
  }

  const headerView = new DataView(
    headerBytes.buffer,
    headerBytes.byteOffset,
    headerBytes.byteLength
  );
  const flags = headerBytes.byteLength >= 40 ? headerView.getUint32(36, true) : 0;

  if (flags & HWP5_FLAG_ENCRYPTED) {
    return {
      ok: false,
      code: 'ENCRYPTED',
      message:
        '암호화된 한글(.hwp) 파일은 직접 읽을 수 없습니다. 암호를 해제하거나 PDF로 저장해 올려주세요.',
    };
  }

  if (flags & HWP5_FLAG_DISTRIBUTED) {
    return {
      ok: false,
      code: 'DISTRIBUTED',
      message:
        '배포용 한글(.hwp) 문서는 편집 보호되어 읽을 수 없습니다. PDF로 저장해 올려주세요.',
    };
  }

  const isCompressed = Boolean(flags & HWP5_FLAG_COMPRESSED);
  const sectionPaths = container.FullPaths.filter((p) =>
    /\/BodyText\/Section\d+$/i.test(p)
  ).sort((a, b) => {
    const na = Number(a.match(/Section(\d+)$/i)?.[1] || 0);
    const nb = Number(b.match(/Section(\d+)$/i)?.[1] || 0);
    return na - nb;
  });

  const allBlocks: string[] = [];
  let totalTables = 0;

  for (const path of sectionPaths) {
    const entry = CFB.find(container, path);
    if (!entry || !entry.content || entry.content.length === 0) continue;
    try {
      const raw = Uint8Array.from(entry.content);
      const sectionData = isCompressed ? decompressHwp5Stream(raw) : raw;
      const { blocks, tableCount } = parseHwp5SectionRecords(sectionData);
      totalTables += tableCount;
      allBlocks.push(...blocks);
    } catch {
      // 손상 섹션은 건너뛰고 가능한 섹션 및 PrvText 폴백 진행
    }
  }

  let combined = allBlocks
    .join('\n\n')
    .slice(0, MAX_EXTRACTED_DOC_CHARS)
    .trim();

  if (!combined) {
    const prvEntry = CFB.find(container, 'PrvText');
    if (prvEntry?.content && prvEntry.content.length > 0) {
      combined = decodeUtf16LeSafe(Uint8Array.from(prvEntry.content)).slice(
        0,
        MAX_EXTRACTED_DOC_CHARS
      );
    }
  }

  if (!combined) {
    return {
      ok: false,
      code: 'EMPTY_CONTENT',
      message:
        '한글(.hwp) 문서에서 읽을 수 있는 텍스트·표 내용을 찾지 못했습니다. 스캔 이미지만 포함된 문서라면 PDF로 변환해 올려주세요.',
    };
  }

  return { ok: true, text: combined, tableCount: totalTables };
}
