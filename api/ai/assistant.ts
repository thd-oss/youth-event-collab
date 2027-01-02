import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  executeGeminiWithModelCascade,
  guardAiPostRequest,
  recordAiMetric,
  supportsGemini4ThinkingConfig,
} from '../_lib/aiCommon.js';

const MAX_CONTEXT_LENGTH = 120_000;
const MAX_MESSAGES_COUNT = 16;
const MAX_SINGLE_MESSAGE_LENGTH = 8_000;
const MAX_LABEL_LENGTH = 120;

interface AssistantMessageInput {
  role: 'user' | 'model';
  text: string;
}

interface AssistantRequestBody {
  workspaceName?: unknown;
  termName?: unknown;
  todayIso?: unknown;
  contextText?: unknown;
  messages?: unknown;
}

function sanitizeLabel(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, MAX_LABEL_LENGTH) || fallback;
}

function sanitizeTodayIso(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function sanitizeMessages(raw: unknown): AssistantMessageInput[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: AssistantMessageInput[] = [];
  for (const item of raw.slice(-MAX_MESSAGES_COUNT)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'model' ? 'model' : rec.role === 'user' ? 'user' : null;
    const text =
      typeof rec.text === 'string'
        ? rec.text.trim().slice(0, MAX_SINGLE_MESSAGE_LENGTH)
        : '';
    if (role && text) {
      cleaned.push({ role, text });
    }
  }
  return cleaned;
}

function buildSystemInstruction(params: {
  workspaceName: string;
  termName: string;
  todayIso: string;
  contextText: string;
}): string {
  return [
    `당신은 한국 교회 청년부(${params.workspaceName}${
      params.termName ? ` · ${params.termName}` : ''
    }) 임원단을 돕는 운영 AI 비서입니다.`,
    `기준일은 ${params.todayIso}입니다. "이번 주", "다음 주", "이번 달", "다음 달" 같은 상대 일정 질문은 반드시 이 기준일로 정확히 계산하세요.`,
    '',
    '답변 원칙:',
    '1. 아래 [협업 앱 데이터베이스]에 있는 사실(행사·날짜·장소·TF·업무·조직도·순번표·회의록·회칙)을 최우선 근거로 삼아 답하세요.',
    '2. 데이터에 없는 일정·인원·금액·시간·조항은 절대 추측하거나 지어내지 말고, "현재 협업 앱 데이터에 등록되어 있지 않습니다"라고 명확히 밝히세요.',
    '3. 광고문구, 카카오톡 공지, 주보 안내, 임원단 공유 메시지를 요청받으면 바로 복사·붙여넣기 가능한 깔끔한 한국어 평문으로 작성하세요. 과도한 마크다운 기호(`**`, `###` 등)를 남발하지 말고, 첫 줄에 간결한 제목을 쓰며, DB에 없는 세부 정보는 `[시간 입력]`, `[장소 입력]`처럼 사용자가 채울 플레이스홀더로 표시하세요.',
    '4. 정보 조회 답변은 핵심부터 간결하게 구조화해 답하고, 항목·인원·날짜가 여러 개면 줄바꿈 목록으로 보기 쉽게 정리하세요.',
    '5. 숨김 처리되거나 데이터에 포함되지 않은 조직도·개인정보·회계 원장 내용은 묻더라도 임의로 추정하지 마세요.',
    '6. 주일 준비, 특정 날짜의 당일 진행표/런시트 정리, 행사 체크리스트 또는 동시 작업 배분을 요청받은 경우에만 일반 한국어 답변 맨 마지막에 아래 형식의 코드블록 1개를 첨부하세요 (일반 질의·광고문구·회칙 질문에는 절대 붙이지 마세요):',
    '```runsheet-json',
    '{"dateIso":"YYYY-MM-DD","items":[{"slot":"before_worship","timeLabel":"13:00","title":"항목명","assigneeName":"담당자명 또는 빈문자열","note":"간단 메모"}]}',
    '```',
    '   - slot은 before_worship(예배 전), during_worship(예배·진행), after_worship(예배 후) 3종만 사용하세요.',
    '',
    `[협업 앱 데이터베이스 — 기준일: ${params.todayIso}]`,
    params.contextText || '(전달된 협업 데이터 없음)',
  ].join('\n');
}

function extractAssistantReplyText(data: unknown): string {
  const typed = data as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const parts = typed?.candidates?.[0]?.content?.parts || [];
  const textParts = parts
    .filter((p) => !p.thought && typeof p.text === 'string' && p.text.trim())
    .map((p) => p.text!.trim());
  return textParts.join('\n\n').trim();
}

async function callGeminiAssistant(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  messages: AssistantMessageInput[];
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
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: params.messages.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      })),
      generationConfig: {
        ...(supportsGemini4ThinkingConfig(params.model)
          ? { thinkingConfig: { thinkingLevel: 'low' } }
          : {}),
        temperature: 0.4,
        maxOutputTokens: 4096,
      },
    }),
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return aiOptionsResponse(request);
}

/**
 * POST /api/ai/assistant
 * 권한 검증된 협업 앱 데이터베이스 요약 컨텍스트를 기반으로 질의응답 및 광고·공지 문구를 생성합니다.
 */
export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const guard = await guardAiPostRequest(request);
  if ('response' in guard) {
    recordAiMetric('assistant', 'denied_or_unconfigured', startedAt);
    return guard.response;
  }

  const { corsOrigin, apiKey, model } = guard;

  let body: AssistantRequestBody;
  try {
    body = (await request.json()) as AssistantRequestBody;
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

  const rawContext = typeof body.contextText === 'string' ? body.contextText : '';
  if (rawContext.length > MAX_CONTEXT_LENGTH) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message:
          '공유된 협업 데이터가 너무 큽니다. 데이터 범위에서 녹취 원문 등을 제외하고 다시 질문해 주세요.',
      },
      413
    );
  }

  const messages = sanitizeMessages(body.messages);
  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '질문 내용을 입력해 주세요.',
      },
      400
    );
  }

  const workspaceName = sanitizeLabel(body.workspaceName, '등주교회 청년부');
  const termName = sanitizeLabel(body.termName, '');
  const todayIso = sanitizeTodayIso(body.todayIso);
  const systemInstruction = buildSystemInstruction({
    workspaceName,
    termName,
    todayIso,
    contextText: rawContext.trim(),
  });

  try {
    const {
      response: upstreamRes,
      usedModel,
      attemptedModels,
    } = await executeGeminiWithModelCascade({
      preferredModel: model,
      feature: 'assistant',
      perAttemptTimeoutMs: 30_000,
      maxTotalMs: 90_000,
      invokeModel: (candidateModel, signal) =>
        callGeminiAssistant({
          apiKey,
          model: candidateModel,
          systemInstruction,
          messages,
          signal,
        }),
    });

    if (!upstreamRes.ok) {
      const errJson = (await upstreamRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.error(
        `[ai-assistant] Gemini HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('assistant', `upstream_${upstreamRes.status}`, startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message:
            upstreamRes.status === 429 || upstreamRes.status === 503
              ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 약 10초 후 다시 시도해 주세요.'
              : 'AI 답변 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.',
        },
        502
      );
    }

    const data = await upstreamRes.json();
    const reply = extractAssistantReplyText(data);
    if (!reply) {
      recordAiMetric('assistant', 'empty_output', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: 'AI 답변이 비어 있습니다. 질문을 조금 더 구체적으로 입력해 주세요.',
        },
        502
      );
    }

    recordAiMetric('assistant', 'ok', startedAt);
    return aiJsonResponse(corsOrigin, {
      ok: true,
      reply,
      model: usedModel,
    });
  } catch (err) {
    console.error('[ai-assistant] unexpected error:', err);
    recordAiMetric('assistant', 'exception', startedAt);
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: 'AI 비서 호출 중 서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      },
      500
    );
  }
}
