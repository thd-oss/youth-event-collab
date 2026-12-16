import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Lock,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  AppSnapshot,
  DriveFileCategory,
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  EventItem,
  FiscalTerm,
  Member,
} from '../types/domain';
import {
  DRIVE_CATEGORY_LABELS,
  formatFileSize,
} from '../utils/fileFormatters';
import {
  canManageEventDriveAccess,
  getEffectiveDriveFolderAccess,
  getMemberStandingRoles,
} from '../utils/permissions';
import { ConfirmActionModal } from './ConfirmActionModal';
import { ModalActionBar, TdsModal } from './TdsModal';
import {
  ActionOverflowMenu,
  ActionOverflowMenuItem,
  ContentZone,
  EmptyStateCard,
  ExpandableMemberChips,
  FilenameTruncate,
  RolePill,
} from './UiPrimitives';
import { DriveFolderPermissionModal } from './workspace/DriveFolderPermissionModal';

interface UploadingJob {
  localId: string;
  fileName: string;
  sizeBytes: number;
  percent: number;
  controller: AbortController;
}

type SortKey = 'newest' | 'name' | 'size';

interface DriveFilesPanelProps {
  snapshot: AppSnapshot;
  activeTerm: FiscalTerm;
  event: EventItem;
  currentMember: Member;
  quota: DriveQuotaInfo | null;
  canDeleteAny: boolean;
  onUploadFile: (params: {
    eventId: string;
    folderId?: string;
    parentDriveFolderId?: string;
    file: File;
    sharePublic: boolean;
    onProgress: (pct: number) => void;
    signal: AbortSignal;
  }) => Promise<DriveFileItem | null>;
  onCreateSubfolder: (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
    folderName: string;
  }) => Promise<DriveFolderItem | null>;
  onSyncFolderContents: (params: {
    eventId: string;
    parentFolderId?: string;
    parentDriveFolderId?: string;
  }) => Promise<void>;
  onUpdateFolderPermission: (params: {
    eventId: string;
    memberId: string;
    role: DriveFolderAccessRole;
  }) => Promise<void>;
  onBulkUpdateFolderPermissions: (params: {
    eventId: string;
    updates: Array<{ memberId: string; role: DriveFolderAccessRole }>;
  }) => Promise<void>;
  onDownloadFile: (fileItem: DriveFileItem) => Promise<void>;
  onPreviewFile: (fileItem: DriveFileItem) => Promise<void>;
  onToggleSharing: (
    fileItem: DriveFileItem,
    isPublic: boolean
  ) => Promise<void>;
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

const CATEGORY_FILTER_OPTIONS: ReadonlyArray<
  readonly ['all' | DriveFileCategory, string]
> = [
  ['all', '전체'],
  ['video', '영상'],
  ['slide', '슬라이드'],
  ['image', '이미지·포스터'],
  ['document', '문서·예산'],
  ['etc', '기타'],
];

const SORT_OPTIONS: ReadonlyArray<readonly [SortKey, string]> = [
  ['newest', '최신순'],
  ['name', '이름순'],
  ['size', '용량 큰 순'],
];

/**
 * 개별 행사 작업실 [자료] 탭.
 * - 상단 1줄 컨트롤 바(필터 시트 + 단일 Primary CTA '파일 업로드' + ⋯ 메뉴)로 작업실 4탭 규격을 통일한다.
 * - 빈 상태 '새 폴더' 중복 노출을 제거하고, 파일 행 더보기를 Portal 기반 ActionOverflowMenu 1종으로 일원화한다.
 */
export const DriveFilesPanel: React.FC<DriveFilesPanelProps> = ({
  snapshot,
  activeTerm,
  event,
  currentMember,
  quota,
  canDeleteAny,
  onUploadFile,
  onCreateSubfolder,
  onSyncFolderContents,
  onUpdateFolderPermission,
  onBulkUpdateFolderPermissions,
  onDownloadFile,
  onPreviewFile,
  onToggleSharing,
  onDeleteFile,
  onToast,
}) => {
  const uid = useId().replace(/:/g, '');
  const searchInputId = `${uid}-file-search`;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | DriveFileCategory>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [shareByDefault, setShareByDefault] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingJobs, setUploadingJobs] = useState<UploadingJob[]>([]);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [pendingDeleteFile, setPendingDeleteFile] =
    useState<DriveFileItem | null>(null);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [accessModalOpen, setAccessModalOpen] = useState(false);

  useEffect(() => {
    setCurrentFolderId(null);
    setSearchQuery('');
    setCategoryFilter('all');
    setSortBy('newest');
    setNewFolderOpen(false);
    setNewFolderName('');
    setPendingDeleteFile(null);
  }, [event.id]);

  const myAccess = useMemo(
    () =>
      getEffectiveDriveFolderAccess(
        snapshot,
        activeTerm.id,
        event.id,
        currentMember.id
      ),
    [snapshot, activeTerm.id, event.id, currentMember.id]
  );

  const canManageAccess = useMemo(
    () =>
      canManageEventDriveAccess(
        snapshot,
        activeTerm.id,
        event.id,
        currentMember.id
      ),
    [snapshot, activeTerm.id, event.id, currentMember.id]
  );

  const canWrite = myAccess.role === 'writer';
  const canRead = myAccess.role === 'reader' || myAccess.role === 'writer';

  const memberAccessList = useMemo(() => {
    const tfRoleMap = new Map(snapshot.tfRoles.map((r) => [r.id, r.name]));
    return snapshot.members.map((member) => {
      const access = getEffectiveDriveFolderAccess(
        snapshot,
        activeTerm.id,
        event.id,
        member.id
      );
      const standingNames = getMemberStandingRoles(
        snapshot,
        activeTerm.id,
        member.id
      ).map((r) => r.name);
      const tfAssign = snapshot.tfAssignments.find(
        (a) => a.eventId === event.id && a.memberId === member.id
      );
      const tfRoleName = tfAssign ? tfRoleMap.get(tfAssign.tfRoleId) : undefined;
      return {
        member,
        access,
        roleLabel:
          [...standingNames, ...(tfRoleName ? [`TF ${tfRoleName}`] : [])].join(
            ' · '
          ) || '청년부 리더',
      };
    });
  }, [snapshot, activeTerm.id, event.id]);

  const accessSummary = useMemo(() => {
    let writers = 0;
    let readers = 0;
    let blocked = 0;
    memberAccessList.forEach(({ access }) => {
      if (access.role === 'writer') writers += 1;
      else if (access.role === 'reader') readers += 1;
      else blocked += 1;
    });
    return { writers, readers, blocked, allowed: writers + readers };
  }, [memberAccessList]);

  const eventManagers = useMemo(
    () =>
      memberAccessList
        .filter((item) => item.access.isManager)
        .map((item) => item.member),
    [memberAccessList]
  );

  const eventFolders = useMemo(
    () => (snapshot.driveFolders || []).filter((f) => f.eventId === event.id),
    [snapshot.driveFolders, event.id]
  );

  const folderById = useMemo(
    () => new Map(eventFolders.map((f) => [f.id, f])),
    [eventFolders]
  );

  const currentFolder = currentFolderId
    ? folderById.get(currentFolderId) || null
    : null;

  const breadcrumbs = useMemo(() => {
    const chain: DriveFolderItem[] = [];
    const visited = new Set<string>();
    let cursor: DriveFolderItem | undefined = currentFolder || undefined;
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parentFolderId
        ? folderById.get(cursor.parentFolderId)
        : undefined;
    }
    return chain;
  }, [currentFolder, folderById]);

  const eventFiles = useMemo(
    () => (snapshot.driveFiles || []).filter((f) => f.eventId === event.id),
    [snapshot.driveFiles, event.id]
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  const visibleFolders = useMemo(() => {
    const base = isSearching
      ? eventFolders.filter((f) =>
          f.name.toLowerCase().includes(normalizedSearch)
        )
      : eventFolders.filter(
          (f) => (f.parentFolderId || null) === currentFolderId
        );
    return [...base].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [eventFolders, isSearching, normalizedSearch, currentFolderId]);

  const visibleFiles = useMemo(() => {
    const scoped = isSearching
      ? eventFiles.filter((f) => f.name.toLowerCase().includes(normalizedSearch))
      : eventFiles.filter((f) => (f.folderId || null) === currentFolderId);

    const byCat =
      categoryFilter === 'all'
        ? scoped
        : scoped.filter((f) => f.category === categoryFilter);

    return [...byCat].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'ko');
      if (sortBy === 'size') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      return a.uploadedAt < b.uploadedAt ? 1 : -1;
    });
  }, [
    eventFiles,
    isSearching,
    normalizedSearch,
    currentFolderId,
    categoryFilter,
    sortBy,
  ]);

  const usedPct =
    quota && quota.limitBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.limitBytes) * 100))
      : 0;

  const activeFilterCount =
    (categoryFilter !== 'all' ? 1 : 0) + (sortBy !== 'newest' ? 1 : 0);

  const hasItemsInWorkspace =
    eventFiles.length > 0 || eventFolders.length > 0;
  const hasVisibleContent =
    (categoryFilter === 'all' && visibleFolders.length > 0) ||
    visibleFiles.length > 0;

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    if (!canWrite) {
      onToast('이 행사 폴더에 업로드할 수 있는 편집 권한이 없습니다.');
      return;
    }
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
          folderId: currentFolder?.id,
          parentDriveFolderId:
            currentFolder?.driveFolderId || event.driveFolderId,
          file,
          sharePublic: shareByDefault,
          signal: controller.signal,
          onProgress: (pct) => {
            setUploadingJobs((prev) =>
              prev.map((j) =>
                j.localId === localId ? { ...j, percent: pct } : j
              )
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

  const handleCreateSubfolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || !canWrite) return;

    const duplicated = eventFolders.some(
      (f) =>
        (f.parentFolderId || null) === currentFolderId &&
        f.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicated) {
      onToast('현재 위치에 같은 이름의 폴더가 이미 있습니다.');
      return;
    }

    setCreatingFolder(true);
    try {
      const created = await onCreateSubfolder({
        eventId: event.id,
        parentFolderId: currentFolder?.id,
        parentDriveFolderId:
          currentFolder?.driveFolderId || event.driveFolderId,
        folderName: trimmed,
      });
      if (created) {
        setNewFolderName('');
        setNewFolderOpen(false);
      }
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncFolderContents({
        eventId: event.id,
        parentFolderId: currentFolder?.id,
        parentDriveFolderId:
          currentFolder?.driveFolderId || event.driveFolderId,
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyShareLink = async (file: DriveFileItem) => {
    if (!file.isPublicShared) {
      onToast('먼저 외부 공유를 켜주세요.');
      return;
    }
    try {
      await navigator.clipboard.writeText(file.webViewLink);
      onToast(`"${file.name}" 공유 링크를 복사했습니다.`);
    } catch {
      onToast('클립보드 복사에 실패했습니다.');
    }
  };

  if (!canRead) {
    return (
      <ContentZone variant="action" className="py-6">
        <div className="mx-auto max-w-md space-y-3 py-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF0F1] text-[#C81E2B]">
            <ShieldOff className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-ko-wrap text-[1rem] font-bold text-[#191F28]">
              폴더 접근 권한이 없습니다
            </p>
            <p className="text-ko-wrap text-[0.8125rem] leading-relaxed text-[#6B7684]">
              아래 관리자에게 폴더 권한을 요청해 주세요.
            </p>
          </div>
          {eventManagers.length > 0 && (
            <div className="space-y-2 rounded-2xl bg-[#F7F9FC] px-4 py-3">
              <p className="text-[11.5px] font-semibold text-[#8B95A1]">
                폴더 관리자
              </p>
              <div className="flex justify-center">
                <ExpandableMemberChips
                  names={eventManagers.map((m) => m.name)}
                  className="justify-center"
                />
              </div>
            </div>
          )}
        </div>
      </ContentZone>
    );
  }

  const driveOverflowItems: ActionOverflowMenuItem[] = [];
  if (canWrite) {
    driveOverflowItems.push({
      id: 'new_folder',
      label: '새 폴더 만들기',
      icon: <FolderPlus className="h-4 w-4 text-[#4E5968]" />,
      onClick: () => setNewFolderOpen((v) => !v),
    });
  }
  if (canManageAccess) {
    driveOverflowItems.push({
      id: 'access',
      label: `TF Drive 권한 관리 (${accessSummary.allowed}명)`,
      icon: <ShieldCheck className="h-4 w-4 text-[#1B64DA]" />,
      onClick: () => setAccessModalOpen(true),
    });
  }
  const driveHref = currentFolder?.webViewLink || event.driveFolderUrl;
  if (driveHref) {
    driveOverflowItems.push({
      id: 'open_drive',
      label: 'TF Drive 폴더 열기',
      icon: <FolderOpen className="h-4 w-4 text-[#3182F6]" />,
      onClick: () => {
        window.open(driveHref, '_blank', 'noopener,noreferrer');
      },
    });
  }
  driveOverflowItems.push({
    id: 'sync',
    label: syncing ? '새로고침 중...' : '폴더 새로고침',
    icon: (
      <RefreshCw
        className={`h-4 w-4 text-[#4E5968] ${syncing ? 'animate-spin' : ''}`}
      />
    ),
    onClick: () => {
      void handleSync();
    },
  });
  if (canWrite) {
    driveOverflowItems.push({
      id: 'toggle_share',
      label: shareByDefault
        ? '업로드 시 외부 공유 끄기'
        : '업로드 시 외부 공유 켜기',
      icon: shareByDefault ? (
        <Globe className="h-4 w-4 text-[#007A52]" />
      ) : (
        <Lock className="h-4 w-4 text-[#8B95A1]" />
      ),
      dividerBefore: true,
      onClick: () => setShareByDefault((v) => !v),
    });
  }

  return (
    <div className="@container space-y-2.5 md:space-y-4">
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

      {/* 4탭 공통 1줄 컨트롤 바 (필터 · 단일 Primary CTA '파일 업로드' · ⋯) */}
      <section className="flex flex-wrap items-center justify-between gap-2 px-4 py-0.5 md:px-0.5 md:py-0">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {hasItemsInWorkspace && (
            <>
              <button
                type="button"
                onClick={() => setFilterSheetOpen(true)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1 text-[12px] font-semibold touch-manipulation select-none transition-colors duration-150 ${
                  activeFilterCount > 0
                    ? 'bg-[#191F28] text-white shadow-2xs'
                    : 'bg-white text-[#4E5968] ring-1 ring-[#E2E7EE] hover:text-[#191F28]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>필터</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10.5px] font-bold leading-none tabular-nums">
                    {activeFilterCount}
                  </span>
                )}
              </button>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('all');
                    setSortBy('newest');
                  }}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 py-1 text-[12px] font-semibold text-[#6B7684] touch-manipulation hover:bg-white hover:text-[#191F28]"
                >
                  <RotateCcw className="h-3 w-3 shrink-0" />
                  <span>초기화</span>
                </button>
              )}
            </>
          )}
          {!canWrite && (
            <RolePill label="보기 전용" colorToken="amber" size="xs" />
          )}
          {quota && (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-[#8B95A1] tabular-nums">
              <span>
                {formatFileSize(quota.usedBytes)} /{' '}
                {formatFileSize(quota.limitBytes)}
              </span>
              {usedPct >= 85 && (
                <span className="font-bold text-[#D92D20]">({usedPct}%)</span>
              )}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {canWrite && (hasVisibleContent || isSearching || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-1.5 text-[12px] font-bold text-white shadow-2xs touch-manipulation transition hover:bg-[#1B64DA] active:scale-[0.97]"
            >
              <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>파일 업로드</span>
            </button>
          )}
          <ActionOverflowMenu
            label="자료실 추가 메뉴"
            items={driveOverflowItems}
          />
        </div>
      </section>

      <ContentZone variant="action" className="relative space-y-3.5">
        <div
          onDragOver={(e) => {
            if (!canWrite) return;
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setIsDragging(false);
          }}
          onDrop={(e) => {
            if (!canWrite) return;
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          className="space-y-3.5"
        >
          {isDragging && canWrite && (
            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#3182F6] bg-[#E8F3FF]/90 p-6 text-center backdrop-blur-xs sm:rounded-3xl">
              <UploadCloud
                className="h-10 w-10 text-[#1B64DA]"
                aria-hidden="true"
              />
              <p className="text-ko-wrap mt-2 text-[0.9375rem] font-bold text-[#1B64DA]">
                {currentFolder
                  ? `"${currentFolder.name}"에 놓아 업로드`
                  : '여기에 놓아 업로드'}
              </p>
            </div>
          )}

          {/* 폴더 경로 브레드크럼 */}
          {(breadcrumbs.length > 0 || isSearching) && (
            <div className="flex items-center rounded-2xl bg-[#F7F9FC] px-3 py-1.5">
              <nav
                aria-label="드라이브 폴더 경로"
                className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-[12.5px]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setCurrentFolderId(null);
                    setSearchQuery('');
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 transition ${
                    !currentFolderId && !isSearching
                      ? 'bg-white font-bold text-[#191F28] shadow-2xs'
                      : 'font-medium text-[#6B7684] hover:bg-white hover:text-[#191F28]'
                  }`}
                >
                  전체 자료
                </button>
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <React.Fragment key={crumb.id}>
                      <ChevronRight
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-[#B0B8C1]"
                      />
                      <button
                        type="button"
                        title={crumb.name}
                        onClick={() => {
                          setCurrentFolderId(crumb.id);
                          setSearchQuery('');
                        }}
                        className={`max-w-[9rem] shrink-0 truncate whitespace-nowrap rounded-lg px-2 py-1 transition ${
                          isLast && !isSearching
                            ? 'bg-white font-bold text-[#191F28] shadow-2xs'
                            : 'font-medium text-[#6B7684] hover:bg-white hover:text-[#191F28]'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  );
                })}
                {isSearching && (
                  <>
                    <ChevronRight
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-[#B0B8C1]"
                    />
                    <span className="shrink-0 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2 py-1 font-bold text-[#1B64DA]">
                      전체 검색
                    </span>
                  </>
                )}
              </nav>
            </div>
          )}

          {/* 새 하위 폴더 인라인 생성 폼 (Primary CTA 충돌 방지를 위해 Dark 제출 버튼 사용) */}
          {newFolderOpen && canWrite && (
            <form
              onSubmit={(e) => void handleCreateSubfolderSubmit(e)}
              className="flex flex-col gap-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3 @min-[460px]:flex-row @min-[460px]:items-center"
            >
              <input
                type="text"
                required
                aria-label="새 하위 폴더 이름"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={
                  currentFolder
                    ? `"${currentFolder.name}" 하위 폴더 이름`
                    : '폴더 이름 (예: 포스터, 현장 사진)'
                }
                className="min-w-0 flex-1 rounded-xl border border-[#D1E3FF] bg-white px-3 py-2 text-[16px] font-semibold text-[#191F28] focus:border-[#3182F6] sm:text-[13px]"
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="submit"
                  disabled={creatingFolder}
                  className="min-h-[38px] flex-1 whitespace-nowrap rounded-xl bg-[#191F28] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#333D4B] disabled:opacity-60 @min-[460px]:flex-none"
                >
                  {creatingFolder ? '생성 중...' : '만들기'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderOpen(false);
                    setNewFolderName('');
                  }}
                  className="min-h-[38px] whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#6B7684] hover:bg-[#F2F4F6]"
                >
                  취소
                </button>
              </div>
            </form>
          )}

          {/* 업로드 진행 바 */}
          {uploadingJobs.length > 0 && (
            <div className="space-y-2">
              {uploadingJobs.map((job) => (
                <div
                  key={job.localId}
                  className="rounded-2xl border border-[#BFDBFE] bg-[#E8F3FF]/40 px-3.5 py-2.5"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                    <FilenameTruncate
                      filename={job.fileName}
                      sizeText={formatFileSize(job.sizeBytes)}
                      className="font-semibold text-[#191F28]"
                    />
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="whitespace-nowrap font-bold text-[#1B64DA] tabular-nums">
                        {job.percent}%
                      </span>
                      <button
                        type="button"
                        onClick={() => job.controller.abort()}
                        aria-label={`${job.fileName} 업로드 취소`}
                        className="ui-target-btn flex items-center justify-center rounded-lg bg-white p-1 text-[#6B7684] hover:text-[#C81E2B]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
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

          {/* 간결한 1줄 검색 바 (정렬·유형 필터는 [필터] 시트로 수납) */}
          {(hasItemsInWorkspace || isSearching) && (
            <div className="relative">
              <label htmlFor={searchInputId} className="sr-only">
                폴더 및 파일 검색
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
              />
              <input
                id={searchInputId}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="폴더 · 파일 검색"
                className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-9 pl-8 text-[16px] text-[#191F28] transition focus:border-[#3182F6] focus:bg-white sm:text-[13px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="검색어 지우기"
                  className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#4E5968]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* 하위 폴더 + 파일 통합 탐색 리스트 */}
          {!hasVisibleContent ? (
            <EmptyStateCard
              icon={
                isSearching || activeFilterCount > 0 ? (
                  <Search className="h-5 w-5" />
                ) : (
                  <UploadCloud className="h-5 w-5 text-[#3182F6]" />
                )
              }
              title={
                isSearching || activeFilterCount > 0
                  ? '조건에 맞는 자료가 없습니다'
                  : currentFolder
                  ? `"${currentFolder.name}" 폴더가 비어 있습니다`
                  : '등록된 행사 자료가 없습니다'
              }
              action={
                isSearching || activeFilterCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setCategoryFilter('all');
                      setSortBy('newest');
                    }}
                    className="min-h-[38px] whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[12.5px] font-bold text-white"
                  >
                    필터 초기화
                  </button>
                ) : canWrite ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA]"
                  >
                    <UploadCloud
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>파일 업로드</span>
                  </button>
                ) : undefined
              }
              secondaryAction={
                !isSearching && activeFilterCount === 0 && canWrite ? (
                  <button
                    type="button"
                    onClick={() => setNewFolderOpen(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
                  >
                    <FolderPlus
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>새 폴더</span>
                  </button>
                ) : undefined
              }
              className={
                !isSearching && activeFilterCount === 0 && canWrite
                  ? 'border-[#BFDBFE] bg-[#F5F9FF]/60 hover:border-[#3182F6]'
                  : ''
              }
            />
          ) : (
            <div className="divide-y divide-[#F2F4F6]">
              {categoryFilter === 'all' &&
                visibleFolders.map((folder) => {
                  const childSubCount = eventFolders.filter(
                    (f) => f.parentFolderId === folder.id
                  ).length;
                  const childFileCount = eventFiles.filter(
                    (f) => f.folderId === folder.id
                  ).length;
                  const creator = snapshot.members.find(
                    (m) => m.id === folder.createdByMemberId
                  );

                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        setCurrentFolderId(folder.id);
                        setSearchQuery('');
                      }}
                      className="flex w-full items-center justify-between gap-3 py-3 text-left transition first:pt-1 hover:bg-[#FAFBFD] @min-[640px]:rounded-xl @min-[640px]:px-2"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div
                          aria-hidden="true"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#3182F6]"
                        >
                          <Folder className="h-[18px] w-[18px]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-bold text-[#191F28]">
                            {folder.name}
                          </p>
                          <p className="mt-0.5 truncate text-[12px] text-[#6B7684] tabular-nums">
                            {childSubCount > 0
                              ? `하위 폴더 ${childSubCount} · `
                              : ''}
                            파일 {childFileCount}개
                            {creator ? ` · ${creator.name}` : ''}
                          </p>
                        </div>
                      </div>
                      <ChevronRight
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-[#B0B8C1]"
                      />
                    </button>
                  );
                })}

              {visibleFiles.map((file) => {
                const Icon = CATEGORY_ICON[file.category] || File;
                const uploader = snapshot.members.find(
                  (m) => m.id === file.uploadedByMemberId
                );
                const linkedTask = file.taskId
                  ? snapshot.tasks.find((t) => t.id === file.taskId)
                  : undefined;
                const fileFolder = file.folderId
                  ? folderById.get(file.folderId)
                  : undefined;
                const canDelete =
                  canWrite &&
                  (canDeleteAny || file.uploadedByMemberId === currentMember.id);
                const isBusy = busyFileId === file.id;

                const fileMenuItems: ActionOverflowMenuItem[] = [
                  {
                    id: 'preview',
                    label: '미리보기 열기',
                    icon: <ExternalLink className="h-4 w-4" />,
                    disabled: isBusy,
                    onClick: () => void onPreviewFile(file),
                  },
                  {
                    id: 'copy_link',
                    label: '공유 링크 복사',
                    icon: <Copy className="h-4 w-4" />,
                    disabled: isBusy,
                    onClick: () => void handleCopyShareLink(file),
                  },
                ];
                if (canWrite) {
                  fileMenuItems.push({
                    id: 'toggle_share',
                    label: file.isPublicShared
                      ? '외부 공유 끄기'
                      : '외부 공유 켜기',
                    icon: file.isPublicShared ? (
                      <Lock className="h-4 w-4" />
                    ) : (
                      <Globe className="h-4 w-4 text-[#007A52]" />
                    ),
                    disabled: isBusy,
                    onClick: async () => {
                      setBusyFileId(file.id);
                      try {
                        await onToggleSharing(file, !file.isPublicShared);
                      } finally {
                        setBusyFileId(null);
                      }
                    },
                  });
                }
                if (canDelete) {
                  fileMenuItems.push({
                    id: 'delete',
                    label: '파일 삭제',
                    icon: <Trash2 className="h-4 w-4" />,
                    tone: 'danger',
                    dividerBefore: true,
                    disabled: isBusy,
                    onClick: () => setPendingDeleteFile(file),
                  });
                }

                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2.5 py-3 first:pt-1 last:pb-1 @min-[640px]:gap-4"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div
                        aria-hidden="true"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968]"
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="min-w-0">
                          <FilenameTruncate
                            filename={file.name}
                            className="text-[14px] font-semibold text-[#191F28]"
                          />
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#6B7684]">
                          <span className="hidden @min-[640px]:inline-flex">
                            <RolePill
                              label={DRIVE_CATEGORY_LABELS[file.category]}
                              colorToken={CATEGORY_COLOR[file.category]}
                            />
                          </span>
                          <span className="shrink-0 whitespace-nowrap @min-[640px]:hidden">
                            {DRIVE_CATEGORY_LABELS[file.category]}
                          </span>
                          <span className="shrink-0 whitespace-nowrap tabular-nums">
                            {formatFileSize(file.sizeBytes)}
                          </span>
                          <span className="max-w-[6rem] truncate whitespace-nowrap">
                            {uploader?.name || '멤버'}
                          </span>
                          {file.isPublicShared ? (
                            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold text-[#007A52]">
                              <Globe
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span>공유</span>
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[#8B95A1]">
                              <Lock
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span>내부</span>
                            </span>
                          )}
                          {isSearching && fileFolder && (
                            <span className="inline-flex max-w-[8rem] shrink-0 items-center gap-1 truncate whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA]">
                              <Folder
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              <span className="truncate">{fileFolder.name}</span>
                            </span>
                          )}
                          {linkedTask && (
                            <span
                              title={linkedTask.title}
                              className="hidden max-w-[14rem] truncate align-bottom font-medium text-[#1B64DA] @min-[640px]:inline-block"
                            >
                              · {linkedTask.title}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 모바일·데스크톱 공통 액션: 다운로드 + 단일 Portal ActionOverflowMenu */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onDownloadFile(file)}
                        aria-label={`${file.name} 다운로드`}
                        className="ui-target-btn inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-xl bg-[#EEF5FF] px-2.5 text-[12px] font-semibold text-[#1B64DA] touch-manipulation transition hover:bg-[#D4E8FF] active:bg-[#D4E8FF]"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="hidden @min-[640px]:inline">다운로드</span>
                      </button>
                      <ActionOverflowMenu
                        compact
                        label={`${file.name} 추가 작업`}
                        items={fileMenuItems}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ContentZone>

      {/* 자료 필터 · 정렬 바텀시트 (업무 탭과 동일한 시트 규격) */}
      <TdsModal
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="자료 필터"
        footer={
          <ModalActionBar
            secondary={
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setSortBy('newest');
                }}
                className="whitespace-nowrap rounded-2xl border border-[#E5E8EB] bg-white px-4 py-2.5 text-[13px] font-semibold text-[#4E5968]"
              >
                초기화
              </button>
            }
            primary={
              <button
                type="button"
                onClick={() => setFilterSheetOpen(false)}
                className="whitespace-nowrap rounded-2xl bg-[#191F28] px-5 py-2.5 text-[13.5px] font-bold text-white tabular-nums"
              >
                자료 {visibleFiles.length}건 보기
              </button>
            }
          />
        }
      >
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">파일 유형</p>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORY_FILTER_OPTIONS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={categoryFilter === key}
                  onClick={() => setCategoryFilter(key)}
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold touch-manipulation transition ${
                    categoryFilter === key
                      ? 'bg-[#191F28] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-[12px] font-semibold text-[#8B95A1]">정렬 기준</p>
            <div className="flex flex-wrap gap-1.5">
              {SORT_OPTIONS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={sortBy === key}
                  onClick={() => setSortBy(key)}
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold touch-manipulation transition ${
                    sortBy === key
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </TdsModal>

      <DriveFolderPermissionModal
        open={accessModalOpen}
        event={event}
        memberAccessList={memberAccessList}
        accessSummary={accessSummary}
        onUpdateFolderPermission={onUpdateFolderPermission}
        onBulkUpdateFolderPermissions={onBulkUpdateFolderPermissions}
        onToast={onToast}
        onClose={() => setAccessModalOpen(false)}
      />

      <ConfirmActionModal
        open={Boolean(pendingDeleteFile)}
        title="파일 삭제"
        targetName={pendingDeleteFile?.name || ''}
        impactBadges={
          pendingDeleteFile
            ? [formatFileSize(pendingDeleteFile.sizeBytes)]
            : undefined
        }
        confirmLabel="삭제하기"
        busy={Boolean(pendingDeleteFile && busyFileId === pendingDeleteFile.id)}
        onClose={() => setPendingDeleteFile(null)}
        onConfirm={async () => {
          if (!pendingDeleteFile) return;
          const target = pendingDeleteFile;
          setPendingDeleteFile(null);
          setBusyFileId(target.id);
          try {
            await onDeleteFile(target);
          } finally {
            setBusyFileId(null);
          }
        }}
      />
    </div>
  );
};
