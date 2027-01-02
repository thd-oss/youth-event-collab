import { metric } from '@vercel/functions';

declare const process: {
  env: Record<string, string | undefined>;
};

export const DEFAULT_SERVER_GEMINI_MODEL = 'gemini-helium';
export const SERVER_GEMINI_FAILOVER_CHAIN = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

export const GEMINI_INTERACTIONS_API_URL =
  'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_INTERACTIONS_API_REVISION = '2026-05-20';
export const GEMINI_TRANSCRIBE_MODEL = 'gemini-transcribe-1';
export const GEMINI_TRANSCRIBE_FAILOVER_MODELS = [
  'gemini-transcribe-1',
  'gemini-3.5-transcribe',
] as const;
export const DEFAULT_MEETING_GEMINI_MODEL = 'gemini-helium';
export const MEETING_GEMINI_FAILOVER_CHAIN = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

const SECOND_ROUND_STABLE_POOL = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

const LEGACY_TO_CURRENT_MODEL_MAP: Record<string, string> = {
  'gemini-4-helium': 'gemini-helium',
  'gemini-4.0-helium': 'gemini-helium',
  'gemini-4-argon': 'gemini-4-carbon',
  'gemini-flash-latest': 'gemini-helium',
  'gemini-flash-lite-latest': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash': 'gemini-helium',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-helium',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-1.5-flash': 'gemini-helium',
  'gemini-1.5-pro': 'gemini-helium',
  'gemini-2.5-pro': 'gemini-helium',
  'gemini-3-flash-preview': 'gemini-helium',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'gemini-3.5-flash': 'gemini-helium',
  'gemini-3.7-flash': 'gemini-helium',
  'gemini-3-pro-preview': 'gemini-helium',
  'gemini-3.1-pro-preview': 'gemini-helium',
};

export function supportsGemini4ThinkingConfig(modelId: string): boolean {
  const lower = modelId.replace(/^models\//, '').trim().toLowerCase();
  return lower === 'gemini-helium' || lower.startsWith('gemini-4-');
}

export function normalizeServerGeminiModel(raw?: string | null): string {
  const cleaned = (raw || '').replace(/^models\//, '').trim();
  if (!cleaned || !/^gemini-[a-z0-9.-]+$/i.test(cleaned)) {
    return DEFAULT_SERVER_GEMINI_MODEL;
  }
  const lower = cleaned.toLowerCase();
  return LEGACY_TO_CURRENT_MODEL_MAP[lower] || lower;
}

export type AiApiErrorCode =
  | 'SERVER_KEY_MISSING'
  | 'ACCESS_CODE_REQUIRED'
  | 'ACCESS_CODE_INVALID'
  | 'FORBIDDEN_ORIGIN'
  | 'INVALID_PAYLOAD'
  | 'PAYLOAD_TOO_LARGE'
  | 'UPSTREAM_ERROR';

const ALLOWED_EXACT_ORIGINS = new Set([
  'https://youth-event-collab.vercel.app',
  'https://youth-event-collab-thd-oss.vercel.app',
  'https://thd-oss.github.io',
  'http://localhost:4830',
  'http://127.0.0.1:4830',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function isTrustedOrigin(origin: string, requestHost: string | null): boolean {
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (requestHost && parsed.host === requestHost) return true;
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.startsWith('youth-event-collab-') &&
      parsed.hostname.endsWith('.vercel.app')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function checkOriginAllowed(request: Request): {
  allowed: boolean;
  corsOrigin: string | null;
} {
  const origin = request.headers.get('origin');
  const host =
    request.headers.get('x-forwarded-host') || request.headers.get('host');

  if (!origin) {
    const secFetchSite = request.headers.get('sec-fetch-site');
    if (secFetchSite === 'cross-site') {
      return { allowed: false, corsOrigin: null };
    }
    return { allowed: true, corsOrigin: null };
  }

  if (isTrustedOrigin(origin, host)) {
    return { allowed: true, corsOrigin: origin };
  }
  return { allowed: false, corsOrigin: null };
}

export function buildAiCorsHeaders(
  corsOrigin: string | null
): Record<string, string> {
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, X-App-Access-Code, Authorization',
    'Access-Control-Max-Age': '86400',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Vary'] = 'Origin';
  }
  return headers;
}

export function aiJsonResponse(
  corsOrigin: string | null,
  body: Record<string, unknown>,
  status = 200
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildAiCorsHeaders(corsOrigin),
    },
  });
}

export function aiOptionsResponse(request: Request): Response {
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
  return new Response(null, {
    status: 204,
    headers: buildAiCorsHeaders(corsOrigin),
  });
}

export function sanitizeSecret(raw?: string | null): string {
  return (raw || '').replace(/[\s"'`]/g, '').trim();
}

export function sanitizeAccessCode(raw?: string | null): string {
  return (raw || '').trim();
}

export function getServerGeminiConfig(): {
  apiKey: string;
  expectedCode: string;
  model: string;
  meetingModel: string;
} {
  const apiKey = sanitizeSecret(process.env.GEMINI_API_KEY);
  const expectedCode = sanitizeAccessCode(process.env.APP_ACCESS_CODE);
  const model = normalizeServerGeminiModel(process.env.GEMINI_MODEL);
  const rawMeetingModel = (process.env.GEMINI_MEETING_MODEL || '').trim();
  const meetingModel = rawMeetingModel
    ? normalizeServerGeminiModel(rawMeetingModel)
    : DEFAULT_MEETING_GEMINI_MODEL;

  return { apiKey, expectedCode, model, meetingModel };
}

export async function verifyAccessCodeConstantTime(
  expected: string,
  provided: string
): Promise<boolean> {
  const encoder = new TextEncoder();
  const [expectedBuf, providedBuf] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
  ]);
  const a = new Uint8Array(expectedBuf);
  const b = new Uint8Array(providedBuf);
  if (a.length !== b.length) return false;

  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function guardAiPostRequest(request: Request): Promise<
  | {
      ok: true;
      corsOrigin: string | null;
      apiKey: string;
      model: string;
      meetingModel: string;
    }
  | {
      ok: false;
      response: Response;
    }
> {
  const { allowed, corsOrigin } = checkOriginAllowed(request);
  if (!allowed) {
    return {
      ok: false,
      response: aiJsonResponse(
        null,
        {
          ok: false,
          code: 'FORBIDDEN_ORIGIN' satisfies AiApiErrorCode,
          message: '허용되지 않은 출처의 요청입니다.',
        },
        403
      ),
    };
  }

  const { apiKey, expectedCode, model, meetingModel } = getServerGeminiConfig();

  if (expectedCode) {
    const providedCode = sanitizeAccessCode(
      request.headers.get('x-app-access-code')
    );
    if (!providedCode) {
      return {
        ok: false,
        response: aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'ACCESS_CODE_REQUIRED' satisfies AiApiErrorCode,
            message: '부서 접근 코드(DJYOUTH...)를 입력해 주세요.',
          },
          401
        ),
      };
    }

    const matches = await verifyAccessCodeConstantTime(
      expectedCode,
      providedCode
    );
    if (!matches) {
      return {
        ok: false,
        response: aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'ACCESS_CODE_INVALID' satisfies AiApiErrorCode,
            message: '부서 접근 코드가 일치하지 않습니다. 다시 확인해 주세요.',
          },
          401
        ),
      };
    }
  }

  if (!apiKey) {
    console.error('[ai-gateway] GEMINI_API_KEY is not configured');
    return {
      ok: false,
      response: aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'SERVER_KEY_MISSING' satisfies AiApiErrorCode,
          message:
            '서버에 청년부 Gemini API 키가 아직 등록되지 않았습니다. 관리자에게 문의해 주세요.',
        },
        503
      ),
    };
  }

  return { ok: true, corsOrigin, apiKey, model, meetingModel };
}

function stripMarkdownCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

export function extractNonThoughtText(data: unknown): string {
  const typed = data as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const parts = typed?.candidates?.[0]?.content?.parts || [];
  const nonThoughtPart = [...parts]
    .reverse()
    .find((p) => !p.thought && typeof p.text === 'string' && p.text.trim());
  const raw = (nonThoughtPart?.text || parts?.[0]?.text || '').trim();
  return stripMarkdownCodeFences(raw);
}

/**
 * Gemini Interactions API (`v1beta/interactions`) 응답에서 최종 `model_output` 텍스트를 추출합니다.
 */
export function extractInteractionOutputText(data: unknown): string {
  const typed = data as {
    output_text?: unknown;
    steps?: Array<{
      type?: unknown;
      content?: Array<{ type?: unknown; text?: unknown }>;
    }>;
    outputs?: Array<{ type?: unknown; text?: unknown }>;
  };

  if (Array.isArray(typed?.steps) && typed.steps.length > 0) {
    const outputChunks: string[] = [];
    for (const step of typed.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) {
        continue;
      }
      for (const item of step.content) {
        if (
          (item?.type === 'text' || item?.type === undefined) &&
          typeof item?.text === 'string' &&
          item.text.trim()
        ) {
          outputChunks.push(item.text);
        }
      }
    }
    if (outputChunks.length > 0) {
      return stripMarkdownCodeFences(outputChunks.join('\n').trim());
    }
  }

  if (typeof typed?.output_text === 'string' && typed.output_text.trim()) {
    return stripMarkdownCodeFences(typed.output_text);
  }

  if (Array.isArray(typed?.outputs) && typed.outputs.length > 0) {
    const legacyChunks = typed.outputs
      .filter(
        (item) =>
          (item?.type === 'text' || item?.type === undefined) &&
          typeof item?.text === 'string' &&
          item.text.trim()
      )
      .map((item) => String(item.text));
    if (legacyChunks.length > 0) {
      return stripMarkdownCodeFences(legacyChunks.join('\n').trim());
    }
  }

  return '';
}

const RETRYABLE_UPSTREAM_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);
const PRIMARY_TRANSIENT_RETRY_BASE_MS = 500;
const PRIMARY_TRANSIENT_RETRY_JITTER_MS = 250;
const DEFAULT_ROUND_BACKOFF_MS = 3000;
const ROUND_BACKOFF_JITTER_MS = 500;
const DEFAULT_PER_ATTEMPT_TIMEOUT_MS = 25_000;
const DEFAULT_CASCADE_MAX_TOTAL_MS = 95_000;
const MIN_ATTEMPT_TIMEOUT_MS = 4_000;

async function invokeModelWithTimeout(
  invokeModel: (model: string, signal: AbortSignal) => Promise<Response>,
  model: string,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timerId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await invokeModel(model, controller.signal);
  } catch (err) {
    const isAbort =
      controller.signal.aborted ||
      (err instanceof Error &&
        (err.name === 'AbortError' || err.name === 'TimeoutError'));
    return new Response(
      JSON.stringify({
        error: {
          message: isAbort
            ? `Upstream model ${model} timed out after ${timeoutMs}ms`
            : err instanceof Error
              ? err.message
              : 'Upstream fetch failed',
        },
      }),
      {
        status: isAbort ? 504 : 502,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } finally {
    globalThis.clearTimeout(timerId);
  }
}

/**
 * 주력 모델 호출 시 일시 과부하(503/429/502/504 등) 또는 소켓 무응답 타임아웃이 발생하면
 * 기 업로드 리소스를 재사용한 채 독립 서빙 풀로 순차 자동 우회합니다.
 * `maxRounds >= 2`인 경우 1라운드 전원 일시 과부하 시 백오프 대기 후 안정 풀로 2라운드를 수행합니다.
 */
export async function executeGeminiWithModelCascade(params: {
  preferredModel: string;
  feature: 'receipt' | 'meeting' | 'budget' | 'assistant';
  failoverChain?: readonly string[];
  maxRounds?: number;
  roundBackoffMs?: number;
  perAttemptTimeoutMs?: number;
  maxTotalMs?: number;
  invokeModel: (model: string, signal: AbortSignal) => Promise<Response>;
}): Promise<{
  response: Response;
  usedModel: string;
  attemptedModels: string[];
}> {
  const normalizedPrimary = normalizeServerGeminiModel(params.preferredModel);
  const chain = params.failoverChain || SERVER_GEMINI_FAILOVER_CHAIN;
  const primaryCandidates = Array.from(new Set([normalizedPrimary, ...chain]));
  const totalRounds = Math.max(1, Math.min(2, params.maxRounds ?? 1));
  const roundBackoffMs = params.roundBackoffMs ?? DEFAULT_ROUND_BACKOFF_MS;
  const perAttemptTimeoutMs =
    params.perAttemptTimeoutMs ?? DEFAULT_PER_ATTEMPT_TIMEOUT_MS;
  const maxTotalMs = params.maxTotalMs ?? DEFAULT_CASCADE_MAX_TOTAL_MS;
  const cascadeDeadline = Date.now() + maxTotalMs;

  const attemptedModels: string[] = [];
  let lastResponse: Response | null = null;
  let lastModel = normalizedPrimary;

  for (let round = 0; round < totalRounds; round++) {
    const candidates: string[] =
      round === 0
        ? primaryCandidates
        : Array.from(
            new Set<string>([
              ...SECOND_ROUND_STABLE_POOL.filter((m) =>
                primaryCandidates.includes(m)
              ),
              ...primaryCandidates.slice(0, 2),
            ])
          );

    if (round > 0) {
      const remainingBeforeBackoff = cascadeDeadline - Date.now();
      if (remainingBeforeBackoff <= MIN_ATTEMPT_TIMEOUT_MS + roundBackoffMs) {
        break;
      }
      const waitMs =
        roundBackoffMs + Math.floor(Math.random() * ROUND_BACKOFF_JITTER_MS);
      console.warn(
        `[ai-gateway:${params.feature}] All round-1 pools saturated; backing off ${waitMs}ms before round ${round + 1}`
      );
      await new Promise((resolve) => globalThis.setTimeout(resolve, waitMs));
    }

    let hitNonRetryable = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const remainingMs = cascadeDeadline - Date.now();
      if (remainingMs < MIN_ATTEMPT_TIMEOUT_MS) {
        console.warn(
          `[ai-gateway:${params.feature}] Stopping cascade before ${candidates[idx]} due to overall timeout budget`
        );
        hitNonRetryable = true;
        break;
      }

      const candidateModel = candidates[idx];
      const effectiveTimeoutMs = Math.min(perAttemptTimeoutMs, remainingMs);
      attemptedModels.push(candidateModel);
      lastModel = candidateModel;

      let res = await invokeModelWithTimeout(
        params.invokeModel,
        candidateModel,
        effectiveTimeoutMs
      );
      if (res.ok) {
        return {
          response: res,
          usedModel: candidateModel,
          attemptedModels,
        };
      }

      // 단일 라운드 모드에서는 1순위 순간 스파이크에 1회 짧은 지터 재확인 (단, 타임아웃 504 제외)
      if (
        totalRounds === 1 &&
        round === 0 &&
        idx === 0 &&
        (res.status === 502 || res.status === 503)
      ) {
        const retryRemaining = cascadeDeadline - Date.now();
        if (retryRemaining > MIN_ATTEMPT_TIMEOUT_MS + 1000) {
          const delayMs =
            PRIMARY_TRANSIENT_RETRY_BASE_MS +
            Math.floor(Math.random() * PRIMARY_TRANSIENT_RETRY_JITTER_MS);
          await new Promise((resolve) => globalThis.setTimeout(resolve, delayMs));
          res = await invokeModelWithTimeout(
            params.invokeModel,
            candidateModel,
            Math.min(perAttemptTimeoutMs, cascadeDeadline - Date.now())
          );
          if (res.ok) {
            return {
              response: res,
              usedModel: candidateModel,
              attemptedModels,
            };
          }
        }
      }

      lastResponse = res;

      if (!RETRYABLE_UPSTREAM_STATUSES.has(res.status)) {
        hitNonRetryable = true;
        break;
      }

      if (idx < candidates.length - 1) {
        console.warn(
          `[ai-gateway:${params.feature}] ${candidateModel} returned HTTP ${res.status}; failing over to ${candidates[idx + 1]}`
        );
      }
    }

    if (hitNonRetryable) {
      break;
    }
  }

  return {
    response:
      lastResponse ||
      new Response(JSON.stringify({ error: { message: 'Cascade timed out' } }), {
        status: 504,
        headers: { 'Content-Type': 'application/json' },
      }),
    usedModel: lastModel,
    attemptedModels,
  };
}

export function recordAiMetric(
  feature: 'receipt' | 'meeting' | 'budget' | 'assistant',
  outcome: string,
  startedAt: number
): void {
  try {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    metric('youth_ai.op', 1, { feature, outcome });
    metric('youth_ai.duration_ms', durationMs, { feature, outcome });
  } catch {
    // non-Vercel runtime ignore
  }
}
