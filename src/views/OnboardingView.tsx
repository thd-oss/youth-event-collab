import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  Clock,
  Copy,
  FolderKanban,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AppSnapshot } from '../types/domain';
import {
  PendingAccessState,
  PendingGoogleProfile,
  RepositoryMode,
} from '../repositories/DataRepository';
import {
  extractWorkspaceFolderIdFromUrl,
  getStoredWorkspaceFolderId,
} from '../utils/appEdition';
import {
  getEffectiveUnifiedGoogleClientId,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar, RolePill } from '../components/UiPrimitives';

interface OnboardingViewProps {
  mode: RepositoryMode;
  snapshot: AppSnapshot;
  activeTermId: string;
  pendingGoogleProfile?: PendingGoogleProfile | null;
  pendingAccessState?: PendingAccessState | null;
  onGoogleLogin: () => Promise<void>;
  onJoinInvite: (params: {
    inviteCode: string;
    name: string;
    email: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onRefreshAccessStatus?: () => Promise<void>;
  onConnectWorkspaceFolder?: (folderIdOrUrl: string) => Promise<void>;
  onSignOutGoogle?: () => Promise<void>;
  onDemoEnterAsMember?: (memberId: string) => Promise<void>;
}

const CORE_FEATURE_CHIPS = [
  { icon: CalendarDays, label: '연간·공정표', colorClass: 'text-[#3182F6]' },
  { icon: Users, label: 'TF·임원 협업', colorClass: 'text-[#7C3AED]' },
  { icon: Bell, label: '일정 알림', colorClass: 'text-[#00A870]' },
] as const;

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mi = String(dt.getMinutes()).padStart(2, '0');
  return `${mm}.${dd} ${hh}:${mi}`;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  mode,
  snapshot,
  activeTermId,
  pendingGoogleProfile = null,
  pendingAccessState = null,
  onGoogleLogin,
  onJoinInvite,
  onRefreshAccessStatus,
  onConnectWorkspaceFolder,
  onSignOutGoogle,
  onDemoEnterAsMember,
}) => {
  const [unifiedConfig, updateUnifiedConfig] = useUnifiedApiConfig();
  const effectiveGoogleClientId =
    unifiedConfig.googleClientId || getEffectiveUnifiedGoogleClientId();

  const [inviteCode, setInviteCode] = useState(
    mode === 'local_demo' ? snapshot.inviteCodes[0]?.code || 'YOUTH2026' : ''
  );
  const [name, setName] = useState(
    pendingAccessState?.name || pendingGoogleProfile?.name || ''
  );
  const [email, setEmail] = useState(
    pendingAccessState?.email || pendingGoogleProfile?.email || ''
  );
  const [memberSearch, setMemberSearch] = useState('');
  const [clientIdDraft, setClientIdDraft] = useState(effectiveGoogleClientId);
  const [editingClientId, setEditingClientId] = useState(false);
  const [originCopied, setOriginCopied] = useState(false);
  const [folderInput, setFolderInput] = useState('');
  const [connectingFolder, setConnectingFolder] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isGoogleDirect = mode === 'google_direct';
  const showDemoSelector = mode === 'local_demo' && Boolean(onDemoEnterAsMember);
  const storedFolderId = getStoredWorkspaceFolderId();
  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (pendingAccessState) {
      setEmail(pendingAccessState.email);
      setName((prev) => prev.trim() || pendingAccessState.name || '');
      setAvatarLoadError(false);
    } else if (pendingGoogleProfile) {
      setEmail(pendingGoogleProfile.email);
      setName((prev) => prev.trim() || pendingGoogleProfile.name || '');
    }
  }, [pendingAccessState, pendingGoogleProfile]);

  const visibleDemoMembers = snapshot.members.filter((m) =>
    !memberSearch.trim()
      ? true
      : m.name.toLowerCase().includes(memberSearch.trim().toLowerCase())
  );

  const handleSaveClientId = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = clientIdDraft.trim();
    if (!trimmed) {
      setError('Google OAuth Client ID를 입력해 주세요.');
      return;
    }
    updateUnifiedConfig({ googleClientId: trimmed });
    setEditingClientId(false);
  };

  const handleCopyOrigin = async () => {
    if (!currentOrigin) return;
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setOriginCopied(true);
      window.setTimeout(() => setOriginCopied(false), 2000);
    } catch {
      setError('클립보드 복사에 실패했습니다.');
    }
  };

  const handleTriggerGoogleLogin = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      await onGoogleLogin();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Google 로그인에 실패했습니다.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleConnectFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onConnectWorkspaceFolder) return;
    setError(null);
    const extracted = extractWorkspaceFolderIdFromUrl(folderInput);
    if (!extracted) {
      setError('유효한 Google Drive 폴더 URL 또는 ID를 입력해 주세요.');
      return;
    }
    setConnectingFolder(true);
    try {
      await onConnectWorkspaceFolder(folderInput.trim());
      setFolderInput('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '공유 폴더 연결에 실패했습니다.'
      );
    } finally {
      setConnectingFolder(false);
    }
  };

  const handleRefreshStatusClick = async () => {
    if (!onRefreshAccessStatus) return;
    setError(null);
    setRefreshingStatus(true);
    try {
      await onRefreshAccessStatus();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '승인 상태 확인에 실패했습니다.'
      );
    } finally {
      setRefreshingStatus(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const resolvedEmail =
      pendingAccessState?.email ||
      pendingGoogleProfile?.email ||
      email.trim() ||
      `${name.trim()}@youth.church`;
    if (!inviteCode.trim() || !name.trim()) {
      setError('초대 코드와 이름을 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onJoinInvite({
        inviteCode,
        name,
        email: resolvedEmail,
      });
      if (!res.ok) {
        setError(res.error || '합류에 실패했습니다.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const modeBadge = isGoogleDirect
    ? { dot: 'bg-[#00A870]', label: '실시간 Google Drive 협업' }
    : mode === 'supabase'
    ? { dot: 'bg-[#3182F6]', label: '실시간 협업 워크스페이스' }
    : { dot: 'bg-[#3182F6]', label: '체험 모드 · 로컬 저장' };

  const renderFeatureChips = () => (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5 border-t border-[#F2F4F6] pt-4 text-[11.5px] font-semibold text-[#4E5968]">
      {CORE_FEATURE_CHIPS.map(({ icon: Icon, label, colorClass }) => (
        <span
          key={label}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#F7F8FA] px-2.5 py-1"
        >
          <Icon className={`h-3.5 w-3.5 shrink-0 ${colorClass}`} />
          <span>{label}</span>
        </span>
      ))}
    </div>
  );

  const renderFolderConnectDisclosure = (summaryText: string) =>
    onConnectWorkspaceFolder ? (
      <details className="tds-details mt-4">
        <summary>
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[#4E5968]" />
            <span>{summaryText}</span>
          </span>
        </summary>
        <form
          onSubmit={(e) => void handleConnectFolderSubmit(e)}
          className="flex flex-col gap-2 border-t border-[#E5E8EB] p-3 @min-[340px]:flex-row"
        >
          <input
            type="text"
            value={folderInput}
            onChange={(e) => setFolderInput(e.target.value)}
            aria-label="공유 Google Drive 폴더 URL 또는 ID"
            placeholder="Drive 폴더 URL 또는 ID"
            className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6]"
          />
          <button
            type="submit"
            disabled={connectingFolder}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B] disabled:opacity-60"
          >
            {connectingFolder ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
            ) : null}
            <span>연결</span>
          </button>
        </form>
      </details>
    ) : null;

  return (
    <div className="min-h-dvh bg-[#F2F4F6] px-4 py-8 sm:py-12 md:py-14">
      <div className={showDemoSelector ? 'mx-auto max-w-4xl' : 'mx-auto max-w-md'}>
        <div className="mb-7 text-center sm:mb-9">
          <div className="text-ko-wrap mx-auto mb-3 inline-flex max-w-full items-center gap-2 rounded-full border border-[#E5E8EB] bg-white px-3 py-1 text-[12px] font-medium text-[#4E5968]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${modeBadge.dot}`}
            />
            <span className="min-w-0">{modeBadge.label}</span>
          </div>
          <h1 className="text-ko-wrap text-[24px] font-bold tracking-tight text-[#191F28] sm:text-[30px]">
            {snapshot.workspace.name}
          </h1>
        </div>

        {/* ============================================================ */}
        {/* 정식 실사용 모드 (Google Direct · 무서버 Drive/Sheets SSOT)  */}
        {/* ============================================================ */}
        {isGoogleDirect ? (
          <section className="@container min-w-0 rounded-2xl border border-[#E5E8EB] bg-white p-5 sm:rounded-3xl sm:p-6">
            {/* Case 1: Google OAuth Client ID 미등록(또는 수정) */}
            {!effectiveGoogleClientId || editingClientId ? (
              <form onSubmit={handleSaveClientId} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-[#191F28]">
                    <KeyRound className="h-4.5 w-4.5 shrink-0 text-[#3182F6]" />
                    <span className="text-ko-wrap">Google OAuth 연결</span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11px] font-bold text-[#1B64DA]">
                    1회 설정
                  </span>
                </div>

                {currentOrigin && (
                  <div className="rounded-2xl border border-[#E5E8EB] bg-[#F9FAFB] p-3">
                    <p className="text-[11px] font-semibold text-[#6B7684]">
                      승인된 JavaScript 원본
                    </p>
                    <div className="mt-1.5 flex min-w-0 items-center justify-between gap-2">
                      <code className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[#191F28]">
                        {currentOrigin}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyOrigin()}
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                          originCopied
                            ? 'border-[#A7F3D0] bg-[#E6F9F1] text-[#007A52]'
                            : 'border-[#E5E8EB] bg-white text-[#333D4B] hover:border-[#3182F6] hover:text-[#1B64DA]'
                        }`}
                      >
                        {originCopied ? (
                          <>
                            <Check className="h-3 w-3 shrink-0" />
                            <span>복사됨</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3 shrink-0" />
                            <span>복사</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <div className="min-w-0">
                  <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                    Google OAuth Client ID
                  </label>
                  <input
                    type="text"
                    value={clientIdDraft}
                    onChange={(e) => setClientIdDraft(e.target.value)}
                    placeholder="123456789-xxxx.apps.googleusercontent.com"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[13.5px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                  />
                </div>

                {error && (
                  <p
                    role="alert"
                    className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                  >
                    {error}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {editingClientId && effectiveGoogleClientId && (
                    <button
                      type="button"
                      onClick={() => {
                        setClientIdDraft(effectiveGoogleClientId);
                        setEditingClientId(false);
                        setError(null);
                      }}
                      className="min-h-[44px] shrink-0 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#4E5968] transition hover:bg-[#F9FAFB]"
                    >
                      취소
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#1B64DA]"
                  >
                    <span>저장 후 계속</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>

                {renderFeatureChips()}
              </form>
            ) : pendingAccessState ? (
              /* 최우선 Case: 개인 Google 로그인 완료 · 관리자 접근 승인 대기 / 보류 */
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-[#191F28]">
                    {pendingAccessState.status === 'rejected' ? (
                      <AlertCircle className="h-4.5 w-4.5 shrink-0 text-[#F04452]" />
                    ) : (
                      <Clock className="h-4.5 w-4.5 shrink-0 text-[#D97706]" />
                    )}
                    <span className="text-ko-wrap">
                      {pendingAccessState.status === 'rejected'
                        ? '접근 보류'
                        : '접근 승인 대기 중'}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold ${
                      pendingAccessState.status === 'rejected'
                        ? 'bg-[#FFF0F1] text-[#C81E2B]'
                        : 'bg-[#FEF3C7] text-[#B45309]'
                    }`}
                  >
                    {pendingAccessState.status === 'rejected'
                      ? '접근 보류'
                      : '승인 대기 중'}
                  </span>
                </div>

                <div
                  className={`flex min-w-0 items-center gap-3 rounded-2xl border px-3.5 py-3 ${
                    pendingAccessState.status === 'rejected'
                      ? 'border-[#FECDD3] bg-[#FFF8F8]'
                      : 'border-[#FDE68A] bg-[#FFFDF5]'
                  }`}
                >
                  {pendingAccessState.picture && !avatarLoadError ? (
                    <img
                      src={pendingAccessState.picture}
                      alt={pendingAccessState.name || pendingAccessState.email}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarLoadError(true)}
                      className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-[#E5E8EB]"
                    />
                  ) : (
                    <MemberAvatar
                      name={pendingAccessState.name || pendingAccessState.email}
                      colorToken={
                        pendingAccessState.status === 'rejected' ? 'rose' : 'amber'
                      }
                      size="sm"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-[#191F28]">
                        {pendingAccessState.name || 'Google 계정'}
                      </span>
                      {formatShortTimestamp(pendingAccessState.requestedAt) && (
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[#8B95A1] tabular-nums">
                          {formatShortTimestamp(pendingAccessState.requestedAt)} 요청
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[12px] text-[#4E5968]">
                      {pendingAccessState.email}
                    </p>
                  </div>
                </div>

                {error && (
                  <p
                    role="alert"
                    className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                  >
                    {error}
                  </p>
                )}

                {onRefreshAccessStatus && (
                  <button
                    type="button"
                    disabled={refreshingStatus}
                    onClick={() => void handleRefreshStatusClick()}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#3182F6] px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-[#1B64DA] disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-4 w-4 shrink-0 ${
                        refreshingStatus ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="text-ko-wrap">승인 상태 다시 확인</span>
                  </button>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3 text-[12px]">
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleTriggerGoogleLogin()}
                    className="whitespace-nowrap font-semibold text-[#4E5968] hover:text-[#191F28] disabled:opacity-50"
                  >
                    다른 Google 계정으로 로그인
                  </button>
                  {onSignOutGoogle && (
                    <button
                      type="button"
                      onClick={() => void onSignOutGoogle()}
                      className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#8B95A1] hover:text-[#C81E2B]"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>로그아웃</span>
                    </button>
                  )}
                </div>

                <details className="tds-details">
                  <summary>
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#4E5968]" />
                      <span>초대 코드·공유 폴더 직접 연결</span>
                    </span>
                  </summary>
                  <div className="space-y-3 border-t border-[#E5E8EB] p-3">
                    {onConnectWorkspaceFolder && (
                      <form
                        onSubmit={(e) => void handleConnectFolderSubmit(e)}
                        className="flex flex-col gap-2 @min-[340px]:flex-row"
                      >
                        <input
                          type="text"
                          value={folderInput}
                          onChange={(e) => setFolderInput(e.target.value)}
                          aria-label="공유 Google Drive 폴더 URL 또는 ID"
                          placeholder="Drive 폴더 URL 또는 ID"
                          className="min-w-0 flex-1 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6]"
                        />
                        <button
                          type="submit"
                          disabled={connectingFolder}
                          className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-semibold text-white transition hover:bg-[#333D4B] disabled:opacity-60"
                        >
                          {connectingFolder ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                          ) : null}
                          <span>폴더 연결</span>
                        </button>
                      </form>
                    )}

                    <form
                      onSubmit={handleJoinSubmit}
                      className="space-y-2 border-t border-[#F2F4F6] pt-3"
                    >
                      <div className="grid grid-cols-1 gap-2 @min-[340px]:grid-cols-2">
                        <input
                          type="text"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value)}
                          aria-label="청년부 초대 코드"
                          placeholder="초대 코드"
                          className="min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] font-semibold uppercase tracking-wider text-[#191F28] outline-none focus:border-[#3182F6]"
                        />
                        <input
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          aria-label="이름"
                          placeholder="이름"
                          className="min-w-0 rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex min-h-[38px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#D4E6FF] bg-[#EEF5FF] px-3 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-60"
                      >
                        <span>초대 코드로 합류</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    </form>
                  </div>
                </details>
              </div>
            ) : pendingGoogleProfile ? (
              /* Case 3: 개인 Google 로그인 완료 + 아직 멤버 미등록 */
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#D1FAE5] bg-[#F3FBF7] px-3.5 py-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <MemberAvatar
                      name={pendingGoogleProfile.name || pendingGoogleProfile.email}
                      colorToken="emerald"
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-[#191F28]">
                          {pendingGoogleProfile.name || 'Google 계정'}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                          인증됨
                        </span>
                      </div>
                      <p className="truncate text-[12px] text-[#4E5968]">
                        {pendingGoogleProfile.email}
                      </p>
                    </div>
                  </div>
                </div>

                <form onSubmit={handleJoinSubmit} className="space-y-3">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                      청년부 초대 코드
                    </label>
                    <input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="임원에게 전달받은 초대 코드"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold uppercase tracking-wider text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 @min-[360px]:grid-cols-2">
                    <div className="min-w-0">
                      <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                        이름
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="홍길동"
                        className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                        Google 이메일
                      </label>
                      <input
                        type="email"
                        value={pendingGoogleProfile.email}
                        readOnly
                        aria-readonly="true"
                        className="w-full cursor-not-allowed rounded-xl border border-[#E5E8EB] bg-[#F2F4F6] px-3.5 py-2.5 text-[13.5px] text-[#4E5968] outline-none"
                      />
                    </div>
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                    >
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#3182F6] px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-[#1B64DA] disabled:opacity-60"
                  >
                    <span className="text-ko-wrap">초대 코드로 합류</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F2F4F6] pt-3 text-[12px]">
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleTriggerGoogleLogin()}
                    className="whitespace-nowrap font-semibold text-[#4E5968] hover:text-[#191F28] disabled:opacity-50"
                  >
                    다른 Google 계정으로 변경
                  </button>
                  {onSignOutGoogle && (
                    <button
                      type="button"
                      onClick={() => void onSignOutGoogle()}
                      className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#8B95A1] hover:text-[#C81E2B]"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>로그아웃</span>
                    </button>
                  )}
                </div>

                {renderFolderConnectDisclosure('다른 공유 폴더로 연결')}
              </div>
            ) : (
              /* Case 2: Client ID 준비됨 + Google 미로그인 */
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-[#191F28]">
                    <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[#3182F6]" />
                    <span className="text-ko-wrap">리더십 로그인</span>
                  </div>
                  {storedFolderId && (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52]">
                      <Check className="h-3 w-3 shrink-0" />
                      <span>공유 폴더 연결됨</span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleTriggerGoogleLogin()}
                  className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#191F28] px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-[#333D4B] disabled:opacity-60"
                >
                  {googleBusy ? (
                    <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                  )}
                  <span className="text-ko-wrap">Google 계정으로 로그인</span>
                </button>

                {error && (
                  <p
                    role="alert"
                    className="text-ko-wrap mt-3 rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                  >
                    {error}
                  </p>
                )}

                {renderFolderConnectDisclosure('공유 폴더 링크로 연결')}

                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setClientIdDraft(effectiveGoogleClientId);
                      setEditingClientId(true);
                      setError(null);
                    }}
                    className="whitespace-nowrap text-[11.5px] font-medium text-[#8B95A1] hover:text-[#4E5968]"
                  >
                    OAuth Client ID 변경
                  </button>
                </div>

                {renderFeatureChips()}
              </div>
            )}
          </section>
        ) : (
          /* ============================================================ */
          /* 기존 데모 / Supabase 모드                                     */
          /* ============================================================ */
          <div
            className={
              showDemoSelector
                ? 'grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2'
                : 'space-y-4'
            }
          >
            {/* 로그인 & 초대 코드 합류 */}
            <section className="@container min-w-0 rounded-2xl border border-[#E5E8EB] bg-white p-5 sm:rounded-3xl sm:p-6">
              <div className="flex items-center gap-2 text-[16px] font-bold text-[#191F28]">
                <KeyRound className="h-4.5 w-4.5 shrink-0 text-[#4E5968]" />
                <span className="text-ko-wrap">리더십 로그인 및 합류</span>
              </div>

              <button
                type="button"
                disabled={googleBusy}
                onClick={() => void handleTriggerGoogleLogin()}
                className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#191F28] px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-[#333D4B] disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span className="text-ko-wrap">
                  {mode === 'supabase'
                    ? 'Google 계정으로 로그인'
                    : 'Google 로그인 체험 (대표 계정)'}
                </span>
              </button>

              <div className="my-5 flex items-center gap-3 text-[12px] text-[#8B95A1]">
                <div className="h-px flex-1 bg-[#E5E8EB]" />
                <span className="whitespace-nowrap">또는 초대 코드로 합류</span>
                <div className="h-px flex-1 bg-[#E5E8EB]" />
              </div>

              <form onSubmit={handleJoinSubmit} className="space-y-3">
                <div className="min-w-0">
                  <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                    청년부 초대 코드
                  </label>
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="예: YOUTH2026"
                    className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] font-semibold uppercase tracking-wider text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 @min-[360px]:grid-cols-2">
                  <div className="min-w-0">
                    <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                      이름
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="홍길동"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-1 block text-[12px] font-semibold text-[#4E5968]">
                      이메일 (선택)
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="leader@gmail.com"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3.5 py-2.5 text-[14px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                </div>

                {error && (
                  <p
                    role="alert"
                    className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#3182F6] px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-[#1B64DA] disabled:opacity-60"
                >
                  <span className="text-ko-wrap">초대 코드로 합류하기</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </form>

              {!showDemoSelector && renderFeatureChips()}
            </section>

            {/* 데모 모드: 역할별 바로 체험 선택 카드 */}
            {showDemoSelector && onDemoEnterAsMember && (
              <section className="@container min-w-0 rounded-2xl border border-[#E5E8EB] bg-white p-5 sm:rounded-3xl sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-[#191F28]">
                    <Users className="h-4.5 w-4.5 shrink-0 text-[#4E5968]" />
                    <span className="text-ko-wrap">역할별 데모 체험</span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-[#EEF5FF] px-2 py-0.5 text-[11.5px] font-bold text-[#1B64DA] tabular-nums">
                    {snapshot.members.length}명
                  </span>
                </div>

                {snapshot.members.length > 6 && (
                  <div className="mt-3.5">
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      aria-label="데모 멤버 이름 검색"
                      placeholder="이름 검색 (예: 손유랑, 김송연)"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                )}

                <div className="scrollable-panel mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {visibleDemoMembers.map((member) => {
                    const standingRoles = getMemberStandingRoles(
                      snapshot,
                      activeTermId,
                      member.id
                    );
                    const tfCount = snapshot.tfAssignments.filter(
                      (a) => a.memberId === member.id
                    ).length;
                    return (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => void onDemoEnterAsMember(member.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-left transition hover:border-[#3182F6] hover:bg-[#FAFBFD]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <MemberAvatar
                            name={member.name}
                            colorToken={member.avatarColor}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-[#191F28]">
                                {member.name}
                              </span>
                              {standingRoles.length > 0 ? (
                                standingRoles.map((role) => (
                                  <RolePill
                                    key={role.id}
                                    label={role.name}
                                    colorToken={role.colorToken}
                                  />
                                ))
                              ) : (
                                <RolePill label="리더십" colorToken="slate" />
                              )}
                            </div>
                            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-[#6B7684]">
                              <span className="shrink-0 whitespace-nowrap tabular-nums">
                                참여 TF {tfCount}개
                              </span>
                              <span aria-hidden="true" className="shrink-0 text-[#D1D6DB]">
                                ·
                              </span>
                              <span className="min-w-0 truncate">{member.email}</span>
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-[#8B95A1]" />
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
