import {
  COMMON_EXPENSE_SUBCATEGORIES,
  DEFAULT_GEMINI_MODEL,
  GeminiModelOption,
  LedgerAccount,
  MokjangExpenseSubType,
  MokjangGroup,
  PaymentMethod,
} from '../types/finance';
import {
  resolveAiEndpoint,
  sanitizeAiAccessCode,
} from '../../utils/unifiedApiConfig';
import { resolveReceiptDisplayUrl } from './receiptImageLoader';

export interface ReceiptAiAnalysisResult {
  amount: number;
  date: string; // YYYY-MM-DD
  storeName: string;
  title: string;
  memo: string;
  category: string;
  subCategory: string;
  paymentMethod: PaymentMethod;
  account: LedgerAccount;
  mokjangId?: string;
  mokjangSubType?: MokjangExpenseSubType;
  summaryComment: string;
}

export type AccessCodeErrorReason =
  | 'ACCESS_CODE_REQUIRED'
  | 'ACCESS_CODE_INVALID';

export class ReceiptAccessCodeError extends Error {
  readonly reason: AccessCodeErrorReason;

  constructor(reason: AccessCodeErrorReason, message: string) {
    super(message);
    this.name = 'ReceiptAccessCodeError';
    this.reason = reason;
  }
}

export interface ServerAiStatusResult {
  available: boolean;
  configured: boolean;
  requiresCode: boolean;
  authorized: boolean;
  defaultModel?: string;
  message: string;
}

const ACCESS_CODE_HEADER = 'x-app-access-code';
const MAX_SAFE_BASE64_LENGTH = 900_000;
const RECOMPRESS_MAX_WIDTH_PX = 1200;
const RECOMPRESS_JPEG_QUALITY = 0.78;
const DEFAULT_FALLBACK_WIDTH_PX = 460;
const DEFAULT_FALLBACK_HEIGHT_PX = 550;

export const FALLBACK_GEMINI_MODELS: GeminiModelOption[] = [
  {
    id: DEFAULT_GEMINI_MODEL,
    displayName: 'Gemini 4 Helium (최신 4세대 고속·고지능 · 권장)',
  },
  {
    id: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen (4세대 고속 보조)',
  },
  {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash-Lite (초경량 초고속)',
  },
  {
    id: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon (4세대 심층·고성능)',
  },
];

function buildDirectThinkingConfig(
  modelId: string,
  preferred: 'minimal' | 'low'
): Record<string, unknown> {
  const lower = modelId.replace(/^models\//, '').trim().toLowerCase();
  if (lower === 'gemini-helium') {
    return { thinkingConfig: { thinkingLevel: preferred } };
  }
  if (lower.startsWith('gemini-4-')) {
    return { thinkingConfig: { thinkingLevel: 'low' } };
  }
  return {};
}

export function sanitizeGeminiApiKey(rawKey: string): string {
  return (rawKey || '').replace(/[\s"'`]/g, '').trim();
}

export { sanitizeAiAccessCode };

export async function verifyServerAccessCode(
  accessCode?: string
): Promise<ServerAiStatusResult> {
  const cleanCode = sanitizeAiAccessCode(accessCode);
  try {
    const headers: Record<string, string> = {};
    if (cleanCode) {
      headers[ACCESS_CODE_HEADER] = cleanCode;
    }

    const res = await fetch(resolveAiEndpoint('/api/ai/analyze-receipt'), {
      method: 'GET',
      headers,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        available: false,
        configured: false,
        requiresCode: false,
        authorized: false,
        message: '로컬 개발 환경입니다. 배포 환경(Vercel)에서 공용 AI가 작동합니다.',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      configured?: boolean;
      requiresCode?: boolean;
      authorized?: boolean;
      defaultModel?: string;
    };

    const configured = Boolean(data.configured);
    const requiresCode = Boolean(data.requiresCode);
    const authorized = Boolean(data.authorized);

    if (!configured) {
      return {
        available: true,
        configured: false,
        requiresCode,
        authorized,
        defaultModel: data.defaultModel,
        message: '서버에 GEMINI_API_KEY 환경변수가 아직 등록되지 않았습니다.',
      };
    }

    if (requiresCode && !authorized) {
      return {
        available: true,
        configured: true,
        requiresCode: true,
        authorized: false,
        defaultModel: data.defaultModel,
        message: cleanCode
          ? '부서 접근 코드가 일치하지 않습니다.'
          : '부서 접근 코드를 입력하면 바로 AI 기능이 활성화됩니다.',
      };
    }

    return {
      available: true,
      configured: true,
      requiresCode,
      authorized: true,
      defaultModel: data.defaultModel,
      message: '청년부 공용 AI(회의록·영수증)가 활성화되었습니다.',
    };
  } catch {
    return {
      available: false,
      configured: false,
      requiresCode: false,
      authorized: false,
      message: '서버 상태를 확인할 수 없습니다. 네트워크 연결을 확인해 주세요.',
    };
  }
}

function scoreModelPriority(modelId: string): number {
  if (modelId === DEFAULT_GEMINI_MODEL || modelId === 'gemini-helium') {
    return 600;
  }
  if (modelId === 'gemini-4-hydrogen') return 550;
  if (modelId === 'gemini-4-neon') return 530;
  if (modelId === 'gemini-3.5-flash-lite') return 510;
  if (modelId === 'gemini-3.1-flash-lite') return 490;

  let score = 0;
  if (modelId.includes('helium') || modelId.startsWith('gemini-4')) {
    score += 400;
  } else if (modelId.startsWith('gemini-3.8')) score += 320;
  else if (modelId.startsWith('gemini-3')) score += 280;

  if (modelId.includes('flash-lite')) score += 45;
  else if (modelId.includes('hydrogen')) score += 40;
  else if (modelId.includes('flash')) score += 35;

  if (!modelId.includes('preview')) score += 15;
  return score;
}

export async function fetchAvailableGeminiModels(apiKey: string): Promise<{
  ok: boolean;
  models: GeminiModelOption[];
  recommendedModelId?: string;
  message: string;
}> {
  const cleanKey = sanitizeGeminiApiKey(apiKey);
  if (!cleanKey) {
    return {
      ok: false,
      models: [],
      message: '먼저 Gemini API 키를 입력해 주세요.',
    };
  }

  try {
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100';
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { 'x-goog-api-key': cleanKey },
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const errMsg =
        errJson?.error?.message || `API 키 인증 실패 (HTTP ${res.status})`;
      return {
        ok: false,
        models: [],
        message: `모델 목록 조회 실패: ${errMsg}`,
      };
    }

    const data = await res.json();
    const rawModels: Array<{
      name?: string;
      displayName?: string;
      description?: string;
      supportedGenerationMethods?: string[];
    }> = Array.isArray(data?.models) ? data.models : [];

    const excludedKeywords = [
      'tts',
      'embedding',
      'imagen',
      'veo',
      'aqa',
      'audio',
      'robotics',
      'computer-use',
      'learnlm',
      'gemma',
      'nano',
      'image-generation',
      '-image',
      'bisheng',
    ];

    const filtered: GeminiModelOption[] = rawModels
      .filter((m) => {
        const name = m.name || '';
        const id = name.replace(/^models\//, '');
        if (!id.startsWith('gemini-')) return false;
        if (
          id.startsWith('gemini-1.') ||
          id.startsWith('gemini-2.0') ||
          id.startsWith('gemini-2.5')
        ) {
          return false;
        }
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) return false;
        const lowerId = id.toLowerCase();
        if (excludedKeywords.some((kw) => lowerId.includes(kw))) return false;
        return true;
      })
      .map((m) => {
        const id = (m.name || '').replace(/^models\//, '');
        return {
          id,
          displayName: m.displayName ? `${m.displayName} (${id})` : id,
          description: m.description,
        };
      })
      .sort((a, b) => scoreModelPriority(b.id) - scoreModelPriority(a.id));

    if (filtered.length === 0) {
      return {
        ok: false,
        models: [],
        message: 'generateContent를 지원하는 Gemini 모델을 찾지 못했습니다.',
      };
    }

    return {
      ok: true,
      models: filtered,
      recommendedModelId: filtered[0].id,
      message: `사용 가능한 모델 ${filtered.length}개를 불러왔습니다.`,
    };
  } catch (e) {
    return {
      ok: false,
      models: [],
      message: `네트워크 오류로 모델 목록을 불러오지 못했습니다 (${
        e instanceof Error ? e.message : '연결 실패'
      }).`,
    };
  }
}

export async function testGeminiConnection(
  apiKey: string,
  model: string
): Promise<{ ok: boolean; message: string; verifiedModel: string }> {
  const cleanKey = sanitizeGeminiApiKey(apiKey);
  const targetModel = (model || DEFAULT_GEMINI_MODEL)
    .replace(/^models\//, '')
    .trim();

  if (!cleanKey) {
    return {
      ok: false,
      verifiedModel: targetModel,
      message: 'API 키를 입력해 주세요.',
    };
  }

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:generateContent`;

    const thinkingGenConfig = buildDirectThinkingConfig(targetModel, 'minimal');
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: '연결 확인 테스트입니다. OK 라고만 답하세요.' }],
          },
        ],
        ...(Object.keys(thinkingGenConfig).length > 0
          ? { generationConfig: thinkingGenConfig }
          : {}),
      }),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const rawErrMsg = errJson?.error?.message || `HTTP ${res.status}`;
      return {
        ok: false,
        verifiedModel: targetModel,
        message: `[${targetModel}] 호출 실패: ${rawErrMsg}`,
      };
    }

    const data = await res.json();
    const hasCandidate =
      Array.isArray(data?.candidates) && data.candidates.length > 0;
    if (!hasCandidate) {
      return {
        ok: false,
        verifiedModel: targetModel,
        message: `[${targetModel}] 응답이 비어 있습니다. 다른 모델을 선택해 주세요.`,
      };
    }

    return {
      ok: true,
      verifiedModel: targetModel,
      message: `[${targetModel}] 모델 연결이 확인되었습니다.`,
    };
  } catch (e) {
    return {
      ok: false,
      verifiedModel: targetModel,
      message: `네트워크 오류로 연결을 확인할 수 없습니다 (${
        e instanceof Error ? e.message : '오류'
      }).`,
    };
  }
}

export async function analyzeReceiptWithGemini(params: {
  imageDataUrl: string;
  accessCode?: string;
  apiKey?: string;
  model?: string;
  expenseCategories: string[];
  mokjangs: MokjangGroup[];
  defaultYearMonth: string;
}): Promise<ReceiptAiAnalysisResult> {
  const {
    imageDataUrl,
    accessCode = '',
    apiKey = '',
    model = DEFAULT_GEMINI_MODEL,
    expenseCategories,
    mokjangs,
    defaultYearMonth,
  } = params;

  const { mimeType, base64Data } =
    await prepareSafeReceiptPayload(imageDataUrl);
  const cleanCode = sanitizeAiAccessCode(accessCode);
  const cleanLocalKey = sanitizeGeminiApiKey(apiKey);
  const targetModel = model.replace(/^models\//, '').trim();

  try {
    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cleanCode) {
      reqHeaders[ACCESS_CODE_HEADER] = cleanCode;
    }

    const proxyRes = await fetch(resolveAiEndpoint('/api/ai/analyze-receipt'), {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({
        mimeType,
        base64Data,
        expenseCategories,
        mokjangs: mokjangs.map((m) => ({
          id: m.id,
          name: m.name,
          leaderName: m.leaderName,
        })),
        defaultYearMonth,
      }),
    });

    const contentType = proxyRes.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (proxyRes.ok && isJson) {
      const payload = (await proxyRes.json()) as {
        ok?: boolean;
        result?: ReceiptAiAnalysisResult;
      };
      if (payload.ok && payload.result) {
        return payload.result;
      }
    }

    if (proxyRes.status === 401 && isJson) {
      const errData = (await proxyRes.json()) as {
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

    const canFallbackToLocalKey =
      cleanLocalKey &&
      (proxyRes.status === 404 || proxyRes.status === 503 || !isJson);

    if (!canFallbackToLocalKey) {
      if (isJson) {
        const errData = (await proxyRes.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(
          errData.message ||
            '영수증 AI 분석에 실패했습니다. 다시 시도하거나 직접 입력해 주세요.'
        );
      }
      throw new Error('AI 분석 서버에 연결할 수 없습니다.');
    }
  } catch (err) {
    if (err instanceof ReceiptAccessCodeError) {
      throw err;
    }
    if (!cleanLocalKey) {
      throw err instanceof Error
        ? err
        : new Error('영수증 AI 분석 중 오류가 발생했습니다.');
    }
  }

  return analyzeWithLocalApiKeyFallback({
    apiKey: cleanLocalKey,
    model: targetModel,
    mimeType,
    base64Data,
    expenseCategories,
    mokjangs,
    defaultYearMonth,
  });
}

async function prepareSafeReceiptPayload(
  imageDataUrl: string
): Promise<{ mimeType: string; base64Data: string }> {
  let effectiveDataUrl = imageDataUrl;
  if (!effectiveDataUrl.startsWith('data:')) {
    const resolvedUrl = await resolveReceiptDisplayUrl(effectiveDataUrl);
    if (!resolvedUrl) {
      throw new Error(
        '영수증 이미지를 불러올 수 없습니다. 구글 로그인 상태를 확인해 주세요.'
      );
    }
    const imgRes = await fetch(resolvedUrl);
    if (!imgRes.ok) {
      throw new Error(
        '영수증 이미지를 불러올 수 없습니다. 구글 로그인 상태를 확인해 주세요.'
      );
    }
    const imgBlob = await imgRes.blob();
    effectiveDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () =>
        reject(new Error('이미지 데이터 변환에 실패했습니다.'));
      reader.readAsDataURL(imgBlob);
    });
  }

  const commaIndex = effectiveDataUrl.indexOf(',');
  if (commaIndex === -1) {
    throw new Error('올바른 이미지 데이터 형식이 아닙니다.');
  }

  const header = effectiveDataUrl.slice(0, commaIndex);
  const rawBase64 = effectiveDataUrl.slice(commaIndex + 1);
  const mimeMatch = header.match(/data:(.*?);/);
  const detectedMime = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  if (
    detectedMime.includes('svg') ||
    rawBase64.length > MAX_SAFE_BASE64_LENGTH
  ) {
    const compressedDataUrl =
      await rasterizeAndCompressDataUrlToJpeg(effectiveDataUrl);
    return {
      mimeType: 'image/jpeg',
      base64Data: compressedDataUrl.split(',')[1] || '',
    };
  }

  return {
    mimeType: detectedMime,
    base64Data: rawBase64,
  };
}

async function analyzeWithLocalApiKeyFallback(params: {
  apiKey: string;
  model: string;
  mimeType: string;
  base64Data: string;
  expenseCategories: string[];
  mokjangs: MokjangGroup[];
  defaultYearMonth: string;
}): Promise<ReceiptAiAnalysisResult> {
  const {
    apiKey,
    model,
    mimeType,
    base64Data,
    expenseCategories,
    mokjangs,
    defaultYearMonth,
  } = params;

  const categoryListStr =
    expenseCategories.length > 0
      ? expenseCategories.join(', ')
      : '간식/다과비, 예배/양육비, 수련회/행사비, 심방/축하/조의, 주보/인쇄/비품, 기타운영비';

  const mokjangListStr =
    mokjangs.length > 0
      ? mokjangs.map((m) => `${m.id}:${m.name}(${m.leaderName})`).join(', ')
      : '없음';

  const systemPrompt = `당신은 한국 교회 청년부 회계 장부 자동 기장 AI 어시스턴트입니다.
첨부된 영수증 이미지를 읽고 JSON으로 반환하세요:
1. amount: 결제 합계 금액(원화 정수).
2. date: YYYY-MM-DD 형식(흐릿하면 '${defaultYearMonth}-15').
3. storeName: 가맹점명.
4. title: "가맹점명 (핵심 구매목적/품목 요약)".
5. memo: "품목명 단가원×수량개" 산출근거.
6. category: [${categoryListStr}] 중 하나.
7. subCategory: [${COMMON_EXPENSE_SUBCATEGORIES.join(', ')}] 중 하나.
8. paymentMethod: ['체크카드', '계좌이체', '현금', '개인선결제(청구)'] 중 하나.
9. account: ['general', 'retreat', 'mission'] 중 하나.
10. mokjangId: 명시된 목장(${mokjangListStr})이 있을 때만 id, 없으면 "".
11. mokjangSubType: 'visitation' 또는 'fellowship'.
12. summaryComment: 1줄 완료 요약.`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: systemPrompt },
            { inlineData: { mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: {
        ...buildDirectThinkingConfig(model, 'low'),
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    let errDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      errDetail = errJson?.error?.message || errDetail;
    } catch {
      // ignore
    }
    throw new Error(`[${model}] API 호출 실패 (${errDetail})`);
  }

  const data = await response.json();
  const parts: Array<{ text?: string; thought?: boolean }> =
    data?.candidates?.[0]?.content?.parts || [];
  const nonThoughtPart = [...parts]
    .reverse()
    .find((p) => !p.thought && typeof p.text === 'string' && p.text.trim());
  const rawText = (nonThoughtPart?.text || parts?.[0]?.text || '').trim();

  if (!rawText) {
    throw new Error('분석 결과를 받지 못했습니다.');
  }

  const cleanedJsonText = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleanedJsonText) as ReceiptAiAnalysisResult;

  const matchedCategory =
    expenseCategories.find((c) => c === parsed.category) ||
    expenseCategories.find(
      (c) =>
        c.includes(parsed.category) || parsed.category.includes(c.split('/')[0])
    ) ||
    expenseCategories[0] ||
    '간식/다과비';

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
    ? parsed.date
    : `${defaultYearMonth}-15`;

  return {
    amount: Math.max(0, Number(parsed.amount) || 0),
    date: validDate,
    storeName: parsed.storeName || '영수증 가맹점',
    title: parsed.title || parsed.storeName || '지출 내역',
    memo: parsed.memo || '',
    category: matchedCategory,
    subCategory: parsed.subCategory || '식비·간식/다과',
    paymentMethod: parsed.paymentMethod || '체크카드',
    account: parsed.account || 'general',
    mokjangId: parsed.mokjangId || undefined,
    mokjangSubType: parsed.mokjangSubType || undefined,
    summaryComment:
      parsed.summaryComment ||
      `${parsed.storeName || '영수증'} ${(Number(parsed.amount) || 0).toLocaleString('ko-KR')}원 자동 판독 완료`,
  };
}

function rasterizeAndCompressDataUrlToJpeg(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('영수증 이미지 변환 실패'));
    img.onload = () => {
      const natW = img.naturalWidth || DEFAULT_FALLBACK_WIDTH_PX;
      const natH = img.naturalHeight || DEFAULT_FALLBACK_HEIGHT_PX;
      const scale =
        natW > RECOMPRESS_MAX_WIDTH_PX ? RECOMPRESS_MAX_WIDTH_PX / natW : 1;
      const targetW = Math.max(1, Math.round(natW * scale));
      const targetH = Math.max(1, Math.round(natH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas 컨텍스트 오류'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', RECOMPRESS_JPEG_QUALITY));
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
    img.src = dataUrl;
  });
}
