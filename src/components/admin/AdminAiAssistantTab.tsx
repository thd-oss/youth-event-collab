import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  EyeOff,
  ListChecks,
  Loader2,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { AppSnapshot, FiscalTerm, Member } from '../../types/domain';
import { createId } from '../../utils/scheduleEngine';
import { getNextOrTodaySundayIso } from '../../utils/runSheetUtils';
import { todayPlainDateIso } from '../../utils/temporalBridge';
import {
  buildCollabKnowledgeContext,
  CollabAiContextScopeKey,
  DEFAULT_COLLAB_AI_SCOPES,
} from '../../utils/collabAiContextBuilder';
import {
  AiRunSheetProposal,
  askCollabAssistant,
  CollabAiChatMessage,
  extractAnnouncementDraft,
  extractRunSheetProposalFromReply,
} from '../../utils/collabAiAssistant';
import {
  RunSheetAiImportModal,
  RunSheetAiImportPayloadItem,
} from './RunSheetAiImportModal';
import {
  saveUnifiedApiConfig,
  useUnifiedApiConfig,
} from '../../utils/unifiedApiConfig';
import { ReceiptAccessCodeError } from '../../finance/utils/receiptAiAnalyzer';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  SectionHeader,
} from '../UiPrimitives';

interface AdminAiAssistantTabProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  currentMember: Member;
  onCreateAnnouncement?: (draft: { title: string; body: string }) => void;
  onImportRunSheetItems?: (
    dateIso: string,
    items: RunSheetAiImportPayloadItem[]
  ) => void;
  onOpenHome?: () => void;
  onToast: (message: string) => void;
}

const SCOPE_LABELS: Array<{ key: CollabAiContextScopeKey; label: string }> = [
  { key: 'events', label: '행사·TF·업무' },
  { key: 'orgChart', label: '조직도' },
  { key: 'rotations', label: '순번표' },
  { key: 'meetings', label: '회의록' },
  { key: 'bylaws', label: '회칙' },
];

const QUICK_PROMPTS: ReadonlyArray<{ title: string; prompt: string }> = [
  {
    title: '이번 달 주보·카톡 광고',
    prompt: '이번 달 예정된 행사 일정을 바탕으로 주보·카카오톡 공유용 광고 문구를 깔끔하게 작성해줘.',
  },
  {
    title: '다가오는 행사·TF 현황',
    prompt: '가장 가까운 행사 3개의 일정, 장소, TF 배정 인원과 미완료 업무를 요약해줘.',
  },
  {
    title: '다가오는 주일 런시트 정리',
    prompt: '다가오는 주일 예정 행사와 순번표를 확인해서 예배 전·예배 중·예배 후 당일 런시트 체크리스트를 정리해줘.',
  },
  {
    title: '회칙 기준 확인',
    prompt: '청년부 회칙에서 임원 선거 자격과 회비·경조사 기준을 요약해줘.',
  },
];

function getStorageKey(termId: string): string {
  return `deungju_admin_ai_chat_v1_${termId}`;
}

function loadStoredMessages(termId: string): CollabAiChatMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(getStorageKey(termId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CollabAiChatMessage[]) : [];
  } catch {
    return [];
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  document.body.appendChild(ta);
  try {
    ta.select();
    ta.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}

export const AdminAiAssistantTab: React.FC<AdminAiAssistantTabProps> = ({
  snapshot,
  activeTerm,
  currentMember,
  onCreateAnnouncement,
  onImportRunSheetItems,
  onOpenHome,
  onToast,
}) => {
  const [unifiedApi] = useUnifiedApiConfig();
  const [messages, setMessages] = useState<CollabAiChatMessage[]>(() =>
    loadStoredMessages(activeTerm.id)
  );
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [scopePanelOpen, setScopePanelOpen] = useState(false);
  const [scopes, setScopes] = useState<Record<CollabAiContextScopeKey, boolean>>(
    DEFAULT_COLLAB_AI_SCOPES
  );
  const [includeTranscripts, setIncludeTranscripts] = useState(false);
  const [needsAccessCode, setNeedsAccessCode] = useState(false);
  const [accessCodeDraft, setAccessCodeDraft] = useState(
    () => unifiedApi.aiAccessCode || ''
  );
  const [pendingRetryPrompt, setPendingRetryPrompt] = useState<string | null>(
    null
  );
  const [importProposal, setImportProposal] =
    useState<AiRunSheetProposal | null>(null);
  const [lastImportedDateIso, setLastImportedDateIso] = useState<string | null>(
    null
  );

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const todayIso = todayPlainDateIso();

  useEffect(() => {
    setMessages(loadStoredMessages(activeTerm.id));
    setError(null);
    setPendingRetryPrompt(null);
  }, [activeTerm.id]);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        getStorageKey(activeTerm.id),
        JSON.stringify(messages.slice(-30))
      );
    } catch {
      // ignore storage quota errors
    }
  }, [activeTerm.id, messages]);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, loading]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const contextSummary = useMemo(
    () =>
      buildCollabKnowledgeContext({
        snapshot,
        activeTerm,
        currentMember,
        todayIso,
        options: {
          scopes,
          includeMeetingTranscripts: includeTranscripts,
        },
      }),
    [snapshot, activeTerm, currentMember, todayIso, scopes, includeTranscripts]
  );

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  };

  const handleCopyMessage = async (msg: CollabAiChatMessage, textOverride?: string) => {
    const ok = await copyTextSafe(textOverride ?? msg.text);
    if (!ok) {
      onToast('클립보드 복사에 실패했습니다.');
      return;
    }
    setCopiedId(msg.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
      copiedTimerRef.current = null;
    }, 2000);
    onToast('답변을 복사했습니다.');
  };

  const handleSend = async (
    rawPrompt?: string,
    accessCodeOverride?: string,
    reuseLastUserMessage = false
  ) => {
    const prompt = (rawPrompt ?? input).trim();
    if (!prompt || loading) return;

    const historyBase = reuseLastUserMessage
      ? messages
      : [
          ...messages,
          {
            id: createId('aimsg'),
            role: 'user' as const,
            text: prompt,
            createdAt: new Date().toISOString(),
          },
        ];

    if (!reuseLastUserMessage) {
      setMessages(historyBase);
      setInput('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
    }

    setError(null);
    setLoading(true);
    try {
      const result = await askCollabAssistant({
        workspaceName: snapshot.workspace.name,
        termName: activeTerm.name,
        todayIso,
        contextText: contextSummary.contextText,
        messages: historyBase.map((m) => ({ role: m.role, text: m.text })),
        accessCodeOverride,
      });
      setNeedsAccessCode(false);
      setPendingRetryPrompt(null);
      setMessages((prev) => [
        ...prev,
        {
          id: createId('aimsg'),
          role: 'model',
          text: result.reply,
          model: result.model,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      if (err instanceof ReceiptAccessCodeError) {
        setNeedsAccessCode(true);
        setPendingRetryPrompt(prompt);
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'AI 답변 생성 중 오류가 발생했습니다.'
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleApplyAccessCode = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = accessCodeDraft.trim();
    if (!trimmed) return;
    saveUnifiedApiConfig({ aiAccessCode: trimmed });
    setNeedsAccessCode(false);
    const retryPrompt = pendingRetryPrompt;
    setPendingRetryPrompt(null);
    if (retryPrompt) {
      void handleSend(retryPrompt, trimmed, true);
    }
  };

  const lastAssistantMsg = [...messages]
    .reverse()
    .find((m) => m.role === 'model');

  const overflowItems: ActionOverflowMenuItem[] = [];
  if (lastAssistantMsg) {
    overflowItems.push({
      id: 'copy-last',
      label: '마지막 답변 복사',
      icon: <Copy className="h-3.5 w-3.5" />,
      onClick: () => {
        const { cleanText } = extractRunSheetProposalFromReply(
          lastAssistantMsg.text,
          getNextOrTodaySundayIso(todayIso)
        );
        void handleCopyMessage(lastAssistantMsg, cleanText);
      },
    });
  }
  if (messages.length > 0) {
    overflowItems.push({
      id: 'reset',
      label: '새 대화',
      icon: <RotateCcw className="h-3.5 w-3.5" />,
      onClick: () => {
        setMessages([]);
        setError(null);
        setPendingRetryPrompt(null);
      },
    });
  }

  const badgeText = [
    scopes.events ? `행사 ${contextSummary.counts.events}` : '',
    scopes.rotations ? `순번 ${contextSummary.counts.rotations}` : '',
    scopes.meetings ? `회의록 ${contextSummary.counts.meetings}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <ContentZone variant="action" className="space-y-t4">
      <SectionHeader
        title="AI 비서"
        badge={badgeText || undefined}
        action={
          <div className="flex shrink-0 items-center gap-t2">
            <button
              type="button"
              onClick={() => setScopePanelOpen((v) => !v)}
              aria-expanded={scopePanelOpen}
              className={`inline-flex min-h-[34px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl px-3 py-1.5 text-[12px] font-bold transition ${
                scopePanelOpen
                  ? 'bg-brand-soft text-brand-primary'
                  : 'border border-line bg-white text-ink-secondary hover:bg-surface-subtle'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span>범위</span>
            </button>
            {overflowItems.length > 0 && (
              <ActionOverflowMenu
                compact
                label="AI 비서 추가 작업"
                items={overflowItems}
              />
            )}
          </div>
        }
      />

      {scopePanelOpen && (
        <div className="space-y-t2 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
          <div className="flex flex-wrap gap-t1">
            {SCOPE_LABELS.map(({ key, label }) => {
              const restricted =
                key === 'orgChart' && contextSummary.counts.orgChartRestricted;
              const active = scopes[key] && !restricted;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={restricted}
                  onClick={() =>
                    setScopes((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                  className={`inline-flex items-center gap-t1 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition disabled:opacity-50 ${
                    active
                      ? 'bg-ink-primary text-white'
                      : 'bg-white text-ink-secondary ring-1 ring-line hover:bg-surface-canvas'
                  }`}
                >
                  {restricted && <EyeOff className="h-3 w-3 shrink-0" />}
                  <span>{restricted ? `${label} (숨김)` : label}</span>
                </button>
              );
            })}
          </div>
          {scopes.meetings && (
            <label className="inline-flex cursor-pointer items-center gap-t2 text-[12px] font-medium text-ink-secondary">
              <input
                type="checkbox"
                checked={includeTranscripts}
                onChange={(e) => setIncludeTranscripts(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-line-strong text-brand-primary focus:ring-brand-primary"
              />
              <span>최근 회의 녹취 원문 일부 포함</span>
            </label>
          )}
        </div>
      )}

      {needsAccessCode && (
        <form
          onSubmit={handleApplyAccessCode}
          className="flex flex-wrap items-center gap-t2 rounded-2xl bg-[#FFF7E6] px-3 py-2.5 shadow-tile"
        >
          <input
            type="password"
            value={accessCodeDraft}
            onChange={(e) => setAccessCodeDraft(e.target.value)}
            placeholder="부서 AI 접근 코드 입력"
            aria-label="부서 AI 접근 코드"
            className="min-w-0 flex-1 rounded-xl border border-[#E9C488] bg-white px-3 py-1.5 text-[13px] font-semibold text-ink-primary outline-none focus:border-brand-primary"
          />
          <button
            type="submit"
            disabled={!accessCodeDraft.trim() || loading}
            className="inline-flex min-h-[34px] shrink-0 items-center whitespace-nowrap rounded-xl bg-ink-primary px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-40"
          >
            적용
          </button>
        </form>
      )}

      {messages.length === 0 ? (
        <div className="grid grid-cols-1 gap-t2 sm:grid-cols-2">
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.title}
              type="button"
              disabled={loading}
              onClick={() => void handleSend(item.prompt)}
              className="group flex flex-col items-start gap-t1 rounded-2xl bg-surface-subtle p-t3 text-left shadow-tile transition hover:bg-brand-soft disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-t1 text-[13px] font-bold text-ink-primary group-hover:text-brand-primary">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
                {item.title}
              </span>
              <span className="line-clamp-2 text-[12px] leading-relaxed text-ink-muted">
                {item.prompt}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="scrollable-panel max-h-[55dvh] space-y-t3 overflow-y-auto pr-1">
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-primary px-3.5 py-2.5 text-[13.5px] leading-relaxed text-white whitespace-pre-wrap break-words [word-break:keep-all]">
                    {msg.text}
                  </div>
                </div>
              );
            }
            const { cleanText, proposal } = extractRunSheetProposalFromReply(
              msg.text,
              getNextOrTodaySundayIso(todayIso)
            );
            return (
              <div key={msg.id} className="flex flex-col items-start gap-t1">
                <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-surface-subtle px-4 py-3 text-[13.5px] leading-[1.68] text-ink-primary shadow-tile whitespace-pre-wrap break-words [word-break:keep-all]">
                  {cleanText}
                </div>
                <div className="flex flex-wrap items-center gap-t1 pl-1">
                  {proposal && onImportRunSheetItems && (
                    <button
                      type="button"
                      onClick={() => setImportProposal(proposal)}
                      className="inline-flex items-center gap-t1 rounded-lg bg-brand-soft px-2.5 py-1 text-[11.5px] font-bold text-brand-primary transition hover:bg-brand-primary hover:text-white"
                    >
                      <ListChecks className="h-3.5 w-3.5 shrink-0" />
                      <span>런시트에 등록 ({proposal.items.length}건)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyMessage(msg, cleanText)}
                    className={`inline-flex items-center gap-t1 rounded-lg px-2 py-1 text-[11.5px] font-semibold transition ${
                      copiedId === msg.id
                        ? 'bg-[#E6F9F1] text-[#007A52]'
                        : 'text-ink-muted hover:bg-surface-canvas hover:text-ink-primary'
                    }`}
                  >
                    {copiedId === msg.id ? (
                      <Check className="h-3 w-3 shrink-0" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0" />
                    )}
                    <span>{copiedId === msg.id ? '복사됨' : '복사'}</span>
                  </button>
                  {onCreateAnnouncement && (
                    <button
                      type="button"
                      onClick={() =>
                        onCreateAnnouncement(extractAnnouncementDraft(cleanText))
                      }
                      className="inline-flex items-center gap-t1 rounded-lg px-2 py-1 text-[11.5px] font-semibold text-ink-muted transition hover:bg-brand-soft hover:text-brand-primary"
                    >
                      <Send className="h-3 w-3 shrink-0" />
                      <span>알림 작성</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {loading && (
            <div className="flex items-center gap-t2 rounded-2xl bg-surface-subtle px-4 py-3 text-[13px] font-medium text-ink-muted w-fit">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-primary" />
              <span>답변 작성 중</span>
            </div>
          )}
          <div ref={listEndRef} />
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12.5px] font-medium text-[#C81E2B]"
        >
          {error}
        </p>
      )}

      {lastImportedDateIso && onOpenHome && (
        <div className="flex items-center justify-between gap-t2 rounded-2xl bg-[#E6F9F1] px-3.5 py-2.5 text-[12.5px] font-bold text-[#007A52]">
          <span>{lastImportedDateIso} 런시트에 등록했습니다.</span>
          <button
            type="button"
            onClick={onOpenHome}
            className="shrink-0 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[12px] font-bold text-[#007A52] shadow-2xs hover:bg-[#F2FBF7]"
          >
            홈에서 보기
          </button>
        </div>
      )}

      <RunSheetAiImportModal
        open={Boolean(importProposal)}
        proposal={importProposal}
        members={snapshot.members}
        existingItems={snapshot.dayRunSheetItems || []}
        termId={activeTerm.id}
        onConfirm={(dateIso, items) => {
          onImportRunSheetItems?.(dateIso, items);
          setLastImportedDateIso(dateIso);
        }}
        onClose={() => setImportProposal(null)}
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex items-end gap-t2 rounded-2xl bg-surface-subtle p-2 shadow-tile focus-within:ring-2 focus-within:ring-brand-primary/30"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          disabled={loading}
          onChange={(e) => {
            setInput(e.target.value);
            resizeTextarea(e.target);
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="질문 또는 광고문구 요청"
          aria-label="AI 비서 질문 입력"
          className="min-h-[38px] max-h-32 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-[13.5px] leading-relaxed text-ink-primary outline-none placeholder:text-ink-subtle"
        />
        <button
          type="submit"
          disabled={!input.trim() || loading}
          className="inline-flex min-h-[38px] shrink-0 items-center gap-t1 whitespace-nowrap rounded-xl bg-brand-primary px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-40"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>질문 보내기</span>
        </button>
      </form>
    </ContentZone>
  );
};
