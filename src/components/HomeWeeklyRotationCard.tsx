import React, { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../types/domain';
import {
  findUpcomingRotationSlots,
  formatRotationDisplayTitle,
  getTermRotationSchedules,
  resolveRotationSlot,
} from '../utils/rotationEngine';
import { todayPlainDateIso } from '../utils/temporalBridge';
import { ContentZone, SectionHeader } from './UiPrimitives';

interface HomeWeeklyRotationCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onOpenRotations: () => void;
}

function formatCompactMonthDay(dateIso?: string, fallbackLabel?: string): string {
  if (dateIso) {
    const parts = dateIso.split('-').map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) {
      return `${parts[1]}/${parts[2]}`;
    }
  }
  return fallbackLabel || '';
}

/**
 * 매주 메인(홈)에서 즉시 확인하는 '다음 순번' 1행 3열 컴팩트 카드.
 */
export const HomeWeeklyRotationCard: React.FC<HomeWeeklyRotationCardProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onOpenRotations,
}) => {
  const today = todayPlainDateIso();

  const upcomingRows = useMemo(() => {
    const schedules = getTermRotationSchedules(snapshot, activeTerm);
    return schedules.map((schedule) => {
      const nextSlots = findUpcomingRotationSlots(schedule, 14, today);
      const primarySlot = nextSlots[0] || schedule.slots[0];
      const resolved = primarySlot
        ? resolveRotationSlot(snapshot.members, primarySlot)
        : null;
      const isMine = Boolean(
        resolved && resolved.recipientMemberId === currentMember.id
      );
      return {
        schedule,
        slot: primarySlot,
        resolved,
        isMine,
      };
    });
  }, [snapshot, activeTerm, currentMember.id, today]);

  const visibleRows = upcomingRows.slice(0, 3);
  const gridColsClass =
    visibleRows.length === 1
      ? 'grid-cols-1'
      : visibleRows.length === 2
      ? 'grid-cols-2'
      : 'grid-cols-3';

  return (
    <ContentZone variant="reference" padding="compact" className="space-y-t2">
      <SectionHeader
        tone="reference"
        title="다음 순번"
        action={
          <button
            type="button"
            onClick={onOpenRotations}
            className="inline-flex min-h-[28px] shrink-0 items-center gap-0.5 whitespace-nowrap text-[12px] font-semibold text-brand-primary touch-manipulation select-none hover:underline"
          >
            <span>전체</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        }
      />

      {visibleRows.length === 0 ? (
        <button
          type="button"
          onClick={onOpenRotations}
          className="flex w-full items-center justify-between rounded-xl bg-white/75 px-3 py-2 text-left text-[12.5px] font-medium text-ink-muted transition hover:bg-white"
        >
          <span>순번표 없음</span>
          <span className="shrink-0 font-semibold text-brand-primary">만들기</span>
        </button>
      ) : (
        <div className={`grid ${gridColsClass} gap-t2`}>
          {visibleRows.map(({ schedule, slot, resolved, isMine }) => {
            const shortDate = formatCompactMonthDay(slot?.dateIso, slot?.label);
            const isEmpty = !resolved || resolved.isEmpty;
            const assigneeText = isEmpty ? '미배정' : resolved.displayName;

            return (
              <button
                key={schedule.id}
                type="button"
                onClick={onOpenRotations}
                className={`flex min-w-0 flex-col items-start gap-0.5 rounded-xl px-2.5 py-2 text-left touch-manipulation transition-colors ${
                  isMine
                    ? 'bg-[#E9F2FF] ring-1 ring-brand-border hover:bg-[#DFECFF]'
                    : 'bg-white/85 ring-1 ring-[#EAEFF4] hover:bg-white'
                }`}
              >
                <span className="w-full truncate text-[11px] font-semibold text-ink-muted">
                  {formatRotationDisplayTitle(schedule.title)}
                </span>
                <span
                  className={`flex w-full min-w-0 items-center gap-t1 truncate text-[13.5px] leading-snug ${
                    isEmpty
                      ? 'font-semibold text-[#9CA3AF]'
                      : isMine
                      ? 'font-extrabold text-brand-primary'
                      : 'font-bold text-ink-primary'
                  }`}
                >
                  <span className="truncate">{assigneeText}</span>
                  {isMine && resolved?.viaLeaderRelay && (
                    <span className="shrink-0 rounded bg-white px-1 py-0.5 text-[9.5px] font-bold leading-none text-brand-primary">
                      전달
                    </span>
                  )}
                </span>
                {shortDate && (
                  <span className="w-full truncate text-[11px] font-medium text-ink-subtle tabular-nums">
                    {shortDate}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </ContentZone>
  );
};
