import React, { useMemo } from 'react';
import { ArrowRight, CalendarCheck2 } from 'lucide-react';
import { AppSnapshot, COLOR_PALETTE, FiscalTerm, Member } from '../types/domain';
import {
  findUpcomingRotationSlots,
  getTermRotationSchedules,
  resolveRotationSlot,
} from '../utils/rotationEngine';
import {
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';

interface HomeWeeklyRotationCardProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onOpenRotations: () => void;
}

/**
 * 매주 메인(홈)에서 즉시 확인하는 '이번 주 정기 순번표' 컴팩트 카드.
 * - 각 활성 순번표의 가장 가까운 다가오는 슬롯(최대 3개 순번표)을 1행으로 표시한다.
 * - 본인 차례이거나 담당 목원 전달 대상이면 한눈에 띄게 표시하며, 우측 '전체 순번 >'으로 청년부 > 정기 순번표로 이동한다.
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

  return (
    <section className="@container space-y-2 bg-white px-4 py-3 @min-[620px]/main:rounded-3xl @min-[620px]/main:border @min-[620px]/main:border-[#E5E8EB] @min-[620px]/main:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#E6F9F1] text-[#007A52]"
          >
            <CalendarCheck2 className="h-3.5 w-3.5" />
          </span>
          <h3 className="truncate text-[15px] font-bold tracking-tight text-[#191F28]">
            이번 주 순번표
          </h3>
        </div>
        <button
          type="button"
          onClick={onOpenRotations}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[#3182F6] touch-manipulation select-none hover:underline"
        >
          <span>전체 순번</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
      </div>

      {upcomingRows.length === 0 ? (
        <button
          type="button"
          onClick={onOpenRotations}
          className="flex w-full items-center justify-between rounded-2xl bg-[#F7F8FA] px-3.5 py-2.5 text-left text-[12.5px] font-medium text-[#6B7684] transition hover:bg-[#F2F4F6]"
        >
          <span>등록된 정기 순번표가 없어요</span>
          <span className="shrink-0 font-semibold text-[#3182F6]">확인</span>
        </button>
      ) : (
        <div className="divide-y divide-[#F2F4F6]">
          {upcomingRows.slice(0, 4).map(({ schedule, slot, resolved, isMine }) => {
            const palette =
              COLOR_PALETTE[schedule.colorToken] || COLOR_PALETTE.blue;
            const dateText = slot?.dateIso
              ? `${formatKoreanShortDate(slot.dateIso)} (${formatDDayLabel(
                  slot.dateIso,
                  today
                )})`
              : slot?.label || '';

            return (
              <button
                key={schedule.id}
                type="button"
                onClick={onOpenRotations}
                className="flex w-full min-w-0 items-center justify-between gap-2.5 py-2 text-left transition-colors first:pt-0.5 last:pb-0 hover:bg-[#FAFBFD]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: palette.dot }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-bold text-[#191F28]">
                      {schedule.title}
                    </p>
                    {dateText && (
                      <p className="truncate text-[11.5px] font-medium text-[#6B7684] tabular-nums">
                        {dateText}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isMine && (
                    <span className="whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                      {resolved?.viaLeaderRelay ? '목원 전달' : '내 차례'}
                    </span>
                  )}
                  <span
                    className={`whitespace-nowrap rounded-lg px-2 py-1 text-[12.5px] font-bold ${
                      !resolved || resolved.isEmpty
                        ? 'bg-[#F2F4F6] text-[#8B95A1]'
                        : isMine
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[#F7F8FA] text-[#191F28]'
                    }`}
                  >
                    {!resolved || resolved.isEmpty ? '미배정' : resolved.displayName}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
