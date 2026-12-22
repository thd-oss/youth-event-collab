import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  Clock,
  Copy,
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
  RememberedAccountInfo,
  RepositoryMode,
} from '../repositories/DataRepository';
import {
  getEffectiveUnifiedGoogleClientId,
  useUnifiedApiConfig,
} from '../utils/unifiedApiConfig';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar, RolePill } from '../components/UiPrimitives';
import { AppBrandMark } from '../components/AppBrandMark';

interface OnboardingViewProps {
  mode: RepositoryMode;
  snapshot: AppSnapshot;
  activeTermId: string;
  pendingGoogleProfile?: PendingGoogleProfile | null;
  pendingAccessState?: PendingAccessState | null;
  rememberedAccount?: RememberedAccountInfo | null;
  bootNetworkError?: string | null;
  onGoogleLogin: () => Promise<void>;
  onRetryBootSync?: () => Promise<void>;
  onContinueOffline?: () => void;
  onJoinInvite: (params: {
    inviteCode: string;
    name: string;
    email: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onRefreshAccessStatus?: () => Promise<void>;
  onUpdatePendingAccessName?: (displayName: string) => Promise<void>;
  onSignOutGoogle?: () => Promise<void>;
  onDemoEnterAsMember?: (memberId: string) => Promise<void>;
}

const CORE_FEATURE_CHIPS = [
  { icon: CalendarDays, label: '연간·공정표', colorClass: 'text-brand-primary' },
  { icon: Users, label: 'TF·임원 협업', colorClass: 'text-gold-ink' },
  { icon: Bell, label: '일정 알림', colorClass: 'text-[#007A52]' },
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
  rememberedAccount = null,
  bootNetworkError = null,
  onGoogleLogin,
  onRetryBootSync,
  onContinueOffline,
  onJoinInvite,
  onRefreshAccessStatus,
  onUpdatePendingAccessName,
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
  const [originCopied, setOriginCopied] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [realNameDraft, setRealNameDraft] = useState(
    pendingAccessState?.name || ''
  );
  const [savingRealName, setSavingRealName] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [retryingBoot, setRetryingBoot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isGoogleDirect = mode === 'google_direct';
  const showDemoSelector = mode === 'local_demo' && Boolean(onDemoEnterAsMember);
  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    if (pendingAccessState) {
      setEmail(pendingAccessState.email);
      setName((prev) => prev.trim() || pendingAccessState.name || '');
      setRealNameDraft(pendingAccessState.name || '');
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

  const handleRetryBootClick = async () => {
    if (!onRetryBootSync) return;
    setError(null);
    setRetryingBoot(true);
    try {
      await onRetryBootSync();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '다시 연결하지 못했습니다.'
      );
    } finally {
      setRetryingBoot(false);
    }
  };

  const handleSaveRealName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdatePendingAccessName) return;
    const trimmed = realNameDraft.trim();
    if (!trimmed) {
      setError('청년부 실명을 입력해 주세요.');
      return;
    }
    setError(null);
    setSavingRealName(true);
    try {
      await onUpdatePendingAccessName(trimmed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '실명 저장에 실패했습니다.'
      );
    } finally {
      setSavingRealName(false);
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
    ? { dot: 'bg-[#00A870]', label: '리더십 보안 협업 허브' }
    : mode === 'supabase'
    ? { dot: 'bg-brand-primary', label: '실시간 협업 워크스페이스' }
    : { dot: 'bg-brand-primary', label: '체험 모드 · 로컬 저장' };

  const renderFeatureChips = () => (
    <div className="mt-t4 flex flex-wrap items-center justify-center gap-t2 border-t border-surface-canvas pt-4 text-[11.5px] font-semibold text-ink-secondary">
      {CORE_FEATURE_CHIPS.map(({ icon: Icon, label, colorClass }) => (
        <span
          key={label}
          className="inline-flex items-center gap-t1 whitespace-nowrap rounded-full bg-surface-subtle px-2.5 py-1"
        >
          <Icon className={`h-3.5 w-3.5 shrink-0 ${colorClass}`} />
          <span>{label}</span>
        </span>
      ))}
    </div>
  );

  return (
    <div className="min-h-dvh bg-surface-canvas px-4 py-8 sm:py-12 md:py-14">
      <div className={showDemoSelector ? 'mx-auto max-w-4xl' : 'mx-auto max-w-md'}>
        <div className="mb-t5 text-center">
          <AppBrandMark
            variant="symbol"
            className="mx-auto mb-t3 h-14 w-14"
          />
          <h1 className="text-ko-wrap text-[24px] font-extrabold tracking-tight text-ink-primary sm:text-[28px]">
            빵빵한 청년부
          </h1>
          <p className="mt-t1 text-[11px] font-bold tracking-[0.16em] text-gold-ink">
            FULL OF GRACE
          </p>
          <div className="text-ko-wrap mx-auto mt-t3 inline-flex max-w-full items-center gap-t2 rounded-full border border-line bg-white px-3 py-1 text-[12px] font-medium text-ink-secondary">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${modeBadge.dot}`}
            />
            <span className="min-w-0">{modeBadge.label}</span>
          </div>
        </div>

        {/* ============================================================ */}
        {/* 정식 실사용 모드 (Google Direct · 무서버 Drive/Sheets SSOT)  */}
        {/* ============================================================ */}
        {isGoogleDirect ? (
          <section className="@container min-w-0 rounded-2xl border border-line bg-white p-t4 sm:rounded-3xl">
            {/* Case 1: Google OAuth Client ID 미등록 (로컬/미설정 폴백) */}
            {!effectiveGoogleClientId ? (
              <form onSubmit={handleSaveClientId} className="space-y-t4">
                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <div className="flex min-w-0 items-center gap-t2 text-[16px] font-bold text-ink-primary">
                    <KeyRound className="h-4.5 w-4.5 shrink-0 text-brand-primary" />
                    <span className="text-ko-wrap">Google OAuth 연결</span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-primary">
                    1회 설정
                  </span>
                </div>

                {currentOrigin && (
                  <div className="rounded-2xl border border-line bg-surface-subtle p-t3">
                    <p className="text-[11px] font-semibold text-ink-muted">
                      승인된 JavaScript 원본
                    </p>
                    <div className="mt-t2 flex min-w-0 items-center justify-between gap-t2">
                      <code className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-primary">
                        {currentOrigin}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyOrigin()}
                        className={`inline-flex shrink-0 items-center gap-t1 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition ${
                          originCopied
                            ? 'border-[#A7F3D0] bg-[#E6F9F1] text-[#007A52]'
                            : 'border-line bg-white text-ink-secondary hover:border-brand-primary hover:text-brand-primary'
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
                  <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                    Google OAuth Client ID
                  </label>
                  <input
                    type="text"
                    value={clientIdDraft}
                    onChange={(e) => setClientIdDraft(e.target.value)}
                    placeholder="123456789-xxxx.apps.googleusercontent.com"
                    className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[13.5px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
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

                <button
                  type="submit"
                  className="flex min-h-[44px] w-full items-center justify-center gap-t2 whitespace-nowrap rounded-xl bg-brand-primary px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-brand-primary-hover"
                >
                  <span>저장 후 계속</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>

                {renderFeatureChips()}
              </form>
            ) : pendingAccessState ? (
              /* 최우선 Case: 개인 Google 로그인 완료 · 관리자 접근 승인 대기 / 보류 */
              <div className="space-y-t4">
                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <div className="flex min-w-0 items-center gap-t2 text-[16px] font-bold text-ink-primary">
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
                  className={`flex min-w-0 items-center gap-t3 rounded-2xl border px-3.5 py-3 ${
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
                      className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-line"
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
                    <div className="flex flex-wrap items-center justify-between gap-x-t2 gap-y-0.5">
                      <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-ink-primary">
                        {pendingAccessState.name || 'Google 계정'}
                      </span>
                      {formatShortTimestamp(pendingAccessState.requestedAt) && (
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-ink-subtle tabular-nums">
                          {formatShortTimestamp(pendingAccessState.requestedAt)} 요청
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[12px] text-ink-secondary">
                      {pendingAccessState.email}
                    </p>
                  </div>
                </div>

                {pendingAccessState.status === 'pending' &&
                  onUpdatePendingAccessName && (
                    <form
                      onSubmit={(e) => void handleSaveRealName(e)}
                      className="space-y-t2 rounded-2xl border border-line bg-surface-subtle p-t3"
                    >
                      <div className="flex items-center justify-between gap-t2">
                        <label
                          htmlFor="pending-real-name-input"
                          className="text-[12px] font-bold text-ink-secondary"
                        >
                          청년부 실명
                        </label>
                        {pendingAccessState.customNameProvided && (
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                            저장됨
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-t2">
                        <input
                          id="pending-real-name-input"
                          type="text"
                          maxLength={40}
                          value={realNameDraft}
                          onChange={(e) => setRealNameDraft(e.target.value)}
                          placeholder="본명 입력 (예: 홍길동)"
                          className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 text-[16px] font-semibold text-ink-primary outline-none focus:border-brand-primary sm:text-[13px]"
                        />
                        <button
                          type="submit"
                          disabled={
                            savingRealName ||
                            !realNameDraft.trim() ||
                            realNameDraft.trim() ===
                              (pendingAccessState.name || '').trim()
                          }
                          className="min-h-[38px] shrink-0 whitespace-nowrap rounded-xl border border-line-strong bg-white px-3.5 py-1.5 text-[12.5px] font-bold text-ink-primary transition hover:bg-surface-canvas disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {savingRealName ? '저장 중...' : '저장'}
                        </button>
                      </div>
                    </form>
                  )}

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
                    className="flex min-h-[46px] w-full items-center justify-center gap-t2 rounded-xl bg-brand-primary px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-brand-primary-hover disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-4 w-4 shrink-0 ${
                        refreshingStatus ? 'animate-spin' : ''
                      }`}
                    />
                    <span className="text-ko-wrap">승인 상태 다시 확인</span>
                  </button>
                )}

                <div className="flex flex-wrap items-center justify-between gap-t2 border-t border-surface-canvas pt-3 text-[12px]">
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleTriggerGoogleLogin()}
                    className="whitespace-nowrap font-semibold text-ink-secondary hover:text-ink-primary disabled:opacity-50"
                  >
                    다른 Google 계정으로 로그인
                  </button>
                  {onSignOutGoogle && (
                    <button
                      type="button"
                      onClick={() => void onSignOutGoogle()}
                      className="inline-flex items-center gap-t1 whitespace-nowrap font-semibold text-ink-subtle hover:text-[#C81E2B]"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>로그아웃</span>
                    </button>
                  )}
                </div>
              </div>
            ) : pendingGoogleProfile ? (
              /* Case 3: 개인 Google 로그인 완료 + 아직 멤버 미등록 */
              <div className="space-y-t4">
                <div className="flex items-center justify-between gap-t2 rounded-2xl border border-[#D1FAE5] bg-[#F3FBF7] px-3.5 py-3">
                  <div className="flex min-w-0 flex-1 items-center gap-t2">
                    <MemberAvatar
                      name={pendingGoogleProfile.name || pendingGoogleProfile.email}
                      colorToken="emerald"
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-t2">
                        <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-ink-primary">
                          {pendingGoogleProfile.name || 'Google 계정'}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#E6F9F1] px-1.5 py-0.5 text-[10.5px] font-bold text-[#007A52]">
                          인증됨
                        </span>
                      </div>
                      <p className="truncate text-[12px] text-ink-secondary">
                        {pendingGoogleProfile.email}
                      </p>
                    </div>
                  </div>
                </div>

                <form onSubmit={handleJoinSubmit} className="space-y-t3">
                  <div className="min-w-0">
                    <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                      청년부 초대 코드
                    </label>
                    <input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="임원에게 전달받은 초대 코드"
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-semibold uppercase tracking-wider text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-t3 @min-[360px]:grid-cols-2">
                    <div className="min-w-0">
                      <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                        이름
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="홍길동"
                        className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                        Google 이메일
                      </label>
                      <input
                        type="email"
                        value={pendingGoogleProfile.email}
                        readOnly
                        aria-readonly="true"
                        className="w-full cursor-not-allowed rounded-xl border border-line bg-surface-canvas px-3.5 py-2.5 text-[13.5px] text-ink-secondary outline-none"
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
                    className="flex min-h-[46px] w-full items-center justify-center gap-t2 rounded-xl bg-brand-primary px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-brand-primary-hover disabled:opacity-60"
                  >
                    <span className="text-ko-wrap">초대 코드로 합류</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-t2 border-t border-surface-canvas pt-3 text-[12px]">
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleTriggerGoogleLogin()}
                    className="whitespace-nowrap font-semibold text-ink-secondary hover:text-ink-primary disabled:opacity-50"
                  >
                    다른 Google 계정으로 변경
                  </button>
                  {onSignOutGoogle && (
                    <button
                      type="button"
                      onClick={() => void onSignOutGoogle()}
                      className="inline-flex items-center gap-t1 whitespace-nowrap font-semibold text-ink-subtle hover:text-[#C81E2B]"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>로그아웃</span>
                    </button>
                  )}
                </div>
              </div>
            ) : bootNetworkError && onRetryBootSync ? (
              /* Case 2A: 부팅 동기화 중 네트워크/오프라인 오류 */
              <div className="space-y-t4">
                <div className="flex items-start gap-t2 rounded-2xl border border-[#FECDD3] bg-[#FFF8F8] px-3.5 py-3">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F04452]" />
                  <p
                    role="alert"
                    className="text-ko-wrap text-[13px] font-semibold text-[#C81E2B]"
                  >
                    {error || bootNetworkError}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={retryingBoot}
                  onClick={() => void handleRetryBootClick()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-t2 rounded-xl bg-brand-primary px-4 py-3 text-[14.5px] font-semibold leading-snug text-white transition hover:bg-brand-primary-hover disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-4 w-4 shrink-0 ${
                      retryingBoot ? 'animate-spin' : ''
                    }`}
                  />
                  <span className="text-ko-wrap">
                    {retryingBoot
                      ? '최신 데이터 불러오는 중...'
                      : '다시 연결 시도'}
                  </span>
                </button>

                {onContinueOffline && (
                  <button
                    type="button"
                    disabled={retryingBoot}
                    onClick={onContinueOffline}
                    className="flex min-h-[42px] w-full items-center justify-center rounded-xl bg-surface-canvas px-4 py-2.5 text-[13px] font-semibold text-ink-secondary transition hover:bg-line disabled:opacity-50"
                  >
                    오프라인 캐시로 보기
                  </button>
                )}

                {renderFeatureChips()}
              </div>
            ) : (
              /* Case 2: Client ID 준비됨 + Google 미로그인 / 세션 만료 재연결 (단일 주 CTA) */
              <div className="space-y-t3">
                {rememberedAccount && (
                  <div className="flex min-w-0 items-center gap-t3 rounded-2xl border border-line bg-surface-subtle px-3.5 py-3">
                    <MemberAvatar
                      name={rememberedAccount.name || rememberedAccount.email}
                      colorToken="blue"
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-bold text-ink-primary">
                        {rememberedAccount.name || 'Google 계정'}
                      </div>
                      <p className="truncate text-[12px] text-ink-secondary">
                        {rememberedAccount.email}
                      </p>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleTriggerGoogleLogin()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-t2 rounded-xl bg-ink-primary px-4 py-3 text-[14.5px] font-semibold leading-snug text-white transition hover:bg-ink-secondary disabled:opacity-60"
                >
                  {googleBusy ? (
                    <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                  )}
                  <span className="text-ko-wrap">
                    {googleBusy
                      ? '최신 데이터 불러오는 중...'
                      : rememberedAccount
                      ? 'Google 계정으로 다시 연결'
                      : 'Google 계정으로 로그인'}
                  </span>
                </button>

                {error && (
                  <p
                    role="alert"
                    className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
                  >
                    {error}
                  </p>
                )}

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
                ? 'grid grid-cols-1 gap-t4 md:grid-cols-2'
                : 'space-y-t4'
            }
          >
            {/* 로그인 & 초대 코드 합류 */}
            <section className="@container min-w-0 rounded-2xl border border-line bg-white p-t4 sm:rounded-3xl">
              <div className="flex items-center gap-t2 text-[16px] font-bold text-ink-primary">
                <KeyRound className="h-4.5 w-4.5 shrink-0 text-ink-secondary" />
                <span className="text-ko-wrap">리더십 로그인 및 합류</span>
              </div>

              <button
                type="button"
                disabled={googleBusy}
                onClick={() => void handleTriggerGoogleLogin()}
                className="mt-t4 flex min-h-[46px] w-full items-center justify-center gap-t2 rounded-xl bg-ink-primary px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-ink-secondary disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span className="text-ko-wrap">
                  {mode === 'supabase'
                    ? 'Google 계정으로 로그인'
                    : 'Google 로그인 체험 (대표 계정)'}
                </span>
              </button>

              <div className="my-5 flex items-center gap-t3 text-[12px] text-ink-subtle">
                <div className="h-px flex-1 bg-line" />
                <span className="whitespace-nowrap">또는 초대 코드로 합류</span>
                <div className="h-px flex-1 bg-line" />
              </div>

              <form onSubmit={handleJoinSubmit} className="space-y-t3">
                <div className="min-w-0">
                  <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                    청년부 초대 코드
                  </label>
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder="예: YOUTH2026"
                    className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] font-semibold uppercase tracking-wider text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
                  />
                </div>
                <div className="grid grid-cols-1 gap-t3 @min-[360px]:grid-cols-2">
                  <div className="min-w-0">
                    <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                      이름
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="홍길동"
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="mb-t2 block text-[12px] font-semibold text-ink-secondary">
                      이메일 (선택)
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="leader@gmail.com"
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3.5 py-2.5 text-[14px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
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
                  className="flex min-h-[46px] w-full items-center justify-center gap-t2 rounded-xl bg-brand-primary px-4 py-3 text-[14px] font-semibold leading-snug text-white transition hover:bg-brand-primary-hover disabled:opacity-60"
                >
                  <span className="text-ko-wrap">초대 코드로 합류하기</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </form>

              {!showDemoSelector && renderFeatureChips()}
            </section>

            {/* 데모 모드: 역할별 바로 체험 선택 카드 */}
            {showDemoSelector && onDemoEnterAsMember && (
              <section className="@container min-w-0 rounded-2xl border border-line bg-white p-t4 sm:rounded-3xl">
                <div className="flex flex-wrap items-center justify-between gap-t2">
                  <div className="flex min-w-0 items-center gap-t2 text-[16px] font-bold text-ink-primary">
                    <Users className="h-4.5 w-4.5 shrink-0 text-ink-secondary" />
                    <span className="text-ko-wrap">역할별 데모 체험</span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary tabular-nums">
                    {snapshot.members.length}명
                  </span>
                </div>

                {snapshot.members.length > 6 && (
                  <div className="mt-t3">
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      aria-label="데모 멤버 이름 검색"
                      placeholder="이름 검색 (예: 손유랑, 김송연)"
                      className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[13px] text-ink-primary outline-none transition focus:border-brand-primary focus:bg-white"
                    />
                  </div>
                )}

                <div className="scrollable-panel mt-t3 max-h-[420px] space-y-t2 overflow-y-auto pr-1">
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
                        className="flex w-full items-center justify-between gap-t3 rounded-2xl border border-line bg-white px-3.5 py-3 text-left transition hover:border-brand-primary hover:bg-surface-subtle"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-t3">
                          <MemberAvatar
                            name={member.name}
                            colorToken={member.avatarColor}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-t2">
                              <span className="shrink-0 whitespace-nowrap text-[14px] font-bold text-ink-primary">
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
                            <div className="mt-0.5 flex min-w-0 items-center gap-t2 text-[12px] text-ink-muted">
                              <span className="shrink-0 whitespace-nowrap tabular-nums">
                                참여 TF {tfCount}개
                              </span>
                              <span aria-hidden="true" className="shrink-0 text-line-strong">
                                ·
                              </span>
                              <span className="min-w-0 truncate">{member.email}</span>
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-ink-subtle" />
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
