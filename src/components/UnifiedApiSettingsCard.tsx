import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  FALLBACK_GEMINI_MODELS,
  fetchAvailableGeminiModels,
  ServerAiStatusResult,
  testGeminiConnection,
  verifyServerAccessCode,
} from '../finance/utils/receiptAiAnalyzer';
import {
  buildAiAccessShareUrl,
  BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
  DEFAULT_UNIFIED_GEMINI_MODEL,
  normalizeGoogleClientIdOverride,
  resetGoogleClientIdToBuiltin,
  sanitizeAiAccessCode,
  sanitizeUnifiedApiKey,
  UnifiedGeminiModelOption,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';

interface UnifiedApiSettingsCardProps {
  onToast: (message: string) => void;
}

const GOOGLE_CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';

export const UnifiedApiSettingsCard: React.FC<UnifiedApiSettingsCardProps> = ({
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const accessCodeInputId = `${uid}-ai-access-code`;
  const geminiKeyInputId = `${uid}-gemini-key`;
  const geminiModelSelectId = `${uid}-gemini-model`;
  const googleClientInputId = `${uid}-google-client-id`;
  const securityTipId = `${uid}-security-tip`;

  const tipRef = useRef<HTMLDivElement | null>(null);
  const [tipExpanded, setTipExpanded] = useState(false);

  const supportsHintPopover = useMemo(() => {
    if (typeof document === 'undefined') return false;
    const probe = document.createElement('div') as HTMLDivElement & {
      popover?: string;
    };
    if (!('popover' in probe)) return false;
    probe.popover = 'hint';
    return probe.popover === 'hint';
  }, []);

  useEffect(() => {
    const tipEl = tipRef.current;
    if (!tipEl) return;
    const handleToggle = (e: Event) => {
      const toggleEvent = e as Event & { newState?: string };
      setTipExpanded(toggleEvent.newState === 'open');
    };
    tipEl.addEventListener('toggle', handleToggle);
    return () => tipEl.removeEventListener('toggle', handleToggle);
  }, []);

  const [config, updateConfig] = useUnifiedApiConfig();
  const [accessCode, setAccessCode] = useState(config.aiAccessCode);
  const [geminiKey, setGeminiKey] = useState(config.geminiApiKey);
  const [geminiModel, setGeminiModel] = useState(
    config.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL
  );
  const [models, setModels] = useState<UnifiedGeminiModelOption[]>(
    config.availableGeminiModels.length > 0
      ? config.availableGeminiModels
      : FALLBACK_GEMINI_MODELS
  );
  const [googleClientId, setGoogleClientId] = useState(
    config.googleClientIdOverride
  );
  const [showKey, setShowKey] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerAiStatusResult | null>(
    null
  );
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setAccessCode(config.aiAccessCode);
    setGeminiKey(config.geminiApiKey);
    setGeminiModel(config.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL);
    if (config.availableGeminiModels.length > 0) {
      setModels(config.availableGeminiModels);
    }
    setGoogleClientId(config.googleClientIdOverride);
  }, [config]);

  useEffect(() => {
    let cancelled = false;
    void verifyServerAccessCode(config.aiAccessCode).then((status) => {
      if (!cancelled) {
        setServerStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [config.aiAccessCode]);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const hasCustomGemini = Boolean(config.geminiApiKey.trim());
  const hasAccessCode = Boolean(config.aiAccessCode.trim());
  const isSharedAiReady = Boolean(
    hasCustomGemini ||
      (serverStatus?.configured && serverStatus?.authorized) ||
      hasAccessCode
  );
  const hasGoogleOAuth = Boolean(config.googleClientId.trim());
  const hasBuiltinGoogleOAuth = Boolean(BUILTIN_UNIFIED_GOOGLE_CLIENT_ID);
  const isCustomOAuthOverride = config.googleClientIdSource === 'override';
  const oauthSourceLabel =
    config.googleClientIdSource === 'builtin'
      ? '배포 기본 OAuth'
      : config.googleClientIdSource === 'override'
        ? '사용자 지정 OAuth'
        : '미등록';

  const handleVerifyAccessCode = async () => {
    const cleanCode = sanitizeAiAccessCode(accessCode);
    setVerifyingCode(true);
    setTestFeedback(null);
    try {
      const status = await verifyServerAccessCode(cleanCode);
      setServerStatus(status);
      if (status.available && status.configured && status.authorized) {
        updateConfig({ aiAccessCode: cleanCode });
        setTestFeedback({
          tone: 'success',
          text: status.message,
        });
        onToast('부서 공용 AI 접근 코드가 확인되어 저장되었습니다.');
      } else if (!status.available || !status.configured) {
        if (cleanCode) {
          updateConfig({ aiAccessCode: cleanCode });
        }
        setTestFeedback({
          tone: 'error',
          text: status.message,
        });
      } else {
        setTestFeedback({
          tone: 'error',
          text: status.message,
        });
      }
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleCopyAccessShareLink = async () => {
    const cleanCode = sanitizeAiAccessCode(accessCode || config.aiAccessCode);
    if (!cleanCode) {
      onToast('먼저 부서 접근 코드를 입력해 주세요.');
      return;
    }
    updateConfig({ aiAccessCode: cleanCode });
    const shareUrl = buildAiAccessShareUrl(cleanCode);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShareLink(true);
      setTimeout(() => setCopiedShareLink(false), 2000);
      onToast('리더·임원 공유 링크를 복사했습니다.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const handleSaveAll = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = sanitizeAiAccessCode(accessCode);
    const cleanKey = sanitizeUnifiedApiKey(geminiKey);
    const rawClientId = googleClientId.trim();

    if (rawClientId && !rawClientId.endsWith(GOOGLE_CLIENT_ID_SUFFIX)) {
      onToast(
        'Google OAuth 클라이언트 ID는 ".apps.googleusercontent.com"으로 끝나야 합니다.'
      );
      return;
    }

    const cleanOverride = normalizeGoogleClientIdOverride(rawClientId);
    const restoredBuiltin =
      !cleanOverride && hasBuiltinGoogleOAuth && isCustomOAuthOverride;

    updateConfig({
      aiAccessCode: cleanCode,
      geminiApiKey: cleanKey,
      geminiModel: geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL,
      availableGeminiModels: models,
      googleClientIdOverride: cleanOverride,
    });
    setGoogleClientId(cleanOverride);
    setTestFeedback({
      tone: 'success',
      text: restoredBuiltin
        ? '배포 기본 Google OAuth로 복원되었으며 설정이 저장되었습니다.'
        : '통합 설정이 저장되었습니다.',
    });
    onToast(
      restoredBuiltin
        ? '배포 기본 Google OAuth 설정으로 복원했습니다.'
        : '통합 설정을 저장했습니다.'
    );
  };

  const handleRestoreBuiltinOAuth = () => {
    resetGoogleClientIdToBuiltin();
    setGoogleClientId('');
    setTestFeedback({
      tone: 'success',
      text: '배포 기본 Google OAuth 설정으로 복원했습니다.',
    });
    onToast('배포 기본 Google OAuth 설정으로 복원했습니다.');
  };

  const handleFetchModelsAndTest = async () => {
    const cleanKey = sanitizeUnifiedApiKey(geminiKey);
    if (!cleanKey) {
      setTestFeedback({
        tone: 'error',
        text: '개인 Gemini API 키를 입력해 주세요.',
      });
      return;
    }

    setLoadingModels(true);
    setTesting(true);
    setTestFeedback(null);
    try {
      const listRes = await fetchAvailableGeminiModels(cleanKey);
      let nextModel = geminiModel;
      let nextModels = models;
      if (listRes.ok && listRes.models.length > 0) {
        nextModels = listRes.models;
        setModels(listRes.models);
        if (
          listRes.recommendedModelId &&
          !listRes.models.some((m) => m.id === geminiModel)
        ) {
          nextModel = listRes.recommendedModelId;
          setGeminiModel(nextModel);
        }
      }

      const connRes = await testGeminiConnection(cleanKey, nextModel);
      if (connRes.ok) {
        updateConfig({
          geminiApiKey: cleanKey,
          geminiModel: nextModel,
          availableGeminiModels: nextModels,
        });
        setTestFeedback({
          tone: 'success',
          text: connRes.message,
        });
        onToast('개인 Gemini API 연결 확인 및 저장을 완료했습니다.');
      } else {
        setTestFeedback({ tone: 'error', text: connRes.message });
      }
    } finally {
      setLoadingModels(false);
      setTesting(false);
    }
  };

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      onToast('승인된 자바스크립트 원본 주소를 복사했습니다.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const toggletipTriggerAttrs: Record<string, unknown> = supportsHintPopover
    ? {
        interestfor: securityTipId,
        popovertarget: securityTipId,
        popovertargetaction: 'show',
      }
    : {
        popovertarget: securityTipId,
      };

  return (
    <section className="@container space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#DBEAFE] md:p-5 md:shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-[min(100%,11rem)] flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]"
          >
            <KeyRound className="h-4 w-4" />
          </span>
          <h3 className="text-ko-wrap min-w-0 text-[1rem] font-extrabold text-[#191F28]">
            통합 AI · 클라우드 설정
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-bold">
          <span
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 ${
              isSharedAiReady
                ? 'bg-[#E6F9F1] text-[#007A52]'
                : 'bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {hasCustomGemini
                ? '개인 AI 적용 중'
                : isSharedAiReady
                  ? '청년부 AI 활성화됨'
                  : '접근 코드 필요'}
            </span>
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 ${
              isCustomOAuthOverride
                ? 'bg-[#FFF8E6] text-[#B45309]'
                : hasGoogleOAuth
                  ? 'bg-[#EEF5FF] text-[#1B64DA]'
                  : 'bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <Cloud className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              Google OAuth ·{' '}
              {config.googleClientIdSource === 'builtin'
                ? '배포 기본'
                : config.googleClientIdSource === 'override'
                  ? '사용자 지정'
                  : '미등록'}
            </span>
          </span>
        </div>
      </div>

      <form onSubmit={handleSaveAll} className="space-y-4">
        <div className="grid grid-cols-1 gap-3.5 @min-[680px]:grid-cols-2">
          {/* 1) 부서 공용 AI 접근 코드 + 고급 개인 키 접힘 */}
          <div className="@container min-w-0 space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label
                htmlFor={accessCodeInputId}
                className="inline-flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-extrabold text-[#191F28]"
              >
                <ShieldCheck
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-[#3182F6]"
                />
                <span className="text-ko-wrap min-w-0">부서 공용 AI 접근 코드</span>
              </label>
              <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#1B64DA]">
                회의록·영수증
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 @min-[400px]:grid-cols-[minmax(0,1fr)_auto]">
              <input
                id={accessCodeInputId}
                type="text"
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                placeholder="예: DJYOUTH2027"
                autoComplete="off"
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 font-mono text-[16px] font-semibold text-[#191F28] focus:border-[#3182F6] sm:text-[0.8125rem]"
              />
              <button
                type="button"
                disabled={verifyingCode}
                onClick={() => void handleVerifyAccessCode()}
                className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[0.75rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-50"
              >
                {verifyingCode ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>코드 확인</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleCopyAccessShareLink()}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#333D4B] ring-1 ring-[#E5E8EB] transition hover:bg-[#F2F4F6]"
              >
                {copiedShareLink ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#007A52]" aria-hidden="true" />
                ) : (
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" aria-hidden="true" />
                )}
                <span>
                  {copiedShareLink
                    ? '공유 링크 복사됨'
                    : '리더·임원 자동 연결 링크 복사'}
                </span>
              </button>
            </div>

            <details className="tds-details">
              <summary>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Sparkles
                    className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]"
                    aria-hidden="true"
                  />
                  <span className="text-ko-wrap">개인 API 키 직접 연결 (선택)</span>
                </span>
              </summary>
              <div className="space-y-2.5 border-t border-[#E5E8EB] bg-white p-3">
                <div className="relative">
                  <label htmlFor={geminiKeyInputId} className="sr-only">
                    개인 Gemini API 키
                  </label>
                  <input
                    id={geminiKeyInputId}
                    type={showKey ? 'text' : 'password'}
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder="AIzaSy... (미입력 시 청년부 공용 AI 사용)"
                    autoComplete="off"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-10 pl-3 text-[16px] font-medium text-[#191F28] focus:border-[#3182F6] focus:bg-white sm:text-[0.8125rem]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? 'API 키 숨기기' : 'API 키 보기'}
                    aria-pressed={showKey}
                    className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-lg p-1 text-[#8B95A1] transition hover:text-[#333D4B]"
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 @min-[420px]:grid-cols-[minmax(0,1fr)_auto]">
                  <div className="min-w-0">
                    <label htmlFor={geminiModelSelectId} className="sr-only">
                      Gemini 모델 선택
                    </label>
                    <select
                      id={geminiModelSelectId}
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-2 text-[0.75rem] font-semibold text-[#191F28] focus:border-[#3182F6] focus:bg-white"
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={testing || loadingModels}
                    onClick={() => void handleFetchModelsAndTest()}
                    className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[0.75rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-50"
                  >
                    {testing ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>연결 테스트</span>
                  </button>
                </div>
              </div>
            </details>
          </div>

          {/* 2) Google OAuth Client ID */}
          <div className="@container min-w-0 space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label
                htmlFor={googleClientInputId}
                className="inline-flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-extrabold text-[#191F28]"
              >
                <Cloud
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-[#3182F6]"
                />
                <span className="text-ko-wrap min-w-0">Google OAuth Client ID</span>
              </label>
              <span
                className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold ${
                  config.googleClientIdSource === 'builtin'
                    ? 'bg-[#EEF5FF] text-[#1B64DA]'
                    : config.googleClientIdSource === 'override'
                      ? 'bg-[#FFF8E6] text-[#B45309]'
                      : 'bg-[#F2F4F6] text-[#6B7684]'
                }`}
              >
                {oauthSourceLabel}
              </span>
            </div>

            <input
              id={googleClientInputId}
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder={
                hasBuiltinGoogleOAuth
                  ? '비워두면 배포 기본 OAuth 자동 적용'
                  : '1234567890-xxxx.apps.googleusercontent.com'
              }
              className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 font-mono text-[16px] text-[#191F28] focus:border-[#3182F6] sm:text-[0.78125rem]"
            />

            {isCustomOAuthOverride && hasBuiltinGoogleOAuth ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFF8E6] px-2.5 py-1.5 text-[0.6875rem] font-semibold text-[#B45309]">
                <span className="text-ko-wrap min-w-0 flex-1">
                  사용자 지정 OAuth 적용 중
                </span>
                <button
                  type="button"
                  onClick={handleRestoreBuiltinOAuth}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-white px-2 py-1 font-bold text-[#1B64DA] ring-1 ring-[#DBEAFE] transition hover:bg-[#EEF5FF]"
                >
                  <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>배포 기본값으로 복원</span>
                </button>
              </div>
            ) : config.googleClientIdSource === 'builtin' ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#EEF5FF] px-2.5 py-1.5 text-[0.6875rem] text-[#1B64DA]">
                <span className="shrink-0 whitespace-nowrap font-bold">
                  적용 중:
                </span>
                <code className="min-w-0 flex-1 break-all font-mono font-semibold [overflow-wrap:anywhere]">
                  {BUILTIN_UNIFIED_GOOGLE_CLIENT_ID}
                </code>
              </div>
            ) : null}

            {currentOrigin && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 text-[0.6875rem] text-[#6B7684] ring-1 ring-[#E5E8EB]">
                <span className="min-w-0 flex-1">
                  <span className="whitespace-nowrap">승인 원본: </span>
                  <code className="break-all font-mono font-semibold text-[#191F28] [overflow-wrap:anywhere]">
                    {currentOrigin}
                  </code>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyOrigin()}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#F2F4F6] px-2 py-1 font-bold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                >
                  <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>복사</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {testFeedback && (
          <div
            role={testFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[0.75rem] font-semibold ${
              testFeedback.tone === 'success'
                ? 'bg-[#E6F9F1] text-[#007A52]'
                : 'bg-[#FFF0F1] text-[#C81E2B]'
            }`}
          >
            {testFeedback.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="text-ko-wrap min-w-0 flex-1">{testFeedback.text}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex min-w-0 items-center gap-1.5 text-[0.71875rem] font-medium text-[#6B7684]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" aria-hidden="true" />
            <span className="text-ko-wrap">이 기기 브라우저에만 보관</span>
            <button
              type="button"
              aria-label="보관 방식 자세히 보기"
              aria-expanded={tipExpanded}
              {...toggletipTriggerAttrs}
              className="ui-target-btn inline-flex shrink-0 items-center justify-center rounded-full p-0.5 text-[#8B95A1] transition hover:bg-[#F2F4F6] hover:text-[#333D4B]"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <div
              ref={tipRef}
              id={securityTipId}
              role="tooltip"
              {...({
                popover: supportsHintPopover ? 'hint' : 'auto',
              } as Record<string, unknown>)}
              className="tds-toggletip"
            >
              접근 코드와 개인 API 키는 이 기기 브라우저에만 보관되며 외부 시트로 업로드되지 않습니다.
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2.5 text-[0.8125rem] font-bold text-white transition hover:bg-[#1B64DA] @min-[420px]:w-auto"
          >
            <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>통합 설정 저장</span>
          </button>
        </div>
      </form>
    </section>
  );
};
