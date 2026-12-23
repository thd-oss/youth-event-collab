export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt: () => Promise<void>;
}

declare global {
  interface Window {
    __yhDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
    __yhPwaInstalled?: boolean;
  }
}

export const PWA_INSTALL_PROMPT_READY_EVENT = 'yh-pwa-install-prompt-ready';
export const PWA_APP_INSTALLED_EVENT = 'yh-pwa-app-installed';

export const CURRENT_IOS_ICON_VERSION = '2027';
export const IOS_ICON_VERSION_QUERY_PARAM = 'icon_v';
const IOS_ICON_INSTALLED_VERSION_KEY = 'yh_ios_icon_installed_v';
const IOS_ICON_DISMISSED_VERSION_KEY = 'yh_ios_icon_notice_dismissed_v';

export type PwaInstallScenario =
  | 'in_app_android'
  | 'in_app_ios'
  | 'android_install_ready'
  | 'android_manual'
  | 'ios_safari'
  | 'ios_other_browser';

export interface PwaDeviceContext {
  isStandalone: boolean;
  isMobileOrTablet: boolean;
  isIos: boolean;
  isIpad: boolean;
  isAndroid: boolean;
  inAppName: string | null;
  isSafari: boolean;
  isSamsungBrowser: boolean;
  hasInstallPrompt: boolean;
  isInstalledInSession: boolean;
  scenario: PwaInstallScenario;
}

const MOBILE_OR_TABLET_UA_RE =
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|PlayBook|Kindle/i;

const IN_APP_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /KAKAOTALK/i, label: '카카오톡' },
  { pattern: /Instagram/i, label: '인스타그램' },
  { pattern: /NAVER\(inapp|NAVER\(/i, label: '네이버 앱' },
  { pattern: /Line\//i, label: '라인' },
  { pattern: /BAND\//i, label: '밴드' },
  { pattern: /FBAN|FBAV|FB_IAB/i, label: '페이스북' },
  { pattern: /Barcelona/i, label: '스레드' },
  { pattern: /Twitter/i, label: 'X' },
  { pattern: /TikTok|BytedanceWebview/i, label: '틱톡' },
  { pattern: /MicroMessenger/i, label: '위챗' },
  { pattern: /DaumApps/i, label: '다음 앱' },
  { pattern: /;\s*wv\)/i, label: '인앱 브라우저' },
];

/**
 * 홈 화면 웹앱(Standalone / Fullscreen / Minimal-UI / TWA)으로 실행 중인지 판별한다.
 */
export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      window.matchMedia?.('(display-mode: minimal-ui)').matches
    ) {
      return true;
    }
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) {
      return true;
    }
    if (document.referrer?.startsWith('android-app://')) {
      return true;
    }
  } catch {
    // matchMedia 예외 무시
  }
  return false;
}

/**
 * iPadOS 13+ 데스크톱 UA 위장 포함 iPad 여부를 판별한다.
 */
export function isIpadDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return true;
  return false;
}

/**
 * iPhone · iPod · iPad(iPadOS 포함) 기기 여부를 판별한다.
 */
export function isIosOrIpadOs(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPod/i.test(ua) || isIpadDevice();
}

/**
 * Android 스마트폰·태블릿 여부를 판별한다.
 */
export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

/**
 * 실제 스마트폰 및 태블릿 기기인지 판별한다.
 * - PC/노트북 브라우저에서 창 너비만 줄인 경우에는 false를 반환해 오작동을 막는다.
 */
export function isMobileOrTabletDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  if (MOBILE_OR_TABLET_UA_RE.test(ua)) return true;
  if (isIpadDevice()) return true;

  const uaData = (
    navigator as Navigator & { userAgentData?: { mobile?: boolean } }
  ).userAgentData;
  if (uaData?.mobile === true) return true;

  try {
    const coarseNoHover =
      window.matchMedia?.('(pointer: coarse)').matches &&
      window.matchMedia?.('(hover: none)').matches &&
      navigator.maxTouchPoints > 0;
    if (coarseNoHover) return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * 모바일/태블릿 일반 브라우저에서 웹앱 설치 게이트를 강제해야 하는지 판별한다.
 * - 홈 화면 웹앱(Standalone), PC/노트북, 팝아웃 창(?popout=...)은 통과한다.
 */
export function shouldEnforceMobilePwaGate(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.search.includes('popout=')) return false;
  } catch {
    // ignore
  }
  return isMobileOrTabletDevice() && !isStandalonePwa();
}

export function detectInAppBrowserName(): string | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  for (const entry of IN_APP_PATTERNS) {
    if (entry.pattern.test(ua)) {
      return entry.label;
    }
  }
  return null;
}

export function getPwaDeviceContext(): PwaDeviceContext {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isStandalone = isStandalonePwa();
  const isMobileOrTablet = isMobileOrTabletDevice();
  const isIpad = isIpadDevice();
  const isIos = isIosOrIpadOs();
  const isAndroid = isAndroidDevice();
  const inAppName = detectInAppBrowserName();
  const isSamsungBrowser = /SamsungBrowser/i.test(ua);
  const isSafari =
    isIos &&
    /Safari/i.test(ua) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Whale|Naver|KAKAOTALK|Instagram|FBAN|FBAV|Line\//i.test(
      ua
    );
  const hasInstallPrompt = Boolean(
    typeof window !== 'undefined' && window.__yhDeferredInstallPrompt
  );
  const isInstalledInSession = Boolean(
    typeof window !== 'undefined' && window.__yhPwaInstalled
  );

  let scenario: PwaInstallScenario;
  if (inAppName) {
    scenario = isIos ? 'in_app_ios' : 'in_app_android';
  } else if (isIos) {
    scenario = isSafari ? 'ios_safari' : 'ios_other_browser';
  } else if (hasInstallPrompt) {
    scenario = 'android_install_ready';
  } else {
    scenario = 'android_manual';
  }

  return {
    isStandalone,
    isMobileOrTablet,
    isIos,
    isIpad,
    isAndroid,
    inAppName,
    isSafari,
    isSamsungBrowser,
    hasInstallPrompt,
    isInstalledInSession,
    scenario,
  };
}

/**
 * 안드로이드 인앱 브라우저에서 Chrome(또는 기본 외부 브라우저)으로 현재 URL을 넘긴다.
 */
export function openCurrentUrlInExternalBrowser(): void {
  if (typeof window === 'undefined') return;
  const currentUrl = window.location.href;
  const ua = navigator.userAgent || '';

  if (/KAKAOTALK/i.test(ua)) {
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(
      currentUrl
    )}`;
    return;
  }

  if (/Android/i.test(ua)) {
    const scheme = window.location.protocol === 'http:' ? 'http' : 'https';
    const withoutScheme = currentUrl.replace(/^https?:\/\//i, '');
    const fallbackUrl = encodeURIComponent(currentUrl);
    window.location.href = `intent://${withoutScheme}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${fallbackUrl};end`;
  }
}

/**
 * 선캡처된 beforeinstallprompt를 실행해 OS 네이티브 웹앱 설치 다이얼로그를 연다.
 */
export async function triggerNativeInstallPrompt(): Promise<
  'accepted' | 'dismissed' | 'unavailable'
> {
  if (typeof window === 'undefined') return 'unavailable';
  const deferred = window.__yhDeferredInstallPrompt;
  if (!deferred) return 'unavailable';

  try {
    await deferred.prompt();
    const choice = await deferred.userChoice;
    if (choice.outcome === 'accepted') {
      window.__yhDeferredInstallPrompt = null;
      window.__yhPwaInstalled = true;
      window.dispatchEvent(new Event(PWA_APP_INSTALLED_EVENT));
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

/**
 * 공유 링크 쿼리(?folder=&code=)가 있으면 동적 매니페스트(/api/manifest)를 연결해
 * 홈 화면 추가 후 실행 시에도 워크스페이스와 접근 코드가 유지되도록 보장한다.
 */
export function syncDynamicManifestLink(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    if (window.location.hostname.endsWith('github.io')) return;
    const params = new URLSearchParams(window.location.search);
    const folder = params.get('folder')?.trim();
    const code = params.get('code')?.trim();
    if (!folder && !code) return;

    const manifestParams = new URLSearchParams();
    if (folder) manifestParams.set('folder', folder);
    if (code) manifestParams.set('code', code);

    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link) {
      link.href = `/api/manifest?${manifestParams.toString()}`;
    }
  } catch {
    // ignore
  }
}

/**
 * iOS 홈 화면 웹앱 실행 시 URL의 icon_v 마커를 localStorage에 기록하고 주소창에서 제거한다.
 */
export function captureIosIconVersionFromLocation(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!isIosOrIpadOs() || !isStandalonePwa()) return;
    const url = new URL(window.location.href);
    const marker = url.searchParams.get(IOS_ICON_VERSION_QUERY_PARAM);
    if (!marker) return;

    if (marker === CURRENT_IOS_ICON_VERSION) {
      window.localStorage.setItem(
        IOS_ICON_INSTALLED_VERSION_KEY,
        CURRENT_IOS_ICON_VERSION
      );
    }

    url.searchParams.delete(IOS_ICON_VERSION_QUERY_PARAM);
    const nextSearch = url.searchParams.toString();
    const nextPath = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history.replaceState(window.history.state, '', nextPath);
  } catch {
    // ignore storage or history restrictions
  }
}

/**
 * iOS 일반 브라우저(설치 게이트)에서 현재 URL에 icon_v=2027을 보장한다.
 * - iOS 버전별로 start_url 대신 현재 주소창 URL을 WebClip에 저장하는 경우에도 신규 버전을 정확히 판별한다.
 */
export function ensureInstallUrlHasIconVersion(): void {
  if (typeof window === 'undefined') return;
  try {
    if (!isIosOrIpadOs() || isStandalonePwa()) return;
    const url = new URL(window.location.href);
    if (
      url.searchParams.get(IOS_ICON_VERSION_QUERY_PARAM) ===
      CURRENT_IOS_ICON_VERSION
    ) {
      return;
    }
    url.searchParams.set(IOS_ICON_VERSION_QUERY_PARAM, CURRENT_IOS_ICON_VERSION);
    const nextPath = `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
    window.history.replaceState(window.history.state, '', nextPath);
  } catch {
    // ignore
  }
}

/**
 * 구버전 iOS 홈 화면 아이콘 실행자에게 비강제 재설치 안내 모달을 보여줄지 판별한다.
 */
export function shouldShowIosIconUpdateNotice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.search.includes('popout=')) return false;
    if (!isIosOrIpadOs() || !isStandalonePwa()) return false;
    const installed = window.localStorage.getItem(IOS_ICON_INSTALLED_VERSION_KEY);
    if (installed === CURRENT_IOS_ICON_VERSION) return false;
    const dismissed = window.localStorage.getItem(IOS_ICON_DISMISSED_VERSION_KEY);
    if (dismissed === CURRENT_IOS_ICON_VERSION) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * iOS 아이콘 재설치 안내를 영구 닫기('이미 바꿨어요')로 기록한다.
 */
export function dismissIosIconUpdateNotice(permanent: boolean): void {
  if (!permanent || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      IOS_ICON_DISMISSED_VERSION_KEY,
      CURRENT_IOS_ICON_VERSION
    );
  } catch {
    // ignore
  }
}

/**
 * Safari에 붙여넣어 재설치할 URL을 반환한다. (folder/code 공유 파라미터 보존 + icon_v=2027)
 */
export function buildIosReinstallUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const current = new URL(window.location.href);
    const next = new URL('/', current.origin);
    const folder = current.searchParams.get('folder')?.trim();
    const code = current.searchParams.get('code')?.trim();
    if (folder) next.searchParams.set('folder', folder);
    if (code) next.searchParams.set('code', code);
    next.searchParams.set(IOS_ICON_VERSION_QUERY_PARAM, CURRENT_IOS_ICON_VERSION);
    return next.toString();
  } catch {
    return window.location.origin;
  }
}
