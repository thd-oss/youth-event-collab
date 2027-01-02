export type ColorToken =
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'violet'
  | 'cyan'
  | 'orange'
  | 'slate';

export interface Workspace {
  id: string;
  name: string;
  subtitle: string;
  /** 공용 Google Drive 허브 루트 폴더명 */
  driveRootFolderName?: string;
  driveRootFolderUrl?: string;
  /** 재정 권한자(canManageFinance) 전용 Google Drive 보안 루트 폴더 ID (공용 루트와 ACL 분리) */
  financeDriveRootFolderId?: string;
  financeDriveRootFolderName?: string;
  financeDriveRootFolderUrl?: string;
  createdAt: string;
}

export interface Member {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  avatarColor: ColorToken;
  icalToken: string;
  pushEnabled: boolean;
  joinedAt: string;
}

export interface InviteCode {
  id: string;
  workspaceId: string;
  code: string;
  label: string;
  isActive: boolean;
  createdAt: string;
}

/** 회기(연도) 메타데이터 — 모든 직책·역할·단계·템플릿의 스코프 단위 */
export interface FiscalTerm {
  id: string;
  workspaceId: string;
  name: string; // 예: "2027 회기"
  startDate: string; // YYYY-MM-DD (PlainDate)
  endDate: string; // YYYY-MM-DD (PlainDate)
  /** 소프트 권장 TF 참여 수 (시스템 차단 없이 안내 배지 용도로만 사용) */
  advisoryTfCount: number;
  /** 연간계획안 표어 / 주제 말씀 (선택) */
  themeTitle?: string;
  /** 연간 사역 핵심 목표 (선택) */
  annualGoal?: string;
  /** 연간계획안 작성 주체 표기 (선택) */
  planAuthorLabel?: string;
  /** 회기 통합 마스터 Google Sheets ID (8탭 양방향 동기화용) */
  masterSheetId?: string;
  /** 회기 통합 마스터 Google Sheets URL */
  masterSheetUrl?: string;
  /** 마스터 Google Sheets 내 '5_정기순번표' 탭 gid (딥링크 직행용) */
  masterSheetRotationGid?: number;
  /** 마지막 Google Sheets 동기화 시각 (ISO) */
  lastSheetSyncAt?: string;
  isActive: boolean;
}

/** 상시 직책(임원)의 Capability 권한 플래그 (직책명 하드코딩 금지) */
export interface StandingRoleCapabilities {
  /** 회기 설정, 상시 직책, TF 역할, 업무 단계, 행사 템플릿 편집 권한 */
  canManageTerm: boolean;
  /** 전 행사 일정 및 TF 매칭 관리 권한 */
  canManageAllEvents: boolean;
  /** TF로부터 경량 핸드오프(지원 요청)를 수신·처리할 수 있는 직책 여부 */
  canReceiveHandoff: boolean;
  /** 전 행사 대상 역할별 수동 알림 발송 권한 */
  canSendReminders: boolean;
  /** 회계·결산 모드(장부·영수증·이중결재 인쇄·예산안) 접근 및 전체 목장 사역비 관리 권한 */
  canManageFinance?: boolean;
  /** 비공개 잠금 상태의 조직도 열람·편집 및 잠금 전환 권한 (기본: 회장·부회장·교역자) */
  canAccessLockedOrgChart?: boolean;
  /** TF–임원 소통 대표 창구(회장 단일 접수·내부 임원 배분) 여부 */
  isPrimaryTfContact?: boolean;
}

/** 회기별 커스텀 상시 직책(임원) 정의 */
export interface StandingRoleDef {
  id: string;
  termId: string;
  name: string;
  description: string;
  colorToken: ColorToken;
  sortOrder: number;
  capabilities: StandingRoleCapabilities;
}

/** 행사별 TF 역할의 Capability 권한 플래그 */
export interface TfRoleCapabilities {
  /** 해당 행사의 일정·업무·알림 규칙 편집 권한 */
  canManageEventTasks: boolean;
  /** 해당 행사 TF 내부 및 관련 역할에 수동 알림 발송 권한 */
  canSendTfReminders: boolean;
}

/** 회기별 커스텀 TF 세부 역할 정의 */
export interface TfRoleDef {
  id: string;
  termId: string;
  name: string;
  description: string;
  colorToken: ColorToken;
  sortOrder: number;
  capabilities: TfRoleCapabilities;
}

/** 회기별 커스텀 업무 단계 정의 */
export interface PhaseDef {
  id: string;
  termId: string;
  name: string;
  colorToken: ColorToken;
  sortOrder: number;
}

/** 멤버 ↔ 회기별 상시 직책 매핑 (1인이 복수 직책 겸임도 유연하게 지원) */
export interface MemberStandingRole {
  id: string;
  termId: string;
  memberId: string;
  standingRoleId: string;
}

export type EventStatus = 'PLANNING' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

/** @deprecated 단일 담당 멤버 모델 전환 후 레거시 스냅샷 호환용으로만 유지 */
export type EventOperationMode = 'TF_LED' | 'EXEC_ONLY';

/** 연간계획안 행사 분류 */
export type EventCategory =
  | 'WORSHIP'
  | 'RETREAT'
  | 'FELLOWSHIP'
  | 'MISSION'
  | 'LEADERSHIP'
  | 'EDUCATION'
  | 'ETC';

/** 연간계획안 서식화 및 기획 메타데이터 (EventItem SSOT 확장) */
export interface EventPlanMeta {
  category: EventCategory;
  purpose: string;
  targetAudience: string;
  expectedHeadcount?: number;
  estimatedBudgetKrw?: number;
  notes?: string;
  /** 사용자가 추가한 보조 태그 (# 없이 저장) */
  customTags?: string[];
  /** @deprecated 레거시 임원 주관 행사 마이그레이션 전용 */
  leadStandingRoleIds?: string[];
}

/** 모든 행사의 기본 사전 준비기간 (1개월 = 30일) */
export const DEFAULT_EVENT_PREP_DAYS = 30;
/** 모든 행사의 기본 사후 정산·정리기간 (1주일 = 7일) */
export const DEFAULT_EVENT_POST_DAYS = 7;

export interface EventItem {
  id: string;
  termId: string;
  title: string;
  description: string;
  location: string;
  colorToken: ColorToken;
  startDate: string; // YYYY-MM-DD (D-Day 시작일)
  endDate: string; // YYYY-MM-DD (종료일)
  /** 사전 준비기간 일수 (미설정 시 기본 30일 적용) */
  prepLeadDays?: number;
  /** 사후 정산·정리기간 일수 (미설정 시 기본 7일 적용) */
  postSettleDays?: number;
  /** @deprecated 레거시 스냅샷 마이그레이션 전용 (신규 행사는 단일 담당 멤버 모델 사용) */
  operationMode?: EventOperationMode;
  /** TF 자원 신청 보드 노출 여부 (기본값: false) */
  isRecruitingTf: boolean;
  /** 선택적 권장 TF 인원 수 (소프트 가이드, 차단 없음) */
  advisoryTfCapacity?: number;
  /** 행사별 커스텀 추천 TF 역할 목록 (자유 추가·삭제 가능) */
  customTfRoleSuggestions?: string[];
  /** 연간계획안 메타데이터 */
  planMeta?: EventPlanMeta;
  /** 자동 생성된 행사 Google Drive 폴더 ID (실연동 권한·탐색용, 선택) */
  driveFolderId?: string;
  /** 자동 생성된 행사 Google Drive 폴더 URL (선택) */
  driveFolderUrl?: string;
  status: EventStatus;
  createdByMemberId: string;
  createdAt: string;
}

export type TfAssignmentMode = 'SELF_VOLUNTEER' | 'ADMIN_ASSIGNED';

export interface TfAssignment {
  id: string;
  eventId: string;
  memberId: string;
  tfRoleId: string;
  /** 사용자가 자유롭게 입력·수정한 역할명 (미입력 시 tfRoleId의 기본 명칭 사용) */
  customRoleLabel?: string;
  /** 행사 TF장(업무·일정·자료 권한) 여부 (미설정 시 tfRoleId.capabilities.canManageEventTasks 폴백) */
  isTfLead?: boolean;
  assignedByMode: TfAssignmentMode;
  joinedAt: string;
}

export type TaskOwnerKind = 'TF_ROLE' | 'STANDING_ROLE' | 'INDIVIDUAL';
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type HandoffStatus =
  | 'NONE'
  | 'DRAFT'
  | 'REQUESTED'
  | 'REVISION_NEEDED'
  | 'COMPLETED';

export interface TaskChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /** 체크리스트 항목별 개별 담당 회원 ID 목록 (TF 멤버 또는 회장) */
  assigneeMemberIds?: string[];
}

export interface TaskAttachmentLink {
  id: string;
  label: string;
  url: string;
  /** Drive 파일 허브(DriveFileItem)와 연결된 경우 ID 참조 */
  driveFileItemId?: string;
}

export type DriveFileCategory = 'video' | 'slide' | 'image' | 'document' | 'etc';

export type DriveFolderAccessRole = 'none' | 'reader' | 'writer';

export interface DriveFolderItem {
  id: string;
  workspaceId: string;
  termId: string;
  eventId: string;
  /** 상위 하위폴더 ID (없으면 행사 루트 폴더 바로 아래) */
  parentFolderId?: string;
  /** Google Drive 폴더 ID */
  driveFolderId: string;
  name: string;
  webViewLink: string;
  createdByMemberId: string;
  createdAt: string;
}

export interface DriveFolderPermission {
  id: string;
  workspaceId: string;
  eventId: string;
  memberId: string;
  role: DriveFolderAccessRole;
  /** Google Drive Permission ID (실연동 시 수정·회수용) */
  drivePermissionId?: string;
  updatedByMemberId: string;
  updatedAt: string;
}

export interface DriveFileItem {
  id: string;
  workspaceId: string;
  termId: string;
  eventId: string;
  /** 속한 하위 폴더 ID (없으면 행사 루트 폴더) */
  folderId?: string;
  taskId?: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  category: DriveFileCategory;
  webViewLink: string;
  downloadLink: string;
  isPublicShared: boolean;
  storageBackend: 'google_drive' | 'local_indexeddb' | 'demo_sample';
  uploadedByMemberId: string;
  uploadedAt: string;
}

export interface DriveQuotaInfo {
  usedBytes: number;
  limitBytes: number;
  source: 'google_drive' | 'local_demo';
  connectedEmail?: string;
  rootFolderUrl?: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorMemberId: string;
  body: string;
  createdAt: string;
}

/** 업무 마감일 계산 방식: FIXED=개별 독립 날짜(기본), LINKED_TO_EVENT=행사 시작일 변동 연동(D-N) */
export type TaskDueDateMode = 'FIXED' | 'LINKED_TO_EVENT';

/** 단일 업무 SSOT — TF 일정표와 상시 직책 인박스가 동일 레코드를 공유 */
export interface TaskItem {
  id: string;
  eventId: string;
  phaseId: string;
  title: string;
  description: string;
  ownerKind: TaskOwnerKind;
  targetStandingRoleId?: string;
  targetTfRoleId?: string;
  /** 레거시 단일 담당자 ID (하위 호환용, 신규 저장 시 assigneeMemberIds[0]과 동기화) */
  assigneeMemberId?: string;
  /** 복수 담당 회원 ID 목록 (직접 지정 시 주 담당자 목록, 역할 지정 시 추가 공동 담당자) */
  assigneeMemberIds?: string[];
  /** 마감일 연동 모드 (미지정 레거시 데이터는 개별 독립 FIXED로 해석) */
  dueDateMode?: TaskDueDateMode;
  /** 행사 시작일 기준 상대 일수 (예: -21, -7, 0, +7). 독립 날짜면 null */
  offsetDaysFromEvent: number | null;
  dueDate: string; // YYYY-MM-DD
  /** 구버전 호환 플래그 (dueDateMode === 'FIXED'일 때 true) */
  isDatePinned: boolean;
  status: TaskStatus;
  /** 경량 핸드오프 활성화 여부 */
  requiresHandoff: boolean;
  handoffStatus: HandoffStatus;
  /** 회장 대표 창구 접수 후 내부 실무 임원에게 배분된 직책 ID (예: 회계·총무·서기) */
  delegatedStandingRoleId?: string;
  delegatedByMemberId?: string;
  delegatedAt?: string;
  checklist: TaskChecklistItem[];
  attachments: TaskAttachmentLink[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type NotificationTriggerKind =
  | 'BEFORE_DUE'
  | 'ON_DUE'
  | 'OVERDUE'
  | 'ON_HANDOFF_EVENT';

export type NotificationRecipientMode =
  | 'TASK_OWNER'
  | 'CUSTOM_STANDING_ROLE'
  | 'CUSTOM_MEMBERS'
  | 'TF_LEADS'
  | 'ALL_TF';

export interface NotificationRule {
  id: string;
  taskId: string;
  triggerKind: NotificationTriggerKind;
  /** 마감일 기준 오프셋 (예: -7, -3, -1, 0, +1) */
  offsetDays: number;
  /** 발송 시각 (HH:MM, Asia/Seoul 기준) */
  sendTimeKst: string;
  recipientMode: NotificationRecipientMode;
  customStandingRoleId?: string;
  /** recipientMode === 'CUSTOM_MEMBERS'일 때 지정 수신 회원 ID 목록 */
  customMemberIds?: string[];
  customMessage?: string;
  isEnabled: boolean;
}

export type NotificationKind =
  | 'AUTO_SCHEDULE'
  | 'HANDOFF'
  | 'MANUAL_REMINDER'
  | 'PLAN_UPDATE';

export type PushAudienceGroup =
  | 'EVENT_TF'
  | 'PRESIDENT'
  | 'EXECUTIVES'
  | 'PASTOR'
  | 'DIRECTOR_DEACON'
  | 'FUNCTIONAL_TEAMS'
  | 'MOKJANG_LEADERS'
  | 'ALL_LEADERSHIP';

export interface PlanUpdatePushPayload {
  audienceGroups: PushAudienceGroup[];
  recipientMemberIds: string[];
  title: string;
  body: string;
}

export interface NotificationLog {
  id: string;
  workspaceId: string;
  termId: string;
  eventId?: string;
  taskId?: string;
  recipientMemberId: string;
  senderMemberId?: string;
  channel: 'IN_APP' | 'WEB_PUSH';
  kind: NotificationKind;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export interface TemplateRuleSeed {
  triggerKind: NotificationTriggerKind;
  offsetDays: number;
  sendTimeKst: string;
  recipientMode: NotificationRecipientMode;
  customStandingRoleId?: string;
}

export interface TemplateTaskDef {
  id: string;
  phaseId: string;
  title: string;
  description: string;
  ownerKind: Exclude<TaskOwnerKind, 'INDIVIDUAL'>;
  targetStandingRoleId?: string;
  targetTfRoleId?: string;
  offsetDaysFromEvent: number;
  requiresHandoff: boolean;
  defaultChecklist: string[];
  defaultRules: TemplateRuleSeed[];
}

export interface EventTemplate {
  id: string;
  termId: string;
  name: string;
  description: string;
  colorToken: ColorToken;
  tasks: TemplateTaskDef[];
}

export type CalendarScope = 'my_tasks' | 'my_tfs' | 'all_events';

export type RotationCadence = 'MONTHLY' | 'WEEKLY' | 'CUSTOM';

/** 정기 순번표 단일 슬롯 (리더 직접 담당 또는 허브 미가입 목원 + 전달 목자 지정) */
export interface RotationSlot {
  id: string;
  /** 표시 시기 라벨 (예: "1월", "1/4", "12/13") */
  label: string;
  /** 기준 날짜 (YYYY-MM-DD, 다가오는 순번 판별 및 알림 기준) */
  dateIso?: string;
  /** 허브 가입 리더가 직접 담당할 경우 멤버 ID */
  memberId?: string;
  /** 표시 이름 (리더명 또는 허브 미가입 목원명, 휴회 시 "-") */
  assigneeName: string;
  /** 허브 미가입 목원이 담당일 때 대신 알림을 수신·전달할 목자(리더) ID */
  notifyLeaderMemberId?: string;
  /** 비고 (예: 휴회, 순서 변경 등) */
  note?: string;
}

/** 순번표 담당자 선택 후보 범위 (전체회원 · 리더십 · 목양팀) */
export type RotationEligibleScope = 'ALL' | 'LEADERSHIP' | 'SHEPHERDING';

/** 회기별 정기 순번표 (월말 기도회 · 주일 대표기도 · 간증 순서 등) */
export interface RotationSchedule {
  id: string;
  termId: string;
  title: string;
  cadence: RotationCadence;
  description: string;
  colorToken: ColorToken;
  /** 담당자 후보 범위 (미설정 레거시 데이터는 'ALL'로 해석) */
  eligibleScope?: RotationEligibleScope;
  slots: RotationSlot[];
  sortOrder: number;
}

export type MeetingNoteScope = 'MONTHLY' | 'EVENT_TF';

export type MeetingActionConvertTargetKind = 'NEW_TASK' | 'TASK_CHECKLIST';

export interface MeetingActionItem {
  id: string;
  text: string;
  ownerMemberId?: string;
  ownerNameHint?: string;
  dueDate?: string;
  /** 행사 작업실 업무로 연결된 TaskItem ID (새 업무 또는 체크목록 소속 업무) */
  convertedTaskId?: string;
  /** 연결된 대상 행사 ID (월례회 등에서 타 행사로 보낸 경우 추적) */
  convertedEventId?: string;
  /** 작업실로 보낸 방식 ('TASK' | 'CHECKLIST') */
  convertedTargetKind?: 'TASK' | 'CHECKLIST';
  /** 기존 업무 체크목록으로 추가된 경우 생성된 체크리스트 항목 ID */
  convertedChecklistItemId?: string;
  done: boolean;
}

export interface SendMeetingActionToWorkspaceParams {
  noteId: string;
  sourceKind: 'action' | 'role_checklist';
  actionItem?: MeetingActionItem;
  roleKey?: string;
  roleLabel?: string;
  roleChecklistItem?: MeetingRoleChecklistItem;
  eventId: string;
  targetKind: MeetingActionConvertTargetKind;
  phaseId?: string;
  targetTaskId?: string;
}

export interface MeetingAudioAttachment {
  fileName: string;
  driveFileId?: string;
  fileUrl?: string;
  sizeBytes?: number;
}

export type MeetingEventOpinionKind = 'FEEDBACK' | 'BRIEFING' | 'GENERAL';

/** 월례회 회의록 내 개별 행사별 피드백·브리핑 의견 항목 */
export interface MeetingEventOpinion {
  id: string;
  eventId: string;
  /** 행사 삭제·변경 이후에도 회의록 표시명을 보존하기 위한 스냅샷 제목 */
  eventTitle: string;
  /** 행사 삭제·변경 이후에도 회의록 표시 일정을 보존하기 위한 스냅샷 날짜 (YYYY-MM-DD) */
  eventStartDate?: string;
  eventEndDate?: string;
  kind: MeetingEventOpinionKind;
  opinion: string;
}

/** 월례회 회의록 내 개별 기타 안건 및 논의 내용 */
export interface MeetingEtcAgendaItem {
  id: string;
  /** 기타 안건 제목 */
  title: string;
  /** 해당 안건 논의 내용 */
  content: string;
}

/** TF 회의록 내 역할별 체크리스트 항목 (실시간 다중 편집 충돌 방지용 항목 단위 updatedAt 보유) */
export interface MeetingRoleChecklistItem {
  id: string;
  text: string;
  done: boolean;
  updatedAt: string;
  updatedByMemberId?: string;
  /** 행사 작업실 업무(TaskItem)로 연결된 ID (새 업무 또는 체크목록 소속 업무) */
  convertedTaskId?: string;
  convertedEventId?: string;
  convertedTargetKind?: 'TASK' | 'CHECKLIST';
  convertedChecklistItemId?: string;
}

/** TF 회의록 내 역할별 협업 카드 (체크리스트 + 메모) */
export interface MeetingRoleNote {
  /** 결정적 식별자: `rnote_${roleKey}` */
  id: string;
  /** tfRoleId, 정규화된 커스텀 역할 키, 또는 공통('__common__') */
  roleKey: string;
  roleLabel: string;
  assigneeMemberIds: string[];
  memo: string;
  memoUpdatedAt: string;
  memoAuthorMemberId?: string;
  checklist: MeetingRoleChecklistItem[];
  updatedAt: string;
}

/** 월례회 전체 회의록 · TF 내부 회의록 통합 모델 */
export interface MeetingNote {
  id: string;
  workspaceId: string;
  termId: string;
  scope: MeetingNoteScope;
  /** EVENT_TF 회의록일 때 연결된 행사 ID */
  eventId?: string;
  /** MONTHLY 회의록일 때 월 키 (예: "2026-11") */
  monthKey?: string;
  title: string;
  meetingDate: string; // YYYY-MM-DD
  location?: string;
  attendeeMemberIds: string[];
  agendaItems: string[];
  summary: string;
  body: string;
  /** 월례회 각 행사별 의견(피드백·브리핑) 구조화 항목 */
  eventOpinions?: MeetingEventOpinion[];
  /** 행사 외 기타 안건별 논의사항 (안건 제목 + 논의 내용) */
  etcAgendas?: MeetingEtcAgendaItem[];
  /** 행사 외 기타 논의사항 ('기타' 칸 — 레거시 하위 호환용) */
  etcNotes?: string;
  /** TF 회의록 역할별 체크리스트·메모 카드 (실시간 협업 단위) */
  roleNotes?: MeetingRoleNote[];
  /** AI 정밀 전사 원문 녹취록 (상세 보기 하단 접힘 영역 보관) */
  transcript?: string;
  decisions: string[];
  actionItems: MeetingActionItem[];
  audioDriveFileId?: string;
  audioFileName?: string;
  audioFileUrl?: string;
  /** 다중 녹음 파일 원본 목록 (순서 유지) */
  audioFiles?: MeetingAudioAttachment[];
  /** AI 요약·회의록으로 생성된 공식 문서(Google Docs 등) 연결 정보 */
  documentDriveFileId?: string;
  documentFileName?: string;
  documentFileUrl?: string;
  generatedByAi?: boolean;
  aiModelUsed?: string;
  authorMemberId: string;
  createdAt: string;
  updatedAt: string;
}

export type MinistryBudgetClauseCategory =
  | '심방비'
  | '회식·모임비'
  | '증빙·정산'
  | '공통 원칙';

export interface MinistryBudgetPolicyClause {
  id: string;
  category: MinistryBudgetClauseCategory;
  title: string;
  detail: string;
}

/** 회계연도별 목장 심방·회식 배정액 (공용 읽기/동기화용 비민감 모델) */
export interface MokjangBudgetAllocation {
  mokjangId: string;
  visitationBudget: number;
  fellowshipBudget: number;
}

/** 목장 귀속 지출 경량 미러 (영수증 이미지·타 계정 장부 제외 — 재정 ACL 보호) */
export interface MokjangExpenseMirrorItem {
  id: string;
  date: string; // YYYY-MM-DD
  mokjangId: string;
  mokjangSubType: 'visitation' | 'fellowship';
  category: string;
  title: string;
  memo: string;
  amount: number;
  paymentMethod: string;
  hasReceipt: boolean;
  evidenceNo?: string;
}

/** 회계연도별 목장 사역비 공유 읽기 모델 (AppSnapshot SSOT) */
export interface MokjangFinanceYearMirror {
  fiscalYear: number;
  allocations: MokjangBudgetAllocation[];
  expenses: MokjangExpenseMirrorItem[];
  updatedAt: string;
}

/** 회기별 목장 사역비 집행규정 (연간 계획 - 사역비 현황 SSOT) */
export interface MinistryBudgetPolicy {
  termId: string;
  summary: string;
  settlementDeadlineDays: number;
  clauses: MinistryBudgetPolicyClause[];
  updatedAt: string;
}

export interface OrgLeaderNode {
  /** 허브 멤버 계정 ID와 연결 시 푸시 알림 수신 및 시점 매칭 자동 연동 */
  memberId?: string;
  name: string;
  roleTitle: string;
  note?: string;
}

export interface OrgFunctionalTeam {
  id: string;
  name: string;
  description: string;
  leadMemberId?: string;
  subLeadMemberId?: string;
  memberIds?: string[];
  /** 조직도 카드에 표시할 일반 팀원 이름 목록 (리더십 멤버 목록과 분리) */
  memberNames?: string[];
  colorToken: ColorToken;
}

export interface OrgMokjangUnit {
  id: string;
  /** 회계 모듈 MokjangGroup.id 와 1:1 매핑 */
  mokjangId?: string;
  name: string;
  leaderMemberId?: string;
  assistantMemberIds?: string[];
  /** 조직도 카드에 표시할 일반 목원 이름 목록 (리더십 멤버 목록과 분리) */
  memberNames?: string[];
  memberCount?: number;
  note?: string;
}

/** 행정팀(부장집사-회장/임원단-기능팀) · 목양팀(교역자-리더-부리더) 이원화 조직도 */
export interface OrgChartConfig {
  termId: string;
  /** 교역자(목사님) — 행정팀과 목양팀 양측 모두 관여/총괄 */
  pastor: OrgLeaderNode;
  /** 부장집사 — 행정팀 총괄 */
  directorDeacon: OrgLeaderNode;
  /** 행정팀 산하 기능팀 */
  functionalTeams: OrgFunctionalTeam[];
  /** 목양팀 산하 목장별 리더(목자)·(일부) 부리더 */
  mokjangUnits: OrgMokjangUnit[];
  /** true이면 조직도 비공개 잠금 상태 (회장·부회장·교역자 등 잠금 권한 보유자만 열람·편집 가능) */
  isLocked?: boolean;
  /** 마지막 비공개 잠금 시각 (ISO) */
  lockedAt?: string;
  /** 마지막 비공개 잠금을 설정한 멤버 ID */
  lockedByMemberId?: string;
  /** 마지막 비공개 잠금을 설정한 멤버 표시명 */
  lockedByName?: string;
  updatedAt: string;
}

export type ActiveTab =
  | 'hub'
  | 'events'
  | 'meetings'
  | 'department'
  | 'admin'
  | 'notifications';

export type EventsHubSubTab = 'list' | 'calendar' | 'tf_apply';
export interface DepartmentBylawsRevision {
  id: string;
  /** 누적 개정 버전 번호 (1, 2, 3...) */
  version: number;
  /** 개정 시각 (ISO) */
  revisedAt: string;
  /** 수정자 멤버 ID */
  revisedByMemberId?: string;
  /** 수정자 표시명 */
  revisedByName: string;
  /** 개정 사유 / 총회 의결 요약 */
  summary: string;
  /** 변경 직전 회칙 원문 (이전 버전 비교·복원용) */
  previousContent: string;
  /** 변경 직후 회칙 원문 */
  nextContent: string;
  /** 변경된 조항 자동 요약 (예: ['제19조(회비)']) */
  changedArticles?: string[];
}

/** 청년부 회칙 본문 및 감사 추적용 누적 변경 이력 (AppSnapshot 공용 SSOT) */
export interface DepartmentBylaws {
  title: string;
  /** 표준 법령 마크다운 형식의 회칙 전문 */
  content: string;
  /** 최신 개정 버전 번호 */
  version: number;
  /** 마지막 수정 시각 (ISO) */
  updatedAt: string;
  /** 마지막 수정자 이름 */
  updatedByName?: string;
  /** 최신 개정 사유 요약 */
  lastRevisionSummary?: string;
  /** 누적 변경 이력 (최신순 · 삭제 불가) */
  revisions: DepartmentBylawsRevision[];
}

export type DepartmentSubTab = 'org' | 'rotations' | 'budget' | 'bylaws';
export type AdminOperationsSubTab =
  | 'notify'
  | 'ai'
  | 'members'
  | 'templates'
  | 'settings';
export type WorkspaceReturnOrigin =
  | 'hub'
  | 'events'
  | 'meetings'
  | 'notifications'
  | 'admin';

export type RunSheetTimeSlot =
  | 'before_worship'
  | 'during_worship'
  | 'after_worship';

export type RunSheetRoutineCadence = 'weekly' | 'first_sunday';

export interface DayRunSheetItem {
  id: string;
  termId: string;
  /** YYYY-MM-DD */
  dateIso: string;
  slot: RunSheetTimeSlot;
  /** 선택 시각 메모 (예: "13:00", "예배 30분 전") */
  timeLabel?: string;
  title: string;
  note?: string;
  /** 허브 가입 멤버 위임 ID */
  assigneeMemberId?: string;
  /** 비가입/외부 담당자 텍스트 (예: "방송실 간사", "옮김이 2명") */
  assigneeText?: string;
  /** 연결된 행사/업무 ID (선택) */
  linkedEventId?: string;
  linkedTaskId?: string;
  /** 반복 루틴 프리셋 원본 ID (중복 불러오기 방지) */
  routinePresetId?: string;
  done: boolean;
  doneAt?: string;
  doneByMemberId?: string;
  sortOrder: number;
  createdByMemberId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RunSheetRoutinePreset {
  id: string;
  termId: string;
  cadence: RunSheetRoutineCadence;
  slot: RunSheetTimeSlot;
  timeLabel?: string;
  title: string;
  note?: string;
  defaultAssigneeMemberId?: string;
  defaultAssigneeText?: string;
  enabled: boolean;
  sortOrder: number;
  updatedAt: string;
}

/** 앱 전체 상태 스냅샷 (LocalDemo & Supabase 어댑터 공통 계약) */
export interface AppSnapshot {
  workspace: Workspace;
  members: Member[];
  inviteCodes: InviteCode[];
  terms: FiscalTerm[];
  standingRoles: StandingRoleDef[];
  tfRoles: TfRoleDef[];
  phases: PhaseDef[];
  memberStandingRoles: MemberStandingRole[];
  events: EventItem[];
  tfAssignments: TfAssignment[];
  tasks: TaskItem[];
  taskComments: TaskComment[];
  notificationRules: NotificationRule[];
  notificationLogs: NotificationLog[];
  eventTemplates: EventTemplate[];
  driveFiles: DriveFileItem[];
  driveFolders: DriveFolderItem[];
  driveFolderPermissions: DriveFolderPermission[];
  rotationSchedules: RotationSchedule[];
  meetingNotes: MeetingNote[];
  ministryBudgetPolicy?: MinistryBudgetPolicy;
  orgChart?: OrgChartConfig;
  /** 청년부 회칙 및 누적 개정 이력 (전 가입자 공용 열람 · 임원 편집) */
  bylaws?: DepartmentBylaws;
  /** 회계연도별 목장 사역비 비민감 미러 (홈·청년부 사역비·일반 목자 폰 공용 SSOT) */
  mokjangFinanceByYear?: Record<string, MokjangFinanceYearMirror>;
  /** 당일 현장 런시트 항목 (ID 단위 플랫 배열 — 동시 체크 3-Way 병합 보장) */
  dayRunSheetItems?: DayRunSheetItem[];
  /** 주일/첫째주 반복 런시트 프리셋 */
  runSheetRoutinePresets?: RunSheetRoutinePreset[];
}

export const COLOR_PALETTE: Record<
  ColorToken,
  {
    label: string;
    bg: string;
    softBg: string;
    text: string;
    border: string;
    dot: string;
  }
> = {
  blue: {
    label: '블루',
    bg: '#3182F6',
    softBg: '#E8F3FF',
    text: '#1B64DA',
    border: '#BFDBFE',
    dot: '#3182F6',
  },
  emerald: {
    label: '에메랄드',
    bg: '#00A870',
    softBg: '#E6F9F1',
    text: '#007A52',
    border: '#A7F3D0',
    dot: '#00A870',
  },
  amber: {
    label: '골든',
    bg: '#C28443',
    softBg: '#FAF1E4',
    text: '#8A531C',
    border: '#E8CFAF',
    dot: '#C28443',
  },
  rose: {
    label: '로즈',
    bg: '#E11D48',
    softBg: '#FFF1F2',
    text: '#BE123C',
    border: '#FECDD3',
    dot: '#E11D48',
  },
  violet: {
    label: '바이올렛',
    bg: '#7C3AED',
    softBg: '#F3E8FF',
    text: '#6D28D9',
    border: '#DDD6FE',
    dot: '#7C3AED',
  },
  cyan: {
    label: '시안',
    bg: '#06B6D4',
    softBg: '#E0F7FA',
    text: '#0E7490',
    border: '#A5F3FC',
    dot: '#06B6D4',
  },
  orange: {
    label: '오렌지',
    bg: '#F97316',
    softBg: '#FFF0E5',
    text: '#C2410C',
    border: '#FED7AA',
    dot: '#F97316',
  },
  slate: {
    label: '차콜',
    bg: '#44403C',
    softBg: '#F5EFE9',
    text: '#1C1917',
    border: '#E6DDD4',
    dot: '#6E655E',
  },
};

export const COLOR_TOKENS = Object.keys(COLOR_PALETTE) as ColorToken[];
