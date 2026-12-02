import {
  AppSnapshot,
  EventItem,
  EventTemplate,
  FiscalTerm,
  Member,
  MemberStandingRole,
  NotificationLog,
  NotificationRule,
  PhaseDef,
  StandingRoleDef,
  TaskComment,
  TaskItem,
  TfAssignment,
  TfRoleDef,
} from '../types/domain';
import { addDaysIso, todayPlainDateIso } from '../utils/temporalBridge';
import { createId, instantiateFromTemplate } from '../utils/scheduleEngine';
import { getEventModeColorToken } from '../utils/planTagEngine';

export interface TermBlueprintBundle {
  standingRoles: StandingRoleDef[];
  tfRoles: TfRoleDef[];
  phases: PhaseDef[];
  eventTemplates: EventTemplate[];
}

/** 회기 첫 시작 시 제공하는 기본 예시 프리셋 (앱 내 맞춤 구조 스튜디오에서 자유 편집/삭제 가능) */
export function buildDefaultTermPreset(termId: string): TermBlueprintBundle {
  const srPresident = createId('sr');
  const srVice = createId('sr');
  const srTreasurer = createId('sr');
  const srSecretary = createId('sr');
  const srGeneral = createId('sr');

  const standingRoles: StandingRoleDef[] = [
    {
      id: srPresident,
      termId,
      name: '회장',
      description: '기획 방향 승인, 교역자·타부서 대외 조율, 전체 회기 운영',
      colorToken: 'blue',
      sortOrder: 1,
      capabilities: {
        canManageTerm: true,
        canManageAllEvents: true,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: true,
        isPrimaryTfContact: true,
      },
    },
    {
      id: srVice,
      termId,
      name: '부회장',
      description: '병렬 TF 진행 코디네이션 및 행사 간 일정 조율',
      colorToken: 'violet',
      sortOrder: 2,
      capabilities: {
        canManageTerm: true,
        canManageAllEvents: true,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: true,
        isPrimaryTfContact: false,
      },
    },
    {
      id: srTreasurer,
      termId,
      name: '회계',
      description: '행사 예산 검토, 특별예산 청구, 선결제 정산 및 영수증 마감',
      colorToken: 'emerald',
      sortOrder: 3,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: true,
      },
    },
    {
      id: srSecretary,
      termId,
      name: '서기',
      description: '참가 신청폼·명단 취합, 주보·공지 배포 및 회의록 아카이빙',
      colorToken: 'cyan',
      sortOrder: 4,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: false,
      },
    },
    {
      id: srGeneral,
      termId,
      name: '총무',
      description: '장소 대관, 차량·비품·물품 수배 및 현장 세팅 지원',
      colorToken: 'orange',
      sortOrder: 5,
      capabilities: {
        canManageTerm: false,
        canManageAllEvents: false,
        canReceiveHandoff: true,
        canSendReminders: true,
        canManageFinance: true,
      },
    },
  ];

  const tfLead = createId('tfr');
  const tfPlan = createId('tfr');
  const tfPr = createId('tfr');
  const tfOps = createId('tfr');
  const tfMedia = createId('tfr');
  const tfMember = createId('tfr');

  const tfRoles: TfRoleDef[] = [
    {
      id: tfLead,
      termId,
      name: 'TF장',
      description: '행사 일정 총괄, 임원 핸드오프 조율 및 TF 알림 관리',
      colorToken: 'blue',
      sortOrder: 1,
      capabilities: { canManageEventTasks: true, canSendTfReminders: true },
    },
    {
      id: tfPlan,
      termId,
      name: '기획',
      description: '프로그램 기획안·타임테이블 작성 및 강사/순서 구성',
      colorToken: 'violet',
      sortOrder: 2,
      capabilities: { canManageEventTasks: false, canSendTfReminders: false },
    },
    {
      id: tfPr,
      termId,
      name: '홍보·디자인',
      description: '포스터·카드뉴스·안내 문구 제작 및 홍보 일정 관리',
      colorToken: 'rose',
      sortOrder: 3,
      capabilities: { canManageEventTasks: false, canSendTfReminders: false },
    },
    {
      id: tfOps,
      termId,
      name: '진행·현장',
      description: '레크레이션·조편성·당일 동선 및 현장 진행',
      colorToken: 'amber',
      sortOrder: 4,
      capabilities: { canManageEventTasks: false, canSendTfReminders: false },
    },
    {
      id: tfMedia,
      termId,
      name: '예배·미디어',
      description: '찬양·음향·영상·촬영 세팅 및 리허설',
      colorToken: 'cyan',
      sortOrder: 5,
      capabilities: { canManageEventTasks: false, canSendTfReminders: false },
    },
    {
      id: tfMember,
      termId,
      name: 'TF원',
      description: '행사 준비 전반 협력 및 세부 실행 지원',
      colorToken: 'slate',
      sortOrder: 6,
      capabilities: { canManageEventTasks: false, canSendTfReminders: false },
    },
  ];

  const phPlan = createId('ph');
  const phPrep = createId('ph');
  const phPr = createId('ph');
  const phExec = createId('ph');
  const phSettle = createId('ph');

  const phases: PhaseDef[] = [
    { id: phPlan, termId, name: '기획', colorToken: 'violet', sortOrder: 1 },
    { id: phPrep, termId, name: '준비·섭외', colorToken: 'blue', sortOrder: 2 },
    { id: phPr, termId, name: '홍보·신청', colorToken: 'rose', sortOrder: 3 },
    { id: phExec, termId, name: '현장 실행', colorToken: 'amber', sortOrder: 4 },
    { id: phSettle, termId, name: '정산·회고', colorToken: 'emerald', sortOrder: 5 },
  ];

  const eventTemplates: EventTemplate[] = [
    {
      id: createId('tpl'),
      termId,
      name: '수련회 · 대형 행사 플레이북',
      description: 'D-35 기획 승인부터 D+7 정산까지 TF와 임원 리드타임이 자동 세팅됩니다.',
      colorToken: 'blue',
      tasks: [
        {
          id: createId('tplt'),
          phaseId: phPlan,
          title: '행사 기획안 초안 및 주제 확정',
          description: '행사 목적, 대상, 큰 타임테이블과 예상 예산 초안을 정리합니다.',
          ownerKind: 'TF_ROLE',
          targetTfRoleId: tfPlan,
          offsetDaysFromEvent: -35,
          requiresHandoff: false,
          defaultChecklist: ['행사 주제 및 목표 정리', '강사/순서 후보군 정리', '예상 인원 산정'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
            { triggerKind: 'ON_DUE', offsetDays: 0, sendTimeKst: '09:00', recipientMode: 'TF_LEADS' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPlan,
          title: '기획안 검토 및 최종 방향 승인 요청',
          description: 'TF 기획안을 공유하고 교역자 보고 및 일정 확정을 요청합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srPresident,
          offsetDaysFromEvent: -30,
          requiresHandoff: true,
          defaultChecklist: ['기획안 링크 첨부', '교역자 확인 여부 체크'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TF_LEADS' },
            { triggerKind: 'ON_HANDOFF_EVENT', offsetDays: 0, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPrep,
          title: '장소 대관 및 차량·숙소 예약 요청',
          description: '예상 인원과 필요 공간·차량 사양을 총무에게 전달해 예약을 확정합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srGeneral,
          offsetDaysFromEvent: -28,
          requiresHandoff: true,
          defaultChecklist: ['장소 후보 및 사용 시간 전달', '차량/셔틀 필요 대수 전달', '계약금 일정 확인'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -7, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
            { triggerKind: 'BEFORE_DUE', offsetDays: -2, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPrep,
          title: '세부 예산안 검토 및 특별예산 청구 요청',
          description: '항목별 단가·수량 산출 근거를 정리해 회계에게 예산 청구 진행을 요청합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srTreasurer,
          offsetDaysFromEvent: -21,
          requiresHandoff: true,
          defaultChecklist: ['세부 예산 산출표 첨부', '자체 회비(등록비) 계획 명시', '입금 필요 기한 공유'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -5, sendTimeKst: '09:00', recipientMode: 'TF_LEADS' },
            { triggerKind: 'BEFORE_DUE', offsetDays: -1, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPr,
          title: '포스터·카드뉴스 제작 및 홍보 문구 확정',
          description: '청년부 단톡방 및 주보에 실을 홍보 이미지와 안내 문구를 완성합니다.',
          ownerKind: 'TF_ROLE',
          targetTfRoleId: tfPr,
          offsetDaysFromEvent: -21,
          requiresHandoff: false,
          defaultChecklist: ['메인 포스터 완성', '주보/SNS 문구 초안 완성'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPr,
          title: '참가 신청폼 오픈 및 주보·공식 공지 요청',
          description: '신청 항목과 홍보물을 서기에게 전달해 공식 신청 접수와 공지를 진행합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srSecretary,
          offsetDaysFromEvent: -18,
          requiresHandoff: true,
          defaultChecklist: ['신청폼 질문 항목 정리', '홍보 이미지 전달', '신청 마감일 확정'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPrep,
          title: '비품·간식·현장 물품 리스트 전달 및 발주 요청',
          description: '현장에 필요한 물품·간식·식사 수량을 확정해 총무에게 발주를 요청합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srGeneral,
          offsetDaysFromEvent: -7,
          requiresHandoff: true,
          defaultChecklist: ['최종 확정 인원 기준 수량 계산', '구매 링크 또는 수령 장소 정리'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phExec,
          title: '최종 타임테이블 확정 및 리허설 점검',
          description: '진행·미디어·예배 담당자가 함께 최종 동선과 음향·영상을 점검합니다.',
          ownerKind: 'TF_ROLE',
          targetTfRoleId: tfOps,
          offsetDaysFromEvent: -2,
          requiresHandoff: false,
          defaultChecklist: ['조편성 및 명찰 완료', '음향/PPT 최종 테스트', '당일 비상연락망 공유'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -1, sendTimeKst: '09:00', recipientMode: 'ALL_TF' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phSettle,
          title: '영수증 취합 및 행사 지출 정산 제출',
          description: '개인 선결제 내역과 모든 영수증을 취합해 회계에게 정산 마감을 요청합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srTreasurer,
          offsetDaysFromEvent: 5,
          requiresHandoff: true,
          defaultChecklist: ['모든 영수증 사진 취합', '개인 선결제 계좌 정보 정리'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -2, sendTimeKst: '09:00', recipientMode: 'TF_LEADS' },
            { triggerKind: 'OVERDUE', offsetDays: 1, sendTimeKst: '09:00', recipientMode: 'CUSTOM_STANDING_ROLE', customStandingRoleId: srVice },
          ],
        },
      ],
    },
    {
      id: createId('tpl'),
      termId,
      name: '원데이 · 소규모 행사 플레이북',
      description: '새가족 환영회, 야외예배, 찬양제 등 D-21 중심의 경량 준비 플레이북입니다.',
      colorToken: 'emerald',
      tasks: [
        {
          id: createId('tplt'),
          phaseId: phPlan,
          title: '행사 구성안 및 필요 예산 초안 작성',
          description: '행사 순서, 필요 공간, 예상 지출 항목을 간단히 정리합니다.',
          ownerKind: 'TF_ROLE',
          targetTfRoleId: tfLead,
          offsetDaysFromEvent: -21,
          requiresHandoff: false,
          defaultChecklist: ['세부 순서안 정리', '예상 예산 정리'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPrep,
          title: '교회 공간 사용 신청 및 다과·비품 지원 요청',
          description: '사용할 예배실/교육관 대관과 필요 비품을 총무에게 요청합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srGeneral,
          offsetDaysFromEvent: -14,
          requiresHandoff: true,
          defaultChecklist: ['사용 공간 및 시간 확정', '다과/비품 수량 전달'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -3, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phPr,
          title: '홍보 안내문 배포 및 참가 인원 취합 요청',
          description: '홍보 포스터와 신청 링크를 서기에게 전달해 공지합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srSecretary,
          offsetDaysFromEvent: -10,
          requiresHandoff: true,
          defaultChecklist: ['홍보 문구 확정', '신청 마감일 전달'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -2, sendTimeKst: '09:00', recipientMode: 'TASK_OWNER' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phExec,
          title: '현장 세팅 및 진행 리허설',
          description: '당일 세팅 인원 배치 및 진행 시나리오 최종 확인',
          ownerKind: 'TF_ROLE',
          targetTfRoleId: tfOps,
          offsetDaysFromEvent: -1,
          requiresHandoff: false,
          defaultChecklist: ['현장 세팅 체크리스트 확인', '음향/마이크 점검'],
          defaultRules: [
            { triggerKind: 'ON_DUE', offsetDays: 0, sendTimeKst: '09:00', recipientMode: 'ALL_TF' },
          ],
        },
        {
          id: createId('tplt'),
          phaseId: phSettle,
          title: '지출 영수증 제출 및 회계 정산 완료',
          description: '집행 내역과 영수증을 회계에게 전달해 정산합니다.',
          ownerKind: 'STANDING_ROLE',
          targetStandingRoleId: srTreasurer,
          offsetDaysFromEvent: 4,
          requiresHandoff: true,
          defaultChecklist: ['영수증 사진 전달', '계좌 정보 공유'],
          defaultRules: [
            { triggerKind: 'BEFORE_DUE', offsetDays: -1, sendTimeKst: '09:00', recipientMode: 'TF_LEADS' },
          ],
        },
      ],
    },
  ];

  return { standingRoles, tfRoles, phases, eventTemplates };
}

/** 전년도 회기의 직책·TF역할·업무단계·템플릿 구조를 ID 재매핑하여 새 회기로 안전 복제 */
export function cloneTermStructure(
  snapshot: AppSnapshot,
  sourceTermId: string,
  targetTermId: string
): TermBlueprintBundle {
  const srMap = new Map<string, string>();
  const tfrMap = new Map<string, string>();
  const phMap = new Map<string, string>();

  const standingRoles: StandingRoleDef[] = snapshot.standingRoles
    .filter((r) => r.termId === sourceTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((r) => {
      const nextId = createId('sr');
      srMap.set(r.id, nextId);
      return {
        ...r,
        id: nextId,
        termId: targetTermId,
        capabilities: { ...r.capabilities },
      };
    });

  const tfRoles: TfRoleDef[] = snapshot.tfRoles
    .filter((r) => r.termId === sourceTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((r) => {
      const nextId = createId('tfr');
      tfrMap.set(r.id, nextId);
      return {
        ...r,
        id: nextId,
        termId: targetTermId,
        capabilities: { ...r.capabilities },
      };
    });

  const phases: PhaseDef[] = snapshot.phases
    .filter((p) => p.termId === sourceTermId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => {
      const nextId = createId('ph');
      phMap.set(p.id, nextId);
      return {
        ...p,
        id: nextId,
        termId: targetTermId,
      };
    });

  const eventTemplates: EventTemplate[] = snapshot.eventTemplates
    .filter((tpl) => tpl.termId === sourceTermId)
    .map((tpl) => ({
      ...tpl,
      id: createId('tpl'),
      termId: targetTermId,
      tasks: tpl.tasks.map((t) => ({
        ...t,
        id: createId('tplt'),
        phaseId: phMap.get(t.phaseId) || phases[0]?.id || '',
        targetStandingRoleId: t.targetStandingRoleId
          ? srMap.get(t.targetStandingRoleId)
          : undefined,
        targetTfRoleId: t.targetTfRoleId ? tfrMap.get(t.targetTfRoleId) : undefined,
        defaultChecklist: [...t.defaultChecklist],
        defaultRules: t.defaultRules.map((r) => ({
          ...r,
          customStandingRoleId: r.customStandingRoleId
            ? srMap.get(r.customStandingRoleId)
            : undefined,
        })),
      })),
    }));

  return { standingRoles, tfRoles, phases, eventTemplates };
}

/** 즉시 체험 가능한 현실적인 청년부 병렬 TF 데모 스냅샷 생성 */
export function createDemoSnapshot(): AppSnapshot {
  const today = todayPlainDateIso();
  const nowIso = new Date().toISOString();
  const workspaceId = 'ws_youth_main';
  const termId = 'term_2027';

  const preset = buildDefaultTermPreset(termId);
  const [srPresident, srVice, srTreasurer, srSecretary, srGeneral] =
    preset.standingRoles;
  const [tfLead, tfPlan, tfPr, tfOps, tfMedia, tfMember] = preset.tfRoles;

  const members: Member[] = [
    {
      id: 'mem_minsu',
      workspaceId,
      name: '김민수',
      email: 'minsu@youth.church',
      avatarColor: 'blue',
      icalToken: 'ical_demo_minsu_8a21f',
      pushEnabled: true,
      joinedAt: nowIso,
    },
    {
      id: 'mem_jiyeon',
      workspaceId,
      name: '박지연',
      email: 'jiyeon@youth.church',
      avatarColor: 'violet',
      icalToken: 'ical_demo_jiyeon_4c91b',
      pushEnabled: true,
      joinedAt: nowIso,
    },
    {
      id: 'mem_seojun',
      workspaceId,
      name: '이서준',
      email: 'seojun@youth.church',
      avatarColor: 'emerald',
      icalToken: 'ical_demo_seojun_7e30d',
      pushEnabled: true,
      joinedAt: nowIso,
    },
    {
      id: 'mem_haeun',
      workspaceId,
      name: '최하은',
      email: 'haeun@youth.church',
      avatarColor: 'cyan',
      icalToken: 'ical_demo_haeun_2f18a',
      pushEnabled: false,
      joinedAt: nowIso,
    },
    {
      id: 'mem_dohyun',
      workspaceId,
      name: '정도현',
      email: 'dohyun@youth.church',
      avatarColor: 'orange',
      icalToken: 'ical_demo_dohyun_9b44e',
      pushEnabled: true,
      joinedAt: nowIso,
    },
    {
      id: 'mem_yujin',
      workspaceId,
      name: '한유진',
      email: 'yujin@youth.church',
      avatarColor: 'rose',
      icalToken: 'ical_demo_yujin_6d02c',
      pushEnabled: true,
      joinedAt: nowIso,
    },
    {
      id: 'mem_hyunwoo',
      workspaceId,
      name: '강현우',
      email: 'hyunwoo@youth.church',
      avatarColor: 'amber',
      icalToken: 'ical_demo_hyunwoo_1a77f',
      pushEnabled: false,
      joinedAt: nowIso,
    },
    {
      id: 'mem_subin',
      workspaceId,
      name: '오수빈',
      email: 'subin@youth.church',
      avatarColor: 'slate',
      icalToken: 'ical_demo_subin_5c63a',
      pushEnabled: true,
      joinedAt: nowIso,
    },
  ];

  const memberStandingRoles: MemberStandingRole[] = [
    { id: createId('msr'), termId, memberId: 'mem_minsu', standingRoleId: srPresident.id },
    { id: createId('msr'), termId, memberId: 'mem_jiyeon', standingRoleId: srVice.id },
    { id: createId('msr'), termId, memberId: 'mem_seojun', standingRoleId: srTreasurer.id },
    { id: createId('msr'), termId, memberId: 'mem_haeun', standingRoleId: srSecretary.id },
    { id: createId('msr'), termId, memberId: 'mem_dohyun', standingRoleId: srGeneral.id },
  ];

  const terms: FiscalTerm[] = [
    {
      id: termId,
      workspaceId,
      name: '2026-2027 회기',
      startDate: addDaysIso(today, -15),
      endDate: addDaysIso(today, 350),
      advisoryTfCount: 2,
      themeTitle: '복음으로 하나 되어 함께 세워가는 청년 공동체',
      annualGoal: '예배 회복과 체계적인 TF·임원 협업을 통한 지속 가능한 연간 사역 운영',
      planAuthorLabel: '등주교회 청년부 임원단',
      isActive: true,
    },
  ];

  // TF 운영 행사 4건 + 임원단 직접 주관 행사 1건 구성
  const evtChristmas: EventItem = {
    id: 'evt_christmas',
    termId,
    title: '성탄 찬양제 & 청년부 밤',
    description: '연말 성탄을 기념하는 찬양·워십·친교 연합 집회',
    location: '본당 3층 대예배실',
    colorToken: 'rose',
    startDate: addDaysIso(today, 24),
    endDate: addDaysIso(today, 24),
    operationMode: 'TF_LED',
    isRecruitingTf: true,
    advisoryTfCapacity: 4,
    planMeta: {
      category: 'WORSHIP',
      purpose: '성탄의 의미를 찬양으로 고백하고 한 해를 돌아보는 전 청년 연합 예배',
      targetAudience: '청년부 전체 및 초청 지인',
      expectedHeadcount: 90,
      estimatedBudgetKrw: 1_200_000,
      notes: '본당 음향·조명 사전 리허설 및 다과 테이블 운영',
      customTags: ['연합집회'],
    },
    status: 'ACTIVE',
    createdByMemberId: 'mem_minsu',
    createdAt: nowIso,
  };

  const evtExecWorkshop: EventItem = {
    id: 'evt_exec_workshop',
    termId,
    title: '신년 임원 · 리더십 비전 워크숍',
    description: 'TF 모집 없이 임원단이 직접 준비하는 신년 사역 방향 공유 및 목장 편성 워크숍',
    location: '교육관 3층 소예배실',
    colorToken: 'violet',
    startDate: addDaysIso(today, 38),
    endDate: addDaysIso(today, 38),
    operationMode: 'EXEC_ONLY',
    isRecruitingTf: false,
    planMeta: {
      category: 'LEADERSHIP',
      purpose: '2027 회기 표어·연간 사역안 공유, 목장 리더십 임명 및 상반기 TF 일정 확정',
      targetAudience: '임원단 및 목장 리더십',
      expectedHeadcount: 25,
      estimatedBudgetKrw: 350_000,
      notes: '별도 TF 모집 없이 임원단 직접 기획·진행',
      leadStandingRoleIds: [srPresident.id, srVice.id, srSecretary.id],
    },
    status: 'PLANNING',
    createdByMemberId: 'mem_minsu',
    createdAt: nowIso,
  };

  const evtWinterRetreat: EventItem = {
    id: 'evt_winter_retreat',
    termId,
    title: '겨울 수련회 (2박 3일)',
    description: '2027년 새해를 여는 청년부 전교인 겨울 수련회',
    location: '가평 은혜수양관',
    colorToken: 'blue',
    startDate: addDaysIso(today, 52),
    endDate: addDaysIso(today, 54),
    operationMode: 'TF_LED',
    isRecruitingTf: true,
    advisoryTfCapacity: 5,
    planMeta: {
      category: 'RETREAT',
      purpose: '말씀 집회와 소그룹 교제를 통한 새 회기 영적 재충전 및 공동체 결속',
      targetAudience: '청년부 전체',
      expectedHeadcount: 80,
      estimatedBudgetKrw: 6_800_000,
      notes: '45인승 전세버스 2대 대절, 자체 등록비 3만원 별도 수납',
      customTags: ['2박3일'],
    },
    status: 'ACTIVE',
    createdByMemberId: 'mem_minsu',
    createdAt: nowIso,
  };

  const evtWelcome: EventItem = {
    id: 'evt_welcome',
    termId,
    title: '새내기 · 새가족 환영회',
    description: '신입 청년들과 기존 목장원들이 어우러지는 환영 페스티벌',
    location: '교육관 2층 청년부실',
    colorToken: 'emerald',
    startDate: addDaysIso(today, 76),
    endDate: addDaysIso(today, 76),
    operationMode: 'TF_LED',
    isRecruitingTf: true,
    advisoryTfCapacity: 4,
    planMeta: {
      category: 'FELLOWSHIP',
      purpose: '신입 청년 및 새가족의 공동체 정착을 돕는 환대·아이스브레이킹',
      targetAudience: '새내기 · 새가족 및 목장원',
      expectedHeadcount: 65,
      estimatedBudgetKrw: 850_000,
      notes: '웰컴 키트 제작 및 목장 배정 안내 연계',
    },
    status: 'PLANNING',
    createdByMemberId: 'mem_jiyeon',
    createdAt: nowIso,
  };

  const evtPicnic: EventItem = {
    id: 'evt_picnic',
    termId,
    title: '봄 야외예배 & 한강 소풍',
    description: '목장별 교제와 야외 찬양이 함께하는 봄 소풍 행사',
    location: '여의도 한강공원',
    colorToken: 'amber',
    startDate: addDaysIso(today, 118),
    endDate: addDaysIso(today, 118),
    operationMode: 'TF_LED',
    isRecruitingTf: true,
    advisoryTfCapacity: 4,
    planMeta: {
      category: 'FELLOWSHIP',
      purpose: '목장 단위 야외 친교 및 관계 전도 활성화',
      targetAudience: '청년부 전체',
      expectedHeadcount: 75,
      estimatedBudgetKrw: 900_000,
      notes: '우천 시 교육관 2층 실내 레크리에이션으로 대체',
    },
    status: 'PLANNING',
    createdByMemberId: 'mem_jiyeon',
    createdAt: nowIso,
  };

  const events = [
    evtChristmas,
    evtExecWorkshop,
    evtWinterRetreat,
    evtWelcome,
    evtPicnic,
  ].map((evt) => ({
    ...evt,
    colorToken: getEventModeColorToken(evt),
  }));

  // 비차단 하이브리드 TF 배정 예시: 1개 참여(강현우), 2개 참여(한유진), 3개 참여(오수빈) 모두 자연스럽게 표현
  const tfAssignments: TfAssignment[] = [
    // 성탄 찬양제 TF
    { id: createId('tfa'), eventId: evtChristmas.id, memberId: 'mem_yujin', tfRoleId: tfLead.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    { id: createId('tfa'), eventId: evtChristmas.id, memberId: 'mem_subin', tfRoleId: tfPr.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    { id: createId('tfa'), eventId: evtChristmas.id, memberId: 'mem_hyunwoo', tfRoleId: tfMedia.id, assignedByMode: 'ADMIN_ASSIGNED', joinedAt: nowIso },
    // 겨울 수련회 TF
    { id: createId('tfa'), eventId: evtWinterRetreat.id, memberId: 'mem_subin', tfRoleId: tfLead.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    { id: createId('tfa'), eventId: evtWinterRetreat.id, memberId: 'mem_yujin', tfRoleId: tfPlan.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    { id: createId('tfa'), eventId: evtWinterRetreat.id, memberId: 'mem_jiyeon', tfRoleId: tfOps.id, assignedByMode: 'ADMIN_ASSIGNED', joinedAt: nowIso },
    // 새가족 환영회 TF
    { id: createId('tfa'), eventId: evtWelcome.id, memberId: 'mem_subin', tfRoleId: tfPlan.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    { id: createId('tfa'), eventId: evtWelcome.id, memberId: 'mem_haeun', tfRoleId: tfPr.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
    // 봄 야외예배 TF
    { id: createId('tfa'), eventId: evtPicnic.id, memberId: 'mem_minsu', tfRoleId: tfMember.id, assignedByMode: 'SELF_VOLUNTEER', joinedAt: nowIso },
  ];

  const largeTpl = preset.eventTemplates[0];
  const smallTpl = preset.eventTemplates[1];
  const fallbackPhase = preset.phases[0].id;

  const instChristmas = instantiateFromTemplate(evtChristmas, smallTpl, fallbackPhase);
  const instRetreat = instantiateFromTemplate(evtWinterRetreat, largeTpl, fallbackPhase);
  const instWelcome = instantiateFromTemplate(evtWelcome, smallTpl, fallbackPhase);

  // 진행 감각이 살아있도록 일부 업무 상태를 현실적으로 조정
  if (instChristmas.tasks[0]) {
    instChristmas.tasks[0].status = 'DONE';
    instChristmas.tasks[0].checklist.forEach((c) => { c.done = true; });
  }
  if (instChristmas.tasks[1]) {
    instChristmas.tasks[1].status = 'IN_PROGRESS';
    instChristmas.tasks[1].handoffStatus = 'REQUESTED';
    instChristmas.tasks[1].attachments = [
      { id: createId('att'), label: '본당 사용·다과 요청 시트', url: 'https://docs.google.com' },
    ];
  }
  if (instChristmas.tasks[2]) {
    instChristmas.tasks[2].handoffStatus = 'REQUESTED';
  }

  if (instRetreat.tasks[0]) {
    instRetreat.tasks[0].status = 'DONE';
  }
  if (instRetreat.tasks[1]) {
    instRetreat.tasks[1].status = 'DONE';
    instRetreat.tasks[1].handoffStatus = 'COMPLETED';
  }
  if (instRetreat.tasks[2]) {
    instRetreat.tasks[2].status = 'IN_PROGRESS';
    instRetreat.tasks[2].handoffStatus = 'REQUESTED';
    instRetreat.tasks[2].attachments = [
      { id: createId('att'), label: '가평 수양관 견적서 PDF', url: 'https://drive.google.com' },
    ];
  }
  if (instRetreat.tasks[3]) {
    instRetreat.tasks[3].status = 'IN_PROGRESS';
    instRetreat.tasks[3].handoffStatus = 'REQUESTED';
    instRetreat.tasks[3].attachments = [
      { id: createId('att'), label: '겨울수련회 세부예산안 초안', url: 'https://docs.google.com' },
    ];
  }

  const execWorkshopTasks: TaskItem[] = [
    {
      id: createId('task'),
      eventId: evtExecWorkshop.id,
      phaseId: preset.phases[0].id,
      title: '연간 사역안 및 비전 발제 자료 정리',
      description: '임원단 협의안을 바탕으로 2027 회기 표어와 주요 사역 로드맵 자료를 확정합니다.',
      ownerKind: 'STANDING_ROLE',
      targetStandingRoleId: srPresident.id,
      offsetDaysFromEvent: -10,
      dueDate: addDaysIso(evtExecWorkshop.startDate, -10),
      isDatePinned: false,
      status: 'IN_PROGRESS',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [
        { id: createId('chk'), text: '회기 연간계획안 최종 검토', done: true },
        { id: createId('chk'), text: '교역자 확인 및 일정 조율', done: false },
      ],
      attachments: [],
      sortOrder: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: createId('task'),
      eventId: evtExecWorkshop.id,
      phaseId: preset.phases[1]?.id || fallbackPhase,
      title: '리더십 참석 인원 취합 및 유인물·다과 준비',
      description: '목장 리더십 참석 여부를 확인하고 소예배실 세팅 및 다과를 준비합니다.',
      ownerKind: 'STANDING_ROLE',
      targetStandingRoleId: srSecretary.id,
      offsetDaysFromEvent: -4,
      dueDate: addDaysIso(evtExecWorkshop.startDate, -4),
      isDatePinned: false,
      status: 'TODO',
      requiresHandoff: false,
      handoffStatus: 'NONE',
      checklist: [
        { id: createId('chk'), text: '리더십 참석 조사 마감', done: false },
        { id: createId('chk'), text: '연간계획안 배포자료 출력', done: false },
      ],
      attachments: [],
      sortOrder: 2,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const tasks: TaskItem[] = [
    ...instChristmas.tasks,
    ...execWorkshopTasks,
    ...instRetreat.tasks,
    ...instWelcome.tasks,
  ];
  const notificationRules: NotificationRule[] = [
    ...instChristmas.rules,
    ...instRetreat.rules,
    ...instWelcome.rules,
  ];

  const taskComments: TaskComment[] = [];
  if (instRetreat.tasks[3]) {
    taskComments.push({
      id: createId('cmt'),
      taskId: instRetreat.tasks[3].id,
      authorMemberId: 'mem_subin',
      body: '강사 사례비와 45인승 버스 2대 견적 반영했습니다! 회계 확인 부탁드려요.',
      createdAt: nowIso,
    });
  }
  if (instChristmas.tasks[1]) {
    taskComments.push({
      id: createId('cmt'),
      taskId: instChristmas.tasks[1].id,
      authorMemberId: 'mem_yujin',
      body: '오후 5시부터 본당 리허설 가능할지 총무님 확인 부탁드립니다!',
      createdAt: nowIso,
    });
  }

  const notificationLogs: NotificationLog[] = [
    {
      id: createId('nlog'),
      workspaceId,
      termId,
      eventId: evtWinterRetreat.id,
      taskId: instRetreat.tasks[3]?.id,
      recipientMemberId: 'mem_seojun',
      senderMemberId: 'mem_subin',
      channel: 'IN_APP',
      kind: 'HANDOFF',
      title: '[겨울 수련회] 회계 직책 지원 요청 도착',
      body: '오수빈(TF장)님이 "세부 예산안 검토 및 특별예산 청구 요청"을 제출했습니다.',
      isRead: false,
      createdAt: nowIso,
    },
    {
      id: createId('nlog'),
      workspaceId,
      termId,
      eventId: evtChristmas.id,
      taskId: instChristmas.tasks[1]?.id,
      recipientMemberId: 'mem_dohyun',
      senderMemberId: 'mem_yujin',
      channel: 'IN_APP',
      kind: 'HANDOFF',
      title: '[성탄 찬양제] 총무 직책 지원 요청 도착',
      body: '한유진(TF장)님이 "교회 공간 사용 신청 및 다과·비품 지원 요청"을 제출했습니다.',
      isRead: false,
      createdAt: nowIso,
    },
    {
      id: createId('nlog'),
      workspaceId,
      termId,
      eventId: evtChristmas.id,
      taskId: instChristmas.tasks[2]?.id,
      recipientMemberId: 'mem_minsu',
      channel: 'IN_APP',
      kind: 'AUTO_SCHEDULE',
      title: '[성탄 찬양제] 병렬 준비 D-10 체크 리마인더',
      body: '성탄 찬양제 홍보·신청 단계와 겨울 수련회 예산 청구 일정이 이번 주 함께 진행 중입니다.',
      isRead: false,
      createdAt: nowIso,
    },
  ];

  return {
    workspace: {
      id: workspaceId,
      name: '등주교회 청년부 행사 협업 허브',
      subtitle: '행사별 TF 기획·실행 × 맞춤형 임원단 지원 워크스페이스',
      driveRootFolderName: '등주교회 청년부 행사 허브',
      driveRootFolderUrl: 'https://drive.google.com/drive/my-drive',
      createdAt: nowIso,
    },
    members,
    inviteCodes: [
      {
        id: 'inv_2027_leader',
        workspaceId,
        code: 'YOUTH2027',
        label: '2026-2027 리더십 합류 코드',
        isActive: true,
        createdAt: nowIso,
      },
    ],
    terms,
    standingRoles: preset.standingRoles,
    tfRoles: preset.tfRoles,
    phases: preset.phases,
    memberStandingRoles,
    events,
    tfAssignments,
    tasks,
    taskComments,
    notificationRules,
    notificationLogs,
    eventTemplates: preset.eventTemplates,
    driveFiles: [
      {
        id: 'dfile_demo_1',
        workspaceId,
        termId,
        eventId: evtWinterRetreat.id,
        taskId: instRetreat.tasks[3]?.id,
        driveFileId: 'demo_sample_budget_pdf',
        name: '2027_겨울수련회_세부예산안_초안.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2_480_000,
        category: 'document',
        webViewLink: 'https://drive.google.com/drive/my-drive',
        downloadLink: 'https://drive.google.com/drive/my-drive',
        isPublicShared: true,
        storageBackend: 'demo_sample',
        uploadedByMemberId: 'mem_subin',
        uploadedAt: nowIso,
      },
      {
        id: 'dfile_demo_2',
        workspaceId,
        termId,
        eventId: evtWinterRetreat.id,
        driveFileId: 'demo_sample_teaser_mp4',
        name: '2027_겨울수련회_홍보티저_4K.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 184_500_000,
        category: 'video',
        webViewLink: 'https://drive.google.com/drive/my-drive',
        downloadLink: 'https://drive.google.com/drive/my-drive',
        isPublicShared: true,
        storageBackend: 'demo_sample',
        uploadedByMemberId: 'mem_yujin',
        uploadedAt: nowIso,
      },
      {
        id: 'dfile_demo_3',
        workspaceId,
        termId,
        eventId: evtChristmas.id,
        driveFileId: 'demo_sample_poster_png',
        name: '성탄찬양제_메인포스터_최종.png',
        mimeType: 'image/png',
        sizeBytes: 6_820_000,
        category: 'image',
        webViewLink: 'https://drive.google.com/drive/my-drive',
        downloadLink: 'https://drive.google.com/drive/my-drive',
        isPublicShared: true,
        storageBackend: 'demo_sample',
        uploadedByMemberId: 'mem_subin',
        uploadedAt: nowIso,
      },
      {
        id: 'dfile_demo_4',
        workspaceId,
        termId,
        eventId: evtChristmas.id,
        driveFileId: 'demo_sample_worship_pptx',
        name: '성탄찬양제_찬양가사_슬라이드.pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        sizeBytes: 19_400_000,
        category: 'slide',
        webViewLink: 'https://drive.google.com/drive/my-drive',
        downloadLink: 'https://drive.google.com/drive/my-drive',
        isPublicShared: false,
        storageBackend: 'demo_sample',
        uploadedByMemberId: 'mem_hyunwoo',
        uploadedAt: nowIso,
      },
    ],
    driveFolders: [],
    driveFolderPermissions: [],
    rotationSchedules: [],
    meetingNotes: [],
  };
}
