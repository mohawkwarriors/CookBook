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
});
