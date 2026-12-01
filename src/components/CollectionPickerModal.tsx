import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import { Plus, Check, FolderHeart } from "lucide-react";
import { Recipe, RecipeCollection } from "../types";

interface CollectionPickerModalProps {
  recipe: Recipe | null;
  anchorEl?: HTMLElement | null;
  collections: RecipeCollection[];
  validRecipeIds?: Set<string>;
  onClose: () => void;
  onToggleRecipeInCollection: (collectionId: string, recipeId: string) => Promise<void> | void;
  onCreateCollection: (name: string, initialRecipeId?: string) => Promise<void> | void;
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  origin: "top right" | "bottom right";
}

export default function CollectionPickerModal({
  recipe,
  anchorEl,
  collections,
  validRecipeIds,
  onClose,
  onToggleRecipeInCollection,
  onCreateCollection,
}: CollectionPickerModalProps) {
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [showCreateInput, setShowCreateInput] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isOpen = Boolean(recipe && recipe.id);

  useEffect(() => {
    if (!isOpen) {
      setShowCreateInput(false);
      setNewName("");
    }
  }, [isOpen, recipe?.id]);

  useEffect(() => {
    if (showCreateInput) {
      inputRef.current?.focus();
    }
  }, [showCreateInput]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setPosition(null);
      return;
    }

    const computePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 8;
      const gap = 6;
      const width = Math.min(280, vw - margin * 2);

      if (!anchorEl || !anchorEl.isConnected) {
        setPosition({
          top: Math.min(80, Math.max(margin, vh * 0.15)),
          left: Math.max(margin, Math.round((vw - width) / 2)),
          width,
          maxHeight: Math.min(360, vh - margin * 2),
          origin: "top right",
        });
        return;
      }

      const rect = anchorEl.getBoundingClientRect();
      const spaceBelow = vh - rect.bottom - gap - margin;
      const spaceAbove = rect.top - gap - margin;
      const measuredHeight = menuRef.current?.offsetHeight || 280;
      const openAbove = spaceBelow < Math.min(measuredHeight, 240) && spaceAbove > spaceBelow;

      const availableHeight = openAbove ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(180, Math.min(360, availableHeight));
      const clampedHeight = Math.min(measuredHeight, maxHeight);

      const rawLeft = rect.right - width;
      const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));
      const rawTop = openAbove ? rect.top - gap - clampedHeight : rect.bottom + gap;
      const top = Math.max(margin, Math.min(rawTop, vh - margin - Math.min(measuredHeight, maxHeight)));

      setPosition({
        top: Math.round(top),
        left: Math.round(left),
        width,
        maxHeight: Math.round(maxHeight),
        origin: openAbove ? "bottom right" : "top right",
      });
    };

    computePosition();

    const handleScrollOrResize = (e: Event) => {
      if (e.type === "scroll" && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      computePosition();
    };

    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [isOpen, anchorEl, collections.length, showCreateInput]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !recipe?.id) return;
    setIsCreating(true);
    try {
      await onCreateCollection(trimmed, recipe.id);
      setNewName("");
      setShowCreateInput(false);
    } finally {
      setIsCreating(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && recipe && (
        <>
          {/* Click-outside catcher (no dark modal backdrop — Android dropdown style) */}
          <div
            className="fixed inset-0 z-[70]"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-hidden="true"
          />

          <motion.div
            ref={menuRef}
            role="menu"
            aria-label={`Save ${recipe.title} to collection`}
            style={{
              position: "fixed",
              top: position?.top ?? -9999,
              left: position?.left ?? -9999,
              width: position?.width ?? 272,
              maxHeight: position?.maxHeight ?? 360,
              transformOrigin: position?.origin ?? "top right",
            }}
            initial={{ opacity: 0, scale: 0.92, y: position?.origin === "bottom right" ? 6 : -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: position?.origin === "bottom right" ? 4 : -4 }}
            transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="z-[75] rounded-2xl bg-card text-foreground border border-border/90 shadow-[0_10px_32px_rgba(0,0,0,0.22)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.55)] overflow-hidden flex flex-col outline-none"
          >
            {/* Compact Header Label */}
            <div className="px-3.5 pt-2.5 pb-2 border-b border-border/70 shrink-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Save to collection
              </p>
            </div>

            {/* Scrollable Android-style Checkable Menu Items */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1.5">
              {collections.length === 0 ? (
                <div className="py-5 px-4 text-center space-y-1">
                  <FolderHeart className="w-6 h-6 text-muted-foreground/45 mx-auto" />
                  <p className="text-xs font-medium text-foreground">No collections yet</p>
                  <p className="text-[11px] text-muted-foreground">
                    Create one below to organize recipes.
                  </p>
                </div>
              ) : (
                collections.map((col) => {
                  const isSaved = col.recipeIds.includes(recipe.id!);
                  const count = validRecipeIds
                    ? col.recipeIds.reduce((acc, id) => acc + (validRecipeIds.has(id) ? 1 : 0), 0)
                    : col.recipeIds.length;

                  return (
                    <button
                      key={col.id}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={isSaved}
                      onClick={() => onToggleRecipeInCollection(col.id, recipe.id!)}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                        isSaved
                          ? "bg-secondary/85 text-foreground"
                          : "hover:bg-secondary/55 text-foreground"
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center border shrink-0 transition-colors ${
                            isSaved
                              ? "bg-primary border-primary text-primary-foreground"
                              : "border-muted-foreground/45"
                          }`}
                        >
                          {isSaved && <Check className="w-3 h-3" strokeWidth={3} />}
                        </span>
                        <span className="text-sm font-medium truncate">{col.name}</span>
                      </span>
                      <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
                        {count}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer: "+ New collection" trigger or inline input */}
            <div className="border-t border-border/70 bg-secondary/35 shrink-0">
              {showCreateInput || collections.length === 0 ? (
                <form onSubmit={handleCreate} className="p-2 flex items-center gap-1.5">
                  <input
                    ref={inputRef}
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Collection name..."
                    maxLength={60}
                    className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-background border border-border text-sm sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
                  />
                  <button
                    type="submit"
                    disabled={!newName.trim() || isCreating}
                    className="h-9 px-3 rounded-xl bg-foreground text-background text-xs font-medium hover:opacity-85 disabled:opacity-40 transition-opacity flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-primary" strokeWidth={2.5} />
                    <span>Add</span>
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowCreateInput(true)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-xs font-medium text-foreground hover:bg-secondary/70 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-primary-dark shrink-0" />
                  <span>New collection</span>
                </button>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
