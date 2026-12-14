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

/**
 * 조직도 숨김(비공개)·전체 공개 제어 UI 용어 SSOT.
 * 회계 예산안의 '수정 잠금'과 의미가 혼동되지 않도록 '숨김 / 공개' 체계로 통일한다.
 */
export const ORG_VISIBILITY_TERMS = {
  badgeHidden: '숨김',
  tabHiddenLabel: '조직도 · 숨김',
  actionHide: '조직도 숨기기',
  actionUnhide: '숨김 해제',
  bannerHiddenTitle: '조직도 숨김 중 · 회장·부회장·교역자만 열람',
  blockedTitle: '조직도가 숨김 상태입니다',
  blockedBody: '조직도 확정 후 공개됩니다.',
  modalHideTitle: '조직도 숨기기',
  modalUnhideTitle: '조직도 숨김 해제',
  modalHideConfirm: '숨기기',
  modalUnhideConfirm: '전체 공개하기',
  modalHideBody:
    '숨김으로 전환하면 회장·부회장·교역자만 조직도를 보고 편집할 수 있습니다.',
  modalUnhideBody:
    '숨김을 해제하면 청년부 전체 구성원이 확정된 조직도를 볼 수 있습니다.',
  toastHidden:
    '조직도를 숨김으로 전환했습니다. 회장·부회장·교역자만 볼 수 있습니다.',
  toastUnhidden: '조직도 숨김을 해제해 전체 공개했습니다.',
  toastToggleForbidden:
    '조직도 숨김·공개 전환은 회장·부회장·교역자만 변경할 수 있습니다.',
  toastEditForbidden:
    '숨김 상태의 조직도는 회장·부회장·교역자만 편집할 수 있습니다.',
  rolePermissionSwitch: '숨김 조직도 열람 · 공개 전환',
  rolePermissionTag: '조직도 숨김관리',
  roleAssignForbidden:
    '조직도 숨김 관리 권한 직책(회장·부회장·교역자) 배정은 해당 권한 보유자만 변경할 수 있습니다.',
  roleEditForbidden:
    '조직도 숨김 관리 권한 직책은 회장·부회장·교역자만 수정할 수 있습니다.',
  roleDeleteForbidden:
    '조직도 숨김 관리 권한 직책은 회장·부회장·교역자만 삭제할 수 있습니다.',
} as const;
