export type BackLayerPriority = 'popover' | 'modal' | 'inline';

export interface BackDismissableEntry {
  id: string;
  priority: BackLayerPriority;
  isDirty?: () => boolean;
  onDismiss: () => void;
}

export interface AppRouteSnapshot {
  appMode: 'collab' | 'finance';
  activeTab: string;
  eventsSubTab: string;
  isEventWorkspaceOpen: boolean;
  selectedEventId: string | null;
  workspaceSubTab: string;
  departmentSubTab: string;
  adminSubTab: string;
  financeView: string;
}

export interface RecordRouteOptions {
  replace?: boolean;
}

export interface BackNavigationInstallOptions {
  onRestoreRoute: (route: AppRouteSnapshot) => void;
  onToast: (message: string) => void;
}

export interface HistoryLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  back(): void;
  go(delta?: number): void;
}

export interface BackNavigationControllerDeps {
  history?: HistoryLike;
  addEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => void;
  removeEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ) => void;
  getUrl?: () => string;
  now?: () => number;
  scheduleMicrotask?: (cb: () => void) => void;
}

type YecHistoryKind = 'root-base' | 'route' | 'layer' | 'dirty-guard';

interface YecHistoryPayload {
  session: string;
  idx: number;
  kind: YecHistoryKind;
  route?: AppRouteSnapshot;
  layerId?: string;
}

interface RegisteredLayerState {
  entry: BackDismissableEntry;
  seq: number;
  layerIdx: number;
  dirtyGuardIdx: number | null;
  dismissedByPopState: boolean;
}

interface PendingReplacementSlot {
  layerIdx: number;
  dirtyGuardIdx: number | null;
}

export const DOUBLE_BACK_WINDOW_MS = 2500;
const NAV_STATE_KEY = '__yecNavV2';

function createSessionId(): string {
  return `yec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function readHistoryPayload(
  state: unknown,
  expectedSession: string
): YecHistoryPayload | null {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    return null;
  }
  const raw = (state as Record<string, unknown>)[NAV_STATE_KEY];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  if (rec.session !== expectedSession) return null;
  if (typeof rec.idx !== 'number' || !Number.isFinite(rec.idx)) return null;
  const kind = rec.kind;
  if (
    kind !== 'root-base' &&
    kind !== 'route' &&
    kind !== 'layer' &&
    kind !== 'dirty-guard'
  ) {
    return null;
  }
  return {
    session: expectedSession,
    idx: rec.idx,
    kind,
    ...(rec.route && typeof rec.route === 'object'
      ? { route: rec.route as AppRouteSnapshot }
      : {}),
    ...(typeof rec.layerId === 'string' ? { layerId: rec.layerId } : {}),
  };
}

function mergeHistoryState(
  existingState: unknown,
  payload: YecHistoryPayload
): Record<string, unknown> {
  if (
    existingState !== null &&
    typeof existingState === 'object' &&
    !Array.isArray(existingState)
  ) {
    return {
      ...(existingState as Record<string, unknown>),
      [NAV_STATE_KEY]: payload,
    };
  }
  return { [NAV_STATE_KEY]: payload };
}

function serializeRouteSnapshot(route: AppRouteSnapshot): string {
  return JSON.stringify([
    route.appMode,
    route.activeTab,
    route.eventsSubTab,
    route.isEventWorkspaceOpen,
    route.selectedEventId ?? '',
    route.workspaceSubTab,
    route.departmentSubTab,
    route.adminSubTab,
    route.financeView,
  ]);
}

function defaultGetUrl(): string {
  if (typeof window === 'undefined') return '/';
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function defaultScheduleMicrotask(cb: () => void): void {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(cb);
  } else {
    Promise.resolve().then(cb);
  }
}

/**
 * Indexed Real History Stack 기반 뒤로가기 조정자.
 * - popstate 콜백 내부에서 pushState를 절대 호출하지 않아 Chromium/WebKit의
 *   History Manipulation Intervention(연속 뒤로가기 시 앱 종료)을 원천 차단한다.
 * - 모든 히스토리 엔트리는 실제 사용자 제스처(터치·탭·입력) 시점에 pushState로 쌓인다.
 */
export class BackNavigationController {
  private readonly history: HistoryLike | null;
  private readonly addEventListenerFn: BackNavigationControllerDeps['addEventListener'] | null;
  private readonly removeEventListenerFn: BackNavigationControllerDeps['removeEventListener'] | null;
  private readonly getUrl: () => string;
  private readonly now: () => number;
  private readonly scheduleMicrotask: (cb: () => void) => void;

  private sessionId = '';
  private currentIdx = 0;
  private currentRoute: AppRouteSnapshot | null = null;
  private currentRouteKey: string | null = null;
  private isRestoringRoute = false;

  private readonly layers = new Map<string, RegisteredLayerState>();
  private nextSeq = 0;
  private pendingReplacementSlot: PendingReplacementSlot | null = null;
  private pendingSilentTargetIdx: number | null = null;
  private lastFallbackDirtyWarn: { id: string; at: number } | null = null;

  private onRestoreRoute: ((route: AppRouteSnapshot) => void) | null = null;
  private onToast: ((message: string) => void) | null = null;
  private activeCleanup: (() => void) | null = null;

  constructor(deps: BackNavigationControllerDeps = {}) {
    const hasWindow = typeof window !== 'undefined';
    this.history = deps.history ?? (hasWindow ? window.history : null);
    this.addEventListenerFn =
      deps.addEventListener ??
      (hasWindow ? window.addEventListener.bind(window) : null);
    this.removeEventListenerFn =
      deps.removeEventListener ??
      (hasWindow ? window.removeEventListener.bind(window) : null);
    this.getUrl = deps.getUrl ?? defaultGetUrl;
    this.now = deps.now ?? (() => Date.now());
    this.scheduleMicrotask = deps.scheduleMicrotask ?? defaultScheduleMicrotask;
  }

  install(options: BackNavigationInstallOptions): () => void {
    if (this.activeCleanup) {
      this.activeCleanup();
      this.activeCleanup = null;
    }

    this.sessionId = createSessionId();
    this.currentIdx = 0;
    this.pendingReplacementSlot = null;
    this.pendingSilentTargetIdx = null;
    this.isRestoringRoute = false;
    this.lastFallbackDirtyWarn = null;
    this.onRestoreRoute = options.onRestoreRoute;
    this.onToast = options.onToast;

    if (this.history) {
      try {
        this.history.replaceState(
          mergeHistoryState(this.history.state, {
            session: this.sessionId,
            idx: 0,
            kind: 'root-base',
            ...(this.currentRoute ? { route: { ...this.currentRoute } } : {}),
          }),
          '',
          this.getUrl()
        );
      } catch {
        // Ignore History API restrictions in sandboxed iframes
      }
    }

    const onPopState: EventListener = (event) => {
      const popEvent = event as PopStateEvent;
      this.handlePopState(popEvent?.state);
    };

    const onPointerDown: EventListener = () => {
      this.ensureRootArmed();
    };

    this.addEventListenerFn?.('popstate', onPopState);
    this.addEventListenerFn?.('pointerdown', onPointerDown, {
      passive: true,
    });

    const cleanup = () => {
      this.removeEventListenerFn?.('popstate', onPopState);
      this.removeEventListenerFn?.('pointerdown', onPointerDown);
      if (this.onRestoreRoute === options.onRestoreRoute) {
        this.onRestoreRoute = null;
      }
      if (this.onToast === options.onToast) {
        this.onToast = null;
      }
      if (this.activeCleanup === cleanup) {
        this.activeCleanup = null;
      }
    };

    this.activeCleanup = cleanup;
    return cleanup;
  }

  /**
   * 실제 사용자 터치/클릭 시점에 idx:0(root-base) 위에 idx:1(현재 루트 라우트)을 1회 확보한다.
   * popstate 내부에서는 절대 호출하지 않는다.
   */
  private ensureRootArmed(): void {
    if (!this.history || !this.sessionId) return;
    if (this.currentIdx !== 0 || !this.currentRoute) return;
    const nextIdx = 1;
    try {
      this.history.pushState(
        mergeHistoryState(this.history.state, {
          session: this.sessionId,
          idx: nextIdx,
          kind: 'route',
          route: { ...this.currentRoute },
        }),
        '',
        this.getUrl()
      );
      this.currentIdx = nextIdx;
    } catch {
      // Ignore History API restrictions
    }
  }

  recordRoute(route: AppRouteSnapshot, options?: RecordRouteOptions): void {
    const key = serializeRouteSnapshot(route);

    if (this.isRestoringRoute) {
      this.isRestoringRoute = false;
      if (this.currentRouteKey === key) {
        return;
      }
    }

    if (this.currentRoute === null) {
      this.currentRoute = { ...route };
      this.currentRouteKey = key;
      if (this.history && this.sessionId && this.currentIdx === 0) {
        try {
          this.history.replaceState(
            mergeHistoryState(this.history.state, {
              session: this.sessionId,
              idx: 0,
              kind: 'root-base',
              route: { ...route },
            }),
            '',
            this.getUrl()
          );
        } catch {
          // Ignore History API restrictions
        }
      }
      return;
    }

    if (this.currentRouteKey === key) {
      return;
    }

    if (options?.replace) {
      this.currentRoute = { ...route };
      this.currentRouteKey = key;
      if (this.history && this.sessionId) {
        const currentPayload = readHistoryPayload(
          this.history.state,
          this.sessionId
        );
        if (
          currentPayload &&
          (currentPayload.kind === 'root-base' ||
            currentPayload.kind === 'route')
        ) {
          try {
            this.history.replaceState(
              mergeHistoryState(this.history.state, {
                session: this.sessionId,
                idx: currentPayload.idx,
                kind: currentPayload.kind,
                route: { ...route },
              }),
              '',
              this.getUrl()
            );
          } catch {
            // Ignore History API restrictions
          }
        }
      }
      return;
    }

    if (this.currentIdx === 0) {
      this.ensureRootArmed();
    }

    const nextIdx = this.currentIdx + 1;
    this.currentRoute = { ...route };
    this.currentRouteKey = key;
    if (this.history && this.sessionId) {
      try {
        this.history.pushState(
          mergeHistoryState(this.history.state, {
            session: this.sessionId,
            idx: nextIdx,
            kind: 'route',
            route: { ...route },
          }),
          '',
          this.getUrl()
        );
        this.currentIdx = nextIdx;
      } catch {
        // Ignore History API restrictions
      }
    } else {
      this.currentIdx = nextIdx;
    }
  }

  registerLayer(entry: BackDismissableEntry): () => void {
    if (this.currentIdx === 0 && this.currentRoute) {
      this.ensureRootArmed();
    }

    let assignedIdx: number;
    if (this.pendingReplacementSlot !== null) {
      const slot = this.pendingReplacementSlot;
      this.pendingReplacementSlot = null;
      const reuseIdx = slot.dirtyGuardIdx ?? slot.layerIdx;
      assignedIdx = reuseIdx;
      if (this.history && this.sessionId) {
        try {
          this.history.replaceState(
            mergeHistoryState(this.history.state, {
              session: this.sessionId,
              idx: reuseIdx,
              kind: 'layer',
              layerId: entry.id,
            }),
            '',
            this.getUrl()
          );
          this.currentIdx = reuseIdx;
        } catch {
          // Ignore History API restrictions
        }
      } else {
        this.currentIdx = reuseIdx;
      }
    } else {
      assignedIdx = this.currentIdx + 1;
      if (this.history && this.sessionId) {
        try {
          this.history.pushState(
            mergeHistoryState(this.history.state, {
              session: this.sessionId,
              idx: assignedIdx,
              kind: 'layer',
              layerId: entry.id,
            }),
            '',
            this.getUrl()
          );
          this.currentIdx = assignedIdx;
        } catch {
          // Ignore History API restrictions
        }
      } else {
        this.currentIdx = assignedIdx;
      }
    }

    const seq = ++this.nextSeq;
    const state: RegisteredLayerState = {
      entry,
      seq,
      layerIdx: assignedIdx,
      dirtyGuardIdx: null,
      dismissedByPopState: false,
    };
    this.layers.set(entry.id, state);

    if (entry.isDirty?.()) {
      this.markLayerDirty(entry.id, true);
    }

    return () => {
      const current = this.layers.get(entry.id);
      if (!current || current.seq !== seq) return;
      this.layers.delete(entry.id);
      if (this.lastFallbackDirtyWarn?.id === entry.id) {
        this.lastFallbackDirtyWarn = null;
      }
      if (current.dismissedByPopState) {
        return;
      }

      const topIdxOfLayer = current.dirtyGuardIdx ?? current.layerIdx;
      if (this.currentIdx !== topIdxOfLayer) {
        return;
      }

      const slot: PendingReplacementSlot = {
        layerIdx: current.layerIdx,
        dirtyGuardIdx: current.dirtyGuardIdx,
      };
      this.pendingReplacementSlot = slot;

      this.scheduleMicrotask(() => {
        if (this.pendingReplacementSlot !== slot) {
          return;
        }
        this.pendingReplacementSlot = null;
        const expectedTop = slot.dirtyGuardIdx ?? slot.layerIdx;
        if (this.currentIdx !== expectedTop) {
          return;
        }
        const targetIdx = Math.max(0, slot.layerIdx - 1);
        const delta = this.currentIdx - targetIdx;
        if (delta > 0 && this.history) {
          this.pendingSilentTargetIdx = targetIdx;
          this.history.go(-delta);
        }
      });
    };
  }

  markLayerDirty(id: string, dirty: boolean): void {
    if (!dirty) return;
    const reg = this.layers.get(id);
    if (!reg || reg.dirtyGuardIdx !== null) return;
    if (this.currentIdx !== reg.layerIdx) return;

    const nextIdx = this.currentIdx + 1;
    if (this.history && this.sessionId) {
      try {
        this.history.pushState(
          mergeHistoryState(this.history.state, {
            session: this.sessionId,
            idx: nextIdx,
            kind: 'dirty-guard',
            layerId: id,
          }),
          '',
          this.getUrl()
        );
        reg.dirtyGuardIdx = nextIdx;
        this.currentIdx = nextIdx;
      } catch {
        // Ignore History API restrictions
      }
    } else {
      reg.dirtyGuardIdx = nextIdx;
      this.currentIdx = nextIdx;
    }
  }

  requestLayerDismiss(id: string): boolean {
    const reg = this.layers.get(id);
    if (!reg) return false;

    const isDirty = Boolean(reg.entry.isDirty?.());

    if (reg.dirtyGuardIdx !== null && this.currentIdx === reg.dirtyGuardIdx) {
      if (isDirty) {
        this.history?.back();
        return false;
      }
      reg.entry.onDismiss();
      return true;
    }

    if (reg.dirtyGuardIdx === null && isDirty) {
      const now = this.now();
      if (
        !(
          this.lastFallbackDirtyWarn !== null &&
          this.lastFallbackDirtyWarn.id === id &&
          now - this.lastFallbackDirtyWarn.at <= DOUBLE_BACK_WINDOW_MS
        )
      ) {
        this.lastFallbackDirtyWarn = { id, at: now };
        this.onToast?.('한 번 더 뒤로가면 작성 중인 내용이 취소됩니다.');
        return false;
      }
      this.lastFallbackDirtyWarn = null;
    }

    reg.entry.onDismiss();
    return true;
  }

  tryDismissEntry(id: string): boolean {
    return this.requestLayerDismiss(id);
  }

  handlePopState(eventState?: unknown): void {
    const payload = readHistoryPayload(eventState, this.sessionId);
    if (!payload) return;

    const prevIdx = this.currentIdx;
    const nextIdx = payload.idx;
    this.currentIdx = nextIdx;

    if (this.pendingSilentTargetIdx !== null) {
      const target = this.pendingSilentTargetIdx;
      this.pendingSilentTargetIdx = null;
      if (nextIdx === target) {
        return;
      }
    }

    // Case A: 뒤로가기 (nextIdx < prevIdx)
    if (nextIdx < prevIdx) {
      // 1) dirty-guard -> layer 1칸 내려온 경우: 경고 토스트 후 모달 유지
      if (payload.kind === 'layer' && payload.layerId) {
        const reg = this.layers.get(payload.layerId);
        if (reg && reg.dirtyGuardIdx !== null && prevIdx >= reg.dirtyGuardIdx) {
          reg.dirtyGuardIdx = null;
          if (reg.entry.isDirty?.()) {
            this.onToast?.('한 번 더 뒤로가면 작성 중인 내용이 취소됩니다.');
            return;
          }
          // 사용자가 입력 후 다시 지워 clean 상태면 모달과 layer 슬롯을 함께 닫는다
          reg.dismissedByPopState = true;
          reg.entry.onDismiss();
          const targetIdx = Math.max(0, reg.layerIdx - 1);
          const delta = nextIdx - targetIdx;
          if (delta > 0 && this.history) {
            this.pendingSilentTargetIdx = targetIdx;
            this.history.go(-delta);
          }
          return;
        }
        // 같은 틱 레이어 교체로 남겨진 비활성 layer 슬롯이면 조용히 한 칸 더 뒤로 통과
        if (!reg && this.history) {
          this.history.back();
          return;
        }
      }

      // 2) 열려 있던 레이어 중 nextIdx보다 위에 있던 레이어들 닫기 (LIFO)
      const layersToDismiss = Array.from(this.layers.values())
        .filter((reg) => reg.layerIdx > nextIdx)
        .sort((a, b) => b.layerIdx - a.layerIdx || b.seq - a.seq);

      if (layersToDismiss.length > 0) {
        for (const reg of layersToDismiss) {
          reg.dismissedByPopState = true;
          reg.dirtyGuardIdx = null;
          reg.entry.onDismiss();
        }
        if (
          (payload.kind === 'route' || payload.kind === 'root-base') &&
          payload.route
        ) {
          const routeKey = serializeRouteSnapshot(payload.route);
          if (routeKey !== this.currentRouteKey) {
            this.isRestoringRoute = true;
            this.currentRoute = { ...payload.route };
            this.currentRouteKey = routeKey;
            this.onRestoreRoute?.({ ...payload.route });
          }
        }
        return;
      }

      // 3) 일반 라우트 복원
      if (payload.kind === 'route' && payload.route) {
        const nextKey = serializeRouteSnapshot(payload.route);
        this.isRestoringRoute = true;
        this.currentRoute = { ...payload.route };
        this.currentRouteKey = nextKey;
        this.onRestoreRoute?.({ ...payload.route });
        return;
      }

      // 4) 루트(idx: 0, root-base) 도달 — pushState 없이 종료 확인 토스트만 표시
      if (payload.kind === 'root-base') {
        if (payload.route) {
          const nextKey = serializeRouteSnapshot(payload.route);
          if (nextKey !== this.currentRouteKey) {
            this.isRestoringRoute = true;
            this.currentRoute = { ...payload.route };
            this.currentRouteKey = nextKey;
            this.onRestoreRoute?.({ ...payload.route });
          }
        }
        this.onToast?.('한 번 더 누르면 앱이 종료됩니다.');
      }
      return;
    }

    // Case B: 앞으로가기 (nextIdx > prevIdx)
    if (nextIdx > prevIdx) {
      if (
        (payload.kind === 'route' || payload.kind === 'root-base') &&
        payload.route
      ) {
        const nextKey = serializeRouteSnapshot(payload.route);
        this.isRestoringRoute = true;
        this.currentRoute = { ...payload.route };
        this.currentRouteKey = nextKey;
        this.onRestoreRoute?.({ ...payload.route });
      }
    }
  }

  goBackInTrail(): boolean {
    if (this.currentIdx > 1 && this.history) {
      this.history.back();
      return true;
    }
    return false;
  }

  getCurrentIdx(): number {
    return this.currentIdx;
  }

  getLayerCount(): number {
    return this.layers.size;
  }
}

export const backNavigationManager = new BackNavigationController();
