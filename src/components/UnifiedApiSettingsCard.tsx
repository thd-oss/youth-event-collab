import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import {
  FALLBACK_GEMINI_MODELS,
  fetchAvailableGeminiModels,
  testGeminiConnection,
} from '../finance/utils/receiptAiAnalyzer';
import {
  sanitizeUnifiedApiKey,
  UnifiedGeminiModelOption,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';

interface UnifiedApiSettingsCardProps {
  onToast: (message: string) => void;
}

const GOOGLE_CLIENT_ID_SUFFIX = '.apps.googleusercontent.com';

/**
 * 행사 협업(회의록 AI · Drive/Sheets)과 회계·결산(영수증 AI · Drive/Sheets)의
 * Gemini API 키 · 모델 및 Google OAuth Client ID를 한 번에 등록·공유하는 통합 설정 카드.
 */
export const UnifiedApiSettingsCard: React.FC<UnifiedApiSettingsCardProps> = ({
  onToast,
}) => {
  const [config, updateConfig] = useUnifiedApiConfig();
  const [geminiKey, setGeminiKey] = useState(config.geminiApiKey);
  const [geminiModel, setGeminiModel] = useState(
    config.geminiModel || FALLBACK_GEMINI_MODELS[0].id
  );
  const [models, setModels] = useState<UnifiedGeminiModelOption[]>(
    config.availableGeminiModels.length > 0
      ? config.availableGeminiModels
      : FALLBACK_GEMINI_MODELS
  );
  const [googleClientId, setGoogleClientId] = useState(config.googleClientId);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // 회계 설정 등 외부에서 변경된 경우 입력값 즉시 동기화
  useEffect(() => {
    setGeminiKey(config.geminiApiKey);
    setGeminiModel(config.geminiModel || FALLBACK_GEMINI_MODELS[0].id);
    if (config.availableGeminiModels.length > 0) {
      setModels(config.availableGeminiModels);
    }
    setGoogleClientId(config.googleClientId);
  }, [config]);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  const hasGemini = Boolean(config.geminiApiKey.trim());
  const hasGoogleOAuth = Boolean(config.googleClientId.trim());

  const handleSaveAll = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = sanitizeUnifiedApiKey(geminiKey);
    const cleanClientId = googleClientId.trim();

    if (cleanClientId && !cleanClientId.endsWith(GOOGLE_CLIENT_ID_SUFFIX)) {
      onToast(
        'Google OAuth 클라이언트 ID는 ".apps.googleusercontent.com"으로 끝나야 합니다.'
      );
      return;
    }

    updateConfig({
      geminiApiKey: cleanKey,
      geminiModel: geminiModel || FALLBACK_GEMINI_MODELS[0].id,
      availableGeminiModels: models,
      googleClientId: cleanClientId,
    });
    setTestFeedback({
      tone: 'success',
      text: '통합 API 설정이 저장되어 행사 협업과 회계·결산 모두에 즉시 반영되었습니다.',
    });
    onToast('행사 협업 · 회계 통합 API 설정을 저장했습니다.');
  };

  const handleFetchModelsAndTest = async () => {
    const cleanKey = sanitizeUnifiedApiKey(geminiKey);
    if (!cleanKey) {
      setTestFeedback({
        tone: 'error',
        text: '먼저 Gemini API 키를 입력해 주세요.',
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
          text: `${connRes.message} (행사 회의록 AI · 회계 영수증 AI 공용 저장 완료)`,
        });
        onToast('Gemini API 연결 확인 및 공용 저장을 완료했습니다.');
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

  return (
    <section className="space-y-4 bg-white px-4 py-4 md:rounded-3xl md:border md:border-[#DBEAFE] md:p-5 md:shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]">
              <KeyRound className="h-4 w-4" />
            </span>
            <h3 className="text-[16px] font-extrabold text-[#191F28]">
              통합 API 설정 (행사 협업 · 회계 공용)
            </h3>
          </div>
          <p className="mt-1 text-[12.5px] text-[#6B7684] break-keep">
            아래에 한 번만 등록하면{' '}
            <strong className="text-[#191F28]">
              행사 회의록 AI · 회계 영수증 AI · Google Drive/Sheets 동기화
            </strong>
            가 동시에 연동됩니다.
          </p>
        </div>

        {/* 공용 기능 연동 상태 배지 */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${
              hasGemini
                ? 'bg-[#E6F9F1] text-[#007A52]'
                : 'bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>회의록·영수증 AI {hasGemini ? '연결됨' : '미등록'}</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${
              hasGoogleOAuth
                ? 'bg-[#EEF5FF] text-[#1B64DA]'
                : 'bg-[#F2F4F6] text-[#8B95A1]'
            }`}
          >
            <Cloud className="h-3 w-3" />
            <span>Google OAuth {hasGoogleOAuth ? '등록됨' : '미등록'}</span>
          </span>
        </div>
      </div>

      <form onSubmit={handleSaveAll} className="space-y-4">
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {/* 1) Gemini API 키 & 모델 */}
          <div className="space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-extrabold text-[#191F28]">
                <Sparkles className="h-3.5 w-3.5 text-[#3182F6]" />
                <span>Gemini API 키 (회의록 · 영수증 AI 공용)</span>
              </span>
              {hasGemini && (
                <span className="rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                  저장됨
                </span>
              )}
            </div>

            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy... (Google AI Studio 발급 키)"
                autoComplete="off"
                className="w-full rounded-xl border border-[#E5E8EB] bg-white py-2 pr-10 pl-3 text-[13px] font-medium text-[#191F28] outline-none focus:border-[#3182F6]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'API 키 숨기기' : 'API 키 보기'}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-[#8B95A1] hover:text-[#333D4B]"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
              <select
                aria-label="Gemini 모델 선택"
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-2 text-[12px] font-semibold text-[#191F28]"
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
                className="inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[12px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-50"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>연결 테스트</span>
              </button>
            </div>
          </div>

          {/* 2) Google OAuth Client ID */}
          <div className="space-y-2.5 rounded-2xl border border-[#E5E8EB] bg-[#FAFBFD] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-extrabold text-[#191F28]">
                <Cloud className="h-3.5 w-3.5 text-[#3182F6]" />
                <span>Google OAuth Client ID (드라이브 · 시트 공용)</span>
              </span>
              {hasGoogleOAuth && (
                <span className="rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#1B64DA]">
                  등록됨
                </span>
              )}
            </div>

            <input
              type="text"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
              placeholder="1234567890-xxxx.apps.googleusercontent.com"
              className="w-full rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-mono text-[#191F28] outline-none focus:border-[#3182F6]"
            />

            {currentOrigin && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 text-[11px] text-[#6B7684] ring-1 ring-[#E5E8EB]">
                <span className="min-w-0 truncate">
                  승인 원본:{' '}
                  <code className="font-mono font-semibold text-[#191F28]">
                    {currentOrigin}
                  </code>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyOrigin()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#F2F4F6] px-2 py-0.5 font-bold text-[#333D4B] hover:bg-[#E5E8EB]"
                >
                  <Copy className="h-3 w-3" />
                  <span>복사</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {testFeedback && (
          <div
            className={`flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[12px] font-semibold ${
              testFeedback.tone === 'success'
                ? 'bg-[#E6F9F1] text-[#007A52]'
                : 'bg-[#FFF0F1] text-[#C81E2B]'
            }`}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{testFeedback.text}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-[#8B95A1]">
            ※ API 키는 이 기기 브라우저에만 보관되며 외부 시트로 업로드되지 않습니다.
          </p>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#3182F6] px-4 py-2 text-[13px] font-bold text-white transition hover:bg-[#1B64DA]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>통합 API 일괄 저장</span>
          </button>
        </div>
      </form>
    </section>
  );
};
