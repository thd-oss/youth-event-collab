import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RepositoryMode } from '../repositories/DataRepository';
import { loadStoredGoogleSession } from '../utils/googleAuthSession';
import { isMobileOrTabletDevice } from '../utils/pwaInstallGate';
import {
  fetchPushDeviceStatusFromServer,
  getCurrentPushEndpoint,
  getWebPushStatus,
  isIosNonStandalone,
  PushSupportStatus,
  requestAndSubscribeWebPush,
  resolveVapidPublicKey,
  ServerPushDeviceStatus,
  syncExistingWebPushSubscription,
} from '../utils/webPushClient';

const INITIAL_PUSH_PROBE_DELAY_MS = 1200;
const INITIAL_PUSH_PROBE_IDLE_TIMEOUT_MS = 2000;

export interface PushDeviceState {
  pushStatus: PushSupportStatus;
  serverPushStatus: ServerPushDeviceStatus | null;
  isMobileDevice: boolean;
  iosNonStandalone: boolean;
  needsDeviceReregister: boolean;
  isDevicePushConnected: boolean;
  /** 모바일/태블릿 환경에서 자동 푸시 안내 모달 노출이 필요한지 여부 (데스크톱 웹은 항상 false) */
  needsAutoOnboardingPrompt: boolean;
  hasChecked: boolean;
  pushBusy: boolean;
  lastError: string | null;
  enablePush: () => Promise<{ ok: boolean; message: string }>;
  refreshStatus: () => Promise<{
    permission: NotificationPermission | 'unsupported';
    connected: boolean;
  }>;
}

interface UsePushDeviceOptions {
  repositoryMode: RepositoryMode;
  memberId: string | null;
  onSaveSubscription: (subscription?: PushSubscriptionJSON) => Promise<void>;
  onSilentSyncSubscription?: (
    memberId: string,
    subscription: PushSubscriptionJSON
  ) => Promise<void>;
}

/**
 * 웹 푸시 기기 등록 상태의 단일 진실(SSOT) 훅.
 * - 로그인/접속 시 이미 허용된 기기는 조용히 서버 구독을 1회 동기화한 뒤 상태를 확정한다.
 * - NotificationsView와 접속 시 푸시 온보딩 모달이 동일한 상태·핸들러를 공유한다.
 */
export function usePushDevice({
  repositoryMode,
  memberId,
  onSaveSubscription,
  onSilentSyncSubscription,
}: UsePushDeviceOptions): PushDeviceState {
  const [pushStatus, setPushStatus] = useState<PushSupportStatus>(() =>
    getWebPushStatus()
  );
  const [serverPushStatus, setServerPushStatus] =
    useState<ServerPushDeviceStatus | null>(null);
  const [hasChecked, setHasChecked] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const isMobileDevice = useMemo(() => isMobileOrTabletDevice(), []);
  const iosNonStandalone = useMemo(() => isIosNonStandalone(), []);
  const syncedMemberRef = useRef<string | null>(null);
  const onSilentSyncRef = useRef(onSilentSyncSubscription);
  onSilentSyncRef.current = onSilentSyncSubscription;
  const onSaveRef = useRef(onSaveSubscription);
  onSaveRef.current = onSaveSubscription;

  const queryServerStatus = useCallback(
    async (targetMemberId: string): Promise<ServerPushDeviceStatus | null> => {
      if (repositoryMode !== 'google_direct') return null;
      const token = loadStoredGoogleSession()?.accessToken;
      if (!token) return null;
      const endpoint = await getCurrentPushEndpoint();
      return fetchPushDeviceStatusFromServer(token, targetMemberId, endpoint);
    },
    [repositoryMode]
  );

  const refreshStatus = useCallback(async (): Promise<{
    permission: NotificationPermission | 'unsupported';
    connected: boolean;
  }> => {
    setLastError(null);
    await resolveVapidPublicKey();
    const localStatus = getWebPushStatus();
    setPushStatus(localStatus);

    if (!memberId) {
      setServerPushStatus(null);
      setHasChecked(false);
      return { permission: localStatus.permission, connected: false };
    }

    // 브라우저 권한이 새로 허용으로 변경된 경우 서버 구독도 즉시 확보
    if (
      repositoryMode === 'google_direct' &&
      localStatus.permission === 'granted' &&
      onSilentSyncRef.current
    ) {
      const sub = await syncExistingWebPushSubscription();
      if (sub) {
        try {
          await onSilentSyncRef.current(memberId, sub);
        } catch {
          // 실패 시 아래 서버 상태 조회에서 needsDeviceReregister로 표시됨
        }
      }
    }

    const remoteStatus = await queryServerStatus(memberId);
    setServerPushStatus(remoteStatus);
    setHasChecked(true);

    const needsReregister =
      localStatus.permission === 'granted' &&
      repositoryMode === 'google_direct' &&
      Boolean(remoteStatus?.available) &&
      Boolean(remoteStatus?.configured) &&
      !remoteStatus?.endpointRegistered;

    return {
      permission: localStatus.permission,
      connected: localStatus.permission === 'granted' && !needsReregister,
    };
  }, [memberId, repositoryMode, queryServerStatus]);

  // 세션 확정 시 초기 페인트 이후 1회 자동 동기화 + 서버 기기 상태 확정 (초기 렌더 경합·모달 깜빡임 방지)
  useEffect(() => {
    if (!memberId) {
      syncedMemberRef.current = null;
      setServerPushStatus(null);
      setHasChecked(false);
      setLastError(null);
      return;
    }

    let cancelled = false;
    let idleId: number | null = null;
    setHasChecked(false);

    const runInitialProbe = async () => {
      await resolveVapidPublicKey();
      if (cancelled) return;
      const localStatus = getWebPushStatus();
      setPushStatus(localStatus);

      if (
        repositoryMode === 'google_direct' &&
        syncedMemberRef.current !== memberId
      ) {
        syncedMemberRef.current = memberId;
        if (localStatus.permission === 'granted' && onSilentSyncRef.current) {
          const sub = await syncExistingWebPushSubscription();
          if (!cancelled && sub) {
            try {
              await onSilentSyncRef.current(memberId, sub);
            } catch {
              // 자동 동기화 실패 시 수동 재등록 유도
            }
          }
        }
      }

      if (cancelled) return;
      const remoteStatus = await queryServerStatus(memberId);
      if (cancelled) return;
      setServerPushStatus(remoteStatus);
      setHasChecked(true);
    };

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        idleId = (
          window as Window & {
            requestIdleCallback: (
              cb: () => void,
              opts?: { timeout: number }
            ) => number;
          }
        ).requestIdleCallback(
          () => {
            if (!cancelled) void runInitialProbe();
          },
          { timeout: INITIAL_PUSH_PROBE_IDLE_TIMEOUT_MS }
        );
      } else {
        void runInitialProbe();
      }
    }, INITIAL_PUSH_PROBE_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (
        idleId !== null &&
        typeof window !== 'undefined' &&
        'cancelIdleCallback' in window
      ) {
        (
          window as Window & { cancelIdleCallback: (id: number) => void }
        ).cancelIdleCallback(idleId);
      }
    };
  }, [memberId, repositoryMode, queryServerStatus]);

  const needsDeviceReregister =
    pushStatus.permission === 'granted' &&
    repositoryMode === 'google_direct' &&
    Boolean(serverPushStatus?.available) &&
    Boolean(serverPushStatus?.configured) &&
    !serverPushStatus?.endpointRegistered;

  const isDevicePushConnected =
    pushStatus.permission === 'granted' && !needsDeviceReregister;

  const needsAutoOnboardingPrompt =
    isMobileDevice &&
    hasChecked &&
    (iosNonStandalone ||
      pushStatus.permission === 'denied' ||
      (pushStatus.supported && !isDevicePushConnected));

  const enablePush = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    setPushBusy(true);
    setLastError(null);
    try {
      const result = await requestAndSubscribeWebPush();
      setPushStatus(getWebPushStatus());
      if (result.ok) {
        await onSaveRef.current(result.subscription);
        if (memberId) {
          const remoteStatus = await queryServerStatus(memberId);
          setServerPushStatus(remoteStatus);
        }
        setHasChecked(true);
      } else {
        setLastError(result.message);
      }
      return { ok: result.ok, message: result.message };
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : '웹 푸시 기기 등록에 실패했습니다.';
      setLastError(message);
      return { ok: false, message };
    } finally {
      setPushBusy(false);
    }
  }, [memberId, queryServerStatus]);

  return {
    pushStatus,
    serverPushStatus,
    isMobileDevice,
    iosNonStandalone,
    needsDeviceReregister,
    isDevicePushConnected,
    needsAutoOnboardingPrompt,
    hasChecked,
    pushBusy,
    lastError,
    enablePush,
    refreshStatus,
  };
}
