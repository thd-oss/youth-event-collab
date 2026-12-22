import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Pin,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  AppSettings,
  DEFAULT_GEMINI_MODEL,
  GeminiModelOption,
} from '../types/finance';
import { GAS_CODE_TEMPLATE } from '../utils/gasCodeTemplate';
import {
  BUILTIN_GOOGLE_CLIENT_ID,
  GoogleSession,
  GoogleWorkspaceInfo,
} from '../utils/googleDirectSync';
import {
  buildAiAccessShareUrl,
  BUILTIN_UNIFIED_GOOGLE_CLIENT_ID,
  normalizeGoogleClientIdOverride,
  resetGoogleClientIdToBuiltin,
  sanitizeAiAccessCode,
  useUnifiedApiConfig,
} from '../../utils/unifiedApiConfig';
import { IS_PRODUCTION_EDITION } from '../../utils/appEdition';
import { formatNumber } from '../utils/koreanCurrency';
import {
  FALLBACK_GEMINI_MODELS,
  fetchAvailableGeminiModels,
  sanitizeGeminiApiKey,
  ServerAiStatusResult,
  testGeminiConnection,
  verifyServerAccessCode,
} from '../utils/receiptAiAnalyzer';
import type { FinanceWorkspaceDefaults } from '../useFinanceBridge';
import { TdsDialog } from './TdsDialog';

export type SettingsTabType = 'connection' | 'gemini' | 'backup';

interface DataSummaryInfo {
  transactionCount: number;
  mokjangCount: number;
  annualBudgetCount: number;
  retreatBudgetCount: number;
  claimDocumentCount?: number;
}

interface SyncSettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTabType;
  activeFiscalYear?: number;
  availableFiscalYears?: number[];
  onSwitchFiscalYear?: (year: number) => void;
  onOpenNewFiscalYear?: () => void;
  settings: AppSettings;
  workspaceDefaults?: FinanceWorkspaceDefaults;
  googleSession: GoogleSession | null;
  financeRootFolderUrl?: string;
  vaultStatus?: 'ready' | 'needs_setup' | 'no_access';
  vaultMessage?: string | null;
  lastSyncError?: string | null;
  onRetryVaultCheck?: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onGoogleSignIn: (clientId: string) => Promise<{
    session: GoogleSession;
    workspace: GoogleWorkspaceInfo;
    autoBackedUp: boolean;
    autoHydrated?: boolean;
    conflictPending?: boolean;
  }>;
  onGooglePushAll: () => Promise<void>;
  onGooglePullAll: () => Promise<{
    transactionCount: number;
    mokjangCount: number;
    annualBudgetCount: number;
    retreatBudgetCount: number;
  }>;
  onGoogleSignOut: (disconnectSheet?: boolean) => void;
  onPullFromGas: (url: string) => Promise<void>;
  onPushAllToGas: (url: string) => Promise<void>;
  onExportCsv: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => Promise<{ ok: boolean; message: string }>;
  onResetAllData: (initialCarryover: number, keepConnections: boolean) => void;
  onResetSampleData: () => void;
  dataSummary: DataSummaryInfo;
}

interface FeedbackBannerState {
  tone: 'info' | 'success' | 'error';
  message: string;
}

export const SyncSettingsModal: React.FC<SyncSettingsModalProps> = ({
  open,
  onClose,
  initialTab = 'connection',
  activeFiscalYear = 2026,
  availableFiscalYears = [2026],
  onSwitchFiscalYear,
  onOpenNewFiscalYear,
  settings,
  workspaceDefaults,
  googleSession,
  financeRootFolderUrl,
  vaultStatus = 'ready',
  vaultMessage = null,
  lastSyncError = null,
  onRetryVaultCheck,
  onSaveSettings,
  onGoogleSignIn,
  onGooglePushAll,
  onGooglePullAll,
  onGoogleSignOut,
  onPullFromGas,
  onPushAllToGas,
  onExportCsv,
  onExportJson,
  onImportJson,
  onResetAllData,
  onResetSampleData,
  dataSummary,
}) => {
  const wasOpenRef = useRef<boolean>(false);
  const [unifiedApiConfig] = useUnifiedApiConfig();

  const [activeTab, setActiveTab] = useState<SettingsTabType>(initialTab);
  const [clientIdInput, setClientIdInput] = useState<string>(
    unifiedApiConfig.googleClientIdOverride
  );
  const [showLegacyGas, setShowLegacyGas] = useState<boolean>(false);
  const [showAdvancedFileBackup, setShowAdvancedFileBackup] =
    useState<boolean>(false);
  const [copiedOrigin, setCopiedOrigin] = useState<boolean>(false);
  const [copiedDeviceLink, setCopiedDeviceLink] = useState<boolean>(false);
  const [copiedAiShareLink, setCopiedAiShareLink] = useState<boolean>(false);

  const [accessCodeInput, setAccessCodeInput] = useState<string>(
    settings.aiAccessCode || unifiedApiConfig.aiAccessCode || ''
  );
  const [serverAiStatus, setServerAiStatus] =
    useState<ServerAiStatusResult | null>(null);
  const [isVerifyingCode, setIsVerifyingCode] = useState<boolean>(false);

  const [geminiKeyInput, setGeminiKeyInput] = useState<string>(
    settings.geminiApiKey || ''
  );
  const [geminiModelInput, setGeminiModelInput] = useState<string>(
    settings.geminiModel || DEFAULT_GEMINI_MODEL
  );
  const [availableModels, setAvailableModels] = useState<GeminiModelOption[]>(
    () =>
      settings.availableGeminiModels &&
      settings.availableGeminiModels.length > 0
        ? settings.availableGeminiModels
        : FALLBACK_GEMINI_MODELS
  );
  const [hasFetchedLiveModels, setHasFetchedLiveModels] = useState<boolean>(
    () =>
      Boolean(
        settings.availableGeminiModels &&
          settings.availableGeminiModels.length > 0
      )
  );
  const [showApiKey, setShowApiKey] = useState<boolean>(false);

  const [urlInput, setUrlInput] = useState<string>(settings.gasWebAppUrl);
  const [deptInput, setDeptInput] = useState<string>(settings.departmentName);
  const [authorInput, setAuthorInput] = useState<string>(settings.authorName);

  const [carryoverStr, setCarryoverStr] = useState<string>('');
  const [keepConnectionsOnReset, setKeepConnectionsOnReset] =
    useState<boolean>(true);
  const [confirmResetStep, setConfirmResetStep] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<FeedbackBannerState | null>(null);
  const [isFetchingModels, setIsFetchingModels] = useState<boolean>(false);
  const [isTestingModel, setIsTestingModel] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);

  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setActiveTab(initialTab);
      setClientIdInput(unifiedApiConfig.googleClientIdOverride);
      const effectiveCode =
        settings.aiAccessCode || unifiedApiConfig.aiAccessCode || '';
      setAccessCodeInput(effectiveCode);
      setGeminiKeyInput(settings.geminiApiKey || '');
      setGeminiModelInput(settings.geminiModel || DEFAULT_GEMINI_MODEL);
      void verifyServerAccessCode(effectiveCode).then((st) =>
        setServerAiStatus(st)
      );
      if (
        settings.availableGeminiModels &&
        settings.availableGeminiModels.length > 0
      ) {
        setAvailableModels(settings.availableGeminiModels);
        setHasFetchedLiveModels(true);
      } else {
        setAvailableModels(FALLBACK_GEMINI_MODELS);
        setHasFetchedLiveModels(false);
      }
      setUrlInput(settings.gasWebAppUrl || '');
      setDeptInput(
        settings.departmentName || workspaceDefaults?.departmentName || '청년부'
      );
      setAuthorInput(
        settings.authorName || workspaceDefaults?.authorName || ''
      );
      setConfirmResetStep(false);
      setCopiedDeviceLink(false);
      setCopiedAiShareLink(false);
      setFeedback(null);
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [
    open,
    initialTab,
    settings,
    unifiedApiConfig.googleClientIdOverride,
    unifiedApiConfig.aiAccessCode,
  ]);

  const parseDigits = (raw: string): number => {
    const digits = raw.replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  };

  const currentOrigin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://thd-oss.github.io';

  const handleCopyText = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    onDone();
  };

  // =========================================================================
  // Google OAuth 원클릭 로그인 & 시트 자동 생성/백업/복원
  // =========================================================================
  const handleClickGoogleSignIn = async () => {
    const targetClientId =
      normalizeGoogleClientIdOverride(clientIdInput) ||
      unifiedApiConfig.googleClientId ||
      BUILTIN_GOOGLE_CLIENT_ID;
    if (!targetClientId) {
      setFeedback({
        tone: 'error',
        message: 'Google OAuth 클라이언트 ID를 먼저 입력해 주세요.',
      });
      return;
    }

    setIsBusy(true);
    setFeedback({
      tone: 'info',
      message: 'Google 연결 중...',
    });
    try {
      const res = await onGoogleSignIn(targetClientId);
      if (res.conflictPending) {
        onClose();
      } else if (res.autoHydrated) {
        setFeedback({
          tone: 'success',
          message: `${res.session.email} 연결 · 데이터 불러옴`,
        });
      } else if (res.autoBackedUp) {
        setFeedback({
          tone: 'success',
          message: `${res.session.email} 연결 · 백업 완료`,
        });
      } else {
        setFeedback({
          tone: 'success',
          message: `${res.session.email} 연결 완료`,
        });
      }
    } catch (e) {
      setFeedback({
        tone: 'error',
        message:
          e instanceof Error
            ? e.message
            : '구글 로그인 중 오류가 발생했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleClickGooglePush = async () => {
    setIsBusy(true);
    setFeedback({
      tone: 'info',
      message: '백업 중...',
    });
    try {
      await onGooglePushAll();
      setFeedback({
        tone: 'success',
        message: '백업 완료',
      });
    } catch (e) {
      setFeedback({
        tone: 'error',
        message:
          e instanceof Error ? e.message : '구글 시트 백업 중 오류가 발생했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleClickGooglePull = async () => {
    setIsBusy(true);
    setFeedback({
      tone: 'info',
      message: '불러오는 중...',
    });
    try {
      const counts = await onGooglePullAll();
      setFeedback({
        tone: 'success',
        message: `시트 복원 완료 · 장부 ${counts.transactionCount}건, 목장 ${counts.mokjangCount}개, 연간예산 ${counts.annualBudgetCount}건, 청구서 ${counts.retreatBudgetCount}건`,
      });
    } catch (e) {
      setFeedback({
        tone: 'error',
        message:
          e instanceof Error
            ? e.message
            : '구글 시트 불러오기 중 오류가 발생했습니다.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  // =========================================================================
  // 청년부 공용 AI 접근 코드 확인 · 저장 및 개인 키 고정
  // =========================================================================
  const handleVerifyAndSaveAccessCode = async () => {
    const cleanCode = sanitizeAiAccessCode(accessCodeInput);
    setIsVerifyingCode(true);
    setFeedback({
      tone: 'info',
      message: '접근 코드 확인 중...',
    });

    const status = await verifyServerAccessCode(cleanCode);
    setIsVerifyingCode(false);
    setServerAiStatus(status);

    if (status.available && status.configured && status.authorized) {
      onSaveSettings({
        ...settings,
        aiAccessCode: cleanCode,
      });
      setFeedback({
        tone: 'success',
        message: status.message,
      });
    } else {
      if (!status.available || !status.configured) {
        if (cleanCode) {
          onSaveSettings({
            ...settings,
            aiAccessCode: cleanCode,
          });
        }
      }
      setFeedback({
        tone: 'error',
        message: status.message,
      });
    }
  };

  const handleCopyAiShareLink = async () => {
    const cleanCode = sanitizeAiAccessCode(
      accessCodeInput || settings.aiAccessCode
    );
    if (!cleanCode) {
      setFeedback({
        tone: 'error',
        message: '먼저 부서 접근 코드를 입력해 주세요.',
      });
      return;
    }
    onSaveSettings({
      ...settings,
      aiAccessCode: cleanCode,
    });
    const shareUrl = buildAiAccessShareUrl(cleanCode);
    await handleCopyText(shareUrl, () => {
      setCopiedAiShareLink(true);
      setTimeout(() => setCopiedAiShareLink(false), 2000);
      setFeedback({
        tone: 'success',
        message: '공유 링크를 복사했습니다.',
      });
    });
  };

  const handleFetchAvailableModels = async () => {
    const cleanKey = sanitizeGeminiApiKey(geminiKeyInput);
    if (!cleanKey) {
      setFeedback({
        tone: 'error',
        message: '먼저 Gemini API 키(AIzaSy...)를 입력해 주세요.',
      });
      return;
    }

    setIsFetchingModels(true);
    setFeedback({
      tone: 'info',
      message: '모델 목록 불러오는 중...',
    });

    const result = await fetchAvailableGeminiModels(cleanKey);
    setIsFetchingModels(false);

    if (!result.ok) {
      setFeedback({ tone: 'error', message: result.message });
      return;
    }

    setGeminiKeyInput(cleanKey);
    setAvailableModels(result.models);
    setHasFetchedLiveModels(true);

    const stillExists = result.models.some((m) => m.id === geminiModelInput);
    const nextSelectedModel = stillExists
      ? geminiModelInput
      : result.recommendedModelId || result.models[0].id;

    setGeminiModelInput(nextSelectedModel);

    onSaveSettings({
      ...settings,
      geminiApiKey: cleanKey,
      geminiModel: nextSelectedModel,
      availableGeminiModels: result.models,
    });

    setFeedback({
      tone: 'success',
      message: `${result.message} (자동 선택: ${nextSelectedModel})`,
    });
  };

  const handleVerifyAndPinModel = async () => {
    const cleanKey = sanitizeGeminiApiKey(geminiKeyInput);
    if (!cleanKey) {
      onSaveSettings({ ...settings, geminiApiKey: '' });
      setFeedback({ tone: 'info', message: 'Gemini API 키가 해제되었습니다.' });
      return;
    }

    setIsTestingModel(true);
    let currentModels = availableModels;
    let targetModel = geminiModelInput;

    if (!hasFetchedLiveModels) {
      setFeedback({
        tone: 'info',
        message: '모델 목록 조회 중...',
      });
      const listRes = await fetchAvailableGeminiModels(cleanKey);
      if (!listRes.ok) {
        setIsTestingModel(false);
        setFeedback({ tone: 'error', message: listRes.message });
        return;
      }
      currentModels = listRes.models;
      setAvailableModels(currentModels);
      setHasFetchedLiveModels(true);

      const existsInLive = currentModels.some((m) => m.id === targetModel);
      if (!existsInLive) {
        targetModel = listRes.recommendedModelId || currentModels[0].id;
        setGeminiModelInput(targetModel);
      }
    }

    setFeedback({
      tone: 'info',
      message: `${targetModel} 연결 확인 중...`,
    });

    const verifyResult = await testGeminiConnection(cleanKey, targetModel);
    setIsTestingModel(false);

    if (verifyResult.ok) {
      setGeminiKeyInput(cleanKey);
      setGeminiModelInput(verifyResult.verifiedModel);
      onSaveSettings({
        ...settings,
        geminiApiKey: cleanKey,
        geminiModel: verifyResult.verifiedModel,
        availableGeminiModels: currentModels,
      });
      setFeedback({ tone: 'success', message: verifyResult.message });
    } else {
      setFeedback({ tone: 'error', message: verifyResult.message });
    }
  };

  const handleSaveBasic = () => {
    const normalizedOverride = normalizeGoogleClientIdOverride(clientIdInput);
    const restoredBuiltin =
      !normalizedOverride &&
      Boolean(BUILTIN_UNIFIED_GOOGLE_CLIENT_ID) &&
      unifiedApiConfig.googleClientIdSource === 'override';

    setClientIdInput(normalizedOverride);
    onSaveSettings({
      ...settings,
      googleClientId: normalizedOverride,
      gasWebAppUrl: urlInput.trim(),
      departmentName:
        deptInput.trim() ||
        workspaceDefaults?.departmentName ||
        settings.departmentName ||
        '청년부',
      authorName:
        authorInput.trim() ||
        workspaceDefaults?.authorName ||
        settings.authorName ||
        '',
    });
    setFeedback({
      tone: 'success',
      message: restoredBuiltin ? '기본 OAuth 복원 및 저장 완료' : '저장되었습니다.',
    });
  };

  const handleRestoreBuiltinOAuth = () => {
    resetGoogleClientIdToBuiltin();
    setClientIdInput('');
    onSaveSettings({
      ...settings,
      googleClientId: '',
    });
    setFeedback({
      tone: 'success',
      message: '기본 OAuth로 복원했습니다.',
    });
  };

  const handleLegacyGasPush = async () => {
    if (!urlInput.trim()) {
      setFeedback({
        tone: 'error',
        message: 'Google Apps Script 웹 앱 URL을 입력해 주세요.',
      });
      return;
    }
    setIsBusy(true);
    setFeedback({ tone: 'info', message: 'Apps Script로 업로드하는 중...' });
    try {
      onSaveSettings({
        ...settings,
        gasWebAppUrl: urlInput.trim(),
        departmentName:
          deptInput.trim() ||
          workspaceDefaults?.departmentName ||
          settings.departmentName ||
          '청년부',
        authorName:
          authorInput.trim() ||
          workspaceDefaults?.authorName ||
          settings.authorName ||
          '',
      });
      await onPushAllToGas(urlInput.trim());
      setFeedback({ tone: 'success', message: '업로드가 완료되었습니다.' });
    } catch (e) {
      setFeedback({
        tone: 'error',
        message: `업로드 실패: ${
          e instanceof Error ? e.message : 'URL을 확인하세요.'
        }`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleLegacyGasPull = async () => {
    if (!urlInput.trim()) {
      setFeedback({
        tone: 'error',
        message: 'Google Apps Script 웹 앱 URL을 입력해 주세요.',
      });
      return;
    }
    setIsBusy(true);
    setFeedback({ tone: 'info', message: 'Apps Script에서 불러오는 중...' });
    try {
      onSaveSettings({ ...settings, gasWebAppUrl: urlInput.trim() });
      await onPullFromGas(urlInput.trim());
      setFeedback({ tone: 'success', message: '데이터를 불러왔습니다.' });
    } catch (e) {
      setFeedback({
        tone: 'error',
        message: `불러오기 실패: ${
          e instanceof Error ? e.message : 'URL을 확인하세요.'
        }`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const isPinnedModel =
    Boolean(settings.geminiApiKey?.trim()) &&
    settings.geminiModel === geminiModelInput;

  const hasLinkedSheet = Boolean(settings.googleSpreadsheetUrl);
  const activeClientIdOverride = normalizeGoogleClientIdOverride(clientIdInput);
  const effectiveClientId =
    activeClientIdOverride ||
    unifiedApiConfig.googleClientId ||
    BUILTIN_GOOGLE_CLIENT_ID;
  const hasBuiltinOAuth = Boolean(BUILTIN_UNIFIED_GOOGLE_CLIENT_ID);
  const isCustomOAuthOverride =
    unifiedApiConfig.googleClientIdSource === 'override';
  const showOAuthStatusHeader =
    unifiedApiConfig.googleClientIdSource !== 'builtin';
  const oauthSourceLabel = isCustomOAuthOverride
    ? '사용자 지정 OAuth'
    : 'OAuth 미등록';
  const currentPathname =
    typeof window !== 'undefined' && window.location.pathname
      ? window.location.pathname
      : '/';
  const multiDeviceShareUrl = effectiveClientId
    ? activeClientIdOverride || !BUILTIN_GOOGLE_CLIENT_ID
      ? `${currentOrigin}${currentPathname}?gclient=${encodeURIComponent(effectiveClientId)}`
      : `${currentOrigin}${currentPathname}`
    : '';

  return (
    <TdsDialog open={open} onClose={onClose} title="설정" variant="modal">
      <div className="space-y-t4">
        {/* 상단 탭 전환 (3개 핵심 탭) */}
        <div className="bg-surface-canvas p-1 rounded-2xl grid grid-cols-3 gap-t1">
          {[
            { id: 'connection', label: '구글 백업' },
            { id: 'gemini', label: 'AI 스캔' },
            { id: 'backup', label: '초기화·파일' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id as SettingsTabType);
                setFeedback(null);
              }}
              className={`py-2.5 px-1.5 sm:px-2 rounded-xl text-[12px] sm:text-[13px] font-semibold whitespace-nowrap transition-all duration-150 active:scale-[0.97] ${
                activeTab === tab.id
                  ? 'bg-[#FFFFFF] text-ink-primary'
                  : 'text-ink-subtle hover:text-ink-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 상단 고정 피드백 배너 */}
        {feedback && (
          <div
            className={`px-4 py-3.5 rounded-2xl text-[13px] font-semibold flex items-start gap-t2 ${
              feedback.tone === 'error'
                ? 'bg-[#FFEEF0] text-[#F04452]'
                : feedback.tone === 'success'
                  ? 'bg-brand-soft text-brand-primary'
                  : 'bg-surface-subtle text-ink-secondary'
            }`}
          >
            {feedback.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : feedback.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-brand-primary" />
            )}
            <span className="leading-snug break-words [word-break:keep-all]">
              {feedback.message}
            </span>
          </div>
        )}

        {/* =================================================================
            탭 1: 구글 계정 로그인 · 시트 자동 생성 & 일원화 백업
           ================================================================= */}
        {activeTab === 'connection' && (
          <div className="space-y-t4">
            {/* 메인 Google 계정 통합 백업 카드 */}
            <div className="bg-surface-subtle rounded-2xl p-t3 sm:p-t4 space-y-t4">
              <div className="flex items-start justify-between gap-t2">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-bold text-ink-primary">
                    구글 시트 백업
                  </div>
                </div>
                {hasLinkedSheet && (
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 whitespace-nowrap ${
                      vaultStatus !== 'ready'
                        ? 'bg-[#FFF8E6] text-[#B45309]'
                        : lastSyncError
                          ? 'bg-[#FFEEF0] text-[#F04452]'
                          : googleSession
                            ? 'bg-brand-soft text-brand-primary'
                            : 'bg-[#FFF8E6] text-[#B45309]'
                    }`}
                  >
                    {vaultStatus !== 'ready'
                      ? '재정 Drive 대기'
                      : lastSyncError
                        ? '백업 오류'
                        : googleSession
                          ? '연결됨'
                          : '재로그인 필요'}
                  </span>
                )}
              </div>

              {/* 재정 볼트 대기 / 동기화 오류 상세 알림 */}
              {vaultStatus !== 'ready' && (
                <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] p-t3 space-y-t2 text-[12px] text-[#92400E]">
                  <div className="font-bold text-[#78350F]">
                    {vaultStatus === 'needs_setup'
                      ? '재정 Drive 폴더 미개설'
                      : '재정 Drive 편집 권한 필요'}
                  </div>
                  <p className="leading-snug break-words [word-break:keep-all]">
                    {vaultMessage ||
                      '자동 백업이 중단되었습니다. 관리자에게 재정 Drive 권한을 요청한 뒤 다시 확인해 주세요.'}
                  </p>
                  {onRetryVaultCheck && (
                    <button
                      type="button"
                      onClick={onRetryVaultCheck}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#FCD34D] text-[#92400E] text-[12px] font-bold active:scale-[0.97]"
                    >
                      재정 권한 다시 확인
                    </button>
                  )}
                </div>
              )}

              {vaultStatus === 'ready' && lastSyncError && (
                <div className="rounded-2xl border border-[#FECDD3] bg-[#FFEEF0] p-t3 space-y-t2 text-[12px] text-[#F04452]">
                  <div className="font-bold">최근 Google Drive 동기화 오류</div>
                  <p className="leading-snug break-words [word-break:keep-all]">
                    {lastSyncError}
                  </p>
                </div>
              )}

              {/* 회계연도(회기) 전환 & 새 회기 시작 바 */}
              <div className="bg-[#FFFFFF] rounded-2xl p-t3 border border-line space-y-t2">
                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <span className="text-[12px] font-bold text-ink-secondary">
                    현재 회계연도 ({activeFiscalYear}년)
                  </span>
                  {onOpenNewFiscalYear && (
                    <button
                      type="button"
                      onClick={onOpenNewFiscalYear}
                      className="h-7 px-2.5 rounded-lg bg-brand-soft text-brand-primary text-[11.5px] font-bold whitespace-nowrap active:scale-[0.97]"
                    >
                      + 새 회기 시작
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-t2">
                  {availableFiscalYears.map((fy) => {
                    const isActive = fy === activeFiscalYear;
                    return (
                      <button
                        key={fy}
                        type="button"
                        onClick={() => {
                          if (!isActive && onSwitchFiscalYear) {
                            onSwitchFiscalYear(fy);
                          }
                        }}
                        className={`h-8 px-3 rounded-xl text-[12px] font-bold tabular-nums whitespace-nowrap transition-all active:scale-[0.97] ${
                          isActive
                            ? 'bg-ink-primary text-[#FFFFFF]'
                            : 'bg-surface-canvas text-ink-secondary hover:bg-line'
                        }`}
                      >
                        {fy}년
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 연결된 계정 & 시트/폴더 바로 열기 카드 */}
              {hasLinkedSheet && (
                <div className="bg-[#FFFFFF] rounded-2xl p-t3 space-y-t3 border border-line">
                  <div className="flex flex-wrap items-center justify-between gap-t2">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-ink-primary truncate">
                        {settings.googleAccountName || '연결된 구글 계정'}
                      </div>
                      <div className="text-[12px] text-ink-subtle truncate">
                        {settings.googleAccountEmail}
                      </div>
                    </div>
                    {settings.lastSyncedAt && (
                      <span className="text-[11px] text-ink-subtle tabular-nums">
                        최근 백업:{' '}
                        {new Date(settings.lastSyncedAt).toLocaleString(
                          'ko-KR',
                          {
                            month: 'numeric',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          }
                        )}
                      </span>
                    )}
                  </div>

                  {/* 시트 & 영수증 폴더 원클릭 바로 열기 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-t2">
                    <a
                      href={settings.googleSpreadsheetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-10 py-2 px-3 rounded-xl bg-brand-soft text-brand-primary text-[12.5px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap hover:underline"
                    >
                      <FileSpreadsheet className="w-4 h-4 shrink-0" />
                      <span>
                        {IS_PRODUCTION_EDITION
                          ? '청년부 회계시트 열기'
                          : '내 구글 시트 열기'}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>

                    {settings.googleReceiptFolderUrl && (
                      <a
                        href={settings.googleReceiptFolderUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="min-h-10 py-2 px-3 rounded-xl bg-surface-canvas text-ink-primary text-[12.5px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap hover:bg-line"
                      >
                        <FolderOpen className="w-4 h-4 text-brand-primary shrink-0" />
                        <span>영수증 폴더 열기</span>
                        <ExternalLink className="w-3.5 h-3.5 text-ink-subtle shrink-0" />
                      </a>
                    )}
                  </div>

                  {financeRootFolderUrl && (
                    <a
                      href={financeRootFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full min-h-9 py-1.5 px-3 rounded-xl bg-surface-subtle border border-line text-ink-secondary text-[12px] font-semibold flex items-center justify-center gap-t1 hover:bg-surface-canvas"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                      <span className="truncate">재정 폴더 열기</span>
                      <ExternalLink className="w-3 h-3 text-ink-subtle shrink-0" />
                    </a>
                  )}

                  {/* 백업 / 불러오기 / 재로그인 액션 */}
                  {googleSession ? (
                    <div className="space-y-t3 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-t2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleClickGooglePush}
                          className="min-h-10 py-2 px-3 rounded-xl bg-brand-primary text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                        >
                          <CloudUpload className="w-4 h-4 shrink-0" />
                          <span>시트로 지금 백업</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleClickGooglePull}
                          className="min-h-10 py-2 px-3 rounded-xl bg-ink-primary text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                        >
                          <CloudDownload className="w-4 h-4 shrink-0" />
                          <span>시트에서 불러오기</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-t2 pt-1">
                        <label className="flex items-center gap-t2 text-[12.5px] font-semibold text-ink-secondary cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={settings.googleAutoSync !== false}
                            onChange={(e) =>
                              onSaveSettings({
                                ...settings,
                                googleAutoSync: e.target.checked,
                              })
                            }
                            className="w-4 h-4 accent-brand-primary rounded"
                          />
                          <span>변경 시 구글 시트 자동 백업</span>
                        </label>

                        <div className="flex items-center gap-t3 text-[12px]">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleClickGoogleSignIn}
                            className="font-semibold text-ink-secondary hover:text-ink-primary whitespace-nowrap"
                          >
                            계정 전환
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onGoogleSignOut(true);
                              setFeedback({
                                tone: 'info',
                                message: '구글 시트 연결이 해제되었습니다.',
                              });
                            }}
                            className="font-semibold text-[#F04452] flex items-center gap-t1 whitespace-nowrap hover:underline"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>연결 해제</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-t2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleClickGoogleSignIn}
                        className="w-full sm:flex-1 min-h-10 py-2 px-4 rounded-xl bg-brand-primary text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                      >
                        <LogIn className="w-4 h-4 shrink-0" />
                        <span>Google 계정 다시 로그인</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onGoogleSignOut(true);
                          setFeedback({
                            tone: 'info',
                            message: '구글 시트 연결이 해제되었습니다.',
                          });
                        }}
                        className="w-full sm:w-auto min-h-10 py-2 px-3 rounded-xl bg-surface-canvas text-[#F04452] text-[12px] font-semibold whitespace-nowrap"
                      >
                        연결 해제
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 최초 연결 버튼 (미연결 시) */}
              {!hasLinkedSheet && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleClickGoogleSignIn}
                  className="w-full min-h-12 py-2.5 px-4 rounded-2xl bg-brand-primary text-[#FFFFFF] text-[14px] font-bold flex items-center justify-center gap-t2 whitespace-nowrap active:scale-[0.97] transition-all disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <LogIn className="w-4 h-4 shrink-0" />
                  )}
                  <span>Google 로그인 · 시트 연결</span>
                </button>
              )}

              {/* 멀티 디바이스 이어쓰기 보조 영역 */}
              {Boolean(effectiveClientId) && (
                <div className="bg-[#FFFFFF] rounded-2xl p-t3 space-y-t3 border border-line">
                  <div className="flex items-center gap-t2">
                    <div className="w-7 h-7 rounded-xl bg-brand-soft text-brand-primary flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div className="text-[13.5px] font-bold text-ink-primary">
                      다른 기기 이어쓰기
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(multiDeviceShareUrl, () => {
                        setCopiedDeviceLink(true);
                        setTimeout(() => setCopiedDeviceLink(false), 2000);
                      })
                    }
                    className={`w-full h-10 px-3.5 rounded-xl text-[12.5px] font-bold flex items-center justify-center gap-t1 active:scale-[0.97] transition-all ${
                      copiedDeviceLink
                        ? 'bg-brand-soft text-brand-primary'
                        : 'bg-surface-canvas text-ink-primary hover:bg-line'
                    }`}
                  >
                    {copiedDeviceLink ? (
                      <>
                        <Check className="w-4 h-4 text-brand-primary" />
                        <span>복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-brand-primary" />
                        <span>다른 기기 연결 주소 복사</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* OAuth 연결 출처 표시 · 기본값 복원 · 커스텀 OAuth 오버라이드 */}
              <div className="space-y-t3 pt-2 border-t border-line">
                {showOAuthStatusHeader && (
                  <div className="flex flex-wrap items-center justify-between gap-t2">
                    <div className="flex flex-wrap items-center gap-t2 min-w-0">
                      <span className="text-[12px] font-bold text-ink-secondary whitespace-nowrap">
                        Google OAuth 클라이언트 ID
                      </span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 ${
                          isCustomOAuthOverride
                            ? 'bg-[#FFF8E6] text-[#B45309]'
                            : 'bg-surface-canvas text-ink-muted'
                        }`}
                      >
                        {oauthSourceLabel}
                      </span>
                    </div>

                    {isCustomOAuthOverride && hasBuiltinOAuth && (
                      <button
                        type="button"
                        onClick={handleRestoreBuiltinOAuth}
                        className="inline-flex items-center gap-t1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] border border-brand-border text-[11.5px] font-bold text-brand-primary whitespace-nowrap shrink-0 hover:bg-brand-soft active:scale-[0.97]"
                      >
                        <RotateCcw className="w-3 h-3 shrink-0" />
                        <span>기본값 복원</span>
                      </button>
                    )}
                  </div>
                )}

                {!BUILTIN_GOOGLE_CLIENT_ID ? (
                  <div className="space-y-t2">
                    <input
                      type="text"
                      aria-label="Google OAuth 클라이언트 ID"
                      value={clientIdInput}
                      onChange={(e) => setClientIdInput(e.target.value)}
                      placeholder="xxxx.apps.googleusercontent.com"
                      className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13px] font-mono text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-t2 text-[11.5px]">
                      <a
                        href="https://console.cloud.google.com/apis/library"
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand-primary font-bold hover:underline whitespace-nowrap"
                      >
                        Google Cloud Console ↗
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(currentOrigin, () => {
                            setCopiedOrigin(true);
                            setTimeout(() => setCopiedOrigin(false), 2000);
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-brand-soft text-brand-primary text-[11px] font-bold whitespace-nowrap shrink-0 active:scale-[0.97]"
                      >
                        {copiedOrigin ? '복사됨' : '원본 주소 복사'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <details className="rounded-xl bg-[#FFFFFF] border border-line px-3 py-2">
                    <summary className="cursor-pointer select-none text-[12px] font-bold text-ink-secondary list-none flex items-center justify-between gap-t2">
                      <span className="min-w-0 [word-break:keep-all]">
                        OAuth 클라이언트 ID 직접 설정
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-ink-subtle shrink-0" />
                    </summary>
                    <div className="mt-t3 space-y-t2">
                      <div className="flex flex-col sm:flex-row gap-t2">
                        <input
                          type="text"
                          value={clientIdInput}
                          onChange={(e) => setClientIdInput(e.target.value)}
                          placeholder="xxxx.apps.googleusercontent.com"
                          className="w-full sm:flex-1 h-9 px-3 rounded-xl bg-surface-subtle border border-line text-[12.5px] font-mono text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                        <button
                          type="button"
                          onClick={handleSaveBasic}
                          className="h-9 px-3 rounded-xl bg-ink-primary text-[#FFFFFF] text-[12px] font-bold whitespace-nowrap shrink-0 active:scale-[0.97]"
                        >
                          적용
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-t2 text-[11.5px]">
                        <a
                          href="https://console.cloud.google.com/apis/library"
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand-primary font-bold hover:underline whitespace-nowrap"
                        >
                          Google Cloud Console ↗
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(currentOrigin, () => {
                              setCopiedOrigin(true);
                              setTimeout(() => setCopiedOrigin(false), 2000);
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-brand-soft text-brand-primary text-[11px] font-bold whitespace-nowrap shrink-0 active:scale-[0.97]"
                        >
                          {copiedOrigin ? '복사됨' : '원본 주소 복사'}
                        </button>
                      </div>
                    </div>
                  </details>
                )}
              </div>
            </div>

            {/* 부서 기본 정보 */}
            <div className="bg-surface-subtle rounded-2xl p-t3 space-y-t3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
                <div>
                  <label className="block text-[12px] font-semibold text-ink-secondary mb-t2">
                    청년부 소속 명칭 (인쇄 표기)
                  </label>
                  <input
                    type="text"
                    value={deptInput}
                    onChange={(e) => setDeptInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13.5px] text-ink-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-ink-secondary mb-t2">
                    회계 담당자 성명
                  </label>
                  <input
                    type="text"
                    value={authorInput}
                    onChange={(e) => setAuthorInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13.5px] text-ink-primary focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveBasic}
                className="px-4 py-2 rounded-xl bg-ink-primary text-[#FFFFFF] text-[12.5px] font-bold active:scale-[0.97]"
              >
                기본 정보 저장
              </button>
            </div>

            {/* 구버전 Apps Script 연결 (접이식) */}
            <div className="bg-surface-subtle rounded-2xl p-t3">
              <button
                type="button"
                onClick={() => setShowLegacyGas((p) => !p)}
                className="w-full flex items-center justify-between text-[12.5px] font-semibold text-ink-subtle"
              >
                <span>고급: Apps Script 웹 앱 URL 직접 연동</span>
                {showLegacyGas ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showLegacyGas && (
                <div className="mt-t3 pt-3 border-t border-line space-y-t3">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13px] text-ink-primary focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-t2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleLegacyGasPush}
                      className="px-3 py-2 rounded-xl bg-brand-soft text-brand-primary text-[12px] font-bold"
                    >
                      업로드
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleLegacyGasPull}
                      className="px-3 py-2 rounded-xl bg-line text-ink-primary text-[12px] font-bold"
                    >
                      불러오기
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(GAS_CODE_TEMPLATE, () => {
                          setCopied(true);
                          setTimeout(() => setCopied(false), 2000);
                        })
                      }
                      className="px-3 py-2 rounded-xl bg-[#FFFFFF] text-ink-secondary text-[12px] font-semibold flex items-center gap-t1"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copied ? '복사됨' : 'Code.gs 복사'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* =================================================================
            탭 2: 청년부 공용 AI 스캔 · 접근 코드 설정
           ================================================================= */}
        {activeTab === 'gemini' && (
          <div className="space-y-t4">
            <div className="bg-surface-subtle rounded-2xl p-t3 sm:p-t4 space-y-t4">
              <div className="flex flex-wrap items-center justify-between gap-t2">
                <div className="flex items-center gap-t2 text-[15px] font-bold text-ink-primary">
                  <ShieldCheck className="w-4 h-4 text-brand-primary shrink-0" />
                  <span>부서 공용 AI 접근 코드</span>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 whitespace-nowrap ${
                    settings.geminiApiKey?.trim()
                      ? 'bg-brand-soft text-brand-primary'
                      : (serverAiStatus?.configured &&
                            serverAiStatus?.authorized) ||
                          settings.aiAccessCode?.trim()
                        ? 'bg-[#E6F9F1] text-[#007A52]'
                        : 'bg-surface-canvas text-ink-subtle'
                  }`}
                >
                  {settings.geminiApiKey?.trim()
                    ? '개인 AI 적용 중'
                    : (serverAiStatus?.configured &&
                          serverAiStatus?.authorized) ||
                        settings.aiAccessCode?.trim()
                      ? '청년부 AI 활성화됨'
                      : '코드 입력 필요'}
                </span>
              </div>

              <div className="space-y-t3">
                <div className="flex flex-col sm:flex-row gap-t2">
                  <input
                    type="text"
                    value={accessCodeInput}
                    onChange={(e) => setAccessCodeInput(e.target.value)}
                    placeholder="접근 코드 입력"
                    autoComplete="off"
                    className="flex-1 h-11 px-3.5 rounded-xl bg-[#FFFFFF] text-[16px] sm:text-[13.5px] font-mono font-semibold text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />

                  <button
                    type="button"
                    disabled={isVerifyingCode}
                    onClick={() => void handleVerifyAndSaveAccessCode()}
                    className="h-11 px-4 rounded-xl bg-brand-primary text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-t1 shrink-0 active:scale-[0.97] disabled:opacity-50"
                  >
                    {isVerifyingCode ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>코드 확인 · 저장</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <button
                    type="button"
                    onClick={() => void handleCopyAiShareLink()}
                    className="min-h-9 px-3 py-1.5 rounded-xl bg-[#FFFFFF] border border-line text-ink-secondary text-[12px] font-bold inline-flex items-center gap-t1 hover:bg-surface-canvas active:scale-[0.97]"
                  >
                    {copiedAiShareLink ? (
                      <Check className="w-3.5 h-3.5 text-[#007A52]" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5 text-brand-primary" />
                    )}
                    <span>
                      {copiedAiShareLink ? '복사됨' : '공유 링크 복사'}
                    </span>
                  </button>
                </div>
              </div>

              {/* 개인 API 키 오버라이드 (점진적 노출) */}
              <details className="tds-details">
                <summary>
                  <span className="inline-flex items-center gap-t2 text-[12.5px] font-bold text-ink-secondary">
                    <Sparkles className="w-3.5 h-3.5 text-ink-subtle" />
                    <span>개인 Gemini API 키 직접 입력 (선택)</span>
                  </span>
                </summary>
                <div className="border-t border-line bg-[#FFFFFF] p-t3 space-y-t3">
                  <div className="flex flex-wrap items-center justify-end gap-t2">
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[12px] font-bold text-brand-primary inline-flex items-center gap-t1 hover:underline"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>API 키 발급</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>

                  {settings.geminiApiKey && (
                    <div className="bg-surface-subtle rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-t2">
                      <div className="flex flex-wrap items-center gap-t2 text-[12px] min-w-0 flex-1">
                        <span className="px-2 py-0.5 rounded-md bg-brand-soft text-brand-primary font-bold shrink-0 whitespace-nowrap">
                          현재 모델
                        </span>
                        <span className="font-mono font-bold text-ink-primary break-all min-w-0">
                          {settings.geminiModel}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGeminiKeyInput('');
                          onSaveSettings({ ...settings, geminiApiKey: '' });
                          setFeedback({
                            tone: 'info',
                            message: '개인 AI 키가 해제되었습니다.',
                          });
                        }}
                        className="text-[12px] font-semibold text-[#F04452] whitespace-nowrap shrink-0 hover:underline"
                      >
                        개인 키 해제
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-t2">
                    <div className="relative flex-1">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={geminiKeyInput}
                        onChange={(e) => setGeminiKeyInput(e.target.value)}
                        placeholder="AIzaSy..."
                        className="w-full h-11 pl-3.5 pr-10 rounded-xl bg-surface-subtle text-[16px] sm:text-[13.5px] text-ink-primary placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-brand-primary font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-subtle hover:text-ink-secondary"
                      >
                        {showApiKey ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isFetchingModels || isTestingModel}
                      onClick={handleFetchAvailableModels}
                      className="h-11 px-4 rounded-xl bg-ink-primary text-[#FFFFFF] text-[12.5px] font-bold flex items-center justify-center gap-t1 shrink-0 active:scale-[0.97] disabled:opacity-50"
                    >
                      {isFetchingModels ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>모델 불러오기</span>
                    </button>
                  </div>

                  <div className="space-y-t3 pt-2 border-t border-line">
                    <select
                      value={geminiModelInput}
                      onChange={(e) => setGeminiModelInput(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl bg-surface-subtle text-[13px] font-bold text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-primary"
                    >
                      {availableModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>

                    <div className="flex flex-wrap items-center justify-between gap-t2">
                      <button
                        type="button"
                        disabled={isTestingModel || isFetchingModels}
                        onClick={handleVerifyAndPinModel}
                        className="w-full sm:w-auto min-h-10 py-2 px-4 rounded-xl bg-brand-soft text-brand-primary text-[13px] font-bold flex items-center justify-center gap-t1 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                      >
                        {isTestingModel ? (
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        ) : (
                          <Pin className="w-4 h-4 shrink-0" />
                        )}
                        <span>개인 키 · 모델 검증 저장</span>
                      </button>

                      {isPinnedModel && (
                        <span className="text-[12px] font-bold text-brand-primary flex items-center gap-t1 whitespace-nowrap">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          고정 작동 중
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </details>
            </div>
          </div>
        )}

        {/* =================================================================
            탭 3: 전체 데이터 초기화 · 내보내기
           ================================================================= */}
        {activeTab === 'backup' && (
          <div className="space-y-t3">
            {/* 현재 저장된 전체 데이터 현황 */}
            <div className="bg-surface-subtle rounded-2xl p-t3 space-y-t2">
              <div className="text-[12.5px] font-bold text-ink-secondary">
                저장된 데이터
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-t2 tabular-nums">
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-ink-subtle">장부 거래</div>
                  <div className="text-[14px] font-bold text-ink-primary">
                    {dataSummary.transactionCount}건
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-ink-subtle">목장 현황</div>
                  <div className="text-[14px] font-bold text-ink-primary">
                    {dataSummary.mokjangCount}개
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-ink-subtle">연간 예산안</div>
                  <div className="text-[14px] font-bold text-ink-primary">
                    {dataSummary.annualBudgetCount}건
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-ink-subtle">행사 청구서</div>
                  <div className="text-[14px] font-bold text-ink-primary">
                    {dataSummary.retreatBudgetCount}건
                  </div>
                </div>
              </div>
            </div>

            {/* 전체 데이터 일괄 초기화 */}
            <div className="bg-[#FFEEF0]/70 rounded-2xl p-t3 space-y-t3 border border-[#F04452]/20">
              <div>
                  <div className="text-[14px] font-bold text-[#F04452] flex items-center gap-t2">
                    <Rocket className="w-4 h-4 shrink-0" />
                    <span>{activeFiscalYear}년 데이터 초기화</span>
                  </div>
                  <div className="text-[12px] text-ink-secondary mt-0.5 break-words [word-break:keep-all]">
                    {activeFiscalYear}년 회기 데이터가 모두 삭제되며 되돌릴 수 없습니다.
                  </div>
              </div>

              <div className="bg-[#FFFFFF] rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-t2">
                <span className="text-[12px] font-semibold text-ink-secondary">
                  기초 이월금 (선택)
                </span>
                <div className="flex items-center justify-end gap-t1 w-full sm:w-auto">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={carryoverStr}
                    onChange={(e) => {
                      const n = parseDigits(e.target.value);
                      setCarryoverStr(n > 0 ? formatNumber(n) : '');
                    }}
                    placeholder="0"
                    className="w-full sm:w-28 min-w-0 text-right font-bold text-[14px] text-ink-primary bg-transparent focus:outline-none tabular-nums"
                  />
                  <span className="text-[13px] font-bold text-ink-primary shrink-0">
                    원
                  </span>
                </div>
              </div>

              <label className="flex items-center gap-t2 text-[12.5px] font-semibold text-ink-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={keepConnectionsOnReset}
                  onChange={(e) => setKeepConnectionsOnReset(e.target.checked)}
                  className="w-4 h-4 accent-brand-primary rounded"
                />
                <span>연결·AI 키·기본 설정 유지</span>
              </label>

              {!confirmResetStep ? (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmResetStep(true)}
                    className="px-4 py-2 rounded-xl bg-[#F04452] text-[#FFFFFF] text-[13px] font-bold active:scale-[0.97]"
                  >
                    전체 데이터 초기화
                  </button>
                </div>
              ) : (
                <div className="bg-[#FFFFFF] rounded-xl p-t3 flex flex-wrap items-center justify-between gap-t2">
                  <span className="text-[12.5px] font-bold text-[#F04452]">
                    {activeFiscalYear}년 데이터를 모두 삭제할까요?
                  </span>
                  <div className="flex items-center gap-t2">
                    <button
                      type="button"
                      onClick={() => setConfirmResetStep(false)}
                      className="px-3 py-1.5 rounded-lg bg-surface-canvas text-ink-secondary text-[12px] font-semibold"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetAllData(
                          parseDigits(carryoverStr),
                          keepConnectionsOnReset
                        );
                        setConfirmResetStep(false);
                        setCarryoverStr('');
                        setFeedback({
                          tone: 'success',
                          message: '초기화가 완료되었습니다.',
                        });
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#F04452] text-[#FFFFFF] text-[12px] font-bold active:scale-[0.97]"
                    >
                      예, 전체 초기화
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* CSV & 샘플 복원 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-t3">
              <div className="bg-surface-subtle rounded-2xl p-t3 flex items-center justify-between gap-t2">
                <div className="text-[13px] font-bold text-ink-primary min-w-0">
                  월별 장부 엑셀(CSV)
                </div>
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="px-3 py-2 rounded-xl bg-[#FFFFFF] text-ink-primary text-[12px] font-semibold flex items-center gap-t1 shrink-0 active:scale-[0.97]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-brand-primary" />
                  <span>저장</span>
                </button>
              </div>

              <div className="bg-surface-subtle rounded-2xl p-t3 flex items-center justify-between gap-t2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-ink-secondary">
                    샘플 데이터 복원
                  </div>
                  <div className="text-[11.5px] text-ink-subtle">
                    현재 회기 데이터가 샘플로 덮어씌워집니다
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onResetSampleData();
                    setConfirmResetStep(false);
                    setFeedback({
                      tone: 'info',
                      message: '샘플 데이터가 복원되었습니다.',
                    });
                  }}
                  className="px-3 py-2 rounded-xl bg-line text-ink-secondary text-[12px] font-bold flex items-center gap-t1 shrink-0 active:scale-[0.97]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>복원</span>
                </button>
              </div>
            </div>

            {/* 오프라인 JSON 파일 백업/복원 (접이식 고급 메뉴) */}
            <div className="bg-surface-subtle rounded-2xl p-t3">
              <button
                type="button"
                onClick={() => setShowAdvancedFileBackup((p) => !p)}
                className="w-full flex items-center justify-between text-[12.5px] font-semibold text-ink-subtle"
              >
                <span>고급: 오프라인 백업 파일(JSON) 저장·복원</span>
                {showAdvancedFileBackup ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showAdvancedFileBackup && (
                <div className="mt-t3 pt-3 border-t border-line flex items-center gap-t2">
                  <input
                    ref={jsonInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const res = await onImportJson(file);
                        setFeedback({
                          tone: res.ok ? 'success' : 'error',
                          message: res.message,
                        });
                        e.target.value = '';
                      }
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={onExportJson}
                    className="px-3 py-1.5 rounded-xl bg-[#FFFFFF] text-ink-primary text-[12px] font-semibold flex items-center gap-t1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>파일 저장</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => jsonInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-xl bg-line text-ink-primary text-[12px] font-semibold flex items-center gap-t1"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>파일 복원</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </TdsDialog>
  );
};
