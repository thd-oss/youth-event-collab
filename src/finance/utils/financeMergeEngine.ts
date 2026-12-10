import {
  AppSettings,
  BudgetDocument,
  BudgetLineItem,
  DuesEntry,
  DuesLedgerState,
  MokjangGroup,
  ReceiptBookLayoutEntry,
  ReceiptBookLayoutsMap,
  Transaction,
} from '../types/finance';
import { BudgetsMap, normalizeBudgetsMap } from './syncManager';

export interface FinanceCloudSnapshot {
  transactions: Transaction[];
  mokjangs: MokjangGroup[];
  duesLedger: DuesLedgerState;
  budgets: BudgetsMap;
  settings: AppSettings;
  receiptLayouts: ReceiptBookLayoutsMap;
}

export interface FinanceThreeWayMergeResult {
  merged: FinanceCloudSnapshot;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
}

export type FinanceCoreCollection =
  | 'transactions'
  | 'annual_budget'
  | 'claims'
  | 'dues';

export interface FinanceMergeSafetyOptions {
  /** 사용자가 UI에서 명시적으로 비우기·마지막 항목 삭제·초기화를 수행한 컬렉션 목록 */
  explicitlyClearedCollections?: ReadonlySet<FinanceCoreCollection>;
}

const SYNCED_BASE_STORAGE_PREFIX = 'deungju_finance_synced_base_v1_';
const memoryBaseByYear = new Map<number, FinanceCloudSnapshot>();

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) {
    return a === b;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 비교 시 Base64 인라인 영수증 이미지와 Drive 업로드 URL 전환으로 인한 거짓 diff를 방지한다.
 * (로컬에서 방금 추가해 Drive 업로드 완료된 영수증은 동일 내용으로 취급)
 */
function normalizeTransactionForCompare(tx: Transaction): Record<string, unknown> {
  return {
    id: tx.id,
    date: tx.date,
    type: tx.type,
    account: tx.account,
    category: tx.category,
    subCategory: tx.subCategory || '',
    detailCategory: tx.detailCategory || '',
    mokjangId: tx.mokjangId || '',
    mokjangSubType: tx.mokjangSubType || '',
    title: tx.title,
    memo: tx.memo || '',
    amount: Number(tx.amount) || 0,
    paymentMethod: tx.paymentMethod,
    hasReceipt: Boolean(tx.receiptImage || tx.receiptDriveUrl),
    receiptDriveUrl: tx.receiptDriveUrl || '',
    receiptEdit: tx.receiptEdit || null,
    receiptMeta: tx.receiptMeta || null,
  };
}

function transactionEqual(a: Transaction, b: Transaction): boolean {
  return stableEqual(
    normalizeTransactionForCompare(a),
    normalizeTransactionForCompare(b)
  );
}

function getTimestampMs(iso?: string): number {
  if (!iso) return NaN;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function pickNewerByTimestamp<T extends { updatedAt?: string; createdAt?: string }>(
  local: T,
  remote: T
): { chosen: T; pickedRemote: boolean } {
  const localTs = getTimestampMs(local.updatedAt || local.createdAt);
  const remoteTs = getTimestampMs(remote.updatedAt || remote.createdAt);
  if (Number.isFinite(localTs) && Number.isFinite(remoteTs)) {
    if (remoteTs > localTs) {
      return { chosen: remote, pickedRemote: true };
    }
    return { chosen: local, pickedRemote: false };
  }
  // 타임스탬프 비교 불가 시 방금 저장을 요청한 로컬 변경을 우선
  return { chosen: local, pickedRemote: false };
}

function mergeByIdThreeWay<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  baseArr: T[] | undefined,
  localArr: T[],
  remoteArr: T[],
  options?: {
    isEqual?: (a: T, b: T) => boolean;
    resolveConflict?: (base: T | undefined, local: T, remote: T) => {
      merged: T;
      pickedRemote: boolean;
    };
    /** false(기본값)이면 빈 로컬 배열로 원격 전체를 일괄 삭제하는 오판을 원천 차단한다. */
    allowEmptyLocalDeletion?: boolean;
  }
): {
  items: T[];
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  const eq = options?.isEqual ?? stableEqual;

  if (
    !options?.allowEmptyLocalDeletion &&
    localArr.length === 0 &&
    remoteArr.length > 0
  ) {
    // 명시적 비우기 권한 없이 로컬이 빈 배열인 경우 원격 전체 삭제를 방지하고 원격 데이터를 보존
    return {
      items: [...remoteArr],
      mergedRemoteChanges: true,
      conflictedEntities: 0,
    };
  }

  if (!Array.isArray(baseArr)) {
    // base 부재 시 양쪽 합집합 (원격 전용 항목 보존, 동일 ID는 최신/로컬 우선)
    const localMap = new Map(localArr.map((item) => [item.id, item]));
    const items: T[] = [...localArr];
    let mergedRemoteChanges = false;
    let conflictedEntities = 0;

    for (const remoteItem of remoteArr) {
      const existingLocal = localMap.get(remoteItem.id);
      if (!existingLocal) {
        items.push(remoteItem);
        mergedRemoteChanges = true;
      } else if (!eq(existingLocal, remoteItem)) {
        const idx = items.findIndex((x) => x.id === remoteItem.id);
        if (options?.resolveConflict) {
          const res = options.resolveConflict(undefined, existingLocal, remoteItem);
          if (idx >= 0) items[idx] = res.merged;
          if (res.pickedRemote) mergedRemoteChanges = true;
        } else {
          const { chosen, pickedRemote } = pickNewerByTimestamp(
            existingLocal,
            remoteItem
          );
          if (idx >= 0) items[idx] = chosen;
          if (pickedRemote) mergedRemoteChanges = true;
        }
        conflictedEntities++;
      }
    }
    return { items, mergedRemoteChanges, conflictedEntities };
  }

  const baseMap = new Map(baseArr.map((item) => [item.id, item]));
  const localMap = new Map(localArr.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteArr.map((item) => [item.id, item]));

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const item of localArr) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }
  for (const item of remoteArr) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }

  const items: T[] = [];
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  for (const id of orderedIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (!b) {
      if (l && !r) {
        items.push(l);
      } else if (!l && r) {
        items.push(r);
        mergedRemoteChanges = true;
      } else if (l && r) {
        if (eq(l, r)) {
          items.push(l);
        } else if (options?.resolveConflict) {
          const res = options.resolveConflict(undefined, l, r);
          items.push(res.merged);
          if (res.pickedRemote) mergedRemoteChanges = true;
          conflictedEntities++;
        } else {
          const { chosen, pickedRemote } = pickNewerByTimestamp(l, r);
          items.push(chosen);
          if (pickedRemote) mergedRemoteChanges = true;
          conflictedEntities++;
        }
      }
      continue;
    }

    if (!l && !r) continue;

    if (!l && r) {
      // 로컬 삭제: 원격이 수정하지 않았으면 삭제 유지, 원격이 수정했으면 데이터 보호를 위해 원격본 보존
      if (eq(b, r)) continue;
      items.push(r);
      mergedRemoteChanges = true;
      conflictedEntities++;
      continue;
    }

    if (l && !r) {
      // 원격 삭제: 로컬이 수정하지 않았으면 원격 삭제 반영, 로컬이 수정했으면 로컬 수정본 보존
      if (eq(b, l)) {
        mergedRemoteChanges = true;
        continue;
      }
      items.push(l);
      conflictedEntities++;
      continue;
    }

    if (l && r) {
      const localChanged = !eq(b, l);
      const remoteChanged = !eq(b, r);
      if (!localChanged && !remoteChanged) {
        items.push(r);
      } else if (localChanged && !remoteChanged) {
        items.push(l);
      } else if (!localChanged && remoteChanged) {
        items.push(r);
        mergedRemoteChanges = true;
      } else if (eq(l, r)) {
        items.push(l);
      } else if (options?.resolveConflict) {
        const res = options.resolveConflict(b, l, r);
        items.push(res.merged);
        if (res.pickedRemote) mergedRemoteChanges = true;
        conflictedEntities++;
      } else {
        const { chosen, pickedRemote } = pickNewerByTimestamp(l, r);
        items.push(chosen);
        if (pickedRemote) mergedRemoteChanges = true;
        conflictedEntities++;
      }
    }
  }

  return { items, mergedRemoteChanges, conflictedEntities };
}

function mergeScalarThreeWay<T>(
  baseVal: T | undefined,
  localVal: T,
  remoteVal: T,
  preferRemoteOnConflict = false
): { value: T; mergedRemoteChanges: boolean; conflicted: boolean } {
  if (baseVal === undefined) {
    if (stableEqual(localVal, remoteVal)) {
      return { value: localVal, mergedRemoteChanges: false, conflicted: false };
    }
    return preferRemoteOnConflict
      ? { value: remoteVal, mergedRemoteChanges: true, conflicted: false }
      : { value: localVal, mergedRemoteChanges: false, conflicted: false };
  }
  const localChanged = !stableEqual(baseVal, localVal);
  const remoteChanged = !stableEqual(baseVal, remoteVal);
  if (!localChanged && remoteChanged) {
    return { value: remoteVal, mergedRemoteChanges: true, conflicted: false };
  }
  if (localChanged && !remoteChanged) {
    return { value: localVal, mergedRemoteChanges: false, conflicted: false };
  }
  if (!localChanged && !remoteChanged) {
    return { value: remoteVal, mergedRemoteChanges: false, conflicted: false };
  }
  if (stableEqual(localVal, remoteVal)) {
    return { value: localVal, mergedRemoteChanges: false, conflicted: false };
  }
  return preferRemoteOnConflict
    ? { value: remoteVal, mergedRemoteChanges: true, conflicted: true }
    : { value: localVal, mergedRemoteChanges: false, conflicted: true };
}

function mergeBudgetDocumentThreeWay(
  baseDoc: BudgetDocument | undefined,
  localDoc: BudgetDocument,
  remoteDoc: BudgetDocument,
  allowEmptyLocalDeletion = false
): {
  doc: BudgetDocument;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  const itemsRes = mergeByIdThreeWay<BudgetLineItem>(
    baseDoc?.items,
    localDoc.items || [],
    remoteDoc.items || [],
    { allowEmptyLocalDeletion }
  );
  if (itemsRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += itemsRes.conflictedEntities;

  const { items: _bItems, ...baseMeta } = baseDoc || ({} as BudgetDocument);
  const { items: _lItems, ...localMeta } = localDoc;
  const { items: _rItems, ...remoteMeta } = remoteDoc;
  void _bItems;
  void _lItems;
  void _rItems;

  const localTs = getTimestampMs(localDoc.updatedAt);
  const remoteTs = getTimestampMs(remoteDoc.updatedAt);
  const preferRemote =
    Number.isFinite(localTs) && Number.isFinite(remoteTs) && remoteTs > localTs;

  const metaRes = mergeScalarThreeWay(
    baseDoc ? baseMeta : undefined,
    localMeta,
    remoteMeta,
    preferRemote
  );
  if (metaRes.mergedRemoteChanges) mergedRemoteChanges = true;
  if (metaRes.conflicted) conflictedEntities++;

  return {
    doc: {
      ...metaRes.value,
      items: itemsRes.items,
      updatedAt:
        preferRemote && remoteDoc.updatedAt
          ? remoteDoc.updatedAt
          : localDoc.updatedAt || remoteDoc.updatedAt || new Date().toISOString(),
    },
    mergedRemoteChanges,
    conflictedEntities,
  };
}

function mergeBudgetsThreeWay(
  baseBudgets: BudgetsMap | undefined,
  localBudgets: BudgetsMap,
  remoteBudgets: BudgetsMap,
  fiscalYear: number,
  safety?: FinanceMergeSafetyOptions
): {
  budgets: BudgetsMap;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  const allowClearAnnual = Boolean(
    safety?.explicitlyClearedCollections?.has('annual_budget')
  );
  const allowClearClaims = Boolean(
    safety?.explicitlyClearedCollections?.has('claims')
  );

  const annualRes = mergeBudgetDocumentThreeWay(
    baseBudgets?.annual_budget,
    localBudgets.annual_budget,
    remoteBudgets.annual_budget,
    allowClearAnnual
  );
  if (annualRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += annualRes.conflictedEntities;

  const withId = (docs: BudgetDocument[] | undefined) =>
    (docs || []).map((doc, idx) => ({
      ...doc,
      id: doc.id || `claim-${idx + 1}`,
    }));

  const claimsRes = mergeByIdThreeWay(
    baseBudgets ? withId(baseBudgets.claims) : undefined,
    withId(localBudgets.claims),
    withId(remoteBudgets.claims),
    {
      allowEmptyLocalDeletion: allowClearClaims,
      resolveConflict: (b, l, r) => {
        const sub = mergeBudgetDocumentThreeWay(b, l, r, allowClearClaims);
        return {
          merged: { ...sub.doc, id: l.id },
          pickedRemote: sub.mergedRemoteChanges,
        };
      },
    }
  );
  if (claimsRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += claimsRes.conflictedEntities;

  const normalized = normalizeBudgetsMap(
    {
      annual_budget: annualRes.doc,
      claims: claimsRes.items,
      retreat_claim: claimsRes.items[0] || localBudgets.retreat_claim,
    },
    fiscalYear
  );

  return {
    budgets: normalized,
    mergedRemoteChanges,
    conflictedEntities,
  };
}

function mergeReceiptLayoutsThreeWay(
  baseLayouts: ReceiptBookLayoutsMap | undefined,
  localLayouts: ReceiptBookLayoutsMap,
  remoteLayouts: ReceiptBookLayoutsMap
): {
  layouts: ReceiptBookLayoutsMap;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  const keys = new Set<string>([
    ...Object.keys(baseLayouts || {}),
    ...Object.keys(localLayouts || {}),
    ...Object.keys(remoteLayouts || {}),
  ]);
  const merged: ReceiptBookLayoutsMap = {};
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  for (const key of keys) {
    const b = baseLayouts?.[key];
    const l = localLayouts?.[key];
    const r = remoteLayouts?.[key];

    if (!b) {
      if (l && !r) {
        merged[key] = l;
      } else if (!l && r) {
        merged[key] = r;
        mergedRemoteChanges = true;
      } else if (l && r) {
        if (stableEqual(l, r)) {
          merged[key] = l;
        } else {
          const { chosen, pickedRemote } = pickNewerByTimestamp<ReceiptBookLayoutEntry>(l, r);
          merged[key] = chosen;
          if (pickedRemote) mergedRemoteChanges = true;
          conflictedEntities++;
        }
      }
      continue;
    }

    if (!l && !r) continue;
    if (!l && r) {
      if (!stableEqual(b, r)) {
        merged[key] = r;
        mergedRemoteChanges = true;
        conflictedEntities++;
      }
      continue;
    }
    if (l && !r) {
      if (!stableEqual(b, l)) {
        merged[key] = l;
        conflictedEntities++;
      } else {
        mergedRemoteChanges = true;
      }
      continue;
    }
    if (l && r) {
      const localChanged = !stableEqual(b, l);
      const remoteChanged = !stableEqual(b, r);
      if (!localChanged && remoteChanged) {
        merged[key] = r;
        mergedRemoteChanges = true;
      } else if (localChanged && !remoteChanged) {
        merged[key] = l;
      } else if (!localChanged && !remoteChanged) {
        merged[key] = r;
      } else if (stableEqual(l, r)) {
        merged[key] = l;
      } else {
        const { chosen, pickedRemote } = pickNewerByTimestamp<ReceiptBookLayoutEntry>(l, r);
        merged[key] = chosen;
        if (pickedRemote) mergedRemoteChanges = true;
        conflictedEntities++;
      }
    }
  }

  return { layouts: merged, mergedRemoteChanges, conflictedEntities };
}

const SYNCED_SETTINGS_KEYS: ReadonlyArray<keyof AppSettings> = [
  'departmentName',
  'authorName',
  'authorRole',
  'approvalRoles',
  'showApprovalBox',
  'syncCategoriesWithAnnualBudget',
  'customIncomeCategories',
  'customExpenseCategories',
  'isProductionMode',
];

function mergeFinanceSettingsThreeWay(
  baseSettings: AppSettings | undefined,
  localSettings: AppSettings,
  remoteSettings: AppSettings
): {
  settings: AppSettings;
  mergedRemoteChanges: boolean;
  conflictedEntities: number;
} {
  // 로컬 기기 연결 정보(OAuth Client ID, 회기별 Drive 폴더/시트 매핑 등)는 localSettings를 유지하고,
  // 시트에 저장되는 9개 공용 설정 필드만 필드별 3-Way 병합한다.
  const next: AppSettings = { ...localSettings };
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  for (const key of SYNCED_SETTINGS_KEYS) {
    const res = mergeScalarThreeWay(
      baseSettings ? baseSettings[key] : undefined,
      localSettings[key],
      remoteSettings[key],
      false
    );
    (next as unknown as Record<string, unknown>)[key] = res.value;
    if (res.mergedRemoteChanges) mergedRemoteChanges = true;
    if (res.conflicted) conflictedEntities++;
  }

  return { settings: next, mergedRemoteChanges, conflictedEntities };
}

/**
 * 회계 전체 6개 시트 도메인(장부·목장·회비·예산·영수증 배치·설정)을 엔티티 ID 단위로 3-Way 자동 병합한다.
 * - A가 장부에 영수증을 추가하고 B가 회비나 목장 예산을 수정해도 덮어쓰기 없이 100% 보존한다.
 */
export function mergeFinanceSnapshotsThreeWay(
  base: FinanceCloudSnapshot | null,
  local: FinanceCloudSnapshot,
  remote: FinanceCloudSnapshot,
  fiscalYear: number,
  safety?: FinanceMergeSafetyOptions
): FinanceThreeWayMergeResult {
  let mergedRemoteChanges = false;
  let conflictedEntities = 0;

  const cleared = safety?.explicitlyClearedCollections;

  const txRes = mergeByIdThreeWay<Transaction>(
    base?.transactions,
    local.transactions,
    remote.transactions,
    {
      allowEmptyLocalDeletion: Boolean(cleared?.has('transactions')),
      isEqual: transactionEqual,
      resolveConflict: (_b, l, r) => {
        const { chosen, pickedRemote } = pickNewerByTimestamp(l, r);
        // 선택된 쪽에 Drive URL이 없는데 반대쪽에 이미 업로드된 Drive URL이 있다면 보존
        const fallbackDriveUrl = chosen.receiptDriveUrl || l.receiptDriveUrl || r.receiptDriveUrl;
        const fallbackImage = chosen.receiptImage || l.receiptImage || r.receiptImage;
        return {
          merged: {
            ...chosen,
            ...(fallbackImage ? { receiptImage: fallbackImage } : {}),
            ...(fallbackDriveUrl ? { receiptDriveUrl: fallbackDriveUrl } : {}),
          },
          pickedRemote,
        };
      },
    }
  );
  if (txRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += txRes.conflictedEntities;

  const mokjangRes = mergeByIdThreeWay<MokjangGroup>(
    base?.mokjangs,
    local.mokjangs,
    remote.mokjangs
  );
  if (mokjangRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += mokjangRes.conflictedEntities;

  const duesEntriesRes = mergeByIdThreeWay<DuesEntry>(
    base?.duesLedger?.entries,
    local.duesLedger?.entries || [],
    remote.duesLedger?.entries || [],
    {
      allowEmptyLocalDeletion: Boolean(cleared?.has('dues')),
    }
  );
  if (duesEntriesRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += duesEntriesRes.conflictedEntities;

  const localDuesTs = getTimestampMs(local.duesLedger?.updatedAt);
  const remoteDuesTs = getTimestampMs(remote.duesLedger?.updatedAt);
  const preferRemoteCarryover =
    Number.isFinite(localDuesTs) &&
    Number.isFinite(remoteDuesTs) &&
    remoteDuesTs > localDuesTs;

  const carryoverRes = mergeScalarThreeWay(
    base?.duesLedger?.carryoverBalance,
    local.duesLedger?.carryoverBalance ?? 0,
    remote.duesLedger?.carryoverBalance ?? 0,
    preferRemoteCarryover
  );
  if (carryoverRes.mergedRemoteChanges) mergedRemoteChanges = true;
  if (carryoverRes.conflicted) conflictedEntities++;

  const duesLedger: DuesLedgerState = {
    fiscalYear,
    carryoverBalance: carryoverRes.value,
    entries: duesEntriesRes.items,
    updatedAt:
      preferRemoteCarryover && remote.duesLedger?.updatedAt
        ? remote.duesLedger.updatedAt
        : local.duesLedger?.updatedAt ||
          remote.duesLedger?.updatedAt ||
          new Date().toISOString(),
  };

  const budgetsRes = mergeBudgetsThreeWay(
    base?.budgets,
    local.budgets,
    remote.budgets,
    fiscalYear,
    safety
  );
  if (budgetsRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += budgetsRes.conflictedEntities;

  const layoutsRes = mergeReceiptLayoutsThreeWay(
    base?.receiptLayouts,
    local.receiptLayouts,
    remote.receiptLayouts
  );
  if (layoutsRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += layoutsRes.conflictedEntities;

  const settingsRes = mergeFinanceSettingsThreeWay(
    base?.settings,
    local.settings,
    remote.settings
  );
  if (settingsRes.mergedRemoteChanges) mergedRemoteChanges = true;
  conflictedEntities += settingsRes.conflictedEntities;

  return {
    merged: {
      transactions: txRes.items,
      mokjangs: mokjangRes.items,
      duesLedger,
      budgets: budgetsRes.budgets,
      settings: settingsRes.settings,
      receiptLayouts: layoutsRes.layouts,
    },
    mergedRemoteChanges,
    conflictedEntities,
  };
}

/**
 * Push 도중 사용자가 추가·수정한 로컬 transactions를 덮어쓰지 않고,
 * 방금 Drive에 업로드 완료된 영수증 URL(receiptImage/receiptDriveUrl)만 ID 기준으로 안전하게 부분 패치한다.
 */
export function patchUploadedReceiptsIntoTransactions(
  currentTransactions: Transaction[],
  uploadedTransactions: Transaction[]
): Transaction[] {
  const uploadedById = new Map<string, Transaction>();
  for (const tx of uploadedTransactions) {
    if (tx.receiptDriveUrl || (tx.receiptImage && !tx.receiptImage.startsWith('data:image/'))) {
      uploadedById.set(tx.id, tx);
    }
  }
  if (uploadedById.size === 0) return currentTransactions;

  let changed = false;
  const patched = currentTransactions.map((curr) => {
    const uploaded = uploadedById.get(curr.id);
    if (!uploaded) return curr;
    // 현재 항목이 아직 Base64 인라인 이미지를 들고 있거나 Drive 링크가 비어 있을 때만 패치
    const needsImagePatch =
      Boolean(curr.receiptImage?.startsWith('data:image/')) &&
      Boolean(uploaded.receiptImage) &&
      !uploaded.receiptImage!.startsWith('data:image/');
    const needsDrivePatch = !curr.receiptDriveUrl && Boolean(uploaded.receiptDriveUrl);
    if (!needsImagePatch && !needsDrivePatch) return curr;
    changed = true;
    return {
      ...curr,
      ...(needsImagePatch ? { receiptImage: uploaded.receiptImage } : {}),
      ...(needsDrivePatch ? { receiptDriveUrl: uploaded.receiptDriveUrl } : {}),
    };
  });

  return changed ? patched : currentTransactions;
}

function stripInlineImagesForBaseStorage(
  snap: FinanceCloudSnapshot
): FinanceCloudSnapshot {
  return {
    ...snap,
    transactions: snap.transactions.map((tx) =>
      tx.receiptImage?.startsWith('data:image/')
        ? { ...tx, receiptImage: '__inline_receipt__' }
        : tx
    ),
  };
}

export function saveFinanceSyncedBase(
  fiscalYear: number,
  snapshot: FinanceCloudSnapshot
): void {
  const lightweight = stripInlineImagesForBaseStorage(snapshot);
  memoryBaseByYear.set(fiscalYear, lightweight);
  try {
    localStorage.setItem(
      `${SYNCED_BASE_STORAGE_PREFIX}${fiscalYear}`,
      JSON.stringify(lightweight)
    );
  } catch {
    // localStorage 용량 초과 시에도 인메모리 base는 보존
  }
}

/**
 * 회계 스냅샷에 사용자가 작성한 실질 데이터(장부·예산안·청구서·회비·목장예산)가 1건이라도 있는지 검사한다.
 * - 조직도에서 자동 파생된 0원 목장 명단만 있는 경우는 빈 상태로 간주한다.
 */
export function hasAnyFinanceData(
  snapshot: Pick<
    FinanceCloudSnapshot,
    'transactions' | 'mokjangs' | 'duesLedger' | 'budgets'
  >
): boolean {
  if ((snapshot.transactions?.length || 0) > 0) return true;
  if ((snapshot.budgets?.annual_budget?.items?.length || 0) > 0) return true;
  if (
    (snapshot.budgets?.claims || []).some(
      (claim) => (claim.items?.length || 0) > 0
    )
  ) {
    return true;
  }
  if (
    (snapshot.duesLedger?.entries?.length || 0) > 0 ||
    (Number(snapshot.duesLedger?.carryoverBalance) || 0) !== 0
  ) {
    return true;
  }
  if (
    (snapshot.mokjangs || []).some(
      (m) =>
        (Number(m.visitationBudget) || 0) > 0 ||
        (Number(m.fellowshipBudget) || 0) > 0
    )
  ) {
    return true;
  }
  return false;
}

/**
 * 영속화된 syncedBase와 현재 로컬 스냅샷을 비교해 새로고침 이후에도 미업로드 변경분을 감지한다.
 */
export function hasLocalUnsyncedDiff(
  base: FinanceCloudSnapshot | null,
  local: FinanceCloudSnapshot
): boolean {
  if (!base) {
    return hasAnyFinanceData(local);
  }
  const baseTxs = (base.transactions || []).map(normalizeTransactionForCompare);
  const localTxs = (local.transactions || []).map(normalizeTransactionForCompare);
  if (!stableEqual(baseTxs, localTxs)) return true;

  const stripUpdatedAt = (doc?: BudgetDocument) =>
    doc ? { ...doc, updatedAt: '' } : null;
  if (
    !stableEqual(
      stripUpdatedAt(base.budgets?.annual_budget),
      stripUpdatedAt(local.budgets?.annual_budget)
    )
  ) {
    return true;
  }
  if (
    !stableEqual(
      (base.budgets?.claims || []).map(stripUpdatedAt),
      (local.budgets?.claims || []).map(stripUpdatedAt)
    )
  ) {
    return true;
  }
  if (!stableEqual(base.mokjangs || [], local.mokjangs || [])) return true;
  if (
    !stableEqual(
      {
        carryover: Number(base.duesLedger?.carryoverBalance) || 0,
        entries: base.duesLedger?.entries || [],
      },
      {
        carryover: Number(local.duesLedger?.carryoverBalance) || 0,
        entries: local.duesLedger?.entries || [],
      }
    )
  ) {
    return true;
  }
  if (!stableEqual(base.receiptLayouts || {}, local.receiptLayouts || {})) {
    return true;
  }
  return false;
}

/**
 * 대량 소실 차단기(Mass-Wipe Circuit Breaker):
 * 원격 시트에 존재하던 핵심 컬렉션이 명시적 사용자 삭제 권한 없이 한꺼번에 0건으로 줄어드는 경우를 탐지한다.
 */
export function detectUnexpectedMassWipe(
  remote: FinanceCloudSnapshot,
  nextUpload: FinanceCloudSnapshot,
  explicitlyCleared?: ReadonlySet<FinanceCoreCollection>
): string[] {
  const blocked: string[] = [];

  const remoteTxCount = remote.transactions?.length || 0;
  const nextTxCount = nextUpload.transactions?.length || 0;
  if (
    remoteTxCount > 0 &&
    nextTxCount === 0 &&
    !explicitlyCleared?.has('transactions')
  ) {
    blocked.push(`장부 내역(${remoteTxCount}건 → 0건)`);
  }

  const remoteAnnualCount = remote.budgets?.annual_budget?.items?.length || 0;
  const nextAnnualCount = nextUpload.budgets?.annual_budget?.items?.length || 0;
  if (
    remoteAnnualCount > 0 &&
    nextAnnualCount === 0 &&
    !explicitlyCleared?.has('annual_budget')
  ) {
    blocked.push(`연간 예산안(${remoteAnnualCount}건 → 0건)`);
  }

  const remoteClaimCount = (remote.budgets?.claims || []).reduce(
    (sum, c) => sum + (c.items?.length || 0),
    0
  );
  const nextClaimCount = (nextUpload.budgets?.claims || []).reduce(
    (sum, c) => sum + (c.items?.length || 0),
    0
  );
  if (
    remoteClaimCount > 0 &&
    nextClaimCount === 0 &&
    !explicitlyCleared?.has('claims')
  ) {
    blocked.push(`특별예산·청구서(${remoteClaimCount}건 → 0건)`);
  }

  const remoteDuesCount = remote.duesLedger?.entries?.length || 0;
  const nextDuesCount = nextUpload.duesLedger?.entries?.length || 0;
  if (
    remoteDuesCount > 0 &&
    nextDuesCount === 0 &&
    !explicitlyCleared?.has('dues')
  ) {
    blocked.push(`회비 관리(${remoteDuesCount}건 → 0건)`);
  }

  return blocked;
}

export function loadFinanceSyncedBase(
  fiscalYear: number
): FinanceCloudSnapshot | null {
  const inMemory = memoryBaseByYear.get(fiscalYear);
  if (inMemory) return inMemory;
  try {
    const raw = localStorage.getItem(`${SYNCED_BASE_STORAGE_PREFIX}${fiscalYear}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FinanceCloudSnapshot;
    if (!parsed || !Array.isArray(parsed.transactions)) return null;
    memoryBaseByYear.set(fiscalYear, parsed);
    return parsed;
  } catch {
    return null;
  }
}
