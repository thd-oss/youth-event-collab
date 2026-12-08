import {
  ActiveTab,
  DriveFolderAccessRole,
  NotificationRule,
  TaskOwnerKind,
} from '../types/domain';

/**
 * 앱 전역에서 사용하는 역할·담당 주체·네비게이션 UI 용어 SSOT.
 * 내부 도메인 키(standingRoles, STANDING_ROLE 등)와 분리하여
 * 향후 용어 변경 시 이 파일 한 곳만 수정하면 전 화면에 일관 반영됩니다.
 */
export const ROLE_TERMS = {
  standing: '임원',
  standingPosition: '임원 직책',
  standingGroup: '임원단',
  standingInbox: '임원 인박스',
  tfRole: 'TF 역할',
  tfDetailRole: 'TF 세부 역할',
} as const;

export type NavGroupLabel = '주요' | '운영' | '유틸리티';

export interface NavTabLabel {
  readonly full: string;
  readonly compact: string;
  readonly group: NavGroupLabel;
}

export const NAV_LABELS: Record<ActiveTab, NavTabLabel> = {
  hub: { full: '홈', compact: '홈', group: '주요' },
  events: { full: '행사', compact: '행사', group: '주요' },
  meetings: { full: '회의록', compact: '회의록', group: '주요' },
  department: { full: '청년부', compact: '청년부', group: '주요' },
  admin: { full: '운영', compact: '운영', group: '운영' },
  notifications: { full: '알림함', compact: '알림', group: '유틸리티' },
};

export const TASK_OWNER_KIND_LABELS: Record<TaskOwnerKind, string> = {
  TF_ROLE: ROLE_TERMS.tfDetailRole,
  STANDING_ROLE: `${ROLE_TERMS.standing} 지원`,
  INDIVIDUAL: '직접 지정',
};

export const TASK_OWNER_KIND_SHORT_LABELS: Record<TaskOwnerKind, string> = {
  TF_ROLE: ROLE_TERMS.tfRole,
  STANDING_ROLE: ROLE_TERMS.standing,
  INDIVIDUAL: '직접 지정',
};

export const REMINDER_RECIPIENT_MODE_LABELS: Record<
  NotificationRule['recipientMode'],
  string
> = {
  TASK_OWNER: '담당자',
  TF_LEADS: '행사 TF장',
  ALL_TF: '행사 TF 전원',
  CUSTOM_STANDING_ROLE: `${ROLE_TERMS.standing}별`,
  CUSTOM_MEMBERS: '특정 회원',
};

export const MANUAL_REMINDER_TARGET_LABELS = {
  ALL_TF: 'TF 전원',
  TF_ROLE: `${ROLE_TERMS.tfRole}별`,
  STANDING_ROLE: `${ROLE_TERMS.standing}별`,
  SELECTED_MEMBERS: '직접 선택',
} as const;

export const DRIVE_ACCESS_ROLE_LABELS: Record<DriveFolderAccessRole, string> = {
  none: '접근 없음',
  reader: '보기',
  writer: '편집',
};
