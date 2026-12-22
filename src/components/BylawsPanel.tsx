import React, { useMemo, useState } from 'react';
import { BookOpenText, Edit3, History, Search, X } from 'lucide-react';
import {
  DepartmentBylaws,
  DepartmentBylawsRevision,
} from '../types/domain';
import { buildDefaultDepartmentBylaws } from '../constants/defaultBylaws';
import { BylawsArticleLine, parseBylawsDocument } from '../utils/bylawsParser';
import {
  BylawsEditModal,
  BylawsHistoryModal,
  BylawsSavePayload,
} from './BylawsModals';

interface BylawsPanelProps {
  bylaws?: DepartmentBylaws;
  canEdit: boolean;
  onSaveBylaws: (payload: BylawsSavePayload) => void;
}

function formatDateCompact(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/** 인라인 **강조** 및 검색어 하이라이트 렌더러 */
function renderFormattedText(text: string, query: string): React.ReactNode {
  const boldParts = text.split(/(\*\*[^*]+\*\*)/g);
  const cleanQuery = query.trim();

  const highlightText = (segment: string, keyPrefix: string) => {
    if (!cleanQuery) return segment;
    const escaped = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const chunks = segment.split(regex);
    return chunks.map((chunk, idx) =>
      chunk.toLowerCase() === cleanQuery.toLowerCase() ? (
        <mark
          key={`${keyPrefix}-h-${idx}`}
          className="rounded bg-[#FEF08A] px-0.5 font-bold text-ink-primary"
        >
          {chunk}
        </mark>
      ) : (
        <React.Fragment key={`${keyPrefix}-t-${idx}`}>{chunk}</React.Fragment>
      )
    );
  };

  return boldParts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`b-${idx}`} className="font-extrabold text-ink-primary">
          {highlightText(part.slice(2, -2), `b-${idx}`)}
        </strong>
      );
    }
    return (
      <React.Fragment key={`p-${idx}`}>
        {highlightText(part, `p-${idx}`)}
      </React.Fragment>
    );
  });
}

const ArticleLineRow: React.FC<{
  line: BylawsArticleLine;
  query: string;
}> = ({ line, query }) => {
  if (line.kind === 'clause') {
    return (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-t2 text-[13.5px] leading-[1.68] text-ink-secondary">
        <span className="font-bold text-brand-primary">{line.marker}</span>
        <span>{renderFormattedText(line.body, query)}</span>
      </div>
    );
  }
  if (line.kind === 'item') {
    return (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-t2 pl-4 text-[13px] leading-[1.65] text-ink-secondary sm:pl-5">
        <span className="font-bold text-ink-secondary tabular-nums">
          {line.marker}
        </span>
        <span>{renderFormattedText(line.body, query)}</span>
      </div>
    );
  }
  if (line.kind === 'subitem') {
    return (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-t2 pl-8 text-[12.5px] leading-[1.62] text-ink-muted sm:pl-10">
        <span className="font-bold text-ink-muted">{line.marker}</span>
        <span>{renderFormattedText(line.body, query)}</span>
      </div>
    );
  }
  return (
    <p className="text-[13.5px] leading-[1.68] text-ink-secondary">
      {renderFormattedText(line.body, query)}
    </p>
  );
};

export const BylawsPanel: React.FC<BylawsPanelProps> = ({
  bylaws,
  canEdit,
  onSaveBylaws,
}) => {
  const effectiveBylaws = useMemo(
    () => bylaws || buildDefaultDepartmentBylaws(),
    [bylaws]
  );

  const [query, setQuery] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoreDraft, setRestoreDraft] = useState<{
    content: string;
    summary: string;
  } | null>(null);

  const allChapters = useMemo(
    () => parseBylawsDocument(effectiveBylaws.content),
    [effectiveBylaws.content]
  );

  const totalArticlesCount = useMemo(
    () => allChapters.reduce((sum, ch) => sum + ch.articles.length, 0),
    [allChapters]
  );

  const normalizedQuery = query.trim().toLowerCase();

  const visibleChapters = useMemo(() => {
    if (!normalizedQuery) return allChapters;
    return allChapters
      .map((ch) => {
        const chapterTitleMatches = ch.title
          .toLowerCase()
          .includes(normalizedQuery);
        const matchingArticles = chapterTitleMatches
          ? ch.articles
          : ch.articles.filter(
              (art) =>
                art.heading.toLowerCase().includes(normalizedQuery) ||
                art.rawText.toLowerCase().includes(normalizedQuery)
            );
        return { ...ch, articles: matchingArticles };
      })
      .filter((ch) => ch.articles.length > 0);
  }, [allChapters, normalizedQuery]);

  const matchedArticlesCount = useMemo(
    () => visibleChapters.reduce((sum, ch) => sum + ch.articles.length, 0),
    [visibleChapters]
  );

  const scrollToChapter = (chapterId: string) => {
    const el = document.getElementById(chapterId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleOpenFreshEdit = () => {
    setRestoreDraft(null);
    setEditOpen(true);
  };

  const handleRestoreFromHistory = (rev: DepartmentBylawsRevision) => {
    setHistoryOpen(false);
    setRestoreDraft({
      content: rev.nextContent,
      summary: `v${rev.version} 버전 내용으로 복원`,
    });
    setEditOpen(true);
  };

  const updatedDateLabel = formatDateCompact(effectiveBylaws.updatedAt);

  return (
    <div className="space-y-t5">
      <section className="space-y-t3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-line md:p-t4 md:shadow-xs">
        {/* 상단 문서 헤더 */}
        <div className="flex flex-wrap items-start justify-between gap-t3 border-b border-surface-canvas pb-3.5">
          <div className="min-w-0 flex-1 space-y-t1">
            <div className="flex flex-wrap items-center gap-t2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-primary">
                <BookOpenText className="h-4 w-4" aria-hidden="true" />
              </span>
              <h3 className="text-ko-wrap text-[16.5px] font-extrabold tracking-tight text-ink-primary md:text-[18px]">
                {effectiveBylaws.title}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-x-t2 gap-y-t1 text-[12px] font-medium text-ink-muted tabular-nums">
              <span className="rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-bold text-ink-secondary">
                v{effectiveBylaws.version}
              </span>
              <span>
                총 {allChapters.length}장 · {totalArticlesCount}조
              </span>
              {updatedDateLabel && (
                <span>
                  최근 개정 {updatedDateLabel}
                  {effectiveBylaws.updatedByName
                    ? ` (${effectiveBylaws.updatedByName})`
                    : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-t2">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-1.5 text-[12px] font-bold text-ink-secondary transition hover:bg-surface-subtle"
            >
              <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>변경 이력</span>
              <span className="rounded-full bg-surface-canvas px-1.5 py-0.2 text-[10.5px] font-extrabold text-ink-secondary tabular-nums">
                {effectiveBylaws.revisions.length}
              </span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={handleOpenFreshEdit}
                className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border"
              >
                <Edit3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>편집</span>
              </button>
            )}
          </div>
        </div>

        {/* 키워드 빠른 검색 + 장별 점프 목차 */}
        <div className="space-y-t3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-subtle"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="회칙 조항 및 키워드 검색"
              placeholder="조항·키워드 검색 (예: 회비, 선거, 경조, 결석, 기혼)"
              className="w-full rounded-2xl border border-line bg-surface-subtle py-2.5 pr-9 pl-9 text-[13.5px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="검색어 지우기"
                className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle hover:bg-line hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {!normalizedQuery ? (
            <div className="no-scrollbar flex items-center gap-t2 overflow-x-auto pb-0.5">
              {allChapters.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => scrollToChapter(ch.id)}
                  className="shrink-0 whitespace-nowrap rounded-full border border-line bg-surface-subtle px-3 py-1 text-[12px] font-semibold text-ink-secondary transition hover:border-brand-border hover:bg-brand-soft hover:text-brand-primary"
                >
                  {ch.title}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12px] font-semibold text-brand-primary tabular-nums">
              검색 결과 {matchedArticlesCount}개 조항
            </p>
          )}
        </div>

        {/* 본문: 장 → 조 → 항/호/목 계층 렌더링 */}
        {visibleChapters.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line-strong py-12 text-center">
            <p className="text-[14px] font-bold text-ink-secondary">
              "{query.trim()}"에 해당하는 조항이 없습니다
            </p>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="mt-t3 rounded-xl bg-brand-soft px-3.5 py-1.5 text-[12.5px] font-bold text-brand-primary"
            >
              전체 회칙 보기
            </button>
          </div>
        ) : (
          <div className="space-y-t5 pt-1">
            {visibleChapters.map((chapter) => (
              <div
                key={chapter.id}
                id={chapter.id}
                className="scroll-mt-24 space-y-t3"
              >
                <div className="flex items-center gap-t2 border-b border-line pb-2">
                  <h4 className="text-[15px] font-extrabold tracking-tight text-ink-primary">
                    {renderFormattedText(chapter.title, query)}
                  </h4>
                  <span className="shrink-0 rounded-md bg-surface-canvas px-1.5 py-0.5 text-[11px] font-semibold text-ink-muted tabular-nums">
                    {chapter.articles.length}조
                  </span>
                </div>

                <div className="space-y-t3">
                  {chapter.articles.map((article) => {
                    const hasInlineLead =
                      article.lines.length > 0 &&
                      article.lines[0].kind === 'lead';
                    const leadLine = hasInlineLead ? article.lines[0] : null;
                    const bodyLines = hasInlineLead
                      ? article.lines.slice(1)
                      : article.lines;

                    return (
                      <article
                        key={article.id}
                        className="rounded-2xl border border-surface-recessed bg-surface-subtle px-3.5 py-3 md:px-4 md:py-3.5"
                      >
                        <div className="text-[13.5px] leading-[1.68] text-ink-secondary">
                          <span className="mr-1.5 font-extrabold text-brand-primary">
                            {renderFormattedText(article.heading, query)}
                          </span>
                          {leadLine &&
                            renderFormattedText(leadLine.body, query)}
                        </div>

                        {bodyLines.length > 0 && (
                          <div className="mt-t2 space-y-t1">
                            {bodyLines.map((line, idx) => (
                              <ArticleLineRow
                                key={`${article.id}-line-${idx}`}
                                line={line}
                                query={query}
                              />
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <BylawsEditModal
        open={editOpen}
        bylaws={effectiveBylaws}
        prefillContent={restoreDraft?.content}
        prefillSummary={restoreDraft?.summary}
        onSave={onSaveBylaws}
        onClose={() => setEditOpen(false)}
      />

      <BylawsHistoryModal
        open={historyOpen}
        revisions={effectiveBylaws.revisions}
        canEdit={canEdit}
        onRestoreRevision={handleRestoreFromHistory}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  );
};
