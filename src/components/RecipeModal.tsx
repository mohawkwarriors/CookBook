import React, { useState, useEffect, useRef, useMemo, Suspense, useSyncExternalStore } from "react";
import { motion, AnimatePresence, useMotionValue, useTransform, useReducedMotion } from "motion/react";
import {
  X,
  Clock,
  Calendar,
  Edit2,
  Trash2,
  Minus,
  Plus,
  Check,
  ChevronDown,
  ChevronRight,
  Play,
  ExternalLink,
  Utensils,
  Bookmark,
  Share2,
} from "lucide-react";
import { Recipe, MealPlanEntry, MeasurementSystem, Ingredient } from "../types";
import { formatLocalDateKey } from "../lib/dateKeys";
import InstructionStep from "./InstructionStep";
import RecipeIcon from "./RecipeIcon";
import StepScheduleBar from "./StepScheduleBar";
import IngredientGroupCards from "./IngredientGroupCards";
import UnitSystemToggle from "./UnitSystemToggle";
import RollingNumber from "./RollingNumber";
import AnimatedCheckCircle from "./AnimatedCheckCircle";
import {
  APPLE_EASE,
  APPLE_FLUID_SPRING,
  APPLE_POP_SPRING,
  REDUCED_MOTION_TRANSITION,
} from "../lib/motionPresets";
import { lazyWithRetry, ViewErrorBoundary } from "../lib/lazyWithRetry";

const CookingMode = lazyWithRetry(() => import("./CookingMode"), "cooking-mode");
import { formatTime, getMealTypeColor } from "../lib/utils";
import { parseInstructionChapters, parseIngredientGroups } from "../lib/recipeComponents";
import { parseDisplayNotes } from "../lib/recipeNotes";
import {
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
  getRecipeDefaultUnitSystem,
} from "../lib/ingredientMeasurements";
import {
  StepBlockItem,
  InstructionBlock,
  buildInstructionBlocks,
  analyzeRecipeSchedule,
  computeStepSchedule,
  buildTargetDate,
} from "../lib/stepScheduler";
import { buildRecipePath } from "../lib/router";
import {
  buildRecipeKey,
  hasRunningTimerForRecipe,
  subscribeRunningState,
} from "../lib/timerStore";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useWakeLock } from "../hooks/useWakeLock";

interface RecipeModalProps {
  recipe: Recipe | null;
  isOpen: boolean;
  isAdmin?: boolean;
  isBookmarked?: boolean;
  isBookmarkMenuOpen?: boolean;
  isSuspended?: boolean;
  isCookingModeOpen?: boolean;
  onCookingModeChange?: (open: boolean) => void;
  recipePath?: string;
  shareUrl?: string;
  onBookmark?: (recipe: Recipe, anchorEl?: HTMLElement | null) => void;
  onClose: () => void;
  onEdit: (recipe: Recipe) => void;
  onDelete: (id: string) => Promise<void>;
  onAddToCalendar: (entry: Omit<MealPlanEntry, "id">) => Promise<void>;
}

const formatIngredientName = (name: string) => {
  if (!name) return "";
  const lowerExceptions = ["and", "or", "with", "in", "of", "to", "for"];
  return name
    .toLowerCase()
    .split(" ")
    .map((word, index) => {
      if (index > 0 && lowerExceptions.includes(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
};

export default function RecipeModal({
  recipe,
  isOpen,
  isAdmin,
  isBookmarked = false,
  isBookmarkMenuOpen = false,
  isSuspended = false,
  isCookingModeOpen: controlledCookingModeOpen,
  onCookingModeChange,
  recipePath,
  shareUrl,
  onBookmark,
  onClose,
  onEdit,
  onDelete,
  onAddToCalendar,
}: RecipeModalProps) {
  const [servings, setServings] = useState<number>(4);
  const [unitSystem, setUnitSystem] = useState<MeasurementSystem>("volume");
  const [plannerDate, setPlannerDate] = useState("");
  const [plannerMeal, setPlannerMeal] = useState<"Breakfast" | "Lunch" | "Dinner" | "Snack">("Dinner");
  const [showPlannerBar, setShowPlannerBar] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [plannedSuccess, setPlannedSuccess] = useState(false);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [completedIngredients, setCompletedIngredients] = useState<Set<number>>(new Set());
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());
  const [collapsedIngredientGroups, setCollapsedIngredientGroups] = useState<Set<string>>(new Set());
  const [internalCookingModeOpen, setInternalCookingModeOpen] = useState(false);
  const isCookingModeOpen =
    controlledCookingModeOpen !== undefined ? controlledCookingModeOpen : internalCookingModeOpen;
  const setIsCookingModeOpen = (open: boolean) => {
    if (onCookingModeChange) {
      onCookingModeChange(open);
    } else {
      setInternalCookingModeOpen(open);
    }
  };
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const [isIngredientsCollapsed, setIsIngredientsCollapsed] = useState(false);
  const [ingScrollFade, setIngScrollFade] = useState({ top: false, bottom: false });
  const [isScheduleExpanded, setIsScheduleExpanded] = useState(false);
  const [targetTimeValue, setTargetTimeValue] = useState("");
  const [targetDayOffset, setTargetDayOffset] = useState<number>(0);
  const [scheduleNow, setScheduleNow] = useState<Date>(() => new Date());
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const ingredientsScrollRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());
  const bodyScrollY = useMotionValue(0);
  const heroParallaxY = useTransform(bodyScrollY, [0, 320], [0, 26]);
  const [showStickyTitle, setShowStickyTitle] = useState(false);

  useEffect(() => {
    setHeroImgFailed(false);
  }, [recipe?.imageUrl]);

  useEffect(() => {
    bodyScrollY.set(0);
    setShowStickyTitle(false);
    const el = bodyRef.current;
    if (!isOpen || !el) return;

    const handleScroll = () => {
      const top = el.scrollTop;
      bodyScrollY.set(top);
      setShowStickyTitle((prev) => {
        const next = top > 140;
        return prev === next ? prev : next;
      });
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, [isOpen, recipe?.id, bodyScrollY]);

  useBodyScrollLock(Boolean(isOpen && recipe));

  const effectiveRecipePath =
    recipePath || (recipe?.slug ? buildRecipePath(recipe.slug) : "/");
  const { recipeKey: activeTimerRecipeKey } = useMemo(
    () => buildRecipeKey(recipe?.id, recipe?.title || "Cookbook"),
    [recipe?.id, recipe?.title]
  );
  const hasRunningRecipeTimer = useSyncExternalStore(
    subscribeRunningState,
    () => Boolean(isOpen && recipe && hasRunningTimerForRecipe(activeTimerRecipeKey)),
    () => false
  );
  useWakeLock(hasRunningRecipeTimer);

  const parsedMethod = useMemo(
    () => parseInstructionChapters(recipe?.instructions ?? []),
    [recipe?.instructions]
  );

  const parsedIngredients = useMemo(
    () =>
      parseIngredientGroups(
        recipe?.ingredients ?? [],
        parsedMethod.chapters.map((c) => c.title)
      ),
    [recipe?.ingredients, parsedMethod.chapters]
  );

  const scheduleAnalysis = useMemo(
    () => (recipe ? analyzeRecipeSchedule(recipe, parsedMethod) : null),
    [recipe, parsedMethod]
  );

  const computedSchedule = useMemo(() => {
    if (!scheduleAnalysis?.isEligible || !targetTimeValue) return null;
    const targetDate = buildTargetDate(targetTimeValue, targetDayOffset, scheduleNow);
    if (!targetDate) return null;
    return computeStepSchedule(scheduleAnalysis, targetDate, scheduleNow);
  }, [scheduleAnalysis, targetTimeValue, targetDayOffset, scheduleNow]);

  const nextUpStepIdx = useMemo(() => {
    if (!scheduleAnalysis || !computedSchedule) return null;
    return scheduleAnalysis.orderedStepIndices.find((idx) => !completedSteps.has(idx)) ?? null;
  }, [scheduleAnalysis, computedSchedule, completedSteps]);

  const handleChangeScheduleTarget = (nextTime: string, nextDayOffset: number) => {
    setTargetTimeValue(nextTime);
    setTargetDayOffset(nextDayOffset);
    setScheduleNow(new Date());
    if (recipe?.id) {
      try {
        if (nextTime) {
          sessionStorage.setItem(
            `cookbook_schedule_${recipe.id}`,
            JSON.stringify({ timeValue: nextTime, dayOffset: nextDayOffset })
          );
        } else {
          sessionStorage.removeItem(`cookbook_schedule_${recipe.id}`);
        }
      } catch {
        // Ignore sessionStorage errors in restricted environments
      }
    }
  };

  const handleClearSchedule = () => {
    setTargetTimeValue("");
    setTargetDayOffset(0);
    if (recipe?.id) {
      try {
        sessionStorage.removeItem(`cookbook_schedule_${recipe.id}`);
      } catch {
        // Ignore sessionStorage errors
      }
    }
  };

  const scrollIngredientsToGroup = (chapterTitle: string) => {
    if (!parsedIngredients.isGrouped) return;
    const normalized = chapterTitle.trim().toLowerCase();
    const matchingGroup = parsedIngredients.groups.find(
      (g) => g.title.trim().toLowerCase() === normalized
    );
    if (!matchingGroup) return;

    const wasCollapsed = collapsedIngredientGroups.has(matchingGroup.id);
    if (wasCollapsed) {
      setCollapsedIngredientGroups((prev) => {
        const next = new Set(prev);
        next.delete(matchingGroup.id);
        return next;
      });
    }

    if (window.innerWidth < 768) return;
    const scrollEl = ingredientsScrollRef.current;
    if (!scrollEl) return;

    const doScroll = () => {
      if (scrollEl.scrollHeight <= scrollEl.clientHeight + 2) return;
      const target = scrollEl.querySelector<HTMLElement>(
        `[data-ing-group-id="${matchingGroup.id}"]`
      );
      if (!target) return;
      const targetTop = target.offsetTop - 8;
      scrollEl.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    };

    if (wasCollapsed) {
      setTimeout(doScroll, 80);
    } else {
      doScroll();
    }
  };

  const toggleIngredientGroupCollapsed = (groupId: string) => {
    setCollapsedIngredientGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleStepComplete = (stepIdx: number) => {
    setCompletedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepIdx)) next.delete(stepIdx);
      else next.add(stepIdx);
      return next;
    });
  };

  const toggleIngredientComplete = (ingIdx: number) => {
    setCompletedIngredients((prev) => {
      const next = new Set(prev);
      if (next.has(ingIdx)) next.delete(ingIdx);
      else next.add(ingIdx);
      return next;
    });
  };

  const toggleChapterCollapsed = (chapterId: string, chapterTitle: string) => {
    setCollapsedChapters((prev) => {
      const next = new Set(prev);
      const willExpand = next.has(chapterId);
      if (willExpand) {
        next.delete(chapterId);
        scrollIngredientsToGroup(chapterTitle);
      } else {
        next.add(chapterId);
      }
      return next;
    });
  };

  const activeRecipeKey = recipe?.id ?? recipe?.title ?? null;

  useEffect(() => {
    if (recipe && isOpen) {
      setServings(recipe.servings || 4);
      setUnitSystem(getRecipeDefaultUnitSystem(recipe));
      const todayStr = formatLocalDateKey(new Date());
      setPlannerDate(todayStr);
      setPlannedSuccess(false);
      setShowPlannerBar(false);
      setShowDeleteConfirm(false);
      setCompletedSteps(new Set());
      setCompletedIngredients(new Set());
      setCollapsedChapters(new Set());
      setCollapsedIngredientGroups(new Set());
      setInternalCookingModeOpen(false);
      setIsIngredientsCollapsed(false);
      setIsScheduleExpanded(false);
      setScheduleNow(new Date());
      setLinkCopied(false);

      let restoredTime = "";
      let restoredDay = 0;
      if (recipe.id) {
        try {
          const raw = sessionStorage.getItem(`cookbook_schedule_${recipe.id}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (
              parsed &&
              typeof parsed.timeValue === "string" &&
              /^\d{2}:\d{2}$/.test(parsed.timeValue)
            ) {
              restoredTime = parsed.timeValue;
              const d = Number(parsed.dayOffset);
              restoredDay = Number.isInteger(d) && d >= 0 && d <= 7 ? d : 0;
            }
          }
        } catch {
          // Ignore sessionStorage errors
        }
      }
      setTargetTimeValue(restoredTime);
      setTargetDayOffset(restoredDay);

      if (bodyRef.current) {
        bodyRef.current.scrollTop = 0;
      }
      if (ingredientsScrollRef.current) {
        ingredientsScrollRef.current.scrollTop = 0;
      }
    }
    // Depend on activeRecipeKey + isOpen (not `recipe` object identity) so live Firestore
    // snapshots never wipe in-progress servings or checked cooking steps mid-cook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRecipeKey, isOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleShareRecipe = async () => {
    if (!recipe) return;
    const targetUrl =
      shareUrl || (typeof window !== "undefined" ? window.location.href : "");
    if (!targetUrl) return;

    const isTouchDevice =
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(pointer: coarse)").matches;

    if (isTouchDevice) {
      try {
        await navigator.share({
          title: recipe.title,
          text: recipe.description || recipe.title,
          url: targetUrl,
        });
        return;
      } catch (err: any) {
        if (err?.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(targetUrl);
      setLinkCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setLinkCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Fallback for restricted clipboard contexts
      window.prompt("Copy recipe link:", targetUrl);
    }
  };

  // Refresh "now" every 30s while a step schedule is active
  useEffect(() => {
    if (!isOpen || !targetTimeValue) return;
    setScheduleNow(new Date());
    const interval = setInterval(() => {
      setScheduleNow(new Date());
    }, 30_000);
    return () => clearInterval(interval);
  }, [isOpen, targetTimeValue]);

  // Move focus into dialog on open and restore to trigger element on close
  useEffect(() => {
    if (!isOpen || !recipe) return;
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
      if (prev && typeof prev.focus === "function" && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isOpen, recipe?.id]);

  // Track overflow fades on the desktop Ingredients scroll pane
  useEffect(() => {
    if (!isOpen || !recipe) return;
    const el = ingredientsScrollRef.current;
    if (!el) return;

    const updateFade = () => {
      const hasOverflow = el.scrollHeight > el.clientHeight + 4;
      const top = hasOverflow && el.scrollTop > 4;
      const bottom =
        hasOverflow && el.scrollTop + el.clientHeight < el.scrollHeight - 4;
      setIngScrollFade((prev) =>
        prev.top === top && prev.bottom === bottom ? prev : { top, bottom }
      );
    };

    const raf = requestAnimationFrame(updateFade);
    const animTimer = setTimeout(updateFade, 230);
    el.addEventListener("scroll", updateFade, { passive: true });
    window.addEventListener("resize", updateFade);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateFade);
      ro.observe(el);
    }

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(animTimer);
      el.removeEventListener("scroll", updateFade);
      window.removeEventListener("resize", updateFade);
      if (ro) ro.disconnect();
    };
  }, [isOpen, recipe, parsedIngredients.isGrouped, collapsedIngredientGroups]);

  // Trap Tab focus inside dialog and close on Escape when no higher overlay is open
  useEffect(() => {
    if (!isOpen || isCookingModeOpen || isSuspended) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && overlayRef.current) {
        const focusables = (
          Array.from(
            overlayRef.current.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          ) as HTMLElement[]
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !overlayRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !overlayRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isCookingModeOpen, isSuspended, onClose]);

  const scaleRatio = servings / (recipe?.servings || 1);
  const defaultUnitSystem = useMemo(
    () => getRecipeDefaultUnitSystem(recipe),
    [recipe]
  );

  const formatAmount = (amount: number) => {
    if (!amount) return "";
    const scaled = amount * scaleRatio;
    return parseFloat(scaled.toFixed(2)).toString();
  };

  const formatIngredientQty = (ing: Ingredient) =>
    formatIngredientMeasurement(ing, unitSystem, scaleRatio, defaultUnitSystem);

  const formatCleanIngredientName = (displayName: string, ing: Ingredient) =>
    formatIngredientName(getCleanIngredientDisplayName(ing, displayName));

  const handlePlanMeal = async () => {
    if (!plannerDate || !recipe) return;
    setIsPlanning(true);
    try {
      await onAddToCalendar({
        date: plannerDate,
        mealType: plannerMeal,
        recipeId: recipe.id || "",
        recipeTitle: recipe.title,
        servings: servings,
      });
      setPlannedSuccess(true);
      setTimeout(() => {
        setPlannedSuccess(false);
        setShowPlannerBar(false);
      }, 1800);
    } catch (err) {
      console.error("Error adding to meal plan:", err);
    } finally {
      setIsPlanning(false);
    }
  };

  const handleDeleteClick = async () => {
    if (!recipe || !recipe.id) return;
    if (!showDeleteConfirm) {
      setShowDeleteConfirm(true);
      return;
    }
    setIsDeleting(true);
    try {
      await onDelete(recipe.id);
    } catch (err) {
      console.error("Error deleting recipe:", err);
    } finally {
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && recipe && (
        <motion.div
          ref={overlayRef}
          key="recipe-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recipe-modal-title"
          tabIndex={-1}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          id="recipe-modal-overlay"
          className="fixed inset-0 h-dvh z-50 flex flex-col bg-background overflow-hidden pt-safe print:bg-white outline-none"
        >
          {/* Cook Well Sticky Top Breadcrumb Bar with Apple iOS Large Title Collapse */}
          <header
            className={`sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-2 sm:gap-3 border-b px-3 sm:px-4 md:px-6 backdrop-blur-md transition-colors duration-300 print:hidden ${
              showStickyTitle
                ? "border-border/80 bg-background/92 shadow-[0_1px_0_rgba(0,0,0,0.03)]"
                : "border-border/40 bg-background/85"
            }`}
          >
            <nav
              aria-label="Breadcrumb"
              className={`${
                showDeleteConfirm ? "hidden sm:flex" : "flex"
              } min-w-0 flex-1 overflow-hidden items-center gap-1.5 text-sm`}
            >
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 py-2 -my-2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer font-medium"
              >
                Recipes
              </button>
              <motion.span
                initial={false}
                animate={{
                  opacity: showStickyTitle ? 1 : 0,
                  y: showStickyTitle || prefersReducedMotion ? 0 : 6,
                }}
                transition={
                  prefersReducedMotion
                    ? REDUCED_MOTION_TRANSITION
                    : { duration: 0.28, ease: APPLE_EASE }
                }
                aria-hidden={!showStickyTitle}
                className="min-w-0 flex items-center gap-1.5 overflow-hidden"
              >
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground/60" />
                <span className="truncate font-medium text-foreground">{recipe.title}</span>
              </motion.span>
            </nav>

            {showDeleteConfirm && (
              <span className="sm:hidden text-xs font-medium text-red-600 dark:text-red-400 truncate">
                Delete recipe?
              </span>
            )}

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 ml-auto">
              {shareUrl && (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
                  onClick={handleShareRecipe}
                  className={`${
                    showDeleteConfirm ? "hidden sm:inline-flex" : "inline-flex"
                  } items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors duration-200 cursor-pointer ${
                    linkCopied
                      ? "border-foreground bg-secondary text-foreground"
                      : "border-border bg-background text-foreground hover:bg-secondary"
                  }`}
                  title={linkCopied ? "Link copied" : "Share or copy recipe link"}
                  aria-label={linkCopied ? "Recipe link copied" : "Share recipe link"}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {linkCopied ? (
                      <motion.span
                        key="copied-icon"
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_POP_SPRING}
                        className="inline-flex items-center justify-center"
                      >
                        <Check className="w-3.5 h-3.5 text-primary-dark dark:text-primary" strokeWidth={2.75} />
                      </motion.span>
                    ) : (
                      <motion.span
                        key="share-icon"
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                        transition={{ duration: 0.16, ease: APPLE_EASE }}
                        className="inline-flex items-center justify-center"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <span className="hidden sm:inline">{linkCopied ? "Copied" : "Share"}</span>
                </motion.button>
              )}

              {onBookmark && (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
                  onClick={(e) => onBookmark(recipe, e.currentTarget)}
                  aria-haspopup="menu"
                  aria-expanded={isBookmarkMenuOpen}
                  className={`${
                    showDeleteConfirm ? "hidden sm:inline-flex" : "inline-flex"
                  } items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors duration-200 cursor-pointer ${
                    isBookmarked || isBookmarkMenuOpen
                      ? "border-foreground bg-secondary text-foreground"
                      : "border-border bg-background text-foreground hover:bg-secondary"
                  }`}
                  title={isBookmarked ? "Saved in collection" : "Save to collection"}
                  aria-label={isBookmarked ? "Saved in collection" : "Save to collection"}
                >
                  <motion.span
                    initial={false}
                    animate={
                      prefersReducedMotion
                        ? { scale: 1 }
                        : { scale: isBookmarked ? [1, 1.3, 0.94, 1] : 1 }
                    }
                    transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_POP_SPRING}
                    className="inline-flex items-center justify-center"
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${isBookmarked ? "fill-primary text-primary-dark dark:text-primary" : ""}`}
                    />
                  </motion.span>
                  <span className="hidden sm:inline">{isBookmarked ? "Saved" : "Save"}</span>
                </motion.button>
              )}

              <button
                type="button"
                onClick={() => setIsCookingModeOpen(true)}
                className={`${
                  showDeleteConfirm ? "hidden sm:inline-flex lg:hidden" : "inline-flex lg:hidden"
                } items-center gap-1.5 h-9 px-2.5 sm:px-4 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-all cursor-pointer active:scale-[0.98]`}
              >
                <Play className="w-3.5 h-3.5 fill-current text-primary" />
                <span className="sm:hidden">Cook</span>
                <span className="hidden sm:inline">Let&apos;s Cook</span>
              </button>

              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPlannerBar((v) => !v)}
                    className={`${
                      showDeleteConfirm ? "hidden sm:inline-flex" : "inline-flex"
                    } items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                      showPlannerBar
                        ? "border-foreground bg-secondary text-foreground"
                        : "border-border bg-background text-foreground hover:bg-secondary"
                    }`}
                    title="Add to Meal Plan"
                    aria-label="Add to Meal Plan"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Plan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onEdit(recipe)}
                    className={`${
                      showDeleteConfirm ? "hidden sm:inline-flex" : "inline-flex"
                    } items-center justify-center w-9 h-9 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer`}
                    title="Edit recipe"
                    aria-label="Edit recipe"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>

                  {showDeleteConfirm && (
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm(false)}
                      disabled={isDeleting}
                      className="inline-flex items-center justify-center h-9 px-3 rounded-full border border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDeleteClick}
                    disabled={isDeleting}
                    className={`inline-flex items-center justify-center h-9 rounded-full border transition-colors cursor-pointer ${
                      showDeleteConfirm
                        ? "px-3 border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 text-xs font-medium gap-1.5"
                        : "w-9 border-border text-muted-foreground hover:text-red-600 dark:hover:text-red-400 hover:bg-secondary"
                    }`}
                    title="Delete recipe"
                    aria-label={showDeleteConfirm ? "Confirm delete recipe" : "Delete recipe"}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {showDeleteConfirm && <span>{isDeleting ? "Deleting..." : "Confirm"}</span>}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                aria-label="Close recipe"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Collapsible Inline Meal Plan Bar */}
          <AnimatePresence>
            {showPlannerBar && isAdmin && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden border-b border-border bg-secondary/50 print:hidden shrink-0"
              >
                <div className="max-w-5xl mx-auto px-4 md:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Calendar className="w-3.5 h-3.5 text-foreground" />
                    <span>Schedule to Meal Planner ({servings} servings)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      aria-label="Meal plan date"
                      value={plannerDate}
                      onChange={(e) => setPlannerDate(e.target.value)}
                      className="h-10 sm:h-9 px-3 text-base sm:text-xs font-medium border border-border bg-background text-foreground rounded-full focus:outline-none focus:ring-2 focus:ring-ring/20"
                    />
                    <select
                      aria-label="Meal type"
                      value={plannerMeal}
                      onChange={(e) => setPlannerMeal(e.target.value as any)}
                      className="h-10 sm:h-9 px-3 text-base sm:text-xs font-medium border border-border bg-background text-foreground rounded-full focus:outline-none focus:ring-2 focus:ring-ring/20"
                    >
                      <option value="Breakfast">Breakfast</option>
                      <option value="Lunch">Lunch</option>
                      <option value="Dinner">Dinner</option>
                      <option value="Snack">Snack</option>
                    </select>
                    <button
                      type="button"
                      onClick={handlePlanMeal}
                      disabled={isPlanning || !plannerDate}
                      className="h-10 sm:h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 transition-opacity disabled:opacity-50 cursor-pointer"
                    >
                      {plannedSuccess ? "Added!" : isPlanning ? "Adding..." : "Add to Plan"}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Scrollable Editorial Body */}
          <div ref={bodyRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain print:overflow-visible">
            <motion.div
              id="recipe-modal-card"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_FLUID_SPRING}
              className="max-w-5xl mx-auto px-4 sm:px-6 md:px-8 pt-8 pb-[max(2.5rem,env(safe-area-inset-bottom,0px))] md:py-12 space-y-10 md:space-y-14"
            >
              {/* Hero Split */}
              <section className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-10 items-start">
                <div className="md:col-span-5">
                  <div className="aspect-[4/3] md:aspect-[4/5] w-full rounded-2xl overflow-hidden bg-muted border border-border/60">
                    <motion.div
                      style={prefersReducedMotion ? undefined : { y: heroParallaxY }}
                      className="w-full h-full will-change-transform"
                    >
                      {recipe.imageUrl && !heroImgFailed ? (
                        <img
                          src={recipe.imageUrl}
                          alt={recipe.title}
                          referrerPolicy="no-referrer"
                          onError={() => setHeroImgFailed(true)}
                          className="w-full h-full object-cover scale-[1.04]"
                        />
                      ) : (
                        <RecipeIcon recipe={recipe} variant="cover" className="w-full h-full" />
                      )}
                    </motion.div>
                  </div>
                </div>

                <div className="md:col-span-7 flex flex-col justify-center space-y-6 md:pt-2">
                  {/* Category & Cuisine Tags */}
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
                    {recipe.mealType && (
                      <span
                        className={`text-[11px] uppercase tracking-wider font-bold px-3 py-1 rounded-full shrink-0 ${getMealTypeColor(
                          recipe.mealType
                        )}`}
                      >
                        {recipe.mealType}
                      </span>
                    )}
                    {recipe.cuisine && (
                      <span className="rounded-full border border-border px-3 py-1">
                        {recipe.cuisine}
                      </span>
                    )}
                  </div>

                  <div className="space-y-3">
                    <h1
                      id="recipe-modal-title"
                      className="font-serif text-4xl sm:text-5xl md:text-[52px] font-semibold text-foreground tracking-[-0.015em] leading-[1.06]"
                    >
                      {recipe.title}
                    </h1>
                    {recipe.description && (
                      <p className="text-[15px] sm:text-base text-muted-foreground leading-relaxed max-w-xl">
                        {recipe.description}
                      </p>
                    )}
                  </div>

                  {/* Editorial Key Specs & Nutrition Strip */}
                  <div className="border-y border-border max-w-md divide-y divide-border/70">
                    <div className="grid grid-cols-3 gap-4 py-5">
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Total Time
                        </p>
                        <p className="mt-1 text-sm sm:text-base font-semibold text-foreground tabular-nums flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                          {formatTime(recipe.cookingTime)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Yield
                        </p>
                        <p className="mt-1 text-sm sm:text-base font-semibold text-foreground tabular-nums">
                          {servings} {servings === 1 ? "serving" : "servings"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Ingredients
                        </p>
                        <p className="mt-1 text-sm sm:text-base font-semibold text-foreground tabular-nums">
                          {recipe.ingredients.length} items
                        </p>
                      </div>
                    </div>

                    {recipe.nutrition && (
                      <div className="py-4 print:hidden">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground mb-2.5">
                          Nutrition · Per Serving
                        </p>
                        <div className="grid grid-cols-4 gap-3">
                          <div>
                            <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-foreground">
                              {recipe.nutrition.calories}
                            </p>
                            <p className="text-[11px] text-muted-foreground">kcal</p>
                          </div>
                          <div>
                            <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-foreground">
                              {recipe.nutrition.protein}g
                            </p>
                            <p className="text-[11px] text-muted-foreground">Protein</p>
                          </div>
                          <div>
                            <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-foreground">
                              {recipe.nutrition.carbs}g
                            </p>
                            <p className="text-[11px] text-muted-foreground">Carbs</p>
                          </div>
                          <div>
                            <p className="text-sm sm:text-[15px] font-semibold tabular-nums text-foreground">
                              {recipe.nutrition.fat}g
                            </p>
                            <p className="text-[11px] text-muted-foreground">Fat</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Primary Action Row */}
                  <div className="flex flex-wrap items-center gap-3 print:hidden">
                    <button
                      type="button"
                      onClick={() => setIsCookingModeOpen(true)}
                      className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium transition-all cursor-pointer active:scale-[0.98]"
                    >
                      <Play className="w-4 h-4 fill-current text-primary" />
                      <span>Start Cooking Mode</span>
                    </button>
                    {recipe.sourceUrl && /^https?:\/\//i.test(recipe.sourceUrl) && (
                      <a
                        href={recipe.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 h-11 px-4 rounded-full border border-border text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                      >
                        <span>Original Source</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </section>

              {/* Core Two-Column Layout: Fixed/Sticky Ingredients + Instructions */}
              <section className="grid grid-cols-1 md:grid-cols-12 gap-10 md:gap-12 pt-2 border-t border-border">
                {/* Left Column: Dedicated Ingredients + Scaler */}
                <div className="md:col-span-5 lg:col-span-4 md:sticky md:top-0 self-start flex flex-col md:max-h-[calc(100dvh-7rem)] print:static print:max-h-none space-y-5 pt-6 md:pt-8 md:pb-4">
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground">
                      <button
                        type="button"
                        onClick={() => {
                          if (window.innerWidth < 768) {
                            setIsIngredientsCollapsed(!isIngredientsCollapsed);
                          }
                        }}
                        className="flex items-center gap-2 text-left md:cursor-default cursor-pointer"
                      >
                        <span>Ingredients</span>
                        <ChevronDown
                          className={`w-4 h-4 text-muted-foreground md:hidden transition-transform duration-200 ${
                            isIngredientsCollapsed ? "" : "rotate-180"
                          }`}
                        />
                      </button>
                    </h2>

                    {/* Compact Cook Well Servings Stepper Pill */}
                    <div className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 p-1 print:hidden">
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
                        onClick={() => servings > 1 && setServings((s) => s - 1)}
                        disabled={servings <= 1}
                        className="w-9 h-9 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-foreground hover:bg-background disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Decrease servings"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </motion.button>
                      <span
                        className="px-2 text-xs font-semibold tabular-nums text-foreground whitespace-nowrap inline-flex items-center gap-1"
                        aria-live="polite"
                      >
                        <RollingNumber
                          value={servings}
                          reducedMotion={prefersReducedMotion}
                          className="text-xs font-semibold tabular-nums"
                        />
                        <span>{servings === 1 ? "serving" : "servings"}</span>
                      </span>
                      <motion.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
                        onClick={() => setServings((s) => s + 1)}
                        className="w-9 h-9 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-foreground hover:bg-background transition-colors cursor-pointer"
                        aria-label="Increase servings"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </motion.button>
                    </div>
                  </div>

                  {!isIngredientsCollapsed && (
                    <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 -mt-1.5 print:hidden">
                      <UnitSystemToggle
                        value={unitSystem}
                        onChange={setUnitSystem}
                        defaultSystem={defaultUnitSystem}
                      />
                      {parsedIngredients.isGrouped ? (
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
                          className="py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                        >
                          {collapsedIngredientGroups.size ===
                          parsedIngredients.groups.length
                            ? "Expand all"
                            : "Collapse all"}
                        </button>
                      ) : (
                        <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                          {completedIngredients.size} / {recipe.ingredients.length} checked
                        </span>
                      )}
                    </div>
                  )}

                  {isIngredientsCollapsed && (
                    <p className="text-xs text-muted-foreground md:hidden -mt-2">
                      {recipe.ingredients.length} ingredients · {completedIngredients.size} checked
                    </p>
                  )}

                  {parsedIngredients.isGrouped && !isIngredientsCollapsed && (
                    <div className="flex items-center justify-between gap-2 text-xs shrink-0 -mt-2">
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {parsedIngredients.groups.length} sections · {completedIngredients.size} checked
                      </span>
                    </div>
                  )}

                  <div className="relative md:flex-1 md:min-h-0 flex flex-col">
                    {/* Top overflow fade cue (desktop only, when scrolled down) */}
                    <div
                      aria-hidden="true"
                      className={`hidden md:block pointer-events-none absolute top-0 left-0 right-1.5 h-6 z-10 bg-gradient-to-b from-background to-transparent transition-opacity duration-200 print:hidden ${
                        ingScrollFade.top ? "opacity-100" : "opacity-0"
                      }`}
                    />

                    <div
                      ref={ingredientsScrollRef}
                      className={`transition-all duration-300 overflow-hidden md:flex-1 md:min-h-0 md:overflow-y-auto cookbook-scroll md:pr-2 print:overflow-visible print:max-h-none ${
                        isIngredientsCollapsed
                          ? "max-h-0 opacity-0 md:max-h-none md:opacity-100"
                          : "max-h-[4000px] opacity-100 md:max-h-none"
                      } ${ingScrollFade.bottom ? "md:pb-7" : ""}`}
                    >
                      {(() => {
                        const renderIngredientRow = (
                          ing: Recipe["ingredients"][number],
                          originalIdx: number,
                          displayName: string
                        ) => {
                          const isCompleted = completedIngredients.has(originalIdx);
                          const qtyText = formatIngredientQty(ing);
                          return (
                            <li key={originalIdx}>
                              <button
                                type="button"
                                aria-pressed={isCompleted}
                                onClick={() => toggleIngredientComplete(originalIdx)}
                                className="w-full flex items-start justify-between gap-3 py-3 text-left cursor-pointer select-none group hover:bg-secondary/40 active:scale-[0.995] px-2 rounded-lg transition-all duration-150 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
                              >
                                <span className="flex items-start gap-3 min-w-0 flex-1">
                                  <AnimatedCheckCircle checked={isCompleted} />
                                  <span
                                    className={`text-[15px] sm:text-sm leading-snug break-words transition-all duration-300 ${
                                      isCompleted
                                        ? "line-through text-muted-foreground opacity-70"
                                        : "text-foreground opacity-100"
                                    }`}
                                  >
                                    {formatCleanIngredientName(displayName, ing)}
                                  </span>
                                </span>
                                {qtyText && (
                                  <motion.span
                                    key={qtyText}
                                    initial={prefersReducedMotion ? false : { opacity: 0.45, y: -3 }}
                                    animate={{ opacity: isCompleted ? 0.55 : 1, y: 0 }}
                                    transition={
                                      prefersReducedMotion
                                        ? REDUCED_MOTION_TRANSITION
                                        : { duration: 0.22, ease: APPLE_EASE }
                                    }
                                    className={`font-mono text-sm leading-snug mt-[1px] font-medium tabular-nums text-right whitespace-nowrap shrink-0 transition-colors duration-200 ${
                                      isCompleted ? "text-muted-foreground" : "text-foreground/85"
                                    }`}
                                  >
                                    {qtyText}
                                  </motion.span>
                                )}
                              </button>
                            </li>
                          );
                        };

                        if (!parsedIngredients.isGrouped) {
                          return (
                            <ul className="divide-y divide-border/70 border-y border-border/70">
                              {recipe.ingredients.map((ing, idx) =>
                                renderIngredientRow(ing, idx, ing.name)
                              )}
                            </ul>
                          );
                        }

                        return (
                          <IngredientGroupCards
                            groups={parsedIngredients.groups}
                            completedIngredients={completedIngredients}
                            collapsedGroups={collapsedIngredientGroups}
                            onToggleGroupCollapsed={toggleIngredientGroupCollapsed}
                            onToggleIngredient={toggleIngredientComplete}
                            formatAmount={formatAmount}
                            formatIngredientQty={formatIngredientQty}
                            formatDisplayName={formatCleanIngredientName}
                          />
                        );
                      })()}
                    </div>

                    {/* Bottom overflow fade cue (desktop only, when more ingredients exist below) */}
                    <div
                      aria-hidden="true"
                      className={`hidden md:flex pointer-events-none absolute bottom-0 left-0 right-1.5 h-10 z-10 items-end justify-center bg-gradient-to-t from-background via-background/80 to-transparent transition-opacity duration-200 print:hidden ${
                        ingScrollFade.bottom ? "opacity-100" : "opacity-0"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-border/80 bg-card/90 text-[10px] font-medium text-muted-foreground shadow-xs">
                        <span>More ingredients</span>
                        <ChevronDown className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Column: Method / Instructions */}
                <div className="md:col-span-7 lg:col-span-8 pt-2 md:pt-8 space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
                    <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground">
                      Method
                    </h2>
                    <div className="flex items-center gap-3">
                      {parsedMethod.isMultiComponent && (
                        <button
                          type="button"
                          onClick={() => {
                            if (collapsedChapters.size === parsedMethod.chapters.length) {
                              setCollapsedChapters(new Set());
                            } else {
                              setCollapsedChapters(
                                new Set(parsedMethod.chapters.map((c) => c.id))
                              );
                            }
                          }}
                          className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer print:hidden"
                        >
                          {collapsedChapters.size === parsedMethod.chapters.length
                            ? "Expand all"
                            : "Collapse all"}
                        </button>
                      )}
                      <span className="text-xs font-mono tabular-nums text-muted-foreground">
                        {completedSteps.size} / {recipe.instructions.length} completed
                      </span>
                    </div>
                  </div>

                  {scheduleAnalysis?.isEligible && (
                    <StepScheduleBar
                      analysis={scheduleAnalysis}
                      schedule={computedSchedule}
                      isExpanded={isScheduleExpanded}
                      onToggleExpanded={() => setIsScheduleExpanded((v) => !v)}
                      timeValue={targetTimeValue}
                      dayOffset={targetDayOffset}
                      onChangeTarget={handleChangeScheduleTarget}
                      onClear={handleClearSchedule}
                      now={scheduleNow}
                    />
                  )}

                  <div>
                    {(() => {
                      const getScheduledTiming = (stepIdx: number) => {
                        const timing = computedSchedule?.stepByIndex.get(stepIdx);
                        if (!timing) return null;
                        return {
                          ...timing,
                          isNextUp: nextUpStepIdx === stepIdx,
                        };
                      };

                      const renderBlocks = (blocks: InstructionBlock[], inCard: boolean) => (
                        <div className="divide-y divide-border/60">
                          {blocks.map((block, bIdx) => {
                            if (block.type === "single") {
                              return (
                                <div key={block.item.idx} className="py-1">
                                  <InstructionStep
                                    recipeId={recipe.id}
                                    recipeTitle={recipe.title}
                                    recipePath={effectiveRecipePath}
                                    step={block.item.step}
                                    idx={block.item.idx}
                                    stepNumber={block.item.displayNumber}
                                    inCard={inCard}
                                    isCompleted={completedSteps.has(block.item.idx)}
                                    isParallel={false}
                                    scheduledTiming={getScheduledTiming(block.item.idx)}
                                    onToggleComplete={() => toggleStepComplete(block.item.idx)}
                                  />
                                </div>
                              );
                            }

                            const gridCols =
                              block.items.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3";
                            return (
                              <div
                                key={`parallel-${bIdx}`}
                                className={`py-4 grid grid-cols-1 ${gridCols} gap-3 ${
                                  inCard ? "px-2" : ""
                                }`}
                              >
                                {block.items.map((s) => (
                                  <InstructionStep
                                    key={s.idx}
                                    recipeId={recipe.id}
                                    recipeTitle={recipe.title}
                                    recipePath={effectiveRecipePath}
                                    step={s.step}
                                    idx={s.idx}
                                    stepNumber={s.displayNumber}
                                    inCard={inCard}
                                    isCompleted={completedSteps.has(s.idx)}
                                    isParallel={true}
                                    scheduledTiming={getScheduledTiming(s.idx)}
                                    onToggleComplete={() => toggleStepComplete(s.idx)}
                                  />
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      );

                      // Single-component recipe: keep clean flat list with zero extra chrome
                      if (!parsedMethod.isMultiComponent) {
                        const flatBlocks = buildInstructionBlocks(
                          recipe.instructions.map((step, idx) => ({
                            step,
                            idx,
                            displayNumber: idx + 1,
                          }))
                        );
                        return renderBlocks(flatBlocks, false);
                      }

                      // Multi-component recipe: Option 3 Collapsible Chapters
                      return (
                        <div className="space-y-3.5">
                          {parsedMethod.chapters.map((chapter) => {
                            const doneInChapter = chapter.steps.filter((s) =>
                              completedSteps.has(s.originalIdx)
                            ).length;
                            const isChapterDone =
                              chapter.steps.length > 0 && doneInChapter === chapter.steps.length;
                            const isCollapsed = collapsedChapters.has(chapter.id);
                            const chapterBlocks = buildInstructionBlocks(
                              chapter.steps.map((s, localIdx) => ({
                                step: s.text,
                                idx: s.originalIdx,
                                displayNumber: localIdx + 1,
                              }))
                            );

                            return (
                              <section
                                key={chapter.id}
                                className={`rounded-2xl border overflow-hidden transition-colors ${
                                  isChapterDone
                                    ? "border-primary/40 bg-secondary/30"
                                    : "border-border bg-card/60"
                                }`}
                              >
                                <button
                                  type="button"
                                  aria-expanded={!isCollapsed}
                                  onClick={() => toggleChapterCollapsed(chapter.id, chapter.title)}
                                  className="w-full px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
                                >
                                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
                                    <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-primary-dark dark:text-primary shrink-0">
                                      Part {chapter.chapterNumber}
                                    </span>
                                    <span
                                      className={`font-serif text-xl sm:text-[22px] font-semibold leading-tight tracking-tight transition-colors ${
                                        isChapterDone
                                          ? "text-muted-foreground line-through"
                                          : "text-foreground"
                                      }`}
                                    >
                                      {chapter.title}
                                    </span>
                                  </span>

                                  <span className="flex items-center gap-2 shrink-0 ml-auto">
                                    {(() => {
                                      const chapterStart = computedSchedule?.chapterStartById.get(
                                        chapter.id
                                      );
                                      if (!chapterStart || isChapterDone) return null;
                                      return (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums px-2.5 py-0.5 rounded-full border border-primary/30 bg-primary/10 text-primary-dark dark:text-primary">
                                          <Clock className="w-3 h-3" />
                                          <span>
                                            {chapterStart.dayPrefix
                                              ? `${chapterStart.dayPrefix} · `
                                              : ""}
                                            {chapterStart.formattedStart}
                                          </span>
                                        </span>
                                      );
                                    })()}
                                    <span
                                      className={`inline-flex items-center gap-1 text-xs font-mono tabular-nums px-2.5 py-0.5 rounded-full border transition-colors ${
                                        isChapterDone
                                          ? "bg-primary/15 text-primary-dark dark:text-primary border-primary/30 font-semibold"
                                          : "bg-secondary text-muted-foreground border-transparent"
                                      }`}
                                    >
                                      {isChapterDone ? (
                                        <>
                                          <Check className="w-3 h-3" strokeWidth={3} />
                                          <span>Complete</span>
                                        </>
                                      ) : (
                                        <span>
                                          {doneInChapter} / {chapter.steps.length}
                                        </span>
                                      )}
                                    </span>
                                    <ChevronDown
                                      className={`w-4 h-4 text-muted-foreground transition-transform duration-200 print:hidden ${
                                        isCollapsed ? "-rotate-90" : ""
                                      }`}
                                    />
                                  </span>
                                </button>

                                <AnimatePresence initial={false}>
                                  {!isCollapsed && (
                                    <motion.div
                                      key={`${chapter.id}-body`}
                                      initial={{ height: 0, opacity: 0 }}
                                      animate={{ height: "auto", opacity: 1 }}
                                      exit={{ height: 0, opacity: 0 }}
                                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                                      className="overflow-hidden border-t border-border/70 print:!h-auto print:!opacity-100"
                                    >
                                      <div className="px-2 sm:px-3 py-1">
                                        {renderBlocks(chapterBlocks, true)}
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </section>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Notes & Technique Callout */}
                  {(() => {
                    const displayNotes = parseDisplayNotes(recipe.notes, recipe.sourceUrl);
                    if (displayNotes.length === 0) return null;
                    return (
                      <div className="mt-8 rounded-2xl border border-border bg-secondary/50 p-5 sm:p-6 space-y-3">
                        <div className="flex items-center gap-2">
                          <Utensils className="w-4 h-4 text-primary-dark" />
                          <h3 className="text-sm font-semibold text-foreground">
                            Notes &amp; Technique
                          </h3>
                        </div>
                        <ul className="space-y-2 text-sm text-muted-foreground leading-relaxed">
                          {displayNotes.map((cleanNote, idx) => (
                            <li key={idx} className="flex items-start gap-2.5">
                              <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                              <span>{cleanNote}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}
                </div>
              </section>
            </motion.div>
          </div>

          {/* Step-by-Step Full-Screen "Let's Cook" Mode (lazy-loaded on demand) */}
          {isCookingModeOpen && (
            <ViewErrorBoundary
              fallbackLabel="Cooking Mode"
              onReset={() => setIsCookingModeOpen(false)}
            >
              <Suspense
                fallback={
                  <div className="fixed inset-0 z-[60] bg-background/95 backdrop-blur-sm flex items-center justify-center">
                    <div className="w-6 h-6 border-2 border-border border-t-foreground rounded-full animate-spin" />
                  </div>
                }
              >
                <CookingMode
                  recipe={recipe}
                  recipePath={effectiveRecipePath}
                  servings={servings}
                  isOpen={isCookingModeOpen}
                  unitSystem={unitSystem}
                  onUnitSystemChange={setUnitSystem}
                  completedSteps={completedSteps}
                  completedIngredients={completedIngredients}
                  schedule={computedSchedule}
                  onToggleStepComplete={toggleStepComplete}
                  onToggleIngredientComplete={toggleIngredientComplete}
                  onClose={() => setIsCookingModeOpen(false)}
                />
              </Suspense>
            </ViewErrorBoundary>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
