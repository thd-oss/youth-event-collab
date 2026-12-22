import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarDays,
  Check,
  Copy,
  Download,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import {
  AppSnapshot,
  CalendarScope,
  FiscalTerm,
  Member,
} from '../types/domain';
import { PushDeviceState } from '../hooks/usePushDevice';
import {
  buildSubscriptionFeedUrl,
  downloadIcsFile,
  generateIcsContent,
} from '../utils/icalGenerator';
import { resolveTaskAndChecklistOwnerMembers } from '../utils/scheduleEngine';
import { triggerLocalTestNotification } from '../utils/webPushClient';
import { IosSafariMenuSymbol, IosShareSymbol } from './IosShareSymbol';
import { RolePill } from './UiPrimitives';

interface PersonalDeviceCalendarPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  pushDevice: PushDeviceState;
  onSendSelfTestPush?: () => Promise<boolean>;
  onRegenerateIcalToken: () => void;
  onToast: (message: string) => void;
}

const SCOPE_OPTIONS: Array<{ scope: CalendarScope; title: string }> = [
  { scope: 'my_tasks', title: '내 담당 업무' },
  { scope: 'my_tfs', title: '내 참여 행사' },
  { scope: 'all_events', title: '청년부 전체' },
];

/**
 * 프로필 시트 내 개인 기기 알림(웹 푸시) 및 개인 캘린더(.ics) 설정 정본.
 */
export const PersonalDeviceCalendarPanel: React.FC<
  PersonalDeviceCalendarPanelProps
> = ({
  snapshot,
  activeTerm,
  currentMember,
  pushDevice,
  onSendSelfTestPush,
  onRegenerateIcalToken,
  onToast,
}) => {
  const {
    pushStatus,
    serverPushStatus,
    iosNonStandalone,
    needsDeviceReregister,
    isDevicePushConnected,
    pushBusy,
    enablePush,
  } = pushDevice;

  const [testPushBusy, setTestPushBusy] = useState(false);
  const [selectedScope, setSelectedScope] = useState<CalendarScope>('my_tasks');

  const hasLiveSubscription = useMemo(
    () =>
      buildSubscriptionFeedUrl(currentMember.icalToken, 'my_tasks')
        .isLiveSubscription,
    [currentMember.icalToken]
  );

  const calendarCounts = useMemo<Record<CalendarScope, number>>(() => {
    const termEvents = snapshot.events.filter((e) => e.termId === activeTerm.id);
    const eventIdSet = new Set(termEvents.map((e) => e.id));
    const myEventIdSet = new Set(
      snapshot.tfAssignments
        .filter((a) => a.memberId === currentMember.id && eventIdSet.has(a.eventId))
        .map((a) => a.eventId)
    );
    const myTasksCount = snapshot.tasks.filter(
      (t) =>
        eventIdSet.has(t.eventId) &&
        resolveTaskAndChecklistOwnerMembers(snapshot, activeTerm.id, t).some(
          (m) => m.id === currentMember.id
        )
    ).length;
    const myTfCount =
      termEvents.filter((e) => myEventIdSet.has(e.id)).length +
      snapshot.tasks.filter(
        (t) => myEventIdSet.has(t.eventId) && eventIdSet.has(t.eventId)
      ).length;

    return {
      my_tasks: myTasksCount,
      my_tfs: myTfCount,
      all_events: termEvents.length,
    };
  }, [snapshot, activeTerm.id, currentMember.id]);

  const handleEnablePush = async () => {
    const result = await enablePush();
    onToast(result.message);
  };

  const handleTestPush = async () => {
    setTestPushBusy(true);
    try {
      if (onSendSelfTestPush && isDevicePushConnected) {
        const sentViaServer = await onSendSelfTestPush();
        if (sentViaServer) {
          onToast('서버 웹 푸시 테스트 배너를 보냈습니다.');
          return;
        }
      }
      const ok = await triggerLocalTestNotification();
      if (ok) {
        onToast(
          needsDeviceReregister
            ? '로컬 알림만 표시되었습니다. "기기 재등록"으로 서버 푸시를 연결해 주세요.'
            : '테스트 푸시 알림을 발송했습니다.'
        );
      } else {
        onToast('먼저 브라우저 알림 권한을 허용해 주세요.');
      }
    } finally {
      setTestPushBusy(false);
    }
  };

  const handleCopyUrl = async (scope: CalendarScope, label: string) => {
    const feed = buildSubscriptionFeedUrl(currentMember.icalToken, scope);
    try {
      await navigator.clipboard.writeText(feed.url);
      onToast(`${label} 구독 URL을 복사했습니다.`);
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const handleDownloadIcs = (scope: CalendarScope, title: string) => {
    const ics = generateIcsContent(snapshot, activeTerm.id, currentMember.id, scope);
    downloadIcsFile(`youth-collab-${scope}.ics`, ics);
    onToast(`${title} (.ics) 파일을 다운로드했습니다.`);
  };

  return (
    <div className="space-y-t3">
      {/* 1. 웹 푸시 알림 기기 설정 */}
      <div className="space-y-t3 rounded-2xl border border-surface-canvas bg-surface-subtle p-t3">
        <div className="flex items-center justify-between gap-t2">
          <div className="flex min-w-0 items-center gap-t2">
            <Smartphone className="h-4 w-4 shrink-0 text-ink-secondary" />
            <span className="text-[13.5px] font-bold text-ink-primary">
              웹 푸시 알림
            </span>
          </div>
          <RolePill
            size="xs"
            label={
              isDevicePushConnected
                ? serverPushStatus?.available && serverPushStatus.deviceCount > 0
                  ? `연결됨 (${serverPushStatus.deviceCount}대)`
                  : '허용됨'
                : needsDeviceReregister
                ? '재등록 필요'
                : pushStatus.permission === 'denied'
                ? '차단됨'
                : '미설정'
            }
            colorToken={
              isDevicePushConnected
                ? 'emerald'
                : pushStatus.permission === 'denied'
                ? 'rose'
                : 'amber'
            }
            prefixDot
          />
        </div>

        {iosNonStandalone && (
          <p className="text-ko-wrap rounded-xl bg-[#FFF8EB] px-3 py-2 text-[11.5px] leading-relaxed text-[#92400E]">
            iOS Safari: 주소창 왼쪽{' '}
            <span className="inline-flex items-center gap-0.5 align-text-bottom font-bold text-ink-primary">
              <IosSafariMenuSymbol className="h-3.5 w-3.5" />
              <span>메뉴</span>
            </span>{' '}
            →{' '}
            <span className="inline-flex items-center gap-0.5 align-text-bottom font-bold text-[#007AFF]">
              <IosShareSymbol className="h-3.5 w-3.5" />
              <span>공유</span>
            </span>{' '}
            → <strong className="font-bold">홈 화면에 추가</strong> 후 앱에서 열기
          </p>
        )}

        <div className="flex flex-wrap gap-t2">
          <button
            type="button"
            disabled={pushBusy}
            onClick={() => void handleEnablePush()}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-brand-primary-hover disabled:opacity-60"
          >
            <BellRing className="h-3.5 w-3.5 shrink-0" />
            <span>
              {pushStatus.permission === 'granted' ? '기기 재등록' : '푸시 켜기'}
            </span>
          </button>
          {pushStatus.permission === 'granted' && (
            <button
              type="button"
              disabled={testPushBusy}
              onClick={() => void handleTestPush()}
              className="inline-flex min-h-[38px] items-center justify-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-semibold text-ink-secondary transition hover:bg-surface-canvas disabled:opacity-60"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" />
              <span>{testPushBusy ? '발송 중...' : '테스트'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. 개인 캘린더 (.ics) 연동 */}
      <div className="space-y-t3 rounded-2xl border border-surface-canvas bg-surface-subtle p-t3">
        <div className="flex items-center justify-between gap-t2">
          <div className="flex min-w-0 items-center gap-t2">
            <CalendarDays className="h-4 w-4 shrink-0 text-ink-secondary" />
            <span className="text-[13.5px] font-bold text-ink-primary">
              개인 캘린더 (.ics)
            </span>
          </div>
          {hasLiveSubscription && (
            <button
              type="button"
              onClick={onRegenerateIcalToken}
              className="inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border border-line bg-white px-2 py-1 text-[11px] font-semibold text-ink-secondary hover:bg-surface-canvas"
            >
              <RefreshCw className="h-3 w-3 shrink-0" />
              <span>토큰 재발급</span>
            </button>
          )}
        </div>

        <div
          role="radiogroup"
          aria-label="캘린더 범위 선택"
          className="grid grid-cols-3 gap-t2"
        >
          {SCOPE_OPTIONS.map(({ scope, title }) => {
            const selected = selectedScope === scope;
            return (
              <button
                key={scope}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setSelectedScope(scope)}
                className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 text-center transition ${
                  selected
                    ? 'border-brand-primary bg-brand-soft text-brand-primary'
                    : 'border-line bg-white text-ink-secondary hover:bg-surface-canvas'
                }`}
              >
                <span className="flex items-center gap-t1 text-[12px] font-bold">
                  {selected && <Check className="h-3 w-3 shrink-0" />}
                  <span className="truncate">{title}</span>
                </span>
                <span className="mt-0.5 text-[10.5px] font-semibold opacity-80 tabular-nums">
                  {calendarCounts[scope]}건
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex gap-t2">
          {hasLiveSubscription && (
            <button
              type="button"
              onClick={() => {
                const target =
                  SCOPE_OPTIONS.find((o) => o.scope === selectedScope) ||
                  SCOPE_OPTIONS[0];
                void handleCopyUrl(target.scope, target.title);
              }}
              className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl border border-line bg-white px-3 py-2 text-[12.5px] font-semibold text-ink-secondary transition hover:border-brand-primary hover:text-brand-primary"
            >
              <Copy className="h-3.5 w-3.5 shrink-0" />
              <span>구독 URL 복사</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const target =
                SCOPE_OPTIONS.find((o) => o.scope === selectedScope) ||
                SCOPE_OPTIONS[0];
              handleDownloadIcs(target.scope, target.title);
            }}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3 py-2 text-[12.5px] font-semibold text-white transition hover:bg-ink-secondary"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>.ics 저장</span>
          </button>
        </div>
      </div>
    </div>
  );
};
