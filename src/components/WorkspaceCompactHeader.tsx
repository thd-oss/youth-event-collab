import React, { useState } from 'react';
import {
  Bell,
  Calendar,
  ChevronDown,
  ChevronLeft,
  Cloud,
  Edit3,
  FileText,
  Info,
  MapPin,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import {
  COLOR_PALETTE,
  ColorToken,
  EventItem,
  Member,
} from '../types/domain';
import { ProgressSummary } from '../utils/scheduleEngine';
import { formatDDayLabel, formatKoreanShortDate } from '../utils/temporalBridge';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ExpandableMemberChips,
  ResponsiveTabStrip,
  RolePill,
} from './UiPrimitives';

export type WorkspaceSubTab =
  | 'tasks'
  | 'meetings'
  | 'files'
  | 'members';

function formatBudgetShort(amount?: number): string | null {
  if (!amount || amount <= 0) return null;
  if (amount >= 10000 && amount % 10000 === 0) {
    return `${(amount / 10000).toLocaleString('ko-KR')}만원`;
  }
  return `${amount.toLocaleString('ko-KR')}원`;
}

interface WorkspaceCompactHeaderProps {
  activeEvent: EventItem;
  activeEventColorToken: ColorToken;
  activeEventProgress: ProgressSummary;
  tfMembers: Member[];
  today: string;
  subTab: WorkspaceSubTab;
  onChangeSubTab: (tab: WorkspaceSubTab) => void;
  allEventTasksCount: number;
  eventMeetingNotesCount: number;
  eventFilesCount: number;
  memberTabCount?: number;
  showProgress?: boolean;
  canManage: boolean;
  canDeleteEvent?: boolean;
  canRemind: boolean;
  backLabel?: string;
  onBack?: () => void;
  onOpenEventSwitcher?: () => void;
  onOpenEditEvent: () => void;
  onOpenDeleteEvent?: () => void;
  onOpenReminder: () => void;
  onOpenAssignees?: () => void;
}

/**
 * 행사 상세(작업실) 캔버스 일체형 단일 통합 헤더 (모바일 + 데스크톱 공용).
 * - 추가/업로드/배정 액션은 각 탭 하단 목록 맥락으로 위임하고, 헤더는 내비게이션·컨텍스트·⋯ 관리 메뉴에 집중한다.
 * - 보조 관리 액션(알림 보내기·행사 수정·행사 삭제)은 공통 ActionOverflowMenu(⋯)로 수납한다.
 */
export const WorkspaceCompactHeader: React.FC<WorkspaceCompactHeaderProps> = ({
  activeEvent,
  activeEventColorToken,
  activeEventProgress,
  tfMembers,
  today,
  subTab,
  onChangeSubTab,
  allEventTasksCount,
  eventMeetingNotesCount,
  eventFilesCount,
  memberTabCount,
  showProgress = true,
  canManage,
  canDeleteEvent = false,
  canRemind,
  backLabel,
  onBack,
  onOpenEventSwitcher,
  onOpenEditEvent,
  onOpenDeleteEvent,
  onOpenReminder,
  onOpenAssignees,
}) => {
  const [overviewOpen, setOverviewOpen] = useState(false);

  const palette = COLOR_PALETTE[activeEventColorToken] || COLOR_PALETTE.blue;
  const dDayLabel = formatDDayLabel(activeEvent.startDate, today);

  const purposeText = (
    activeEvent.planMeta?.purpose ||
    activeEvent.description ||
    ''
  ).trim();
  const budgetText = formatBudgetShort(activeEvent.planMeta?.estimatedBudgetKrw);
  const headcount = activeEvent.planMeta?.expectedHeadcount || 0;
  const hasOverviewDetails = Boolean(purposeText || budgetText || headcount > 0);

  const ownerChipNames = tfMembers.map((mem) => mem.name);
  const resolvedMemberCount = memberTabCount ?? tfMembers.length;

  const overflowItems: ActionOverflowMenuItem[] = [];
  if (canRemind) {
    overflowItems.push({
      id: 'remind',
      label: '알림 보내기',
      icon: <Bell className="h-4 w-4 text-[#F59E0B]" />,
      onClick: onOpenReminder,
    });
  }
  if (canManage) {
    overflowItems.push({
      id: 'edit',
      label: '행사 수정',
      icon: <Edit3 className="h-4 w-4 text-ink-secondary" />,
      onClick: onOpenEditEvent,
    });
  }
  if (canDeleteEvent && onOpenDeleteEvent) {
    overflowItems.push({
      id: 'delete',
      label: '행사 삭제',
      icon: <Trash2 className="h-4 w-4 text-[#C81E2B]" />,
      tone: 'danger',
      onClick: onOpenDeleteEvent,
    });
  }

  return (
    <header className="@container space-y-t3 rounded-[22px] bg-white px-4 pt-3 pb-3 shadow-card md:rounded-none md:bg-transparent md:px-0.5 md:pt-0.5 md:pb-0 md:shadow-none">
      {/* 1행: 출발지 뒤로가기 + 행사 전환 타이틀 + ⋯ */}
      <div className="flex items-start justify-between gap-t2 sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-t2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={`${backLabel || '이전'}으로 돌아가기`}
              className="ui-target-btn inline-flex min-h-[36px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl bg-surface-canvas px-2 py-1 text-[12px] font-bold text-ink-secondary touch-manipulation select-none transition-colors duration-150 hover:bg-line hover:text-ink-primary active:scale-[0.97] md:bg-white/90 md:ring-1 md:ring-line sm:px-2.5"
            >
              <ChevronLeft className="h-4 w-4 shrink-0" />
              <span className="hidden @min-[360px]:inline">
                {backLabel || '행사'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenEventSwitcher}
            aria-label="다른 행사로 전환"
            className="group flex min-h-[36px] min-w-0 items-center gap-t1 rounded-xl px-1 py-0.5 text-left touch-manipulation transition-colors duration-150 hover:bg-white/70 active:opacity-75"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: palette.bg }}
            />
            <h2 className="text-ko-wrap truncate text-[17px] font-extrabold tracking-tight text-ink-primary group-hover:text-brand-primary sm:text-[20px]">
              {activeEvent.title}
            </h2>
            <ChevronDown className="h-4 w-4 shrink-0 text-ink-subtle transition-colors group-hover:text-brand-primary" />
          </button>

          <div className="hidden shrink-0 items-center gap-t2 @min-[600px]:flex">
            <RolePill label={dDayLabel} colorToken={activeEventColorToken} />
            {activeEvent.isRecruitingTf && (
              <RolePill label="TF 모집중" colorToken="slate" />
            )}
          </div>
        </div>

        {overflowItems.length > 0 && (
          <div className="flex shrink-0 items-center gap-t2">
            <ActionOverflowMenu
              label="행사 추가 작업"
              items={overflowItems}
            />
          </div>
        )}
      </div>

      {/* 2행: 모바일·PC 공통 컴팩트 메타 스트립 (날짜 · 장소 · 진척률 · 담당자 + 개요 펼침) */}
      <div className="flex flex-wrap items-center justify-between gap-x-t3 gap-y-t2 text-[12px] text-ink-muted">
        <div className="flex min-w-0 flex-wrap items-center gap-x-t2 gap-y-t1">
          <span
            className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums @min-[600px]:hidden"
            style={{ backgroundColor: palette.softBg, color: palette.text }}
          >
            {dDayLabel}
          </span>
          <span className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap font-medium tabular-nums">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
            {formatKoreanShortDate(activeEvent.startDate)}
            {activeEvent.endDate !== activeEvent.startDate
              ? ` ~ ${formatKoreanShortDate(activeEvent.endDate)}`
              : ''}
          </span>
          {activeEvent.location && (
            <span className="inline-flex max-w-[13rem] min-w-0 items-center gap-t1 sm:max-w-[18rem]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
              <span className="truncate">{activeEvent.location}</span>
            </span>
          )}
          {showProgress && (
            <span className="inline-flex shrink-0 items-center gap-t2 whitespace-nowrap tabular-nums">
              <span className="font-bold text-ink-primary">
                {activeEventProgress.percent}%
              </span>
              <span
                aria-hidden="true"
                className="h-1.5 w-11 overflow-hidden rounded-full bg-line"
              >
                <span
                  className={`block h-full w-full origin-left rounded-full transition-transform duration-200 ${
                    activeEventProgress.percent === 100
                      ? 'bg-[#00A870]'
                      : 'bg-brand-primary'
                  }`}
                  style={{
                    transform: `scaleX(${activeEventProgress.percent / 100})`,
                  }}
                />
              </span>
              <span className="text-[11.5px] font-medium text-ink-subtle">
                {activeEventProgress.done}/{activeEventProgress.total}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-t2">
          {ownerChipNames.length > 0 ? (
            <div className="inline-flex flex-wrap items-center gap-t1">
              <ExpandableMemberChips
                names={ownerChipNames}
                emptyText="미배정"
                size="xs"
                surface="white"
              />
              {onOpenAssignees && (
                <button
                  type="button"
                  onClick={onOpenAssignees}
                  aria-label="행사 담당자 추가·편집"
                  title="담당자 추가·편집"
                  className="ui-target-btn inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-white text-brand-primary ring-1 ring-brand-border touch-manipulation transition hover:bg-brand-soft active:scale-95"
                >
                  <Plus className="h-3 w-3" />
                </button>
              )}
            </div>
          ) : (
            onOpenAssignees && (
              <button
                type="button"
                onClick={onOpenAssignees}
                className="inline-flex min-h-[26px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-full border border-dashed border-[#B9D3FA] bg-brand-soft px-2.5 py-0.5 text-[11.5px] font-bold text-brand-primary touch-manipulation transition hover:border-brand-primary hover:bg-brand-soft active:scale-[0.97]"
              >
                <Plus className="h-3 w-3 shrink-0" />
                <span>담당자 추가</span>
              </button>
            )
          )}
          {hasOverviewDetails && (
            <button
              type="button"
              onClick={() => setOverviewOpen((v) => !v)}
              aria-expanded={overviewOpen}
              className={`ui-target-btn inline-flex min-h-[32px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
                overviewOpen
                  ? 'bg-brand-soft text-brand-primary'
                  : 'bg-surface-canvas text-ink-secondary hover:bg-line md:bg-white/80 md:ring-1 md:ring-line'
              }`}
            >
              <Info className="h-3 w-3 shrink-0" />
              <span>개요</span>
            </button>
          )}
        </div>
      </div>

      {/* 점진적 노출: 행사 목적 · 예상 인원 · 배정 예산 (1탭 펼침) */}
      {overviewOpen && hasOverviewDetails && (
        <div className="space-y-t2 rounded-2xl bg-white/95 px-3.5 py-2.5 text-[12.5px] text-ink-secondary shadow-card-soft md:bg-white">
          {purposeText && (
            <p className="text-ko-wrap leading-relaxed text-ink-secondary">
              {purposeText}
            </p>
          )}
          {(budgetText || headcount > 0) && (
            <div className="flex flex-wrap items-center gap-x-t3 gap-y-t1 text-[12px] font-semibold text-ink-muted tabular-nums">
              {budgetText && (
                <span className="text-ink-primary">예산 {budgetText}</span>
              )}
              {headcount > 0 && <span>예상 인원 약 {headcount}명</span>}
            </div>
          )}
        </div>
      )}

      {/* 3행: 세그먼트 스트립 (4탭: 업무 · 회의록 · 자료 · 멤버) */}
      <ResponsiveTabStrip
        variant="segment"
        equalWidth
        ariaLabel="행사 상세 메뉴"
        value={subTab}
        onChange={onChangeSubTab}
        items={[
          {
            id: 'tasks',
            label: '업무',
            count: allEventTasksCount,
          },
          {
            id: 'meetings',
            label: '회의록',
            shortLabel: '회의록',
            count: eventMeetingNotesCount,
            icon: (
              <FileText className="hidden h-3.5 w-3.5 text-[#7C3AED] sm:block" />
            ),
          },
          {
            id: 'files',
            label: '자료',
            count: eventFilesCount,
            icon: (
              <Cloud className="hidden h-3.5 w-3.5 text-brand-primary sm:block" />
            ),
          },
          {
            id: 'members',
            label: '담당 멤버',
            shortLabel: '멤버',
            count: resolvedMemberCount,
            icon: (
              <Users className="hidden h-3.5 w-3.5 text-[#00A870] sm:block" />
            ),
          },
        ]}
      />
    </header>
  );
};
