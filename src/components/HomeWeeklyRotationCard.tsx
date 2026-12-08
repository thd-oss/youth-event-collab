import React, { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../types/domain';
import {
  findUpcomingRotationSlots,
  formatRotationDisplayTitle,
  getTermRotationSchedules,
  resolveRotationSlot,
} from '../utils/rotationEngine';
import {
  formatDDayLabel,
  formatKoreanShortDate,
  todayPlainDateIso,
} from '../utils/temporalBridge';
import { ContentZone, SectionHeader } from './UiPrimitives';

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
    <ContentZone variant="reference" padding="compact" className="space-y-3">
      <SectionHeader
        tone="reference"
        title="다음 순번"
        action={
          <button
            type="button"
            onClick={onOpenRotations}
            className="inline-flex min-h-[30px] shrink-0 items-center gap-0.5 whitespace-nowrap text-[12px] font-semibold text-[#3182F6] touch-manipulation select-none hover:underline"
          >
            <span>전체</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        }
      />

      {upcomingRows.length === 0 ? (
        <button
          type="button"
          onClick={onOpenRotations}
          className="flex w-full items-center justify-between rounded-xl bg-white/75 px-3 py-2.5 text-left text-[12.5px] font-medium text-[#6B7684] transition hover:bg-white"
        >
          <span>순번표 없음</span>
          <span className="shrink-0 font-semibold text-[#3182F6]">만들기</span>
        </button>
      ) : (
        <div className="space-y-1">
          {upcomingRows.slice(0, 4).map(({ schedule, slot, resolved, isMine }) => {
            const dateText = slot?.dateIso
              ? `${formatKoreanShortDate(slot.dateIso)} · ${formatDDayLabel(
                  slot.dateIso,
                  today
                )}`
              : slot?.label || '';

            return (
              <button
                key={schedule.id}
                type="button"
                onClick={onOpenRotations}
                className={`flex w-full min-w-0 items-center justify-between gap-2.5 rounded-2xl px-2.5 py-2 text-left transition-colors ${
                  isMine
                    ? 'bg-[#E9F2FF] hover:bg-[#DFECFF]'
                    : 'hover:bg-white/75'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate text-[13.5px] font-semibold ${
                      isMine ? 'text-[#191F28]' : 'text-[#333D4B]'
                    }`}
                  >
                    {formatRotationDisplayTitle(schedule.title)}
                  </p>
                  {dateText && (
                    <p className="type-meta truncate text-[11.5px]">{dateText}</p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isMine && resolved?.viaLeaderRelay && (
                    <span className="whitespace-nowrap rounded-md bg-white px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                      전달
                    </span>
                  )}
                  <span
                    className={`whitespace-nowrap rounded-lg px-2 py-1 text-[12px] font-bold ${
                      !resolved || resolved.isEmpty
                        ? 'bg-[#EAEEF2] text-[#8B95A1]'
                        : isMine
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-white text-[#191F28] ring-1 ring-[#E5E9F0]'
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
    </ContentZone>
  );
};
