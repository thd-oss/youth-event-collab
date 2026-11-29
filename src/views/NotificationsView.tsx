import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarDays,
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
import {
  buildSubscriptionFeedUrl,
  downloadIcsFile,
  generateIcsContent,
} from '../utils/icalGenerator';
import { ROLE_TERMS } from '../constants/terminology';
import {
  getWebPushStatus,
  requestAndSubscribeWebPush,
  triggerLocalTestNotification,
} from '../utils/webPushClient';
import { MemberMultiSelectPicker } from '../components/MemberMultiSelectPicker';
import { TdsModal } from '../components/TdsModal';
import {
  EmptyStateCard,
  KpiTile,
  RolePill,
  SectionHeader,
} from '../components/UiPrimitives';

interface NotificationsViewProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  canSendCustomReminder: boolean;
  onSendCustomReminder: (params: {
    eventId?: string;
    recipientMemberIds: string[];
    title: string;
    body: string;
  }) => Promise<void>;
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
  desc: string;
}> = [
  {
    scope: 'my_tasks',
    title: '내 담당 업무 캘린더',
    desc: `내 TF 업무와 ${ROLE_TERMS.standing} 마감일 (알림 포함)`,
  },
  {
    scope: 'my_tfs',
    title: '내 소속 TF 전체 일정',
    desc: '참여 중인 행사의 D-Day와 주요 마일스톤',
  },
  {
    scope: 'all_events',
    title: '청년부 전체 행사 일정',
    desc: '이번 회기 청년부 전체 행사 일정',
  },
];

type LogFilter =
  | 'all'
  | 'unread'
  | 'PLAN_UPDATE'
  | 'HANDOFF'
  | 'AUTO_SCHEDULE'
  | 'MANUAL_REMINDER';

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  canSendCustomReminder,
  onSendCustomReminder,
  onMarkAllRead,
  onMarkOneRead,
  onOpenFromLog,
  onSavePushSubscription,
  onRegenerateIcalToken,
  onToast,
}) => {
  const [pushStatus, setPushStatus] = useState(() => getWebPushStatus());
  const [pushBusy, setPushBusy] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [mobilePanel, setMobilePanel] = useState<'inbox' | 'settings'>('inbox');

  // 특정 인원 지정 푸시 발송 모달 상태
  const [composeOpen, setComposeOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [composeTitle, setComposeTitle] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeSending, setComposeSending] = useState(false);

  const myLogs = useMemo(
    () =>
      snapshot.notificationLogs.filter(
        (log) => log.recipientMemberId === currentMember.id
      ),
    [snapshot.notificationLogs, currentMember.id]
  );

  const unreadCount = myLogs.filter((l) => !l.isRead).length;
  const handoffCount = myLogs.filter((l) => l.kind === 'HANDOFF').length;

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

  const handleEnablePush = async () => {
    setPushBusy(true);
    try {
      const result = await requestAndSubscribeWebPush();
      setPushStatus(getWebPushStatus());
      if (result.ok) {
        await onSavePushSubscription(result.subscription);
      }
      onToast(result.message);
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    const ok = await triggerLocalTestNotification();
    if (ok) {
      onToast('테스트 푸시 알림을 발송했습니다.');
    } else {
      onToast('먼저 브라우저 알림 권한을 허용해 주세요.');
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

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTitle.trim() || !composeBody.trim()) return;
    if (selectedIds.length === 0) {
      onToast('알림을 받을 리더를 1명 이상 선택해 주세요.');
      return;
    }
    setComposeSending(true);
    try {
      await onSendCustomReminder({
        recipientMemberIds: selectedIds,
        title: composeTitle.trim(),
        body: composeBody.trim(),
      });
      setComposeTitle('');
      setComposeBody('');
      setSelectedIds([]);
      setComposeOpen(false);
    } finally {
      setComposeSending(false);
    }
  };

  return (
    <div className="space-y-2 md:space-y-5">
      {/* 모바일: 상단 밑줄 탭 (Line Tabs) */}
      <div
        role="tablist"
        aria-label="알림 및 설정 보기 전환"
        className="grid grid-cols-2 border-b border-[#E5E8EB] bg-white lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePanel === 'inbox'}
          onClick={() => setMobilePanel('inbox')}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
            mobilePanel === 'inbox'
              ? 'border-[#191F28] font-bold text-[#191F28]'
              : 'border-transparent font-medium text-[#8B95A1]'
          }`}
        >
          <span>내 알림함</span>
          {unreadCount > 0 && (
            <span className="rounded-full bg-[#FFF0F1] px-1.5 py-0.5 text-[11px] font-bold text-[#C81E2B] tabular-nums">
              {unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePanel === 'settings'}
          onClick={() => setMobilePanel('settings')}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 border-b-2 px-3 text-[14px] transition ${
            mobilePanel === 'settings'
              ? 'border-[#191F28] font-bold text-[#191F28]'
              : 'border-transparent font-medium text-[#8B95A1]'
          }`}
        >
          <span>푸시 · 캘린더</span>
        </button>
      </div>

      {/* 데스크톱: L1 상단 타이틀 + 요약 KPI 스트립 */}
      <section className="hidden space-y-3.5 md:block">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[22px] font-bold tracking-tight text-[#191F28] break-keep">
              알림 · 개인 캘린더
            </h2>
            <p className="mt-0.5 text-[13px] text-[#6B7684] break-keep">
              업무 리마인더와 지원 요청을 확인하고 개인 캘린더를 연동하세요.
            </p>
          </div>
          {canSendCustomReminder && (
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>특정 인원 알림 보내기</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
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
            sublabel="요청·완료 이력"
            tone="blue"
            active={logFilter === 'HANDOFF'}
            onClick={() => {
              setMobilePanel('inbox');
              setLogFilter((prev) => (prev === 'HANDOFF' ? 'all' : 'HANDOFF'));
            }}
          />
          <KpiTile
            label="웹 푸시 상태"
            value={
              pushStatus.permission === 'granted'
                ? '연결됨'
                : pushStatus.permission === 'denied'
                ? '차단됨'
                : '미설정'
            }
            sublabel="캘린더 .ics 3종 지원"
            tone={pushStatus.permission === 'granted' ? 'emerald' : 'amber'}
            onClick={() => setMobilePanel('settings')}
          />
        </div>
      </section>

      {/* L2: 모바일 풀블리드 / PC 2컬럼 (좌: 알림함 / 우: 푸시·캘린더 설정) */}
      <div className="grid grid-cols-1 gap-2 md:gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)] lg:items-start">
        {/* 좌측 주 영역: 내 알림함 */}
        <section
          className={`min-w-0 space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 ${
            mobilePanel === 'settings' ? 'hidden lg:block' : ''
          }`}
        >
          <div className="hidden lg:block">
            <SectionHeader
              title="내 알림함"
              badge={
                <span className="rounded-md bg-[#F2F4F6] px-2 py-0.5 text-[11.5px] font-semibold text-[#4E5968] tabular-nums">
                  {filteredLogs.length}건
                </span>
              }
              action={
                unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
                  >
                    <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>모두 읽음</span>
                  </button>
                ) : null
              }
            />
          </div>

          <div className="flex items-center justify-between gap-2 lg:hidden">
            <span className="text-[12.5px] font-semibold text-[#6B7684] tabular-nums">
              수신 알림 {filteredLogs.length}건
            </span>
            {canSendCustomReminder && (
              <button
                type="button"
                onClick={() => setComposeOpen(true)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition active:bg-[#DCEBFF]"
              >
                <Send className="h-3 w-3 shrink-0" />
                <span>특정 인원 알림</span>
              </button>
            )}
          </div>

          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
            {(
              [
                ['all', '전체'],
                ['unread', `안 읽음 (${unreadCount})`],
                ['PLAN_UPDATE', '변경 공지'],
                ['HANDOFF', '핸드오프'],
                ['AUTO_SCHEDULE', '자동 알림'],
                ['MANUAL_REMINDER', '수동 알림'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLogFilter(key)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                  logFilter === key
                    ? 'bg-[#191F28] text-white'
                    : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {groupedLogs.length === 0 ? (
            <EmptyStateCard
              title="해당 조건의 알림이 없습니다"
              description="행사 TF 업무 마감 리마인더, 임원 핸드오프 요청, 수동 알림이 도착하면 날짜별로 정리되어 표시됩니다."
            />
          ) : (
            <div className="space-y-4">
              {groupedLogs.map((group, groupIdx) => (
                <div key={group.label} className="space-y-1.5 md:space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-[#8B95A1]">
                      {group.label} ({group.items.length})
                    </p>
                    {groupIdx === 0 && unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={onMarkAllRead}
                        className="shrink-0 whitespace-nowrap text-[12px] font-semibold text-[#3182F6] lg:hidden"
                      >
                        모두 읽음
                      </button>
                    )}
                  </div>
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
                                className={`text-[14px] leading-snug break-keep ${
                                  log.isRead
                                    ? 'font-medium text-[#4E5968]'
                                    : 'font-semibold text-[#191F28]'
                                }`}
                              >
                                {log.title}
                              </p>
                              <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-[#6B7684] break-keep">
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
          <section className="space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B]">
                  <Smartphone className="h-[18px] w-[18px]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#191F28] break-keep">
                    모바일 · PC 웹 푸시
                  </h3>
                  <p className="text-[12px] text-[#6B7684] break-keep">
                    마감 리마인더 · 핸드오프 실시간 수신
                  </p>
                </div>
              </div>
              <RolePill
                label={
                  pushStatus.permission === 'granted'
                    ? '허용됨'
                    : pushStatus.permission === 'denied'
                    ? '차단됨'
                    : '미설정'
                }
                colorToken={
                  pushStatus.permission === 'granted'
                    ? 'emerald'
                    : pushStatus.permission === 'denied'
                    ? 'rose'
                    : 'amber'
                }
              />
            </div>

            <p className="rounded-xl bg-[#F7F8FA] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#6B7684] break-keep">
              아이폰(iOS)은 Safari 공유 →{' '}
              <strong className="font-semibold text-[#333D4B]">
                &ldquo;홈 화면에 추가&rdquo;
              </strong>{' '}
              후 앱 아이콘으로 열어야 푸시가 동작합니다.
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePush()}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#1B64DA] disabled:opacity-60"
              >
                <BellRing className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {pushStatus.permission === 'granted' ? '기기 재등록' : '푸시 켜기'}
                </span>
              </button>
              {pushStatus.permission === 'granted' && (
                <button
                  type="button"
                  onClick={() => void handleTestPush()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6]"
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span>테스트 알림</span>
                </button>
              )}
            </div>
          </section>

          {/* 개인 캘린더(.ics) 구독 카드 */}
          <section className="space-y-3.5 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#333D4B]">
                  <CalendarDays className="h-[18px] w-[18px]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#191F28] break-keep">
                    개인 캘린더 구독 (.ics)
                  </h3>
                  <p className="text-[12px] text-[#6B7684] break-keep">
                    구글 · 애플 캘린더 실시간 동기화
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRegenerateIcalToken}
                title="내 캘린더 구독 보안 토큰 재발급"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
              >
                <RefreshCw className="h-3 w-3 shrink-0" />
                <span>토큰 재발급</span>
              </button>
            </div>

            <div className="divide-y divide-[#F2F4F6] md:space-y-2.5 md:divide-y-0">
              {SCOPE_OPTIONS.map(({ scope, title, desc }) => {
                const feed = buildSubscriptionFeedUrl(currentMember.icalToken, scope);
                return (
                  <div
                    key={scope}
                    className="py-3 first:pt-1 last:pb-0 md:rounded-2xl md:border md:border-[#E5E8EB] md:bg-[#FAFBFD] md:p-3.5 md:first:pt-3.5 md:last:pb-3.5"
                  >
                    <p className="text-[14px] font-bold text-[#191F28] break-keep">
                      {title}
                    </p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[#6B7684] break-keep">
                      {desc}
                    </p>
                    <div className="mt-2.5 grid grid-cols-2 gap-2 sm:flex sm:items-center">
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(feed.url, title)}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
                      >
                        <Copy className="h-3.5 w-3.5 shrink-0" />
                        <span>구독 URL 복사</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadIcs(scope, title)}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#191F28] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#333D4B]"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span>.ics 저장</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </aside>
      </div>

      {/* 특정 인원 N명 직접 지정 푸시·알림 발송 모달 */}
      <TdsModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="특정 인원 알림 · 푸시 보내기"
        subtitle="선택한 리더의 인앱 알림함과 연결된 기기 웹 푸시로만 발송됩니다."
      >
        <form onSubmit={(e) => void handleComposeSubmit(e)} className="space-y-3.5">
          <MemberMultiSelectPicker
            snapshot={snapshot}
            activeTerm={activeTerm}
            selectedMemberIds={selectedIds}
            onChangeSelectedIds={setSelectedIds}
          />

          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              알림 제목
            </label>
            <input
              type="text"
              required
              value={composeTitle}
              onChange={(e) => setComposeTitle(e.target.value)}
              placeholder="예: 오늘 저녁 8시 리더 회의 사전 안건 확인 부탁드립니다"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-[#6B7684]">
              상세 내용
            </label>
            <textarea
              rows={3}
              required
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder="선택된 분들에게만 전달할 내용을 입력해 주세요."
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13px] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          <button
            type="submit"
            disabled={composeSending || selectedIds.length === 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-5 py-3 text-[14px] font-bold text-white transition hover:bg-[#1B64DA] disabled:cursor-not-allowed disabled:bg-[#B0B8C1]"
          >
            <Send className="h-4 w-4" />
            <span>
              {composeSending
                ? '발송 중...'
                : selectedIds.length > 0
                ? `${selectedIds.length}명에게 알림 · 푸시 보내기`
                : '수신 인원을 선택해 주세요'}
            </span>
          </button>
        </form>
      </TdsModal>
    </div>
  );
};
