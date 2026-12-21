import { put as putClientBlob } from '@vercel/blob/client';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  MeetingAudioAttachment,
  MeetingEventOpinionKind,
  MeetingNoteScope,
} from '../types/domain';
import { getSupabaseEnvConfig } from './DataRepository';
import { readLocalFileHubBlob } from './FileHubAdapter';
import { IS_PRODUCTION_EDITION } from '../utils/appEdition';
import { getActiveGoogleAccessToken } from '../utils/googleAuthSession';
import {
  DEFAULT_UNIFIED_GEMINI_MODEL,
  getEffectiveAiAccessCode,
  getEffectiveUnifiedGeminiKey,
  loadUnifiedApiConfig,
  resolveAiEndpoint,
  sanitizeAiAccessCode,
} from '../utils/unifiedApiConfig';
import {
  AccessCodeErrorReason,
  ReceiptAccessCodeError,
} from '../finance/utils/receiptAiAnalyzer';

export const GEMINI_MEETING_MODEL = 'gemini-helium';
export const MAX_MEETING_AUDIO_FILES = 10;
export const MAX_TOTAL_MEETING_AUDIO_BYTES = 200 * 1024 * 1024;

const SERVER_INLINE_AUDIO_LIMIT_BYTES = 2_600_000; // 합산 ~3.5MB Base64 (Vercel 4.5MB 한도 이내)
const BLOB_MULTIPART_THRESHOLD_BYTES = 4_500_000; // 4.5MB 초과 시 자동 멀티파트 병렬 업로드
const GEMINI_INLINE_AUDIO_LIMIT_BYTES = 18 * 1024 * 1024; // 18 MB (로컬 키 직접 폴백용)
const GEMINI_FILE_POLL_INTERVAL_MS = 1500;
const GEMINI_FILE_POLL_MAX_ATTEMPTS = 20;
const CLIENT_SYNTHESIZE_AUTO_RETRY_DELAY_MS = 4500;
const CLIENT_SYNTHESIZE_MAX_ATTEMPTS = 2;
const ACCESS_CODE_HEADER = 'x-app-access-code';

export function normalizeMeetingAudioMimeType(
  fileName: string,
  rawMime?: string
): string {
  const lowerMime = (rawMime || '').trim().toLowerCase().split(';')[0].trim();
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

export type MeetingAiStage = 'uploading' | 'analyzing' | 'structuring' | 'done';

export interface MeetingAiDraftActionItem {
  text: string;
  ownerNameHint?: string;
  dueDate?: string;
}

export interface ExistingMeetingDraftContext {
  title?: string;
  summary?: string;
  body?: string;
  etcNotes?: string;
  agendaItems?: string[];
  decisions?: string[];
  eventOpinions?: Array<{
    eventId: string;
    eventTitle: string;
    kind: MeetingEventOpinionKind;
    opinion: string;
  }>;
  roleNotes?: Array<{
    roleKey: string;
    roleLabel: string;
    memo: string;
    checklist: string[];
  }>;
  actionItems?: MeetingAiDraftActionItem[];
}

export interface MeetingAiEventOpinionSupplement {
  eventId: string;
  eventTitle: string;
  kind: MeetingEventOpinionKind;
  addition: string;
}

export interface MeetingAiRoleNoteSupplement {
  roleKey: string;
  roleLabel: string;
  memoAddition?: string;
  checklistAdditions: string[];
}

export interface MeetingAiEnrichProposal {
  summaryAddition?: string;
  eventOpinionSupplements: MeetingAiEventOpinionSupplement[];
  etcAddition?: string;
  roleNoteSupplements: MeetingAiRoleNoteSupplement[];
  bodyAddition?: string;
  agendaAdditions: string[];
  decisionAdditions: string[];
  actionItemAdditions: MeetingAiDraftActionItem[];
  attendeeNames: string[];
  transcript?: string;
  modelUsed: string;
  sourceMode:
    | 'vercel_shared_gemini'
    | 'supabase_gemini'
    | 'direct_test_key'
    | 'local_demo_sim';
}

export interface MeetingAiDraft {
  title: string;
  summary: string;
  agendaItems: string[];
  decisions: string[];
  body: string;
  /** 1단계 전용 STT 전사 원문 녹취록 */
  transcript?: string;
  attendeeNames: string[];
  actionItems: MeetingAiDraftActionItem[];
  /** 기존 초안 대조 보충 모드에서 반환된 누락분 제안 */
  enrichProposal?: MeetingAiEnrichProposal;
  modelUsed: string;
  sourceMode:
    | 'vercel_shared_gemini'
    | 'supabase_gemini'
    | 'direct_test_key'
    | 'local_demo_sim';
}

export type MeetingAiRunMode = 'overwrite' | 'enrich' | 'transcribe_only';

export interface GenerateMeetingMinutesParams {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  scope: MeetingNoteScope;
  event?: EventItem;
  meetingDate: string;
  /** 순서가 정렬된 1~10개의 회의 녹음 파일 목록 */
  audioFiles: File[];
  /** 이미 Google Drive(또는 로컬 IndexedDB)에 백업된 녹음 파일 목록 (무재업로드 재분석용) */
  backedUpAudioAttachments?: MeetingAudioAttachment[];
  /** true이면 요약·구조화 없이 모든 대화 원문 그대로 전사만 수행 */
  transcribeOnly?: boolean;
  /** 하위 호환용 단일 파일(미지정 시 audioFiles 사용) */
  audioFile?: File;
  driveFileId?: string;
  /** 설정 시 기존 작성본과 녹음을 대조해 누락된 부분만 추출하는 하이브리드 보충 모드로 동작 */
  existingDraft?: ExistingMeetingDraftContext;
  /** 인라인 입력 시 즉시 검증할 부서 접근 코드 오버라이드 */
  accessCodeOverride?: string;
  temporaryTestApiKey?: string;
  /** 이전 시도에서 이미 확보된 1단계 전사 체크포인트 (설정 시 업로드·전사 생략) */
  cachedTranscript?: string;
  /** 1단계 전사가 완료되는 즉시 체크포인트 저장용 콜백 */
  onTranscriptReady?: (transcript: string) => void;
  onStageChange?: (stage: MeetingAiStage) => void;
  /** 다중 파일 업로드/분석 중 상세 진행 문구 콜백 */
  onProgressDetail?: (detail: string | null) => void;
}

const MEETING_ENRICH_FALLBACK_SCHEMA = {
  type: 'object',
  properties: {
    summaryAddition: { type: 'string' },
    eventOpinionSupplements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          eventId: { type: 'string' },
          eventTitle: { type: 'string' },
          kind: { type: 'string' },
          addition: { type: 'string' },
        },
        required: ['eventId', 'eventTitle', 'kind', 'addition'],
      },
    },
    etcAddition: { type: 'string' },
    roleNoteSupplements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          roleKey: { type: 'string' },
          roleLabel: { type: 'string' },
          memoAddition: { type: 'string' },
          checklistAdditions: { type: 'array', items: { type: 'string' } },
        },
        required: ['roleKey', 'roleLabel', 'memoAddition', 'checklistAdditions'],
      },
    },
    bodyAddition: { type: 'string' },
    agendaAdditions: { type: 'array', items: { type: 'string' } },
    decisionAdditions: { type: 'array', items: { type: 'string' } },
    actionItemAdditions: {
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
    attendeeNames: { type: 'array', items: { type: 'string' } },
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

async function uploadAudioToGeminiFilesApi(
  apiKey: string,
  file: File,
  mimeType: string
): Promise<GeminiUploadedFileRef> {
  const startRes = await fetch(
    'https://generativelanguage.googleapis.com/upload/v1beta/files',
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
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
      `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
      {
        headers: { 'x-goog-api-key': apiKey },
      }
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
      `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
      {
        method: 'DELETE',
        headers: { 'x-goog-api-key': apiKey },
      }
    );
  } catch {
    // ignore
  }
}

function resolveAudioFileList(params: GenerateMeetingMinutesParams): File[] {
  if (Array.isArray(params.audioFiles) && params.audioFiles.length > 0) {
    return params.audioFiles;
  }
  return params.audioFile ? [params.audioFile] : [];
}

function formatAudioFilesSummaryLabel(files: File[]): string {
  if (files.length === 0) return '녹음 파일';
  if (files.length === 1) return files[0].name;
  return `${files[0].name} 외 ${files.length - 1}건`;
}

function buildSimulatedEnrichProposal(
  params: GenerateMeetingMinutesParams
): MeetingAiEnrichProposal {
  const { snapshot, activeTerm, scope, event, meetingDate, existingDraft } = params;
  const files = resolveAudioFileList(params);
  const audioLabel =
    files.length > 1
      ? `${files[0]?.name || '녹음'} 외 ${files.length - 1}개`
      : files[0]?.name || '회의 녹음';
  const roster = snapshot.members.map((m) => m.name);
  const firstMember = roster[0] || '회장';
  const secondMember = roster[1] || '담당자';

  if (scope === 'MONTHLY') {
    const existingOpinions = existingDraft?.eventOpinions || [];
    const targetOp1 =
      existingOpinions.find((o) => !o.opinion.trim()) || existingOpinions[0];
    const targetOp2 =
      existingOpinions.find(
        (o) => o.eventId !== targetOp1?.eventId && o.kind === 'BRIEFING'
      ) || existingOpinions[1];

    const eventOpinionSupplements: MeetingAiEventOpinionSupplement[] = [];
    if (targetOp1) {
      eventOpinionSupplements.push({
        eventId: targetOp1.eventId,
        eventTitle: targetOp1.eventTitle,
        kind: targetOp1.kind,
        addition:
          targetOp1.kind === 'FEEDBACK'
            ? '참석 인원 집계와 정산 영수증 제출은 다음 주 수요일까지 완료하기로 합의함.'
            : '사전 홍보 일정과 필요 예산(예비비 포함)을 2주 전까지 확정해 임원단에 공유하기로 함.',
      });
    }
    if (targetOp2) {
      eventOpinionSupplements.push({
        eventId: targetOp2.eventId,
        eventTitle: targetOp2.eventTitle,
        kind: targetOp2.kind,
        addition: '현장 진행 인력 2명 추가 지원 요청이 접수되어 차주까지 배정 확정 예정.',
      });
    }

    return {
      summaryAddition:
        existingDraft?.summary?.trim()
          ? ''
          : '행사별 준비 마감과 예산·인력 지원 일정을 확정하고 정기 순번표 전달 체계를 재점검함.',
      eventOpinionSupplements,
      etcAddition:
        '정기 순번표 비가입 목원 차례는 담당 목자에게 3일 전 사전 알림으로 전달하기로 확인함.',
      roleNoteSupplements: [],
      bodyAddition: '',
      agendaAdditions: [],
      decisionAdditions: [
        '행사 정산 영수증은 행사 종료 후 7일 이내 회계 제출 기준 재확인',
      ],
      actionItemAdditions: [
        {
          text: `${targetOp1?.eventTitle || '예정 행사'} 세부 예산안 및 지원 인력 확정`,
          ownerNameHint: firstMember,
          dueDate: meetingDate,
        },
      ],
      attendeeNames: roster.slice(0, 6),
      transcript: `[녹음 원문 기록 · ${audioLabel}]\n${activeTerm.name} 월례회 녹음의 전체 발화가 원문 그대로 보관됩니다.`,
      modelUsed: `${GEMINI_MEETING_MODEL} (보충 체험)`,
      sourceMode: 'local_demo_sim',
    };
  }

  const existingRoles = existingDraft?.roleNotes || [];
  const primaryRole =
    existingRoles.find((r) => r.roleKey !== '__common__') || existingRoles[0];
  const secondaryRole = existingRoles.find(
    (r) => r.roleKey !== primaryRole?.roleKey && r.roleKey !== '__common__'
  );

  const roleNoteSupplements: MeetingAiRoleNoteSupplement[] = [];
  if (primaryRole) {
    roleNoteSupplements.push({
      roleKey: primaryRole.roleKey,
      roleLabel: primaryRole.roleLabel,
      memoAddition:
        '리허설 시작 30분 전 음향·동선 최종 점검을 진행하고 변동사항은 단톡방에 즉시 공유하기로 함.',
      checklistAdditions: [
        `${event?.title || '행사'} 최종 큐시트 및 준비물 체크`,
      ],
    });
  }
  if (secondaryRole) {
    roleNoteSupplements.push({
      roleKey: secondaryRole.roleKey,
      roleLabel: secondaryRole.roleLabel,
      memoAddition: '사전 신청 마감 3일 전 리마인드 공지를 1회 추가 발송하기로 합의.',
      checklistAdditions: ['사전 신청자 명단 확정 및 안내 발송'],
    });
  } else {
    roleNoteSupplements.push({
      roleKey: '__common__',
      roleLabel: '공통 · 기타',
      memoAddition: '행사 종료 후 7일 이내 영수증 정산 및 사진 자료실 업로드를 마무리하기로 함.',
      checklistAdditions: ['행사 후 정산 영수증 취합'],
    });
  }

  return {
    summaryAddition: existingDraft?.summary?.trim()
      ? ''
      : `${event?.title || 'TF 행사'} 역할별 마감 일정과 현장 리허설 기준을 합의함.`,
    eventOpinionSupplements: [],
    etcAddition: '',
    roleNoteSupplements,
    bodyAddition: '',
    agendaAdditions: [],
    decisionAdditions: [
      '당일 리허설은 행사 시작 1시간 전 전원 집합으로 확정',
    ],
    actionItemAdditions: [
      {
        text: `${event?.title || '행사'} 최종 준비물 및 예산 집행 확인`,
        ownerNameHint: secondMember,
        dueDate: event?.startDate || meetingDate,
      },
    ],
    attendeeNames: roster.slice(0, 5),
    transcript: `[녹음 전사 요약 · ${audioLabel}]\n${event?.title || 'TF'} 회의 녹음에서 역할별 누락된 체크 항목과 현장 합의 사항을 추출했습니다.`,
    modelUsed: `${GEMINI_MEETING_MODEL} (보충 체험)`,
    sourceMode: 'local_demo_sim',
  };
}

function buildSimulatedDemoDraft(
  params: GenerateMeetingMinutesParams
): MeetingAiDraft {
  const { snapshot, activeTerm, scope, event, meetingDate } = params;
  const files = resolveAudioFileList(params);
  const audioLabel = formatAudioFilesSummaryLabel(files);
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
      summary: `"${audioLabel}" 녹음 분석 결과: ${event.title}의 전체 진행 타임라인, 예산 집행 범위, 홍보 및 현장 역할 분담을 확정했습니다.`,
      agendaItems: [
        `${event.title} 세부 프로그램 및 진행 시간표 확정`,
        '예산 산출표 검토 및 임원(회계) 사전 승인 일정 확인',
        '홍보물 제작·공지 일정 및 현장 준비물 점검',
      ],
      decisions: [
        '행사 시작 30일 전 준비 착수, 종료 후 7일 이내 최종 정산 및 피드백 완료',
        `핵심 홍보물 초안은 ${subName} 담당으로 행사 2주 전까지 TF 공유`,
        '예산 및 장소 대관 확인은 임원 핸드오프 요청으로 일원화',
      ],
      body: [
        '### 1. 프로그램 및 일정 점검',
        `- 배경 및 현황: 녹음 파일(${audioLabel}) 기준으로 본 행사(${event.startDate}${event.endDate !== event.startDate ? ` ~ ${event.endDate}` : ''}) 진행 흐름을 점검함.`,
        '- 주요 논의 및 제시 의견',
        '  • 당일 동선과 프로그램 진행 순서를 시간대별로 확정하고, 리허설·현장 세팅 시간을 행사 시작 1시간 전으로 앞당겨 여유를 확보하기로 제안됨.',
        '- 결론 및 방향: 행사 시작 1시간 전 전원 집결 및 최종 리허설 진행 확정.',
        '',
        '### 2. 예산 및 임원 협업 사항',
        '- 주요 논의 및 제시 의견',
        '  • 예상 예산 범위 내에서 장소·다과·인쇄물 등 필수 항목을 우선 배정하고 영수증을 자료실 `예산·정산` 폴더에 취합하기로 논의함.',
        '- 결론 및 방향: 회계 핸드오프 요청으로 사전 예산 승인을 일원화함.',
        '',
        '### 3. 홍보 및 참여 독려',
        '- 주요 논의 및 제시 의견',
        '  • 목자 단톡방 공지 및 주일 예배 광고용 카드뉴스를 제작해 사전 신청률을 높이기로 의견이 모임.',
        '- 결론 및 방향: 행사 2주 전까지 홍보물 초안 공유.',
      ].join('\n'),
      transcript: `[샘플 전사 녹취 · ${audioLabel}]\n오늘은 ${event.title} 준비 일정과 예산, 홍보 역할을 정리하겠습니다. 당일 리허설은 행사 시작 1시간 전에 시작하고, 예산 산출표는 회계 쪽으로 먼저 공유해 승인받겠습니다. 홍보물 시안은 행사 2주 전까지 완성해서 목자 단톡방에 올리겠습니다.`,
      attendeeNames: attendees,
      actionItems: [
        {
          text: `${event.title} 세부 예산 산출표 작성 및 회계 핸드오프 요청`,
          ownerNameHint: leadName,
          dueDate: event.startDate,
        },
        {
          text: '포스터·카드뉴스 시안 제작 후 자료실 업로드',
          ownerNameHint: subName,
          dueDate: event.startDate,
        },
        {
          text: '행사 종료 후 7일 이내 영수증 취합 및 정산 보고',
          ownerNameHint: leadName,
          dueDate: event.endDate,
        },
      ],
      modelUsed: `${GEMINI_MEETING_MODEL} (샘플 체험)`,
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
    summary: `"${audioLabel}" 녹음 분석 결과: 다가오는 주요 행사(${upcomingTitles.join(', ') || '연간 사역'}) 준비 현황과 예산 집행, 정기 순번표(기도회·대표기도·간증) 일정을 점검·확정했습니다.`,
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
      '### 1. 사역 피드백 및 결산 공유',
      `- 녹음 파일(${audioLabel}) 기준, 직전 행사 진행 피드백과 참석 인원·예산 집행 결과를 전체 리더십과 공유함.`,
      '',
      '### 2. 다가오는 행사 TF 점검',
      ...(upcomingTitles.length > 0
        ? upcomingTitles.map(
            (title) => `- **${title}**: 준비 시작일과 행사 종료일 기준 타 행사와 겹치는 기간을 점검하고 필요 인력을 보완하기로 함.`
          )
        : ['- 다음 분기 예정 행사의 TF 배정과 준비 일정을 최종 확인함.']),
      '',
      '### 3. 정기 순번 및 전달 사항',
      '- 월말 기도회 및 주일 간증 순서를 정기 순번표 탭에 최신화하고, 목원 담당 회차는 목자가 직접 사전 연락하기로 함.',
    ].join('\n'),
    transcript: `[샘플 전사 녹취 · ${audioLabel}]\n${activeTerm.name} ${monthNum}월 월례회를 시작하겠습니다. 먼저 직전 행사 피드백과 결산 현황을 공유하고, 다가오는 행사 TF 준비 일정과 중첩 기간을 점검하겠습니다. 마지막으로 월말 기도회와 주일 대표기도·간증 순번을 확인하고 담당 목자님들께 사전 전달을 부탁드리겠습니다.`,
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
    modelUsed: `${GEMINI_MEETING_MODEL} (샘플 체험)`,
    sourceMode: 'local_demo_sim',
  };
}

/**
 * 단일 또는 다중 녹음 파일 업로드 → Gemini API(`gemini-helium` 주력 + 자동 페일오버) 통합 분석 → 구조화 회의록 초안 생성.
 * 0) 내장 샘플 버튼(`<= 64B` 더미 Blob)일 경우 즉시 시뮬레이션 초안 제공
 * 1) Supabase Edge Function 설정 시 호출
 * 2) Vercel 공용 AI 게이트웨이(`/api/ai/meeting-minutes` + 부서 접근 코드) 우선 호출
 * 3) 로컬 단독 개발(`vite`) 시 개인 키 폴백
 */
export async function generateMeetingMinutesFromAudio(
  params: GenerateMeetingMinutesParams
): Promise<MeetingAiDraft> {
  const initialLocalFiles = resolveAudioFileList(params);
  const rawBackedUp = (params.backedUpAudioAttachments || []).filter((att) =>
    Boolean(att.driveFileId?.trim())
  );

  // 로컬 데모 IndexedDB 백업(`localfile*`)은 브라우저에서 File로 복원하고, 실제 Google Drive ID는 서버로 직접 전달
  const restoredLocalFiles: File[] = [];
  const driveBackedUpAttachments: MeetingAudioAttachment[] = [];
  for (const att of rawBackedUp) {
    const id = att.driveFileId!.trim();
    if (id.startsWith('localfile')) {
      const blob = await readLocalFileHubBlob(id);
      if (blob) {
        const mimeType = normalizeMeetingAudioMimeType(att.fileName, blob.type);
        restoredLocalFiles.push(new File([blob], att.fileName, { type: mimeType }));
      }
    } else {
      driveBackedUpAttachments.push(att);
    }
  }

  const files = [...initialLocalFiles, ...restoredLocalFiles];
  const totalAudioCount = files.length + driveBackedUpAttachments.length;

  if (totalAudioCount === 0) {
    throw new Error('회의 녹음 파일(.m4a, .mp3, .wav 등)을 선택해 주세요.');
  }
  if (totalAudioCount > MAX_MEETING_AUDIO_FILES) {
    throw new Error(
      `녹음 파일은 한 번에 최대 ${MAX_MEETING_AUDIO_FILES}개까지 선택할 수 있습니다.`
    );
  }

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > MAX_TOTAL_MEETING_AUDIO_BYTES) {
    throw new Error('첨부된 녹음 파일의 합산 크기는 200MB 이하만 지원됩니다.');
  }

  // 0) 내장 '샘플 녹음으로 체험' 더미 파일 처리
  if (
    driveBackedUpAttachments.length === 0 &&
    files.length > 0 &&
    files.every((file) => file.size <= 64)
  ) {
    params.onStageChange?.('uploading');
    await new Promise((r) => window.setTimeout(r, 300));
    params.onStageChange?.('analyzing');
    await new Promise((r) => window.setTimeout(r, 420));
    params.onStageChange?.('structuring');
    await new Promise((r) => window.setTimeout(r, 300));
    params.onStageChange?.('done');
    if (params.transcribeOnly) {
      return {
        title: '',
        summary: '',
        agendaItems: [],
        decisions: [],
        body: '',
        transcript: `[샘플 원문 녹취록 · ${formatAudioFilesSummaryLabel(files)}]\n참석자 전체의 대화가 요약 없이 원문 그대로 기록됩니다.`,
        attendeeNames: [],
        actionItems: [],
        modelUsed: 'gemini-transcribe-1 (체험)',
        sourceMode: 'local_demo_sim',
      };
    }
    if (params.existingDraft) {
      const proposal = buildSimulatedEnrichProposal(params);
      return {
        title: params.existingDraft.title || '',
        summary: '',
        agendaItems: [],
        decisions: [],
        body: '',
        transcript: proposal.transcript,
        attendeeNames: proposal.attendeeNames,
        actionItems: [],
        enrichProposal: proposal,
        modelUsed: proposal.modelUsed,
        sourceMode: 'local_demo_sim',
      };
    }
    return buildSimulatedDemoDraft(params);
  }

  const cfg = getSupabaseEnvConfig();
  const rosterNames = params.snapshot.members.map((m) => m.name);
  const eventTitles = params.snapshot.events
    .filter((e) => e.termId === params.activeTerm.id)
    .map((e) => e.title);

  // 1) Supabase Edge Function 모드
  if (cfg.isConfigured && files.length > 0) {
    const primaryFile = files[0];
    params.onStageChange?.('uploading');
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });

    const audioBase64 = params.driveFileId
      ? undefined
      : await fileToBase64(primaryFile);

    params.onStageChange?.('analyzing');
    const { data, error } = await client.functions.invoke('meeting-ai', {
      body: {
        scope: params.scope,
        termName: params.activeTerm.name,
        eventTitle: params.event?.title,
        meetingDate: params.meetingDate,
        fileName: primaryFile.name,
        mimeType: normalizeMeetingAudioMimeType(primaryFile.name, primaryFile.type),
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

  const unifiedCfg = loadUnifiedApiConfig();
  const cleanAccessCode = sanitizeAiAccessCode(
    params.accessCodeOverride ?? getEffectiveAiAccessCode()
  );
  const resolvedLocalKey =
    params.temporaryTestApiKey?.trim() || getEffectiveUnifiedGeminiKey();

  // 2) Vercel 공용 AI 게이트웨이 우선 호출 (2단계 체크포인트 분리 · 무재업로드 복구 지원)
  try {
    const reqHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cleanAccessCode) {
      reqHeaders[ACCESS_CODE_HEADER] = cleanAccessCode;
    }
    const googleToken = getActiveGoogleAccessToken();
    if (googleToken) {
      reqHeaders.Authorization = `Bearer ${googleToken}`;
    }

    const endpointUrl = resolveAiEndpoint('/api/ai/meeting-minutes');
    const fetchCredentials: RequestCredentials =
      typeof window !== 'undefined' &&
      endpointUrl.startsWith('http') &&
      !endpointUrl.startsWith(window.location.origin)
        ? 'include'
        : 'same-origin';
    const parseEnrichResponse = (payload: {
      usedModel?: string;
      enrichProposal?: Record<string, unknown>;
    }): MeetingAiDraft => {
      const ep = payload.enrichProposal || {};
      const transcript =
        typeof ep.transcript === 'string' && ep.transcript.trim()
          ? ep.transcript.trim()
          : undefined;
      const proposal: MeetingAiEnrichProposal = {
        summaryAddition:
          typeof ep.summaryAddition === 'string' ? ep.summaryAddition.trim() : '',
        eventOpinionSupplements: Array.isArray(ep.eventOpinionSupplements)
          ? (ep.eventOpinionSupplements as MeetingAiEventOpinionSupplement[])
          : [],
        etcAddition:
          typeof ep.etcAddition === 'string' ? ep.etcAddition.trim() : '',
        roleNoteSupplements: Array.isArray(ep.roleNoteSupplements)
          ? (ep.roleNoteSupplements as MeetingAiRoleNoteSupplement[])
          : [],
        bodyAddition:
          typeof ep.bodyAddition === 'string' ? ep.bodyAddition.trim() : '',
        agendaAdditions: Array.isArray(ep.agendaAdditions)
          ? (ep.agendaAdditions as string[])
          : [],
        decisionAdditions: Array.isArray(ep.decisionAdditions)
          ? (ep.decisionAdditions as string[])
          : [],
        actionItemAdditions: Array.isArray(ep.actionItemAdditions)
          ? (ep.actionItemAdditions as MeetingAiDraftActionItem[])
          : [],
        attendeeNames: Array.isArray(ep.attendeeNames)
          ? (ep.attendeeNames as string[])
          : [],
        transcript,
        modelUsed: payload.usedModel || GEMINI_MEETING_MODEL,
        sourceMode: 'vercel_shared_gemini',
      };
      return {
        title: params.existingDraft?.title || '',
        summary: '',
        agendaItems: [],
        decisions: [],
        body: '',
        transcript,
        attendeeNames: proposal.attendeeNames,
        actionItems: [],
        enrichProposal: proposal,
        modelUsed: proposal.modelUsed,
        sourceMode: 'vercel_shared_gemini',
      };
    };

    const parseDraftResponse = (payload: {
      usedModel?: string;
      draft?: Record<string, unknown>;
    }): MeetingAiDraft => {
      const d = payload.draft || {};
      const transcript =
        typeof d.transcript === 'string' && d.transcript.trim()
          ? d.transcript.trim()
          : undefined;
      return {
        title: String(d.title || ''),
        summary: String(d.summary || ''),
        agendaItems: Array.isArray(d.agendaItems)
          ? (d.agendaItems as string[])
          : [],
        decisions: Array.isArray(d.decisions)
          ? (d.decisions as string[])
          : [],
        body: String(d.body || ''),
        transcript,
        attendeeNames: Array.isArray(d.attendeeNames)
          ? (d.attendeeNames as string[])
          : [],
        actionItems: Array.isArray(d.actionItems)
          ? (d.actionItems as MeetingAiDraftActionItem[])
          : [],
        modelUsed: payload.usedModel || GEMINI_MEETING_MODEL,
        sourceMode: 'vercel_shared_gemini',
      };
    };

    const throwIfUnauthorized = async (res: Response, isJson: boolean) => {
      if (res.status === 401 && isJson) {
        const errData = (await res.json()) as {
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
    };

    let confirmedTranscript = params.transcribeOnly
      ? ''
      : params.cachedTranscript?.trim() || '';
    let confirmedTranscribeModel = 'gemini-transcribe-1';

    // Stage 1: 체크포인트 녹취록이 없을 때만 업로드/백업참조 및 원문 전사 실행
    if (!confirmedTranscript) {
      params.onStageChange?.('uploading');
      const useBlobRelay = totalBytes > SERVER_INLINE_AUDIO_LIMIT_BYTES;

      const preparedAudioItems: Array<{
        fileName: string;
        mimeType: string;
        audioBase64?: string;
        blobPathname?: string;
        driveFileId?: string;
      }> = driveBackedUpAttachments.map((att) => ({
        fileName: att.fileName,
        mimeType: normalizeMeetingAudioMimeType(att.fileName, ''),
        driveFileId: att.driveFileId!.trim(),
      }));

      if (files.length === 0 && driveBackedUpAttachments.length > 0) {
        params.onProgressDetail?.('백업된 녹음 불러오는 중...');
      }

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const mimeType = normalizeMeetingAudioMimeType(file.name, file.type);

        if (useBlobRelay) {
          if (totalAudioCount > 1) {
            params.onProgressDetail?.(
              `녹음 업로드 준비 중 (${idx + 1}/${files.length})`
            );
          }

          const initRes = await fetch(endpointUrl, {
            method: 'POST',
            credentials: fetchCredentials,
            headers: reqHeaders,
            body: JSON.stringify({
              action: 'init_upload',
              fileName: file.name,
              mimeType,
              fileSize: file.size,
            }),
          });

          const initCt = initRes.headers.get('content-type') || '';
          const initIsJson = initCt.includes('application/json');
          await throwIfUnauthorized(initRes, initIsJson);

          if (!initRes.ok || !initIsJson) {
            if (initRes.status === 404 || !initIsJson) {
              throw new Error('LOCAL_PROXY_UNAVAILABLE');
            }
            const errData = (await initRes.json().catch(() => ({}))) as {
              message?: string;
            };
            throw new Error(
              errData.message || '대용량 녹음 파일 업로드 준비에 실패했습니다.'
            );
          }

          const initPayload = (await initRes.json()) as {
            ok?: boolean;
            blobPathname?: string;
            clientToken?: string;
            message?: string;
          };
          if (
            !initPayload.ok ||
            !initPayload.blobPathname ||
            !initPayload.clientToken
          ) {
            throw new Error(initPayload.message || '업로드 토큰 발급에 실패했습니다.');
          }

          const uploadedBlob = await putClientBlob(
            initPayload.blobPathname,
            file,
            {
              access: 'private',
              token: initPayload.clientToken,
              contentType: mimeType,
              multipart: file.size > BLOB_MULTIPART_THRESHOLD_BYTES,
              onUploadProgress: (evt) => {
                const pct = Math.min(100, Math.max(0, Math.round(evt.percentage)));
                params.onProgressDetail?.(
                  files.length > 1
                    ? `녹음 전송 중 (${idx + 1}/${files.length}) · ${pct}%`
                    : `녹음 전송 중 · ${pct}%`
                );
              },
            }
          );

          preparedAudioItems.push({
            fileName: file.name,
            mimeType,
            blobPathname: uploadedBlob.pathname,
          });
        } else {
          if (files.length > 1) {
            params.onProgressDetail?.(
              `녹음 준비 중 (${idx + 1}/${files.length})`
            );
          }
          preparedAudioItems.push({
            fileName: file.name,
            mimeType,
            audioBase64: await fileToBase64(file),
          });
        }
      }

      params.onStageChange?.('analyzing');
      params.onProgressDetail?.(
        totalAudioCount > 1
          ? `${totalAudioCount}개 녹음 모든 대화 원문 그대로 전사 중...`
          : '모든 대화 원문 그대로 전사 중...'
      );

      const transcribeRes = await fetch(endpointUrl, {
        method: 'POST',
        credentials: fetchCredentials,
        headers: reqHeaders,
        body: JSON.stringify({
          action: 'transcribe',
          transcribeOnly: Boolean(params.transcribeOnly),
          audioItems: preparedAudioItems,
          scope: params.scope,
          termName: params.activeTerm.name,
          eventTitle: params.event?.title,
          meetingDate: params.meetingDate,
          rosterNames,
          eventTitles,
          ...(params.existingDraft ? { existingDraft: params.existingDraft } : {}),
        }),
      });

      const trCt = transcribeRes.headers.get('content-type') || '';
      const trIsJson = trCt.includes('application/json');
      await throwIfUnauthorized(transcribeRes, trIsJson);

      if (transcribeRes.ok && trIsJson) {
        const trPayload = (await transcribeRes.json()) as {
          ok?: boolean;
          stage?: 'transcribed' | 'synthesized' | 'enriched';
          transcript?: string;
          transcribeModel?: string;
          usedModel?: string;
          draft?: Record<string, unknown>;
          enrichProposal?: Record<string, unknown>;
        };

        // 미지원 코덱 등으로 서버가 즉시 직접 멀티모달 보충/생성을 완료한 경우
        if (!params.transcribeOnly && trPayload.ok && trPayload.enrichProposal) {
          params.onStageChange?.('structuring');
          params.onProgressDetail?.(null);
          await new Promise((r) => window.setTimeout(r, 150));
          params.onStageChange?.('done');
          return parseEnrichResponse(trPayload);
        }
        if (!params.transcribeOnly && trPayload.ok && trPayload.draft) {
          params.onStageChange?.('structuring');
          params.onProgressDetail?.(null);
          await new Promise((r) => window.setTimeout(r, 150));
          params.onStageChange?.('done');
          return parseDraftResponse(trPayload);
        }

        if (trPayload.ok && trPayload.transcript?.trim()) {
          confirmedTranscript = trPayload.transcript.trim();
          confirmedTranscribeModel =
            trPayload.transcribeModel || confirmedTranscribeModel;
          params.onTranscriptReady?.(confirmedTranscript);
          if (params.transcribeOnly) {
            params.onProgressDetail?.(null);
            params.onStageChange?.('done');
            return {
              title: '',
              summary: '',
              agendaItems: [],
              decisions: [],
              body: '',
              transcript: confirmedTranscript,
              attendeeNames: [],
              actionItems: [],
              modelUsed: confirmedTranscribeModel,
              sourceMode: 'vercel_shared_gemini',
            };
          }
        } else if (params.transcribeOnly) {
          throw new Error('녹음 원문 전사에 실패했습니다. 잠시 후 다시 시도해 주세요.');
        }
      } else {
        const canFallback =
          resolvedLocalKey &&
          (transcribeRes.status === 404 ||
            transcribeRes.status === 503 ||
            !trIsJson);
        if (canFallback) {
          throw new Error('LOCAL_PROXY_UNAVAILABLE');
        }
        if (trIsJson) {
          const errData = (await transcribeRes.json().catch(() => ({}))) as {
            message?: string;
          };
          throw new Error(
            errData.message || '녹음 전사에 실패했습니다. 잠시 후 다시 시도해 주세요.'
          );
        }
        throw new Error('회의록 AI 서버에 연결할 수 없습니다.');
      }
    }

    // Stage 2: 확보된 원문 녹취록만으로 심층 회의록 구조화 (일시 혼잡 시 자동 1회 백오프 재시도)
    if (confirmedTranscript) {
      params.onStageChange?.('structuring');

      let lastErrorMessage =
        '회의록 AI 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.';

      for (let attempt = 1; attempt <= CLIENT_SYNTHESIZE_MAX_ATTEMPTS; attempt++) {
        params.onProgressDetail?.(
          attempt === 1
            ? '전사 완료 · 상세 회의록 작성 중...'
            : 'AI 서버 혼잡 · 확보된 녹취록으로 자동 재시도 중...'
        );

        const synRes = await fetch(endpointUrl, {
          method: 'POST',
          credentials: fetchCredentials,
          headers: reqHeaders,
          body: JSON.stringify({
            action: 'synthesize',
            transcript: confirmedTranscript,
            audioCount: totalAudioCount,
            scope: params.scope,
            termName: params.activeTerm.name,
            eventTitle: params.event?.title,
            meetingDate: params.meetingDate,
            rosterNames,
            eventTitles,
            ...(params.existingDraft
              ? { existingDraft: params.existingDraft }
              : {}),
          }),
        });

        const synCt = synRes.headers.get('content-type') || '';
        const synIsJson = synCt.includes('application/json');
        await throwIfUnauthorized(synRes, synIsJson);

        if (synRes.ok && synIsJson) {
          const synPayload = (await synRes.json()) as {
            ok?: boolean;
            usedModel?: string;
            draft?: Record<string, unknown>;
            enrichProposal?: Record<string, unknown>;
          };
          if (synPayload.ok && synPayload.enrichProposal) {
            params.onProgressDetail?.(null);
            params.onStageChange?.('done');
            return parseEnrichResponse(synPayload);
          }
          if (synPayload.ok && synPayload.draft) {
            params.onProgressDetail?.(null);
            params.onStageChange?.('done');
            return parseDraftResponse(synPayload);
          }
        }

        const errData = synIsJson
          ? ((await synRes.json().catch(() => ({}))) as {
              message?: string;
              retryable?: boolean;
            })
          : {};
        lastErrorMessage =
          errData.message ||
          'Google AI 서버 요청이 일시적으로 몰리고 있습니다. 원문 녹취록은 확보되었으니 잠시 후 다시 눌러 이어서 생성해 주세요.';

        const shouldAutoRetry =
          attempt < CLIENT_SYNTHESIZE_MAX_ATTEMPTS &&
          (errData.retryable ||
            synRes.status === 429 ||
            synRes.status === 502 ||
            synRes.status === 503 ||
            synRes.status === 504);

        if (shouldAutoRetry) {
          params.onProgressDetail?.(
            'AI 서버 일시 혼잡 · 4초 후 전사본으로 재시도합니다...'
          );
          await new Promise((r) =>
            window.setTimeout(r, CLIENT_SYNTHESIZE_AUTO_RETRY_DELAY_MS)
          );
          continue;
        }

        throw new Error(lastErrorMessage);
      }

      throw new Error(lastErrorMessage);
    }
  } catch (err) {
    if (err instanceof ReceiptAccessCodeError) {
      throw err;
    }
    const isLocalUnavailable =
      err instanceof Error && err.message === 'LOCAL_PROXY_UNAVAILABLE';
    if (!resolvedLocalKey && !isLocalUnavailable) {
      throw err instanceof Error
        ? err
        : new Error('회의록 AI 분석 중 오류가 발생했습니다.');
    }
  }

  // 3) 로컬 개발 환경용 개인 API 키 폴백 (다중 파일 지원)
  if (resolvedLocalKey && files.length > 0) {
    const selectedModel =
      unifiedCfg.geminiModel && unifiedCfg.geminiModel !== DEFAULT_UNIFIED_GEMINI_MODEL
        ? unifiedCfg.geminiModel
        : GEMINI_MEETING_MODEL;
    params.onStageChange?.('uploading');

    const scopeLabel =
      params.scope === 'EVENT_TF'
        ? `행사 TF 내부 회의 (${params.event?.title || '청년부 행사'})`
        : '청년부 전체 월례회';

    const isTranscribeOnly = Boolean(params.transcribeOnly);
    const isEnrichMode = !isTranscribeOnly && Boolean(params.existingDraft);
    const promptText = isTranscribeOnly
      ? [
          '당신은 속기사입니다. 절대로 요약·축약·생략·윤문·불릿 정리·재구성을 하지 마세요.',
          '첨부된 녹음에 들리는 모든 발화와 대화를 처음부터 끝까지 말한 그대로 빠짐없이 한국어 원문 텍스트로 기록하세요.',
          `- 청년부 리더 명단(호명 표기 참고): ${rosterNames.join(', ')}`,
          `- 주요 행사 목록(명칭 표기 참고): ${eventTitles.join(', ')}`,
          files.length > 1
            ? `- 총 ${files.length}개의 분할 녹음이 시간 순서대로 첨부되어 있습니다. 각 파트를 순서대로 빠짐없이 전사하세요.`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : isEnrichMode
      ? [
          '당신은 한국 교회 청년부의 전문 서기 검수자입니다. 아래 [기존 회의록 초안]과 첨부된 녹음 파일을 대조해, 기존 초안에 빠진 누락 의견·수치·결정사항·체크리스트·후속 할 일만 항목별로 추출해 JSON으로 반환하세요. 이미 적힌 내용은 중복 출력하지 마세요.',
          `- 회의 구분: ${scopeLabel} / 회기: ${params.activeTerm.name} / 일자: ${params.meetingDate}`,
          `- 청년부 리더 명단: ${rosterNames.join(', ')}`,
          `- 주요 행사 목록: ${eventTitles.join(', ')}`,
          `[기존 회의록 초안 JSON]\n${JSON.stringify(params.existingDraft)}`,
        ].join('\n')
      : [
          '당신은 한국 교회 청년부의 전문 서기입니다. 첨부된 녹음 파일을 듣고 과도하게 축약하지 말고 안건별 배경, 제시된 의견·대안, 우려/이견, 구체적 수치(금액·일정·인원·장소), 최종 결론 및 보류 사항까지 상세하게 한국어 회의록 JSON으로 작성해 주세요.',
          `- 회의 구분: ${scopeLabel} / 회기: ${params.activeTerm.name} / 일자: ${params.meetingDate}`,
          `- 청년부 리더 명단: ${rosterNames.join(', ')}`,
          `- 주요 행사 목록: ${eventTitles.join(', ')}`,
          files.length > 1
            ? `- 총 ${files.length}개의 분할 녹음이 시간 순서대로 첨부되어 있습니다. 모든 파트를 종합해 하나의 상세 회의록으로 정리하세요.`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

    const uploadedTempFiles: GeminiUploadedFileRef[] = [];
    try {
      const requestParts: Array<
        | { text: string }
        | { file_data: { mime_type: string; file_uri: string } }
        | { inline_data: { mime_type: string; data: string } }
      > = [{ text: promptText }];

      const useFilesApi = totalBytes > GEMINI_INLINE_AUDIO_LIMIT_BYTES;

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const mimeType = normalizeMeetingAudioMimeType(file.name, file.type);
        if (files.length > 1) {
          requestParts.push({
            text: `[녹음 파트 ${idx + 1}/${files.length}] 파일명: ${file.name}`,
          });
        }
        if (useFilesApi) {
          const uploaded = await uploadAudioToGeminiFilesApi(
            resolvedLocalKey,
            file,
            mimeType
          );
          uploadedTempFiles.push(uploaded);
          requestParts.push({
            file_data: {
              mime_type: mimeType,
              file_uri: uploaded.uri,
            },
          });
        } else {
          requestParts.push({
            inline_data: {
              mime_type: mimeType,
              data: await fileToBase64(file),
            },
          });
        }
      }

      params.onStageChange?.('analyzing');
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        selectedModel
      )}:generateContent`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': resolvedLocalKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: requestParts,
            },
          ],
          generationConfig: isTranscribeOnly
            ? {
                ...(selectedModel === 'gemini-helium' ||
                selectedModel.startsWith('gemini-4-')
                  ? { thinkingConfig: { thinkingLevel: 'low' } }
                  : {}),
              }
            : {
                responseMimeType: 'application/json',
                responseSchema: isEnrichMode
                  ? MEETING_ENRICH_FALLBACK_SCHEMA
                  : MEETING_MINUTES_JSON_SCHEMA,
              },
        }),
      });

      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(
          `Gemini API 호출 실패: ${json.error?.message || resp.status}`
        );
      }

      const parts: Array<{ text?: string; thought?: boolean }> =
        json?.candidates?.[0]?.content?.parts || [];
      const nonThoughtPart = [...parts]
        .reverse()
        .find((p) => !p.thought && typeof p.text === 'string' && p.text.trim());
      const rawText = (nonThoughtPart?.text || parts?.[0]?.text || '').trim();

      if (isTranscribeOnly) {
        if (!rawText) {
          throw new Error('녹음 원문 전사 결과가 비어 있습니다.');
        }
        params.onTranscriptReady?.(rawText);
        params.onStageChange?.('done');
        return {
          title: '',
          summary: '',
          agendaItems: [],
          decisions: [],
          body: '',
          transcript: rawText,
          attendeeNames: [],
          actionItems: [],
          modelUsed: selectedModel,
          sourceMode: 'direct_test_key',
        };
      }

      params.onStageChange?.('structuring');
      const text = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(text);
      params.onStageChange?.('done');

      if (isEnrichMode) {
        const proposal: MeetingAiEnrichProposal = {
          summaryAddition: String(parsed.summaryAddition || '').trim(),
          eventOpinionSupplements: Array.isArray(parsed.eventOpinionSupplements)
            ? parsed.eventOpinionSupplements
            : [],
          etcAddition: String(parsed.etcAddition || '').trim(),
          roleNoteSupplements: Array.isArray(parsed.roleNoteSupplements)
            ? parsed.roleNoteSupplements
            : [],
          bodyAddition: String(parsed.bodyAddition || '').trim(),
          agendaAdditions: Array.isArray(parsed.agendaAdditions)
            ? parsed.agendaAdditions
            : [],
          decisionAdditions: Array.isArray(parsed.decisionAdditions)
            ? parsed.decisionAdditions
            : [],
          actionItemAdditions: Array.isArray(parsed.actionItemAdditions)
            ? parsed.actionItemAdditions
            : [],
          attendeeNames: Array.isArray(parsed.attendeeNames)
            ? parsed.attendeeNames
            : [],
          modelUsed: selectedModel,
          sourceMode: 'direct_test_key',
        };
        return {
          title: params.existingDraft?.title || '',
          summary: '',
          agendaItems: [],
          decisions: [],
          body: '',
          attendeeNames: proposal.attendeeNames,
          actionItems: [],
          enrichProposal: proposal,
          modelUsed: selectedModel,
          sourceMode: 'direct_test_key',
        };
      }

      return {
        title: String(parsed.title || ''),
        summary: String(parsed.summary || ''),
        agendaItems: Array.isArray(parsed.agendaItems) ? parsed.agendaItems : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        body: String(parsed.body || ''),
        attendeeNames: Array.isArray(parsed.attendeeNames) ? parsed.attendeeNames : [],
        actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
        modelUsed: selectedModel,
        sourceMode: 'direct_test_key',
      };
    } finally {
      if (uploadedTempFiles.length > 0) {
        await Promise.allSettled(
          uploadedTempFiles
            .filter((f) => Boolean(f.name))
            .map((f) => deleteGeminiUploadedFile(resolvedLocalKey, f.name))
        );
      }
    }
  }

  if (IS_PRODUCTION_EDITION) {
    throw new Error('회의록 AI 서버에 연결할 수 없습니다. 부서 접근 코드를 확인해 주세요.');
  }

  params.onStageChange?.('uploading');
  await new Promise((r) => window.setTimeout(r, 380));
  params.onStageChange?.('analyzing');
  await new Promise((r) => window.setTimeout(r, 520));
  params.onStageChange?.('structuring');
  await new Promise((r) => window.setTimeout(r, 380));
  params.onStageChange?.('done');

  if (params.transcribeOnly) {
    return {
      title: '',
      summary: '',
      agendaItems: [],
      decisions: [],
      body: '',
      transcript: `[녹음 원문 기록 · ${formatAudioFilesSummaryLabel(files)}]\n모든 대화가 요약 없이 원문 그대로 기록됩니다.`,
      attendeeNames: [],
      actionItems: [],
      modelUsed: 'gemini-transcribe-1 (체험)',
      sourceMode: 'local_demo_sim',
    };
  }

  if (params.existingDraft) {
    const proposal = buildSimulatedEnrichProposal(params);
    return {
      title: params.existingDraft.title || '',
      summary: '',
      agendaItems: [],
      decisions: [],
      body: '',
      transcript: proposal.transcript,
      attendeeNames: proposal.attendeeNames,
      actionItems: [],
      enrichProposal: proposal,
      modelUsed: proposal.modelUsed,
      sourceMode: 'local_demo_sim',
    };
  }

  return buildSimulatedDemoDraft(params);
}
