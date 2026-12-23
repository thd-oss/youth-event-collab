import React, { useEffect, useState } from 'react';
import { Check, Download, Plus, Table2, Trash2 } from 'lucide-react';
import { AppSnapshot, FiscalTerm } from '../types/domain';
import {
  buildRotationSheetRows,
  downloadMasterWorkbookFile,
  ROTATION_SHEET_HEADERS,
} from '../utils/sheetsSyncEngine';
import { ModalActionBar, TdsModal } from './TdsModal';

interface RotationSheetDemoModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  onClose: () => void;
  onApplyRows: (rows: string[][]) => void;
}

/**
 * 테스트 프리뷰(데모 에디션)용 '5_정기순번표' 스프레드시트 편집기.
 * - 실사용(Google 로그인) 환경에서는 실제 Google Sheets '#gid' 탭이 새 창으로 열리며,
 *   데모 환경에서는 동일한 9열 테이블을 직접 수정해 실제 병합 엔진(mergePulledRotationRows)을 테스트할 수 있다.
 */
export const RotationSheetDemoModal: React.FC<RotationSheetDemoModalProps> = ({
  open,
  snapshot,
  activeTerm,
  onClose,
  onApplyRows,
}) => {
  const [rows, setRows] = useState<string[][]>([]);

  useEffect(() => {
    if (open) {
      setRows(buildRotationSheetRows(snapshot, activeTerm));
    }
  }, [open, snapshot, activeTerm]);

  const dataRows = rows.slice(1);
  const visibleCols = ROTATION_SHEET_HEADERS.slice(0, 7);

  const updateCell = (rowIdx: number, colIdx: number, value: string) => {
    setRows((prev) =>
      prev.map((r, idx) => {
        if (idx !== rowIdx + 1) return r;
        const copy = [...r];
        while (copy.length < ROTATION_SHEET_HEADERS.length) copy.push('');
        copy[colIdx] = value;
        return copy;
      })
    );
  };

  const addEmptyRow = () => {
    const lastRow = dataRows[dataRows.length - 1];
    setRows((prev) => [
      ...prev,
      [
        lastRow?.[0] || '새 순번표',
        lastRow?.[1] || '월간',
        '',
        '',
        '',
        '',
        '',
        lastRow?.[7] || '',
        '',
      ],
    ]);
  };

  const removeRow = (rowIdx: number) => {
    setRows((prev) => prev.filter((_, idx) => idx !== rowIdx + 1));
  };

  return (
    <TdsModal
      open={open}
      onClose={onClose}
      title="정기순번표 일괄 편집"
      contextMeta={
        <span className="inline-flex items-center gap-t1 rounded-md bg-[#E6F9F1] px-2 py-0.5 text-[11px] font-bold text-[#007A52]">
          <Table2 className="h-3 w-3" />
          <span>{activeTerm.name} · 표 편집</span>
        </span>
      }
      footer={
        <ModalActionBar
          secondary={
            <button
              type="button"
              onClick={() => downloadMasterWorkbookFile(snapshot, activeTerm)}
              className="inline-flex items-center gap-t1 rounded-xl border border-line bg-white px-3.5 py-2.5 text-[13px] font-bold text-ink-secondary hover:bg-surface-subtle"
            >
              <Download className="h-3.5 w-3.5" />
              <span>엑셀 내려받기</span>
            </button>
          }
          primary={
            <button
              type="button"
              onClick={() => {
                onApplyRows(rows);
                onClose();
              }}
              className="inline-flex items-center gap-t1 rounded-xl bg-brand-primary px-4 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-brand-primary-hover"
            >
              <Check className="h-4 w-4" />
              <span>앱에 반영</span>
            </button>
          }
        />
      }
    >
      <div className="space-y-t3">
        <div className="flex items-center justify-between gap-t2">
          <span className="text-[12px] font-semibold text-ink-muted tabular-nums">
            총 {dataRows.length}행
          </span>
          <button
            type="button"
            onClick={addEmptyRow}
            className="inline-flex items-center gap-t1 rounded-xl bg-brand-soft px-2.5 py-1.5 text-[12px] font-bold text-brand-primary hover:bg-brand-border"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>행 추가</span>
          </button>
        </div>

        <div className="max-h-[55vh] overflow-auto rounded-2xl bg-white shadow-tile">
          <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
            <thead className="sticky top-0 z-10 bg-surface-canvas text-ink-secondary">
              <tr>
                {visibleCols.map((col, idx) => (
                  <th
                    key={col}
                    className={`border-b border-r border-line px-2 py-2 font-bold last:border-r-0 ${
                      idx === 0
                        ? 'min-w-[135px]'
                        : idx === 1 || idx === 2
                        ? 'w-[60px]'
                        : idx === 3
                        ? 'w-[104px]'
                        : idx === 4 || idx === 5
                        ? 'w-[96px]'
                        : 'min-w-[140px]'
                    }`}
                  >
                    {col}
                  </th>
                ))}
                <th className="w-8 border-b border-line px-1 py-2 text-center" />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-canvas bg-white">
              {dataRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-surface-subtle">
                  {visibleCols.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="border-r border-surface-canvas p-1 last:border-r-0"
                    >
                      <input
                        type="text"
                        aria-label={`${visibleCols[cIdx]} ${rIdx + 1}행`}
                        value={row[cIdx] || ''}
                        onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                        className="w-full rounded-lg bg-transparent px-1.5 py-1 text-[12px] font-medium text-ink-primary outline-none focus:bg-[#F4F8FF] focus:ring-1 focus:ring-brand-primary"
                      />
                    </td>
                  ))}
                  <td className="p-1 text-center">
                    <button
                      type="button"
                      aria-label={`${rIdx + 1}행 삭제`}
                      onClick={() => removeRow(rIdx)}
                      className="rounded p-1 text-ink-subtle hover:bg-[#FFF0F1] hover:text-[#C81E2B]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </TdsModal>
  );
};
