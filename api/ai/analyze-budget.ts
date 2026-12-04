import { BlobNotFoundError, del, get } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  executeGeminiWithModelCascade,
  extractInteractionOutputText,
  GEMINI_INTERACTIONS_API_REVISION,
  GEMINI_INTERACTIONS_API_URL,
  guardAiPostRequest,
  MEETING_GEMINI_FAILOVER_CHAIN,
  recordAiMetric,
} from '../_lib/aiCommon.js';
import {
  extractHwp5DocumentText,
  extractHwpxDocumentText,
} from '../_lib/koreanDocParser.js';

/** 소용량 인라인 문서 Base64 상한 (~2.7MB 원본 문서, Vercel 4.5MB 요청 한도 이내) */
const MAX_INLINE_DOC_BASE64_LENGTH = 3_600_000;
/** 대용량 예산안 문서 최대 허용 크기 (30 MB) */
const MAX_BUDGET_DOC_BYTES = 30 * 1024 * 1024;
/** 임시 예산안 문서 비공개 스토리지 격리 경로 접두사 */
const TEMP_BUDGET_BLOB_PREFIX = 'temp-budget-docs/';
/** 클라이언트 업로드 토큰 유효 시간 (15분) */
const CLIENT_TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_BLOB_PATH_LENGTH = 260;
const MAX_TEXT_LENGTH = 120;
const MAX_CATEGORY_HINT_COUNT = 60;
const MAX_EXTRACTED_ITEMS = 300;
const FILE_POLL_DELAY_MS = 1500;
const FILE_POLL_MAX_ATTEMPTS = 20;
const BUDGET_MAX_OUTPUT_TOKENS = 16_384;
const BUDGET_CASCADE_MAX_ROUNDS = 2;
const BUDGET_CASCADE_ROUND_BACKOFF_MS = 2500;
const BUDGET_PER_ATTEMPT_TIMEOUT_MS = 22_000;
const BUDGET_MAX_TOTAL_MS = 92_000;

type SupportedBudgetDocFormat = 'pdf' | 'hwpx' | 'hwp';

type InteractionInputPart =
  | { type: 'text'; text: string }
  | { type: 'document'; uri: string; mime_type: 'application/pdf' }
  | { type: 'document'; data: string; mime_type: 'application/pdf' };

interface AnalyzeBudgetRequestBody {
  action?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  fileSize?: unknown;
  fileBase64?: unknown;
  blobPathname?: unknown;
  templateType?: unknown;
  fiscalYear?: unknown;
  departmentName?: unknown;
  existingExpenseCategories?: unknown;
  existingIncomeCategories?: unknown;
}

const BUDGET_DOCUMENT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: '문서 제목 (예: 2026년도 청년부 연간 예산 심의안, 여름수련회 예산 청구서)',
    },
    subtitle: {
      type: 'string',
      description: '문서 부제목 (없으면 빈 문자열)',
    },
    department: {
      type: 'string',
      description: '부서명 (예: 청년부)',
    },
    fiscalYear: {
      type: 'integer',
      description: '회계연도 4자리 정수 (예: 2026, 문서에 없으면 요청 회기 연도)',
    },
    eventName: {
      type: 'string',
      description: '행사명 또는 연간 예산 명칭',
    },
    eventPeriod: {
      type: 'string',
      description: '기간 또는 행사 일정 (예: 2026.01.01 ~ 2026.12.31)',
    },
    eventLocation: {
      type: 'string',
      description: '장소 (언급된 경우만, 없으면 빈 문자열)',
    },
    participants: {
      type: 'string',
      description: '대상 인원 (예: 청년부 60명, 없으면 빈 문자열)',
    },
    proposerName: {
      type: 'string',
      description: '작성자/기안자 성명 (언급된 경우만)',
    },
    proposerRole: {
      type: 'string',
      description: '작성자 직책 (예: 회계, 회장, 총무)',
    },
    selfBurdenAmount: {
      type: 'integer',
      description: '자체 부담금(참가 회비 등) 총액 원 단위 정수 (없으면 0)',
    },
    selfBurdenNote: {
      type: 'string',
      description: '자체 부담금 산출 근거 메모 (없으면 빈 문자열)',
    },
    bankName: {
      type: 'string',
      description: '수령 계좌 은행명 (언급된 경우만)',
    },
    accountNumber: {
      type: 'string',
      description: '수령 계좌 번호 (언급된 경우만)',
    },
    accountHolder: {
      type: 'string',
      description: '예금주 (언급된 경우만)',
    },
    purposeNote: {
      type: 'string',
      description: '예산 편성/청구 취지 및 특이사항 요약 (없으면 빈 문자열)',
    },
    items: {
      type: 'array',
      description:
        '문서에 기재된 모든 세부 예산 항목 배열. 합계/소계/총계/잔액 행은 절대 포함하지 말 것.',
      items: {
        type: 'object',
        properties: {
          entryType: {
            type: 'string',
            enum: ['expense', 'income'],
            description:
              '수입 예산(교회지원금, 이월금, 회비수입, 후원금 등)이면 income, 지출 예산이면 expense',
          },
          category: {
            type: 'string',
            description:
              '1차 대분류(관). 기존 카테고리 목록과 의미가 같으면 가급적 기존 명칭을 유지할 것.',
          },
          subCategory: {
            type: 'string',
            description: '2차 중분류(항). 없으면 빈 문자열.',
          },
          detailCategory: {
            type: 'string',
            description: '3차 소분류(목/세목). 없으면 빈 문자열.',
          },
          itemName: {
            type: 'string',
            description: '세부 항목명 (필수)',
          },
          formula: {
            type: 'string',
            description:
              '산출 기초/계산식 원문 (예: 15,000원 × 40명 × 2회). 없으면 빈 문자열.',
          },
          amount: {
            type: 'integer',
            description:
              '최종 예산 금액 (반드시 원(KRW) 단위 양의 정수. 문서가 천원/만원 단위면 원 단위로 환산할 것)',
          },
          note: {
            type: 'string',
            description: '비고 또는 세부 설명 (없으면 빈 문자열)',
          },
        },
        required: ['entryType', 'category', 'itemName', 'formula', 'amount', 'note'],
      },
    },
  },
  required: ['title', 'department', 'items'],
};

const BUDGET_EXTRACTION_SYSTEM_INSTRUCTION = [
  '당신은 한국 교회 청년부 회계·예산안 문서 구조화 전문가입니다.',
  '첨부된 예산안(PDF 또는 한글 문서에서 추출된 표·텍스트)을 정밀하게 판독해 JSON으로 변환하세요.',
  '',
  '[핵심 판독 규칙]',
  '1. 합계·소계 행 절대 제외: 표의 "합계", "소계", "총계", "수입 합계", "지출 합계", "총 예산", "차액", "이월 잔액" 같은 집계 행은 `items` 배열에 절대 넣지 마세요. 순수 세부 예산 항목만 추출해야 총액이 중복 계산되지 않습니다.',
  '2. 단위 환산 정확성: 표 상단에 "(단위: 천원)" 또는 "(단위: 만원)"이 명시되어 있다면 반드시 원(KRW) 단위 정수로 환산하세요 (예: 천원 단위 1,500 → 1500000). 단위가 원이면 그대로 정수로 출력하세요.',
  '3. 병합 셀 계층 복원: 한국 교회 예산안 표는 "관(category) - 항(subCategory) - 목/세부항목(detailCategory/itemName)" 구조로 상위 칸이 병합(빈칸)되어 내려오는 경우가 많습니다. 직전 행의 관/항을 정확히 상속해 모든 항목에 채워 넣으세요.',
  '4. 수입/지출 구분: "수입", "세입", "교회지원금", "전년도 이월금", "등록비/회비 수입", "후원금" 섹션의 항목은 `entryType: "income"`, 그 외 모든 지출/세출 항목은 `entryType: "expense"`로 분류하세요.',
  '5. 산출 기초 보존: "10,000원 × 30명 × 12개월" 같은 산출 근거를 `formula`에 그대로 보존하세요. 전년도 예산과 당해 연도 예산안이 나란히 있을 때는 반드시 **당해 연도 예산안(청구액/편성액)** 금액을 `amount`로 채택하세요.',
  '6. 환각 금지: 문서에 없는 항목이나 숫자를 임의로 지어내지 마세요.',
].join('\n');

const SUMMARY_ROW_REGEX =
  /^(총\s*)?(수입|지출|세입|세출|예산|청구|자체|일반|특별|행사|사업|운영|소)?\s*(합\s*계|소\s*계|총\s*계|총\s*액|누\s*계|차\s*액|계)\s*(\(.*\))?$/;

function isSummaryRowLabel(text: string): boolean {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  return SUMMARY_ROW_REGEX.test(clean);
}

function sanitizeShortText(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, MAX_TEXT_LENGTH);
  return trimmed || fallback;
}

function sanitizeCategoryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, 48))
    .filter(Boolean)
    .slice(0, MAX_CATEGORY_HINT_COUNT);
}

function detectBudgetDocFormat(
  fileName: string,
  mimeType: string
): SupportedBudgetDocFormat | null {
  const ext = (fileName.split('.').pop() || '').trim().toLowerCase();
  const lowerMime = mimeType.trim().toLowerCase().split(';')[0].trim();

  if (ext === 'pdf' || lowerMime === 'application/pdf') return 'pdf';
  if (
    ext === 'hwpx' ||
    lowerMime === 'application/hwp+zip' ||
    lowerMime === 'application/vnd.hancom.hwpx'
  ) {
    return 'hwpx';
  }
  if (
    ext === 'hwp' ||
    lowerMime === 'application/x-hwp' ||
    lowerMime === 'application/haansofthwp' ||
    lowerMime === 'application/vnd.hancom.hwp'
  ) {
    return 'hwp';
  }
  return null;
}

function isValidTempBudgetBlobPath(pathname: string): boolean {
  return (
    pathname.length > TEMP_BUDGET_BLOB_PREFIX.length &&
    pathname.length <= MAX_BLOB_PATH_LENGTH &&
    pathname.startsWith(TEMP_BUDGET_BLOB_PREFIX) &&
    !pathname.includes('..') &&
    !pathname.includes('\\')
  );
}

async function safeDeleteTempBlob(pathname: string): Promise<void> {
  if (!isValidTempBudgetBlobPath(pathname)) return;
  try {
    await del(pathname);
  } catch {
    // ignore cleanup failure
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = globalThis.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function uploadPdfBufferToGeminiFilesApi(params: {
  apiKey: string;
  pdfBuffer: ArrayBuffer;
  displayName: string;
}): Promise<{ fileName: string; fileUri: string }> {
  const startRes = await fetch(
    'https://generativelanguage.googleapis.com/upload/v1beta/files',
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': params.apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(params.pdfBuffer.byteLength),
        'X-Goog-Upload-Header-Content-Type': 'application/pdf',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        file: { display_name: params.displayName },
      }),
    }
  );

  if (!startRes.ok) {
    const errJson = (await startRes.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(
      `Gemini Files PDF 세션 생성 실패 (${startRes.status}): ${
        errJson?.error?.message || 'unknown'
      }`
    );
  }

  const uploadUrl =
    startRes.headers.get('X-Goog-Upload-URL') ||
    startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini Files PDF 업로드 URL을 받지 못했습니다.');
  }

  const finalizeRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'Content-Type': 'application/pdf',
    },
    body: params.pdfBuffer,
  });

  const finalizeJson = (await finalizeRes.json().catch(() => ({}))) as {
    file?: { name?: string; uri?: string };
    error?: { message?: string };
  };

  if (!finalizeRes.ok || !finalizeJson?.file?.uri) {
    throw new Error(
      `Gemini Files PDF 전달 실패 (${finalizeRes.status}): ${
        finalizeJson?.error?.message || 'unknown'
      }`
    );
  }

  return {
    fileName: String(finalizeJson.file.name || ''),
    fileUri: String(finalizeJson.file.uri),
  };
}

async function waitUntilGeminiFileActive(
  apiKey: string,
  fileName: string
): Promise<void> {
  if (!fileName.startsWith('files/')) return;
  for (let i = 0; i < FILE_POLL_MAX_ATTEMPTS; i++) {
    const pollRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      }
    );
    if (!pollRes.ok) return;
    const pollJson = (await pollRes.json().catch(() => ({}))) as {
      state?: string;
      file?: { state?: string };
    };
    const state = String(pollJson?.state || pollJson?.file?.state || 'ACTIVE');
    if (state === 'ACTIVE') return;
    if (state === 'FAILED') {
      throw new Error('Gemini 서버에서 PDF 처리에 실패했습니다.');
    }
    await new Promise((resolve) =>
      globalThis.setTimeout(resolve, FILE_POLL_DELAY_MS)
    );
  }
}

async function deleteGeminiTempFile(
  apiKey: string,
  fileName: string
): Promise<void> {
  if (!fileName || !fileName.startsWith('files/')) return;
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': apiKey },
    });
  } catch {
    // ignore cleanup failure
  }
}

function callGeminiBudgetExtractor(params: {
  apiKey: string;
  model: string;
  input: string | InteractionInputPart[];
  signal?: AbortSignal;
}): Promise<Response> {
  return fetch(GEMINI_INTERACTIONS_API_URL, {
    method: 'POST',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
      'Api-Revision': GEMINI_INTERACTIONS_API_REVISION,
    },
    body: JSON.stringify({
      model: params.model,
      store: false,
      system_instruction: BUDGET_EXTRACTION_SYSTEM_INSTRUCTION,
      input: params.input,
      generation_config: {
        thinking_level: 'medium',
        max_output_tokens: BUDGET_MAX_OUTPUT_TOKENS,
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: BUDGET_DOCUMENT_JSON_SCHEMA,
      },
    }),
  });
}

function sanitizeAmount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9.-]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  }
  return 0;
}

function sanitizeExtractedBudget(
  parsed: Record<string, unknown>,
  defaults: { fiscalYear: number; departmentName: string }
) {
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  let filteredSummaryRowCount = 0;

  const items = rawItems
    .filter((row): row is Record<string, unknown> =>
      Boolean(row && typeof row === 'object')
    )
    .slice(0, MAX_EXTRACTED_ITEMS)
    .map((row, idx) => {
      const entryType = row.entryType === 'income' ? 'income' : 'expense';
      const category =
        typeof row.category === 'string' && row.category.trim()
          ? row.category.trim()
          : entryType === 'income'
            ? '교회지원금(예산)'
            : '기타 지출';
      const subCategory =
        typeof row.subCategory === 'string' ? row.subCategory.trim() : '';
      const detailCategory =
        typeof row.detailCategory === 'string' ? row.detailCategory.trim() : '';
      const itemName =
        typeof row.itemName === 'string' && row.itemName.trim()
          ? row.itemName.trim()
          : detailCategory || subCategory || category;
      const formula = typeof row.formula === 'string' ? row.formula.trim() : '';
      const amount = sanitizeAmount(row.amount);
      const note = typeof row.note === 'string' ? row.note.trim() : '';

      return {
        id: `imp-${Date.now()}-${idx + 1}`,
        entryType,
        category,
        subCategory: subCategory || undefined,
        detailCategory: detailCategory || undefined,
        itemName,
        formula,
        amount,
        note,
      };
    })
    .filter((item) => {
      if (
        isSummaryRowLabel(item.itemName) ||
        isSummaryRowLabel(item.category)
      ) {
        filteredSummaryRowCount++;
        return false;
      }
      return Boolean(item.itemName) && item.amount > 0;
    });

  const incomeTotal = items
    .filter((i) => i.entryType === 'income')
    .reduce((sum, i) => sum + i.amount, 0);
  const expenseTotal = items
    .filter((i) => i.entryType !== 'income')
    .reduce((sum, i) => sum + i.amount, 0);

  const parsedYear = Number(parsed.fiscalYear);
  const fiscalYear =
    Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : defaults.fiscalYear;

  return {
    draft: {
      title:
        typeof parsed.title === 'string' ? parsed.title.trim() : '',
      subtitle:
        typeof parsed.subtitle === 'string' ? parsed.subtitle.trim() : '',
      department:
        typeof parsed.department === 'string' && parsed.department.trim()
          ? parsed.department.trim()
          : defaults.departmentName,
      fiscalYear,
      eventName:
        typeof parsed.eventName === 'string' ? parsed.eventName.trim() : '',
      eventPeriod:
        typeof parsed.eventPeriod === 'string' ? parsed.eventPeriod.trim() : '',
      eventLocation:
        typeof parsed.eventLocation === 'string'
          ? parsed.eventLocation.trim()
          : '',
      participants:
        typeof parsed.participants === 'string' ? parsed.participants.trim() : '',
      proposerName:
        typeof parsed.proposerName === 'string' ? parsed.proposerName.trim() : '',
      proposerRole:
        typeof parsed.proposerRole === 'string' ? parsed.proposerRole.trim() : '',
      selfBurdenAmount: sanitizeAmount(parsed.selfBurdenAmount),
      selfBurdenNote:
        typeof parsed.selfBurdenNote === 'string'
          ? parsed.selfBurdenNote.trim()
          : '',
      bankName:
        typeof parsed.bankName === 'string' ? parsed.bankName.trim() : '',
      accountNumber:
        typeof parsed.accountNumber === 'string'
          ? parsed.accountNumber.trim()
          : '',
      accountHolder:
        typeof parsed.accountHolder === 'string'
          ? parsed.accountHolder.trim()
          : '',
      purposeNote:
        typeof parsed.purposeNote === 'string' ? parsed.purposeNote.trim() : '',
      items,
    },
    summary: {
      itemCount: items.length,
      incomeTotal,
      expenseTotal,
      filteredSummaryRowCount,
    },
  };
}

export async function OPTIONS(request: Request): Promise<Response> {
  return aiOptionsResponse(request);
}

/**
 * POST /api/ai/analyze-budget
 * 1) action === 'init_upload': 대용량 PDF/HWP/HWPX용 비공개 Vercel Blob 단기 업로드 토큰 발급
 * 2) action === 'analyze': PDF(네이티브 멀티모달) · HWPX(XML 표 추출) · HWP(OLE2 바이너리 표/텍스트 추출) -> 예산안 JSON 구조화
 */
export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const guard = await guardAiPostRequest(request);
  if ('response' in guard) {
    recordAiMetric('budget', 'denied_or_unconfigured', startedAt);
    return guard.response;
  }

  const { corsOrigin, apiKey, meetingModel } = guard;

  let body: AnalyzeBudgetRequestBody;
  try {
    body = (await request.json()) as AnalyzeBudgetRequestBody;
  } catch {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '요청 데이터 형식이 올바르지 않습니다.',
      },
      400
    );
  }

  const action =
    typeof body.action === 'string' ? body.action.trim() : 'analyze';
  const fileName = sanitizeShortText(body.fileName, 'budget.pdf');
  const mimeType = sanitizeShortText(body.mimeType, '');
  const docFormat = detectBudgetDocFormat(fileName, mimeType);

  if (!docFormat) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message:
          '지원되지 않는 파일 형식입니다. PDF(.pdf) 또는 한글(.hwpx, .hwp) 파일을 올려주세요.',
      },
      400
    );
  }

  // Step A: 대용량 문서용 비공개 Vercel Blob 단기 업로드 토큰 발급
  if (action === 'init_upload') {
    const fileSize = Math.max(0, Math.round(Number(body.fileSize) || 0));
    if (fileSize <= 0 || fileSize > MAX_BUDGET_DOC_BYTES) {
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
          message: '예산안 문서 크기는 30MB 이하만 지원됩니다.',
        },
        413
      );
    }

    try {
      const blobPathname = `${TEMP_BUDGET_BLOB_PREFIX}${Date.now()}-${globalThis.crypto.randomUUID()}.${docFormat}`;
      const clientToken = await generateClientTokenFromReadWriteToken({
        pathname: blobPathname,
        maximumSizeInBytes: MAX_BUDGET_DOC_BYTES,
        validUntil: Date.now() + CLIENT_TOKEN_TTL_MS,
        addRandomSuffix: true,
        allowOverwrite: false,
      });

      recordAiMetric('budget', 'upload_init_ok', startedAt);
      return aiJsonResponse(corsOrigin, {
        ok: true,
        blobPathname,
        clientToken,
        docFormat,
      });
    } catch (err) {
      console.error('[analyze-budget] Blob client token generation failed:', err);
      recordAiMetric('budget', 'upload_init_failed', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message:
            '임시 업로드 저장소가 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.',
        },
        502
      );
    }
  }

  // Step B: 예산안 문서 파싱 및 구조화
  const fileBase64 =
    typeof body.fileBase64 === 'string' ? body.fileBase64.trim() : '';
  const blobPathname =
    typeof body.blobPathname === 'string' ? body.blobPathname.trim() : '';

  if (!fileBase64 && !blobPathname) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '분석할 예산안 파일 데이터가 없습니다.',
      },
      400
    );
  }

  if (blobPathname && !isValidTempBudgetBlobPath(blobPathname)) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '허용되지 않은 임시 문서 경로입니다.',
      },
      400
    );
  }

  if (fileBase64.length > MAX_INLINE_DOC_BASE64_LENGTH) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message: '문서 용량이 인라인 한도를 초과했습니다.',
      },
      413
    );
  }

  const templateType =
    body.templateType === 'retreat_claim' ? 'retreat_claim' : 'annual_budget';
  const fiscalYear =
    Number.isInteger(Number(body.fiscalYear)) &&
    Number(body.fiscalYear) >= 2000 &&
    Number(body.fiscalYear) <= 2100
      ? Number(body.fiscalYear)
      : new Date().getFullYear();
  const departmentName = sanitizeShortText(body.departmentName, '청년부');
  const existingExpenseCategories = sanitizeCategoryList(
    body.existingExpenseCategories
  );
  const existingIncomeCategories = sanitizeCategoryList(
    body.existingIncomeCategories
  );

  const templateLabel =
    templateType === 'annual_budget'
      ? `${fiscalYear}년도 연간 예산안`
      : `${fiscalYear}년도 특별예산·행사 청구서`;

  const metadataPrompt = [
    '[대상 예산안 컨텍스트]',
    `- 문서 종류: ${templateLabel}`,
    `- 부서명: ${departmentName}`,
    `- 기준 회계연도: ${fiscalYear}년`,
    `- 원본 파일명: ${fileName} (${docFormat.toUpperCase()})`,
    existingExpenseCategories.length > 0
      ? `- 앱 기존 지출 카테고리(관): ${existingExpenseCategories.join(', ')}`
      : '',
    existingIncomeCategories.length > 0
      ? `- 앱 기존 수입 카테고리(관): ${existingIncomeCategories.join(', ')}`
      : '',
    '',
    '문서의 모든 예산 표와 산출 근거를 빠짐없이 읽어 JSON으로 구조화하세요. 합계/소계 행은 절대 items에 넣지 마세요.',
  ]
    .filter(Boolean)
    .join('\n');

  let pendingBlobPath = blobPathname;
  let geminiTempFileName = '';

  try {
    let rawBytes: Uint8Array | null = null;
    if (blobPathname) {
      try {
        const blobResult = await get(blobPathname, {
          access: 'private',
          useCache: false,
        });
        if (!blobResult || blobResult.statusCode !== 200 || !blobResult.stream) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
              message: '업로드된 예산안 파일을 찾지 못했습니다. 다시 시도해 주세요.',
            },
            404
          );
        }
        const ab = await new Response(blobResult.stream).arrayBuffer();
        await safeDeleteTempBlob(blobPathname);
        pendingBlobPath = '';

        if (ab.byteLength > MAX_BUDGET_DOC_BYTES) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
              message: '예산안 문서 크기는 30MB 이하만 지원됩니다.',
            },
            413
          );
        }
        rawBytes = new Uint8Array(ab);
      } catch (err) {
        if (err instanceof BlobNotFoundError) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
              message: '업로드된 예산안 파일이 만료되었거나 존재하지 않습니다.',
            },
            404
          );
        }
        throw err;
      }
    }

    let synthesisInput: string | InteractionInputPart[];
    let extractedTableCount = 0;

    if (docFormat === 'pdf') {
      if (rawBytes) {
        const pdfBuffer = rawBytes.buffer.slice(
          rawBytes.byteOffset,
          rawBytes.byteOffset + rawBytes.byteLength
        ) as ArrayBuffer;
        const uploaded = await uploadPdfBufferToGeminiFilesApi({
          apiKey,
          pdfBuffer,
          displayName: fileName,
        });
        geminiTempFileName = uploaded.fileName;
        if (geminiTempFileName) {
          await waitUntilGeminiFileActive(apiKey, geminiTempFileName);
        }
        synthesisInput = [
          {
            type: 'document',
            uri: uploaded.fileUri,
            mime_type: 'application/pdf',
          },
          { type: 'text', text: metadataPrompt },
        ];
      } else {
        synthesisInput = [
          {
            type: 'document',
            data: fileBase64,
            mime_type: 'application/pdf',
          },
          { type: 'text', text: metadataPrompt },
        ];
      }
    } else {
      const docBytes = rawBytes || base64ToUint8Array(fileBase64);
      const extracted =
        docFormat === 'hwpx'
          ? extractHwpxDocumentText(docBytes)
          : extractHwp5DocumentText(docBytes);

      if (!extracted.ok) {
        recordAiMetric('budget', `parse_${extracted.code.toLowerCase()}`, startedAt);
        return aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
            message: extracted.message,
          },
          422
        );
      }

      extractedTableCount = extracted.tableCount;
      synthesisInput = [
        metadataPrompt,
        '',
        `[한글(${docFormat.toUpperCase()}) 문서 추출 원문]`,
        extracted.text,
      ].join('\n');
    }

    const {
      response: upstreamRes,
      usedModel,
      attemptedModels,
    } = await executeGeminiWithModelCascade({
      preferredModel: meetingModel,
      feature: 'budget',
      failoverChain: MEETING_GEMINI_FAILOVER_CHAIN,
      maxRounds: BUDGET_CASCADE_MAX_ROUNDS,
      roundBackoffMs: BUDGET_CASCADE_ROUND_BACKOFF_MS,
      perAttemptTimeoutMs: BUDGET_PER_ATTEMPT_TIMEOUT_MS,
      maxTotalMs: BUDGET_MAX_TOTAL_MS,
      invokeModel: (candidateModel, signal) =>
        callGeminiBudgetExtractor({
          apiKey,
          model: candidateModel,
          input: synthesisInput,
          signal,
        }),
    });

    if (!upstreamRes.ok) {
      const errJson = (await upstreamRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const isTransient =
        upstreamRes.status === 429 ||
        upstreamRes.status === 502 ||
        upstreamRes.status === 503 ||
        upstreamRes.status === 504;
      console.error(
        `[analyze-budget] Gemini HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('budget', `upstream_${upstreamRes.status}`, startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          retryable: isTransient,
          message: isTransient
            ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 약 10초 후 다시 시도해 주세요.'
            : '예산안 문서 AI 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.',
        },
        502
      );
    }

    const data = await upstreamRes.json();
    const cleanedJson = extractInteractionOutputText(data);
    if (!cleanedJson) {
      recordAiMetric('budget', 'empty_output', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: '문서에서 예산 항목을 추출하지 못했습니다.',
        },
        502
      );
    }

    const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
    const { draft, summary } = sanitizeExtractedBudget(parsed, {
      fiscalYear,
      departmentName,
    });

    if (draft.items.length === 0) {
      recordAiMetric('budget', 'no_items_found', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
          message:
            '문서에서 금액이 기재된 예산 항목을 찾지 못했습니다. 표가 포함된 예산안 문서인지 확인해 주세요.',
        },
        422
      );
    }

    recordAiMetric('budget', `ok_${docFormat}`, startedAt);
    return aiJsonResponse(corsOrigin, {
      ok: true,
      docFormat,
      usedModel,
      extractedTableCount,
      draft,
      summary,
    });
  } catch (err) {
    console.error('[analyze-budget] Unexpected error:', err);
    recordAiMetric('budget', 'exception', startedAt);
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: '예산안 문서 분석 중 오류가 발생했습니다. 다시 시도해 주세요.',
      },
      500
    );
  } finally {
    const cleanupJobs: Promise<void>[] = [];
    if (pendingBlobPath) {
      cleanupJobs.push(safeDeleteTempBlob(pendingBlobPath));
    }
    if (geminiTempFileName) {
      cleanupJobs.push(deleteGeminiTempFile(apiKey, geminiTempFileName));
    }
    if (cleanupJobs.length > 0) {
      await Promise.allSettled(cleanupJobs);
    }
  }
}
