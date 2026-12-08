import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  Cloud,
  Edit3,
  FileText,
  FolderKanban,
  MapPin,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import {
  COLOR_PALETTE,
  ColorToken,
  EventItem,
  EventOperationMode,
  Member,
} from '../types/domain';
import { OPERATION_MODE_META } from '../utils/planTagEngine';
import { ProgressSummary } from '../utils/scheduleEngine';
import { formatDDayLabel, formatKoreanShortDate } from '../utils/temporalBridge';
import { MemberAvatar, ResponsiveTabStrip, RolePill } from './UiPrimitives';

export type WorkspaceSubTab = 'tasks' | 'meetings' | 'files' | 'members';

interface WorkspaceCompactHeaderProps {
  activeEvent: EventItem;
  activeEventColorToken: ColorToken;
  activeEventMode: EventOperationMode;
  activeEventProgress: ProgressSummary;
  tfMembers: Member[];
  today: string;
  subTab: WorkspaceSubTab;
  onChangeSubTab: (tab: WorkspaceSubTab) => void;
  allEventTasksCount: number;
  eventMeetingNotesCount: number;
  eventFilesCount: number;
  activeFilterCount: number;
  canManage: boolean;
  canCreateEvent: boolean;
  canRemind: boolean;
  backLabel?: string;
  onBack?: () => void;
  onOpenEventSwitcher?: () => void;
  onOpenCreateEvent: () => void;
  onOpenCreateTask: () => void;
  onOpenEditEvent: () => void;
  onOpenReminder: () => void;
  onOpenAnnualPlan?: () => void;
  onOpenFilterSheet: () => void;
}

/**
 * 행사 작업실 단일 컴팩트 헤더 (데스크톱 + 모바일 공용).
 * - 기존 3단 카드(행사 스트립 + 헤더/버튼5개/해시태그 + 필터)를 1개 컴팩트 카드로 압축해
 *   첫 화면(Above-the-fold)에서 업무 스텝과 인라인 체크리스트가 바로 보이도록 최적화한다.
 * - Primary CTA는 '+ 스텝 추가' 1개만 유지하고, 보조 액션은 '⋯' 메뉴로 수납한다.
 */
export const WorkspaceCompactHeader: React.FC<WorkspaceCompactHeaderProps> = ({
  activeEvent,
  activeEventColorToken,
  activeEventMode,
  activeEventProgress,
  tfMembers,
  today,
  subTab,
  onChangeSubTab,
  allEventTasksCount,
  eventMeetingNotesCount,
  eventFilesCount,
  activeFilterCount,
  canManage,
  canCreateEvent,
  canRemind,
  backLabel,
  onBack,
  onOpenEventSwitcher,
  onOpenCreateEvent,
  onOpenCreateTask,
  onOpenEditEvent,
  onOpenReminder,
  onOpenAnnualPlan,
  onOpenFilterSheet,
}) => {
  const [openMenu, setOpenMenu] = useState<'desktop' | 'mobile' | null>(null);
  const desktopMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  const palette = COLOR_PALETTE[activeEventColorToken] || COLOR_PALETTE.blue;
  const dDayLabel = formatDDayLabel(activeEvent.startDate, today);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const inDesktop = desktopMenuRef.current?.contains(target);
      const inMobile = mobileMenuRef.current?.contains(target);
      if (!inDesktop && !inMobile) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const overflowItems: Array<{
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [];

  if (canRemind) {
    overflowItems.push({
      id: 'remind',
      label: '알림 보내기',
      icon: <Bell className="h-4 w-4 shrink-0 text-[#F59E0B]" />,
      onClick: onOpenReminder,
    });
  }
  if (canManage) {
    overflowItems.push({
      id: 'edit',
      label: '일정 수정',
      icon: <Edit3 className="h-4 w-4 shrink-0 text-[#4E5968]" />,
      onClick: onOpenEditEvent,
    });
  }
  if (onOpenAnnualPlan) {
    overflowItems.push({
      id: 'annual',
      label: '연간 계획 보기',
      icon: <FolderKanban className="h-4 w-4 shrink-0 text-[#4E5968]" />,
      onClick: onOpenAnnualPlan,
    });
  }
  if (canCreateEvent) {
    overflowItems.push({
      id: 'create_event',
      label: '새 행사 만들기',
      icon: <Plus className="h-4 w-4 shrink-0 text-[#3182F6]" />,
      onClick: onOpenCreateEvent,
    });
  }

  const renderOverflowMenu = () => (
    <div
      role="menu"
      aria-label="행사 추가 작업"
      className="absolute top-full right-0 z-30 mt-1.5 w-48 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E5E8EB] bg-white p-1.5 shadow-lg"
    >
      {overflowItems.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          onClick={() => {
            setOpenMenu(null);
            item.onClick();
          }}
          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-semibold text-[#191F28] touch-manipulation select-none transition-colors duration-150 hover:bg-[#F2F4F6] active:bg-[#E5E8EB]"
        >
          {item.icon}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      {/* 모바일 초컴팩트 헤더 (< md) */}
      <section className="bg-white md:hidden">
        {/* 1행: 뒤로가기 + 행사 전환 트리거 + D-Day + 더보기(⋯) */}
        <div className="flex items-center justify-between gap-1.5 border-b border-[#F2F4F6] px-3 py-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={`${backLabel || '이전'}으로 돌아가기`}
              className="ui-target-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#333D4B] transition active:bg-[#F2F4F6]"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenEventSwitcher}
            aria-label="조회 중인 행사 전환"
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left touch-manipulation transition-opacity duration-150 active:opacity-75"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: palette.bg }}
            />
            <span className="truncate text-[15.5px] font-bold tracking-tight text-[#191F28]">
              {activeEvent.title}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[#6B7684]" />
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              style={{
                backgroundColor: palette.softBg,
                color: palette.text,
              }}
            >
              {dDayLabel}
            </span>
            {overflowItems.length > 0 && (
              <div ref={mobileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'mobile' ? null : 'mobile'))
                  }
                  aria-label="행사 더보기 메뉴"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'mobile'}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[#4E5968] touch-manipulation select-none transition-colors duration-150 hover:bg-[#F2F4F6] active:bg-[#E5E8EB]"
                >
                  <MoreHorizontal className="h-5 w-5" />
                </button>
                {openMenu === 'mobile' && renderOverflowMenu()}
              </div>
            )}
          </div>
        </div>

        {/* 2행: 밑줄 4탭 */}
        <ResponsiveTabStrip
          variant="underline"
          equalWidth
          ariaLabel="행사 작업실 메뉴"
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
              label: 'TF 회의록',
              shortLabel: '회의록',
              count: eventMeetingNotesCount,
            },
            {
              id: 'files',
              label: '자료',
              count: eventFilesCount,
            },
            {
              id: 'members',
              label: 'TF 멤버',
              shortLabel: '멤버',
              count: tfMembers.length,
            },
          ]}
        />

        {/* 3행 (업무 스텝 탭): 진척률·체크 요약 + 필터 + 단일 Primary CTA(+ 스텝) */}
        {subTab === 'tasks' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold tabular-nums">
              <span className="shrink-0 whitespace-nowrap font-bold text-[#191F28]">
                진척 {activeEventProgress.percent}%
              </span>
              <span
                aria-hidden="true"
                className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-[#ECEFF2]"
              >
                <span
                  className={`block h-full w-full origin-left rounded-full transition-transform duration-200 ${
                    activeEventProgress.percent === 100
                      ? 'bg-[#00A870]'
                      : 'bg-[#3182F6]'
                  }`}
                  style={{
                    transform: `scaleX(${activeEventProgress.percent / 100})`,
                  }}
                />
              </span>
              {activeEventProgress.checklistTotal > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-[#6B7684]">
                  <CheckSquare className="h-3 w-3 shrink-0 text-[#3182F6]" />
                  {activeEventProgress.checklistDone}/
                  {activeEventProgress.checklistTotal}
                </span>
              ) : (
                <span className="shrink-0 whitespace-nowrap text-[11.5px] font-medium text-[#8B95A1]">
                  {activeEventProgress.done}/{activeEventProgress.total}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenFilterSheet}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-[12.5px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
                  activeFilterCount > 0
                    ? 'border-[#191F28] bg-[#191F28] text-white'
                    : 'border-[#E5E8EB] bg-white text-[#333D4B] active:bg-[#F2F4F6]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>필터</span>
                {activeFilterCount > 0 && (
                  <span className="tabular-nums">{activeFilterCount}</span>
                )}
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={onOpenCreateTask}
                  aria-label="스텝 추가"
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>스텝 추가</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 데스크톱 단일 컴팩트 헤더 (>= md) */}
      <section className="@container hidden rounded-3xl border border-[#E5E8EB] bg-white shadow-xs md:block">
        {/* 1행: 출발지 뒤로가기 + 행사 전환 트리거 + 배지 | 진척률 + Primary CTA + 더보기(⋯) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#FAFBFD] px-2.5 py-1 text-[12px] font-bold text-[#4E5968] transition hover:border-[#3182F6] hover:bg-[#EEF5FF] hover:text-[#1B64DA]"
              >
                <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                <span>{backLabel || '행사 목록'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenEventSwitcher}
              aria-label="다른 행사로 전환"
              className="group inline-flex min-w-0 max-w-full items-center gap-2 rounded-xl py-1 pr-2 text-left transition-colors duration-150 hover:bg-[#F7F8FA]"
            >
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: palette.bg }}
              />
              <h2 className="text-ko-wrap truncate text-[18px] font-bold tracking-tight text-[#191F28] group-hover:text-[#1B64DA]">
                {activeEvent.title}
              </h2>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#6B7684] transition-transform duration-150 group-hover:text-[#1B64DA]" />
            </button>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <RolePill label={dDayLabel} colorToken={activeEventColorToken} />
              <RolePill
                label={OPERATION_MODE_META[activeEventMode].shortLabel}
                colorToken={OPERATION_MODE_META[activeEventMode].colorToken}
              />
              {activeEventMode === 'TF_LED' && activeEvent.isRecruitingTf && (
                <RolePill label="TF 모집중" colorToken="slate" />
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-[#F2F4F6] bg-[#F9FAFB] px-3 py-1.5 text-[12px]">
              <span className="font-medium text-[#6B7684]">진척</span>
              <span className="font-bold text-[#191F28] tabular-nums">
                {activeEventProgress.percent}%
              </span>
              <span
                aria-hidden="true"
                className="h-1.5 w-14 overflow-hidden rounded-full bg-[#E5E8EB]"
              >
                <span
                  className={`block h-full w-full origin-left rounded-full transition-transform duration-200 ${
                    activeEventProgress.percent === 100
                      ? 'bg-[#00A870]'
                      : 'bg-[#3182F6]'
                  }`}
                  style={{
                    transform: `scaleX(${activeEventProgress.percent / 100})`,
                  }}
                />
              </span>
              <span className="text-[11.5px] font-medium text-[#8B95A1] tabular-nums">
                {activeEventProgress.done}/{activeEventProgress.total}
              </span>
            </div>

            {canManage && (
              <button
                type="button"
                onClick={onOpenCreateTask}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12.5px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>스텝 추가</span>
              </button>
            )}

            {overflowItems.length > 0 && (
              <div ref={desktopMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'desktop' ? null : 'desktop'))
                  }
                  aria-label="행사 더보기 메뉴"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'desktop'}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#4E5968] touch-manipulation select-none transition-colors duration-150 hover:bg-[#F2F4F6] hover:text-[#191F28]"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
                {openMenu === 'desktop' && renderOverflowMenu()}
              </div>
            )}
          </div>
        </div>

        {/* 2행: 메타(일정·장소·TF 아바타) + 3개 워크스페이스 탭 통합 */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[#F2F4F6] px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1 py-2 text-[12px] text-[#6B7684]">
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
              {formatKoreanShortDate(activeEvent.startDate)}
              {activeEvent.endDate !== activeEvent.startDate
                ? ` ~ ${formatKoreanShortDate(activeEvent.endDate)}`
                : ''}
            </span>
            {activeEvent.location && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
                <span className="truncate">{activeEvent.location}</span>
              </span>
            )}
            {activeEventMode === 'TF_LED' && (
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                <span className="flex -space-x-1">
                  {tfMembers.slice(0, 5).map((mem) => (
                    <span
                      key={mem.id}
                      className="rounded-full ring-2 ring-white"
                    >
                      <MemberAvatar
                        name={mem.name}
                        colorToken={mem.avatarColor}
                        size="xs"
                      />
                    </span>
                  ))}
                </span>
                <span className="font-semibold text-[#4E5968] tabular-nums">
                  TF {tfMembers.length}명
                </span>
              </span>
            )}
          </div>

          <div className="shrink-0">
            <ResponsiveTabStrip
              variant="underline"
              ariaLabel="행사 작업실 메뉴"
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
                  label: 'TF 회의록',
                  count: eventMeetingNotesCount,
                  icon: <FileText className="h-3.5 w-3.5 text-[#7C3AED]" />,
                },
                {
                  id: 'files',
                  label: '자료',
                  count: eventFilesCount,
                  icon: <Cloud className="h-3.5 w-3.5 text-[#3182F6]" />,
                },
                {
                  id: 'members',
                  label: 'TF 멤버',
                  count: tfMembers.length,
                  icon: <Users className="h-3.5 w-3.5 text-[#00A870]" />,
                },
              ]}
            />
          </div>
        </div>
      </section>
    </>
  );
};
