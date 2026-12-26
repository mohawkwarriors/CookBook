import React, { useState, useMemo, useEffect, useRef } from "react";
import { m, AnimatePresence } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Minus,
  X,
  ShoppingBag,
  Check,
  Search,
  Copy,
} from "lucide-react";
import { MealPlanEntry, MeasurementSystem, Recipe } from "../types";
import RecipeIcon from "./RecipeIcon";
import UnitSystemToggle from "./UnitSystemToggle";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useDialogFocusTrap } from "../hooks/useDialogFocusTrap";
import { formatLocalDateKey } from "../lib/dateKeys";
import { getCleanIngredientDisplayName } from "../lib/ingredientMeasurements";

function parseDateKeyLocal(dateStr: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

// Module-level Intl.DateTimeFormat singletons (avoid per-render instantiation)
const SHORT_MONTH_DAY_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const SHORT_MONTH_DAY_YEAR_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const WEEKDAY_SHORT_FMT = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const WEEKDAY_NARROW_FMT = new Intl.DateTimeFormat("en-US", { weekday: "narrow" });
const FULL_DAY_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
});

const MEAL_TYPES = ["Breakfast", "Lunch", "Dinner", "Snack"] as const;
const MEAL_TYPE_ORDER: Record<string, number> = {
  Breakfast: 0,
  Lunch: 1,
  Dinner: 2,
  Snack: 3,
};

const UNIT_SINGULAR_MAP: Record<string, string> = {
  cups: "cup",
  cup: "cup",
  c: "cup",
  tbsps: "tbsp",
  tbsp: "tbsp",
  tablespoons: "tbsp",
  tablespoon: "tbsp",
  tsps: "tsp",
  tsp: "tsp",
  teaspoons: "tsp",
  teaspoon: "tsp",
  lbs: "lb",
  lb: "lb",
  pounds: "lb",
  pound: "lb",
  ozs: "oz",
  oz: "oz",
  ounces: "oz",
  ounce: "oz",
  grams: "g",
  gram: "g",
  g: "g",
  kilograms: "kg",
  kilogram: "kg",
  kg: "kg",
  milliliters: "ml",
  milliliter: "ml",
  ml: "ml",
  liters: "l",
  liter: "l",
  l: "l",
  cloves: "clove",
  clove: "clove",
  cans: "can",
  can: "can",
  slices: "slice",
  slice: "slice",
  sprigs: "sprig",
  sprig: "sprig",
  bunches: "bunch",
  bunch: "bunch",
  packets: "packet",
  packet: "packet",
  sticks: "stick",
  stick: "stick",
  pinches: "pinch",
  pinch: "pinch",
  leaves: "leaf",
  leaf: "leaf",
  pieces: "piece",
  piece: "piece",
  stalks: "stalk",
  stalk: "stalk",
  heads: "head",
  head: "head",
  fillets: "fillet",
  fillet: "fillet",
};

const PLURAL_UNIT_DISPLAY: Record<string, string> = {
  cup: "cups",
  lb: "lbs",
  clove: "cloves",
  can: "cans",
  slice: "slices",
  sprig: "sprigs",
  bunch: "bunches",
  packet: "packets",
  stick: "sticks",
  pinch: "pinches",
  leaf: "leaves",
  piece: "pieces",
  stalk: "stalks",
  head: "heads",
  fillet: "fillets",
};

function normalizeGroceryUnit(rawUnit: string): string {
  const cleaned = rawUnit.trim().toLowerCase().replace(/\.$/, "");
  if (!cleaned) return "";
  return UNIT_SINGULAR_MAP[cleaned] ?? cleaned;
}

function formatGroceryUnit(normalizedUnit: string, amount: number): string {
  if (!normalizedUnit) return "";
  if (amount > 1.001 && PLURAL_UNIT_DISPLAY[normalizedUnit]) {
    return PLURAL_UNIT_DISPLAY[normalizedUnit];
  }
  return normalizedUnit;
}

function formatGroceryName(rawName: string): string {
  // Strip trailing component group tag e.g. "Olive Oil (Soup)" -> "Olive Oil"
  const stripped = rawName.replace(/\s*\([^)]{1,32}\)\s*$/, "").trim() || rawName.trim();
  // Preserve acronyms (BBQ, EVOO) while ensuring all-lowercase names start cleanly capitalized
  if (stripped === stripped.toLowerCase() && stripped.length > 0) {
    return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }
  return stripped;
}

function isIngredientHeaderRow(name: string, amount: number, unit: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (amount === 0 && !unit.trim() && (trimmed.endsWith(":") || /^for the\s+/i.test(trimmed))) {
    return true;
  }
  return false;
}

function loadCheckedGroceries(weekKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(`cookbook_groceries_checked_${weekKey}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((k): k is string => typeof k === "string"));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function saveCheckedGroceries(weekKey: string, checked: Set<string>) {
  try {
    if (checked.size === 0) {
      localStorage.removeItem(`cookbook_groceries_checked_${weekKey}`);
    } else {
      localStorage.setItem(
        `cookbook_groceries_checked_${weekKey}`,
        JSON.stringify(Array.from(checked))
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

function MealThumb({ recipe, className }: { recipe: Recipe; className: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [recipe.imageUrl]);
  return (
    <span className={`block overflow-hidden shrink-0 bg-muted ${className}`}>
      {recipe.imageUrl && !failed ? (
        <img
          src={recipe.imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <RecipeIcon recipe={recipe} variant="compact" className="w-full h-full" />
      )}
    </span>
  );
}

interface MealPlannerProps {
  mealPlan: MealPlanEntry[];
  recipes: Recipe[];
  onRemoveMeal: (id: string) => Promise<void>;
  onViewRecipe: (recipeId: string) => void;
  onAddMeal?: (entry: Omit<MealPlanEntry, "id">) => Promise<void>;
}

export default function MealPlanner({
  mealPlan,
  recipes,
  onRemoveMeal,
  onViewRecipe,
  onAddMeal,
}: MealPlannerProps) {
  const [currentDate, setCurrentDate] = useState<Date>(() => new Date());
  const todayKey = useMemo(() => formatLocalDateKey(new Date()), []);
  const [selectedMobileDay, setSelectedMobileDay] = useState<string>(() => todayKey);
  const [showGroceryDrawer, setShowGroceryDrawer] = useState(false);
  const [groceryUnitSystem, setGroceryUnitSystem] = useState<MeasurementSystem>("volume");
  const [copiedList, setCopiedList] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Quick-add modal state
  const [addingForDate, setAddingForDate] = useState<string | null>(null);
  const [addingMealType, setAddingMealType] = useState<(typeof MEAL_TYPES)[number]>("Dinner");
  const [addingServings, setAddingServings] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [plannerError, setPlannerError] = useState<string | null>(null);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);
  const [isAddingRecipeId, setIsAddingRecipeId] = useState<string | null>(null);

  const quickAddRef = useRef<HTMLDivElement>(null);
  const groceryDrawerRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(Boolean(addingForDate) || showGroceryDrawer);
  useDialogFocusTrap(Boolean(addingForDate), quickAddRef);
  useDialogFocusTrap(showGroceryDrawer, groceryDrawerRef);

  const closeQuickAdd = () => {
    setAddingForDate(null);
    setPickerQuery("");
    setAddingServings(null);
    setQuickAddError(null);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!addingForDate && !showGroceryDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (addingForDate) closeQuickAdd();
        else if (showGroceryDrawer) setShowGroceryDrawer(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addingForDate, showGroceryDrawer]);

  const weekDays = useMemo(() => {
    const sunday = new Date(currentDate);
    sunday.setDate(currentDate.getDate() - currentDate.getDay());
    const days: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(sunday);
      d.setDate(sunday.getDate() + i);
      days.push(d);
    }
    return days;
  }, [currentDate]);

  const weekKey = useMemo(() => formatLocalDateKey(weekDays[0]), [weekDays]);
  const [checkedGroceries, setCheckedGroceries] = useState<Set<string>>(() =>
    loadCheckedGroceries(weekKey)
  );

  // Sync checked grocery items when navigating between weeks
  useEffect(() => {
    setCheckedGroceries(loadCheckedGroceries(weekKey));
  }, [weekKey]);

  const updateCheckedGroceries = (updater: (prev: Set<string>) => Set<string>) => {
    setCheckedGroceries((prev) => {
      const next = updater(prev);
      saveCheckedGroceries(weekKey, next);
      return next;
    });
  };

  const weekDateSet = useMemo(
    () => new Set(weekDays.map((d) => formatLocalDateKey(d))),
    [weekDays]
  );

  const recipeMap = useMemo(() => {
    const m = new Map<string, Recipe>();
    recipes.forEach((r) => {
      if (r.id) m.set(r.id, r);
    });
    return m;
  }, [recipes]);

  // Group & sort mealPlan entries once by date (Breakfast -> Lunch -> Dinner -> Snack)
  const entriesByDate = useMemo(() => {
    const map = new Map<string, MealPlanEntry[]>();
    for (const entry of mealPlan) {
      const list = map.get(entry.date);
      if (list) list.push(entry);
      else map.set(entry.date, [entry]);
    }
    map.forEach((list) => {
      list.sort(
        (a, b) => (MEAL_TYPE_ORDER[a.mealType] ?? 99) - (MEAL_TYPE_ORDER[b.mealType] ?? 99)
      );
    });
    return map;
  }, [mealPlan]);

  // Auto-generate consolidated grocery list from current week's meal plan
  const weeklyGroceries = useMemo(() => {
    const weekEntries = mealPlan.filter((m) => weekDateSet.has(m.date));
    const map = new Map<string, { name: string; unit: string; amount: number; count: number }>();

    for (const entry of weekEntries) {
      const recipe = recipeMap.get(entry.recipeId);
      if (!recipe || !Array.isArray(recipe.ingredients)) continue;
      const ratio = (entry.servings || recipe.servings || 1) / (recipe.servings || 1);
      for (const ing of recipe.ingredients) {
        if (!ing || typeof ing.name !== "string") continue;
        const rawAmt = Number.isFinite(ing.amount) ? ing.amount : 0;
        const rawUnit = typeof ing.unit === "string" ? ing.unit.trim() : "";
        if (isIngredientHeaderRow(ing.name, rawAmt, rawUnit)) continue;

        const cleanName = formatGroceryName(getCleanIngredientDisplayName(ing));
        if (!cleanName) continue;

        let chosenAmount = rawAmt;
        let chosenUnit = rawUnit;
        if (
          groceryUnitSystem === "grams" &&
          typeof ing.gramAmount === "number" &&
          Number.isFinite(ing.gramAmount) &&
          ing.gramAmount > 0
        ) {
          chosenAmount = ing.gramAmount;
          chosenUnit = "g";
        } else if (
          groceryUnitSystem === "volume" &&
          typeof ing.volumeAmount === "number" &&
          Number.isFinite(ing.volumeAmount) &&
          ing.volumeAmount > 0 &&
          typeof ing.volumeUnit === "string" &&
          ing.volumeUnit.trim()
        ) {
          chosenAmount = ing.volumeAmount;
          chosenUnit = ing.volumeUnit.trim();
        }

        const normUnit = normalizeGroceryUnit(chosenUnit);
        const key = `${cleanName.toLowerCase()}__${normUnit}`;
        const scaledAmt = chosenAmount * ratio;
        const existing = map.get(key);
        if (existing) {
          existing.amount += scaledAmt;
          existing.count += 1;
        } else {
          map.set(key, {
            name: cleanName,
            unit: normUnit,
            amount: scaledAmt,
            count: 1,
          });
        }
      }
    }

    return Array.from(map.entries())
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [mealPlan, recipeMap, weekDateSet, groceryUnitSystem]);

  const shiftWeek = (deltaDays: number) => {
    const next = new Date(currentDate);
    next.setDate(next.getDate() + deltaDays);
    setCurrentDate(next);
    setSelectedMobileDay(formatLocalDateKey(next));
  };

  const weekRangeLabel = useMemo(
    () =>
      `${SHORT_MONTH_DAY_FMT.format(weekDays[0])} – ${SHORT_MONTH_DAY_YEAR_FMT.format(
        weekDays[6]
      )}`,
    [weekDays]
  );

  const addingForDateLabel = useMemo(() => {
    if (!addingForDate) return "";
    const parsed = parseDateKeyLocal(addingForDate);
    return parsed ? FULL_DAY_FMT.format(parsed) : addingForDate;
  }, [addingForDate]);

  const pickerRecipes = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return recipes;
    return recipes.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.cuisine || "").toLowerCase().includes(q)
    );
  }, [recipes, pickerQuery]);

  const handleQuickAddRecipe = async (recipe: Recipe) => {
    if (!onAddMeal || !addingForDate || !recipe.id) return;
    setIsAddingRecipeId(recipe.id);
    setQuickAddError(null);
    try {
      await onAddMeal({
        date: addingForDate,
        mealType: addingMealType,
        recipeId: recipe.id,
        recipeTitle: recipe.title,
        servings: addingServings ?? (recipe.servings || 4),
      });
      closeQuickAdd();
    } catch (err: any) {
      setQuickAddError(err?.message || "Could not add meal. Please try again.");
    } finally {
      setIsAddingRecipeId(null);
    }
  };

  const handleSafeRemoveMeal = async (id: string) => {
    setPlannerError(null);
    try {
      await onRemoveMeal(id);
    } catch (err: any) {
      setPlannerError(err?.message || "Could not remove meal. Please try again.");
    }
  };

  const handleCopyGroceryList = async () => {
    const remaining = weeklyGroceries.filter((item) => !checkedGroceries.has(item.key));
    const listToCopy = remaining.length > 0 ? remaining : weeklyGroceries;
    if (listToCopy.length === 0) return;

    const lines = [
      `Grocery List (${weekRangeLabel})`,
      ...listToCopy.map((item) => {
        const amtText =
          item.amount > 0
            ? `${parseFloat(item.amount.toFixed(2))} ${formatGroceryUnit(item.unit, item.amount)}`.trim()
            : item.unit;
        return amtText ? `- ${item.name} — ${amtText}` : `- ${item.name}`;
      }),
    ];
    const text = lines.join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopiedList(true);
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedList(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      window.prompt("Copy grocery list:", text);
    }
  };

  return (
    <div className="space-y-6">
      {plannerError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-400 flex items-center justify-between gap-2"
        >
          <span>{plannerError}</span>
          <button
            type="button"
            onClick={() => setPlannerError(null)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cook Well Planner Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-full border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => shiftWeek(-7)}
              className="w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-8 [@media(hover:hover)_and_(pointer:fine)]:h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
              aria-label="Previous week"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setCurrentDate(now);
                setSelectedMobileDay(formatLocalDateKey(now));
              }}
              className="px-3.5 h-11 [@media(hover:hover)_and_(pointer:fine)]:h-8 rounded-full text-xs font-medium text-foreground hover:bg-secondary transition-colors cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => shiftWeek(7)}
              className="w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-8 [@media(hover:hover)_and_(pointer:fine)]:h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
              aria-label="Next week"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <span className="text-sm font-medium text-muted-foreground ml-1">
            {weekRangeLabel}
          </span>
        </div>

        {/* Auto-Generated Grocery List Trigger */}
        <button
          type="button"
          onClick={() => setShowGroceryDrawer(true)}
          className="inline-flex items-center gap-2 h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 rounded-full bg-foreground text-background hover:opacity-85 text-xs font-medium transition-opacity cursor-pointer"
        >
          <ShoppingBag className="w-3.5 h-3.5 text-primary" />
          <span>Grocery List</span>
          {weeklyGroceries.length > 0 && (
            <span className="font-mono text-[11px] opacity-80">({weeklyGroceries.length})</span>
          )}
        </button>
      </div>

      {/* Weekly Schedule Views */}
      <AnimatePresence mode="wait">
        <m.div
          key={weekKey}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18 }}
        >
          {/* Wide Desktop 7-Day Planner Grid (xl+ so 7 columns stay comfortably readable alongside sidebar) */}
          <div className="hidden xl:grid grid-cols-7 gap-3">
            {weekDays.map((day) => {
              const dateStr = formatLocalDateKey(day);
              const today = dateStr === todayKey;
              const dayEntries = entriesByDate.get(dateStr) ?? [];
              const shortWeekday = WEEKDAY_SHORT_FMT.format(day);

              return (
                <div
                  key={dateStr}
                  className={`flex flex-col min-h-[380px] rounded-2xl border p-3 transition-colors min-w-0 ${
                    today
                      ? "border-foreground/30 bg-card shadow-xs"
                      : "border-border bg-card/60"
                  }`}
                >
                  {/* Day Header */}
                  <div className="flex items-center justify-between pb-3 mb-3 border-b border-border/70">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        {shortWeekday}
                      </p>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-sm font-semibold tabular-nums ${
                            today
                              ? "bg-foreground text-background"
                              : "text-foreground"
                          }`}
                        >
                          {day.getDate()}
                        </span>
                      </div>
                    </div>

                    {onAddMeal && (
                      <button
                        type="button"
                        onClick={() => setAddingForDate(dateStr)}
                        className="w-10 h-10 [@media(hover:hover)_and_(pointer:fine)]:w-8 [@media(hover:hover)_and_(pointer:fine)]:h-8 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                        title={`Add meal for ${shortWeekday}`}
                        aria-label={`Add meal for ${FULL_DAY_FMT.format(day)}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Planned Meals */}
                  <div className="flex-1 space-y-2 min-w-0">
                    {dayEntries.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center py-8">
                        <p className="text-[11px] text-muted-foreground">Nothing planned</p>
                      </div>
                    ) : (
                      dayEntries.map((entry) => {
                        const matchedRecipe = recipeMap.get(entry.recipeId);
                        return (
                          <div
                            key={entry.id}
                            className="group relative rounded-xl border border-border/80 bg-secondary/40 hover:bg-secondary/80 p-2.5 transition-all min-w-0"
                          >
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                                {entry.mealType}
                              </span>
                              <button
                                type="button"
                                onClick={() => entry.id && handleSafeRemoveMeal(entry.id)}
                                className="opacity-85 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 w-7 h-7 -mr-1 -my-1 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-background/60 transition-opacity cursor-pointer shrink-0"
                                title="Remove meal"
                                aria-label={`Remove ${entry.recipeTitle}`}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => onViewRecipe(entry.recipeId)}
                              className="w-full text-left flex items-start gap-2 cursor-pointer min-w-0"
                            >
                              {matchedRecipe && (
                                <MealThumb recipe={matchedRecipe} className="w-8 h-8 rounded-md mt-0.5" />
                              )}
                              <span className="min-w-0 flex-1 block">
                                <span className="block text-xs font-medium text-foreground leading-snug line-clamp-2 break-words group-hover:underline">
                                  {entry.recipeTitle}
                                </span>
                                <span className="block text-[10px] text-muted-foreground mt-0.5 tabular-nums">
                                  {entry.servings} {entry.servings === 1 ? "serving" : "servings"}
                                </span>
                              </span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Mobile & Tablet (incl. 1024px iPad Landscape) Day Strip + Focused Day Cards */}
          <div className="xl:hidden space-y-5">
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {weekDays.map((day) => {
                const dateStr = formatLocalDateKey(day);
                const selected = selectedMobileDay === dateStr;
                const today = dateStr === todayKey;
                const dayMeals = entriesByDate.get(dateStr) ?? [];
                const hasMeals = dayMeals.length > 0;
                const fullDayText = FULL_DAY_FMT.format(day);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${fullDayText}${today ? " (Today)" : ""}, ${dayMeals.length} ${
                      dayMeals.length === 1 ? "meal" : "meals"
                    } planned`}
                    onClick={() => setSelectedMobileDay(dateStr)}
                    className={`relative flex flex-col items-center justify-center min-h-[64px] py-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                      selected
                        ? "bg-foreground text-background border-foreground shadow-xs"
                        : today
                        ? "bg-card text-foreground border-primary ring-1 ring-primary/35 hover:bg-secondary"
                        : "bg-card text-foreground border-border hover:bg-secondary"
                    }`}
                  >
                    <span
                      className={`text-[10px] uppercase font-medium ${
                        selected
                          ? "opacity-80"
                          : today
                          ? "text-primary-dark dark:text-primary font-semibold"
                          : "text-muted-foreground"
                      }`}
                    >
                      <span className="sm:hidden">{WEEKDAY_NARROW_FMT.format(day)}</span>
                      <span className="hidden sm:inline">{WEEKDAY_SHORT_FMT.format(day)}</span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums mt-0.5">
                      {day.getDate()}
                    </span>
                    <span
                      className={`mt-1 w-1.5 h-1.5 rounded-full ${
                        hasMeals
                          ? selected
                            ? "bg-primary"
                            : "bg-primary-dark dark:bg-primary"
                          : "bg-transparent"
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {(() => {
              const activeDay =
                weekDays.find((d) => formatLocalDateKey(d) === selectedMobileDay) || weekDays[0];
              const dateStr = formatLocalDateKey(activeDay);
              const today = dateStr === todayKey;
              const entries = entriesByDate.get(dateStr) ?? [];

              return (
                <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm sm:text-base font-semibold text-foreground">
                        {FULL_DAY_FMT.format(activeDay)}
                      </h3>
                      {today && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-primary/15 text-primary-dark dark:text-primary">
                          Today
                        </span>
                      )}
                    </div>
                    {onAddMeal && (
                      <button
                        type="button"
                        onClick={() => setAddingForDate(dateStr)}
                        className="inline-flex items-center gap-1.5 h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-3.5 rounded-full bg-secondary hover:bg-secondary/80 text-xs font-medium text-foreground cursor-pointer shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Meal</span>
                      </button>
                    )}
                  </div>

                  {entries.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-8 text-center">
                      No meals planned for this day yet.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {entries.map((entry) => {
                        const matchedRecipe = recipeMap.get(entry.recipeId);
                        return (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-secondary/40"
                          >
                            <button
                              type="button"
                              onClick={() => onViewRecipe(entry.recipeId)}
                              className="flex items-center gap-3 min-w-0 text-left flex-1 cursor-pointer"
                            >
                              {matchedRecipe && (
                                <MealThumb recipe={matchedRecipe} className="w-11 h-11 rounded-lg" />
                              )}
                              <span className="min-w-0 block">
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                  {entry.mealType}
                                </span>
                                <span className="block text-sm font-medium text-foreground truncate">
                                  {entry.recipeTitle}
                                </span>
                                <span className="block text-xs text-muted-foreground tabular-nums">
                                  {entry.servings} {entry.servings === 1 ? "serving" : "servings"}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => entry.id && handleSafeRemoveMeal(entry.id)}
                              className="w-11 h-11 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-background/70 cursor-pointer shrink-0"
                              aria-label={`Remove ${entry.recipeTitle}`}
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </m.div>
      </AnimatePresence>

      {/* Quick-Add Recipe to Day Modal */}
      <AnimatePresence>
        {addingForDate && (
          <div className="fixed inset-0 z-50 flex items-center justify-center py-3 sm:py-4 px-safe-3 sm:px-safe-4">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeQuickAdd}
              className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
            />
            <m.div
              ref={quickAddRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="Add to meal plan"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              className="relative w-full max-w-md rounded-2xl border border-border bg-background shadow-2xl overflow-hidden z-10 flex flex-col max-h-[min(85dvh,calc(100dvh-1.5rem))] outline-none"
            >
              <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Add to Meal Plan</h3>
                  <p className="text-xs text-muted-foreground">{addingForDateLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={closeQuickAdd}
                  className="w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-9 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                  aria-label="Close meal picker"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 border-b border-border shrink-0">
                <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Meal slot">
                  {MEAL_TYPES.map((mt) => (
                    <button
                      key={mt}
                      type="button"
                      aria-pressed={addingMealType === mt}
                      onClick={() => setAddingMealType(mt)}
                      className={`h-11 [@media(hover:hover)_and_(pointer:fine)]:h-8 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        addingMealType === mt
                          ? "bg-foreground text-background"
                          : "bg-secondary text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {mt}
                    </button>
                  ))}
                </div>

                {/* Optional Servings Stepper */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Servings</span>
                  <div className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 p-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setAddingServings((prev) =>
                          prev === null ? 2 : prev <= 1 ? null : prev - 1
                        )
                      }
                      className="min-w-11 min-h-11 w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:w-7 [@media(hover:hover)_and_(pointer:fine)]:h-7 rounded-full flex items-center justify-center text-foreground hover:bg-background transition-colors cursor-pointer"
                      aria-label="Decrease planned servings"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingServings(null)}
                      className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 px-2.5 text-xs font-medium tabular-nums text-foreground cursor-pointer"
                      title="Click to use each recipe's default servings"
                    >
                      {addingServings === null ? "Recipe default" : `${addingServings} servings`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingServings((prev) => (prev === null ? 4 : prev + 1))}
                      className="min-w-11 min-h-11 w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:w-7 [@media(hover:hover)_and_(pointer:fine)]:h-7 rounded-full flex items-center justify-center text-foreground hover:bg-background transition-colors cursor-pointer"
                      aria-label="Increase planned servings"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Filter recipes to add"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="Pick from your recipes..."
                    className="w-full h-11 [@media(hover:hover)_and_(pointer:fine)]:h-10 pl-10 pr-4 rounded-full bg-secondary text-base [@media(hover:hover)_and_(pointer:fine)]:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
                    autoFocus
                  />
                </div>

                {quickAddError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400 px-1">
                    {quickAddError}
                  </p>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 space-y-1">
                {pickerRecipes.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-8">
                    No matching recipes found.
                  </p>
                ) : (
                  pickerRecipes.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      disabled={isAddingRecipeId !== null}
                      onClick={() => handleQuickAddRecipe(r)}
                      className="w-full min-h-[56px] flex items-center gap-3 p-2 rounded-xl hover:bg-secondary text-left transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <MealThumb recipe={r} className="w-10 h-10 rounded-lg" />
                      <span className="min-w-0 flex-1 block">
                        <span className="block text-sm font-medium text-foreground truncate">
                          {r.title}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {r.cuisine} · {addingServings ?? (r.servings || 4)} servings
                        </span>
                      </span>
                      <Plus className="w-4 h-4 text-muted-foreground shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>

      {/* Auto-Generated Weekly Grocery List Drawer */}
      <AnimatePresence>
        {showGroceryDrawer && (
          <div className="fixed inset-0 z-50 flex justify-end">
            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowGroceryDrawer(false)}
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
            />
            <m.div
              ref={groceryDrawerRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="Weekly grocery list"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              className="relative w-full max-w-md bg-background border-l border-border h-full shadow-2xl flex flex-col z-10 pt-safe outline-none"
            >
              <div className="py-3 px-safe-5 border-b border-border space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Weekly Grocery List</h3>
                    <p className="text-xs text-muted-foreground">{weekRangeLabel}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {weeklyGroceries.length > 0 && (
                      <button
                        type="button"
                        onClick={handleCopyGroceryList}
                        className="min-h-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        {copiedList ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-primary-dark dark:text-primary" strokeWidth={2.5} />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowGroceryDrawer(false)}
                      className="w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-9 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
                      aria-label="Close grocery list"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {weeklyGroceries.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <UnitSystemToggle
                      value={groceryUnitSystem}
                      onChange={setGroceryUnitSystem}
                      size="sm"
                    />
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {weeklyGroceries.filter((i) => checkedGroceries.has(i.key)).length} /{" "}
                      {weeklyGroceries.length} checked
                    </span>
                  </div>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-safe-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
                {weeklyGroceries.length === 0 ? (
                  <div className="py-16 text-center space-y-2">
                    <ShoppingBag className="w-8 h-8 text-muted-foreground/40 mx-auto" />
                    <p className="text-sm font-medium text-foreground">Your list is empty</p>
                    <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                      Add recipes to this week&apos;s planner and your grocery list will build itself automatically.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border/70">
                    {weeklyGroceries.map((item) => {
                      const checked = checkedGroceries.has(item.key);
                      const unitLabel = formatGroceryUnit(item.unit, item.amount);
                      return (
                        <li key={item.key}>
                          <button
                            type="button"
                            aria-pressed={checked}
                            onClick={() =>
                              updateCheckedGroceries((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.key)) next.delete(item.key);
                                else next.add(item.key);
                                return next;
                              })
                            }
                            className="w-full min-h-11 flex items-center justify-between gap-3 py-3 text-left cursor-pointer select-none"
                          >
                            <span className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-4 h-4 rounded-full shrink-0 flex items-center justify-center border transition-colors ${
                                  checked
                                    ? "bg-primary border-primary text-primary-foreground"
                                    : "border-neutral-300 dark:border-neutral-600"
                                }`}
                              >
                                {checked && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                              </span>
                              <span
                                className={`text-sm break-words ${
                                  checked ? "line-through text-muted-foreground" : "text-foreground"
                                }`}
                              >
                                {item.name}
                              </span>
                            </span>
                            <span className="font-mono text-xs tabular-nums text-muted-foreground shrink-0">
                              {item.amount > 0 ? parseFloat(item.amount.toFixed(2)) : ""}{" "}
                              {unitLabel}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {(() => {
                const activeCheckedCount = weeklyGroceries.reduce(
                  (acc, item) => acc + (checkedGroceries.has(item.key) ? 1 : 0),
                  0
                );
                if (activeCheckedCount === 0) return null;
                return (
                  <div className="px-safe-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] border-t border-border shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        updateCheckedGroceries((prev) => {
                          const next = new Set(prev);
                          weeklyGroceries.forEach((item) => next.delete(item.key));
                          return next;
                        })
                      }
                      className="w-full h-11 rounded-full border border-border text-xs font-medium text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Uncheck all ({activeCheckedCount})
                    </button>
                  </div>
                );
              })()}
            </m.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
