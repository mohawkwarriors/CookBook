import React, { Component, ComponentType, lazy, ReactNode } from "react";

const RELOAD_GUARD_KEY = "cookbook_chunk_reload_ts";
const RELOAD_COOLDOWN_MS = 15_000;

function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /Loading chunk [\d]+ failed/i.test(message) ||
    /ChunkLoadError/i.test(message) ||
    /error loading dynamically imported module/i.test(message)
  );
}

/**
 * Wraps React.lazy so stale-deploy ChunkLoadErrors (common after Cloudflare deploys
 * with an open PWA tab) perform at most one guarded reload instead of crashing.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  chunkKey: string
) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (error) {
      if (typeof window !== "undefined" && isChunkLoadError(error)) {
        try {
          const storageKey = `${RELOAD_GUARD_KEY}_${chunkKey}`;
          const lastReload = Number(sessionStorage.getItem(storageKey) || "0");
          const now = Date.now();
          if (!lastReload || now - lastReload > RELOAD_COOLDOWN_MS) {
            sessionStorage.setItem(storageKey, String(now));
            window.location.reload();
            return new Promise<{ default: T }>(() => {
              // Hang promise while reload is in flight so ErrorBoundary doesn't flash
            });
          }
        } catch {
          // Ignore sessionStorage errors and fall through to ErrorBoundary
        }
      }
      throw error;
    }
  });
}

interface ViewErrorBoundaryProps {
  children: ReactNode;
  fallbackLabel?: string;
  onReset?: () => void;
}

interface ViewErrorBoundaryState {
  hasError: boolean;
}

export class ViewErrorBoundary extends Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  declare props: ViewErrorBoundaryProps;
  declare setState: (state: Partial<ViewErrorBoundaryState>) => void;
  state: ViewErrorBoundaryState = { hasError: false };

  constructor(props: ViewErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(): ViewErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error("[Cookbook ViewErrorBoundary]", error);
  }

  handleRetry = () => {
    this.setState({ hasError: false });
    if (this.props.onReset) {
      this.props.onReset();
    } else if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="py-16 px-4 text-center space-y-3 border border-dashed border-border rounded-2xl bg-card/60">
          <p className="font-serif text-xl font-semibold text-foreground">
            Couldn&apos;t load {this.props.fallbackLabel || "this view"}
          </p>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">
            A newer version of Cookbook may have been deployed, or your connection dropped briefly.
          </p>
          <div className="pt-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 transition-opacity cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
