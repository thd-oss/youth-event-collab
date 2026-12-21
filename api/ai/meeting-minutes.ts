import { BlobNotFoundError, del, get } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import {
  AiApiErrorCode,
  aiJsonResponse,
  aiOptionsResponse,
  executeGeminiWithModelCascade,
  extractInteractionOutputText,
  GEMINI_INTERACTIONS_API_REVISION,
  GEMINI_INTERACTIONS_API_URL,
  GEMINI_TRANSCRIBE_FAILOVER_MODELS,
  GEMINI_TRANSCRIBE_MODEL,
  guardAiPostRequest,
  MEETING_GEMINI_FAILOVER_CHAIN,
  recordAiMetric,
} from '../_lib/aiCommon.js';
import { churchDriveFetch } from '../_lib/churchDriveAuth.js';
import { classifyDriveResourceScope } from '../_lib/driveScopeGuard.js';
import { resolveCallerWorkspaceContext } from '../_lib/workspaceAuthz.js';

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
const TRANSCRIBE_RETRY_DELAY_MS = 600;
const MAX_CUSTOM_VOCAB_TERMS = 100;
const MAX_CUSTOM_VOCAB_TERM_LENGTH = 60;
/** Gemini Helium 권장 최소 출력 토큰 한도 (32K, 추론+출력 공유) */
const MEETING_MAX_OUTPUT_TOKENS = 32_768;
/** 원문 녹취록 최대 저장 길이 (스냅샷 폭증 방지용 상한, 약 4~6시간 원문 대화 보존) */
const MAX_STORED_TRANSCRIPT_CHARS = 250_000;
const ALLOWED_AUDIO_DRIVE_SCOPES = new Set([
  'tf_event_folder',
  'monthly_meeting_scope',
  'common_annual_scope',
]);
const VERBATIM_TRANSCRIBE_SYSTEM_INSTRUCTION =
  '당신은 속기사입니다. 절대로 요약·축약·생략·윤문·불릿 정리·재구성을 하지 마세요. 첨부된 녹음에 들리는 모든 발화와 대화를 처음부터 끝까지 말한 그대로 빠짐없이 한국어 원문 텍스트로 기록하세요. 화자가 바뀌거나 문맥이 전환될 때만 줄바꿈으로 구분하세요.';

const CHURCH_MEETING_VOCABULARY = [
  '청년부',
  '월례회',
  '임원단',
  '목장',
  '목자',
  '부리더',
  '심방비',
  '수련회',
  '기도회',
  '대표기도',
  '간증',
  '예산',
  '결산',
  '영수증',
  '정산',
  'TF',
  '사역비',
  '청년부실',
];

const TRANSCRIBE_SUPPORTED_MIMES = new Set([
  'audio/wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/aiff',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/m4a',
  'audio/l16',
  'audio/opus',
  'audio/alaw',
  'audio/mulaw',
  'audio/webm',
]);

const DETAILED_MEETING_MINUTES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description:
        '회기·월 또는 행사명과 회의 성격이 드러나는 구체적인 한국어 회의록 제목',
    },
    summary: {
      type: 'string',
      description:
        '회의 전체의 핵심 흐름, 가장 중요한 결정사항, 예산·일정 요점을 담은 3~5문장 분량의 종합 요약',
    },
    attendeeNames: {
      type: 'array',
      items: { type: 'string' },
      description:
        '회의에서 참석·발언·호명된 참석자 실명 목록 (제공된 청년부 리더 명단과 최대한 정확히 매칭)',
    },
    agendaItems: {
      type: 'array',
      items: { type: 'string' },
      description:
        '회의에서 논의된 모든 안건을 누락 없이 시간·주제 순으로 정리한 목록',
    },
    discussionSections: {
      type: 'array',
      description:
        '회의에서 다뤄진 모든 안건별 상세 토의 기록. 절대 1~2줄로 축약하지 말고 발의된 의견, 대안, 우려/이견, 수치, 결론을 풍부하게 기록할 것.',
      items: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description: '안건 소제목',
          },
          context: {
            type: 'string',
            description:
              '해당 안건이 제기된 배경, 현황, 전제 조건 설명 (1~3문장)',
          },
          keyPoints: {
            type: 'array',
            items: { type: 'string' },
            description:
              '회의 중 나온 구체적인 의견, 제안, 대안, 질의응답, 우려 및 이견을 맥락이 살아 있게 항목별로 상세 정리 (화자가 파악되면 발언자명 표기)',
          },
          specifics: {
            type: 'array',
            items: { type: 'string' },
            description:
              '해당 안건에서 언급된 구체적 수치·일정·예산·금액·장소·인원·비율·기한·연락처 조건 (없으면 빈 배열)',
          },
          conclusion: {
            type: 'string',
            description:
              '해당 안건의 최종 결론, 합의 내용, 또는 보류/추후 검토 방향',
          },
        },
        required: ['topic', 'context', 'keyPoints', 'specifics', 'conclusion'],
      },
    },
    decisions: {
      type: 'array',
      items: { type: 'string' },
      description:
        '최종 확정·합의된 결정사항 목록 (날짜·금액·장소·기준 등 구체적 수치를 반드시 포함)',
    },
    unresolvedIssues: {
      type: 'array',
      items: { type: 'string' },
      description:
        '이번 회의에서 결론이 나지 않았거나 보류, 추가 확인, 다음 회의 재논의가 필요한 사항 목록 (없으면 빈 배열)',
    },
    actionItems: {
      type: 'array',
      description: '회의 결과 실행해야 할 모든 후속 할 일 목록',
      items: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: '구체적인 실행 내용 (무엇을 어떻게 할지 명확히 작성)',
          },
          ownerNameHint: {
            type: 'string',
            description: '담당자 실명 또는 직책 (언급된 경우)',
          },
          dueDate: {
            type: 'string',
            description: '마감 기한 (YYYY-MM-DD 형식, 언급된 경우만)',
          },
        },
        required: ['text'],
      },
    },
  },
  required: [
    'title',
    'summary',
    'attendeeNames',
    'agendaItems',
    'discussionSections',
    'decisions',
    'unresolvedIssues',
    'actionItems',
  ],
};

const MEETING_ENRICH_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summaryAddition: {
      type: 'string',
      description:
        '기존 요약에 빠져 있는 핵심 결론이나 중요 수치 보충 (기존 요약이 충분하거나 누락이 없으면 빈 문자열)',
    },
    eventOpinionSupplements: {
      type: 'array',
      description:
        '월례회 전용: 각 행사별로 기존 작성 의견에 누락되어 녹음에서만 확인된 의견·수치·합의 내용만 보충 (이미 적힌 내용 반복 금지)',
      items: {
        type: 'object',
        properties: {
          eventId: {
            type: 'string',
            description:
              '제공된 기존 행사 목록의 eventId (목록에 없는 행사면 빈 문자열)',
          },
          eventTitle: {
            type: 'string',
            description: '행사명',
          },
          kind: {
            type: 'string',
            enum: ['FEEDBACK', 'BRIEFING', 'GENERAL'],
            description: '피드백/브리핑/안건 구분',
          },
          addition: {
            type: 'string',
            description:
              '기존 작성 내용에 빠져 있던 보충 의견 (구체적 수치·발언 맥락 포함)',
          },
        },
        required: ['eventId', 'eventTitle', 'kind', 'addition'],
      },
    },
    etcAddition: {
      type: 'string',
      description:
        '월례회 전용: 행사 외 기타 논의사항 중 기존 기타 칸에 누락된 내용 (없으면 빈 문자열)',
    },
    roleNoteSupplements: {
      type: 'array',
      description:
        'TF 회의 전용: 각 역할 카드의 기존 메모·체크리스트에 누락되어 녹음에서 확인된 보충 메모와 새 체크리스트 항목',
      items: {
        type: 'object',
        properties: {
          roleKey: {
            type: 'string',
            description:
              '제공된 역할 목록의 roleKey (어느 역할에도 특정되지 않으면 "__common__")',
          },
          roleLabel: {
            type: 'string',
            description: '역할명',
          },
          memoAddition: {
            type: 'string',
            description:
              '해당 역할 기존 메모에 누락된 추가 논의/수치/유의사항 (없으면 빈 문자열)',
          },
          checklistAdditions: {
            type: 'array',
            items: { type: 'string' },
            description:
              '해당 역할 기존 체크리스트에 빠진 신규 할 일/확인 항목 목록 (없으면 빈 배열)',
          },
        },
        required: ['roleKey', 'roleLabel', 'memoAddition', 'checklistAdditions'],
      },
    },
    bodyAddition: {
      type: 'string',
      description:
        'TF 회의 자유 본문에 보충할 추가 논의 내용 (역할별 보충으로 충분하면 빈 문자열)',
    },
    agendaAdditions: {
      type: 'array',
      items: { type: 'string' },
      description: '기존 안건 목록에 빠져 있던 추가 안건 (없으면 빈 배열)',
    },
    decisionAdditions: {
      type: 'array',
      items: { type: 'string' },
      description:
        '기존 결정사항에 빠져 있던 확정 합의·수치·기한 목록 (없으면 빈 배열)',
    },
    actionItemAdditions: {
      type: 'array',
      description: '기존 후속 할 일에 빠져 있던 신규 실행 과제 목록',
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
    attendeeNames: {
      type: 'array',
      items: { type: 'string' },
      description: '녹음에서 추가로 확인된 참석자 실명 목록',
    },
  },
  required: [
    'summaryAddition',
    'eventOpinionSupplements',
    'etcAddition',
    'roleNoteSupplements',
    'bodyAddition',
    'agendaAdditions',
    'decisionAdditions',
    'actionItemAdditions',
    'attendeeNames',
  ],
};

const MEETING_ENRICH_SYSTEM_INSTRUCTION = [
  '당신은 한국 교회 청년부의 전문 서기 검수자입니다.',
  '사용자가 회의 중 직접 작성한 [기존 회의록 초안]과 실제 [회의 녹취 원문]을 정밀 대조하여, 기존 초안에서 빠졌거나 축약된 핵심 의견·수치·결정사항·체크리스트·후속 할 일만 보충 제안하세요.',
  '',
  '[핵심 대조 원칙]',
  '1. 중복 금지: 기존 초안에 이미 기록된 문장이나 동일한 의미의 항목은 절대 다시 출력하지 마세요.',
  '2. 원본 존중: 기존 초안을 고쳐 쓰지 말고, 각 행사(`eventId`)·기타(`etcAddition`)·TF 역할(`roleKey`)별로 **덧붙일 누락 내용**만 정확히 매핑해 반환하세요.',
  '3. 수치·조건 우선 추출: 금액, 날짜, 인원, 장소, 담당자, 보류/우려 의견처럼 회의 중 놓치기 쉬운 구체적 사실을 우선 보충하세요.',
  '4. 사실 기반(Hallucination 금지): 녹취에 없는 내용을 지어내지 마세요. 누락 사항이 없는 필드는 반드시 빈 문자열 또는 빈 배열로 반환하세요.',
].join('\n');

const MEETING_MINUTES_SYSTEM_INSTRUCTION = [
  '당신은 한국 교회 청년부의 전문 서기(Minute-taker)입니다.',
  '목표는 참석하지 못한 리더나 후임자도 회의에서 오간 논의 맥락과 근거를 온전히 파악할 수 있도록 **매우 상세하고 정확한 공식 회의록**을 작성하는 것입니다.',
  '',
  '[핵심 작성 원칙]',
  '1. 과도한 축약 금지: 대화 내용을 피상적인 한두 줄로 뭉뚱그리지 마세요. 안건별로 제기된 배경, 찬반/대안 의견, 우려사항, 질의응답, 최종 합의 과정을 빠짐없이 기록하세요.',
  '2. 구체적 수치·조건 100% 보존: 금액(원/만원), 예산 한도, 인원수, 날짜, 요일, 시각, 장소명, 업체명, 비율, 준비 기한 등 숫자와 고유명사는 절대 생략하거나 둥글게 바꾸지 마세요.',
  '3. 발언 맥락·근거 유지: 왜 그런 결정이 내려졌는지(예: 비용 절감, 일정 중첩, 인원 부족 등) 이유와 고려된 대안까지 `discussionSections`에 구체적으로 남기세요.',
  '4. 미결·보류 분리: 확정된 결정(`decisions`)과 아직 결론 나지 않았거나 추가 확인이 필요한 사항(`unresolvedIssues`)을 명확히 구분하세요.',
  '5. 사실 기반 작성(Hallucination 금지): 녹취/녹음에 없는 내용을 추측해 지어내지 마세요. 불명확한 항목은 "추후 확인 필요"로 명시하세요.',
  '6. 명단·행사명 정합성: 제공된 청년부 리더 명단과 행사 목록을 참고해 오탈자 없이 정확한 실명·행사명으로 표기하세요.',
].join('\n');

interface RawAudioItemInput {
  fileName?: unknown;
  mimeType?: unknown;
  audioBase64?: unknown;
  blobPathname?: unknown;
  driveFileId?: unknown;
}

interface NormalizedAudioItem {
  fileName: string;
  mimeType: string;
  audioBase64: string;
  blobPathname: string;
  driveFileId: string;
}

interface PreparedAudioPart {
  index: number;
  total: number;
  fileName: string;
  mimeType: string;
  transcribeMimeType: string | null;
  fileUri?: string;
  audioBase64?: string;
}

interface MeetingMinutesRequestBody {
  action?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  fileSize?: unknown;
  audioBase64?: unknown;
  blobPathname?: unknown;
  audioItems?: unknown;
  transcribeOnly?: unknown;
  transcript?: unknown;
  audioCount?: unknown;
  scope?: unknown;
  termName?: unknown;
  eventTitle?: unknown;
  meetingDate?: unknown;
  rosterNames?: unknown;
  eventTitles?: unknown;
  existingDraft?: unknown;
}

interface SanitizedExistingDraft {
  title: string;
  summary: string;
  body: string;
  etcNotes: string;
  agendaItems: string[];
  decisions: string[];
  eventOpinions: Array<{
    eventId: string;
    eventTitle: string;
    kind: 'FEEDBACK' | 'BRIEFING' | 'GENERAL';
    opinion: string;
  }>;
  roleNotes: Array<{
    roleKey: string;
    roleLabel: string;
    memo: string;
    checklist: string[];
  }>;
  actionItems: Array<{ text: string; ownerNameHint?: string; dueDate?: string }>;
}

function sanitizeExistingDraft(raw: unknown): SanitizedExistingDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 160) : '';
  const summary =
    typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 3000) : '';
  const body = typeof obj.body === 'string' ? obj.body.trim().slice(0, 12000) : '';
  const etcNotes =
    typeof obj.etcNotes === 'string' ? obj.etcNotes.trim().slice(0, 4000) : '';
  const agendaItems = sanitizeOutputStringList(obj.agendaItems).slice(0, 40);
  const decisions = sanitizeOutputStringList(obj.decisions).slice(0, 40);

  const eventOpinions = Array.isArray(obj.eventOpinions)
    ? obj.eventOpinions
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .slice(0, 40)
        .map((x) => {
          const kindRaw = String(x.kind || 'GENERAL');
          const kind: 'FEEDBACK' | 'BRIEFING' | 'GENERAL' =
            kindRaw === 'FEEDBACK' || kindRaw === 'BRIEFING' ? kindRaw : 'GENERAL';
          return {
            eventId: typeof x.eventId === 'string' ? x.eventId.trim().slice(0, 80) : '',
            eventTitle:
              typeof x.eventTitle === 'string' ? x.eventTitle.trim().slice(0, 120) : '',
            kind,
            opinion:
              typeof x.opinion === 'string' ? x.opinion.trim().slice(0, 2000) : '',
          };
        })
        .filter((x) => Boolean(x.eventTitle))
    : [];

  const roleNotes = Array.isArray(obj.roleNotes)
    ? obj.roleNotes
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .slice(0, 30)
        .map((x) => ({
          roleKey:
            typeof x.roleKey === 'string' ? x.roleKey.trim().slice(0, 80) : '__common__',
          roleLabel:
            typeof x.roleLabel === 'string' ? x.roleLabel.trim().slice(0, 80) : '공통',
          memo: typeof x.memo === 'string' ? x.memo.trim().slice(0, 2000) : '',
          checklist: sanitizeOutputStringList(x.checklist).slice(0, 40),
        }))
        .filter((x) => Boolean(x.roleLabel))
    : [];

  const actionItems = Array.isArray(obj.actionItems)
    ? obj.actionItems
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .slice(0, 40)
        .map((x) => ({
          text: typeof x.text === 'string' ? x.text.trim().slice(0, 300) : '',
          ownerNameHint:
            typeof x.ownerNameHint === 'string'
              ? x.ownerNameHint.trim().slice(0, 60)
              : undefined,
          dueDate:
            typeof x.dueDate === 'string' ? x.dueDate.trim().slice(0, 20) : undefined,
        }))
        .filter((x) => Boolean(x.text))
    : [];

  const hasContent =
    Boolean(summary) ||
    Boolean(body) ||
    Boolean(etcNotes) ||
    agendaItems.length > 0 ||
    decisions.length > 0 ||
    eventOpinions.some((o) => Boolean(o.opinion)) ||
    roleNotes.some((r) => Boolean(r.memo) || r.checklist.length > 0) ||
    actionItems.length > 0;

  if (!hasContent) return null;

  return {
    title,
    summary,
    body,
    etcNotes,
    agendaItems,
    decisions,
    eventOpinions,
    roleNotes,
    actionItems,
  };
}

function formatExistingDraftForPrompt(
  scope: 'EVENT_TF' | 'MONTHLY',
  draft: SanitizedExistingDraft
): string {
  const lines: string[] = ['[기존 회의록 초안]'];
  if (draft.title) lines.push(`- 제목: ${draft.title}`);
  if (draft.summary) lines.push(`- 기존 요약: ${draft.summary}`);
  if (draft.agendaItems.length > 0) {
    lines.push(`- 기존 안건: ${draft.agendaItems.join(' / ')}`);
  }
  if (draft.decisions.length > 0) {
    lines.push(`- 기존 결정사항: ${draft.decisions.join(' / ')}`);
  }
  if (scope === 'MONTHLY') {
    if (draft.eventOpinions.length > 0) {
      lines.push('- 행사별 기존 작성 의견:');
      draft.eventOpinions.forEach((op) => {
        lines.push(
          `  • [eventId=${op.eventId} | kind=${op.kind}] ${op.eventTitle}: ${
            op.opinion || '(아직 비어 있음)'
          }`
        );
      });
    }
    lines.push(`- 기존 기타 논의사항: ${draft.etcNotes || '(비어 있음)'}`);
  } else {
    if (draft.roleNotes.length > 0) {
      lines.push('- TF 역할별 기존 체크리스트 및 메모:');
      draft.roleNotes.forEach((rn) => {
        lines.push(`  • [roleKey=${rn.roleKey}] ${rn.roleLabel}`);
        if (rn.checklist.length > 0) {
          lines.push(`    - 체크리스트: ${rn.checklist.join(' / ')}`);
        }
        lines.push(`    - 메모: ${rn.memo || '(비어 있음)'}`);
      });
    }
    if (draft.body) {
      lines.push(`- 기존 자유 본문:\n${draft.body}`);
    }
  }
  if (draft.actionItems.length > 0) {
    lines.push(
      `- 기존 후속 할 일: ${draft.actionItems
        .map((a) => `${a.text}${a.ownerNameHint ? `(${a.ownerNameHint})` : ''}`)
        .join(' / ')}`
    );
  }
  return lines.join('\n');
}

interface DiscussionSectionItem {
  topic: string;
  context: string;
  keyPoints: string[];
  specifics: string[];
  conclusion: string;
}

type InteractionInputPart =
  | { type: 'text'; text: string }
  | { type: 'audio'; uri: string; mime_type: string }
  | { type: 'audio'; data: string; mime_type: string };

function sanitizeStringArray(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, MAX_TEXT_LENGTH))
    .filter(Boolean)
    .slice(0, limit);
}

function sanitizeOutputStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean);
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

/**
 * Gemini 3.5 Transcribe 및 Interactions Audio 입력용 공식 지원 MIME 타입으로 변환합니다.
 * (`audio/mp4` → `audio/m4a`, 미지원 코덱은 null 반환)
 */
function resolveTranscribeAudioMimeType(normalizedMime: string): string | null {
  const mapped = normalizedMime === 'audio/mp4' ? 'audio/m4a' : normalizedMime;
  return TRANSCRIBE_SUPPORTED_MIMES.has(mapped) ? mapped : null;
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
    await new Promise((resolve) =>
      globalThis.setTimeout(resolve, FILE_POLL_DELAY_MS)
    );
  }
}

async function deleteGeminiTempFile(
  apiKey: string,
  fileName: string
): Promise<void> {
  if (!fileName || !fileName.startsWith('files/')) return;
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': apiKey },
    });
  } catch {
    // ignore cleanup failure
  }
}

function buildCustomVocabulary(params: {
  rosterNames: string[];
  eventTitles: string[];
  eventTitle: string;
}): string[] {
  const rawTerms = [
    ...params.rosterNames,
    params.eventTitle,
    ...params.eventTitles,
    ...CHURCH_MEETING_VOCABULARY,
  ];
  const deduped = new Set<string>();
  for (const term of rawTerms) {
    const cleaned = term
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_CUSTOM_VOCAB_TERM_LENGTH);
    if (cleaned.length >= 2) {
      deduped.add(cleaned);
    }
    if (deduped.size >= MAX_CUSTOM_VOCAB_TERMS) break;
  }
  return Array.from(deduped);
}

/**
 * Gemini Transcribe 응답에서 원문 텍스트를 그대로 추출합니다.
 * 타임스탬프 없는 발화 세그먼트 `word_info` 주석이 원문 전체를 포괄하는 경우에만
 * 줄바꿈으로 발화 흐름을 살리고, 그렇지 않으면 `output_text`를 손대지 않고 반환합니다.
 */
function extractVerbatimTranscriptText(data: unknown): string {
  const rawText = extractInteractionOutputText(data).trim();
  const typed = data as {
    steps?: Array<{
      type?: unknown;
      content?: Array<{
        type?: unknown;
        annotations?: Array<{
          type?: unknown;
          text?: unknown;
          start_offset?: unknown;
          end_offset?: unknown;
        }>;
      }>;
    }>;
  };

  const segments: string[] = [];
  let hasOffsets = false;
  for (const step of typed?.steps || []) {
    if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const content of step.content) {
      for (const ann of content?.annotations || []) {
        if (ann?.type !== 'word_info') continue;
        if (ann.start_offset || ann.end_offset) {
          hasOffsets = true;
        }
        if (typeof ann.text === 'string' && ann.text.trim()) {
          segments.push(ann.text.trim());
        }
      }
    }
  }

  if (segments.length >= 2 && !hasOffsets) {
    const joinedCompact = segments.join('').replace(/\s+/g, '');
    const rawCompact = rawText.replace(/\s+/g, '');
    const avgLen = joinedCompact.length / segments.length;
    if (
      avgLen >= 8 &&
      (rawCompact.length === 0 || joinedCompact.length >= rawCompact.length * 0.95)
    ) {
      return segments.join('\n').trim();
    }
  }

  return rawText;
}

/**
 * 1단계: 전용 음성인식 모델(`gemini-transcribe-1`, 폴백 `gemini-3.5-transcribe`)의
 * `verbatim` 모드로 단일 오디오 파트의 모든 발화를 요약·생략 없이 그대로 전사합니다.
 */
async function transcribeSingleAudioPart(params: {
  apiKey: string;
  part: PreparedAudioPart;
  customVocabulary: string[];
}): Promise<{ text: string; model: string } | null> {
  if (!params.part.transcribeMimeType) return null;

  const audioInput: InteractionInputPart | null = params.part.fileUri
    ? {
        type: 'audio',
        uri: params.part.fileUri,
        mime_type: params.part.transcribeMimeType,
      }
    : params.part.audioBase64
      ? {
          type: 'audio',
          data: params.part.audioBase64,
          mime_type: params.part.transcribeMimeType,
        }
      : null;

  if (!audioInput) return null;

  for (const model of GEMINI_TRANSCRIBE_FAILOVER_MODELS) {
    const invokeTranscribe = (
      modePayload: { type: 'verbatim' } | null,
      withVocabulary: boolean
    ) => {
      const transcriptionConfig: Record<string, unknown> = {
        language_codes: ['ko-KR'],
      };
      if (modePayload) {
        transcriptionConfig.mode = modePayload;
      }
      if (withVocabulary && params.customVocabulary.length > 0) {
        transcriptionConfig.custom_vocabulary = params.customVocabulary;
      }

      return fetch(GEMINI_INTERACTIONS_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': params.apiKey,
          'Api-Revision': GEMINI_INTERACTIONS_API_REVISION,
        },
        body: JSON.stringify({
          model,
          store: false,
          input: [audioInput],
          generation_config: {
            transcription_config: transcriptionConfig,
          },
        }),
      });
    };

    let res = await invokeTranscribe({ type: 'verbatim' }, true);

    if (res.status === 400) {
      console.warn(
        `[meeting-minutes] Transcribe HTTP 400 (${model}, verbatim+vocab) on part ${params.part.index + 1}; retrying default verbatim+vocab`
      );
      res = await invokeTranscribe(null, true);
    }
    if (res.status === 400 && params.customVocabulary.length > 0) {
      console.warn(
        `[meeting-minutes] Transcribe HTTP 400 (${model}, default+vocab) on part ${params.part.index + 1}; retrying without custom_vocabulary`
      );
      res = await invokeTranscribe(null, false);
    } else if (res.status === 502 || res.status === 503 || res.status === 504) {
      await new Promise((resolve) =>
        globalThis.setTimeout(resolve, TRANSCRIBE_RETRY_DELAY_MS)
      );
      res = await invokeTranscribe({ type: 'verbatim' }, true);
    }

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      console.warn(
        `[meeting-minutes] Stage 1 transcribe failed (${model}, HTTP ${res.status}) on part ${params.part.index + 1}:`,
        errJson?.error?.message || 'unknown'
      );
      continue;
    }

    const data = await res.json();
    const text = extractVerbatimTranscriptText(data);
    if (text) {
      return { text, model };
    }
  }

  return null;
}

async function transcribeAllAudioParts(params: {
  apiKey: string;
  parts: PreparedAudioPart[];
  customVocabulary: string[];
}): Promise<{ text: string; model: string } | null> {
  if (params.parts.some((p) => !p.transcribeMimeType)) {
    return null;
  }

  const results = await Promise.all(
    params.parts.map((part) =>
      transcribeSingleAudioPart({
        apiKey: params.apiKey,
        part,
        customVocabulary: params.customVocabulary,
      }).catch((err) => {
        console.warn(
          `[meeting-minutes] Stage 1 transcribe exception on part ${part.index + 1}:`,
          err
        );
        return null;
      })
    )
  );

  if (results.some((entry) => !entry || !entry.text)) {
    return null;
  }

  const validResults = results as Array<{ text: string; model: string }>;
  const combined =
    params.parts.length === 1
      ? validResults[0].text
      : validResults
          .map(
            (entry, idx) =>
              `[녹음 파트 ${idx + 1}/${params.parts.length} · ${params.parts[idx].fileName}]\n${entry.text}`
          )
          .join('\n\n');

  const usedModels = Array.from(new Set(validResults.map((r) => r.model)));
  return {
    text: combined.slice(0, MAX_STORED_TRANSCRIPT_CHARS).trim(),
    model: usedModels.join(' / ') || GEMINI_TRANSCRIBE_MODEL,
  };
}

/**
 * 전용 STT 미지원 코덱 또는 일시 장애 시 일반 멀티모달 모델(`gemini-helium` 등)로
 * 요약 없이 모든 대화를 그대로 전사하는 폴백 경로.
 */
async function transcribePartsWithGeminiMultimodalFallback(params: {
  apiKey: string;
  meetingModel: string;
  parts: PreparedAudioPart[];
}): Promise<{ text: string; model: string } | null> {
  const promptText =
    params.parts.length > 1
      ? `총 ${params.parts.length}개의 분할 녹음 파일입니다. 어떤 내용도 요약·생략·윤문하지 말고 처음부터 끝까지 들리는 모든 대화를 순서대로 원문 그대로 한국어로 받아 적어 주세요.`
      : '어떤 내용도 요약·생략·윤문하지 말고 첨부된 녹음의 처음부터 끝까지 들리는 모든 대화를 원문 그대로 한국어로 받아 적어 주세요.';

  const input = buildMultimodalFallbackInput(promptText, params.parts);
  const { response: upstreamRes, usedModel } =
    await executeGeminiWithModelCascade({
      preferredModel: params.meetingModel,
      feature: 'meeting',
      failoverChain: MEETING_GEMINI_FAILOVER_CHAIN,
      maxRounds: 1,
      perAttemptTimeoutMs: 45_000,
      maxTotalMs: 75_000,
      invokeModel: (candidateModel, signal) =>
        fetch(GEMINI_INTERACTIONS_API_URL, {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': params.apiKey,
            'Api-Revision': GEMINI_INTERACTIONS_API_REVISION,
          },
          body: JSON.stringify({
            model: candidateModel,
            store: false,
            system_instruction: VERBATIM_TRANSCRIBE_SYSTEM_INSTRUCTION,
            input,
            generation_config: {
              thinking_level: 'low',
              max_output_tokens: 65_536,
            },
          }),
        }),
    });

  if (!upstreamRes.ok) {
    return null;
  }
  const data = await upstreamRes.json();
  const text = extractInteractionOutputText(data).trim();
  if (!text) {
    return null;
  }
  return {
    text: text.slice(0, MAX_STORED_TRANSCRIPT_CHARS).trim(),
    model: usedModel,
  };
}

/**
 * 2단계: Interactions API (`gemini-helium` 주력 + 자동 페일오버, `thinking_level: medium`, `max_output_tokens: 32768`)로
 * 안건별 상세 논의 구조와 구체적 수치를 빠짐없이 보존한 공식 회의록 JSON을 생성합니다.
 */
async function callGeminiDeepMeetingMinutes(params: {
  apiKey: string;
  model: string;
  input: string | InteractionInputPart[];
  systemInstruction?: string;
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<Response> {
  return fetch(GEMINI_INTERACTIONS_API_URL, {
    method: 'POST',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
      'Api-Revision': GEMINI_INTERACTIONS_API_REVISION,
    },
    body: JSON.stringify({
      model: params.model,
      store: false,
      system_instruction:
        params.systemInstruction || MEETING_MINUTES_SYSTEM_INSTRUCTION,
      input: params.input,
      generation_config: {
        thinking_level: 'medium',
        max_output_tokens: MEETING_MAX_OUTPUT_TOKENS,
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema || DETAILED_MEETING_MINUTES_JSON_SCHEMA,
      },
    }),
  });
}

function buildMultimodalFallbackInput(
  promptText: string,
  parts: PreparedAudioPart[]
): InteractionInputPart[] {
  const input: InteractionInputPart[] = [{ type: 'text', text: promptText }];
  for (const part of parts) {
    if (parts.length > 1) {
      input.push({
        type: 'text',
        text: `[녹음 파트 ${part.index + 1}/${part.total}] 파일명: ${part.fileName}`,
      });
    }
    const audioMime = part.transcribeMimeType || part.mimeType;
    if (part.fileUri) {
      input.push({
        type: 'audio',
        uri: part.fileUri,
        mime_type: audioMime,
      });
    } else if (part.audioBase64) {
      input.push({
        type: 'audio',
        data: part.audioBase64,
        mime_type: audioMime,
      });
    }
  }
  return input;
}

function parseDiscussionSections(raw: unknown): DiscussionSectionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object')
    )
    .map((item) => ({
      topic: typeof item.topic === 'string' ? item.topic.trim() : '',
      context: typeof item.context === 'string' ? item.context.trim() : '',
      keyPoints: sanitizeOutputStringList(item.keyPoints),
      specifics: sanitizeOutputStringList(item.specifics),
      conclusion:
        typeof item.conclusion === 'string' ? item.conclusion.trim() : '',
    }))
    .filter(
      (sec) =>
        Boolean(sec.topic) ||
        Boolean(sec.context) ||
        sec.keyPoints.length > 0 ||
        Boolean(sec.conclusion)
    );
}

function formatDetailedMeetingBody(params: {
  sections: DiscussionSectionItem[];
  unresolvedIssues: string[];
  fallbackBody?: string;
}): string {
  const blocks: string[] = [];

  params.sections.forEach((sec, idx) => {
    const heading = sec.topic || `안건 ${idx + 1}`;
    const sectionLines: string[] = [`### ${idx + 1}. ${heading}`];

    if (sec.context) {
      sectionLines.push(`- 배경 및 현황: ${sec.context}`);
    }
    if (sec.keyPoints.length > 0) {
      sectionLines.push('- 주요 논의 및 제시 의견');
      sec.keyPoints.forEach((point) => {
        sectionLines.push(`  • ${point}`);
      });
    }
    if (sec.specifics.length > 0) {
      sectionLines.push('- 구체적 수치·일정·조건');
      sec.specifics.forEach((spec) => {
        sectionLines.push(`  • ${spec}`);
      });
    }
    if (sec.conclusion) {
      sectionLines.push(`- 결론 및 방향: ${sec.conclusion}`);
    }

    blocks.push(sectionLines.join('\n'));
  });

  if (params.unresolvedIssues.length > 0) {
    blocks.push(
      [
        '### 보류 및 추가 확인 사항',
        ...params.unresolvedIssues.map((issue) => `- ${issue}`),
      ].join('\n')
    );
  }

  if (blocks.length > 0) {
    return blocks.join('\n\n');
  }
  return (params.fallbackBody || '').trim();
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
        const driveFileId =
          typeof item.driveFileId === 'string' ? item.driveFileId.trim() : '';
        return { fileName, mimeType, audioBase64, blobPathname, driveFileId };
      })
      .filter((item) =>
        Boolean(item.audioBase64 || item.blobPathname || item.driveFileId)
      );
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
  return [{ fileName, mimeType, audioBase64, blobPathname, driveFileId: '' }];
}

const MEETING_CASCADE_MAX_ROUNDS = 2;
const MEETING_CASCADE_ROUND_BACKOFF_MS = 3000;
const MEETING_PER_ATTEMPT_TIMEOUT_MS = 32_000;
const MEETING_MAX_TOTAL_MS = 98_000;

function buildMetadataPromptLines(params: {
  scope: 'EVENT_TF' | 'MONTHLY';
  termName: string;
  eventTitle: string;
  meetingDate: string;
  rosterNames: string[];
  eventTitles: string[];
  audioCount: number;
}): string[] {
  const scopeLabel =
    params.scope === 'EVENT_TF'
      ? `행사 TF 내부 회의 (${params.eventTitle})`
      : '청년부 전체 월례회';

  const multiFileGuidance =
    params.audioCount > 1
      ? `- 첨부 녹음 구성: 총 ${params.audioCount}개의 분할 녹음이 시간 순서대로 결합되어 있습니다. 모든 파트의 내용을 빠짐없이 종합해 하나의 연속된 상세 회의록으로 통합 정리하세요.`
      : '';

  return [
    '[회의 메타 정보]',
    `- 회의 구분: ${scopeLabel}`,
    `- 회기: ${params.termName}`,
    `- 회의 일자: ${params.meetingDate}`,
    `- 청년부 리더 명단: ${params.rosterNames.join(', ') || '미지정'}`,
    `- 주요 행사 목록: ${params.eventTitles.join(', ') || '미지정'}`,
    multiFileGuidance,
  ].filter(Boolean);
}

async function runDeepMinutesEnrichment(params: {
  corsOrigin: string | null;
  apiKey: string;
  meetingModel: string;
  scope: 'EVENT_TF' | 'MONTHLY';
  metadataPromptLines: string[];
  existingDraft: SanitizedExistingDraft;
  transcriptText: string | null;
  transcribeModel?: string;
  fallbackAudioParts?: PreparedAudioPart[];
  startedAt: number;
}): Promise<Response> {
  const existingBlock = formatExistingDraftForPrompt(
    params.scope,
    params.existingDraft
  );
  const enrichPromptHeader = [
    ...params.metadataPromptLines,
    '',
    existingBlock,
    '',
    '위 [기존 회의록 초안]과 아래 회의 녹취(또는 녹음)를 대조해, 기존 초안에 빠진 내용만 항목별로 정밀하게 추출해 JSON으로 반환하세요.',
  ].join('\n');

  const enrichInput: string | InteractionInputPart[] = params.transcriptText
    ? [enrichPromptHeader, '', '[회의 녹취 원문]', params.transcriptText].join(
        '\n'
      )
    : buildMultimodalFallbackInput(
        enrichPromptHeader,
        params.fallbackAudioParts || []
      );

  const {
    response: upstreamRes,
    usedModel,
    attemptedModels,
  } = await executeGeminiWithModelCascade({
    preferredModel: params.meetingModel,
    feature: 'meeting',
    failoverChain: MEETING_GEMINI_FAILOVER_CHAIN,
    maxRounds: MEETING_CASCADE_MAX_ROUNDS,
    roundBackoffMs: MEETING_CASCADE_ROUND_BACKOFF_MS,
    perAttemptTimeoutMs: MEETING_PER_ATTEMPT_TIMEOUT_MS,
    maxTotalMs: MEETING_MAX_TOTAL_MS,
    invokeModel: (candidateModel, signal) =>
      callGeminiDeepMeetingMinutes({
        apiKey: params.apiKey,
        model: candidateModel,
        input: enrichInput,
        systemInstruction: MEETING_ENRICH_SYSTEM_INSTRUCTION,
        schema: MEETING_ENRICH_JSON_SCHEMA,
        signal,
      }),
  });

  if (!upstreamRes.ok) {
    const errJson = (await upstreamRes.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const isTransient =
      upstreamRes.status === 429 ||
      upstreamRes.status === 502 ||
      upstreamRes.status === 503 ||
      upstreamRes.status === 504;
    console.error(
      `[meeting-minutes] Enrich HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
      errJson?.error?.message || 'unknown'
    );
    recordAiMetric('meeting', `enrich_upstream_${upstreamRes.status}`, params.startedAt);
    return aiJsonResponse(
      params.corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        retryable: isTransient,
        message: isTransient
          ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 원문 녹취록은 확보되었으니 잠시 후 다시 눌러 보충해 주세요.'
          : '녹음 대조 보충 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      },
      502
    );
  }

  const data = await upstreamRes.json();
  const cleanedJson = extractInteractionOutputText(data);
  if (!cleanedJson) {
    recordAiMetric('meeting', 'enrich_empty_output', params.startedAt);
    return aiJsonResponse(
      params.corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: '녹음 대조 결과를 생성하지 못했습니다.',
      },
      502
    );
  }

  const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
  const eventOpinionSupplements = Array.isArray(parsed.eventOpinionSupplements)
    ? parsed.eventOpinionSupplements
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => {
          const kindRaw = String(x.kind || 'GENERAL');
          const kind: 'FEEDBACK' | 'BRIEFING' | 'GENERAL' =
            kindRaw === 'FEEDBACK' || kindRaw === 'BRIEFING' ? kindRaw : 'GENERAL';
          return {
            eventId: typeof x.eventId === 'string' ? x.eventId.trim() : '',
            eventTitle: typeof x.eventTitle === 'string' ? x.eventTitle.trim() : '',
            kind,
            addition: typeof x.addition === 'string' ? x.addition.trim() : '',
          };
        })
        .filter((x) => Boolean(x.eventTitle && x.addition))
    : [];

  const roleNoteSupplements = Array.isArray(parsed.roleNoteSupplements)
    ? parsed.roleNoteSupplements
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          roleKey:
            typeof x.roleKey === 'string' && x.roleKey.trim()
              ? x.roleKey.trim()
              : '__common__',
          roleLabel:
            typeof x.roleLabel === 'string' && x.roleLabel.trim()
              ? x.roleLabel.trim()
              : '공통 · 기타',
          memoAddition:
            typeof x.memoAddition === 'string' ? x.memoAddition.trim() : '',
          checklistAdditions: sanitizeOutputStringList(x.checklistAdditions),
        }))
        .filter(
          (x) => Boolean(x.memoAddition) || x.checklistAdditions.length > 0
        )
    : [];

  const enrichProposal = {
    summaryAddition:
      typeof parsed.summaryAddition === 'string'
        ? parsed.summaryAddition.trim()
        : '',
    eventOpinionSupplements,
    etcAddition:
      typeof parsed.etcAddition === 'string' ? parsed.etcAddition.trim() : '',
    roleNoteSupplements,
    bodyAddition:
      typeof parsed.bodyAddition === 'string' ? parsed.bodyAddition.trim() : '',
    agendaAdditions: sanitizeOutputStringList(parsed.agendaAdditions),
    decisionAdditions: sanitizeOutputStringList(parsed.decisionAdditions),
    actionItemAdditions: Array.isArray(parsed.actionItemAdditions)
      ? parsed.actionItemAdditions
      : [],
    attendeeNames: sanitizeOutputStringList(parsed.attendeeNames),
    transcript: params.transcriptText || undefined,
  };

  const reportedModel = params.transcriptText
    ? `${params.transcribeModel || GEMINI_TRANSCRIBE_MODEL} + ${usedModel}`
    : usedModel;

  recordAiMetric('meeting', 'ok_enrich', params.startedAt);
  return aiJsonResponse(params.corsOrigin, {
    ok: true,
    stage: 'enriched',
    usedModel: reportedModel,
    transcriptionUsed: Boolean(params.transcriptText),
    enrichProposal,
  });
}

async function runDeepMinutesSynthesis(params: {
  corsOrigin: string | null;
  apiKey: string;
  meetingModel: string;
  metadataPromptLines: string[];
  transcriptText: string | null;
  transcribeModel?: string;
  fallbackAudioParts?: PreparedAudioPart[];
  startedAt: number;
}): Promise<Response> {
  const synthesisInput: string | InteractionInputPart[] = params.transcriptText
    ? [
        ...params.metadataPromptLines,
        '',
        '아래 [회의 녹취 원문]의 모든 논의 흐름, 의견·대안, 우려/이견, 구체적 수치(금액·일정·인원·장소), 결론 및 보류 사항을 누락 없이 반영하여 상세 회의록 JSON을 작성하세요.',
        '',
        '[회의 녹취 원문]',
        params.transcriptText,
      ].join('\n')
    : buildMultimodalFallbackInput(
        [
          ...params.metadataPromptLines,
          '',
          '첨부된 회의 녹음의 모든 논의 흐름, 의견·대안, 우려/이견, 구체적 수치(금액·일정·인원·장소), 결론 및 보류 사항을 누락 없이 반영하여 상세 회의록 JSON을 작성하세요.',
        ].join('\n'),
        params.fallbackAudioParts || []
      );

  const {
    response: upstreamRes,
    usedModel,
    attemptedModels,
  } = await executeGeminiWithModelCascade({
    preferredModel: params.meetingModel,
    feature: 'meeting',
    failoverChain: MEETING_GEMINI_FAILOVER_CHAIN,
    maxRounds: MEETING_CASCADE_MAX_ROUNDS,
    roundBackoffMs: MEETING_CASCADE_ROUND_BACKOFF_MS,
    perAttemptTimeoutMs: MEETING_PER_ATTEMPT_TIMEOUT_MS,
    maxTotalMs: MEETING_MAX_TOTAL_MS,
    invokeModel: (candidateModel, signal) =>
      callGeminiDeepMeetingMinutes({
        apiKey: params.apiKey,
        model: candidateModel,
        input: synthesisInput,
        signal,
      }),
  });

  if (!upstreamRes.ok) {
    const errJson = (await upstreamRes.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const isTransient =
      upstreamRes.status === 429 ||
      upstreamRes.status === 502 ||
      upstreamRes.status === 503 ||
      upstreamRes.status === 504;
    console.error(
      `[meeting-minutes] Gemini HTTP ${upstreamRes.status} after [${attemptedModels.join(' -> ')}]:`,
      errJson?.error?.message || 'unknown'
    );
    recordAiMetric('meeting', `upstream_${upstreamRes.status}`, params.startedAt);
    return aiJsonResponse(
      params.corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        retryable: isTransient,
        message: isTransient
          ? params.transcriptText
            ? 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 원문 녹취록은 확보되었으니 잠시 후 다시 눌러 이어서 생성해 주세요.'
            : 'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 약 10초 후 다시 시도해 주세요.'
          : '녹음 회의록 AI 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      },
      502
    );
  }

  const data = await upstreamRes.json();
  const cleanedJson = extractInteractionOutputText(data);
  if (!cleanedJson) {
    recordAiMetric('meeting', 'empty_output', params.startedAt);
    return aiJsonResponse(
      params.corsOrigin,
      {
        ok: false,
        code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
        message: '녹음 파일에서 회의 내용을 추출하지 못했습니다.',
      },
      502
    );
  }

  const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
  const discussionSections = parseDiscussionSections(parsed.discussionSections);
  const unresolvedIssues = sanitizeOutputStringList(parsed.unresolvedIssues);
  const parsedAgendaItems = sanitizeOutputStringList(parsed.agendaItems);
  const agendaItems =
    parsedAgendaItems.length > 0
      ? parsedAgendaItems
      : discussionSections.map((sec) => sec.topic).filter(Boolean);

  const formattedBody = formatDetailedMeetingBody({
    sections: discussionSections,
    unresolvedIssues,
    fallbackBody: typeof parsed.body === 'string' ? parsed.body : '',
  });

  const draft = {
    title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
    agendaItems,
    decisions: sanitizeOutputStringList(parsed.decisions),
    body: formattedBody,
    transcript: params.transcriptText || undefined,
    attendeeNames: sanitizeOutputStringList(parsed.attendeeNames),
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
  };

  const reportedModel = params.transcriptText
    ? `${params.transcribeModel || GEMINI_TRANSCRIBE_MODEL} + ${usedModel}`
    : usedModel;

  recordAiMetric(
    'meeting',
    params.transcriptText ? 'ok_two_stage' : 'ok_direct_fallback',
    params.startedAt
  );
  return aiJsonResponse(params.corsOrigin, {
    ok: true,
    stage: 'synthesized',
    usedModel: reportedModel,
    transcriptionUsed: Boolean(params.transcriptText),
    draft,
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return aiOptionsResponse(request);
}

/**
 * POST /api/ai/meeting-minutes
 * 1) action === 'init_upload': 대용량 오디오용 비공개 Vercel Blob 단기 업로드 토큰 발급
 * 2) action === 'transcribe': Stage 1 체크포인트 — 단일/다중 오디오 병렬 전사 후 원문 녹취록 확정 반환
 *    (미지원 코덱·전사 불가 시 기 업로드 리소스로 Stage 2 직접 멀티모달 자동 폴백)
 * 3) action === 'synthesize': Stage 2 체크포인트 — 확보된 원문 녹취록만으로 5종 독립 모델 풀 + 2라운드 백오프 심층 회의록 작성
 * 4) action === 'generate': 하위 호환 일괄 실행 (Stage 1 + Stage 2)
 */
export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const guard = await guardAiPostRequest(request);
  if ('response' in guard) {
    recordAiMetric('meeting', 'denied_or_unconfigured', startedAt);
    return guard.response;
  }

  const { corsOrigin, apiKey, meetingModel } = guard;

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
      console.error(
        '[meeting-minutes] Blob client token generation failed:',
        err
      );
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

  const scope = body.scope === 'EVENT_TF' ? 'EVENT_TF' : 'MONTHLY';
  const termName = sanitizeShortText(body.termName, '청년부');
  const eventTitle = sanitizeShortText(body.eventTitle, '청년부 행사');
  const meetingDate = sanitizeShortText(
    body.meetingDate,
    new Date().toISOString().slice(0, 10)
  );
  const rosterNames = sanitizeStringArray(body.rosterNames, MAX_ROSTER_COUNT);
  const eventTitles = sanitizeStringArray(body.eventTitles, MAX_EVENT_COUNT);
  const existingDraft = sanitizeExistingDraft(body.existingDraft);

  // Step B-2 (체크포인트 분리): 이미 확보된 원문 녹취록만으로 심층 회의록 구조화 또는 기존 초안 대조 보충
  if (action === 'synthesize') {
    const transcriptText =
      typeof body.transcript === 'string'
        ? body.transcript.trim().slice(0, MAX_STORED_TRANSCRIPT_CHARS)
        : '';
    if (!transcriptText) {
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
          message: '회의록으로 정리할 원문 녹취록이 없습니다.',
        },
        400
      );
    }

    const audioCount = Math.max(
      1,
      Math.min(MAX_AUDIO_FILE_COUNT, Math.round(Number(body.audioCount) || 1))
    );
    const metadataPromptLines = buildMetadataPromptLines({
      scope,
      termName,
      eventTitle,
      meetingDate,
      rosterNames,
      eventTitles,
      audioCount,
    });

    try {
      if (existingDraft) {
        return await runDeepMinutesEnrichment({
          corsOrigin,
          apiKey,
          meetingModel,
          scope,
          metadataPromptLines,
          existingDraft,
          transcriptText,
          startedAt,
        });
      }
      return await runDeepMinutesSynthesis({
        corsOrigin,
        apiKey,
        meetingModel,
        metadataPromptLines,
        transcriptText,
        startedAt,
      });
    } catch (err) {
      console.error('[meeting-minutes] Synthesize unexpected error:', err);
      recordAiMetric('meeting', 'synthesize_exception', startedAt);
      return aiJsonResponse(
        corsOrigin,
        {
          ok: false,
          code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
          retryable: true,
          message:
            '회의록 구조화 중 오류가 발생했습니다. 원문 녹취록은 확보되었으니 잠시 후 다시 시도해 주세요.',
        },
        500
      );
    }
  }

  // Step B-1 / Legacy Generate: 단일 또는 다중(최대 10개) 오디오 처리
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

  const metadataPromptLines = buildMetadataPromptLines({
    scope,
    termName,
    eventTitle,
    meetingDate,
    rosterNames,
    eventTitles,
    audioCount: audioItems.length,
  });

  const pendingBlobPaths = new Set(
    audioItems.map((item) => item.blobPathname).filter(Boolean)
  );
  const geminiTempFileNames: string[] = [];

  try {
    const hasDriveAudio = audioItems.some((item) => Boolean(item.driveFileId));
    let driveCallerCtx: Awaited<
      ReturnType<typeof resolveCallerWorkspaceContext>
    > | null = null;
    if (hasDriveAudio) {
      driveCallerCtx = await resolveCallerWorkspaceContext(request);
      if (!driveCallerCtx) {
        return aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'ACCESS_CODE_REQUIRED' satisfies AiApiErrorCode,
            message: '백업된 녹음 파일을 분석하려면 로그인이 필요합니다.',
          },
          401
        );
      }
      if (!driveCallerCtx.isApprovedMember) {
        return aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'FORBIDDEN_ORIGIN' satisfies AiApiErrorCode,
            message: '승인된 리더십 계정만 백업 녹음을 분석할 수 있습니다.',
          },
          403
        );
      }
    }

    const preparedParts: PreparedAudioPart[] = [];
    let totalUploadedBytes = 0;

    for (let idx = 0; idx < audioItems.length; idx++) {
      const item = audioItems[idx];
      const transcribeMimeType = resolveTranscribeAudioMimeType(item.mimeType);

      if (item.driveFileId && driveCallerCtx) {
        const driveScope = await classifyDriveResourceScope(
          item.driveFileId,
          driveCallerCtx.authSnap.fileId
        );
        if (!ALLOWED_AUDIO_DRIVE_SCOPES.has(driveScope)) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'FORBIDDEN_ORIGIN' satisfies AiApiErrorCode,
              message:
                '백업된 드라이브 녹음 파일에 접근할 수 없습니다. 파일을 내려받아 [녹음 올리기]로 첨부해 주세요.',
            },
            403
          );
        }

        const metaRes = await churchDriveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            item.driveFileId
          )}?fields=id,name,mimeType,size,trashed&supportsAllDrives=true&includeItemsFromAllDrives=true`
        );
        if (!metaRes.ok) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
              message:
                '백업된 녹음 파일이 삭제되었거나 찾을 수 없습니다.',
            },
            404
          );
        }
        const meta = (await metaRes.json()) as {
          id?: string;
          name?: string;
          mimeType?: string;
          size?: string | number;
          trashed?: boolean;
        };
        if (!meta?.id || meta.trashed) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'INVALID_PAYLOAD' satisfies AiApiErrorCode,
              message:
                '백업된 녹음 파일이 삭제되었거나 찾을 수 없습니다.',
            },
            404
          );
        }
        if (Number(meta.size || 0) > MAX_RESUMABLE_AUDIO_BYTES) {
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

        const mediaRes = await churchDriveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            item.driveFileId
          )}?alt=media&supportsAllDrives=true`
        );
        if (!mediaRes.ok) {
          return aiJsonResponse(
            corsOrigin,
            {
              ok: false,
              code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
              message: '백업된 녹음 파일 본문을 불러오지 못했습니다.',
            },
            502
          );
        }

        const audioBuffer = await mediaRes.arrayBuffer();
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

        const actualFileName = (meta.name || item.fileName).trim();
        const actualMimeType = normalizeAudioMimeType(
          actualFileName,
          meta.mimeType || item.mimeType
        );
        const actualTranscribeMime =
          resolveTranscribeAudioMimeType(actualMimeType);
        const uploadedGemini = await uploadBufferToGeminiFilesApi({
          apiKey,
          audioBuffer,
          mimeType: actualTranscribeMime || actualMimeType,
          displayName: actualFileName,
        });
        if (uploadedGemini.fileName) {
          geminiTempFileNames.push(uploadedGemini.fileName);
        }

        preparedParts.push({
          index: idx,
          total: audioItems.length,
          fileName: actualFileName,
          mimeType: actualMimeType,
          transcribeMimeType: actualTranscribeMime,
          fileUri: uploadedGemini.fileUri,
        });
      } else if (item.blobPathname) {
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
          mimeType: transcribeMimeType || item.mimeType,
          displayName: item.fileName,
        });
        if (uploadedGemini.fileName) {
          geminiTempFileNames.push(uploadedGemini.fileName);
        }

        preparedParts.push({
          index: idx,
          total: audioItems.length,
          fileName: item.fileName,
          mimeType: item.mimeType,
          transcribeMimeType,
          fileUri: uploadedGemini.fileUri,
        });
      } else {
        preparedParts.push({
          index: idx,
          total: audioItems.length,
          fileName: item.fileName,
          mimeType: item.mimeType,
          transcribeMimeType,
          audioBase64: item.audioBase64,
        });
      }
    }

    if (geminiTempFileNames.length > 0) {
      await Promise.all(
        geminiTempFileNames.map((fn) => waitUntilGeminiFileActive(apiKey, fn))
      );
    }

    // Stage 1: 전용 STT 모델(gemini-transcribe-1, verbatim 모드)로 모든 대화 원문 그대로 확보
    const customVocabulary = buildCustomVocabulary({
      rosterNames,
      eventTitles,
      eventTitle,
    });
    let transcribeResult = await transcribeAllAudioParts({
      apiKey,
      parts: preparedParts,
      customVocabulary,
    });

    if (!transcribeResult) {
      transcribeResult = await transcribePartsWithGeminiMultimodalFallback({
        apiKey,
        meetingModel,
        parts: preparedParts,
      }).catch((err) => {
        console.warn('[meeting-minutes] Multimodal verbatim fallback failed:', err);
        return null;
      });
    }

    const transcriptText = transcribeResult?.text || null;
    const usedTranscribeModel =
      transcribeResult?.model || GEMINI_TRANSCRIBE_MODEL;

    // 체크포인트 모드(`action: 'transcribe'`): 원문 녹취록 확보 즉시 확정 반환 (Stage 2 장애 시에도 전사 보존)
    if (action === 'transcribe') {
      if (transcriptText) {
        recordAiMetric('meeting', 'transcribe_ok', startedAt);
        return aiJsonResponse(corsOrigin, {
          ok: true,
          stage: 'transcribed',
          transcript: transcriptText,
          partCount: preparedParts.length,
          transcribeModel: usedTranscribeModel,
        });
      }
      if (body.transcribeOnly === true) {
        recordAiMetric('meeting', 'transcribe_only_failed', startedAt);
        return aiJsonResponse(
          corsOrigin,
          {
            ok: false,
            code: 'UPSTREAM_ERROR' satisfies AiApiErrorCode,
            retryable: true,
            message: '녹음 원문 전사에 실패했습니다. 잠시 후 다시 시도해 주세요.',
          },
          502
        );
      }
    }

    // Stage 2: 확보된 원문 녹취록(또는 미지원 포맷 시 기 업로드 오디오)으로 심층 회의록 구조화 / 기존 초안 대조 보충
    if (existingDraft) {
      return await runDeepMinutesEnrichment({
        corsOrigin,
        apiKey,
        meetingModel,
        scope,
        metadataPromptLines,
        existingDraft,
        transcriptText,
        transcribeModel: usedTranscribeModel,
        fallbackAudioParts: preparedParts,
        startedAt,
      });
    }
    return await runDeepMinutesSynthesis({
      corsOrigin,
      apiKey,
      meetingModel,
      metadataPromptLines,
      transcriptText,
      transcribeModel: usedTranscribeModel,
      fallbackAudioParts: preparedParts,
      startedAt,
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
