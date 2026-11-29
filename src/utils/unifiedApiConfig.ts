import { useCallback, useEffect, useState } from 'react';

export interface UnifiedGeminiModelOption {
  id: string;
  displayName: string;
}

export interface UnifiedApiConfig {
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientId: string;
  updatedAt?: string;
}

export const UNIFIED_API_CONFIG_STORAGE_KEY = 'deungju_hub_unified_api_config_v1';
export const UNIFIED_API_CONFIG_CHANGED_EVENT = 'deungju-unified-api-config-changed';
const FINANCE_SETTINGS_STORAGE_KEY = 'deungju_hub_finance_settings_v3';

const DEFAULT_UNIFIED_GEMINI_MODEL = 'gemini-3-flash-preview';

export function sanitizeUnifiedApiKey(raw: string): string {
  return (raw || '').replace(/[\s"'`]/g, '').trim();
}

function readLegacyFinanceApiFields(): Partial<UnifiedApiConfig> {
  try {
    const raw = localStorage.getItem(FINANCE_SETTINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      geminiApiKey:
        typeof parsed.geminiApiKey === 'string'
          ? sanitizeUnifiedApiKey(parsed.geminiApiKey)
          : '',
      geminiModel:
        typeof parsed.geminiModel === 'string' && parsed.geminiModel.trim()
          ? parsed.geminiModel.trim()
          : '',
      availableGeminiModels: Array.isArray(parsed.availableGeminiModels)
        ? (parsed.availableGeminiModels as UnifiedGeminiModelOption[])
        : [],
      googleClientId:
        typeof parsed.googleClientId === 'string' ? parsed.googleClientId.trim() : '',
    };
  } catch {
    return {};
  }
}

/**
 * 행사 협업(회의록 AI · Drive/Sheets)과 회계·결산(영수증 AI · Drive/Sheets)이
 * 단일 진실 원천(SSOT)으로 공유하는 통합 API 설정을 읽어온다.
 */
export function loadUnifiedApiConfig(): UnifiedApiConfig {
  const builtinGoogleClientId =
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

  try {
    const raw = localStorage.getItem(UNIFIED_API_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UnifiedApiConfig>;
      return {
        geminiApiKey: sanitizeUnifiedApiKey(parsed.geminiApiKey || ''),
        geminiModel:
          (parsed.geminiModel || '').trim() || DEFAULT_UNIFIED_GEMINI_MODEL,
        availableGeminiModels: Array.isArray(parsed.availableGeminiModels)
          ? parsed.availableGeminiModels
          : [],
        googleClientId: (parsed.googleClientId || '').trim() || builtinGoogleClientId,
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {
    // ignore storage parse failure
  }

  // 최초 1회: 기존 회계 설정에 입력된 키/Client ID가 있으면 자동 승계
  const legacy = readLegacyFinanceApiFields();
  return {
    geminiApiKey: legacy.geminiApiKey || '',
    geminiModel: legacy.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL,
    availableGeminiModels: legacy.availableGeminiModels || [],
    googleClientId: legacy.googleClientId || builtinGoogleClientId,
  };
}

/**
 * 통합 API 설정을 저장하고 회계 설정 스토리지에도 즉시 미러링하여
 * 어느 모드에서 한 번만 등록해도 양쪽이 바로 사용하도록 동기화한다.
 */
export function saveUnifiedApiConfig(
  patch: Partial<UnifiedApiConfig>,
  options?: { skipFinanceMirror?: boolean }
): UnifiedApiConfig {
  const current = loadUnifiedApiConfig();
  const next: UnifiedApiConfig = {
    geminiApiKey:
      patch.geminiApiKey !== undefined
        ? sanitizeUnifiedApiKey(patch.geminiApiKey)
        : current.geminiApiKey,
    geminiModel:
      patch.geminiModel !== undefined
        ? patch.geminiModel.trim() || DEFAULT_UNIFIED_GEMINI_MODEL
        : current.geminiModel,
    availableGeminiModels:
      patch.availableGeminiModels !== undefined
        ? patch.availableGeminiModels
        : current.availableGeminiModels,
    googleClientId:
      patch.googleClientId !== undefined
        ? patch.googleClientId.trim()
        : current.googleClientId,
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(UNIFIED_API_CONFIG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota error
  }

  // 회계 설정 스토리지에 이미 객체가 있든 없든 최신 API 필드를 미러링
  if (!options?.skipFinanceMirror) {
    try {
      const rawFinance = localStorage.getItem(FINANCE_SETTINGS_STORAGE_KEY);
      if (rawFinance) {
        const parsed = JSON.parse(rawFinance) as Record<string, unknown>;
        const merged = {
          ...parsed,
          geminiApiKey: next.geminiApiKey,
          geminiModel: next.geminiModel,
          availableGeminiModels:
            next.availableGeminiModels.length > 0
              ? next.availableGeminiModels
              : parsed.availableGeminiModels,
          googleClientId: next.googleClientId,
        };
        localStorage.setItem(
          FINANCE_SETTINGS_STORAGE_KEY,
          JSON.stringify(merged)
        );
      }
    } catch {
      // ignore mirror error
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNIFIED_API_CONFIG_CHANGED_EVENT));
  }

  return next;
}

export function getEffectiveUnifiedGeminiKey(): string {
  return loadUnifiedApiConfig().geminiApiKey;
}

export function getEffectiveUnifiedGoogleClientId(): string {
  const cfg = loadUnifiedApiConfig();
  if (cfg.googleClientId) return cfg.googleClientId;
  return (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || ''
  );
}

/**
 * 통합 API 설정 변경을 실시간 구독하는 React 훅.
 */
export function useUnifiedApiConfig(): [
  UnifiedApiConfig,
  (patch: Partial<UnifiedApiConfig>) => UnifiedApiConfig,
] {
  const [config, setConfig] = useState<UnifiedApiConfig>(() =>
    loadUnifiedApiConfig()
  );

  useEffect(() => {
    const refresh = () => setConfig(loadUnifiedApiConfig());
    window.addEventListener(UNIFIED_API_CONFIG_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(UNIFIED_API_CONFIG_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const updateConfig = useCallback((patch: Partial<UnifiedApiConfig>) => {
    const next = saveUnifiedApiConfig(patch);
    setConfig(next);
    return next;
  }, []);

  return [config, updateConfig];
}
