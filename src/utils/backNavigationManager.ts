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

export interface BackNavigationInstallOptions {
  onRestoreRoute: (route: AppRouteSnapshot) => void;
  onToast: (message: string) => void;
}

export interface HistoryLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  back(): void;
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
    options?: boolean | EventListenerOptions
  ) => void;
  getUrl?: () => string;
  now?: () => number;
}

type NavSentinelMarker = 'base' | 'guard';

interface RegisteredLayer {
  entry: BackDismissableEntry;
  seq: number;
}

interface RouteStackEntry {
  key: string;
  snapshot: AppRouteSnapshot;
}

export const DOUBLE_BACK_WINDOW_MS = 2500;
const MAX_ROUTE_STACK_SIZE = 50;
const NAV_STATE_KEY = '__yecNav';

const PRIORITY_WEIGHT: Record<BackLayerPriority, number> = {
  popover: 300,
  modal: 200,
  inline: 100,
};

function readNavMarker(state: unknown): NavSentinelMarker | null {
  if (state !== null && typeof state === 'object' && !Array.isArray(state)) {
    const marker = (state as Record<string, unknown>)[NAV_STATE_KEY];
    if (marker === 'base' || marker === 'guard') return marker;
  }
  return null;
}

function mergeNavState(
  existingState: unknown,
  marker: NavSentinelMarker
): Record<string, unknown> {
  if (
    existingState !== null &&
    typeof existingState === 'object' &&
    !Array.isArray(existingState)
  ) {
    return {
      ...(existingState as Record<string, unknown>),
      [NAV_STATE_KEY]: marker,
    };
  }
  return { [NAV_STATE_KEY]: marker };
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

export class BackNavigationController {
  private readonly history: HistoryLike | null;
  private readonly addEventListenerFn: BackNavigationControllerDeps['addEventListener'] | null;
  private readonly removeEventListenerFn: BackNavigationControllerDeps['removeEventListener'] | null;
  private readonly getUrl: () => string;
  private readonly now: () => number;

  private readonly layers = new Map<string, RegisteredLayer>();
  private readonly routeStack: RouteStackEntry[] = [];
  private nextSeq = 0;

  private onRestoreRoute: ((route: AppRouteSnapshot) => void) | null = null;
  private onToast: ((message: string) => void) | null = null;
  private isRestoringRoute = false;
  private isAllowingExit = false;
  private lastDirtyWarn: { id: string; at: number } | null = null;
  private lastExitWarnAt: number | null = null;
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
  }

  install(options: BackNavigationInstallOptions): () => void {
    if (this.activeCleanup) {
      this.activeCleanup();
      this.activeCleanup = null;
    }

    this.onRestoreRoute = options.onRestoreRoute;
    this.onToast = options.onToast;
    this.isAllowingExit = false;

    if (this.history) {
      const currentMarker = readNavMarker(this.history.state);
      const url = this.getUrl();
      try {
        if (currentMarker === null) {
          this.history.replaceState(
            mergeNavState(this.history.state, 'base'),
            '',
            url
          );
          this.history.pushState(
            mergeNavState(this.history.state, 'guard'),
            '',
            url
          );
        } else if (currentMarker === 'base') {
          this.history.pushState(
            mergeNavState(this.history.state, 'guard'),
            '',
            url
          );
        }
      } catch {
        // Ignore History API restrictions in sandboxed iframes
      }
    }

    const onPopState: EventListener = (event) => {
      const popEvent = event as PopStateEvent;
      this.handlePopState(popEvent?.state);
    };

    const onFirstPointerDown: EventListener = () => {
      this.rearmGuard();
    };

    this.addEventListenerFn?.('popstate', onPopState);
    this.addEventListenerFn?.('pointerdown', onFirstPointerDown, {
      once: true,
      passive: true,
    });

    const cleanup = () => {
      this.removeEventListenerFn?.('popstate', onPopState);
      this.removeEventListenerFn?.('pointerdown', onFirstPointerDown);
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

  rearmGuard(): void {
    if (!this.history || this.isAllowingExit) return;
    if (readNavMarker(this.history.state) === 'guard') return;
    try {
      this.history.pushState(
        mergeNavState(this.history.state, 'guard'),
        '',
        this.getUrl()
      );
    } catch {
      // Ignore History API restrictions
    }
  }

  registerLayer(entry: BackDismissableEntry): () => void {
    const seq = ++this.nextSeq;
    this.layers.set(entry.id, { entry, seq });

    return () => {
      const current = this.layers.get(entry.id);
      if (current && current.seq === seq) {
        this.layers.delete(entry.id);
        if (this.lastDirtyWarn?.id === entry.id) {
          this.lastDirtyWarn = null;
        }
      }
    };
  }

  getTopLayer(): BackDismissableEntry | null {
    let best: RegisteredLayer | null = null;
    for (const candidate of this.layers.values()) {
      if (!best) {
        best = candidate;
        continue;
      }
      const candidateWeight = PRIORITY_WEIGHT[candidate.entry.priority];
      const bestWeight = PRIORITY_WEIGHT[best.entry.priority];
      if (
        candidateWeight > bestWeight ||
        (candidateWeight === bestWeight && candidate.seq > best.seq)
      ) {
        best = candidate;
      }
    }
    return best ? best.entry : null;
  }

  tryDismissEntry(id: string): boolean {
    const registered = this.layers.get(id);
    if (!registered) return false;

    const { entry } = registered;
    const isDirty = Boolean(entry.isDirty?.());
    const now = this.now();

    if (
      isDirty &&
      !(
        this.lastDirtyWarn !== null &&
        this.lastDirtyWarn.id === id &&
        now - this.lastDirtyWarn.at <= DOUBLE_BACK_WINDOW_MS
      )
    ) {
      this.lastDirtyWarn = { id, at: now };
      this.onToast?.('한 번 더 뒤로가면 작성 중인 내용이 취소됩니다.');
      return false;
    }

    if (this.lastDirtyWarn?.id === id) {
      this.lastDirtyWarn = null;
    }
    entry.onDismiss();
    return true;
  }

  recordRoute(route: AppRouteSnapshot): void {
    const key = serializeRouteSnapshot(route);
    const currentTop = this.routeStack[this.routeStack.length - 1];

    if (this.isRestoringRoute) {
      this.isRestoringRoute = false;
      if (currentTop?.key === key) {
        return;
      }
    }

    if (currentTop?.key === key) {
      return;
    }

    this.routeStack.push({
      key,
      snapshot: { ...route },
    });

    if (this.routeStack.length > MAX_ROUTE_STACK_SIZE) {
      this.routeStack.splice(0, this.routeStack.length - MAX_ROUTE_STACK_SIZE);
    }

    this.lastExitWarnAt = null;
  }

  goBackInTrail(): boolean {
    if (this.routeStack.length <= 1) return false;
    this.routeStack.pop();
    const newTop = this.routeStack[this.routeStack.length - 1];
    if (!newTop) return false;

    this.isRestoringRoute = true;
    this.onRestoreRoute?.({ ...newTop.snapshot });
    return true;
  }

  handlePopState(eventState?: unknown): void {
    if (this.isAllowingExit || readNavMarker(eventState) === 'guard') {
      return;
    }

    const topLayer = this.getTopLayer();
    if (topLayer) {
      this.rearmGuard();
      this.tryDismissEntry(topLayer.id);
      return;
    }

    if (this.routeStack.length > 1) {
      this.rearmGuard();
      this.goBackInTrail();
      return;
    }

    const now = this.now();
    if (
      this.lastExitWarnAt !== null &&
      now - this.lastExitWarnAt <= DOUBLE_BACK_WINDOW_MS
    ) {
      this.isAllowingExit = true;
      this.history?.back();
      return;
    }

    this.rearmGuard();
    this.lastExitWarnAt = now;
    this.onToast?.('한 번 더 누르면 앱이 종료됩니다.');
  }

  getRouteStackLength(): number {
    return this.routeStack.length;
  }

  getLayerCount(): number {
    return this.layers.size;
  }
}

export const backNavigationManager = new BackNavigationController();
