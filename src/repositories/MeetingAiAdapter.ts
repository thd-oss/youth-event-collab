import { createClient } from '@supabase/supabase-js';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  MeetingNoteScope,
} from '../types/domain';
import { getSupabaseEnvConfig } from './DataRepository';
import { IS_PRODUCTION_EDITION } from '../utils/appEdition';
import {
  getEffectiveUnifiedGeminiKey,
  loadUnifiedApiConfig,
} from '../utils/unifiedApiConfig';

export const GEMINI_MEETING_MODEL = 'gemini-3-flash-preview';

const GEMINI_INLINE_AUDIO_LIMIT_BYTES = 18 * 1024 * 1024; // 18 MB
const GEMINI_FILE_POLL_INTERVAL_MS = 1500;
const GEMINI_FILE_POLL_MAX_ATTEMPTS = 20;

export type MeetingAiStage = 'uploading' | 'analyzing' | 'structuring' | 'done';

export interface MeetingAiDraftActionItem {
  text: string;
  ownerNameHint?: string;
  dueDate?: string;
}

export interface MeetingAiDraft {
  title: string;
  summary: string;
  agendaItems: string[];
  decisions: string[];
  body: string;
  attendeeNames: string[];
  actionItems: MeetingAiDraftActionItem[];
  modelUsed: string;
  sourceMode: 'supabase_gemini' | 'direct_test_key' | 'local_demo_sim';
}

export interface GenerateMeetingMinutesParams {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  scope: MeetingNoteScope;
  event?: EventItem;
  meetingDate: string;
  audioFile: File;
  /** 이미 Drive 허브에 업로드된 경우 driveFileId (실연동 대용량 스트리밍용) */
  driveFileId?: string;
  /** 로컬 테스트 중 사용자가 원할 경우 일회성으로 입력한 임시 Gemini API 키 (미저장) */
  temporaryTestApiKey?: string;
  onStageChange?: (stage: MeetingAiStage) => void;
}

const MEETING_MINUTES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    agendaItems: { type: 'array', items: { type: 'string' } },
    decisions: { type: 'array', items: { type: 'string' } },
    body: { type: 'string' },
    attendeeNames: { type: 'array', items: { type: 'string' } },
    actionItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          ownerNameHint: { type: 'string' },
          dueDate: { type: 'string' },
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

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('오디오 파일을 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

interface GeminiUploadedFileRef {
  name: string;
  uri: string;
}

/**
 * 18MB 초과 대용량 회의 녹음 파일을 Gemini Files API(resumable upload)로 업로드한다.
 */
async function uploadAudioToGeminiFilesApi(
  apiKey: string,
  file: File,
  mimeType: string
): Promise<GeminiUploadedFileRef> {
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(
      apiKey
    )}`,
    {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(file.size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        file: {
          display_name: file.name,
        },
      }),
    }
  );

  if (!startRes.ok) {
    const errJson = await startRes.json().catch(() => ({}));
    throw new Error(
      `Gemini Files API 업로드 시작 실패: ${errJson.error?.message || startRes.status}`
    );
  }

  const uploadUrl =
    startRes.headers.get('X-Goog-Upload-URL') ||
    startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini Files API 업로드 URL을 받지 못했습니다.');
  }

  const finalizeRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'Content-Type': mimeType,
    },
    body: file,
  });

  const uploadedJson = await finalizeRes.json().catch(() => ({}));
  if (!finalizeRes.ok || !uploadedJson?.file?.uri) {
    throw new Error(
      `Gemini Files API 오디오 전송 실패: ${uploadedJson.error?.message || finalizeRes.status}`
    );
  }

  const fileName = String(uploadedJson.file.name || '');
  const fileUri = String(uploadedJson.file.uri);
  let state = String(uploadedJson.file.state || 'ACTIVE');

  let attempts = 0;
  while (state === 'PROCESSING' && fileName && attempts < GEMINI_FILE_POLL_MAX_ATTEMPTS) {
    attempts += 1;
    await new Promise((r) => window.setTimeout(r, GEMINI_FILE_POLL_INTERVAL_MS));
    const pollRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(
        apiKey
      )}`
    );
    if (!pollRes.ok) break;
    const pollJson = await pollRes.json().catch(() => ({}));
    state = String(pollJson?.state || pollJson?.file?.state || 'ACTIVE');
    if (state === 'FAILED') {
      throw new Error('Gemini 서버에서 오디오 파일 처리에 실패했습니다.');
    }
  }

  return { name: fileName, uri: fileUri };
}

async function deleteGeminiUploadedFile(
  apiKey: string,
  fileName: string
): Promise<void> {
  if (!fileName) return;
  try {
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(
        apiKey
      )}`,
      { method: 'DELETE' }
    );
  } catch {
    // 임시 파일 정리 실패 무시
  }
}

function buildSimulatedDemoDraft(
  params: GenerateMeetingMinutesParams
): MeetingAiDraft {
  const { snapshot, activeTerm, scope, event, meetingDate, audioFile } = params;
  const monthNum = Number(meetingDate.split('-')[1]) || new Date().getMonth() + 1;
  const memberNames = snapshot.members.map((m) => m.name);

  if (scope === 'EVENT_TF' && event) {
    const tfMembers = snapshot.tfAssignments
      .filter((a) => a.eventId === event.id)
      .map((a) => snapshot.members.find((m) => m.id === a.memberId)?.name)
      .filter((n): n is string => Boolean(n));
    const attendees =
      tfMembers.length > 0 ? tfMembers : memberNames.slice(0, 4);
    const leadName = attendees[0] || 'TF장';
    const subName = attendees[1] || leadName;

    return {
      title: `${event.title} TF 회의록 (${meetingDate})`,
      summary: `"${audioFile.name}" 녹음 분석 결과: ${event.title}의 전체 진행 타임라인, 예산 집행 범위, 홍보 및 현장 역할 분담을 확정했습니다.`,
      agendaItems: [
        `${event.title} 세부 프로그램 및 진행 시간표 확정`,
        '예산 산출표 검토 및 임원(회계) 사전 승인 일정 확인',
        '홍보물 제작·공지 일정 및 현장 준비물 점검',
      ],
      decisions: [
        `행사 시작 30일 전 준비 착수, 종료 후 7일 이내 최종 정산 및 피드백 완료`,
        `핵심 홍보물 초안은 ${subName} 담당으로 행사 2주 전까지 TF 공유`,
        `예산 및 장소 대관 확인은 임원 핸드오프 요청으로 일원화`,
      ],
      body: [
        `### 1. 프로그램 및 일정 점검`,
        `- 녹음 파일(${audioFile.name}) 기준, 본 행사(${event.startDate}${event.endDate !== event.startDate ? ` ~ ${event.endDate}` : ''}) 당일 동선과 진행 순서를 확정함.`,
        `- 리허설 및 현장 세팅 시간을 행사 시작 1시간 전으로 앞당겨 여유를 확보하기로 함.`,
        ``,
        `### 2. 예산 및 임원 협업 사항`,
        `- 예상 예산 범위 내에서 필수 항목(장소·다과·인쇄물)을 우선 배정하고 영수증을 자료실 \`예산·정산\` 폴더에 취합하기로 함.`,
        ``,
        `### 3. 홍보 및 참여 독려`,
        `- 목자 단톡방 공지 및 주일 예배 광고용 카드뉴스를 제작해 사전 신청률을 높이기로 논의함.`,
      ].join('\n'),
      attendeeNames: attendees,
      actionItems: [
        {
          text: `${event.title} 세부 예산 산출표 작성 및 회계 핸드오프 요청`,
          ownerNameHint: leadName,
          dueDate: event.startDate,
        },
        {
          text: `포스터·카드뉴스 시안 제작 후 자료실 업로드`,
          ownerNameHint: subName,
          dueDate: event.startDate,
        },
        {
          text: `행사 종료 후 7일 이내 영수증 취합 및 정산 보고`,
          ownerNameHint: leadName,
          dueDate: event.endDate,
        },
      ],
      modelUsed: `${GEMINI_MEETING_MODEL} (로컬 데모 시뮬레이션)`,
      sourceMode: 'local_demo_sim',
    };
  }

  const upcomingTitles = snapshot.events
    .filter((e) => e.termId === activeTerm.id && e.status !== 'COMPLETED')
    .slice(0, 3)
    .map((e) => e.title);
  const attendees = memberNames.slice(0, Math.min(8, memberNames.length));
  const president = memberNames[0] || '회장';
  const accountant = memberNames[3] || memberNames[1] || '회계';

  return {
    title: `${activeTerm.name} ${monthNum}월 월례회 회의록`,
    summary: `"${audioFile.name}" 녹음 분석 결과: 다가오는 주요 행사(${upcomingTitles.join(', ') || '연간 사역'}) 준비 현황과 예산 집행, 정기 순번표(기도회·대표기도·간증) 일정을 점검·확정했습니다.`,
    agendaItems: [
      '전월 사역 피드백 및 재정 결산 보고',
      `다가오는 행사(${upcomingTitles[0] || '다음 행사'}) TF 준비 현황 및 일정 중첩 점검`,
      '월말 토요기도회 · 주일 대표기도 · 주일 간증 순번 확인',
      '기타 공지 및 다음 월례회 일정 확정',
    ],
    decisions: [
      '모든 행사는 기본 준비기간 30일, 사후 정산기간 7일 기준으로 공정표에서 중첩 일정을 사전 조율하기로 함',
      `${upcomingTitles[0] || '다가오는 행사'} TF 지원 요청 건은 다음 주 수요일까지 임원단 검토 완료`,
      '허브 미가입 목원의 대표기도·간증 순서는 담당 목자에게 사전 전달 알림으로 안내',
    ],
    body: [
      `### 1. 사역 피드백 및 결산 공유`,
      `- 녹음 파일(${audioFile.name}) 기준, 직전 행사 진행 피드백과 참석 인원·예산 집행 결과를 전체 리더십과 공유함.`,
      ``,
      `### 2. 다가오는 행사 TF 점검`,
      ...(upcomingTitles.length > 0
        ? upcomingTitles.map(
            (title) => `- **${title}**: 준비 시작일과 행사 종료일 기준 타 행사와 겹치는 기간을 점검하고 필요 인력을 보완하기로 함.`
          )
        : ['- 다음 분기 예정 행사의 TF 배정과 준비 일정을 최종 확인함.']),
      ``,
      `### 3. 정기 순번 및 전달 사항`,
      `- 월말 기도회 및 주일 간증 순서를 정기 순번표 탭에 최신화하고, 목원 담당 회차는 목자가 직접 사전 연락하기로 함.`,
    ].join('\n'),
    attendeeNames: attendees,
    actionItems: [
      {
        text: `${upcomingTitles[0] || '주요 행사'} 준비 일정 및 예산안 최종 점검`,
        ownerNameHint: president,
        dueDate: meetingDate,
      },
      {
        text: '이번 달 행사 정산 영수증 취합 및 통합 시트 동기화',
        ownerNameHint: accountant,
        dueDate: meetingDate,
      },
      {
        text: '다음 주 주일 대표기도·간증 담당자(목원 포함) 사전 전달 알림 발송',
        ownerNameHint: president,
        dueDate: meetingDate,
      },
    ],
    modelUsed: `${GEMINI_MEETING_MODEL} (로컬 데모 시뮬레이션)`,
    sourceMode: 'local_demo_sim',
  };
}

/**
 * 녹음 파일 업로드 → Gemini API 분석 → 구조화 회의록 초안 생성.
 * - Supabase 연결 시: 서버 Edge Function(`meeting-ai`) 호출
 * - 통합 Gemini API 키 등록 시: Gemini v1beta generateContent 직접 호출 (18MB 초과 시 Files API resumable upload 자동 전환)
 * - 데모 에디션(키 미입력 시): 청년부 컨텍스트 기반 시뮬레이션 초안 제공
 */
export async function generateMeetingMinutesFromAudio(
  params: GenerateMeetingMinutesParams
): Promise<MeetingAiDraft> {
  const cfg = getSupabaseEnvConfig();
  const rosterNames = params.snapshot.members.map((m) => m.name);
  const eventTitles = params.snapshot.events
    .filter((e) => e.termId === params.activeTerm.id)
    .map((e) => e.title);

  // 1) Supabase Edge Function 모드
  if (cfg.isConfigured) {
    params.onStageChange?.('uploading');
    const client = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });

    const audioBase64 = params.driveFileId
      ? undefined
      : await fileToBase64(params.audioFile);

    params.onStageChange?.('analyzing');
    const { data, error } = await client.functions.invoke('meeting-ai', {
      body: {
        scope: params.scope,
        termName: params.activeTerm.name,
        eventTitle: params.event?.title,
        meetingDate: params.meetingDate,
        fileName: params.audioFile.name,
        mimeType: params.audioFile.type || 'audio/mp4',
        driveFileId: params.driveFileId,
        audioBase64,
        rosterNames,
        eventTitles,
      },
    });

    if (error || !data?.ok || !data.draft) {
      throw new Error(
        error?.message || data?.error || 'Gemini AI 회의록 자동 생성에 실패했습니다.'
      );
    }

    params.onStageChange?.('structuring');
    await new Promise((r) => window.setTimeout(r, 200));
    params.onStageChange?.('done');

    return {
      title: String(data.draft.title || ''),
      summary: String(data.draft.summary || ''),
      agendaItems: Array.isArray(data.draft.agendaItems) ? data.draft.agendaItems : [],
      decisions: Array.isArray(data.draft.decisions) ? data.draft.decisions : [],
      body: String(data.draft.body || ''),
      attendeeNames: Array.isArray(data.draft.attendeeNames)
        ? data.draft.attendeeNames
        : [],
      actionItems: Array.isArray(data.draft.actionItems) ? data.draft.actionItems : [],
      modelUsed: data.model || GEMINI_MEETING_MODEL,
      sourceMode: 'supabase_gemini',
    };
  }

  // 2) 통합 등록된 Gemini API 키 또는 일회성 키 직접 호출 (v1beta generateContent 단일화)
  const unifiedCfg = loadUnifiedApiConfig();
  const resolvedKey =
    params.temporaryTestApiKey?.trim() || getEffectiveUnifiedGeminiKey();
  if (resolvedKey) {
    const mimeType = params.audioFile.type || 'audio/mp4';
    const selectedModel = unifiedCfg.geminiModel || GEMINI_MEETING_MODEL;
    params.onStageChange?.('uploading');

    const scopeLabel =
      params.scope === 'EVENT_TF'
        ? `행사 TF 내부 회의 (${params.event?.title || '청년부 행사'})`
        : '청년부 전체 월례회';

    const promptText = [
      `당신은 한국 교회 청년부 서기입니다. 첨부된 녹음 파일을 듣고 한국어 회의록을 JSON으로 구조화해 주세요.`,
      `- 회의 구분: ${scopeLabel} / 회기: ${params.activeTerm.name} / 일자: ${params.meetingDate}`,
      `- 청년부 리더 명단: ${rosterNames.join(', ')}`,
      `- 주요 행사 목록: ${eventTitles.join(', ')}`,
    ].join('\n');

    let uploadedTempFile: GeminiUploadedFileRef | null = null;
    try {
      let audioPart:
        | { file_data: { mime_type: string; file_uri: string } }
        | { inline_data: { mime_type: string; data: string } };

      if (params.audioFile.size > GEMINI_INLINE_AUDIO_LIMIT_BYTES) {
        uploadedTempFile = await uploadAudioToGeminiFilesApi(
          resolvedKey,
          params.audioFile,
          mimeType
        );
        audioPart = {
          file_data: {
            mime_type: mimeType,
            file_uri: uploadedTempFile.uri,
          },
        };
      } else {
        audioPart = {
          inline_data: {
            mime_type: mimeType,
            data: await fileToBase64(params.audioFile),
          },
        };
      }

      params.onStageChange?.('analyzing');
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        selectedModel
      )}:generateContent?key=${encodeURIComponent(resolvedKey)}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: promptText }, audioPart],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: MEETING_MINUTES_JSON_SCHEMA,
          },
        }),
      });

      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(
          `Gemini API 호출 실패: ${json.error?.message || resp.status}`
        );
      }

      const rawText = String(
        json?.candidates?.[0]?.content?.parts?.[0]?.text || ''
      );

      params.onStageChange?.('structuring');
      const text = rawText
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/```$/, '')
        .trim();
      const parsed = JSON.parse(text);
      params.onStageChange?.('done');

      return {
        title: String(parsed.title || ''),
        summary: String(parsed.summary || ''),
        agendaItems: Array.isArray(parsed.agendaItems) ? parsed.agendaItems : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        body: String(parsed.body || ''),
        attendeeNames: Array.isArray(parsed.attendeeNames) ? parsed.attendeeNames : [],
        actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
        modelUsed: `${selectedModel} (통합 Gemini API)`,
        sourceMode: 'direct_test_key',
      };
    } finally {
      if (uploadedTempFile?.name) {
        await deleteGeminiUploadedFile(resolvedKey, uploadedTempFile.name);
      }
    }
  }

  if (IS_PRODUCTION_EDITION) {
    throw new Error(
      'AI 회의록을 생성하려면 통합 API 설정에서 Gemini API 키를 먼저 등록해 주세요.'
    );
  }

  // 3) 로컬 데모 에디션 시뮬레이션 (키 미입력 시 UI·흐름 사전 체험)
  params.onStageChange?.('uploading');
  await new Promise((r) => window.setTimeout(r, 380));
  params.onStageChange?.('analyzing');
  await new Promise((r) => window.setTimeout(r, 520));
  params.onStageChange?.('structuring');
  await new Promise((r) => window.setTimeout(r, 380));
  params.onStageChange?.('done');

  return buildSimulatedDemoDraft(params);
}
