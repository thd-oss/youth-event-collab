import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
} from 'lucide-react';
import {
  getPwaDeviceContext,
  openCurrentUrlInExternalBrowser,
  PWA_APP_INSTALLED_EVENT,
  PWA_INSTALL_PROMPT_READY_EVENT,
  PwaDeviceContext,
  syncDynamicManifestLink,
  triggerNativeInstallPrompt,
} from '../utils/pwaInstallGate';
import { AppBrandMark } from './AppBrandMark';
import {
  IosAddToHomeInlineBadge,
  IosShareInlineBadge,
  IosShareSymbol,
} from './IosShareSymbol';

const GATE_THEME_COLOR = '#F2F4F6';

const AppHomeIconChip: React.FC = () => (
  <span className="mx-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-white px-2 py-0.5 align-middle text-[13px] font-bold text-[#191F28] ring-1 ring-[#E5E8EB]">
    <AppBrandMark variant="app-icon" className="h-[17px] w-[17px]" />
    <span>청년부TF</span>
  </span>
);

interface StepItemProps {
  step: number;
  children: React.ReactNode;
}

const StepItem: React.FC<StepItemProps> = ({ step, children }) => (
  <li className="flex items-start gap-3">
    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#3182F6] text-[12px] font-bold text-white tabular-nums">
      {step}
    </span>
    <p className="text-ko-wrap min-w-0 flex-1 text-[14.5px] font-medium leading-[1.62] text-[#191F28]">
      {children}
    </p>
  </li>
);

/**
 * 모바일·태블릿 일반 브라우저 진입 시 가입·로그인·앱 사용을 차단하고
 * 홈 화면 웹앱(Standalone PWA) 추가 및 실행을 강제하는 비-해제형 풀스크린 게이트.
 */
export const MobilePwaInstallGate: React.FC = () => {
  const [ctx, setCtx] = useState<PwaDeviceContext>(() => getPwaDeviceContext());
  const [installing, setInstalling] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    syncDynamicManifestLink();

    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    if (meta) {
      meta.content = GATE_THEME_COLOR;
    }

    const preSplash = document.getElementById('yh-pre-splash');
    if (preSplash) {
      preSplash.style.display = 'none';
    }

    const syncContext = () => setCtx(getPwaDeviceContext());
    window.addEventListener(PWA_INSTALL_PROMPT_READY_EVENT, syncContext);
    window.addEventListener(PWA_APP_INSTALLED_EVENT, syncContext);
    return () => {
      window.removeEventListener(PWA_INSTALL_PROMPT_READY_EVENT, syncContext);
      window.removeEventListener(PWA_APP_INSTALLED_EVENT, syncContext);
    };
  }, []);

  const handleCopyLink = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      try {
        const input = document.createElement('textarea');
        input.value = url;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      } catch {
        // 클립보드 미지원 환경 무시
      }
    }
  };

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      await triggerNativeInstallPrompt();
      setCtx(getPwaDeviceContext());
    } finally {
      setInstalling(false);
    }
  };

  const isInstalled = ctx.isInstalledInSession;
  const isInApp =
    ctx.scenario === 'in_app_android' || ctx.scenario === 'in_app_ios';

  const headline = isInstalled
    ? '홈 화면에서 앱을 열어 주세요'
    : isInApp
    ? '브라우저로 연 뒤 홈 화면에 추가해 주세요'
    : '홈 화면에 추가하고 앱으로 열어 주세요';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-gate-title"
      className="relative flex min-h-[100dvh] w-full flex-col items-center justify-between bg-[#F2F4F6] px-4 pt-[max(24px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))]"
    >
      {/* iPad Safari 상단 공유 위치 힌트 */}
      {!isInstalled && ctx.scenario === 'ios_safari' && ctx.isIpad ? (
        <div className="flex w-full max-w-[440px] items-center justify-end pb-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-bold text-[#007AFF] shadow-[0_2px_10px_rgba(15,23,42,0.06)] ring-1 ring-[#007AFF]/15">
            <IosShareSymbol className="h-4 w-4" />
            <span>상단 주소창 옆 공유 버튼</span>
            <ArrowUp
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-bounce motion-reduce:animate-none"
            />
          </div>
        </div>
      ) : (
        <div aria-hidden="true" className="h-2 shrink-0" />
      )}

      {/* 중앙 단일 안내 카드 (중첩 테두리 없음, 60/30/10 톤) */}
      <main className="my-auto w-full max-w-[440px] py-4">
        <section className="rounded-[28px] bg-white px-6 py-7 shadow-[0_10px_34px_rgba(15,23,42,0.07)] ring-1 ring-black/[0.06] sm:px-7 sm:py-8">
          {/* 브랜드 아이콘 + 핵심 헤드라인 */}
          <div className="flex flex-col items-center text-center">
            <AppBrandMark
              variant="app-icon"
              className="h-[68px] w-[68px] drop-shadow-[0_10px_22px_rgba(49,130,246,0.22)]"
            />

            <span className="mt-4 inline-flex items-center whitespace-nowrap rounded-full bg-[#EEF5FF] px-2.5 py-1 text-[11.5px] font-bold text-[#1B64DA]">
              청년부TF 웹앱 전용
            </span>

            <h1
              id="pwa-gate-title"
              className="text-ko-wrap mt-3 text-[22px] font-extrabold leading-[1.32] tracking-[-0.03em] text-[#191F28] sm:text-[24px]"
            >
              {headline}
            </h1>

            <p className="text-ko-wrap mt-2 text-[14px] font-medium leading-[1.6] text-[#6B7684]">
              가입과 로그인은 홈 화면에 추가한 웹앱에서만 진행할 수 있어요.
            </p>
          </div>

          {/* 기기·브라우저 시나리오별 설치 단계 */}
          <div className="mt-6">
            {isInstalled ? (
              <div className="flex flex-col items-center rounded-[20px] bg-[#ECFAF3] px-5 py-6 text-center">
                <CheckCircle2
                  aria-hidden="true"
                  className="h-10 w-10 text-[#00A870]"
                />
                <p className="text-ko-wrap mt-3 text-[15.5px] font-bold text-[#0F5132]">
                  설치가 완료되었어요
                </p>
                <p className="text-ko-wrap mt-1.5 text-[14px] font-medium leading-[1.6] text-[#1E6B47]">
                  지금 창을 닫고 홈 화면의 <AppHomeIconChip /> 아이콘을 눌러
                  시작해 주세요.
                </p>
              </div>
            ) : ctx.scenario === 'in_app_android' ? (
              <div className="space-y-4">
                <ol className="space-y-3 rounded-[20px] bg-[#F7F9FC] p-4">
                  <StepItem step={1}>
                    아래 <strong className="font-bold">Chrome으로 열기</strong>{' '}
                    버튼을 눌러 외부 브라우저로 이동해 주세요.
                  </StepItem>
                  <StepItem step={2}>
                    Chrome에서{' '}
                    <strong className="font-bold">홈 화면에 앱 설치</strong>를
                    마친 뒤 <AppHomeIconChip /> 아이콘으로 열어 주세요.
                  </StepItem>
                </ol>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={openCurrentUrlInExternalBrowser}
                    className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-3 text-[15px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
                  >
                    <ExternalLink className="h-[18px] w-[18px] shrink-0" />
                    <span>Chrome으로 열기</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[#F2F4F6] px-4 py-2.5 text-[13.5px] font-semibold text-[#4E5968] touch-manipulation select-none transition-colors duration-150 active:scale-[0.98] hover:bg-[#E5E8EB]"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 shrink-0 text-[#00A870]" />
                        <span className="text-[#007A52]">주소가 복사되었어요</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 shrink-0" />
                        <span>링크 주소 복사</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : ctx.scenario === 'in_app_ios' ? (
              <div className="space-y-4">
                <ol className="space-y-3 rounded-[20px] bg-[#F7F9FC] p-4">
                  <StepItem step={1}>
                    {ctx.inAppName || '현재 앱'} 화면 메뉴에서{' '}
                    <strong className="font-bold">Safari로 열기</strong>를 선택해
                    주세요.
                  </StepItem>
                  <StepItem step={2}>
                    Safari {ctx.isIpad ? '상단' : '하단'}의 <IosShareInlineBadge />{' '}
                    버튼을 누른 뒤 <IosAddToHomeInlineBadge />를 선택해 주세요.
                  </StepItem>
                  <StepItem step={3}>
                    홈 화면에 생긴 <AppHomeIconChip /> 아이콘을 눌러 열어 주세요.
                  </StepItem>
                </ol>

                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-3 text-[15px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
                >
                  {copied ? (
                    <>
                      <Check className="h-[18px] w-[18px] shrink-0" />
                      <span>주소가 복사되었어요 · Safari에 붙여넣어 주세요</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-[18px] w-[18px] shrink-0" />
                      <span>링크 주소 복사하기</span>
                    </>
                  )}
                </button>
              </div>
            ) : ctx.scenario === 'android_install_ready' ? (
              <div className="space-y-4">
                <ol className="space-y-3 rounded-[20px] bg-[#F7F9FC] p-4">
                  <StepItem step={1}>
                    아래 <strong className="font-bold">홈 화면에 앱 설치하기</strong>{' '}
                    버튼을 눌러 설치를 진행해 주세요.
                  </StepItem>
                  <StepItem step={2}>
                    설치가 끝나면 홈 화면의 <AppHomeIconChip /> 아이콘을 눌러
                    열어 주세요.
                  </StepItem>
                </ol>

                <button
                  type="button"
                  disabled={installing}
                  onClick={() => void handleInstallClick()}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-3 text-[15px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA] disabled:opacity-60"
                >
                  <Download className="h-[18px] w-[18px] shrink-0" />
                  <span>
                    {installing ? '설치 창을 여는 중...' : '홈 화면에 앱 설치하기'}
                  </span>
                </button>
              </div>
            ) : ctx.scenario === 'ios_safari' ? (
              <ol className="space-y-3.5 rounded-[20px] bg-[#F7F9FC] p-4">
                <StepItem step={1}>
                  Safari {ctx.isIpad ? '상단 주소창 옆' : '하단 중앙'}의{' '}
                  <IosShareInlineBadge /> 버튼을 눌러 주세요.
                </StepItem>
                <StepItem step={2}>
                  메뉴를 올려 <IosAddToHomeInlineBadge />를 누른 뒤 우측 상단{' '}
                  <strong className="font-bold">추가</strong>를 선택해 주세요.
                </StepItem>
                <StepItem step={3}>
                  홈 화면에 생긴 <AppHomeIconChip /> 아이콘을 눌러 열어 주세요.
                </StepItem>
              </ol>
            ) : ctx.scenario === 'ios_other_browser' ? (
              <div className="space-y-4">
                <ol className="space-y-3.5 rounded-[20px] bg-[#F7F9FC] p-4">
                  <StepItem step={1}>
                    주소창 옆 <IosShareInlineBadge /> 버튼을 눌러{' '}
                    <IosAddToHomeInlineBadge />를 선택해 주세요.
                  </StepItem>
                  <StepItem step={2}>
                    메뉴가 보이지 않으면 아래 버튼으로 주소를 복사해{' '}
                    <strong className="font-bold">Safari</strong>에서 추가해
                    주세요.
                  </StepItem>
                  <StepItem step={3}>
                    홈 화면에 생긴 <AppHomeIconChip /> 아이콘을 눌러 열어 주세요.
                  </StepItem>
                </ol>

                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#3182F6] px-4 py-3 text-[14.5px] font-bold text-white touch-manipulation select-none transition-transform duration-150 active:scale-[0.98] hover:bg-[#1B64DA]"
                >
                  {copied ? (
                    <>
                      <Check className="h-[18px] w-[18px] shrink-0" />
                      <span>주소가 복사되었어요</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-[18px] w-[18px] shrink-0" />
                      <span>링크 주소 복사하기</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              /* android_manual: 삼성 인터넷 / 이미 설치된 Chrome 등 */
              <ol className="space-y-3.5 rounded-[20px] bg-[#F7F9FC] p-4">
                <StepItem step={1}>
                  브라우저 {ctx.isSamsungBrowser ? '하단 메뉴(≡)' : '우측 상단'}{' '}
                  {!ctx.isSamsungBrowser && (
                    <span className="mx-0.5 inline-flex items-center rounded-md bg-white p-1 align-middle text-[#333D4B] ring-1 ring-[#E5E8EB]">
                      <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  )}{' '}
                  메뉴에서{' '}
                  <strong className="font-bold">
                    {ctx.isSamsungBrowser
                      ? '현재 페이지 추가 → 홈 화면'
                      : '홈 화면에 추가 · 앱 설치'}
                  </strong>
                  를 선택해 주세요.
                </StepItem>
                <StepItem step={2}>
                  홈 화면에 생긴 <AppHomeIconChip /> 아이콘을 눌러 열어 주세요.
                </StepItem>
              </ol>
            )}
          </div>

          {/* 이미 설치된 사용자 리마인드 (우회 없음) */}
          {!isInstalled && (
            <p className="text-ko-wrap mt-5 border-t border-[#F2F4F6] pt-4 text-center text-[12.5px] font-medium leading-[1.55] text-[#8B95A1]">
              이미 설치했다면 지금 창을 닫고 홈 화면의{' '}
              <strong className="font-semibold text-[#4E5968]">청년부TF</strong>{' '}
              아이콘으로 열어 주세요.
            </p>
          )}
        </section>
      </main>

      {/* iPhone Safari 하단 공유 버튼 가리킴 앵커 */}
      {!isInstalled && ctx.scenario === 'ios_safari' && !ctx.isIpad ? (
        <div className="flex flex-col items-center gap-1 pt-2 text-[#007AFF]">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12.5px] font-bold shadow-[0_2px_12px_rgba(15,23,42,0.08)] ring-1 ring-[#007AFF]/15">
            <IosShareSymbol className="h-4 w-4" />
            <span>아래 Safari 공유 버튼을 눌러 주세요</span>
          </div>
          <ArrowDown
            aria-hidden="true"
            className="h-4 w-4 animate-bounce motion-reduce:animate-none"
          />
        </div>
      ) : (
        <div aria-hidden="true" className="h-2 shrink-0" />
      )}
    </div>
  );
};
