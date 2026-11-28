import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { TdsModal } from './TdsModal';
import { EmptyStateCard, MemberAvatar, RolePill } from './UiPrimitives';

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

  // 접근 권한이 없는 리더에게는 제한 안내 화면만 표시
  if (!canRead) {
    return (
      <section className="space-y-4 bg-white px-4 py-6 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-6 md:shadow-xs">
        <div className="mx-auto max-w-md space-y-3 py-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF0F1] text-[#C81E2B]">
            <ShieldOff className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="text-[16px] font-bold text-[#191F28] break-keep">
              이 TF 드라이브 폴더 접근 권한이 없습니다
            </p>
            <p className="text-[13px] leading-relaxed text-[#6B7684] break-keep">
              현재 <strong className="font-semibold text-[#333D4B]">{currentMember.name}</strong>님은{' '}
              <strong className="font-semibold text-[#333D4B]">{event.title}</strong> 폴더의{' '}
              <span className="font-semibold text-[#C81E2B]">접근 없음</span> 상태입니다.
              관리 권한 보유자에게 <strong className="font-semibold text-[#333D4B]">보기</strong> 또는{' '}
              <strong className="font-semibold text-[#333D4B]">편집</strong> 권한 부여를 요청해 주세요.
            </p>
          </div>
          {eventManagers.length > 0 && (
            <div className="rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-4 py-3 text-[12px] text-[#4E5968]">
              <p className="font-semibold text-[#8B95A1]">폴더 권한 관리자</p>
              <p className="mt-1 font-semibold text-[#191F28] break-keep">
                {eventManagers.map((m) => m.name).join(' · ')}
              </p>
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
      className="relative space-y-3.5 bg-white px-4 py-4 md:space-y-4 md:rounded-3xl md:border md:border-[#E5E8EB] md:p-5 md:shadow-xs"
    >
      {/* 전체 패널 드래그 오버레이 */}
      {isDragging && canWrite && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#3182F6] bg-[#E8F3FF]/90 p-6 text-center backdrop-blur-xs sm:rounded-3xl">
          <UploadCloud className="h-10 w-10 text-[#1B64DA]" />
          <p className="mt-2 text-[14px] font-bold text-[#1B64DA] break-keep sm:text-[15px]">
            {currentFolder
              ? `"${currentFolder.name}" 폴더로 바로 업로드됩니다`
              : '여기에 파일을 놓으면 이 행사 TF 폴더에 바로 업로드됩니다'}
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

      {/* 상단 자료실 헤더 + 권한 상태 + 액션 툴바 */}
      <div className="flex flex-col gap-3 border-b border-[#F2F4F6] pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
          <Cloud className="mt-0.5 h-5 w-5 shrink-0 text-[#3182F6] sm:mt-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-[14px] font-bold leading-snug text-[#191F28] break-keep">
                <span className="font-medium text-[#8B95A1]">{activeTerm.name} / </span>
                <span>{event.title}</span>
              </h3>
              <RolePill
                label={quota?.source === 'google_drive' ? 'Drive 연결' : '로컬 데모'}
                colorToken={quota?.source === 'google_drive' ? 'emerald' : 'blue'}
              />
              <RolePill
                label={canWrite ? '편집 가능' : '보기 전용'}
                colorToken={canWrite ? 'emerald' : 'amber'}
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
                <span className="text-[#D1D6DB]" aria-hidden="true">
                  ·
                </span>
                <span className="whitespace-nowrap text-[11.5px] font-medium text-[#6B7684] tabular-nums">
                  접근 허용 {accessSummary.allowed}명
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center lg:shrink-0">
          {canWrite && (
            <label className="inline-flex cursor-pointer items-center justify-between gap-2.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-1.5 text-[12px] font-semibold text-[#4E5968] sm:justify-start">
              <span>업로드 시 외부 공유</span>
              <input
                type="checkbox"
                role="switch"
                {...({ switch: '' } as Record<string, unknown>)}
                checked={shareByDefault}
                onChange={(e) => setShareByDefault(e.target.checked)}
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {canManageAccess && (
              <button
                type="button"
                onClick={() => setAccessModalOpen(true)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-3 py-2 text-[12.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] sm:flex-none"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>폴더 권한 ({accessSummary.allowed})</span>
              </button>
            )}
            {(currentFolder?.webViewLink || event.driveFolderUrl) && (
              <a
                href={currentFolder?.webViewLink || event.driveFolderUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] transition hover:bg-[#F9FAFB]"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#3182F6]" />
                <span>Drive 열기</span>
              </a>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] sm:flex-none"
              >
                <UploadCloud className="h-4 w-4 shrink-0" />
                <span>파일 업로드</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 폴더 탐색기 바: 브레드크럼 경로 + 새 폴더 + Drive 동기화 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] px-3 py-2">
        <nav
          aria-label="드라이브 폴더 경로"
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-[12.5px] no-scrollbar"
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
            행사 루트
          </button>
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.id}>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#B0B8C1]" />
                <button
                  type="button"
                  onClick={() => {
                    setCurrentFolderId(crumb.id);
                    setSearchQuery('');
                  }}
                  className={`max-w-[140px] shrink-0 truncate whitespace-nowrap rounded-lg px-2 py-1 transition ${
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
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#B0B8C1]" />
              <span className="shrink-0 whitespace-nowrap rounded-lg bg-[#EEF5FF] px-2 py-1 font-bold text-[#1B64DA]">
                전체 검색 결과
              </span>
            </>
          )}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          {canWrite && (
            <button
              type="button"
              onClick={() => setNewFolderOpen((v) => !v)}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#333D4B] transition hover:border-[#3182F6] hover:text-[#1B64DA]"
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0" />
              <span>새 폴더</span>
            </button>
          )}
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            title="Drive 폴더 내용 새로고침"
            aria-label="Drive 폴더 내용 새로고침"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#4E5968] transition hover:bg-[#F2F4F6] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">동기화</span>
          </button>
        </div>
      </div>

      {/* 새 하위 폴더 인라인 생성 폼 */}
      {newFolderOpen && canWrite && (
        <form
          onSubmit={(e) => void handleCreateSubfolderSubmit(e)}
          className="flex flex-col gap-2 rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-3 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            required
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={
              currentFolder
                ? `"${currentFolder.name}" 안에 만들 폴더 이름 (예: 최종본)`
                : '새 하위 폴더 이름 (예: 포스터·홍보물, 현장 사진)'
            }
            className="min-w-0 flex-1 rounded-xl border border-[#D1E3FF] bg-white px-3 py-2 text-[13px] font-semibold text-[#191F28] outline-none focus:border-[#3182F6]"
          />
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="submit"
              disabled={creatingFolder}
              className="flex-1 whitespace-nowrap rounded-xl bg-[#3182F6] px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-[#1B64DA] disabled:opacity-60 sm:flex-none"
            >
              {creatingFolder ? '생성 중...' : '폴더 만들기'}
            </button>
            <button
              type="button"
              onClick={() => {
                setNewFolderOpen(false);
                setNewFolderName('');
              }}
              className="whitespace-nowrap rounded-xl border border-[#E5E8EB] bg-white px-3 py-2 text-[12.5px] font-semibold text-[#6B7684] hover:bg-[#F2F4F6]"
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

      {/* 검색 + 정렬 + 유형 필터 바 */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="폴더 · 파일 이름 검색..."
              aria-label="폴더 및 파일 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-8 pl-8 text-[13px] text-[#191F28] outline-none transition focus:border-[#3182F6] focus:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="검색어 지우기"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-[#8B95A1] hover:bg-[#F2F4F6] hover:text-[#4E5968]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <select
            aria-label="파일 정렬 기준"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="shrink-0 rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] px-3 py-2 text-[12.5px] font-semibold text-[#333D4B] outline-none focus:border-[#3182F6]"
          >
            <option value="newest">최신순</option>
            <option value="name">이름순</option>
            <option value="size">용량 큰 순</option>
          </select>
        </div>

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
          {canWrite && (
            <span className="hidden text-[11.5px] text-[#8B95A1] sm:inline">
              파일을 이 영역으로 끌어다 놓아도 업로드됩니다.
            </span>
          )}
        </div>
      </div>

      {/* 하위 폴더 + 파일 통합 탐색 리스트 */}
      {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
        <EmptyStateCard
          title={
            isSearching
              ? '검색 조건에 맞는 폴더나 파일이 없습니다'
              : currentFolder
              ? `"${currentFolder.name}" 폴더가 비어 있습니다`
              : '아직 올라온 행사 자료가 없습니다'
          }
          description={
            canWrite
              ? '파일 업로드 또는 새 폴더 버튼으로 자료를 정리해 보세요.'
              : '자료가 업로드되면 이곳에서 바로 열람하고 다운로드할 수 있습니다.'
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
                  className="flex w-full items-center justify-between gap-3 py-3 text-left transition first:pt-1 hover:bg-[#FAFBFD] lg:rounded-xl lg:px-2"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EEF5FF] text-[#3182F6]">
                      <Folder className="h-[18px] w-[18px]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-bold text-[#191F28] lg:text-[14px]">
                        {folder.name}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-[#6B7684] tabular-nums">
                        {childSubCount > 0 ? `하위 폴더 ${childSubCount} · ` : ''}
                        파일 {childFileCount}개
                        {creator ? ` · ${creator.name}` : ''}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#B0B8C1]" />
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
                      {isSearching && fileFolder && (
                        <span className="hidden shrink-0 items-center gap-1 rounded-md bg-[#EEF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B64DA] sm:inline-flex">
                          <Folder className="h-3 w-3" />
                          {fileFolder.name}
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
                  {canWrite && (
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
                  )}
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
                  className="flex w-full items-center gap-3 py-3.5 text-left text-[14.5px] font-semibold text-[#C81E2B] transition active:bg-[#FFF0F1]"
                >
                  <Trash2 className="h-4 w-4" />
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
        title="TF 폴더 접근 권한 관리"
        subtitle={`${event.title} · ${
          quota?.source === 'google_drive'
            ? 'Google Drive 이메일 권한 실시간 동기화'
            : '데모 시뮬레이션 (상단 시점 전환으로 즉시 확인)'
        }`}
      >
        <div className="space-y-3.5">
          {/* 권한 현황 요약 + 원클릭 일괄 설정 */}
          <div className="space-y-2 rounded-2xl border border-[#F2F4F6] bg-[#FAFBFD] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-semibold text-[#4E5968]">리더십 접근 현황</span>
              <span className="font-bold text-[#191F28] tabular-nums">
                편집 {accessSummary.writers} · 보기 {accessSummary.readers} · 없음{' '}
                {accessSummary.blocked}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('tf_writers')}
                className="rounded-xl border border-[#BFDBFE] bg-[#EEF5FF] px-2.5 py-1.5 text-[11.5px] font-bold text-[#1B64DA] transition hover:bg-[#DCEBFF] disabled:opacity-60"
              >
                TF 멤버 전원 편집
              </button>
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('all_readers')}
                className="rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#333D4B] transition hover:bg-[#F2F4F6] disabled:opacity-60"
              >
                전체 리더 보기 허용
              </button>
              <button
                type="button"
                disabled={bulkPermBusy}
                onClick={() => void handleBulkPreset('only_tf')}
                className="rounded-xl border border-[#E5E8EB] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#6B7684] transition hover:bg-[#F2F4F6] disabled:opacity-60"
              >
                TF 외 접근 해제
              </button>
            </div>
          </div>

          {/* 멤버 검색 */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8B95A1]" />
            <input
              type="text"
              value={accessSearch}
              onChange={(e) => setAccessSearch(e.target.value)}
              placeholder="리더 이름, 이메일, 직책 검색..."
              aria-label="폴더 권한 대상 리더 검색"
              className="w-full rounded-xl border border-[#E5E8EB] bg-[#F9FAFB] py-2 pr-3 pl-8 text-[13px] text-[#191F28] outline-none focus:border-[#3182F6] focus:bg-white"
            />
          </div>

          {/* 리더별 3단계 권한 설정 목록 */}
          <div className="max-h-72 divide-y divide-[#F2F4F6] overflow-y-auto rounded-2xl border border-[#E5E8EB] bg-white">
            {filteredAccessMembers.map(({ member, access, roleLabel }) => {
              const isRowBusy = busyPermMemberId === member.id || bulkPermBusy;
              return (
                <div
                  key={member.id}
                  className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <MemberAvatar
                      name={member.name}
                      colorToken={member.avatarColor}
                      size="xs"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-bold text-[#191F28]">
                          {member.name}
                        </span>
                        <span className="truncate text-[11px] font-medium text-[#6B7684]">
                          {roleLabel}
                        </span>
                      </div>
                      <p className="truncate text-[11.5px] text-[#8B95A1]">
                        {member.email}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {access.isManager ? (
                      <span className="inline-flex items-center gap-1 rounded-xl bg-[#E6F9F1] px-2.5 py-1.5 text-[11.5px] font-bold text-[#007A52]">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>관리자(편집)</span>
                      </span>
                    ) : (
                      <div
                        role="group"
                        aria-label={`${member.name} 폴더 접근 권한`}
                        className="inline-flex rounded-xl bg-[#F2F4F6] p-0.5"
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
                              className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition disabled:opacity-60 ${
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
