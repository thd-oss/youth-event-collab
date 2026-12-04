import { put as putClientBlob } from '@vercel/blob/client';
import {
  BudgetDocument,
  BudgetLineItem,
  BudgetTemplateType,
} from '../types/finance';
import {
  AccessCodeErrorReason,
  ReceiptAccessCodeError,
} from './receiptAiAnalyzer';
import {
  getEffectiveAiAccessCode,
  resolveAiEndpoint,
  sanitizeAiAccessCode,
} from '../../utils/unifiedApiConfig';

export const MAX_BUDGET_DOC_BYTES = 30 * 1024 * 1024;
export const ACCEPTED_BUDGET_DOC_INPUT =
  '.pdf,.hwpx,.hwp,application/pdf,application/hwp+zip,application/x-hwp';

const SERVER_INLINE_DOC_LIMIT_BYTES = 2_600_000;
const BLOB_MULTIPART_THRESHOLD_BYTES = 4_500_000;
const ACCESS_CODE_HEADER = 'x-app-access-code';

export type BudgetImportStage = 'uploading' | 'analyzing' | 'done';

export interface ImportedBudgetDraft {
  title: string;
  subtitle: string;
  department: string;
  fiscalYear: number;
  eventName: string;
  eventPeriod: string;
  eventLocation: string;
  participants: string;
  proposerName: string;
  proposerRole: string;
  selfBurdenAmount: number;
  selfBurdenNote: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  purposeNote: string;
  items: BudgetLineItem[];
}

export interface BudgetImportSummary {
  itemCount: number;
  incomeTotal: number;
  expenseTotal: number;
  filteredSummaryRowCount: number;
}

export interface BudgetImportResult {
  docFormat: 'pdf' | 'hwpx' | 'hwp';
  usedModel: string;
  extractedTableCount: number;
  draft: ImportedBudgetDraft;
  summary: BudgetImportSummary;
}

export interface AnalyzeBudgetDocParams {
  file: File;
  templateType: BudgetTemplateType;
  fiscalYear: number;
  departmentName: string;
  existingExpenseCategories: string[];
  existingIncomeCategories: string[];
  accessCodeOverride?: string;
  onStageChange?: (stage: BudgetImportStage) => void;
  onProgressDetail?: (detail: string | null) => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('문서 파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

export function isSupportedBudgetDocumentFile(file: File): boolean {
  const ext = (file.name.split('.').pop() || '').trim().toLowerCase();
  return ext === 'pdf' || ext === 'hwpx' || ext === 'hwp';
}

export async function analyzeBudgetDocumentFile(
  params: AnalyzeBudgetDocParams
): Promise<BudgetImportResult> {
  const { file } = params;
  if (!isSupportedBudgetDocumentFile(file)) {
    throw new Error('PDF(.pdf) 또는 한글(.hwpx, .hwp) 파일만 지원됩니다.');
  }
  if (file.size <= 0) {
    throw new Error('비어 있는 파일입니다.');
  }
  if (file.size > MAX_BUDGET_DOC_BYTES) {
    throw new Error('예산안 문서 크기는 30MB 이하만 지원됩니다.');
  }

  const cleanAccessCode = sanitizeAiAccessCode(
    params.accessCodeOverride ?? getEffectiveAiAccessCode()
  );
  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cleanAccessCode) {
    reqHeaders[ACCESS_CODE_HEADER] = cleanAccessCode;
  }

  const endpointUrl = resolveAiEndpoint('/api/ai/analyze-budget');

  const throwIfUnauthorized = async (res: Response, isJson: boolean) => {
    if (res.status === 401 && isJson) {
      const errData = (await res.json()) as {
        code?: string;
        message?: string;
      };
      const reason: AccessCodeErrorReason =
        errData.code === 'ACCESS_CODE_INVALID'
          ? 'ACCESS_CODE_INVALID'
          : 'ACCESS_CODE_REQUIRED';
      throw new ReceiptAccessCodeError(
        reason,
        errData.message || '부서 접근 코드를 입력해 주세요.'
      );
    }
  };

  params.onStageChange?.('uploading');

  let blobPathname: string | undefined;
  let fileBase64: string | undefined;

  if (file.size > SERVER_INLINE_DOC_LIMIT_BYTES) {
    params.onProgressDetail?.('대용량 문서 업로드 준비 중...');
    const initRes = await fetch(endpointUrl, {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({
        action: 'init_upload',
        fileName: file.name,
        mimeType: file.type,
        fileSize: file.size,
      }),
    });

    const initCt = initRes.headers.get('content-type') || '';
    const initIsJson = initCt.includes('application/json');
    await throwIfUnauthorized(initRes, initIsJson);

    if (!initRes.ok || !initIsJson) {
      const errData = initIsJson
        ? ((await initRes.json().catch(() => ({}))) as { message?: string })
        : {};
      throw new Error(
        errData.message || '문서 업로드 준비에 실패했습니다. 잠시 후 다시 시도해 주세요.'
      );
    }

    const initPayload = (await initRes.json()) as {
      ok?: boolean;
      blobPathname?: string;
      clientToken?: string;
      message?: string;
    };
    if (
      !initPayload.ok ||
      !initPayload.blobPathname ||
      !initPayload.clientToken
    ) {
      throw new Error(initPayload.message || '업로드 토큰 발급에 실패했습니다.');
    }

    const uploadedBlob = await putClientBlob(initPayload.blobPathname, file, {
      access: 'private',
      token: initPayload.clientToken,
      contentType: file.type || 'application/octet-stream',
      multipart: file.size > BLOB_MULTIPART_THRESHOLD_BYTES,
      onUploadProgress: (evt) => {
        const pct = Math.min(100, Math.max(0, Math.round(evt.percentage)));
        params.onProgressDetail?.(`문서 전송 중 · ${pct}%`);
      },
    });
    blobPathname = uploadedBlob.pathname;
  } else {
    params.onProgressDetail?.('문서 읽는 중...');
    fileBase64 = await fileToBase64(file);
  }

  params.onStageChange?.('analyzing');
  params.onProgressDetail?.('표·예산 항목 AI 인식 중...');

  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({
      action: 'analyze',
      fileName: file.name,
      mimeType: file.type,
      fileBase64,
      blobPathname,
      templateType: params.templateType,
      fiscalYear: params.fiscalYear,
      departmentName: params.departmentName,
      existingExpenseCategories: params.existingExpenseCategories,
      existingIncomeCategories: params.existingIncomeCategories,
    }),
  });

  const ct = res.headers.get('content-type') || '';
  const isJson = ct.includes('application/json');
  await throwIfUnauthorized(res, isJson);

  if (!res.ok || !isJson) {
    const errData = isJson
      ? ((await res.json().catch(() => ({}))) as { message?: string })
      : {};
    throw new Error(
      errData.message || '예산안 문서를 분석하지 못했습니다. 잠시 후 다시 시도해 주세요.'
    );
  }

  const payload = (await res.json()) as {
    ok?: boolean;
    docFormat?: 'pdf' | 'hwpx' | 'hwp';
    usedModel?: string;
    extractedTableCount?: number;
    draft?: ImportedBudgetDraft;
    summary?: BudgetImportSummary;
    message?: string;
  };

  if (!payload.ok || !payload.draft || !payload.summary) {
    throw new Error(payload.message || '문서에서 예산 항목을 추출하지 못했습니다.');
  }

  params.onProgressDetail?.(null);
  params.onStageChange?.('done');

  return {
    docFormat: payload.docFormat || 'pdf',
    usedModel: payload.usedModel || 'gemini-4-hydrogen',
    extractedTableCount: payload.extractedTableCount || 0,
    draft: payload.draft,
    summary: payload.summary,
  };
}

export function applyImportedBudgetToDocument(
  currentDoc: BudgetDocument,
  imported: ImportedBudgetDraft,
  options: {
    mode: 'replace' | 'append';
    applyMetadata: boolean;
    selectedItemIds: Set<string>;
  }
): BudgetDocument {
  const chosenItems = imported.items
    .filter((item) => options.selectedItemIds.has(item.id))
    .map((item, idx) => ({
      ...item,
      id: `bud-${Date.now()}-${idx + 1}`,
    }));

  const nextItems =
    options.mode === 'replace'
      ? chosenItems
      : [...currentDoc.items, ...chosenItems];

  if (!options.applyMetadata) {
    return {
      ...currentDoc,
      items: nextItems,
    };
  }

  return {
    ...currentDoc,
    title: imported.title || currentDoc.title,
    subtitle: imported.subtitle || currentDoc.subtitle,
    department: imported.department || currentDoc.department,
    fiscalYear: imported.fiscalYear || currentDoc.fiscalYear,
    eventName: imported.eventName || currentDoc.eventName,
    eventPeriod: imported.eventPeriod || currentDoc.eventPeriod,
    eventLocation: imported.eventLocation || currentDoc.eventLocation,
    participants: imported.participants || currentDoc.participants,
    proposerName: imported.proposerName || currentDoc.proposerName,
    proposerRole: imported.proposerRole || currentDoc.proposerRole,
    selfBurdenAmount:
      imported.selfBurdenAmount > 0
        ? imported.selfBurdenAmount
        : currentDoc.selfBurdenAmount,
    selfBurdenNote: imported.selfBurdenNote || currentDoc.selfBurdenNote,
    bankName: imported.bankName || currentDoc.bankName,
    accountNumber: imported.accountNumber || currentDoc.accountNumber,
    accountHolder: imported.accountHolder || currentDoc.accountHolder,
    purposeNote: imported.purposeNote || currentDoc.purposeNote,
    items: nextItems,
  };
}
