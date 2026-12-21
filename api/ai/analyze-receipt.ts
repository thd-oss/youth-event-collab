import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  checkOriginAllowed,
  executeGeminiWithModelCascade,
  extractNonThoughtText,
  getServerGeminiConfig,
  guardAiPostRequest,
  recordAiMetric,
  sanitizeAccessCode,
  supportsGemini4ThinkingConfig,
  verifyAccessCodeConstantTime,
} from '../_lib/aiCommon.js';

const MAX_IMAGE_BASE64_LENGTH = 3_600_000;
const MAX_CATEGORY_COUNT = 60;
const MAX_MOKJANG_COUNT = 60;
const MAX_LABEL_LENGTH = 80;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ALLOWED_PAYMENT_METHODS = [
  '체크카드',
  '계좌이체',
  '현금',
  '개인선결제(청구)',
] as const;

const ALLOWED_ACCOUNTS = ['general', 'retreat', 'mission'] as const;

const COMMON_EXPENSE_SUBCATEGORIES = [
  '식비·간식/다과',
  '카페·음료',
  '심방·선물·꽃',
  '교재·도서·양육물품',
  '숙박·대관·차량',
  '강사비·사례비',
  '주보·인쇄·홍보물',
  '예배·음향·소모품',
  '선교·구제헌금',
  '기타잡비',
] as const;

interface MokjangBrief {
  id: string;
  name: string;
  leaderName: string;
}

interface AnalyzeReceiptRequestBody {
  mimeType?: unknown;
  base64Data?: unknown;
  expenseCategories?: unknown;
  mokjangs?: unknown;
  defaultYearMonth?: unknown;
}

function sanitizeCategoryList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, MAX_LABEL_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_CATEGORY_COUNT);
}

function sanitizeMokjangList(raw: unknown): MokjangBrief[] {
  if (!Array.isArray(raw)) return [];
  const result: MokjangBrief[] = [];
  for (const item of raw.slice(0, MAX_MOKJANG_COUNT)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 40) : '';
    const name =
      typeof rec.name === 'string'
        ? rec.name.trim().slice(0, MAX_LABEL_LENGTH)
        : '';
    const leaderName =
      typeof rec.leaderName === 'string'
        ? rec.leaderName.trim().slice(0, MAX_LABEL_LENGTH)
        : '';
    if (id && name) {
      result.push({ id, name, leaderName });
    }
  }
  return result;
}

function sanitizeYearMonth(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 7);
}

async function callGeminiReceiptVision(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  mimeType: string;
  base64Data: string;
  signal?: AbortSignal;
}): Promise<Response> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent`;

  return fetch(endpoint, {
    method: 'POST',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: params.systemPrompt },
            {
              inlineData: {
                mimeType: params.mimeType,
                data: params.base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        ...(supportsGemini4ThinkingConfig(params.model)
          ? { thinkingConfig: { thinkingLevel: 'low' } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            amount: { type: 'INTEGER' },
            date: { type: 'STRING' },
            storeName: { type: 'STRING' },
            title: { type: 'STRING' },
            memo: { type: 'STRING' },
            category: { type: 'STRING' },
            subCategory: { type: 'STRING' },
            paymentMethod: {
              type: 'STRING',
              enum: [...ALLOWED_PAYMENT_METHODS],
            },
            account: {
              type: 'STRING',
              enum: [...ALLOWED_ACCOUNTS],
            },
            mokjangId: { type: 'STRING' },
            mokjangSubType: {
              type: 'STRING',
              enum: ['visitation', 'fellowship'],
            },
            summaryComment: { type: 'STRING' },
          },
          required: [
            'amount',
            'date',
            'storeName',
            'title',
            'memo',
            'category',
            'paymentMethod',
            'account',
            'summaryComment',
          ],
        },
      },
    }),
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return aiOptionsResponse(request);
}

/**
 * GET /api/ai/analyze-receipt
 * 통합 AI 게이트웨이 상태 및 부서 접근 코드(`APP_ACCESS_CODE`) 유효성을 확인합니다.
 */
export async function GET(request: Request): Promise<Response> {
  const { allowed, corsOrigin } = checkOriginAllowed(request);
  if (!allowed) {
    return aiJsonResponse(
      null,
      {
        ok: false,
        code: 'FORBIDDEN_ORIGIN' satisfies AiApiErrorCode,
        message: '허용되지 않은 출처의 요청입니다.',
      },
      403
    );
  }

  const { apiKey, expectedCode, model } = getServerGeminiConfig();
  const providedCode = sanitizeAccessCode(
    request.headers.get('x-app-access-code')
  );

  let authorized = true;
  if (expectedCode) {
    authorized = providedCode
      ? await verifyAccessCodeConstantTime(expectedCode, providedCode)
      : false;
  }

  return aiJsonResponse(corsOrigin, {
    ok: true,
    configured: Boolean(apiKey),
    requiresCode: Boolean(expectedCode),
    authorized,
    defaultModel: model,
  });
}

/**
 * POST /api/ai/analyze-receipt
 * 부서 접근 코드를 검증한 뒤 서버의 청년부 GEMINI_API_KEY(`gemini-helium` 주력 + 자동 페일오버)로 영수증을 분석합니다.
 */
export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const guard = await guardAiPostRequest(request);
  if ('response' in guard) {
    recordAiMetric('receipt', 'denied_or_unconfigured', startedAt);
    return guard.response;
  }

  const { corsOrigin, apiKey, model } = guard;

  let body: AnalyzeReceiptRequestBody;
  try {
    body = (await request.json()) as AnalyzeReceiptRequestBody;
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

  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
  const base64Data =
    typeof body.base64Data === 'string' ? body.base64Data.trim() : '';

  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !base64Data) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '지원되는 영수증 이미지(JPG/PNG/WEBP)가 아닙니다.',
      },
      400
    );
  }

  if (base64Data.length > MAX_IMAGE_BASE64_LENGTH) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message: '영수증 이미지 용량이 너무 큽니다. 다시 선택해 주세요.',
      },
      413
    );
  }

  const expenseCategories = sanitizeCategoryList(body.expenseCategories);
  const mokjangs = sanitizeMokjangList(body.mokjangs);
  const defaultYearMonth = sanitizeYearMonth(body.defaultYearMonth);

  const categoryListStr =
    expenseCategories.length > 0
      ? expenseCategories.join(', ')
      : '간식/다과비, 예배/양육비, 수련회/행사비, 심방/축하/조의, 주보/인쇄/비품, 기타운영비';

  const mokjangListStr =
    mokjangs.length > 0
      ? mokjangs
          .map((m) =>
            m.leaderName ? `${m.id}:${m.name}(${m.leaderName})` : `${m.id}:${m.name}`
          )
          .join(', ')
      : '없음';

  const systemPrompt = `당신은 한국 교회 청년부 회계 장부 자동 기장 AI 어시스턴트입니다.
첨부된 영수증(매출전표, 현금영수증, 모바일 영수증, 이체내역 등) 이미지를 정밀하게 읽고 다음 규칙에 따라 JSON을 반환하세요:

1. amount: 최종 결제 합계 금액(숫자만, 원화 기준 정수).
2. date: 영수증에 찍힌 거래일자(YYYY-MM-DD 형식). 만약 연도나 일자가 흐릿하면 '${defaultYearMonth}-15'와 같이 '${defaultYearMonth}' 기준 날짜로 보정하세요.
3. storeName: 영수증 상의 가맹점명(상호명).
4. title: 회계 장부 '적요' 칸에 들어갈 깔끔한 제목. 형식: "가맹점명 (핵심 구매목적/품목 요약)" (예: "김밥천국 역삼본점 (주일 소그룹 간식)", "교보문고 강남점 (리더 양육 도서)").
5. memo: 회계 감사 및 결산 보고서용 '상세 산출근거 메모'. 영수증에 적힌 품목명, 단가, 수량을 파악하여 "품목명 단가원×수량개" 형태로 한눈에 보이게 작성하세요 (예: "야채김밥 3,500원×20줄", "아메리카노 4,500원×6잔"). 세부 품목이 안 보이면 총액 기준으로 작성하세요.
6. category: 반드시 다음 1차 관/항(사역 목적) 목록 중에서 가장 적합한 하나를 골라 정확히 동일한 문자열로 반환하세요: [${categoryListStr}].
7. subCategory: 지출 성질/품목(2차 세목)을 다음 목록 중에서 가장 알맞은 하나로 반환하세요: [${COMMON_EXPENSE_SUBCATEGORIES.join(', ')}].
8. paymentMethod: 영수증 결제수단을 판별하여 ['체크카드', '계좌이체', '현금', '개인선결제(청구)'] 중 하나로 반환하세요. 카드 전표면 '체크카드'를 기본으로 선택하세요.
9. account: 일반 운영/간식/심방/예배/비품이면 'general', 수련회/캠프/행사 관련이면 'retreat', 선교/목적헌금 관련이면 'mission'으로 반환하세요.
10. mokjangId: 영수증 메모나 품목에 특정 목장(${mokjangListStr})이 명시되어 있을 때만 해당 목장 id(예: 'mj-1')를 반환하고, 없으면 빈 문자열("")로 반환하세요.
11. mokjangSubType: 심방/선물/병문안/축하 성격이면 'visitation', 식사/다과/카페/모임 성격이면 'fellowship'으로 반환하세요.
12. summaryComment: 사용자에게 보여줄 1줄 완료 브리핑 (예: "김밥천국 70,000원 · 품목 산출근거 추출 완료").`;

  try {
    const {
      response: upstreamRes,
      usedModel,
      attemptedModels,
    } = await executeGeminiWithModelCascade({
      preferredModel: model,
      feature: 'receipt',
      perAttemptTimeoutMs: 20_000,
      maxTotalMs: 75_000,
      invokeModel: (candidateModel, signal) =>
        callGeminiReceiptVision({
          apiKey,
          model: candidateModel,
          systemPrompt,
          mimeType,
          base64Data,
          signal,
        }),
    });

    if (!upstreamRes.ok) {
      const errJson = (await upstreamRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.error(
        `[analyze-receipt] Gemini HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('receipt', `upstream_${upstreamRes.status}`, startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message:
            upstreamRes.status === 429 || upstreamRes.status === 503
              ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 약 10초 후 다시 시도해 주세요.'
              : '영수증 AI 분석에 실패했습니다. 잠시 후 다시 시도하거나 직접 입력해 주세요.',
        },
        502
      );
    }

    const data = await upstreamRes.json();
    const cleanedJsonText = extractNonThoughtText(data);
    if (!cleanedJsonText) {
      recordAiMetric('receipt', 'empty_output', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: '영수증 글자를 읽지 못했습니다. 사진이 선명한지 확인해 주세요.',
        },
        502
      );
    }

    const parsed = JSON.parse(cleanedJsonText) as Record<string, unknown>;
    const validCategories =
      expenseCategories.length > 0
        ? expenseCategories
        : [
            '간식/다과비',
            '예배/양육비',
            '수련회/행사비',
            '심방/축하/조의',
            '주보/인쇄/비품',
            '기타운영비',
          ];

    const parsedCat =
      typeof parsed.category === 'string' ? parsed.category.trim() : '';
    const matchedCategory =
      validCategories.find((c) => c === parsedCat) ||
      (parsedCat
        ? validCategories.find(
            (c) =>
              c.includes(parsedCat) || parsedCat.includes(c.split('/')[0])
          )
        : undefined) ||
      validCategories[0];

    const validMokjangIds = new Set(mokjangs.map((m) => m.id));
    const matchedMokjangId =
      typeof parsed.mokjangId === 'string' &&
      validMokjangIds.has(parsed.mokjangId)
        ? parsed.mokjangId
        : undefined;

    const paymentMethod = ALLOWED_PAYMENT_METHODS.includes(
      parsed.paymentMethod as (typeof ALLOWED_PAYMENT_METHODS)[number]
    )
      ? parsed.paymentMethod
      : '체크카드';

    const account = ALLOWED_ACCOUNTS.includes(
      parsed.account as (typeof ALLOWED_ACCOUNTS)[number]
    )
      ? parsed.account
      : 'general';

    const storeName =
      typeof parsed.storeName === 'string' && parsed.storeName.trim()
        ? parsed.storeName.trim()
        : '영수증 사용처';

    const result = {
      amount: Math.max(0, Math.round(Number(parsed.amount) || 0)),
      date:
        typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
          ? parsed.date
          : `${defaultYearMonth}-15`,
      storeName,
      title:
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim()
          : storeName,
      memo: typeof parsed.memo === 'string' ? parsed.memo.trim() : '',
      category: matchedCategory,
      subCategory:
        typeof parsed.subCategory === 'string' && parsed.subCategory.trim()
          ? parsed.subCategory.trim()
          : '식비·간식/다과',
      paymentMethod,
      account,
      mokjangId: matchedMokjangId,
      mokjangSubType:
        parsed.mokjangSubType === 'visitation' ? 'visitation' : 'fellowship',
      summaryComment:
        typeof parsed.summaryComment === 'string' && parsed.summaryComment.trim()
          ? parsed.summaryComment.trim()
          : `${storeName} 영수증 분석 완료`,
    };

    recordAiMetric('receipt', 'ok', startedAt);
    return aiJsonResponse(corsOrigin, {
      ok: true,
      usedModel,
      result,
    });
  } catch (err) {
    console.error('[analyze-receipt] Unexpected error:', err);
    recordAiMetric('receipt', 'exception', startedAt);
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: '영수증 분석 처리 중 오류가 발생했습니다. 다시 시도해 주세요.',
      },
      500
    );
  }
}
