import {
  extractTimerActionLabel,
  hashStepText,
  playTimerChime,
  primeTimerChime,
} from "./stepTimer";
import {
  attachTimerServiceWorkerListeners,
  cancelServerTimerPush,
  dismissTimerNotifications,
  requestNotificationPermissionFromGesture,
  scheduleServerTimerPush,
  showDoneTimerNotification,
  showRunningTimerNotification,
} from "./timerNotifications";

export interface PersistedStepTimer {
  id: string;
  recipeKey: string;
  recipeTitle: string;
  recipePath: string;
  stepIdx: number;
  stepNumber: number;
  stepHash: string;
  actionLabel: string;
  durationSeconds: number;
  /** Original unadjusted step duration used to validate against edited recipe steps */
  baseDurationSeconds?: number;
  state: "running" | "paused" | "done";
  endTimeMs: number | null;
  remainingSeconds: number;
  completedAtMs: number | null;
  revision: string;
  pushScheduled: boolean;
  pushDelivered: boolean;
  allowPush: boolean;
}

export type StepTimerRecord = PersistedStepTimer;

export interface StartTimerInput {
  recipeKey: string;
  recipeTitle: string;
  recipePath: string;
  stepIdx: number;
  stepIndex?: number;
  stepNumber: number;
  stepText: string;
  durationSeconds: number;
  /** Optional custom timerId (e.g. for secondary timers within the same step) */
  timerId?: string;
  /** Optional explicit action label override */
  actionLabel?: string;
  allowPush?: boolean;
  /** Pass an already-initiated permission promise from a synchronous user gesture */
  permissionPromise?: Promise<NotificationPermission>;
}

const STORAGE_KEY = "cookbook_step_timers_v1";
const DONE_RETENTION_MS = 12 * 60 * 60 * 1000; // 12 hours
const LATE_CHIME_THRESHOLD_MS = 15_000; // Don't blare if reopening hours after finish
const PUSH_FALLBACK_DELAY_MS = 4_000;

let timersMap: Map<string, PersistedStepTimer> = new Map();
let activeTimersSnapshot: PersistedStepTimer[] = [];
let tickTimeoutId: number | null = null;
let fallbackTimeouts: Map<string, number> = new Map();
let listeners = new Set<() => void>();
let timerListeners = new Map<string, Set<() => void>>();
let activeTimersListeners = new Set<() => void>();
let runningListeners = new Set<() => void>();
let initialized = false;
let lastHasRunning = false;

export function buildTimerId(recipeKey: string, stepIdx: number): string {
  return `${recipeKey}:${stepIdx}`;
}

export function buildRecipeKey(recipeId: string | undefined, recipeTitle: string): {
  recipeKey: string;
  isPersisted: boolean;
} {
  if (recipeId && recipeId.trim()) {
    return { recipeKey: recipeId.trim(), isPersisted: true };
  }
  const slug = (recipeTitle || "recipe")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return { recipeKey: `unsaved-${slug || "recipe"}`, isPersisted: false };
}

function generateRevision(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeTimerRecipePath(rawPath: string | undefined, stepIndex?: number): string {
  const trimmed = (rawPath || "").trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed === "/cook") {
    return "/";
  }
  if (typeof stepIndex === "number" && Number.isInteger(stepIndex) && stepIndex >= 0) {
    const [pathname, search = ""] = trimmed.split("?");
    if (pathname.endsWith("/cook")) {
      const params = new URLSearchParams(search);
      params.set("step", String(stepIndex + 1));
      return `${pathname}?${params.toString()}`;
    }
  }
  return trimmed;
}

export function computeRemainingSeconds(timer: PersistedStepTimer, nowMs: number = Date.now()): number {
  if (timer.state === "running" && timer.endTimeMs !== null) {
    return Math.max(0, Math.ceil((timer.endTimeMs - nowMs) / 1000));
  }
  if (timer.state === "done") return 0;
  return Math.max(0, Math.floor(timer.remainingSeconds));
}

function loadFromStorage(nowMs: number = Date.now()): Map<string, PersistedStepTimer> {
  const next = new Map<string, PersistedStepTimer>();
  if (typeof window === "undefined") return next;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return next;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return next;

    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const t = val as Partial<PersistedStepTimer>;
      if (
        typeof t.id !== "string" ||
        typeof t.recipeKey !== "string" ||
        typeof t.stepIdx !== "number" ||
        typeof t.durationSeconds !== "number" ||
        t.durationSeconds <= 0 ||
        (t.state !== "running" && t.state !== "paused" && t.state !== "done")
      ) {
        continue;
      }

      if (
        t.state === "done" &&
        typeof t.completedAtMs === "number" &&
        nowMs - t.completedAtMs > DONE_RETENTION_MS
      ) {
        continue;
      }

      const timer: PersistedStepTimer = {
        id: t.id,
        recipeKey: t.recipeKey,
        recipeTitle: typeof t.recipeTitle === "string" ? t.recipeTitle : "Cookbook",
        recipePath: normalizeTimerRecipePath(typeof t.recipePath === "string" ? t.recipePath : "/"),
        stepIdx: t.stepIdx,
        stepNumber: typeof t.stepNumber === "number" ? t.stepNumber : t.stepIdx + 1,
        stepHash: typeof t.stepHash === "string" ? t.stepHash : "",
        actionLabel: typeof t.actionLabel === "string" ? t.actionLabel : `Step ${t.stepIdx + 1}`,
        durationSeconds: Math.round(t.durationSeconds),
        ...(typeof t.baseDurationSeconds === "number" && t.baseDurationSeconds > 0
          ? { baseDurationSeconds: Math.round(t.baseDurationSeconds) }
          : {}),
        state: t.state,
        endTimeMs: typeof t.endTimeMs === "number" ? t.endTimeMs : null,
        remainingSeconds: typeof t.remainingSeconds === "number" ? Math.max(0, t.remainingSeconds) : 0,
        completedAtMs: typeof t.completedAtMs === "number" ? t.completedAtMs : null,
        revision: typeof t.revision === "string" ? t.revision : generateRevision(),
        pushScheduled: Boolean(t.pushScheduled),
        pushDelivered: Boolean(t.pushDelivered),
        allowPush: t.allowPush !== false,
      };
      next.set(key, timer);
    }
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
  return next;
}

function saveToStorage(): void {
  if (typeof window === "undefined") return;
  try {
    const obj: Record<string, PersistedStepTimer> = {};
    for (const [key, value] of timersMap.entries()) {
      obj[key] = value;
    }
    if (Object.keys(obj).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    }
  } catch {
    // Ignore quota or private-mode errors
  }
}

function rebuildActiveTimersSnapshot(): void {
  const list = Array.from(timersMap.values());
  list.sort((a, b) => {
    const rank = (s: PersistedStepTimer["state"]) => (s === "done" ? 0 : s === "running" ? 1 : 2);
    const diff = rank(a.state) - rank(b.state);
    if (diff !== 0) return diff;
    if (a.state === "running" && b.state === "running") {
      return (a.endTimeMs ?? Infinity) - (b.endTimeMs ?? Infinity);
    }
    if (a.state === "done" && b.state === "done") {
      return (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0);
    }
    return a.remainingSeconds - b.remainingSeconds;
  });
  activeTimersSnapshot = list;
}

function notifyListeners(changedIds?: Iterable<string>): void {
  // Replace map reference so legacy full-store subscribers always detect changes
  timersMap = new Map(timersMap);
  rebuildActiveTimersSnapshot();

  for (const l of listeners) l();
  for (const l of activeTimersListeners) l();

  if (changedIds) {
    for (const id of changedIds) {
      const scoped = timerListeners.get(id);
      if (scoped) {
        for (const l of scoped) l();
      }
    }
  } else {
    for (const scoped of timerListeners.values()) {
      for (const l of scoped) l();
    }
  }

  const nowHasRunning = hasRunningTimer();
  if (nowHasRunning !== lastHasRunning) {
    lastHasRunning = nowHasRunning;
    for (const l of runningListeners) l();
  }
}

function clearFallbackTimeout(id: string): void {
  const handle = fallbackTimeouts.get(id);
  if (handle !== undefined && typeof window !== "undefined") {
    window.clearTimeout(handle);
    fallbackTimeouts.delete(id);
  }
}

function clearTickTimeout(): void {
  if (tickTimeoutId !== null && typeof window !== "undefined") {
    window.clearTimeout(tickTimeoutId);
    tickTimeoutId = null;
  }
}

function scheduleNextTick(nowMs: number = Date.now()): void {
  clearTickTimeout();
  if (typeof window === "undefined") return;

  let earliestNextTickMs = Infinity;
  for (const timer of timersMap.values()) {
    if (timer.state !== "running" || timer.endTimeMs === null) continue;
    const msLeft = timer.endTimeMs - nowMs;
    if (msLeft <= 0) {
      earliestNextTickMs = 0;
      break;
    }
    // Align to the next second boundary (+15ms pad) so ceil() drops cleanly by 1
    const mod = msLeft % 1000;
    const wait = (mod === 0 ? 1000 : mod) + 15;
    if (wait < earliestNextTickMs) earliestNextTickMs = wait;
  }

  if (Number.isFinite(earliestNextTickMs)) {
    tickTimeoutId = window.setTimeout(() => {
      tickTimeoutId = null;
      syncTimersNow(Date.now());
    }, Math.max(20, Math.min(1050, earliestNextTickMs)));
  }
}

function handleTimerCompletion(timer: PersistedStepTimer, nowMs: number): void {
  const isRecent = timer.endTimeMs !== null && nowMs - timer.endTimeMs <= LATE_CHIME_THRESHOLD_MS;

  if (isRecent) {
    playTimerChime();
  }

  if (!isRecent || timer.pushDelivered) return;

  const meta = {
    id: timer.id,
    recipeTitle: timer.recipeTitle,
    recipePath: timer.recipePath,
    stepNumber: timer.stepNumber,
    actionLabel: timer.actionLabel,
    durationSeconds: timer.durationSeconds,
    endTimeMs: timer.endTimeMs ?? nowMs,
    revision: timer.revision,
    allowPush: timer.allowPush,
  };

  if (!timer.pushScheduled) {
    void showDoneTimerNotification(meta);
    return;
  }

  // Push was scheduled: give the server push a short window to arrive first to
  // avoid duplicate banners/sounds on iOS/Android; if it hasn't arrived, fall back locally.
  if (typeof window !== "undefined") {
    clearFallbackTimeout(timer.id);
    const rev = timer.revision;
    const handle = window.setTimeout(() => {
      fallbackTimeouts.delete(timer.id);
      const latest = timersMap.get(timer.id);
      if (!latest || latest.revision !== rev || latest.state !== "done" || latest.pushDelivered) {
        return;
      }
      void showDoneTimerNotification(meta);
    }, PUSH_FALLBACK_DELAY_MS);
    fallbackTimeouts.set(timer.id, handle);
  }
}

export function syncTimersNow(nowMs: number = Date.now(), emitAlways = false): void {
  const changedIds: string[] = [];
  let stateChangedForStorage = false;
  const completedNow: PersistedStepTimer[] = [];

  for (const [id, timer] of timersMap.entries()) {
    if (timer.state === "running" && timer.endTimeMs !== null) {
      const remaining = Math.max(0, Math.ceil((timer.endTimeMs - nowMs) / 1000));
      if (nowMs >= timer.endTimeMs) {
        const doneTimer: PersistedStepTimer = {
          ...timer,
          state: "done",
          remainingSeconds: 0,
          completedAtMs: nowMs,
        };
        timersMap.set(id, doneTimer);
        completedNow.push(doneTimer);
        changedIds.push(id);
        stateChangedForStorage = true;
      } else if (remaining !== timer.remainingSeconds) {
        // Update in-memory countdown only — endTimeMs is already persisted in localStorage,
        // avoiding synchronous JSON.stringify + localStorage.setItem disk I/O every second.
        timersMap.set(id, { ...timer, remainingSeconds: remaining });
        changedIds.push(id);
      }
    } else if (
      timer.state === "done" &&
      timer.completedAtMs !== null &&
      nowMs - timer.completedAtMs > DONE_RETENTION_MS
    ) {
      timersMap.delete(id);
      changedIds.push(id);
      stateChangedForStorage = true;
    }
  }

  if (stateChangedForStorage) {
    saveToStorage();
  }

  if (changedIds.length > 0) {
    notifyListeners(changedIds);
  } else if (emitAlways) {
    notifyListeners();
  }

  for (const doneTimer of completedNow) {
    handleTimerCompletion(doneTimer, nowMs);
  }

  scheduleNextTick(nowMs);
}

function handleVisibilityOrWake(): void {
  syncTimersNow(Date.now());
}

function handleStorageEvent(e: StorageEvent): void {
  if (e.key !== STORAGE_KEY && e.key !== null) return;
  timersMap = loadFromStorage(Date.now());
  notifyListeners();
  syncTimersNow(Date.now());
}

function schedulePushWithRaceGuard(
  id: string,
  revision: string,
  meta: {
    id: string;
    recipeTitle: string;
    recipePath: string;
    stepNumber: number;
    actionLabel: string;
    durationSeconds: number;
    endTimeMs: number;
    revision: string;
    allowPush: boolean;
  }
): void {
  void scheduleServerTimerPush(meta).then((scheduled) => {
    const after = timersMap.get(id);
    if (scheduled) {
      if (after && after.revision === revision && after.state === "running") {
        if (!after.pushScheduled) {
          timersMap.set(id, { ...after, pushScheduled: true });
          saveToStorage();
        }
      } else {
        // Timer was paused, reset, adjusted, or completed while the push schedule
        // request was still in flight — cancel the server alarm immediately so no ghost push fires.
        void cancelServerTimerPush(id, revision);
      }
    }
  });
}

function rescheduleActivePushesAfterSubChange(): void {
  const nowMs = Date.now();
  for (const timer of timersMap.values()) {
    if (timer.state !== "running" || timer.endTimeMs === null || !timer.allowPush) continue;
    if (timer.endTimeMs <= nowMs) continue;
    const rev = timer.revision;
    schedulePushWithRaceGuard(timer.id, rev, {
      id: timer.id,
      recipeTitle: timer.recipeTitle,
      recipePath: timer.recipePath,
      stepNumber: timer.stepNumber,
      actionLabel: timer.actionLabel,
      durationSeconds: timer.durationSeconds,
      endTimeMs: timer.endTimeMs,
      revision: rev,
      allowPush: true,
    });
  }
}

export function ensureTimerStoreInitialized(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  timersMap = loadFromStorage(Date.now());
  rebuildActiveTimersSnapshot();
  lastHasRunning = hasRunningTimer();

  document.addEventListener("visibilitychange", handleVisibilityOrWake);
  window.addEventListener("focus", handleVisibilityOrWake);
  window.addEventListener("pageshow", handleVisibilityOrWake);
  window.addEventListener("storage", handleStorageEvent);

  attachTimerServiceWorkerListeners({
    onPushDelivered: (timerId) => markPushDelivered(timerId),
    onSubscriptionChanged: () => rescheduleActivePushesAfterSubChange(),
    onNavigate: (url) => {
      window.history.pushState({ internal: true }, "", url);
      window.dispatchEvent(new PopStateEvent("popstate", { state: { internal: true } }));
    },
  });

  syncTimersNow(Date.now());
}

export function subscribeTimerStore(listener: () => void): () => void {
  ensureTimerStoreInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Subscribe to updates for a single timer ID so 1-second ticks only re-render
 * the component displaying that timer instead of every mounted step.
 */
export function subscribeTimer(timerId: string, listener: () => void): () => void {
  ensureTimerStoreInitialized();
  let set = timerListeners.get(timerId);
  if (!set) {
    set = new Set();
    timerListeners.set(timerId, set);
  }
  set.add(listener);
  return () => {
    const existing = timerListeners.get(timerId);
    if (!existing) return;
    existing.delete(listener);
    if (existing.size === 0) {
      timerListeners.delete(timerId);
    }
  };
}

export function getTimerSnapshot(timerId: string): StepTimerRecord | undefined {
  ensureTimerStoreInitialized();
  return timersMap.get(timerId);
}

export function subscribeActiveTimers(listener: () => void): () => void {
  ensureTimerStoreInitialized();
  activeTimersListeners.add(listener);
  return () => {
    activeTimersListeners.delete(listener);
  };
}

export function getActiveTimersSnapshot(): StepTimerRecord[] {
  ensureTimerStoreInitialized();
  return activeTimersSnapshot;
}

export function subscribeRunningState(listener: () => void): () => void {
  ensureTimerStoreInitialized();
  runningListeners.add(listener);
  return () => {
    runningListeners.delete(listener);
  };
}

export function getTimersSnapshot(): Map<string, PersistedStepTimer> {
  ensureTimerStoreInitialized();
  return timersMap;
}

export function hasRunningTimer(): boolean {
  for (const timer of timersMap.values()) {
    if (timer.state === "running") return true;
  }
  return false;
}

export function hasRunningTimerForRecipe(recipeKey: string): boolean {
  for (const timer of timersMap.values()) {
    if (timer.recipeKey === recipeKey && timer.state === "running") return true;
  }
  return false;
}

export function getValidatedTimer(
  snapshot: Map<string, PersistedStepTimer>,
  recipeKey: string,
  stepIdx: number,
  stepText: string,
  initialTime: number | null
): PersistedStepTimer | null {
  if (!initialTime || initialTime <= 0) return null;
  const id = buildTimerId(recipeKey, stepIdx);
  const stored = snapshot.get(id);
  if (!stored) return null;

  const expectedHash = hashStepText(stepText);
  const baseDur = stored.baseDurationSeconds ?? stored.durationSeconds;
  if (
    baseDur !== initialTime ||
    (stored.stepHash && stored.stepHash !== expectedHash)
  ) {
    return null;
  }
  return stored;
}

export function startTimer(input: StartTimerInput): PersistedStepTimer {
  ensureTimerStoreInitialized();
  primeTimerChime();

  // Start permission request synchronously if the caller didn't already kick it off
  const permPromise = input.permissionPromise ?? requestNotificationPermissionFromGesture();

  const nowMs = Date.now();
  const id = input.timerId || buildTimerId(input.recipeKey, input.stepIdx);
  const stepHash = hashStepText(input.stepText);
  const existing = timersMap.get(id);

  clearFallbackTimeout(id);

  // Resume if paused and matching step fingerprint/base duration
  const existingBaseDuration = existing ? existing.baseDurationSeconds ?? existing.durationSeconds : 0;
  const canResume =
    existing &&
    existing.state === "paused" &&
    existingBaseDuration === input.durationSeconds &&
    existing.stepHash === stepHash &&
    existing.remainingSeconds > 0;

  const remainingSeconds = canResume ? existing.remainingSeconds : input.durationSeconds;
  const durationSeconds = canResume
    ? Math.max(existing.durationSeconds, remainingSeconds)
    : input.durationSeconds;
  const endTimeMs = nowMs + remainingSeconds * 1000;
  const revision = generateRevision();
  const actionLabel =
    input.actionLabel?.trim() || extractTimerActionLabel(input.stepText, input.stepNumber);
  const allowPush = input.allowPush !== false;
  const resolvedStepIndex = input.stepIndex ?? input.stepIdx;
  const recipePath = normalizeTimerRecipePath(input.recipePath, resolvedStepIndex);

  const nextTimer: PersistedStepTimer = {
    id,
    recipeKey: input.recipeKey,
    recipeTitle: input.recipeTitle,
    recipePath,
    stepIdx: input.stepIdx,
    stepNumber: input.stepNumber,
    stepHash,
    actionLabel,
    durationSeconds,
    baseDurationSeconds: input.durationSeconds,
    state: "running",
    endTimeMs,
    remainingSeconds,
    completedAtMs: null,
    revision,
    pushScheduled: false,
    pushDelivered: false,
    allowPush,
  };

  timersMap.set(id, nextTimer);
  saveToStorage();
  notifyListeners([id]);
  scheduleNextTick(nowMs);

  void permPromise.then(async (permission) => {
    if (permission !== "granted") return;
    const latest = timersMap.get(id);
    if (!latest || latest.revision !== revision || latest.state !== "running") return;

    const meta = {
      id: latest.id,
      recipeTitle: latest.recipeTitle,
      recipePath: latest.recipePath,
      stepNumber: latest.stepNumber,
      actionLabel: latest.actionLabel,
      durationSeconds: latest.durationSeconds,
      endTimeMs: latest.endTimeMs ?? endTimeMs,
      revision,
      allowPush,
    };

    void showRunningTimerNotification(meta);

    if (allowPush) {
      schedulePushWithRaceGuard(id, revision, meta);
    }
  });

  return nextTimer;
}

/**
 * Adds or subtracts seconds on a running, paused, or completed timer (e.g. +1m / +5m).
 * Extending a completed timer restarts it cleanly in "running" state.
 */
export function adjustTimer(timerId: string, deltaSeconds: number): void {
  ensureTimerStoreInitialized();
  if (!Number.isFinite(deltaSeconds) || deltaSeconds === 0) return;

  const existing = timersMap.get(timerId);
  if (!existing) return;

  const nowMs = Date.now();
  const delta = Math.round(deltaSeconds);
  clearFallbackTimeout(timerId);

  if (existing.state === "running") {
    const currentRemaining = computeRemainingSeconds(existing, nowMs);
    const nextRemaining = currentRemaining + delta;
    const prevRevision = existing.revision;
    const wasPushScheduled = existing.pushScheduled;

    if (nextRemaining <= 0) {
      const doneTimer: PersistedStepTimer = {
        ...existing,
        state: "done",
        endTimeMs: nowMs,
        remainingSeconds: 0,
        completedAtMs: nowMs,
        revision: generateRevision(),
        pushScheduled: false,
      };
      timersMap.set(timerId, doneTimer);
      saveToStorage();
      notifyListeners([timerId]);
      scheduleNextTick(nowMs);
      if (wasPushScheduled) {
        void cancelServerTimerPush(timerId, prevRevision);
      }
      handleTimerCompletion(doneTimer, nowMs);
      return;
    }

    const nextEndTimeMs = nowMs + nextRemaining * 1000;
    const nextRevision = generateRevision();
    const updated: PersistedStepTimer = {
      ...existing,
      durationSeconds: Math.max(existing.durationSeconds, nextRemaining),
      baseDurationSeconds: existing.baseDurationSeconds ?? existing.durationSeconds,
      endTimeMs: nextEndTimeMs,
      remainingSeconds: nextRemaining,
      revision: nextRevision,
      pushScheduled: false,
      pushDelivered: false,
    };
    timersMap.set(timerId, updated);
    saveToStorage();
    notifyListeners([timerId]);
    scheduleNextTick(nowMs);

    if (wasPushScheduled) {
      void cancelServerTimerPush(timerId, prevRevision);
    }

    const meta = {
      id: updated.id,
      recipeTitle: updated.recipeTitle,
      recipePath: updated.recipePath,
      stepNumber: updated.stepNumber,
      actionLabel: updated.actionLabel,
      durationSeconds: updated.durationSeconds,
      endTimeMs: nextEndTimeMs,
      revision: nextRevision,
      allowPush: updated.allowPush,
    };
    void showRunningTimerNotification(meta);
    if (updated.allowPush) {
      schedulePushWithRaceGuard(timerId, nextRevision, meta);
    }
    return;
  }

  if (existing.state === "paused") {
    const nextRemaining = Math.max(1, existing.remainingSeconds + delta);
    const updated: PersistedStepTimer = {
      ...existing,
      durationSeconds: Math.max(existing.durationSeconds, nextRemaining),
      baseDurationSeconds: existing.baseDurationSeconds ?? existing.durationSeconds,
      remainingSeconds: nextRemaining,
      revision: generateRevision(),
      pushScheduled: false,
      pushDelivered: false,
    };
    timersMap.set(timerId, updated);
    saveToStorage();
    notifyListeners([timerId]);
    return;
  }

  // state === "done": only positive adjustments restart the timer for extra time
  if (existing.state === "done" && delta > 0) {
    primeTimerChime();
    const nextEndTimeMs = nowMs + delta * 1000;
    const nextRevision = generateRevision();
    const updated: PersistedStepTimer = {
      ...existing,
      durationSeconds: Math.max(existing.durationSeconds, delta),
      baseDurationSeconds: existing.baseDurationSeconds ?? existing.durationSeconds,
      state: "running",
      endTimeMs: nextEndTimeMs,
      remainingSeconds: delta,
      completedAtMs: null,
      revision: nextRevision,
      pushScheduled: false,
      pushDelivered: false,
    };
    timersMap.set(timerId, updated);
    saveToStorage();
    notifyListeners([timerId]);
    scheduleNextTick(nowMs);

    const meta = {
      id: updated.id,
      recipeTitle: updated.recipeTitle,
      recipePath: updated.recipePath,
      stepNumber: updated.stepNumber,
      actionLabel: updated.actionLabel,
      durationSeconds: updated.durationSeconds,
      endTimeMs: nextEndTimeMs,
      revision: nextRevision,
      allowPush: updated.allowPush,
    };
    void showRunningTimerNotification(meta);
    if (updated.allowPush) {
      schedulePushWithRaceGuard(timerId, nextRevision, meta);
    }
  }
}

export function pauseTimer(id: string): void {
  ensureTimerStoreInitialized();
  const existing = timersMap.get(id);
  if (!existing || existing.state !== "running") return;

  clearFallbackTimeout(id);
  const nowMs = Date.now();

  // If the timer already elapsed before the next tick ran, finish cleanly instead of reviving to 1s.
  if (existing.endTimeMs !== null && nowMs >= existing.endTimeMs) {
    syncTimersNow(nowMs);
    return;
  }

  const remainingSeconds = Math.max(1, computeRemainingSeconds(existing, nowMs));
  const revision = generateRevision();
  const prevRevision = existing.revision;

  timersMap.set(id, {
    ...existing,
    state: "paused",
    endTimeMs: null,
    remainingSeconds,
    revision,
    pushScheduled: false,
    pushDelivered: false,
  });

  saveToStorage();
  notifyListeners([id]);
  scheduleNextTick(nowMs);

  void dismissTimerNotifications(id);
  if (existing.pushScheduled) {
    void cancelServerTimerPush(id, prevRevision);
  }
}

export function resetTimer(id: string): void {
  ensureTimerStoreInitialized();
  const existing = timersMap.get(id);
  clearFallbackTimeout(id);

  if (existing) {
    const prevRevision = existing.revision;
    const wasPushScheduled = existing.pushScheduled;
    timersMap.delete(id);
    saveToStorage();
    notifyListeners([id]);
    scheduleNextTick(Date.now());

    void dismissTimerNotifications(id);
    if (wasPushScheduled) {
      void cancelServerTimerPush(id, prevRevision);
    }
  } else {
    void dismissTimerNotifications(id);
  }
}

export function markPushDelivered(id: string): void {
  const existing = timersMap.get(id);
  if (!existing) return;
  clearFallbackTimeout(id);
  timersMap.set(id, { ...existing, pushDelivered: true });
  saveToStorage();
}

/**
 * Test-only reset helper to isolate unit tests cleanly.
 */
export function __resetTimerStoreForTests(): void {
  clearTickTimeout();
  for (const id of Array.from(fallbackTimeouts.keys())) {
    clearFallbackTimeout(id);
  }
  timersMap = new Map();
  activeTimersSnapshot = [];
  lastHasRunning = false;
  saveToStorage();
  notifyListeners();
}
