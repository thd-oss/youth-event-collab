/**
 * 협업·회계 공용 스마트 적응형 원격 동기화 폴러.
 * - 활성 작업 중(최근 2분 이내 사용자 조작): 3초 간격 초경량 modifiedTime 체크
 * - 유휴 상태(2분 이상 무조작): 배터리 절약을 위해 자동으로 15초 간격으로 감속
 * - 백그라운드(화면 꺼짐/다른 탭) · 오프라인: 완전 중단 (복귀 시 즉시 1회 체크)
 * - setTimeout 체이닝 방식으로 이전 요청 완료 전 중복 요청 겹침을 원천 차단
 * - 연속 오류 시 지수 백오프(6s -> 12s -> 24s -> 30s), 성공/온라인 복귀 시 즉시 3초 복구
 */

export const SYNC_ACTIVE_POLL_MS = 30_000;
export const SYNC_IDLE_POLL_MS = 120_000;
export const SYNC_IDLE_THRESHOLD_MS = 120_000;
export const SYNC_FOCUS_THROTTLE_MS = 10_000;
export const SYNC_MAX_BACKOFF_MS = 120_000;

export type AdaptivePollOutcome = 'ok' | 'skipped' | 'error';

export interface AdaptiveSyncPollerOptions {
  activeIntervalMs?: number;
  idleIntervalMs?: number;
  idleAfterMs?: number;
  focusThrottleMs?: number;
  maxBackoffMs?: number;
  onPoll: () => Promise<AdaptivePollOutcome>;
}

/**
 * 사용자가 입력창 포커스 중이거나 모달·시트 편집 중이면
 * 백그라운드 자동 Pull로 입력 중인 화면이 덮이지 않도록 보호한다.
 */
export function isUserActivelyEditing(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[role="dialog"], dialog[open]')) return true;
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (active as HTMLElement).isContentEditable === true;
}

export function startAdaptiveSyncPoller(
  options: AdaptiveSyncPollerOptions
): () => void {
  const activeIntervalMs = options.activeIntervalMs ?? SYNC_ACTIVE_POLL_MS;
  const idleIntervalMs = options.idleIntervalMs ?? SYNC_IDLE_POLL_MS;
  const idleAfterMs = options.idleAfterMs ?? SYNC_IDLE_THRESHOLD_MS;
  const focusThrottleMs = options.focusThrottleMs ?? SYNC_FOCUS_THROTTLE_MS;
  const maxBackoffMs = options.maxBackoffMs ?? SYNC_MAX_BACKOFF_MS;

  let disposed = false;
  let timerId: number | null = null;
  let inFlight = false;
  let consecutiveErrors = 0;
  let lastActivityAt = Date.now();
  let lastPollStartedAt = 0;

  const clearTimer = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const computeNextDelay = (): number => {
    const isIdle = Date.now() - lastActivityAt >= idleAfterMs;
    const baseDelay = isIdle ? idleIntervalMs : activeIntervalMs;
    if (consecutiveErrors <= 0) return baseDelay;
    const backedOff = activeIntervalMs * Math.pow(2, consecutiveErrors);
    return Math.min(maxBackoffMs, Math.max(baseDelay, backedOff));
  };

  const scheduleNext = (delayOverride?: number) => {
    clearTimer();
    if (disposed) return;
    if (document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const delay = delayOverride ?? computeNextDelay();
    timerId = window.setTimeout(() => {
      timerId = null;
      void runOnce(false);
    }, delay);
  };

  const runOnce = async (respectFocusThrottle: boolean) => {
    if (disposed || inFlight) return;
    if (document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const now = Date.now();
    if (respectFocusThrottle && now - lastPollStartedAt < focusThrottleMs) {
      scheduleNext();
      return;
    }

    clearTimer();
    inFlight = true;
    lastPollStartedAt = now;

    try {
      const outcome = await options.onPoll();
      if (outcome === 'error') {
        consecutiveErrors = Math.min(consecutiveErrors + 1, 5);
      } else if (outcome === 'ok') {
        consecutiveErrors = 0;
      }
    } catch {
      consecutiveErrors = Math.min(consecutiveErrors + 1, 5);
    } finally {
      inFlight = false;
      scheduleNext();
    }
  };

  const markActivity = () => {
    const now = Date.now();
    const wasIdle = now - lastActivityAt >= idleAfterMs;
    if (now - lastActivityAt < 1000) return;
    lastActivityAt = now;
    // 유휴 15초 대기 상태에서 다시 조작을 시작하면 즉시 활성 3초 주기로 재스케줄
    if (wasIdle && !inFlight && document.visibilityState === 'visible') {
      scheduleNext(activeIntervalMs);
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      lastActivityAt = Date.now();
      void runOnce(true);
    } else {
      clearTimer();
    }
  };

  const handleWindowFocus = () => {
    if (document.visibilityState !== 'visible') return;
    lastActivityAt = Date.now();
    void runOnce(true);
  };

  const handleOnline = () => {
    consecutiveErrors = 0;
    lastActivityAt = Date.now();
    if (document.visibilityState === 'visible') {
      void runOnce(false);
    }
  };

  const handleOffline = () => {
    clearTimer();
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleWindowFocus);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('pointerdown', markActivity, { passive: true });
  window.addEventListener('keydown', markActivity, { passive: true });
  window.addEventListener('input', markActivity, { passive: true });
  window.addEventListener('touchstart', markActivity, { passive: true });

  scheduleNext();

  return () => {
    disposed = true;
    clearTimer();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('focus', handleWindowFocus);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('pointerdown', markActivity);
    window.removeEventListener('keydown', markActivity);
    window.removeEventListener('input', markActivity);
    window.removeEventListener('touchstart', markActivity);
  };
}
