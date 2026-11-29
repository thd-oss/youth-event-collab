import {
  AppSnapshot,
  ColorToken,
  DEFAULT_EVENT_POST_DAYS,
  DEFAULT_EVENT_PREP_DAYS,
  DriveFileItem,
  DriveFolderItem,
  DriveFolderPermission,
  EventCategory,
  EventItem,
  EventOperationMode,
  FiscalTerm,
  MeetingNote,
  Member,
  MemberStandingRole,
  MinistryBudgetPolicy,
  NotificationLog,
  NotificationRule,
  OrgChartConfig,
  RotationSchedule,
  TaskComment,
  TaskItem,
  TfAssignment,
  TfRoleDef,
} from '../types/domain';
import { GEMINI_MEETING_MODEL } from '../repositories/MeetingAiAdapter';
import { buildDefaultTermPreset } from './defaultTermPreset';
import { createId, instantiateFromTemplate } from '../utils/scheduleEngine';
import {
  applyBulkNamesToSlots,
  buildMonthlyRotationSlots,
  buildWeeklySundaySlots,
} from '../utils/rotationEngine';
import { getEventModeColorToken } from '../utils/planTagEngine';

interface TestEventBlueprint {
  id: string;
  title: string;
  description: string;
  location: string;
  colorToken: ColorToken;
  startDate: string;
  endDate: string;
  operationMode: EventOperationMode;
  isRecruitingTf: boolean;
  status: EventItem['status'];
  category: EventCategory;
  purpose: string;
  targetAudience: string;
  expectedHeadcount?: number;
  estimatedBudgetKrw?: number;
  notes?: string;
  customTags?: string[];
  leadStandingRoleNames?: string[];
  templateKind?: 'large' | 'small';
  tf: Array<{ memberId: string; roleName: string }>;
}

/**
 * 등주교회 청년부 2026 회기 실제 월례회·연간계획·TF팀 문서 기반 테스트 버전 초기 시드.
 * - 실제 리더십 19명 (임원 4 · 목자 10 · 부목자 3 · 팀장·부팀장 2)
 * - 1~12월 2026 연간 사역 18건 (TF 운영 13건 · 임원 주관 5건, 예상 예산 1,765만원)
 * - 실제 TF팀 배정 28건 (전 행사 TF장 배정 완료)
 * - 정기 순번표 3종 (월말 기도회 12개월 · 주일 대표기도 52주 · 주일 간증 52주 + 비가입 목원 목자 전달)
 */
export function createDeungju2026TestSnapshot(): AppSnapshot {
  const workspaceId = 'ws_deungju_2026_test';
  const termId = 'term_2026_deungju';
  const nowIso = new Date().toISOString();

  const bundle = buildDefaultTermPreset(termId);

  // 커스텀 TF 역할(식사·간식) 추가
  const tfFoodRole: TfRoleDef = {
    id: createId('tfr'),
    termId,
    name: '식사·간식',
    description: '다과·식사 주문 및 케이터링 세팅',
    colorToken: 'orange',
    sortOrder: bundle.tfRoles.length + 1,
    capabilities: { canManageEventTasks: false, canSendTfReminders: false },
  };
  const tfRoles = [...bundle.tfRoles, tfFoodRole];

  const standingByName = new Map(bundle.standingRoles.map((r) => [r.name, r]));
  const tfRoleByName = new Map(tfRoles.map((r) => [r.name, r]));
  const fallbackPhaseId = bundle.phases[0]?.id || '';
  const largeTemplate = bundle.eventTemplates[0];
  const smallTemplate = bundle.eventTemplates[1];

  const term: FiscalTerm = {
    id: termId,
    workspaceId,
    name: '2026 회기',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    advisoryTfCount: 2,
    themeTitle: '2026 등주교회 청년부 연간 사역 계획',
    annualGoal:
      '진행된 사역과 다가올 사역을 공유하며 공동체의 내실을 다지고, 목자·임원·체육친교팀이 함께 세워가는 청년부',
    planAuthorLabel: '등주교회 청년부 임원단',
    isActive: true,
  };

  const memberSeeds: Array<{
    id: string;
    name: string;
    email: string;
    color: ColorToken;
    standingRoles: string[];
  }> = [
    // 임원 (4명)
    { id: 'mem_yurang', name: '손유랑', email: 'yurang@deungju.church', color: 'blue', standingRoles: ['회장'] },
    { id: 'mem_nahyun', name: '권나현', email: 'nahyun@deungju.church', color: 'violet', standingRoles: ['부회장'] },
    { id: 'mem_donghoon', name: '김동훈', email: 'donghoon@deungju.church', color: 'emerald', standingRoles: ['회계'] },
    { id: 'mem_wangyu', name: '최완규', email: 'wangyu@deungju.church', color: 'cyan', standingRoles: ['서기', '총무'] },
    // 목자 (10명)
    { id: 'mem_songyeon', name: '김송연', email: 'songyeon@deungju.church', color: 'rose', standingRoles: [] },
    { id: 'mem_yeeun', name: '김예은', email: 'yeeun@deungju.church', color: 'amber', standingRoles: [] },
    { id: 'mem_yuhee', name: '김유희', email: 'yuhee@deungju.church', color: 'orange', standingRoles: [] },
    { id: 'mem_gyueon', name: '박규언', email: 'gyueon@deungju.church', color: 'blue', standingRoles: [] },
    { id: 'mem_yumin', name: '배유민', email: 'yumin@deungju.church', color: 'emerald', standingRoles: [] },
    { id: 'mem_subin', name: '이수빈', email: 'subin@deungju.church', color: 'violet', standingRoles: [] },
    { id: 'mem_hayul', name: '정하율', email: 'hayul@deungju.church', color: 'cyan', standingRoles: [] },
    { id: 'mem_seongyun', name: '진성윤', email: 'seongyun@deungju.church', color: 'rose', standingRoles: [] },
    { id: 'mem_jungyu', name: '최준규', email: 'jungyu@deungju.church', color: 'amber', standingRoles: [] },
    { id: 'mem_yeji', name: '최예지', email: 'yeji@deungju.church', color: 'slate', standingRoles: [] },
    // 부목자 (3명)
    { id: 'mem_gujin', name: '권구진', email: 'gujin@deungju.church', color: 'orange', standingRoles: [] },
    { id: 'mem_jeongmin', name: '배정민', email: 'jeongmin@deungju.church', color: 'blue', standingRoles: [] },
    { id: 'mem_jonggyun', name: '선종균', email: 'jonggyun@deungju.church', color: 'emerald', standingRoles: [] },
    // 팀장·부팀장 (2명)
    { id: 'mem_juhyang', name: '차주향', email: 'juhyang@deungju.church', color: 'violet', standingRoles: [] },
    { id: 'mem_hyerim', name: '김혜림', email: 'hyerim@deungju.church', color: 'rose', standingRoles: [] },
    // 교역자 (1명 — 조직도 및 교역자 푸시 수신 계정)
    { id: 'mem_pastor', name: '담당 목사님', email: 'pastor@deungju.church', color: 'blue', standingRoles: [] },
  ];

  const members: Member[] = memberSeeds.map((m, idx) => ({
    id: m.id,
    workspaceId,
    name: m.name,
    email: m.email,
    avatarColor: m.color,
    icalToken: `ical_deungju_2026_${String(idx + 1).padStart(2, '0')}`,
    pushEnabled: idx < 5 || m.id === 'mem_pastor',
    joinedAt: nowIso,
  }));

  const memberStandingRoles: MemberStandingRole[] = [];
  memberSeeds.forEach((m) => {
    m.standingRoles.forEach((roleName) => {
      const role = standingByName.get(roleName);
      if (role) {
        memberStandingRoles.push({
          id: createId('msr'),
          termId,
          memberId: m.id,
          standingRoleId: role.id,
        });
      }
    });
  });

  const eventBlueprints: TestEventBlueprint[] = [
    {
      id: 'evt_2026_01_kickoff',
      title: '신년 개강 대그룹 & 1월 월례회',
      description: '청년부 조직도 안내, 목장 편성, 새내기 소개 및 1월 월례회',
      location: '교육관 4층 세미나실',
      colorToken: 'violet',
      startDate: '2026-01-04',
      endDate: '2026-01-04',
      operationMode: 'EXEC_ONLY',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'LEADERSHIP',
      purpose: '청년부 조직도 안내, 목장 편성, 새내기 소개 및 신년 월례회',
      targetAudience: '청년부 전체',
      expectedHeadcount: 50,
      estimatedBudgetKrw: 150000,
      notes: '1/5~10 신년특별새벽기도 연계',
      leadStandingRoleNames: ['회장', '부회장', '서기'],
      tf: [],
    },
    {
      id: 'evt_2026_01_freshman_mt',
      title: '새내기 엠티',
      description: '체육친교팀 주관 새내기 정착 및 공동체 아이스브레이킹',
      location: '교육관 및 근교 MT장소',
      colorToken: 'emerald',
      startDate: '2026-01-25',
      endDate: '2026-01-25',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'FELLOWSHIP',
      purpose: '새내기 청년 정착 및 목장 연합 아이스브레이킹',
      targetAudience: '새내기 및 청년부',
      expectedHeadcount: 30,
      estimatedBudgetKrw: 500000,
      notes: '체육친교팀 연계 진행',
      customTags: ['체육친교팀'],
      tf: [
        { memberId: 'mem_yumin', roleName: 'TF장' },
        { memberId: 'mem_gyueon', roleName: '진행·현장' },
      ],
    },
    {
      id: 'evt_2026_02_winter_retreat',
      title: '2026 겨울수련회',
      description: '기도회·주제 말씀·예배·식사·간식 및 공동체 교제',
      location: '수양관',
      colorToken: 'blue',
      startDate: '2026-02-12',
      endDate: '2026-02-14',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'RETREAT',
      purpose: '기도회·주제 말씀·예배·식사·간식·준비물 총괄',
      targetAudience: '청년부 전체',
      expectedHeadcount: 55,
      estimatedBudgetKrw: 4500000,
      notes: '2/5~7 온라인 기도회, 2/9~11 현장 수련회 기도회 진행',
      customTags: ['2박3일', '수련회기도회'],
      templateKind: 'large',
      tf: [
        { memberId: 'mem_songyeon', roleName: 'TF장' },
        { memberId: 'mem_jeongmin', roleName: '진행·현장' },
      ],
    },
    {
      id: 'evt_2026_03_lent',
      title: '사순절 묵상집 & 고난주간 아침 라디오',
      description: '사순절 묵상 1~3주차 배포 및 고난주간 아침 라디오 운영',
      location: '본당 및 온라인',
      colorToken: 'rose',
      startDate: '2026-03-08',
      endDate: '2026-04-05',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'WORSHIP',
      purpose: '사순절 묵상집 제작·나눔 및 3/30~4/5 고난주간 아침 라디오',
      targetAudience: '청년부 전체',
      expectedHeadcount: 50,
      estimatedBudgetKrw: 200000,
      notes: '종려주일(3/29) 절기헌금 광고 연계',
      tf: [{ memberId: 'mem_songyeon', roleName: 'TF장' }],
    },
    {
      id: 'evt_2026_04_easter',
      title: '부활주일 키트 만들기 & 특별 공연',
      description: '부활절 키트 제작 나눔 및 부활주일 특별 공연',
      location: '본당 및 청년부실',
      colorToken: 'rose',
      startDate: '2026-04-05',
      endDate: '2026-04-05',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'WORSHIP',
      purpose: '부활절 키트 만들기 및 부활주일 특별 공연 섬김',
      targetAudience: '청년부 및 전교인',
      expectedHeadcount: 55,
      estimatedBudgetKrw: 400000,
      notes: '4월 생일축하간식파티 병행',
      tf: [
        { memberId: 'mem_jeongmin', roleName: 'TF장' },
        { memberId: 'mem_seongyun', roleName: '예배·미디어' },
      ],
    },
    {
      id: 'evt_2026_04_outing',
      title: '봄 리더십 아웃팅',
      description: '상반기 목자·임원·팀장 리더십 재충전 야외 교제',
      location: '서울·근교 야외',
      colorToken: 'violet',
      startDate: '2026-04-18',
      endDate: '2026-04-18',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'LEADERSHIP',
      purpose: '상반기 리더십 교제 및 사역 재충전',
      targetAudience: '리더십 전체 (19명)',
      expectedHeadcount: 19,
      estimatedBudgetKrw: 400000,
      tf: [
        { memberId: 'mem_subin', roleName: 'TF장' },
        { memberId: 'mem_yeeun', roleName: '기획' },
      ],
    },
    {
      id: 'evt_2026_05_children',
      title: '어린이날 섬김 & 청린이날 대그룹',
      description: '영유치부·유초등부 미니게임·페이스페인팅·풍선 및 오후 청린이날 대그룹모임',
      location: '교회 마당 및 교육관',
      colorToken: 'orange',
      startDate: '2026-05-03',
      endDate: '2026-05-03',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'MISSION',
      purpose: '어린이 대상 행사(미니게임·페이스페인팅·풍선) 및 대그룹 청린이날',
      targetAudience: '영유치부·유초등부 및 청년부',
      expectedHeadcount: 80,
      estimatedBudgetKrw: 600000,
      notes: '오후 청린이날 체육친교팀 협업',
      customTags: ['체육친교팀'],
      tf: [
        { memberId: 'mem_juhyang', roleName: 'TF장' },
        { memberId: 'mem_jonggyun', roleName: '진행·현장' },
        { memberId: 'mem_gujin', roleName: 'TF원' },
      ],
    },
    {
      id: 'evt_2026_05_parents',
      title: '어버이주일 행복마켓 & 스승의날 섬김',
      description: '전교인 대상 어버이주일 행복마켓, 부장집사님 선물 및 스승의날(5/17) 준비',
      location: '교회 로비 및 본당',
      colorToken: 'orange',
      startDate: '2026-05-10',
      endDate: '2026-05-10',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'MISSION',
      purpose: '전교인 어버이주일 행복마켓 운영 및 스승의날 감사 섬김',
      targetAudience: '전교인',
      expectedHeadcount: 150,
      estimatedBudgetKrw: 700000,
      notes: '최병화 부장집사님 선물 · 5/17 김성은 목사님 스승의날 준비 연계',
      tf: [
        { memberId: 'mem_gujin', roleName: 'TF장' },
        { memberId: 'mem_jungyu', roleName: '기획' },
      ],
    },
    {
      id: 'evt_2026_06_hobby',
      title: '상반기 취미모임',
      description: '관심사별 소그룹 취미 교제 및 공동체 친교',
      location: '교육관 및 외부',
      colorToken: 'emerald',
      startDate: '2026-06-14',
      endDate: '2026-06-14',
      operationMode: 'EXEC_ONLY',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'FELLOWSHIP',
      purpose: '취미별 소그룹 교제를 통한 청년부 관계 확장',
      targetAudience: '청년부 전체',
      expectedHeadcount: 45,
      estimatedBudgetKrw: 300000,
      leadStandingRoleNames: ['부회장', '회계'],
      tf: [],
    },
    {
      id: 'evt_2026_08_summer_retreat',
      title: '2026 여름수련회',
      description: '기도회·주제 말씀·예배·식사·간식·준비물 총괄',
      location: '수양관 (연합 수련회 검토)',
      colorToken: 'blue',
      startDate: '2026-08-13',
      endDate: '2026-08-15',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'RETREAT',
      purpose: '기도회·주제·예배·식사·간식·준비물 및 체육친교팀 레크리에이션',
      targetAudience: '청년부 전체',
      expectedHeadcount: 60,
      estimatedBudgetKrw: 5500000,
      notes: '8/10~12 수련회 기도회 진행',
      customTags: ['2박3일', '체육친교팀'],
      templateKind: 'large',
      tf: [
        { memberId: 'mem_gyueon', roleName: 'TF장' },
        { memberId: 'mem_hayul', roleName: '기획' },
        { memberId: 'mem_jungyu', roleName: '예배·미디어' },
        { memberId: 'mem_hyerim', roleName: '진행·현장' },
      ],
    },
    {
      id: 'evt_2026_09_everland',
      title: '가을 대그룹모임 (에버랜드)',
      description: '가을 청년부 대그룹 야외 나들이 및 목장 연합 친교',
      location: '용인 에버랜드',
      colorToken: 'emerald',
      startDate: '2026-09-19',
      endDate: '2026-09-19',
      operationMode: 'EXEC_ONLY',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'FELLOWSHIP',
      purpose: '가을 대그룹 야외 나들이 및 공동체 결속',
      targetAudience: '청년부 전체',
      expectedHeadcount: 45,
      estimatedBudgetKrw: 1200000,
      leadStandingRoleNames: ['회장', '부회장', '총무'],
      tf: [],
    },
    {
      id: 'evt_2026_10_leader_mt',
      title: '가을 리더십 MT (강화도 루지)',
      description: '오전 9시 출발 루지 체험, 바다보다 식당 점심식사, 메타포레스트 카페 나눔',
      location: '강화도 루지 · 메타포레스트',
      colorToken: 'violet',
      startDate: '2026-10-31',
      endDate: '2026-10-31',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'LEADERSHIP',
      purpose: '가을 리더십 MT 친교 및 나눔 (예산 30~40만원 + 회비 3만원)',
      targetAudience: '리더십 전체',
      expectedHeadcount: 19,
      estimatedBudgetKrw: 400000,
      notes: '피드백: 매우 만족 / 차기 아이디어 글램핑(송연)·스키장(동훈)',
      tf: [
        { memberId: 'mem_hyerim', roleName: 'TF장' },
        { memberId: 'mem_yumin', roleName: '진행·현장' },
      ],
    },
    {
      id: 'evt_2026_11_general_meeting',
      title: '새가족 환영회 · 찬양제 & 정기총회',
      description: '11/15 오후 4시 새가족환영회·찬양제 및 11/22 리더십 정기총회',
      location: '본당 및 4층 세미나실',
      colorToken: 'violet',
      startDate: '2026-11-15',
      endDate: '2026-11-22',
      operationMode: 'EXEC_ONLY',
      isRecruitingTf: false,
      status: 'COMPLETED',
      category: 'LEADERSHIP',
      purpose: '새가족 환영·찬양제 및 정기총회(입후보자 추천·찬양인도자 육성·섬김이 신청서 배부)',
      targetAudience: '새가족 및 리더십 전체',
      expectedHeadcount: 50,
      estimatedBudgetKrw: 500000,
      notes: '찬양인도자 후보: 준규·하율',
      leadStandingRoleNames: ['회장', '부회장', '회계', '서기'],
      tf: [],
    },
    {
      id: 'evt_2026_11_advent',
      title: '대림절 묵상집 & 기도회',
      description: '대림절 묵상집(1~3주차) 제작·배포, 기도회 및 12/21~24 아침 라디오',
      location: '본당 및 온라인',
      colorToken: 'rose',
      startDate: '2026-11-29',
      endDate: '2026-12-13',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'ACTIVE',
      category: 'WORSHIP',
      purpose: '대림절 묵상집(주제 목사님 확정) 제작·기도회 및 아침 라디오 운영',
      targetAudience: '회원 전체',
      expectedHeadcount: 55,
      estimatedBudgetKrw: 300000,
      notes: '11/29 대림절 시작 ~ 12/24 아침 라디오 연계',
      templateKind: 'small',
      tf: [
        { memberId: 'mem_yeeun', roleName: 'TF장' },
        { memberId: 'mem_juhyang', roleName: '홍보·디자인' },
      ],
    },
    {
      id: 'evt_2026_12_volunteer',
      title: '연말 토요봉사프로젝트 (DIY·대청소)',
      description: 'DIY 나눔 제작, 교회·청년부실 대청소 및 기부금 100만원 집행',
      location: '교회 및 청년부실',
      colorToken: 'orange',
      startDate: '2026-12-13',
      endDate: '2026-12-20',
      operationMode: 'TF_LED',
      isRecruitingTf: true,
      status: 'ACTIVE',
      category: 'MISSION',
      purpose: 'DIY 제작 나눔·청년부실 대청소 및 기부금 100만원(기존 50만+예배비품/청년부실 새단장 50만) 집행',
      targetAudience: '회원 전체',
      expectedHeadcount: 40,
      estimatedBudgetKrw: 1000000,
      notes: '청년부실 1단계 청소·정리 후 비품/새단장 50만원 사용처 최종 확정',
      templateKind: 'small',
      tf: [
        { memberId: 'mem_subin', roleName: 'TF장' },
        { memberId: 'mem_hayul', roleName: '기획' },
      ],
    },
    {
      id: 'evt_2026_12_christmas',
      title: '성탄절 특별 공연',
      description: '12/25 성탄절 청년부 특별 공연 준비 및 무대 진행',
      location: '본당',
      colorToken: 'rose',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      operationMode: 'TF_LED',
      isRecruitingTf: true,
      status: 'PLANNING',
      category: 'WORSHIP',
      purpose: '성탄절 전교인 예배 청년부 특별 공연 준비',
      targetAudience: '회원 전체',
      expectedHeadcount: 60,
      estimatedBudgetKrw: 300000,
      templateKind: 'small',
      tf: [
        { memberId: 'mem_seongyun', roleName: 'TF장' },
        { memberId: 'mem_jeongmin', roleName: '진행·현장' },
      ],
    },
    {
      id: 'evt_2026_12_prayer',
      title: '월말 토요기도회 (연간 상시 운영)',
      description: '매달 마지막주 토요일 오후 8시 30분 기도회 진행자 관리 및 PPT 운영',
      location: '본당 (리더모임 18:30)',
      colorToken: 'cyan',
      startDate: '2026-12-26',
      endDate: '2026-12-26',
      operationMode: 'TF_LED',
      isRecruitingTf: false,
      status: 'ACTIVE',
      category: 'WORSHIP',
      purpose: '매달 마지막주 토요기도회 진행자 관리 및 PPT·음향 운영',
      targetAudience: '회원 전체',
      expectedHeadcount: 45,
      estimatedBudgetKrw: 100000,
      notes: '12월 진행자: 이수빈 / 연간 순번은 정기 순번표 탭에서 관리',
      tf: [
        { memberId: 'mem_yuhee', roleName: 'TF장' },
        { memberId: 'mem_jonggyun', roleName: '예배·미디어' },
      ],
    },
    {
      id: 'evt_2026_12_yearend',
      title: '2026 송년회 (모두가 같이 만드는 송년회)',
      description: '27일 주일 예배 후 과자 교회 만들기·나눔·선물나눔(1만원대)으로 따뜻한 연말 마무리',
      location: '청년부실 / 식당',
      colorToken: 'emerald',
      startDate: '2026-12-26',
      endDate: '2026-12-27',
      operationMode: 'EXEC_ONLY',
      isRecruitingTf: false,
      status: 'PLANNING',
      category: 'FELLOWSHIP',
      purpose: '27일 주일 예배 후 과자 교회 만들기·나눔·선물나눔(1만원대)으로 따뜻한 연말 마무리',
      targetAudience: '회원 전체',
      expectedHeadcount: 55,
      estimatedBudgetKrw: 600000,
      notes: '담당자: 임원들 · 송별회 선물은 1만원대 (2만원 미만)',
      leadStandingRoleNames: ['회장', '부회장', '회계', '서기', '총무'],
      tf: [],
    },
  ];

  const events: EventItem[] = [];
  const tfAssignments: TfAssignment[] = [];
  const tasks: TaskItem[] = [];
  const notificationRules: NotificationRule[] = [];

  eventBlueprints.forEach((bp) => {
    const leadStandingRoleIds =
      bp.operationMode === 'EXEC_ONLY' && bp.leadStandingRoleNames
        ? bp.leadStandingRoleNames
            .map((name) => standingByName.get(name)?.id)
            .filter((id): id is string => Boolean(id))
        : undefined;

    const evt: EventItem = {
      id: bp.id,
      termId,
      title: bp.title,
      description: bp.description,
      location: bp.location,
      colorToken: getEventModeColorToken(bp.operationMode),
      startDate: bp.startDate,
      endDate: bp.endDate,
      prepLeadDays: DEFAULT_EVENT_PREP_DAYS,
      postSettleDays: DEFAULT_EVENT_POST_DAYS,
      operationMode: bp.operationMode,
      isRecruitingTf: bp.isRecruitingTf,
      planMeta: {
        category: bp.category,
        purpose: bp.purpose,
        targetAudience: bp.targetAudience,
        expectedHeadcount: bp.expectedHeadcount,
        estimatedBudgetKrw: bp.estimatedBudgetKrw,
        notes: bp.notes,
        customTags: bp.customTags,
        leadStandingRoleIds,
      },
      status: bp.status,
      driveFolderId: `demo-folder-${bp.id}`,
      driveFolderUrl: `https://drive.google.com/drive/folders/demo-folder-${bp.id}`,
      createdByMemberId: 'mem_yurang',
      createdAt: nowIso,
    };
    events.push(evt);

    bp.tf.forEach((assign) => {
      const role = tfRoleByName.get(assign.roleName) || tfRoles[0];
      if (!role) return;
      tfAssignments.push({
        id: createId('tfa'),
        eventId: evt.id,
        memberId: assign.memberId,
        tfRoleId: role.id,
        assignedByMode: 'ADMIN_ASSIGNED',
        joinedAt: nowIso,
      });
    });

    const tpl =
      bp.templateKind === 'large'
        ? largeTemplate
        : bp.templateKind === 'small'
        ? smallTemplate
        : undefined;
    if (tpl) {
      const inst = instantiateFromTemplate(evt, tpl, fallbackPhaseId);
      const patchedTasks = inst.tasks.map((t, idx) => {
        if (bp.status === 'COMPLETED') {
          return {
            ...t,
            status: 'DONE' as const,
            handoffStatus: t.requiresHandoff ? ('COMPLETED' as const) : t.handoffStatus,
          };
        }
        // 진행 중인 11~12월 행사에는 실제 테스트용 진행/요청 상태를 부여
        if (bp.id === 'evt_2026_11_advent' && idx === 0) {
          return { ...t, status: 'DONE' as const };
        }
        if (bp.id === 'evt_2026_11_advent' && t.requiresHandoff && idx === 1) {
          return {
            ...t,
            status: 'IN_PROGRESS' as const,
            handoffStatus: 'REQUESTED' as const,
          };
        }
        if (bp.id === 'evt_2026_12_volunteer' && idx === 0) {
          return { ...t, status: 'IN_PROGRESS' as const };
        }
        if (bp.id === 'evt_2026_12_volunteer' && t.requiresHandoff && idx === 1) {
          return {
            ...t,
            status: 'IN_PROGRESS' as const,
            handoffStatus: 'REQUESTED' as const,
          };
        }
        return t;
      });
      tasks.push(...patchedTasks);
      notificationRules.push(...inst.rules);
    }
  });

  // 정기 순번표 3종 (문서 8~9쪽 실제 데이터)
  const prayerMonthlyRaw =
    '송연, 종균, 주향, 유민, 예은, 예지, 규언, 혜림, 준규, 성윤, 하율, 수빈';
  const repPrayerRaw =
    '나현, 동훈, 완규, 병화, 예은, 유희, 혜림, 종균, 송연, 예지, 유민, 주향, 규언, 성윤, 수빈, 준규, 정민, 구진, 하율, 나현, 동훈, 완규, 병화, 동훈, 예은, 혜림, 종균, 송연, 예지, 유민, 주향, 규언, 성윤, 수빈, 준규, 정민, 구진, 하율, 나현, 동훈, 완규, 병화, 유희, 예은, 혜림, 송연, 예지, 유민, 주향, 규언, 성윤, 유랑';
  const testimonyRaw =
    '-, 유랑, 규언, 예지, 준규, 성윤, 하율, 유민, 수빈, 종균, 구진, 유희, 정민, 주향, -, -, -, -, -, -, 동훈, 예은, 완규, 나현, 송연, 혜림, -, 성훈, 경주, 진우, 주찬, 주원, 민아, 지송, 홍승, 은혜, 은서, -, -, 원석, 명주, 지환, 현주, -, 상현, 성호, 선희, 진호, 승준, 채율, 도희, 준원';

  const prayerSlots = applyBulkNamesToSlots(
    buildMonthlyRotationSlots(term.startDate),
    prayerMonthlyRaw,
    members
  ).slots;

  const repPrayerSlots = applyBulkNamesToSlots(
    buildWeeklySundaySlots(term.startDate, term.endDate),
    repPrayerRaw,
    members,
    'mem_yurang'
  ).slots;

  const testimonySlotsBase = applyBulkNamesToSlots(
    buildWeeklySundaySlots(term.startDate, term.endDate),
    testimonyRaw,
    members,
    'mem_songyeon'
  ).slots;

  // 4분기 다가오는 비가입 목원 전달 목자 세팅
  const testimonySlots = testimonySlotsBase.map((slot) => {
    if (slot.label === '11/29') {
      return { ...slot, notifyLeaderMemberId: 'mem_seongyun' };
    }
    if (slot.label === '12/6') {
      return { ...slot, notifyLeaderMemberId: 'mem_subin' };
    }
    if (slot.label === '12/13') {
      return { ...slot, notifyLeaderMemberId: 'mem_songyeon' };
    }
    return slot;
  });

  const rotationSchedules: RotationSchedule[] = [
    {
      id: 'rot_2026_monthly_prayer',
      termId,
      title: '월말 기도회 순서',
      cadence: 'MONTHLY',
      description: '매달 마지막주 토요일 오후 8시 30분 (리더모임 6시 30분)',
      colorToken: 'amber',
      slots: prayerSlots,
      sortOrder: 1,
    },
    {
      id: 'rot_2026_sunday_prayer',
      termId,
      title: '주일 대표기도 순서',
      cadence: 'WEEKLY',
      description: '매주 주일 예배 대표기도 순서 (미가입 인원은 손유랑 회장 전달)',
      colorToken: 'blue',
      slots: repPrayerSlots,
      sortOrder: 2,
    },
    {
      id: 'rot_2026_testimony',
      termId,
      title: '주일 간증 순서',
      cadence: 'WEEKLY',
      description: '주일 말씀 묵상 간증 (허브 미가입 목원은 담당 목자에게 사전 알림 전달)',
      colorToken: 'emerald',
      slots: testimonySlots,
      sortOrder: 3,
    },
  ];

  // 샘플 댓글 및 알림(각 시점 입장 시 바로 맥락 확인 가능)
  const volunteerFirstTask = tasks.find((t) => t.eventId === 'evt_2026_12_volunteer');
  const volunteerHandoffTask = tasks.find(
    (t) => t.eventId === 'evt_2026_12_volunteer' && t.handoffStatus === 'REQUESTED'
  );
  const adventHandoffTask = tasks.find(
    (t) => t.eventId === 'evt_2026_11_advent' && t.handoffStatus === 'REQUESTED'
  );

  const taskComments: TaskComment[] = volunteerFirstTask
    ? [
        {
          id: createId('cmt'),
          taskId: volunteerFirstTask.id,
          authorMemberId: 'mem_subin',
          body: '기부금 100만원 중 50만원은 원래 사용처에 쓰고, 나머지 50만원(예배 비품 vs 청년부실 새단장)은 1단계 청소 후 확정 예정입니다.',
          createdAt: nowIso,
        },
      ]
    : [];

  const notificationLogs: NotificationLog[] = [
    {
      id: createId('nlog'),
      workspaceId,
      termId,
      recipientMemberId: 'mem_songyeon',
      senderMemberId: 'mem_yurang',
      channel: 'IN_APP',
      kind: 'MANUAL_REMINDER',
      title: '[주일 간증 순서] 12/13 채율 목원 순서 전달 요청',
      body: '12/13 (2026-12-13) "주일 간증 순서" 담당은 채율 목원입니다. 허브 미가입 목원이므로 담당 목자님(김송연)께서 사전에 안내·전달해 주세요.',
      isRead: false,
      createdAt: nowIso,
    },
    {
      id: createId('nlog'),
      workspaceId,
      termId,
      recipientMemberId: 'mem_seongyun',
      senderMemberId: 'mem_yurang',
      channel: 'IN_APP',
      kind: 'MANUAL_REMINDER',
      title: '[주일 간증 순서] 11/29 진호 목원 순서 전달 요청',
      body: '11/29 (2026-11-29) "주일 간증 순서" 담당은 진호 목원입니다. 허브 미가입 목원이므로 담당 목자님(진성윤)께서 사전에 안내·전달해 주세요.',
      isRead: false,
      createdAt: nowIso,
    },
    ...(volunteerHandoffTask
      ? [
          {
            id: createId('nlog'),
            workspaceId,
            termId,
            eventId: 'evt_2026_12_volunteer',
            taskId: volunteerHandoffTask.id,
            recipientMemberId: 'mem_wangyu',
            senderMemberId: 'mem_subin',
            channel: 'IN_APP' as const,
            kind: 'HANDOFF' as const,
            title: '[연말 토요봉사프로젝트 (DIY·대청소)] 지원 요청 도착',
            body: `이수빈님이 "${volunteerHandoffTask.title}" 지원을 요청했습니다.`,
            isRead: false,
            createdAt: nowIso,
          },
        ]
      : []),
    ...(adventHandoffTask
      ? [
          {
            id: createId('nlog'),
            workspaceId,
            termId,
            eventId: 'evt_2026_11_advent',
            taskId: adventHandoffTask.id,
            recipientMemberId: 'mem_wangyu',
            senderMemberId: 'mem_yeeun',
            channel: 'IN_APP' as const,
            kind: 'HANDOFF' as const,
            title: '[대림절 묵상집 & 기도회] 지원 요청 도착',
            body: `김예은님이 "${adventHandoffTask.title}" 지원을 요청했습니다.`,
            isRead: false,
            createdAt: nowIso,
          },
        ]
      : []),
  ];

  const driveFolders: DriveFolderItem[] = [
    {
      id: 'dfold_advent_booklet',
      workspaceId,
      termId,
      eventId: 'evt_2026_11_advent',
      driveFolderId: 'demo_sub_advent_booklet',
      name: '묵상집 원고·인쇄',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdByMemberId: 'mem_yeeun',
      createdAt: nowIso,
    },
    {
      id: 'dfold_advent_promo',
      workspaceId,
      termId,
      eventId: 'evt_2026_11_advent',
      driveFolderId: 'demo_sub_advent_promo',
      name: '포스터·홍보물',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdByMemberId: 'mem_juhyang',
      createdAt: nowIso,
    },
    {
      id: 'dfold_volunteer_budget',
      workspaceId,
      termId,
      eventId: 'evt_2026_12_volunteer',
      driveFolderId: 'demo_sub_volunteer_budget',
      name: '예산·기부금 계획',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdByMemberId: 'mem_subin',
      createdAt: nowIso,
    },
    {
      id: 'dfold_volunteer_media',
      workspaceId,
      termId,
      eventId: 'evt_2026_12_volunteer',
      driveFolderId: 'demo_sub_volunteer_media',
      name: '현장 사진·영상',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdByMemberId: 'mem_hayul',
      createdAt: nowIso,
    },
    {
      id: 'dfold_winter_media',
      workspaceId,
      termId,
      eventId: 'evt_2026_02_winter_retreat',
      driveFolderId: 'demo_sub_winter_media',
      name: '현장 사진·영상',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdByMemberId: 'mem_songyeon',
      createdAt: nowIso,
    },
  ];

  // 데모 시점 전환 테스트용 초기 폴더 접근 권한 (보기 전용 vs 편집 vs 차단 체험 가능)
  const driveFolderPermissions: DriveFolderPermission[] = [
    {
      id: 'dfperm_advent_songyeon',
      workspaceId,
      eventId: 'evt_2026_11_advent',
      memberId: 'mem_songyeon',
      role: 'reader',
      drivePermissionId: 'demo_perm_advent_songyeon',
      updatedByMemberId: 'mem_yurang',
      updatedAt: nowIso,
    },
    {
      id: 'dfperm_advent_subin',
      workspaceId,
      eventId: 'evt_2026_11_advent',
      memberId: 'mem_subin',
      role: 'reader',
      drivePermissionId: 'demo_perm_advent_subin',
      updatedByMemberId: 'mem_yurang',
      updatedAt: nowIso,
    },
    {
      id: 'dfperm_volunteer_songyeon',
      workspaceId,
      eventId: 'evt_2026_12_volunteer',
      memberId: 'mem_songyeon',
      role: 'reader',
      drivePermissionId: 'demo_perm_volunteer_songyeon',
      updatedByMemberId: 'mem_yurang',
      updatedAt: nowIso,
    },
    {
      id: 'dfperm_winter_yeeun',
      workspaceId,
      eventId: 'evt_2026_02_winter_retreat',
      memberId: 'mem_yeeun',
      role: 'reader',
      drivePermissionId: 'demo_perm_winter_yeeun',
      updatedByMemberId: 'mem_yurang',
      updatedAt: nowIso,
    },
  ];

  const driveFiles: DriveFileItem[] = [
    {
      id: 'dfile_2026_1',
      workspaceId,
      termId,
      eventId: 'evt_2026_11_advent',
      folderId: 'dfold_advent_booklet',
      driveFileId: 'demo_advent_booklet_pdf',
      name: '2026_대림절_묵상집_최종인쇄본.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 3_420_000,
      category: 'document',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: true,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_juhyang',
      uploadedAt: nowIso,
    },
    {
      id: 'dfile_2026_1b',
      workspaceId,
      termId,
      eventId: 'evt_2026_11_advent',
      folderId: 'dfold_advent_promo',
      driveFileId: 'demo_advent_cardnews_png',
      name: '대림절_아침라디오_홍보카드뉴스.png',
      mimeType: 'image/png',
      sizeBytes: 2_850_000,
      category: 'image',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: true,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_juhyang',
      uploadedAt: nowIso,
    },
    {
      id: 'dfile_2026_1c',
      workspaceId,
      termId,
      eventId: 'evt_2026_11_advent',
      driveFileId: 'demo_advent_schedule_pdf',
      name: '2026_대림절_전체진행표.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 640_000,
      category: 'document',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: false,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_yeeun',
      uploadedAt: nowIso,
    },
    {
      id: 'dfile_2026_2',
      workspaceId,
      termId,
      eventId: 'evt_2026_12_volunteer',
      folderId: 'dfold_volunteer_budget',
      driveFileId: 'demo_volunteer_budget_xlsx',
      name: '연말_토요봉사프로젝트_기부금_100만원_계획안.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1_180_000,
      category: 'document',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: true,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_subin',
      uploadedAt: nowIso,
    },
    {
      id: 'dfile_2026_2b',
      workspaceId,
      termId,
      eventId: 'evt_2026_12_volunteer',
      driveFileId: 'demo_volunteer_checklist_pdf',
      name: '청년부실_1단계_대청소_체크리스트.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 510_000,
      category: 'document',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: true,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_hayul',
      uploadedAt: nowIso,
    },
    {
      id: 'dfile_2026_3',
      workspaceId,
      termId,
      eventId: 'evt_2026_02_winter_retreat',
      folderId: 'dfold_winter_media',
      driveFileId: 'demo_winter_retreat_video',
      name: '2026_겨울수련회_하이라이트_스케치.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 142_000_000,
      category: 'video',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      downloadLink: 'https://drive.google.com/drive/my-drive',
      isPublicShared: true,
      storageBackend: 'demo_sample',
      uploadedByMemberId: 'mem_songyeon',
      uploadedAt: nowIso,
    },
  ];

  const meetingNotes: MeetingNote[] = [
    {
      id: 'mnote_2026_11_monthly',
      workspaceId,
      termId,
      scope: 'MONTHLY',
      monthKey: '2026-11',
      title: '2026년 11월 월례회 회의록',
      meetingDate: '2026-11-07',
      location: '등주교회 청년부실',
      attendeeMemberIds: [
        'mem_yurang',
        'mem_nahyun',
        'mem_donghoon',
        'mem_wangyu',
        'mem_songyeon',
        'mem_yeeun',
        'mem_yuhee',
        'mem_gyueon',
      ],
      agendaItems: [
        '11월 대림절 묵상집 & 기도회 준비 현황 점검',
        '연말 토요봉사프로젝트(청년부실 대청소·기부금 100만원) 집행 계획',
        '2026 송년회 선물 예산(1만원대) 및 공동체 순서 확정',
        '주일 대표기도·주일 간증 비가입 목원 전달 체계 점검',
      ],
      summary:
        '연말 3대 핵심 사역(대림절 묵상집, 토요봉사프로젝트, 송년회)의 준비 기간 중첩을 공정표로 조율하고, 기부금 100만원 집행 및 목원 간증 사전 전달 원칙을 확정했습니다.',
      decisions: [
        '모든 연말 행사는 기본 준비 30일·사후 정산 7일 기준으로 공정표에서 중첩 일정을 사전 조율한다.',
        '연말 토요봉사프로젝트는 1단계 청년부실 대청소 후 기부금 100만원 전달로 진행한다.',
        '송년회 개인 선물 교환은 1만원대 기준으로 통일하고 전 목장이 함께 참여한다.',
        '허브 미가입 목원의 주일 간증·대표기도 순서는 담당 목자가 1주 전 알림을 받아 직접 전달한다.',
      ],
      body: [
        '### 1. 대림절 묵상집 & 기도회 점검',
        '- 묵상집 인쇄 발주 및 아침라디오 오디오 묵상 업로드를 11월 말까지 마무리하기로 함.',
        '- 본당 기도회 순서와 홍보 카드뉴스 배포 일정을 대림절 TF에서 최종 확정하기로 함.',
        '',
        '### 2. 연말 토요봉사프로젝트 & 송년회 조율',
        '- 대림절 기간과 준비 일정이 겹치므로 토요봉사 TF와 송년회 TF 간 인력·예산 일정을 미리 공유함.',
        '- 기부금 100만원은 회계 확인 후 연말 봉사 당일 전달하기로 의결함.',
      ].join('\n'),
      actionItems: [
        {
          id: 'mact_11m_1',
          text: '연말 토요봉사 기부금 100만원 지출 결의서 및 영수증 증빙 준비',
          ownerMemberId: 'mem_donghoon',
          ownerNameHint: '김동훈',
          dueDate: '2026-12-05',
          done: false,
        },
        {
          id: 'mact_11m_2',
          text: '12월 주일 대표기도·간증 담당 목원에게 목자 전달 알림 발송',
          ownerMemberId: 'mem_wangyu',
          ownerNameHint: '최완규',
          dueDate: '2026-11-28',
          done: true,
        },
      ],
      authorMemberId: 'mem_wangyu',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'mnote_2026_11_advent_tf',
      workspaceId,
      termId,
      scope: 'EVENT_TF',
      eventId: 'evt_2026_11_advent',
      title: '대림절 묵상집 & 기도회 1차 TF 회의록',
      meetingDate: '2026-11-10',
      location: '청년부 소그룹실',
      attendeeMemberIds: ['mem_yeeun', 'mem_juhyang', 'mem_yurang'],
      agendaItems: [
        '대림절 묵상집 원고 마감 및 인쇄소 발주 수량 확정 (120부)',
        '매일 아침라디오 음성 묵상 녹음자 섭외 및 편집 일정',
        '주일 예배 광고용 홍보 카드뉴스 디자인 시안 검토',
      ],
      summary:
        '녹음 분석 결과: 대림절 묵상집 120부 인쇄 발주 일정과 아침라디오 음성 묵상 배포 방식을 확정하고, 홍보 카드뉴스 제작 및 회계 예산 승인 요청 역할을 분담했습니다.',
      decisions: [
        '묵상집은 120부 기준으로 11월 20일까지 인쇄 발주를 완료한다.',
        '아침라디오 오디오 묵상은 매일 오전 7시 청년부 전체 카톡방에 업로드한다.',
        '인쇄비 및 간식비 정산은 행사 종료 후 7일 이내 자료실 예산·정산 폴더에 취합한다.',
      ],
      body: [
        '### 1. 묵상집 제작 및 배부',
        '- 원고 교정 1차 완료 후 표지 디자인을 확정하여 인쇄소에 PDF 넘기기로 함.',
        '- 11월 29일 주일 예배 전후로 목장별 수량에 맞춰 배부하기로 함.',
        '',
        '### 2. 아침라디오 및 홍보',
        '- 홍보 카드뉴스 초안은 자료실 `포스터·홍보물` 폴더에 업로드해 TF 전체 검수 후 공지함.',
      ].join('\n'),
      actionItems: [
        {
          id: 'mact_adv_1',
          text: '대림절 묵상집 120부 인쇄소 견적 확정 및 회계 결제 요청',
          ownerMemberId: 'mem_yeeun',
          ownerNameHint: '김예은',
          dueDate: '2026-11-20',
          done: false,
        },
        {
          id: 'mact_adv_2',
          text: '아침라디오 1주차 녹음자 섭외 및 대본 공유',
          ownerMemberId: 'mem_juhyang',
          ownerNameHint: '김주향',
          dueDate: '2026-11-24',
          done: false,
        },
        {
          id: 'mact_adv_3',
          text: '주일 광고용 대림절 안내 카드뉴스 최종본 배포',
          ownerMemberId: 'mem_juhyang',
          ownerNameHint: '김주향',
          dueDate: '2026-11-26',
          done: true,
        },
      ],
      audioFileName: '2026-11-10_대림절TF_1차회의.m4a',
      generatedByAi: true,
      aiModelUsed: GEMINI_MEETING_MODEL,
      authorMemberId: 'mem_yeeun',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const ministryBudgetPolicy: MinistryBudgetPolicy = {
    termId,
    summary:
      '목장 사역비는 목원 심방과 공동체 교제를 위해 목장별로 배정되는 공식 예산입니다. 정해진 항목과 증빙 기한에 맞춰 투명하게 집행해 주세요.',
    settlementDeadlineDays: DEFAULT_EVENT_POST_DAYS,
    clauses: [
      {
        id: 'pol_visit_1',
        category: '심방비',
        title: '심방비 사용 범위 및 기준',
        detail:
          '장기결석·새가족·환우·입대·취업/졸업 등 개인 심방 식사·음료 및 격려 선물에 사용합니다. (1회 심방 기준 1인당 15,000원~20,000원 내외 권장)',
      },
      {
        id: 'pol_fellow_1',
        category: '회식·모임비',
        title: '목장 회식·모임비 집행 원칙',
        detail:
          '주일 목장 모임 다과, 정기 목장 회식 및 아웃팅 식비에 사용합니다. 목장원 과반 이상 참석을 권장하며 주류 구입은 불가합니다.',
      },
      {
        id: 'pol_receipt_1',
        category: '증빙·정산',
        title: '영수증 제출 및 정산 기한',
        detail:
          '체크카드 결제 또는 개인 선결제 후 7일 이내(월말 지출은 해당 월 마지막 주일까지) 실물·사진 영수증과 참석 인원 메모를 회계에게 제출합니다.',
      },
      {
        id: 'pol_common_1',
        category: '공통 원칙',
        title: '예산 초과·이월 및 항목 전용',
        detail:
          '배정된 월/분기 예산 범위 내 집행을 원칙으로 하며, 부득이한 초과 지출이나 심방비↔회식비 전용이 필요할 경우 사전에 회계·임원단과 협의합니다.',
      },
    ],
    updatedAt: nowIso,
  };

  const orgChart: OrgChartConfig = {
    termId,
    pastor: {
      memberId: 'mem_pastor',
      name: '담당 목사님',
      roleTitle: '담당 교역자',
      note: '행정·목양 양측 총괄',
    },
    directorDeacon: {
      name: '부장 집사님',
      roleTitle: '부장집사',
      note: '행정팀 총괄',
    },
    functionalTeams: [
      {
        id: 'fteam_newcomer',
        name: '새가족팀',
        description: '새가족 환영, 등록 안내, 초기 정착 케어 및 목장 연계',
        leadMemberId: 'mem_nahyun',
        colorToken: 'emerald',
      },
      {
        id: 'fteam_guide',
        name: '안내팀',
        description: '주일 청년부 예배 안내, 출석 체크, 주보·공간 세팅',
        leadMemberId: 'mem_wangyu',
        colorToken: 'cyan',
      },
      {
        id: 'fteam_sports',
        name: '체육친교팀',
        description: '청년부 체육대회, 볼링·친교 프로그램 및 소그룹 교류 기획',
        leadMemberId: 'mem_juhyang',
        subLeadMemberId: 'mem_hyerim',
        colorToken: 'blue',
      },
      {
        id: 'fteam_worship',
        name: '찬양·미디어팀',
        description: '주일·기도회 찬양 인도, 음향·영상·홍보 디자인 지원',
        leadMemberId: 'mem_yumin',
        colorToken: 'violet',
      },
    ],
    mokjangUnits: [
      {
        id: 'omj_1',
        mokjangId: 'mj-1',
        name: '1목장 (김송연 목장)',
        leaderMemberId: 'mem_songyeon',
        assistantMemberIds: ['mem_gujin'],
        memberCount: 10,
        note: '새가족 2명 편성',
      },
      {
        id: 'omj_2',
        mokjangId: 'mj-2',
        name: '2목장 (김예은 목장)',
        leaderMemberId: 'mem_yeeun',
        assistantMemberIds: ['mem_jeongmin'],
        memberCount: 9,
      },
      {
        id: 'omj_3',
        mokjangId: 'mj-3',
        name: '3목장 (김유희 목장)',
        leaderMemberId: 'mem_yuhee',
        assistantMemberIds: ['mem_jonggyun'],
        memberCount: 8,
      },
      {
        id: 'omj_4',
        mokjangId: 'mj-4',
        name: '4목장 (박규언 목장)',
        leaderMemberId: 'mem_gyueon',
        memberCount: 9,
      },
      {
        id: 'omj_5',
        mokjangId: 'mj-5',
        name: '5목장 (배유민 목장)',
        leaderMemberId: 'mem_yumin',
        memberCount: 8,
      },
      {
        id: 'omj_6',
        mokjangId: 'mj-6',
        name: '6목장 (이수빈 목장)',
        leaderMemberId: 'mem_subin',
        memberCount: 8,
      },
      {
        id: 'omj_7',
        mokjangId: 'mj-7',
        name: '7목장 (정하율 목장)',
        leaderMemberId: 'mem_hayul',
        memberCount: 9,
      },
      {
        id: 'omj_8',
        mokjangId: 'mj-8',
        name: '8목장 (진성윤 목장)',
        leaderMemberId: 'mem_seongyun',
        memberCount: 8,
      },
      {
        id: 'omj_9',
        mokjangId: 'mj-9',
        name: '9목장 (최준규 목장)',
        leaderMemberId: 'mem_jungyu',
        memberCount: 8,
      },
      {
        id: 'omj_10',
        mokjangId: 'mj-10',
        name: '10목장 (최예지 목장)',
        leaderMemberId: 'mem_yeji',
        memberCount: 8,
      },
    ],
    updatedAt: nowIso,
  };

  return {
    workspace: {
      id: workspaceId,
      name: '등주교회 청년부 행사 협업 허브',
      subtitle: '2026 회기 테스트 버전 · TF × 임원 협업 & 정기 순번표',
      driveRootFolderName: '등주교회 청년부 행사 허브',
      driveRootFolderUrl: 'https://drive.google.com/drive/my-drive',
      createdAt: nowIso,
    },
    members,
    inviteCodes: [
      {
        id: 'inv_deungju_2026',
        workspaceId,
        code: 'YOUTH2026',
        label: '2026 등주교회 청년부 리더십 테스트 초대 코드',
        isActive: true,
        createdAt: nowIso,
      },
    ],
    terms: [term],
    standingRoles: bundle.standingRoles,
    tfRoles,
    phases: bundle.phases,
    memberStandingRoles,
    events,
    tfAssignments,
    tasks,
    taskComments,
    notificationRules,
    notificationLogs,
    eventTemplates: bundle.eventTemplates,
    driveFiles,
    driveFolders,
    driveFolderPermissions,
    rotationSchedules,
    meetingNotes,
    ministryBudgetPolicy,
    orgChart,
  };
}
