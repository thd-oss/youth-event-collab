export type BylawsLineKind = 'lead' | 'clause' | 'item' | 'subitem' | 'text';

export interface BylawsArticleLine {
  kind: BylawsLineKind;
  marker?: string;
  body: string;
  raw: string;
}

export interface BylawsArticle {
  id: string;
  /** 예: "제5조(자격)" */
  heading: string;
  /** 예: "제5조" */
  numberLabel: string;
  /** 예: "자격" */
  titleLabel: string;
  /** 조항 첫 줄의 본문(있을 경우) + 하위 항/호/목 */
  lines: BylawsArticleLine[];
  rawText: string;
}

export interface BylawsChapter {
  id: string;
  /** 예: "제1장 총칙" */
  title: string;
  /** 예: "제1장" */
  shortLabel: string;
  articles: BylawsArticle[];
}

export interface BylawsDiffLine {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

const CHAPTER_REGEX = /^#{1,3}\s*(?:\*\*)?\s*(제\s*\d+\s*장[^*]*?)(?:\*\*)?\s*$/;
const ARTICLE_REGEX =
  /^(?:\*\*)?\s*(제\s*\d+\s*조(?:\s*의\s*\d+)?)\s*(?:\(([^)]+)\))?\s*(?:\*\*)?\s*(.*)$/;
const CLAUSE_REGEX = /^([①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮])\s*(.*)$/;
const ITEM_REGEX = /^(\d+\.)\s+(.*)$/;
const SUBITEM_REGEX = /^([가-힣]\.)\s+(.*)$/;

function stripOuterBold(text: string): string {
  return text.replace(/^\*\*|\*\*$/g, '').trim();
}

function classifyArticleLine(trimmed: string): BylawsArticleLine {
  const clauseMatch = trimmed.match(CLAUSE_REGEX);
  if (clauseMatch) {
    return {
      kind: 'clause',
      marker: clauseMatch[1],
      body: clauseMatch[2].trim(),
      raw: trimmed,
    };
  }
  const itemMatch = trimmed.match(ITEM_REGEX);
  if (itemMatch) {
    return {
      kind: 'item',
      marker: itemMatch[1],
      body: itemMatch[2].trim(),
      raw: trimmed,
    };
  }
  const subitemMatch = trimmed.match(SUBITEM_REGEX);
  if (subitemMatch) {
    return {
      kind: 'subitem',
      marker: subitemMatch[1],
      body: subitemMatch[2].trim(),
      raw: trimmed,
    };
  }
  return { kind: 'text', body: trimmed, raw: trimmed };
}

/**
 * 표준 법령 형식의 회칙 마크다운을 장(Chapter) → 조(Article) → 항/호/목 구조로 파싱한다.
 */
export function parseBylawsDocument(content: string): BylawsChapter[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const chapters: BylawsChapter[] = [];
  let currentChapter: BylawsChapter | null = null;
  let currentArticle: BylawsArticle | null = null;
  let articleSeq = 0;

  const ensureChapter = (title = '본문') => {
    if (!currentChapter) {
      const shortMatch = title.match(/^제\s*\d+\s*장/);
      currentChapter = {
        id: `bylaw-ch-${chapters.length + 1}`,
        title,
        shortLabel: shortMatch ? shortMatch[0].replace(/\s+/g, '') : title,
        articles: [],
      };
      chapters.push(currentChapter);
    }
    return currentChapter;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 최상위 문서 제목(# 대한예수교장로회...)은 헤더에서 별도 표기하므로 중복 스킵
    if (/^#\s+/.test(trimmed) && !CHAPTER_REGEX.test(trimmed)) {
      continue;
    }

    const chapterMatch = trimmed.match(CHAPTER_REGEX);
    if (chapterMatch) {
      const chTitle = stripOuterBold(chapterMatch[1]);
      const shortMatch = chTitle.match(/^제\s*\d+\s*장/);
      currentChapter = {
        id: `bylaw-ch-${chapters.length + 1}`,
        title: chTitle,
        shortLabel: shortMatch ? shortMatch[0].replace(/\s+/g, '') : chTitle,
        articles: [],
      };
      chapters.push(currentChapter);
      currentArticle = null;
      continue;
    }

    const articleMatch = trimmed.match(ARTICLE_REGEX);
    if (articleMatch) {
      articleSeq += 1;
      const numberLabel = articleMatch[1].replace(/\s+/g, '');
      const titleLabel = (articleMatch[2] || '').trim();
      const rest = articleMatch[3].trim();
      const heading = titleLabel
        ? `${numberLabel}(${titleLabel})`
        : numberLabel;
      const chapter = ensureChapter();
      const nextArticle: BylawsArticle = {
        id: `bylaw-art-${articleSeq}`,
        heading,
        numberLabel,
        titleLabel,
        lines: rest ? [{ kind: 'lead', body: rest, raw: rest }] : [],
        rawText: trimmed,
      };
      chapter.articles.push(nextArticle);
      currentArticle = nextArticle;
      continue;
    }

    const parsedLine = classifyArticleLine(trimmed);
    if (currentArticle) {
      currentArticle.lines.push(parsedLine);
      currentArticle.rawText += `\n${trimmed}`;
    } else {
      const chapter = ensureChapter();
      articleSeq += 1;
      const fallback: BylawsArticle = {
        id: `bylaw-art-${articleSeq}`,
        heading: '안내',
        numberLabel: '',
        titleLabel: '안내',
        lines: [parsedLine],
        rawText: trimmed,
      };
      chapter.articles.push(fallback);
      currentArticle = fallback;
    }
  }

  return chapters;
}

/**
 * 두 회칙 본문 간 추가·수정·삭제된 조항 제목 목록을 자동 추출한다.
 */
export function detectChangedBylawsArticles(
  previousContent: string,
  nextContent: string
): string[] {
  const toArticleMap = (text: string): Map<string, string> => {
    const map = new Map<string, string>();
    const chapters = parseBylawsDocument(text);
    chapters.forEach((ch) => {
      ch.articles.forEach((art) => {
        map.set(art.heading, art.rawText.replace(/\s+/g, ' ').trim());
      });
    });
    return map;
  };

  const prevMap = toArticleMap(previousContent);
  const nextMap = toArticleMap(nextContent);
  const changed: string[] = [];

  for (const [heading, nextRaw] of nextMap.entries()) {
    const prevRaw = prevMap.get(heading);
    if (prevRaw === undefined) {
      changed.push(`${heading} 신설`);
    } else if (prevRaw !== nextRaw) {
      changed.push(heading);
    }
  }
  for (const heading of prevMap.keys()) {
    if (!nextMap.has(heading)) {
      changed.push(`${heading} 삭제`);
    }
  }

  return changed;
}

/**
 * 개정 이력 비교용 LCS 줄 단위 Diff (변경 없는 줄 포함 반환 → UI에서 변경 구간 중심으로 표시).
 */
export function computeBylawsLineDiff(
  previousContent: string,
  nextContent: string
): BylawsDiffLine[] {
  const prevLines = previousContent
    ? previousContent.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean)
    : [];
  const nextLines = nextContent
    ? nextContent.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean)
    : [];

  const n = prevLines.length;
  const m = nextLines.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (prevLines[i] === nextLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const diff: BylawsDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (prevLines[i] === nextLines[j]) {
      diff.push({ type: 'equal', text: prevLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'removed', text: prevLines[i] });
      i += 1;
    } else {
      diff.push({ type: 'added', text: nextLines[j] });
      j += 1;
    }
  }
  while (i < n) {
    diff.push({ type: 'removed', text: prevLines[i++] });
  }
  while (j < m) {
    diff.push({ type: 'added', text: nextLines[j++] });
  }
  return diff;
}
