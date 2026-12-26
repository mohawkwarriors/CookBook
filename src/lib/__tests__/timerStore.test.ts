import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Provide minimal browser globals for node test environment before importing timerStore
function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("timerStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T18:00:00.000Z"));
    const localStorage = createMemoryStorage();
    vi.stubGlobal("window", {
      localStorage,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      matchMedia: () => ({ matches: false }),
      location: { pathname: "/", origin: "https://cookbook.test" },
      history: { pushState: vi.fn() },
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("computes wall-clock remaining seconds accurately after simulated background jump", async () => {
    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    const started = store.startTimer({
      recipeKey: "focaccia",
      recipeTitle: "Sourdough Focaccia",
      recipePath: "/recipe/sourdough-focaccia",
      stepIdx: 3,
      stepNumber: 4,
      stepText: "Bake for 25 minutes until golden brown.",
      durationSeconds: 1500,
      permissionPromise: Promise.resolve("denied"),
    });

    expect(started.actionLabel).toBe("Bake");
    expect(started.state).toBe("running");
    expect(store.hasRunningTimer()).toBe(true);
    expect(store.hasRunningTimerForRecipe("focaccia")).toBe(true);

    // Jump clock forward 10 minutes (simulates locked phone / suspended JS)
    vi.setSystemTime(new Date("2026-12-20T18:10:00.000Z"));
    store.syncTimersNow(Date.now());

    const snap = store.getTimersSnapshot();
    const current = store.getValidatedTimer(
      snap,
      "focaccia",
      3,
      "Bake for 25 minutes until golden brown.",
      1500
    );
    expect(current).not.toBeNull();
    expect(store.computeRemainingSeconds(current!)).toBe(900);
  });

  it("preserves exact remaining time across pause, resume, and reset with fresh revisions", async () => {
    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    const t1 = store.startTimer({
      recipeKey: "pasta",
      recipeTitle: "Tomato Pasta",
      recipePath: "/recipe/tomato-pasta",
      stepIdx: 1,
      stepNumber: 2,
      stepText: "Simmer for 10 minutes.",
      durationSeconds: 600,
      permissionPromise: Promise.resolve("denied"),
    });

    vi.setSystemTime(new Date("2026-12-20T18:02:30.000Z"));
    store.pauseTimer(t1.id);

    let current = store.getTimersSnapshot().get(t1.id)!;
    expect(current.state).toBe("paused");
    expect(current.remainingSeconds).toBe(450);
    expect(current.endTimeMs).toBeNull();
    expect(current.revision).not.toBe(t1.revision);
    expect(store.hasRunningTimer()).toBe(false);

    // Wait 5 minutes while paused — remaining seconds must NOT change
    vi.setSystemTime(new Date("2026-12-20T18:07:30.000Z"));
    const t2 = store.startTimer({
      recipeKey: "pasta",
      recipeTitle: "Tomato Pasta",
      recipePath: "/recipe/tomato-pasta",
      stepIdx: 1,
      stepNumber: 2,
      stepText: "Simmer for 10 minutes.",
      durationSeconds: 600,
      permissionPromise: Promise.resolve("denied"),
    });
    expect(t2.state).toBe("running");
    expect(t2.remainingSeconds).toBe(450);
    expect(t2.endTimeMs).toBe(new Date("2026-12-20T18:15:00.000Z").getTime());

    store.resetTimer(t1.id);
    expect(store.getTimersSnapshot().has(t1.id)).toBe(false);
  });

  it("invalidates stale persisted timers when recipe step text or duration changes", async () => {
    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    store.startTimer({
      recipeKey: "bread",
      recipeTitle: "Country Loaf",
      recipePath: "/recipe/country-loaf",
      stepIdx: 2,
      stepNumber: 3,
      stepText: "Proof for 60 minutes.",
      durationSeconds: 3600,
      permissionPromise: Promise.resolve("denied"),
    });

    const snap = store.getTimersSnapshot();
    expect(store.getValidatedTimer(snap, "bread", 2, "Proof for 60 minutes.", 3600)).not.toBeNull();
    expect(store.getValidatedTimer(snap, "bread", 2, "Proof for 90 minutes.", 5400)).toBeNull();
    expect(store.getValidatedTimer(snap, "bread", 2, "Bake for 60 minutes.", 3600)).toBeNull();
  });

  it("transitions to done when returning past endTimeMs and suppresses chime when very late", async () => {
    const stepTimerMod = await import("../stepTimer");
    const chimeSpy = vi.spyOn(stepTimerMod, "playTimerChime").mockImplementation(() => {});
    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    const t = store.startTimer({
      recipeKey: "yogurt",
      recipeTitle: "Cold Ferment Dough",
      recipePath: "/recipe/dough",
      stepIdx: 0,
      stepNumber: 1,
      stepText: "Refrigerate for 10 minutes.",
      durationSeconds: 600,
      permissionPromise: Promise.resolve("denied"),
    });

    // Simulate reopening 2 hours later
    vi.setSystemTime(new Date("2026-12-20T20:00:00.000Z"));
    store.syncTimersNow(Date.now());

    const after = store.getTimersSnapshot().get(t.id)!;
    expect(after.state).toBe("done");
    expect(store.computeRemainingSeconds(after)).toBe(0);
    expect(chimeSpy).not.toHaveBeenCalled();

    // Now start a fresh timer and finish within 2 seconds -> chime MUST fire
    const t2 = store.startTimer({
      recipeKey: "toast",
      recipeTitle: "Toast",
      recipePath: "/recipe/toast",
      stepIdx: 0,
      stepNumber: 1,
      stepText: "Toast for 10 seconds.",
      durationSeconds: 10,
      permissionPromise: Promise.resolve("denied"),
    });
    vi.setSystemTime(new Date(Date.now() + 12_000));
    store.syncTimersNow(Date.now());
    expect(store.getTimersSnapshot().get(t2.id)?.state).toBe("done");
    expect(chimeSpy).toHaveBeenCalledTimes(1);
  });

  it("scopes per-timer subscriptions, avoids 1s localStorage writes, supports adjustTimer, and guards expired pause & ?step=N deep links", async () => {
    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    const setItemSpy = vi.spyOn(window.localStorage, "setItem");

    const tA = store.startTimer({
      recipeKey: "cake",
      recipeTitle: "Tres Leches",
      recipePath: "/recipe/tres-leches-cake/cook",
      stepIdx: 5,
      stepIndex: 5,
      stepNumber: 6,
      stepText: "Bake for 20 minutes.",
      durationSeconds: 1200,
      permissionPromise: Promise.resolve("denied"),
    });
    expect(tA.recipePath).toBe("/recipe/tres-leches-cake/cook?step=6");

    const tB = store.startTimer({
      recipeKey: "soup",
      recipeTitle: "Aush",
      recipePath: "/cook",
      stepIdx: 0,
      stepNumber: 1,
      stepText: "Simmer for 5 minutes.",
      durationSeconds: 300,
      permissionPromise: Promise.resolve("denied"),
    });
    expect(tB.recipePath).toBe("/");

    let listenerACalls = 0;
    let listenerBCalls = 0;
    const unsubA = store.subscribeTimer(tA.id, () => {
      listenerACalls += 1;
    });
    const unsubB = store.subscribeTimer(tB.id, () => {
      listenerBCalls += 1;
    });

    const activeBefore = store.getActiveTimersSnapshot();
    expect(activeBefore).toHaveLength(2);
    expect(store.getActiveTimersSnapshot()).toBe(activeBefore);

    setItemSpy.mockClear();

    // Pure 1-second countdown tick MUST NOT write to localStorage
    vi.setSystemTime(new Date(Date.now() + 1_000));
    store.syncTimersNow(Date.now());
    expect(setItemSpy).not.toHaveBeenCalled();

    // Adjusting only timer A wakes listener A, NOT listener B, and preserves getValidatedTimer validity
    listenerACalls = 0;
    listenerBCalls = 0;
    store.adjustTimer(tA.id, 60);
    expect(listenerACalls).toBe(1);
    expect(listenerBCalls).toBe(0);
    expect(store.getTimerSnapshot(tA.id)?.remainingSeconds).toBe(1259);
    expect(
      store.getValidatedTimer(store.getTimersSnapshot(), "cake", 5, "Bake for 20 minutes.", 1200)
    ).not.toBeNull();

    // Pausing an already-expired running timer finishes cleanly as "done" instead of reviving to 1s
    vi.setSystemTime(new Date(Date.now() + 400_000));
    store.pauseTimer(tB.id);
    expect(store.getTimerSnapshot(tB.id)?.state).toBe("done");

    // Extending a done timer restarts it in running state
    store.adjustTimer(tB.id, 120);
    expect(store.getTimerSnapshot(tB.id)?.state).toBe("running");
    expect(store.getTimerSnapshot(tB.id)?.remainingSeconds).toBe(120);

    unsubA();
    unsubB();
  });

  it("cancels server push immediately if timer is paused while scheduleServerTimerPush is in flight", async () => {
    const notifMod = await import("../timerNotifications");
    let resolveSchedule!: (v: boolean) => void;
    const scheduleSpy = vi
      .spyOn(notifMod, "scheduleServerTimerPush")
      .mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            resolveSchedule = resolve;
          })
      );
    const cancelSpy = vi
      .spyOn(notifMod, "cancelServerTimerPush")
      .mockResolvedValue(undefined);

    const store = await import("../timerStore");
    store.__resetTimerStoreForTests();

    const t = store.startTimer({
      recipeKey: "bread",
      recipeTitle: "Focaccia",
      recipePath: "/recipe/focaccia",
      stepIdx: 1,
      stepNumber: 2,
      stepText: "Proof for 30 minutes.",
      durationSeconds: 1800,
      allowPush: true,
      permissionPromise: Promise.resolve("granted"),
    });

    // Wait for permPromise.then to invoke scheduleServerTimerPush
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduleSpy).toHaveBeenCalledTimes(1);

    // Pause BEFORE schedule resolves (pushScheduled is still false)
    store.pauseTimer(t.id);
    expect(cancelSpy).not.toHaveBeenCalled();

    // Now the in-flight schedule resolves true -> race guard MUST cancel the stale revision
    resolveSchedule(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelSpy).toHaveBeenCalledWith(t.id, t.revision);
  });
});
