import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Cloud,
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
  MoreHorizontal,
  Presentation,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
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
import { DRIVE_ACCESS_ROLE_LABELS } from '../constants/terminology';
import {
  canManageEventDriveAccess,
  getEffectiveDriveFolderAccess,
  getMemberStandingRoles,
} from '../utils/permissions';
import { ModalActionBar, TdsModal } from './TdsModal';
import {
  EmptyStateCard,
  FilenameTruncate,
  MemberAvatar,
  MemberIdentityRow,
  RolePill,
} from './UiPrimitives';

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

const ACCESS_ROLE_OPTIONS: DriveFolderAccessRole[] = ['none', 'reader', 'writer'];

function closePopoverById(id: string) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id) as
    | (HTMLElement & { hidePopover?: () => void })
    | null;
  try {
    el?.hidePopover?.();
  } catch {
    // Ignore when already closed or unsupported
  }
}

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
  const shareSwitchId = `${uid}-share-default`;
  const searchInputId = `${uid}-file-search`;
  const sortSelectId = `${uid}-file-sort`;
  const accessSearchId = `${uid}-access-search`;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | DriveFileCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [shareByDefault, setShareByDefault] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadingJobs, setUploadingJobs] = useState<UploadingJob[]>([]);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [menuFile, setMenuFile] = useState<DriveFileItem | null>(null);

  // 하위 폴더 생성 UI 상태
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // 폴더 접근 권한 관리 모달 상태
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [accessSearch, setAccessSearch] = useState('');
  const [busyPermMemberId, setBusyPermMemberId] = useState<string | null>(null);
  const [bulkPermBusy, setBulkPermBusy] = useState(false);

  // 행사 전환 시 탐색 경로·검색 초기화
  useEffect(() => {
    setCurrentFolderId(null);
    setSearchQuery('');
    setNewFolderOpen(false);
    setNewFolderName('');
  }, [event.id]);

  // 현재 사용자의 이 행사 폴더 접근 권한 (SSOT)
  const myAccess = useMemo(
    () =>
      getEffectiveDriveFolderAccess(snapshot, activeTerm.id, event.id, currentMember.id),
    [snapshot, activeTerm.id, event.id, currentMember.id]
  );

  const canManageAccess = useMemo(
    () => canManageEventDriveAccess(snapshot, activeTerm.id, event.id, currentMember.id),
    [snapshot, activeTerm.id, event.id, currentMember.id]
  );

  const canWrite = myAccess.role === 'writer';
  const canRead = myAccess.role === 'reader' || myAccess.role === 'writer';

  // 전체 멤버별 폴더 권한 현황 (모달 + 요약 배지용)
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
          [...standingNames, ...(tfRoleName ? [`TF ${tfRoleName}`] : [])].join(' · ') ||
          '청년부 리더',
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

  const currentFolder = currentFolderId ? folderById.get(currentFolderId) || null : null;

  // 브레드크럼 체인 (순환 참조 방어 포함)
  const breadcrumbs = useMemo(() => {
    const chain: DriveFolderItem[] = [];
    const visited = new Set<string>();
    let cursor: DriveFolderItem | undefined = currentFolder || undefined;
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parentFolderId ? folderById.get(cursor.parentFolderId) : undefined;
    }
    return chain;
  }, [currentFolder, folderById]);

  const eventFiles = useMemo(
    () => (snapshot.driveFiles || []).filter((f) => f.eventId === event.id),
    [snapshot.driveFiles, event.id]
  );

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  // 현재 폴더의 직속 하위 폴더 (검색 중에는 행사 전체 폴더 검색)
  const visibleFolders = useMemo(() => {
    const base = isSearching
      ? eventFolders.filter((f) => f.name.toLowerCase().includes(normalizedSearch))
      : eventFolders.filter((f) => (f.parentFolderId || null) === currentFolderId);
    return [...base].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [eventFolders, isSearching, normalizedSearch, currentFolderId]);

  // 현재 폴더의 파일 (검색 중에는 행사 전체 파일 검색)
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
  }, [eventFiles, isSearching, normalizedSearch, currentFolderId, categoryFilter, sortBy]);

  const usedPct =
    quota && quota.limitBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.limitBytes) * 100))
      : 0;

  const filteredAccessMembers = useMemo(() => {
    const q = accessSearch.trim().toLowerCase();
    if (!q) return memberAccessList;
    return memberAccessList.filter(
      ({ member, roleLabel }) =>
        member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        roleLabel.toLowerCase().includes(q)
    );
  }, [memberAccessList, accessSearch]);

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
          parentDriveFolderId: currentFolder?.driveFolderId || event.driveFolderId,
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
        parentDriveFolderId: currentFolder?.driveFolderId || event.driveFolderId,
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
        parentDriveFolderId: currentFolder?.driveFolderId || event.driveFolderId,
      });
    } finally {
      setSyncing(false);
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

  const handleBulkPreset = async (preset: 'tf_writers' | 'all_readers' | 'only_tf') => {
    setBulkPermBusy(true);
    try {
      const updates: Array<{ memberId: string; role: DriveFolderAccessRole }> = [];
      memberAccessList.forEach(({ member, access }) => {
        if (access.isManager) return;
        if (preset === 'tf_writers' && access.isTfMember) {
          updates.push({ memberId: member.id, role: 'writer' });
        } else if (preset === 'all_readers' && access.role === 'none') {
          updates.push({ memberId: member.id, role: 'reader' });
        } else if (preset === 'only_tf' && !access.isTfMember) {
          updates.push({ memberId: member.id, role: 'none' });
        }
      });

      if (updates.length === 0) {
        onToast('변경할 대상 멤버가 없습니다.');
        return;
      }

      await onBulkUpdateFolderPermissions({
        eventId: event.id,
        updates,
      });
    } finally {
      setBulkPermBusy(false);
    }
  };

  // 접근 권한이 없는 리더에게는 압축된 필수 권한 차단 안내 + 관리자 칩 표시
  if (!canRead) {
    return (
      <section className="@container space-y-4 bg-white px-4 py-6 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6 md:shadow-xs">
        <div className="mx-auto max-w-md space-y-3 py-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF0F1] text-[#C81E2B]">
            <ShieldOff className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-ko-wrap text-[1rem] font-bold text-[#191F28]">
              폴더 접근 권한이 없습니다
            </p>
            <p className="text-ko-wrap text-[0.8125rem] leading-relaxed text-[#6B7684]">
              아래 폴더 관리자에게 보기 또는 편집 권한을 요청해 주세요.
            </p>
          </div>
          {eventManagers.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-4 py-3">
              <p className="text-[0.71875rem] font-semibold text-[#8B95A1]">
                폴더 관리자
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {eventManagers.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[0.75rem] font-semibold text-[#191F28] ring-1 ring-[#E5E8EB]"
                  >
                    <MemberAvatar
                      name={m.name}
                      colorToken={m.avatarColor}
                      size="xs"
                    />
                    <span>{m.name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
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
      className="@container relative space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs"
    >
      {/* 전체 패널 드래그 오버레이 */}
      {isDragging && canWrite && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#3182F6] bg-[#E8F3FF]/90 p-6 text-center backdrop-blur-xs sm:rounded-3xl">
          <UploadCloud className="h-10 w-10 text-[#1B64DA]" aria-hidden="true" />
          <p className="text-ko-wrap mt-2 text-[0.9375rem] font-bold text-[#1B64DA]">
            {currentFolder
              ? `"${currentFolder.name}"에 놓아 업로드`
              : '여기에 놓아 업로드'}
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

      {/* 상단 자료실 헤더 + 권한 상태 + 액션 툴바 (@container 기준 분기) */}
      <div className="flex flex-col gap-3 border-b border-[#F2F4F6] pb-4 @min-[720px]:flex-row @min-[720px]:items-center @min-[720px]:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <Cloud
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 shrink-0 text-[#3182F6]"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-ko-wrap text-[0.9375rem] font-bold leading-snug text-[#191F28]">
                자료실
              </h3>
              {quota?.source === 'google_drive' && (
                <RolePill label="Drive 연결" colorToken="emerald" />
              )}
              <RolePill
                label={canWrite ? '편집 가능' : '보기 전용'}
                colorToken={canWrite ? 'emerald' : 'amber'}
              />
            </div>
            {quota && (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <div className="w-24 shrink-0 @min-[420px]:w-28">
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
                <span className="shrink-0 whitespace-nowrap text-[0.71875rem] font-medium text-[#6B7684] tabular-nums">
                  {formatFileSize(quota.usedBytes)} / {formatFileSize(quota.limitBytes)} ({usedPct}%)
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-[#F2F4F6] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#4E5968] tabular-nums">
                  접근 {accessSummary.allowed}명
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 @min-[720px]:shrink-0">
          {canWrite && (
            <label
              htmlFor={shareSwitchId}
              className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#4E5968]"
            >
              {shareByDefault ? (
                <Globe className="h-3.5 w-3.5 shrink-0 text-[#007A52]" aria-hidden="true" />
              ) : (
                <Lock className="h-3.5 w-3.5 shrink-0 text-[#8B95A1]" aria-hidden="true" />
              )}
              <span>외부 공유</span>
              <input
                id={shareSwitchId}
                type="checkbox"
                role="switch"
                {...({ switch: '' } as Record<string, unknown>)}
                checked={shareByDefault}
                onChange={(e) => setShareByDefault(e.target.checked)}
              />
            </label>
          )}
          {canManageAccess && (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[0.78125rem] font-bold text-[#1B64DA] tabular-nums transition hover:bg-[#DCEBFF]"
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>권한 ({accessSummary.allowed})</span>
            </button>
          )}
          {(currentFolder?.webViewLink || event.driveFolderUrl) && (
            <a
              href={currentFolder?.webViewLink || event.driveFolderUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[0.78125rem] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" aria-hidden="true" />
              <span>Drive</span>
            </a>
          )}
          {canWrite && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[0.78125rem] font-bold text-white transition hover:bg-[#1B64DA]"
            >
              <UploadCloud className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>파일 업로드</span>
            </button>
          )}
        </div>
      </div>

      {/* 폴더 탐색기 바: 브레드크럼 경로 + 새 폴더 + Drive 동기화 */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3 py-2">
        <nav
          aria-label="드라이브 폴더 경로"
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-[0.78125rem]"
        >
          <button
            type="button"
            onClick={() => {
              setCurrentFolderId(null);
              setSearchQuery('');
            }}
            className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 transition focus-visible:outline-offset-[-2px] ${
              !currentFolderId && !isSearching
                ? 'bg-white font-bold text-[#191F28] shadow-2xs'
                : 'font-medium text-[#6B7684] hover:bg-white hover:text-[#191F28]'
            }`}
          >
            행사 루트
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
                  className={`max-w-[9rem] shrink-0 truncate whitespace-nowrap rounded-lg px-2 py-1 transition focus-visible:outline-offset-[-2px] ${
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

        <div className="flex shrink-0 items-center gap-1.5">
          {canWrite && (
            <button
              type="button"
              onClick={() => setNewFolderOpen((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>새 폴더</span>
            </button>
          )}
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            aria-label="Drive 폴더 새로고침"
            className="ui-target-btn inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-60"
          >
            <RefreshCw
              aria-hidden="true"
              className={`h-3.5 w-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`}
            />
            <span className="hidden @min-[460px]:inline">동기화</span>
          </button>
        </div>
      </div>

      {/* 새 하위 폴더 인라인 생성 폼 */}
      {newFolderOpen && canWrite && (
        <form
          onSubmit={(e) => void handleCreateSubfolderSubmit(e)}
          className="flex flex-col gap-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3 @min-[460px]:flex-row @min-[460px]:items-center"
        >
          <input
            type="text"
            required
            autoFocus
            aria-label="새 하위 폴더 이름"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={
              currentFolder
                ? `"${currentFolder.name}" 하위 폴더 이름`
                : '폴더 이름 (예: 포스터, 현장 사진)'
            }
            className="min-w-0 flex-1 rounded-xl border border-[#D1E3FF] bg-white px-3 py-2 text-[0.8125rem] font-semibold text-[#191F28] focus:border-[#3182F6]"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="submit"
              disabled={creatingFolder}
              className="flex-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[0.78125rem] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-60 @min-[460px]:flex-none"
            >
              {creatingFolder ? '생성 중...' : '만들기'}
            </button>
            <button
              type="button"
              onClick={() => {
                setNewFolderOpen(false);
                setNewFolderName('');
              }}
              className="whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[0.78125rem] font-semibold text-[#6B7684] hover:bg-[#F2F4F6]"
            >
              취소
            </button>
          </div>
        </form>
      )}

      {/* 진행 중인 업로드 바 */}
      {uploadingJobs.length > 0 && (
        <div className="space-y-2">
          {uploadingJobs.map((job) => (
            <div
              key={job.localId}
              className="rounded-2xl border border-[#BFDBFE] bg-[#E8F3FF]/40 px-3.5 py-2.5"
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[0.75rem]">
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

      {/* 검색 + 정렬 + 유형 필터 바 */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2 @min-[460px]:flex-row @min-[460px]:items-center">
          <div className="relative min-w-0 flex-1">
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
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-9 pl-8 text-[0.8125rem] text-[#191F28] transition focus:border-[#3182F6] focus:bg-white"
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
          <div className="shrink-0">
            <label htmlFor={sortSelectId} className="sr-only">
              파일 정렬 기준
            </label>
            <select
              id={sortSelectId}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[0.78125rem] font-semibold text-[#333D4B] focus:border-[#3182F6] @min-[460px]:w-auto"
            >
              <option value="newest">최신순</option>
              <option value="name">이름순</option>
              <option value="size">용량 큰 순</option>
            </select>
          </div>
        </div>

        <div className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 @min-[520px]:flex-wrap @min-[520px]:overflow-visible @min-[520px]:pb-0">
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
              aria-pressed={categoryFilter === key}
              onClick={() => setCategoryFilter(key)}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[0.75rem] font-semibold tabular-nums transition focus-visible:outline-offset-[-2px] ${
                categoryFilter === key
                  ? 'bg-[#191F28] text-white'
                  : 'bg-[#F2F4F6] text-[#4E5968] hover:bg-[#E5E8EB]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 하위 폴더 + 파일 통합 탐색 리스트 */}
      {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
        <EmptyStateCard
          icon={
            isSearching ? (
              <Search className="h-5 w-5" />
            ) : (
              <UploadCloud className="h-5 w-5 text-[#3182F6]" />
            )
          }
          title={
            isSearching
              ? '일치하는 폴더나 파일이 없습니다'
              : currentFolder
              ? `"${currentFolder.name}" 폴더가 비어 있습니다`
              : '등록된 행사 자료가 없습니다'
          }
          action={
            isSearching ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="whitespace-nowrap rounded-xl bg-[#191F28] px-4 py-2 text-[0.78125rem] font-bold text-white"
              >
                검색 초기화
              </button>
            ) : canWrite ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-4 py-2 text-[0.78125rem] font-bold text-white transition hover:bg-[#1B64DA]"
              >
                <UploadCloud className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>파일 업로드</span>
              </button>
            ) : undefined
          }
          secondaryAction={
            !isSearching && canWrite ? (
              <button
                type="button"
                onClick={() => setNewFolderOpen(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-4 py-2 text-[0.78125rem] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>새 폴더</span>
              </button>
            ) : undefined
          }
          className={
            !isSearching && canWrite
              ? 'border-[#BFDBFE] bg-[#F5F9FF]/60 hover:border-[#3182F6]'
              : ''
          }
        />
      ) : (
        <div className="divide-y divide-[#F2F4F6]">
          {/* 하위 폴더 항목 */}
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
                      <p className="truncate text-[0.875rem] font-bold text-[#191F28]">
                        {folder.name}
                      </p>
                      <p className="mt-0.5 truncate text-[0.75rem] text-[#6B7684] tabular-nums">
                        {childSubCount > 0 ? `하위 폴더 ${childSubCount} · ` : ''}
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

          {/* 파일 항목 */}
          {visibleFiles.map((file) => {
            const Icon = CATEGORY_ICON[file.category] || File;
            const uploader = snapshot.members.find(
              (m) => m.id === file.uploadedByMemberId
            );
            const linkedTask = file.taskId
              ? snapshot.tasks.find((t) => t.id === file.taskId)
              : undefined;
            const fileFolder = file.folderId ? folderById.get(file.folderId) : undefined;
            const canDelete =
              canWrite && (canDeleteAny || file.uploadedByMemberId === currentMember.id);
            const isBusy = busyFileId === file.id;
            const popoverMenuId = `${uid}-file-menu-${file.id}`;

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
                        className="text-[0.875rem] font-semibold text-[#191F28]"
                      />
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.75rem] text-[#6B7684]">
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
                          <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>공유</span>
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[#8B95A1]">
                          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>내부</span>
                        </span>
                      )}
                      {isSearching && fileFolder && (
                        <span className="inline-flex max-w-[8rem] shrink-0 items-center gap-1 truncate whitespace-nowrap rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[0.6875rem] font-semibold text-[#1B64DA]">
                          <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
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

                {/* 좁은 컨테이너(<640px): 다운로드 + 모바일 시트 메뉴 */}
                <div className="flex shrink-0 items-center gap-1.5 @min-[640px]:hidden">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDownloadFile(file)}
                    aria-label={`${file.name} 다운로드`}
                    className="ui-target-btn flex h-9 w-9 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#1B64DA] transition active:bg-[#D4E8FF]"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setMenuFile(file)}
                    aria-label={`${file.name} 추가 작업`}
                    className="ui-target-btn flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F4F6] text-[#4E5968] transition active:bg-[#E5E8EB]"
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* 넓은 컨테이너(>=640px): 핵심 2액션(보기·다운로드) + 네이티브 Popover 더보기 패널 */}
                <div className="hidden shrink-0 items-center gap-1.5 @min-[640px]:flex">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onPreviewFile(file)}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#F2F4F6] px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#333D4B] transition hover:bg-[#E5E8EB]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>보기</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onDownloadFile(file)}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[#E8F3FF] px-2.5 py-1.5 text-[0.75rem] font-semibold text-[#1B64DA] transition hover:bg-[#D4E8FF]"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>다운로드</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    {...({ popovertarget: popoverMenuId } as Record<string, unknown>)}
                    aria-label={`${file.name} 추가 작업`}
                    className="ui-target-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E5E8EB] bg-white text-[#4E5968] transition hover:bg-[#F2F4F6]"
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <div
                    id={popoverMenuId}
                    {...({ popover: 'auto' } as Record<string, unknown>)}
                    className="tds-popover-menu"
                  >
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          closePopoverById(popoverMenuId);
                          void handleCopyShareLink(file);
                        }}
                        className="flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-left text-[0.78125rem] font-semibold text-[#191F28] transition hover:bg-[#F2F4F6]"
                      >
                        <Copy className="h-3.5 w-3.5 shrink-0 text-[#4E5968]" aria-hidden="true" />
                        <span>공유 링크 복사</span>
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            closePopoverById(popoverMenuId);
                            setBusyFileId(file.id);
                            try {
                              await onToggleSharing(file, !file.isPublicShared);
                            } finally {
                              setBusyFileId(null);
                            }
                          }}
                          className="flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-left text-[0.78125rem] font-semibold text-[#191F28] transition hover:bg-[#F2F4F6]"
                        >
                          {file.isPublicShared ? (
                            <>
                              <Lock className="h-3.5 w-3.5 shrink-0 text-[#4E5968]" aria-hidden="true" />
                              <span>외부 공유 끄기</span>
                            </>
                          ) : (
                            <>
                              <Globe className="h-3.5 w-3.5 shrink-0 text-[#007A52]" aria-hidden="true" />
                              <span>외부 공유 켜기</span>
                            </>
                          )}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            closePopoverById(popoverMenuId);
                            setBusyFileId(file.id);
                            try {
                              await onDeleteFile(file);
                            } finally {
                              setBusyFileId(null);
                            }
                          }}
                          className="flex w-full items-center gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-left text-[0.78125rem] font-semibold text-[#C81E2B] transition hover:bg-[#FFF0F1]"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>파일 삭제</span>
                        </button>
                      )}
                    </div>
                  </div>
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
        contextMeta={
          menuFile ? (
            <>
              <RolePill
                label={DRIVE_CATEGORY_LABELS[menuFile.category]}
                colorToken={CATEGORY_COLOR[menuFile.category]}
              />
              <span className="whitespace-nowrap tabular-nums">
                {formatFileSize(menuFile.sizeBytes)}
              </span>
              <span
                className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[0.6875rem] font-bold ${
                  menuFile.isPublicShared
                    ? 'bg-[#E6F9F1] text-[#007A52]'
                    : 'bg-[#F2F4F6] text-[#6B7684]'
                }`}
              >
                {menuFile.isPublicShared ? '외부 공유' : '내부 전용'}
              </span>
            </>
          ) : undefined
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
              className="flex w-full items-center gap-3 py-3.5 text-left text-[0.90625rem] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <ExternalLink className="h-4 w-4 shrink-0 text-[#4E5968]" aria-hidden="true" />
              <span>미리보기 열기</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuFile;
                setMenuFile(null);
                void onDownloadFile(target);
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[0.90625rem] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <Download className="h-4 w-4 shrink-0 text-[#3182F6]" aria-hidden="true" />
              <span>파일 다운로드</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuFile;
                setMenuFile(null);
                void handleCopyShareLink(target);
              }}
              className="flex w-full items-center gap-3 py-3.5 text-left text-[0.90625rem] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
            >
              <Copy className="h-4 w-4 shrink-0 text-[#4E5968]" aria-hidden="true" />
              <span>공유 링크 복사</span>
            </button>
            {canWrite && (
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
                className="flex w-full items-center gap-3 py-3.5 text-left text-[0.90625rem] font-semibold text-[#191F28] transition active:bg-[#F9FAFB]"
              >
                {menuFile.isPublicShared ? (
                  <>
                    <Lock className="h-4 w-4 shrink-0 text-[#4E5968]" aria-hidden="true" />
                    <span>외부 공유 끄기</span>
                  </>
                ) : (
                  <>
                    <Globe className="h-4 w-4 shrink-0 text-[#007A52]" aria-hidden="true" />
                    <span>외부 공유 켜기</span>
                  </>
                )}
              </button>
            )}
            {canWrite &&
              (canDeleteAny || menuFile.uploadedByMemberId === currentMember.id) && (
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
                  className="flex w-full items-center gap-3 py-3.5 text-left text-[0.90625rem] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
                >
                  <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>파일 삭제</span>
                </button>
              )}
          </div>
        )}
      </TdsModal>

      {/* TF 폴더 접근 권한 관리 모달 */}
      <TdsModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        title="TF 폴더 접근 권한"
        contextMeta={
          <>
            <span className="truncate font-semibold text-[#333D4B]">
              {event.title}
            </span>
            <RolePill
              label={quota?.source === 'google_drive' ? 'Drive 연동' : '데모'}
              colorToken={quota?.source === 'google_drive' ? 'emerald' : 'slate'}
            />
          </>
        }
        footer={
          <ModalActionBar
            primary={
              <button
                type="button"
                onClick={() => setAccessModalOpen(false)}
                className="rounded-xl bg-[#191F28] px-5 py-2.5 text-[0.8125rem] font-bold text-white transition hover:bg-[#333D4B]"
              >
                완료
              </button>
            }
          />
        }
      >
        <div className="space-y-3.5">
          {/* 권한 현황 요약 + 원클릭 일괄 설정 */}
          <div className="space-y-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem]">
              <span className="font-semibold text-[#4E5968]">접근 현황</span>
              <span className="whitespace-nowrap font-bold text-[#191F28] tabular-nums">
                편집 {accessSummary.writers} · 보기 {accessSummary.readers} · 없음{' '}
                {accessSummary.blocked}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('tf_writers')}
                className="shrink-0 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-60"
              >
                TF 전원 편집
              </button>
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('all_readers')}
                className="shrink-0 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.71875rem] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6] disabled:opacity-60"
              >
                전체 보기 허용
              </button>
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('only_tf')}
                className="shrink-0 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[0.71875rem] font-semibold text-[#6B7684] transition hover:bg-[#F2F4F6] disabled:opacity-60"
              >
                TF 외 해제
              </button>
            </div>
          </div>

          {/* 멤버 검색 */}
          <div className="relative">
            <label htmlFor={accessSearchId} className="sr-only">
              폴더 권한 대상 리더 검색
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]"
            />
            <input
              id={accessSearchId}
              type="text"
              value={accessSearch}
              onChange={(e) => setAccessSearch(e.target.value)}
              placeholder="리더 이름, 이메일, 직책 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-9 pl-8 text-[0.8125rem] text-[#191F28] focus:border-[#3182F6] focus:bg-white"
            />
            {accessSearch && (
              <button
                type="button"
                onClick={() => setAccessSearch('')}
                aria-label="검색어 지우기"
                className="ui-target-btn absolute top-1/2 right-2 flex -translate-y-1/2 items-center justify-center rounded-full p-0.5 text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#4E5968]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* 리더별 3단계 권한 설정 목록 (MemberIdentityRow 이름 보호 + scrollable-panel) */}
          <div className="scrollable-panel max-h-[min(18rem,45dvh)] divide-y divide-[#F2F4F6] overflow-y-auto rounded-2xl border border-[#E5E8EB] bg-white">
            {filteredAccessMembers.map(({ member, access, roleLabel }) => {
              const isRowBusy = busyPermMemberId === member.id || bulkPermBusy;
              return (
                <div
                  key={member.id}
                  className="flex flex-col gap-2 px-3.5 py-2.5 @min-[440px]:flex-row @min-[440px]:items-center @min-[440px]:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <MemberIdentityRow
                      name={member.name}
                      roleSummary={roleLabel}
                      leading={
                        <MemberAvatar
                          name={member.name}
                          colorToken={member.avatarColor}
                          size="xs"
                        />
                      }
                    />
                    <p className="truncate pl-8 text-[0.71875rem] text-[#8B95A1]">
                      {member.email}
                    </p>
                  </div>

                  <div className="shrink-0">
                    {access.isManager ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl bg-[#E6F9F1] px-2.5 py-1.5 text-[0.71875rem] font-bold text-[#007A52]">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>관리자(편집)</span>
                      </span>
                    ) : (
                      <div
                        role="group"
                        aria-label={`${member.name} 폴더 접근 권한`}
                        className="inline-flex w-full rounded-xl bg-[#F2F4F6] p-0.5 @min-[440px]:w-auto"
                      >
                        {ACCESS_ROLE_OPTIONS.map((opt) => {
                          const active = access.role === opt;
                          const activeClass =
                            opt === 'writer'
                              ? 'bg-[#3182F6] text-white'
                              : opt === 'reader'
                              ? 'bg-[#191F28] text-white'
                              : 'bg-white text-[#C81E2B] shadow-2xs';
                          return (
                            <button
                              key={opt}
                              type="button"
                              aria-pressed={active}
                              disabled={isRowBusy}
                              onClick={async () => {
                                if (active) return;
                                setBusyPermMemberId(member.id);
                                try {
                                  await onUpdateFolderPermission({
                                    eventId: event.id,
                                    memberId: member.id,
                                    role: opt,
                                  });
                                } finally {
                                  setBusyPermMemberId(null);
                                }
                              }}
                              className={`min-h-[32px] flex-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[0.71875rem] font-semibold transition disabled:opacity-60 @min-[440px]:flex-none ${
                                active
                                  ? activeClass
                                  : 'text-[#6B7684] hover:text-[#191F28]'
                              }`}
                            >
                              {opt === 'none'
                                ? '없음'
                                : DRIVE_ACCESS_ROLE_LABELS[opt]}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </TdsModal>
    </section>
  );
};
