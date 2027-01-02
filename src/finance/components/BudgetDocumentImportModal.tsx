import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileText,
  FileUp,
  KeyRound,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { BudgetDocument, BudgetTemplateType } from '../types/finance';
import { formatWon } from '../utils/koreanCurrency';
import {
  ACCEPTED_BUDGET_DOC_INPUT,
  analyzeBudgetDocumentFile,
  applyImportedBudgetToDocument,
  BudgetImportResult,
  BudgetImportStage,
  isSupportedBudgetDocumentFile,
  MAX_BUDGET_DOC_BYTES,
} from '../utils/budgetDocumentImporter';
import { ReceiptAccessCodeError } from '../utils/receiptAiAnalyzer';
import {
  sanitizeAiAccessCode,
  useUnifiedApiConfig,
} from '../../utils/unifiedApiConfig';
import { useBackDismissable } from '../../hooks/useBackDismissable';

interface BudgetDocumentImportModalProps {
  open: boolean;
  onClose: () => void;
  templateType: BudgetTemplateType;
  fiscalYear: number;
  departmentName: string;
  currentDoc: BudgetDocument;
  existingExpenseCategories: string[];
  existingIncomeCategories: string[];
  onApplyDocument: (nextDoc: BudgetDocument, meta: { fileName: string; count: number }) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const BudgetDocumentImportModal: React.FC<
  BudgetDocumentImportModalProps
> = ({
  open,
  onClose,
  templateType,
  fiscalYear,
  departmentName,
  currentDoc,
  existingExpenseCategories,
  existingIncomeCategories,
  onApplyDocument,
}) => {
  const uid = useId().replace(/:/g, '');
  const accessCodeId = `${uid}-budget-access-code`;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [unifiedApi, updateUnifiedApi] = useUnifiedApiConfig();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<BudgetImportStage | null>(null);
  const [progressDetail, setProgressDetail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsAccessCode, setNeedsAccessCode] = useState(false);
  const [accessCodeDraft, setAccessCodeDraft] = useState('');

  const [result, setResult] = useState<BudgetImportResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>('replace');
  const [applyMetadata, setApplyMetadata] = useState(true);

  useEffect(() => {
    if (!open) return;
    setSelectedFile(null);
    setRunning(false);
    setStage(null);
    setProgressDetail(null);
    setError(null);
    setNeedsAccessCode(false);
    setAccessCodeDraft(unifiedApi.aiAccessCode || '');
    setResult(null);
    setSelectedIds(new Set());
    setApplyMode(currentDoc.items.length > 0 ? 'replace' : 'replace');
    setApplyMetadata(true);
  }, [open, currentDoc.items.length, unifiedApi.aiAccessCode]);

  const isImportDirty = Boolean(
    result ||
      (needsAccessCode &&
        accessCodeDraft.trim() !== (unifiedApi.aiAccessCode || '').trim())
  );

  const { requestDismiss } = useBackDismissable({
    open,
    priority: 'modal',
    dirty: isImportDirty,
    isDirty: () => isImportDirty,
    onDismiss: () => {
      if (!running) onClose();
    },
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) {
        requestDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, running, requestDismiss]);

  const selectedTotals = useMemo(() => {
    if (!result) {
      return { count: 0, income: 0, expense: 0 };
    }
    let count = 0;
    let income = 0;
    let expense = 0;
    for (const item of result.draft.items) {
      if (!selectedIds.has(item.id)) continue;
      count++;
      if (item.entryType === 'income') {
        income += item.amount;
      } else {
        expense += item.amount;
      }
    }
    return { count, income, expense };
  }, [result, selectedIds]);

  if (!open) return null;

  const handlePickFile = (file: File | null) => {
    if (!file) return;
    if (!isSupportedBudgetDocumentFile(file)) {
      setError('PDF(.pdf) 또는 한글(.hwpx, .hwp) 파일만 선택할 수 있습니다.');
      return;
    }
    if (file.size > MAX_BUDGET_DOC_BYTES) {
      setError('문서 크기는 30MB 이하만 지원됩니다.');
      return;
    }
    setSelectedFile(file);
    setResult(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const runAnalysis = async (codeOverride?: string) => {
    if (!selectedFile) {
      setError('예산안 파일(.pdf, .hwpx, .hwp)을 먼저 선택해 주세요.');
      return;
    }

    setRunning(true);
    setError(null);
    setStage('uploading');
    setProgressDetail(null);

    try {
      const analyzed = await analyzeBudgetDocumentFile({
        file: selectedFile,
        templateType,
        fiscalYear,
        departmentName,
        existingExpenseCategories,
        existingIncomeCategories,
        accessCodeOverride: codeOverride,
        onStageChange: setStage,
        onProgressDetail: setProgressDetail,
      });

      setResult(analyzed);
      setSelectedIds(new Set(analyzed.draft.items.map((item) => item.id)));
      setNeedsAccessCode(false);
    } catch (err) {
      if (err instanceof ReceiptAccessCodeError) {
        setNeedsAccessCode(true);
        setError(err.message);
      } else {
        setNeedsAccessCode(false);
        setError(
          err instanceof Error
            ? err.message
            : '예산안 문서 분석 중 오류가 발생했습니다.'
        );
      }
    } finally {
      setRunning(false);
      setStage(null);
      setProgressDetail(null);
    }
  };

  const handleStartAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsAccessCode) {
      const cleanCode = sanitizeAiAccessCode(accessCodeDraft);
      if (!cleanCode) {
        setError('부서 접근 코드를 입력해 주세요.');
        return;
      }
      updateUnifiedApi({ aiAccessCode: cleanCode });
      await runAnalysis(cleanCode);
      return;
    }
    await runAnalysis();
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllItems = () => {
    if (!result) return;
    if (selectedIds.size === result.draft.items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(result.draft.items.map((i) => i.id)));
    }
  };

  const handleApply = () => {
    if (!result || selectedTotals.count === 0) return;
    const nextDoc = applyImportedBudgetToDocument(currentDoc, result.draft, {
      mode: applyMode,
      applyMetadata,
      selectedItemIds: selectedIds,
    });
    onApplyDocument(nextDoc, {
      fileName: selectedFile?.name || '예산안 문서',
      count: selectedTotals.count,
    });
    onClose();
  };

  const targetTitle =
    templateType === 'annual_budget'
      ? `${fiscalYear}년 연간 예산안`
      : '특별예산 · 청구서';

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink-primary/45 backdrop-blur-[2px] p-0 sm:p-t4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${uid}-title`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl">
        {/* 헤더 */}
        <div className="flex items-center justify-between gap-t3 border-b border-surface-canvas px-5 py-4">
          <div className="flex min-w-0 items-center gap-t2">
            <h3
              id={`${uid}-title`}
              className="truncate text-[17px] font-bold text-ink-primary"
            >
              예산안 불러오기
            </h3>
            <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-0.5 text-[11.5px] font-bold text-brand-primary">
              {targetTitle}
            </span>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            aria-label="닫기"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-canvas text-ink-secondary transition hover:bg-line disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 본문 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-t4">
          {!result ? (
            <form
              id={`${uid}-import-form`}
              onSubmit={handleStartAnalyze}
              className="space-y-t4"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_BUDGET_DOC_INPUT}
                onChange={(e) => handlePickFile(e.target.files?.[0] || null)}
                className="hidden"
              />

              {!selectedFile ? (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-t2 rounded-2xl border-2 border-dashed border-line-strong bg-surface-subtle px-4 py-8 text-center transition hover:border-brand-primary hover:bg-brand-soft/50"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand-primary">
                    <FileUp className="h-6 w-6" />
                  </div>
                  <div className="space-y-t1">
                    <p className="text-[14.5px] font-bold text-ink-primary">
                      예산안 파일 선택
                    </p>
                    <p className="text-[12px] text-ink-muted">
                      PDF · HWPX · HWP (최대 30MB)
                    </p>
                  </div>
                </button>
              ) : (
                <div className="flex items-center justify-between gap-t3 rounded-2xl bg-brand-soft px-4 py-3.5 shadow-tile">
                  <div className="flex min-w-0 items-center gap-t2">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-brand-primary">
                      <FileText className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-bold text-ink-primary">
                        {selectedFile.name}
                      </p>
                      <p className="text-[11.5px] font-medium text-ink-muted tabular-nums">
                        {formatFileSize(selectedFile.size)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => fileInputRef.current?.click()}
                    className="shrink-0 rounded-xl border border-brand-border bg-white px-3 py-1.5 text-[12px] font-bold text-brand-primary transition hover:bg-brand-soft disabled:opacity-50"
                  >
                    변경
                  </button>
                </div>
              )}

              {needsAccessCode && (
                <div className="space-y-t2 rounded-2xl bg-brand-soft p-t3 shadow-tile">
                  <label
                    htmlFor={accessCodeId}
                    className="flex items-center gap-t1 text-[12.5px] font-bold text-brand-primary"
                  >
                    <KeyRound className="h-3.5 w-3.5 shrink-0" />
                    <span>부서 접근 코드</span>
                  </label>
                  <input
                    id={accessCodeId}
                    type="text"
                    value={accessCodeDraft}
                    onChange={(e) => setAccessCodeDraft(e.target.value)}
                    placeholder="접근 코드 입력"
                    autoComplete="off"
                    className="w-full rounded-xl border border-brand-border bg-white px-3 py-2 font-mono text-[16px] font-semibold text-ink-primary focus:border-brand-primary sm:text-[13px]"
                  />
                </div>
              )}

              {running && stage && (
                <div className="space-y-t2 rounded-2xl bg-brand-soft p-t3 shadow-tile">
                  <div className="flex items-center justify-between gap-t2 text-[12.5px] font-bold text-brand-primary">
                    <span className="inline-flex items-center gap-t2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>문서 분석 중</span>
                    </span>
                    {progressDetail && (
                      <span className="text-[11.5px] font-semibold text-ink-secondary tabular-nums">
                        {progressDetail}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <p
                  role="alert"
                  className="rounded-xl bg-[#FFF0F1] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#C81E2B]"
                >
                  {error}
                </p>
              )}
            </form>
          ) : (
            <div className="space-y-t4">
              {/* 인식 결과 요약 */}
              <div className="grid grid-cols-3 gap-t2 rounded-2xl bg-surface-subtle p-t3 text-center">
                <div>
                  <p className="text-[11px] font-semibold text-ink-muted">
                    선택 항목
                  </p>
                  <p className="text-[14.5px] font-bold text-ink-primary tabular-nums">
                    {selectedTotals.count}/{result.draft.items.length}건
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-ink-muted">
                    수입 예산
                  </p>
                  <p className="text-[14.5px] font-bold text-[#059669] tabular-nums">
                    {formatWon(selectedTotals.income)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-ink-muted">
                    지출 예산
                  </p>
                  <p className="text-[14.5px] font-bold text-brand-primary tabular-nums">
                    {formatWon(selectedTotals.expense)}
                  </p>
                </div>
              </div>

              {/* 반영 방식 선택 */}
              <div className="space-y-t3 rounded-2xl bg-surface-subtle p-t3 shadow-tile">
                <div className="grid grid-cols-2 gap-t1 rounded-xl bg-surface-canvas p-1">
                  <button
                    type="button"
                    onClick={() => setApplyMode('replace')}
                    className={`rounded-lg py-1.5 text-[12.5px] font-bold transition ${
                      applyMode === 'replace'
                        ? 'bg-white text-ink-primary shadow-2xs'
                        : 'text-ink-muted'
                    }`}
                  >
                    기존 항목 교체
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyMode('append')}
                    className={`rounded-lg py-1.5 text-[12.5px] font-bold transition ${
                      applyMode === 'append'
                        ? 'bg-white text-ink-primary shadow-2xs'
                        : 'text-ink-muted'
                    }`}
                  >
                    기존 항목에 추가
                  </button>
                </div>

                <label className="flex cursor-pointer items-center gap-t2 text-[12.5px] font-semibold text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={applyMetadata}
                    onChange={(e) => setApplyMetadata(e.target.checked)}
                    className="h-4 w-4 rounded accent-brand-primary"
                  />
                  <span>
                    문서 기본 정보 함께 반영
                    {result.draft.title ? ` (${result.draft.title})` : ''}
                  </span>
                </label>
              </div>

              {/* 추출 항목 체크리스트 */}
              <div className="space-y-t2">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-bold text-ink-secondary">
                    인식된 예산 항목
                  </span>
                  <button
                    type="button"
                    onClick={toggleAllItems}
                    className="text-[12px] font-semibold text-brand-primary hover:underline"
                  >
                    {selectedIds.size === result.draft.items.length
                      ? '전체 해제'
                      : '전체 선택'}
                  </button>
                </div>

                <div className="max-h-[300px] divide-y divide-surface-canvas overflow-y-auto rounded-2xl bg-white shadow-tile">
                  {result.draft.items.map((item) => {
                    const checked = selectedIds.has(item.id);
                    const path = [
                      item.category,
                      item.subCategory,
                      item.detailCategory,
                    ]
                      .filter(Boolean)
                      .join(' › ');
                    return (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-start gap-t2 px-3 py-2.5 transition ${
                          checked ? 'bg-white' : 'bg-surface-subtle opacity-55'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(item.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded accent-brand-primary"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-t2">
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-bold ${
                                item.entryType === 'income'
                                  ? 'bg-[#E6F9F1] text-[#059669]'
                                  : 'bg-brand-soft text-brand-primary'
                              }`}
                            >
                              {item.entryType === 'income' ? '수입' : '지출'}
                            </span>
                            <span className="truncate text-[11px] font-semibold text-ink-muted">
                              {path}
                            </span>
                          </div>
                          <p className="text-[13px] font-bold text-ink-primary">
                            {item.itemName}
                          </p>
                          {(item.formula || item.note) && (
                            <p className="text-[11.5px] text-ink-muted">
                              {[item.formula, item.note].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 text-[13px] font-bold text-ink-primary tabular-nums">
                          {formatWon(item.amount)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 푸터 (단일 Primary CTA) */}
        <div className="flex items-center justify-end gap-t2 border-t border-surface-canvas bg-white px-5 py-3.5">
          {!result ? (
            <>
              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-secondary transition hover:bg-surface-subtle disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="submit"
                form={`${uid}-import-form`}
                disabled={running || !selectedFile}
                className="inline-flex items-center justify-center gap-t1 rounded-xl bg-brand-primary px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-50"
              >
                {running ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>인식 중...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>문서 분석</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setError(null);
                }}
                className="rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] font-semibold text-ink-secondary transition hover:bg-surface-subtle"
              >
                다시 선택
              </button>
              <button
                type="button"
                disabled={selectedTotals.count === 0}
                onClick={handleApply}
                className="inline-flex items-center justify-center gap-t1 rounded-xl bg-brand-primary px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                <span>예산안에 적용 ({selectedTotals.count}건)</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
