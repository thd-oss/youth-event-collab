import React, { useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Copy,
  Download,
  ExternalLink,
  File,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Lock,
  MoreHorizontal,
  Presentation,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileCategory,
  DriveFileItem,
  DriveQuotaInfo,
  EventItem,
  FiscalTerm,
  Member,
} from '../types/domain';
import {
  DRIVE_CATEGORY_LABELS,
  formatFileSize,
} from '../utils/fileFormatters';
import { TdsModal } from './TdsModal';
import { EmptyStateCard, RolePill } from './UiPrimitives';

interface UploadingJob {
  localId: string;
  fileName: string;
  sizeBytes: number;
  percent: number;
  controller: AbortController;
}

interface DriveFilesPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  quota: DriveQuotaInfo | null;
  canDeleteAny: boolean;
  onUploadFile: (params: {
    eventId: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onDownloadFile: (fileItem: DriveFileItem) => Promise<void>;
  onPreviewFile: (fileItem: DriveFileItem) => Promise<void>;
  onToggleSharing: (fileItem: DriveFileItem, isPublic: boolean) => Promise<void>;
  onDeleteFile: (fileItem: DriveFileItem) => Promise<void>;
  onToast: (message: string) => void;
}

const CATEGORY_ICON: Record<
  DriveFileCategory,
  React.ComponentType<{ className?: string }>
> = {
  video: Film,
  slide: Presentation,
  image: ImageIcon,
  document: FileText,
  etc: File,
};

const CATEGORY_COLOR: Record<
  DriveFileCategory,
  'rose' | 'amber' | 'violet' | 'blue' | 'slate'
> = {
  video: 'rose',
  slide: 'amber',
  image: 'violet',
  document: 'blue',
  etc: 'slate',
};

export const DriveFilesPanel: React.FC<DriveFilesPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  quota,
  canDeleteAny,
  onUploadFile,
  onDownloadFile,
  onPreviewFile,
  onToggleSharing,
  onDeleteFile,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | DriveFileCategory>('all');
  const [shareByDefault, setShareByDefault] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingJobs, setUploadingJobs] = useState<UploadingJob[]>([]);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [menuFile, setMenuFile] = useState<DriveFileItem | null>(null);

  const eventFiles = useMemo(
    () =>
      (snapshot.driveFiles || [])
        .filter((f) => f.eventId === event.id)
        .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1)),
    [snapshot.driveFiles, event.id]
  );

  const filteredFiles = useMemo(
    () =>
      categoryFilter === 'all'
        ? eventFiles
        : eventFiles.filter((f) => f.category === categoryFilter),
    [eventFiles, categoryFilter]
  );

  const usedPct =
    quota && quota.limitBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.limitBytes) * 100))
      : 0;

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    for (const file of files) {
      const localId = `${file.name}-${Date.now()}-${Math.random()}`;
      const controller = new AbortController();
      setUploadingJobs((prev) => [
        ...prev,
        {
          localId,
          fileName: file.name,
          sizeBytes: file.size,
          percent: 0,
          controller,
        },
      ]);

      try {
        await onUploadFile({
          eventId: event.id,
          file,
          sharePublic: shareByDefault,
          signal: controller.signal,
          onProgress: (pct) => {
            setUploadingJobs((prev) =>
              prev.map((j) => (j.localId === localId ? { ...j, percent: pct } : j))
            );
          },
        });
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          onToast(`"${file.name}" 업로드를 취소했습니다.`);
        } else {
          onToast(
            err instanceof Error
              ? err.message
              : `"${file.name}" 업로드 중 오류가 발생했습니다.`
          );
        }
      } finally {
        setUploadingJobs((prev) => prev.filter((j) => j.localId !== localId));
      }
    }
  };

  const handleCopyShareLink = async (file: DriveFileItem) => {
    if (!file.isPublicShared) {
      onToast('먼저 외부 링크 공유 스위치를 켜주세요.');
      return;
    }
    try {
      await navigator.clipboard.writeText(file.webViewLink);
      onToast(`"${file.name}" 외부 공유 링크를 복사했습니다.`);
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void handleFilesSelected(e.dataTransfer.files);
        }
      }}
      className="relative space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs"
    >
      {/* 전체 패널 드래그 오버레이 */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#3182F6] bg-[#E8F3FF]/90 p-6 text-center backdrop-blur-xs sm:rounded-3xl">
          <UploadCloud className="h-10 w-10 text-[#1B64DA]" />
          <p className="mt-2 text-[14px] font-bold text-[#1B64DA] break-keep sm:text-[15px]">
            여기에 파일을 놓으면 청년부 공용 드라이브에 바로 업로드됩니다
          </p>
        </div>
      )}

      {/* 숨겨진 다중 파일 입력 */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* 자료실 툴바 */}
      <div className="flex flex-col gap-3 border-b border-[#F2F4F6] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          <Cloud className="mt-0.5 h-5 w-5 shrink-0 text-[#3182F6] sm:mt-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <h3 className="text-[14px] font-bold leading-snug text-[#191F28] break-keep">
                <span className="font-medium text-[#8B95A1]">{activeTerm.name} / </span>
                <span>{event.title}</span>
              </h3>
              <RolePill
                label={quota?.source === 'google_drive' ? 'Drive 연결' : '로컬 데모'}
                colorToken={quota?.source === 'google_drive' ? 'emerald' : 'blue'}
              />
            </div>
            {quota && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <div className="w-24 sm:w-28">
                  <progress
                    max={100}
                    value={usedPct}
                    aria-label="청년부 공용 드라이브 사용 용량"
                    className="tds-progress"
                    style={
                      {
                        '--progress-bar-fill':
                          usedPct >= 85
                            ? '#F04452'
                            : usedPct >= 65
                            ? '#F59E0B'
                            : '#3182F6',
                      } as React.CSSProperties
                    }
                  />
                </div>
                <span className="whitespace-nowrap text-[11.5px] font-medium text-[#6B7684] tabular-nums">
                  {formatFileSize(quota.usedBytes)} / {formatFileSize(quota.limitBytes)} ({usedPct}%)
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:shrink-0">
          <label className="inline-flex cursor-pointer items-center justify-between gap-2.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] sm:justify-start">
            <span>업로드 시 외부 공유</span>
            <input
              type="checkbox"
              {...({ switch: '' } as Record<string, unknown>)}
              checked={shareByDefault}
              onChange={(e) => setShareByDefault(e.target.checked)}
            />
          </label>
          <div className="flex items-center gap-2">
            {event.driveFolderUrl && (
              <a
                href={event.driveFolderUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB] sm:flex-none"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                <span>폴더 열기</span>
              </a>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] sm:flex-none"
            >
              <UploadCloud className="h-4 w-4 shrink-0" />
              <span>파일 업로드</span>
            </button>
          </div>
        </div>
      </div>

      {/* 진행 중인 업로드 바 */}
      {uploadingJobs.length > 0 && (
        <div className="space-y-2">
          {uploadingJobs.map((job) => (
            <div
              key={job.localId}
              className="rounded-2xl border border-[#BFDBFE] bg-[#E8F3FF]/40 px-3.5 py-2.5 sm:px-4"
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                <span className="min-w-0 truncate font-semibold text-[#191F28]">
                  {job.fileName} ({formatFileSize(job.sizeBytes)})
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-bold text-[#1B64DA] tabular-nums">
                    {job.percent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => job.controller.abort()}
                    aria-label={`${job.fileName} 업로드 취소`}
                    className="rounded-lg bg-white p-1 text-[#6B7684] hover:text-[#C81E2B]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <progress
                max={100}
                value={job.percent > 0 ? job.percent : undefined}
                aria-label={`${job.fileName} 업로드 진행률`}
                className="tds-progress"
              />
            </div>
          ))}
        </div>
      )}

      {/* 유형별 필터 칩 + 드래그 힌트 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar sm:flex-wrap sm:overflow-visible sm:pb-0">
          {(
            [
              ['all', `전체 ${eventFiles.length}`],
              ['video', '영상'],
              ['slide', '슬라이드'],
              ['image', '이미지·포스터'],
              ['document', '문서·예산'],
              ['etc', '기타'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setCategoryFilter(key)}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                categoryFilter === key
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="hidden text-[11.5px] text-[#8B95A1] sm:inline">
          파일을 이 영역으로 끌어다 놓아도 업로드됩니다.
        </span>
      </div>

      {/* 파일 리스트 */}
      {filteredFiles.length === 0 ? (
        <EmptyStateCard
          title="아직 올라온 행사 자료가 없습니다"
          description="파일 업로드 버튼을 누르거나 파일을 이 화면으로 끌어다 놓으세요."
        />
      ) : (
        <div className="divide-y divide-[#F2F4F6]">
          {filteredFiles.map((file) => {
            const Icon = CATEGORY_ICON[file.category] || File;
            const uploader = snapshot.members.find(
              (m) => m.id === file.uploadedByMemberId
            );
            const linkedTask = file.taskId
              ? snapshot.tasks.find((t) => t.id === file.taskId)
              : undefined;
            const canDelete =
              canDeleteAny || file.uploadedByMemberId === currentMember.id;
            const isBusy = busyFileId === file.id;

            return (
              <div
                key={file.id}
                className="flex items-center justify-between gap-2.5 py-3 first:pt-1 last:pb-1 lg:gap-4"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968]">
                    <Icon className="h-[18px] w-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      title={file.name}
                      className="truncate text-[14.5px] font-semibold text-[#191F28] lg:text-[14px]"
                    >
                      {file.name}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[12px] text-[#6B7684] lg:flex-wrap lg:overflow-visible">
                      <span className="hidden lg:inline-flex">
                        <RolePill
                          label={DRIVE_CATEGORY_LABELS[file.category]}
                          colorToken={CATEGORY_COLOR[file.category]}
                        />
                      </span>
                      <span className="shrink-0 whitespace-nowrap lg:hidden">
                        {DRIVE_CATEGORY_LABELS[file.category]}
                      </span>
                      <span className="shrink-0 text-[#D1D6DB] lg:hidden" aria-hidden="true">
                        ·
                      </span>
                      <span className="shrink-0 whitespace-nowrap tabular-nums">
                        {formatFileSize(file.sizeBytes)}
                      </span>
                      <span className="shrink-0 text-[#D1D6DB]" aria-hidden="true">
                        ·
                      </span>
                      <span className="truncate whitespace-nowrap">
                        {uploader?.name || '멤버'}
                      </span>
                      <span className="shrink-0 text-[#D1D6DB]" aria-hidden="true">
                        ·
                      </span>
                      {file.isPublicShared ? (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold text-[#007A52]">
                          <Globe className="h-3 w-3 shrink-0" />
                          공유
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[#8B95A1]">
                          <Lock className="h-3 w-3 shrink-0" />
                          내부
                        </span>
                      )}
                      {linkedTask && (
                        <span className="hidden max-w-full truncate font-medium text-[#1B64DA] lg:inline">
                          · {linkedTask.title}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 모바일: 다운로드 + Menu Sheet 2개 컨트롤로 절제 */}
                <div className="flex shrink-0 items-center gap-1.5 lg:hidden">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDownloadFile(file)}
                    aria-label={`${file.name} 다운로드`}
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA] transition active:bg-[#D4E8FF]"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setMenuFile(file)}
                    aria-label={`${file.name} 더보기 메뉴`}
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968] transition active:bg-[#E5E8EB]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>

                {/* 데스크톱: 인라인 액션 바 */}
                <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onPreviewFile(file)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    <span>보기</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDownloadFile(file)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-2.5 py-1.5 text-[12px] font-semibold text-[#1B64DA] transition hover:bg-[#D4E8FF]"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span>다운로드</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleCopyShareLink(file)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>링크 복사</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={async () => {
                      setBusyFileId(file.id);
                      try {
                        await onToggleSharing(file, !file.isPublicShared);
                      } finally {
                        setBusyFileId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6]"
                  >
                    {file.isPublicShared ? '공유 끄기' : '공유 켜기'}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setBusyFileId(file.id);
                        try {
                          await onDeleteFile(file);
                        } finally {
                          setBusyFileId(null);
                        }
                      }}
                      aria-label={`${file.name} 삭제`}
                      className="rounded-xl bg-[#FFEBEE] p-1.5 text-[#C81E2B] transition hover:bg-[#FFD7DC]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 모바일 파일 액션 Menu Sheet */}
      <TdsModal
        open={Boolean(menuFile)}
        onClose={() => setMenuFile(null)}
        title={menuFile?.name || ''}
        subtitle={
          menuFile
            ? `${DRIVE_CATEGORY_LABELS[menuFile.category]} · ${formatFileSize(
                menuFile.sizeBytes
              )} · ${menuFile.isPublicShared ? '외부 공유 중' : '내부 전용'}`
            : undefined
        }
      >
        {menuFile && (
          <div className="divide-y divide-[#F2F4F6]">
            <button
              type="button"
              onClick={() => {
                const target = menuFile;
                setMenuFile(null);
                void onPreviewFile(target);
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <ExternalLink className="h-4 w-4 text-[#4E5968]" />
              <span>미리보기 열기</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuFile;
                setMenuFile(null);
                void onDownloadFile(target);
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <Download className="h-4 w-4 text-[#3182F6]" />
              <span>파일 다운로드</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuFile;
                setMenuFile(null);
                void handleCopyShareLink(target);
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <Copy className="h-4 w-4 text-[#4E5968]" />
              <span>외부 공유 링크 복사</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const target = menuFile;
                setMenuFile(null);
                setBusyFileId(target.id);
                try {
                  await onToggleSharing(target, !target.isPublicShared);
                } finally {
                  setBusyFileId(null);
                }
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              {menuFile.isPublicShared ? (
                <>
                  <Lock className="h-4 w-4 text-[#4E5968]" />
                  <span>외부 링크 공유 끄기</span>
                </>
              ) : (
                <>
                  <Globe className="h-4 w-4 text-[#007A52]" />
                  <span>외부 링크 공유 켜기</span>
                </>
              )}
            </button>
            {(canDeleteAny || menuFile.uploadedByMemberId === currentMember.id) && (
              <button
                type="button"
                onClick={async () => {
                  const target = menuFile;
                  setMenuFile(null);
                  setBusyFileId(target.id);
                  try {
                    await onDeleteFile(target);
                  } finally {
                    setBusyFileId(null);
                  }
                }}
                className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
              >
                <Trash2 className="h-4 w-4" />
                <span>파일 삭제</span>
              </button>
            )}
          </div>
        )}
      </TdsModal>
    </section>
  );
};
