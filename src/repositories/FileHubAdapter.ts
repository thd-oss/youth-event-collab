import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { DriveFileItem, DriveQuotaInfo } from '../types/domain';
import { classifyDriveFileCategory } from '../utils/fileFormatters';
import { createId } from '../utils/scheduleEngine';
import { getSupabaseEnvConfig } from './DataRepository';

const GOOGLE_FREE_QUOTA_BYTES = 15 * 1024 * 1024 * 1024; // 15 GB
const RESUMABLE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB (multiple of Google Drive 256 KiB requirement)

export interface UploadDriveFileParams {
  workspaceId: string;
  termId: string;
  termName: string;
  eventId: string;
  eventTitle: string;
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
  eventFolderUrl?: string;
  rootFolderUrl?: string;
}

export interface FileHubAdapter {
  readonly mode: 'google_drive' | 'local_demo';
  uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult>;
  downloadFile(fileItem: DriveFileItem): Promise<void>;
  openPreview(fileItem: DriveFileItem): Promise<void>;
  setPublicSharing(
    fileItem: DriveFileItem,
    isPublic: boolean
  ): Promise<{ isPublicShared: boolean; webViewLink: string; downloadLink: string }>;
  deleteFile(fileItem: DriveFileItem): Promise<void>;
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

    return {
      fileItem,
      eventFolderUrl: `https://drive.google.com/drive/folders/demo-${params.eventId}`,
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
  private client: SupabaseClient;

  constructor() {
    const cfg = getSupabaseEnvConfig();
    this.client = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }

  async uploadFile(params: UploadDriveFileParams): Promise<UploadDriveFileResult> {
    const mimeType = params.file.type || 'application/octet-stream';

    // Step 1: Request 1-time Resumable Upload Session URI from drive-hub Edge Function
    const { data: initData, error: initErr } = await this.client.functions.invoke(
      'drive-hub',
      {
        body: {
          action: 'init_upload',
          rootFolderName: params.rootFolderName,
          termName: params.termName,
          eventTitle: params.eventTitle,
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
    const { data: finData, error: finErr } = await this.client.functions.invoke(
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
      eventFolderUrl: initData.eventFolderUrl,
      rootFolderUrl: initData.rootFolderUrl,
    };
  }

  async downloadFile(fileItem: DriveFileItem): Promise<void> {
    if (fileItem.isPublicShared && fileItem.downloadLink) {
      window.open(fileItem.downloadLink, '_blank', 'noopener,noreferrer');
      return;
    }
    // 비공개 파일은 인증된 멤버 전용 프록시 다운로드
    const cfg = getSupabaseEnvConfig();
    const { data: sessionData } = await this.client.auth.getSession();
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
    const { data, error } = await this.client.functions.invoke('drive-hub', {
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
    const { data, error } = await this.client.functions.invoke('drive-hub', {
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
    const { data, error } = await this.client.functions.invoke('drive-hub', {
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
}

export function createFileHubAdapter(): FileHubAdapter {
  const cfg = getSupabaseEnvConfig();
  return cfg.isConfigured
    ? new SupabaseDriveHubAdapter()
    : new LocalDemoFileHubAdapter();
}
