import { useState, useEffect, useCallback } from "react";

export type BackgroundTab = "recipes" | "mealPlan";

export type AppRoute =
  | { kind: "home" }
  | { kind: "recipe"; param: string; cook: boolean; backgroundTab: BackgroundTab }
  | { kind: "collection"; param: string }
  | { kind: "planner" }
  | { kind: "builder" }
  | { kind: "add"; initialQuery?: string }
  | { kind: "edit"; param: string }
  | { kind: "rootFallback"; param: string };

export interface NavigateOptions {
  replace?: boolean;
  backgroundTab?: BackgroundTab;
}

interface RouterHistoryState {
  internal?: boolean;
  backgroundTab?: BackgroundTab;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parsePathname(pathnameWithSearch: string, state?: unknown): AppRoute {
  const qIdx = pathnameWithSearch.indexOf("?");
  const rawPathname = qIdx === -1 ? pathnameWithSearch : pathnameWithSearch.slice(0, qIdx);
  const rawSearch = qIdx === -1 ? "" : pathnameWithSearch.slice(qIdx + 1);

  const normalized = rawPathname.replace(/\/+$/, "") || "/";
  const segments = normalized === "/" ? [] : normalized.slice(1).split("/").map(safeDecodeSegment);
  const bgTab: BackgroundTab =
    state && typeof state === "object" && (state as RouterHistoryState).backgroundTab === "mealPlan"
      ? "mealPlan"
      : "recipes";

  if (segments.length === 0) {
    return { kind: "home" };
  }

  const head = segments[0].toLowerCase();

  if (head === "recipe" && segments.length >= 2 && segments[1]) {
    const isCook = segments.length >= 3 && segments[2].toLowerCase() === "cook";
    return {
      kind: "recipe",
      param: segments[1],
      cook: isCook,
      backgroundTab: bgTab,
    };
  }

  if (head === "collections" && segments.length >= 2 && segments[1]) {
    return {
      kind: "collection",
      param: segments[1],
    };
  }

  if (head === "planner" && segments.length === 1) {
    return { kind: "planner" };
  }

  if (head === "builder" && segments.length === 1) {
    return { kind: "builder" };
  }

  if (head === "add" && segments.length === 1) {
    let initialQuery = "";
    if (rawSearch) {
      try {
        initialQuery = (new URLSearchParams(rawSearch).get("q") || "").trim();
      } catch {
        initialQuery = "";
      }
    }
    return initialQuery ? { kind: "add", initialQuery } : { kind: "add" };
  }

  if (head === "edit" && segments.length >= 2 && segments[1]) {
    return { kind: "edit", param: segments[1] };
  }

  // Support single-segment root shorthand like /Focaccia -> resolved against recipes in App
  if (segments.length === 1 && segments[0]) {
    return { kind: "rootFallback", param: segments[0] };
  }

  return { kind: "rootFallback", param: segments.join("/") };
}

export function buildRecipePath(slug: string, cook = false): string {
  const encoded = encodeURIComponent(slug);
  return cook ? `/recipe/${encoded}/cook` : `/recipe/${encoded}`;
}

export function buildCollectionPath(slug: string): string {
  return `/collections/${encodeURIComponent(slug)}`;
}

export function buildEditRecipePath(slug: string): string {
  return `/edit/${encodeURIComponent(slug)}`;
}

export function buildDiscoverSearchPath(query?: string): string {
  const trimmed = (query || "").trim();
  return trimmed ? `/add?q=${encodeURIComponent(trimmed)}` : "/add";
}

export function useAppRoute() {
  const [route, setRoute] = useState<AppRoute>(() => {
    if (typeof window === "undefined") return { kind: "home" };
    return parsePathname(
      `${window.location.pathname}${window.location.search}`,
      window.history.state
    );
  });

  const [hasInternalHistory, setHasInternalHistory] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return Boolean((window.history.state as RouterHistoryState | null)?.internal);
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = (e: PopStateEvent) => {
      setRoute(
        parsePathname(`${window.location.pathname}${window.location.search}`, e.state)
      );
      setHasInternalHistory(Boolean((e.state as RouterHistoryState | null)?.internal));
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigate = useCallback((path: string, options?: NavigateOptions) => {
    if (typeof window === "undefined") return;
    const targetPath = path.startsWith("/") ? path : `/${path}`;
    const state: RouterHistoryState = {
      internal: options?.replace
        ? Boolean((window.history.state as RouterHistoryState | null)?.internal)
        : true,
      backgroundTab: options?.backgroundTab,
    };

    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (options?.replace || currentFull === targetPath) {
      window.history.replaceState(state, "", targetPath);
    } else {
      window.history.pushState(state, "", targetPath);
      setHasInternalHistory(true);
    }

    setRoute(parsePathname(targetPath, state));
  }, []);

  const goBackOr = useCallback(
    (fallbackPath: string) => {
      if (typeof window === "undefined") return;
      if (hasInternalHistory && window.history.length > 1) {
        window.history.back();
      } else {
        navigate(fallbackPath, { replace: true });
      }
    },
    [hasInternalHistory, navigate]
  );

  return {
    route,
    navigate,
    goBackOr,
    hasInternalHistory,
  };
}
