import { BlobNotFoundError, del, get } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  executeGeminiWithModelCascade,
  extractNonThoughtText,
  guardAiPostRequest,
  recordAiMetric,
} from '../_lib/aiCommon.js';

/** 소용량 인라인 오디오 Base64 상한 (~2.7MB 원본 오디오, Vercel 4.5MB 요청 한도 이내) */
const MAX_INLINE_AUDIO_BASE64_LENGTH = 3_600_000;
/** 대용량 회의 녹음 파일 최대 허용 크기 (200 MB) */
const MAX_RESUMABLE_AUDIO_BYTES = 200 * 1024 * 1024;
/** 한 번의 회의록 생성에 결합 가능한 최대 녹음 파일 개수 */
const MAX_AUDIO_FILE_COUNT = 10;
/** 임시 오디오 비공개 스토리지 격리 경로 접두사 */
const TEMP_AUDIO_BLOB_PREFIX = 'temp-meeting-audio/';
/** 클라이언트 업로드 토큰 유효 시간 (15분) */
const CLIENT_TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_ROSTER_COUNT = 120;
const MAX_EVENT_COUNT = 60;
const MAX_TEXT_LENGTH = 120;
const MAX_BLOB_PATH_LENGTH = 260;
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

interface RawAudioItemInput {
  fileName?: unknown;
  mimeType?: unknown;
  audioBase64?: unknown;
  blobPathname?: unknown;
}

interface NormalizedAudioItem {
  fileName: string;
  mimeType: string;
  audioBase64: string;
  blobPathname: string;
}

interface MeetingMinutesRequestBody {
  action?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  fileSize?: unknown;
  audioBase64?: unknown;
  blobPathname?: unknown;
  audioItems?: unknown;
  scope?: unknown;
  termName?: unknown;
  eventTitle?: unknown;
  meetingDate?: unknown;
  rosterNames?: unknown;
  eventTitles?: unknown;
}

type GeminiContentPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { fileData: { mimeType: string; fileUri: string } };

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

function normalizeAudioMimeType(fileName: string, rawMime: string): string {
  const lowerMime = rawMime.trim().toLowerCase().split(';')[0].trim();
  const ext = (fileName.split('.').pop() || '').trim().toLowerCase();

  if (
    lowerMime === 'audio/x-m4a' ||
    lowerMime === 'audio/m4a' ||
    lowerMime === 'audio/mp4a-latm' ||
    lowerMime === 'audio/mp4' ||
    (lowerMime === 'video/mp4' && ext === 'm4a')
  ) {
    return 'audio/mp4';
  }
  if (
    lowerMime === 'audio/mp3' ||
    lowerMime === 'audio/x-mp3' ||
    lowerMime === 'audio/mpeg3' ||
    lowerMime === 'audio/mpeg'
  ) {
    return 'audio/mpeg';
  }
  if (
    lowerMime === 'audio/x-wav' ||
    lowerMime === 'audio/wave' ||
    lowerMime === 'audio/vnd.wave' ||
    lowerMime === 'audio/wav'
  ) {
    return 'audio/wav';
  }
  if (lowerMime === 'audio/x-aac' || lowerMime === 'audio/aac') {
    return 'audio/aac';
  }
  if (lowerMime === 'audio/x-flac' || lowerMime === 'audio/flac') {
    return 'audio/flac';
  }
  if (
    lowerMime === 'audio/opus' ||
    lowerMime === 'application/ogg' ||
    lowerMime === 'audio/ogg'
  ) {
    return 'audio/ogg';
  }
  if (lowerMime === 'audio/webm' || lowerMime === 'video/webm') {
    return 'audio/webm';
  }
  if (lowerMime === 'audio/amr') {
    return 'audio/amr';
  }
  if (lowerMime === 'audio/3gpp' || lowerMime === 'audio/3gpp2') {
    return lowerMime;
  }

  switch (ext) {
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'webm':
      return 'audio/webm';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'oga':
    case 'opus':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'amr':
      return 'audio/amr';
    case '3gp':
    case '3ga':
      return 'audio/3gpp';
    default:
      return lowerMime.startsWith('audio/') ? lowerMime : 'audio/mp4';
  }
}

function extractSafeAudioExtension(fileName: string, mimeType: string): string {
  const rawExt = (fileName.split('.').pop() || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (rawExt && rawExt.length <= 6) {
    return rawExt;
  }
  if (mimeType === 'audio/mpeg') return 'mp3';
  if (mimeType === 'audio/wav') return 'wav';
  if (mimeType === 'audio/webm') return 'webm';
  if (mimeType === 'audio/ogg') return 'ogg';
  if (mimeType === 'audio/flac') return 'flac';
  if (mimeType === 'audio/aac') return 'aac';
  return 'm4a';
}

function isValidTempAudioBlobPath(pathname: string): boolean {
  return (
    pathname.length > TEMP_AUDIO_BLOB_PREFIX.length &&
    pathname.length <= MAX_BLOB_PATH_LENGTH &&
    pathname.startsWith(TEMP_AUDIO_BLOB_PREFIX) &&
    !pathname.includes('..') &&
    !pathname.includes('\\')
  );
}

async function safeDeleteTempBlob(pathname: string): Promise<void> {
  if (!isValidTempAudioBlobPath(pathname)) return;
  try {
    await del(pathname);
  } catch {
    // ignore cleanup failure
  }
}

async function uploadBufferToGeminiFilesApi(params: {
  apiKey: string;
  audioBuffer: ArrayBuffer;
  mimeType: string;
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
        'X-Goog-Upload-Header-Content-Length': String(
          params.audioBuffer.byteLength
        ),
        'X-Goog-Upload-Header-Content-Type': params.mimeType,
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
      `Gemini Files 세션 생성 실패 (${startRes.status}): ${
        errJson?.error?.message || 'unknown'
      }`
    );
  }

  const uploadUrl =
    startRes.headers.get('X-Goog-Upload-URL') ||
    startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini Files 업로드 URL을 받지 못했습니다.');
  }

  const finalizeRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'Content-Type': params.mimeType,
    },
    body: params.audioBuffer,
  });

  const finalizeJson = (await finalizeRes.json().catch(() => ({}))) as {
    file?: { name?: string; uri?: string };
    error?: { message?: string };
  };

  if (!finalizeRes.ok || !finalizeJson?.file?.uri) {
    throw new Error(
      `Gemini Files 오디오 전달 실패 (${finalizeRes.status}): ${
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
  parts: GeminiContentPart[];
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
          parts: params.parts,
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: MEETING_MINUTES_JSON_SCHEMA,
      },
    }),
  });
}

function normalizeAudioItemsFromBody(
  body: MeetingMinutesRequestBody
): NormalizedAudioItem[] {
  if (Array.isArray(body.audioItems) && body.audioItems.length > 0) {
    return body.audioItems
      .filter((item): item is RawAudioItemInput =>
        Boolean(item && typeof item === 'object')
      )
      .map((item, idx) => {
        const fileName = sanitizeShortText(
          item.fileName,
          `meeting_audio_${idx + 1}.m4a`
        );
        const rawMime = sanitizeShortText(item.mimeType, 'audio/mp4');
        const mimeType = normalizeAudioMimeType(fileName, rawMime);
        const audioBase64 =
          typeof item.audioBase64 === 'string' ? item.audioBase64.trim() : '';
        const blobPathname =
          typeof item.blobPathname === 'string' ? item.blobPathname.trim() : '';
        return { fileName, mimeType, audioBase64, blobPathname };
      })
      .filter((item) => Boolean(item.audioBase64 || item.blobPathname));
  }

  const fileName = sanitizeShortText(body.fileName, 'meeting_audio.m4a');
  const rawMime = sanitizeShortText(body.mimeType, 'audio/mp4');
  const mimeType = normalizeAudioMimeType(fileName, rawMime);
  const audioBase64 =
    typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const blobPathname =
    typeof body.blobPathname === 'string' ? body.blobPathname.trim() : '';

  if (!audioBase64 && !blobPathname) {
    return [];
  }
  return [{ fileName, mimeType, audioBase64, blobPathname }];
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

  // Step A: 대용량 녹음 파일용 비공개 Vercel Blob 단기 업로드 토큰 발급 (브라우저 CORS 안전)
  if (action === 'init_upload') {
    const fileName = sanitizeShortText(body.fileName, 'meeting_audio.m4a');
    const rawMime = sanitizeShortText(body.mimeType, 'audio/mp4');
    const normalizedMimeType = normalizeAudioMimeType(fileName, rawMime);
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

    try {
      const ext = extractSafeAudioExtension(fileName, normalizedMimeType);
      const blobPathname = `${TEMP_AUDIO_BLOB_PREFIX}${Date.now()}-${globalThis.crypto.randomUUID()}.${ext}`;
      const clientToken = await generateClientTokenFromReadWriteToken({
        pathname: blobPathname,
        maximumSizeInBytes: MAX_RESUMABLE_AUDIO_BYTES,
        validUntil: Date.now() + CLIENT_TOKEN_TTL_MS,
        addRandomSuffix: true,
        allowOverwrite: false,
      });

      recordAiMetric('meeting', 'upload_init_ok', startedAt);
      return aiJsonResponse(corsOrigin, {
        ok: true,
        blobPathname,
        clientToken,
        normalizedMimeType,
      });
    } catch (err) {
      console.error('[meeting-minutes] Blob client token generation failed:', err);
      recordAiMetric('meeting', 'upload_init_failed', startedAt);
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

  // Step B: 단일 또는 다중(최대 10개) 오디오를 순서대로 결합해 통합 회의록 생성
  const audioItems = normalizeAudioItemsFromBody(body);

  if (audioItems.length === 0) {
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

  if (audioItems.length > MAX_AUDIO_FILE_COUNT) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message: `녹음 파일은 한 번에 최대 ${MAX_AUDIO_FILE_COUNT}개까지 통합 분석할 수 있습니다.`,
      },
      413
    );
  }

  let totalInlineBase64Length = 0;
  for (const item of audioItems) {
    if (item.blobPathname && !isValidTempAudioBlobPath(item.blobPathname)) {
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
          message: '허용되지 않은 임시 오디오 경로입니다.',
        },
        400
      );
    }
    if (item.audioBase64) {
      totalInlineBase64Length += item.audioBase64.length;
    }
  }

  if (totalInlineBase64Length > MAX_INLINE_AUDIO_BASE64_LENGTH) {
    return aiJsonResponse(
      corsOrigin,
      {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
        message: '오디오 합산 용량이 인라인 한도를 초과했습니다.',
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

  const multiFileGuidance =
    audioItems.length > 1
      ? `- 첨부 녹음 구성: 총 ${audioItems.length}개의 분할 녹음이 시간 순서대로 첨부되어 있습니다. 모든 파트의 내용을 빠짐없이 종합해 하나의 연속된 회의록으로 통합 정리하세요.`
      : '';

  const promptText = [
    '당신은 한국 교회 청년부 서기입니다. 첨부된 녹음 파일을 듣고 한국어 회의록을 JSON으로 구조화해 주세요.',
    `- 회의 구분: ${scopeLabel} / 회기: ${termName} / 일자: ${meetingDate}`,
    `- 청년부 리더 명단: ${rosterNames.join(', ') || '미지정'}`,
    `- 주요 행사 목록: ${eventTitles.join(', ') || '미지정'}`,
    multiFileGuidance,
  ]
    .filter(Boolean)
    .join('\n');

  const pendingBlobPaths = new Set(
    audioItems.map((item) => item.blobPathname).filter(Boolean)
  );
  const geminiTempFileNames: string[] = [];

  try {
    const geminiParts: GeminiContentPart[] = [{ text: promptText }];
    let totalUploadedBytes = 0;

    for (let idx = 0; idx < audioItems.length; idx++) {
      const item = audioItems[idx];
      if (audioItems.length > 1) {
        geminiParts.push({
          text: `[녹음 파트 ${idx + 1}/${audioItems.length}] 파일명: ${item.fileName}`,
        });
      }

      if (item.blobPathname) {
        let audioBuffer: ArrayBuffer;
        try {
          const blobResult = await get(item.blobPathname, {
            access: 'private',
            useCache: false,
          });
          if (!blobResult || blobResult.statusCode !== 200 || !blobResult.stream) {
            return aiJsonResponse(
              corsOrigin,
              {
                ok: false,
                code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
                message: `업로드된 녹음 파일(${item.fileName})을 찾지 못했습니다. 다시 시도해 주세요.`,
              },
              404
            );
          }
          audioBuffer = await new Response(blobResult.stream).arrayBuffer();
        } catch (err) {
          if (err instanceof BlobNotFoundError) {
            return aiJsonResponse(
              corsOrigin,
              {
                ok: false,
                code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
                message: `업로드된 녹음 파일(${item.fileName})이 만료되었거나 존재하지 않습니다.`,
              },
              404
            );
          }
          throw err;
        }

        // 읽은 즉시 비공개 Blob 삭제 (스토리지 누적 0B)
        await safeDeleteTempBlob(item.blobPathname);
        pendingBlobPaths.delete(item.blobPathname);

        totalUploadedBytes += audioBuffer.byteLength;
        if (totalUploadedBytes > MAX_RESUMABLE_AUDIO_BYTES) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'PAYLOAD_TOO_LARGE' satisfies AiApiErrorCode,
              message: '첨부된 녹음 파일의 합산 크기는 200MB 이하만 지원됩니다.',
            },
            413
          );
        }

        const uploadedGemini = await uploadBufferToGeminiFilesApi({
          apiKey,
          audioBuffer,
          mimeType: item.mimeType,
          displayName: item.fileName,
        });
        if (uploadedGemini.fileName) {
          geminiTempFileNames.push(uploadedGemini.fileName);
        }
        geminiParts.push({
          fileData: {
            mimeType: item.mimeType,
            fileUri: uploadedGemini.fileUri,
          },
        });
      } else {
        geminiParts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.audioBase64,
          },
        });
      }
    }

    if (geminiTempFileNames.length > 0) {
      await Promise.all(
        geminiTempFileNames.map((fn) => waitUntilGeminiFileActive(apiKey, fn))
      );
    }

    const {
      response: upstreamRes,
      usedModel,
      attemptedModels,
    } = await executeGeminiWithModelCascade({
      preferredModel: model,
      feature: 'meeting',
      invokeModel: (candidateModel) =>
        callGeminiMeetingMinutes({
          apiKey,
          model: candidateModel,
          parts: geminiParts,
        }),
    });

    if (!upstreamRes.ok) {
      const errJson = (await upstreamRes.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.error(
        `[meeting-minutes] Gemini HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
        errJson?.error?.message || 'unknown'
      );
      recordAiMetric('meeting', `upstream_${upstreamRes.status}`, startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          message:
            upstreamRes.status === 429 || upstreamRes.status === 503
              ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 약 10초 후 다시 시도해 주세요.'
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
    const cleanupJobs: Promise<void>[] = [];
    for (const remainingPath of pendingBlobPaths) {
      cleanupJobs.push(safeDeleteTempBlob(remainingPath));
    }
    for (const tempFileName of geminiTempFileNames) {
      cleanupJobs.push(deleteGeminiTempFile(apiKey, tempFileName));
    }
    if (cleanupJobs.length > 0) {
      await Promise.allSettled(cleanupJobs);
    }
  }
}
