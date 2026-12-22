import React, { useEffect, useId, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  Link2,
  Loader2,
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
  /** 'basic': 부서 공용 AI 접근 코드만 / 'advanced': 개인 Gemini 키 + Google OAuth만 / 'all': 전체 */
  section?: 'all' | 'basic' | 'advanced';
  onToast: (message: string) => void;
}

const GOOGLE_CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';

export const UnifiedApiSettingsCard: React.FC<UnifiedApiSettingsCardProps> = ({
  section = 'all',
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const accessCodeInputId = `${uid}-ai-access-code`;
  const geminiKeyInputId = `${uid}-gemini-key`;
  const geminiModelSelectId = `${uid}-gemini-model`;
  const googleClientInputId = `${uid}-google-client-id`;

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

  // 각 섹션이 담당하는 설정 키만 개별 동기화해, 타 섹션 저장 시 미저장 입력값이 덮어쓰이지 않도록 보호
  useEffect(() => {
    setAccessCode(config.aiAccessCode);
  }, [config.aiAccessCode]);

  useEffect(() => {
    setGeminiKey(config.geminiApiKey);
  }, [config.geminiApiKey]);

  useEffect(() => {
    setGeminiModel(config.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL);
  }, [config.geminiModel]);

  useEffect(() => {
    if (config.availableGeminiModels.length > 0) {
      setModels(config.availableGeminiModels);
    }
  }, [config.availableGeminiModels]);

  useEffect(() => {
    setGoogleClientId(config.googleClientIdOverride);
  }, [config.googleClientIdOverride]);

  useEffect(() => {
    // 고급 섹션만 렌더링할 때는 기본 섹션의 /api/ai-status 검증과 중복 요청하지 않음
    if (section === 'advanced') return;
    let cancelled = false;
    void verifyServerAccessCode(config.aiAccessCode).then((status) => {
      if (!cancelled) {
        setServerStatus(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [config.aiAccessCode, section]);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const hasCustomGemini = Boolean(config.geminiApiKey.trim());
  const hasAccessCode = Boolean(config.aiAccessCode.trim());
  const isSharedAiReady = Boolean(
    hasCustomGemini ||
      (serverStatus?.configured && serverStatus?.authorized) ||
      hasAccessCode
  );
  const hasBuiltinGoogleOAuth = Boolean(BUILTIN_UNIFIED_GOOGLE_CLIENT_ID);
  const isCustomOAuthOverride = config.googleClientIdSource === 'override';
  const oauthSourceLabel =
    config.googleClientIdSource === 'builtin'
      ? '기본 OAuth'
      : config.googleClientIdSource === 'override'
        ? '사용자 지정'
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
        setTestFeedback({ tone: 'success', text: status.message });
        onToast('부서 공용 AI 접근 코드가 확인되어 저장되었습니다.');
      } else {
        if (cleanCode && (!status.available || !status.configured)) {
          updateConfig({ aiAccessCode: cleanCode });
        }
        setTestFeedback({ tone: 'error', text: status.message });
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
      onToast('AI 자동 연결 링크를 복사했습니다.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const handleSaveBasic = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = sanitizeAiAccessCode(accessCode);
    updateConfig({ aiAccessCode: cleanCode });
    setTestFeedback({ tone: 'success', text: 'AI 접근 코드를 저장했습니다.' });
    onToast('AI 접근 코드를 저장했습니다.');
  };

  const handleSaveAdvanced = (e: React.FormEvent) => {
    e.preventDefault();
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
      geminiApiKey: cleanKey,
      geminiModel: geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL,
      availableGeminiModels: models,
      googleClientIdOverride: cleanOverride,
    });
    setGoogleClientId(cleanOverride);
    setTestFeedback({
      tone: 'success',
      text: restoredBuiltin
        ? '기본 OAuth로 복원해 저장했습니다.'
        : '고급 연동 설정을 저장했습니다.',
    });
    onToast(
      restoredBuiltin
        ? '기본 Google OAuth 설정으로 복원했습니다.'
        : '고급 연동 설정을 저장했습니다.'
    );
  };

  const handleRestoreBuiltinOAuth = () => {
    resetGoogleClientIdToBuiltin();
    setGoogleClientId('');
    setTestFeedback({
      tone: 'success',
      text: '기본 Google OAuth 설정으로 복원했습니다.',
    });
    onToast('기본 Google OAuth 설정으로 복원했습니다.');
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
        setTestFeedback({ tone: 'success', text: connRes.message });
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
      onToast('승인 원본 주소를 복사했습니다.');
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  const showBasic = section === 'all' || section === 'basic';
  const showAdvanced = section === 'all' || section === 'advanced';

  return (
    <div className="space-y-t4">
      {showBasic && (
        <form onSubmit={handleSaveBasic} className="space-y-t3">
          <div className="flex flex-wrap items-center justify-between gap-t2">
            <label
              htmlFor={accessCodeInputId}
              className="inline-flex min-w-0 items-center gap-t1 text-[13.5px] font-bold text-ink-primary"
            >
              <ShieldCheck
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-brand-primary"
              />
              <span>부서 공용 AI 접근 코드</span>
            </label>
            <span
              className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${
                isSharedAiReady
                  ? 'bg-[#E6F9F1] text-[#007A52]'
                  : 'bg-surface-canvas text-ink-subtle'
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                {hasCustomGemini
                  ? '개인 AI 연결됨'
                  : isSharedAiReady
                    ? 'AI 활성화됨'
                    : '코드 필요'}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-t2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <input
              id={accessCodeInputId}
              type="text"
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              placeholder="예: DJYOUTH2027"
              autoComplete="off"
              className="w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 font-mono text-[16px] font-semibold text-ink-primary focus:border-brand-primary focus:outline-none sm:text-[13px]"
            />
            <div className="flex shrink-0 items-center gap-t2">
              <button
                type="button"
                disabled={verifyingCode}
                onClick={() => void handleVerifyAccessCode()}
                className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border disabled:opacity-50 sm:flex-none"
              >
                {verifyingCode ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>코드 확인</span>
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-3.5 py-1.5 text-[12px] font-bold text-white transition hover:bg-ink-secondary sm:flex-none"
              >
                <Save className="h-3.5 w-3.5 shrink-0" />
                <span>AI 설정 저장</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyAccessShareLink()}
            className="inline-flex min-h-[34px] items-center gap-t1 rounded-xl bg-white px-3 py-1.5 text-[12px] font-semibold text-ink-secondary ring-1 ring-line transition hover:bg-surface-canvas"
          >
            {copiedShareLink ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-[#007A52]" />
            ) : (
              <Link2 className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
            )}
            <span>
              {copiedShareLink
                ? '공유 링크 복사됨'
                : 'AI 자동 연결 링크 복사'}
            </span>
          </button>
        </form>
      )}

      {showAdvanced && (
        <form onSubmit={handleSaveAdvanced} className="space-y-t4">
          {/* 개인 Gemini API 키 */}
          <div className="space-y-t3">
            <label
              htmlFor={geminiKeyInputId}
              className="inline-flex items-center gap-t1 text-[13px] font-bold text-ink-primary"
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-primary" />
              <span>개인 Gemini API 키 (선택)</span>
            </label>

            <div className="relative">
              <input
                id={geminiKeyInputId}
                type={showKey ? 'text' : 'password'}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy..."
                autoComplete="off"
                className="w-full rounded-xl border border-line bg-surface-subtle py-2 pr-10 pl-3 text-[16px] font-medium text-ink-primary focus:border-brand-primary focus:bg-white sm:text-[13px]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'API 키 숨기기' : 'API 키 보기'}
                aria-pressed={showKey}
                className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-lg p-1 text-ink-subtle transition hover:text-ink-secondary"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-t2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <select
                id={geminiModelSelectId}
                aria-label="Gemini 모델 선택"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-line bg-surface-subtle px-2.5 py-2 text-[16px] font-semibold text-ink-primary focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={testing || loadingModels}
                onClick={() => void handleFetchModelsAndTest()}
                className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-t1 whitespace-nowrap rounded-xl bg-brand-soft px-3 py-2 text-[12px] font-bold text-brand-primary transition hover:bg-brand-border disabled:opacity-50"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>연결 테스트</span>
              </button>
            </div>
          </div>

          {/* Google OAuth Client ID */}
          <div className="space-y-t3 border-t border-surface-recessed pt-4">
            <div className="flex flex-wrap items-center justify-between gap-t2">
              <label
                htmlFor={googleClientInputId}
                className="inline-flex items-center gap-t1 text-[13px] font-bold text-ink-primary"
              >
                <Cloud className="h-3.5 w-3.5 text-brand-primary" />
                <span>Google OAuth Client ID</span>
              </label>
              <span className="rounded-md bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
                {oauthSourceLabel}
              </span>
            </div>

            <input
              id={googleClientInputId}
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder="사용자 지정 Client ID (선택)"
              className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 font-mono text-[16px] text-ink-primary focus:border-brand-primary focus:bg-white sm:text-[12.5px]"
            />

            {isCustomOAuthOverride && hasBuiltinGoogleOAuth && (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-xl bg-[#FFF8E6] px-3 py-2 text-[11.5px] font-semibold text-[#B45309]">
                <span>사용자 지정 OAuth 적용 중</span>
                <button
                  type="button"
                  onClick={handleRestoreBuiltinOAuth}
                  className="inline-flex items-center gap-t1 rounded-md bg-white px-2 py-1 font-bold text-brand-primary ring-1 ring-brand-border"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>기본값 복원</span>
                </button>
              </div>
            )}

            {currentOrigin && (
              <div className="flex flex-wrap items-center justify-between gap-t2 rounded-xl bg-surface-subtle px-3 py-2 text-[11.5px] text-ink-muted">
                <span className="min-w-0 flex-1 break-all font-mono font-semibold text-ink-secondary">
                  {currentOrigin}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyOrigin()}
                  className="inline-flex shrink-0 items-center gap-t1 rounded-md bg-white px-2 py-1 font-bold text-ink-secondary ring-1 ring-line hover:bg-surface-canvas"
                >
                  <Copy className="h-3 w-3" />
                  <span>원본 복사</span>
                </button>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex min-h-[38px] items-center gap-t1 whitespace-nowrap rounded-xl bg-ink-primary px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-ink-secondary"
              >
                <Save className="h-3.5 w-3.5 shrink-0" />
                <span>고급 설정 저장</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {testFeedback && (
        <div
          role={testFeedback.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-t2 rounded-2xl px-3.5 py-2.5 text-[12px] font-semibold ${
            testFeedback.tone === 'success'
              ? 'bg-[#E6F9F1] text-[#007A52]'
              : 'bg-[#FFF0F1] text-[#C81E2B]'
          }`}
        >
          {testFeedback.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="text-ko-wrap min-w-0 flex-1">
            {testFeedback.text}
          </span>
        </div>
      )}
    </div>
  );
};
