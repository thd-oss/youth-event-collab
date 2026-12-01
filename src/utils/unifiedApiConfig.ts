/// <reference types="vite/client" />
import { useCallback, useEffect, useState } from 'react';

export interface UnifiedGeminiModelOption {
  id: string;
  displayName: string;
}

export type GoogleClientIdSource = 'override' | 'builtin' | 'none';

export interface UnifiedApiConfig {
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
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientIdOverride: string;
  googleClientIdBuiltinAnchor: string;
  updatedAt?: string;
}

interface LegacyStoredUnifiedApiConfig extends Partial<StoredUnifiedApiConfig> {
  googleClientId?: string;
}

export const BUILTIN_UNIFIED_GOOGLE_CLIENT_ID: string =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '';

export const UNIFIED_API_CONFIG_STORAGE_KEY = 'deungju_hub_unified_api_config_v1';
export const UNIFIED_API_CONFIG_CHANGED_EVENT = 'deungju-unified-api-config-changed';

const FINANCE_SETTINGS_STORAGE_KEY = 'deungju_hub_finance_settings_v3';
const SHARED_GOOGLE_SESSION_STORAGE_KEY = 'deungju_hub_shared_google_session_v1';
const LEGACY_FINANCE_GOOGLE_SESSION_STORAGE_KEY =
  'tds_youth_finance_google_session_v1';

const DEFAULT_UNIFIED_GEMINI_MODEL = 'gemini-3-flash-preview';

export function sanitizeUnifiedApiKey(raw: string): string {
  return (raw || '').replace(/[\s"'`]/g, '').trim();
}

/**
 * 사용자 지정 Google OAuth Client ID를 정규화한다.
 * 빈 값이거나 현재 배포 내장 ID(`BUILTIN_UNIFIED_GOOGLE_CLIENT_ID`)와 동일하면
 * 오버라이드를 저장하지 않도록 `''`를 반환한다.
 */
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
    // sessionStorage 접근 불가 환경 무시
  }
  try {
    localStorage.removeItem(SHARED_GOOGLE_SESSION_STORAGE_KEY);
    localStorage.removeItem(LEGACY_FINANCE_GOOGLE_SESSION_STORAGE_KEY);
  } catch {
    // localStorage 접근 불가 환경 무시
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
  geminiApiKey: string;
  geminiModel: string;
  availableGeminiModels: UnifiedGeminiModelOption[];
  googleClientId: string;
} {
  if (!rawObj) {
    return {
      geminiApiKey: '',
      geminiModel: '',
      availableGeminiModels: [],
      googleClientId: '',
    };
  }
  return {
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
    // 스토리지 예외 무시
  }
}

function writeStoredUnifiedConfig(stored: StoredUnifiedApiConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(UNIFIED_API_CONFIG_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // 스토리지 예외 무시
  }
}

function buildResolvedConfig(params: {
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
    geminiApiKey: params.geminiApiKey,
    geminiModel: params.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL,
    availableGeminiModels: params.availableGeminiModels,
    googleClientId: activeGoogleClientId,
    googleClientIdOverride: cleanOverride,
    googleClientIdSource: source,
    updatedAt: params.updatedAt,
  };
}

/**
 * 행사 협업(회의록 AI · Drive/Sheets)과 회계·결산(영수증 AI · Drive/Sheets)이
 * 단일 진실 원천(SSOT)으로 공유하는 통합 API 설정을 읽어온다.
 *
 * 배포 내장 OAuth(`BUILTIN_UNIFIED_GOOGLE_CLIENT_ID`)가 존재할 때:
 * - 구 unanchored 스키마 또는 이전 배포 앵커의 잔재 `googleClientId`를 자동 자가 치유(Self-Healing)해
 *   새 배포 내장 OAuth가 즉시 적용되도록 보장한다.
 */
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
      // 손상된 JSON 무시
    }
  }

  const geminiApiKey = parsedUnified
    ? sanitizeUnifiedApiKey(parsedUnified.geminiApiKey || '')
    : legacy.geminiApiKey;
  const geminiModel = parsedUnified
    ? (parsedUnified.geminiModel || '').trim() || DEFAULT_UNIFIED_GEMINI_MODEL
    : legacy.geminiModel || DEFAULT_UNIFIED_GEMINI_MODEL;
  const availableGeminiModels = parsedUnified
    ? Array.isArray(parsedUnified.availableGeminiModels)
      ? parsedUnified.availableGeminiModels
      : []
    : legacy.availableGeminiModels;
  const updatedAt = parsedUnified?.updatedAt;

  // 배포 내장 OAuth Client ID가 존재하는 환경: 앵커 기반 자가 치유(Self-Healing)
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
          geminiApiKey,
          geminiModel,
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

      // 구 googleClientId 필드가 잔존하거나 override가 정규화 대상이면 스키마를 깔끔하게 정리
      if (
        hasLegacyUnifiedField ||
        parsedUnified.googleClientIdOverride !== validOverride
      ) {
        writeStoredUnifiedConfig({
          geminiApiKey,
          geminiModel,
          availableGeminiModels,
          googleClientIdOverride: validOverride,
          googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
          updatedAt,
        });
      }

      // 회계 설정에 현재 앵커 SSOT와 불일치하는 구 OAuth Client ID가 남아 있으면 정리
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
        geminiApiKey,
        geminiModel,
        availableGeminiModels,
        googleClientIdOverride: validOverride,
        updatedAt,
      });
    }

    // unified 스토리지가 아직 없고 회계 설정에만 구 googleClientId가 남아 있던 경우 자동 치유
    if (legacy.googleClientId) {
      writeStoredUnifiedConfig({
        geminiApiKey,
        geminiModel,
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
      geminiApiKey,
      geminiModel,
      availableGeminiModels,
      googleClientIdOverride: '',
    });
  }

  // 배포 내장 OAuth가 없는 환경(env 없는 로컬 개발 등): 사용자 입력값/레거시 값 유지
  const localOverride = parsedUnified
    ? (
        parsedUnified.googleClientIdOverride ||
        parsedUnified.googleClientId ||
        ''
      ).trim()
    : legacy.googleClientId;

  return buildResolvedConfig({
    geminiApiKey,
    geminiModel,
    availableGeminiModels,
    googleClientIdOverride: localOverride,
    updatedAt,
  });
}

/**
 * 통합 API 설정을 저장하고 회계 설정 스토리지에도 즉시 미러링하여
 * 어느 모드에서 한 번만 등록해도 양쪽이 바로 사용하도록 동기화한다.
 * 배포 내장 OAuth ID는 localStorage에 복제하지 않고 사용자 오버라이드만 저장한다.
 */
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
    googleClientIdOverride: nextOverride,
    googleClientIdBuiltinAnchor: BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
    updatedAt: nextUpdatedAt,
  };

  writeStoredUnifiedConfig(nextStored);

  const nextResolved = buildResolvedConfig({
    geminiApiKey: nextStored.geminiApiKey,
    geminiModel: nextStored.geminiModel,
    availableGeminiModels: nextStored.availableGeminiModels,
    googleClientIdOverride: nextStored.googleClientIdOverride,
    updatedAt: nextStored.updatedAt,
  });

  // 실제 활성 OAuth Client ID가 변경된 경우 이전 프로젝트 토큰 캐시 정리
  if (
    current.googleClientId &&
    nextResolved.googleClientId !== current.googleClientId
  ) {
    clearCachedGoogleTokens();
  }

  // 회계 설정 스토리지에는 사용자 오버라이드만 미러링(배포 기본값 사용 시 '')
  if (!options?.skipFinanceMirror) {
    try {
      const rawFinance = readRawFinanceSettings();
      if (rawFinance) {
        const merged = {
          ...rawFinance,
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
      // 미러링 실패 무시
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNIFIED_API_CONFIG_CHANGED_EVENT));
  }

  return nextResolved;
}

/**
 * 사용자 지정 OAuth 오버라이드를 해제하고 배포 내장 OAuth 기본값으로 복원한다.
 */
export function resetGoogleClientIdToBuiltin(): UnifiedApiConfig {
  return saveUnifiedApiConfig({ googleClientIdOverride: '' });
}

export function getEffectiveUnifiedGeminiKey(): string {
  return loadUnifiedApiConfig().geminiApiKey;
}

export function getEffectiveUnifiedGoogleClientId(): string {
  return loadUnifiedApiConfig().googleClientId;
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
