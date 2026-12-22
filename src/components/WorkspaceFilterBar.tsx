import React from 'react';
import { CheckSquare, RotateCcw, SlidersHorizontal } from 'lucide-react';

export type WorkspaceScopeFilter = 'all' | 'tf' | 'standing';

interface WorkspaceFilterBarProps {
  activeFilterCount: number;
  expandableChecklistCount: number;
  hasAnyExpandedChecklist: boolean;
  onOpenFilterSheet: () => void;
  onResetFilters: () => void;
  onToggleAllChecklists: () => void;
}

/**
 * 실행 집중형 업무 탭 단일 컨트롤 바 (모바일 + 데스크톱 공용).
 * - 모든 조건(내 업무 · 미완료 · 업무 단계 · 협업 범위 · 임원 지원별)을 [필터] 시트 1곳으로 일원화한다.
 */
export const WorkspaceFilterBar: React.FC<WorkspaceFilterBarProps> = ({
  activeFilterCount,
  expandableChecklistCount,
  hasAnyExpandedChecklist,
  onOpenFilterSheet,
  onResetFilters,
  onToggleAllChecklists,
}) => {
  return (
    <section className="flex items-center justify-between gap-t2 px-4 py-0.5 md:px-0.5 md:py-0">
      <div className="flex items-center gap-t2">
        <button
          type="button"
          onClick={onOpenFilterSheet}
          className={`inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl px-3 py-1 text-[12px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
            activeFilterCount > 0
              ? 'bg-ink-primary text-white shadow-2xs'
              : 'bg-white text-ink-secondary ring-1 ring-line hover:text-ink-primary'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
          <span>필터</span>
          {activeFilterCount > 0 && (
            <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10.5px] font-bold leading-none tabular-nums">
              {activeFilterCount}
            </span>
          )}
        </button>

        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl px-2 py-1 text-[12px] font-semibold text-ink-muted touch-manipulation select-none transition-colors duration-150 hover:bg-white hover:text-ink-primary"
          >
            <RotateCcw className="h-3 w-3 shrink-0" />
            <span>초기화</span>
          </button>
        )}
      </div>

      {expandableChecklistCount > 0 && (
        <button
          type="button"
          onClick={onToggleAllChecklists}
          className="inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1 text-[12px] font-semibold text-ink-secondary ring-1 ring-line touch-manipulation select-none transition-colors duration-150 hover:text-ink-primary"
        >
          <CheckSquare className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
          <span>{hasAnyExpandedChecklist ? '체크 접기' : '체크 펼치기'}</span>
        </button>
      )}
    </section>
  );
};
