import { MeetingNoteScope } from '../types/domain';

export type MeetingRecorderStatus =
  | 'idle'
  | 'recording'
  | 'paused'
  | 'interrupted';

export interface MeetingRecordingContext {
  scope: MeetingNoteScope;
  eventId?: string;
  eventTitle?: string;
  meetingDate: string;
  location: string;
}

export interface RecordedAudioPartSummary {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  createdAt: string;
}

export interface MeetingRecorderState {
  status: MeetingRecorderStatus;
  sessionId: string | null;
  context: MeetingRecordingContext | null;
  elapsedSec: number;
  currentPartElapsedSec: number;
  currentPartIndex: number;
  completedParts: RecordedAudioPartSummary[];
  audioLevel: number; // 0..1 실시간 마이크 입력 레벨
  mimeType: string;
  wakeLockActive: boolean;
  notice: string | null;
  error: string | null;
}

export interface RecoverableRecordingInfo {
  sessionId: string;
  context: MeetingRecordingContext | null;
  partCount: number;
  totalDurationSec: number;
  totalSizeBytes: number;
  updatedAt: string;
}

const RECORDER_DB_NAME = 'youth_meeting_recorder_backup_v1';
const RECORDER_DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_BLOBS = 'blobs';
const META_KEY_CURRENT = 'current_session';
const ACTIVE_CHUNKS_BLOB_KEY = 'active_part_chunks';
/** 5초마다 녹음 청크를 IndexedDB에 영속 백업 */
const CHUNK_TIMESLICE_MS = 5_000;
/** 장시간 회의 메모리 보호 및 다중 파트 분석을 위한 자동 분할 주기 (20분) */
const AUTO_SPLIT_PART_SECONDS = 20 * 60;
/** 회의 음성 녹음 최적 비트레이트 (64kbps ≈ 시간당 28MB, 20분 파트당 ~9.5MB) */
const RECORDING_AUDIO_BITRATE_BPS = 64_000;
/** 최대 자동 분할 파트 수 (서버 다중 파일 상한 10개와 일치) */
const MAX_RECORDED_PARTS = 10;
const LEVEL_SAMPLE_INTERVAL_MS = 120;

interface StoredRecorderMeta {
  sessionId: string;
  context: MeetingRecordingContext | null;
  mimeType: string;
  ext: string;
  partIndex: number;
  currentPartDurationSec: number;
  completedParts: RecordedAudioPartSummary[];
  updatedAt: string;
}

interface StoredActiveChunks {
  sessionId: string;
  partIndex: number;
  mimeType: string;
  ext: string;
  chunks: Blob[];
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

const MIME_CANDIDATES: Array<{ mime: string; ext: string }> = [
  { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
  { mime: 'audio/mp4', ext: 'm4a' },
  { mime: 'audio/webm;codecs=opus', ext: 'webm' },
  { mime: 'audio/webm', ext: 'webm' },
  { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
];

export function isInAppRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function selectBestRecordingFormat(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return { mimeType: 'audio/mp4', ext: 'm4a' };
  }
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mime)) {
        return {
          mimeType: candidate.mime.split(';')[0],
          ext: candidate.ext,
        };
      }
    } catch {
      // 다음 후보 확인
    }
  }
  return { mimeType: 'audio/webm', ext: 'webm' };
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function buildRecordedFileName(
  context: MeetingRecordingContext | null,
  partIndex: number,
  ext: string
): string {
  const datePart = context?.meetingDate || new Date().toISOString().slice(0, 10);
  const scopePart =
    context?.scope === 'EVENT_TF' && context.eventTitle
      ? context.eventTitle.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 20)
      : '월례회';
  return `${datePart}_${scopePart}_녹음_파트${partIndex}.${ext}`;
}

function openRecorderDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(RECORDER_DB_NAME, RECORDER_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Recorder DB open failed'));
  });
}

async function idbPutValue(
  storeName: string,
  key: string,
  value: unknown
): Promise<void> {
  try {
    const db = await openRecorderDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // 스토리지 권한 제한 시 인메모리 녹음은 계속 유지
  }
}

async function idbGetValue<T>(
  storeName: string,
  key: string
): Promise<T | null> {
  try {
    const db = await openRecorderDb();
    const result = await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

async function idbClearAllBackup(): Promise<void> {
  try {
    const db = await openRecorderDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_BLOBS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore cleanup errors
  }
}

export async function inspectRecoverableRecording(): Promise<RecoverableRecordingInfo | null> {
  const meta = await idbGetValue<StoredRecorderMeta>(
    STORE_META,
    META_KEY_CURRENT
  );
  if (!meta) return null;

  const active = await idbGetValue<StoredActiveChunks>(
    STORE_BLOBS,
    ACTIVE_CHUNKS_BLOB_KEY
  );
  const activeBytes =
    active && active.sessionId === meta.sessionId
      ? active.chunks.reduce((sum, b) => sum + b.size, 0)
      : 0;
  const completedBytes = meta.completedParts.reduce(
    (sum, p) => sum + p.sizeBytes,
    0
  );
  const completedSec = meta.completedParts.reduce(
    (sum, p) => sum + p.durationSec,
    0
  );
  const hasActivePart = activeBytes > 0;
  const partCount = meta.completedParts.length + (hasActivePart ? 1 : 0);

  if (partCount === 0 || activeBytes + completedBytes === 0) {
    return null;
  }

  return {
    sessionId: meta.sessionId,
    context: meta.context,
    partCount,
    totalDurationSec: completedSec + (hasActivePart ? meta.currentPartDurationSec : 0),
    totalSizeBytes: completedBytes + activeBytes,
    updatedAt: meta.updatedAt,
  };
}

export async function recoverBackedUpRecordingFiles(): Promise<{
  files: File[];
  context: MeetingRecordingContext | null;
}> {
  const meta = await idbGetValue<StoredRecorderMeta>(
    STORE_META,
    META_KEY_CURRENT
  );
  if (!meta) return { files: [], context: null };

  const files: File[] = [];

  for (const part of meta.completedParts) {
    const blob = await idbGetValue<Blob>(STORE_BLOBS, `part:${part.id}`);
    if (blob && blob.size > 0) {
      files.push(
        new File([blob], part.fileName, {
          type: part.mimeType || meta.mimeType,
          lastModified: Date.parse(part.createdAt) || Date.now(),
        })
      );
    }
  }

  const active = await idbGetValue<StoredActiveChunks>(
    STORE_BLOBS,
    ACTIVE_CHUNKS_BLOB_KEY
  );
  if (
    active &&
    active.sessionId === meta.sessionId &&
    active.chunks.length > 0
  ) {
    const mergedBlob = new Blob(active.chunks, {
      type: active.mimeType || meta.mimeType,
    });
    if (mergedBlob.size > 0) {
      const fileName = buildRecordedFileName(
        meta.context,
        active.partIndex || meta.completedParts.length + 1,
        active.ext || meta.ext
      );
      files.push(
        new File([mergedBlob], fileName, {
          type: active.mimeType || meta.mimeType,
          lastModified: Date.now(),
        })
      );
    }
  }

  return { files, context: meta.context };
}

export async function clearRecordingBackup(): Promise<void> {
  await idbClearAllBackup();
}

const INITIAL_STATE: MeetingRecorderState = {
  status: 'idle',
  sessionId: null,
  context: null,
  elapsedSec: 0,
  currentPartElapsedSec: 0,
  currentPartIndex: 1,
  completedParts: [],
  audioLevel: 0,
  mimeType: 'audio/mp4',
  wakeLockActive: false,
  notice: null,
  error: null,
};

type RecorderListener = (state: MeetingRecorderState) => void;

/**
 * 앱 최상위 수명주기로 동작하는 전역 회의 녹음 컨트롤러.
 * 모달을 닫거나 다른 탭(예산·일정·회계)으로 이동해도 녹음이 끊기지 않으며,
 * 5초 주기 IndexedDB 자동 백업 + 20분 자동 파트 분할 + Wake Lock + 탭 닫기 경고를 통합 관리합니다.
 */
export const MEETING_RECORDING_READY_EVENT =
  'deungju-meeting-recording-ready';

export interface PendingRecordedDelivery {
  id: string;
  files: File[];
  context: MeetingRecordingContext | null;
}

export function downloadAudioFileLocally(file: File): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

class MeetingAudioRecorderController {
  private state: MeetingRecorderState = { ...INITIAL_STATE };
  private listeners = new Set<RecorderListener>();
  private pendingDelivery: PendingRecordedDelivery | null = null;
  private isModalRecorderVisible = false;

  private mediaStream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelDataArray: Uint8Array | null = null;

  private activeChunks: Blob[] = [];
  private finalizedFiles: File[] = [];
  private currentFormat = { mimeType: 'audio/mp4', ext: 'm4a' };

  private tickTimerId: number | null = null;
  private levelTimerId: number | null = null;
  private wakeLockSentinel: WakeLockSentinelLike | null = null;
  private isSplittingPart = false;
  private isFinishing = false;

  private handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this.state.status === 'recording' || this.state.status === 'paused') {
      e.preventDefault();
      e.returnValue = '녹음이 진행 중입니다. 창을 닫으면 녹음이 중단됩니다.';
    }
  };

  private handleVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (
      document.visibilityState === 'visible' &&
      this.state.status === 'recording'
    ) {
      void this.acquireWakeLock();
    }
  };

  getState(): MeetingRecorderState {
    return this.state;
  }

  setModalRecorderVisible(visible: boolean): void {
    this.isModalRecorderVisible = visible;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  getModalRecorderVisible(): boolean {
    return this.isModalRecorderVisible;
  }

  peekPendingDelivery(): PendingRecordedDelivery | null {
    return this.pendingDelivery;
  }

  queueDeliveryForAiModal(
    files: File[],
    context: MeetingRecordingContext | null
  ): PendingRecordedDelivery {
    const delivery: PendingRecordedDelivery = {
      id: `deliv_${Date.now()}`,
      files,
      context,
    };
    this.pendingDelivery = delivery;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<PendingRecordedDelivery>(
          MEETING_RECORDING_READY_EVENT,
          { detail: delivery }
        )
      );
    }
    return delivery;
  }

  consumePendingDelivery(deliveryId?: string): PendingRecordedDelivery | null {
    if (!this.pendingDelivery) return null;
    if (deliveryId && this.pendingDelivery.id !== deliveryId) return null;
    const item = this.pendingDelivery;
    this.pendingDelivery = null;
    return item;
  }

  subscribe(listener: RecorderListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<MeetingRecorderState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private attachGlobalGuards(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private detachGlobalGuards(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private async acquireWakeLock(): Promise<void> {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!nav.wakeLock) return;
      if (this.wakeLockSentinel && !this.wakeLockSentinel.released) return;
      this.wakeLockSentinel = await nav.wakeLock.request('screen');
      this.emit({ wakeLockActive: true });
    } catch {
      this.emit({ wakeLockActive: false });
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (!this.wakeLockSentinel) return;
    try {
      await this.wakeLockSentinel.release();
    } catch {
      // ignore release failure
    } finally {
      this.wakeLockSentinel = null;
      this.emit({ wakeLockActive: false });
    }
  }

  private setupLevelMeter(stream: MediaStream): void {
    this.teardownLevelMeter();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      this.audioContext = ctx;
      this.analyser = analyser;
      this.levelDataArray = new Uint8Array(analyser.frequencyBinCount);

      this.levelTimerId = window.setInterval(() => {
        if (
          this.state.status !== 'recording' ||
          !this.analyser ||
          !this.levelDataArray
        ) {
          if (this.state.audioLevel !== 0) {
            this.emit({ audioLevel: 0 });
          }
          return;
        }
        this.analyser.getByteTimeDomainData(this.levelDataArray);
        let sumSq = 0;
        for (let i = 0; i < this.levelDataArray.length; i++) {
          const normalized = (this.levelDataArray[i] - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / this.levelDataArray.length);
        const scaled = Math.min(1, Number((rms * 4.5).toFixed(2)));
        this.emit({ audioLevel: scaled });
      }, LEVEL_SAMPLE_INTERVAL_MS);
    } catch {
      // 레벨 미터 실패 시 녹음은 정상 진행
    }
  }

  private teardownLevelMeter(): void {
    if (this.levelTimerId !== null) {
      window.clearInterval(this.levelTimerId);
      this.levelTimerId = null;
    }
    this.analyser = null;
    this.levelDataArray = null;
    if (this.audioContext) {
      void this.audioContext.close().catch(() => undefined);
      this.audioContext = null;
    }
  }

  private stopTimers(): void {
    if (this.tickTimerId !== null) {
      window.clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
  }

  private releaseStream(): void {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.mediaStream = null;
    }
  }

  private async persistBackupMeta(): Promise<void> {
    if (!this.state.sessionId) return;
    const meta: StoredRecorderMeta = {
      sessionId: this.state.sessionId,
      context: this.state.context,
      mimeType: this.currentFormat.mimeType,
      ext: this.currentFormat.ext,
      partIndex: this.state.currentPartIndex,
      currentPartDurationSec: this.state.currentPartElapsedSec,
      completedParts: this.state.completedParts,
      updatedAt: new Date().toISOString(),
    };
    await idbPutValue(STORE_META, META_KEY_CURRENT, meta);
  }

  private async persistActiveChunks(): Promise<void> {
    if (!this.state.sessionId) return;
    const payload: StoredActiveChunks = {
      sessionId: this.state.sessionId,
      partIndex: this.state.currentPartIndex,
      mimeType: this.currentFormat.mimeType,
      ext: this.currentFormat.ext,
      chunks: [...this.activeChunks],
    };
    await idbPutValue(STORE_BLOBS, ACTIVE_CHUNKS_BLOB_KEY, payload);
    await this.persistBackupMeta();
  }

  private async finalizeActiveChunksIntoPart(): Promise<File | null> {
    if (this.activeChunks.length === 0) return null;
    const mergedBlob = new Blob(this.activeChunks, {
      type: this.currentFormat.mimeType,
    });
    this.activeChunks = [];
    if (mergedBlob.size === 0) return null;

    const partIndex = this.state.currentPartIndex;
    const fileName = buildRecordedFileName(
      this.state.context,
      partIndex,
      this.currentFormat.ext
    );
    const file = new File([mergedBlob], fileName, {
      type: this.currentFormat.mimeType,
      lastModified: Date.now(),
    });
    const partId = `${this.state.sessionId || 'rec'}_p${partIndex}_${Date.now()}`;
    const summary: RecordedAudioPartSummary = {
      id: partId,
      fileName,
      mimeType: this.currentFormat.mimeType,
      sizeBytes: file.size,
      durationSec: Math.max(1, this.state.currentPartElapsedSec),
      createdAt: new Date().toISOString(),
    };

    this.finalizedFiles.push(file);
    await idbPutValue(STORE_BLOBS, `part:${partId}`, mergedBlob);

    const nextCompleted = [...this.state.completedParts, summary];
    this.emit({
      completedParts: nextCompleted,
      currentPartIndex: partIndex + 1,
      currentPartElapsedSec: 0,
    });

    await idbPutValue(STORE_BLOBS, ACTIVE_CHUNKS_BLOB_KEY, {
      sessionId: this.state.sessionId || '',
      partIndex: partIndex + 1,
      mimeType: this.currentFormat.mimeType,
      ext: this.currentFormat.ext,
      chunks: [],
    } satisfies StoredActiveChunks);
    await this.persistBackupMeta();

    return file;
  }

  private startMediaRecorderOnCurrentStream(): void {
    if (!this.mediaStream) return;
    this.activeChunks = [];

    const options: MediaRecorderOptions = {
      audioBitsPerSecond: RECORDING_AUDIO_BITRATE_BPS,
    };
    if (
      this.currentFormat.mimeType &&
      MediaRecorder.isTypeSupported?.(this.currentFormat.mimeType)
    ) {
      options.mimeType = this.currentFormat.mimeType;
    }

    const mr = new MediaRecorder(this.mediaStream, options);
    this.recorder = mr;

    mr.ondataavailable = (evt: BlobEvent) => {
      if (evt.data && evt.data.size > 0) {
        this.activeChunks.push(evt.data);
        void this.persistActiveChunks();
      }
    };

    mr.onerror = () => {
      if (!this.isFinishing && !this.isSplittingPart) {
        void this.handleUnexpectedInterruption(
          '마이크 녹음이 예기치 않게 중단되었습니다. 직전까지의 녹음본이 안전하게 저장되었습니다.'
        );
      }
    };

    mr.start(CHUNK_TIMESLICE_MS);
  }

  private stopCurrentMediaRecorderSafely(): Promise<void> {
    const mr = this.recorder;
    this.recorder = null;
    if (!mr || mr.state === 'inactive') {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const done = () => resolve();
      mr.addEventListener('stop', done, { once: true });
      try {
        mr.stop();
      } catch {
        resolve();
      }
    });
  }

  private async rotatePartSeamlessly(): Promise<void> {
    if (this.isSplittingPart || this.isFinishing) return;
    if (this.state.completedParts.length >= MAX_RECORDED_PARTS - 1) {
      await this.handleUnexpectedInterruption(
        `최대 녹음 파트(${MAX_RECORDED_PARTS}개)에 도달해 자동 종료되었습니다. 완료를 눌러 회의록을 생성하세요.`
      );
      return;
    }

    this.isSplittingPart = true;
    try {
      await this.stopCurrentMediaRecorderSafely();
      await this.finalizeActiveChunksIntoPart();
      if (this.state.status === 'recording' && this.mediaStream) {
        this.startMediaRecorderOnCurrentStream();
      }
    } finally {
      this.isSplittingPart = false;
    }
  }

  private async handleUnexpectedInterruption(noticeMessage: string): Promise<void> {
    this.stopTimers();
    this.teardownLevelMeter();
    await this.stopCurrentMediaRecorderSafely();
    await this.finalizeActiveChunksIntoPart();
    this.releaseStream();
    await this.releaseWakeLock();
    this.detachGlobalGuards();

    this.emit({
      status: 'interrupted',
      audioLevel: 0,
      notice: noticeMessage,
    });
  }

  /**
   * 새 회의 녹음 세션 시작 (또는 중단된 세션에서 다음 파트로 이어서 녹음).
   */
  async start(
    context: MeetingRecordingContext,
    options?: { continueExistingSession?: boolean }
  ): Promise<boolean> {
    if (!isInAppRecordingSupported()) {
      this.emit({
        error: '이 브라우저는 직접 녹음을 지원하지 않습니다. 파일 선택으로 올려주세요.',
      });
      return false;
    }

    if (this.state.status === 'recording') {
      return true;
    }

    const continuing = Boolean(
      options?.continueExistingSession &&
        this.state.status === 'interrupted' &&
        this.state.sessionId
    );

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      this.currentFormat = selectBestRecordingFormat();
      this.mediaStream = stream;

      for (const track of stream.getAudioTracks()) {
        track.onended = () => {
          if (
            !this.isFinishing &&
            !this.isSplittingPart &&
            (this.state.status === 'recording' || this.state.status === 'paused')
          ) {
            void this.handleUnexpectedInterruption(
              '화면 잠금·통화 또는 마이크 해제로 녹음이 중단되었습니다. 직전까지의 녹음본이 저장되어 이어 녹음하거나 바로 생성할 수 있습니다.'
            );
          }
        };
      }

      if (!continuing) {
        await idbClearAllBackup();
        this.finalizedFiles = [];
        this.emit({
          status: 'recording',
          sessionId: `rec_${Date.now()}`,
          context,
          elapsedSec: 0,
          currentPartElapsedSec: 0,
          currentPartIndex: 1,
          completedParts: [],
          audioLevel: 0,
          mimeType: this.currentFormat.mimeType,
          notice: null,
          error: null,
        });
      } else {
        this.emit({
          status: 'recording',
          context: this.state.context || context,
          currentPartElapsedSec: 0,
          mimeType: this.currentFormat.mimeType,
          notice: null,
          error: null,
        });
      }

      this.attachGlobalGuards();
      await this.acquireWakeLock();
      this.setupLevelMeter(stream);
      this.startMediaRecorderOnCurrentStream();

      this.stopTimers();
      this.tickTimerId = window.setInterval(() => {
        if (this.state.status !== 'recording') return;
        const nextTotal = this.state.elapsedSec + 1;
        const nextPart = this.state.currentPartElapsedSec + 1;
        this.emit({
          elapsedSec: nextTotal,
          currentPartElapsedSec: nextPart,
        });
        if (nextPart >= AUTO_SPLIT_PART_SECONDS) {
          void this.rotatePartSeamlessly();
        }
      }, 1000);

      await this.persistBackupMeta();
      return true;
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? '마이크 접근 권한이 거부되었습니다. 브라우저 설정에서 마이크 권한을 허용해 주세요.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? '연결된 마이크를 찾을 수 없습니다.'
            : '마이크를 시작하지 못했습니다. 기기 권한을 확인해 주세요.';
      this.emit({ error: msg });
      return false;
    }
  }

  pause(): void {
    if (this.state.status !== 'recording') return;
    if (this.recorder && this.recorder.state === 'recording') {
      try {
        this.recorder.pause();
      } catch {
        // pause 미지원 환경은 무시
      }
    }
    this.emit({ status: 'paused', audioLevel: 0 });
  }

  resume(): void {
    if (this.state.status !== 'paused') return;
    if (this.recorder && this.recorder.state === 'paused') {
      try {
        this.recorder.resume();
      } catch {
        // ignore
      }
    }
    this.emit({ status: 'recording' });
    void this.acquireWakeLock();
  }

  /**
   * 녹음을 종료하고 모든 파트 File[]을 반환합니다. (IndexedDB 백업도 정리)
   */
  async finish(): Promise<{
    files: File[];
    context: MeetingRecordingContext | null;
  }> {
    this.isFinishing = true;
    const savedContext = this.state.context;
    try {
      this.stopTimers();
      this.teardownLevelMeter();
      await this.stopCurrentMediaRecorderSafely();
      await this.finalizeActiveChunksIntoPart();
      this.releaseStream();
      await this.releaseWakeLock();
      this.detachGlobalGuards();

      const files = [...this.finalizedFiles];
      this.finalizedFiles = [];
      this.activeChunks = [];
      await idbClearAllBackup();
      this.emit({ ...INITIAL_STATE });
      return { files, context: savedContext };
    } finally {
      this.isFinishing = false;
    }
  }

  /**
   * 진행 중인 녹음과 백업을 모두 취소하고 초기화합니다.
   */
  async cancel(): Promise<void> {
    this.isFinishing = true;
    try {
      this.stopTimers();
      this.teardownLevelMeter();
      await this.stopCurrentMediaRecorderSafely();
      this.releaseStream();
      await this.releaseWakeLock();
      this.detachGlobalGuards();

      this.finalizedFiles = [];
      this.activeChunks = [];
      await idbClearAllBackup();
      this.emit({ ...INITIAL_STATE });
    } finally {
      this.isFinishing = false;
    }
  }
}

export const meetingRecorderController = new MeetingAudioRecorderController();
