import { metric } from '@vercel/functions';

declare const process: {
  env: Record<string, string | undefined>;
};

export const DEFAULT_SERVER_GEMINI_MODEL = 'gemini-flash-latest';
export const FALLBACK_STABLE_GEMINI_MODEL = 'gemini-2.5-flash';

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
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Access-Code',
    'Access-Control-Max-Age': '86400',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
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
} {
  const apiKey = sanitizeSecret(process.env.GEMINI_API_KEY);
  const expectedCode = sanitizeAccessCode(process.env.APP_ACCESS_CODE);
  const rawModel = (process.env.GEMINI_MODEL || '')
    .replace(/^models\//, '')
    .trim();
  const model = /^gemini-[a-z0-9.-]+$/i.test(rawModel)
    ? rawModel
    : DEFAULT_SERVER_GEMINI_MODEL;

  return { apiKey, expectedCode, model };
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

  const { apiKey, expectedCode, model } = getServerGeminiConfig();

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

  return { ok: true, corsOrigin, apiKey, model };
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
  return raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

export function recordAiMetric(
  feature: 'receipt' | 'meeting',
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
