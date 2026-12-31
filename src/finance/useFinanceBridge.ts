import { useEffect, useMemo, useState } from 'react';
import {
  AppSnapshot,
  FiscalTerm,
  Member,
  MokjangBudgetAllocation,
  MokjangExpenseMirrorItem,
  MokjangFinanceYearMirror,
  OrgChartConfig,
  OrgMokjangUnit,
} from '../types/domain';
import {
  AppSettings,
  MokjangExpenseSubType,
  MokjangGroup,
  PaymentMethod,
  ProcessedTransaction,
  Transaction,
} from './types/finance';
import {
  isPresidentRoleName,
  isSystemChurchStandingRole,
} from '../utils/orgChartDisplay';
import {
  computeMokjangSummary,
  DEFAULT_FISCAL_YEAR,
  enrichAllTransactionsWithEvidence,
  FINANCE_DATA_CHANGED_EVENT,
  MAX_FISCAL_YEAR,
  MIN_FISCAL_YEAR,
  MokjangSpendStat,
  SyncManager,
} from './utils/syncManager';
import { markFinanceLocalDirty } from './utils/financeMergeEngine';

export interface FinanceWorkspaceDefaults {
  departmentName: string;
  authorName: string;
  authorRole: string;
  approvalRoles: [string, string, string, string];
  termFiscalYears: number[];
}

/** 조직도 목장의 단일 정규화 ID (mokjangId 우선, 없으면 unit.id) */
export function resolveCanonicalMokjangId(
  unit: Pick<OrgMokjangUnit, 'id' | 'mokjangId'>
): string {
  return (unit.mokjangId || unit.id || '').trim();
}

function normalizeMokjangMatchKey(name: string): string {
  return (name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

function stripLeaderHonorific(raw: string): string {
  return (raw || '').replace(/\s*(목자|리더)$/, '').trim();
}

/**
 * orgChart.termId가 가리키는 회기의 회계연도(예: 2027)를 산출한다.
 * 매칭되는 회기가 없으면 null을 반환한다.
 */
export function resolveOrgChartFiscalYear(
  orgChart?: Pick<OrgChartConfig, 'termId'> | null,
  terms?: ReadonlyArray<Pick<FiscalTerm, 'id' | 'name' | 'startDate'>> | null
): number | null {
  const termId = orgChart?.termId?.trim();
  if (!termId || !terms?.length) return null;
  const matched = terms.find((t) => t.id === termId);
  if (!matched) return null;
  const nameMatch = matched.name?.match(/(20\d{2})/);
  const startYear = Number(matched.startDate?.slice(0, 4));
  const candidate = nameMatch ? Number(nameMatch[1]) : startYear;
  if (
    Number.isInteger(candidate) &&
    candidate >= MIN_FISCAL_YEAR &&
    candidate <= MAX_FISCAL_YEAR
  ) {
    return candidate;
  }
  return null;
}

/**
 * 특정 회계연도에 권위 마스터로 적용 가능한 조직도인지 판별한다.
 * - 타 회기 조직도 적용 차단
 * - 서버 권한 마스킹(isLocked && mokjangUnits.length === 0)으로 빈 배열이 내려온 경우 적용 차단
 */
export function resolveAuthoritativeOrgChartForYear(
  orgChart: OrgChartConfig | null | undefined,
  orgChartFiscalYear: number | null | undefined,
  fiscalYear: number
): OrgChartConfig | undefined {
  if (!orgChart) return undefined;
  if (
    typeof orgChartFiscalYear === 'number' &&
    orgChartFiscalYear !== fiscalYear
  ) {
    return undefined;
  }
  if (orgChart.isLocked && orgChart.mokjangUnits.length === 0) {
    return undefined;
  }
  return orgChart;
}

function normalizeMokjangForEquality(m: MokjangGroup): Record<string, unknown> {
  return {
    id: m.id,
    name: m.name || '',
    leaderName: m.leaderName || '',
    memberCount: Number(m.memberCount) || 1,
    visitationBudget: Math.max(0, Number(m.visitationBudget) || 0),
    fellowshipBudget: Math.max(0, Number(m.fellowshipBudget) || 0),
    note: m.note || '',
  };
}

/** updatedAt 차이를 제외한 실제 내용·순서 기준 동등성 비교 */
export function areMokjangGroupsEqual(
  a: ReadonlyArray<MokjangGroup>,
  b: ReadonlyArray<MokjangGroup>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      JSON.stringify(normalizeMokjangForEquality(a[i])) !==
      JSON.stringify(normalizeMokjangForEquality(b[i]))
    ) {
      return false;
    }
  }
  return true;
}

/** 변경된 목장 행 또는 신규 목장 행에만 updatedAt 타임스탬프를 갱신 */
export function stampChangedMokjangs(
  prevList: ReadonlyArray<MokjangGroup>,
  nextList: ReadonlyArray<MokjangGroup>,
  nowIso: string = new Date().toISOString()
): MokjangGroup[] {
  const prevById = new Map(prevList.map((m) => [m.id, m]));
  return nextList.map((m) => {
    const prev = prevById.get(m.id);
    if (
      !prev ||
      JSON.stringify(normalizeMokjangForEquality(prev)) !==
        JSON.stringify(normalizeMokjangForEquality(m))
    ) {
      return { ...m, updatedAt: nowIso };
    }
    return prev.updatedAt ? { ...m, updatedAt: prev.updatedAt } : m;
  });
}

/**
 * 협업 허브 스냅샷(workspace·standingRoles·orgChart·terms)에서
 * 회계 모듈의 부서명·작성자·결재선·회기 연도 기본값을 단일 소스로 유도한다.
 */
export function deriveFinanceWorkspaceDefaults(
  snapshot: AppSnapshot | null | undefined,
  activeTerm: FiscalTerm | null | undefined,
  currentMember: Member | null | undefined
): FinanceWorkspaceDefaults {
  const departmentName =
    snapshot?.workspace?.name?.trim() || '청년부';

  const termId = activeTerm?.id;
  const termRoles = (snapshot?.standingRoles || [])
    .filter((r) => !termId || r.termId === termId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const memberById = new Map(
    (snapshot?.members || []).map((m) => [m.id, m])
  );

  const findMemberForRole = (roleId: string): Member | undefined => {
    const assignment = (snapshot?.memberStandingRoles || []).find(
      (msr) =>
        (!termId || msr.termId === termId) && msr.standingRoleId === roleId
    );
    return assignment ? memberById.get(assignment.memberId) : undefined;
  };

  const financeRole =
    termRoles.find(
      (r) => r.capabilities.canManageFinance && r.name.includes('회계')
    ) ||
    termRoles.find((r) => r.name.includes('회계')) ||
    termRoles.find((r) => r.capabilities.canManageFinance);

  const financeAssignee = financeRole
    ? findMemberForRole(financeRole.id)
    : undefined;

  const authorName =
    financeAssignee?.name || currentMember?.name || '회계';
  const authorRole = financeRole?.name
    ? financeRole.name.includes('청년부')
      ? financeRole.name
      : `청년부 ${financeRole.name}`
    : '청년부 회계';

  const nonChurchTermRoles = termRoles.filter(
    (r) => !isSystemChurchStandingRole(r)
  );
  const presidentRole =
    nonChurchTermRoles.find((r) => isPresidentRoleName(r.name)) ||
    nonChurchTermRoles.find((r) => r.capabilities.isPrimaryTfContact) ||
    nonChurchTermRoles[0];

  const slot0 = financeRole ? `담당(${financeRole.name})` : '담당(회계)';
  const slot1 = presidentRole?.name || '회장';
  const slot2 = snapshot?.orgChart?.directorDeacon?.roleTitle?.trim() || '부장';
  const slot3 = snapshot?.orgChart?.pastor?.roleTitle?.trim() || '지도목사';

  const yearSet = new Set<number>();
  (snapshot?.terms || []).forEach((t) => {
    const startYear = Number(t.startDate?.slice(0, 4));
    if (
      Number.isInteger(startYear) &&
      startYear >= MIN_FISCAL_YEAR &&
      startYear <= MAX_FISCAL_YEAR
    ) {
      yearSet.add(startYear);
      return;
    }
    const nameMatch = t.name.match(/(20\d{2})/);
    if (nameMatch) {
      const y = Number(nameMatch[1]);
      if (y >= MIN_FISCAL_YEAR && y <= MAX_FISCAL_YEAR) {
        yearSet.add(y);
      }
    }
  });

  const termFiscalYears = Array.from(yearSet).sort((a, b) => b - a);

  return {
    departmentName,
    authorName,
    authorRole,
    approvalRoles: [slot0, slot1, slot2, slot3],
    termFiscalYears,
  };
}

const LEGACY_DEFAULT_DEPARTMENT_NAMES = new Set([
  '',
  '청년부',
  '은혜교회 청년부',
  '등주교회 청년부',
]);

const LEGACY_DEFAULT_AUTHOR_NAMES = new Set([
  '',
  '회계',
  '김동훈',
  '김송연',
]);

const LEGACY_DEFAULT_AUTHOR_ROLES = new Set(['', '청년부 회계']);

const LEGACY_DEFAULT_APPROVAL_ROLES_KEY = JSON.stringify([
  '담당(회계)',
  '회장',
  '부장',
  '지도목사',
]);

/**
 * 협업 허브 단일 소스 기본값(부서명·작성자·결재선)을 회계 AppSettings에 반영한다.
 * - 최초 로드 시: 비어 있거나 구 하드코딩 기본값인 필드만 워크스페이스 단일 소스로 교체
 * - 세션 중 변경 시: 직전 기본값과 일치하던 필드만 새 기본값으로 추종(사용자의 수동 커스텀 유지)
 */
export function applyWorkspaceDefaultsToSettings(
  current: AppSettings,
  defaults?: FinanceWorkspaceDefaults | null,
  prevDefaults?: FinanceWorkspaceDefaults | null
): { settings: AppSettings; changed: boolean } {
  if (!defaults) {
    return { settings: current, changed: false };
  }

  let changed = false;
  let nextDepartmentName = current.departmentName;
  let nextAuthorName = current.authorName;
  let nextAuthorRole = current.authorRole;
  let nextApprovalRoles = current.approvalRoles;

  const curDept = (current.departmentName || '').trim();
  const shouldSyncDept = prevDefaults
    ? curDept === prevDefaults.departmentName &&
      defaults.departmentName !== prevDefaults.departmentName
    : LEGACY_DEFAULT_DEPARTMENT_NAMES.has(curDept);
  if (shouldSyncDept && defaults.departmentName && curDept !== defaults.departmentName) {
    nextDepartmentName = defaults.departmentName;
    changed = true;
  }

  const curAuthor = (current.authorName || '').trim();
  const isLegacySampleAuthor = LEGACY_DEFAULT_AUTHOR_NAMES.has(curAuthor);
  const shouldSyncAuthor = prevDefaults
    ? (curAuthor === prevDefaults.authorName &&
        defaults.authorName !== prevDefaults.authorName) ||
      (isLegacySampleAuthor && defaults.authorName !== curAuthor)
    : isLegacySampleAuthor;
  if (shouldSyncAuthor && defaults.authorName && curAuthor !== defaults.authorName) {
    nextAuthorName = defaults.authorName;
    changed = true;
  }

  const curRole = (current.authorRole || '').trim();
  const shouldSyncRole = prevDefaults
    ? curRole === prevDefaults.authorRole &&
      defaults.authorRole !== prevDefaults.authorRole
    : LEGACY_DEFAULT_AUTHOR_ROLES.has(curRole);
  if (shouldSyncRole && defaults.authorRole && curRole !== defaults.authorRole) {
    nextAuthorRole = defaults.authorRole;
    changed = true;
  }

  const curApprovalKey = JSON.stringify(current.approvalRoles || []);
  const nextApprovalKey = JSON.stringify(defaults.approvalRoles);
  const shouldSyncApproval = prevDefaults
    ? curApprovalKey === JSON.stringify(prevDefaults.approvalRoles) &&
      nextApprovalKey !== curApprovalKey
    : !current.approvalRoles ||
      current.approvalRoles.length !== 4 ||
      curApprovalKey === LEGACY_DEFAULT_APPROVAL_ROLES_KEY;
  if (shouldSyncApproval && curApprovalKey !== nextApprovalKey) {
    nextApprovalRoles = [...defaults.approvalRoles] as [
      string,
      string,
      string,
      string,
    ];
    changed = true;
  }

  if (!changed) {
    return { settings: current, changed: false };
  }

  return {
    settings: {
      ...current,
      departmentName: nextDepartmentName,
      authorName: nextAuthorName,
      authorRole: nextAuthorRole,
      approvalRoles: nextApprovalRoles,
    },
    changed: true,
  };
}

/**
 * 단일 진실 원천(SSOT) 목장 목록 해석기:
 * - orgChart.mokjangUnits가 존재하면 이를 유일한 편성 마스터(목장명·목자·부목자·인원·비고·순서)로 삼는다.
 * - 심방·회식 배정액은 mirror(공용 스냅샷)와 localMokjangs(회계 로컬/시트)에서 ID→이름 순으로 조인한다.
 * - 예산이 미설정된 신규 조직도 목장은 0원/0원으로 초기화한다.
 */
export function resolveUnifiedMokjangGroups(params: {
  orgChart?: OrgChartConfig | null;
  members?: Member[];
  mirror?: MokjangFinanceYearMirror | null;
  localMokjangs?: MokjangGroup[];
  /** true일 때 localMokjangs의 배정액을 mirror보다 우선(회계 편집 직후 로컬 반영용) */
  preferLocalBudgets?: boolean;
  /** true일 때 orgChart가 존재하면서 mokjangUnits가 비어 있으면 빈 배열을 그대로 권위값으로 사용 */
  allowEmptyOrgUnits?: boolean;
}): MokjangGroup[] {
  const {
    orgChart,
    members = [],
    mirror,
    localMokjangs = [],
    preferLocalBudgets = false,
    allowEmptyOrgUnits = false,
  } = params;

  const units = orgChart?.mokjangUnits || [];
  if (units.length === 0) {
    if (allowEmptyOrgUnits && orgChart) {
      return [];
    }
    return localMokjangs;
  }

  const memberById = new Map(members.map((m) => [m.id, m]));
  const mirrorAllocById = new Map<string, MokjangBudgetAllocation>(
    (mirror?.allocations || []).map((a) => [a.mokjangId, a])
  );
  const localById = new Map<string, MokjangGroup>(
    localMokjangs.map((m) => [m.id, m])
  );
  const localByNameKey = new Map<string, MokjangGroup>();
  for (const mj of localMokjangs) {
    const key = normalizeMokjangMatchKey(mj.name);
    if (key && !localByNameKey.has(key)) {
      localByNameKey.set(key, mj);
    }
  }

  return units.map((unit) => {
    const canonicalId = resolveCanonicalMokjangId(unit);
    const localMatch =
      localById.get(canonicalId) ||
      localById.get(unit.id) ||
      localByNameKey.get(normalizeMokjangMatchKey(unit.name));
    const mirrorAlloc =
      mirrorAllocById.get(canonicalId) ||
      mirrorAllocById.get(unit.id) ||
      (localMatch ? mirrorAllocById.get(localMatch.id) : undefined);

    const leaderMember = unit.leaderMemberId
      ? memberById.get(unit.leaderMemberId)
      : undefined;

    const visitationBudget = preferLocalBudgets
      ? (localMatch?.visitationBudget ?? mirrorAlloc?.visitationBudget ?? 0)
      : (mirrorAlloc?.visitationBudget ?? localMatch?.visitationBudget ?? 0);
    const fellowshipBudget = preferLocalBudgets
      ? (localMatch?.fellowshipBudget ?? mirrorAlloc?.fellowshipBudget ?? 0)
      : (mirrorAlloc?.fellowshipBudget ?? localMatch?.fellowshipBudget ?? 0);

    return {
      id: canonicalId,
      name: unit.name,
      leaderName: unit.leaderMemberId
        ? leaderMember?.name || localMatch?.leaderName || ''
        : '',
      leaderMemberId: unit.leaderMemberId,
      assistantMemberIds: unit.assistantMemberIds || [],
      memberCount:
        typeof unit.memberCount === 'number' && unit.memberCount > 0
          ? unit.memberCount
          : localMatch?.memberCount || 1,
      visitationBudget: Math.max(0, Number(visitationBudget) || 0),
      fellowshipBudget: Math.max(0, Number(fellowshipBudget) || 0),
      note: unit.note ?? localMatch?.note ?? '',
      ...(localMatch?.updatedAt ? { updatedAt: localMatch.updatedAt } : {}),
    };
  });
}

/**
 * 재정 시트(A1:G)에서 불러온 목장 예산 데이터를 조직도 마스터(orgChart.mokjangUnits)와 안전 병합한다.
 * 시트에 없는 leaderMemberId·assistantMemberIds를 100% 보존하면서 시트의 배정액만 결합한다.
 */
export function mergePulledMokjangsWithOrgChart(
  pulledMokjangs: MokjangGroup[],
  orgChart?: OrgChartConfig | null,
  members?: Member[],
  options?: { allowEmptyOrgUnits?: boolean }
): MokjangGroup[] {
  const allowEmpty = Boolean(options?.allowEmptyOrgUnits && orgChart && !orgChart.isLocked);
  if (!orgChart || (orgChart.mokjangUnits.length === 0 && !allowEmpty)) {
    return pulledMokjangs;
  }
  return resolveUnifiedMokjangGroups({
    orgChart,
    members,
    localMokjangs: pulledMokjangs,
    preferLocalBudgets: true,
    allowEmptyOrgUnits: allowEmpty,
  });
}

/**
 * 회계 목장 설정 화면에서 추가·수정·삭제된 MokjangGroup[]을
 * 협업 허브 단일 마스터(OrgChartConfig.mokjangUnits)로 양방향 반영한다.
 */
export function buildOrgChartFromFinanceMokjangs(
  nextMokjangs: MokjangGroup[],
  existingOrgChart: OrgChartConfig | undefined,
  activeTermId: string,
  members: Member[]
): OrgChartConfig {
  const existingUnits = existingOrgChart?.mokjangUnits || [];
  const existingByCanonicalId = new Map<string, OrgMokjangUnit>();
  for (const unit of existingUnits) {
    existingByCanonicalId.set(resolveCanonicalMokjangId(unit), unit);
    existingByCanonicalId.set(unit.id, unit);
  }

  const memberByName = new Map<string, Member>();
  for (const m of members) {
    const clean = stripLeaderHonorific(m.name);
    if (clean) memberByName.set(clean, m);
  }

  const nextUnits: OrgMokjangUnit[] = nextMokjangs.map((mj) => {
    const existing = existingByCanonicalId.get(mj.id);
    const cleanLeaderName = stripLeaderHonorific(mj.leaderName);
    const matchedMember = cleanLeaderName
      ? memberByName.get(cleanLeaderName)
      : undefined;

    let resolvedLeaderMemberId = mj.leaderMemberId ?? existing?.leaderMemberId;
    if (matchedMember) {
      resolvedLeaderMemberId = matchedMember.id;
    } else if (!cleanLeaderName) {
      resolvedLeaderMemberId = undefined;
    } else if (resolvedLeaderMemberId) {
      const prevMember = members.find((m) => m.id === resolvedLeaderMemberId);
      if (prevMember && stripLeaderHonorific(prevMember.name) !== cleanLeaderName) {
        resolvedLeaderMemberId = undefined;
      }
    }

    return {
      id: existing?.id || mj.id,
      mokjangId: mj.id,
      name: mj.name,
      leaderMemberId: resolvedLeaderMemberId,
      assistantMemberIds:
        mj.assistantMemberIds ?? existing?.assistantMemberIds ?? [],
      ...(existing?.memberNames && existing.memberNames.length > 0
        ? { memberNames: existing.memberNames }
        : {}),
      memberCount: Math.max(1, Number(mj.memberCount) || 1),
      note: mj.note?.trim() ? mj.note.trim() : undefined,
    };
  });

  return {
    termId: existingOrgChart?.termId || activeTermId,
    pastor: existingOrgChart?.pastor || {
      name: '담당 목사님',
      roleTitle: '지도목사',
    },
    directorDeacon: existingOrgChart?.directorDeacon || {
      name: '부장 집사님',
      roleTitle: '부장',
    },
    functionalTeams: existingOrgChart?.functionalTeams || [],
    mokjangUnits: nextUnits,
    ...(typeof existingOrgChart?.isLocked === 'boolean'
      ? { isLocked: existingOrgChart.isLocked }
      : {}),
    ...(existingOrgChart?.lockedAt
      ? { lockedAt: existingOrgChart.lockedAt }
      : {}),
    ...(existingOrgChart?.lockedByMemberId
      ? { lockedByMemberId: existingOrgChart.lockedByMemberId }
      : {}),
    ...(existingOrgChart?.lockedByName
      ? { lockedByName: existingOrgChart.lockedByName }
      : {}),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 회계 목장 예산 + 목장 귀속 지출 내역에서 비민감 공용 읽기 미러를 생성한다.
 * 영수증 이미지 바이너리·URL 및 타 계정 장부는 절대 포함하지 않아 재정 ACL 경계를 100% 보존한다.
 */
export function buildMokjangFinanceYearMirror(
  fiscalYear: number,
  mokjangs: MokjangGroup[],
  transactions: Transaction[]
): MokjangFinanceYearMirror {
  const enriched = enrichAllTransactionsWithEvidence(transactions);

  const allocations: MokjangBudgetAllocation[] = mokjangs.map((mj) => ({
    mokjangId: mj.id,
    visitationBudget: Math.max(0, Number(mj.visitationBudget) || 0),
    fellowshipBudget: Math.max(0, Number(mj.fellowshipBudget) || 0),
  }));

  const expenses: MokjangExpenseMirrorItem[] = enriched
    .filter((tx) => tx.type === 'expense' && Boolean(tx.mokjangId))
    .map((tx) => {
      const subType: MokjangExpenseSubType =
        tx.mokjangSubType === 'visitation' || tx.mokjangSubType === 'fellowship'
          ? tx.mokjangSubType
          : tx.category.includes('심방')
          ? 'visitation'
          : 'fellowship';
      return {
        id: tx.id,
        date: tx.date,
        mokjangId: tx.mokjangId!,
        mokjangSubType: subType,
        category: tx.category,
        title: tx.title,
        memo: tx.memo || '',
        amount: Number(tx.amount) || 0,
        paymentMethod: tx.paymentMethod,
        hasReceipt: Boolean(tx.receiptImage || tx.receiptDriveUrl),
        ...(tx.evidenceNo ? { evidenceNo: tx.evidenceNo } : {}),
      };
    });

  return {
    fiscalYear,
    allocations,
    expenses,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 조직도 편집(또는 로컬 장부가 비어 있는 기기에서의 목장 예산 설정) 시
 * 공용 미러의 기존 지출 내역(expenses)을 안전하게 보존하면서 배정액(allocations)만 갱신한다.
 */
export function mergeMokjangAllocationsIntoMirror(
  fiscalYear: number,
  mokjangs: MokjangGroup[],
  existingMirror?: MokjangFinanceYearMirror | null,
  fallbackLocalTransactions?: Transaction[]
): MokjangFinanceYearMirror {
  if (!existingMirror) {
    const txs =
      fallbackLocalTransactions ?? SyncManager.loadTransactions(fiscalYear);
    return buildMokjangFinanceYearMirror(fiscalYear, mokjangs, txs);
  }
  const allocations: MokjangBudgetAllocation[] = mokjangs.map((mj) => ({
    mokjangId: mj.id,
    visitationBudget: Math.max(0, Number(mj.visitationBudget) || 0),
    fellowshipBudget: Math.max(0, Number(mj.fellowshipBudget) || 0),
  }));
  return {
    fiscalYear,
    allocations,
    expenses: existingMirror.expenses,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 공용 스냅샷의 비민감 미러(expenses)를 홈·청년부 사역비 현황에서 바로 소비할 수 있는
 * ProcessedTransaction[] 뷰 모델로 투영한다.
 * mirror가 존재하면(빈 배열 포함) 이를 기기 간 단일 진실 원천으로 우선 사용한다.
 */
export function resolveUnifiedMokjangTransactions(
  localTransactions: Transaction[],
  mirror?: MokjangFinanceYearMirror | null
): ProcessedTransaction[] {
  if (!mirror) {
    return enrichAllTransactionsWithEvidence(localTransactions);
  }

  return mirror.expenses.map((item) => ({
    id: item.id,
    date: item.date,
    type: 'expense',
    account: 'general',
    category: item.category,
    title: item.title,
    memo: item.memo,
    amount: item.amount,
    paymentMethod: (item.paymentMethod as PaymentMethod) || '체크카드',
    mokjangId: item.mokjangId,
    mokjangSubType: item.mokjangSubType,
    receiptImage: item.hasReceipt ? '__mirrored__' : undefined,
    evidenceNo: item.evidenceNo,
    runningBalance: 0,
    createdAt: item.date,
  }));
}

/**
 * 조직도 편집에서 목장이 추가·수정·삭제될 때 회계 로컬 저장소(SyncManager)와
 * 공용 미러를 조직도 단일 마스터(orgChart.mokjangUnits) 기준으로 완전 동기화한다.
 * (기존 목장의 예산은 보존, 신규 목장의 초기 예산은 0원/0원)
 */
export function syncOrgMokjangLeadersToFinance(
  orgChart: OrgChartConfig,
  members: Member[],
  fiscalYear: number = DEFAULT_FISCAL_YEAR,
  existingMirror?: MokjangFinanceYearMirror | null
): MokjangGroup[] {
  const currentMokjangs = SyncManager.loadMokjangs(fiscalYear);
  const nextMokjangs = resolveUnifiedMokjangGroups({
    orgChart,
    members,
    mirror: existingMirror,
    localMokjangs: currentMokjangs,
    preferLocalBudgets: !existingMirror,
    allowEmptyOrgUnits: !orgChart.isLocked,
  });

  if (!areMokjangGroupsEqual(currentMokjangs, nextMokjangs)) {
    const stamped = stampChangedMokjangs(currentMokjangs, nextMokjangs);
    SyncManager.saveMokjangs(stamped, fiscalYear);
    markFinanceLocalDirty(fiscalYear);
    return stamped;
  }
  return nextMokjangs;
}

export interface FinanceBridgeSnapshot {
  fiscalYear: number;
  yearMonth: string;
  mokjangs: MokjangGroup[];
  transactions: Transaction[];
  monthlyProcessed: ProcessedTransaction[];
  annualProcessed: ProcessedTransaction[];
  monthlySummary: ReturnType<typeof computeMokjangSummary>;
  annualSummary: ReturnType<typeof computeMokjangSummary>;
  statByMokjangIdMonthly: Map<string, MokjangSpendStat>;
  statByMokjangIdAnnual: Map<string, MokjangSpendStat>;
  refresh: () => void;
}

/**
 * 협업 허브(홈 · 청년부 사역비 현황)와 회계 모듈(SyncManager)을 단일 소스로 연결하는 공유 브릿지 훅.
 * - 목장 편성은 AppSnapshot.orgChart.mokjangUnits 마스터에서 직접 읽는다.
 * - 예산·지출은 로컬 SyncManager와 AppSnapshot.mokjangFinanceByYear(클라우드 미러)를 자동 통합해
 *   새 기기나 회계 권한이 없는 일반 목자 폰에서도 즉시 최신 사역비를 표시한다.
 */
export function useFinanceBridge(
  fiscalYear: number = DEFAULT_FISCAL_YEAR,
  yearMonth: string = `${DEFAULT_FISCAL_YEAR}-11`,
  appSnapshot?: AppSnapshot | null
): FinanceBridgeSnapshot {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const onChanged = () => setRevision((r) => r + 1);
    window.addEventListener(FINANCE_DATA_CHANGED_EVENT, onChanged);
    window.addEventListener('storage', onChanged);
    return () => {
      window.removeEventListener(FINANCE_DATA_CHANGED_EVENT, onChanged);
      window.removeEventListener('storage', onChanged);
    };
  }, []);

  const mirror = appSnapshot?.mokjangFinanceByYear?.[String(fiscalYear)] || null;

  const { mokjangs, transactions, annualProcessed } = useMemo(() => {
    void revision;
    const localMokjangs = SyncManager.loadMokjangs(fiscalYear);
    const localTransactions = SyncManager.loadTransactions(fiscalYear);
    const orgChartFy = resolveOrgChartFiscalYear(
      appSnapshot?.orgChart,
      appSnapshot?.terms
    );
    const effectiveOrgChart = resolveAuthoritativeOrgChartForYear(
      appSnapshot?.orgChart,
      orgChartFy,
      fiscalYear
    );
    const resolvedMokjangs = resolveUnifiedMokjangGroups({
      orgChart: effectiveOrgChart,
      members: appSnapshot?.members,
      mirror,
      localMokjangs,
      preferLocalBudgets: localMokjangs.length > 0 && !mirror,
      allowEmptyOrgUnits: Boolean(effectiveOrgChart && !effectiveOrgChart.isLocked),
    });
    const resolvedAnnualProcessed = resolveUnifiedMokjangTransactions(
      localTransactions,
      mirror
    );
    return {
      mokjangs: resolvedMokjangs,
      transactions: localTransactions,
      annualProcessed: resolvedAnnualProcessed,
    };
  }, [
    fiscalYear,
    revision,
    appSnapshot?.orgChart,
    appSnapshot?.members,
    appSnapshot?.terms,
    mirror,
  ]);

  const monthlyProcessed = useMemo(
    () => annualProcessed.filter((tx) => tx.date.startsWith(yearMonth)),
    [annualProcessed, yearMonth]
  );

  const monthlySummary = useMemo(
    () => computeMokjangSummary(mokjangs, monthlyProcessed),
    [mokjangs, monthlyProcessed]
  );

  const annualSummary = useMemo(
    () => computeMokjangSummary(mokjangs, annualProcessed),
    [mokjangs, annualProcessed]
  );

  const statByMokjangIdMonthly = useMemo(
    () => new Map(monthlySummary.stats.map((s) => [s.mokjang.id, s])),
    [monthlySummary.stats]
  );

  const statByMokjangIdAnnual = useMemo(
    () => new Map(annualSummary.stats.map((s) => [s.mokjang.id, s])),
    [annualSummary.stats]
  );

  return {
    fiscalYear,
    yearMonth,
    mokjangs,
    transactions,
    monthlyProcessed,
    annualProcessed,
    monthlySummary,
    annualSummary,
    statByMokjangIdMonthly,
    statByMokjangIdAnnual,
    refresh: () => setRevision((r) => r + 1),
  };
}
