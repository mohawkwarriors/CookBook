import React, {
  memo,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  Suspense,
  useSyncExternalStore,
} from "react";
import { m, AnimatePresence, useMotionValue, useTransform, useReducedMotion } from "motion/react";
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
  MoreHorizontal,
  RotateCcw,
  Sun,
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
import {
  parseInstructionChapters,
  parseIngredientGroups,
  normalizeComponentKey,
} from "../lib/recipeComponents";
import { parseDisplayNotes } from "../lib/recipeNotes";
import {
  convertStepTemperatures,
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
  getRecipeDefaultUnitSystem,
} from "../lib/ingredientMeasurements";
import {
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
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { isWakeLockSupported, useWakeLock, useWakeLockStatus } from "../hooks/useWakeLock";

export interface RecipeModalProps {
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

interface PersistedCookingProgress {
  servings?: number;
  unitSystem?: MeasurementSystem;
  completedSteps?: number[];
  completedIngredients?: number[];
}

const SCALE_MULTIPLIERS = [0.5, 1, 2] as const;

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

function formatServingsDisplay(value: number): string {
  if (Math.abs(value - 0.5) < 0.01) return "½";
  const rounded = Math.round(value * 4) / 4;
  if (Number.isInteger(rounded)) return String(rounded);
  return parseFloat(rounded.toFixed(2)).toString();
}

function getProgressStorageKey(recipeKey: string): string {
  return `cookbook_progress_${recipeKey}`;
}

function loadCookingProgress(recipeKey: string): PersistedCookingProgress | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(getProgressStorageKey(recipeKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as PersistedCookingProgress;
  } catch {
    return null;
  }
}

export const RecipeModal = memo(function RecipeModal({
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
  const [planError, setPlanError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showHeaderOverflow, setShowHeaderOverflow] = useState(false);
  const [plannedSuccess, setPlannedSuccess] = useState(false);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [completedIngredients, setCompletedIngredients] = useState<Set<number>>(new Set());
  const [collapsedChapters, setCollapsedChapters] = useState<Set<string>>(new Set());
  const [collapsedIngredientGroups, setCollapsedIngredientGroups] = useState<Set<string>>(new Set());
  const [internalCookingModeOpen, setInternalCookingModeOpen] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const isCookingModeOpen =
    controlledCookingModeOpen !== undefined ? controlledCookingModeOpen : internalCookingModeOpen;
  const setIsCookingModeOpen = useCallback(
    (open: boolean) => {
      if (onCookingModeChange) {
        onCookingModeChange(open);
      } else {
        setInternalCookingModeOpen(open);
      }
    },
    [onCookingModeChange]
  );
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const plannedTimerRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const [isIngredientsCollapsed, setIsIngredientsCollapsed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );
  const [ingScrollFade, setIngScrollFade] = useState({ top: false, bottom: false });
  const [isScheduleExpanded, setIsScheduleExpanded] = useState(false);
  const [targetTimeValue, setTargetTimeValue] = useState("");
  const [targetDayOffset, setTargetDayOffset] = useState<number>(0);
  const [scheduleNow, setScheduleNow] = useState<Date>(() => new Date());
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const overflowMenuRef = useRef<HTMLDivElement>(null);
  const ingredientsScrollRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());
  const bodyScrollY = useMotionValue(0);
  const heroParallaxY = useTransform(bodyScrollY, [0, 320], [0, 26]);
  const [showStickyTitle, setShowStickyTitle] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 767px)");
    setIsMobileViewport(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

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
  const wakeLockSupported = isWakeLockSupported();
  useWakeLock(Boolean(isOpen && recipe && (hasRunningRecipeTimer || keepAwake)));
  const wakeLockStatus = useWakeLockStatus();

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

  const checkableIngredientIndexSet = useMemo(() => {
    if (!recipe) return new Set<number>();
    if (parsedIngredients.isGrouped) {
      const set = new Set<number>();
      for (const group of parsedIngredients.groups) {
        for (const item of group.items) {
          set.add(item.originalIdx);
        }
      }
      return set;
    }
    return new Set(recipe.ingredients.map((_, idx) => idx));
  }, [recipe, parsedIngredients.isGrouped, parsedIngredients.groups]);

  const checkableIngredientCount = checkableIngredientIndexSet.size;
  const checkedIngredientCount = useMemo(() => {
    let count = 0;
    for (const idx of completedIngredients) {
      if (checkableIngredientIndexSet.has(idx)) count += 1;
    }
    return count;
  }, [completedIngredients, checkableIngredientIndexSet]);

  const flatInstructionBlocks = useMemo(() => {
    if (!recipe || parsedMethod.isMultiComponent) return [];
    return buildInstructionBlocks(
      recipe.instructions.map((step, idx) => ({
        step,
        idx,
        displayNumber: idx + 1,
      }))
    );
  }, [recipe, parsedMethod.isMultiComponent]);

  const chapterBlocksById = useMemo(() => {
    const map = new Map<string, InstructionBlock[]>();
    if (!parsedMethod.isMultiComponent) return map;
    for (const chapter of parsedMethod.chapters) {
      map.set(
        chapter.id,
        buildInstructionBlocks(
          chapter.steps.map((s, localIdx) => ({
            step: s.text,
            idx: s.originalIdx,
            displayNumber: localIdx + 1,
          }))
        )
      );
    }
    return map;
  }, [parsedMethod.isMultiComponent, parsedMethod.chapters]);

  const displayNotes = useMemo(
    () => (recipe ? parseDisplayNotes(recipe.notes, recipe.sourceUrl) : []),
    [recipe]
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

  const handleChangeScheduleTarget = useCallback(
    (nextTime: string, nextDayOffset: number) => {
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
    },
    [recipe?.id]
  );

  const handleClearSchedule = useCallback(() => {
    setTargetTimeValue("");
    setTargetDayOffset(0);
    if (recipe?.id) {
      try {
        sessionStorage.removeItem(`cookbook_schedule_${recipe.id}`);
      } catch {
        // Ignore sessionStorage errors
      }
    }
  }, [recipe?.id]);

  const handleToggleScheduleExpanded = useCallback(() => {
    setIsScheduleExpanded((v) => !v);
  }, []);

  const scrollIngredientsToGroup = useCallback(
    (chapterTitle: string) => {
      if (!parsedIngredients.isGrouped) return;
      const normalized = normalizeComponentKey(chapterTitle);
      const matchingGroup = parsedIngredients.groups.find(
        (g) => normalizeComponentKey(g.title) === normalized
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

      if (typeof window === "undefined" || window.innerWidth < 768) return;
      const scrollEl = ingredientsScrollRef.current;
      if (!scrollEl) return;

      const doScroll = () => {
        if (scrollEl.scrollHeight <= scrollEl.clientHeight + 2) return;
        const target = scrollEl.querySelector<HTMLElement>(
          `[data-ing-group-id="${matchingGroup.id}"]`
        );
        if (!target) return;
        const targetTop = target.offsetTop - 8;
        scrollEl.scrollTo({
          top: Math.max(0, targetTop),
          behavior: prefersReducedMotion ? "auto" : "smooth",
        });
      };

      if (wasCollapsed) {
        if (scrollTimerRef.current !== null) {
          window.clearTimeout(scrollTimerRef.current);
        }
        scrollTimerRef.current = window.setTimeout(() => {
          scrollTimerRef.current = null;
          doScroll();
        }, 80);
      } else {
        doScroll();
      }
    },
    [parsedIngredients.isGrouped, parsedIngredients.groups, collapsedIngredientGroups, prefersReducedMotion]
  );

  const toggleIngredientGroupCollapsed = useCallback((groupId: string) => {
    setCollapsedIngredientGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);

  const toggleStepComplete = useCallback((stepIdx: number) => {
    setCompletedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(stepIdx)) next.delete(stepIdx);
      else next.add(stepIdx);
      return next;
    });
  }, []);

  const toggleIngredientComplete = useCallback((ingIdx: number) => {
    setCompletedIngredients((prev) => {
      const next = new Set(prev);
      if (next.has(ingIdx)) next.delete(ingIdx);
      else next.add(ingIdx);
      return next;
    });
  }, []);

  const toggleChapterCollapsed = useCallback(
    (chapterId: string, chapterTitle: string) => {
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
    },
    [scrollIngredientsToGroup]
  );

  const activeRecipeKey = recipe?.id ?? recipe?.title ?? null;
  const hydratedProgressKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (recipe && isOpen) {
      const baseServings = recipe.servings || 4;
      const defaultSystem = getRecipeDefaultUnitSystem(recipe);
      const savedProgress = loadCookingProgress(activeTimerRecipeKey);

      const restoredServings =
        savedProgress &&
        typeof savedProgress.servings === "number" &&
        Number.isFinite(savedProgress.servings) &&
        savedProgress.servings >= 0.5 &&
        savedProgress.servings <= 999
          ? savedProgress.servings
          : baseServings;

      const restoredUnitSystem: MeasurementSystem =
        savedProgress?.unitSystem === "grams" || savedProgress?.unitSystem === "volume"
          ? savedProgress.unitSystem
          : defaultSystem;

      const restoredSteps = Array.isArray(savedProgress?.completedSteps)
        ? savedProgress.completedSteps.filter(
            (idx) => Number.isInteger(idx) && idx >= 0 && idx < recipe.instructions.length
          )
        : [];

      const restoredIngredients = Array.isArray(savedProgress?.completedIngredients)
        ? savedProgress.completedIngredients.filter(
            (idx) => Number.isInteger(idx) && idx >= 0 && idx < recipe.ingredients.length
          )
        : [];

      setServings(restoredServings);
      setUnitSystem(restoredUnitSystem);
      setCompletedSteps(new Set(restoredSteps));
      setCompletedIngredients(new Set(restoredIngredients));
      hydratedProgressKeyRef.current = activeTimerRecipeKey;

      const todayStr = formatLocalDateKey(new Date());
      setPlannerDate(todayStr);
      setPlannedSuccess(false);
      setPlanError(null);
      setDeleteError(null);
      setShowPlannerBar(false);
      setShowDeleteConfirm(false);
      setShowHeaderOverflow(false);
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

  // Persist servings, unit toggle, and checked progress to sessionStorage
  useEffect(() => {
    if (!isOpen || !recipe || hydratedProgressKeyRef.current !== activeTimerRecipeKey) return;
    try {
      const payload: PersistedCookingProgress = {
        servings,
        unitSystem,
        completedSteps: Array.from(completedSteps),
        completedIngredients: Array.from(completedIngredients),
      };
      sessionStorage.setItem(getProgressStorageKey(activeTimerRecipeKey), JSON.stringify(payload));
    } catch {
      // Ignore sessionStorage errors
    }
  }, [isOpen, recipe, activeTimerRecipeKey, servings, unitSystem, completedSteps, completedIngredients]);

  const handleResetProgress = useCallback(() => {
    setCompletedSteps(new Set());
    setCompletedIngredients(new Set());
    if (recipe) {
      setServings(recipe.servings || 4);
    }
    try {
      sessionStorage.removeItem(getProgressStorageKey(activeTimerRecipeKey));
    } catch {
      // ignore
    }
  }, [recipe, activeTimerRecipeKey]);

  // Clean up all timers on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (plannedTimerRef.current !== null) window.clearTimeout(plannedTimerRef.current);
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // Close mobile overflow menu on outside pointer click
  useEffect(() => {
    if (!showHeaderOverflow) return;
    const onPointerDown = (e: PointerEvent) => {
      if (overflowMenuRef.current && e.target instanceof Node && !overflowMenuRef.current.contains(e.target)) {
        setShowHeaderOverflow(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [showHeaderOverflow]);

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
      window.prompt("Copy recipe link:", targetUrl);
    }
  };

  // Refresh "now" every 30s while a step schedule is active
  useEffect(() => {
    if (!isOpen || !targetTimeValue) return;
    setScheduleNow(new Date());
    const interval = window.setInterval(() => {
      setScheduleNow(new Date());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [isOpen, targetTimeValue]);

  // Shared dialog focus trap + stacked Escape unwinding (sub-panels close before whole modal)
  const handleModalEscape = useCallback(() => {
    if (showHeaderOverflow) {
      setShowHeaderOverflow(false);
      return;
    }
    if (showDeleteConfirm) {
      setShowDeleteConfirm(false);
      return;
    }
    if (showPlannerBar) {
      setShowPlannerBar(false);
      return;
    }
    onClose();
  }, [showHeaderOverflow, showDeleteConfirm, showPlannerBar, onClose]);

  useDialogFocusTrap(Boolean(isOpen && recipe), overlayRef, undefined, {
    suspended: isCookingModeOpen || isSuspended,
    onEscape: handleModalEscape,
  });

  // Track overflow fades on the desktop Ingredients scroll pane (stable ResizeObserver)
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
    const animTimer = window.setTimeout(updateFade, 240);
    el.addEventListener("scroll", updateFade, { passive: true });
    window.addEventListener("resize", updateFade);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateFade);
      ro.observe(el);
    }

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(animTimer);
      el.removeEventListener("scroll", updateFade);
      window.removeEventListener("resize", updateFade);
      if (ro) ro.disconnect();
    };
  }, [isOpen, activeRecipeKey]);

  const baseServings = recipe?.servings || 1;
  const scaleRatio = servings / baseServings;
  const defaultUnitSystem = useMemo(
    () => getRecipeDefaultUnitSystem(recipe),
    [recipe]
  );

  const formatAmount = useCallback(
    (amount: number) => {
      if (!amount) return "";
      const scaled = amount * scaleRatio;
      return parseFloat(scaled.toFixed(2)).toString();
    },
    [scaleRatio]
  );

  const formatIngredientQty = useCallback(
    (ing: Ingredient) =>
      formatIngredientMeasurement(ing, unitSystem, scaleRatio, defaultUnitSystem),
    [unitSystem, scaleRatio, defaultUnitSystem]
  );

  const formatCleanIngredientName = useCallback(
    (displayName: string, ing: Ingredient) =>
      formatIngredientName(getCleanIngredientDisplayName(ing, displayName)),
    []
  );

  const handleDecreaseServings = () => {
    setServings((s) => {
      if (s <= 0.5) return 0.5;
      if (s <= 1) return 0.5;
      if (!Number.isInteger(s)) return Math.floor(s);
      return s - 1;
    });
  };

  const handleIncreaseServings = () => {
    setServings((s) => {
      if (s < 1) return 1;
      if (!Number.isInteger(s)) return Math.ceil(s);
      return Math.min(999, s + 1);
    });
  };

  const handlePlanMeal = async () => {
    if (!plannerDate || !recipe) return;
    setIsPlanning(true);
    setPlanError(null);
    try {
      await onAddToCalendar({
        date: plannerDate,
        mealType: plannerMeal,
        recipeId: recipe.id || "",
        recipeTitle: recipe.title,
        servings: servings,
      });
      setPlannedSuccess(true);
      if (plannedTimerRef.current !== null) {
        window.clearTimeout(plannedTimerRef.current);
      }
      plannedTimerRef.current = window.setTimeout(() => {
        setPlannedSuccess(false);
        setShowPlannerBar(false);
        plannedTimerRef.current = null;
      }, 1800);
    } catch (err: any) {
      console.error("Error adding to meal plan:", err);
      setPlanError(err?.message || "Could not add to meal plan. Please try again.");
    } finally {
      setIsPlanning(false);
    }
  };

  const handleDeleteClick = async () => {
    if (!recipe || !recipe.id) return;
    setDeleteError(null);
    if (!showDeleteConfirm) {
      setShowDeleteConfirm(true);
      return;
    }
    setIsDeleting(true);
    try {
      await onDelete(recipe.id);
      setShowDeleteConfirm(false);
    } catch (err: any) {
      console.error("Error deleting recipe:", err);
      setDeleteError(err?.message || "Could not delete recipe. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  const hasOverflowActions = Boolean(shareUrl || isAdmin);
  const hasProgressToReset =
    completedSteps.size > 0 ||
    checkedIngredientCount > 0 ||
    Math.abs(servings - (recipe?.servings || 4)) > 0.01;

  return (
    <AnimatePresence>
      {isOpen && recipe && (
        <m.div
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
          className="fixed inset-0 h-dvh z-50 flex flex-col bg-background overflow-hidden pt-safe print:static print:inset-auto print:h-auto print:overflow-visible print:bg-white outline-none"
        >
          {/* Sticky Top Breadcrumb Bar (compact mobile header with ⋯ overflow to prevent 320px/375px clipping) */}
          <header
            className={`sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-2 sm:gap-3 border-b px-safe-3 sm:px-safe-4 md:px-safe-6 backdrop-blur-md transition-colors duration-300 print:hidden ${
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
                className="shrink-0 min-h-11 lg:min-h-0 flex items-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer font-medium focus-visible:outline-2 focus-visible:outline-ring rounded"
              >
                Recipes
              </button>
              <m.span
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
              </m.span>
            </nav>

            {showDeleteConfirm && (
              <span className="sm:hidden text-xs font-medium text-red-600 dark:text-red-400 truncate">
                Delete recipe?
              </span>
            )}

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 ml-auto">
              {/* Desktop Share button */}
              {shareUrl && (
                <m.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
                  onClick={handleShareRecipe}
                  className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors duration-200 cursor-pointer border-border bg-background text-foreground hover:bg-secondary"
                  title={linkCopied ? "Link copied" : "Share or copy recipe link"}
                  aria-label={linkCopied ? "Recipe link copied" : "Share recipe link"}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {linkCopied ? (
                      <m.span
                        key="copied-icon"
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_POP_SPRING}
                        className="inline-flex items-center justify-center"
                      >
                        <Check className="w-3.5 h-3.5 text-primary-dark dark:text-primary" strokeWidth={2.75} />
                      </m.span>
                    ) : (
                      <m.span
                        key="share-icon"
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                        transition={{ duration: 0.16, ease: APPLE_EASE }}
                        className="inline-flex items-center justify-center"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </m.span>
                    )}
                  </AnimatePresence>
                  <span>{linkCopied ? "Copied" : "Share"}</span>
                </m.button>
              )}

              {/* Bookmark / Save button (always accessible on mobile & desktop) */}
              {onBookmark && (
                <m.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.93 }}
                  onClick={(e) => onBookmark(recipe, e.currentTarget)}
                  aria-haspopup="dialog"
                  aria-expanded={isBookmarkMenuOpen}
                  className={`${
                    showDeleteConfirm ? "hidden sm:inline-flex" : "inline-flex"
                  } items-center justify-center gap-1.5 min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 sm:w-auto sm:px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors duration-200 cursor-pointer ${
                    isBookmarked || isBookmarkMenuOpen
                      ? "border-foreground bg-secondary text-foreground"
                      : "border-border bg-background text-foreground hover:bg-secondary"
                  }`}
                  title={isBookmarked ? "Saved in collection" : "Save to collection"}
                  aria-label={isBookmarked ? "Saved in collection" : "Save to collection"}
                >
                  <m.span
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
                  </m.span>
                  <span className="hidden sm:inline">{isBookmarked ? "Saved" : "Save"}</span>
                </m.button>
              )}

              {/* Let's Cook CTA (mobile/tablet always; desktop once scrolled past hero) */}
              <button
                type="button"
                onClick={() => setIsCookingModeOpen(true)}
                className={`${
                  showDeleteConfirm
                    ? "hidden sm:inline-flex"
                    : showStickyTitle
                    ? "inline-flex"
                    : "inline-flex lg:hidden"
                } items-center gap-1.5 min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3 sm:px-4 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-all cursor-pointer active:scale-[0.98]`}
              >
                <Play className="w-3.5 h-3.5 fill-current text-primary" />
                <span className="sm:hidden">Cook</span>
                <span className="hidden sm:inline">Let&apos;s Cook</span>
              </button>

              {/* Mobile Secondary Actions Overflow (⋯) to prevent 320px/375px header overflow */}
              {hasOverflowActions && !showDeleteConfirm && (
                <div ref={overflowMenuRef} className="relative sm:hidden">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={showHeaderOverflow}
                    onClick={() => setShowHeaderOverflow((v) => !v)}
                    className={`inline-flex items-center justify-center min-w-11 min-h-11 rounded-full border transition-colors cursor-pointer ${
                      showHeaderOverflow
                        ? "border-foreground bg-secondary text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                    }`}
                    aria-label="More recipe actions"
                    title="More actions"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>

                  {showHeaderOverflow && (
                    <div
                      role="menu"
                      aria-label="More recipe actions"
                      className="absolute right-0 mt-2 w-48 rounded-2xl border border-border bg-card shadow-xl py-1.5 z-30"
                    >
                      {shareUrl && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowHeaderOverflow(false);
                            void handleShareRecipe();
                          }}
                          className="w-full min-h-11 px-3.5 flex items-center gap-2.5 text-sm font-medium text-foreground hover:bg-secondary/70 cursor-pointer text-left"
                        >
                          {linkCopied ? (
                            <Check className="w-4 h-4 text-primary-dark dark:text-primary" />
                          ) : (
                            <Share2 className="w-4 h-4 text-muted-foreground" />
                          )}
                          <span>{linkCopied ? "Link Copied" : "Share Link"}</span>
                        </button>
                      )}
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowHeaderOverflow(false);
                              setShowPlannerBar((v) => !v);
                            }}
                            className="w-full min-h-11 px-3.5 flex items-center gap-2.5 text-sm font-medium text-foreground hover:bg-secondary/70 cursor-pointer text-left"
                          >
                            <Calendar className="w-4 h-4 text-muted-foreground" />
                            <span>Add to Meal Plan</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowHeaderOverflow(false);
                              onEdit(recipe);
                            }}
                            className="w-full min-h-11 px-3.5 flex items-center gap-2.5 text-sm font-medium text-foreground hover:bg-secondary/70 cursor-pointer text-left"
                          >
                            <Edit2 className="w-4 h-4 text-muted-foreground" />
                            <span>Edit Recipe</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowHeaderOverflow(false);
                              setShowDeleteConfirm(true);
                            }}
                            className="w-full min-h-11 px-3.5 flex items-center gap-2.5 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer text-left"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>Delete Recipe</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Desktop Admin Controls + Mobile Confirm Delete controls */}
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPlannerBar((v) => !v)}
                    className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3.5 rounded-full border text-xs sm:text-sm font-medium transition-colors cursor-pointer border-border bg-background text-foreground hover:bg-secondary"
                    title="Add to Meal Plan"
                    aria-label="Add to Meal Plan"
                    aria-expanded={showPlannerBar}
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Plan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onEdit(recipe)}
                    className="hidden sm:inline-flex items-center justify-center min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    title="Edit recipe"
                    aria-label="Edit recipe"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>

                  {showDeleteConfirm && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowDeleteConfirm(false);
                        setDeleteError(null);
                      }}
                      disabled={isDeleting}
                      className="inline-flex items-center justify-center min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3 rounded-full border border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDeleteClick}
                    disabled={isDeleting}
                    className={`${
                      showDeleteConfirm ? "inline-flex" : "hidden sm:inline-flex"
                    } items-center justify-center min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border transition-colors cursor-pointer ${
                      showDeleteConfirm
                        ? "px-3 border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 text-xs font-medium gap-1.5"
                        : "min-w-11 lg:min-w-0 lg:w-9 border-border text-muted-foreground hover:text-red-600 dark:hover:text-red-400 hover:bg-secondary"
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
                className="inline-flex items-center justify-center min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-9 lg:h-9 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                aria-label="Close recipe"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Delete Error Banner */}
          {deleteError && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2 shrink-0 print:hidden"
            >
              <span>{deleteError}</span>
              <button
                type="button"
                onClick={() => setDeleteError(null)}
                className="p-1 hover:opacity-75 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Collapsible Inline Meal Plan Bar (CSS grid-template-rows) */}
          {isAdmin && (
            <div
              inert={!showPlannerBar}
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out print:hidden shrink-0 ${
                showPlannerBar
                  ? "grid-rows-[1fr] opacity-100 border-b border-border bg-secondary/50"
                  : "grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="overflow-hidden">
                <div className="max-w-5xl mx-auto px-safe-4 md:px-safe-8 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Calendar className="w-3.5 h-3.5 text-foreground" />
                      <span>
                        Schedule to Meal Planner ({formatServingsDisplay(servings)}{" "}
                        {servings === 1 ? "serving" : "servings"})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        aria-label="Meal plan date"
                        value={plannerDate}
                        onChange={(e) => {
                          setPlannerDate(e.target.value);
                          if (planError) setPlanError(null);
                        }}
                        className="min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3 text-base [@media(hover:hover)_and_(pointer:fine)]:text-xs font-medium border border-border bg-background text-foreground rounded-full focus:outline-none focus:ring-2 focus:ring-ring/20"
                      />
                      <select
                        aria-label="Meal type"
                        value={plannerMeal}
                        onChange={(e) => setPlannerMeal(e.target.value as any)}
                        className="min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-3 text-base [@media(hover:hover)_and_(pointer:fine)]:text-xs font-medium border border-border bg-background text-foreground rounded-full focus:outline-none focus:ring-2 focus:ring-ring/20"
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
                        className="min-h-11 lg:min-h-0 lg:h-9 [@media(pointer:coarse)]:min-h-11 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 transition-opacity disabled:opacity-50 cursor-pointer"
                      >
                        {plannedSuccess ? "Added!" : isPlanning ? "Adding..." : "Add to Plan"}
                      </button>
                    </div>
                  </div>
                  {planError && (
                    <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                      {planError}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Scrollable Editorial Body */}
          <div
            ref={bodyRef}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain print:overflow-visible print:h-auto"
          >
            <m.div
              id="recipe-modal-card"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={prefersReducedMotion ? REDUCED_MOTION_TRANSITION : APPLE_FLUID_SPRING}
              className="max-w-5xl mx-auto px-safe-4 sm:px-safe-6 md:px-safe-8 pt-8 pb-[max(2.5rem,env(safe-area-inset-bottom,0px))] md:pt-12 md:pb-[max(3rem,env(safe-area-inset-bottom,0px))] space-y-10 md:space-y-14"
            >
              {/* Hero Split */}
              <section className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-10 items-start">
                <div className="md:col-span-5">
                  <div className="aspect-[4/3] md:aspect-[4/5] w-full rounded-2xl overflow-hidden bg-muted border border-border/60">
                    <m.div
                      style={prefersReducedMotion ? undefined : { y: heroParallaxY }}
                      className="w-full h-full"
                    >
                      {recipe.imageUrl && !heroImgFailed ? (
                        <img
                          src={recipe.imageUrl}
                          alt={recipe.title}
                          referrerPolicy="no-referrer"
                          fetchPriority="high"
                          decoding="async"
                          onError={() => setHeroImgFailed(true)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <RecipeIcon recipe={recipe} variant="cover" className="w-full h-full" />
                      )}
                    </m.div>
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
                          {formatServingsDisplay(servings)}{" "}
                          {servings === 1 ? "serving" : "servings"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          Ingredients
                        </p>
                        <p className="mt-1 text-sm sm:text-base font-semibold text-foreground tabular-nums">
                          {checkableIngredientCount} items
                        </p>
                      </div>
                    </div>

                    {recipe.nutrition && (
                      <div className="py-4 print:hidden">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground mb-2.5">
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
                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 print:hidden">
                    <button
                      type="button"
                      onClick={() => setIsCookingModeOpen(true)}
                      className="inline-flex items-center gap-2 min-h-11 px-6 rounded-full bg-foreground text-background hover:opacity-85 text-sm font-medium transition-all cursor-pointer active:scale-[0.98]"
                    >
                      <Play className="w-4 h-4 fill-current text-primary" />
                      <span>Start Cooking Mode</span>
                    </button>

                    {wakeLockSupported && (
                      <button
                        type="button"
                        aria-pressed={keepAwake || hasRunningRecipeTimer}
                        onClick={() => setKeepAwake((v) => !v)}
                        className={`inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full border text-sm font-medium transition-colors cursor-pointer ${
                          keepAwake || hasRunningRecipeTimer
                            ? "border-primary/50 bg-primary/15 text-foreground"
                            : "border-border text-muted-foreground hover:text-foreground hover:bg-secondary"
                        }`}
                        title={
                          wakeLockStatus === "denied"
                            ? "Screen wake lock blocked (check Battery Saver / Low Power Mode)"
                            : "Keep screen awake while prepping"
                        }
                      >
                        <Sun className="w-3.5 h-3.5 text-primary-dark dark:text-primary" />
                        <span>{keepAwake || hasRunningRecipeTimer ? "Screen Awake" : "Keep Awake"}</span>
                      </button>
                    )}

                    {recipe.sourceUrl && /^https?:\/\//i.test(recipe.sourceUrl) && (
                      <a
                        href={recipe.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full border border-border text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                      >
                        <span>Original Source</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </section>

              {/* Core Two-Column Layout: Sticky Ingredients + Instructions */}
              <section className="grid grid-cols-1 md:grid-cols-12 gap-10 md:gap-12 pt-2 border-t border-border">
                {/* Left Column: Dedicated Ingredients + Scaler */}
                <div className="md:col-span-5 lg:col-span-4 md:sticky md:top-0 self-start flex flex-col md:max-h-[calc(100dvh-7rem)] print:static print:max-h-none space-y-4 pt-6 md:pt-8 md:pb-4">
                  {/* flex-wrap prevents overflow collision into Method column on tablet/desktop */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                    <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground">
                      {/* Interactive toggle ONLY on mobile; plain heading on desktop */}
                      <button
                        type="button"
                        aria-expanded={!isIngredientsCollapsed}
                        onClick={() => setIsIngredientsCollapsed((v) => !v)}
                        className="flex md:hidden items-center gap-2 min-h-11 text-left cursor-pointer"
                      >
                        <span>Ingredients</span>
                        <ChevronDown
                          className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${
                            isIngredientsCollapsed ? "" : "rotate-180"
                          }`}
                        />
                      </button>
                      <span className="hidden md:inline">Ingredients</span>
                    </h2>

                    {/* Compact Servings Stepper Pill (supports 0.5x up to 999) */}
                    <div className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 p-1 print:hidden">
                      <m.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
                        onClick={handleDecreaseServings}
                        disabled={servings <= 0.5}
                        className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-8 lg:h-8 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full flex items-center justify-center text-foreground hover:bg-background disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Decrease servings"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </m.button>
                      <span
                        className="px-2 text-xs font-semibold tabular-nums text-foreground whitespace-nowrap inline-flex items-center gap-1"
                        aria-live="polite"
                      >
                        <RollingNumber
                          value={formatServingsDisplay(servings)}
                          reducedMotion={prefersReducedMotion}
                          className="text-xs font-semibold tabular-nums"
                        />
                        <span>{servings === 1 ? "serving" : "servings"}</span>
                      </span>
                      <m.button
                        type="button"
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.88 }}
                        onClick={handleIncreaseServings}
                        disabled={servings >= 999}
                        className="min-w-11 min-h-11 lg:min-w-0 lg:min-h-0 lg:w-8 lg:h-8 [@media(pointer:coarse)]:min-w-11 [@media(pointer:coarse)]:min-h-11 rounded-full flex items-center justify-center text-foreground hover:bg-background disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Increase servings"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </m.button>
                    </div>
                  </div>

                  {/* Quick 0.5x / 1x / 2x Multipliers + Unit Toggle */}
                  {(!isIngredientsCollapsed || !isMobileViewport) && (
                    <div className="space-y-2.5 shrink-0 print:hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <UnitSystemToggle
                          value={unitSystem}
                          onChange={setUnitSystem}
                          defaultSystem={defaultUnitSystem}
                        />
                        <div
                          className="inline-flex items-center gap-1"
                          role="group"
                          aria-label="Quick recipe scale"
                        >
                          {SCALE_MULTIPLIERS.map((mult) => {
                            const target = Math.max(0.5, parseFloat((baseServings * mult).toFixed(2)));
                            const active = Math.abs(servings - target) < 0.01;
                            return (
                              <button
                                key={mult}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setServings(target)}
                                className={`min-h-11 min-w-11 lg:min-h-0 lg:min-w-0 lg:h-7 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11 px-2.5 rounded-full text-xs font-mono font-medium transition-colors cursor-pointer ${
                                  active
                                    ? "bg-foreground text-background"
                                    : "bg-secondary/70 text-muted-foreground hover:text-foreground border border-border/70"
                                }`}
                              >
                                {mult === 0.5 ? "½×" : `${mult}×`}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono tabular-nums text-muted-foreground">
                          {parsedIngredients.isGrouped
                            ? `${parsedIngredients.groups.length} sections · ${checkedIngredientCount} / ${checkableIngredientCount} checked`
                            : `${checkedIngredientCount} / ${checkableIngredientCount} checked`}
                        </span>

                        <div className="flex items-center gap-2">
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
                              className="min-h-9 lg:min-h-0 py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            >
                              {collapsedIngredientGroups.size ===
                              parsedIngredients.groups.length
                                ? "Expand all"
                                : "Collapse all"}
                            </button>
                          )}
                          {hasProgressToReset && (
                            <button
                              type="button"
                              onClick={handleResetProgress}
                              className="min-h-9 lg:min-h-0 py-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                              title="Reset checked items and servings"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {isIngredientsCollapsed && (
                    <p className="text-xs text-muted-foreground md:hidden -mt-2">
                      {checkableIngredientCount} ingredients · {checkedIngredientCount} checked
                    </p>
                  )}

                  <div className="relative md:flex-1 md:min-h-0 flex flex-col">
                    {/* Top overflow fade cue (desktop only, when scrolled down) */}
                    <div
                      aria-hidden="true"
                      className={`hidden md:block pointer-events-none absolute top-0 left-0 right-1.5 h-6 z-10 bg-gradient-to-b from-background to-transparent transition-opacity duration-200 print:hidden ${
                        ingScrollFade.top ? "opacity-100" : "opacity-0"
                      }`}
                    />

                    {/* CSS grid-template-rows collapse on mobile + inert so collapsed rows are not Tab-focusable */}
                    <div
                      inert={isIngredientsCollapsed && isMobileViewport}
                      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out md:flex md:flex-col md:flex-1 md:min-h-0 print:!grid-rows-[1fr] print:!opacity-100 print:block ${
                        isIngredientsCollapsed
                          ? "grid-rows-[0fr] opacity-0 md:opacity-100"
                          : "grid-rows-[1fr] opacity-100"
                      }`}
                    >
                      <div
                        ref={ingredientsScrollRef}
                        className={`relative overflow-hidden md:flex-1 md:min-h-0 md:overflow-y-auto cookbook-scroll md:pr-2 print:overflow-visible print:max-h-none ${
                          ingScrollFade.bottom ? "md:pb-7" : ""
                        }`}
                      >
                        {!parsedIngredients.isGrouped ? (
                          <ul className="divide-y divide-border/70 border-y border-border/70">
                            {recipe.ingredients.map((ing, idx) => {
                              const isCompleted = completedIngredients.has(idx);
                              const qtyText = formatIngredientQty(ing);
                              return (
                                <li key={idx}>
                                  <button
                                    type="button"
                                    aria-pressed={isCompleted}
                                    onClick={() => toggleIngredientComplete(idx)}
                                    className="w-full min-h-11 lg:min-h-0 flex items-start justify-between gap-3 py-3 text-left cursor-pointer select-none group hover:bg-secondary/40 active:scale-[0.995] px-2 rounded-lg transition-all duration-150 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-[-2px]"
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
                                        {formatCleanIngredientName(ing.name, ing)}
                                      </span>
                                    </span>
                                    {qtyText && (
                                      <m.span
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
                                      </m.span>
                                    )}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        ) : (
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
                        )}
                      </div>
                    </div>

                    {/* Bottom overflow fade cue (desktop only, when more ingredients exist below) */}
                    <div
                      aria-hidden="true"
                      className={`hidden md:flex pointer-events-none absolute bottom-0 left-0 right-1.5 h-10 z-10 items-end justify-center bg-gradient-to-t from-background via-background/80 to-transparent transition-opacity duration-200 print:hidden ${
                        ingScrollFade.bottom ? "opacity-100" : "opacity-0"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-border/80 bg-card/90 text-[11px] font-medium text-muted-foreground shadow-xs">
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
                          className="min-h-9 lg:min-h-0 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer print:hidden"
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
                      onToggleExpanded={handleToggleScheduleExpanded}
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
                                    globalStepNumber={block.item.idx + 1}
                                    unitSystem={unitSystem}
                                    inCard={inCard}
                                    isCompleted={completedSteps.has(block.item.idx)}
                                    isParallel={false}
                                    scheduledTiming={getScheduledTiming(block.item.idx)}
                                    onToggleStep={toggleStepComplete}
                                  />
                                </div>
                              );
                            }

                            /* Never crush parallel cards into 3 cols or narrow 2 cols on tablet/landscape */
                            return (
                              <div
                                key={`parallel-${bIdx}`}
                                className={`py-4 grid grid-cols-1 xl:grid-cols-2 gap-3 ${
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
                                    globalStepNumber={s.idx + 1}
                                    unitSystem={unitSystem}
                                    inCard={inCard}
                                    isCompleted={completedSteps.has(s.idx)}
                                    isParallel={true}
                                    scheduledTiming={getScheduledTiming(s.idx)}
                                    onToggleStep={toggleStepComplete}
                                  />
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      );

                      if (!parsedMethod.isMultiComponent) {
                        return renderBlocks(flatInstructionBlocks, false);
                      }

                      return (
                        <div className="space-y-3.5">
                          {parsedMethod.chapters.map((chapter) => {
                            const doneInChapter = chapter.steps.filter((s) =>
                              completedSteps.has(s.originalIdx)
                            ).length;
                            const isChapterDone =
                              chapter.steps.length > 0 && doneInChapter === chapter.steps.length;
                            const isCollapsed = collapsedChapters.has(chapter.id);
                            const chapterBlocks = chapterBlocksById.get(chapter.id) ?? [];
                            const chapterPanelId = `chapter-panel-${chapter.id}`;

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
                                  aria-controls={chapterPanelId}
                                  onClick={() => toggleChapterCollapsed(chapter.id, chapter.title)}
                                  className="w-full min-h-11 px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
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

                                {/* CSS grid-template-rows keeps collapsed chapters printable while inert on screen */}
                                <div
                                  id={chapterPanelId}
                                  inert={isCollapsed}
                                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out print:!grid-rows-[1fr] print:!opacity-100 print:block ${
                                    isCollapsed
                                      ? "grid-rows-[0fr] opacity-0"
                                      : "grid-rows-[1fr] opacity-100 border-t border-border/70"
                                  }`}
                                >
                                  <div className="overflow-hidden print:overflow-visible">
                                    <div className="px-2 sm:px-3 py-1">
                                      {renderBlocks(chapterBlocks, true)}
                                    </div>
                                  </div>
                                </div>
                              </section>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Notes & Technique Callout */}
                  {displayNotes.length > 0 && (
                    <div className="mt-8 rounded-2xl border border-border bg-secondary/50 p-5 sm:p-6 space-y-3">
                      <div className="flex items-center gap-2">
                        <Utensils className="w-4 h-4 text-primary-dark dark:text-primary" />
                        <h3 className="text-sm font-semibold text-foreground">
                          Notes &amp; Technique
                        </h3>
                      </div>
                      <ul className="space-y-2 text-sm text-muted-foreground leading-relaxed">
                        {displayNotes.map((cleanNote, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
                            <span>{convertStepTemperatures(cleanNote, unitSystem)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </section>
            </m.div>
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
                  onResetProgress={handleResetProgress}
                  onClose={() => setIsCookingModeOpen(false)}
                />
              </Suspense>
            </ViewErrorBoundary>
          )}
        </m.div>
      )}
    </AnimatePresence>
  );
});

export default RecipeModal;
