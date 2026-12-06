import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarDays,
  Check,
  CheckCheck,
  Copy,
  Download,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-react';
import {
  AppSnapshot,
  CalendarScope,
  FiscalTerm,
  Member,
  NotificationLog,
} from '../types/domain';
import { RepositoryMode } from '../repositories/DataRepository';
import {
  buildSubscriptionFeedUrl,
  downloadIcsFile,
  generateIcsContent,
} from '../utils/icalGenerator';
import { loadStoredGoogleSession } from '../utils/googleAuthSession';
import { resolveTaskOwnerMembers } from '../utils/scheduleEngine';
import {
  fetchPushDeviceStatusFromServer,
  getCurrentPushEndpoint,
  getWebPushStatus,
  requestAndSubscribeWebPush,
  resolveVapidPublicKey,
  ServerPushDeviceStatus,
  triggerLocalTestNotification,
} from '../utils/webPushClient';
import {
  ManualReminderModal,
  ManualReminderPayload,
} from '../components/ManualReminderModal';
import {
  EmptyStateCard,
  KpiTile,
  ResponsiveTabStrip,
  RolePill,
  SectionHeader,
} from '../components/UiPrimitives';

interface NotificationsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  repositoryMode: RepositoryMode;
  canSendCustomReminder: boolean;
  onSendCustomReminder: (params: ManualReminderPayload) => Promise<void>;
  onSendSelfTestPush?: () => Promise<boolean>;
  onMarkAllRead: () => void;
  onMarkOneRead: (logId: string) => void;
  onOpenFromLog: (eventId?: string, taskId?: string) => void;
  onSavePushSubscription: (subscription?: PushSubscriptionJSON) => Promise<void>;
  onRegenerateIcalToken: () => void;
  onToast: (message: string) => void;
}

const SCOPE_OPTIONS: Array<{
  scope: CalendarScope;
  title: string;
}> = [
  { scope: 'my_tasks', title: '내 담당' },
  { scope: 'my_tfs', title: '내 참여 행사' },
  { scope: 'all_events', title: '청년부 전체' },
];

type LogFilter =
  | 'all'
  | 'unread'
  | 'PLAN_UPDATE'
  | 'HANDOFF'
  | 'AUTO_SCHEDULE'
  | 'MANUAL_REMINDER';

function isIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !standalone;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  repositoryMode,
  canSendCustomReminder,
  onSendCustomReminder,
  onSendSelfTestPush,
  onMarkAllRead,
  onMarkOneRead,
  onOpenFromLog,
  onSavePushSubscription,
  onRegenerateIcalToken,
  onToast,
}) => {
  const [pushStatus, setPushStatus] = useState(() => getWebPushStatus());
  const [serverPushStatus, setServerPushStatus] =
    useState<ServerPushDeviceStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [mobilePanel, setMobilePanel] = useState<'inbox' | 'settings'>('inbox');
  const [selectedIcsScope, setSelectedIcsScope] = useState<CalendarScope>('my_tasks');
  const showInlineIosBanner = useMemo(() => isIosNonStandalone(), []);
  const hasLiveSubscription = useMemo(
    () => buildSubscriptionFeedUrl(currentMember.icalToken, 'my_tasks').isLiveSubscription,
    [currentMember.icalToken]
  );

  // 특정 회원 지정 알림 발송 모달 상태
  const [composeOpen, setComposeOpen] = useState(false);

  const refreshPushServerState = useCallback(async () => {
    await resolveVapidPublicKey();
    setPushStatus(getWebPushStatus());
    if (repositoryMode !== 'google_direct') return;
    const token = loadStoredGoogleSession()?.accessToken;
    if (!token) return;
    const endpoint = await getCurrentPushEndpoint();
    const status = await fetchPushDeviceStatusFromServer(
      token,
      currentMember.id,
      endpoint
    );
    setServerPushStatus(status);
  }, [repositoryMode, currentMember.id]);

  useEffect(() => {
    void refreshPushServerState();
  }, [refreshPushServerState]);

  const myLogs = useMemo(
    () =>
      snapshot.notificationLogs.filter(
        (log) => log.recipientMemberId === currentMember.id
      ),
    [snapshot.notificationLogs, currentMember.id]
  );

  const unreadCount = myLogs.filter((l) => !l.isRead).length;
  const handoffCount = myLogs.filter((l) => l.kind === 'HANDOFF').length;
  const unreadHandoffCount = myLogs.filter(
    (l) => l.kind === 'HANDOFF' && !l.isRead
  ).length;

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
        resolveTaskOwnerMembers(snapshot, activeTerm.id, t).some(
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

  const filteredLogs = useMemo(() => {
    return myLogs.filter((log) => {
      if (logFilter === 'unread') return !log.isRead;
      if (logFilter === 'all') return true;
      return log.kind === logFilter;
    });
  }, [myLogs, logFilter]);

  // 날짜 계열 그룹핑 (오늘 / 최근 7일 / 이전)
  const groupedLogs = useMemo(() => {
    const now = Date.now();
    const todayStr = new Date().toDateString();
    const groups: Array<{ label: string; items: NotificationLog[] }> = [
      { label: '오늘', items: [] },
      { label: '최근 7일', items: [] },
      { label: '이전 알림', items: [] },
    ];

    filteredLogs.forEach((log) => {
      const dt = new Date(log.createdAt);
      const diffDays = (now - dt.getTime()) / (1000 * 60 * 60 * 24);
      if (dt.toDateString() === todayStr) groups[0].items.push(log);
      else if (diffDays <= 7) groups[1].items.push(log);
      else groups[2].items.push(log);
    });

    return groups.filter((g) => g.items.length > 0);
  }, [filteredLogs]);

  const needsDeviceReregister =
    pushStatus.permission === 'granted' &&
    repositoryMode === 'google_direct' &&
    Boolean(serverPushStatus?.available) &&
    serverPushStatus?.configured &&
    !serverPushStatus?.endpointRegistered;

  const isDevicePushConnected =
    pushStatus.permission === 'granted' && !needsDeviceReregister;

  const handleEnablePush = async () => {
    setPushBusy(true);
    try {
      const result = await requestAndSubscribeWebPush();
      setPushStatus(getWebPushStatus());
      if (result.ok) {
        await onSavePushSubscription(result.subscription);
        await refreshPushServerState();
      }
      onToast(result.message);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : '웹 푸시 기기 등록에 실패했습니다.'
      );
    } finally {
      setPushBusy(false);
    }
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
            ? '로컬 알림만 표시되었습니다. "기기 재등록"을 눌러 서버 푸시를 연결해 주세요.'
            : '테스트 푸시 알림을 발송했습니다.'
        );
      } else {
        onToast('먼저 브라우저 알림 권한을 허용해 주세요.');
      }
    } finally {
      setTestPushBusy(false);
    }
  };

  const handleCopyUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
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
    <div className="@container space-y-2 lg:space-y-5">
      {/* < lg(1024px): 단일 상단 밑줄 2탭 (중복 데스크톱 헤더와 충돌 방지) */}
      <div className="lg:hidden">
        <ResponsiveTabStrip
          variant="underline"
          equalWidth
          ariaLabel="알림 및 설정 보기 전환"
          value={mobilePanel}
          onChange={setMobilePanel}
          items={[
            {
              id: 'inbox',
              label: '내 알림함',
              count: unreadCount > 0 ? unreadCount : undefined,
            },
            { id: 'settings', label: '푸시 · 캘린더' },
          ]}
        />
      </div>

      {/* >= lg(1024px): 상단 타이틀 + 요약 KPI 스트립 */}
      <section className="hidden space-y-3.5 lg:block">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-ko-wrap text-[22px] font-bold tracking-tight text-[#191F28]">
            알림 · 개인 캘린더
          </h2>
          {canSendCustomReminder && (
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>특정 인원 알림</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 @min-[520px]:grid-cols-3">
          <KpiTile
            label="안 읽은 알림"
            value={`${unreadCount}건`}
            sublabel={`전체 ${myLogs.length}건`}
            tone={unreadCount > 0 ? 'rose' : 'default'}
            active={logFilter === 'unread'}
            onClick={() => {
              setMobilePanel('inbox');
              setLogFilter((prev) => (prev === 'unread' ? 'all' : 'unread'));
            }}
          />
          <KpiTile
            label="임원 핸드오프"
            value={`${handoffCount}건`}
            sublabel={
              unreadHandoffCount > 0 ? `미확인 ${unreadHandoffCount}건` : undefined
            }
            tone="blue"
            active={logFilter === 'HANDOFF'}
            onClick={() => {
              setMobilePanel('inbox');
              setLogFilter((prev) => (prev === 'HANDOFF' ? 'all' : 'HANDOFF'));
            }}
          />
          <KpiTile
            label="웹 푸시"
            value={
              isDevicePushConnected
                ? '연결됨'
                : needsDeviceReregister
                ? '재등록 필요'
                : pushStatus.permission === 'denied'
                ? '차단됨'
                : '미설정'
            }
            sublabel={
              serverPushStatus?.available && serverPushStatus.deviceCount > 0
                ? `등록 기기 ${serverPushStatus.deviceCount}대`
                : undefined
            }
            tone={isDevicePushConnected ? 'emerald' : 'amber'}
            onClick={() => setMobilePanel('settings')}
          />
        </div>
      </section>

      {/* L2: < lg 단일 패널 / >= lg 2컬럼 */}
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)] lg:items-start lg:gap-5">
        {/* 좌측 주 영역: 내 알림함 */}
        <section
          className={`min-w-0 space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 ${
            mobilePanel === 'settings' ? 'hidden lg:block' : ''
          }`}
        >
          <div className="hidden lg:block">
            <SectionHeader
              title="내 알림함"
              meta={
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {filteredLogs.length}건
                </span>
              }
              action={
                unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
                  >
                    <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>모두 읽음</span>
                  </button>
                ) : null
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 lg:hidden">
            <span className="whitespace-nowrap text-[12.5px] font-semibold text-[#6B7684] tabular-nums">
              수신 알림 {filteredLogs.length}건
            </span>
            <div className="flex items-center gap-1.5">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968]"
                >
                  <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>모두 읽음</span>
                </button>
              )}
              {canSendCustomReminder && (
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition active:bg-[#DCEBFF]"
                >
                  <Send className="h-3 w-3 shrink-0" />
                  <span>특정 인원 알림</span>
                </button>
              )}
            </div>
          </div>

          <ResponsiveTabStrip
            variant="pill"
            ariaLabel="알림 필터"
            value={logFilter}
            onChange={setLogFilter}
            items={[
              { id: 'all', label: '전체' },
              { id: 'unread', label: '안 읽음', count: unreadCount },
              { id: 'PLAN_UPDATE', label: '변경 공지' },
              { id: 'HANDOFF', label: '핸드오프' },
              { id: 'AUTO_SCHEDULE', label: '자동 알림' },
              { id: 'MANUAL_REMINDER', label: '수동 알림' },
            ]}
          />

          {groupedLogs.length === 0 ? (
            <EmptyStateCard
              icon={<Bell className="h-5 w-5" />}
              title={
                logFilter === 'all'
                  ? '도착한 알림이 없어요'
                  : '해당 조건의 알림이 없어요'
              }
              action={
                logFilter !== 'all' ? (
                  <button
                    type="button"
                    onClick={() => setLogFilter('all')}
                    className="whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B]"
                  >
                    전체 알림 보기
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-4">
              {groupedLogs.map((group) => (
                <div key={group.label} className="space-y-1.5 md:space-y-2">
                  <p className="text-[12px] font-semibold text-[#8B95A1] tabular-nums">
                    {group.label} ({group.items.length})
                  </p>
                  <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
                    {group.items.map((log) => {
                      const kindLabel =
                        log.kind === 'PLAN_UPDATE'
                          ? '변경 공지'
                          : log.kind === 'HANDOFF'
                          ? '임원 핸드오프'
                          : log.kind === 'MANUAL_REMINDER'
                          ? '수동 알림'
                          : '자동 리마인더';
                      const timeStr = new Date(log.createdAt).toLocaleDateString(
                        'ko-KR',
                        {
                          month: 'numeric',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        }
                      );
                      return (
                        <button
                          key={log.id}
                          type="button"
                          onClick={() => {
                            onMarkOneRead(log.id);
                            onOpenFromLog(log.eventId, log.taskId);
                          }}
                          className={`block w-full py-3.5 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:p-3.5 md:first:pt-3.5 md:last:pb-3.5 ${
                            log.isRead
                              ? 'md:border-[#F2F4F6] md:bg-[#FAFBFD] md:hover:border-[#E5E8EB] md:hover:bg-white'
                              : 'md:border-[#E5E8EB] md:bg-white md:hover:border-[#3182F6]'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <span
                              aria-label={log.isRead ? undefined : '읽지 않음'}
                              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                log.isRead ? 'bg-transparent' : 'bg-[#3182F6]'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-ko-wrap text-[14px] leading-snug ${
                                  log.isRead
                                    ? 'font-medium text-[#4E5968]'
                                    : 'font-semibold text-[#191F28]'
                                }`}
                              >
                                {log.title}
                              </p>
                              <p className="text-ko-wrap mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-[#6B7684]">
                                {log.body}
                              </p>
                              <p className="mt-1 text-[11.5px] font-medium text-[#8B95A1] tabular-nums">
                                {kindLabel} · {timeStr}
                              </p>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 우측 보조 영역: 푸시 & 개인 캘린더 연동 설정 */}
        <aside
          className={`min-w-0 space-y-2 md:space-y-4 ${
            mobilePanel === 'inbox' ? 'hidden lg:block' : ''
          }`}
        >
          {/* PWA 웹 푸시 카드 */}
          <section className="@container space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-[min(100%,10rem)] flex-1 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B]">
                  <Smartphone className="h-[18px] w-[18px]" />
                </div>
                <h3 className="text-ko-wrap min-w-0 text-[15px] font-bold text-[#191F28]">
                  웹 푸시 알림
                </h3>
              </div>
              <RolePill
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

            {showInlineIosBanner ? (
              <p className="text-ko-wrap rounded-xl bg-[#FFF8EB] px-3 py-2 text-[12px] leading-relaxed text-[#92400E]">
                iOS Safari: 공유 → <strong className="font-bold">홈 화면에 추가</strong> 후 앱에서 열기
              </p>
            ) : (
              <details className="tds-details rounded-xl border border-[#F2F4F6] bg-[#FAFBFD] px-3 py-2 text-[12px] text-[#6B7684]">
                <summary className="cursor-pointer font-semibold text-[#4E5968]">
                  아이폰(iOS) 푸시 설정
                </summary>
                <p className="text-ko-wrap mt-1.5 leading-relaxed">
                  Safari 공유 → <strong className="font-semibold text-[#333D4B]">홈 화면에 추가</strong> 후 앱 아이콘으로 실행해야 푸시가 동작합니다.
                </p>
              </details>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePush()}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#1B64DA] disabled:opacity-60 @min-[260px]:flex-none"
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
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6] disabled:opacity-60 @min-[260px]:flex-none"
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span>{testPushBusy ? '발송 중...' : '테스트 알림'}</span>
                </button>
              )}
            </div>
          </section>

          {/* 개인 캘린더(.ics) 카드 */}
          <section className="@container space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-[min(100%,10rem)] flex-1 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B]">
                  <CalendarDays className="h-[18px] w-[18px]" />
                </div>
                <h3 className="text-ko-wrap min-w-0 text-[15px] font-bold text-[#191F28]">
                  개인 캘린더 (.ics)
                </h3>
              </div>
              {hasLiveSubscription && (
                <button
                  type="button"
                  onClick={onRegenerateIcalToken}
                  title="내 캘린더 구독 보안 토큰 재발급"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
                >
                  <RefreshCw className="h-3 w-3 shrink-0" />
                  <span>토큰 재발급</span>
                </button>
              )}
            </div>

            {hasLiveSubscription ? (
              <div className="divide-y divide-[#F2F4F6] md:space-y-2.5 md:divide-y-0">
                {SCOPE_OPTIONS.map(({ scope, title }) => {
                  const feed = buildSubscriptionFeedUrl(currentMember.icalToken, scope);
                  const count = calendarCounts[scope];
                  return (
                    <div
                      key={scope}
                      className="py-3 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-[#FAFBFD] md:p-3.5 md:first:pt-3.5 md:last:pb-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-ko-wrap min-w-0 text-[14px] font-bold text-[#191F28]">
                          {title}
                        </p>
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA] tabular-nums">
                          {count}건
                        </span>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl(feed.url, title)}
                          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
                        >
                          <Copy className="h-3.5 w-3.5 shrink-0" />
                          <span>URL 복사</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadIcs(scope, title)}
                          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#333D4B]"
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" />
                          <span>.ics 저장</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div
                  role="radiogroup"
                  aria-label="캘린더 내보내기 범위"
                  className="space-y-1.5"
                >
                  {SCOPE_OPTIONS.map(({ scope, title }) => {
                    const selected = selectedIcsScope === scope;
                    const count = calendarCounts[scope];
                    return (
                      <button
                        key={scope}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedIcsScope(scope)}
                        className={`flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                          selected
                            ? 'border-[#3182F6] bg-[#F5F9FF] ring-1 ring-[#3182F6]/15'
                            : 'border-[#E5E8EB] bg-[#FAFBFD] hover:border-[#C9CFD6]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
                              selected
                                ? 'border-[#3182F6] bg-[#3182F6] text-white'
                                : 'border-[#C9CFD6] bg-white'
                            }`}
                          >
                            {selected && <Check className="h-2.5 w-2.5" />}
                          </span>
                          <span className="text-ko-wrap min-w-0 text-[13.5px] font-bold text-[#191F28]">
                            {title}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                            selected
                              ? 'bg-[#DCEBFF] text-[#1B64DA]'
                              : 'bg-[#F2F4F6] text-[#4E5968]'
                          }`}
                        >
                          {count}건
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const target =
                      SCOPE_OPTIONS.find((o) => o.scope === selectedIcsScope) ||
                      SCOPE_OPTIONS[0];
                    handleDownloadIcs(target.scope, target.title);
                  }}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl bg-[#191F28] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#333D4B]"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  <span>.ics 파일 다운로드</span>
                </button>
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* 공용 회원 지정 · 대상 그룹 알림 발송 모달 */}
      <ManualReminderModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        snapshot={snapshot}
        activeTerm={activeTerm}
        currentMember={currentMember}
        initialTargetMode="MEMBERS"
        allowGroups
        onSend={onSendCustomReminder}
        onToast={onToast}
      />
    </div>
  );
};
