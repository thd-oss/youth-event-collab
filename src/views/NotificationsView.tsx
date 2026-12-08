import React, { useMemo, useState } from 'react';
import { ArrowRight, Bell, CheckCheck, Send } from 'lucide-react';
import {
  AppSnapshot,
  Member,
  NotificationLog,
} from '../types/domain';
import {
  EmptyStateCard,
  ResponsiveTabStrip,
  RolePill,
} from '../components/UiPrimitives';

interface NotificationsViewProps {
  snapshot: AppSnapshot;
  currentMember: Member;
  canSendCustomReminder: boolean;
  onOpenAdminNotify?: () => void;
  onMarkAllRead: () => void;
  onMarkOneRead: (logId: string) => void;
  onOpenFromLog: (eventId?: string, taskId?: string) => void;
}

type LogFilter =
  | 'all'
  | 'unread'
  | 'PLAN_UPDATE'
  | 'HANDOFF'
  | 'AUTO_SCHEDULE'
  | 'MANUAL_REMINDER';

/**
 * 순수 '내 알림 수신함' 전용 뷰 (IA v2.1).
 * - 기기 푸시·개인 캘린더(.ics) 설정은 프로필 시트 정본으로 분리.
 * - 임원 수동 알림 발송 정본은 운영 > [알림 발송]으로 단일화하고, 임원 오클릭 방지를 위한 1탭 바로가기만 제공.
 */
export const NotificationsView: React.FC<NotificationsViewProps> = ({
  snapshot,
  currentMember,
  canSendCustomReminder,
  onOpenAdminNotify,
  onMarkAllRead,
  onMarkOneRead,
  onOpenFromLog,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilter>('all');

  const myLogs = useMemo(
    () =>
      snapshot.notificationLogs.filter(
        (log) => log.recipientMemberId === currentMember.id
      ),
    [snapshot.notificationLogs, currentMember.id]
  );

  const unreadCount = myLogs.filter((l) => !l.isRead).length;

  const filteredLogs = useMemo(() => {
    return myLogs.filter((log) => {
      if (logFilter === 'unread') return !log.isRead;
      if (logFilter === 'all') return true;
      return log.kind === logFilter;
    });
  }, [myLogs, logFilter]);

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

  const kindLabel = (kind: NotificationLog['kind']) => {
    if (kind === 'HANDOFF') return { label: '지원 요청', token: 'blue' as const };
    if (kind === 'PLAN_UPDATE') return { label: '일정 변경', token: 'amber' as const };
    if (kind === 'MANUAL_REMINDER')
      return { label: '수동 알림', token: 'violet' as const };
    return { label: '일정 알림', token: 'emerald' as const };
  };

  return (
    <div className="space-y-2 md:space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-3.5 md:rounded-3xl md:border md:border-[#E5E8EB] md:px-5 md:py-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[18px] font-bold tracking-tight text-[#191F28] md:text-[20px]">
            내 알림함
          </h2>
          {unreadCount > 0 && (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
              안 읽음 {unreadCount}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
            >
              <CheckCheck className="h-3.5 w-3.5 shrink-0" />
              <span>모두 읽음</span>
            </button>
          )}
          {canSendCustomReminder && onOpenAdminNotify && (
            <button
              type="button"
              onClick={onOpenAdminNotify}
              className="inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-xl bg-[#EEF5FF] px-3 py-1.5 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF]"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>알림 발송</span>
              <ArrowRight className="h-3 w-3 shrink-0" />
            </button>
          )}
        </div>
      </header>

      <section className="space-y-3 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5">
        <ResponsiveTabStrip
          variant="pill"
          ariaLabel="알림 유형 필터"
          value={logFilter}
          onChange={setLogFilter}
          items={[
            { id: 'all', label: '전체', count: myLogs.length },
            { id: 'unread', label: '안 읽음', count: unreadCount },
            { id: 'HANDOFF', label: '지원 요청' },
            { id: 'PLAN_UPDATE', label: '일정 변경' },
            { id: 'MANUAL_REMINDER', label: '수동 알림' },
          ]}
        />

        {groupedLogs.length === 0 ? (
          <EmptyStateCard
            compact
            icon={<Bell className="h-5 w-5 text-[#8B95A1]" />}
            title={
              logFilter === 'unread'
                ? '안 읽은 알림이 없어요'
                : '도착한 알림이 없어요'
            }
          />
        ) : (
          <div className="space-y-4">
            {groupedLogs.map((group) => (
              <div key={group.label} className="space-y-1.5">
                <p className="text-[12px] font-semibold text-[#8B95A1]">
                  {group.label}
                </p>
                <div className="divide-y divide-[#F2F4F6] md:space-y-2 md:divide-y-0">
                  {group.items.map((log) => {
                    const badge = kindLabel(log.kind);
                    const timeStr = new Date(log.createdAt).toLocaleString(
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
                          if (!log.isRead) onMarkOneRead(log.id);
                          onOpenFromLog(log.eventId, log.taskId);
                        }}
                        className={`block w-full py-3 text-left transition first:pt-1 last:pb-0 md:rounded-2xl md:border md:p-3.5 md:first:pt-3.5 md:last:pb-3.5 ${
                          log.isRead
                            ? 'bg-white md:border-[#ECEFF2] md:hover:border-[#D1D6DB]'
                            : 'bg-[#F8FBFF] md:border-[#BFDBFE] md:hover:border-[#3182F6]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {!log.isRead && (
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 shrink-0 rounded-full bg-[#3182F6]"
                              />
                            )}
                            <RolePill
                              label={badge.label}
                              colorToken={badge.token}
                              size="xs"
                            />
                          </div>
                          <span className="shrink-0 text-[11.5px] font-medium text-[#8B95A1] tabular-nums">
                            {timeStr}
                          </span>
                        </div>
                        <p className="text-ko-wrap mt-1.5 text-[14px] font-bold leading-snug text-[#191F28]">
                          {log.title}
                        </p>
                        {log.body && (
                          <p className="text-ko-wrap mt-0.5 line-clamp-2 text-[12.5px] leading-relaxed text-[#4E5968]">
                            {log.body}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
