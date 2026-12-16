import React from 'react';
import {
  ArrowUpRight,
  CloudUpload,
  Download,
  FileCheck2,
  FileCode2,
  Loader2,
  Printer,
} from 'lucide-react';
import {
  AppSnapshot,
  EventItem,
  FiscalTerm,
  MeetingNote,
} from '../../types/domain';
import {
  downloadMeetingNoteMarkdown,
  downloadMeetingNoteWordDoc,
  openPrintableMeetingNote,
} from '../../utils/meetingNoteDocExporter';
import { resolveWorkspaceFileHref } from '../../utils/googleAuthSession';
import { ModalActionBar, TdsModal } from '../TdsModal';

interface MeetingExportModalProps {
  note: MeetingNote | null;
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event?: EventItem;
  running: boolean;
  error: string | null;
  canCreateDriveDoc: boolean;
  onCreateDriveDoc: (note: MeetingNote) => Promise<void>;
  onToast: (message: string) => void;
  onClose: () => void;
}

export const MeetingExportModal: React.FC<MeetingExportModalProps> = ({
  note,
  snapshot,
  activeTerm,
  event,
  running,
  error,
  canCreateDriveDoc,
  onCreateDriveDoc,
  onToast,
  onClose,
}) => {
  const resolvedDocHref = note
    ? resolveWorkspaceFileHref(
        note.documentDriveFileId,
        note.documentFileUrl,
        note.scope === 'EVENT_TF'
      )
    : undefined;

  return (
    <TdsModal
      open={Boolean(note)}
      onClose={() => {
        if (!running) onClose();
      }}
      title="회의록 문서화 · 내보내기"
      footer={
        <ModalActionBar
          primary={
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="rounded-xl bg-[#191F28] px-5 py-2.5 text-[14px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-50"
            >
              닫기
            </button>
          }
        />
      }
    >
      {note && (
        <div className="space-y-3.5">
          <div className="rounded-2xl bg-[#F7F9FC] p-3.5 text-[12.5px] text-[#4E5968]">
            <p className="text-ko-wrap font-bold text-[#191F28]">{note.title}</p>
            {note.summary && (
              <p className="text-ko-wrap mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-[#6B7684]">
                {note.summary}
              </p>
            )}
          </div>

          {resolvedDocHref && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-bold text-[#007A52]">
                <FileCheck2 className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  {note.documentFileName || '생성된 공식 문서'}
                </span>
              </div>
              <a
                href={resolvedDocHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#007A52] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#006142]"
              >
                <span>문서 열기</span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              </a>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5">
            {canCreateDriveDoc && (
              <button
                type="button"
                disabled={running}
                onClick={() => void onCreateDriveDoc(note)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EEF5FF] px-4 py-3.5 text-left transition hover:bg-[#DCEBFF] disabled:opacity-60"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#3182F6] text-white">
                    {running ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <CloudUpload className="h-5 w-5" />
                    )}
                  </div>
                  <p className="text-[14px] font-bold text-[#1B64DA]">
                    {note.scope === 'EVENT_TF'
                      ? resolvedDocHref
                        ? 'TF 자료실 Google Docs 갱신'
                        : 'TF 자료실 Google Docs 생성'
                      : resolvedDocHref
                        ? '공식 보관 문서 새 버전 저장'
                        : '공식 보관 문서 생성'}
                  </p>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-[#1B64DA]" />
              </button>
            )}

            <button
              type="button"
              disabled={running}
              onClick={() => {
                const opened = openPrintableMeetingNote(
                  note,
                  snapshot,
                  activeTerm,
                  event
                );
                onToast(
                  opened
                    ? 'A4 공식 회의록 인쇄 창을 열었습니다.'
                    : 'A4 HTML 문서 파일로 다운로드했습니다.'
                );
              }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E5E8EB] bg-white px-4 py-3 text-left transition hover:bg-[#F9FAFB]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#191F28]">
                  <Printer className="h-5 w-5" />
                </div>
                <p className="text-[13.5px] font-bold text-[#191F28]">
                  A4 인쇄 / PDF 저장
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-[#8B95A1]" />
            </button>

            <div className="grid grid-cols-1 gap-2.5 @min-[420px]:grid-cols-2">
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  downloadMeetingNoteWordDoc(note, snapshot, activeTerm, event);
                  onToast('Word 문서(.doc)를 다운로드했습니다.');
                }}
                className="flex items-center gap-2.5 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-left transition hover:bg-[#F9FAFB]"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA]">
                  <Download className="h-4 w-4" />
                </div>
                <p className="text-[13px] font-bold text-[#191F28]">
                  Word (.doc)
                </p>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => {
                  downloadMeetingNoteMarkdown(note, snapshot, activeTerm, event);
                  onToast('Markdown(.md) 파일을 다운로드했습니다.');
                }}
                className="flex items-center gap-2.5 rounded-2xl border border-[#E5E8EB] bg-white px-3.5 py-3 text-left transition hover:bg-[#F9FAFB]"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968]">
                  <FileCode2 className="h-4 w-4" />
                </div>
                <p className="text-[13px] font-bold text-[#191F28]">
                  Markdown (.md)
                </p>
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="text-ko-wrap rounded-xl bg-[#FFF0F1] px-3 py-2 text-[12px] font-semibold text-[#C81E2B]"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </TdsModal>
  );
};
