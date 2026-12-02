import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  extractNonThoughtText,
  FALLBACK_STABLE_GEMINI_MODEL,
  guardAiPostRequest,
  recordAiMetric,
} from '../_lib/aiCommon.js';

/** 소용량 인라인 오디오 Base64 상한 (~2.7MB 원본 오디오, Vercel 4.5MB 요청 한도 이내) */
const MAX_INLINE_AUDIO_BASE64_LENGTH = 3_600_000;
/** 대용량 회의 녹음 파일 최대 허용 크기 (200 MB) */
const MAX_RESUMABLE_AUDIO_BYTES = 200 * 1024 * 1024;
const MAX_ROSTER_COUNT = 120;
const MAX_EVENT_COUNT = 60;
const MAX_TEXT_LENGTH = 120;
const FILE_POLL_DELAY_MS = 1500;
const FILE_POLL_MAX_ATTEMPTS = 24;

const MEETING_MINUTES_JSON_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    summary: { type: 'STRING' },
    agendaItems: { type: 'ARRAY', items: { type: 'STRING' } },
    decisions: { type: 'ARRAY', items: { type: 'STRING' } },
    body: { type: 'STRING' },
    attendeeNames: { type: 'ARRAY', items: { type: 'STRING' } },
    actionItems: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          text: { type: 'STRING' },
          ownerNameHint: { type: 'STRING' },
          dueDate: { type: 'STRING' },
        },
        required: ['text'],
      },
    },
  },
  required: [
    'title',
    'summary',
    'agendaItems',
    'decisions',
    'body',
    'attendeeNames',
    'actionItems',
  ],
};

interface MeetingMinutesRequestBody {
  action?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  fileSize?: unknown;
  audioBase64?: unknown;
  uploadedFileName?: unknown;
  uploadedFileUri?: unknown;
  scope?: unknown;
  termName?: unknown;
  eventTitle?: unknown;
  meetingDate?: unknown;
  rosterNames?: unknown;
  eventTitles?: unknown;
}

function sanitizeStringArray(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, MAX_TEXT_LENGTH))
    .filter(Boolean)
    .slice(0, limit);
}

function sanitizeShortText(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, MAX_TEXT_LENGTH);
  return trimmed || fallback;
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
      throw new Error('Gemini 서버에서 오디오 파일 처리에 실패했습니다.');
    }
    await new Promise((resolve) => globalThis.setTimeout(resolve, FILE_POLL_DELAY_MS));
  }
}

async function deleteGeminiTempFile(
  apiKey: string,
  fileName: string
): Promise<void> {
  if (!fileName || !fileName.startsWith('files/')) return;
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
      {
        method: 'DELETE',
        headers: { 'x-goog-api-key': apiKey },
      }
    );
  } catch {
    // ignore cleanup failure
  }
}

async function callGeminiMeetingMinutes(params: {
  apiKey: string;
  model: string;
  promptText: string;
  audioPart:
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { mimeType: string; fileUri: string } };
}): Promise<Response> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent`;

  return fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [{ text: params.promptText }, params.audioPart],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema: MEETING_MINUTES_JSON_SCHEMA,
      },
    }),
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return aiOptionsResponse(request);
}

/**
 * POST /api/ai/meeting-minutes
 * 1) action === 'init_upload': 대용량 오디오용 일회성 Resumable Upload 세션 URL 발급 (API 키 노출 없음)
 * 2) action === 'generate': 인라인 오디오 또는 업로드된 fileUri로 한국어 회의록 JSON 구조화 생성
 */
export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const guard = await guardAiPostRequest(request);
  if ('response' in guard) {
    recordAiMetric('meeting', 'denied_or_unconfigured', startedAt);
    return guard.response;
  }

  const { corsOrigin, apiKey, model } = guard;

  let body: MeetingMinutesRequestBody;
  try {
    body = (await request.json()) as MeetingMinutesRequestBody;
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
    typeof body.action === 'string' ? body.action.trim() : 'generate';

  // Step A: 대용량 녹음 파일용 일회성 Resumable Upload URL 발급
  if (action === 'init_upload') {
    const fileName = sanitizeShortText(body.fileName, 'meeting_audio.m4a');
    const mimeType = sanitizeShortText(body.mimeType, 'audio/mp4');
    const fileSize = Math.max(0, Math.round(Number(body.fileSize) || 0));

    if (fileSize <= 0 || fileSize > MAX_RESUMABLE_AUDIO_BYTES) {
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
          message: '오디오 파일 크기는 200MB 이하만 지원됩니다.',
        },
        413
      );
    }

    const startHeaders: Record<string, string> = {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(fileSize),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    };
    const clientOrigin = request.headers.get('origin');
    if (clientOrigin) {
      startHeaders['Origin'] = clientOrigin;
    }

    const startRes = await fetch(
      'https://generativelanguage.googleapis.com/upload/v1beta/files',
      {
        method: 'POST',
        headers: startHeaders,
        body: JSON.stringify({
          file: { display_name: fileName },
        }),
      }
    );

    if (!startRes.ok) {
      const errJson = (await startRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.error(
        `[meeting-minutes] Files API init failed (${startRes.status}):`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('meeting', 'upload_init_failed', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: '대용량 오디오 업로드 세션을 준비하지 못했습니다.',
        },
        502
      );
    }

    const uploadUrl =
      startRes.headers.get('X-Goog-Upload-URL') ||
      startRes.headers.get('x-goog-upload-url');

    if (!uploadUrl) {
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: '업로드 세션 URL을 받지 못했습니다.',
        },
        502
      );
    }

    recordAiMetric('meeting', 'upload_init_ok', startedAt);
    return aiJsonResponse(corsOrigin, {
      ok: true,
      uploadUrl,
    });
  }

  // Step B: 인라인 오디오 또는 업로드된 fileUri로 회의록 구조화 생성
  const mimeType = sanitizeShortText(body.mimeType, 'audio/mp4');
  const audioBase64 =
    typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const uploadedFileName = sanitizeShortText(body.uploadedFileName, '');
  const uploadedFileUri =
    typeof body.uploadedFileUri === 'string' ? body.uploadedFileUri.trim() : '';

  if (!audioBase64 && !uploadedFileUri) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
        message: '분석할 오디오 데이터가 없습니다.',
      },
      400
    );
  }

  if (audioBase64 && audioBase64.length > MAX_INLINE_AUDIO_BASE64_LENGTH) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message: '오디오 용량이 인라인 한도를 초과했습니다.',
      },
      413
    );
  }

  const scope = body.scope === 'EVENT_TF' ? 'EVENT_TF' : 'MONTHLY';
  const termName = sanitizeShortText(body.termName, '청년부');
  const eventTitle = sanitizeShortText(body.eventTitle, '청년부 행사');
  const meetingDate = sanitizeShortText(
    body.meetingDate,
    new Date().toISOString().slice(0, 10)
  );
  const rosterNames = sanitizeStringArray(body.rosterNames, MAX_ROSTER_COUNT);
  const eventTitles = sanitizeStringArray(body.eventTitles, MAX_EVENT_COUNT);

  const scopeLabel =
    scope === 'EVENT_TF'
      ? `행사 TF 내부 회의 (${eventTitle})`
      : '청년부 전체 월례회';

  const promptText = [
    '당신은 한국 교회 청년부 서기입니다. 첨부된 녹음 파일을 듣고 한국어 회의록을 JSON으로 구조화해 주세요.',
    `- 회의 구분: ${scopeLabel} / 회기: ${termName} / 일자: ${meetingDate}`,
    `- 청년부 리더 명단: ${rosterNames.join(', ') || '미지정'}`,
    `- 주요 행사 목록: ${eventTitles.join(', ') || '미지정'}`,
  ].join('\n');

  try {
    if (uploadedFileName) {
      await waitUntilGeminiFileActive(apiKey, uploadedFileName);
    }

    const audioPart = uploadedFileUri
      ? { fileData: { mimeType, fileUri: uploadedFileUri } }
      : { inlineData: { mimeType, data: audioBase64 } };

    let usedModel = model;
    let upstreamRes = await callGeminiMeetingMinutes({
      apiKey,
      model: usedModel,
      promptText,
      audioPart,
    });

    if (
      upstreamRes.status === 404 &&
      usedModel !== FALLBACK_STABLE_GEMINI_MODEL
    ) {
      usedModel = FALLBACK_STABLE_GEMINI_MODEL;
      upstreamRes = await callGeminiMeetingMinutes({
        apiKey,
        model: usedModel,
        promptText,
        audioPart,
      });
    }

    if (!upstreamRes.ok) {
      const errJson = (await upstreamRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.error(
        `[meeting-minutes] Gemini HTTP ${upstreamRes.status}:`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('meeting', `upstream_${upstreamRes.status}`, startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message:
            upstreamRes.status === 429
              ? 'AI 요청이 일시적으로 많습니다. 잠시 후 다시 시도해 주세요.'
              : '녹음 회의록 AI 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.',
        },
        502
      );
    }

    const data = await upstreamRes.json();
    const cleanedJson = extractNonThoughtText(data);
    if (!cleanedJson) {
      recordAiMetric('meeting', 'empty_output', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message: '녹음 파일에서 회의 내용을 추출하지 못했습니다.',
        },
        502
      );
    }

    const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
    const draft = {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      agendaItems: Array.isArray(parsed.agendaItems) ? parsed.agendaItems : [],
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
      body: typeof parsed.body === 'string' ? parsed.body : '',
      attendeeNames: Array.isArray(parsed.attendeeNames)
        ? parsed.attendeeNames
        : [],
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
    };

    recordAiMetric('meeting', 'ok', startedAt);
    return aiJsonResponse(corsOrigin, {
      ok: true,
      usedModel,
      draft,
    });
  } catch (err) {
    console.error('[meeting-minutes] Unexpected error:', err);
    recordAiMetric('meeting', 'exception', startedAt);
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: '회의록 AI 생성 중 오류가 발생했습니다. 다시 시도해 주세요.',
      },
      500
    );
  } finally {
    if (uploadedFileName) {
      await deleteGeminiTempFile(apiKey, uploadedFileName);
    }
  }
}
