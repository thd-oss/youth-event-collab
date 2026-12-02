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
import {
  DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME,
  IS_PRODUCTION_EDITION,
} from '../../utils/appEdition';
import { FINANCE_SECTION_FOLDER_CODE } from '../../utils/driveHierarchyProvisioner';
import { formatNumber } from '../utils/koreanCurrency';
import {
  FALLBACK_GEMINI_MODELS,
  fetchAvailableGeminiModels,
  sanitizeGeminiApiKey,
  ServerAiStatusResult,
  testGeminiConnection,
  verifyServerAccessCode,
} from '../utils/receiptAiAnalyzer';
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

const DEFAULT_VISIBLE_GEMINI_MODELS = 6;

/**
 * 'Gemini 3 Flash Preview (최신 고속 비전 · 권장)' 형태에서
 * 괄호 내부의 간결한 한글 설명만 추출해 좁은 모바일 카드에서 깔끔하게 표시합니다.
 */
function formatCompactModelSubtitle(displayName: string): string {
  const parenMatch = displayName.match(/\(([^)]+)\)\s*$/);
  if (parenMatch?.[1]) {
    return parenMatch[1].trim();
  }
  return displayName;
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
  const [showOAuthGuide, setShowOAuthGuide] = useState<boolean>(false);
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
  const [showAllModels, setShowAllModels] = useState<boolean>(false);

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
      setDeptInput(settings.departmentName || '은혜교회 청년부');
      setAuthorInput(settings.authorName || '김송연');
      setConfirmResetStep(false);
      setCopiedDeviceLink(false);
      setCopiedAiShareLink(false);
      setShowAllModels(false);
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
      setShowOAuthGuide(true);
      setFeedback({
        tone: 'error',
        message:
          '먼저 아래에 Google OAuth 클라이언트 ID를 입력해 주세요. (발급 가이드를 열었습니다)',
      });
      return;
    }

    setIsBusy(true);
    setFeedback({
      tone: 'info',
      message: 'Google 계정 로그인 및 전용 시트·영수증 폴더를 준비하는 중...',
    });
    try {
      const res = await onGoogleSignIn(targetClientId);
      if (res.conflictPending) {
        setFeedback({
          tone: 'info',
          message: `[${res.session.email}] 연결 완료! 드라이브와 이 기기 모두 작업 내역이 있어 선택 창을 열었습니다.`,
        });
        onClose();
      } else if (res.autoHydrated) {
        setFeedback({
          tone: 'success',
          message: `[${res.session.email}] 연결 완료! 구글 드라이브에 저장된 작업을 자동으로 불러왔습니다.`,
        });
      } else if (res.autoBackedUp) {
        setFeedback({
          tone: 'success',
          message: `[${res.session.email}] 연결 완료! 구글 드라이브에 시트와 영수증 폴더를 생성하고 전체 데이터를 백업했습니다.`,
        });
      } else {
        setFeedback({
          tone: 'success',
          message: `[${res.session.email}] 연결 완료! 기존 구글 시트를 찾았습니다.`,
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
      message:
        '장부·영수증·목장·연간예산안·청구서를 구글 시트와 드라이브에 백업하는 중...',
    });
    try {
      await onGooglePushAll();
      setFeedback({
        tone: 'success',
        message: '모든 탭의 데이터와 영수증이 구글 시트·드라이브에 백업되었습니다.',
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
      message: '구글 시트에서 전체 데이터를 불러오는 중...',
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
      message: '청년부 공용 AI 연결 및 접근 코드를 확인하는 중...',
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
        message: '리더·임원 자동 연결 공유 링크를 복사했습니다.',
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
      message: '사용 가능한 최신 Gemini 모델 목록을 불러오는 중...',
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
        message: '사용 가능한 모델 목록을 먼저 조회하는 중...',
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
      message: `[${targetModel}] 모델 응답 테스트 및 고정 중...`,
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
      departmentName: deptInput.trim() || '은혜교회 청년부',
      authorName: authorInput.trim() || '김송연',
    });
    setFeedback({
      tone: 'success',
      message: restoredBuiltin
        ? '배포 기본 Google OAuth로 복원되었으며 기본 정보가 저장되었습니다.'
        : '기본 정보가 저장되었습니다.',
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
      message: '배포 기본 Google OAuth 설정으로 복원했습니다.',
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
        departmentName: deptInput.trim() || '은혜교회 청년부',
        authorName: authorInput.trim() || '김송연',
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
  const oauthSourceLabel =
    unifiedApiConfig.googleClientIdSource === 'builtin'
      ? '배포 기본 OAuth'
      : unifiedApiConfig.googleClientIdSource === 'override'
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
      <div className="space-y-5">
        {/* 상단 탭 전환 (3개 핵심 탭) */}
        <div className="bg-[#F2F4F6] p-1 rounded-2xl grid grid-cols-3 gap-1">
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
                  ? 'bg-[#FFFFFF] text-[#191F28]'
                  : 'text-[#8B95A1] hover:text-[#4E5968]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 상단 고정 피드백 배너 */}
        {feedback && (
          <div
            className={`px-4 py-3.5 rounded-2xl text-[13px] font-semibold flex items-start gap-2.5 ${
              feedback.tone === 'error'
                ? 'bg-[#FFEEF0] text-[#F04452]'
                : feedback.tone === 'success'
                  ? 'bg-[#E8F3FF] text-[#1B64DA]'
                  : 'bg-[#F9FAFB] text-[#4E5968]'
            }`}
          >
            {feedback.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : feedback.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-[#3182F6]" />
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
          <div className="space-y-4">
            {/* 메인 Google 계정 통합 백업 카드 */}
            <div className="bg-[#F9FAFB] rounded-2xl p-3.5 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-bold text-[#191F28]">
                    구글 시트 원클릭 통합 백업
                  </div>
                  <p className="text-[12px] text-[#4E5968] mt-0.5 break-words [word-break:keep-all]">
                    회계연도(1월~12월)별 폴더(
                    {DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME}/{activeFiscalYear}{' '}
                    회기/{FINANCE_SECTION_FOLDER_CODE})로 시트와 비공개 영수증을
                    자동 분리 관리합니다.
                  </p>
                </div>
                {hasLinkedSheet && (
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 whitespace-nowrap ${
                      vaultStatus !== 'ready'
                        ? 'bg-[#FFF8E6] text-[#B45309]'
                        : lastSyncError
                          ? 'bg-[#FFEEF0] text-[#F04452]'
                          : googleSession
                            ? 'bg-[#E8F3FF] text-[#1B64DA]'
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
                <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] p-3.5 space-y-2 text-[12px] text-[#92400E]">
                  <div className="font-bold text-[#78350F]">
                    {vaultStatus === 'needs_setup'
                      ? '재정 전용 Google Drive 폴더가 아직 개설되지 않았습니다'
                      : '재정 전용 Google Drive 편집 권한이 필요합니다'}
                  </div>
                  <p className="leading-snug break-words [word-break:keep-all]">
                    {vaultMessage ||
                      '개인 드라이브 오분류를 막기 위해 현재 자동 백업이 중단되어 있습니다. 관리자(회장)의 재정 Drive 설정·권한 동기화 후 다시 확인해 주세요.'}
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
                <div className="rounded-2xl border border-[#FECDD3] bg-[#FFEEF0] p-3.5 space-y-2 text-[12px] text-[#F04452]">
                  <div className="font-bold">최근 Google Drive 동기화 오류</div>
                  <p className="leading-snug break-words [word-break:keep-all]">
                    {lastSyncError}
                  </p>
                </div>
              )}

              {/* 회계연도(회기) 전환 & 새 회기 시작 바 */}
              <div className="bg-[#FFFFFF] rounded-2xl p-3 sm:p-3.5 border border-[#E5E8EB] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-bold text-[#4E5968]">
                    현재 회계연도 ({activeFiscalYear}년)
                  </span>
                  {onOpenNewFiscalYear && (
                    <button
                      type="button"
                      onClick={onOpenNewFiscalYear}
                      className="h-7 px-2.5 rounded-lg bg-[#E8F3FF] text-[#1B64DA] text-[11.5px] font-bold whitespace-nowrap active:scale-[0.97]"
                    >
                      + 새 회기 시작
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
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
                            ? 'bg-[#191F28] text-[#FFFFFF]'
                            : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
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
                <div className="bg-[#FFFFFF] rounded-2xl p-3 sm:p-4 space-y-3 border border-[#E5E8EB]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-[#191F28] truncate">
                        {settings.googleAccountName || '연결된 구글 계정'}
                      </div>
                      <div className="text-[12px] text-[#8B95A1] truncate">
                        {settings.googleAccountEmail}
                      </div>
                    </div>
                    {settings.lastSyncedAt && (
                      <span className="text-[11px] text-[#8B95A1] tabular-nums">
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      href={settings.googleSpreadsheetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="min-h-10 py-2 px-3 rounded-xl bg-[#E8F3FF] text-[#1B64DA] text-[12.5px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap hover:underline"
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
                        className="min-h-10 py-2 px-3 rounded-xl bg-[#F2F4F6] text-[#191F28] text-[12.5px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-[#E5E8EB]"
                      >
                        <FolderOpen className="w-4 h-4 text-[#3182F6] shrink-0" />
                        <span>영수증 폴더 열기</span>
                        <ExternalLink className="w-3.5 h-3.5 text-[#8B95A1] shrink-0" />
                      </a>
                    )}
                  </div>

                  {financeRootFolderUrl && (
                    <a
                      href={financeRootFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full min-h-9 py-1.5 px-3 rounded-xl bg-[#F9FAFB] border border-[#E5E8EB] text-[#4E5968] text-[12px] font-semibold flex items-center justify-center gap-1.5 hover:bg-[#F2F4F6]"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
                      <span className="truncate">
                        {DEFAULT_FINANCE_VAULT_ROOT_FOLDER_NAME} 루트 폴더 열기
                      </span>
                      <ExternalLink className="w-3 h-3 text-[#8B95A1] shrink-0" />
                    </a>
                  )}

                  {/* 백업 / 불러오기 / 재로그인 액션 */}
                  {googleSession ? (
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleClickGooglePush}
                          className="min-h-10 py-2 px-3 rounded-xl bg-[#3182F6] text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                        >
                          <CloudUpload className="w-4 h-4 shrink-0" />
                          <span>시트로 지금 백업</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleClickGooglePull}
                          className="min-h-10 py-2 px-3 rounded-xl bg-[#191F28] text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                        >
                          <CloudDownload className="w-4 h-4 shrink-0" />
                          <span>시트에서 불러오기</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#4E5968] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={settings.googleAutoSync !== false}
                            onChange={(e) =>
                              onSaveSettings({
                                ...settings,
                                googleAutoSync: e.target.checked,
                              })
                            }
                            className="w-4 h-4 accent-[#3182F6] rounded"
                          />
                          <span>변경 시 구글 시트 자동 백업</span>
                        </label>

                        <div className="flex items-center gap-3 text-[12px]">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleClickGoogleSignIn}
                            className="font-semibold text-[#4E5968] hover:text-[#191F28] whitespace-nowrap"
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
                            className="font-semibold text-[#F04452] flex items-center gap-1 whitespace-nowrap hover:underline"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>연결 해제</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleClickGoogleSignIn}
                        className="w-full sm:flex-1 min-h-10 py-2 px-4 rounded-xl bg-[#3182F6] text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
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
                        className="w-full sm:w-auto min-h-10 py-2 px-3 rounded-xl bg-[#F2F4F6] text-[#F04452] text-[12px] font-semibold whitespace-nowrap"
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
                  className="w-full min-h-12 py-2.5 px-4 rounded-2xl bg-[#3182F6] text-[#FFFFFF] text-[14px] font-bold flex items-center justify-center gap-2 whitespace-nowrap active:scale-[0.97] transition-all disabled:opacity-50"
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
                <div className="bg-[#FFFFFF] rounded-2xl p-3 sm:p-4 space-y-2.5 border border-[#E5E8EB]">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-xl bg-[#E8F3FF] text-[#3182F6] flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div className="text-[13.5px] font-bold text-[#191F28]">
                      다른 기기에서 바로 이어쓰기
                    </div>
                  </div>
                  <p className="text-[12px] text-[#4E5968] leading-relaxed break-words [word-break:keep-all]">
                    폰·태블릿·다른 PC에서 같은 구글 계정으로 로그인하면 장부·목장·3차 예산안·영수증을 바로 이어서 작업합니다.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyText(multiDeviceShareUrl, () => {
                        setCopiedDeviceLink(true);
                        setTimeout(() => setCopiedDeviceLink(false), 2000);
                      })
                    }
                    className={`w-full h-10 px-3.5 rounded-xl text-[12.5px] font-bold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-all ${
                      copiedDeviceLink
                        ? 'bg-[#E8F3FF] text-[#1B64DA]'
                        : 'bg-[#F2F4F6] text-[#191F28] hover:bg-[#E5E8EB]'
                    }`}
                  >
                    {copiedDeviceLink ? (
                      <>
                        <Check className="w-4 h-4 text-[#3182F6]" />
                        <span>복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-[#3182F6]" />
                        <span>다른 기기 연결 주소 복사</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* OAuth 연결 출처 표시 · 기본값 복원 · 커스텀 OAuth 오버라이드 */}
              <div className="space-y-2.5 pt-2 border-t border-[#E5E8EB]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-[12px] font-bold text-[#4E5968] whitespace-nowrap">
                      Google OAuth 연결
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 ${
                        unifiedApiConfig.googleClientIdSource === 'builtin'
                          ? 'bg-[#E8F3FF] text-[#1B64DA]'
                          : unifiedApiConfig.googleClientIdSource === 'override'
                            ? 'bg-[#FFF8E6] text-[#B45309]'
                            : 'bg-[#F2F4F6] text-[#6B7684]'
                      }`}
                    >
                      {oauthSourceLabel}
                    </span>
                  </div>

                  {isCustomOAuthOverride && hasBuiltinOAuth && (
                    <button
                      type="button"
                      onClick={handleRestoreBuiltinOAuth}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] border border-[#DBEAFE] text-[11.5px] font-bold text-[#1B64DA] whitespace-nowrap shrink-0 hover:bg-[#E8F3FF] active:scale-[0.97]"
                    >
                      <RotateCcw className="w-3 h-3 shrink-0" />
                      <span>배포 기본값으로 복원</span>
                    </button>
                  )}
                </div>

                {!BUILTIN_GOOGLE_CLIENT_ID ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[12px] font-bold text-[#4E5968] min-w-0">
                        Google OAuth 클라이언트 ID (최초 1회)
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowOAuthGuide((p) => !p)}
                        className="text-[12px] font-bold text-[#3182F6] flex items-center gap-0.5 whitespace-nowrap shrink-0 hover:underline"
                      >
                        <span>발급 방법 3분 가이드</span>
                        {showOAuthGuide ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <input
                      type="text"
                      value={clientIdInput}
                      onChange={(e) => setClientIdInput(e.target.value)}
                      placeholder="xxxx.apps.googleusercontent.com"
                      className="w-full h-10 px-3.5 rounded-xl bg-[#FFFFFF] text-[13px] font-mono text-[#191F28] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                    />
                  </div>
                ) : (
                  <details className="rounded-xl bg-[#FFFFFF] border border-[#E5E8EB] px-3 py-2">
                    <summary className="cursor-pointer select-none text-[12px] font-bold text-[#4E5968] list-none flex items-center justify-between gap-2">
                      <span className="min-w-0 [word-break:keep-all]">
                        사용자 지정 OAuth Client ID 변경 (선택)
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-[#8B95A1] shrink-0" />
                    </summary>
                    <div className="mt-2.5 space-y-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={clientIdInput}
                          onChange={(e) => setClientIdInput(e.target.value)}
                          placeholder="비워두고 저장하면 배포 기본값 자동 복원"
                          className="w-full sm:flex-1 h-9 px-3 rounded-xl bg-[#F9FAFB] border border-[#E5E8EB] text-[12.5px] font-mono text-[#191F28] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                        />
                        <button
                          type="button"
                          onClick={handleSaveBasic}
                          className="h-9 px-3 rounded-xl bg-[#191F28] text-[#FFFFFF] text-[12px] font-bold whitespace-nowrap shrink-0 active:scale-[0.97]"
                        >
                          적용
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowOAuthGuide((p) => !p)}
                        className="text-[11.5px] font-bold text-[#3182F6] flex items-center gap-0.5 whitespace-nowrap hover:underline"
                      >
                        <span>발급 방법 3분 가이드</span>
                        {showOAuthGuide ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </details>
                )}

                {showOAuthGuide && (
                  <div className="bg-[#FFFFFF] rounded-xl p-3 sm:p-3.5 space-y-2 text-[12px] text-[#4E5968] leading-relaxed border border-[#E5E8EB]">
                    <div className="font-bold text-[#191F28]">
                      Google Cloud OAuth 클라이언트 ID 발급 (최초 1회 · 무료)
                    </div>
                    <ol className="list-decimal pl-4 space-y-1.5">
                      <li>
                        <a
                          href="https://console.cloud.google.com/apis/library"
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#3182F6] font-bold hover:underline"
                        >
                          Google Cloud Console ↗
                        </a>
                        에서 새 프로젝트를 만들고, 라이브러리에서{' '}
                        <strong>Google Sheets API</strong>와{' '}
                        <strong>Google Drive API</strong> 2개를 [사용] 설정합니다.
                      </li>
                      <li>
                        좌측 <strong>[Google Auth Platform → 대상(Audience)]</strong>에서
                        외부(External) 선택 후 <strong>[앱 게시(프로덕션)]</strong>을 누릅니다.
                      </li>
                      <li>
                        <strong>[클라이언트 → 클라이언트 만들기]</strong>에서 유형을{' '}
                        <strong>웹 애플리케이션</strong>으로 선택하고,{' '}
                        <strong>승인된 자바스크립트 원본</strong>에 아래 주소를 추가합니다:
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <code className="px-2 py-1 rounded bg-[#F2F4F6] text-[#191F28] font-mono text-[11.5px] select-all min-w-0 break-all">
                            {currentOrigin}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(currentOrigin, () => {
                                setCopiedOrigin(true);
                                setTimeout(() => setCopiedOrigin(false), 2000);
                              })
                            }
                            className="px-2 py-1 rounded bg-[#E8F3FF] text-[#1B64DA] text-[11px] font-bold whitespace-nowrap shrink-0"
                          >
                            {copiedOrigin ? '복사됨' : '주소 복사'}
                          </button>
                        </div>
                      </li>
                      <li>
                        생성된 <strong>클라이언트 ID</strong>(<code className="break-all">...apps.googleusercontent.com</code>)를 위 칸에 붙여넣고 로그인하면 끝!
                      </li>
                    </ol>
                  </div>
                )}
              </div>
            </div>

            {/* 부서 기본 정보 */}
            <div className="bg-[#F9FAFB] rounded-2xl p-3.5 sm:p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#4E5968] mb-1">
                    청년부 소속 명칭 (인쇄 표기)
                  </label>
                  <input
                    type="text"
                    value={deptInput}
                    onChange={(e) => setDeptInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13.5px] text-[#191F28] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#4E5968] mb-1">
                    회계 담당자 성명
                  </label>
                  <input
                    type="text"
                    value={authorInput}
                    onChange={(e) => setAuthorInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13.5px] text-[#191F28] focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveBasic}
                className="px-4 py-2 rounded-xl bg-[#191F28] text-[#FFFFFF] text-[12.5px] font-bold active:scale-[0.97]"
              >
                기본 정보 저장
              </button>
            </div>

            {/* 구버전 Apps Script 연결 (접이식) */}
            <div className="bg-[#F9FAFB] rounded-2xl p-4">
              <button
                type="button"
                onClick={() => setShowLegacyGas((p) => !p)}
                className="w-full flex items-center justify-between text-[12.5px] font-semibold text-[#8B95A1]"
              >
                <span>고급: Apps Script 웹 앱 URL 직접 연동</span>
                {showLegacyGas ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showLegacyGas && (
                <div className="mt-3 pt-3 border-t border-[#E5E8EB] space-y-3">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full h-10 px-3 rounded-xl bg-[#FFFFFF] text-[13px] text-[#191F28] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleLegacyGasPush}
                      className="px-3 py-2 rounded-xl bg-[#E8F3FF] text-[#1B64DA] text-[12px] font-bold"
                    >
                      업로드
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleLegacyGasPull}
                      className="px-3 py-2 rounded-xl bg-[#E5E8EB] text-[#191F28] text-[12px] font-bold"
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
                      className="px-3 py-2 rounded-xl bg-[#FFFFFF] text-[#4E5968] text-[12px] font-semibold flex items-center gap-1"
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
          <div className="space-y-4">
            <div className="bg-[#F9FAFB] rounded-2xl p-3.5 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[15px] font-bold text-[#191F28]">
                  <ShieldCheck className="w-4 h-4 text-[#3182F6] shrink-0" />
                  <span>부서 공용 AI 접근 코드</span>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 whitespace-nowrap ${
                    settings.geminiApiKey?.trim()
                      ? 'bg-[#E8F3FF] text-[#1B64DA]'
                      : (serverAiStatus?.configured &&
                            serverAiStatus?.authorized) ||
                          settings.aiAccessCode?.trim()
                        ? 'bg-[#E6F9F1] text-[#007A52]'
                        : 'bg-[#F2F4F6] text-[#8B95A1]'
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

              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={accessCodeInput}
                    onChange={(e) => setAccessCodeInput(e.target.value)}
                    placeholder="예: DJYOUTH2027"
                    autoComplete="off"
                    className="flex-1 h-11 px-3.5 rounded-xl bg-[#FFFFFF] text-[16px] sm:text-[13.5px] font-mono font-semibold text-[#191F28] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                  />

                  <button
                    type="button"
                    disabled={isVerifyingCode}
                    onClick={() => void handleVerifyAndSaveAccessCode()}
                    className="h-11 px-4 rounded-xl bg-[#3182F6] text-[#FFFFFF] text-[13px] font-bold flex items-center justify-center gap-1.5 shrink-0 active:scale-[0.97] disabled:opacity-50"
                  >
                    {isVerifyingCode ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>코드 확인 · 저장</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyAiShareLink()}
                    className="min-h-9 px-3 py-1.5 rounded-xl bg-[#FFFFFF] border border-[#E5E8EB] text-[#333D4B] text-[12px] font-bold inline-flex items-center gap-1.5 hover:bg-[#F2F4F6] active:scale-[0.97]"
                  >
                    {copiedAiShareLink ? (
                      <Check className="w-3.5 h-3.5 text-[#007A52]" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5 text-[#3182F6]" />
                    )}
                    <span>
                      {copiedAiShareLink
                        ? '공유 링크 복사됨'
                        : '리더·임원 자동 연결 링크 복사'}
                    </span>
                  </button>
                </div>
              </div>

              {/* 개인 API 키 오버라이드 (점진적 노출) */}
              <details className="tds-details">
                <summary>
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#4E5968]">
                    <Sparkles className="w-3.5 h-3.5 text-[#8B95A1]" />
                    <span>개인 Gemini API 키 직접 입력 (선택)</span>
                  </span>
                </summary>
                <div className="border-t border-[#E5E8EB] bg-[#FFFFFF] p-3.5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#4E5968]">
                      개인 키가 입력된 기기에서는 개인 키가 우선 적용됩니다
                    </span>
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[12px] font-bold text-[#1B64DA] inline-flex items-center gap-1 hover:underline"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>API 키 발급</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>

                  {settings.geminiApiKey && (
                    <div className="bg-[#F9FAFB] rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[12px] min-w-0 flex-1">
                        <span className="px-2 py-0.5 rounded-md bg-[#E8F3FF] text-[#1B64DA] font-bold shrink-0 whitespace-nowrap">
                          현재 모델
                        </span>
                        <span className="font-mono font-bold text-[#191F28] break-all min-w-0">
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
                            message:
                              '개인 Gemini API 키가 해제되어 청년부 공용 AI로 전환되었습니다.',
                          });
                        }}
                        className="text-[12px] font-semibold text-[#F04452] whitespace-nowrap shrink-0 hover:underline"
                      >
                        개인 키 해제
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showApiKey ? 'text' : 'password'}
                        value={geminiKeyInput}
                        onChange={(e) => setGeminiKeyInput(e.target.value)}
                        placeholder="AIzaSy... 개인 API 키 입력"
                        className="w-full h-11 pl-3.5 pr-10 rounded-xl bg-[#F9FAFB] text-[16px] sm:text-[13.5px] text-[#191F28] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6] font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8B95A1] hover:text-[#4E5968]"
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
                      className="h-11 px-4 rounded-xl bg-[#191F28] text-[#FFFFFF] text-[12.5px] font-bold flex items-center justify-center gap-1.5 shrink-0 active:scale-[0.97] disabled:opacity-50"
                    >
                      {isFetchingModels ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>모델 불러오기</span>
                    </button>
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-[#E5E8EB]">
                    <select
                      value={geminiModelInput}
                      onChange={(e) => setGeminiModelInput(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl bg-[#F9FAFB] text-[13px] font-bold text-[#191F28] focus:outline-none focus:ring-2 focus:ring-[#3182F6]"
                    >
                      {availableModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={isTestingModel || isFetchingModels}
                        onClick={handleVerifyAndPinModel}
                        className="w-full sm:w-auto min-h-10 py-2 px-4 rounded-xl bg-[#EEF5FF] text-[#1B64DA] text-[13px] font-bold flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.97] disabled:opacity-50"
                      >
                        {isTestingModel ? (
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        ) : (
                          <Pin className="w-4 h-4 shrink-0" />
                        )}
                        <span>개인 키 · 모델 검증 저장</span>
                      </button>

                      {isPinnedModel && (
                        <span className="text-[12px] font-bold text-[#1B64DA] flex items-center gap-1 whitespace-nowrap">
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
          <div className="space-y-3">
            {/* 현재 저장된 전체 데이터 현황 */}
            <div className="bg-[#F9FAFB] rounded-2xl p-4 space-y-2">
              <div className="text-[12.5px] font-bold text-[#4E5968]">
                현재 저장된 전체 데이터 현황
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-[#8B95A1]">장부 거래</div>
                  <div className="text-[14px] font-bold text-[#191F28]">
                    {dataSummary.transactionCount}건
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-[#8B95A1]">목장 현황</div>
                  <div className="text-[14px] font-bold text-[#191F28]">
                    {dataSummary.mokjangCount}개
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-[#8B95A1]">연간 예산안</div>
                  <div className="text-[14px] font-bold text-[#191F28]">
                    {dataSummary.annualBudgetCount}건
                  </div>
                </div>
                <div className="bg-[#FFFFFF] rounded-xl px-3 py-2">
                  <div className="text-[11px] text-[#8B95A1]">행사 청구서</div>
                  <div className="text-[14px] font-bold text-[#191F28]">
                    {dataSummary.retreatBudgetCount}건
                  </div>
                </div>
              </div>
            </div>

            {/* 구글 시트 일원화 백업 바로가기 */}
            <div className="bg-[#E8F3FF] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-bold text-[#1B64DA]">
                  구글 시트 통합 백업
                </div>
                <div className="text-[12px] text-[#4E5968] mt-0.5">
                  어려운 파일 관리 없이 장부·영수증·목장·예산안을 구글 시트 한 곳에 백업하세요.
                </div>
              </div>
              {googleSession && hasLinkedSheet ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleClickGooglePush}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#3182F6] text-[#FFFFFF] text-[12.5px] font-bold flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap active:scale-[0.97]"
                >
                  <CloudUpload className="w-4 h-4 shrink-0" />
                  <span>지금 시트로 백업</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('connection')}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#3182F6] text-[#FFFFFF] text-[12.5px] font-bold shrink-0 whitespace-nowrap active:scale-[0.97]"
                >
                  구글 시트 연결하기 →
                </button>
              )}
            </div>

            {/* 전체 데이터 일괄 초기화 */}
            <div className="bg-[#FFEEF0]/70 rounded-2xl p-4 space-y-3 border border-[#F04452]/20">
              <div>
                  <div className="text-[14px] font-bold text-[#F04452] flex items-center gap-1.5">
                    <Rocket className="w-4 h-4 shrink-0" />
                    <span>{activeFiscalYear}년 회기 데이터 일괄 초기화</span>
                  </div>
                  <div className="text-[12px] text-[#4E5968] mt-0.5 break-words [word-break:keep-all]">
                    현재 선택된 {activeFiscalYear}년 장부·영수증·목장·연간예산안·특별예산 청구서만 비웁니다. (다른 회계연도 데이터는 보존됩니다)
                  </div>
              </div>

              <div className="bg-[#FFFFFF] rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                <span className="text-[12px] font-semibold text-[#4E5968]">
                  초기화 후 시작 이월금 (선택)
                </span>
                <div className="flex items-center justify-end gap-1 w-full sm:w-auto">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={carryoverStr}
                    onChange={(e) => {
                      const n = parseDigits(e.target.value);
                      setCarryoverStr(n > 0 ? formatNumber(n) : '');
                    }}
                    placeholder="0"
                    className="w-full sm:w-28 min-w-0 text-right font-bold text-[14px] text-[#191F28] bg-transparent focus:outline-none tabular-nums"
                  />
                  <span className="text-[13px] font-bold text-[#191F28] shrink-0">
                    원
                  </span>
                </div>
              </div>

              <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#4E5968] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={keepConnectionsOnReset}
                  onChange={(e) => setKeepConnectionsOnReset(e.target.checked)}
                  className="w-4 h-4 accent-[#3182F6] rounded"
                />
                <span>구글 시트 연결 · AI API 키 · 부서명/결재선은 유지</span>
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
                <div className="bg-[#FFFFFF] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12.5px] font-bold text-[#F04452]">
                    정말 장부·목장·예산안을 모두 비울까요?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmResetStep(false)}
                      className="px-3 py-1.5 rounded-lg bg-[#F2F4F6] text-[#4E5968] text-[12px] font-semibold"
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
                          message:
                            '장부·목장·연간예산안·청구서 데이터가 모두 초기화되었습니다.',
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="bg-[#F9FAFB] rounded-2xl p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#191F28]">
                    월별 장부 엑셀(CSV)
                  </div>
                  <div className="text-[11.5px] text-[#8B95A1]">
                    선택 월 내역 다운로드
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onExportCsv}
                  className="px-3 py-2 rounded-xl bg-[#FFFFFF] text-[#191F28] text-[12px] font-semibold flex items-center gap-1 shrink-0 active:scale-[0.97]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#3182F6]" />
                  <span>저장</span>
                </button>
              </div>

              <div className="bg-[#F9FAFB] rounded-2xl p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#4E5968]">
                    샘플 데이터 복원
                  </div>
                  <div className="text-[11.5px] text-[#8B95A1]">
                    체험용 전체 샘플 불러오기
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onResetSampleData();
                    setConfirmResetStep(false);
                    setFeedback({
                      tone: 'info',
                      message:
                        '전체 샘플 데이터(장부·목장·예산안)가 복원되었습니다.',
                    });
                  }}
                  className="px-3 py-2 rounded-xl bg-[#E5E8EB] text-[#4E5968] text-[12px] font-bold flex items-center gap-1 shrink-0 active:scale-[0.97]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>복원</span>
                </button>
              </div>
            </div>

            {/* 오프라인 JSON 파일 백업/복원 (접이식 고급 메뉴) */}
            <div className="bg-[#F9FAFB] rounded-2xl p-4">
              <button
                type="button"
                onClick={() => setShowAdvancedFileBackup((p) => !p)}
                className="w-full flex items-center justify-between text-[12.5px] font-semibold text-[#8B95A1]"
              >
                <span>고급: 오프라인 백업 파일(JSON) 저장·복원</span>
                {showAdvancedFileBackup ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showAdvancedFileBackup && (
                <div className="mt-3 pt-3 border-t border-[#E5E8EB] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-[#4E5968]">
                    구글 시트 없이 기기에 직접 백업 파일을 보관할 때 사용합니다.
                  </span>
                  <div className="flex items-center gap-2">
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
                      className="px-3 py-1.5 rounded-xl bg-[#FFFFFF] text-[#191F28] text-[12px] font-semibold flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>파일 저장</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => jsonInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-xl bg-[#E5E8EB] text-[#191F28] text-[12px] font-semibold flex items-center gap-1"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>파일 복원</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </TdsDialog>
  );
};
