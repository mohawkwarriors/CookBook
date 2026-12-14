import React, { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence, useMotionValue, animate as animateMotion, useReducedMotion } from "motion/react";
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
} from "lucide-react";
import { Ingredient, MeasurementSystem, Recipe } from "../types";
import { parseInstructionChapters, parseIngredientGroups } from "../lib/recipeComponents";
import { ComputedSchedule, formatClockTime, formatDurationShort } from "../lib/stepScheduler";
import { extractTimeInSeconds, playTimerChime, primeTimerChime } from "../lib/stepTimer";
import {
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
  getRecipeDefaultUnitSystem,
} from "../lib/ingredientMeasurements";
import {
  APPLE_FLUID_SPRING,
  APPLE_PROGRESS_SPRING,
  REDUCED_MOTION_TRANSITION,
} from "../lib/motionPresets";
import IngredientGroupCards from "./IngredientGroupCards";
import RollingNumber from "./RollingNumber";
import StepTimerPill from "./StepTimerPill";
import UnitSystemToggle from "./UnitSystemToggle";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

interface CookingModeProps {
  recipe: Recipe;
  servings: number;
  isOpen: boolean;
  unitSystem?: MeasurementSystem;
  onUnitSystemChange?: (system: MeasurementSystem) => void;
  completedSteps: Set<number>;
  completedIngredients: Set<number>;
  schedule?: ComputedSchedule | null;
  onToggleStepComplete: (stepIdx: number) => void;
  onToggleIngredientComplete: (ingIdx: number) => void;
  onClose: () => void;
}

export default function CookingMode({
  recipe,
  servings,
  isOpen,
  unitSystem: controlledUnitSystem,
  onUnitSystemChange,
  completedSteps,
  completedIngredients,
  schedule,
  onToggleStepComplete,
  onToggleIngredientComplete,
  onClose,
}: CookingModeProps) {
  const [currentStep, setCurrentStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [showIngredients, setShowIngredients] = useState(false);
  const [collapsedIngredientGroups, setCollapsedIngredientGroups] = useState<Set<string>>(new Set());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFinished, setIsFinished] = useState(false);
  const defaultUnitSystem = useMemo(
    () => getRecipeDefaultUnitSystem(recipe),
    [recipe]
  );
  const [internalUnitSystem, setInternalUnitSystem] = useState<MeasurementSystem>(defaultUnitSystem);
  const unitSystem = controlledUnitSystem ?? internalUnitSystem;
  const setUnitSystem = (next: MeasurementSystem) => {
    if (onUnitSystemChange) {
      onUnitSystemChange(next);
    } else {
      setInternalUnitSystem(next);
    }
  };

  const overlayRef = useRef<HTMLDivElement>(null);
  const stageScrollRef = useRef<HTMLDivElement>(null);
  const ingredientsDrawerRef = useRef<HTMLDivElement>(null);
  const ingredientsBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasIngredientsOpenRef = useRef(false);
  const isFinishedRef = useRef(isFinished);
  isFinishedRef.current = isFinished;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setCollapsedIngredientGroups(new Set());
    setCurrentStep(0);
    setIsFinished(false);
    setShowIngredients(false);
    setInternalUnitSystem(getRecipeDefaultUnitSystem(recipe));
  }, [recipe.id]);

  useEffect(() => {
    if (!isOpen) return;
    setCollapsedIngredientGroups(new Set());
    setShowIngredients(false);
    if (isFinishedRef.current) {
      setIsFinished(false);
      setCurrentStep(0);
    }
    if (stageScrollRef.current) {
      stageScrollRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  useBodyScrollLock(isOpen);

  // Move focus into CookingMode dialog on open and restore safely on close
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      const overlay = overlayRef.current;
      if (!overlay) return;
      const firstFocusable = overlay.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      (firstFocusable || overlay).focus();
    }, 30);

    return () => {
      clearTimeout(timer);
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === "function" && document.contains(prev) && prev.offsetParent !== null) {
        prev.focus();
      } else {
        document.getElementById("recipe-modal-overlay")?.focus();
      }
    };
  }, [isOpen]);

  // Focus management for slide-over Ingredients drawer
  useEffect(() => {
    if (!isOpen) {
      wasIngredientsOpenRef.current = false;
      return;
    }
    if (showIngredients) {
      wasIngredientsOpenRef.current = true;
      const timer = setTimeout(() => {
        const drawer = ingredientsDrawerRef.current;
        if (!drawer) return;
        const firstFocusable = drawer.querySelector<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        (firstFocusable || drawer).focus();
      }, 30);
      return () => clearTimeout(timer);
    } else if (wasIngredientsOpenRef.current) {
      wasIngredientsOpenRef.current = false;
      ingredientsBtnRef.current?.focus();
    }
  }, [isOpen, showIngredients]);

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

  const totalSteps = recipe.instructions.length;
  const activeStepMeta = parsedMethod.isMultiComponent
    ? parsedMethod.stepMetaByIndex.get(currentStep) || null
    : null;
  const currentInstruction = activeStepMeta
    ? activeStepMeta.text
    : recipe.instructions[currentStep] || "";
  const isCurrentCompleted = completedSteps.has(currentStep);
  const currentStepTiming = schedule?.stepByIndex.get(currentStep) ?? null;

  // Cook Well signature feature: match ingredients mentioned in the active step
  const stepIngredients = useMemo(() => {
    const lowerStep = currentInstruction.toLowerCase();
    const stopWords = new Set(["fresh", "large", "small", "medium", "chopped", "diced", "minced", "sliced", "ground", "dried", "extra", "virgin", "kosher", "sea", "black", "white", "red", "green", "yellow", "whole", "unsalted", "salted", "cold", "warm", "hot", "water", "or", "and", "of", "for", "to", "with", "in", "finely", "roughly", "thinly"]);

    const activeChapterKey = activeStepMeta?.chapterTitle.trim().toLowerCase() ?? null;
    const hasMatchingGroup =
      Boolean(activeChapterKey) &&
      parsedIngredients.isGrouped &&
      parsedIngredients.groups.some(
        (g) => g.title.trim().toLowerCase() === activeChapterKey
      );

    return recipe.ingredients
      .map((ing, idx) => ({
        ing,
        idx,
        displayName: parsedIngredients.displayNameByIndex.get(idx) ?? ing.name,
        groupTitle: parsedIngredients.groupTitleByIndex.get(idx)?.trim().toLowerCase() ?? null,
      }))
      .filter(({ displayName, groupTitle }) => {
        if (hasMatchingGroup && groupTitle !== activeChapterKey) {
          return false;
        }
        const cleaned = displayName.toLowerCase().replace(/[^a-z\s]/g, " ");
        const words = cleaned.split(/\s+/).filter((w) => w.length >= 3 && !stopWords.has(w));
        if (words.length === 0) return lowerStep.includes(cleaned.trim());
        return words.some((w) => {
          const stem = w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w;
          return lowerStep.includes(stem);
        });
      });
  }, [
    currentInstruction,
    recipe.ingredients,
    activeStepMeta,
    parsedIngredients.isGrouped,
    parsedIngredients.groups,
    parsedIngredients.displayNameByIndex,
    parsedIngredients.groupTitleByIndex,
  ]);

  const initialTime = extractTimeInSeconds(currentInstruction);
  const [timeLeft, setTimeLeft] = useState<number>(initialTime || 0);
  const [timerState, setTimerState] = useState<"idle" | "running" | "paused">("idle");
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    const newInitial = extractTimeInSeconds(currentInstruction);
    setTimeLeft(newInitial || 0);
    setTimerState("idle");
  }, [currentStep, currentInstruction]);

  useEffect(() => {
    if (timerState !== "running") {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    timerRef.current = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          setTimerState("idle");
          playTimerChime();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [timerState]);

  const handleTimerStart = (e: React.MouseEvent) => {
    e.stopPropagation();
    primeTimerChime();
    if (timeLeft === 0 && initialTime) {
      setTimeLeft(initialTime);
    }
    setTimerState("running");
  };

  const handleTimerPause = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTimerState("paused");
  };

  const handleTimerReset = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTimerState("idle");
    setTimeLeft(initialTime || 0);
  };

  const handlePrev = () => {
    if (isFinished) {
      setIsFinished(false);
      return;
    }
    if (currentStep > 0) {
      setDirection(-1);
      setCurrentStep((prev) => prev - 1);
    }
  };

  const handleNext = () => {
    if (currentStep < totalSteps - 1) {
      setDirection(1);
      setCurrentStep((prev) => prev + 1);
    } else {
      setIsFinished(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (showIngredients) setShowIngredients(false);
        else onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const scope = showIngredients ? ingredientsDrawerRef.current : overlayRef.current;
        if (!scope) return;
        const focusables = (
          Array.from(
            scope.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          ) as HTMLElement[]
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !scope.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !scope.contains(active)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      // Do not hijack step navigation while the Ingredients drawer is open
      if (showIngredients) return;

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      if (targetEl?.closest('input, textarea, select, [contenteditable="true"]')) return;

      if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === " ") {
        if (targetEl?.closest('button, a, input, textarea, select, [role="button"]')) return;
        e.preventDefault();
        handleNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, currentStep, totalSteps, showIngredients, isFinished]);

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
    if (showIngredients || e.touches.length !== 1) {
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
    if (!start || showIngredients || e.touches.length !== 1 || prefersReducedMotion) return;

    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;

    if (!start.axis) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      start.axis = Math.abs(dx) > Math.abs(dy) * 1.25 ? "x" : "y";
    }

    if (start.axis !== "x") return;

    const atStartEdge = currentStep === 0 && !isFinished && dx > 0;
    const atEndEdge = isFinished && dx < 0;
    const resistance = atStartEdge || atEndEdge ? 0.22 : 0.65;
    const clamped = Math.max(-110, Math.min(110, dx * resistance));
    swipeDragX.set(clamped);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || showIngredients || e.changedTouches.length !== 1) {
      touchStartRef.current = null;
      snapSwipeBack();
      return;
    }
    const deltaX = e.changedTouches[0].clientX - start.x;
    const deltaY = e.changedTouches[0].clientY - start.y;
    const wasHorizontal = start.axis === "x" || (Math.abs(deltaX) > 58 && Math.abs(deltaX) > Math.abs(deltaY) * 1.4);
    touchStartRef.current = null;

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
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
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

  const progressPercent = isFinished ? 100 : Math.round(((currentStep + 1) / Math.max(totalSteps, 1)) * 100);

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
      {/* Ultra-crisp Top Linear Progress Bar with Apple Spring */}
      <div className="h-1 w-full bg-secondary shrink-0 overflow-hidden">
        <motion.div
          className="h-full bg-primary"
          initial={{ width: 0 }}
          animate={{ width: `${progressPercent}%` }}
          transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_PROGRESS_SPRING}
        />
      </div>

      {/* Top Header */}
      <header className="min-h-14 sm:min-h-16 py-2 px-3 sm:px-6 border-b border-border/80 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 sm:w-9 sm:h-9 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer shrink-0"
            title="Exit Let's Cook Mode (Esc)"
            aria-label="Exit cooking mode"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex-1 min-w-0">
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
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-primary-dark dark:text-primary tabular-nums whitespace-nowrap">
                    Ready{" "}
                    {schedule.finishDayPrefix ? `${schedule.finishDayPrefix} ` : ""}
                    {formatClockTime(schedule.finishTime)}
                  </span>
                </>
              )}
            </div>
            <h2 className="text-sm font-medium text-muted-foreground truncate mt-0.5">
              {recipe.title}
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            ref={ingredientsBtnRef}
            type="button"
            onClick={() => setShowIngredients(!showIngredients)}
            className={`h-9 px-2.5 sm:px-3.5 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              showIngredients
                ? "bg-foreground text-background border-foreground"
                : "border-border text-foreground hover:bg-secondary"
            }`}
          >
            <ListChecks className="w-3.5 h-3.5 shrink-0" />
            <span>Ingredients</span>
            <span className="font-mono text-[11px] opacity-70 tabular-nums">{recipe.ingredients.length}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="hidden sm:flex w-9 h-9 rounded-full border border-border items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Step Stage — live mobile horizontal swipe + safe vertical scroll */}
      <div
        ref={stageScrollRef}
        className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain flex flex-col touch-pan-y"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        <motion.div
          style={prefersReducedMotion ? undefined : { x: swipeDragX }}
          className="my-auto shrink-0 w-full max-w-3xl mx-auto px-4 sm:px-8 py-5 sm:py-6 will-change-transform"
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
              <motion.div
                key="empty-steps"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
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
                    className="h-10 px-5 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 cursor-pointer"
                  >
                    Exit Cooking Mode
                  </button>
                </div>
              </motion.div>
            ) : !isFinished ? (
              <motion.div
                key={currentStep}
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: direction * 34 }}
                animate={{ opacity: 1, x: 0 }}
                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -direction * 34 }}
                transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_FLUID_SPRING}
                className="space-y-5 sm:space-y-8"
              >
                {/* Step Counter & Mark Complete Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                  <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
                    {activeStepMeta && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-accent-700 dark:text-primary text-xs font-semibold max-w-full">
                        <span className="font-mono text-[10px] uppercase tracking-wider shrink-0">
                          Part {activeStepMeta.chapterNumber}
                        </span>
                        <span className="opacity-50 shrink-0">·</span>
                        <span className="truncate">{activeStepMeta.chapterTitle}</span>
                      </span>
                    )}
                    <span className="font-mono text-xs font-medium uppercase tracking-widest text-muted-foreground tabular-nums">
                      Step {currentStep + 1} of {totalSteps}
                    </span>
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
                    onClick={() => onToggleStepComplete(currentStep)}
                    className={`h-9 px-3.5 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                      isCurrentCompleted
                        ? "bg-primary/15 border-primary text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${isCurrentCompleted ? "text-primary-dark" : ""}`} strokeWidth={2.5} />
                    <span>{isCurrentCompleted ? "Completed" : "Mark step done"}</span>
                  </button>
                </div>

                {/* Instruction Copy */}
                <p className="text-[22px] sm:text-3xl md:text-4xl font-medium text-foreground leading-[1.35] tracking-[-0.02em] break-words">
                  {currentInstruction}
                </p>

                {/* Step-Relevant Ingredients (Cook Well Signature Feature) */}
                {stepIngredients.length > 0 && (
                  <div className="space-y-2.5 pt-1 sm:pt-2">
                    <p className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Ingredients in this step
                    </p>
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
                            className={`w-full sm:w-auto flex sm:inline-flex items-start justify-between sm:justify-start gap-3 sm:gap-2.5 rounded-2xl border px-3.5 py-3 sm:py-2 min-h-11 sm:min-h-9 text-[15px] sm:text-sm leading-snug max-w-full text-left transition-all cursor-pointer ${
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

                {/* Built-in Step Timer Pill (synced Option A Apple Fluid animation) */}
                {initialTime !== null && (
                  <div className="pt-1 sm:pt-2 w-full">
                    <StepTimerPill
                      initialTime={initialTime}
                      timeLeft={timeLeft}
                      timerState={timerState}
                      size="lg"
                      onStart={handleTimerStart}
                      onPause={handleTimerPause}
                      onReset={handleTimerReset}
                    />
                  </div>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="celebration"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.25 }}
                className="text-center max-w-md mx-auto space-y-6"
              >
                <div className="w-16 h-16 rounded-full bg-primary/15 border border-primary/30 text-primary-dark flex items-center justify-center mx-auto">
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
                    onClick={() => {
                      setIsFinished(false);
                      setCurrentStep(0);
                    }}
                    className="h-11 px-5 rounded-full border border-border text-sm font-medium text-foreground hover:bg-secondary flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Start Over</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-11 px-6 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Utensils className="w-4 h-4" />
                    <span>Back to Recipe</span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>

      {/* Bottom Step Navigation Bar (Buttons + Mobile Swipe Counter) */}
      <footer className="border-t border-border/80 px-3 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:py-4 shrink-0 bg-background">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
            onClick={handlePrev}
            disabled={currentStep === 0 && !isFinished}
            className="h-11 px-3.5 sm:px-5 rounded-full border border-border text-sm font-medium text-foreground hover:bg-secondary disabled:opacity-30 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span className="sm:hidden">Prev</span>
            <span className="hidden sm:inline">Previous</span>
          </motion.button>

          {/* Compact Mobile Rolling Step Counter + Swipe Cue */}
          {!isFinished && totalSteps > 0 && (
            <div className="sm:hidden flex flex-col items-center leading-tight">
              <span className="font-mono text-xs font-medium text-foreground tabular-nums whitespace-nowrap inline-flex items-center gap-1">
                <RollingNumber
                  value={currentStep + 1}
                  reducedMotion={prefersReducedMotion}
                  className="font-mono text-xs font-semibold tabular-nums"
                />
                <span className="text-muted-foreground">/ {totalSteps}</span>
              </span>
              <span className="text-[10px] text-muted-foreground/75">Swipe or tap</span>
            </div>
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
                  onClick={() => {
                    setIsFinished(false);
                    setDirection(idx > currentStep ? 1 : -1);
                    setCurrentStep(idx);
                  }}
                  className="p-2 -my-1.5 inline-flex items-center justify-center cursor-pointer group"
                  title={`Step ${idx + 1}`}
                  aria-label={`Go to step ${idx + 1}`}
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
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
              onClick={handleNext}
              className="h-11 px-4 sm:px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium transition-opacity flex items-center gap-1.5 cursor-pointer shrink-0"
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
            </motion.button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium cursor-pointer shrink-0"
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
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowIngredients(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
            />
            <motion.div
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
              <div className="min-h-14 sm:min-h-16 py-2.5 px-5 border-b border-border space-y-2.5 shrink-0">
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
                        className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer px-2.5 py-2 rounded-full hover:bg-secondary"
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
                      className="w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                      aria-label="Close ingredients"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <UnitSystemToggle
                    value={unitSystem}
                    onChange={setUnitSystem}
                    defaultSystem={defaultUnitSystem}
                    size="sm"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                    {completedIngredients.size} / {recipe.ingredients.length} checked
                  </span>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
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
                          className="w-full flex items-start justify-between gap-3 py-3.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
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
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
