import {
  loadUnifiedApiConfig,
  resolveAiEndpoint,
  sanitizeAiAccessCode,
} from './unifiedApiConfig';
import {
  AccessCodeErrorReason,
  ReceiptAccessCodeError,
} from '../finance/utils/receiptAiAnalyzer';

export interface CollabAiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: string;
  model?: string;
}

export interface AskCollabAssistantParams {
  workspaceName: string;
  termName: string;
  todayIso: string;
  contextText: string;
  messages: Array<Pick<CollabAiChatMessage, 'role' | 'text'>>;
  accessCodeOverride?: string;
}

export interface AskCollabAssistantResult {
  reply: string;
  model: string;
}

const ACCESS_CODE_HEADER = 'x-app-access-code';

async function callDirectGeminiFallback(params: {
  apiKey: string;
  model: string;
  systemText: string;
  messages: Array<Pick<CollabAiChatMessage, 'role' | 'text'>>;
}): Promise<AskCollabAssistantResult> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.systemText }] },
      contents: params.messages.map((m) => ({
        role: m.role,
        parts: [{ text: m.text }],
      })),
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 4096,
      },
    }),
  });

  if (!res.ok) {
    throw new Error('Gemini API 직접 호출에 실패했습니다. 키와 모델을 확인해 주세요.');
  }
  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const reply = parts
    .filter((p) => !p.thought && typeof p.text === 'string' && p.text.trim())
    .map((p) => p.text!.trim())
    .join('\n\n')
    .trim();
  if (!reply) {
    throw new Error('AI 답변이 비어 있습니다. 다시 시도해 주세요.');
  }
  return { reply, model: params.model };
}

/**
 * 운영 탭 AI 비서 호출.
 * 1순위: 서버 통합 게이트웨이(`/api/ai/assistant`, `APP_ACCESS_CODE` 검증 + `gemini-helium` 캐스케이드)
 * 폴백: 서버 키 미설정(503) 또는 로컬 개발 미연결(404) 시 개인 Gemini API 키로 직접 호출
 */
export async function askCollabAssistant(
  params: AskCollabAssistantParams
): Promise<AskCollabAssistantResult> {
  const unified = loadUnifiedApiConfig();
  const cleanCode = sanitizeAiAccessCode(
    params.accessCodeOverride !== undefined
      ? params.accessCodeOverride
      : unified.aiAccessCode
  );
  const personalKey = unified.geminiApiKey.trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cleanCode) {
    headers[ACCESS_CODE_HEADER] = cleanCode;
  }

  let serverRes: Response;
  try {
    serverRes = await fetch(resolveAiEndpoint('/api/ai/assistant'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspaceName: params.workspaceName,
        termName: params.termName,
        todayIso: params.todayIso,
        contextText: params.contextText,
        messages: params.messages,
      }),
    });
  } catch {
    if (personalKey) {
      return callDirectGeminiFallback({
        apiKey: personalKey,
        model: unified.geminiModel,
        systemText: `당신은 ${params.workspaceName} (${params.termName}) 임원 운영 비서입니다. 기준일: ${params.todayIso}\n\n${params.contextText}`,
        messages: params.messages,
      });
    }
    throw new Error('네트워크 연결을 확인하고 다시 시도해 주세요.');
  }

  if (serverRes.status === 401) {
    const errJson = (await serverRes.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
    };
    const reason: AccessCodeErrorReason =
      errJson.code === 'ACCESS_CODE_INVALID'
        ? 'ACCESS_CODE_INVALID'
        : 'ACCESS_CODE_REQUIRED';
    throw new ReceiptAccessCodeError(
      reason,
      errJson.message || '부서 접근 코드를 입력해 주세요.'
    );
  }

  if (serverRes.status === 404 || serverRes.status === 503) {
    const errJson = (await serverRes.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
    };
    if (
      personalKey &&
      (serverRes.status === 404 || errJson.code === 'SERVER_KEY_MISSING')
    ) {
      return callDirectGeminiFallback({
        apiKey: personalKey,
        model: unified.geminiModel,
        systemText: `당신은 ${params.workspaceName} (${params.termName}) 임원 운영 비서입니다. 기준일: ${params.todayIso}\n\n${params.contextText}`,
        messages: params.messages,
      });
    }
    throw new Error(
      errJson.message || 'AI 서버 설정이 준비되지 않았습니다. 관리자에게 문의해 주세요.'
    );
  }

  if (!serverRes.ok) {
    const errJson = (await serverRes.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      errJson.message || 'AI 답변 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.'
    );
  }

  const data = (await serverRes.json()) as {
    ok?: boolean;
    reply?: string;
    model?: string;
    message?: string;
  };
  if (!data.ok || !data.reply?.trim()) {
    throw new Error(data.message || 'AI 답변을 읽지 못했습니다.');
  }
  return {
    reply: data.reply.trim(),
    model: data.model || unified.geminiModel,
  };
}

/**
 * AI가 생성한 공지/광고 문구에서 첫 줄이 간결한 제목 형태면 제목과 본문을 분리한다.
 */
export function extractAnnouncementDraft(replyText: string): {
  title: string;
  body: string;
} {
  const normalized = (replyText || '').trim();
  if (!normalized) {
    return { title: '청년부 안내', body: '' };
  }

  const lines = normalized.split('\n');
  const firstIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstIdx === -1) {
    return { title: '청년부 안내', body: '' };
  }

  const firstRaw = lines[firstIdx].trim();
  const rest = lines.slice(firstIdx + 1).join('\n').trim();
  const strippedLabel = firstRaw
    .replace(/^#+\s*/, '')
    .replace(/^(제목|공지 제목)\s*[:：]\s*/i, '')
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .trim();

  const looksLikeExplicitTitle =
    /^#+\s+/.test(firstRaw) ||
    /^(제목|공지 제목)\s*[:：]/.test(firstRaw) ||
    /^\[.+\]/.test(strippedLabel);
  const looksLikeHeadline =
    Boolean(rest) &&
    strippedLabel.length > 0 &&
    strippedLabel.length <= 45 &&
    !/[.!?]$/.test(strippedLabel);

  if (rest && (looksLikeExplicitTitle || looksLikeHeadline)) {
    return {
      title: strippedLabel.slice(0, 60),
      body: rest,
    };
  }

  return {
    title: '청년부 안내',
    body: normalized,
  };
}
