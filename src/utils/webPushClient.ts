const PUSH_API_PATH = '/api/push';

let cachedRuntimeVapidKey: string | null = null;
let inFlightVapidFetch: Promise<string> | null = null;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function getBuildTimeVapidKey(): string {
  return (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() || '';
}

/**
 * 빌드타임 환경변수(VITE_VAPID_PUBLIC_KEY) 또는 런타임 서버 API(/api/push?action=config)에서
 * 활성 VAPID 공개키를 확보한다.
 */
export async function resolveVapidPublicKey(forceRefresh = false): Promise<string> {
  const buildKey = getBuildTimeVapidKey();
  if (buildKey) return buildKey;

  if (!forceRefresh && cachedRuntimeVapidKey !== null) {
    return cachedRuntimeVapidKey;
  }

  if (typeof window === 'undefined') return '';
  if (inFlightVapidFetch) return inFlightVapidFetch;

  inFlightVapidFetch = (async () => {
    try {
      const res = await fetch(`${PUSH_API_PATH}?action=config`, {
        method: 'GET',
        cache: 'no-store',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        cachedRuntimeVapidKey = '';
        return '';
      }
      const data = (await res.json().catch(() => null)) as {
        configured?: boolean;
        vapidPublicKey?: string;
      } | null;
      const key =
        data?.configured && typeof data.vapidPublicKey === 'string'
          ? data.vapidPublicKey.trim()
          : '';
      cachedRuntimeVapidKey = key;
      return key;
    } catch {
      return '';
    } finally {
      inFlightVapidFetch = null;
    }
  })();

  return inFlightVapidFetch;
}

export interface PushSupportStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  hasVapidKey: boolean;
}

/**
 * iOS(iPhone/iPad) Safari 일반 브라우저 탭 여부 판별.
 * iOS는 홈 화면 추가(standalone PWA) 모드에서만 Web Push가 동작한다.
 */
export function isIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !standalone;
}

export function getWebPushStatus(): PushSupportStatus {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator;
  const vapidKey = getBuildTimeVapidKey() || cachedRuntimeVapidKey || '';

  return {
    supported,
    permission: supported ? window.Notification.permission : 'unsupported',
    hasVapidKey: Boolean(vapidKey),
  };
}

async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) {
    await navigator.serviceWorker.register('./sw.js');
  }
  return navigator.serviceWorker.ready;
}

async function ensurePushSubscriptionForVapidKey(
  vapidKey: string
): Promise<PushSubscription> {
  const registration = await ensureServiceWorkerRegistration();
  const desiredKeyBytes = urlBase64ToUint8Array(vapidKey);
  let subscription = await registration.pushManager.getSubscription();

  if (subscription) {
    const existingServerKey = subscription.options?.applicationServerKey;
    if (existingServerKey) {
      const existingBytes = new Uint8Array(existingServerKey);
      if (!uint8ArraysEqual(existingBytes, desiredKeyBytes)) {
        await subscription.unsubscribe().catch(() => false);
        subscription = null;
      }
    }
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: desiredKeyBytes,
    });
  }
  return subscription;
}

export async function getCurrentPushEndpoint(): Promise<string | null> {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return null;
    const sub = await registration.pushManager.getSubscription();
    return sub?.endpoint || null;
  } catch {
    return null;
  }
}

/**
 * 이미 브라우저 알림 권한이 허용(`granted`)된 기기에서 팝업 없이 조용히 PushSubscription을 확보한다.
 * 기존에 VAPID 미설정 상태에서 권한만 허용해 둔 기기를 자동 업그레이드할 때 사용한다.
 */
export async function syncExistingWebPushSubscription(): Promise<PushSubscriptionJSON | null> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return null;
  }
  if (window.Notification.permission !== 'granted') return null;

  const vapidKey = await resolveVapidPublicKey();
  if (!vapidKey) return null;

  try {
    const subscription = await ensurePushSubscriptionForVapidKey(vapidKey);
    return subscription.toJSON();
  } catch {
    return null;
  }
}

export async function requestAndSubscribeWebPush(): Promise<{
  ok: boolean;
  subscription?: PushSubscriptionJSON;
  message: string;
}> {
  const status = getWebPushStatus();
  if (!status.supported) {
    return {
      ok: false,
      message:
        '현재 브라우저는 웹 푸시를 지원하지 않습니다. (iOS는 Safari 공유 → "홈 화면에 추가" 후 앱에서 실행해 주세요)',
    };
  }

  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        '브라우저 알림 권한이 거부되었습니다. 기기 설정에서 알림을 허용해 주세요.',
    };
  }

  const vapidKey = await resolveVapidPublicKey(true);
  if (!vapidKey || !('PushManager' in window)) {
    return {
      ok: true,
      message:
        '브라우저 알림 권한이 허용되었으나 서버 VAPID 키 또는 PushManager가 준비되지 않았습니다.',
    };
  }

  try {
    const subscription = await ensurePushSubscriptionForVapidKey(vapidKey);
    return {
      ok: true,
      subscription: subscription.toJSON(),
      message: '이 기기가 푸시 배너 수신 기기로 등록되었습니다.',
    };
  } catch (err) {
    return {
      ok: false,
      message: `웹 푸시 등록 중 오류: ${
        err instanceof Error ? err.message : '알 수 없는 오류'
      }`,
    };
  }
}

export async function triggerLocalTestNotification(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (window.Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification('빵빵한 청년부 테스트 알림', {
          body: '이 기기에서 알림 배너가 정상 표시되고 있습니다.',
          icon: './icon-192.png?v=2027',
          badge: './icon-192.png?v=2027',
          tag: 'youth-collab-test',
        });
        return true;
      }
    }
    new window.Notification('빵빵한 청년부 테스트 알림', {
      body: '이 기기에서 알림 배너가 정상 표시되고 있습니다.',
      icon: './icon-192.png?v=2027',
    });
    return true;
  } catch {
    return false;
  }
}

export interface ServerPushDeviceStatus {
  available: boolean;
  configured: boolean;
  deviceCount: number;
  endpointRegistered: boolean;
}

export async function fetchPushDeviceStatusFromServer(
  accessToken: string,
  memberId: string,
  endpoint?: string | null
): Promise<ServerPushDeviceStatus> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    return {
      available: false,
      configured: false,
      deviceCount: 0,
      endpointRegistered: false,
    };
  }
  try {
    const params = new URLSearchParams({ action: 'status', memberId });
    if (endpoint) params.set('endpoint', endpoint);
    const res = await fetch(`${PUSH_API_PATH}?${params.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${cleanToken}` },
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        available: false,
        configured: false,
        deviceCount: 0,
        endpointRegistered: false,
      };
    }
    const data = (await res.json().catch(() => null)) as {
      configured?: boolean;
      deviceCount?: number;
      endpointRegistered?: boolean;
    } | null;
    return {
      available: true,
      configured: Boolean(data?.configured),
      deviceCount: Number(data?.deviceCount || 0),
      endpointRegistered: Boolean(data?.endpointRegistered),
    };
  } catch {
    return {
      available: false,
      configured: false,
      deviceCount: 0,
      endpointRegistered: false,
    };
  }
}

export async function registerPushSubscriptionOnServer(
  accessToken: string,
  params: {
    memberId: string;
    subscription: PushSubscriptionJSON;
  }
): Promise<{ available: boolean; ok: boolean; deviceCount: number; error?: string }> {
  const cleanToken = accessToken.trim();
  if (!cleanToken || !params.subscription?.endpoint) {
    return { available: false, ok: false, deviceCount: 0 };
  }

  try {
    const res = await fetch(PUSH_API_PATH, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        memberId: params.memberId,
        subscription: params.subscription,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      }),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      res.status === 404 ||
      res.status === 405 ||
      !contentType.includes('application/json')
    ) {
      return { available: false, ok: false, deviceCount: 0 };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      deviceCount?: number;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        available: true,
        ok: false,
        deviceCount: 0,
        error: data?.error || '서버 푸시 기기 등록에 실패했습니다.',
      };
    }
    return {
      available: true,
      ok: true,
      deviceCount: Number(data.deviceCount || 1),
    };
  } catch {
    return { available: false, ok: false, deviceCount: 0 };
  }
}

export async function unregisterPushSubscriptionOnServer(
  accessToken: string,
  endpoint: string
): Promise<void> {
  const cleanToken = accessToken.trim();
  if (!cleanToken || !endpoint) return;
  try {
    await fetch(PUSH_API_PATH, {
      method: 'DELETE',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ endpoint }),
      keepalive: true,
    });
  } catch {
    // 로그아웃 시 정리 실패 무시
  }
}

export interface ServerPushSendResult {
  available: boolean;
  ok: boolean;
  configured: boolean;
  attemptedDevices: number;
  deliveredDevices: number;
  deliveredMemberIds: string[];
}

export async function sendWebPushViaServer(
  accessToken: string,
  payload: {
    recipientMemberIds: string[];
    recipientEmails?: string[];
    title: string;
    body: string;
    url?: string;
    tag?: string;
    eventId?: string;
    taskId?: string;
  }
): Promise<ServerPushSendResult> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    return {
      available: false,
      ok: false,
      configured: false,
      attemptedDevices: 0,
      deliveredDevices: 0,
      deliveredMemberIds: [],
    };
  }

  try {
    const res = await fetch(PUSH_API_PATH, {
      method: 'PUT',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      res.status === 404 ||
      res.status === 405 ||
      !contentType.includes('application/json')
    ) {
      return {
        available: false,
        ok: false,
        configured: false,
        attemptedDevices: 0,
        deliveredDevices: 0,
        deliveredMemberIds: [],
      };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      configured?: boolean;
      attemptedDevices?: number;
      deliveredDevices?: number;
      deliveredMemberIds?: string[];
    } | null;

    if (!res.ok || !data?.ok) {
      return {
        available: true,
        ok: false,
        configured: Boolean(data?.configured),
        attemptedDevices: 0,
        deliveredDevices: 0,
        deliveredMemberIds: [],
      };
    }

    return {
      available: true,
      ok: true,
      configured: Boolean(data.configured),
      attemptedDevices: Number(data.attemptedDevices || 0),
      deliveredDevices: Number(data.deliveredDevices || 0),
      deliveredMemberIds: Array.isArray(data.deliveredMemberIds)
        ? data.deliveredMemberIds
        : [],
    };
  } catch {
    return {
      available: false,
      ok: false,
      configured: false,
      attemptedDevices: 0,
      deliveredDevices: 0,
      deliveredMemberIds: [],
    };
  }
}
