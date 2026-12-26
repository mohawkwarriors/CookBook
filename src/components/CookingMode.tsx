import React, { memo, useState, useEffect, useRef, useMemo, useCallback, useSyncExternalStore } from "react";
import { m, AnimatePresence, useMotionValue, animate as animateMotion, useReducedMotion } from "motion/react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCircle2,
  RotateCcw,
  Clock,
  ListChecks,
  Maximize2,
  Minimize2,
  Utensils,
  StickyNote,
  BellRing,
  ListOrdered,
} from "lucide-react";
import { Ingredient, MeasurementSystem, Recipe } from "../types";
import {
  parseInstructionChapters,
  parseIngredientGroups,
  normalizeComponentKey,
} from "../lib/recipeComponents";
import { ComputedSchedule, formatClockTime, formatDurationShort } from "../lib/stepScheduler";
import { extractAllStepTimers, formatTimerSeconds } from "../lib/stepTimer";
import {
  convertStepTemperatures,
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
  getRecipeDefaultUnitSystem,
} from "../lib/ingredientMeasurements";
import { parseDisplayNotes } from "../lib/recipeNotes";
import {
  buildRecipeKey,
  computeRemainingSeconds,
  getActiveTimersSnapshot,
  resetTimer,
  subscribeActiveTimers,
} from "../lib/timerStore";
import {
  APPLE_FLUID_SPRING,
  APPLE_PROGRESS_SPRING,
  REDUCED_MOTION_TRANSITION,
} from "../lib/motionPresets";
import IngredientGroupCards from "./IngredientGroupCards";
import { StepTimerContainer } from "./InstructionStep";
import RollingNumber from "./RollingNumber";
import UnitSystemToggle from "./UnitSystemToggle";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { useWakeLock } from "../hooks/useWakeLock";

interface CookingModeProps {
  recipe: Recipe;
  recipePath?: string;
  servings: number;
  isOpen: boolean;
  unitSystem?: MeasurementSystem;
  onUnitSystemChange?: (system: MeasurementSystem) => void;
  completedSteps: Set<number>;
  completedIngredients: Set<number>;
  schedule?: ComputedSchedule | null;
  onToggleStepComplete: (stepIdx: number) => void;
  onToggleIngredientComplete: (ingIdx: number) => void;
  onResetProgress?: () => void;
  onClose: () => void;
}

const STOP_WORDS = new Set([
  "fresh",
  "large",
  "small",
  "medium",
  "chopped",
  "diced",
  "minced",
  "sliced",
  "ground",
  "dried",
  "extra",
  "virgin",
  "kosher",
  "sea",
  "black",
  "white",
  "red",
  "green",
  "yellow",
  "whole",
  "unsalted",
  "salted",
  "cold",
  "warm",
  "hot",
  "or",
  "and",
  "of",
  "for",
  "to",
  "with",
  "in",
  "finely",
  "roughly",
  "thinly",
  "optional",
  "taste",
  "needed",
  "divided",
  "plus",
  "room",
  "temperature",
]);

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesWholeWord(haystack: string, word: string): boolean {
  const trimmed = word.trim();
  if (!trimmed) return false;
  const stem = trimmed.endsWith("s") && trimmed.length > 4 ? trimmed.slice(0, -1) : trimmed;
  const re = new RegExp(`\\b${escapeRegex(stem)}(?:s|es)?\\b`, "i");
  return re.test(haystack);
}

function getStepStorageKey(recipeKey: string): string {
  return `cookbook_cook_step_${recipeKey}`;
}

function readInitialStepFromUrlOrStorage(recipeKey: string, totalSteps: number): number {
  if (totalSteps <= 0 || typeof window === "undefined") return 0;
  try {
    const params = new URLSearchParams(window.location.search);
    const urlStep = Number(params.get("step"));
    if (Number.isInteger(urlStep) && urlStep >= 1 && urlStep <= totalSteps) {
      return urlStep - 1;
    }
  } catch {
    // ignore URL parse errors
  }
  try {
    const raw = sessionStorage.getItem(getStepStorageKey(recipeKey));
    if (raw !== null) {
      const saved = Number(raw);
      if (Number.isInteger(saved) && saved >= 0 && saved < totalSteps) {
        return saved;
      }
    }
  } catch {
    // ignore sessionStorage errors
  }
  return 0;
}

const EMPTY_TIMERS: ReturnType<typeof getActiveTimersSnapshot> = [];

interface ActiveTimersBarProps {
  recipeKey: string;
  currentStep: number;
  totalSteps: number;
  onJumpToStep: (stepIdx: number) => void;
}

/**
 * Isolated subscriber for all running/paused/done timers across steps so 1s ticks
 * never re-render the rest of CookingMode while keeping off-screen timers visible.
 */
const ActiveTimersBar = memo(function ActiveTimersBar({
  recipeKey,
  currentStep,
  totalSteps,
  onJumpToStep,
}: ActiveTimersBarProps) {
  const activeTimers = useSyncExternalStore(
    subscribeActiveTimers,
    getActiveTimersSnapshot,
    () => EMPTY_TIMERS
  );

  // Show timers from other steps of this recipe, plus ANY done timer (even on current step)
  // and any running/done timers from other recipes so cooks never lose track of a pot.
  const visibleTimers = useMemo(
    () =>
      activeTimers.filter((t) => {
        if (t.state === "done") return true;
        if (t.recipeKey !== recipeKey) return true;
        return t.stepIdx !== currentStep;
      }),
    [activeTimers, recipeKey, currentStep]
  );

  if (visibleTimers.length === 0) return null;

  return (
    <div
      className="border-b border-border/70 bg-secondary/40 px-safe-3 sm:px-safe-6 py-1.5 shrink-0"
      aria-label="Active timers"
    >
      <div className="max-w-3xl mx-auto flex items-center gap-2 overflow-x-auto no-scrollbar">
        {visibleTimers.map((timer) => {
          const isDone = timer.state === "done";
          const isSameRecipe = timer.recipeKey === recipeKey;
          const canJump = isSameRecipe && timer.stepIdx >= 0 && timer.stepIdx < totalSteps;
          const remaining = computeRemainingSeconds(timer);
          const trimmedAction = (timer.actionLabel || "").trim();
          const isGenericStepLabel = /^step\s+\d+$/i.test(trimmedAction);
          const sameRecipeLabel =
            !trimmedAction || isGenericStepLabel
              ? `Step ${timer.stepIdx + 1}`
              : `Step ${timer.stepIdx + 1} · ${trimmedAction}`;

          return (
            <div
              key={timer.id}
              role={isDone ? "status" : undefined}
              aria-live={isDone ? "assertive" : undefined}
              className={`shrink-0 inline-flex items-center gap-1 rounded-full border pl-3 pr-1.5 text-xs font-medium ${
                isDone
                  ? "border-emerald-400/80 bg-emerald-50 text-emerald-900 dark:border-emerald-700/80 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "border-primary/40 bg-card text-foreground"
              }`}
            >
              {isDone ? (
                <BellRing className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 text-primary-dark dark:text-primary shrink-0" />
              )}

              {canJump ? (
                <button
                  type="button"
                  onClick={() => onJumpToStep(timer.stepIdx)}
                  className="inline-flex items-center gap-1.5 min-h-11 lg:min-h-0 lg:py-1.5 [@media(pointer:coarse)]:min-h-11 pr-1.5 cursor-pointer hover:underline focus-visible:outline-2 focus-visible:outline-ring rounded"
                  title={`Jump to Step ${timer.stepIdx + 1}`}
                >
                  <span className="truncate max-w-[10rem]">{sameRecipeLabel}</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {isDone ? "Done" : formatTimerSeconds(remaining)}
                  </span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 min-h-11 lg:min-h-0 lg:py-1.5 [@media(pointer:coarse)]:min-h-11 pr-1.5">
                  <span className="truncate max-w-[10rem]">
                    {timer.recipeTitle} · {trimmedAction || `Step ${timer.stepIdx + 1}`}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {isDone ? "Done" : formatTimerSeconds(remaining)}
                  </span>
                </span>
              )}

              {isDone && (
                <button
                  type="button"
                  onClick={() => resetTimer(timer.id)}
                  className="min-w-11 min-h-11 lg:min-w-7 lg:min-h-7 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 -mr-1 rounded-full flex items-center justify-center hover:bg-emerald-200/70 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer"
                  aria-label={`Dismiss ${sameRecipeLabel} timer`}
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

export default function CookingMode({
  recipe,
  recipePath,
  servings,
  isOpen,
  unitSystem: controlledUnitSystem,
  onUnitSystemChange,
  completedSteps,
  completedIngredients,
  schedule,
  onToggleStepComplete,
  onToggleIngredientComplete,
  onResetProgress,
  onClose,
}: CookingModeProps) {
  const { recipeKey } = useMemo(
    () => buildRecipeKey(recipe.id, recipe.title || "Cookbook"),
    [recipe.id, recipe.title]
  );
  const totalSteps = recipe.instructions.length;

  const [currentStep, setCurrentStep] = useState<number>(() =>
    readInitialStepFromUrlOrStorage(recipeKey, totalSteps)
  );
  const [direction, setDirection] = useState(1);
  const [showIngredients, setShowIngredients] = useState(false);
  const [showStepJumper, setShowStepJumper] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [collapsedIngredientGroups, setCollapsedIngredientGroups] = useState<Set<string>>(new Set());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFinished, setIsFinished] = useState(false);

  const canFullscreen =
    typeof document !== "undefined" &&
    typeof document.documentElement?.requestFullscreen === "function" &&
    document.fullscreenEnabled !== false;

  const defaultUnitSystem = useMemo(
    () => getRecipeDefaultUnitSystem(recipe),
    [recipe]
  );
  const [internalUnitSystem, setInternalUnitSystem] = useState<MeasurementSystem>(defaultUnitSystem);
  const unitSystem = controlledUnitSystem ?? internalUnitSystem;
  const setUnitSystem = useCallback(
    (next: MeasurementSystem) => {
      if (onUnitSystemChange) {
        onUnitSystemChange(next);
      } else {
        setInternalUnitSystem(next);
      }
    },
    [onUnitSystemChange]
  );

  const overlayRef = useRef<HTMLDivElement>(null);
  const stageScrollRef = useRef<HTMLDivElement>(null);
  const ingredientsDrawerRef = useRef<HTMLDivElement>(null);
  const stepJumperRef = useRef<HTMLDivElement>(null);
  const notesDrawerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Restore saved step when recipe identity changes
  const prevRecipeKeyRef = useRef(recipeKey);
  useEffect(() => {
    if (prevRecipeKeyRef.current !== recipeKey) {
      prevRecipeKeyRef.current = recipeKey;
      setCollapsedIngredientGroups(new Set());
      setCurrentStep(readInitialStepFromUrlOrStorage(recipeKey, totalSteps));
      setIsFinished(false);
      setShowIngredients(false);
      setShowStepJumper(false);
      setShowNotes(false);
      setInternalUnitSystem(getRecipeDefaultUnitSystem(recipe));
    }
  }, [recipeKey, totalSteps, recipe]);

  // Clamp currentStep if instructions length shrinks
  useEffect(() => {
    if (totalSteps > 0 && currentStep >= totalSteps) {
      setCurrentStep(totalSteps - 1);
    }
  }, [totalSteps, currentStep]);

  // Persist currentStep to sessionStorage so exiting/re-entering or reloading resumes in place
  useEffect(() => {
    if (!isOpen || totalSteps === 0) return;
    try {
      sessionStorage.setItem(getStepStorageKey(recipeKey), String(currentStep));
    } catch {
      // ignore sessionStorage errors
    }
  }, [isOpen, recipeKey, currentStep, totalSteps]);

  useEffect(() => {
    if (!isOpen) return;
    setCollapsedIngredientGroups(new Set());
    setShowIngredients(false);
    setShowStepJumper(false);
    setShowNotes(false);
    if (stageScrollRef.current) {
      stageScrollRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  const hasSubOverlay = showIngredients || showStepJumper || showNotes;

  useBodyScrollLock(isOpen);

  // Focus container itself (not Exit X button) so pressing Space advances steps safely
  useDialogFocusTrap(isOpen, overlayRef, "recipe-modal-overlay", {
    initialFocus: "container",
    onEscape: () => onCloseRef.current(),
  });
  useDialogFocusTrap(isOpen && showIngredients, ingredientsDrawerRef, undefined, {
    onEscape: () => setShowIngredients(false),
  });
  useDialogFocusTrap(isOpen && showStepJumper, stepJumperRef, undefined, {
    onEscape: () => setShowStepJumper(false),
  });
  useDialogFocusTrap(isOpen && showNotes, notesDrawerRef, undefined, {
    onEscape: () => setShowNotes(false),
  });

  const parsedMethod = useMemo(
    () => parseInstructionChapters(recipe.instructions),
    [recipe.instructions]
  );

  const parsedIngredients = useMemo(
    () =>
      parseIngredientGroups(
        recipe.ingredients,
        parsedMethod.chapters.map((c) => c.title)
      ),
    [recipe.ingredients, parsedMethod.chapters]
  );

  const displayNotes = useMemo(
    () => parseDisplayNotes(recipe.notes, recipe.sourceUrl),
    [recipe.notes, recipe.sourceUrl]
  );

  const checkableIngredients = useMemo(() => {
    if (parsedIngredients.isGrouped) {
      return parsedIngredients.groups.flatMap((g) =>
        g.items.map((item) => ({
          ing: item.ingredient,
          idx: item.originalIdx,
          displayName: item.displayName,
          groupKey: normalizeComponentKey(g.title),
        }))
      );
    }
    return recipe.ingredients.map((ing, idx) => ({
      ing,
      idx,
      displayName: parsedIngredients.displayNameByIndex.get(idx) ?? ing.name,
      groupKey: null as string | null,
    }));
  }, [parsedIngredients, recipe.ingredients]);

  const totalCheckableIngredients = checkableIngredients.length;

  const activeStepMeta = parsedMethod.isMultiComponent
    ? parsedMethod.stepMetaByIndex.get(currentStep) || null
    : null;
  const currentInstruction = activeStepMeta
    ? activeStepMeta.text
    : recipe.instructions[currentStep] || "";
  const displayInstruction = useMemo(
    () => convertStepTemperatures(currentInstruction, unitSystem),
    [currentInstruction, unitSystem]
  );
  const currentStepTimers = useMemo(
    () => extractAllStepTimers(currentInstruction),
    [currentInstruction]
  );
  const isCurrentCompleted = completedSteps.has(currentStep);
  const currentStepTiming = schedule?.stepByIndex.get(currentStep) ?? null;

  // Match ingredients mentioned in the active step with whole-word regex & cross-group fallback
  const stepIngredients = useMemo(() => {
    if (!currentInstruction.trim()) return [];
    const activeChapterKey = activeStepMeta
      ? normalizeComponentKey(activeStepMeta.chapterTitle)
      : null;
    const hasMatchingGroup =
      Boolean(activeChapterKey) &&
      parsedIngredients.isGrouped &&
      parsedIngredients.groups.some(
        (g) => normalizeComponentKey(g.title) === activeChapterKey
      );

    const doesMatchStep = (displayName: string) => {
      const cleaned = displayName.toLowerCase().replace(/[^a-z\s]/g, " ").trim();
      if (!cleaned) return false;
      const words = cleaned.split(/\s+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
      if (words.length === 0) {
        return matchesWholeWord(currentInstruction, cleaned);
      }
      return words.some((w) => matchesWholeWord(currentInstruction, w));
    };

    const sameGroupMatches = checkableIngredients.filter(({ displayName, groupKey }) => {
      if (hasMatchingGroup && groupKey !== activeChapterKey) return false;
      return doesMatchStep(displayName);
    });

    if (!hasMatchingGroup) {
      return sameGroupMatches;
    }

    // Cross-group fallback: also include ingredients from other components explicitly named in this step
    const matchedIdx = new Set(sameGroupMatches.map((m) => m.idx));
    const crossGroupMatches = checkableIngredients.filter(({ idx, displayName, groupKey }) => {
      if (matchedIdx.has(idx) || groupKey === activeChapterKey) return false;
      const cleaned = displayName.toLowerCase().replace(/[^a-z\s]/g, " ").trim();
      if (!cleaned) return false;
      // Require full cleaned phrase or specific >=5-char ingredient word for cross-chapter matches
      if (matchesWholeWord(currentInstruction, cleaned)) return true;
      const specificWords = cleaned
        .split(/\s+/)
        .filter((w) => w.length >= 5 && !STOP_WORDS.has(w));
      return specificWords.some((w) => matchesWholeWord(currentInstruction, w));
    });

    return [...sameGroupMatches, ...crossGroupMatches];
  }, [currentInstruction, activeStepMeta, parsedIngredients.isGrouped, parsedIngredients.groups, checkableIngredients]);

  useWakeLock(isOpen);

  // Build valid /cook deep link with ?step=N, guarding against "/" -> "/cook" 404
  const normalizedRecipePath = recipePath ? recipePath.replace(/\/+$/, "") : "";
  const cookDeepLinkPath =
    normalizedRecipePath && normalizedRecipePath !== "/"
      ? `${normalizedRecipePath}/cook?step=${currentStep + 1}`
      : undefined;

  const jumpToStep = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= totalSteps) return;
      setIsFinished(false);
      setDirection(idx >= currentStep ? 1 : -1);
      setCurrentStep(idx);
      setShowStepJumper(false);
    },
    [currentStep, totalSteps]
  );

  const handlePrev = useCallback(() => {
    if (totalSteps === 0) return;
    if (isFinished) {
      setIsFinished(false);
      return;
    }
    if (currentStep > 0) {
      setDirection(-1);
      setCurrentStep((prev) => prev - 1);
    }
  }, [currentStep, isFinished, totalSteps]);

  const handleNext = useCallback(() => {
    if (totalSteps === 0) return;
    if (currentStep < totalSteps - 1) {
      setDirection(1);
      setCurrentStep((prev) => prev + 1);
    } else {
      setIsFinished(true);
    }
  }, [currentStep, totalSteps]);

  // Step navigation shortcuts (ArrowLeft/ArrowRight & Space; never hijack ArrowUp/ArrowDown scrolling)
  useEffect(() => {
    if (!isOpen || hasSubOverlay) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      if (targetEl?.closest('input, textarea, select, [contenteditable="true"]')) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === " ") {
        if (targetEl?.closest('button, a, input, textarea, select, [role="button"], [role="radio"]')) {
          return;
        }
        if (totalSteps > 0 && !isFinished) {
          e.preventDefault();
          handleNext();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, hasSubOverlay, handlePrev, handleNext, totalSteps, isFinished]);

  const prefersReducedMotion = Boolean(useReducedMotion());
  const swipeDragX = useMotionValue(0);
  const touchStartRef = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);

  const snapSwipeBack = () => {
    if (prefersReducedMotion) {
      swipeDragX.set(0);
      return;
    }
    animateMotion(swipeDragX, 0, APPLE_FLUID_SPRING);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (hasSubOverlay || totalSteps === 0 || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const targetEl = e.target instanceof HTMLElement ? e.target : null;
    if (targetEl?.closest('button, a, input, select, textarea, [role="button"], [role="radiogroup"]')) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      axis: null,
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || hasSubOverlay || e.touches.length !== 1) return;

    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;

    if (!start.axis) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.35 ? "x" : "y";
    }

    if (start.axis !== "x" || prefersReducedMotion) return;

    const atStartEdge = currentStep === 0 && !isFinished && dx > 0;
    const atEndEdge = isFinished && dx < 0;
    const resistance = atStartEdge || atEndEdge ? 0.22 : 0.65;
    const clamped = Math.max(-110, Math.min(110, dx * resistance));
    swipeDragX.set(clamped);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || hasSubOverlay || totalSteps === 0 || e.changedTouches.length !== 1) {
      touchStartRef.current = null;
      snapSwipeBack();
      return;
    }
    const deltaX = e.changedTouches[0].clientX - start.x;
    const deltaY = e.changedTouches[0].clientY - start.y;
    const lockedAxis = start.axis;
    touchStartRef.current = null;

    // Never hijack a gesture locked to vertical scroll
    if (lockedAxis === "y") {
      snapSwipeBack();
      return;
    }

    const wasHorizontal =
      lockedAxis === "x" ||
      (lockedAxis === null && Math.abs(deltaX) > 64 && Math.abs(deltaX) > Math.abs(deltaY) * 1.8);

    if (wasHorizontal && Math.abs(deltaX) > 58) {
      swipeDragX.set(0);
      if (deltaX < 0) handleNext();
      else handlePrev();
    } else {
      snapSwipeBack();
    }
  };

  const handleTouchCancel = () => {
    touchStartRef.current = null;
    snapSwipeBack();
  };

  const toggleFullscreen = () => {
    if (!canFullscreen) return;
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else if (typeof document.exitFullscreen === "function") {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  if (!isOpen) return null;

  const scaleRatio = servings / (recipe.servings || 1);
  const formatAmount = (amount: number) => {
    if (!amount) return "";
    const scaled = amount * scaleRatio;
    return parseFloat(scaled.toFixed(2)).toString();
  };
  const formatIngredientQty = (ing: Ingredient) =>
    formatIngredientMeasurement(ing, unitSystem, scaleRatio, defaultUnitSystem);

  const progressFraction =
    totalSteps === 0
      ? 0
      : isFinished
      ? 1
      : Math.min(1, Math.max(0, (currentStep + 1) / totalSteps));

  const checkedCheckableCount = checkableIngredients.reduce(
    (acc, item) => acc + (completedIngredients.has(item.idx) ? 1 : 0),
    0
  );

  const handleStartOver = () => {
    setIsFinished(false);
    setCurrentStep(0);
    try {
      sessionStorage.removeItem(getStepStorageKey(recipeKey));
    } catch {
      // ignore
    }
    onResetProgress?.();
  };

  return (
    <div
      ref={overlayRef}
      id="cooking-mode-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Cooking mode: ${recipe.title}`}
      tabIndex={-1}
      className="fixed inset-0 h-dvh z-[60] flex flex-col bg-background text-foreground select-none overflow-hidden pt-safe outline-none"
    >
      {/* Screen-reader live announcement of step transitions */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {totalSteps === 0
          ? "No steps listed"
          : isFinished
          ? `Finished cooking ${recipe.title}`
          : `Step ${currentStep + 1} of ${totalSteps}${
              activeStepMeta ? `, ${activeStepMeta.chapterTitle}` : ""
            }`}
      </div>

      {/* GPU-composited Top Linear Progress Bar */}
      <div className="h-1 w-full bg-secondary shrink-0 overflow-hidden">
        <m.div
          className="h-full w-full origin-left bg-primary"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: progressFraction }}
          transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_PROGRESS_SPRING}
        />
      </div>

      {/* Top Header (compact in mobile landscape, safe-area aware, zero 320px overlap) */}
      <header className="min-h-14 sm:min-h-16 [@media(max-height:480px)]:min-h-12 py-2 [@media(max-height:480px)]:py-1 px-safe-3 sm:px-safe-6 border-b border-border/80 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
            title="Exit Let's Cook Mode (Esc)"
            aria-label="Exit cooking mode"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex-1 min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-muted-foreground leading-tight">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground whitespace-nowrap">
                <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
                <span>Let&apos;s Cook</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums whitespace-nowrap">
                {servings} {servings === 1 ? "serving" : "servings"}
              </span>
              {schedule && (
                <span className="hidden min-[375px]:inline-flex items-center gap-1.5 min-w-0 truncate font-mono text-primary-dark dark:text-primary tabular-nums">
                  <span aria-hidden="true" className="text-muted-foreground">·</span>
                  <span className="truncate">
                    Ready {schedule.finishDayPrefix ? `${schedule.finishDayPrefix} ` : ""}
                    {formatClockTime(schedule.finishTime)}
                  </span>
                </span>
              )}
            </div>
            <h2 className="text-sm font-medium text-muted-foreground truncate mt-0.5 [@media(max-height:480px)]:hidden">
              {recipe.title}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {displayNotes.length > 0 && (
            <button
              type="button"
              aria-expanded={showNotes}
              aria-haspopup="dialog"
              onClick={() => setShowNotes((v) => !v)}
              className={`min-h-11 min-w-11 lg:min-h-0 lg:min-w-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-2.5 sm:px-3 rounded-full border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
                showNotes
                  ? "bg-foreground text-background border-foreground"
                  : "border-border text-foreground hover:bg-secondary"
              }`}
              title="Recipe notes and tips"
              aria-label="Recipe notes"
            >
              <StickyNote className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Notes</span>
            </button>
          )}

          <button
            type="button"
            aria-expanded={showIngredients}
            aria-haspopup="dialog"
            onClick={() => setShowIngredients((v) => !v)}
            className={`min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3 sm:px-3.5 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
              showIngredients
                ? "bg-foreground text-background border-foreground"
                : "border-border text-foreground hover:bg-secondary"
            }`}
          >
            <ListChecks className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden min-[360px]:inline">Ingredients</span>
            <span className="font-mono text-[11px] opacity-75 tabular-nums">
              {totalCheckableIngredients}
            </span>
          </button>

          {canFullscreen && (
            <button
              type="button"
              onClick={toggleFullscreen}
              className="hidden sm:flex min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full border border-border items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}
        </div>
      </header>

      {/* Persistent Active/Done Timers Bar across all steps (isolated 1s ticks) */}
      <ActiveTimersBar
        recipeKey={recipeKey}
        currentStep={currentStep}
        totalSteps={totalSteps}
        onJumpToStep={jumpToStep}
      />

      {/* Main Step Stage — live mobile horizontal swipe + safe vertical scroll */}
      <div
        ref={stageScrollRef}
        className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain flex flex-col touch-pan-y"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        <m.div
          style={prefersReducedMotion ? undefined : { x: swipeDragX }}
          className="my-auto shrink-0 w-full max-w-3xl mx-auto px-safe-4 sm:px-safe-8 py-5 sm:py-6 [@media(max-height:480px)]:py-2.5"
        >
          <AnimatePresence
            mode="wait"
            initial={false}
            onExitComplete={() => {
              if (stageScrollRef.current) {
                stageScrollRef.current.scrollTop = 0;
              }
            }}
          >
            {totalSteps === 0 ? (
              <m.div
                key="empty-steps"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                className="text-center py-12 space-y-4"
              >
                <p className="font-serif text-3xl font-semibold text-foreground">
                  No steps listed yet
                </p>
                <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                  This recipe doesn&apos;t have step-by-step instructions yet. You can still view the
                  ingredients drawer or exit cooking mode.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-11 px-5 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 cursor-pointer"
                  >
                    Exit Cooking Mode
                  </button>
                </div>
              </m.div>
            ) : !isFinished ? (
              <m.div
                key={currentStep}
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: direction * 28 }}
                animate={{
                  opacity: 1,
                  x: 0,
                  transition: prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_FLUID_SPRING,
                }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0, transition: { duration: 0.1 } }
                    : { opacity: 0, x: -direction * 22, transition: { duration: 0.14 } }
                }
                className="space-y-5 sm:space-y-7 [@media(max-height:480px)]:space-y-3"
              >
                {/* Step Counter & Mark Complete Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                  <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
                    {activeStepMeta && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-accent-700 dark:text-primary text-xs font-semibold max-w-full">
                        <span className="font-mono text-[11px] uppercase tracking-wider shrink-0">
                          Part {activeStepMeta.chapterNumber}
                        </span>
                        <span className="opacity-50 shrink-0">·</span>
                        <span className="truncate">{activeStepMeta.chapterTitle}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowStepJumper(true)}
                      className="inline-flex items-center gap-1.5 min-h-11 lg:min-h-0 [@media(pointer:coarse)]:min-h-11 font-mono text-xs font-medium uppercase tracking-widest text-muted-foreground hover:text-foreground tabular-nums cursor-pointer rounded-full px-3 py-2 -mx-2 hover:bg-secondary/70 transition-colors focus-visible:outline-2 focus-visible:outline-ring"
                      title="Jump to any step"
                    >
                      <span>
                        Step {currentStep + 1} of {totalSteps}
                      </span>
                      <ListOrdered className="w-3.5 h-3.5 opacity-70" />
                    </button>
                    {currentStepTiming && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border bg-secondary/60 text-xs font-mono font-medium text-foreground tabular-nums">
                        <Clock className="w-3 h-3 text-primary-dark dark:text-primary shrink-0" />
                        <span>
                          {currentStepTiming.isServeStep
                            ? `Ready · ${currentStepTiming.dayPrefix ? `${currentStepTiming.dayPrefix} · ` : ""}${currentStepTiming.formattedStart}`
                            : `Start ${currentStepTiming.dayPrefix ? `${currentStepTiming.dayPrefix} · ` : ""}${currentStepTiming.formattedStart}`}
                        </span>
                        {currentStepTiming.durationMinutes > 0 && (
                          <span className="text-muted-foreground">
                            · {currentStepTiming.isExplicit && !currentStepTiming.isOvernightEstimate ? "" : "~"}
                            {formatDurationShort(currentStepTiming.durationMinutes)}
                          </span>
                        )}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    aria-pressed={isCurrentCompleted}
                    onClick={() => onToggleStepComplete(currentStep)}
                    className={`min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3.5 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
                      isCurrentCompleted
                        ? "bg-primary/15 border-primary text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${isCurrentCompleted ? "text-primary-dark dark:text-primary" : ""}`} strokeWidth={2.5} />
                    <span>{isCurrentCompleted ? "Completed" : "Mark step done"}</span>
                  </button>
                </div>

                {/* Instruction Copy (compact in mobile landscape so ingredients & timer stay reachable) */}
                <p className="text-[22px] sm:text-3xl md:text-4xl [@media(max-height:480px)]:text-xl [@media(max-height:480px)]:leading-snug font-medium text-foreground leading-[1.35] tracking-[-0.02em] break-words">
                  {displayInstruction}
                </p>

                {/* Step-Relevant Ingredients + Inline Unit Toggle */}
                {stepIngredients.length > 0 && (
                  <div className="space-y-2.5 pt-1 sm:pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Ingredients in this step
                      </p>
                      <UnitSystemToggle
                        value={unitSystem}
                        onChange={setUnitSystem}
                        defaultSystem={defaultUnitSystem}
                        size="sm"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2.5 sm:gap-2">
                      {stepIngredients.map(({ ing, idx, displayName }) => {
                        const done = completedIngredients.has(idx);
                        const qtyText = formatIngredientQty(ing);
                        const cleanLabel = getCleanIngredientDisplayName(ing, displayName);
                        return (
                          <button
                            key={idx}
                            type="button"
                            aria-pressed={done}
                            onClick={() => onToggleIngredientComplete(idx)}
                            className={`w-full sm:w-auto flex sm:inline-flex items-start justify-between sm:justify-start gap-3 sm:gap-2.5 rounded-2xl border px-3.5 py-3 sm:py-2 min-h-11 text-[15px] sm:text-sm leading-snug max-w-full text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
                              done
                                ? "border-primary/40 bg-primary/10 text-muted-foreground line-through"
                                : "border-border bg-secondary/60 text-foreground hover:border-foreground/30"
                            }`}
                          >
                            <span className="flex items-start gap-2.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
                              <span
                                className={`w-[18px] h-[18px] sm:w-4 sm:h-4 mt-[2px] rounded-full shrink-0 flex items-center justify-center border ${
                                  done ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50"
                                }`}
                              >
                                {done && <Check className="w-3 h-3 sm:w-2.5 sm:h-2.5" strokeWidth={3} />}
                              </span>
                              <span className="font-medium min-w-0 break-words">{cleanLabel}</span>
                            </span>
                            {qtyText && (
                              <span className="font-mono text-sm leading-snug mt-[1px] font-medium text-foreground/80 tabular-nums whitespace-nowrap shrink-0 text-right">
                                {qtyText}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Isolated Multi-Timer Step Timer Pill (1s ticks never re-render CookingMode) */}
                {currentStepTimers.length > 0 && (
                  <div className="pt-1 sm:pt-2 w-full">
                    <StepTimerContainer
                      recipeId={recipe.id}
                      recipeTitle={recipe.title}
                      recipePath={cookDeepLinkPath}
                      stepIdx={currentStep}
                      stepNumber={currentStep + 1}
                      stepText={currentInstruction}
                      timers={currentStepTimers}
                      isStepCompleted={false}
                      size="lg"
                    />
                  </div>
                )}
              </m.div>
            ) : (
              <m.div
                key="celebration"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
                transition={{ duration: 0.2 }}
                className="text-center max-w-md mx-auto space-y-6"
              >
                <div className="w-16 h-16 rounded-full bg-primary/15 border border-primary/30 text-primary-dark dark:text-primary flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                    All {totalSteps} steps complete
                  </p>
                  <h3 className="font-serif text-4xl font-semibold tracking-tight text-foreground">
                    Time to eat.
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    You finished cooking <span className="text-foreground font-medium">{recipe.title}</span>.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
                  <button
                    type="button"
                    onClick={handleStartOver}
                    className="min-h-11 px-5 rounded-full border border-border text-sm font-medium text-foreground hover:bg-secondary flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Start Over</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-11 px-6 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Utensils className="w-4 h-4" />
                    <span>Back to Recipe</span>
                  </button>
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </m.div>
      </div>

      {/* Bottom Step Navigation Bar (preserves safe-area-inset-bottom across all breakpoints + compact landscape) */}
      <footer className="border-t border-border/80 px-safe-3 sm:px-safe-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pt-4 sm:pb-[max(1rem,env(safe-area-inset-bottom,0px))] [@media(max-height:480px)]:pt-1.5 [@media(max-height:480px)]:pb-[max(0.375rem,env(safe-area-inset-bottom,0px))] shrink-0 bg-background">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <m.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
            onClick={handlePrev}
            disabled={totalSteps === 0 || (currentStep === 0 && !isFinished)}
            className="min-h-11 px-3.5 sm:px-5 rounded-full border border-border text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-30 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span className="sm:hidden">Prev</span>
            <span className="hidden sm:inline">Previous</span>
          </m.button>

          {/* Compact Mobile Tappable Step Counter -> opens Step Jumper */}
          {!isFinished && totalSteps > 0 && (
            <button
              type="button"
              onClick={() => setShowStepJumper(true)}
              aria-haspopup="dialog"
              aria-expanded={showStepJumper}
              aria-label={`Step ${currentStep + 1} of ${totalSteps}. Tap to jump to any step.`}
              className="sm:hidden min-h-11 px-3 rounded-full hover:bg-secondary/70 flex flex-col items-center justify-center leading-tight cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="font-mono text-xs font-medium text-foreground tabular-nums whitespace-nowrap inline-flex items-center gap-1">
                <RollingNumber
                  value={currentStep + 1}
                  reducedMotion={prefersReducedMotion}
                  className="font-mono text-xs font-semibold tabular-nums"
                />
                <span className="text-muted-foreground">/ {totalSteps}</span>
              </span>
              <span className="text-[11px] text-muted-foreground/80">All steps</span>
            </button>
          )}

          {/* Compact Step Dots (Tablet/Desktop) with touch-friendly hit area */}
          <div className="hidden sm:flex items-center flex-wrap justify-center">
            {recipe.instructions.map((_, idx) => {
              const active = !isFinished && idx === currentStep;
              const done = completedSteps.has(idx);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => jumpToStep(idx)}
                  className="min-w-8 min-h-11 lg:min-w-0 lg:min-h-0 lg:p-2 [@media(pointer:coarse)]:min-w-9 [@media(pointer:coarse)]:min-h-11 -my-1.5 inline-flex items-center justify-center cursor-pointer group focus-visible:outline-2 focus-visible:outline-ring rounded-full"
                  title={`Step ${idx + 1}`}
                  aria-label={`Go to step ${idx + 1}`}
                  aria-current={active ? "step" : undefined}
                >
                  <span
                    className={`block h-2 rounded-full transition-all duration-300 ${
                      active
                        ? "w-6 bg-foreground"
                        : done
                        ? "w-2 bg-primary"
                        : "w-2 bg-border group-hover:bg-muted-foreground/50"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {totalSteps > 0 && !isFinished ? (
            <m.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
              onClick={handleNext}
              className="min-h-11 px-4 sm:px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium transition-opacity flex items-center gap-1.5 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
            >
              {currentStep === totalSteps - 1 ? (
                <span>Finish</span>
              ) : (
                <>
                  <span className="sm:hidden">Next</span>
                  <span className="hidden sm:inline">Next Step</span>
                </>
              )}
              {currentStep === totalSteps - 1 ? (
                <Check className="w-4 h-4 text-primary shrink-0" strokeWidth={2.5} />
              ) : (
                <ChevronRight className="w-4 h-4 shrink-0" />
              )}
            </m.button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
            >
              Done
            </button>
          )}
        </div>
      </footer>

      {/* Slide-Over Full Ingredients Drawer */}
      <AnimatePresence>
        {showIngredients && (
          <div className="fixed inset-0 z-[70] flex justify-end">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowIngredients(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
            />
            <m.div
              ref={ingredientsDrawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="All ingredients"
              tabIndex={-1}
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              className="relative w-full max-w-md bg-background border-l border-border h-full shadow-2xl flex flex-col z-10 pt-safe outline-none"
            >
              <div className="min-h-14 sm:min-h-16 py-2.5 px-safe-5 border-b border-border space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-foreground">All Ingredients</h3>
                    <p className="text-xs text-muted-foreground">
                      Scaled for {servings} {servings === 1 ? "serving" : "servings"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {parsedIngredients.isGrouped && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            collapsedIngredientGroups.size ===
                            parsedIngredients.groups.length
                          ) {
                            setCollapsedIngredientGroups(new Set());
                          } else {
                            setCollapsedIngredientGroups(
                              new Set(parsedIngredients.groups.map((g) => g.id))
                            );
                          }
                        }}
                        className="min-h-11 lg:min-h-0 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-2.5 py-2 rounded-full hover:bg-secondary"
                      >
                        {collapsedIngredientGroups.size ===
                        parsedIngredients.groups.length
                          ? "Expand all"
                          : "Collapse all"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowIngredients(false)}
                      className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                      aria-label="Close ingredients"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <UnitSystemToggle
                    value={unitSystem}
                    onChange={setUnitSystem}
                    defaultSystem={defaultUnitSystem}
                    size="sm"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {checkedCheckableCount} / {totalCheckableIngredients} checked
                  </span>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-safe-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
                {(() => {
                  const renderDrawerRow = (
                    ing: Recipe["ingredients"][number],
                    idx: number,
                    displayName: string
                  ) => {
                    const isDone = completedIngredients.has(idx);
                    const qtyText = formatIngredientQty(ing);
                    const cleanLabel = getCleanIngredientDisplayName(ing, displayName);
                    return (
                      <li key={idx}>
                        <button
                          type="button"
                          aria-pressed={isDone}
                          onClick={() => onToggleIngredientComplete(idx)}
                          className="w-full min-h-11 flex items-start justify-between gap-3 py-3.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
                        >
                          <span className="flex items-start gap-3 min-w-0 flex-1">
                            <span
                              className={`w-[18px] h-[18px] sm:w-4 sm:h-4 mt-[2px] rounded-full shrink-0 flex items-center justify-center border transition-colors ${
                                isDone
                                  ? "bg-primary border-primary text-primary-foreground"
                                  : "border-neutral-300 dark:border-neutral-600"
                              }`}
                            >
                              {isDone && <Check className="w-3 h-3 sm:w-2.5 sm:h-2.5" strokeWidth={3} />}
                            </span>
                            <span className={`text-[15px] sm:text-sm leading-snug break-words ${isDone ? "line-through text-muted-foreground" : "text-foreground"}`}>
                              {cleanLabel}
                            </span>
                          </span>
                          {qtyText && (
                            <span
                              className={`font-mono text-sm leading-snug mt-[1px] font-medium tabular-nums text-right whitespace-nowrap shrink-0 ${
                                isDone ? "text-muted-foreground" : "text-foreground/85"
                              }`}
                            >
                              {qtyText}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  };

                  if (!parsedIngredients.isGrouped) {
                    return (
                      <ul className="divide-y divide-border/70">
                        {recipe.ingredients.map((ing, idx) =>
                          renderDrawerRow(ing, idx, ing.name)
                        )}
                      </ul>
                    );
                  }

                  return (
                    <div className="py-1">
                      <IngredientGroupCards
                        groups={parsedIngredients.groups}
                        completedIngredients={completedIngredients}
                        collapsedGroups={collapsedIngredientGroups}
                        onToggleGroupCollapsed={(groupId) => {
                          setCollapsedIngredientGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(groupId)) next.delete(groupId);
                            else next.add(groupId);
                            return next;
                          });
                        }}
                        onToggleIngredient={onToggleIngredientComplete}
                        formatAmount={formatAmount}
                        formatIngredientQty={formatIngredientQty}
                        formatDisplayName={(name, ing) => getCleanIngredientDisplayName(ing, name)}
                        compact={true}
                      />
                    </div>
                  );
                })()}
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>

      {/* Quick Step Jumper Sheet */}
      <AnimatePresence>
        {showStepJumper && (
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowStepJumper(false)}
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
            />
            <m.div
              ref={stepJumperRef}
              role="dialog"
              aria-modal="true"
              aria-label="Jump to step"
              tabIndex={-1}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.2 }}
              className="relative w-full sm:max-w-lg max-h-[80dvh] rounded-t-2xl sm:rounded-2xl bg-background border border-border shadow-2xl flex flex-col z-10 outline-none overflow-hidden"
            >
              <div className="px-5 py-3 border-b border-border flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">All Steps</h3>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {completedSteps.size} of {totalSteps} marked complete
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStepJumper(false)}
                  className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                  aria-label="Close step list"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] space-y-1.5">
                {recipe.instructions.map((rawStep, idx) => {
                  const meta = parsedMethod.isMultiComponent
                    ? parsedMethod.stepMetaByIndex.get(idx)
                    : null;
                  const text = meta ? meta.text : rawStep;
                  const active = !isFinished && idx === currentStep;
                  const done = completedSteps.has(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => jumpToStep(idx)}
                      aria-current={active ? "step" : undefined}
                      className={`w-full min-h-11 p-3 rounded-xl border text-left flex items-start gap-3 transition-colors cursor-pointer ${
                        active
                          ? "border-foreground bg-secondary/80 text-foreground"
                          : "border-border/70 bg-card hover:bg-secondary/50 text-foreground"
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold tabular-nums ${
                          done
                            ? "bg-primary text-primary-foreground"
                            : active
                            ? "bg-foreground text-background"
                            : "bg-secondary text-foreground"
                        }`}
                      >
                        {done ? <Check className="w-3 h-3" strokeWidth={3} /> : idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 space-y-0.5">
                        {meta && (
                          <span className="block text-[11px] font-mono uppercase tracking-wider text-primary-dark dark:text-primary">
                            Part {meta.chapterNumber} · {meta.chapterTitle}
                          </span>
                        )}
                        <span
                          className={`block text-xs sm:text-sm leading-snug line-clamp-2 ${
                            done ? "line-through text-muted-foreground" : "text-foreground"
                          }`}
                        >
                          {convertStepTemperatures(text, unitSystem)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>

      {/* Recipe Notes Sheet */}
      <AnimatePresence>
        {showNotes && displayNotes.length > 0 && (
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowNotes(false)}
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
            />
            <m.div
              ref={notesDrawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Recipe notes and technique tips"
              tabIndex={-1}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.2 }}
              className="relative w-full sm:max-w-lg max-h-[80dvh] rounded-t-2xl sm:rounded-2xl bg-background border border-border shadow-2xl flex flex-col z-10 outline-none overflow-hidden"
            >
              <div className="px-5 py-3 border-b border-border flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <Utensils className="w-4 h-4 text-primary-dark dark:text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Notes &amp; Technique</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNotes(false)}
                  className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                  aria-label="Close notes"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]">
                <ul className="space-y-3 text-sm text-foreground/90 leading-relaxed">
                  {displayNotes.map((cleanNote, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                      <span>{convertStepTemperatures(cleanNote, unitSystem)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
