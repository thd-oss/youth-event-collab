import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Edit3,
  Eye,
  FileSpreadsheet,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Printer,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  ContentZone,
  EmptyStateCard,
  PageHeaderChrome,
  ResponsiveTabStrip,
  TdsSwitch,
} from '../../components/UiPrimitives';
import {
  ACCOUNT_LABELS,
  AccountType,
  AppSettings,
  BudgetDocument,
  CategoryBudgetPeriodPlan,
  MOKJANG_SUBTYPE_LABELS,
  MokjangGroup,
  ProcessedTransaction,
  ReceiptBookLayoutEntry,
  ReceiptBookLayoutsMap,
  ReceiptDensity,
  ReceiptEditConfig,
  ReceiptPageLayout,
  ReceiptSegment,
  SegmentGroupSlotRef,
  SlotSegmentPlacement,
  Transaction,
} from '../types/finance';
import {
  auditBudgetConsistency,
  computeCategoryExecutionStats,
} from '../utils/categoryBudgetPeriod';
import { compressReceiptImage } from '../utils/imageCompressor';
import { computeSettlementTableColumnLayout } from '../utils/printTableColumnSizer';
import { resolveReceiptDisplayUrl } from '../utils/receiptImageLoader';
import { ReceiptImg, ResolvedSvgImage } from './ReceiptImg';
import {
  formatNumber,
  formatShortDate,
  formatWon,
  formatYearMonthKorean,
  numberToKoreanCurrency,
} from '../utils/koreanCurrency';
import {
  evaluateSlotFit,
  isLongReceipt,
  RECEIPT_SLOT_GEOMETRY,
} from '../utils/receiptGeometry';
import {
  addEmptyPage,
  applyReceiptSplitToPages,
  buildReceiptLayoutScopeKey,
  buildTxSlotRenderMetaMap,
  compactPages,
  deriveLayoutForDensity,
  getEffectiveTxAspectHW,
  hasActiveReceiptSplit,
  resetPagesOrder,
  resolveReceiptBookPages,
} from '../utils/receiptLayoutEngine';
import {
  buildSlotCompositeCacheKey,
  ensureAllPrintSlicesReady,
  renderSlotCompositeUrl,
  revokeAllSliceUrls,
  revokeUnusedSliceUrls,
  SlotCompositeRenderArgs,
} from '../utils/receiptSliceRenderer';
import { CategoryBudgetAllocation } from '../utils/syncManager';
import { A4ScalePreview } from './A4ScalePreview';
import { ReceiptPlacementBoard } from './ReceiptPlacementBoard';
import { ReceiptSplitEditor } from './ReceiptSplitEditor';
import { TdsDialog } from './TdsDialog';

interface PrintCenterViewProps {
  yearMonth: string;
  accountFilter: AccountType;
  onAccountFilterChange: (acc: AccountType) => void;
  processedTransactions: ProcessedTransaction[];
  fiscalYearTransactions: Transaction[];
  carryoverAmount: number;
  monthlyIncome: number;
  monthlyExpense: number;
  currentBalance: number;
  mokjangs: MokjangGroup[];
  categoryAllocations: Record<string, CategoryBudgetAllocation>;
  categoryBudgetPlans?: Record<string, CategoryBudgetPeriodPlan>;
  annualBudget?: BudgetDocument;
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  onSelectTransaction: (tx: ProcessedTransaction) => void;
  onQuickSaveTransaction?: (tx: Transaction) => void;
  receiptLayouts: ReceiptBookLayoutsMap;
  onUpdateReceiptLayout: (
    scopeKey: string,
    entry: ReceiptBookLayoutEntry
  ) => void;
}

type PrintOutputMode = 'both' | 'ledger_only' | 'receipts_only';
type ReceiptFitMode = 'contain' | 'width';
type PrintScreenMode = 'mobile_inspector' | 'layout_board' | 'a4_preview';
type InspectorFilter = 'all' | 'missing' | 'attached' | 'long';

interface CompositeSlotDescriptor {
  posKey: string;
  cacheKey: string;
  task: SlotCompositeRenderArgs;
  segments: ReceiptSegment[];
  placements: SlotSegmentPlacement[];
}

const SVG_VIEWBOX_SCALE = 10;

export const PrintCenterView: React.FC<PrintCenterViewProps> = ({
  yearMonth,
  accountFilter,
  onAccountFilterChange,
  processedTransactions,
  fiscalYearTransactions,
  carryoverAmount,
  monthlyIncome,
  monthlyExpense,
  currentBalance,
  mokjangs,
  categoryAllocations,
  categoryBudgetPlans = {},
  annualBudget,
  settings,
  onUpdateSettings,
  onSelectTransaction,
  onQuickSaveTransaction,
  receiptLayouts,
  onUpdateReceiptLayout,
}) => {
  const [outputMode, setOutputMode] = useState<PrintOutputMode>('both');
  const [localDensity, setLocalDensity] = useState<ReceiptDensity>(4);
  const [fitMode, setFitMode] = useState<ReceiptFitMode>('contain');
  const [scanFilter, setScanFilter] = useState<boolean>(false);
  const [includeMissingSlots, setIncludeMissingSlots] = useState<boolean>(true);
  const [reportDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );

  // 모바일(< 860px)에서는 영수증 검수 피드 기본, 데스크톱에서는 A4 미리보기 기본
  const [screenMode, setScreenMode] = useState<PrintScreenMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 860
      ? 'mobile_inspector'
      : 'a4_preview'
  );
  const [a4ZoomMode, setA4ZoomMode] = useState<'fit' | 'actual'>('fit');
  const [inspectorFilter, setInspectorFilter] =
    useState<InspectorFilter>('all');
  const [isConfigExpanded, setIsConfigExpanded] = useState<boolean>(false);
  const [uploadingTxId, setUploadingTxId] = useState<string | null>(null);
  const [uploadErrorMsg, setUploadErrorMsg] = useState<string | null>(null);
  const [isPreparingPrint, setIsPreparingPrint] = useState<boolean>(false);

  // receiptMeta가 없는 레거시 영수증 이미지의 런타임 naturalWidth/Height 보강 캐시
  const [runtimeImageDimensions, setRuntimeImageDimensions] = useState<
    Record<string, { width: number; height: number }>
  >({});

  // 슬롯 위치(`${pageIdx}:${slotIdx}`)별 300 DPI 합성 Blob URL 상태
  const [slotCompositeByPosition, setSlotCompositeByPosition] = useState<
    Record<string, { url?: string; fallbackSvg?: boolean }>
  >({});

  // 영수증 분할·슬롯 배치 에디터 모달 상태
  const [editorState, setEditorState] = useState<{
    txId: string;
    initialTab: 'cut' | 'place';
  } | null>(null);

  const printAreaRef = useRef<HTMLDivElement | null>(null);

  const scopeKey = useMemo(
    () => buildReceiptLayoutScopeKey(yearMonth, accountFilter),
    [yearMonth, accountFilter]
  );

  const savedEntry = receiptLayouts[scopeKey];
  const density: ReceiptDensity = savedEntry?.activeDensity ?? localDensity;

  const mokjangMap = useMemo(
    () => new Map(mokjangs.map((m) => [m.id, m])),
    [mokjangs]
  );

  const transactionMap = useMemo(
    () => new Map(processedTransactions.map((tx) => [tx.id, tx])),
    [processedTransactions]
  );

  // tx.receiptMeta 우선 + 미존재 레거시 이미지는 onLoad 런타임 치수 폴백
  const effectiveImageDimensions = useMemo(() => {
    const merged: Record<string, { width: number; height: number }> = {
      ...runtimeImageDimensions,
    };
    for (const tx of processedTransactions) {
      if (
        tx.receiptMeta &&
        tx.receiptMeta.width > 0 &&
        tx.receiptMeta.height > 0
      ) {
        merged[tx.id] = {
          width: tx.receiptMeta.width,
          height: tx.receiptMeta.height,
        };
      }
    }
    return merged;
  }, [processedTransactions, runtimeImageDimensions]);

  const allExpenseEvidenceItems = useMemo(
    () => processedTransactions.filter((tx) => Boolean(tx.evidenceNo)),
    [processedTransactions]
  );

  const missingReceiptCount = useMemo(
    () => allExpenseEvidenceItems.filter((tx) => !tx.receiptImage).length,
    [allExpenseEvidenceItems]
  );

  const attachedReceiptCount =
    allExpenseEvidenceItems.length - missingReceiptCount;

  const longReceiptTxIds = useMemo(() => {
    const ids = new Set<string>();
    for (const tx of allExpenseEvidenceItems) {
      if (!tx.receiptImage) continue;
      const dim = effectiveImageDimensions[tx.id];
      if (isLongReceipt(dim?.width, dim?.height, density)) {
        ids.add(tx.id);
      }
    }
    return ids;
  }, [allExpenseEvidenceItems, effectiveImageDimensions, density]);

  const longReceiptCount = longReceiptTxIds.size;

  // 긴 영수증이 0건이 되면 필터 자동 복귀
  useEffect(() => {
    if (inspectorFilter === 'long' && longReceiptCount === 0) {
      setInspectorFilter('all');
    }
  }, [inspectorFilter, longReceiptCount]);

  const filteredInspectorItems = useMemo(() => {
    if (inspectorFilter === 'missing') {
      return allExpenseEvidenceItems.filter((tx) => !tx.receiptImage);
    }
    if (inspectorFilter === 'attached') {
      return allExpenseEvidenceItems.filter((tx) => Boolean(tx.receiptImage));
    }
    if (inspectorFilter === 'long') {
      return allExpenseEvidenceItems.filter((tx) => longReceiptTxIds.has(tx.id));
    }
    return allExpenseEvidenceItems;
  }, [allExpenseEvidenceItems, inspectorFilter, longReceiptTxIds]);

  const resolvedPages = useMemo(
    () =>
      resolveReceiptBookPages({
        transactions: processedTransactions,
        density,
        includeMissingSlots,
        savedEntry,
        imageDimensions: effectiveImageDimensions,
      }),
    [
      processedTransactions,
      density,
      includeMissingSlots,
      savedEntry,
      effectiveImageDimensions,
    ]
  );

  const slotMetaMap = useMemo(
    () => buildTxSlotRenderMetaMap(resolvedPages),
    [resolvedPages]
  );

  // 모든 segment_group 슬롯에 대한 300 DPI 합성 작업 명세 생성
  const compositeDescriptors = useMemo<CompositeSlotDescriptor[]>(() => {
    const list: CompositeSlotDescriptor[] = [];

    resolvedPages.forEach((page, pageIdx) => {
      page.slots.forEach((slot, slotIdx) => {
        if (slot.kind !== 'segment_group') return;
        const tx = transactionMap.get(slot.txId);
        if (!tx?.receiptImage || !tx.receiptEdit?.segments?.length) return;

        const segMap = new Map(tx.receiptEdit.segments.map((s) => [s.id, s]));
        const groupSegments = slot.segmentIds
          .map((id) => segMap.get(id))
          .filter((s): s is ReceiptSegment => Boolean(s));
        if (groupSegments.length === 0) return;

        const origAspectHW = getEffectiveTxAspectHW(
          tx,
          effectiveImageDimensions
        );
        const placements: SlotSegmentPlacement[] =
          slot.layoutMode === 'custom' &&
          slot.placements &&
          slot.placements.length > 0
            ? slot.placements
            : evaluateSlotFit(groupSegments, origAspectHW, density).placements;

        const posKey = `${pageIdx}:${slotIdx}`;
        const meta = slotMetaMap.get(posKey);
        const task: SlotCompositeRenderArgs = {
          txId: tx.id,
          evidenceNo: tx.evidenceNo,
          src: tx.receiptImage,
          segments: tx.receiptEdit.segments,
          placements,
          density,
          scanFilter,
          slotIndex: meta?.slotIndexOfTx ?? 0,
          slotTotal: meta?.slotTotalOfTx ?? 1,
          startPieceNumber: meta?.startPieceNumber ?? 1,
        };

        list.push({
          posKey,
          cacheKey: buildSlotCompositeCacheKey(task),
          task,
          segments: tx.receiptEdit.segments,
          placements,
        });
      });
    });

    return list;
  }, [
    resolvedPages,
    transactionMap,
    effectiveImageDimensions,
    density,
    scanFilter,
    slotMetaMap,
  ]);

  const compositeDescriptorByPos = useMemo(
    () => new Map(compositeDescriptors.map((d) => [d.posKey, d])),
    [compositeDescriptors]
  );

  // 배치 편집 / A4 미리보기 진입 시 300 DPI 슬롯 합성 Blob URL 온디맨드 생성
  useEffect(() => {
    if (screenMode === 'mobile_inspector') return;

    let cancelled = false;
    const activeKeys = new Set(compositeDescriptors.map((d) => d.cacheKey));

    const run = async () => {
      if (compositeDescriptors.length === 0) {
        setSlotCompositeByPosition({});
        revokeUnusedSliceUrls(activeKeys, 'slot|');
        return;
      }

      const nextMap: Record<string, { url?: string; fallbackSvg?: boolean }> =
        {};
      for (const desc of compositeDescriptors) {
        if (cancelled) return;
        const res = await renderSlotCompositeUrl(desc.task);
        if (cancelled) return;
        nextMap[desc.posKey] = {
          url: res.url,
          fallbackSvg: res.fallbackSvg,
        };
      }

      if (!cancelled) {
        setSlotCompositeByPosition(nextMap);
        revokeUnusedSliceUrls(activeKeys, 'slot|');
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [screenMode, compositeDescriptors]);

  // 언마운트 시 모든 슬라이스 Blob URL 결정적 회수
  useEffect(() => {
    return () => {
      revokeAllSliceUrls();
    };
  }, []);

  // 관/항(카테고리)별 지출 소계 + 사역별 설정 기간(연간/반기/분기/월간/기간 지정) 기준 집행률 집계
  const categoryBreakdown = useMemo(
    () =>
      computeCategoryExecutionStats({
        yearMonth,
        accountFilter,
        fiscalYearTransactions,
        categoryAllocations,
        categoryBudgetPlans,
        onlyCategoriesSpentInMonth: true,
      }),
    [
      yearMonth,
      accountFilter,
      fiscalYearTransactions,
      categoryAllocations,
      categoryBudgetPlans,
    ]
  );

  const rowCount = processedTransactions.length;
  const tableRowPaddingClass =
    rowCount > 18
      ? 'py-[2px] px-1 print-type-body'
      : rowCount > 12
        ? 'py-1 px-1.5 print-type-body'
        : 'py-1.5 px-1.5 print-type-body';

  const settlementTableCols = useMemo(() => {
    const categories = processedTransactions.map((tx) => tx.category);
    const incomeTexts = [
      ...processedTransactions
        .filter((tx) => tx.type === 'income')
        .map((tx) => formatNumber(tx.amount)),
      formatNumber(carryoverAmount + monthlyIncome),
    ];
    const expenseTexts = [
      ...processedTransactions
        .filter((tx) => tx.type === 'expense')
        .map((tx) => formatNumber(tx.amount)),
      formatNumber(monthlyExpense),
    ];
    const balanceTexts = [
      ...processedTransactions.map((tx) => formatNumber(tx.runningBalance)),
      formatNumber(currentBalance),
    ];
    const evidenceTexts = [
      ...processedTransactions
        .map((tx) => tx.evidenceNo || '')
        .filter(Boolean),
      `${allExpenseEvidenceItems.length}건`,
    ];
    return computeSettlementTableColumnLayout({
      categories,
      incomeTexts,
      expenseTexts,
      balanceTexts,
      evidenceTexts,
    });
  }, [
    processedTransactions,
    carryoverAmount,
    monthlyIncome,
    monthlyExpense,
    currentBalance,
    allExpenseEvidenceItems.length,
  ]);

  const commitDensityPages = (
    nextPages: ReceiptPageLayout[],
    targetDensity: ReceiptDensity = density
  ) => {
    const now = new Date().toISOString();
    const prevDensityLayout = savedEntry?.byDensity?.[targetDensity];
    const nextEntry: ReceiptBookLayoutEntry = {
      version: 1,
      activeDensity: targetDensity,
      byDensity: {
        ...savedEntry?.byDensity,
        [targetDensity]: {
          density: targetDensity,
          pages: nextPages,
          unplaced: prevDensityLayout?.unplaced,
          updatedAt: now,
        },
      },
      updatedAt: now,
    };
    onUpdateReceiptLayout(scopeKey, nextEntry);
  };

  const handleDensityChange = (nextDensity: ReceiptDensity) => {
    setLocalDensity(nextDensity);
    if (nextDensity === density && savedEntry?.activeDensity === nextDensity) {
      return;
    }

    const now = new Date().toISOString();
    const existingTarget = savedEntry?.byDensity?.[nextDensity];
    const currentSource = savedEntry?.byDensity?.[density];

    const nextByDensity = { ...savedEntry?.byDensity };
    if (!existingTarget && currentSource) {
      nextByDensity[nextDensity] = deriveLayoutForDensity({
        transactions: processedTransactions,
        targetDensity: nextDensity,
        sourceLayout: currentSource,
        includeMissingSlots,
        imageDimensions: effectiveImageDimensions,
      });
    }

    onUpdateReceiptLayout(scopeKey, {
      version: 1,
      activeDensity: nextDensity,
      byDensity: nextByDensity,
      updatedAt: now,
    });
  };

  const handleRecordImageDimensions = (
    txId: string,
    e: React.SyntheticEvent<HTMLImageElement>
  ) => {
    const img = e.currentTarget;
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (width <= 0 || height <= 0) return;

    setRuntimeImageDimensions((prev) => {
      const existing = prev[txId];
      if (existing && existing.width === width && existing.height === height) {
        return prev;
      }
      return {
        ...prev,
        [txId]: { width, height },
      };
    });
  };

  const handleOpenSplitEditor = (
    tx: ProcessedTransaction,
    initialTab: 'cut' | 'place' = 'cut'
  ) => {
    if (!tx.receiptImage) return;
    setEditorState({ txId: tx.id, initialTab });
  };

  const editingTransaction = useMemo(() => {
    if (!editorState) return null;
    return transactionMap.get(editorState.txId) ?? null;
  }, [editorState, transactionMap]);

  const editingInitialSlotGroups = useMemo<SegmentGroupSlotRef[]>(() => {
    if (!editingTransaction) return [];
    const groups: SegmentGroupSlotRef[] = [];
    for (const page of resolvedPages) {
      for (const slot of page.slots) {
        if (
          slot.kind === 'segment_group' &&
          slot.txId === editingTransaction.id
        ) {
          groups.push(slot);
        }
      }
    }
    return groups;
  }, [editingTransaction, resolvedPages]);

  const handleApplySplitEditor = (result: {
    txId: string;
    receiptEdit: ReceiptEditConfig | undefined;
    slotGroups: SegmentGroupSlotRef[];
  }) => {
    const targetTx = transactionMap.get(result.txId);
    if (targetTx && onQuickSaveTransaction) {
      const { evidenceNo: _ev, runningBalance: _rb, ...rawTx } = targetTx;
      onQuickSaveTransaction({
        ...rawTx,
        receiptEdit: result.receiptEdit,
      });
    }

    const nextPages = applyReceiptSplitToPages({
      pages: resolvedPages,
      density,
      txId: result.txId,
      nextReceiptEdit: result.receiptEdit,
      nextSlotGroups: result.slotGroups,
    });
    commitDensityPages(nextPages, density);
    setEditorState(null);
  };

  const handleCompactPages = () => {
    commitDensityPages(compactPages(resolvedPages, density), density);
  };

  const handleResetPagesOrder = () => {
    const reset = resetPagesOrder({
      transactions: processedTransactions,
      density,
      includeMissingSlots,
      imageDimensions: effectiveImageDimensions,
    });
    commitDensityPages(reset, density);
  };

  const handleAddEmptyPage = () => {
    commitDensityPages(addEmptyPage(resolvedPages, density), density);
  };

  /**
   * 인쇄 동기화 게이트: 어느 탭(검수/배치/미리보기)에서 클릭해도
   * 모든 300 DPI 슬롯 합성 Blob URL 생성 + React DOM 커밋(2×rAF) + img.decode() 완료 후 인쇄 호출
   */
  const handlePrint = async () => {
    if (isPreparingPrint) return;
    setIsPreparingPrint(true);
    try {
      // 비분할 Drive 원본 영수증도 인쇄 전에 모두 인증 Blob URL로 선해석
      await Promise.allSettled(
        allExpenseEvidenceItems
          .map((tx) => tx.receiptImage)
          .filter((src): src is string => Boolean(src))
          .map((src) => resolveReceiptDisplayUrl(src))
      );

      if (compositeDescriptors.length > 0) {
        const renderedByKey = await ensureAllPrintSlicesReady(
          compositeDescriptors.map((d) => d.task),
          null
        );
        const nextMap: Record<string, { url?: string; fallbackSvg?: boolean }> =
          {};
        for (const desc of compositeDescriptors) {
          const hit = renderedByKey[desc.cacheKey];
          if (hit) {
            nextMap[desc.posKey] = {
              url: hit.url,
              fallbackSvg: hit.fallbackSvg,
            };
          }
        }
        setSlotCompositeByPosition(nextMap);
      }

      await ensureAllPrintSlicesReady([], printAreaRef.current);
      window.print();
    } finally {
      setIsPreparingPrint(false);
    }
  };

  const handleRoleChange = (idx: 0 | 1 | 2 | 3, val: string) => {
    const nextRoles: [string, string, string, string] = [
      ...settings.approvalRoles,
    ] as [string, string, string, string];
    nextRoles[idx] = val;
    onUpdateSettings({
      ...settings,
      approvalRoles: nextRoles,
    });
  };

  const handleInlinePhotoUpload = async (
    tx: ProcessedTransaction,
    file?: File
  ) => {
    if (!file || !onQuickSaveTransaction) return;
    setUploadingTxId(tx.id);
    setUploadErrorMsg(null);
    try {
      const compressed = await compressReceiptImage(file, 1200, 0.8);
      const { evidenceNo: _ev, runningBalance: _rb, ...rawTx } = tx;
      onQuickSaveTransaction({
        ...rawTx,
        receiptImage: compressed.dataUrl,
        receiptDriveUrl: undefined,
        receiptMeta: compressed.meta,
        receiptEdit: undefined,
      });
      setRuntimeImageDimensions((prev) => ({
        ...prev,
        [tx.id]: {
          width: compressed.meta.width,
          height: compressed.meta.height,
        },
      }));
    } catch (err) {
      setUploadErrorMsg(
        err instanceof Error
          ? err.message
          : '영수증 사진을 처리하지 못했습니다. 다른 사진으로 다시 시도해 주세요.'
      );
    } finally {
      setUploadingTxId(null);
    }
  };

  const handleInlineMemoChange = (
    tx: ProcessedTransaction,
    nextMemo: string
  ) => {
    if (!onQuickSaveTransaction) return;
    const { evidenceNo: _ev, runningBalance: _rb, ...rawTx } = tx;
    onQuickSaveTransaction({
      ...rawTx,
      memo: nextMemo,
    });
  };

  const renderFallbackSvgSlot = (
    tx: ProcessedTransaction,
    descriptor: CompositeSlotDescriptor
  ) => {
    if (!tx.receiptImage) return null;
    const geom = RECEIPT_SLOT_GEOMETRY[density];
    const vbW = Math.round(geom.widthMm * SVG_VIEWBOX_SCALE);
    const vbH = Math.round(geom.heightMm * SVG_VIEWBOX_SCALE);
    const dim = effectiveImageDimensions[tx.id];
    const natW = dim?.width || 1000;
    const natH = dim?.height || 1400;
    const segById = new Map(descriptor.segments.map((s) => [s.id, s]));

    const orderedPlacements = descriptor.placements
      .map((p, idx) => ({ p, idx }))
      .sort((a, b) => (a.p.z ?? a.idx) - (b.p.z ?? b.idx));

    return (
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        preserveAspectRatio="xMidYMid meet"
        className={`w-full h-full ${scanFilter ? 'receipt-scan-filter' : ''}`}
      >
        <rect x={0} y={0} width={vbW} height={vbH} fill="#FFFFFF" />
        {orderedPlacements.map(({ p }) => {
          const seg = segById.get(p.segmentId);
          if (!seg) return null;
          const xStart = seg.xStart ?? 0;
          const xEnd = seg.xEnd ?? 1;
          const sx = xStart * natW;
          const sy = seg.yStart * natH;
          const sw = Math.max(1, (xEnd - xStart) * natW);
          const sh = Math.max(1, (seg.yEnd - seg.yStart) * natH);
          return (
            <svg
              key={p.segmentId}
              x={p.x * vbW}
              y={p.y * vbH}
              width={p.w * vbW}
              height={p.h * vbH}
              viewBox={`${sx} ${sy} ${sw} ${sh}`}
              preserveAspectRatio="xMidYMid meet"
            >
              <ResolvedSvgImage
                href={tx.receiptImage}
                x={0}
                y={0}
                width={natW}
                height={natH}
              />
            </svg>
          );
        })}
      </svg>
    );
  };

  const yearMonthTitle = formatYearMonthKorean(yearMonth);
  const receiptPageCount = resolvedPages.length;
  const hasAnyReceiptEvidence = allExpenseEvidenceItems.length > 0;
  const annualBudgetAudit = useMemo(
    () => (annualBudget ? auditBudgetConsistency(annualBudget) : null),
    [annualBudget]
  );

  return (
    <div className="space-y-2.5 md:space-y-4 pb-24 sm:pb-12 print:space-y-0 print:pb-0 print-container">
      {/* =====================================================================
          1. 탈박스 상단 헤더 + 1차 작업 단계 탭 (@media print 시 완벽 숨김: .no-print)
         ===================================================================== */}
      <PageHeaderChrome
        className="no-print"
        title="결산·인쇄"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsConfigExpanded(true)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3 text-[12.5px] font-semibold text-ink-secondary whitespace-nowrap transition hover:bg-surface-canvas active:scale-[0.97]"
            >
              <SlidersHorizontal
                className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              <span>옵션</span>
            </button>

            <button
              type="button"
              disabled={isPreparingPrint}
              onClick={() => void handlePrint()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-brand-primary px-3.5 text-[12.5px] font-bold text-white whitespace-nowrap transition hover:bg-brand-primary-hover active:scale-[0.97] disabled:opacity-60"
            >
              <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{isPreparingPrint ? '준비 중...' : '인쇄 / PDF'}</span>
            </button>
          </div>
        }
      />

      {annualBudgetAudit && annualBudgetAudit.totalIssueCount > 0 && (
        <div className="no-print px-4 md:px-0">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FFF8EB] px-3.5 py-2.5 text-[12px] font-semibold text-[#92400E] ring-1 ring-inset ring-[#FDE68A]">
            <span className="min-w-0 break-words [word-break:keep-all]">
              예산안 세부 기간 계획·지원금 불일치 {annualBudgetAudit.totalIssueCount}건이 있습니다. 예산안에서 확인 후 출력해 주세요.
            </span>
          </div>
        </div>
      )}

      {uploadErrorMsg && (
        <div className="no-print px-4 md:px-0">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#FFD6DA] bg-[#FFF0F1] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#C81E2B]">
            <span className="min-w-0 break-words [word-break:keep-all]">
              {uploadErrorMsg}
            </span>
            <button
              type="button"
              onClick={() => setUploadErrorMsg(null)}
              className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11.5px] font-bold text-[#C81E2B] ring-1 ring-inset ring-[#FFD6DA]"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      <div className="no-print px-4 md:px-0">
        <ResponsiveTabStrip<PrintScreenMode>
          variant="segment"
          equalWidth
          ariaLabel="결산 작업 단계"
          value={screenMode}
          onChange={setScreenMode}
          items={[
            {
              id: 'mobile_inspector',
              label: '영수증 검수',
              shortLabel: '검수',
              count: allExpenseEvidenceItems.length,
              icon: <Smartphone className="h-3.5 w-3.5" />,
            },
            {
              id: 'layout_board',
              label: '배치 편집',
              shortLabel: '배치',
              icon: <LayoutGrid className="h-3.5 w-3.5" />,
            },
            {
              id: 'a4_preview',
              label: 'A4 미리보기',
              shortLabel: 'A4 보기',
              icon: <Eye className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      {/* =====================================================================
          모드 A: 영수증 검수 카드 피드 (긴 영수증 자동 감지 · 분할 진입)
         ===================================================================== */}
      {screenMode === 'mobile_inspector' && (
        <div className="no-print space-y-2.5 md:space-y-4">
          {/* 1. 월간 결산 요약 & 증빙 첨부율 카드 */}
          <ContentZone variant="metric" className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="type-meta font-semibold text-brand-primary">
                  {yearMonthTitle} · {ACCOUNT_LABELS[accountFilter]} 결산 요약
                </div>
                <div className="type-kpi-value mt-1 text-ink-primary">
                  잔액 {formatWon(currentBalance)}
                </div>
                <div className="type-meta mt-0.5 break-words [word-break:keep-all]">
                  {numberToKoreanCurrency(currentBalance)}
                </div>
              </div>

              <span
                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-bold tabular-nums ${
                  missingReceiptCount === 0
                    ? 'bg-brand-soft text-brand-primary'
                    : 'bg-[#FFF0F1] text-[#C81E2B]'
                }`}
              >
                {missingReceiptCount === 0
                  ? `증빙 ${allExpenseEvidenceItems.length}건 완료`
                  : `미첨부 ${missingReceiptCount}건`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 tabular-nums">
              <div className="min-w-0 rounded-2xl border border-surface-recessed bg-surface-subtle p-2.5 sm:p-3">
                <div className="type-meta">전월 이월</div>
                <div className="mt-0.5 truncate whitespace-nowrap text-[12.5px] font-bold tracking-tight text-ink-secondary sm:text-[14px]">
                  {formatWon(carryoverAmount)}
                </div>
              </div>
              <div className="min-w-0 rounded-2xl border border-surface-recessed bg-surface-subtle p-2.5 sm:p-3">
                <div className="type-meta">금월 수입</div>
                <div className="mt-0.5 truncate whitespace-nowrap text-[12.5px] font-bold tracking-tight text-brand-primary sm:text-[14px]">
                  +{formatWon(monthlyIncome)}
                </div>
              </div>
              <div className="min-w-0 rounded-2xl border border-surface-recessed bg-surface-subtle p-2.5 sm:p-3">
                <div className="type-meta">금월 지출</div>
                <div className="mt-0.5 truncate whitespace-nowrap text-[12.5px] font-bold tracking-tight text-ink-primary sm:text-[14px]">
                  -{formatWon(monthlyExpense)}
                </div>
              </div>
            </div>

            {/* 증빙 필터 탭 */}
            <ResponsiveTabStrip<InspectorFilter>
              variant="pill"
              ariaLabel="영수증 검수 필터"
              value={inspectorFilter}
              onChange={setInspectorFilter}
              items={[
                {
                  id: 'all',
                  label: '전체',
                  count: allExpenseEvidenceItems.length,
                },
                {
                  id: 'missing',
                  label: '미첨부',
                  count: missingReceiptCount,
                },
                {
                  id: 'attached',
                  label: '첨부됨',
                  count: attachedReceiptCount,
                },
                ...(longReceiptCount > 0
                  ? [
                      {
                        id: 'long' as const,
                        label: '긴 영수증',
                        count: longReceiptCount,
                      },
                    ]
                  : []),
              ]}
            />
          </ContentZone>

          {/* 2. 영수증 증빙 카드 리스트 (#01 ~ #N) */}
          {filteredInspectorItems.length === 0 ? (
            <div className="px-4 md:px-0">
              <EmptyStateCard
                icon={<CheckCircle2 className="h-5 w-5 text-brand-primary" />}
                title={
                  inspectorFilter === 'missing'
                    ? '미첨부 영수증이 없습니다'
                    : '지출 증빙 내역이 없습니다'
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 md:gap-4">
              {filteredInspectorItems.map((tx) => {
                const mj = tx.mokjangId
                  ? mokjangMap.get(tx.mokjangId)
                  : undefined;
                const isUploading = uploadingTxId === tx.id;
                const isSplit = hasActiveReceiptSplit(tx);
                const splitPieceCount = tx.receiptEdit?.segments?.length || 0;
                const isLong = longReceiptTxIds.has(tx.id);

                return (
                  <ContentZone
                    key={tx.id}
                    as="article"
                    variant="action"
                    className="flex flex-col justify-between space-y-3.5"
                  >
                    {/* 상단 헤더 */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-lg bg-ink-primary px-2.5 py-0.5 text-[12px] font-bold text-white tabular-nums">
                            증빙 {tx.evidenceNo}
                          </span>
                          <span className="rounded-lg bg-surface-canvas px-2 py-0.5 text-[11.5px] font-semibold text-ink-secondary tabular-nums">
                            {formatShortDate(tx.date)}
                          </span>
                          <span className="rounded-lg bg-brand-soft px-2 py-0.5 text-[11.5px] font-bold text-brand-primary">
                            {tx.category}
                            {tx.subCategory ? ` › ${tx.subCategory}` : ''}
                            {tx.detailCategory ? ` › ${tx.detailCategory}` : ''}
                          </span>
                          {mj && (
                            <span className="rounded-lg bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
                              {mj.name.split(' ')[0]}
                            </span>
                          )}
                        </div>
                        <div className="type-item-title break-words [word-break:keep-all]">
                          {tx.title}
                        </div>
                      </div>

                      <div className="shrink-0 text-right tabular-nums">
                        <div className="text-[15.5px] font-bold text-ink-primary">
                          {formatWon(tx.amount)}
                        </div>
                        <div className="type-meta">{tx.paymentMethod}</div>
                      </div>
                    </div>

                    {/* 영수증 이미지 프리뷰 또는 즉시 등록 */}
                    <div className="relative flex min-h-[210px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-surface-recessed bg-surface-subtle p-3">
                      {tx.receiptImage ? (
                        <div className="flex w-full flex-col items-center space-y-2.5">
                          {/* 우상단 분할/긴 영수증 뱃지 */}
                          {isSplit ? (
                            <button
                              type="button"
                              onClick={() => handleOpenSplitEditor(tx, 'place')}
                              className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-xl bg-ink-primary/90 px-2.5 py-1 text-[11.5px] font-bold text-white active:scale-[0.97]"
                            >
                              <Scissors className="h-3 w-3" />
                              <span>{splitPieceCount}조각 분할됨</span>
                            </button>
                          ) : isLong ? (
                            <button
                              type="button"
                              onClick={() => handleOpenSplitEditor(tx, 'cut')}
                              className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-xl bg-brand-soft px-2.5 py-1 text-[11.5px] font-bold text-brand-primary active:scale-[0.97]"
                            >
                              <Scissors className="h-3 w-3" />
                              <span>긴 영수증 · 분할</span>
                            </button>
                          ) : null}

                          <ReceiptImg
                            src={tx.receiptImage}
                            alt={`증빙 ${tx.evidenceNo}`}
                            fallbackHeightClass="min-h-[180px]"
                            onLoad={(e) => handleRecordImageDimensions(tx.id, e)}
                            className={`max-h-[260px] w-full rounded-xl bg-white object-contain ${
                              scanFilter ? 'receipt-scan-filter' : ''
                            }`}
                          />

                          <div className="flex w-full flex-wrap items-center justify-between gap-2 pt-1">
                            <label className="flex h-9 min-w-[100px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3 text-[12px] font-semibold text-ink-secondary whitespace-nowrap transition hover:bg-surface-canvas active:scale-[0.97]">
                              <Camera className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                              <span>
                                {isUploading ? '저장 중...' : '사진 교체'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  void handleInlinePhotoUpload(tx, f);
                                }}
                              />
                            </label>

                            <button
                              type="button"
                              onClick={() =>
                                handleOpenSplitEditor(
                                  tx,
                                  isSplit ? 'place' : 'cut'
                                )
                              }
                              className={`flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl px-3 text-[12px] font-bold whitespace-nowrap transition active:scale-[0.97] ${
                                isSplit || isLong
                                  ? 'bg-brand-soft text-brand-primary hover:bg-brand-border'
                                  : 'border border-line bg-white text-ink-secondary hover:bg-surface-canvas'
                              }`}
                            >
                              <Scissors className="h-3.5 w-3.5 shrink-0" />
                              <span>{isSplit ? '분할 수정' : '분할'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => onSelectTransaction(tx)}
                              className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl border border-line bg-white px-3 text-[12px] font-semibold text-ink-secondary whitespace-nowrap transition hover:bg-surface-canvas active:scale-[0.97]"
                            >
                              <Edit3 className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                              <span>상세</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="w-full space-y-3 px-4 py-6 text-center">
                          <div className="inline-flex items-center gap-1 rounded-full bg-[#FFF0F1] px-2.5 py-1 text-[12px] font-bold text-[#C81E2B]">
                            [{tx.evidenceNo}] 영수증 미첨부
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <label className="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-brand-soft px-3.5 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-border active:scale-[0.97]">
                              <Camera className="h-4 w-4" />
                              <span>
                                {isUploading ? '저장 중...' : '사진 등록'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = '';
                                  void handleInlinePhotoUpload(tx, f);
                                }}
                              />
                            </label>

                            <button
                              type="button"
                              onClick={() => onSelectTransaction(tx)}
                              className="flex h-9 items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 text-[12.5px] font-semibold text-ink-secondary transition hover:bg-surface-canvas active:scale-[0.97]"
                            >
                              <Sparkles className="h-4 w-4 text-brand-primary" />
                              <span>AI 스캔</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 하단 산출근거 메모 인라인 편집란 */}
                    <div>
                      <label className="type-meta mb-1 block font-semibold">
                        산출근거 · 메모
                      </label>
                      <input
                        type="text"
                        value={tx.memo}
                        onChange={(e) =>
                          handleInlineMemoChange(tx, e.target.value)
                        }
                        placeholder="산출근거 입력"
                        className="h-10 w-full rounded-xl border border-line bg-surface-subtle px-3.5 text-[13px] text-ink-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                      />
                    </div>
                  </ContentZone>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          모드 B: 자유 슬롯 배치 보드 (A4 격자 단위 스왑·빈 칸·배치 수정)
         ===================================================================== */}
      {screenMode === 'layout_board' && (
        <div className="no-print">
          <ReceiptPlacementBoard
            pages={resolvedPages}
            density={density}
            onChangeDensity={handleDensityChange}
            transactionMap={transactionMap}
            imageDimensions={effectiveImageDimensions}
            slotCompositeByPosition={slotCompositeByPosition}
            scanFilter={scanFilter}
            onChangePages={(nextPages: ReceiptPageLayout[]) =>
              commitDensityPages(nextPages, density)
            }
            onOpenSplitEditor={handleOpenSplitEditor}
            onCompact={handleCompactPages}
            onResetOrder={handleResetPagesOrder}
            onAddPage={handleAddEmptyPage}
          />
        </div>
      )}

      {/* =====================================================================
          모드 C 로컬 프리뷰 툴바 (중립 출력 범위 · 밀도 · 확대)
         ===================================================================== */}
      {screenMode === 'a4_preview' && (
        <ContentZone
          variant="reference"
          padding="compact"
          className="no-print"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <ResponsiveTabStrip<PrintOutputMode>
              variant="segment"
              fitContent
              ariaLabel="출력 문서 범위"
              value={outputMode}
              onChange={setOutputMode}
              items={[
                { id: 'both', label: '전체' },
                { id: 'ledger_only', label: '결산서' },
                {
                  id: 'receipts_only',
                  label: '영수증철',
                  count: receiptPageCount,
                },
              ]}
            />

            <div className="flex flex-wrap items-center gap-2">
              {outputMode !== 'ledger_only' && (
                <div
                  role="group"
                  aria-label="영수증 배치 밀도"
                  className="inline-flex items-center rounded-xl bg-[#E6EAF0]/90 p-0.5 ring-1 ring-inset ring-[#DCE2EA]/70"
                >
                  <button
                    type="button"
                    aria-pressed={density === 2}
                    onClick={() => handleDensityChange(2)}
                    className={`h-8 rounded-[10px] px-2.5 text-[12px] font-bold whitespace-nowrap transition ${
                      density === 2
                        ? 'bg-white text-ink-primary shadow-2xs'
                        : 'text-ink-muted hover:text-ink-primary'
                    }`}
                  >
                    2칸
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === 4}
                    onClick={() => handleDensityChange(4)}
                    className={`h-8 rounded-[10px] px-2.5 text-[12px] font-bold whitespace-nowrap transition ${
                      density === 4
                        ? 'bg-white text-ink-primary shadow-2xs'
                        : 'text-ink-muted hover:text-ink-primary'
                    }`}
                  >
                    4칸
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() =>
                  setA4ZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
                }
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3 text-[12px] font-semibold text-ink-secondary whitespace-nowrap transition hover:bg-surface-canvas active:scale-[0.97]"
              >
                {a4ZoomMode === 'fit' ? (
                  <>
                    <Maximize2
                      className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                    <span>100% 보기</span>
                  </>
                ) : (
                  <>
                    <Minimize2
                      className="h-3.5 w-3.5 shrink-0 text-ink-muted"
                      aria-hidden="true"
                    />
                    <span>화면 맞춤</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </ContentZone>
      )}

      {/* =====================================================================
          모드 C & 실제 인쇄 DOM: 문서 1 (결산 보고서) + 문서 2 (영수증 증빙철)
          - 화면에서는 a4_preview 탭일 때만 노출, @media print 시(.print-force-show) 항상 출력
         ===================================================================== */}
      <div
        ref={printAreaRef}
        role={screenMode === 'a4_preview' ? 'region' : undefined}
        tabIndex={
          screenMode === 'a4_preview' && a4ZoomMode === 'actual' ? 0 : undefined
        }
        aria-label={screenMode === 'a4_preview' ? 'A4 미리보기' : undefined}
        className={`max-w-[980px] mx-auto space-y-6 px-3 md:px-0 print:space-y-0 print:px-0 print:max-w-none print-force-show ${
          screenMode === 'a4_preview'
            ? a4ZoomMode === 'actual'
              ? 'block overflow-x-auto max-w-full print:overflow-visible'
              : 'block'
            : 'hidden'
        }`}
      >
        {/* 문서 1: 월별 회계 결산 보고서 (다중 페이지 자연 분할 지원) */}
        {(outputMode === 'both' || outputMode === 'ledger_only') && (
          <A4ScalePreview zoomMode={a4ZoomMode}>
            <article className="a4-page a4-page-flow flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-4 pb-2.5 border-b-2 border-[#191F28] print-avoid-break">
                  <div className="pt-1 min-w-0 flex-1">
                    <div className="print-type-body font-semibold text-[#4E5968] tracking-tight">
                      [{settings.departmentName} 재정 결산 공문서 · 문서 1]
                    </div>
                    <h1 className="print-type-title text-[#191F28] mt-1 break-words [word-break:keep-all]">
                      {yearMonthTitle} 청년부 회계 결산 보고서
                    </h1>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 print-type-body text-[#4E5968] tabular-nums">
                      <span>
                        <strong>소속:</strong> {settings.departmentName}
                      </span>
                      <span>
                        <strong>회계구분:</strong>{' '}
                        {ACCOUNT_LABELS[accountFilter]}
                      </span>
                      <span>
                        <strong>작성일:</strong> {formatShortDate(reportDate)}
                      </span>
                      <span>
                        <strong>작성자:</strong>{' '}
                        {settings.authorName.trim() || '회계'}
                      </span>
                    </div>
                  </div>

                  {settings.showApprovalBox && (
                    <table className="border-collapse border border-[#191F28] text-center shrink-0">
                      <tbody>
                        <tr className="bg-[#F2F4F6]">
                          <td
                            rowSpan={2}
                            className="border border-[#191F28] px-2 py-1 print-type-body font-bold text-[#191F28] w-8 leading-tight"
                          >
                            결
                            <br />재
                          </td>
                          {settings.approvalRoles.map((role, i) => (
                            <th
                              key={i}
                              className="border border-[#191F28] px-2.5 py-1 print-type-body font-bold text-[#191F28] min-w-[58px] break-words"
                            >
                              {role}
                            </th>
                          ))}
                        </tr>
                        <tr>
                          {settings.approvalRoles.map((_, i) => (
                            <td
                              key={i}
                              className="border border-[#191F28] h-10 print-type-body text-[#8B95A1] align-bottom pb-1"
                            >
                              (인)
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  )}
                </div>

                {/* 요약 테이블 */}
                <div className="mt-3 print-avoid-break">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1 print-keep-with-next">
                    <span className="print-type-section text-[#191F28]">
                      1. 월간 수지 결산 요약
                    </span>
                    <span className="print-type-body text-[#4E5968] tabular-nums">
                      금월 잔액:{' '}
                      <strong className="text-[#191F28]">
                        {numberToKoreanCurrency(currentBalance)}
                      </strong>
                    </span>
                  </div>
                  <table className="print-table print-type-body border border-[#191F28] text-center tabular-nums">
                    <colgroup>
                      <col style={{ width: '25%' }} />
                      <col style={{ width: '25%' }} />
                      <col style={{ width: '25%' }} />
                      <col style={{ width: '25%' }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-[#F2F4F6] print-type-subhead text-[#191F28]">
                        <th className="border border-[#191F28] py-1 px-1.5">
                          전월 이월금 (A)
                        </th>
                        <th className="border border-[#191F28] py-1 px-1.5">
                          금월 총수입 (B)
                        </th>
                        <th className="border border-[#191F28] py-1 px-1.5">
                          금월 총지출 (C)
                        </th>
                        <th className="border border-[#191F28] py-1 px-1.5 bg-[#E8F3FF] text-[#1B64DA]">
                          금월 잔액 (A+B-C)
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="print-type-section">
                        <td className="border border-[#191F28] py-1.5 px-1.5 text-[#4E5968] whitespace-nowrap">
                          {formatWon(carryoverAmount)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1.5 text-[#3182F6] whitespace-nowrap">
                          +{formatWon(monthlyIncome)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1.5 text-[#191F28] whitespace-nowrap">
                          -{formatWon(monthlyExpense)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1.5 bg-[#F9FAFB] text-[#191F28] whitespace-nowrap">
                          {formatWon(currentBalance)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* 본문 내역 테이블 */}
                <div className="mt-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1 print-keep-with-next">
                    <span className="print-type-section text-[#191F28]">
                      2. 일자별 수입·지출 상세 명세 (증빙: 문서 2 참조)
                    </span>
                    <span className="print-type-body text-[#6B7684] tabular-nums">
                      단위: 원 (₩)
                    </span>
                  </div>

                  <table className="print-table print-type-body border border-[#191F28] tabular-nums">
                    <colgroup>
                      <col style={{ width: settlementTableCols[0] }} />
                      <col style={{ width: settlementTableCols[1] }} />
                      <col style={{ width: settlementTableCols[2] }} />
                      <col style={{ width: settlementTableCols[3] }} />
                      <col style={{ width: settlementTableCols[4] }} />
                      <col style={{ width: settlementTableCols[5] }} />
                      <col style={{ width: settlementTableCols[6] }} />
                      <col style={{ width: settlementTableCols[7] }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-[#F2F4F6] print-type-subhead text-[#191F28] text-center">
                        <th className="border border-[#191F28] py-1 px-1">
                          일자
                        </th>
                        <th className="border border-[#191F28] py-1 px-1">
                          구분
                        </th>
                        <th className="border border-[#191F28] py-1 px-1">
                          분류
                        </th>
                        <th className="border border-[#191F28] py-1 px-1.5 text-left">
                          적요 (내역·산출근거)
                        </th>
                        <th className="border border-[#191F28] py-1 px-1 text-right">
                          수입
                        </th>
                        <th className="border border-[#191F28] py-1 px-1 text-right">
                          지출
                        </th>
                        <th className="border border-[#191F28] py-1 px-1 text-right">
                          잔액
                        </th>
                        <th className="border border-[#191F28] py-1 px-1">
                          증빙
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {processedTransactions.map((tx) => {
                        const mj = tx.mokjangId
                          ? mokjangMap.get(tx.mokjangId)
                          : undefined;
                        return (
                          <tr key={tx.id} className="text-[#191F28]">
                            <td
                              className={`border border-[#E5E8EB] border-x-[#191F28] text-center text-[#4E5968] align-middle whitespace-nowrap ${tableRowPaddingClass}`}
                            >
                              {tx.date.slice(5).replace('-', '.')}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] text-center font-semibold align-middle whitespace-nowrap ${tableRowPaddingClass} ${
                                tx.type === 'income'
                                  ? 'text-[#3182F6]'
                                  : 'text-[#191F28]'
                              }`}
                            >
                              {tx.type === 'income' ? '수입' : '지출'}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] text-center text-[#4E5968] align-middle whitespace-pre-wrap break-words [word-break:keep-all] ${tableRowPaddingClass}`}
                            >
                              <div className="font-semibold text-[#191F28]">
                                {tx.category}
                              </div>
                              {(tx.subCategory || tx.detailCategory) && (
                                <div className="text-[#4E5968] leading-snug mt-0.5">
                                  (
                                  {[tx.subCategory, tx.detailCategory]
                                    .filter(Boolean)
                                    .join(' › ')}
                                  )
                                </div>
                              )}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] align-top whitespace-pre-wrap break-words [word-break:keep-all] ${tableRowPaddingClass}`}
                            >
                              <div className="font-semibold text-[#191F28] leading-snug">
                                {tx.title}
                              </div>
                              {(tx.memo || mj) && (
                                <div className="text-[#4E5968] leading-snug mt-0.5">
                                  └{' '}
                                  {mj
                                    ? `[${mj.name.split(' ')[0]} ${
                                        tx.mokjangSubType
                                          ? MOKJANG_SUBTYPE_LABELS[
                                              tx.mokjangSubType
                                            ]
                                          : ''
                                      }] `
                                    : ''}
                                  {tx.memo} ({tx.paymentMethod})
                                </div>
                              )}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] text-right font-semibold text-[#3182F6] align-middle whitespace-nowrap ${tableRowPaddingClass}`}
                            >
                              {tx.type === 'income'
                                ? formatNumber(tx.amount)
                                : '-'}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] text-right font-semibold text-[#191F28] align-middle whitespace-nowrap ${tableRowPaddingClass}`}
                            >
                              {tx.type === 'expense'
                                ? formatNumber(tx.amount)
                                : '-'}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] text-right text-[#4E5968] align-middle whitespace-nowrap ${tableRowPaddingClass}`}
                            >
                              {formatNumber(tx.runningBalance)}
                            </td>
                            <td
                              className={`border border-[#E5E8EB] border-r-[#191F28] text-center font-bold align-middle whitespace-nowrap ${tableRowPaddingClass}`}
                            >
                              {tx.evidenceNo ? (
                                <span
                                  className={`inline-block px-1 py-0.5 rounded ${
                                    tx.receiptImage
                                      ? 'bg-[#E8F3FF] text-[#1B64DA]'
                                      : 'bg-[#FFEEF0] text-[#F04452]'
                                  }`}
                                >
                                  {tx.evidenceNo}
                                </span>
                              ) : (
                                <span className="text-[#8B95A1]">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>

                    <tbody className="print-table-group">
                      <tr className="bg-[#F2F4F6] print-type-subhead border-t-2 border-[#191F28]">
                        <td
                          colSpan={4}
                          className="border border-[#191F28] py-1.5 px-2 text-center text-[#191F28]"
                        >
                          합 계 (이월금 포함 총수입 vs 총지출)
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1 text-right text-[#3182F6] whitespace-nowrap">
                          {formatNumber(carryoverAmount + monthlyIncome)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1 text-right text-[#191F28] whitespace-nowrap">
                          {formatNumber(monthlyExpense)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1 text-right bg-[#E8F3FF] text-[#1B64DA] whitespace-nowrap">
                          {formatNumber(currentBalance)}
                        </td>
                        <td className="border border-[#191F28] py-1.5 px-1 text-center print-type-body font-semibold text-[#4E5968] whitespace-nowrap">
                          {allExpenseEvidenceItems.length}건
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* 관/항별 지출 소계 요약 */}
                {categoryBreakdown.length > 0 && (
                  <div className="mt-4 print-avoid-break">
                    <div className="print-type-section text-[#191F28] mb-1.5">
                      3. 관/항별 지출 집행 내역 요약
                    </div>
                    <div className="grid grid-cols-2 gap-2 tabular-nums">
                      {categoryBreakdown.map((item) => (
                        <div
                          key={item.category}
                          className="border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 rounded flex items-start justify-between gap-2 print-type-body"
                        >
                          <span className="text-[#4E5968] font-semibold whitespace-pre-wrap break-words [word-break:keep-all]">
                            {item.category} ({item.monthCount}건)
                          </span>
                          <div className="text-right shrink-0">
                            <div className="print-type-subhead text-[#191F28] whitespace-nowrap">
                              {formatWon(item.monthSpent)}
                            </div>
                            {item.window.showBudgetTarget && (
                              <div className="print-type-body text-[#6B7684] whitespace-nowrap">
                                {item.targetBudget > 0
                                  ? item.window.mode === 'monthly'
                                    ? `월예산 대비 ${item.rate}%`
                                    : `${item.window.printBudgetLabel} 누적 ${item.rate}%`
                                  : item.isOverBudget
                                    ? `${item.window.printBudgetLabel} 초과`
                                    : `${item.window.printBudgetLabel} 0원`}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 mt-4 border-t border-[#E5E8EB] flex flex-wrap items-center justify-between gap-2 print-type-body text-[#4E5968] print-avoid-break">
                <div>
                  위와 같이 {yearMonthTitle} {settings.departmentName} 회계 결산
                  내역 및 별첨 영수증 증빙철을 보고합니다.
                </div>
                <div className="font-bold text-[#191F28] tabular-nums whitespace-nowrap">
                  문서 1 / 회계 결산 장부
                </div>
              </div>
            </article>
          </A4ScalePreview>
        )}

        {/* 문서 2: 월별 지출 증빙 영수증 첨부지 (자유 슬롯 배치 · 1칸 최대 패킹 · 300 DPI 합성 출력) */}
        {(outputMode === 'both' || outputMode === 'receipts_only') &&
          resolvedPages.map((page, pageIdx) => {
            const isEmptyBook =
              !hasAnyReceiptEvidence &&
              page.slots.every((s) => s.kind === 'empty');

            return (
              <A4ScalePreview key={page.pageId} zoomMode={a4ZoomMode}>
                <article className="a4-page a4-page-receipt flex flex-col justify-between">
                  <div className="flex-1 min-h-0 flex flex-col">
                    <div className="flex items-center justify-between gap-3 pb-2 border-b-2 border-[#191F28] mb-3 shrink-0">
                      <div className="min-w-0">
                        <div className="print-type-body font-semibold text-[#4E5968]">
                          [{settings.departmentName} 지출 증빙 서류 · 문서 2]
                        </div>
                        <h2 className="print-type-section text-[#191F28] tabular-nums">
                          {yearMonthTitle} 청년부 지출 증빙 영수증 철 (Page{' '}
                          {pageIdx + 1} / {receiptPageCount})
                        </h2>
                      </div>

                      <table className="border-collapse border border-[#191F28] text-center print-type-body shrink-0 tabular-nums">
                        <tbody>
                          <tr className="bg-[#F2F4F6] font-bold">
                            <td className="border border-[#191F28] px-2.5 py-0.5">
                              회계담당
                            </td>
                            <td className="border border-[#191F28] px-2.5 py-0.5">
                              부서장확인
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-[#191F28] px-2.5 py-1.5 text-[#4E5968]">
                              {settings.authorName.trim() || '회계'} (인)
                            </td>
                            <td className="border border-[#191F28] px-2.5 py-1.5 text-[#8B95A1]">
                              (서명/인)
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {isEmptyBook ? (
                      <div className="flex-1 border border-dashed border-[#D1D6DB] rounded-2xl flex flex-col items-center justify-center text-center p-8">
                        <FileSpreadsheet className="w-8 h-8 text-[#8B95A1] mb-2" />
                        <div className="print-type-section text-[#4E5968]">
                          해당 월에 등록된 지출 증빙 내역이 없습니다
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`grid grid-cols-2 gap-3.5 flex-1 min-h-0 ${
                          density === 2 ? 'grid-rows-1' : 'grid-rows-2'
                        }`}
                      >
                        {page.slots.map((slot, slotIdx) => {
                          const posKey = `${pageIdx}:${slotIdx}`;

                          // 1. 명시적 빈 칸 (인쇄 시 visibility: hidden으로 그리드 트랙 유지)
                          if (slot.kind === 'empty') {
                            return (
                              <div
                                key={`${page.pageId}-empty-${slotIdx}`}
                                className="receipt-slot-empty h-full min-h-0 border border-dashed border-[#D1D6DB] rounded-xl bg-[#F9FAFB]/60 flex items-center justify-center print-type-body font-semibold text-[#8B95A1]"
                              >
                                빈 칸
                              </div>
                            );
                          }

                          const tx = transactionMap.get(slot.txId);
                          if (!tx) {
                            return (
                              <div
                                key={`${page.pageId}-missing-tx-${slotIdx}`}
                                className="receipt-slot-empty h-full min-h-0 rounded-xl"
                              />
                            );
                          }

                          const meta = slotMetaMap.get(posKey);
                          const isOverflowMultiSlot =
                            (meta?.slotTotalOfTx ?? 1) > 1;
                          const isContinuationSlot =
                            isOverflowMultiSlot &&
                            (meta?.slotIndexOfTx ?? 0) > 0;
                          const evidenceBadgeText = isOverflowMultiSlot
                            ? `[증빙 ${tx.evidenceNo} (${(meta?.slotIndexOfTx ?? 0) + 1}/${meta?.slotTotalOfTx ?? 1})]`
                            : `[증빙 ${tx.evidenceNo}]`;

                          // 2. 분할 슬롯 (segment_group: 1칸 완결 또는 오버플로우)
                          if (slot.kind === 'segment_group') {
                            const composite = slotCompositeByPosition[posKey];
                            const descriptor =
                              compositeDescriptorByPos.get(posKey);

                            return (
                              <div
                                key={`${page.pageId}-seg-${tx.id}-${slotIdx}`}
                                className="receipt-card h-full min-h-0 border border-[#191F28] rounded-xl overflow-hidden flex flex-col justify-between bg-[#FFFFFF]"
                              >
                                {/* 박스 상단 헤더 바 */}
                                <div className="bg-[#F2F4F6] border-b border-[#191F28] px-2.5 py-1.5 flex items-start justify-between gap-2 print-type-body tabular-nums shrink-0">
                                  <span className="px-1.5 py-0.5 rounded bg-[#191F28] text-[#FFFFFF] font-bold shrink-0">
                                    {evidenceBadgeText}
                                  </span>

                                  <span className="font-semibold text-[#191F28] flex-1 text-center whitespace-pre-wrap break-words [word-break:keep-all] leading-tight">
                                    {formatShortDate(tx.date)} | {tx.category}
                                    {tx.subCategory
                                      ? ` › ${tx.subCategory}`
                                      : ''}
                                    {tx.detailCategory
                                      ? ` › ${tx.detailCategory}`
                                      : ''}{' '}
                                    | {tx.title}
                                  </span>

                                  <span
                                    className={`font-bold shrink-0 whitespace-nowrap ${
                                      isContinuationSlot
                                        ? 'text-[#6B7684]'
                                        : 'text-[#191F28]'
                                    }`}
                                  >
                                    {isContinuationSlot
                                      ? '(이어짐)'
                                      : formatWon(tx.amount)}
                                  </span>
                                </div>

                                {/* 박스 본문: 300 DPI 단일 합성 Blob URL (항상 object-contain 강제) */}
                                <div className="w-full flex-1 min-h-0 bg-[#FFFFFF] flex items-center justify-center p-2 overflow-hidden relative">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenSplitEditor(tx, 'place')
                                    }
                                    className="no-print hidden sm:flex absolute top-2 right-2 z-10 px-2 py-1 rounded-lg bg-ink-primary/80 text-[#FFFFFF] text-[10.5px] font-semibold items-center gap-1 hover:bg-ink-primary active:scale-[0.97]"
                                  >
                                    <Scissors className="w-3 h-3" />
                                    <span>배치 수정</span>
                                  </button>

                                  {composite?.url ? (
                                    <img
                                      src={composite.url}
                                      alt={`${evidenceBadgeText} - ${tx.title}`}
                                      decoding="sync"
                                      className="w-full h-full max-h-full object-contain"
                                    />
                                  ) : composite?.fallbackSvg && descriptor ? (
                                    renderFallbackSvgSlot(tx, descriptor)
                                  ) : (
                                    <div className="print-type-body text-[#8B95A1] font-medium">
                                      영수증 조각 준비 중...
                                    </div>
                                  )}
                                </div>

                                {/* 박스 하단 산출근거 */}
                                <div className="bg-[#F9FAFB] border-t border-[#E5E8EB] px-2.5 py-1.5 flex items-start justify-between gap-2 print-type-body tabular-nums shrink-0">
                                  <span className="text-[#4E5968] whitespace-pre-wrap break-words [word-break:keep-all] leading-tight flex-1">
                                    <strong>산출근거:</strong>{' '}
                                    {tx.memo || tx.title}
                                  </span>
                                  <span className="text-[#6B7684] shrink-0 whitespace-nowrap">
                                    {tx.paymentMethod}
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          // 3. 일반 영수증 또는 미첨부 공란 카드
                          const isLongUnSplit =
                            Boolean(tx.receiptImage) &&
                            longReceiptTxIds.has(tx.id);

                          return (
                            <div
                              key={`${page.pageId}-tx-${tx.id}-${slotIdx}`}
                              className="receipt-card h-full min-h-0 border border-[#191F28] rounded-xl overflow-hidden flex flex-col justify-between bg-[#FFFFFF]"
                            >
                              {/* 박스 상단 헤더 바 */}
                              <div className="bg-[#F2F4F6] border-b border-[#191F28] px-2.5 py-1.5 flex items-start justify-between gap-2 print-type-body tabular-nums shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-[#191F28] text-[#FFFFFF] font-bold shrink-0">
                                  [증빙 {tx.evidenceNo}]
                                </span>

                                <span className="font-semibold text-[#191F28] flex-1 text-center whitespace-pre-wrap break-words [word-break:keep-all] leading-tight">
                                  {formatShortDate(tx.date)} | {tx.category}
                                  {tx.subCategory
                                    ? ` › ${tx.subCategory}`
                                    : ''}
                                  {tx.detailCategory
                                    ? ` › ${tx.detailCategory}`
                                    : ''}{' '}
                                  | {tx.title}
                                </span>

                                <span className="font-bold text-[#191F28] shrink-0 whitespace-nowrap">
                                  {formatWon(tx.amount)}
                                </span>
                              </div>

                              {/* 박스 본문 */}
                              <div className="w-full flex-1 min-h-0 bg-[#FFFFFF] flex items-center justify-center p-2 overflow-hidden relative">
                                {tx.receiptImage ? (
                                  <>
                                    {isLongUnSplit && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleOpenSplitEditor(tx, 'cut')
                                        }
                                        className="no-print hidden sm:flex absolute top-2 right-2 z-10 px-2 py-1 rounded-lg bg-brand-soft text-brand-primary text-[10.5px] font-bold items-center gap-1 active:scale-[0.97]"
                                      >
                                        <Scissors className="w-3 h-3" />
                                        <span>긴 영수증 · 분할</span>
                                      </button>
                                    )}
                                    <ReceiptImg
                                      src={tx.receiptImage}
                                      alt={`증빙 ${tx.evidenceNo} - ${tx.title}`}
                                      compactFallback
                                      fallbackHeightClass="h-full min-h-[120px]"
                                      onLoad={(e) =>
                                        handleRecordImageDimensions(tx.id, e)
                                      }
                                      className={`max-h-full ${
                                        fitMode === 'contain'
                                          ? 'w-full h-full object-contain'
                                          : 'w-full h-full object-cover object-top'
                                      } ${scanFilter ? 'receipt-scan-filter' : ''}`}
                                    />
                                  </>
                                ) : (
                                  <div className="w-full h-full border border-dashed border-[#D1D6DB] rounded-lg flex flex-col items-center justify-center text-center p-4 bg-[#F9FAFB]">
                                    <div className="print-type-subhead text-[#F04452] mb-1">
                                      [증빙 {tx.evidenceNo}] 영수증 미첨부
                                    </div>
                                    <div className="print-type-body text-[#6B7684] max-w-[220px] break-words [word-break:keep-all]">
                                      실물 영수증 부착란
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => onSelectTransaction(tx)}
                                      className="no-print mt-3 px-3 py-1.5 rounded-xl bg-brand-primary text-[#FFFFFF] text-[11.5px] font-semibold flex items-center gap-1 active:scale-[0.97] transition-all duration-150"
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                      사진 등록
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* 박스 하단: 상세 메모/산출근거 표시 */}
                              <div className="bg-[#F9FAFB] border-t border-[#E5E8EB] px-2.5 py-1.5 flex items-start justify-between gap-2 print-type-body tabular-nums shrink-0">
                                <span className="text-[#4E5968] whitespace-pre-wrap break-words [word-break:keep-all] leading-tight flex-1">
                                  <strong>산출근거:</strong>{' '}
                                  {tx.memo || tx.title}
                                </span>
                                <span className="text-[#6B7684] shrink-0 whitespace-nowrap">
                                  {tx.paymentMethod}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 mt-2 border-t border-[#E5E8EB] flex items-center justify-between gap-2 print-type-body text-[#6B7684] tabular-nums shrink-0">
                    <span>
                      ※ [증빙 #번호]는 {yearMonthTitle} 회계 결산 보고서(문서 1)
                      증빙 열과 일치합니다.
                    </span>
                    <span className="font-semibold text-[#4E5968] whitespace-nowrap">
                      Page {pageIdx + 1} / {receiptPageCount}
                    </span>
                  </div>
                </article>
              </A4ScalePreview>
            );
          })}
      </div>

      {/* =====================================================================
          인쇄 옵션 & 결재선 시트 (TdsDialog)
         ===================================================================== */}
      <TdsDialog
        open={isConfigExpanded}
        onClose={() => setIsConfigExpanded(false)}
        title="인쇄 옵션"
        variant="bottom-sheet"
      >
        <div className="space-y-5">
          {/* 영수증 출력 옵션 */}
          <div className="space-y-2.5">
            <h3 className="type-zone-title-ref">영수증 출력 옵션</h3>

            <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-subtle px-3.5 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <Layers
                  className="h-4 w-4 shrink-0 text-ink-muted"
                  aria-hidden="true"
                />
                <span className="text-[14px] font-semibold text-ink-primary">
                  영수증 이미지 비율
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setFitMode((prev) =>
                    prev === 'contain' ? 'width' : 'contain'
                  )
                }
                className="h-8 shrink-0 rounded-xl border border-line bg-white px-3 text-[12px] font-bold text-ink-secondary whitespace-nowrap transition hover:bg-surface-canvas active:scale-[0.97]"
              >
                {fitMode === 'contain' ? '비율: 전체 맞춤' : '비율: 폭 맞춤'}
              </button>
            </div>

            <TdsSwitch
              id="print-opt-scan-filter"
              label="스캔 보정 필터"
              checked={scanFilter}
              onChange={setScanFilter}
            />

            <TdsSwitch
              id="print-opt-include-missing"
              label="미첨부 지출 공란 표시"
              checked={includeMissingSlots}
              onChange={setIncludeMissingSlots}
            />
          </div>

          {/* 결재선 & 계정 */}
          <div className="space-y-3 border-t border-surface-recessed pt-4">
            <h3 className="type-zone-title-ref">결재선 · 계정</h3>

            <div>
              <label
                htmlFor="print-opt-account"
                className="type-meta mb-1.5 block font-semibold"
              >
                회계 계정 범위
              </label>
              <select
                id="print-opt-account"
                value={accountFilter}
                onChange={(e) =>
                  onAccountFilterChange(e.target.value as AccountType)
                }
                className="h-10 w-full rounded-xl border border-line bg-surface-subtle px-3 text-[13px] font-semibold text-ink-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
              >
                <option value="all">계정: 전체 통합</option>
                <option value="general">계정: 일반회계(운영비)</option>
                <option value="retreat">계정: 수련회·행사비</option>
                <option value="mission">계정: 목적헌금·선교</option>
              </select>
            </div>

            <TdsSwitch
              id="print-opt-approval-box"
              label="결재란 표시"
              checked={settings.showApprovalBox}
              onChange={(checked) =>
                onUpdateSettings({
                  ...settings,
                  showApprovalBox: checked,
                })
              }
            />

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="type-meta mb-1 block font-semibold">
                  소속 부서명
                </label>
                <input
                  type="text"
                  value={settings.departmentName}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      departmentName: e.target.value,
                    })
                  }
                  className="h-10 w-full rounded-xl border border-line bg-surface-subtle px-3 text-[13px] font-medium text-ink-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
              <div>
                <label className="type-meta mb-1 block font-semibold">
                  작성자(회계)
                </label>
                <input
                  type="text"
                  value={settings.authorName}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      authorName: e.target.value,
                    })
                  }
                  className="h-10 w-full rounded-xl border border-line bg-surface-subtle px-3 text-[13px] font-medium text-ink-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {([0, 1, 2, 3] as const).map((idx) => (
                <div key={idx}>
                  <label className="type-meta mb-1 block font-semibold">
                    결재란 {idx + 1}열 직분
                  </label>
                  <input
                    type="text"
                    value={settings.approvalRoles[idx]}
                    onChange={(e) => handleRoleChange(idx, e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface-subtle px-3 text-[13px] font-medium text-ink-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setIsConfigExpanded(false)}
              className="h-11 w-full rounded-2xl bg-ink-primary text-[14px] font-bold text-white transition hover:bg-ink-secondary active:scale-[0.98]"
            >
              완료
            </button>
          </div>
        </div>
      </TdsDialog>

      {/* =====================================================================
          영수증 다중 분할 & 슬롯 내 자유 배치 에디터 모달
         ===================================================================== */}
      <ReceiptSplitEditor
        open={Boolean(editorState && editingTransaction)}
        onClose={() => setEditorState(null)}
        transaction={editingTransaction}
        density={density}
        initialSlotGroups={editingInitialSlotGroups}
        initialTab={editorState?.initialTab ?? 'cut'}
        imageDimension={
          editingTransaction
            ? effectiveImageDimensions[editingTransaction.id]
            : undefined
        }
        onApply={handleApplySplitEditor}
      />
    </div>
  );
};
