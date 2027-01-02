/// <reference types="vite/client" />
import { useCallback, useEffect, useState } from 'react';
import { shouldEnforceMobilePwaGate } from './pwaInstallGate';

export interface UnifiedGeminiModelOption {
  id: string;
  displayName: string;
}

export type GoogleClientIdSource = 'override' | 'builtin' | 'none';

export interface UnifiedApiConfig {
  aiAccessCode: string;
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  /** 현재 실제 활성 OAuth Client ID (커스텀 오버라이드 우선, 없으면 배포 내장값) */
  googleClientId: string;
  /** 사용자가 명시적으로 지정한 커스텀 OAuth Client ID (내장값과 같거나 미지정 시 '') */
  googleClientIdOverride: string;
  /** 현재 활성 OAuth Client ID의 적용 출처 */
  googleClientIdSource: GoogleClientIdSource;
  updatedAt?: string;
}

interface StoredUnifiedApiConfig {
  aiAccessCode: string;
  geminiApiKey: string;
  geminiModel: string;
  geminiModelDefaultAnchor?: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientIdOverride: string;
  googleClientIdBuiltinAnchor: string;
  updatedAt?: string;
}

interface LegacyStoredUnifiedApiConfig extends Partial<StoredUnifiedApiConfig> {
  googleClientId?: string;
}

export const DEFAULT_UNIFIED_GEMINI_MODEL = 'gemini-helium';
const PREVIOUS_DEFAULT_GEMINI_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
]);
export const AI_ACCESS_CODE_QUERY_PARAM = 'code';

const LEGACY_GEMINI_MODEL_UPGRADE_MAP: Record<string, string> = {
  'gemini-4-helium': 'gemini-helium',
  'gemini-4.0-helium': 'gemini-helium',
  'gemini-4-argon': 'gemini-4-carbon',
  'gemini-flash-latest': 'gemini-helium',
  'gemini-flash-lite-latest': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash': 'gemini-helium',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-helium',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash': 'gemini-helium',
  'gemini-1.5-pro': 'gemini-helium',
  'gemini-2.5-pro': 'gemini-helium',
  'gemini-3-flash-preview': 'gemini-helium',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3.5-flash': 'gemini-helium',
  'gemini-3.7-flash': 'gemini-helium',
  'gemini-3-pro-preview': 'gemini-helium',
  'gemini-3.1-pro-preview': 'gemini-helium',
};

export function normalizeActiveGeminiModelId(raw?: string | null): string {
  const cleaned = (raw || '').replace(/^models\//, '').trim();
  if (!cleaned) return DEFAULT_UNIFIED_GEMINI_MODEL;
  const lower = cleaned.toLowerCase();
  return LEGACY_GEMINI_MODEL_UPGRADE_MAP[lower] || lower;
}

const VERCEL_PRODUCTION_ORIGIN = 'https://youth-event-collab.vercel.app';

export const BUILTIN_UNIFIED_GOOGLE_CLIENT_ID: string =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

function resolveAiApiBaseUrl(): string {
  const fromEnv = (import.meta.env.VITE_AI_API_BASE_URL as string | undefined)
    ?.trim()
    .replace(/\/+$/, '');
  if (fromEnv) return fromEnv;

  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('github.io')
  ) {
    return VERCEL_PRODUCTION_ORIGIN;
  }
  return '';
}

export const AI_API_BASE_URL: string = resolveAiApiBaseUrl();

export function resolveAiEndpoint(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${AI_API_BASE_URL}${normalizedPath}`;
}

export const UNIFIED_API_CONFIG_STORAGE_KEY = 'deungju_hub_unified_api_config_v1';
export const UNIFIED_API_CONFIG_CHANGED_EVENT = 'deungju-unified-api-config-changed';

const FINANCE_SETTINGS_STORAGE_KEY = 'deungju_hub_finance_settings_v3';
const SHARED_GOOGLE_SESSION_STORAGE_KEY = 'deungju_hub_shared_google_session_v1';
const LEGACY_FINANCE_GOOGLE_SESSION_STORAGE_KEY =
  'tds_youth_finance_google_session_v1';

export function sanitizeUnifiedApiKey(raw: string): string {
  return (raw || '').replace(/[\s"'`]/g, '').trim();
}

export function sanitizeAiAccessCode(raw?: string | null): string {
  return (raw || '').trim();
}

export function normalizeGoogleClientIdOverride(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (
    !trimmed ||
    (BUILTIN_UNIFIED_GOOGLE_CLIENT_ID &&
      trimmed === BUILTIN_UNIFIED_GOOGLE_CLIENT_ID)
  ) {
    return '';
  }
  return trimmed;
}

function clearCachedGoogleTokens(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SHARED_GOOGLE_SESSION_STORAGE_KEY);
    sessionStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(SHARED_GOOGLE_SESSION_STORAGE_KEY);
    localStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function readRawFinanceSettings(): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FINANCE_SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readLegacyFinanceApiFields(rawObj: Record<string, unknown> | null): {
  aiAccessCode: string;
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientId: string;
} {
  if (!rawObj) {
    return {
      aiAccessCode: '',
      geminiApiKey: '',
      geminiModel: '',
      availableGeminiModels: [],
      googleClientId: '',
    };
  }
  return {
    aiAccessCode:
      typeof rawObj.aiAccessCode === 'string'
        ? sanitizeAiAccessCode(rawObj.aiAccessCode)
        : '',
    geminiApiKey:
      typeof rawObj.geminiApiKey === 'string'
        ? sanitizeUnifiedApiKey(rawObj.geminiApiKey)
        : '',
    geminiModel:
      typeof rawObj.geminiModel === 'string' && rawObj.geminiModel.trim()
        ? rawObj.geminiModel.trim()
        : '',
    availableGeminiModels: Array.isArray(rawObj.availableGeminiModels)
      ? (rawObj.availableGeminiModels as UnifiedGeminiModelOption[])
      : [],
    googleClientId:
      typeof rawObj.googleClientId === 'string'
        ? rawObj.googleClientId.trim()
        : '',
  };
}

function writeFinanceGoogleClientIdOverride(
  rawFinance: Record<string, unknown> | null,
  overrideValue: string
): void {
  if (!rawFinance || typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      FINANCE_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        ...rawFinance,
        googleClientId: overrideValue,
      })
    );
  } catch {
    // ignore
  }
}

function writeStoredUnifiedConfig(stored: StoredUnifiedApiConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(UNIFIED_API_CONFIG_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // ignore
  }
}

function buildResolvedConfig(params: {
  aiAccessCode: string;
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientIdOverride: string;
  updatedAt?: string;
}): UnifiedApiConfig {
  const cleanOverride = normalizeGoogleClientIdOverride(
    params.googleClientIdOverride
  );
  const activeGoogleClientId = cleanOverride || BUILTIN_UNIFIED_GOOGLE_CLIENT_ID;
  const source: GoogleClientIdSource = cleanOverride
    ? 'override'
    : BUILTIN_UNIFIED_GOOGLE_CLIENT_ID
      ? 'builtin'
      : 'none';

  return {
    aiAccessCode: params.aiAccessCode,
    geminiApiKey: params.geminiApiKey,
    geminiModel: params.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL,
    availableGeminiModels: params.availableGeminiModels,
    googleClientId: activeGoogleClientId,
    googleClientIdOverride: cleanOverride,
    googleClientIdSource: source,
    updatedAt: params.updatedAt,
  };
}

export function loadUnifiedApiConfig(): UnifiedApiConfig {
  const rawFinance = readRawFinanceSettings();
  const legacy = readLegacyFinanceApiFields(rawFinance);

  let parsedUnified: LegacyStoredUnifiedApiConfig | null = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(UNIFIED_API_CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          parsedUnified = parsed as LegacyStoredUnifiedApiConfig;
        }
      }
    } catch {
      // ignore
    }
  }

  const aiAccessCode = parsedUnified
    ? sanitizeAiAccessCode(parsedUnified.aiAccessCode) || legacy.aiAccessCode
    : legacy.aiAccessCode;
  const geminiApiKey = parsedUnified
    ? sanitizeUnifiedApiKey(parsedUnified.geminiApiKey || '')
    : legacy.geminiApiKey;
  const rawNormalizedModel = normalizeActiveGeminiModelId(
    parsedUnified ? parsedUnified.geminiModel : legacy.geminiModel
  );
  const hasCurrentModelAnchor =
    parsedUnified?.geminiModelDefaultAnchor === DEFAULT_UNIFIED_GEMINI_MODEL;
  const shouldUpgradeStoredDefault =
    !hasCurrentModelAnchor &&
    PREVIOUS_DEFAULT_GEMINI_MODELS.has(rawNormalizedModel);
  const geminiModel = shouldUpgradeStoredDefault
    ? DEFAULT_UNIFIED_GEMINI_MODEL
    : rawNormalizedModel;
  const rawAvailableModels = parsedUnified
    ? Array.isArray(parsedUnified.availableGeminiModels)
      ? parsedUnified.availableGeminiModels
      : []
    : legacy.availableGeminiModels;
  const availableGeminiModels =
    shouldUpgradeStoredDefault &&
    !rawAvailableModels.some((m) => m.id === DEFAULT_UNIFIED_GEMINI_MODEL)
      ? []
      : rawAvailableModels;
  const updatedAt = parsedUnified?.updatedAt;

  if (shouldUpgradeStoredDefault && rawFinance && typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        FINANCE_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          ...rawFinance,
          geminiModel,
          availableGeminiModels,
        })
      );
    } catch {
      // ignore
    }
  }

  if (BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) {
    if (parsedUnified) {
      const isAnchoredToCurrentBuiltin =
        parsedUnified.googleClientIdBuiltinAnchor ===
        BUILTIN_UNIFIED_GOOGLE_CLIENT_ID;
      const hasLegacyUnifiedField =
        typeof parsedUnified.googleClientId === 'string' &&
        parsedUnified.googleClientId.trim().length > 0;

      if (!isAnchoredToCurrentBuiltin) {
        const prevUnifiedId = (
          parsedUnified.googleClientIdOverride ||
          parsedUnified.googleClientId ||
          ''
        ).trim();
        const prevLegacyFinanceId = legacy.googleClientId;

        writeStoredUnifiedConfig({
          aiAccessCode,
          geminiApiKey,
          geminiModel,
          geminiModelDefaultAnchor: DEFAULT_UNIFIED_GEMINI_MODEL,
          availableGeminiModels,
          googleClientIdOverride: '',
          googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
          updatedAt: updatedAt || new Date().toISOString(),
        });

        if (prevLegacyFinanceId) {
          writeFinanceGoogleClientIdOverride(rawFinance, '');
        }

        const evictedDifferentId =
          (Boolean(prevUnifiedId) &&
            prevUnifiedId !== BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) ||
          (Boolean(prevLegacyFinanceId) &&
            prevLegacyFinanceId !== BUILTIN_UNIFIED_GOOGLE_CLIENT_ID);

        if (evictedDifferentId) {
          clearCachedGoogleTokens();
        }

        return buildResolvedConfig({
          aiAccessCode,
          geminiApiKey,
          geminiModel,
          availableGeminiModels,
          googleClientIdOverride: '',
          updatedAt,
        });
      }

      const validOverride = normalizeGoogleClientIdOverride(
        parsedUnified.googleClientIdOverride
      );

      if (
        shouldUpgradeStoredDefault ||
        !hasCurrentModelAnchor ||
        hasLegacyUnifiedField ||
        parsedUnified.googleClientIdOverride !== validOverride
      ) {
        writeStoredUnifiedConfig({
          aiAccessCode,
          geminiApiKey,
          geminiModel,
          geminiModelDefaultAnchor: DEFAULT_UNIFIED_GEMINI_MODEL,
          availableGeminiModels,
          googleClientIdOverride: validOverride,
          googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
          updatedAt,
        });
      }

      if (legacy.googleClientId && legacy.googleClientId !== validOverride) {
        writeFinanceGoogleClientIdOverride(rawFinance, validOverride);
        if (
          legacy.googleClientId !== BUILTIN_UNIFIED_GOOGLE_CLIENT_ID &&
          !validOverride
        ) {
          clearCachedGoogleTokens();
        }
      }

      return buildResolvedConfig({
        aiAccessCode,
        geminiApiKey,
        geminiModel,
        availableGeminiModels,
        googleClientIdOverride: validOverride,
        updatedAt,
      });
    }

    if (legacy.googleClientId) {
      writeStoredUnifiedConfig({
        aiAccessCode,
        geminiApiKey,
        geminiModel,
        geminiModelDefaultAnchor: DEFAULT_UNIFIED_GEMINI_MODEL,
        availableGeminiModels,
        googleClientIdOverride: '',
        googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
        updatedAt: new Date().toISOString(),
      });
      writeFinanceGoogleClientIdOverride(rawFinance, '');
      if (legacy.googleClientId !== BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) {
        clearCachedGoogleTokens();
      }
    }

    return buildResolvedConfig({
      aiAccessCode,
      geminiApiKey,
      geminiModel,
      availableGeminiModels,
      googleClientIdOverride: '',
    });
  }

  const localOverride = parsedUnified
    ? (
        parsedUnified.googleClientIdOverride ||
        parsedUnified.googleClientId ||
        ''
      ).trim()
    : legacy.googleClientId;

  if (parsedUnified && (shouldUpgradeStoredDefault || !hasCurrentModelAnchor)) {
    writeStoredUnifiedConfig({
      aiAccessCode,
      geminiApiKey,
      geminiModel,
      geminiModelDefaultAnchor: DEFAULT_UNIFIED_GEMINI_MODEL,
      availableGeminiModels,
      googleClientIdOverride: localOverride,
      googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
      updatedAt,
    });
  }

  return buildResolvedConfig({
    aiAccessCode,
    geminiApiKey,
    geminiModel,
    availableGeminiModels,
    googleClientIdOverride: localOverride,
    updatedAt,
  });
}

export function saveUnifiedApiConfig(
  patch: Partial<UnifiedApiConfig>,
  options?: { skipFinanceMirror?: boolean }
): UnifiedApiConfig {
  const current = loadUnifiedApiConfig();

  const rawOverrideInput =
    patch.googleClientIdOverride !== undefined
      ? patch.googleClientIdOverride
      : patch.googleClientId !== undefined
        ? patch.googleClientId
        : current.googleClientIdOverride;

  const nextOverride = normalizeGoogleClientIdOverride(rawOverrideInput);
  const nextUpdatedAt = new Date().toISOString();

  const nextStored: StoredUnifiedApiConfig = {
    aiAccessCode:
      patch.aiAccessCode !== undefined
        ? sanitizeAiAccessCode(patch.aiAccessCode)
        : current.aiAccessCode,
    geminiApiKey:
      patch.geminiApiKey !== undefined
        ? sanitizeUnifiedApiKey(patch.geminiApiKey)
        : current.geminiApiKey,
    geminiModel:
      patch.geminiModel !== undefined
        ? normalizeActiveGeminiModelId(patch.geminiModel)
        : current.geminiModel,
    geminiModelDefaultAnchor: DEFAULT_UNIFIED_GEMINI_MODEL,
    availableGeminiModels:
      patch.availableGeminiModels !== undefined
        ? patch.availableGeminiModels
        : current.availableGeminiModels,
    googleClientIdOverride: nextOverride,
    googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
    updatedAt: nextUpdatedAt,
  };

  writeStoredUnifiedConfig(nextStored);

  const nextResolved = buildResolvedConfig({
    aiAccessCode: nextStored.aiAccessCode,
    geminiApiKey: nextStored.geminiApiKey,
    geminiModel: nextStored.geminiModel,
    availableGeminiModels: nextStored.availableGeminiModels,
    googleClientIdOverride: nextStored.googleClientIdOverride,
    updatedAt: nextStored.updatedAt,
  });

  if (
    current.googleClientId &&
    nextResolved.googleClientId !== current.googleClientId
  ) {
    clearCachedGoogleTokens();
  }

  if (!options?.skipFinanceMirror) {
    try {
      const rawFinance = readRawFinanceSettings();
      if (rawFinance) {
        const merged = {
          ...rawFinance,
          aiAccessCode: nextStored.aiAccessCode,
          geminiApiKey: nextStored.geminiApiKey,
          geminiModel: nextStored.geminiModel,
          availableGeminiModels:
            nextStored.availableGeminiModels.length > 0
              ? nextStored.availableGeminiModels
              : rawFinance.availableGeminiModels,
          googleClientId: nextStored.googleClientIdOverride,
        };
        localStorage.setItem(
          FINANCE_SETTINGS_STORAGE_KEY,
          JSON.stringify(merged)
        );
      }
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNIFIED_API_CONFIG_CHANGED_EVENT));
  }

  return nextResolved;
}

export function resetGoogleClientIdToBuiltin(): UnifiedApiConfig {
  return saveUnifiedApiConfig({ googleClientIdOverride: '' });
}

export function getEffectiveAiAccessCode(): string {
  return loadUnifiedApiConfig().aiAccessCode;
}

export function getEffectiveUnifiedGeminiKey(): string {
  return loadUnifiedApiConfig().geminiApiKey;
}

export function getEffectiveUnifiedGoogleClientId(): string {
  return loadUnifiedApiConfig().googleClientId;
}

/**
 * URL 쿼리(`?code=DJYOUTH2027`)에서 부서 공용 AI 접근 코드를 감지하면
 * 통합 설정에 자동 저장하고 주소창에서 `code` 파라미터만 깔끔하게 제거한다.
 */
export function captureAiAccessCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const codeParam = sanitizeAiAccessCode(
      params.get(AI_ACCESS_CODE_QUERY_PARAM)
    );
    if (codeParam) {
      saveUnifiedApiConfig({ aiAccessCode: codeParam });
      // 모바일/태블릿 비-웹앱 상태에서는 홈 화면 추가·외부 브라우저 이동 시 code가 유지되도록 주소창을 보존한다.
      if (!shouldEnforceMobilePwaGate()) {
        params.delete(AI_ACCESS_CODE_QUERY_PARAM);
        const nextQuery = params.toString();
        const cleanUrl = `${window.location.pathname}${
          nextQuery ? `?${nextQuery}` : ''
        }${window.location.hash}`;
        window.history.replaceState(window.history.state, document.title, cleanUrl);
      }
      return codeParam;
    }
  } catch {
    // ignore
  }
  return null;
}

export function buildAiAccessShareUrl(explicitCode?: string): string {
  const code = sanitizeAiAccessCode(explicitCode ?? getEffectiveAiAccessCode());
  if (typeof window === 'undefined') {
    return code ? `?${AI_ACCESS_CODE_QUERY_PARAM}=${encodeURIComponent(code)}` : '';
  }
  const params = new URLSearchParams(window.location.search);
  if (code) {
    params.set(AI_ACCESS_CODE_QUERY_PARAM, code);
  } else {
    params.delete(AI_ACCESS_CODE_QUERY_PARAM);
  }
  const qs = params.toString();
  return `${window.location.origin}${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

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
