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

export interface PushSupportStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  hasVapidKey: boolean;
}

export function getWebPushStatus(): PushSupportStatus {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator;
  const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim();

  return {
    supported,
    permission: supported ? window.Notification.permission : 'unsupported',
    hasVapidKey: Boolean(vapidKey),
  };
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
      message: '현재 브라우저는 웹 푸시를 지원하지 않습니다. (iOS는 "홈 화면에 추가" 후 PWA에서 지원됩니다)',
    };
  }

  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message: '브라우저 알림 권한이 거부되었습니다. 기기 설정에서 알림을 허용해 주세요.',
    };
  }

  const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim();
  if (!vapidKey || !('PushManager' in window)) {
    return {
      ok: true,
      message: '브라우저 알림 권한이 활성화되었습니다. (VAPID 키 연결 시 백그라운드 서버 푸시까지 자동 동작합니다)',
    };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
    }
    return {
      ok: true,
      subscription: subscription.toJSON(),
      message: '이 기기가 PWA 웹 푸시 수신 기기로 등록되었습니다.',
    };
  } catch (err) {
    return {
      ok: false,
      message: `웹 푸시 등록 중 오류: ${err instanceof Error ? err.message : '알 수 없는 오류'}`,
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
        await reg.showNotification('청년부 행사 TF 테스트 알림', {
          body: '역할별 준비 알림이 정상적으로 표시되고 있습니다!',
          icon: './icon.svg',
          tag: 'youth-collab-test',
        });
        return true;
      }
    }
    new window.Notification('청년부 행사 TF 테스트 알림', {
      body: '역할별 준비 알림이 정상적으로 표시되고 있습니다!',
      icon: './icon.svg',
    });
    return true;
  } catch {
    return false;
  }
}
