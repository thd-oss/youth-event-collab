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
  UploadCloud,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  COLOR_PALETTE,
  ColorToken,
  EventItem,
  EventOperationMode,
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

export type WorkspaceSubTab = 'tasks' | 'meetings' | 'files' | 'members';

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
  activeEventMode: EventOperationMode;
  activeEventProgress: ProgressSummary;
  tfMembers: Member[];
  /** 임원 주관(EXEC_ONLY) 행사의 담당자 표시 이름 목록 */
  execOwnerNames?: string[];
  today: string;
  subTab: WorkspaceSubTab;
  onChangeSubTab: (tab: WorkspaceSubTab) => void;
  allEventTasksCount: number;
  eventMeetingNotesCount: number;
  eventFilesCount: number;
  memberTabCount?: number;
  canManage: boolean;
  canDeleteEvent?: boolean;
  canEditMeetings: boolean;
  canWriteFiles: boolean;
  canRemind: boolean;
  isMeAssigned?: boolean;
  backLabel?: string;
  onBack?: () => void;
  onOpenEventSwitcher?: () => void;
  onOpenCreateTask: () => void;
  onOpenCreateMeeting: () => void;
  onOpenUploadFile: () => void;
  onOpenAssignMember: () => void;
  onSelfJoinTf?: () => void;
  onOpenEditEvent: () => void;
  onOpenDeleteEvent?: () => void;
  onOpenReminder: () => void;
}

/**
 * 행사 상세(작업실) 캔버스 일체형 단일 통합 헤더 (모바일 + 데스크톱 공용).
 * - 기존 모바일/PC 이중 JSX 분기를 단일 반응형 구조로 통합해 모바일에서도 날짜·장소·진척률·담당자를 누락 없이 노출한다.
 * - 우측 Primary CTA는 현재 활성 탭에 맞춰 1개만 동적으로 교체해 뷰포트당 단일 Primary CTA 예산을 준수한다.
 * - 보조 관리 액션(알림 보내기·행사 수정·행사 삭제)은 공통 ActionOverflowMenu(⋯)로 수납한다.
 */
export const WorkspaceCompactHeader: React.FC<WorkspaceCompactHeaderProps> = ({
  activeEvent,
  activeEventColorToken,
  activeEventMode,
  activeEventProgress,
  tfMembers,
  execOwnerNames = [],
  today,
  subTab,
  onChangeSubTab,
  allEventTasksCount,
  eventMeetingNotesCount,
  eventFilesCount,
  memberTabCount,
  canManage,
  canDeleteEvent = false,
  canEditMeetings,
  canWriteFiles,
  canRemind,
  isMeAssigned = false,
  backLabel,
  onBack,
  onOpenEventSwitcher,
  onOpenCreateTask,
  onOpenCreateMeeting,
  onOpenUploadFile,
  onOpenAssignMember,
  onSelfJoinTf,
  onOpenEditEvent,
  onOpenDeleteEvent,
  onOpenReminder,
}) => {
  const [overviewOpen, setOverviewOpen] = useState(false);

  const isExecOnly = activeEventMode === 'EXEC_ONLY';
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

  const ownerChipNames = isExecOnly
    ? execOwnerNames
    : tfMembers.map((mem) => mem.name);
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
      icon: <Edit3 className="h-4 w-4 text-[#4E5968]" />,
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

  // 활성 서브탭별 단일 Primary CTA 결정 (1 Viewport = 1 Primary CTA)
  const renderTabPrimaryAction = () => {
    if (subTab === 'tasks' && canManage) {
      return (
        <button
          type="button"
          onClick={onOpenCreateTask}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs touch-manipulation select-none transition-transform duration-150 active:scale-[0.97] hover:bg-[#1B64DA] sm:px-3.5"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>업무 추가</span>
        </button>
      );
    }
    if (subTab === 'meetings' && canEditMeetings) {
      return (
        <button
          type="button"
          onClick={onOpenCreateMeeting}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs touch-manipulation select-none transition-transform duration-150 active:scale-[0.97] hover:bg-[#1B64DA] sm:px-3.5"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>
            회의록<span className="hidden @min-[390px]:inline"> 작성</span>
          </span>
        </button>
      );
    }
    if (subTab === 'files' && canWriteFiles) {
      return (
        <button
          type="button"
          onClick={onOpenUploadFile}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs touch-manipulation select-none transition-transform duration-150 active:scale-[0.97] hover:bg-[#1B64DA] sm:px-3.5"
        >
          <UploadCloud className="h-3.5 w-3.5 shrink-0" />
          <span>
            <span className="hidden @min-[390px]:inline">파일 </span>업로드
          </span>
        </button>
      );
    }
    if (subTab === 'members') {
      if (canManage && !isExecOnly) {
        return (
          <button
            type="button"
            onClick={onOpenAssignMember}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs touch-manipulation select-none transition-transform duration-150 active:scale-[0.97] hover:bg-[#1B64DA] sm:px-3.5"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>멤버 배정</span>
          </button>
        );
      }
      if (!isExecOnly && !isMeAssigned && activeEvent.isRecruitingTf && onSelfJoinTf) {
        return (
          <button
            type="button"
            onClick={onSelfJoinTf}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3 py-1.5 text-[12.5px] font-bold text-white shadow-2xs touch-manipulation select-none transition-transform duration-150 active:scale-[0.97] hover:bg-[#1B64DA] sm:px-3.5"
          >
            <UserPlus className="h-3.5 w-3.5 shrink-0" />
            <span>TF 참여</span>
          </button>
        );
      }
    }
    return null;
  };

  return (
    <header className="@container space-y-2.5 bg-white px-4 pt-3 pb-3 md:space-y-3 md:bg-transparent md:px-0.5 md:pt-0.5 md:pb-0">
      {/* 1행: 출발지 뒤로가기 + 행사 전환 타이틀 + 탭별 단일 Primary CTA + ⋯ */}
      <div className="flex items-start justify-between gap-2 sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={`${backLabel || '이전'}으로 돌아가기`}
              className="ui-target-btn inline-flex min-h-[36px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2 py-1 text-[12px] font-bold text-[#4E5968] touch-manipulation select-none transition-colors duration-150 hover:bg-[#E5E8EB] hover:text-[#191F28] active:scale-[0.97] md:bg-white/90 md:ring-1 md:ring-[#E2E7EE] sm:px-2.5"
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
            className="group flex min-h-[36px] min-w-0 items-center gap-1.5 rounded-xl px-1 py-0.5 text-left touch-manipulation transition-colors duration-150 hover:bg-white/70 active:opacity-75"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: palette.bg }}
            />
            <h2 className="text-ko-wrap truncate text-[17px] font-extrabold tracking-tight text-[#191F28] group-hover:text-[#1B64DA] sm:text-[20px]">
              {activeEvent.title}
            </h2>
            <ChevronDown className="h-4 w-4 shrink-0 text-[#8B95A1] transition-colors group-hover:text-[#1B64DA]" />
          </button>

          <div className="hidden shrink-0 items-center gap-1.5 @min-[600px]:flex">
            <RolePill label={dDayLabel} colorToken={activeEventColorToken} />
            {isExecOnly && <RolePill label="임원 주관" colorToken="violet" />}
            {!isExecOnly && activeEvent.isRecruitingTf && (
              <RolePill label="TF 모집중" colorToken="slate" />
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {renderTabPrimaryAction()}
          {overflowItems.length > 0 && (
            <ActionOverflowMenu
              label="행사 추가 작업"
              items={overflowItems}
            />
          )}
        </div>
      </div>

      {/* 2행: 모바일·PC 공통 컴팩트 메타 스트립 (날짜 · 장소 · 진척률 · 담당자 + 개요 펼침) */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[12px] text-[#6B7684]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums @min-[600px]:hidden"
            style={{ backgroundColor: palette.softBg, color: palette.text }}
          >
            {dDayLabel}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium tabular-nums">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
            {formatKoreanShortDate(activeEvent.startDate)}
            {activeEvent.endDate !== activeEvent.startDate
              ? ` ~ ${formatKoreanShortDate(activeEvent.endDate)}`
              : ''}
          </span>
          {activeEvent.location && (
            <span className="inline-flex max-w-[13rem] min-w-0 items-center gap-1 sm:max-w-[18rem]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" />
              <span className="truncate">{activeEvent.location}</span>
            </span>
          )}
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums">
            <span className="font-bold text-[#191F28]">
              {activeEventProgress.percent}%
            </span>
            <span
              aria-hidden="true"
              className="h-1.5 w-11 overflow-hidden rounded-full bg-[#E2E7EE]"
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
            <span className="text-[11.5px] font-medium text-[#8B95A1]">
              {activeEventProgress.done}/{activeEventProgress.total}
            </span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {ownerChipNames.length > 0 && (
            <ExpandableMemberChips
              names={ownerChipNames}
              emptyText={isExecOnly ? '임원단' : '미배정'}
              size="xs"
              surface="white"
            />
          )}
          {hasOverviewDetails && (
            <button
              type="button"
              onClick={() => setOverviewOpen((v) => !v)}
              aria-expanded={overviewOpen}
              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11.5px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
                overviewOpen
                  ? 'bg-[#EEF5FF] text-[#1B64DA]'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB] md:bg-white/80 md:ring-1 md:ring-[#E2E7EE]'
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
        <div className="space-y-1.5 rounded-2xl bg-[#F7F9FC] px-3.5 py-2.5 text-[12.5px] text-[#4E5968] md:bg-white/85 md:ring-1 md:ring-[#E5E8EB]">
          {purposeText && (
            <p className="text-ko-wrap leading-relaxed text-[#333D4B]">
              {purposeText}
            </p>
          )}
          {(budgetText || headcount > 0) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold text-[#6B7684] tabular-nums">
              {budgetText && (
                <span className="text-[#191F28]">예산 {budgetText}</span>
              )}
              {headcount > 0 && <span>예상 인원 약 {headcount}명</span>}
            </div>
          )}
        </div>
      )}

      {/* 3행: 4탭 세그먼트 스트립 (임원 주관 행사 자동 적응) */}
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
            label: isExecOnly ? '회의록' : 'TF 회의록',
            shortLabel: '회의록',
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
            label: isExecOnly ? '담당 임원' : 'TF 멤버',
            shortLabel: isExecOnly ? '담당' : '멤버',
            count: resolvedMemberCount,
            icon: <Users className="h-3.5 w-3.5 text-[#00A870]" />,
          },
        ]}
      />
    </header>
  );
};
