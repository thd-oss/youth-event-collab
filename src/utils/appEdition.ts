/// <reference types="vite/client" />
import {
  AI_ACCESS_CODE_QUERY_PARAM,
  getEffectiveAiAccessCode,
} from './unifiedApiConfig';

export type AppEdition = 'production' | 'demo';

export const WORKSPACE_FOLDER_ID_STORAGE_KEY = 'deungju_hub_workspace_folder_id_v1';
export const FINANCE_VAULT_FOLDER_ID_STORAGE_KEY =
  'deungju_hub_finance_vault_folder_id_v1';
export const WORKSPACE_FOLDER_QUERY_PARAM = 'folder';
export const DEFAULT_WORKSPACE_ROOT_FOLDER_NAME = '등주교회 청년부 행사 허브';
export const DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME =
  '등주교회 청년부 회계 (재정전용)';

const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,}$/;
const DRIVE_FOLDER_URL_PATTERNS: readonly RegExp[] = [
  /\/drive(?:\/u\/\d+)?\/folders\/([a-zA-Z0-9_-]{15,})/,
  /[?&]folder=([a-zA-Z0-9_-]{15,})/,
  /[?&]id=([a-zA-Z0-9_-]{15,})/,
];

function resolveAppEdition(): AppEdition {
  const raw = (import.meta.env.VITE_APP_EDITION as string | undefined)
    ?.trim()
    .toLowerCase();
  return raw === 'production' ? 'production' : 'demo';
}

export const APP_EDITION: AppEdition = resolveAppEdition();
export const IS_PRODUCTION_EDITION: boolean = APP_EDITION === 'production';
export const IS_DEMO_EDITION: boolean = !IS_PRODUCTION_EDITION;

/**
 * 구글 드라이브 폴더 URL, 앱 공유 URL(?folder=...), 또는 순수 폴더 ID에서
 * 유효한 Google Drive Folder ID를 추출한다.
 */
export function extractWorkspaceFolderIdFromUrl(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  if (DRIVE_FOLDER_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }

  for (const pattern of DRIVE_FOLDER_URL_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

export function getStoredWorkspaceFolderId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(WORKSPACE_FOLDER_ID_STORAGE_KEY);
    if (!raw) return null;
    const trimmed = raw.trim();
    return DRIVE_FOLDER_ID_PATTERN.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

export function setStoredWorkspaceFolderId(folderId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = folderId ? extractWorkspaceFolderIdFromUrl(folderId) : null;
    if (normalized) {
      localStorage.setItem(WORKSPACE_FOLDER_ID_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(WORKSPACE_FOLDER_ID_STORAGE_KEY);
    }
  } catch {
    // private mode 등 스토리지 예외 무시
  }
}

export function getStoredFinanceVaultFolderId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(FINANCE_VAULT_FOLDER_ID_STORAGE_KEY);
    if (!raw) return null;
    const trimmed = raw.trim();
    return DRIVE_FOLDER_ID_PATTERN.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

export function setStoredFinanceVaultFolderId(folderId: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = folderId ? extractWorkspaceFolderIdFromUrl(folderId) : null;
    if (normalized) {
      localStorage.setItem(FINANCE_VAULT_FOLDER_ID_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(FINANCE_VAULT_FOLDER_ID_STORAGE_KEY);
    }
  } catch {
    // private mode 등 스토리지 예외 무시
  }
}

/**
 * 현재 URL 쿼리(?folder=<id>)에 공유 워크스페이스 폴더 ID가 있으면
 * localStorage에 영구 저장하고 반환한다. 없으면 기존 저장 값을 반환한다.
 */
export function captureWorkspaceFolderIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramValue = params.get(WORKSPACE_FOLDER_QUERY_PARAM);
    if (paramValue) {
      const extracted = extractWorkspaceFolderIdFromUrl(paramValue);
      if (extracted) {
        setStoredWorkspaceFolderId(extracted);
        return extracted;
      }
    }
  } catch {
    // URL 파싱 실패 시 저장소 폴백
  }
  return getStoredWorkspaceFolderId();
}

/**
 * 팀원에게 공유할 때 공용 Drive 폴더 ID(및 설정된 경우 부서 AI 접근 코드)가
 * 자동 바인딩되는 앱 접속 링크를 생성한다.
 */
export function buildWorkspaceShareUrl(folderId: string): string {
  const normalized = extractWorkspaceFolderIdFromUrl(folderId) || folderId.trim();
  const params = new URLSearchParams();
  params.set(WORKSPACE_FOLDER_QUERY_PARAM, normalized);
  const accessCode = getEffectiveAiAccessCode();
  if (accessCode) {
    params.set(AI_ACCESS_CODE_QUERY_PARAM, accessCode);
  }
  const query = `?${params.toString()}`;
  if (typeof window === 'undefined') {
    return query;
  }
  return `${window.location.origin}${window.location.pathname}${query}`;
}

/**
 * Zero-Share BFF 모드용 깨끗한 앱 초대 링크를 생성한다.
 * 비공유 루트 폴더 ID(?folder=)를 노출하지 않고, 부서 AI 접근 코드가 설정된 경우에만 ?code=를 부착한다.
 */
export function buildAppInviteUrl(): string {
  const params = new URLSearchParams();
  const accessCode = getEffectiveAiAccessCode();
  if (accessCode) {
    params.set(AI_ACCESS_CODE_QUERY_PARAM, accessCode);
  }
  const query = params.toString() ? `?${params.toString()}` : '';
  if (typeof window === 'undefined') {
    return query || '/';
  }
  return `${window.location.origin}${window.location.pathname}${query}`;
}
