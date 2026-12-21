import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DriveFileItem,
  DriveFolderAccessRole,
  DriveFolderItem,
  DriveQuotaInfo,
  MeetingAudioAttachment,
  MeetingNoteScope,
} from '../types/domain';
import { classifyDriveFileCategory } from '../utils/fileFormatters';
import { createId } from '../utils/scheduleEngine';
import {
  DEFAULT_WORKSPACE_ROOT_FOLDER_NAME,
  getStoredWorkspaceFolderId,
  IS_PRODUCTION_EDITION,
} from '../utils/appEdition';
import {
  DRIVE_ALL_DRIVES_LIST_PARAMS,
  DRIVE_SUPPORTS_ALL_DRIVES_PARAM,
} from '../utils/driveApiClient';
import {
  DRIVE_FOLDER_MIME,
  escapeDriveQueryLiteral,
  EVENT_TF_SECTION_FOLDER_CODE,
  findOrCreateDriveFolder,
} from '../utils/driveHierarchyProvisioner';
import {
  ensureFreshGoogleSession,
  getActiveGoogleAccessToken,
  googleAuthorizedFetch,
} from '../utils/googleAuthSession';
import { getSupabaseEnvConfig } from './DataRepository';

const GOOGLE_FREE_QUOTA_BYTES = 15 * 1024 * 1024 * 1024; // 15 GB
const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB (multiple of Google Drive 256 KiB requirement)

export interface UploadDriveFileParams {
  workspaceId: string;
  termId: string;
  termName: string;
  eventId: string;
  eventTitle: string;
  /** 앱 내부 하위 폴더 ID (없으면 행사 루트) */
  folderId?: string;
  /** Google Drive 상위 폴더 ID (있으면 해당 하위 폴더에 직접 업로드) */
  parentDriveFolderId?: string;
  taskId?: string;
  rootFolderName: string;
  file: File;
  sharePublic: boolean;
  uploadedByMemberId: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface UploadDriveFileResult {
  fileItem: DriveFileItem;
  eventFolderId?: string;
  eventFolderUrl?: string;
  rootFolderUrl?: string;
}

export interface CreateSubfolderParams {
  workspaceId: string;
  termId: string;
  termName: string;
  eventId: string;
  eventTitle: string;
  rootFolderName: string;
  parentFolderId?: string;
  parentDriveFolderId?: string;
  folderName: string;
  createdByMemberId: string;
}

export interface CreateSubfolderResult {
  folder: DriveFolderItem;
  eventFolderId?: string;
  eventFolderUrl?: string;
  rootFolderUrl?: string;
}

export interface ListFolderContentsParams {
  workspaceId: string;
  termId: string;
  termName: string;
  eventId: string;
  eventTitle: string;
  rootFolderName: string;
  parentFolderId?: string;
  parentDriveFolderId?: string;
  existingFolders: DriveFolderItem[];
  existingFiles: DriveFileItem[];
  fallbackUploaderMemberId: string;
}

export interface ListFolderContentsResult {
  folders: DriveFolderItem[];
  files: DriveFileItem[];
  eventFolderId?: string;
  eventFolderUrl?: string;
  rootFolderUrl?: string;
  syncedFromRemote: boolean;
}

export interface SyncFolderPermissionParams {
  rootFolderName: string;
  termName: string;
  eventId: string;
  eventTitle: string;
  eventDriveFolderId?: string;
  memberId: string;
  memberEmail: string;
  role: DriveFolderAccessRole;
  existingDrivePermissionId?: string;
}

export interface SyncFolderPermissionResult {
  role: DriveFolderAccessRole;
  drivePermissionId?: string;
  eventFolderId?: string;
  eventFolderUrl?: string;
  rootFolderUrl?: string;
}

export interface CreateMeetingDocumentParams {
  rootFolderName: string;
  termName: string;
  scope: 'MONTHLY' | 'EVENT_TF';
  eventTitle?: string;
  fileName: string;
  htmlContent: string;
  /** 이미 연결된 Google Docs 파일 ID가 있으면 중복 생성 대신 기존 문서를 최신 내용으로 덮어씁니다. */
  existingDriveFileId?: string;
}

export interface CreateMeetingDocumentResult {
  driveFileId: string;
  fileName: string;
  webViewLink: string;
  folderUrl?: string;
  storageMode: 'google_docs' | 'local_demo';
}

export interface UploadMeetingAudioParams {
  workspaceId: string;
  termId: string;
  termName: string;
  scope: MeetingNoteScope;
  eventId?: string;
  eventTitle?: string;
  rootFolderName: string;
  file: File;
  uploadedByMemberId: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface UploadMeetingAudioResult {
  attachment: MeetingAudioAttachment;
  driveFileItem?: DriveFileItem;
  eventFolderId?: string;
  eventFolderUrl?: string;
  rootFolderUrl?: string;
}

export interface ListMeetingAudioParams {
  termName: string;
  scope: MeetingNoteScope;
  eventTitle?: string;
  eventDriveFolderId?: string;
  rootFolderName: string;
}

export interface DriveBackedMeetingAudioItem extends MeetingAudioAttachment {
  driveFileId: string;
  mimeType?: string;
  modifiedTime?: string;
}

export interface FileHubAdapter {
  readonly mode: 'google_drive' | 'local_demo';
  uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult>;
  uploadMeetingAudioToDrive(
    params: UploadMeetingAudioParams
  ): Promise<UploadMeetingAudioResult>;
  listMeetingAudioFromDrive?(
    params: ListMeetingAudioParams
  ): Promise<DriveBackedMeetingAudioItem[]>;
  createSubfolder(params: CreateSubfolderParams): Promise<CreateSubfolderResult>;
  listFolderContents(params: ListFolderContentsParams): Promise<ListFolderContentsResult>;
  syncFolderPermission(
    params: SyncFolderPermissionParams
  ): Promise<SyncFolderPermissionResult>;
  createMeetingDocumentOnDrive(
    params: CreateMeetingDocumentParams
  ): Promise<CreateMeetingDocumentResult>;
  downloadFile(fileItem: DriveFileItem): Promise<void>;
  openPreview(fileItem: DriveFileItem): Promise<void>;
  setPublicSharing(
    fileItem: DriveFileItem,
    isPublic: boolean
  ): Promise<{ isPublicShared: boolean; webViewLink: string; downloadLink: string }>;
  deleteFile(fileItem: DriveFileItem): Promise<void>;
  /** Google Drive 파일 ID(회의록 공식 문서·백업 녹음 등)를 안전하게 휴지통으로 이동합니다. */
  trashDriveFileById(driveFileId: string): Promise<boolean>;
  getQuota(rootFolderName: string, currentFiles: DriveFileItem[]): Promise<DriveQuotaInfo>;
}

/* ===========================
 * Local Demo IndexedDB Storage
 * =========================== */

const IDB_NAME = 'youth_event_collab_filehub_v1';
const IDB_STORE = 'blobs';

function openFileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPutBlob(key: string, blob: Blob): Promise<void> {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetBlob(key: string): Promise<Blob | null> {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as Blob | undefined) || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDeleteBlob(key: string): Promise<void> {
  const db = await openFileDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function readLocalFileHubBlob(
  driveFileId: string
): Promise<Blob | null> {
  if (!driveFileId.trim()) return null;
  try {
    return await idbGetBlob(driveFileId.trim());
  } catch {
    return null;
  }
}

export class LocalDemoFileHubAdapter implements FileHubAdapter {
  readonly mode = 'local_demo' as const;

  async uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult> {
    const driveFileId = createId('localfile');
    params.onProgress?.(20);

    await new Promise((r) => window.setTimeout(r, 120));
    if (params.signal?.aborted) {
      throw new DOMException('업로드가 취소되었습니다.', 'AbortError');
    }
    params.onProgress?.(65);

    await idbPutBlob(driveFileId, params.file);
    params.onProgress?.(100);

    const fileItem: DriveFileItem = {
      id: createId('dfile'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      folderId: params.folderId,
      taskId: params.taskId,
      driveFileId,
      name: params.file.name,
      mimeType: params.file.type || 'application/octet-stream',
      sizeBytes: params.file.size,
      category: classifyDriveFileCategory(params.file.name, params.file.type),
      webViewLink: `https://drive.google.com/file/d/${driveFileId}/view?usp=sharing`,
      downloadLink: `https://drive.google.com/uc?export=download&id=${driveFileId}`,
      isPublicShared: params.sharePublic,
      storageBackend: 'local_indexeddb',
      uploadedByMemberId: params.uploadedByMemberId,
      uploadedAt: new Date().toISOString(),
    };

    const eventFolderId = `demo-folder-${params.eventId}`;
    return {
      fileItem,
      eventFolderId,
      eventFolderUrl: `https://drive.google.com/drive/folders/${eventFolderId}`,
      rootFolderUrl: 'https://drive.google.com/drive/my-drive',
    };
  }

  async createSubfolder(params: CreateSubfolderParams): Promise<CreateSubfolderResult> {
    const cleanName = params.folderName.trim();
    if (!cleanName) {
      throw new Error('폴더 이름을 입력해 주세요.');
    }
    const driveFolderId = createId('localfolder');
    const eventFolderId = `demo-folder-${params.eventId}`;
    const folder: DriveFolderItem = {
      id: createId('dfold'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      parentFolderId: params.parentFolderId,
      driveFolderId,
      name: cleanName,
      webViewLink: `https://drive.google.com/drive/folders/${driveFolderId}`,
      createdByMemberId: params.createdByMemberId,
      createdAt: new Date().toISOString(),
    };
    return {
      folder,
      eventFolderId,
      eventFolderUrl: `https://drive.google.com/drive/folders/${eventFolderId}`,
      rootFolderUrl: 'https://drive.google.com/drive/my-drive',
    };
  }

  async listFolderContents(
    params: ListFolderContentsParams
  ): Promise<ListFolderContentsResult> {
    const eventFolderId = `demo-folder-${params.eventId}`;
    const folders = params.existingFolders.filter(
      (f) =>
        f.eventId === params.eventId &&
        (f.parentFolderId || undefined) === (params.parentFolderId || undefined)
    );
    const files = params.existingFiles.filter(
      (f) =>
        f.eventId === params.eventId &&
        (f.folderId || undefined) === (params.parentFolderId || undefined)
    );
    return {
      folders,
      files,
      eventFolderId,
      eventFolderUrl: `https://drive.google.com/drive/folders/${eventFolderId}`,
      rootFolderUrl: 'https://drive.google.com/drive/my-drive',
      syncedFromRemote: false,
    };
  }

  async syncFolderPermission(
    params: SyncFolderPermissionParams
  ): Promise<SyncFolderPermissionResult> {
    const eventFolderId = params.eventDriveFolderId || `demo-folder-${params.eventId}`;
    return {
      role: params.role,
      drivePermissionId:
        params.role === 'none'
          ? undefined
          : params.existingDrivePermissionId || createId('demoperm'),
      eventFolderId,
      eventFolderUrl: `https://drive.google.com/drive/folders/${eventFolderId}`,
      rootFolderUrl: 'https://drive.google.com/drive/my-drive',
    };
  }

  async downloadFile(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.storageBackend === 'local_indexeddb') {
      const blob = await idbGetBlob(fileItem.driveFileId);
      if (blob) {
        triggerBrowserDownload(blob, fileItem.name);
        return;
      }
    }
    // 데모 시드 파일의 경우 안내 텍스트 파일 생성해 다운로드 체험 제공
    const demoContent = [
      `[등주교회 청년부 공용 드라이브 허브 - 데모 샘플 파일]`,
      `파일명: ${fileItem.name}`,
      `카테고리: ${fileItem.category}`,
      `외부 공유 링크: ${fileItem.webViewLink}`,
      ``,
      `Supabase drive-hub Edge Function과 청년부 Google 계정을 연결하면`,
      `실제 Google Drive 원본 파일이 바로 다운로드됩니다.`,
    ].join('\n');
    const blob = new Blob([demoContent], { type: 'text/plain;charset=utf-8' });
    triggerBrowserDownload(blob, `${fileItem.name}.txt`);
  }

  async openPreview(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.storageBackend === 'local_indexeddb') {
      const blob = await idbGetBlob(fileItem.driveFileId);
      if (blob) {
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener,noreferrer');
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return;
      }
    }
    window.open(fileItem.webViewLink, '_blank', 'noopener,noreferrer');
  }

  async setPublicSharing(
    fileItem: DriveFileItem,
    isPublic: boolean
  ): Promise<{ isPublicShared: boolean; webViewLink: string; downloadLink: string }> {
    return {
      isPublicShared: isPublic,
      webViewLink: fileItem.webViewLink,
      downloadLink: fileItem.downloadLink,
    };
  }

  async deleteFile(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.storageBackend === 'local_indexeddb') {
      await idbDeleteBlob(fileItem.driveFileId);
    }
  }

  async trashDriveFileById(driveFileId: string): Promise<boolean> {
    if (!driveFileId.trim()) return false;
    await idbDeleteBlob(driveFileId);
    return true;
  }

  async getQuota(
    _rootFolderName: string,
    currentFiles: DriveFileItem[]
  ): Promise<DriveQuotaInfo> {
    const usedBytes = currentFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
    return {
      usedBytes,
      limitBytes: GOOGLE_FREE_QUOTA_BYTES,
      source: 'local_demo',
      connectedEmail: 'deungju.youth@gmail.com (데모 시뮬레이션)',
      rootFolderUrl: 'https://drive.google.com/drive/my-drive',
    };
  }

  async createMeetingDocumentOnDrive(
    params: CreateMeetingDocumentParams
  ): Promise<CreateMeetingDocumentResult> {
    const driveFileId = createId('localdoc');
    const blob = new Blob(['\uFEFF', params.htmlContent], {
      type: 'application/msword;charset=utf-8',
    });
    await idbPutBlob(driveFileId, blob);
    const fullName = `${params.fileName}.doc`;
    triggerBrowserDownload(blob, fullName);
    return {
      driveFileId,
      fileName: fullName,
      webViewLink: `https://drive.google.com/file/d/${driveFileId}/view`,
      folderUrl: 'https://drive.google.com/drive/my-drive',
      storageMode: 'local_demo',
    };
  }

  async uploadMeetingAudioToDrive(
    params: UploadMeetingAudioParams
  ): Promise<UploadMeetingAudioResult> {
    if (params.scope === 'EVENT_TF' && params.eventId && params.eventTitle) {
      const uploaded = await this.uploadFile({
        workspaceId: params.workspaceId,
        termId: params.termId,
        termName: params.termName,
        eventId: params.eventId,
        eventTitle: params.eventTitle,
        rootFolderName: params.rootFolderName,
        file: params.file,
        sharePublic: false,
        uploadedByMemberId: params.uploadedByMemberId,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        attachment: {
          fileName: uploaded.fileItem.name,
          driveFileId: uploaded.fileItem.driveFileId,
          fileUrl: uploaded.fileItem.webViewLink,
          sizeBytes: uploaded.fileItem.sizeBytes,
        },
        driveFileItem: uploaded.fileItem,
        eventFolderId: uploaded.eventFolderId,
        eventFolderUrl: uploaded.eventFolderUrl,
        rootFolderUrl: uploaded.rootFolderUrl,
      };
    }

    const driveFileId = createId('localfile');
    params.onProgress?.(50);
    await idbPutBlob(driveFileId, params.file);
    params.onProgress?.(100);
    return {
      attachment: {
        fileName: params.file.name,
        driveFileId,
        fileUrl: `https://drive.google.com/file/d/${driveFileId}/view`,
        sizeBytes: params.file.size,
      },
    };
  }

  async listMeetingAudioFromDrive(): Promise<DriveBackedMeetingAudioItem[]> {
    return [];
  }
}

/* ===================================================
 * Supabase Drive Hub (Direct-to-Drive Resumable Upload)
 * =================================================== */

function uploadChunkWithXhr(params: {
  uploadUrl: string;
  chunk: Blob;
  contentRange?: string;
  mimeType: string;
  onChunkProgress: (loadedBytes: number) => void;
  signal?: AbortSignal;
}): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', params.uploadUrl, true);
    if (params.mimeType) {
      xhr.setRequestHeader('Content-Type', params.mimeType);
    }
    if (params.contentRange) {
      xhr.setRequestHeader('Content-Range', params.contentRange);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('업로드가 취소되었습니다.', 'AbortError'));
    };

    if (params.signal) {
      if (params.signal.aborted) {
        onAbort();
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        params.onChunkProgress(evt.loaded);
      }
    };

    xhr.onload = () => {
      params.signal?.removeEventListener('abort', onAbort);
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };

    xhr.onerror = () => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(new Error('Google Drive 직접 전송 중 네트워크/CORS 오류가 발생했습니다.'));
    };

    xhr.send(params.chunk);
  });
}

export class SupabaseDriveHubAdapter implements FileHubAdapter {
  readonly mode = 'google_drive' as const;
  private clientPromise: Promise<SupabaseClient> | null = null;

  private getClient(): Promise<SupabaseClient> {
    if (!this.clientPromise) {
      const cfg = getSupabaseEnvConfig();
      this.clientPromise = import('@supabase/supabase-js').then(
        ({ createClient }) =>
          createClient(cfg.url, cfg.anonKey, {
            auth: {
              persistSession: true,
              autoRefreshToken: true,
            },
          })
      );
    }
    return this.clientPromise;
  }

  async uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult> {
    const client = await this.getClient();
    const mimeType = params.file.type || 'application/octet-stream';

    // Step 1: Request 1-time Resumable Upload Session URI from drive-hub Edge Function
    const { data: initData, error: initErr } = await client.functions.invoke(
      'drive-hub',
      {
        body: {
          action: 'init_upload',
          rootFolderName: params.rootFolderName,
          termName: params.termName,
          eventTitle: params.eventTitle,
          parentDriveFolderId: params.parentDriveFolderId,
          fileName: params.file.name,
          mimeType,
          sizeBytes: params.file.size,
        },
      }
    );

    if (initErr || !initData?.uploadUrl) {
      throw new Error(
        initErr?.message || initData?.error || 'Google Drive 업로드 세션 발급에 실패했습니다.'
      );
    }

    const uploadUrl: string = initData.uploadUrl;
    const totalBytes = params.file.size;
    let uploadedGoogleFile: { id: string; name?: string; size?: string } | null = null;

    // Step 2: Direct-to-Drive Resumable Upload (single PUT for <= 8MB, 8MB chunks for large videos)
    if (totalBytes <= RESUMABLE_CHUNK_BYTES) {
      const res = await uploadChunkWithXhr({
        uploadUrl,
        chunk: params.file,
        mimeType,
        onChunkProgress: (loaded) => {
          const pct = totalBytes > 0 ? Math.min(95, Math.round((loaded / totalBytes) * 95)) : 95;
          params.onProgress?.(pct);
        },
        signal: params.signal,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Google Drive 업로드 실패 (HTTP ${res.status})`);
      }
      uploadedGoogleFile = JSON.parse(res.responseText);
    } else {
      let offset = 0;
      while (offset < totalBytes) {
        const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalBytes);
        const chunk = params.file.slice(offset, end);
        const contentRange = `bytes ${offset}-${end - 1}/${totalBytes}`;

        const res = await uploadChunkWithXhr({
          uploadUrl,
          chunk,
          contentRange,
          mimeType,
          onChunkProgress: (loaded) => {
            const pct = Math.min(95, Math.round(((offset + loaded) / totalBytes) * 95));
            params.onProgress?.(pct);
          },
          signal: params.signal,
        });

        if (res.status === 308) {
          offset = end;
          continue;
        }
        if (res.status >= 200 && res.status < 300) {
          uploadedGoogleFile = JSON.parse(res.responseText);
          break;
        }
        throw new Error(`대용량 청크 업로드 실패 (HTTP ${res.status})`);
      }
    }

    if (!uploadedGoogleFile?.id) {
      throw new Error('Google Drive에서 파일 ID를 반환받지 못했습니다.');
    }

    // Step 3: Finalize upload & optionally enable anyoneWithLink sharing
    const { data: finData, error: finErr } = await client.functions.invoke(
      'drive-hub',
      {
        body: {
          action: 'finalize_upload',
          driveFileId: uploadedGoogleFile.id,
          sharePublic: params.sharePublic,
        },
      }
    );

    if (finErr || !finData?.ok) {
      throw new Error(finErr?.message || finData?.error || '파일 공유 설정 확정 중 오류가 발생했습니다.');
    }

    params.onProgress?.(100);

    const fileItem: DriveFileItem = {
      id: createId('dfile'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      folderId: params.folderId,
      taskId: params.taskId,
      driveFileId: uploadedGoogleFile.id,
      name: finData.name || params.file.name,
      mimeType: finData.mimeType || mimeType,
      sizeBytes: Number(finData.size || params.file.size),
      category: classifyDriveFileCategory(params.file.name, mimeType),
      webViewLink:
        finData.webViewLink ||
        `https://drive.google.com/file/d/${uploadedGoogleFile.id}/view`,
      downloadLink:
        finData.downloadLink ||
        `https://drive.google.com/uc?export=download&id=${uploadedGoogleFile.id}`,
      isPublicShared: Boolean(finData.isPublicShared),
      storageBackend: 'google_drive',
      uploadedByMemberId: params.uploadedByMemberId,
      uploadedAt: new Date().toISOString(),
    };

    return {
      fileItem,
      eventFolderId: initData.eventFolderId,
      eventFolderUrl: initData.eventFolderUrl,
      rootFolderUrl: initData.rootFolderUrl,
    };
  }

  async createSubfolder(params: CreateSubfolderParams): Promise<CreateSubfolderResult> {
    const cleanName = params.folderName.trim();
    if (!cleanName) {
      throw new Error('폴더 이름을 입력해 주세요.');
    }
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'create_subfolder',
        rootFolderName: params.rootFolderName,
        termName: params.termName,
        eventTitle: params.eventTitle,
        parentDriveFolderId: params.parentDriveFolderId,
        folderName: cleanName,
      },
    });
    if (error || !data?.ok || !data.driveFolderId) {
      throw new Error(error?.message || data?.error || '하위 폴더 생성에 실패했습니다.');
    }

    const folder: DriveFolderItem = {
      id: createId('dfold'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      parentFolderId: params.parentFolderId,
      driveFolderId: data.driveFolderId,
      name: data.name || cleanName,
      webViewLink:
        data.webViewLink ||
        `https://drive.google.com/drive/folders/${data.driveFolderId}`,
      createdByMemberId: params.createdByMemberId,
      createdAt: new Date().toISOString(),
    };

    return {
      folder,
      eventFolderId: data.eventFolderId,
      eventFolderUrl: data.eventFolderUrl,
      rootFolderUrl: data.rootFolderUrl,
    };
  }

  async listFolderContents(
    params: ListFolderContentsParams
  ): Promise<ListFolderContentsResult> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'list_folder_files',
        rootFolderName: params.rootFolderName,
        termName: params.termName,
        eventTitle: params.eventTitle,
        parentDriveFolderId: params.parentDriveFolderId,
      },
    });
    if (error || !data?.ok) {
      throw new Error(
        error?.message || data?.error || 'Google Drive 폴더 목록 조회에 실패했습니다.'
      );
    }

    const existingFolderByDriveId = new Map(
      params.existingFolders
        .filter((f) => f.eventId === params.eventId)
        .map((f) => [f.driveFolderId, f])
    );
    const existingFileByDriveId = new Map(
      params.existingFiles
        .filter((f) => f.eventId === params.eventId)
        .map((f) => [f.driveFileId, f])
    );

    const folders: DriveFolderItem[] = (Array.isArray(data.folders) ? data.folders : []).map(
      (rf: { id: string; name: string; webViewLink?: string; createdTime?: string }) => {
        const prev = existingFolderByDriveId.get(rf.id);
        return {
          id: prev?.id || createId('dfold'),
          workspaceId: params.workspaceId,
          termId: params.termId,
          eventId: params.eventId,
          parentFolderId: params.parentFolderId,
          driveFolderId: rf.id,
          name: rf.name,
          webViewLink:
            rf.webViewLink || `https://drive.google.com/drive/folders/${rf.id}`,
          createdByMemberId: prev?.createdByMemberId || params.fallbackUploaderMemberId,
          createdAt: prev?.createdAt || rf.createdTime || new Date().toISOString(),
        };
      }
    );

    const files: DriveFileItem[] = (Array.isArray(data.files) ? data.files : []).map(
      (rf: {
        id: string;
        name: string;
        mimeType?: string;
        size?: string | number;
        webViewLink?: string;
        webContentLink?: string;
        modifiedTime?: string;
        createdTime?: string;
      }) => {
        const prev = existingFileByDriveId.get(rf.id);
        const mimeType = rf.mimeType || prev?.mimeType || 'application/octet-stream';
        return {
          id: prev?.id || createId('dfile'),
          workspaceId: params.workspaceId,
          termId: params.termId,
          eventId: params.eventId,
          folderId: params.parentFolderId,
          taskId: prev?.taskId,
          driveFileId: rf.id,
          name: rf.name,
          mimeType,
          sizeBytes: Number(rf.size ?? prev?.sizeBytes ?? 0),
          category: classifyDriveFileCategory(rf.name, mimeType),
          webViewLink:
            rf.webViewLink ||
            prev?.webViewLink ||
            `https://drive.google.com/file/d/${rf.id}/view`,
          downloadLink:
            rf.webContentLink ||
            prev?.downloadLink ||
            `https://drive.google.com/uc?export=download&id=${rf.id}`,
          isPublicShared: prev?.isPublicShared ?? false,
          storageBackend: 'google_drive',
          uploadedByMemberId: prev?.uploadedByMemberId || params.fallbackUploaderMemberId,
          uploadedAt:
            prev?.uploadedAt ||
            rf.modifiedTime ||
            rf.createdTime ||
            new Date().toISOString(),
        };
      }
    );

    return {
      folders,
      files,
      eventFolderId: data.eventFolderId,
      eventFolderUrl: data.eventFolderUrl,
      rootFolderUrl: data.rootFolderUrl,
      syncedFromRemote: true,
    };
  }

  async syncFolderPermission(
    params: SyncFolderPermissionParams
  ): Promise<SyncFolderPermissionResult> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'sync_folder_permission',
        rootFolderName: params.rootFolderName,
        termName: params.termName,
        eventId: params.eventId,
        eventTitle: params.eventTitle,
        eventDriveFolderId: params.eventDriveFolderId,
        memberEmail: params.memberEmail,
        role: params.role,
        existingDrivePermissionId: params.existingDrivePermissionId,
      },
    });
    if (error || !data?.ok) {
      throw new Error(
        error?.message || data?.error || 'Google Drive 폴더 권한 동기화에 실패했습니다.'
      );
    }

    return {
      role: params.role,
      drivePermissionId: data.drivePermissionId || undefined,
      eventFolderId: data.eventFolderId,
      eventFolderUrl: data.eventFolderUrl,
      rootFolderUrl: data.rootFolderUrl,
    };
  }

  async downloadFile(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.isPublicShared && fileItem.downloadLink) {
      window.open(fileItem.downloadLink, '_blank', 'noopener,noreferrer');
      return;
    }
    // 비공개 파일은 인증된 멤버 전용 프록시 다운로드
    const cfg = getSupabaseEnvConfig();
    const client = await this.getClient();
    const { data: sessionData } = await client.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) throw new Error('로그인이 필요합니다.');

    const resp = await fetch(`${cfg.url.replace(/\/$/, '')}/functions/v1/drive-hub`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: cfg.anonKey,
      },
      body: JSON.stringify({
        action: 'proxy_download',
        driveFileId: fileItem.driveFileId,
      }),
    });
    if (!resp.ok) {
      throw new Error(`다운로드 실패 (HTTP ${resp.status})`);
    }
    const blob = await resp.blob();
    triggerBrowserDownload(blob, fileItem.name);
  }

  async openPreview(fileItem: DriveFileItem): Promise<void> {
    window.open(fileItem.webViewLink, '_blank', 'noopener,noreferrer');
  }

  async setPublicSharing(
    fileItem: DriveFileItem,
    isPublic: boolean
  ): Promise<{ isPublicShared: boolean; webViewLink: string; downloadLink: string }> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'set_sharing',
        driveFileId: fileItem.driveFileId,
        sharePublic: isPublic,
      },
    });
    if (error || !data?.ok) {
      throw new Error(error?.message || data?.error || '링크 공유 설정 변경 실패');
    }
    return {
      isPublicShared: Boolean(data.isPublicShared),
      webViewLink: data.webViewLink || fileItem.webViewLink,
      downloadLink: data.downloadLink || fileItem.downloadLink,
    };
  }

  async deleteFile(fileItem: DriveFileItem): Promise<void> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'delete_file',
        driveFileId: fileItem.driveFileId,
      },
    });
    if (error || !data?.ok) {
      throw new Error(error?.message || data?.error || 'Google Drive 파일 삭제 실패');
    }
  }

  async getQuota(
    rootFolderName: string,
    _currentFiles: DriveFileItem[]
  ): Promise<DriveQuotaInfo> {
    const client = await this.getClient();
    const { data, error } = await client.functions.invoke('drive-hub', {
      body: {
        action: 'get_quota',
        rootFolderName,
      },
    });
    if (error || !data?.ok) {
      return {
        usedBytes: 0,
        limitBytes: GOOGLE_FREE_QUOTA_BYTES,
        source: 'google_drive',
      };
    }
    return {
      usedBytes: Number(data.usedBytes || 0),
      limitBytes: Number(data.limitBytes || GOOGLE_FREE_QUOTA_BYTES),
      source: 'google_drive',
      connectedEmail: data.connectedEmail,
      rootFolderUrl: data.rootFolderUrl,
    };
  }

  async createMeetingDocumentOnDrive(
    params: CreateMeetingDocumentParams
  ): Promise<CreateMeetingDocumentResult> {
    const blob = new Blob(['\uFEFF', params.htmlContent], {
      type: 'application/msword;charset=utf-8',
    });
    const fullName = `${params.fileName}.doc`;
    triggerBrowserDownload(blob, fullName);
    return {
      driveFileId: params.existingDriveFileId || createId('supadoc'),
      fileName: fullName,
      webViewLink: 'https://drive.google.com/drive/my-drive',
      storageMode: 'local_demo',
    };
  }

  async trashDriveFileById(driveFileId: string): Promise<boolean> {
    if (!driveFileId.trim()) return false;
    try {
      const client = await this.getClient();
      const { error } = await client.functions.invoke('drive-hub', {
        body: { action: 'delete_file', driveFileId },
      });
      return !error;
    } catch {
      return false;
    }
  }

  async uploadMeetingAudioToDrive(
    params: UploadMeetingAudioParams
  ): Promise<UploadMeetingAudioResult> {
    if (params.scope === 'EVENT_TF' && params.eventId && params.eventTitle) {
      const uploaded = await this.uploadFile({
        workspaceId: params.workspaceId,
        termId: params.termId,
        termName: params.termName,
        eventId: params.eventId,
        eventTitle: params.eventTitle,
        rootFolderName: params.rootFolderName,
        file: params.file,
        sharePublic: false,
        uploadedByMemberId: params.uploadedByMemberId,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        attachment: {
          fileName: uploaded.fileItem.name,
          driveFileId: uploaded.fileItem.driveFileId,
          fileUrl: uploaded.fileItem.webViewLink,
          sizeBytes: uploaded.fileItem.sizeBytes,
        },
        driveFileItem: uploaded.fileItem,
        eventFolderId: uploaded.eventFolderId,
        eventFolderUrl: uploaded.eventFolderUrl,
        rootFolderUrl: uploaded.rootFolderUrl,
      };
    }

    try {
      const uploaded = await this.uploadFile({
        workspaceId: params.workspaceId,
        termId: params.termId,
        termName: params.termName,
        eventId: params.eventId || 'monthly',
        eventTitle: '01_월례회_자료',
        rootFolderName: params.rootFolderName,
        file: params.file,
        sharePublic: false,
        uploadedByMemberId: params.uploadedByMemberId,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        attachment: {
          fileName: uploaded.fileItem.name,
          driveFileId: uploaded.fileItem.driveFileId,
          fileUrl: uploaded.fileItem.webViewLink,
          sizeBytes: uploaded.fileItem.sizeBytes,
        },
      };
    } catch {
      return {
        attachment: {
          fileName: params.file.name,
          sizeBytes: params.file.size,
        },
      };
    }
  }

  async listMeetingAudioFromDrive(): Promise<DriveBackedMeetingAudioItem[]> {
    return [];
  }
}

/* ===========================
 * Google Direct File Hub Adapter (Option B: 공용 공유 Drive 폴더)
 * =========================== */

async function requireGoogleAccessToken(): Promise<string> {
  const session = await ensureFreshGoogleSession();
  const token = session?.accessToken || getActiveGoogleAccessToken();
  if (!token) {
    throw new Error(
      'Google 계정에 먼저 로그인한 뒤 자료실 기능을 이용해 주세요.'
    );
  }
  return token;
}

interface DirectDriveFolderRef {
  id: string;
  webViewLink: string;
}

interface EventDriveHierarchy {
  rootFolderId: string;
  rootFolderUrl: string;
  eventFolderId: string;
  eventFolderUrl: string;
}

export class GoogleDirectFileHubAdapter implements FileHubAdapter {
  readonly mode = 'google_drive' as const;

  private async verifyFolderById(
    accessToken: string,
    folderId: string
  ): Promise<DirectDriveFolderRef | null> {
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,mimeType,trashed,webViewLink&supportsAllDrives=true`,
      accessToken
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.id || data.trashed || data.mimeType !== DRIVE_FOLDER_MIME) {
      return null;
    }
    return {
      id: String(data.id),
      webViewLink:
        String(data.webViewLink || '') ||
        `https://drive.google.com/drive/folders/${data.id}`,
    };
  }

  private async resolveRootFolder(
    accessToken: string,
    rootFolderName: string
  ): Promise<DirectDriveFolderRef> {
    const storedRootId = getStoredWorkspaceFolderId();
    if (storedRootId) {
      const verified = await this.verifyFolderById(accessToken, storedRootId);
      if (verified) return verified;
    }
    const created = await findOrCreateDriveFolder(
      accessToken,
      rootFolderName || DEFAULT_WORKSPACE_ROOT_FOLDER_NAME
    );
    return {
      id: created.id,
      webViewLink: created.url,
    };
  }

  private async ensureEventFolderHierarchy(
    accessToken: string,
    rootFolderName: string,
    termName: string,
    eventTitle: string
  ): Promise<EventDriveHierarchy> {
    const root = await this.resolveRootFolder(accessToken, rootFolderName);
    const termFolder = await findOrCreateDriveFolder(
      accessToken,
      termName.trim() || '회기 자료',
      root.id
    );
    const sectionFolder = await findOrCreateDriveFolder(
      accessToken,
      EVENT_TF_SECTION_FOLDER_CODE,
      termFolder.id
    );
    const eventFolder = await findOrCreateDriveFolder(
      accessToken,
      eventTitle.trim() || '행사 자료',
      sectionFolder.id
    );

    return {
      rootFolderId: root.id,
      rootFolderUrl: root.webViewLink,
      eventFolderId: eventFolder.id,
      eventFolderUrl: eventFolder.url,
    };
  }

  async uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult> {
    const accessToken = await requireGoogleAccessToken();
    const mimeType = params.file.type || 'application/octet-stream';
    const hierarchy = await this.ensureEventFolderHierarchy(
      accessToken,
      params.rootFolderName,
      params.termName,
      params.eventTitle
    );
    const targetParentId = params.parentDriveFolderId || hierarchy.eventFolderId;

    // Step 1: Google Drive Resumable Upload 세션 직접 발급
    const initRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,webContentLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(params.file.size),
        },
        body: JSON.stringify({
          name: params.file.name,
          mimeType,
          parents: [targetParentId],
        }),
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(
        `Google Drive 업로드 세션 생성 실패 (HTTP ${initRes.status}): ${errText.slice(0, 120)}`
      );
    }

    const uploadUrl =
      initRes.headers.get('X-Proxy-Location') ||
      initRes.headers.get('Location') ||
      initRes.headers.get('location');
    if (!uploadUrl) {
      throw new Error('Google Drive 업로드 세션 URL을 받지 못했습니다.');
    }

    // Step 2: 단일 PUT(<=8MB) 또는 8MB 청크 업로드(>8MB)
    const totalBytes = params.file.size;
    let uploadedGoogleFile: {
      id: string;
      name?: string;
      mimeType?: string;
      size?: string | number;
      webViewLink?: string;
      webContentLink?: string;
    } | null = null;

    if (totalBytes <= RESUMABLE_CHUNK_BYTES) {
      const res = await uploadChunkWithXhr({
        uploadUrl,
        chunk: params.file,
        mimeType,
        onChunkProgress: (loaded) => {
          const pct =
            totalBytes > 0 ? Math.min(95, Math.round((loaded / totalBytes) * 95)) : 95;
          params.onProgress?.(pct);
        },
        signal: params.signal,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Google Drive 파일 업로드 실패 (HTTP ${res.status})`);
      }
      uploadedGoogleFile = JSON.parse(res.responseText);
    } else {
      let offset = 0;
      while (offset < totalBytes) {
        const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalBytes);
        const chunk = params.file.slice(offset, end);
        const contentRange = `bytes ${offset}-${end - 1}/${totalBytes}`;

        const res = await uploadChunkWithXhr({
          uploadUrl,
          chunk,
          contentRange,
          mimeType,
          onChunkProgress: (loaded) => {
            const pct = Math.min(95, Math.round(((offset + loaded) / totalBytes) * 95));
            params.onProgress?.(pct);
          },
          signal: params.signal,
        });

        if (res.status === 308) {
          offset = end;
          continue;
        }
        if (res.status >= 200 && res.status < 300) {
          uploadedGoogleFile = JSON.parse(res.responseText);
          break;
        }
        throw new Error(`대용량 청크 업로드 실패 (HTTP ${res.status})`);
      }
    }

    if (!uploadedGoogleFile?.id) {
      throw new Error('Google Drive에서 업로드된 파일 ID를 받지 못했습니다.');
    }

    // Step 3: 외부 링크 공유 옵션 적용 및 최신 메타데이터 조회
    let isPublicShared = false;
    if (params.sharePublic) {
      const permRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          uploadedGoogleFile.id
        )}/permissions?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'reader', type: 'anyone' }),
        }
      );
      isPublicShared = permRes.ok;
    }

    const metaRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        uploadedGoogleFile.id
      )}?fields=id,name,mimeType,size,webViewLink,webContentLink&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    const meta = metaRes.ok ? await metaRes.json() : uploadedGoogleFile;

    params.onProgress?.(100);

    const fileItem: DriveFileItem = {
      id: createId('dfile'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      folderId: params.folderId,
      taskId: params.taskId,
      driveFileId: uploadedGoogleFile.id,
      name: String(meta.name || params.file.name),
      mimeType: String(meta.mimeType || mimeType),
      sizeBytes: Number(meta.size ?? params.file.size),
      category: classifyDriveFileCategory(params.file.name, mimeType),
      webViewLink:
        String(meta.webViewLink || '') ||
        `https://drive.google.com/file/d/${uploadedGoogleFile.id}/view`,
      downloadLink:
        String(meta.webContentLink || '') ||
        `https://drive.google.com/uc?export=download&id=${uploadedGoogleFile.id}`,
      isPublicShared,
      storageBackend: 'google_drive',
      uploadedByMemberId: params.uploadedByMemberId,
      uploadedAt: new Date().toISOString(),
    };

    return {
      fileItem,
      eventFolderId: hierarchy.eventFolderId,
      eventFolderUrl: hierarchy.eventFolderUrl,
      rootFolderUrl: hierarchy.rootFolderUrl,
    };
  }

  async createSubfolder(
    params: CreateSubfolderParams
  ): Promise<CreateSubfolderResult> {
    const cleanName = params.folderName.trim();
    if (!cleanName) {
      throw new Error('폴더 이름을 입력해 주세요.');
    }
    const accessToken = await requireGoogleAccessToken();
    const hierarchy = await this.ensureEventFolderHierarchy(
      accessToken,
      params.rootFolderName,
      params.termName,
      params.eventTitle
    );
    const targetParentId = params.parentDriveFolderId || hierarchy.eventFolderId;
    const created = await findOrCreateDriveFolder(
      accessToken,
      cleanName,
      targetParentId
    );

    const folder: DriveFolderItem = {
      id: createId('dfold'),
      workspaceId: params.workspaceId,
      termId: params.termId,
      eventId: params.eventId,
      parentFolderId: params.parentFolderId,
      driveFolderId: created.id,
      name: cleanName,
      webViewLink: created.url,
      createdByMemberId: params.createdByMemberId,
      createdAt: new Date().toISOString(),
    };

    return {
      folder,
      eventFolderId: hierarchy.eventFolderId,
      eventFolderUrl: hierarchy.eventFolderUrl,
      rootFolderUrl: hierarchy.rootFolderUrl,
    };
  }

  async listFolderContents(
    params: ListFolderContentsParams
  ): Promise<ListFolderContentsResult> {
    const accessToken = await requireGoogleAccessToken();
    const hierarchy = await this.ensureEventFolderHierarchy(
      accessToken,
      params.rootFolderName,
      params.termName,
      params.eventTitle
    );
    const targetFolderId = params.parentDriveFolderId || hierarchy.eventFolderId;

    const q = `'${escapeDriveQueryLiteral(targetFolderId)}' in parents and trashed=false`;
    const listRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,mimeType,size,webViewLink,webContentLink,createdTime,modifiedTime)&orderBy=folder,name&spaces=drive&${DRIVE_ALL_DRIVES_LIST_PARAMS}&pageSize=200`,
      accessToken
    );

    if (!listRes.ok) {
      const errText = await listRes.text().catch(() => '');
      throw new Error(
        `Google Drive 폴더 목록 조회 실패 (HTTP ${listRes.status}): ${errText.slice(0, 120)}`
      );
    }

    const listData = await listRes.json();
    const remoteItems: Array<{
      id: string;
      name: string;
      mimeType?: string;
      size?: string | number;
      webViewLink?: string;
      webContentLink?: string;
      createdTime?: string;
      modifiedTime?: string;
    }> = Array.isArray(listData.files) ? listData.files : [];

    const existingFolderByDriveId = new Map(
      params.existingFolders
        .filter((f) => f.eventId === params.eventId)
        .map((f) => [f.driveFolderId, f])
    );
    const existingFileByDriveId = new Map(
      params.existingFiles
        .filter((f) => f.eventId === params.eventId)
        .map((f) => [f.driveFileId, f])
    );

    const folders: DriveFolderItem[] = [];
    const files: DriveFileItem[] = [];

    for (const item of remoteItems) {
      if (item.mimeType === DRIVE_FOLDER_MIME) {
        const prev = existingFolderByDriveId.get(item.id);
        folders.push({
          id: prev?.id || createId('dfold'),
          workspaceId: params.workspaceId,
          termId: params.termId,
          eventId: params.eventId,
          parentFolderId: params.parentFolderId,
          driveFolderId: item.id,
          name: item.name,
          webViewLink:
            item.webViewLink || `https://drive.google.com/drive/folders/${item.id}`,
          createdByMemberId: prev?.createdByMemberId || params.fallbackUploaderMemberId,
          createdAt: prev?.createdAt || item.createdTime || new Date().toISOString(),
        });
      } else {
        const prev = existingFileByDriveId.get(item.id);
        const mimeType =
          item.mimeType || prev?.mimeType || 'application/octet-stream';
        files.push({
          id: prev?.id || createId('dfile'),
          workspaceId: params.workspaceId,
          termId: params.termId,
          eventId: params.eventId,
          folderId: params.parentFolderId,
          taskId: prev?.taskId,
          driveFileId: item.id,
          name: item.name,
          mimeType,
          sizeBytes: Number(item.size ?? prev?.sizeBytes ?? 0),
          category: classifyDriveFileCategory(item.name, mimeType),
          webViewLink:
            item.webViewLink ||
            prev?.webViewLink ||
            `https://drive.google.com/file/d/${item.id}/view`,
          downloadLink:
            item.webContentLink ||
            prev?.downloadLink ||
            `https://drive.google.com/uc?export=download&id=${item.id}`,
          isPublicShared: prev?.isPublicShared ?? false,
          storageBackend: 'google_drive',
          uploadedByMemberId: prev?.uploadedByMemberId || params.fallbackUploaderMemberId,
          uploadedAt:
            prev?.uploadedAt ||
            item.modifiedTime ||
            item.createdTime ||
            new Date().toISOString(),
        });
      }
    }

    return {
      folders,
      files,
      eventFolderId: hierarchy.eventFolderId,
      eventFolderUrl: hierarchy.eventFolderUrl,
      rootFolderUrl: hierarchy.rootFolderUrl,
      syncedFromRemote: true,
    };
  }

  async syncFolderPermission(
    params: SyncFolderPermissionParams
  ): Promise<SyncFolderPermissionResult> {
    const accessToken = await requireGoogleAccessToken();
    const hierarchy = params.eventDriveFolderId
      ? {
          eventFolderId: params.eventDriveFolderId,
          eventFolderUrl: `https://drive.google.com/drive/folders/${params.eventDriveFolderId}`,
          rootFolderUrl: getStoredWorkspaceFolderId()
            ? `https://drive.google.com/drive/folders/${getStoredWorkspaceFolderId()}`
            : undefined,
        }
      : await this.ensureEventFolderHierarchy(
          accessToken,
          params.rootFolderName,
          params.termName,
          params.eventTitle
        );

    const targetFolderId = hierarchy.eventFolderId;
    const targetEmail = params.memberEmail.trim().toLowerCase();

    let permissionId = params.existingDrivePermissionId;
    if (!permissionId && targetEmail) {
      const listRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          targetFolderId
        )}/permissions?fields=permissions(id,emailAddress,role,type)&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}&pageSize=100`,
        accessToken
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        const found = (listData.permissions || []).find(
          (p: { id?: string; emailAddress?: string }) =>
            typeof p.emailAddress === 'string' &&
            p.emailAddress.trim().toLowerCase() === targetEmail
        );
        if (found?.id) {
          permissionId = String(found.id);
        }
      }
    }

    if (params.role === 'none') {
      if (permissionId) {
        const delRes = await googleAuthorizedFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
            targetFolderId
          )}/permissions/${encodeURIComponent(permissionId)}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
          accessToken,
          { method: 'DELETE' }
        );
        if (!delRes.ok && delRes.status !== 404) {
          throw new Error(`폴더 권한 해제 실패 (HTTP ${delRes.status})`);
        }
      }
      return {
        role: 'none',
        drivePermissionId: undefined,
        eventFolderId: hierarchy.eventFolderId,
        eventFolderUrl: hierarchy.eventFolderUrl,
        rootFolderUrl: hierarchy.rootFolderUrl,
      };
    }

    if (permissionId) {
      const patchRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          targetFolderId
        )}/permissions/${encodeURIComponent(permissionId)}?fields=id&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: params.role }),
        }
      );
      if (patchRes.ok) {
        const updated = await patchRes.json();
        return {
          role: params.role,
          drivePermissionId: String(updated.id || permissionId),
          eventFolderId: hierarchy.eventFolderId,
          eventFolderUrl: hierarchy.eventFolderUrl,
          rootFolderUrl: hierarchy.rootFolderUrl,
        };
      }
    }

    const createRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        targetFolderId
      )}/permissions?sendNotificationEmail=false&fields=id&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'user',
          role: params.role,
          emailAddress: targetEmail,
        }),
      }
    );

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(
        `Google Drive 폴더 권한 부여 실패 (HTTP ${createRes.status}): ${errText.slice(0, 120)}`
      );
    }

    const created = await createRes.json();
    return {
      role: params.role,
      drivePermissionId: created?.id ? String(created.id) : undefined,
      eventFolderId: hierarchy.eventFolderId,
      eventFolderUrl: hierarchy.eventFolderUrl,
      rootFolderUrl: hierarchy.rootFolderUrl,
    };
  }

  async downloadFile(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.isPublicShared && fileItem.downloadLink) {
      window.open(fileItem.downloadLink, '_blank', 'noopener,noreferrer');
      return;
    }

    const accessToken = await requireGoogleAccessToken();
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileItem.driveFileId
      )}?alt=media&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken
    );

    if (!res.ok) {
      throw new Error(`Google Drive 파일 다운로드 실패 (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    triggerBrowserDownload(blob, fileItem.name);
  }

  async openPreview(fileItem: DriveFileItem): Promise<void> {
    window.open(fileItem.webViewLink, '_blank', 'noopener,noreferrer');
  }

  async setPublicSharing(
    fileItem: DriveFileItem,
    isPublic: boolean
  ): Promise<{ isPublicShared: boolean; webViewLink: string; downloadLink: string }> {
    const accessToken = await requireGoogleAccessToken();
    const encodedId = encodeURIComponent(fileItem.driveFileId);

    if (isPublic) {
      const res = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodedId}/permissions?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'reader', type: 'anyone' }),
        }
      );
      if (!res.ok) {
        throw new Error(`외부 링크 공유 활성화 실패 (HTTP ${res.status})`);
      }
    } else {
      const listRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodedId}/permissions?fields=permissions(id,type)&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken
      );
      if (listRes.ok) {
        const data = await listRes.json();
        const anyonePerms = (data.permissions || []).filter(
          (p: { id?: string; type?: string }) => p.type === 'anyone' && p.id
        );
        for (const perm of anyonePerms) {
          await googleAuthorizedFetch(
            `https://www.googleapis.com/drive/v3/files/${encodedId}/permissions/${encodeURIComponent(
              perm.id
            )}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
            accessToken,
            { method: 'DELETE' }
          );
        }
      }
    }

    const metaRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodedId}?fields=webViewLink,webContentLink&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    const meta = metaRes.ok ? await metaRes.json() : {};

    return {
      isPublicShared: isPublic,
      webViewLink: String(meta.webViewLink || fileItem.webViewLink),
      downloadLink: String(meta.webContentLink || fileItem.downloadLink),
    };
  }

  async deleteFile(fileItem: DriveFileItem): Promise<void> {
    const accessToken = await requireGoogleAccessToken();
    const encodedId = encodeURIComponent(fileItem.driveFileId);

    // 공유 폴더 공동 편집자(writer) 권한과 휴지통 복구 안전성을 고려해 trashed=true 우선 적용
    const trashRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodedId}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      }
    );

    if (trashRes.ok) return;

    const delRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodedId}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      { method: 'DELETE' }
    );
    if (!delRes.ok && delRes.status !== 404) {
      throw new Error(`Google Drive 파일 삭제 실패 (HTTP ${delRes.status})`);
    }
  }

  async getQuota(
    _rootFolderName: string,
    _currentFiles: DriveFileItem[]
  ): Promise<DriveQuotaInfo> {
    const accessToken = getActiveGoogleAccessToken();
    const storedRootId = getStoredWorkspaceFolderId();
    const fallbackRootUrl = storedRootId
      ? `https://drive.google.com/drive/folders/${storedRootId}`
      : undefined;

    if (!accessToken) {
      return {
        usedBytes: 0,
        limitBytes: GOOGLE_FREE_QUOTA_BYTES,
        source: 'google_drive',
        rootFolderUrl: fallbackRootUrl,
      };
    }

    try {
      const res = await googleAuthorizedFetch(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota(usage,limit)',
        accessToken
      );
      if (!res.ok) {
        return {
          usedBytes: 0,
          limitBytes: GOOGLE_FREE_QUOTA_BYTES,
          source: 'google_drive',
          rootFolderUrl: fallbackRootUrl,
        };
      }
      const data = await res.json();
      return {
        usedBytes: Number(data?.storageQuota?.usage || 0),
        limitBytes: Number(data?.storageQuota?.limit || GOOGLE_FREE_QUOTA_BYTES),
        source: 'google_drive',
        connectedEmail: data?.user?.emailAddress
          ? String(data.user.emailAddress)
          : undefined,
        rootFolderUrl: fallbackRootUrl,
      };
    } catch {
      return {
        usedBytes: 0,
        limitBytes: GOOGLE_FREE_QUOTA_BYTES,
        source: 'google_drive',
        rootFolderUrl: fallbackRootUrl,
      };
    }
  }

  async createMeetingDocumentOnDrive(
    params: CreateMeetingDocumentParams
  ): Promise<CreateMeetingDocumentResult> {
    const accessToken = await requireGoogleAccessToken();
    const root = await this.resolveRootFolder(accessToken, params.rootFolderName);
    const termFolder = await findOrCreateDriveFolder(
      accessToken,
      params.termName.trim() || '회기 자료',
      root.id
    );

    let targetFolder: { id: string; url: string };
    if (params.scope === 'EVENT_TF' && params.eventTitle?.trim()) {
      const sectionFolder = await findOrCreateDriveFolder(
        accessToken,
        EVENT_TF_SECTION_FOLDER_CODE,
        termFolder.id
      );
      targetFolder = await findOrCreateDriveFolder(
        accessToken,
        params.eventTitle.trim(),
        sectionFolder.id
      );
    } else {
      targetFolder = await findOrCreateDriveFolder(
        accessToken,
        '01_월례회_자료',
        termFolder.id
      );
    }

    const boundary = `deungju_doc_${Date.now()}`;
    const existingId = params.existingDriveFileId?.trim();

    // 이미 연결된 공식 문서가 있으면 중복 생성하지 않고 기존 Google Docs를 최신 내용으로 Upsert(PATCH)
    if (existingId && !existingId.startsWith('localdoc')) {
      const patchMeta = { name: params.fileName };
      const patchBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(patchMeta),
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        '',
        params.htmlContent,
        `--${boundary}--`,
      ].join('\r\n');

      const patchRes = await googleAuthorizedFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
          existingId
        )}?uploadType=multipart&fields=id,name,webViewLink,trashed&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: patchBody,
        }
      );

      if (patchRes.ok) {
        const updated = await patchRes.json();
        if (!updated?.trashed && updated?.id) {
          const docId = String(updated.id);
          return {
            driveFileId: docId,
            fileName: String(updated.name || params.fileName),
            webViewLink:
              String(updated.webViewLink || '') ||
              `https://docs.google.com/document/d/${docId}/edit`,
            folderUrl: targetFolder.url,
            storageMode: 'google_docs',
          };
        }
      }
    }

    const metadata = {
      name: params.fileName,
      mimeType: 'application/vnd.google-apps.document',
      parents: [targetFolder.id],
    };

    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      '',
      params.htmlContent,
      `--${boundary}--`,
    ].join('\r\n');

    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Google Docs 회의록 문서 생성 실패 (HTTP ${res.status}): ${errText.slice(0, 120)}`
      );
    }

    const created = await res.json();
    const docId = String(created.id || '');
    return {
      driveFileId: docId,
      fileName: String(created.name || params.fileName),
      webViewLink:
        String(created.webViewLink || '') ||
        `https://docs.google.com/document/d/${docId}/edit`,
      folderUrl: targetFolder.url,
      storageMode: 'google_docs',
    };
  }

  async uploadMeetingAudioToDrive(
    params: UploadMeetingAudioParams
  ): Promise<UploadMeetingAudioResult> {
    if (params.scope === 'EVENT_TF' && params.eventId && params.eventTitle) {
      const uploaded = await this.uploadFile({
        workspaceId: params.workspaceId,
        termId: params.termId,
        termName: params.termName,
        eventId: params.eventId,
        eventTitle: params.eventTitle,
        rootFolderName: params.rootFolderName,
        file: params.file,
        sharePublic: false,
        uploadedByMemberId: params.uploadedByMemberId,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        attachment: {
          fileName: uploaded.fileItem.name,
          driveFileId: uploaded.fileItem.driveFileId,
          fileUrl: uploaded.fileItem.webViewLink,
          sizeBytes: uploaded.fileItem.sizeBytes,
        },
        driveFileItem: uploaded.fileItem,
        eventFolderId: uploaded.eventFolderId,
        eventFolderUrl: uploaded.eventFolderUrl,
        rootFolderUrl: uploaded.rootFolderUrl,
      };
    }

    const accessToken = await requireGoogleAccessToken();
    const mimeType = params.file.type || 'application/octet-stream';
    const root = await this.resolveRootFolder(accessToken, params.rootFolderName);
    const termFolder = await findOrCreateDriveFolder(
      accessToken,
      params.termName.trim() || '회기 자료',
      root.id
    );
    const monthlyFolder = await findOrCreateDriveFolder(
      accessToken,
      '01_월례회_자료',
      termFolder.id
    );

    const initRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,webContentLink&${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
      accessToken,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(params.file.size),
        },
        body: JSON.stringify({
          name: params.file.name,
          mimeType,
          parents: [monthlyFolder.id],
        }),
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(
        `Google Drive 월례회 녹음 업로드 세션 생성 실패 (HTTP ${initRes.status}): ${errText.slice(0, 120)}`
      );
    }

    const uploadUrl =
      initRes.headers.get('X-Proxy-Location') ||
      initRes.headers.get('Location') ||
      initRes.headers.get('location');
    if (!uploadUrl) {
      throw new Error('Google Drive 업로드 세션 URL을 받지 못했습니다.');
    }

    const totalBytes = params.file.size;
    let uploadedGoogleFile: {
      id: string;
      name?: string;
      size?: string | number;
      webViewLink?: string;
    } | null = null;

    if (totalBytes <= RESUMABLE_CHUNK_BYTES) {
      const res = await uploadChunkWithXhr({
        uploadUrl,
        chunk: params.file,
        mimeType,
        onChunkProgress: (loaded) => {
          const pct =
            totalBytes > 0 ? Math.min(95, Math.round((loaded / totalBytes) * 95)) : 95;
          params.onProgress?.(pct);
        },
        signal: params.signal,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`월례회 녹음 업로드 실패 (HTTP ${res.status})`);
      }
      uploadedGoogleFile = JSON.parse(res.responseText);
    } else {
      let offset = 0;
      while (offset < totalBytes) {
        const end = Math.min(offset + RESUMABLE_CHUNK_BYTES, totalBytes);
        const chunk = params.file.slice(offset, end);
        const contentRange = `bytes ${offset}-${end - 1}/${totalBytes}`;
        const res = await uploadChunkWithXhr({
          uploadUrl,
          chunk,
          contentRange,
          mimeType,
          onChunkProgress: (loaded) => {
            const pct = Math.min(95, Math.round(((offset + loaded) / totalBytes) * 95));
            params.onProgress?.(pct);
          },
          signal: params.signal,
        });
        if (res.status === 308) {
          offset = end;
          continue;
        }
        if (res.status >= 200 && res.status < 300) {
          uploadedGoogleFile = JSON.parse(res.responseText);
          break;
        }
        throw new Error(`대용량 청크 업로드 실패 (HTTP ${res.status})`);
      }
    }

    if (!uploadedGoogleFile?.id) {
      throw new Error('Google Drive에서 업로드된 녹음 ID를 받지 못했습니다.');
    }

    const metaRes = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        uploadedGoogleFile.id
      )}?fields=id,name,size,webViewLink&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    const meta = metaRes.ok ? await metaRes.json() : uploadedGoogleFile;
    params.onProgress?.(100);

    return {
      attachment: {
        fileName: String(meta.name || params.file.name),
        driveFileId: uploadedGoogleFile.id,
        fileUrl:
          String(meta.webViewLink || '') ||
          `https://drive.google.com/file/d/${uploadedGoogleFile.id}/view`,
        sizeBytes: Number(meta.size ?? params.file.size),
      },
      rootFolderUrl: root.webViewLink,
    };
  }

  private async findDriveSubfolderByName(
    accessToken: string,
    folderName: string,
    parentId: string
  ): Promise<string | null> {
    const cleanName = folderName.trim();
    const cleanParent = parentId.trim();
    if (!cleanName || !cleanParent) return null;
    const q = `'${escapeDriveQueryLiteral(
      cleanParent
    )}' in parents and name = '${escapeDriveQueryLiteral(
      cleanName
    )}' and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`;
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name)&pageSize=5&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      files?: Array<{ id?: string; name?: string }>;
    } | null;
    return json?.files?.[0]?.id?.trim() || null;
  }

  async listMeetingAudioFromDrive(
    params: ListMeetingAudioParams
  ): Promise<DriveBackedMeetingAudioItem[]> {
    const accessToken = await requireGoogleAccessToken();
    let targetFolderId: string | null = null;

    if (params.scope === 'EVENT_TF') {
      const explicitFolderId = params.eventDriveFolderId?.trim();
      if (explicitFolderId) {
        targetFolderId = explicitFolderId;
      } else {
        const eventTitle = params.eventTitle?.trim();
        if (!eventTitle) return [];
        const root = await this.resolveRootFolder(
          accessToken,
          params.rootFolderName
        );
        const termFolderId = await this.findDriveSubfolderByName(
          accessToken,
          params.termName.trim() || '회기 자료',
          root.id
        );
        if (!termFolderId) return [];
        const sectionFolderId = await this.findDriveSubfolderByName(
          accessToken,
          EVENT_TF_SECTION_FOLDER_CODE,
          termFolderId
        );
        if (!sectionFolderId) return [];
        targetFolderId = await this.findDriveSubfolderByName(
          accessToken,
          eventTitle,
          sectionFolderId
        );
      }
    } else {
      const root = await this.resolveRootFolder(
        accessToken,
        params.rootFolderName
      );
      const termFolderId = await this.findDriveSubfolderByName(
        accessToken,
        params.termName.trim() || '회기 자료',
        root.id
      );
      if (!termFolderId) return [];
      targetFolderId = await this.findDriveSubfolderByName(
        accessToken,
        '01_월례회_자료',
        termFolderId
      );
    }

    if (!targetFolderId) return [];

    const q = `'${escapeDriveQueryLiteral(
      targetFolderId
    )}' in parents and trashed = false and mimeType != '${DRIVE_FOLDER_MIME}'`;
    const res = await googleAuthorizedFetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&orderBy=modifiedTime%20desc&pageSize=60&fields=files(id,name,mimeType,size,webViewLink,modifiedTime)&${DRIVE_ALL_DRIVES_LIST_PARAMS}`,
      accessToken
    );
    if (!res.ok) return [];

    const json = (await res.json().catch(() => null)) as {
      files?: Array<{
        id?: string;
        name?: string;
        mimeType?: string;
        size?: string | number;
        webViewLink?: string;
        modifiedTime?: string;
      }>;
    } | null;

    const audioExtPattern =
      /\.(m4a|mp3|wav|webm|ogg|oga|opus|aac|flac|amr|3gp|3ga)$/i;
    const seenKeys = new Set<string>();
    const items: DriveBackedMeetingAudioItem[] = [];

    for (const file of json?.files || []) {
      const id = file.id?.trim();
      const name = file.name?.trim();
      if (!id || !name) continue;
      const mimeType = (file.mimeType || '').trim();
      const isAudio =
        mimeType.toLowerCase().startsWith('audio/') ||
        audioExtPattern.test(name);
      if (!isAudio) continue;
      const sizeNum = Number(file.size ?? 0);
      const sizeBytes = Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : undefined;
      const dedupeKey = `${name.toLowerCase()}::${sizeBytes ?? ''}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      items.push({
        fileName: name,
        driveFileId: id,
        fileUrl:
          file.webViewLink?.trim() ||
          `https://drive.google.com/file/d/${id}/view`,
        sizeBytes,
        mimeType: mimeType || undefined,
        modifiedTime: file.modifiedTime?.trim() || undefined,
      });
    }

    return items;
  }

  /**
   * Google Drive 파일을 영구 삭제 대신 휴지통(`trashed: true`)으로 안전하게 이동합니다. (30일 내 복구 가능)
   */
  async trashDriveFileById(driveFileId: string): Promise<boolean> {
    const cleanId = driveFileId.trim();
    if (!cleanId || cleanId.startsWith('localdoc') || cleanId.startsWith('demo')) {
      return false;
    }
    try {
      const accessToken = await requireGoogleAccessToken();
      const res = await googleAuthorizedFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          cleanId
        )}?${DRIVE_SUPPORTS_ALL_DRIVES_PARAM}`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
        }
      );
      return res.ok;
    } catch {
      return false;
    }
  }
}

export function createFileHubAdapter(): FileHubAdapter {
  const cfg = getSupabaseEnvConfig();
  if (cfg.isConfigured) {
    return new SupabaseDriveHubAdapter();
  }
  if (IS_PRODUCTION_EDITION) {
    return new GoogleDirectFileHubAdapter();
  }
  return new LocalDemoFileHubAdapter();
}
