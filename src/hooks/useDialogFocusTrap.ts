import { useEffect, useRef, RefObject } from "react";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogStackEntry {
  token: symbol;
  suspendedRef: RefObject<boolean>;
}

const dialogStack: DialogStackEntry[] = [];

export function isElementVisibleForFocus(el: HTMLElement): boolean {
  if (!document.contains(el)) return false;
  if (el.hasAttribute("inert") || el.closest("[inert]")) return false;
  if (el.closest('[aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
    return false;
  }
  return el.getClientRects().length > 0;
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return (Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)) as HTMLElement[]).filter(
    isElementVisibleForFocus
  );
}

export function isTopDialog(token: symbol): boolean {
  for (let i = dialogStack.length - 1; i >= 0; i -= 1) {
    const entry = dialogStack[i];
    if (entry.suspendedRef.current) continue;
    return entry.token === token;
  }
  return false;
}

export interface DialogFocusTrapOptions {
  /** Focus the dialog container itself instead of the first focusable child (e.g. prevents Space triggering Close/Exit). */
  initialFocus?: "first" | "container";
  /** Optional Escape handler invoked only when this dialog is at the top of the stack. */
  onEscape?: () => void;
  /** Temporarily pause trapping while keeping the dialog mounted underneath another overlay/menu. */
  suspended?: boolean;
}

export function useDialogFocusTrap(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  fallbackFocusElementId?: string,
  options?: DialogFocusTrapOptions
) {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onEscapeRef = useRef(options?.onEscape);
  onEscapeRef.current = options?.onEscape;
  const suspendedRef = useRef(Boolean(options?.suspended));
  suspendedRef.current = Boolean(options?.suspended);
  const initialFocus = options?.initialFocus ?? "first";

  useEffect(() => {
    if (!isOpen) return;

    const token = Symbol("dialog");
    dialogStack.push({ token, suspendedRef });
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const timer = window.setTimeout(() => {
      if (suspendedRef.current || !isTopDialog(token)) return;
      const container = containerRef.current;
      if (!container) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && container.contains(active) && isElementVisibleForFocus(active)) {
        return;
      }
      if (initialFocus === "container") {
        container.focus();
        return;
      }
      const focusables = getFocusableElements(container);
      (focusables[0] || container).focus();
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (suspendedRef.current || !isTopDialog(token)) return;

      if (e.key === "Escape" && onEscapeRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onEscapeRef.current();
        return;
      }

      if (e.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!active || active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      const idx = dialogStack.findIndex((entry) => entry.token === token);
      if (idx !== -1) {
        dialogStack.splice(idx, 1);
      }
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === "function" && isElementVisibleForFocus(prev)) {
        prev.focus();
      } else if (fallbackFocusElementId) {
        document.getElementById(fallbackFocusElementId)?.focus();
      }
    };
  }, [isOpen, containerRef, fallbackFocusElementId, initialFocus]);
}

