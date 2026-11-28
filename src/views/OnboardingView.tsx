import React, { useState } from 'react';
import { ArrowRight, CalendarDays, KeyRound, ShieldCheck, Users } from 'lucide-react';
import { AppSnapshot } from '../types/domain';
import { RepositoryMode } from '../repositories/DataRepository';
import { getMemberStandingRoles } from '../utils/permissions';
import { MemberAvatar, RolePill } from '../components/UiPrimitives';

interface OnboardingViewProps {
  mode: RepositoryMode;
  snapshot: AppSnapshot;
  activeTermId: string;
  onGoogleLogin: () => Promise<void>;
  onJoinInvite: (params: {
    inviteCode: string;
    name: string;
    email: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDemoEnterAsMember?: (memberId: string) => Promise<void>;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  mode,
  snapshot,
  activeTermId,
  onGoogleLogin,
  onJoinInvite,
  onDemoEnterAsMember,
}) => {
  const [inviteCode, setInviteCode] = useState(
    mode === 'local_demo' ? snapshot.inviteCodes[0]?.code || 'YOUTH2026' : ''
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visibleDemoMembers = snapshot.members.filter((m) =>
    !memberSearch.trim()
      ? true
      : m.name.toLowerCase().includes(memberSearch.trim().toLowerCase())
  );

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!inviteCode.trim() || !name.trim()) {
      setError('초대 코드와 이름을 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onJoinInvite({
        inviteCode,
        name,
        email: email.trim() || `${name.trim()}@youth.church`,
      });
      if (!res.ok) {
        setError(res.error || '합류에 실패했습니다.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F2F4F6] px-4 py-8 sm:py-12 md:py-14">
      <div className="mx-auto max-w-4xl">
        <div className="mb-7 text-center sm:mb-9">
          <div className="mx-auto mb-3.5 inline-flex items-center gap-2 rounded-full border border-[#E5E8EB] bg-white px-3 py-1 text-[12px] font-medium text-[#4E5968]">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-[#3182F6]"
            />
            <span>
              {mode === 'supabase'
                ? '실시간 협업 워크스페이스'
                : '2026 테스트 버전 (기기 내 로컬 저장)'}
            </span>
          </div>
          <h1 className="text-[24px] font-bold tracking-tight text-[#191F28] break-keep sm:text-[32px]">
            {snapshot.workspace.name}
          </h1>
          <p className="mx-auto mt-2 max-w-xl text-[14px] leading-relaxed text-[#4E5968] break-keep sm:text-[15px]">
            행사 TF는 기획과 실행에 집중하고, 임원단은 고유 직책으로 지원하는 병렬 협업 공간입니다.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2">
          {/* 왼쪽: Google 로그인 & 초대 코드 합류 */}
          <section className="min-w-0 rounded-2xl border border-[#E5E8EB] bg-white p-5 sm:rounded-3xl sm:p-6">
            <div className="flex items-center gap-2 text-[16px] font-bold text-[#191F28]">
              <KeyRound className="h-4.5 w-4.5 shrink-0 text-[#4E5968]" />
              <span className="break-keep">리더십 로그인 및 합류</span>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#6B7684] break-keep">
              Google 계정으로 로그인하거나 전달받은 청년부 초대 코드로 바로 참여하세요.
            </p>

            <button
              type="button"
              onClick={() => void onGoogleLogin()}
              className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#191F28] px-4 py-3 text-[14px] font-semibold text-white transition hover:bg-[#333D4B]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="break-keep">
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
              <div>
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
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
                <div>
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
                <p className="rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#3182F6] px-4 py-3 text-[14px] font-semibold text-white transition hover:bg-[#1B64DA] disabled:opacity-60"
              >
                <span>초대 코드로 합류하기</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </form>
          </section>

          {/* 오른쪽: 역할별 데모 체험 또는 핵심 기능 안내 */}
          <section className="min-w-0 rounded-2xl border border-[#E5E8EB] bg-white p-5 sm:rounded-3xl sm:p-6">
            {mode === 'local_demo' && onDemoEnterAsMember ? (
              <>
                <div className="flex items-center gap-2 text-[16px] font-bold text-[#191F28]">
                  <Users className="h-4.5 w-4.5 shrink-0 text-[#4E5968]" />
                  <span className="break-keep">역할별 데모 바로 체험</span>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[#6B7684] break-keep">
                  본인 이름({snapshot.members.length}명)을 선택해 바로 입장해 보세요. 입장 후 상단에서 언제든 시점을 바꿀 수 있습니다.
                </p>

                {snapshot.members.length > 6 && (
                  <div className="mt-3">
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="이름으로 빠른 검색 (예: 손유랑, 김송연)"
                      className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[13px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
                    />
                  </div>
                )}

                <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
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
                              <span className="text-[14px] font-bold text-[#191F28]">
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
                            <div className="mt-0.5 truncate text-[12px] text-[#6B7684]">
                              참여 TF {tfCount}개 · {member.email}
                            </div>
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-[#8B95A1]" />
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-[16px] font-bold text-[#191F28]">
                  <CalendarDays className="h-4.5 w-4.5 shrink-0 text-[#4E5968]" />
                  <span>주요 협업 기능</span>
                </div>
                <ul className="space-y-2.5 text-[13px] leading-relaxed text-[#4E5968]">
                  <li className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5 break-keep">
                    <strong className="mb-0.5 block font-semibold text-[#191F28]">
                      매년 유연하게 바꾸는 조직 구조
                    </strong>
                    임원 직책, 권한, TF 역할, 업무 단계, 행사 플레이북을 회기별로 자유롭게 편집하고 복제합니다.
                  </li>
                  <li className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5 break-keep">
                    <strong className="mb-0.5 block font-semibold text-[#191F28]">
                      병렬 TF 일정 공유와 경량 핸드오프
                    </strong>
                    여러 TF가 동시에 준비하는 일정을 한눈에 비교하고, 필요한 지원만 임원 인박스로 요청합니다.
                  </li>
                  <li className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3.5 break-keep">
                    <strong className="mb-0.5 block font-semibold text-[#191F28]">
                      역할별 준비 알림과 개인 캘린더 연동
                    </strong>
                    웹 푸시와 개인별 .ics 캘린더 구독으로 내 TF와 직책 마감일을 놓치지 않습니다.
                  </li>
                </ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
