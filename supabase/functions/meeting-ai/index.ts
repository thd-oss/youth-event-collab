// Supabase Edge Function: meeting-ai
// Converts uploaded church meeting audio recordings (Monthly Meeting / TF Meeting)
// into structured Korean meeting minutes using Gemini 4 Hydrogen (`gemini-4-hydrogen`),
// Gemini Files API (`upload/v1beta/files`), and Interactions API Structured Output.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_UPLOAD_URL = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
const GEMINI_FILES_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';

const MEETING_MINUTES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: '회의록 제목 (예: 2026년 11월 월례회 회의록 또는 행사명 1차 TF 회의록)',
    },
    summary: {
      type: 'string',
      description: '회의 핵심 결론을 2~3문장으로 압축한 요약',
    },
    agendaItems: {
      type: 'array',
      items: { type: 'string' },
      description: '논의된 주요 안건 목록 (3~8개)',
    },
    decisions: {
      type: 'array',
      items: { type: 'string' },
      description: '확정된 결정사항 목록 (예산, 일정, 담당 확정 등)',
    },
    body: {
      type: 'string',
      description: '안건별 상세 논의 내용과 피드백을 정리한 한국어 마크다운 본문',
    },
    attendeeNames: {
      type: 'array',
      items: { type: 'string' },
      description: '음성에서 확인된 참석 리더 이름 목록 (제공된 명단 기준으로 정확히 표기)',
    },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '실행할 후속 할 일 내용' },
          ownerNameHint: {
            type: 'string',
            description: '담당자 이름 또는 직책 (언급된 경우)',
          },
          dueDate: {
            type: 'string',
            description: '언급된 마감일 (YYYY-MM-DD 형식, 없으면 빈 문자열)',
          },
        },
        required: ['text'],
      },
      description: '회의에서 도출된 구체적 실행 할 일(액션아이템) 목록',
    },
  },
  required: ['title', 'summary', 'agendaItems', 'decisions', 'body', 'attendeeNames', 'actionItems'],
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function getGoogleDriveAccessToken(): Promise<string> {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET');
  const refreshToken = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN');
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Google Drive 허브 시크릿이 설정되지 않았습니다.');
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(`Google Drive 토큰 갱신 실패: ${data.error_description || resp.status}`);
  }
  return data.access_token as string;
}

async function uploadBytesToGeminiFiles(params: {
  geminiApiKey: string;
  audioBytes: Uint8Array;
  mimeType: string;
  displayName: string;
}): Promise<{ uri: string; name: string; mimeType: string }> {
  const initResp = await fetch(GEMINI_UPLOAD_URL, {
    method: 'POST',
    headers: {
      'x-goog-api-key': params.geminiApiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(params.audioBytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': params.mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      file: { display_name: params.displayName },
    }),
  });

  const uploadUrl = initResp.headers.get('x-goog-upload-url');
  if (!initResp.ok || !uploadUrl) {
    const errText = await initResp.text().catch(() => '');
    throw new Error(`Gemini 파일 업로드 세션 생성 실패: ${errText || initResp.status}`);
  }

  const uploadResp = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(params.audioBytes.byteLength),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: params.audioBytes,
  });

  const uploaded = await uploadResp.json().catch(() => ({}));
  const fileObj = uploaded.file || uploaded;
  if (!uploadResp.ok || !fileObj?.uri || !fileObj?.name) {
    throw new Error(
      `Gemini 오디오 파일 업로드 실패: ${uploaded.error?.message || uploadResp.status}`
    );
  }

  // 오디오 파일 처리 완료(ACTIVE) 대기
  let state = fileObj.state;
  for (let i = 0; i < 20 && state === 'PROCESSING'; i += 1) {
    await new Promise((r) => setTimeout(r, 1500));
    const pollResp = await fetch(`${GEMINI_FILES_BASE}/${fileObj.name}`, {
      headers: { 'x-goog-api-key': params.geminiApiKey },
    });
    const pollData = await pollResp.json().catch(() => ({}));
    state = pollData.state || pollData.file?.state;
    if (state === 'FAILED') {
      throw new Error('Gemini 서버에서 오디오 파일 처리에 실패했습니다.');
    }
  }

  return {
    uri: fileObj.uri as string,
    name: fileObj.name as string,
    mimeType: (fileObj.mimeType || params.mimeType) as string,
  };
}

function extractInteractionText(interactionJson: any): string {
  if (typeof interactionJson?.output_text === 'string' && interactionJson.output_text.trim()) {
    return interactionJson.output_text;
  }
  if (Array.isArray(interactionJson?.steps)) {
    const texts: string[] = [];
    for (const step of interactionJson.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            texts.push(part.text);
          }
        }
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  if (Array.isArray(interactionJson?.outputs)) {
    const texts = interactionJson.outputs
      .filter((o: any) => o?.type === 'text' && typeof o.text === 'string')
      .map((o: any) => o.text);
    if (texts.length > 0) return texts.join('\n');
  }
  return '';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  let uploadedGeminiFileName = '';
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY')?.trim() || '';

  try {
    // 1. Verify authenticated workspace member
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ ok: false, error: '인증 토큰이 필요합니다.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authErr } = await userClient.auth.getUser();
    if (authErr || !authData.user) {
      return jsonResponse({ ok: false, error: '유효한 로그인 세션이 아닙니다.' }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRole);
    const { data: member } = await adminClient
      .from('members')
      .select('id, workspace_id')
      .eq('auth_user_id', authData.user.id)
      .maybeSingle();

    if (!member) {
      return jsonResponse({ ok: false, error: '청년부 워크스페이스 멤버만 사용할 수 있습니다.' }, 403);
    }

    if (!geminiApiKey) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Supabase 시크릿에 GEMINI_API_KEY(청년부 Gemini API 키)가 설정되지 않았습니다.',
        },
        500
      );
    }

    const body = await req.json();
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.trim()
        : 'audio/mp4';
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim()
        : 'meeting_recording.m4a';

    // 2. Fetch audio bytes from Google Drive (preferred for large recordings) or direct base64
    let audioBytes: Uint8Array;
    if (typeof body.driveFileId === 'string' && body.driveFileId.trim()) {
      const driveToken = await getGoogleDriveAccessToken();
      const driveResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          body.driveFileId.trim()
        )}?alt=media`,
        {
          headers: { Authorization: `Bearer ${driveToken}` },
        }
      );
      if (!driveResp.ok) {
        throw new Error(`Google Drive 녹음 파일 조회 실패 (HTTP ${driveResp.status})`);
      }
      audioBytes = new Uint8Array(await driveResp.arrayBuffer());
    } else if (typeof body.audioBase64 === 'string' && body.audioBase64.trim()) {
      const bin = atob(body.audioBase64.trim());
      audioBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        audioBytes[i] = bin.charCodeAt(i);
      }
    } else {
      return jsonResponse(
        { ok: false, error: '분석할 녹음 파일(driveFileId 또는 audioBase64)이 필요합니다.' },
        400
      );
    }

    // 3. Upload audio to Gemini Files API
    const uploadedFile = await uploadBytesToGeminiFiles({
      geminiApiKey,
      audioBytes,
      mimeType,
      displayName: fileName,
    });
    uploadedGeminiFileName = uploadedFile.name;

    // 4. Build context-aware church meeting prompt
    const scopeLabel =
      body.scope === 'EVENT_TF'
        ? `행사 TF 내부 회의 (${body.eventTitle || '청년부 행사'})`
        : '청년부 전체 월례회';
    const rosterList = Array.isArray(body.rosterNames)
      ? body.rosterNames.join(', ')
      : '';
    const eventList = Array.isArray(body.eventTitles)
      ? body.eventTitles.join(', ')
      : '';

    const promptText = [
      `당신은 한국 교회 청년부 서기 및 행사 운영 전문가입니다.`,
      `첨부된 회의 녹음 파일을 정밀하게 청취하고, 한국어 회의록 JSON 스키마에 맞춰 구조화해 주세요.`,
      ``,
      `[회의 기본 맥락]`,
      `- 구분: ${scopeLabel}`,
      `- 회기: ${body.termName || '2026 회기'}`,
      `- 회의 일자: ${body.meetingDate || ''}`,
      rosterList ? `- 청년부 리더 명단(이름 표기 참고): ${rosterList}` : '',
      eventList ? `- 주요 연간 행사 목록(명칭 표기 참고): ${eventList}` : '',
      ``,
      `[작성 원칙]`,
      `1. 사소한 잡담은 제외하고 안건별 핵심 논의, 피드백, 예산/일정 변경, 확정된 결정사항을 명확히 정리하세요.`,
      `2. 리더 이름과 행사명은 위 참고 명단과 일치하도록 정확히 표기하세요.`,
      `3. 후속 실행 과제(actionItems)는 누가 무엇을 언제까지 해야 하는지 구체적으로 추출하세요.`,
      `4. 반드시 지정된 JSON 스키마 형식으로만 응답하세요.`,
    ]
      .filter(Boolean)
      .join('\n');

    // 5. Call Gemini 4 Hydrogen Interactions API with Structured JSON Output
    const interResp = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': geminiApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        input: [
          { type: 'text', text: promptText },
          {
            type: 'audio',
            uri: uploadedFile.uri,
            mime_type: uploadedFile.mimeType,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: MEETING_MINUTES_JSON_SCHEMA,
        },
        store: false,
      }),
    });

    const interJson = await interResp.json().catch(() => ({}));
    if (!interResp.ok) {
      throw new Error(
        `Gemini 회의록 생성 실패: ${interJson.error?.message || interResp.status}`
      );
    }

    const rawText = extractInteractionText(interJson);
    const cleaned = rawText
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/```$/, '')
      .trim();
    const draft = JSON.parse(cleaned);

    return jsonResponse({
      ok: true,
      model: GEMINI_MODEL,
      draft,
    });
  } catch (err: any) {
    return jsonResponse(
      { ok: false, error: err?.message || 'AI 회의록 자동 생성 중 오류가 발생했습니다.' },
      500
    );
  } finally {
    // 개인정보 보호를 위해 임시 업로드한 Gemini 파일 즉시 정리
    if (uploadedGeminiFileName && geminiApiKey) {
      await fetch(`${GEMINI_FILES_BASE}/${uploadedGeminiFileName}`, {
        method: 'DELETE',
        headers: { 'x-goog-api-key': geminiApiKey },
      }).catch(() => undefined);
    }
  }
});
